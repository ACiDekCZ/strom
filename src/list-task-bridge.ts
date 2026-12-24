/**
 * A list of people from the agent through the research's bridge (spec 190, the research's answer of 17 Dec 2026,
 * feature `lists.agent`): `POST <token>/lists/task` makes a new list from a brief in words (`{name, request,
 * alert?}`) or adds to a fixed list of the tree (`{list, request?}`; without `request` its stored brief holds).
 *
 * The new list is never made here first: it comes with the research's next `tree.ged` (its id in the answer). A list
 * the research does not know yet (made in the app since the last sync) gets 404 `list.unknown`: the tree is sent
 * (`sendTree`) and the task asked once more, the person sees nothing of it. Never throws.
 */

import type { PersonListAlert } from './types.js';
import { withAppVersion } from './research-link.js';
import { LIST_REQUEST_MAX, cleanListRequestText, sanitizePersonListAlert } from './person-lists-data.js';

/** How long the write may take (the research commits the brief and its task). */
export const LIST_TASK_TIMEOUT_MS = 30_000;
/** The wait before the next try when a busy research says none (`Retry-After` missing), and the longest one taken. */
export const LIST_TASK_RETRY_DEFAULT_S = 30;
export const LIST_TASK_RETRY_MAX_S = 600;

/**
 * Why the research did not take the task (§4):
 * - `list.exists` a list of that name is in the tree; `list.request` the brief is missing or over 2 000 characters;
 * - `list.auto` the list is automatic now; `list.kind` a list of houses or files (spec 191: 409, `params: {list, of}`); `list.agent` an archive or a research waiting for an agent;
 * - `list.large` the list is too large for the agent's work; `research.busy` (with `retryAfter`, seconds);
 * - `lists.task` a device (only the computer with the research gives the task); `list.unknown` the research does not
 *   know the list (left after the one more try);
 * - `net` no answer (or none in time); `other` any other refusal (`list.body`, `list.name`, `list.session`, …: its
 *   code and the research's sentence in `code`, `text`).
 */
export type ListTaskErrorCode =
    | 'list.exists' | 'list.request' | 'list.auto' | 'list.agent' | 'list.large' | 'research.busy' | 'lists.task'
    | 'list.unknown' | 'list.kind' | 'net' | 'other';

const KNOWN_CODES: readonly ListTaskErrorCode[] = [
    'list.exists', 'list.request', 'list.auto', 'list.agent', 'list.large', 'research.busy', 'lists.task', 'list.unknown', 'list.kind',
];

export interface ListTaskError {
    kind: ListTaskErrorCode;
    /** The HTTP status (0: no answer). */
    status: number;
    /** The research's own code ('' when none, `down` for no answer). */
    code: string;
    /** The research's sentence (its language; '' = none said). */
    text: string;
    /** `research.busy`: seconds until the next try (Retry-After, else LIST_TASK_RETRY_DEFAULT_S). */
    retryAfter?: number;
}

export type ListTaskResult<T> = { ok: true; value: T } | { ok: false; error: ListTaskError };

/** The task given: the list's id (a new one's as the research made it), the task, `again` the list's open task only updated, `made` the list made by the research. */
export interface ListTaskGiven {
    list: string;
    task: string;
    again: boolean;
    made: boolean;
    /** The research's head after the write and the one before it (the tree in step with its own write). */
    head?: string;
    parent?: string;
}

/** A new list from a brief, or a task for a fixed list of the tree (without `request`: its stored brief). */
export type ListTaskRequest =
    | { name: string; request: string; alert?: PersonListAlert }
    | { list: string; request?: string };

export interface ListTaskOptions {
    /** Sends the tree to the research (POST /sync, as "Send to the research"); after it the task is asked once more. */
    sendTree?: () => Promise<unknown>;
}

/** One answer of the bridge: its status, body and `Retry-After`; null: none (not reached, or not in time). */
export type ListTaskAnswer = { status: number; body: unknown; retryAfter?: string | null } | null;

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
const TASK_REF = /^T\d{1,9}$/;
const HEAD = /^[0-9a-f]{7,64}$/;

async function ask(url: string, body: unknown): Promise<ListTaskAnswer> {
    if (typeof fetch !== 'function') return null;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), LIST_TASK_TIMEOUT_MS) : null;
    try {
        const res = await fetch(withAppVersion(url), {
            mode: 'cors', credentials: 'omit', cache: 'no-store', method: 'POST',
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl?.signal,
        });
        let parsed: unknown = null;
        try { parsed = await res.json(); } catch { parsed = null; }
        return { status: res.status, body: parsed, retryAfter: res.headers?.get?.('Retry-After') ?? null };
    } catch {
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/** Seconds of a `Retry-After` (seconds or an HTTP date), else of the body's `retryAfter`; the default when neither. */
function retrySeconds(header: string | null | undefined, body: Record<string, unknown>, now: number): number {
    let s = NaN;
    const h = header?.trim();
    if (h && /^\d{1,6}$/.test(h)) s = Number(h);
    else if (h && !Number.isNaN(Date.parse(h))) s = Math.ceil((Date.parse(h) - now) / 1000);
    if (!Number.isFinite(s) && typeof body.retryAfter === 'number') s = body.retryAfter;
    if (!Number.isFinite(s)) return LIST_TASK_RETRY_DEFAULT_S;
    return Math.max(1, Math.min(LIST_TASK_RETRY_MAX_S, Math.round(s)));
}

/** A refusal as the research says it (no answer: `net`). */
export function listTaskErrorOf(a: ListTaskAnswer, now: number = Date.now()): ListTaskError {
    if (!a) return { kind: 'net', status: 0, code: 'down', text: '' };
    const b = asRecord(a.body) ?? {};
    const code = typeof b.code === 'string' && /^[a-z0-9.-]{1,40}$/.test(b.code) ? b.code
        : typeof b.error === 'string' && /^[a-z0-9.-]{1,40}$/.test(b.error) ? b.error : '';
    const text = typeof b.text === 'string' ? b.text.trim().slice(0, 400) : '';
    // A busy research without its code still says so by its status.
    const kind: ListTaskErrorCode = (KNOWN_CODES as readonly string[]).includes(code) ? code as ListTaskErrorCode
        : !code && a.status === 503 ? 'research.busy' : 'other';
    return {
        kind, status: a.status, code, text,
        ...(kind === 'research.busy' ? { retryAfter: retrySeconds(a.retryAfter, b, now) } : {}),
    };
}

const bad = (kind: ListTaskErrorCode = 'other', code = 'list.body'): ListTaskResult<never> =>
    ({ ok: false, error: { kind, status: 0, code, text: '' } });

/**
 * The body of `POST /lists/task` (null: nothing to send): a new list's name trimmed, the brief as kept
 * (cleanListRequestText), its highlight as the app keeps it; an existing list's id with its new brief, or none.
 * A brief over 2 000 characters is not cut here: `list.request` (checked before, never sent).
 */
export function listTaskBody(req: ListTaskRequest): { body: Record<string, unknown> } | { refused: ListTaskErrorCode } | null {
    const raw = 'request' in req && typeof req.request === 'string' ? req.request.normalize('NFC').replace(/\r\n?/g, '\n').trim() : undefined;
    if (raw !== undefined && raw.length > LIST_REQUEST_MAX) return { refused: 'list.request' };
    const request = raw === undefined ? undefined : cleanListRequestText(raw);
    if ('name' in req) {
        const name = typeof req.name === 'string' ? req.name.trim() : '';
        if (!name) return null;
        if (!request) return { refused: 'list.request' };
        const alert = req.alert ? sanitizePersonListAlert(req.alert) : null;
        return { body: { name, request, ...(alert ? { alert } : {}) } };
    }
    const list = typeof req.list === 'string' ? req.list.trim() : '';
    if (!list) return null;
    if (raw !== undefined && !request) return { refused: 'list.request' };
    return { body: { list, ...(request ? { request } : {}) } };
}

/** The answer of a task given, typed; null: not such an answer. */
export function parseListTaskGiven(raw: unknown): ListTaskGiven | null {
    const r = asRecord(raw);
    const list = typeof r?.list === 'string' ? r.list.trim() : '';
    const task = typeof r?.task === 'string' ? r.task.trim() : '';
    if (!r || !list || list.length > 200 || !TASK_REF.test(task)) return null;
    const head = typeof r.head === 'string' && HEAD.test(r.head.trim()) ? r.head.trim() : undefined;
    const parent = typeof r.parent === 'string' && HEAD.test(r.parent.trim()) ? r.parent.trim() : undefined;
    return { list, task, again: r.again === true, made: r.made === true, ...(head ? { head } : {}), ...(parent ? { parent } : {}) };
}

/**
 * Give a list's task (`POST <base>/lists/task`). Sent once (it starts the agent's work); only `list.unknown` sends the
 * tree (`opts.sendTree`) and asks once more, quietly.
 */
export async function createListTask(base: string, req: ListTaskRequest, opts: ListTaskOptions = {}): Promise<ListTaskResult<ListTaskGiven>> {
    const made = listTaskBody(req);
    if (!base || !made) return bad();
    if ('refused' in made) return bad(made.refused, made.refused);
    const url = `${base}/lists/task`;
    let a = await ask(url, made.body);
    if (a && a.status === 404 && listTaskErrorOf(a).kind === 'list.unknown' && opts.sendTree) {
        // A list only the app knows yet: the tree first, then the task once more (§4, the person sees nothing).
        try { await opts.sendTree(); } catch { /* the second answer says what holds */ }
        a = await ask(url, made.body);
    }
    if (!a || a.status < 200 || a.status >= 300) return { ok: false, error: listTaskErrorOf(a) };
    const given = parseListTaskGiven(a.body);
    return given ? { ok: true, value: given } : bad();
}
