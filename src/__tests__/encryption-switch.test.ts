/**
 * Switching the local encryption on or off (audit of 16. 12. 2026, point 1):
 * success only once every stored record (trees with their pooled photos,
 * backups) is in the target mode. A failed read, a refused write or a backup
 * that cannot be converted leaves the switch pending (no password kept):
 * the settings say so, the write mode is the target, and the next run (an
 * opening, after unlocking) finishes it. An interrupted switch (the page
 * left midway) is finished the same way. Contents survive every case.
 *
 * StorageManager is an in-memory, per-store Map with fault injection;
 * encryption uses the real Web Crypto session. All data is invented.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const stores = new Map<string, Map<string, unknown>>();
function st(name: string): Map<string, unknown> {
    let m = stores.get(name);
    if (!m) { m = new Map(); stores.set(name, m); }
    return m;
}

/**
 * Faults: `get`/`set` of a store key (`trees:t2`) fail for `times` calls
 * (Infinity: always) once `after` calls have passed.
 */
const faults = new Map<string, { times: number; after: number }>();
function fault(op: 'get' | 'set', store: string, key: string, times = 1, after = 0): void {
    faults.set(`${op}|${store}:${key}`, { times, after });
}
function failing(op: 'get' | 'set', store: string, key: string): boolean {
    const f = faults.get(`${op}|${store}:${key}`);
    if (!f || f.times <= 0) return false;
    if (f.after > 0) { f.after--; return false; }
    f.times--;
    return true;
}
function quota(): Error {
    const err = new Error('The quota has been exceeded.');
    err.name = 'QuotaExceededError';
    return err;
}

vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {},
        async get<T>(store: string, key: string): Promise<T | null> {
            if (failing('get', store, key)) throw new Error('read failed');
            const v = st(store).get(key);
            return v === undefined ? null : structuredClone(v) as T;
        },
        async set(store: string, key: string, value: unknown): Promise<void> {
            if (failing('set', store, key)) throw quota();
            st(store).set(key, structuredClone(value));
        },
        async setTogether(writes: { store: string; key: string; value: unknown }[], deletes: { store: string; key: string }[] = []): Promise<void> {
            for (const w of writes) if (failing('set', w.store, w.key)) throw quota();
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
            return [...st(store).values()].map(v => structuredClone(v)) as T[];
        },
        async getMany<T>(store: string, keys: string[]): Promise<Map<string, T | null>> {
            return new Map(keys.map(k => [k, st(store).has(k) ? structuredClone(st(store).get(k)) as T : null]));
        },
        async flush(): Promise<void> {},
    },
}));

import { TreeManager } from '../tree-manager.js';
import { SettingsManager } from '../settings.js';
import { isSealed, type PackedText } from '../packed-text.js';
import { CryptoSession, isEncrypted } from '../crypto.js';
import { createSnapshot, getSnapshotJson, listSnapshots } from '../snapshots.js';
import { StorageManager } from '../storage.js';
import { switchEncryption, settlePendingSwitchAtStart, storedTreesNotIn } from '../encryption-switch.js';
import { expandedData } from '../image-expand.js';
import { clearImageMeta } from '../image-meta.js';
import { StromData, TreeId, TreeMetadata } from '../types.js';
import { STROM_DATA_VERSION } from '../version.js';

const IDS = ['t1', 't2', 't3'] as TreeId[];
const PASSWORD = 'linden-tree-42';

let encryptionOn = false;
let pending: 'on' | 'off' | null = null;

/** A PNG-looking data URL of pseudo-random bytes (seeded; over 1 kB, so the pool takes it). */
function image(seed: number, n = 2400): string {
    const bytes = new Uint8Array(n);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    let x = seed * 2654435761 >>> 0;
    for (let i = 8; i < n; i++) { x = (x * 1103515245 + 12345) >>> 0; bytes[i] = x >>> 24; }
    return 'data:image/png;base64,' + Buffer.from(bytes).toString('base64');
}

const PHOTOS = [image(1), image(2), image(3)];

function tree(i: number): StromData {
    return {
        version: STROM_DATA_VERSION,
        persons: {
            p0: { id: 'p0', firstName: `Zbyňka${i}`, lastName: 'Pertlová', gender: 'female', partnerships: [], parentIds: [], childIds: [], photo: PHOTOS[i] },
            p1: { id: 'p1', firstName: `Radoslav${i}`, lastName: 'Quellbirk', gender: 'male', partnerships: [], parentIds: [], childIds: [] },
        },
        partnerships: {},
    } as unknown as StromData;
}

function meta(id: string, name: string): TreeMetadata {
    return { id: id as TreeId, name, createdAt: '2026-01-01', lastModifiedAt: '2026-01-01', personCount: 0, partnershipCount: 0, sizeBytes: 0 };
}

/** The tree record as stored is encrypted (pooled: its payload). */
function storedEncrypted(id: TreeId): boolean {
    const raw = st('trees').get(id) as { pooled?: number; encrypted?: unknown } | undefined;
    if (!raw) return false;
    return raw.pooled === 1 ? isEncrypted(raw.encrypted) : isEncrypted(raw);
}

/** The pooled images the tree record names. */
function storedMedia(id: TreeId): string[] {
    return Object.keys((st('trees').get(id) as { media?: Record<string, number> } | undefined)?.media ?? {});
}

/** Every tree read back as after a new opening (fresh session with the password when encrypted): names and photo intact. */
async function expectContentsKept(): Promise<void> {
    CryptoSession.lock();
    if ([...st('trees').values()].some(r => isEncrypted(r) || isEncrypted((r as { encrypted?: unknown })?.encrypted))) {
        const probe = await TreeManager.getFirstEncryptedData();
        const salt = new Uint8Array(atob(probe!.salt).split('').map(c => c.charCodeAt(0)));
        await CryptoSession.unlock(PASSWORD, salt);
    }
    for (let i = 0; i < IDS.length; i++) {
        const data = await TreeManager.getTreeData(IDS[i]);
        expect(data, `tree ${IDS[i]}`).not.toBeNull();
        expect(data!.persons['p0' as never].firstName).toBe(`Zbyňka${i}`);
        expect(data!.persons['p1' as never].firstName).toBe(`Radoslav${i}`);
        expect((await expandedData({ v: data!.persons['p0' as never].photo })).v).toBe(PHOTOS[i]);
    }
}

/** Three trees with a photo each and a backup of the first, stored in the given mode. */
async function seed(encrypted: boolean): Promise<void> {
    encryptionOn = encrypted;
    if (encrypted) await CryptoSession.unlock(PASSWORD);
    for (let i = 0; i < IDS.length; i++) {
        TreeManager.saveTreeData(IDS[i], tree(i));
    }
    await TreeManager.flush();
    await createSnapshot(IDS[0], tree(0), 'manual', Date.parse('2026-12-01T10:00:00Z'));
    for (const id of IDS) expect(storedEncrypted(id)).toBe(encrypted);
}

/** The backup of t1 read back has Zbyňka0 (decrypted when needed). */
async function expectBackupKept(): Promise<void> {
    const [snap] = await listSnapshots(IDS[0]);
    expect(snap).toBeDefined();
    const json = await getSnapshotJson(snap.id);
    expect(json).toContain('Zbyňka0');
}

/** A snapshot payload record (not its meta) in the stored form. */
function backupForms(): boolean[] {
    return [...st('snapshots').entries()].filter(([k]) => !k.startsWith('meta:')).map(([, v]) => isSealed((v as { packed: PackedText }).packed));
}

beforeEach(() => {
    stores.clear();
    faults.clear();
    clearImageMeta();
    encryptionOn = false;
    pending = null;
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockImplementation(() => encryptionOn);
    vi.spyOn(SettingsManager, 'setEncryption').mockImplementation((on: boolean, p?: 'on' | 'off' | null) => {
        encryptionOn = on;
        if (p !== undefined) pending = p;
    });
    vi.spyOn(SettingsManager, 'getEncryptionPending').mockImplementation(() => pending);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    vi.stubGlobal('window', new EventTarget());
    const tm = TreeManager as unknown as {
        index: { version: number; activeTreeId: TreeId | null; trees: TreeMetadata[] };
        initialized: boolean; saveQueues: Map<TreeId, Promise<void>>; unreadableTrees: Set<TreeId>;
        preMigrationStates: Map<TreeId, unknown>; failedWrites: Set<TreeId>;
    };
    tm.index = { version: 1, activeTreeId: IDS[0], trees: IDS.map((id, i) => meta(id, `Tree ${i}`)) };
    tm.initialized = true;
    tm.saveQueues = new Map();
    tm.unreadableTrees = new Set();
    tm.preMigrationStates = new Map();
    tm.failedWrites = new Set();
});

afterEach(async () => {
    await TreeManager.flush();
    CryptoSession.lock();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('switching encryption ON', () => {
    beforeEach(async () => {
        await seed(false);
        await CryptoSession.unlock(PASSWORD);
    });

    it('without a fault: done, every tree and its photo encrypted, nothing pending', async () => {
        expect(await switchEncryption('on')).toBe('done');
        expect(pending).toBeNull();
        expect(encryptionOn).toBe(true);
        for (const id of IDS) {
            expect(storedEncrypted(id)).toBe(true);
            expect(storedMedia(id).every(k => k.startsWith('e:'))).toBe(true);
        }
        expect(backupForms().every(Boolean)).toBe(true);
        expect(await storedTreesNotIn('on')).toBe(0);
        await expectContentsKept();
        await expectBackupKept();
    });

    it('the small pictures of photos in the research, stored plain, are gone', async () => {
        await StorageManager.set('media', 'r:' + 'ab'.repeat(32), { mime: 'image/jpeg', bytes: new ArrayBuffer(8) });
        expect(await switchEncryption('on')).toBe('done');
        expect(await StorageManager.get('media', 'r:' + 'ab'.repeat(32))).toBeNull();
    });

    it('the 2nd tree\'s write refused: unfinished (not "enabled"), pending; the next run finishes it', async () => {
        fault('set', 'trees', 't2');
        expect(await switchEncryption('on')).toBe('unfinished');
        expect(pending).toBe('on');
        expect(encryptionOn).toBe(true);
        expect(storedEncrypted(IDS[1])).toBe(false);
        expect(await storedTreesNotIn('on')).toBe(1);

        expect(await switchEncryption('on')).toBe('done');
        expect(pending).toBeNull();
        for (const id of IDS) expect(storedEncrypted(id)).toBe(true);
        await expectContentsKept();
        await expectBackupKept();
    });

    it('the 2nd tree\'s read failing: unfinished, pending; the next run finishes it', async () => {
        // The look at its stored form passes, the read of the tree itself fails.
        fault('get', 'trees', 't2', 1, 1);
        expect(await switchEncryption('on')).toBe('unfinished');
        expect(pending).toBe('on');
        expect(storedEncrypted(IDS[1])).toBe(false);

        expect(await switchEncryption('on')).toBe('done');
        for (const id of IDS) expect(storedEncrypted(id)).toBe(true);
        await expectContentsKept();
    });

    it('a backup that cannot be converted: unfinished, pending; the next run finishes it', async () => {
        const key = [...st('snapshots').keys()].find(k => !k.startsWith('meta:'))!;
        fault('set', 'snapshots', key);
        expect(await switchEncryption('on')).toBe('unfinished');
        expect(pending).toBe('on');
        expect(backupForms().some(e => !e)).toBe(true);

        expect(await switchEncryption('on')).toBe('done');
        expect(backupForms().every(Boolean)).toBe(true);
        await expectContentsKept();
        await expectBackupKept();
    });

    it('no record could be encrypted: unchanged, encryption stays off and nothing pending', async () => {
        for (const id of IDS) fault('set', 'trees', id, Infinity);
        for (const key of st('snapshots').keys()) if (!key.startsWith('meta:')) fault('set', 'snapshots', key, Infinity);
        expect(await switchEncryption('on')).toBe('unchanged');
        expect(encryptionOn).toBe(false);
        expect(pending).toBeNull();
        faults.clear();
        await expectContentsKept();
        await expectBackupKept();
    });

    it('interrupted (the page left after the 1st tree): the next opening finishes it after unlocking', async () => {
        // The state on disk after the page went away midway: the switch noted, one tree encrypted.
        SettingsManager.setEncryption(true, 'on');
        TreeManager.saveTreeData(IDS[0], tree(0), { asStored: true });
        await TreeManager.flush();
        expect(storedEncrypted(IDS[0])).toBe(true);
        expect(storedEncrypted(IDS[1])).toBe(false);

        // A new opening: locked first, the password asked for (records encrypted).
        CryptoSession.lock();
        expect(await settlePendingSwitchAtStart()).toBe('needs-unlock');
        const probe = await TreeManager.getFirstEncryptedData();
        const salt = new Uint8Array(atob(probe!.salt).split('').map(c => c.charCodeAt(0)));
        await CryptoSession.unlock(PASSWORD, salt);
        expect(await settlePendingSwitchAtStart()).toBe('done');
        expect(pending).toBeNull();
        for (const id of IDS) expect(storedEncrypted(id)).toBe(true);
        await expectContentsKept();
        await expectBackupKept();
    });

    it('interrupted before anything was encrypted: the next opening leaves encryption off, nothing pending', async () => {
        SettingsManager.setEncryption(true, 'on');
        CryptoSession.lock();
        expect(await settlePendingSwitchAtStart()).toBe('unchanged');
        expect(encryptionOn).toBe(false);
        expect(pending).toBeNull();
        await expectContentsKept();
    });
});

describe('switching encryption OFF', () => {
    beforeEach(async () => {
        await seed(true);
    });

    it('without a fault: done, every tree and its photo plain, nothing pending', async () => {
        expect(await switchEncryption('off')).toBe('done');
        expect(pending).toBeNull();
        expect(encryptionOn).toBe(false);
        for (const id of IDS) {
            expect(storedEncrypted(id)).toBe(false);
            expect(storedMedia(id).every(k => k.startsWith('p:'))).toBe(true);
        }
        expect(backupForms().some(Boolean)).toBe(false);
        await expectContentsKept();
        await expectBackupKept();
    });

    it('the 2nd tree\'s write refused: unfinished (not "disabled"), pending; the next run finishes it', async () => {
        fault('set', 'trees', 't2');
        expect(await switchEncryption('off')).toBe('unfinished');
        expect(pending).toBe('off');
        expect(storedEncrypted(IDS[1])).toBe(true);
        expect(await storedTreesNotIn('off')).toBe(1);

        expect(await switchEncryption('off')).toBe('done');
        expect(pending).toBeNull();
        for (const id of IDS) expect(storedEncrypted(id)).toBe(false);
        await expectContentsKept();
        await expectBackupKept();
    });

    it('the 2nd tree\'s read failing: unfinished, pending; the next run finishes it', async () => {
        fault('get', 'trees', 't2', 1, 1);
        expect(await switchEncryption('off')).toBe('unfinished');
        expect(pending).toBe('off');
        expect(storedEncrypted(IDS[1])).toBe(true);

        expect(await switchEncryption('off')).toBe('done');
        for (const id of IDS) expect(storedEncrypted(id)).toBe(false);
        await expectContentsKept();
    });

    it('a tree that cannot be decrypted: unfinished, pending, never "disabled"; the others plain and intact', async () => {
        const raw = st('trees').get('t2') as { encrypted: { data: string } };
        const bytes = Buffer.from(raw.encrypted.data, 'base64');
        bytes[bytes.length - 1] ^= 0xff;
        raw.encrypted.data = bytes.toString('base64');
        expect(await switchEncryption('off')).toBe('unfinished');
        expect(pending).toBe('off');
        expect(storedEncrypted(IDS[1])).toBe(true);
        CryptoSession.lock();
        for (const i of [0, 2]) {
            expect(storedEncrypted(IDS[i])).toBe(false);
            expect((await TreeManager.getTreeData(IDS[i]))!.persons['p0' as never].firstName).toBe(`Zbyňka${i}`);
        }
    });

    it('a backup that cannot be converted: unfinished, pending; the next run finishes it', async () => {
        const key = [...st('snapshots').keys()].find(k => !k.startsWith('meta:'))!;
        fault('set', 'snapshots', key);
        expect(await switchEncryption('off')).toBe('unfinished');
        expect(pending).toBe('off');
        expect(backupForms().some(Boolean)).toBe(true);

        expect(await switchEncryption('off')).toBe('done');
        expect(backupForms().some(Boolean)).toBe(false);
        await expectContentsKept();
        await expectBackupKept();
    });

    it('interrupted (the page left after the 1st tree): the next opening asks for the password and finishes it', async () => {
        SettingsManager.setEncryption(false, 'off');
        TreeManager.saveTreeData(IDS[0], tree(0), { asStored: true });
        await TreeManager.flush();
        expect(storedEncrypted(IDS[0])).toBe(false);
        expect(storedEncrypted(IDS[1])).toBe(true);

        CryptoSession.lock();
        expect(await settlePendingSwitchAtStart()).toBe('needs-unlock');
        const probe = await TreeManager.getFirstEncryptedData();
        const salt = new Uint8Array(atob(probe!.salt).split('').map(c => c.charCodeAt(0)));
        await CryptoSession.unlock(PASSWORD, salt);
        expect(await settlePendingSwitchAtStart()).toBe('done');
        expect(pending).toBeNull();
        expect(encryptionOn).toBe(false);
        for (const id of IDS) expect(storedEncrypted(id)).toBe(false);
        await expectContentsKept();
        await expectBackupKept();
    });

    it('interrupted after everything was plain: the next opening only confirms it, no password needed', async () => {
        expect(await switchEncryption('off')).toBe('done');
        SettingsManager.setEncryption(false, 'off');   // the confirmation itself was lost
        CryptoSession.lock();
        expect(await settlePendingSwitchAtStart()).toBe('done');
        expect(pending).toBeNull();
    });
});
