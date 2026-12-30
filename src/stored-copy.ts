/**
 * Does the copy of a tree kept in this browser differ from the file it came
 * from in anything its replacing by the file would lose (1230)? The whole
 * tree is compared, except what the app keeps for itself without an edit of
 * the user's (KEPT_BY_THE_APP), and:
 *
 * - an image is the same picture whether it stands as a data URL (the file)
 *   or as a pooled image's reference (the stored copy): told by the catalog
 *   (length, head, image token), no image is read from the storage;
 * - an absent value and an empty one (undefined, null, '', [], {}) are the same;
 * - the order of a record's keys is no difference, the order of a list is.
 *
 * What cannot be told counts as a difference: the user is rather asked once
 * more than left without a word.
 */

import type { StromData } from './types.js';
import { isImageValue, poolIdOf } from './image-ref.js';
import { imageMetaOf } from './image-meta.js';
import { sameImage, sameImageNow } from './image-equal.js';
import { ensureImageMeta } from './media-pool.js';

/**
 * Fields the app writes by itself, or as a tree is only looked at: where it
 * was last looked at, the tree check's reports, the places the map did not
 * find, the marks for the research.
 */
const KEPT_BY_THE_APP = [
    'version', 'appRecordsIn', 'lastFocusPersonId', 'lastFocusDepthUp', 'lastFocusDepthDown', 'healthReports', 'placesMissed',
    'lineNamesKnown', 'personListsDeleted', 'tableViewsDeleted',
] satisfies (keyof StromData)[];

type Rec = Record<string, unknown>;

function without(value: object, keys: readonly string[]): Rec {
    const out: Rec = { ...value };
    for (const k of keys) delete out[k];
    return out;
}

/** The tree without the app's own bookkeeping. The input is not changed. */
function comparable(data: StromData): Rec {
    const out = without(data, KEPT_BY_THE_APP);
    // The time of a person's last change is no content: a value typed over and back leaves only it.
    out.persons = Object.fromEntries(Object.entries(data.persons).map(([id, p]) => [id, without(p, ['changedAt'])]));
    // The people, houses and files of an automatic list are only its rule worked out.
    if (data.personLists) {
        out.personLists = data.personLists.map(l => l.custom?.auto ? without(l, ['dynamic', 'personIds', 'houses', 'media']) : l);
    }
    // Whether the research was told of a finding marked "not an error".
    if (data.qualityDismissed) out.qualityDismissed = data.qualityDismissed.map(m => without(m, ['sync']));
    return out;
}

function isEmpty(v: unknown): boolean {
    if (v === undefined || v === null || v === '') return true;
    if (typeof v !== 'object') return false;
    if (Array.isArray(v)) return v.length === 0;
    for (const k in v) if (!isEmpty((v as Rec)[k])) return false;
    return true;
}

/** Compared as it goes; `images` gets the pairs of images to be compared. */
function sameValue(a: unknown, b: unknown, images: Array<[string, string]>): boolean {
    if (a === b) return true;
    if (isImageValue(a) && isImageValue(b)) { images.push([a, b]); return true; }
    if (isEmpty(a) && isEmpty(b)) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
        const other = b as unknown[];
        return a.length === other.length && a.every((v, i) => sameValue(v, other[i], images));
    }
    const x = a as Rec;
    const y = b as Rec;
    for (const k of Object.keys(x)) if (!sameValue(x[k], y[k], images)) return false;
    for (const k of Object.keys(y)) if (!(k in x) && !isEmpty(y[k])) return false;
    return true;
}

/** Nothing would be lost if `file` took the place of `stored` (both in the current shape, migrateData). */
export async function sameStoredCopy(stored: StromData, file: StromData): Promise<boolean> {
    const images: Array<[string, string]> = [];
    if (!sameValue(comparable(stored), comparable(file), images)) return false;
    // A copy stored before the catalog: only an encrypted image needs its entry, a plain one is named by its data URL's hash.
    const unknown = images.flat().map(poolIdOf).filter((id): id is string => !!id && id.startsWith('e:') && !imageMetaOf(id));
    if (unknown.length > 0) await ensureImageMeta(unknown);
    for (const [a, b] of images) {
        const now = sameImageNow(a, b);
        if (now === false) return false;
        if (now === true) continue;
        // The catalog's word (length, head, token) is enough; without an entry the data URL is hashed.
        const id = poolIdOf(a) ?? poolIdOf(b);
        if (id && imageMetaOf(id)) continue;
        if (!await sameImage(a, b)) return false;
    }
    return true;
}
