/**
 * The diary's "What happened" view of a day (spec 142 story 5, K5.2–K5.7):
 * the day's sessions folded into what was found (new people with their
 * details, details added to known people), what was searched for in vain,
 * what is waiting and the next steps, with the day's counts — for all
 * directions or one. Pure functions over the day as the bridge answered it
 * (`src/research-diary.ts`), no DOM.
 *
 * The headings count the rows drawn (K5.7): a merged or retracted person the
 * tree does not know still counts with its details; nothing is made up.
 *
 * Story 6 (§15, §18, §20, §21): the same over a period of days, narrowed by
 * the filters (direction, kind, archive or place, person) and the search;
 * the sources and stories come from the research's changes until the diary
 * says them (D2); "By person" folds the same into one row per person; the
 * chips' numbers are worked out at the other filters.
 */

import { getCurrentLanguage, strings } from './strings.js';
import type {
    DiaryAwaits, DiaryDay, DiaryEntry, DiaryFact, DiaryHouse, DiaryHouseFact, DiaryLine, DiarySearch, DiaryWho,
} from './research-diary.js';
import { DIARY_HOUSE_NOT_FOUND } from './research-diary.js';
import { matchDoc, tokenize, type SearchToken } from './section-search-match.js';
import { foldSearch2 } from './fulltext/fulltext-fold.js';
import { researchPersonRef } from './verify.js';
import { gedcomDateWhole } from './gedcom-date-read.js';
import { formatFlexDate } from './dates.js';

/** The filter's choice: all directions, the sessions without one, or one (G…). */
export type DiaryLinePick = 'all' | 'none' | string;

/** A detail with where it was found ('' = not said) and the day of its session. */
export interface FoundFact { fact: DiaryFact; where: string; day?: string }
/** A new person of the day with its details; `where`: said once for all of them ('' = at each detail, or none). */
export interface FoundPerson { who: DiaryWho; facts: FoundFact[]; where: string }
/** A known person (or a family, F…, with its partners once the research says them: Q4) with the details added that day. */
export interface FoundOwner { owner: string; name: string; family: boolean; facts: FoundFact[]; where: string; partners?: DiaryWho[] }
/** One question searched in vain (the same question in the same book merged: `times`). */
/** A house item a session wrote (spec 145 T11), with where it was found and the day of its session. */
export interface FoundHouseFact { fact: DiaryHouseFact; where: string; day?: string }
/** A house with the items written to it; `where`: said once for all of them ('' = at each item, or none). */
export interface FoundHouse { house: DiaryHouse; facts: FoundHouseFact[]; where: string }
export interface VainSearch { first: DiarySearch; times: number; pages: string[]; years: string[]; unclear: boolean }
/** One task (or session without one) waiting; `images`: for images; `awaits`: what exactly, once the research says it (Q2). */
export interface WaitingTask { key: string; taskId?: string; what: string; images: boolean; awaits?: DiaryAwaits }
export interface NextStep { line: DiaryLine | null; next: string }
export interface DiaryCounts {
    sessions: number; tasksDone: number; tasksParked: number; persons: number; facts: number;
    costUsd?: number; costPartial: boolean; readersUsd?: number;
}
export interface DiaryFound {
    persons: FoundPerson[]; known: FoundOwner[]; vain: VainSearch[]; waiting: WaitingTask[];
    next: NextStep[]; counts: DiaryCounts;
}

/** The sessions of a day for the filter's choice (all; none: without a direction; G…: that one). */
export function diaryEntriesOf(day: DiaryDay, pick: DiaryLinePick): DiaryEntry[] {
    if (pick === 'all') return day.entries;
    if (pick === 'none') return day.entries.filter(e => e.line === null);
    return day.entries.filter(e => e.line?.id === pick);
}

/** Where a detail was found: book · archive · image (once the research says it), else its record's title, else ''. */
export function foundWhere(f: Pick<DiaryFact, 'where' | 'source'>): string {
    const w = f.where;
    if (w) {
        const image = w.image ? strings.live.diary.image(w.image) : w.folio ?? '';
        const said = [w.book, w.archive, image].filter(Boolean).join(' · ');
        if (said) return said;
    }
    return f.source ?? '';
}

/** The one "where" all details share ('' when they differ or one has none). */
function sharedWhere(facts: readonly { where: string }[]): string {
    const first = facts[0]?.where ?? '';
    return first && facts.every(f => f.where === first) ? first : '';
}

const vainKey = (q: DiarySearch): string => `${q.question.trim().replace(/\s+/g, ' ').toLocaleLowerCase()}\n${q.book ?? ''}`;

/** A session without a task named by its summary's first sentence ('' = nothing to name it by). */
function firstSentence(text: string | undefined): string {
    if (!text) return '';
    return text.match(/^.+?[.!?](\s|$)/)?.[0]?.trim() ?? text;
}

/** How each task ended: its last session's outcome (by start) among `entries` (all of the day or period). */
function lastOutcomes(entries: readonly DiaryEntry[]): Map<string, string | undefined> {
    const last = new Map<string, DiaryEntry>();
    for (const e of entries) {
        const id = e.task?.id;
        if (!id) continue;
        const was = last.get(id);
        if (!was || was.started <= e.started) last.set(id, e);
    }
    return new Map([...last].map(([id, e]) => [id, e.task?.outcome]));
}

const finished = (o: string | undefined): boolean => o === 'done' || o === 'dropped';

/** The directions of the sessions in the data's order, "no direction" last. */
function lineOrder(entries: readonly DiaryEntry[]): { line: DiaryLine | null; entries: DiaryEntry[] }[] {
    const groups: { key: string; line: DiaryLine | null; entries: DiaryEntry[] }[] = [];
    for (const e of entries) {
        const key = e.line?.id ?? '';
        let g = groups.find(x => x.key === key);
        if (!g) {
            g = { key, line: e.line, entries: [] };
            groups.push(g);
        }
        g.entries.push(e);
    }
    const none = groups.findIndex(g => g.key === '');
    if (none >= 0 && none < groups.length - 1) groups.push(...groups.splice(none, 1));
    return groups;
}

// ==================== VIEWS, FILTERS, SEARCH (story 6) ====================

/** The diary's four views (§18). */
export type DiaryView = 'found' | 'persons' | 'sessions' | 'changes';
export const DIARY_VIEWS: readonly DiaryView[] = ['found', 'persons', 'sessions', 'changes'];
/**
 * What a kind chip picks (§20): people (new people and details), houses (their items, spec 145 T11; only where the
 * research says houses), sources, stories, searched in vain, waiting (with Next).
 */
export type DiaryKind = 'persons' | 'houses' | 'sources' | 'stories' | 'vain' | 'waiting';
export const DIARY_KINDS: readonly DiaryKind[] = ['persons', 'houses', 'sources', 'stories', 'vain', 'waiting'];
/** An archive (of a search), a book (of a search) or a place (in a detail). */
/** An archive, a book or a place of the filter: `id` (R…, B…; Q1) is its key where the research says it, `name` is shown. */
export type DiaryPlace = { kind: 'archive' | 'book' | 'place'; name: string; id?: string };
/**
 * The filters of the diary: direction, kinds (none: all), archive or place, person (P…, F…) or house (A…).
 * `houses`: the research says houses (feature `diary.houses`, spec 145 T11); without it no house is shown.
 */
export interface DiaryFilters { line: DiaryLinePick; kinds: DiaryKind[]; place?: DiaryPlace; person?: string; houses?: boolean }
/**
 * A change of the research as the diary takes it (its people by their research ids, its direction G… or null);
 * a source or story a session added (D2) is one too, with its `id` (S…; a story's owner).
 */
export interface DiaryChangeIn {
    text: string; at: string; kind: 'persons' | 'sources' | 'stories' | 'other'; personRefs: string[]; line: string | null;
    id?: string;
    /** The houses (A…) a story is about (spec 145 T11). */
    houseRefs?: string[];
}

/** No filter: all directions, every kind. */
export const NO_DIARY_FILTERS: Readonly<DiaryFilters> = Object.freeze({ line: 'all', kinds: [] });

/** A house's record of the research (A…): the person filter's key may be one (spec 145 T11). */
export const isDiaryHouseId = (id: string | undefined): boolean => !!id && /^A\d{1,9}$/.test(id);

/** Some filter is on (a direction other than All counts; the search does not). */
export function diaryFiltersOn(f: DiaryFilters): boolean {
    return f.line !== 'all' || f.kinds.length > 0 || !!f.place || !!f.person;
}

/** "What happened" over a period: also the sources and stories, and the day each person or family was first found on. */
export type DiaryFoundOf = DiaryFound & {
    /** The houses with items written to them (spec 145 T11): most items first, then by name. */
    houses: FoundHouse[];
    sources: DiaryChangeIn[];
    stories: DiaryChangeIn[];
    /** P…/F… → the day of its first detail (a new person without details: the day it was named). */
    firstDay: Map<string, string>;
};

/** A row of "By person": a person (or a family, F…) with all its items of the period. */
export interface DiaryPersonRow {
    who: DiaryWho | null;
    family: boolean;
    /** A family's partners as links (Q4); none: its name alone. */
    partners?: DiaryWho[];
    isNew: boolean;
    facts: FoundFact[];
    sources: DiaryChangeIn[];
    /** The stories naming the person (they have no row of their own). */
    stories: DiaryChangeIn[];
    vain: VainSearch[];
    waiting: WaitingTask[];
}
/** A house's row of By person (spec 145 T11): its items, its stories, searches in vain and waiting tasks of its sessions. */
export interface DiaryHouseRow {
    house: DiaryHouse;
    facts: FoundHouseFact[];
    stories: DiaryChangeIn[];
    vain: VainSearch[];
    waiting: WaitingTask[];
}
export interface DiaryByPerson {
    persons: DiaryPersonRow[];
    /** The houses as a group of their own (spec 145 T11): what is about a house and no person. */
    houses: DiaryHouseRow[];
    none: { sources: DiaryChangeIn[]; stories: DiaryChangeIn[]; vain: VainSearch[]; waiting: WaitingTask[] };
}

export interface DiaryFilterCounts {
    kinds: Record<DiaryKind, number>;
    /** Each direction of the period ('none': the sessions or changes without one, name ''), at the other filters. */
    lines: { key: string; name: string; n: number }[];
    /** Archives, books and places of the period, at the other filters. */
    places: { place: DiaryPlace; n: number }[];
}

// ---------- the search ----------

type Hit = (text: string) => boolean;
const ALWAYS: Hit = () => true;
const hits = new Map<string, Hit>();

/**
 * The diary's search (§21): every word typed must be in the item's text (any order), without regard to case
 * and diacritics (`tokenize`, as the sections' searches); a long word forgives its last letter. Numbers are
 * plain text here (the diary says no ids). The same function for the same text (the views' memo keeps).
 */
export function diaryHit(query: string): Hit {
    const was = hits.get(query);
    if (was) return was;
    const toks: SearchToken[] = tokenize(query).map(t => (t.k === 'n' || t.k === 's' ? t : { k: 's', t: t.t }));
    const hit: Hit = toks.length === 0 ? ALWAYS : (text: string) => matchDoc({ hay: foldSearch2(text) }, toks) !== null;
    if (hits.size >= 20) hits.delete(hits.keys().next().value as string);
    hits.set(query, hit);
    return hit;
}

/** The search is on (a text with words). */
const searching = (hit: Hit | undefined): hit is Hit => !!hit && hit !== ALWAYS;

// ---------- what is searched ----------

const join = (parts: (string | undefined)[]): string => parts.filter(Boolean).join(' ');

/**
 * A detail's date as the language writes it ("14 MAR 1868" → "14. 3. 1868" in Czech): the research gives the date of its
 * tree (GEDCOM); a date read only in part or a phrase stays as the research wrote it.
 */
export function diaryFactDate(date: string | undefined): string {
    if (!date) return '';
    const whole = gedcomDateWhole(date);
    return (whole && formatFlexDate(whole)) || date;
}

/**
 * What a detail is (birth, occupation…) as the language writes it: the research's own label (an event with its TYPE),
 * else the kind's word (an event without a label is "event", never the tag), else an unknown tag in small letters.
 */
export function diaryFactKind(f: { kind: string; label?: string }): string {
    const kinds = strings.research.changeWords.facts as Record<string, string>;
    return f.label || kinds[f.kind] || f.kind.toLocaleLowerCase(getCurrentLanguage());
}

function factWords(f: DiaryFact): string {
    const facts = strings.research.changeWords.facts as Record<string, string>;
    const shown = diaryFactDate(f.date);
    return join([f.label, facts[f.kind], f.kind, f.date, shown !== f.date ? shown : undefined, f.place, f.value, foundWhere(f)]);
}

/** What a house item is (spec 145 T11) as the language says it ("holder", "house number"…). */
export function diaryHouseFactKind(f: Pick<DiaryHouseFact, 'kind'>): string {
    return strings.live.diary.houseKind[f.kind] ?? strings.live.diary.houseKind.unknown;
}

function houseWords(f: DiaryHouseFact): string {
    return join([diaryHouseFactKind(f), f.text, foundWhere(f)]);
}

function searchWords(q: DiarySearch): string {
    const method = q.method ? (strings.live.diary.method as Record<string, string>)[q.method] : '';
    return join([q.question, q.book, q.archive, method, q.years, q.pages]);
}

// ---------- the period's people ----------

/** Names and years of everyone the period names (new people, about, owners of details). */
interface Named { names: Map<string, string>; years: Map<string, string> }

function namedIn(entries: readonly DiaryEntry[]): Named {
    const names = new Map<string, string>();
    const years = new Map<string, string>();
    const note = (w: DiaryWho): void => {
        if (!names.has(w.id)) names.set(w.id, w.name);
        if (w.years && !years.has(w.id)) years.set(w.id, w.years);
    };
    for (const e of entries) {
        e.persons.forEach(note);
        e.about.forEach(note);
        for (const f of e.facts) f.partners?.forEach(note);
    }
    for (const e of entries) {
        for (const f of e.facts) if (f.name && !names.has(f.owner)) names.set(f.owner, f.name);
    }
    return { names, years };
}

/** The houses' names the period says (A… → name; the list's name a session gives first, else an item's). */
/** The records of whole towns (their frames) the sessions name, never a house's page. */
function townsIn(entries: readonly DiaryEntry[]): Set<string> {
    return new Set(entries.flatMap(e => (e.houses ?? []).filter(h => h.town).map(h => h.id)));
}

function houseNamesIn(entries: readonly DiaryEntry[]): Map<string, string> {
    const names = new Map<string, string>();
    for (const e of entries) for (const h of e.houses ?? []) if (!names.has(h.id)) names.set(h.id, h.name);
    for (const e of entries) for (const f of e.houseFacts ?? []) if (f.name && !names.has(f.house)) names.set(f.house, f.name);
    return names;
}

// ---------- one filter context ----------

interface Ctx {
    pick: DiaryLinePick;
    kinds: Set<DiaryKind> | null;
    place: DiaryPlace | null;
    placeFold: string;
    person: string | null;
    personFold: string;
    hit: Hit | undefined;
    named: Named;
    /** Houses are shown (spec 145 T11, feature `diary.houses`) and their names. */
    houses: boolean;
    houseNames: Map<string, string>;
    towns: Set<string>;
    /** Only the direction is chosen (the counts are the days' or the direction's own). */
    plain: boolean;
}

function ctxOf(f: DiaryFilters, entries: readonly DiaryEntry[], hit: Hit | undefined): Ctx {
    const named = namedIn(entries);
    const person = f.person || null;
    const houses = !!f.houses;
    const kinds = f.kinds.length > 0 ? new Set(f.kinds) : null;
    const h = searching(hit) ? hit : undefined;
    return {
        pick: f.line, kinds, place: f.place ?? null, placeFold: f.place ? foldSearch2(f.place.name) : '',
        person, personFold: person && !isDiaryHouseId(person) ? foldSearch2(named.names.get(person) ?? '') : '',
        hit: h, named, houses, houseNames: houses ? houseNamesIn(entries) : new Map(), towns: houses ? townsIn(entries) : new Set(), plain: !kinds && !f.place && !person && !h,
    };
}

const kindOn = (c: Ctx, k: DiaryKind): boolean => !c.kinds || c.kinds.has(k);
const hitOn = (c: Ctx, text: string): boolean => !c.hit || c.hit(text);
const lineOn = (pick: DiaryLinePick, line: string | null): boolean =>
    pick === 'all' || (pick === 'none' ? line === null : line === pick);

/** A family holds the person: one of its partners (Q4), else (an older research) its name "A & B" by name. */
function familyHolds(c: Ctx, f: DiaryFact): boolean {
    if (f.partners) return f.partners.some(w => w.id === c.person);
    return !!c.personFold && f.name.split('&').some(part => foldSearch2(part) === c.personFold);
}

function factPersonOn(c: Ctx, f: DiaryFact): boolean {
    if (!c.person) return true;
    return f.owner === c.person || (f.owner.startsWith('F') && familyHolds(c, f));
}

/** An archive or a book of the filter: by its id where both say one (Q1), else by name. */
const placeIs = (p: DiaryPlace, name: string | undefined, id: string | undefined): boolean =>
    p.id ? id === p.id : !!name && name === p.name;

function factPlaceOn(c: Ctx, f: DiaryFact): boolean {
    if (!c.place) return true;
    switch (c.place.kind) {
        case 'archive': return placeIs(c.place, f.where?.archive, f.where?.archiveId);
        case 'book': return placeIs(c.place, f.where?.book, f.where?.bookId);
        default: return !!f.place && foldSearch2(f.place).includes(c.placeFold);
    }
}

/** The text a detail is searched by: its owner's name and years, then the detail. */
function factText(c: Ctx, f: DiaryFact): string {
    return join([c.named.names.get(f.owner), f.name, c.named.years.get(f.owner), factWords(f)]);
}

function factOn(c: Ctx, f: DiaryFact): boolean {
    return kindOn(c, 'persons') && factPersonOn(c, f) && factPlaceOn(c, f) && hitOn(c, factText(c, f));
}

/** A new person kept: by a detail of it kept, else (no place chosen) by its own name and years. */
function personOn(c: Ctx, w: DiaryWho, facts: readonly FoundFact[]): boolean {
    if (!kindOn(c, 'persons')) return false;
    if (c.person && w.id !== c.person) return false;
    if (facts.length > 0) return true;
    if (c.place) return false;
    return hitOn(c, join([w.name, w.years]));
}

const aboutOn = (c: Ctx, e: DiaryEntry): boolean =>
    !c.person || e.about.some(w => w.id === c.person) || (c.houses && !!e.houses?.some(h => h.id === c.person));

/** A house's name as the period says it (else the item's, else its record). */
const houseNameOf = (c: Ctx, id: string, fallback = ''): string => c.houseNames.get(id) || fallback || id;

/** A house item's archive or book (by its source), or its house's name holding the place (a town). */
function housePlaceOn(c: Ctx, f: DiaryHouseFact): boolean {
    if (!c.place) return true;
    switch (c.place.kind) {
        case 'archive': return placeIs(c.place, f.where?.archive, f.where?.archiveId);
        case 'book': return placeIs(c.place, f.where?.book, f.where?.bookId);
        default: return foldSearch2(houseNameOf(c, f.house, f.name)).includes(c.placeFold);
    }
}

/** A house item kept (spec 145 T11): houses shown, the kind Houses, the house chosen, its place, the search. */
function houseFactOn(c: Ctx, f: DiaryHouseFact): boolean {
    return c.houses && kindOn(c, 'houses') && (!c.person || f.house === c.person) && housePlaceOn(c, f)
        && hitOn(c, join([houseNameOf(c, f.house, f.name), houseWords(f)]));
}

/** A session's house (what it was about) kept by the kind, the house chosen, a place in its name, the search. */
function houseOn(c: Ctx, h: DiaryHouse): boolean {
    if (!c.houses || !kindOn(c, 'houses') || (c.person && h.id !== c.person)) return false;
    if (c.place && (c.place.kind !== 'place' || !foldSearch2(h.name).includes(c.placeFold))) return false;
    return hitOn(c, h.name);
}

function searchPlaceOn(c: Ctx, q: DiarySearch): boolean {
    if (!c.place) return true;
    if (c.place.kind === 'archive') return placeIs(c.place, q.archive, q.archiveId);
    if (c.place.kind === 'book') return placeIs(c.place, q.book, q.bookId);
    return false;
}

const isVain = (q: DiarySearch): boolean => q.result === 'negative' || q.result === 'inconclusive';

/** A search kept: one in vain under "in vain"; any other only without a kind chosen (a session's search, §9). */
function searchOn(c: Ctx, e: DiaryEntry, q: DiarySearch, vainOnly: boolean): boolean {
    const vain = isVain(q);
    if (vainOnly && !vain) return false;
    if (vain ? !kindOn(c, 'vain') : !!c.kinds) return false;
    return aboutOn(c, e) && searchPlaceOn(c, q) && hitOn(c, searchWords(q));
}

/** Waiting and Next go with the session's people; neither has an archive or a place. */
const waitOn = (c: Ctx, e: DiaryEntry, text: string): boolean =>
    kindOn(c, 'waiting') && aboutOn(c, e) && !c.place && hitOn(c, text);

const isWaiting = (e: DiaryEntry): boolean => e.result === 'waiting-images' || e.task?.outcome === 'waiting';

function changeOn(c: Ctx, ch: DiaryChangeIn): boolean {
    if (!lineOn(c.pick, ch.line)) return false;
    // Houses chosen keep a change about a house besides its own kind (a story of a house; 1209), where houses are shown.
    const house = c.houses && !!c.kinds?.has('houses') && (ch.houseRefs?.length ?? 0) > 0;
    if (c.kinds && !house && (ch.kind === 'other' || !c.kinds.has(ch.kind))) return false;
    // A house chosen keeps the stories about it (spec 145 T11).
    if (c.person && !ch.personRefs.includes(c.person) && !ch.houseRefs?.includes(c.person)) return false;
    if (c.place && !foldSearch2(ch.text).includes(c.placeFold)) return false;
    return hitOn(c, ch.text);
}

/**
 * A session that has something the filters keep (§9): a new person or detail, a search, or (unless its
 * task was finished) waiting or its next step.
 */
function entryOn(c: Ctx, e: DiaryEntry, factsOf: ReadonlyMap<string, readonly FoundFact[]>, outcomes: Map<string, string | undefined>): boolean {
    if (c.plain) return true;
    if (e.facts.some(f => factOn(c, f))) return true;
    if (e.persons.some(w => personOn(c, w, factsOf.get(w.id) ?? []))) return true;
    if (c.houses && ((e.houseFacts ?? []).some(f => houseFactOn(c, f)) || (e.houses ?? []).some(h => houseOn(c, h)))) return true;
    if (e.searches.some(q => searchOn(c, e, q, false))) return true;
    const open = !(e.task?.id && finished(outcomes.get(e.task.id)));
    if (open && isWaiting(e) && waitOn(c, e, e.task?.what || firstSentence(e.summary))) return true;
    return open && !!e.next && waitOn(c, e, e.next);
}

// ---------- the period's sessions ----------

interface Dated { day: string; e: DiaryEntry }

/** The sessions of the period oldest day first (all, and of the direction chosen), each in the data's order. */
function datedOf(days: readonly DiaryDay[], pick: DiaryLinePick): { all: Dated[]; picked: Dated[]; chrono: DiaryDay[] } {
    const chrono = [...days].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
    const all: Dated[] = [];
    const picked: Dated[] = [];
    for (const d of chrono) {
        for (const e of d.entries) all.push({ day: d.day, e });
        for (const e of diaryEntriesOf(d, pick)) picked.push({ day: d.day, e });
    }
    return { all, picked, chrono };
}

/** The counts of the sessions kept (a direction or any other filter, §6). */
function countsOfEntries(entries: readonly DiaryEntry[], persons: number, facts: number): DiaryCounts {
    const done = new Set<string>();
    const parked = new Set<string>();
    let cost: number | undefined;
    let partial = false;
    let readers: number | undefined;
    for (const e of entries) {
        if (e.task?.outcome === 'done') done.add(e.task.id);
        if (e.task?.outcome === 'parked') parked.add(e.task.id);
        if (e.costUsd !== undefined) cost = (cost ?? 0) + e.costUsd;
        if (e.costPartial || e.costUsd === undefined) partial = true;
        if (e.readersUsd !== undefined) readers = (readers ?? 0) + e.readersUsd;
    }
    return {
        sessions: entries.length, tasksDone: done.size, tasksParked: parked.size, persons, facts,
        ...(cost !== undefined ? { costUsd: cost } : {}),
        costPartial: cost !== undefined && partial,
        ...(readers !== undefined ? { readersUsd: readers } : {}),
    };
}

/** All directions, no other filter: the days' own numbers, summed over the period. */
function countsOfDays(days: readonly DiaryDay[], persons: number, facts: number): DiaryCounts {
    let cost: number | undefined;
    let partial = false;
    let readers: number | undefined;
    let sessions = 0;
    let done = 0;
    let parked = 0;
    for (const d of days) {
        sessions += d.sessions;
        done += d.tasksDone;
        parked += d.tasksParked;
        if (d.costUsd !== undefined) cost = (cost ?? 0) + d.costUsd;
        if (d.costPartial || d.costUsd === undefined) partial = true;
        if (d.readersUsd !== undefined) readers = (readers ?? 0) + d.readersUsd;
    }
    return {
        sessions, tasksDone: done, tasksParked: parked, persons, facts,
        ...(cost !== undefined ? { costUsd: cost } : {}),
        // One day: as it says; more: also when one of them said no cost.
        costPartial: days.length === 1 ? !!days[0].costPartial : cost !== undefined && partial,
        ...(readers !== undefined ? { readersUsd: readers } : {}),
    };
}

function mergeVain(list: VainSearch[], index: Map<string, VainSearch>, q: DiarySearch): void {
    const key = vainKey(q);
    let v = index.get(key);
    if (!v) {
        v = { first: q, times: 0, pages: [], years: [], unclear: true };
        index.set(key, v);
        list.push(v);
    }
    v.times++;
    if (q.pages && !v.pages.includes(q.pages)) v.pages.push(q.pages);
    if (q.years && !v.years.includes(q.years)) v.years.push(q.years);
    if (q.result === 'negative') v.unclear = false;
}

interface WaitingAt { task: WaitingTask; about: DiaryWho[]; houses: DiaryHouse[] }

/** Waiting: one row per task (a session without one: its own), unless the task was finished later; with its sessions' people. */
function waitingOf(c: Ctx, picked: readonly Dated[], outcomes: Map<string, string | undefined>): WaitingAt[] {
    const out: WaitingAt[] = [];
    const of = new Map<string, WaitingAt>();
    for (const { e } of picked) {
        if (!isWaiting(e)) continue;
        const taskId = e.task?.id;
        if (taskId && finished(outcomes.get(taskId))) continue;
        const what = e.task?.what || firstSentence(e.summary);
        if (!waitOn(c, e, what)) continue;
        const key = taskId ?? `session:${e.id || e.started}`;
        const images = e.result === 'waiting-images';
        // What it waits for: as its latest waiting session says (Q2).
        const awaits = e.task?.awaits;
        const was = of.get(key);
        if (was) {
            was.task.images = images;
            if (awaits) was.task.awaits = awaits;
            else delete was.task.awaits;
            for (const w of e.about) if (!was.about.some(x => x.id === w.id)) was.about.push(w);
            for (const h of e.houses ?? []) if (!was.houses.some(x => x.id === h.id)) was.houses.push(h);
            continue;
        }
        const row: WaitingAt = {
            task: { key, ...(taskId ? { taskId } : {}), what, images, ...(awaits ? { awaits } : {}) }, about: [...e.about], houses: [...(e.houses ?? [])],
        };
        of.set(key, row);
        out.push(row);
    }
    return out;
}

const addedMemo = new WeakMap<DiaryEntry, DiaryChangeIn[]>();

/**
 * What a session added (D2) as the diary's changes: each source (its people: the owners of the session's details
 * resting on it, else the session's people) and each story (its people: whom it tells of, else its owner).
 */
function addedBy(e: DiaryEntry): DiaryChangeIn[] {
    let out = addedMemo.get(e);
    if (out) return out;
    const at = e.ended ?? e.started;
    const line = e.line?.id ?? null;
    const refsOf = (ids: readonly string[]): string[] => [...new Set(ids.filter(id => id.startsWith('P')))];
    const citing = (source: string): string[] => refsOf(e.facts.filter(f => f.where?.source === source)
        .flatMap(f => (f.owner.startsWith('F') ? (f.partners ?? []).map(w => w.id) : [f.owner])));
    const about = refsOf(e.about.map(w => w.id));
    out = [
        ...(e.sources ?? []).map((x): DiaryChangeIn => {
            const refs = citing(x.id);
            return { text: x.title, at, kind: 'sources', personRefs: refs.length > 0 ? refs : about, line, id: x.id };
        }),
        ...(e.stories ?? []).map((x): DiaryChangeIn => {
            const ids = x.about.length > 0 ? x.about.map(w => w.id) : [x.id];
            const refs = refsOf(ids);
            const houses = [...new Set(ids.filter(id => isDiaryHouseId(id)))];
            return { text: x.title, at, kind: 'stories', personRefs: refs, line, id: x.id, ...(houses.length > 0 ? { houseRefs: houses } : {}) };
        }),
    ];
    addedMemo.set(e, out);
    return out;
}

/** The sources and stories the period's sessions added, each once (the first session that did; K5.7: no double count). */
function addedOf(picked: readonly Dated[]): DiaryChangeIn[] {
    const seen = new Set<string>();
    const out: DiaryChangeIn[] = [];
    for (const { e } of picked) {
        for (const ch of addedBy(e)) {
            const key = `${ch.kind}\n${ch.id}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(ch);
        }
    }
    return out;
}

interface Composed extends DiaryFoundOf {
    waitingAbout: DiaryWho[][];
    waitingHouses: DiaryHouse[][];
    /** Each search in vain kept, with its session's people and houses. */
    vainAt: { q: DiarySearch; about: DiaryWho[]; houses: DiaryHouse[] }[];
    /** The sessions the filters keep (all of the direction when only it is chosen). */
    entriesKept: Dated[];
}

function compose(days: readonly DiaryDay[], f: DiaryFilters, changes: readonly DiaryChangeIn[], hit: Hit | undefined): Composed {
    const { all, picked, chrono } = datedOf(days, f.line);
    const c = ctxOf(f, all.map(x => x.e), hit);
    // New people: each once, in the order first named (the oldest day first).
    const personOf = new Map<string, FoundPerson>();
    const namedOn = new Map<string, string>();
    for (const { day, e } of picked) {
        for (const w of e.persons) {
            if (personOf.has(w.id)) continue;
            personOf.set(w.id, { who: w, facts: [], where: '' });
            namedOn.set(w.id, day);
        }
    }
    // Details kept: to their new person, else to the known owner (in the order of its first detail).
    const known: FoundOwner[] = [];
    const ownerOf = new Map<string, FoundOwner>();
    const factDay = new Map<string, string>();
    for (const { day, e } of picked) {
        for (const fa of e.facts) {
            if (!factOn(c, fa)) continue;
            const ff: FoundFact = { fact: fa, where: foundWhere(fa), day };
            if (!factDay.has(fa.owner)) factDay.set(fa.owner, day);
            const p = personOf.get(fa.owner);
            if (p) {
                p.facts.push(ff);
                continue;
            }
            let o = ownerOf.get(fa.owner);
            if (!o) {
                o = { owner: fa.owner, name: fa.name, family: fa.owner.startsWith('F'), facts: [], where: '' };
                ownerOf.set(fa.owner, o);
                known.push(o);
            }
            if (!o.name && fa.name) o.name = fa.name;
            if (o.family && fa.partners && fa.partners.length > 0 && !o.partners) o.partners = fa.partners;
            o.facts.push(ff);
        }
    }
    const persons = [...personOf.values()].filter(p => personOn(c, p.who, p.facts));
    const firstDay = new Map<string, string>();
    for (const p of persons) {
        p.where = sharedWhere(p.facts);
        firstDay.set(p.who.id, factDay.get(p.who.id) ?? namedOn.get(p.who.id) ?? '');
    }
    for (const o of known) {
        o.where = sharedWhere(o.facts);
        firstDay.set(o.owner, factDay.get(o.owner) ?? '');
    }
    // Houses (spec 145 T11): the items written to each, in the order of its first one.
    const houses: FoundHouse[] = [];
    if (c.houses) {
        const houseOf = new Map<string, FoundHouse>();
        for (const { day, e } of picked) {
            for (const hf of e.houseFacts ?? []) {
                // Only what was found: a page searched, an item not known or written by hand is not (as the research says).
                if (DIARY_HOUSE_NOT_FOUND.has(hf.kind) || !houseFactOn(c, hf)) continue;
                let h = houseOf.get(hf.house);
                if (!h) {
                    const town = c.towns.has(hf.house) ? { town: true as const } : {};
                    h = { house: { id: hf.house, name: houseNameOf(c, hf.house, hf.name), ...town }, facts: [], where: '' };
                    houseOf.set(hf.house, h);
                    houses.push(h);
                }
                h.facts.push({ fact: hf, where: foundWhere(hf), day });
            }
        }
        for (const h of houses) {
            h.where = sharedWhere(h.facts);
            firstDay.set(h.house.id, h.facts[0]?.day ?? '');
        }
        const lang = getCurrentLanguage();
        houses.sort((a, b) => b.facts.length - a.facts.length || a.house.name.localeCompare(b.house.name, lang) || a.house.id.localeCompare(b.house.id));
    }
    // Searched in vain: nothing found or unclear; the same question in the same book once.
    const vain: VainSearch[] = [];
    const vainIndex = new Map<string, VainSearch>();
    const vainAt: { q: DiarySearch; about: DiaryWho[]; houses: DiaryHouse[] }[] = [];
    for (const { e } of picked) {
        for (const q of e.searches) {
            if (!searchOn(c, e, q, true)) continue;
            mergeVain(vain, vainIndex, q);
            vainAt.push({ q, about: e.about, houses: c.houses ? e.houses ?? [] : [] });
        }
    }
    // How a task ended is told by all its sessions, whatever the filters.
    const outcomes = lastOutcomes(all.map(x => x.e));
    const waits = waitingOf(c, picked, outcomes);
    // Next: each direction's last step said (and kept), unless its task was finished.
    const next: NextStep[] = [];
    for (const g of lineOrder(picked.map(x => x.e))) {
        const last = [...g.entries].reverse().find(e => !!e.next && waitOn(c, e, e.next));
        if (!last?.next) continue;
        if (last.task?.id && finished(outcomes.get(last.task.id))) continue;
        next.push({ line: g.line, next: last.next });
    }
    // Sources and stories: as the sessions say them (D2); an older research's diary does not, its changes stand in.
    const kept = (all.some(x => x.e.sources !== undefined || x.e.stories !== undefined) ? addedOf(picked) : changes)
        .filter(ch => changeOn(c, ch));
    const facts = persons.reduce((n, p) => n + p.facts.length, 0) + known.reduce((n, o) => n + o.facts.length, 0);
    const factsOf = new Map([...personOf].map(([id, p]) => [id, p.facts]));
    const entriesKept = c.plain ? picked : picked.filter(x => entryOn(c, x.e, factsOf, outcomes));
    const counts = c.plain && f.line === 'all'
        ? countsOfDays(chrono, persons.length, facts)
        : countsOfEntries(entriesKept.map(x => x.e), persons.length, facts);
    return {
        persons, known, houses, vain, waiting: waits.map(w => w.task), next, counts,
        sources: kept.filter(ch => ch.kind === 'sources'), stories: kept.filter(ch => ch.kind === 'stories'), firstDay,
        waitingAbout: waits.map(w => w.about), waitingHouses: waits.map(w => (c.houses ? w.houses : [])), vainAt, entriesKept,
    };
}

// ---------- the memo ----------

interface MemoSlot { days: readonly DiaryDay[]; changes: readonly DiaryChangeIn[]; key: string; hit: Hit | undefined; value: unknown }
const memoSlots: MemoSlot[] = [];
/** Enough for the chips of a big period (each kind, direction and place is one) and switching back and forth. */
const MEMO_MAX = 160;

const filtersKey = (f: DiaryFilters): string =>
    JSON.stringify([f.line, [...f.kinds].sort(), f.place?.kind ?? '', f.place?.name ?? '', f.place?.id ?? '', f.person ?? '', !!f.houses]);

const sameList = <T>(a: readonly T[], b: readonly T[]): boolean => a === b || (a.length === b.length && a.every((x, i) => x === b[i]));

/** Worked out once for the same days, changes, filters, search and language (switching back and forth computes nothing). */
function memo<T>(op: string, days: readonly DiaryDay[], f: DiaryFilters, changes: readonly DiaryChangeIn[], hit: Hit | undefined, compute: () => T): T {
    const h = searching(hit) ? hit : undefined;
    const key = `${op}\n${getCurrentLanguage()}\n${filtersKey(f)}`;
    const i = memoSlots.findIndex(s => s.key === key && s.hit === h && s.changes === changes && sameList(s.days, days));
    if (i >= 0) {
        const slot = memoSlots[i];
        if (i > 0) {
            memoSlots.splice(i, 1);
            memoSlots.unshift(slot);
        }
        return slot.value as T;
    }
    const value = compute();
    memoSlots.unshift({ days: [...days], changes, key, hit: h, value });
    if (memoSlots.length > MEMO_MAX) memoSlots.length = MEMO_MAX;
    return value;
}

const NO_CHANGES: readonly DiaryChangeIn[] = Object.freeze([]);

const composed = (days: readonly DiaryDay[], f: DiaryFilters, changes: readonly DiaryChangeIn[], hit: Hit | undefined): Composed =>
    memo('compose', days, f, changes, hit, () => compose(days, f, changes, hit));

// ---------- what the views draw ----------

/**
 * "What happened" over a period (days newest first, as read): the days' sessions folded as for one day (a
 * person new on one day and given details on another is one new person with all of them). With only All,
 * the counts are the days' own summed; a direction or any other filter counts the sessions it keeps (§6).
 * The sources and stories are the changes of that kind the filters keep (`changes`: the period's already).
 */
export function diaryFoundOf(days: readonly DiaryDay[], f: DiaryFilters, changes: readonly DiaryChangeIn[], hit?: Hit): DiaryFoundOf {
    const x = composed(days, f, changes, hit);
    return {
        persons: x.persons, known: x.known, houses: x.houses, vain: x.vain, waiting: x.waiting, next: x.next, counts: x.counts,
        sources: x.sources, stories: x.stories, firstDay: x.firstDay,
    };
}

/** The sessions the filters keep, by day newest first (a day without one left out): the Sessions view's rows (§9). */
export function diarySessionsOf(days: readonly DiaryDay[], f: DiaryFilters, hit?: Hit): { day: string; entries: DiaryEntry[] }[] {
    const kept = composed(days, f, NO_CHANGES, hit).entriesKept;
    const out: { day: string; entries: DiaryEntry[] }[] = [];
    for (const { day, e } of kept) {
        let g = out.find(x => x.day === day);
        if (!g) {
            g = { day, entries: [] };
            out.unshift(g);
        }
        g.entries.push(e);
    }
    return out;
}

/** The changes the filters keep (the Changes view, §18), in their order. */
export function diaryChangesOf(changes: readonly DiaryChangeIn[], f: DiaryFilters, hit?: Hit): DiaryChangeIn[] {
    const c = ctxOf(f, [], hit);
    return changes.filter(ch => changeOn(c, ch));
}

type Row = DiaryPersonRow & { vainIndex: Map<string, VainSearch> };

function byPerson(days: readonly DiaryDay[], f: DiaryFilters, changes: readonly DiaryChangeIn[], hit: Hit | undefined): DiaryByPerson {
    const x = composed(days, f, changes, hit);
    const named = namedIn(days.flatMap(d => d.entries));
    const rows = new Map<string, Row>();
    const rowOf = (id: string, who: DiaryWho | null, family = id.startsWith('F')): Row => {
        let r = rows.get(id);
        if (!r) {
            const name = who?.name || named.names.get(id) || '';
            const years = who?.years ?? named.years.get(id);
            r = {
                // Unnamed in the period (a source naming a person of the tree): its id kept, the tree says its name.
                who: { id, name, ...(years ? { years } : {}) },
                family, isNew: false, facts: [], sources: [], stories: [], vain: [], waiting: [], vainIndex: new Map(),
            };
            rows.set(id, r);
        }
        return r;
    };
    for (const p of x.persons) {
        const r = rowOf(p.who.id, p.who, false);
        r.isNew = true;
        r.facts.push(...p.facts);
    }
    for (const o of x.known) {
        const r = rowOf(o.owner, { id: o.owner, name: o.name }, o.family);
        r.facts.push(...o.facts);
        if (o.partners && !r.partners) r.partners = o.partners;
    }
    const only = f.person || null;
    const targets = (ids: readonly string[]): string[] => [...new Set(ids)].filter(id => !only || id === only);
    const none: DiaryByPerson['none'] = { sources: [], stories: [], vain: [], waiting: [] };
    const noneVain = new Map<string, VainSearch>();
    for (const { q, about, houses } of x.vainAt) {
        if (about.length === 0 && houses.length === 0) mergeVain(none.vain, noneVain, q);
        for (const id of targets(about.map(w => w.id))) {
            const r = rowOf(id, about.find(w => w.id === id) ?? null);
            mergeVain(r.vain, r.vainIndex, q);
        }
    }
    x.waiting.forEach((w, i) => {
        const about = x.waitingAbout[i];
        if (about.length === 0 && x.waitingHouses[i].length === 0) none.waiting.push(w);
        for (const id of targets(about.map(a => a.id))) rowOf(id, about.find(a => a.id === id) ?? null).waiting.push(w);
    });
    for (const ch of x.sources) {
        if (ch.personRefs.length === 0) none.sources.push(ch);
        for (const id of targets(ch.personRefs)) rowOf(id, null).sources.push(ch);
    }
    for (const ch of x.stories) {
        if (ch.personRefs.length === 0 && !(f.houses && ch.houseRefs)) none.stories.push(ch);
        for (const id of targets(ch.personRefs)) rowOf(id, null).stories.push(ch);
    }
    // Houses (spec 145 T11): a group of their own, each with its items and what its sessions searched in vain or wait for.
    const houseRows = new Map<string, DiaryHouseRow & { vainIndex: Map<string, VainSearch> }>();
    const houseRowOf = (h: DiaryHouse): DiaryHouseRow & { vainIndex: Map<string, VainSearch> } => {
        let r = houseRows.get(h.id);
        if (!r) {
            r = { house: h, facts: [], stories: [], vain: [], waiting: [], vainIndex: new Map() };
            houseRows.set(h.id, r);
        }
        return r;
    };
    const houseTargets = (hs: readonly DiaryHouse[]): DiaryHouse[] =>
        hs.filter((h, i) => hs.findIndex(y => y.id === h.id) === i && (!only || h.id === only));
    for (const h of x.houses) houseRowOf(h.house).facts.push(...h.facts);
    for (const { q, about, houses } of x.vainAt) {
        if (about.length > 0) continue;
        for (const h of houseTargets(houses)) {
            const r = houseRowOf(h);
            mergeVain(r.vain, r.vainIndex, q);
        }
    }
    x.waiting.forEach((w, i) => {
        if (x.waitingAbout[i].length > 0) return;
        for (const h of houseTargets(x.waitingHouses[i])) houseRowOf(h).waiting.push(w);
    });
    for (const ch of x.stories) {
        if (!f.houses || ch.personRefs.length > 0 || !ch.houseRefs) continue;
        for (const id of ch.houseRefs) if (!only || id === only) houseRowOf(houseIn(days, id)).stories.push(ch);
    }
    const lang = getCurrentLanguage();
    const size = (r: DiaryPersonRow): number => r.facts.length + r.sources.length + r.stories.length + r.vain.length + r.waiting.length;
    // A family (one row "A & B", never one per partner: each item once) is placed by its first partner.
    const sortName = (r: DiaryPersonRow): string => r.partners?.[0]?.name ?? r.who?.name ?? '';
    const persons: DiaryPersonRow[] = [...rows.values()]
        .filter(r => r.isNew || size(r) > 0)
        .map(r => ({
            who: r.who, family: r.family, ...(r.partners ? { partners: r.partners } : {}), isNew: r.isNew,
            facts: r.facts, sources: r.sources, stories: r.stories, vain: r.vain, waiting: r.waiting,
        }))
        .sort((a, b) => b.facts.length - a.facts.length || size(b) - size(a)
            || sortName(a).localeCompare(sortName(b), lang) || (a.who?.id ?? '').localeCompare(b.who?.id ?? ''));
    const houseSize = (r: DiaryHouseRow): number => r.facts.length + r.stories.length + r.vain.length + r.waiting.length;
    const houses: DiaryHouseRow[] = [...houseRows.values()]
        .filter(r => houseSize(r) > 0)
        .map(r => ({ house: r.house, facts: r.facts, stories: r.stories, vain: r.vain, waiting: r.waiting }))
        .sort((a, b) => b.facts.length - a.facts.length || houseSize(b) - houseSize(a)
            || a.house.name.localeCompare(b.house.name, lang) || a.house.id.localeCompare(b.house.id));
    return { persons, houses, none };
}

/** A house as the period's sessions name it (else its record). */
function houseIn(days: readonly DiaryDay[], id: string): DiaryHouse {
    const entries = days.flatMap(d => d.entries);
    return { id, name: houseNamesIn(entries).get(id) || id, ...(townsIn(entries).has(id) ? { town: true as const } : {}) };
}

/**
 * "By person" (§18): one row per person or family with its details, sources, stories, searches in vain and
 * waiting tasks of the period. A search in vain and a waiting task go to each person its session was about,
 * a source or a story to each person it names (with a person chosen: only to that one); what is about no
 * person is in `none`, so nothing is lost. Rows: most details first, then most items, then by name.
 */
export function diaryByPerson(days: readonly DiaryDay[], f: DiaryFilters, changes: readonly DiaryChangeIn[], hit?: Hit): DiaryByPerson {
    return memo('byPerson', days, f, changes, hit, () => byPerson(days, f, changes, hit));
}

// ---------- the chips' numbers ----------

/** The rows a kind chip stands for in a view (that kind alone chosen, the other filters kept). */
function kindCount(days: readonly DiaryDay[], f: DiaryFilters, changes: readonly DiaryChangeIn[], view: DiaryView, hit: Hit | undefined, k: DiaryKind): number {
    const g: DiaryFilters = { ...f, kinds: [k] };
    // Changes: Houses counts the changes about a house its click shows (1209, K5.7), only where houses are shown.
    if (view === 'changes') return k === 'vain' || k === 'waiting' || (k === 'houses' && !f.houses) ? 0 : diaryChangesOf(changes, g, hit).length;
    if (view === 'sessions') return k === 'sources' || k === 'stories' ? 0 : composed(days, g, NO_CHANGES, hit).entriesKept.length;
    const x = composed(days, g, changes, hit);
    switch (k) {
        case 'persons': return x.persons.length + x.known.length;
        case 'houses': return x.houses.length;
        case 'sources': return x.sources.length;
        case 'stories': return x.stories.length;
        case 'vain': return x.vain.length;
        default: return x.waiting.length;
    }
}

/** A direction's or a place's number in a view: new people (direction) or what is kept (place), sessions, changes. */
function viewCount(days: readonly DiaryDay[], g: DiaryFilters, changes: readonly DiaryChangeIn[], view: DiaryView, hit: Hit | undefined, unit: 'line' | 'place'): number {
    if (view === 'changes') return diaryChangesOf(changes, g, hit).length;
    if (view === 'sessions') return composed(days, g, NO_CHANGES, hit).entriesKept.length;
    const x = composed(days, g, changes, hit);
    if (unit === 'line') return x.persons.length;
    return x.vain.length + x.counts.facts + x.sources.length + x.stories.length;
}

const PLACE_ORDER: Record<DiaryPlace['kind'], number> = { archive: 0, book: 1, place: 2 };

/**
 * The chips' numbers (§20, §10): each kind with that kind alone at the other filters; each direction of the
 * period at the other filters (What happened and By person: its new people; Sessions: sessions; Changes:
 * changes); each archive, book and place of the period's sessions (by kind, the most first).
 */
export function diaryFilterCounts(days: readonly DiaryDay[], f: DiaryFilters, changes: readonly DiaryChangeIn[], view: DiaryView, hit?: Hit): DiaryFilterCounts {
    return memo(`counts:${view}`, days, f, changes, hit, () => {
        const kinds = Object.fromEntries(DIARY_KINDS.map(k => [k, kindCount(days, f, changes, view, hit, k)])) as Record<DiaryKind, number>;
        const { all, picked } = datedOf(days, f.line);
        const lines: { key: string; name: string; n: number }[] = [];
        const seen = new Set<string>();
        const addLine = (key: string, name: string): void => {
            if (seen.has(key)) return;
            seen.add(key);
            lines.push({ key, name, n: viewCount(days, { ...f, line: key }, changes, view, hit, 'line') });
        };
        for (const g of lineOrder(all.map(x => x.e))) if (g.line) addLine(g.line.id, g.line.name);
        if (view === 'changes') for (const ch of changes) if (ch.line) addLine(ch.line, ch.line);
        if (all.some(x => x.e.line === null) || (view === 'changes' && changes.some(ch => ch.line === null))) addLine('none', '');
        // An archive or a book by its id where the research says it (Q1), else by name; a place by name.
        const found = new Map<string, DiaryPlace>();
        const note = (kind: DiaryPlace['kind'], name: string | undefined, id?: string): void => {
            const key = `${kind}\n${id ? `#${id}` : name}`;
            if (name && !found.has(key)) found.set(key, { kind, name, ...(id ? { id } : {}) });
        };
        for (const { e } of picked) {
            for (const q of e.searches) {
                note('archive', q.archive, q.archiveId);
                note('book', q.book, q.bookId);
            }
            for (const fa of e.facts) {
                note('archive', fa.where?.archive, fa.where?.archiveId);
                note('book', fa.where?.book, fa.where?.bookId);
                note('place', fa.place);
            }
            if (f.houses) for (const hf of e.houseFacts ?? []) {
                note('archive', hf.where?.archive, hf.where?.archiveId);
                note('book', hf.where?.book, hf.where?.bookId);
            }
        }
        const lang = getCurrentLanguage();
        const places = [...found.values()]
            .map(place => ({ place, n: viewCount(days, { ...f, place }, changes, view, hit, 'place') }))
            .sort((a, b) => PLACE_ORDER[a.place.kind] - PLACE_ORDER[b.place.kind] || b.n - a.n || a.place.name.localeCompare(b.place.name, lang));
        return { kinds, lines, places };
    });
}

// ---------- one day (story 5) ----------

const dayMemo = new WeakMap<DiaryDay, Map<string, DiaryFound>>();

/** What happened on a day for the filter's choice (worked out once per day and choice). */
export function diaryFound(day: DiaryDay, pick: DiaryLinePick): DiaryFound {
    let byPick = dayMemo.get(day);
    if (!byPick) {
        byPick = new Map();
        dayMemo.set(day, byPick);
    }
    let found = byPick.get(pick);
    if (!found) {
        const x = compose([day], { line: pick, kinds: [] }, NO_CHANGES, undefined);
        found = { persons: x.persons, known: x.known, vain: x.vain, waiting: x.waiting, next: x.next, counts: x.counts };
        byPick.set(pick, found);
    }
    return found;
}

// ---------- the research's changes ----------

/** A change of the overview's list as the app keeps it (`LiveChangeItem`): its people by the tree's ids. */
export interface DiaryChangeSource {
    text: string;
    at: string;
    kind: DiaryChangeIn['kind'];
    personIds: readonly string[];
    /** The direction it was for (G…). */
    research?: string;
}

/** A change for the diary: its people by their research ids (the tree's REFN, P…; a person made here has none). */
export function diaryChangeOf(c: DiaryChangeSource, refOf: (personId: string) => string | null | undefined): DiaryChangeIn {
    const refs: string[] = [];
    for (const id of c.personIds) {
        const ref = researchPersonRef(refOf(id));
        if (ref && !refs.includes(ref)) refs.push(ref);
    }
    const houses = changeHouseRefs(c);
    return {
        text: c.text, at: c.at, kind: c.kind, personRefs: refs, line: c.research && /^G\d{1,9}$/.test(c.research) ? c.research : null,
        ...(houses.length > 0 ? { houseRefs: houses } : {}),
    };
}

/**
 * The houses (A…) a change names (1209): a "[A0007]" mark in any line, and a story's own record ("Story: A0007",
 * the research's line of a house's story names the house by its record).
 */
function changeHouseRefs(c: Pick<DiaryChangeSource, 'text' | 'kind'>): string[] {
    const ids = [...c.text.matchAll(/\[(A\d{1,9})\]/g)].map(m => m[1]);
    if (c.kind === 'stories') ids.push(...[...c.text.matchAll(/(?<![\w[])(A\d{1,9})(?![\w\]])/g)].map(m => m[1]));
    return [...new Set(ids)];
}

const changesMemo = new WeakMap<readonly DiaryChangeSource[], { persons: unknown; out: DiaryChangeIn[] }>();

/** The overview's changes for the diary by the tree's persons (the same list back for the same changes and persons). */
export function diaryChangesIn(items: readonly DiaryChangeSource[], persons: Readonly<Record<string, { refn?: string } | undefined>>): DiaryChangeIn[] {
    const was = changesMemo.get(items);
    if (was && was.persons === persons) return was.out;
    const out = items.map(c => diaryChangeOf(c, id => persons[id]?.refn));
    changesMemo.set(items, { persons, out });
    return out;
}
