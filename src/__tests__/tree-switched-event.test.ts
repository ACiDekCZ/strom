/**
 * Another tree opened says `strom:tree-switched` once, whichever way it was
 * opened, and only when the open tree's id and data are the new tree's: what
 * belongs to the tree left (the "On this day" card, its Undo pill) goes by it.
 * The open tree read again says only `strom:data-changed`.
 *
 * StorageManager is replaced by an in-memory, per-store Map (no IndexedDB in
 * the node test env). All data is invented.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

type Stores = Map<string, Map<string, unknown>>;
const stores: Stores = new Map();
function st(name: string): Map<string, unknown> {
    let m = stores.get(name);
    if (!m) { m = new Map(); stores.set(name, m); }
    return m;
}

vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {},
        async get<T>(store: string, key: string): Promise<T | null> {
            // A copy, like IndexedDB: a reader's change is not the stored record's.
            const v = st(store).get(key);
            return v === undefined ? null : structuredClone(v) as T;
        },
        set(store: string, key: string, value: unknown): Promise<void> {
            st(store).set(key, structuredClone(value));
            return Promise.resolve();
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
        async flush(): Promise<void> {},
    },
}));

import { TreeManager } from '../tree-manager.js';
import { DataManager } from '../data.js';
import { SettingsManager } from '../settings.js';
import { StromData, TreeId, TreeMetadata, PersonId } from '../types.js';
import { STROM_DATA_VERSION } from '../version.js';

const T1 = 't1' as TreeId;
const T2 = 't2' as TreeId;
const T3 = 't3' as TreeId;
/** What was said, with the tree and the person open at that moment. */
const said: string[] = [];

function tree(name: string): StromData {
    return {
        version: STROM_DATA_VERSION,
        persons: { p0: { id: 'p0', firstName: name, lastName: 'Kvítková', gender: 'female', partnerships: [], parentIds: [], childIds: [] } },
        partnerships: {},
    } as unknown as StromData;
}

function meta(id: string): TreeMetadata {
    return {
        id: id as TreeId, name: id, createdAt: '2026-01-01', lastModifiedAt: '2026-01-01',
        personCount: 1, partnershipCount: 0, sizeBytes: 0,
    };
}

beforeEach(async () => {
    stores.clear();
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    const target = new EventTarget();
    for (const name of ['data-changed', 'tree-switched']) {
        target.addEventListener(`strom:${name}`, () => {
            said.push(`${name} ${DataManager.getCurrentTreeId()} ${DataManager.getPerson('p0' as PersonId)?.firstName}`);
        });
    }
    vi.stubGlobal('window', target);
    const tm = TreeManager as unknown as {
        index: { version: number; activeTreeId: TreeId | null; trees: TreeMetadata[] };
        initialized: boolean; saveQueues: Map<TreeId, Promise<void>>; unreadableTrees: Set<TreeId>;
    };
    tm.index = { version: 1, activeTreeId: T1, trees: [meta('t1'), meta('t2'), meta('t3')] };
    tm.initialized = true;
    tm.saveQueues = new Map();
    tm.unreadableTrees = new Set();
    st('trees').set('t1', tree('Wendelína'));
    st('trees').set('t2', tree('Blahomila'));
    st('trees').set('t3', tree('Dobrava'));
    (DataManager as unknown as { currentTreeId: TreeId | null }).currentTreeId = null;
    await DataManager.switchTree(T1);
    said.length = 0;
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('strom:tree-switched', () => {
    it('a switch says it once, after data-changed, with the new tree in', async () => {
        expect(await DataManager.switchTree(T2)).toBe(true);
        expect(said).toEqual(['data-changed t2 Blahomila', 'tree-switched t2 Blahomila']);
    });

    it('the open tree opened again or read again is no switch', async () => {
        expect(await DataManager.switchTree(T1)).toBe(true);
        await DataManager.reloadCurrentTree();
        expect(said).toEqual(['data-changed t1 Wendelína', 'data-changed t1 Wendelína']);
    });

    it('two switches at once: only the one that opened its tree says it', async () => {
        const [first, second] = await Promise.all([DataManager.switchTree(T2), DataManager.switchTree(T3)]);
        expect([first, second]).toEqual([false, true]);
        expect(said).toEqual(['data-changed t3 Dobrava', 'tree-switched t3 Dobrava']);
    });

    it('trees of a backup opened: once too', async () => {
        await DataManager.importTreesAsNew([{ name: 'A', data: tree('Radmila') }, { name: 'B', data: tree('Svatava') }]);
        expect(said.filter(s => s.startsWith('tree-switched'))).toEqual([`tree-switched ${DataManager.getCurrentTreeId()} Svatava`]);
        expect(said.filter(s => s.startsWith('data-changed'))).toHaveLength(1);
    });
});
