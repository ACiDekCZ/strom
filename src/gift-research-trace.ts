/**
 * The research's trace in a GEDCOM of the extended cut (spec 163 K1.6): for
 * the families outside the tree the file carries, the hypotheses that would
 * join them — their text, versions and status as a NOTE another program
 * shows, and the research's own marks (`_STROM_EDGE`, `_STROM_ISLAND`, only
 * the hypotheses and joins) a research reads back. No tasks, no waiting, no
 * working notes: they stay in the research.
 *
 * Built from the data that goes into the file (already protected): a person
 * protected as living has no research and no number there, so nothing of
 * them shows here either (093 K6.5).
 */

import type { GedcomResearchTrace, GedcomTraceEdge, GedcomTracePerson } from './ged-exporter.js';
import { shownName } from './person-name.js';
import { getStringsForLang, type Language } from './strings.js';
import type { Person, PersonId, ResearchConflict, ResearchConflictValue, ResearchEdgeHypo, ResearchHypothesis, ResearchVariantLink, StromData } from './types.js';

/** A version of a hypothesis the view of the tree shows as joined (spec 135): its letter. */
export interface ShownJoin {
    hypo: string;
    variant: string;
}

function joinsOf(h: ResearchEdgeHypo): { person: string; variants?: string[] }[] {
    if (h.joins?.length) return h.joins;
    return h.join ? [{ person: h.join, ...(h.variants?.length ? { variants: h.variants } : {}) }] : [];
}

function nameOf(p: Person | undefined): string {
    return (p && shownName(p)) || '?';
}

/** One line of a text: CR/LF folded so the NOTE's own CONT lines stay the only breaks. */
function oneLine(s: string | undefined): string {
    return (s ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

/** No name to change (`livingNames` of a cut without anyone protected). */
const SAME = (text: string): string => text;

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
const FOLDED_MAX = 20_000;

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

/**
 * A name word as the file carries it, folded, with its other gender: the
 * Czech feminine "-ová" of a surname (Mrkvošil → Mrkvošilová, Hora → Horová) and
 * the adjective surname's "-á"/"-a" (Černý → Černá, Kowalski → Kowalska).
 * No case forms: a living person's name word that is only a case form of a
 * name of the file ("Rose" of Rosa) is another name.
 */
function genderForms(word: string): string[] {
    const n = foldWord(word);
    const stem = /[aeiouy]$/.test(n) && n.length >= 3 ? n.slice(0, -1) : n;
    const out = [n, stem + 'ova'];
    if (/[yi]$/.test(n) && n.length >= 3) out.push(stem + 'a');
    return out;
}

/** The words of names (split at spaces, commas and hyphens), at least two letters. */
export function wordsOf(...names: (string | undefined)[]): string[] {
    return names.flatMap(n => (n ?? '').split(/[\s,\-‐]+/)).map(w => w.trim()).filter(w => w.length > 1);
}

/** The ways a text writes a whole name: given names and surname, in either order, also with the first given name only. */
export function wholeNameOrders(p: Person): string[][] {
    const out: string[][] = [];
    const givens = [wordsOf(p.firstName), wordsOf(p.marriedFirstName)].filter(g => g.length);
    const surnames = [wordsOf(p.lastName), wordsOf(p.marriedSurname)].filter(s => s.length);
    for (const g of givens) {
        for (const s of surnames) {
            out.push([...g, ...s], [...s, ...g]);
            if (g.length > 1) out.push([g[0], ...s], [...s, g[0]]);
        }
    }
    return out;
}

/**
 * The person's other forms of the name (`nameVariants`, spec 178 K11: a
 * nickname, the name after the farm, a Latin form, another spelling), each
 * as its words: a form of several words is a whole name as written and
 * reversed ("Joanna Experimentalis", "Experimentalis Joanna").
 */
export function variantOrders(p: Person): string[][] {
    const out: string[][] = [];
    for (const v of p.nameVariants ?? []) {
        const words = wordsOf(v);
        if (words.length === 0) continue;
        out.push(words);
        if (words.length > 1) out.push([...words].reverse());
    }
    return out;
}

/** The words of a person's name and of its other forms (`nameVariants`). */
function allNameWords(p: Person): string[] {
    return wordsOf(p.firstName, p.lastName, p.marriedSurname, p.marriedFirstName, ...(p.nameVariants ?? []));
}

export interface NameToken { start: number; end: number; raw: string; key: string; cap: boolean }

/** A word starting with a capital (the name as a name, not "will", "mlynář"). */
export function capitalized(raw: string): boolean {
    const c = raw.charAt(0);
    return c !== c.toLocaleLowerCase() && c === c.toLocaleUpperCase();
}

/** What may stand between the words of one name: a space, a comma ("Lunde, Halvar"), a hyphen. */
export const NAME_GAP = /^(?:\s+|\s*,\s*|[-‐])$/;

interface NameMatcher {
    /** The person (their id); null for a name the file carries as it is. */
    who: PersonId | null;
    words: Set<string>[];
    /** The name as the file writes it; null: keep the text (a person of the file). */
    to: string | null;
}

/** The people the protection shortens or leaves out: what the file writes for each, and their numbers it does not have. */
export function hiddenPeople(data: StromData, source: StromData, omittedLabel: string, outside?: CutOutside): { refs: Map<string, NameRef>; hidden: { src: Person; to: string }[] } {
    const refs = new Map<string, NameRef>();
    const keptRefs = new Set<string>();
    for (const p of Object.values(data.persons)) if (p.refn) keptRefs.add(p.refn);
    const hidden: { src: Person; to: string }[] = [];
    for (const src of Object.values(source.persons)) {
        if (src.isPlaceholder) continue;
        const inFile = data.persons[src.id];
        const was = shownName(src);
        const now = inFile ? shownName(inFile) : omittedLabel;
        const nameHidden = !inFile || was !== now;
        if (src.refn && !keptRefs.has(src.refn)) refs.set(src.refn, { who: src.id, to: inFile ? now : '…', src });
        if (nameHidden) hidden.push({ src, to: now });
    }
    // The living of the whole tree outside the cut: not in the file, so as the people it leaves out.
    for (const src of outside?.living ?? []) {
        if (src.isPlaceholder || source.persons[src.id]) continue;
        if (src.refn && !keptRefs.has(src.refn)) refs.set(src.refn, { who: src.id, to: '…', src });
        hidden.push({ src, to: omittedLabel });
    }
    return { refs, hidden };
}

/**
 * The names of the living the protection shortens or leaves out, as the
 * trace's free texts (a hypothesis' title, note, versions) must write them
 * (093 K6.4, spec 163 U1, K1.4): a text of the research never says more of a
 * living person than the rest of the file, nor changes more of a deceased's
 * text than that.
 * - The whole name (given name and surname in either order, in any case form,
 *   with or without diacritics) as the file names the person; the omitted
 *   label when the protection leaves them out.
 * - Their number (P…) where the file has none for them: as the name, "…" for
 *   one left out ("H. L. (P0103)" reads "H. L.").
 * - Another form of their name (`nameVariants`: a nickname, the name after
 *   the farm, a Latin form) as their whole name; its words alone as below.
 * - A given name or a surname alone as "…", unless someone the file names
 *   as they are carries it too, in any of its forms (godmother Eva beside a
 *   living Eva; "the Berg farm" of the deceased Bergs beside a living Berg;
 *   Mrkvošil beside a living Mrkvošilová). A surname the file does not carry
 *   ("the Walshes") goes: the family tie tells of the living.
 * Only words starting with a capital count ("mlynář", "will" stay); a whole
 * name of someone the file names as they are stays as it is.
 * - For a cut (`outside`), the living of the whole tree outside it as people
 *   the file leaves out, the names of its deceased (whole and word alone) as they are (spec
 *   163 K1.4: a cut never says more of a living person than the whole tree's
 *   output with the same protection).
 * Approximate: endings from NAME_ENDINGS only, no stem changes beyond a final
 * vowel, "-ová", a fleeting "e" and a Czech "-ka", "-ga", "-ha", "-cha" softening
 * (Jitce, Jitčin); a name word at a sentence's start counts as a name.
 */
export function livingNames(data: StromData, source: StromData, omittedLabel: string, outside?: CutOutside): (text: string) => string {
    const { refs, hidden } = hiddenPeople(data, source, omittedLabel, outside);
    if (hidden.length === 0 && refs.size === 0) return SAME;
    let rules: NameRules | null = null;
    return text => {
        rules ??= strictRules(nameIndex(data, source, hidden, outside?.deceased ?? []));
        return scrubNames(text, rules, refs);
    };
}

/**
 * Whether a text names one of `people` by a whole name (a given name with a surname in either order, or another form
 * of several words), in any case form and without regard to diacritics, as `livingNames` reads them. Someone else of
 * the same name counts too: a text cannot tell them apart. A name word alone does not.
 */
export function wholeNameFinder(people: Iterable<Person>): (text: string) => boolean {
    let byFirst: Map<string, Set<string>[][]> | null = null;
    const index = (): Map<string, Set<string>[][]> => {
        const out = new Map<string, Set<string>[][]>();
        const cache = new Map<string, Set<string>>();
        const formsOf = (w: string): Set<string> => {
            let f = cache.get(w);
            if (!f) cache.set(w, f = nameForms(w));
            return f;
        };
        for (const p of people) {
            for (const order of [...wholeNameOrders(p), ...variantOrders(p)]) {
                if (order.length < 2) continue;
                const words = order.map(formsOf);
                for (const f of words[0]!) {
                    const list = out.get(f);
                    if (list) list.push(words); else out.set(f, [words]);
                }
            }
        }
        return out;
    };
    return text => {
        byFirst ??= index();
        if (!byFirst.size) return false;
        const tokens = [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)]
            .map(m => ({ start: m.index!, end: m.index! + m[0].length, key: foldWord(m[0]), cap: capitalized(m[0]) }));
        return tokens.some((t, i) => t.cap && (byFirst!.get(t.key) ?? []).some(words => words.every((forms, k) => {
            const w = tokens[i + k];
            return !!w && w.cap && forms.has(w.key) && (k === 0 || NAME_GAP.test(text.slice(tokens[i + k - 1]!.end, w.start)));
        })));
    };
}

/** At most so many given names (words or initials) before a surname are read as one name. */
export const GIVENS_MAX = 3;

/** One name of a person as its given words and its surname words. */
export function givenAndSurname(p: Person): { given: string[]; surname: string[] }[] {
    const out: { given: string[]; surname: string[] }[] = [];
    for (const given of [wordsOf(p.firstName), wordsOf(p.marriedFirstName)]) {
        for (const surname of [wordsOf(p.lastName), wordsOf(p.marriedSurname)]) if (given.length && surname.length) out.push({ given, surname });
    }
    for (const v of p.nameVariants ?? []) {
        const words = wordsOf(v);
        if (words.length > 1) out.push({ given: words.slice(0, -1), surname: words.slice(-1) });
    }
    return out;
}

/**
 * Whether a text names one of `people` less than by the whole name `wholeNameFinder` reads: by the initial and the
 * surname ("K. Novotná", "Novotná K."), or with a middle name or initial the tree does not have ("Kateřina Marie
 * Novotná"). Not when the name written is one of `others` (the deceased) just as well: "K. Novotná" of a deceased
 * Karla stays hers. An initial needs its full stop ("K Novotné" is a preposition).
 */
export function shortNameFinder(people: Iterable<Person>, others: Iterable<Person>): (text: string) => boolean {
    interface Named { given: Set<string>[]; initials: string[]; surname: Set<string>[] }
    interface Token { start: number; end: number; key: string; cap: boolean; initial: boolean }
    let indexes: { people: Map<string, Named[]>; others: Map<string, Named[]> } | null = null;
    const cache = new Map<string, Set<string>>();
    const formsOf = (w: string): Set<string> => {
        let f = cache.get(w);
        if (!f) cache.set(w, f = nameForms(w));
        return f;
    };
    const bySurname = (list: Iterable<Person>): Map<string, Named[]> => {
        const out = new Map<string, Named[]>();
        for (const p of list) {
            for (const { given, surname } of givenAndSurname(p)) {
                const named: Named = { given: given.map(formsOf), initials: given.map(foldWord), surname: surname.map(formsOf) };
                for (const f of named.surname[0]!) {
                    const had = out.get(f);
                    if (had) had.push(named); else out.set(f, [named]);
                }
            }
        }
        return out;
    };
    return text => {
        indexes ??= { people: bySurname(people), others: bySurname(others) };
        const { people: living, others: rest } = indexes;
        if (!living.size) return false;
        const tokens: Token[] = [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map(m => {
            const key = foldWord(m[0]);
            const end = m.index! + m[0].length;
            return { start: m.index!, end, key, cap: capitalized(m[0]), initial: text[end] === '.' && (key.length === 1 || key === 'ch') };
        });
        const gap = (i: number): string => text.slice(tokens[i]!.end, tokens[i + 1]!.start);
        const surnameAt = (n: Named, at: number): boolean => n.surname.every((forms, k) => {
            const w = tokens[at + k];
            return !!w && w.cap && forms.has(w.key) && (k === 0 || NAME_GAP.test(gap(at + k - 1)));
        });
        const givenIs = (n: Named, k: number, t: Token): boolean =>
            k < n.given.length && (t.initial ? n.initials[k]!.startsWith(t.key) : n.given[k]!.has(t.key));
        const named = (given: Token[], at: number): boolean => {
            const key = tokens[at]!.key;
            return (living.get(key) ?? []).some(n => givenIs(n, 0, given[0]!) && surnameAt(n, at))
                && !(rest.get(key) ?? []).some(n => surnameAt(n, at) && given.every((t, k) => givenIs(n, k, t)));
        };
        /** The given names written from `i` on may go on with the next word: after a space, an initial's full stop before it. */
        const goesOn = (i: number): boolean => i + 1 < tokens.length && tokens[i + 1]!.cap
            && (tokens[i]!.initial ? /^\.\s*$/ : /^\s+$/).test(gap(i));
        return tokens.some((t, i) => {
            if (!t.cap) return false;
            const given: Token[] = [];
            for (let k = i; given.length < GIVENS_MAX && k < tokens.length; k++) {
                given.push(tokens[k]!);
                if (!goesOn(k)) break;
                // One given name in full is the whole name (wholeNameFinder).
                if ((given.length > 1 || t.initial) && named(given, k + 1)) return true;
            }
            // The surname first: "Novotná K.", "Novotná, K. M." — not in a list ("Karel Novotný, K. Veselý").
            for (const n of living.get(t.key) ?? []) {
                const last = i + n.surname.length - 1;
                const first = tokens[last + 1];
                if (!first?.cap || !first.initial || !NAME_GAP.test(gap(last)) || !surnameAt(n, i)) continue;
                if (gap(last).includes(',') && i > 0 && tokens[i - 1]!.cap && /^\.?\s+$/.test(gap(i - 1))) continue;
                const after = [first];
                for (let k = last + 1; after.length < GIVENS_MAX && goesOn(k) && tokens[k + 1]!.initial; k++) after.push(tokens[k + 1]!);
                if (named(after, i)) return true;
            }
            return false;
        });
    };
}

/**
 * The people of the whole tree outside a cut (spec 163 K1.4): a cut's
 * protected output names a living person of the tree no more than the whole
 * tree's output with the same protection does, so its research texts know
 * them too. `living` as the whole tree's protection takes them, `deceased`
 * the others (their whole names stay, as in the whole tree's output).
 */
export interface CutOutside {
    living: readonly Person[];
    deceased: readonly Person[];
}

/** A number (P…) the protection hides: the person (for their name around it) and what the file writes instead. */
export interface NameRef {
    who: PersonId;
    to: string;
    src: Person;
}

interface NameIndex {
    /** The whole names by the forms of their first word, longest first. */
    byFirst: Map<string, NameMatcher[]>;
    /** A name word alone: whose (null: more people's). */
    singleOf: Map<string, PersonId | null>;
    /** The folded forms of a name word (cached). */
    formsOf: (word: string) => Set<string>;
}

/** The matchers of `livingNames` (built at its first text: most outputs have no research text at all). */
function nameIndex(data: StromData, source: StromData, hidden: readonly { src: Person; to: string }[], keptOutside: readonly Person[]): NameIndex {
    const cache = new Map<string, Set<string>>();
    const formsOf = (w: string): Set<string> => {
        let f = cache.get(w);
        if (!f) cache.set(w, f = nameForms(w));
        return f;
    };
    const matchers: NameMatcher[] = [];
    const singles: { who: PersonId; forms: Set<string> }[] = [];
    const fileWords = new Set<string>();
    const hiddenWords: { who: PersonId; word: string }[] = [];
    // The other forms of a protected person's name (a nickname, the name after the farm, a Latin form) name
    // them as the whole name does: replaced with it, unless a one-word form is a word someone of the file carries.
    const variantsOf: { who: PersonId; order: string[]; to: string }[] = [];
    for (const { src, to } of hidden) {
        for (const order of wholeNameOrders(src)) if (order.length > 1) matchers.push({ who: src.id, words: order.map(formsOf), to });
        for (const order of variantOrders(src)) variantsOf.push({ who: src.id, order, to });
        for (const w of allNameWords(src)) hiddenWords.push({ who: src.id, word: w });
    }
    // The people the file names as they are: their whole names stay, their given names are no one's secret.
    const kept = (p: Person): void => {
        for (const order of [...wholeNameOrders(p), ...variantOrders(p)]) if (order.length > 1) matchers.push({ who: null, words: order.map(formsOf), to: null });
        for (const w of allNameWords(p)) fileWords.add(w);
    };
    for (const p of Object.values(data.persons)) {
        if (p.isPlaceholder) continue;
        const src = source.persons[p.id];
        if (src && shownName(src) !== shownName(p)) continue;
        kept(p);
    }
    // The deceased of the whole tree outside the cut: their whole names stay, and their name words are no one's
    // secret, as in the whole tree's output ("the farm Lunde" of the deceased Lundes beside a living Lunde).
    for (const p of keptOutside) {
        if (p.isPlaceholder || source.persons[p.id]) continue;
        kept(p);
    }
    // A word of the name someone of the file carries too (the same word, or its other gender: Mrkvošilová beside
    // Mrkvošil) tells nothing more. Not a case form of another name ("Rose" beside Rosa, Jan beside Jana).
    const carried = new Set<string>();
    for (const w of fileWords) for (const f of genderForms(w)) carried.add(f);
    for (const v of variantsOf) {
        if (v.order.length === 1 && carried.has(foldWord(v.order[0]))) continue;
        matchers.push({ who: v.who, words: v.order.map(formsOf), to: v.to });
    }
    for (const h of hiddenWords) {
        if (carried.has(foldWord(h.word))) continue;
        singles.push({ who: h.who, forms: formsOf(h.word) });
    }
    // Longest first; at the same length a protected name before a kept one. Looked up by the form of the first word.
    matchers.sort((a, b) => b.words.length - a.words.length || (a.to === null ? 1 : 0) - (b.to === null ? 1 : 0));
    const byFirst = new Map<string, NameMatcher[]>();
    for (const m of matchers) {
        for (const f of m.words[0]) {
            const list = byFirst.get(f);
            if (list) list.push(m); else byFirst.set(f, [m]);
        }
    }
    // A word written exactly as a name the file carries stays ("Rosa" of the deceased beside a living Rose).
    const fileKeys = new Set([...fileWords].map(foldWord));
    const singleOf = new Map<string, PersonId | null>();
    for (const sg of singles) {
        for (const f of sg.forms) {
            if (fileKeys.has(f)) continue;
            singleOf.set(f, singleOf.has(f) && singleOf.get(f) !== sg.who ? null : sg.who);
        }
    }
    return { byFirst, singleOf, formsOf };
}

/** The words of a text as `scrubNames` reads them. */
export function nameTokens(text: string): NameToken[] {
    const tokens: NameToken[] = [];
    for (const m of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
        tokens.push({ start: m.index!, end: m.index! + m[0].length, raw: m[0], key: foldWord(m[0]), cap: capitalized(m[0]) });
    }
    return tokens;
}

/** A name found in a text: its last word, where it ends, whose it is and what the file writes (null: it stays). */
export interface NameHit { last: number; end: number; who: PersonId | null; to: string | null }

/** How `scrubNames` finds the names of a text: the strict way of `livingNames`, or the mild one of the tree's own texts (living-texts.ts). */
export interface NameRules {
    formsOf: (word: string) => Set<string>;
    /** The name starting at the word `i` (it starts with a capital). */
    find: (tokens: readonly NameToken[], i: number, text: string) => NameHit | null;
    /** A name word alone, written as "…": whose (null: more people's). None: words alone stay. */
    singleOf?: ReadonlyMap<string, PersonId | null>;
    /** The replacement as it is written; none: as it is. */
    write?: (to: string) => string;
    /** A replacement ending with a full stop ("J. L.") takes the sentence's own with it. */
    oneStop?: boolean;
}

/** The strict rules of `livingNames` over its index. */
function strictRules({ byFirst, singleOf, formsOf }: NameIndex): NameRules {
    return {
        formsOf, singleOf,
        find: (tokens, i, text) => {
            for (const m of byFirst.get(tokens[i].key) ?? []) {
                if (!wordsAt(m.words, tokens, i, text)) continue;
                const last = i + m.words.length - 1;
                return { last, end: tokens[last].end, who: m.who, to: m.to };
            }
            return null;
        },
    };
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

/** A text through the rules: names and numbers of the protected as the file writes them. */
export function scrubNames(text: string, rules: NameRules, refs: ReadonlyMap<string, NameRef>): string {
    const { formsOf, singleOf, find, write = (to: string): string => to, oneStop } = rules;
    const tokens = nameTokens(text);
    let out = '';
    let at = 0;
    // The person the last replacement named, and where it ended in `out`.
    const named: { last: { who: PersonId; end: number } | null } = { last: null };
    const put = (from: number, to: number, value: string, who: PersonId | null): void => {
        out += text.slice(at, from) + value;
        at = oneStop && value.endsWith('.') && text[to] === '.' && text[to + 1] !== '.' ? to + 1 : to;
        named.last = who ? { who, end: out.length } : null;
    };
    for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        const ref = refs.get(t.raw);
        if (ref) {
            // "H. L. (P0103)": the number right after the same person's name goes with its brackets.
            const prev = named.last;
            const before = text.slice(at, t.start);
            const after = text.slice(t.end);
            const closing = /^\s*\)/.exec(after);
            const from = closing ? nameBefore(tokens, i, text, at, ref.src, formsOf) : null;
            if (prev && prev.who === ref.who && prev.end === out.length && /^\s*\(\s*$/.test(before) && closing) {
                at = t.end + closing[0].length;
                named.last = { who: ref.who, end: out.length };
            } else if (from !== null && closing) {
                // "H. Lunde (P0103)": the person's name written short, with their number, as the file names them.
                put(from, t.end + closing[0].length, write(ref.to), ref.who);
            } else {
                put(t.start, t.end, write(ref.to), ref.who);
            }
            continue;
        }
        if (!t.cap) continue;
        const hit = find(tokens, i, text);
        if (hit) {
            if (hit.to !== null) put(t.start, hit.end, write(hit.to), hit.who);
            i = hit.last;
            continue;
        }
        if (singleOf?.has(t.key)) {
            // "H. Lunde (P0103)": the word is part of a short name before the person's number, replaced with it there.
            if (shortNameAhead(tokens, i, text, at, refs, formsOf)) continue;
            put(t.start, t.end, '…', singleOf.get(t.key)!);
        }
    }
    return out + text.slice(at);
}

/**
 * Whether the name word at `i` belongs to a name written short right before
 * a hidden number in brackets ("H. Lunde (P0103)", "Halvar L. (P0103)"),
 * which `nameBefore` takes whole with the number (the initial too, not "H. …").
 */
function shortNameAhead(
    tokens: readonly NameToken[], i: number, text: string, at: number, refs: ReadonlyMap<string, NameRef>, formsOf: (word: string) => Set<string>,
): boolean {
    for (let j = i + 1; j < tokens.length; j++) {
        const tk = tokens[j];
        const between = text.slice(tokens[j - 1].end, tk.start);
        const ref = refs.get(tk.raw);
        if (ref && /^\.?\s*\(\s*$/.test(between) && /^\s*\)/.test(text.slice(tk.end))) {
            const from = nameBefore(tokens, j, text, at, ref.src, formsOf);
            // Only a name written short (an initial in it); "Will (P0102)" stays the word and the number apart.
            return from !== null && from <= tokens[i].start && tokens.some((t, k) => k < j && t.start >= from && t.raw.length === 1);
        }
        if (!tk.cap || !NAME_GAP.test(between.replace(/^\./, ''))) return false;
    }
    return false;
}

/**
 * Where the person's name starts right before their number in brackets
 * ("H. Lunde (P0103)", "Lunde H. (P0103)"): the words of their name or their
 * initials with a full stop, with a capital, not yet written out (from `at`);
 * null: no such name.
 */
function nameBefore(
    tokens: readonly NameToken[], i: number, text: string, at: number, person: Person, formsOf: (word: string) => Set<string>,
): number | null {
    const words = wordsOf(person.firstName, person.lastName, person.marriedSurname, person.marriedFirstName);
    const initials = new Set(words.map(w => foldWord(w).charAt(0)));
    const isWord = (key: string): boolean => words.some(w => formsOf(w).has(key));
    let from: number | null = null;
    let next = tokens[i].start;
    let gap = /^\s*\(\s*$/;
    for (let j = i - 1; j >= 0; j--) {
        const tk = tokens[j];
        if (tk.start < at || !tk.cap) break;
        const between = text.slice(tk.end, next);
        const initial = tk.raw.length === 1 && initials.has(tk.key);
        // An initial carries its full stop ("H. Lunde", "Lunde H. (P0103)").
        const sep = initial ? between.replace(/^\./, '') : between;
        if (initial && !between.startsWith('.')) break;
        if (!gap.test(sep) || !(initial || isWord(tk.key))) break;
        from = tk.start;
        next = tk.start;
        gap = NAME_GAP;
    }
    return from;
}

/** The fields of a hypothesis record holding the people's numbers, not texts (`protectResearchRefs` filters them). */
const REF_FIELDS = new Set(['links', 'inTree']);

/** Every text of a hypothesis record through `scrub` (ids and letters carry no names, so they pass as they are; the links' numbers too). */
function scrubTexts<T>(value: T, scrub: (text: string) => string): T {
    if (typeof value === 'string') return scrub(value) as T;
    if (Array.isArray(value)) return value.map(v => scrubTexts(v, scrub)) as T;
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) out[k] = REF_FIELDS.has(k) ? v : scrubTexts(v, scrub);
        return out as T;
    }
    return value;
}

/**
 * The fields of a conflict record that are the research's words or numbers, not texts: they pass as they are
 * (a side's parents and the conflict's child are filtered by `protectResearchRefs`, not renamed). Every other
 * string of it (the question, the claims as written, the decision, why and the device it was decided on) is a
 * text a person or the research wrote, so a field added later is scrubbed too.
 */
const CONFLICT_REF_FIELDS = new Set([
    'id', 'fact', 'status', 'take', 'kind', 'review', 'child', 'by', 'at',
    'sourceIds', 'missingSourceIds', 'retracted', 'side', 'raw', 'parents', 'effect', 'sent',
]);

/** Every text of a conflict record through `scrub` (`CONFLICT_REF_FIELDS` as they are, at any depth). */
function scrubConflictTexts<T>(value: T, scrub: (text: string) => string): T {
    if (typeof value === 'string') return scrub(value) as T;
    if (Array.isArray(value)) return value.map(v => scrubConflictTexts(v, scrub)) as T;
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) out[k] = CONFLICT_REF_FIELDS.has(k) ? v : scrubConflictTexts(v, scrub);
        return out as T;
    }
    return value;
}

/** A conflict as a protected copy carries it: its texts scrubbed, the numbers of people not in the file gone (an unknown parent, no child). */
function protectConflict(c: ResearchConflict, scrub: (text: string) => string, ok: (ref: string) => boolean): ResearchConflict {
    const out = scrubConflictTexts(c, scrub);
    const side = (v: ResearchConflictValue): ResearchConflictValue =>
        v.parents ? { ...v, parents: { ...v.parents, persons: v.parents.persons.filter(ok) } } : v;
    out.values = out.values.map(side);
    if (out.decision) out.decision = side(out.decision);
    if (out.child && !ok(out.child)) delete out.child;
    return out;
}

/**
 * The research kept in a protected copy (`data`, `source` the same cut before
 * the protection) names no one more than the file does (spec 163 K1.4, 093
 * K6.4): the numbers of people the protection shortened or left out go from
 * the joins and the versions' links, and the hypotheses' and the conflicts' texts
 * (spec 177: the claims, the decision, why and the device it was decided on)
 * name them as the file does (`livingNames`). `outside`: for a cut, the people of the
 * whole tree outside it (a living one is named as left out). Mutates `data`.
 */
export function protectResearchRefs(data: StromData, source: StromData, omittedLabel: string, outside?: () => CutOutside): StromData {
    // No research in the copy: nothing to protect (and the whole tree's living not even looked up).
    if (!Object.values(data.persons).some(p => p.research)) return data;
    const kept = new Set<string>();
    for (const p of Object.values(data.persons)) if (p.refn) kept.add(p.refn);
    const hidden = new Set<string>();
    for (const p of Object.values(source.persons)) if (p.refn && !kept.has(p.refn)) hidden.add(p.refn);
    const beyond = outside?.();
    // The living of the whole tree outside the cut have no number in the file either.
    for (const p of beyond?.living ?? []) if (p.refn && !kept.has(p.refn) && !source.persons[p.id]) hidden.add(p.refn);
    const scrub = livingNames(data, source, omittedLabel, beyond);
    // Nobody shortened or left out: the copy as it is (the cut's fingerprint unchanged).
    if (hidden.size === 0 && scrub === SAME) return data;
    const ok = (ref: string): boolean => !hidden.has(ref);
    for (const p of Object.values(data.persons)) {
        const r = p.research;
        if (!r) continue;
        if (r.edge) {
            for (const h of r.edge.hypos) {
                if (h.joins) h.joins = h.joins.filter(j => ok(j.person));
                if (h.join && !ok(h.join)) {
                    if (h.joins?.length) h.join = h.joins[0].person; else delete h.join;
                }
                if (h.joins && h.joins.length === 0) delete h.joins;
            }
        }
        if (r.island) {
            for (const h of r.island.hypos) if (h.join && !ok(h.join)) delete h.join;
        }
        if (r.conflicts) r.conflicts = r.conflicts.map(c => protectConflict(c, scrub, ok));
        if (r.hypotheses) {
            r.hypotheses = r.hypotheses.map(h => {
                const out = scrubTexts(h, scrub);
                if (out.variants) {
                    out.variants = out.variants.map(v => {
                        const links = (list: ResearchVariantLink[] | undefined): ResearchVariantLink[] | undefined => list?.flatMap((l): ResearchVariantLink[] => {
                            if (l.kind === 'child') {
                                if (!ok(l.child)) return [];
                                const parents = l.parents.filter(ok);
                                return parents.length ? [{ ...l, parents }] : [];
                            }
                            const persons = l.persons.filter(ok);
                            return persons.length > 1 ? [{ ...l, persons }] : [];
                        });
                        const next = { ...v };
                        if (v.links) next.links = links(v.links) ?? [];
                        if (v.inTree) next.inTree = links(v.inTree) ?? [];
                        return next;
                    });
                }
                return out;
            });
        }
    }
    return data;
}

/**
 * The trace for the people of `data` (null: nothing to write). A hypothesis
 * counts when a person of the tree names, by its number, a person outside the
 * tree that is in the cut; the person outside the tree then carries the
 * hypotheses naming a person of the tree in the cut.
 *
 * `data` is what goes into the file (already protected), `source` the same
 * cut before the protection (default: `data`). The protection comes first,
 * but the trace stays (spec 163 K1.6 × K1.4): a person protected as living
 * has no research and no number in the file, so a join to them goes only
 * into the NOTE, with their name as the file names them (initials, "Living
 * person"), or "living person (left out)" when the protection leaves them
 * out; the research's own marks (`_JOIN`) name only people with their number
 * in the file. `outside`: for a cut, the people of the whole tree outside it
 * (`livingNames`).
 */
export function giftResearchTrace(
    data: StromData, lang: Language, shown: readonly ShownJoin[] = [], source: StromData = data, outside?: CutOutside,
): GedcomResearchTrace | null {
    const T = getStringsForLang(lang).giftTree.trace;
    const byRefn = new Map<string, PersonId>();
    for (const p of Object.values(source.persons)) if (p.refn && !p.isPlaceholder) byRefn.set(p.refn, p.id);
    const isIsland = (id: PersonId | undefined): id is PersonId => !!id && !!source.persons[id]?.research?.island;
    // A person of the cut with their number in the file: the research's marks may name them.
    const linked = (id: PersonId, refn: string): boolean => data.persons[id]?.refn === refn;
    const fileName = (id: PersonId): string => (data.persons[id] ? nameOf(data.persons[id]) : T.omitted);
    const scrub = livingNames(data, source, T.omitted, outside);
    const text = (s: string | undefined): string => scrub(oneLine(s));
    const hypotheses = new Map<string, ResearchHypothesis>();
    for (const p of [...Object.values(data.persons), ...Object.values(source.persons)]) {
        for (const h of p.research?.hypotheses ?? []) if (h.id && !hypotheses.has(h.id)) hypotheses.set(h.id, h);
    }
    const shownOf = new Map(shown.map(s => [s.hypo, s.variant]));
    const persons = new Map<PersonId, GedcomTracePerson>();

    for (const p of Object.values(data.persons)) {
        // The research the file keeps (a living person has none there), with its joins as the research wrote them.
        if (!p.research?.edge || source.persons[p.id]?.research?.island || p.research?.island || p.isPlaceholder) continue;
        const edge = source.persons[p.id]?.research?.edge ?? p.research.edge;
        const hypos: GedcomTraceEdge['hypos'] = [];
        const notes: string[] = [];
        for (const h of edge.hypos) {
            const joins = joinsOf(h).filter(j => isIsland(byRefn.get(j.person)));
            if (joins.length === 0) continue;
            const marked = joins.filter(j => linked(byRefn.get(j.person)!, j.person));
            if (marked.length) {
                hypos.push({ id: h.id, joins: marked.map(j => ({ person: j.person, ...(j.variants?.length ? { variants: [...j.variants] } : {}) })) });
            }
            const rec = hypotheses.get(h.id);
            const parts: string[] = [];
            const status = rec?.status ?? 'open';
            const head = T.head(h.id, T.status[status] ?? status);
            const title = text(rec?.title);
            parts.push(title ? `${head} – ${title}` : head);
            const note = text(rec?.note);
            if (note) parts.push(note);
            const variants = (rec?.variants ?? []).filter(v => text(v.title)).map(v => `${v.id} – ${text(v.title)}`);
            if (variants.length) parts.push(`${T.variants}: ${variants.join('; ')}`);
            parts.push(T.join(joins.map(j => fileName(byRefn.get(j.person)!)).join(', ')));
            const chosen = shownOf.get(h.id);
            if (chosen) parts.push(T.shown(chosen));
            notes.push(parts.join('\n'));
        }
        if (notes.length === 0) continue;
        persons.set(p.id, { notes, ...(hypos.length ? { edge: { missing: edge.missing, ...(edge.scope ? { scope: edge.scope } : {}), hypos } } : {}) });
    }

    for (const p of Object.values(data.persons)) {
        // The island's own block, only where the file keeps it (a living person has no research there).
        if (!p.research?.island || p.isPlaceholder) continue;
        const island = source.persons[p.id]?.research?.island ?? p.research.island;
        const hypos = island.hypos.filter(h => {
            const to = h.join ? byRefn.get(h.join) : undefined;
            return !!to && !isIsland(to);
        });
        if (hypos.length === 0) continue;
        const notes: string[] = [];
        const byAnchor = new Map<string, string[]>();
        for (const h of hypos) {
            const list = byAnchor.get(h.join!) ?? [];
            if (!list.includes(h.id)) list.push(h.id);
            byAnchor.set(h.join!, list);
        }
        for (const [refn, ids] of byAnchor) notes.push(T.island(fileName(byRefn.get(refn)!), ids.join(', ')));
        const marked = hypos.filter(h => linked(byRefn.get(h.join!)!, h.join!));
        persons.set(p.id, {
            notes,
            ...(marked.length ? { island: { size: island.size, hypos: marked.map(h => ({ id: h.id, join: h.join!, ...(h.variants?.length ? { variants: [...h.variants] } : {}) })) } } : {}),
        });
    }
    return persons.size > 0 ? { persons } : null;
}
