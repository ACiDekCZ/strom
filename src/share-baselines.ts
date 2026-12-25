/**
 * Share baselines: a local copy of the exact tree data that was shared (keyed by
 * exportId), so a change packet can be diffed/reconstructed against it. Both
 * sides keep one — the sender when exporting with tracking, the recipient when
 * saving the received file. Stored in IndexedDB (outside StromData), encrypted
 * with the session when encryption is on (like snapshots). Retention: 5 newest
 * per tree.
 *
 * The text is kept compressed (packed-text.ts) and its images are references
 * to the image pool shared with the trees and the backups (pooled-json.ts);
 * reading gives exactly the data that were saved. The pool's cleanup asks here
 * which images the baselines name. An older app sees no baseline in such a
 * record, and never removes it. A small copy without the text sits under
 * META_PREFIX + key: lists, retention and the cleanup read only these.
 */

import { PersonId, StromData } from './types.js';
import type { PrivacyMode } from './privacy.js';
import { StorageManager } from './storage.js';
import { SettingsManager } from './settings.js';
import { CryptoSession, EncryptedData, isEncrypted } from './crypto.js';
import { withPoolLock, storeImages, poolImages, pooledIds, forgetPoolScope, registerPoolReferences, collectPoolGarbageLocked, notePoolSizes } from './media-pool.js';
import { packText, unpackText, isPackedText, isSealed, sealedAsEncrypted, type PackedText } from './packed-text.js';
import { POOL_REF } from './image-ref.js';
import { takeImagesOut, parseWithImages, renameImages, sameJson } from './pooled-json.js';

export const MAX_BASELINES_PER_TREE = 5;

/** What a baseline was kept for: a gift's app, a share (a file of the tree or of its part), a received file. */
export type BaselineKind = 'gift' | 'share' | 'received';

interface StoredBaseline {
    exportId: string;
    treeId: string;
    savedAt: number;
    /** The JSON compressed (and encrypted), its images as references: every record from PACK_MIN on. */
    packed?: PackedText;
    /** The pooled images `packed` names: content id → stored bytes. */
    media?: Record<string, number>;
    /** One of its images was gone when the encryption was switched: it cannot be read any more. */
    lost?: true;
    /** What it was kept for; absent: kept by an older version (not known). */
    kind?: BaselineKind;
    /** Whom a gift opens on, by id (the name is read from the tree: nothing of it lies open with encryption on). */
    person?: string;
    /** A small record, or one of an older version: its JSON encrypted, … */
    encrypted?: EncryptedData;
    /** … as text, … */
    plain?: string;
    /** … or, of an older version, a large one as a Blob (1127). */
    blob?: Blob;
    /**
     * The protection of the living the share was written with (spec 151 §3):
     * a change packet against this baseline is filtered the same way on both
     * sides of its diff. Absent: a share of an older version (not known).
     */
    privacy?: PrivacyMode;
    /**
     * The number of the owner's change file this baseline is the state after
     * (spec 179 K3.1, ChangePacket.seq): on the owner's side the key says it
     * too (shareBaselineKey), on the relative's the baseline keeps the
     * share's exportId and the number is here. Absent: the share itself.
     */
    seq?: number;
}

/**
 * The key of a share's baseline after its change file `seq` (spec 179 K3.1):
 * the share's exportId, then `${exportId}#${seq}` for each change file sent.
 */
export function shareBaselineKey(exportId: string, seq?: number): string {
    return seq && seq > 0 ? `${exportId}#${seq}` : exportId;
}

/** The share's exportId and the change file's number of a baseline's key (shareBaselineKey). */
export function parseShareBaselineKey(key: string): { exportId: string; seq: number } {
    const m = /^(.*)#(\d+)$/.exec(key);
    return m ? { exportId: m[1], seq: Number(m[2]) } : { exportId: key, seq: 0 };
}

/** A text from this many characters on is packed; a shorter one is kept as it is (side records mostly). */
export const PACK_MIN = 16 * 1024;

/** The small copy of a record without its text. The names differ from the record's: an older app takes it for no baseline. */
interface BaselineMeta {
    of: string;
    tree: string;
    savedAt: number;
    privacy?: PrivacyMode;
    seq?: number;
    kind?: BaselineKind;
    person?: string;
    enc?: 1;
    lost?: 1;
    /** An older version's form that is to be packed (convertOldBaselines). */
    old?: 1;
    media?: Record<string, number>;
    /** The record's own bytes, without its images. */
    size: number;
}

const META_PREFIX = 'meta:';
/** A record being converted, until it is checked (convertOldBaselines). */
const NEW_PREFIX = 'new:';

function metaOfRecord(rec: StoredBaseline): BaselineMeta {
    const chars = rec.encrypted?.data.length ?? rec.plain?.length ?? rec.blob?.size ?? 0;
    return {
        of: rec.exportId, tree: rec.treeId, savedAt: rec.savedAt, size: rec.packed?.data?.byteLength ?? chars,
        ...(rec.privacy ? { privacy: rec.privacy } : {}), ...(rec.seq ? { seq: rec.seq } : {}), ...(rec.kind ? { kind: rec.kind } : {}), ...(rec.person ? { person: rec.person } : {}),
        ...(recordEncrypted(rec) ? { enc: 1 as const } : {}), ...(rec.lost ? { lost: 1 as const } : {}),
        ...(!rec.packed && chars >= PACK_MIN ? { old: 1 as const } : {}), ...(rec.media ? { media: rec.media } : {}),
    };
}

function recordEncrypted(rec: StoredBaseline): boolean {
    return !!rec.encrypted || (isPackedText(rec.packed) && isSealed(rec.packed));
}

/** A record and its small copy in one transaction; `drop`: a key that goes with it. */
function put(rec: StoredBaseline, drop?: string): Promise<void> {
    return StorageManager.setTogether([
        { store: 'shareBaselines', key: rec.exportId, value: rec },
        { store: 'shareBaselines', key: META_PREFIX + rec.exportId, value: metaOfRecord(rec) },
    ], drop ? [{ store: 'shareBaselines', key: drop }] : []);
}

function remove(exportId: string): Promise<void> {
    return StorageManager.setTogether([], [{ store: 'shareBaselines', key: exportId }, { store: 'shareBaselines', key: META_PREFIX + exportId }]);
}

const isRecordKey = (key: string): boolean => !key.startsWith(META_PREFIX) && !key.startsWith(NEW_PREFIX);

/** The small copy of one record; made now for a record of an older version (one read of it whole). */
async function metaOf(exportId: string): Promise<BaselineMeta | null> {
    const meta = await StorageManager.get<BaselineMeta>('shareBaselines', META_PREFIX + exportId);
    if (meta?.of) return meta;
    const rec = await StorageManager.get<StoredBaseline>('shareBaselines', exportId);
    if (!rec?.exportId) return null;
    const made = metaOfRecord(rec);
    // Only a help for the next look: a full storage does not matter here.
    await StorageManager.set('shareBaselines', META_PREFIX + exportId, made).catch(() => {});
    return made;
}

/** The small copies of every record there is. */
async function allMetas(): Promise<BaselineMeta[]> {
    const out: BaselineMeta[] = [];
    for (const key of (await StorageManager.keys('shareBaselines')).filter(isRecordKey)) {
        const meta = await metaOf(key);
        if (meta) out.push(meta);
    }
    return out;
}

/** `json` packed for the current encryption mode, its images in the pool. Under withPoolLock until its record is written. */
async function pack(json: string | Blob, encrypted: boolean): Promise<Pick<StoredBaseline, 'packed' | 'media'>> {
    const scope = 'baseline';
    const media: Record<string, number> = {};
    try {
        const text = await takeImagesOut(json, async urls => {
            const stored = await storeImages(urls, encrypted, scope);
            Object.assign(media, stored.media);
            return stored.ids;
        });
        return { packed: await packText(text, encrypted), ...(Object.keys(media).length ? { media } : {}) };
    } finally {
        forgetPoolScope(scope);
    }
}

/** What a baseline is besides its data. */
export interface BaselineDetails { privacy?: PrivacyMode; seq?: number; kind?: BaselineKind; person?: string }

/**
 * Save the shared data as a baseline. When encryption is enabled but the session
 * is locked, nothing is stored (and "send only changes" won't be offered).
 * Returns true when a baseline was written.
 */
export async function saveBaseline(treeId: string, exportId: string, data: StromData, now: number, privacy?: PrivacyMode, seq?: number, kind?: BaselineKind): Promise<boolean> {
    return saveBaselineJson(treeId, exportId, JSON.stringify(data), now, { privacy, seq, kind });
}

/**
 * saveBaseline of data already written as JSON (`JSON.stringify(data)`; an
 * export writes it with its images read from the pool, as a Blob: read piece
 * by piece, never held whole).
 */
export async function saveBaselineJson(treeId: string, exportId: string, json: string | Blob, now: number, d: BaselineDetails = {}): Promise<boolean> {
    const encrypted = SettingsManager.isEncryptionEnabled();
    if (encrypted && !CryptoSession.isUnlocked()) return false;
    const rec: StoredBaseline = {
        exportId, treeId, savedAt: now, ...(d.privacy ? { privacy: d.privacy } : {}), ...(d.seq ? { seq: d.seq } : {}), ...(d.kind ? { kind: d.kind } : {}), ...(d.person ? { person: d.person } : {}),
    };
    if ((typeof json === 'string' ? json.length : json.size) < PACK_MIN) {
        const text = typeof json === 'string' ? json : await json.text();
        if (encrypted) rec.encrypted = await CryptoSession.encrypt(text);
        else rec.plain = text;
        await put(rec);
    } else {
        await withPoolLock(async () => put({ ...rec, ...await pack(json, encrypted) }));
    }
    await enforceRetention(treeId);
    return true;
}

/** Load a baseline's tree data, or null (missing, one of its images gone, a newer app's form, or locked encryption). */
export async function loadBaseline(exportId: string): Promise<StromData | null> {
    const rec = await StorageManager.get<StoredBaseline>('shareBaselines', exportId);
    if (!rec || rec.lost) return null;
    if (recordEncrypted(rec) && !CryptoSession.isUnlocked()) return null;
    if (isPackedText(rec.packed)) {
        const data = await parseWithImages(await unpackText(rec.packed), Object.keys(rec.media ?? {})) as StromData | null;
        if (!data) console.warn('A baseline names an image that is gone', exportId);
        return data;
    }
    if (rec.encrypted) return JSON.parse(await CryptoSession.decrypt(rec.encrypted)) as StromData;
    if (rec.blob) {
        try {
            return JSON.parse(await rec.blob.text()) as StromData;
        } catch (err) {
            console.error('Reading a baseline failed', exportId, err);
            return null;
        }
    }
    return rec.plain ? (JSON.parse(rec.plain) as StromData) : null;
}

/**
 * The people of `current` the share `exportId` did not have (spec 179 K1.2):
 * added by its recipient, they go back whole (ProtectOptions.keepFull,
 * ShareOptions.keepFull). None when the baseline is not here.
 */
export async function addedSinceShare(exportId: string, current: Pick<StromData, 'persons'>): Promise<PersonId[]> {
    const base = await loadBaseline(exportId);
    if (!base) return [];
    const { addedPersonIds } = await import('./share-diff.js');
    return [...addedPersonIds(base, current)];
}

/** The tree a baseline belongs to (for locating the tree when the exportId is
 * no longer the tree's lastExportId — e.g. it was re-exported since). */
export async function getBaselineTreeId(exportId: string): Promise<string | null> {
    return (await metaOf(exportId))?.tree ?? null;
}

/** The protection of the living a baseline's share was written with (spec 151 §3); null: not known (an older share, or none). */
export async function getBaselinePrivacy(exportId: string): Promise<PrivacyMode | null> {
    return (await metaOf(exportId))?.privacy ?? null;
}

/** When a baseline's share was written (ms since the epoch), null when there is none. */
export async function getBaselineSavedAt(exportId: string): Promise<number | null> {
    const meta = await metaOf(exportId);
    return typeof meta?.savedAt === 'number' ? meta.savedAt : null;
}

/** The number of the owner's change file a baseline is the state after (StoredBaseline.seq); 0: the share itself or none. */
export async function getBaselineSeq(exportId: string): Promise<number> {
    return (await metaOf(exportId))?.seq ?? 0;
}

/** The keys of `metas` whose data can be read now (decryptable if encrypted, their images there). */
async function usableOf(metas: BaselineMeta[]): Promise<Set<string>> {
    const ids = new Set(metas.flatMap(m => Object.keys(m.media ?? {})));
    const there = ids.size ? await pooledIds(ids) : ids;
    return new Set(metas.filter(m => !m.lost && (!m.enc || CryptoSession.isUnlocked())
        && Object.keys(m.media ?? {}).every(id => there.has(id))).map(m => m.of));
}

/** Whether a usable baseline exists for an exportId (decryptable if encrypted). */
export async function hasBaseline(exportId: string): Promise<boolean> {
    const meta = (await allMetas()).find(m => m.of === exportId);
    return !!meta && (await usableOf([meta])).has(exportId);
}

/** A tree's baseline as listBaselines gives it: no data, only what the share dialog needs. */
export interface BaselineInfo {
    /** The baseline's key (a share's exportId, or shareBaselineKey after a change file). */
    exportId: string;
    savedAt: number;
    privacy: PrivacyMode | null;
    seq: number;
    /** Readable now: stored in plain text, or encrypted with the session unlocked. */
    usable: boolean;
    /** What it was kept for; null: kept by an older version (not known). */
    kind: BaselineKind | null;
    /** A gift's person, by id. */
    person: string | null;
    /** The record's own bytes, without its images. */
    size: number;
    /** The pooled images it names: content id → stored bytes. */
    media: Record<string, number>;
}

/** The baselines of a tree in one read (spec 179 K3.1: the share dialog's choices), newest first. */
export async function listBaselines(treeId: string): Promise<BaselineInfo[]> {
    const metas = await allForTree(treeId);
    const usable = await usableOf(metas);
    return metas
        .sort((a, b) => b.savedAt - a.savedAt)
        .map(b => ({
            exportId: b.of, savedAt: b.savedAt, privacy: b.privacy ?? null,
            seq: b.seq ?? parseShareBaselineKey(b.of).seq,
            usable: usable.has(b.of), kind: b.kind ?? null, person: b.person ?? null, size: b.size, media: b.media ?? {},
        }));
}

/** Delete single baselines by their keys (the backups dialog); images only they named go with the usual cleanup. */
export async function deleteBaselineRecords(exportIds: readonly string[]): Promise<void> {
    for (const id of exportIds) await remove(id);
}

/**
 * Delete a share's baselines (spec 179 K3.1, Delete record): the share's own
 * and every one after its change files (`${exportId}#n`).
 */
export async function deleteBaseline(exportId: string): Promise<void> {
    for (const b of await allMetas()) {
        if (parseShareBaselineKey(b.of).exportId === exportId) await remove(b.of);
    }
}

/**
 * After the change file `seq` of a share: its baselines before the previous
 * one go (the relative may not have taken the last file yet, a reply then
 * still follows the previous state). Keeps the tree's other shares' baselines
 * from being rotated out by one share's change files.
 */
export async function pruneShareBaselines(treeId: string, exportId: string, seq: number): Promise<void> {
    for (const b of await allForTree(treeId)) {
        const k = parseShareBaselineKey(b.of);
        if (k.exportId === exportId && k.seq < seq - 1) await remove(b.of);
    }
}

async function allForTree(treeId: string): Promise<BaselineMeta[]> {
    return (await allMetas()).filter(b => b.tree === treeId);
}

async function enforceRetention(treeId: string): Promise<void> {
    const list = (await allForTree(treeId)).sort((a, b) => b.savedAt - a.savedAt);
    for (const b of list.slice(MAX_BASELINES_PER_TREE)) {
        await remove(b.of);
    }
}

/** Remove every baseline belonging to a deleted tree (cascade cleanup). */
export async function deleteBaselinesForTree(treeId: string): Promise<void> {
    for (const b of await allForTree(treeId)) {
        await remove(b.of);
    }
}

/** The JSON of a record of an older version (or a small one) as it was saved; undefined when it has none. */
async function oldJson(rec: StoredBaseline): Promise<string | Blob | undefined> {
    return rec.encrypted ? CryptoSession.decrypt(rec.encrypted) : rec.plain ?? rec.blob;
}

/** What a baseline is besides its data (the share's protection, the change file's number, …), for its new record. */
function detailsOf(rec: StoredBaseline): StoredBaseline {
    return {
        exportId: rec.exportId, treeId: rec.treeId, savedAt: rec.savedAt,
        ...(rec.privacy ? { privacy: rec.privacy } : {}), ...(rec.seq ? { seq: rec.seq } : {}), ...(rec.kind ? { kind: rec.kind } : {}), ...(rec.person ? { person: rec.person } : {}),
        ...(rec.lost ? { lost: true as const } : {}),
    };
}

/** A packed record in the other encryption mode: its text and its images stored again. */
async function repack(rec: StoredBaseline & { packed: PackedText }, encrypted: boolean): Promise<StoredBaseline> {
    const text = await unpackText(rec.packed);
    const next = detailsOf(rec);
    const own = Object.keys(rec.media ?? {});
    if (!own.length) return { ...next, packed: await packText(text, encrypted) };
    notePoolSizes(rec.media);
    const { ids, media } = await poolImages(new Set(), new Set(own), encrypted, 'baseline');
    const names = new Map<string, string>();
    for (const id of own) {
        const to = ids.get(POOL_REF + id) ?? (media[id] !== undefined ? id : undefined);
        // An image gone (or not readable now): the record cannot be read as it was, and says so.
        if (to === undefined) next.lost = true;
        else if (to !== id) names.set(id, to);
    }
    return { ...next, packed: await packText(renameImages(text, names), encrypted), media };
}

/**
 * Re-write every baseline in the CURRENT encryption mode (called when
 * encryption is switched on/off, with the session unlocked). Returns the
 * number of baselines that could not be converted (left untouched).
 */
export function reencodeAllBaselines(): Promise<number> {
    return withPoolLock(async () => {
        const encryptionOn = SettingsManager.isEncryptionEnabled();
        const other = encryptionOn ? 'p:' : 'e:';
        let failed = 0;
        let moved = false;
        // One record in memory at a time.
        for (const key of (await StorageManager.keys('shareBaselines')).filter(isRecordKey)) {
            const b = await StorageManager.get<StoredBaseline>('shareBaselines', key);
            if (!b?.exportId) continue;
            const wrongImages = Object.keys(b.media ?? {}).some(id => id.startsWith(other));
            if (recordEncrypted(b) === encryptionOn && !wrongImages) continue;
            try {
                if (!CryptoSession.isUnlocked()) { failed++; continue; }
                let next: StoredBaseline;
                if (isPackedText(b.packed)) {
                    next = await repack({ ...b, packed: b.packed }, encryptionOn);
                } else {
                    const json = await oldJson(b);
                    if (json === undefined) continue;
                    next = detailsOf(b);
                    if ((typeof json === 'string' ? json.length : json.size) >= PACK_MIN) Object.assign(next, await pack(json, encryptionOn));
                    else {
                        const text = typeof json === 'string' ? json : await json.text();
                        if (encryptionOn) next.encrypted = await CryptoSession.encrypt(text);
                        else next.plain = text;
                    }
                }
                await put(next);
                moved ||= wrongImages;
            } catch (err) {
                console.error('Baseline re-encoding failed', b.exportId, err);
                failed++;
            }
        }
        // The images of the old kind go at once (no plaintext copy left after encryption is switched on).
        if (moved) await collectPoolGarbageLocked(Date.now(), { dropKind: other });
        return failed;
    });
}

/**
 * The baselines an older version kept whole packed, one after another (in the
 * background after the start, again after an unlock). Each new record is
 * written beside the old one, read back and compared with it to the byte,
 * and only then takes its place in one transaction: an interruption or a full
 * storage leaves the old record as it was. Returns how many were converted.
 */
export async function convertOldBaselines(): Promise<number> {
    let done = 0;
    // What an interrupted conversion left beside a record.
    await withPoolLock(async () => {
        for (const key of await StorageManager.keys('shareBaselines')) {
            if (key.startsWith(NEW_PREFIX)) await StorageManager.delete('shareBaselines', key);
        }
    });
    for (const meta of await allMetas()) {
        if (!meta.old) continue;
        const temp = NEW_PREFIX + meta.of;
        try {
            const converted = await withPoolLock(async () => {
                const encrypted = SettingsManager.isEncryptionEnabled();
                if (encrypted && !CryptoSession.isUnlocked()) return false;
                const rec = await StorageManager.get<StoredBaseline>('shareBaselines', meta.of);
                // Another mode than now: a switch of the encryption is on its way and takes it along.
                if (!rec?.exportId || rec.packed || recordEncrypted(rec) !== encrypted) return false;
                const original = await oldJson(rec);
                if (original === undefined) return false;
                const form = await pack(original, encrypted);
                await StorageManager.set('shareBaselines', temp, { form });
                const back = (await StorageManager.get<{ form: typeof form }>('shareBaselines', temp))?.form;
                const same = isPackedText(back?.packed)
                    && await sameJson(await unpackText(back.packed), new Set(Object.keys(back.media ?? {})), original);
                if (!same) {
                    console.warn('A baseline stays as it was: its packed form differs', meta.of);
                    await StorageManager.delete('shareBaselines', temp);
                    return false;
                }
                await put({ ...detailsOf(rec), ...back }, temp);
                return true;
            });
            if (converted) done++;
        } catch (err) {
            // Most likely the storage is full: the old records stay, the next start tries again.
            console.warn('Converting a baseline failed', meta.of, err);
            await StorageManager.delete('shareBaselines', temp).catch(() => {});
            break;
        }
    }
    return done;
}

/** An encrypted record's data to try a password on (encryption-migrate.ts), null when none is encrypted. */
export async function anyEncryptedBaseline(): Promise<EncryptedData | null> {
    for (const key of (await StorageManager.keys('shareBaselines')).filter(isRecordKey)) {
        const rec = await StorageManager.get<StoredBaseline>('shareBaselines', key);
        if (isEncrypted(rec?.encrypted)) return rec.encrypted;
        const sealed = sealedAsEncrypted(rec?.packed);
        if (sealed) return sealed;
    }
    return null;
}

/**
 * A side record of the app kept like a baseline (spec 020: the research's
 * events of the time, the hidings waiting for its bridge): encrypted with the
 * session when encryption is on, re-encoded with the baselines, its own key
 * as its retention group. False: not kept (encryption on, session locked).
 */
export async function saveSideRecord(key: string, value: unknown, now: number): Promise<boolean> {
    return saveBaseline(key, key, value as StromData, now);
}

/** A side record (any JSON), or null (none, or encryption locked). */
export async function loadSideRecord(key: string): Promise<unknown> {
    return loadBaseline(key);
}

/** Forget a side record. */
export async function deleteSideRecord(key: string): Promise<void> {
    await remove(key);
}

// The pool keeps every image a baseline names.
registerPoolReferences('baselines', async () => (await allMetas()).flatMap(m => Object.keys(m.media ?? {})));
