/**
 * Versioned backups ("time capsule"): compressed, optionally encrypted
 * snapshots of a tree's data, kept in IndexedDB outside StromData. Auto-taken
 * on the first mutation of the day and before import/merge, plus on demand.
 * Restore lives in DataManager (it must go through migrateData + the undo path).
 *
 * Images (photos, scans, excerpts) go to the image pool (media-pool.ts): a
 * snapshot holds a reference per image, shared with the stored tree and every
 * other snapshot that has it. Consecutive backups differ in a few kB of text,
 * not in their images, so twenty backups of a tree with 80 MB of scans add
 * little beyond the tree itself. The text is compressed also when it is
 * encrypted (compressed first), and kept as bytes (packed-text.ts); the forms
 * of older versions stay readable and are converted in the background.
 */

import { StromData } from './types.js';
import { uniqueIdSuffix } from './ids.js';
import { StorageManager } from './storage.js';
import { SettingsManager } from './settings.js';
import { CryptoSession, EncryptedData } from './crypto.js';
import type { ImageMetaRecord } from './image-meta.js';
import {
    withPoolLock, poolImages, stringifyPooled, unpoolJson, notePoolSizes, packImageMeta, unpackImageMeta,
    collectPoolGarbageLocked, registerPoolReferences, pooledIds, bytesToBase64, base64ToBytes,
} from './media-pool.js';
import { dropUnneededRemoteThumbs } from './remote-thumbs.js';
import { packText, joinedBytes, utf8Pieces, unpackText, isPackedText, isSealed, type PackedText } from './packed-text.js';
import { sha256Bytes } from './sha256.js';
import { treeImages, settleStoredImages } from './image-intern.js';
import { partsHeadKey } from './tree-parts.js';
import { missingFiles } from './research-files.js';
import { STORAGE_PRESSURE_RATIO, storageEstimate } from './storage-space.js';
import { freeResearchImages } from './research-images.js';
import { forgetTrimmedBackups, noteStorageRatio, noteTrimmedBackups } from './backup-trims.js';

/** `other-window`: this window's state when another window (an older app too) saved over its tree. */
/** `pre-research-load` / `pre-first-send`: before the research's version replaced the tree, before its first send. */
/** `closed-tab`: a window's state rescued as it closed, which another window's later save outdated. */
/** `pre-migration`: before a newer app changed the stored tree to its data version (spec 077, v19). */
export type SnapshotReason = 'auto' | 'manual' | 'pre-import' | 'pre-merge' | 'pre-merge-undo' | 'other-window' | 'pre-research-load' | 'pre-first-send' | 'closed-tab' | 'pre-migration';

export interface SnapshotMeta {
    id: string;
    treeId: string;
    createdAt: number;      // ms epoch
    personCount: number;
    /** The snapshot record itself (the text of the tree; everything when not pooled). */
    sizeBytes: number;
    reason: SnapshotReason;
    /** Pooled images the snapshot refers to: content id → stored bytes. */
    media?: Record<string, number>;
    /**
     * The research base its data built on when it was taken (a linked tree):
     * a restore puts it back, so the next send names that head (N61-3).
     */
    research?: SnapshotResearchBase;
    /**
     * The merge this backup belongs to ("Before merge", spec 134 K6.6): the
     * rotation never deletes it (planRetention), only a delete by hand does.
     */
    keepFor?: string;
    /**
     * What the data are, but for where the tree was looked at: the same tree
     * backed up again has the same (keyed by the session's key with
     * encryption on). Absent: a backup of an older version.
     */
    content?: string;
    /**
     * Taken before the research's version was loaded into a tree without any
     * edit of its own: only the CLEAN_LOADS_KEPT newest are kept. Absent: it
     * had some, or it is not known.
     */
    clean?: true;
}

/** Options of createSnapshot. */
export interface SnapshotOptions {
    /** See SnapshotMeta.clean. */
    clean?: boolean;
    /** The newest backup is given back, and none written, when it has the very same data. */
    reuse?: boolean;
    /** See SnapshotMeta.keepFor. */
    keepFor?: string;
    /**
     * 'skip': no rotation at this backup, the tree may stay over the limits
     * until its next one ("Keep both (over the limit)", spec 134 §8 8e).
     */
    retention?: 'normal' | 'skip';
}

/** The research link a snapshot's data built on: the research's id, the base, and the copy it was that one plus edits of (`_STROM_SINCE`). */
export interface SnapshotResearchBase {
    id: string;
    head: string;
    fingerprint: string;
    since?: string;
    /** The files the tree was to have then (TreeMetadata.researchFiles) and its data lack: they were still on their way. */
    files?: import('./research-files.js').ResearchFiles;
}

/** IndexedDB record: meta + exactly one payload encoding. */
interface StoredSnapshot {
    meta: SnapshotMeta;
    packed?: PackedText;         // gzip(JSON), encrypted after it with encryption on
    // Older versions:
    encrypted?: EncryptedData;   // the JSON, not compressed
    gzip?: string;               // base64(gzip(JSON))
    plain?: string;              // uncompressed JSON (fallback)
    /** Catalog entries of its pooled images (image-meta.ts), encrypted with an encrypted payload. */
    imageMeta?: ImageMetaRecord | EncryptedData;
}

/** Keep at most this many snapshots per tree (the automatic ones go first, planRetention). */
export const MAX_SNAPSHOTS_PER_TREE = 20;

/**
 * Space a tree's snapshots may take. Past it the oldest go early (planRetention) — a tree
 * carrying tens of MB of scans would otherwise keep 20 copies of them. Plain
 * text trees (a few MB compressed at most) never get near it.
 */
export const SNAPSHOT_TREE_BUDGET_BYTES = 150 * 1024 * 1024;

/**
 * The space budget on a small device: this share of the browser's quota when
 * that is less than SNAPSHOT_TREE_BUDGET_BYTES.
 */
export const SNAPSHOT_QUOTA_SHARE = 0.1;

/** The newest snapshots always kept, whatever the space (a safety net). */
export const MIN_SNAPSHOTS_KEPT = 3;

/** Backups before a load of the research's version into a tree without its own edits (SnapshotMeta.clean): the newest ones kept. */
export const CLEAN_LOADS_KEPT = 2;

/** Browser storage this full (usage / quota) keeps only MIN_SNAPSHOTS_KEPT. */
export { STORAGE_PRESSURE_RATIO };

/** Fired on window after a snapshot was created; detail: { treeId }. */
export const SNAPSHOT_CREATED_EVENT = 'strom:snapshot-created';

/** Fired on window when retention dropped snapshots someone could want back; detail: SnapshotTrim. */
export const SNAPSHOTS_TRIMMED_EVENT = 'strom:snapshots-trimmed';

export interface SnapshotTrim {
    treeId: string;
    /** How many snapshots were removed that someone could want back (not SnapshotMeta.clean ones); 0 only with `tooBig`. */
    removed: number;
    /** Those of them that may hold the only copy of someone's work (backupRank above 0), newest first. */
    own?: { createdAt: number; reason: SnapshotReason }[];
    /** What they went for: the browser's storage nearly full, the space of the tree's backups, or their number. */
    why: 'full' | 'space' | 'count';
    /** The space the tree's backups may take. */
    budget: number;
    /** What the space went on: images the tree does not have any more, or the text of the backups. */
    cause: 'images' | 'text';
    /** How many are left. */
    kept: number;
    /** Even the newest backup alone does not fit the budget: better turned off. */
    tooBig?: boolean;
}

/**
 * Snapshot records: the payload under the snapshot id, and a small copy of
 * its meta under META_PREFIX + id — listing and retention read only these,
 * never the payloads (tens of MB each for a tree with scans).
 */
const META_PREFIX = 'meta:';
/** A record being converted, until it is checked (convertOldSnapshots). */
const NEW_PREFIX = 'new:';

async function gunzipFromBase64(b64: string): Promise<string> {
    const stream = new Blob([base64ToBytes(b64) as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).text();
}

/** Local calendar day key (for daily-auto merging). */
function dayKey(ms: number): string {
    return new Date(ms).toISOString().slice(0, 10);
}

/** Tree data ready to be stored: its images in the pool, its text naming them. */
interface Prepared {
    encrypted: boolean;
    json: string;
    media: Record<string, number>;
    imageMeta: ImageMetaRecord;
    content: string;
}

/** Where the tree was looked at (tree-parts.ts VIEW_STATE_KEYS): no change of the tree. */
const VIEW_STATE = /,"lastFocus(?:PersonId|DepthUp|DepthDown)":(?:"[^"]*"|-?\d+|null)|"lastFocus(?:PersonId|DepthUp|DepthDown)":(?:"[^"]*"|-?\d+|null),?/g;

async function contentOf(json: string, encrypted: boolean): Promise<string> {
    const pepper = encrypted ? await CryptoSession.contentPepper() : new Uint8Array(0);
    const input = joinedBytes(await utf8Pieces(json.replace(VIEW_STATE, '')), pepper);
    return bytesToBase64(new Uint8Array(await sha256Bytes(input)));
}

/** Put the images of `data` into the pool, in the current encryption mode. Under withPoolLock until its record is written. */
async function prepare(data: StromData, treeId: string): Promise<Prepared> {
    const encrypted = SettingsManager.isEncryptionEnabled();
    // The session may have been locked while the lock was waited for: never written in the open instead.
    if (encrypted && !CryptoSession.isUnlocked()) throw new Error('Encryption enabled but session locked — refusing to write an unencrypted snapshot');
    for (const m of await allMetas()) notePoolSizes(m.media);
    // New images into the pool, references named as they are (another kind's stored again, image-intern.ts).
    const images = treeImages(data);
    const { ids, media, meta: imageMeta } = await poolImages(images.urls, images.refIds, encrypted, treeId);
    const json = stringifyPooled(data, ids);
    return { encrypted, json, media, imageMeta, content: await contentOf(json, encrypted) };
}

/** A record and its small meta record in one transaction; `drop`: a key that goes with it. */
async function put(stored: StoredSnapshot, drop?: string): Promise<void> {
    await StorageManager.setTogether([
        { store: 'snapshots', key: stored.meta.id, value: stored },
        { store: 'snapshots', key: META_PREFIX + stored.meta.id, value: stored.meta },
    ], drop ? [{ store: 'snapshots', key: drop }] : []);
}

/** Write a snapshot record + its meta for prepared data. */
async function writeSnapshot(p: Prepared, meta: SnapshotMeta): Promise<SnapshotMeta> {
    const packed = await packText(p.json, p.encrypted);
    const stored: StoredSnapshot = { meta: { ...meta, sizeBytes: packed.data.byteLength, content: p.content }, packed };
    delete stored.meta.media;
    if (Object.keys(p.media).length) stored.meta.media = p.media;
    const imageMeta = await packImageMeta(p.imageMeta, p.encrypted);
    if (imageMeta) stored.imageMeta = imageMeta;
    await put(stored);
    return stored.meta;
}

/**
 * The newest backup of the tree when it holds the very same data (`p`), its
 * images included: no other one is needed. The research base the data build
 * on now is noted with it (the same data stand for the newer base too).
 */
async function sameAsNewest(treeId: string, p: Prepared, research: SnapshotResearchBase | undefined, clean = false): Promise<SnapshotMeta | null> {
    const newest = (await metasForTree(treeId))[0];
    if (!newest?.content || newest.content !== p.content) return null;
    const ids = Object.keys(newest.media ?? {});
    if (ids.length && (await pooledIds(ids)).size < ids.length) return null;
    const stored = await StorageManager.get<StoredSnapshot>('snapshots', newest.id);
    if (!stored || !isPackedText(stored.packed) || isSealed(stored.packed) !== p.encrypted) return null;
    // A daily one would give way to a later one of the same day: it is the backup before the load now.
    const reason = newest.reason === 'auto' ? 'pre-research-load' as const : newest.reason;
    // Own edits not ruled out this time: it stays as long as any other.
    const less = !!newest.clean && !clean;
    if (reason === newest.reason && !less && (!research || JSON.stringify(research) === JSON.stringify(newest.research))) return newest;
    stored.meta = { ...stored.meta, reason, ...(research ? { research } : {}) };
    if (less) delete stored.meta.clean;
    await put(stored);
    return stored.meta;
}

/**
 * Create a snapshot of `data` for a tree. `now` is passed in for testability.
 * Compressed, and encrypted when encryption is on. Enforces retention before
 * returning. `opts.reuse`: the newest backup when it has the same data.
 */
export function createSnapshot(
    treeId: string, data: StromData, reason: SnapshotReason, now: number, research?: SnapshotResearchBase | null,
    opts: SnapshotOptions = {}
): Promise<SnapshotMeta> {
    if (SettingsManager.isEncryptionEnabled() && !CryptoSession.isUnlocked()) {
        // Defense in depth: with encryption on but the session locked, the
        // plain path would write a PLAINTEXT copy of encrypted-tree data
        // into IndexedDB. Refuse instead (auto snapshots are best-effort
        // and swallow this; manual creation surfaces the error).
        return Promise.reject(new Error('Encryption enabled but session locked — refusing to write an unencrypted snapshot'));
    }
    return withPoolLock(async () => {
        const personCount = Object.values(data.persons).filter(p => !p.isPlaceholder).length;
        const id = `snap_${now}_${uniqueIdSuffix()}`;
        const base = research ? research.files ? { ...research, files: missingFiles(research.files, data) } : research : undefined;
        const prepared = await prepare(data, treeId);
        const same = opts.reuse ? await sameAsNewest(treeId, prepared, base, opts.clean) : null;
        if (same) return same;
        const meta = await writeSnapshot(prepared, {
            id, treeId, createdAt: now, personCount, sizeBytes: 0, reason,
            ...(base ? { research: base } : {}), ...(opts.keepFor ? { keepFor: opts.keepFor } : {}), ...(opts.clean ? { clean: true as const } : {}),
        });
        if (opts.retention !== 'skip') await enforceRetention(treeId, id);
        await collectPoolGarbageLocked();
        // Automatic backups finish in the background: an open backups list
        // must learn about them.
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(SNAPSHOT_CREATED_EVENT, { detail: { treeId } }));
        }
        return meta;
    });
}

/**
 * Metas of every snapshot, read from the small meta records. A snapshot from
 * before those records existed is read once in full and gets its meta record.
 */
async function allMetas(): Promise<SnapshotMeta[]> {
    const keys = (await StorageManager.keys('snapshots')).filter(k => !k.startsWith(NEW_PREFIX));
    const metaKeys = new Set(keys.filter(k => k.startsWith(META_PREFIX)));
    const out: SnapshotMeta[] = [];
    for (const key of keys) {
        if (key.startsWith(META_PREFIX)) continue;
        if (metaKeys.has(META_PREFIX + key)) continue;
        const legacy = await StorageManager.get<StoredSnapshot>('snapshots', key);
        if (legacy?.meta?.id) {
            await StorageManager.set('snapshots', META_PREFIX + key, legacy.meta);
            metaKeys.add(META_PREFIX + key);
        }
    }
    for (const key of metaKeys) {
        const meta = await StorageManager.get<SnapshotMeta>('snapshots', key);
        if (meta?.id && meta.treeId) out.push(meta);
    }
    return out;
}

/** A tree's snapshot metas, newest first. */
async function metasForTree(treeId: string): Promise<SnapshotMeta[]> {
    return (await allMetas()).filter(m => m.treeId === treeId).sort((a, b) => b.createdAt - a.createdAt);
}

/** usage / quota of the browser's storage, or null when unknown; `freed`: bytes given back just now, not in the browser's estimate yet. */
async function storageUsageRatio(freed = 0): Promise<number | null> {
    const est = await storageEstimate();
    if (!est?.quota || est.usage === undefined) return null;
    return Math.max(0, est.usage - freed) / est.quota;
}

/**
 * What each snapshot adds to the space, newest first: its record plus the
 * pooled images neither the stored tree (`free`) nor a newer snapshot already
 * has. The costs sum to the space the tree's backups really take. Pure, for
 * tests and the backups list.
 */
export function snapshotCosts(metas: SnapshotMeta[], free: Iterable<string> = []): Map<string, number> {
    const seen = new Set<string>(free);
    const out = new Map<string, number>();
    for (const m of metas) {
        let cost = m.sizeBytes || 0;
        for (const [id, size] of Object.entries(m.media ?? {})) {
            if (seen.has(id)) continue;
            seen.add(id);
            cost += size;
        }
        out.set(m.id, cost);
    }
    return out;
}

/**
 * How late a backup gives way: 0 the automatic ones; 1 the state of a closed
 * tab or of a window another one saved over (it may hold edits kept nowhere
 * else); 2 those made by hand.
 */
export function backupRank(m: Pick<SnapshotMeta, 'reason'>): 0 | 1 | 2 {
    if (m.reason === 'manual') return 2;
    return m.reason === 'closed-tab' || m.reason === 'other-window' ? 1 : 0;
}

/**
 * Which snapshots to keep (metas newest first, after the one-auto-per-day
 * merge). Always: the newest MIN_SNAPSHOTS_KEPT, the one just made (`fresh`:
 * a closed tab's carries an older time) and one kept for a merge (`keepFor`).
 * They count towards the limits, and alone may leave the tree over them. The
 * others while they fit MAX_SNAPSHOTS_PER_TREE and `budget`: those made by
 * hand get the room first, the automatic ones last (backupRank), the newer
 * before the older. So no backup made by hand goes because of an automatic
 * one outside the newest. Images the stored tree (`free`) or another kept
 * snapshot has cost nothing. `ignoreKeep`: as if nothing were kept for a merge
 * (what the rotation would take without it, spec 134 §8 8e). `forSpace`:
 * those the space rule drops. Pure, for tests.
 */
export function planRetention(
    metas: SnapshotMeta[], budget: number, free: Iterable<string> = [], opts: { ignoreKeep?: boolean; fresh?: string } = {}
): { keep: SnapshotMeta[]; dropCount: number; dropSpace: number; forSpace: SnapshotMeta[] } {
    const seen = new Set<string>(free);
    const keepIds = new Set<string>();
    let used = 0;
    /** What `m` adds to the space beyond the images already counted. */
    const cost = (m: SnapshotMeta): number =>
        Object.entries(m.media ?? {}).reduce((sum, [id, size]) => seen.has(id) ? sum : sum + size, m.sizeBytes || 0);
    const keep = (m: SnapshotMeta): void => {
        used += cost(m);
        for (const id of Object.keys(m.media ?? {})) seen.add(id);
        keepIds.add(m.id);
    };
    const rest: SnapshotMeta[] = [];
    let newest = 0;
    for (const m of metas) {
        if (m.keepFor && !opts.ignoreKeep) keep(m);
        else if (newest < MIN_SNAPSHOTS_KEPT) { newest++; keep(m); }
        else if (m.id === opts.fresh) keep(m);
        else rest.push(m);
    }
    let dropCount = 0;
    const forSpace: SnapshotMeta[] = [];
    // The sort is stable: newest first within a rank.
    for (const m of rest.sort((a, b) => backupRank(b) - backupRank(a))) {
        if (keepIds.size >= MAX_SNAPSHOTS_PER_TREE) dropCount++;
        else if (used + cost(m) > budget) forSpace.push(m);
        else keep(m);
    }
    return { keep: metas.filter(m => keepIds.has(m.id)), dropCount, dropSpace: forSpace.length, forSpace };
}

/**
 * The space one tree's backups may take: SNAPSHOT_TREE_BUDGET_BYTES, or a
 * tenth of the browser's quota when that is smaller (a phone).
 */
export async function snapshotBudgetBytes(): Promise<number> {
    const quota = (await storageEstimate())?.quota;
    return quota ? Math.min(SNAPSHOT_TREE_BUDGET_BYTES, Math.floor(quota * SNAPSHOT_QUOTA_SHARE)) : SNAPSHOT_TREE_BUDGET_BYTES;
}

/**
 * Retention: merge same-day auto snapshots (keep the newest per day) and the
 * ones before a load without own edits (CLEAN_LOADS_KEPT), cap the
 * count at MAX_SNAPSHOTS_PER_TREE and the space at SNAPSHOT_TREE_BUDGET_BYTES
 * (nearly full browser storage: only the newest MIN_SNAPSHOTS_KEPT). `fresh`:
 * the backup just made, never removed here. The automatic ones that gave way
 * are noted for the backups window; the removal is announced
 * (SNAPSHOTS_TRIMMED_EVENT, the UI decides what is worth a notice), not for
 * those before a load without own edits (the research has that state).
 */
async function enforceRetention(treeId: string, fresh: string): Promise<void> {
    const list = await metasForTree(treeId);

    const { kept: afterDaily, dropped } = collapseDailyAutos(list, fresh);
    for (const m of dropped) await removeSnapshotRecords(m.id);

    let limits = await retentionLimits();
    if (limits.storageFull) {
        // Images loaded from the research give way before any backup: they can be loaded again.
        const freed = await freeResearchImages();
        if (freed > 0) limits = await retentionLimits(freed);
    }
    const { ratio, storageFull, budget } = limits;
    noteStorageRatio(ratio);
    const free = await treeImageIds(treeId);
    const plan = planRetention(afterDaily, storageFull ? 0 : budget, free, { fresh });
    const kept = new Set(plan.keep.map(m => m.id));
    const gone = afterDaily.filter(m => !kept.has(m.id));
    for (const m of gone) await removeSnapshotRecords(m.id);
    noteTrimmedBackups(treeId, gone.filter(m => backupRank(m) === 0).length);
    // The newest backup alone (text + all its images) over the budget: the
    // tree is too big for backups on this device — worth saying so.
    const tooBig = !storageFull && afterDaily.length > 0
        && (snapshotCosts(afterDaily, free).get(afterDaily[0].id) ?? 0) > budget;
    const wanted = gone.filter(m => !m.clean);
    if ((wanted.length > 0 || tooBig) && typeof window !== 'undefined') {
        const text = afterDaily.reduce((n, m) => n + (m.sizeBytes || 0), 0);
        const all = [...snapshotCosts(afterDaily, free).values()].reduce((a, b) => a + b, 0);
        const own = wanted.filter(m => backupRank(m) > 0);
        const forSpace = (own.length ? own : wanted).some(m => plan.forSpace.includes(m));
        const detail: SnapshotTrim = {
            treeId, removed: wanted.length, kept: plan.keep.length, budget,
            why: !forSpace ? 'count' : storageFull ? 'full' : 'space',
            cause: all - text > text ? 'images' : 'text',
            ...(own.length ? { own: own.map(m => ({ createdAt: m.createdAt, reason: m.reason })) } : {}),
        };
        if (tooBig) detail.tooBig = true;
        window.dispatchEvent(new CustomEvent(SNAPSHOTS_TRIMMED_EVENT, { detail }));
    }
}

/** Auto snapshots collapsed to the newest per calendar day, clean ones before a load to the CLEAN_LOADS_KEPT newest (metas newest first). */
function collapseDailyAutos(list: SnapshotMeta[], fresh?: string): { kept: SnapshotMeta[]; dropped: SnapshotMeta[] } {
    const seenAutoDays = new Set<string>();
    const kept: SnapshotMeta[] = [];
    const dropped: SnapshotMeta[] = [];
    let cleanLoads = 0;
    for (const m of list) {
        if (m.clean && m.reason === 'pre-research-load' && !m.keepFor && ++cleanLoads > CLEAN_LOADS_KEPT && m.id !== fresh) { dropped.push(m); continue; }
        if (m.reason === 'auto') {
            const key = dayKey(m.createdAt);
            if (seenAutoDays.has(key) && m.id !== fresh) { dropped.push(m); continue; }
            seenAutoDays.add(key);
        }
        kept.push(m);
    }
    return { kept, dropped };
}

/** The space the rotation allows now, and whether the browser's storage is nearly full. */
async function retentionLimits(freed = 0): Promise<{ ratio: number | null; storageFull: boolean; budget: number }> {
    const ratio = await storageUsageRatio(freed);
    return { ratio, storageFull: ratio !== null && ratio > STORAGE_PRESSURE_RATIO, budget: await snapshotBudgetBytes() };
}

/**
 * A backup kept for a merge (`keepFor`) that the rotation would delete, were
 * it not kept, once one more backup of the tree came (`next`: its size, the
 * newest backup's when not given): the oldest such, or null (spec 134 §8 8e,
 * the question Keep both / Delete the oldest other backup).
 */
export async function keptBackupAtRisk(treeId: string, next?: Pick<SnapshotMeta, 'sizeBytes' | 'media'>): Promise<SnapshotMeta | null> {
    const list = await metasForTree(treeId);
    if (!list.some(m => m.keepFor)) return null;
    const incoming: SnapshotMeta = {
        id: 'snap_next', treeId, createdAt: Date.now(), personCount: 0, reason: 'pre-merge',
        sizeBytes: next?.sizeBytes ?? list[0]?.sizeBytes ?? 0, ...(next?.media ? { media: next.media } : {}),
    };
    const { kept } = collapseDailyAutos([incoming, ...list]);
    const { storageFull, budget } = await retentionLimits();
    const plan = planRetention(kept, storageFull ? 0 : budget, await treeImageIds(treeId), { ignoreKeep: true });
    const stays = new Set(plan.keep.map(m => m.id));
    const lost = kept.filter(m => m.keepFor && !stays.has(m.id));
    return lost.length ? lost[lost.length - 1] : null;
}

/** List a tree's snapshots, newest first. */
export async function listSnapshots(treeId: string): Promise<SnapshotMeta[]> {
    return metasForTree(treeId);
}

/**
 * The pooled images the stored tree itself names: backups share them, so
 * they take no space on the backups' account.
 */
export async function treeImageIds(treeId: string): Promise<string[]> {
    const raw = (await StorageManager.get<{ pooled?: number; media?: Record<string, number> }>('trees', treeId))
        // A tree stored in parts: its head names them (spec 160 U3a).
        ?? await StorageManager.get<{ pooled?: number; media?: Record<string, number> }>('trees', partsHeadKey(treeId));
    return raw?.pooled === 1 ? Object.keys(raw.media ?? {}) : [];
}

/**
 * The trees (of `ids`: a tree's pooled image ids, treeImageIds) that have an
 * image another of them has too: their sizes count the shared images each
 * (Manage trees, 134 S-P1).
 */
export function sharedImageTrees(ids: ReadonlyMap<string, readonly string[]>): Set<string> {
    const owner = new Map<string, string>();
    const shared = new Set<string>();
    for (const [tree, list] of ids) {
        for (const img of new Set(list)) {
            const first = owner.get(img);
            if (first === undefined) owner.set(img, tree);
            else if (first !== tree) { shared.add(first); shared.add(tree); }
        }
    }
    return shared;
}

/** Space a tree's snapshots take (shared images counted once). */
export async function totalSnapshotBytes(treeId: string): Promise<number> {
    let sum = 0;
    for (const cost of snapshotCosts(await metasForTree(treeId), await treeImageIds(treeId)).values()) sum += cost;
    return sum;
}

async function removeSnapshotRecords(id: string): Promise<void> {
    await StorageManager.delete('snapshots', id);
    await StorageManager.delete('snapshots', META_PREFIX + id);
}

export function deleteSnapshot(id: string): Promise<void> {
    return withPoolLock(async () => {
        await removeSnapshotRecords(id);
        await collectPoolGarbageLocked();
    });
}

/** A snapshot's record decoded to its JSON, images still as references. */
async function readSnapshotText(s: StoredSnapshot): Promise<string | null> {
    if (isPackedText(s.packed)) {
        if (isSealed(s.packed) && !CryptoSession.isUnlocked()) throw new Error('locked');
        return unpackText(s.packed);
    }
    if (s.encrypted) {
        if (!CryptoSession.isUnlocked()) throw new Error('locked');
        return CryptoSession.decrypt(s.encrypted);
    }
    if (s.gzip !== undefined) return gunzipFromBase64(s.gzip);
    return s.plain ?? null;
}

/**
 * Decode a snapshot back to the tree's JSON (decrypt / gunzip / plain).
 * `images`: 'whole' puts the images back (a file of the backup), 'refs'
 * keeps them as references for the tree in memory (a restore, spec 135 D6;
 * image-intern.ts settleStoredImages). `missingImages` counts images the
 * pool no longer had.
 */
export async function getSnapshotPayload(id: string, o: { images?: 'whole' | 'refs' } = {}): Promise<{ json: string; missingImages: number; research?: SnapshotResearchBase; createdAt?: number } | null> {
    const s = await StorageManager.get<StoredSnapshot>('snapshots', id);
    if (!s) return null;
    const text = await readSnapshotText(s);
    if (text === null) return null;
    await unpackImageMeta(s.imageMeta);
    // The images it names are this browser's own: its references pass the load sanitizer (validation.ts).
    notePoolSizes(s.meta?.media);
    let json: string;
    let missing: number;
    if (o.images === 'refs') {
        const data = JSON.parse(text) as StromData;
        missing = (await settleStoredImages(data)).missing;
        json = JSON.stringify(data);
    } else {
        ({ json, missing } = await unpoolJson(text));
    }
    return {
        json, missingImages: missing,
        ...(s.meta?.research ? { research: s.meta.research } : {}),
        ...(typeof s.meta?.createdAt === 'number' ? { createdAt: s.meta.createdAt } : {}),
    };
}

/** Decode a snapshot back to a raw JSON string (see getSnapshotPayload). */
export async function getSnapshotJson(id: string): Promise<string | null> {
    return (await getSnapshotPayload(id))?.json ?? null;
}

/** Whether a record is encrypted, in any of its forms. */
function recordEncrypted(s: StoredSnapshot): boolean {
    return !!s.encrypted || (isPackedText(s.packed) && isSealed(s.packed));
}

/** Whether an auto snapshot already exists for `treeId` on the given day. */
export async function hasAutoSnapshotOnDay(treeId: string, now: number): Promise<boolean> {
    const key = dayKey(now);
    return (await metasForTree(treeId)).some(m => m.reason === 'auto' && dayKey(m.createdAt) === key);
}

/** Remove every snapshot belonging to a deleted tree (cascade cleanup). */
export function deleteSnapshotsForTree(treeId: string): Promise<void> {
    return withPoolLock(async () => {
        // Records keep id/treeId under `meta` (reading them top-level matched
        // nothing, so a deleted tree's backups stayed forever — review V1).
        for (const meta of await metasForTree(treeId)) {
            await removeSnapshotRecords(meta.id);
        }
        forgetTrimmedBackups(treeId);
        await collectPoolGarbageLocked();
    });
}

/**
 * Re-write every snapshot payload in the CURRENT encryption mode (called when
 * encryption is switched on/off, with the session unlocked). Its images move
 * to pool entries of the new mode; the old ones go with the cleanup. A
 * payload that cannot be decoded is left untouched and counted.
 */
export function reencodeAllSnapshots(): Promise<number> {
    return withPoolLock(async () => {
        const encryptionOn = SettingsManager.isEncryptionEnabled();
        if (encryptionOn && !CryptoSession.isUnlocked()) {
            return (await allMetas()).length;
        }
        const wrongPool = (meta: SnapshotMeta) =>
            Object.keys(meta.media ?? {}).some(id => id.startsWith(encryptionOn ? 'p:' : 'e:'));
        let failed = 0;
        // One payload in memory at a time (they can be tens of MB each).
        for (const meta of await allMetas()) {
            const s = await StorageManager.get<StoredSnapshot>('snapshots', meta.id);
            if (!s?.meta?.id) continue;
            if (recordEncrypted(s) === encryptionOn && !wrongPool(s.meta)) continue;   // already in the right form
            try {
                const text = await readSnapshotText(s);
                if (text === null) { failed++; continue; }
                // Its references stay: writeSnapshot stores their images again under the new kind, a batch at a time.
                notePoolSizes(s.meta.media);
                const data = JSON.parse(text) as StromData;
                await settleStoredImages(data);
                await writeSnapshot(await prepare(data, s.meta.treeId), s.meta);
            } catch (err) {
                console.error('Snapshot re-encoding failed', s.meta.id, err);
                failed++;
            }
        }
        // The images of the old kind go at once (no plaintext copy left after encryption is switched on).
        await collectPoolGarbageLocked(Date.now(), { dropKind: encryptionOn ? 'p:' : 'e:' });
        // Small pictures of photos in the research are stored plain: none stays with encrypted trees.
        if (encryptionOn) await dropUnneededRemoteThumbs(null);
        return failed;
    });
}

/**
 * The backups an older version wrote (base64, or encrypted without being
 * compressed) kept in today's form, one after another in the background. The
 * new record is written beside the old one, read back and its text compared,
 * and only then takes its place in one transaction: an interruption or a full
 * storage leaves the backup as it was. Returns how many were converted.
 */
export async function convertOldSnapshots(): Promise<number> {
    let done = 0;
    await withPoolLock(async () => {
        for (const key of await StorageManager.keys('snapshots')) {
            if (key.startsWith(NEW_PREFIX)) await StorageManager.delete('snapshots', key);
        }
    });
    // A backup of today's form has `content`: the others are looked at whole, one at a time.
    for (const meta of (await allMetas()).filter(m => !m.content)) {
        const temp = NEW_PREFIX + meta.id;
        try {
            const converted = await withPoolLock(async () => {
                const encrypted = SettingsManager.isEncryptionEnabled();
                if (encrypted && !CryptoSession.isUnlocked()) return false;
                const s = await StorageManager.get<StoredSnapshot>('snapshots', meta.id);
                // Another mode than now: a switch of the encryption is on its way and takes it along.
                if (!s?.meta?.id || s.packed || recordEncrypted(s) !== encrypted) return false;
                const text = await readSnapshotText(s);
                if (text === null) return false;
                await StorageManager.set('snapshots', temp, { form: await packText(text, encrypted) });
                const form = (await StorageManager.get<{ form: PackedText }>('snapshots', temp))?.form;
                if (!isPackedText(form) || await unpackText(form) !== text) {
                    console.warn('A backup stays as it was: its new form differs', meta.id);
                    await StorageManager.delete('snapshots', temp);
                    return false;
                }
                const next: StoredSnapshot = {
                    meta: { ...s.meta, sizeBytes: form.data.byteLength, content: await contentOf(text, encrypted) },
                    packed: form, ...(s.imageMeta ? { imageMeta: s.imageMeta } : {}),
                };
                await put(next, temp);
                return true;
            });
            if (converted) done++;
        } catch (err) {
            // Most likely the storage is full: the backups stay as they are, the next start tries again.
            console.warn('Converting a backup failed', meta.id, err);
            await StorageManager.delete('snapshots', temp).catch(() => {});
            break;
        }
    }
    return done;
}

// The pool keeps every image a snapshot names.
registerPoolReferences('snapshots', async () => {
    const ids: string[] = [];
    for (const meta of await allMetas()) ids.push(...Object.keys(meta.media ?? {}));
    return ids;
});
