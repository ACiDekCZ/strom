/**
 * A big tree stored in parts (spec 160 U3a) through TreeManager: the move
 * from one record (with its backup) and back, the same tree read from the
 * parts ("whole = parts", K1.4), an edit writing only its parts, each part
 * encrypted with its own IV and nothing readable left, a new key rewriting
 * all, the focus stored without the tree, another window's write, a missing
 * part, the delete and what an older app sees.
 *
 * StorageManager is an in-memory, per-store sorted Map with key ranges (as
 * IndexedDB compares string keys); the snapshots and the image pool are the
 * real modules. All data are invented (bigTree).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const stores = new Map<string, Map<string, unknown>>();
function st(name: string): Map<string, unknown> {
    let m = stores.get(name);
    if (!m) { m = new Map(); stores.set(name, m); }
    return m;
}
/** Every setTogether: the keys it wrote and deleted. */
const transactions: { writes: string[]; deletes: string[] }[] = [];
/** A store whose writes fail (a full disk, say). */
let failingStore: string | null = null;
function inRange(key: string, lower: string, upper: string): boolean {
    return key >= lower && key <= upper;
}

vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {},
        async get<T>(store: string, key: string): Promise<T | null> {
            const v = st(store).get(key);
            return v === undefined ? null : structuredClone(v) as T;
        },
        set(store: string, key: string, value: unknown): Promise<void> {
            if (store === failingStore) return Promise.reject(new Error('quota'));
            st(store).set(key, structuredClone(value));
            return Promise.resolve();
        },
        setTogether(writes: { store: string; key: string; value: unknown }[], deletes: { store: string; key: string | { lower: string; upper: string } }[] = []): Promise<void> {
            if (failingStore !== null && writes.some(w => w.store === failingStore)) return Promise.reject(new Error('write failed'));
            transactions.push({ writes: writes.map(w => w.key), deletes: deletes.map(d => typeof d.key === 'string' ? d.key : `${d.key.lower}…`) });
            for (const d of deletes) {
                const m = st(d.store);
                if (typeof d.key === 'string') m.delete(d.key);
                else for (const k of [...m.keys()]) if (inRange(k, d.key.lower, d.key.upper)) m.delete(k);
            }
            for (const w of writes) st(w.store).set(w.key, structuredClone(w.value));
            return Promise.resolve();
        },
        async setTogetherOver(over: { store: string; key: string; same: (stored: unknown) => boolean; held: string[] },
            writes: { store: string; key: string; value: unknown }[], deletes: { store: string; key: string | { lower: string; upper: string } }[] = []): Promise<boolean> {
            if (!over.same(st(over.store).get(over.key) ?? null) || !over.held.every(k => st(over.store).has(k))) return false;
            await this.setTogether(writes, deletes);
            return true;
        },
        async getRange<T>(store: string, lower: string, upper: string): Promise<Map<string, T>> {
            const out = new Map<string, T>();
            for (const [k, v] of st(store)) if (inRange(k, lower, upper)) out.set(k, structuredClone(v) as T);
            return out;
        },
        async deleteRange(store: string, lower: string, upper: string): Promise<void> {
            const m = st(store);
            for (const k of [...m.keys()]) if (inRange(k, lower, upper)) m.delete(k);
        },
        async delete(store: string, key: string): Promise<void> {
            st(store).delete(key);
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
        async getMany<T>(store: string, keys: string[]): Promise<Map<string, T | null>> {
            return new Map(keys.map(k => [k, (st(store).get(k) as T) ?? null]));
        },
        async flush(): Promise<void> {},
    },
}));

import { TreeManager } from '../tree-manager.js';
import { SettingsManager } from '../settings.js';
import { CryptoSession } from '../crypto.js';
import { listSnapshots, getSnapshotJson } from '../snapshots.js';
import { collectPoolGarbageLocked, withPoolLock, POOL_UNUSED_GRACE_MS } from '../media-pool.js';
import { contentFingerprint } from '../research-link.js';
import { expandedData } from '../image-expand.js';
import { PersonId, StromData, TreeId, TreeMetadata } from '../types.js';
import { STROM_DATA_VERSION } from '../version.js';
import { bigTree } from './helpers/big-tree.js';
import { PARTS_DATA_VERSION } from '../tree-parts.js';

const T1 = 't1' as TreeId;
let encryptionOn = false;

function meta(id: string, extra: Partial<TreeMetadata> = {}): TreeMetadata {
    return { id: id as TreeId, name: id, createdAt: '2026-01-01', lastModifiedAt: '2026-01-01', personCount: 0, partnershipCount: 0, sizeBytes: 0, ...extra };
}

function resetTreeManager(trees: TreeMetadata[]): void {
    const tm = TreeManager as unknown as Record<string, unknown>;
    tm.index = { version: 1, activeTreeId: trees[0]?.id ?? null, trees };
    tm.initialized = true;
    tm.saveQueues = new Map();
    tm.unreadableTrees = new Set();
    tm.heldTrees = new Set();
    tm.preMigrationStates = new Map();
    tm.partsTrees = new Set();
    tm.partStates = new Map();
    tm.pendingViews = new Map();
    tm.storedBases = new Map();
}

/** The limits of a small tree in parts (people per part, in parts above, back under). */
function limits(persons: number, backPersons: number, partSize: number): void {
    (globalThis as { __STROM_PARTS?: unknown }).__STROM_PARTS = { persons, backPersons, partSize };
}

async function save(data: StromData, id: TreeId = T1): Promise<void> {
    TreeManager.saveTreeData(id, data);
    await TreeManager.flush(id);
}

async function read(id: TreeId = T1): Promise<StromData> {
    const r = await TreeManager.readTreeData(id);
    if (r.status !== 'ok') throw new Error(r.status);
    return r.data;
}

/** The keys of tree `id`'s records in the store. */
function keysOf(id: string): string[] {
    return [...st('trees').keys()].filter(k => k === id || k.startsWith(id + '~')).sort();
}

function partKeys(id: string): string[] {
    return keysOf(id).filter(k => /~p\d+$/.test(k));
}

function rename(data: StromData, index: number, name: string): string {
    const id = Object.keys(data.persons)[index];
    (data.persons as Record<string, { firstName: string }>)[id].firstName = name;
    return id;
}

beforeEach(() => {
    stores.clear();
    transactions.length = 0;
    encryptionOn = false;
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockImplementation(() => encryptionOn);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    vi.stubGlobal('window', new EventTarget());
    resetTreeManager([meta('t1'), meta('t2')]);
});

afterEach(() => {
    delete (globalThis as { __STROM_PARTS?: unknown }).__STROM_PARTS;
    CryptoSession.lock();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('a big tree moves into parts', () => {
    it('a tree of 20 001 people an older version stored as one record: backed up as it was, then in parts, read back the same', async () => {
        const stored = { ...bigTree(20_001), version: 28 } as StromData;
        st('trees').set('t1', stored);
        resetTreeManager([meta('t1', { dataVersion: 28 })]);
        const data = await read();
        expect(JSON.stringify(data)).toBe(JSON.stringify(stored));
        rename(data, 5, 'Krasava');
        await save(data);

        expect(st('trees').has('t1')).toBe(false);
        const head = st('trees').get('t1~h') as { pooled: number; chunked: number; version: number; parts: number; gen: number };
        expect(head).toMatchObject({ pooled: 1, chunked: 1, version: STROM_DATA_VERSION, parts: 11, gen: 1 });
        expect(partKeys('t1')).toHaveLength(11);
        // The backup "Before the data update" holds the tree as the older version stored it.
        const backups = (await listSnapshots(T1)).filter(m => m.reason === 'pre-migration');
        expect(backups).toHaveLength(1);
        expect(JSON.parse((await getSnapshotJson(backups[0].id))!)).toEqual(stored);
        expect(TreeManager.getTreeMetadata(T1)?.dataVersion).toBe(STROM_DATA_VERSION);

        // Whole = parts: byte for byte, in the same order; the research sees no change.
        resetTreeManager([meta('t1', { dataVersion: STROM_DATA_VERSION })]);
        const again = await read();
        expect(JSON.stringify(again)).toBe(JSON.stringify(data));
        expect(contentFingerprint(again)).toBe(contentFingerprint(data));
        expect(TreeManager.isStoredInParts(T1)).toBe(true);
        // A second save is no second backup.
        rename(again, 6, 'Velena');
        await save(again);
        expect((await listSnapshots(T1)).filter(m => m.reason === 'pre-migration')).toHaveLength(1);
    }, 60_000);

    it('a tree of 50 000 people: whole = parts', async () => {
        const data = bigTree(50_000);
        await save(data);
        expect(partKeys('t1')).toHaveLength(25);
        resetTreeManager([meta('t1')]);
        const again = await read();
        expect(JSON.stringify(again)).toBe(JSON.stringify(data));
        expect(contentFingerprint(again)).toBe(contentFingerprint(data));
    }, 60_000);

    it('a tree that grows over the limit is backed up as one record before its first split', async () => {
        limits(100, 60, 20);
        const data = bigTree(90);
        await save(data);
        expect(keysOf('t1')).toEqual(['t1']);
        const grown = bigTree(130);
        await save(grown);
        expect(st('trees').has('t1')).toBe(false);
        expect(partKeys('t1')).toHaveLength(7);
        const backups = (await listSnapshots(T1)).filter(m => m.reason === 'pre-migration');
        expect(backups).toHaveLength(1);
        expect(JSON.parse((await getSnapshotJson(backups[0].id))!)).toEqual(data);
        expect(JSON.stringify(await read())).toBe(JSON.stringify(grown));
    });

    it('a tree under the limit is stored exactly as before: one record, nothing else', async () => {
        const data = bigTree(2000);
        await save(data);
        expect(keysOf('t1')).toEqual(['t1']);
        expect(st('trees').get('t1')).toEqual(data);
        expect(transactions).toHaveLength(0);
    });
});

describe('an edit writes only its parts', () => {
    it('a changed name: one part and the head', async () => {
        limits(100, 60, 50);
        const data = bigTree(500);
        await save(data);
        transactions.length = 0;
        rename(data, 321, 'Ostruna');
        await save(data);
        expect(transactions).toHaveLength(1);
        const parts = transactions[0].writes.filter(k => /~p\d+$/.test(k));
        expect(parts).toHaveLength(1);
        expect(transactions[0].writes).toContain('t1~h');
        expect(transactions[0].writes).not.toContain('t1~b');
        expect(JSON.stringify(await read())).toBe(JSON.stringify(data));
    });

    it('a new source: the body, no part', async () => {
        limits(100, 60, 50);
        const data = bigTree(500);
        await save(data);
        transactions.length = 0;
        (data.sources as Record<string, unknown>).snew = { id: 'snew', title: 'Kronika Mrholína', excerpts: [] };
        await save(data);
        expect(transactions[0].writes.filter(k => /~p\d+$/.test(k))).toEqual([]);
        expect(transactions[0].writes).toContain('t1~b');
        expect(JSON.stringify(await read())).toBe(JSON.stringify(data));
    });

    it('undo and redo (an older state saved again, then the newer): the tree read is each state', async () => {
        limits(100, 60, 50);
        const before = bigTree(500);
        await save(structuredClone(before));
        const after = structuredClone(before);
        rename(after, 10, 'Drahuna');
        delete (after.persons as Record<string, unknown>)[Object.keys(after.persons)[400]];
        await save(structuredClone(after));
        await save(structuredClone(before));
        expect(JSON.stringify(await read())).toBe(JSON.stringify(before));
        await save(structuredClone(after));
        expect(JSON.stringify(await read())).toBe(JSON.stringify(after));
    });

    it('another window wrote the tree since: every part is written again', async () => {
        limits(100, 60, 50);
        const data = bigTree(500);
        await save(data);
        const head = st('trees').get('t1~h') as { gen: number };
        st('trees').set('t1~h', { ...head, gen: head.gen + 5 });
        transactions.length = 0;
        rename(data, 3, 'Sefona');
        await save(data);
        expect(transactions[0].writes.filter(k => /~p\d+$/.test(k))).toHaveLength(10);
        expect((st('trees').get('t1~h') as { gen: number }).gen).toBe(head.gen + 6);
    });

    it('the research base is stored with the parts, in the same transaction', async () => {
        limits(100, 60, 50);
        resetTreeManager([meta('t1', { research: { id: 'res-1', head: 'h1', fingerprint: 'f1' } as TreeMetadata['research'] })]);
        await save(bigTree(500));
        expect(transactions[transactions.length - 1].writes).toContain('researchBase:t1');
        expect(await TreeManager.researchBaseMatches(T1)).toBe(true);
    });
});

describe('back to one record', () => {
    it('under the lower limit the tree is one record again, nothing of its parts left', async () => {
        limits(100, 60, 20);
        await save(bigTree(150));
        expect(st('trees').has('t1~h')).toBe(true);
        // Between the limits it stays in parts (hysteresis).
        await save(bigTree(80));
        expect(st('trees').has('t1~h')).toBe(true);
        const small = bigTree(50);
        await save(small);
        expect(keysOf('t1')).toEqual(['t1']);
        expect(TreeManager.isStoredInParts(T1)).toBe(false);
        expect(JSON.stringify(await read())).toBe(JSON.stringify(small));
    });

    it('the way back for an older app: one record of the data version before parts, whatever the size', async () => {
        limits(100, 60, 20);
        const data = bigTree(150);
        await save(data);
        expect((await listSnapshots(T1)).filter(m => m.reason === 'pre-migration')).toHaveLength(0);
        expect(await TreeManager.joinTreeParts(T1)).toBe(true);
        expect(keysOf('t1')).toEqual(['t1']);
        const rec = st('trees').get('t1') as StromData;
        expect(rec.version).toBe(PARTS_DATA_VERSION - 1);
        expect(JSON.stringify({ ...rec, version: 0 })).toBe(JSON.stringify({ ...data, version: 0 }));
        expect(TreeManager.getTreeMetadata(T1)?.dataVersion).toBe(PARTS_DATA_VERSION - 1);
        // The backup before the move back holds the tree as it was in parts.
        const before = (await listSnapshots(T1)).filter(m => m.reason === 'pre-migration');
        expect(before).toHaveLength(1);
        expect(JSON.stringify({ ...JSON.parse((await getSnapshotJson(before[0].id))!), version: 0 })).toBe(JSON.stringify({ ...data, version: 0 }));
        // Read and saved here again: backed up as the older app has it, then in parts.
        resetTreeManager([meta('t1', { dataVersion: PARTS_DATA_VERSION - 1 })]);
        const again = await read();
        await save(again);
        expect(st('trees').has('t1~h')).toBe(true);
        expect((await listSnapshots(T1)).filter(m => m.reason === 'pre-migration')).toHaveLength(2);
    });

    it('the way back keeps v30 when the tree keeps kinds of the forms of a name: the older app opens it read-only instead of dropping them (spec 178 K11)', async () => {
        limits(100, 60, 20);
        const data = bigTree(150);
        const first = Object.values(data.persons)[0];
        first.nameVariants = ['Wendo', 'u Kroppwendtů'];
        first.nameFormKinds = { wendo: 'nickname', 'u kroppwendtů': 'houseName' };
        await save(data);
        expect(await TreeManager.joinTreeParts(T1)).toBe(true);
        const rec = st('trees').get('t1') as StromData;
        expect(rec.version).toBe(30);
        expect(rec.persons[first.id].nameFormKinds).toEqual({ wendo: 'nickname', 'u kroppwendtů': 'houseName' });
        expect(TreeManager.getTreeMetadata(T1)?.dataVersion).toBe(30);
    });

    it('the way back keeps v31 when a house has its portrait\'s word: the older app opens it read-only instead of dropping it (spec 145 T14)', async () => {
        limits(100, 60, 20);
        const data = bigTree(150);
        data.houses = { 'bělokamen|16': { name: 'U Fíšků', portraitOff: true } };
        await save(data);
        expect(await TreeManager.joinTreeParts(T1)).toBe(true);
        const rec = st('trees').get('t1') as StromData;
        expect(rec.version).toBe(31);
        expect(rec.houses?.['bělokamen|16']).toEqual({ name: 'U Fíšků', portraitOff: true });
        expect(TreeManager.getTreeMetadata(T1)?.dataVersion).toBe(31);
    });

    it('the way back keeps v32 when a list highlights its people: the older app opens it read-only instead of dropping the highlight (spec 189)', async () => {
        limits(100, 60, 20);
        const data = bigTree(150);
        const pid = Object.keys(data.persons)[0] as PersonId;
        data.personLists = [{ id: 'pl-a', name: 'Vojáci', dynamic: false, personIds: [pid], sort: 'manual', updated: '',
            alert: { on: true, symbol: null, where: { card: true, table: false }, gift: false } }];
        await save(data);
        expect(await TreeManager.joinTreeParts(T1)).toBe(true);
        const rec = st('trees').get('t1') as StromData;
        expect(rec.version).toBe(32);
        expect(rec.personLists?.[0].alert?.on).toBe(true);
    });

    it('the way back keeps v33 with an exhumation or a row of a house linked to a person: 3.39 opens it read-only instead of failing on it or dropping it (1222)', async () => {
        for (const kind of ['exhumation', 'links'] as const) {
            limits(100, 60, 20);
            const data = bigTree(150);
            const pid = Object.keys(data.persons)[0] as PersonId;
            if (kind === 'exhumation') data.persons[pid].events = [{ id: 'ev1', type: 'exhumation', date: '1951' }];
            else data.houses = { 'bělokamen|16': { links: { r1: { person: pid, relation: 'none' } } } };
            await save(data);
            expect(await TreeManager.joinTreeParts(T1)).toBe(true);
            const rec = st('trees').get('t1') as StromData;
            expect(rec.version, kind).toBe(33);
            if (kind === 'exhumation') expect(rec.persons[pid].events).toEqual([{ id: 'ev1', type: 'exhumation', date: '1951' }]);
            else expect(rec.houses?.['bělokamen|16']?.links).toEqual({ r1: { person: pid, relation: 'none' } });
        }
    });

    it('the way back keeps v34 with a list of houses or files: an older app opens it read-only instead of taking it for one of people (spec 191)', async () => {
        limits(100, 60, 20);
        const data = bigTree(150);
        data.personLists = [{ id: 'pl-a', name: 'K návštěvě', dynamic: false, personIds: [], sort: 'manual', updated: '', kind: 'houses', houses: [{ house: 'belokamen|3', name: 'Bělokamen 3' }] }];
        await save(data);
        expect(await TreeManager.joinTreeParts(T1)).toBe(true);
        const rec = st('trees').get('t1') as StromData;
        expect(rec.version).toBe(34);
        expect(rec.personLists).toEqual(data.personLists);
    });

    it('the way back keeps v34 with a name of a lineage given by hand: an app of v33 would drop it on its next save (spec 207)', async () => {
        limits(100, 60, 20);
        const data = bigTree(150);
        const pid = Object.keys(data.persons)[0] as PersonId;
        data.lineageOverrides = { names: { [pid]: 'Kroppwendt z Bělokamene' } };
        await save(data);
        expect(await TreeManager.joinTreeParts(T1)).toBe(true);
        const rec = st('trees').get('t1') as StromData;
        expect(rec.version).toBe(34);
        expect(rec.lineageOverrides).toEqual(data.lineageOverrides);
    });

    it('founders set by hand (v14) and the mark of known names alone do not hold the way back at v34', async () => {
        limits(100, 60, 20);
        const data = bigTree(150);
        data.lineageOverrides = { founders: [Object.keys(data.persons)[0] as PersonId] };
        data.lineNamesKnown = true;
        await save(data);
        expect(await TreeManager.joinTreeParts(T1)).toBe(true);
        expect((st('trees').get('t1') as StromData).version).toBe(PARTS_DATA_VERSION - 1);
    });

    it('without its backup the tree stays in parts, nothing written', async () => {
        limits(100, 60, 20);
        await save(bigTree(150));
        const keys = keysOf('t1');
        failingStore = 'snapshots';
        try {
            expect(await TreeManager.joinTreeParts(T1)).toBe(false);
        } finally {
            failingStore = null;
        }
        expect(keysOf('t1')).toEqual(keys);
        expect(TreeManager.isStoredInParts(T1)).toBe(true);
    });

    it('what an older app sees: no record of the tree, the head naming its images like a tree record with images', async () => {
        limits(100, 60, 20);
        const data = bigTree(150);
        const photo = 'data:image/jpeg;base64,' + Buffer.from(new Uint8Array(3000).map((_, i) => (i * 37) & 255)).toString('base64');
        (data.persons as Record<string, { photo?: string }>)[Object.keys(data.persons)[7]].photo = photo;
        await save(data);
        expect(st('trees').get('t1')).toBeUndefined();
        const head = st('trees').get('t1~h') as { pooled: number; media: Record<string, number> };
        expect(head.pooled).toBe(1);
        expect(Object.keys(head.media)).toHaveLength(1);
        // The image pool's cleanup (any version) keeps the image the tree names.
        await withPoolLock(() => collectPoolGarbageLocked(Date.now() + POOL_UNUSED_GRACE_MS * 3));
        await withPoolLock(() => collectPoolGarbageLocked(Date.now() + POOL_UNUSED_GRACE_MS * 6));
        expect(st('media').has(Object.keys(head.media)[0])).toBe(true);
        resetTreeManager([meta('t1')]);
        expect(await expandedData(await read())).toEqual(data);
    });
});

describe('encrypted', () => {
    it('each part and the body encrypted with its own IV; nothing of the tree readable', async () => {
        limits(100, 60, 50);
        encryptionOn = true;
        await CryptoSession.unlock('parts-password');
        const data = bigTree(500);
        const someone = Object.values(data.persons)[123];
        await save(data);
        const records = keysOf('t1').map(k => st('trees').get(k) as Record<string, unknown>);
        const everything = JSON.stringify(records);
        expect(everything).not.toContain(someone.lastName);
        // Quoted: a short id may turn up by chance inside the ciphertext's base64, a quote never does.
        expect(everything).not.toContain(JSON.stringify(someone.id));
        expect(everything).not.toContain('Matrika');
        const ivs = keysOf('t1').filter(k => !k.endsWith('~h')).map(k => (st('trees').get(k) as { encrypted: { iv: string } }).encrypted.iv);
        expect(ivs).toHaveLength(11);
        expect(new Set(ivs).size).toBe(ivs.length);
        expect((st('trees').get('t1~h') as { sealed?: number }).sealed).toBe(1);
        expect(await TreeManager.isTreeDataEncrypted(T1)).toBe(true);
        expect(await TreeManager.getEncryptedData(T1)).not.toBeNull();
        resetTreeManager([meta('t1')]);
        expect(JSON.stringify(await read())).toBe(JSON.stringify(data));

        CryptoSession.lock();
        resetTreeManager([meta('t1')]);
        expect((await TreeManager.readTreeData(T1)).status).toBe('locked');
        TreeManager.saveTreeData(T1, data);
        await TreeManager.flush(T1);
        expect(TreeManager.isStoredInParts(T1)).toBe(true);
    });

    it('a new key (another unlock) writes every part again; a tree of another password is rescued with it', async () => {
        limits(100, 60, 50);
        encryptionOn = true;
        await CryptoSession.unlock('old-password');
        const data = bigTree(500);
        await save(data);
        CryptoSession.lock();
        await CryptoSession.unlock('new-password');
        resetTreeManager([meta('t1')]);
        expect((await TreeManager.readTreeData(T1)).status).toBe('undecryptable');
        TreeManager.saveTreeData(T1, data);
        await TreeManager.flush(T1);
        expect(transactions).toHaveLength(1);
        expect(await TreeManager.recoverTreeWithPassword(T1, 'wrong')).toBe('wrong-password');
        expect(await TreeManager.recoverTreeWithPassword(T1, 'old-password')).toBe('ok');
        expect(transactions[transactions.length - 1].writes.filter(k => /~p\d+$/.test(k))).toHaveLength(10);
        resetTreeManager([meta('t1')]);
        expect(JSON.stringify(await read())).toBe(JSON.stringify(data));

        // The same password unlocked again (same salt) and the tree read under it: an edit writes its part only.
        const salt = CryptoSession.getSalt()!;
        CryptoSession.lock();
        await CryptoSession.unlock('new-password', salt);
        const again = await read();
        transactions.length = 0;
        rename(again, 1, 'Jarvena');
        await save(again);
        expect(transactions[0].writes.filter(k => /~p\d+$/.test(k))).toHaveLength(1);

        // A password change (read under the old key, written under the new one): every part under the new key.
        CryptoSession.lock();
        await CryptoSession.unlock('changed-password');
        transactions.length = 0;
        TreeManager.saveTreeData(T1, again, { asStored: true });
        await TreeManager.flush(T1);
        expect(transactions[0].writes.filter(k => /~p\d+$/.test(k))).toHaveLength(10);
        resetTreeManager([meta('t1')]);
        expect(JSON.stringify(await read())).toBe(JSON.stringify(again));
    });

    it('an encrypted tree of one record moves into parts and back, encrypted all the way', async () => {
        limits(100, 60, 50);
        encryptionOn = true;
        await CryptoSession.unlock('both-ways');
        const stored = { ...bigTree(500), version: 28 } as StromData;
        st('trees').set('t1', await CryptoSession.encrypt(JSON.stringify(stored)));
        resetTreeManager([meta('t1', { dataVersion: 28 })]);
        const data = await read();
        expect(JSON.stringify(data)).toBe(JSON.stringify(stored));
        await save(data);
        expect(st('trees').has('t1')).toBe(false);
        expect(partKeys('t1')).toHaveLength(10);
        const someone = Object.values(stored.persons)[200];
        const all = (): string => JSON.stringify(keysOf('t1').map(k => st('trees').get(k)));
        expect(all()).not.toContain(someone.lastName);
        // The backup before the move is encrypted too, and holds the tree as it was.
        const backups = (await listSnapshots(T1)).filter(m => m.reason === 'pre-migration');
        expect(backups).toHaveLength(1);
        expect(JSON.stringify(st('snapshots').get(backups[0].id))).not.toContain(someone.lastName);
        expect(JSON.parse((await getSnapshotJson(backups[0].id))!)).toEqual(stored);

        // Back: one encrypted record of the version before parts, its backup encrypted too.
        expect(await TreeManager.joinTreeParts(T1)).toBe(true);
        const backBackups = (await listSnapshots(T1)).filter(m => m.reason === 'pre-migration');
        expect(backBackups).toHaveLength(2);
        for (const b of backBackups) expect(JSON.stringify(st('snapshots').get(b.id))).not.toContain(someone.lastName);
        expect(keysOf('t1')).toEqual(['t1']);
        const rec = st('trees').get('t1') as { encrypted?: boolean };
        expect(rec.encrypted).toBe(true);
        expect(all()).not.toContain(someone.lastName);
        resetTreeManager([meta('t1', { dataVersion: 28 })]);
        const back = await read();
        expect(back.version).toBe(28);
        expect(JSON.stringify({ ...back, version: 0 })).toBe(JSON.stringify({ ...data, version: 0 }));
    });

    it('encryption switched on and off rewrites every part', async () => {
        limits(100, 60, 50);
        const data = bigTree(500);
        await save(data);
        encryptionOn = true;
        await CryptoSession.unlock('pw');
        TreeManager.saveTreeData(T1, data, { asStored: true });
        await TreeManager.flush(T1);
        expect(keysOf('t1').filter(k => k !== 't1~h').every(k => (st('trees').get(k) as { encrypted?: unknown }).encrypted)).toBe(true);
        encryptionOn = false;
        TreeManager.saveTreeData(T1, data, { asStored: true });
        await TreeManager.flush(T1);
        expect(partKeys('t1').every(k => typeof (st('trees').get(k) as { json?: unknown }).json === 'string')).toBe(true);
        expect(JSON.stringify(await read())).toBe(JSON.stringify(data));
    });
});

describe('the focus', () => {
    it('a remembered focus writes only its small record, put over the tree when read; the next save takes it in', async () => {
        limits(100, 60, 50);
        const data = bigTree(500);
        await save(data);
        transactions.length = 0;
        const someone = Object.keys(data.persons)[77];
        expect(TreeManager.saveViewState(T1, { lastFocusPersonId: someone as never, lastFocusDepthUp: 3, lastFocusDepthDown: 1 })).toBe(true);
        await TreeManager.flush(T1);
        expect(transactions).toHaveLength(0);
        expect(st('trees').get('t1~f')).toEqual({ state: { lastFocusPersonId: someone, lastFocusDepthUp: 3, lastFocusDepthDown: 1 } });
        resetTreeManager([meta('t1')]);
        const again = await read();
        expect(again.lastFocusPersonId).toBe(someone);
        expect(again.lastFocusDepthUp).toBe(3);
        await save(again);
        expect(st('trees').has('t1~f')).toBe(false);
        resetTreeManager([meta('t1')]);
        expect((await read()).lastFocusPersonId).toBe(someone);
    });

    it('encrypted: the focus record is encrypted too; a tree of one record saves the focus as before', async () => {
        limits(100, 60, 50);
        encryptionOn = true;
        await CryptoSession.unlock('pw');
        await save(bigTree(500));
        const someone = 'p1f';
        expect(TreeManager.saveViewState(T1, { lastFocusPersonId: someone as never })).toBe(true);
        await TreeManager.flush(T1);
        expect(JSON.stringify(st('trees').get('t1~f'))).not.toContain(JSON.stringify(someone));
        resetTreeManager([meta('t1')]);
        expect((await read()).lastFocusPersonId).toBe(someone);
        // One record: false, the caller saves the tree.
        await save(bigTree(20), 't2' as TreeId);
        expect(TreeManager.saveViewState('t2' as TreeId, { lastFocusPersonId: someone as never })).toBe(false);
    });
});

describe('damage and delete', () => {
    it('a missing part leaves the tree unreadable, and it is never saved over', async () => {
        limits(100, 60, 50);
        const data = bigTree(500);
        await save(data);
        st('trees').delete('t1~p3');
        resetTreeManager([meta('t1')]);
        expect((await TreeManager.readTreeData(T1)).status).toBe('damaged');
        transactions.length = 0;
        TreeManager.saveTreeData(T1, bigTree(10));
        await TreeManager.flush(T1);
        expect(transactions).toHaveLength(0);
        expect(st('trees').has('t1~p4')).toBe(true);
    });

    it('a deleted tree leaves none of its records', async () => {
        limits(100, 60, 50);
        await save(bigTree(500));
        await save(bigTree(30), 't2' as TreeId);
        TreeManager.saveViewState(T1, { lastFocusPersonId: 'p1' as never });
        await TreeManager.flush(T1);
        expect(await TreeManager.deleteTree(T1)).toBe(true);
        expect(keysOf('t1')).toEqual([]);
        expect(keysOf('t2')).toEqual(['t2']);
    });
});
