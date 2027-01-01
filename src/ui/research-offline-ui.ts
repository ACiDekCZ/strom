/**
 * Work outside the research's directions (spec 038 K7, a research with
 * `caps.offLineBranches` and two or more directions): the section of
 * branches under the directions (each branch's person, how it is taken,
 * its tasks), the branch's choices through the bridge (how it is taken, add
 * it to a direction, create a direction from it, do not research it, back
 * to the tree's default), the branches added to a direction shown at it,
 * the reason of a task's place in the queue and its own place (Do next / To
 * the end), and the growing branch in Awaiting action. Every write goes
 * through the bridge with no mark; a refusal is said at the branch (task),
 * a write done gives a toast with Undo. Bridge text is set as text, never HTML.
 */

import { dropSuggestionOfWaiting } from '../research-suggest.js';
import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import { runBusy } from './busy.js';
import { RowBusy, drawRowMoreBusy, rowBusyStatusEl, type RowBusyMirror, type RowBusyView } from './row-busy.js';
import { Person } from '../types.js';
import {
    LiveDirection, LiveOffLine, LiveQueueItem, LiveWaiting, LiveWorker, OFF_LINE_BRANCHES_FEATURE, OFF_LINE_MODES, OffLineBranch, OffLineMode, QUEUE_NEXT_FEATURE,
    QUEUE_OWN_FEATURE, QueueWhy, researchDeviceAllows, sanitizeQueue,
} from '../research-link.js';
import { waitingOffLineOn, type WaitingScope } from '../research-waiting.js';
import { overviewInWindow, sectionWindowsOpen } from '../windows/overview-window.js';
import { BRANCH_ROW_LIT_MS, branchRowLit, lightBranchRow } from './queue-row-lit.js';
import { uiModule } from './module.js';
import { forgetQueueBulkUndo } from './queue-pick-ui.js';
import { LiveSession, el, taskCodeEl, liveQueueItem, liveSession, overviewViewing, queueHoldNote, queueKindTag, healthCheckTask, queuePaged, queueNoteText, researchSession } from './research-ui.js';
import { shownName, fitNameHtml } from '../person-name.js';
import { bookYears } from '../book-blocks.js';
import { withBusyRetry } from '../research-directions.js';
import {
    BranchModeWrite, BranchWaitingDo, DirectionWriteRefused, TaskOrderDo, TaskOrderWas, answerBranchWaiting, directionPeopleKept, directionRetryHelps, restoreTaskOrder,
    QUEUE_STATE_FEATURE, sanitizeTaskOrderWas, setBranchMode, setOffLineTree, setTaskOrder, setTaskState, type TaskStateDo,
} from '../research-directions-write.js';
import { bridgeBase } from './history-ui.js';
import { QueueList, moveQueueItemFirst, placeQueueItem, placeQueueItemInLists, requestQueueList, retryQueueList } from '../research-queue-pages.js';
import { activeDirections, directionRefusedText, holdForBridge, setQueueDirectionFilter } from './research-directions-ui.js';
import { undoInToast, type ToastWorkEnd } from './toast.js';
import { startPend, endPend, dropPend, applyPend, pendStatusEl } from './switch-pend.js';

type Mode = 'docked' | 'overlay' | 'sheet' | 'window';
/** What a task's place among the directions is named from: a session, or a status read without following. */
type LineSource = Pick<LiveSession, 'features' | 'researches'>;

/** "Outside the directions" unfolded (null: as the research suggests – open while a growing branch waits for an answer). */
let outOpen: boolean | null = null;
/** "Not researched" unfolded. */
let neverOpen = false;
/** The branch whose choices are open (one at a time). */
let branchOpen: string | null = null;
/** What a refused write says at its branch (branch id → the box). */
interface Problem { text: string; tone: 'warn' | 'danger'; retry?: () => void }
const branchProblems = new Map<string, Problem>();
/** Growing branches of Awaiting action whose answer is on its way, and which (A32). */
const branchAnswering = new Map<string, BranchWaitingDo>();
/** The queue shows one branch's tasks (the bridge it was chosen at). */
let queueBranch: { base: string; id: string } | null = null;
/** The branch added to a direction whose tasks are unfolded in the direction's detail. */
let helpsOpen: string | null = null;
/** Where "All {n} tasks in the queue ›" was pressed: the chip's × gives the focus back there. */
let chipFrom: { branch: string; where: 'section' | 'detail' } | null = null;
/** Tasks of a branch shown under it (the rest is behind the link to the queue). */
const BRANCH_TASKS_SHOWN = 3;
/** What a refused own place says at its task (task id → the text). */
const taskProblems = new Map<string, string>();
/** "Try again" of a refused place, where another try may help (a busy or silent research). */
const taskRetries = new Map<string, () => void>();
/** Tasks with a write of their place on its way (§4, 4a: the row carries the state, the ⋯ its spinner). */
const taskRows = new RowBusy();
/** Branches with a write on its way (§4: the branch's row carries it, "Saving…" and the ⋯'s spinner). */
const branchRows = new RowBusy();

/** The tasks' places being written and what a refused one says, as the overview's own window draws them (spec 079 K3). */
export function taskOrderWindowState(): { busy: string[]; shown: RowBusyMirror[]; problems: Record<string, string> } {
    return { busy: taskRows.ids(), shown: taskRows.snapshot(), problems: Object.fromEntries(taskProblems) };
}

/** The task rows' states as the main window has them (the overview's own window). */
export function mirrorTaskRows(list: readonly (RowBusyMirror | string)[]): void {
    taskRows.mirror(list);
}

/** Test hook: every task and branch row at rest. */
export function resetOffLineRows(): void {
    taskRows.clear();
    branchRows.clear();
}
/** Growing branches answered here: hidden until the next status (item id). */
const answered = new Set<string>();
/** A growing branch's item answered elsewhere here (its suggestion created or closed, spec 183 §5): hidden until the status drops it. */
export function noteBranchAnswered(id: string): void {
    answered.add(id);
}
/** Its suggestion offered again (Undo, Back to the suggestions): the item shows again when the status has it. */
export function forgetBranchAnswered(id: string): void {
    answered.delete(id);
}
/** The add-to-direction picker's cleanup (null: none open). */
let pickCleanup: (() => void) | null = null;
/** The branch ⋯ menu's cleanup. */
let branchMenuCleanup: (() => void) | null = null;

const OWN_MODES: readonly Exclude<OffLineMode, 'never'>[] = ['occasional', 'last', 'normal'];

export function personByRefn(refn: string | undefined): Person | null {
    if (!refn) return null;
    return Object.values(DataManager.getData().persons).find(p => p.refn === refn) ?? null;
}

/** The person a branch is named after ("B-P0031" → "P0031"). */
export function branchPersonRef(id: string): string {
    return id.replace(/^B-/, '');
}

/** A branch's name: its person in the tree, else the research's identifier. */
export function branchName(id: string, person?: string): string {
    const p = personByRefn(person ?? branchPersonRef(id));
    return p ? shownName(p) : person ?? branchPersonRef(id);
}

/**
 * How a branch's person is related ("brother: Marie Fíšková"): the relation
 * by the person's sex where the tree knows it (neutral without it), the
 * related person's name as it is (not declined).
 */
export function branchViaText(b: OffLineBranch): string {
    if (!b.via) return '';
    const L = strings.live;
    const sex = personByRefn(b.person)?.gender;
    const words = sex === 'male' ? L.branchRelMale : sex === 'female' ? L.branchRelFemale : L.branchRel;
    const via = personByRefn(b.via.person);
    return L.branchVia(words[b.via.rel] ?? words.other, via ? shownName(via) : b.via.person);
}

/** A direction's name ('' when the research does not list it). */
function directionName(s: LineSource, id: string | undefined): string {
    return id ? s.researches.find(d => d.id === id)?.name ?? '' : '';
}

/** The followed research shows its work outside the directions by branches. */
export function offLineShown(s: LiveSession | null): boolean {
    return !!s && !!s.caps?.offLineBranches && !!s.offLine && s.researches.length >= 2;
}

/** The branch the queue is narrowed to (null: none, or one no longer there). */
export function queueBranchFilter(s: LiveSession | null): string | null {
    if (!queueBranch || !s || queueBranch.base !== s.bridge.base || !offLineShown(s)) return null;
    return queueBranch.id;
}

export function setQueueBranchFilter(s: LiveSession | null, id: string | null): void {
    queueBranch = id && s ? { base: s.bridge.base, id } : null;
    if (!queueBranch) chipFrom = null;
}

/** A branch's tasks in the queue, as shown under the branch (§9.1a). */
export interface BranchQueueView {
    /** The first few of its tasks up next, each with its place in the whole queue (1-based). */
    rows: { q: LiveQueueItem; pos: number }[];
    /** Its tasks set aside. */
    parked: LiveQueueItem[];
    /** How many of its tasks are up next (the queue's counts; else the queue's tail not sent counted by the branch's own number). */
    total: number;
    /** Its tasks are being read through the bridge (none shown yet). */
    loading?: boolean;
    /** Reading them failed: the research busy, or no answer. */
    failed?: 'busy' | 'failed';
    /** An older bridge: its tasks stand further on in the queue than the status's window, none of them in it. */
    beyond?: boolean;
}

/**
 * The tasks of a branch in the queue's order. Read from the whole queue
 * (`paged`, `queue.page`): each task's own place and the queue's count of
 * the branch. Else from the status's window: the place is the task's number
 * in the window (the same as the queue shows); a queue sent whole is counted
 * exactly, one cut short trusts the branch's own count for the rest, and a
 * branch with none of its tasks in the window says they stand further on.
 */
export function branchQueueView(queue: readonly LiveQueueItem[], queueMore: number, b: OffLineBranch, shown = BRANCH_TASKS_SHOWN,
    paged?: { list: QueueList | null; count: number | null }): BranchQueueView {
    const windowParked = queue.filter(q => q.state === 'parked' && q.branch === b.id);
    if (paged) {
        const list = paged.list;
        if (!list || list.total === null) {
            return { rows: [], parked: windowParked, total: paged.count ?? 0, ...(list?.error ? { failed: list.error } : { loading: true }) };
        }
        const next = list.items.filter(q => q.state === 'next');
        const parked = [...list.items.filter(q => q.state === 'parked'), ...windowParked.filter(q => !list.items.some(x => x.id === q.id))];
        const read = list.next === null ? next.length : Math.max(next.length, list.total - list.items.filter(q => q.state === 'parked').length);
        return {
            rows: next.slice(0, shown).map((q, i) => ({ q, pos: q.pos ?? i + 1 })),
            parked,
            total: Math.max(paged.count ?? read, next.length),
        };
    }
    const mine: { q: LiveQueueItem; pos: number }[] = [];
    let pos = 0;
    for (const q of queue) {
        if (q.state !== 'next') continue;
        pos++;
        if (q.branch === b.id) mine.push({ q, pos: q.pos ?? pos });
    }
    const total = queueMore > 0 ? Math.max(mine.length, b.tasks - windowParked.length) : mine.length;
    return { rows: mine.slice(0, shown), parked: windowParked, total, ...(mine.length === 0 && total > 0 ? { beyond: true } : {}) };
}

/** How many of a branch's tasks are up next: the queue's count when the research says it, else the status's window. */
export function branchUpNext(s: LiveSession, b: OffLineBranch): number {
    return s.queueCounts ? s.queueCounts.branch[b.id] ?? 0 : branchQueueView(s.queue, s.queueMore, b).total;
}

/** How work outside the directions is taken, in words; a branch that is not researched says so, as its row does (spec 050). */
function offModeWord(mode: OffLineMode): string {
    return mode === 'never' ? strings.live.offNotResearched : strings.live.offMode[mode];
}

/** Why a task stands where it stands, in words ('' when the research does not say). */
export function queueWhyText(q: Pick<LiveQueueItem, 'why' | 'branch'> & Pick<LiveWaiting, 'offLine'>, s: LineSource | null): string {
    const why = q.why;
    const L = strings.live;
    // A research with branches says no reason for a task about nobody: its way outside the directions in the
    // branches' words (now and then / at the end / never), never the older research's "waits until the directions' work is done".
    if (!why && s && q.offLine && s.features?.includes(OFF_LINE_BRANCHES_FEATURE)) {
        const mode = offModeWord(q.offLine);
        return q.branch ? L.qWhyOut(mode, branchName(q.branch)) : L.qWhyOutNoBranch(mode);
    }
    if (!why || !s) return '';
    switch (why.kind) {
        case 'own': return why.do === 'next' ? L.qWhyManualNext : L.qWhyManualLast;
        case 'line': return L.qWhyLine(directionName(s, why.research) || why.research);
        case 'paused': return L.qWhyPaused;
        case 'helps': {
            const how = why.by === 'branch' && q.branch ? L.qWhyHowBranch(branchName(q.branch)) : L.qWhyHow[why.by];
            return L.qWhyHelps(directionName(s, why.research) || why.research, how);
        }
        case 'off': {
            const branch = why.branch ?? q.branch;
            const mode = offModeWord(why.mode);
            return branch ? L.qWhyOut(mode, branchName(branch)) : L.qWhyOutNoBranch(mode);
        }
    }
}

/**
 * Where the task of an item of Awaiting action stands beside the directions, in the queue's words (spec 050): its
 * direction, how it helps one, or outside them with its branch. '' when the research does not say, for an item of no
 * task, and for a direction's own work under Awaiting action narrowed to that direction (its chip says it).
 */
export function waitingLineText(s: LineSource | null, w: LiveWaiting, scope?: WaitingScope | null): string {
    if (!s || !waitingOffLineOn(s) || w.kind === 'branch') return '';
    // Outside the directions without a reason said: a branch that is not researched, or one of a task about nobody.
    if (!w.why && w.offLine) {
        const mode = offModeWord(w.offLine);
        return w.branch ? strings.live.qWhyOut(mode, branchName(w.branch)) : strings.live.qWhyOutNoBranch(mode);
    }
    const why: QueueWhy | undefined = w.why ?? (w.helps && w.research ? { kind: 'helps', research: w.research, by: w.helps } : undefined);
    if (!why || (why.kind === 'line' && scope?.kind === 'line' && scope.id === why.research)) return '';
    return queueWhyText({ why, ...(w.branch ? { branch: w.branch } : {}) }, s);
}

/**
 * Why a task at work now is done, in the queue's words (spec 036 K1.8): a
 * task that helps its line says the line and how; a task outside the lines
 * says its branch ('' = a task of a line, or an older research that does not
 * say). Under a heading that already names the line or "Outside the
 * directions" (`grouped`), how it helps alone, or the branch alone.
 */
export function workingWhyText(w: LiveWorker, s: LiveSession, grouped = false): string {
    const L = strings.live;
    if (w.helps && w.research) {
        const how = w.helps === 'branch' && w.branch ? L.qWhyHowBranch(branchName(w.branch)) : L.qWhyHow[w.helps];
        // A line the research does not list has no heading of its own: its id stays.
        return grouped && s.researches.some(d => d.id === w.research) ? how : L.qWhyHelps(directionName(s, w.research) || w.research, how);
    }
    if (w.branch && !s.researches.some(d => d.id === w.research)) {
        return grouped ? L.qWhyHowBranch(branchName(w.branch)) : L.qWhyOutBranch(branchName(w.branch));
    }
    return '';
}

/** A growing branch in Awaiting action, in the app's words ("Branch Alois Fíšek: 14 tasks outside … Near the direction … (paused)."). */
export function waitBranchText(w: LiveWaiting, s: LiveSession | null): string {
    const L = strings.live;
    const id = w.branch ?? '';
    const near = s && w.research ? s.researches.find(d => d.id === w.research) : undefined;
    const name = near ? `${near.name}${near.state === 'paused' ? ` ${L.dirNearPaused}` : ''}` : '';
    return L.waitBranchGrows(branchName(id, w.person), w.tasks ?? 0, w.persons ?? 0, name);
}

/**
 * The direction a growing branch's main button adds it to: the one the
 * research names near it while it runs; when that one is paused or ended,
 * the narrowest running direction the branch hangs on through its person
 * (`via`, else the branch's own person) by who is in which direction
 * (`directions.people`, narrowest first); with none, the paused one itself
 * (`paused`, its state said on the button). Null: no direction to add to.
 */
export function growingBranchLine(s: LiveSession, w: LiveWaiting, b: OffLineBranch | undefined): { line: LiveDirection; paused: boolean } | null {
    const near = s.researches.find(d => d.id === (w.research ?? b?.nearest));
    if (near?.state === 'active') return { line: near, paused: false };
    const who = b?.via?.person ?? b?.person ?? w.person;
    const ids = who ? directionPeopleKept(s.bridge.base)?.get(who) ?? [] : [];
    for (const id of ids) {
        const d = s.researches.find(x => x.id === id);
        if (d?.state === 'active') return { line: d, paused: false };
    }
    return near?.state === 'paused' ? { line: near, paused: true } : null;
}

/** A task's own place is set here: a research that takes it, its bridge answering, not an archive. */
export function taskOrderOffered(s: LiveSession | null): boolean {
    return !!s && !s.ended && s.lostSince === null && !!s.features?.includes(QUEUE_OWN_FEATURE) && !!s.caps?.offLineBranches;
}

/**
 * Set aside / drop / wake through the bridge (`queue.state`, spec 157 K1.4): no terminal, the same on a device, the
 * bridge answering. Without it these go through the research's terminal (the link `task`).
 */
export function taskStateOffered(s: LiveSession | null): boolean {
    return !!s && !s.ended && s.lostSince === null && !!s.features?.includes(QUEUE_STATE_FEATURE) && researchDeviceAllows('queue-state');
}

/** What a refused set aside / drop / wake says at its task. */
function taskStateRefusedText(r: DirectionWriteRefused): string {
    const L = strings.live;
    if (r.errorCode === 'queue.doing') return L.taskStateDoing;
    if (r.errorCode === 'queue.permission') return L.taskStatePermission;
    if (r.errorCode === 'queue.state' || r.errorCode === 'queue.none') return L.taskStateWas;
    return directionRefusedText(r);
}

/** "Do next" with its exact Undo (`queue.next`): with or without branches, the bridge answering, not an archive. */
export function queueNextOffered(s: LiveSession | null): boolean {
    return !!s && !s.ended && s.lostSince === null && !!s.features?.includes(QUEUE_NEXT_FEATURE);
}

/**
 * Whether "Do next" goes with a queued task: not one first already, not one
 * the agent works on now, not one set aside. Its place: the whole queue's
 * (`pos`), else its place among the status's tasks up next.
 */
export function queueNextFor(s: LiveSession, q: LiveQueueItem): boolean {
    if (q.state !== 'next') return false;
    const ahead = s.queue.filter(x => x.state === 'next');
    const place = q.pos ?? (ahead.some(x => x.id === q.id) ? ahead.findIndex(x => x.id === q.id) + 1 : undefined);
    if (place === 1) return false;
    return !s.working.some(w => !w.paused && !!w.task && w.task === q.text);
}

/**
 * The places a queued task's ⋯ offers to set (`s`: the research the overview
 * acts on, followed or viewed through its bridge without following; null:
 * none, e.g. the bridge not answering): "Do next" (`next`: with its exact
 * Undo, `queue.next`; not for a task first already, at work or set aside),
 * then To the end and Reset to default with `queue.own`.
 */
export function taskMenuOrders(s: LiveSession | null, q: LiveQueueItem | null): { next: boolean; orders: TaskOrderDo[] } {
    const next = !!s && !!q && queueNextOffered(s);
    if (!s || !q || !(taskOrderOffered(s) || next)) return { next, orders: [] };
    const orders: TaskOrderDo[] = [];
    if (!next || queueNextFor(s, q)) orders.push('next');
    if (taskOrderOffered(s)) {
        orders.push('last');
        if (q.own) orders.push('default');
    }
    return { next, orders };
}

/** A task's place written (main window: through the bridge; the overview's own window: asked of the main window). */
export type TaskOrderOutcome =
    /** `task`: the task as the bridge answered it (its place `pos`, tag and reason; null: the answer had none). */
    | { ok: true; was: TaskOrderWas | null; task?: LiveQueueItem | null }
    /** `taken`: the agent took it meanwhile (409 `queue.doing`); `bridge`: no answer; `refused`: said at the task. */
    | { ok: false; why: 'taken' | 'bridge' | 'refused' };

/** A task's place to write: "Do next", or back to its place before (`restore`). */
export type TaskOrderWrite = { do: 'next' } | { do: 'restore'; was: TaskOrderWas };

/** An outcome as it came from the main window (null: not one). */
export function taskOrderOutcomeOf(v: unknown): TaskOrderOutcome | null {
    const r = v && typeof v === 'object' ? v as Record<string, unknown> : null;
    if (!r) return null;
    if (r.ok === true) {
        const task = r.task ? sanitizeQueue([r.task], true, true)[0] ?? null : null;
        return { ok: true, was: r.was === null ? null : sanitizeTaskOrderWas(r.was), task };
    }
    return r.ok === false && (r.why === 'taken' || r.why === 'bridge' || r.why === 'refused') ? { ok: false, why: r.why } : null;
}

/** How long a task moved by "Do next" stands lit. */
export const QUEUE_FLASH_MS = 1600;
/**
 * The task moved last by "Do next": lit until `until`; focused once drawn
 * first (`focus`), then kept focused over the redraws that follow while the
 * focus has gone nowhere else (`kept`), for `QUEUE_FOCUS_KEEP_MS` at most.
 */
let queueMoved: { id: string; until: number; focus: boolean; kept: boolean; asked: number } | null = null;
let queueMovedTimer: ReturnType<typeof setTimeout> | null = null;
/** How long the focus waits for the moved task to be drawn first (the overview's own window hears it later). */
const QUEUE_FOCUS_WAIT_MS = 4000;
/** How long a redraw gives the focus back to the moved task's row. */
const QUEUE_FOCUS_KEEP_MS = 30_000;

/** The row of a task just moved by "Do next" is lit (its class). */
export function queueRowFlash(id: string): boolean {
    return !!queueMoved && queueMoved.id === id && Date.now() < queueMoved.until;
}

function markQueueMoved(id: string): void {
    queueMoved = { id, until: Date.now() + QUEUE_FLASH_MS, focus: true, kept: false, asked: Date.now() };
    if (queueMovedTimer) clearTimeout(queueMovedTimer);
    queueMovedTimer = setTimeout(() => {
        queueMovedTimer = null;
        document.querySelectorAll('.research-queue__row--flash').forEach(e => e.classList.remove('research-queue__row--flash'));
    }, QUEUE_FLASH_MS);
}

/** The moved task's rows shown now (the overview's first, then the panel's; a hidden panel's not). */
function queueMovedRows(id: string): HTMLElement[] {
    const sel = (host: string) => [...document.querySelectorAll<HTMLElement>(`${host} li.live-queue-row[data-task="${id}"]`)];
    return [...sel('#research-overview'), ...sel('#live-panel')].filter(r => r.getClientRects().length > 0);
}

/**
 * After a redraw: the moved task, once drawn first in its list, gets the
 * focus and is scrolled into view; a later redraw that dropped the focus
 * (nothing else took it) gives it back to its row.
 */
export function focusQueueMoved(): void {
    const m = queueMoved;
    if (!m) return;
    const age = Date.now() - m.asked;
    if (m.kept) {
        const at = document.activeElement;
        if (age > QUEUE_FOCUS_KEEP_MS || (at && at !== document.body && at.closest('li.live-queue-row')?.getAttribute('data-task') !== m.id)) {
            m.kept = false;
            return;
        }
        if (at && at !== document.body) return;
        const row = queueMovedRows(m.id)[0];
        if (row) {
            if (!row.hasAttribute('tabindex')) row.tabIndex = -1;
            row.focus({ preventScroll: true });
        }
        return;
    }
    if (!m.focus) return;
    if (age > QUEUE_FOCUS_WAIT_MS) {
        m.focus = false;
        return;
    }
    const row = queueMovedRows(m.id).find(r => r.parentElement?.querySelector(':scope > li.live-queue-row[data-task]') === r);
    if (!row) return;
    m.focus = false;
    m.kept = true;
    if (!row.hasAttribute('tabindex')) row.tabIndex = -1;
    row.scrollIntoView({ block: 'nearest' });
    row.focus({ preventScroll: true });
}

/** What a refused task place says (the agent at work on it: its own sentence). */
function taskRefusedText(r: DirectionWriteRefused): string {
    return r.errorCode === 'queue.doing' ? strings.live.taskDoing : directionRefusedText(r);
}

/** A branch's write that puts it back as it was. */
function branchBack(b: OffLineBranch): BranchModeWrite {
    if (b.mode === 'line' && b.line) return { line: b.line };
    return b.own ? b.mode as OffLineMode : 'default';
}

/**
 * A task's refused place in its row (§4, 4a): the sentence in the task's box (`role=alert`), "Try again" in it
 * where another try may help.
 */
export function taskProblemBox(text: string, retry: (() => void) | null): HTMLElement {
    const box = el('span', 'live-queue-problem', text);
    box.setAttribute('role', 'alert');
    if (retry) {
        const b = el('button', 'link-button live-queue-problem__retry', strings.live.dirRetry);
        b.type = 'button';
        b.dataset.do = 'retry';
        b.onclick = (e) => { e.stopPropagation(); retry(); };
        box.append(' ', b);
    }
    return box;
}

function problemBox(p: Problem): HTMLElement {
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
    return box;
}

/** The growing branches waiting for an answer (not those just answered here). */
function growingWaiting(s: LiveSession): LiveWaiting[] {
    return s.waiting.filter(w => w.kind === 'branch' && !answered.has(w.id));
}

/**
 * A redraw replaced the branch's controls: focus goes back to its chosen
 * segment, else its expander, else the section's toggle (only when the
 * focus was lost with the old element).
 */
function refocusBranch(id: string): void {
    const a = document.activeElement;
    if (a && a !== document.body && a.isConnected) return;
    const row = document.querySelector<HTMLElement>(`#research-overview .research-offline__branch[data-branch="${CSS.escape(id)}"]`);
    const target = row?.querySelector<HTMLElement>('.research-offline__seg.is-on')
        ?? row?.querySelector<HTMLElement>('.research-offline__expand, .research-offline__reset')
        ?? document.querySelector<HTMLElement>('#research-overview .research-offline__toggle');
    target?.focus({ preventScroll: true });
}

/** Place a popup by its anchor (below, or above when no room). */
function placeBy(anchor: HTMLElement, box: HTMLElement, alignRight: boolean): void {
    const rect = anchor.getBoundingClientRect();
    const left = alignRight
        ? Math.max(8, Math.min(rect.right - box.offsetWidth, window.innerWidth - box.offsetWidth - 8))
        : Math.max(8, Math.min(rect.left, window.innerWidth - box.offsetWidth - 8));
    const below = rect.bottom + 4;
    const top = below + box.offsetHeight > window.innerHeight - 8 ? Math.max(8, rect.top - box.offsetHeight - 4) : below;
    box.style.left = `${Math.round(left)}px`;
    box.style.top = `${Math.round(top)}px`;
}

// ==================== RESEARCH FOR THIS TREE: WORK OUTSIDE THE DIRECTIONS ====================

/** Where the settings' group says a refusal: a card ("mode:last"), the switch ("suggest"), a branch ("branch:B-P0031") or the tasks. */
interface SettingsProblem extends Problem { at: string }

/**
 * The group "Work outside the directions" in Research for this tree (§9.5):
 * the research it is for, what was written here and the research has not
 * said yet (a research not followed says it at its next status), the write
 * on its way and a refusal. Forgotten when the dialog opens again.
 */
const offSet: {
    rid: string;
    mode?: OffLineMode;
    suggest?: boolean;
    /** Branches put back to the tree's default here (until the status says so). */
    reset: Set<string>;
    /** Tasks given back their place here, and the status's count when that was written. */
    tasks: { ids: Set<string>; at: number } | null;
    busy: string | null;
    problem: SettingsProblem | null;
    html: string;
} = { rid: '', reset: new Set(), tasks: null, busy: null, problem: null, html: '' };

const SETTINGS_HOST = '#research-tree-settings-modal #research-offline-host';

/** The write state of a setting's item (6.1): `off:<item>`. */
function offPendKey(at: string): string {
    return `off:${at}`;
}

function forgetOffLineSettings(rid: string): void {
    if (offSet.busy) dropPend(offPendKey(offSet.busy));
    offSet.rid = rid;
    delete offSet.mode;
    delete offSet.suggest;
    offSet.reset = new Set();
    offSet.tasks = null;
    offSet.busy = null;
    offSet.problem = null;
    offSet.html = '';
}

/** The research's view of work outside the directions for the settings (followed: the live session's, else its last status). */
interface OffLineSettingsSource {
    off: LiveOffLine;
    queue: readonly LiveQueueItem[];
    base: string | null;
    up: boolean;
    live: LiveSession | null;
    /** The directions (a branch added to one names it). */
    researches: readonly LiveDirection[];
}

/** A branch with a choice of its own (added to a direction too): the tree's choice does not apply to it. */
function ownChoice(b: OffLineBranch | undefined): boolean {
    return !!b && (b.own || b.mode === 'line');
}

/** A write's refusal: a busy research or no answer can be tried again. */
function settingsProblem(at: string, r: DirectionWriteRefused, retry: () => void): SettingsProblem {
    return {
        at, text: directionRefusedText(r), tone: r.code === 'busy' ? 'warn' : 'danger',
        ...(r.code === 'busy' || r.code === 'network' || r.code === 'failed' ? { retry } : {}),
    };
}

export const researchOffLineMethods = uiModule({
    /** The name of the open tree's person by the research's number, '' when not in it (for a screen that loads no tree itself). */
    researchPersonName(ref: string): string {
        const p = personByRefn(ref);
        return p ? shownName(p) : '';
    },

    /**
     * The section "Outside the directions" under the running and paused
     * directions, above the ended ones: its sum and the tree's choice (a
     * link to the research's settings of this tree), unfolded each branch
     * (person, years, how it is taken, growing), its relation and nearest
     * direction, a few of its tasks; branches not researched folded last.
     * A phone reads it only. The tree's choice is plain text where Research
     * for this tree has no group for it (an archive, an agent away).
     */
    appendOffLineSection(list: HTMLElement, s: LiveSession, mode: Mode, canWrite: boolean, working: readonly LiveWorker[] = []): boolean {
        if (!offLineShown(s)) return false;
        const off = s.offLine!;
        const L = strings.live;
        const shown = off.branches.filter(b => b.mode !== 'line');
        const taken = shown.filter(b => b.mode !== 'never');
        const never = shown.filter(b => b.mode === 'never');
        if (shown.length === 0 && off.tasks === 0 && working.length === 0) return false;
        const growing = growingWaiting(s).length > 0;
        const open = outOpen ?? growing;
        const head = el('div', 'research-offline__head');
        const toggle = el('button', 'research-directions__inactive research-offline__toggle');
        toggle.type = 'button';
        toggle.dataset.offline = 'true';
        toggle.setAttribute('aria-expanded', String(open));
        const chevron = el('span', 'live-section__chevron', open ? '▾' : '▸');
        chevron.setAttribute('aria-hidden', 'true');
        toggle.append(chevron, el('span', 'research-offline__title', L.dirOutside),
            el('span', 'research-offline__sum', `· ${L.dirOutSum(off.queued || off.tasks, taken.length)}`));
        if (working.length > 0) {
            // Worked on now: the arc, as at a direction.
            const arc = el('span', 'agent-mark agent-mark--spin');
            arc.setAttribute('aria-hidden', 'true');
            toggle.appendChild(arc);
        }
        toggle.onclick = () => {
            outOpen = !open;
            this.renderResearchOverview();
        };
        head.appendChild(toggle);
        if (this.offLineSettingsOffered(s.treeId)) {
            const modeLink = el('button', 'link-button research-offline__mode', L.offMode[off.mode]);
            modeLink.type = 'button';
            modeLink.dataset.do = 'offline-settings';
            modeLink.title = L.offModeLink;
            modeLink.onclick = () => this.openOffLineSettings();
            head.appendChild(modeLink);
        } else {
            // Research for this tree has no such group (an archive, a research waiting for its agent): said, not offered.
            head.appendChild(el('span', 'research-offline__mode research-offline__mode--said', L.offMode[off.mode]));
        }
        list.appendChild(head);
        // What runs outside the directions now: each task and its person, folded or not.
        for (const w of working) {
            const meta = el('div', 'research-direction__meta research-offline__working');
            meta.appendChild(el('span', 'research-direction__task', w.task || w.who));
            const person = personByRefn(w.person);
            if (person) {
                const link = el('button', 'live-person-link');
                link.type = 'button';
                link.innerHTML = fitNameHtml(person, shownName(person));
                link.title = L.showInTree;
                link.onclick = () => this.overviewShowPerson(person.id, mode);
                meta.appendChild(link);
            } else if (w.person) {
                meta.appendChild(el('span', 'live-person-unknown', w.person));
            }
            list.appendChild(meta);
        }
        if (!open) return true;
        const box = el('div', 'research-offline__branches');
        for (const b of taken) box.appendChild(this.offLineBranchRow(s, b, mode, canWrite));
        if (never.length > 0) {
            const t = el('button', 'research-directions__inactive research-offline__never');
            t.type = 'button';
            t.dataset.never = 'true';
            t.setAttribute('aria-expanded', String(neverOpen));
            const c = el('span', 'live-section__chevron', neverOpen ? '▾' : '▸');
            c.setAttribute('aria-hidden', 'true');
            t.append(c, el('span', undefined, L.branchNeverGroup(never.length)));
            t.onclick = () => {
                neverOpen = !neverOpen;
                this.renderResearchOverview();
            };
            box.appendChild(t);
            if (neverOpen) for (const b of never) box.appendChild(this.offLineBranchRow(s, b, mode, canWrite));
        }
        list.appendChild(box);
        return true;
    },

    /** One branch: its head (person, years, how taken, growing), meta, samples; open: the choices; ⋯ on a computer. */
    offLineBranchRow(s: LiveSession, b: OffLineBranch, mode: Mode, canWrite: boolean): HTMLElement {
        const L = strings.live;
        const off = s.offLine!;
        // Read only: a phone without the bridge, an archive, a bridge not answering (a narrow window with it acts).
        // Read only still unfolds a branch to its tasks, without their ⋯ and the branch's choices.
        const phone = !canWrite;
        // A branch's mode: on a device when its gateway takes it (spec 157 K3.2: `branch-mode`); its tasks keep their ⋯ on a device.
        const modeWrite = canWrite && researchDeviceAllows('branch-mode');
        const never = b.mode === 'never';
        const open = !never && branchOpen === b.id;
        const row = el('div', `research-offline__branch${never ? ' is-never' : ''}${open ? ' is-open' : ''}`);
        row.dataset.branch = b.id;
        // Shown from an item of Awaiting action (spec 050): lit for a while, over a redraw too.
        if (branchRowLit(b.id)) {
            row.classList.add('is-lit');
            row.tabIndex = -1;
        }
        const main = el('div', 'research-offline__main');
        // The whole head (person's line, meta with the count, samples) unfolds the branch; the person link shows them in the tree.
        const top = el('div', `research-offline__top${never ? '' : ' is-toggle'}`);
        const head = el('div', 'research-offline__line');
        const person = personByRefn(b.person);
        if (person) {
            const link = el('button', 'live-person-link research-offline__person');
            link.type = 'button';
            link.innerHTML = fitNameHtml(person, shownName(person));
            link.title = L.showInTree;
            link.onclick = () => this.overviewShowPerson(person.id, mode);
            head.appendChild(link);
            const years = bookYears(person);
            if (years) head.appendChild(el('span', 'research-offline__years', years));
        } else {
            head.appendChild(el('span', 'research-offline__person is-unknown', b.person));
        }
        const tag = el('span', `research-offline__tag${b.own ? ' is-own' : ''}`);
        const word = never ? L.offNotResearched : L.offMode[b.mode as OffLineMode] ?? '';
        if (b.own) {
            const dot = el('span', 'research-offline__dot');
            dot.setAttribute('aria-hidden', 'true');
            tag.appendChild(dot);
            tag.setAttribute('aria-label', `${word}, ${L.branchOwnChoice}`);
        }
        tag.appendChild(el('span', undefined, word));
        head.appendChild(tag);
        if (b.grows && !never) head.appendChild(el('span', 'research-offline__grows', L.branchGrows(b.persons)));
        if (!never) {
            const expand = el('button', 'research-offline__expand');
            expand.type = 'button';
            expand.setAttribute('aria-expanded', String(open));
            expand.setAttribute('aria-label', `${branchName(b.id, b.person)}: ${L.branchQueue}`);
            const ch = el('span', 'live-section__chevron', open ? '▾' : '▸');
            ch.setAttribute('aria-hidden', 'true');
            expand.appendChild(ch);
            head.prepend(expand);
            top.onclick = (e) => {
                if ((e.target as HTMLElement).closest('.live-person-link')) return;
                branchOpen = open ? null : b.id;
                this.closeBranchPopups();
                this.closeLiveTaskMenu();
                this.renderResearchOverview();
                document.querySelector<HTMLElement>(`#research-overview .research-offline__branch[data-branch="${CSS.escape(b.id)}"] .research-offline__expand`)
                    ?.focus({ preventScroll: true });
            };
        }
        top.appendChild(head);
        const upNext = branchUpNext(s, b);
        const meta = el('div', 'research-direction__meta research-offline__meta');
        if (b.via) meta.appendChild(el('span', undefined, branchViaText(b)));
        const near = s.researches.find(d => d.id === b.nearest);
        if (near) meta.appendChild(el('span', undefined, `${L.dirNear(near.name)}${near.state === 'paused' ? ` ${L.dirNearPaused}` : ''}`));
        meta.appendChild(el('span', 'research-offline__count', !never && upNext === 0 ? L.branchNoTasks : L.dirTasks(b.tasks)));
        // Its choice on its way (§4): "Saving…" in its line, also folded (A29, A30).
        const busyWords = rowBusyStatusEl(branchRows.view(b.id));
        if (busyWords) meta.appendChild(busyWords);
        top.appendChild(meta);
        if (b.samples.length > 0 && !open && !never) {
            const samples = el('div', 'research-offline__samples', b.samples.map(x => x.text).join(' · '));
            samples.title = b.samples.map(x => x.text).join('\n');
            top.appendChild(samples);
        }
        main.appendChild(top);
        if (never) main.appendChild(el('div', 'research-offline__never-note', L.branchNeverTasks));
        const problem = branchProblems.get(b.id);
        if (problem) main.appendChild(problemBox(problem));
        if (open) {
            main.appendChild(this.branchTaskList(s, b, canWrite, 'section'));
            if (modeWrite) main.appendChild(this.offLineBranchChoices(s, b, off.mode, modeWrite));
        }
        if (never && !phone && modeWrite) {
            const reset = el('button', 'link-button research-offline__reset', L.branchReset);
            reset.type = 'button';
            reset.dataset.do = 'default';
            if (branchRows.has(b.id)) reset.setAttribute('aria-disabled', 'true');
            else reset.onclick = () => void this.changeBranchMode(b, 'default');
            main.appendChild(reset);
        }
        row.appendChild(main);
        if (!phone && !never && modeWrite) {
            const more = el('button', 'live-queue-more research-offline__more', '⋯');
            more.type = 'button';
            more.dataset.branch = b.id;
            more.setAttribute('aria-label', `${L.branchMenu}: ${branchName(b.id, b.person)}`);
            more.setAttribute('aria-haspopup', 'menu');
            // Its choice on its way: the spinner in the ⋯'s place, no menu meanwhile.
            if (!drawRowMoreBusy(more, branchRows.view(b.id))) {
                more.onclick = (e) => {
                    e.stopPropagation();
                    this.openBranchMenu(more, b);
                };
            }
            row.appendChild(more);
        }
        return row;
    },

    /** An open branch's choices under its tasks: "Taken:" Now and then · At the end · As usual, Add to the direction {nearest}. */
    offLineBranchChoices(s: LiveSession, b: OffLineBranch, treeMode: OffLineMode, canWrite: boolean): HTMLElement {
        const L = strings.live;
        const box = el('div', 'research-offline__choices');
        const taken = el('div', 'research-offline__taken');
        taken.appendChild(el('span', 'research-offline__taken-label', L.branchTaken));
        const seg = el('div', 'research-offline__segment sel-seg');
        seg.setAttribute('role', 'radiogroup');
        seg.setAttribute('aria-label', L.branchTakenAria);
        const busy = branchRows.has(b.id);
        const radios: HTMLButtonElement[] = [];
        for (const m of OWN_MODES) {
            const on = b.mode === m;
            const label = `${L.offModeCap[m]}${m === treeMode ? ` ${L.branchDefaultTag}` : ''}`;
            const r = el('button', `research-offline__seg sel-opt${on ? ' is-on' : ''}`, label);
            r.type = 'button';
            r.dataset.selForm = 'seg';
            r.setAttribute('role', 'radio');
            r.setAttribute('aria-checked', String(on));
            r.tabIndex = on || (!OWN_MODES.includes(b.mode as typeof m) && m === OWN_MODES[0]) ? 0 : -1;
            r.dataset.mode = m;
            if (!canWrite || busy) r.setAttribute('aria-disabled', 'true');
            else r.onclick = () => {
                if (on) return;
                // The tree's own choice: back to the default (it follows the tree from then on).
                void this.changeBranchMode(b, m === treeMode ? 'default' : m);
            };
            radios.push(r);
            seg.appendChild(r);
        }
        seg.onkeydown = (e) => {
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            const i = radios.indexOf(document.activeElement as HTMLButtonElement);
            const next = radios[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : radios.length - 1)) % radios.length];
            next?.focus();
            next?.click();
        };
        taken.appendChild(seg);
        box.appendChild(taken);
        const acts = el('div', 'research-offline__acts');
        const lines = activeDirections(s);
        const nearest = lines.find(d => d.id === b.nearest);
        if (lines.length > 0) {
            const add = el('button', 'secondary research-offline__add', nearest ? L.branchAdd(nearest.name) : L.branchAddPick);
            add.type = 'button';
            add.dataset.do = 'add';
            add.setAttribute('aria-haspopup', 'menu');
            if (!canWrite || busy) add.setAttribute('aria-disabled', 'true');
            else add.onclick = (e) => {
                e.stopPropagation();
                this.openBranchAddPick(add, b, lines);
            };
            acts.appendChild(add);
        }
        if (acts.childElementCount > 0) box.appendChild(acts);
        return box;
    },

    /**
     * A branch's tasks under it (§9.1a): "In the queue" over its first three
     * tasks in the queue's order, each with its number in the queue (the arc
     * while the agent works on it), a hand-set place said under it and the
     * queue's ⋯ (read only: none); its tasks set aside below, muted; "All {n}
     * tasks in the queue ›" when not all fit; a sentence when none is up next.
     */
    branchTaskList(s: LiveSession, b: OffLineBranch, canWrite: boolean, where: 'section' | 'detail'): HTMLElement {
        const L = strings.live;
        // Through the bridge: the branch's first page of the whole queue (read once per order of the queue).
        const slot = where === 'section' ? 'branch' : 'helps';
        const paged = queuePaged(s) && !!s.queueCounts;
        const read = paged ? requestQueueList(s.bridge.base, { branch: b.id }, slot) : null;
        const view = branchQueueView(s.queue, s.queueMore, b, BRANCH_TASKS_SHOWN,
            paged ? { list: read, count: s.queueCounts ? s.queueCounts.branch[b.id] ?? 0 : null } : undefined);
        const box = el('div', 'research-offline__queue');
        box.dataset.branch = b.id;
        const label = view.total === 0 || view.loading || view.failed || view.beyond ? L.branchQueue
            : view.rows.length < view.total ? L.branchQueueHead(view.rows.length, view.total) : L.branchQueueAll;
        box.appendChild(el('div', 'research-offline__queue-head', label));
        if (view.loading || view.failed) {
            this.appendQueueListState(box, view.failed ?? null, () => {
                retryQueueList(s.bridge.base, { branch: b.id }, slot);
                this.renderResearchOverview();
            });
            return box;
        }
        const list = el('ul', 'research-offline__tasks');
        const menu = canWrite && (taskOrderOffered(s) || this.researchLinkAvailable('task'));
        for (const { q, pos } of view.rows) {
            const li = el('li', 'research-offline__task');
            li.dataset.task = q.id;
            const doing = s.working.some(w => !!w.task && w.task === q.text);
            if (doing) {
                const arc = el('span', 'research-offline__task-num agent-mark agent-mark--spin');
                arc.setAttribute('aria-label', L.branchQueuePos(pos));
                li.appendChild(arc);
            } else {
                const num = el('span', 'research-offline__task-num', String(pos));
                num.setAttribute('aria-label', L.branchQueuePos(pos));
                li.appendChild(num);
            }
            const text = el('span', 'research-offline__task-text', q.text);
            const kind = queueKindTag(q, null, healthCheckTask(s));
            if (kind) text.append(' ', kind);
            // Only a hand-set place: the rest of the reason repeats the branch's row.
            if (q.own) text.appendChild(el('span', 'research-offline__task-why', q.own === 'next' ? L.qWhyManualNext : L.qWhyManualLast));
            if (doing) text.appendChild(el('span', 'research-offline__task-why', L.taskDoing));
            // Another session holds it, or its archive is used now (spec 127).
            const held = doing ? null : queueHoldNote(q, s, 'research-offline__task-why research-offline__task-held', this.laterImagesButton(s, q.id));
            if (held) text.appendChild(held);
            const problem = this.taskOrderProblem(q.id);
            if (problem) text.appendChild(taskProblemBox(problem, this.taskOrderRetry(q.id)));
            if (this.taskOrderBusy(q.id)) li.setAttribute('aria-busy', 'true');
            li.appendChild(text);
            if (menu) {
                const more = el('button', 'live-queue-more research-offline__task-more', '⋯');
                more.type = 'button';
                more.setAttribute('aria-label', strings.research.taskMenu);
                more.setAttribute('aria-haspopup', 'menu');
                more.dataset.task = q.id;
                // Its place on its way (§4): the spinner in the ⋯'s place, no menu meanwhile.
                if (!drawRowMoreBusy(more, this.taskOrderView(q.id))) {
                    more.onclick = (e) => {
                        e.stopPropagation();
                        this.openLiveTaskMenu(more, q.id);
                    };
                }
                li.appendChild(more);
            }
            // The task's number, quiet under its text (after the ⋯: the grid's next line).
            const code = taskCodeEl(q.id);
            if (code) li.appendChild(code);
            list.appendChild(li);
        }
        for (const q of view.parked) {
            const li = el('li', 'research-offline__task is-parked');
            li.dataset.task = q.id;
            li.appendChild(el('span', 'research-offline__task-num'));
            const text = el('span', 'research-offline__task-text', L.branchParked(q.text));
            // Tried again by itself: why it is set aside and when.
            const later = queueHoldNote(q, s, 'research-offline__task-why research-offline__task-held', this.laterImagesButton(s, q.id));
            if (later) text.appendChild(later);
            const why = queueWhyText(q, s) || queueNoteText(q);
            if (why) text.appendChild(el('span', 'research-offline__task-why', why));
            li.appendChild(text);
            const code = taskCodeEl(q.id);
            if (code) li.appendChild(code);
            list.appendChild(li);
        }
        if (list.childElementCount > 0) box.appendChild(list);
        if (view.beyond) {
            box.appendChild(el('p', 'research-offline__queue-empty research-offline__queue-beyond', L.branchQueueBeyond(view.total)));
        } else if (view.total === 0) {
            box.appendChild(el('p', 'research-offline__queue-empty', view.parked.length > 0 ? L.branchQueueOnlyParked : L.branchQueueEmpty));
        }
        if (view.total > view.rows.length && !view.beyond) {
            const all = el('button', 'link-button research-offline__all', L.branchAllTasks(view.total));
            all.type = 'button';
            all.dataset.do = 'all-tasks';
            all.dataset.branch = b.id;
            all.onclick = (e) => {
                e.stopPropagation();
                this.showBranchTasks(b.id, where);
            };
            box.appendChild(all);
        }
        return box;
    },

    /**
     * The whole queue narrowed to a branch's tasks: the queue unfolded, its
     * heading and the chip "Branch {name} {n} ×" at the top of the panel, the
     * focus on the chip (its × brings the focus back to the link).
     */
    showBranchTasks(id: string, where: 'section' | 'detail' = 'section'): void {
        const s = researchSession();
        if (!s) return;
        this.closeLiveTaskMenu();
        setQueueBranchFilter(s, id);
        chipFrom = { branch: id, where };
        setQueueDirectionFilter('all');
        this.unfoldOverviewSection('queue');
        this.renderResearchOverview();
        const body = document.querySelector<HTMLElement>('#research-overview .research-overview__body');
        const heading = body?.querySelector<HTMLElement>('[aria-controls="ov-sec-queue"]');
        if (body && heading) {
            // In the overview's own window the Queue's column scrolls (spec 083 §4).
            const scroller = heading.closest<HTMLElement>('.research-overview__col') ?? body;
            scroller.scrollTop += heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 6;
        }
        document.querySelector<HTMLElement>('#research-overview .research-offline__chip')?.focus({ preventScroll: true });
    },

    /**
     * "Show the branch ›" of an item outside the directions (spec 050 U4): the branch in Directions, where it is
     * decided. Directions in a window of its own, or the overview in one: that window shows it and comes forward.
     */
    showOffLineBranch(id: string): void {
        if (overviewInWindow() || sectionWindowsOpen().has('directions')) {
            this.revealBranchInWindows(id);
            return;
        }
        if (!this.isResearchOverviewOpen()) this.openResearchOverview();
        this.revealOffLineBranch(id);
    },

    /**
     * The drawn Directions at a branch outside them: "Outside the directions" unfolded, the branch with its choices
     * (one not researched: its folded group), its row in view, lit and focused. False: the branch is gone (said).
     */
    revealOffLineBranch(id: string): boolean {
        const s = researchSession();
        const b = s && offLineShown(s) ? s.offLine!.branches.find(x => x.id === id && x.mode !== 'line') : undefined;
        if (!b) {
            this.showToast(strings.live.branchGone);
            return false;
        }
        outOpen = true;
        if (b.mode === 'never') neverOpen = true;
        else branchOpen = id;
        lightBranchRow(id);
        this.unfoldOverviewSection('directions');
        this.renderResearchOverview();
        const sel = `#research-overview .research-offline__branch[data-branch="${CSS.escape(id)}"]`;
        const row = document.querySelector<HTMLElement>(sel);
        if (row) {
            row.scrollIntoView?.({ block: 'nearest' });
            (row.querySelector<HTMLElement>('.research-offline__expand') ?? row).focus({ preventScroll: true });
        }
        // Lit until the next click in the overview, else for a while.
        const dim = (): void => {
            clearTimeout(timer);
            document.removeEventListener('click', onClick, true);
            if (!branchRowLit(id)) lightBranchRow(null);
            document.querySelectorAll(`${sel}.is-lit`).forEach(e => e.classList.remove('is-lit'));
        };
        const onClick = (e: MouseEvent): void => {
            if (!(e.target as Element | null)?.closest?.('#research-overview')) return;
            lightBranchRow(null);
            dim();
        };
        const timer = setTimeout(dim, BRANCH_ROW_LIT_MS);
        // The click that brought it here is over before the next one counts.
        setTimeout(() => { if (branchRowLit(id)) document.addEventListener('click', onClick, true); }, 0);
        return true;
    },

    /** The chip of a narrowed queue: "Branch {name} {n} ×". */
    branchQueueChip(s: LiveSession, id: string, n: number): HTMLElement {
        const L = strings.live;
        const chip = el('button', 'research-overview__filter sel-opt research-offline__chip', `${L.branchQueueChip(branchName(id), n)} ×`);
        chip.type = 'button';
        chip.setAttribute('aria-pressed', 'true');
        chip.title = L.branchQueueChipClear;
        chip.dataset.branch = id;
        chip.onclick = () => {
            const from = chipFrom?.branch === id ? chipFrom : null;
            setQueueBranchFilter(s, null);
            this.renderResearchOverview();
            // Back to the link it came from, when its branch is still unfolded; else the queue's first pill.
            const link = from ? document.querySelector<HTMLElement>(
                `#research-overview .research-offline__all[data-branch="${CSS.escape(id)}"]`) : null;
            (link ?? document.querySelector<HTMLElement>('#research-overview .research-overview__queue-filters .research-overview__filter'))?.focus();
        };
        return chip;
    },

    /** Add to a direction: the running ones, the nearest first (lit, "nearest"). */
    openBranchAddPick(anchor: HTMLElement, b: OffLineBranch, lines: readonly LiveDirection[]): void {
        const wasOpen = document.getElementById('research-offline-pick')?.dataset.branch === b.id;
        this.closeBranchPopups();
        if (wasOpen) return;
        const L = strings.live;
        const menu = el('div', 'context-menu live-task-menu research-offline-pick');
        menu.id = 'research-offline-pick';
        menu.dataset.branch = b.id;
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', L.branchAddTitle);
        menu.appendChild(el('div', 'research-offline-pick__title', L.branchAddTitle));
        const sorted = [...lines].sort((x, y) => (x.id === b.nearest ? -1 : 0) - (y.id === b.nearest ? -1 : 0));
        for (const d of sorted) {
            const item = el('div', `context-menu-item research-offline-pick__item${d.id === b.nearest ? ' is-nearest' : ''}`);
            item.setAttribute('role', 'menuitem');
            item.tabIndex = -1;
            item.dataset.direction = d.id;
            item.appendChild(el('span', 'research-offline-pick__name', d.name));
            if (d.id === b.nearest) item.appendChild(el('span', 'research-offline-pick__near', L.branchNearest));
            const run = (): void => {
                this.closeBranchPopups();
                void this.changeBranchMode(b, { line: d.id });
            };
            item.onclick = run;
            item.onkeydown = (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); run(); }
            };
            menu.appendChild(item);
        }
        this.showBranchPopup(anchor, menu, false, c => { pickCleanup = c; });
    },

    /** The ⋯ of a branch: Create a direction from it (a computer) · Do not research · Reset to default (own choice). */
    openBranchMenu(anchor: HTMLElement, b: OffLineBranch): void {
        const wasOpen = document.getElementById('research-offline-menu')?.dataset.branch === b.id;
        this.closeBranchPopups();
        if (wasOpen) return;
        const L = strings.live;
        const menu = el('div', 'context-menu live-task-menu research-direction-menu research-offline-menu');
        menu.id = 'research-offline-menu';
        menu.dataset.branch = b.id;
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', L.branchMenu);
        const items: [string, string, string | undefined, () => void][] = [];
        items.push(['create', L.branchCreate, undefined, () => this.createDirectionFromBranch(b, anchor)]);
        items.push(['never', L.branchNever, L.branchNeverHint, () => void this.changeBranchMode(b, 'never')]);
        if (b.own) items.push(['default', L.branchReset, undefined, () => void this.changeBranchMode(b, 'default')]);
        for (const [what, label, hint, run] of items) {
            const item = el('div', 'context-menu-item research-direction-menu__item');
            item.setAttribute('role', 'menuitem');
            item.tabIndex = -1;
            item.dataset.do = what;
            item.appendChild(el('span', 'research-direction-menu__label', label));
            if (hint) item.appendChild(el('span', 'research-direction-menu__hint', hint));
            const go = (): void => {
                this.closeBranchPopups();
                run();
            };
            item.onclick = go;
            item.onkeydown = (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
            };
            menu.appendChild(item);
        }
        this.showBranchPopup(anchor, menu, true, c => { branchMenuCleanup = c; });
    },

    /** Show a popup by its anchor: arrows move, Escape closes (focus back), a press elsewhere closes. */
    showBranchPopup(anchor: HTMLElement, menu: HTMLElement, alignRight: boolean, keep: (cleanup: () => void) => void): void {
        document.body.appendChild(menu);
        anchor.setAttribute('aria-expanded', 'true');
        placeBy(anchor, menu, alignRight);
        menu.querySelector<HTMLElement>('.context-menu-item')?.focus();
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.closeBranchPopups();
                anchor.focus();
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const all = [...menu.querySelectorAll<HTMLElement>('.context-menu-item')];
                const i = all.indexOf(document.activeElement as HTMLElement);
                all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
            }
        };
        const onDown = (e: Event): void => {
            if (!menu.contains(e.target as Node) && e.target !== anchor) this.closeBranchPopups();
        };
        document.addEventListener('keydown', onKey, true);
        const arm = setTimeout(() => document.addEventListener('pointerdown', onDown, true), 0);
        keep(() => {
            clearTimeout(arm);
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('pointerdown', onDown, true);
            anchor.removeAttribute('aria-expanded');
            menu.remove();
        });
    },

    closeBranchPopups(): void {
        pickCleanup?.();
        pickCleanup = null;
        branchMenuCleanup?.();
        branchMenuCleanup = null;
    },

    /**
     * Create a direction from a branch: the form with its person, the kind
     * from the relation (a sibling of an ancestor: descendants; an in-law:
     * ancestors), and the branch (the research adds it to the new direction).
     */
    createDirectionFromBranch(b: OffLineBranch, returnFocus: HTMLElement | null, waiting?: LiveWaiting): void {
        const kind = b.via?.rel === 'partner' ? 'ancestors' : 'descendants';
        const note = branchViaText(b);
        this.openDirectionForm({
            mode: 'new', person: b.person, kind, branch: b.id, kindFromBranch: true, ...(note ? { branchNote: note } : {}), returnFocus,
        });
    },

    /**
     * A branch's choice through the bridge: the section at once in its new
     * state, a toast with Undo (the choice before), a busy research tried
     * again once after 3 s, a refusal said at the branch.
     */
    async changeBranchMode(b: OffLineBranch, to: BranchModeWrite, opts: { undo?: boolean } = {}): Promise<boolean> {
        this.closeBranchPopups();
        // Followed, or viewed through its bridge without following (spec 057 §7, 1209).
        const s = researchSession();
        if (!s || s.ended || !s.offLine || branchRows.has(b.id) || !this.directionsView(s).canWrite || !researchDeviceAllows('branch-mode')) return false;
        const L = strings.live;
        const before = s.offLine.branches.find(x => x.id === b.id) ?? b;
        branchRows.start(b.id, strings.busy.saving, () => { this.redrawDirections(); refocusBranch(b.id); });
        branchProblems.delete(b.id);
        this.redrawDirections();
        refocusBranch(b.id);
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await withBusyRetry(() => setBranchMode(s.bridge.base, b.id, to));
        await branchRows.end(b.id);
        if (researchSession() !== s || s.ended || !s.offLine) return false;
        if (!r.ok) {
            branchProblems.set(b.id, {
                text: r.code === 'none' && r.errorCode !== 'directions.none' ? L.branchGone : directionRefusedText(r),
                tone: r.code === 'busy' ? 'warn' : 'danger',
                ...(r.code === 'busy' || r.code === 'network' || r.code === 'failed' ? { retry: () => void this.changeBranchMode(b, to, opts) } : {}),
            });
            this.redrawDirections();
            refocusBranch(b.id);
            return false;
        }
        if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        const treeMode = s.offLine.mode;
        const next: OffLineBranch = r.branch?.id === b.id ? r.branch : {
            ...before,
            ...(typeof to === 'object' ? { mode: 'line' as const, line: to.line, own: true }
                : to === 'default' ? { mode: treeMode, own: false, line: undefined } : { mode: to, own: true, line: undefined }),
        };
        s.offLine = { ...s.offLine, branches: s.offLine.branches.map(x => x.id === b.id ? next : x) };
        if (helpsOpen === b.id && next.mode !== 'line') helpsOpen = null;
        if (next.mode === 'line' || next.mode === 'never') {
            if (branchOpen === b.id) branchOpen = null;
            if (queueBranch?.id === b.id && next.mode === 'never') queueBranch = null;
        }
        this.redrawDirections();
        refocusBranch(b.id);
        if (!opts.undo) {
            const message = typeof to === 'object' ? L.dirToastAdded : to === 'never' ? L.dirToastBranchOff : L.dirToastSaved;
            const back = branchBack(before);
            this.showToast(message, 6000, {
                kind: 'direction',
                action: { label: L.dirUndo, run: () => this.undoBranchMode(next, back), work: { label: strings.busy.reverting } },
            });
        }
        this.researchStatusAfterWrite(s);
        return true;
    },

    /** The branches added to a direction, in its detail: "Branch {name} helps too · {n} tasks · Remove from the direction". */
    appendDirectionBranches(detail: HTMLElement, s: LiveSession, d: LiveDirection, canWrite: boolean): void {
        if (!offLineShown(s)) return;
        const L = strings.live;
        // "·" goes with the part after it: a wrapped line never ends with a dot.
        const part = (control: HTMLElement): HTMLElement => {
            const group = el('span', 'research-offline__helps-part');
            const dot = el('span', 'research-offline__sep', '·');
            dot.setAttribute('aria-hidden', 'true');
            group.append(dot, control);
            return group;
        };
        for (const b of s.offLine!.branches.filter(x => x.mode === 'line' && x.line === d.id)) {
            const wrap = el('div', 'research-offline__helps-box');
            wrap.dataset.branch = b.id;
            const line = el('div', 'research-offline__helps');
            line.dataset.branch = b.id;
            line.appendChild(el('span', undefined, L.dirBranchHelps(branchName(b.id, b.person))));
            // The count unfolds the branch's tasks under the line (the same list as in the section).
            const open = helpsOpen === b.id;
            const toggle = el('button', 'link-button research-offline__helps-toggle');
            toggle.type = 'button';
            toggle.dataset.do = 'branch-tasks';
            toggle.setAttribute('aria-expanded', String(open));
            const ch = el('span', 'live-section__chevron', open ? '▾' : '▸');
            ch.setAttribute('aria-hidden', 'true');
            toggle.append(ch, el('span', undefined, branchUpNext(s, b) === 0 ? L.branchNoTasks : L.dirTasks(b.tasks)));
            toggle.onclick = (e) => {
                e.stopPropagation();
                helpsOpen = open ? null : b.id;
                this.closeLiveTaskMenu();
                this.redrawDirections();
                document.querySelector<HTMLElement>(`#research-overview .research-offline__helps[data-branch="${CSS.escape(b.id)}"] .research-offline__helps-toggle`)
                    ?.focus({ preventScroll: true });
            };
            line.appendChild(part(toggle));
            if (canWrite && researchDeviceAllows('branch-mode')) {
                const remove = el('button', 'link-button research-offline__remove', L.dirBranchRemove);
                remove.type = 'button';
                remove.dataset.do = 'remove-branch';
                if (branchRows.has(b.id)) remove.setAttribute('aria-disabled', 'true');
                else remove.onclick = () => void this.changeBranchMode(b, 'default');
                line.appendChild(part(remove));
                // Its removal on its way (A31): "Saving…" after it.
                const words = rowBusyStatusEl(branchRows.view(b.id));
                if (words) line.appendChild(part(words));
            }
            const problem = branchProblems.get(b.id);
            if (problem) line.appendChild(problemBox(problem));
            wrap.appendChild(line);
            if (open) wrap.appendChild(this.branchTaskList(s, b, canWrite, 'detail'));
            const actions = detail.querySelector('.research-direction__actions');
            detail.insertBefore(wrap, actions);
        }
    },

    /**
     * Open the research's settings of the overview's tree at "Work outside the directions":
     * the followed research's, else the one viewed without following (spec 057 §7).
     */
    openOffLineSettings(): void {
        const treeId = liveSession()?.treeId ?? overviewViewing()?.treeId;
        if (!treeId) return;
        // The overview as a full-screen sheet stays above every dialog: it goes first.
        if (document.querySelector('#research-overview.research-overview--sheet')) this.closeResearchOverview();
        void this.showResearchTreeSettings(treeId).then(() => {
            const group = document.getElementById('research-offline-host');
            group?.scrollIntoView({ block: 'start' });
            group?.querySelector<HTMLInputElement>('input[name="research-offline-mode"]:checked')?.focus({ preventScroll: true });
        });
    },

    // ==================== A TASK'S OWN PLACE ====================

    /** What a refused own place says at its task ('' none). */
    taskOrderProblem(id: string): string {
        return taskProblems.get(id) ?? '';
    },

    /** A task's place in the queue is being written. */
    taskOrderBusy(id: string): boolean {
        return taskRows.has(id);
    },

    /** The task row's state while its place is written (§4, 4a; null: at rest). */
    taskOrderView(id: string): RowBusyView | null {
        return taskRows.view(id);
    },

    /** "Try again" of a refused place at its task (null: another try would not help). */
    taskOrderRetry(id: string): (() => void) | null {
        return taskRetries.get(id) ?? null;
    },

    /**
     * Do next / To the end / Reset to default through the bridge: a toast
     * with Undo, the agent at work on it (409 `queue.doing`) said at the task.
     */
    async changeTaskOrder(task: string, what: TaskOrderDo, opts: { undo?: boolean } = {}): Promise<boolean> {
        this.closeLiveTaskMenu();
        // Followed, or viewed through its bridge without following (spec 057 §7): the tree stays as it is.
        const s = researchSession();
        if (!s || !(taskOrderOffered(s) || (what === 'next' && queueNextOffered(s))) || taskRows.has(task)) return false;
        // A newer change of the queue: the last selection's Undo no longer goes (spec 180 D6).
        if (!opts.undo) forgetQueueBulkUndo();
        const L = strings.live;
        const before = liveQueueItem(s, task);
        taskRows.start(task, strings.busy.saving, () => this.renderLivePanel());
        taskProblems.delete(task);
        taskRetries.delete(task);
        this.renderLivePanel();
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await withBusyRetry(() => setTaskOrder(s.bridge.base, task, what));
        await taskRows.end(task);
        if (researchSession() !== s || s.ended) return false;
        if (!r.ok) {
            taskProblems.set(task, taskRefusedText(r));
            // A busy or silent research: another try may help (not the agent at work on it, not an Undo in a toast).
            if (!opts.undo && r.errorCode !== 'queue.doing' && directionRetryHelps(r)) {
                taskRetries.set(task, () => void this.changeTaskOrder(task, what));
            }
            this.renderLivePanel();
            return false;
        }
        if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        s.queue = s.queue.map(q => {
            if (q.id !== task) return q;
            if (r.task?.id === task) return r.task;
            const { own: _own, ...rest } = q;
            return what === 'default' ? rest : { ...rest, own: what, why: { kind: 'own', do: what } };
        });
        this.renderLivePanel();
        if (!opts.undo) {
            const back: TaskOrderDo = before?.own ?? 'default';
            // With `queue.next` Undo puts it back exactly (the bridge said where it was).
            const was = queueNextOffered(s) ? r.was : null;
            this.showToast(L.dirToastSaved, 6000, {
                kind: 'direction',
                action: {
                    label: L.dirUndo, work: { label: strings.busy.reverting, sub: task },
                    run: () => was ? this.restoreTaskPlace(task, was, { inToast: true })
                        : undoInToast(async said => {
                            const ok = await this.changeTaskOrder(task, back, { undo: true });
                            if (!ok && taskProblems.get(task)) said(taskProblems.get(task)!);
                            return ok;
                        }),
                },
            });
        }
        this.researchStatusAfterWrite(s);
        return true;
    },

    /**
     * Set a task aside, drop it or wake it through the bridge (`queue.state`): a toast with Undo (a task set aside or
     * dropped woken again, a woken one set aside again); a refusal said at the task in plain words, the archive's
     * decision as the computer's (`queue.permission`).
     */
    async changeTaskState(task: string, what: TaskStateDo, opts: { undo?: boolean } = {}): Promise<boolean> {
        this.closeLiveTaskMenu();
        const s = researchSession();
        if (!s || !taskStateOffered(s) || taskRows.has(task)) return false;
        if (!opts.undo) forgetQueueBulkUndo();
        taskRows.start(task, strings.busy.saving, () => this.renderLivePanel());
        taskProblems.delete(task);
        taskRetries.delete(task);
        this.renderLivePanel();
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await withBusyRetry(() => setTaskState(s.bridge.base, task, what));
        await taskRows.end(task);
        if (researchSession() !== s || s.ended) return false;
        if (!r.ok) {
            taskProblems.set(task, taskStateRefusedText(r));
            const final = r.errorCode === 'queue.doing' || r.errorCode === 'queue.state' || r.errorCode === 'queue.none'
                || r.errorCode === 'queue.permission';
            if (!opts.undo && !final && directionRetryHelps(r)) taskRetries.set(task, () => void this.changeTaskState(task, what));
            this.renderLivePanel();
            // Not where it was: the queue as the research has it now.
            if (r.errorCode === 'queue.state' || r.errorCode === 'queue.none' || r.errorCode === 'task.handed') this.researchStatusAfterWrite(s);
            return false;
        }
        if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        // At once as the bridge said: dropped out of the lists, set aside among the parked, woken among the next.
        s.queue = r.state === 'dropped' || !r.task ? s.queue.filter(q => q.id !== task)
            : s.queue.map(q => (q.id === task ? r.task! : q));
        // A waiting list's task dropped (spec 190 §9): the list will not come, its waiting row goes; Undo brings it back.
        const listDropped = what === 'drop' ? this.listTaskDropped(task) : null;
        this.renderLivePanel();
        if (!opts.undo) {
            const back: TaskStateDo = what === 'wake' ? 'park' : 'wake';
            this.showToast(listDropped ? strings.lists.agent.toastDropped(listDropped.name) : strings.live.taskStateToast[what], 6000, {
                kind: 'direction',
                action: {
                    label: strings.live.dirUndo, work: { label: strings.busy.reverting, sub: task },
                    run: () => undoInToast(async said => {
                        const ok = await this.changeTaskState(task, back, { undo: true });
                        if (!ok && taskProblems.get(task)) said(taskProblems.get(task)!);
                        if (ok && listDropped) this.listTaskWoken(listDropped);
                        return ok;
                    }),
                },
            });
        }
        this.researchStatusAfterWrite(s);
        return true;
    },

    /**
     * "Do next" or its Undo through the bridge (`queue.next`), the screen kept
     * right meanwhile: the task first in the lists drawn, its place before kept
     * for Undo. A refusal other than the agent at work or a silent bridge is
     * said at the task. The overview's own window asks the main window for it.
     */
    async writeTaskOrder(task: string, body: TaskOrderWrite): Promise<TaskOrderOutcome> {
        // Followed, or viewed through its bridge without following (spec 057 §7): the tree stays as it is.
        const s = researchSession();
        if (!s || !queueNextOffered(s) || taskRows.has(task)) return { ok: false, why: 'refused' };
        taskRows.start(task, strings.busy.saving, () => this.renderLivePanel());
        taskProblems.delete(task);
        taskRetries.delete(task);
        this.renderLivePanel();
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await withBusyRetry(() => (body.do === 'next' ? setTaskOrder(s.bridge.base, task, 'next') : restoreTaskOrder(s.bridge.base, task, body.was)));
        await taskRows.end(task);
        if (researchSession() !== s || s.ended) return { ok: false, why: 'refused' };
        if (!r.ok) {
            const taken = r.errorCode === 'queue.doing';
            const silent = r.code === 'network' || r.code === 'busy' || r.code === 'failed';
            if (!taken && !silent) taskProblems.set(task, taskRefusedText(r));
            this.renderLivePanel();
            // The agent took it: the queue as the research has it now (the task goes to Now).
            if (taken) this.researchStatusAfterWrite(s);
            return { ok: false, why: taken ? 'taken' : silent ? 'bridge' : 'refused' };
        }
        if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        if (body.do === 'next') {
            // First among the tasks up next, the places before it one on; the research's order comes with the next status.
            const q = s.queue.find(x => x.id === task);
            const was = q?.pos;
            if (q) {
                const moved: LiveQueueItem = { ...(r.task?.id === task ? r.task : q), own: 'next', ...(q.why ? { why: { kind: 'own', do: 'next' } } : {}) };
                if (q.pos !== undefined) moved.pos = 1;
                s.queue = [moved, ...s.queue.filter(x => x !== q)];
            }
            s.queue = s.queue.map(x => (x.id !== task && x.state === 'next' && x.pos !== undefined && (was === undefined || x.pos < was) ? { ...x, pos: x.pos + 1 } : x));
            moveQueueItemFirst(s.bridge.base, task);
        } else if (r.task?.id === task) {
            // Back where the bridge says it is now: its place, its tag and its sentence at once (not with the next status).
            const placed = placeQueueItem(s.queue, r.task, s.queueMore > 0);
            s.queue = placed.items;
            if (placed.out) s.queueMore++;
            placeQueueItemInLists(s.bridge.base, r.task);
        } else {
            // An answer without the task: its mark as it was; its place comes with the next status.
            s.queue = s.queue.map(x => {
                if (x.id !== task) return x;
                const { own: _own, why, ...rest } = x;
                if (body.was.own) return { ...rest, own: body.was.own, ...(why ? { why: { kind: 'own', do: body.was.own } } : {}) };
                // Its own place's sentence goes with it (the research's reason comes with the next status).
                return why && why.kind !== 'own' ? { ...rest, why } : rest;
            });
        }
        this.renderLivePanel();
        this.researchStatusAfterWrite(s);
        // The task as answered: the overview's own window places it in its lists read by pages.
        return { ok: true, was: r.was, task: r.task?.id === task ? r.task : null };
    },

    /**
     * "Do next" from a task's ⋯: the task on top, lit and focused, a toast with Undo (6 s). `inToast`: "Try
     * again" in a toast (A35), its end given back to that toast.
     */
    async doTaskNext(task: string, opts: { inToast?: boolean } = {}): Promise<ToastWorkEnd | undefined> {
        this.closeLiveTaskMenu();
        const L = strings.live;
        const out = await this.writeTaskOrder(task, { do: 'next' });
        if (out.ok) {
            markQueueMoved(task);
            this.renderLivePanel();
            focusQueueMoved();
            const was = out.was;
            // Undo works in the toast (A34): "Undoing…", then its end there.
            const undo = was ? { label: L.queueUndo, run: () => this.restoreTaskPlace(task, was, { inToast: true }),
                work: { label: strings.busy.reverting, sub: task } } : undefined;
            if (opts.inToast) return { ok: true, text: L.queueMoved(task), ...(undo ? { action: undo } : {}) };
            this.showToast(L.queueMoved(task), 6000, { kind: 'queue-next', ...(undo ? { action: undo } : {}) });
            return undefined;
        }
        if (opts.inToast) return this.taskOrderRefusedEnd(task, out.why);
        this.taskOrderRefusedToast(out.why, () => this.doTaskNext(task, { inToast: true }), strings.busy.saving);
        return undefined;
    },

    /** Undo of "Do next" (and of a place set with `queue.next`): the task exactly where it was. */
    async restoreTaskPlace(task: string, was: TaskOrderWas, opts: { inToast?: boolean } = {}): Promise<ToastWorkEnd | undefined> {
        if (queueMoved?.id === task) queueMoved = null;
        const out = await this.writeTaskOrder(task, { do: 'restore', was });
        if (opts.inToast) return out.ok ? { ok: true, text: strings.busy.undone } : this.taskOrderRefusedEnd(task, out.why);
        if (!out.ok) this.taskOrderRefusedToast(out.why, () => this.restoreTaskPlace(task, was, { inToast: true }), strings.busy.reverting);
        return undefined;
    },

    /**
     * A refused place: the agent at work on it (no Undo), or a silent bridge with Try again (working in the
     * toast, A35, `busy` its words); others are said at the task.
     */
    taskOrderRefusedToast(why: 'taken' | 'bridge' | 'refused', retry: () => Promise<ToastWorkEnd | undefined>, busy: string): void {
        const L = strings.live;
        if (why === 'taken') this.showToast(L.taskDoing, 6000, { kind: 'queue-next' });
        else if (why === 'bridge') {
            this.showToast(L.queueBridgeErr, 6000, { kind: 'queue-next', action: { label: L.dirRetry, run: retry, work: { label: busy, failed: strings.busy.errRefused } } });
        }
    },

    /** A refused place as the end of a toast's work: the agent at work on it (no Try again), a silent bridge, or the task's reason. */
    taskOrderRefusedEnd(task: string, why: 'taken' | 'bridge' | 'refused'): ToastWorkEnd {
        const L = strings.live;
        if (why === 'taken') return { ok: false, text: L.taskDoing, whole: true, retry: false };
        if (why === 'bridge') return { ok: false, text: L.queueBridgeErr, whole: true };
        return { ok: false, text: taskProblems.get(task) || strings.busy.failed };
    },

    /** Undo of a branch's choice in its toast (§4): its end there, the branch's reason when it was refused. */
    async undoBranchMode(next: OffLineBranch, back: BranchModeWrite): Promise<ToastWorkEnd> {
        return undoInToast(async said => {
            const ok = await this.changeBranchMode(next, back, { undo: true });
            if (!ok && branchProblems.get(next.id)) said(branchProblems.get(next.id)!.text);
            return ok;
        });
    },

    // ==================== A GROWING BRANCH IN AWAITING ACTION ====================

    /**
     * A new status's waiting items: a growing branch answered here stays
     * hidden while a status read before the answer still lists it; once a
     * status leaves it out, it is forgotten (a later one may ask again).
     */
    withoutBranchAnswers(items: LiveWaiting[]): LiveWaiting[] {
        for (const id of [...answered]) if (!items.some(w => w.id === id)) answered.delete(id);
        return answered.size === 0 ? items : items.filter(w => !answered.has(w.id));
    },

    /**
     * A growing branch's buttons: Add to the direction {line} (main: the
     * nearest running one, a paused one only when no running one is near,
     * said so), Create a direction · Leave as it is · Do not research; the
     * hint under them.
     * A computer whose bridge does not answer now keeps the buttons held
     * (they say why, as the Directions section does); the app on a phone
     * without the bridge, an archive and an older bridge say where it is
     * answered.
     */
    appendBranchWaitingActions(host: HTMLElement, w: LiveWaiting, s: LiveSession): void {
        const L = strings.live;
        const off = s.offLine;
        const b = off?.branches.find(x => x.id === w.branch);
        const view = this.directionsView(s);
        const held = offLineShown(s) && view.down && view.managed && !view.readOnly && !view.phoneOnly;
        const canWrite = offLineShown(s) && view.canWrite;
        if (!canWrite && !held) {
            host.appendChild(el('p', 'research-overview__muted research-offline__elsewhere', L.waitBranchElsewhere));
            return;
        }
        const pick = growingBranchLine(s, w, b);
        const box = el('div', 'research-offline__wait-actions');
        // An answer on its way (A32): its button works ("Saving…", the state kept over a redraw), the others wait, dimmed.
        const answering = branchAnswering.get(w.id);
        const add = (label: string, cls: string, what: string, run: (btn: HTMLElement) => void): void => {
            const btn = el('button', `live-waiting-answer research-overview__waiting-action ${cls}`, label);
            btn.type = 'button';
            btn.dataset.do = what;
            btn.dataset.action = `branch-${what}`;
            if (held) holdForBridge(btn, L.waitBranchDown);
            else if (answering && answering !== what) btn.setAttribute('aria-disabled', 'true');
            else btn.onclick = () => run(btn);
            box.appendChild(btn);
        };
        // The bridge's own limit (30 s, then the row's box says it) ends the state: none of its own.
        const answer = (btn: HTMLElement, what: BranchWaitingDo, line?: string): void => {
            void runBusy(btn, () => this.answerGrowingBranch(w, what, line), { label: strings.busy.saving, timeoutMs: Infinity });
        };
        if (pick) {
            const { line, paused } = pick;
            add(paused ? L.branchAddPaused(line.name) : L.branchAdd(line.name), 'is-primary', 'line', (btn) => answer(btn, 'line', line.id));
        }
        if (b) add(L.dirCreate, '', 'create', () => this.createDirectionFromBranch(b, null, w));
        add(L.waitBranchLeave, '', 'keep', (btn) => answer(btn, 'keep'));
        add(L.branchNever, '', 'never', (btn) => answer(btn, 'never'));
        host.appendChild(box);
        if (held) host.appendChild(el('p', 'research-overview__muted research-offline__held', L.waitBranchDown));
        const problem = branchProblems.get(w.id);
        if (problem) host.appendChild(problemBox(problem));
        const taken = b && b.mode !== 'line' ? b.mode : off?.mode;
        if (taken && taken !== 'never') host.appendChild(el('p', 'research-offline__wait-hint', L.waitBranchHint(L.offMode[taken])));
    },

    /** Answer a growing branch through the bridge: the item leaves at once, a toast with Undo (the branch's choice before). */
    async answerGrowingBranch(w: LiveWaiting, what: BranchWaitingDo, line?: string): Promise<boolean> {
        // Followed, or viewed through its bridge without following (spec 057 §7; 1209: the buttons did nothing there).
        const s = researchSession();
        if (!s || s.ended || branchAnswering.has(w.id)) return false;
        const L = strings.live;
        const before = s.offLine?.branches.find(x => x.id === w.branch);
        branchAnswering.set(w.id, what);
        branchProblems.delete(w.id);
        this.renderResearchOverview();
        let r: Awaited<ReturnType<typeof answerBranchWaiting>>;
        let head: string;
        try {
            head = await this.waitingHeadBeforeWrite(s);
            r = await withBusyRetry(() => answerBranchWaiting(s.bridge.base, w.id, what, line));
        } finally {
            branchAnswering.delete(w.id);
        }
        if (researchSession() !== s || s.ended) return false;
        if (!r.ok) {
            // Answered elsewhere meanwhile: the item just goes.
            if (r.code === 'none') {
                answered.add(w.id);
                s.waiting = s.waiting.filter(x => x.id !== w.id);
                dropSuggestionOfWaiting(s, w.id);
                this.renderLivePanel();
                this.researchStatusAfterWrite(s);
                return false;
            }
            branchProblems.set(w.id, {
                text: directionRefusedText(r), tone: r.code === 'busy' ? 'warn' : 'danger',
                ...(r.code === 'busy' || r.code === 'network' || r.code === 'failed' ? { retry: () => void this.answerGrowingBranch(w, what, line) } : {}),
            });
            this.renderResearchOverview();
            return false;
        }
        if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        answered.add(w.id);
        s.waiting = s.waiting.filter(x => x.id !== w.id);
        // The same proposal among the suggested directions goes too (spec 183 §5, D1).
        dropSuggestionOfWaiting(s, w.id);
        if (s.offLine && before && what !== 'keep') {
            const next: OffLineBranch = what === 'line'
                ? { ...before, mode: 'line', line: line ?? before.nearest, own: true }
                : { ...before, mode: 'never', own: true, line: undefined };
            s.offLine = { ...s.offLine, branches: s.offLine.branches.map(x => x.id === before.id ? next : x) };
        }
        this.renderLivePanel();
        const message = what === 'line' ? L.dirToastAdded : what === 'never' ? L.dirToastBranchOff : L.dirToastSaved;
        // Undo puts the branch's choice back (the question itself comes again only when the branch grows further).
        const undo = before && what !== 'keep' ? { label: L.dirUndo, work: { label: strings.busy.reverting }, run: () => this.undoBranchMode(
            { ...before, mode: what === 'line' ? 'line' : 'never', line: what === 'line' ? line ?? before.nearest : undefined, own: true },
            branchBack(before)) } : undefined;
        this.showToast(message, 6000, { kind: 'direction', ...(undo ? { action: undo } : {}) });
        this.researchStatusAfterWrite(s);
        return true;
    },

    // ==================== RESEARCH FOR THIS TREE: WORK OUTSIDE THE DIRECTIONS ====================

    /** Where the settings' group reads work outside the directions (null: the research does not show it by branches). */
    offLineSettingsSource(rid: string): OffLineSettingsSource | null {
        const s = liveSession();
        const live = s && !s.ended && s.researchId.toLowerCase() === rid.toLowerCase() ? s : null;
        if (live) {
            return offLineShown(live)
                ? { off: live.offLine!, queue: live.queue, base: live.bridge.base, up: live.lostSince === null, live, researches: live.researches } : null;
        }
        const st = this.researchStatusOf(rid);
        if (!st?.caps?.offLineBranches || !st.offLine || st.researches.length < 2) return null;
        return { off: st.offLine, queue: st.queue, base: bridgeBase(rid), up: this.researchBridgeUp(rid), live: null, researches: st.researches };
    },

    /** The dialog opened (again): what was written in it before is forgotten. */
    startOffLineSettings(rid: string): void {
        forgetOffLineSettings(rid);
        this.renderOffLineSettings();
    },

    /**
     * §9.5 "Work outside the directions" in Research for this tree: the
     * tree's choice as four cards (now and then with the research's share,
     * at the end, as usual, never), what it applies to, the growing
     * branches' question (not with never), the branches with their own
     * choice and the tasks with a manual place, each with Reset to default.
     * Written at once; a refusal under its card (the choice goes back).
     * Drawn again only when something in it changed (focus kept).
     */
    renderOffLineSettings(): void {
        const host = document.querySelector<HTMLElement>(SETTINGS_HOST);
        if (!host) return;
        const rid = host.dataset.research ?? '';
        if (offSet.rid !== rid) forgetOffLineSettings(rid);
        const src = this.offLineSettingsSource(rid);
        if (!src) {
            if (host.firstChild) host.replaceChildren();
            offSet.html = '';
            return;
        }
        const { off } = src;
        const L = strings.live;
        // What the research says settles what was written here.
        if (offSet.mode !== undefined && off.mode === offSet.mode && offSet.busy === null) delete offSet.mode;
        if (offSet.suggest !== undefined && off.suggest === offSet.suggest && offSet.busy === null) delete offSet.suggest;
        for (const id of [...offSet.reset]) if (!ownChoice(off.branches.find(b => b.id === id))) offSet.reset.delete(id);
        if (offSet.tasks && off.ownTasks !== offSet.tasks.at) offSet.tasks = null;
        const mode = offSet.mode ?? off.mode;
        const suggest = offSet.suggest ?? off.suggest;
        const can = src.up && !!src.base;
        const p = offSet.problem;

        const group = el('fieldset', 'research-transcripts research-offline-settings');
        if (offSet.busy) group.setAttribute('aria-busy', 'true');
        group.appendChild(el('legend', undefined, L.setOutTitle));
        group.appendChild(el('p', 'research-offline-settings__intro', L.setOutIntro));
        const desc: Record<OffLineMode, string> = {
            occasional: L.setOutOcc(off.share), last: L.setOutLast, normal: L.setOutNorm, never: L.setOutNever,
        };
        for (const m of OFF_LINE_MODES) {
            const card = el('label', 'research-transcripts-card research-offline-settings__card sel-opt');
            card.dataset.selForm = 'tile';
            const input = el('input');
            input.type = 'radio';
            input.name = 'research-offline-mode';
            input.value = m;
            input.dataset.key = `mode:${m}`;
            if (m === mode) input.setAttribute('checked', '');
            if (!can) input.disabled = true;
            // While an item writes (6.1): it dashed with its words, every choice locked (visibly, focus kept).
            if (offSet.busy) input.setAttribute('aria-disabled', 'true');
            if (offSet.busy === `mode:${m}`) applyPend(card, offPendKey(`mode:${m}`));
            // Locked only visibly (aria-disabled keeps the focus), so a click or an arrow key would still check
            // another card natively while one writes, and the render after it (the same state) changes nothing.
            input.addEventListener('click', e => { if (offSet.busy) e.preventDefault(); });
            input.addEventListener('change', () => { if (input.checked) void this.setOffLineSettingsMode(m); });
            const text = el('span', 'research-transcripts-text');
            const title = el('span', 'research-transcripts-title', L.offModeCap[m]);
            if (m === 'occasional') title.append(' ', el('span', 'research-transcripts-default', strings.treeSettings.default));
            text.append(title, el('span', 'research-transcripts-desc', desc[m]));
            const words = offSet.busy === `mode:${m}` ? pendStatusEl(offPendKey(`mode:${m}`)) : null;
            if (words) text.appendChild(words);
            card.append(input, text);
            group.appendChild(card);
            if (p?.at === `mode:${m}`) group.appendChild(problemBox(p));
        }
        // What the tree's choice applies to: the branches that follow it (not those with their own choice,
        // not researched or added to a direction); how many have their own choice after it.
        const own = off.branches.filter(b => ownChoice(b) && !offSet.reset.has(b.id));
        let affects: string;
        if (off.branches.length > 0) {
            const follow = off.branches.filter(b => !own.includes(b) && b.mode !== 'line' && b.mode !== 'never');
            affects = L.setOutAffects(follow.reduce((n, b) => n + b.tasks, 0), follow.length);
            if (own.length > 0) affects += ` ${L.setOutOwn(own.length)}`;
        } else {
            affects = L.setOutAffects(off.queued || off.tasks, 0);
        }
        group.appendChild(el('p', 'research-offline-settings__affects', affects));

        // The growing branches' question: none with never.
        const never = mode === 'never';
        const row = el('label', 'settings-checkbox research-offline-settings__suggest');
        const box = el('input');
        box.type = 'checkbox';
        box.id = 'research-offline-suggest';
        box.dataset.key = 'suggest';
        if (suggest && !never) box.setAttribute('checked', '');
        if (!can || never) box.disabled = true;
        if (offSet.busy) box.setAttribute('aria-disabled', 'true');
        if (offSet.busy === 'suggest') applyPend(row, offPendKey('suggest'));
        box.addEventListener('click', e => { if (offSet.busy) e.preventDefault(); });
        box.addEventListener('change', () => void this.setOffLineSettingsSuggest(box.checked));
        const boxText = el('span', 'settings-text');
        boxText.append(el('span', 'settings-name', L.setSuggest), el('span', 'settings-desc', never ? L.setSuggestNever : L.setSuggestDesc));
        const suggestWords = offSet.busy === 'suggest' ? pendStatusEl(offPendKey('suggest')) : null;
        if (suggestWords) boxText.appendChild(suggestWords);
        row.append(box, boxText);
        group.appendChild(row);
        if (p?.at === 'suggest') group.appendChild(problemBox(p));

        // Branches with their own choice (one added to a direction: "– near the direction {n}", Remove from the direction),
        // tasks with a manual place.
        const ownIds = src.queue.filter(q => q.own && !offSet.tasks?.ids.has(q.id)).map(q => q.id);
        const ownTasks = offSet.tasks ? Math.max(0, offSet.tasks.at - offSet.tasks.ids.size) : off.ownTasks;
        if (own.length > 0 || ownTasks > 0) {
            const list = el('div', 'research-offline-settings__own');
            if (own.length > 0) list.appendChild(el('div', 'research-offline-settings__own-head', L.setOwnChoice));
            for (const b of own) {
                const line = el('div', 'research-offline-settings__row');
                line.dataset.branch = b.id;
                const added = b.mode === 'line';
                const how = added ? L.dirNear(src.researches.find(d => d.id === b.line)?.name ?? b.line ?? '')
                    : b.mode === 'never' ? L.offNotResearched : L.offMode[b.mode as OffLineMode];
                line.appendChild(el('span', 'research-offline-settings__row-text', L.setOwnRow(branchName(b.id, b.person), how)));
                if (can) {
                    const reset = el('button', 'link-button research-offline-settings__reset', added ? L.dirBranchRemove : L.branchReset);
                    reset.type = 'button';
                    reset.dataset.do = added ? 'remove-branch' : 'reset-branch';
                    reset.dataset.key = `branch:${b.id}`;
                    reset.addEventListener('click', () => void this.resetOffLineSettingsBranch(b.id));
                    if (offSet.busy) reset.setAttribute('aria-disabled', 'true');
                    if (offSet.busy === `branch:${b.id}`) applyPend(reset, offPendKey(`branch:${b.id}`));
                    line.appendChild(reset);
                    const words = offSet.busy === `branch:${b.id}` ? pendStatusEl(offPendKey(`branch:${b.id}`)) : null;
                    if (words) line.appendChild(words);
                }
                list.appendChild(line);
                if (p?.at === `branch:${b.id}`) list.appendChild(problemBox(p));
            }
            if (ownTasks > 0) {
                const line = el('div', 'research-offline-settings__row research-offline-settings__tasks');
                line.dataset.tasks = ownIds.join(' ');
                line.appendChild(el('span', 'research-offline-settings__row-text', L.setManualTasks(ownTasks)));
                if (can && ownIds.length > 0) {
                    const reset = el('button', 'link-button research-offline-settings__reset', L.branchReset);
                    reset.type = 'button';
                    reset.dataset.do = 'reset-tasks';
                    reset.dataset.key = 'tasks';
                    reset.addEventListener('click', () => void this.resetOffLineSettingsTasks());
                    if (offSet.busy) reset.setAttribute('aria-disabled', 'true');
                    if (offSet.busy === 'tasks') applyPend(reset, offPendKey('tasks'));
                    line.appendChild(reset);
                    const words = offSet.busy === 'tasks' ? pendStatusEl(offPendKey('tasks')) : null;
                    if (words) line.appendChild(words);
                }
                list.appendChild(line);
                if (p?.at === 'tasks') list.appendChild(problemBox(p));
            }
            group.appendChild(list);
        }
        // Down: the controls are off; the dialog's mark "Research off" says why (spec 172 §9).

        const html = group.outerHTML;
        if (html === offSet.html && host.firstChild) return;
        offSet.html = html;
        const a = document.activeElement as HTMLElement | null;
        const key = a && host.contains(a) ? a.dataset.key ?? (a.classList.contains('research-direction__retry') ? 'retry' : '') : null;
        host.replaceChildren(group);
        group.querySelectorAll<HTMLButtonElement>('.research-direction__retry').forEach(b => { b.dataset.key = 'retry'; });
        if (key !== null) {
            const target = (key ? group.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]:not(:disabled)`) : null)
                ?? group.querySelector<HTMLElement>('input[name="research-offline-mode"]:checked:not(:disabled)');
            target?.focus({ preventScroll: true });
        }
    },

    /** The tree's choice of how work outside the directions is taken (a card picked). */
    async setOffLineSettingsMode(m: OffLineMode): Promise<void> {
        const src = this.offLineSettingsSource(offSet.rid);
        if (!src || offSet.busy || m === (offSet.mode ?? src.off.mode)) { this.renderOffLineSettings(); return; }
        await this.writeOffLineSettingsTree(`mode:${m}`, { mode: m }, () => void this.setOffLineSettingsMode(m));
    },

    /** The growing branches' question on or off. */
    async setOffLineSettingsSuggest(on: boolean): Promise<void> {
        const src = this.offLineSettingsSource(offSet.rid);
        if (!src || offSet.busy || on === (offSet.suggest ?? src.off.suggest)) { this.renderOffLineSettings(); return; }
        await this.writeOffLineSettingsTree('suggest', { suggest: on }, () => void this.setOffLineSettingsSuggest(on));
    },

    /** `POST /offline` at once: shown chosen while on its way, back to what the research says when refused. */
    async writeOffLineSettingsTree(at: string, body: { mode?: OffLineMode; suggest?: boolean }, retry: () => void): Promise<void> {
        const rid = offSet.rid;
        const src = this.offLineSettingsSource(rid);
        if (!src?.base || !src.up) { this.renderOffLineSettings(); return; }
        const base = src.base;
        offSet.busy = at;
        startPend(offPendKey(at), { redraw: () => this.renderOffLineSettings() });
        offSet.problem = null;
        if (body.mode) offSet.mode = body.mode;
        if (body.suggest !== undefined) offSet.suggest = body.suggest;
        this.renderOffLineSettings();
        const head = await this.researchHeadBeforeWrite(rid, { ask: true, base });
        const r = await withBusyRetry(() => setOffLineTree(base, body));
        if (offSet.rid !== rid) { dropPend(offPendKey(at)); return; }
        await endPend(offPendKey(at));
        offSet.busy = null;
        if (!r.ok) {
            if (body.mode) delete offSet.mode;
            if (body.suggest !== undefined) delete offSet.suggest;
            offSet.problem = settingsProblem(at, r, retry);
            this.renderOffLineSettings();
            return;
        }
        if (r.head) this.researchTakeOwnWriteHead(rid, head, r.head, r.parent);
        const live = src.live && liveSession() === src.live && !src.live.ended ? src.live : null;
        if (live?.offLine) {
            const said = r.offLine;
            const mode = said?.mode ?? body.mode ?? live.offLine.mode;
            live.offLine = {
                ...live.offLine,
                mode,
                own: said?.own ?? (body.mode ? true : live.offLine.own),
                share: said?.share ?? live.offLine.share,
                suggest: said?.suggest ?? body.suggest ?? live.offLine.suggest,
                // Branches without their own choice follow the tree's.
                branches: live.offLine.branches.map(b => b.own || b.mode === 'line' ? b : { ...b, mode }),
            };
            this.redrawDirections();
            this.liveStatusSoon(live);
        }
        this.renderOffLineSettings();
    },

    /** A branch with its own choice back to the tree's default (`POST /offline/<B…>` `{mode: 'default'}`). */
    async resetOffLineSettingsBranch(id: string): Promise<void> {
        const rid = offSet.rid;
        const src = this.offLineSettingsSource(rid);
        if (!src?.base || !src.up || offSet.busy) { this.renderOffLineSettings(); return; }
        const base = src.base;
        const at = `branch:${id}`;
        offSet.busy = at;
        startPend(offPendKey(at), { redraw: () => this.renderOffLineSettings() });
        offSet.problem = null;
        this.renderOffLineSettings();
        const head = await this.researchHeadBeforeWrite(rid, { ask: true, base });
        const r = await withBusyRetry(() => setBranchMode(base, id, 'default'));
        if (offSet.rid !== rid) { dropPend(offPendKey(at)); return; }
        await endPend(offPendKey(at));
        offSet.busy = null;
        // Gone meanwhile (done, or in a direction): nothing to reset.
        const gone = !r.ok && r.code === 'none' && r.errorCode !== 'directions.none';
        if (!r.ok && !gone) {
            offSet.problem = settingsProblem(at, r, () => void this.resetOffLineSettingsBranch(id));
            this.renderOffLineSettings();
            return;
        }
        if (r.ok && r.head) this.researchTakeOwnWriteHead(rid, head, r.head, r.parent);
        offSet.reset.add(id);
        const live = src.live && liveSession() === src.live && !src.live.ended ? src.live : null;
        if (live?.offLine) {
            const off = live.offLine;
            live.offLine = {
                ...off,
                branches: off.branches.map(b => b.id !== id ? b
                    : r.ok && r.branch?.id === id ? r.branch : { ...b, mode: off.mode, own: false, line: undefined }),
            };
            this.redrawDirections();
            this.liveStatusSoon(live);
        }
        this.renderOffLineSettings();
    },

    /**
     * The tasks with a manual place back to the queue's order: the bridge
     * resets one task at a time (`POST /queue/<T…>` `{do: 'default'}`), each
     * in the queue as last said; one the agent works on now keeps its place
     * (said under the row), a refusal stops the rest (Try again goes on).
     */
    async resetOffLineSettingsTasks(): Promise<void> {
        const rid = offSet.rid;
        const src = this.offLineSettingsSource(rid);
        if (!src?.base || !src.up || offSet.busy) { this.renderOffLineSettings(); return; }
        const base = src.base;
        const ids = src.queue.filter(q => q.own && !offSet.tasks?.ids.has(q.id)).map(q => q.id);
        if (ids.length === 0) return;
        offSet.busy = 'tasks';
        startPend(offPendKey('tasks'), { redraw: () => this.renderOffLineSettings() });
        offSet.problem = null;
        offSet.tasks ??= { ids: new Set(), at: src.off.ownTasks };
        const done = offSet.tasks;
        this.renderOffLineSettings();
        let head = await this.researchHeadBeforeWrite(rid, { ask: true, base });
        let doing = false;
        for (const id of ids) {
            const r = await withBusyRetry(() => setTaskOrder(base, id, 'default'));
            if (offSet.rid !== rid) { dropPend(offPendKey('tasks')); return; }
            if (!r.ok && r.errorCode === 'queue.doing') { doing = true; continue; }
            if (!r.ok && r.code !== 'none') {
                offSet.problem = settingsProblem('tasks', r, () => void this.resetOffLineSettingsTasks());
                break;
            }
            done.ids.add(id);
            if (r.ok && r.head) {
                this.researchTakeOwnWriteHead(rid, head, r.head, r.parent);
                head = r.head;
            }
        }
        await endPend(offPendKey('tasks'));
        offSet.busy = null;
        if (doing && !offSet.problem) offSet.problem = { at: 'tasks', text: strings.live.taskDoing, tone: 'warn' };
        const live = src.live && liveSession() === src.live && !src.live.ended ? src.live : null;
        if (live?.offLine && done.ids.size > 0) {
            live.queue = live.queue.map(q => {
                if (!done.ids.has(q.id) || !q.own) return q;
                const { own: _own, ...rest } = q;
                return rest.why?.kind === 'own' ? (({ why: _why, ...plain }) => plain)(rest) : rest;
            });
            live.offLine = { ...live.offLine, ownTasks: Math.max(0, live.offLine.ownTasks - done.ids.size) };
            offSet.tasks = null;
            this.renderLivePanel();
            this.liveStatusSoon(live);
        }
        this.renderOffLineSettings();
    },
});
