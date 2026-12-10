/**
 * Share baselines: a local copy of the exact tree data that was shared (keyed by
 * exportId), so a change packet can be diffed/reconstructed against it. Both
 * sides keep one — the sender when exporting with tracking, the recipient when
 * saving the received file. Stored in IndexedDB (outside StromData), encrypted
 * with the session when encryption is on (like snapshots). Retention: 5 newest
 * per tree.
 */

import { PersonId, StromData } from './types.js';
import type { PrivacyMode } from './privacy.js';
import { StorageManager } from './storage.js';
import { SettingsManager } from './settings.js';
import { CryptoSession, EncryptedData } from './crypto.js';

export const MAX_BASELINES_PER_TREE = 5;

interface StoredBaseline {
    exportId: string;
    treeId: string;
    savedAt: number;
    encrypted?: EncryptedData;
    plain?: string;
    /**
     * The JSON as a Blob (1127): a baseline too large to be held as one text
     * (a tree whose images weigh gigabytes, written with its images read from
     * the pool), stored by the browser outside the page's memory. Only
     * without encryption (the text must be held whole to be encrypted).
     */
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

/** A baseline over this many bytes is stored as a Blob (StoredBaseline.blob), not as text. */
export const BASELINE_TEXT_MAX = 64 * 1024 * 1024;

/**
 * Save the shared data as a baseline. When encryption is enabled but the session
 * is locked, nothing is stored (and "send only changes" won't be offered).
 * Returns true when a baseline was written.
 */
export async function saveBaseline(treeId: string, exportId: string, data: StromData, now: number, privacy?: PrivacyMode, seq?: number): Promise<boolean> {
    return saveBaselineJson(treeId, exportId, JSON.stringify(data), now, privacy, seq);
}

/**
 * saveBaseline of data already written as JSON (`JSON.stringify(data)`; an
 * export writes it with its images read from the pool, as a Blob). A Blob
 * over BASELINE_TEXT_MAX is stored as it is; with encryption on it is not
 * kept ("send only changes" is not offered for that export).
 */
export async function saveBaselineJson(treeId: string, exportId: string, json: string | Blob, now: number, privacy?: PrivacyMode, seq?: number): Promise<boolean> {
    const rec: StoredBaseline = { exportId, treeId, savedAt: now, ...(privacy ? { privacy } : {}), ...(seq ? { seq } : {}) };
    const large = typeof json !== 'string' && json.size > BASELINE_TEXT_MAX;
    if (SettingsManager.isEncryptionEnabled()) {
        if (!CryptoSession.isUnlocked() || large) return false;
        rec.encrypted = await CryptoSession.encrypt(typeof json === 'string' ? json : await json.text());
    } else if (typeof json !== 'string' && large) {
        rec.blob = json;
    } else {
        rec.plain = typeof json === 'string' ? json : await json.text();
    }
    await StorageManager.set('shareBaselines', exportId, rec);
    await enforceRetention(treeId);
    return true;
}

/** Load a baseline's tree data, or null (missing, or locked encryption). */
export async function loadBaseline(exportId: string): Promise<StromData | null> {
    const rec = await StorageManager.get<StoredBaseline>('shareBaselines', exportId);
    if (!rec) return null;
    if (rec.encrypted) {
        if (!CryptoSession.isUnlocked()) return null;
        return JSON.parse(await CryptoSession.decrypt(rec.encrypted)) as StromData;
    }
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
    const rec = await StorageManager.get<StoredBaseline>('shareBaselines', exportId);
    return rec?.treeId ?? null;
}

/** The protection of the living a baseline's share was written with (spec 151 §3); null: not known (an older share, or none). */
export async function getBaselinePrivacy(exportId: string): Promise<PrivacyMode | null> {
    const rec = await StorageManager.get<StoredBaseline>('shareBaselines', exportId);
    return rec?.privacy ?? null;
}

/** When a baseline's share was written (ms since the epoch), null when there is none. */
export async function getBaselineSavedAt(exportId: string): Promise<number | null> {
    const rec = await StorageManager.get<StoredBaseline>('shareBaselines', exportId);
    return typeof rec?.savedAt === 'number' ? rec.savedAt : null;
}

/** The number of the owner's change file a baseline is the state after (StoredBaseline.seq); 0: the share itself or none. */
export async function getBaselineSeq(exportId: string): Promise<number> {
    const rec = await StorageManager.get<StoredBaseline>('shareBaselines', exportId);
    return typeof rec?.seq === 'number' ? rec.seq : 0;
}

/** Whether a usable baseline exists for an exportId (decryptable if encrypted). */
export async function hasBaseline(exportId: string): Promise<boolean> {
    const rec = await StorageManager.get<StoredBaseline>('shareBaselines', exportId);
    if (!rec) return false;
    if (rec.encrypted) return CryptoSession.isUnlocked();
    return rec.plain !== undefined || rec.blob !== undefined;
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
}

/** The baselines of a tree in one read (spec 179 K3.1: the share dialog's choices), newest first. */
export async function listBaselines(treeId: string): Promise<BaselineInfo[]> {
    return (await allForTree(treeId))
        .sort((a, b) => b.savedAt - a.savedAt)
        .map(b => ({
            exportId: b.exportId, savedAt: b.savedAt, privacy: b.privacy ?? null,
            seq: typeof b.seq === 'number' ? b.seq : parseShareBaselineKey(b.exportId).seq,
            usable: b.encrypted ? CryptoSession.isUnlocked() : b.plain !== undefined || b.blob !== undefined,
        }));
}

/**
 * Delete a share's baselines (spec 179 K3.1, Delete record): the share's own
 * and every one after its change files (`${exportId}#n`).
 */
export async function deleteBaseline(exportId: string): Promise<void> {
    for (const b of await StorageManager.getAll<StoredBaseline>('shareBaselines')) {
        if (b?.exportId && parseShareBaselineKey(b.exportId).exportId === exportId) {
            await StorageManager.delete('shareBaselines', b.exportId);
        }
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
        const k = parseShareBaselineKey(b.exportId);
        if (k.exportId === exportId && k.seq < seq - 1) await StorageManager.delete('shareBaselines', b.exportId);
    }
}

async function allForTree(treeId: string): Promise<StoredBaseline[]> {
    const all = await StorageManager.getAll<StoredBaseline>('shareBaselines');
    return all.filter(b => b?.treeId === treeId);
}

async function enforceRetention(treeId: string): Promise<void> {
    const list = (await allForTree(treeId)).sort((a, b) => b.savedAt - a.savedAt);
    for (const b of list.slice(MAX_BASELINES_PER_TREE)) {
        await StorageManager.delete('shareBaselines', b.exportId);
    }
}

/** Remove every baseline belonging to a deleted tree (cascade cleanup). */
export async function deleteBaselinesForTree(treeId: string): Promise<void> {
    for (const b of await allForTree(treeId)) {
        await StorageManager.delete('shareBaselines', b.exportId);
    }
}

/**
 * Re-write every baseline in the CURRENT encryption mode (called when
 * encryption is switched on/off, with the session unlocked). Returns the
 * number of baselines that could not be converted (left untouched).
 */
export async function reencodeAllBaselines(): Promise<number> {
    const encryptionOn = SettingsManager.isEncryptionEnabled();
    let failed = 0;
    for (const b of await StorageManager.getAll<StoredBaseline>('shareBaselines')) {
        if (!b?.exportId) continue;
        if (!!b.encrypted === encryptionOn) continue;
        try {
            let json: string | undefined;
            if (b.encrypted) {
                if (!CryptoSession.isUnlocked()) { failed++; continue; }
                json = await CryptoSession.decrypt(b.encrypted);
            } else if (b.blob && b.blob.size > BASELINE_TEXT_MAX) {
                // Too large to be encrypted as one text: not kept in plain text with encryption on.
                await StorageManager.delete('shareBaselines', b.exportId);
                continue;
            } else {
                json = b.plain ?? (b.blob ? await b.blob.text() : undefined);
            }
            if (json === undefined) continue;
            // What the baseline is besides its text stays (the share's protection, the change file's number).
            const next: StoredBaseline = {
                exportId: b.exportId, treeId: b.treeId, savedAt: b.savedAt,
                ...(b.privacy ? { privacy: b.privacy } : {}), ...(b.seq ? { seq: b.seq } : {}),
            };
            if (encryptionOn) {
                if (!CryptoSession.isUnlocked()) { failed++; continue; }
                next.encrypted = await CryptoSession.encrypt(json);
            } else {
                next.plain = json;
            }
            await StorageManager.set('shareBaselines', b.exportId, next);
        } catch (err) {
            console.error('Baseline re-encoding failed', b.exportId, err);
            failed++;
        }
    }
    return failed;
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
    await StorageManager.delete('shareBaselines', key);
}
