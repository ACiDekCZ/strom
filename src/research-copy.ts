/**
 * The tree as the research last had it (A2), kept in this browser to tell
 * what the user changed since, person by person. Stored like a share
 * baseline (IndexedDB `shareBaselines`, encrypted with the session when
 * encryption is on, re-encoded with the others) under its own key, without
 * images (research-changes.ts baseCopy).
 */

import { moveLegacyAttachments } from './media.js';
import { StromData } from './types.js';
import { normalizeSingleParents } from './single-parent.js';
import { saveBaseline, saveBaselineJson, loadBaseline, deleteBaselinesForTree } from './share-baselines.js';
import { baseCopy, markOlderCopy } from './research-changes.js';
import { unknownSexFromTie } from './research-link.js';
import { joinQualityOnlySources } from './citation-quality.js';
import { cleanEventShares } from './shared-events.js';
import { convertLegacyCensusEvents } from './events.js';
import { stringifyPooledSteps } from './media-pool.js';
import { paintPause, runInParts } from './ui/in-parts.js';
import { RESEARCH_COPY_FP_KEY, RESEARCH_PREV_COPY_FP_KEY } from './storage-keys.js';

/** No image of a copy goes to the pool (baseCopy keeps their lengths). */
const NO_IMAGES = new Map<string, string>();

const key = (treeId: string): string => `research-base:${treeId}`;
/** The copy before the last written send replaced it (a send taken back puts the research there again). */
const prevKey = (treeId: string): string => `research-base-prev:${treeId}`;

/**
 * The fingerprint a copy stands for, kept with it: the one in localStorage is
 * written at once, the copy a moment later — another window (or a page left
 * meanwhile) could pair the new fingerprint with the old copy (N60-3).
 */
type KeptCopy = StromData & { copyFp?: string };

/** The copy, unless it was kept for another fingerprint than `fp` (one kept before 3.9.0-beta.61 says none; no `fp`: any). */
function standsFor(base: KeptCopy | null, fp?: string): StromData | null {
    if (!base) return null;
    if (fp !== undefined && base.copyFp !== undefined && base.copyFp !== fp) return null;
    delete base.copyFp;
    return base;
}

/** Per tree: the number of its last save asked for, and the save under way. */
const lastSave = new Map<string, number>();
const saving = new Map<string, Promise<unknown>>();

/**
 * Keep `data` as the research's version of the tree (after a load, a written send, a hand-over), for fingerprint
 * `fp`. `copied`: it is such a copy already (baseCopy), not made again. `rest`: the tree is just being put in place
 * in parts (a phone), its text is written after that. The last one asked for is the one kept, however long an
 * earlier one takes: a load's never lands over that of the send written right after it. Resolves whether this
 * copy is the one stored now.
 */
export function saveResearchCopy(treeId: string, data: StromData, fp: string, copied = false, rest = false): Promise<boolean> {
    const n = (lastSave.get(treeId) ?? 0) + 1;
    lastSave.set(treeId, n);
    const before = saving.get(treeId);
    const run = (async (): Promise<boolean> => {
        try {
            const copy: KeptCopy = { ...(copied ? data : baseCopy(data)), copyFp: fp };
            if (rest) await paintPause();
            if (before) await before;
            if (lastSave.get(treeId) !== n) return false;
            return await saveBaselineJson(key(treeId), key(treeId), await runInParts(stringifyPooledSteps(copy, NO_IMAGES)), Date.now())
                && lastSave.get(treeId) === n;
        } catch (err) {
            console.warn('Keeping the research version failed', err);
            return false;
        }
    })();
    saving.set(treeId, run);
    void run.then(() => { if (saving.get(treeId) === run) saving.delete(treeId); });
    return run;
}

/** The research's version of the tree as last kept (for fingerprint `fp` when given), or null (none, another one, or locked). */
export async function loadResearchCopy(treeId: string, fp?: string): Promise<StromData | null> {
    try {
        const base = standsFor(await loadBaseline(key(treeId)) as KeptCopy | null, fp);
        // Kept before a child with one known parent got its "?" family: the same conversion as the tree
        // had on load (same ids), so the changes per person do not show those families as weddings.
        // Likewise the sources made only for another QUAY (data v19), joined as in the tree,
        // and the shares of events cleaned as in the tree (data v20).
        if (base) { normalizeSingleParents(markOlderCopy(base)); joinQualityOnlySources(base); cleanEventShares(base); moveLegacyAttachments(base); }
        return base;
    } catch {
        return null;
    }
}

/** Keep the copy a written send replaces: the research's version again when that send is taken back. Resolves whether it is stored. */
export async function saveResearchPrevCopy(treeId: string, data: StromData, fp: string): Promise<boolean> {
    try {
        return await saveBaseline(prevKey(treeId), prevKey(treeId), { ...baseCopy(data), copyFp: fp } as KeptCopy, Date.now());
    } catch (err) {
        console.warn('Keeping the previous research version failed', err);
        return false;
    }
}

/** The copy before the last written send, or null. */
export async function loadResearchPrevCopy(treeId: string, fp: string): Promise<StromData | null> {
    try {
        const base = standsFor(await loadBaseline(prevKey(treeId)) as KeptCopy | null, fp);
        if (base) { normalizeSingleParents(markOlderCopy(base)); joinQualityOnlySources(base); cleanEventShares(base); moveLegacyAttachments(base); }
        return base;
    } catch {
        return null;
    }
}

/**
 * Data version 12 for the kept copies (N30): the research's unknown sex that
 * a tie of an older app named (`sexU`) becomes 'unknown' in them as in the
 * tree (unknownSexFromTie), so the changes per person do not show the guessed
 * sexes as the user's. Each copy keeps the fingerprint it stands for.
 */
export async function unknownSexInResearchCopies(treeId: string, sexU: unknown): Promise<void> {
    for (const k of [key(treeId), prevKey(treeId)]) {
        try {
            const kept = await loadBaseline(k) as KeptCopy | null;
            const next = kept ? unknownSexFromTie(kept, sexU) as KeptCopy | null : null;
            if (next) await saveBaseline(k, k, next, Date.now());
        } catch (err) {
            console.warn('Converting the kept research version failed', err);
        }
    }
}

/**
 * Data version 19 for the kept copies (spec 077 K1.5): the sources made only
 * for another QUAY join their entry in them as in the tree (the same ids), so
 * the changes per person do not show the joined citations as the user's; and
 * data version 20: an older import's custom "Census" is a census there too. A
 * copy kept for a fingerprint the tree's followed (`moved`: before → after)
 * stands for the new one after it, here and in the fingerprint this browser
 * keeps for it (localStorage, read to find the copy); any other keeps its own.
 */
export async function rebaseResearchCopies(treeId: string, moved: ReadonlyMap<string, string>): Promise<void> {
    for (const [k, fpKey] of [[key(treeId), RESEARCH_COPY_FP_KEY], [prevKey(treeId), RESEARCH_PREV_COPY_FP_KEY]] as const) {
        try {
            const kept = await loadBaseline(k) as KeptCopy | null;
            if (kept) {
                // Data version 20: the older imports' censuses as in the tree (once, here: a copy
                // the research gives later may hold a custom event named so the tree has too).
                const joined = joinQualityOnlySources(kept) + convertLegacyCensusEvents(kept) > 0;
                const to = kept.copyFp !== undefined ? moved.get(kept.copyFp) : undefined;
                if (to !== undefined) kept.copyFp = to;
                if (joined || to !== undefined) await saveBaseline(k, k, kept, Date.now());
            }
        } catch (err) {
            console.warn('Converting the kept research version failed', err);
        }
        try {
            const fp = localStorage.getItem(fpKey + treeId);
            const to = fp !== null ? moved.get(fp) : undefined;
            if (to !== undefined) localStorage.setItem(fpKey + treeId, to);
        } catch { /* no storage here */ }
    }
}

/** Forget it (the tree deleted or unlinked). */
export async function deleteResearchCopy(treeId: string): Promise<void> {
    try { await deleteBaselinesForTree(key(treeId)); } catch { /* nothing kept */ }
    try { await deleteBaselinesForTree(prevKey(treeId)); } catch { /* nothing kept */ }
}
