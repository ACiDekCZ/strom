/**
 * The owner sends only the changes to a named share (spec 179 K3.1, §3): the
 * tree keeps its shares (TreeMetadata.shares), each with the baseline its
 * next change file follows; the file carries the share's exportId and its
 * number (seq), the baseline moves on under `${exportId}#${seq}`. The
 * relative's tree is found by its receivedExportId, a file taken is never
 * applied twice, the relative's baseline moves on after Accept and its next
 * reply says which state it follows (baseSeq). A file of another share of the
 * same sender is named so. An older app (seq unknown) applies the file as
 * before. StorageManager is an in-memory Map. Invented data, fixed clock.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const stores = new Map<string, Map<string, unknown>>();
/** Whose browser the storage is: the owner's and the relative's keep their baselines apart (the same share's key on both). */
let side: 'owner' | 'relative' = 'owner';
function st(name: string): Map<string, unknown> {
    const key = `${side}:${name}`;
    let m = stores.get(key);
    if (!m) { m = new Map(); stores.set(key, m); }
    return m;
}

vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {},
        async get<T>(store: string, key: string): Promise<T | null> {
            return (st(store).get(key) as T) ?? null;
        },
        set(store: string, key: string, value: unknown): Promise<void> {
            st(store).set(key, structuredClone(value));
            return Promise.resolve();
        },
        async delete(store: string, key: string): Promise<void> {
            st(store).delete(key);
        },
        async setTogether(writes: { store: string; key: string; value: unknown }[], deletes: { store: string; key: string }[] = []): Promise<void> {
            for (const d of deletes) st(d.store).delete(d.key);
            for (const w of writes) st(w.store).set(w.key, structuredClone(w.value));
        },
        async getMany<T>(store: string, keys: string[]): Promise<Map<string, T | null>> {
            return new Map(keys.map(k => [k, (st(store).get(k) as T) ?? null]));
        },
        async heldKeys(store: string, ids: string[]): Promise<Set<string>> {
            const all = new Set<string>(await (this as unknown as { keys(s: string): Promise<string[]> }).keys(store));
            return new Set(ids.filter(id => all.has(id)));
        },
        async keys(store: string): Promise<string[]> {
            return [...st(store).keys()];
        },
        async getAll<T>(store: string): Promise<T[]> {
            return [...st(store).values()] as T[];
        },
        async flush(): Promise<void> {},
    },
}));

import { TreeManager, SHARED_EXPORT_IDS_KEPT } from '../tree-manager.js';
import type { ShareRecord, StromData, TreeId, TreeMetadata } from '../types.js';
import { applyOutputPrivacy } from '../privacy.js';
import { protectForOutput } from '../output-privacy.js';
import {
    applyPacketOntoData, buildProtectedChangePacket, isChangePacket, shareDateText, type ChangePacket,
} from '../share-diff.js';
import { setLanguage, strings, type Language } from '../strings.js';
import {
    deleteBaseline, getBaselinePrivacy, getBaselineSeq, hasBaseline, listBaselines, loadBaseline, parseShareBaselineKey,
    pruneShareBaselines, reencodeAllBaselines, saveBaseline, shareBaselineKey,
} from '../share-baselines.js';
import {
    advanceReceivedBaseline, advanceShareBaseline, findPacketTarget, listShareChoices, ownerChangeFileName,
    ownerChangePreview, ownerPacketTaken,
} from '../share-owner.js';

const OWN = 't_own' as TreeId;
const REL = 't_rel' as TreeId;
const YEAR = 2026;

function meta(id: string, name: string, extra: Partial<TreeMetadata> = {}): TreeMetadata {
    return {
        id: id as TreeId, name, createdAt: '2026-01-01T10:00:00Z', lastModifiedAt: '2026-01-01',
        personCount: 0, partnershipCount: 0, sizeBytes: 0, ...extra,
    };
}

function resetTreeManager(trees: TreeMetadata[]): void {
    const tm = TreeManager as unknown as {
        index: { version: number; activeTreeId: TreeId | null; trees: TreeMetadata[] };
        initialized: boolean; saveQueues: Map<TreeId, Promise<void>>; unreadableTrees: Set<TreeId>;
    };
    tm.index = { version: 1, activeTreeId: trees[0]?.id ?? null, trees };
    tm.initialized = true;
    tm.saveQueues = new Map();
    tm.unreadableTrees = new Set();
}

/** The owner's tree: a deceased great-grandfather with a source, a living great-granddaughter. */
function tree(): StromData {
    return {
        version: 7,
        persons: {
            d1: {
                id: 'd1', firstName: 'Orvald', lastName: 'Tarnweck', gender: 'male', isPlaceholder: false,
                birthDate: '1850-03-02', deathDate: '1920-11-05', partnerships: [], parentIds: [], childIds: ['l1'],
                sourceIds: ['s1'],
            },
            l1: {
                id: 'l1', firstName: 'Ysolde', lastName: 'Tarnweck', gender: 'female', isPlaceholder: false,
                birthDate: '1984-07-19', partnerships: [], parentIds: ['d1'], childIds: [],
            },
        },
        partnerships: {},
        sources: { s1: { id: 's1', title: 'Baptisms Harrowmoor 1840-1860', reference: 'fol. 12' } },
    } as unknown as StromData;
}

/** The owner's edits after the share: the deceased's death place, a living child added, the living one's birth place. */
function ownerEdited(data: StromData): StromData {
    const out = structuredClone(data);
    out.persons['d1' as never].deathPlace = 'Harrowmoor';
    out.persons['l1' as never].birthPlace = 'Quenby';
    out.persons['l1' as never].childIds = ['n1' as never];
    out.persons['n1' as never] = {
        id: 'n1', firstName: 'Corran', lastName: 'Tarnweck', gender: 'male', isPlaceholder: false,
        birthDate: '2010-04-01', birthPlace: 'Wenlow', partnerships: [], parentIds: ['l1'], childIds: [],
    } as never;
    return out;
}

const SHARE: ShareRecord = { exportId: 'exp_S', name: 'Ilsa', createdAt: '2026-12-03T09:00:00Z', scope: 'whole', privacy: 'initials' };

/** The owner shared the tree with Ilsa (initials); the relative saved the file as a tree of its own. */
async function shared(): Promise<{ owner: StromData; relative: StromData }> {
    const owner = tree();
    await saveBaseline(OWN, 'exp_S', owner, 1000, 'initials');
    TreeManager.setLastExportId(OWN, 'exp_S');
    TreeManager.recordShare(OWN, SHARE);
    const relative = applyOutputPrivacy(owner, 'initials', YEAR);
    side = 'relative';
    await saveBaseline(REL, 'exp_S', relative, 1100, 'initials');
    side = 'owner';
    TreeManager.setReceivedInfo(REL, 'exp_S', 'Oskar Talvanen', '2026-12-03T09:00:00Z');
    return { owner, relative };
}

describe('named shares of a tree (TreeMetadata.shares)', () => {
    beforeEach(() => {
        stores.clear();
        side = 'owner';
        resetTreeManager([meta('t_own', 'Tarnweck'), meta('t_rel', 'Tarnweck (Ilsa)')]);
    });

    it('records, renames and caps the shares; the same exportId replaces its record', () => {
        TreeManager.recordShare(OWN, { ...SHARE, name: '  Ilsa  ' });
        expect(TreeManager.getShares(OWN)).toEqual([{ ...SHARE, name: 'Ilsa' }]);
        TreeManager.recordShare(OWN, { ...SHARE, name: '' });
        expect(TreeManager.getShares(OWN)).toHaveLength(1);
        expect(TreeManager.getShares(OWN)[0].name).toBeUndefined();
        TreeManager.renameShare(OWN, 'exp_S', 'Ilsa K.');
        expect(TreeManager.getShares(OWN)[0].name).toBe('Ilsa K.');
        for (let i = 0; i < SHARED_EXPORT_IDS_KEPT + 3; i++) TreeManager.recordShare(OWN, { ...SHARE, exportId: `e${i}` });
        const ids = TreeManager.getShares(OWN).map(s => s.exportId);
        expect(ids).toHaveLength(SHARED_EXPORT_IDS_KEPT);
        expect(ids[ids.length - 1]).toBe(`e${SHARED_EXPORT_IDS_KEPT + 2}`);
        expect(ids).not.toContain('exp_S');
    });

    it('an index of an older version (no shares) offers none', async () => {
        expect(TreeManager.getShares(OWN)).toEqual([]);
        expect(await listShareChoices(OWN)).toEqual([]);
    });

    it('Delete record removes the record and every baseline of the share; the reply is still recognised', async () => {
        await shared();
        await saveBaseline(OWN, shareBaselineKey('exp_S', 1), tree(), 2000, 'initials', 1);
        await saveBaseline(OWN, 'exp_T', tree(), 2100, 'full');
        await TreeManager.deleteShare(OWN, 'exp_S');
        expect(TreeManager.getShares(OWN)).toEqual([]);
        expect(await hasBaseline('exp_S')).toBe(false);
        expect(await hasBaseline('exp_S#1')).toBe(false);
        expect(await hasBaseline('exp_T')).toBe(true);
        expect(TreeManager.findTreeBySharedExportId('exp_S')?.id).toBe(OWN);
    });
});

describe('the baselines of a share (share-baselines.ts)', () => {
    beforeEach(() => { stores.clear(); side = 'owner'; });

    it('keys: the share itself, then one per change file', () => {
        expect(shareBaselineKey('exp_S')).toBe('exp_S');
        expect(shareBaselineKey('exp_S', 0)).toBe('exp_S');
        expect(shareBaselineKey('exp_S', 3)).toBe('exp_S#3');
        expect(parseShareBaselineKey('exp_S#3')).toEqual({ exportId: 'exp_S', seq: 3 });
        expect(parseShareBaselineKey('exp_S')).toEqual({ exportId: 'exp_S', seq: 0 });
    });

    it('listBaselines reads a tree\'s baselines at once, newest first, without their data', async () => {
        await saveBaseline('t1', 'a', tree(), 1000, 'initials');
        await saveBaseline('t1', 'a#1', tree(), 3000, 'initials', 1);
        await saveBaseline('t2', 'b', tree(), 2000);
        expect(await listBaselines('t1')).toMatchObject([
            { exportId: 'a#1', savedAt: 3000, privacy: 'initials', seq: 1, usable: true, kind: null },
            { exportId: 'a', savedAt: 1000, privacy: 'initials', seq: 0, usable: true, kind: null },
        ]);
        expect((await listBaselines('t2'))[0]).toMatchObject({ exportId: 'b', privacy: null });
    });

    it('deleteBaseline removes the share\'s chain only', async () => {
        await saveBaseline('t1', 'a', tree(), 1000);
        await saveBaseline('t1', 'a#1', tree(), 2000, undefined, 1);
        await saveBaseline('t1', 'ab', tree(), 2500);
        await deleteBaseline('a');
        expect((await listBaselines('t1')).map(b => b.exportId)).toEqual(['ab']);
    });

    it('after change file n the share keeps its baselines n and n-1, other shares untouched', async () => {
        await saveBaseline('t1', 'a', tree(), 1000);
        await saveBaseline('t1', 'a#1', tree(), 1100, undefined, 1);
        await saveBaseline('t1', 'a#2', tree(), 1200, undefined, 2);
        await saveBaseline('t1', 'b', tree(), 900);
        await pruneShareBaselines('t1', 'a', 2);
        expect((await listBaselines('t1')).map(b => b.exportId)).toEqual(['a#2', 'a#1', 'b']);
    });

    it('re-encoding keeps the share\'s protection and the change file\'s number', async () => {
        // A record encrypted earlier, encryption now off: the plain copy keeps what the record is besides its text.
        const { CryptoSession } = await import('../crypto.js');
        vi.spyOn(CryptoSession, 'isUnlocked').mockReturnValue(true);
        vi.spyOn(CryptoSession, 'decrypt').mockResolvedValue(JSON.stringify(tree()));
        st('shareBaselines').set('a#2', { exportId: 'a#2', treeId: 't1', savedAt: 5, encrypted: { iv: 'x', data: 'y' }, privacy: 'minimal', seq: 2 });
        expect(await reencodeAllBaselines()).toBe(0);
        expect(await getBaselinePrivacy('a#2')).toBe('minimal');
        expect(await getBaselineSeq('a#2')).toBe(2);
        expect((await loadBaseline('a#2'))?.persons['d1' as never]).toBeDefined();
        vi.restoreAllMocks();
    });
});

describe('the owner\'s change file for a named share (spec 179 K3.1)', () => {
    beforeEach(() => {
        stores.clear();
        side = 'owner';
        resetTreeManager([meta('t_own', 'Tarnweck'), meta('t_rel', 'Tarnweck (Ilsa)')]);
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    });
    afterEach(() => vi.useRealTimers());

    it('the sentence of what changed ends with one period after a date that ends in one (cs "10. 12.", de "10.12.")', () => {
        const at = Date.parse('2026-12-03T09:00:00Z');
        try {
            for (const lang of ['en', 'cs', 'de', 'pl'] as Language[]) {
                setLanguage(lang);
                const d = shareDateText(at);
                const text = strings.share.changesSince(d, '1', '2 kB', d);
                expect(text, lang).not.toMatch(/\.\.$/);
                expect(text, lang).toMatch(/\.$/);
            }
        } finally {
            setLanguage('en');
        }
    });

    it('the share dialog\'s choices: the share with a baseline, one whose baseline went, a branch', async () => {
        await shared();
        TreeManager.recordShare(OWN, { exportId: 'exp_T', name: 'Tuula', createdAt: '2026-09-02T09:00:00Z', scope: 'whole', privacy: 'full' });
        TreeManager.recordShare(OWN, { exportId: 'exp_B', createdAt: '2026-11-02T09:00:00Z', scope: 'branch', scopeLabel: 'Orvald', privacy: 'full' });
        await saveBaseline(OWN, 'exp_B', tree(), 1200, 'full');
        const choices = await listShareChoices(OWN);
        expect(choices.map(c => [c.exportId, c.hasBaseline, c.reason])).toEqual([
            ['exp_B', false, 'scope'],
            ['exp_T', false, 'noBaseline'],
            ['exp_S', true, undefined],
        ]);
        expect(choices[2]).toMatchObject({ name: 'Ilsa', seq: 0, baselineKey: 'exp_S', privacy: 'initials' });
    });

    it('a baseline of an older version (its protection not known): only the whole file', async () => {
        await saveBaseline(OWN, 'exp_S', tree(), 1000);
        TreeManager.recordShare(OWN, SHARE);
        expect((await listShareChoices(OWN))[0]).toMatchObject({ hasBaseline: false, reason: 'privacyUnknown' });
        expect(await ownerChangePreview(OWN, 'exp_S', tree(), {}, YEAR)).toEqual({ ok: false, reason: 'privacyUnknown' });
    });

    it('the file: only the changes, the share\'s protection, the added living protected too (S11), the share\'s id and number', async () => {
        const { owner } = await shared();
        const res = await ownerChangePreview(OWN, 'exp_S', ownerEdited(owner), { senderName: 'Oskar Talvanen', treeName: 'Tarnweck' }, YEAR);
        if (!res.ok) throw new Error(res.reason);
        const p = res.packet;
        expect(p).toMatchObject({ kind: 'strom-changes', baseExportId: 'exp_S', seq: 1, baseSharedAt: SHARE.createdAt, senderName: 'Oskar Talvanen' });
        expect(p.baseSeq).toBeUndefined();
        expect(res.empty).toBe(false);
        expect(res.privacy).toBe('initials');
        expect(res.since).toBe(1000);
        expect(res.size).toBe(new Blob([res.json]).size);
        expect(JSON.parse(res.json)).toEqual(p);
        // The deceased's change goes whole.
        expect(p.persons.changed.find(x => x.id === 'd1')?.deathPlace).toBe('Harrowmoor');
        // The living: neither the changed one's details nor the added child's go (the share protected the living).
        for (const word of ['Quenby', 'Wenlow', 'Corran', '2010-04-01']) expect(res.json).not.toContain(word);
        const n1 = p.persons.added.find(x => x.id === 'n1');
        expect(n1).toBeDefined();
        expect(n1).toEqual(protectForOutput(ownerEdited(owner), 'initials', 'sharePacket', { year: YEAR }).persons['n1' as never]);
        // Counted as the relative's preview counts it.
        expect(res.summary.newPersons.map(x => x.id)).toEqual(['n1']);
        expect(res.summary.modifiedPersons.map(x => x.id).sort()).toEqual(['d1', 'l1']);
        expect(ownerChangeFileName('Tarnweck', 'Ilsa')).toBe('tarnweck-ilsa.strom-changes.json');
        expect(ownerChangeFileName(undefined, undefined)).toBe('strom.strom-changes.json');
    });

    it('nothing changed since the share: the file is empty (the button stays off)', async () => {
        const { owner } = await shared();
        const res = await ownerChangePreview(OWN, 'exp_S', owner, {}, YEAR);
        expect(res.ok && res.empty).toBe(true);
    });

    it('a detail left undefined in the tree equals its absence in the baseline\'s JSON (no change)', async () => {
        const { owner } = await shared();
        const live = structuredClone(owner);
        (live.persons['d1' as never] as unknown as Record<string, unknown>).photo = undefined;
        const res = await ownerChangePreview(OWN, 'exp_S', live, {}, YEAR);
        expect(res.ok && res.empty).toBe(true);
        if (res.ok) expect(res.packet.persons.changed).toEqual([]);
    });

    it('the baseline moves on: the next file holds only what changed after the last one, under the next number', async () => {
        const { owner } = await shared();
        const v1 = ownerEdited(owner);
        const first = await ownerChangePreview(OWN, 'exp_S', v1, {}, YEAR);
        if (!first.ok) throw new Error(first.reason);
        expect(await advanceShareBaseline(OWN, 'exp_S', first.packet.seq!, v1, first.privacy, 2000)).toBe(true);
        expect(TreeManager.getShares(OWN)[0].seq).toBe(1);
        expect(await getBaselinePrivacy('exp_S#1')).toBe('initials');
        const choice = (await listShareChoices(OWN))[0];
        expect(choice).toMatchObject({ baselineKey: 'exp_S#1', hasBaseline: true, seq: 1 });
        // Unchanged since the first file: empty.
        const again = await ownerChangePreview(OWN, 'exp_S', v1, {}, YEAR);
        expect(again.ok && again.empty).toBe(true);
        // A later edit: only it, number 2, the same share id.
        const v2 = structuredClone(v1);
        v2.persons['d1' as never].notes = 'Miller at Harrowmoor';
        const second = await ownerChangePreview(OWN, 'exp_S', v2, {}, YEAR);
        if (!second.ok) throw new Error(second.reason);
        expect(second.packet).toMatchObject({ baseExportId: 'exp_S', seq: 2 });
        expect(second.packet.persons.added).toEqual([]);
        expect(second.packet.persons.changed.map(x => x.id)).toEqual(['d1']);
        expect(second.since).toBe(2000);
        await advanceShareBaseline(OWN, 'exp_S', 2, v2, 'initials', 3000);
        await advanceShareBaseline(OWN, 'exp_S', 3, v2, 'initials', 4000);
        // The share's baselines before the previous one went.
        expect((await listBaselines(OWN)).map(b => b.exportId)).toEqual(['exp_S#3', 'exp_S#2']);
    });

    it('an older relative (seq not known) applies the file as before: its shape is today\'s packet', async () => {
        const { owner, relative } = await shared();
        const res = await ownerChangePreview(OWN, 'exp_S', ownerEdited(owner), {}, YEAR);
        if (!res.ok) throw new Error(res.reason);
        const parsed = JSON.parse(res.json) as ChangePacket;
        expect(isChangePacket(parsed)).toBe(true);
        expect([1, 2, 3]).toContain(parsed.formatVersion);
        // Without the fields an older app does not know, the result is the same.
        const { seq: _s, baseSharedAt: _b, ...older } = parsed;
        const withSeq = applyPacketOntoData(relative, parsed);
        expect(applyPacketOntoData(relative, older as ChangePacket)).toEqual(withSeq);
        expect(withSeq.persons['d1' as never].deathPlace).toBe('Harrowmoor');
        expect(withSeq.persons['n1' as never]).toBeDefined();
        expect(JSON.stringify(withSeq)).not.toContain('Quenby');
    });
});

describe('the relative opens the owner\'s change file (spec 179 K3.1)', () => {
    beforeEach(() => {
        stores.clear();
        side = 'owner';
        resetTreeManager([meta('t_own', 'Tarnweck'), meta('t_rel', 'Tarnweck (Ilsa)', { sourceExportId: 'exp_S' })]);
    });

    async function ownerFile(owner: StromData, seq = 1): Promise<ChangePacket> {
        const res = await ownerChangePreview(OWN, 'exp_S', ownerEdited(owner), { senderName: 'Oskar Talvanen' }, YEAR);
        if (!res.ok) throw new Error(res.reason);
        return { ...res.packet, seq };
    }

    it('goes to the tree saved from the share (receivedExportId), even with the owner\'s tree in the same browser', async () => {
        const { owner } = await shared();
        const t = await findPacketTarget(await ownerFile(owner), null);
        expect(t).toMatchObject({ kind: 'tree', baseKey: 'exp_S', fromOwner: true });
        if (t.kind === 'tree') expect(t.tree.id).toBe(REL);
    });

    it('Accept moves the relative\'s baseline on; the same file is then taken, the reply follows it (baseSeq)', async () => {
        const { owner, relative } = await shared();
        const packet = await ownerFile(owner);
        await advanceShareBaseline(OWN, 'exp_S', 1, ownerEdited(owner), 'initials', 4000);
        side = 'relative';
        expect(await ownerPacketTaken(packet, 'exp_S')).toBe(false);
        const base = (await loadBaseline('exp_S'))!;
        expect(await advanceReceivedBaseline(REL, 'exp_S', base, packet, 5000)).toBe(true);
        expect(await getBaselineSeq('exp_S')).toBe(1);
        expect(await getBaselinePrivacy('exp_S')).toBe('initials');
        expect((await loadBaseline('exp_S'))?.persons['d1' as never].deathPlace).toBe('Harrowmoor');
        expect(await ownerPacketTaken(packet, 'exp_S')).toBe(true);
        expect(await ownerPacketTaken({ ...packet, seq: 2 }, 'exp_S')).toBe(false);
        // The relative's reply against the moved baseline says so; the owner takes the matching baseline.
        const after = applyPacketOntoData(relative, packet);
        after.persons['d1' as never].notes = 'Mill records 1890';
        const reply = buildProtectedChangePacket((await loadBaseline('exp_S'))!, after, 'initials',
            { baseExportId: 'exp_S', senderName: 'Ilsa', baseSeq: await getBaselineSeq('exp_S') }, YEAR);
        expect(reply.baseSeq).toBe(1);
        expect(reply.persons.changed.map(x => x.id)).toEqual(['d1']);
        side = 'owner';
        const t = await findPacketTarget(reply, REL);
        expect(t).toMatchObject({ kind: 'tree', baseKey: 'exp_S#1', fromOwner: false });
        if (t.kind === 'tree') expect(t.tree.id).toBe(OWN);
    });

    it('the relative\'s own addition, taken by the owner, comes back protected: the relative\'s tree keeps its details', async () => {
        const { owner, relative } = await shared();
        // The relative added a living child of Ysolde; the owner took it (whole, K1.2) and adds a death place.
        const mira = {
            id: 'r1', firstName: 'Mira', lastName: 'Tarnweck', gender: 'female', isPlaceholder: false,
            birthDate: '2012-05-09', birthPlace: 'Wenlow', partnerships: [], parentIds: ['l1'], childIds: [],
        } as never;
        const theirs = structuredClone(relative);
        theirs.persons['r1' as never] = structuredClone(mira);
        theirs.persons['l1' as never].childIds = ['r1' as never];
        const ownerNow = structuredClone(owner);
        ownerNow.persons['r1' as never] = structuredClone(mira);
        ownerNow.persons['l1' as never].childIds = ['r1' as never];
        ownerNow.persons['d1' as never].deathPlace = 'Harrowmoor';
        const res = await ownerChangePreview(OWN, 'exp_S', ownerNow, { senderName: 'Oskar Talvanen' }, YEAR);
        if (!res.ok) throw new Error(res.reason);
        // The living child goes protected (S11), as an addition against the share.
        expect(res.packet.persons.added).toEqual([expect.objectContaining({ id: 'r1', firstName: 'M.', birthDate: '2012' })]);
        const after = applyPacketOntoData(theirs, res.packet, relative);
        // Never a coarser shape of what the relative's tree has; the owner's change arrives.
        expect(after.persons['r1' as never]).toMatchObject({ firstName: 'Mira', lastName: 'Tarnweck', birthDate: '2012-05-09', birthPlace: 'Wenlow', parentIds: ['l1'] });
        expect(after.persons['d1' as never].deathPlace).toBe('Harrowmoor');
        // A person the tree does not have yet still arrives as the file has it.
        const fresh = applyPacketOntoData(relative, res.packet, relative);
        expect(fresh.persons['r1' as never]).toMatchObject({ firstName: 'M.', birthDate: '2012' });
    });

    it('a reply of a relative that took no change file follows the share itself', async () => {
        await shared();
        const t = await findPacketTarget({ kind: 'strom-changes', formatVersion: 1, baseExportId: 'exp_S',
            persons: { added: [], changed: [], removedIds: [] }, partnerships: { added: [], changed: [], removedIds: [] },
            sources: { added: [], changed: [], removedIds: [] } }, null);
        expect(t).toMatchObject({ kind: 'tree', baseKey: 'exp_S', fromOwner: false });
        if (t.kind === 'tree') expect(t.tree.id).toBe(OWN);
    });

    it('a file of another share of the same sender: "belongs to another share", with both dates', async () => {
        const { owner } = await shared();
        const other = { ...(await ownerFile(owner)), baseExportId: 'exp_X', baseSharedAt: '2026-12-10T08:00:00Z' };
        // The open tree is a received one.
        expect(await findPacketTarget(other, REL)).toMatchObject({
            kind: 'otherShare', sharedAt: '2026-12-10T08:00:00Z', treeSharedAt: '2026-12-03T09:00:00Z',
        });
        // Another tree open: the only tree from that sender.
        const t = await findPacketTarget(other, OWN);
        expect(t.kind).toBe('otherShare');
        if (t.kind === 'otherShare') expect(t.tree.id).toBe(REL);
        // A file without the share's date (not an owner's change file) or of an unknown sender: no matching tree.
        expect(await findPacketTarget({ ...other, baseSharedAt: undefined }, REL)).toEqual({ kind: 'none' });
        expect(await findPacketTarget({ ...other, senderName: 'Someone else' }, OWN)).toEqual({ kind: 'none' });
    });
});
