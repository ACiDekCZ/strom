/**
 * What is typed into the search of the tree, read (spec 165 §4): words and
 * phrases. A phrase is written in quotes — "…", „…“ or “…” — and matches as
 * one piece of text; a quote left open runs to the end. A word like P12 /
 * P0012 is also a person's number in the research, H22 a hypothesis's, X5 a
 * conflict's (spec 083): they match by the number, and as plain text too.
 * Everything folded with `foldText`; no corrections of typing errors.
 */

import { foldText } from './fulltext-fold.js';

/** One part of a query: a word, a phrase, or a number of the research (a word too). */
export interface FtToken {
    /** 'w' a word, 'q' a phrase (in quotes). */
    k: 'w' | 'q';
    /** The text folded (a phrase with its inner spaces, one space each). */
    t: string;
    /** A word that is a number of the research: which record (P person, H hypothesis, X conflict) and its value. */
    num?: { kind: 'p' | 'h' | 'x'; n: number };
}

/** Opening quote → the quotes that close it. */
const QUOTES: Record<string, string> = {
    '"': '"“”',
    '„': '“"”',
    '“': '”"“',
    '”': '”"',
};

/** Words end at white space, commas and semicolons (as the search of the Research overview, spec 083). */
const SEPARATOR = /[\s,;]+/;

function pushWords(out: FtToken[], text: string): void {
    for (const raw of text.split(SEPARATOR)) {
        const t = foldText(raw);
        if (!t) continue;
        const num = /^([phx])0*(\d+)$/.exec(t);
        out.push(num ? { k: 'w', t, num: { kind: num[1] as 'p' | 'h' | 'x', n: Number(num[2]) } } : { k: 'w', t });
    }
}

/** The words and phrases of a query, in order, folded. */
export function parseQuery(q: string): FtToken[] {
    const out: FtToken[] = [];
    let i = 0;
    let plain = '';
    while (i < q.length) {
        const ch = q[i];
        const closers = QUOTES[ch];
        if (!closers) {
            plain += ch;
            i++;
            continue;
        }
        pushWords(out, plain);
        plain = '';
        let j = i + 1;
        while (j < q.length && !closers.includes(q[j])) j++;
        const t = foldText(q.slice(i + 1, j));
        if (t) out.push({ k: 'q', t });
        i = j + 1;
    }
    pushWords(out, plain);
    return out;
}

/** Shortest word that searches the types other than people (spec 165 §4). */
export const FT_MIN_WORD = 3;

/**
 * Other types than people are searched (spec 165 §4): some word has three
 * characters or more, or the query has a phrase or a number of the research.
 * People are searched from the first character.
 */
export function ftQueryReady(toks: readonly FtToken[]): boolean {
    // Letters and digits count: "čp." is two characters (a house number "čp. 9" is the houses' and the people's).
    return toks.some(t => t.k === 'q' || !!t.num || t.t.replace(/[^\p{L}\p{N}]/gu, '').length >= FT_MIN_WORD);
}
