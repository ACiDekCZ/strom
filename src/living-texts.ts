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
 * - several people under one surname ("Prokop a Jitka Lhotákovi"): each of the
 *   protected so, the others keep their name and the surname;
 * - a whole name in small letters, a woman's name under her partner's surname
 *   and a given name in another language beside the surname (living-names.ts);
 * - a given name or a surname alone stays;
 * - a name someone the output names whole may bear as written (a deceased
 *   namesake, "J. Lhotáková" of a deceased Josefa) stays, but for the number;
 * - words of a record (a transcript, a translation, a citation, a source's
 *   title, an excerpt's caption): only the whole names and the number, in
 *   square brackets ("[J. L.]"), so an edit of the record's words shows;
 * - a place, an address and a house's name ("at Jitka Lhotáková's"): only the
 *   whole names, as a place is its own key and may be called as someone short;
 *   its key goes with it (living-places.ts). An age as written is a text;
 * - a date written in words ("after the wedding of Jitka Lhotáková") is a text
 *   as a note is; a value the app reads as a date is none and stays.
 * What describes a living person without the name stays as it is.
 *
 * The other half is what comes back from a share: a text whose names the
 * share shortened never replaces the tree's own (`restoreSharedTexts`,
 * `keepNamedTexts`).
 */

import { runToEnd } from './steps.js';
import type { CoupleEvent, LifeEvent, Partnership, Person, PersonId, Story, StromData } from './types.js';
import { GIVENS_MAX, hiddenPeople, scrubNames, type CutOutside, type NameHit, type NameRef, type NameRules } from './gift-research-trace.js';
import { parseFlexDate } from './dates.js';
import { formsOfName, isInitial, nameFinder, namesOf, partnerSurnames, shortNamesOf, surnameFits, type ShortName } from './living-names.js';
import { NAME_GAP, foldWord, wordSigns, wordsAt, wordsOf, type NameToken } from './name-words.js';
import { sourceTranslationStart } from './source-translation.js';
import { factValue, factValueSignature } from './import-origin.js';
import { forEachPlaceFact } from './places.js';
import { houseContext } from './houses.js';
import { keyScrub, movePlaces, placeMoves, placeSpots, setShownPlaces } from './living-places.js';
import { SharedBack, type Sent, type SharedAs } from './shared-place-keys.js';

// ─── The names in a text ────────────────────────────────────────────────────

/** The scrubbers of the tree's own texts: `free` for what someone wrote, `record` for the words of a record, `place` for a place or an address. */
export interface TextScrub { free: (text: string) => string; record: (text: string) => string; place: (text: string) => string }

/** A word written whole in capitals. */
const inCapitals = (raw: string): boolean => /^(?:\p{Lu}\p{M}*){2,}$/u.test(raw);

/** A person's number in the research (another program's REFN may be any word or number). */
const RESEARCH_NUMBER = /^P\d{1,9}$/;

/**
 * The scrubbers of a protected copy's texts (`data`, `source` before the
 * protection; the rules above); null when the copy names everyone as they
 * are. `outside`: for a cut, the people of the whole tree outside it.
 * `before`: as the versions before 3.42 wrote them, without lists of people,
 * small letters and guessed names; only to know the texts of a share sent then.
 */
export function livingTextScrub(data: StromData, source: StromData, omittedLabel: string, outside?: CutOutside, before = false): TextScrub | null {
    const { refs: allRefs, hidden } = hiddenPeople(data, source, omittedLabel, outside);
    const refs = new Map<string, NameRef>();
    for (const [n, ref] of allRefs) if (RESEARCH_NUMBER.test(n)) refs.set(n, ref);
    if (!hidden.length && !refs.size) return null;

    const formsOf = formsOfName;
    const hiddenIds = new Set(hidden.map(h => h.src.id));
    const keptPeople = function* (): Iterable<Person> {
        for (const p of Object.values(data.persons)) if (!p.isPlaceholder && !hiddenIds.has(p.id)) yield p;
        for (const p of outside?.deceased ?? []) if (!p.isPlaceholder && !source.persons[p.id]) yield p;
    };
    const partnersOf = before ? () => [] : partnerSurnames(source, ...(outside?.tree ? [outside.tree] : []));
    const finder = nameFinder(hidden, keptPeople, partnersOf, formsOf);

    // The short names of the protected by the forms of their surname.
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
            for (const s of shortNamesOf(src, to, partnersOf(src.id))) push(short, s.surname[0]!, s);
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
            const n = short.get(key)?.find(x => !(x.partner && isInitial(given[0]!, text)) && givenIs(x, 0, given[0]!) && surnameAt(x, at));
            return n && !finder.keptShort(key).some(x => given.every((t, k) => givenIs(x, k, t)) && surnameAt(x, at)) ? n : null;
        };
        /**
         * "OTA A MALÁ ÚLEHLA": in capitals an "A" with no full stop, before an adjective of a place, is the word
         * "and", not a middle initial. "OTA A ÚLEHLA" can be either and stays a name, as does an "A" before a
         * given name or a protected surname.
         */
        const isAnd = (k: number): boolean => !before && k > i && k + 1 < tokens.length && tokens[k]!.raw === 'A' && !isInitial(tokens[k]!, text)
            && inCapitals(tokens[k - 1]!.raw) && inCapitals(tokens[k + 1]!.raw)
            && !short.has(tokens[k + 1]!.key) && finder.isPlace(tokens[k + 1]!.raw, tokens[k + 1]!);
        const t = tokens[i]!;
        // "M. J. Lhotáková" is read from its first initial only.
        const inside = i > 0 && isInitial(tokens[i - 1]!, text) && /^\.\s*$/.test(gap(i - 1));
        const given: NameToken[] = [];
        for (let k = i; !inside && given.length < GIVENS_MAX && k < tokens.length; k++) {
            given.push(tokens[k]!);
            if (!goesOn(k) || isAnd(k)) break;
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

    const wholeAt = before ? finder.whole : finder.any;
    const signs = wordSigns(function* (): Iterable<string> {
        yield* finder.signs();
        yield* nicknames.keys();
        for (const n of refs.keys()) yield foldWord(n);
    }, key => finder.signs().has(key) || nicknames.has(key), raw => refs.has(raw));
    // The first word of the surname is the sign, a short name has at most GIVENS_MAX given names before it.
    const near = { sign: signs.of, reach: () => Math.max(finder.longest(), GIVENS_MAX + 1) };
    const more = { near, ...(before ? {} : { finder }) };
    const free: NameRules = {
        ...more, formsOf, oneStop: true,
        find: (tokens, i, text) => wholeAt(tokens, i, text) ?? shortAt(tokens, i, text) ?? nicknameAt(tokens, i, text),
    };
    const record: NameRules = { ...more, formsOf, find: wholeAt, write: to => `[${to}]` };
    const through = (rules: NameRules, numbers = refs) => (text: string): string => {
        if (!text) return text;
        if (!built) build();
        return signs.in(text) ? scrubNames(text, rules, numbers) : text;
    };
    // A place says no number of a person by itself ("P12" is a plot): only beside a name.
    const placeRules: NameRules = { ...more, formsOf, oneStop: true, find: wholeAt };
    const named = through(placeRules, new Map()), numbered = through(placeRules);
    const places = new Map<string, string>();
    const place = (text: string): string => {
        // The versions before 3.42 (and the first ones after) sent the places as they are.
        if (!text || before) return text;
        let now = places.get(text);
        if (now === undefined) places.set(text, now = named(text) === text ? text : numbered(text));
        return now;
    };
    return { free: through(free), record: through(record), place };
}

// ─── The texts of a tree ────────────────────────────────────────────────────

/**
 * What a text is: someone's own words, a record's words, a source's note (its translation is the record's), a list
 * of texts, a date's field (a text only when it holds words the app reads no date from), a place or an address.
 */
type TextKind = 'free' | 'record' | 'sourceNote' | 'list' | 'date' | 'place';

/** A record holding texts: its key (stable across the copies of a tree), whose it is, its text fields. */
interface TextHolder {
    key: string;
    of: { person?: PersonId; source?: string; file?: string };
    obj: Record<string, unknown>;
    fields: Readonly<Record<string, TextKind>>;
}

const PERSON_TEXTS = { notes: 'free', question: 'free', deathCause: 'free', photoOriginalName: 'free', birthDate: 'date', deathDate: 'date', photoDate: 'date',
    birthPlace: 'place', birthAddress: 'place', birthAge: 'free', deathPlace: 'place', deathAddress: 'place', deathAge: 'free' } as const;
const COUPLE_TEXTS = { note: 'free', photoOriginalName: 'free', startDate: 'date', endDate: 'date', photoDate: 'date',
    startPlace: 'place', endPlace: 'place', address: 'place' } as const;
// gedcomValue / gedcomType: the first line of the note as the file wrote it, so they change as the note does.
const EVENT_TEXTS = { note: 'free', customLabel: 'free', cause: 'free', gedcomValue: 'free', gedcomType: 'free', date: 'date',
    place: 'place', address: 'place', age: 'free' } as const;
const WITNESS_TEXTS = { name: 'free', note: 'free' } as const;
const STORY_TEXTS = { title: 'free', text: 'free', note: 'free', facts: 'list' } as const;
// gedcomAuthor: a line of the note.
const SOURCE_TEXTS = { title: 'record', reference: 'record', transcript: 'record', repository: 'record', callNumber: 'record', folio: 'record', note: 'sourceNote', gedcomAuthor: 'free', recordDate: 'date' } as const;
const EXCERPT_TEXTS = { caption: 'record' } as const;
const FILE_TEXTS = { title: 'free', note: 'free', name: 'free', date: 'date' } as const;

/** Between the texts of a list in one string: no name goes over it. */
const LIST_SEP = '\u0000';

/** A date's field holding words the app reads no date from ("after the wedding of …"). */
const isDateInWords = (value: string): boolean => /\p{L}/u.test(value) && !parseFlexDate(value);

function readText(h: TextHolder, field: string): string {
    const v = h.obj[field];
    if (h.fields[field] === 'date') return typeof v === 'string' && isDateInWords(v) ? v : '';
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
    // The ages of a couple by the person: each a text of its own.
    const ages = function* (key: string, of: TextHolder['of'], by: Record<string, string> | undefined): Iterable<TextHolder> {
        if (by) yield { key: `${key}/ages`, of, obj: by, fields: Object.fromEntries(Object.keys(by).map(id => [id, 'free' as const])) };
    };
    const events = function* (key: string, of: TextHolder['of'], list: Person['events'] | Partnership['events']): Iterable<TextHolder> {
        for (const ev of list ?? []) {
            yield { key: `${key}/e:${ev.id}`, of, obj: bag(ev), fields: EVENT_TEXTS };
            yield* ages(`${key}/e:${ev.id}`, of, (ev as CoupleEvent).ages);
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
        yield* ages(key, of, c.ages);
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
    if (kind === 'place') return scrub.place(text);
    if (kind !== 'sourceNote') return scrub.free(text);
    const at = sourceTranslationStart(text);
    return at === null ? scrub.free(text) : scrub.free(text.slice(0, at)) + scrub.record(text.slice(at));
}

/** Texts read in one step (protectTextsSteps). */
const TEXTS_A_STEP = 100;

/**
 * What moves the keys of the places and the houses once the texts of `data` are written (living-places.ts); null
 * when no place, address or house of the copy names a protected one. Read before the texts are.
 */
function* placesToMove(data: StromData, source: StromData, scrub: TextScrub): Generator<void, (() => void) | null, void> {
    const texts = new Map<string, { place: string; house?: string }>();
    const read = (tree: StromData): void => forEachPlaceFact(tree, f => {
        if (f.place || f.house) texts.set(`${f.place ?? ''}${LIST_SEP}${f.house ?? ''}`, { place: f.place ?? '', ...(f.house ? { house: f.house } : {}) });
    });
    read(source);
    yield;
    read(data);
    yield;
    const changes = (text: string | undefined): boolean => !!text && scrub.place(text) !== text;
    const keyed = JSON.stringify([data.places, data.placeRefs, data.placeAliases, data.placesMissed, data.placeRecords, data.tableViews, data.qualityDismissed,
        Object.entries(data.houses ?? {}).map(([id, h]) => [id, h.name, h.merged, h.split, h.portraitSource?.credit, h.topViewSource?.credit]),
        (data.personLists ?? []).map(l => [l.rule, l.custom, l.customUnknown])]);
    yield;
    let moves = false, n = 0;
    for (const t of texts.values()) {
        if (++n % TEXTS_A_STEP === 0) yield;
        if (moves = changes(t.place) || changes(t.house)) break;
    }
    yield;
    if (!moves && keyScrub(scrub.place)(keyed) === keyed) return null;
    yield;
    const before = placeSpots(data);
    yield;
    const ctx = houseContext(source);
    return () => movePlaces(data, placeMoves(before, placeSpots(data), scrub.place, texts.values(), ctx));
}

/**
 * The step of `protectForOutput` (B078): every free text of `data` names the
 * protected as the copy does (`source`: the tree before the protection).
 * Mutates `data`, a copy (`before`: `livingTextScrub`); a tree whose texts name nobody protected stays as
 * it is.
 */
export function protectTexts(data: StromData, source: StromData, omittedLabel: string, outside?: () => CutOutside, before = false): void {
    runToEnd(protectTextsSteps(data, source, omittedLabel, outside, before));
}

/** protectTexts in steps (src/steps.ts). */
export function* protectTextsSteps(data: StromData, source: StromData, omittedLabel: string, outside?: () => CutOutside, before = false): Generator<void, void, void> {
    const scrub = livingTextScrub(data, source, omittedLabel, outside?.(), before);
    if (!scrub) return;
    yield;
    setShownPlaces(data, scrub.place);
    // The marks that hold now hold after too: a fact's value as a file or a person said it.
    const facts = [...Object.values(data.persons), ...Object.values(data.partnerships)];
    const holding: (() => void)[] = [];
    const follow = (o: { value?: string }, now: () => string): void => {
        if (!o.value) return;
        const held = o.value === now();
        holding.push(() => { o.value = held ? now() : scrub.free(o.value!); });
    };
    let n = 0;
    for (const x of facts) {
        if (++n % (10 * TEXTS_A_STEP) === 0) yield;
        for (const [key, v] of Object.entries(x.importedValues ?? {})) follow(v, () => factValue(x, key));
        for (const [fact, c] of Object.entries(x.confirmed ?? {})) follow(c, () => factValueSignature(x, fact));
        for (const [fact, v] of Object.entries(x.researchVerify ?? {})) follow(v, () => factValueSignature(x, fact));
    }
    yield;
    const moves = yield* placesToMove(data, source, scrub);
    yield;
    for (const h of textHolders(data)) {
        if (++n % TEXTS_A_STEP === 0) yield;
        for (const [field, kind] of Object.entries(h.fields)) {
            const was = readText(h, field);
            if (!was) continue;
            const now = scrubKind(kind, was, scrub);
            if (now !== was) writeText(h, field, now);
        }
    }
    moves?.();
    yield;
    for (const f of holding) {
        if (++n % TEXTS_A_STEP === 0) yield;
        f();
    }
    // What stands beside the texts for the way back to another program and for the marks of a fact: the same words
    // as the texts, so a mark that held still holds; the other program's own lines go when they name someone.
    const named = (lines: readonly string[]): boolean => lines.some(l => { const plain = l.replace(/\//g, ''); return scrub.free(plain) !== plain; });
    for (const x of facts) {
        if (++n % TEXTS_A_STEP === 0) yield;
        for (const ev of (x.events ?? []) as LifeEvent[]) {
            const was = ev.gedcomAddress;
            if (!was) continue;
            const value = scrub.place(was.value);
            if (value !== was.value || scrub.place(was.lines.join('\n')) !== was.lines.join('\n') || named(was.lines)) delete ev.gedcomAddress;
        }
        // Where the research starts to look for the person's birth: a place too.
        const est = (x as Person).research?.edge?.est;
        if (est?.place) est.place = scrub.place(est.place);
        if (est?.basis) est.basis = scrub.free(est.basis);
        for (const v of Object.values(x.researchVerify ?? {})) {
            if (v.txtValue) v.txtValue = scrub.free(v.txtValue);
            if (v.checked?.why) v.checked.why = scrub.free(v.checked.why);
            if (v.checked?.date && isDateInWords(v.checked.date)) v.checked.date = scrub.free(v.checked.date);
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
    const back: { h: TextHolder; field: string; text: string }[] = [];
    for (const [key, cur] of textMap(current)) {
        const b = before.get(key), c = now.get(key);
        if (b && c && b.text !== c.text && raw.get(key)?.text === cur.text) back.push({ h: c.h, field: c.field, text: b.text });
    }
    const shown = back.some(w => w.h.fields[w.field] === 'place') ? placeSpots(protectedCurrent) : null;
    for (const w of back) writeText(w.h, w.field, w.text);
    if (!shown) return;
    // The keys go with the texts; of two places written alike since, each has what the base's copy says of it, its location as it is now.
    const { houses, media, personLists, placeRefs, placeAliases, placesMissed, placeRecords } = protectedBase;
    const tree: StromData = { ...protectedCurrent, places: current.places, houses, media, personLists, placeRefs, placeAliases, placesMissed, placeRecords };
    new SharedBack(tree, [{ own: placeSpots(protectedCurrent), shown: [shown], copies: [] }]).whole(protectedCurrent);
}

/** The tree protected in each of the ways a share may have been, worked out when first needed. */
export type Protections = readonly ((() => StromData) & { before?: boolean })[];

/** What the protections write in place of a tree's text. */
function writtenAs(protections: Protections): (key: string, text: string) => boolean {
    const maps: (TextMap | undefined)[] = protections.map(() => undefined);
    return (key, text) => protections.some((protect, i) => (maps[i] ??= textMap(protect())).get(key)?.text === text);
}

/**
 * The texts of a returned share the relative did not touch, back as
 * `original` has them: one that says what the share wrote of it (a name of a
 * living person shortened) takes the original's words, so nothing offers it
 * as a change. `protections`: the original protected as the share was.
 * `base`: the share as it was sent; its same text goes back with it, so the
 * two still compare as unchanged, and one the relative rewrote stays there
 * as it was sent. Mutates `incoming` and `base`.
 */
export function restoreTexts(incoming: StromData, original: StromData, protections: Protections, base?: StromData): void {
    const shared = writtenAs(protections);
    const own = textMap(original), sent = base && textMap(base);
    for (const [key, t] of textMap(incoming)) {
        const was = own.get(key);
        if (!was?.text || !t.text || was.text === t.text || !shared(key, t.text)) continue;
        const b = sent?.get(key);
        // What the relative wrote themselves, though it reads as the share would.
        if (sent && b?.text !== t.text) continue;
        writeText(t.h, t.field, was.text);
        if (b) writeText(b.h, b.field, was.text);
    }
}

/**
 * restoreTexts with the locations, the houses, the frames and the lists by a
 * place (shared-place-keys.ts), all as `original` has them. Returns their way
 * back: what it does not take is told there.
 */
export function restoreSharedTexts(incoming: StromData, original: StromData, protections: Protections): SharedBack {
    restoreTexts(incoming, original, protections);
    return restorePlaces(incoming, original, [sharedAs(original, protections)]);
}

/** A tree's places as a share of it wrote them; the versions before wrote them as they are. */
export function sharedAs(original: StromData, protections: Protections): SharedAs {
    const copies = protections.filter(p => !p.before).map(p => p());
    return { own: placeSpots(original), shown: copies.map(placeSpots), copies };
}

export function restorePlaces(incoming: StromData, tree: StromData, shared: readonly SharedAs[], sent: Sent | null = null): SharedBack {
    const back = new SharedBack(tree, shared, sent);
    back.whole(incoming);
    return back;
}

/** A text kept as the tree has it: whose (a person of the tree), or which source or file; both texts. */
export interface KeptText { id?: PersonId; name?: string; field: 'notes' | 'question' | 'moreInfo' | 'birthPlace' | 'deathPlace'; tree: string; theirs: string }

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
        // A date in words the sender replaced by a date: taken as any changed date.
        if (own.h.fields[own.field] === 'date' && !theirs.text && theirs.h.obj[theirs.field]) continue;
        const was = base.get(key)?.text;
        if (was === own.text) continue; // Shared as it is: the change is taken as ever.
        const untouched = was !== undefined && was === theirs.text;
        if (!untouched && asIs(key, own.text)) continue; // Names nobody living: as ever.
        writeText(theirs.h, theirs.field, own.text);
        if (untouched || asShared(key, theirs.text)) continue;
        const { person, source, file } = own.h.of;
        const name = source ? current.sources?.[source]?.title : file ? current.media?.[file]?.title || current.media?.[file]?.name : undefined;
        const field = own.field === 'birthPlace' || own.field === 'deathPlace' ? own.field : own.field === 'note' || own.field === 'notes' ? 'notes' : own.field === 'question' ? 'question' : 'moreInfo';
        kept.push({ ...(person ? { id: person } : {}), ...(name ? { name } : {}), field, tree: own.text, theirs: theirs.text });
    }
    return kept;
}
