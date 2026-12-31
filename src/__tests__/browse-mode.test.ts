/**
 * View mode (spec 153) in the data layer: the open tree's metadata keeps it,
 * DataManager.isReadOnly() includes it, beginMutation refuses edits, and the
 * tree still stores its source's state (a followed research) and its focus.
 * StorageManager is an in-memory Map. All data is invented.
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
            return (st(store).get(key) as T) ?? null;
        },
        set(store: string, key: string, value: unknown): Promise<void> {
            st(store).set(key, structuredClone(value));
            return Promise.resolve();
        },
        async setTogether(writes: { store: string; key: string; value: unknown }[], deletes: { store: string; key: string }[] = []): Promise<void> {
            for (const d of deletes) st(d.store).delete(d.key);
            for (const w of writes) st(w.store).set(w.key, structuredClone(w.value));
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
import { DataManager, DataLockedError } from '../data.js';
import { SettingsManager } from '../settings.js';
import { StromData, TreeId, TreeMetadata } from '../types.js';
import { LAST_FOCUSED } from '../model-values.js';

function tree(names: string[]): StromData {
    const persons: StromData['persons'] = {};
    names.forEach((n, i) => {
        persons[`p${i}` as never] = {
            id: `p${i}`, firstName: n, lastName: 'Example', gender: 'female', partnerships: [],
            parentIds: [], childIds: [],
        } as never;
    });
    return { version: 1, persons, partnerships: {} } as StromData;
}

function meta(id: string, name: string): TreeMetadata {
    return {
        id: id as TreeId, name, createdAt: '2026-01-01', lastModifiedAt: '2026-01-01',
        personCount: 0, partnershipCount: 0, sizeBytes: 0,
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

const T1 = 't1' as TreeId;

beforeEach(() => {
    stores.clear();
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('window', new EventTarget());
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

async function openTree(): Promise<void> {
    resetTreeManager([meta('t1', 'Family')]);
    st('trees').set('t1', tree(['Anna', 'Bert']));
    expect(await DataManager.switchTree(T1)).toBe(true);
}

describe('view mode (spec 153) in the data layer', () => {
    it('is the tree\'s own choice, kept in its metadata, and makes the tree read-only', async () => {
        await openTree();
        expect(DataManager.isBrowse()).toBe(false);
        expect(DataManager.isReadOnly()).toBe(false);
        TreeManager.setViewModeTree(T1, true);
        expect(TreeManager.getTreeMetadata(T1)?.viewMode).toBe(true);
        expect(DataManager.isBrowse()).toBe(true);
        expect(DataManager.isReadOnly()).toBe(true);
        expect(DataManager.isBrowseFromFile()).toBe(false);
        TreeManager.setViewModeTree(T1, false);
        expect(TreeManager.getTreeMetadata(T1)).not.toHaveProperty('viewMode');
        expect(DataManager.isReadOnly()).toBe(false);
    });

    it('refuses every edit before anything changes, and leaves the undo history as it was', async () => {
        await openTree();
        DataManager.createPerson({ firstName: 'Cyril', lastName: 'Example', gender: 'male' });
        expect(DataManager.canUndo()).toBe(true);
        TreeManager.setViewModeTree(T1, true);
        const before = JSON.stringify(DataManager.getData());
        expect(() => DataManager.createPerson({ firstName: 'Intruder', lastName: 'Example', gender: 'male' }))
            .toThrow(DataLockedError);
        expect(() => DataManager.addSurnameGroup(['Novak', 'Nowak'])).toThrow(DataLockedError);
        expect(DataManager.beginEditSession()).toBe(false);
        expect(JSON.stringify(DataManager.getData())).toBe(before);
        // Edit: the step from before view mode is still there to undo.
        TreeManager.setViewModeTree(T1, false);
        expect(DataManager.canUndo()).toBe(true);
    });

    it('still stores what its source sends (a followed research) and the focus', async () => {
        await openTree();
        TreeManager.setViewModeTree(T1, true);
        const next = tree(['Anna', 'Bert', 'Dora']);
        expect(DataManager.replaceWithSourceData(T1, next)).toBe(true);
        await TreeManager.flush(T1);
        const stored = st('trees').get('t1') as StromData;
        expect(Object.values(stored.persons).map(p => p.firstName)).toContain('Dora');
        // The focus is remembered (a state save, no edit).
        (DataManager.getData() as StromData).defaultPersonId = LAST_FOCUSED;
        DataManager.saveLastFocus('p1' as never, 2, 3);
        await TreeManager.flush(T1);
        expect((st('trees').get('t1') as StromData).lastFocusPersonId).toBe('p1');
    });
});
