/**
 * The requests of a task handed over (spec 201): what is read from the
 * research's bridge, the few writes that decide nothing, and a person's
 * actions. The shapes of the answers are in task-handover.ts. No DOM.
 *
 * A person's action (hand over, open, give back, take over, undo…) goes only
 * sealed — as the app paired on this computer (`device/x`), or through a
 * device's gateway — the same way as deciding a conflict (research-decide.ts).
 * There is no plain write of it, not even as a second try: without a target
 * nothing is sent and the answer is `unpaired` (the pairing is offered first).
 *
 * Every action carries an `ask`. An answer that did not come says nothing of
 * whether it was done: the same request with the same `ask` gives the same
 * answer and does nothing twice. Nothing is sent again here by itself.
 */

import { BRIDGE_ANSWER_MS } from './bridge-ask.js';
import { putDeviceMedia } from './device/device-media.js';
import { GatewayError } from './device/gateway-client.js';
import type { DecideTarget } from './research-decide.js';
import { hereTunnel } from './research-here.js';
import { parseDeviceBridge, researchTaskRef, withAppVersion } from './research-link.js';
import { normalizeSha256 } from './sha256.js';
import {
    clipForeign, HANDOVER_DEVICE_ACTIONS, HANDOVER_LEFT_MAX, HANDOVER_TASKS_MAX, handoverLineRef, handoverRec, handoverRefused,
    sanitizeHandoverAccepted, sanitizeHandoverDecideReply, sanitizeHandoverFile, sanitizeHandoverJob, sanitizeHandoverMoved, sanitizeHandoverPlan,
    sanitizeHandoverPlanMore, sanitizeHandoverPreview, sanitizeHandoverResultState, sanitizeHandoverReturnPreview, sanitizeHandoverReview,
    sanitizeHandoverStarted, sanitizeHandoverTexts, sanitizeHandoverUndone, sanitizeHandoverUndoPreview, sanitizeHandoverUnread,
    type HandoverAccepted, type HandoverAction, type HandoverCode, type HandoverDecide, type HandoverDecides, type HandoverFile, type HandoverJob,
    type HandoverMoved, type HandoverPlan, type HandoverPreview, type HandoverRefused, type HandoverResultState, type HandoverReturnPreview,
    type HandoverReview, type HandoverText, type HandoverTo, type HandoverUndone, type HandoverUndoPreview, type PlanNew,
} from './task-handover.js';

/** An answer: what was read, or why not. */
export type HandoverAnswer<T> = { ok: true; value: T } | { ok: false; refused: HandoverRefused };

/** How long an action waits for its answer: a result taken over is written at once when it is small. */
export const HANDOVER_ACTION_MS = 60_000;

const refuse = (code: HandoverCode, status = 0): { ok: false; refused: HandoverRefused } =>
    ({ ok: false, refused: { code, status, bridgeCode: '', params: {} } });

/** A request this app would never build rightly (a wrong id, too long): nothing sent, as the research's own refusal of it. */
const wrong = (): { ok: false; refused: HandoverRefused } => refuse('handover.body');

export interface HandoverAskOptions { signal?: AbortSignal; timeoutMs?: number }

/** An answer typed: refused, or read by `read` (null: this version cannot read it). */
function answered<T>(status: number, body: unknown, read: (body: unknown) => T | null, retryAfter?: unknown): HandoverAnswer<T> {
    if (status < 200 || status >= 300) return { ok: false, refused: handoverRefused(status, body, retryAfter) };
    const value = read(body);
    return value === null ? refuse('unreadable', status) : { ok: true, value };
}

/** One plain request; never throws. `timeoutMs` 0: no limit (a large file). */
async function ask<T>(url: string, init: RequestInit, read: (body: unknown) => T | null, opts: HandoverAskOptions = {}): Promise<HandoverAnswer<T>> {
    if (typeof fetch !== 'function' || opts.signal?.aborted) return refuse('network');
    const ctl = new AbortController();
    const stop = (): void => ctl.abort();
    opts.signal?.addEventListener('abort', stop, { once: true });
    const limit = opts.timeoutMs ?? BRIDGE_ANSWER_MS;
    const timer = limit > 0 ? setTimeout(stop, limit) : null;
    try {
        const res = await fetch(withAppVersion(url), { mode: 'cors', credentials: 'omit', cache: 'no-store', ...init, signal: ctl.signal });
        let body: unknown = null;
        try { body = await res.json(); } catch { if (ctl.signal.aborted) return refuse('network'); }
        return answered(res.status, body, read, res.headers?.get?.('Retry-After'));
    } catch {
        return refuse('network');
    } finally {
        if (timer) clearTimeout(timer);
        opts.signal?.removeEventListener('abort', stop);
    }
}

const get = <T>(url: string, read: (body: unknown) => T | null, opts?: HandoverAskOptions): Promise<HandoverAnswer<T>> => ask(url, { method: 'GET' }, read, opts);
const post = <T>(url: string, body: unknown, read: (body: unknown) => T | null, opts?: HandoverAskOptions): Promise<HandoverAnswer<T>> =>
    ask(url, { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: JSON.stringify(body) }, read, opts);

/** An id or a key as it goes into a path, a query or a body. */
const REF = /^[A-Za-z0-9][\w.:-]{0,127}$/;
const isRef = (v: unknown): v is string => typeof v === 'string' && REF.test(v);
const allRefs = (v: readonly string[] | undefined): boolean => !v || v.every(isRef);
/** The tasks as they were given, or null: none, too many, one that is no task. */
const goodTasks = (v: readonly string[]): boolean => v.length > 0 && v.length <= HANDOVER_TASKS_MAX && v.every(t => researchTaskRef(t) === t);

// ==================== READING ====================

export interface HandoverPreviewAsk {
    /** One or more tasks, or a whole line (`line`). */
    tasks?: readonly string[];
    line?: string;
    to: HandoverTo;
    /** Scans added and left out by hand, texts left out. */
    with?: readonly string[];
    without?: readonly string[];
    drop?: readonly string[];
    /** The handover whose file is made once more; without it a task handed over answers `task.handed`. */
    again?: string;
    /** A rising number: an answer older than the last question is not used. */
    seq?: number;
}

function previewQuery(a: HandoverPreviewAsk): string | null {
    const q = new URLSearchParams();
    if (a.line !== undefined) {
        if (a.tasks?.length || handoverLineRef(a.line) !== a.line) return null;
        q.set('line', a.line);
    } else {
        if (!a.tasks || !goodTasks(a.tasks)) return null;
        q.set(a.tasks.length === 1 ? 'task' : 'tasks', a.tasks.join(','));
    }
    if (!allRefs(a.with) || !allRefs(a.without) || !allRefs(a.drop) || (a.again !== undefined && !isRef(a.again))) return null;
    q.set('to', a.to);
    if (a.again !== undefined) q.set('again', a.again);
    for (const k of ['with', 'without', 'drop'] as const) if (a[k]?.length) q.set(k, a[k]!.join(','));
    if (a.seq !== undefined) q.set('seq', String(a.seq));
    return q.toString();
}

/** What would leave (§2.2). An answer to an older question than `seq` cannot be used: `unreadable`. */
export async function readHandoverPreview(base: string, a: HandoverPreviewAsk, opts?: HandoverAskOptions): Promise<HandoverAnswer<HandoverPreview>> {
    const q = previewQuery(a);
    if (q === null) return wrong();
    return get(`${base}/handover/preview?${q}`, b => {
        const p = sanitizeHandoverPreview(b);
        return p && (a.seq === undefined || p.seq === null || p.seq === a.seq) ? p : null;
    }, opts);
}

/** The texts that would leave, exactly as they would (§2.2). */
export async function readHandoverTexts(base: string, task: string, to: HandoverTo, opts?: HandoverAskOptions): Promise<HandoverAnswer<{ texts: HandoverText[]; bad: number }>> {
    if (!goodTasks([task])) return wrong();
    return get(`${base}/handover/texts?${new URLSearchParams({ task, to })}`, sanitizeHandoverTexts, opts);
}

/** The state of a work (§2.3). */
export async function readHandoverJob(base: string, job: string, opts?: HandoverAskOptions): Promise<HandoverAnswer<HandoverJob>> {
    return isRef(job) ? get(`${base}/handover/jobs/${job}`, sanitizeHandoverJob, opts) : wrong();
}

/** What is in a file put aside (§2.5). */
export async function readHandoverFile(base: string, sha: string, opts?: HandoverAskOptions): Promise<HandoverAnswer<HandoverFile>> {
    return normalizeSha256(sha) === sha ? get(`${base}/handover/files/${sha}`, sanitizeHandoverFile, opts) : wrong();
}

/** What would be given back (§2.7); `tasks` only when there are several. */
export async function readHandoverReturn(base: string, tasks?: readonly string[], opts?: HandoverAskOptions): Promise<HandoverAnswer<HandoverReturnPreview>> {
    if (tasks && !goodTasks(tasks)) return wrong();
    return get(`${base}/handover/return/preview${tasks ? `?${new URLSearchParams({ tasks: tasks.join(',') })}` : ''}`, sanitizeHandoverReturnPreview, opts);
}

/** What a result brings (§2.8); it may be read from a large file, hence the longer limit. */
export async function readHandoverPlan(base: string, sha: string, opts?: HandoverAskOptions): Promise<HandoverAnswer<HandoverPlan>> {
    if (normalizeSha256(sha) !== sha) return wrong();
    return get(`${base}/handover/files/${sha}/plan`, sanitizeHandoverPlan, { timeoutMs: HANDOVER_ACTION_MS, ...opts });
}

/** More of the new of the same plan (§2.8); the plan changed meanwhile: `result.moved`. */
export async function readHandoverPlanMore(base: string, sha: string, plan: string, from: number, opts?: HandoverAskOptions): Promise<HandoverAnswer<{ new: PlanNew[]; next: number | null; bad: number }>> {
    if (normalizeSha256(sha) !== sha || !isRef(plan) || !Number.isSafeInteger(from) || from < 0) return wrong();
    return get(`${base}/handover/files/${sha}/plan/new?${new URLSearchParams({ base: plan, from: String(from) })}`, b => {
        const more = sanitizeHandoverPlanMore(b);
        // A page that does not move on would be read for ever.
        return more && more.next !== null && more.next <= from ? { ...more, next: null } : more;
    }, opts);
}

/** The address of a scan of a result (an image, read by the page itself); '' for a wrong id. */
export function handoverScanUrl(base: string, sha: string, scan: string): string {
    return normalizeSha256(sha) === sha && isRef(scan) ? `${base}/handover/files/${sha}/scan/${scan}` : '';
}

/** How a result stands (§2.9): after an answer that did not come, and for the diary. */
export async function readHandoverResult(base: string, result: string, opts?: HandoverAskOptions): Promise<HandoverAnswer<HandoverResultState>> {
    return isRef(result) ? get(`${base}/handover/results/${result}`, sanitizeHandoverResultState, opts) : wrong();
}

/** What undoing a result taken over would do (§2.9). */
export async function readHandoverUndo(base: string, task: string, opts?: HandoverAskOptions): Promise<HandoverAnswer<HandoverUndoPreview>> {
    return goodTasks([task]) ? get(`${base}/tasks/${task}/undo`, sanitizeHandoverUndoPreview, opts) : wrong();
}

/** The agent's look at a result (§2.10). */
export async function readHandoverReview(base: string, sha: string, opts?: HandoverAskOptions): Promise<HandoverAnswer<HandoverReview>> {
    return normalizeSha256(sha) === sha ? get(`${base}/handover/files/${sha}/review`, sanitizeHandoverReview, opts) : wrong();
}

// ==================== WRITES THAT DECIDE NOTHING (§3: not sealed) ====================

/** What a file of a device goes to the gateway for (`X-Strom-For`, §5): the whole of it to the handovers, not to the material. */
const DEVICE_MEDIA_FOR = 'handover';

/**
 * Put a file aside in the research (§2.5): nothing of it is written. From its computer the body streams from the disk; from
 * a device it goes sealed by blocks through the gateway (§5), a file begun before goes on from the blocks it has.
 */
export async function putHandoverFile(base: string, file: Blob, sha: string, name: string,
    opts: HandoverAskOptions & { onProgress?: (done: number) => void } = {}): Promise<HandoverAnswer<{ file: string }>> {
    if (normalizeSha256(sha) !== sha) return wrong();
    const headers = { 'Content-Type': 'application/zip', 'X-Strom-Name': encodeURIComponent(clipForeign(name.replace(/\p{Surrogate}/gu, '\ufffd'), 200)) };
    const read = (b: unknown): { file: string } | null => (handoverRec(b)?.file === sha ? { file: sha } : null);
    const device = parseDeviceBridge(base);
    if (device) return putFromDevice(device.treeId, file, sha, { ...headers, 'X-Strom-For': DEVICE_MEDIA_FOR }, read, opts);
    return ask(`${base}/handover/files/${sha}`, {
        method: 'PUT', body: file, headers,
    }, read, { timeoutMs: 0, ...opts });
}

async function putFromDevice<T>(tree: string, file: Blob, sha: string, headers: Record<string, string>, read: (body: unknown) => T | null,
    opts: HandoverAskOptions & { onProgress?: (done: number) => void }): Promise<HandoverAnswer<T>> {
    if (opts.signal?.aborted) return refuse('network');
    try {
        const res = await putDeviceMedia({ sha, file, headers, tree, onProgress: opts.onProgress, signal: opts.signal });
        return answered(res.status, await res.json().catch(() => null), read, res.headers.get('Retry-After'));
    } catch (e) {
        // The gateway's own refusal has its code; anything else is a connection that fell. So is an upload it could not put
        // together (cut again and again, busy with another file): what it has stays there and the next try goes on.
        return e instanceof GatewayError && e.status >= 400 && e.status < 500 && !/^(media\.|device\.(bad|busy|clock)$)/.test(e.code) ? { ok: false, refused: handoverRefused(e.status, { ...e.extra, code: e.code }) } : refuse('network');
    }
}

/** Texts seen by the person (§2.2); how many are not yet. */
export async function markHandoverTextsRead(base: string, task: string, keys: readonly string[], opts?: HandoverAskOptions): Promise<HandoverAnswer<number>> {
    if (!goodTasks([task]) || keys.length === 0 || !allRefs(keys)) return wrong();
    return post(`${base}/handover/texts-read`, { task, keys }, sanitizeHandoverUnread, opts);
}

/** Cancel a work (§2.3): nothing leaves. */
export async function cancelHandoverJob(base: string, job: string, opts?: HandoverAskOptions): Promise<HandoverAnswer<HandoverJob>> {
    return isRef(job) ? post(`${base}/handover/jobs/${job}/cancel`, {}, sanitizeHandoverJob, opts) : wrong();
}

/** Have the agent look at a result (§2.10): it only proposes. Costs the subscription, so only from a click. */
export async function startHandoverReview(base: string, sha: string, plan: string, items?: readonly string[], opts?: HandoverAskOptions): Promise<HandoverAnswer<true>> {
    if (normalizeSha256(sha) !== sha || !isRef(plan) || !allRefs(items)) return wrong();
    return post(`${base}/handover/files/${sha}/review`, { base: plan, ...(items?.length ? { items } : {}) }, () => true as const, opts);
}

export async function stopHandoverReview(base: string, sha: string, opts?: HandoverAskOptions): Promise<HandoverAnswer<true>> {
    return normalizeSha256(sha) === sha ? post(`${base}/handover/files/${sha}/review/stop`, {}, () => true as const, opts) : wrong();
}

/**
 * Who decides about results (§2.11): back to the person at once; the agent with `confirmed` (`decide.app`: the app said
 * what it means and a person agreed), else by the link in the refusal (`params.link`), which may come with it too.
 */
export async function setHandoverDecide(base: string, source: 'own' | 'other', decide: HandoverDecide, confirmed = false, opts?: HandoverAskOptions): Promise<HandoverAnswer<HandoverDecides>> {
    return post(`${base}/handover/decide`, { source, decide, ...(confirmed && decide === 'agent' ? { confirmed: true } : {}) }, sanitizeHandoverDecideReply, opts);
}

// ==================== A PERSON'S ACTIONS (§3: sealed only) ====================

/** A new id of an action; the same action tried again keeps its own. */
export function newHandoverAsk(): string {
    const c = (globalThis as { crypto?: Crypto }).crypto;
    if (c?.randomUUID) return c.randomUUID();
    // An app not on https has no randomUUID.
    const b = c!.getRandomValues(new Uint8Array(16));
    b[6] = (b[6]! & 0x0f) | 0x40;
    b[8] = (b[8]! & 0x3f) | 0x80;
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** What is handed over (§2.3): `expect` from the preview the person saw — anything else would leave: `handover.moved`. */
export interface HandBody {
    tasks: readonly string[];
    to: { kind: HandoverTo; name: string };
    /** To another person: the research's name in the file. */
    fromName?: string;
    with?: readonly string[];
    without?: readonly string[];
    drop?: readonly string[];
    /** The tasks about somebody who may be living, confirmed by the person. */
    aboutLiving?: readonly string[];
    expect: { bytes: number; texts: number };
}

/** What is taken over (§2.9): either the choices by their keys, or everything from one's own computer (`own`). */
export type AcceptBody = { file: string; base: string } & (
    | { take: readonly string[]; same?: Readonly<Record<string, 'same' | 'other' | 'later'>>; skip?: readonly string[]; auto?: true; review?: true }
    | { own: true; auto?: true });

/** What each action says besides its `ask`. */
export interface HandoverBodies {
    hand: HandBody;
    again: HandBody & { handover: string };
    'take-back': { handover: string; tasks?: readonly string[] };
    'hand-again': { handover: string };
    snooze: { handover: string };
    /** Show the file in the system's window: one handed over, or a result given back. */
    reveal: { handover: string } | { result: string };
    open: { file: string };
    /** `state`: from the preview the person saw; anything else would leave: `handover.moved`. */
    return: { tasks: readonly { id: string; done: boolean; left?: string }[]; state?: string };
    accept: AcceptBody;
    undo: { result: string };
}

/** What each action answers. */
export interface HandoverReplies {
    hand: { job: string };
    again: { job: string };
    'take-back': HandoverMoved;
    'hand-again': HandoverMoved;
    snooze: HandoverMoved;
    reveal: true;
    open: { job: string };
    return: { job: string };
    /** Written, or (a large one) being written; with `auto` the agent's look that goes before the write (§2.11). */
    accept: HandoverAccepted | { job: string } | { auto: true };
    undo: HandoverUndone;
}

/** Bytes of an action's body (§6). */
const LARGE_BODY = 64 * 1024;
const SMALL_BODY = 4 * 1024;

type Fields = Record<string, unknown>;
const some = (key: string, v: readonly string[] | undefined): Fields => (v?.length ? { [key]: [...v] } : {});

function handFields(b: HandBody): Fields | null {
    const name = b.to.name.replace(/\s+/g, ' ').trim();
    const from = b.to.kind === 'person' ? b.fromName?.replace(/\s+/g, ' ').trim() : undefined;
    if (!goodTasks(b.tasks) || (b.to.kind === 'person' && !name) || from === '' || !allRefs(b.with) || !allRefs(b.without) || !allRefs(b.drop)
        || (b.aboutLiving ?? []).some(t => !b.tasks.includes(t))) return null;
    return {
        tasks: [...b.tasks], to: { kind: b.to.kind, ...(name ? { name } : {}) }, ...(from ? { fromName: from } : {}), ...some('with', b.with), ...some('without', b.without), ...some('drop', b.drop),
        ...some('aboutLiving', b.aboutLiving), expect: { bytes: b.expect.bytes, texts: b.expect.texts },
    };
}

/** The body exactly as the agreement has it (only its keys), or null: something in it is wrong, nothing is sent. */
export function handoverBody<A extends HandoverAction>(action: A, body: HandoverBodies[A]): Fields | null {
    const the = <K extends HandoverAction>(): HandoverBodies[K] => body as unknown as HandoverBodies[K];
    switch (action) {
        case 'hand': return handFields(the<'hand'>());
        case 'again': {
            const b = the<'again'>();
            const f = handFields(b);
            return f && isRef(b.handover) ? { ...f, handover: b.handover } : null;
        }
        case 'take-back': {
            const b = the<'take-back'>();
            return isRef(b.handover) && (b.tasks === undefined || goodTasks(b.tasks)) ? { handover: b.handover, ...some('tasks', b.tasks) } : null;
        }
        case 'hand-again':
        case 'snooze': return isRef(the<'snooze'>().handover) ? { handover: the<'snooze'>().handover } : null;
        case 'reveal': {
            const b = the<'reveal'>();
            return 'handover' in b ? (isRef(b.handover) ? { handover: b.handover } : null) : isRef(b.result) ? { result: b.result } : null;
        }
        case 'open': return normalizeSha256(the<'open'>().file) === the<'open'>().file ? { file: the<'open'>().file } : null;
        case 'return': {
            const tasks = the<'return'>().tasks.map(t => ({ id: t.id, done: t.done, ...(!t.done ? { left: (t.left ?? '').trim() } : {}) }));
            // Too long is refused, not cut: the person would not know a part of their text did not go.
            const ok = goodTasks(tasks.map(t => t.id)) && tasks.every(t => t.done || (!!t.left && t.left.length <= HANDOVER_LEFT_MAX));
            const { state } = the<'return'>();
            return ok && (!state || isRef(state)) ? { tasks, ...(state ? { state } : {}) } : null;
        }
        case 'accept': {
            const b = the<'accept'>();
            if (normalizeSha256(b.file) !== b.file || !isRef(b.base)) return null;
            if ('own' in b) return { file: b.file, base: b.base, own: true, ...(b.auto ? { auto: true } : {}) };
            const same = Object.entries(b.same ?? {});
            if (!allRefs(b.take) || !allRefs(b.skip) || same.some(([k, v]) => !isRef(k) || !['same', 'other', 'later'].includes(v))) return null;
            return {
                file: b.file, base: b.base, take: [...b.take], ...(same.length ? { same: Object.fromEntries(same) } : {}), ...some('skip', b.skip),
                ...(b.auto ? { auto: true } : {}), ...(b.review ? { review: true } : {}),
            };
        }
        case 'undo': return isRef(the<'undo'>().result) ? { result: the<'undo'>().result } : null;
        default: return null;
    }
}

const READ: { [A in HandoverAction]: (body: unknown) => HandoverReplies[A] | null } = {
    hand: sanitizeHandoverStarted, again: sanitizeHandoverStarted, open: sanitizeHandoverStarted, return: sanitizeHandoverStarted,
    'take-back': sanitizeHandoverMoved, 'hand-again': sanitizeHandoverMoved, snooze: sanitizeHandoverMoved,
    reveal: b => (handoverRec(b)?.shown === true ? true : null),
    accept: b => sanitizeHandoverAccepted(b) ?? sanitizeHandoverStarted(b) ?? (sanitizeHandoverReview(b)?.auto ? { auto: true as const } : null),
    undo: sanitizeHandoverUndone,
};

const LARGE: ReadonlySet<HandoverAction> = new Set(['hand', 'again', 'return', 'accept']);

/**
 * A person's action. `askId` (newHandoverAsk) is the caller's: after `network` or `replay` the same action goes again
 * with the same one. Never throws. Without a target `unpaired`, nothing sent; one that is only the computer's is not
 * sent from a device.
 */
export async function postHandover<A extends HandoverAction>(target: DecideTarget | null | undefined, action: A, askId: string, body: HandoverBodies[A],
    opts: { timeoutMs?: number } = {}): Promise<HandoverAnswer<HandoverReplies[A]>> {
    if (!target || !target.base || (target.mode === 'here' && !target.researchId)) return refuse('unpaired');
    if (target.mode === 'device' && !HANDOVER_DEVICE_ACTIONS.has(action)) return refuse('device.computer-only');
    const fields = handoverBody(action, body);
    if (!fields || !/^[0-9a-f-]{36}$/i.test(askId)) return wrong();
    const payload = { ask: askId, ...fields };
    if (new TextEncoder().encode(JSON.stringify(payload)).length > (LARGE.has(action) ? LARGE_BODY : SMALL_BODY)) return wrong();
    const timeoutMs = opts.timeoutMs ?? HANDOVER_ACTION_MS;
    // A device's own gateway seals what goes through it.
    if (target.mode === 'device') return post(`${target.base}/device/handover/${action}`, payload, READ[action], { timeoutMs });
    const r = await hereTunnel(target.base, target.researchId, { m: 'POST', p: `device/handover/${action}`, b: payload }, { timeoutMs });
    if (r.ok) return answered<HandoverReplies[A]>(r.status, r.json, READ[action]);
    return refuse(r.code === 'unpaired' || r.code === 'replay' || r.code === 'network' ? r.code : r.code === 'large' ? 'handover.body' : 'unknown', r.status);
}
