/**
 * Several tasks of the overview's Queue picked at once (spec 180 K1.1–K1.6): "Select" in the filter's row, a box
 * before each task, Shift for a range in the order shown, "Select all the filter shows", and under the list the
 * bar of their actions (Do next, To the end, Reset to default, Back to the queue, Park, Drop…), each with how many
 * of the picked it changes. A run writes them (at once with `queue.bulk`, else one after another), says its
 * progress in the bar, ends with one toast and one Undo for all.
 *
 * The selection is kept here, outside the drawing, for the bridge it was made with: it lasts through the
 * overview's refreshes (a task gone from the queue drops out of it), and ends with Done, when the overview closes
 * or the following ends. The overview's own window keeps its own; its writes go through the main window.
 */

import { isPhoneBar } from '../breakpoints.js';
import { inShowcase, researchNow, showcaseActionMark, type LiveQueueItem } from '../research-link.js';
import type { DirectionWriteRefused } from '../research-directions-write.js';
import { moveQueueItemFirst } from '../research-queue-pages.js';
import {
    QUEUE_BULK_FEATURE, runQueueBulkWrites, sameQueueTask, setTaskBulk, undoQueueBulkWrites, writeQueueTaskOne,
    type QueueBulkBefore, type QueueBulkDo, type QueueBulkOutcome, type QueueBulkRequest, type QueueBulkWritten,
} from '../research-queue-bulk.js';
import { bulkBoxState } from '../section-search-filter.js';
import { getCurrentLanguage, strings } from '../strings.js';
import { busySpinHtml } from './busy.js';
import { uiModule } from './module.js';
import { directionRefusedText } from './research-directions-ui.js';
import { TASK_HANDED_CODE, taskHandedText } from '../task-handed.js';
import { HANDOVER_TASKS_MAX } from '../task-handover.js';
import { handedOf, handoverManyOffered, handoverPick } from '../task-handover-view.js';
import { inDeviceMode } from './device-mode-ui.js';
import { phoneViewport } from './phone-research-ui.js';
import { queueNextOffered, taskOrderOffered, taskStateOffered } from './research-offline-ui.js';
import { el, researchSession, type LiveSession } from './research-ui.js';
import { markShowcaseOff } from './sample-why.js';
import type { ToastHandle, ToastWorkEnd } from './toast.js';

/** What a session needs to be asked about its selection. */
export interface QueuePickSession {
    bridge: { base: string };
    ended?: boolean;
}

/** A run of the bar on its way: its action, its tasks, how far it is, the task being written. */
interface PickRun {
    do: QueueBulkDo;
    tasks: string[];
    i: number;
    n: number;
    current: string | null;
    stop: boolean;
    bulk: boolean;
}

/** A task a run did not change: its text and why. */
export interface QueuePickMissed { id: string; text: string; why: string }

interface PickState {
    base: string;
    ids: Set<string>;
    anchor: string | null;
    /** The tasks picked as last drawn (their place and state for the bar's counts). */
    items: Map<string, LiveQueueItem>;
    busy: PickRun | null;
    /** A quiet sentence of the last run (part refused, the bridge silent, the first 300 picked). */
    sum: string;
    /** Why a task of the last run was not changed (said under its text). */
    problems: Map<string, string>;
    /** The same tasks by their text: one that left the queue meanwhile (handed over) has no row to say it at, the bar does. */
    missed: QueuePickMissed[];
    /** How many the last run changed and refused, when some of each (`sum` says it). */
    part: { done: number; refused: number } | null;
    /** The bridge stopped answering: the action again with the tasks left. */
    retry: { do: QueueBulkDo; tasks: string[] } | null;
    /** The queue's counts when the selection was last pruned. */
    countsKey: string | null;
    /** "Select all N" reads the pages first. */
    allPending: boolean;
}

let pick: PickState | null = null;
/** The tasks shown, in their order, as last drawn (a Shift range and "Select all" go by it). */
let shownOrder: string[] = [];
/** The tasks a run just moved: lit for a moment as one moved by "Do next" is. */
let flash: { ids: Set<string>; until: number } | null = null;
const FLASH_MS = 1600;
/** The last run's Undo: valid until another change of the queue from the app (D6). */
let undoValid: { token: number; toast: ToastHandle | null } | null = null;
let undoTokens = 0;
/** A phone: a press this long on a task starts the selection with it (spec 180 §7). */
export const QUEUE_PICK_PRESS_MS = 500;
/** A finger moving further than this is a scroll, not a long press. */
const PRESS_MOVE_PX = 8;
/** The release (and the click) of the long press that started the selection does not switch its task again. */
let pressClickUntil = 0;
/** How long a long press may still be held before its release is taken for a tap (the release not seen). */
const PRESS_HOLD_MS = 2000;
/** The click of a long press's release comes within this. */
const PRESS_CLICK_MS = 400;
/** A phone's "More ▾" sheet while open: how it closes. */
let sheetCleanup: (() => void) | null = null;

/** A phone's "More ▾" sheet closed (Escape, its backdrop, an action, the selection's end). */
export function closeQueueBulkSheet(): void {
    const c = sheetCleanup;
    sheetCleanup = null;
    c?.();
}

function held(s: QueuePickSession | null | undefined): PickState | null {
    if (!pick || !s || s.ended || pick.base !== s.bridge.base) return null;
    return pick;
}

/** The Queue is in its selection (its boxes and bar drawn). */
export function queuePickOn(s: QueuePickSession | null | undefined): boolean {
    return !!held(s);
}

/** The tasks picked (none outside the selection). */
export function queuePicked(s: QueuePickSession | null | undefined): ReadonlySet<string> {
    return held(s)?.ids ?? new Set();
}

/** "Select": the selection on, nothing picked yet. */
export function startQueuePick(s: QueuePickSession): void {
    pick = {
        base: s.bridge.base, ids: new Set(), anchor: null, items: new Map(), busy: null, sum: '', problems: new Map(), missed: [], part: null,
        retry: null, countsKey: null, allPending: false,
    };
}

/** "Done", the overview closed, the following ended: the selection off (a run on its way goes on). */
export function endQueuePick(): void {
    pick = null;
    shownOrder = [];
    closeQueueBulkSheet();
}

/** The tasks drawn now, in their order: kept for a range and "Select all", the picked ones' place and state. */
export function noteQueuePickShown(s: QueuePickSession | null | undefined, items: readonly LiveQueueItem[]): void {
    const p = held(s);
    if (!p) return;
    shownOrder = items.map(q => q.id);
    for (const q of items) if (p.ids.has(q.id)) p.items.set(q.id, q);
}

/** The tasks shown as last drawn. */
export function queuePickShown(): readonly string[] {
    return shownOrder;
}

/**
 * A task's box clicked: picked or not; with Shift every task from the last clicked one to it in the order shown
 * takes its new state (`blocked`: a task at work, never picked).
 */
export function toggleQueuePick(s: QueuePickSession | null | undefined, id: string, shift: boolean,
    shown: readonly string[] = shownOrder, blocked: (id: string) => boolean = () => false): void {
    const p = held(s);
    if (!p || p.busy || blocked(id)) return;
    const on = !p.ids.has(id);
    const a = shift && p.anchor ? shown.indexOf(p.anchor) : -1;
    const b = shown.indexOf(id);
    if (a >= 0 && b >= 0) {
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
            const t = shown[i];
            if (blocked(t)) continue;
            if (on) p.ids.add(t);
            else p.ids.delete(t);
        }
    } else if (on) p.ids.add(id);
    else p.ids.delete(id);
    p.anchor = id;
    p.sum = '';
    p.missed = [];
    p.part = null;
    p.retry = null;
}

/** "Select all the filter shows": every task shown picked, or — all of them are — none of them. */
export function toggleQueuePickAll(s: QueuePickSession | null | undefined, ids: readonly string[]): void {
    const p = held(s);
    if (!p || p.busy) return;
    if (bulkBoxState(ids, p.ids) === 'all') for (const id of ids) p.ids.delete(id);
    else for (const id of ids) p.ids.add(id);
    p.sum = '';
    p.missed = [];
    p.part = null;
    p.retry = null;
}

/** "Clear selection": nothing picked, the selection stays on. */
export function clearQueuePick(s: QueuePickSession | null | undefined): void {
    const p = held(s);
    if (!p || p.busy) return;
    p.ids.clear();
    p.anchor = null;
    p.sum = '';
    p.missed = [];
    p.part = null;
    p.retry = null;
    p.problems.clear();
}

/** The picked tasks the list does not show now (another filter). */
export function queuePickOutside(s: QueuePickSession | null | undefined, shown: readonly string[] = shownOrder): string[] {
    const p = held(s);
    if (!p) return [];
    const set = new Set(shown);
    return [...p.ids].filter(id => !set.has(id));
}

/** "Deselect outside the filter". */
export function clearQueuePickOutside(s: QueuePickSession | null | undefined, shown: readonly string[] = shownOrder): void {
    const p = held(s);
    if (!p || p.busy) return;
    for (const id of queuePickOutside(s, shown)) p.ids.delete(id);
}

/** The picked tasks in the order of the list shown, those outside it after them (in the order picked). */
export function queuePickOrdered(s: QueuePickSession | null | undefined, shown: readonly string[] = shownOrder): string[] {
    const p = held(s);
    if (!p) return [];
    const inList = shown.filter(id => p.ids.has(id));
    return [...inList, ...[...p.ids].filter(id => !inList.includes(id))];
}

/**
 * Tasks the app knows left the queue (done, dropped elsewhere): out of the selection, only once the queue's counts
 * changed and the task is neither in the status nor in a page read (`known`). Nothing during a run.
 */
export function pruneQueuePick(s: QueuePickSession | null | undefined, known: (id: string) => boolean, countsKey: string): void {
    const p = held(s);
    if (!p || p.busy) return;
    if (p.countsKey === null) {
        p.countsKey = countsKey;
        return;
    }
    if (p.countsKey === countsKey) return;
    p.countsKey = countsKey;
    for (const id of [...p.ids]) {
        if (known(id)) continue;
        p.ids.delete(id);
        p.items.delete(id);
        p.problems.delete(id);
    }
}

/** Why a task of the last run was not changed ('' none). */
export function queuePickProblem(s: QueuePickSession | null | undefined, id: string): string {
    return held(s)?.problems.get(id) ?? '';
}

/** The tasks of the last run not changed that the list does not show now (gone from the queue, another filter): said in the bar. */
export function queuePickMissed(s: QueuePickSession | null | undefined, shown: readonly string[] = shownOrder): QueuePickMissed[] {
    return (held(s)?.missed ?? []).filter(m => !shown.includes(m.id));
}

/** A run of the bar writes now. */
export function queuePickRunning(s: QueuePickSession | null | undefined): boolean {
    return !!held(s)?.busy;
}

/** The task a run writes now (its box a spinner). */
export function queuePickWriting(s: QueuePickSession | null | undefined, id: string): boolean {
    const b = held(s)?.busy;
    return !!b && b.current !== null && sameQueueTask(b.current, id);
}

/** A task a run just moved (lit for a moment). */
export function queuePickFlashing(id: string): boolean {
    return !!flash && Date.now() < flash.until && flash.ids.has(id);
}

/** "Select all N" asked: the pages are read first (to the cap), then all of them picked. */
export function queuePickAllPending(s: QueuePickSession | null | undefined): boolean {
    return !!held(s)?.allPending;
}

/** "Select all N" read what it could: all shown picked, past the cap said. */
export function finishQueuePickAll(s: QueuePickSession | null | undefined, shown: readonly string[], total: number, cap: number): void {
    const p = held(s);
    if (!p) return;
    p.allPending = false;
    p.missed = [];
    p.part = null;
    for (const id of shown) p.ids.add(id);
    p.sum = total > shown.length ? (shown.length >= cap ? strings.live.queuePickCap(shown.length, total) : strings.live.queuePickLoaded(shown.length, total)) : '';
}

/** The last run's Undo no longer valid (another change of the queue from the app): its toast goes. */
export function forgetQueueBulkUndo(): void {
    undoValid?.toast?.close();
    undoValid = null;
}

/** Test hook: no selection, no Undo. */
export function resetQueuePick(): void {
    pick = null;
    shownOrder = [];
    flash = null;
    undoValid = null;
    pressClickUntil = 0;
    closeQueueBulkSheet();
}

// ==================== WHAT THE BAR OFFERS ====================

/** What the research lets the bar do: Do next (`queue.next`/`queue.own`), the own place (`queue.own`), the state. */
export interface QueueBulkOffer {
    next: boolean;
    order: boolean;
    state: boolean;
}

/** An action of the bar: the tasks it changes (in the list's order) and how many. */
export interface QueueBulkAct {
    do: QueueBulkDo;
    tasks: string[];
    k: number;
}

export interface QueueBulkPlan {
    n: number;
    acts: QueueBulkAct[];
    /** Why some picked ones are left out: already up next, in the default order, parked, at work. */
    why: { next: number; default: number; parked: number; doing: number };
    /** An action leaves out some of the picked (its reasons said). */
    partial: boolean;
}

/**
 * The bar's actions for the picked tasks (`items` in the list's order), in their fixed order, each with the tasks it
 * changes: Do next not one up next already, an own place's reset only one with its own place, the place and Park
 * not a parked one, Back to the queue only a parked one (offered only with one picked); none a task at work.
 */
export function queueBulkPlan(items: readonly LiveQueueItem[], offer: QueueBulkOffer, atWork: (q: LiveQueueItem) => boolean): QueueBulkPlan {
    const free = items.filter(q => !atWork(q));
    const open = free.filter(q => q.state === 'next');
    const parked = free.filter(q => q.state === 'parked');
    const acts: QueueBulkAct[] = [];
    const add = (what: QueueBulkDo, qs: readonly LiveQueueItem[]): void => {
        acts.push({ do: what, tasks: qs.map(q => q.id), k: qs.length });
    };
    if (offer.next) add('next', open.filter(q => q.own !== 'next'));
    if (offer.order) {
        add('last', open);
        add('default', open.filter(q => !!q.own));
    }
    if (offer.state) {
        if (parked.length > 0) add('wake', parked);
        add('park', open);
        add('drop', free);
    }
    const why = {
        next: offer.next ? open.filter(q => q.own === 'next').length : 0,
        default: offer.order ? open.filter(q => !q.own).length : 0,
        parked: parked.length,
        doing: items.length - free.length,
    };
    return { n: items.length, acts, why, partial: acts.some(a => a.k !== items.length) };
}

/** A task the agent works on now, or another session holds: never picked, never changed. */
export function queueTaskAtWork(s: Pick<LiveSession, 'working'>, q: LiveQueueItem): boolean {
    return !!q.heldBy || s.working.some(w => !w.paused && !!w.task && w.task === q.text);
}

/** "Of 10 selected: 1 already up next, 9 in the default order." ('' when every action takes all of them). */
export function queueBulkWhy(plan: QueueBulkPlan): string {
    if (!plan.partial || plan.n === 0) return '';
    const L = strings.live;
    const parts = [
        plan.why.next ? L.bulkWhyNext(plan.why.next) : '',
        plan.why.default ? L.bulkWhyDefault(plan.why.default) : '',
        plan.why.parked ? L.bulkWhyParked(plan.why.parked) : '',
        plan.why.doing ? L.bulkWhyDoing(plan.why.doing) : '',
    ].filter(Boolean);
    return parts.length ? `${L.bulkWhyLead(plan.n)} ${parts.join(', ')}.` : '';
}

/** The words of an action's button (its count after it, quiet). */
function actLabel(what: QueueBulkDo): string {
    const L = strings.live;
    const r = strings.research;
    switch (what) {
        case 'next': return L.queueNext;
        case 'last': return L.taskDoLast;
        case 'default': return L.taskOrderReset;
        case 'wake': return strings.history.taskWake;
        case 'park': return r.park;
        case 'drop': return `${r.drop}…`;
    }
}

/** The phone sheet's quiet line under an action: why it changes none, else what it does (To the end). */
function actHint(a: QueueBulkAct): string {
    const L = strings.live;
    if (a.k === 0) return a.do === 'default' ? L.bulkResetNone : L.bulkNone;
    return a.do === 'last' ? L.taskDoLastHint : '';
}

/** "Hand over… (N)" of the picked tasks (spec 201 U9): those that go, the reason nothing can now, why some stay; null: not offered. */
export function queuePickGive(s: LiveSession, items: readonly LiveQueueItem[]): { ok: string[]; label: string; held: string; why: string } | null {
    const device = inDeviceMode();
    if (!handoverManyOffered(s, device)) return null;
    const t = strings.live.handover;
    const pick = handoverPick(s, items, device || phoneViewport());
    const held = pick.held === 'phone' ? t.whyPhone : pick.held === 'offline' ? t.whyOffline : !pick.ok.length ? t.giveManyNone : pick.ok.length > HANDOVER_TASKS_MAX ? t.giveManyMax(HANDOVER_TASKS_MAX) : '';
    const why = [pick.working.length ? t.bulkWorking(pick.working.length) : '', pick.handed.length ? t.bulkHanded(pick.handed.length) : ''].filter(Boolean).join(' · ');
    return { ok: pick.ok, label: t.giveMany(pick.ok.length), held, why };
}

/** The picked tasks the file was asked for: once they are handed over they are picked no more. */
const given = new Set<string>();
function dropGiven(s: LiveSession, p: { ids: Set<string>; items: Map<string, LiveQueueItem> }): void {
    for (const id of given) {
        if (!handedOf(s.handover, id)) continue;
        given.delete(id);
        p.ids.delete(id);
        p.items.delete(id);
    }
}

/** The bar's main action on a phone: Do next, else the first that changes some of the picked. */
export function queueBulkPrimary(acts: readonly QueueBulkAct[]): QueueBulkAct | null {
    return acts.find(a => a.do === 'next') ?? acts.find(a => a.k > 0) ?? acts[0] ?? null;
}

/** Why a task of a run was not changed, at its row. */
export function skippedText(code: string, what: QueueBulkDo): string {
    const L = strings.live;
    if (code === 'queue.doing') return what === 'park' || what === 'drop' || what === 'wake' ? L.taskStateDoing : L.taskDoing;
    if (code === 'queue.permission') return L.taskStatePermission;
    if (code === TASK_HANDED_CODE) return taskHandedText(undefined, getCurrentLanguage());
    return L.taskStateWas;
}

/** The end's toast: what was done, what was left out, what failed. */
export function queueBulkDoneText(what: QueueBulkDo, out: Pick<QueueBulkOutcome, 'done' | 'skipped' | 'failed'>, leftOut: number): string {
    const L = strings.live;
    const doing = out.skipped.filter(x => x.code === 'queue.doing').length;
    const failed = out.skipped.length - doing + out.failed.length;
    return [
        L.bulkDone[what](out.done.length),
        leftOut > 0 ? L.bulkSkipped(leftOut) : '',
        doing > 0 ? L.bulkSkippedDoing(doing) : '',
        failed > 0 ? L.bulkFailed(failed) : '',
    ].filter(Boolean).join(' · ');
}

/** The overview's element by its focus key (after a redraw). */
function refocus(key: string): void {
    document.querySelector<HTMLElement>(`#research-overview [data-focus-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

/** The box of a task (or its row, the box a spinner or switched off) after a redraw. */
function refocusTask(id: string): void {
    const sel = `#research-overview li.live-queue-row[data-task="${CSS.escape(id)}"]`;
    const box = document.querySelector<HTMLInputElement>(`${sel} input.dbk-box`);
    if (box && !box.disabled) box.focus({ preventScroll: true });
    else document.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true });
}

/** How near the window's bottom the bar must reach for the toast to stand over it (the toast's usual place and height). */
const TOAST_ZONE_PX = 200;
let liftWatched = false;

/** The toast of the Queue stands above the selection's bar while that is at the window's bottom, never over its words. */
function liftQueueToast(): void {
    const box = document.querySelector<HTMLElement>('#research-overview .queue-bulk-bar')?.getBoundingClientRect();
    const low = !!box && box.height > 0 && box.bottom > window.innerHeight - TOAST_ZONE_PX;
    if (low) document.body.style.setProperty('--queue-bar-top', `${Math.round(window.innerHeight - box.top + 8)}px`);
    document.body.classList.toggle('queue-bar-low', low);
    if (!low || liftWatched) return;
    liftWatched = true;
    window.addEventListener('resize', liftQueueToast);
    // The bar goes with the overview's scroll once the list's end is reached.
    document.addEventListener('scroll', liftQueueToast, { capture: true, passive: true });
}

export const queuePickMethods = uiModule({
    /** The research lets several tasks be changed through the bridge here (any of the bar's actions). */
    queuePickOffer(s: LiveSession | null): QueueBulkOffer | null {
        if (!s || s.ended || s.lostSince !== null) return null;
        const offer = { next: queueNextOffered(s) || taskOrderOffered(s), order: taskOrderOffered(s), state: taskStateOffered(s) };
        return offer.next || offer.order || offer.state ? offer : null;
    },

    /** "Select" / "Done" in the Queue's filter row (the showcase: greyed, a click says why). Null: not offered. */
    queuePickButton(s: LiveSession): HTMLElement | null {
        const showcase = inShowcase();
        if (!showcase && !this.queuePickOffer(s)) return null;
        const h = strings.history;
        const on = queuePickOn(s);
        const btn = el('button', 'queue-pick-btn', on ? h.pickDone : h.pick);
        btn.type = 'button';
        btn.dataset.focusKey = 'queue-pick';
        btn.setAttribute('aria-pressed', String(on));
        if (showcase) return markShowcaseOff(btn, showcaseActionMark('queue-order'), h.pick);
        if (queuePickRunning(s)) {
            btn.setAttribute('aria-disabled', 'true');
            return btn;
        }
        btn.onclick = () => {
            if (queuePickOn(s)) endQueuePick();
            else startQueuePick(s);
            this.renderResearchOverview();
            refocus('queue-pick');
        };
        return btn;
    },

    /**
     * A task's row in the selection: its box before its number (a spinner while it is written; switched off for a
     * task at work), lit when picked; a click elsewhere on the row (not its links) or Space switches it, Shift a
     * range; ↑/↓ go between the rows.
     */
    queuePickRow(s: LiveSession, li: HTMLElement, q: LiveQueueItem): void {
        const p = held(s);
        if (!p) return;
        const picked = p.ids.has(q.id);
        const atWork = queueTaskAtWork(s, q);
        li.classList.add('is-picking');
        if (picked) li.classList.add('is-picked');
        li.tabIndex = -1;
        const blocked = (id: string): boolean => {
            const it = p.items.get(id) ?? (id === q.id ? q : null);
            return !!it && queueTaskAtWork(s, it);
        };
        const flip = (shift: boolean): void => {
            if (p.busy || atWork) return;
            // The release of the long press that started the selection with this task (a phone).
            if (Date.now() <= pressClickUntil) { pressClickUntil = 0; return; }
            toggleQueuePick(s, q.id, shift, shownOrder, blocked);
            p.items.set(q.id, q);
            this.renderResearchOverview();
            refocusTask(q.id);
        };
        if (queuePickWriting(s, q.id)) {
            li.setAttribute('aria-busy', 'true');
            const spin = el('span', 'queue-pick-spin');
            spin.innerHTML = busySpinHtml(14);
            li.prepend(spin);
        } else {
            const box = el('input', 'dbk-box queue-pick-box');
            box.type = 'checkbox';
            box.checked = picked;
            box.setAttribute('aria-label', q.text);
            if (atWork || p.busy) box.disabled = true;
            if (atWork) box.title = strings.live.taskDoing;
            box.onclick = (e) => {
                e.stopPropagation();
                e.preventDefault();
                flip(e.shiftKey);
            };
            li.prepend(box);
        }
        li.addEventListener('click', (e) => {
            const t = e.target as HTMLElement | null;
            if (t && t !== li && t.closest('a, button, input, label, select, textarea, [role="button"], .live-queue-problem')) return;
            flip(e.shiftKey);
        });
        li.addEventListener('keydown', (e) => {
            if (e.target !== li && !(e.target as HTMLElement).classList.contains('queue-pick-box')) return;
            if (e.key === ' ' && e.target === li) {
                e.preventDefault();
                flip(e.shiftKey);
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                const rows = [...(li.parentElement?.querySelectorAll<HTMLElement>(':scope > li.is-picking') ?? [])];
                const at = rows.indexOf(li);
                const to = rows[at + (e.key === 'ArrowDown' ? 1 : -1)];
                if (!to) return;
                e.preventDefault();
                const box = to.querySelector<HTMLInputElement>('input.dbk-box');
                (box && !box.disabled ? box : to).focus({ preventScroll: true });
            }
        });
    },

    /**
     * A phone (and a phone sideways), out of the selection: a long press on a task (500 ms, a finger moving > 8 px
     * a scroll) starts the selection with it picked; then a tap adds. Not in the showcase, not a task at work.
     */
    queuePickPress(s: LiveSession, li: HTMLElement, q: LiveQueueItem): void {
        if (!isPhoneBar() || inShowcase() || queuePickOn(s) || !this.queuePickOffer(s) || queueTaskAtWork(s, q)) return;
        li.classList.add('queue-press');
        let timer = 0;
        let start: { x: number; y: number } | null = null;
        let fired = false;
        const cancel = (): void => {
            if (timer) clearTimeout(timer);
            timer = 0;
            start = null;
        };
        const fire = (): void => {
            cancel();
            if (queuePickOn(s) || !this.queuePickOffer(s)) return;
            fired = true;
            // Until the finger is lifted (wherever the release goes once the row is drawn anew), and a moment after.
            pressClickUntil = Date.now() + PRESS_HOLD_MS;
            const lifted = (): void => {
                document.removeEventListener('pointerup', lifted, true);
                document.removeEventListener('pointercancel', lifted, true);
                pressClickUntil = Date.now() + PRESS_CLICK_MS;
            };
            document.addEventListener('pointerup', lifted, true);
            document.addEventListener('pointercancel', lifted, true);
            startQueuePick(s);
            const p = held(s);
            if (!p) return;
            p.ids.add(q.id);
            p.anchor = q.id;
            p.items.set(q.id, q);
            this.renderResearchOverview();
            refocusTask(q.id);
        };
        li.addEventListener('pointerdown', (e) => {
            fired = false;
            cancel();
            if (e.pointerType === 'mouse' || e.button !== 0) return;
            const t = e.target as HTMLElement | null;
            if (t && t !== li && t.closest('a, button, input, label, select, textarea, [role="button"], .live-queue-problem')) return;
            start = { x: e.clientX, y: e.clientY };
            timer = window.setTimeout(fire, QUEUE_PICK_PRESS_MS);
        });
        li.addEventListener('pointermove', (e) => {
            if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > PRESS_MOVE_PX) cancel();
        });
        const end = (): void => {
            cancel();
            if (fired) pressClickUntil = Date.now() + PRESS_CLICK_MS;
            fired = false;
        };
        li.addEventListener('pointerup', end);
        li.addEventListener('pointercancel', end);
        // A touch browser's own long press: no menu of the text, the selection at once.
        li.addEventListener('contextmenu', (e) => {
            if (!timer && !fired) return;
            e.preventDefault();
            if (timer) fire();
        });
    },

    /**
     * Above the list in the selection: "Select all the filter shows (n)" (its box empty, – or ✓) and, when the
     * filter shows more than is loaded, "Select all N" (the pages read to 300 first, D1).
     */
    queuePickHead(s: LiveSession, shown: readonly LiveQueueItem[], filtered: boolean, more: { total: number; load: () => void } | null): HTMLElement | null {
        const p = held(s);
        if (!p) return null;
        const h = strings.history;
        const ids = shown.filter(q => !queueTaskAtWork(s, q)).map(q => q.id);
        const head = el('div', 'hp2-head dbk-head queue-pick-head');
        const all = el('label', 'hp2-all');
        const box = el('input', 'hp2-all-box');
        box.type = 'checkbox';
        const state = bulkBoxState(ids, p.ids);
        box.checked = state === 'all' && ids.length > 0;
        box.indeterminate = state === 'some';
        box.setAttribute('aria-checked', state === 'some' ? 'mixed' : String(box.checked));
        box.dataset.focusKey = 'queue-pick-all';
        box.disabled = !!p.busy || ids.length === 0;
        box.onchange = () => {
            toggleQueuePickAll(s, ids);
            for (const q of shown) p.items.set(q.id, q);
            this.renderResearchOverview();
            refocus('queue-pick-all');
        };
        all.append(box, el('span', 'hp2-all-text', filtered ? h.pickAllShown(ids.length) : h.pickAll(ids.length)));
        head.appendChild(all);
        if (more && more.total > shown.length) {
            const link = el('button', 'link-button queue-pick-every', strings.live.queuePickAll(more.total));
            link.type = 'button';
            link.dataset.focusKey = 'queue-pick-every';
            if (p.allPending) {
                link.insertAdjacentHTML('afterbegin', busySpinHtml(14));
                link.setAttribute('aria-disabled', 'true');
                link.setAttribute('aria-busy', 'true');
            } else if (p.busy) link.setAttribute('aria-disabled', 'true');
            else {
                link.onclick = () => {
                    p.allPending = true;
                    more.load();
                    refocus('queue-pick-every');
                };
            }
            head.appendChild(link);
        }
        return head;
    },

    /**
     * The bar of the selection under the list (sticky at the bottom of the overview's body): how many picked (and
     * outside the filter), Clear selection, the actions with their counts, why some are left out; while a run
     * writes, its progress with Stop; after a silent bridge, Try again with the tasks left.
     */
    queuePickBar(s: LiveSession): HTMLElement | null {
        requestAnimationFrame(liftQueueToast);
        const p = held(s);
        if (!p) return null;
        if (!p.busy) dropGiven(s, p);
        const offer = this.queuePickOffer(s);
        const run = p.busy;
        if (p.ids.size === 0 && !run && !p.sum) return null;
        const L = strings.live;
        const h = strings.history;
        // A phone (and a phone sideways): the bar as a sheet at the bottom, its main action and "More ▾" (spec 180 §7).
        const phone = isPhoneBar();
        const bar = el('div', `dbk-bar queue-bulk-bar${phone ? ' dbk-bar--sheet' : ''}`);
        bar.setAttribute('role', 'region');
        bar.setAttribute('aria-label', L.bulkRegion);
        const top = bar.appendChild(el('div', 'dbk-top'));
        const count = top.appendChild(el('p', 'dbk-count'));
        count.setAttribute('aria-live', 'polite');
        count.appendChild(el('strong', undefined, h.picked(p.ids.size)));
        const outside = queuePickOutside(s);
        if (outside.length > 0 && !run) {
            count.appendChild(el('span', 'dbk-max', L.queuePickOutside(outside.length)));
            const off = el('button', 'link-button queue-pick-outside', h.pickOutsideClear);
            off.type = 'button';
            off.dataset.focusKey = 'queue-pick-outside';
            off.onclick = () => {
                clearQueuePickOutside(s);
                this.renderResearchOverview();
                refocus('queue-pick');
            };
            count.appendChild(off);
        }
        const clear = el('button', 'link-button dbk-clear', h.pickClear);
        clear.type = 'button';
        clear.dataset.focusKey = 'queue-pick-clear';
        if (run) clear.setAttribute('aria-disabled', 'true');
        else {
            clear.onclick = () => {
                clearQueuePick(s);
                this.renderResearchOverview();
                refocus('queue-pick-all');
            };
        }
        top.appendChild(clear);
        if (run) {
            const busy = bar.appendChild(el('p', 'dbk-busy queue-bulk-busy'));
            busy.setAttribute('aria-live', 'polite');
            busy.innerHTML = busySpinHtml(14);
            busy.append(' ', L.bulkSaving(Math.min(run.i + 1, run.n), run.n));
            if (!run.bulk) {
                const stop = el('button', 'link-button queue-bulk-stop', L.bulkStop);
                stop.type = 'button';
                stop.dataset.focusKey = 'queue-bulk-stop';
                if (run.stop) stop.setAttribute('aria-disabled', 'true');
                else stop.onclick = () => { run.stop = true; this.renderResearchOverview(); };
                busy.append(' ', stop);
            }
            return bar;
        }
        const acts = bar.appendChild(el('div', 'queue-bulk-acts'));
        if (p.retry && p.retry.tasks.length > 0) {
            const again = p.retry;
            const btn = el('button', 'queue-bulk-act queue-bulk-act--primary', `${L.dirRetry} `);
            btn.type = 'button';
            btn.dataset.do = 'retry';
            btn.appendChild(el('span', 'queue-bulk-act__n', `(${again.tasks.length})`));
            btn.onclick = () => void this.runQueuePick(s.bridge.base, again.do, again.tasks);
            acts.appendChild(btn);
        } else if (offer && p.ids.size > 0) {
            const items = queuePickOrdered(s).map(id => p.items.get(id)).filter((q): q is LiveQueueItem => !!q);
            const plan = queueBulkPlan(items, offer, q => queueTaskAtWork(s, q));
            const primary = phone ? queueBulkPrimary(plan.acts) : null;
            for (const a of plan.acts) {
                if (phone && a !== primary) continue;
                const main = phone ? a === primary : a.do === 'next';
                const btn = el('button', `queue-bulk-act${main ? ' queue-bulk-act--primary' : ''}${a.do === 'drop' ? ' queue-bulk-act--danger' : ''}`, `${actLabel(a.do)} `);
                btn.type = 'button';
                btn.dataset.do = a.do;
                btn.dataset.focusKey = `queue-bulk:${a.do}`;
                btn.appendChild(el('span', 'queue-bulk-act__n', `(${a.k})`));
                if (a.k === 0) {
                    btn.setAttribute('aria-disabled', 'true');
                    btn.title = a.do === 'default' ? L.bulkResetNone : L.bulkNone;
                } else btn.onclick = () => void this.runQueuePick(s.bridge.base, a.do, a.tasks);
                acts.appendChild(btn);
            }
            // Several tasks in one file (spec 201): through the bridge, no mark. A phone says it in the sheet below.
            const give = queuePickGive(s, items);
            if (give && !phone) {
                const btn = el('button', 'queue-bulk-act', give.label);
                btn.type = 'button';
                btn.dataset.do = 'handover';
                btn.dataset.focusKey = 'queue-bulk:handover';
                if (give.held) {
                    btn.setAttribute('aria-disabled', 'true');
                    btn.setAttribute('aria-describedby', 'queue-bulk-give-why');
                } else {
                    btn.onclick = () => {
                        for (const id of give.ok) given.add(id);
                        // Those that cannot go are listed too, with why; over the limit of one file only those that can.
                        this.showHandover(items.length > HANDOVER_TASKS_MAX || give.ok.length === 1 ? give.ok : items.map(q => q.id), { from: btn });
                    };
                }
                const park = acts.querySelector('[data-do="park"]');
                if (park) park.after(btn);
                else acts.appendChild(btn);
                const said = [give.held, give.why].filter(Boolean).join(' · ');
                if (said) bar.appendChild(el('p', 'dbk-sum', said)).id = 'queue-bulk-give-why';
            }
            if (phone && (plan.acts.length > 1 || give)) {
                const more = el('button', 'queue-bulk-act queue-bulk-more', `${L.bulkMore} `);
                more.type = 'button';
                more.dataset.focusKey = 'queue-bulk-more';
                more.setAttribute('aria-haspopup', 'menu');
                more.setAttribute('aria-expanded', String(!!document.getElementById('queue-bulk-sheet')));
                const caret = el('span', 'queue-bulk-more__caret', '▾');
                caret.setAttribute('aria-hidden', 'true');
                more.appendChild(caret);
                more.onclick = () => this.openQueueBulkSheet(s);
                acts.appendChild(more);
            }
            // A phone says why an action leaves some out in its sheet, under the action.
            const why = phone ? '' : queueBulkWhy(plan);
            if (why && !p.sum) bar.appendChild(el('p', 'dbk-sum', why));
            if (!offer.state && !p.sum) bar.appendChild(el('p', 'dbk-sum', L.bulkNoState));
        }
        const missed = queuePickMissed(s);
        // All the refused left the queue: they are listed under the sentence, none is in its row nor picked.
        const sum = p.part && missed.length >= p.part.refused ? L.bulkPartialGone(p.part.done, p.part.refused) : p.sum;
        if (sum) bar.appendChild(el('p', 'dbk-sum', sum));
        if (missed.length > 0) {
            const list = bar.appendChild(el('ul', 'queue-bulk-missed'));
            // It scrolls when long: reachable by the keyboard.
            list.tabIndex = 0;
            list.setAttribute('aria-label', sum || L.bulkRegion);
            for (const m of missed) {
                const li = list.appendChild(el('li', 'queue-bulk-missed__task'));
                li.dataset.task = m.id;
                li.appendChild(el('span', 'queue-bulk-missed__text', m.text));
                // Handed over: to whom and since when, once the research's list says it.
                const w = s.waiting.find(x => x.kind === 'handed' && sameQueueTask(x.id, m.id));
                li.appendChild(el('span', 'queue-bulk-missed__why', w ? taskHandedText(w.handed, getCurrentLanguage(), researchNow()) : m.why));
            }
        }
        if (!acts.firstChild) acts.remove();
        return bar;
    },

    /**
     * A phone's "More ▾": the bar's other actions in a sheet at the bottom, titled by how many are picked, each with
     * its count and, greyed, why it changes none; To the end says what it does; Park and Drop… after a line.
     * Chosen: the sheet closes and the action runs with the selection as it is then.
     */
    openQueueBulkSheet(s: LiveSession): void {
        if (document.getElementById('queue-bulk-sheet')) { closeQueueBulkSheet(); return; }
        const p = held(s);
        const offer = this.queuePickOffer(s);
        if (!p || !offer || p.busy || p.ids.size === 0) return;
        const plan = (): QueueBulkPlan => queueBulkPlan(queuePickOrdered(s).map(id => p.items.get(id)).filter((q): q is LiveQueueItem => !!q),
            offer, q => queueTaskAtWork(s, q));
        const first = plan();
        const primary = queueBulkPrimary(first.acts);
        const others = first.acts.filter(a => a !== primary);
        const give = queuePickGive(s, queuePickOrdered(s).map(id => p.items.get(id)).filter((q): q is LiveQueueItem => !!q));
        if (others.length === 0 && !give) return;
        const L = strings.live;
        const menu = el('div', 'context-menu live-task-menu live-task-menu--sheet bottom-sheet queue-bulk-sheet');
        menu.id = 'queue-bulk-sheet';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', L.bulkRegion);
        const handle = el('div', 'bottom-sheet-handle');
        handle.setAttribute('aria-hidden', 'true');
        menu.appendChild(handle);
        menu.appendChild(el('div', 'live-task-menu__title', strings.history.picked(p.ids.size)));
        const state = new Set<QueueBulkDo>(['park', 'drop']);
        let lined = false;
        for (const a of others) {
            if (state.has(a.do) && !lined && menu.querySelector('.context-menu-item')) {
                const sep = el('div', 'context-menu-divider');
                sep.setAttribute('role', 'separator');
                menu.appendChild(sep);
            }
            if (state.has(a.do)) lined = true;
            const item = el('div', `context-menu-item research-direction-menu__item queue-bulk-sheet__item${a.do === 'drop' ? ' queue-bulk-sheet__item--danger' : ''}`);
            item.setAttribute('role', 'menuitem');
            item.tabIndex = -1;
            item.dataset.do = a.do;
            item.appendChild(el('span', 'research-direction-menu__label', `${actLabel(a.do)} (${a.k})`));
            const hint = actHint(a);
            if (hint) item.appendChild(el('span', 'research-direction-menu__hint', hint));
            if (a.k === 0) item.setAttribute('aria-disabled', 'true');
            const go = (): void => {
                if (a.k === 0) return;
                closeQueueBulkSheet();
                // The selection as it is now (a redraw meanwhile may have changed it).
                const now = held(researchSession());
                const act = now === p ? plan().acts.find(x => x.do === a.do) : undefined;
                if (act && act.k > 0) void this.runQueuePick(s.bridge.base, act.do, act.tasks);
            };
            item.onclick = go;
            item.onkeydown = (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
            };
            menu.appendChild(item);
        }
        if (give) {
            // Said, not offered: a file is made on the computer.
            const item = menu.appendChild(el('div', 'context-menu-item research-direction-menu__item queue-bulk-sheet__item'));
            item.setAttribute('role', 'menuitem');
            item.tabIndex = -1;
            item.dataset.do = 'handover';
            item.setAttribute('aria-disabled', 'true');
            item.append(el('span', 'research-direction-menu__label', give.label), el('span', 'research-direction-menu__hint', give.held || strings.live.handover.whyPhone));
        }
        const backdrop = el('div', 'bottom-sheet-overlay queue-bulk-sheet-overlay');
        backdrop.appendChild(menu);
        document.body.appendChild(backdrop);
        requestAnimationFrame(() => backdrop.classList.add('active'));
        const back = (): void => refocus('queue-bulk-more');
        backdrop.addEventListener('click', (e) => {
            if (e.target !== backdrop) return;
            closeQueueBulkSheet();
            back();
        });
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                closeQueueBulkSheet();
                back();
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const items = [...menu.querySelectorAll<HTMLElement>('.context-menu-item')];
                const i = items.indexOf(document.activeElement as HTMLElement);
                items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
            }
        };
        document.addEventListener('keydown', onKey, true);
        document.querySelector<HTMLElement>('#research-overview .queue-bulk-more')?.setAttribute('aria-expanded', 'true');
        sheetCleanup = () => {
            document.removeEventListener('keydown', onKey, true);
            backdrop.remove();
            document.querySelector<HTMLElement>('#research-overview .queue-bulk-more')?.setAttribute('aria-expanded', 'false');
        };
        menu.querySelector<HTMLElement>('.context-menu-item:not([aria-disabled="true"])')?.focus({ preventScroll: true });
    },

    /**
     * One write of a run (the main window: through the bridge, the screen kept right meanwhile; the overview's own
     * window asks the main window): `POST /queue` with `queue.bulk`, else the one task's `POST /queue/<T…>`.
     */
    async queueBulkWrite(req: QueueBulkRequest): Promise<QueueBulkWritten> {
        const s = researchSession();
        if (!s || s.ended) return { ok: false, code: 'network', status: 0, errorCode: '', retryAfter: null, reason: '' };
        return this.queueBulkWriteHere(s, req);
    },

    /** One write of a run through this window's bridge: the screen kept right at once, the research's status asked after it. */
    async queueBulkWriteHere(s: LiveSession, req: QueueBulkRequest): Promise<QueueBulkWritten> {
        const base = s.bridge.base;
        const head = await this.waitingHeadBeforeWrite(s);
        const r = s.features?.includes(QUEUE_BULK_FEATURE) ? await setTaskBulk(base, req) : await writeQueueTaskOne(base, req);
        if (!r.ok || r.done.length === 0 || researchSession() !== s || s.ended) return r;
        if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        const what = req.do;
        const was = req.do === 'restore' ? req.was : [];
        // "Do next": the tasks first in the lists drawn, in the order written (the last written first on top).
        const order = what === 'next' ? (req.do === 'next' && req.tasks.length > 1 ? [...r.done].reverse() : r.done) : [];
        for (const d of order) {
            const q = s.queue.find(x => sameQueueTask(x.id, d.task));
            if (q) s.queue = [{ ...q, own: 'next' }, ...s.queue.filter(x => x !== q)];
            moveQueueItemFirst(base, q?.id ?? d.task);
        }
        for (const d of r.done) {
            const w = was.find(x => sameQueueTask(x.task, d.task));
            const gone = d.state === 'dropped' || (!!w && w.state === 'dropped');
            s.queue = gone ? s.queue.filter(x => !sameQueueTask(x.id, d.task)) : s.queue.map(x => {
                if (!sameQueueTask(x.id, d.task)) return x;
                if (d.item && sameQueueTask(d.item.id, d.task)) return d.item;
                const { own: _own, ...rest } = x;
                const state: LiveQueueItem['state'] = d.state === 'parked' || w?.state === 'parked' ? 'parked'
                    : d.state === 'open' || w?.state === 'open' ? 'next' : x.state;
                const own = what === 'next' || what === 'last' ? what : what === 'default' ? undefined : w ? w.own : x.own;
                return { ...rest, state, ...(own ? { own } : {}) };
            });
        }
        this.renderLivePanel();
        this.researchStatusAfterWrite(s);
        return r;
    },

    /** "Do next" … for the picked ones (`tasks` in the list's order): Drop asks first; the run, its end, its Undo. */
    async runQueuePick(base: string, what: QueueBulkDo, tasks: readonly string[]): Promise<void> {
        const s = researchSession();
        const p = held(s);
        if (!s || !p || p.base !== base || p.busy || tasks.length === 0) return;
        const L = strings.live;
        if (what === 'drop') {
            const ok = await this.showConfirm(L.bulkDropText, L.bulkDropTitle(tasks.length), { confirmLabel: L.bulkDropOk(tasks.length), variant: 'danger' });
            if (!ok || held(researchSession()) !== p) return;
        }
        // A new change of the queue: the last run's Undo no longer goes.
        forgetQueueBulkUndo();
        const bulk = !!s.features?.includes(QUEUE_BULK_FEATURE);
        const before = new Map<string, QueueBulkBefore>();
        for (const id of tasks) {
            const q = p.items.get(id);
            if (q) before.set(id, { state: q.state, ...(q.own ? { own: q.own } : {}) });
        }
        const leftOut = p.ids.size - tasks.length;
        const run: PickRun = { do: what, tasks: [...tasks], i: 0, n: tasks.length, current: null, stop: false, bulk };
        p.busy = run;
        p.sum = '';
        p.missed = [];
        p.part = null;
        p.retry = null;
        p.problems.clear();
        this.renderResearchOverview();
        const out = await runQueueBulkWrites(what, tasks, {
            bulk,
            write: (req) => this.queueBulkWrite(req),
            progress: (i, _n, t) => {
                run.i = i;
                run.current = t;
                this.renderResearchOverview();
            },
            stopped: () => run.stop,
        });
        p.busy = null;
        const back = (id: string): string => tasks.find(t => sameQueueTask(t, id)) ?? id;
        const refusedAt = new Map<string, string>();
        for (const x of out.skipped) refusedAt.set(back(x.task), skippedText(x.code, what));
        for (const x of out.failed) refusedAt.set(back(x.task), directionRefusedText(x.refusal as DirectionWriteRefused));
        const keep = [...refusedAt.keys(), ...out.left.map(back)];
        if (held(researchSession()) === p) {
            p.problems = refusedAt;
            p.missed = tasks.filter(t => refusedAt.has(t)).map(id => ({ id, text: p.items.get(id)?.text ?? id, why: refusedAt.get(id)! }));
            if (out.lost) {
                p.retry = { do: what, tasks: tasks.filter(t => out.left.some(l => sameQueueTask(l, t))) };
                p.sum = L.bulkBridgeLost(out.done.length, tasks.length);
            } else if (refusedAt.size > 0) {
                p.sum = L.bulkPartial(out.done.length, refusedAt.size);
                p.part = { done: out.done.length, refused: refusedAt.size };
            }
            if (keep.length === 0) endQueuePick();
            else {
                p.ids = new Set(tasks.filter(t => keep.includes(t)));
                p.anchor = null;
            }
        }
        if (out.done.length > 0 && (what === 'next' || what === 'last' || what === 'default' || what === 'wake')) {
            flash = { ids: new Set(out.done.map(d => back(d.task))), until: Date.now() + FLASH_MS };
            setTimeout(() => { if (flash && Date.now() >= flash.until) { flash = null; this.renderResearchOverview(); } }, FLASH_MS + 50);
        }
        this.renderResearchOverview();
        if (out.done.length === 0) {
            if (keep.length > 0) document.querySelector<HTMLElement>('#research-overview .queue-bulk-bar .dbk-sum')?.setAttribute('role', 'status');
            return;
        }
        const token = ++undoTokens;
        const n = out.done.length;
        const toast = this.showToast(queueBulkDoneText(what, out, leftOut), 10000, {
            kind: 'queue-next',
            action: {
                label: L.dirUndo,
                work: { label: L.bulkReverting(0, n), timeoutMs: 30_000 + n * 3_000 },
                run: () => this.undoQueuePick(token, out, before, bulk),
            },
        });
        undoValid = { token, toast };
        if (what === 'next') document.querySelector<HTMLElement>('#research-overview .queue-pick-btn')?.focus({ preventScroll: true });
    },

    /** One Undo for a whole run (in its toast): "Undoing… i of n", then Undone, or how many could not be. */
    async undoQueuePick(token: number, out: QueueBulkOutcome, before: ReadonlyMap<string, QueueBulkBefore>, bulk: boolean): Promise<ToastWorkEnd> {
        const L = strings.live;
        const n = out.done.length;
        if (undoValid?.token !== token) return { ok: false, text: L.bulkRevertedPart(0, n, n), whole: true, retry: false };
        undoValid = null;
        const res = await undoQueueBulkWrites(out, before, {
            bulk,
            write: (req) => this.queueBulkWrite(req),
            progress: (i, of) => {
                const head = document.querySelector<HTMLElement>('.toast.toast--work[data-kind="queue-next"] .toast-title, .toast.toast--work .toast-title');
                if (head) head.textContent = L.bulkReverting(Math.min(i + 1, of), of);
            },
        });
        this.renderResearchOverview();
        if (res.failed.length === 0) return { ok: true, text: L.bulkReverted };
        const why = res.refusal ? directionRefusedText(res.refusal) : '';
        return { ok: false, text: `${L.bulkRevertedPart(res.undone, res.of, res.failed.length)}${why ? ` – ${why}` : ''}`, whole: true, retry: false };
    },
});
