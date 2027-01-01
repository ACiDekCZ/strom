/**
 * A stored tree that is gone or damaged: never an empty tree to edit, never
 * "encrypted and locked", and nothing is written over what is stored until
 * the person puts a backup (or the file the copy was made of) in its place.
 * A tree with nobody in it opens as before. Invented data only.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const stores = new Map<string, unknown>();
let failWrites = false;
vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {},
        async get(store: string, key: string) { return structuredClone(stores.get(`${store}/${key}`)) ?? null; },
        async set(store: string, key: string, value: unknown) {
            if (failWrites) throw new Error('full');
            stores.set(`${store}/${key}`, structuredClone(value));
        },
        async setTogether(items: Array<{ store: string; key: string; value: unknown }>) {
            if (failWrites) throw new Error('full');
            for (const i of items) stores.set(`${i.store}/${i.key}`, structuredClone(i.value));
        },
        async delete(store: string, key: string) { stores.delete(`${store}/${key}`); },
        async heldKeys() { return new Set<string>(); },
        async keys(store: string) { return [...stores.keys()].filter(k => k.startsWith(`${store}/`)).map(k => k.slice(store.length + 1)); },
        async getAll(store: string) { return [...stores].filter(([k]) => k.startsWith(`${store}/`)).map(([, v]) => structuredClone(v)); },
        async getAllByIndex() { return []; },
        async getMany(store: string, keys: string[]) { return new Map(keys.map(k => [k, structuredClone(stores.get(`${store}/${k}`)) ?? null])); },
        async getRange(store: string, lower: string, upper: string) {
            return new Map([...stores].filter(([k]) => k >= `${store}/${lower}` && k < `${store}/${upper}`).map(([k, v]) => [k.slice(store.length + 1), structuredClone(v)]));
        },
        async flush() {},
    },
}));
const backup = vi.hoisted(() => ({ json: '' }));
vi.mock('../snapshots.js', async (original) => ({
    ...await original<object>(),
    createSnapshot: async () => ({ id: 'made' }),
    getSnapshotPayload: async () => ({ json: backup.json, missingImages: 0, createdAt: 1 }),
}));

import { TreeManager } from '../tree-manager.js';
import { DataManager } from '../data.js';
import { SettingsManager } from '../settings.js';
import { STROM_DATA_VERSION, type PersonId, type StromData, type TreeId, type TreeMetadata } from '../types.js';

const BAD = 'bad-tree' as TreeId;
const OTHER = 'other-tree' as TreeId;
const A = 'a' as PersonId;

const tree = (firstName: string): StromData => ({
    version: STROM_DATA_VERSION,
    persons: { a: { id: 'a', firstName, lastName: 'Ostrovid', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] } },
    partnerships: {},
}) as unknown as StromData;

const meta = (id: TreeId, more: object = {}): TreeMetadata => ({
    id, name: id, createdAt: '2026-01-01', lastModifiedAt: '2026-01-01',
    personCount: 1, partnershipCount: 0, sizeBytes: 0, dataVersion: STROM_DATA_VERSION, ...more,
}) as TreeMetadata;

let unreadable: TreeId[];
let blocked: number;
const key = `trees/${BAD}`;

function setUp(badMeta: object = {}): void {
    Object.assign(TreeManager as unknown as Record<string, unknown>, {
        index: { version: 1, activeTreeId: OTHER, trees: [meta(OTHER), meta(BAD, { sourceExportId: 'exp_1', ...badMeta })] },
        initialized: true, saveQueues: new Map(), unreadableTrees: new Set(), treeFailures: new Map(), heldTrees: new Set(),
        unsettledSaves: new Map(), storedBases: new Map(), failedWrites: new Set(), partsTrees: new Set(), partStates: new Map(),
    });
    Object.assign(DataManager as unknown as Record<string, unknown>, {
        data: tree('Other'), currentTreeId: OTHER, viewMode: false, browseFromFile: false, embeddedAllTrees: null,
        activeEmbeddedTreeId: null, embeddedEnvelope: null,
    });
}

/** The same tree's copy, its file open. */
function openFile(): void {
    Object.assign(DataManager as unknown as Record<string, unknown>, {
        data: tree('File'), currentTreeId: null, viewMode: true, browseFromFile: true,
        embeddedEnvelope: { exportId: 'exp_1', exportedAt: '', appVersion: '1', treeName: 'Shared', data: tree('File') },
    });
}

beforeEach(() => {
    stores.clear();
    failWrites = false;
    backup.json = JSON.stringify(tree('Backup'));
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); },
        key: (i: number) => [...store.keys()][i] ?? null, get length() { return store.size; },
    });
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    unreadable = [];
    blocked = 0;
    win.addEventListener('strom:tree-unreadable', e => unreadable.push((e as CustomEvent<{ treeId: TreeId }>).detail.treeId));
    win.addEventListener('strom:save-blocked', () => { blocked++; });
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    setUp();
    stores.set(`trees/${OTHER}`, tree('Other'));
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const DAMAGED: [string, unknown][] = [
    ['{}', {}],
    ['persons: null', { version: STROM_DATA_VERSION, persons: null, partnerships: {} }],
    ['persons as a list', { persons: [], partnerships: {} }],
    ['a text', 'not a tree'],
    ['images in the pool, no data', { pooled: 1 }],
];

describe('a damaged stored tree', () => {
    it.each(DAMAGED)('%s: not opened as an empty tree, and the record stays as it is', async (_name, record) => {
        stores.set(key, record);
        await DataManager.switchTree(BAD);
        expect(TreeManager.treeFailure(BAD)).toBe('damaged');
        expect(DataManager.isLocked()).toBe(true);
        expect(DataManager.isReadOnly()).toBe(true);
        expect(unreadable).toEqual([BAD]);

        TreeManager.saveTreeData(BAD, tree('Stand-in'));
        await TreeManager.flush();
        expect(blocked).toBe(1);
        expect(stores.get(key)).toEqual(record);
        // The list keeps the number of people the tree had.
        expect(TreeManager.getTreeMetadata(BAD)?.personCount).toBe(1);
    });

    it('a tree in parts that lost one of them is damaged, not locked', async () => {
        stores.set(`trees/${BAD}~body`, { head: '{}', order: '' });
        await DataManager.switchTree(BAD);
        expect(TreeManager.treeFailure(BAD)).toBe('damaged');
    });

    it('from an open file: the file stays shown', async () => {
        stores.set(key, {});
        openFile();
        expect(await DataManager.switchToStoredVersion()).toBe(false);
        expect(DataManager.isViewMode()).toBe(true);
        expect(DataManager.getPerson(A)?.firstName).toBe('File');
        expect(unreadable).toEqual([BAD]);
        expect(stores.get(key)).toEqual({});
    });
});

describe('a missing stored tree', () => {
    it('is said, and nothing is written in its place', async () => {
        await DataManager.switchTree(BAD);
        expect(TreeManager.treeFailure(BAD)).toBe('missing');
        expect(DataManager.isReadOnly()).toBe(true);
        TreeManager.saveTreeData(BAD, tree('Stand-in'));
        await TreeManager.flush();
        expect(stores.has(key)).toBe(false);
    });

    it('a tree with nobody in it opens and takes the first person', async () => {
        setUp({ personCount: 0 });
        await DataManager.switchTree(BAD);
        expect(TreeManager.treeFailure(BAD)).toBeNull();
        expect(DataManager.isReadOnly()).toBe(false);
        TreeManager.saveTreeData(BAD, tree('First'));
        await TreeManager.flush();
        expect((await TreeManager.getTreeData(BAD))?.persons[A].firstName).toBe('First');
    });

    it('an empty tree stored whole opens as before', async () => {
        stores.set(key, { version: STROM_DATA_VERSION, persons: {}, partnerships: {} });
        await DataManager.switchTree(BAD);
        expect(TreeManager.treeFailure(BAD)).toBeNull();
        expect(DataManager.isReadOnly()).toBe(false);
    });

    it('the open tree whose record went meanwhile stays editable and is saved again', async () => {
        stores.delete(`trees/${OTHER}`);
        TreeManager.saveTreeData(OTHER, tree('Other'));
        await TreeManager.flush();
        stores.delete(`trees/${OTHER}`);
        expect(await TreeManager.getTreeData(OTHER)).toBeNull();
        expect(DataManager.isReadOnly()).toBe(false);
        TreeManager.saveTreeData(OTHER, tree('Edited'));
        await TreeManager.flush();
        expect((await TreeManager.getTreeData(OTHER))?.persons[A].firstName).toBe('Edited');
    });
});

describe('another state put in its place', () => {
    it.each([['missing', undefined], ['damaged', {}]])('a backup of a %s tree is restored and opened', async (_name, record) => {
        if (record) stores.set(key, record);
        await DataManager.switchTree(BAD);
        expect(await DataManager.restoreFailedTree(BAD, 'b1')).toEqual({ missingImages: 0 });
        expect(TreeManager.treeFailure(BAD)).toBeNull();
        expect(DataManager.getCurrentTreeId()).toBe(BAD);
        expect(DataManager.getPerson(A)?.firstName).toBe('Backup');
        expect(DataManager.isReadOnly()).toBe(false);
        expect((await TreeManager.getTreeData(BAD))?.persons[A].firstName).toBe('Backup');
    });

    it('from an open file the backup opens in place of the file', async () => {
        stores.set(key, {});
        openFile();
        await DataManager.switchToStoredVersion();
        expect(await DataManager.restoreFailedTree(BAD, 'b1')).not.toBeNull();
        expect(DataManager.isViewMode()).toBe(false);
        expect(DataManager.getPerson(A)?.firstName).toBe('Backup');
    });

    it('a write that fails leaves the record and the tree as they were', async () => {
        stores.set(key, {});
        await DataManager.switchTree(BAD);
        failWrites = true;
        expect(await DataManager.restoreFailedTree(BAD, 'b1')).toBeNull();
        expect(TreeManager.treeFailure(BAD)).toBe('damaged');
        expect(stores.get(key)).toEqual({});
    });

    it('a readable tree is never replaced this way', async () => {
        await DataManager.switchTree(OTHER);
        expect(await DataManager.restoreFailedTree(OTHER, 'b1')).toBeNull();
        expect(DataManager.getPerson(A)?.firstName).toBe('Other');
    });

    it.each([['missing', undefined], ['damaged', {}]])('the file starts a %s copy again', async (_name, record) => {
        if (record) stores.set(key, record);
        openFile();
        await DataManager.importFromViewMode('update');
        await TreeManager.flush();
        expect((await TreeManager.getTreeData(BAD))?.persons[A].firstName).toBe('File');
        expect(DataManager.isReadOnly()).toBe(false);
    });
});
