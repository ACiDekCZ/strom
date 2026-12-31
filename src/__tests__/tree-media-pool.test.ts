/**
 * Stored trees keep their images in the image pool (media-pool.ts): the tree
 * record names them, the pool holds each once, shared with other trees and
 * with backups; the cleanup removes only images nothing names.
 *
 * StorageManager is an in-memory, per-store Map; encryption uses the real Web
 * Crypto session. All data is invented.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const stores = new Map<string, Map<string, unknown>>();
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
        setTogether(writes: { store: string; key: string; value: unknown }[]): Promise<void> {
            for (const w of writes) st(w.store).set(w.key, structuredClone(w.value));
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
        async getMany<T>(store: string, keys: string[]): Promise<Map<string, T | null>> {
            return new Map(keys.map(k => [k, (st(store).get(k) as T) ?? null]));
        },
        async flush(): Promise<void> {},
    },
}));

import { TreeManager } from '../tree-manager.js';
import { SettingsManager } from '../settings.js';
import { CryptoSession } from '../crypto.js';
import { createSnapshot, deleteSnapshotsForTree, getSnapshotJson, totalSnapshotBytes } from '../snapshots.js';
import { collectPoolGarbage, collectPoolGarbageLocked, withPoolLock, POOL_UNUSED_GRACE_MS, POOL_UNUSED_KEY, poolArrivedImages, arrivedPoolIds, storePreview, loadPreviewRecords, PREVIEW_KEY_PREFIX } from '../media-pool.js';
import { StorageManager } from '../storage.js';
import { poolIdOf } from '../image-ref.js';
import { imageMetaOf } from '../image-meta.js';
import { createHash } from 'node:crypto';
import '../pool-memory.js';
import { expandedData } from '../image-expand.js';
import { StromData, TreeId, TreeMetadata } from '../types.js';
import { STROM_DATA_VERSION } from '../version.js';

let encryptionOn = false;

/** A cleanup a week after the marks (an unused image is first only marked, spec 135 D7). */
function cleanupWeekLater(): Promise<number> {
    return withPoolLock(() => collectPoolGarbageLocked(Date.now() + POOL_UNUSED_GRACE_MS));
}

/** The pooled images (the cleanup's marks are no image). */
function images(): string[] {
    return [...st('media').keys()].filter(k => k !== POOL_UNUSED_KEY && !k.startsWith(PREVIEW_KEY_PREFIX));
}

/** A JPEG-looking data URL of pseudo-random bytes (seeded, repeatable). */
function image(seed: number, n = 3000): string {
    const bytes = new Uint8Array(n);
    let x = seed * 2654435761 >>> 0;
    for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) >>> 0; bytes[i] = x >>> 24; }
    return 'data:image/jpeg;base64,' + Buffer.from(bytes).toString('base64');
}

function tree(name: string, images: string[] = []): StromData {
    const d = {
        version: STROM_DATA_VERSION,
        persons: { p0: { id: 'p0', firstName: name, lastName: 'Example', gender: 'female', partnerships: [], parentIds: [], childIds: [] } },
        partnerships: {},
    } as unknown as StromData;
    if (images.length) {
        (d.persons as Record<string, { photo?: string }>).p0.photo = images[0];
        d.sources = { s1: { id: 's1', title: 'Entry', excerpts: images.slice(1).map((url, i) =>
            ({ id: `e${i}`, dataUrl: url, width: 10, height: 10, sizeBytes: 1 })) } } as never;
    }
    return d;
}

function meta(id: string, name: string): TreeMetadata {
    return { id: id as TreeId, name, createdAt: '2026-01-01', lastModifiedAt: '2026-01-01', personCount: 0, partnershipCount: 0, sizeBytes: 0 };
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

async function save(id: string, data: StromData): Promise<void> {
    TreeManager.saveTreeData(id as TreeId, data);
    await TreeManager.flush(id as TreeId);
}

async function read(id: string): Promise<StromData> {
    const r = await TreeManager.readTreeData(id as TreeId);
    if (r.status !== 'ok') throw new Error(r.status);
    return r.data;
}

/** No long data URL anywhere in the data (the pooled images are references). */
function longDataUrls(data: unknown): string[] {
    return (JSON.stringify(data).match(/"data:[^"]{1000,}"/g) ?? []);
}

/** Read a pooled tree: its images are references (spec 135 D6); put back whole, the data stored. */
async function expectReadsAs(id: string, d: StromData): Promise<void> {
    const got = await read(id);
    expect(longDataUrls(got)).toEqual([]);
    expect(JSON.stringify(got)).toContain('\\u0000sm:');
    expect(await expandedData(got)).toEqual(d);
}

beforeEach(() => {
    stores.clear();
    encryptionOn = false;
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockImplementation(() => encryptionOn);
    vi.stubGlobal('window', new EventTarget());
    resetTreeManager([meta('t1', 'One'), meta('t2', 'Two')]);
});

afterEach(() => {
    CryptoSession.lock();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('stored trees and the image pool', () => {
    it('a tree without images is stored exactly as before', async () => {
        await save('t1', tree('Anna'));
        expect(st('trees').get('t1')).toEqual(tree('Anna'));
        expect(st('media').size).toBe(0);
    });

    it('a tree with images stores them once in the pool and reads back whole', async () => {
        const d = tree('Anna', [image(1), image(2), image(3)]);
        await save('t1', d);
        const rec = st('trees').get('t1') as { pooled: number; data: StromData; media: Record<string, number> };
        expect(rec.pooled).toBe(1);
        expect(Object.keys(rec.media)).toHaveLength(3);
        // The record holds references, not the pictures.
        expect(JSON.stringify(rec).length).toBeLessThan(3000);
        expect(st('media').size).toBe(3);
        await expectReadsAs('t1', d);
    });

    it('another save writes only the images the pool does not have yet', async () => {
        await save('t1', tree('Anna', [image(1), image(2)]));
        const { StorageManager } = await import('../storage.js');
        const setSpy = vi.spyOn(StorageManager, 'set');
        const togetherSpy = vi.spyOn(StorageManager, 'setTogether');
        await save('t1', tree('Anna B.', [image(1), image(2), image(3)]));
        const mediaWrites = [
            ...setSpy.mock.calls.filter(c => c[0] === 'media').map(c => c[1]),
            ...togetherSpy.mock.calls.flatMap(c => c[0].filter(w => w.store === 'media').map(w => w.key)),
        ];
        expect(mediaWrites).toHaveLength(1);
        setSpy.mockRestore();
        togetherSpy.mockRestore();
    });

    it('trees and backups share images; the cleanup keeps what anything names', async () => {
        const imgs = [image(1), image(2)];
        await save('t1', tree('Anna', imgs));
        await save('t2', tree('Bea', [image(1)]));
        const snap = await createSnapshot('t1', tree('Anna', imgs), 'manual', 1000);
        expect(st('media').size).toBe(2);

        // The tree drops image 2: the backup still names it.
        await save('t1', tree('Anna', [image(1)]));
        await collectPoolGarbage();
        expect(st('media').size).toBe(2);
        expect(JSON.parse((await getSnapshotJson(snap.id))!)).toEqual(tree('Anna', imgs));

        // Backup gone: image 2 is unused (marked, gone a week later); image 1 stays (both trees name it).
        await deleteSnapshotsForTree('t1');
        expect(images()).toHaveLength(2);
        await cleanupWeekLater();
        expect(images()).toHaveLength(1);
        await expectReadsAs('t2', tree('Bea', [image(1)]));

        // Deleting the trees frees the pool completely.
        await TreeManager.deleteTree('t1' as TreeId);
        await TreeManager.deleteTree('t2' as TreeId);
        await collectPoolGarbage();
        await cleanupWeekLater();
        expect(st('media').size).toBe(0);
    });

    it('backups of a tree with images take only their text', async () => {
        const d = tree('Anna', [image(1), image(2)]);
        await save('t1', d);
        const a = await createSnapshot('t1', d, 'manual', 1000);
        const b = await createSnapshot('t1', d, 'manual', 2000);
        expect(await totalSnapshotBytes('t1')).toBe(a.sizeBytes + b.sizeBytes);
    });

    it('encrypted: record and images are ciphertext under keyed ids', async () => {
        encryptionOn = true;
        await CryptoSession.unlock('pool-password');
        const d = tree('Secret Anna', [image(1), image(2)]);
        await save('t1', d);
        const rec = st('trees').get('t1') as { encrypted: unknown; data?: unknown; media: Record<string, number> };
        expect(rec.data).toBeUndefined();
        expect(Object.keys(rec.media).every(id => id.startsWith('e:'))).toBe(true);
        const everything = JSON.stringify([...st('trees').values(), ...st('media').values()]);
        expect(everything).not.toContain('Secret Anna');
        expect(everything).not.toContain(image(1).slice(40, 120));
        expect(await TreeManager.isTreeDataEncrypted('t1' as TreeId)).toBe(true);
        expect(await TreeManager.getEncryptedData('t1' as TreeId)).not.toBeNull();
        await expectReadsAs('t1', d);

        CryptoSession.lock();
        expect((await TreeManager.readTreeData('t1' as TreeId)).status).toBe('locked');
    });

    it('switching encryption off re-saves under plain ids and the old images go', async () => {
        encryptionOn = true;
        await CryptoSession.unlock('pool-password');
        const d = tree('Anna', [image(1)]);
        await save('t1', d);
        encryptionOn = false;
        await save('t1', d);
        await collectPoolGarbage();
        await cleanupWeekLater();
        expect(images().every(id => id.startsWith('p:'))).toBe(true);
        expect(images()).toHaveLength(1);
        await expectReadsAs('t1', d);
    });

    it('a pooled tree under another key is rescued with its password', async () => {
        encryptionOn = true;
        await CryptoSession.unlock('old-password');
        const d = tree('Anna', [image(1)]);
        await save('t1', d);
        CryptoSession.lock();
        await CryptoSession.unlock('new-password');
        expect((await TreeManager.readTreeData('t1' as TreeId)).status).toBe('undecryptable');
        expect(await TreeManager.recoverTreeWithPassword('t1' as TreeId, 'wrong')).toBe('wrong-password');
        expect(await TreeManager.recoverTreeWithPassword('t1' as TreeId, 'old-password')).toBe('ok');
        await expectReadsAs('t1', d);
    });

    it('an old record with the images inline still reads', async () => {
        const d = tree('Anna', [image(1)]);
        st('trees').set('t1', d);
        expect(await read('t1')).toEqual(d);
        // A tree still encrypted whole (before the pool) as well.
        encryptionOn = true;
        await CryptoSession.unlock('pw');
        st('trees').set('t2', await CryptoSession.encrypt(JSON.stringify(d)));
        const r = await TreeManager.readTreeData('t2' as TreeId);
        expect(r.status === 'ok' ? r.data : null).toEqual(d);
    });
});

describe('base64 without the native typed-array methods', () => {
    it('the fallback gives the same text and bytes', async () => {
        const { bytesToBase64, base64ToBytes } = await import('../media-pool.js');
        const bytes = new Uint8Array(100_003);
        for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 131 + 7) & 0xff;
        const expected = Buffer.from(bytes).toString('base64');
        const proto = Uint8Array.prototype as unknown as { toBase64?: unknown };
        const ctor = Uint8Array as unknown as { fromBase64?: unknown };
        const saved = [proto.toBase64, ctor.fromBase64];
        try {
            delete proto.toBase64;
            delete ctor.fromBase64;
            expect(bytesToBase64(bytes)).toBe(expected);
            expect(base64ToBytes(expected)).toEqual(bytes);
        } finally {
            if (saved[0]) proto.toBase64 = saved[0];
            if (saved[1]) ctor.fromBase64 = saved[1];
        }
        expect(bytesToBase64(bytes)).toBe(expected);
    });
});

describe('images that came from the bridge go into the pool at once (spec 159)', () => {
    const arrived = (url: string) => {
        const b64 = url.slice(url.indexOf(',') + 1);
        const bytes = new Uint8Array(Buffer.from(b64, 'base64'));
        return { sha: createHash('sha256').update(bytes).digest('hex'), mime: 'image/jpeg', bytes, b64 };
    };

    for (const on of [false, true]) {
        it(`${on ? 'encrypted' : 'plain'}: the records and ids a save of their data URLs makes; the tree stored with their references reads back whole`, async () => {
            encryptionOn = on;
            if (on) await CryptoSession.unlock('pool-password');
            const urls = [image(1), image(2)];
            const listed = vi.spyOn(StorageManager, 'keys');
            const asked = vi.spyOn(StorageManager, 'heldKeys').mockImplementation(async (store, ids) => new Set(ids.filter(id => st(store).has(id))));
            const refs = await poolArrivedImages(urls.map(arrived), on);
            // A batch asks for its own images only: a list of the whole store with each slowed a large tree down (spec 160 U10).
            expect(listed).not.toHaveBeenCalled();
            expect(asked).toHaveBeenCalledTimes(1);
            listed.mockRestore();
            asked.mockRestore();
            const ids = urls.map(u => poolIdOf(refs.get(arrived(u).sha))!);
            expect(ids.every(id => id.startsWith(on ? 'e:' : 'p:'))).toBe(true);
            expect(images().sort()).toEqual([...ids].sort());
            // The catalog knows them with their checked hash (the tree shows sizes without the bytes).
            expect(imageMetaOf(ids[0])).toMatchObject({ len: urls[0].length, head: 'data:image/jpeg;base64,', sha: arrived(urls[0]).sha });
            // Held by memory until a stored record names them (the cleanup keeps them meanwhile).
            expect([...arrivedPoolIds()]).toEqual(expect.arrayContaining(ids));
            // Another tree with the same pictures as data URLs: the same images, none written again.
            await save('t2', tree('Bert', urls));
            expect(images().sort()).toEqual([...ids].sort());
            await save('t1', tree('Anna', urls.map(u => refs.get(arrived(u).sha)!)));
            await expectReadsAs('t1', tree('Anna', urls));
            expect([...arrivedPoolIds()].filter(id => ids.includes(id))).toEqual([]);
        });
    }

    it('locked encryption: they cannot go in now (the caller keeps their data URLs)', async () => {
        encryptionOn = true;
        await expect(poolArrivedImages([arrived(image(5))], true)).rejects.toThrow();
        expect(images()).toEqual([]);
    });
});

describe('previews next to the pooled images (spec 159 U4)', () => {
    const jpeg = (seed: number) => new Blob([new Uint8Array(64).fill(seed)], { type: 'image/jpeg' });

    it('stored and read back by the image id; "same" for an image that is its own; none for one never made', async () => {
        await save('t1', tree('Anna', [image(1), image(2)]));
        const [a, b] = images();
        await storePreview(a, jpeg(7));
        await storePreview(b, 'same');
        const got = await loadPreviewRecords([a, b, 'p:' + '0'.repeat(40)]);
        const blob = got.get(a) as Blob;
        expect(blob.type).toBe('image/jpeg');
        expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual(new Array(64).fill(7));
        expect(got.get(b)).toBe('same');
        expect(got.get('p:' + '0'.repeat(40))).toBeNull();
        // The images themselves are as they were.
        await expectReadsAs('t1', tree('Anna', [image(1), image(2)]));
    });

    it('encrypted: the preview is ciphertext, read only unlocked; locked nothing is stored', async () => {
        encryptionOn = true;
        await CryptoSession.unlock('pool-password');
        await save('t1', tree('Anna', [image(1), image(2)]));
        const [a, b] = images();
        expect(a.startsWith('e:')).toBe(true);
        await storePreview(a, jpeg(9));
        const record = st('media').get(PREVIEW_KEY_PREFIX + a) as Record<string, unknown>;
        expect(record.bytes).toBeUndefined();
        expect(record.encrypted).toBeDefined();
        expect(((await loadPreviewRecords([a])).get(a) as Blob).size).toBe(64);

        CryptoSession.lock();
        expect((await loadPreviewRecords([a])).get(a)).toBeNull();
        await storePreview(b, jpeg(3));
        expect(st('media').has(PREVIEW_KEY_PREFIX + b)).toBe(false);
    });

    it('the cleanup takes the preview of an image it removes and keeps the previews of the images kept', async () => {
        await save('t1', tree('Anna', [image(1), image(2)]));
        const [a, b] = images();
        await storePreview(a, jpeg(1));
        await storePreview(b, jpeg(2));
        await save('t1', tree('Anna', [image(1)]));
        await collectPoolGarbage();
        await cleanupWeekLater();
        const kept = images();
        expect(kept).toHaveLength(1);
        const gone = kept[0] === a ? b : a;
        expect(st('media').has(PREVIEW_KEY_PREFIX + kept[0])).toBe(true);
        expect(st('media').has(PREVIEW_KEY_PREFIX + gone)).toBe(false);
    });
});
