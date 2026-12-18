/**
 * Tasks to look at again after a change of the tree (spec 194 U4), through the research's bridge (`task.review`):
 * read (`GET /review`, again when `/status.review.rev` or the stream event `review` says a new print), decided
 * (`POST review {do: keep|drop|proposal}`), undone (`POST review/undo`), and the agent run over them
 * (`POST review/run`, `review/stop`; `task.review.run`, only on the computer with the research).
 *
 * Every answer comes typed, never thrown: done (the research's version after it), or refused with the research's
 * own code (`errorCode`: `review.changed` with the print now, `queue.doing`, `review.none`, `review.undo-late`,
 * `review.agentless`, `review.running` / `review.empty` with the run and its task, `research.busy` …).
 */

import {
    cleanText, isResearchHead, researchTaskRef, reviewRev, sanitizeLiveReview, sanitizeReviewEvent, sanitizeReviewList,
    withAppVersion, type LiveReview, type ReviewItem, type ReviewList, type ReviewRunInfo,
} from './research-link.js';
import {
    directionRefusal, researchBridgeWrite, type BridgeWriteDone, type DirectionWriteRefused,
} from './research-directions-write.js';
import { noteOwnWrite } from './research-own-writes.js';

// ==================== WRITES ====================

/** What a decision on marked tasks asks: keep them, drop them, or take the agent's proposal of each. */
export type ReviewDo = 'keep' | 'drop' | 'proposal';
/** What the research did with a task. */
export type ReviewDid = 'kept' | 'dropped' | 'reworded' | 'merged' | 'restored' | 'noted';
const REVIEW_DIDS: readonly ReviewDid[] = ['kept', 'dropped', 'reworded', 'merged', 'restored', 'noted'];

/** Most tasks one decision names (the research's limit). */
export const REVIEW_DECIDE_MAX = 500;

export interface ReviewDecideBody {
    do: ReviewDo;
    /** The tasks (T…); keep and drop need them, a proposal without them takes every task with one. */
    tasks?: readonly string[];
    /** The print of the list the person decided on (16 hex): a changed list is refused (409 review.changed). */
    expect?: string;
}

export interface ReviewDoneTask { task: string; did: ReviewDid; into?: string }
export interface ReviewSkipped { task: string; code: string }

/** `POST review` answered: the print now, what was done, what skipped (a person's task, no proposal), the undo's id. */
export interface ReviewDecided {
    rev: string;
    done: ReviewDoneTask[];
    skipped: ReviewSkipped[];
    /** "rv-…": `POST review/undo` takes it back as a whole. */
    undo?: string;
}

/** `POST review/undo` answered: the print now. */
export interface ReviewUndone { rev: string }

/** `POST review/run {dry: true}`: how long it would take and how many tasks it would look at. */
export interface ReviewEstimate { estimate: { minutes: [number, number]; tasks: number } }

/**
 * `POST review/run`: the run asked (a task first in the queue), as `POST /health {ai}` answers a tree check's
 * (`HealthRunAsked`): its id, its task, whether a run may take it up now, how many runs work now.
 */
export interface ReviewRunAsked {
    run: string;
    task: string;
    now?: { can: boolean; why?: string };
    working?: number;
}

/**
 * Spec 194 D1 (Milan 18. 12.): the run asked starts at once in the research's terminal (`work?do=tasks&task=`, as a
 * tree check's Now, spec 184 §9) — only when its button said so (`drawnNow`: AI + the terminal) and the research says
 * no run works (`working: 0`) and one may take it up now (`now.can`); else it waits for the next run (through the
 * bridge) and its waiting line offers "Start now".
 */
export function reviewRunStartsInTerminal(drawnNow: boolean, r: Pick<ReviewRunAsked, 'now' | 'working'>): boolean {
    return drawnNow && r.working === 0 && r.now?.can === true;
}

/** A refusal of a review write: the queue's and the directions' (`code`, `errorCode`) and what the research said with it. */
export type ReviewWriteRefused = DirectionWriteRefused & {
    /** 409 review.changed: the print of the list now. */
    rev?: string;
    /** 409 review.running / review.empty: the run at work (or the last) and its task. */
    run?: string;
    task?: string;
};

export type ReviewWriteResult<T> = (BridgeWriteDone & T) | ReviewWriteRefused;

/** How long the research has to write a decision on many tasks. */
export const REVIEW_WRITE_TIMEOUT_MS = 30_000;

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

const notSent = (): ReviewWriteRefused => ({ ok: false, code: 'invalid', status: 0, errorCode: '', retryAfter: null, reason: '' });
const noAnswer = (): ReviewWriteRefused => ({ ok: false, code: 'network', status: 0, errorCode: '', retryAfter: null, reason: '' });

/** Writes on their way, one per bridge, path and body: a second ask while one runs gets the same answer. */
const inFlight = new Map<string, Promise<unknown>>();

/** A refusal typed as the directions' writes, with the print, run and task the research said beside its code. */
export function reviewRefusal(status: number, body: unknown, retryAfter?: string | null): ReviewWriteRefused {
    const r = asRecord(body) ?? {};
    const rev = reviewRev(r.rev);
    const run = typeof r.run === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(r.run) ? r.run : null;
    const task = researchTaskRef(r.task);
    return { ...directionRefusal(status, body, retryAfter), ...(rev ? { rev } : {}), ...(run ? { run } : {}), ...(task ? { task } : {}) };
}

/** One POST to the bridge (`url` is `${base}/<path>`), its 2xx answer typed by `parse`, else a refusal. Never throws. */
function reviewPost<T extends object>(base: string, url: string, body: unknown, parse: (r: Record<string, unknown>) => T | null,
    opts: { timeoutMs?: number } = {}): Promise<ReviewWriteResult<T>> {
    if (typeof fetch !== 'function' || !base) return Promise.resolve(noAnswer());
    const text = JSON.stringify(body ?? {});
    const key = `${url}|${text}`;
    const running = inFlight.get(key);
    if (running) return running as Promise<ReviewWriteResult<T>>;
    const job = (async (): Promise<ReviewWriteResult<T>> => {
        const ctl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ctl ? setTimeout(() => ctl.abort(), opts.timeoutMs ?? REVIEW_WRITE_TIMEOUT_MS) : null;
        try {
            const res = await fetch(withAppVersion(url), {
                method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store',
                headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: text, signal: ctl?.signal,
            });
            let json: unknown = null;
            try { json = await res.json(); } catch { /* no JSON: the status alone */ }
            if (res.status >= 200 && res.status < 300) {
                const r = asRecord(json);
                const value = r ? parse(r) : null;
                if (!value) return { ...reviewRefusal(res.status, json), code: 'unknown' };
                const head = isResearchHead(r?.head) ?? '';
                const parent = isResearchHead(r?.parent);
                return { ok: true, head, ...(parent ? { parent } : {}), ...value };
            }
            return reviewRefusal(res.status, json, res.headers?.get?.('Retry-After') ?? null);
        } catch {
            return noAnswer();
        } finally {
            if (timer) clearTimeout(timer);
        }
    })();
    inFlight.set(key, job);
    void job.finally(() => inFlight.delete(key));
    // A write the research commits: a change the stream hears meanwhile waits for its answer (research-own-writes).
    noteOwnWrite(base, job);
    return job;
}

function parseDecided(r: Record<string, unknown>): ReviewDecided | null {
    const rev = reviewRev(r.rev);
    if (!rev || !Array.isArray(r.done)) return null;
    const done: ReviewDoneTask[] = [];
    for (const x of r.done.slice(0, REVIEW_DECIDE_MAX)) {
        const d = asRecord(x);
        const task = researchTaskRef(d?.task);
        const did = typeof d?.did === 'string' && (REVIEW_DIDS as readonly string[]).includes(d.did) ? d.did as ReviewDid : null;
        if (!task || !did) continue;
        const into = did === 'merged' ? researchTaskRef(d?.into) : null;
        done.push({ task, did, ...(into ? { into } : {}) });
    }
    const skipped: ReviewSkipped[] = [];
    for (const x of Array.isArray(r.skipped) ? r.skipped.slice(0, REVIEW_DECIDE_MAX) : []) {
        const d = asRecord(x);
        const task = researchTaskRef(d?.task);
        const code = typeof d?.code === 'string' && /^[a-z][a-z0-9.-]{0,40}$/.test(d.code) ? d.code : '';
        if (task) skipped.push({ task, code });
    }
    const undo = typeof r.undo === 'string' && REVIEW_UNDO_ID.test(r.undo) ? r.undo : null;
    return { rev, done, skipped, ...(undo ? { undo } : {}) };
}

/** An undo's id as the research makes it ("rv-…"). */
export const REVIEW_UNDO_ID = /^rv-[0-9a-z-]{4,40}$/;

/**
 * Keep or drop marked tasks, or take the agent's proposal of each (`POST review`). Keep and drop without tasks,
 * more than 500, a task not T…, an `expect` not a print: `invalid`, nothing sent.
 */
export function postReview(base: string, body: ReviewDecideBody): Promise<ReviewWriteResult<ReviewDecided>> {
    const what = body?.do === 'keep' || body?.do === 'drop' || body?.do === 'proposal' ? body.do : null;
    const tasks = body?.tasks === undefined ? null : [...new Set(body.tasks)];
    if (!what || (tasks && (tasks.length > REVIEW_DECIDE_MAX || tasks.some(t => researchTaskRef(t) !== t)))
        || ((what === 'keep' || what === 'drop') && !tasks?.length)
        || (body.expect !== undefined && !reviewRev(body.expect))) return Promise.resolve(notSent());
    return reviewPost(base, `${base}/review`, {
        do: what, ...(tasks ? { tasks } : {}), ...(body.expect ? { expect: body.expect } : {}),
    }, parseDecided);
}

/** Undo a decision on marked tasks as a whole (`POST review/undo {undo}`). An id not "rv-…": `invalid`, nothing sent. */
export function undoReview(base: string, undo: string): Promise<ReviewWriteResult<ReviewUndone>> {
    if (typeof undo !== 'string' || !REVIEW_UNDO_ID.test(undo)) return Promise.resolve(notSent());
    return reviewPost(base, `${base}/review/undo`, { undo }, r => {
        const rev = reviewRev(r.rev);
        return rev ? { rev } : null;
    });
}

function minutesOf(v: unknown): [number, number] | null {
    if (!Array.isArray(v) || v.length !== 2) return null;
    const [a, b] = v;
    if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b < a || b > 100_000) return null;
    return [Math.round(a), Math.round(b)];
}

/** How long the agent's run over the marked tasks would take (`POST review/run {dry: true}`); nothing is started. */
export function runReview(base: string, opts: { dry: true }): Promise<ReviewWriteResult<ReviewEstimate>>;
/** Start the agent's run over the marked tasks (`POST review/run`): a task first in the queue, as a tree check's. */
export function runReview(base: string, opts?: { dry?: false }): Promise<ReviewWriteResult<ReviewRunAsked>>;
export function runReview(base: string, opts: { dry?: boolean } = {}): Promise<ReviewWriteResult<ReviewEstimate | ReviewRunAsked>> {
    if (opts.dry) {
        return reviewPost<ReviewEstimate>(base, `${base}/review/run`, { dry: true }, r => {
            const e = asRecord(r.estimate);
            const minutes = minutesOf(e?.minutes);
            const tasks = typeof e?.tasks === 'number' && Number.isInteger(e.tasks) && e.tasks >= 0 ? e.tasks : null;
            return minutes && tasks !== null ? { estimate: { minutes, tasks } } : null;
        });
    }
    return reviewPost<ReviewRunAsked>(base, `${base}/review/run`, {}, r => {
        const run = typeof r.run === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(r.run) ? r.run : null;
        const task = researchTaskRef(r.task);
        if (!run || !task) return null;
        const n = asRecord(r.now);
        const why = cleanText(n?.why, 40);
        const now = n && typeof n.can === 'boolean' ? { can: n.can, ...(why ? { why } : {}) } : null;
        const working = typeof r.working === 'number' && Number.isInteger(r.working) && r.working >= 0 ? r.working : null;
        return { run, task, ...(now ? { now } : {}), ...(working !== null ? { working } : {}) };
    });
}

/** Stop the agent's run over the marked tasks (`POST review/stop`): the task it is at is finished. */
export function stopReview(base: string): Promise<ReviewWriteResult<{ stopped: true }>> {
    return reviewPost(base, `${base}/review/stop`, {}, r => r.ok === true ? { stopped: true as const } : null);
}

// ==================== READING THE LIST ====================

/** `GET /review`: the marked tasks (a 503 `research.busy` is `busy`: try later, nothing is forgotten). */
export function fetchReview(base: string): Promise<(BridgeWriteDone & ReviewList) | DirectionWriteRefused> {
    return researchBridgeWrite(base, 'GET', 'review', undefined, sanitizeReviewList);
}

/** Where the tasks to look at again are kept (a followed research's session, the overview's viewed one). */
export interface ReviewHolder {
    /** `/status.review` (or the last stream event's); absent: the research says none (an older one, an archive). */
    review?: LiveReview;
    /** The marked tasks as read last (null: not read yet). */
    reviewItems?: ReviewItem[] | null;
    /** The print of `reviewItems` (the list's `rev`). */
    reviewRev?: string;
    /** More than the research gave (500). */
    reviewMore?: boolean;
}

/** A write of the review as it crosses windows (the main window's answer): anything else is no answer. */
export type ReviewWindowWrite =
    | { do: 'keep' | 'drop' | 'proposal'; tasks?: string[]; expect?: string }
    | { do: 'undo'; undo: string }
    | { do: 'run' | 'dry' | 'stop' };

/** A review write asked by the overview's window, read (null: not one). */
export function readReviewWindowWrite(raw: unknown): ReviewWindowWrite | null {
    if (!raw || typeof raw !== 'object') return null;
    const a = raw as Record<string, unknown>;
    if (a.do === 'run' || a.do === 'dry' || a.do === 'stop') return { do: a.do };
    if (a.do === 'undo') return typeof a.undo === 'string' && a.undo.length <= 60 ? { do: 'undo', undo: a.undo } : null;
    if (a.do !== 'keep' && a.do !== 'drop' && a.do !== 'proposal') return null;
    // Keep and drop name their tasks; the proposals without tasks are all of them ("All as proposed").
    const tasks = a.tasks === undefined ? [] : a.tasks;
    if (!Array.isArray(tasks) || tasks.length > REVIEW_DECIDE_MAX || !tasks.every(t => typeof t === 'string' && t.length > 0 && t.length <= 40)) return null;
    if (tasks.length === 0 && a.do !== 'proposal') return null;
    if (a.expect !== undefined && (typeof a.expect !== 'string' || a.expect.length > 200)) return null;
    return { do: a.do, ...(tasks.length ? { tasks: [...tasks as string[]] } : {}), ...(typeof a.expect === 'string' ? { expect: a.expect } : {}) };
}

/** Runs whose end was said (their id): one toast for each, whichever of the status and the stream says it first. */
const runsSaidDone = new Set<string>();
let runDoneListener: ((holder: ReviewHolder, run: ReviewRunInfo) => void) | null = null;

/** Who says a run of the agent ended (§1: one toast "Proposals for N tasks are ready."); null: nobody. */
export function onReviewRunDone(fn: ((holder: ReviewHolder, run: ReviewRunInfo) => void) | null): void {
    runDoneListener = fn;
}

/** A run seen waiting or at work and now done (the same id): said once. A run first seen done is not said. */
function noteReviewRunDone(holder: ReviewHolder, before: ReviewRunInfo | undefined, after: ReviewRunInfo | undefined): void {
    if (!after || after.state !== 'done' || runsSaidDone.has(after.id)) return;
    if (!before || before.id !== after.id || (before.state !== 'queued' && before.state !== 'running')) return;
    runsSaidDone.add(after.id);
    runDoneListener?.(holder, after);
}

/** The read running for a holder: its number (a newer read makes an older answer stale) and the print it was asked for. */
const reading = new WeakMap<object, { seq: number; rev: string }>();
let readSeq = 0;

/**
 * `/status.review` (or the stream event's) taken in: the list read again when its print differs from the one read
 * (one read at a time per print; an older answer coming after a newer ask is dropped). Count 0: an empty list
 * without asking. A busy research or no answer: the list kept, read again at the next print. `changed` is called
 * when anything shown may differ. `fetcher` (tests) stands for `GET /review`.
 */
export function syncReview(holder: ReviewHolder, base: string, review: LiveReview | undefined, changed: () => void,
    fetcher: typeof fetchReview = fetchReview): void {
    if (!review) {
        const had = holder.review !== undefined || (holder.reviewItems?.length ?? 0) > 0;
        delete holder.review;
        holder.reviewItems = null;
        delete holder.reviewRev;
        delete holder.reviewMore;
        reading.delete(holder);
        if (had) changed();
        return;
    }
    const before = holder.review?.run;
    holder.review = review;
    noteReviewRunDone(holder, before, review.run);
    if (review.count === 0) {
        const had = (holder.reviewItems?.length ?? 0) > 0;
        holder.reviewItems = [];
        holder.reviewRev = review.rev;
        holder.reviewMore = false;
        reading.delete(holder);
        if (had) changed();
        return;
    }
    if (holder.reviewRev === review.rev) return;
    if (reading.get(holder)?.rev === review.rev) return;
    if (!base) return;
    const seq = ++readSeq;
    reading.set(holder, { seq, rev: review.rev });
    void fetcher(base).then(answer => {
        // A newer read was asked meanwhile (or the research said none): this answer is stale.
        if (reading.get(holder)?.seq !== seq) return;
        reading.delete(holder);
        if (!answer.ok) return;
        holder.reviewItems = answer.items;
        holder.reviewRev = answer.rev;
        holder.reviewMore = answer.truncated === true;
        changed();
    }, () => {
        if (reading.get(holder)?.seq === seq) reading.delete(holder);
    });
}

/** The stream event `review` (`{rev, count, run?}`): the counts kept from the status, the list read by the new print. */
export function noteReviewEvent(holder: ReviewHolder, base: string, payload: unknown, changed: () => void,
    fetcher: typeof fetchReview = fetchReview): void {
    const ev = sanitizeReviewEvent(payload);
    if (!ev) return;
    const before = holder.review;
    const review = sanitizeLiveReview({
        rev: ev.rev, count: ev.count,
        human: before?.human ?? 0, proposed: before?.proposed ?? 0,
        ...(ev.run ? { run: ev.run } : {}),
    });
    if (!review) return;
    syncReview(holder, base, review, changed, fetcher);
    changed();
}
