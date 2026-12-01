/**
 * The research diary (spec 142 U3): day by day what the research worked on
 * and what it found, read through its bridge (`GET <token>/diary`, feature
 * `diary`, Strom Research 1.39) — the same JSON as `strom diary --json`.
 * Only reading, no AI, free; the research composes it from what it keeps.
 *
 * The overview shows one day at a time. A day read stays while the overview
 * is open (another bridge or closing it forgets everything); only the
 * research's today is read again, after each change of the research the app
 * notes (while following, and in the overview open without following through
 * its bridge: the same news that refreshes Changes). One read
 * runs at a time: another day or direction aborts the one under way.
 *
 * ‹ and › step over the days with work. The bridge counts back from a day
 * (`day`, `days` ≤ 31), so ‹ asks the 31 days before the one shown and takes
 * the newest; › takes the nearest newer day already seen, else today. What
 * was asked is kept as covered ranges of days, so stepping back and forth
 * over days already seen asks nothing.
 *
 * Days are `YYYY-MM-DD` of the computer the research runs on, never turned
 * into this device's time zone. Its today is the `to` of the answer asked
 * without a day; until that comes, this device's date.
 *
 * Text from the research is set as text (never HTML) and its record ids are
 * taken out of it: the diary says names, never N…/T…/Q… numbers.
 */

import { BRIDGE_ANSWER_MS } from './bridge-ask.js';
import { DIARY_FEATURE, cleanText, inShowcase, withAppVersion } from './research-link.js';
import { onLogPeriodChange, resetLogPeriods } from './research-period-log.js';

/** Most days one answer holds (the bridge's own limit). */
export const DIARY_DAYS_MAX = 31;
/** Most sessions of one day kept. */
export const DIARY_ENTRIES_MAX = 200;
/** Most searches of one session kept. */
export const DIARY_SEARCHES_MAX = 50;
/** The pause after a change of the research before today is read again (one read for a burst of changes). */
export const DIARY_REFRESH_MS = 800;

// ==================== THE SHAPE ====================

/** A person the research names: its id (P…, the tree's REFN), name and years. */
export interface DiaryWho {
    id: string;
    name: string;
    years?: string;
}

export const DIARY_SEARCH_RESULTS = ['found', 'negative', 'partial', 'inconclusive'] as const;
export type DiarySearchResult = typeof DIARY_SEARCH_RESULTS[number];

/** One search of a session: what was asked, where and how, with what result. */
export interface DiarySearch {
    question: string;
    /** `page-by-page`, `index`, … (an unknown one is not said). */
    method?: string;
    /** Absent: not said (an interrupted session's search without a result). */
    result?: DiarySearchResult;
    book?: string;
    archive?: string;
    /** The book's (B…) and the archive's (R…) ids: the filter's keys (the names are shown). */
    bookId?: string;
    archiveId?: string;
    /** "12-30" or "24". */
    pages?: string;
    years?: string;
}

/** Where a detail was found (Q1, Strom Research 1.39): the record it rests on (S…), its book and archive (names, ids), folio, image. */
export interface DiaryWhere {
    source?: string;
    book?: string;
    bookId?: string;
    archive?: string;
    archiveId?: string;
    folio?: string;
    image?: string;
}

/** A new or changed fact of a session. */
export interface DiaryFact {
    /** The person (P…) or family (F…) it belongs to. */
    owner: string;
    name: string;
    /** GEDCOM tag (BIRT, OCCU, …). */
    kind: string;
    status?: string;
    date?: string;
    place?: string;
    value?: string;
    label?: string;
    /** The record it rests on (its title, as the research names it). */
    source?: string;
    /** Where it was found (Q1); an older research or a detail citing no record: none (`source` then says it). */
    where?: DiaryWhere;
    /** A family's detail (F…): its partners, the people as links (Q4); none: only `name` ("A & B"). */
    partners?: DiaryWho[];
}

/** A house the research names (spec 145 T11): its record (A…) and its name as the list of houses says it ("Česká Kamenice Pivovarská 2"). */
export interface DiaryHouse {
    id: string;
    name: string;
    /** The research's record of a whole town (its frame), not a house: named, never a link to a house's page. */
    town?: true;
}

/** What a house's item is (spec 145 T11; an unknown kind is read as `unknown`). */
export const DIARY_HOUSE_FACT_KINDS = [
    'number', 'location', 'holder', 'resident', 'event', 'look', 'map', 'archive-only', 'picture', 'field-name', 'unknown', 'passed',
    'manual',
] as const;
export type DiaryHouseFactKind = typeof DIARY_HOUSE_FACT_KINDS[number];

/** Kinds of a house's item that are not something found (the research's day sentences leave them out too). */
export const DIARY_HOUSE_NOT_FOUND: ReadonlySet<DiaryHouseFactKind> = new Set(['passed', 'unknown', 'manual']);

/** An item a session wrote to a house (spec 145 T11): the house (A…) and its name, what kind, the text, where it was found. */
export interface DiaryHouseFact {
    house: string;
    name: string;
    kind: DiaryHouseFactKind;
    /** The item's id in the house ("h1", "e2"); none for the look and the location (one per house). */
    item?: string;
    text: string;
    /** An event's date as written ("1868-05"). */
    date?: string;
    where?: DiaryWhere;
    /** The web address the item cites or is (a map, a picture, a page searched). */
    url?: string;
}

export const DIARY_STATES = ['open', 'closed', 'interrupted'] as const;
export type DiaryState = typeof DIARY_STATES[number];
export const DIARY_OUTCOMES = ['done', 'parked', 'waiting', 'continued', 'dropped', 'open'] as const;
export type DiaryOutcome = typeof DIARY_OUTCOMES[number];
export const DIARY_RESULTS = ['found', 'not-found', 'waiting-images', 'none'] as const;
export type DiaryResultWord = typeof DIARY_RESULTS[number];

export interface DiaryLine {
    id: string;
    name: string;
}

/** What a waiting task waits for (Q2): images, a letter's answer, the family, a web site, a check, a permission, other, the agent's browser. */
export const DIARY_AWAITS = ['images', 'letter', 'family', 'web', 'check', 'permission', 'other', 'browser'] as const;
export type DiaryAwaitsKind = typeof DIARY_AWAITS[number];
/** What a session's task still waits for (Q2): its kind, the book and its pages ("40–45"), whom it was written to. */
export interface DiaryAwaits {
    kind: DiaryAwaitsKind;
    book?: string;
    bookId?: string;
    pages?: string;
    to?: string;
}
/** A source a session added (D2). */
export interface DiarySourceAdded {
    id: string;
    title: string;
}
/** A story a session wrote (D2): `id` is whose it is (P…, F…, a house); `about` the people it tells of. */
export interface DiaryStoryAdded {
    id: string;
    title: string;
    status?: 'draft' | 'final';
    about: DiaryWho[];
}

/** One session of a day. */
export interface DiaryEntry {
    /** The session's id (N…): only a key, never shown. */
    id: string;
    /** ISO time. */
    started: string;
    ended?: string;
    state?: DiaryState;
    /** null: an older research without directions ("No direction"). */
    line: DiaryLine | null;
    task?: { id: string; what: string; outcome?: DiaryOutcome; awaits?: DiaryAwaits };
    about: DiaryWho[];
    searches: DiarySearch[];
    /** How many searches the session had (more than kept: "and N more"). */
    searchCount: number;
    persons: DiaryWho[];
    facts: DiaryFact[];
    /**
     * The houses it was about (its task's house) and those it wrote to (spec 145 T11, feature `diary.houses`);
     * none: a research that does not say houses.
     */
    houses?: DiaryHouse[];
    /** The house items it wrote (spec 145 T11). */
    houseFacts?: DiaryHouseFact[];
    /** The sources it added and the stories it wrote (D2); none: an older research (the day's changes say them). */
    sources?: DiarySourceAdded[];
    stories?: DiaryStoryAdded[];
    result?: DiaryResultWord;
    interrupted: boolean;
    summary?: string;
    next?: string;
    costUsd?: number;
    costPartial?: boolean;
    readersUsd?: number;
}

/** One day with work. */
export interface DiaryDay {
    day: string;
    sessions: number;
    tasksDone: number;
    tasksParked: number;
    persons: number;
    facts: number;
    /** Different houses of the day (spec 145 T11; a research that does not say houses: none). */
    houses?: number;
    /** Different sources added and stories written that day (D2; an older research: none). */
    sources?: number;
    stories?: number;
    costUsd?: number;
    costPartial?: boolean;
    readersUsd?: number;
    /** "What was found": finished sentences in the language asked, said under the day's row. */
    summary: string[];
    about: DiaryWho[];
    /** By direction, then by start (drawn in this order). */
    entries: DiaryEntry[];
}

/** One answer of the bridge. */
export interface Diary {
    /** Only days with a session, newest first. */
    days: DiaryDay[];
    from: string;
    to: string;
    line?: DiaryLine;
    /** Only when `days` is empty: the last day with work. */
    last?: string;
    /** Asked brief (D1, `?brief=1`): no sentences of the days, no session's summary or next step, no search's findings. */
    brief?: true;
}

/** `range`: the bridge refused the period (400 `diary.range`): read it again by days. */
export type DiaryReadCode = 'busy' | 'failed' | 'line-gone' | 'aborted' | 'range';
export type DiaryResult = { ok: true; diary: Diary } | { ok: false; code: DiaryReadCode };

/**
 * What is asked: the newest day (none: the research's today), how many days back, one direction, the sentences'
 * language; or (feature `diary.range`) the first day `from` to `day` (at most 92 days), `brief` without sentences.
 */
export interface DiaryQuery {
    day?: string;
    days?: number;
    from?: string;
    brief?: boolean;
    line?: string;
    lang?: string;
}

// ==================== READING IT ====================

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const LINE_ID_RE = /^G\d{1,9}$/;
const ID_RE = /^[A-Z][A-Za-z0-9-]{0,40}$/;
const LANG_RE = /^[a-z]{2}$/;

/** A day as the bridge writes it, a real date (else null). */
export function diaryDay(v: unknown): string | null {
    if (typeof v !== 'string' || !DAY_RE.test(v)) return null;
    const t = Date.parse(`${v}T00:00:00Z`);
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? v : null;
}

/** The day `n` days after `day` (before: negative). */
export function shiftDay(day: string, n: number): string {
    const t = Date.parse(`${day}T00:00:00Z`);
    return new Date(t + n * 86_400_000).toISOString().slice(0, 10);
}

/** This device's date (`YYYY-MM-DD`, its own time zone). */
export function localDay(now: number = Date.now()): string {
    const d = new Date(now);
    const p = (x: number): string => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * A text of the research without its record ids: "[P0001]", "[S0042]" and bare
 * N…, T…, Q…, B…, R…, E… numbers (the diary says names; the ids live in the JSON only).
 */
export function diaryText(v: unknown, max = 2000): string {
    const t = cleanText(v, max);
    if (!t) return '';
    return t
        .replace(/\s*\[[A-Z]-?\d+\]/g, '')
        .replace(/\b[NTQBRE]\d+\b/g, '')
        .replace(/\b[PFGSM]\d{4,}\b/g, '')
        .replace(/\(\s*\)/g, '')
        .replace(/\s+([,.;:!?])/g, '$1')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

const rec = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
const count = (v: unknown): number =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1_000_000 ? v : 0;
const usd = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1_000_000 ? v : undefined;
const iso = (v: unknown): string | undefined =>
    typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v)) ? v : undefined;
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
    (list as readonly unknown[]).includes(v) ? v as T : undefined;
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const opt = <K extends string>(key: K, v: string): { [P in K]?: string } => (v ? { [key]: v } as { [P in K]?: string } : {});

/** A person named by the research (`{id, name, years?}`), checked; null when not one. */
export function readWho(v: unknown): DiaryWho | null {
    const r = rec(v);
    if (!r || typeof r.id !== 'string' || !ID_RE.test(r.id)) return null;
    const name = diaryText(r.name, 200);
    if (!name) return null;
    return { id: r.id, name, ...opt('years', cleanText(r.years, 40)) };
}

const whos = (v: unknown, max = 50): DiaryWho[] => list(v, max).map(readWho).filter((w): w is DiaryWho => !!w);

function readLine(v: unknown): DiaryLine | null {
    const r = rec(v);
    if (!r || typeof r.id !== 'string' || !LINE_ID_RE.test(r.id)) return null;
    return { id: r.id, name: diaryText(r.name, 200) || r.id };
}

function readSearch(v: unknown): DiarySearch | null {
    const r = rec(v);
    if (!r) return null;
    const question = diaryText(r.question, 400);
    const book = diaryText(rec(r.book)?.title, 200);
    const archive = diaryText(rec(r.archive)?.name, 200);
    const bookId = book ? idOf(rec(r.book)?.id, 'B') : '';
    const archiveId = archive ? idOf(rec(r.archive)?.id, 'R') : '';
    if (!question && !book && !archive) return null;
    const method = typeof r.method === 'string' && /^[a-z][a-z-]{0,30}$/.test(r.method) ? r.method : '';
    const pages = typeof r.pages === 'string' && /^\d{1,6}(-\d{1,6})?$/.test(r.pages.trim()) ? r.pages.trim() : '';
    const result = oneOf(DIARY_SEARCH_RESULTS, r.result);
    return {
        question, ...opt('method', method), ...(result ? { result } : {}), ...opt('book', book), ...opt('archive', archive),
        ...opt('bookId', bookId), ...opt('archiveId', archiveId), ...opt('pages', pages), ...opt('years', cleanText(r.years, 40)),
    };
}

/** A record's id of the research with that letter (S…, B…, R…), else ''. */
function idOf(v: unknown, letter: 'S' | 'B' | 'R'): string {
    return typeof v === 'string' && v.length <= 12 && v[0] === letter && /^[A-Z]\d{1,9}$/.test(v) ? v : '';
}

/** Where a detail was found (Q1); nothing said: none. */
function readWhere(v: unknown): DiaryWhere | undefined {
    const r = rec(v);
    if (!r) return undefined;
    const book = diaryText(r.book, 200);
    const archive = diaryText(r.archive, 200);
    const w: DiaryWhere = {
        ...opt('source', idOf(r.source, 'S')),
        ...opt('book', book), ...opt('bookId', book ? idOf(r.bookId, 'B') : ''),
        ...opt('archive', archive), ...opt('archiveId', archive ? idOf(r.archiveId, 'R') : ''),
        ...opt('folio', cleanText(r.folio, 40)), ...opt('image', cleanText(r.image, 40)),
    };
    return Object.keys(w).length > 0 ? w : undefined;
}

/** What a waiting task waits for (Q2); an unknown kind: none (the outcome says "waiting"). */
function readAwaits(v: unknown): DiaryAwaits | undefined {
    const r = rec(v);
    const kind = r ? oneOf(DIARY_AWAITS, r.kind) : undefined;
    if (!r || !kind) return undefined;
    const book = diaryText(r.book, 200);
    return {
        kind, ...opt('book', book), ...opt('bookId', book ? idOf(r.bookId, 'B') : ''),
        ...opt('pages', cleanText(r.pages, 40)), ...opt('to', diaryText(r.to, 200)),
    };
}

function readSource(v: unknown): DiarySourceAdded | null {
    const r = rec(v);
    const id = r ? idOf(r.id, 'S') : '';
    const title = r ? diaryText(r.title, 300) : '';
    return id && title ? { id, title } : null;
}

function readStory(v: unknown): DiaryStoryAdded | null {
    const r = rec(v);
    if (!r || typeof r.id !== 'string' || !ID_RE.test(r.id)) return null;
    const title = diaryText(r.title, 300);
    if (!title) return null;
    const status = r.status === 'draft' || r.status === 'final' ? r.status : undefined;
    return { id: r.id, title, ...(status ? { status } : {}), about: whos(r.about) };
}

function readFact(v: unknown): DiaryFact | null {
    const r = rec(v);
    const f = rec(r?.fact);
    if (!r || !f || typeof r.owner !== 'string' || !ID_RE.test(r.owner)) return null;
    const kind = typeof f.kind === 'string' && /^_?[A-Z][A-Z0-9_]{0,30}$/.test(f.kind) ? f.kind : '';
    if (!kind) return null;
    return {
        owner: r.owner, name: diaryText(r.name, 200), kind,
        ...opt('status', typeof f.status === 'string' && /^[a-z]{1,20}$/.test(f.status) ? f.status : ''),
        ...opt('date', cleanText(f.date, 60)), ...opt('place', diaryText(f.place, 200)),
        ...opt('value', diaryText(f.value, 200)), ...opt('label', diaryText(f.label, 100)),
        ...opt('source', diaryText(f.source, 200)),
        ...((w) => (w ? { where: w } : {}))(readWhere(r.where)),
        ...(Array.isArray(r.partners) && r.owner.startsWith('F') ? { partners: whos(r.partners, 8) } : {}),
    };
}

const HOUSE_ID_RE = /^A\d{1,9}$/;

/** A house the research names (A…, a name); anything else: none. */
export function readDiaryHouse(v: unknown): DiaryHouse | null {
    const r = rec(v);
    if (!r || typeof r.id !== 'string' || !HOUSE_ID_RE.test(r.id)) return null;
    return { id: r.id, name: diaryText(r.name, 200) || r.id, ...(r.town === true ? { town: true as const } : {}) };
}

function readHouseFact(v: unknown): DiaryHouseFact | null {
    const r = rec(v);
    if (!r || typeof r.house !== 'string' || !HOUSE_ID_RE.test(r.house)) return null;
    const text = diaryText(r.text, 1000);
    if (!text) return null;
    const where = readWhere(r.where);
    const item = diaryText(r.item, 40);
    const date = diaryText(r.date, 40);
    const url = typeof r.url === 'string' && /^https?:\/\/\S+$/i.test(r.url) && r.url.length <= 2000 ? r.url : '';
    return {
        house: r.house, name: diaryText(r.name, 200), kind: oneOf(DIARY_HOUSE_FACT_KINDS, r.kind) ?? 'unknown',
        ...(item ? { item } : {}), text, ...(date ? { date } : {}), ...(where ? { where } : {}), ...(url ? { url } : {}),
    };
}

/** A session's houses, each once (the first name said kept). */
function readHouses(v: unknown): DiaryHouse[] {
    const out: DiaryHouse[] = [];
    for (const h of list(v, 50).map(readDiaryHouse)) if (h && !out.some(x => x.id === h.id)) out.push(h);
    return out;
}

function readEntry(v: unknown): DiaryEntry | null {
    const r = rec(v);
    const started = iso(r?.started);
    if (!r || !started) return null;
    const t = rec(r.task);
    const what = t ? diaryText(t.what, 400) : '';
    const outcome = t ? oneOf(DIARY_OUTCOMES, t.outcome) : undefined;
    // What it waits for, only while it waits (Q2).
    const awaits = outcome === 'waiting' ? readAwaits(t?.awaits) : undefined;
    const task = t && typeof t.id === 'string' && /^T\d{1,9}$/.test(t.id)
        ? { id: t.id, what, ...(outcome ? { outcome } : {}), ...(awaits ? { awaits } : {}) } : undefined;
    const searches = Array.isArray(r.searches) ? r.searches : [];
    const state = oneOf(DIARY_STATES, r.state);
    const result = oneOf(DIARY_RESULTS, r.result);
    const ended = iso(r.ended);
    const costUsd = usd(r.costUsd);
    const readersUsd = usd(r.readersUsd);
    return {
        id: typeof r.id === 'string' && ID_RE.test(r.id) ? r.id : '',
        started, ...(ended ? { ended } : {}), ...(state ? { state } : {}),
        line: readLine(r.line),
        ...(task ? { task } : {}),
        about: whos(r.about),
        searches: searches.slice(0, DIARY_SEARCHES_MAX).map(readSearch).filter((x): x is DiarySearch => !!x),
        searchCount: Math.min(searches.length, 10_000),
        persons: whos(r.persons, 100),
        facts: list(r.facts, 200).map(readFact).filter((x): x is DiaryFact => !!x),
        // Houses (spec 145 T11): only where the research says them.
        ...(Array.isArray(r.houses) ? { houses: readHouses(r.houses) } : {}),
        ...(Array.isArray(r.houseFacts) ? { houseFacts: list(r.houseFacts, 200).map(readHouseFact).filter((x): x is DiaryHouseFact => !!x) } : {}),
        // An older research says neither (its day's changes stand in).
        ...(Array.isArray(r.sources) ? { sources: list(r.sources, 200).map(readSource).filter((x): x is DiarySourceAdded => !!x) } : {}),
        ...(Array.isArray(r.stories) ? { stories: list(r.stories, 200).map(readStory).filter((x): x is DiaryStoryAdded => !!x) } : {}),
        ...(result ? { result } : {}),
        interrupted: r.interrupted === true,
        ...opt('summary', diaryText(r.summary, 4000)),
        ...opt('next', diaryText(r.next, 1000)),
        ...(costUsd !== undefined ? { costUsd } : {}),
        ...(r.costPartial === true ? { costPartial: true } : {}),
        ...(readersUsd !== undefined ? { readersUsd } : {}),
    };
}

function readDay(v: unknown): DiaryDay | null {
    const r = rec(v);
    const day = diaryDay(r?.day);
    if (!r || !day) return null;
    const costUsd = usd(r.costUsd);
    const readersUsd = usd(r.readersUsd);
    return {
        day,
        sessions: count(r.sessions), tasksDone: count(r.tasksDone), tasksParked: count(r.tasksParked),
        persons: count(r.persons), facts: count(r.facts),
        ...(typeof r.houses === 'number' ? { houses: count(r.houses) } : {}),
        ...(typeof r.sources === 'number' ? { sources: count(r.sources) } : {}),
        ...(typeof r.stories === 'number' ? { stories: count(r.stories) } : {}),
        ...(costUsd !== undefined ? { costUsd } : {}),
        ...(r.costPartial === true ? { costPartial: true } : {}),
        ...(readersUsd !== undefined ? { readersUsd } : {}),
        summary: list(r.summary, 20).map(x => diaryText(x, 2000)).filter(Boolean),
        // The day's people; the houses the research names after them (A…, spec 145 T11) are the entries' houses.
        about: whos(r.about).filter(w => !HOUSE_ID_RE.test(w.id)),
        entries: list(r.entries, DIARY_ENTRIES_MAX).map(readEntry).filter((x): x is DiaryEntry => !!x),
    };
}

/** An answer of the bridge, checked: known fields only, texts trimmed, the lists capped (null: not a diary). */
export function readDiary(v: unknown): Diary | null {
    const r = rec(v);
    if (!r || !Array.isArray(r.days)) return null;
    const from = diaryDay(r.from);
    const to = diaryDay(r.to);
    if (!from || !to || from > to) return null;
    const seen = new Set<string>();
    // A period (D1) holds up to 92 days.
    const days = r.days.slice(0, DIARY_RANGE_MAX).map(readDay).filter((d): d is DiaryDay => {
        if (!d || seen.has(d.day)) return false;
        seen.add(d.day);
        return true;
    }).sort((a, b) => (a.day < b.day ? 1 : -1));
    const line = readLine(r.line);
    const last = days.length === 0 ? diaryDay(r.last) : null;
    return { days, from, to, ...(line ? { line } : {}), ...(last ? { last } : {}), ...(r.brief === true ? { brief: true as const } : {}) };
}

/** The query of one read (`day=…&days=…&line=…&lang=…`). */
export function diaryQuery(q: DiaryQuery): URLSearchParams {
    const p = new URLSearchParams();
    const day = q.day ? diaryDay(q.day) : null;
    const from = q.from ? diaryDay(q.from) : null;
    // A period (D1): from–to (to: the day asked, else the research's today); never with days.
    if (from) {
        p.set('from', from);
        if (day) p.set('to', day);
    } else {
        if (day) p.set('day', day);
        if (q.days && q.days > 1) p.set('days', String(Math.min(DIARY_DAYS_MAX, Math.floor(q.days))));
    }
    if (q.brief) p.set('brief', '1');
    if (q.line && LINE_ID_RE.test(q.line)) p.set('line', q.line);
    if (q.lang && LANG_RE.test(q.lang)) p.set('lang', q.lang);
    return p;
}

/** One read of the diary (`GET <token>/diary?…`). Never throws. */
export async function fetchDiary(base: string, q: DiaryQuery, signal?: AbortSignal): Promise<DiaryResult> {
    if (typeof fetch !== 'function' || !base) return { ok: false, code: 'failed' };
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    const timer = ctl ? setTimeout(() => { timedOut = true; ctl.abort(); }, BRIDGE_ANSWER_MS) : null;
    const onAbort = (): void => ctl?.abort();
    if (signal?.aborted) return { ok: false, code: 'aborted' };
    signal?.addEventListener('abort', onAbort);
    try {
        const query = diaryQuery(q).toString();
        const res = await fetch(withAppVersion(`${base}/diary${query ? `?${query}` : ''}`), {
            method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', signal: ctl?.signal,
        });
        if (res.status === 503) return { ok: false, code: 'busy' };
        if (res.status === 400 && q.from) {
            const body = rec(await res.json().catch(() => null));
            return { ok: false, code: body?.code === 'diary.range' ? 'range' : 'failed' };
        }
        if (res.status === 404) {
            const body = rec(await res.json().catch(() => null));
            return { ok: false, code: body?.code === 'diary.line' ? 'line-gone' : 'failed' };
        }
        if (res.status < 200 || res.status >= 300) return { ok: false, code: 'failed' };
        const diary = readDiary(await res.json());
        return diary ? { ok: true, diary } : { ok: false, code: 'failed' };
    } catch {
        return { ok: false, code: signal?.aborted && !timedOut ? 'aborted' : 'failed' };
    } finally {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
    }
}

/** A read as the main window answered it to the overview's own window, checked (anything else: `failed`). */
export function readDiaryResult(v: unknown): DiaryResult {
    const r = rec(v);
    if (!r) return { ok: false, code: 'failed' };
    if (r.ok !== true) {
        const code = r.code === 'busy' || r.code === 'line-gone' || r.code === 'aborted' || r.code === 'range' ? r.code : 'failed';
        return { ok: false, code };
    }
    const diary = readDiary(r.diary);
    return diary ? { ok: true, diary } : { ok: false, code: 'failed' };
}

/** A query sent by the overview's own window, checked (null: not one). */
export function readDiaryQuery(v: unknown): DiaryQuery | null {
    const r = rec(v);
    if (!r) return null;
    const out: DiaryQuery = {};
    if (r.day !== undefined) {
        const d = diaryDay(r.day);
        if (!d) return null;
        out.day = d;
    }
    if (r.days !== undefined) {
        if (typeof r.days !== 'number' || !Number.isInteger(r.days) || r.days < 1 || r.days > DIARY_DAYS_MAX) return null;
        out.days = r.days;
    }
    if (r.from !== undefined) {
        const d = diaryDay(r.from);
        if (!d || out.days !== undefined) return null;
        out.from = d;
    }
    if (r.brief !== undefined) {
        if (typeof r.brief !== 'boolean') return null;
        if (r.brief) out.brief = true;
    }
    if (r.line !== undefined) {
        if (typeof r.line !== 'string' || !LINE_ID_RE.test(r.line)) return null;
        out.line = r.line;
    }
    if (r.lang !== undefined) {
        if (typeof r.lang !== 'string' || !LANG_RE.test(r.lang)) return null;
        out.lang = r.lang;
    }
    return out;
}

// ==================== WHEN IT IS OFFERED ====================

/** What decides whether the diary is offered (a followed or viewed research's session). */
export interface DiaryOfferedOn {
    features: readonly string[] | null;
    ended: boolean;
    lostSince: number | null;
}

/**
 * The overview offers the diary (K2.3): its research has `diary` (an agent works there), answers through its
 * bridge, and is not a research without an agent nor the showcase.
 */
export function diaryOffered(s: DiaryOfferedOn | null, agentless: boolean): boolean {
    return !!s && !!s.features?.includes(DIARY_FEATURE) && !s.ended && s.lostSince === null && !agentless && !inShowcase();
}

// ==================== HOW A DAY IS NAMED ====================

/**
 * A day as the diary names it: "Today" / "Yesterday" by the research's today, else the weekday and the date
 * ("so 15. 11.", "Sat 15 Nov", "Sa., 15. 11.", "sob. 15.11."), with the year when it is not this year's.
 */
export function diaryDayLabel(day: string, today: string, lang: string, words: { today: string; yesterday: string }): string {
    if (day === today) return words.today;
    if (day === shiftDay(today, -1)) return words.yesterday;
    const d = new Date(`${day}T12:00:00Z`);
    const opts: Intl.DateTimeFormatOptions = {
        weekday: 'short', day: 'numeric', month: lang === 'en' ? 'short' : 'numeric', timeZone: 'UTC',
        ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}),
    };
    try {
        return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : lang, opts).format(d);
    } catch {
        return day;
    }
}

// ==================== PERIODS (spec 142 §19) ====================

/** What the diary shows at once: a day, since the tree was last followed here, a week, a month (30 days), from–to. */
export type DiaryPeriodKind = 'day' | 'since' | 'week' | 'month' | 'range';
export const DIARY_PERIOD_KINDS: readonly DiaryPeriodKind[] = ['day', 'since', 'week', 'month', 'range'];
/**
 * A period: it ends on `end` ('' = the research's today); a range starts on `from`;
 * "since followed" starts at `since` (ISO, this device's note) and ends today.
 */
export interface DiaryPeriod {
    kind: DiaryPeriodKind;
    end: string;
    from?: string;
    since?: string;
}
/** Most days a period reads (3 reads of 31 days). */
export const DIARY_RANGE_MAX = 92;
/** The days of a week and of a month (the last 30 days, not a calendar month). */
export const DIARY_WEEK_DAYS = 7;
export const DIARY_MONTH_DAYS = 30;

/** The days from `from` to `to`, both included (0: `to` before `from`). */
export function daysBetween(from: string, to: string): number {
    const n = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
    return Number.isFinite(n) && n > 0 ? n : 0;
}

/** The day of a time on this device (`since` is noted here, in its own time zone). */
function dayOfTime(isoTime: string): string {
    const t = Date.parse(isoTime);
    return Number.isFinite(t) ? localDay(t) : '';
}

/** The days a period covers: from–to (never after today), how many, and each of them, newest first. */
export interface DiaryPeriodDays {
    from: string;
    to: string;
    n: number;
    days: string[];
}

/** The days of a period, `today` the research's (a range given back to front is turned round). */
export function periodDays(p: DiaryPeriod, today: string): DiaryPeriodDays {
    let to = p.end && p.end < today ? p.end : today;
    let from = to;
    switch (p.kind) {
        case 'week':
            from = shiftDay(to, -(DIARY_WEEK_DAYS - 1));
            break;
        case 'month':
            from = shiftDay(to, -(DIARY_MONTH_DAYS - 1));
            break;
        case 'range':
            from = p.from && diaryDay(p.from) ? p.from : to;
            if (from > to) [from, to] = [to, from];
            break;
        case 'since': {
            to = today;
            const d = p.since ? dayOfTime(p.since) : '';
            from = d && d <= today ? d : today;
            break;
        }
        default:
            break;
    }
    const n = daysBetween(from, to);
    return { from, to, n, days: Array.from({ length: n }, (_, i) => shiftDay(to, -i)) };
}

/** One read of a period: the newest day asked and how many days back (none: the day alone); or from–day (`diary.range`), brief. */
export interface DiaryPeriodRead {
    day?: string;
    days?: number;
    from?: string;
    brief?: true;
}

/** How the bridge reads a period: `range` (feature `diary.range`) in one read; `brief` without sentences, summaries and next steps. */
export interface DiaryPeriodWay {
    range?: boolean;
    brief?: boolean;
}

/** How a period is read: 1–3 reads of at most 31 days, newest first; over 92 days: too long, nothing read. */
export type DiaryPeriodPlan = { reads: DiaryPeriodRead[] } | { tooLong: number };

/**
 * The reads of a period. A day: the day (today: no day asked, so the answer says the research's today).
 * Up to 31 days: one read `day=to&days=n`; 32–92: reads of 31 days one after another back from `to`.
 * With `way.range` (feature `diary.range`, D1) a period of more days is one read `from=…&to=…`, `brief=1`
 * when `way.brief` (only for more than a day). `known(day)`: a day already read (a read whose every day
 * is known is left out).
 */
export function periodReads(p: DiaryPeriod, today: string, known?: (day: string) => boolean, way: DiaryPeriodWay = {}): DiaryPeriodPlan {
    if (p.kind === 'day') {
        const day = p.end && p.end < today ? p.end : '';
        if (day && known?.(day)) return { reads: [] };
        return { reads: [day ? { day } : {}] };
    }
    const { from, to, n, days } = periodDays(p, today);
    if (n > DIARY_RANGE_MAX) return { tooLong: n };
    if (way.range) {
        if (known && days.every(known)) return { reads: [] };
        return { reads: [{ from, day: to, ...(way.brief && n > 1 ? { brief: true as const } : {}) }] };
    }
    const reads: DiaryPeriodRead[] = [];
    for (let done = 0; done < n; done += DIARY_DAYS_MAX) {
        const day = shiftDay(to, -done);
        const days = Math.min(DIARY_DAYS_MAX, n - done);
        if (known && Array.from({ length: days }, (_, i) => shiftDay(day, -i)).every(known)) continue;
        reads.push({ day, days });
    }
    return { reads };
}

/** A period read: its days (newest first) as one answer; `byDays`: the bridge refused the range and it was read by days. */
export type DiaryPeriodResult = { ok: true; diary: Diary; byDays: boolean } | { ok: false; code: DiaryReadCode } | { tooLong: number };

/** Answers of a period put together: every day once, newest first, from the oldest asked to the newest. */
export function joinDiaries(parts: readonly Diary[]): Diary | null {
    if (parts.length === 0) return null;
    const byDay = new Map<string, DiaryDay>();
    for (const d of parts) for (const day of d.days) if (!byDay.has(day.day)) byDay.set(day.day, day);
    const days = [...byDay.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
    const from = parts.map(d => d.from).sort()[0];
    const tos = parts.map(d => d.to).sort();
    const to = tos[tos.length - 1] ?? from;
    // The last day with work: said by the read reaching furthest back.
    const last = days.length === 0 ? parts.find(d => d.from === from)?.last : undefined;
    const line = parts.find(d => d.line)?.line;
    return {
        days, from, to, ...(line ? { line } : {}), ...(last ? { last } : {}),
        ...(parts.every(d => d.brief) ? { brief: true as const } : {}),
    };
}

/**
 * A period read through the bridge (`read`: `fetchDiary` or the own window's ask): its reads one after another
 * (`periodReads`), put together. With `way.range` one read; the bridge refusing it (400 `diary.range`, an older
 * or stricter bridge) reads it again by days of 31, as without the feature. `q`: the direction and language.
 * Nothing to read (every day `known`): an empty answer of the period.
 */
export async function readDiaryPeriod(read: (q: DiaryQuery) => Promise<DiaryResult>, p: DiaryPeriod, today: string,
    q: { line?: string; lang?: string } = {}, way: DiaryPeriodWay = {}, known?: (day: string) => boolean): Promise<DiaryPeriodResult> {
    const run = async (w: DiaryPeriodWay): Promise<DiaryPeriodResult> => {
        const plan = periodReads(p, today, known, w);
        if ('tooLong' in plan) return plan;
        const parts: Diary[] = [];
        for (const r of plan.reads) {
            const got = await read({ ...r, ...q });
            if (!got.ok) return got;
            parts.push(got.diary);
        }
        const { from, to } = periodDays(p, today);
        return { ok: true, diary: joinDiaries(parts) ?? { days: [], from, to }, byDays: false };
    };
    const got = await run(way);
    if (way.range && 'ok' in got && !got.ok && got.code === 'range') {
        const again = await run({});
        return 'ok' in again && again.ok ? { ...again, byDays: true } : again;
    }
    return got;
}

/** The period moved by ‹ (-1) or › (+1): a week by 7 days, a month by 30, a range by its length; never past today (null: it does not move). */
export function shiftPeriod(p: DiaryPeriod, dir: -1 | 1, today: string): DiaryPeriod | null {
    if (p.kind === 'day' || p.kind === 'since') return null;
    const { to, n } = periodDays(p, today);
    if (dir > 0 && to >= today) return null;
    const by = p.kind === 'week' ? DIARY_WEEK_DAYS : p.kind === 'month' ? DIARY_MONTH_DAYS : n;
    let end = shiftDay(to, dir * by);
    if (end > today) end = today;
    const out: DiaryPeriod = { kind: p.kind, end: end === today ? '' : end };
    if (p.kind === 'range') out.from = shiftDay(end, -(n - 1));
    return out;
}

/** The last 92 days up to the period's end (a period too long to read, shown as far as it can be). */
export function periodLast(p: DiaryPeriod, today: string): DiaryPeriod {
    const { to } = periodDays(p, today);
    return { kind: 'range', end: to === today ? '' : to, from: shiftDay(to, -(DIARY_RANGE_MAX - 1)) };
}

const pad2 = (x: number): string => String(x).padStart(2, '0');

/** One date of a range the way each language writes it short: cs "24. 11.", en "24 Nov", de "24.11.", pl "24.11". */
function shortDate(day: string, lang: string, withMonth: boolean, withYear: boolean): string {
    const [y, m, d] = day.split('-').map(Number);
    const year = withYear ? String(y) : '';
    switch (lang) {
        case 'en': {
            let mon = '';
            try {
                mon = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
            } catch {
                mon = String(m);
            }
            return [String(d), withMonth ? mon : '', year].filter(Boolean).join(' ');
        }
        case 'de':
            return withMonth ? `${d}.${m}.${year}` : `${d}.`;
        case 'pl':
            return withMonth ? `${d}.${pad2(m)}${year ? `.${year}` : ''}` : String(d);
        default:
            return withMonth ? `${d}. ${m}.${year ? ` ${year}` : ''}` : `${d}.`;
    }
}

/**
 * A range of days named short: one month "24.–30. 11." (en "24–30 Nov"), two months "31. 10.–30. 11."
 * (en "31 Oct – 30 Nov"), with the years when it crosses a year or is not of `today`'s year (default: `to`'s).
 */
export function diaryRangeLabel(from: string, to: string, lang: string, today: string = to): string {
    if (from === to) return shortDate(from, lang, true, from.slice(0, 4) !== today.slice(0, 4));
    const crossYear = from.slice(0, 4) !== to.slice(0, 4);
    const withYear = crossYear || to.slice(0, 4) !== today.slice(0, 4);
    const sameMonth = !crossYear && from.slice(0, 7) === to.slice(0, 7);
    const dash = lang === 'en' && !sameMonth ? ' – ' : '–';
    const a = shortDate(from, lang, !sameMonth, crossYear);
    const b = shortDate(to, lang, true, withYear);
    return `${a}${dash}${b}`;
}

/** A time noted on this device, named short: "27. 11. 15:40" (en "27 Nov 15:40"), with the year when not `today`'s. */
export function diaryTimeLabel(isoTime: string, lang: string, today: string): string {
    const t = Date.parse(isoTime);
    if (!Number.isFinite(t)) return '';
    const d = new Date(t);
    const day = localDay(t);
    return `${shortDate(day, lang, true, day.slice(0, 4) !== today.slice(0, 4))} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** How a period is named in its row and the heading: the day's name, the range, or "since 27. 11. 15:40". */
export function diaryPeriodLabel(p: DiaryPeriod, today: string, lang: string,
    words: { today: string; yesterday: string; since: (d: string) => string }): string {
    if (p.kind === 'day') return diaryDayLabel(p.end || today, today, lang, words);
    if (p.kind === 'since') return words.since(p.since ? diaryTimeLabel(p.since, lang, today) : '');
    const { from, to } = periodDays(p, today);
    return diaryRangeLabel(from, to, lang, today);
}

// ==================== SINCE LAST FOLLOWED (spec 142 §19) ====================

const sinceMemo = new WeakMap<DiaryDay, Map<string, DiaryDay>>();

/**
 * A day without the sessions started before `since` (ISO): its counts worked out from the sessions kept
 * (the day itself when none is left out; the same day object for the same `since`).
 */
export function diaryDaySince(day: DiaryDay, since: string): DiaryDay {
    const at = Date.parse(since);
    if (!Number.isFinite(at)) return day;
    const keep = day.entries.filter(e => Date.parse(e.started) >= at);
    if (keep.length === day.entries.length) return day;
    let bySince = sinceMemo.get(day);
    if (!bySince) {
        bySince = new Map();
        sinceMemo.set(day, bySince);
    }
    const was = bySince.get(since);
    if (was) return was;
    const done = new Set<string>();
    const parked = new Set<string>();
    let cost: number | undefined;
    let partial = false;
    let readers: number | undefined;
    for (const e of keep) {
        if (e.task?.outcome === 'done') done.add(e.task.id);
        if (e.task?.outcome === 'parked') parked.add(e.task.id);
        if (e.costUsd !== undefined) cost = (cost ?? 0) + e.costUsd;
        if (e.costPartial || e.costUsd === undefined) partial = true;
        if (e.readersUsd !== undefined) readers = (readers ?? 0) + e.readersUsd;
    }
    const out: DiaryDay = {
        day: day.day, sessions: keep.length, tasksDone: done.size, tasksParked: parked.size,
        persons: new Set(keep.flatMap(e => e.persons.map(p => p.id))).size,
        facts: keep.reduce((n, e) => n + e.facts.length, 0),
        ...(cost !== undefined ? { costUsd: cost } : {}),
        ...(cost !== undefined && partial ? { costPartial: true } : {}),
        ...(readers !== undefined ? { readersUsd: readers } : {}),
        // The day's sentences speak of the whole day: not said for a part of it.
        summary: [],
        about: day.about,
        entries: keep,
    };
    bySince.set(since, out);
    return out;
}

/** The days of "since followed": each without the sessions before `since`, a day left empty out. */
export function diaryDaysSince(days: readonly DiaryDay[], since: string): DiaryDay[] {
    return days.map(d => diaryDaySince(d, since)).filter(d => d.entries.length > 0);
}

/** Changes (with their ISO `at`) not before `since`. */
export function changesSince<T extends { at: string }>(changes: readonly T[], since: string): T[] {
    const at = Date.parse(since);
    if (!Number.isFinite(at)) return [...changes];
    return changes.filter(c => {
        const t = Date.parse(c.at);
        return !Number.isFinite(t) || t >= at;
    });
}

/** Changes (with their ISO `at`) on the days from–to, by this device's date of each. */
export function changesInDays<T extends { at: string }>(changes: readonly T[], from: string, to: string): T[] {
    return changes.filter(c => {
        const d = dayOfTime(c.at);
        return !!d && d >= from && d <= to;
    });
}

// ==================== STEPPING OVER THE DAYS ====================

/**
 * What is known of one direction's days (or of all): the research's today, the days with work seen, the ranges
 * of days asked (inclusive, any order), and the day on and before which the research has no work at all.
 */
export interface DiaryNav {
    today: string;
    known: Set<string>;
    covered: [string, string][];
    floor: string | null;
}

export function newDiaryNav(today: string): DiaryNav {
    return { today, known: new Set(), covered: [], floor: null };
}

/** The asked range holding `day` (null: not asked). */
function rangeOf(nav: DiaryNav, day: string): [string, string] | null {
    let best: [string, string] | null = null;
    for (const r of nav.covered) {
        if (r[0] <= day && day <= r[1] && (!best || r[0] < best[0])) best = r;
    }
    return best;
}

/** An answer noted: its range asked, its days with work, and how far back the research has nothing. */
export function noteDiaryNav(nav: DiaryNav, d: Diary): void {
    nav.covered.push([d.from, d.to]);
    for (const day of d.days) nav.known.add(day.day);
    if (d.days.length > 0) return;
    if (d.last && d.last < d.from) {
        // Nothing between the last day with work and the range asked.
        nav.known.add(d.last);
        nav.covered.push([d.last, d.to]);
    } else if (!d.last) {
        nav.floor = nav.floor && nav.floor > d.to ? nav.floor : d.to;
    }
}

export type DiaryStep = { go: string } | { ask: DiaryQuery } | { none: true };

/** ‹: the newest day with work before `shown` (known: go; not asked yet: ask the 31 days before; none: the oldest). */
export function diaryPrevStep(nav: DiaryNav, shown: string): DiaryStep {
    let d = shiftDay(shown, -1);
    for (let guard = 0; guard < 10_000; guard++) {
        if (nav.floor && d <= nav.floor) return { none: true };
        const r = rangeOf(nav, d);
        if (!r) return { ask: { day: d, days: DIARY_DAYS_MAX } };
        let best: string | null = null;
        for (const k of nav.known) if (k >= r[0] && k <= d && (!best || k > best)) best = k;
        if (best) return { go: best };
        d = shiftDay(r[0], -1);
    }
    return { none: true };
}

/** ›: the nearest newer day with work (known: go; not asked yet: ask up to 31 days on), else today; none on today. */
export function diaryNextStep(nav: DiaryNav, shown: string): DiaryStep {
    if (shown >= nav.today) return { none: true };
    let d = shiftDay(shown, 1);
    for (let guard = 0; guard < 10_000; guard++) {
        if (d >= nav.today) return { go: nav.today };
        const r = rangeOf(nav, d);
        if (!r) {
            const end = shiftDay(d, DIARY_DAYS_MAX - 1);
            return { ask: { day: end < nav.today ? end : nav.today, days: DIARY_DAYS_MAX } };
        }
        let best: string | null = null;
        for (const k of nav.known) if (k >= d && k <= r[1] && (!best || k < best)) best = k;
        if (best) return { go: best };
        d = shiftDay(r[1], 1);
    }
    return { go: nav.today };
}

/** Whether ‹ can lead anywhere (false: the research has no older day; shown greyed). */
export function diaryHasPrev(nav: DiaryNav, shown: string): boolean {
    return !('none' in diaryPrevStep(nav, shown));
}

// ==================== THE DAYS READ (while the overview is open) ====================

/**
 * The overview's own window (spec 079 K3): it asks no bridge; each read is asked of the main window
 * (`diary-read`), which reads it with `fetchDiary` and answers.
 */
export interface DiaryRemote {
    read(q: DiaryQuery): Promise<DiaryResult>;
}
let remote: DiaryRemote | null = null;

export function setDiaryRemote(r: DiaryRemote | null): void {
    resetDiary();
    remote = r;
}

/** What the overview draws of the diary now. */
export interface DiaryShown {
    /** The day shown ('' = today, not known yet). */
    day: string;
    /** The research's today ('' = not known yet: this device's date is used). */
    today: string;
    isToday: boolean;
    /** The day read: its sessions (null: no work that day; undefined: not read yet). */
    data: DiaryDay | null | undefined;
    /** No work that day: the last day with work (null: none at all). */
    last: string | null;
    /** What was shown before, kept dimmed while the day asked is being read (undefined: nothing). */
    old: DiaryDay | null | undefined;
    loading: boolean;
    error: 'busy' | 'failed' | null;
    /** The direction picked is no longer in the research (said until the next step). */
    lineGone: boolean;
    /** The direction picked (null: all). */
    line: string | null;
    prev: boolean;
    next: boolean;
    /** The period shown (spec 142 §19): a day is `{ kind: 'day', end: day }` ('' = today). */
    period: DiaryPeriod;
    /** Its first and last day and how many days it has (a day: from = to = the day). */
    from: string;
    to: string;
    n: number;
    /**
     * The period's days with work, newest first (undefined: not read yet); "since followed" without the sessions
     * before its time. A day: that day alone, or none.
     */
    days: DiaryDay[] | undefined;
    /** What was shown before, kept dimmed while the period asked is being read (undefined: nothing). */
    oldDays: readonly DiaryDay[] | undefined;
    /** More days than the diary reads at once (DIARY_RANGE_MAX): how many (0: not too long; nothing is read). */
    tooLong: number;
}

interface DayRead {
    data: DiaryDay | null;
    last: string | null;
}

let base = '';
let lang = '';
/** The day shown (null: today). */
let shownDay: string | null = null;
let shownLine: string | null = null;
let lineGone = false;
/** The research's today ('' = not known yet). */
let today = '';
/** Whole days read, by day. */
const days = new Map<string, DayRead>();
/** What is known of the days of all (key '') and of each direction. */
const navs = new Map<string, DiaryNav>();
/** What was drawn last (kept dimmed while the next day is read). */
let lastDrawn: DiaryDay | null | undefined;
/** The period shown when longer than a day (null: a day, `shownDay`). */
let shownPeriod: DiaryPeriod | null = null;
/** Days a period's read found without work (known, so not read again; a day shown alone still reads its own). */
const noWork = new Set<string>();
/** The last day with work before a period read without any (`${from}…${to}`). */
const periodLasts = new Map<string, string | null>();
/** The days a period drew last (kept dimmed while the next period is read). */
let lastDrawnDays: readonly DiaryDay[] | undefined;
/** The bridge reads a period in one read (feature `diary.range`). */
let rangeOn = false;
let running: { key: string; ctl: AbortController } | null = null;
let failed: { key: string; code: 'busy' | 'failed'; again: () => void } | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let liveSig = '';
let listener: (() => void) | null = null;

/** Called after a read came (or failed): the overview draws again. */
export function onDiaryChange(fn: (() => void) | null): void {
    listener = fn;
    // The changes of a period older than /log reaches (spec 142 D4) come the same way.
    onLogPeriodChange(fn);
}

function changed(): void {
    listener?.();
}

/** Forget every day read and stop the read under way (another bridge, the overview closed, a test). */
export function resetDiary(): void {
    resetLogPeriods();
    running?.ctl.abort();
    running = null;
    failed = null;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = null;
    days.clear();
    navs.clear();
    noWork.clear();
    periodLasts.clear();
    shownPeriod = null;
    lastDrawnDays = undefined;
    base = '';
    lang = '';
    shownDay = null;
    shownLine = null;
    lineGone = false;
    today = '';
    lastDrawn = undefined;
    liveSig = '';
}

function todayNow(): string {
    return today || localDay();
}

function navOf(line: string | null): DiaryNav {
    const key = line ?? '';
    let n = navs.get(key);
    if (!n) {
        n = newDiaryNav(todayNow());
        navs.set(key, n);
    }
    n.today = todayNow();
    return n;
}

function readOne(q: DiaryQuery, signal: AbortSignal): Promise<DiaryResult> {
    if (!remote) return fetchDiary(base, q, signal);
    const r = remote;
    return new Promise<DiaryResult>((resolve) => {
        const onAbort = (): void => resolve({ ok: false, code: 'aborted' });
        if (signal.aborted) return onAbort();
        signal.addEventListener('abort', onAbort, { once: true });
        r.read(q).then(
            (res) => resolve(signal.aborted ? { ok: false, code: 'aborted' } : res),
            () => resolve({ ok: false, code: signal.aborted ? 'aborted' : 'failed' }),
        ).finally(() => signal.removeEventListener('abort', onAbort));
    });
}

/** The research's today learnt from an answer asked without a day. */
function noteToday(to: string): void {
    if (today === to) return;
    today = to;
    for (const n of navs.values()) n.today = to;
}

/** A whole-day answer kept: each of its days, and the day asked when it had no work. */
function keepDays(d: Diary, asked: string | null): void {
    for (const day of d.days) days.set(day.day, { data: day, last: null });
    const day = asked ?? d.to;
    if (!d.days.some(x => x.day === day)) days.set(day, { data: null, last: d.last ?? null });
}

/**
 * One read: `key` names it (a step aborts the read under way). `then` gets the answer;
 * a failed one is said in the section with Try again.
 */
function read(key: string, q: DiaryQuery, then: (d: Diary) => void, again: () => void, quiet = false): void {
    running?.ctl.abort();
    const ctl = new AbortController();
    running = { key, ctl };
    if (!quiet) failed = null;
    const at = base;
    void readOne({ ...q, ...(lang ? { lang } : {}) }, ctl.signal).then((r) => {
        if (running?.ctl !== ctl || at !== base) return;
        running = null;
        if (!r.ok) {
            if (r.code === 'aborted') return;
            if (r.code === 'line-gone') {
                shownLine = null;
                lineGone = true;
                navs.clear();
                failed = null;
                ensure();
                changed();
                return;
            }
            // A quiet refresh of today keeps what is shown.
            if (!quiet) failed = { key, code: r.code === 'busy' ? 'busy' : 'failed', again };
            changed();
            return;
        }
        then(r.diary);
        changed();
    });
}

/** A day read: with its work, or (a period's read) known to have none. */
function knownDay(day: string): boolean {
    return days.has(day) || noWork.has(day);
}

/** The whole day shown read, unless read (today: also read again when asked to); a period: its days not read yet. */
function ensure(): void {
    // A step under way decides the day first.
    if (running?.key.startsWith('step:')) return;
    // A failed read waits for Try again (or another day), never asks again by itself.
    if (failed) return;
    if (shownPeriod) {
        const pd = periodDays(shownPeriod, todayNow());
        if (pd.n <= DIARY_RANGE_MAX && !pd.days.every(knownDay)) loadPeriod(shownPeriod);
        return;
    }
    const day = shownDay;
    if (day !== null && days.has(day)) return;
    if (day === null && today && days.has(today)) return;
    loadDay(day, false);
}

function loadDay(day: string | null, quiet: boolean): void {
    const key = `day:${day ?? ''}`;
    if (running?.key === key) return;
    read(key, day ? { day } : {}, (d) => {
        if (!day) noteToday(d.to);
        noteDiaryNav(navOf(null), d);
        keepDays(d, day);
    }, () => loadDay(day, false), quiet);
}

const periodKeyOf = (pd: { from: string; to: string }): string => `${pd.from}…${pd.to}`;

/**
 * A period longer than a day read (spec 142 §19): its days not read yet, through `readDiaryPeriod` (1–3 reads
 * of 31 days, or one with `diary.range`; never brief: Sessions and Next need the summaries). Each day kept by
 * itself, the days without work noted, so an overlapping period reads nothing again.
 */
function loadPeriod(p: DiaryPeriod): void {
    const t = todayNow();
    const pd = periodDays(p, t);
    const key = `period:${periodKeyOf(pd)}`;
    if (running?.key === key) return;
    running?.ctl.abort();
    const ctl = new AbortController();
    running = { key, ctl };
    failed = null;
    const at = base;
    void readDiaryPeriod(q => readOne(q, ctl.signal), p, t, lang ? { lang } : {}, { range: rangeOn }, knownDay).then((r) => {
        if (running?.ctl !== ctl || at !== base) return;
        running = null;
        if ('tooLong' in r) {
            changed();
            return;
        }
        if (!r.ok) {
            if (r.code === 'aborted') return;
            failed = { key, code: r.code === 'busy' ? 'busy' : 'failed', again: () => loadPeriod(p) };
            changed();
            return;
        }
        const d = r.diary;
        for (const day of d.days) days.set(day.day, { data: day, last: null });
        for (const day of pd.days) if (!days.has(day)) noWork.add(day);
        if (d.days.length === 0) periodLasts.set(periodKeyOf(pd), d.last ?? null);
        noteDiaryNav(navOf(null), d);
        changed();
    }, () => {
        if (running?.ctl !== ctl) return;
        running = null;
        failed = { key, code: 'failed', again: () => loadPeriod(p) };
        changed();
    });
}

/** The last day with work before a period without any: as its read said, else the newest one known before it. */
function lastBefore(pd: { from: string; to: string }): string | null {
    const said = periodLasts.get(periodKeyOf(pd));
    if (said !== undefined) return said;
    let best: string | null = null;
    for (const k of navOf(null).known) if (k < pd.from && (!best || k > best)) best = k;
    for (const [k, v] of days) if (v.data && k < pd.from && (!best || k > best)) best = k;
    return best;
}

/** What the overview draws of a period longer than a day. */
function periodShown(p: DiaryPeriod): DiaryShown {
    const t = todayNow();
    const pd = periodDays(p, t);
    const key = `period:${periodKeyOf(pd)}`;
    const tooLong = pd.n > DIARY_RANGE_MAX ? pd.n : 0;
    const read = !tooLong && pd.days.every(knownDay);
    let list: DiaryDay[] | undefined;
    if (read) {
        list = pd.days.map(d => days.get(d)?.data).filter((x): x is DiaryDay => !!x);
        if (p.kind === 'since' && p.since) list = diaryDaysSince(list, p.since);
    }
    const loading = !!running && running.key === key && !read;
    const error = failed && !loading && !read ? failed.code : null;
    const oldDays = read ? undefined : lastDrawnDays;
    if (read) lastDrawnDays = list;
    const floor = navOf(null).floor;
    return {
        day: pd.to, today, isToday: pd.to === t,
        data: list ? list[0] ?? null : undefined,
        last: list && list.length === 0 ? lastBefore(pd) : null,
        old: undefined,
        loading, error, lineGone, line: shownLine,
        prev: p.kind !== 'since' && !(floor && pd.from <= floor),
        next: p.kind !== 'since' && pd.to < t,
        period: { ...p }, from: pd.from, to: pd.to, n: pd.n,
        days: list, oldDays, tooLong,
    };
}

/**
 * The diary of the overview drawn now (`b`: its bridge, `l`: the language of its sentences): starts the read
 * of the day (or period) shown when it is not read yet. Another bridge or language forgets the days read.
 * `way.range`: the research reads a period in one read (feature `diary.range`).
 */
export function diaryShown(b: string, l: string, way: { range?: boolean } = {}): DiaryShown {
    if (b !== base || l !== lang) {
        const keep = { line: shownLine, period: shownPeriod };
        resetDiary();
        base = b;
        lang = l;
        shownLine = b === '' ? null : keep.line;
        shownPeriod = b === '' ? null : keep.period;
    }
    rangeOn = !!way.range;
    if (base || remote) ensure();
    if (shownPeriod) return periodShown(shownPeriod);
    const t = todayNow();
    const day = shownDay ?? (today || '');
    const got = days.get(shownDay ?? today);
    const key = `day:${shownDay ?? ''}`;
    // A step under way keeps the day shown, dimmed, until its answer says where it goes.
    const stepping = !!running && running.key.startsWith('step:');
    const loading = stepping || (!!running && running.key === key && !got);
    const error = failed && !loading ? failed.code : null;
    const nav = navOf(shownLine);
    const at = shownDay ?? t;
    const isToday = shownDay === null || shownDay === t;
    const data = got ? got.data : undefined;
    const old = got ? undefined : lastDrawn;
    const oldDays = got ? undefined : lastDrawnDays;
    if (got) {
        lastDrawn = got.data;
        lastDrawnDays = got.data ? [got.data] : [];
    }
    const noDays = got?.data === null && !got.last;
    return {
        day, today, isToday,
        data,
        last: got ? got.last : null,
        old,
        loading,
        error,
        lineGone,
        line: shownLine,
        prev: !noDays && diaryHasPrev(nav, at),
        next: !isToday,
        period: { kind: 'day', end: shownDay ?? '' },
        from: at, to: at, n: 1,
        days: got ? (got.data ? [got.data] : []) : undefined,
        oldDays,
        tooLong: 0,
    };
}

/** The period shown (a day: `{ kind: 'day', end }`, '' = today). */
export function diaryPeriod(): DiaryPeriod {
    return shownPeriod ? { ...shownPeriod } : { kind: 'day', end: shownDay ?? '' };
}

/**
 * Show a period (spec 142 §19): a day goes as `diaryGo`; a week, a month, from–to or since followed reads the days
 * of it not read yet (a period of more than 92 days reads nothing: the overview says so).
 */
export function setDiaryPeriod(p: DiaryPeriod): void {
    if (p.kind === 'day') {
        diaryGo(p.end || null);
        return;
    }
    lineGone = false;
    failed = null;
    if (running && !running.key.startsWith('period:')) {
        running.ctl.abort();
        running = null;
    }
    const end = p.end && p.end < todayNow() ? p.end : '';
    shownPeriod = { kind: p.kind, end, ...(p.from ? { from: p.from } : {}), ...(p.since ? { since: p.since } : {}) };
    ensure();
    changed();
}

/** ‹ or › of a period longer than a day: a week by 7 days, a month by 30, from–to by its length (never past today). */
export function diaryShiftPeriod(dir: 'prev' | 'next'): void {
    if (!shownPeriod) return;
    const p = shiftPeriod(shownPeriod, dir === 'prev' ? -1 : 1, todayNow());
    if (p) setDiaryPeriod(p);
}

/**
 * What the overview shows of the diary, handed to its own window when the overview moves there (spec 142 §7,
 * as the lines' state): the day and direction shown, the research's today, the reads of that day and of
 * today, and what is known of stepping over the days. Nothing of the bridge's address.
 */
export interface DiaryHandover {
    lang: string;
    today: string;
    day: string | null;
    /** A period longer than a day shown (none: the day). */
    period?: DiaryPeriod;
    /** Days a period's read found without work. */
    noWork?: string[];
    line: string | null;
    days: { day: string; data: DiaryDay | null; last: string | null }[];
    navs: { key: string; today: string; known: string[]; covered: [string, string][]; floor: string | null }[];
}

/** The diary shown now, for the overview's own window (null: nothing read). */
export function diaryHandover(): DiaryHandover | null {
    if (!base && !remote) return null;
    if (days.size === 0 && shownDay === null && shownLine === null && !shownPeriod) return null;
    const inPeriod = shownPeriod ? periodDays(shownPeriod, todayNow()) : null;
    const keep = [...new Set([shownDay ?? today, today, ...(inPeriod && inPeriod.n <= DIARY_RANGE_MAX ? inPeriod.days : [])].filter(Boolean))];
    return {
        lang, today, day: shownDay, line: shownLine,
        ...(shownPeriod ? { period: { ...shownPeriod }, noWork: keep.filter(d => noWork.has(d)) } : {}),
        days: keep.flatMap(d => {
            const got = days.get(d);
            return got ? [{ day: d, data: got.data, last: got.last }] : [];
        }),
        navs: [...navs].map(([key, n]) => ({
            key, today: n.today, known: [...n.known], covered: n.covered.map(r => [r[0], r[1]] as [string, string]), floor: n.floor,
        })),
    };
}

const dayOrNull = (v: unknown): string | null | undefined => (v === null ? null : diaryDay(v) ?? undefined);

/**
 * The overview's own window takes the diary the main window showed (`diaryHandover`): the same day,
 * direction and reads, without asking again. Its reads still go through the main window. False: not one.
 */
export function applyDiaryHandover(raw: unknown): boolean {
    const h = rec(raw);
    if (!h || typeof h.lang !== 'string' || !(h.lang === '' || LANG_RE.test(h.lang))) return false;
    const t = h.today === '' ? '' : diaryDay(h.today);
    const day = dayOrNull(h.day);
    const line = h.line === null ? null : typeof h.line === 'string' && LINE_ID_RE.test(h.line) ? h.line : undefined;
    if (t === null || day === undefined || line === undefined || !Array.isArray(h.days) || !Array.isArray(h.navs)) return false;
    const keepRemote = remote;
    resetDiary();
    remote = keepRemote;
    lang = h.lang;
    today = t;
    shownDay = day;
    shownLine = line;
    const p = rec(h.period);
    const kind = typeof p?.kind === 'string' && (DIARY_PERIOD_KINDS as readonly string[]).includes(p.kind) && p.kind !== 'day' ? p.kind as DiaryPeriodKind : null;
    if (p && kind) {
        const end = p.end === '' ? '' : diaryDay(p.end);
        const from = p.from === undefined ? undefined : diaryDay(p.from);
        const since = typeof p.since === 'string' && p.since.length <= 40 && Number.isFinite(Date.parse(p.since)) ? p.since : undefined;
        if (end !== null && from !== null) shownPeriod = { kind, end, ...(from ? { from } : {}), ...(since ? { since } : {}) };
    }
    for (const v of Array.isArray(h.noWork) ? h.noWork.slice(0, DIARY_RANGE_MAX + 2) : []) {
        const d = diaryDay(v);
        if (d) noWork.add(d);
    }
    for (const v of h.days.slice(0, DIARY_RANGE_MAX + 2)) {
        const r = rec(v);
        const d = diaryDay(r?.day);
        const data = rec(r?.data);
        const last = dayOrNull(r?.last);
        if (!r || !d || last === undefined) continue;
        if (r.data !== null && (!data || data.day !== d || !Array.isArray(data.entries) || !Array.isArray(data.summary))) continue;
        days.set(d, { data: r.data === null ? null : data as unknown as DiaryDay, last });
    }
    for (const v of h.navs.slice(0, 50)) {
        const r = rec(v);
        if (!r || typeof r.key !== 'string' || !(r.key === '' || LINE_ID_RE.test(r.key))) continue;
        const n = newDiaryNav(diaryDay(r.today) ?? todayNow());
        for (const k of Array.isArray(r.known) ? r.known.slice(0, 1000) : []) {
            const d = diaryDay(k);
            if (d) n.known.add(d);
        }
        for (const c of Array.isArray(r.covered) ? r.covered.slice(0, 1000) : []) {
            const a = Array.isArray(c) ? diaryDay(c[0]) : null;
            const b = Array.isArray(c) ? diaryDay(c[1]) : null;
            if (a && b) n.covered.push([a, b]);
        }
        n.floor = diaryDay(r.floor);
        navs.set(r.key, n);
    }
    lastDrawn = days.get(shownDay ?? today)?.data;
    return true;
}

/** Show a day (none: today); its whole day read when not read yet. */
export function diaryGo(day: string | null): void {
    lineGone = false;
    failed = null;
    shownPeriod = null;
    shownDay = day === null || day === todayNow() ? null : day;
    if (running?.key.startsWith('step:') || running?.key.startsWith('period:')) {
        running.ctl.abort();
        running = null;
    }
    ensure();
    changed();
}

/**
 * The period and direction a Diary opened anew starts with (its default view, spec 142 §22), set before it is
 * drawn: nothing is read and nothing drawn here, the next `diaryShown` reads it.
 */
export function presetDiary(p: DiaryPeriod, line: string | null): void {
    lineGone = false;
    failed = null;
    if (running) {
        running.ctl.abort();
        running = null;
    }
    shownLine = line;
    if (p.kind === 'day') {
        shownPeriod = null;
        shownDay = p.end && p.end !== todayNow() ? p.end : null;
        return;
    }
    shownDay = null;
    shownPeriod = { kind: p.kind, end: '', ...(p.from ? { from: p.from } : {}), ...(p.since ? { since: p.since } : {}) };
}

/** ‹ or ›: over the days with work (of the direction picked); asks the bridge only for days not asked yet. */
export function diaryStep(dir: 'prev' | 'next'): void {
    lineGone = false;
    failed = null;
    const line = shownLine;
    const run = (): void => {
        const nav = navOf(line);
        const at = shownDay ?? todayNow();
        const step = dir === 'prev' ? diaryPrevStep(nav, at) : diaryNextStep(nav, at);
        if ('go' in step) {
            diaryGo(step.go);
            return;
        }
        if ('none' in step) {
            changed();
            return;
        }
        read(`step:${dir}:${step.ask.day ?? ''}:${line ?? ''}`, { ...step.ask, ...(line ? { line } : {}) }, (d) => {
            noteDiaryNav(nav, d);
            // An answer of all directions holds whole days: kept for showing.
            if (!line) keepDays(d, null);
            // The range asked is known now: the step is worked out again (it moves on or ends).
            queueMicrotask(run);
        }, run);
    };
    run();
}

/** The direction picked in the filter (null: all); ‹ › step over its days from now on. */
export function setDiaryLine(line: string | null): void {
    shownLine = line;
    lineGone = false;
    changed();
}

/** Try the failed read again (the same day and direction). */
export function retryDiary(): void {
    const f = failed;
    failed = null;
    if (f) f.again();
    else ensure();
    changed();
}

/** What of a research's state tells that it did something (the overview's session, its source). */
export interface DiaryLiveOf {
    headAt?: string;
    changes: readonly { at: string }[];
    working: readonly unknown[];
    queueCounts?: { rev?: unknown } | null;
}

/**
 * The print of what the research did last, as the overview hears it: its head's time, the newest change, the
 * sessions at work, the queue's revision. Following and the overview open without following (its bridge asked
 * at each regular status, the same news that refreshes Changes) both have it; only the tree (no bridge): ''.
 */
export function diaryLiveSig(s: DiaryLiveOf, source: 'live' | 'bridge' | 'tree'): string {
    if (source === 'tree') return '';
    return [s.headAt ?? '', s.changes[0]?.at ?? '', s.working.length, s.queueCounts?.rev ?? ''].join('|');
}

/**
 * What the research did last (`diaryLiveSig`), following or not. A new one reads today again after
 * DIARY_REFRESH_MS when today is shown (a burst reads once; what is shown stays until the new day comes).
 * The first one only notes it.
 */
export function noteDiaryLive(sig: string): void {
    if (!sig || sig === liveSig) return;
    const first = liveSig === '';
    liveSig = sig;
    if (first) return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
        refreshTimer = null;
        if (shownDay !== null || (!base && !remote)) return;
        // A period ending today reads today again too (its other days stay as read).
        if (shownPeriod && periodDays(shownPeriod, todayNow()).to !== todayNow()) return;
        loadDay(null, true);
    }, DIARY_REFRESH_MS);
}

// ==================== WHAT THIS DEVICE KNOWS OF IT ====================

/** The researches whose last status on this device had `diary` (lower-case ids; "… once the research is on" names it). */
export const DIARY_KNOWN_KEY = 'strom-diary-known';
const DIARY_KNOWN_MAX = 50;

function readKnown(): string[] {
    try {
        const v = JSON.parse(localStorage.getItem(DIARY_KNOWN_KEY) ?? '[]') as unknown;
        return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, DIARY_KNOWN_MAX) : [];
    } catch {
        return [];
    }
}

/** The research's status said its features: whether it has the diary is kept for when it is off. */
export function noteDiaryKnown(researchId: string, has: boolean): void {
    const id = researchId.toLowerCase();
    if (!id) return;
    const known = readKnown();
    if (known.includes(id) === has) return;
    const next = has ? [id, ...known].slice(0, DIARY_KNOWN_MAX) : known.filter(x => x !== id);
    try { localStorage.setItem(DIARY_KNOWN_KEY, JSON.stringify(next)); } catch { /* not kept */ }
}

/** The research's last status on this device had the diary. */
export function diaryKnown(researchId: string): boolean {
    return !!researchId && readKnown().includes(researchId.toLowerCase());
}
