/**
 * Which send this window's data hold (`1 _STROM_BASE R…|unsure`, `sync.base`,
 * 1222): the mark kept with the tree is every window's, this one is the
 * window's own. Two windows are two TreeManagers over one storage. A window
 * that has not read the tree again after the other one's send still says the
 * older send; the window that sent says its own; what is not known is not
 * guessed. Invented data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const stores = new Map<string, Map<string, unknown>>();
const st = (name: string): Map<string, unknown> => {
    let m = stores.get(name);
    if (!m) stores.set(name, m = new Map());
    return m;
};

vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {},
        async get(store: string, key: string) { const v = st(store).get(key); return v === undefined ? null : structuredClone(v); },
        async set(store: string, key: string, value: unknown) { st(store).set(key, structuredClone(value)); },
        async setTogether(items: { store: string; key: string; value: unknown }[]) { for (const i of items) st(i.store).set(i.key, structuredClone(i.value)); },
        async delete(store: string, key: string) { st(store).delete(key); },
        async heldKeys(store: string, ids: string[]): Promise<Set<string>> {
            const all = new Set<string>(await (this as unknown as { keys(s: string): Promise<string[]> }).keys(store));
            return new Set(ids.filter(id => all.has(id)));
        },
        async keys(store: string) { return [...st(store).keys()]; },
        async getAll(store: string) { return [...st(store).values()].map(v => structuredClone(v)); },
        async getMany(store: string, keys: string[]) { return new Map(keys.map(k => [k, structuredClone(st(store).get(k)) ?? null])); },
        async flush() {},
    },
}));

import { researchHeaderLines } from '../research-link.js';
import { researchBaseKey } from '../storage-keys.js';
import type { StromData, TreeId, TreeMetadata } from '../types.js';

const TREE = 'two-windows' as TreeId;
const RESEARCH = '0f3c2a7e-5b1d-4c8e-9a6f-2d4e8b1c7a90';
const HEAD = 'a1b2c3d4e5f6';
const data = (birthDate: string): StromData => ({
    persons: { p1: { id: 'p1', firstName: 'Matouš', lastName: 'Kvítek', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], birthDate } }, partnerships: {},
}) as unknown as StromData;

type Manager = typeof import('../tree-manager.js')['TreeManager'];
async function openWindow(): Promise<Manager> {
    vi.resetModules();
    const { TreeManager } = await import('../tree-manager.js');
    const { SettingsManager } = await import('../settings.js');
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    const meta = { id: TREE, name: 'Kvítek', createdAt: '2026-01-01', lastModifiedAt: '2026-01-01', personCount: 1, partnershipCount: 0, sizeBytes: 0,
        research: { id: RESEARCH, head: HEAD, fingerprint: 'fp' } } as unknown as TreeMetadata;
    Object.assign(TreeManager as unknown as Record<string, unknown>, { index: { version: 1, activeTreeId: TREE, trees: [meta] }, initialized: true });
    await TreeManager.adoptStoredData(TREE);
    return TreeManager;
}

async function send(tm: Manager, birthDate: string, intake: string): Promise<void> {
    tm.saveTreeData(TREE, data(birthDate));
    await tm.flush(TREE);
    await tm.noteDataCopy(TREE, intake);
}

beforeEach(() => {
    stores.clear();
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); },
        key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear: () => m.clear() });
    vi.stubGlobal('window', new EventTarget());
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the send a window\'s data hold', () => {
    it('two windows: the one that did not read the tree again says the older send; read again, the newer one', async () => {
        const a = await openWindow();
        expect(await a.dataCopyOf(TREE, true)).toBe('');
        await send(a, '1865', 'R1');
        const b = await openWindow();
        expect(await b.dataCopyOf(TREE, true)).toBe('R1');
        await send(a, '1866', 'R2');
        expect(await a.dataCopyOf(TREE, true)).toBe('R2');
        expect(await b.dataCopyOf(TREE, true)).toBe('R1');
        // The tree not open here goes as it is stored.
        expect(await b.dataCopyOf(TREE, false)).toBe('R2');
        await b.adoptStoredData(TREE);
        expect(await b.dataCopyOf(TREE, true)).toBe('R2');
    });

    it('one window: changed, sent and changed back stands on its own last send, also after the page is loaded again', async () => {
        const a = await openWindow();
        await send(a, '1865', 'R1');
        await send(a, '1866', 'R2');
        a.saveTreeData(TREE, data('1865'));
        await a.flush(TREE);
        expect(await a.dataCopyOf(TREE, true)).toBe('R2');
        expect(await (await openWindow()).dataCopyOf(TREE, true)).toBe('R2');
    });

    it('stored with the data by a version before this: not known', async () => {
        st('trees').set(TREE, data('1865'));
        st('trees').set(researchBaseKey(TREE), { researchId: RESEARCH, head: HEAD, fingerprint: 'fp', at: 1 });
        const a = await openWindow();
        expect(await a.dataCopyOf(TREE, true)).toBe('');
        expect(await a.dataCopyOf(TREE, false)).toBe('');
    });

    it('a base of another research says nothing of this one', async () => {
        st('trees').set(researchBaseKey(TREE), { researchId: 'another', head: HEAD, fingerprint: 'fp', copy: 'R9', at: 1 });
        const a = await openWindow();
        expect(await a.dataCopyOf(TREE, true)).toBe('');
        expect(await a.dataCopyOf(TREE, false)).toBe('');
    });

    it('a backup put back holds the send it was taken after', async () => {
        const a = await openWindow();
        await send(a, '1866', 'R2');
        a.restoredBackupBase(TREE, { id: RESEARCH, head: HEAD, fingerprint: 'fp', since: 'R1' });
        expect(await a.dataCopyOf(TREE, true)).toBe('R1');
    });
});

describe('the header line', () => {
    const lines = (more: object) => researchHeaderLines({ id: RESEARCH, head: HEAD, ...more } as never);
    it('beside _STROM_SINCE only, as said; nothing when not given', () => {
        expect(lines({ since: 'R2', standsOn: 'R1' })).toEqual(expect.arrayContaining(['1 _STROM_SINCE R2', '1 _STROM_BASE R1']));
        expect(lines({ since: 'R2', standsOn: 'unsure' })).toContain('1 _STROM_BASE unsure');
        expect(lines({ since: 'R2' }).join()).not.toContain('_STROM_BASE');
        expect(lines({ standsOn: 'R1' }).join()).not.toContain('_STROM_BASE');
    });
});
