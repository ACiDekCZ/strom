/**
 * A relative's reply to a share merged under scope s) (spec 179 §5, K2.1):
 * - "does not make the tree's detail worse" (resolveShareField, treeBacks):
 *   a corrected date and a note line come, a value the tree has a source
 *   or a confirmation for waits to be decided, a name only when said more
 *   precisely, another portrait alongside;
 * - the plan and the write take only what the sender changed against the
 *   share: the owner's own edit since the share stays, a smaller copy of
 *   the tree's portrait (or file) is no change;
 * - the guide's default (freshChoices) and its rules (rulesForScope);
 * - the counts (shareReplySummary) and the packet's "To decide"
 *   (summarizeChangePacket, applyPacketOntoData keeps the backed value);
 * - the undo of such a merge gives the tree as it was.
 * Invented persons only.
 */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { createMergeState, findMatches } from '../merge/matching.js';
import { applyPlan, buildPlan, resolveShareField, rulesForScope, treeBacks, type PlanItem, type WizardChoices } from '../merge/plan.js';
import { applyUndo } from '../merge/undo-plan.js';
import { freshChoices, type WizardSource } from '../merge/wizard-ui.js';
import type { MergeState } from '../merge/types.js';
import { protectForOutput } from '../output-privacy.js';
import { replyProtectedIds } from '../share.js';
import { applyPacketOntoData, buildChangePacket, restoreReply, shareReplySummary, summarizeChangePacket } from '../share-diff.js';
import { isShrunkCopy, isShrunkImage } from '../photo.js';
import { StorageManager } from '../storage.js';
import { setLanguage } from '../strings.js';
import type { Attachment, HouseId, PartnershipId, Person, PersonId, PlanSource, StromData, TreeId } from '../types.js';

const AT = '2026-06-15T12:00:00.000Z';

/** A PNG-looking picture of w×h pixels (a real IHDR, invented pixels). */
function png(w: number, h: number, fill = 7): string {
    const b = new Uint8Array(1500);
    for (let i = 0; i < b.length; i++) b[i] = (i * fill) & 0xff;
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(b.buffer).setUint32(16, w);
    new DataView(b.buffer).setUint32(20, h);
    return `data:image/png;base64,${Buffer.from(b).toString('base64')}`;
}

const BIG = png(400, 500);
const SMALL = png(200, 250, 11);

function person(id: string, first: string, last: string, o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: last, gender: 'male', isPlaceholder: false,
        partnerships: [], parentIds: [], childIds: [], ...o,
    };
}

function parentOf(data: StromData, parent: string, child: string): void {
    data.persons[parent as PersonId].childIds.push(child as PersonId);
    data.persons[child as PersonId].parentIds.push(parent as PersonId);
}

/** The tree as it was shared (in full): Bohuslav, his son Otakar (birth with a source, a portrait), Otakar's wife's sister Marie. */
function sharedTree(): StromData {
    const data: StromData = { persons: {}, partnerships: {} };
    for (const p of [
        person('bohuslav', 'Bohuslav', 'Klenovec', { birthDate: '1901-03-02', deathDate: '1968', notes: 'Mlynář.' }),
        person('otakar', 'Otakar', 'Klenovec', { birthDate: '1931-05-14', birthPlace: 'Tábor', birthSourceIds: ['src-matrika'], photo: BIG }),
        person('marie', 'Marie', 'Klenovcová', { gender: 'female', birthDate: '1935', birthPlace: 'Bechyně', deathDate: '2010' }),
    ]) data.persons[p.id] = p;
    parentOf(data, 'bohuslav', 'otakar');
    data.sources = { 'src-matrika': { id: 'src-matrika', title: 'Matrika Tábor 1931' } } as unknown as StromData['sources'];
    return data;
}

/** The owner's tree now: since the share Marie's birthplace was taken out (found wrong). */
function ownerNow(base: StromData): StromData {
    const tree = structuredClone(base);
    delete tree.persons['marie' as PersonId].birthPlace;
    return tree;
}

/**
 * The relative's reply: Bohuslav's birth date corrected and a note line
 * added, Otakar's birth date changed (the tree has a source for it), his
 * portrait a smaller copy, Bohuslav's daughter Jaroslava added; Marie as
 * shared.
 */
function replyOf(base: StromData): StromData {
    const reply = structuredClone(base);
    const b = reply.persons['bohuslav' as PersonId];
    b.birthDate = '1901-03-12';
    b.notes = 'Mlynář.\nMlýn v Klenovci prodal 1938.';
    const o = reply.persons['otakar' as PersonId];
    o.birthDate = '1931-05-15';
    o.photo = SMALL;
    reply.persons['jaroslava' as PersonId] = person('jaroslava', 'Jaroslava', 'Klenovcová', { gender: 'female', birthDate: '1936-02-11', deathDate: '2015' });
    parentOf(reply, 'bohuslav', 'jaroslava');
    return reply;
}

const SOURCE: PlanSource = { kind: 'share', label: 'Bratranec', persons: 4 };

function choices(scope: WizardChoices['scope'], over: Partial<WizardChoices> = {}): WizardChoices {
    return {
        mode: 'add', targetTreeId: 'tree-klenovec' as TreeId, scope, swapped: false, rules: { all: 'precise' },
        source: SOURCE, targetName: 'Klenovcovi', targetFingerprint: 'fp-target', planId: 'mp-share-s', createdAt: AT, ...over,
    };
}

/** The guide's state for the reply: the share's people paired by their ids, the baseline known. */
function replyState(tree: StromData, reply: StromData, base: StromData): MergeState {
    const state = createMergeState(tree, reply, { match: false });
    state.matches = findMatches(tree, reply, { sameIds: true });
    state.unmatchedIncoming = (Object.keys(reply.persons) as PersonId[]).filter(id => !state.matches.some(m => m.incomingId === id));
    for (const m of state.matches) state.decisions.set(m.incomingId, { type: 'confirm' });
    delete state.updateOnly;
    state.base = base;
    return state;
}

const fieldItem = (items: PlanItem[], id: string, field: string) =>
    items.find(i => (i.kind === 'field' || i.kind === 'field-both') && i.person === id && i.field === field);

describe('treeBacks and resolveShareField (spec 179 §5)', () => {
    it('a source cited for the fact or a proven / probable fact is the tree\'s reason; the person\'s own citations are none for the name', () => {
        const p = person('x', 'Josef', 'Lána', { birthDate: '1900', deathDate: '1960', birthSourceIds: ['s1'], sourceIds: ['s2'] });
        expect(treeBacks(p, 'birthDate')).toBe(true);
        expect(treeBacks(p, 'birthPlace')).toBe(true);
        expect(treeBacks(p, 'deathDate')).toBe(false);
        expect(treeBacks(p, 'firstName')).toBe(false);
        expect(treeBacks({ ...p, deathStatus: 'probable' }, 'deathDate')).toBe(true);
        expect(treeBacks({ ...p, deathStatus: 'proven' }, 'deathPlace')).toBe(true);
        expect(treeBacks(undefined, 'birthDate')).toBe(false);
    });

    it('a date or place without a reason is the sender\'s correction; with one it waits', () => {
        const plain = person('x', 'Josef', 'Lána', { birthDate: '1900-01-02' });
        expect(resolveShareField(plain, 'birthDate', '1900-01-02', '1900-01-12')).toBe('import');
        expect(resolveShareField(plain, 'deathPlace', 'Písek', 'Strakonice')).toBe('import');
        const backed = { ...plain, birthStatus: 'proven' as const };
        expect(resolveShareField(backed, 'birthDate', '1900-01-02', '1900-01-12')).toBe('walk');
    });

    it('a name or a sex waits unless the reply says it more precisely; another portrait comes alongside', () => {
        const p = person('x', 'J.', 'Lána');
        expect(resolveShareField(p, 'firstName', 'J.', 'Josef')).toBe('import');
        expect(resolveShareField(p, 'lastName', 'Lána', 'Lánová')).toBe('walk');
        expect(resolveShareField(p, 'gender', 'male', 'female')).toBe('walk');
        expect(resolveShareField(p, 'photo', BIG, png(300, 300))).toBe('both');
    });

    it('a smaller copy of the same shape is a share\'s copy; another shape or a larger one is not', () => {
        expect(isShrunkImage(SMALL, BIG)).toBe(true);
        expect(isShrunkImage(BIG, SMALL)).toBe(false);
        expect(isShrunkImage(png(200, 400), BIG)).toBe(false);
        const own = { id: 'm1', dataUrl: BIG };
        expect(isShrunkCopy({ id: 'm1', dataUrl: SMALL }, own)).toBe(true);
        expect(isShrunkCopy({ id: 'm1', dataUrl: png(300, 300), shrunkFrom: { w: 400, h: 500 } }, own)).toBe(true);
        expect(isShrunkCopy({ id: 'm2', dataUrl: SMALL }, own)).toBe(false);
        expect(isShrunkCopy({ id: 'm1', dataUrl: SMALL }, undefined)).toBe(false);
    });
});

describe('scope s): the plan and the write take what the sender changed against the share', () => {
    beforeAll(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(AT));
    });
    afterAll(() => { vi.useRealTimers(); });
    beforeEach(() => {
        vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never);
    });

    it('the plan: the date correction and the note line on, the backed date waiting, no portrait, no item for the unchanged', () => {
        const base = sharedTree();
        const tree = ownerNow(base);
        const reply = replyOf(base);
        const plan = buildPlan(replyState(tree, reply, base), choices('s'));
        expect(fieldItem(plan.items, 'bohuslav', 'birthDate')).toMatchObject({ kind: 'field', before: '1901-03-02', after: '1901-03-12', on: true });
        expect(fieldItem(plan.items, 'bohuslav', 'notes')).toMatchObject({ kind: 'field', on: true });
        expect((fieldItem(plan.items, 'bohuslav', 'notes') as { after: string }).after).toContain('Mlýn v Klenovci prodal 1938.');
        expect(fieldItem(plan.items, 'otakar', 'birthDate')).toMatchObject({ kind: 'field', on: false, walk: true });
        expect(fieldItem(plan.items, 'otakar', 'photo')).toBeUndefined();
        expect(fieldItem(plan.items, 'marie', 'birthPlace')).toBeUndefined();
        expect(plan.items.some(i => i.kind === 'person-add' && i.id === 'jaroslava')).toBe(true);
    });

    it('the write: corrections in the tree, the owner\'s own edit since the share stays, the portrait the tree\'s', async () => {
        const base = sharedTree();
        const tree = ownerNow(base);
        const reply = replyOf(base);
        const result = await applyPlan(buildPlan(replyState(tree, reply, base), choices('s')), tree, reply);
        expect(result.issues).toEqual([]);
        expect(result.ok).toBe(true);
        const after = result.data;
        const b = after.persons['bohuslav' as PersonId];
        expect(b.birthDate).toBe('1901-03-12');
        expect(b.notes).toContain('Mlynář.');
        expect(b.notes).toContain('Mlýn v Klenovci prodal 1938.');
        const o = after.persons['otakar' as PersonId];
        expect(o.birthDate).toBe('1931-05-14');
        expect(o.photo).toBe(BIG);
        expect(after.persons['marie' as PersonId].birthPlace).toBeUndefined();
        expect(Object.values(after.persons).filter(p => p.firstName === 'Jaroslava')).toHaveLength(1);
    });

    it('scope c) for comparison fills the birthplace the owner took out (what s) avoids)', async () => {
        const base = sharedTree();
        const tree = ownerNow(base);
        const reply = replyOf(base);
        const result = await applyPlan(buildPlan(replyState(tree, reply, base), choices('c', { rules: undefined })), tree, reply);
        expect(result.data.persons['marie' as PersonId].birthPlace).toBe('Bechyně');
    });

    it('a smaller copy of the tree\'s file with the same id is the tree\'s file: joined, not new', () => {
        const base = sharedTree();
        const file = (dataUrl: string, o: Partial<Attachment> = {}): Attachment => ({
            id: 'med-mlyn', name: 'mlyn.png', mimeType: 'image/png', dataUrl, sizeBytes: 1500,
            places: [{ personId: 'bohuslav' as PersonId }], ...o,
        } as Attachment);
        base.media = { 'med-mlyn': file(BIG) };
        const tree = ownerNow(base);
        const reply = replyOf(base);
        reply.media = { 'med-mlyn': file(SMALL, { shrunkFrom: { w: 400, h: 500 } }) };
        const plan = buildPlan(replyState(tree, reply, base), choices('s'));
        expect(plan.items.find(i => i.kind === 'media' && i.id === 'med-mlyn')).toMatchObject({ joinedWith: 'med-mlyn' });
    });

    /**
     * The share with the living protected (B078): Hynek Brázda and Alžběta married "u Jany Krtkové, Quenby", he was born
     * there, Jana lives. Back comes a whole file with only a note about Hynek's father.
     */
    async function protectedReply(change: (tree: StromData) => void, more: (reply: StromData) => void = () => {}) {
        const shared: StromData = { persons: {}, partnerships: {} };
        for (const p of [
            person('otec', 'Vojtěch', 'Brázda', { birthDate: '1810', deathDate: '1870' }),
            person('hynek', 'Hynek', 'Brázda', { birthDate: '1840', deathDate: '1900', birthPlace: 'u Jany Krtkové, Quenby' }),
            person('alzbeta', 'Alžběta', 'Brázdová', { gender: 'female', birthDate: '1845', deathDate: '1910' }),
            person('jana', 'Jana', 'Krtková', { gender: 'female', birthDate: '1961-03-04' }),
        ]) shared.persons[p.id] = p;
        const u = 'u1' as PartnershipId;
        shared.partnerships[u] = { id: u, person1Id: 'hynek' as PersonId, person2Id: 'alzbeta' as PersonId, childIds: [], status: 'married',
            startDate: '1865', startPlace: 'u Jany Krtkové, Quenby', note: 'Svatba na podzim.', address: 'čp. 4' };
        for (const id of ['hynek', 'alzbeta']) shared.persons[id as PersonId].partnerships = [u];
        const sent = protectForOutput(shared, 'initials', 'share');
        const tree = structuredClone(shared), reply = structuredClone(sent), base = structuredClone(sent);
        change(tree);
        reply.persons['otec' as PersonId].notes = 'Tesař.';
        more(reply);
        const back = restoreReply(reply, base, tree, 'initials');
        const plan = buildPlan(replyState(tree, reply, base), choices('s', { source: { ...SOURCE, protectedIds: replyProtectedIds(tree, reply, 'initials') } }));
        const result = await applyPlan(plan, tree, reply);
        expect(result.issues).toEqual([]);
        return { tree, plan, back, after: result.data, u };
    }

    const couple = (d: StromData) => d.partnerships['u1' as PartnershipId];
    const of = (d: StromData, id: string) => d.persons[id as PersonId];

    it('a couple\'s detail the owner rewrote since the share stays, its items say nothing of it (0101)', async () => {
        const { after, tree, plan } = await protectedReply(t => { couple(t).startPlace = 'Quenby'; couple(t).startDate = '1866'; });
        expect(couple(after)).toEqual(couple(tree));
        expect(plan.items.filter(i => i.kind === 'relation' || i.kind === 'couple-fill')).toEqual([]);
        expect(of(after, 'otec').notes).toBe('Tesař.');
    });

    it('a couple\'s detail the owner took out since the share does not come back', async () => {
        const { after, tree, plan } = await protectedReply(t => { delete couple(t).startPlace; delete couple(t).note; delete couple(t).address; });
        expect(couple(after)).toEqual(couple(tree));
        expect(plan.items.filter(i => i.kind === 'couple-fill')).toEqual([]);
    });

    it('a couple\'s detail the sender changed is still a difference of its own, beside what stays', async () => {
        const { after, plan } = await protectedReply(t => { couple(t).startPlace = 'Quenby'; },
            r => { couple(r).startDate = '1865-10-03'; couple(r).endDate = '1900'; });
        expect(plan.items.filter(i => i.kind === 'relation')).toEqual([{ kind: 'relation', key: 'marriage|u1', rel: 'marriage', choice: 'import', union: 'u1', fields: ['startDate', 'endDate'] }]);
        expect(couple(after)).toMatchObject({ startDate: '1865-10-03', startPlace: 'Quenby', endDate: '1900' });
    });

    it('someone who died since the share gets no initials as other forms of the name', async () => {
        const { after, tree, plan } = await protectedReply(t => { of(t, 'jana').deathDate = '2026-05-01'; });
        expect(of(after, 'jana')).toEqual(of(tree, 'jana'));
        expect(plan.items.filter(i => i.kind === 'fill')).toEqual([]);
    });

    it('a birthplace the owner took out since the share leaves no value of the import behind', async () => {
        const { after, tree } = await protectedReply(t => { delete of(t, 'hynek').birthPlace; });
        expect(of(after, 'hynek')).toEqual(of(tree, 'hynek'));
    });

    it('the undo of the merge gives the tree as it was', async () => {
        const base = sharedTree();
        const tree = ownerNow(base);
        const reply = replyOf(base);
        const result = await applyPlan(buildPlan(replyState(tree, reply, base), choices('s')), tree, reply);
        const after = result.data;
        after.merges = [...(after.merges ?? []), result.record];
        const res = applyUndo(result.record, after, { at: '2026-06-20T09:00:00.000Z' });
        expect(res.kept).toEqual([]);
        expect(res.record.state).toBe('undone');
        const plain = (d: StromData) => {
            const out = structuredClone(d) as unknown as Record<string, unknown>;
            delete out.merges;
            for (const k of Object.keys(out)) {
                const v = out[k];
                if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) delete out[k];
            }
            return out;
        };
        expect(plain(res.data)).toEqual(plain(tree));
    });
});

describe('the guide\'s start for a reply (freshChoices, rulesForScope)', () => {
    let store: Map<string, string>;
    beforeEach(() => {
        store = new Map<string, string>();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => { store.set(k, v); },
            removeItem: (k: string) => { store.delete(k); },
        });
        setLanguage('en');
    });
    afterEach(() => { vi.unstubAllGlobals(); });

    const src = (source: PlanSource, base?: StromData): WizardSource => ({ source, targetTreeId: 't1' as TreeId, targetName: 'Klenovcovi', ...(base ? { base } : {}) });

    it('a reply with its baseline starts at s) under "More precise"; without one, a GEDCOM file or another tree at a)', () => {
        const base = sharedTree();
        const s = freshChoices(src(SOURCE, base), {} as MergeState);
        expect(s.scope).toBe('s');
        expect(s.rules).toEqual({ all: 'precise' });
        expect(freshChoices(src(SOURCE), {} as MergeState).scope).toBe('a');
        for (const kind of ['ged', 'tree', 'json'] as const) {
            const c = freshChoices(src({ kind, label: 'x', persons: 3 }, base), {} as MergeState);
            expect(c.scope, kind).toBe('a');
            expect(c.rules, kind).toBeUndefined();
        }
    });

    it('rulesForScope: into s) the default becomes "More precise", out of it goes back; chosen rules stay', () => {
        expect(rulesForScope(undefined, 'a', 's')).toEqual({ all: 'precise' });
        expect(rulesForScope({ all: 'mine' }, 'c', 's')).toEqual({ all: 'precise' });
        expect(rulesForScope({ all: 'import' }, 'c', 's')).toEqual({ all: 'import' });
        expect(rulesForScope({ all: 'mine', kind: { places: 'import' } }, 'c', 's')).toEqual({ all: 'mine', kind: { places: 'import' } });
        expect(rulesForScope({ all: 'precise' }, 's', 'a')).toBeUndefined();
        expect(rulesForScope({ all: 'precise', person: { ['otakar' as PersonId]: 'import' } } as never, 's', 'c'))
            .toEqual({ all: 'precise', person: { otakar: 'import' } });
        expect(rulesForScope({ all: 'precise' }, 'c', 'd')).toEqual({ all: 'precise' });
    });
});

describe('the counts of a reply (shareReplySummary)', () => {
    it('new people, the changed people and details by kind, what waits; the shrunk portrait and the owner\'s gap are none', () => {
        const base = sharedTree();
        const s = shareReplySummary(ownerNow(base), replyOf(base), base);
        expect(s).toMatchObject({ newPersons: 1, changedPersons: 2, changedFields: 3, toDecide: 1, heldBack: 0, heldHouses: 0 });
        expect([...s.fieldKinds].sort()).toEqual(['date', 'note']);
    });

    it('the protected people of the tree are not counted; held back people and houses are', () => {
        const base = sharedTree();
        const s = shareReplySummary(ownerNow(base), replyOf(base), base, {
            protectedIds: ['otakar' as PersonId],
            heldBack: [{ id: 'marie' as PersonId, fields: ['birthDate'] }, { kind: 'house', id: 'h1' as HouseId, fields: ['houseName'] }],
        });
        expect(s).toMatchObject({ newPersons: 1, changedPersons: 1, changedFields: 2, toDecide: 0, heldBack: 1, heldHouses: 1 });
    });
});

describe('a change packet of a reply: Accept keeps a detail the tree has a source for', () => {
    it('summarizeChangePacket lists it under To decide; applyPacketOntoData keeps the tree\'s value, takes the rest', () => {
        const base = sharedTree();
        const tree = ownerNow(base);
        const packet = buildChangePacket(base, replyOf(base), { baseExportId: 'exp-1' });
        const summary = summarizeChangePacket(tree, packet, base);
        expect(summary.toDecide).toEqual([{ name: expect.stringContaining('Otakar'), field: 'birthDate', tree: '1931-05-14', theirs: '1931-05-15' }]);
        const after = applyPacketOntoData(tree, packet, base);
        expect(after.persons['otakar' as PersonId].birthDate).toBe('1931-05-14');
        expect(after.persons['bohuslav' as PersonId].birthDate).toBe('1901-03-12');
    });

    it('a smaller copy of the tree\'s file never replaces it', () => {
        const base = sharedTree();
        const file = (dataUrl: string, o: Partial<Attachment> = {}): Attachment => ({
            id: 'med-mlyn', name: 'mlyn.png', mimeType: 'image/png', dataUrl, sizeBytes: 1500,
            places: [{ personId: 'bohuslav' as PersonId }], ...o,
        } as Attachment);
        base.media = { 'med-mlyn': file(BIG) };
        const tree = ownerNow(base);
        const reply = replyOf(base);
        reply.media = { 'med-mlyn': file(SMALL, { shrunkFrom: { w: 400, h: 500 }, title: 'Mlýn' }) };
        const packet = buildChangePacket(base, reply, { baseExportId: 'exp-1' });
        const m = applyPacketOntoData(tree, packet, base).media?.['med-mlyn'];
        expect(m?.dataUrl).toBe(BIG);
        expect(m?.shrunkFrom).toBeUndefined();
        expect(m?.title).toBe('Mlýn');
    });
});
