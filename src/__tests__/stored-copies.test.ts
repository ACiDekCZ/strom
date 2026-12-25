/**
 * The space of the baselines and the backups (B093): compressed text, images
 * as references to the pool; older records converted in the background with
 * nothing lost on the way. Storage in memory with faults; invented people.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const stores = new Map<string, Map<string, unknown>>();
function st(name: string): Map<string, unknown> {
    let m = stores.get(name);
    if (!m) { m = new Map(); stores.set(name, m); }
    return m;
}
/** A write refused as by a full storage: `store:key prefix`. */
let full: string | null = null;
const refused = (store: string, key: string): boolean => full !== null && `${store}:${key}`.startsWith(full);
const quota = (): Error => Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });

vi.mock('../storage.js', () => ({
    StorageManager: {
        async get<T>(store: string, key: string): Promise<T | null> {
            const v = st(store).get(key);
            return v === undefined ? null : structuredClone(v) as T;
        },
        async set(store: string, key: string, value: unknown): Promise<void> {
            if (refused(store, key)) throw quota();
            st(store).set(key, structuredClone(value));
        },
        async setTogether(writes: { store: string; key: string; value: unknown }[], deletes: { store: string; key: string }[] = []): Promise<void> {
            if (writes.some(w => refused(w.store, w.key))) throw quota();
            for (const d of deletes) st(d.store).delete(d.key);
            for (const w of writes) st(w.store).set(w.key, structuredClone(w.value));
        },
        async delete(store: string, key: string): Promise<void> { st(store).delete(key); },
        async keys(store: string): Promise<string[]> { return [...st(store).keys()]; },
        async getAll<T>(store: string): Promise<T[]> { return [...st(store).values()].map(v => structuredClone(v)) as T[]; },
        async getMany<T>(store: string, keys: string[]): Promise<Map<string, T | null>> {
            return new Map(keys.map(k => [k, st(store).has(k) ? structuredClone(st(store).get(k)) as T : null]));
        },
        async flush(): Promise<void> {},
    },
}));
const settings = { encryption: false };
vi.mock('../settings.js', () => ({ SettingsManager: { isEncryptionEnabled: () => settings.encryption } }));

import { CryptoSession, isEncrypted } from '../crypto.js';
import { collectPoolGarbage, collectPoolGarbageLocked, POOL_UNUSED_GRACE_MS, POOL_UNUSED_KEY, registerPoolReferences, withPoolLock } from '../media-pool.js';
import { isPackedText, isSealed, packText, unpackText, type PackedText } from '../packed-text.js';
import { parseWithImages, renameImages, sameJson, takeImagesOut } from '../pooled-json.js';
import {
    convertOldBaselines, deleteBaselineRecords, hasBaseline, listBaselines, loadBaseline, loadSideRecord,
    PACK_MIN, reencodeAllBaselines, saveBaseline, saveBaselineJson, saveSideRecord,
} from '../share-baselines.js';
import {
    CLEAN_LOADS_KEPT, convertOldSnapshots, createSnapshot, getSnapshotJson, listSnapshots, reencodeAllSnapshots, SNAPSHOTS_TRIMMED_EVENT, type SnapshotTrim,
} from '../snapshots.js';
import { buildChangePacket, applyPacketOntoData } from '../share-diff.js';
import type { PersonId, StromData } from '../types.js';

registerPoolReferences('trees', async () => []);
registerPoolReferences('memory', async () => []);

/** A JPEG-looking data URL of `n` seeded bytes. */
function image(seed: number, n = 6000): string {
    const bytes = new Uint8Array(n);
    let x = seed * 2654435761 >>> 0;
    for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) >>> 0; bytes[i] = x >>> 24; }
    return 'data:image/jpeg;base64,' + Buffer.from(bytes).toString('base64');
}

function tree(people = 200, images = 3): StromData {
    const persons: Record<string, unknown> = {};
    for (let i = 0; i < people; i++) {
        persons[`p${i}`] = {
            id: `p${i}`, firstName: `Person ${i} "Žluťoučký" 👩‍👩‍👧`, lastName: 'Invented', gender: 'male', partnerships: [], parentIds: [], childIds: [],
            notes: 'data: in a text, "data:image/png;base64,AAAA" and a \\ backslash', ...(i < images ? { photo: image(i + 1) } : {}),
        };
    }
    return { version: 24, persons, partnerships: {} } as unknown as StromData;
}

const images = (): string[] => [...st('media').keys()].filter(k => k !== POOL_UNUSED_KEY);
const aWeekLater = (): Promise<number> => withPoolLock(() => collectPoolGarbageLocked(Date.now() + POOL_UNUSED_GRACE_MS));
const record = (key: string): { packed?: PackedText; plain?: string; blob?: Blob; encrypted?: unknown; lost?: true } => st('shareBaselines').get(key) as never;
/** A baseline as 3.41 kept it. */
const old = (key: string, treeId: string, json: string, more: object = {}): void => {
    st('shareBaselines').set(key, { exportId: key, treeId, savedAt: 1000, plain: json, ...more });
};
const bytesOf = (store: string): number => [...st(store).values()].reduce((n: number, v) => {
    const r = v as { packed?: PackedText; plain?: string; bytes?: ArrayBuffer };
    return n + (r.packed?.data.byteLength ?? r.plain?.length ?? r.bytes?.byteLength ?? 0);
}, 0);

beforeEach(() => { stores.clear(); full = null; settings.encryption = false; vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { CryptoSession.lock(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('a text with its images taken out', () => {
    const ids = (urls: Set<string>): Promise<Map<string, string>> => Promise.resolve(new Map([...urls].map(u => {
        const id = `p:${Buffer.from(u.slice(-40)).toString('hex')}`;
        st('media').set(id, { text: u });
        return [u, id];
    })));

    it('gives the same text back as a text and as a file', async () => {
        const json = JSON.stringify(tree(4, 3));
        const whole = await takeImagesOut(json, ids);
        expect(whole.length).toBeLessThan(json.length / 5);
        expect(await takeImagesOut(new Blob([json]), ids)).toBe(whole);
        expect(JSON.parse(whole).persons.p3).toEqual(JSON.parse(json).persons.p3);
    });

    it('cut at every place (emoji, combining marks, CJK, an image across it): the same text', async () => {
        const url = image(5, 1500);
        const json = JSON.stringify({ a: '👩‍👩‍👧 e\u0301 漢字', p: url, q: ['"data:x', url, '漢'], z: '\\' });
        const blob = new Blob([json]);
        const whole = await takeImagesOut(json, ids);
        expect(whole).not.toContain(url);
        const bytes = blob.size;
        // Each size of a piece moves every cut: all the places around the images' ends and the characters of more bytes.
        for (let size = 1; size <= 60; size++) expect(await takeImagesOut(blob, ids, size)).toBe(whole);
        for (let size = bytes - 80; size <= bytes; size++) expect(await takeImagesOut(blob, ids, size)).toBe(whole);
        expect(await sameJson(whole, new Set(images()), blob)).toBe(true);
    });

    it('a property named as an image, an escaped and a short one stay in the text', async () => {
        const json = JSON.stringify({ [image(1)]: 1, a: `${image(2)}\n`, b: 'data:image/png;base64,AA', c: `x "${image(3)}" y` });
        expect(await takeImagesOut(json, ids)).toBe(json);
    });

    it('references are renamed only where they are asked for', () => {
        const text = JSON.stringify({ a: '\u0000sm:p:ab', b: '\u0000sm:p:cd' });
        expect(JSON.parse(renameImages(text, new Map([['p:ab', 'e:ff']])))).toEqual({ a: '\u0000sm:e:ff', b: '\u0000sm:p:cd' });
    });

    it('packed text: emoji, combining marks and CJK as they were, with a BOM too', async () => {
        const text = '\ufeffe\u0301 漢字 👩‍👩‍👧 \u0000 "x"'.repeat(50);
        expect(await unpackText(await packText(text, false))).toBe(text);
        await CryptoSession.unlock('a-password-1');
        const sealed = await packText(text, true);
        expect(isSealed(sealed)).toBe(true);
        expect(await unpackText(sealed)).toBe(text);
        CryptoSession.lock();
        await expect(packText(text, true)).rejects.toThrow();
    });

    it('an image gone: no data rather than damaged ones', async () => {
        const text = await takeImagesOut(JSON.stringify(tree(1, 1)), ids);
        const [id] = images();
        expect(await sameJson(text, new Set([id]), 'other')).toBe(false);
        st('media').clear();
        expect(await parseWithImages(text, [id])).toBeNull();
    });
});

describe('a baseline', () => {
    it('is compressed, its images in the pool shared with another; read back it is the same', async () => {
        const data = tree();
        const json = JSON.stringify(data);
        expect(await saveBaseline('t1', 'a', data, 1000, 'initials', undefined, 'gift')).toBe(true);
        expect(await saveBaselineJson('t1', 'b', new Blob([json]), 2000)).toBe(true);
        expect(images()).toHaveLength(3);
        expect(record('a').plain).toBeUndefined();
        expect(bytesOf('shareBaselines')).toBeLessThan(json.length / 8);
        expect(JSON.stringify(await loadBaseline('a'))).toBe(json);
        expect(JSON.stringify(await loadBaseline('b'))).toBe(json);
        expect((await listBaselines('t1')).map(b => [b.exportId, b.kind, Object.keys(b.media).length])).toEqual([['b', null, 3], ['a', 'gift', 3]]);
    });

    it('its image named by nothing else outlives the cleanup, and goes once the baseline is deleted', async () => {
        await saveBaseline('t1', 'a', tree(), 1000);
        await collectPoolGarbage();
        await aWeekLater();
        expect(images()).toHaveLength(3);
        expect(await loadBaseline('a')).not.toBeNull();
        await deleteBaselineRecords(['a']);
        await collectPoolGarbage();
        await aWeekLater();
        expect(images()).toHaveLength(0);
        expect(st('shareBaselines').size).toBe(0);
    });

    it('a form it does not know (a newer version\'s) is "none": nothing falls, nothing is deleted', async () => {
        st('shareBaselines').set('new', { exportId: 'new', treeId: 't1', savedAt: 5, packed: { v: 2, data: new ArrayBuffer(4) } });
        expect(await loadBaseline('new')).toBeNull();
        expect(await convertOldBaselines()).toBe(0);
        expect(st('shareBaselines').has('new')).toBe(true);
    });

    it('an image gone from the pool: not usable, not damaged', async () => {
        await saveBaseline('t1', 'a', tree(), 1000);
        st('media').delete(images()[0]);
        expect(await hasBaseline('a')).toBe(false);
        expect(await loadBaseline('a')).toBeNull();
    });

    it('encryption on, off and on again: nothing readable stays, the data the same', async () => {
        const json = JSON.stringify(tree());
        await saveBaselineJson('t1', 'a', json, 1000, { privacy: 'initials', kind: 'share', seq: 2 });
        await CryptoSession.unlock('a-password-1');
        for (const on of [true, false, true]) {
            settings.encryption = on;
            expect(await reencodeAllBaselines()).toBe(0);
            expect(isSealed(record('a').packed!)).toBe(on);
            expect(images().every(id => id.startsWith(on ? 'e:' : 'p:'))).toBe(true);
            expect(images()).toHaveLength(3);
            expect(JSON.stringify(await loadBaseline('a'))).toBe(json);
        }
        expect((await listBaselines('t1'))[0]).toMatchObject({ privacy: 'initials', kind: 'share', seq: 2, usable: true });
        CryptoSession.lock();
        expect(await hasBaseline('a')).toBe(false);
        expect(await saveBaseline('t1', 'b', tree(), 2000)).toBe(false);
    });
});

describe('the baselines of an older version converted', () => {
    it('one after another, byte for byte; a side record and a small one too', async () => {
        const json = JSON.stringify(tree());
        old('a', 't1', json, { privacy: 'initials' });
        st('shareBaselines').set('b', { exportId: 'b', treeId: 't1', savedAt: 2000, blob: new Blob([json]) });
        old('history:r', 'history:r', JSON.stringify({ text: 'x'.repeat(PACK_MIN) }));
        old('small', 't1', '{"persons":{}}');
        expect(await convertOldBaselines()).toBe(3);
        expect(isPackedText(record('a').packed)).toBe(true);
        expect(record('b').blob).toBeUndefined();
        expect(record('small').plain).toBe('{"persons":{}}');
        for (const key of ['a', 'b']) expect(JSON.stringify(await loadBaseline(key))).toBe(json);
        expect((await listBaselines('t1')).find(b => b.exportId === 'a')).toMatchObject({ savedAt: 1000, privacy: 'initials', kind: null });
        expect(await loadSideRecord('history:r')).toEqual({ text: 'x'.repeat(PACK_MIN) });
        expect(await convertOldBaselines()).toBe(0);
    });

    it('a full storage at any step leaves the old one as it was; later it goes on', async () => {
        const json = JSON.stringify(tree());
        for (const where of ['media:', 'shareBaselines:new:', 'shareBaselines:a']) {
            stores.clear();
            old('a', 't1', json);
            full = where;
            expect(await convertOldBaselines()).toBe(0);
            full = null;
            expect(record('a').plain).toBe(json);
            expect(st('shareBaselines').has('new:a')).toBe(false);
            expect(await convertOldBaselines()).toBe(1);
            expect(JSON.stringify(await loadBaseline('a'))).toBe(json);
        }
    });

    it('interrupted after the new record was written beside: the rest goes, the old one is converted anew', async () => {
        const json = JSON.stringify(tree());
        old('a', 't1', json);
        st('shareBaselines').set('new:a', { form: { packed: { v: 1, data: new ArrayBuffer(3) } } });
        expect((await listBaselines('t1')).map(b => b.exportId)).toEqual(['a']);
        expect(await convertOldBaselines()).toBe(1);
        expect(st('shareBaselines').has('new:a')).toBe(false);
        expect(JSON.stringify(await loadBaseline('a'))).toBe(json);
    });

    it('a new form that reads differently is thrown away', async () => {
        const json = JSON.stringify(tree());
        old('a', 't1', json.replace('"version":24', '"version": 24'));
        const { StorageManager } = await import('../storage.js');
        const get = StorageManager.get.bind(StorageManager);
        vi.spyOn(StorageManager, 'get').mockImplementation(async (store: string, key: string) => {
            const rec = await get(store as never, key) as { form?: { packed: PackedText } } | null;
            if (key === 'new:a' && rec?.form) rec.form.packed = await packText('{"other":1}', false);
            return rec as never;
        });
        expect(await convertOldBaselines()).toBe(0);
        expect(record('a').plain).toContain('"version": 24');
        expect(st('shareBaselines').has('new:a')).toBe(false);
    });

    it('encrypted ones wait for the unlock and never lie open', async () => {
        const json = JSON.stringify(tree());
        settings.encryption = true;
        await CryptoSession.unlock('a-password-1');
        const salt = CryptoSession.getSalt()!;
        st('shareBaselines').set('a', { exportId: 'a', treeId: 't1', savedAt: 1000, encrypted: await CryptoSession.encrypt(json) });
        CryptoSession.lock();
        expect(await convertOldBaselines()).toBe(0);
        expect(isEncrypted(record('a').encrypted)).toBe(true);
        await CryptoSession.unlock('a-password-1', salt);
        expect(await convertOldBaselines()).toBe(1);
        expect(isSealed(record('a').packed!)).toBe(true);
        expect(images().every(id => id.startsWith('e:'))).toBe(true);
        expect(JSON.stringify(await loadBaseline('a'))).toBe(json);
    });

    it('a change file and a reply over a converted one are the very same as before', async () => {
        const base = tree();
        old('a', 't1', JSON.stringify(base));
        const now = structuredClone(base);
        now.persons['p1' as PersonId].firstName = 'Changed';
        now.persons['p2' as PersonId].photo = image(9);
        const before = JSON.stringify(buildChangePacket((await loadBaseline('a'))!, now, { baseExportId: 'a' }));
        await convertOldBaselines();
        const kept = (await loadBaseline('a'))!;
        const packet = buildChangePacket(kept, now, { baseExportId: 'a' });
        expect(JSON.stringify(packet)).toBe(before);
        expect(JSON.stringify(applyPacketOntoData(base, packet, kept))).toBe(JSON.stringify(applyPacketOntoData(base, packet, base)));
    });
});

const DAY = 86_400_000;
const NOON = Date.parse('2026-12-01T12:00:00Z');
const snapshot = (key: string): { packed?: PackedText; gzip?: string; encrypted?: unknown } => st('snapshots').get(key) as never;

describe('a backup', () => {
    it('with encryption on is compressed before it is encrypted', async () => {
        const data = tree(400, 0);
        const json = JSON.stringify(data);
        settings.encryption = true;
        await CryptoSession.unlock('a-password-1');
        const meta = await createSnapshot('t1', data, 'manual', NOON);
        expect(isSealed(snapshot(meta.id).packed!)).toBe(true);
        expect(meta.sizeBytes).toBeLessThan(json.length / 5);
        expect(JSON.stringify([...st('snapshots').values()])).not.toContain('Invented');
        expect(await getSnapshotJson(meta.id)).toBe(json);
        settings.encryption = false;
        expect(await reencodeAllSnapshots()).toBe(0);
        expect(isSealed(snapshot(meta.id).packed!)).toBe(false);
        expect(await getSnapshotJson(meta.id)).toBe(json);
    });

    it('older forms are converted; a full storage leaves them as they were', async () => {
        const json = JSON.stringify(tree(50, 0));
        const gzip = Buffer.from(new Uint8Array((await packText(json, false)).data)).toString('base64');
        const meta = (id: string): object => ({ id, treeId: 't1', createdAt: NOON, personCount: 50, sizeBytes: gzip.length, reason: 'manual' });
        st('snapshots').set('g', { meta: meta('g'), gzip });
        st('snapshots').set('p', { meta: meta('p'), plain: json });
        expect(await getSnapshotJson('g')).toBe(json);
        full = 'snapshots:new:';
        expect(await convertOldSnapshots()).toBe(0);
        full = 'snapshots:g';
        expect(await convertOldSnapshots()).toBe(0);
        full = null;
        expect(snapshot('g').gzip).toBe(gzip);
        expect(await convertOldSnapshots()).toBe(2);
        expect(snapshot('g').gzip).toBeUndefined();
        expect(snapshot('g').packed!.data.byteLength).toBeLessThan(gzip.length * 0.8);
        for (const id of ['g', 'p']) expect(await getSnapshotJson(id)).toBe(json);
        expect([...st('snapshots').keys()].some(k => k.startsWith('new:'))).toBe(false);
    });

    it('before a load: the newest one with the same data serves, wherever the tree was looked at', async () => {
        const data = tree(5);
        const base = { id: 'r', head: 'h1', fingerprint: 'f1' };
        const auto = await createSnapshot('t1', data, 'auto', NOON);
        const same = await createSnapshot('t1', { ...data, lastFocusPersonId: 'p1' } as StromData, 'pre-research-load', NOON + 1000, base, { reuse: true });
        expect(same.id).toBe(auto.id);
        // It is the backup before the load now: a later daily one does not take its place.
        expect(same).toMatchObject({ reason: 'pre-research-load', research: base });
        const changed = tree(5);
        changed.persons['p1' as PersonId].firstName = 'Else';
        await createSnapshot('t1', changed, 'auto', NOON + 2000);
        expect((await listSnapshots('t1')).map(m => m.id)).toContain(auto.id);
        // Another state: its own backup.
        const other = await createSnapshot('t1', data, 'pre-research-load', NOON + 3000, base, { reuse: true });
        expect(other.id).not.toBe(auto.id);
    });

    it('an image of it gone from the pool is there again', async () => {
        const first = await createSnapshot('t1', tree(5), 'manual', NOON);
        st('media').delete(images()[0]);
        expect((await createSnapshot('t1', tree(5), 'pre-research-load', NOON + 1, null, { reuse: true })).id).toBe(first.id);
        expect(images()).toHaveLength(3);
        expect(await getSnapshotJson(first.id)).toBe(JSON.stringify(tree(5)));
    });

    it('before loads without own edits only the newest are kept; the others as before, and nothing is said of them', async () => {
        const told: SnapshotTrim[] = [];
        const target = new EventTarget();
        vi.stubGlobal('window', target);
        target.addEventListener(SNAPSHOTS_TRIMMED_EVENT, e => told.push((e as CustomEvent<SnapshotTrim>).detail));
        const own = await createSnapshot('t1', tree(1, 0), 'pre-research-load', NOON);
        for (let i = 1; i <= 5; i++) await createSnapshot('t1', tree(1 + i, 0), 'pre-research-load', NOON + i * DAY, null, { clean: true });
        const list = await listSnapshots('t1');
        expect(list).toHaveLength(CLEAN_LOADS_KEPT + 1);
        expect(list.map(m => m.createdAt)).toEqual([NOON + 5 * DAY, NOON + 4 * DAY, NOON]);
        expect(list[2].id).toBe(own.id);
        expect(told).toEqual([]);
    });
});

describe('said when backups went for space', () => {
    it('a removed one a person could want is told, with its cause; those before loads without own edits are not', async () => {
        vi.stubGlobal('navigator', { storage: { estimate: async () => ({ quota: 400_000, usage: 0 }) } });
        const told: SnapshotTrim[] = [];
        const target = new EventTarget();
        vi.stubGlobal('window', target);
        target.addEventListener(SNAPSHOTS_TRIMMED_EVENT, e => told.push((e as CustomEvent<SnapshotTrim>).detail));
        const data = (i: number): StromData => { const d = tree(3, 0); d.persons['p0' as PersonId].photo = image(i, 11_000); return d; };
        for (let i = 1; i <= 5; i++) await createSnapshot('t1', data(i), 'manual', NOON + i * 1000);
        expect(told[0]).toMatchObject({ treeId: 't1', removed: 1, own: true, cause: 'images', storageFull: false });
    });

    it('once a day; once a week when only automatic ones went', async () => {
        const kept = new Map<string, string>();
        vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } });
        const { takeTrimNotice } = await import('../ui/snapshots-ui.js');
        const auto: SnapshotTrim = { treeId: 't1', removed: 1, kept: 5, storageFull: false, cause: 'text' };
        expect(takeTrimNotice(auto, NOON)).toBe(true);
        expect(takeTrimNotice(auto, NOON + 2 * DAY)).toBe(false);
        expect(takeTrimNotice({ ...auto, own: true }, NOON + 2 * DAY)).toBe(true);
        expect(takeTrimNotice({ ...auto, own: true }, NOON + 2.5 * DAY)).toBe(false);
        expect(takeTrimNotice({ ...auto, treeId: 't2' }, NOON)).toBe(true);
        expect(takeTrimNotice(auto, NOON + 9 * DAY)).toBe(true);
    });
});

describe('a side record (the research\'s)', () => {
    it('is no baseline of the tree', async () => {
        await saveSideRecord('research-base:t1', tree(100, 0), 1000);
        expect(await listBaselines('t1')).toEqual([]);
        expect(await loadSideRecord('research-base:t1')).toEqual(tree(100, 0));
    });
});
