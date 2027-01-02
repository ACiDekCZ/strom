/**
 * Tree overview: one dialog for the state of a tree and what to do next
 * (spec 005). A fixed header (title, the header numbers, the person the
 * rooted sections are calculated from), an accordion of sections and a
 * footer with Close.
 *
 * - The header numbers are computed at once. "Where to focus", "Ancestors"
 *   and any other section remembered open are computed when the dialog
 *   opens; the rest on idle callbacks (family lines → life → time → quality →
 *   highlights, one per callback) or at once when expanded first.
 * - A section still calculating shows "Calculating…" after 120 ms and keeps
 *   it at least 300 ms once shown (aria-busy on its body).
 * - Results are cached by section + tree + chosen person + revision; the
 *   revision moves on every data change (edits and undo included) and tree
 *   switch. An open overview of the open tree is refreshed after an edit
 *   (debounced; open sections, the chosen person and the scroll position
 *   kept; postponed while a question is being edited).
 * - Device memory: which sections are open (`overview.open`), whether
 *   Ancestors › Ask the family is open (`overview.rememberers`), the order of
 *   the family lines (`overview.rodsSort`), the chosen
 *   person per tree (`overview.root.{treeId}`) and the recently chosen ones
 *   (`overview.recent.{treeId}`). Every storage access may fail.
 * - A tree that is not open is read only: actions that change data are
 *   disabled with a hint, "Show in tree" becomes "Open tree and show".
 * - "Show in tree" closes the overview and highlights the group (the
 *   evidence pill with "Back to overview", which reopens it where it was).
 */

import { namedLineagesOf, READ_IN_PARTS_FROM, treeHousesOf } from '../tree-held.js';
import { BUSY_SHOW_MS, BUSY_MIN_MS as BUSY_HOLD_MS, busyButtonHtml } from './busy.js';
import { treeMedia } from '../media.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { Person, PersonId, StromData, TreeId } from '../types.js';
import { LAST_FOCUSED } from '../model-values.js';
import {
    translateValidationType, validationCounts, ValidationResult, ValidationIssue,
} from '../validation.js';
import { checkTree } from '../tree-check.js';
import { healthCountsHtml, healthCountsText } from './tree-health-errors-ui.js';
import { STATS_TOPICS, type StatsOptions, type StatsTopic } from '../tree-stats.js';
import { QUALITY_CHANGED_EVENT } from './quality-ui.js';
import {
    AncestorOverview, FocusCard, GrandparentLine, ancestorGenerationLabel, ancestorGenerations, birthYearOf,
    deathDateOf, focusBirthNoSource, grandparentLines, lineEndIds, overviewHeader, selectFocusCards, OverviewHeader,
    deathAgeSummary, adultLifespanByBirthPeriod, hasEnoughSample, relativeGenerations, childrenPerCoupleByGeneration,
    DeathAgeSummary, PeriodMedian, GenerationChildren, Rememberer, rememberers, remembererGaps, remembererDeathGaps,
    researchCertainty, ResearchCertainty, CertaintyCounts, percentNumber,
} from '../tree-overview.js';
import { FACT_STATUSES } from '../model-values.js';
import { factStatusLabel } from './fact-status.js';
import { computeFamilyStats, computeCompleteness, computeEvidenceGaps, EvidenceKind, FamilyStats, Completeness } from '../stats.js';
import { isLivingPerson, inferBirthUpperBounds } from '../privacy.js';
import { findComponents, componentName } from '../components.js';
import { orphanedPlaceKeys } from '../places.js';
import { totalPhotoBytes } from '../photo.js';
import { totalAttachmentBytes, ATTACHMENT_WARN_BYTES } from '../attachments.js';
import { imageLoads } from '../image-loads.js';
import { anniversaryCircle, upcomingAnniversaries, withinCircle, Anniversary } from '../anniversaries.js';
import { SettingsManager } from '../settings.js';
import { shownName } from '../person-name.js';
import { openPersonPopover } from './person-popover.js';
import { yearOf } from '../dates.js';
import { uiModule } from './module.js';
import { liveSession } from './research-ui.js';
import { barHtml } from './prog-bar.js';
import { evidenceIds, type HighlightGroup } from './evidence-ui.js';
import { healthDay, healthBridgeOf } from './tree-health-ui.js';
import { healthScopeLabel } from './tree-health-dialog-ui.js';
import { pickMenuReport, hasUnreadAi, type HealthScope } from '../tree-health.js';
import { setRodSelection } from './rod-view.js';
import {
    LineageIndex, Rod, RodId, SMALL_ROD_MAX_MEMBERS, marriedInto, rodFormerSurname, otherFamilyRods, rodGenerations, rodOf,
} from '../lineage.js';
import {
    RodSort, ROD_SORTS, ROD_SEARCH_FROM, isRodSort, sortRods, rodAxis, rodBar, searchRods, romanNumeral, founderPlace,
    rodLivingCount, rodHouses,
} from '../rods-overview.js';
import { houseTitle, type TreeHouse } from '../houses.js';
import type { HouseId } from '../types.js';
import { holdScrollPlace } from './scroll-place.js';

export type SectionId = 'focus' | 'ancestors' | 'rods' | 'life' | 'time' | 'quality' | 'highlights';

export interface TreeOverviewOptions {
    /** Expand this section (the others as remembered). */
    section?: SectionId;
    /** Scroll the section into view. */
    scroll?: boolean;
    /** A dialog hidden while the overview is open and shown again on a plain close (the tree manager). */
    parent?: string;
}

const OVERLAY_ID = 'tree-overview-modal';

/** The scope inside "Last {d} · {scope} · …" (spec 184 §2): whole tree, direction X, person X. */
function overviewScopeText(scope: HealthScope, data: StromData): string {
    if (scope.kind !== 'person') return healthScopeLabel(scope, data, 'short');
    const name = healthScopeLabel(scope, data, 'short');
    return name === strings.health.repPersonGone || name === strings.health.segPerson ? name : strings.health.scopePerson(name);
}
/** The dialog a plain close returns to (set by `parent`, dropped by any other close). */
let returnParent: string | null = null;
const ALL_SECTIONS: readonly SectionId[] = ['focus', 'ancestors', 'rods', 'life', 'time', 'quality', 'highlights'];
/** Computed when the dialog opens (the rest: idle callbacks, or when expanded). */
const EAGER_SECTIONS: readonly SectionId[] = ['focus', 'ancestors'];
/** The order the idle callbacks compute the other sections in, one per callback. */
const IDLE_SECTIONS: readonly SectionId[] = ['rods', 'life', 'time', 'quality', 'highlights'];
/**
 * Sections calculated from the chosen person (marked ◉). "Life and health"
 * shows only the whole-tree age at death for now, so it is not rooted.
 */
const ROOTED: ReadonlySet<SectionId> = new Set<SectionId>(['focus', 'ancestors', 'time']);
/**
 * Sections recomputed when the chosen person changes: the marked ones, and
 * Data quality, whose "Births without a source" and "Line ends" rows count the
 * chosen person's direct ancestors (marked per row, not on the section).
 */
const ROOT_DEPENDENT: readonly SectionId[] = ['focus', 'ancestors', 'time', 'quality'];
/** Upcoming anniversaries: the horizon in days and the most listed. */
const ANNIVERSARY_DAYS = 30;
const MAX_ANNIVERSARIES = 10;
/** Anniversaries this close also say when ("in 3 days", "tomorrow", "today"). */
const ANNIVERSARY_SOON_DAYS = 7;
/** A completeness bar below this share is drawn in the accent (a thin spot). */
const LOW_SHARE = 0.5;
const DEFAULT_OPEN: readonly SectionId[] = ['focus', 'ancestors'];
/**
 * View mode (spec 153 §4): no "What to focus on" and no Data quality — the checks and what is missing stay
 * out of sight; the header and the other sections as ever.
 */
const BROWSE_HIDDEN: ReadonlySet<SectionId> = new Set<SectionId>(['focus', 'quality']);
function shownSections(list: readonly SectionId[]): readonly SectionId[] {
    return DataManager.isBrowse() ? list.filter(id => !BROWSE_HIDDEN.has(id)) : list;
}
const OPEN_KEY = 'overview.open';
/** Ancestors › Ask the family: '1' when open (collapsed by default). */
const REMEMBERERS_KEY = 'overview.rememberers';
/** Edits close together refresh an open overview once. */
const REFRESH_DELAY_MS = 120;
const rootKey = (treeId: string): string => `overview.root.${treeId}`;
const recentKey = (treeId: string): string => `overview.recent.${treeId}`;
const MAX_RECENT = 3;
/** "Calculating…" appears after this long (the app's one threshold, waiting buttons §8: 120 ms) … */
const BUSY_DELAY_MS = BUSY_SHOW_MS;
/** … and, once shown, stays at least this long (300 ms). */
const BUSY_MIN_MS = BUSY_HOLD_MS;
/** Ancestor rows shown at least (empty generations padded). */
const MIN_ANCESTOR_ROWS = 3;
/** A touch screen: no tooltips to read. */
const MQ_COARSE = '(pointer: coarse)';

/** What one open dialog is about. */
interface OverviewState {
    treeId: string;
    treeName: string;
    data: StromData;
    active: boolean;
    research: boolean;
    rootId: PersonId | null;
    focusId: PersonId | null;
}

let state: OverviewState | null = null;
let revision = 0;
/** The idle chain running (a newer one stops the older). */
let idleRun = 0;
let listening = false;
const cache = new Map<string, unknown>();
/** Where each tree's overview was scrolled when it closed (this session). */
const scrollMemory = new Map<string, number>();
/** Closes the person popover (null: none open). */
let closePopover: (() => void) | null = null;
/** Watches the head's height on a phone (a title on more lines): the person row sticks right under it. */
let titlebarObserver: ResizeObserver | null = null;

/** The head's height as --tov-bar-h on the dialog (CSS: the sticky person row's top on a phone). */
/**
 * The inside of a button that opens the tree check (C102): its short working words drawn with it, so the button
 * keeps its width while the check runs (the sentence with the count would widen it by half).
 */
function checkBtn(label: string): string {
    const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    return busyButtonHtml(esc(label), strings.busy.checking, undefined, { own: true });
}

function watchTitlebarHeight(overlay: HTMLElement): void {
    titlebarObserver?.disconnect();
    titlebarObserver = null;
    const bar = overlay.querySelector<HTMLElement>('.tov-titlebar');
    const modal = overlay.querySelector<HTMLElement>('.modal.tov');
    if (!bar || !modal || typeof ResizeObserver === 'undefined') return;
    const set = (): void => modal.style.setProperty('--tov-bar-h', `${bar.offsetHeight}px`);
    set();
    titlebarObserver = new ResizeObserver(set);
    titlebarObserver.observe(bar);
}
/** The debounced refresh after an edit (null: none scheduled). */
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
/** An edit came while a question was being edited: refresh when the editor closes. */
let refreshPending = false;
/**
 * The section the overview was opened at (`scroll`): the sections above it
 * fill after a frame and grow, so it is brought into view again as each one
 * fills, until the dialog is scrolled, clicked or typed into.
 */
let scrollTarget: SectionId | null = null;

/** Family lines: the order of the list (device memory; this session's choice when storage fails). */
const RODS_SORT_KEY = 'overview.rodsSort';
let rodsSortSession: RodSort = 'size';
/** Members of a generation listed before "and N more" (from this many on). */
const ROD_GEN_LIST_FROM = 6;
const ROD_GEN_SHOWN = 4;
/** Places listed before "and N more" (from this many on). */
const ROD_PLACES_LIST_FROM = 6;
const ROD_PLACES_SHOWN = 3;
/** Spouses listed in a lineage's detail. */
const ROD_SPOUSES_SHOWN = 4;

function readRodsSort(): RodSort {
    try {
        const v = localStorage.getItem(RODS_SORT_KEY);
        if (isRodSort(v)) return v;
    } catch { /* this session's choice */ }
    return rodsSortSession;
}

function writeRodsSort(sort: RodSort): void {
    rodsSortSession = sort;
    try { localStorage.setItem(RODS_SORT_KEY, sort); } catch { /* kept for this session only */ }
}

/**
 * What the family lines section shows open, for this session and one tree:
 * the lineage whose detail is open (one at most), "Other families" open, the
 * search, how many rows are listed, the generations a phone shows in full.
 * `target`: a lineage the overview was opened at (scrolled to, opened).
 */
interface RodsUi {
    treeId: string;
    open: RodId | null;
    smallOpen: boolean;
    query: string;
    showAll: boolean;
    allGens: boolean;
    genMore: Set<number>;
    spousesMore: boolean;
    marked: RodId | null;
    target: RodId | null;
}

let rodsUi: RodsUi | null = null;
/** The lineage row (or small family) the overview scrolls to after opening at it. */
let rodScrollTo: RodId | null = null;

function rodsUiOf(treeId: string): RodsUi {
    if (!rodsUi || rodsUi.treeId !== treeId) {
        rodsUi = {
            treeId, open: null, smallOpen: false, query: '', showAll: false, allGens: false,
            genMore: new Set(), spousesMore: false, marked: null, target: null,
        };
    }
    return rodsUi;
}

/** Open one lineage's detail (the parts expanded inside the last one are folded again). */
function openRodDetail(ui: RodsUi, id: RodId | null): void {
    ui.open = id;
    ui.allGens = false;
    ui.genMore = new Set();
    ui.spousesMore = false;
}

/** The family lines of the open dialog's tree (computed on idle, once per revision). */
interface RodsData {
    index: LineageIndex;
    labels: Map<RodId, string>;
    /** Lineages over the small threshold, and the small ones ("Other families"). */
    big: Rod[];
    small: Rod[];
    living: Map<RodId, number>;
    /** Each lineage's real members by generation (filled as rows ask). */
    generations: Map<RodId, PersonId[][]>;
}

/**
 * Scroll the overview so `el` starts right under the sticky header. The header
 * sits inside the same scroller (desktop: `.tov-head`; phone: the title bar and
 * the person choice, each sticky on its own), so `scrollIntoView` alone would
 * leave the target's heading under it.
 */
function scrollBelowHeader(el: HTMLElement): void {
    const scroller = el.closest<HTMLElement>('.tov-scroll');
    if (!scroller) { el.scrollIntoView({ block: 'start' }); return; }
    let covered = 0;
    for (const bar of scroller.querySelectorAll<HTMLElement>('.tov-head, .tov-titlebar, .tov-root')) {
        const style = getComputedStyle(bar);
        if (style.position !== 'sticky') continue;
        covered = Math.max(covered, (parseFloat(style.top) || 0) + bar.getBoundingClientRect().height);
    }
    scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - covered;
}

function isSection(x: unknown): x is SectionId {
    return typeof x === 'string' && (ALL_SECTIONS as readonly string[]).includes(x);
}

function readOpen(): Set<SectionId> {
    try {
        const raw = localStorage.getItem(OPEN_KEY);
        if (raw) {
            const list: unknown = JSON.parse(raw);
            if (Array.isArray(list)) return new Set(list.filter(isSection));
        }
    } catch { /* no storage: defaults */ }
    return new Set(DEFAULT_OPEN);
}

function writeOpen(open: ReadonlySet<SectionId>): void {
    try { localStorage.setItem(OPEN_KEY, JSON.stringify([...open])); } catch { /* not kept */ }
}

/** Ask the family open, for this session: what a refresh keeps when the device storage cannot. */
let remembersOpen = false;

function readRemembersOpen(): boolean {
    try {
        const v = localStorage.getItem(REMEMBERERS_KEY);
        if (v !== null) return v === '1';
    } catch { /* no storage: this session's state */ }
    return remembersOpen;
}

function writeRemembersOpen(open: boolean): void {
    remembersOpen = open;
    try { localStorage.setItem(REMEMBERERS_KEY, open ? '1' : '0'); } catch { /* kept for this session only */ }
}

/** What can take the keyboard focus inside the dialog. */
const FOCUSABLE = 'button, a[href], input, textarea, select, [tabindex]';

/**
 * Give every focusable element of freshly rendered HTML a `data-key` that the
 * same element gets again after a re-render (scope, action, person or kind,
 * then the occurrence), so a refresh can put the keyboard focus back on it.
 * Elements whose template sets a key keep it.
 */
function stampFocusKeys(scope: HTMLElement, prefix: string): void {
    const seen = new Map<string, number>();
    for (const el of scope.querySelectorAll<HTMLElement>(FOCUSABLE)) {
        if (el.dataset.key) continue;
        const d = el.dataset;
        const base = [prefix, d.tov ?? el.tagName.toLowerCase(), d.id ?? '', d.kind ?? '', d.n ?? '', d.month ?? ''].join('|');
        const i = seen.get(base) ?? 0;
        seen.set(base, i + 1);
        d.key = i === 0 ? base : `${base}#${i}`;
    }
}

function readString(key: string): string | null {
    try { return localStorage.getItem(key); } catch { return null; }
}

export function readRecent(treeId: string): PersonId[] {
    try {
        const list: unknown = JSON.parse(localStorage.getItem(recentKey(treeId)) ?? '[]');
        return Array.isArray(list) ? list.filter((x): x is PersonId => typeof x === 'string') : [];
    } catch { return []; }
}

function rememberRoot(treeId: string, id: PersonId): void {
    try {
        localStorage.setItem(rootKey(treeId), id);
        const recent = [id, ...readRecent(treeId).filter(x => x !== id)].slice(0, MAX_RECENT);
        localStorage.setItem(recentKey(treeId), JSON.stringify(recent));
    } catch { /* not kept */ }
}

const realPerson = (data: StromData, id: string | null | undefined): Person | null => {
    const p = id ? data.persons[id as PersonId] : undefined;
    return p && !p.isPlaceholder ? p : null;
};

/**
 * The person a tree that is not open would start with (its default person
 * setting, as `DataManager.getStartupFocus` reads it, else the first person).
 */
function startupFocusOf(data: StromData): PersonId | null {
    const setting = data.defaultPersonId;
    const chosen = setting === LAST_FOCUSED ? data.lastFocusPersonId : setting;
    const found = realPerson(data, chosen);
    if (found) return found.id;
    return Object.values(data.persons).find(p => !p.isPlaceholder)?.id ?? null;
}

/** One cached computation of the open dialog. */
function cached<T>(section: string, rooted: boolean, compute: () => T): T {
    const st = state!;
    const key = `${section}|${st.treeId}|${rooted ? st.rootId ?? '' : ''}|${revision}`;
    if (cache.has(key)) return cache.get(key) as T;
    const value = compute();
    cache.set(key, value);
    return value;
}

// What the sections count over the whole tree, each once: a large tree works them out one at a time (sectionPieces).
const birthBounds = (data: StromData): Map<string, number> => cached('bounds', false, () => inferBirthUpperBounds(data));
const components = (data: StromData): ReturnType<typeof findComponents> => cached('components', false, () => findComponents(data));
const completenessOf = (data: StromData): ReturnType<typeof computeCompleteness> => cached('completeness', false, () => computeCompleteness(data));
const withoutSource = (data: StromData): number => cached('noSource', false, () => computeEvidenceGaps(data).noSource.length);

/** Is a computation of the whole tree (not of its root) done already? */
const isCached = (section: string): boolean => cache.has(`${section}|${state!.treeId}||${revision}`);

const capitalize = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** "62 %", "5 %", "0,2 %", "< 0,1 %" (percentNumber: the one format of the overview). */
function percentText(part: number, whole: number): string {
    return strings.treeOverview.percent(percentNumber(part, whole, getCurrentLanguage()));
}

/** A generation label split into its faint number and the name ("4." + "generace předků", "5" + "3rd great-…"). */
function generationCell(n: number, esc: (s: string) => string): string {
    const label = ancestorGenerationLabel(n, getCurrentLanguage());
    const prefix = `${n}. `;
    if (label.startsWith(prefix)) {
        return `<span class="tov-gen-n">${n}.</span> ${esc(label.slice(prefix.length))}`;
    }
    return `<span class="tov-gen-n">${n}</span> ${esc(label)}`;
}

/** A grandparent's years: "1801–1870", "* 1801", "† 1870" or "". */
function lifeYears(p: Person): string {
    const b = birthYearOf(p);
    const d = yearOf(deathDateOf(p));
    const born = b ? `${b.approx ? '~' : ''}${b.year}` : '';
    if (born && d !== null) return `${born}–${d}`;
    if (born) return `* ${born}`;
    if (d !== null) return `† ${d}`;
    return '';
}

/** A rememberer's years: "1929–2001", "* 1934, death unknown", "† 2001". */
function remembererYears(r: Rememberer): string {
    const born = r.birthYear ? `${r.birthYear.approx ? '~' : ''}${r.birthYear.year}` : '';
    if (born && r.deathYear !== null) return `${born}–${r.deathYear}`;
    if (born) return strings.treeOverview.remBornDeathUnknown(born);
    return r.deathYear !== null ? `† ${r.deathYear}` : '';
}

/** A section's content and its closed-state summary (both HTML, escaped). */
interface SectionContent {
    body: string;
    summary: string;
}

/** Run on an idle callback (fallback: a 50 ms timeout). */
function whenIdle(run: () => void): void {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
    if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(run, { timeout: 1000 });
    else setTimeout(run, 50);
}

/** A number in the UI language ("3,4" in Czech). */
function localNumber(n: number, digits = 0): string {
    return n.toLocaleString(getCurrentLanguage(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Bytes as "14,2 MB" or "640 kB". */
function sizeText(bytes: number): string {
    const mb = bytes / (1024 * 1024);
    if (mb >= 1) return `${localNumber(mb, 1)}\u00a0MB`;
    return `${localNumber(Math.max(1, Math.round(bytes / 1024)))}\u00a0kB`;
}

/** Bar width for `part` of `whole` as a CSS percentage. */
const barWidth = (part: number, whole: number): string => `${whole > 0 ? Math.min(100, (part / whole) * 100).toFixed(2) : '0'}%`;

interface LifeData {
    summary: DeathAgeSummary;
    periods: PeriodMedian[];
}

interface TimeData {
    men: number;
    women: number;
    unknown: number;
    living: number;
    deceased: number;
    /** Children per couple by generation relative to the chosen person (null: no person). */
    children: GenerationChildren[] | null;
}

interface QualityData {
    validation: ValidationResult;
    completeness: Completeness;
    deceased: number;
    deceasedWithDeathDate: number;
    photos: number;
    photoBytes: number;
    events: number;
    sources: number;
    attachments: number;
    attachmentBytes: number;
    /** Real persons, and those without a source (the whole tree; the header's share is the rest). */
    persons: number;
    noSource: number;
    unions: number;
    parts: { name: string; count: number }[];
    orphanPlaces: number;
}

interface HighlightsData {
    stats: FamilyStats;
    avgChildren: number | null;
    anniversaries: Anniversary[];
    /** The tree's houses (spec 145 T9 §2); null in a tree without one. */
    houses: OverviewHouses | null;
}

/** The houses line of the Highlights: their number, those with history, the house one family held longest. */
export interface OverviewHouses {
    count: number;
    withHistory: number;
    longest?: { id: HouseId; title: string; years: number };
}

/** The houses line's numbers (spec 145 T9 §2) from the whole tree's houses; null without a house. */
export function overviewHouses(houses: readonly TreeHouse[]): OverviewHouses | null {
    if (houses.length === 0) return null;
    let longest: OverviewHouses['longest'];
    for (const h of houses) {
        if (h.familyYears !== undefined && h.familyYears > 0 && (!longest || h.familyYears > longest.years)) {
            longest = { id: h.id, title: houseTitle(h), years: h.familyYears };
        }
    }
    return { count: houses.length, withHistory: houses.filter(h => h.overThreshold).length, ...(longest ? { longest } : {}) };
}

/** A family line's houses fact (spec 145 T9 §6): see `treeOverviewRodHousesHtml`. */
export function rodHousesFactHtml(data: StromData, rod: Rod, houses: readonly TreeHouse[], viewMode: boolean, esc: (s: string) => string): string {
    const r = strings.treeOverview.rods;
    const { count, main } = rodHouses(data, rod, houses);
    if (count === 0) return '';
    const n = esc(r.housesValue(count));
    const number = viewMode ? n
        : `<button type="button" class="tov-link" data-tov="stats" data-topic="houses" data-rod="${esc(rod.id)}">${n}</button>`;
    const top = main[0];
    if (!top) return number;
    const years = top.from === undefined ? '' : top.from === top.to ? String(top.from) : `${top.from}–${top.to}`;
    const mark = '\u0000';
    const link = `<button type="button" class="tov-link" data-tov="house" data-id="${esc(top.house.id)}">${esc(houseTitle(top.house))}</button>`;
    return `${number} · ${esc(r.mainHouse(mark, years)).replace(mark, link)}`;
}

/**
 * The houses line (spec 145 T9 §2): "Houses: 12, 5 with history · longest one
 * family: <house>, 142 years"; each part opens the Houses window or the house.
 */
export function overviewHousesLineHtml(h: OverviewHouses, esc: (s: string) => string): string {
    const t = strings.treeOverview;
    const parts = [`<button type="button" class="tov-link" data-tov="houses">${esc(t.housesCount(h.count))}</button>`];
    if (h.withHistory > 0) parts.push(`, <button type="button" class="tov-link" data-tov="houses-history">${esc(t.housesHistory(h.withHistory))}</button>`);
    if (h.longest) {
        const mark = '\u0000';
        const link = `<button type="button" class="tov-link" data-tov="house" data-id="${esc(h.longest.id)}">${esc(h.longest.title)}</button>`;
        parts.push(` <span class="ds-sep" aria-hidden="true">·</span> ${esc(t.housesLongest(mark, h.longest.years)).replace(mark, link)}`);
    }
    return `<p class="ds-line">${parts.join('')}</p>`;
}

interface FocusData {
    cards: FocusCard[];
    topErrorType: string | null;
}

interface AncestorData {
    overview: AncestorOverview | null;
    lines: GrandparentLine[];
    lineEnds: PersonId[];
}

/**
 * What a Consistency finding is about, after its type: the godparent or the place (without it the line says
 * "a godparent keeps turning up" and never which one), the house (spec 145 T9), a number without a town
 * by its fact ("Residence 1851: čp. 27"); '' for the others.
 */
export function consistencyFindingSubject(issue: Pick<ValidationIssue, 'type' | 'subject'>): string {
    const t = strings.treeOverview;
    if (!issue.subject) return '';
    switch (issue.type) {
        case 'recurringGodparent': return t.findingGodparent(issue.subject);
        case 'placeSpelling': return t.findingPlace(issue.subject);
        case 'houseNumbersOverlap':
        case 'houseNoLocation': return t.findingHouse(issue.subject);
        case 'houseNumberNoTown': return issue.subject;
        default: return '';
    }
}

export const treeOverviewMethods = uiModule({
    /**
     * Open the overview of a tree (the active one or another, read only).
     * `section` expands that section, `scroll` brings it into view.
     */
    async showTreeOverview(treeId: string, opts: TreeOverviewOptions = {}): Promise<void> {
        const meta = TreeManager.getTreeMetadata(treeId as TreeId);
        const active = TreeManager.getActiveTreeId() === treeId;
        const data = active ? DataManager.getData() : await TreeManager.getTreeData(treeId as TreeId);
        if (!meta || !data) return;
        this.listenForOverviewChanges();
        this.closeTreeOverview();
        if (opts.parent) {
            this.closeDialogById(opts.parent);
            returnParent = opts.parent;
        }

        const focusId = active
            ? realPerson(data, TreeRenderer.getFocusPersonId())?.id ?? null
            : startupFocusOf(data);
        const stored = realPerson(data, readString(rootKey(treeId)))?.id ?? null;
        state = {
            treeId, treeName: meta.name, data, active, research: !!meta.research,
            rootId: stored ?? focusId, focusId,
        };

        const open = readOpen();
        if (opts.section && !open.has(opts.section)) {
            open.add(opts.section);
            writeOpen(open);
        }

        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = OVERLAY_ID;
        overlay.innerHTML = this.treeOverviewShellHtml(overviewHeader(data), open);
        document.body.appendChild(overlay);
        watchTitlebarHeight(overlay);
        overlay.addEventListener('mousedown', (e) => {
            if (e.target === overlay) this.dismissTreeOverview();
        });
        overlay.addEventListener('click', (e) => this.onTreeOverviewClick(e));
        overlay.addEventListener('input', (e) => {
            const el = e.target;
            if (el instanceof HTMLInputElement && el.classList.contains('tov-rod-search')) this.onTreeOverviewRodSearch(el);
        });
        this.clearDialogStack();
        this.pushDialog(OVERLAY_ID);

        this.fillTreeOverviewSections(open);
        if (opts.section && opts.scroll) {
            scrollTarget = opts.section;
            const stop = (): void => { scrollTarget = null; rodScrollTo = null; };
            const scroller = overlay.querySelector<HTMLElement>('.tov-scroll');
            for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const) {
                (type === 'keydown' ? overlay : scroller)?.addEventListener(type, stop, { once: true, passive: true });
            }
            this.scrollTreeOverviewToTarget();
        }
        overlay.querySelector<HTMLElement>('.tov-close')?.focus({ preventScroll: true });
    },

    /** Bring the section the overview was opened at right under the dialog's header. */
    scrollTreeOverviewToTarget(): void {
        if (!scrollTarget) return;
        const sec = document.querySelector<HTMLElement>(`#${OVERLAY_ID} .tov-sec[data-section="${scrollTarget}"]`);
        // Opened at one lineage: its row (or its place among the small families).
        const rod = scrollTarget === 'rods' && rodScrollTo
            ? sec?.querySelector<HTMLElement>(`[data-rod="${CSS.escape(rodScrollTo)}"]`) : null;
        if (rod) scrollBelowHeader(rod);
        else if (sec) scrollBelowHeader(sec);
    },

    /** The focus bar's person count: the overview of the open tree. */
    showActiveTreeOverview(): void {
        const id = TreeManager.getActiveTreeId();
        if (id) void this.showTreeOverview(id);
    },

    /** Close the overview (its scroll position is kept for "Back to overview"). */
    closeTreeOverview(): void {
        closePopover?.();
        const overlay = document.getElementById(OVERLAY_ID);
        if (overlay) {
            const scroller = overlay.querySelector<HTMLElement>('.tov-scroll');
            if (state && scroller) scrollMemory.set(state.treeId, scroller.scrollTop);
            overlay.remove();
        }
        titlebarObserver?.disconnect();
        titlebarObserver = null;
        this.dialogStack = this.dialogStack.filter(id => id !== OVERLAY_ID);
        idleRun++;
        returnParent = null;
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = null;
        refreshPending = false;
        scrollTarget = null;
        rodScrollTo = null;
    },

    /** A plain close (×, Escape, backdrop): back to the dialog it was opened from, if any. */
    dismissTreeOverview(): void {
        const parent = returnParent;
        this.closeTreeOverview();
        if (parent) {
            this.clearDialogStack();
            this.pushDialog(parent);
            this.openDialogById(parent);
        }
    },

    /** Escape on the overview: the person popover first, then an open question field. True when it closed something. */
    closeTreeOverviewPopover(): boolean {
        if (closePopover) {
            closePopover();
            return true;
        }
        const row = document.querySelector<HTMLElement>(`#${OVERLAY_ID} .tov-rem-row.is-editing`);
        if (!row) return false;
        this.closeTreeOverviewQuestion(row);
        return true;
    },

    isTreeOverviewOpen(): boolean {
        return !!document.getElementById(OVERLAY_ID);
    },

    listenForOverviewChanges(): void {
        if (listening) return;
        listening = true;
        const bump = (): void => {
            revision++;
            cache.clear();
        };
        // An edit or an undo of the open tree (strom:user-change) and a load
        // or import into it (strom:data-changed): the numbers move on, and an
        // open overview of that tree is refreshed once the edits settle.
        const changed = (treeId: string | null | undefined): void => {
            bump();
            if (!state || !state.active || !this.isTreeOverviewOpen()) return;
            if ((treeId ?? TreeManager.getActiveTreeId()) !== state.treeId) return;
            if (refreshTimer) clearTimeout(refreshTimer);
            refreshTimer = setTimeout(() => {
                refreshTimer = null;
                this.refreshTreeOverview();
            }, REFRESH_DELAY_MS);
        };
        window.addEventListener('strom:user-change', (e) => changed((e as CustomEvent<{ treeId?: string }>).detail?.treeId));
        window.addEventListener('strom:data-changed', () => changed(null));
        window.addEventListener('strom:tree-switched', bump);
        // A finding marked "not an error" or restored (also by the research).
        window.addEventListener(QUALITY_CHANGED_EVENT, () => changed(null));
    },

    /**
     * Show the open tree's current data in the open overview: the header
     * numbers, the chosen person (another one when the chosen person was
     * deleted) and every section computed so far — open ones at once, closed
     * ones again on the idle callbacks — keeping the scroll position, the
     * expanded parts (sections, Ancestors › Ask the family) and the keyboard
     * focus (back on the element with the same `data-key`, else on the head
     * of its section). Waits while a question is being edited (the editor
     * would be lost).
     */
    refreshTreeOverview(): void {
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = null;
        const overlay = document.getElementById(OVERLAY_ID);
        const st = state;
        if (!overlay || !st || !st.active) return;
        if (overlay.querySelector('.tov-rem-editor')) {
            refreshPending = true;
            return;
        }
        refreshPending = false;
        closePopover?.();
        const focused = document.activeElement instanceof HTMLElement && overlay.contains(document.activeElement)
            ? document.activeElement : null;
        const focusKey = focused?.dataset.key ?? null;
        const focusSection = focused?.closest<HTMLElement>('.tov-sec')?.dataset.section ?? null;
        const restoreFocus = (): void => {
            if (!focused || (focused.isConnected && overlay.contains(focused))) return;
            const again = (focusKey ? overlay.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`) : null)
                ?? (focusSection ? overlay.querySelector<HTMLElement>(`#tov-head-${focusSection}`) : null)
                ?? overlay.querySelector<HTMLElement>('.tov-close');
            again?.focus({ preventScroll: true });
        };
        revision++;
        cache.clear();
        st.data = DataManager.getData();
        if (st.focusId && !realPerson(st.data, st.focusId)) st.focusId = null;
        if (!realPerson(st.data, st.rootId)) st.rootId = st.focusId ?? realPerson(st.data, TreeRenderer.getFocusPersonId())?.id ?? null;
        // What was in sight stays there, whatever an import brings above it.
        const putScrollBack = holdScrollPlace(overlay, '.tov-scroll');
        const header = overviewHeader(st.data);
        const nums = overlay.querySelector<HTMLElement>('.tov-nums');
        if (!nums || header.persons === 0) {
            // Emptied, or no longer empty: the frame itself changes.
            overlay.innerHTML = this.treeOverviewShellHtml(header, readOpen());
            watchTitlebarHeight(overlay);
            this.fillTreeOverviewSections(readOpen());
            restoreFocus();
            putScrollBack();
            return;
        }
        nums.innerHTML = this.treeOverviewNumsHtml(header);
        const root = overlay.querySelector<HTMLElement>('.tov-root');
        if (root) root.innerHTML = this.treeOverviewRootHtml();
        for (const id of shownSections(ALL_SECTIONS)) {
            const sec = overlay.querySelector<HTMLElement>(`.tov-sec[data-section="${id}"]`);
            if (!sec || sec.dataset.fill === undefined) continue;
            const isOpen = sec.querySelector('.tov-sec-head')?.getAttribute('aria-expanded') === 'true';
            if (isOpen || EAGER_SECTIONS.includes(id)) {
                this.fillTreeOverviewSection(id, true);
            } else {
                delete sec.dataset.fill;
                sec.dataset.ready = 'false';
                const sum = sec.querySelector<HTMLElement>('.tov-sum');
                if (sum) sum.textContent = '';
            }
        }
        restoreFocus();
        putScrollBack();
        this.startTreeOverviewIdle();
    },

    /** The dialog frame: header (title, numbers, read-only banner, person), sections, footer. */
    treeOverviewShellHtml(header: OverviewHeader, open: ReadonlySet<SectionId>): string {
        const st = state!;
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        // "Research ›" (spec 057 §7.5): in the head of "Where to focus", else (no such section) in the dialog's head.
        const research = this.treeOverviewResearchLinkHtml();
        const titleBar = `
            <div class="tov-titlebar">
                <h2 class="tov-title" id="tov-title">${esc(t.title(st.treeName))}</h2>
                ${header.persons === 0 ? research : ''}<button type="button" class="tov-close" data-tov="close" data-key="close" aria-label="${esc(t.close)}" title="${esc(t.close)}">&times;</button>
            </div>`;
        if (header.persons === 0) {
            return `
            <div class="modal tov tov--empty" role="dialog" aria-modal="true" aria-labelledby="tov-title" data-dialog-kind="info" data-skeleton="skip">
                <div class="tov-scroll">
                    <div class="tov-head">${titleBar}</div>
                    <p class="tov-empty">${esc(t.empty)}</p>
                </div>
                <div class="tov-foot"><button type="button" class="secondary" data-tov="close" data-key="foot-close">${esc(t.close)}</button></div>
            </div>`;
        }
        // The whole tree's pages (spec 026 P3 §3.2): the window at the tree's introduction (its tree opened first).
        const pagesBtn = `<button type="button" class="tov-btn tov-pages" data-tov="tree-pages" data-key="tree-pages">${esc(strings.familyPages.treePages)}</button>`;
        const nums = this.treeOverviewNumsHtml(header);
        const banner = st.active ? '' : `
            <div class="tov-inactive" role="note">
                <span class="tov-inactive-text">${esc(t.inactive)}</span>
                <button type="button" class="secondary tov-open-tree" data-tov="open-tree" data-key="open-tree">${esc(t.openTree)}</button>
            </div>`;
        const sections = shownSections(ALL_SECTIONS).map(id => this.treeOverviewSectionHtml(id, open.has(id))).join('');
        return `
            <div class="modal tov" role="dialog" aria-modal="true" aria-labelledby="tov-title" data-dialog-kind="info" data-skeleton="skip">
                <div class="tov-scroll">
                    <div class="tov-head">
                        ${titleBar.replace('<button type="button" class="tov-close"', `${pagesBtn}<button type="button" class="tov-close"`)}
                        <div class="tov-nums">${nums}</div>
                        ${banner}
                        <div class="tov-root">${this.treeOverviewRootHtml()}</div>
                    </div>
                    <div class="tov-sections">${sections}</div>
                </div>
                <div class="tov-foot"><button type="button" class="secondary" data-tov="close" data-key="foot-close">${esc(t.close)}</button></div>
            </div>`;
    },

    /** The header numbers: people · generations · year span · with a source. */
    treeOverviewNumsHtml(header: OverviewHeader): string {
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const num = (value: string, label: string, cls = ''): string =>
            `<span class="tov-num${cls}"><strong>${esc(value)}</strong>${label ? ` ${label}` : ''}</span>`;
        return [
            num(String(header.persons), esc(t.numPersons(header.persons))),
            num(String(header.generations),
                `<span class="tov-gen-long">${esc(t.numGenerations(header.generations))}</span><span class="tov-gen-short">${esc(t.numGenerationsShort)}</span>`),
            header.yearSpan ? num(`${header.yearSpan.first}–${header.yearSpan.last}`, '') : '',
            num(percentText(header.withSource, header.persons), esc(t.numWithSource)),
        ].filter(Boolean).join('<span class="tov-num-sep" aria-hidden="true"> · </span>');
    },

    /** "Ancestors of: [name ▾]  ◉ section is calculated from this person". */
    treeOverviewRootHtml(): string {
        const st = state!;
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const root = realPerson(st.data, st.rootId);
        const name = root ? shownName(root) : t.notSelected;
        return `
            <span class="tov-root-label" id="tov-root-label">${esc(t.rootLabel)}</span>
            <button type="button" class="tov-root-btn${root ? '' : ' tov-root-btn--none'}" data-tov="pick" data-key="root"
                aria-haspopup="listbox" aria-expanded="false" aria-describedby="tov-root-label">
                <span class="tov-root-name">${esc(name)}</span><span class="tov-root-caret" aria-hidden="true">▾</span>
            </button>
            <span class="tov-root-hint"><span aria-hidden="true">◉</span> ${esc(t.rootHint)}</span>`;
    },

    /**
     * "Research ›" (spec 057 §7.5): the open tree's research has an overview
     * (followed or not); it closes this dialog and opens it. '' otherwise
     * (no research, or another tree's overview).
     */
    treeOverviewResearchLinkHtml(): string {
        const st = state;
        if (!st?.active || !st.research || !this.canOpenResearchOverview()) return '';
        const text = strings.live.researchLink;
        return `<button type="button" class="tov-research-link" data-tov="research-overview" data-key="research-link">${this.escapeHtml(text)}</button>`;
    },

    treeOverviewSectionHtml(id: SectionId, open: boolean): string {
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const mark = ROOTED.has(id)
            ? `<span class="tov-mark" title="${esc(t.rootMark)}" aria-label="${esc(t.rootMark)}">◉</span>`
            : '';
        const link = id === 'focus' ? this.treeOverviewResearchLinkHtml() : '';
        return `
            <section class="tov-sec" data-section="${id}">
                <h3 class="tov-sec-h${link ? ' tov-sec-h--link' : ''}">
                    <button type="button" class="tov-sec-head" data-tov="toggle" data-key="sec-${id}" aria-expanded="${open}"
                        aria-controls="tov-body-${id}" id="tov-head-${id}">
                        <span class="tov-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
                        <span class="tov-sec-title">${esc(t.sections[id])}</span>${mark}
                        <span class="tov-sum"></span>
                    </button>${link}
                </h3>
                <div class="tov-sec-body" id="tov-body-${id}" role="region" aria-labelledby="tov-head-${id}"${open ? '' : ' hidden'}></div>
            </section>`;
    },

    /**
     * On open: fill "Where to focus", "Ancestors" and every other section
     * that is open, then the remaining ones on idle callbacks.
     */
    fillTreeOverviewSections(open: ReadonlySet<SectionId>): void {
        for (const id of shownSections(ALL_SECTIONS)) {
            if (EAGER_SECTIONS.includes(id) || open.has(id)) this.fillTreeOverviewSection(id);
        }
        this.startTreeOverviewIdle();
    },

    /**
     * Compute the sections not computed yet on idle callbacks, one per
     * callback (life → time → quality → highlights), so their summaries
     * appear without expanding them. Stops when the dialog closes.
     */
    startTreeOverviewIdle(): void {
        const run = ++idleRun;
        const step = (): void => {
            if (run !== idleRun || !state) return;
            const overlay = document.getElementById(OVERLAY_ID);
            if (!overlay) return;
            const next = shownSections(IDLE_SECTIONS).find(id =>
                overlay.querySelector<HTMLElement>(`.tov-sec[data-section="${id}"]`)?.dataset.fill === undefined);
            if (!next) return;
            // A large tree: one piece of the section's counting at a time, the page let go between them.
            const piece = this.treeOverviewPieces(next).shift();
            if (piece) piece(); else this.fillTreeOverviewSection(next, true);
            whenIdle(step);
        };
        whenIdle(step);
    },

    /** The pieces a section of a large tree is counted from that are not counted yet (a small tree: none, it is counted at once). */
    treeOverviewPieces(id: SectionId): (() => void)[] {
        const st = state!;
        if (Object.keys(st.data.persons).length < READ_IN_PARTS_FROM) return [];
        const pieces: [string, () => unknown][] = id === 'life' ? [['life', () => this.treeOverviewLifeData()]]
            : id === 'time' ? [['bounds', () => birthBounds(st.data)], ['familyStats', () => this.treeOverviewFamilyStats()]]
            : id === 'quality' ? [
                ['bounds', () => birthBounds(st.data)], ['components', () => components(imageLoads.view(st.data))],
                ['completeness', () => completenessOf(imageLoads.view(st.data))], ['noSource', () => withoutSource(imageLoads.view(st.data))],
            ]
            : id === 'highlights' ? [['familyStats', () => this.treeOverviewFamilyStats()], ['houses', () => this.treeOverviewHouses()]]
            : [];
        return pieces.filter(([key]) => !isCached(key)).map(([, run]) => () => void run());
    },

    /** One section's content and summary. */
    treeOverviewSectionContent(id: SectionId): SectionContent {
        switch (id) {
            case 'focus': return this.treeOverviewFocusHtml();
            case 'ancestors': return this.treeOverviewAncestorsHtml();
            case 'rods': return this.treeOverviewRodsHtml();
            case 'life': return this.treeOverviewLifeHtml();
            case 'time': return this.treeOverviewTimeHtml();
            case 'quality': return this.treeOverviewQualityHtml();
            case 'highlights': return this.treeOverviewHighlightsHtml();
        }
    },

    /**
     * Fill one section: "Calculating…" (visible after 120 ms) while the
     * result is computed after the next frame, then the content and summary.
     * `now` (the idle callbacks): compute right away, without the indicator.
     */
    fillTreeOverviewSection(id: SectionId, now = false): void {
        const overlay = document.getElementById(OVERLAY_ID);
        const sec = overlay?.querySelector<HTMLElement>(`.tov-sec[data-section="${id}"]`);
        const body = sec?.querySelector<HTMLElement>('.tov-sec-body');
        const sum = sec?.querySelector<HTMLElement>('.tov-sum');
        if (!sec || !body || !sum || !state) return;
        const token = `${state.treeId}|${state.rootId ?? ''}|${revision}|${Date.now()}`;
        sec.dataset.fill = token;
        if (now) {
            const content = this.treeOverviewSectionContent(id);
            body.innerHTML = content.body;
            stampFocusKeys(body, id);
            sum.innerHTML = content.summary;
            body.removeAttribute('aria-busy');
            sec.dataset.ready = 'true';
            return;
        }
        sum.textContent = '';
        body.setAttribute('aria-busy', 'true');
        body.innerHTML = `
            <div class="tov-busy" role="status">
                <span class="tov-busy-text">${this.escapeHtml(strings.treeOverview.calculating)}</span>
                <span class="tov-busy-bar"></span><span class="tov-busy-bar"></span><span class="tov-busy-bar"></span>
            </div>`;
        const start = performance.now();
        const run = (): void => {
            if (sec.dataset.fill !== token || !state) return;
            const piece = this.treeOverviewPieces(id).shift();
            if (piece) {
                piece();
                setTimeout(run, 0);
                return;
            }
            const html = this.treeOverviewSectionContent(id);
            const elapsed = performance.now() - start;
            const wait = elapsed >= BUSY_DELAY_MS ? Math.max(0, BUSY_DELAY_MS + BUSY_MIN_MS - elapsed) : 0;
            const show = (): void => {
                if (sec.dataset.fill !== token) return;
                body.innerHTML = html.body;
                stampFocusKeys(body, id);
                sum.innerHTML = html.summary;
                body.removeAttribute('aria-busy');
                sec.dataset.ready = 'true';
                this.scrollTreeOverviewToTarget();
            };
            if (wait > 0) setTimeout(show, wait);
            else show();
        };
        sec.dataset.ready = 'false';
        requestAnimationFrame(() => setTimeout(run, 0));
    },

    /**
     * The findings the validation dialog shows (the same counts): those
     * marked "not an error" and those the dialog sets aside left out.
     */
    treeOverviewValidation(): ValidationResult {
        return cached('validation', false, () => {
            const st = state!;
            const { issues } = this.healthErrorsShown(checkTree(st.data), st.data, st.treeId);
            const { errors, warnings, traces } = validationCounts(issues);
            return { valid: errors === 0, issues, stats: { errors, warnings, infos: traces } };
        });
    },

    treeOverviewAncestorData(): AncestorData {
        return cached('ancestors', true, () => {
            const st = state!;
            if (!st.rootId) return { overview: null, lines: [], lineEnds: [] };
            return {
                overview: ancestorGenerations(st.data, st.rootId),
                lines: grandparentLines(st.data, st.rootId),
                lineEnds: lineEndIds(st.data, st.rootId),
            };
        });
    },

    treeOverviewFocusData(): FocusData {
        return cached('focus', true, () => {
            const st = state!;
            const validation = this.treeOverviewValidation();
            const counts = new Map<string, number>();
            for (const issue of validation.issues) {
                if (issue.severity === 'error') counts.set(issue.type, (counts.get(issue.type) ?? 0) + 1);
            }
            let topErrorType: string | null = null;
            for (const [type, n] of counts) if (!topErrorType || n > counts.get(topErrorType)!) topErrorType = type;
            const anc = this.treeOverviewAncestorData().overview;
            const cards = selectFocusCards({
                validationErrors: validation.stats.errors,
                generations: anc?.generations ?? [],
                ancestorBirthsNoSource: anc ? focusBirthNoSource(anc) : [],
                rememberers: remembererDeathGaps(this.treeOverviewRemembererData()),
                researchWaiting: st.active && st.research ? this.researchWaitingCount() : undefined,
            });
            return { cards, topErrorType };
        });
    },

    /** A button that changes data: disabled with the hint outside the open tree. */
    treeOverviewActionHtml(action: string, label: string, cls: string, attrs = ''): string {
        const st = state!;
        const esc = (s: string): string => this.escapeHtml(s);
        if (st.active) return `<button type="button" class="${cls}" data-tov="${action}" ${attrs}>${esc(label)}</button>`;
        const hint = strings.treeOverview.disabledHint;
        return `<span class="tov-disabled-wrap"><button type="button" class="${cls} is-disabled" data-tov="disabled" aria-disabled="true"
            title="${esc(hint)}" ${attrs}>${esc(label)}</button><span class="tov-disabled-hint" hidden>${esc(hint)}</span></span>`;
    },

    treeOverviewFocusHtml(): SectionContent {
        const st = state!;
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const { cards, topErrorType } = this.treeOverviewFocusData();
        if (cards.length === 0) return { body: `<p class="tov-good">${esc(t.goodShape)}</p>`, summary: esc(t.focusGood) };
        const show = st.active ? t.actShowInTree : t.openAndShow;
        const lang = getCurrentLanguage();
        const items = cards.map(card => {
            let text = '';
            let button = '';
            let error = false;
            switch (card.kind) {
                case 'validation':
                    error = true;
                    // The counts in their one form, the type as the report names it (spec 184 §1).
                    const vs = this.treeOverviewValidation().stats;
                    text = t.cardValidation(healthCountsText({ errors: vs.errors, warnings: vs.warnings, traces: vs.infos }), topErrorType ? translateValidationType(topErrorType) : '');
                    // Outside the open tree nothing can be fixed, but the details only read:
                    // "Validation details" instead of a disabled "Fix".
                    button = `<button type="button" class="tov-btn tov-btn--danger" data-tov="validation" data-busy="idle">${checkBtn(st.active ? t.actFix : t.actValidation)}</button>`;
                    break;
                case 'ancestorGap':
                    text = t.cardGap(capitalize(ancestorGenerationLabel(card.n, lang)), card.known, card.expected);
                    button = `<button type="button" class="tov-btn" data-tov="gap" data-n="${card.n}">${esc(show)}</button>`;
                    break;
                case 'birthNoSource':
                    text = t.cardBirth(card.count);
                    button = `<button type="button" class="tov-btn" data-tov="births">${esc(show)}</button>`;
                    break;
                case 'researchWaiting':
                    text = t.cardResearch(card.count);
                    button = `<button type="button" class="tov-btn" data-tov="research">${esc(t.actOpen)}</button>`;
                    break;
                case 'rememberers':
                    text = t.cardRememberers(card.count);
                    button = `<button type="button" class="tov-btn" data-tov="rememberers">${esc(t.actShow)}</button>`;
                    break;
            }
            return `
                <div class="tov-card${error ? ' tov-card--error' : ''}" data-card="${card.kind}">
                    <span class="tov-dot" aria-hidden="true"></span>
                    <span class="tov-card-text">${esc(text)}</span>
                    ${button}
                </div>`;
        }).join('');
        return { body: `<div class="tov-cards">${items}</div>`, summary: esc(t.focusSummary(cards.length)) };
    },

    treeOverviewAncestorsHtml(): SectionContent {
        const st = state!;
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const root = realPerson(st.data, st.rootId);
        if (!root) {
            return {
                body: `<div class="tov-need"><p>${esc(t.needPerson)}</p>
                    <button type="button" class="primary tov-btn-primary" data-tov="pick">${esc(t.choosePerson)}</button></div>`,
                summary: '',
            };
        }
        const { overview, lines, lineEnds } = this.treeOverviewAncestorData();
        const gens = overview?.generations ?? [];
        if (gens.length === 0) {
            return {
                body: `<p class="tov-muted">${esc(t.noParents(shownName(root)))}
                    <button type="button" class="tov-link" data-tov="pick">${esc(t.chooseOther)}</button></p>`,
                summary: esc(t.ancestorsNoParentsSummary),
            };
        }
        const rows = gens.map(g => ({ n: g.n, expected: g.expected, known: g.known, proven: g.proven }));
        for (let n = rows.length + 1; rows.length < MIN_ANCESTOR_ROWS; n++) rows.push({ n, expected: 2 ** n, known: 0, proven: 0 });
        const width = (part: number, whole: number): string => `${Math.min(100, (part / whole) * 100).toFixed(2)}%`;
        const table = rows.map(r => `
            <div class="tov-anc-row" data-n="${r.n}">
                <span class="tov-anc-name">${generationCell(r.n, esc)}</span>
                <span class="tov-bar" aria-hidden="true"><span class="tov-bar-known" style="width:${width(r.known, r.expected)}"></span><span class="tov-bar-doc" style="width:${width(r.proven, r.expected)}"></span></span>
                <span class="tov-anc-ratio">${r.known} / ${r.expected}</span>
                <span class="tov-anc-pct">${esc(percentText(r.known, r.expected))}</span>
                <span class="tov-anc-doc"><span class="tov-anc-doc-short">${esc(t.docShort)} </span>${r.proven}</span>
            </div>`).join('');
        const legend = `
            <div class="tov-anc-row tov-anc-legend" aria-hidden="true">
                <span class="tov-anc-name">${esc(t.colGeneration)}</span>
                <span class="tov-legend">
                    <span><i class="tov-key tov-key--known"></i>${esc(t.colKnown)}</span>
                    <span><i class="tov-key tov-key--doc"></i>${esc(t.colDocumented)}</span>
                    <span><i class="tov-key tov-key--exp"></i>${esc(t.colExpected)}</span>
                </span>
                <span class="tov-anc-ratio">${esc(t.colRatio)}</span>
                <span class="tov-anc-pct">%</span>
                <span class="tov-anc-doc">${esc(t.colDocumented)}</span>
            </div>`;
        // A research tree counts a graded birth as documented only when proven (K3.2).
        const docNote = st.research ? `<p class="tov-note tov-anc-note">${esc(t.docResearchNote)}</p>` : '';
        const collapse = overview && overview.pedigreeCollapse.length > 0
            ? `<p class="tov-collapse">${esc(t.collapse(overview.pedigreeCollapse.length))}</p>` : '';

        const tiles = lines.map(line => {
            const label = `<span class="tov-line-label">${esc(t.lineLabels[line.slot])}</span>`;
            const gp = realPerson(st.data, line.grandparentId);
            if (!gp || line.deepest === null || !line.personId) {
                return `<div class="tov-line" data-slot="${line.slot}">${label}<span class="tov-line-main tov-muted">${esc(t.lineUnknown)}</span></div>`;
            }
            const far = st.data.persons[line.personId];
            const year = line.year ? `, ${esc(t.lineBorn(`${line.year.approx ? '~' : ''}${line.year.year}`))}` : '';
            const via = far.id !== gp.id
                ? `<span class="tov-line-via">${esc(t.lineVia(shownName(gp), lifeYears(gp)))}</span>` : '';
            return `
                <div class="tov-line" data-slot="${line.slot}">
                    ${label}
                    <span class="tov-line-main"><strong>${esc(t.lineDepth(line.deepest))}</strong> · <button type="button" class="tov-link" data-tov="person" data-id="${esc(far.id)}">${esc(shownName(far))}</button>${year}</span>
                    ${via}
                </div>`;
        }).join('');
        const endsButton = lineEnds.length === 0 ? '' : st.active
            ? `<button type="button" class="tov-btn" data-tov="line-ends">${esc(t.lineEndsCount(lineEnds.length))}</button>`
            : `<span class="tov-lines-ends-label">${esc(t.hlLineEnds(lineEnds.length))}</span><button type="button" class="tov-btn" data-tov="line-ends">${esc(t.openAndShow)}</button>`;
        const body = `
            <div class="tov-anc">
                <div class="tov-anc-table">${legend}${table}</div>
                ${docNote}
                ${collapse}
            </div>
            <div class="tov-lines">
                <div class="tov-lines-head"><span class="tov-lines-title">${esc(t.linesTitle)}</span>${endsButton}</div>
                <div class="tov-lines-grid">${tiles}</div>
            </div>
            ${this.treeOverviewRemembererHtml()}`;
        const deepest = gens[gens.length - 1].n;
        return { body, summary: esc(t.ancestorsSummary(overview?.generationOf.size ?? 0, deepest)) };
    },

    /** Everyone within living memory of the chosen person (the list shows those with gaps). */
    treeOverviewRemembererData(): Rememberer[] {
        return cached('rememberers', true, () => {
            const st = state!;
            return st.rootId ? rememberers(st.data, st.rootId, new Date().getFullYear()) : [];
        });
    },

    /**
     * Ancestors › Ask the family: a collapsible block at the end of the
     * section (collapsed by default, remembered), the people who died in the
     * last 100 years with what is missing and the question for relatives.
     */
    treeOverviewRemembererHtml(): string {
        const st = state!;
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const all = this.treeOverviewRemembererData();
        const shown = new Set(remembererGaps(all));
        const list = all.filter(r => shown.has(r.id));
        const open = readRemembersOpen();
        const rows = list.map(r => {
            const p = st.data.persons[r.id];
            const relation = r.kind === 'ancestor'
                ? t.remRelation(r.path)
                : t.remRelation(r.path, { gender: p.gender, half: r.half });
            const meta = [remembererYears(r), relation].filter(Boolean).join(' \u00b7 ');
            const chips = r.missing.map(m => `<span class="tov-chip" data-missing="${m}">${esc(t.remFacts[m])}</span>`).join('');
            const question = r.question
                ? `<span class="tov-rem-q" title="${esc(r.question)}">${esc(t.remQuestion)} ${esc(r.question)}</span>` : '';
            const label = r.question ? t.remEdit : t.remAdd;
            return `
                <div class="tov-rem-row" data-id="${esc(r.id)}">
                    <div class="tov-rem-main">
                        <span class="tov-rem-who"><button type="button" class="tov-link" data-tov="person" data-id="${esc(r.id)}">${esc(shownName(p))}</button>
                            <span class="tov-rem-meta">${esc(meta)}</span></span>
                        <span class="tov-rem-miss">${esc(t.remMissing)}${chips}</span>
                        ${question}
                    </div>
                    ${this.treeOverviewActionHtml('rem-question', label, 'tov-btn tov-rem-btn', `data-id="${esc(r.id)}"`)}
                </div>`;
        }).join('');
        const content = list.length > 0
            ? `<p class="tov-rem-intro">${esc(t.remIntro)}</p><div class="tov-rem-list">${rows}</div>`
            : `<p class="tov-rem-empty">${esc(t.remEmpty)}</p>`;
        return `
            <div class="tov-rem" data-count="${list.length}">
                <h4 class="tov-rem-h">
                    <button type="button" class="tov-rem-head" data-tov="rem-toggle" aria-expanded="${open}" aria-controls="tov-rem-body">
                        <span class="tov-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
                        <span class="tov-rem-title">${esc(list.length > 0 ? t.remTitleCount(list.length) : t.remTitle)}</span>
                        <span class="tov-rem-aside">${esc(t.remAside)}</span>
                    </button>
                </h4>
                <div class="tov-rem-body" id="tov-rem-body"${open ? '' : ' hidden'}>${content}</div>
            </div>`;
    },

    /** Open or close Ancestors › Ask the family (remembered). */
    setTreeOverviewRemembersOpen(open: boolean): void {
        writeRemembersOpen(open);
        const box = document.querySelector<HTMLElement>(`#${OVERLAY_ID} .tov-rem`);
        const head = box?.querySelector<HTMLElement>('.tov-rem-head');
        const body = box?.querySelector<HTMLElement>('.tov-rem-body');
        if (!head || !body) return;
        head.setAttribute('aria-expanded', String(open));
        head.querySelector('.tov-chev')!.textContent = open ? '▾' : '▸';
        body.hidden = !open;
    },

    /** The "Where to focus" card: expand Ancestors › Ask the family and scroll to it. */
    showTreeOverviewRememberers(): void {
        const overlay = document.getElementById(OVERLAY_ID);
        const sec = overlay?.querySelector<HTMLElement>('.tov-sec[data-section="ancestors"]');
        if (!sec) return;
        if (sec.querySelector('.tov-sec-head')?.getAttribute('aria-expanded') !== 'true') this.toggleTreeOverviewSection('ancestors');
        if (!sec.querySelector('.tov-rem')) this.fillTreeOverviewSection('ancestors', true);
        this.setTreeOverviewRemembersOpen(true);
        const box = sec.querySelector<HTMLElement>('.tov-rem');
        if (box) scrollBelowHeader(box);
        box?.querySelector<HTMLElement>('.tov-rem-head')?.focus({ preventScroll: true });
    },

    /** "Add a question" / "Edit question": the field opens inside the row (one editor at a time). */
    openTreeOverviewQuestion(id: PersonId): void {
        if (!state?.active) return;
        const overlay = document.getElementById(OVERLAY_ID);
        const row = overlay?.querySelector<HTMLElement>(`.tov-rem-row[data-id="${CSS.escape(id)}"]`);
        const person = realPerson(state.data, id);
        if (!row || !person) return;
        if (row.querySelector('.tov-rem-editor')) return;
        overlay!.querySelectorAll<HTMLElement>('.tov-rem-row.is-editing').forEach(r => this.closeTreeOverviewQuestion(r, false));
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const fieldId = `tov-rem-field-${row.dataset.id}`;
        const editor = document.createElement('div');
        editor.className = 'tov-rem-editor';
        editor.innerHTML = `
            <label class="tov-rem-label" for="${esc(fieldId)}">${esc(t.remField)}</label>
            <textarea class="tov-rem-input" id="${esc(fieldId)}" rows="3">${esc(person.question ?? '')}</textarea>
            <div class="tov-rem-editor-actions">
                <button type="button" class="tov-btn tov-rem-cancel" data-tov="rem-cancel">${esc(t.remCancel)}</button>
                <button type="button" class="primary tov-btn-primary tov-rem-save" data-tov="rem-save">${esc(t.remSave)}</button>
            </div>`;
        row.classList.add('is-editing');
        row.appendChild(editor);
        const field = editor.querySelector<HTMLTextAreaElement>('textarea')!;
        field.addEventListener('keydown', (e) => {
            if ((e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
                e.preventDefault();
                this.saveTreeOverviewQuestion(row);
            }
        });
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
    },

    /** Close a row's question editor; `focus` puts the focus back on its button. A refresh postponed meanwhile runs now. */
    closeTreeOverviewQuestion(row: HTMLElement, focus = true): void {
        row.querySelector('.tov-rem-editor')?.remove();
        row.classList.remove('is-editing');
        if (focus) row.querySelector<HTMLElement>('.tov-rem-btn')?.focus({ preventScroll: true });
        if (refreshPending && !document.querySelector(`#${OVERLAY_ID} .tov-rem-editor`)) this.refreshTreeOverview();
    },

    /** "Save question": Person.question through the usual edit (undo, history, save); an empty field clears it. */
    saveTreeOverviewQuestion(row: HTMLElement): void {
        const st = state;
        const id = row.dataset.id as PersonId | undefined;
        const field = row.querySelector<HTMLTextAreaElement>('.tov-rem-input');
        if (!st?.active || !id || !field) return;
        const value = field.value.trim();
        const before = (DataManager.getPerson(id)?.question ?? '').trim();
        row.querySelector('.tov-rem-editor')?.remove();
        row.classList.remove('is-editing');
        if (value !== before) {
            DataManager.updatePerson(id, { question: value });
            TreeRenderer.render();
        }
        this.refreshTreeOverview();
        document.querySelector<HTMLElement>(`#${OVERLAY_ID} .tov-rem-row[data-id="${CSS.escape(id)}"] .tov-rem-btn`)
            ?.focus({ preventScroll: true });
    },

    treeOverviewRodsData(): RodsData {
        return cached('rods', false, () => {
            const st = state!;
            const { index, labels } = namedLineagesOf(st.data);
            const all = [...index.rods.values()];
            const year = new Date().getFullYear();
            const bounds = birthBounds(st.data);
            const living = new Map<RodId, number>();
            for (const rod of all) if (!rod.small) living.set(rod.id, rodLivingCount(rod, st.data, year, bounds));
            // A spouse who married in and has no parents recorded is shown with the
            // lineage she married into, not as a family of her own (otherFamilyRods).
            return {
                index, labels, living, generations: new Map(),
                big: all.filter(r => !r.small),
                small: otherFamilyRods(index),
            };
        });
    },

    /** A lineage's real members by generation (I = the founder's), computed once per revision. */
    treeOverviewRodGenerations(d: RodsData, id: RodId): PersonId[][] {
        let gens = d.generations.get(id);
        if (!gens) {
            gens = rodGenerations(d.index, id);
            d.generations.set(id, gens);
        }
        return gens;
    },

    /** "asi 1702–1771", "1744", "† 1801" or "" (a member or spouse in the detail). */
    treeOverviewRodYears(p: Person): string {
        const b = birthYearOf(p);
        const d = yearOf(deathDateOf(p));
        const born = b ? (b.approx ? strings.treeOverview.rods.approx(b.year) : String(b.year)) : '';
        if (born && d !== null) return `${born}–${d}`;
        if (born) return born;
        return d !== null ? `† ${d}` : '';
    },

    /** The founder's year and place: "asi 1702, Čapkov", "1745", "nejstarší známý, Čapkov". */
    treeOverviewRodFounderFacts(rod: Rod, data: StromData): string {
        const r = strings.treeOverview.rods;
        const founder = data.persons[rod.founderId];
        const year = rod.founderYear != null
            ? (rod.founderYearApprox ? r.approx(rod.founderYear) : String(rod.founderYear))
            : r.oldestKnown(founder?.gender ?? 'unknown');
        return [year, founder ? founderPlace(founder) : null].filter(Boolean).join(', ');
    },

    /** "48 členů · 17 přivdaných · 8 generací · 3 žijící" (married in and living only when there are some). */
    treeOverviewRodCounts(d: RodsData, rod: Rod): string {
        const r = strings.treeOverview.rods;
        const gens = this.treeOverviewRodGenerations(d, rod.id).length;
        const living = d.living.get(rod.id) ?? 0;
        return [
            r.members(rod.realMemberCount),
            rod.realSpouseCount > 0 ? r.marriedIn(rod.realSpouseCount) : '',
            r.generations(gens),
            living > 0 ? r.living(living) : '',
        ].filter(Boolean).join(' · ');
    },

    /** The lineage of the person the rooted sections are calculated from (its ◉), or null. */
    treeOverviewRootRod(d: RodsData): { id: RodId; title: string } | null {
        const st = state!;
        const root = realPerson(st.data, st.rootId);
        const id = root ? rodOf(d.index, root.id) : null;
        return root && id ? { id, title: strings.treeOverview.rods.rootMark(shownName(root)) } : null;
    },

    treeOverviewRodMarkHtml(title: string): string {
        const esc = (s: string): string => this.escapeHtml(s);
        return `<span class="tov-rod-mark" title="${esc(title)}"><span aria-hidden="true">◉</span><span class="tov-rod-sr">${esc(title)}</span></span>`;
    },

    /**
     * Family lines (spec 1031 §1): a row per lineage over the small threshold
     * (label, period, founder, counts, the period bar), one detail open at a
     * time, "Other families" folded under them. One lineage: its detail at
     * once; only small ones: their grid at once; none: what makes a lineage.
     */
    treeOverviewRodsHtml(): SectionContent {
        const st = state!;
        const t = strings.treeOverview;
        const r = t.rods;
        const esc = (s: string): string => this.escapeHtml(s);
        const d = this.treeOverviewRodsData();
        const ui = rodsUiOf(st.treeId);
        if (ui.target) {
            if (d.big.some(x => x.id === ui.target)) {
                if (ui.open !== ui.target) openRodDetail(ui, ui.target);
                ui.query = '';
            } else if (d.small.some(x => x.id === ui.target)) {
                ui.smallOpen = true;
                ui.marked = ui.target;
            }
            rodScrollTo = ui.target;
            ui.target = null;
        }
        if (d.big.length === 0 && d.small.length === 0) {
            return { body: `<p class="tov-muted tov-rod-none">${esc(r.none)}</p>`, summary: esc(r.summaryNone) };
        }
        const label = (id: RodId): string => d.labels.get(id) ?? '';
        const sort = readRodsSort();
        const sortSeg = d.big.length < 2 ? '' : `
            <div class="tov-rod-sort sel-seg" role="group" aria-label="${esc(r.sortLabel)}">${ROD_SORTS.map(k =>
                `<button type="button" class="tov-rod-sort-btn sel-opt" data-sel-form="seg" data-tov="rod-sort" data-kind="${k}" aria-pressed="${k === sort}">${esc(r.sorts[k])}</button>`).join('')}
            </div>`;
        const top = `<div class="tov-rod-top"><p class="tov-rod-intro">${esc(r.intro)}</p>${sortSeg}</div>`;

        let list = '';
        if (d.big.length === 1) {
            const rod = d.big[0];
            const root = this.treeOverviewRootRod(d);
            const period = rod.period ? this.treeOverviewRodPeriod(rod) : '';
            list = `
                <div class="tov-rod tov-rod--single is-open" data-rod="${esc(rod.id)}">
                    <div class="tov-rod-single-head"><strong class="tov-rod-label">${esc(label(rod.id))}</strong>${root?.id === rod.id ? this.treeOverviewRodMarkHtml(root.title) : ''}${period ? `<span class="tov-rod-period"> · ${esc(period)}</span>` : ''}</div>
                    ${this.treeOverviewRodDetailHtml(d, rod, 'single')}
                </div>`;
        } else if (d.big.length > 1) {
            const search = d.big.length < ROD_SEARCH_FROM ? '' : `
                <input type="search" class="tov-rod-search" data-key="rod-search" placeholder="${esc(r.search)}" aria-label="${esc(r.search)}"
                    autocomplete="off" spellcheck="false" value="${esc(ui.query)}">`;
            const axis = rodAxis(d.big);
            const axisRow = !axis ? '' : `
                <div class="tov-rod-axis" aria-hidden="true"><span></span><span></span><span class="tov-rod-axis-marks">
                    <span class="tov-rod-axis-from">${axis.from}</span>${axis.mid === null ? '' : `<span class="tov-rod-axis-mid" style="left:${((axis.mid - axis.from) / (axis.to - axis.from) * 100).toFixed(2)}%">${axis.mid}</span>`}<span class="tov-rod-axis-to">${axis.to}</span>
                </span></div>`;
            list = `${search}${axisRow}<div class="tov-rod-listwrap">${this.treeOverviewRodListHtml(d, sort)}</div>`;
        }

        let small = '';
        if (d.small.length > 0) {
            const people = d.small.reduce((n, x) => n + x.realMemberCount, 0);
            const root = this.treeOverviewRootRod(d);
            const items = [...d.small].sort((a, b) => label(a.id).localeCompare(label(b.id), getCurrentLanguage())).map(rod => {
                const years = rod.period ? this.treeOverviewRodPeriod(rod) : '';
                const facts = [r.people(rod.realMemberCount), years].filter(Boolean).join(' · ');
                const show = st.active ? '' : ` title="${esc(t.openAndShow)}"`;
                return `<span class="tov-rod-small-item${ui.marked === rod.id ? ' is-marked' : ''}" role="listitem" data-rod="${esc(rod.id)}">`
                    + `<button type="button" class="tov-link" data-tov="rod-show" data-id="${esc(rod.id)}"${show}>${esc(label(rod.id))}</button>`
                    + `${root?.id === rod.id ? this.treeOverviewRodMarkHtml(root.title) : ''} <span class="tov-rod-small-facts">${esc(facts)}</span></span>`;
            }).join('');
            const grid = `<div class="tov-rod-small" id="tov-rod-small" role="list">${items}</div>`;
            if (d.big.length === 0) {
                small = grid;
            } else {
                const open = ui.smallOpen;
                small = `
                    <button type="button" class="tov-rod-other" data-tov="rod-small" aria-expanded="${open}" aria-controls="tov-rod-small">
                        <span class="tov-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
                        <span class="tov-rod-other-main"><strong>${esc(r.other(d.small.length))}</strong> <span class="tov-rod-other-upto">${esc(r.otherUpTo(SMALL_ROD_MAX_MEMBERS))}</span></span>
                        <span class="tov-rod-other-n">${esc(r.people(people))}</span>
                    </button>
                    ${open ? grid : ''}`;
            }
        }

        const summary = d.big.length === 0 ? r.summarySmall(d.small.length)
            : d.big.length === 1 ? r.summaryOne(label(d.big[0].id))
            : r.summary(d.big.length, d.small.length);
        return {
            body: `<div class="tov-rods${d.big.length === 1 ? ' tov-rods--single' : ''}">${top}${list}<div class="tov-rod-others">${small}</div></div>`,
            summary: esc(summary),
        };
    },

    /**
     * A family line's houses (spec 145 T9 §6): their number to the Statistics
     * of houses over the line (plain text in a saved page), and the main house
     * to its page with the line's years there; '' without a house.
     */
    treeOverviewRodHousesHtml(rod: Rod): string {
        return rodHousesFactHtml(state!.data, rod, this.treeOverviewHouses(), DataManager.isViewMode(), s => this.escapeHtml(s));
    },

    /** "1702–2010", or one year when the period is one year. */
    treeOverviewRodPeriod(rod: Rod): string {
        if (!rod.period) return '';
        return rod.period.from === rod.period.to ? String(rod.period.from) : `${rod.period.from}–${rod.period.to}`;
    },

    /** The rows of the lineages over the threshold (sorted, searched, the first 20 unless all are asked for). */
    treeOverviewRodListHtml(d: RodsData, sort: RodSort): string {
        const st = state!;
        const r = strings.treeOverview.rods;
        const esc = (s: string): string => this.escapeHtml(s);
        const ui = rodsUiOf(st.treeId);
        const sorted = sortRods(d.big, sort, d.labels, getCurrentLanguage());
        const found = d.big.length >= ROD_SEARCH_FROM ? searchRods(sorted, ui.query, st.data, d.labels) : sorted;
        if (found.length === 0) return `<p class="tov-muted tov-rod-nomatch">${esc(r.noMatch)}</p>`;
        const openAt = ui.open ? found.findIndex(x => x.id === ui.open) : -1;
        const limit = ui.showAll || d.big.length < ROD_SEARCH_FROM ? found.length : Math.max(ROD_SEARCH_FROM, openAt + 1);
        const shown = found.slice(0, limit);
        const axis = rodAxis(d.big);
        const root = this.treeOverviewRootRod(d);
        const rows = shown.map((rod, i) => {
            const open = ui.open === rod.id;
            const founder = st.data.persons[rod.founderId];
            const gender = founder?.gender ?? 'unknown';
            const facts = this.treeOverviewRodFounderFacts(rod, st.data);
            const founderName = founder ? shownName(founder) : '';
            const counts = this.treeOverviewRodCounts(d, rod);
            const period = this.treeOverviewRodPeriod(rod);
            const bar = axis && rod.period ? rodBar(rod.period, axis) : null;
            const year = facts.split(', ')[0];
            return `
                <div class="tov-rod${open ? ' is-open' : ''}" data-rod="${esc(rod.id)}" role="listitem">
                    <button type="button" class="tov-rod-row" data-tov="rod-toggle" data-id="${esc(rod.id)}" aria-expanded="${open}" aria-controls="tov-rod-d-${i}">
                        <span class="tov-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
                        <span class="tov-rod-main">
                            <span class="tov-rod-l1"><strong class="tov-rod-label">${esc(d.labels.get(rod.id) ?? rod.name)}</strong>${root?.id === rod.id ? this.treeOverviewRodMarkHtml(root.title) : ''}${period ? `<span class="tov-rod-period"><span class="tov-rod-period-sep"> · </span>${esc(period)}</span>` : ''}</span>
                            <span class="tov-rod-founder">${esc(`${r.founder(gender)} ${founderName}${facts ? ` (${facts})` : ''}`)}</span>
                            <span class="tov-rod-counts">${esc(counts)}</span>
                            <span class="tov-rod-short">${esc([founderName, year, counts].filter(Boolean).join(' · '))}</span>
                        </span>
                        <span class="tov-rod-bar" aria-hidden="true">${bar ? `<span class="tov-rod-bar-fill" style="left:${bar.left.toFixed(2)}%;width:${bar.width.toFixed(2)}%"></span>` : ''}</span>
                    </button>
                    ${open ? this.treeOverviewRodDetailHtml(d, rod, `tov-rod-d-${i}`) : ''}
                </div>`;
        }).join('');
        const more = shown.length < found.length
            ? `<button type="button" class="tov-link tov-rod-more" data-tov="rod-more">${esc(r.showMore(found.length - shown.length))}</button>` : '';
        return `<div class="tov-rod-list" role="list">${rows}</div>${more}`;
    },

    /**
     * A lineage's detail: founder (computed or set by hand), places, name
     * forms, members by generation (daughters' marriages into other lineages
     * linked), the spouses who married in with their birth lineages; the
     * actions (show in tree, the book, edit) right under the facts.
     */
    treeOverviewRodDetailHtml(d: RodsData, rod: Rod, domId: string): string {
        const st = state!;
        const t = strings.treeOverview;
        const r = t.rods;
        const esc = (s: string): string => this.escapeHtml(s);
        const ui = rodsUiOf(st.treeId);
        const data = st.data;
        const rodLink = (id: RodId): string =>
            `<button type="button" class="tov-link" data-tov="rod-go" data-id="${esc(id)}">${esc(d.labels.get(id) ?? '')}</button>`;
        const founder = data.persons[rod.founderId];
        const facts = this.treeOverviewRodFounderFacts(rod, data);
        // Set by hand: the way back to the computed line (the edit dialog's preview first).
        const how = rod.manual
            ? ` <span class="tov-chip tov-rod-manual">${esc(r.founderManual)}</span> ${this.treeOverviewActionHtml('rod-revert', strings.lineage.edit.revert, 'tov-link tov-rod-revert', `data-id="${esc(rod.id)}"`)}`
            : ` <span class="tov-faint">· ${esc(r.founderAuto)}</span>`;
        const placeNames = rod.places.map(p => p.name);
        const places = placeNames.length >= ROD_PLACES_LIST_FROM
            ? `${placeNames.slice(0, ROD_PLACES_SHOWN).join(', ')} ${r.placesMore(placeNames.length - ROD_PLACES_SHOWN)}`
            : placeNames.join(', ');
        const forms = [...rod.forms, ...rod.otherForms].join(' · ');
        const fact = (kind: string, label: string, value: string): string => !value ? '' :
            `<div class="tov-rod-fact" data-fact="${kind}"><dt>${esc(label)}</dt><dd>${value}</dd></div>`;
        // The founder's surname when the line is named otherwise by now (spec 207 K1.3).
        const former = rodFormerSurname(rod, data);
        const factsHtml = `<dl class="tov-rod-facts">
            ${fact('founder', r.founderTitle(founder?.gender ?? 'unknown'), `${esc(founder ? shownName(founder) : '?')}${facts ? ` (${esc(facts)})` : ''}${how}`)}
            ${fact('former', r.formerName, former ? esc(former) : '')}
            ${fact('places', r.places, esc(places))}
            ${fact('houses', r.houses, this.treeOverviewRodHousesHtml(rod))}
            ${fact('forms', r.forms, esc(forms))}
        </dl>`;

        // Members by generation: the first name when the member writes the lineage's
        // name as it is, the whole name otherwise; daughters' marriages into other lineages.
        const gens = this.treeOverviewRodGenerations(d, rod.id);
        const personText = (id: PersonId): string => {
            const p = data.persons[id];
            const plain = (p.lastName ?? '').trim() === rod.name && !!p.firstName?.trim();
            const name = plain ? p.firstName!.trim() : shownName(p);
            const years = this.treeOverviewRodYears(p);
            const into = [...new Set(marriedInto(d.index, id).map(m => m.rodId))]
                .filter(x => x !== rod.id && d.index.rods.has(x) && !d.index.rods.get(x)!.solitary);
            const links = into.map(x => ` <span class="tov-rod-into">→ ${esc(r.rodLink('\u0000')).replace('\u0000', rodLink(x))}</span>`).join('');
            return `<span class="tov-rod-person">${esc(name)}${years ? ` (${esc(years)})` : ''}${links}</span>`;
        };
        const genRows = gens.map((ids, g) => {
            if (ids.length === 0) return '';
            const cut = ids.length >= ROD_GEN_LIST_FROM && !ui.genMore.has(g);
            const list = (cut ? ids.slice(0, ROD_GEN_SHOWN) : ids).map(personText).join(', ');
            const more = cut ? ` <button type="button" class="tov-link" data-tov="rod-gen-more" data-n="${g}">${esc(r.moreInGeneration(ids.length - ROD_GEN_SHOWN))}</button>` : '';
            return `<div class="tov-rod-gen${g >= 2 ? ' tov-rod-gen--late' : ''}" data-gen="${g + 1}">
                <span class="tov-rod-gen-n">${romanNumeral(g + 1)}</span><span class="tov-rod-gen-names">${list}${more}</span></div>`;
        }).join('');
        const allGens = gens.length > 2
            ? `<button type="button" class="tov-link tov-rod-allgens" data-tov="rod-gens">${esc(r.allGenerations(gens.length))}</button>` : '';
        const membersBlock = `<div class="tov-rod-block" data-block="members"><span class="tov-rod-sub">${esc(r.membersTitle)}</span>${genRows}${allGens}</div>`;

        // The spouses who married in, with their birth lineage (not a lineage of their own alone).
        const spouses = rod.spouses.filter(s => data.persons[s.personId] && !data.persons[s.personId].isPlaceholder);
        let spousesBlock = '';
        if (spouses.length > 0) {
            const genders = new Set(spouses.map(s => data.persons[s.personId].gender));
            const title = genders.size === 1 && genders.has('female') ? r.wivesTitle
                : genders.size === 1 && genders.has('male') ? r.husbandsTitle : r.spousesTitle;
            const shown = ui.spousesMore ? spouses : spouses.slice(0, ROD_SPOUSES_SHOWN);
            const rows = shown.map(s => {
                const p = data.persons[s.personId];
                const born = birthYearOf(p);
                const year = born ? (born.approx ? r.approx(born.year) : String(born.year)) : '';
                const birth = s.birthRodId && s.birthRodId !== rod.id && d.index.rods.has(s.birthRodId) && !d.index.rods.get(s.birthRodId)!.solitary
                    ? `<span class="tov-faint"> · ${esc(r.birthLine)} </span>${rodLink(s.birthRodId)}` : '';
                return `<div class="tov-rod-spouse">${esc(shownName(p))}${year ? ` (${esc(year)})` : ''}${birth}</div>`;
            }).join('');
            const more = shown.length < spouses.length
                ? `<button type="button" class="tov-link" data-tov="rod-spouses-more">${esc(r.moreSpouses(spouses.length - shown.length))}</button>` : '';
            spousesBlock = `<div class="tov-rod-block" data-block="spouses"><span class="tov-rod-sub">${esc(title)}</span>${rows}${more}</div>`;
        }

        const id = `data-id="${esc(rod.id)}"`;
        const actions = `<div class="tov-rod-actions">
            <button type="button" class="tov-btn tov-rod-act" data-tov="rod-show" ${id}>${esc(st.active ? t.actShowInTree : t.openAndShow)}</button>
            <button type="button" class="tov-btn tov-rod-act tov-rod-act--plain" data-tov="rod-page" ${id}>${esc(strings.familyPages.rodPage)}</button>
            <button type="button" class="tov-btn tov-rod-act tov-rod-act--plain" data-tov="rod-book" ${id}>${esc(r.book)}</button>
            ${this.treeOverviewActionHtml('rod-edit', r.edit, 'tov-btn tov-rod-act tov-rod-act--plain', id)}
            ${this.treeOverviewStatsLink(d.labels.get(rod.id) ?? rod.name, { topic: 'firstNames', rodId: rod.id })}
        </div>`;
        // The actions right under the facts: a long line's members and spouses would push them below the fold.
        return `<div class="tov-rod-detail${ui.allGens ? ' is-all-gens' : ''}" id="${domId}">${factsHtml}${actions}${membersBlock}${spousesBlock}</div>`;
    },

    /**
     * Draw the family lines section again from the cached data (an expanded
     * detail, the order, Other families): the keyboard focus goes back to the
     * element with the same key.
     */
    rerenderTreeOverviewRods(focusKey: string | null = null): void {
        const overlay = document.getElementById(OVERLAY_ID);
        const sec = overlay?.querySelector<HTMLElement>('.tov-sec[data-section="rods"]');
        const body = sec?.querySelector<HTMLElement>('.tov-sec-body');
        const sum = sec?.querySelector<HTMLElement>('.tov-sum');
        if (!sec || !body || !sum || !state || sec.dataset.ready !== 'true') return;
        const key = focusKey ?? (document.activeElement instanceof HTMLElement && body.contains(document.activeElement)
            ? document.activeElement.dataset.key ?? null : null);
        const content = this.treeOverviewRodsHtml();
        body.innerHTML = content.body;
        stampFocusKeys(body, 'rods');
        sum.innerHTML = content.summary;
        if (key) body.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
    },

    /** The search field of a long list: only the rows are drawn again (the field keeps the focus). */
    onTreeOverviewRodSearch(input: HTMLInputElement): void {
        if (!state) return;
        const ui = rodsUiOf(state.treeId);
        ui.query = input.value;
        ui.showAll = false;
        const wrap = input.closest('.tov-sec-body')?.querySelector<HTMLElement>('.tov-rod-listwrap');
        if (!wrap) return;
        wrap.innerHTML = this.treeOverviewRodListHtml(this.treeOverviewRodsData(), readRodsSort());
        stampFocusKeys(wrap, 'rods');
    },

    /** Open another lineage's detail (a birth lineage or a daughter's marriage) and bring it into view. */
    goToTreeOverviewRod(id: RodId): void {
        if (!state) return;
        const d = this.treeOverviewRodsData();
        const ui = rodsUiOf(state.treeId);
        const small = d.small.some(x => x.id === id);
        if (small) {
            ui.smallOpen = true;
            ui.marked = id;
        } else {
            openRodDetail(ui, id);
            ui.query = '';
        }
        this.rerenderTreeOverviewRods();
        const sec = document.querySelector<HTMLElement>(`#${OVERLAY_ID} .tov-sec[data-section="rods"]`);
        const el = sec?.querySelector<HTMLElement>(small
            ? `.tov-rod-small-item[data-rod="${CSS.escape(id)}"]` : `.tov-rod[data-rod="${CSS.escape(id)}"]`);
        if (!el) return;
        scrollBelowHeader(el);
        el.querySelector<HTMLElement>(small ? '.tov-link' : '.tov-rod-row')?.focus({ preventScroll: true });
    },

    /**
     * A lineage was changed from its edit dialog: the open detail follows it
     * (a new founder gives the lineage a new id) and the overview shows the
     * new state at once.
     */
    followTreeOverviewRod(before: RodId, after: RodId): void {
        if (!state || !state.active || !this.isTreeOverviewOpen()) return;
        const ui = rodsUiOf(state.treeId);
        if (ui.open === before && before !== after) openRodDetail(ui, after);
        this.refreshTreeOverview();
    },

    /**
     * Open the overview at a lineage: the family lines section open and the
     * lineage's detail expanded (a small one: Other families open, the
     * lineage marked), scrolled into view. The person card's "Family line"
     * row comes here.
     */
    async showTreeOverviewRod(treeId: string, rodId: RodId): Promise<void> {
        const ui = rodsUiOf(treeId);
        ui.target = rodId;
        ui.marked = null;
        await this.showTreeOverview(treeId, { section: 'rods', scroll: true });
    },

    /**
     * "Show in tree" on a lineage: the family line chosen in the tree view
     * (spec 039 §0, remembered for the tree), its members highlighted, the
     * spouses who married in faintly, with "Back to overview" (not remembered).
     */
    async showTreeOverviewRodInTree(id: RodId): Promise<void> {
        if (!state) return;
        const { treeId, active } = state;
        this.closeTreeOverview();
        if (!active) await this.switchToTree(treeId as TreeId);
        setRodSelection(id, 'overview', { back: () => void this.reopenTreeOverview(treeId) });
    },

    /** "Family line page": the lineage's page in the pages' window (its tree opened first; 026 §7). */
    async openTreeOverviewRodPage(id: RodId): Promise<void> {
        if (!state) return;
        const { treeId, active } = state;
        this.closeTreeOverview();
        if (!active) await this.switchToTree(treeId as TreeId);
        this.openRodPage(id);
    },

    /** "Tree pages": the whole tree's window at its introduction (its tree opened first; P3 §3.2). */
    async openTreeOverviewPages(): Promise<void> {
        if (!state) return;
        const { treeId, active } = state;
        this.closeTreeOverview();
        if (!active) await this.switchToTree(treeId as TreeId);
        this.openTreePages();
    },

    /** "Family line book…": the book dialog for this lineage (its tree opened first). */
    async openTreeOverviewRodBook(id: RodId): Promise<void> {
        if (!state) return;
        const { treeId, active } = state;
        this.closeTreeOverview();
        if (!active) await this.switchToTree(treeId as TreeId);
        this.openBookForRods([id]);
    },

    /** The research's certainty of births, deaths and marriages (research trees). */
    treeOverviewCertaintyHtml(): string {
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const c = cached<ResearchCertainty>('certainty', false, () => researchCertainty(state!.data));
        // Most certain first, as the legend reads.
        const order = [...FACT_STATUSES].reverse();
        const legend = order.map(k => `<span class="tov-cert-leg"><i class="tov-cert-key tov-cert--${k}" aria-hidden="true"></i>${esc(factStatusLabel(k))}</span>`).join('');
        const row = (fact: keyof ResearchCertainty, counts: CertaintyCounts): string => {
            const label = t.certaintyRows[fact];
            if (counts.total === 0) {
                return `<div class="tov-cert-row" data-fact="${fact}"><span class="tov-cert-label">${esc(label)}</span>
                    <span class="tov-cert-counts tov-muted">${esc(t.certaintyNone)}</span></div>`;
            }
            const parts = order.filter(k => counts[k] > 0);
            const text = parts.map(k => `${factStatusLabel(k)} ${counts[k]}`).join(' \u00b7 ');
            const segments = parts.map(k =>
                `<span class="tov-cert-seg tov-cert--${k}" data-status="${k}" style="width:${barWidth(counts[k], counts.total)}"></span>`).join('');
            return `<div class="tov-cert-row" data-fact="${fact}"><span class="tov-cert-label">${esc(label)}</span>
                <span class="tov-cert-cell"><span class="tov-cert-bar" role="img" aria-label="${esc(`${label}: ${text}`)}">${segments}</span>
                <span class="tov-cert-counts">${esc(text)}</span></span></div>`;
        };
        return `<div class="tov-block tov-cert" data-block="certainty">
            <span class="tov-block-title">${esc(t.certaintyTitle)}</span>
            <span class="tov-note tov-cert-desc">${esc(t.certaintyDesc)}</span>
            <div class="tov-cert-legend">${legend}</div>
            ${row('birth', c.birth)}${row('death', c.death)}${row('marriage', c.marriage)}
        </div>`;
    },

    treeOverviewLifeData(): LifeData {
        return cached('life', false, () => ({
            summary: deathAgeSummary(state!.data),
            periods: adultLifespanByBirthPeriod(state!.data),
        }));
    },

    /** Life and health: for now only the age at death in the whole tree (spec 005 K5.1). */
    treeOverviewLifeHtml(): SectionContent {
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const { summary: s, periods } = this.treeOverviewLifeData();
        const under5 = hasEnoughSample(s.diedUnder5.n);
        const adults = hasEnoughSample(s.adultMedian.n) && s.adultMedian.median !== null;
        const headOf = (more: string): string => `<div class="tov-block-head"><span class="tov-block-title">${esc(t.deathAgeTitle)}</span><span class="tov-block-scope">${esc(t.deathAgeScope)}</span>${more}</div>`;
        if (!under5 && !adults) {
            return { body: `<div class="tov-block">${headOf('')}<p class="tov-muted">${esc(t.deathAgeNotEnough(s.diedUnder5.n))}</p></div>`, summary: '' };
        }
        const head = headOf(this.treeOverviewStatsLink(t.deathAgeTitle, { topic: 'deathAge' }));
        const median = adults ? Math.round(s.adultMedian.median!) : 0;
        const tile = (label: string, value: string, note: string, kind: string): string => `
            <div class="tov-tile" data-tile="${kind}">
                <span class="tov-tile-label">${esc(label)}</span>
                ${value ? `<span class="tov-tile-value">${esc(value)}</span>` : ''}
                <span class="tov-tile-note">${esc(note)}</span>
            </div>`;
        const tiles = [
            under5
                ? tile(t.diedUnder5, percentText(s.diedUnder5.count, s.diedUnder5.n), t.diedUnder5Of(s.diedUnder5.count, s.diedUnder5.n), 'under5')
                : tile(t.diedUnder5, '', t.deathAgeNotEnough(s.diedUnder5.n), 'under5'),
            adults
                ? tile(t.adultLifespan, t.adultMedian(median), t.adultOf(s.adultMedian.n), 'adults')
                : tile(t.adultLifespan, '', t.adultNotEnough(s.adultMedian.n), 'adults'),
        ].join('');
        const top = Math.max(...periods.map(p => p.median), 1);
        const bars = periods.length === 0 ? '' : `
            <div class="tov-chart" data-chart="periods">
                <span class="tov-chart-title">${esc(t.periodsTitle)}</span>
                ${periods.map(p => `
                <div class="tov-hbar-row" data-from="${p.from}">
                    <span class="tov-hbar-label">${esc(t.periodLabel(p.from, p.to))}</span>
                    <span class="tov-hbar" aria-hidden="true"><span class="tov-hbar-fill" style="width:${barWidth(p.median, top)}"></span></span>
                    <span class="tov-hbar-value">${esc(t.periodValue(Math.round(p.median)))} <span class="tov-faint">(${esc(t.sampleN(p.n))})</span></span>
                </div>`).join('')}
            </div>`;
        return {
            body: `<div class="tov-block">${head}<div class="tov-tiles">${tiles}</div>${bars}</div>`,
            summary: adults ? esc(t.lifeSummary(median)) : '',
        };
    },

    /** Computed once for "Family through time" and "Highlights" (names, months, records). */
    treeOverviewFamilyStats(): FamilyStats {
        return cached('familyStats', false, () => computeFamilyStats(state!.data));
    },

    treeOverviewTimeData(): TimeData {
        return cached('time', true, () => {
            const st = state!;
            const persons = Object.values(st.data.persons).filter(p => !p.isPlaceholder);
            const year = new Date().getFullYear();
            const bounds = birthBounds(st.data);
            let men = 0, women = 0, unknown = 0, deceased = 0;
            for (const p of persons) {
                if (p.gender === 'male') men++; else if (p.gender === 'female') women++; else unknown++;
                if (!isLivingPerson(p, year, bounds)) deceased++;
            }
            const children = st.rootId && realPerson(st.data, st.rootId)
                ? childrenPerCoupleByGeneration(st.data, relativeGenerations(st.data, st.rootId))
                : null;
            return { men, women, unknown, living: persons.length - deceased, deceased, children };
        });
    },

    /** Family through time: men / women, living / deceased, children per couple, births by month, names. */
    treeOverviewTimeHtml(): SectionContent {
        const st = state!;
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const lang = getCurrentLanguage();
        const d = this.treeOverviewTimeData();
        const stats = this.treeOverviewFamilyStats();
        // A chart's title with "In detail" beside it (spec 138 §2).
        const chartHead = (title: string, more: string): string => more
            ? `<div class="tov-chart-head"><span class="tov-chart-title">${esc(title)}</span>${more}</div>`
            : `<span class="tov-chart-title">${esc(title)}</span>`;
        const split = (kind: string, label: string, parts: { text: string; n: number; cls: string }[]): string => {
            const total = parts.reduce((sum, x) => sum + x.n, 0);
            const shown = parts.filter(x => x.n > 0);
            return `
                <div class="tov-split" data-split="${kind}">
                    <span class="tov-split-label">${esc(label)}</span>
                    <span class="tov-split-counts">${shown.map(x => esc(x.text).replace(/^(\d+)/, '<strong>$1</strong>')).join(' · ')}</span>
                    <span class="tov-split-bar" aria-hidden="true">${shown.map(x =>
                        `<span class="${x.cls}" style="width:${barWidth(x.n, total)}"></span>`).join('')}</span>
                </div>`;
        };
        const splits = `
            <div class="tov-splits">
                ${split('sex', t.menWomen, [
                    { text: t.men(d.men), n: d.men, cls: 'tov-split-male' },
                    { text: t.women(d.women), n: d.women, cls: 'tov-split-female' },
                    { text: t.unknownSex(d.unknown), n: d.unknown, cls: 'tov-split-unknown' },
                ])}
                ${split('living', t.livingDeceased, [
                    { text: t.living(d.living), n: d.living, cls: 'tov-split-living' },
                    { text: t.deceased(d.deceased), n: d.deceased, cls: 'tov-split-deceased' },
                ])}
            </div>`;

        // Children per couple, by generation relative to the chosen person; "In detail" only beside a chart.
        let children: string;
        let childrenMore = '';
        const root = realPerson(st.data, st.rootId);
        if (!d.children || !root) {
            children = `<div class="tov-need"><p>${esc(t.childrenNeedPerson)}</p>
                <button type="button" class="primary tov-btn-primary" data-tov="pick">${esc(t.choosePerson)}</button></div>`;
        } else {
            const couples = d.children.reduce((sum, g) => sum + g.n, 0);
            const rows = d.children.filter(g => g.n >= 2);
            if (!hasEnoughSample(couples) || rows.length === 0) {
                children = `<p class="tov-muted">${esc(t.childrenNotEnough(couples))}</p>`;
            } else {
                const top = Math.max(...rows.map(g => g.avgChildren), 1);
                childrenMore = this.treeOverviewStatsLink(t.childrenByGen, { topic: 'childrenPerCouple' });
                children = rows.map(g => `
                    <div class="tov-hbar-row" data-generation="${g.generation}" title="${esc(t.couplesN(g.n))}">
                        <span class="tov-hbar-label">${esc(capitalize(ancestorGenerationLabel(-g.generation, lang, 'of')))}</span>
                        <span class="tov-hbar" aria-hidden="true"><span class="tov-hbar-fill" style="width:${barWidth(g.avgChildren, top)}"></span></span>
                        <span class="tov-hbar-value">${esc(localNumber(g.avgChildren, 1))}</span>
                    </div>`).join('') + `<span class="tov-note">${esc(t.childrenGenNote(shownName(root)))}</span>`;
            }
        }
        const childrenBlock = `<div class="tov-chart" data-chart="children">${chartHead(t.childrenByGen, childrenMore)}${children}</div>`;

        // Births by month.
        let months: string;
        let monthsMore = '';
        if (!hasEnoughSample(stats.birthsByMonthN)) {
            months = `<p class="tov-muted">${esc(t.monthsNotEnough(stats.birthsByMonthN))}</p>`;
        } else {
            const top = Math.max(...stats.birthsByMonth.map(m => m.count), 1);
            monthsMore = this.treeOverviewStatsLink(t.birthsByMonth, { topic: 'births', opts: { births: 'month' } });
            // The full month and its count: a tooltip for the mouse, the label for
            // a screen reader, and on touch (no tooltip) a tap shows it under the chart.
            months = `
                <div class="tov-months">${stats.birthsByMonth.map(m => {
                    const text = esc(t.monthBirths(t.monthNames[m.month - 1], m.count));
                    return `
                    <span class="tov-month" role="img" data-tov="month" data-month="${m.month}" title="${text}" aria-label="${text}">
                        <span class="tov-month-col" aria-hidden="true"><span class="tov-month-fill" style="height:${barWidth(m.count, top)}"></span></span>
                        <span class="tov-month-label" aria-hidden="true">${esc(t.monthMarks[m.month - 1])}</span>
                    </span>`;
                }).join('')}
                </div>
                <p class="tov-month-detail tov-note" aria-live="polite" hidden></p>`;
        }
        const monthsBlock = `<div class="tov-chart" data-chart="months">${chartHead(t.birthsByMonth, monthsMore)}${months}</div>`;

        // Most common first names.
        const names = (title: string, list: { name: string; count: number }[], kind: 'male' | 'female'): string => list.length === 0 ? '' : `
            <div class="tov-names-col" data-names="${kind}">
                ${chartHead(title, this.treeOverviewStatsLink(title, { topic: 'firstNames', opts: { sex: kind } }))}
                ${list.map(n => `<div class="tov-name-row"><span>${esc(n.name)}</span><span class="tov-name-n">${n.count}</span></div>`).join('')}
            </div>`;
        const namesHtml = names(t.topMaleNames, stats.topMaleNames, 'male') + names(t.topFemaleNames, stats.topFemaleNames, 'female');
        const namesBlock = namesHtml ? `<div class="tov-names">${namesHtml}</div>` : '';

        return {
            body: splits + childrenBlock + monthsBlock + namesBlock,
            summary: esc(t.timeSummary(d.men, d.women)),
        };
    },

    treeOverviewQualityData(): QualityData {
        return cached('quality', false, () => {
            const st = state!;
            // The images still on their way are the tree's: counted as photos, files and sizes (spec 116 §5).
            const data = imageLoads.view(st.data);
            const persons = Object.values(data.persons).filter(p => !p.isPlaceholder);
            const year = new Date().getFullYear();
            const bounds = birthBounds(st.data);
            let deceased = 0, deceasedWithDeathDate = 0, photos = 0, events = 0;
            const attachments = treeMedia(data).length;
            for (const p of persons) {
                if (!isLivingPerson(p, year, bounds)) {
                    deceased++;
                    if (p.deathDate) deceasedWithDeathDate++;
                }
                if (p.photo) photos++;
                events += p.events?.length ?? 0;
            }
            // A couple's photo is a photo too (spec 107).
            for (const u of Object.values(data.partnerships)) if (u.photo) photos++;
            const parts = components(data).filter(c => c.count > 0).map(c => ({
                name: componentName(c, strings.split.familyName, strings.split.noSurname), count: c.count,
            }));
            return {
                validation: this.treeOverviewValidation(),
                completeness: completenessOf(data),
                deceased, deceasedWithDeathDate,
                photos, photoBytes: totalPhotoBytes(data), events,
                sources: Object.keys(data.sources ?? {}).length,
                attachments, attachmentBytes: totalAttachmentBytes(data),
                persons: persons.length,
                noSource: withoutSource(data),
                unions: Object.keys(data.partnerships).length,
                parts: parts.length > 1 ? parts : [],
                orphanPlaces: orphanedPlaceKeys(data).length,
            };
        });
    },

    /** Data quality: consistency, completeness, missing evidence, structure, quick actions. */
    treeOverviewQualityHtml(): SectionContent {
        const st = state!;
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const q = this.treeOverviewQualityData();
        const v = q.validation.stats;
        const block = (kind: string, title: string, content: string): string =>
            `<div class="tov-block" data-block="${kind}"><span class="tov-block-title">${esc(title)}</span>${content}</div>`;

        // Data issues (spec 184 §1): only the counts, in the one form of the report, and the ways into the
        // report (its Data issues, its leads); the findings themselves are the report's.
        const vc = { errors: v.errors, warnings: v.warnings, traces: v.infos };
        const errorsBody = vc.errors + vc.warnings + vc.traces === 0
            ? `<p class="tov-muted">${esc(t.noErrors(0, 0))}</p>`
            : `<div class="kst-qrow kst-qrow--counts"><div class="kst-qrow-text"><span class="tov-summary">${healthCountsHtml(vc)}</span></div>
                <div class="kst-qrow-acts"><button type="button" class="tov-link" data-tov="validation" data-busy="idle">${checkBtn(t.showInReport)}</button>${
                    vc.traces > 0 ? `<button type="button" class="tov-link" data-tov="validation-leads" data-busy="idle">${checkBtn(`${strings.treeManager.overviewLeads(vc.traces)} ›`)}</button>` : ''}</div></div>`;
        const errors = block('errors', t.errorsRow, errorsBody);

        // The tree check (spec 184 §2): the report the menu opens (D2: unread AI findings first, else the newest of
        // the whole tree, else the newest of any scope), its scope and steps; "Reports ›" and a new check.
        const h = strings.health;
        const last = pickMenuReport(st.data.healthReports);
        const checkState = last
            ? h.overviewLast(healthDay(last.at, getCurrentLanguage()), overviewScopeText(last.scope, st.data), last.steps.length)
            : h.noReport;
        // Its AI run (§3): the research's state of that very run when its bridge answers, else the state kept in the report.
        const liveRun = st.active && last?.aiRun ? healthBridgeOf(st.treeId)?.health?.last : undefined;
        const run = liveRun && liveRun.id === last?.aiRun ? liveRun : undefined;
        const aiKind = run && (run.state === 'queued' || run.state === 'running') ? run.state : last?.aiState;
        const aiState = !last ? ''
            : aiKind === 'queued' ? `<span class="kst-qrow-ai">${barHtml(null)}<span>${esc(h.rowQueued)}</span></span>`
            : aiKind === 'running' ? (run
                ? `<span class="kst-qrow-ai">${barHtml((run.done ?? 0) / Math.max(run.total ?? run.ai.length, 1))}<span>${esc(h.rowRunning(run.done ?? 0, run.total ?? run.ai.length))}</span></span>`
                : `<span class="kst-qrow-ai">${barHtml(null)}<span>${esc(h.lineRunning)}</span></span>`)
            : hasUnreadAi(last) ? `<span class="kst-qrow-ai"><span class="kst-dot" aria-hidden="true"></span><span>${esc(h.rowDoneNew(last.aiNew ?? 0))}</span></span>`
            : last.aiState === 'done' && (last.aiOpen ?? 0) > 0 ? `<span class="kst-qrow-ai"><span>${esc(h.rowFindings(last.aiOpen ?? 0))}</span></span>` : '';
        const check = q.persons === 0 ? '' : block('check', h.title, `<div class="kst-qrow">
            <div class="kst-qrow-text"><span class="kst-qrow-state">${esc(checkState)}</span>${aiState}</div>
            <div class="kst-qrow-acts">${last ? `<button type="button" class="tov-link" data-tov="health-report" data-busy="idle">${esc(h.reports)}</button>` : ''}
                ${st.active ? `<button type="button" class="tov-btn" data-tov="health" data-busy="idle">${checkBtn(h.checkTree)}</button>`
                    : this.treeOverviewActionHtml('health', h.checkTree, 'tov-btn')}</div></div>`);

        // Completeness: four bars (the share with a source is the header's
        // number, so it is not repeated here), the tree's content, the media warning.
        const c = q.completeness;
        const bar = (kind: string, label: string, part: number, whole: number): string => {
            if (whole === 0) return '';
            const low = part / whole < LOW_SHARE;
            return `<div class="tov-comp-row" data-field="${kind}">
                <span class="tov-comp-label">${esc(label)}</span>
                <span class="tov-comp-track" aria-hidden="true"><span class="tov-comp-fill${low ? ' is-low' : ''}" style="width:${barWidth(part, whole)}"></span></span>
                <span class="tov-comp-pct">${esc(percentText(part, whole))}</span></div>`;
        };
        const content = [
            q.photos > 0 ? t.contentPhotos(q.photos, sizeText(q.photoBytes)) : '',
            q.events > 0 ? t.contentEvents(q.events) : '',
            q.sources > 0 ? t.contentSources(q.sources) : '',
            q.attachments > 0 ? t.contentAttachments(q.attachments, sizeText(q.attachmentBytes)) : '',
        ].filter(Boolean);
        const completeness = block('completeness', t.completenessTitle,
            bar('birthDate', t.fieldBirthDate, c.withBirthDate, c.total)
            + bar('deathDate', t.fieldDeathDate, q.deceasedWithDeathDate, q.deceased)
            + bar('birthPlace', t.fieldBirthPlace, c.withBirthPlace, c.total)
            + bar('photo', t.fieldPhoto, c.withPhoto, c.total)
            + (content.length ? `<span class="tov-note tov-content">${esc(`${t.contentLabel} ${content.join(' · ')}`)}</span>` : '')
            + (q.photoBytes + q.attachmentBytes > ATTACHMENT_WARN_BYTES ? `<span class="tov-warn">${esc(t.mediaWarning)}</span>` : ''));

        // Where evidence is missing: people without a source in the whole tree
        // (with the header's "N % with a source" it makes all people); births
        // without a source and line ends among the chosen person's direct
        // ancestors ("X of N ancestors", marked ◉).
        const show = st.active ? t.actShowInTree : t.openAndShow;
        const anc = this.treeOverviewAncestorData();
        const ancestors = anc.overview?.generationOf.size ?? 0;
        const mark = `<span class="tov-mark" title="${esc(t.rootMark)}" aria-label="${esc(t.rootMark)}">◉</span>`;
        const evRows: { kind: EvidenceKind; label: string; count: string; rooted: boolean; n: number }[] = [
            { kind: 'noSource', label: t.evNoSource, count: t.evOfTotal(q.noSource, q.persons), rooted: false, n: q.noSource },
        ];
        if (anc.overview && ancestors > 0) {
            const births = anc.overview.birthNoSource.length;
            evRows.push(
                { kind: 'birthNoSource', label: st.research ? t.evBirthUnproven : t.evBirthNoSource, count: t.evOfAncestors(births, ancestors), rooted: true, n: births },
                { kind: 'lineEnds', label: t.evLineEnds, count: t.evOfAncestors(anc.lineEnds.length, ancestors), rooted: true, n: anc.lineEnds.length },
            );
        }
        const rows = evRows.filter(r => r.n > 0);
        const evidence = block('evidence', t.evidenceTitle,
            (rows.length === 0
                ? `<p class="tov-muted">${esc(t.evAllGood)}</p>`
                : rows.map(r => `
                    <div class="tov-ev-row" data-evidence="${r.kind}">
                        <span class="tov-ev-label">${esc(r.label)}${r.rooted ? ` ${mark}` : ''}</span>
                        <span class="tov-ev-count">${esc(r.count)}</span>
                        <button type="button" class="tov-btn" data-tov="evidence" data-kind="${r.kind}">${esc(show)}</button>
                    </div>`).join(''))
            + `<button type="button" class="tov-link tov-ev-levels" data-tov="levels">${esc(t.evLevels)}</button>`);

        // Structure: unions and the unconnected parts.
        const structure = block('structure', t.structureTitle, q.parts.length > 1
            ? `<span class="tov-struct-line">${esc(t.unions(q.unions))} · ${esc(t.parts(q.parts.length))}</span>
               <ul class="tov-parts">${q.parts.map(part => `<li>${esc(t.partItem(part.name, part.count))}</li>`).join('')}</ul>
               <span class="tov-note">${esc(t.partsHint)}</span>
               <div class="tov-actions">${this.treeOverviewActionHtml('separate', t.separateParts, 'tov-btn')}</div>`
            : `<span class="tov-struct-line">${esc(t.unions(q.unions))}. ${esc(t.allConnected)}</span>`);

        // Quick actions.
        const clean = st.active && q.orphanPlaces === 0
            ? `<button type="button" class="tov-btn is-disabled" disabled>${esc(t.actCleanPlaces(0))}</button>`
            : this.treeOverviewActionHtml('clean-places', t.actCleanPlaces(q.orphanPlaces), 'tov-btn');
        const actions = block('actions', t.quickActions, `<div class="tov-actions">
            ${clean}
            ${this.treeOverviewActionHtml('split-families', t.actSplitFamilies, 'tov-btn')}
        </div>`);

        // The section's summary: the counts in their one form (spec 184 §1), "no errors" with the leads after it.
        const summary = [
            vc.errors + vc.warnings > 0 ? healthCountsHtml(vc)
                : esc(t.qualityNoErrors) + (vc.traces > 0 ? ` · ${esc(strings.treeManager.overviewLeads(vc.traces))}` : ''),
            q.parts.length > 1 ? esc(t.qualityParts(q.parts.length)) : '',
        ].filter(Boolean).join(' · ');
        const certainty = st.research ? this.treeOverviewCertaintyHtml() : '';
        return { body: check + errors + completeness + certainty + evidence + structure + actions, summary };
    },

    treeOverviewHighlightsData(): HighlightsData {
        // Whose anniversaries (spec 078): the open tree's circle, of another tree worked out here; a file shows all.
        const only = SettingsManager.isAnniversariesRelativesOnly() && DataManager.getCurrentTreeId() !== null;
        return cached(`highlights:${only ? state!.data.defaultPersonId ?? '' : ''}`, false, () => {
            const data = state!.data;
            const unions = Object.values(data.partnerships);
            const children = unions.reduce((sum, u) => sum + (u.childIds?.length ?? 0), 0);
            return {
                stats: this.treeOverviewFamilyStats(),
                avgChildren: unions.length > 0 ? children / unions.length : null,
                anniversaries: withinCircle(
                    upcomingAnniversaries(data, new Date(), ANNIVERSARY_DAYS, SettingsManager.isDeathAnniversariesEnabled()),
                    only ? anniversaryCircle(data) : null)
                    .slice(0, MAX_ANNIVERSARIES),
                houses: overviewHouses(this.treeOverviewHouses()),
            };
        });
    },

    /** The whole tree's houses, once per revision (the Highlights and the family lines' details). */
    treeOverviewHouses(): readonly TreeHouse[] {
        return cached('houses', false, () => treeHousesOf(state!.data));
    },

    /** Highlights: the records (names link to the person) and the anniversaries of the next 30 days. */
    treeOverviewHighlightsHtml(): SectionContent {
        const st = state!;
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const lang = getCurrentLanguage();
        const { stats, avgChildren, anniversaries, houses } = this.treeOverviewHighlightsData();
        const who = (id: PersonId | undefined, text: string): string => id && realPerson(st.data, id)
            ? `<button type="button" class="tov-link tov-tile-who" data-tov="person" data-id="${esc(id)}">${esc(text)}</button>`
            : `<span class="tov-tile-who">${esc(text)}</span>`;
        const tile = (kind: string, label: string, value: string, person = ''): string => `
            <div class="tov-tile" data-tile="${kind}">
                <span class="tov-tile-label">${esc(label)}</span>
                <span class="tov-tile-value">${esc(value)}</span>
                ${person}
            </div>`;
        const tiles = [
            stats.oldest ? tile('oldest', t.recOldest, t.recYears(stats.oldest.years), who(stats.oldest.id, stats.oldest.name)) : '',
            stats.longestMarriage ? tile('marriage', t.recMarriage, t.recYears(stats.longestMarriage.years),
                who(stats.longestMarriage.ids[0], stats.longestMarriage.names)) : '',
            stats.largestFamily ? tile('children', t.recChildren, t.recChildCount(stats.largestFamily.count),
                who(stats.largestFamily.ids[0], stats.largestFamily.names)) : '',
            avgChildren !== null ? tile('average', t.recAverage, localNumber(avgChildren, 1)) : '',
        ].filter(Boolean).join('');
        const items = anniversaries.map(item => {
            const names = item.personIds.map(id => {
                const p = st.data.persons[id as PersonId];
                return p ? shownName(p) : '';
            });
            // English day first, as every date of the app ('15 May'), not the US 'May 15'.
            const date = item.date.toLocaleDateString(lang === 'en' ? 'en-GB' : lang, { day: 'numeric', month: 'long' });
            const label = this.anniversaryLabel(item, names);
            // Within a week also "in 3 days" / "tomorrow" / "today" on the right; later ones only the date.
            const a = strings.anniversaries;
            const when = item.daysUntil > ANNIVERSARY_SOON_DAYS ? ''
                : item.daysUntil === 0 ? a.today : item.daysUntil === 1 ? a.tomorrow : a.inDays(item.daysUntil);
            return `<div class="tov-anni${item.daysUntil === 0 ? ' tov-anni--today' : ''}">
                <span class="tov-anni-date">${esc(date)}</span>
                <span class="tov-anni-sep" aria-hidden="true">·</span>
                ${who(item.personIds[0] as PersonId, label)}${when ? `<span class="tov-anni-when">${esc(when)}</span>` : ''}</div>`;
        }).join('');
        const annis = `<div class="tov-block" data-block="anniversaries"><span class="tov-block-title">${esc(t.anniversariesTitle)}</span>
            ${items || `<p class="tov-muted">${esc(t.noAnniversaries)}</p>`}</div>`;
        // The tree's houses first (spec 145 T9 §2), only in a tree with one.
        const housesBlock = !houses ? '' : `<div class="tov-block" data-block="houses">`
            + `<div class="tov-block-head"><span class="tov-block-title">${esc(t.housesTitle)}</span>${this.treeOverviewStatsLink(t.housesTitle, { topic: 'houses' })}</div>`
            + `${overviewHousesLineHtml(houses, esc)}</div>`;
        return {
            body: housesBlock + (tiles ? `<div class="tov-tiles tov-tiles--records">${tiles}</div>` : '') + annis,
            summary: anniversaries.length > 0 ? esc(t.highlightsSummary(anniversaries.length)) : '',
        };
    },

    /**
     * "In detail" beside a block (spec 138 §2): the Statistics on its topic
     * and options (a family line as the scope); none in an exported page
     * (it has no Statistics).
     */
    treeOverviewStatsLink(what: string, open: { topic: StatsTopic; opts?: Partial<Pick<StatsOptions, 'sex' | 'births'>>; rodId?: RodId }): string {
        if (DataManager.isViewMode()) return '';
        const esc = (s: string): string => this.escapeHtml(s);
        const t = strings.treeStats.overview;
        const attrs = [`data-topic="${open.topic}"`];
        if (open.opts?.sex) attrs.push(`data-sex="${open.opts.sex}"`);
        if (open.opts?.births) attrs.push(`data-births="${open.opts.births}"`);
        if (open.rodId) attrs.push(`data-rod="${esc(open.rodId)}"`);
        return `<button type="button" class="tov-link tov-stats-more" data-tov="stats" ${attrs.join(' ')} aria-label="${esc(t.moreAria(what))}">${esc(t.more)}</button>`;
    },

    /** "In detail": the Statistics over the overview (a plain close comes back to it). */
    openTreeOverviewStats(target: HTMLElement): void {
        const st = state;
        if (!st) return;
        const topic = target.dataset.topic as StatsTopic;
        if (!STATS_TOPICS.includes(topic)) return;
        const opts: Partial<StatsOptions> = {};
        const sex = target.dataset.sex;
        if (sex === 'male' || sex === 'female') opts.sex = sex;
        if (target.dataset.births === 'month') opts.births = 'month';
        const rodId = target.dataset.rod as RodId | undefined;
        void this.showTreeStats(st.treeId, {
            topic, opts, ...(rodId ? { scope: { ref: { kind: 'rod', rodId } } } : {}), parent: OVERLAY_ID,
        });
    },

    /** One click handler for the whole dialog (delegated by data-tov). */
    onTreeOverviewClick(e: MouseEvent): void {
        const target = (e.target as HTMLElement).closest<HTMLElement>('[data-tov]');
        if (!target || !state) return;
        const st = state;
        switch (target.dataset.tov) {
            case 'close':
                this.dismissTreeOverview();
                return;
            case 'toggle':
                this.toggleTreeOverviewSection(target.closest<HTMLElement>('.tov-sec')?.dataset.section as SectionId);
                return;
            case 'pick':
                this.openTreeOverviewPicker();
                return;
            case 'open-tree':
                void this.openTreeFromOverview();
                return;
            case 'disabled': {
                const hint = target.parentElement?.querySelector<HTMLElement>('.tov-disabled-hint');
                if (hint) hint.hidden = !hint.hidden;
                return;
            }
            // Spec 184 §10: the newest report of the whole tree, its built-in checks recalculated (no new report).
            case 'validation':
                void this.openTreeHealthErrors({ treeId: st.treeId, parentDialogId: OVERLAY_ID });
                return;
            case 'validation-leads':
                void this.openTreeHealthErrors({ treeId: st.treeId, filter: 'trace', parentDialogId: OVERLAY_ID });
                return;
            case 'health':
                this.openTreeHealthDialog({ treeId: st.treeId, scope: { kind: 'tree' }, parentDialogId: OVERLAY_ID });
                return;
            case 'health-report': {
                // The report the menu's "Tree check" opens (spec 184 §2, D2).
                const last = pickMenuReport(st.data.healthReports);
                void this.openTreeHealthReport({ treeId: st.treeId, parentDialogId: OVERLAY_ID, ...(last ? { reportId: last.id } : {}) });
                return;
            }
            case 'research':
                this.closeTreeOverview();
                this.showResearchWaiting();
                return;
            case 'rememberers':
                this.showTreeOverviewRememberers();
                return;
            case 'rem-toggle':
                this.setTreeOverviewRemembersOpen(target.getAttribute('aria-expanded') !== 'true');
                return;
            case 'rem-question':
                if (target.dataset.id) this.openTreeOverviewQuestion(target.dataset.id as PersonId);
                return;
            case 'rem-cancel': {
                const row = target.closest<HTMLElement>('.tov-rem-row');
                if (row) this.closeTreeOverviewQuestion(row);
                return;
            }
            case 'rem-save': {
                const row = target.closest<HTMLElement>('.tov-rem-row');
                if (row) this.saveTreeOverviewQuestion(row);
                return;
            }
            case 'gap': {
                const n = Number(target.dataset.n);
                const card = this.treeOverviewFocusData().cards.find(c => c.kind === 'ancestorGap');
                if (!card || card.kind !== 'ancestorGap') return;
                const label = capitalize(ancestorGenerationLabel(n, getCurrentLanguage()));
                const root = st.rootId!;
                let missing = card.count;
                void this.startTreeOverviewHighlight({
                    kind: 'ancestorGap', cite: false, personIds: card.ids,
                    title: () => strings.treeOverview.hlGap(label, missing),
                    recount: () => {
                        const g = ancestorGenerations(DataManager.getData(), root).generations.find(x => x.n === n);
                        missing = g ? g.expected - g.filled : 0;
                        return g?.gapIds ?? [];
                    },
                });
                return;
            }
            case 'births': {
                const root = st.rootId!;
                const ids = focusBirthNoSource(this.treeOverviewAncestorData().overview!);
                void this.startTreeOverviewHighlight({
                    kind: 'birthNoSource', cite: true, personIds: ids,
                    title: (n) => (st.research ? strings.treeOverview.hlBirthUnproven : strings.treeOverview.hlBirth)(n),
                    recount: () => focusBirthNoSource(ancestorGenerations(DataManager.getData(), root)),
                });
                return;
            }
            case 'line-ends': {
                const root = st.rootId!;
                void this.startTreeOverviewHighlight({
                    kind: 'lineEnds', cite: false, personIds: this.treeOverviewAncestorData().lineEnds,
                    title: (n) => strings.treeOverview.hlLineEnds(n),
                    recount: () => lineEndIds(DataManager.getData(), root),
                });
                return;
            }
            case 'person': {
                const id = target.dataset.id as PersonId;
                void this.focusPersonFromOverview(id);
                return;
            }
            case 'houses':
            case 'houses-history':
            case 'house':
                void this.openHousesFromOverview(target.dataset.tov, target.dataset.id as HouseId | undefined);
                return;
            case 'evidence': {
                const kind = target.dataset.kind as EvidenceKind;
                const t = strings.treeOverview;
                if (kind === 'noSource') {
                    // The whole tree.
                    void this.startTreeOverviewHighlight({
                        kind, cite: true, title: t.hlNoSource,
                        personIds: evidenceIds(st.data, kind, null),
                        recount: () => evidenceIds(DataManager.getData(), kind, null),
                    });
                    return;
                }
                // The chosen person's direct ancestors.
                const root = st.rootId;
                if (!root) return;
                const ids = (data: StromData): PersonId[] => kind === 'birthNoSource'
                    ? ancestorGenerations(data, root).birthNoSource
                    : lineEndIds(data, root);
                void this.startTreeOverviewHighlight({
                    kind, cite: kind === 'birthNoSource',
                    title: kind === 'birthNoSource' ? (st.research ? t.hlBirthUnproven : t.hlBirth) : t.hlLineEnds,
                    personIds: ids(st.data),
                    recount: () => ids(DataManager.getData()),
                });
                return;
            }
            case 'levels':
                void this.showEvidenceLevelsFromOverview();
                return;
            case 'stats':
                this.openTreeOverviewStats(target);
                return;
            case 'month':
                this.showTreeOverviewMonth(target);
                return;
            case 'separate':
                void this.showSplitDialog(st.treeId, OVERLAY_ID);
                return;
            case 'clean-places':
                void Promise.resolve(this.cleanOrphanPlaces()).then(() => {
                    if (state !== st || !this.isTreeOverviewOpen()) return;
                    st.data = DataManager.getData();
                    cache.clear();
                    this.fillTreeOverviewSection('quality');
                });
                return;
            case 'split-families':
                this.closeTreeOverview();
                this.showSplitFamiliesDialog();
                return;
            case 'rod-toggle': {
                const ui = rodsUiOf(st.treeId);
                const id = target.dataset.id as RodId;
                openRodDetail(ui, ui.open === id ? null : id);
                this.rerenderTreeOverviewRods(target.dataset.key ?? null);
                return;
            }
            case 'rod-sort': {
                const kind = target.dataset.kind;
                if (!isRodSort(kind)) return;
                writeRodsSort(kind);
                this.rerenderTreeOverviewRods(target.dataset.key ?? null);
                return;
            }
            case 'rod-small': {
                const ui = rodsUiOf(st.treeId);
                ui.smallOpen = !ui.smallOpen;
                this.rerenderTreeOverviewRods(target.dataset.key ?? null);
                return;
            }
            case 'rod-more':
                rodsUiOf(st.treeId).showAll = true;
                this.rerenderTreeOverviewRods();
                return;
            case 'rod-gens':
                rodsUiOf(st.treeId).allGens = true;
                this.rerenderTreeOverviewRods();
                return;
            case 'rod-gen-more':
                rodsUiOf(st.treeId).genMore.add(Number(target.dataset.n));
                this.rerenderTreeOverviewRods();
                return;
            case 'rod-spouses-more':
                rodsUiOf(st.treeId).spousesMore = true;
                this.rerenderTreeOverviewRods();
                return;
            case 'rod-go':
                this.goToTreeOverviewRod(target.dataset.id as RodId);
                return;
            case 'rod-show':
                void this.showTreeOverviewRodInTree(target.dataset.id as RodId);
                return;
            case 'rod-page':
                void this.openTreeOverviewRodPage(target.dataset.id as RodId);
                return;
            case 'tree-pages':
                void this.openTreeOverviewPages();
                return;
            case 'research-overview':
                // The Research overview of the open tree's research, without following (spec 057 §7.5).
                this.closeTreeOverview();
                this.openResearchOverview();
                return;
            case 'rod-book':
                void this.openTreeOverviewRodBook(target.dataset.id as RodId);
                return;
            case 'rod-edit':
            case 'rod-revert':
                // Over the overview, on the overview's tree.
                this.openLineageEdit(target.dataset.id as RodId, {
                    context: { treeId: st.treeId, data: st.data, active: st.active, research: st.research },
                    action: target.dataset.tov === 'rod-revert' ? 'revert' : undefined,
                });
                return;
        }
    },

    /**
     * Births by month on touch, where the tooltip cannot be seen: a tap on a
     * column writes its month and count under the chart (a second tap on the
     * same column hides it again).
     */
    showTreeOverviewMonth(column: HTMLElement): void {
        if (!window.matchMedia(MQ_COARSE).matches) return;
        const chart = column.closest<HTMLElement>('.tov-chart');
        const detail = chart?.querySelector<HTMLElement>('.tov-month-detail');
        if (!chart || !detail) return;
        const again = column.classList.contains('is-picked');
        chart.querySelectorAll('.tov-month.is-picked').forEach(el => el.classList.remove('is-picked'));
        if (again) {
            detail.hidden = true;
            detail.textContent = '';
            return;
        }
        column.classList.add('is-picked');
        detail.textContent = column.getAttribute('aria-label') ?? '';
        detail.hidden = false;
    },

    /** "Evidence in the tree": close the overview (opening its tree first) and frame every card by its level. */
    async showEvidenceLevelsFromOverview(): Promise<void> {
        if (!state) return;
        const { treeId, active } = state;
        this.closeTreeOverview();
        if (!active) await this.switchToTree(treeId as TreeId);
        this.listenForEvidenceChanges();
        this.showEvidenceLevels();
    },

    toggleTreeOverviewSection(id: SectionId): void {
        if (!isSection(id)) return;
        const sec = document.querySelector<HTMLElement>(`#${OVERLAY_ID} .tov-sec[data-section="${id}"]`);
        const head = sec?.querySelector<HTMLElement>('.tov-sec-head');
        const body = sec?.querySelector<HTMLElement>('.tov-sec-body');
        if (!sec || !head || !body) return;
        const open = readOpen();
        const nowOpen = head.getAttribute('aria-expanded') !== 'true';
        if (nowOpen) open.add(id); else open.delete(id);
        writeOpen(open);
        head.setAttribute('aria-expanded', String(nowOpen));
        head.querySelector('.tov-chev')!.textContent = nowOpen ? '▾' : '▸';
        body.hidden = !nowOpen;
        if (nowOpen && sec.dataset.ready !== 'true' && sec.dataset.fill === undefined) this.fillTreeOverviewSection(id);
    },

    /** A new person for the rooted sections: remembered for the tree, the sections recomputed. */
    setTreeOverviewRoot(id: PersonId): void {
        if (!state || !realPerson(state.data, id)) return;
        state.rootId = id;
        rememberRoot(state.treeId, id);
        const overlay = document.getElementById(OVERLAY_ID);
        const root = overlay?.querySelector<HTMLElement>('.tov-root');
        if (root) root.innerHTML = this.treeOverviewRootHtml();
        // Family lines are not rooted, but mark the root person's lineage.
        this.rerenderTreeOverviewRods();
        // The rooted sections computed (or computing) are recomputed: an open
        // one at once, a closed one again on the idle callbacks.
        for (const sid of shownSections(ROOT_DEPENDENT)) {
            const sec = overlay?.querySelector<HTMLElement>(`.tov-sec[data-section="${sid}"]`);
            if (!sec || sec.dataset.fill === undefined) continue;
            if (sec.querySelector('.tov-sec-head')?.getAttribute('aria-expanded') === 'true') {
                this.fillTreeOverviewSection(sid);
            } else {
                delete sec.dataset.fill;
                sec.dataset.ready = 'false';
                const sum = sec.querySelector<HTMLElement>('.tov-sum');
                if (sum) sum.textContent = '';
            }
        }
        this.startTreeOverviewIdle();
    },

    /** The person popover: search, then the person in focus and the recently chosen. */
    openTreeOverviewPicker(): void {
        if (!state) return;
        const st = state;
        const overlay = document.getElementById(OVERLAY_ID);
        const button = overlay?.querySelector<HTMLElement>('.tov-root-btn');
        if (!overlay || !button) return;
        closePopover?.();
        const t = strings.treeOverview;
        const suggested: Array<{ id: PersonId; meta: string }> = [];
        if (realPerson(st.data, st.focusId)) suggested.push({ id: st.focusId as PersonId, meta: t.inFocus });
        for (const id of readRecent(st.treeId)) suggested.push({ id, meta: t.recent });
        const close = openPersonPopover({
            host: overlay, anchor: button, data: st.data, selectedId: st.rootId, suggested,
            labels: { search: t.searchPerson, list: t.rootLabel, noMatch: t.noMatch },
            onClose: () => { closePopover = null; },
            onPick: (id) => {
                this.setTreeOverviewRoot(id);
                document.querySelector<HTMLElement>(`#${OVERLAY_ID} .tov-root-btn`)?.focus();
            },
        });
        closePopover = close;
    },

    /** "Open tree" in the read-only banner: switch to the tree and show its overview again. */
    async openTreeFromOverview(): Promise<void> {
        if (!state) return;
        const { treeId } = state;
        const scroller = document.querySelector<HTMLElement>(`#${OVERLAY_ID} .tov-scroll`);
        const top = scroller?.scrollTop ?? 0;
        this.closeTreeOverview();
        await this.switchToTree(treeId as TreeId);
        await this.showTreeOverview(treeId);
        const again = document.querySelector<HTMLElement>(`#${OVERLAY_ID} .tov-scroll`);
        if (again) again.scrollTop = top;
    },

    /** "Show in tree": close the overview, open its tree, highlight the group with "Back to overview". */
    async startTreeOverviewHighlight(group: Omit<HighlightGroup, 'returnTo'>): Promise<void> {
        if (!state) return;
        const { treeId, active } = state;
        this.closeTreeOverview();
        if (!active) await this.switchToTree(treeId as TreeId);
        this.highlightGroup({ ...group, returnTo: () => void this.reopenTreeOverview(treeId) });
    },

    /** Back to the overview where it was (sections as remembered, the same scroll position). */
    async reopenTreeOverview(treeId: string): Promise<void> {
        const top = scrollMemory.get(treeId) ?? 0;
        await this.showTreeOverview(treeId);
        const scroller = document.querySelector<HTMLElement>(`#${OVERLAY_ID} .tov-scroll`);
        if (!scroller) return;
        // The sections fill after a frame: restore once they have their height.
        const restore = (): void => { scroller.scrollTop = top; };
        restore();
        requestAnimationFrame(() => setTimeout(restore, 0));
        setTimeout(restore, BUSY_DELAY_MS + BUSY_MIN_MS + 20);
    },

    /** A person's name in the lines: close the overview and centre them (opening their tree first). */
    /**
     * The Houses window (all, or those with history) or a house's page from the
     * overview (spec 145 T9): closed as for a person, the tree opened first.
     */
    async openHousesFromOverview(what: 'houses' | 'houses-history' | 'house', id?: HouseId): Promise<void> {
        if (!state) return;
        const { treeId, active } = state;
        this.closeTreeOverview();
        if (!active) await this.switchToTree(treeId as TreeId);
        if (what === 'house') { if (id) this.openHouse(id); return; }
        this.showHousesWindow(what === 'houses-history' ? { onlyHistory: true } : {});
    },

    async focusPersonFromOverview(id: PersonId): Promise<void> {
        if (!state) return;
        const { treeId, active } = state;
        this.closeTreeOverview();
        if (!active) await this.switchToTree(treeId as TreeId);
        TreeRenderer.setFocus(id);
    },
});
