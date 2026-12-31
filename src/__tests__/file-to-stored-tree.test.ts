/**
 * From an open file to the tree saved from it (1230): until that tree is read
 * the window keeps showing the file read-only. View mode used to end before
 * the read, so an edit made meanwhile went into data with no tree id and was
 * saved nowhere. A tree that cannot be read leaves the file as it was.
 *
 * Reading the stored tree is held by a promise the test lets go
 * (TreeManager.getTreeData). Invented data only.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const stores = new Map<string, unknown>();
vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {},
        async get(store: string, key: string) { return structuredClone(stores.get(`${store}/${key}`)) ?? null; },
        async set(store: string, key: string, value: unknown) { stores.set(`${store}/${key}`, structuredClone(value)); },
        async setTogether(items: Array<{ store: string; key: string; value: unknown }>) {
            for (const i of items) stores.set(`${i.store}/${i.key}`, structuredClone(i.value));
        },
        async delete(store: string, key: string) { stores.delete(`${store}/${key}`); },
        async heldKeys(store: string, ids: string[]): Promise<Set<string>> {
            const all = new Set<string>(await (this as unknown as { keys(s: string): Promise<string[]> }).keys(store));
            return new Set(ids.filter(id => all.has(id)));
        },
        async keys(store: string) { return [...stores.keys()].filter(k => k.startsWith(`${store}/`)).map(k => k.slice(store.length + 1)); },
        async getAll() { return []; },
        async getMany(store: string, keys: string[]) { return new Map(keys.map(k => [k, structuredClone(stores.get(`${store}/${k}`)) ?? null])); },
        async flush() {},
    },
}));

import { TreeManager } from '../tree-manager.js';
import { DataManager } from '../data.js';
import { SettingsManager } from '../settings.js';
import { STROM_DATA_VERSION, type PersonId, type StromData, type TreeId, type TreeMetadata } from '../types.js';

const SAVED = 'saved-tree' as TreeId;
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

let release: () => void;
let events: string[];
let unreadable: Set<TreeId>;

beforeEach(() => {
    stores.clear();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); },
    });
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    events = [];
    for (const name of ['strom:data-changed', 'strom:tree-switched', 'strom:view-mode-exit', 'strom:tree-unreadable']) {
        win.addEventListener(name, () => events.push(name));
    }
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    unreadable = new Set();
    Object.assign(TreeManager as unknown as Record<string, unknown>, {
        index: { version: 1, activeTreeId: OTHER, trees: [meta(OTHER), meta(SAVED, { sourceExportId: 'exp_1' })] },
        initialized: true, saveQueues: new Map(), unreadableTrees: unreadable, unsettledSaves: new Map(), storedBases: new Map(),
    });
    stores.set(`trees/${SAVED}`, tree('Copy'));
    stores.set(`trees/${OTHER}`, tree('Other'));
    Object.assign(DataManager as unknown as Record<string, unknown>, {
        data: tree('File'), currentTreeId: null, viewMode: true, browseFromFile: true, embeddedAllTrees: null, activeEmbeddedTreeId: null,
        embeddedEnvelope: { exportId: 'exp_1', exportedAt: '', appVersion: '1', treeName: 'Shared', data: {} },
    });

    const read = TreeManager.getTreeData.bind(TreeManager);
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(TreeManager, 'getTreeData').mockImplementation(async (id: TreeId) => {
        if (id !== OTHER) await gate;
        return read(id);
    });
});

afterEach(async () => {
    release();
    await TreeManager.flush();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
const shown = () => DataManager.getPerson(A)?.firstName;

/** The file is shown as before: read-only, an edit refused, its Edit and Save still there. */
function fileStays(): void {
    expect(DataManager.isBrowseFromFile()).toBe(true);
    expect(DataManager.isReadOnly()).toBe(true);
    expect(DataManager.getEmbeddedEnvelope()?.exportId).toBe('exp_1');
    expect(() => DataManager.updatePerson(A, { firstName: 'Lost' })).toThrow();
    expect(shown()).toBe('File');
}

const ways: Array<[string, string, () => Promise<unknown>]> = [
    ['the saved copy opened', 'Copy', () => DataManager.switchToStoredVersion()],
    ['the file saved in this browser', 'File', () => DataManager.importAllEmbeddedTrees()],
    ['my tree opened for a reply', 'Copy', () => DataManager.leaveViewModeToTree(SAVED)],
];

describe('an open file left for a stored tree (1230)', () => {
    it.each(ways)('%s: read-only until the tree is read, then an edit is stored', async (_what, name, leave) => {
        const leaving = leave();
        await settle();
        fileStays();
        expect(DataManager.isLeavingFile()).toBe(true);

        release();
        await leaving;
        expect(DataManager.isLeavingFile()).toBe(false);
        expect(DataManager.isReadOnly()).toBe(false);
        expect(DataManager.getEmbeddedEnvelope()).toBeNull();
        expect(shown()).toBe(name);
        expect(events.filter(e => e === 'strom:tree-switched')).toHaveLength(1);

        DataManager.updatePerson(A, { firstName: 'Kept' });
        await TreeManager.flush();
        const id = DataManager.getCurrentTreeId()!;
        expect((await TreeManager.getTreeData(id))?.persons[A].firstName).toBe('Kept');
    });

    it.each(ways)('%s: not readable, the file stays shown', async (_what, _name, leave) => {
        vi.mocked(TreeManager.getTreeData).mockImplementation(async (id: TreeId) => { unreadable.add(id); return null; });
        await leave();
        fileStays();
        expect(DataManager.isLeavingFile()).toBe(false);
        expect(events).toEqual(['strom:tree-unreadable']);
    });

    it('the read fails: the file stays shown', async () => {
        vi.mocked(TreeManager.getTreeData).mockRejectedValue(new Error('storage closed'));
        await expect(DataManager.switchToStoredVersion()).rejects.toThrow('storage closed');
        fileStays();
        expect(DataManager.isLeavingFile()).toBe(false);
    });

    it('another tree opened meanwhile: that one stays open, the file is left', async () => {
        const leaving = DataManager.switchToStoredVersion();
        await settle();
        expect(await DataManager.switchTree(OTHER)).toBe(true);
        release();
        expect(await leaving).toBe(false);
        expect(DataManager.getCurrentTreeId()).toBe(OTHER);
        expect(DataManager.isReadOnly()).toBe(false);
        expect(shown()).toBe('Other');
    });

    it('Edit clicked twice saves the file once', async () => {
        const first = DataManager.importAllEmbeddedTrees();
        await settle();
        expect(await DataManager.importAllEmbeddedTrees()).toEqual({ imported: 0, skipped: 0 });
        release();
        expect((await first).imported).toBe(1);
        expect(TreeManager.getTrees()).toHaveLength(3);
    });
});
