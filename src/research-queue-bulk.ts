/**
 * Several tasks of the queue changed at once (spec 180 K1.2–K1.5): their place (next, last, default) or their
 * state (park, drop, wake), and one Undo for all of them.
 *
 * With `queue.bulk` the research takes them in one `POST /queue {do, tasks}` (next in the order of the list, the
 * first first, before the tasks put next before) and their Undo in one `POST /queue {do: "restore", was: [...]}` —
 * the place and the state alike, exactly as each was (a parked task back parked with its date and reason).
 * Without it each task is its own `POST /queue/<T…>`, one after another (never side by side): "Do next" from the
 * last of the list to the first (the research puts the last chosen first, so the list's order comes out), a busy
 * research waited for; its Undo the place's `restore` (or the opposite place) and the opposite state, the last
 * written first.
 *
 * The writes go through a writer (the main window: the bridge; the overview's own window: asked of the main
 * window), so the runs here know no bridge and are tested with a pretended research.
 */

import { cleanText, researchArchiveHost, researchTaskRef, type LiveQueueItem } from './research-link.js';
import {
    researchBridgeWrite, restoreTaskOrder, sanitizeTaskOrderWas, setTaskOrder, setTaskState,
    type BridgeWriteResult, type DirectionWriteRefused, type TaskOrderDo, type TaskOrderWas, type TaskStateDo,
} from './research-directions-write.js';

/** `/status.features`: several tasks at once through `POST /queue` (spec 180 K1). */
export const QUEUE_BULK_FEATURE = 'queue.bulk';

/** What a change of several tasks does: their place, or their state. */
export type QueueBulkDo = TaskOrderDo | TaskStateDo;

export const QUEUE_BULK_DOS: readonly QueueBulkDo[] = ['next', 'last', 'default', 'park', 'drop', 'wake'];

/** The most tasks one `POST /queue` takes. */
export const QUEUE_BULK_MAX = 500;

/** A task's place or state before a change (the research's `done[].was`), what its Undo puts back. */
export interface QueueBulkWas {
    own?: 'next' | 'last';
    at?: string;
    state?: 'open' | 'parked' | 'dropped';
    until?: string;
    reason?: string;
    by?: 'person';
}

/** A task written: its state now and what it was before (null: not said, an older research's one write). */
export interface QueueBulkDone {
    task: string;
    state: 'open' | 'parked' | 'dropped' | null;
    was: QueueBulkWas | null;
    /** The task as the research has it now (one write's answer; absent with `queue.bulk`). */
    item?: LiveQueueItem | null;
}

/** A task the research left as it was: at work (`queue.doing`), not in a state it changes (`queue.state`), … */
export interface QueueBulkSkipped {
    task: string;
    code: string;
    state?: string;
    hosts?: string[];
}

export type QueueBulkWritten = BridgeWriteResult<{ done: QueueBulkDone[]; skipped: QueueBulkSkipped[] }>;

/** One ask of the research: the tasks to change, or the tasks to put back as they were. */
export type QueueBulkRequest =
    | { do: QueueBulkDo; tasks: string[] }
    | { do: 'restore'; was: (QueueBulkWas & { task: string })[] };

/** The skipped codes a task keeps its row's reason for (the rest of the run goes on). */
const SKIP_CODES = ['queue.doing', 'queue.state', 'queue.permission', 'queue.none', 'task.handed'];

/** The same task, written as "T12" or "T0012". */
export function sameQueueTask(a: string, b: string): boolean {
    if (a === b) return true;
    const n = (x: string): number => (/^[Tt]\d{1,9}$/.test(x) ? Number.parseInt(x.slice(1), 10) : Number.NaN);
    return Number.isFinite(n(a)) && n(a) === n(b);
}

/** A `was` as the research said it (null: not one it would take back). */
export function sanitizeQueueBulkWas(v: unknown): QueueBulkWas | null {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const r = v as Record<string, unknown>;
    if (r.state === undefined) {
        const turn = sanitizeTaskOrderWas(r);
        return turn ? { ...turn } : null;
    }
    if (r.state !== 'open' && r.state !== 'parked' && r.state !== 'dropped') return null;
    const out: QueueBulkWas = { state: r.state };
    if (r.state === 'parked') {
        if (typeof r.until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.until)) out.until = r.until;
        const reason = typeof r.reason === 'string' ? cleanText(r.reason, 300) : '';
        if (reason) out.reason = reason;
    }
    if (r.state === 'dropped' && r.by === 'person') out.by = 'person';
    return out;
}

function taskOf(v: unknown): string | null {
    return typeof v === 'string' && /^T\d{1,9}$/.test(v) ? v : null;
}

/** The answer of `POST /queue`: the tasks written and those left, each checked (null: not such an answer). */
export function readQueueBulkAnswer(r: Record<string, unknown>): { done: QueueBulkDone[]; skipped: QueueBulkSkipped[] } | null {
    if (!Array.isArray(r.done) || !Array.isArray(r.skipped)) return null;
    const done: QueueBulkDone[] = [];
    for (const d of r.done.slice(0, QUEUE_BULK_MAX)) {
        const o = d && typeof d === 'object' ? d as Record<string, unknown> : null;
        const task = taskOf(o?.task);
        if (!o || !task) continue;
        const state = o.state === 'open' || o.state === 'parked' || o.state === 'dropped' ? o.state : null;
        done.push({ task, state, was: sanitizeQueueBulkWas(o.was) });
    }
    const skipped: QueueBulkSkipped[] = [];
    for (const d of r.skipped.slice(0, QUEUE_BULK_MAX)) {
        const o = d && typeof d === 'object' ? d as Record<string, unknown> : null;
        const task = taskOf(o?.task);
        if (!o || !task) continue;
        const code = typeof o.code === 'string' && /^[a-z]+\.[a-z.]+$/.test(o.code) ? o.code.slice(0, 40) : 'queue.none';
        const hosts = Array.isArray(o.hosts) ? o.hosts.map(researchArchiveHost).filter((h): h is string => !!h).slice(0, 10) : [];
        skipped.push({ task, code, ...(typeof o.state === 'string' ? { state: o.state.slice(0, 20) } : {}), ...(hosts.length ? { hosts } : {}) });
    }
    return { done, skipped };
}

/** A request as it may go (null: not one): known `do`, 1–500 task IDs, each `was` checked. */
export function sanitizeQueueBulkRequest(v: unknown): QueueBulkRequest | null {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const r = v as Record<string, unknown>;
    if (r.do === 'restore') {
        if (!Array.isArray(r.was) || r.was.length === 0 || r.was.length > QUEUE_BULK_MAX) return null;
        const was: (QueueBulkWas & { task: string })[] = [];
        for (const w of r.was) {
            const task = researchTaskRef((w as Record<string, unknown> | null)?.task);
            const back = sanitizeQueueBulkWas(w && typeof w === 'object' ? (({ task: _t, ...rest }) => rest)(w as Record<string, unknown>) : null);
            if (!task || !back) return null;
            was.push({ task, ...back });
        }
        return { do: 'restore', was };
    }
    if (typeof r.do !== 'string' || !(QUEUE_BULK_DOS as readonly string[]).includes(r.do)) return null;
    if (!Array.isArray(r.tasks) || r.tasks.length === 0 || r.tasks.length > QUEUE_BULK_MAX) return null;
    const tasks = r.tasks.map(researchTaskRef);
    if (tasks.some(t => !t)) return null;
    return { do: r.do as QueueBulkDo, tasks: tasks as string[] };
}

const WRITE_CODES: readonly string[] = ['busy', 'exists', 'archive', 'conflict', 'held', 'locked', 'full', 'bad-body', 'none', 'person',
    'app-only', 'failed', 'network', 'invalid', 'unknown'];

/**
 * A write's outcome as the main window sent it to the overview's own window, checked again (anything else: the
 * bridge did not answer).
 */
export function queueBulkWrittenOf(v: unknown): QueueBulkWritten {
    const r = v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
    const silent: QueueBulkWritten = { ok: false, code: 'network', status: 0, errorCode: '', retryAfter: null, reason: '' };
    if (!r) return silent;
    if (r.ok === true) {
        const a = readQueueBulkAnswer(r);
        if (!a) return silent;
        const head = typeof r.head === 'string' && r.head.length <= 80 ? r.head : '';
        const parent = typeof r.parent === 'string' && r.parent.length <= 80 ? r.parent : undefined;
        return { ok: true, head, ...(parent ? { parent } : {}), ...a };
    }
    if (r.ok !== false || typeof r.code !== 'string' || !WRITE_CODES.includes(r.code)) return silent;
    return {
        ok: false, code: r.code as DirectionWriteRefused['code'],
        status: typeof r.status === 'number' && Number.isFinite(r.status) ? r.status : 0,
        errorCode: typeof r.errorCode === 'string' ? r.errorCode.slice(0, 60) : '',
        retryAfter: typeof r.retryAfter === 'number' && Number.isFinite(r.retryAfter) ? r.retryAfter : null,
        reason: typeof r.reason === 'string' ? cleanText(r.reason).slice(0, 400) : '',
    };
}

/** Several tasks at once (`POST /queue`, feature `queue.bulk`). */
export function setTaskBulk(base: string, req: QueueBulkRequest): Promise<QueueBulkWritten> {
    const ok = sanitizeQueueBulkRequest(req);
    if (!ok) return Promise.resolve({ ok: false, code: 'invalid', status: 0, errorCode: '', retryAfter: null, reason: '' });
    return researchBridgeWrite(base, 'POST', 'queue', ok, readQueueBulkAnswer);
}

/** A refusal of one task's write that names the task, not the bridge: the run goes on (said at its row). */
function skippedOf(task: string, r: DirectionWriteRefused): QueueBulkSkipped | null {
    if (!SKIP_CODES.includes(r.errorCode)) return null;
    return { task, code: r.errorCode };
}

/**
 * One task's write (an older research, no `queue.bulk`) answered as `POST /queue` answers: a request of one task —
 * its place or state, or its place put back (`restore` of a place; a state has no restore there).
 */
export async function writeQueueTaskOne(base: string, req: QueueBulkRequest): Promise<QueueBulkWritten> {
    const notSent: DirectionWriteRefused = { ok: false, code: 'invalid', status: 0, errorCode: '', retryAfter: null, reason: '' };
    if (req.do === 'restore') {
        const w = req.was.length === 1 ? req.was[0] : null;
        if (!w || w.state !== undefined) return notSent;
        const { task, ...turn } = w;
        const r = await restoreTaskOrder(base, task, turn as TaskOrderWas);
        if (!r.ok) {
            const skip = skippedOf(task, r);
            return skip ? { ok: true, head: '', done: [], skipped: [skip] } : r;
        }
        return { ok: true, head: r.head, ...(r.parent ? { parent: r.parent } : {}), done: [{ task, state: 'open', was: r.was, item: r.task }], skipped: [] };
    }
    const task = req.tasks.length === 1 ? req.tasks[0] : null;
    if (!task) return notSent;
    if (req.do === 'park' || req.do === 'drop' || req.do === 'wake') {
        const r = await setTaskState(base, task, req.do);
        if (!r.ok) {
            const skip = skippedOf(task, r);
            return skip ? { ok: true, head: '', done: [], skipped: [skip] } : r;
        }
        return { ok: true, head: r.head, ...(r.parent ? { parent: r.parent } : {}), done: [{ task, state: r.state, was: null, item: r.task }], skipped: [] };
    }
    const r = await setTaskOrder(base, task, req.do);
    if (!r.ok) {
        const skip = skippedOf(task, r);
        return skip ? { ok: true, head: '', done: [], skipped: [skip] } : r;
    }
    return { ok: true, head: r.head, ...(r.parent ? { parent: r.parent } : {}), done: [{ task, state: 'open', was: r.was, item: r.task }], skipped: [] };
}

/** What asks the research for a request (the bridge, or the main window for the overview's own window). */
export type QueueBulkWriter = (req: QueueBulkRequest) => Promise<QueueBulkWritten>;

/** A task as it was before the run, for an Undo without the research's `was`. */
export interface QueueBulkBefore {
    own?: 'next' | 'last';
    state: 'next' | 'parked';
}

/** A run's progress: `i` written of `n`, the task being written now (null: between them). */
export type QueueBulkProgress = (i: number, n: number, task: string | null) => void;

export interface QueueBulkRunOpts {
    /** The research takes them at once (`queue.bulk`). */
    bulk: boolean;
    write: QueueBulkWriter;
    progress?: QueueBulkProgress;
    /** "Stop" asked: no more tasks after the one being written. */
    stopped?: () => boolean;
    /** A busy research (503): how long to wait (ms) before the same write again; at most `busyTries` times. */
    sleep?: (ms: number) => Promise<void>;
    busyTries?: number;
}

/** What a run did: in the order written. */
export interface QueueBulkOutcome {
    do: QueueBulkDo;
    done: QueueBulkDone[];
    skipped: QueueBulkSkipped[];
    /** Refused by the research for another reason (said at the row). */
    failed: { task: string; refusal: DirectionWriteRefused }[];
    /** Not written: stopped, or the bridge stopped answering (`lost`). */
    left: string[];
    lost: boolean;
    stopped: boolean;
    /** The research's versions written (head, parent), in order. */
    heads: { head: string; parent?: string }[];
}

const defaultSleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));

/** A refusal that is the bridge's, not the task's: no answer, a busy research after its waits, a failure. */
function bridgeGone(r: DirectionWriteRefused): boolean {
    return r.code === 'network' || r.code === 'busy' || r.code === 'failed' || r.code === 'unknown';
}

async function writeWaiting(req: QueueBulkRequest, o: QueueBulkRunOpts): Promise<QueueBulkWritten> {
    const sleep = o.sleep ?? defaultSleep;
    const tries = o.busyTries ?? 3;
    for (let i = 0; ; i++) {
        const r = await o.write(req);
        if (r.ok || r.code !== 'busy' || i >= tries) return r;
        await sleep(Math.min(Math.max((r.retryAfter ?? 2) * 1000, 500), 15_000));
    }
}

/** The order the tasks are written in, one by one: "Do next" from the last of the list (the research puts the last chosen first). */
export function queueBulkWriteOrder(what: QueueBulkDo, tasks: readonly string[], bulk: boolean): string[] {
    return !bulk && what === 'next' ? [...tasks].reverse() : [...tasks];
}

/**
 * Change the tasks (`tasks` in the order of the list shown): at once with `queue.bulk` (in that order), else one
 * after another, a busy research waited for, "Stop" between them, the bridge silent: the rest left.
 */
export async function runQueueBulkWrites(what: QueueBulkDo, tasks: readonly string[], o: QueueBulkRunOpts): Promise<QueueBulkOutcome> {
    const out: QueueBulkOutcome = { do: what, done: [], skipped: [], failed: [], left: [], lost: false, stopped: false, heads: [] };
    const order = queueBulkWriteOrder(what, tasks, o.bulk);
    const n = order.length;
    const take = (r: Extract<QueueBulkWritten, { ok: true }>): void => {
        out.done.push(...r.done);
        out.skipped.push(...r.skipped);
        if (r.head) out.heads.push({ head: r.head, ...(r.parent ? { parent: r.parent } : {}) });
    };
    if (o.bulk) {
        for (let at = 0; at < n; at += QUEUE_BULK_MAX) {
            const part = order.slice(at, at + QUEUE_BULK_MAX);
            o.progress?.(at, n, part[0] ?? null);
            const r = await writeWaiting({ do: what, tasks: part }, o);
            if (!r.ok) {
                if (bridgeGone(r)) {
                    out.lost = true;
                    out.left.push(...order.slice(at));
                    return out;
                }
                for (const t of part) out.failed.push({ task: t, refusal: r });
                continue;
            }
            take(r);
            // A task the research neither wrote nor named: left as it was, said as not saved.
            for (const t of part) {
                if (!r.done.some(d => sameQueueTask(d.task, t)) && !r.skipped.some(s => sameQueueTask(s.task, t))) {
                    out.failed.push({ task: t, refusal: { ok: false, code: 'unknown', status: 200, errorCode: '', retryAfter: null, reason: '' } });
                }
            }
        }
        o.progress?.(n, n, null);
        return out;
    }
    for (let i = 0; i < n; i++) {
        if (o.stopped?.()) {
            out.stopped = true;
            out.left.push(...order.slice(i));
            break;
        }
        const t = order[i];
        o.progress?.(i, n, t);
        const r = await writeWaiting({ do: what, tasks: [t] }, o);
        if (!r.ok) {
            if (bridgeGone(r)) {
                out.lost = true;
                out.left.push(...order.slice(i));
                break;
            }
            out.failed.push({ task: t, refusal: r });
            continue;
        }
        take(r);
    }
    o.progress?.(out.done.length + out.skipped.length + out.failed.length, n, null);
    return out;
}

/** What puts a written task back: its `was` (exact), else the opposite place or state (an older research). */
export function queueBulkUndoOf(what: QueueBulkDo, d: QueueBulkDone, before: QueueBulkBefore | undefined, bulk: boolean):
    QueueBulkRequest | null {
    if (bulk) return d.was ? { do: 'restore', was: [{ task: d.task, ...d.was }] } : null;
    if (what === 'park' || what === 'drop') return { do: 'wake', tasks: [d.task] };
    if (what === 'wake') return { do: d.was?.state === 'dropped' ? 'drop' : 'park', tasks: [d.task] };
    if (d.was && d.was.state === undefined) return { do: 'restore', was: [{ task: d.task, ...d.was }] };
    return { do: before?.own ?? 'default', tasks: [d.task] };
}

/** An Undo's outcome: how many put back of how many, why the rest not (the first refusal). */
export interface QueueBulkUndone {
    undone: number;
    of: number;
    failed: string[];
    refusal: DirectionWriteRefused | null;
    heads: { head: string; parent?: string }[];
}

/**
 * Undo of a run: with `queue.bulk` one `restore` with every task's `was` (place and state alike); else one write
 * each, the last written first (a "Do next" run's tasks back in the opposite order), the bridge silent: the rest not.
 */
export async function undoQueueBulkWrites(run: Pick<QueueBulkOutcome, 'do' | 'done'>, before: ReadonlyMap<string, QueueBulkBefore>,
    o: Omit<QueueBulkRunOpts, 'stopped'>): Promise<QueueBulkUndone> {
    const out: QueueBulkUndone = { undone: 0, of: run.done.length, failed: [], refusal: null, heads: [] };
    const asks = run.done.map(d => ({ d, req: queueBulkUndoOf(run.do, d, before.get(d.task), o.bulk) }));
    const none = asks.filter(a => !a.req).map(a => a.d.task);
    out.failed.push(...none);
    const can = asks.filter(a => !!a.req);
    if (o.bulk) {
        const was = can.flatMap(a => (a.req!.do === 'restore' ? a.req!.was : []));
        if (was.length === 0) return out;
        o.progress?.(0, out.of, null);
        const r = await writeWaiting({ do: 'restore', was }, o);
        if (!r.ok) {
            out.refusal = r;
            out.failed.push(...was.map(w => w.task));
            return out;
        }
        if (r.head) out.heads.push({ head: r.head, ...(r.parent ? { parent: r.parent } : {}) });
        out.undone = r.done.length;
        for (const s of r.skipped) out.failed.push(s.task);
        o.progress?.(out.undone, out.of, null);
        return out;
    }
    const back = [...can].reverse();
    for (let i = 0; i < back.length; i++) {
        const { d, req } = back[i];
        o.progress?.(i, out.of, d.task);
        const r = await writeWaiting(req!, o);
        if (!r.ok || r.done.length === 0) {
            if (!r.ok && !out.refusal) out.refusal = r;
            out.failed.push(d.task);
            if (!r.ok && bridgeGone(r)) {
                out.failed.push(...back.slice(i + 1).map(x => x.d.task));
                break;
            }
            continue;
        }
        if (r.head) out.heads.push({ head: r.head, ...(r.parent ? { parent: r.parent } : {}) });
        out.undone++;
    }
    o.progress?.(out.undone, out.of, null);
    return out;
}
