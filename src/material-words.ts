/** How the search of materials compares texts (the Materials window, the rules of lists of materials). */

/** Fold for comparing: lowercase, without diacritics. */
export function foldText(s: string): string {
    return s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
}

/** The search's words, folded (no diacritics, lowercase). */
export function queryWords(query: string): string[] {
    return foldText(query).split(/\s+/).filter(Boolean);
}

const foldedTexts = new WeakMap<object, string>();

/** Is every word (`queryWords`) in the text of a file? `file` is what the text belongs to: it is folded once, by the first search. */
export function textHasWords(file: object, text: () => string, words: readonly string[]): boolean {
    if (!words.length) return true;
    let t = foldedTexts.get(file);
    if (t === undefined) foldedTexts.set(file, t = foldText(text()));
    return words.every(w => t.includes(w));
}
