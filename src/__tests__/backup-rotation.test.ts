/**
 * Which backups the rotation takes first, and what is said of it (snapshots.ts
 * planRetention / enforceRetention, backup-trims.ts): the automatic ones give
 * way silently, those made by hand last and by name, a full storage is told
 * once until it is freed. On fixed clocks.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StromData } from '../types.js';

const stores = new Map<string, Map<string, unknown>>();
const st = (name: string): Map<string, unknown> => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name)!;
};
vi.mock('../storage.js', () => ({
    StorageManager: {
        get: async (s: string, k: string) => st(s).get(k) ?? null,
        set: async (s: string, k: string, v: unknown) => { st(s).set(k, v); },
        setTogether: async (w: { store: string; key: string; value: unknown }[], d: { store: string; key: string }[] = []) => {
            for (const x of d) st(x.store).delete(x.key);
            for (const x of w) st(x.store).set(x.key, x.value);
        },
        delete: async (s: string, k: string) => { st(s).delete(k); },
        getAll: async (s: string) => [...st(s).values()],
        async heldKeys(store: string, ids: string[]): Promise<Set<string>> {
            const all = new Set<string>(await (this as unknown as { keys(s: string): Promise<string[]> }).keys(store));
            return new Set(ids.filter(id => all.has(id)));
        },
        keys: async (s: string) => [...st(s).keys()],
        getMany: async (s: string, keys: string[]) => new Map(keys.map(k => [k, st(s).get(k) ?? null])),
    },
}));
vi.mock('../settings.js', () => ({ SettingsManager: { isEncryptionEnabled: () => false } }));

import {
    createSnapshot, deleteSnapshotsForTree, listSnapshots, planRetention, MAX_SNAPSHOTS_PER_TREE, MIN_SNAPSHOTS_KEPT, SNAPSHOTS_TRIMMED_EVENT,
    type SnapshotMeta, type SnapshotReason, type SnapshotTrim,
} from '../snapshots.js';
import { noteStorageRatio, STORAGE_FREED_RATIO, takeStorageFullNotice, trimmedBackups } from '../backup-trims.js';
import { registerPoolReferences } from '../media-pool.js';

for (const kind of ['trees', 'memory', 'baselines'] as const) registerPoolReferences(kind, async () => []);

const NOON = Date.UTC(2026, 11, 1, 12);
const DAY = 86_400_000;
const T = 't1';

let kept: Map<string, string>;
let told: SnapshotTrim[];
let usage: number;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOON);
    stores.clear();
    kept = new Map();
    told = [];
    usage = 0;
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); },
    });
    // The window's own memory of the told full storage.
    noteStorageRatio(0);
    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ usage, quota: 10_000_000_000 }) } });
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    target.addEventListener(SNAPSHOTS_TRIMMED_EVENT, e => told.push((e as CustomEvent<SnapshotTrim>).detail));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const tree = (n: number): StromData => ({
    persons: { p0: { id: 'p0', firstName: `N${n}`, lastName: 'X', gender: 'male', partnerships: [] } }, partnerships: {},
}) as unknown as StromData;

let made = 0;
/** One backup, `day` days after NOON (also the clock's time then). */
async function backUp(reason: SnapshotReason, day: number, at = NOON + day * DAY): Promise<SnapshotMeta> {
    vi.setSystemTime(NOON + day * DAY);
    return createSnapshot(T, tree(++made), reason, at);
}

/** Metas from the newest: 'a' automatic, 'c' a closed tab's, 'w' another window's, 'm' by hand. */
const metas = (kinds: string, size = 10): SnapshotMeta[] => [...kinds].map((k, i) => ({
    id: `${k}${i}`, treeId: T, createdAt: 1000 - i, personCount: 1, sizeBytes: size,
    reason: ({ a: 'pre-import', c: 'closed-tab', w: 'other-window', m: 'manual' } as const)[k as 'a'],
}));
const ids = (list: SnapshotMeta[]): string[] => list.map(m => m.id);

describe('the order the backups give way in', () => {
    it('for space: the automatic ones from the oldest, then a closed tab\'s and another window\'s, by hand last', () => {
        const list = metas('aaamacwam');
        expect(ids(planRetention(list, 80).keep)).toEqual(['a0', 'a1', 'a2', 'm3', 'a4', 'c5', 'w6', 'm8']);
        expect(ids(planRetention(list, 60).keep)).toEqual(['a0', 'a1', 'a2', 'm3', 'c5', 'm8']);
        expect(ids(planRetention(list, 50).keep)).toEqual(['a0', 'a1', 'a2', 'm3', 'm8']);
        expect(ids(planRetention(list, 40).keep)).toEqual(['a0', 'a1', 'a2', 'm3']);
        expect(ids(planRetention(list, 0).keep)).toEqual(['a0', 'a1', 'a2']);
    });

    it('for the number: the same order', () => {
        const list = metas('aaa' + 'a'.repeat(10) + 'c' + 'm'.repeat(8));
        const plan = planRetention(list, Infinity);
        expect(plan.keep).toHaveLength(MAX_SNAPSHOTS_PER_TREE);
        expect(ids(list.filter(m => !plan.keep.includes(m)))).toEqual(['a11', 'a12']);
        const hands = planRetention(metas('aaa' + 'c' + 'm'.repeat(18)), Infinity);
        expect(ids(hands.keep)).not.toContain('c3');
        expect(ids(hands.keep)).not.toContain('m21');
        expect(hands).toMatchObject({ dropCount: 2, dropSpace: 0 });
    });

    it('the newest three and one kept for a merge stay, whatever the limits', () => {
        const list = metas('aaa' + 'm'.repeat(20)).map((m, i) => i === 22 ? { ...m, reason: 'pre-merge' as const, keepFor: 'mp-1' } : m);
        const plan = planRetention(list, 0);
        expect(ids(plan.keep)).toEqual(['a0', 'a1', 'a2', 'm22']);
        const kept20 = metas('aaa' + 'a'.repeat(20)).map((m, i) => i > 2 ? { ...m, keepFor: 'mp-1' } : m);
        expect(planRetention(kept20, 0).keep).toHaveLength(23);
    });
});

describe('the backup just made', () => {
    it('stays also when older ones made by hand are over the number alone', async () => {
        for (let i = 0; i < MAX_SNAPSHOTS_PER_TREE; i++) await backUp('manual', i);
        const auto = await backUp('auto', 30);
        const list = await listSnapshots(T);
        expect(list).toHaveLength(MAX_SNAPSHOTS_PER_TREE);
        expect(list[0].id).toBe(auto.id);
        expect(told).toHaveLength(1);
        expect(told[0]).toMatchObject({ why: 'count', own: [{ createdAt: NOON, reason: 'manual' }] });
    });

    it('stays also when it carries an older time than the others and the storage is full', async () => {
        usage = 9_000_000_000;
        for (let i = 1; i <= MIN_SNAPSHOTS_KEPT; i++) await backUp('manual', i);
        const closed = await backUp('closed-tab', 5, NOON);
        expect(ids(await listSnapshots(T))).toContain(closed.id);
        // At the next backup it is one of the others; its removal is named.
        await backUp('manual', 6);
        expect(ids(await listSnapshots(T))).not.toContain(closed.id);
        expect(told[told.length - 1].own).toContainEqual({ createdAt: NOON, reason: 'closed-tab' });
    });
});

describe('what is said', () => {
    it('automatic ones that gave way are only counted, with the time of the last', async () => {
        await backUp('manual', 0);
        for (let i = 1; i <= MAX_SNAPSHOTS_PER_TREE + 1; i++) await backUp('pre-import', i);
        expect((await listSnapshots(T)).slice(-1)[0].reason).toBe('manual');
        expect(trimmedBackups(T)).toEqual({ count: 2, at: NOON + (MAX_SNAPSHOTS_PER_TREE + 1) * DAY });
        expect(told.every(t => !t.own && t.why === 'count')).toBe(true);
        expect(trimmedBackups('t2')).toBeNull();
        await deleteSnapshotsForTree(T);
        expect(trimmedBackups(T)).toBeNull();
    });

    it('several made by hand that go at once are one announcement', async () => {
        for (let i = 0; i < 6; i++) await backUp('manual', i);
        usage = 9_000_000_000;
        await backUp('auto', 6);
        expect(told).toHaveLength(1);
        expect(told[0].own!.map(o => o.createdAt)).toEqual([3, 2, 1, 0].map(d => NOON + d * DAY));
        await backUp('manual', 7);
        expect(told.slice(1).flatMap(t => t.own ?? []).map(o => o.createdAt)).toEqual([NOON + 4 * DAY]);
        expect(trimmedBackups(T)).toBeNull();
    });
});

describe('the nearly full storage', () => {
    it('is told once, and again only after it was clearly freed', () => {
        expect(takeStorageFullNotice()).toBe(true);
        expect(takeStorageFullNotice()).toBe(false);
        for (const ratio of [0.79, 0.81, STORAGE_FREED_RATIO, null]) noteStorageRatio(ratio);
        expect(takeStorageFullNotice()).toBe(false);
        noteStorageRatio(STORAGE_FREED_RATIO - 0.01);
        expect(takeStorageFullNotice()).toBe(true);
    });

    it('is noted as freed by the next backup', async () => {
        takeStorageFullNotice();
        usage = 7_500_000_000;
        await backUp('manual', 0);
        expect(takeStorageFullNotice()).toBe(false);
        usage = 5_000_000_000;
        await backUp('manual', 1);
        expect(takeStorageFullNotice()).toBe(true);
    });

    it('is not told when localStorage is full too and the note cannot be kept', () => {
        const full = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
        expect(takeStorageFullNotice()).toBe(false);
        expect(takeStorageFullNotice()).toBe(false);
        full.mockRestore();
        expect(takeStorageFullNotice()).toBe(true);
    });

    it('is remembered in the window when the note is lost', () => {
        expect(takeStorageFullNotice()).toBe(true);
        kept.clear();
        expect(takeStorageFullNotice()).toBe(false);
        noteStorageRatio(0.1);
        expect(takeStorageFullNotice()).toBe(true);
    });
});

describe('the record of an older version', () => {
    it('gives no notice right after the update, and goes with the first write', () => {
        kept.set('strom.trimNotice', JSON.stringify({ t1: NOON - 9 * DAY }));
        expect(takeStorageFullNotice()).toBe(false);
        expect(trimmedBackups(T)).toBeNull();
        noteStorageRatio(0.1);
        expect(kept.has('strom.trimNotice')).toBe(false);
        expect(takeStorageFullNotice()).toBe(true);
    });

    it.each(['', 'x{', 'null', '7', '[1]', '"t"', '{"trees":7}', '{"trees":{"t1":null}}', '{"trees":{"t1":{"count":"2"}}}'])('a damaged one (%s) breaks nothing', raw => {
        for (const key of ['strom.trimNotice', 'strom.backupTrims']) {
            kept.clear();
            kept.set(key, raw);
            expect(trimmedBackups(T)).toBeNull();
            expect(() => { noteStorageRatio(0.1); takeStorageFullNotice(); }).not.toThrow();
        }
    });
});
