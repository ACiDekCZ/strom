/**
 * A task handed over to another person or to one's own other computer (spec
 * 201): the shapes of everything the research's bridge says about it, and the
 * checks of what came. The one place of these shapes (the agreement:
 * docs/ZADANI_VYZKUM_predani-ukolu-aplikace.md, § below are its sections); the
 * requests are in task-handover-bridge.ts, the file itself is told by
 * task-handover-file.ts. No DOM, no texts of the app.
 *
 * What comes from the bridge is untrusted, and a part of it is another
 * person's text: it is data only — of a bounded length, without control and
 * direction characters, plain text (put on the page as text, never as HTML).
 * A field this version does not know is skipped, a missing one means "none",
 * an unknown kind is `other`. Whatever decides what may be sent or written is
 * read strictly: nothing unknown ever counts as a permission.
 */

import {
    researchDirectionRef, researchLinkScheme, researchPersonRef, researchTaskRef, researchVersion,
} from './research-link.js';
import { normalizeSha256 } from './sha256.js';
import type { ResearchHypothesis } from './types.js';
import { clipText, graphemes } from './text-clip.js';

// ==================== WHAT THE RESEARCH CAN (§2.1) ====================

/** `/status.features`: the whole of handing over one task. */
export const HANDOVER_FEATURE = 'task.handover';
/** `/status.features`: several tasks and a line in one file (§2.13). */
export const HANDOVER_MANY_FEATURE = 'task.handover.many';
/** `/status.features`: the agent looks at a result (§2.10). */
export const HANDOVER_REVIEW_FEATURE = 'task.handover.review';
/** `/status.features`: who decides about a result (§2.11). */
export const HANDOVER_DECIDE_FEATURE = 'task.handover.decide';
/** `/status.features`: what a device of the home network may (§5). */
export const HANDOVER_DEVICE_FEATURE = 'task.handover.device';

export interface HandoverCan { one: boolean; many: boolean; review: boolean; decide: boolean }

/** What of the handover is offered; without `task.handover` (an older research) nothing, on a device only with its own feature. */
export function handoverCan(features: readonly string[] | null | undefined, device = false): HandoverCan {
    const has = (f: string): boolean => !!features?.includes(f);
    const one = has(HANDOVER_FEATURE) && (!device || has(HANDOVER_DEVICE_FEATURE));
    return { one, many: one && has(HANDOVER_MANY_FEATURE), review: one && has(HANDOVER_REVIEW_FEATURE), decide: one && has(HANDOVER_DECIDE_FEATURE) };
}

/** A person's actions, sent sealed only (§3). */
export const HANDOVER_ACTIONS = ['hand', 'again', 'take-back', 'hand-again', 'snooze', 'reveal', 'open', 'return', 'accept', 'undo'] as const;
export type HandoverAction = typeof HANDOVER_ACTIONS[number];
/** Those a device may (§5); the others are the computer's. */
export const HANDOVER_DEVICE_ACTIONS: ReadonlySet<HandoverAction> = new Set(['accept', 'undo', 'take-back', 'hand-again', 'snooze']);

// ==================== BOUNDS ====================

/** The largest file with a task or a result (§6). */
export const HANDOVER_FILE_MAX = 1024 * 1024 * 1024;
/** The most tasks of one file (§2.13). */
export const HANDOVER_TASKS_MAX = 200;
/** What is left to do, said with an unfinished result (§2.7). */
export const HANDOVER_LEFT_MAX = 2000;
/** Another person's text in an overview (§6). */
const FOREIGN_MAX = 4000;
/** The agent's reason (§2.10). */
const REASON_MAX = 240;
/** A text about to leave, shown whole: only an extreme one is cut. */
const LEAVING_MAX = 200_000;
const NAME_MAX = 120;
const TITLE_MAX = 300;
const LIST_MAX = 5000;

// ==================== READING ====================

type Rec = Record<string, unknown>;

export function handoverRec(value: unknown): Rec | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Rec : null;
}
const rec = handoverRec;

/** Control characters, line and paragraph separators, and those that turn the direction of the text around them. */
// eslint-disable-next-line no-control-regex
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g;

/** The start of a text of at most `max` UTF-16 units; a character as a person sees it is never torn apart. */
export function clipForeign(text: string, max: number): string {
    if (text.length <= max) return text;
    let length = 0;
    for (const g of graphemes(text.slice(0, max + 64))) {
        if (length + g.length > max) break;
        length += g.length;
    }
    // A single "character" longer than the whole room: at least never half of a pair.
    return length > 0 ? text.slice(0, length) : clipText(text, max);
}

/** One line: every run of white space and unseen characters one space; cut with "…". */
function line(value: unknown, max = TITLE_MAX): string {
    if (typeof value !== 'string') return '';
    const flat = value.replace(UNSEEN, ' ').replace(/\s+/g, ' ').trim();
    return flat.length <= max ? flat : `${clipForeign(flat, max - 1).trimEnd()}…`;
}

/** A longer text with its line ends; `cut`: not whole (here, or already by the research). */
export interface ForeignText { text: string; cut?: true }

/** Same length as it came (a range in it still fits): only the unseen characters are spaces. */
function sameLength(value: string): string {
    return value.replace(UNSEEN, c => (c === '\n' || c === '\t' ? c : ' '));
}

function block(value: unknown, max: number, cutBefore = false): ForeignText | null {
    if (typeof value !== 'string') return null;
    const clean = sameLength(value.replace(/\r\n?/g, '\n')).trim();
    if (!clean) return null;
    const text = clipForeign(clean, max);
    return { text, ...(cutBefore || text.length < clean.length ? { cut: true as const } : {}) };
}

function count(value: unknown): number | null {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** The counts said, by name; one not said (or not a count) is not there. */
function counts<K extends string>(value: unknown, keys: readonly K[]): Partial<Record<K, number>> {
    const r = rec(value);
    const out: Partial<Record<K, number>> = {};
    for (const k of keys) {
        const n = r ? count(r[k]) : null;
        if (n !== null) out[k] = n;
    }
    return out;
}

/** The good items of a list, each once by `id`, at most `max`; `bad`: how many could not be read. */
function list<T>(value: unknown, read: (r: Rec) => T | null, id?: (item: T) => string, max = LIST_MAX): { items: T[]; bad: number } {
    const items: T[] = [];
    const seen = new Set<string>();
    let bad = 0;
    for (const raw of Array.isArray(value) ? value : []) {
        const r = rec(raw);
        const item = items.length < max && r ? read(r) : null;
        const key = item && id ? id(item) : null;
        if (!item || (key !== null && seen.has(key))) { bad++; continue; }
        if (key !== null) seen.add(key);
        items.push(item);
    }
    return { items, bad };
}

/** A moment ("2026-12-26T18:04:00Z") that exists, else ''. */
function moment(value: unknown): string {
    return typeof value === 'string' && value.length <= 40 && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value)) ? value : '';
}

/** A day ("2026-12-24") that exists, else ''. */
function day(value: unknown): string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
    const t = Date.parse(`${value}T12:00:00Z`);
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value ? value : '';
}

const oneOf = <T extends string>(value: unknown, known: readonly T[]): T | null => (known as readonly unknown[]).includes(value) ? value as T : null;

/** A plain id or a key of the bridge, only compared and sent back. */
function token(value: unknown): string {
    return typeof value === 'string' && /^[A-Za-z0-9][\w.:-]{0,127}$/.test(value) ? value : '';
}

/** A code of the bridge ("task.hand-state.doing"), or ''. */
export function handoverCodeText(value: unknown): string {
    return typeof value === 'string' && /^[a-z][a-z0-9.-]{0,79}$/i.test(value) ? value : '';
}

/** The host of an archive, shown as text. */
const host = (value: unknown): string => typeof value === 'string' && /^[a-z0-9.-]{1,253}$/i.test(value) ? value : '';

const taskRefs = (value: unknown): string[] => {
    const out: string[] = [];
    for (const v of Array.isArray(value) ? value : []) {
        const t = researchTaskRef(v);
        if (t && !out.includes(t) && out.length < HANDOVER_TASKS_MAX) out.push(t);
    }
    return out;
};

// ==================== SHARED PIECES ====================

/** A person of the research; `id` null: not there yet (it only comes with the file). */
export interface HandoverPerson { id: string | null; name: string; born?: string; died?: string }

function person(value: unknown): HandoverPerson | null {
    const r = rec(value);
    if (!r) return null;
    const id = researchPersonRef(r.id);
    const name = line(r.name, NAME_MAX);
    if (!id && !name) return null;
    const born = line(r.born, 40);
    const died = line(r.died, 40);
    return { id, name, ...(born ? { born } : {}), ...(died ? { died } : {}) };
}

export interface HandoverSource { title: string; page?: string }

function source(value: unknown): HandoverSource | null {
    const r = rec(value);
    const title = line(r?.title);
    const page = line(r?.page, 80);
    return r && title ? { title, ...(page ? { page } : {}) } : null;
}

export type HandoverTo = 'person' | 'computer';
const TO: readonly HandoverTo[] = ['person', 'computer'];

/** Whom a result is from; a kind not said is another person's (their result is never written without a look). */
export interface HandoverFrom { name: string; kind: HandoverTo }

function from(value: unknown): HandoverFrom {
    const r = rec(value);
    return { name: line(r?.name, NAME_MAX), kind: r?.kind === 'computer' ? 'computer' : 'person' };
}

/** A task: `what` in another person's words where it came with a file. */
export interface HandoverTask { id: string; what: string }

function task(value: unknown): HandoverTask | null {
    const r = rec(value);
    const id = researchTaskRef(r?.id);
    return r && id ? { id, what: line(r.what, 600) } : null;
}

// ==================== WORK ON THE WAY (§2.3) ====================

export type HandoverJobKind = 'hand' | 'return' | 'open' | 'accept' | 'other';
export type HandoverJobState = 'running' | 'done' | 'failed' | 'cancelled';
export type HandoverPhase = 'reading' | 'scans' | 'saving' | 'written';

export interface HandoverJob {
    id: string;
    kind: HandoverJobKind;
    tasks: string[];
    state: HandoverJobState;
    phase?: HandoverPhase;
    done?: number;
    total?: number;
    /** It can still be cancelled (it runs and is not being saved yet). */
    cancel: boolean;
    /** The file made; `folder` only as a name; `here`: it is still there. */
    file?: { name: string; bytes?: number; folder: string; place?: 'desktop' | 'home'; here: boolean };
    /** The research made of a task (kind `open`). */
    research?: { id: string; name: string; already: boolean };
    handover?: string;
    /** The result made (kind `return`), for showing its file in the folder. */
    result?: string;
    /** The task's name exactly as it left in the file (nobody living in it); absent: the research does not say. */
    whatOut?: string;
    /** The same of each of several tasks. */
    whatOuts?: { id: string; whatOut: string }[];
    /** Why it failed. */
    refusal?: HandoverRefused;
}

function fileOf(value: unknown): HandoverJob['file'] | null {
    const r = rec(value);
    const name = line(r?.name, 255);
    if (!r || !name) return null;
    const bytes = count(r.bytes);
    const place = oneOf(r.place, ['desktop', 'home'] as const);
    // A path never comes (§0.7); were it to, only its last part is kept.
    return { name: name.split(/[\\/]/).pop()!, ...(bytes !== null ? { bytes } : {}), folder: line(r.folder, 120).split(/[\\/]/).pop()!, ...(place ? { place } : {}), here: r.here === true };
}

export function sanitizeHandoverJob(value: unknown): HandoverJob | null {
    const r = rec(value);
    const id = token(r?.id);
    const state = oneOf(r?.state, ['running', 'done', 'failed', 'cancelled'] as const);
    if (!r || !id || !state) return null;
    const phase = oneOf(r.phase, ['reading', 'scans', 'saving', 'written'] as const);
    const done = count(r.done);
    const total = count(r.total);
    const file = fileOf(r.file);
    const research = rec(r.research);
    const researchId = token(research?.id);
    const handover = token(r.handover);
    const result = token(r.result);
    const whatOut = line(r.whatOut, 600);
    const whatOuts = list(r.whatOuts, w => {
        const task = researchTaskRef(w.id);
        const out = line(w.whatOut, 600);
        return task && out ? { id: task, whatOut: out } : null;
    }, w => w.id, HANDOVER_TASKS_MAX).items;
    return {
        id, kind: oneOf(r.kind, ['hand', 'return', 'open', 'accept'] as const) ?? 'other', tasks: taskRefs(r.tasks), state,
        ...(phase ? { phase } : {}),
        ...(total !== null ? { total, done: Math.min(done ?? 0, total) } : {}),
        cancel: state === 'running' && r.cancel !== false && r.kind !== 'accept' && phase !== 'saving' && phase !== 'written',
        ...(file ? { file } : {}),
        ...(researchId ? { research: { id: researchId, name: line(research!.name, NAME_MAX), already: research!.already === true } } : {}),
        ...(handover ? { handover } : {}),
        ...(result ? { result } : {}),
        ...(whatOut ? { whatOut } : {}),
        ...(whatOuts.length ? { whatOuts } : {}),
        ...(state === 'failed' ? { refusal: handoverRefused(0, r) } : {}),
    };
}

/** The answer of a request that starts a work: `{job}`. */
export function sanitizeHandoverStarted(value: unknown): { job: string } | null {
    const job = token(rec(value)?.job);
    return job ? { job } : null;
}

// ==================== /status (§2.1, §2.12, §2.13) ====================

export type HandoverDecide = 'human' | 'agent';
/** Who decides about a result: from one's own computer, from another person (section 13, question 5: where the research keeps it, and that it does not travel). */
export interface HandoverDecides { own: HandoverDecide; other: HandoverDecide }

/** Anything but a clear `agent` is the person. */
export function sanitizeHandoverDecides(value: unknown): HandoverDecides {
    const r = rec(value);
    return { own: r?.own === 'agent' ? 'agent' : 'human', other: r?.other === 'agent' ? 'agent' : 'human' };
}

/** `waiting[].handed`: more about a task handed over than TaskHanded (research-link.ts) says. */
export interface HandedMore {
    to: string;
    kind: HandoverTo;
    since: string;
    results: number;
    /** 30 days without a result: time to remind of it. */
    remind: boolean;
    /** The tasks of one file share it. */
    handover?: string;
    /** The task's name exactly as it left in the file (HandoverJob.whatOut). */
    whatOut?: string;
    /** The research's name as it left in the file; absent: the research does not say (today's name never stands in for it). */
    fromName?: string;
    group?: { tasks: number; returned: number; lastResultAt?: string };
    /** Its result put aside, looked at by the agent (`file`: the way to its overview). */
    review?: HandedReview;
}

/** `waiting[].handed.review`: the agent's look at a result that was not accepted yet, as the research says it. */
export interface HandedReview { file: string; state: 'queued' | 'running' | 'done' | 'failed' | 'stopped'; auto: boolean; done: number; total: number }

function handedReview(value: unknown): HandedReview | null {
    const r = rec(value);
    const file = normalizeSha256(r?.file);
    const state = oneOf(r?.state, ['queued', 'running', 'done', 'failed', 'stopped'] as const);
    if (!r || !file || !state) return null;
    const total = count(r.total) ?? 0;
    return { file, state, auto: r.auto === true, done: Math.min(count(r.done) ?? 0, total), total };
}

export function sanitizeHandedMore(value: unknown): HandedMore | null {
    const r = rec(value);
    if (!r) return null;
    const handover = token(r.handover);
    const g = rec(r.group);
    const tasks = count(g?.tasks);
    const last = moment(g?.lastResultAt);
    const whatOut = line(r.whatOut, 600);
    const fromName = line(r.fromName, NAME_MAX);
    const review = handedReview(r.review);
    return {
        to: line(r.to, NAME_MAX), kind: oneOf(r.kind, TO) ?? 'person', since: day(r.since), results: count(r.results) ?? 0, remind: r.remind === true,
        ...(handover ? { handover } : {}),
        ...(whatOut ? { whatOut } : {}),
        ...(fromName ? { fromName } : {}),
        ...(tasks ? { group: { tasks, returned: Math.min(count(g!.returned) ?? 0, tasks), ...(last ? { lastResultAt: last } : {}) } } : {}),
        ...(review ? { review } : {}),
    };
}

/**
 * What is left to do as the research says it. A lone dash is how its agent says "nothing" when a session closes
 * (`--next -`): never words of what is left, which an unfinished result cannot go without.
 */
function leftSaid(raw: unknown): ForeignText | undefined {
    const left = block(raw, HANDOVER_LEFT_MAX);
    return left && !/^[-\u2013\u2014]$/u.test(left.text.trim()) ? left : undefined;
}

/** `queue[].result`: the last result taken over of a task that came back unfinished; `left` in the other person's words. */
export interface HandoverQueueResult { n: number; from: string; at: string; left?: ForeignText }

export function sanitizeHandoverQueueResult(value: unknown): HandoverQueueResult | null {
    const r = rec(value);
    const n = count(r?.n);
    if (!r || !n) return null;
    const left = leftSaid(r.left);
    return { n, from: line(r.from, NAME_MAX), at: moment(r.at), ...(left ? { left } : {}) };
}

/** What waits for a person: a possible same person (decided as its hypothesis; section 13, question 2: "other" is not asked again), a result not decided whole. */
export type HandoverAsk =
    | { id: string; kind: 'same'; hypothesis: string; from: HandoverFrom; task?: string; person: HandoverPerson; other: HandoverPerson }
    | { id: string; kind: 'result-left'; result: string; from: HandoverFrom; items: number; file?: string;
        /** The tasks of the result; empty: an older research names none. */ tasks: string[] };

export function sanitizeHandoverAsk(value: unknown): HandoverAsk | null {
    const r = rec(value);
    const id = token(r?.id);
    if (!r || !id) return null;
    if (r.kind === 'same') {
        const hypothesis = typeof r.hypothesis === 'string' && /^H\d{1,9}$/.test(r.hypothesis) ? r.hypothesis : '';
        const a = person(r.person);
        const b = person(r.other);
        const t = researchTaskRef(r.task);
        return hypothesis && a && b ? { id, kind: 'same', hypothesis, from: from(r.from), ...(t ? { task: t } : {}), person: a, other: b } : null;
    }
    if (r.kind === 'result-left') {
        const result = token(r.result);
        const items = count(r.items);
        const file = normalizeSha256(r.file);
        const one = researchTaskRef(r.task);
        const tasks = taskRefs(r.tasks);
        return result && items ? { id, kind: 'result-left', result, from: from(r.from), items, ...(file ? { file } : {}), tasks: tasks.length ? tasks : one ? [one] : [] } : null;
    }
    return null;
}

/** The version of its hypothesis that joins just these two people into one; null: the tree does not say it (nothing is guessed). */
export function samePersonVariant(h: ResearchHypothesis | undefined, a: { person: HandoverPerson; other: HandoverPerson }): string | null {
    const ids = [a.person.id, a.other.id];
    return h?.variants?.find(v => [...v.links, ...(v.inTree ?? [])].some(l => l.kind === 'same' && l.persons.length === 2 && ids.every(id => !!id && l.persons.includes(id))))?.id ?? null;
}

/** `/status.handover.from`: this research was made of a task from somebody. */
export interface HandoverRecipient {
    /** The sender's name; '' when the file carries none (section 13, question of the sender's name). */
    name: string;
    since: string;
    /** `begun`: beside `working`, worked on and not finished, nobody at it now. */
    tasks: (HandoverTask & { state?: 'open' | 'working' | 'done' | 'returned'; begun?: true; returnedIn?: HandoverReturnedIn })[];
    archives: number;
    started: boolean;
    working: boolean;
    found: Partial<Record<'sources' | 'facts' | 'searches', number>>;
    returned?: HandoverReturnedIn;
    changedSince: boolean;
    left?: ForeignText;
}

/** A result given back; `finished` false: as unfinished, not said: not known. */
export interface HandoverReturnedIn { n: number; at: string; finished?: boolean }

function returnedOf(value: unknown): HandoverReturnedIn | null {
    const r = rec(value);
    const n = count(r?.n);
    return r && n ? { n, at: moment(r.at), ...(typeof r.finished === 'boolean' ? { finished: r.finished } : {}) } : null;
}

export function sanitizeHandoverRecipient(value: unknown): HandoverRecipient | null {
    const r = rec(value);
    if (!r) return null;
    const tasks = list(Array.isArray(r.tasks) ? r.tasks : [r.task], t => {
        const base = task(t);
        const state = oneOf(t.state, ['open', 'working', 'done', 'returned'] as const);
        const returnedIn = returnedOf(t.returnedIn);
        return base && { ...base, ...(state ? { state } : {}), ...(t.begun === true ? { begun: true as const } : {}), ...(returnedIn ? { returnedIn } : {}) };
    }, t => t.id, HANDOVER_TASKS_MAX).items;
    if (tasks.length === 0) return null;
    const returned = returnedOf(r.returned);
    const left = leftSaid(r.left);
    return {
        name: line(r.name, NAME_MAX), since: day(r.since), tasks, archives: count(r.archives) ?? 0, started: r.started === true, working: r.working === true,
        found: counts(r.found, ['sources', 'facts', 'searches']), ...(returned ? { returned } : {}), changedSince: r.changedSince === true, ...(left ? { left } : {}),
    };
}

/** Everything of the handover in one `/status`; tasks by their id. */
export interface LiveHandover {
    /** The lowest version of the research that opens a file from here; '' not said. */
    strom: string;
    /** Where the research is got (goes to another person in the covering text); '' not said. */
    installUrl: string;
    decides: HandoverDecides;
    jobs: HandoverJob[];
    from?: HandoverRecipient;
    handed: Record<string, HandedMore>;
    results: Record<string, HandoverQueueResult>;
    asks: HandoverAsk[];
}

/** Only a page of the project's own web: the address goes into a text for somebody who does not know Strom. */
function installUrl(value: unknown): string {
    if (typeof value !== 'string' || value.length > 300) return '';
    try {
        const u = new URL(value);
        return u.protocol === 'https:' && !u.username && !u.password && !u.port && /(^|\.)stromapp\.info$/.test(u.hostname) ? u.href : '';
    } catch { return ''; }
}

/** The handover read from a whole raw `/status`; null without `task.handover` (an older research: everything as before). */
export function sanitizeLiveHandover(status: unknown): LiveHandover | null {
    const r = rec(status);
    if (!r || !Array.isArray(r.features) || !r.features.includes(HANDOVER_FEATURE)) return null;
    const h = rec(r.handover);
    const waiting = (Array.isArray(r.waiting) ? r.waiting : []).slice(0, LIST_MAX);
    const handed: Record<string, HandedMore> = {};
    for (const raw of waiting) {
        const w = rec(raw);
        const id = w?.kind === 'handed' ? researchTaskRef(w.id) : null;
        const more = id ? sanitizeHandedMore(w!.handed) : null;
        if (id && more) handed[id] = more;
    }
    const results: Record<string, HandoverQueueResult> = {};
    for (const raw of (Array.isArray(r.queue) ? r.queue : []).slice(0, LIST_MAX)) {
        const q = rec(raw);
        const id = researchTaskRef(q?.id);
        const result = id ? sanitizeHandoverQueueResult(q!.result) : null;
        if (id && result) results[id] = result;
    }
    const recipient = sanitizeHandoverRecipient(h?.from);
    return {
        strom: researchVersion(h?.strom), installUrl: installUrl(h?.installUrl), decides: sanitizeHandoverDecides(h?.decide),
        jobs: list(h?.jobs, sanitizeHandoverJob, j => j.id, 50).items, ...(recipient ? { from: recipient } : {}),
        handed, results, asks: list(waiting, sanitizeHandoverAsk, a => a.id).items,
    };
}

// ==================== BEFORE HANDING OVER (§2.2, §2.13) ====================

export interface HandoverScan {
    id: string;
    title: string;
    bytes?: number;
    in: boolean;
    /** Why it would stay home; `other`: a reason unknown here. */
    why?: 'family' | 'living' | 'archive' | 'other';
    /** How many people on it may be living. */
    living?: number;
    host?: string;
    /** It cannot be added from the app (an archive's restriction; also a reason unknown here). */
    locked: boolean;
}

/** One task cannot go: `code`, `params` as a refusal has them. */
export interface HandoverPreviewTask extends HandoverTask { can: boolean; bytes?: number; about: string[]; refusal?: HandoverRefused }

export interface HandoverOver { what: string; is: number; max: number; omit: ({ scan: string; bytes: number } | { task: string; bytes: number })[] }

export interface HandoverPreview {
    /** The number the app asked with; an older answer than the last one asked is thrown away. */
    seq: number | null;
    for: HandoverTo;
    tasks: HandoverPreviewTask[];
    can: boolean;
    /** With `can: false`. */
    refusal?: HandoverRefused;
    counts: Partial<Record<'full' | 'named' | 'livingBare' | 'sources' | 'searches' | 'books' | 'scans', number>>;
    bytes: number;
    limitBytes: number;
    scans: HandoverScan[];
    missing: number;
    texts: { total: number; unread: number };
    marks: Partial<Record<'names' | 'surnames' | 'phones', number>>;
    /** Whom the task is about and who may be living: not empty = `aboutLiving` is needed; in the file without a name (§14.1). */
    about: HandoverPerson[];
    fileName: string;
    shared?: Partial<Record<'people' | 'sources' | 'scans', number>>;
    over?: HandoverOver;
}

function overOf(value: unknown): HandoverOver | null {
    const r = rec(value);
    const is = count(r?.is);
    const max = count(r?.max);
    if (!r || is === null || max === null) return null;
    return {
        what: handoverCodeText(r.what) || 'bytes', is, max,
        omit: list(r.omit, o => {
            const bytes = count(o.bytes) ?? 0;
            const t = researchTaskRef(o.task);
            const s = token(o.scan);
            return t ? { task: t, bytes } : s ? { scan: s, bytes } : null;
        }).items,
    };
}

function scanOf(r: Rec): HandoverScan | null {
    const id = token(r.id);
    if (!id) return null;
    const bytes = count(r.bytes);
    const said = typeof r.why === 'string' && r.why !== '';
    const why = said ? oneOf(r.why, ['family', 'living', 'archive'] as const) ?? 'other' : null;
    const living = count(r.living);
    const at = host(r.host);
    return {
        id, title: line(r.title), ...(bytes !== null ? { bytes } : {}), in: r.in === true, ...(why ? { why } : {}),
        ...(living ? { living } : {}), ...(at ? { host: at } : {}), locked: r.locked === true || why === 'archive' || why === 'other',
    };
}

export function sanitizeHandoverPreview(value: unknown): HandoverPreview | null {
    const r = rec(value);
    if (!r) return null;
    const tasks = list(Array.isArray(r.tasks) ? r.tasks : [r.task], t => {
        const base = task(t);
        if (!base) return null;
        // One task: its `can` stands on the whole answer.
        const can = Array.isArray(r.tasks) ? t.can === true : r.can === true;
        const bytes = count(t.bytes);
        const about = (Array.isArray(t.about) ? t.about : []).map(researchPersonRef).filter((p): p is string => !!p);
        return { ...base, can, ...(bytes !== null ? { bytes } : {}), about, ...(!can && Array.isArray(r.tasks) ? { refusal: handoverRefused(0, t) } : {}) };
    }, t => t.id, HANDOVER_TASKS_MAX).items;
    const to = oneOf(r.for, TO);
    const bytes = count(r.bytes);
    // `can` of several is said by the tasks; one that can is enough.
    const can = Array.isArray(r.tasks) ? r.can !== false && tasks.some(t => t.can) : r.can === true;
    if (tasks.length === 0 || (can && (bytes === null || !to))) return null;
    const texts = rec(r.texts);
    const total = count(texts?.total) ?? 0;
    const over = overOf(r.over);
    return {
        seq: count(r.seq), for: to ?? 'person', tasks, can, ...(can ? {} : { refusal: handoverRefused(0, r) }),
        counts: counts(r.counts, ['full', 'named', 'livingBare', 'sources', 'searches', 'books', 'scans']),
        bytes: bytes ?? 0, limitBytes: count(r.limitBytes) || HANDOVER_FILE_MAX,
        scans: list(r.scans, scanOf, s => s.id).items, missing: count(r.missing) ?? 0,
        texts: { total, unread: Math.min(count(texts?.unread) ?? total, total) },
        marks: counts(r.marks, ['names', 'surnames', 'phones']),
        // One that cannot be read still asks for the confirmation: never left out.
        about: (Array.isArray(r.about) ? r.about : []).map(p => person(p) ?? { id: null, name: '' }),
        fileName: line(r.fileName, 255), ...(rec(r.shared) ? { shared: counts(r.shared, ['people', 'sources', 'scans']) } : {}), ...(over ? { over } : {}),
    };
}

/** A text as it would leave; `marks`: where a name or a phone may have stayed (UTF-16 units of `text`). */
export interface HandoverText {
    key: string;
    id: string;
    kind: string;
    on: string;
    text: string;
    cut?: true;
    read: boolean;
    /** The text can be left out. */
    drop: boolean;
    marks: { from: number; to: number; why: 'name' | 'surname' | 'phone' | 'other' }[];
}

/** `bad`: texts that leave but could not be read here — said, never passed over. */
export function sanitizeHandoverTexts(value: unknown): { texts: HandoverText[]; bad: number } | null {
    const r = rec(value);
    if (!r || !Array.isArray(r.texts)) return null;
    const { items, bad } = list(r.texts, t => {
        const key = token(t.key);
        if (!key || typeof t.text !== 'string') return null;
        // Exactly what leaves: not trimmed nor joined, so the marks fit.
        const whole = sameLength(t.text);
        const text = clipForeign(whole, LEAVING_MAX);
        const cut = text.length < whole.length;
        return {
            key, id: token(t.id), kind: handoverCodeText(t.kind) || 'other', on: line(t.on), text, ...(cut ? { cut: true as const } : {}),
            // What was not shown whole does not count as read.
            read: t.read === true && !cut, drop: t.drop === true,
            marks: list(t.marks, m => {
                const a = count(m.from);
                const b = count(m.to);
                return a !== null && b !== null && a < b && b <= text.length ? { from: a, to: b, why: oneOf(m.why, ['name', 'surname', 'phone'] as const) ?? 'other' as const } : null;
            }).items.sort((x, y) => x.from - y.from),
        };
    }, t => t.key);
    return { texts: items, bad };
}

/** The answer to the texts read: how many are not yet. */
export function sanitizeHandoverUnread(value: unknown): number | null {
    return count(rec(value)?.unread);
}

// ==================== HANDED OVER (§2.4) ====================

/** The answer to `take-back`, `hand-again`, `snooze`. */
export interface HandoverMoved { tasks: { id: string; state: string }[]; head: string; undo: boolean; until?: string }

const taskStates = (value: unknown): { id: string; state: string }[] => list(value, t => {
    const id = researchTaskRef(t.id);
    return id ? { id, state: handoverCodeText(t.state) } : null;
}, t => t.id, HANDOVER_TASKS_MAX).items;

export function sanitizeHandoverMoved(value: unknown): HandoverMoved | null {
    const r = rec(value);
    if (!r) return null;
    const tasks = taskStates(Array.isArray(r.tasks) ? r.tasks : [r.task]);
    const until = day(r.until);
    return tasks.length ? { tasks, head: token(r.head), undo: r.undo === true, ...(until ? { until } : {}) } : null;
}

// ==================== A FILE THAT CAME (§2.5) ====================

export interface HandoverFile {
    file: string;
    /** `other`: a kind this version does not know (nothing is offered with it). */
    kind: 'task' | 'result' | 'other';
    name: string;
    bytes?: number;
    from: string;
    since: string;
    tasks: (HandoverTask & { words?: ForeignText })[];
    counts: Partial<Record<'full' | 'named' | 'sources' | 'scans', number>>;
    leftOut: number;
    /** The same file is opened here already. */
    opened?: { id: string; name: string };
    /** A result: the research it belongs to; `here`: the one that was asked. */
    research?: { id: string; name: string; here: boolean };
}

export function sanitizeHandoverFile(value: unknown): HandoverFile | null {
    const r = rec(value);
    const file = normalizeSha256(r?.file);
    if (!r || !file) return null;
    const bytes = count(r.bytes);
    const opened = rec(r.opened);
    const openedId = token(opened?.id);
    const research = rec(r.research);
    return {
        file, kind: oneOf(r.kind, ['task', 'result'] as const) ?? 'other', name: line(r.name, 255), ...(bytes !== null ? { bytes } : {}),
        // The sender's name: section 13 leaves its field to the research; a plain text or `{name}`.
        from: typeof r.from === 'string' ? line(r.from, NAME_MAX) : line(rec(r.from)?.name, NAME_MAX), since: day(r.since),
        tasks: list(r.tasks, t => {
            const base = task(t);
            const words = block(t.words, FOREIGN_MAX, t.cut === true);
            return base && { ...base, ...(words ? { words } : {}) };
        }, t => t.id, HANDOVER_TASKS_MAX).items,
        counts: counts(r.counts, ['full', 'named', 'sources', 'scans']), leftOut: count(r.leftOut) ?? 0,
        ...(openedId ? { opened: { id: openedId, name: line(opened!.name, NAME_MAX) } } : {}),
        ...(research ? { research: { id: token(research.id), name: line(research.name, NAME_MAX), here: research.here === true } } : {}),
    };
}

// ==================== GIVING A RESULT BACK (§2.7) ====================

const RETURN_COUNTS = ['sources', 'scans', 'people', 'factsAdded', 'factsChanged', 'found', 'notFound', 'otherNew', 'otherChanged', 'removed', 'notes'] as const;
export type HandoverReturnCounts = Partial<Record<typeof RETURN_COUNTS[number], number>>;

/** Characters of the agent's summary shown before a result goes. */
const SUMMARY_MAX = 4000;

export interface HandoverReturnPreview {
    can: boolean;
    refusal?: HandoverRefused;
    n: number;
    prev?: { n: number; at: string };
    to: string;
    nothing: boolean;
    bytes: number;
    /** The print of what this preview says: sent back with the result, so that nothing unseen goes ('' not said). */
    state: string;
    /** How many who may be living are in the result; absent: not said. */
    living?: number;
    /** The agent's summary, in the file with the result. */
    summary?: ForeignText;
    counts: HandoverReturnCounts;
    /** What is new since the result before; absent: not known (section 13, question 4). */
    sincePrev?: HandoverReturnCounts;
    examples: { kind: string; id: string; title: string }[];
    stays: { id: string; why: 'archive' | 'other'; host?: string }[];
    /** Filled in from the agent's end of the work; the person decides. */
    done: boolean;
    left?: ForeignText;
    /** Several tasks: the same of each; empty when the research does not tell them apart. */
    tasks: { id: string; done: boolean; left?: ForeignText; /** The agent's summary of this task, in the file too. */ summary?: ForeignText }[];
}

export function sanitizeHandoverReturnPreview(value: unknown): HandoverReturnPreview | null {
    const r = rec(value);
    if (!r) return null;
    const n = count(r.n);
    const can = r.can !== false;
    if (can && !n) return null;
    const prev = returnedOf(r.prev);
    const left = leftSaid(r.left);
    const living = count(r.living);
    const summary = block(r.summary, SUMMARY_MAX);
    return {
        can, ...(can ? {} : { refusal: handoverRefused(0, r) }), n: n ?? 0, ...(prev ? { prev } : {}), to: line(r.to, NAME_MAX), nothing: r.nothing === true,
        bytes: count(r.bytes) ?? 0, state: token(r.state), ...(living !== null ? { living } : {}), ...(summary ? { summary } : {}), counts: counts(r.counts, RETURN_COUNTS), ...(rec(r.sincePrev) ? { sincePrev: counts(r.sincePrev, RETURN_COUNTS) } : {}),
        examples: list(r.examples, e => {
            const title = line(e.title);
            return title ? { kind: handoverCodeText(e.kind) || 'other', id: token(e.id), title } : null;
        }, undefined, 50).items,
        stays: list(r.stays, s => {
            const id = token(s.id);
            const at = host(s.host);
            return id ? { id, why: s.why === 'archive' ? 'archive' as const : 'other' as const, ...(at ? { host: at } : {}) } : null;
        }, s => s.id).items,
        done: r.done === true, ...(left ? { left } : {}),
        tasks: list(r.tasks, t => {
            const id = researchTaskRef(t.id);
            const rest = leftSaid(t.left);
            const said = block(t.summary, SUMMARY_MAX);
            return id && typeof t.done === 'boolean' ? { id, done: t.done, ...(rest ? { left: rest } : {}), ...(said ? { summary: said } : {}) } : null;
        }, t => t.id, HANDOVER_TASKS_MAX).items,
    };
}

// ==================== BEFORE TAKING A RESULT OVER (§2.8) ====================

/**
 * What every item of the plan has: its key (kept between reads of the same file; section 13, question 3: a print of the
 * research's own key), its tasks when there are several.
 */
interface PlanItem { key: string; tasks: string[] }

export interface PlanNew extends PlanItem {
    kind: string;
    title: string;
    person?: HandoverPerson;
    field?: string;
    value?: ForeignText;
    source?: HandoverSource;
    /** A scan of the file, read by itself. */
    scan?: string;
}
export interface PlanChange extends PlanItem {
    n?: number;
    /** `back`, `gone` only add a note, nothing is removed. */
    sort: 'change' | 'gone' | 'back' | 'task' | 'other';
    person?: HandoverPerson;
    /** What it is about when it is no person: a record or a task. */
    title?: string;
    field: string;
    /** Why the other person made it, in their words. */
    reason?: ForeignText;
    /** How certain it is changes too, or only that; the research's words. */
    status?: { now?: string; proposed: string };
    /** The other person joined the record into this one; here it only adds a note. */
    into?: HandoverPerson;
    now?: ForeignText;
    proposed?: ForeignText;
    source?: HandoverSource;
    scan?: string;
}
export interface PlanSame extends PlanItem { n?: number; tree: HandoverPerson; result: HandoverPerson; brings: Partial<Record<'facts' | 'sources', number>> }
export interface PlanConflict extends PlanItem { n?: number; why: 'both' | 'person' | 'other'; person?: HandoverPerson; title?: string; field: string; now?: ForeignText; proposed?: ForeignText }
export interface PlanLead extends PlanItem { title: string; why: string }
export interface PlanNote extends PlanItem { text: ForeignText; from: string }

export interface HandoverPlan {
    /** The plan's print: taking over says against which plan it was decided. */
    base: string;
    result: { id: string; n: number; done: boolean; from: HandoverFrom; at: string };
    /** `done`: how the result returns each of several; absent: not said. `told`: accepted with a result before already. */
    tasks: (HandoverTask & { state: 'handed' | 'open' | 'done' | 'dropped' | 'other'; done?: boolean; told?: true })[];
    counts: Partial<Record<'new' | 'changes' | 'same' | 'conflicts' | 'leads' | 'notes', number>>;
    new: PlanNew[];
    /** How many more new there are (read by `plan/new`). */
    newMore: number;
    changes: PlanChange[];
    same: PlanSame[];
    conflicts: PlanConflict[];
    leads: PlanLead[];
    notes: PlanNote[];
    /** This result is here already: only what was left then. */
    again?: { at: string };
    before?: { n: number; at: string; notTaken: number };
    leftOut: number;
    /** Items that could not be read here: said on the screen, a change among them is never taken. */
    bad: number;
}

function planItem(r: Rec): PlanItem | null {
    const key = token(r.key);
    return key ? { key, tasks: taskRefs(r.tasks) } : null;
}

/** The fields an item may have; each only when it can be read. */
function optional(r: Rec): { person?: HandoverPerson; source?: HandoverSource; scan?: string; n?: number } {
    const p = person(r.person);
    const s = source(r.source);
    const scan = token(r.scan);
    const n = count(r.n);
    return { ...(p ? { person: p } : {}), ...(s ? { source: s } : {}), ...(scan ? { scan } : {}), ...(n ? { n } : {}) };
}

function valueOf<K extends string>(r: Rec, key: K): Partial<Record<K, ForeignText>> {
    const v = block(r[key], FOREIGN_MAX, r.cut === true);
    return v ? { [key]: v } as Partial<Record<K, ForeignText>> : {};
}

function planNew(r: Rec): PlanNew | null {
    const item = planItem(r);
    const { n: _n, ...more } = optional(r);
    const field = handoverCodeText(r.field);
    const title = line(r.title);
    if (!item || (!title && !field && !more.person)) return null;
    return { ...item, kind: handoverCodeText(r.kind) || 'other', title, ...more, ...(field ? { field } : {}), ...valueOf(r, 'value') };
}

export function sanitizeHandoverPlan(value: unknown): HandoverPlan | null {
    const r = rec(value);
    const base = token(r?.base);
    const result = rec(r?.result);
    const resultId = token(result?.id);
    if (!r || !base || !result || !resultId) return null;
    const key = (i: PlanItem): string => i.key;
    const fresh = list(r.new, planNew, key);
    const changes = list(r.changes, (c): PlanChange | null => {
        const item = planItem(c);
        const { person: p, source: s, scan, n } = optional(c);
        const title = line(c.title);
        const reason = block(c.reason, FOREIGN_MAX);
        const status = rec(c.status);
        const proposed = line(status?.proposed, NAME_MAX);
        const was = line(status?.now, NAME_MAX);
        const into = person(c.into);
        return item && {
            ...item, ...(n ? { n } : {}), sort: oneOf(c.sort, ['change', 'gone', 'back', 'task'] as const) ?? 'other', ...(p ? { person: p } : {}), ...(title ? { title } : {}),
            field: handoverCodeText(c.field), ...(reason ? { reason } : {}), ...(proposed ? { status: { ...(was ? { now: was } : {}), proposed } } : {}), ...(into ? { into } : {}),
            ...valueOf(c, 'now'), ...valueOf(c, 'proposed'), ...(s ? { source: s } : {}), ...(scan ? { scan } : {}),
        };
    }, key);
    const same = list(r.same, (s): PlanSame | null => {
        const item = planItem(s);
        const tree = person(s.tree);
        const theirs = person(s.result);
        const { n } = optional(s);
        return item && tree?.id && theirs ? { ...item, ...(n ? { n } : {}), tree, result: theirs, brings: counts(s.brings, ['facts', 'sources']) } : null;
    }, key);
    const conflicts = list(r.conflicts, (c): PlanConflict | null => {
        const item = planItem(c);
        const { person: p, n } = optional(c);
        const title = line(c.title);
        return item && {
            ...item, ...(n ? { n } : {}), why: oneOf(c.why, ['both', 'person'] as const) ?? 'other', ...(p ? { person: p } : {}), ...(title ? { title } : {}),
            field: handoverCodeText(c.field), ...valueOf(c, 'now'), ...valueOf(c, 'proposed'),
        };
    }, key);
    const leads = list(r.leads, (l): PlanLead | null => {
        const item = planItem(l);
        const title = line(l.title);
        return item && title ? { ...item, title, why: handoverCodeText(l.why) } : null;
    }, key);
    const notes = list(r.notes, (n): PlanNote | null => {
        const item = planItem(n);
        const text = block(n.text, FOREIGN_MAX, n.cut === true);
        return item && text ? { ...item, text, from: line(n.from, NAME_MAX) } : null;
    }, key);
    const again = rec(r.again);
    const before = returnedOf(r.before);
    return {
        base,
        result: { id: resultId, n: count(result.n) ?? 0, done: result.done === true, from: from(result.from), at: moment(result.at) },
        tasks: list(r.tasks, t => {
            const b = task(t);
            return b && { ...b, state: oneOf(t.state, ['handed', 'open', 'done', 'dropped'] as const) ?? 'other' as const, ...(typeof t.done === 'boolean' ? { done: t.done } : {}), ...(t.told === true ? { told: true as const } : {}) };
        }, t => t.id, HANDOVER_TASKS_MAX).items,
        counts: counts(r.counts, ['new', 'changes', 'same', 'conflicts', 'leads', 'notes']),
        new: fresh.items, newMore: count(r.newMore) ?? 0, changes: changes.items, same: same.items, conflicts: conflicts.items, leads: leads.items, notes: notes.items,
        ...(again ? { again: { at: moment(again.at) } } : {}),
        ...(before ? { before: { ...before, notTaken: count(rec(r.before)!.notTaken) ?? 0 } } : {}),
        leftOut: count(r.leftOut) ?? 0,
        bad: [fresh, changes, same, conflicts, leads, notes].reduce((n, l) => n + l.bad, 0),
    };
}

/** More of the new (`plan/new?from=`); `next` null: the end. */
export function sanitizeHandoverPlanMore(value: unknown): { new: PlanNew[]; next: number | null; bad: number } | null {
    const r = rec(value);
    if (!r || !Array.isArray(r.new)) return null;
    const { items, bad } = list(r.new, planNew, i => i.key);
    return { new: items, next: count(r.next), bad };
}

// ==================== TAKEN OVER (§2.9, §2.12) ====================

export type HandoverWritten = Partial<Record<'new' | 'changes' | 'conflicts' | 'scans', number>>;
const writtenOf = (value: unknown): HandoverWritten => counts(value, ['new', 'changes', 'conflicts', 'scans']);

/** The answer to `accept`. */
export interface HandoverAccepted { result: string; written: HandoverWritten; left: number; tasks: { id: string; state: string }[]; head: string; undo: boolean }

export function sanitizeHandoverAccepted(value: unknown): HandoverAccepted | null {
    const r = rec(value);
    const result = token(r?.result);
    return r && result && rec(r.written)
        ? { result, written: writtenOf(r.written), left: count(r.left) ?? 0, tasks: taskStates(r.tasks), head: token(r.head), undo: r.undo === true } : null;
}

export type HandoverChoice = 'take' | 'skip' | 'same' | 'other' | 'later' | 'now' | 'proposed';
const CHOICES: readonly HandoverChoice[] = ['take', 'skip', 'same', 'other', 'later', 'now', 'proposed'];

export interface HandoverDecision {
    title: string;
    person?: HandoverPerson;
    choice: HandoverChoice | null;
    agentChoice?: HandoverChoice;
    by: HandoverDecide;
    reason?: ForeignText;
    source?: HandoverSource;
}

/** `GET handover/results/<r>`: how a result stands (after a lost answer; its decisions for the diary). */
export interface HandoverResultState {
    result: string;
    state: 'none' | 'accepted' | 'undone';
    at: string;
    written: HandoverWritten;
    left: number;
    undo: boolean;
    /** How its tasks stand now; empty: the research does not say. */
    tasks: { id: string; state: string }[];
    decisions: HandoverDecision[];
}

export function sanitizeHandoverResultState(value: unknown): HandoverResultState | null {
    const r = rec(value);
    const result = token(r?.result);
    const state = oneOf(r?.state, ['none', 'accepted', 'undone'] as const);
    if (!r || !result || !state) return null;
    return {
        result, state, at: moment(r.at), written: writtenOf(r.written), left: count(r.left) ?? 0, undo: r.undo === true, tasks: taskStates(r.tasks),
        decisions: list(r.decisions, (d): HandoverDecision | null => {
            const title = line(d.title);
            const { person: p, source: s } = optional(d);
            const agentChoice = oneOf(d.agentChoice, CHOICES);
            const reason = block(d.reason, REASON_MAX);
            return title ? {
                title, ...(p ? { person: p } : {}), choice: oneOf(d.choice, CHOICES), ...(agentChoice ? { agentChoice } : {}),
                by: d.by === 'agent' ? 'agent' : 'human', ...(reason ? { reason } : {}), ...(s ? { source: s } : {}),
            } : null;
        }).items,
    };
}

/** `/log` `accept`: a change of the history that took a result over. */
export interface HandoverLogAccept {
    result: string;
    n: number;
    from: HandoverFrom;
    tasks: string[];
    by: HandoverDecide;
    written: HandoverWritten;
    left: number;
    undo: boolean;
    /** This taking-over was undone since. */
    undone?: true;
    review?: { agent: number; human: number };
}

export function sanitizeHandoverLogAccept(value: unknown): HandoverLogAccept | null {
    const r = rec(value);
    const result = token(r?.result);
    if (!r || !result) return null;
    const review = rec(r.review);
    return {
        result, n: count(r.n) ?? 0, from: from(r.from), tasks: taskRefs(r.tasks), by: r.by === 'agent' ? 'agent' : 'human', written: writtenOf(r.written),
        left: count(r.left) ?? 0, undo: r.undo === true && r.undone !== true, ...(r.undone === true ? { undone: true as const } : {}), ...(review ? { review: { agent: count(review.agent) ?? 0, human: count(review.human) ?? 0 } } : {}),
    };
}

/** What stands in the way of undoing: changed since; `head`: the change in the diary. */
export interface HandoverBlocked { id: string; name: string; what: string; at: string; by: { user: boolean; via?: 'app' | 'terminal'; session?: string }; head?: string }

function blockedOf(value: unknown): HandoverBlocked[] {
    return list(value, b => {
        const what = line(b.what);
        const by = rec(b.by);
        const via = oneOf(by?.via, ['app', 'terminal'] as const);
        const session = token(by?.session);
        const head = token(b.head);
        return what ? {
            id: token(b.id), name: line(b.name, NAME_MAX), what, at: moment(b.at),
            by: { user: by?.user === true, ...(via ? { via } : {}), ...(session ? { session } : {}) }, ...(head ? { head } : {}),
        } : null;
    }, undefined, 200).items;
}

/** `GET tasks/<T>/undo` of a result taken over. */
export interface HandoverUndoPreview {
    task: string;
    can: boolean;
    refusal?: HandoverRefused;
    /** `handed`: a task of it is handed over again; false: none is. Absent: not said. */
    result: { id: string; seq: number; from: string; handed?: boolean };
    /** `tasks`: the tasks it had added to the queue, never how many it takes back (that is `tasks` below). */
    counts: Partial<Record<'back' | 'out' | 'tasks', number>>;
    /** The tasks of the result, all undone with it; empty: one task, or the research does not say. */
    tasks: string[];
    blocked: HandoverBlocked[];
}

/** Null also for the undo of a task that is no result (agent-task-bridge.ts reads that one). */
export function sanitizeHandoverUndoPreview(value: unknown): HandoverUndoPreview | null {
    const r = rec(value);
    const result = rec(r?.result);
    const id = token(result?.id);
    const t = researchTaskRef(r?.task);
    if (!r || !id || !t) return null;
    const can = r.can === true;
    return {
        task: t, can, ...(can ? {} : { refusal: handoverRefused(0, { ...r, code: r.reasonCode ?? r.code }) }),
        result: { id, seq: count(result!.seq) ?? 0, from: line(result!.from, NAME_MAX), ...(typeof result!.handed === 'boolean' ? { handed: result!.handed } : {}) }, counts: counts(r.counts, ['back', 'out', 'tasks']),
        tasks: taskRefs(r.tasks), blocked: blockedOf(r.blocked),
    };
}

/** The answer to `undo`. */
export interface HandoverUndone { undone: Partial<Record<'back' | 'out' | 'tasks', number>>; tasks: { id: string; state: string }[]; head: string }

export function sanitizeHandoverUndone(value: unknown): HandoverUndone | null {
    const r = rec(value);
    return r && rec(r.undone) ? { undone: counts(r.undone, ['back', 'out', 'tasks']), tasks: taskStates(r.tasks), head: token(r.head) } : null;
}

// ==================== THE AGENT'S LOOK (§2.10, §2.11) ====================

export interface HandoverProposal {
    key: string;
    choice: HandoverChoice;
    /** The agent's own words. */
    reason: ForeignText;
    source?: HandoverSource;
    /** What the agent read on the scan, and whether the result says the same. */
    scanValue?: string;
    match?: boolean;
    /** False: the research or the file changed since; it fills nothing in. */
    valid: boolean;
    why?: 'research' | 'file';
}

/** Why the agent said nothing of an item; `other`: a reason unknown here. */
export type ReviewUnseen = 'noAnswer' | 'failed' | 'stopped' | 'limit' | 'other';

export interface HandoverReview {
    state: 'idle' | 'queued' | 'running' | 'done' | 'failed' | 'stopped' | 'written';
    auto: boolean;
    done: number;
    total: number;
    base: string;
    agent: string;
    proposals: HandoverProposal[];
    /** The items it was asked about and said nothing of; `why` of each. */
    skipped: string[];
    why: Record<string, ReviewUnseen>;
    refusal?: HandoverRefused;
    written?: HandoverWritten & { head: string };
    left: { key: string; why: 'later' | 'unreviewed' | 'mismatch' | 'moved' | 'person' | 'other' }[];
}

export function sanitizeHandoverReview(value: unknown): HandoverReview | null {
    const r = rec(value);
    const state = oneOf(r?.state, ['idle', 'queued', 'running', 'done', 'failed', 'stopped', 'written'] as const);
    if (!r || !state) return null;
    const total = count(r.total) ?? 0;
    const written = rec(r.written);
    const skipped = (Array.isArray(r.skipped) ? r.skipped : []).slice(0, LIST_MAX).map(token).filter(Boolean);
    const whys = rec(r.why);
    return {
        state, auto: r.auto === true, done: Math.min(count(r.done) ?? 0, total), total, base: token(r.base), agent: line(r.agent, 80),
        proposals: list(r.proposals, (p): HandoverProposal | null => {
            const key = token(p.key);
            const choice = oneOf(p.choice, CHOICES);
            const reason = block(p.reason, REASON_MAX);
            // Without a reason it is no proposal (§2.10: a reason is always given).
            if (!key || !choice || !reason) return null;
            const s = source(p.source);
            const scanValue = line(p.scanValue);
            const why = oneOf(p.why, ['research', 'file'] as const);
            return {
                key, choice, reason, ...(s ? { source: s } : {}), ...(scanValue ? { scanValue } : {}),
                ...(typeof p.match === 'boolean' ? { match: p.match } : {}), valid: p.valid === true, ...(why ? { why } : {}),
            };
        }, p => p.key).items,
        skipped,
        why: Object.fromEntries(skipped.map(k => [k, oneOf(whys && Object.prototype.hasOwnProperty.call(whys, k) ? whys[k] : null, ['noAnswer', 'failed', 'stopped', 'limit'] as const) ?? 'other' as const])),
        ...(state === 'failed' || handoverCodeText(r.code) ? { refusal: handoverRefused(0, r) } : {}),
        ...(written ? { written: { ...writtenOf(written), head: token(written.head) } } : {}),
        left: list(r.left, l => {
            const key = token(l.key);
            return key ? { key, why: oneOf(l.why, ['later', 'unreviewed', 'mismatch', 'moved', 'person'] as const) ?? 'other' as const } : null;
        }, l => l.key).items,
    };
}

// ==================== REFUSALS (§8) ====================

/** The refusals of the research the app has its own sentence for. */
export const HANDOVER_CODES = [
    'handover.body', 'handover.broken', 'handover.over', 'handover.person', 'handover.decide-link', 'handover.decide-human', 'handover.locked', 'handover.file-gone',
    'task.none', 'handover.none', 'task.handed', 'task.hand-state', 'task.hand-living', 'task.hand-on', 'task.hand-nothing', 'task.hand-none', 'task.hand-gone',
    'handover.moved', 'handover.busy', 'handover.too-late', 'handover.newer', 'handover.own', 'handover.other-research', 'handover.not-ours',
    'result.moved', 'task.accept-held', 'task.return-session', 'handover.nothing', 'task.undo.blocked', 'review.running', 'handover.too-big',
    'research.busy', 'disk.full', 'handover.interrupted', 'handover.archive', 'handover.no-key', 'handover.failed', 'task.hand-commit', 'task.return-commit', 'review.failed', 'review.limit', 'review.no-agent',
    'device.computer-only',
] as const;

/**
 * Why nothing was done: a code of the research, or the app's own: `task.undo` any other reason an undo is not possible;
 * `unsupported` this research has no such route; `unpaired` the pairing no longer holds; `replay` the request came
 * through once already and `network` no answer (both: it may have been done — ask how it stands, or the same `ask`
 * again); `unreadable` an answer this version cannot read; `unknown` a code it does not know (a general sentence).
 */
export type HandoverCode = typeof HANDOVER_CODES[number] | 'task.undo' | 'unsupported' | 'unpaired' | 'replay' | 'network' | 'unreadable' | 'unknown';

/** What a refusal says besides; each only when it was said and can be read. */
export interface HandoverParams {
    /** The task it is about; several: `tasks`. */
    task?: string;
    tasks?: string[];
    to?: string;
    since?: string;
    /** The state of the task (`doing`…). */
    state?: string;
    scan?: string;
    /** The version needed. */
    needs?: string;
    /** The research or the work it is about. */
    id?: string;
    name?: string;
    job?: string;
    is?: number;
    max?: number;
    omit?: HandoverOver['omit'];
    /** Bytes (`disk.full`). */
    needBytes?: number;
    freeBytes?: number;
    /** The result the agent looks at just now (`review.running`): not always the one asked about. */
    file?: string;
    /** The look did not begin for a plan that changed (`review.failed`, reason `result.moved`). */
    moved?: true;
    /** From when the agent can go on (`review.limit`). */
    at?: string;
    blocked?: HandoverBlocked[];
    /** The preview as it is now (`handover.moved`). */
    preview?: HandoverPreview;
    /** The same of a result being given back. */
    returnPreview?: HandoverReturnPreview;
    /** The plan as it is now (`result.moved`). */
    plan?: HandoverPlan;
    link?: string;
}

export interface HandoverRefused {
    code: HandoverCode;
    /** The HTTP status; 0: none (a work, an item of a list, no answer). */
    status: number;
    /** The research's code as it came (for the log, never shown). */
    bridgeCode: string;
    params: HandoverParams;
    /** Try again after so many seconds. */
    retryAfter?: number;
}

/** The link that confirms "the agent decides" in the research's terminal; only exactly that one, else ''. */
export function handoverDecideLink(value: unknown): string {
    if (typeof value !== 'string' || value.length > 500) return '';
    const m = /^([a-z0-9-]+):\/\/handover\?([^#\s]*)$/.exec(value);
    if (!m || researchLinkScheme(m[1]) !== m[1]) return '';
    const q = new URLSearchParams(m[2]);
    return q.get('decide') === 'agent' && (q.get('source') === 'own' || q.get('source') === 'other') ? value : '';
}

function paramsOf(body: Rec): HandoverParams {
    // Said in `params`, a few beside the code (§2.3, §2.9, §2.11): both are read.
    const p: Rec = { ...body, ...rec(body.params) };
    const out: HandoverParams = {};
    const put = <K extends keyof HandoverParams>(key: K, value: HandoverParams[K] | null | ''): void => { if (value !== null && value !== '' && value !== undefined) out[key] = value; };
    put('task', researchTaskRef(p.task));
    const tasks = taskRefs(p.tasks);
    if (tasks.length) out.tasks = tasks;
    put('to', line(p.to, NAME_MAX));
    put('since', day(p.since));
    put('state', handoverCodeText(p.state));
    put('scan', token(p.scan));
    put('needs', researchVersion(p.needs));
    put('id', token(p.id));
    put('name', line(p.name, NAME_MAX));
    put('job', token(p.job));
    put('is', count(p.is));
    put('max', count(p.max));
    const over = Array.isArray(p.omit) ? overOf({ is: 0, max: 0, omit: p.omit }) : null;
    if (over?.omit.length) out.omit = over.omit;
    put('needBytes', count(p.need));
    put('freeBytes', count(p.free));
    put('at', moment(p.at));
    put('file', normalizeSha256(p.file));
    if (p.reason === 'result.moved') out.moved = true;
    const blocked = blockedOf(p.blocked);
    if (blocked.length) out.blocked = blocked;
    put('link', handoverDecideLink(p.link));
    return out;
}

/** A refusal typed (`status` 0: one inside an answer). `retryAfter`: the header, in seconds. */
export function handoverRefused(status: number, body: unknown, retryAfter?: unknown): HandoverRefused {
    const r = rec(body) ?? {};
    const bridgeCode = handoverCodeText(r.code);
    const params = paramsOf(r);
    let code: HandoverCode;
    const known = oneOf(bridgeCode, HANDOVER_CODES);
    const state = /^task\.hand-state\.([a-z-]+)$/.exec(bridgeCode)?.[1];
    if (known) code = known;
    else if (state) { code = 'task.hand-state'; params.state = state; }
    else if (bridgeCode.startsWith('task.undo.')) code = 'task.undo';
    else if (status === 503) code = 'research.busy';
    else if (status === 507) code = 'disk.full';
    else if ((status === 404 || status === 405 || status === 501) && (!bridgeCode || bridgeCode === 'route.unknown')) code = 'unsupported';
    else code = 'unknown';
    // Read only where they belong: a plan or a preview is large.
    const nested = { ...r, ...rec(r.params) } as Rec;
    if (code === 'handover.moved') {
        // A result's preview is told by its number; the one of handing over has none.
        const result = count(rec(nested.preview)?.n) ? sanitizeHandoverReturnPreview(nested.preview) : null;
        const preview = result ? null : sanitizeHandoverPreview(nested.preview);
        if (result) params.returnPreview = result;
        if (preview) params.preview = preview;
    }
    if (code === 'result.moved') { const plan = sanitizeHandoverPlan(nested.plan); if (plan) params.plan = plan; }
    const wait = [retryAfter, r.retry].map(v => (v === null || v === undefined || v === '' ? NaN : Number(v))).find(n => Number.isFinite(n) && n > 0);
    return { code, status, bridgeCode, params, ...(wait !== undefined ? { retryAfter: Math.min(60, Math.max(1, Math.ceil(wait))) } : {}) };
}

/** `POST handover/decide`: who decides now. */
export function sanitizeHandoverDecideReply(value: unknown): HandoverDecides | null {
    const d = rec(rec(value)?.decide);
    return d ? sanitizeHandoverDecides(d) : null;
}

/** A line of research, for a preview of all its tasks. */
export const handoverLineRef = researchDirectionRef;
