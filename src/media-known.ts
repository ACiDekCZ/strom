/**
 * What the research has of many files at once: the bridge's `media/known`
 * (Strom Research 1.36). A module of its own with no imports: the tree's
 * GEDCOM asks here (research-media-ref.ts) and must not bring in the batches
 * and the materials (batch.ts) with it.
 */

/** The bridge says what it has of many files at once (`POST <token>/media/known {shas}`). */
export const MEDIA_KNOWN_FEATURE = 'media.known';
/** At most this many hashes in one `POST /media/known` (the bridge refuses more with 413). */
export const MEDIA_KNOWN_MAX = 5000;

/** What the research has of one file: the file (`has`), it waits in the bridge's queue (`queued`), or nothing (`none`). */
export type MediaKnownState = 'has' | 'queued' | 'none';

/**
 * The answer of `POST /media/known` (untrusted): each asked hash with what
 * the research has of it. A hash it did not answer is left out (asked again
 * one by one); null for an answer that is not one. `ids` gets the record
 * (I…) of each hash the research has (a file from a house is attached to it).
 */
export function parseMediaKnown(value: unknown, asked: readonly string[], ids?: Map<string, string>): Map<string, MediaKnownState> | null {
    const r = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
    const known = r?.known && typeof r.known === 'object' && !Array.isArray(r.known) ? r.known as Record<string, unknown> : null;
    if (!known) return null;
    const out = new Map<string, MediaKnownState>();
    for (const sha of asked) {
        if (!Object.prototype.hasOwnProperty.call(known, sha)) continue;
        const v = known[sha];
        if (v === null) out.set(sha, 'none');
        else if (v && typeof v === 'object' && !Array.isArray(v)) {
            const rec = v as Record<string, unknown>;
            if (rec.queued === true) out.set(sha, 'queued');
            else if (typeof rec.id === 'string' && rec.id) {
                out.set(sha, 'has');
                if (ids && /^I\d{1,9}$/.test(rec.id)) ids.set(sha, rec.id);
            }
        }
    }
    return out;
}
