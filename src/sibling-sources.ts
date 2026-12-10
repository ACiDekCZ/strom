/**
 * "Same book for the siblings" (spec 178 §7): from a person's birth source, a
 * birth source of its own for each sibling (another page of the same book),
 * the images following one after another. The pure part: who the siblings are,
 * the images, the names in the editor's note and the new source's start.
 */

import type { PersonId, Source, StromData } from './types.js';
import { siblingsOf, sortByBirth } from './lineage.js';
import { makeOtherPage } from './source-page.js';
import { hasPlaceFields } from './source-location.js';

/** A sibling in the dialog: whether the birth is cited already. */
export interface SiblingSourceRow {
    id: PersonId;
    hasBirthSource: boolean;
}

/**
 * The siblings of `personId` (both parents the same or one shared, from the
 * parents' children: no walk through all persons), by birth. Those that cannot
 * be changed (`locked`) are left out: nothing can be cited for them.
 */
export function siblingSourceRows(data: StromData, personId: PersonId, locked: (id: PersonId) => boolean = () => false): SiblingSourceRow[] {
    const ids = siblingsOf(data, personId).filter(id => !!data.persons[id] && !locked(id));
    return sortByBirth(data, ids).map(id => ({ id, hasBirthSource: (data.persons[id]?.birthSourceIds?.length ?? 0) > 0 }));
}

/** The offer under the birth's source: how many siblings have no birth source, of how many. */
export function siblingSourceOffer(rows: readonly SiblingSourceRow[]): { without: number; total: number } {
    return { without: rows.filter(r => !r.hasBirthSource).length, total: rows.length };
}

/** Image `image` + `k` when it is a plain number ("49", 2 → "51"; "048", 1 → "049"); null otherwise. */
export function imagePlus(image: string | undefined, k: number): string | null {
    const text = (image ?? '').trim();
    if (!/^\d{1,9}$/.test(text)) return null;
    return String(Number(text) + k).padStart(text.length, '0');
}

/**
 * The siblings' names in one line: one surname shared by all goes once at the
 * end ("Clara, Karl, Anna Berg"), otherwise the names whole.
 */
export function siblingNamesList(names: readonly { given: string; surname: string }[]): string {
    const surname = names[0]?.surname ?? '';
    const shared = names.length > 1 && !!surname && names.every(n => n.surname === surname && !!n.given);
    if (shared) return `${names.map(n => n.given).join(', ')} ${surname}`;
    return names.map(n => `${n.given} ${n.surname}`.trim() || '?').join(', ');
}

/**
 * A sibling's birth source from the book: another page of `book` (its archive,
 * call number, link with the image counted on, note and reliability), `folio`
 * and `image` as typed. A book with its reference only takes the page at the
 * reference's end. Without a page the note says it is to be added (`todoPage`).
 */
export function siblingSourceSeed(book: Source, opts: { title: string; folio?: string; image?: string; todoPage: string }): Partial<Source> {
    const folio = (opts.folio ?? '').trim();
    const image = (opts.image ?? '').trim();
    const fields = hasPlaceFields(book);
    const seed = makeOtherPage(book, { title: opts.title, ...(fields && folio ? { folio } : {}), ...(image ? { image } : {}) });
    if (seed.reference !== undefined) {
        // The reference ends with its page's word for the page to be typed ("…, s. ").
        if (folio) seed.reference = `${seed.reference}${folio}`;
        else seed.reference = seed.reference.trimEnd();
    } else if (!fields && folio) {
        seed.folio = folio;
    }
    if (!folio) seed.note = [seed.note ?? '', opts.todoPage].filter(Boolean).join('\n');
    if (!seed.url) delete seed.url;
    if (!seed.note) delete seed.note;
    return seed;
}
