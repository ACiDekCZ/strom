/**
 * The whole names of the protected in a text, in every way a text writes
 * them; the one finder of the tree's own texts (living-texts.ts), of the
 * research's (`livingNames`) and of the houses' stories (house-privacy.ts).
 *
 * As the tree has the name (`whole`): given name and surname in either order,
 * the birth and the married surname, any case form, a recorded spelling.
 * And, B078 (the research takes the same rules):
 * - several people under one surname (`pairs`, living-pairs.ts);
 * - a whole name in small letters (`small`), where it is no pair of ordinary
 *   words;
 * - a woman under her partner's surname though the tree does not have it as
 *   hers ("Jitka Lhotáková" of Jitka Kvrdlišová, partner Lhoták), with
 *   another given name between too;
 * - a given name in another language of the registers (given-names.ts:
 *   "Georgius Lhoták" of Jiří), only beside the surname.
 * The last two are guesses, so whoever the output names whole and who bears
 * the name as the tree has it (in another language too) keeps it: a deceased
 * recorded as Jitka Lhotáková stays. A deceased who would bear it only by the
 * same guess (another Jitka whose partner was a Lhoták) cannot be told from
 * the living one, and the name goes.
 */

import { AMBIGUOUS_GIVEN_NAMES, GIVEN_NAME_GENDER } from './given-name-gender.js';
import { givenNameGroup, otherGivenForms } from './given-names.js';
import type { NameHit } from './gift-research-trace.js';
import { givenFits, familyForms, listStarts, pairFinder, type BorneName, type PairFound, placeTest, type IsPlace } from './living-pairs.js';
import { nameFormKind } from './name-forms.js';
import { NAME_GAP, foldWord, nameForms, nameTokens, wordSigns, wordsOf, type NameToken } from './name-words.js';
import type { Partnership, Person, PersonId } from './types.js';

/** One way a text writes a person's whole name. */
export interface NameOrder {
    who: Person;
    /** What the output writes; null: it names the person whole. */
    to: string | null;
    words: string[];
    /** Which of the words are of the surname (its gender is compared). */
    surname: boolean[];
    /** The word a comma may stand after ("Lhotáková, Jitka": the surname's last); -1: none. */
    comma: number;
    /** The surname is a partner's the tree does not have as hers: a guess. */
    partner?: true;
    /** That surname as he bears it ("Jitka Lhoták"): only so, no case forms ("Jana Lhotáka" is Jan's). */
    bare?: true;
}

/** The names a person goes by: given names and surnames, each as its words, and the forms standing for the whole name. */
export function namesOf(p: Person): { given: string[][]; surnames: string[][]; whole: string[][]; nicknames: string[][] } {
    const given = [wordsOf(p.firstName), wordsOf(p.marriedFirstName)].filter(g => g.length);
    const surnames = [wordsOf(p.lastName), wordsOf(p.marriedSurname)].filter(s => s.length);
    const whole: string[][] = [], nicknames: string[][] = [];
    for (const v of p.nameVariants ?? []) {
        const words = wordsOf(v);
        const kind = nameFormKind(p, v);
        if (kind === 'nickname' && words.length) nicknames.push(words);
        if (words.length > 1) whole.push(words);
        if (words.length !== 1) continue;
        // One word: another given name or another surname (a spelling does not say which).
        if (kind !== 'houseName') given.push(words);
        if (kind !== 'nickname' && kind !== 'latin') surnames.push(words);
    }
    return { given, surnames, whole, nicknames };
}

/** The ways a text writes a person's whole name. */
function ordersOf(who: Person, to: string | null): NameOrder[] {
    const { given, surnames, whole } = namesOf(who);
    const out: NameOrder[] = [];
    const seen = new Set<string>();
    const add = (parts: { w: string[]; s: boolean }[], comma = -1): void => {
        const words = parts.flatMap(p => p.w);
        const key = words.map(foldWord).join(' ');
        if (words.length < 2 || seen.has(key)) return;
        seen.add(key);
        out.push({ who, to, words, surname: parts.flatMap(p => p.w.map(() => p.s)), comma });
    };
    const givens = given.flatMap(g => g.length > 1 ? [g, ...g.map(w => [w])] : [g]);
    for (const g of givens) {
        for (const s of surnames) {
            add([{ w: g, s: false }, { w: s, s: true }]);
            add([{ w: s, s: true }, { w: g, s: false }], s.length - 1);
            // Both surnames: "Jitka Nováková Lhotáková".
            for (const s2 of surnames) if (s2 !== s) add([{ w: g, s: false }, { w: s, s: true }, { w: s2, s: true }]);
        }
    }
    for (const w of whole) {
        add([{ w, s: false }]);
        add([{ w: [...w].reverse(), s: false }]);
    }
    return out;
}

/**
 * Whether a surname as a text writes it (`key`, folded) can be the person's:
 * the case forms of a surname and of its other gender overlap ("Jana Nováka"
 * is Jan Novák's, "Jany Novákové" Jana Nováková's). A sex not known fits both.
 */
export function surnameFits(surname: string, gender: Person['gender'], key: string): boolean {
    const w = foldWord(surname);
    if (key === w || (gender !== 'male' && gender !== 'female')) return true;
    if (gender === 'female') {
        if (w.length >= 6 && w.endsWith('ova')) {
            const stem = w.slice(0, -3);
            return key === stem || key === `${stem}s` || (key.startsWith(`${stem}ov`) && key !== `${stem}ovi`);
        }
        return !/á$/i.test(surname.normalize('NFC')) || !/(?:ho|mu|ym|y|i)$/.test(key);
    }
    if (/(?:ova|ove|ovou)$/.test(key) && !/(?:ova|ove|ovou)$/.test(w)) return false;
    return !/[yi]$/.test(w) || !/(?:[ae]|ou)$/.test(key);
}

export type FormsOf = (word: string) => ReadonlySet<string>;

/** Whether the words `k` and `k + 1` stand together, both capitalised: one name. */
const besideName = (tokens: readonly NameToken[], k: number, text: string): boolean => k >= 0 && k + 1 < tokens.length
    && tokens[k]!.cap && tokens[k + 1]!.cap && /^\s+$/.test(text.slice(tokens[k]!.end, tokens[k + 1]!.start));

/**
 * Whether a name stands at `i`: 2 as the person bears it, 1 in another form, 0 not. `tableOf`: a given name may be
 * in another language too (its forms with the name's own ones).
 */
function orderAt(o: NameOrder, tokens: readonly NameToken[], i: number, text: string, formsOf: FormsOf, tableOf?: FormsOf): 0 | 1 | 2 {
    if (i < 0 || i + o.words.length > tokens.length) return 0;
    // The last word first: the names tried begin with the first one already, and most end there.
    for (let k = o.words.length - 1; k >= 0; k--) {
        const t = tokens[i + k]!, w = o.words[k]!;
        if (!t.cap || !(tableOf && !o.surname[k] ? tableOf(w) : formsOf(w)).has(t.key)) return 0;
        if (k > 0 && !NAME_GAP.test(text.slice(tokens[i + k - 1]!.end, t.start))) return 0;
    }
    for (let k = 0; k < o.words.length - 1; k++) {
        if (!text.slice(tokens[i + k]!.end, tokens[i + k + 1]!.start).includes(',')) continue;
        // In a list the comma parts two people: "Eva Lhotáková, Jitka", "Lhotáková, Jitka Nováková".
        const last = i + o.words.length - 1;
        if (k !== o.comma || besideName(tokens, i - 1, text) || besideName(tokens, last, text)) return 0;
    }
    if (o.words.every((w, k) => foldWord(w) === tokens[i + k]!.key)) return 2;
    if (!o.words.every((w, k) => !o.surname[k] || surnameIs(o, w, tokens[i + k]!.key))) return 0;
    return !tableOf || o.words.every((w, k) => o.surname[k] || givenIs(o, w, tokens, i, k)) ? 1 : 0;
}

/** Whether a surname of an order as a text writes it can be the person's; a partner's as he bears it only so, or with an "s". */
function surnameIs(o: NameOrder, word: string, key: string): boolean {
    const w = foldWord(word);
    return o.bare ? key === w || key === `${w}s` : surnameFits(word, o.who.gender, key);
}

/**
 * Whether the given name `k` of a guessed name can be the person's: of the person's sex, and in another language's form
 * only in the same case as the surname ("Paula Lhoták" is no genitive of Paul).
 */
function givenIs(o: NameOrder, word: string, tokens: readonly NameToken[], i: number, k: number): boolean {
    const key = tokens[i + k]!.key, own = foldWord(word);
    if (key === own || otherGivenForms(word).includes(key)) return true;
    if (formsOfName(word).has(key)) return givenFits(own, o.who.gender, key);
    return !o.words.some((w, x) => o.surname[x] && /[^iu]$/.test(foldWord(w)) && foldWord(w) === tokens[i + x]!.key);
}

// ─── A partner's surname ────────────────────────────────────────────────────

/** A surname (one word) as a woman bears it: Lhoták → Lhotáková, Černý → Černá, Kowalski → Kowalska, Čapek → Čapková. */
function wifeForms(word: string): string[] {
    const w = word.normalize('NFC');
    if (/(?:ov[aá]|á)$/i.test(w)) return [w];
    if (/ý$/i.test(w)) return [`${w.slice(0, -1)}á`];
    if (/(?:[sc]k|dzk)[iy]$/i.test(w)) return [`${w.slice(0, -1)}a`];
    if (/[íiů]$/i.test(w)) return [w];
    if (/[aeouyě]$/i.test(w)) return [`${w.slice(0, -1)}ová`];
    return [`${w}ová`, ...(/[^aeiouyáéíóúůýě]e[lkcrn]$/i.test(w) ? [`${w.slice(0, -2)}${w.slice(-1)}ová`] : [])];
}

/** The surnames of a woman's partners as she would bear them, without those the tree has as hers. */
function wifeSurnames(partners: readonly string[], own: readonly string[][]): string[][] {
    const fold = (s: readonly string[]): string => s.map(foldWord).join(' ');
    const seen = new Set(own.map(fold));
    const out: string[][] = [];
    for (const p of partners) {
        const forms = wordsOf(p).map(wifeForms);
        // The other form of one with a fleeting "e" (Čapek, Weber) only of a surname of one word.
        for (const s of forms.length === 1 ? forms[0]!.map(f => [f]) : [forms.map(f => f[0]!)]) {
            if (!s.length || seen.has(fold(s))) continue;
            seen.add(fold(s));
            out.push(s);
        }
    }
    return out;
}

/** The ways a text writes the name of a woman under a partner's surname the tree does not have as hers. */
function partnerOrdersOf(who: Person, to: string | null, partners: readonly string[]): NameOrder[] {
    if (!partners.length) return [];
    const { given, surnames } = namesOf(who);
    const out: NameOrder[] = [];
    const add = (parts: { w: string[]; s: boolean }[], bare: boolean, comma = -1): void => {
        out.push({ who, to, words: parts.flatMap(p => p.w), surname: parts.flatMap(p => p.w.map(() => p.s)), comma, partner: true, ...(bare ? { bare: true as const } : {}) });
    };
    const hers = wifeSurnames(partners, surnames);
    const known = [...surnames, ...hers].map(s => s.map(foldWord).join(' '));
    const his = partners.map(p => wordsOf(p)).filter(s => s.length && !known.includes(s.map(foldWord).join(' ')));
    for (const g of given.flatMap(x => (x.length > 1 ? [x, ...x.map(w => [w])] : [x]))) {
        for (const [list, bare] of [[hers, false], [his, true]] as const) {
            for (const s of list) {
                add([{ w: g, s: false }, { w: s, s: true }], bare);
                add([{ w: s, s: true }, { w: g, s: false }], bare, s.length - 1);
                // Both surnames: "Jitka Kvrdlišová Lhotáková".
                if (!bare) for (const own of surnames) {
                    add([{ w: g, s: false }, { w: own, s: true }, { w: s, s: true }], bare);
                    add([{ w: g, s: false }, { w: s, s: true }, { w: own, s: true }], bare);
                }
            }
        }
    }
    return out;
}

/** The surnames of each person's partners, for who is not a man (the couples of `tree`, looked up when first asked). */
export function partnerSurnames(...trees: { persons: Record<PersonId, Person>; partnerships: Record<string, Partnership> }[]): (id: PersonId) => readonly string[] {
    let map: Map<PersonId, string[]> | null = null;
    return id => {
        if (!map) {
            map = new Map();
            for (const tree of trees) {
                for (const c of Object.values(tree.partnerships ?? {})) {
                    for (const [a, b] of [[c.person1Id, c.person2Id], [c.person2Id, c.person1Id]] as const) {
                        const p = tree.persons[a], other = tree.persons[b];
                        if (!p || !other || p.gender === 'male' || other.isPlaceholder) continue;
                        const list = map.get(a) ?? [];
                        for (const s of [other.lastName, other.marriedSurname]) if (s?.trim() && !list.includes(s)) list.push(s);
                        map.set(a, list);
                    }
                }
            }
        }
        return map.get(id) ?? [];
    };
}

// ─── A name in small letters ────────────────────────────────────────────────

const small = (s: string): string => s.normalize('NFC').toLocaleLowerCase();
/** A surname that is an adjective by its ending (Malá, Černý, Nová – not Lhotáková): beside a given name also a pair of ordinary words. */
const isAdjective = (s: string): boolean => /[áýí]$/.test(s) && !/\p{L}{3}ov[áýí]$/u.test(s);

/**
 * Whether a name stands at `i` in small letters, at least one of its words without its capital, a space between them:
 * 2 as the person bears it, 1 in another form, 0 not. With the capitals gone only the letters tell a name from ordinary
 * words, so (`strict`) they are compared with their diacritics ("daná nová" is not Dana Nová) unless the text has none,
 * and a case form only of a longer name whose surname is no adjective ("daně malé" is not Dana Malá's).
 */
function smallFit(o: NameOrder, tokens: readonly NameToken[], i: number, text: string, formsOf: FormsOf, strict: boolean): 0 | 1 | 2 {
    const n = o.words.length;
    if (i + n > tokens.length || !o.surname.includes(true) || !o.surname.includes(false)) return 0;
    let capitals = 0;
    // The last word first: the names tried begin with the first one already.
    for (let k = n - 1; k >= 0; k--) {
        if (!formsOf(o.words[k]!).has(tokens[i + k]!.key)) return 0;
        if (k > 0 && !/^\s+$/.test(text.slice(tokens[i + k - 1]!.end, tokens[i + k]!.start))) return 0;
        if (tokens[i + k]!.cap) capitals++;
    }
    if (capitals === n) return 0;
    const exact = o.words.every((w, k) => foldWord(w) === tokens[i + k]!.key);
    if (!exact && !o.words.every((w, k) => !o.surname[k] || surnameIs(o, w, tokens[i + k]!.key))) return 0;
    if (!strict) return exact ? 2 : 1;
    const plain = o.words.every((_, k) => small(tokens[i + k]!.raw) === tokens[i + k]!.key);
    const adjective = o.words.some((w, k) => o.surname[k] && isAdjective(small(w)));
    // "Jana malá": a given name and what is said of her.
    if (capitals && adjective) return 0;
    if (exact) return plain || o.words.every((w, k) => small(w) === small(tokens[i + k]!.raw)) ? 2 : 0;
    if (adjective) return 0;
    return o.words.every((w, k) => w.length >= (o.surname[k] ? 5 : 4)
        && (plain || small(tokens[i + k]!.raw).startsWith(small(w).slice(0, Math.max(3, w.length - 2))))) ? 1 : 0;
}

// ─── The finder ─────────────────────────────────────────────────────────────

/** A name written short: given names (the first at least by its initial), then the surname. */
export interface ShortName {
    who: Person;
    to: string | null;
    given: string[];
    surname: string[];
    /** The surname is a partner's (`NameOrder.partner`): only with a whole given name first ("Jitka Marie Lhotáková"). */
    partner?: true;
}

export function shortNamesOf(who: Person, to: string | null, partners: readonly string[] = []): ShortName[] {
    const { given, surnames } = namesOf(who);
    return given.flatMap(g => [
        ...surnames.map((s): ShortName => ({ who, to, given: g, surname: s })),
        ...wifeSurnames(partners, surnames).map((s): ShortName => ({ who, to, given: g, surname: s, partner: true })),
    ]);
}

/** An initial with its full stop ("J.", "Ch."). */
export const isInitial = (t: NameToken, text: string): boolean => t.cap && text[t.end] === '.' && (t.key.length === 1 || t.key === 'ch');

/** The people named whole by the output, looked up only when a protected name is found (most texts have none). */
interface KeptNames {
    orders: (key: string) => readonly NameOrder[];
    /** By the first letter of the given name in any language too. */
    anyLanguage: (key: string) => readonly NameOrder[];
    short: (key: string) => readonly ShortName[];
    borne: (key: string) => readonly BorneName[];
}

/**
 * Kept names by the forms of their first word (a surname's for the
 * short ones), in the order of the people: a large tree has thousands of names
 * under one first letter.
 */
function keptNames(people: () => Iterable<Person>, partnersOf: (id: PersonId) => readonly string[], formsOf: FormsOf, givenOf: FormsOf): KeptNames {
    const byForm = <T>(each: (p: Person) => Iterable<[word: string, value: T, forms?: FormsOf]>, forms: FormsOf): (key: string) => readonly T[] => {
        let index: FormIndex<T> | null = null;
        const seen = new Map<string, readonly T[]>();
        return key => {
            let found = seen.get(key);
            if (found) return found;
            if (!index) {
                index = formIndex<T>();
                for (const p of people()) for (const [word, value, own] of each(p)) index.add(word, own ?? forms, value);
            }
            seen.set(key, found = index.get(key));
            return found;
        };
    };
    const own = new Map<Person, NameOrder[]>();
    const ordersOnce = (p: Person): NameOrder[] => {
        let orders = own.get(p);
        if (!orders) own.set(p, orders = ordersOf(p, null));
        return orders;
    };
    return {
        orders: byForm(p => ordersOnce(p).map((o): [string, NameOrder] => [o.words[0]!, o]), formsOf),
        anyLanguage: byForm(p => ordersOnce(p).map((o): [string, NameOrder, FormsOf] => [o.words[0]!, o, o.surname[0] ? formsOf : givenOf]), formsOf),
        short: byForm(p => shortNamesOf(p, null).map((s): [string, ShortName] => [s.surname[0]!, s]), formsOf),
        borne: byForm(p => borneNamesOf(p, null, partnersOf(p.id)).map((b): [string, BorneName] => [b.surname[0]!, b]), formsOfFamily),
    };
}

/** The names a list of people under one surname may give a person: their own and their partners' surname. */
function borneNamesOf(who: Person, to: string | null, partners: readonly string[]): BorneName[] {
    const { given, surnames } = namesOf(who);
    const known = new Set(surnames.map(s => s.map(foldWord).join(' ')));
    const theirs = partners.map(s => wordsOf(s)).filter(s => s.length && !known.has(s.map(foldWord).join(' ')));
    return given.flatMap(g => [...surnames, ...theirs].map((surname, x): BorneName => ({
        id: who.id, to, sex: who.gender, given: g, keys: g.map(foldWord), surname, fits: (w, key) => surnameFits(w, who.gender, key),
        ...(x >= surnames.length ? { partner: true as const } : {}),
    })));
}

function pushTo<T>(map: Map<string, T[]>, key: string, value: T): void {
    const list = map.get(key);
    if (list) list.push(value); else map.set(key, [value]);
}

/** The forms of a word, kept: an output looks through the same names several times. As many words as a large tree has. */
const FORMS_KEPT = 20000;
function formsCache(forms: (word: string) => ReadonlySet<string>): FormsOf {
    const cache = new Map<string, ReadonlySet<string>>();
    return w => {
        let f = cache.get(w);
        if (!f) {
            if (cache.size >= FORMS_KEPT) cache.clear();
            cache.set(w, f = forms(w));
        }
        return f;
    };
}
/** `nameForms` of a word, `familyForms` and `tableForms`, each found out once. */
export const formsOfName: FormsOf = formsCache(nameForms);
const formsOfFamily: FormsOf = formsCache(familyForms);

/** The forms of a given name in the other languages of the registers, without those that are another name there (Johann, not "Johanna"). */
function tableForms(word: string): Set<string> {
    const out = new Set<string>();
    const group = givenNameGroup(word);
    for (const other of otherGivenForms(word)) {
        for (const f of nameForms(other)) if ((givenNameGroup(f) ?? group) === group) out.add(f);
    }
    return out;
}
const formsOfTable: FormsOf = formsCache(tableForms);

type Find = (tokens: readonly NameToken[], i: number, text: string) => NameHit | null;

/** The finders of the protected names (see the top of the file); a hit with no `to` is a name that stays. */
export interface NameFinder {
    /** As the tree has the name. */
    whole: Find;
    /** Also by a partner's surname and by a given name in another language: the longer of the two. */
    any: Find;
    small: Find;
    /** Whether a word may be the surname of a list (`pairs`): most texts have none. */
    maybeList: (key: string) => boolean;
    /** The words a list may begin at (`pairs` finds none at the others). */
    listStarts: (tokens: readonly NameToken[], text: string) => ArrayLike<unknown>;
    pairs: (tokens: readonly NameToken[], i: number, text: string) => PairFound | null;
    keptShort: (key: string) => readonly ShortName[];
    /** Whether an adjective and the word beside it are a place, not people. */
    isPlace: IsPlace;
    /** The words (folded) of which a text has one when any of these finds something in it: the protected's surnames. */
    signs: () => ReadonlySet<string>;
    /** The most words of a name of `whole`, `any` and `small`. */
    longest: () => number;
}

/** Values by any form of a word: many people share a name, so its forms are kept once. In the order added, or by `compare`. */
interface FormIndex<T> {
    add: (word: string, forms: FormsOf, value: T) => void;
    has: (key: string) => boolean;
    get: (key: string) => readonly T[];
}
function formIndex<T>(compare?: (a: T, b: T) => number): FormIndex<T> {
    type Row = { n: number; value: T };
    const byWord = new Map<FormsOf, Map<string, Row[]>>();
    const byForm = new Map<string, Row[][]>();
    const found = new Map<string, readonly T[]>();
    let n = 0;
    return {
        add: (word, forms, value) => {
            let words = byWord.get(forms);
            if (!words) byWord.set(forms, words = new Map());
            let rows = words.get(word);
            if (!rows) {
                words.set(word, rows = []);
                for (const f of forms(word)) pushTo(byForm, f, rows);
            }
            rows.push({ n: n++, value });
        },
        has: key => byForm.has(key),
        get: key => {
            let list = found.get(key);
            if (!list) {
                const words = byForm.get(key);
                if (!words) return [];
                const rows = words.flat().sort((a, b) => (compare?.(a.value, b.value) || a.n - b.n));
                found.set(key, list = rows.map(r => r.value));
            }
            return list;
        },
    };
}

/** Whether a word (folded) is a form of a given name of the lists, whoever bears it. */
let listed: Set<string> | null = null;
function isListedGiven(key: string): boolean {
    if (givenNameGroup(key) !== undefined) return true;
    if (!listed) {
        listed = new Set();
        for (const n of [...Object.keys(GIVEN_NAME_GENDER), ...AMBIGUOUS_GIVEN_NAMES]) for (const f of nameForms(n)) listed.add(f);
    }
    return listed.has(key);
}

/**
 * `hidden`: the protected and what the output writes for each; `people`: everybody it names whole; `partnersOf`: the
 * surnames of a person's partners. Built when a text first asks.
 */
export function nameFinder(
    hidden: readonly { src: Person; to: string }[], people: () => Iterable<Person>, partnersOf: (id: PersonId) => readonly string[], formsOf: FormsOf,
): NameFinder {
    const tableOf = formsOfTable;
    const givenOf = formsCache(w => { const t = tableOf(w), own = formsOf(w); return t.size ? new Set([...own, ...t]) : own; });
    const kept = keptNames(people, partnersOf, formsOf, givenOf);
    // The protected names and the signs of them: enough for a text that names nobody, as most do.
    interface Names { all: { orders: NameOrder[]; partner: NameOrder[]; borne: BorneName[] }[]; signs: Set<string>; longest: number }
    let read: Names | null = null;
    const familyOf = formsOfFamily;
    const names = (): Names => {
        if (read) return read;
        const signs = new Set<string>(), families = new Set<string>(), singles = new Set<string>();
        let longest = 0;
        const sign = (word: string, done: Set<string>, forms: FormsOf): void => {
            if (done.has(word)) return;
            done.add(word);
            for (const f of forms(word)) signs.add(f);
        };
        const all = hidden.map(({ src, to }) => {
            const partners = partnersOf(src.id);
            const of = { orders: ordersOf(src, to), partner: partnerOrdersOf(src, to, partners), borne: borneNamesOf(src, to, partners) };
            // The forms of a family's surname are those of one person's and more.
            for (const b of of.borne) sign(b.surname[0]!, families, familyOf);
            for (const o of [...of.orders, ...of.partner]) {
                longest = Math.max(longest, o.words.length);
                const word = o.words[Math.max(0, o.surname.indexOf(true))]!;
                if (!families.has(word)) sign(word, singles, formsOf);
            }
            return of;
        });
        return read = { all, signs, longest };
    };

    // The protected names by the forms of their first word: as the tree has them, the guessed ones, those of a list by the surname's.
    let maps: { orders: FormIndex<NameOrder>; guessed: FormIndex<NameOrder>; borne: FormIndex<BorneName>; given: Set<string> } | null = null;
    const get = (): NonNullable<typeof maps> => {
        if (maps) return maps;
        const longer = (a: NameOrder, b: NameOrder): number => b.words.length - a.words.length;
        const orders = formIndex(longer), guessed = formIndex(longer), borne = formIndex<BorneName>();
        const given = new Set<string>(), givens = new Set<string>();
        const guess = (o: NameOrder): void => guessed.add(o.words[0]!, o.surname[0] ? formsOf : givenOf, o);
        for (const of of names().all) {
            for (const o of of.orders) {
                orders.add(o.words[0]!, formsOf, o);
                if (o.surname.includes(true) && o.words.some((w, k) => !o.surname[k] && tableOf(w).size)) guess(o);
            }
            for (const o of of.partner) guess(o);
            for (const b of of.borne) {
                borne.add(b.surname[0]!, familyOf, b);
                for (const g of b.given) {
                    if (givens.has(g)) continue;
                    givens.add(g);
                    for (const f of givenOf(g)) given.add(f);
                }
            }
        }
        return maps = { orders, guessed, borne, given };
    };

    // The given names of those named whole, in any form: asked only where a list may begin with a place.
    let othersGiven: Set<string> | null = null;
    const isName = (key: string): boolean => {
        if (get().given.has(key) || isListedGiven(key)) return true;
        if (!othersGiven) {
            othersGiven = new Set();
            const words = new Set<string>();
            for (const p of people()) for (const w of wordsOf(p.firstName)) words.add(w);
            for (const w of words) for (const f of givenOf(w)) othersGiven.add(f);
        }
        return othersGiven.has(key);
    };

    /** Whether a word with a capital follows as the next of a name: a whole name has two words at least. */
    const goesOn = (tokens: readonly NameToken[], i: number, text: string): boolean =>
        i + 1 < tokens.length && tokens[i + 1]!.cap && NAME_GAP.test(text.slice(tokens[i]!.end, tokens[i + 1]!.start));

    /** The longest protected whole name at `i`, unless someone named whole bears what is written there. */
    const whole: Find = (tokens, i, text) => {
        if (!goesOn(tokens, i, text)) return null;
        let hit: { o: NameOrder; fit: 1 | 2 } | null = null;
        for (const o of get().orders.get(tokens[i]!.key)) {
            if (hit && (o.words.length < hit.o.words.length || hit.fit === 2)) break;
            const fit = orderAt(o, tokens, i, text, formsOf);
            if (fit && (!hit || fit > hit.fit)) hit = { o, fit };
        }
        if (!hit) return null;
        const last = i + hit.o.words.length - 1;
        // A kept name over the same words, or a longer one around them ("Marie Jitka Lhotáková").
        for (let j = i; j >= 0 && j >= i - 2; j--) {
            for (const k of kept.orders(tokens[j]!.key)) {
                const end = j + k.words.length - 1;
                if (end < last) continue;
                const fit = orderAt(k, tokens, j, text, formsOf);
                if (fit && (end > last || j < i || fit >= hit.fit)) return { last: end, end: tokens[end]!.end, who: null, to: null };
            }
        }
        return { last, end: tokens[last]!.end, who: hit.o.who.id, to: hit.o.to };
    };

    /** A protected name as nobody recorded it (a partner's surname, a given name in another language), unless someone named whole bears it. */
    const guess: Find = (tokens, i, text) => {
        if (!goesOn(tokens, i, text)) return null;
        const o = get().guessed.get(tokens[i]!.key).find(x => orderAt(x, tokens, i, text, formsOf, givenOf));
        if (!o) return null;
        const last = i + o.words.length - 1;
        for (let j = i; j >= 0 && j >= i - 2; j--) {
            for (const k of kept.anyLanguage(tokens[j]!.key)) {
                const end = j + k.words.length - 1;
                if (end >= last && orderAt(k, tokens, j, text, formsOf, givenOf)) return { last: end, end: tokens[end]!.end, who: null, to: null };
            }
        }
        return { last, end: tokens[last]!.end, who: o.who.id, to: o.to };
    };

    const any: Find = (tokens, i, text) => {
        const sure = whole(tokens, i, text);
        if (sure && sure.to === null) return sure;
        const more = guess(tokens, i, text);
        return more && (!sure || more.last > sure.last) ? more : sure;
    };

    /** A protected whole name in small letters at `i`, unless someone named whole may be written so. */
    const smallAt: Find = (tokens, i, text) => {
        let hit: { o: NameOrder; fit: 1 | 2 } | null = null;
        const { orders, guessed } = get();
        for (const list of [orders, guessed]) {
            for (const o of list.get(tokens[i]!.key)) {
                if (list === guessed && !o.partner) continue;
                if (hit && (o.words.length < hit.o.words.length || hit.fit === 2)) break;
                const fit = smallFit(o, tokens, i, text, formsOf, true);
                if (fit && (!hit || fit > hit.fit)) hit = { o, fit };
            }
        }
        if (!hit) return null;
        const { o, fit } = hit;
        const least = o.partner ? 1 : fit;
        if (kept.orders(tokens[i]!.key).some(k => k.words.length >= o.words.length && smallFit(k, tokens, i, text, formsOf, false) >= least)) return null;
        const last = i + o.words.length - 1;
        return { last, end: tokens[last]!.end, who: o.who.id, to: o.to };
    };

    return {
        whole, any, small: smallAt, keptShort: kept.short, isPlace: placeTest(isName), signs: () => names().signs, longest: () => names().longest,
        maybeList: key => get().borne.has(key),
        listStarts,
        pairs: pairFinder(key => get().borne.get(key), kept.borne, key => get().given.has(key), isName, formsOf, tableOf),
    };
}

/**
 * Whether a text names one of `people` in a way only this file knows: in a list under one surname, in small letters, by
 * a partner's surname or in another language, and nobody of `others` bears it so.
 */
export function otherNameFinder(people: readonly Person[], others: readonly Person[], tree: Parameters<typeof partnerSurnames>[0]): (text: string) => boolean {
    const finder = nameFinder(people.map(src => ({ src, to: '' })), () => others, partnerSurnames(tree), formsOfName);
    const signs = wordSigns(finder.signs, key => finder.signs().has(key));
    return text => {
        if (!signs.in(text)) return false;
        const tokens = nameTokens(text);
        const starts = tokens.some(t => t.cap && finder.maybeList(t.key)) ? finder.listStarts(tokens, text) : null;
        return tokens.some((t, i) => (t.cap && ((!!starts?.[i] && !!finder.pairs(tokens, i, text)) || (finder.any(tokens, i, text)?.to ?? null) !== null))
            || (finder.small(tokens, i, text)?.to ?? null) !== null);
    };
}
