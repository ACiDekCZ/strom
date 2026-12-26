/**
 * Several people under one surname in a text ("Jiří a Kateřina Lhotákovi",
 * "Lhotákovi Jiří, Kateřina a Jan"): each of the protected living among them
 * named as the output names them (living-names.ts), the others as written.
 * The rules are the research's (its gedcom/livingpairs.ts), so both programs
 * leave the same text of the same words.
 *
 * What is told of them is the surname they share: in the plural it is enough
 * that a given name of the list is of someone who bears it. In the singular
 * ("Jiří a Kateřina Lhotáková", "Jiří und Kateřina Lhoták") it must be the
 * person's own form, or that of the one it stands beside ("Jana a Jana
 * Tlumivara" names no Jana Tlumivarová). Rules:
 * - the last two are joined by a word of "and" or "with", or by & + /; the
 *   ones before by the same or a comma;
 * - a name one of the others may bear as written stays, as everywhere in
 *   these texts;
 * - the surname stays with those who stay: "Jiří a Kateřina Lhotákovi" of a
 *   dead Jiří and a living Kateřina is "Jiří Lhoták a K. L.", of a living
 *   Jiří and a dead Kateřina "J. L. a Kateřina Lhotákovi";
 * - a place joined with a given name is no list: "Hrubá Skála a Alžběta" is
 *   not Alžběta Hrubá, "Jiří a Český Brod" not Jiří Brod (`isPlace`).
 */

import { foldWord, nameForms, type NameToken } from './name-words.js';
import type { Person, PersonId } from './types.js';

/** A name of a person: given names, then the surname; `to`, what the file writes (null: it names the person whole). */
export interface BorneName {
    id: PersonId;
    to: string | null;
    sex: Person['gender'];
    given: string[];
    /** The given names folded. */
    keys: string[];
    surname: string[];
    /** Whether the surname as written (folded) can be this very person's, not only the family's. */
    fits: (word: string, key: string) => boolean;
    /** The surname is a partner's: a woman bears it in her own form. */
    partner?: true;
}

/** What is written in place of the words up to `last`: from, to, the text (none: they stay as they are) and whose name it is. */
export interface PairPiece {
    last: number;
    from: number;
    end: number;
    value?: (write: (to: string) => string) => string;
    who?: PersonId;
    /** The surname put after someone who stays (their word as written comes before it). */
    adds?: string;
}

/** The list found: its last word and what is written, by the first word of each piece. */
export interface PairFound {
    last: number;
    pieces: Map<number, PairPiece>;
}

/** The words that join two people — and, with — in small letters with their diacritics (Romanian "și" is no Czech "si"). */
const JOINS = new Set(['a', 'i', 'und', 'and', 'et', 'oraz', 'e', 'ed', 'y', 'og', 'och', 'en', 'és', 'și', 'ja', 'ir', 'un', 's', 'se', 'mit', 'with', 'avec', 'и', 'та', 'і', 'й', 'с']);
const PEOPLE_MAX = 12;
/** At most so many words of one person in the list. */
const WORDS_MAX = 4;
/** What stands beside a name in brackets: a year, a number; of at most so many characters. */
const BRACKET_MAX = 40;
const BRACKET = new RegExp(`^\\s*[([][^()[\\]\\n]{1,${BRACKET_MAX}}[)\\]]`, 'u');
const SPACE = /^(?:[^\S\n]+|[^\S\n]*\n[^\S\n]*)$/u;
const PLURAL = /(?:ovi|ovy|ovych|ovym|ovymi|owie|ow|owom|owych|owym|owymi|ich|ych|imi|ymi|um|om|scy|ccy|dzcy|sti|cti)$/;

/** An adjective as a place name has it (Hrubá, Český, Dolní), and in the cases no given name ends as; one in -ová or -ové is none. */
const ADJECTIVE = /(?:(?<!ov)[áé]|[ýí]|ého|ému|ém|ým)$/iu;

/** The forms a family's surname takes beside those of one person: more of the plural (Lhotákům, Kowalscy, Horští). */
export function familyForms(word: string): Set<string> {
    const n = foldWord(word);
    const forms = nameForms(word);
    const stem = n.length >= 6 && n.endsWith('ova') ? n.slice(0, -3) : /[aeiouy]$/.test(n) ? n.slice(0, -1) : n;
    if (stem.length < 3) return forms;
    // a language without the woman's form: "Jiří und Kateřina Lhoták"
    if (n.endsWith('ova')) forms.add(stem);
    for (const e of ['um', 'om', 'owom', 'owych', 'owym', 'owymi']) forms.add(stem + e);
    if (!/[aiy]$/.test(n)) return forms;
    // an adjective softens its last consonant before the plural's ending
    if (/[sc]k$/.test(stem)) forms.add(`${stem.slice(0, -1)}cy`).add(`${stem.slice(0, -2)}sti`).add(`${stem.slice(0, -2)}cti`);
    else if (/dzk$/.test(stem)) forms.add(`${stem.slice(0, -1)}cy`);
    else if (/ch$/.test(stem)) forms.add(`${stem.slice(0, -2)}si`);
    else if (/[hk]$/.test(stem)) forms.add(`${stem.slice(0, -1)}${stem.endsWith('h') ? 'z' : 'c'}i`);
    return forms;
}

/** A plural in another case than the first: the given names before it are declined too ("Jana a Petra Lhotákových": Jan and Petr). */
const DECLINED = /(?:ych|ym|ymi|ich|imi|um|om|ow)$/;

/**
 * Whether a given name in another form (`key`) can be of a person of this sex: the case forms of Jan and Jana overlap,
 * but "Jany" and "Janou" are only hers, "Janem" and "Janovi" only his.
 */
export function givenFits(name: string, sex: BorneName['sex'], key: string): boolean {
    if (sex === 'male' && /[^aeiouy]$/.test(name)) return !new Set([`${name}y`, `${name}ou`, `${name}e`]).has(key);
    if (sex === 'female' && name.endsWith('a')) return !/(?:em|ovi|uv)$/.test(key);
    return true;
}

/** Whether a surname as written (folded) is a family's plural, and not a surname that only ends so (one in -ych or -ow). */
const isPlural = (key: string, bearers: readonly BorneName[]): boolean => PLURAL.test(key) && !bearers.some((n) => foldWord(n.surname[n.surname.length - 1]!) === key);

/** Whether an adjective and a word beside it (or the adjective itself) are a place. */
export type IsPlace = (adjective: string, other: NameToken) => boolean;

/**
 * Whether an adjective and the word after it, one of them the surname in the singular, are a place ("Hrubá Skála",
 * "Český Brod"): the other word is nobody's given name (`isName`), neither in the tree nor in the lists of given
 * names, and no initial or number of a person.
 */
export const placeTest = (isName: (key: string) => boolean): IsPlace => (adjective, other) =>
    ADJECTIVE.test(adjective.normalize('NFC')) && other.key.length > 1 && !/\p{N}/u.test(other.key) && !isName(other.key);

type FormsOf = (word: string) => ReadonlySet<string>;
/** The names whose surname may begin with a word (folded): by its forms, or by its first letter alone. */
export type NamesBy = (key: string) => readonly BorneName[];

/** One person of the list: their words, and whose name it is. */
interface Member {
    from: number;
    to: number;
    hidden?: BorneName;
    kept?: BorneName;
    exact?: boolean;
    /** Someone's name, but in another form than the person bears it: the list is in another case. */
    declined?: boolean;
}

/** Whose name some words are, and how: 2 as the person bears it, 1 in another form (`table`: of another language). */
interface NameFit {
    name: BorneName;
    fit: 1 | 2;
    table: boolean;
}

/** How the words go on after one: a space, a comma, a word that joins — and the word that comes then. */
interface Next {
    how: 'space' | 'comma' | 'and' | 'end';
    at: number;
    /** Where what stands in brackets after the word ends. */
    bracket?: number;
}

/** The longest of `JOINS` and the letters they begin with: most words of a text are told by these. */
const JOIN_MAX = Math.max(...[...JOINS].map(w => w.length));
const JOIN_FIRST = new Set([...JOINS, 'u'].flatMap(w => [w, w.toLocaleUpperCase(), w.normalize('NFD')]).map(w => w.charCodeAt(0)));

/** Whether the word `k` joins two people. */
function joins(tokens: readonly NameToken[], k: number, text: string): boolean {
    const t = tokens[k]!;
    if (t.raw.length > JOIN_MAX + 1 || !JOIN_FIRST.has(t.raw.charCodeAt(0)) || !(t.raw === 'u' || JOINS.has(t.raw) || JOINS.has(t.raw.normalize('NFC').toLocaleLowerCase()))) return false;
    const after = k + 1 < tokens.length ? text.slice(t.end, tokens[k + 1]!.start) : '';
    // "Prokop se Zuzanou", not the reflexive "se" ("s Prokopem se nikdo nesešel")
    if (t.key === 'se' && !(k + 1 < tokens.length && /(?:em|ou|[iy]m)$/.test(tokens[k + 1]!.key))) return false;
    // the German "u." for "und" — "u" alone is Czech for "at"
    return (t.raw === 'u' ? /^\.\s+$/u : /^\s+$/u).test(after);
}

/**
 * The words a list may begin at: nothing but words with a capital, or in brackets, between them and what joins two
 * people. Few words of a text are, and `pairFinder` need not be asked about the others.
 */
export function listStarts(tokens: readonly NameToken[], text: string): Uint8Array {
    const starts = new Uint8Array(tokens.length);
    const signs = /[&+/]/.test(text);
    const brackets = /[([]/.test(text);
    for (let k = 1; k < tokens.length; k++) {
        // What joins two people stands before a name.
        if (!((tokens[k + 1]?.cap && joins(tokens, k, text)) || (signs && tokens[k]!.cap && /[&+/]/.test(text.slice(tokens[k - 1]!.end, tokens[k]!.start))))) continue;
        for (let j = k - 1; j >= 0 && !starts[j]; j--) {
            if (tokens[j]!.cap) starts[j] = 1;
            else if (!brackets || !/[([]/.test(text.slice(Math.max(0, tokens[j]!.start - BRACKET_MAX - 1), tokens[j]!.start))) break;
        }
    }
    return starts;
}

/**
 * Finds the lists of people under one surname that begin at a word. `tableOf`: the forms of a given name in another
 * language of the registers ("Georgius" of Jiří), a weaker match which says nothing of the list's case. `isName`: whether a
 * word is anybody's given name, in the tree or in the lists of given names.
 */
export function pairFinder(hidden: NamesBy, kept: NamesBy, isGiven: (key: string) => boolean, isName: (key: string) => boolean, formsOf: FormsOf, tableOf: FormsOf): (tokens: readonly NameToken[], i: number, text: string) => PairFound | null {
    const cache = new Map<string, Set<string>>();
    const family = (w: string) => cache.get(w) ?? cache.set(w, familyForms(w)).get(w)!;

    const next = (tokens: readonly NameToken[], k: number, text: string): Next => {
        const none: Next = { how: 'end', at: -1 };
        let j = k + 1;
        if (j >= tokens.length) return none;
        let from = tokens[k]!.end;
        let bracket: number | undefined;
        if (/^\s*[([]/u.test(text.slice(from, tokens[j]!.start))) {
            const m = BRACKET.exec(text.slice(from, from + 80));
            if (!m) return none;
            from = bracket = from + m[0].length;
            while (j < tokens.length && tokens[j]!.start < from) j++;
            if (j >= tokens.length) return none;
        }
        const gap = text.slice(from, tokens[j]!.start);
        const said = bracket !== undefined ? { bracket } : {};
        if (/^\s*[&+/]\s*$/u.test(gap)) return { how: 'and', at: j, ...said };
        const comma = /^\s*,\s*$/u.test(gap);
        if (!comma && !SPACE.test(gap)) return none;
        if (joins(tokens, j, text)) return { how: 'and', at: j + 1, ...said };
        return { how: comma ? 'comma' : 'space', at: j, ...said };
    };

    /** The words with a capital from `i` with nothing but a space between: the last of them, and how it goes on. */
    const run = (tokens: readonly NameToken[], i: number, text: string): { to: number; next: Next } => {
        let to = i;
        let n = next(tokens, to, text);
        while (n.how === 'space' && n.bracket === undefined && tokens[n.at]!.cap && to - i + 1 < WORDS_MAX) n = next(tokens, (to = n.at), text);
        return { to, next: n };
    };

    /** Those of a list whose surname stands at `k` in any form of the family's. */
    const bearers = (list: NamesBy, tokens: readonly NameToken[], k: number, text: string): BorneName[] =>
        list(tokens[k]!.key).filter((n) =>
            n.surname.length > 0 && k + n.surname.length <= tokens.length &&
            n.surname.every((w, x) => tokens[k + x]!.cap && family(w).has(tokens[k + x]!.key) && (x === 0 || /^(?:\s+|[-‐])$/u.test(text.slice(tokens[k + x - 1]!.end, tokens[k + x]!.start)))));

    const allGiven = (tokens: readonly NameToken[], from: number, to: number): boolean => {
        for (let k = from; k <= to; k++) if (!isGiven(tokens[k]!.key)) return false;
        return true;
    };

    const isPlace = placeTest(isName);

    /** Whose of these names the words are: 2 as the person bears it, 1 in another form. */
    const best = (names: readonly BorneName[], tokens: readonly NameToken[], from: number, to: number): NameFit | undefined => {
        let found: NameFit | undefined;
        for (const name of names) {
            let fit: 0 | 1 | 2 = 2;
            let table = false;
            for (let k = from; k <= to && fit; k++) {
                const key = tokens[k]!.key;
                if (name.keys.includes(key)) continue;
                const own = name.given.some((g, x) => formsOf(g).has(key) && givenFits(name.keys[x]!, name.sex, key));
                if (!own && name.given.some(g => tableOf(g).has(key))) table = true;
                fit = own || table ? 1 : 0;
            }
            if (fit && (!found || fit > found.fit || (found.table && !table))) found = { name, fit, table };
            if (found?.fit === 2) break;
        }
        return found;
    };

    /** Whether any word of the list may be the given name of one of these. */
    const anyOf = (living: readonly BorneName[], groups: readonly { from: number; to: number }[], tokens: readonly NameToken[]): boolean =>
        groups.some((g) => {
            for (let k = g.from; k <= g.to; k++) if (best(living, tokens, k, k)) return true;
            return false;
        });

    const member = (living: readonly BorneName[], others: () => readonly BorneName[], tokens: readonly NameToken[], from: number, to: number, last = false, declined = false): Member => {
        let start = from;
        let hit = best(living, tokens, from, to);
        // the one right before the surname: a title before the name, another given name after it
        for (let k = from; last && !hit && k <= to; k++) if ((hit = best(living, tokens, k, k))) start = k;
        const other = best(others(), tokens, from, to);
        const inCase = (f: NameFit | undefined): boolean => f?.fit === 1 && !f.table;
        const said = Math.max(hit?.fit ?? 0, other?.fit ?? 0) === 1 && (inCase(hit) || inCase(other)) ? { declined: true } : {};
        if (hit && !(other && (declined || other.fit >= hit.fit))) return { from: start, to, hidden: hit.name, ...said };
        return { from, to, ...(other ? { kept: other.name, exact: other.fit === 2 } : {}), ...said };
    };

    /**
     * Whose the words of a list are. The surname or one of them in another case puts all in it: "Pavla" beside "Orvalda" may be Pavel
     * as well as Pavla, so a form a name of the others has too is no longer the protected person's before theirs.
     */
    const membersOf = (living: readonly BorneName[], others: () => readonly BorneName[], tokens: readonly NameToken[], groups: readonly { from: number; to: number }[], last: number, surname: string): Member[] => {
        const people = groups.map((g, x) => member(living, others, tokens, g.from, g.to, x === last, DECLINED.test(surname)));
        return people.some((m) => m.declined) ? groups.map((g, x) => member(living, others, tokens, g.from, g.to, x === last, true)) : people;
    };

    const pieceOf = (tokens: readonly NameToken[], m: Member): PairPiece => ({
        last: m.to, from: tokens[m.from]!.start, end: tokens[m.to]!.end, value: (write) => write(m.hidden!.to!), who: m.hidden!.id,
    });

    /** Whether the surname at `k` can be this person's own. */
    const own = (n: BorneName, tokens: readonly NameToken[], k: number): boolean => n.surname.every((w, x) => n.fits(w, tokens[k + x]!.key));
    /** In the singular the surname is of the person it stands beside; of the others where it is theirs too, or that one's. */
    const singular = (people: Member[], beside: Member, tokens: readonly NameToken[], k: number): void => {
        const its = beside.hidden ?? beside.kept;
        if (its && own(its, tokens, k)) return;
        for (const m of people) if (m.hidden && !own(m.hidden, tokens, k)) delete m.hidden;
    };

    const lazy = (list: NamesBy, tokens: readonly NameToken[], k: number, text: string) => {
        let got: BorneName[] | undefined;
        return () => (got ??= bearers(list, tokens, k, text));
    };

    /** "Jiří, Kateřina a Jan Lhotákovi" from its first name. */
    const surnameLast = (tokens: readonly NameToken[], i: number, text: string): PairFound | null => {
        const before: { from: number; to: number }[] = [];
        let joined = false;
        let end: { from: number; to: number; surname: number; apart?: number; living: BorneName[] } | undefined;
        for (let at = i; before.length < PEOPLE_MAX; ) {
            if (!tokens[at]!.cap) return null;
            const r = run(tokens, at, text);
            if (joined) {
                for (let k = at + 1; k <= r.to && !end; k++) {
                    const living = bearers(hidden, tokens, k, text);
                    if (living.length) end = { from: at, to: k - 1, surname: k, living };
                }
                // "Kateřina (1952) Lhotákovi"
                if (!end && r.next.how === 'space' && r.next.bracket !== undefined && tokens[r.next.at]!.cap) {
                    const living = bearers(hidden, tokens, r.next.at, text);
                    if (living.length) end = { from: at, to: r.to, surname: r.next.at, apart: r.next.bracket, living };
                }
                if (end) break;
            }
            // a whole name of somebody else ends the list
            if (r.to > at && !allGiven(tokens, at, r.to)) return null;
            if (r.next.how !== 'comma' && r.next.how !== 'and') return null;
            before.push({ from: at, to: r.to });
            joined = r.next.how === 'and';
            at = r.next.at;
        }
        if (!end || !anyOf(end.living, [...before, end], tokens)) return null;
        const others = lazy(kept, tokens, end.surname, text);
        const last = end.surname + end.living[0]!.surname.length - 1;
        const key = tokens[last]!.key;
        const plural = isPlural(key, end.living);
        const people = membersOf(end.living, others, tokens, [...before, end], before.length, plural ? key : '');
        const one = people[people.length - 1]!;
        const beside = tokens[end.surname - 1]!;
        if (!plural && end.apart === undefined && isPlace(beside.raw, beside)) return null;
        if (!plural) singular(people, one, tokens, end.surname);
        const first = people[0]!;
        // the end of a name begun before ("Karel Novák, Jiří a Kateřina Lhotákovi" read from Novák)
        if (!first.hidden && !first.kept && i > 0 && tokens[i - 1]!.cap && SPACE.test(text.slice(tokens[i - 1]!.end, tokens[i]!.start))) return null;
        if (!people.some((m) => m.hidden)) return null;

        const pieces = new Map<number, PairPiece>();
        for (const m of people) if (m.hidden) pieces.set(m.from, pieceOf(tokens, m));
        if (one.hidden) {
            const stop = tokens[last]!.end;
            if (end.apart === undefined) pieces.set(one.from, { ...pieces.get(one.from)!, last, end: stop });
            else pieces.set(end.surname, { last, from: end.apart, end: stop, value: () => '' });
            // the surname of those who stay goes to the last of them, unless it is written as this person's own alone
            // ("Aldous and Isolde Fairbrook": as his too, in a language without the plural's form)
            const stays = [...people].reverse().find((m) => !m.hidden);
            if (stays && (plural || !own(one.hidden, tokens, end.surname) || (stays.kept && !/(?:ov[aá]|á)$/iu.test(text.slice(tokens[end.surname]!.start, stop).normalize('NFC')) && stays.kept.surname.length === 1 && foldWord(stays.kept.surname[0]!) === key))) {
                const own = stays.kept && stays.exact && !stays.kept.partner && stays.kept.surname.length === 1 ? stays.kept.surname[0]! : text.slice(tokens[end.surname]!.start, stop);
                const t = tokens[stays.to]!;
                pieces.set(stays.to, { last: stays.to, from: t.start, end: t.end, value: (write) => `${t.raw} ${write(own)}`, adds: own });
            }
        }
        return { last, pieces };
    };

    /** "Lhotákovi Jiří a Kateřina", "Lhotákovi: Jiří, Kateřina a Jan" from its surname. */
    const surnameFirst = (tokens: readonly NameToken[], i: number, text: string): PairFound | null => {
        const living = bearers(hidden, tokens, i, text);
        if (!living.length) return null;
        const last = i + living[0]!.surname.length - 1;
        const key = tokens[last]!.key;
        const plural = isPlural(key, living);
        // "Eva Lhotáková, Jitka a Pavel": a name of its own
        if (!plural && i > 0 && tokens[i - 1]!.cap && SPACE.test(text.slice(tokens[i - 1]!.end, tokens[i]!.start))) return null;
        let at = last + 1;
        if (at >= tokens.length) return null;
        const gap = text.slice(tokens[last]!.end, tokens[at]!.start);
        const close = SPACE.test(gap) || /^\s*,\s*$/u.test(gap);
        if (!close && !/^\s*[:(–—-]\s*$/u.test(gap)) return null;
        const groups: { from: number; to: number }[] = [];
        for (let joined = false; ; ) {
            if (groups.length >= PEOPLE_MAX || !tokens[at]!.cap) return null;
            const r = run(tokens, at, text);
            if (r.to > at && !allGiven(tokens, at, r.to)) return null;
            groups.push({ from: at, to: r.to });
            if (joined) break;
            if (r.next.how !== 'comma' && r.next.how !== 'and') return null;
            joined = r.next.how === 'and';
            at = r.next.at;
        }
        if (!anyOf(living, groups, tokens)) return null;
        const beside = tokens[last + 1]!;
        if (!plural && SPACE.test(gap) && living.every((n) => isPlace(n.surname[n.surname.length - 1]!, beside))) return null;
        const others = lazy(kept, tokens, i, text);
        const people = membersOf(living, others, tokens, groups, -1, plural ? key : '');
        if (!plural) singular(people, people[0]!, tokens, i);
        if (!people.some((m) => m.hidden)) return null;
        const pieces = new Map<number, PairPiece>();
        for (const m of people) if (m.hidden) pieces.set(m.from, pieceOf(tokens, m));
        const first = people[0]!;
        if (close && first.hidden && (!plural || people.every((m) => m.hidden))) {
            pieces.set(i, { ...pieces.get(first.from)!, from: tokens[i]!.start });
            pieces.delete(first.from);
        } else pieces.set(i, { last, from: tokens[i]!.start, end: tokens[last]!.end });
        return { last: people[people.length - 1]!.to, pieces };
    };

    return (tokens, i, text) => surnameLast(tokens, i, text) ?? surnameFirst(tokens, i, text);
}
