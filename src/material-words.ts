/** How the search of materials compares texts (the Materials window, the rules of lists of materials). */

/** Fold for comparing: lowercase, without diacritics. */
export function foldText(s: string): string {
    return s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
}

/** The search's words, folded (no diacritics, lowercase). */
export function queryWords(query: string): string[] {
    return foldText(query).split(/\s+/).filter(Boolean);
}
