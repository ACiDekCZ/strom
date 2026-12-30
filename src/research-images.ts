/**
 * Source images the research left out of its file (`Source.imageHeld`,
 * `Source.heldClips`), loaded on request from its running bridge and kept
 * with the tree in this browser.
 *
 * They are never part of the tree's data: storing one is no edit (no undo
 * step, no unsaved change, nothing to send to the research) and a file export
 * carries them only when asked to. They live in a database of their own,
 * keyed by tree, the research's source id (`Source.refn`, "S0012") and the
 * excerpt's mark (`clip`) — the research keeps both across versions, and a
 * changed crop gets a new mark.
 *
 * In memory a stored image is a reference (`Source.excerpts` of a tree's own
 * pooled images carry the same kind, media-pool.ts): its data are read from
 * the store when it is shown or written, a few at a time.
 *
 * The module is UI-free: storage (IndexedDB, replaceable for tests), the
 * bridge client (`GET <token>/excerpt/<S…>?clip=`, `GET <token>/excerpts?missing=1`),
 * the per-source state and the bulk loading queue.
 */

import { Source, SourceExcerpt, StromData } from './types.js';
import { excerptFromDataUrl } from './excerpts.js';
import { withAppVersion } from './research-link.js';
import { POOL_REF, outsideImageId, setOutsideImages } from './media-pool.js';
import { isImageMeta, setImageMeta, type ImageMeta } from './image-meta.js';
import { STORAGE_FREED_RATIO, STORAGE_PRESSURE_RATIO, storageEstimate } from './storage-space.js';

/** The bridge capability for both endpoints (research 1.18.0-beta.10+). */
export const EXCERPT_FEATURE = 'excerpt.get';

/** Fired on `window` when stored images of a tree change: `{ treeId, sourceRef? }`. */
export const RESEARCH_IMAGE_EVENT = 'research-image-stored';

/** How long one excerpt may take (the bridge renders a large scan in ~15 s; it answers 202 meanwhile). */
export const EXCERPT_TIMEOUT_MS = 60_000;

/** One image loaded from the research, as stored. */
export interface StoredResearchImage {
    /** `${treeId}|${sourceRef}|${clip}` */
    key: string;
    treeId: string;
    /** The research's source id (`Source.refn`). */
    sourceRef: string;
    /** The excerpt's mark (`input` = a document's whole input). */
    clip: string;
    /** Ready to show and to export as the source's excerpt (`dataUrl`: the image as stored, a reference to it in memory). */
    excerpt: SourceExcerpt;
    /** The id its reference has, and its catalog entry (missing in rows stored before: worked out when read). */
    imageId?: string;
    meta?: ImageMeta;
    loadedAt: number;
    /** When its source was last opened (missing: not since it was loaded). */
    usedAt?: number;
}

/** A stored image without its data: what the freeing of space decides by. */
export interface StoredImageInfo {
    key: string;
    treeId: string;
    sourceRef: string;
    clip: string;
    /** What it takes in the browser, about. */
    bytes: number;
    /** When it was last opened, else loaded. */
    at: number;
}

/**
 * A picture the research has and cuts no excerpt out of (K086, `unreadable` of /excerpt): nothing on its computer
 * converts the kind of the file, the file is damaged, or its conversion takes too long.
 */
const UNREADABLE = { kind: 'unreadableKind', damaged: 'unreadableDamaged', slow: 'unreadableSlow' } as const;
export type UnreadableError = (typeof UNREADABLE)[keyof typeof UNREADABLE];

/** Why an excerpt did not load. */
export type LoadError = KnownError | { merged: string } | 'failed' | 'timeout';

/** The kind of a LoadError (for grouping in a summary). */
export type LoadErrorKind = KnownError | 'merged' | 'failed' | 'timeout';

export function loadErrorKind(err: LoadError): LoadErrorKind {
    return typeof err === 'object' ? 'merged' : err;
}

// ==================== STORAGE ====================

/** Where stored images live (IndexedDB in the app, a map in tests). */
export interface ResearchImageBackend {
    /** The tree's rows after the key `after`, at most `count`, in the order of their keys. */
    page(treeId: string, after: string, count: number): Promise<StoredResearchImage[]>;
    get(keys: string[]): Promise<StoredResearchImage[]>;
    /** The keys of the tree's rows, without their images. */
    keys(treeId: string): Promise<string[]>;
    put(image: StoredResearchImage): Promise<void>;
    /** Change a row that is still there (its image stays as stored). */
    patch(key: string, change: Partial<StoredResearchImage>): Promise<void>;
    remove(keys: string[]): Promise<void>;
    /** Every tree's images, without their data. */
    list(): Promise<StoredImageInfo[]>;
}

const imageInfo = (r: StoredResearchImage): StoredImageInfo => ({
    key: r.key, treeId: r.treeId, sourceRef: r.sourceRef, clip: r.clip, bytes: r.excerpt?.dataUrl?.length ?? 0, at: Math.max(r.usedAt ?? 0, r.loadedAt ?? 0),
});

const DB_NAME = 'strom-research-images';
const STORE = 'images';

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

/** Its own database: the app's main one stays at its version. */
function indexedDbBackend(): ResearchImageBackend {
    let dbPromise: Promise<IDBDatabase> | null = null;
    const open = (): Promise<IDBDatabase> => {
        if (!dbPromise) {
            dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
                const req = indexedDB.open(DB_NAME, 1);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains(STORE)) {
                        db.createObjectStore(STORE, { keyPath: 'key' }).createIndex('treeId', 'treeId');
                    }
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            }).catch(err => {
                dbPromise = null;
                throw err;
            });
        }
        return dbPromise;
    };
    const tx = async (mode: IDBTransactionMode): Promise<IDBObjectStore> =>
        (await open()).transaction(STORE, mode).objectStore(STORE);
    return {
        async page(treeId, after, count) {
            const store = await tx('readonly');
            const range = IDBKeyRange.bound(after || `${treeId}|`, `${treeId}|\uffff`, !!after);
            return idbRequest(store.getAll(range, count)) as Promise<StoredResearchImage[]>;
        },
        async get(keys) {
            const store = await tx('readonly');
            const rows = await Promise.all(keys.map(k => idbRequest(store.get(k)) as Promise<StoredResearchImage | undefined>));
            return rows.filter((r): r is StoredResearchImage => !!r);
        },
        async keys(treeId) {
            const store = await tx('readonly');
            return idbRequest(store.getAllKeys(IDBKeyRange.bound(`${treeId}|`, `${treeId}|\uffff`))) as Promise<string[]>;
        },
        async patch(key, change) {
            const store = await tx('readwrite');
            const row = await idbRequest(store.get(key)) as StoredResearchImage | undefined;
            if (row) await idbRequest(store.put({ ...row, ...change }));
        },
        async put(image) {
            const store = await tx('readwrite');
            // Chrome tells of a full storage only when the transaction ends (an abort).
            await new Promise<void>((resolve, reject) => {
                const t = store.transaction;
                t.oncomplete = () => resolve();
                t.onabort = () => reject(t.error ?? new Error('aborted'));
                t.onerror = () => reject(t.error);
                store.put(image);
            });
        },
        async remove(keys) {
            if (keys.length === 0) return;
            const store = await tx('readwrite');
            await Promise.all(keys.map(k => idbRequest(store.delete(k))));
        },
        async list() {
            // One by one: the images of every tree are never in memory together.
            const store = await tx('readonly');
            return new Promise((resolve, reject) => {
                const out: StoredImageInfo[] = [];
                const req = store.openCursor();
                req.onerror = () => reject(req.error);
                req.onsuccess = () => {
                    const at = req.result;
                    if (!at) { resolve(out); return; }
                    const row = at.value as StoredResearchImage;
                    if (row?.key && row.treeId) out.push(imageInfo(row));
                    at.continue();
                };
            });
        },
    };
}

/** An in-memory store (tests, or a browser without IndexedDB: kept for the tab only). */
export function memoryBackend(): ResearchImageBackend {
    const rows = new Map<string, StoredResearchImage>();
    return {
        async page(treeId, after, count) {
            return [...rows.values()].filter(r => r.treeId === treeId && r.key > after)
                .sort((a, b) => (a.key < b.key ? -1 : 1)).slice(0, count);
        },
        async get(keys) { return keys.map(k => rows.get(k)).filter((r): r is StoredResearchImage => !!r); },
        async keys(treeId) { return [...rows.values()].filter(r => r.treeId === treeId).map(r => r.key); },
        async patch(key, change) { const row = rows.get(key); if (row) rows.set(key, { ...row, ...change }); },
        async put(image) { rows.set(image.key, image); },
        async remove(keys) { keys.forEach(k => rows.delete(k)); },
        async list() { return [...rows.values()].map(imageInfo); },
    };
}

let backend: ResearchImageBackend | null = null;
function store(): ResearchImageBackend {
    if (!backend) backend = typeof indexedDB !== 'undefined' ? indexedDbBackend() : memoryBackend();
    return backend;
}

/** Tree id → key → image: what is stored, read once per tree (sync for rendering). */
const cache = new Map<string, Map<string, StoredResearchImage>>();
const priming = new Map<string, Promise<void>>();
/** The cached images by source, per tree: built when first asked for, dropped with any change of the cache. */
const bySource = new Map<string, Map<string, StoredResearchImage[]>>();

function sourceRows(treeId: string, sourceRef: string): StoredResearchImage[] {
    let map = bySource.get(treeId);
    if (!map) {
        map = new Map();
        for (const row of cache.get(treeId)?.values() ?? []) {
            const rows = map.get(row.sourceRef);
            if (rows) rows.push(row);
            else map.set(row.sourceRef, [row]);
        }
        bySource.set(treeId, map);
    }
    return map.get(sourceRef) ?? [];
}

/** Rows read per read of the store when a tree's images are looked through (each comes with its image). */
const ROWS_PER_READ = 24;

/** Image id → keys of the stored rows with it: where its data are. */
const keysOfImage = new Map<string, Set<string>>();

setOutsideImages({
    has: id => keysOfImage.has(id),
    async urls(ids) {
        const out = new Map<string, string>();
        const want = ids.flatMap(id => [...(keysOfImage.get(id) ?? [])].slice(0, 1).map(key => ({ id, key })));
        for (let i = 0; i < want.length; i += ROWS_PER_READ) {
            const part = want.slice(i, i + ROWS_PER_READ);
            const rows = new Map((await store().get(part.map(w => w.key)).catch(() => [])).map(r => [r.key, r]));
            for (const { id, key } of part) {
                const url = rows.get(key)?.excerpt?.dataUrl;
                if (url) out.set(id, url);
            }
        }
        return out;
    },
});

/** A row as memory keeps it: a reference for its image. One that is not a base64 image stays as it is. */
async function lightRow(row: StoredResearchImage): Promise<StoredResearchImage> {
    if (!row.imageId || !isImageMeta(row.meta)) {
        const known = await outsideImageId(row.excerpt.dataUrl);
        if (!known) return row;
        row = { ...row, imageId: known.id, meta: known.meta };
    }
    setImageMeta(row.imageId!, row.meta!);
    return { ...row, excerpt: { ...row.excerpt, dataUrl: POOL_REF + row.imageId } };
}

function remember(row: StoredResearchImage): void {
    forget(row.treeId, row.key);
    let map = cache.get(row.treeId);
    if (!map) cache.set(row.treeId, map = new Map());
    map.set(row.key, row);
    if (row.imageId) {
        const keys = keysOfImage.get(row.imageId);
        if (keys) keys.add(row.key);
        else keysOfImage.set(row.imageId, new Set([row.key]));
    }
    bySource.delete(row.treeId);
}

function forget(treeId: string, key: string): void {
    const map = cache.get(treeId);
    const row = map?.get(key);
    if (!map || !row) return;
    map.delete(key);
    bySource.delete(treeId);
    const keys = row.imageId ? keysOfImage.get(row.imageId) : undefined;
    if (keys?.delete(key) && keys.size === 0) keysOfImage.delete(row.imageId!);
}

/** Replace the storage (tests); clears what is cached. */
export function setResearchImageBackend(next: ResearchImageBackend | null): void {
    backend = next;
    cache.clear();
    bySource.clear();
    priming.clear();
    keysOfImage.clear();
    pinned.clear();
    void shared?.letGo();
    shared = null;
    holds = 0;
    lastFreed = null;
    openedLast = '';
}

export function imageKey(treeId: string, sourceRef: string, clip: string): string {
    return `${treeId}|${sourceRef}|${clip}`;
}

function notify(treeId: string, sourceRef?: string): void {
    if (typeof window === 'undefined' || typeof CustomEvent === 'undefined') return;
    window.dispatchEvent(new CustomEvent(RESEARCH_IMAGE_EVENT, { detail: { treeId, sourceRef } }));
}

/** A tree's stored rows with references for their images, a few images in memory at a time. */
async function readRows(treeId: string): Promise<StoredResearchImage[]> {
    const out: StoredResearchImage[] = [];
    for (let after = ''; ;) {
        const rows = await store().page(treeId, after, ROWS_PER_READ);
        for (const row of rows) {
            if (!row?.key || !row.excerpt?.dataUrl) continue;
            const light = await lightRow(row);
            // Worked out once: the next reading of the tree has it from the row.
            if (light.imageId && !row.imageId) await store().patch(row.key, { imageId: light.imageId, meta: light.meta }).catch(() => undefined);
            out.push(light);
        }
        if (rows.length < ROWS_PER_READ) return out;
        after = rows[rows.length - 1].key;
    }
}

/** Read which images a tree has stored (once; later calls wait for the same read). */
export function primeResearchImages(treeId: string): Promise<void> {
    let p = priming.get(treeId);
    if (!p) {
        p = readRows(treeId).catch(err => {
            console.warn('Reading stored research images failed', err);
            return [];
        }).then(rows => {
            // One stored meanwhile (its own read of the tree came first) stays.
            cache.set(treeId, cache.get(treeId) ?? new Map());
            for (const row of rows) remember(row);
        });
        priming.set(treeId, p);
    }
    return p;
}

/**
 * Before an output: images gone from the store meanwhile (another window of the app gave them up for space) are
 * known here as stored no more, so the output loads them again or counts them as missing. Returns how many.
 */
export async function recheckStoredImages(treeId: string): Promise<number> {
    await primeResearchImages(treeId);
    // Another window's freeing that runs right now ends first.
    await shared?.granted;
    // Only those known before the look: one stored during it is there.
    const known = treeRows(treeId).map(r => r.key);
    if (known.length === 0) return 0;
    const there = await store().keys(treeId).then(keys => new Set(keys), () => null);
    if (!there) return 0;
    const gone = known.filter(k => !there.has(k));
    gone.forEach(k => forget(treeId, k));
    if (gone.length) notify(treeId);
    return gone.length;
}

/** Have the tree's stored images been read (sync answers are complete)? */
export function researchImagesPrimed(treeId: string): boolean {
    return cache.has(treeId);
}

function treeRows(treeId: string): StoredResearchImage[] {
    return [...(cache.get(treeId)?.values() ?? [])];
}

/** The research's id of a source (its REFN), or null for a source that did not come from it. */
export function sourceRefOf(src: Pick<Source, 'refn'>): string | null {
    const ref = src.refn?.trim();
    return ref && /^S\d+$/.test(ref) ? ref : null;
}

/** Marks of the excerpts the tree's file brought for a source. */
function fileClips(src: Source): Set<string> {
    return new Set((src.excerpts ?? []).map(e => e.clip).filter((c): c is string => !!c));
}

/**
 * The stored images of a source, in the research's order (its held marks),
 * without those the file now brings itself.
 */
export function storedImagesOf(treeId: string | null | undefined, src: Source): StoredResearchImage[] {
    const ref = treeId ? sourceRefOf(src) : null;
    if (!treeId || !ref) return [];
    const inFile = fileClips(src);
    const order = src.heldClips ?? [];
    const rank = (clip: string): number => { const i = order.indexOf(clip); return i < 0 ? order.length : i; };
    return sourceRows(treeId, ref)
        .filter(r => !inFile.has(r.clip))
        .sort((a, b) => rank(a.clip) - rank(b.clip) || a.loadedAt - b.loadedAt);
}

/** Every excerpt of a source the app has: the file's, then the stored ones. */
export function shownExcerpts(treeId: string | null | undefined, src: Source): SourceExcerpt[] {
    const own = src.excerpts ?? [];
    const stored = storedImagesOf(treeId, src);
    return stored.length ? [...own, ...stored.map(r => r.excerpt)] : own;
}

/**
 * Marks of a source's excerpts that are only in the research and could be
 * loaded: held, not in the file, not stored, not known as missing / gone.
 * A source marked `missing` has nothing to load.
 */
export function pendingClips(treeId: string | null | undefined, src: Source, head?: string): string[] {
    if (!src.imageHeld || src.imageHeld === 'missing' || !src.heldClips?.length) return [];
    const ref = sourceRefOf(src);
    if (!ref) return [];
    const inFile = fileClips(src);
    const stored = new Set(treeId ? storedImagesOf(treeId, src).map(r => r.clip) : []);
    return src.heldClips.filter(c => !inFile.has(c) && !stored.has(c)
        && !(treeId && knownImageError(treeId, head, ref, c)));
}

/** Put one loaded image into the store; returns it as memory keeps it. */
export async function putResearchImage(image: StoredResearchImage): Promise<StoredResearchImage> {
    await primeResearchImages(image.treeId);
    const light = await lightRow(image);
    await store().put({ ...light, excerpt: image.excerpt });
    remember(light);
    notify(image.treeId, image.sourceRef);
    return light;
}

/** Remove a source's stored images (all of the tree's without `sourceRef`). */
export async function removeResearchImages(treeId: string, sourceRef?: string): Promise<{ n: number; bytes: number }> {
    await primeResearchImages(treeId);
    const rows = treeRows(treeId).filter(r => !sourceRef || r.sourceRef === sourceRef);
    await store().remove(rows.map(r => r.key));
    rows.forEach(r => forget(treeId, r.key));
    if (rows.length) notify(treeId, sourceRef);
    return { n: rows.length, bytes: rows.reduce((sum, r) => sum + (r.excerpt.sizeBytes || 0), 0) };
}

/** How much the tree keeps from the research (sync: call after primeResearchImages). */
export function researchImagesTotal(treeId: string | null | undefined): { sources: number; images: number; bytes: number } {
    if (!treeId) return { sources: 0, images: 0, bytes: 0 };
    const rows = treeRows(treeId);
    return {
        sources: new Set(rows.map(r => r.sourceRef)).size,
        images: rows.length,
        bytes: rows.reduce((sum, r) => sum + (r.excerpt.sizeBytes || 0), 0),
    };
}

/**
 * A new version of the research brought some images in its file: the stored
 * copies of those go quietly. Others stay (also of a source no longer in the
 * file: its id may come back).
 */
export async function pruneDeliveredImages(treeId: string, data: StromData): Promise<number> {
    await primeResearchImages(treeId);
    const delivered = new Set<string>();
    for (const src of Object.values(data.sources ?? {})) {
        const ref = src ? sourceRefOf(src) : null;
        if (!ref) continue;
        fileClips(src).forEach(c => delivered.add(imageKey(treeId, ref, c)));
    }
    const gone = treeRows(treeId).filter(r => delivered.has(r.key)).map(r => r.key);
    if (gone.length === 0) return 0;
    await store().remove(gone);
    gone.forEach(k => forget(treeId, k));
    notify(treeId);
    return gone.length;
}

/** Does the tree have anything to do with research images (stored, or held in its sources)? */
export function hasResearchImages(treeId: string | null | undefined, data: StromData): boolean {
    if (researchImagesTotal(treeId).images > 0) return true;
    return Object.values(data.sources ?? {}).some(s => !!s?.imageHeld);
}

// ==================== FREEING SPACE ====================

/**
 * The browser's storage nearly full: images loaded from the research give way
 * by themselves, those opened longest ago first, as they can be loaded again.
 * Nothing else does here: not the images the research's file brought, no
 * attachments, photos or backups (they live elsewhere).
 */

/** Outputs and bulk loads running: nothing is freed meanwhile. */
let holds = 0;
/** The source opened last ("tree|source"): it is being looked at. */
let openedLast = '';
/** The last freeing: the browser's estimate follows it with a delay. */
let lastFreed: { at: number; bytes: number } | null = null;
/** How long the estimate may lag behind a freeing. */
const FREED_LAG_MS = 120_000;

/**
 * The tree of `treeId` as stored, when its research can give its images again
 * on this device; null otherwise (its images stay). Set by the app.
 */
let reloadable: (treeId: string) => Promise<{ data: StromData; head?: string } | null> = async () => null;
export function setReloadableTree(fn: typeof reloadable): void {
    reloadable = fn;
}

/** Held shared while a window of the app makes an output, exclusively while one frees: images are shared by all of them. */
const IMAGES_LOCK = 'strom-research-images';

function imageLocks(): LockManager | null {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks as LockManager | undefined;
    return typeof locks?.request === 'function' ? locks : null;
}

/** This window's share of the lock while it holds the images: `granted` once no other window frees, `letGo` gives it back. */
let shared: { granted: Promise<void>; letGo: () => Promise<void> } | null = null;

function shareImages(): typeof shared {
    const locks = imageLocks();
    if (!locks) return null;
    let end = (): void => undefined;
    const until = new Promise<void>(resolve => { end = resolve; });
    let have = (): void => undefined;
    const granted = new Promise<void>(resolve => { have = resolve; });
    const over = Promise.resolve().then(() => locks.request(IMAGES_LOCK, { mode: 'shared' }, () => { have(); return until; }))
        // The browser refuses locks here: as without them.
        .then(() => undefined, () => have());
    return { granted, letGo: () => { end(); return over; } };
}

/** An output or a bulk load starts: its images stay until the returned release (the last one looks after the space). */
export function holdResearchImages(): () => void {
    if (holds++ === 0) shared = shareImages();
    let held = true;
    return () => {
        if (!held) return;
        held = false;
        holds = Math.max(0, holds - 1);
        if (holds > 0) return;
        const given = shared?.letGo();
        shared = null;
        void Promise.resolve(given).then(() => freeResearchImages()).catch(() => 0);
    };
}

/** Images an open window was built from (its file is saved from them later), by key: how many windows use each. */
const pinned = new Map<string, number>();

/** The images of `excerpts` do not give way until the returned release (a book's window is open). */
export function pinResearchImages(excerpts: Iterable<SourceExcerpt>): () => void {
    const keys = [...excerpts].flatMap(e => (e.dataUrl.startsWith(POOL_REF) ? [...(keysOfImage.get(e.dataUrl.slice(POOL_REF.length)) ?? [])] : []));
    for (const key of keys) pinned.set(key, (pinned.get(key) ?? 0) + 1);
    return () => {
        for (const key of keys.splice(0)) {
            const left = (pinned.get(key) ?? 0) - 1;
            if (left > 0) pinned.set(key, left);
            else pinned.delete(key);
        }
    };
}

/** The source was opened: its images are the last to give way. */
export async function touchResearchImages(treeId: string, sourceRef: string, now = Date.now()): Promise<void> {
    openedLast = `${treeId}|${sourceRef}`;
    await primeResearchImages(treeId);
    for (const row of treeRows(treeId)) {
        // Written again at most once a minute.
        if (row.sourceRef !== sourceRef || now - (row.usedAt ?? 0) < 60_000) continue;
        // Given way (or stored anew) while the row before it was written: a row that is gone does not come back.
        if (cache.get(treeId)?.get(row.key) !== row) continue;
        remember({ ...row, usedAt: now });
        await store().patch(row.key, { usedAt: now }).catch(() => undefined);
    }
}

/** The images that give way for `need` bytes: opened longest ago first. Pure. */
export function imagesToFree(rows: readonly StoredImageInfo[], need: number): StoredImageInfo[] {
    const out: StoredImageInfo[] = [];
    let left = need;
    for (const row of [...rows].sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1))) {
        if (left <= 0) break;
        out.push(row);
        left -= row.bytes;
    }
    return out;
}

/** The stored rows whose research still has the image: only these can come again. */
async function reloadableRows(rows: readonly StoredImageInfo[]): Promise<StoredImageInfo[]> {
    const out: StoredImageInfo[] = [];
    for (const treeId of new Set(rows.map(r => r.treeId))) {
        const tree = await reloadable(treeId).catch(() => null);
        if (!tree) continue;
        const held = new Set<string>();
        for (const src of Object.values(tree.data.sources ?? {})) {
            const ref = src ? sourceRefOf(src) : null;
            if (!ref || !src.imageHeld || src.imageHeld === 'missing') continue;
            for (const clip of src.heldClips ?? []) if (!knownImageError(treeId, tree.head, ref, clip)) held.add(imageKey(treeId, ref, clip));
        }
        out.push(...rows.filter(r => r.treeId === treeId && held.has(r.key)));
    }
    return out;
}

/**
 * Give space back when the browser's storage is nearly full (the backups'
 * limits: over STORAGE_PRESSURE_RATIO, down to STORAGE_FREED_RATIO), or
 * `needed` bytes that did not fit. Returns the bytes freed, those of a freeing
 * a moment ago included.
 */
export async function freeResearchImages(opts: { needed?: number; now?: number } = {}): Promise<number> {
    if (holds > 0) return 0;
    const now = opts.now ?? Date.now();
    const recent = lastFreed && now - lastFreed.at < FREED_LAG_MS ? lastFreed.bytes : 0;
    const est = await storageEstimate();
    let need = opts.needed ?? 0;
    if (est?.quota && est.usage !== undefined) {
        const usage = Math.max(0, est.usage - recent);
        if (usage / est.quota > STORAGE_PRESSURE_RATIO) need = Math.max(need, usage - est.quota * STORAGE_FREED_RATIO);
    }
    if (need <= 0) return recent;
    const locks = imageLocks();
    if (!locks) return freeRows(need, recent, now);
    // An output of another window needs its images too: nothing is freed meanwhile.
    let started = false;
    return locks.request(IMAGES_LOCK, { ifAvailable: true }, async lock => {
        started = true;
        return lock ? freeRows(need, recent, now) : recent;
    }).catch((e: unknown) => {
        if (started) throw e;
        return freeRows(need, recent, now);
    });
}

/** The freeing itself: `need` bytes of the images opened longest ago. */
async function freeRows(need: number, recent: number, now: number): Promise<number> {
    const rows = (await store().list()).filter(r => `${r.treeId}|${r.sourceRef}` !== openedLast && !pinned.has(r.key));
    const gone = imagesToFree(await reloadableRows(rows), need);
    // An output may have started meanwhile.
    if (gone.length === 0 || holds > 0) return recent;
    await store().remove(gone.map(r => r.key));
    const bytes = gone.reduce((n, r) => n + r.bytes, 0);
    lastFreed = { at: now, bytes: recent + bytes };
    for (const r of gone) forget(r.treeId, r.key);
    for (const treeId of new Set(gone.map(r => r.treeId))) notify(treeId);
    return recent + bytes;
}

// ==================== REMEMBERED FAILURES ====================

/**
 * A missing or unreadable scan or a source gone from the research does not change until the
 * research's next version: remembered per tree with the head it was seen at.
 */
export type KnownError = 'missingScan' | 'revoked' | UnreadableError;
const ERRORS_KEY = 'strom-research-image-errors';
let knownErrors: Record<string, { head: string; errors: Record<string, KnownError> }> | null = null;

function loadKnownErrors(): Record<string, { head: string; errors: Record<string, KnownError> }> {
    if (knownErrors) return knownErrors;
    knownErrors = {};
    try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ERRORS_KEY) : null;
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed && typeof parsed === 'object') knownErrors = parsed;
    } catch { /* storage unavailable: kept for the tab only */ }
    return knownErrors!;
}

function saveKnownErrors(): void {
    try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(ERRORS_KEY, JSON.stringify(knownErrors ?? {}));
    } catch { /* storage unavailable */ }
}

export function knownImageError(treeId: string, head: string | undefined, sourceRef: string, clip: string): KnownError | null {
    const entry = loadKnownErrors()[treeId];
    if (!entry || entry.head !== (head ?? '')) return null;
    return entry.errors[`${sourceRef}|${clip}`] ?? entry.errors[`${sourceRef}|*`] ?? null;
}

export function rememberImageError(treeId: string, head: string | undefined, sourceRef: string, clip: string | '*', err: KnownError): void {
    const all = loadKnownErrors();
    const h = head ?? '';
    if (!all[treeId] || all[treeId].head !== h) all[treeId] = { head: h, errors: {} };
    all[treeId].errors[`${sourceRef}|${clip}`] = err;
    saveKnownErrors();
}

/** Forget the remembered failures (tests). */
export function resetKnownImageErrors(): void {
    knownErrors = {};
    saveKnownErrors();
}

// ==================== BRIDGE ====================

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** One excerpt as the bridge sends it. */
interface BridgeExcerpt {
    clip?: unknown; sha?: unknown; region?: unknown; orient?: unknown; width?: unknown; height?: unknown;
    url?: unknown; dataUrl?: unknown;
}

function sanitizeRegion(raw: unknown): SourceExcerpt['region'] | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const r = raw as Record<string, unknown>;
    const nums = [r.x, r.y, r.w, r.h];
    if (!nums.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)) return undefined;
    return { x: r.x as number, y: r.y as number, w: r.w as number, h: r.h as number };
}

/** The bridge's excerpt as the source's excerpt (null when its image is not a safe raster image). */
export function excerptFromBridge(item: BridgeExcerpt, clip: string): SourceExcerpt | null {
    if (typeof item.dataUrl !== 'string') return null;
    const sha = typeof item.sha === 'string' && /^[0-9a-f]{64}$/i.test(item.sha) ? item.sha.toLowerCase() : undefined;
    const orient = typeof item.orient === 'number' && item.orient >= 2 && item.orient <= 8 ? item.orient : undefined;
    const pageUrl = typeof item.url === 'string' && /^https?:\/\//i.test(item.url) ? item.url : undefined;
    const exc = excerptFromDataUrl(item.dataUrl, { clip, originalSha: sha, region: sanitizeRegion(item.region), orient, pageUrl });
    if (!exc) return null;
    exc.id = `rx-${clip}`;
    return exc;
}

/** Why the research cannot read the clip's picture, though it has it (null: it does not say so; a reason unknown here: damaged). */
function unreadableWhy(raw: unknown, clip: string): UnreadableError | null {
    const item = Array.isArray(raw) ? raw.find(u => u && typeof u === 'object' && (u as { clip?: unknown }).clip === clip) as { why?: unknown } | undefined : undefined;
    if (!item) return null;
    return item.why === 'kind' || item.why === 'slow' ? UNREADABLE[item.why] : UNREADABLE.damaged;
}

const isUnreadable = (err: unknown): err is UnreadableError => (Object.values(UNREADABLE) as unknown[]).includes(err);

const delay = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

function abortError(): Error {
    const err = new Error('aborted');
    err.name = 'AbortError';
    return err;
}

/**
 * Fetch one excerpt from the bridge, asking again while it answers 202 (it
 * makes at least one new excerpt per request). Throws an AbortError only when
 * `signal` aborts; every other failure is a LoadError.
 */
export async function fetchExcerpt(
    base: string, sourceRef: string, clip: string, signal?: AbortSignal,
    opts: { timeoutMs?: number; fetchImpl?: FetchLike; retryDelayMs?: number } = {},
): Promise<{ ok: true; excerpt: SourceExcerpt } | { ok: false; error: LoadError }> {
    const fetchImpl: FetchLike = opts.fetchImpl ?? ((u, i) => fetch(u, i));
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), opts.timeoutMs ?? EXCERPT_TIMEOUT_MS);
    const onAbort = () => timeout.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const url = withAppVersion(`${base}/excerpt/${encodeURIComponent(sourceRef)}?clip=${encodeURIComponent(clip)}`);
    try {
        for (;;) {
            if (signal?.aborted) throw abortError();
            if (timeout.signal.aborted) return { ok: false, error: 'timeout' };
            let res: Response;
            try {
                res = await fetchImpl(url, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', signal: timeout.signal });
            } catch {
                if (signal?.aborted) throw abortError();
                return { ok: false, error: timeout.signal.aborted ? 'timeout' : 'failed' };
            }
            let body: Record<string, unknown> | null = null;
            try { body = await res.json() as Record<string, unknown>; } catch { body = null; }
            if (res.status === 202) {
                await delay(opts.retryDelayMs ?? 150, timeout.signal);
                continue;
            }
            if (res.status === 200 && body) {
                // First: such a mark is in `missing` too (all an older research says).
                const unreadable = unreadableWhy(body.unreadable, clip);
                if (unreadable) return { ok: false, error: unreadable };
                const missing = Array.isArray(body.missing) ? body.missing : [];
                if (missing.includes(clip)) return { ok: false, error: 'missingScan' };
                const items = Array.isArray(body.excerpts) ? body.excerpts as BridgeExcerpt[] : [];
                const item = items.find(e => e && e.clip === clip);
                const excerpt = item ? excerptFromBridge(item, clip) : null;
                return excerpt ? { ok: true, excerpt } : { ok: false, error: 'failed' };
            }
            const code = typeof body?.code === 'string' ? body.code : '';
            if (res.status === 404 && code === 'source.unknown') return { ok: false, error: 'revoked' };
            if (res.status === 410) {
                const moved = typeof body?.movedTo === 'string' && /^S\d+$/.test(body.movedTo) ? body.movedTo : null;
                return { ok: false, error: moved ? { merged: moved } : 'revoked' };
            }
            return { ok: false, error: 'failed' };
        }
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
    }
}

/**
 * Load one excerpt and store it; the row comes with a reference for its image, whole only when it could not be
 * stored (a known failure is remembered until the research's next version).
 */
export async function loadResearchImage(
    treeId: string, base: string, head: string | undefined, sourceRef: string, clip: string, signal?: AbortSignal,
    opts: { timeoutMs?: number; fetchImpl?: FetchLike; retryDelayMs?: number; unstored?: boolean } = {},
): Promise<StoredResearchImage | LoadError> {
    const res = await fetchExcerpt(base, sourceRef, clip, signal, opts);
    if (!res.ok) {
        if (res.error === 'missingScan' || isUnreadable(res.error)) rememberImageError(treeId, head, sourceRef, clip, res.error);
        if (res.error === 'revoked') rememberImageError(treeId, head, sourceRef, '*', 'revoked');
        return res.error;
    }
    const image: StoredResearchImage = {
        key: imageKey(treeId, sourceRef, clip), treeId, sourceRef, clip, excerpt: res.excerpt, loadedAt: Date.now(),
    };
    let kept: StoredResearchImage | null = null;
    try {
        kept = await putResearchImage(image);
    } catch (err) {
        // No room: images opened longest ago give way (never during an output), then once more.
        const freed = await freeResearchImages({ needed: image.excerpt.dataUrl.length * 2 }).catch(() => 0);
        kept = freed > 0 ? await putResearchImage(image).catch(() => null) : null;
        // An output takes the image though the browser cannot keep it.
        if (!kept && !opts.unstored) throw err;
    }
    void freeResearchImages().catch(() => 0);
    return kept ?? image;
}

/**
 * Why the research has no image for an excerpt its file marks `missing` (the file says the same of a scan that is
 * not there and of one that cannot be read): the bridge's answer, remembered until the research's next version.
 * Only asked, nothing is stored; null: no reason (not reached, or the image is there by now).
 */
export async function askExcerptReason(
    treeId: string, base: string, head: string | undefined, sourceRef: string, clip: string, signal?: AbortSignal,
    opts: { timeoutMs?: number; fetchImpl?: FetchLike; retryDelayMs?: number } = {},
): Promise<ExcerptReason | null> {
    const res = await fetchExcerpt(base, sourceRef, clip, signal, opts);
    return res.ok ? null : keepExcerptReason(treeId, head, sourceRef, clip, res.error);
}

/** A reason an excerpt has no image, as askExcerptReason tells it. */
export type ExcerptReason = 'missingScan' | UnreadableError;

/** The answer as a reason, remembered; null for any other. */
export function keepExcerptReason(treeId: string, head: string | undefined, sourceRef: string, clip: string, answer: unknown): ExcerptReason | null {
    if (answer !== 'missingScan' && !isUnreadable(answer)) return null;
    rememberImageError(treeId, head, sourceRef, clip, answer);
    return answer;
}

/** What a window of its own asks the main window to load: one excerpt of its tree's source (`reason`: only why it has none). */
export interface ExcerptLoadArgs { treeId: string; sourceRef: string; clip: string; reason?: true }

/** The main window's answer: the image is in the store, its research does not run ('off'), or why it did not come. */
export type ExcerptLoadAnswer = 'stored' | 'off' | LoadError;

/** The answer as it came in a message (anything else: the loading failed). */
export function readExcerptLoadAnswer(raw: unknown): ExcerptLoadAnswer {
    if (raw === 'stored' || raw === 'off' || raw === 'missingScan' || raw === 'revoked' || raw === 'timeout' || isUnreadable(raw)) return raw;
    const merged = raw && typeof raw === 'object' ? (raw as { merged?: unknown }).merged : null;
    return typeof merged === 'string' && /^S\d+$/.test(merged) ? { merged } : 'failed';
}

/**
 * An excerpt another window of the app loads, by the bridge this one has not (`ask`): the image goes into the
 * store both read, never through the message, and is read from there. A known failure is remembered here too.
 */
export async function loadResearchImageElsewhere(
    args: ExcerptLoadArgs, head: string | undefined, ask: (args: ExcerptLoadArgs) => Promise<unknown>,
): Promise<StoredResearchImage | 'off' | LoadError> {
    const { treeId, sourceRef, clip } = args;
    const answer = readExcerptLoadAnswer(await ask(args));
    if (answer !== 'stored') {
        if (answer === 'missingScan' || isUnreadable(answer)) rememberImageError(treeId, head, sourceRef, clip, answer);
        if (answer === 'revoked') rememberImageError(treeId, head, sourceRef, '*', 'revoked');
        return answer;
    }
    await primeResearchImages(treeId);
    const [row] = await store().get([imageKey(treeId, sourceRef, clip)]);
    if (!row?.excerpt?.dataUrl) return 'failed';
    const light = await lightRow(row);
    remember(light);
    notify(treeId, sourceRef);
    return light;
}

/** One source of the bridge's list of what is only in the research. */
export interface MissingSource {
    source: string;
    why: string;
    clips: string[];
    /** As they come in a data URL (base64). */
    bytes: number;
    ready: boolean;
}

export interface MissingList {
    head: string;
    count: number;
    clips: number;
    bytes: number;
    estimated: boolean;
    sources: MissingSource[];
}

/** `GET <token>/excerpts?missing=1`: what the research left out and can give (null when it cannot say). */
/** The list of what is missing waits for the research this long (§10.3): then it is not known (null). */
export const MISSING_LIST_TIMEOUT_MS = 15_000;

export async function fetchMissingList(base: string, signal?: AbortSignal, fetchImpl?: FetchLike): Promise<MissingList | null> {
    const f: FetchLike = fetchImpl ?? ((u, i) => fetch(u, i));
    // Its own limit beside the caller's signal: a caller without one (the export dialog) no longer waits for ever.
    const own = new AbortController();
    const timer = setTimeout(() => own.abort(), MISSING_LIST_TIMEOUT_MS);
    const stop = (): void => own.abort();
    if (signal?.aborted) own.abort(); else signal?.addEventListener('abort', stop, { once: true });
    try {
        const res = await f(withAppVersion(`${base}/excerpts?missing=1`), { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', signal: own.signal });
        if (!res.ok) return null;
        const body = await res.json() as Record<string, unknown>;
        const sources: MissingSource[] = (Array.isArray(body.sources) ? body.sources : []).flatMap((raw: unknown) => {
            if (!raw || typeof raw !== 'object') return [];
            const s = raw as Record<string, unknown>;
            if (typeof s.source !== 'string' || !/^S\d+$/.test(s.source)) return [];
            const clips = Array.isArray(s.clips) ? s.clips.filter((c): c is string => typeof c === 'string' && /^[A-Za-z0-9-]{1,32}$/.test(c)) : [];
            return [{
                source: s.source, why: typeof s.why === 'string' ? s.why : '', clips,
                bytes: typeof s.bytes === 'number' && s.bytes > 0 ? s.bytes : 0, ready: s.ready === true,
            }];
        });
        const num = (v: unknown): number => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
        return {
            head: typeof body.head === 'string' ? body.head : '',
            count: num(body.count) || sources.length,
            clips: num(body.clips) || sources.reduce((n, s) => n + s.clips.length, 0),
            bytes: num(body.bytes) || sources.reduce((n, s) => n + s.bytes, 0),
            estimated: body.estimated === true,
            sources,
        };
    } catch (err) {
        // The caller's own abort goes back to it; the limit's end is "not known".
        if (signal?.aborted) throw err;
        return null;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
    }
}

// ==================== STATE ====================

/** What the app can do about a held image here. */
export type HeldImageMode = 'fetch' | 'bridgeOff' | 'device' | 'older';

/**
 * - `device`: a phone / tablet (the bridge runs on a computer);
 * - `older`: not linked to a research here, or its bridge cannot give excerpts;
 * - `bridgeOff`: linked, but its bridge is not running;
 * - `fetch`: the bridge runs and gives excerpts.
 */
export function heldImageMode(env: { onComputer: boolean; linked: boolean; bridgeUp: boolean; features?: readonly string[] | null }): HeldImageMode {
    if (!env.onComputer) return 'device';
    if (!env.linked) return 'older';
    if (!env.bridgeUp) return 'bridgeOff';
    return env.features?.includes(EXCERPT_FEATURE) ? 'fetch' : 'older';
}

/** The source viewer's image state. */
export type SourceImageState = 'loading' | 'canLoad' | 'loaded' | 'partial' | 'bridgeOff' | 'device' | 'older' | null;

/**
 * One state for a source's image block: `pending` = excerpts that could be
 * loaded, `shown` = excerpts the app has (file + stored), `stored` = of those
 * from the research, `loading` = a load runs for it.
 */
export function sourceImageState(src: Source, counts: { pending: number; shown: number; stored: number }, mode: HeldImageMode, loading: boolean): SourceImageState {
    if (counts.pending === 0 || !src.imageHeld) return counts.stored > 0 ? 'loaded' : null;
    if (mode !== 'fetch') return mode;
    if (loading) return 'loading';
    return counts.shown > 0 ? 'partial' : 'canLoad';
}

// ==================== BULK QUEUE ====================

export type QueuePhase = 'running' | 'paused' | 'done' | 'stopped' | 'bridgeOff';

export interface QueueTask {
    sourceRef: string;
    clips: string[];
    ready?: boolean;
}

export interface QueueSnapshot {
    phase: QueuePhase;
    /** Sources finished (loaded or failed). */
    done: number;
    /** Sources loaded fully. */
    loaded: number;
    total: number;
    bytes: number;
    /** Failed excerpts by reason. */
    failed: Partial<Record<LoadErrorKind, number>>;
    /** Sources with a failure. */
    failedSources: number;
    /** Images of all sources, and those finished (loaded or failed): the toolbar badge counts these. */
    images: number;
    imagesDone: number;
}

/**
 * Loads sources one after another, their excerpts one by one, ready ones
 * first. Pause waits after the excerpt in flight; stop aborts it. A load that
 * finds the bridge gone ends the queue as `bridgeOff`. Lives in the tab only.
 */
export class ResearchImageQueue {
    private tasks: QueueTask[];
    private index = 0;
    private abort: AbortController | null = null;
    private resumeWaiter: (() => void) | null = null;
    private listeners = new Set<(s: QueueSnapshot) => void>();
    readonly finished: Promise<QueueSnapshot>;
    private finish!: (s: QueueSnapshot) => void;
    private state: QueueSnapshot;

    constructor(
        tasks: QueueTask[],
        private readonly load: (sourceRef: string, clip: string, signal: AbortSignal) => Promise<StoredResearchImage | LoadError>,
        private readonly bridgeUp: () => boolean = () => true,
    ) {
        this.tasks = [...tasks].sort((a, b) => Number(!!b.ready) - Number(!!a.ready));
        this.state = {
            phase: 'running', done: 0, loaded: 0, total: this.tasks.length, bytes: 0, failed: {}, failedSources: 0,
            images: this.tasks.reduce((n, t) => n + t.clips.length, 0), imagesDone: 0,
        };
        this.finished = new Promise(resolve => { this.finish = resolve; });
    }

    get snapshot(): QueueSnapshot { return { ...this.state, failed: { ...this.state.failed } }; }
    get active(): boolean { return this.state.phase === 'running' || this.state.phase === 'paused'; }
    /** Source ids still to load (not reached yet). */
    get remaining(): string[] { return this.tasks.slice(this.index).map(t => t.sourceRef); }
    /** The source being downloaded now (its row's thumbnail under the veil, spec 116 §5); null when none. */
    get current(): string | null { return this.state.phase === 'running' && this.index < this.tasks.length ? this.tasks[this.index].sourceRef : null; }
    /** The sources some of whose images did not come in this run (their rows' struck-through picture). */
    hasFailed(sourceRef: string): boolean { return this.failedRefs.has(sourceRef); }
    private readonly failedRefs = new Set<string>();

    subscribe(fn: (s: QueueSnapshot) => void): () => void {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    private emit(): void { const s = this.snapshot; this.listeners.forEach(fn => fn(s)); }

    start(): Promise<QueueSnapshot> {
        void this.run();
        return this.finished;
    }

    pause(): void {
        if (this.state.phase !== 'running') return;
        this.state.phase = 'paused';
        this.emit();
    }

    resume(): void {
        if (this.state.phase !== 'paused') return;
        this.state.phase = 'running';
        this.emit();
        this.resumeWaiter?.();
    }

    stop(): void {
        if (!this.active) return;
        this.end('stopped');
        this.abort?.abort();
        this.resumeWaiter?.();
    }

    private end(phase: QueuePhase): void {
        if (!this.active) return;
        this.state.phase = phase;
        this.emit();
        this.finish(this.snapshot);
    }

    private async run(): Promise<void> {
        this.emit();
        while (this.index < this.tasks.length) {
            if (this.state.phase === 'paused') await new Promise<void>(r => { this.resumeWaiter = r; });
            this.resumeWaiter = null;
            if (!this.active) return;
            if (!this.bridgeUp()) { this.end('bridgeOff'); return; }
            const task = this.tasks[this.index];
            let failedHere = false;
            let reachedEnd = true;
            for (const clip of task.clips) {
                if (!this.active) return;
                this.abort = new AbortController();
                let result: StoredResearchImage | LoadError;
                try {
                    result = await this.load(task.sourceRef, clip, this.abort.signal);
                } catch {
                    if (!this.active) return;
                    result = 'failed';
                }
                if (!this.active) return;
                if (typeof result === 'object' && 'key' in result) {
                    this.state.bytes += result.excerpt.sizeBytes || 0;
                    this.state.imagesDone++;
                    this.emit();
                    continue;
                }
                if ((result === 'failed' || result === 'timeout') && !this.bridgeUp()) {
                    // The research stopped running: this source stays for the next run.
                    reachedEnd = false;
                    break;
                }
                failedHere = true;
                this.state.imagesDone++;
                const kind = loadErrorKind(result);
                this.state.failed[kind] = (this.state.failed[kind] ?? 0) + 1;
                if (kind === 'revoked' || kind === 'merged') break;
            }
            if (!reachedEnd) { this.end('bridgeOff'); return; }
            this.index++;
            this.state.done++;
            if (failedHere) {
                this.state.failedSources++;
                this.failedRefs.add(task.sourceRef);
            } else this.state.loaded++;
            this.emit();
        }
        this.end('done');
    }
}

// ==================== SIZES ====================

/** A byte size for people: "280 kB", "3,1 MB" (decimal comma in cs/de/pl). */
export function formatImageBytes(bytes: number, lang: 'en' | 'cs' | 'de' | 'pl'): string {
    const num = (v: number, digits: number): string => {
        const s = v.toFixed(digits);
        return lang === 'en' ? s : s.replace('.', ',');
    };
    if (bytes >= 1024 * 1024 * 1024) return `${num(bytes / (1024 * 1024 * 1024), 1)} GB`;
    if (bytes >= 1024 * 1024) return `${num(bytes / (1024 * 1024), 1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} kB`;
}
