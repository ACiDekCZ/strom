/**
 * "Awaiting action" written through the research's bridge (variant B of
 * Strom Research 1.13.2-beta.13): an item marked sent or back to do
 * (`POST <token>/waiting/<T…>`), a whole place marked sent or back (`POST
 * <token>/group/<key>`), the text of all a place's queries read (`GET
 * <token>/group/<key>/note`) and a file added to a task (`PUT
 * <token>/media/<sha256>` with `X-Strom-Task`). Only what the bridge
 * announces (`waiting.sent`, `waiting.note`, `accepts.media.task`) is ever
 * used; without it the task link of part (a) stays. Answers and choices
 * never go this way, nor an archive's question or a takeover.
 *
 * Also the pure half of the optimistic move: a row moved at once, kept so
 * until the status says the same (or a short while after the write), put
 * back when the write fails.
 */

import {
    LiveWaiting, ResearchAccepts, WaitingInbox, researchTaskRef, isResearchHead, cleanText, withAppVersion, waitingNote, imageNumber, imageNumbers,
    sanitizeWaitingInbox, MAX_IMAGE_NUMBER, WAITING_RETRY_FEATURE, parseDeviceBridge, WAITING_ANSWER_EDIT_FEATURE, WAITING_ANSWER_WHOLE_FEATURE, liveAnswered, DEVICE_AGENT_START,
    type LiveAnswered,
    sanitizeTaskHanded, type TaskHanded, sanitizeQueueLater, sanitizeWaiting,
    bridgeFileTimeoutMs,
} from './research-link.js';
import { waitingPhase, waitingTaskActions, WaitingPhase, fileExt } from './research-waiting.js';
import { uploadHeaders, mediaReplyId, DEFAULT_MEDIA_MAX_BYTES } from './originals.js';
import { sha256OfBlob } from './sha256.js';
import { ResearchWriteHeld, writeHeldOfCode } from './research-write-held.js';
import { noteOwnWrite } from './research-own-writes.js';
import { parseMediaRefusal, type MediaRefusal } from './media-refusal.js';
import { sanitizeAuditPreview, type AuditPreview } from './research-audit.js';
import { hereTunnel } from './research-here.js';

/** The bridge takes "sent" / "unsent" for an item and for a place. */
export const WAITING_SENT_FEATURE = 'waiting.sent';
/**
 * The bridge takes the day a request really went out (`{do: "sent", at: "YYYY-MM-DD"}`, an item's or a place's) and
 * a sent item's day changed afterwards; its items say `sentDay` (spec 149). Without it: sent = today, as before.
 */
export const WAITING_SENT_DAY_FEATURE = 'waiting.sentDay';
/** The bridge gives the text of all a place's queries. */
export const WAITING_NOTE_FEATURE = 'waiting.note';
/** The bridge takes the person's answer to a task (`POST <token>/waiting/<T…>` `{do: "answer"}`, research 1.27, spec 048). */
export const WAITING_ANSWER_FEATURE = 'waiting.answer';
/** A waiting task goes back to the agent from the app (`{do: "retry"}` at an item or a place; items say `retry`; spec 089). */
export { WAITING_RETRY_FEATURE };
/** The answer goes first in the queue and can be changed until the agent takes it up (spec 185). */
export { WAITING_ANSWER_EDIT_FEATURE };
/** The whole text of an answer a task holds is read on request (`GET tasks/<T…>/answer`). */
export { WAITING_ANSWER_WHOLE_FEATURE };
/**
 * `/status.features` (spec 175 K1): a check of a site is answered from the app — works, only to be viewed there,
 * does not work, with a note or none — sealed as the app paired here (`device/x` → `device/check/<T…>`) or through
 * a device's gateway (its `device.actions` name WAITING_CHECK_ACTION). Without it the check stays the terminal's.
 */
export const WAITING_CHECK_FEATURE = 'waiting.check';
/** A device's gateway takes a check's answer (`device.actions`, spec 175 K1.1). */
export const WAITING_CHECK_ACTION = 'waiting.check';

/** What the bridge takes from "Awaiting action" (each false: the task link, when the research offers it). */
export interface WaitingWrites {
    sent: boolean;
    /** The day of a Sent is chosen, and a sent item's day changed (`waiting.sentDay`, spec 149). */
    sentDay: boolean;
    note: boolean;
    file: boolean;
    /** The person's answer to a task (`waiting.answer`). */
    answer: boolean;
    /** Images of a book a task waits for (`accepts.media.taskImages`). */
    images: boolean;
    /** A task back to the agent, one or a place's (`waiting.retry`, spec 089). */
    retry: boolean;
    /**
     * A check of a site answered here (`waiting.check`, spec 175 K1): sealed as the app paired here, paired first,
     * or through a device's gateway; the UI narrows it to where it can go (absent: no).
     */
    check?: boolean;
    /**
     * The answer goes first in the queue, can be changed or taken back until the agent takes it up, and a file
     * followed by its text says so (`waiting.answer.edit`, spec 185; absent: no).
     */
    answerEdit?: boolean;
}

export function waitingWrites(env: {
    features: readonly string[] | null | undefined;
    accepts: Pick<ResearchAccepts, 'mediaTask' | 'mediaTaskImages'> | null | undefined;
}): WaitingWrites {
    return {
        sent: !!env.features?.includes(WAITING_SENT_FEATURE),
        sentDay: !!env.features?.includes(WAITING_SENT_FEATURE) && !!env.features?.includes(WAITING_SENT_DAY_FEATURE),
        note: !!env.features?.includes(WAITING_NOTE_FEATURE),
        file: env.accepts?.mediaTask === true,
        answer: !!env.features?.includes(WAITING_ANSWER_FEATURE),
        images: env.accepts?.mediaTaskImages === true,
        retry: !!env.features?.includes(WAITING_RETRY_FEATURE),
        check: !!env.features?.includes(WAITING_CHECK_FEATURE),
        answerEdit: !!env.features?.includes(WAITING_ANSWER_FEATURE) && !!env.features?.includes(WAITING_ANSWER_EDIT_FEATURE),
    };
}

/** No writes at all (no bridge answering here). */
export const NO_WAITING_WRITES: WaitingWrites = { sent: false, sentDay: false, note: false, file: false, answer: false, images: false, retry: false, check: false, answerEdit: false };

/**
 * The answer form's second button (spec 185 §6): "Process now" (`now`: sent, then the start of a run on exactly
 * this task – AI + terminal), "Do next" while the agent works and no other run can start (`next`: sent and the
 * task next, by `first` with `waiting.answer.edit`, else by `queue.own`), or none.
 */
export type AnswerNowKind = 'now' | 'next' | null;

export function answerNowKind(o: {
    /** Where "Work on the queue…" stands (queueWorkOffer): `offer` a run can start, `busy` / `limit` it cannot now. */
    offer: 'none' | 'offer' | 'busy' | 'limit';
    /** `work.tasks`: the `work` link on exactly these tasks. */
    workTasks: boolean;
    /** That link opens here (a computer's announced link, a device's `agent.start`). */
    link: boolean;
    /** An agent works in the research now. */
    working: boolean;
    answerEdit: boolean;
    /** `queue.own`: "Do next" through the bridge. */
    queueOwn: boolean;
}): AnswerNowKind {
    if (o.offer === 'offer' && o.workTasks && o.link) return 'now';
    // Another run beside the one at work is "Process now" still; only a run that cannot start now makes it "Do next".
    const busy = o.offer === 'busy' || o.offer === 'limit' || (o.offer !== 'offer' && o.working);
    return busy && (o.answerEdit || o.queueOwn) ? 'next' : null;
}

/** "Process now" in the answer of a device's research screen (spec 185 §7, D4): only with the gateway's `agent.start`. */
export function phoneAnswerNow(actions: readonly string[] | null | undefined): boolean {
    return !!actions?.includes(DEVICE_AGENT_START);
}

/** Kinds the bridge marks sent (anything else: 409 `waiting.not-sendable`). */
const SENDABLE_KINDS: ReadonlySet<string> = new Set(['letter', 'family', 'other']);

/** An item to do the research offers to mark sent (`sent` in its actions) and the bridge marks so (its kind). */
export function waitingSendable(w: LiveWaiting): boolean {
    return !!researchTaskRef(w.id) && waitingPhase(w) === 'todo' && SENDABLE_KINDS.has(w.kind ?? '') && !!waitingTaskActions(w)?.includes('sent');
}

/** A sent item that can go back to do: a task of a kind the bridge marks sent. */
export function waitingUnsendable(w: LiveWaiting): boolean {
    return !!researchTaskRef(w.id) && waitingPhase(w) === 'sent'
        && (SENDABLE_KINDS.has(w.kind ?? '') || !!w.actions?.includes('sent'));
}

/** Of a place's items (every item of it, not only those a filter shows), those to mark sent at once. */
export function waitingGroupSendable<T extends LiveWaiting>(items: readonly T[]): T[] {
    return items.filter(waitingSendable);
}

/** A place has a query's text to read at once. */
export function waitingGroupHasNote(items: readonly LiveWaiting[]): boolean {
    return items.some(w => !!w.note);
}

/** Kinds that take no file (409 `waiting.no-file`; a story, a permission, a takeover offer no task actions anyway). */
const NO_FILE_KINDS: ReadonlySet<string> = new Set(['check', 'permission', 'takeover', 'story', 'handed']);

/** An item the bridge takes a file for (`file` in its actions, a task of a kind that takes one). */
export function waitingFileWritable(w: LiveWaiting): boolean {
    return !!researchTaskRef(w.id) && !NO_FILE_KINDS.has(w.kind ?? '') && !!w.actions?.includes('file');
}

/** The phase an item's write left it in: the answer's own when it names this task, else the one asked for. */
export function waitingWrittenPhase(result: WaitingSentResult, task: string, asked: WaitingPhase): WaitingPhase {
    return result.ok && result.task === task && result.phase ? result.phase : asked;
}

/** A file for a task: an image or a PDF. */
export const WAITING_FILE_ACCEPT = 'image/*,application/pdf,.pdf';

export function waitingFileTaken(file: { type: string; name: string }): boolean {
    return file.type.startsWith('image/') || file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

// ==================== ANSWERS ====================

/**
 * Why nothing was written:
 * - `none` (404 or 409 `waiting.none`, `group.none`): the task waits no more, or the place is gone — it goes quietly;
 * - `not-sendable` (409 `waiting.not-sendable`): not a kind the research marks sent;
 * - `no-file` (409 `waiting.no-file`): a task that takes no file (a web check, an archive's permission);
 * - `locked` (423): another session holds the tree in the research;
 * - `app-only` (403): the bridge took the request for not the app's;
 * - `bad-body` (any 400: `waiting.bad-body` a place back to do without its tasks, `media.bad-header`…): a request it does not take;
 * - `busy` (503 `research.busy`, `retryAfter` in seconds when said);
 * - `failed` (500 `waiting.failed`, any 5xx but 503 and 507): the research could not write it;
 * - `too-large` (413) / `type` (415) / `full` (507): a file it does not take;
 * - `network`: no answer (not running, unreachable, not in time);
 * - `invalid`: not sent at all (an id or key it does not take);
 * - `unknown`: any other answer (another 409 too).
 * An answer (spec 048): `changed` (409 `waiting.changed`, `at`: what the item says now) — the task waits for
 * something else since the item was read, nothing written; `no-answer` (409 `waiting.no-answer`) — answered in
 * the terminal (a check). A task's image: `image-exists` (409, `image`: saved already, again with Replace),
 * `image-unwanted` (409, `want`: the numbers it asks for), `image-unknown` (409, `missing`: which one it is
 * is not known — again with a number), `pdf` (415 `waiting.pdf`: no page of the PDF can be read), `no-images`
 * (409 `waiting.no-images`: the task waits for no images of a book), `image-same` (409 `waiting.image-same`,
 * `same`/`as`/`sameRecordset`/`sameImage`: the file is the same as another image taken already — nothing taken).
 */
export type WaitingWriteCode =
    | 'none' | 'not-sendable' | 'no-file' | 'locked' | 'app-only' | 'bad-body' | 'busy' | 'failed' | 'too-large' | 'type' | 'full' | 'network' | 'invalid' | 'unknown'
    // Held until something is settled in the research (sealed elsewhere, files not downloaded, its disk full; 017 U7).
    | 'held'
    // The day of a Sent the bridge does not take (400 `waiting.bad-date`: not a day of the calendar, or one still to come; spec 149).
    | 'bad-date'
    | 'changed' | 'no-answer' | 'image-exists' | 'image-unwanted' | 'image-unknown' | 'image-same' | 'pdf' | 'no-images'
    // A task's finding (spec 109): none to fix or keep any more (409 `audit.none`); a task the fix touched changed since (409 `audit.changed`, unfix).
    | 'audit-none' | 'audit-changed'
    // A check sealed as the app paired here (spec 175 K1): the pairing no longer holds (401 device.unpaired, forgotten
    // here — pair again); the bridge took the request's nonce already (the first may have been written — never again).
    | 'unpaired' | 'replay'
    // spec 185: the task has the person's answer already, not taken up yet (409 `waiting.answered`, `answer`); an
    // answer's change: the agent took it up already (409 `answer.taken`), another answer is there now (409
    // `answer.changed`, `at`), it cannot be taken back (409 `answer.no-undo`).
    | 'answered' | 'taken' | 'answer-changed' | 'no-undo'
    // spec 201: the task is handed over to another person or computer (409 `task.handed`, `handed`); nothing written.
    | 'handed'
    // spec 157 K3.8: a request sent again under its key whose first try ended midway (409 `ask.unknown`): not known
    // whether it was written — the state is read, never sent under a new key without the person.
    | 'unsure'
    // The research takes files, never this one as it is (422 `media.cut-short`, 404 `media.no-person` …; `media`
    // says why): sending it again changes nothing (spec 157 N1).
    | 'file-refused';

export interface WaitingWriteRefused {
    ok: false;
    code: WaitingWriteCode;
    /** The HTTP status (0: no answer, or not sent). */
    status: number;
    /** `busy`: when to try again (seconds; null: not said). */
    retryAfter: number | null;
    /** The bridge's own sentence (for the details only; '' = none). */
    reason: string;
    /** `held`: what holds it and the research's sentence in its language (shown as it is). */
    held?: ResearchWriteHeld;
    /** Why the research does not take the file, by its own code and params (said in the app's language). */
    media?: MediaRefusal;
    /** `changed`: the item's `at` now (the `expect` of a new try; absent: not said). */
    at?: string;
    /** `image-exists`: the number saved already. */
    image?: number;
    /** `image-unwanted`: the numbers the task asks for. */
    want?: number[];
    /** `image-unknown`: the numbers still missing. */
    missing?: number[];
    /** `image-same`: the research's id of the image the file is the same as ("M0123"). */
    same?: string;
    /** `image-same`: where that image is, as the research says it ("B0003:9"; for the details only). */
    as?: string;
    /** `image-same`: that image's book ("B0003") and number there. */
    sameRecordset?: string;
    sameImage?: number;
    /** `audit-changed`: the tasks changed since the fix ("T0004"). */
    changed?: string[];
    /** `answered`: the answer the task holds already (absent: not said). */
    answer?: LiveAnswered;
    /** `handed`: to whom and since when. */
    handed?: TaskHanded;
}

export interface WaitingSentDone {
    ok: true;
    /**
     * The tasks it moved ("T0004"): marked sent (`sent` of the answer), or back
     * to do (`unsent` of a place's answer; an item's: `unsent` or `sent`). Empty: none or not said.
     */
    sent: string[];
    /** The research's version after the write ('' = not said). */
    head: string;
    /** The version the write was made on (said by a newer research; absent: not said). */
    parent?: string;
    /** An item's answer: the task, and the phase it is in now (both or neither). */
    task?: string;
    phase?: WaitingPhase;
    /** The day it is recorded as sent ("2026-11-24"; `waiting.sentDay`; absent: not said). */
    sentDay?: string;
}

export type WaitingSentResult = WaitingSentDone | WaitingWriteRefused;

export interface GroupNoteDone {
    ok: true;
    /** The queries' text, plain (lines kept). */
    text: string;
    /** Where the texts are in the research (`notes/….md`). */
    notes: string[];
    /** The tasks whose queries it holds. */
    tasks: string[];
}

export type GroupNoteResult = GroupNoteDone | WaitingWriteRefused;

export interface WaitingFileDone {
    ok: true;
    /** The research's id for the file ("I0042"; '' = not said). */
    input: string;
    /** The research's version after the write, and the one it was made on (absent: not said). */
    head?: string;
    parent?: string;
    /**
     * The research already had the file (`known`, `state: "waiting"`, nothing handed): the task waits on, and
     * this is the research's sentence of where it holds the file and since when ('' = not said).
     */
    stillWaiting?: string;
    /** Sent with `X-Strom-Answer-Follows` (spec 185): the file is the task's, which waits for the answer's text. */
    follows?: true;
}

export type WaitingFileResult = WaitingFileDone | WaitingWriteRefused;

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

/** Most tasks read from one answer. */
const MAX_TASKS = 200;
/** Most of a queries' text kept. */
const MAX_NOTE_TEXT = 50_000;

function taskList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const v of value.slice(0, MAX_TASKS)) {
        const t = researchTaskRef(v);
        if (t && !out.includes(t)) out.push(t);
    }
    return out;
}

/** `Retry-After` in seconds (a date is not used), or null. */
export function retryAfterSeconds(value: string | null | undefined): number | null {
    if (!value || !/^\s*\d{1,6}\s*$/.test(value)) return null;
    return Number.parseInt(value, 10);
}

/** Whom a refused task is handed over to: in `params`, or beside the code. */
const handedOf = (r: Record<string, unknown>): TaskHanded => sanitizeTaskHanded(asRecord(r.params) ?? r);

/** A refusal by its HTTP status and the bridge's code (shared by every write). */
function refusal(status: number, body: unknown, retryAfter: string | null | undefined): WaitingWriteRefused {
    const r = asRecord(body) ?? {};
    const code = typeof r.code === 'string' ? r.code : '';
    const reason = cleanText(typeof r.text === 'string' && r.text ? r.text : r.error, 400);
    const media = status >= 400 && status < 500 && code.startsWith('media.') ? parseMediaRefusal(body) : null;
    const out = (c: WaitingWriteCode): WaitingWriteRefused => ({
        ok: false, code: c, status, retryAfter: c === 'busy' ? retryAfterSeconds(retryAfter) : null, reason, ...(media ? { media } : {}),
    });
    const held = status === 409 || status === 507 ? writeHeldOfCode(code, r.error, r.params) : null;
    if (held) return { ...out('held'), held };
    // Changed on the way: the same file goes again.
    if (code === 'media.sha-differs') return out('failed');
    if (media && status !== 400 && status !== 413 && status !== 415) return out('file-refused');
    const gone = code === 'waiting.none' || code === 'group.none' || code === 'task.none' || code === 'answer.none';
    if (status === 404) return out(gone ? 'none' : 'unknown');
    if (status === 409) {
        if (code === 'ask.unknown') return out('unsure');
        if (code === 'task.handed') return { ...out('handed'), handed: handedOf(r) };
        if (code === 'waiting.answered') {
            const answer = liveAnswered(r.answer);
            return { ...out('answered'), ...(answer ? { answer } : {}) };
        }
        if (code === 'answer.taken') return out('taken');
        if (code === 'answer.no-undo') return out('no-undo');
        if (code === 'answer.changed') {
            const at = cleanText(r.at, 40);
            return { ...out('answer-changed'), ...(at ? { at } : {}) };
        }
        if (code === 'waiting.changed') {
            const at = cleanText(r.at, 40);
            return { ...out('changed'), ...(at ? { at } : {}) };
        }
        if (code === 'waiting.image-exists') {
            const image = imageNumber(r.image);
            return { ...out('image-exists'), ...(image !== null ? { image } : {}) };
        }
        if (code === 'waiting.image-unwanted') return { ...out('image-unwanted'), want: imageNumbers(r.want, 1000) };
        if (code === 'waiting.image-unknown') return { ...out('image-unknown'), missing: imageNumbers(r.missing) };
        if (code === 'waiting.image-same') {
            const image = imageNumber(r.image);
            const same = typeof r.same === 'string' && /^[IM]\d{1,7}$/.test(r.same.trim()) ? r.same.trim() : '';
            const as = cleanText(r.as, 80);
            const book = typeof r.sameRecordset === 'string' && /^B\d{1,7}$/.test(r.sameRecordset.trim()) ? r.sameRecordset.trim() : '';
            const sameImage = imageNumber(typeof r.sameImage === 'string' && /^\d{1,6}$/.test(r.sameImage) ? Number(r.sameImage) : r.sameImage);
            return {
                ...out('image-same'), ...(image !== null ? { image } : {}), ...(same ? { same } : {}), ...(as ? { as } : {}),
                ...(book ? { sameRecordset: book } : {}), ...(sameImage !== null ? { sameImage } : {}),
            };
        }
        if (code === 'audit.none') return out('audit-none');
        if (code === 'audit.changed') return { ...out('audit-changed'), changed: taskList(r.changed) };
        return out(gone ? 'none' : code === 'waiting.not-sendable' ? 'not-sendable' : code === 'waiting.no-file' ? 'no-file'
            : code === 'waiting.no-answer' || code === 'waiting.no-check' ? 'no-answer' : code === 'waiting.no-images' ? 'no-images' : 'unknown');
    }
    if (status === 415 && code === 'waiting.pdf') return out('pdf');
    if (status === 423) return out('locked');
    if (status === 401 && code === 'device.unpaired') return out('unpaired');
    if (status === 403) return out('app-only');
    if (status === 400) return out(code === 'waiting.bad-date' ? 'bad-date' : 'bad-body');
    if (status === 413) return out('too-large');
    if (status === 415) return out('type');
    if (status === 503) return out('busy');
    if (status === 507) return out('full');
    if (status >= 500 && status < 600) return out('failed');
    return out('unknown');
}

/**
 * The bridge's answer to "sent" / "unsent" (an item or a place), typed. `list`:
 * where the moved tasks are (`sent`; a place back to do: `unsent`; an item
 * back to do: `unsent` or `sent`, or none at all).
 */
export function waitingSentReply(status: number, body: unknown, retryAfter?: string | null,
    list: 'sent' | 'unsent' | 'either' = 'sent'): WaitingSentResult {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return refusal(0, null, null);
        const moved = list === 'sent' ? r.sent : list === 'unsent' ? r.unsent : Array.isArray(r.unsent) ? r.unsent : r.sent;
        const task = researchTaskRef(r.task);
        const phase = r.phase === 'todo' || r.phase === 'sent' ? r.phase : null;
        const parent = isResearchHead(r.parent);
        const sentDay = calendarDay(r.sentDay);
        return {
            ok: true, sent: taskList(moved), head: isResearchHead(r.head) ?? '', ...(parent ? { parent } : {}), ...(task && phase ? { task, phase } : {}),
            ...(sentDay ? { sentDay } : {}),
        };
    }
    return refusal(status, body, retryAfter);
}

/** Task ids as they go in a body: well-formed ones only, each once, at most 200. */
export function waitingTaskIds(tasks: readonly unknown[]): string[] {
    return taskList(tasks);
}

/** The queries' text as plain text: lines kept, other control characters out, capped. */
function noteText(value: unknown): string {
    if (typeof value !== 'string') return '';
    // eslint-disable-next-line no-control-regex
    const plain = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
    return plain.length > MAX_NOTE_TEXT ? plain.slice(0, MAX_NOTE_TEXT - 1) + '…' : plain;
}

/** The bridge's answer to a place's queries' text, typed (no text: the place has none any more). */
export function groupNoteReply(status: number, body: unknown, retryAfter?: string | null): GroupNoteResult {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return refusal(0, null, null);
        const text = noteText(r.text);
        if (!text) return { ok: false, code: 'none', status, retryAfter: null, reason: '' };
        const notes = Array.isArray(r.notes)
            ? [...new Set(r.notes.slice(0, MAX_TASKS).map(waitingNote).filter((n): n is string => !!n))] : [];
        return { ok: true, text, notes, tasks: taskList(r.tasks) };
    }
    return refusal(status, body, retryAfter);
}

/** The bridge's answer to a task's file, typed. */
export function waitingFileReply(status: number, body: unknown, retryAfter?: string | null): WaitingFileResult {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        const head = isResearchHead(r?.head);
        const parent = isResearchHead(r?.parent);
        // A file the research already has (1211 D14): nothing handed to the task, it waits on.
        const known = !!r && r.state === 'waiting' && r.known !== undefined && r.known !== null && r.known !== false && r.handed === undefined;
        const said = known && typeof r.text === 'string' ? r.text.replace(/\s+/g, ' ').trim().slice(0, 400) : '';
        return {
            ok: true, input: mediaReplyId(body) ?? '', ...(head ? { head } : {}), ...(parent ? { parent } : {}),
            ...(known ? { stillWaiting: said } : {}),
            ...(!known && r?.state === 'waiting' && r.follows === true ? { follows: true as const } : {}),
        };
    }
    return refusal(status, body, retryAfter);
}

export interface WaitingAnswerDone {
    ok: true;
    /** The task answered (back in the queue). */
    task: string;
    /** The research's version after the write, and the one it was made on ('' / absent: not said). */
    head: string;
    parent?: string;
    /** spec 185 (`waiting.answer.edit`): the answer as kept, until the agent takes it up (absent: not said). */
    answered?: LiveAnswered;
    /** spec 185: the task's place in the queue now (1 = first; absent: not said). */
    pos?: number;
    /** spec 185: the task's state now (`open`; an answer taken back: `waiting`; absent: not said). */
    state?: 'open' | 'waiting';
}

export type WaitingAnswerResult = WaitingAnswerDone | WaitingWriteRefused;

/** The bridge's answer to the person's answer, typed (200: the task back in the queue). */
export function waitingAnswerReply(status: number, body: unknown, retryAfter?: string | null): WaitingAnswerResult {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return refusal(0, null, null);
        const parent = isResearchHead(r.parent);
        const answered = liveAnswered(r.answered);
        const pos = typeof r.pos === 'number' && Number.isInteger(r.pos) && r.pos >= 1 && r.pos <= 1_000_000 ? r.pos : null;
        const state = r.state === 'open' || r.state === 'waiting' ? r.state : null;
        return {
            ok: true, task: researchTaskRef(r.task) ?? '', head: isResearchHead(r.head) ?? '', ...(parent ? { parent } : {}),
            ...(answered ? { answered } : {}), ...(pos !== null ? { pos } : {}), ...(state ? { state } : {}),
        };
    }
    return refusal(status, body, retryAfter);
}

// ==================== BACK TO THE AGENT (spec 089) ====================

/**
 * Why a task (or a place's tasks) did not go back to the agent:
 * - `changed` (409 `waiting.changed`, `at`: what the item says now): it waits for something else since read;
 * - `not` (409 `retry.not`): the task cannot go back (no `retry` at its item);
 * - `limit` (409 `retry.limit`, `until`): back three times in 24 hours, again from `until`;
 * - `handed` (409 `task.handed`, `handed`): handed over to another person or computer;
 * - `none` (404 `waiting.none`, `group.none`): it waits no more, or nothing waits in the place;
 * - `app-only` (403): the bridge took the request for not the app's;
 * - `bad` (400, or not sent at all: a task or key it does not take);
 * - `down`: no answer, or any other answer (busy, locked, failed, another code).
 */
export type WaitingRetryCode = 'changed' | 'not' | 'limit' | 'none' | 'app-only' | 'bad' | 'down' | 'handed';

export interface WaitingRetryRefused {
    ok: false;
    code: WaitingRetryCode;
    /** The HTTP status (0: no answer, or not sent). */
    status: number;
    /** The bridge's own sentence (for the details only; '' = none). */
    reason: string;
    /** `limit`: from when it can go back again (ISO; absent: not said). */
    until?: string;
    /** `changed`: the item's `at` now (absent: not said). */
    at?: string;
    /** `handed`: to whom and since when. */
    handed?: TaskHanded;
}

export interface WaitingRetryDone {
    ok: true;
    /** The task back in the queue ('' = not said). */
    task: string;
    /** The research's version after the write ('' = not said), and the one it was made on. */
    head: string;
    parent?: string;
}

export type WaitingRetryResult = WaitingRetryDone | WaitingRetryRefused;

export interface GroupRetryDone {
    ok: true;
    /** The tasks back in the queue (empty: none of the place could go back; nothing written). */
    retried: string[];
    /** The place's key as the research said it ('' = not said). */
    group: string;
    head: string;
    parent?: string;
}

export type GroupRetryResult = GroupRetryDone | WaitingRetryRefused;

/** A refusal of a write back to the agent, by its HTTP status and the bridge's code. */
function retryRefusal(status: number, body: unknown): WaitingRetryRefused {
    const r = asRecord(body) ?? {};
    const code = typeof r.code === 'string' ? r.code : '';
    // The params come beside the code (as `at` of `waiting.changed`) or in `params`.
    const params = asRecord(r.params) ?? {};
    const reason = cleanText(typeof r.text === 'string' && r.text ? r.text : r.error, 400);
    const out = (c: WaitingRetryCode): WaitingRetryRefused => ({ ok: false, code: c, status, reason });
    const time = (v: unknown): string => {
        const t = cleanText(v, 40);
        return t && Number.isFinite(Date.parse(t)) ? t : '';
    };
    if (status === 409) {
        if (code === 'waiting.changed') {
            const at = cleanText(r.at ?? params.at, 40);
            return { ...out('changed'), ...(at ? { at } : {}) };
        }
        if (code === 'retry.limit') {
            const until = time(r.until ?? params.until);
            return { ...out('limit'), ...(until ? { until } : {}) };
        }
        if (code === 'task.handed') return { ...out('handed'), handed: handedOf(r) };
        if (code === 'retry.not') return out('not');
        if (code === 'waiting.none' || code === 'group.none') return out('none');
        return out('down');
    }
    if (status === 404) return out(code === 'waiting.none' || code === 'group.none' || !code ? 'none' : 'down');
    if (status === 403) return out('app-only');
    if (status === 400) return out('bad');
    return out('down');
}

/** The bridge's answer to a task back to the agent, typed (200: the task back in the queue, first). */
export function waitingRetryReply(status: number, body: unknown): WaitingRetryResult {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return { ok: false, code: 'down', status: 0, reason: '' };
        const parent = isResearchHead(r.parent);
        return { ok: true, task: researchTaskRef(r.task) ?? '', head: isResearchHead(r.head) ?? '', ...(parent ? { parent } : {}) };
    }
    if (status === 0) return { ok: false, code: 'down', status: 0, reason: '' };
    return retryRefusal(status, body);
}

/** The bridge's answer to a place's tasks back to the agent, typed (`retried`: those it took back; may be none). */
export function groupRetryReply(status: number, body: unknown): GroupRetryResult {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return { ok: false, code: 'down', status: 0, reason: '' };
        const parent = isResearchHead(r.parent);
        return { ok: true, retried: taskList(r.retried), group: cleanText(r.group, 200), head: isResearchHead(r.head) ?? '', ...(parent ? { parent } : {}) };
    }
    if (status === 0) return { ok: false, code: 'down', status: 0, reason: '' };
    return retryRefusal(status, body);
}

/** How the research said it took an image's number: the header, the file's name, the order of the missing ones. */
export type TaskImageBy = 'image' | 'name' | 'order';

export interface TaskImageDone {
    ok: true;
    task: string;
    /** The number it went as (a PDF: its first page); null: not said. */
    image: number | null;
    /** Every number it went as (a PDF's pages). */
    images: number[];
    by: TaskImageBy | null;
    /** The same file was there already: nothing new. */
    same: boolean;
    /** The task got its last missing image and is back in the queue. */
    woken: boolean;
    /** The task's images now (null: not said). */
    inbox: WaitingInbox | null;
    /** The research's ids of the files added and of those it replaced ("M0123"). */
    added: string[];
    replaced: string[];
    head?: string;
    parent?: string;
}

export type TaskImageResult = TaskImageDone | WaitingWriteRefused;

/** Media ids of an answer ("M0123"), each once, at most 200. */
function mediaIds(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.slice(0, MAX_TASKS).filter((v): v is string => typeof v === 'string' && /^[IM]\d{1,7}$/.test(v)))];
}

/** The bridge's answer to a task's image, typed. */
export function taskImageReply(status: number, body: unknown, retryAfter?: string | null): TaskImageResult {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return refusal(0, null, null);
        const head = isResearchHead(r.head);
        const parent = isResearchHead(r.parent);
        const images = imageNumbers(r.images, 1000);
        const image = imageNumber(r.image) ?? images[0] ?? null;
        return {
            ok: true,
            task: researchTaskRef(r.task) ?? '',
            image,
            images: images.length ? images : image !== null ? [image] : [],
            by: r.by === 'image' || r.by === 'name' || r.by === 'order' ? r.by : null,
            same: r.same === true,
            woken: r.woken === true,
            inbox: sanitizeWaitingInbox(r.inbox),
            added: mediaIds(r.added),
            replaced: mediaIds(r.replaced),
            ...(head ? { head } : {}),
            ...(parent ? { parent } : {}),
        };
    }
    return refusal(status, body, retryAfter);
}

// ==================== REQUESTS ====================

/** How long the research has to write (it commits, maybe after a send's write). */
export const WAITING_WRITE_TIMEOUT_MS = 30_000;
/** A file gets at least this long, more for a large one. */
const FILE_MIN_TIMEOUT_MS = 60_000;

/** A place's key as it goes in the path (any text the research gave, encoded), or null. */
export function waitingGroupPath(key: unknown): string | null {
    if (typeof key !== 'string') return null;
    const k = key.trim();
    return k && k.length <= 200 ? encodeURIComponent(k) : null;
}

const notSent = (): WaitingWriteRefused => ({ ok: false, code: 'invalid', status: 0, retryAfter: null, reason: '' });
const noAnswer = (): WaitingWriteRefused => ({ ok: false, code: 'network', status: 0, retryAfter: null, reason: '' });

/** Requests on their way, one per bridge, path and body: a second ask while one runs gets the same answer. */
const inFlight = new Map<string, Promise<unknown>>();

/** One request of a simple kind (no cookies, text/plain JSON body), its answer typed; never throws. */
function bridgeRequest<R>(base: string, key: string, url: string, init: { method: 'GET' | 'POST' | 'PUT'; body?: BodyInit; headers?: Record<string, string> },
    reply: (status: number, body: unknown, retryAfter: string | null) => R, timeoutMs: number): Promise<R> {
    if (typeof fetch !== 'function') return Promise.resolve(noAnswer() as unknown as R);
    const running = inFlight.get(key);
    if (running) return running as Promise<R>;
    const job = (async (): Promise<R> => {
        const ctl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
        try {
            const res = await fetch(withAppVersion(url), {
                method: init.method,
                mode: 'cors',
                credentials: 'omit',
                cache: 'no-store',
                ...(init.headers ? { headers: init.headers } : {}),
                ...(init.body !== undefined ? { body: init.body } : {}),
                signal: ctl?.signal,
            });
            let json: unknown = null;
            try { json = await res.json(); } catch { /* no JSON: the status alone */ }
            return reply(res.status, json, res.headers?.get?.('Retry-After') ?? null);
        } catch {
            return noAnswer() as unknown as R;
        } finally {
            if (timer) clearTimeout(timer);
        }
    })();
    inFlight.set(key, job);
    void job.finally(() => inFlight.delete(key));
    // A write the research may commit: a change following hears meanwhile waits for its answer (research-own-writes).
    if (init.method !== 'GET') noteOwnWrite(base, job);
    return job;
}

const JSON_TEXT = { 'Content-Type': 'text/plain; charset=utf-8' };

/**
 * Mark a task sent, or back to do (`POST <base>/waiting/<T…>`). `at` (only with `waiting.sentDay`, only for sent):
 * the day it went out ("2026-11-24"); at a sent task another day changes its day. A malformed day: not sent.
 */
export function postWaitingSent(base: string, task: string, what: 'sent' | 'unsent', opts: { timeoutMs?: number; at?: string } = {}): Promise<WaitingSentResult> {
    const ref = researchTaskRef(task);
    if (!ref || ref !== task || (what !== 'sent' && what !== 'unsent')) return Promise.resolve(notSent());
    if (opts.at !== undefined && (what !== 'sent' || !calendarDay(opts.at))) return Promise.resolve(notSent());
    const reply = what === 'sent' ? waitingSentReply
        : (status: number, body: unknown, retryAfter: string | null) => waitingSentReply(status, body, retryAfter, 'either');
    return bridgeRequest(base, `${base}|POST|waiting/${ref}|${what}${opts.at ? `|${opts.at}` : ''}`, `${base}/waiting/${encodeURIComponent(ref)}`,
        { method: 'POST', headers: JSON_TEXT, body: JSON.stringify(opts.at ? { do: what, at: opts.at } : { do: what }) }, reply,
        opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS);
}

/**
 * Mark a whole place sent (`POST <base>/group/<key>`, the key encoded); the answer's `sent` lists the tasks it marked.
 * `at` (`waiting.sentDay`): the one day all of them went out.
 */
export function postGroupSent(base: string, key: string, opts: { timeoutMs?: number; at?: string } = {}): Promise<WaitingSentResult> {
    const path = waitingGroupPath(key);
    if (!path) return Promise.resolve(notSent());
    if (opts.at !== undefined && !calendarDay(opts.at)) return Promise.resolve(notSent());
    return bridgeRequest(base, `${base}|POST|group/${path}|sent${opts.at ? `|${opts.at}` : ''}`, `${base}/group/${path}`,
        { method: 'POST', headers: JSON_TEXT, body: JSON.stringify(opts.at ? { do: 'sent', at: opts.at } : { do: 'sent' }) }, waitingSentReply,
        opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS);
}

/**
 * Put a place's tasks back to do (`POST <base>/group/<key>` with
 * `{"do":"unsent","tasks":[…]}`): only the tasks named (those a place's Sent
 * marked, never taken from the state), of them those in the place and sent;
 * the answer's `unsent` lists those it moved back. No task: not sent.
 */
export function postGroupUnsent(base: string, key: string, tasks: readonly string[], opts: { timeoutMs?: number } = {}): Promise<WaitingSentResult> {
    const path = waitingGroupPath(key);
    const ids = waitingTaskIds(tasks);
    if (!path || ids.length === 0) return Promise.resolve(notSent());
    return bridgeRequest(base, `${base}|POST|group/${path}|unsent|${ids.join(',')}`, `${base}/group/${path}`,
        { method: 'POST', headers: JSON_TEXT, body: JSON.stringify({ do: 'unsent', tasks: ids }) },
        (status, body, retryAfter) => waitingSentReply(status, body, retryAfter, 'unsent'), opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS);
}

/** Read the text of all a place's queries (`GET <base>/group/<key>/note`). */
export function getGroupNote(base: string, key: string, opts: { timeoutMs?: number } = {}): Promise<GroupNoteResult> {
    const path = waitingGroupPath(key);
    if (!path) return Promise.resolve(notSent());
    return bridgeRequest(base, `${base}|GET|group/${path}/note`, `${base}/group/${path}/note`,
        { method: 'GET' }, groupNoteReply, opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS);
}

/** A task's file followed by the answer's text (spec 185 V4): the task waits for the text, the file is the answer's. */
export const ANSWER_FOLLOWS_HEADER = 'X-Strom-Answer-Follows';
/** The key of a request sent again (spec 157 K3.8, the gateway's `ask`): the same try keeps its own, it is written once. */
export const ASK_HEADER = 'X-Strom-Ask';

/**
 * How an answer goes (spec 185 §3, V4): `first` — the task goes first in the queue; `follows` — a file before the text
 * says the text follows. Both only with `waiting.answer.edit` (an older research refuses `first` as a bad body, and
 * the header is the newer research's); `follows` only when there is a file and text after it.
 */
export function answerSendPlan(writes: Pick<WaitingWrites, 'answerEdit'>, opts: { file: boolean; text: boolean }): { first: boolean; follows: boolean } {
    const edit = writes.answerEdit === true;
    return { first: edit && opts.text, follows: edit && opts.file && opts.text };
}

/**
 * Add a file to a task: the originals' path (`PUT <base>/media/<sha256>`)
 * with `X-Strom-Task`. The person comes from the task, not from the app.
 * `maxBytes`: the research's limit (`accepts.media.max`).
 */
export async function putWaitingFile(base: string, task: string, file: Blob & { name?: string },
    opts: { maxBytes?: number | null; timeoutMs?: number; follows?: boolean; ask?: string } = {}): Promise<WaitingFileResult> {
    const ref = researchTaskRef(task);
    if (!ref || ref !== task) return notSent();
    if (file.size > (opts.maxBytes ?? DEFAULT_MEDIA_MAX_BYTES)) return { ok: false, code: 'too-large', status: 0, retryAfter: null, reason: '' };
    let sha: string;
    try {
        sha = await sha256OfBlob(file);
    } catch {
        return notSent();
    }
    const headers = uploadHeaders({ mimeType: file.type, name: file.name || 'file' }, { task: ref });
    // The answer's text follows (spec 185 V4): the task keeps waiting for it (only with `waiting.answer.edit`).
    if (opts.follows) headers[ANSWER_FOLLOWS_HEADER] = '1';
    if (opts.ask) headers[ASK_HEADER] = opts.ask;
    return bridgeRequest(base, `${base}|PUT|media/${sha}|${ref}${opts.follows ? '|follows' : ''}`, `${base}/media/${sha}`, { method: 'PUT', headers, body: file },
        waitingFileReply, opts.timeoutMs ?? bridgeFileTimeoutMs(base, Math.max(FILE_MIN_TIMEOUT_MS, file.size / 2000)));
}

/** The longest answer the research takes (characters). */
export const WAITING_ANSWER_MAX = 4000;

/**
 * An answer's text as it goes: NFC, trimmed, without NUL; null when it is
 * empty or longer than the research takes (nothing is sent then).
 */
export function waitingAnswerText(text: string): string | null {
    // eslint-disable-next-line no-control-regex
    const t = text.normalize('NFC').replace(/\u0000/g, '').trim();
    return t && [...t].length <= WAITING_ANSWER_MAX ? t : null;
}

/**
 * The person's answer to a task (`POST <base>/waiting/<T…>` `{do: "answer",
 * text, expect}`, `waiting.answer`): the task goes back to the queue with it,
 * no agent starts. `expect`: the item's `at` as read (another one now: 409
 * `changed`, nothing written). The same answer twice: 404 `none` (taken as done); with `waiting.answer.edit` a task
 * answered already and not taken up yet: 409 `answered` with that answer.
 */
export function answerWaiting(base: string, task: string, answer: { text: string; expect?: string; first?: boolean }, opts: { timeoutMs?: number; ask?: string } = {}): Promise<WaitingAnswerResult> {
    const ref = researchTaskRef(task);
    const text = waitingAnswerText(answer.text);
    if (!ref || ref !== task || !text) return Promise.resolve(notSent());
    const expect = typeof answer.expect === 'string' && answer.expect ? answer.expect : undefined;
    // `first` (spec 185, `waiting.answer.edit` only — an older research refuses it): the task first in the queue.
    const body = JSON.stringify({ do: 'answer', text, ...(expect ? { expect } : {}), ...(answer.first === true ? { first: true } : {}) });
    return bridgeRequest(base, `${base}|POST|waiting/${ref}|answer|${body}`, `${base}/waiting/${encodeURIComponent(ref)}`,
        { method: 'POST', headers: opts.ask ? { ...JSON_TEXT, [ASK_HEADER]: opts.ask } : JSON_TEXT, body }, waitingAnswerReply,
        opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS);
}

/** An answer with its files sent (sendWaitingAnswerWithFiles): the outcome, and how many files went (counted from `from`). */
export interface WaitingAnswerSent {
    res: WaitingAnswerResult;
    /** The files sent so far, those of an earlier try included (`from` + this try's). */
    sentFiles: number;
    /** The refusal came from a file (the text was not sent). */
    atFile?: true;
    /** Stopped between two files by the caller (discarded meanwhile): nothing more was sent. */
    stopped?: true;
}

/**
 * An answer and its files (spec 185 §3, V4): the files first (each once; `from` = those an earlier try sent), then
 * the text — an answer never goes without what it speaks of. With `waiting.answer.edit` each file says the text
 * follows (the task keeps waiting for it) and the answer goes first in the queue; an older research hands the task
 * back with its file, so its "none" for the text after a file sent counts as saved. `asks` (one per file) and
 * `askText`: the keys of a try that may go again (spec 157 K3.8); `onFile` answering false ends it there.
 */
export async function sendWaitingAnswerWithFiles(base: string, task: string, answer: { text: string; expect?: string },
    files: readonly (Blob & { name?: string })[], writes: Pick<WaitingWrites, 'answerEdit'>,
    opts: { from?: number; maxBytes?: number | null; onFile?: (sent: number) => void | Promise<boolean>; asks?: readonly string[]; askText?: string } = {}): Promise<WaitingAnswerSent> {
    let sentFiles = Math.max(0, opts.from ?? 0);
    const plan = answerSendPlan(writes, { file: files.length > sentFiles, text: !!waitingAnswerText(answer.text) });
    while (sentFiles < files.length) {
        const res = await putWaitingFile(base, task, files[sentFiles], { maxBytes: opts.maxBytes, follows: plan.follows, ask: opts.asks?.[sentFiles] });
        if (!res.ok) return { res, sentFiles, atFile: true };
        sentFiles++;
        if (await opts.onFile?.(sentFiles) === false) return { res: notSent(), sentFiles, stopped: true };
    }
    const res = await answerWaiting(base, task, { ...answer, first: plan.first }, { ask: opts.askText });
    if (!res.ok && res.code === 'none' && sentFiles > 0 && writes.answerEdit !== true) {
        return { res: { ok: true, task, head: '' }, sentFiles };
    }
    return { res, sentFiles };
}

/**
 * The person's answer changed until the agent takes it up (`POST <base>/tasks/<T…>/answer` `{do: "edit", text,
 * expect}`, `waiting.answer.edit`, spec 185): `expect` is the answer's `at` as read (another one there now: 409
 * `answer-changed`; taken up already: `taken`; none any more: `none`). The task keeps its place in the queue.
 */
export function editWaitingAnswer(base: string, task: string, answer: { text: string; expect: string }, opts: { timeoutMs?: number } = {}): Promise<WaitingAnswerResult> {
    const ref = researchTaskRef(task);
    const text = waitingAnswerText(answer.text);
    const expect = typeof answer.expect === 'string' && answer.expect.trim() && answer.expect.length <= 40 ? answer.expect : '';
    if (!ref || ref !== task || !text || !expect) return Promise.resolve(notSent());
    const body = JSON.stringify({ do: 'edit', text, expect });
    return bridgeRequest(base, `${base}|POST|tasks/${ref}/answer|${body}`, `${base}/tasks/${encodeURIComponent(ref)}/answer`,
        { method: 'POST', headers: JSON_TEXT, body }, waitingAnswerReply, opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS);
}

/** The whole text of the person's answer a task holds, or why it was not read. */
export type WaitingAnswerWholeResult = { ok: true; text: string; at?: string } | WaitingWriteRefused;

/** The bridge's answer to the whole text of an answer, typed (no text, or one longer than an answer: `invalid`). */
export function waitingAnswerWholeReply(status: number, body: unknown, retryAfter?: string | null): WaitingAnswerWholeResult {
    if (status >= 200 && status < 300) {
        const r = asRecord(body) ?? {};
        const text = typeof r.whole === 'string' ? waitingAnswerText(r.whole.replace(/\r\n?/g, '\n')) : null;
        if (!text) return { ok: false, code: 'invalid', status, retryAfter: null, reason: '' };
        const at = typeof r.at === 'string' && r.at.trim() && r.at.length <= 40 ? r.at : '';
        return { ok: true, text, ...(at ? { at } : {}) };
    }
    return refusal(status, body, retryAfter);
}

/**
 * Read the whole text of the person's answer a task holds (`GET <base>/tasks/<T…>/answer` → `{whole, at}`,
 * `waiting.answer.whole`): the queue and the status give only its excerpt; `at` is the `expect` of its change.
 */
export function getWaitingAnswerWhole(base: string, task: string, opts: { timeoutMs?: number } = {}): Promise<WaitingAnswerWholeResult> {
    const ref = researchTaskRef(task);
    if (!ref || ref !== task) return Promise.resolve(notSent());
    return bridgeRequest(base, `${base}|GET|tasks/${ref}/answer`, `${base}/tasks/${encodeURIComponent(ref)}/answer`,
        { method: 'GET' }, waitingAnswerWholeReply, opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS);
}

/**
 * The person's answer taken back until the agent takes it up (`POST <base>/tasks/<T…>/answer` `{do: "undo", expect}`,
 * `waiting.answer.edit`, spec 185 §5): the answer goes and the task waits again as it did before it (its letter's phase
 * and day sent kept; the place in the queue the answer gave undone). Refused as an edit is, and `no-undo` (409
 * `answer.no-undo`: the research kept no waiting of before it — it can only be changed).
 */
export function undoWaitingAnswer(base: string, task: string, answer: { expect: string }, opts: { timeoutMs?: number } = {}): Promise<WaitingAnswerResult> {
    const ref = researchTaskRef(task);
    const expect = typeof answer.expect === 'string' && answer.expect.trim() && answer.expect.length <= 40 ? answer.expect : '';
    if (!ref || ref !== task || !expect) return Promise.resolve(notSent());
    const body = JSON.stringify({ do: 'undo', expect });
    return bridgeRequest(base, `${base}|POST|tasks/${ref}/answer|${body}`, `${base}/tasks/${encodeURIComponent(ref)}/answer`,
        { method: 'POST', headers: JSON_TEXT, body }, waitingAnswerReply, opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS);
}

/** What a check of a site found (spec 175 K1.2): it works, only to be viewed there, it does not work. */
export type WaitingCheck = 'works' | 'view' | 'no';
export const WAITING_CHECKS: readonly WaitingCheck[] = ['works', 'view', 'no'];

/**
 * A check's note as it goes: NFC, trimmed, lines and tabs kept, any other control character out; '' for none;
 * null when longer than the research takes (nothing is sent then).
 */
export function waitingCheckNote(text: string | undefined): string | null {
    // eslint-disable-next-line no-control-regex
    const t = (text ?? '').normalize('NFC').replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, '').trim();
    return [...t].length <= WAITING_ANSWER_MAX ? t : null;
}

/** Where a check's answer goes: sealed as the app paired here, or through a device's gateway (its own origin). */
export type WaitingCheckTarget =
    | { mode: 'here'; base: string; researchId: string }
    | { mode: 'device'; base: string };

/** The body of a check's answer (`{check, text?, expect?}`), or null when it is not one the research takes. */
export function waitingCheckBody(answer: { check: string; text?: string; expect?: string }): Record<string, string> | null {
    if (!(WAITING_CHECKS as readonly string[]).includes(answer.check)) return null;
    const text = waitingCheckNote(answer.text);
    if (text === null) return null;
    const expect = typeof answer.expect === 'string' && answer.expect.trim() && answer.expect.length <= 40 ? answer.expect : undefined;
    return { check: answer.check, ...(text ? { text } : {}), ...(expect ? { expect } : {}) };
}

/**
 * The person's answer to a check of a site (spec 175 K1.2): `device/check/<T…>` sealed as the app paired here
 * (`device/x`), or through a device's gateway — never the bridge's plain `waiting/<T…>` (a check is the person's
 * word: 403 check.link). Answered as an answer: 200 the task back in the queue; 404 `none`; 409 `changed` (`at`:
 * the item's now, nothing written); 409 waiting.no-check → `no-answer`; 503 `busy`; the pairing gone: `unpaired`.
 * Never throws; a task, check or note it does not take: `invalid`, nothing sent.
 */
export async function postWaitingCheck(target: WaitingCheckTarget | null | undefined, task: string,
    answer: { check: WaitingCheck; text?: string; expect?: string }, opts: { timeoutMs?: number } = {}): Promise<WaitingAnswerResult> {
    const ref = researchTaskRef(task);
    const body = waitingCheckBody(answer);
    if (!target || !target.base || !ref || ref !== task || !body) return notSent();
    const path = `device/check/${encodeURIComponent(ref)}`;
    const timeoutMs = opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS;
    if (target.mode === 'device') {
        const json = JSON.stringify(body);
        return bridgeRequest(target.base, `${target.base}|POST|${path}|${json}`, `${target.base}/${path}`,
            { method: 'POST', headers: JSON_TEXT, body: json }, waitingAnswerReply, timeoutMs);
    }
    if (!target.researchId) return notSent();
    const job = (async (): Promise<WaitingAnswerResult> => {
        const r = await hereTunnel(target.base, target.researchId, { m: 'POST', p: path, b: body }, { timeoutMs });
        if (r.ok) return waitingAnswerReply(r.status, r.json, null);
        const code: WaitingWriteCode = r.code === 'unpaired' ? 'unpaired' : r.code === 'replay' ? 'replay' : r.code === 'network' ? 'network'
            : r.code === 'large' || r.code === 'bad' ? 'bad-body' : 'unknown';
        return { ok: false, code, status: r.status, retryAfter: null, reason: '' };
    })();
    noteOwnWrite(target.base, job);
    return job;
}

const retryNotSent = (): WaitingRetryRefused => ({ ok: false, code: 'bad', status: 0, reason: '' });
const retryNoAnswer = (): WaitingRetryRefused => ({ ok: false, code: 'down', status: 0, reason: '' });

/**
 * A task back to the agent (`POST <base>/waiting/<T…>` `{do: "retry",
 * expect}`, `waiting.retry`, spec 089): it goes to the front of the queue,
 * nothing is written as the person's answer, no agent starts. `expect`: the
 * item's `at` as read (another one now: 409 `changed`, nothing written).
 */
export async function retryWaiting(base: string, task: string, opts: { expect?: string; timeoutMs?: number } = {}): Promise<WaitingRetryResult> {
    const ref = researchTaskRef(task);
    if (!ref || ref !== task) return retryNotSent();
    const expect = typeof opts.expect === 'string' && opts.expect ? opts.expect : undefined;
    const body = JSON.stringify({ do: 'retry', ...(expect ? { expect } : {}) });
    const result = await bridgeRequest<WaitingRetryResult | WaitingWriteRefused>(base, `${base}|POST|waiting/${ref}|${body}`, `${base}/waiting/${encodeURIComponent(ref)}`,
        { method: 'POST', headers: JSON_TEXT, body }, (status, json) => waitingRetryReply(status, json), opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS);
    // No answer at all (not running, not in time) comes as the shared refusal: down.
    return result.ok || isRetryRefused(result) ? result : retryNoAnswer();
}

/**
 * A place's tasks back to the agent (`POST <base>/group/<key>` `{do: "retry"}`,
 * the key encoded): every item of it that can go back, at once, or none. The
 * answer's `retried` lists those it took back.
 */
export async function retryGroup(base: string, key: string, opts: { timeoutMs?: number } = {}): Promise<GroupRetryResult> {
    const path = waitingGroupPath(key);
    if (!path) return retryNotSent();
    const result = await bridgeRequest<GroupRetryResult | WaitingWriteRefused>(base, `${base}|POST|group/${path}|retry`, `${base}/group/${path}`,
        { method: 'POST', headers: JSON_TEXT, body: JSON.stringify({ do: 'retry' }) }, (status, json) => groupRetryReply(status, json),
        opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS);
    return result.ok || isRetryRefused(result) ? result : retryNoAnswer();
}

const RETRY_CODES: readonly string[] = ['changed', 'not', 'limit', 'none', 'app-only', 'bad', 'down', 'handed'];
function isRetryRefused(r: WaitingRetryRefused | WaitingWriteRefused): r is WaitingRetryRefused {
    return RETRY_CODES.includes(r.code) && !('retryAfter' in r);
}

/** A write of a task's finding (spec 109, `tasks.audit`). */
export type WaitingAuditDo = 'fix' | 'unfix' | 'keep' | 'unkeep';

export interface WaitingAuditDone {
    ok: true;
    /** The task written ('' = not said). */
    task: string;
    /** fix / unfix: the tasks it touched (the task and those split off it). */
    tasks: string[];
    /** fix: the tasks it woke (their images were saved already). */
    woke: string[];
    /** keep: since when the finding is left as it is (`kept.at`); unkeep: null; fix / unfix: absent. */
    kept?: { at: string } | null;
    /** The research's version after the write ('' = not said), and the one it was made on. */
    head: string;
    parent?: string;
}

export type WaitingAuditResult = WaitingAuditDone | WaitingWriteRefused;

/** The bridge's answer to a write of a task's finding, typed. */
export function waitingAuditReply(status: number, body: unknown, retryAfter?: string | null): WaitingAuditResult {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return refusal(0, null, null);
        const parent = isResearchHead(r.parent);
        const kept = r.kept === null ? null : asRecord(r.kept);
        return {
            ok: true, task: researchTaskRef(r.task) ?? '', tasks: taskList(r.tasks), woke: taskList(r.woke),
            ...(kept === null ? { kept: null } : kept ? { kept: { at: cleanText(kept.at, 40) } } : {}),
            head: isResearchHead(r.head) ?? '', ...(parent ? { parent } : {}),
        };
    }
    return refusal(status, body, retryAfter);
}

/**
 * A task's finding written (`POST <base>/waiting/<T…>` `{do, expect}`): fixed by
 * the research, the fix undone, left as it is, or offered again. `expect` (the
 * finding's `stamp` as read) goes only with `fix` and `keep`: another finding
 * now is 409 `changed`, nothing written; with `unfix`/`unkeep` it is a bad body.
 */
export function postWaitingAudit(base: string, task: string, what: WaitingAuditDo, opts: { expect?: string; timeoutMs?: number } = {}): Promise<WaitingAuditResult> {
    const ref = researchTaskRef(task);
    if (!ref || ref !== task || !['fix', 'unfix', 'keep', 'unkeep'].includes(what)) return Promise.resolve(notSent());
    const expect = (what === 'fix' || what === 'keep') && typeof opts.expect === 'string' && opts.expect ? opts.expect : undefined;
    const body = JSON.stringify({ do: what, ...(expect ? { expect } : {}) });
    return bridgeRequest(base, `${base}|POST|waiting/${ref}|${body}`, `${base}/waiting/${encodeURIComponent(ref)}`,
        { method: 'POST', headers: JSON_TEXT, body }, waitingAuditReply, opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS);
}

/** The research's preview of a task's fix, or why it was not read (404 `waiting.none`, 409 `audit.none`: gone). */
export type WaitingAuditPreviewResult = { ok: true; preview: AuditPreview } | WaitingWriteRefused;

/** The bridge's answer to the fix's preview, typed (an answer that is not a preview: `invalid`). */
export function waitingAuditPreviewReply(status: number, body: unknown, retryAfter?: string | null): WaitingAuditPreviewResult {
    if (status >= 200 && status < 300) {
        const preview = sanitizeAuditPreview(body);
        return preview ? { ok: true, preview } : { ok: false, code: 'invalid', status, retryAfter: null, reason: '' };
    }
    return refusal(status, body, retryAfter);
}

/**
 * Read what the fix of a task's finding would change (`GET
 * <base>/waiting/<T…>/fix`, spec 109 §2.2): computed by the research now,
 * nothing written.
 */
export function getWaitingAuditPreview(base: string, task: string, opts: { timeoutMs?: number } = {}): Promise<WaitingAuditPreviewResult> {
    const ref = researchTaskRef(task);
    if (!ref || ref !== task) return Promise.resolve(notSent());
    return bridgeRequest(base, `${base}|GET|waiting/${ref}/fix`, `${base}/waiting/${encodeURIComponent(ref)}/fix`,
        { method: 'GET' }, waitingAuditPreviewReply, opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS);
}

/** A task set aside until its images are tried again, as an item to save by hand, or why it was not read (`none`: set aside no more). */
export type WaitingLaterResult = { ok: true; item: LiveWaiting } | WaitingWriteRefused;

/** The bridge's answer to a set-aside task read alone, typed (not such a task's images: `invalid`). */
export function waitingLaterReply(status: number, body: unknown, retryAfter?: string | null): WaitingLaterResult {
    if (status < 200 || status >= 300) return refusal(status, body, retryAfter);
    const raw = asRecord(asRecord(body)?.item);
    const later = sanitizeQueueLater(raw?.later);
    const [item] = raw ? sanitizeWaiting([raw], true) : [];
    if (!item || !later || item.kind !== 'images' || !researchTaskRef(item.id)) return { ok: false, code: 'invalid', status, retryAfter: null, reason: '' };
    return { ok: true, item: { ...item, later } };
}

/** Read a set-aside task as an item to save by hand (`GET <base>/waiting/<T…>`, `waiting.later`); nothing changes by it. */
export function getWaitingLater(base: string, task: string, opts: { timeoutMs?: number } = {}): Promise<WaitingLaterResult> {
    const ref = researchTaskRef(task);
    if (!ref || ref !== task) return Promise.resolve(notSent());
    return bridgeRequest(base, `${base}|GET|waiting/${ref}`, `${base}/waiting/${encodeURIComponent(ref)}`,
        { method: 'GET' }, waitingLaterReply, opts.timeoutMs ?? WAITING_WRITE_TIMEOUT_MS);
}

/** A file's type as it goes: the browser's, else by its extension (a TIFF or HEIC often has none). */
const EXT_MIME: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic', pdf: 'application/pdf',
};
export function taskImageMime(file: { type?: string; name?: string }): string {
    return file.type || EXT_MIME[fileExt(file.name ?? '')] || 'application/octet-stream';
}

/** A file's SHA-256, once per file (a try again or a Replace does not read it again); large files in a worker. */
const shaOfFile = new WeakMap<Blob, Promise<string>>();
export function taskImageSha(file: Blob): Promise<string> {
    let sha = shaOfFile.get(file);
    if (!sha) {
        sha = sha256OfBlob(file);
        shaOfFile.set(file, sha);
        sha.catch(() => shaOfFile.delete(file));
    }
    return sha;
}

export interface TaskImageOptions {
    /** The number it goes as (`X-Strom-Image`); absent: the research tells it by the name or the order. */
    image?: number | null;
    /** Replace the image saved at that number (`X-Strom-Replace: 1`). */
    replace?: boolean;
    /** The research's limit (`accepts.media.max`). */
    maxBytes?: number | null;
    timeoutMs?: number;
    /** Bytes sent so far of all (while the file goes). */
    onProgress?: (sent: number, total: number) => void;
}

/**
 * An image of a book for a task waiting for it (`PUT <base>/media/<sha256>`
 * with `X-Strom-Task`, `X-Strom-Image`, `X-Strom-Replace`, `X-Strom-Name`;
 * `accepts.media.taskImages`). The research saves it into the task's folder as
 * `<n>.<ext>` and brings the task back with its last missing image (`woken`).
 * Its progress is said while it goes (XMLHttpRequest; without it, none).
 */
export async function uploadTaskImage(base: string, task: string, file: Blob & { name?: string }, opts: TaskImageOptions = {}): Promise<TaskImageResult> {
    const ref = researchTaskRef(task);
    if (!ref || ref !== task) return notSent();
    const image = opts.image ?? null;
    if (image !== null && (!Number.isInteger(image) || image < 1 || image > MAX_IMAGE_NUMBER)) return notSent();
    if (file.size > (opts.maxBytes ?? DEFAULT_MEDIA_MAX_BYTES)) return { ok: false, code: 'too-large', status: 0, retryAfter: null, reason: '' };
    let sha: string;
    try {
        sha = await taskImageSha(file);
    } catch {
        return notSent();
    }
    const headers = uploadHeaders({ mimeType: taskImageMime(file), name: file.name || 'image' }, { task: ref });
    if (image !== null) headers['X-Strom-Image'] = String(image);
    if (opts.replace) headers['X-Strom-Replace'] = '1';
    const key = `${base}|PUT|media/${sha}|${ref}|${image ?? ''}|${opts.replace ? 1 : 0}`;
    const running = inFlight.get(key);
    if (running) return running as Promise<TaskImageResult>;
    const job = sendWithProgress(`${base}/media/${sha}`, headers, file,
        opts.timeoutMs ?? bridgeFileTimeoutMs(base, Math.max(FILE_MIN_TIMEOUT_MS, file.size / 2000)), opts.onProgress)
        .then(res => res ? taskImageReply(res.status, res.body, res.retryAfter) : noAnswer());
    inFlight.set(key, job);
    void job.finally(() => inFlight.delete(key));
    noteOwnWrite(base, job);
    return job;
}

/** One PUT of a file, its progress said (XMLHttpRequest; fetch where there is none); null: no answer. Never throws. */
function sendWithProgress(url: string, headers: Record<string, string>, body: Blob, timeoutMs: number,
    onProgress?: (sent: number, total: number) => void): Promise<{ status: number; body: unknown; retryAfter: string | null } | null> {
    const target = withAppVersion(url);
    const parse = (text: string): unknown => {
        try { return JSON.parse(text); } catch { return null; }
    };
    // A device of the home network (spec 094 §4, 4.4): its bridge is reached through the gateway, which only `fetch`
    // goes through; the file's own way there says how far it is (`onProgress` of the request, device-bridge.ts).
    if (typeof XMLHttpRequest !== 'function' || parseDeviceBridge(url)) {
        if (typeof fetch !== 'function') return Promise.resolve(null);
        return (async () => {
            const ctl = typeof AbortController === 'function' ? new AbortController() : null;
            const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
            try {
                const res = await fetch(target, { method: 'PUT', mode: 'cors', credentials: 'omit', cache: 'no-store', headers, body, signal: ctl?.signal,
                    ...(onProgress ? { onProgress: (done: number) => onProgress(Math.min(done, body.size), body.size) } : {}) } as RequestInit);
                let text = '';
                try { text = await res.text(); } catch { /* the status alone */ }
                onProgress?.(body.size, body.size);
                return { status: res.status, body: parse(text), retryAfter: res.headers?.get?.('Retry-After') ?? null };
            } catch {
                return null;
            } finally {
                if (timer) clearTimeout(timer);
            }
        })();
    }
    return new Promise(resolve => {
        let xhr: XMLHttpRequest;
        try {
            xhr = new XMLHttpRequest();
            xhr.open('PUT', target, true);
            xhr.withCredentials = false;
            xhr.timeout = timeoutMs;
            for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
        } catch {
            resolve(null);
            return;
        }
        if (onProgress && xhr.upload) {
            xhr.upload.onprogress = (e: ProgressEvent) => onProgress(e.loaded, e.lengthComputable ? e.total : body.size);
        }
        xhr.onload = () => resolve({ status: xhr.status, body: parse(xhr.responseText ?? ''), retryAfter: xhr.getResponseHeader('Retry-After') });
        xhr.onerror = () => resolve(null);
        xhr.ontimeout = () => resolve(null);
        xhr.onabort = () => resolve(null);
        try {
            xhr.send(body);
        } catch {
            resolve(null);
        }
    });
}

// ==================== AN ANSWER'S DRAFT ====================

/** Where an answer's draft waits on this device (per tree and task). */
export const WAITING_DRAFT_PREFIX = 'strom.waiting.draft.';
/** Most of a draft kept (the field takes 4000). */
const MAX_DRAFT = 8000;

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const draftStorage = (): DraftStorage | null => {
    try {
        return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
        return null;
    }
};

/** The draft's key (`strom.waiting.draft.<treeId>.<T…>`), or null for an id not a task's. */
export function waitingDraftKey(treeId: string, task: string): string | null {
    const ref = researchTaskRef(task);
    return ref && ref === task && treeId && treeId.length <= 200 ? `${WAITING_DRAFT_PREFIX}${treeId}.${ref}` : null;
}

/** An answer's draft ('' = none, or storage not there). */
export function readWaitingDraft(treeId: string, task: string, storage: DraftStorage | null = draftStorage()): string {
    const key = waitingDraftKey(treeId, task);
    if (!key || !storage) return '';
    try {
        const v = storage.getItem(key);
        return typeof v === 'string' ? v.slice(0, MAX_DRAFT) : '';
    } catch {
        return '';
    }
}

/** Keep an answer's draft (blank: it goes). Storage refused (private window, full): nothing kept, nothing thrown. */
export function writeWaitingDraft(treeId: string, task: string, text: string, storage: DraftStorage | null = draftStorage()): void {
    const key = waitingDraftKey(treeId, task);
    if (!key || !storage) return;
    try {
        if (text.trim()) storage.setItem(key, text.slice(0, MAX_DRAFT));
        else storage.removeItem(key);
    } catch { /* not kept */ }
}

/** Drop an answer's draft (the answer saved, or the task waits no more). */
export function clearWaitingDraft(treeId: string, task: string, storage: DraftStorage | null = draftStorage()): void {
    writeWaitingDraft(treeId, task, '', storage);
}

// ==================== THE OPTIMISTIC MOVE ====================

/**
 * A row moved before the research said so: to which phase (or gone: the
 * research waits on it no more), and until when it holds without the status
 * agreeing (Infinity while the write runs).
 */
export interface WaitingPending {
    phase: WaitingPhase;
    /** When it was marked sent (ISO; phase 'sent'). */
    sentAt?: string;
    /** The day it was marked sent for ("2026-11-24"; phase 'sent', a day chosen or changed). */
    sentDay?: string;
    gone?: boolean;
    until: number;
}

/** How long a written move holds while the status still says otherwise (a status asked before the write). */
export const WAITING_SETTLE_MS = 15_000;

/** The items as shown: each pending move applied (the research's list untouched). */
export function applyWaitingPending<T extends LiveWaiting>(items: readonly T[], pending: ReadonlyMap<string, WaitingPending>, now = Date.now()): T[] {
    if (pending.size === 0) return [...items];
    const out: T[] = [];
    for (const w of items) {
        const p = pending.get(w.id);
        if (!p || p.until < now) {
            out.push(w);
            continue;
        }
        if (p.gone) continue;
        if (p.phase === waitingPhase(w)) {
            // A sent item's day changed here: shown at once.
            out.push(p.phase === 'sent' && p.sentDay && p.sentDay !== w.sentDay ? { ...w, sentDay: p.sentDay } : w);
        } else if (p.phase === 'sent') {
            out.push({ ...w, phase: 'sent', ...(p.sentAt ? { sentAt: p.sentAt } : {}), ...(p.sentDay ? { sentDay: p.sentDay } : {}) });
        } else {
            const back = { ...w };
            delete back.phase;
            delete back.sentAt;
            delete back.sentDay;
            out.push(back);
        }
    }
    return out;
}

/**
 * Drop the moves the research's list now agrees with (the item in that phase,
 * or gone), and those whose time ran out. A move whose write still runs stays.
 */
export function settleWaitingPending(pending: Map<string, WaitingPending>, items: readonly LiveWaiting[], now = Date.now()): void {
    for (const [id, p] of [...pending]) {
        if (p.until === Infinity) continue;
        const w = items.find(x => x.id === id);
        // A day changed here holds until the research says that day (an older one says none: the phase is enough).
        const agrees = !!w && !p.gone && waitingPhase(w) === p.phase && (p.phase !== 'sent' || !p.sentDay || !w.sentDay || w.sentDay === p.sentDay);
        if (p.until < now || !w || agrees) pending.delete(id);
    }
}


// ==================== THE DAY OF A SENT (spec 149) ====================

/** A day of the calendar "YYYY-MM-DD" (ASCII digits, a real date), else ''. */
export function calendarDay(v: unknown): string {
    if (typeof v !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v)) return '';
    const t = Date.parse(`${v}T12:00:00Z`);
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? v : '';
}

/** A moment's day on this device's calendar ("2026-11-24"). */
export function localDayOf(ms: number): string {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** How the research keeps a day given (not a moment): its noon in UTC. */
const GIVEN_DAY = 'T12:00:00.000Z';

/**
 * The day an item was sent: the research's `sentDay` when it says it, else the day of its `sentAt` as the research
 * reads it (a day given is kept as its noon UTC: that day; a moment: its day on this calendar); '' when none.
 */
export function waitingSentDayOf(w: { sentDay?: string; sentAt?: string }): string {
    const said = calendarDay(w.sentDay);
    if (said) return said;
    const at = w.sentAt ?? '';
    if (calendarDay(at)) return at;
    if (at.endsWith(GIVEN_DAY) && calendarDay(at.slice(0, 10))) return at.slice(0, 10);
    const ms = Date.parse(at);
    return Number.isFinite(ms) ? localDayOf(ms) : '';
}

/** Whole days from one day to another by the calendar (never by 24 hours of a clock); NaN when either is no day. */
export function calendarDaysBetween(from: string, to: string): number {
    const n = (d: string): number => {
        const v = calendarDay(d);
        return v ? Date.UTC(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10))) / 86_400_000 : NaN;
    };
    return n(to) - n(from);
}

/** A day "YYYY-MM-DD" as a date of this calendar (its noon: never the day beside it). */
export function dateOfDay(day: string): Date | null {
    const v = calendarDay(day);
    return v ? new Date(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10)), 12) : null;
}

/** A day short ("24. 11.", "11/24"), in the UI language; '' when it is no day. */
export function waitingDayShort(day: string, lang: string): string {
    const d = dateOfDay(day);
    return d ? d.toLocaleDateString(lang, { day: 'numeric', month: 'numeric' }) : '';
}

/** A day whole ("24. 11. 2026", "11/24/2026"), in the UI language; '' when it is no day. */
export function waitingDayLong(day: string, lang: string): string {
    const d = dateOfDay(day);
    return d ? d.toLocaleDateString(lang, { day: 'numeric', month: 'numeric', year: 'numeric' }) : '';
}

/** How many days ago a day was ("3 days ago", "yesterday", "today"), by the calendar, in the UI language. */
export function waitingDayAgo(day: string, now: number, lang: string): string {
    const days = Math.max(0, calendarDaysBetween(day, localDayOf(now)));
    if (!Number.isFinite(days)) return '';
    try {
        return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(-days, 'day');
    } catch {
        return `${days}`;
    }
}

/** A day the bridge takes for a Sent: a day of the calendar, not after today (this device's calendar). */
export function sentDayAllowed(day: string, now: number): boolean {
    return !!calendarDay(day) && calendarDaysBetween(day, localDayOf(now)) >= 0;
}

/** A day as a toast or a row says it: short in this year ("24. 11."), whole in another ("24. 11. 2025"). */
export function waitingDayShown(day: string, now: number, lang: string): string {
    return day.slice(0, 4) === localDayOf(now).slice(0, 4) ? waitingDayShort(day, lang) : waitingDayLong(day, lang);
}

/** The same of a day or a moment ("2026-12-27T09:12:00Z": its day on this device); what is neither stays as it came. */
export function momentDayShown(at: string, now: number, lang: string): string {
    const ms = at.includes('T') ? Date.parse(at) : NaN;
    return waitingDayShown(Number.isNaN(ms) ? at : localDayOf(ms), now, lang) || at;
}
