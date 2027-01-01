/**
 * Research directions in the Research overview ("research" in the research,
 * id G…): the Directions section after Now (only with two or more, or one
 * with running work outside it: the row "Outside the directions"), each
 * direction's detail (generations of ancestors, its last session, Work on it,
 * Show in tree), its ⋯ menu (pause / end / restart in the research), the
 * direction named beside tasks while two or more run, and what the person
 * menu's "Find ancestors / descendants / Review again" says when the person
 * already has such a direction. Bridge text is set as text, never HTML.
 */

import { TASK_HANDED_CODE, taskHandedText } from '../task-handed.js';
import { HANDOVER_TASKS_MAX } from '../task-handover.js';
import { handedOf, handoverManyOffered } from '../task-handover-view.js';
import { phoneViewport } from './phone-research-ui.js';
import { scopedWaiting, waitingForImages } from '../research-waiting.js';
import { deviceComputerName, inDeviceMode } from './device-mode-ui.js';
import { researchMarkFlags, setResearchActionLabel } from './research-open-mark.js';
import { branchViaText, forgetBranchAnswered, noteBranchAnswered, workingWhyText } from './research-offline-ui.js';
import { DataManager } from '../data.js';
import { newestScopeReport, hasUnreadAi, activeAi, type HealthReport } from '../tree-health.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { formatLiveClock } from '../live-time.js';
import { Person, PersonId } from '../types.js';
import { LiveDirection, LiveDirectionKind, LiveWorker, ResearchDirectionDo, inShowcase, researchDeviceAllows, researchNow, researchLinkMark } from '../research-link.js';
import { uiModule } from './module.js';
import { MQ_PHONE_BAR } from '../breakpoints.js';
import { LiveFold, LiveSession, el, liveSection, researchSession, pausedText, workingHoldEl, workingSinceEl, workingRunSinceEl, runOnceTagEl, workingSavingEl, timeEl, workingNumberBadge, lightsGroup } from './research-ui.js';
import type { OverviewLinesState } from '../windows/overview-window.js';
import { shownName, fitNameHtml } from '../person-name.js';
import {
    orderDirections, withPendingOrder, moveInOrder, dropInOrder, sameOrder, DirectionOrderWriter, DirectionMove, withBusyRetry,
    foundParts, directionUnstarted, calendarDaysAgo,
} from '../research-directions.js';
import {
    DirectionStateDo, DirectionWriteRefused, createDirection, directionRetryHelps, fetchClosedSuggestions, setDirectionState, setSuggestion,
    writeDirectionOrder,
} from '../research-directions-write.js';
import { directionRefusedWhy, directionUndoRefused } from '../direction-form.js';
import { heldSentence, houseDiskFullText, houseRefusalReason } from './house-write-said.js';
import {
    type ClosedSuggestion, type LineSuggestion, sanitizeClosedSuggestions, suggestionAria, suggestionEstimate, suggestionName, suggestionPeopleTitle, suggestionWhy, withoutSuggestion,
    dropWaitingOfSuggestion,
} from '../research-suggest.js';
import { bookYears } from '../book-blocks.js';
import { undoInToast } from './toast.js';
import { announceBusy, busyStatusEl, prepareBusy } from './busy.js';
import { RowBusy, drawRowLinkBusy, drawRowMoreBusy, rowBusyStatusEl } from './row-busy.js';
import { type LiveRun, type LineRunBlock, lineRunBlock, lineRunOf, liveRuns, runCount, runLimit, runLinesOn } from '../research-runs.js';
import { lineRunWaitLine, runWithLabel } from '../research-runs-text.js';
import { runChoicesOf } from '../run-choices.js';
import { markShowcaseOff } from './sample-why.js';
import { clearQueueFilterLines } from './queue-filter-ui.js';

type Mode = 'docked' | 'overlay' | 'sheet' | 'window';

/** The direction whose detail is open (one at a time). */
let expanded: string | null = null;
/** "Paused and ended" unfolded. */
let inactiveOpen = false;
/**
 * The selected direction ('all' or a direction id; not remembered): the
 * live panel's working line and the overview's queue filter are one choice.
 */
let queueFilter = 'all';
/** The tree the selection was made in (a switch or the end of following drops it). */
let queueFilterTree: string | null = null;
/** The selection lit its people up in the tree (dropping it ends that). */
let selectionLit = false;
/** When each direction was last seen at work (ms): a selected one that stopped says since when. */
const lastAtWork = new Map<string, number>();
let listening = false;

const KIND_GLYPH: Record<LiveDirectionKind, string> = { ancestors: '↑', descendants: '↓', person: '⌕', question: '?' };

/** The person menu's research items and the direction kind each would start. */
const MENU_KIND: Record<string, LiveDirectionKind> = {
    'research-ancestors': 'ancestors',
    'research-descendants': 'descendants',
    'research-review': 'person',
};

function personByRefn(refn: string | undefined): Person | null {
    if (!refn) return null;
    return Object.values(DataManager.getData().persons).find(p => p.refn === refn) ?? null;
}

const fullName = (p: Person): string => shownName(p);

function shortDate(iso: string): string {
    const ts = Date.parse(iso);
    return Number.isFinite(ts) ? new Date(ts).toLocaleDateString(getCurrentLanguage(), { day: 'numeric', month: 'numeric' }) : '';
}

/** Two or more directions run: tasks name theirs, the queue filters by them. */
/**
 * What a direction's line says of the task at work: "Now: <task>" where no
 * Now section is seen beside it, only "being worked on" while one is (that
 * section names the task already; spec 057 D1).
 */
export function directionNowText(task: string, nowShown: boolean): string {
    return nowShown ? strings.live.dirWorkedOn : strings.live.dirNow(task);
}

export function directionsMulti(s: LiveSession | null): boolean {
    return !!s && s.researches.filter(d => d.state === 'active').length >= 2;
}

/** A task's direction name while two or more run ('' otherwise). */
export function taskDirectionName(s: LiveSession | null, research: string | undefined): string {
    if (!research || !directionsMulti(s)) return '';
    return s!.researches.find(d => d.id === research)?.name ?? '';
}

/** The selection still stands: the same tree, still followed, the direction still listed. */
function selectionHolds(s: LiveSession | null): boolean {
    return !!s && !s.ended && s.treeId !== null && s.treeId === queueFilterTree
        && s.treeId === DataManager.getCurrentTreeId() && s.researches.some(d => d.id === queueFilter);
}

/** The selected direction ('all': none). A selection that no longer stands is dropped. */
export function queueDirectionFilter(s: LiveSession | null): string {
    if (queueFilter !== 'all' && !selectionHolds(s)) {
        queueFilter = 'all';
        queueFilterTree = null;
    }
    return queueFilter;
}

export function setQueueDirectionFilter(id: string): void {
    // Another line (or All) chosen: the lines picked at once in the Queue's filter go (spec 180 K2.1).
    clearQueueFilterLines();
    queueFilter = id;
    queueFilterTree = id === 'all' ? null : researchSession()?.treeId ?? null;
}

/**
 * A redraw replaces the line controls (a line's row, All directions, a
 * queue pill): the focused one is focused again afterwards, on the same
 * direction, so a second Enter drops a selection made from the keyboard.
 * All directions, gone with the selection, hands focus to the line it
 * dropped. A control of a direction's row in the overview (its ⋯, its
 * head, its handle, an action of the row) is focused again in the row drawn
 * anew: a status read after a write draws the overview again a second or
 * more later, and took the focus away from the ⋯ it went back to. Returns
 * the step to run after the redraw (focus moved elsewhere meanwhile is left
 * alone). The focus given back never scrolls: the overview stays where it
 * was scrolled while the research goes on.
 */
export function keepLineFocus(): () => void {
    const a = document.activeElement as HTMLElement | null;
    if (!a) return () => {};
    const row = a.closest<HTMLElement>('#research-overview .research-direction[data-direction]');
    if (row && row !== a && (a.dataset.do || a.dataset.move || a.matches('.research-direction__handle, .research-direction__more, .research-direction__head'))) {
        const rowId = row.dataset.direction!;
        const control = focusSelector(a);
        return () => {
            const now = document.activeElement;
            if (now && now !== document.body && now.isConnected) return;
            focusDirectionControl(rowId, control, undefined, true);
        };
    }
    // A filter row (spec 180 K2.1; the Queue's, Awaiting action's): the same tag picked again, else its "Filter ▾"
    // (a tag taken off). What stands at the row's start (the order) keeps its focus by its own key.
    if (a.matches('#research-overview .queue-filter-row button') && !a.closest('.queue-filter-row__start')) {
        const tagId = a.dataset.filterId ?? null;
        const which = a.closest<HTMLElement>('.queue-filter-row')?.dataset.filterRow ?? 'queue';
        return () => {
            const now = document.activeElement;
            if (now && now !== document.body && now.isConnected) return;
            const row = document.querySelector<HTMLElement>(`#research-overview .queue-filter-row[data-filter-row="${which}"]`);
            const again = tagId ? [...(row?.querySelectorAll<HTMLElement>('.queue-filter-tag') ?? [])].find(e => e.dataset.filterId === tagId) : null;
            (again ?? row?.querySelector<HTMLElement>('.queue-filter-btn'))?.focus({ preventScroll: true });
        };
    }
    const id = a.dataset.direction;
    if (!id) return () => {};
    const sel = a.matches('#live-panel button.live-line, #live-panel .live-lines-all') ? '#live-panel button.live-line'
        : a.matches('#research-overview .research-overview__queue-filters .research-overview__filter')
            ? '#research-overview .research-overview__queue-filters .research-overview__filter' : null;
    if (!sel) return () => {};
    return () => {
        const now = document.activeElement;
        if (now && now !== document.body && now.isConnected) return;
        const all = [...document.querySelectorAll<HTMLElement>(sel)];
        (all.find(e => e.dataset.direction === id) ?? all[0])?.focus({ preventScroll: true });
    };
}

/** A direction's glyph (↑ ↓ ⌕ ?; "·" for one that does not say its kind). */
export function directionGlyph(d: LiveDirection | undefined): string {
    return d?.direction ? KIND_GLYPH[d.direction] : '·';
}

/** One working line: a direction with its workers, or the work outside the directions (id null). */
export interface WorkingLine {
    id: string | null;
    direction?: LiveDirection;
    workers: LiveWorker[];
}

/** The work grouped by direction in the order the bridge sends it; work outside any is one group, last. */
export function workingLineGroups(s: LiveSession): WorkingLine[] {
    const out: WorkingLine[] = [];
    const outside: LiveWorker[] = [];
    for (const w of s.working) {
        const d = w.research ? s.researches.find(x => x.id === w.research) : undefined;
        if (!d) {
            outside.push(w);
            continue;
        }
        let g = out.find(x => x.id === d.id);
        if (!g) out.push(g = { id: d.id, direction: d, workers: [] });
        g.workers.push(w);
    }
    if (outside.length > 0) out.push({ id: null, workers: outside });
    return out;
}

/** Lines at work now (a paused run does not count). */
export function workingLineCount(groups: readonly WorkingLine[]): number {
    return groups.filter(g => g.workers.some(w => !w.paused)).length;
}

/**
 * The panel groups the work by direction: two or more lines at work, or a
 * selection standing (its line stays after it stops). One line: as before.
 */
export function linesMulti(s: LiveSession | null): boolean {
    if (!s || s.ended) return false;
    return workingLineCount(workingLineGroups(s)) >= 2 || queueDirectionFilter(s) !== 'all';
}

/** The selected direction while the panel groups by lines (undefined: none). */
export function selectedLine(s: LiveSession | null): LiveDirection | undefined {
    if (!linesMulti(s)) return undefined;
    const sel = queueDirectionFilter(s);
    return sel === 'all' ? undefined : s!.researches.find(d => d.id === sel);
}

/** A line's glyph beside a change or task while two or more lines run and none is selected ('' otherwise). */
export function lineGlyphFor(s: LiveSession | null, research: string | undefined): string {
    if (!research || !linesMulti(s) || queueDirectionFilter(s) !== 'all') return '';
    const d = s!.researches.find(x => x.id === research);
    return d ? directionGlyph(d) : '';
}

/** The running directions in the section's order (the queue's filter pills follow it). */
export function activeDirections(s: LiveSession): LiveDirection[] {
    return orderDirections(s.researches, !!s.caps?.directionsOrder).active.filter(d => d.state === 'active');
}

/**
 * Running work no direction of the list holds: no research named, or one the
 * list does not have (the bridge sends it so for a task outside the directions).
 */
export function outsideWork(s: LiveSession): LiveWorker[] {
    return s.working.filter(w => !w.paused && (!w.research || !s.researches.some(d => d.id === w.research)));
}

/** Running, but nothing to do and nobody on it. */
function isEmpty(d: LiveDirection): boolean {
    return d.state === 'active' && d.tasks === 0 && (d.waiting ?? 0) === 0 && !d.working;
}

// ==================== DIRECTIONS MANAGED THROUGH THE BRIDGE (spec 038) ====================

/** What the Directions section may do with the followed research. */
export interface DirectionsView {
    /** The bridge writes the directions (`caps.directionsWrite`); false: an older research, the terminal's links. */
    managed: boolean;
    /** An archive, or a research waiting for its agent: shown, never changed. */
    readOnly: boolean;
    /** The bridge does not answer now: the last state shown, nothing written. */
    down: boolean;
    /** Writes go through (managed, not read-only, the bridge answers). */
    canWrite: boolean;
    /** The bridge keeps the order of work (numbers and moves). */
    ordered: boolean;
    /** Moves go through now. */
    canOrder: boolean;
    /**
     * The app on a phone without the research's bridge (touch, a phone's
     * size, the bridge not answering): read-only, a tap shows the direction
     * in the tree, one sentence says where directions are changed.
     */
    phoneOnly: boolean;
    /** Drawn from the tree without the bridge (the overview's `tree` source): what was said last, read only. */
    fromTree?: boolean;
}

/**
 * The suggested directions' actions (spec 183 §7): `write` live, `held` (the bridge does not answer: dimmed,
 * a click says why), `none` (read only: a phone without the bridge, a device without new directions, the
 * overview drawn from the tree). `what`: creating the direction, or closing the suggestion and taking it back (a
 * gateway names each on its own, spec 157 K3.8). The showcase greys them (`wireSuggestAction`).
 */
function suggestActs(view: DirectionsView, what: 'direction-new' | 'direction-suggest' = 'direction-new'): 'write' | 'held' | 'none' {
    if (inShowcase()) return 'write';
    if (view.phoneOnly || view.fromTree || !researchDeviceAllows(what)) return 'none';
    return view.canWrite ? 'write' : 'held';
}

/** The app on a phone: a touch screen of a phone's size (upright or held sideways). */
function onPhone(): boolean {
    try { return !!window.matchMedia?.('(pointer: coarse)').matches && !!window.matchMedia(MQ_PHONE_BAR).matches; } catch { return false; }
}

/** "Ended" unfolded (a research that keeps the order). */
let endedOpen = false;
/** "Suggested directions (N)" unfolded (spec 183 §1, D4): kept while the overview is open, not remembered. */
let suggestOpen = false;
/** Suggestions closed here that the research no longer had (404 `suggest.none`): the note in their place while the print stays. */
const suggestGone = new Map<string, { rev: string; at: number }>();
/** "Closed (N)" unfolded under the suggestions (spec 183 §4): its list read once each time it unfolds. */
let closedOpen = false;
/**
 * The closed suggestions read for the unfolded list: the bridge and the count (`/status.suggest.closed`) they
 * were read at (another count: read again); `items` null while being read, `problem` when it failed.
 */
let closedRead: { base: string; closed: number; items: ClosedSuggestion[] | null; problem: RowProblem | null } | null = null;
/** Closed suggestions that no longer apply (404 `suggest.none` on Back to the suggestions): the note in their place until read again. */
const closedGone = new Set<string>();
/** The key of a closed suggestion's row in `rowsBusy` / `rowProblems` (never a live suggestion's or a direction's). */
const closedKey = (id: string): string => `closed:${id}`;
/** A move not in the research's status yet: the bridge it was made at, the ids in their new order, the row moved last. */
let pendingOrder: { base: string; order: string[]; moved: string } | null = null;
/** The writer of the order, one per bridge. */
let orderWriter: { base: string; writer: DirectionOrderWriter } | null = null;
/** The order is being written (the moved row's number shows a spinner). */
let orderSaving = false;
/** What a refused write says at its row (direction id → the box). */
interface RowProblem { text: string; tone: 'warn' | 'danger'; retry?: () => void; show?: () => void }
const rowProblems = new Map<string, RowProblem>();
/** Rows with a write on its way (§4, 4b: the row says it, also folded; its ⋯ and its state button wait). */
const rowsBusy = new RowBusy();
/** The bridge answered that its research is an archive (409 `directions.archive`): read-only from then on. */
let archiveSaid: string | null = null;
/** A row dragged now (its id): the overview is not redrawn under the drag. */
let dragging: string | null = null;
/** A redraw asked during a drag, done when it ends. */
let redrawAfterDrag = false;
/** The end confirmation's cleanup (null: none open). */
let endPopoverCleanup: (() => void) | null = null;

/**
 * The lines' state this window holds, for the Research overview in its own
 * window (K3): the selection, an order on its way, writes under way and
 * refused, an archive said (nothing of the bridge's address).
 */
export function directionsWindowState(s: LiveSession | null): OverviewLinesState {
    const base = s?.bridge.base ?? '';
    return {
        selected: queueDirectionFilter(s),
        pendingOrder: pendingOrder && base && pendingOrder.base === base ? [...pendingOrder.order] : null,
        orderSaving,
        busy: rowsBusy.ids(),
        shown: rowsBusy.snapshot(),
        problems: [...rowProblems].map(([id, p]) => ({ id, text: p.text, tone: p.tone, retry: !!p.retry })),
        archive: !!base && archiveSaid === base,
        ...(suggestOpen || closedOpen || suggestGone.size > 0 ? { suggest: suggestWindowState(base) } : {}),
    };
}

/** The suggested directions' state for the overview's own window (spec 183 §8). */
function suggestWindowState(base: string): NonNullable<OverviewLinesState['suggest']> {
    const read = closedRead && closedRead.base === base ? closedRead : null;
    return {
        open: suggestOpen,
        closedOpen,
        closed: read?.items ? read.items.map(c => ({ ...c })) : null,
        closedProblem: read?.problem ? { text: read.problem.text, tone: read.problem.tone, retry: !!read.problem.retry } : null,
        gone: [...suggestGone].map(([id, g]) => ({ id, rev: g.rev, at: g.at })),
        closedGone: [...closedGone],
    };
}

/**
 * The overview's own window (K3): the lines' state as the main window said it
 * (the selection, an order on its way, rows waiting or refused). Its "Try
 * again" asks the main window (`retry`); the bridge's address is never here,
 * so what was said for it stands for the window's empty one.
 */
export function applyDirectionsWindowState(st: OverviewLinesState, s: LiveSession | null, retry: (id: string) => void): void {
    queueFilter = st.selected || 'all';
    queueFilterTree = queueFilter === 'all' ? null : s?.treeId ?? null;
    const base = s?.bridge.base ?? '';
    pendingOrder = st.pendingOrder ? { base, order: [...st.pendingOrder], moved: pendingOrder?.moved ?? '' } : null;
    orderSaving = st.orderSaving;
    rowsBusy.mirror(st.busy.map(id => st.shown?.find(x => x.id === id) ?? { id, label: '', shown: false }));
    rowProblems.clear();
    for (const p of st.problems) {
        rowProblems.set(p.id, { text: p.text, tone: p.tone, ...(p.retry ? { retry: () => retry(p.id) } : {}) });
    }
    archiveSaid = st.archive ? base : null;
    // The suggestions as the main window holds them (spec 183 §8): read there, shown here.
    const sg = st.suggest;
    suggestOpen = !!sg?.open;
    closedOpen = !!sg?.closedOpen;
    suggestGone.clear();
    for (const g of sg?.gone ?? []) suggestGone.set(g.id, { rev: g.rev, at: g.at });
    closedGone.clear();
    for (const id of sg?.closedGone ?? []) closedGone.add(id);
    const problem = sg?.closedProblem;
    closedRead = {
        base, closed: s?.suggest?.closed ?? 0, items: sg?.closed ? sanitizeClosedSuggestions(sg.closed) : null,
        problem: problem ? { text: problem.text, tone: problem.tone, ...(problem.retry ? { retry: () => retry(SUGGEST_CLOSED_RETRY) } : {}) } : null,
    };
}

/** A closed suggestion as read for the unfolded "Closed (N)" (null: not read, or not among them). */
export function closedSuggestionRead(id: string): ClosedSuggestion | null {
    return closedRead?.items?.find(c => c.id === id) ?? null;
}

/** "Try again" of the closed suggestions' read asked from the overview's window (its `line-retry`). */
export const SUGGEST_CLOSED_RETRY = 'suggest:closed';

/** "Try again" at a line whose write was refused (asked from the overview's window); false: nothing to try. */
export function retryDirectionProblem(id: string): boolean {
    const retry = id === SUGGEST_CLOSED_RETRY ? closedRead?.problem?.retry : rowProblems.get(id)?.retry;
    if (!retry) return false;
    retry();
    return true;
}

/** Directions just created from the form: lit for 2 s (§2.7). */
const freshDirections = new Set<string>();

/** Light a direction just created for 2 s (its row, when the overview shows it). */
export function markFreshDirection(id: string): void {
    freshDirections.add(id);
    setTimeout(() => {
        freshDirections.delete(id);
        document.querySelector(`#research-overview .research-direction[data-direction="${CSS.escape(id)}"]`)?.classList.remove('is-new');
    }, 2000);
}

/** A row is dragged: the overview waits with its redraw (research-overview-ui). */
export function directionDragActive(): boolean {
    return dragging !== null;
}

/** A redraw the drag held back is due. */
export function directionRedrawHeld(): void {
    redrawAfterDrag = true;
}

/** Days ago in words ("yesterday", "3 days ago"); a date past a week. */
function relativeDay(iso: string): string {
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts)) return '';
    const days = calendarDaysAgo(ts, researchNow());
    if (days < 0 || days > 6) return shortDate(iso);
    try {
        return new Intl.RelativeTimeFormat(getCurrentLanguage(), { numeric: 'auto' }).format(-days, 'day');
    } catch {
        return shortDate(iso);
    }
}

/** The direction's limits in words ("up to 8 generations", "before 1750"). */
function limitTexts(d: LiveDirection): string[] {
    const L = strings.live;
    const out: string[] = [];
    if (d.limits?.generations !== undefined) out.push(L.dirLimitGen(d.limits.generations));
    if (d.limits?.before !== undefined) out.push(L.dirLimitBefore(d.limits.before));
    return out;
}

/** What a refused write of a direction said at its row ('' none), for an action elsewhere to say it too. */
export function directionProblemText(id: string): string {
    return rowProblems.get(id)?.text ?? '';
}

/**
 * What a refused direction write says at its row or in its form; `created`: a new direction (a suggestion's
 * Create, Create all…) that was not created, not a change that was not saved.
 */
export function directionRefusedText(r: DirectionWriteRefused, created = false): string {
    const L = strings.live;
    // A task handed over (spec 201): its own whole sentence.
    if (r.errorCode === TASK_HANDED_CODE) return taskHandedText(r.handed, getCurrentLanguage());
    // A failed write (500) comes with a technical sentence, often a path: the app says its own.
    const disk = houseDiskFullText(r);
    if (disk) return disk;
    const why = directionRefusedWhy(r);
    const said = houseRefusalReason(r);
    const not = (): string => why ? `${created ? L.dirNotCreated : L.dirNotSaved} ${why}` : created
        ? (said ? L.dirNotCreatedSaid(said) : L.dirNotCreated)
        : (said ? L.dirNotSavedSaid(said) : L.dirNotSaved);
    switch (r.code) {
        case 'busy': return L.dirBusy;
        case 'archive': return L.dirArchive;
        case 'network': return L.dirBridgeDown;
        case 'held': return r.held ? heldSentence(r.held) : not();
        default: return not();
    }
}

/** The state a write leads to. */
function stateAfter(what: DirectionStateDo): LiveDirection['state'] {
    return what === 'pause' ? 'paused' : what === 'done' ? 'done' : 'active';
}

/** The write that puts a direction back in `state`. */
function stateBack(state: LiveDirection['state']): DirectionStateDo {
    return state === 'paused' ? 'pause' : state === 'done' ? 'done' : 'resume';
}

/** A control that cannot act while the bridge does not answer (it says why: `why`, else the directions' sentence). */
export function holdForBridge(btn: HTMLElement, why: string = strings.live.dirBridgeDown): void {
    btn.setAttribute('aria-disabled', 'true');
    btn.classList.add('is-held');
    btn.title = why;
    btn.onclick = (e) => e.preventDefault();
}

/** Where each managed row is now (for the move animation). */
function directionRowTops(): Map<string, number> {
    const out = new Map<string, number>();
    document.querySelectorAll<HTMLElement>('#research-overview .research-direction[data-direction]').forEach(r => {
        out.set(r.dataset.direction!, r.getBoundingClientRect().top);
    });
    return out;
}

/** Rows that changed place slide there (180 ms; none with reduced motion). */
function playDirectionMoves(before: ReadonlyMap<string, number>): void {
    if (before.size === 0 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    document.querySelectorAll<HTMLElement>('#research-overview .research-direction[data-direction]').forEach(r => {
        const was = before.get(r.dataset.direction!);
        if (was === undefined || typeof r.animate !== 'function') return;
        const dy = was - r.getBoundingClientRect().top;
        if (Math.abs(dy) > 1) r.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
    });
}

/** A polite announcement for a screen reader (the order after a move). */
export function announceDirections(text: string): void {
    let region = document.getElementById('research-directions-live');
    if (!region) {
        region = el('div', 'research-directions__sr');
        region.id = 'research-directions-live';
        region.setAttribute('aria-live', 'polite');
        region.setAttribute('role', 'status');
        document.body.appendChild(region);
    }
    region.textContent = '';
    const target = region;
    requestAnimationFrame(() => { target.textContent = text; });
}

/** The ids in the section's order now (a move not yet written included). */
function shownOrder(s: LiveSession): string[] {
    const { active } = orderDirections(s.researches, true);
    const rows = pendingOrder && pendingOrder.base === s.bridge.base ? withPendingOrder(active, pendingOrder.order) : active;
    return rows.map(d => d.id);
}

/** The research version that manages the directions from the app (the older research's footer names it). */
const DIRECTIONS_WRITE_SINCE = '1.26.0';

/** The box under a row's state line: a busy research (amber) or a refusal (red), Try again when it can help. */
function directionProblemBox(p: RowProblem): HTMLElement {
    const box = el('div', `research-direction__problem is-${p.tone}`);
    box.setAttribute('role', 'alert');
    box.appendChild(el('span', undefined, p.text));
    if (p.retry) {
        const retry = el('button', 'link-button research-direction__retry', strings.live.dirRetry);
        retry.type = 'button';
        retry.dataset.do = 'retry';
        const run = p.retry;
        retry.onclick = () => run();
        box.appendChild(retry);
    }
    // The direction that is already there (a suggestion's Create, 409): "Show it" unfolds it.
    if (p.show) {
        const show = el('button', 'link-button research-direction__retry', strings.live.dirShowIt);
        show.type = 'button';
        show.dataset.do = 'show';
        const run = p.show;
        show.onclick = () => run();
        box.appendChild(show);
    }
    return box;
}

/** A selector finding the same control of a row after a redraw. */
function focusSelector(a: HTMLElement): string {
    if (a.dataset.do) return `[data-do="${CSS.escape(a.dataset.do)}"]`;
    if (a.dataset.move) return `[data-move="${CSS.escape(a.dataset.move)}"]`;
    const cls = ['research-direction__handle', 'research-direction__more', 'research-direction__head'].find(c => a.classList.contains(c));
    return cls ? `.${cls}` : '.research-direction__head';
}

/**
 * Focus a direction's control after a redraw (its head when the control is gone; `fallback` when the row is).
 * `stay`: the overview stays where it was scrolled (a redraw of the research going on, not the person's step).
 */
function focusDirectionControl(id: string, sel: string, fallback?: HTMLElement, stay = false): void {
    const row = document.querySelector<HTMLElement>(`#research-overview .research-direction[data-direction="${CSS.escape(id)}"]`);
    const target = row?.querySelector<HTMLElement>(sel) ?? row?.querySelector<HTMLElement>('.research-direction__head')
        ?? (fallback?.isConnected ? fallback : null);
    target?.focus(stay ? { preventScroll: true } : undefined);
}

/**
 * Keep the focus on a suggestion's control (or the row "Suggested directions") across a redraw of the
 * overview: the same control of the same suggestion once drawn again (spec 183 §1: the focus stays).
 */
export function keepSuggestFocus(): () => void {
    const a = document.activeElement as HTMLElement | null;
    if (!a?.closest?.('#research-overview')) return () => {};
    const row = a.closest<HTMLElement>('.research-suggest[data-suggestion], .research-suggest__closed-row[data-suggestion]');
    const sel = a.dataset.suggest ? `[data-suggest="${CSS.escape(a.dataset.suggest)}"]`
        : row && a.dataset.do ? `.${row.classList[0]}[data-suggestion="${CSS.escape(row.dataset.suggestion!)}"] [data-do="${CSS.escape(a.dataset.do)}"]`
            : null;
    if (!sel) return () => {};
    return () => {
        const now = document.activeElement;
        if (now && now !== document.body && now.isConnected) return;
        document.querySelector<HTMLElement>(`#research-overview ${sel}`)?.focus({ preventScroll: true });
    };
}

/** After a suggestion's write: its control again (redrawn), else `fallback`. */
function focusSuggestControl(id: string, fallback?: HTMLElement): void {
    const row = document.querySelector<HTMLElement>(`#research-overview .research-suggest[data-suggestion="${CSS.escape(id)}"]`);
    const target = row?.querySelector<HTMLElement>('[data-do="suggest-create"], [data-do="retry"], [data-do="show"]')
        ?? (fallback?.isConnected ? fallback : null);
    target?.focus();
}

/** A suggestion gone from the list (its ✕): the next one's Create, else the row "Suggested directions". */
function focusAfterSuggestion(at: number): void {
    const rows = document.querySelectorAll<HTMLElement>('#research-overview .research-suggest[data-suggestion]');
    const next = rows[Math.min(at, rows.length - 1)];
    const target = next?.querySelector<HTMLElement>('[data-do="suggest-create"]')
        ?? document.querySelector<HTMLElement>('#research-overview [data-suggest="toggle"]');
    target?.focus();
}

/** Where a row dragged to `y` lands: before the row whose middle is below it (the count of rows: last). */
function dropIndexAt(list: HTMLElement, y: number): number {
    const rows = [...list.querySelectorAll<HTMLElement>(':scope > .research-direction--managed')];
    const i = rows.findIndex(r => {
        const b = r.getBoundingClientRect();
        return y < b.top + b.height / 2;
    });
    return i < 0 ? rows.length : i;
}

/** The line where a dragged row lands (2 px, a dot on the left). */
function showDropLine(list: HTMLElement, index: number): void {
    const rows = [...list.querySelectorAll<HTMLElement>(':scope > .research-direction--managed')];
    let line = list.querySelector<HTMLElement>(':scope > .research-directions__drop');
    if (!line) {
        line = el('div', 'research-directions__drop');
        line.setAttribute('aria-hidden', 'true');
        list.appendChild(line);
    }
    const at = rows[index];
    const last = rows[rows.length - 1];
    const top = at ? at.offsetTop : last ? last.offsetTop + last.offsetHeight : 0;
    line.style.top = `${top - 1}px`;
}

function hideDropLine(list: HTMLElement): void {
    list.querySelector(':scope > .research-directions__drop')?.remove();
}

/** One item of a direction's ⋯ menu (null in a list: a separator). */
interface DirectionMenuItem {
    do: string;
    label: string;
    hint?: string;
    /** The research link's mark (an action through the bridge has none). */
    mark?: ReturnType<typeof researchLinkMark>;
    /** Shown but not available (`aria-disabled`; its hint says why). */
    disabled?: boolean;
    /** Something new to read in it (spec 184 §5: unread AI findings): the dot after its label. */
    dot?: boolean;
    run: () => void;
}

/** The line's newest kept report of the tree check (spec 184 §5), when its tree is the open one. */
export function lineHealthReport(s: LiveSession, lineId: string): HealthReport | null {
    if (s.treeId !== DataManager.getCurrentTreeId()) return null;
    return newestScopeReport(DataManager.getData().healthReports, { kind: 'line', id: lineId });
}

/**
 * A direction's own run as its detail, its ⋯ and its row show it (spec 126 U10 §1):
 * - `running`: its run (the research's word: also only its id, `d.run`);
 * - `starting`: its start on its way (local, queue-start.ts);
 * - `offer`: it can start, `n` tasks up next;
 * - `held`: shown but not available, `why` (with `limit` "Settings ›" beside it).
 * Null: not offered at all (an older research, an ended direction, an archive, a research waiting for its agent).
 */
export type LineRunOffer =
    | { kind: 'running'; run: LiveRun | null; id: string }
    | { kind: 'starting' }
    | { kind: 'offer'; n: number }
    | { kind: 'held'; why: string; limit: boolean; n: number; waiting?: number };

/**
 * The arc beside a worked direction's name: spinning while its agent works; still, in the warning colour, while the
 * direction's own run waits (an archive, the limit), as its state line says.
 */
function workingArc(s: LiveSession, d: LiveDirection): HTMLElement {
    const waits = runLinesOn(s.features) && lineRunOf(liveRuns(s), d.id)?.state === 'waiting';
    const arc = el('span', waits ? 'agent-mark is-wait' : 'agent-mark agent-mark--spin');
    arc.setAttribute('aria-hidden', 'true');
    return arc;
}

/** The sentence of a held direction's run (null: the action is not drawn). */
function lineRunWhy(block: LineRunBlock, runs: readonly LiveRun[]): string | null {
    const L = strings.live;
    switch (block) {
        case 'paused': return L.lineRunPaused;
        case 'empty': return L.lineRunEmpty;
        case 'limit': return L.runsLimitReached(runCount(runs));
        case 'noAgent': return L.lineRunNoAgent;
        case 'oldRun': return L.lineRunOldRun;
        case 'unknown': return L.lineRunCannot;
        default: return null;
    }
}

/** The people of a direction, as the app knows them (null: it has no person). */
export function directionPersonIds(d: LiveDirection): PersonId[] | null {
    const focus = personByRefn(d.focus);
    if (!focus) return null;
    const data = DataManager.getData();
    const out = new Set<PersonId>([focus.id]);
    const walk = (id: PersonId, next: (p: Person) => PersonId[]): void => {
        for (const n of next(data.persons[id] ?? ({} as Person))) {
            if (out.has(n) || !data.persons[n]) continue;
            out.add(n);
            walk(n, next);
        }
    };
    if (d.direction === 'ancestors') walk(focus.id, p => p.parentIds ?? []);
    else if (d.direction === 'descendants') walk(focus.id, p => p.childIds ?? []);
    else if (d.direction === 'person') {
        for (const id of focus.parentIds ?? []) out.add(id);
        for (const id of focus.childIds ?? []) out.add(id);
        for (const pid of focus.partnerships ?? []) {
            const u = data.partnerships[pid];
            if (u) out.add(u.person1Id === focus.id ? u.person2Id : u.person1Id);
        }
    }
    return [...out].filter(id => data.persons[id]);
}

/** Generation labels: parents, grandparents, then "3. gen.". */
function generationLabel(g: number): string {
    const L = strings.live;
    return g === 1 ? L.dirGenParents : g === 2 ? L.dirGenGrandparents : L.dirGen(g);
}

export const researchDirectionsMethods = uiModule({
    /**
     * "At work" by direction (two or more lines, or a selection standing):
     * a row per line (glyph, name, task, person · since · how long; the
     * agents in its tooltip), work outside the directions as one row; a
     * click selects a line (again: drops it). A selected line that stopped
     * stays last, saying since when it does not work.
     */
    appendWorkingLines(host: HTMLElement, s: LiveSession, groups: readonly WorkingLine[]): void {
        const o = strings.otherResearch;
        const sel = queueDirectionFilter(s);
        const list = el('ul', 'live-panel-list live-lines');
        host.appendChild(list);
        const now = Date.now();
        for (const g of groups) {
            if (g.id && g.workers.some(w => !w.paused)) lastAtWork.set(g.id, now);
        }
        for (const g of groups) list.appendChild(this.workingLineRow(g, sel === g.id));
        const stopped = sel !== 'all' && !groups.some(g => g.id === sel) ? s.researches.find(d => d.id === sel) : undefined;
        if (stopped) {
            const last = lastAtWork.get(stopped.id);
            const t = last ? formatLiveClock(last, now, getCurrentLanguage()) : '';
            list.appendChild(this.workingLineRow({ id: stopped.id, direction: stopped, workers: [] }, true, o.lineIdle(t)));
        }
    },

    /** One line's row: a toggle (aria-pressed) for a direction, plain text for the work outside them. */
    workingLineRow(g: WorkingLine, selected: boolean, idle?: string): HTMLElement {
        const o = strings.otherResearch;
        const li = el('li', 'live-line-item');
        const name = g.direction?.name ?? strings.live.dirOutside;
        const row = g.id ? el('button', 'live-line sel-opt') : el('div', 'live-line live-line--outside');
        if (g.id) {
            const id = g.id;
            const btn = row as HTMLButtonElement;
            btn.type = 'button';
            btn.dataset.selForm = 'row';
            btn.dataset.direction = id;
            btn.setAttribute('aria-pressed', String(selected));
            btn.onclick = () => this.selectWorkingLine(id);
            const sr = el('span', 'live-line__sr', o.lineSelectSr(name));
            btn.appendChild(sr);
        }
        if (idle) row.classList.add('is-idle');
        const who = [...new Set(g.workers.map(w => w.who).filter(Boolean))].join(', ');
        if (who) row.title = who;
        const glyph = el('span', 'live-line__glyph', g.id ? directionGlyph(g.direction) : '·');
        glyph.setAttribute('aria-hidden', 'true');
        row.appendChild(glyph);
        const main = el('span', 'live-line__main');
        main.appendChild(el('span', 'live-line__name', name));
        const working = researchSession()?.working ?? [];
        for (const w of g.workers) {
            // Two or more runs while following: each run's session number in its colour (as in the fan).
            const num = this.liveWorkingNumber(working.indexOf(w));
            const saving = workingSavingEl(w, !!w.task);
            if (w.task || num !== null || saving) {
                const task = main.appendChild(el('span', 'live-line__task'));
                if (num !== null) task.appendChild(workingNumberBadge(num));
                if (w.task) task.append(w.task);
                if (saving) task.appendChild(saving);
            }
            const meta = el('span', 'live-line__meta');
            const person = personByRefn(w.person);
            const parts: (string | HTMLElement)[] = [];
            if (person) parts.push(fullName(person));
            else if (w.person) parts.push(w.person);
            // How the task helps its line, or its branch outside the lines (under the line's name: without it).
            const s = researchSession();
            const why = s ? workingWhyText(w, s, true) : '';
            if (why) parts.push(el('span', 'live-line__why', why));
            if (w.paused) parts.push(el('span', 'live-paused', pausedText(w)));
            else {
                const since = workingSinceEl(w);
                if (since) parts.push(since);
                const runSince = workingRunSinceEl(w, s?.runs);
                if (runSince) parts.push(runSince);
                const hold = workingHoldEl(w);
                if (hold) parts.push(hold);
            }
            parts.forEach((part, i) => meta.append(...(i > 0 ? [' · ', part] : [part])));
            if (parts.length > 0) main.appendChild(meta);
        }
        if (idle) main.appendChild(el('span', 'live-line__meta', idle));
        row.appendChild(main);
        li.appendChild(row);
        return li;
    },

    /** A click on a line: selected (lit up in the tree, Changes and Up next narrowed), again: all lines. */
    selectWorkingLine(id: string): void {
        this.setWorkingLine(queueDirectionFilter(researchSession()) === id ? 'all' : id);
    },

    /**
     * Select a direction ('all': none) for the panel and the overview's
     * queue alike; its people lit up in the tree with the overview's
     * "Show in tree" (the rest dimmed). Dropping it ends that light.
     */
    setWorkingLine(id: string): void {
        if (!listening) {
            listening = true;
            window.addEventListener('strom:tree-switched', () => this.syncLineSelection());
        }
        setQueueDirectionFilter(id);
        const s = researchSession();
        const d = id === 'all' ? undefined : s?.researches.find(x => x.id === id);
        const ids = d ? directionPersonIds(d) ?? [] : [];
        if (d && ids.length > 0) {
            // Dropped meanwhile (a tree switch): the same people until the light ends with the selection.
            let lit = ids;
            this.startPersonHighlight('direction', d.name, ids, () => {
                if (queueDirectionFilter(researchSession()) === d.id) lit = directionPersonIds(d) ?? [];
                return lit;
            });
            selectionLit = true;
        } else {
            this.endLineHighlight();
        }
        this.renderLivePanel();
    },

    /** A selection that no longer stands (another tree, following ended) is dropped with its light. */
    syncLineSelection(): void {
        if (queueDirectionFilter(researchSession()) === 'all' && selectionLit) this.endLineHighlight();
    },

    /** End the tree's light the selection started (another highlight since is left alone). */
    endLineHighlight(): void {
        if (selectionLit && this.evidenceHighlightKind() === 'direction') this.endEvidenceHighlight();
        selectionLit = false;
    },

    /** The Directions section of the overview (two or more directions). */
    appendOverviewDirections(body: HTMLElement, s: LiveSession, fold: LiveFold, mode: Mode, nowShown = false): void {
        const view = this.directionsView(s);
        if (view.managed) {
            this.appendManagedDirections(body, s, fold, mode, view, nowShown);
            return;
        }
        const outside = outsideWork(s);
        // One direction is the whole research, unless work runs outside it.
        if (s.researches.length < 2 && (s.researches.length === 0 || outside.length === 0)) return;
        const L = strings.live;
        const { active, inactive } = orderDirections(s.researches);
        const host = liveSection(body, { ...fold, title: L.dirTitle(active.length) });
        host.classList.add('research-directions');
        const list = el('div', 'research-directions__list');
        host.appendChild(list);
        // Work outside the directions is worked on: first, unless a direction is too.
        const outsideRow = outside.length > 0 ? this.outsideDirectionRow(outside, mode) : null;
        if (outsideRow && !active.some(d => d.working)) list.appendChild(outsideRow);
        for (const d of active) list.appendChild(this.directionRow(s, d, mode));
        if (outsideRow && !outsideRow.isConnected) list.appendChild(outsideRow);
        if (inactive.length > 0) {
            const toggle = el('button', 'research-directions__inactive');
            toggle.type = 'button';
            toggle.setAttribute('aria-expanded', String(inactiveOpen));
            const chevron = el('span', 'live-section__chevron', inactiveOpen ? '▾' : '▸');
            chevron.setAttribute('aria-hidden', 'true');
            toggle.append(chevron, el('span', undefined, L.dirInactive(inactive.length)));
            toggle.onclick = () => {
                inactiveOpen = !inactiveOpen;
                this.renderResearchOverview();
            };
            list.appendChild(toggle);
            if (inactiveOpen) for (const d of inactive) list.appendChild(this.directionRow(s, d, mode));
        }
        // An older research: the directions are changed in its terminal; a newer one changes them here.
        if (!this.activeResearchNoAgent()) host.appendChild(el('p', 'research-directions__foot', L.dirOldResearch(DIRECTIONS_WRITE_SINCE)));
    },

    /** What the Directions section may do with the followed research now. */
    directionsView(s: LiveSession): DirectionsView {
        const managed = !!s.caps?.directionsWrite;
        // The showcase (spec 143 K4.1): its lines only shown, "+ New line" greyed.
        const readOnly = managed && (this.activeResearchNoAgent() || archiveSaid === s.bridge.base || inShowcase());
        const down = s.lostSince !== null;
        const ordered = managed && !!s.caps?.directionsOrder && !readOnly;
        const phoneOnly = managed && !readOnly && down && onPhone();
        return { managed, readOnly, down, canWrite: managed && !readOnly && !down, ordered, canOrder: ordered && !down, phoneOnly };
    },

    /**
     * The Directions section of a research that manages them through its
     * bridge: always while the research is active (an empty state with + New
     * direction), the bridge's order of work numbered (paused ones in it),
     * moves by drag, arrows or Alt+↑↓, the state changed right here, ended
     * ones folded below. An archive shows them read-only.
     */
    appendManagedDirections(body: HTMLElement, s: LiveSession, fold: LiveFold,
        mode: Mode, view: DirectionsView, nowShown = false): void {
        const L = strings.live;
        const outside = outsideWork(s);
        const viewOnly = view.readOnly || view.phoneOnly;
        if (viewOnly && s.researches.length < 2 && (s.researches.length === 0 || outside.length === 0)) return;
        if (pendingOrder && pendingOrder.base !== s.bridge.base) pendingOrder = null;
        const { active: listed, inactive: ended } = orderDirections(s.researches, true);
        const rows = pendingOrder ? withPendingOrder(listed, pendingOrder.order) : listed;
        let aside: HTMLElement | undefined;
        // A new line on a device: when its gateway takes it (spec 157 K3.2). The showcase: greyed, it says why.
        const showcase = inShowcase();
        const canNew = (!viewOnly || showcase) && researchDeviceAllows('direction-new');
        const newOff = (add: HTMLElement): HTMLElement => markShowcaseOff(add, researchLinkMark('direction'), L.dirFormNew);
        if (canNew) {
            const add = el('button', 'link-button research-directions__new', L.dirNew);
            add.type = 'button';
            add.dataset.do = 'new';
            if (showcase) newOff(add);
            else if (view.down) holdForBridge(add);
            else add.onclick = () => this.openDirectionForm({ mode: 'new', returnFocus: add });
            aside = add;
        }
        // No directions at all: the title without a count, above the empty state.
        const title = rows.length === 0 ? L.dirTitleEmpty : L.dirTitle(rows.filter(d => d.state === 'active').length);
        const host = liveSection(body, { ...fold, title, aside });
        host.classList.add('research-directions', 'research-directions--managed');
        if (view.readOnly && !showcase) host.appendChild(el('p', 'research-directions__note', L.dirArchive));
        else if (view.phoneOnly) host.appendChild(el('p', 'research-directions__note', L.dirPhoneOnly));
        else if (view.down) host.appendChild(el('p', 'research-directions__note is-warn', L.dirBridgeDown));
        const orderMode = s.caps?.orderMode;
        if (orderMode && rows.length >= 2 && view.ordered) {
            host.appendChild(el('p', 'research-directions__note', orderMode === 'strict' ? L.dirOrderStrict : L.dirOrderWeight));
        }
        if (rows.length === 0 && canNew) {
            const empty = el('div', 'research-directions__empty');
            empty.appendChild(el('p', 'research-directions__empty-text', L.dirEmptyNew));
            const add = el('button', 'secondary research-directions__empty-new', L.dirNew);
            add.type = 'button';
            add.dataset.do = 'new';
            if (showcase) newOff(add);
            else if (view.down) holdForBridge(add);
            else add.onclick = () => this.openDirectionForm({ mode: 'new', returnFocus: add });
            empty.appendChild(add);
            host.appendChild(empty);
        }
        const list = el('div', 'research-directions__list');
        host.appendChild(list);
        rows.forEach((d, i) => list.appendChild(this.managedDirectionRow(s, d, mode, i + 1, rows.length, view, nowShown)));
        if (view.canOrder) this.wireDirectionDrop(list);
        // Work outside the directions has no number and no place in the order: below them (none without directions);
        // a research that groups it by branches shows them there, above the ended ones.
        const branches = rows.length > 0 && this.appendOffLineSection(list, s, mode, view.canWrite, outside);
        if (!branches && outside.length > 0 && rows.length > 0) list.appendChild(this.outsideDirectionRow(outside, mode));
        if (ended.length > 0) {
            const toggle = el('button', 'research-directions__inactive');
            toggle.type = 'button';
            toggle.dataset.ended = 'true';
            toggle.setAttribute('aria-expanded', String(endedOpen));
            const chevron = el('span', 'live-section__chevron', endedOpen ? '▾' : '▸');
            chevron.setAttribute('aria-hidden', 'true');
            toggle.append(chevron, el('span', undefined, L.dirEnded(ended.length)));
            toggle.onclick = () => {
                endedOpen = !endedOpen;
                this.renderResearchOverview();
            };
            list.appendChild(toggle);
            if (endedOpen) for (const d of ended) list.appendChild(this.endedDirectionRow(d, mode, view));
        }
        // Last in the section (also under the empty state): what the research suggests creating (spec 183).
        this.appendSuggestSection(list, s, mode, view);
    },

    /**
     * "Suggested directions (N)" folded at the end of the Directions section (spec 183 §1): nothing without
     * suggestions (closed ones alone add no row) or in an archive; unfolded, a sentence and the suggestions
     * in the research's order. No mark, no badge, nothing in the section's head.
     */
    appendSuggestSection(list: HTMLElement, s: LiveSession, mode: Mode, view: DirectionsView): void {
        const sg = s.suggest;
        for (const [id, g] of suggestGone) if (g.rev !== sg?.rev) suggestGone.delete(id);
        if (!sg || sg.items.length === 0 || (view.readOnly && !inShowcase())) return;
        const L = strings.live;
        const toggle = el('button', 'research-directions__inactive research-suggest__toggle');
        toggle.type = 'button';
        toggle.dataset.suggest = 'toggle';
        toggle.setAttribute('aria-expanded', String(suggestOpen));
        toggle.setAttribute('aria-controls', 'research-suggest-list');
        const chevron = el('span', 'live-section__chevron', suggestOpen ? '▾' : '▸');
        chevron.setAttribute('aria-hidden', 'true');
        toggle.append(chevron, el('span', undefined, L.sugRow(sg.items.length)));
        toggle.onclick = () => {
            // Here at once (the overview's own window: the main window holds it too).
            suggestOpen = !suggestOpen;
            this.toggleSuggestions(suggestOpen);
            document.querySelector<HTMLElement>('#research-overview [data-suggest="toggle"]')?.focus();
        };
        list.appendChild(toggle);
        if (!suggestOpen) return;
        list.appendChild(el('p', 'research-suggest__intro', L.sugIntro));
        // The last known state (the bridge does not answer, or drawn from the tree): when the research said it.
        if ((view.down || view.fromTree) && !view.phoneOnly && sg.at) {
            const at = new Date(sg.at);
            if (Number.isFinite(at.getTime())) {
                list.appendChild(el('p', 'research-suggest__asof', L.sugAsOf(at.toLocaleString(getCurrentLanguage(), {
                    day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit',
                }))));
            }
        }
        const items = el('div', 'research-suggest__list');
        items.id = 'research-suggest-list';
        items.setAttribute('role', 'list');
        const rows = sg.items.map(x => this.suggestionRow(s, x, mode, view));
        // A suggestion that no longer applies: its note where it was.
        const gone = [...suggestGone.values()].sort((a, b) => a.at - b.at);
        for (const g of gone) {
            const note = el('p', 'research-suggest__gone', L.sugGone);
            note.setAttribute('role', 'status');
            rows.splice(Math.min(g.at, rows.length), 0, note);
        }
        items.append(...rows);
        list.appendChild(items);
        this.appendSuggestFoot(list, s, mode, view);
        // A device without new directions (the phone's own sentence stands above the section): where they are created.
        if (!inShowcase() && !view.phoneOnly && !view.fromTree && !researchDeviceAllows('direction-new')) {
            list.appendChild(el('p', 'research-directions__note research-suggest__where', L.dirPhoneOnly));
        }
    },

    /** "Suggested directions (N)" unfolded or folded (kept while the overview is open). */
    toggleSuggestions(open: boolean): void {
        suggestOpen = open;
        this.renderResearchOverview();
    },

    /** "Closed (N)" unfolded (its list read again each time) or folded; unfolded again: read again (Try again). */
    toggleClosedSuggestions(open: boolean): void {
        closedOpen = open;
        closedRead = null;
        closedGone.clear();
        const s = researchSession();
        if (open && s && !s.ended) void this.loadClosedSuggestions(s);
        this.renderResearchOverview();
    },

    /**
     * Under the suggestions (spec 183 §4, §6): "Create all…" (two or more, where directions can be created)
     * and "Closed (N)" (any closed): unfolded, the closed ones read from the research with Back to the
     * suggestions each and the sentence of when one comes back by itself. Where nothing can be written, the
     * count alone.
     */
    appendSuggestFoot(list: HTMLElement, s: LiveSession, mode: Mode, view: DirectionsView): void {
        const sg = s.suggest;
        if (!sg) return;
        const L = strings.live;
        const acts = suggestActs(view);
        const canClose = suggestActs(view, 'direction-suggest') === 'write';
        const all = sg.items.length >= 2 && ((view.canWrite && acts === 'write') || inShowcase());
        if (sg.closed === 0) { closedOpen = false; closedRead = null; }
        if (!all && sg.closed === 0) return;
        const foot = el('div', 'research-suggest__foot');
        if (all) {
            const btn = el('button', 'link-button research-suggest__all', L.sugAll);
            btn.type = 'button';
            btn.dataset.suggest = 'all';
            this.wireSuggestAction(btn, view, () => this.openSuggestBulk(btn));
            foot.appendChild(btn);
        }
        if (sg.closed > 0 && (!view.canWrite || !canClose)) {
            foot.appendChild(el('span', 'research-suggest__closed is-count', L.sugClosed(sg.closed)));
        } else if (sg.closed > 0) {
            const btn = el('button', 'research-suggest__closed');
            btn.type = 'button';
            btn.dataset.suggest = 'closed';
            btn.setAttribute('aria-expanded', String(closedOpen));
            btn.setAttribute('aria-controls', 'research-suggest-closed');
            const chevron = el('span', 'live-section__chevron', closedOpen ? '▾' : '▸');
            chevron.setAttribute('aria-hidden', 'true');
            btn.append(chevron, el('span', undefined, L.sugClosed(sg.closed)));
            btn.onclick = () => {
                // Read again each time it unfolds (what was closed meanwhile, what no longer applies).
                closedOpen = !closedOpen;
                this.toggleClosedSuggestions(closedOpen);
                document.querySelector<HTMLElement>('#research-overview [data-suggest="closed"]')?.focus();
            };
            foot.appendChild(btn);
            if (closedOpen) foot.appendChild(this.suggestClosedList(s, sg.closed, sg.againDays, mode, view));
        }
        list.appendChild(foot);
    },

    /** The closed suggestions unfolded: read once (a spinner meanwhile, a failure with Try again), then each with Back to the suggestions. */
    suggestClosedList(s: LiveSession, count: number, againDays: number, mode: Mode, view: DirectionsView): HTMLElement {
        const L = strings.live;
        const box = el('div', 'research-suggest__closed-list');
        box.id = 'research-suggest-closed';
        const base = s.bridge.base;
        // Not read here yet, or closed / reopened meanwhile (another count): read now.
        if (!closedRead || closedRead.base !== base || (closedRead.items && closedRead.closed !== count)) void this.loadClosedSuggestions(s);
        const read = closedRead!;
        if (read.problem) {
            box.appendChild(directionProblemBox(read.problem));
        } else if (!read.items) {
            const loading = el('p', 'research-suggest__closed-note research-suggest__closed-loading');
            loading.setAttribute('role', 'status');
            const st = busyStatusEl(L.sugClosedLoading);
            loading.appendChild(st);
            box.appendChild(loading);
        } else {
            const rows = el('div', 'research-suggest__closed-rows');
            rows.setAttribute('role', 'list');
            for (const c of read.items) {
                if (closedGone.has(c.id)) {
                    const note = el('p', 'research-suggest__gone', L.sugGone);
                    note.setAttribute('role', 'status');
                    rows.appendChild(note);
                } else rows.appendChild(this.suggestClosedRow(c, mode, view));
            }
            box.appendChild(rows);
        }
        box.appendChild(el('p', 'research-suggest__closed-note', L.sugClosedNote(againDays)));
        return box;
    },

    /** Read the closed suggestions (`GET directions/suggest?closed=1`) for the unfolded list; drawn again when read. */
    async loadClosedSuggestions(s: LiveSession): Promise<void> {
        const mine: NonNullable<typeof closedRead> = { base: s.bridge.base, closed: s.suggest?.closed ?? 0, items: null, problem: null };
        closedRead = mine;
        const r = await withBusyRetry(() => fetchClosedSuggestions(mine.base));
        if (closedRead !== mine || researchSession() !== s || s.ended) return;
        if (r.ok) mine.items = r.closed;
        else {
            mine.problem = {
                text: directionRefusedText(r), tone: r.code === 'busy' ? 'warn' : 'danger',
                retry: () => {
                    void this.loadClosedSuggestions(s);
                    this.redrawDirections();
                    document.querySelector<HTMLElement>('#research-overview [data-suggest="closed"]')?.focus();
                },
            };
        }
        this.redrawDirections();
    },

    /** A closed suggestion: the kind's arrow, its name (faint), the person · "closed 2. 11.", Back to the suggestions at the right. */
    suggestClosedRow(c: ClosedSuggestion, mode: Mode, view: DirectionsView): HTMLElement {
        const L = strings.live;
        const person = personByRefn(c.person);
        const name = suggestionName(c, person ? fullName(person) : '') || c.person;
        const key = closedKey(c.id);
        const row = el('div', `research-suggest__closed-row${c.direction === 'ancestors' ? ' is-ancestors' : ' is-descendants'}`);
        row.setAttribute('role', 'listitem');
        row.dataset.suggestion = c.id;
        const icon = el('span', 'research-direction__icon', KIND_GLYPH[c.direction]);
        icon.setAttribute('aria-hidden', 'true');
        row.appendChild(icon);
        const main = el('div', 'research-direction__main');
        const head = el('div', 'research-direction__head');
        head.appendChild(el('span', 'research-direction__name', name));
        main.appendChild(head);
        const meta = el('div', 'research-direction__meta');
        meta.appendChild(this.suggestWhoEl(c.person, mode));
        const day = c.at ? shortDate(c.at) : '';
        if (day) meta.appendChild(el('span', 'research-suggest__closed-at', L.sugClosedAt(day)));
        main.appendChild(meta);
        const problem = rowProblems.get(key);
        if (problem) main.appendChild(directionProblemBox(problem));
        row.appendChild(main);
        const busy = rowBusyStatusEl(rowsBusy.view(key));
        if (busy) row.appendChild(busy);
        else {
            const back = el('button', 'link-button research-suggest__reopen', L.sugReopen);
            back.type = 'button';
            back.dataset.do = 'suggest-reopen';
            back.setAttribute('aria-label', `${L.sugReopen}: ${name}`);
            this.wireSuggestAction(back, view, () => void this.reopenClosedSuggestion(c));
            row.appendChild(back);
        }
        return row;
    },

    /**
     * Back to the suggestions (spec 183 §4): through the bridge, the suggestions as the research says them after
     * it, the closed ones read again, the toast; one that no longer applies (404): said in its place.
     */
    async reopenClosedSuggestion(c: ClosedSuggestion): Promise<void> {
        const s = researchSession();
        const key = closedKey(c.id);
        if (!s || s.ended || !this.directionsView(s).canWrite || rowsBusy.has(key)) return;
        const L = strings.live;
        rowsBusy.start(key, strings.busy.saving, () => this.redrawDirections());
        rowProblems.delete(key);
        this.redrawDirections();
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await withBusyRetry(() => setSuggestion(s.bridge.base, c.id, 'reopen'));
        await rowsBusy.end(key);
        if (researchSession() !== s || s.ended) return;
        if (!r.ok) {
            if (r.code === 'none') closedGone.add(c.id);
            else {
                if (r.code === 'archive') archiveSaid = s.bridge.base;
                rowProblems.set(key, {
                    text: directionRefusedText(r), tone: r.code === 'busy' ? 'warn' : 'danger',
                    ...(directionRetryHelps(r) ? { retry: () => void this.reopenClosedSuggestion(c) } : {}),
                });
            }
            this.redrawDirections();
            document.querySelector<HTMLElement>(`#research-overview .research-suggest__closed-row[data-suggestion="${CSS.escape(c.id)}"] [data-do]`)?.focus();
            return;
        }
        if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        if (r.suggest) s.suggest = r.suggest;
        // Its item in Awaiting action (a branch's "keep" forgotten) may come again with the next status.
        if (c.type === 'branch') forgetBranchAnswered(`W-${c.id.slice(2)}`);
        // The closed ones read again (this one no longer among them).
        closedRead = null;
        if (closedOpen) void this.loadClosedSuggestions(s);
        this.redrawDirections();
        announceDirections(L.sugReopenToast);
        const back = document.querySelector<HTMLElement>(`#research-overview .research-suggest[data-suggestion="${CSS.escape(c.id)}"] [data-do="suggest-create"]`)
            ?? document.querySelector<HTMLElement>('#research-overview [data-suggest="closed"]')
            ?? document.querySelector<HTMLElement>('#research-overview [data-suggest="toggle"]');
        back?.focus();
        this.showToast(L.sugReopenToast, 6000, { kind: 'direction' });
        this.researchStatusAfterWrite(s);
    },

    /** A suggestion's person: their name (shows them in the tree) and years; the key alone when not in the tree. */
    suggestWhoEl(refn: string, mode: Mode): HTMLElement {
        const L = strings.live;
        const person = personByRefn(refn);
        if (!person) return el('span', 'live-person-unknown', refn);
        const who = el('span', 'research-suggest__who');
        const link = el('button', 'live-person-link');
        link.type = 'button';
        link.innerHTML = fitNameHtml(person, fullName(person));
        link.title = L.showInTree;
        link.onclick = () => this.overviewShowPerson(person.id, mode);
        who.appendChild(link);
        const years = bookYears(person);
        if (years) who.append(' ', el('span', 'research-offline__years', years));
        return who;
    },

    /**
     * A suggestion (spec 183 §2): the kind's arrow, its name, the person · why · the estimate (a branch: the
     * direction it is near), Create and Edit and create…, ✕ at the right. Not ordered, not unfolded.
     */
    suggestionRow(s: LiveSession, sg: LineSuggestion, mode: Mode, view: DirectionsView): HTMLElement {
        const L = strings.live;
        const person = personByRefn(sg.person);
        const name = suggestionName(sg, person ? fullName(person) : '') || sg.person;
        const busy = rowsBusy.view(sg.id);
        const row = el('div', `research-suggest${sg.direction === 'ancestors' ? ' is-ancestors' : ' is-descendants'}`);
        row.setAttribute('role', 'listitem');
        row.dataset.suggestion = sg.id;
        row.setAttribute('aria-label', suggestionAria(sg, name));

        const icon = el('span', 'research-direction__icon', KIND_GLYPH[sg.direction]);
        icon.setAttribute('aria-hidden', 'true');
        row.appendChild(icon);

        const main = el('div', 'research-direction__main');
        const head = el('div', 'research-direction__head');
        head.appendChild(el('span', 'research-direction__name', name));
        main.appendChild(head);
        const meta = el('div', 'research-direction__meta');
        meta.appendChild(this.suggestWhoEl(sg.person, mode));
        const why = el('span', 'research-suggest__why', suggestionWhy(sg));
        // The ancestors without parents: named in the title (and for a reader, beside the row).
        const people = suggestionPeopleTitle(sg, ref => { const p = personByRefn(ref); return p ? fullName(p) : ''; });
        if (people) {
            why.title = people;
            const sr = el('span', 'research-directions__sr', people);
            sr.id = `research-suggest-people-${sg.id}`;
            why.appendChild(sr);
            row.setAttribute('aria-describedby', sr.id);
        }
        meta.appendChild(why);
        const estimate = suggestionEstimate(sg);
        if (estimate) meta.appendChild(el('span', 'research-suggest__estimate', estimate));
        else if (sg.type === 'branch' && sg.why.nearest) {
            const near = s.researches.find(d => d.id === sg.why.nearest);
            if (near) meta.appendChild(el('span', 'research-suggest__near', L.dirNear(near.name)));
        }
        main.appendChild(meta);

        // Read only (a phone without the bridge, a device, drawn from the tree): no actions, the third column empty.
        const canCreate = suggestActs(view) !== 'none';
        const canClose = suggestActs(view, 'direction-suggest') !== 'none';
        if (!canCreate && !canClose) {
            row.classList.add('is-read-only');
            row.appendChild(main);
            return row;
        }
        // The phone's sheet (spec 183 §8): Create under the row, the rest in ⋯ (its bottom sheet).
        const sheet = mode === 'sheet';
        const acts = el('div', 'research-direction__actions research-suggest__acts');
        const busyWords = rowBusyStatusEl(busy);
        if (busyWords) acts.appendChild(busyWords);
        else if (canCreate) {
            const create = el('button', 'research-suggest__create', L.sugCreate);
            create.type = 'button';
            create.dataset.do = 'suggest-create';
            acts.appendChild(create);
            this.wireSuggestAction(create, view, () => void this.createFromSuggestion(sg, create));
        }
        if (!sheet && canCreate) {
            const edit = el('button', 'link-button research-suggest__edit', L.sugEditCreate);
            edit.type = 'button';
            edit.dataset.do = 'suggest-edit';
            if (busy) holdForBridge(edit, L.dirCreating);
            else this.wireSuggestAction(edit, view, () => this.editFromSuggestion(s, sg, edit));
            acts.appendChild(edit);
        }
        main.appendChild(acts);
        const problem = rowProblems.get(sg.id);
        if (problem) main.appendChild(directionProblemBox(problem));
        row.appendChild(main);

        if (sheet) {
            const more = el('button', 'live-queue-more research-suggest__more', '⋯');
            more.type = 'button';
            more.dataset.do = 'suggest-more';
            more.setAttribute('aria-haspopup', 'menu');
            more.setAttribute('aria-label', L.sugMenu(name));
            if (busy) holdForBridge(more, L.dirCreating);
            else this.wireSuggestAction(more, view, () => this.openSuggestionSheet(s, sg, name, more));
            row.appendChild(more);
            return row;
        }
        if (!canClose) return row;
        const close = el('button', 'live-queue-more research-suggest__close');
        close.type = 'button';
        close.dataset.do = 'suggest-close';
        close.setAttribute('aria-label', L.sugClose(name));
        close.innerHTML = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">'
            + '<path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" fill="none"/></svg>';
        if (busy) holdForBridge(close, L.dirCreating);
        else this.wireSuggestAction(close, view, () => void this.closeSuggestion(sg));
        row.appendChild(close);
        return row;
    },

    /**
     * ⋯ of a suggestion on the phone (spec 183 §8): the bottom sheet with Edit and create…, Close the
     * suggestion and Show in tree (its person); Create stays on the row.
     */
    openSuggestionSheet(s: LiveSession, sg: LineSuggestion, name: string, anchor: HTMLElement): void {
        const L = strings.live;
        const person = personByRefn(sg.person);
        const rows: { id: string; label: string; run: () => void }[] = [];
        if (researchDeviceAllows('direction-new')) rows.push({ id: 'suggest-sheet-edit', label: L.sugEditCreate, run: () => this.editFromSuggestion(s, sg, anchor) });
        if (researchDeviceAllows('direction-suggest')) rows.push({ id: 'suggest-sheet-close', label: L.sugCloseItem, run: () => void this.closeSuggestion(sg) });
        if (person) rows.push({ id: 'suggest-sheet-show', label: L.dirShow, run: () => this.overviewShowPerson(person.id, 'sheet') });
        const sub = [suggestionWhy(sg), suggestionEstimate(sg)].filter(Boolean).join(' · ');
        this.presentMenuSheet(name, [{ rows }], { ...(sub ? { subtitle: sub } : {}), overlayClass: 'research-suggest-sheet' });
    },

    /** A suggestion's control: greyed in the showcase, held while the bridge does not answer, else `run`. */
    wireSuggestAction(btn: HTMLElement, view: DirectionsView, run: () => void): void {
        if (inShowcase()) markShowcaseOff(btn, 'none', btn.getAttribute('aria-label') ?? btn.textContent ?? '');
        else if (!view.canWrite) holdForBridge(btn);
        else btn.onclick = () => run();
    },

    /**
     * Create the suggested direction (spec 183 §3) with its person, kind, name and branch: the row says
     * "Creating…", then the direction as the form's (last in the order, lit, the toast with Work on this
     * direction). Already there (409): its name with Show it; a busy research or a refusal: said with Try again.
     */
    async createFromSuggestion(sg: LineSuggestion, from?: HTMLElement): Promise<void> {
        const s = researchSession();
        if (!s || s.ended || !this.directionsView(s).canWrite || rowsBusy.has(sg.id)) return;
        const L = strings.live;
        const person = personByRefn(sg.person);
        const name = suggestionName(sg, person ? fullName(person) : '');
        rowsBusy.start(sg.id, L.dirCreating, () => this.redrawDirections());
        rowProblems.delete(sg.id);
        this.redrawDirections();
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await withBusyRetry(() => createDirection(s.bridge.base, {
            person: sg.person, direction: sg.direction, ...(name ? { name } : {}), suggestion: sg.id,
            ...(sg.branch ? { branch: sg.branch } : {}),
        }, s.features));
        await rowsBusy.end(sg.id);
        if (researchSession() !== s || s.ended) return;
        if (!r.ok) {
            if (r.code === 'archive') archiveSaid = s.bridge.base;
            if (r.code === 'exists' && r.existing) {
                const known = s.researches.find(d => d.id === r.existing!.id);
                const there = known?.name ?? r.existing.name ?? name;
                const state = known?.state ?? r.existing.state;
                const text = state === 'paused' ? L.dirDupPaused(there) : state === 'done' ? L.dirDupEnded(there) : L.dirDupActive(there);
                const id = r.existing.id;
                rowProblems.set(sg.id, { text, tone: 'warn', ...(id ? { show: () => this.openResearchDirection(id) } : {}) });
            } else {
                rowProblems.set(sg.id, {
                    text: directionRefusedText(r, true), tone: r.code === 'busy' ? 'warn' : 'danger',
                    ...(directionRetryHelps(r) ? { retry: () => void this.createFromSuggestion(sg) } : {}),
                });
            }
            this.redrawDirections();
            focusSuggestControl(sg.id, from);
            return;
        }
        if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        announceDirections(L.dirToastCreated);
        this.afterDirectionCreated(s, r.direction, r.moved, 1, { suggestion: sg.id, ...(sg.waiting ? { waiting: sg.waiting } : {}), ...(sg.branch ? { branch: sg.branch } : {}) });
    },

    /** Edit and create…: the new-direction form filled in from the suggestion ("From the suggestion: …" under the person). */
    editFromSuggestion(s: LiveSession, sg: LineSuggestion, returnFocus: HTMLElement): void {
        const person = personByRefn(sg.person);
        const name = suggestionName(sg, person ? fullName(person) : '');
        const b = sg.branch ? s.offLine?.branches.find(x => x.id === sg.branch) : undefined;
        const note = b ? branchViaText(b) : '';
        this.openDirectionForm({
            mode: 'new', person: sg.person, kind: sg.direction, ...(name ? { name } : {}), suggestion: sg.id,
            suggestionWhy: suggestionWhy(sg), ...(sg.waiting ? { suggestionWaiting: sg.waiting } : {}),
            ...(sg.branch ? { branch: sg.branch, kindFromBranch: true, ...(note ? { branchNote: note } : {}) } : {}),
            returnFocus,
        });
    },

    /**
     * ✕: the suggestion leaves at once and is closed in the research (a branch's: its answer "keep"), the
     * toast with Undo; one the research no longer had: "no longer applies" in its place; a failure: the row
     * back with Try again.
     */
    async closeSuggestion(sg: LineSuggestion): Promise<void> {
        const s = researchSession();
        if (!s || s.ended || !s.suggest || !this.directionsView(s).canWrite || rowsBusy.has(sg.id)) return;
        const L = strings.live;
        const before = s.suggest;
        const at = before.items.findIndex(x => x.id === sg.id);
        if (at < 0) return;
        rowProblems.delete(sg.id);
        s.suggest = withoutSuggestion(before, sg.id);
        this.redrawDirections();
        focusAfterSuggestion(at);
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await withBusyRetry(() => setSuggestion(s.bridge.base, sg.id, 'close'));
        if (researchSession() !== s || s.ended) return;
        if (!r.ok) {
            if (r.code === 'none') {
                if (s.suggest && s.suggest.items.length > 0) suggestGone.set(sg.id, { rev: s.suggest.rev, at });
                else announceDirections(L.sugGone);
            } else {
                if (r.code === 'archive') archiveSaid = s.bridge.base;
                // Back where it was (the research's suggestions unchanged meanwhile).
                if (s.suggest && s.suggest.rev === before.rev && !s.suggest.items.some(x => x.id === sg.id)) {
                    const items = [...s.suggest.items];
                    items.splice(Math.min(at, items.length), 0, sg);
                    s.suggest = { ...s.suggest, items };
                }
                rowProblems.set(sg.id, {
                    text: directionRefusedText(r), tone: r.code === 'busy' ? 'warn' : 'danger',
                    ...(directionRetryHelps(r) ? { retry: () => void this.closeSuggestion(sg) } : {}),
                });
            }
            this.redrawDirections();
            return;
        }
        if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        if (r.suggest) s.suggest = r.suggest;
        // A branch's: its question in Awaiting action is answered too (keep; spec 183 §5, D1).
        const waitingGone = dropWaitingOfSuggestion(s, sg);
        if (waitingGone) noteBranchAnswered(sg.waiting!);
        if (waitingGone) this.renderLivePanel();
        else this.redrawDirections();
        const name = suggestionName(sg, (() => { const p = personByRefn(sg.person); return p ? fullName(p) : ''; })()) || sg.person;
        this.showToast(L.sugToastClosed, 8000, {
            kind: 'direction',
            action: {
                label: L.dirUndo, work: { label: strings.busy.reverting, sub: name },
                run: () => undoInToast(said => this.reopenSuggestion(sg, said), L.sugReopenToast),
            },
        });
        this.researchStatusAfterWrite(s);
    },

    /** Undo of ✕: the suggestion offered again (its failure said in the toast). */
    async reopenSuggestion(sg: LineSuggestion, said: (text: string, final?: boolean) => void): Promise<boolean> {
        const s = researchSession();
        if (!s || s.ended || !this.directionsView(s).canWrite) return false;
        const L = strings.live;
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await withBusyRetry(() => setSuggestion(s.bridge.base, sg.id, 'reopen'));
        if (researchSession() !== s || s.ended) return false;
        if (!r.ok) {
            if (r.code === 'none') said(L.sugGone, true);
            else {
                const no = directionUndoRefused(r);
                said(no.text, no.final);
            }
            return false;
        }
        if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        if (r.suggest) s.suggest = r.suggest;
        else if (s.suggest && !s.suggest.items.some(x => x.id === sg.id)) s.suggest = { ...s.suggest, items: [...s.suggest.items, sg] };
        // A branch's question comes back to Awaiting action with the next status.
        if (sg.waiting) forgetBranchAnswered(sg.waiting);
        this.redrawDirections();
        this.researchStatusAfterWrite(s);
        return true;
    },

    /**
     * A direction of the order: handle, number, kind, the name (the arc
     * while worked on, a chip while paused), one line of its state, ▲▼ on
     * touch, ⋯; its detail when open.
     */
    managedDirectionRow(s: LiveSession, d: LiveDirection, mode: Mode, n: number, total: number, view: DirectionsView,
        nowShown = false): HTMLElement {
        const L = strings.live;
        // The sheet (a narrow window, a phone): ▲▼ instead of the handle, a tap unfolds the row with its
        // actions, no ⋯ (More… in the unfolded row); the app on a phone without the bridge only shows.
        const sheet = mode === 'sheet';
        const open = !view.phoneOnly && expanded === d.id;
        const paused = d.state === 'paused';
        const row = el('div', `research-direction research-direction--managed${paused ? ' is-paused' : ''}${open ? ' is-open' : ''}${freshDirections.has(d.id) ? ' is-new' : ''}`);
        row.dataset.direction = d.id;
        row.dataset.order = String(n);

        if (sheet) {
            // No handle column: the arrows move it.
        } else if (view.canOrder) {
            const handle = el('button', 'research-direction__handle');
            handle.type = 'button';
            handle.dataset.direction = d.id;
            handle.setAttribute('aria-roledescription', L.dirHandle);
            handle.setAttribute('aria-label', L.dirOrderSr(d.name, n, total));
            const grip = el('span', undefined, '⋮⋮');
            grip.setAttribute('aria-hidden', 'true');
            handle.appendChild(grip);
            handle.onkeydown = (e) => this.directionHandleKey(e, d.id);
            this.wireDirectionTouchDrag(handle, row, d.id);
            row.appendChild(handle);
            if (window.matchMedia?.('(pointer: fine)').matches) this.wireDirectionDrag(row, d.id);
        } else {
            row.appendChild(el('span', 'research-direction__handle is-none'));
        }

        row.appendChild(el('span', 'research-direction__num', String(n)));

        const icon = el('span', 'research-direction__icon', d.direction ? KIND_GLYPH[d.direction] : '');
        icon.setAttribute('aria-hidden', 'true');
        if (!d.direction) icon.classList.add('is-blank');
        row.appendChild(icon);

        const main = el('div', 'research-direction__main');
        const head = el('button', 'research-direction__head');
        head.type = 'button';
        head.appendChild(el('span', 'research-direction__name', d.name));
        if (d.working) head.appendChild(workingArc(s, d));
        if (paused) head.appendChild(el('span', 'research-direction__chip', L.dirPausedChip(d.since ? shortDate(d.since) : '')));
        if (view.phoneOnly) {
            head.onclick = () => this.showDirectionInTree(d, mode);
        } else {
            head.setAttribute('aria-expanded', String(open));
            head.onclick = () => {
                expanded = open ? null : d.id;
                this.renderResearchOverview();
            };
        }
        main.appendChild(head);
        const meta = this.managedDirectionMeta(s, d, mode, nowShown);
        // Its state on its way (§4, 4b): "Pausing…" in its line, also folded.
        const busyWords = rowBusyStatusEl(rowsBusy.view(d.id));
        if (busyWords) meta.appendChild(busyWords);
        if (meta.childElementCount > 0) main.appendChild(meta);
        const problem = rowProblems.get(d.id);
        if (problem) main.appendChild(directionProblemBox(problem));
        if (open) main.appendChild(this.managedDirectionDetail(s, d, mode, view));
        row.appendChild(main);

        const side = el('div', 'research-direction__side');
        // The moved row while its new order is written (§7, A20): "saving" with the small spinner at its end.
        if (orderSaving && pendingOrder?.moved === d.id) {
            side.appendChild(busyStatusEl(strings.busy.savingRow));
        }
        // A device's phone (spec 094 §4, 4.6): the order and the state through the ⋯'s sheet, no arrows.
        const device = sheet && inDeviceMode();
        if (view.ordered && !view.phoneOnly && !device) {
            const order = shownOrder(s);
            const at = order.indexOf(d.id);
            const moves = el('div', 'research-direction__moves');
            for (const [what, glyph, label] of [['up', '▲', L.dirMoveUp], ['down', '▼', L.dirMoveDown]] as const) {
                const b = el('button', 'research-direction__move', glyph);
                b.type = 'button';
                b.dataset.move = what;
                b.setAttribute('aria-label', `${label}: ${d.name}`);
                const edge = what === 'up' ? at <= 0 : at < 0 || at >= order.length - 1;
                if (edge) b.disabled = true;
                else if (view.down) holdForBridge(b);
                else b.onclick = () => this.moveDirection(d.id, what);
                moves.appendChild(b);
            }
            side.appendChild(moves);
        }
        if (!view.readOnly && (!sheet || (device && researchDeviceAllows('direction')))) side.appendChild(this.directionMoreButton(s, d, view, device));
        row.appendChild(side);
        return row;
    },

    /** The ⋯ of a managed row (held while the bridge does not answer); `device`: a device's phone, its sheet of actions. */
    directionMoreButton(s: LiveSession, d: LiveDirection, view: DirectionsView, device = false): HTMLElement {
        const L = strings.live;
        const more = el('button', 'live-queue-more research-direction__more', '⋯');
        more.type = 'button';
        more.dataset.direction = d.id;
        more.setAttribute('aria-label', L.dirMenu);
        more.setAttribute('aria-haspopup', 'menu');
        // The line's check report with unread AI findings (spec 184 §5): the dot on the ⋯ until it is opened.
        const kept = lineHealthReport(s, d.id);
        if (kept && hasUnreadAi(kept)) more.insertAdjacentHTML('beforeend', '<span class="kst-dot on-btn" aria-hidden="true"></span>');
        if (view.down) holdForBridge(more);
        // Its state on its way: the spinner in the ⋯'s place, no menu meanwhile.
        else if (!drawRowMoreBusy(more, rowsBusy.view(d.id))) {
            more.onclick = (e) => {
                e.stopPropagation();
                if (device) this.openDeviceDirectionSheet(more, s, d);
                else this.openManagedDirectionMenu(more, s, d);
            };
        }
        return more;
    },

    /**
     * One line of a direction's state: its person · what runs now (or its
     * tasks, what waits, when last) · its limits; a paused one says why, or
     * that its running task finishes. While the Now section is seen in the
     * same place, the task itself stands there: the line only says it is
     * worked on (spec 057 D1).
     */
    managedDirectionMeta(s: LiveSession, d: LiveDirection, mode: Mode, nowShown = false): HTMLElement {
        const L = strings.live;
        const meta = el('div', 'research-direction__meta');
        const run = s.working.find(w => w.research === d.id && !w.paused && w.task);
        // Its own run (spec 126 U10 §1): "Agent at work: Claude" · "In Now ›" in place of the task (the sheet: the state only).
        const own = this.lineRunOffer(s, d);
        if (own?.kind === 'running' || own?.kind === 'starting') {
            const focus = personByRefn(d.focus);
            if (focus) {
                const link = el('button', 'live-person-link');
                link.innerHTML = fitNameHtml(focus, fullName(focus));
                link.type = 'button';
                link.onclick = () => this.overviewShowPerson(focus.id, mode);
                meta.appendChild(link);
            }
            if (own.kind === 'starting') meta.appendChild(el('span', 'research-direction__run-meta', strings.live.runStateStarting));
            else {
                // A run that waits (an archive, the limit) says so, as Now and "Following:" do.
                // What it works with (spec 181 §4): agent · model; no tag in the direction's row.
                const agent = (own.run ? runWithLabel(own.run, { effort: false }) : '') || d.agent || '';
                const wait = lineRunWaitLine(own.run, agent);
                const span = meta.appendChild(el('span', 'research-direction__run-meta', wait ?? L.lineRunWorkingMeta(agent)));
                if (wait) span.classList.add('is-wait');
                if (mode !== 'sheet') meta.appendChild(this.lineRunInNowLink(own.id, d.id));
            }
            if (d.state !== 'paused') for (const t of limitTexts(d)) meta.appendChild(el('span', 'research-direction__limit', t));
            return meta;
        }
        if (d.state === 'paused') {
            if (run) meta.appendChild(el('span', 'research-direction__now', L.dirFinishing(run.task)));
            else if (d.reason) meta.appendChild(el('span', undefined, L.dirReason(d.reason)));
            else if (d.tasks) meta.appendChild(el('span', undefined, L.dirTasks(d.tasks)));
        } else {
            const focus = personByRefn(d.focus);
            if (focus) {
                const link = el('button', 'live-person-link');
                link.innerHTML = fitNameHtml(focus, fullName(focus));
                link.type = 'button';
                link.onclick = () => this.overviewShowPerson(focus.id, mode);
                meta.appendChild(link);
            }
            if (run) {
                const now = meta.appendChild(el('span', 'research-direction__now', directionNowText(run.task, nowShown)));
                if (nowShown) now.title = L.dirNow(run.task);
            }
            else if (directionUnstarted(d) && !d.found) meta.appendChild(el('span', 'research-direction__empty', L.dirNoTasks));
            else if (isEmpty(d)) meta.appendChild(el('span', 'research-direction__empty', L.dirEmpty));
            else {
                if (d.tasks) meta.appendChild(el('span', undefined, L.dirTasks(d.tasks)));
                if (d.waiting) meta.appendChild(this.directionWaitingEl(s, d));
                const last = d.last ? relativeDay(d.last.at) : '';
                if (last) meta.appendChild(el('span', undefined, L.dirLastShort(last)));
            }
        }
        // A paused one shows no limits (they stay in Edit).
        if (d.state !== 'paused') for (const t of limitTexts(d)) meta.appendChild(el('span', 'research-direction__limit', t));
        // The line's AI check waiting or running (spec 184 §5): faint, at its end.
        const kept = lineHealthReport(s, d.id);
        if (kept && activeAi(kept)) meta.appendChild(el('span', 'research-direction__health', strings.health.lineRunning));
        return meta;
    },

    /**
     * The open detail of a managed direction: generations, what it found,
     * its last session, then Pause / Restart (through the bridge), Work on it
     * (its agent in the terminal) and Show in tree.
     */
    managedDirectionDetail(s: LiveSession, d: LiveDirection, mode: Mode, view: DirectionsView): HTMLElement {
        const L = strings.live;
        const detail = this.directionDetail(d, mode, { actions: false });
        if (d.found) {
            const found = d.found;
            const line = el('div', 'research-direction__found');
            line.appendChild(el('span', undefined, L.dirFoundIn(found.days)));
            const people = found.people.map(personByRefn).filter((p): p is Person => !!p).map(p => p.id);
            const parts = el('span', 'research-direction__found-parts');
            for (const part of foundParts(found)) {
                if (part === 'persons' && people.length > 0) {
                    const link = el('button', 'live-person-link', L.dirFoundPersons(found.persons));
                    link.type = 'button';
                    link.dataset.do = 'found-people';
                    link.onclick = () => { this.showDirectionFoundInTree(d, mode); };
                    lightsGroup(link, 'direction-found', d.name);
                    parts.appendChild(link);
                } else {
                    const text = part === 'sessions' ? L.dirFoundSessions(found.sessions)
                        : part === 'persons' ? L.dirFoundPersons(found.persons) : L.dirFoundSources(found.sources);
                    parts.appendChild(el('span', undefined, text));
                }
            }
            line.appendChild(parts);
            // Under the generations, above the last session.
            const last = detail.querySelector('.research-direction__last');
            detail.insertBefore(line, last);
        }
        const run = d.state === 'paused' ? s.working.find(w => w.research === d.id && !w.paused && w.task) : undefined;
        if (run) detail.appendChild(el('div', 'research-direction__last', L.dirFinishingLong(d.since ? shortDate(d.since) : '', run.task)));
        // The branches added to it (work outside the directions that now helps it).
        this.appendDirectionBranches(detail, s, d, view.canWrite);

        // Its own run (spec 126 U10 §1): above the actions, the button or its state.
        const runBox = this.lineRunControl(s, d, mode, view);
        if (runBox) detail.appendChild(runBox);

        // A device's phone (spec 094 §4, 4.7): its actions are the ⋯'s sheet's, the detail only tells.
        if (mode === 'sheet' && inDeviceMode()) return detail;
        const actions = el('div', 'research-direction__actions');
        if (!view.readOnly && d.state !== 'done') {
            const what: DirectionStateDo = d.state === 'paused' ? 'resume' : 'pause';
            const state = el('button', 'secondary research-direction__state', what === 'pause' ? L.dirPause : L.dirResume);
            state.type = 'button';
            state.dataset.do = what;
            if (view.down) holdForBridge(state);
            else if (rowsBusy.has(d.id)) {
                // The row's state on its way: its words in the button past 120 ms (the width kept, §1.2).
                const v = rowsBusy.view(d.id)!;
                state.setAttribute('aria-disabled', 'true');
                prepareBusy(state, v.label || strings.busy.saving);
                state.dataset.busy = v.shown ? 'busy' : 'lock';
                if (v.shown) state.setAttribute('aria-busy', 'true');
            } else state.onclick = () => void this.changeDirectionState(d, what);
            actions.appendChild(state);
        }
        const sheet = mode === 'sheet';
        // The sheet: Edit in the row (the rest of the ⋯ behind More…).
        if (sheet && !view.readOnly && d.state !== 'done') {
            const edit = el('button', 'secondary research-direction__edit', L.dirEdit);
            edit.type = 'button';
            edit.dataset.do = 'edit';
            if (view.down) holdForBridge(edit);
            else edit.onclick = () => this.openDirectionForm({ mode: 'edit', direction: d, returnFocus: edit });
            actions.appendChild(edit);
        }
        // Its agent at work: not for a paused one, never in an archive or while the research waits for its agent.
        const work = d.state === 'active' && !sheet && !this.activeResearchNoAgent()
            ? this.activeResearchLink('chat', { research: d.id }) : null;
        if (work) {
            const btn = setResearchActionLabel(el('button', 'link-button'), L.dirWork, researchLinkMark('chat'));
            btn.type = 'button';
            btn.dataset.do = 'work';
            btn.onclick = () => this.launchResearchLink(work, 'agent');
            actions.appendChild(btn);
        }
        if (directionPersonIds(d)) {
            const btn = el('button', 'link-button', L.dirShow);
            btn.type = 'button';
            btn.dataset.do = 'show';
            btn.onclick = () => this.showDirectionInTree(d, mode);
            lightsGroup(btn, 'direction', d.name);
            actions.appendChild(btn);
        }
        if (sheet && !view.readOnly) {
            const more = el('button', 'link-button research-direction__sheet-more', L.dirMoreActions);
            more.type = 'button';
            more.dataset.do = 'more';
            more.setAttribute('aria-haspopup', 'menu');
            if (view.down) holdForBridge(more);
            else more.onclick = (e) => {
                e.stopPropagation();
                this.openSheetDirectionMenu(more, s, d);
            };
            actions.appendChild(more);
        }
        if (actions.childElementCount > 0) detail.appendChild(actions);
        return detail;
    },

    /**
     * "N awaiting an answer" of a direction's row: with the research's direction at its items (`research`,
     * spec 150 K1.2, K1.3) a link to them in Awaiting action; an older research: text as before.
     */
    directionWaitingEl(s: LiveSession, d: LiveDirection): HTMLElement {
        const L = strings.live;
        const n = d.waiting ?? 0;
        if (scopedWaiting(s.waiting, { kind: 'line', id: d.id, name: d.name }).length === 0) {
            return el('span', 'research-direction__waiting', L.dirWaiting(n));
        }
        const link = el('button', 'link-button research-direction__waiting is-link', L.dirWaitingOpen(n));
        link.type = 'button';
        link.onclick = (e) => {
            e.stopPropagation();
            this.openWaitingScope({ kind: 'line', id: d.id, name: d.name });
        };
        return link;
    },

    /** Its own run as the direction shows it (spec 126 U10 §1; null: not offered, see LineRunOffer). */
    lineRunOffer(s: LiveSession, d: LiveDirection): LineRunOffer | null {
        if (!runLinesOn(s.features) || d.state === 'done' || this.activeResearchNoAgent()) return null;
        const runs = liveRuns(s);
        const mine = lineRunOf(runs, d.id);
        if (mine || d.run) return { kind: 'running', run: mine, id: mine?.id ?? d.run! };
        // Nothing to start with: the research does not take the work link here.
        // The showcase (spec 143 K4.1): no run of a line starts there.
        if (!this.researchLinkAvailable('work') || inShowcase()) return null;
        const starts = this.runStartsNow();
        if (starts.some(x => x.scope === d.id && x.view.phase === 'starting')) return { kind: 'starting' };
        // Starts of other runs on their way count against the most runs at once.
        const others = starts.filter(x => x.scope !== d.id && x.view.phase === 'starting').length;
        const block = lineRunBlock(d, runs, s.queueCounts, runLimit(s), others);
        const n = s.queueCounts?.research[d.id] ?? d.tasks ?? 0;
        if (!block) return { kind: 'offer', n };
        if (block === 'running') return { kind: 'running', run: null, id: d.run ?? '' };
        // Its queue empty while its tasks wait on the user (spec 150 K1.1): why it stands, the way to them.
        if (block === 'empty') {
            const waits = scopedWaiting(s.waiting, { kind: 'line', id: d.id, name: d.name });
            if (waits.length > 0) {
                const L = strings.live;
                const why = waits.every(waitingForImages) ? L.lineRunStandsImages(waits.length) : L.lineRunStands(waits.length);
                return { kind: 'held', why, limit: false, n, waiting: waits.length };
            }
        }
        const why = lineRunWhy(block, runs);
        return why ? { kind: 'held', why, limit: block === 'limit', n } : null;
    },

    /** "In Now ›" of a direction's own run: Now shown with the run's block flashed. */
    lineRunInNowLink(runId: string, direction: string): HTMLElement {
        const link = el('button', 'link-button research-direction__in-now', strings.live.lineRunInNow);
        link.type = 'button';
        link.dataset.run = runId;
        link.onclick = (e) => {
            e.stopPropagation();
            this.showOverviewNowRun(runId, direction);
        };
        return link;
    },

    /**
     * The block of a direction's own run in its detail (spec 126 U10 §1): the
     * framed "Put an agent on this direction" (AI + terminal) with its
     * sentence, held with the reason when it cannot start (never hidden);
     * with its run the state "Agent at work · Claude · since 10:42" and
     * "In Now ›". Not on the phone's sheet, read only, or where not offered.
     */
    lineRunControl(s: LiveSession, d: LiveDirection, mode: Mode, view: DirectionsView): HTMLElement | null {
        if (mode === 'sheet' || view.readOnly) return null;
        const offer = this.lineRunOffer(s, d);
        if (!offer) return null;
        const L = strings.live;
        const box = el('div', 'research-direction__run');
        box.dataset.lineRun = offer.kind;
        if (offer.kind === 'running') {
            const state = el('div', 'research-direction__run-state');
            const dot = el('span', 'research-direction__run-dot');
            dot.setAttribute('aria-hidden', 'true');
            state.appendChild(dot);
            // What it works with (spec 181 §4): agent · model, the thoroughness left to Now.
            const agent = (offer.run ? runWithLabel(offer.run, { effort: false }) : '') || d.agent || '';
            const wait = lineRunWaitLine(offer.run, agent);
            if (wait) {
                state.classList.add('is-wait');
                state.appendChild(el('span', undefined, wait));
            } else {
                state.appendChild(el('strong', undefined, L.lineRunWorking));
                const at = offer.run?.since ? Date.parse(offer.run.since) : NaN;
                const since = Number.isFinite(at) ? formatLiveClock(at, researchNow(), getCurrentLanguage()) : '';
                const rest = agent && since ? L.lineRunWorkingSince(agent, since) : agent;
                if (rest) state.appendChild(el('span', undefined, ` · ${rest}`));
            }
            // Started with a one-off choice: the tag as in Now.
            if (offer.run?.chosen) state.appendChild(runOnceTagEl(runChoicesOf(s), 'research-direction__run-once'));
            box.appendChild(state);
            if (offer.id) box.appendChild(this.lineRunInNowLink(offer.id, d.id));
            return box;
        }
        const btn = el('button', 'secondary research-direction__state research-direction__run-btn');
        btn.type = 'button';
        btn.dataset.do = 'run';
        setResearchActionLabel(btn, L.lineRun, researchLinkMark('work'));
        box.appendChild(btn);
        if (offer.kind === 'starting') {
            btn.setAttribute('aria-disabled', 'true');
            btn.setAttribute('aria-busy', 'true');
            prepareBusy(btn, strings.busy.starting);
            btn.dataset.busy = 'busy';
            btn.onclick = (e) => e.preventDefault();
            return box;
        }
        const why = el('p', 'research-direction__run-why');
        if (offer.kind === 'held') {
            btn.setAttribute('aria-disabled', 'true');
            btn.classList.add('is-held');
            btn.onclick = (e) => e.preventDefault();
            why.id = `research-direction-run-why-${d.id}`;
            btn.setAttribute('aria-describedby', why.id);
            if (offer.waiting) {
                // "Direction stalled: N tasks await action ›": its items in Awaiting action (spec 150 K1.2).
                const open = el('button', 'link-button research-direction__run-waiting', offer.why);
                open.type = 'button';
                open.onclick = (e) => {
                    e.stopPropagation();
                    this.openWaitingScope({ kind: 'line', id: d.id, name: d.name });
                };
                why.appendChild(open);
            } else why.appendChild(el('span', undefined, offer.why));
            if (offer.limit) {
                const settings = el('button', 'link-button research-direction__run-settings', L.runsSettingsLink);
                settings.type = 'button';
                settings.onclick = () => this.openRunsSettings();
                why.append(' ', settings);
            }
        } else {
            why.textContent = L.lineRunSub(offer.n);
            btn.setAttribute('aria-haspopup', 'dialog');
            if (view.down) holdForBridge(btn);
            else btn.onclick = () => this.showLineRunDialog(s, d, btn);
        }
        box.appendChild(why);
        return box;
    },

    /** An ended direction (folded below the order): no number; Restart beside it. */
    endedDirectionRow(d: LiveDirection, mode: Mode, view: DirectionsView): HTMLElement {
        const L = strings.live;
        const open = mode !== 'sheet' && expanded === d.id;
        const viewOnly = view.readOnly || view.phoneOnly;
        const row = el('div', `research-direction research-direction--ended is-inactive${open ? ' is-open' : ''}`);
        row.dataset.direction = d.id;
        const icon = el('span', 'research-direction__icon', d.direction ? KIND_GLYPH[d.direction] : '');
        icon.setAttribute('aria-hidden', 'true');
        if (!d.direction) icon.classList.add('is-blank');
        row.appendChild(icon);
        const main = el('div', 'research-direction__main');
        const head = el('button', 'research-direction__head');
        head.type = 'button';
        head.append(el('span', 'research-direction__name', d.name), el('span', 'research-direction__chip', L.dirDone));
        if (mode === 'sheet') head.onclick = () => this.showDirectionInTree(d, mode);
        else {
            head.setAttribute('aria-expanded', String(open));
            head.onclick = () => {
                expanded = open ? null : d.id;
                this.renderResearchOverview();
            };
        }
        main.appendChild(head);
        const bits = [d.reason ? L.dirReason(d.reason) : '', d.since ? L.dirSince(shortDate(d.since)) : ''].filter(Boolean);
        if (bits.length > 0) {
            const meta = el('div', 'research-direction__meta');
            for (const b of bits) meta.appendChild(el('span', undefined, b));
            main.appendChild(meta);
        }
        const problem = rowProblems.get(d.id);
        if (problem) main.appendChild(directionProblemBox(problem));
        if (open) main.appendChild(this.directionDetail(d, mode));
        row.appendChild(main);
        if (!viewOnly) {
            const again = el('button', 'link-button research-direction__do', L.dirResume);
            again.type = 'button';
            again.dataset.do = 'resume';
            if (view.down) holdForBridge(again);
            // Its restart on its way (§5): the spinner after the link's text.
            else if (!drawRowLinkBusy(again, rowsBusy.view(d.id))) again.onclick = () => void this.changeDirectionState(d, 'resume');
            row.appendChild(again);
        }
        return row;
    },

    /** "Save as list…" of a line's ⋯ (spec 084 §6): the dialog with the line's rule, Keep up to date on. */
    directionSaveListItem(d: LiveDirection): DirectionMenuItem {
        return {
            do: 'save-list', label: strings.research.dirSaveList,
            run: () => this.showNewPersonList({ source: 'line', rule: { kind: 'line', directionId: d.id, lineName: d.name } }),
        };
    },

    /**
     * The ⋯ menu of a managed direction: Edit · Pause / Restart · End… ·
     * the moves it can make · Save as list… · Work on it (its agent in the terminal).
     */
    /**
     * The line's tree check (spec 184 §5): its newest report ("Direction check report ›", the dot of unread AI
     * findings) once there is one, and "Check the direction…" (the choice with the line's people).
     */
    directionHealthItems(s: LiveSession, d: LiveDirection): DirectionMenuItem[] {
        const ids = directionPersonIds(d);
        const scope = { kind: 'line' as const, id: d.id, name: d.name || d.id, ...(ids ? { personIds: ids } : {}) };
        const kept = lineHealthReport(s, d.id);
        return [
            ...(kept ? [{
                do: 'health-report', label: strings.health.menuLineReport, ...(hasUnreadAi(kept) ? { dot: true } : {}),
                run: () => void this.openTreeHealthReport({ treeId: s.treeId, scope, reportId: kept.id }),
            }] : []),
            { do: 'health', label: strings.health.menuLine, run: () => this.openTreeHealthDialog({ scope }) },
        ];
    },

    /** "Hand over line tasks (N)…" (spec 201 U9): every waiting task of the line in one file, through the bridge; null: not offered, or none waits. */
    directionGiveItem(anchor: HTMLElement, s: LiveSession, d: LiveDirection): DirectionMenuItem | null {
        const device = inDeviceMode();
        if (!handoverManyOffered(s, device)) return null;
        // The status holds only the start of a long queue: then the research's own count, and its own list in the dialog.
        const here = s.queue.filter(q => q.research === d.id && q.state === 'next' && !handedOf(s.handover, q.id));
        const n = s.queueMore > 0 ? s.queueCounts?.research[d.id] ?? d.tasks ?? 0 : here.length;
        if (!n) return null;
        const t = strings.live.handover;
        const why = device || phoneViewport() ? t.whyPhone : s.ended || (s.lostSince ?? null) !== null ? t.whyOffline : n > HANDOVER_TASKS_MAX ? t.giveManyMax(HANDOVER_TASKS_MAX) : '';
        return {
            do: 'handover', label: t.giveLine(n), hint: why || t.giveLineHint, ...(why ? { disabled: true } : {}),
            run: () => n === 1 && here.length === 1 ? this.showHandover(here[0].id, { from: anchor }) : this.showHandover([], { line: { id: d.id, name: d.name || d.id, n }, from: anchor }),
        };
    },

    openManagedDirectionMenu(anchor: HTMLElement, s: LiveSession, d: LiveDirection): void {
        const L = strings.live;
        const items: (DirectionMenuItem | null)[] = [];
        items.push({ do: 'edit', label: L.dirEdit, run: () => this.openDirectionForm({ mode: 'edit', direction: d, returnFocus: anchor }) });
        if (d.state === 'active') items.push({ do: 'pause', label: L.dirPause, hint: L.dirPauseHint, run: () => void this.changeDirectionState(d, 'pause') });
        else items.push({ do: 'resume', label: L.dirResume, hint: L.dirResumeHint, run: () => void this.changeDirectionState(d, 'resume') });
        items.push({ do: 'done', label: L.dirEndMenu, hint: L.dirEndHint, run: () => this.openDirectionEnd(anchor, d) });
        if (this.directionsView(s).canOrder) {
            const order = shownOrder(s);
            const at = order.indexOf(d.id);
            const moves: DirectionMenuItem[] = [];
            if (at > 0) moves.push({ do: 'up', label: L.dirMoveUp, run: () => this.moveDirection(d.id, 'up') });
            if (at >= 0 && at < order.length - 1) moves.push({ do: 'down', label: L.dirMoveDown, run: () => this.moveDirection(d.id, 'down') });
            // To the top only from the third place on (from the second it is Move up).
            if (at > 1) moves.push({ do: 'top', label: L.dirMoveTop, run: () => this.moveDirection(d.id, 'top') });
            if (moves.length > 0) items.push(null, ...moves);
        }
        // Save as list (spec 084 §6, 6e): stays in the app, so no mark.
        if (!DataManager.listsReadOnly()) items.push(null, this.directionSaveListItem(d));
        // The tree check of the line (spec 091 §1, 184 §5): its report and the choice, in the app, no mark.
        items.push(...this.directionHealthItems(s, d));
        const give = this.directionGiveItem(anchor, s, d);
        if (give) items.push(give);
        // Its own run (spec 126 U10 §1), before the conversation: held with the reason as its hint; absent while it runs.
        const offer = this.lineRunOffer(s, d);
        const runItem: DirectionMenuItem | null = offer?.kind === 'offer'
            ? { do: 'run', label: L.lineRun, mark: researchLinkMark('work'), hint: L.lineRunHint, run: () => this.showLineRunDialog(s, d, anchor) }
            : offer?.kind === 'held' || offer?.kind === 'starting'
                ? { do: 'run', label: L.lineRun, mark: researchLinkMark('work'), hint: offer.kind === 'held' ? offer.why : strings.busy.starting, disabled: true, run: () => {} }
                : null;
        const work = d.state === 'active' && !this.activeResearchNoAgent() ? this.activeResearchLink('chat', { research: d.id }) : null;
        if (runItem || work) items.push(null);
        if (runItem) items.push(runItem);
        if (work) {
            items.push({
                do: 'work', label: L.dirWork, mark: researchLinkMark('chat'), ...(runLinesOn(s.features) ? { hint: L.dirWorkHint } : {}),
                run: () => this.launchResearchLink(work, 'agent'),
            });
        }
        this.showDirectionMenu(anchor, d, items);
    },

    /**
     * "Direction actions · {name}" of a device's phone (spec 094 §4, 4.7): a sheet
     * from below with the moves the order allows, Pause / Restart, End… and
     * Show in tree, each through the bridge without a mark. Working on the line
     * with its agent: on a device that starts the agent (K3.15) the row as on
     * the computer (AI + the terminal), else one quiet sentence says where.
     */
    openDeviceDirectionSheet(anchor: HTMLElement, s: LiveSession, d: LiveDirection): void {
        const L = strings.live;
        const rows: { id: string; label: string; sub?: string; disabled?: boolean; why?: string; run: () => void }[] = [];
        if (this.directionsView(s).canOrder) {
            const order = shownOrder(s);
            const at = order.indexOf(d.id);
            if (at > 0) rows.push({ id: 'device-dir-up', label: L.dirMoveUp, run: () => this.moveDirection(d.id, 'up') });
            if (at >= 0 && at < order.length - 1) rows.push({ id: 'device-dir-down', label: L.dirMoveDown, run: () => this.moveDirection(d.id, 'down') });
            if (at > 1) rows.push({ id: 'device-dir-top', label: L.dirMoveTop, run: () => this.moveDirection(d.id, 'top') });
        }
        if (d.state === 'active') rows.push({ id: 'device-dir-pause', label: L.dirPause, sub: L.dirPauseHint, run: () => void this.changeDirectionState(d, 'pause') });
        else rows.push({ id: 'device-dir-resume', label: L.dirResume, sub: L.dirResumeHint, run: () => void this.changeDirectionState(d, 'resume') });
        if (d.state !== 'done') rows.push({ id: 'device-dir-end', label: L.dirEndMenu, sub: L.dirEndHint, run: () => this.openDirectionEnd(anchor, d) });
        if (directionPersonIds(d)) rows.push({ id: 'device-dir-show', label: L.dirShow, run: () => this.showDirectionInTree(d, 'sheet') });
        for (const it of this.directionHealthItems(s, d)) rows.push({ id: it.do === 'health' ? 'device-dir-health' : 'device-dir-health-report', label: it.label, run: it.run });
        const give = this.directionGiveItem(anchor, s, d);
        if (give) rows.push({ id: 'device-dir-handover', label: give.label, disabled: true, why: give.hint, run: () => {} });
        const pc = deviceComputerName();
        // A device that starts the agent (K3.15 `agent.start`): the conversation as on the computer, through the gateway.
        const work = d.state === 'active' && !this.activeResearchNoAgent() ? this.activeResearchLink('chat', { research: d.id }) : null;
        const flags = researchMarkFlags(researchLinkMark('chat'));
        const workRows = work ? [{ id: 'device-dir-work', label: L.dirWork, sub: L.dirWorkHint, ai: flags.ai, ext: flags.research, run: () => this.launchResearchLink(work, 'agent') }] : [];
        // The quiet sentence after the rows (a block's own comes before its rows).
        this.presentMenuSheet(L.dirActions(d.name), [
            ...(workRows.length ? [{ rows: workRows }, { rows, divider: true }] : [{ rows }]),
            ...(d.state === 'active' && pc && !work ? [{ rows: [], quiet: strings.device.dirWorkOnComputer(pc) }] : []),
        ], { overlayClass: 'research-direction-sheet' });
    },

    /**
     * More… of an unfolded row in the sheet: what the row does not show
     * (End…, Move to the top, Work on it with its agent in the terminal);
     * Pause, Edit, Show in tree and ▲▼ are on the row.
     */
    openSheetDirectionMenu(anchor: HTMLElement, s: LiveSession, d: LiveDirection): void {
        const L = strings.live;
        const items: (DirectionMenuItem | null)[] = [];
        if (d.state !== 'done') items.push({ do: 'done', label: L.dirEndMenu, hint: L.dirEndHint, run: () => this.openDirectionEnd(anchor, d) });
        if (this.directionsView(s).canOrder && shownOrder(s).indexOf(d.id) > 1) {
            items.push({ do: 'top', label: L.dirMoveTop, run: () => this.moveDirection(d.id, 'top') });
        }
        if (!DataManager.listsReadOnly()) {
            if (items.length > 0) items.push(null);
            items.push(this.directionSaveListItem(d));
        }
        items.push(...this.directionHealthItems(s, d));
        const give = this.directionGiveItem(anchor, s, d);
        if (give) items.push(give);
        const work = d.state === 'active' && !this.activeResearchNoAgent() ? this.activeResearchLink('chat', { research: d.id }) : null;
        if (work) {
            if (items.length > 0) items.push(null);
            items.push({ do: 'work', label: L.dirWork, mark: researchLinkMark('chat'), run: () => this.launchResearchLink(work, 'agent') });
        }
        this.showDirectionMenu(anchor, d, items);
    },

    /**
     * End a direction, asked first: a small dialog by its ⋯ with an optional
     * reason (Enter ends, Esc cancels, focus back on the ⋯).
     */
    openDirectionEnd(anchor: HTMLElement, d: LiveDirection): void {
        this.closeDirectionMenu();
        this.closeDirectionEnd();
        const L = strings.live;
        const box = el('div', 'research-direction-end');
        box.id = 'research-direction-end';
        box.dataset.direction = d.id;
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-label', L.dirEndAsk(d.name));
        box.appendChild(el('div', 'research-direction-end__title', L.dirEndAsk(d.name)));
        box.appendChild(el('p', 'research-direction-end__text', L.dirEndText));
        const label = el('label', 'research-direction-end__label', L.dirReasonLabel);
        const input = el('input', 'research-direction-end__reason');
        input.type = 'text';
        input.maxLength = 400;
        label.appendChild(input);
        box.appendChild(label);
        const buttons = el('div', 'research-direction-end__buttons');
        const cancel = el('button', 'secondary', L.dirCancel);
        cancel.type = 'button';
        const confirm = el('button', 'primary', L.dirEndConfirm);
        confirm.type = 'button';
        confirm.dataset.do = 'done';
        buttons.append(cancel, confirm);
        box.appendChild(buttons);
        document.body.appendChild(box);
        const rect = anchor.getBoundingClientRect();
        const narrow = window.innerWidth <= 640;
        if (narrow) box.classList.add('is-sheet');
        else {
            const left = Math.max(8, Math.min(rect.right - box.offsetWidth, window.innerWidth - box.offsetWidth - 8));
            const below = rect.bottom + 4;
            const top = below + box.offsetHeight > window.innerHeight - 8 ? Math.max(8, rect.top - box.offsetHeight - 4) : below;
            box.style.left = `${Math.round(left)}px`;
            box.style.top = `${Math.round(top)}px`;
        }
        const back = (): void => {
            this.closeDirectionEnd();
            focusDirectionControl(d.id, focusSelector(anchor), anchor);
        };
        const end = (): void => {
            const reason = input.value.trim();
            this.closeDirectionEnd();
            focusDirectionControl(d.id, focusSelector(anchor), anchor);
            void this.changeDirectionState(d, 'done', { reason });
        };
        cancel.onclick = back;
        confirm.onclick = end;
        input.onkeydown = (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                end();
            }
        };
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                back();
            }
        };
        const onDown = (e: Event): void => {
            if (!box.contains(e.target as Node)) this.closeDirectionEnd();
        };
        document.addEventListener('keydown', onKey, true);
        const arm = setTimeout(() => document.addEventListener('pointerdown', onDown, true), 0);
        endPopoverCleanup = () => {
            clearTimeout(arm);
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('pointerdown', onDown, true);
        };
        input.focus();
    },

    closeDirectionEnd(): void {
        endPopoverCleanup?.();
        endPopoverCleanup = null;
        document.getElementById('research-direction-end')?.remove();
    },

    /**
     * Pause, end or restart a direction through the bridge: the row at once
     * in its new state, a toast with Undo (the state before, through the
     * bridge again), a busy research tried once more after 3 s, a refusal
     * said at the row. The research's new version is the tree's own.
     */
    async changeDirectionState(d: LiveDirection, what: DirectionStateDo,
        opts: { reason?: string; undo?: boolean; undoFailed?: (said: string, final?: boolean) => void } = {}): Promise<boolean> {
        this.closeDirectionMenu();
        const s = researchSession();
        if (!s || s.ended || !this.directionsView(s).canWrite || rowsBusy.has(d.id)) return false;
        const L = strings.live;
        const before = s.researches.find(x => x.id === d.id) ?? d;
        const words = what === 'pause' ? strings.busy.pausing : what === 'resume' ? strings.busy.resuming : strings.busy.saving;
        rowsBusy.start(d.id, words, () => this.redrawDirections());
        rowProblems.delete(d.id);
        this.redrawDirections();
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await withBusyRetry(() => setDirectionState(s.bridge.base, d.id, what, opts.reason));
        await rowsBusy.end(d.id);
        if (researchSession() !== s || s.ended) return false;
        if (!r.ok) {
            if (r.code === 'archive') archiveSaid = s.bridge.base;
            if (opts.undo) {
                // Undo lives in a toast: its failure is said in one too (the change stays).
                const no = directionUndoRefused(r);
                this.redrawDirections();
                // The toast's Undo working in it (§4): its end is said there.
                if (opts.undoFailed) opts.undoFailed(no.text, no.final);
                else this.showToast(no.text, 8000, { kind: 'direction', alert: true });
                return false;
            }
            rowProblems.set(d.id, {
                text: directionRefusedText(r), tone: r.code === 'busy' ? 'warn' : 'danger',
                ...(directionRetryHelps(r) ? { retry: () => void this.changeDirectionState(d, what, opts) } : {}),
            });
            this.redrawDirections();
            return false;
        }
        if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        const next: LiveDirection = r.direction?.id === d.id ? r.direction : {
            ...before, state: stateAfter(what), since: new Date().toISOString(),
            ...(opts.reason ? { reason: opts.reason } : {}),
        };
        s.researches = s.researches.map(x => x.id === d.id ? next : x);
        if (what === 'done' && expanded === d.id) expanded = null;
        this.redrawDirections();
        if (!opts.undo && before.state !== next.state) {
            const message = what === 'pause' ? L.dirToastPaused : what === 'done' ? L.dirToastEnded : L.dirToastResumed;
            const backTo = stateBack(before.state);
            this.showToast(message, 6000, {
                kind: 'direction',
                action: {
                    label: L.dirUndo, work: { label: strings.busy.reverting, sub: next.name },
                    run: () => undoInToast(said => this.changeDirectionState(next, backTo,
                        { undo: true, undoFailed: said, ...(before.reason ? { reason: before.reason } : {}) })),
                },
            });
        }
        this.researchStatusAfterWrite(s);
        return true;
    },

    /**
     * Move a direction in the order: at once in the section, written after
     * 400 ms without another move (a series of moves is one write). The
     * order said aloud for a screen reader; `focusHandle`: the moved row's
     * handle keeps the focus.
     */
    moveDirection(id: string, move: DirectionMove | { drop: number }, focusHandle = false): void {
        this.closeDirectionMenu();
        const s = researchSession();
        if (!s || s.ended || !this.directionsView(s).canOrder) return;
        const current = shownOrder(s);
        const next = typeof move === 'object' ? dropInOrder(current, id, move.drop) : moveInOrder(current, id, move);
        if (sameOrder(next, current)) return;
        pendingOrder = { base: s.bridge.base, order: next, moved: id };
        rowProblems.delete(id);
        this.directionOrderWriter(s).move(next);
        this.redrawDirections();
        const d = s.researches.find(x => x.id === id);
        if (d) announceDirections(strings.live.dirOrderSr(d.name, next.indexOf(id) + 1, next.length));
        if (focusHandle) {
            document.querySelector<HTMLElement>(`#research-overview .research-direction__handle[data-direction="${CSS.escape(id)}"]`)?.focus();
        }
    },

    /** The writer of the followed bridge's order (a new one for another bridge). */
    directionOrderWriter(s: LiveSession): DirectionOrderWriter {
        if (orderWriter?.base === s.bridge.base) return orderWriter.writer;
        orderWriter?.writer.cancel();
        const base = s.bridge.base;
        const writer = new DirectionOrderWriter(async (order) => {
            orderSaving = true;
            announceBusy(strings.busy.savingRow);
            this.redrawDirections();
            const head = await this.waitingHeadBeforeWrite(s);
            const r = await withBusyRetry(() => writeDirectionOrder(base, order));
            orderSaving = false;
            if (researchSession() !== s || s.ended) return;
            const moved = pendingOrder?.moved;
            if (r.ok) {
                if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
                const said = r.order.length > 0 ? r.order : order;
                s.researches = s.researches.map(x => said.includes(x.id) ? { ...x, order: said.indexOf(x.id) + 1 } : x);
                if (!writer.waiting && pendingOrder && sameOrder(pendingOrder.order, order)) pendingOrder = null;
                this.researchStatusAfterWrite(s);
            } else if (!writer.waiting) {
                // The order of the last status again; the box at the row moved last tries the same order again.
                pendingOrder = null;
                if (r.code === 'archive') archiveSaid = base;
                if (moved) {
                    rowProblems.set(moved, {
                        text: r.code === 'busy' ? strings.live.dirOrderBusy : directionRefusedText(r),
                        tone: r.code === 'busy' ? 'warn' : 'danger',
                        ...(directionRetryHelps(r) ? {
                            retry: () => {
                                pendingOrder = { base, order, moved };
                                rowProblems.delete(moved);
                                writer.move(order);
                                this.redrawDirections();
                            },
                        } : {}),
                    });
                }
            }
            this.redrawDirections();
        });
        orderWriter = { base, writer };
        return writer;
    },

    /** Alt+↑ / Alt+↓ / Alt+Home on a handle: the row moves, the focus stays on its handle. */
    directionHandleKey(e: KeyboardEvent, id: string): void {
        if (!e.altKey || e.ctrlKey || e.metaKey) return;
        const move: DirectionMove | null = e.key === 'ArrowUp' ? 'up' : e.key === 'ArrowDown' ? 'down' : e.key === 'Home' ? 'top' : null;
        if (!move) return;
        e.preventDefault();
        this.moveDirection(id, move, true);
    },

    /** A row dragged by mouse (the source dimmed, a line where it lands; Esc cancels). */
    wireDirectionDrag(row: HTMLElement, id: string): void {
        row.draggable = true;
        row.ondragstart = (e) => {
            if ((e.target as HTMLElement | null)?.closest?.('input, textarea')) return;
            dragging = id;
            e.dataTransfer?.setData('text/plain', id);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
            row.classList.add('is-drag-source');
        };
        row.ondragend = () => {
            row.classList.remove('is-drag-source');
            this.endDirectionDrag();
        };
    },

    /** The list takes a dragged row: the drop line follows, a drop moves it. */
    wireDirectionDrop(list: HTMLElement): void {
        list.ondragover = (e) => {
            if (!dragging) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
            showDropLine(list, dropIndexAt(list, e.clientY));
        };
        list.ondragleave = (e) => {
            if (!list.contains(e.relatedTarget as Node | null)) hideDropLine(list);
        };
        list.ondrop = (e) => {
            if (!dragging) return;
            e.preventDefault();
            const id = dragging;
            const at = dropIndexAt(list, e.clientY);
            this.endDirectionDrag(false);
            this.moveDirection(id, { drop: at });
        };
    },

    /**
     * Touch (a tablet): the handle held 300 ms picks the row up, it follows
     * the finger, lifting it drops the row there; a move before that scrolls.
     */
    wireDirectionTouchDrag(handle: HTMLElement, row: HTMLElement, id: string): void {
        handle.onpointerdown = (e) => {
            if (e.pointerType === 'mouse') return;
            const list = row.parentElement;
            if (!list) return;
            const x0 = e.clientX;
            const y0 = e.clientY;
            let held = false;
            const timer = setTimeout(() => {
                held = true;
                dragging = id;
                row.classList.add('is-drag-source');
                try { handle.setPointerCapture(e.pointerId); } catch { /* gone meanwhile */ }
            }, 300);
            const onMove = (m: PointerEvent): void => {
                if (!held) {
                    if (Math.hypot(m.clientX - x0, m.clientY - y0) > 8) stop();
                    return;
                }
                m.preventDefault();
                showDropLine(list, dropIndexAt(list, m.clientY));
            };
            const onUp = (u: PointerEvent): void => {
                const at = held ? dropIndexAt(list, u.clientY) : -1;
                stop();
                if (at >= 0) this.moveDirection(id, { drop: at }, true);
            };
            const stop = (): void => {
                clearTimeout(timer);
                handle.removeEventListener('pointermove', onMove);
                handle.removeEventListener('pointerup', onUp);
                handle.removeEventListener('pointercancel', stop);
                row.classList.remove('is-drag-source');
                if (held) this.endDirectionDrag(false);
            };
            handle.addEventListener('pointermove', onMove);
            handle.addEventListener('pointerup', onUp);
            handle.addEventListener('pointercancel', stop);
        };
    },

    /** A drag ended: the drop line goes; a redraw held back is done (`redraw`: unless a move redraws anyway). */
    endDirectionDrag(redraw = true): void {
        dragging = null;
        document.querySelectorAll<HTMLElement>('#research-overview .research-directions__list').forEach(hideDropLine);
        if (redrawAfterDrag) {
            redrawAfterDrag = false;
            if (redraw) this.renderResearchOverview();
        }
    },

    /** Redraw the overview keeping the focused control of a direction and sliding the rows that moved. */
    redrawDirections(): void {
        if (dragging) {
            redrawAfterDrag = true;
            return;
        }
        const a = document.activeElement as HTMLElement | null;
        const row = a?.closest?.<HTMLElement>('#research-overview .research-direction[data-direction]');
        const keep = row && a ? { id: row.dataset.direction!, sel: focusSelector(a) } : null;
        const tops = directionRowTops();
        this.renderResearchOverview();
        playDirectionMoves(tops);
        if (keep && (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected)) {
            focusDirectionControl(keep.id, keep.sel);
        }
    },

    /** One direction: kind, name (and the arc while worked on), person and counts, ⋯; its detail when open. */
    directionRow(s: LiveSession, d: LiveDirection, mode: Mode): HTMLElement {
        const L = strings.live;
        const phone = mode === 'sheet';
        const canDo = !phone && this.researchLinkAvailable('direction');
        const open = !phone && expanded === d.id;
        const row = el('div', `research-direction${d.state !== 'active' ? ' is-inactive' : ''}${open ? ' is-open' : ''}`);
        row.dataset.direction = d.id;

        const icon = el('span', 'research-direction__icon', d.direction ? KIND_GLYPH[d.direction] : '');
        icon.setAttribute('aria-hidden', 'true');
        if (!d.direction) icon.classList.add('is-blank');
        row.appendChild(icon);

        const main = el('div', 'research-direction__main');
        const head = el('button', 'research-direction__head');
        head.type = 'button';
        const name = el('span', 'research-direction__name', d.name);
        head.appendChild(name);
        if (d.working && d.state === 'active') head.appendChild(workingArc(s, d));
        if (d.state !== 'active') head.appendChild(el('span', 'research-direction__chip', d.state === 'paused' ? L.dirPaused : L.dirDone));
        if (phone) {
            // Phone: a tap shows the direction's people in the tree.
            head.onclick = () => this.showDirectionInTree(d, mode);
        } else {
            head.setAttribute('aria-expanded', String(open));
            head.onclick = () => {
                expanded = open ? null : d.id;
                this.renderResearchOverview();
            };
        }
        main.appendChild(head);

        const meta = el('div', 'research-direction__meta');
        if (d.state !== 'active') {
            const bits = [d.reason ? L.dirReason(d.reason) : '', d.since ? L.dirSince(shortDate(d.since)) : ''].filter(Boolean);
            if (bits.length > 0) meta.appendChild(el('span', undefined, bits.join(' · ')));
        } else {
            const focus = personByRefn(d.focus);
            if (focus) {
                const link = el('button', 'live-person-link');
                link.innerHTML = fitNameHtml(focus, fullName(focus));
                link.type = 'button';
                link.onclick = () => this.overviewShowPerson(focus.id, mode);
                meta.appendChild(link);
            }
            if (isEmpty(d)) {
                meta.appendChild(el('span', 'research-direction__empty', phone && !inDeviceMode() ? L.dirEmptyPhone : L.dirEmpty));
            } else {
                if (d.tasks) meta.appendChild(el('span', undefined, L.dirTasks(d.tasks)));
                if (d.waiting) meta.appendChild(this.directionWaitingEl(s, d));
            }
        }
        if (meta.childElementCount > 0) main.appendChild(meta);
        // Right on the row: End for an empty direction, Restart for a paused / ended one (in the research).
        if (canDo && (isEmpty(d) || d.state !== 'active')) {
            const what: ResearchDirectionDo = d.state === 'active' ? 'done' : 'resume';
            const btn = setResearchActionLabel(el('button', 'link-button research-direction__do'), what === 'done' ? L.dirEnd : L.dirResume, researchLinkMark('direction'));
            btn.type = 'button';
            btn.dataset.do = what;
            btn.onclick = () => this.runDirection(d.id, what);
            main.appendChild(btn);
        }
        if (open) main.appendChild(this.directionDetail(d, mode));
        row.appendChild(main);

        if (canDo) {
            const more = el('button', 'live-queue-more research-direction__more', '⋯');
            more.type = 'button';
            more.setAttribute('aria-label', L.dirMenu);
            more.setAttribute('aria-haspopup', 'menu');
            more.onclick = (e) => {
                e.stopPropagation();
                this.openDirectionMenu(more, d);
            };
            row.appendChild(more);
        }
        return row;
    },

    /** "Outside the directions": the arc, each task's title and its person (shown in the tree on a click). */
    outsideDirectionRow(work: readonly LiveWorker[], mode: Mode): HTMLElement {
        const L = strings.live;
        const row = el('div', 'research-direction research-direction--outside');
        row.dataset.outside = 'true';
        const icon = el('span', 'research-direction__icon is-blank');
        icon.setAttribute('aria-hidden', 'true');
        row.appendChild(icon);
        const main = el('div', 'research-direction__main');
        const head = el('div', 'research-direction__head');
        head.appendChild(el('span', 'research-direction__name', L.dirOutside));
        const arc = el('span', 'agent-mark agent-mark--spin');
        arc.setAttribute('aria-hidden', 'true');
        head.appendChild(arc);
        main.appendChild(head);
        for (const w of work) {
            const meta = el('div', 'research-direction__meta');
            meta.appendChild(el('span', 'research-direction__task', w.task || w.who));
            const person = personByRefn(w.person);
            if (person) {
                const link = el('button', 'live-person-link');
                link.innerHTML = fitNameHtml(person, fullName(person));
                link.type = 'button';
                link.title = L.showInTree;
                link.onclick = () => this.overviewShowPerson(person.id, mode);
                meta.appendChild(link);
            } else if (w.person) {
                // A person the app's tree does not have: the research's identifier, no link.
                const ref = el('span', 'live-person-unknown', w.person);
                ref.title = L.personNotInApp;
                meta.appendChild(ref);
            }
            main.appendChild(meta);
        }
        row.appendChild(main);
        return row;
    },

    /** The open detail: a person's own note, generations (ancestors), the last session, Work on it, Show in tree (`actions: false`: without them). */
    directionDetail(d: LiveDirection, mode: Mode, opts: { actions?: boolean } = {}): HTMLElement {
        const L = strings.live;
        const detail = el('div', 'research-direction__detail');
        if (d.ownNote) {
            const note = el('div', 'research-direction__own-note');
            note.append(el('div', 'research-direction__label', L.dirOwnNote), el('div', 'research-direction__own-note-text', d.ownNote));
            detail.appendChild(note);
        }
        if (d.direction === 'ancestors' && d.generations && d.generations.length > 0) {
            detail.appendChild(el('div', 'research-direction__label', L.dirGenTitle));
            const grid = el('div', 'research-direction__gens');
            d.generations.forEach((known, i) => {
                const g = i + 1;
                const max = 2 ** g;
                const cell = el('div', 'research-direction__gen');
                const bar = el('span', 'research-direction__gen-bar');
                const fill = el('span', 'research-direction__gen-fill');
                fill.style.width = `${Math.min(100, Math.round((known / max) * 100))}%`;
                bar.appendChild(fill);
                cell.append(bar, el('span', 'research-direction__gen-text', `${Math.min(known, max)}/${max} ${generationLabel(g)}`));
                grid.appendChild(cell);
            });
            detail.appendChild(grid);
        }
        if (d.last) detail.appendChild(el('div', 'research-direction__last', L.dirLast(shortDate(d.last.at), d.last.text)));
        if (opts.actions === false) return detail;
        const actions = el('div', 'research-direction__actions');
        // Nothing that leads to an agent in an archive or while the research waits for one; only an active line is worked on.
        const work = d.state !== 'active' || this.activeResearchNoAgent() ? null : this.activeResearchLink('chat', { research: d.id });
        if (work) {
            const btn = setResearchActionLabel(el('button', 'link-button'), L.dirWork, researchLinkMark('chat'));
            btn.type = 'button';
            btn.dataset.do = 'work';
            btn.onclick = () => this.launchResearchLink(work, 'agent');
            actions.appendChild(btn);
        }
        if (directionPersonIds(d)) {
            const btn = el('button', 'link-button', L.dirShow);
            btn.type = 'button';
            btn.dataset.do = 'show';
            btn.onclick = () => this.showDirectionInTree(d, mode);
            lightsGroup(btn, 'direction', d.name);
            actions.appendChild(btn);
        }
        if (actions.childElementCount > 0) detail.appendChild(actions);
        return detail;
    },

    /**
     * The people of what a direction found lit up in the tree, named by the
     * direction (false: none of them is in the tree).
     */
    showDirectionFoundInTree(d: LiveDirection, mode: Mode): boolean {
        const people = (d.found?.people ?? []).map(personByRefn).filter((p): p is Person => !!p).map(p => p.id);
        if (people.length === 0) return false;
        if (mode === 'sheet') this.closeResearchOverview();
        selectionLit = false;
        this.startPersonHighlight('direction-found', d.name, people, null);
        return true;
    },

    /** The direction's people lit up in the tree, named by the direction. */
    showDirectionInTree(d: LiveDirection, mode: Mode): void {
        const ids = directionPersonIds(d);
        if (!ids) return;
        if (mode === 'sheet') this.closeResearchOverview();
        selectionLit = false;
        this.startPersonHighlight('direction', d.name, ids, () => directionPersonIds(d) ?? []);
    },

    /** Pause / end / restart a direction in the research (the terminal asks; the next status tells). */
    runDirection(id: string, what: ResearchDirectionDo): void {
        this.closeDirectionMenu();
        const url = this.activeResearchLink('direction', { research: id, directionDo: what });
        if (url) this.launchResearchLink(url);
    },

    /** The ⋯ menu of a direction (an older research): each action in its terminal, with one line of what it does. */
    openDirectionMenu(anchor: HTMLElement, d: LiveDirection): void {
        const L = strings.live;
        const items: [ResearchDirectionDo, string, string][] = d.state === 'active'
            ? [['pause', L.dirPause, L.dirPauseHint], ['done', L.dirEnd, L.dirEndHint]]
            : [['resume', L.dirResume, L.dirResumeHint]];
        this.showDirectionMenu(anchor, d, items.map(([what, label, hint]) => ({
            do: what, label, hint, mark: researchLinkMark('direction'), run: () => this.runDirection(d.id, what),
        })));
    },

    /** A direction's ⋯ menu of `items` (null: a separator); again on the same direction closes it. */
    showDirectionMenu(anchor: HTMLElement, d: LiveDirection, items: readonly (DirectionMenuItem | null)[]): void {
        const wasOpen = document.getElementById('live-direction-menu')?.dataset.direction === d.id;
        this.closeDirectionMenu();
        if (wasOpen) return;
        const L = strings.live;
        const menu = el('div', 'context-menu live-task-menu research-direction-menu');
        menu.id = 'live-direction-menu';
        menu.dataset.direction = d.id;
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', L.dirMenu);
        for (const it of items) {
            if (!it) {
                const sep = el('div', 'context-menu-divider');
                sep.setAttribute('role', 'separator');
                menu.appendChild(sep);
                continue;
            }
            const item = el('div', 'context-menu-item research-direction-menu__item');
            item.setAttribute('role', 'menuitem');
            item.tabIndex = -1;
            item.dataset.do = it.do;
            const label = el('span', 'research-direction-menu__label');
            if (it.mark) setResearchActionLabel(label, it.label, it.mark);
            else label.textContent = it.label;
            if (it.dot) label.insertAdjacentHTML('beforeend', '<span class="kst-dot" aria-hidden="true"></span>');
            item.appendChild(label);
            if (it.hint) item.appendChild(el('span', 'research-direction-menu__hint', it.hint));
            if (it.disabled) {
                // Shown, focusable, does nothing: its hint says why.
                item.setAttribute('aria-disabled', 'true');
                item.classList.add('is-disabled');
                item.onclick = (e) => e.stopPropagation();
                menu.appendChild(item);
                continue;
            }
            const run = it.run;
            item.onclick = () => {
                this.closeDirectionMenu();
                run();
            };
            item.onkeydown = (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    this.closeDirectionMenu();
                    run();
                }
            };
            menu.appendChild(item);
        }
        document.body.appendChild(menu);
        anchor.setAttribute('aria-expanded', 'true');
        const rect = anchor.getBoundingClientRect();
        const left = Math.max(8, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8));
        const below = rect.bottom + 4;
        const top = below + menu.offsetHeight > window.innerHeight - 8 ? rect.top - menu.offsetHeight - 4 : below;
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;
        (menu.firstElementChild as HTMLElement | null)?.focus();
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.closeDirectionMenu();
                anchor.focus();
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const all = [...menu.querySelectorAll<HTMLElement>('.context-menu-item')];
                const i = all.indexOf(document.activeElement as HTMLElement);
                all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
            }
        };
        const onDown = (e: Event): void => {
            if (!menu.contains(e.target as Node) && e.target !== anchor) this.closeDirectionMenu();
        };
        document.addEventListener('keydown', onKey, true);
        // Armed after the press that opened it, and disarmed with the menu
        // (closed at once, the stray listener closed every later menu).
        const arm = setTimeout(() => document.addEventListener('pointerdown', onDown, true), 0);
        directionMenuCleanup = () => {
            clearTimeout(arm);
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('pointerdown', onDown, true);
            anchor.removeAttribute('aria-expanded');
        };
    },

    closeDirectionMenu(): void {
        directionMenuCleanup?.();
        directionMenuCleanup = null;
        document.getElementById('live-direction-menu')?.remove();
    },

    /** Open the overview on a direction: Directions unfolded, its detail open. */
    openResearchDirection(id: string): void {
        expanded = id;
        const s = researchSession();
        const state = s?.researches.find(d => d.id === id)?.state;
        if (state !== 'active') inactiveOpen = true;
        if (state === 'done') endedOpen = true;
        this.unfoldOverviewSection('directions');
        if (this.isResearchOverviewOpen()) this.renderResearchOverview();
        else this.openResearchOverview();
        requestAnimationFrame(() => {
            document.querySelector(`#research-overview .research-direction[data-direction="${CSS.escape(id)}"]`)
                ?.scrollIntoView({ block: 'nearest' });
        });
    },

    /**
     * The person's existing direction of the kind a person-menu research item
     * would start (followed live, this tree): running, or paused / ended.
     */
    personDirection(personId: PersonId, action: string): LiveDirection | null {
        const kind = MENU_KIND[action];
        const s = researchSession();
        const refn = DataManager.getPerson(personId)?.refn;
        if (!kind || !s || s.ended || s.treeId !== DataManager.getCurrentTreeId() || !refn) return null;
        const mine = s.researches.filter(d => d.direction === kind && d.focus === refn);
        return mine.find(d => d.state === 'active') ?? mine[0] ?? null;
    },
});

let directionMenuCleanup: (() => void) | null = null;
