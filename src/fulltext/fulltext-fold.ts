/**
 * One folding for the whole search of the tree (spec 165): what is typed and
 * what is searched are compared folded — lower case, no diacritics, the
 * letters NFD does not take apart spelled out (ß → ss, ł → l, ø → o, æ → ae,
 * œ → oe, đ → d), a run of white space one space. "mlynar" finds "Mlynář",
 * "MLÝN" finds "mlýn", "Grosshof" finds "Großhof".
 *
 * `foldSearch2` (the search of the Research overview, spec 083) lives here;
 * `foldText` is the same folding with the white space collapsed, so a text
 * written over two lines still matches a phrase typed on one.
 */

import { foldSearch } from '../history-manage.js';

/** Letters NFD does not take apart, spelled the way they are typed on a plain keyboard. */
const SPELLED: Record<string, string> = {
    'ß': 'ss', 'ẞ': 'ss', 'ł': 'l', 'Ł': 'l', 'đ': 'd', 'Đ': 'd',
    'ø': 'o', 'Ø': 'o', 'æ': 'ae', 'Æ': 'ae', 'œ': 'oe', 'Œ': 'oe',
};
const SPELLED_RE = /[ßẞłŁđĐøØæÆœŒ]/g;

/** Lower case without diacritics, ß ł đ ø æ œ spelled out ("Großhof" → "grosshof", "Białe" → "biale"); trimmed. */
export function foldSearch2(s: string): string {
    return foldSearch(s.replace(SPELLED_RE, c => SPELLED[c] ?? c));
}

/** `foldSearch2` with every run of white space one space: the one folding of the search of the tree. */
export function foldText(s: string): string {
    return foldSearch2(s).replace(/\s+/g, ' ');
}

/** One character folded alone (white space stays as it is). */
function foldChar(c: string): string {
    const spelled = SPELLED[c];
    if (spelled !== undefined) return spelled;
    return c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * A text folded as `foldText` folds it, with where each folded character
 * came from: `start[i]` is the index in `s` of the character that gave the
 * folded character `i`, `end[i]` the index right after it (ß → "ss": both
 * s point at the ß). A run of white space is one space pointing at the whole
 * run. Built only for a row that is shown (the snippet), never kept in the index.
 */
export interface FoldMap {
    folded: string;
    start: number[];
    end: number[];
}

export function foldWithMap(s: string): FoldMap {
    let folded = '';
    const start: number[] = [];
    const end: number[] = [];
    let i = 0;
    // Leading white space is trimmed, as foldText trims.
    while (i < s.length && /\s/.test(s[i])) i++;
    while (i < s.length) {
        const ch = s[i];
        if (/\s/.test(ch)) {
            let j = i;
            while (j < s.length && /\s/.test(s[j])) j++;
            if (j >= s.length) break; // trailing white space: trimmed
            folded += ' ';
            start.push(i);
            end.push(j);
            i = j;
            continue;
        }
        // A surrogate pair is one character.
        const cp = s.codePointAt(i)!;
        const len = cp > 0xffff ? 2 : 1;
        const out = foldChar(s.slice(i, i + len));
        for (let k = 0; k < out.length; k++) {
            folded += out[k];
            start.push(i);
            end.push(i + len);
        }
        i += len;
    }
    return { folded, start, end };
}
