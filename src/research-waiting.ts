/**
 * "Awaiting action": what the research waits on, put in order for the app —
 * to do and sent (awaiting a reply), by chip (section), by the place it is
 * done at (group), and which of the task link's actions an item offers.
 * Pure: the items come checked from research-link.ts (sanitizeWaiting); an
 * older research (no `waiting.groups`) has no phases, sections or groups.
 */

import { GROUP_TITLE_LINES, GROUP_TITLE_LINE_CHARS } from './group-title.js';
import {
    LiveBook, LiveBooks, LiveWaiting, LiveWaitingCounts, WAITING_OFF_LINE_FEATURE, WAITING_SECTIONS, WaitingGroup, WaitingInbox, WaitingLinkAction, WaitingRetry, WaitingSection, imageNumber, researchTaskRef,
} from './research-link.js';
import { bookTitle, bookWebUrl, bookWholeOnDisk, sortBooksMost } from './research-books.js';
import { getStringsForLang, type strings, type Language } from './strings.js';
import type { TaskHanded } from './research-link.js';
import type { WaitingWrites } from './research-waiting-write.js';
import { taskHandedText } from './task-handed.js';

export type WaitingPhase = 'todo' | 'sent';
/**
 * The chips' filter: all, one section, or the sections picked at once (spec 180 K2.1; none: all). The
 * place and the phase narrow apart from it (`narrowWaiting`).
 */
export type WaitingFilter = 'all' | WaitingSection | readonly WaitingSection[];

/** The sections a filter picks, in their fixed order (none: all). */
export function waitingSectionsOf(filter: WaitingFilter): WaitingSection[] {
    if (filter === 'all') return [];
    const picked: readonly string[] = typeof filter === 'string' ? [filter] : filter;
    return WAITING_SECTIONS.filter(s => picked.includes(s));
}

/** Items the small panel lists before "N more in the overview". */
export const PANEL_WAITING = 5;
/** The group items without a place of their own go to (always at the bottom). */
export const OTHER_GROUP = 'other';
/** The group every question about places goes under (spec 034 §9). */
export const PLACES_GROUP = 'places';

export function waitingPhase(w: LiveWaiting): WaitingPhase {
    return w.phase === 'sent' ? 'sent' : 'todo';
}

/** What the user can do something about now: everything but what was sent and waits for a reply. */
export function todoWaiting<T extends LiveWaiting>(items: readonly T[]): T[] {
    return items.filter(w => waitingPhase(w) === 'todo');
}

/** The count the menu, the heading, the state and the cards go by. */
export function waitingTodoCount(items: readonly LiveWaiting[]): number {
    return todoWaiting(items).length;
}

/** What of a session the work outside the directions is told from (spec 050). */
export interface WaitingOffLineSource {
    features?: readonly string[] | null;
    researches: readonly unknown[];
    waiting: readonly LiveWaiting[];
    waitingCounts?: LiveWaitingCounts;
}

/**
 * Whether Awaiting action tells the work of the directions from that outside them (spec 050): the research says it
 * (`waiting.offLine`) and has two directions or more. Otherwise nothing is marked, moved, folded or counted apart.
 */
export function waitingOffLineOn(s: Pick<WaitingOffLineSource, 'features' | 'researches'> | null | undefined): boolean {
    return !!s && !!s.features?.includes(WAITING_OFF_LINE_FEATURE) && s.researches.length >= 2;
}

/** An item whose task is outside the directions; a growing branch's question is a decision of its own, never one. */
export function isOffLine(w: LiveWaiting): boolean {
    return !!w.offLine && w.kind !== 'branch';
}

/** How many of the items to do are outside the directions: as the research counts them when that fits its list, else counted here. */
export function waitingOffLineCount(s: WaitingOffLineSource): number {
    if (!waitingOffLineOn(s)) return 0;
    const said = s.waitingCounts;
    if (said && said.todo + said.offLine === waitingTodoCount(s.waiting)) return said.offLine;
    return todoWaiting(s.waiting).filter(isOffLine).length;
}

/** The items to do without those outside the directions (all of them where the two are not told apart). */
export function waitingLineTodoCount(s: WaitingOffLineSource): number {
    return waitingTodoCount(s.waiting) - waitingOffLineCount(s);
}

/** The virtual group of the tasks to reconsider (spec 194 U4 §1): under Decide, after Hypotheses and Conflicts. */
export const REVIEW_GROUP = 'review';

/**
 * Where the tasks to reconsider stand among a phase's groups (spec 194 U4 N1): after the last group with a decision
 * (Hypotheses, Conflicts), else first (Decide is the first section).
 */
export function reviewGroupIndex(groups: readonly WaitingGroupRows[]): number {
    let at = 0;
    groups.forEach((g, i) => {
        // A place only outside the directions stands last whatever it holds (spec 050): it does not take the group with it.
        if (g.off !== g.items.length && g.items.some(w => waitingSection(w) === 'decide')) at = i + 1;
    });
    return at;
}

/** The item's chip: as the research says, else by its kind (a story or an archive's question is a decision). */
export function waitingSection(w: LiveWaiting): WaitingSection {
    if (w.section) return w.section;
    return w.kind === 'story' || w.kind === 'houseStory' || w.kind === 'permission' || w.kind === 'place' || w.kind === 'takeover' || w.kind === 'check' || w.kind === 'hypothesis'
        || w.kind === 'import' || w.kind === 'deleted' || w.kind === 'missing' || w.kind === 'conflict' ? 'decide' : 'other';
}

/** The research's order; `order` only settles what a filter left (the list comes sorted). */
export function orderWaiting<T extends LiveWaiting>(items: readonly T[]): T[] {
    return items.map((w, i) => ({ w, i }))
        .sort((a, b) => (a.w.order ?? Number.MAX_SAFE_INTEGER) - (b.w.order ?? Number.MAX_SAFE_INTEGER) || a.i - b.i)
        .map(x => x.w);
}

/**
 * The chips with their counts, in their fixed order: only sections present; none unless two or more. `review`: the
 * tasks to reconsider (spec 194 U4 §1), counted under Decide as tasks (not as one item).
 */
export function waitingChips(items: readonly LiveWaiting[], review = 0): { section: WaitingSection; count: number }[] {
    const counts = new Map<WaitingSection, number>();
    for (const w of items) counts.set(waitingSection(w), (counts.get(waitingSection(w)) ?? 0) + 1);
    if (review > 0) counts.set('decide', (counts.get('decide') ?? 0) + review);
    const chips = WAITING_SECTIONS.filter(s => counts.has(s)).map(section => ({ section, count: counts.get(section)! }));
    return chips.length >= 2 ? chips : [];
}

/** The filter in force: a section no item (or no chip) has any more falls back to all. */
export function effectiveWaitingFilter(items: readonly LiveWaiting[], filter: WaitingSection | 'all'): WaitingSection | 'all' {
    if (filter === 'all') return 'all';
    return waitingChips(items).some(c => c.section === filter) ? filter : 'all';
}

/** The sections picked still in force: those no item (or no chip) has any more drop out (none left: all). */
export function effectiveWaitingSections(items: readonly LiveWaiting[], sections: readonly WaitingSection[], review = 0): WaitingSection[] {
    const chips = waitingChips(items, review);
    return waitingSectionsOf(sections).filter(s => chips.some(c => c.section === s));
}

export function filterWaiting<T extends LiveWaiting>(items: readonly T[], filter: WaitingFilter): T[] {
    const sections = waitingSectionsOf(filter);
    return sections.length === 0 ? [...items] : items.filter(w => sections.includes(waitingSection(w)));
}

/**
 * The place and the phase an overview's Awaiting action is narrowed to (spec 180 K2.1): within each "or",
 * between them "and" (none picked: no narrowing). A place is the key of the group an item stands under by place.
 */
export interface WaitingPlacePhase {
    places: readonly string[];
    phases: readonly WaitingPhase[];
}

/** The items the place and the phase picked leave. */
export function narrowWaiting<T extends LiveWaiting>(items: readonly T[], n: WaitingPlacePhase): T[] {
    if (n.places.length === 0 && n.phases.length === 0) return [...items];
    return items.filter(w => (n.places.length === 0 || n.places.includes(waitingGroupKey(w)))
        && (n.phases.length === 0 || n.phases.includes(waitingPhase(w))));
}

/** A value of the filter's Place or Phase with how many items it has. */
export interface WaitingTagCount<K extends string = string> {
    key: K;
    /** The place's name as its group says it (null: the questions about places, or "Other"; the app names them). */
    name: string | null;
    count: number;
}

/**
 * The places of the items (after the sections picked), each with its count, in the order of their first item;
 * a place picked whose items went stays (0). None unless two or more, or one is picked (a lone value is no choice).
 */
export function waitingPlaceTags(items: readonly LiveWaiting[], picked: readonly string[] = []): WaitingTagCount[] {
    const by = new Map<string, WaitingTagCount>();
    for (const w of orderWaiting(items)) {
        const key = waitingGroupKey(w);
        const t = by.get(key);
        if (t) t.count++;
        else by.set(key, { key, name: key === PLACES_GROUP || key === OTHER_GROUP ? null : w.group?.name ?? null, count: 1 });
    }
    // "Other" (items without a place) stands last, as its group does.
    const other = by.get(OTHER_GROUP);
    if (other) {
        by.delete(OTHER_GROUP);
        by.set(OTHER_GROUP, other);
    }
    for (const key of picked) if (!by.has(key)) by.set(key, { key, name: null, count: 0 });
    const tags = [...by.values()];
    return tags.length >= 2 || picked.length > 0 ? tags : [];
}

/** The phases of the items (after the sections picked) with their counts, To do first; as the places, none for one alone. */
export function waitingPhaseTags(items: readonly LiveWaiting[], picked: readonly WaitingPhase[] = []): WaitingTagCount<WaitingPhase>[] {
    const tags = (['todo', 'sent'] as WaitingPhase[])
        .map(key => ({ key, name: null, count: items.filter(w => waitingPhase(w) === key).length }))
        .filter(t => t.count > 0 || picked.includes(t.key));
    return tags.length >= 2 || picked.length > 0 ? tags : [];
}

/** A book's group whose book is outside the research's list (spec 105, 5k): its id and the title its items say. */
export interface WaitingBookStub {
    id: string;
    title: string;
}

export interface WaitingGroupRows<T extends LiveWaiting = LiveWaiting> {
    key: string;
    /** The place (null: an item without one, in "Other"; a book's group). */
    group: WaitingGroup | null;
    items: T[];
    /** Grouped by book (spec 105 §1): the book from the research's list, or only its id and title when outside it. */
    book?: LiveBook | WaitingBookStub;
    /** The first group without a book after its phase's books ("No book" stands before it). */
    afterBooks?: true;
    /**
     * "Most tasks" (spec 105 U4 §4): the first book of its part — to download
     * or whole on disk — with how many books the part has in the phase; only
     * when the phase has books of both parts ("To download · N books" before it).
     */
    part?: { kind: BookPart; count: number };
    /** How many of its items are outside the directions (spec 050); only when the groups are made with `offLine`. */
    off?: number;
}

/** A part of the books in "Most tasks": to download (images missing or not known), whole on disk. */
export type BookPart = 'download' | 'disk';

/** A book's group: what the research's list says of the book (null: a book outside the list, its title only). */
export function listedBook(b: LiveBook | WaitingBookStub | undefined): LiveBook | null {
    return b && 'tasks' in b ? b : null;
}

/** Groups by the place an item is done at (as before), or by its one book (spec 105 §1). */
export type WaitingGroupBy = 'archive' | 'book';

/** How the groups are made: by place or by book, and the research's books (`/status.books`). */
export interface WaitingGroupOpts {
    by?: WaitingGroupBy;
    books?: LiveBooks | null;
    /** The work outside the directions told apart (`waitingOffLineOn`): places with nothing else after the rest. */
    offLine?: boolean;
}

/** The key of a book's group. */
export const BOOK_GROUP_PREFIX = 'book:';

/** The key of the group an item goes under: "Places" for a question about places, its place, else "other". */
export function waitingGroupKey(w: LiveWaiting): string {
    return w.kind === 'place' ? PLACES_GROUP : w.group?.key ?? OTHER_GROUP;
}

/** The book an item is grouped under (a question about places never: it stays under "Places"). */
function itemBook(w: LiveWaiting): string | null {
    return w.book && w.kind !== 'place' ? w.book : null;
}

/** The key of a group's fold "Outside the directions" in `waitingView.open` (spec 050; closed unless opened). */
export function waitingOffLineKey(phase: WaitingPhase, group: string): string {
    return `offline:${phase}:${group}`;
}

/**
 * The keys of the overview's `waitingView.open` that unfold an item: its phase, its place's group and, when
 * it has a book, its book's group (whichever way the groups are made, the item stands under one of them).
 */
export function waitingItemOpenKeys(w: LiveWaiting): string[] {
    const phase = waitingPhase(w);
    const keys = [`phase:${phase}`, `group:${phase}:${waitingGroupKey(w)}`];
    const book = itemBook(w);
    if (book) keys.push(`group:${phase}:${BOOK_GROUP_PREFIX}${book}`);
    if (isOffLine(w)) {
        keys.push(waitingOffLineKey(phase, waitingGroupKey(w)));
        if (book) keys.push(waitingOffLineKey(phase, BOOK_GROUP_PREFIX + book));
    }
    return keys;
}

/** The title of a book outside the research's list: as its item's inbox names it, else its id. */
function stubTitle(w: LiveWaiting, id: string): string | null {
    const inbox = w.inbox;
    return inbox?.book && (!inbox.recordset || inbox.recordset === id) ? inbox.book : null;
}

/**
 * Items by their place in the order given, each group where its first item
 * stands; with `byBook` an item of one book goes under its book instead.
 */
function groupInOrder<T extends LiveWaiting>(items: readonly T[], opts: WaitingGroupOpts = {}): WaitingGroupRows<T>[] {
    const byBook = opts.by === 'book';
    const groups = new Map<string, WaitingGroupRows<T>>();
    for (const w of items) {
        // A file of a book's inbox set aside is done at its book, whatever the groups: under its book always.
        const book = byBook || w.kind === 'aside' ? itemBook(w) : null;
        if (book) {
            const key = BOOK_GROUP_PREFIX + book;
            let g = groups.get(key);
            if (!g) {
                const known = opts.books?.list.find(b => b.id === book) ?? null;
                g = { key, group: null, items: [], book: known ?? { id: book, title: stubTitle(w, book) ?? book } };
                groups.set(key, g);
            } else if (!listedBook(g.book) && g.book!.title === book) {
                // A later item names the title the first one did not.
                const title = stubTitle(w, book);
                if (title) g.book = { id: book, title };
            }
            g.items.push(w);
            continue;
        }
        // The research's questions about places go under one group "Places", whatever group they name.
        const place = w.kind === 'place';
        const key = waitingGroupKey(w);
        let g = groups.get(key);
        if (!g) {
            g = { key, group: place ? null : w.group ?? null, items: [] };
            groups.set(key, g);
        }
        // An item without a place joins "other" under the research's name for it, when one came.
        if (!g.group && w.group && !place) g.group = w.group;
        g.items.push(w);
    }
    return [...groups.values()];
}

const listed = <T extends LiveWaiting>(g: WaitingGroupRows<T>): boolean => listedBook(g.book) !== null;

/**
 * The books' groups first (in the order given), then the rest, the first of them marked to stand after the books
 * ("No book"; only by book: by place a book's group holds only its files set aside, the places may have books too).
 */
function booksFirst<T extends LiveWaiting>(books: WaitingGroupRows<T>[], rest: WaitingGroupRows<T>[], byBook = true): WaitingGroupRows<T>[] {
    if (!byBook || books.length === 0 || rest.length === 0) return [...books, ...rest];
    return [...books, { ...rest[0], afterBooks: true }, ...rest.slice(1)];
}

/**
 * Items by their place, each group where its first item stands (in the
 * research's order); items without a place and the "other" group at the bottom.
 * By book (spec 105 §1): the books' groups first, each where its first item
 * stands; in "Most tasks" (`most`) the books by their tasks (sortBooksMost),
 * a book outside the research's list after them.
 */
export function groupWaiting<T extends LiveWaiting>(items: readonly T[], opts: WaitingGroupOpts = {}, most = false): WaitingGroupRows<T>[] {
    const list = groupInOrder(orderWaiting(items), opts);
    if (opts.offLine) for (const g of list) g.off = g.items.filter(isOffLine).length;
    const books = list.filter(g => g.book);
    const places = list.filter(g => !g.book);
    const otherLast = [...places.filter(g => g.key !== OTHER_GROUP), ...places.filter(g => g.key === OTHER_GROUP)];
    // Places with nothing but work outside the directions after the rest, "Other" included (spec 050).
    const offOnly = (g: WaitingGroupRows<T>): boolean => !!opts.offLine && g.off === g.items.length;
    const rest = [...otherLast.filter(g => !offOnly(g)), ...otherLast.filter(offOnly)];
    if (most) {
        const known = books.filter(listed).sort((a, b) => sortBooksMost(a.book as LiveBook, b.book as LiveBook));
        // A book outside the research's list: its images not known, so the last of the books to download.
        const disk = known.filter(g => bookWholeOnDisk(g.book as LiveBook));
        const download = [...known.filter(g => !disk.includes(g)), ...books.filter(g => !listed(g))];
        return booksFirst(markPart(download, 'download', disk.length > 0).concat(markPart(disk, 'disk', download.length > 0)), rest);
    }
    return booksFirst(books, rest, opts.by === 'book');
}

/** A part's first book marked with the part and its count (`both`: the phase has books of the other part too). */
function markPart<T extends LiveWaiting>(groups: WaitingGroupRows<T>[], kind: BookPart, both: boolean): WaitingGroupRows<T>[] {
    if (!both || groups.length === 0) return groups;
    return [{ ...groups[0], part: { kind, count: groups.length } }, ...groups.slice(1)];
}

/**
 * A phase's lines for the guessed height of the section in the own window's
 * columns: its rows without groups, else each group's band (`bandRows`),
 * "No book" and the subheadings of "Most tasks" (spec 105 U4 §4).
 */
export function waitingPhaseLines<T extends LiveWaiting>(groups: readonly WaitingGroupRows<T>[], bandRows: (g: WaitingGroupRows<T>) => number): number {
    return groups.reduce((n, g) => n + (g.key === FLAT_GROUP ? g.items.length : bandRows(g)) + (g.afterBooks ? 1 : 0) + (g.part ? 1 : 0), 0);
}

/**
 * The order of Awaiting action (spec 083 K5.1): the research's (phases,
 * places, lines), or by when an item has waited since (`at`); with the
 * research's books (spec 105 §2) also "Most tasks" — the books by their tasks;
 * with the items' gains (`waiting.gain`, spec 105 K4.1) "Most helpful" — by
 * what doing an item gains the research.
 */
export type WaitingOrder = 'recommended' | 'newest' | 'oldest' | 'most' | 'gain';
/** The orders of every research (without its books). */
export const WAITING_ORDERS: readonly WaitingOrder[] = ['recommended', 'newest', 'oldest'];
/** Every order there is (a kept one is checked against it). */
export const ALL_WAITING_ORDERS: readonly WaitingOrder[] = [...WAITING_ORDERS, 'most', 'gain'];

/** The orders offered: "Most helpful" only when the research says the gains, "Most tasks" only when it says its books (booksOn). */
export function waitingOrdersFor(books: boolean, gain = false): readonly WaitingOrder[] {
    return ALL_WAITING_ORDERS.filter(o => (o !== 'most' || books) && (o !== 'gain' || gain));
}

/** An order by when the items have waited since (its time beside the rows and after the groups' names). */
export function isTimeOrder(order: WaitingOrder): order is 'newest' | 'oldest' {
    return order === 'newest' || order === 'oldest';
}

/**
 * An order that sorts the items themselves (by time, by gain): each group
 * where its first item stands, or (the groups off) one list without them.
 */
export function isSortedOrder(order: WaitingOrder): order is 'newest' | 'oldest' | 'gain' {
    return isTimeOrder(order) || order === 'gain';
}
/** The key of a phase's one list without groups (it has no heading). */
export const FLAT_GROUP = '*';

/** When an item has waited since (`at`); null when the research did not say (or said nothing readable). */
export function waitingSince(w: LiveWaiting): number | null {
    if (!w.at) return null;
    const ts = Date.parse(w.at);
    return Number.isFinite(ts) ? ts : null;
}

/**
 * Items by when they have waited since, newest or oldest first; equal times
 * keep the research's order, items without a time come last either way, in
 * the research's order (spec 083 H2 a).
 */
export function sortWaitingByTime<T extends LiveWaiting>(items: readonly T[], order: 'newest' | 'oldest'): T[] {
    const sign = order === 'newest' ? -1 : 1;
    return orderWaiting(items).map((w, i) => ({ w, i, t: waitingSince(w) }))
        .sort((a, b) => {
            if (a.t === null || b.t === null) return a.t === b.t ? a.i - b.i : a.t === null ? 1 : -1;
            return sign * (a.t - b.t) || a.i - b.i;
        })
        .map(x => x.w);
}

/**
 * Items by what doing them gains (spec 105 K4.1): the highest score first,
 * an equal one in the research's order; items without a gain last, in the
 * research's order.
 */
export function sortWaitingByGain<T extends LiveWaiting>(items: readonly T[]): T[] {
    return orderWaiting(items).map((w, i) => ({ w, i, g: w.gain?.score ?? 0 }))
        .sort((a, b) => b.g - a.g || a.i - b.i)
        .map(x => x.w);
}

/** Items in a sorted order (by time, by gain). */
export function sortWaiting<T extends LiveWaiting>(items: readonly T[], order: 'newest' | 'oldest' | 'gain'): T[] {
    return order === 'gain' ? sortWaitingByGain(items) : sortWaitingByTime(items, order);
}

/** One phase's rows in an order: in groups, or (a sorted order only) one list without them. */
function phaseRows<T extends LiveWaiting>(items: readonly T[], order: WaitingOrder, groups: boolean, opts: WaitingGroupOpts): WaitingGroupRows<T>[] {
    // "Most tasks" is always by book: the books by their tasks, the rest by place, all within in the research's order.
    if (order === 'most') return groupWaiting(items, { ...opts, by: 'book' }, true);
    if (order === 'recommended') return groupWaiting(items, opts);
    const sorted = sortWaiting(items, order);
    if (!groups) return sorted.length > 0 ? [{ key: FLAT_GROUP, group: null, items: sorted }] : [];
    // Each group where its newest (oldest, most helpful) item stands; "Other" and "Places" too, not kept at the bottom.
    const list = groupInOrder(sorted, opts);
    return booksFirst(list.filter(g => g.book), list.filter(g => !g.book), opts.by === 'book');
}

/**
 * Both phases (after the filter), each in groups: in the research's order
 * (recommended), or by time (spec 083 K5.1, K5.2) — within each group and
 * the groups by their first item, or (`groups` off) one list per phase.
 * By book (`opts.by`, spec 105 §1; always in "Most tasks"): an item of one
 * book under its book, the books first in each phase (a book in both phases
 * when its items are), the rest by place after them.
 */
export function waitingPhases<T extends LiveWaiting>(items: readonly T[], filter: WaitingFilter,
    order: WaitingOrder = 'recommended', groups = true, opts: WaitingGroupOpts = {}): Record<WaitingPhase, WaitingGroupRows<T>[]> {
    const shown = filterWaiting(items, filter);
    return {
        todo: phaseRows(shown.filter(w => waitingPhase(w) === 'todo'), order, groups, opts),
        sent: phaseRows(shown.filter(w => waitingPhase(w) === 'sent'), order, groups, opts),
    };
}

/**
 * Whether a place's group in the overview is open until it is folded by hand:
 * under a filter, narrowed to one person (their items are what was asked for,
 * the card's ! or their page; 1209), with a new item, or a lone item (its
 * heading is there to say its place, not to hide one row behind a click); else
 * folded.
 */
export function waitingGroupOpenByDefault(items: readonly LiveWaiting[], filter: WaitingFilter | boolean, fresh: ReadonlySet<string>, person = false): boolean {
    const narrowed = typeof filter === 'boolean' ? filter : waitingSectionsOf(filter).length > 0;
    return items.length === 1 || narrowed || person || items.some(w => fresh.has(w.id));
}

/**
 * The first `n` items to do, in order, and how many more there are (the small
 * panel). Items in `focus` (one person's, from the card's !) come first and
 * are all shown, however many; the rest fill the panel up to `n` rows.
 */
export function panelWaiting<T extends LiveWaiting>(items: readonly T[], n = PANEL_WAITING,
    focus: ReadonlySet<string> = new Set()): { shown: T[]; more: number } {
    const todo = orderWaiting(todoWaiting(items));
    const first = todo.filter(w => focus.has(w.id));
    const shown = [...first, ...todo.filter(w => !focus.has(w.id))].slice(0, Math.max(n, first.length));
    return { shown, more: todo.length - shown.length };
}

/** A group of the small panel: its items shown (cut to the panel's rows) and how many it has to do in all. */
export interface PanelWaitingGroup<T extends LiveWaiting = LiveWaiting> {
    rows: WaitingGroupRows<T>;
    total: number;
}

/**
 * The small panel with the research's books (spec 105 §5, 5g): the items to
 * do in the order and groups chosen (by book, by archive, or one list), cut
 * to the panel's `n` rows as they stand in that order; the items in `focus`
 * all shown, however many. Each group keeps how many it has in all; a group
 * left without a row goes, "No book" stands before the first place after a
 * book. `more`: the items to do not shown (as panelWaiting counts them).
 */
export function panelWaitingGroups<T extends LiveWaiting>(items: readonly T[], order: WaitingOrder, groups: boolean, opts: WaitingGroupOpts = {},
    n = PANEL_WAITING, focus: ReadonlySet<string> = new Set()): { groups: PanelWaitingGroup<T>[]; shown: number; more: number } {
    const todo = todoWaiting(items);
    const all = waitingPhases(todo, 'all', order, groups, opts).todo;
    const drawn = all.flatMap(g => g.items);
    const first = drawn.filter(w => focus.has(w.id));
    const keep = new Set<T>([...first, ...drawn.filter(w => !focus.has(w.id)).slice(0, Math.max(0, n - first.length))]);
    // "No book" only by book (by place a book's group holds only its files set aside).
    const byBook = order === 'most' || opts.by === 'book';
    const out: PanelWaitingGroup<T>[] = [];
    let afterBook = false;
    let noBookSaid = false;
    for (const g of all) {
        const rows = g.items.filter(w => keep.has(w));
        if (rows.length === 0) continue;
        const { afterBooks: _drop, ...rest } = g;
        const next: WaitingGroupRows<T> = { ...rest, items: rows };
        if (g.book) afterBook = byBook;
        else if (afterBook && !noBookSaid && g.key !== FLAT_GROUP) {
            next.afterBooks = true;
            noBookSaid = true;
        }
        out.push({ rows: next, total: g.items.length });
    }
    return { groups: out, shown: keep.size, more: todo.length - keep.size };
}

/**
 * What waits on one person (their `refn`), in order: the items to do naming
 * them, and a story's new version of a couple they are part of — the same
 * items their card's ! counts.
 */
export function personWaiting<T extends LiveWaiting>(items: readonly T[], refn: string | undefined): T[] {
    if (!refn) return [];
    return orderWaiting(todoWaiting(items)).filter(w => waitingNames(w, refn) || (w.kind === 'story' && w.partner === refn));
}

/**
 * The item names the person (their REFN): as its `person`, or among everyone the task is about
 * (`personIds`, spec 150 K2.2; an older research says only `person`). One item counts once.
 */
export function waitingNames(w: Pick<LiveWaiting, 'person' | 'personIds'>, refn: string | undefined): boolean {
    return !!refn && (w.person === refn || !!w.personIds?.includes(refn));
}

/**
 * "Awaiting action" narrowed to a direction or a person (spec 150 K1.2, K2.3): the chip "Direction: … ✕" /
 * "Person: … ✕" over the list, applied before the grouping; it lasts until ✕ or the overview closes.
 */
export type WaitingScope =
    | { kind: 'line'; id: string; name: string }
    | { kind: 'person'; ref: string; name: string };

/**
 * An item within the scope: a direction's by its `research` (an item without it, of an older research, never);
 * a person's when it names them (`person`, `personIds`) or a story's new version of their couple.
 */
export function waitingInScope(w: LiveWaiting, scope: WaitingScope): boolean {
    if (scope.kind === 'line') return !!w.research && w.research === scope.id;
    return waitingNames(w, scope.ref) || (w.kind === 'story' && w.partner === scope.ref);
}

/** The items of the scope (all of them without one). */
export function scopedWaiting<T extends LiveWaiting>(items: readonly T[], scope: WaitingScope | null | undefined): readonly T[] {
    return scope ? items.filter(w => waitingInScope(w, scope)) : items;
}

/** The same scope (a direction's id, a person's REFN), whatever its name. */
export function sameWaitingScope(a: WaitingScope | null | undefined, b: WaitingScope | null | undefined): boolean {
    if (!a || !b) return !a && !b;
    return a.kind === b.kind && (a.kind === 'line' ? a.id === (b as typeof a).id : a.ref === (b as Extract<WaitingScope, { kind: 'person' }>).ref);
}

/** The order the actions stand in: Chat right next to Answer, never tucked away. */
const ACTION_ORDER: readonly WaitingLinkAction[] = ['answer', 'chat', 'file', 'note', 'folder', 'sent'];
/** Images are saved by hand: Chat leads (it is the way to talk about them). */
const IMAGES_LINK_ORDER: readonly WaitingLinkAction[] = ['chat', 'answer', 'folder', 'file', 'note', 'sent'];

/**
 * The task link's actions an item offers, in their order: only those the
 * research named at it (`actions`); null when it named none (an older
 * research: "Answer" as before). A story, an archive's question or a takeover
 * never goes by the task link; a task handed over offers nothing. What was sent is not marked sent again.
 */
export function waitingTaskActions(w: LiveWaiting): WaitingLinkAction[] | null {
    if (w.kind === 'handed') return [];
    if (!w.actions || w.kind === 'story' || w.kind === 'houseStory' || w.kind === 'permission' || w.kind === 'takeover' || w.kind === 'hypothesis'
        || w.kind === 'import' || w.kind === 'deleted' || w.kind === 'missing') return null;
    return (w.kind === 'images' ? IMAGES_LINK_ORDER : ACTION_ORDER).filter(a => w.actions!.includes(a) && !(a === 'sent' && waitingPhase(w) === 'sent'));
}

/**
 * The task a group's "Chat" opens: of its items that offer a chat, the one
 * first in the research's order (the research's chat takes up the group's
 * other waiting tasks itself); null when none offers one.
 */
export function waitingGroupChatTask(items: readonly LiveWaiting[]): string | null {
    const chat = orderWaiting(items).find(w => researchTaskRef(w.id) && waitingTaskActions(w)?.includes('chat'));
    return chat ? researchTaskRef(chat.id) : null;
}

/** Chat is the detail's main button where nothing is answered there (images are saved by hand). */
export function waitingChatLeads(w: LiveWaiting): boolean {
    return w.kind === 'images';
}

/** How long ago, in days for anything older than today ("9 days ago"), in the UI language. */
export function waitingDaysAgo(ts: number, now: number, lang: string): string {
    const day = 86_400_000;
    const days = Math.max(0, Math.floor((now - ts) / day));
    try {
        return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(-days, 'day');
    } catch {
        return `${days}`;
    }
}

/** The task link's `do` for an action (answer: none). */
export function waitingActionDo(action: WaitingLinkAction): Exclude<WaitingLinkAction, 'answer'> | undefined {
    return action === 'answer' ? undefined : action;
}

/** A piece of text: plain, or an http(s) address to be a link. */
export type TextPiece = { text: string; url?: string };

const URL_IN_TEXT = /https?:\/\/[^\s<>"'`]+/g;
/** More closing than opening brackets: the last one closes the text around the address. */
const unbalanced = (t: string): boolean => (t.match(/\)/g)?.length ?? 0) > (t.match(/\(/g)?.length ?? 0);

/**
 * Split text into plain pieces and http(s) addresses (closing punctuation
 * stays outside the link). Only addresses the URL parser takes as http(s)
 * become links; the caller sets every piece as text, never as HTML.
 */
export function textWithLinks(text: string): TextPiece[] {
    const out: TextPiece[] = [];
    let last = 0;
    for (const m of text.matchAll(URL_IN_TEXT)) {
        let raw = m[0];
        // "(see https://x.example/a)." keeps ")." out of the address.
        while (/[.,;:!?\]}»“”]$/.test(raw) || (raw.endsWith(')') && unbalanced(raw))) raw = raw.slice(0, -1);
        let url: string | null = null;
        try {
            const u = new URL(raw);
            url = u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
        } catch { /* not an address */ }
        if (!url) continue;
        const at = m.index ?? 0;
        if (at > last) out.push({ text: text.slice(last, at) });
        out.push({ text: raw, url });
        last = at + raw.length;
    }
    if (last < text.length) out.push({ text: text.slice(last) });
    return out;
}

// ==================== AN ITEM'S ACTIONS (spec 048 U6) ====================

/**
 * What an item waiting for images, a website or a check offers: images sent
 * from the app, its website, an answer, a talk with the agent, its folder.
 */
export type WaitAction = 'retry' | 'images' | 'web' | 'answer' | 'chat' | 'folder'
    // A letter, a family's question, another item answered in the app (spec 185 §1): its other actions in one list.
    | 'file' | 'sent' | 'unsent' | 'note';

/**
 * One action as shown: how it goes (its mark: `bridge` none, `terminal` the
 * terminal mark, `web` "↗" in its text) and whether an agent starts working
 * (the AI badge beside the terminal mark).
 */
export interface WaitActionView {
    key: WaitAction;
    via: 'bridge' | 'terminal' | 'web';
    ai: boolean;
}

/**
 * Images of a book: "Add images" leads, its website right beside (UIX O2 = A, Milan 4 Nov 2026).
 * "Retry with the agent" (spec 089 §1.2) leads before all when it is the main action (waitingRetryMain),
 * else it stands right after the first action.
 */
export const IMAGES_ORDER: readonly WaitAction[] = ['retry', 'images', 'web', 'answer', 'chat', 'folder'];
/** A website without a book and a check: the answer leads (after a main "Retry with the agent"). */
export const ANSWER_ORDER: readonly WaitAction[] = ['retry', 'answer', 'web', 'chat', 'folder'];
/**
 * A letter, a family's question, another item answered in the app (spec 185 §1, D5): the answer (its form rolled out),
 * a file with it, its website, then Sent / back to do, the query's text, the folder and a talk with the agent as links.
 */
export const LETTER_ORDER: readonly WaitAction[] = ['answer', 'file', 'web', 'sent', 'unsent', 'note', 'folder', 'chat'];
/** Kinds answered in the app as a letter (spec 185 §1). */
const LETTER_KINDS: ReadonlySet<string | undefined> = new Set(['letter', 'family', 'other']);

/** An item answered in the app as a letter, a family's question or another item (spec 185 §1): its kind and the research offers the answer. */
export function waitingLetterKind(w: LiveWaiting): boolean {
    return LETTER_KINDS.has(w.kind) && !!researchTaskRef(w.id) && (w.actions ? w.actions.includes('answer') : true);
}

/**
 * The research's question above an answer written in the app (spec 185 §2): what the task waits on, as the research
 * says it ('' when it says nothing more than the section's heading, "user"). The item's own text is not repeated.
 */
export function waitingAsk(w: Partial<Pick<LiveWaiting, 'on'>>): string {
    const on = (w.on ?? '').trim();
    return /^user$/i.test(on) ? '' : on;
}

/** Actions shown beside the main one (the rest under "More actions"); a wide item (≥ 760 px) one more. */
export const MAX_SECONDARY = 2;
export const MAX_SECONDARY_WIDE = 3;
/** A phone shows the main action and one more, nothing under "More actions". */
export const PHONE_SECONDARY = 1;

export interface WaitActionsContext {
    /** What the bridge takes here now (none when no bridge answers on this page). */
    writes: Pick<WaitingWrites, 'answer' | 'images'> & Partial<Pick<WaitingWrites, 'retry' | 'check' | 'file' | 'sent'>>;
    /**
     * "Retry with the agent" may stand among the actions (spec 089 §1.2): the
     * overview's item without the Deliver block only — never the small panel,
     * whose one action is the first, nor an item drawn with the Deliver block
     * (its own row there, waitingRetryEl). Default false.
     */
    retry?: boolean;
    /** The research's task links open from here (this computer, its own research). */
    links: boolean;
    /** The phone layout (the overview's sheet). */
    phone: boolean;
    /** The order of an item waiting for images (default IMAGES_ORDER). */
    order?: readonly WaitAction[];
}

/** An item waits for images of a book: kind 'images', or a website with one book (its `inbox`). */
export function waitingForImages(w: LiveWaiting): boolean {
    return w.kind === 'images' || (w.kind === 'web' && !!w.inbox);
}

/**
 * The actions of an item waiting for images, a website or a check, in their
 * order (the first is the main one); each only when the research offers it
 * (`actions`) and it can go from here: images and an answer through the
 * bridge only with `accepts.media.taskImages` / `waiting.answer`, otherwise
 * the answer by the task link as before; the terminal's actions only where
 * the task links open (never on a phone); a check is answered through the
 * bridge only where it can go (`writes.check`, spec 175 K1), else in the
 * terminal. An older research that names no actions: the answer by the task
 * link and the website. Another kind the same, once the research offers
 * "Retry with the agent" at it (waitingRetryOtherKind), or a task asking to
 * take back (`takeBack`, feature task.takeBack: its Yes / No are answered
 * here). A letter, a family's question or another item whose answer the
 * bridge takes (`waiting.answer`, spec 185 §1): LETTER_ORDER, the answer in
 * the app, a file through the bridge where it takes one, Sent / back to do
 * through the bridge where it takes them, else (and the query's text, the
 * folder, a talk with the agent) by the task link. Null for any other kind
 * (its actions stay as they are) and for a letter the bridge cannot answer.
 */
export function waitingActions(w: LiveWaiting, ctx: WaitActionsContext): WaitActionView[] | null {
    const images = waitingForImages(w);
    const letter = !images && !w.takeBack && ctx.writes.answer && waitingLetterKind(w);
    if (!images && !letter && w.kind !== 'web' && w.kind !== 'check' && !w.takeBack && !waitingRetryOtherKind(w, ctx)) return null;
    const task = researchTaskRef(w.id);
    const said = w.actions;
    const offers = (a: WaitAction): boolean => !!task && (said ? (said as readonly string[]).includes(a) : a === 'answer');
    const terminal = ctx.links && !ctx.phone;
    const out: WaitActionView[] = [];
    for (const key of images ? ctx.order ?? IMAGES_ORDER : letter ? LETTER_ORDER : ANSWER_ORDER) {
        if (key === 'retry') {
            continue;
        } else if (key === 'file') {
            if (ctx.writes.file && offers('file')) out.push({ key, via: 'bridge', ai: false });
        } else if (key === 'sent' || key === 'unsent') {
            // Sent while to do, back to do once sent (the research offers Sent; the bridge takes both, else the task link).
            const phase = waitingPhase(w);
            if (!offers('sent') || phase !== (key === 'sent' ? 'todo' : 'sent')) continue;
            if (ctx.writes.sent) out.push({ key, via: 'bridge', ai: false });
            else if (terminal && key === 'sent') out.push({ key, via: 'terminal', ai: false });
        } else if (key === 'web') {
            if (w.url) out.push({ key, via: 'web', ai: false });
        } else if (key === 'images') {
            if (images && ctx.writes.images && !ctx.phone && offers('images')) out.push({ key, via: 'bridge', ai: false });
        } else if (key === 'answer') {
            if (!offers('answer')) continue;
            // A check: its own sealed answer where it can go (spec 175 K1); the plain answer refuses it (409 waiting.no-answer).
            if (w.kind === 'check' ? ctx.writes.check === true : ctx.writes.answer) out.push({ key, via: 'bridge', ai: false });
            else if (terminal) out.push({ key, via: 'terminal', ai: false });
        } else if (terminal && offers(key)) {
            out.push({ key, via: 'terminal', ai: key === 'chat' });
        }
    }
    // Back to the agent through the bridge (no mark, no agent starts here): first when it is the main
    // action, else right after the first one; never on a phone.
    if (ctx.retry && ctx.writes.retry && !ctx.phone && w.retry?.can && task) {
        out.splice(waitingRetryMain(w.retry) ? 0 : Math.min(1, out.length), 0, { key: 'retry', via: 'bridge', ai: false });
    }
    return out;
}

/**
 * Kinds that take the actions of a website when the research offers
 * "Retry with the agent" at them (spec 089 K1.6): another item ('other'),
 * a letter, a family's question —
 * never the decisions (a takeover, a story, a place…), which keep their own.
 */
const RETRY_OTHER_KINDS: ReadonlySet<string | undefined> = new Set(['other', 'letter', 'family']);

/**
 * An item of another kind stands with the actions of a website, "Retry with
 * the agent" first (spec 089 K1.6, ANSWER_ORDER): only where the caller asks
 * for it, the bridge takes it and the research offers it at the item (`retry`),
 * never on a phone (its actions there stay as they are). An older bridge
 * without `retry`: its actions as before.
 */
function waitingRetryOtherKind(w: LiveWaiting, ctx: WaitActionsContext): boolean {
    return !!ctx.retry && !ctx.phone && !!ctx.writes.retry && !!w.retry && RETRY_OTHER_KINDS.has(w.kind);
}

/**
 * "Retry with the agent" is the item's main action (spec 089 §1.2): the
 * agent can do it now (held, stopped, ready, read on screen, or a reason the
 * app does not know); with the extension not connected or the agent without a
 * browser it is an outlined one beside the main action.
 */
export function waitingRetryMain(r: Pick<WaitingRetry, 'why'>): boolean {
    return r.why !== 'no-extension' && r.why !== 'agent-without-browser';
}

/**
 * The actions as they stand: the main one and those beside it, the rest
 * under "More actions" (none on a phone: what does not fit is not offered there).
 */
export function splitWaitingActions<T = WaitActionView>(list: readonly T[], opts: { phone: boolean; wide?: boolean }):
    { shown: T[]; more: T[] } {
    const n = 1 + (opts.phone ? PHONE_SECONDARY : opts.wide ? MAX_SECONDARY_WIDE : MAX_SECONDARY);
    return { shown: list.slice(0, n), more: opts.phone ? [] : list.slice(n) };
}

// ==================== IMAGES OF A BOOK ====================

/** Most image numbers read out of a text ("57–58"). */
const MAX_LISTED_IMAGES = 1000;

/** The numbers of a text such as "57–58", "57, 59" or "112" (ascending, each once); null when it names none or too many. */
export function parseImageRanges(text: string | undefined): number[] | null {
    if (!text) return null;
    const out = new Set<number>();
    for (const m of text.matchAll(/(\d{1,6})(?:\s*[–—-]\s*(\d{1,6}))?/g)) {
        const a = imageNumber(Number(m[1]));
        const b = m[2] !== undefined ? imageNumber(Number(m[2])) : a;
        if (a === null || b === null || b < a || b - a >= MAX_LISTED_IMAGES) return null;
        for (let n = a; n <= b; n++) out.add(n);
        if (out.size > MAX_LISTED_IMAGES) return null;
    }
    return out.size ? [...out].sort((x, y) => x - y) : null;
}

/** Numbers as runs: [57, 58, 60] → "57–58, 60". */
export function imageRanges(nums: readonly number[]): string {
    const s = [...new Set(nums)].sort((a, b) => a - b);
    const out: string[] = [];
    for (let i = 0; i < s.length;) {
        let j = i;
        while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
        out.push(j > i ? `${s[i]}–${s[j]}` : `${s[i]}`);
        i = j + 1;
    }
    return out.join(', ');
}

/**
 * What the research says of an item's images: 'full' — the missing numbers
 * are known (research 1.27); 'old' — only how many of how many; 'unknown' —
 * how many it wants is not known (a website looked at for one book).
 */
export type ImagesDetail = 'full' | 'old' | 'unknown';

export interface ImagesState {
    have: number;
    want?: number;
    missing?: number[];
    book?: string;
    images?: string;
    detail: ImagesDetail;
    /** The numbers asked for and those saved, when they can be told (from `images` and `missing`). */
    wanted?: number[];
    saved?: number[];
}

/** The numbers asked for and those saved of an inbox, as far as they can be told. */
export function inboxNumbers(inbox: WaitingInbox): { wanted: number[]; saved: number[] } | null {
    if (inbox.want === undefined) return null;
    const missing = inbox.missing ?? null;
    let wanted = parseImageRanges(inbox.images);
    if (wanted && (wanted.length !== inbox.want || (missing && missing.some(n => !wanted!.includes(n))))) wanted = null;
    // Nothing saved yet: what is missing is all it asks for.
    if (!wanted && missing && inbox.have === 0 && missing.length === inbox.want) wanted = [...missing];
    if (!wanted) return missing ? { wanted: [...missing], saved: [] } : null;
    return { wanted, saved: missing ? wanted.filter(n => !missing.includes(n)) : [] };
}

/** The state of an item's images (its inbox); null when it waits for no images of a book. */
export function imagesState(w: LiveWaiting): ImagesState | null {
    const inbox = w.inbox;
    if (!inbox || !waitingForImages(w)) return null;
    const detail: ImagesDetail = inbox.want === undefined ? 'unknown' : inbox.missing ? 'full' : 'old';
    const nums = detail === 'full' ? inboxNumbers(inbox) : null;
    return {
        have: inbox.have,
        ...(inbox.want !== undefined ? { want: inbox.want } : {}),
        ...(inbox.missing ? { missing: [...inbox.missing] } : {}),
        ...(inbox.book ? { book: inbox.book } : {}),
        ...(inbox.images ? { images: inbox.images } : {}),
        detail,
        ...(nums ? { wanted: nums.wanted, saved: nums.saved } : {}),
    };
}

/**
 * "All images added" (K044): an item waiting for images whose count it does
 * not know, its answer taken through the bridge — said as a fixed answer, the
 * task goes back to the queue (a known count comes back by itself).
 */
export function waitingAllImagesOffered(w: LiveWaiting, views: readonly WaitActionView[]): boolean {
    return imagesState(w)?.detail === 'unknown' && views.some(v => v.key === 'answer' && v.via === 'bridge');
}

// ==================== DELIVERING IMAGES (spec 105 U4 §5) ====================

/** The texts of an item's actions (`strings.live.waitingTask` of a language). */
export type WaitingTaskTexts = typeof strings.live.waitingTask;

/**
 * What an item waiting for images asks to be delivered: the numbers still
 * missing (null: not known — an older research, a count not known, none
 * left) and the title of the book whose folder they go into (null: the
 * task's own folder).
 */
export interface WaitingDeliver {
    missing: number[] | null;
    book: string | null;
}

/**
 * `bookFolder`: the book's folder can be opened from here (the research's
 * link to it). The sentence names the folder the folder step opens: the
 * book's only for a book in the research's list with its folder, the task's
 * otherwise (a book outside the list, without a folder, or no such link).
 */
export function waitingDeliver(w: LiveWaiting, books?: LiveBooks | null, bookFolder = true): WaitingDeliver {
    const img = imagesState(w);
    const missing = img?.detail === 'full' && img.missing && img.missing.length > 0 ? [...img.missing] : null;
    const id = itemBook(w);
    const listed = id && bookFolder ? books?.list.find(b => b.id === id) : undefined;
    return { missing, book: listed?.folder ? bookTitle(listed) : null };
}

/** The sentence of the Deliver block: which images, as files, into which folder. */
export function deliverSentence(d: WaitingDeliver, T: WaitingTaskTexts): string {
    if (d.missing) {
        const list = imageRanges(d.missing);
        return d.book !== null ? T.deliverBook(list, d.missing.length, d.book) : T.deliverTask(list, d.missing.length);
    }
    return d.book !== null ? T.deliverBookAny(d.book) : T.deliverTaskAny;
}

/** A step of delivering images, in their order: the archive's website, the folder, "Add images". */
export type DeliverStep = 'web' | 'folder' | 'images';

/** The website of step ①: the item's own, else its book's (or the book's archive's); null: no such step. */
export function deliverWebUrl(w: LiveWaiting, book: Pick<LiveBook, 'url' | 'archive'> | null): string | null {
    return w.url ?? (book ? bookWebUrl(book) : null);
}

/** The steps an item shows, in their order: each only when it can go from here (the next takes its number). */
export function deliverSteps(o: { web: string | null; folder: boolean; images: boolean }): DeliverStep[] {
    const out: DeliverStep[] = [];
    if (o.web) out.push('web');
    if (o.folder) out.push('folder');
    if (o.images) out.push('images');
    return out;
}

/** The numbers that arrived between two states of one item (missing before, not now). */
export function imagesArrived(before: ImagesState | null, now: ImagesState | null): number[] {
    if (!before?.missing || !now?.missing) return [];
    return before.missing.filter(n => !now.missing!.includes(n));
}

/** How many images a place's items miss together; null when none says (an older research) or none is missing. */
export function waitingGroupMissing(items: readonly LiveWaiting[]): number | null {
    let sum = 0;
    for (const w of items) sum += waitingForImages(w) ? w.inbox?.missing?.length ?? 0 : 0;
    return sum > 0 ? sum : null;
}


/**
 * How many lines a group's band adds to the guessed height of Awaiting
 * action (spec 105 U4 §1, §2): its title, one more line for every ~70
 * characters up to the cap; a book of the research's list its archive, its
 * facts and its actions; a place its actions under the title and the images
 * its items miss; "Retry all with the agent" (spec 089 §8, `retry`) one line
 * and one more kept for its confirmation beforehand (opening it never splits
 * the columns anew), the Now line its items share (`now`) one. Guessed by the
 * text's length, never measured.
 */
export function waitingGroupBandLines(title: string, head: { book?: boolean; listed?: boolean; missing?: boolean; retry?: boolean; now?: boolean }): number {
    const titleLines = Math.min(GROUP_TITLE_LINES, Math.max(1, Math.ceil(title.trim().length / GROUP_TITLE_LINE_CHARS)));
    if (head.book) return titleLines + (head.listed ? 3 : 0);
    return titleLines + 1 + (head.missing ? 1 : 0) + (head.retry ? 2 : 0) + (head.now ? 1 : 0);
}

/** Files a task takes as images of its book (`<input accept>`; the research reads PDF page by page). */
export const TASK_IMAGE_EXT: readonly string[] = ['jpg', 'jpeg', 'png', 'tif', 'tiff', 'heic', 'pdf'];
export const TASK_IMAGE_ACCEPT = TASK_IMAGE_EXT.map(e => `.${e}`).join(',');

/** A file's extension, lower case ('' = none). */
export function fileExt(name: string): string {
    const m = /\.([A-Za-z0-9]{1,8})$/.exec(name);
    return m ? m[1].toLowerCase() : '';
}

/** Why a file cannot go before it is sent: not a kind the task takes, or larger than the research takes. */
export function taskImageProblem(file: { name: string; size?: number }, maxBytes: number): 'format' | 'size' | null {
    if (!TASK_IMAGE_EXT.includes(fileExt(file.name))) return 'format';
    return (file.size ?? 0) > maxBytes ? 'size' : null;
}

/**
 * What a file manager adds to the name of a copy at its end (the research's
 * `copyless`): Finder's " 2", " copy", " copy 2" (" kopie", " Kopie", " kopia"
 * in its languages), Explorer's " - Copy", " - Copy (2)", " – kopie" and a
 * browser's " (1)". A word of a copy; a number in parentheses only when a
 * number is left before it; a bare " 2" … " 9" only after a name that is a
 * number alone, or a number and a zoomed-in part's letter ("33a 2.jpg").
 */
const COPY_WORD = /(?:\s*[-–—]\s*|\s+)(?:copy|kopie|kopia|kopija|copia|copie|копия|копія)(?:\s+\p{Nd}+|\s*\(\p{Nd}+\))?$/iu;
const COPY_PAREN = /\s*\(\p{Nd}+\)$/u;
const COPY_BARE = /^(\p{Nd}+\p{L}?)\s+[2-9]$/u;

/** A file's name without its folder, its extension and a copy's suffix (COPY_WORD), NFC. */
function nameStem(name: string): string {
    const base = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
    const dot = base.lastIndexOf('.');
    let stem = (dot > 0 ? base.slice(0, dot) : base).normalize('NFC').trim();
    const word = stem.replace(COPY_WORD, '');
    if (word !== stem && /\p{Nd}/u.test(word)) return word.trim();
    const paren = stem.replace(COPY_PAREN, '');
    if (paren !== stem && /\p{Nd}/u.test(paren)) stem = paren.trim();
    const bare = COPY_BARE.exec(stem);
    return bare ? bare[1] : stem;
}

/**
 * A date in a name (a screenshot's, a camera's: "2026-11-04 10.07",
 * "4.11.2026", "IMG_20261104_100723"): its numbers are never an image's.
 */
const DATED = [
    /(?<!\p{Nd})(?:19|20)[0-9]{2}([-._ ])(?:0?[1-9]|1[0-2])\1(?:0?[1-9]|[12][0-9]|3[01])(?!\p{Nd})/u,
    /(?<!\p{Nd})(?:0?[1-9]|[12][0-9]|3[01])([-._ ])(?:0?[1-9]|1[0-2])\1(?:19|20)[0-9]{2}(?!\p{Nd})/u,
    /(?<!\p{Nd})(?:19|20)[0-9]{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01])(?!\p{Nd})/u,
];

/** Four digits that look like a year (1500–2099): of a name with other numbers too, not taken by rule 5 when which images is not known. */
const YEAR = /^(?:1[5-9]|20)[0-9]{2}$/u;

/** The image numbers of files' names, and the files whose name gives two images asked for (not guessed). */
export interface ImageNamesRead {
    numbers: (number | null)[];
    ambiguous: { index: number; numbers: number[] }[];
}

/**
 * The image number each file's name gives, by the research's rules (its
 * `readNumbers`, so the app sends the number the research would read of the
 * same name), the first rule that gives one:
 *   1. one group of digits ("33", "IMG_0057", "snímek 8", "__0236");
 *   2. of several groups, the one number that is an image asked for (`want`):
 *      "CZ-SOA_1784_0236", "fond12_kniha3_236" — two asked for in one name
 *      ("0012_0236" of a task waiting for 12 and 236) are not guessed;
 *   3. the place of the group that changes from file to file of those given
 *      (all with as many groups; of images asked for, each one of them):
 *      "Lhota_11__025", "Lhota_11__125";
 *   4. the one zero-padded counter of three digits at least among other
 *      numbers ("…_00141_sign-4411.jpg");
 *   5. the last number before the extension — an image asked for, or any when
 *      which ones is not known but one that looks like a year (YEAR: "33 1784"
 *      is not guessed).
 * A name with a date (a screenshot's "2026-11-04 10.07") only by 1 and 4;
 * digits of another script are not read. A number outside 1–999999: none.
 */
export function readImageNumbers(names: readonly string[], want?: readonly number[] | null): ImageNamesRead {
    const wanted = new Set(want ?? []);
    const known = wanted.size > 0;
    const asked = (n: number): boolean => !known || wanted.has(n);
    const read = names.map(name => {
        const stem = nameStem(name);
        const groups = stem.match(/\p{Nd}+/gu) ?? [];
        return { groups: groups.every(g => /^[0-9]+$/.test(g)) ? groups : [], dated: DATED.some(d => d.test(stem)) };
    });
    const ambiguous: ImageNamesRead['ambiguous'] = [];
    const unsure = new Set<number>();
    const numbers: (number | undefined)[] = read.map(({ groups, dated }, i) => {
        if (groups.length === 1) return Number(groups[0]);
        if (groups.length < 2 || dated || !known) return undefined;
        const hits = [...new Set(groups.map(Number).filter(n => wanted.has(n)))];
        if (hits.length === 1) return hits[0];
        if (hits.length > 1) {
            ambiguous.push({ index: i, numbers: hits.sort((a, b) => a - b) });
            unsure.add(i);
        }
        return undefined;
    });
    // 3. The group that changes from file to file.
    const many = read.map((_, i) => i).filter(i => read[i].groups.length > 1 && !read[i].dated);
    const n = many.length ? read[many[0]].groups.length : 0;
    if (many.length > 1 && many.every(i => read[i].groups.length === n)) {
        const varying = [...Array(n).keys()].filter(k => new Set(many.map(i => Number(read[i].groups[k]))).size > 1);
        const k = varying[varying.length - 1];
        if (k !== undefined && many.every(i => asked(Number(read[i].groups[k])))) {
            for (const i of many) if (numbers[i] === undefined && !unsure.has(i)) numbers[i] = Number(read[i].groups[k]);
        }
    }
    read.forEach(({ groups, dated }, i) => {
        if (numbers[i] !== undefined || unsure.has(i) || groups.length < 2) return;
        // 4. A counter of three digits at least (a date's "04", a time's "07" are no counter).
        const padded = groups.filter(g => g.length > 2 && g.startsWith('0'));
        if (padded.length === 1) numbers[i] = Number(padded[0]);
        // 5. The last number before the extension, never of a date; which images not known,
        // never one that looks like a year among other numbers ("33 1784", "kniha_33_1784").
        else {
            const last = groups[groups.length - 1];
            if (!dated && asked(Number(last)) && (known || !YEAR.test(last))) numbers[i] = Number(last);
        }
    });
    return { numbers: numbers.map(v => v === undefined ? null : imageNumber(v)), ambiguous };
}

/** The image number one file's name says (readImageNumbers), or null. */
export function imageNumberOfName(name: string, want?: readonly number[] | null): number | null {
    return readImageNumbers([name], want).numbers[0];
}

/**
 * How a file got its number: by its name, in order to the missing ones (the
 * counts match), by hand; 'pdf' — a lone PDF the research spreads over the
 * missing numbers itself; 'unknown' — the task does not know which images it
 * wants (sent without a number). At a task that does not know how many it
 * wants (K044, `next` known): 'next' — the book's next free number as
 * foreseen; 'pdf' — a PDF, its pages from the next free on; 'unknown' — the
 * next free, not foreseen (after a PDF): each goes with the next free number
 * the research said last.
 */
export type ImageAssignHow = 'name' | 'order' | 'hand' | 'pdf' | 'unknown' | 'next';

export interface ImageAssignment {
    /** The file's place in the list given. */
    index: number;
    /** The number it goes as (`X-Strom-Image`); null: none (see `how`). */
    num: number | null;
    /** null: it needs a number before anything is sent. */
    how: ImageAssignHow | null;
    /** The number its name says (null: none). */
    nameNum: number | null;
    /** Its name says a number the task does not ask for. */
    unwanted: boolean;
    /** Its number is saved already: 'ask' — found by itself, Replace or Keep the saved one; 'yes' — chosen by hand (`X-Strom-Replace`). */
    replace: 'no' | 'ask' | 'yes';
    /** It is not sent at all (checked before): not a kind the task takes, too large. */
    problem?: 'format' | 'size';
    /** A number chosen by hand that another file has by hand too (it needs another before anything goes). */
    twice?: number;
}

export interface ImagesAssigned {
    files: ImageAssignment[];
    /** Files without a number that need one (sending waits). */
    needAssign: number;
    /** Files whose number is saved already, not decided yet (sending waits). */
    needDecide: number;
    /** Files that will be sent. */
    sendable: number;
}

/**
 * Give files their image numbers (spec 048 §3). `want`: the numbers the task
 * asks for (null: not known — every file goes without a number); `have`:
 * those saved already. In turn: a number chosen by hand (`chosen`, by the
 * file's index; a saved one = replace it); the number of the file's name
 * when asked for and free; the files left, by name, in order to the missing
 * numbers left — only when they are as many; a lone PDF left goes without a
 * number (the research spreads its pages); the rest stay without one.
 */
export function assignImages(files: readonly { name: string; size?: number }[], want: readonly number[] | null, have: readonly number[],
    opts: { chosen?: readonly (number | null | undefined)[]; maxBytes?: number; next?: number } = {}): ImagesAssigned {
    const wanted = want ? new Set(want) : null;
    const saved = new Set(have);
    // The names read together, as the research reads a folder's files (a number that changes from file to file).
    const named = readImageNumbers(files.map(f => f.name), want).numbers;
    const out: ImageAssignment[] = files.map((f, index) => {
        const problem = opts.maxBytes !== undefined ? taskImageProblem(f, opts.maxBytes) : TASK_IMAGE_EXT.includes(fileExt(f.name)) ? null : 'format';
        const nameNum = named[index];
        return {
            index, num: null, how: null, nameNum, unwanted: !!wanted && nameNum !== null && !wanted.has(nameNum), replace: 'no',
            ...(problem ? { problem } : {}),
        };
    });
    const valid = out.filter(a => !a.problem);
    if (!wanted) {
        assignFree(valid, files, opts.chosen ?? [], opts.next);
        return summary(out);
    }
    const taken = new Set<number>();
    const give = (a: ImageAssignment, n: number, how: ImageAssignHow): void => {
        a.num = n;
        a.how = how;
        taken.add(n);
        a.replace = saved.has(n) ? (how === 'hand' ? 'yes' : 'ask') : 'no';
    };
    for (const a of valid) {
        const n = opts.chosen?.[a.index];
        if (typeof n === 'number' && wanted.has(n) && !taken.has(n)) give(a, n, 'hand');
    }
    const byName = [...valid].sort((x, y) => compareNames(files[x.index].name, files[y.index].name));
    for (const a of byName) {
        if (a.how === null && a.nameNum !== null && wanted.has(a.nameNum) && !taken.has(a.nameNum)) give(a, a.nameNum, 'name');
    }
    const left = byName.filter(a => a.how === null);
    const free = [...wanted].filter(n => !saved.has(n) && !taken.has(n)).sort((x, y) => x - y);
    if (left.length > 0 && left.length === free.length) {
        left.forEach((a, i) => give(a, free[i], 'order'));
    } else if (left.length === 1 && free.length > 1 && fileExt(files[left[0].index].name) === 'pdf') {
        left[0].how = 'pdf';
    }
    return summary(out);
}

/**
 * Numbers at a task that does not know which images it wants (K044), in the
 * files' order: a number chosen by hand (another file with the same one by
 * hand needs another); every other file the book's next free number as
 * foreseen from `next` on (each past every number before it, as the
 * research counts: highest + 1) — never the number of its name, which may
 * be anything ("IMG_4821.JPG") and would leave a gap in the book. A PDF
 * starts at the next free (its pages after it) and nothing after it is
 * foreseen ('unknown': the next free the research says when it goes).
 * `next` not known (an older research): only the hand; the rest goes
 * without a number.
 */
function assignFree(valid: ImageAssignment[], files: readonly { name: string }[], chosen: readonly (number | null | undefined)[], next: number | undefined): void {
    const taken = new Set<number>();
    for (const a of valid) {
        const n = chosen[a.index];
        if (typeof n !== 'number') continue;
        if (taken.has(n)) a.twice = n;
        else taken.add(n);
    }
    let counter = next ?? null;
    for (const a of valid) {
        const n = chosen[a.index];
        if (a.twice !== undefined) {
            a.how = null;
            continue;
        }
        if (typeof n === 'number') {
            a.num = n;
            a.how = 'hand';
            if (counter !== null) counter = Math.max(counter, n + 1);
            continue;
        }
        const pdf = fileExt(files[a.index].name) === 'pdf';
        if (counter === null) {
            a.how = 'unknown';
            continue;
        }
        while (taken.has(counter)) counter++;
        a.num = counter;
        a.how = pdf ? 'pdf' : 'next';
        taken.add(counter);
        // A PDF's pages are not known here: nothing after it is foreseen.
        counter = pdf ? null : counter + 1;
    }
}

function summary(files: ImageAssignment[]): ImagesAssigned {
    const valid = files.filter(a => !a.problem);
    return {
        files,
        needAssign: valid.filter(a => a.how === null).length,
        needDecide: valid.filter(a => a.replace === 'ask').length,
        sendable: valid.length,
    };
}

const compareNames = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);

/** One number a file may be given ("— choose number —" list): saved already (replaces it), or at another file. */
export interface ImageSlotOption {
    n: number;
    saved: boolean;
    /** The index of the other file that has it (the option is disabled). */
    takenBy?: number;
}

/** The numbers a file may be given, ascending: every one asked for, marked saved / at another file. */
export function imageSlotOptions(assigned: ImagesAssigned, index: number, want: readonly number[], have: readonly number[]): ImageSlotOption[] {
    const at = new Map<number, number>();
    for (const a of assigned.files) if (a.num !== null && a.index !== index) at.set(a.num, a.index);
    return [...new Set(want)].sort((x, y) => x - y).map(n => ({
        n, saved: have.includes(n), ...(at.has(n) ? { takenBy: at.get(n)! } : {}),
    }));
}

// ==================== BACK TO THE AGENT (spec 089) ====================

/** The Now line of an item that can go back to the agent: its text, and whether the extension's link follows it. */
export interface WaitingRetryReason {
    text: string;
    extLink: boolean;
}

function sameDayOf(a: Date, b: Date): boolean {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** "yesterday" / "tomorrow" in the UI language, capital-free. */
function nearDay(offset: -1 | 1, lang: Language): string {
    try {
        return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(offset, 'day');
    } catch {
        const words: Record<Language, [string, string]> = {
            en: ['yesterday', 'tomorrow'], cs: ['včera', 'zítra'], de: ['gestern', 'morgen'], pl: ['wczoraj', 'jutro'],
        };
        return words[lang][offset < 0 ? 0 : 1];
    }
}

/**
 * When an item went back last or can go back again (spec 089 §6): "18:40"
 * today, "yesterday 18:40", "tomorrow 9:12", any other day with its day and
 * month ("22. 11. 18:40", as waitingDayShort). '' for a time not given.
 */
export function retryWhenText(iso: string | undefined, now: number, lang: Language): string {
    const ts = iso ? Date.parse(iso) : NaN;
    if (!Number.isFinite(ts)) return '';
    const d = new Date(ts);
    const today = new Date(now);
    const time = new Intl.DateTimeFormat(lang, { hour: 'numeric', minute: '2-digit' }).format(d);
    if (sameDayOf(d, today)) return time;
    if (sameDayOf(d, new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1))) return `${nearDay(-1, lang)} ${time}`;
    if (sameDayOf(d, new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1))) return `${nearDay(1, lang)} ${time}`;
    return `${d.toLocaleDateString(lang, { day: 'numeric', month: 'numeric' })} ${time}`;
}

/**
 * The Now line of an item with `retry` (spec 089 §2, §6), in the UI
 * language: why it waits now by `why` (held with its host or "the archive's
 * website", stopped, ready, read on screen; the extension not connected —
 * the browser's sentence, "once connected…" and the extension's link; the
 * agent without a browser), ended by "– retried 18:40, held back again" /
 * "…waiting again" when it went back already. An unknown `why`: the
 * research's own `says` (its language, as it is); without it, no line (null).
 */
export function waitingRetryReason(w: Pick<LiveWaiting, 'retry'>, lang: Language, now: number = Date.now()): WaitingRetryReason | null {
    const r = w.retry;
    if (!r) return null;
    const S = getStringsForLang(lang);
    const R = S.live.waitingRetry;
    const B = S.research.browser;
    let text: string;
    let extLink = false;
    switch (r.why) {
        case 'held': text = r.host ? R.held(r.host) : R.heldNoHost; break;
        case 'stopped': text = R.stopped; break;
        case 'ready': text = R.ready; break;
        case 'screen': text = R.screen; break;
        case 'no-extension': text = `${B.waitNoExt} ${R.afterExt}`; extLink = true; break;
        case 'agent-without-browser': text = B.waitAgent; break;
        case 'archive-refused': return { text: R.archiveRefused, extLink: false };
        default: return r.says ? { text: r.says, extLink: false } : null;
    }
    const at = retryWhenText(r.again?.at, now, lang);
    if (at) text = `${text.replace(/[.!]$/, '')} ${r.why === 'held' ? R.againHeld(at) : R.againWaits(at)}.`;
    return { text, extLink };
}

/**
 * What goes back with an item, as its button says after its name (spec 089
 * §3): "· 2 images", "· read only", "· 2 images, read only"; '' when the
 * number is not known (or none) and it is not read on screen.
 */
export function waitingRetryCount(r: Pick<WaitingRetry, 'images' | 'screen'>, lang: Language): string {
    const R = getStringsForLang(lang).live.waitingRetry;
    const parts = [r.images ? R.images(r.images) : '', r.screen ? R.readOnly : ''].filter(Boolean);
    return parts.length ? `· ${parts.join(', ')}` : '';
}

/** The hint in place of the button of an item back three times in 24 hours (spec 089 §6); null: it can go back. */
export function waitingRetryLimitText(r: Pick<WaitingRetry, 'can' | 'until'> & { why?: string }, lang: Language, now: number = Date.now()): string | null {
    if (r.can || r.why === 'archive-refused') return null;
    return getStringsForLang(lang).live.waitingRetry.limit(retryWhenText(r.until, now, lang));
}

/**
 * What a place's "Retry all with the agent" takes back (spec 089 §4), of
 * EVERY item of the place (the bridge takes the whole place, not what a
 * filter shows): `n` the items that can go back, `images` their missing
 * images added up, `atLeast` some of them (not read on screen) do not say how
 * many, `readOnly` all of them are only read on screen, `later` those back
 * three times in 24 hours and the soonest time one of them can go back again.
 */
export interface WaitingGroupRetry {
    n: number;
    images: number;
    atLeast: boolean;
    readOnly: boolean;
    later: { n: number; until: string } | null;
}

export function waitingGroupRetry(items: readonly Pick<LiveWaiting, 'retry'>[]): WaitingGroupRetry {
    const can = items.filter(w => w.retry?.can === true).map(w => w.retry!);
    const held = items.filter(w => w.retry && w.retry.can === false && w.retry.why !== 'archive-refused').map(w => w.retry!);
    const soonest = held.map(r => r.until ?? '').filter(t => Number.isFinite(Date.parse(t)))
        .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? '';
    return {
        n: can.length,
        images: can.reduce((sum, r) => sum + (r.images ?? 0), 0),
        atLeast: can.some(r => !r.screen && r.images === undefined),
        readOnly: can.length > 0 && can.every(r => r.screen === true),
        later: held.length ? { n: held.length, until: soonest } : null,
    };
}

/** A place's counts as its texts take them: "2 tasks" and "5 images" / "at least 5 images" / "read only" ('' : none known). */
export function groupRetryParts(g: WaitingGroupRetry, lang: Language): { tasks: string; images: string } {
    const R = getStringsForLang(lang).live.waitingRetry;
    const images = g.readOnly ? R.readOnly : g.images > 0 ? (g.atLeast ? R.atLeast(R.images(g.images)) : R.images(g.images)) : '';
    return { tasks: R.tasks(g.n), images };
}

/** The count after a place's button: "(2 tasks, 5 images)", "(2 tasks, at least 5 images)", "(2 tasks, read only)", "(2 tasks)". */
export function groupRetryCountText(g: WaitingGroupRetry, lang: Language): string {
    const p = groupRetryParts(g, lang);
    return getStringsForLang(lang).live.waitingRetry.count(p.tasks, p.images);
}

/** The question of a place's confirmation (spec 089 §4): "Return 2 tasks (5 images) to the agent? …". */
export function groupRetryConfirmText(g: WaitingGroupRetry, lang: Language): string {
    const p = groupRetryParts(g, lang);
    return getStringsForLang(lang).live.waitingRetry.confirm(p.tasks, p.images);
}

/** The accessible name of a place's button: "Retry all with the agent · {place} · 2 tasks, 5 images". */
export function groupRetryAria(name: string, g: WaitingGroupRetry, lang: Language): string {
    const p = groupRetryParts(g, lang);
    return getStringsForLang(lang).live.waitingRetry.groupAria(name, p.tasks, p.images);
}

/** The muted words after a place's button: "1 only tomorrow 9:12" (without the leading "·"); null: none held by the limit. */
export function groupRetryLaterText(g: WaitingGroupRetry, lang: Language, now: number = Date.now()): string | null {
    if (!g.later) return null;
    return getStringsForLang(lang).live.waitingRetry.later(g.later.n, retryWhenText(g.later.until, now, lang));
}

/**
 * The Now line a place's band says for its items (spec 089 §2, rámec 9): when
 * two or more of its items have `retry` and all of them wait for the same
 * reason (the same `why` and `host`, and the same line as each of them would
 * say), that line and the ids of those items (their own Now line is left out,
 * as a browser note said in the band is). Null otherwise.
 */
export function waitingGroupRetryReason<T extends Pick<LiveWaiting, 'id' | 'retry'>>(items: readonly T[], lang: Language, now: number = Date.now()):
    (WaitingRetryReason & { ids: string[] }) | null {
    const withRetry = items.filter(w => !!w.retry);
    if (withRetry.length < 2) return null;
    const first = withRetry[0].retry!;
    if (withRetry.some(w => w.retry!.why !== first.why || (w.retry!.host ?? '') !== (first.host ?? ''))) return null;
    const reasons = withRetry.map(w => waitingRetryReason(w, lang, now));
    const one = reasons[0];
    if (!one || reasons.some(r => !r || r.text !== one.text)) return null;
    return { ...one, ids: withRetry.map(w => w.id) };
}

/**
 * Why an item did not go back, as its row says it (spec 089 §5): it waits for
 * something else now, it cannot go back any more, the limit (when again), the
 * research not answering (anything else: it should not happen).
 */
export function waitingRetryRefusedText(r: { code: string; until?: string; handed?: TaskHanded }, lang: Language, now: number = Date.now()): string {
    const R = getStringsForLang(lang).live.waitingRetry;
    if (r.code === 'changed') return R.errChanged;
    if (r.code === 'not' || r.code === 'none') return R.errNot;
    if (r.code === 'limit') return R.limit(retryWhenText(r.until, now, lang));
    if (r.code === 'handed') return taskHandedText(r.handed, lang, now);
    return R.errDown;
}

/** A place's refusal as its toast says it: "Nothing was returned: " + the reason (one sentence), lower case, without its period. */
export function groupRetryFailText(r: { code: string; until?: string; handed?: TaskHanded }, lang: Language, now: number = Date.now()): string {
    const first = waitingRetryRefusedText(r, lang, now).replace(/[.!?]$/, '').trim();
    return getStringsForLang(lang).live.waitingRetry.groupFail(first.charAt(0).toLocaleLowerCase(lang) + first.slice(1));
}
