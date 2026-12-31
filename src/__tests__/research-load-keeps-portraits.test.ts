/**
 * A version of the research loaded over the open tree on a computer (160 U10):
 * what the app writes by itself while the question of the load stands (a
 * house's automatic portrait) is kept and asked about no more; a portrait a
 * person chose meanwhile is never loaded over; and the portraits still missing
 * after the load are looked for again. The real load and the real tree, the
 * page around them silent. All data is invented.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const stores = new Map<string, Map<string, unknown>>();
function st(name: string): Map<string, unknown> {
    let m = stores.get(name);
    if (!m) { m = new Map(); stores.set(name, m); }
    return m;
}
/** Writes not landed yet (StorageManager.flush waits for them). */
const landing = new Set<Promise<void>>();
function later(write: () => void): Promise<void> {
    const p = new Promise<void>(resolve => setTimeout(() => { write(); resolve(); }, 5));
    landing.add(p);
    void p.then(() => landing.delete(p));
    return p;
}

vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {},
        async get<T>(store: string, key: string): Promise<T | null> {
            const v = st(store).get(key);
            return v === undefined ? null : structuredClone(v) as T;
        },
        set(store: string, key: string, value: unknown): Promise<void> {
            const copy = structuredClone(value);
            return later(() => { st(store).set(key, copy); });
        },
        setTogether(items: Array<{ store: string; key: string; value: unknown }>): Promise<void> {
            const copies = items.map(i => ({ ...i, value: structuredClone(i.value) }));
            return later(() => { for (const i of copies) st(i.store).set(i.key, i.value); });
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
            return [...st(store).values()].map(v => structuredClone(v)) as T[];
        },
        async getMany<T>(store: string, keys: string[]): Promise<Map<string, T | null>> {
            return new Map(keys.map(k => [k, (structuredClone(st(store).get(k)) as T) ?? null]));
        },
        async flush(): Promise<void> {
            while (landing.size > 0) await Promise.all([...landing]);
        },
    },
}));

vi.mock('../snapshots.js', async (orig) => ({
    ...await orig<typeof import('../snapshots.js')>(),
    createSnapshot: vi.fn(async () => ({ id: 'backup' })),
}));

import { TreeManager } from '../tree-manager.js';
import { DataManager } from '../data.js';
import { SettingsManager } from '../settings.js';
import { TreeRenderer } from '../renderer.js';
import { researchUiMethods } from '../ui/research-ui.js';
import { contentFingerprint } from '../research-link.js';
import { STROM_DATA_VERSION } from '../version.js';
import type { HouseId, HouseUserData, ResearchLink, StromData, TreeId, TreeMetadata } from '../types.js';

const TREE = 'load-keeps' as TreeId;
const OTHER = 'load-keeps-other' as TreeId;
const RESEARCH = '0f3c2a7e-5b1d-4c8e-9a6f-2d4e8b1c7a90';
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==';
const KEY = 'bělokamen|16' as HouseId;
const KEY2 = 'bělokamen|9' as HouseId;

function tree(occupation: string, houses?: Record<string, HouseUserData>): StromData {
    return {
        version: STROM_DATA_VERSION,
        persons: {
            a: {
                id: 'a', firstName: 'Matouš', lastName: 'Fíšek', gender: 'male', isPlaceholder: false, refn: 'P0001', occupation,
                parentIds: [], childIds: [], partnerships: [], birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820',
            },
        },
        partnerships: {},
        ...(houses ? { houses } : {}),
    } as unknown as StromData;
}

/** A portrait the app cut from the research's stored picture, or one a person chose. */
const portrait = (by: 'auto' | 'user', sha = 'a'): HouseUserData => ({
    portrait: JPEG, portraitSource: { region: { x: 0, y: 0, w: 1, h: 1 }, by, from: { kind: 'research', file: 'I0007', sha: sha.repeat(64) } },
} as HouseUserData);

/** localStorage of the node env: a plain Map. */
function memoryStorage(): Storage {
    const m = new Map<string, string>();
    return {
        get length() { return m.size; },
        clear: () => m.clear(),
        getItem: (k: string) => m.get(k) ?? null,
        key: (i: number) => [...m.keys()][i] ?? null,
        removeItem: (k: string) => { m.delete(k); },
        setItem: (k: string, v: string) => { m.set(k, String(v)); },
    };
}

type Load = { choice: 'load' | 'copy'; images: boolean };
interface Ui {
    applyResearch(data: StromData, source: unknown, opts: Record<string, unknown>): Promise<TreeId | null>;
    askResearchLoad: ReturnType<typeof vi.fn>;
    queueAutoPortraits: ReturnType<typeof vi.fn>;
}

/** The real load; whatever else of the page it calls does nothing. `during`: what happens while its n-th question stands. */
function page(during: (n: number) => void, answer: (n: number) => Load | null = () => ({ choice: 'load', images: true })): Ui {
    let n = 0;
    const own: Record<string, unknown> = {
        ...researchUiMethods,
        liveOnPhone: () => false,
        researchStatusOf: () => null,
        researchNotesBase: async () => null,
        researchSyncCapable: () => false,
        researchHypothesisRowsFor: () => [],
        switchToTree: async (id: TreeId) => { await DataManager.switchTree(id); },
        askResearchLoad: vi.fn(async () => { n++; await Promise.resolve(); during(n); return answer(n); }),
        // A tree a person changed since: the plain question (its own dialog).
        showChoice: vi.fn(async () => null),
        queueAutoPortraits: vi.fn(),
    };
    return new Proxy(own, { get: (o, k: string) => (k in o ? o[k] : () => undefined) }) as unknown as Ui;
}

const load = (ui: Ui): Promise<TreeId | null> =>
    ui.applyResearch(tree('mlynář'), { treeId: RESEARCH, name: 'Fíškovi', head: 'b'.repeat(40) }, { head: 'b'.repeat(40) });
const housesNow = (): Record<string, HouseUserData> => (DataManager.getData().houses ?? {}) as Record<string, HouseUserData>;
const occupation = (): string | undefined => (Object.values(DataManager.getData().persons)[0] as { occupation?: string }).occupation;

async function start(open: TreeId): Promise<void> {
    const mine = tree('sedlák', { [KEY]: portrait('auto') });
    const meta = (id: TreeId, research?: ResearchLink): TreeMetadata => ({
        id, name: 'Fíškovi', createdAt: '2026-01-01', lastModifiedAt: '2026-01-01', personCount: 1, partnershipCount: 0, sizeBytes: 0,
        dataVersion: STROM_DATA_VERSION, ...(research ? { research } : {}),
    } as TreeMetadata);
    const tm = TreeManager as unknown as Record<string, unknown>;
    tm.index = { version: 1, activeTreeId: open, trees: [
        meta(TREE, { id: RESEARCH, head: 'a'.repeat(40), fingerprint: contentFingerprint(mine), syncedAt: '2026-01-01T00:00:00.000Z' } as ResearchLink),
        meta(OTHER),
    ] };
    tm.initialized = true;
    tm.saveQueues = new Map();
    tm.unreadableTrees = new Set();
    tm.unsettledSaves = new Map();
    tm.storedBases = new Map();
    st('trees').set(TREE, structuredClone(mine));
    st('trees').set(OTHER, tree('kovář'));
    vi.spyOn(TreeManager, 'getStartupTreeId').mockReturnValue(open);
    await (DataManager as unknown as { loadStartupTree(): Promise<void> }).loadStartupTree();
}

beforeEach(async () => {
    stores.clear();
    vi.stubGlobal('localStorage', memoryStorage());
    vi.stubGlobal('sessionStorage', memoryStorage());
    vi.stubGlobal('window', new EventTarget());
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    vi.spyOn(TreeRenderer, 'renderAsync').mockResolvedValue(undefined as never);
    vi.spyOn(TreeRenderer, 'render').mockImplementation(() => {});
    vi.spyOn(TreeRenderer, 'restoreFromSession').mockImplementation((() => {}) as never);
});

afterEach(async () => {
    await TreeManager.flush();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('a version of the research loaded on a computer', () => {
    it('keeps a house\'s automatic portrait written while the question stands, and asks once', async () => {
        await start(TREE);
        const ui = page(n => { expect(DataManager.setHouseUserDataQuiet(KEY2, portrait('auto', String(n)), 'portrait')).toBe(true); });
        expect(await load(ui)).toBe(TREE);
        expect(occupation()).toBe('mlynář');
        expect(Object.keys(housesNow()).sort()).toEqual([KEY, KEY2].sort());
        expect(housesNow()[KEY2]).toEqual(portrait('auto', '1'));
        expect(ui.askResearchLoad).toHaveBeenCalledTimes(1);
    });

    it('the same where the question first showed the tree instead of another one', async () => {
        await start(OTHER);
        const ui = page(n => {
            expect(DataManager.getCurrentTreeId()).toBe(TREE);
            expect(DataManager.setHouseUserDataQuiet(KEY2, portrait('auto', String(n)), 'portrait')).toBe(true);
        });
        expect(await load(ui)).toBe(TREE);
        expect(occupation()).toBe('mlynář');
        expect(Object.keys(housesNow()).sort()).toEqual([KEY, KEY2].sort());
        expect(ui.askResearchLoad).toHaveBeenCalledTimes(1);
    });

    it('a portrait a person chose while the question stands is never loaded over', async () => {
        await start(TREE);
        const ui = page(n => { if (n === 1) DataManager.setHouseUserData(KEY, portrait('user', 'c'), 'Bělokamen čp. 16'); });
        await load(ui);
        expect(housesNow()[KEY]).toEqual(portrait('user', 'c'));
    });

    it('looks for the portraits still missing once the version is in place, not when the load was cancelled', async () => {
        await start(TREE);
        const cancelled = page(() => {}, () => null);
        expect(await load(cancelled)).toBeNull();
        expect(cancelled.queueAutoPortraits).not.toHaveBeenCalled();
        const ui = page(() => {});
        let there: string | undefined;
        ui.queueAutoPortraits.mockImplementation(() => { there = occupation(); });
        expect(await load(ui)).toBe(TREE);
        expect(ui.queueAutoPortraits).toHaveBeenCalledTimes(1);
        expect(there).toBe('mlynář');
    });
});
