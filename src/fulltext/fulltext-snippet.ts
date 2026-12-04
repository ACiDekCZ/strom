/**
 * The snippet of a result (spec 165 §2): a piece of the text around the
 * first match, every occurrence of a word and every whole phrase marked
 * (`<mark>`), HTML escaped. It starts at a word's beginning about a third of
 * its length before the first match, "…" where it cuts the text; white space
 * reads as one space. The match is found in the folded text and marked in
 * the original (`foldWithMap`: ß → ss changes the length). A story's text
 * or a note (the fields written in markdown, `ftProseText`) is read without
 * the marks of its markdown (`storyPlainText`: bold, italic, links, headings,
 * list marks), as the index folds it; every other field (a name, a file's
 * name, a reference number, a call number, a place) is shown as written.
 */

import { foldWithMap } from './fulltext-fold.js';
import type { FtToken } from './fulltext-query.js';
import { storyPlainText } from '../story-text.js';
import type { FtFieldKey } from './fulltext-index.js';
import type { FtHit } from './fulltext-search.js';

/** Longest snippet (characters of the text, without "…"). */
export const FT_SNIPPET_MAX = 120;

const ELLIPSIS = '…';

/** The fields of the tree written in markdown, as the story's reader and the book render them: a story's text, a note. */
const PROSE_FIELDS: ReadonlySet<FtFieldKey> = new Set<FtFieldKey>(['text', 'note']);

/**
 * A field's text as the search reads and shows it: a story's text or a note
 * without the marks of its markdown, any other field as written
 * (`_scan_.jpg`, `__init__` stay).
 */
export function ftProseText(key: FtFieldKey, text: string): string {
    return PROSE_FIELDS.has(key) ? storyPlainText(text) : text;
}

/** The snippet of a result: its field's text (`ftProseText`) around the first match. */
export function ftHitSnippet(hit: Pick<FtHit, 'fieldKey' | 'snippetSource'>, toks: readonly FtToken[], max = FT_SNIPPET_MAX): string {
    return snippet(ftProseText(hit.fieldKey, hit.snippetSource), toks, max);
}

function esc(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The ranges of the original text that match a word or a phrase, sorted and joined where they touch. */
export function matchRanges(text: string, toks: readonly FtToken[]): [number, number][] {
    if (!text || !toks.length) return [];
    const { folded, start, end } = foldWithMap(text);
    const ranges: [number, number][] = [];
    for (const tok of toks) {
        if (!tok.t) continue;
        for (let i = folded.indexOf(tok.t); i >= 0; i = folded.indexOf(tok.t, i + 1)) {
            ranges.push([start[i], end[i + tok.t.length - 1]]);
        }
    }
    ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const out: [number, number][] = [];
    for (const r of ranges) {
        const last = out[out.length - 1];
        if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
        else out.push([r[0], r[1]]);
    }
    return out;
}

/** The text between two indexes escaped, white space one space. */
function piece(text: string, from: number, to: number): string {
    return esc(text.slice(from, to).replace(/\s+/g, ' '));
}

/**
 * The snippet of `text` for the query: HTML with `<mark>`. No match: the
 * text's beginning. At most `max` characters of the text, as it is given (a
 * story or a note comes already without its markdown's marks, `ftProseText`).
 */
export function snippet(text: string, toks: readonly FtToken[], max = FT_SNIPPET_MAX): string {
    if (!text) return '';
    const ranges = matchRanges(text, toks);
    const len = text.length;
    let from = 0;
    // A text that fits whole is shown whole (a title, a short note): never cut before its match.
    if (len <= max) {
        while (from < len && /\s/.test(text[from])) from++;
    } else if (ranges.length) {
        const first = ranges[0][0];
        const firstEnd = ranges[0][1];
        // About a third of the room before the match (the match itself fits whole when it can).
        const before = Math.max(0, Math.min(Math.floor(max / 3), max - (firstEnd - first)));
        from = Math.max(0, first - before);
        if (from > 0) {
            // Begin with a whole word: after the white space before it (never past the match).
            const ws = text.slice(from, first).search(/\s/);
            if (ws >= 0) from += ws;
        }
        while (from < first && /\s/.test(text[from])) from++;
    } else {
        while (from < len && /\s/.test(text[from])) from++;
    }
    let to = Math.min(len, from + max);
    if (to < len) {
        // End with a whole word, unless it would cut the first match.
        const cut = text.slice(from, to).search(/\s\S*$/);
        const minEnd = ranges.length ? Math.min(ranges[0][1], to) : from;
        if (cut > 0 && from + cut >= minEnd) to = from + cut;
    }
    while (to > from && /\s/.test(text[to - 1])) to--;
    let out = text.slice(0, from).trim() ? ELLIPSIS : '';
    let at = from;
    for (const [a, b] of ranges) {
        if (b <= from || a >= to) continue;
        const s = Math.max(a, from);
        const e = Math.min(b, to);
        out += piece(text, at, s) + `<mark>${piece(text, s, e)}</mark>`;
        at = e;
    }
    out += piece(text, at, to);
    if (to < len && text.slice(to).trim()) out += ELLIPSIS;
    return out;
}
