/**
 * The words of names in a text: how they are compared (without diacritics and
 * case), the forms they take in Czech, Polish, German and English, and the
 * words of a text. Shared by everything that finds a living person's name in
 * a text (gift-research-trace.ts, living-names.ts, living-pairs.ts,
 * living-texts.ts).
 */

/**
 * A word as names compare it: without diacritics and case ("Mrkvošilová" and
 * "Mrkvosilova" alike), the letters with no decomposition spelled plainly.
 */
export function foldWord(w: string): string {
    let f = foldedWords.get(w);
    if (f === undefined) {
        f = w.normalize('NFD').replace(/\p{M}+/gu, '').toLocaleLowerCase()
            .replace(/[øœæłđßþ]/g, c => ({ ø: 'o', œ: 'oe', æ: 'ae', ł: 'l', đ: 'd', ß: 'ss', þ: 'th' }[c] ?? c));
        if (foldedWords.size >= FOLDED_MAX) foldedWords.clear();
        foldedWords.set(w, f);
    }
    return f;
}

/** The words folded so far: the texts of a large tree repeat the same ones, and folding was most of the time. */
const foldedWords = new Map<string, string>();
const FOLDED_MAX = 100_000;

/**
 * The endings a name takes in a text, after its stem (folded): Czech cases
 * and possessives ("Mrkvošilovi", "Walshová", "Danielův", "Žofiin"), Polish
 * and German cases, the English and German genitive "s". Approximate, by design.
 */
const NAME_ENDINGS = [
    'a', 'e', 'i', 'o', 'u', 'y', 'em', 'ou', 'ho', 'eho', 'emu', 'mu', 'iho', 'imu', 'ym', 'ymi', 'ych', 'im', 'imi', 'ich', 'ech', 'ami', 'ach',
    'ovi', 'ove', 'ova', 'ovu', 'ovo', 'ovou', 'ovy', 'ovych', 'ovym', 'ovymi', 'ovic', 'uv',
    'in', 'ina', 'ino', 'ine', 'iny', 'inu', 'inou', 'inych', 'inym',
    'iego', 'iemu', 'iej', 'ego', 'ej', 'owi', 'owa', 'owej', 'owie', 'ow', 'ie', 's', 'es',
];
const SHORT_STEM_ENDINGS = NAME_ENDINGS.filter(e => e.length >= 2 && e !== 'es');

/**
 * The folded forms a word of a name takes in a text (spec 163 U1): the word
 * itself, and its stem (the final vowel or the feminine "-ová" off, a
 * fleeting "e" off: Karel → Karl-a) with the endings of NAME_ENDINGS. A stem of
 * two letters takes only the longer endings ("Evou", not "Eve").
 */
export function nameForms(word: string): Set<string> {
    const n = foldWord(word);
    const forms = new Set<string>([n]);
    let stem = n;
    if (n.length >= 6 && n.endsWith('ova')) stem = n.slice(0, -3);
    else if (/[aeiouy]$/.test(n) && n.length >= 3) stem = n.slice(0, -1);
    const stems: string[] = [stem];
    if (/[^aeiouy]e[lkcrn]$/.test(n) && n.length >= 4) stems.push(n.slice(0, -2) + n.slice(-1));
    for (const st of stems) {
        const endings = st.length >= 3 ? NAME_ENDINGS : st.length === 2 ? SHORT_STEM_ENDINGS : [];
        for (const e of endings) forms.add(st + e);
    }
    // A Czech "-a" softening its consonant before "-e" and in the possessive (folded, so č, ž, š read c, z, s):
    // Jitka → Jitce, Jitčin; Olga → Olze, Olžin.
    if (n.endsWith('a') && stem.length >= 3) {
        const soft = /ch$/.test(stem) ? stem.slice(0, -2) + 's' : /k$/.test(stem) ? stem.slice(0, -1) + 'c' : /[gh]$/.test(stem) ? stem.slice(0, -1) + 'z' : null;
        if (soft) for (const e of SOFTENED_ENDINGS) forms.add(soft + e);
    }
    return forms;
}

/** The endings after a softened consonant (`nameForms`): the dative and locative "-e" and the possessive "-in". */
const SOFTENED_ENDINGS = ['e', 'in', 'ina', 'ino', 'ine', 'iny', 'inu', 'inou', 'inych', 'inym'];

/** The words of names (split at spaces, commas and hyphens), at least two letters. */
export function wordsOf(...names: (string | undefined)[]): string[] {
    return names.flatMap(n => (n ?? '').split(/[\s,\-‐]+/)).map(w => w.trim()).filter(w => w.length > 1);
}

/** A word of a text; how names compare it (`key`) and its capital (`cap`) are worked out when asked: few words of a text are. */
export class NameToken {
    readonly end: number;
    private folded: string | undefined;
    private capital: boolean | undefined;

    constructor(readonly start: number, readonly raw: string) { this.end = start + raw.length; }

    get key(): string { return this.folded ??= foldWord(this.raw); }
    get cap(): boolean { return this.capital ??= capitalized(this.raw); }
}

/** What a character is, found out once: 1 a capital, 2 not. */
const capitals = new Uint8Array(0x10000);

/** A word starting with a capital (the name as a name, not "will", "mlynář"). */
export function capitalized(raw: string): boolean {
    const code = raw.charCodeAt(0);
    const known = capitals[code];
    if (known) return known === 1;
    const c = raw.charAt(0);
    const is = c !== c.toLocaleLowerCase() && c === c.toLocaleUpperCase();
    if (c) capitals[code] = is ? 1 : 2;
    return is;
}

/** What may stand between the words of one name: a space, a comma ("Lunde, Halvar"), a hyphen. */
export const NAME_GAP = /^(?:\s+|\s*,\s*|[-‐])$/;

/** A word of a text. */
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

/** The words of a text as `scrubNames` reads them. */
export function nameTokens(text: string): NameToken[] {
    const tokens: NameToken[] = [];
    for (const m of text.matchAll(WORD)) {
        tokens.push(new NameToken(m.index!, m[0]));
    }
    return tokens;
}

/** What a character is in a word: none of it, one whose word has to be read whole, else the code of its folded letter. */
const NO_LETTER = 1, READ_WHOLE = 2;
const letters = new Uint16Array(0x10000);
function letterOf(code: number): number {
    const c = String.fromCharCode(code);
    let is: number;
    // Half of a character, and the Greek sigma, whose small form depends on where it stands.
    if ((code >= 0xD800 && code <= 0xDFFF) || code === 0x3A3) is = READ_WHOLE;
    else if (!/[\p{L}\p{M}\p{N}]/u.test(c)) is = NO_LETTER;
    else {
        const f = foldWord(c);
        is = f.length === 1 ? f.charCodeAt(0) : READ_WHOLE;
    }
    return letters[code] = is;
}

/** So many first letters of a word tell most words of a text from the signs. */
const BEGINNING = 4;
const BEGINNINGS = 1 << 16;
const addLetter = (hash: number, letter: number): number => (hash * 37 + letter) & (BEGINNINGS - 1);

/** The words that may matter, see `wordSigns`. */
export interface WordSigns { of: (raw: string) => boolean; in: (text: string) => boolean }

/**
 * The words that may matter (`isSign`, of the folded word; `isRaw`, as written), each judged once: `in` says whether a
 * text has any, as most texts of a tree name nobody protected and are not read any further. `words`: all of them, folded
 * (asked at the first text), so a word beginning as none of them is passed over by its first letters, without being looked up:
 * every text of an output goes through here.
 */
export function wordSigns(words: () => Iterable<string>, isSign: (key: string) => boolean, isRaw?: (raw: string) => boolean): WordSigns {
    const judged = new Map<string, boolean>();
    const judge = (raw: string): boolean => {
        let is = judged.get(raw);
        if (is === undefined) judged.set(raw, is = isSign(foldWord(raw)) || !!isRaw?.(raw));
        return is;
    };
    let begin: Uint8Array | null = null;
    const beginnings = (): Uint8Array => {
        if (begin) return begin;
        begin = new Uint8Array(BEGINNINGS);
        for (const key of words()) {
            let hash = 0;
            for (let k = 0; k < key.length && k < BEGINNING; k++) hash = addLetter(hash, key.charCodeAt(k));
            begin[hash] = 1;
        }
        return begin;
    };
    const isIn = (text: string): boolean => {
        const known = beginnings();
        for (let i = 0; i < text.length; i++) {
            const start = i;
            let hash = 0;
            for (; i < text.length; i++) {
                const code = text.charCodeAt(i);
                const letter = letters[code] || letterOf(code);
                if (letter === NO_LETTER) break;
                if (letter === READ_WHOLE) return (text.match(WORD) ?? []).some(judge);
                if (i - start < BEGINNING) hash = addLetter(hash, letter);
            }
            if (i > start && known[hash] && judge(text.slice(start, i))) return true;
        }
        return false;
    };
    return { of: isIn, in: isIn };
}

/** Whether the words of a name stand at `i`, each with a capital and nothing but a NAME_GAP between them. */
export function wordsAt(words: readonly ReadonlySet<string>[], tokens: readonly NameToken[], i: number, text: string): boolean {
    if (i + words.length > tokens.length) return false;
    for (let k = 0; k < words.length; k++) {
        const tk = tokens[i + k];
        if (!tk.cap || !words[k].has(tk.key) || (k > 0 && !NAME_GAP.test(text.slice(tokens[i + k - 1].end, tk.start)))) return false;
    }
    return true;
}
