/**
 * The section Diary of the Research overview (spec 142 U3, K2.1–K2.3, K3.3,
 * §17, §18): one section for the research's diary and its changes (Progress
 * before it). Over its content the views (What happened, By person, Sessions,
 * Changes), then one day at a time — its row with
 * ‹ › and Today — and the view: What happened (what was found, the
 * sources and stories, what was searched for in vain, what waits, the next
 * steps, the counts; long lists ten at a time and "N more ▸"); by person (each
 * person or family with its details, sources, stories, searches in vain and
 * waiting tasks, what is about nobody under No person); the day's
 * sessions under its counts (folded rows that unfold into where it was
 * searched, the new people and details, the next step and the task in the
 * research), grouped and filtered by direction when the day had more than
 * one; or the changes by step. No view has the day's summary sentences (K5.4). Without the diary (an older research, none with an agent, an
 * archive) only Changes, without the views. Read through the bridge
 * (`src/research-diary.ts`), no AI, no terminal: nothing here has a mark but
 * "Open the task in the research" and "Older in the research" (the
 * research's terminal).
 *
 * The research's text is set as text, never HTML, and without its ids. The
 * view shown, the sessions unfolded by hand, the direction picked, "Show
 * more" and the lists shown whole last while the overview is open (`resetDiaryView`).
 */

import { DataManager } from '../data.js';
import { strings, getCurrentLanguage } from '../strings.js';
import type { Person, PersonId } from '../types.js';
import { researchLinkMark } from '../research-link.js';
import { shownName } from '../person-name.js';
import {
    DiaryDay, DiaryEntry, DiaryFact, DiaryHouse, DiaryHouseFact, DiarySearch, DiaryShown, DiaryWho, diaryDayLabel, diaryOffered, diaryShown, diaryStep,
    diaryGo, changesInDays, changesSince, diaryLiveSig, localDay, noteDiaryLive, onDiaryChange, retryDiary, setDiaryLine, type DiaryPeriod,
    diaryPeriodLabel, diaryRangeLabel, diaryShiftPeriod, diaryTimeLabel, periodDays, periodLast, setDiaryPeriod, shiftDay,
    diaryPeriod, presetDiary,
} from '../research-diary.js';
import {
    type DiaryDefaultView, diaryDefault, diaryDefaultPeriodOf, diaryPeriodOfDefault, isAppDiaryDefault, resetDiaryDefault,
    restoreDiaryDefault, sameDiaryDefault, setDiaryDefault,
} from './diary-default.js';
import {
    DIARY_KINDS, DIARY_VIEWS, type DiaryView, type DiaryChangeIn, type DiaryCounts, type DiaryFilterCounts, type DiaryFilters, type DiaryFoundOf,
    type DiaryKind, type DiaryPersonRow, type DiaryPlace, type FoundFact, type VainSearch, type WaitingTask, diaryByPerson, diaryFoundOf,
    type DiaryHouseRow, type FoundHouse, type FoundHouseFact, diaryHouseFactKind, foundWhere,
    diaryChangesIn, diaryChangesOf, diaryFactDate, diaryFactKind, diaryFilterCounts, diaryFiltersOn, diarySessionsOf, diaryHit,
} from '../research-diary-found.js';
import type { OverviewSourceKind } from '../research-overview-source.js';
import { DIARY_HOUSES_FEATURE, DIARY_RANGE_FEATURE, DIARY_SEARCH_FEATURE } from '../research-link.js';
import { PEOPLE_SEARCH_FEATURE } from '../device/device-research-data.js';
import {
    type WholeSearchShown, type WholeWay, askWholeSearch, onWholeSearchChange, resetWholeSearch, wholeQueryOk, wholeSearchShown,
} from '../research-diary-search.js';
import { foldSearch2, tokenize } from '../section-search-match.js';
import { highlightHtml } from './table-view/table-filter.js';
import { focusFirstSectionRow, overviewSearches, type SectionSearch } from './section-search.js';
import { bindSheetSearch, searchSummaryEl } from './section-search-view.js';
import { lastFollowed } from '../live-last-followed.js';
import { uiModule } from './module.js';
import { LiveChangeItem, LiveFold, LiveSession, appendChangeText, changesHeldSince, el, liveSection, instructionTag, periodChangeItems, researchSession } from './research-ui.js';
import { type SectionMenuExtra, bindSectionMenu, sectionClickSwallowed, setSectionMenuExtras } from './live-section-edit-ui.js';
import { type DiaryMenuEntry, diaryMenuOpen, openDiaryMenu } from './research-diary-menu.js';
import { openDiaryRange } from './research-diary-range.js';
import { segmentArrowTarget } from './live-section-edit.js';
import { setResearchActionLabel } from './research-open-mark.js';
import { topPrefs } from './live-section-prefs.js';
import { noteOverviewSectionRows } from './overview-columns-ui.js';
import { showChangeHead } from './research-overview-ui.js';

type Mode = 'docked' | 'overlay' | 'sheet' | 'window';

/** Sessions of a day shown before "Show N more sessions". */
export const DIARY_SESSIONS_SHOWN = 10;
/** Searches of a session shown before "and N more searches". */
export const DIARY_SEARCHES_SHOWN = 5;
/** A list of What happened (and the views after it) shown whole up to this many items, else DIARY_LIST_SHOWN + "N more ▸" (§8). */
export const DIARY_LIST_WHOLE = 12;
export const DIARY_LIST_SHOWN = 10;
/** A person's details shown whole up to this many, else DIARY_FACTS_SHOWN + "N more ▸" (§8). */
export const DIARY_FACTS_WHOLE = 6;
export const DIARY_FACTS_SHOWN = 5;
/** The place menu: at most this many archives, books or places under each heading, searched in the menu over DIARY_PLACES_SEARCH. */
export const DIARY_PLACES_SHOWN = 30;
export const DIARY_PLACES_SEARCH = 12;
/** "Loading the diary…" only after this long (a quick answer does not flash it). */
const LOADING_SHOWN_MS = 150;

/** The filter's choice: all directions, one (G…), or the sessions without one. */
type LineFilter = 'all' | 'none' | string;

/** The views the switch offers (spec 142 §18): What happened, By person, Sessions, Changes. */
export const DIARY_VIEWS_OFFERED: readonly DiaryView[] = DIARY_VIEWS;

/** An item of a person's row in By person (§18): a detail, a source, a story, a search in vain, a waiting task. */
type PersonItem =
    | { kind: 'fact'; ff: FoundFact }
    | { kind: 'source' | 'story'; c: DiaryChangeIn }
    | { kind: 'vain'; v: VainSearch }
    | { kind: 'wait'; w: WaitingTask }
    | { kind: 'house'; hf: FoundHouseFact };

/** A row's items in the order drawn: details, sources, stories, searched in vain, waiting. */
function personItems(r: Pick<DiaryPersonRow, 'sources' | 'stories' | 'vain' | 'waiting'> & { facts?: readonly FoundFact[] }): PersonItem[] {
    return [
        ...(r.facts ?? []).map((ff): PersonItem => ({ kind: 'fact', ff })),
        ...r.sources.map((c): PersonItem => ({ kind: 'source', c })),
        ...r.stories.map((c): PersonItem => ({ kind: 'story', c })),
        ...r.vain.map((v): PersonItem => ({ kind: 'vain', v })),
        ...r.waiting.map((w): PersonItem => ({ kind: 'wait', w })),
    ];
}

/** A house's items in the order drawn (spec 145 T11): its items, stories, searched in vain, waiting. */
function houseItems(r: Pick<DiaryHouseRow, 'facts' | 'stories' | 'vain' | 'waiting'>): PersonItem[] {
    return [
        ...r.facts.map((hf): PersonItem => ({ kind: 'house', hf })),
        ...r.stories.map((c): PersonItem => ({ kind: 'story', c })),
        ...r.vain.map((v): PersonItem => ({ kind: 'vain', v })),
        ...r.waiting.map((w): PersonItem => ({ kind: 'wait', w })),
    ];
}

/** Where all of a house's items were found, said once at the house ('' = at each item, or it has other items too). */
function houseRowWhere(facts: readonly FoundHouseFact[], others: number): string {
    if (others > 0 || facts.length === 0) return '';
    const w = facts[0].where;
    return w && facts.every(f => f.where === w) ? w : '';
}

/** Where all of a row's details were found, said once at the person ('' = at each detail, or the row has other items too). */
function rowWhere(facts: readonly FoundFact[], others: number): string {
    if (others > 0 || facts.length === 0) return '';
    const w = facts[0].where;
    return w && facts.every(f => f.where === w) ? w : '';
}

/** The app's view a Diary starts with: What happened (the default view saved by the user is put over it when drawn, §22). */
function startView(): DiaryView {
    return 'found';
}

/** The tree whose default view (§22) the Diary was opened with (null: not yet, the next draw puts it). */
let defaultFor: string | null = null;
/** The own window took the main window's view (its handover): the default is not put over it. */
let defaultHeld = false;
/** The research's today the Diary was drawn with last (the default view's From–to counts its days to it). */
let drawnToday = '';

/** Sessions unfolded or folded by hand (`${day}:${started}:${line}`), while the overview is open. */
const toggledSessions = new Set<string>();
/** Days whose every session is shown ("Show N more sessions"). */
const allShown = new Set<string>();
/** Lists shown whole by hand ("N more ▸", §8): `${day}:${direction}:${list}`; kept while the overview is open. */
const expandedLists = new Set<string>();
let lineFilter: LineFilter = 'all';
/** The picked direction's name (said in its chip on a day without it). */
let lineFilterName = '';
/** The other filters (spec 142 §20): the kinds picked (none: all), the archive, book or place, the person (P…) and its name. */
let kindsOn: DiaryKind[] = [];
let placeOn: DiaryPlace | undefined;
let personOn: string | undefined;
let personOnName = '';
/** The research says houses in its diary (feature `diary.houses`, spec 145 T11): the kind Houses and the houses' rows. */
let housesShown = false;
/** Items a part of the period menu adds (part E: the default view), after a separator. */
let periodMenuExtras: (() => DiaryMenuEntry[]) | null = null;
/** The view shown while the overview is open (switching changes nothing else: day, direction, unfolded sessions). */
let shownView: DiaryView = startView();
/** Since when the diary is being read (0: it is not), for "Loading…" after LOADING_SHOWN_MS. */
let loadingSince = 0;
let loadingTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * The search of the period (spec 142 §21) while the section draws: what its rows must hold (none: no search) and its
 * words folded for the marks. Its text is the field's (`overviewSearches`), kept while the overview is open.
 */
let searchHit: ReturnType<typeof diaryHit> | undefined;
let searchWords: string[] = [];
/** On a phone the field stands in place of the period row, opened by the magnifier (§21). */
let phoneSearchOpen = false;
/**
 * The phone's layout (§23, `dv-narrow`) on a phone, a phone held sideways and an own window narrower than
 * `NARROW_WINDOW`: the period row with the magnifier, under it one row scrolled sideways (the views, the
 * directions, the kinds). `narrowDrawn`: what the own window was drawn as (a resize over the width draws anew);
 * `narrowLeft`: where that row was scrolled (null: not yet, the picked view and direction are brought in sight).
 */
const NARROW_WINDOW = 440;
let narrowDrawn: boolean | null = null;
let narrowLeft: number | null = null;
let narrowResize = false;

function scrollSep(): HTMLElement {
    const sep = el('span', 'dv-scroll-sep');
    sep.setAttribute('aria-hidden', 'true');
    return sep;
}

function diaryNarrow(mode: Mode): boolean {
    return mode === 'sheet' || (mode === 'window' && window.innerWidth < NARROW_WINDOW);
}

/** The period searched, named for "Nothing for … in {period}", and the session (the whole search's bridge). */
let searchAt: { period: string; s: LiveSession } | null = null;

/** The overview closed (or another tree): nothing of the diary's view is kept. */
export function resetDiaryView(): void {
    defaultFor = null;
    defaultHeld = false;
    setSectionMenuExtras(null);
    phoneSearchOpen = false;
    narrowDrawn = null;
    narrowLeft = null;
    searchHit = undefined;
    searchWords = [];
    searchAt = null;
    resetWholeSearch();
    toggledSessions.clear();
    allShown.clear();
    expandedLists.clear();
    lineFilter = 'all';
    lineFilterName = '';
    kindsOn = [];
    placeOn = undefined;
    personOn = undefined;
    personOnName = '';
    shownView = startView();
    loadingSince = 0;
    if (loadingTimer) clearTimeout(loadingTimer);
    loadingTimer = null;
}

/** What the diary's view holds (the view, sessions folded by hand, days shown whole, the filter), for the overview's own window. */
export interface DiaryViewHandover {
    view: DiaryView;
    toggled: string[];
    allShown: string[];
    /** Lists shown whole ("N more ▸"). */
    expanded: string[];
    lineFilter: string;
    lineFilterName: string;
    /** The other filters (§20). */
    kinds?: DiaryKind[];
    place?: DiaryPlace;
    person?: string;
    personName?: string;
}

export function diaryViewHandover(): DiaryViewHandover {
    return {
        view: shownView, toggled: [...toggledSessions], allShown: [...allShown], expanded: [...expandedLists], lineFilter, lineFilterName,
        kinds: [...kindsOn], ...(placeOn ? { place: { ...placeOn } } : {}), ...(personOn ? { person: personOn, personName: personOnName } : {}),
    };
}

/** The items a later part adds to the period menu (after a separator; none: no separator). */
export function setDiaryPeriodMenuExtras(fn: (() => DiaryMenuEntry[]) | null): void {
    periodMenuExtras = fn;
}

/** The filters on now, for the tests and the parts beside the Diary. */
export function diaryFiltersShown(): { line: string; kinds: DiaryKind[]; place?: DiaryPlace; person?: string } {
    return { line: lineFilter, kinds: [...kindsOn], ...(placeOn ? { place: placeOn } : {}), ...(personOn ? { person: personOn } : {}) };
}

/** The view shown (for the tests and the parts that draw beside it). */
export function diaryViewShown(): DiaryView {
    return DIARY_VIEWS_OFFERED.includes(shownView) ? shownView : startView();
}

/** The overview's own window takes the view the main window had (spec 142 §7). */
export function applyDiaryViewHandover(raw: unknown): void {
    resetDiaryView();
    const v = raw && typeof raw === 'object' ? raw as Partial<Record<keyof DiaryViewHandover, unknown>> : null;
    if (!v) return;
    defaultHeld = true;
    const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string' && y.length <= 120).slice(0, 500) : []);
    if (typeof v.view === 'string' && (DIARY_VIEWS_OFFERED as readonly string[]).includes(v.view)) shownView = v.view as DiaryView;
    for (const k of strs(v.toggled)) toggledSessions.add(k);
    for (const k of strs(v.allShown)) allShown.add(k);
    for (const k of strs(v.expanded)) expandedLists.add(k);
    if (typeof v.lineFilter === 'string' && (v.lineFilter === 'all' || v.lineFilter === 'none' || /^G\d{1,9}$/.test(v.lineFilter))) {
        lineFilter = v.lineFilter;
        lineFilterName = typeof v.lineFilterName === 'string' ? v.lineFilterName.slice(0, 200) : '';
    }
    if (Array.isArray(v.kinds)) kindsOn = DIARY_KINDS.filter(k => (v.kinds as unknown[]).includes(k));
    const pl = v.place && typeof v.place === 'object' ? v.place as Partial<DiaryPlace> : null;
    if (pl && (pl.kind === 'archive' || pl.kind === 'book' || pl.kind === 'place') && typeof pl.name === 'string' && pl.name.length <= 300) {
        placeOn = { kind: pl.kind, name: pl.name, ...(typeof pl.id === 'string' && pl.id.length <= 40 ? { id: pl.id } : {}) };
    }
    if (typeof v.person === 'string' && /^[A-Z]\d{1,9}$/.test(v.person)) {
        personOn = v.person;
        personOnName = typeof v.personName === 'string' ? v.personName.slice(0, 200) : '';
    }
}

/** The control of the Diary's views or day row focused before a redraw gets the focus back after it (else the page has it). */
export function keepDiaryFocus(): () => void {
    const a = document.activeElement as HTMLElement | null;
    const key = a?.closest?.('#research-overview') ? a.dataset?.diaryFocus : undefined;
    if (!key) return () => {};
    return () => {
        const now = document.activeElement;
        if (now && now !== document.body && now.isConnected) return;
        const root = document.querySelector('#research-overview');
        const t = root?.querySelector<HTMLElement>(`[data-diary-focus="${key}"]`)
            ?? root?.querySelector<HTMLElement>('[data-diary-focus="prev"]');
        t?.focus({ preventScroll: true });
    };
}

const SESSION_KEY = (day: string, e: DiaryEntry): string => `${day}:${e.started}:${e.line?.id ?? ''}`;

function hhmm(iso: string | undefined): string {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(t) ? new Date(t).toLocaleTimeString(getCurrentLanguage(), { hour: 'numeric', minute: '2-digit' }) : '';
}

function money(usd: number): string {
    try {
        return new Intl.NumberFormat(getCurrentLanguage(), { style: 'currency', currency: 'USD' }).format(usd);
    } catch {
        return `${usd.toFixed(2)} $`;
    }
}

/** The groups of a day by direction, in the data's order; "No direction" last. */
function lineGroups(day: DiaryDay): { key: string; name: string; entries: DiaryEntry[] }[] {
    return lineGroupsOf(day.entries);
}

/** Sessions grouped by direction, in their order; "No direction" last. */
function lineGroupsOf(entries: readonly DiaryEntry[]): { key: string; name: string; entries: DiaryEntry[] }[] {
    const L = strings.live;
    const groups: { key: string; name: string; entries: DiaryEntry[] }[] = [];
    for (const e of entries) {
        const key = e.line?.id ?? '';
        let g = groups.find(x => x.key === key);
        if (!g) {
            g = { key, name: e.line?.name ?? L.knowsGroupNoLine, entries: [] };
            groups.push(g);
        }
        g.entries.push(e);
    }
    const none = groups.findIndex(g => g.key === '');
    if (none >= 0 && none < groups.length - 1) groups.push(...groups.splice(none, 1));
    return groups;
}

/** What a session did: its task, else its summary's first sentence, else "Session without a task". */
function sessionWhat(e: DiaryEntry): string {
    if (e.task?.what) return e.task.what;
    const first = e.summary?.match(/^.+?[.!?](\s|$)/)?.[0]?.trim() ?? e.summary;
    return first || strings.live.diary.noTask;
}

/** Its result and how its task ended ("found · continues"; "interrupted, nothing written"; "no task"). */
function sessionState(e: DiaryEntry): string {
    const D = strings.live.diary;
    const parts: string[] = [];
    if (e.interrupted && !e.summary) parts.push(D.interrupted);
    else if (e.result && e.result !== 'none') parts.push(D.result[e.result] ?? '');
    if (e.task?.outcome) parts.push(D.outcome[e.task.outcome] ?? '');
    const said = parts.filter(Boolean);
    if (said.length === 0 && !e.task) said.push(D.noTaskState);
    return said.join(' · ');
}

/** When a session ran: "09:00–09:40", an open one "from 13:05 · in progress". */
function sessionSpan(e: DiaryEntry): string {
    const D = strings.live.diary;
    const from = hhmm(e.started);
    if (e.state === 'open') return `${D.from(from)} · ${D.running}`;
    const to = hhmm(e.ended);
    return to ? `${from}–${to}` : from;
}

/** Where a search looked: book · archive · images 12–30 · years · how. */
function searchWhere(q: DiarySearch): string {
    const D = strings.live.diary;
    const pages = q.pages ? q.pages.split('-') : [];
    const images = pages.length === 2 ? D.images(pages[0], pages[1]) : pages.length === 1 ? D.image(pages[0]) : '';
    const method = q.method ? D.method[q.method] ?? '' : '';
    // years as written ("1883-1887") read as a range: 1883–1887
    const years = q.years ? q.years.replace(/(\d)-(\d)/g, '$1–$2') : '';
    return [q.book, q.archive, images, years, method].filter(Boolean).join(' · ');
}

/** Where a question was searched in vain, its searches merged: book · archive · images 1–22, 40–58 · years · how (§4). */
function vainWhere(v: VainSearch): string {
    const D = strings.live.diary;
    const pages = v.pages.map(p => p.replace(/(\d)-(\d)/, '$1–$2')).join(', ');
    const dash = pages.indexOf('–');
    const images = !pages ? '' : dash >= 0 ? D.images(pages.slice(0, dash), pages.slice(dash + 1)) : D.image(pages);
    const method = v.first.method ? D.method[v.first.method] ?? '' : '';
    const years = v.years.map(y => y.replace(/(\d)-(\d)/g, '$1–$2')).join(', ');
    return [v.first.book, v.first.archive, images, years, method].filter(Boolean).join(' · ');
}

/** A change of a source or story said without its lead ("New source: "): the heading says it (§2). */
function changeWithoutPrefix(text: string): string {
    const m = /^([^:·\d]{2,32}):\s+(\S.*)$/su.exec(text);
    return m ? m[2] : text;
}

/** A period's days as one (the newest's date): its sessions newest day first, for the direction chips. */
const periodWhole = new WeakMap<readonly DiaryDay[], DiaryDay>();
function periodAsDay(days: readonly DiaryDay[]): DiaryDay {
    let d = periodWhole.get(days);
    if (!d) {
        d = { ...days[0], entries: days.flatMap(x => x.entries), summary: [], about: days.flatMap(x => x.about) };
        periodWhole.set(days, d);
    }
    return d;
}

/** What a view draws: the period's days with work (newest first), its first and last day, since when (since followed). */
interface DiaryDraw {
    days: readonly DiaryDay[];
    from: string;
    to: string;
    since?: string;
    /** More than one day: the day of a find said in its "where", the sources' and stories' day by their time. */
    multi: boolean;
}

function drawOf(v: DiaryShown, days: readonly DiaryDay[]): DiaryDraw {
    return { days, from: v.from, to: v.to, ...(v.period.kind === 'since' && v.period.since ? { since: v.period.since } : {}), multi: v.n > 1 };
}

/** A day named in a "where" or a heading ("Mon 30 Nov", "Yesterday"). */
function dayName(day: string | undefined): string {
    return day ? diaryDayLabel(day, localDay(), getCurrentLanguage(), strings.live.diary) : '';
}

/** Two places the same (by id where the research says it, else by name). */
function samePlace(a: DiaryPlace | undefined, b: DiaryPlace | undefined): boolean {
    return !!a && !!b && a.kind === b.kind && (a.id || b.id ? a.id === b.id : a.name === b.name);
}

/** A period's key in what is kept (shown whole, lists): the day, or its first and last day (`${from}…${to}`, §8). */
function periodKey(days: readonly DiaryDay[]): string {
    return days.length === 1 ? days[0].day : `${days[days.length - 1].day}…${days[0].day}`;
}

/** The days' own counts summed (Sessions with All: as the research says them). */
function daysCounts(days: readonly DiaryDay[]): Pick<DiaryCounts, 'sessions' | 'tasksDone' | 'tasksParked' | 'persons' | 'facts' | 'costUsd' | 'costPartial' | 'readersUsd'> {
    if (days.length === 1) {
        const d = days[0];
        return { ...d, costPartial: !!d.costPartial };
    }
    const sum = (k: 'sessions' | 'tasksDone' | 'tasksParked' | 'persons' | 'facts'): number => days.reduce((n, d) => n + d[k], 0);
    const costs = days.filter(d => d.costUsd !== undefined);
    const readers = days.filter(d => d.readersUsd !== undefined);
    return {
        sessions: sum('sessions'), tasksDone: sum('tasksDone'), tasksParked: sum('tasksParked'), persons: sum('persons'), facts: sum('facts'),
        ...(costs.length > 0 ? { costUsd: costs.reduce((n, d) => n + (d.costUsd ?? 0), 0) } : {}),
        costPartial: costs.length > 0 && days.some(d => d.costPartial || d.costUsd === undefined),
        ...(readers.length > 0 ? { readersUsd: readers.reduce((n, d) => n + (d.readersUsd ?? 0), 0) } : {}),
    };
}

/**
 * The research's changes of a period (by this device's dates; since followed: from its time), and the same for
 * the diary (by research ids), once per list: the session's own, or the period read of the research when the
 * list does not reach it (spec 142 D4).
 */
const periodChangeLists = new WeakMap<readonly LiveChangeItem[], Map<string, { items: LiveChangeItem[]; ins: DiaryChangeIn[] }>>();
function periodChanges(s: LiveSession, d: Pick<DiaryDraw, 'from' | 'to' | 'since'>): { items: LiveChangeItem[]; ins: DiaryChangeIn[] } {
    const list = periodChangeItems(s, d.from, d.to) ?? s.changes;
    let byKey = periodChangeLists.get(list);
    if (!byKey) {
        byKey = new Map();
        periodChangeLists.set(list, byKey);
    }
    const key = `${d.from}…${d.to}…${d.since ?? ''}`;
    let got = byKey.get(key);
    if (!got) {
        const inDays = changesInDays(list, d.from, d.to);
        const items = d.since ? changesSince(inDays, d.since) : inDays;
        got = { items, ins: diaryChangesIn(items, DataManager.getData().persons) };
        byKey.set(key, got);
    }
    return got;
}

/** A list's element id (for "N more ▸" aria-controls). */
function listDomId(key: string): string {
    return `dv-list-${key.replace(/[^A-Za-z0-9_-]/g, '-')}`;
}

/** The counts of a day (or of the sessions a filter keeps): "3 sessions · 1 task done · 2 new people" (the zero ones left out). */
export function diaryCountsText(d: Pick<DiaryCounts, 'sessions' | 'tasksDone' | 'tasksParked' | 'persons' | 'facts'>): string {
    const D = strings.live.diary;
    return [
        D.sessions(d.sessions),
        d.tasksDone ? D.tasksDone(d.tasksDone) : '',
        d.tasksParked ? D.tasksParked(d.tasksParked) : '',
        d.persons ? D.persons(d.persons) : '',
        d.facts ? D.facts(d.facts) : '',
    ].filter(Boolean).join(' · ');
}

/** The heading's summary: the day (or period) shown · sessions · new people ("Today · no work" on a day without it). */
export function diaryHeadSummary(label: string, v: Pick<DiaryShown, 'data'> & Partial<Pick<DiaryShown, 'days' | 'period'>>): string {
    const D = strings.live.diary;
    if (v.period && v.period.kind !== 'day') {
        if (!v.days) return label;
        if (v.days.length === 0) return `${label} · ${D.noWork}`;
        const c = daysCounts(v.days);
        return [label, D.sessions(c.sessions), c.persons ? D.persons(c.persons) : ''].filter(Boolean).join(' · ');
    }
    if (v.data === null) return `${label} · ${D.noWork}`;
    if (!v.data) return label;
    return [label, D.sessions(v.data.sessions), v.data.persons ? D.persons(v.data.persons) : ''].filter(Boolean).join(' · ');
}

/** The direction picked as the day has it: 'none' only on a day with sessions without a direction. */
function pickedLine(day: DiaryDay, groups = lineGroups(day)): LineFilter {
    return lineFilter !== 'all' && (groups.some(g => (g.key || 'none') === lineFilter) || lineFilter !== 'none') ? lineFilter : 'all';
}

/** A view's name in the switch. */
function diaryViewLabel(view: DiaryView): string {
    const D = strings.live.diary;
    return view === 'found' ? D.viewFound : view === 'persons' ? D.viewPersons : view === 'sessions' ? D.viewSessions : D.viewChanges;
}

/**
 * The tree's people the view shows at the filters: new people and owners of details; By person also the people
 * its rows are about (searched in vain, waiting, sources, stories) and a family's partners.
 */
function diaryShownPersonIds(days: readonly DiaryDay[], view: DiaryView, f: DiaryFilters, changes: readonly DiaryChangeIn[]): PersonId[] {
    let refs: string[];
    if (view === 'persons') {
        refs = diaryByPerson(days, f, changes, searchHit).persons
            .flatMap(r => (r.family ? (r.partners ?? []).map(w => w.id) : r.who ? [r.who.id] : []));
    } else {
        const x = diaryFoundOf(days, f, changes, searchHit);
        refs = [...x.persons.map(p => p.who.id), ...x.known.filter(k => !k.family).map(k => k.owner)];
    }
    return refs.map(r => diaryPerson(r)?.id).filter((id): id is PersonId => !!id);
}

/** The filters of a period's views (§20): the direction picked as its days have it, the kinds, the place, the person. */
function filtersOf(days: readonly DiaryDay[]): DiaryFilters {
    const line = days.length === 0 ? lineFilter : pickedLine(days.length === 1 ? days[0] : periodAsDay(days));
    // Houses only where the research says them (a kind Houses kept from before stays out without it).
    return {
        line, kinds: kindsOn.filter(k => housesShown || k !== 'houses'), ...(placeOn ? { place: placeOn } : {}),
        ...(personOn ? { person: personOn } : {}), ...(housesShown ? { houses: true } : {}),
    };
}

/** One character folded as the search folds its words (`foldSearch2`), a space kept a space. */
function diaryFold(ch: string): string {
    return /\s/.test(ch) ? ' ' : foldSearch2(ch);
}

/** The search's text this drawing: what its rows must hold and the words to mark (a long word also short of its last letter). */
function noteDiarySearch(text: string): void {
    const toks = tokenize(text);
    searchHit = toks.length > 0 ? diaryHit(text) : undefined;
    searchWords = toks.flatMap(t => (t.t.length >= 5 ? [t.t, t.t.slice(0, -1)] : [t.t]));
}

/**
 * The rows a view shows at the filters (`hit`: with the search), for "Found n of m": What happened its people,
 * details' owners, sources, stories, searches in vain, waiting tasks and next steps; By person its people and what
 * is about nobody; Sessions its sessions; Changes its changes.
 */
function viewRows(view: DiaryView, days: readonly DiaryDay[], f: DiaryFilters, ins: readonly DiaryChangeIn[], hit: ReturnType<typeof diaryHit> | undefined): number {
    if (view === 'changes') return diaryChangesOf(ins, f, hit).length;
    if (view === 'sessions') return diarySessionsOf(days, f, hit).reduce((n, g) => n + g.entries.length, 0);
    if (view === 'persons') {
        const bp = diaryByPerson(days, f, ins, hit);
        return bp.persons.length + bp.houses.length + personItems(bp.none).length;
    }
    const x = diaryFoundOf(days, f, ins, hit);
    return x.persons.length + x.known.length + x.houses.length + x.sources.length + x.stories.length + x.vain.length + x.waiting.length + x.next.length;
}

/** Where the search's matches are marked: the rows, the sessions' heads, summaries and next steps (never the controls). */
const MARK_IN = 'li, .research-overview__group-title, .dv-sess-summary, .dv-next';
const MARK_NOT = 'mark, .dv-not-in-tree, .research-overview__group-more, .research-overview__search-empty';

/** The search's words marked in what `root` shows (`mark.tv-hit`, as the Table marks them). */
function markDiaryHits(root: HTMLElement): void {
    if (searchWords.length === 0) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const p = n.parentElement;
        if (!p || !n.nodeValue?.trim() || p.closest(MARK_NOT) || !p.closest(MARK_IN)) continue;
        texts.push(n as Text);
    }
    for (const t of texts) {
        const html = highlightHtml(t.nodeValue ?? '', searchWords, diaryFold);
        if (!html.includes('<mark')) continue;
        const tpl = document.createElement('template');
        tpl.innerHTML = html;
        t.replaceWith(tpl.content);
    }
}

/** How the whole research is searched (§21): its diary (`diary.search`), else its people's names (`people.search`); null: neither. */
function wholeWayOf(s: LiveSession): WholeWay | null {
    if (s.features?.includes(DIARY_SEARCH_FEATURE)) return 'diary';
    return s.features?.includes(PEOPLE_SEARCH_FEATURE) ? 'people' : null;
}

/** The filters on, named for "Nothing for the filters: …" (the direction, the kinds, the place, the person). */
function filtersNamed(f: DiaryFilters): string {
    const D = strings.live.diary;
    return [
        f.line === 'all' ? '' : f.line === 'none' ? strings.live.knowsGroupNoLine : lineFilterName || f.line,
        ...f.kinds.map(k => D.kind[k]),
        f.place?.name ?? '',
        f.person ? personOnName || f.person : '',
    ].filter(Boolean).join(' · ');
}

/** No filter any more (the direction too; the search stays). */
function clearDiaryFilters(): void {
    kindsOn = [];
    placeOn = undefined;
    personOn = undefined;
    personOnName = '';
    lineFilter = 'all';
    lineFilterName = '';
    setDiaryLine(null);
}

/** The view shown as a default would keep it (§22): the view, the kind of period, the filters (the search not). */
function shownAsDefault(today: string): DiaryDefaultView {
    return {
        view: diaryViewShown(), period: diaryDefaultPeriodOf(diaryPeriod(), today), kinds: [...kindsOn],
        ...(lineFilter !== 'all' ? { line: lineFilter } : {}), ...(personOn ? { person: personOn } : {}), ...(placeOn ? { place: { ...placeOn } } : {}),
    };
}

/** The checks of a tree's default filters: a direction the research has, a person the tree has. */
function defaultCheck(s: LiveSession): { line: (id: string) => boolean; person: (refn: string) => boolean } {
    return { line: id => s.researches.some(r => r.id === id), person: refn => !!diaryPerson(refn) };
}

/** A default view named: "{view} · {period}{ · filters}". */
function defaultLabel(d: DiaryDefaultView, s: LiveSession): string {
    const D = strings.live.diary;
    const period = typeof d.period === 'object' ? D.periodLastDays(d.period.days) : d.period === 'since' ? D.periodItem.since : D.periodKind[d.period];
    const line = !d.line ? '' : d.line === 'none' ? strings.live.knowsGroupNoLine
        : s.researches.find(r => r.id === d.line)?.name || (d.line === lineFilter && lineFilterName) || d.line;
    const p = d.person ? diaryPerson(d.person) : null;
    const person = !d.person ? '' : p ? shownName(p) : d.person === personOn && personOnName ? personOnName : d.person;
    return [diaryViewLabel(d.view), period, line, ...d.kinds.map(k => D.kind[k]), d.place?.name ?? '', person].filter(Boolean).join(' · ');
}

/** Whether a session opens by itself: the running ones; on a day of 1–3 sessions also the first finished one that found something. */
function openByDefault(day: DiaryDay, e: DiaryEntry): boolean {
    if (e.state === 'open') return true;
    if (day.entries.length > 3) return false;
    return day.entries.find(x => x.state !== 'open' && x.result === 'found') === e;
}

export const researchDiaryMethods = uiModule({
    /**
     * The overview's section Diary (spec 142 §17, §18; Progress and the diary before it). Where the research
     * offers the diary (`diaryOffered`): the views, the day row and the view shown; else Changes alone, as
     * Progress was (no views). `source` 'live': following (today is read again after a change).
     */
    appendOverviewDiarySection(body: HTMLElement, s: LiveSession, fold: LiveFold, mode: Mode, source: OverviewSourceKind): void {
        const D = strings.live.diary;
        if (source === 'tree' || !diaryOffered(s, this.activeResearchAgentless())) {
            setSectionMenuExtras(null);
            const d = this.changesViewData(s);
            const host = liveSection(body, { ...fold, title: D.title, summary: this.timelineSummary(d) });
            host.classList.add('research-overview__timeline');
            this.appendChangesView(host, s, mode, d, !fold.collapsed);
            return;
        }
        const lang = getCurrentLanguage();
        // The own window hears its reads itself (its states drawn over the overview).
        if (mode !== 'window') {
            onDiaryChange(() => {
                const back = keepDiaryFocus();
                this.renderResearchOverview();
                back();
            });
        }
        // A Diary opened anew (or of another tree) starts with its default view (§22): the view, the period and the
        // filters put before the period is read; the own window keeps the view the main window handed over.
        if (defaultHeld) {
            defaultHeld = false;
            defaultFor = s.treeId;
        } else if (defaultFor !== s.treeId) {
            defaultFor = s.treeId;
            this.applyDiaryDefault(s);
        }
        setSectionMenuExtras((key, surface) => (key === 'changes' && surface === 'overview' ? this.diaryDefaultMenu(s, 'section') : null));
        const v = diaryShown(s.bridge.base, lang, { range: !!s.features?.includes(DIARY_RANGE_FEATURE) });
        // The direction picked is gone from the research (or the days were read anew): all directions again.
        if (lineFilter !== 'all' && lineFilter !== 'none' && v.line !== lineFilter) {
            lineFilter = 'all';
            lineFilterName = '';
        }
        // Today read again after each change the app hears of, following or not (T11: the overview opened before the work).
        noteDiaryLive(diaryLiveSig(s, source));
        housesShown = !!s.features?.includes(DIARY_HOUSES_FEATURE);
        const today = v.today || localDay();
        drawnToday = today;
        const label = v.period.kind === 'day'
            ? (v.day ? diaryDayLabel(v.day, today, lang, D) : D.today)
            : diaryPeriodLabel(v.period, today, lang, { today: D.today, yesterday: D.yesterday, since: D.periodSince });
        const view = diaryViewShown();
        // Changes of the period shown: today alone is the last 24 hours, as Progress had them.
        const todayOnly = v.period.kind === 'day' && v.isToday;
        const changes = this.changesViewData(s, view === 'changes' && !todayOnly && !v.tooLong ? v.from : null, v.to);
        const summary = changes.device && changes.unseen > 0 ? strings.live.newChanges(changes.unseen) : diaryHeadSummary(label, v);
        // The search of the period (§21): its text stays while the overview is open, folded or not.
        const typed = overviewSearches.text('diary');
        noteDiarySearch(typed);
        searchAt = { period: diaryRangeLabel(v.from, v.to, lang, today), s };
        onWholeSearchChange(() => {
            const back = keepDiaryFocus();
            this.renderResearchOverview();
            back();
        });
        const host = liveSection(body, {
            ...fold, title: D.title, summary, ...(fold.collapsed && typed.trim() ? { summaryEl: searchSummaryEl(typed) } : {}),
        });
        host.classList.add('dv', 'research-overview__timeline');
        const narrow = diaryNarrow(mode);
        if (mode === 'window') {
            narrowDrawn = narrow;
            if (!narrowResize) {
                narrowResize = true;
                window.addEventListener('resize', () => {
                    if (narrowDrawn !== null && diaryNarrow('window') !== narrowDrawn) this.renderResearchOverview();
                });
            }
        }
        if (narrow) host.classList.add('dv-narrow');
        else host.appendChild(this.diaryViewSwitch(view, mode));
        // Its field under the period row whenever the section shows something; on a phone behind the magnifier.
        const hasContent = typed !== '' || view === 'changes' || (v.days ?? v.oldDays ?? []).length > 0;
        const search = !fold.collapsed && hasContent ? this.diarySearchField() : null;
        if (search && narrow && phoneSearchOpen) host.appendChild(this.diarySearchRow(search));
        else {
            const row = host.appendChild(this.diaryPeriodRow(v, label, s, today));
            if (search && narrow) row.appendChild(this.diaryGlass(typed));
            else if (search) {
                search.mount(host);
                bindSheetSearch(search);
            }
        }
        // Narrow (§23): the views, the directions and the kinds in one row scrolled sideways under the period row.
        if (narrow) this.appendDiaryScroll(host, view, mode);
        if (v.lineGone) host.appendChild(el('p', 'dv-note', D.lineGone));
        if (v.tooLong) {
            this.appendDiaryTooLong(host, v, label, mode, today);
            return;
        }
        if (view === 'changes') {
            this.appendDiaryChanges(host, s, v, changes, mode, !fold.collapsed, today);
            return;
        }
        const shownDays = v.days ?? v.oldDays;
        noteOverviewSectionRows('changes', (shownDays ?? []).reduce((n, d) => n + d.entries.length + d.summary.length, 0) + 2);
        // "Loading the diary…" only after a moment; meanwhile nothing new (no flash).
        if (v.loading) {
            if (!loadingSince) loadingSince = Date.now();
        } else loadingSince = 0;
        const loadingShown = v.loading && Date.now() - loadingSince >= LOADING_SHOWN_MS;
        if (v.loading && !loadingShown && !loadingTimer) {
            loadingTimer = setTimeout(() => {
                loadingTimer = null;
                if (loadingSince) this.renderResearchOverview();
            }, LOADING_SHOWN_MS - (Date.now() - loadingSince) + 10);
        }
        if (v.loading) {
            if (loadingShown) {
                const p = host.appendChild(el('p', 'live-empty', D.loading));
                p.setAttribute('role', 'status');
            }
            // What was shown stays, dimmed, until the answer comes: the section keeps its height.
            if (shownDays && shownDays.length > 0) {
                const old = host.appendChild(el('div', 'dv-loading-old'));
                old.setAttribute('aria-hidden', 'true');
                old.inert = true;
                this.appendDiaryView(old, view, drawOf(v, shownDays), mode, false, s);
            }
            return;
        }
        if (v.error) {
            const st = host.appendChild(el('div', 'dv-state'));
            st.appendChild(el('p', 'live-empty', v.error === 'busy' ? D.busy : D.failed));
            const retry = st.appendChild(el('button', 'link-button', D.retry));
            retry.type = 'button';
            retry.dataset.diaryFocus = 'retry';
            retry.onclick = () => retryDiary();
            return;
        }
        if (!v.days) return;
        if (v.days.length === 0) {
            const st = host.appendChild(el('div', 'dv-state'));
            if (!v.last) {
                st.appendChild(el('p', 'live-empty', v.period.kind === 'day' ? D.noDays : D.periodEmpty(label)));
                return;
            }
            st.appendChild(el('p', 'live-empty', v.period.kind === 'day' ? D.emptyDay : D.periodEmpty(label)));
            const last = v.last;
            const go = st.appendChild(el('button', 'link-button dv-last', D.lastDay(diaryDayLabel(last, today, lang, D))));
            go.type = 'button';
            go.dataset.diaryFocus = 'last';
            go.onclick = () => diaryGo(last);
            return;
        }
        this.appendDiaryView(host, view, drawOf(v, v.days), mode, true, s);
    },

    /**
     * More than 92 days (spec 142 §19): nothing is read; the sentence, "Show {the last 92 days}" and Older in the
     * research (its terminal).
     */
    appendDiaryTooLong(host: HTMLElement, v: DiaryShown, label: string, mode: Mode, today: string): void {
        const D = strings.live.diary;
        const st = host.appendChild(el('div', 'dv-state'));
        st.appendChild(el('p', 'live-empty', D.periodTooLong(label, v.tooLong)));
        const last = periodLast(v.period, today);
        const pd = periodDays(last, today);
        const go = st.appendChild(el('button', 'link-button dv-period-last', D.periodLast(diaryRangeLabel(pd.from, pd.to, getCurrentLanguage(), today))));
        go.type = 'button';
        go.dataset.diaryFocus = 'period-last';
        go.onclick = () => setDiaryPeriod(last);
        this.appendOverviewOlder(st, 1, mode);
    },

    /**
     * The view Changes in the Diary (spec 142 §18–§20): the period's changes the filters keep, by day over more
     * days; the filters over them; where the changes held stop short of the period, since when they are.
     */
    appendDiaryChanges(host: HTMLElement, s: LiveSession, v: DiaryShown, d: ReturnType<typeof this.changesViewData>, mode: Mode, seenNow: boolean, today: string): void {
        const D = strings.live.diary;
        const since = v.period.kind === 'since' ? v.period.since : undefined;
        const items = since ? changesSince(d.changes, since) : d.changes;
        const ins = diaryChangesIn(items, DataManager.getData().persons);
        const days = v.days ?? v.oldDays ?? [];
        const f = filtersOf(days);
        const kept = diaryChangesOf(ins, f, searchHit);
        const at = new Map(ins.map((c, i) => [c, i]));
        const keptItems = kept.map(c => items[at.get(c) ?? -1]).filter((c): c is LiveChangeItem => !!c);
        this.appendDiaryControls(host, 'changes', days, f, ins, mode, keptItems.flatMap(c => c.personIds));
        const cut = v.period.kind === 'day' && v.isToday ? null : changesHeldSince(s, v.from);
        if (cut) host.appendChild(el('p', 'dv-since', D.changesSince(diaryTimeLabel(cut, getCurrentLanguage(), today))));
        if (this.appendDiarySearchState(host, 'changes', days, f, ins, mode)) return;
        if (diaryFiltersOn(f) && kept.length === 0) {
            this.appendDiaryFiltersNone(host, f);
            return;
        }
        // A search opens every group: what it found is to be seen.
        this.appendChangesView(host, s, mode, { ...d, changes: keptItems }, seenNow, { byDay: v.n > 1, opened: diaryFiltersOn(f) || !!searchHit });
        markDiaryHits(host);
    },

    /**
     * The filters over a view (spec 142 §20): the directions (§10), then the kinds, the archive or place, the
     * person picked, "Clear filters" and "Show changed in the tree" for what the view shows. The numbers are
     * counted at the other filters (`diaryFilterCounts`).
     */
    appendDiaryControls(host: HTMLElement, view: DiaryView, days: readonly DiaryDay[], f: DiaryFilters, ins: readonly DiaryChangeIn[], mode: Mode,
        shownIds: readonly PersonId[]): void {
        const D = strings.live.diary;
        const counts = diaryFilterCounts(days, f, ins, view, searchHit);
        // Narrow (§23): the directions and the kinds go into the row scrolled sideways, each after a divider.
        const scroll = host.querySelector<HTMLElement>(':scope > .dv-scroll');
        if (scroll) {
            const sep = scroll.appendChild(scrollSep());
            this.appendDiaryLineChips(scroll, view, days, f, ins, counts, mode);
            if (!sep.nextSibling) sep.remove();
        } else this.appendDiaryLineChips(host, view, days, f, ins, counts, mode);
        const redraw = (focus: string): void => {
            this.renderResearchOverview();
            document.querySelector<HTMLElement>(`#research-overview [data-diary-focus="${focus}"]`)?.focus({ preventScroll: true });
            this.relightChangedPeople(mode);
        };
        const bar = host.appendChild(el('div', 'research-overview__timeline-bar dv-kinds-bar'));
        if (scroll) scroll.appendChild(scrollSep());
        const kinds = (scroll ?? bar).appendChild(el('div', 'research-overview__filters dv-kinds'));
        kinds.setAttribute('role', 'group');
        kinds.setAttribute('aria-label', D.kindAria);
        for (const k of DIARY_KINDS) {
            if (k === 'houses' && !f.houses) continue;
            const n = counts.kinds[k];
            const chip = kinds.appendChild(el('button', 'research-overview__filter sel-opt', `${D.kind[k]} ${n}`));
            chip.type = 'button';
            chip.dataset.selForm = 'chip';
            chip.dataset.kind = k;
            chip.dataset.diaryFocus = `kind:${k}`;
            chip.setAttribute('aria-pressed', String(kindsOn.includes(k)));
            if (n === 0) chip.classList.add('research-overview__filter--empty');
            chip.onclick = () => {
                kindsOn = kindsOn.includes(k) ? kindsOn.filter(x => x !== k) : DIARY_KINDS.filter(x => x === k || kindsOn.includes(x));
                redraw(`kind:${k}`);
            };
        }
        if (counts.places.length > 0 || placeOn) {
            const place = kinds.appendChild(el('button', 'research-overview__filter sel-opt dv-place', `${placeOn?.name ?? D.placeFilter} ▾`));
            place.type = 'button';
            place.dataset.selForm = 'chip';
            place.dataset.diaryFocus = 'place';
            place.setAttribute('aria-haspopup', 'menu');
            place.setAttribute('aria-expanded', String(diaryMenuOpen() === 'place'));
            place.setAttribute('aria-pressed', String(!!placeOn));
            place.onclick = () => this.openDiaryPlaceMenu(place, counts, redraw);
        }
        if (personOn) {
            const name = personOnName || personOn;
            const chip = kinds.appendChild(el('button', 'research-overview__filter sel-opt dv-filter-x', `${name} `));
            chip.appendChild(el('span', 'dv-x', '×')).setAttribute('aria-hidden', 'true');
            chip.type = 'button';
            chip.dataset.selForm = 'chip';
            chip.dataset.diaryFocus = 'person';
            chip.setAttribute('aria-pressed', 'true');
            chip.setAttribute('aria-label', D.personClear(name));
            chip.onclick = () => {
                personOn = undefined;
                personOnName = '';
                redraw(counts.places.length > 0 ? 'place' : 'kind:persons');
            };
        }
        if (diaryFiltersOn(f)) {
            const clear = bar.appendChild(el('button', 'link-button dv-clear', D.clearFilters));
            clear.type = 'button';
            clear.dataset.diaryFocus = 'clear';
            clear.onclick = () => {
                clearDiaryFilters();
                redraw('kind:persons');
            };
        }
        // The lights' title: the view and the filters on (DEV §18).
        const title = [strings.live.changedTitle, diaryViewLabel(view), ...kindsOn.map(k => D.kind[k]), placeOn?.name ?? '',
            personOn ? personOnName || personOn : ''].filter(Boolean).join(' · ');
        const lit = this.changedInTreeButton(shownIds, title, mode);
        if (lit) bar.appendChild(lit);
        if (!bar.firstChild) bar.remove();
    },

    /** The menu Archive or place (§20): All, then Archives, Books and Places, each with its number; one choice. */
    openDiaryPlaceMenu(anchor: HTMLElement, counts: DiaryFilterCounts, redraw: (focus: string) => void): void {
        const D = strings.live.diary;
        const entries: DiaryMenuEntry[] = [{
            label: D.all, checked: !placeOn, pick: () => {
                placeOn = undefined;
                redraw('place');
            },
        }];
        const subs: [DiaryPlace['kind'], string][] = [['archive', D.placeArchives], ['book', D.placeBooks], ['place', D.placePlaces]];
        let n = 0;
        for (const [kind, title] of subs) {
            const of = counts.places.filter(p => p.place.kind === kind).slice(0, DIARY_PLACES_SHOWN);
            if (of.length === 0) continue;
            entries.push({ sub: title });
            for (const { place, n: count } of of) {
                n++;
                entries.push({
                    label: place.name, note: String(count), value: `${kind}:${place.id ?? place.name}`, checked: samePlace(place, placeOn),
                    pick: () => {
                        placeOn = place;
                        redraw('place');
                    },
                });
            }
        }
        openDiaryMenu({
            anchor, title: D.placeFilter, name: 'place', focusKey: 'place', entries,
            ...(n > DIARY_PLACES_SEARCH ? { search: D.placeSearch } : {}),
        });
    },

    /** A name's menu (§13, §20): Show in the tree (as a click), Only this person (the person filter, the focus on its chip). */
    openDiaryNameMenu(anchor: HTMLElement, at: { x: number; y: number } | null, refn: string, name: string, id: PersonId, mode: Mode): void {
        const D = strings.live.diary;
        openDiaryMenu({
            anchor, at, title: name, name: 'person', entries: [
                { label: D.personShow, radio: false, pick: () => this.overviewShowPerson(id, mode) },
                {
                    label: D.personOnly, radio: false, pick: () => {
                        personOn = refn;
                        personOnName = name;
                        this.renderResearchOverview();
                        document.querySelector<HTMLElement>('#research-overview [data-diary-focus="person"]')?.focus({ preventScroll: true });
                        this.relightChangedPeople(mode);
                    },
                },
            ],
        });
    },

    /** "Nothing for the filters: …." and Clear filters (§20): a filter that keeps nothing of the period. */
    appendDiaryFiltersNone(host: HTMLElement, f: DiaryFilters): void {
        const D = strings.live.diary;
        const st = host.appendChild(el('div', 'dv-state dv-filters-none'));
        st.appendChild(el('p', 'live-empty', D.filtersNone(filtersNamed(f))));
        const clear = st.appendChild(el('button', 'link-button dv-clear', D.clearFilters));
        clear.type = 'button';
        clear.onclick = () => {
            clearDiaryFilters();
            this.renderResearchOverview();
            document.querySelector<HTMLElement>('#research-overview [data-diary-focus="kind:persons"]')?.focus({ preventScroll: true });
        };
    },

    /**
     * The Diary's search field (spec 142 §21, the sections' `SectionSearch`): searched here, in what the period
     * read, at each change; reads nothing. Emptied, the whole research's search ends too.
     */
    diarySearchField(): SectionSearch {
        const D = strings.live.diary;
        const search: SectionSearch = overviewSearches.ensure({
            section: 'diary', mode: 'local', placeholder: D.searchPlaceholder, ariaLabel: D.searchAria, maxLength: 200,
            onInput: (text) => {
                if (!text.trim()) resetWholeSearch();
                this.renderResearchOverview();
            },
            onCleared: () => {
                resetWholeSearch();
                this.renderResearchOverview();
            },
            onArrowDown: () => focusFirstSectionRow(search),
        });
        search.box.classList.add('dv-search');
        return search;
    },

    /** A phone's magnifier in the period row (§21): opens the field in its place; a dot while a text searches. */
    diaryGlass(typed: string): HTMLElement {
        const D = strings.live.diary;
        const b = el('button', 'dv-glass');
        b.type = 'button';
        b.dataset.diaryFocus = 'glass';
        b.setAttribute('aria-label', D.searchPlaceholder);
        b.title = D.searchPlaceholder;
        b.insertAdjacentHTML('afterbegin', '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
            + 'stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-4-4"></path></svg>');
        if (typed.trim()) b.classList.add('has-new');
        b.onclick = () => {
            phoneSearchOpen = true;
            this.renderResearchOverview();
            overviewSearches.get('diary')?.input.focus({ preventScroll: true });
        };
        return b;
    },

    /** A phone's field in place of the period row, with Close (the text stays searching; the period row comes back). */
    diarySearchRow(search: SectionSearch): HTMLElement {
        const D = strings.live.diary;
        const row = el('div', 'dv-day is-search');
        search.mount(row);
        bindSheetSearch(search);
        const close = row.appendChild(el('button', 'link-button dv-search-close', D.searchClose));
        close.type = 'button';
        close.dataset.diaryFocus = 'search-close';
        close.onclick = () => {
            phoneSearchOpen = false;
            this.renderResearchOverview();
            document.querySelector<HTMLElement>('#research-overview [data-diary-focus="glass"]')?.focus({ preventScroll: true });
        };
        return row;
    },

    /**
     * Under the filters (§21): "Found n of m" (the view's rows, told a screen reader after a pause), or the frame of
     * nothing for the text in the period with Clear search, the whole research's search and what it found. True:
     * the frame was drawn, the view has nothing more to draw. A filter that keeps nothing even without the search
     * says so itself (`appendDiaryFiltersNone`).
     */
    appendDiarySearchState(host: HTMLElement, view: DiaryView, days: readonly DiaryDay[], f: DiaryFilters, ins: readonly DiaryChangeIn[], mode: Mode): boolean {
        const search = overviewSearches.get('diary');
        if (!search) return false;
        search.mountStatus(host);
        if (!searchHit) {
            search.silence();
            return false;
        }
        const n = viewRows(view, days, f, ins, searchHit);
        const m = viewRows(view, days, f, ins, undefined);
        if (n > 0) {
            search.announce(strings.live.sectionSearchFound(n, m));
            return false;
        }
        if (diaryFiltersOn(f) && m === 0) {
            search.silence();
            return false;
        }
        this.appendDiarySearchNone(host, search, mode);
        return true;
    },

    /**
     * Nothing for the text in the period (§21, §11): the frame "Nothing for “…” in {period}." with the whole
     * research's search (its diary with `diary.search`, else its people's names) and Clear search; under it what
     * the whole search found. Through the bridge, no terminal: no mark.
     */
    appendDiarySearchNone(host: HTMLElement, search: SectionSearch, mode: Mode): void {
        const D = strings.live.diary;
        const q = search.text.trim();
        const said = D.searchNone(searchAt?.period ?? '', q);
        search.announce(said, false);
        const box = host.appendChild(el('div', 'research-overview__search-empty'));
        box.appendChild(el('span', 'research-overview__search-empty-text', said));
        const s = searchAt?.s;
        const way = s ? wholeWayOf(s) : null;
        const whole = wholeSearchShown();
        const asked = !!s && !!way && whole?.way === way;
        const ask = (now: boolean, again = false): void => {
            if (!s || !way) return;
            askWholeSearch({ base: s.bridge.base, lang: getCurrentLanguage(), way, q, now, again });
        };
        if (s && way && !asked && wholeQueryOk(q, way)) {
            const all = box.appendChild(el('button', 'link-button research-overview__search-all', way === 'diary' ? D.searchWhole : D.searchWholeNames));
            all.type = 'button';
            all.dataset.diaryFocus = 'search-whole';
            all.onclick = () => {
                ask(true);
                this.renderResearchOverview();
                // The button is gone with the search asked: the text goes on being typed (a new text asked after a pause).
                overviewSearches.get('diary')?.input.focus({ preventScroll: true });
            };
        }
        const cancel = box.appendChild(el('button', 'link-button research-overview__search-cancel', strings.live.queueSearchCancel));
        cancel.type = 'button';
        cancel.onclick = () => search.clear();
        if (!asked || !whole) return;
        // Asked once: a new text is asked again after a pause of typing, never at each key.
        if (whole.q !== q) ask(false);
        this.appendWholeSearch(host, wholeSearchShown() ?? whole, q, mode, () => {
            ask(true, true);
            this.renderResearchOverview();
        });
    },

    /**
     * What the whole research's search found (§21): with D3 its matches, newest first, each opening its day with the
     * same search; else the names (at most 8) with the note what is not searched. Loading, a failure with Try again,
     * nothing found, a text the bridge refuses (400 diary.q).
     */
    appendWholeSearch(host: HTMLElement, w: WholeSearchShown, q: string, mode: Mode, again: () => void): void {
        const D = strings.live.diary;
        const box = host.appendChild(el('div', 'dv-found dv-whole'));
        if (w.loading) {
            box.appendChild(el('p', 'live-empty', D.searchWholeLoading)).setAttribute('role', 'status');
            return;
        }
        const r = w.result;
        if (!r) return;
        if (!r.ok) {
            if (r.code === 'aborted') return;
            if (r.code === 'q') {
                if (w.way === 'diary') box.appendChild(el('p', 'dv-note', D.searchWholeBad));
                return;
            }
            box.appendChild(el('p', 'live-empty', r.code === 'busy' ? D.busy : D.failed));
            const retry = box.appendChild(el('button', 'link-button', D.retry));
            retry.type = 'button';
            retry.dataset.diaryFocus = 'search-retry';
            retry.onclick = again;
            return;
        }
        const head = (text: string, n: number): void => {
            box.appendChild(el('h4', 'dv-head', text)).appendChild(el('span', 'dv-head-n', ` · ${n}`));
        };
        if (r.way === 'people') {
            if (r.people.length === 0) box.appendChild(el('p', 'live-empty', D.searchWholeNone(q)));
            else {
                head(D.searchWholeHead, r.people.length);
                const ul = box.appendChild(el('ul', 'research-overview__rows'));
                for (const p of r.people) {
                    const who = ul.appendChild(el('li', 'research-overview__row dv-find'))
                        .appendChild(el('span', 'research-overview__row-text'))
                        .appendChild(el('span', 'dv-who'));
                    who.appendChild(this.diaryWho({ id: p.id, name: p.name }, mode, true));
                    if (p.span) who.append(' ', el('span', 'dv-status', p.span));
                }
            }
            box.appendChild(el('p', 'dv-note', D.searchWholeNote));
            markDiaryHits(box);
            return;
        }
        const matches = r.found.matches;
        if (matches.length === 0) {
            box.appendChild(el('p', 'live-empty', D.searchWholeNone(q)));
            return;
        }
        head(D.searchWholeFound, matches.length);
        const ul = box.appendChild(el('ul', 'research-overview__rows dv-matches'));
        const lang = getCurrentLanguage();
        const today = localDay();
        matches.forEach((m, i) => {
            const li = ul.appendChild(el('li', 'research-overview__row dv-find dv-match'));
            li.appendChild(el('span', 'research-overview__row-time', D.matchKind[m.kind]));
            const text = li.appendChild(el('span', 'research-overview__row-text'));
            const day = diaryDayLabel(m.day, today, lang, D);
            // The day of the match opens with the same search (the period Day; the view and the filters stay).
            const open = text.appendChild(el('button', 'link-button dv-match-open', m.text));
            open.type = 'button';
            open.dataset.diaryFocus = `match:${i}`;
            open.title = D.matchOpen(day);
            open.onclick = () => {
                setDiaryPeriod({ kind: 'day', end: m.day });
                overviewSearches.get('diary')?.input.focus({ preventScroll: true });
            };
            li.appendChild(el('span', 'dv-where dv-at', day));
        });
        if (r.found.more) box.appendChild(el('p', 'dv-note', D.searchWholeMore(matches.length)));
        markDiaryHits(box);
    },

    /**
     * The views over the day row (spec 142 §18, §1): a segment of radios with a roving tab stop; ← → Home End
     * switch and move the focus. Switching reads nothing and keeps the day, the direction and what is unfolded.
     */
    /**
     * The row scrolled sideways of the narrow layout (§23), the views first; the directions and the kinds join it
     * (`appendDiaryControls`). Drawn anew it stays where it was scrolled; at first the view and the direction picked
     * are brought in sight.
     */
    appendDiaryScroll(host: HTMLElement, view: DiaryView, mode: Mode): void {
        const scroll = host.appendChild(el('div', 'dv-scroll'));
        scroll.appendChild(this.diaryViewSwitch(view, mode));
        const left = narrowLeft;
        queueMicrotask(() => {
            if (!scroll.isConnected) return;
            if (left !== null) scroll.scrollLeft = left;
            else {
                const at = (q: string): void => scroll.querySelector<HTMLElement>(q)?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
                at('.dv-views [aria-checked="true"]');
                at('.dv-line-filters [aria-checked="true"]:not([data-filter="diary:all"])');
            }
            narrowLeft = scroll.scrollLeft;
            scroll.addEventListener('scroll', () => { narrowLeft = scroll.scrollLeft; }, { passive: true });
        });
    },

    diaryViewSwitch(view: DiaryView, mode: Mode): HTMLElement {
        const D = strings.live.diary;
        const seg = el('div', 'dv-views live-sec-seg sel-seg');
        seg.setAttribute('role', 'radiogroup');
        seg.setAttribute('aria-label', D.viewAria);
        const pick = (to: DiaryView): void => {
            if (to === shownView) return;
            const back = keepDiaryFocus();
            shownView = to;
            this.renderResearchOverview();
            back();
            // The changed people lit in the tree follow the view.
            this.relightChangedPeople(mode);
        };
        DIARY_VIEWS_OFFERED.forEach((to, i) => {
            const b = el('button', 'live-sec-seg__opt sel-opt', diaryViewLabel(to));
            b.type = 'button';
            b.dataset.selForm = 'seg';
            b.dataset.diaryFocus = `view:${to}`;
            b.dataset.view = to;
            b.setAttribute('role', 'radio');
            b.setAttribute('aria-checked', String(to === view));
            b.tabIndex = to === view ? 0 : -1;
            b.onclick = () => pick(to);
            b.onkeydown = (e) => {
                const t = segmentArrowTarget(e.key, i, DIARY_VIEWS_OFFERED.length);
                if (t === null) return;
                e.preventDefault();
                // Focus first: the redraw keeps it on the view picked.
                (seg.children[t] as HTMLElement).focus();
                pick(DIARY_VIEWS_OFFERED[t]);
            };
            seg.appendChild(b);
        });
        return seg;
    },

    /**
     * The view of a period: What happened, By person or Sessions (Changes: `appendDiaryChanges`), under the
     * filters (`live`: drawn and working; the dimmed old content has none).
     */
    appendDiaryView(host: HTMLElement, view: DiaryView, draw: DiaryDraw, mode: Mode, live: boolean, s: LiveSession): void {
        const { items, ins } = periodChanges(s, draw);
        const f = filtersOf(draw.days);
        if (live) this.appendDiaryControls(host, view, draw.days, f, ins, mode, diaryShownPersonIds(draw.days, view, f, ins));
        if (live && this.appendDiarySearchState(host, view, draw.days, f, ins, mode)) return;
        if (view === 'persons') this.appendDiaryByPerson(host, draw, f, ins, mode, live);
        else if (view === 'sessions') this.appendDiarySessions(host, draw.days, mode, live, f, draw.multi);
        else this.appendDiaryFound(host, draw, f, items, ins, mode, live, s);
        markDiaryHits(host);
    },

    /**
     * What happened (spec 142 §2–§8, §11): Found (new people with their details, details added to known people
     * and families), Sources, Stories, Searched in vain, Waiting and Next, then the counts. The headings count
     * the rows drawn (K5.7); an empty part is not drawn, nor its heading; a long list shows 10 and "N more ▸".
     */
    appendDiaryFound(host: HTMLElement, draw: DiaryDraw, filters: DiaryFilters, items: readonly LiveChangeItem[], ins: readonly DiaryChangeIn[],
        mode: Mode, live: boolean, s: LiveSession): void {
        const D = strings.live.diary;
        const days = draw.days;
        const pick = filters.line;
        const groups = lineGroups(days.length === 1 ? days[0] : periodAsDay(days));
        const f = diaryFoundOf(days, filters, ins, searchHit);
        const listKey = (list: string): string => `${periodKey(days)}:${pick}:${list}`;
        if (diaryFiltersOn(filters) && f.persons.length + f.known.length + f.houses.length + f.sources.length + f.stories.length + f.vain.length + f.waiting.length + f.next.length === 0) {
            this.appendDiaryFiltersNone(host, filters);
            return;
        }
        this.appendDiaryNothing(host, f, days, mode, live);
        const multi = draw.multi;
        const lang = getCurrentLanguage();
        const today = localDay();
        const found = el('div', 'dv-found');
        const head = (text: string, n: string): void => {
            found.appendChild(el('h4', 'dv-head', text)).appendChild(el('span', 'dv-head-n', n));
        };
        if (f.persons.length + f.known.length > 0) {
            head(D.found, D.foundHead(f.counts.persons, f.counts.facts));
            if (f.persons.length > 0) {
                found.appendChild(el('h5', 'dv-sub', D.newPersons));
                this.appendDiaryList(found, listKey('new'), f.persons,
                    (p, li) => this.fillFoundRow(li, p.who, p.facts, p.where, listKey(`facts:${p.who.id}`), mode, live, true,
                        multi ? { first: f.firstDay.get(p.who.id) } : undefined));
            }
            if (f.known.length > 0) {
                found.appendChild(el('h5', 'dv-sub', D.knownPersons));
                this.appendDiaryList(found, listKey('known'), f.known,
                    (o, li) => this.fillFoundRow(li, o.family ? { family: o.name, partners: o.partners } : { id: o.owner, name: o.name }, o.facts, o.where,
                        listKey(`facts:${o.owner}`), mode, live, false, multi ? { first: f.firstDay.get(o.owner) } : undefined));
            }
        }
        // Houses (spec 145 T11): a row per house with the items written to it, where they were found as at a person.
        if (f.houses.length > 0) {
            head(D.housesHead, ` · ${f.houses.length}`);
            this.appendDiaryList(found, listKey('houses'), f.houses,
                (h, li) => this.fillHouseRow(li, h.house, houseItems({ facts: h.facts, stories: [], vain: [], waiting: [] }), h.where,
                    listKey(`house:${h.house.id}`), mode, live, multi ? { first: f.firstDay.get(h.house.id) } : undefined));
        }
        // Sources and stories: the day's changes of that kind (until the diary says them, D2), the time on the right.
        const sources = live ? this.liveSourceLinks(s, mode === 'sheet') : undefined;
        const gateway = this.changeSourceGateway(s.researchId);
        const changeRows = (list: 'sources' | 'stories', title: string, rows: DiaryChangeIn[]): void => {
            if (rows.length === 0) return;
            head(title, ` · ${rows.length}`);
            this.appendDiaryList(found, listKey(list), rows, (c, li) => {
                li.classList.add('dv-trow');
                const text = li.appendChild(el('span', 'research-overview__row-text'));
                const item = items[ins.indexOf(c)];
                if (item) {
                    const said = { ...item, text: changeWithoutPrefix(item.text) };
                    const show = (id: PersonId): void => { if (live) this.overviewShowPerson(id, mode); };
                    if (appendChangeText(text, said, show, sources, gateway) && live) this.appendSourceInNewer(text, s, item, true);
                } else text.textContent = changeWithoutPrefix(c.text);
                // Over more days: its day and time ("27 Nov 15:40").
                li.appendChild(el('span', 'dv-where dv-at', multi ? diaryTimeLabel(c.at, lang, today) : hhmm(c.at)));
            });
        };
        changeRows('sources', D.sources, f.sources);
        changeRows('stories', D.stories, f.stories);
        if (f.vain.length > 0) {
            head(D.vainHead, ` · ${f.vain.length}`);
            this.appendDiaryList(found, listKey('vain'), f.vain, (v, li) => this.fillVain(li.appendChild(el('span', 'research-overview__row-text')), v));
        }
        if (f.waiting.length > 0) {
            head(D.waitingHead, ` · ${f.waiting.length}`);
            this.appendDiaryList(found, listKey('wait'), f.waiting,
                (w, li) => this.fillWaiting(li.appendChild(el('span', 'research-overview__row-text')), w, mode, live));
        }
        if (f.next.length > 0) {
            found.appendChild(el('h5', 'dv-sub', D.nextHead));
            const ul = found.appendChild(el('ul', 'dv-nexts'));
            const named = pick === 'all' && groups.length >= 2;
            for (const n of f.next) {
                const li = ul.appendChild(el('li'));
                if (named) li.append(el('b', '', `${n.line?.name ?? strings.live.knowsGroupNoLine}:`), ' ');
                li.append(n.next);
            }
        }
        if (found.childElementCount > 0) host.appendChild(found);
        host.appendChild(this.diaryCountsLine(f.counts, mode, 'dv-counts dv-counts--end'));
    },

    /**
     * Sessions (spec 142 §9, §19): the counts of the sessions shown (with All the days' own), the direction filter
     * and the sessions grouped by direction as before; over more days by day, newest first, each under its
     * heading "Mon 30 Nov · 3 sessions", "Show N more sessions" once for the period. No summary sentences (K5.4).
     * `live`: its controls work (not the dimmed old day).
     */
    appendDiarySessions(host: HTMLElement, days: readonly DiaryDay[], mode: Mode, live: boolean, filters: DiaryFilters = filtersOf(days),
        dayHeads = days.length > 1): void {
        const D = strings.live.diary;
        const L = strings.live;
        if (days.length === 0) return;
        const lang = getCurrentLanguage();
        // A period: its days as one for the directions.
        const whole = days.length === 1 ? days[0] : periodAsDay(days);
        const groups = lineGroups(whole);
        const byDay = diarySessionsOf(days, filters, searchHit);
        const total = byDay.reduce((n, g) => n + g.entries.length, 0);
        if (diaryFiltersOn(filters) && total === 0) {
            this.appendDiaryFiltersNone(host, filters);
            return;
        }
        const c = !diaryFiltersOn(filters) && !searchHit ? daysCounts(days) : diaryFoundOf(days, filters, [], searchHit).counts;
        const counts = host.appendChild(el('p', 'dv-counts', diaryCountsText(c)));
        if (topPrefs()['month.price'] && mode !== 'sheet' && c.costUsd !== undefined) {
            counts.append(' · ');
            const cost = counts.appendChild(el('span', 'dv-cost-day', `${c.costPartial ? '≥ ' : ''}${money(c.costUsd)}`));
            if (c.costPartial) cost.title = D.costPartial;
            if (c.readersUsd) counts.append(` · ${L.scanReaders(money(c.readersUsd))}`);
        }
        const key = periodKey(days);
        const limit = allShown.has(key) ? Infinity : DIARY_SESSIONS_SHOWN;
        const today = localDay();
        let drawn = 0;
        for (const g of byDay) {
            if (drawn >= limit) break;
            const day = days.find(d => d.day === g.day) ?? days[0];
            // A period longer than a day: each day under its heading (even one day with work in it).
            if (dayHeads) {
                host.appendChild(el('h4', 'dv-dayhead', diaryDayLabel(g.day, today, lang, D)))
                    .appendChild(el('span', '', ` · ${D.sessions(g.entries.length)}`));
            }
            const dayGroups = lineGroupsOf(g.entries);
            const heads = filters.line === 'all' && dayGroups.length >= 2;
            for (const lg of dayGroups) {
                if (drawn >= limit) break;
                if (heads) {
                    const h = host.appendChild(el('div', 'dv-line-head'));
                    h.setAttribute('role', 'heading');
                    h.setAttribute('aria-level', days.length > 1 ? '5' : '4');
                    h.append(el('span', 'dv-line-name', lg.name), el('span', 'dv-line-count', ` · ${D.sessions(lg.entries.length)}`));
                }
                for (const e of lg.entries) {
                    if (drawn >= limit) break;
                    this.appendDiarySession(host, day, e, mode, live, groups.length < 2, filters.line);
                    drawn++;
                }
            }
        }
        if (total > drawn) {
            const more = host.appendChild(el('div', 'dv-more'));
            const btn = more.appendChild(el('button', 'link-button', D.showMore(total - drawn)));
            btn.type = 'button';
            if (live) btn.onclick = () => {
                allShown.add(key);
                this.renderResearchOverview();
            };
            more.appendChild(el('span', 'dv-more-shown', L.queueShown(drawn, total)));
        }
    },

    /**
     * By person (spec 142 §18): "People · N", a row per person or family (most details first, then most items,
     * then by name; a family "A & B" once, by its first partner) with its details, sources, stories, searches in
     * vain and waiting tasks; "No person · N" with what is about nobody; the counts at the end. Each item once
     * per person it is about (nothing lost); a long list 10 people and 5 items of a person, then "N more ▸".
     */
    appendDiaryByPerson(host: HTMLElement, draw: DiaryDraw, filters: DiaryFilters, ins: readonly DiaryChangeIn[], mode: Mode, live: boolean): void {
        const D = strings.live.diary;
        const days = draw.days;
        const f = diaryFoundOf(days, filters, ins, searchHit);
        const bp = diaryByPerson(days, filters, ins, searchHit);
        const listKey = (list: string): string => `${periodKey(days)}:${filters.line}:${list}`;
        if (diaryFiltersOn(filters) && bp.persons.length + bp.houses.length === 0 && personItems(bp.none).length === 0) {
            this.appendDiaryFiltersNone(host, filters);
            return;
        }
        this.appendDiaryNothing(host, f, days, mode, live);
        const box = el('div', 'dv-found dv-persons');
        const head = (text: string, n: number): void => {
            box.appendChild(el('h4', 'dv-head', text)).appendChild(el('span', 'dv-head-n', ` · ${n}`));
        };
        if (bp.persons.length > 0) {
            head(D.personsHead, bp.persons.length);
            this.appendDiaryList(box, listKey('persons'), bp.persons,
                (r, li) => this.fillPersonRow(li, r, listKey(`items:${r.who?.id ?? ''}`), mode, live));
        }
        // Houses as a group of their own (spec 145 T11), after the people.
        if (bp.houses.length > 0) {
            head(D.housesHead, bp.houses.length);
            this.appendDiaryList(box, listKey('houses'), bp.houses, (r, li) => {
                const items = houseItems(r);
                this.fillHouseRow(li, r.house, items, houseRowWhere(r.facts, items.length - r.facts.length),
                    listKey(`house:${r.house.id}`), mode, live);
            });
        }
        const none = personItems(bp.none);
        if (none.length > 0) {
            head(D.noPerson, none.length);
            const ul = box.appendChild(el('ul', 'research-overview__rows'));
            const text = ul.appendChild(el('li', 'research-overview__row dv-find dv-no-person'))
                .appendChild(el('span', 'research-overview__row-text'));
            this.appendDiaryList(text, listKey('none'), none, (it, item) => this.fillPersonItem(item, it, false, mode, live), { facts: true });
        }
        if (box.childElementCount > 0) host.appendChild(box);
        host.appendChild(this.diaryCountsLine(f.counts, mode, 'dv-counts dv-counts--end'));
    },

    /**
     * A row of By person (§18): the name (a link to the card, else "not in the tree yet"; a family its partners),
     * its years and "new person", then its items; where all its details were found once at the person.
     */
    fillPersonRow(li: HTMLLIElement, r: DiaryPersonRow, key: string, mode: Mode, live: boolean): void {
        const D = strings.live.diary;
        const text = li.appendChild(el('span', 'research-overview__row-text'));
        const name = text.appendChild(el('span', 'dv-who'));
        if (r.family) this.appendDiaryName(name, { family: r.who?.name ?? '', partners: r.partners }, mode, live);
        else if (r.who) {
            this.appendDiaryName(name, r.who, mode, live);
            const status = [r.who.years ?? '', r.isNew ? D.personNew : ''].filter(Boolean).join(' · ');
            if (status) name.append(' ', el('span', 'dv-status', r.who.years ? status : `· ${status}`));
        }
        const items = personItems(r);
        if (items.length === 0) {
            if (r.isNew) name.appendChild(el('span', 'dv-status', ` · ${D.noFacts}`));
            return;
        }
        const where = rowWhere(r.facts, items.length - r.facts.length);
        this.appendDiaryList(text, key, items, (it, item) => this.fillPersonItem(item, it, !!where, mode, live), { facts: true });
        if (where) {
            li.classList.add('has-at');
            li.appendChild(el('span', 'dv-where dv-at', where));
        }
    },

    /** An item of By person: its kind first (a detail's kind, "source", "story", "in vain", "waiting"), then what it is. */
    fillPersonItem(item: HTMLLIElement, it: PersonItem, whereAtPerson: boolean, mode: Mode, live: boolean, multi = false): void {
        const D = strings.live.diary;
        if (it.kind === 'fact') {
            this.fillFactItem(item, it.ff, whereAtPerson);
            return;
        }
        if (it.kind === 'house') {
            this.fillHouseFactItem(item, it.hf, whereAtPerson, multi);
            return;
        }
        const kind = it.kind === 'source' ? D.itemSource : it.kind === 'story' ? D.itemStory : it.kind === 'vain' ? D.itemVain : D.itemWaiting;
        item.appendChild(el('span', 'dv-fact-kind', kind));
        const said = item.appendChild(el('span'));
        if (it.kind === 'vain') this.fillVain(said, it.v);
        else if (it.kind === 'wait') this.fillWaiting(said, it.w, mode, live);
        else said.textContent = changeWithoutPrefix(it.c.text);
    },

    /**
     * A detail of a row (§3, §7): its kind, when and where and what, how sure; where it was found unless said at
     * the person (`multi`: over more days, the day it was found before it).
     */
    fillFactItem(item: HTMLLIElement, ff: FoundFact, whereAtPerson: boolean, multi = false): void {
        const lang = getCurrentLanguage();
        const fa = ff.fact;
        // As the language writes it (a German noun keeps its capital), an unknown tag in small letters.
        item.appendChild(el('span', 'dv-fact-kind', diaryFactKind(fa)));
        const said = item.appendChild(el('span', '', [diaryFactDate(fa.date), fa.place ?? '', fa.value ?? ''].filter(Boolean).join(' ')));
        const status = fa.status ? (strings.factStatus as Record<string, unknown>)[fa.status] : undefined;
        if (typeof status === 'string') said.appendChild(el('span', 'dv-status', ` · ${status.toLocaleLowerCase(lang)}`));
        const where = whereAtPerson ? '' : multi ? [dayName(ff.day), ff.where].filter(Boolean).join(' · ') : ff.where;
        if (where) {
            item.classList.add('has-at');
            item.appendChild(el('span', 'dv-where dv-at', where));
        }
    },

    /** A question searched in vain (§4): the question, "2×", "no clear result", under it where it was searched. */
    fillVain(text: HTMLElement, v: VainSearch): void {
        const D = strings.live.diary;
        const q = text.appendChild(el('span', 'dv-q', v.first.question));
        if (v.times > 1) q.append(' ', el('span', 'dv-times', D.repeated(v.times)));
        if (v.unclear) q.appendChild(el('span', 'dv-status', ` · ${D.unclear}`));
        const where = vainWhere(v);
        if (where) text.appendChild(el('span', 'dv-where', where));
    },

    /** A waiting task (§5): what, what it waits for (its book, images, addressee under it) and its task in the research. */
    fillWaiting(text: HTMLElement, w: WaitingTask, mode: Mode, live: boolean): void {
        const D = strings.live.diary;
        const q = text.appendChild(el('span', 'dv-q', w.what));
        // What it waits for (Q2): its kind, and under it the book, the images and whom it was written to.
        const a = w.awaits;
        const status = a ? D.awaits[a.kind] ?? D.outcome.waiting : w.images ? D.result['waiting-images'] : D.outcome.waiting;
        q.appendChild(el('span', 'dv-status', ` – ${status}`));
        const on = a ? [a.book, a.pages ? D.awaitsPages(a.pages) : '', a.to ? D.awaitsTo(a.to) : ''].filter(Boolean).join(' · ') : '';
        if (on) text.appendChild(el('span', 'dv-where', on));
        // The task in the research's terminal (not on a phone, a device of the home network, another computer).
        const task = w.taskId;
        const url = task && mode !== 'sheet' && live ? this.activeResearchLink('task', { task }) : null;
        if (url) {
            const link = setResearchActionLabel(el('button', 'link-button dv-task'), D.openTask, researchLinkMark('task'));
            link.type = 'button';
            link.onclick = () => this.launchResearchLink(url);
            text.appendChild(link);
        }
    },

    /**
     * Nothing new found (§11): "Nothing new was found." on top (what there is under it); a day whose sessions
     * neither searched in vain nor wait also "Sessions ›", which shows what they were.
     */
    appendDiaryNothing(host: HTMLElement, f: DiaryFoundOf, days: readonly DiaryDay[], mode: Mode, live: boolean): void {
        const D = strings.live.diary;
        if (f.persons.length + f.known.length + f.houses.length + f.sources.length + f.stories.length > 0) return;
        // Only kinds of no find picked (In vain, Waiting), or a search: what was found is left out by choice, not missing (§11).
        if (kindsOn.length > 0 && !kindsOn.some(k => k === 'persons' || k === 'houses' || k === 'sources' || k === 'stories')) return;
        if (searchHit) return;
        host.appendChild(el('p', 'live-empty dv-nothing', D.nothingNew));
        if (f.vain.length + f.waiting.length === 0 && days.some(d => d.entries.length > 0)) {
            const go = host.appendChild(el('button', 'link-button dv-to-sessions', D.toSessions));
            go.type = 'button';
            if (live) go.onclick = () => this.diaryShowView('sessions', mode);
        }
    },

    /**
     * "Show the change in the diary" (spec 201 §7): the diary at the day of a change, its view Changes, the group
     * open and the focus on the change; a change the diary cannot reach leaves it at that day.
     */
    showHandoverDiary(head: string, at: string): void {
        this.showOverviewDiary();
        const s = researchSession();
        if (!s || !this.isResearchOverviewOpen()) return;
        const time = Date.parse(s.changes.find(c => c.head === head)?.at ?? at);
        clearDiaryFilters();
        overviewSearches.drop('diary');
        defaultFor = s.treeId;
        if (Number.isFinite(time)) presetDiary({ kind: 'day', end: localDay(time) }, null);
        shownView = 'changes';
        showChangeHead(head);
        this.renderResearchOverview();
        const row = [...document.querySelectorAll<HTMLElement>('#research-overview .research-overview__row[data-head]')].find(li => li.dataset.head === head);
        if (!row) return;
        row.tabIndex = -1;
        row.classList.add('is-new');
        row.scrollIntoView({ block: 'center' });
        row.focus({ preventScroll: true });
    },

    /** Another view shown (the link "Sessions ›" of an empty What happened), the focus on its place in the switch. */
    diaryShowView(to: DiaryView, mode: Mode): void {
        if (!DIARY_VIEWS_OFFERED.includes(to) || to === shownView) return;
        shownView = to;
        this.renderResearchOverview();
        document.querySelector<HTMLElement>(`#research-overview [data-diary-focus="view:${to}"]`)?.focus();
        this.relightChangedPeople(mode);
    },

    /**
     * A list of the diary (§8): whole up to 12 items (a person's details: 6), else 10 (5) and "N more ▸" under it,
     * which shows the rest in place (nothing is read) and, shown, "fewer ▴" at its end. `key`: `${day}:${direction}:${list}`.
     */
    appendDiaryList<T>(host: HTMLElement, key: string, items: readonly T[], fill: (item: T, li: HTMLLIElement) => void,
        opts: { facts?: boolean } = {}): void {
        const whole = opts.facts ? DIARY_FACTS_WHOLE : DIARY_LIST_WHOLE;
        const cut = opts.facts ? DIARY_FACTS_SHOWN : DIARY_LIST_SHOWN;
        const long = items.length > whole;
        const open = long && expandedLists.has(key);
        const shown = long && !open ? cut : items.length;
        const ul = host.appendChild(el('ul', opts.facts ? 'dv-facts' : 'research-overview__rows'));
        ul.id = listDomId(key);
        for (let i = 0; i < shown; i++) {
            const li = ul.appendChild(el('li', opts.facts ? '' : 'research-overview__row dv-find'));
            if (long) {
                li.tabIndex = -1;
                li.dataset.diaryFocus = `row:${key}:${i}`;
            }
            fill(items[i], li);
        }
        if (!long) return;
        const D = strings.live.diary;
        const more = host.appendChild(el('button', 'link-button research-overview__group-more', open ? D.listFewer : D.listMore(items.length - cut)));
        more.type = 'button';
        more.dataset.diaryFocus = `more:${key}`;
        more.setAttribute('aria-expanded', String(open));
        more.setAttribute('aria-controls', ul.id);
        more.onclick = () => this.toggleDiaryList(key, open, cut);
    },

    /** "N more ▸" / "fewer ▴" of a list clicked: drawn again (nothing is read), the focus moved (§8). */
    toggleDiaryList(key: string, open: boolean, cut: number): void {
        if (open) expandedLists.delete(key);
        else expandedLists.add(key);
        this.renderResearchOverview();
        // Shown: on the first row shown anew; folded back: on "N more ▸", in sight (the page does not jump up).
        const t = document.querySelector<HTMLElement>(`#research-overview [data-diary-focus="${open ? `more:${key}` : `row:${key}:${cut}`}"]`);
        t?.focus({ preventScroll: true });
        t?.scrollIntoView?.({ block: 'nearest' });
    },

    /**
     * A row of Found (§3, §7): the name (a link to the card, else "not in the tree yet"; a family "A & B"), its
     * years, a new person without details "no details"; under it the details (kind, what, how sure). Where they were
     * found stands once at the person when all its details share it, else at each detail.
     */
    fillFoundRow(li: HTMLLIElement, who: DiaryWho | { family: string; partners?: readonly DiaryWho[] }, facts: readonly FoundFact[], where: string, key: string,
        mode: Mode, live: boolean, isNew: boolean, period?: { first?: string }): void {
        const D = strings.live.diary;
        const text = li.appendChild(el('span', 'research-overview__row-text'));
        const name = text.appendChild(el('span', 'dv-who'));
        this.appendDiaryName(name, who, mode, live);
        if (!('family' in who) && who.years) name.append(' ', el('span', 'dv-status', who.years));
        if (facts.length === 0) {
            if (isNew) name.appendChild(el('span', 'dv-status', ` · ${D.noFacts}`));
            return;
        }
        this.appendDiaryList(text, key, facts, (ff, item) => this.fillFactItem(item, ff, !!where, !!period), { facts: true });
        if (where) {
            li.classList.add('has-at');
            // Over more days: the day it was first found on before it.
            li.appendChild(el('span', 'dv-where dv-at', period ? [dayName(period.first), where].filter(Boolean).join(' · ') : where));
        }
    },

    /** The counts at the end (§6): sessions · tasks done · set aside (zeros left out), and the cost (not on a phone). */
    diaryCountsLine(c: DiaryFoundOf['counts'], mode: Mode, cls: string): HTMLElement {
        const D = strings.live.diary;
        const counts = el('p', cls, [
            D.sessions(c.sessions), c.tasksDone ? D.tasksDone(c.tasksDone) : '', c.tasksParked ? D.tasksParked(c.tasksParked) : '',
        ].filter(Boolean).join(' · '));
        if (topPrefs()['month.price'] && mode !== 'sheet' && c.costUsd !== undefined) {
            counts.append(' · ');
            const cost = counts.appendChild(el('span', 'dv-cost-day', `${c.costPartial ? '≥ ' : ''}${money(c.costUsd)}`));
            if (c.costPartial) cost.title = D.costPartial;
            if (c.readersUsd) counts.append(` · ${strings.live.scanReaders(money(c.readersUsd))}`);
        }
        return counts;
    },

    /**
     * The period row (spec 142 §19): ‹ the day or period ›, the period's kind "Week ▾" (its menu), and Today when
     * the period does not end today. A day steps over the days with work, a week by 7 days, a month by 30, from–to
     * by its length; since followed has no ‹ ›.
     */
    diaryPeriodRow(v: DiaryShown, label: string, s: LiveSession, today: string): HTMLElement {
        const D = strings.live.diary;
        const day = v.period.kind === 'day';
        const row = el('div', 'dv-day');
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', D.period);
        const step = (dir: 'prev' | 'next', on: boolean): HTMLButtonElement => {
            const b = el('button', 'dv-day-step', dir === 'prev' ? '‹' : '›');
            b.type = 'button';
            b.dataset.diaryFocus = dir;
            const name = day ? (dir === 'prev' ? D.prevDay : D.nextDay) : dir === 'prev' ? D.prevPeriod : D.nextPeriod;
            b.setAttribute('aria-label', name);
            b.title = name;
            // aria-disabled, not disabled: it stays in the Tab order and is read.
            if (!on) b.setAttribute('aria-disabled', 'true');
            b.onclick = () => {
                if (!on) return;
                if (day) diaryStep(dir);
                else diaryShiftPeriod(dir);
            };
            return b;
        };
        const name = el('span', 'dv-day-label', label);
        name.setAttribute('aria-live', 'polite');
        const kind = el('button', 'dv-period', `${D.periodKind[v.period.kind]} ▾`);
        kind.type = 'button';
        kind.dataset.diaryFocus = 'period';
        kind.setAttribute('aria-haspopup', 'menu');
        kind.setAttribute('aria-expanded', String(diaryMenuOpen() === 'period'));
        kind.onclick = () => this.openDiaryPeriodMenu(kind, v, s, today);
        if (v.period.kind === 'since') row.append(name, kind);
        else row.append(step('prev', v.prev), name, step('next', v.next), kind);
        if (!v.isToday) {
            const t = row.appendChild(el('button', 'link-button dv-day-today', D.backToday));
            t.type = 'button';
            t.dataset.diaryFocus = 'today';
            t.onclick = () => {
                // The same kind of period, ending today (from–to keeps its length).
                if (day) diaryGo(null);
                else if (v.period.kind === 'range') setDiaryPeriod({ kind: 'range', end: '', from: shiftDay(today, -(v.n - 1)) });
                else setDiaryPeriod({ kind: v.period.kind, end: '' });
            };
        }
        return row;
    },

    /**
     * The period menu (§19): Day, Since last followed (when the tree was followed on this device, with its time),
     * Week and Month (with their days, ending where the period shown ends), From–to… (its dialog); then what a
     * later part adds (the default view).
     */
    openDiaryPeriodMenu(anchor: HTMLElement, v: DiaryShown, s: LiveSession, today: string): void {
        const D = strings.live.diary;
        const lang = getCurrentLanguage();
        const end = v.to >= today ? '' : v.to;
        const kind = v.period.kind;
        const entries: DiaryMenuEntry[] = [
            { label: D.periodItem.day, value: 'day', checked: kind === 'day', pick: () => setDiaryPeriod({ kind: 'day', end }) },
        ];
        const since = lastFollowed(s.treeId);
        if (since) {
            entries.push({
                label: D.periodItem.since, value: 'since', note: D.periodSince(diaryTimeLabel(since, lang, today)), checked: kind === 'since',
                pick: () => setDiaryPeriod({ kind: 'since', end: '', since }),
            });
        }
        for (const k of ['week', 'month'] as const) {
            const p: DiaryPeriod = { kind: k, end };
            const pd = periodDays(p, today);
            entries.push({ label: D.periodItem[k], value: k, note: diaryRangeLabel(pd.from, pd.to, lang, today), checked: kind === k, pick: () => setDiaryPeriod(p) });
        }
        entries.push({
            label: D.periodItem.range, value: 'range', checked: kind === 'range',
            pick: () => openDiaryRange({
                anchor, from: v.from, to: v.to, today,
                onShow: (from, to) => setDiaryPeriod({ kind: 'range', from, end: to }),
            }),
        });
        const def = this.diaryDefaultMenu(s, 'period');
        const extras: DiaryMenuEntry[] = [
            ...(def.head ? [{ sub: def.head, cls: 'live-sec-menu__extra-head' }] : []),
            ...def.items.map(x => ({ label: x.label, value: x.value, radio: false, pick: x.run })),
            ...(periodMenuExtras?.() ?? []),
        ];
        if (extras.length > 0) entries.push({ sep: true }, ...extras);
        openDiaryMenu({ anchor, title: D.period, name: 'period', focusKey: 'period', entries });
    },

    /**
     * The default view (§22) put on the Diary opened anew: its view, the period ending today (Since last
     * followed without a follow on this device: the day) and the filters; a direction gone from the research or
     * a person not in the tree is left out quietly. Nothing is read here: the draw reads the period.
     */
    applyDiaryDefault(s: LiveSession): void {
        const def = diaryDefault(s.treeId, defaultCheck(s));
        shownView = DIARY_VIEWS_OFFERED.includes(def.view) ? def.view : startView();
        kindsOn = [...def.kinds];
        placeOn = def.place ? { ...def.place } : undefined;
        const p = def.person ? diaryPerson(def.person) : null;
        personOn = p ? def.person : undefined;
        personOnName = p ? shownName(p) : '';
        lineFilter = def.line ?? 'all';
        lineFilterName = def.line && def.line !== 'none' ? s.researches.find(r => r.id === def.line)?.name ?? '' : '';
        presetDiary(diaryPeriodOfDefault(def.period, localDay(), lastFollowed(s.treeId)), def.line && def.line !== 'none' ? def.line : null);
    },

    /**
     * The default view's head and items (§22), for the period menu and the section's menu ⋯: "Default: …" (or
     * "The view shown is the default: …"), Set as default when the view shown differs from it, Reset to default
     * when it differs from the app's (What happened · Day · no filters). Saving says so with Undo; restoring
     * shows the app's default.
     */
    diaryDefaultMenu(s: LiveSession, from: 'period' | 'section'): SectionMenuExtra {
        const D = strings.live.diary;
        const treeId = s.treeId;
        const today = drawnToday || localDay();
        const saved = diaryDefault(treeId, defaultCheck(s));
        const shown = shownAsDefault(today);
        const same = sameDiaryDefault(shown, saved);
        const items: SectionMenuExtra['items'] = [];
        const back = (): void => {
            if (from !== 'period') return;
            setTimeout(() => document.querySelector<HTMLElement>('#research-overview [data-diary-focus="period"]')?.focus({ preventScroll: true }), 0);
        };
        if (!same) {
            items.push({
                label: D.setDefault, value: 'set-default', run: () => {
                    const before = setDiaryDefault(treeId, shownAsDefault(drawnToday || localDay()));
                    this.showToast(D.defaultSaved, 6000, {
                        kind: 'diary-default',
                        action: { label: strings.undo.undo, run: () => restoreDiaryDefault(treeId, before) },
                    });
                    back();
                },
            });
        }
        if (!isAppDiaryDefault(saved)) {
            items.push({
                label: D.restoreDefault, value: 'restore-default', run: () => {
                    resetDiaryDefault(treeId);
                    shownView = startView();
                    clearDiaryFilters();
                    diaryGo(null);
                    back();
                },
            });
        }
        return { head: same ? D.defaultShown(defaultLabel(saved, s)) : D.defaultIs(defaultLabel(saved, s)), items };
    },

    /**
     * The direction chips (§10, §20) of a period with more than one direction (or one picked): All, each
     * direction, No direction; the number as the view counts (What happened and By person: new people;
     * Sessions: sessions; Changes: changes), at the other filters. ‹ › step over the days of the direction picked.
     */
    appendDiaryLineChips(host: HTMLElement, view: DiaryView, days: readonly DiaryDay[], f: DiaryFilters, ins: readonly DiaryChangeIn[],
        counts: DiaryFilterCounts, mode: Mode): void {
        const D = strings.live.diary;
        const picked = f.line;
        if (counts.lines.length < 2 && picked === 'all') return;
        const all: DiaryFilters = { ...f, line: 'all' };
        const allN = view === 'changes' ? diaryChangesOf(ins, all, searchHit).length
            : view === 'sessions' ? diarySessionsOf(days, all, searchHit).reduce((n, g) => n + g.entries.length, 0)
                : diaryFoundOf(days, all, ins, searchHit).persons.length;
        const names = new Map<string, string>();
        for (const d of days) for (const e of d.entries) if (e.line) names.set(e.line.id, e.line.name);
        const nameOf = (key: string, name: string): string => (key === 'none' ? strings.live.knowsGroupNoLine
            : name && name !== key ? name : names.get(key) ?? (key === lineFilter && lineFilterName ? lineFilterName : key));
        const chips: { key: LineFilter; name: string; n: number }[] = [
            { key: 'all', name: D.all, n: allN },
            ...counts.lines.map(l => ({ key: l.key, name: nameOf(l.key, l.name), n: l.n })),
        ];
        if (picked !== 'all' && !chips.some(c => c.key === picked)) {
            const none = chips.findIndex(c => c.key === 'none');
            chips.splice(none >= 0 ? none : chips.length, 0, { key: picked, name: lineFilterName || picked, n: 0 });
        }
        const aria = view === 'sessions' ? D.chipSessions : view === 'changes' ? D.chipChanges : D.chipFound;
        const row = host.appendChild(el('div', 'research-overview__filters dv-line-filters'));
        row.setAttribute('role', 'radiogroup');
        row.setAttribute('aria-label', D.lineFilter);
        for (const c of chips) {
            // The name shortens with "…" within the panel (the whole name in the tooltip); the count always stays in sight.
            const chip = row.appendChild(el('button', 'research-overview__filter sel-opt'));
            chip.append(el('span', 'dv-chip-name', c.name), ' ', el('span', 'dv-chip-n', String(c.n)));
            chip.title = c.name;
            chip.type = 'button';
            chip.setAttribute('role', 'radio');
            chip.setAttribute('aria-checked', String(c.key === picked));
            chip.setAttribute('aria-label', aria(c.name, c.n));
            chip.dataset.selForm = 'chip';
            chip.dataset.filter = `diary:${c.key}`;
            chip.dataset.diaryFocus = `line:${c.key}`;
            chip.onclick = () => {
                lineFilter = c.key;
                lineFilterName = c.key === 'all' || c.key === 'none' ? '' : c.name;
                // ‹ › step over the days of the direction picked (the sessions without one: over all days).
                setDiaryLine(c.key === 'all' || c.key === 'none' ? null : c.key);
                this.relightChangedPeople(mode);
            };
        }
        // On a phone the chips scroll sideways: the one picked in sight (narrow: `appendDiaryScroll` sees to it).
        if (mode === 'sheet' && !host.classList.contains('dv-scroll')) {
            queueMicrotask(() => row.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' }));
        }
    },

    /** One session: its row (unfolds) and, unfolded, its detail. `oneLine`: the day had one direction (named in the row). */
    appendDiarySession(host: HTMLElement, day: DiaryDay, e: DiaryEntry, mode: Mode, live: boolean, oneLine: boolean, line: LineFilter = 'all'): void {
        const D = strings.live.diary;
        const key = SESSION_KEY(day.day, e);
        const open = openByDefault(day, e) !== toggledSessions.has(key);
        const head = host.appendChild(el('button', 'research-overview__group-head dv-sess-head'));
        head.type = 'button';
        head.setAttribute('aria-expanded', String(open));
        const chevron = el('span', 'live-section__chevron', open ? '▾' : '▸');
        chevron.setAttribute('aria-hidden', 'true');
        const title = el('span', 'research-overview__group-title');
        const what = title.appendChild(el('span', 'dv-sess-what', sessionWhat(e)));
        if (oneLine && e.line) what.appendChild(el('span', 'research-overview__dir', ` · ${e.line.name}`));
        // A session of a task for the agent (spec 173 U4 §4): its tag, and "Show changes" in it.
        const agentTask = this.diaryAgentTask(e.task?.id);
        if (agentTask) title.append(' ', instructionTag());
        const state = sessionState(e);
        if (state) title.appendChild(el('span', 'dv-sess-state', state));
        head.append(chevron, title, el('span', 'research-overview__group-span', sessionSpan(e)));
        if (live) head.onclick = () => {
            if (toggledSessions.has(key)) toggledSessions.delete(key);
            else toggledSessions.add(key);
            this.renderResearchOverview();
        };
        if (!open) return;
        const box = host.appendChild(el('div', 'dv-sess'));
        if (agentTask) {
            const p = box.appendChild(el('p', 'dv-counts'));
            const show = p.appendChild(el('button', 'link-button dv-task dv-task-changes', strings.agentTask.showChanges));
            show.type = 'button';
            show.onclick = () => this.openAgentTaskChanges(agentTask);
        }
        if (e.summary) box.appendChild(el('p', 'dv-sess-summary', e.summary));
        if (housesShown) this.appendSessionHouses(box, e, mode, live);
        if (e.searches.length > 0) {
            box.appendChild(el('h4', 'dv-sub', D.searched));
            // The answer's searches (up to DIARY_SEARCHES_MAX) shown in place with "and N more searches ▸" (§9, §8).
            const listKey = `${day.day}:${line}:searches:${key}`;
            const long = e.searches.length > DIARY_SEARCHES_SHOWN;
            const whole = long && expandedLists.has(listKey);
            const ul = box.appendChild(el('ul', 'research-overview__rows'));
            ul.id = listDomId(listKey);
            const shown = long && !whole ? DIARY_SEARCHES_SHOWN : e.searches.length;
            e.searches.slice(0, shown).forEach((q, i) => {
                const li = ul.appendChild(el('li', 'research-overview__row'));
                if (long) {
                    li.tabIndex = -1;
                    li.dataset.diaryFocus = `row:${listKey}:${i}`;
                }
                li.appendChild(el('span', 'research-overview__row-time', q.result ? D.search[q.result] ?? '' : '…'));
                const text = li.appendChild(el('span', 'research-overview__row-text'));
                if (q.question) text.appendChild(el('span', 'dv-q', q.question));
                const where = searchWhere(q);
                if (where) text.appendChild(el('span', 'dv-where', where));
            });
            if (long) {
                const more = box.appendChild(el('button', 'link-button research-overview__group-more',
                    whole ? D.listFewer : `${D.moreSearches(e.searches.length - DIARY_SEARCHES_SHOWN)} ▸`));
                more.type = 'button';
                more.dataset.diaryFocus = `more:${listKey}`;
                more.setAttribute('aria-expanded', String(whole));
                more.setAttribute('aria-controls', ul.id);
                if (live) more.onclick = () => this.toggleDiaryList(listKey, whole, DIARY_SEARCHES_SHOWN);
            }
            // Searches the answer does not hold: said, not shown.
            const rest = e.searchCount - e.searches.length;
            if (rest > 0 && (!long || whole)) box.appendChild(el('p', 'research-overview__group-more dv-more-said', D.moreSearches(rest)));
        }
        if (e.persons.length > 0) {
            box.appendChild(el('h4', 'dv-sub', D.newPersons));
            const ul = box.appendChild(el('ul', 'research-overview__rows'));
            for (const w of e.persons) {
                const li = ul.appendChild(el('li', 'research-overview__row'));
                li.appendChild(el('span', 'research-overview__row-time', w.years ?? ''));
                li.appendChild(el('span', 'research-overview__row-text')).appendChild(this.diaryWho(w, mode, live));
            }
        }
        if (e.facts.length > 0) {
            box.appendChild(el('h4', 'dv-sub', D.newFacts));
            const ul = box.appendChild(el('ul', 'research-overview__rows'));
            for (const f of e.facts) ul.appendChild(this.diaryFactRow(f, mode, live));
        }
        if (e.next) {
            const p = box.appendChild(el('p', 'dv-next'));
            p.append(el('b', '', D.next), ` ${e.next}`);
        }
        if (e.costUsd !== undefined && topPrefs()['month.price'] && mode !== 'sheet') {
            const c = box.appendChild(el('p', 'dv-cost', `${e.costPartial ? '≥ ' : ''}${money(e.costUsd)}`));
            if (e.costPartial) c.title = D.costPartial;
        }
        // The task in the research's terminal (not on a phone, a device of the home network, another computer).
        const task = e.task?.id;
        const url = task && mode !== 'sheet' && live ? this.activeResearchLink('task', { task }) : null;
        if (url) {
            const link = setResearchActionLabel(el('button', 'link-button dv-task'), D.openTask, researchLinkMark('task'));
            link.type = 'button';
            link.onclick = () => this.launchResearchLink(url);
            box.appendChild(link);
        }
    },

    /**
     * The id of a session's task when it is a task for the agent (by the research's list of tasks, spec 173 U4 §4;
     * a session says no kind of its own). The list not read yet: asked, the diary drawn again when it comes.
     */
    diaryAgentTask(id: string | undefined): string | null {
        if (!id || !this.agentTaskReadOn()) return null;
        const known = this.agentTasksCached();
        if (!known.length) {
            void this.agentTasksKnown().then(list => { if (list?.some(t => t.id === id)) this.renderResearchOverview(); });
            return null;
        }
        return known.some(t => t.id === id) ? id : null;
    },

    /**
     * A session's houses (spec 145 T11): the houses it was about or wrote to, each a link to its page, and under
     * it what was written to it (its kind, what, where it was found).
     */
    appendSessionHouses(box: HTMLElement, e: DiaryEntry, mode: Mode, live: boolean): void {
        const houses = e.houses ?? [];
        const facts = e.houseFacts ?? [];
        if (houses.length + facts.length === 0) return;
        box.appendChild(el('h4', 'dv-sub', strings.live.diary.housesHead));
        const ul = box.appendChild(el('ul', 'research-overview__rows dv-sess-houses'));
        const ids = [...new Set([...houses.map(h => h.id), ...facts.map(f => f.house)])];
        for (const id of ids) {
            const house: DiaryHouse = houses.find(h => h.id === id) ?? { id, name: facts.find(f => f.house === id)?.name || id };
            const li = ul.appendChild(el('li', 'research-overview__row dv-find'));
            const text = li.appendChild(el('span', 'research-overview__row-text'));
            text.appendChild(el('span', 'dv-who')).appendChild(this.diaryHouse(house, mode, live));
            const of = facts.filter(f => f.house === id);
            if (of.length === 0) continue;
            const items = text.appendChild(el('ul', 'dv-facts'));
            for (const hf of of) this.fillHouseFactItem(items.appendChild(el('li')), { fact: hf, where: foundWhere(hf) }, false);
        }
    },

    /**
     * A house's row (What happened, By person; spec 145 T11): its name (a link to its page), under it its items;
     * where all its items were found stands once at the house (over more days with the day it was first written).
     */
    fillHouseRow(li: HTMLLIElement, house: DiaryHouse, items: PersonItem[], where: string, key: string, mode: Mode, live: boolean,
        period?: { first?: string }): void {
        const text = li.appendChild(el('span', 'research-overview__row-text'));
        text.appendChild(el('span', 'dv-who')).appendChild(this.diaryHouse(house, mode, live));
        if (items.length > 0) {
            this.appendDiaryList(text, key, items, (it, item) => this.fillPersonItem(item, it, !!where, mode, live, !!period), { facts: true });
        }
        if (where) {
            li.classList.add('has-at');
            li.appendChild(el('span', 'dv-where dv-at', period ? [dayName(period.first), where].filter(Boolean).join(' · ') : where));
        }
    },

    /** A house's item: its kind ("holder", "house number"…), what; where it was found unless said at the house. */
    fillHouseFactItem(item: HTMLLIElement, ff: Pick<FoundHouseFact, 'fact' | 'where' | 'day'>, whereAtHouse: boolean, multi = false): void {
        item.appendChild(el('span', 'dv-fact-kind', diaryHouseFactKind(ff.fact)));
        const said = item.appendChild(el('span', '', [diaryFactDate(ff.fact.date), ff.fact.text].filter(Boolean).join(' ')));
        // The web address the item cites or is: the web in a new window (↗).
        if (ff.fact.url) {
            const a = said.appendChild(el('a', 'dv-house-url', '↗'));
            a.setAttribute('href', ff.fact.url);
            a.setAttribute('target', '_blank');
            a.setAttribute('rel', 'noopener noreferrer');
            a.title = ff.fact.url;
            a.setAttribute('aria-label', ff.fact.url);
        }
        const where = whereAtHouse ? '' : multi ? [dayName(ff.day), ff.where].filter(Boolean).join(' · ') : ff.where;
        if (where) {
            item.classList.add('has-at');
            item.appendChild(el('span', 'dv-where dv-at', where));
        }
    },

    /**
     * A house named by the research (A…): a link to its page in the tree (its row of the research's houses list
     * gives the tree's house; read when not yet), else its name alone; a house the tree does not have is said so.
     */
    diaryHouse(h: DiaryHouse, mode: Mode, live: boolean): HTMLElement {
        // A town's frame is no house: its name alone.
        if (!live || h.town) return el('span', 'dv-house', h.name);
        const D = strings.live.diary;
        const b = el('button', 'live-person-link dv-house', h.name);
        b.type = 'button';
        b.dataset.researchHouse = h.id;
        b.title = D.houseOpen(h.name);
        b.onclick = async () => {
            let row = this.houseResearchRowOf('', h.id);
            if (!row) {
                await this.loadHouseStates();
                row = this.houseResearchRowOf('', h.id);
            }
            const tree = row ? this.treeHouseOf(row.key) : null;
            if (!tree) {
                this.showToast(D.houseMissing(h.name));
                return;
            }
            if (mode === 'sheet') this.closeResearchOverview();
            this.openHouse(tree.id);
        };
        return b;
    },

    /** A new or changed detail: what (birth, occupation…), whose · when and where · how sure. */
    diaryFactRow(f: DiaryFact, mode: Mode, live: boolean): HTMLElement {
        const li = el('li', 'research-overview__row');
        li.appendChild(el('span', 'research-overview__row-time', diaryFactKind(f)));
        const text = li.appendChild(el('span', 'research-overview__row-text'));
        text.appendChild(this.diaryWho({ id: f.owner, name: f.name }, mode, live));
        const said = [diaryFactDate(f.date), f.place ?? '', f.value ?? ''].filter(Boolean).join(' ');
        if (said) text.append(` · ${said}`);
        const status = f.status ? (strings.factStatus as Record<string, unknown>)[f.status] : undefined;
        if (typeof status === 'string') text.appendChild(el('span', 'dv-status', ` · ${status.toLocaleLowerCase(getCurrentLanguage())}`));
        return li;
    },

    /** A row's name: a person (`diaryWho`), or a family: its partners as links once the research says them (Q4), else "A & B" as text. */
    appendDiaryName(name: HTMLElement, who: DiaryWho | { family: string; partners?: readonly DiaryWho[] }, mode: Mode, live: boolean): void {
        if (!('family' in who)) {
            name.appendChild(this.diaryWho(who, mode, live));
            return;
        }
        const family = name.appendChild(el('span', 'dv-family', who.partners && who.partners.length > 0 ? '' : who.family));
        who.partners?.forEach((p, i) => {
            if (i > 0) family.append(' & ');
            family.appendChild(this.diaryWho(p, mode, live));
        });
    },

    /** A person named by the research: a link to the card in the tree, else the name and "not in the tree yet". */
    diaryWho(w: DiaryWho, mode: Mode, live: boolean): HTMLElement {
        const person = diaryPerson(w.id);
        if (person) {
            const name = shownName(person) || w.name;
            const b = el('button', 'live-person-link', name);
            b.type = 'button';
            b.dataset.person = person.id;
            if (live) {
                b.onclick = () => {
                    // The release of a long press opened its menu, no click.
                    if (sectionClickSwallowed()) return;
                    this.overviewShowPerson(person.id as PersonId, mode);
                };
                // Its menu (§13, §20): right click, long press, Shift+F10, the Menu key.
                bindSectionMenu(b, (_h, at) => this.openDiaryNameMenu(b, at, w.id, name, person.id as PersonId, mode));
            }
            return b;
        }
        const span = el('span', 'live-person-unknown', w.name || '');
        span.appendChild(el('span', 'dv-not-in-tree', ` · ${strings.live.diary.notInTree}`));
        return span;
    },
});

/** The tree's person of a research id (its REFN, P…). */
function diaryPerson(refn: string): Person | null {
    if (!refn) return null;
    const persons = DataManager.getData().persons;
    // A big day names a hundred people: the tree's REFNs indexed once per persons' object, each hit checked
    // (the object may change in place), a miss looked for anew.
    let index = refnIndex.get(persons);
    if (!index) {
        index = new Map();
        for (const p of Object.values(persons)) if (p?.refn) index.set(p.refn, p);
        refnIndex.set(persons, index);
    }
    const hit = index.get(refn);
    if (hit && hit.refn === refn && persons[hit.id] === hit) return hit;
    const found = Object.values(persons).find(p => p.refn === refn) ?? null;
    if (found) index.set(refn, found);
    return found;
}
const refnIndex = new WeakMap<object, Map<string, Person>>();
