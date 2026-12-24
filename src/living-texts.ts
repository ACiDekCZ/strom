/**
 * The names of the living in the tree's own texts of a protected output
 * (B078): a note, a story, an event, a witness or a source of a deceased
 * names a living person the way the output does ("a letter by J. L."), not
 * whole. One step of `protectForOutput` over every free text of the people,
 * couples, sources and files; the texts of the research (hypotheses,
 * conflicts) keep their own stricter one (`protectResearchRefs`).
 *
 * The rules, milder than `livingNames` (these texts tell of the deceased):
 * - a whole name (given name and surname in either order, the birth and the
 *   married surname, any case form, a spelling recorded for the person), a
 *   recorded nickname and the research's number (P…) of a protected person:
 *   as the output names them ("…" for the number of one left out);
 * - a name written short ("J. Lhotáková", "Lhotáková J.") or with a name the
 *   tree does not have ("Jitka Marie Lhotáková"): the same;
 * - a given name or a surname alone stays;
 * - a name someone the output names whole may bear as written (a deceased
 *   namesake, "J. Lhotáková" of a deceased Josefa) stays, but for the number;
 * - words of a record (a transcript, a translation, a citation, a source's
 *   title, an excerpt's caption): only the whole name and the number, in
 *   square brackets ("[J. L.]"), so an edit of the record's words shows.
 * What describes a living person without the name stays as it is.
 *
 * The other half is what comes back from a share: a text whose names the
 * share shortened never replaces the tree's own (`restoreSharedTexts`,
 * `keepNamedTexts`).
 */

import type { LifeEvent, Partnership, Person, PersonId, Story, StromData } from './types.js';
import {
    GIVENS_MAX, NAME_GAP, foldWord, hiddenPeople, nameForms, scrubNames, wordsAt, wordsOf,
    type CutOutside, type NameHit, type NameRef, type NameRules, type NameToken,
} from './gift-research-trace.js';
import { nameFormKind } from './name-forms.js';
import { sourceTranslationStart } from './source-translation.js';

// ─── The names in a text ────────────────────────────────────────────────────

/** One way a text writes a person's whole name. */
interface NameOrder {
    who: Person;
    /** What the output writes; null: it names the person whole. */
    to: string | null;
    words: string[];
    /** Which of the words are of the surname (its gender is compared). */
    surname: boolean[];
    /** The word a comma may stand after ("Lhotáková, Jitka": the surname's last); -1: none. */
    comma: number;
}

/** The names a person goes by: given names and surnames, each as its words, and the forms standing for the whole name. */
function namesOf(p: Person): { given: string[][]; surnames: string[][]; whole: string[][]; nicknames: string[][] } {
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
function surnameFits(surname: string, gender: Person['gender'], key: string): boolean {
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

type FormsOf = (word: string) => ReadonlySet<string>;

/** Whether the words `k` and `k + 1` stand together, both capitalised: one name. */
const besideName = (tokens: readonly NameToken[], k: number, text: string): boolean => k >= 0 && k + 1 < tokens.length
    && tokens[k]!.cap && tokens[k + 1]!.cap && /^\s+$/.test(text.slice(tokens[k]!.end, tokens[k + 1]!.start));

/** Whether a name stands at `i`: 2 as the person bears it, 1 in another form, 0 not. */
function orderAt(o: NameOrder, tokens: readonly NameToken[], i: number, text: string, formsOf: FormsOf): 0 | 1 | 2 {
    if (i < 0 || !wordsAt(o.words.map(formsOf), tokens, i, text)) return 0;
    for (let k = 0; k < o.words.length - 1; k++) {
        if (!text.slice(tokens[i + k]!.end, tokens[i + k + 1]!.start).includes(',')) continue;
        // In a list the comma parts two people: "Eva Lhotáková, Jitka", "Lhotáková, Jitka Nováková".
        const last = i + o.words.length - 1;
        if (k !== o.comma || besideName(tokens, i - 1, text) || besideName(tokens, last, text)) return 0;
    }
    if (o.words.every((w, k) => foldWord(w) === tokens[i + k]!.key)) return 2;
    return o.words.every((w, k) => !o.surname[k] || surnameFits(w, o.who.gender, tokens[i + k]!.key)) ? 1 : 0;
}

/** A name written short: given names (the first at least by its initial), then the surname. */
interface ShortName { who: Person; to: string | null; given: string[]; surname: string[] }

function shortNamesOf(who: Person, to: string | null): ShortName[] {
    const { given, surnames } = namesOf(who);
    return given.flatMap(g => surnames.map(s => ({ who, to, given: g, surname: s })));
}

/** An initial with its full stop ("J.", "Ch."). */
const isInitial = (t: NameToken, text: string): boolean => t.cap && text[t.end] === '.' && (t.key.length === 1 || t.key === 'ch');

/** The people named whole by the output, looked up only when a protected name is found (most texts have none). */
interface KeptNames { orders: (key: string) => readonly NameOrder[]; short: (key: string) => readonly ShortName[] }

/**
 * Kept names by the first letter of their first word (a surname's for the
 * short ones): the case forms change only a name's end.
 */
function keptNames(people: () => Iterable<Person>): KeptNames {
    let maps: { orders: Map<string, NameOrder[]>; short: Map<string, ShortName[]> } | null = null;
    const push = <T>(map: Map<string, T[]>, word: string, value: T): void => {
        const k = foldWord(word).charAt(0);
        const list = map.get(k);
        if (list) list.push(value); else map.set(k, [value]);
    };
    const get = (): NonNullable<typeof maps> => {
        if (maps) return maps;
        maps = { orders: new Map(), short: new Map() };
        for (const p of people()) {
            for (const o of ordersOf(p, null)) push(maps.orders, o.words[0]!, o);
            for (const s of shortNamesOf(p, null)) push(maps.short, s.surname[0]!, s);
        }
        return maps;
    };
    return { orders: key => get().orders.get(key.charAt(0)) ?? [], short: key => get().short.get(key.charAt(0)) ?? [] };
}

/** The scrubbers of the tree's own texts: `free` for what someone wrote, `record` for the words of a record. */
export interface TextScrub { free: (text: string) => string; record: (text: string) => string }

/** A person's number in the research (another program's REFN may be any word or number). */
const RESEARCH_NUMBER = /^P\d{1,9}$/;

/**
 * The scrubbers of a protected copy's texts (`data`, `source` before the
 * protection; the rules above); null when the copy names everyone as they
 * are. `outside`: for a cut, the people of the whole tree outside it.
 */
export function livingTextScrub(data: StromData, source: StromData, omittedLabel: string, outside?: CutOutside): TextScrub | null {
    const { refs: allRefs, hidden } = hiddenPeople(data, source, omittedLabel, outside);
    const refs = new Map<string, NameRef>();
    for (const [n, ref] of allRefs) if (RESEARCH_NUMBER.test(n)) refs.set(n, ref);
    if (!hidden.length && !refs.size) return null;

    const cache = new Map<string, Set<string>>();
    const formsOf = (w: string): Set<string> => {
        let f = cache.get(w);
        if (!f) cache.set(w, f = nameForms(w));
        return f;
    };
    const hiddenIds = new Set(hidden.map(h => h.src.id));
    const keptPeople = function* (): Iterable<Person> {
        for (const p of Object.values(data.persons)) if (!p.isPlaceholder && !hiddenIds.has(p.id)) yield p;
        for (const p of outside?.deceased ?? []) if (!p.isPlaceholder && !source.persons[p.id]) yield p;
    };
    const kept = keptNames(keptPeople);

    // The protected names by the forms of their first word, the short ones by those of the surname.
    const orders = new Map<string, NameOrder[]>();
    const short = new Map<string, ShortName[]>();
    const nicknames = new Map<string, { who: PersonId; to: string; words: string[] }[]>();
    const push = <T>(map: Map<string, T[]>, word: string, value: T): void => {
        for (const f of formsOf(word)) {
            const list = map.get(f);
            if (list) list.push(value); else map.set(f, [value]);
        }
    };
    let built = false;
    const build = (): void => {
        built = true;
        const nicks: { who: PersonId; to: string; words: string[] }[] = [];
        const ownWords = new Set<string>();
        for (const { src, to } of hidden) {
            for (const o of ordersOf(src, to)) push(orders, o.words[0]!, o);
            for (const s of shortNamesOf(src, to)) push(short, s.surname[0]!, s);
            for (const w of wordsOf(src.firstName, src.marriedFirstName, src.lastName, src.marriedSurname)) ownWords.add(foldWord(w));
            for (const words of namesOf(src).nicknames) nicks.push({ who: src.id, to, words });
        }
        if (nicks.length) {
            // A nickname that is someone's plain name ("Jitka") is a given name alone: it stays.
            for (const p of keptPeople()) {
                for (const w of wordsOf(p.firstName, p.marriedFirstName, p.lastName, p.marriedSurname, ...(p.nameVariants ?? []))) ownWords.add(foldWord(w));
            }
            for (const n of nicks) if (n.words.length > 1 || !ownWords.has(foldWord(n.words[0]!))) push(nicknames, n.words[0]!, n);
        }
        for (const list of orders.values()) list.sort((a, b) => b.words.length - a.words.length);
    };

    /** The longest protected whole name at `i`, unless someone named whole bears what is written there. */
    const wholeAt = (tokens: readonly NameToken[], i: number, text: string): NameHit | null => {
        let hit: { o: NameOrder; fit: 1 | 2 } | null = null;
        for (const o of orders.get(tokens[i]!.key) ?? []) {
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

    /** A protected name written short at `i`, unless someone named whole may be written so. */
    const shortAt = (tokens: readonly NameToken[], i: number, text: string): NameHit | null => {
        const gap = (k: number): string => text.slice(tokens[k]!.end, tokens[k + 1]!.start);
        const goesOn = (k: number): boolean => k + 1 < tokens.length && tokens[k + 1]!.cap
            && (isInitial(tokens[k]!, text) ? /^\.\s*$/ : /^\s+$/).test(gap(k));
        const surnameAt = (n: ShortName, at: number): boolean => wordsAt(n.surname.map(formsOf), tokens, at, text)
            && n.surname.every((w, k) => surnameFits(w, n.who.gender, tokens[at + k]!.key));
        const givenIs = (n: ShortName, k: number, t: NameToken): boolean => k < n.given.length
            && (isInitial(t, text) ? foldWord(n.given[k]!).startsWith(t.key) : formsOf(n.given[k]!).has(t.key));
        const named = (given: readonly NameToken[], at: number): ShortName | null => {
            const key = tokens[at]!.key;
            const n = short.get(key)?.find(x => givenIs(x, 0, given[0]!) && surnameAt(x, at));
            return n && !kept.short(key).some(x => given.every((t, k) => givenIs(x, k, t)) && surnameAt(x, at)) ? n : null;
        };
        const t = tokens[i]!;
        // "M. J. Lhotáková" is read from its first initial only.
        const inside = i > 0 && isInitial(tokens[i - 1]!, text) && /^\.\s*$/.test(gap(i - 1));
        const given: NameToken[] = [];
        for (let k = i; !inside && given.length < GIVENS_MAX && k < tokens.length; k++) {
            given.push(tokens[k]!);
            if (!goesOn(k)) break;
            const n = given.length > 1 || isInitial(t, text) ? named(given, k + 1) : null;
            if (n) {
                const last = k + n.surname.length;
                return { last, end: tokens[last]!.end, who: n.who.id, to: n.to };
            }
        }
        // The surname first: "Lhotáková J.", "Lhotáková, J. M." – not in a list ("Eva Lhotáková, J. Veselý").
        for (const n of short.get(t.key) ?? []) {
            const at = i + n.surname.length - 1;
            const first = tokens[at + 1];
            if (!first || !isInitial(first, text) || !NAME_GAP.test(gap(at)) || !surnameAt(n, i)) continue;
            if (gap(at).includes(',') && i > 0 && tokens[i - 1]!.cap && /^\.?\s+$/.test(gap(i - 1))) continue;
            const after = [first];
            let last = at + 1;
            for (; after.length < GIVENS_MAX && goesOn(last) && isInitial(tokens[last + 1]!, text); last++) after.push(tokens[last + 1]!);
            const who = named(after, i);
            if (who) return { last, end: tokens[last]!.end + 1, who: who.who.id, to: who.to };
        }
        return null;
    };

    const nicknameAt = (tokens: readonly NameToken[], i: number, text: string): NameHit | null => {
        for (const n of nicknames.get(tokens[i]!.key) ?? []) {
            if (!wordsAt(n.words.map(formsOf), tokens, i, text)) continue;
            const last = i + n.words.length - 1;
            return { last, end: tokens[last]!.end, who: n.who, to: n.to };
        }
        return null;
    };

    const free: NameRules = {
        formsOf, oneStop: true,
        find: (tokens, i, text) => wholeAt(tokens, i, text) ?? shortAt(tokens, i, text) ?? nicknameAt(tokens, i, text),
    };
    const record: NameRules = { formsOf, find: wholeAt, write: to => `[${to}]` };
    const through = (rules: NameRules) => (text: string): string => {
        if (!text) return text;
        if (!built) build();
        return scrubNames(text, rules, refs);
    };
    return { free: through(free), record: through(record) };
}

// ─── The texts of a tree ────────────────────────────────────────────────────

/** What a text is: someone's own words, a record's words, a source's note (its translation is the record's), a list of texts. */
type TextKind = 'free' | 'record' | 'sourceNote' | 'list';

/** A record holding texts: its key (stable across the copies of a tree), whose it is, its text fields. */
interface TextHolder {
    key: string;
    of: { person?: PersonId; source?: string; file?: string };
    obj: Record<string, unknown>;
    fields: Readonly<Record<string, TextKind>>;
}

const PERSON_TEXTS = { notes: 'free', question: 'free', deathCause: 'free', photoOriginalName: 'free' } as const;
const COUPLE_TEXTS = { note: 'free', photoOriginalName: 'free' } as const;
// gedcomValue / gedcomType: the first line of the note as the file wrote it, so they change as the note does.
const EVENT_TEXTS = { note: 'free', customLabel: 'free', cause: 'free', gedcomValue: 'free', gedcomType: 'free' } as const;
const WITNESS_TEXTS = { name: 'free', note: 'free' } as const;
const STORY_TEXTS = { title: 'free', text: 'free', note: 'free', facts: 'list' } as const;
// gedcomAuthor: a line of the note.
const SOURCE_TEXTS = { title: 'record', reference: 'record', transcript: 'record', note: 'sourceNote', gedcomAuthor: 'free' } as const;
const EXCERPT_TEXTS = { caption: 'record' } as const;
const FILE_TEXTS = { title: 'free', note: 'free', name: 'free' } as const;

/** Between the texts of a list in one string: no name goes over it. */
const LIST_SEP = '\u0000';

function readText(h: TextHolder, field: string): string {
    const v = h.obj[field];
    if (typeof v === 'string') return v;
    return h.fields[field] === 'list' && Array.isArray(v) ? v.filter(x => typeof x === 'string').join(LIST_SEP) : '';
}

function writeText(h: TextHolder, field: string, text: string): void {
    if (h.fields[field] === 'list') {
        if (text) h.obj[field] = text.split(LIST_SEP); else delete h.obj[field];
    } else if (text || field === 'text' || field === 'title' && h.of.source) h.obj[field] = text;
    else delete h.obj[field];
}

type TextTree = Pick<StromData, 'persons' | 'partnerships' | 'sources' | 'media'>;

/** Every record of the tree that holds a free text. */
function* textHolders(data: TextTree): Iterable<TextHolder> {
    const bag = (x: object): Record<string, unknown> => x as Record<string, unknown>;
    const story = function* (key: string, of: TextHolder['of'], s: Story | undefined): Iterable<TextHolder> {
        if (!s) return;
        yield { key: `${key}/story`, of, obj: bag(s), fields: STORY_TEXTS };
        if (s.draft) yield { key: `${key}/draft`, of, obj: bag(s.draft), fields: STORY_TEXTS };
    };
    const witnesses = function* (key: string, of: TextHolder['of'], list: LifeEvent['participants']): Iterable<TextHolder> {
        for (const w of list ?? []) yield { key: `${key}/w:${w.id}`, of, obj: bag(w), fields: WITNESS_TEXTS };
    };
    const events = function* (key: string, of: TextHolder['of'], list: Person['events'] | Partnership['events']): Iterable<TextHolder> {
        for (const ev of list ?? []) {
            yield { key: `${key}/e:${ev.id}`, of, obj: bag(ev), fields: EVENT_TEXTS };
            yield* witnesses(`${key}/e:${ev.id}`, of, (ev as LifeEvent).participants);
        }
    };
    for (const p of Object.values(data.persons)) {
        const key = `p:${p.id}`, of = { person: p.id };
        yield { key, of, obj: bag(p), fields: PERSON_TEXTS };
        yield* story(key, of, p.story);
        yield* events(key, of, p.events);
        for (const also of p.alsoChildOf ?? []) yield { key: `${key}/also:${also.partnershipId}`, of, obj: bag(also), fields: { note: 'free' } };
    }
    for (const c of Object.values(data.partnerships)) {
        const first = data.persons[c.person1Id];
        const key = `c:${c.id}`, of = { person: first && !first.isPlaceholder ? c.person1Id : c.person2Id };
        yield { key, of, obj: bag(c), fields: COUPLE_TEXTS };
        yield* story(key, of, c.story);
        yield* events(key, of, c.events);
        yield* witnesses(key, of, c.participants);
    }
    for (const s of Object.values(data.sources ?? {})) {
        yield { key: `s:${s.id}`, of: { source: s.id }, obj: bag(s), fields: SOURCE_TEXTS };
        for (const x of s.excerpts ?? []) yield { key: `s:${s.id}/x:${x.id}`, of: { source: s.id }, obj: bag(x), fields: EXCERPT_TEXTS };
    }
    for (const m of Object.values(data.media ?? {})) yield { key: `m:${m.id}`, of: { file: m.id }, obj: bag(m), fields: FILE_TEXTS };
}

function scrubKind(kind: TextKind, text: string, scrub: TextScrub): string {
    if (kind === 'record') return scrub.record(text);
    if (kind !== 'sourceNote') return scrub.free(text);
    const at = sourceTranslationStart(text);
    return at === null ? scrub.free(text) : scrub.free(text.slice(0, at)) + scrub.record(text.slice(at));
}

/**
 * The step of `protectForOutput` (B078): every free text of `data` names the
 * protected as the copy does (`source`: the tree before the protection).
 * Mutates `data`, a copy; a tree whose texts name nobody protected stays as
 * it is.
 */
export function protectTexts(data: StromData, source: StromData, omittedLabel: string, outside?: () => CutOutside): void {
    const scrub = livingTextScrub(data, source, omittedLabel, outside?.());
    if (!scrub) return;
    for (const h of textHolders(data)) {
        for (const [field, kind] of Object.entries(h.fields)) {
            const was = readText(h, field);
            if (!was) continue;
            const now = scrubKind(kind, was, scrub);
            if (now !== was) writeText(h, field, now);
        }
    }
    // What stands beside the texts for the way back to another program and for the marks of a fact: the same words
    // as the texts, so a mark that held still holds; the other program's own lines go when they name someone.
    const named = (lines: readonly string[]): boolean => lines.some(l => { const plain = l.replace(/\//g, ''); return scrub.free(plain) !== plain; });
    for (const x of [...Object.values(data.persons), ...Object.values(data.partnerships)]) {
        for (const v of Object.values(x.importedValues ?? {})) v.value = scrub.free(v.value);
        for (const c of Object.values(x.confirmed ?? {})) if (c.value) c.value = scrub.free(c.value);
        for (const v of Object.values(x.researchVerify ?? {})) {
            if (v.value) v.value = scrub.free(v.value);
            if (v.txtValue) v.txtValue = scrub.free(v.txtValue);
            if (v.checked?.why) v.checked.why = scrub.free(v.checked.why);
        }
        for (const o of Object.values(x.researchOrigins ?? {})) {
            if (!o.was) continue;
            o.was.value = scrub.free(o.was.value);
            for (const [part, value] of Object.entries(o.was.partValues ?? {})) (o.was.partValues as Record<string, string>)[part] = scrub.free(value);
        }
    }
    for (const x of [...Object.values(data.persons), ...Object.values(data.partnerships), ...Object.values(data.sources ?? {})]) {
        if (!x.gedcomExtra) continue;
        const left = x.gedcomExtra.filter(e => !named(e.lines));
        if (left.length === x.gedcomExtra.length) continue;
        if (left.length) x.gedcomExtra = left; else delete x.gedcomExtra;
    }
    for (const s of Object.values(data.sources ?? {})) {
        if (s.gedcomText && scrub.record(s.gedcomText) !== s.gedcomText) delete s.gedcomText;
    }
    for (const m of Object.values(data.media ?? {})) if (m.original) m.original.name = scrub.free(m.original.name);
}

// ─── A share and back ───────────────────────────────────────────────────────

/** A tree's texts by record and field. */
type TextMap = Map<string, { h: TextHolder; field: string; text: string }>;

function textMap(data: TextTree): TextMap {
    const out: TextMap = new Map();
    for (const h of textHolders(data)) for (const field of Object.keys(h.fields)) out.set(`${h.key}#${field}`, { h, field, text: readText(h, field) });
    return out;
}

/**
 * A text the sender of a change packet did not touch (the same in `base` and
 * `current`, before the protection) goes as the base has it: someone living
 * added since may be named in it, which is no change of the text. Mutates
 * `protectedCurrent`.
 */
export function keepUntouchedTexts(base: StromData, current: StromData, protectedBase: StromData, protectedCurrent: StromData): void {
    const now = textMap(protectedCurrent), before = textMap(protectedBase), raw = textMap(base);
    for (const [key, cur] of textMap(current)) {
        const b = before.get(key), c = now.get(key);
        if (b && c && b.text !== c.text && raw.get(key)?.text === cur.text) writeText(c.h, c.field, b.text);
    }
}

/** The tree protected in each of the ways a share may have been, worked out when first needed. */
export type Protections = readonly (() => StromData)[];

/** What the protections write in place of a tree's text. */
function writtenAs(protections: Protections): (key: string, text: string) => boolean {
    const maps: (TextMap | undefined)[] = protections.map(() => undefined);
    return (key, text) => protections.some((protect, i) => (maps[i] ??= textMap(protect())).get(key)?.text === text);
}

/**
 * The texts of a returned share the relative did not touch, back as the tree
 * shared them: one that says what the share wrote of the original (a name of
 * a living person shortened) takes the original's words, so nothing offers it
 * as a change. Mutates `incoming`; `original` is the tree as it was shared,
 * `protections` that tree protected as the share was.
 */
export function restoreSharedTexts(incoming: StromData, original: StromData, protections: Protections): void {
    const shared = writtenAs(protections);
    const own = textMap(original);
    for (const [key, t] of textMap(incoming)) {
        const was = own.get(key);
        if (was?.text && t.text && was.text !== t.text && shared(key, t.text)) writeText(t.h, t.field, was.text);
    }
}

/** A text kept as the tree has it: whose (a person of the tree), or which source or file; both texts. */
export interface KeptText { id?: PersonId; name?: string; field: 'notes' | 'question' | 'moreInfo'; tree: string; theirs: string }

/**
 * Accept of a change packet over the tree's texts: `out` is the tree after
 * it, `shared` the changed records as the share had them (the packet's
 * `changedBase`). A text the sender did not touch stays as the tree has it
 * (a changed event is taken whole, its texts with the names shortened too);
 * one the sender changed whose own version names a living person stays as
 * well and is returned, for the preview to list. Mutates `out`;
 * `protections` is the tree now in every protection.
 */
export function keepNamedTexts(current: StromData, out: StromData, shared: TextTree, protections: Protections): KeptText[] {
    const after = textMap(out), base = textMap(shared);
    const asIs = writtenAs(protections.slice(0, 1)), asShared = writtenAs(protections);
    const kept: KeptText[] = [];
    for (const [key, own] of textMap(current)) {
        const theirs = after.get(key);
        if (!own.text || !theirs || theirs.text === own.text) continue;
        const was = base.get(key)?.text;
        if (was === own.text) continue; // Shared as it is: the change is taken as ever.
        const untouched = was !== undefined && was === theirs.text;
        if (!untouched && asIs(key, own.text)) continue; // Names nobody living: as ever.
        writeText(theirs.h, theirs.field, own.text);
        if (untouched || asShared(key, theirs.text)) continue;
        const { person, source, file } = own.h.of;
        const name = source ? current.sources?.[source]?.title : file ? current.media?.[file]?.title || current.media?.[file]?.name : undefined;
        const field = own.field === 'note' || own.field === 'notes' ? 'notes' : own.field === 'question' ? 'question' : 'moreInfo';
        kept.push({ ...(person ? { id: person } : {}), ...(name ? { name } : {}), field, tree: own.text, theirs: theirs.text });
    }
    return kept;
}
