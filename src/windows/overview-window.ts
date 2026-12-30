/**
 * The Research overview in a window of its own (spec 079 §6, K3): what the
 * main window and the overview window agree on.
 *
 * - `research-state` (main → overview window): a snapshot of what the
 *   overview draws from (`OverviewResearchState`). The main window builds it
 *   from the followed research's session, else from the open tree's research
 *   viewed without following, plus what only the main window knows (the
 *   switch that turns the research on, following in the tree, the lines'
 *   writes under way, hypotheses asked). It crosses
 *   as a structured clone: no EventSource, timers, promises, functions or DOM
 *   nodes, and nothing of the bridge's address or token — the window never
 *   talks to the bridge.
 * - `research-action` (overview window → main): one of `OVERVIEW_ACTION_IDS`
 *   with its arguments; the main window runs it with today's functions. An
 *   action with a `reqId` gets its outcome back (`research-action-result`).
 *   The queue's pages and its search (`queue-list`) are such answers: the
 *   window keeps its own lists, the main window reads each page for it.
 * - 6g: while an overview window is open the main window draws no overview
 *   of its own; ⤢ and Research › Research overview bring that window to the
 *   front. The main window's wiring tells this module (`setOverviewWindowProbe`),
 *   so the UI asks here without importing the windows' start.
 */

import { readBrowserFixAsk, type BrowserFixAsk } from '../browser-fix-bridge.js';
import type { WaitingScope } from '../research-waiting.js';
import type { TreeId } from '../types.js';
import { overviewSectionKey, type OverviewSectionKey } from './window-role.js';
import type { LiveSession, OverviewViewing } from '../ui/research-ui.js';
import { QUEUE_TASK_KINDS, RESEARCH_LINK_ACTIONS, imageNumber, researchBranchRef, type QueueTaskKind, type ResearchConflictTake, type ResearchLinkAction, type ReviewDecidedDid } from '../research-link.js';
import { HANDOVER_TASKS_MAX, handoverLineRef } from '../task-handover.js';
import type { WaitingWay } from '../waiting-way.js';
import type { ConflictRowState } from '../ui/waiting-decide-ui.js';
import type { AsideDo } from '../research-aside.js';
import { deletedAskAnswer } from '../research-deleted-ask.js';
import { sanitizeTaskOrderWas, type TaskOrderWas } from '../research-directions-write.js';
import { queueQuery, type QueueFilter } from '../research-queue-pages.js';
import { sanitizeQueueBulkRequest, type QueueBulkRequest } from '../research-queue-bulk.js';
import { readDiaryQuery, type DiaryQuery } from '../research-diary.js';
import { readReviewWindowWrite, type ReviewWindowWrite } from '../research-review-write.js';
import { decidedDids, decidedQuery } from '../research-decided-pages.js';
import { calendarDay } from '../research-waiting-write.js';
import type { KnowsHouseRow } from '../knows-houses.js';

/** Raised when the snapshot's shape changes in a way an older window cannot read. */
export const OVERVIEW_STATE_VERSION = 1;

// ==================== THE SNAPSHOT ====================

/** Where the overview is drawn from: the followed research, its bridge without following, or the tree only. */
export type OverviewSource = 'live' | 'bridge' | 'tree';

/** A session's fields that cross windows: all but the bridge's addresses and what lives only in the main window. */
export type OverviewSessionData = Omit<LiveSession, 'bridge' | 'es' | 'timer' | 'statusSoon' | 'chain'>;

/** The overview opened without following, as the renderer reads it (its session is `OverviewResearchState.session`). */
export type OverviewViewingData = Pick<OverviewViewing, 'treeId' | 'researchId' | 'kind' | 'follow' | 'refreshedAt' | 'working' | 'agentStarted' | 'logHead' | 'waitingAt'>;

/** A line's write that the bridge refused, said at its row. */
export interface OverviewLineProblem {
    id: string;
    text: string;
    tone: 'warn' | 'danger';
    /** "Try again" is offered (the action `line-retry`). */
    retry: boolean;
}

/** The lines' state the main window holds (research-directions-ui). */
export interface OverviewLinesState {
    /** The line selected for the queue and the light in the tree ('all': none). */
    selected: string;
    /** The order shown while its write is on its way (null: the status's order). */
    pendingOrder: string[] | null;
    /** The order is being written. */
    orderSaving: boolean;
    /** Lines whose state write is on its way. */
    busy: string[];
    /** Their look (past 120 ms: the spinner and the words), as the main window draws them. */
    shown?: { id: string; label: string; shown: boolean }[];
    problems: OverviewLineProblem[];
    /** The bridge said its research is an archive: the lines are read-only. */
    archive: boolean;
    /**
     * The suggested directions (spec 183 §8) as the main window holds them: unfolded, "Closed (N)" unfolded and
     * its list read there (null: being read), a refused read, and the notes of suggestions that no longer apply.
     * Their writes' state goes as the lines' (`busy`, `problems`, keyed by the suggestion). Absent: folded.
     */
    suggest?: OverviewSuggestState;
}

/** The suggested directions' state the main window holds (spec 183 §8). */
export interface OverviewSuggestState {
    open: boolean;
    closedOpen: boolean;
    /** The closed ones read (null: being read, or a refused read in `closedProblem`). */
    closed: unknown[] | null;
    closedProblem: { text: string; tone: 'warn' | 'danger'; retry: boolean } | null;
    /** Suggestions that no longer apply, where they were (the print they were said for). */
    gone: { id: string; rev: string; at: number }[];
    /** Closed ones that no longer apply. */
    closedGone: string[];
}

/** What the overview shows that only the main window knows. */
export interface OverviewExtras {
    /** Where each waiting item's main button leads, as the main window (its tree, its bridge) has it (B091; absent: nowhere). */
    waitingWays?: Record<string, WaitingWay>;
    /** What a conflict's row says of its decision, by item (being written, not gone through). */
    conflictRows?: Record<string, ConflictRowState>;
    /** The switch that turns the research on and off (researchLiveState); null: none here. */
    liveSwitch: { on: boolean; pending: 'starting' | 'stopping' | null; canStart: boolean; canStop: boolean; ended: 'stopped' | 'idle' | null; note: { text: string; command?: string } | null } | null;
    /** An archive, or a research waiting for its agent: nobody to follow. */
    agentless: boolean;
    /** No agent known to work now (agentless, or its mode not known yet). */
    noAgent: boolean;
    /** ◎ following in the tree and the view it runs in; the run followed (spec 126 U10 §7; absent or null: none). */
    follow: { on: boolean; view: 'family' | 'fan' | 'map' | null; run?: string | null };
    lines: OverviewLinesState;
    /** Hypotheses asked of the research and waiting for its answer, and the list of proposals accepted at once. */
    hypotheses: { pending: Record<string, unknown>; batch: unknown | null };
    /** Tasks whose own place in the queue is being written, and what a refused one says (by task). */
    taskOrder: { busy: string[]; problems: Record<string, string>; shown?: { id: string; label: string; shown: boolean }[] };
    /**
     * The tree's "Verifying" (spec 065 §10k) as the main window has it: facts waiting, Stop and the bulk
     * verification offered (null: the research does not verify, or its bridge does not answer).
     */
    verify?: OverviewVerifyState | null;
    /**
     * The houses of the tree the research knows (spec 145 T9 §7, `knowsHousesNow`) as the main window reads them
     * (its bridge's `GET /houses`); absent: none (no research with houses, a tree without houses).
     */
    houses?: KnowsHouseRow[];
    /** The group the evidence pill lights up in the main window's tree now: its kind and the pill's name (null: none). */
    highlight?: OverviewHighlight | null;
    /** Research for this tree has its group "Work outside the directions" (offLineSettingsOffered); absent: not. */
    offLineSettings?: boolean;
    /** "Work on the queue…" starting (waiting buttons 3a, 3b) as the main window has it; absent or null: none. */
    queueStart?: { phase: 'starting' | 'silent'; startedAt: number } | null;
    /** Every start of the research's work (spec 126 U10): the general run's (scope 'queue') and the directions' runs (their ids). */
    runStarts?: Array<{ scope: string; view: { phase: 'starting' | 'silent'; startedAt: number } }>;
    /** "Follow live" starting in the main window (waiting buttons §11.2): its step; absent or null: none. */
    followStart?: 'connect' | 'tree' | null;
    /** Rows of "Awaiting action" whose file the main window writes for this window now (§11.2); absent: none. */
    fileSending?: string[];
    /** Places whose queries' text the main window reads for this window now (§11.2); absent: none. */
    noteReading?: string[];
    /** Stop of the tree's verification asked for this window and written by the main window now (§11.2); absent: not. */
    verifyStopping?: boolean;
    /** Rows of "Awaiting action" whose own write is confirmed now ("saving") or was refused (§7); absent: none. */
    waitingWrite?: { saving: string[]; refused: { id: string; text: string; tint: boolean; retry: boolean }[] } | null;
    /**
     * The diary as the main window's overview showed it when the overview moved here (spec 142 §7: the day,
     * the direction, the sessions unfolded, the reads), for its research; taken with the window's first
     * snapshot of that research. Absent: none.
     */
    diary?: { researchId: string; read: unknown; view: unknown } | null;
    /**
     * The Queue's filter by tags as the main window's overview had it when the overview moved here (spec 180
     * K2.3), taken with the window's first snapshot of that research (read again there). Absent: none.
     */
    queueFilter?: unknown;
    /** Awaiting action's place and phase picked in the main window's overview (spec 180 K2.3), as the Queue's filter. */
    waitingFilter?: unknown;
    /** The overview's sections in windows of their own now (spec 161 §3: the overview's window draws a row for each); absent: none. */
    sectionWindows?: OverviewSectionKey[];
    /**
     * A task for the agent (spec 173 U4 §9) as the main window has it: its gate and the undo's (null: not offered,
     * 'offRun': greyed), whether tasks can be read, and the research's tasks known there (their raw records, read
     * again here). The task is given and its changes shown in the main window. Absent: none.
     */
    agentTask?: { gate: 'on' | 'offRun' | null; undo: 'on' | 'offRun' | null; read: boolean; tasks: unknown[] } | null;
    /**
     * The items of Awaiting action the card's ! lit for one person in the main window (1209 N1), lit here too;
     * `why`: none of them can be answered here. Absent or null: none lit.
     */
    waitingFocus?: { ids: string[]; why: boolean } | null;
    /**
     * Runs of the agent reconsidering tasks (spec 194 U4 §1) as the main window knows them: asked there, asked to
     * stop, refused for want of an agent (by research). Absent: none.
     */
    review?: { own: string[]; stopping: string[]; agentless: string[] } | null;
}

/** The tree's verification as the overview's "Verifying" block draws it. */
export interface OverviewVerifyState {
    waiting: number;
    stop: boolean;
    bulk: boolean;
    /** "Show in the queue" beside the waiting facts (`queue.kind`); absent: not offered. */
    queue?: boolean;
}

/** A highlight of people in the main window's tree (evidence-ui's group: `changed`, `direction`, `direction-found`, …). */
export interface OverviewHighlight {
    kind: string;
    label: string;
}

/** `research-state`: the overview's whole state as the main window has it now. */
export interface OverviewResearchState {
    v: typeof OVERVIEW_STATE_VERSION;
    /** When it was taken (ms): a frozen state says "as of" it (§6 state 5). */
    at: number;
    treeId: TreeId | null;
    /** The open tree's name (the window's title). */
    treeName: string;
    /** The open tree's research (null: a tree without research, §6 state 4). */
    researchId: string | null;
    /** The research's name as the overview says it. */
    researchName: string;
    /** Where it is drawn from (null: nothing to draw). */
    source: OverviewSource | null;
    /** The research's bridge answers now. */
    bridgeUp: boolean;
    /** The session the overview draws (null: nothing to draw). */
    session: OverviewSessionData | null;
    /** Opened without following (null: following, or nothing). */
    viewing: OverviewViewingData | null;
    extras: OverviewExtras;
    /** The open tree is locked in the main window: nothing of its research is sent (the window says it is locked). */
    locked?: boolean;
    /**
     * The research's last status as the main window has it (`researchStatusOf`), and whether its bridge answers
     * there now: the window reads its features (Accept proposals, a hypothesis decided in place, a device's sends)
     * as the main window does. Its lists that the session carries are left out (null: no status there).
     */
    status?: OverviewStatusData | null;
}

/** The research's status as it crosses (`OverviewResearchState.status`). */
export interface OverviewStatusData {
    status: Record<string, unknown>;
    up: boolean;
}

/** A status's lists the session carries already (`OverviewResearchState.session`): not sent twice. */
const STATUS_IN_SESSION = ['waiting', 'queue', 'working', 'researches'] as const;

/** The research's status as it crosses to the overview window (its lists the session carries left out). */
export function overviewStatusData(status: object, up: boolean, secrets: readonly string[]): OverviewStatusData {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(status)) {
        if ((STATUS_IN_SESSION as readonly string[]).includes(k)) continue;
        const c = cloneSafe(v, secrets);
        if (c !== undefined) out[k] = c;
    }
    return { status: out, up };
}

/**
 * The status the overview window reads (null: none): the snapshot's, with the lists the session carries
 * (empty without a session).
 */
export function overviewStatusFrom(state: OverviewResearchState, session: Pick<LiveSession, typeof STATUS_IN_SESSION[number]> | null): OverviewStatusData | null {
    const st = state.status;
    if (!st || typeof st !== 'object' || !st.status || typeof st.status !== 'object') return null;
    const lists: Record<string, unknown> = {};
    for (const k of STATUS_IN_SESSION) lists[k] = session?.[k] ?? [];
    return { status: { ...st.status, ...lists }, up: st.up === true };
}

/** The parts of a bridge's address a snapshot never carries: the address itself and its token. */
export function bridgeSecrets(...bases: (string | null | undefined)[]): string[] {
    const out = new Set<string>();
    for (const base of bases) {
        if (!base) continue;
        out.add(base);
        try {
            const url = new URL(base);
            // The token is a long path segment (short ones are words of the path, not secrets).
            for (const part of url.pathname.split('/')) if (part.length >= 16) out.add(part);
            if (url.search.length > 1) out.add(url.search.slice(1));
        } catch { /* not a URL: the string alone */ }
    }
    return [...out];
}

function isPlainObject(v: object): boolean {
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
}

/**
 * A copy that a structured clone takes and that names no secret: plain
 * objects, arrays, Maps and Sets copied; strings that hold a secret, and
 * functions, DOM nodes, promises, timers or any other class instance left
 * out (a Map's or Set's such entry too).
 */
export function cloneSafe(value: unknown, secrets: readonly string[] = [], seen = new WeakMap<object, unknown>()): unknown {
    if (value === null || value === undefined) return value;
    switch (typeof value) {
        case 'string':
            return secrets.some(s => s && value.includes(s)) ? undefined : value;
        case 'number':
        case 'boolean':
            return value;
        case 'bigint':
        case 'function':
        case 'symbol':
            return undefined;
    }
    const obj = value as object;
    if (seen.has(obj)) return seen.get(obj);
    if (Array.isArray(obj)) {
        const out: unknown[] = [];
        seen.set(obj, out);
        for (const x of obj) {
            const c = cloneSafe(x, secrets, seen);
            out.push(c === undefined ? null : c);
        }
        return out;
    }
    if (obj instanceof Map) {
        const out = new Map<unknown, unknown>();
        seen.set(obj, out);
        for (const [k, v] of obj) {
            const ck = cloneSafe(k, secrets, seen);
            const cv = cloneSafe(v, secrets, seen);
            if (ck !== undefined && (cv !== undefined || v === undefined)) out.set(ck, cv);
        }
        return out;
    }
    if (obj instanceof Set) {
        const out = new Set<unknown>();
        seen.set(obj, out);
        for (const x of obj) {
            const c = cloneSafe(x, secrets, seen);
            if (c !== undefined) out.add(c);
        }
        return out;
    }
    if (obj instanceof Date) return new Date(obj.getTime());
    if (!isPlainObject(obj)) return undefined;
    const out: Record<string, unknown> = {};
    seen.set(obj, out);
    for (const [k, v] of Object.entries(obj)) {
        const c = cloneSafe(v, secrets, seen);
        if (c !== undefined) out[k] = c;
    }
    return out;
}

/** Fields of a session that never cross (the bridge's addresses, the stream, timers, the promise chain). */
const SESSION_LOCAL = new Set(['bridge', 'es', 'timer', 'statusSoon', 'chain']);

/** A session as it crosses to the overview window. */
export function overviewSessionData(s: LiveSession, secrets: readonly string[]): OverviewSessionData {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s)) {
        if (SESSION_LOCAL.has(k)) continue;
        const c = cloneSafe(v, secrets);
        if (c !== undefined) out[k] = c;
    }
    return out as unknown as OverviewSessionData;
}

/**
 * A session the overview's renderer can draw in the overview window: the
 * snapshot's data with an empty bridge (nothing there may reach it) and none
 * of the main window's stream or timers.
 */
export function overviewSessionFromData(data: OverviewSessionData): LiveSession {
    return {
        ...data,
        bridge: { base: '', status: '', ged: '', events: '', log: '' },
        es: null,
        timer: null,
        statusSoon: null,
        chain: Promise.resolve(),
    } as LiveSession;
}

/** An empty state: no tree, no research (the window's state 4 until the main window says more). */
export function emptyOverviewExtras(): OverviewExtras {
    return {
        liveSwitch: null,
        agentless: false,
        noAgent: false,
        follow: { on: false, view: null },
        lines: { selected: 'all', pendingOrder: null, orderSaving: false, busy: [], problems: [], archive: false },
        hypotheses: { pending: {}, batch: null },
        taskOrder: { busy: [], problems: {} },
        verify: null,
        highlight: null,
    };
}

/** A `research-state` read safely (null: not one this window can draw). */
export function readOverviewState(raw: unknown): OverviewResearchState | null {
    if (!raw || typeof raw !== 'object') return null;
    const s = raw as Partial<OverviewResearchState>;
    if (s.v !== OVERVIEW_STATE_VERSION || typeof s.at !== 'number' || !s.extras || typeof s.extras !== 'object') return null;
    if (s.session !== null && (typeof s.session !== 'object' || s.session === undefined)) return null;
    return s as OverviewResearchState;
}

// ==================== THE ACTIONS ====================

/**
 * The research actions an overview window asks the main window for (§6
 * table), each with its arguments. "⋯ Edit panel" is none: the window does
 * it itself (the choices live in localStorage).
 */
export type OverviewAction =
    // ---- the tree in the main window (it comes to the front: OVERVIEW_ACTIONS_TO_MAIN) ----
    /** A person of a row: centred in the main window's tree (following there pauses). */
    | { action: 'show-person'; args: { personId: string } }
    /** "Show changed in tree": the people of the changes the progress shows, lit up. */
    | { action: 'show-people'; args: { title: string; personIds: string[] } }
    /** A line's people lit up in the tree. */
    | { action: 'show-direction'; args: { directionId: string } }
    /** "{n} persons" of what a line found: those people lit up in the tree. */
    | { action: 'direction-found'; args: { directionId: string } }
    /**
     * A conflict's or hypothesis's row of "What the research knows": its person's research dialog (a tree
     * satellite's too: at a hypothesis's variant, the research edges' section, the question).
     */
    | { action: 'person-research'; args: { personId: string; conflict?: string; hypo?: string; variant?: string; edge?: boolean; questions?: boolean } }
    /** A house's row of "What the research knows" (spec 145 T9 §7): its page in the main window, at What is not known. */
    | { action: 'open-house'; args: { houseId: string; section?: 'unknown' } }
    /** A list's task in the Queue (spec 190 §9): Lists of people in the main window, on the list or its waiting row. */
    | { action: 'open-list'; args: { listId: string } }
    /** A task's handing over (spec 201): its dialog, once more, back to the queue, waited on. */
    | { action: 'handover'; args: { do: 'give' | 'again' | 'take-back' | 'snooze' | 'return' | 'accept' | 'undo' | 'review' | 'review-stop' | 'left' | 'same' | 'other'; task: string; tasks?: string[]; all?: true } }
    /** The tasks of a whole line in one file. */
    | { action: 'handover'; args: { do: 'line'; line: { id: string; name: string; n: number } } }
    /** "Where evidence is missing": the tree overview's Data quality. */
    | { action: 'tree-overview'; args?: Record<string, never> }
    /** A place's questions of "Awaiting action" (the places dialog). */
    | { action: 'waiting-places'; args: { focus?: string } }
    /** The text of all a place's queries with Copy. */
    | { action: 'waiting-group-note'; args: { group: string; name: string } }
    /** "Add images" at a task (the main window's upload dialog; files dropped on the row come along). */
    | { action: 'waiting-images'; args: { itemId: string; files?: File[] } }
    /** A line's form: edit it, or a new line. */
    | { action: 'line-edit'; args: { directionId: string } }
    | { action: 'line-new'; args?: Record<string, never> }
    /** "Verify facts in the tree…" of the tree's "Verifying": the main window's bulk dialog (spec 065 10l). */
    | { action: 'verify-bulk'; args?: Record<string, never> }
    /** The tree's choice beside "Outside the directions": Research for this tree at it. */
    | { action: 'offline-settings'; args?: Record<string, never> }
    /** Settings… of "Faster by downloading" (spec 105 §3): Research for this tree at Books. */
    | { action: 'books-settings'; args?: Record<string, never> }
    /** "Settings ›" beside the most runs at once reached (spec 126 U10): Research for this tree at that setting. */
    | { action: 'runs-settings'; args?: Record<string, never> }
    // ---- in the main window, it stays where it is ----
    /** A row hovered: its card lit up in the main window's tree (null: none). */
    | { action: 'hover-person'; args: { personId: string | null } }
    /** Stop of the tree's "Verifying": the research drops what it has not begun to verify. */
    | { action: 'verify-stop'; args?: Record<string, never> }
    /** Stop of one run (spec 126 U10 §4): it finishes its task and takes no next one. Answers `{ ok }` or `{ ok: false, text }`. */
    | { action: 'run-stop'; args: { run: string; finish?: boolean } }
    /** The main window's highlight of `kind` ends (the changes' filter left none of its people to show). */
    | { action: 'highlight-end'; args: { kind: string } }
    /** Follow live from the overview (it stays open, followed). */
    | { action: 'follow-live'; args?: Record<string, never> }
    /** Stop following (the overview stays, without following). */
    | { action: 'stop-follow'; args?: Record<string, never> }
    /** ◎: following in the tree on or off. */
    | { action: 'follow-tree'; args: { on: boolean } }
    /** "Follow in: Family / Fan / Map". */
    | { action: 'follow-view'; args: { view: 'family' | 'fan' | 'map' } }
    /** Follow this run (spec 126 U10 §7): its people take the primary colour, following goes to it. */
    | { action: 'follow-run'; args: { run: string } }
    /** Turn on (the research not running): the switch as today. */
    | { action: 'turn-on'; args?: Record<string, never> }
    /** A line selected for the queue and the tree's light ('all': none). */
    | { action: 'line-select'; args: { directionId: string } }
    /** Pause / end / restart a line through the bridge (`reason`: why it ends). */
    | { action: 'line-state'; args: { directionId: string; do: 'pause' | 'resume' | 'done'; reason?: string } }
    /** Move a line in the order (▲ ▼ to the top, or dropped at a place). */
    | { action: 'line-move'; args: { directionId: string; move: 'up' | 'down' | 'top' | { drop: number } } }
    /** "Try again" at a line whose write was refused. */
    | { action: 'line-retry'; args: { directionId: string } }
    /** A suggested direction (spec 183 §8): Create, Close (✕), Back to the suggestions, by its id ("S-A-P0062"). */
    | { action: 'suggest-create'; args: { suggestion: string } }
    | { action: 'suggest-close'; args: { suggestion: string } }
    | { action: 'suggest-reopen'; args: { suggestion: string } }
    /** Edit and create…: the new direction's form filled in from the suggestion (in the main window). */
    | { action: 'suggest-edit'; args: { suggestion: string } }
    /** Create all…: its dialog in the main window. */
    | { action: 'suggest-all'; args?: Record<string, never> }
    /** "Suggested directions (N)" and its "Closed (N)" unfolded or folded (the closed ones read by the main window). */
    | { action: 'suggest-toggle'; args: { open: boolean } }
    | { action: 'suggest-closed-toggle'; args: { open: boolean } }
    /** An answer to an item of "Awaiting action" (the outcome comes back: WaitingAnswerOutcome). */
    // `check`: a check of a site's choice (spec 175 K1.2), answered by the main window as the app paired there.
    // `files`: those chosen in the window's form to go with the answer (spec 185 §2), sent by the main window before the text.
    | { action: 'waiting-answer'; args: { itemId: string; text: string; check?: 'works' | 'view' | 'no'; files?: File[]; then?: 'now' | 'next' } }
    /** "Replace with this one" of an answer given meanwhile (spec 185 §5): `expect` = that answer's `at` (the outcome comes back). */
    | { action: 'waiting-answer-edit'; args: { itemId: string; text: string; expect: string } }
    // A queued task's answer changed or taken back (spec 185 §5).
    | { action: 'queue-answer'; args: { task: string; do: 'edit' | 'undo'; text?: string; expect: string } }
    // The whole text of a queued task's answer (only its excerpt in the queue), read by the main window's bridge.
    | { action: 'queue-answer-whole'; args: { task: string } }
    /** Mark an item sent, or back to do. */
    /** `day`: the day it went out ("2026-11-24", spec 149); `change`: a sent item's day changed. */
    | { action: 'waiting-sent'; args: { itemId: string; day?: string; change?: true } }
    | { action: 'waiting-unsent'; args: { itemId: string } }
    /** Mark a whole place's items sent (`day`: the one day all of them went out). */
    | { action: 'waiting-group-sent'; args: { group: string; day?: string } }
    /** "Awaiting action" narrowed to a direction or a person (spec 150), or all of it again (`scope: null`, ✕). */
    | { action: 'waiting-scope'; args: { scope: WaitingScope | null } }
    /** "Try again" in a row whose write was refused (§7). */
    | { action: 'waiting-retry'; args: { itemId: string } }
    /** "Retry with the agent" at an item (spec 089 §1.3): written by the main window (its toast), the outcome back (WaitingRetryResult | null). */
    | { action: 'waiting-agent-retry'; args: { itemId: string } }
    /** "Retry all with the agent" of a place (spec 089 §4): written by the main window (its toast), the outcome back (GroupRetryResult | null). */
    | { action: 'waiting-group-agent-retry'; args: { group: string } }
    /**
     * A task's finding (spec 109 §2, §4): Leave as is, or its Undo (the main window writes it and says it with
     * Undo); the fix's preview read (answered: WaitingAuditPreviewResult); the fix written with the preview's
     * stamp (answered: WaitingAuditResult; the main window says it with Undo), or undone.
     */
    | { action: 'waiting-audit'; args: { itemId: string; do: 'keep' | 'unkeep' | 'preview' | 'unfix' } | { itemId: string; do: 'fix'; expect: string } }
    /** A file picked in the window for a task. */
    | { action: 'waiting-file'; args: { itemId: string; file: File } }
    /**
     * A file of a book's inbox set aside (`inbox.aside`): its answer written by the main window through its
     * bridge (answered: AsideOutcome; the main window says it in its toast).
     */
    | { action: 'waiting-aside'; args: { itemId: string; do: AsideDo; image?: number } }
    /**
     * "Did this come from a family tree?" (1127): its preview read, or its answer written, by the main window
     * through its bridge (answered: ImportAskOutcome; the main window says the answer in its toast).
     */
    | { action: 'waiting-import'; args: { itemId: string; do: 'preview' | 'import' | 'own' } }
    /**
     * Things deleted in the app earlier (`waiting.deleted`): their list read, or the decision written, by the main
     * window through its bridge (answered: ImportAskOutcome; the main window's toast says it, with Undo).
     */
    | { action: 'waiting-deleted'; args: { itemId: string; do: 'preview' | 'keep' } | { itemId: string; do: 'take'; items: string[] } }
    /**
     * People missing from the last file sent (`waiting.missing`): who they are read, or the decision written, by the
     * main window through its bridge (answered: ImportAskOutcome; the main window's toast says it, with Undo).
     */
    | { action: 'waiting-missing'; args: { itemId: string; do: 'preview' | 'keep' | 'each' } }
    /** Ask the research (its terminal) to decide a hypothesis of "Awaiting action". */
    | { action: 'hypothesis-ask'; args: { hypothesisId: string; do: 'decide' | 'abandon' | 'keep-open'; variant?: string } }
    /** "Accept proposals (n)". */
    | { action: 'hypotheses-accept'; args: { ids: string[] } }
    /** "Answer (research)" at an item: its task, story or archive in the research. */
    | { action: 'answer-task'; args: { itemId: string } }
    /**
     * A conflict decided in its row (B091): written by the main window through its bridge, answered with how it ended
     * (ConflictRowAnswer), said by this window.
     */
    | { action: 'waiting-decide'; args: { itemId: string; take: ResearchConflictTake } }
    /** "Decide at the source" of a transcript the agent proposed (spec 175 K2.1): the source opened in the main window. */
    | { action: 'waiting-proposal'; args: { itemId: string } }
    /** A link into the research (its mark as today): built and launched by the main window for its open tree. */
    | { action: 'research-link'; args: { link: ResearchLinkAction; params?: Record<string, unknown>; kind?: 'terminal' | 'agent' } }
    /**
     * One page of the queue (spec 052 §1 in the window): read by the main window from its bridge with the
     * docked overview's function and answered (`QueuePageResult`: the tasks, `total`, `next`, a search's
     * `match` and `elsewhere`, or why it failed). `filter.q`: the searched text (none: the queue's pages).
     */
    | { action: 'queue-list'; args: { filter: QueueFilter; from: number; count: number } }
    /**
     * A task's own place in the queue (Do next / To the end / Reset to default), written through the bridge.
     * With `queue.next`: "Do next" and `restore` (its Undo, back to `was`) answer with their outcome and the place before.
     */
    | { action: 'queue-order'; args: { task: string; do: 'next' | 'last' | 'default' } | { task: string; do: 'restore'; was: TaskOrderWas } }
    /**
     * Several tasks picked in the Queue (spec 180 K1): one write of their run (`POST /queue` with `queue.bulk`, else
     * one task's), or its Undo, written by the main window and answered with its outcome (`QueueBulkWritten`).
     */
    | { action: 'queue-bulk'; args: QueueBulkRequest }
    /**
     * A read of the research diary (spec 142 §6 in the window): asked by the main window of its bridge and
     * answered (`DiaryResult`: the days, or why it failed).
     */
    | { action: 'diary-read'; args: DiaryQuery }
    /**
     * One page of the research's changes of a period (spec 142 D4 in the window, feature `log.since`): asked by
     * the main window of its bridge's /log?since=&until= and answered (`LogPage`: the commits and `cut`, or why it failed).
     */
    | { action: 'log-read'; args: { since: string; until: string } }
    /**
     * The Diary's search in the whole research (spec 142 §21, D3 in the window): asked by the main window of its
     * bridge's /diary/search (`way` diary) or /people?q= (`way` people) and answered (`WholeResult`).
     */
    | { action: 'diary-search'; args: { way: 'diary' | 'people'; q: string; lang: string } }
    /** A section's row in the overview's window (spec 161 §3): that section's own window to the front. */
    | { action: 'section-focus'; args: { section: OverviewSectionKey } }
    /** "Show the branch ›" of an item outside the directions, in a window without Directions (spec 050): shown where they are. */
    | { action: 'show-branch'; args: { branch: string } }
    /** "Task for the agent…" in the queue's heading (spec 173 U4 §9): the dialog opened in the main window. */
    | { action: 'agent-task'; args: Record<string, never> }
    /** "Show changes" of a task for the agent (spec 173 U4 §6): its overview opened in the main window. */
    | { action: 'agent-task-changes'; args: { task: string } }
    /**
     * Tasks to reconsider (spec 194 U4 §1, §2): a decision, its Undo, the agent's run, its estimate or its Stop,
     * written by the main window through its bridge and answered with the bridge's outcome.
     */
    | { action: 'review'; args: ReviewWindowWrite }
    /** The card of the agent's browser hidden or shown again (spec 156 K3.3), written by the main window and answered (`BrowserFixAnswer`). */
    | { action: 'browser-fix'; args: BrowserFixAsk }
    /**
     * A page of what the agent decided of them (B097): read by the main window from its bridge and answered
     * (`DecidedPageResult`). `q`: the words searched ('' = none), `dids`: only what the agent did so (none: anything).
     */
    | { action: 'review-decided'; args: { dids: ReviewDecidedDid[]; q: string; from: number; count: number } }
    /**
     * "Work on the queue…" just opened in the window: the research's bridge asked now by the main window and its
     * `work` answered (`{ work }`), as a setting changed in the terminal (`run.gate`) sends no event.
     */
    | { action: 'work-state'; args?: Record<string, never> };

export type OverviewActionId = OverviewAction['action'];
export type OverviewActionArgs<T extends OverviewActionId> = Extract<OverviewAction, { action: T }>['args'];

export const OVERVIEW_ACTION_IDS = [
    'show-person', 'show-people', 'show-direction', 'direction-found', 'person-research', 'open-house', 'open-list', 'handover', 'tree-overview', 'waiting-places', 'waiting-group-note',
    'waiting-images', 'line-edit', 'line-new', 'verify-bulk', 'offline-settings', 'books-settings', 'runs-settings',
    'hover-person', 'verify-stop', 'run-stop', 'highlight-end', 'follow-live', 'stop-follow', 'follow-tree', 'follow-view', 'follow-run', 'turn-on',
    'line-select', 'line-state', 'line-move', 'line-retry',
    'suggest-create', 'suggest-close', 'suggest-reopen', 'suggest-edit', 'suggest-all', 'suggest-toggle', 'suggest-closed-toggle',
    'waiting-answer', 'waiting-answer-edit', 'queue-answer', 'queue-answer-whole', 'waiting-sent', 'waiting-unsent', 'waiting-group-sent', 'waiting-scope', 'waiting-retry', 'waiting-agent-retry', 'waiting-group-agent-retry', 'waiting-file', 'waiting-audit', 'waiting-aside',
    'waiting-import', 'waiting-deleted', 'waiting-missing', 'hypothesis-ask', 'hypotheses-accept', 'answer-task', 'waiting-decide', 'waiting-proposal', 'research-link',
    'queue-list', 'queue-order', 'queue-bulk', 'diary-read', 'log-read', 'diary-search', 'section-focus', 'show-branch', 'agent-task', 'agent-task-changes',
    'review', 'review-decided', 'browser-fix', 'work-state',
] as const satisfies readonly OverviewActionId[];

/** Actions whose result shows in the main window: the overview window asks it to the front after them. */
export const OVERVIEW_ACTIONS_TO_MAIN: ReadonlySet<OverviewActionId> = new Set<OverviewActionId>([
    'show-person', 'show-people', 'show-direction', 'direction-found', 'person-research', 'open-house', 'open-list', 'handover', 'tree-overview', 'waiting-places', 'waiting-group-note',
    'waiting-images', 'line-edit', 'line-new', 'verify-bulk', 'offline-settings', 'books-settings', 'runs-settings',
    'agent-task', 'agent-task-changes', 'waiting-proposal', 'suggest-edit', 'suggest-all',
]);

const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const isFile = (v: unknown): v is File => typeof File !== 'undefined' && v instanceof File;
const LINK_ACTIONS = new Set<string>(RESEARCH_LINK_ACTIONS);

function queueFilter(v: unknown): QueueFilter | null {
    const f = obj(v);
    const out: QueueFilter = {};
    if (f.branch !== undefined) { if (!str(f.branch)) return null; out.branch = f.branch; }
    if (f.research !== undefined) { if (!str(f.research)) return null; out.research = f.research; }
    if (f.state !== undefined) { if (f.state !== 'next' && f.state !== 'parked') return null; out.state = f.state; }
    if (f.kind !== undefined) { if (!(QUEUE_TASK_KINDS as readonly unknown[]).includes(f.kind)) return null; out.kind = f.kind as QueueTaskKind; }
    // Several kinds and lines at once (spec 180 K2.1), at most every kind and 50 lines; `own` only `next`.
    if (f.kinds !== undefined) {
        if (!Array.isArray(f.kinds) || f.kinds.length > QUEUE_TASK_KINDS.length
            || !f.kinds.every(k => (QUEUE_TASK_KINDS as readonly unknown[]).includes(k))) return null;
        out.kinds = f.kinds as QueueTaskKind[];
    }
    if (f.researches !== undefined) {
        if (!Array.isArray(f.researches) || f.researches.length > 50 || !f.researches.every(str)) return null;
        out.researches = f.researches as string[];
    }
    if (f.own !== undefined) { if (f.own !== 'next') return null; out.own = 'next'; }
    if (f.q !== undefined) {
        // A searched text as the bridge takes it (trimmed, at most 100 characters); an empty one: the queue's pages.
        if (typeof f.q !== 'string') return null;
        const q = queueQuery(f.q);
        if (q) out.q = q;
    }
    return out;
}

/** A page's place and size: from a task on, at most the bridge's page. */
const pageFrom = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000_000;
const pageCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 100;

/** A research link's parameters: strings and lists of strings only (the main window builds the link from them). */
function linkParams(v: unknown): Record<string, unknown> | null {
    const p = obj(v);
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(p)) {
        if (k === 'tree') continue;   // always the main window's open tree
        if (k === 'runWith') {
            // The run's own agent, model and effort (spec 181 §3, `work`): their strings only; the link checks their shape.
            const w = runWithParams(x);
            if (!w) return null;
            out[k] = w;
        } else if (typeof x === 'string' || strs(x)) out[k] = x;
        else return null;
    }
    return out;
}

/** A run's own choice for the link `work`: `agent`, `model`, `effort` as strings (an empty one: by the agent's settings). */
function runWithParams(v: unknown): { agent?: string; model?: string; effort?: string } | null {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out: { agent?: string; model?: string; effort?: string } = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if ((k !== 'agent' && k !== 'model' && k !== 'effort') || typeof x !== 'string') return null;
        out[k] = x;
    }
    return out;
}

/**
 * An action as an overview window sent it, checked (null: not one of the
 * list, or its arguments are not what it takes). The main window runs only
 * what passes.
 */
export function readOverviewAction(action: unknown, args: unknown): OverviewAction | null {
    const a = obj(args);
    switch (action) {
        case 'section-focus': {
            const section = overviewSectionKey(a.section);
            return section ? { action, args: { section } } : null;
        }
        case 'show-branch':
            return researchBranchRef(a.branch) ? { action, args: { branch: a.branch as string } } : null;
        case 'agent-task':
            return { action, args: {} };
        case 'review': {
            const w = readReviewWindowWrite(args);
            return w ? { action, args: w } : null;
        }
        case 'agent-task-changes':
            return str(a.task) && a.task.length <= 200 ? { action, args: { task: a.task } } : null;
        case 'show-person':
            return str(a.personId) ? { action, args: { personId: a.personId } } : null;
        case 'show-people':
            return strs(a.personIds) && typeof a.title === 'string' ? { action, args: { title: a.title, personIds: [...a.personIds] } } : null;
        case 'show-direction':
        case 'direction-found':
        case 'line-edit':
        case 'line-select':
        case 'line-retry':
            return str(a.directionId) ? { action, args: { directionId: a.directionId } } as OverviewAction : null;
        case 'person-research': {
            if (!str(a.personId)) return null;
            if ((a.conflict !== undefined && !str(a.conflict)) || (a.hypo !== undefined && !str(a.hypo))) return null;
            if ((a.variant !== undefined && !str(a.variant)) || (a.edge !== undefined && a.edge !== true) || (a.questions !== undefined && a.questions !== true)) return null;
            return {
                action, args: {
                    personId: a.personId, ...(a.conflict ? { conflict: a.conflict as string } : {}), ...(a.hypo ? { hypo: a.hypo as string } : {}),
                    ...(a.hypo && a.variant ? { variant: a.variant as string } : {}), ...(a.edge ? { edge: true } : {}), ...(a.questions ? { questions: true } : {}),
                },
            };
        }
        case 'open-house':
            if (!str(a.houseId) || (a.section !== undefined && a.section !== 'unknown')) return null;
            return { action, args: { houseId: a.houseId, ...(a.section ? { section: 'unknown' as const } : {}) } };
        case 'handover':
            // What a result left to decide: named by its waiting item, not by a task.
            if (a.do === 'left' || a.do === 'same' || a.do === 'other') return typeof a.task === 'string' && /^W-[A-Za-z0-9][\w.-]{0,79}$/.test(a.task) ? { action, args: { do: a.do, task: a.task } } : null;
            if (a.do === 'line') {
                const l = a.line && typeof a.line === 'object' ? a.line as Record<string, unknown> : {};
                return typeof l.id === 'string' && handoverLineRef(l.id) === l.id && str(l.name) && typeof l.n === 'number' && Number.isInteger(l.n) && l.n > 0
                    ? { action, args: { do: 'line', line: { id: l.id, name: l.name, n: l.n } } } : null;
            }
            // Several tasks in one file: every one a task's number, or nothing at all.
            if (a.tasks !== undefined) {
                const all = a.tasks;
                return a.do === 'give' && Array.isArray(all) && all.length > 1 && all.length <= HANDOVER_TASKS_MAX && all.every((t): t is string => typeof t === 'string' && /^T\d{1,9}$/.test(t))
                    ? { action, args: { do: 'give', task: all[0], tasks: [...all] } } : null;
            }
            return (a.do === 'give' || a.do === 'again' || a.do === 'take-back' || a.do === 'snooze' || a.do === 'return' || a.do === 'accept' || a.do === 'undo' || a.do === 'review' || a.do === 'review-stop') && typeof a.task === 'string' && /^T\d{1,9}$/.test(a.task)
                ? { action, args: { do: a.do, task: a.task, ...(a.do === 'take-back' && a.all === true ? { all: true as const } : {}) } } : null;
        case 'open-list':
            return str(a.listId) ? { action, args: { listId: a.listId } } : null;
        case 'tree-overview':
        case 'line-new':
        case 'verify-bulk':
        case 'offline-settings':
        case 'books-settings':
        case 'runs-settings':
        case 'verify-stop':
        case 'work-state':
        case 'follow-live':
        case 'stop-follow':
        case 'turn-on':
            return { action } as OverviewAction;
        case 'waiting-places':
            return a.focus === undefined || str(a.focus) ? { action, args: a.focus ? { focus: a.focus as string } : {} } : null;
        case 'waiting-group-note':
            return str(a.group) && typeof a.name === 'string' ? { action, args: { group: a.group, name: a.name } } : null;
        case 'waiting-images': {
            if (!str(a.itemId)) return null;
            if (a.files !== undefined && !(Array.isArray(a.files) && a.files.every(isFile))) return null;
            return { action, args: { itemId: a.itemId, ...(a.files ? { files: a.files as File[] } : {}) } };
        }
        case 'run-stop':
            // "End now" (`finish`, spec 157 K3.3) beside the plain stop.
            return str(a.run) ? { action, args: { run: a.run, ...(a.finish === true ? { finish: true } : {}) } } : null;
        case 'follow-run':
            return str(a.run) ? { action, args: { run: a.run } } as OverviewAction : null;
        case 'highlight-end':
            return str(a.kind) ? { action, args: { kind: a.kind } } : null;
        case 'hover-person':
            return a.personId === null || str(a.personId) ? { action, args: { personId: a.personId as string | null } } : null;
        case 'follow-tree':
            return typeof a.on === 'boolean' ? { action, args: { on: a.on } } : null;
        case 'follow-view':
            return a.view === 'family' || a.view === 'fan' || a.view === 'map' ? { action, args: { view: a.view } } : null;
        case 'suggest-create':
        case 'suggest-close':
        case 'suggest-reopen':
        case 'suggest-edit':
            return str(a.suggestion) && a.suggestion.length <= 200 ? { action, args: { suggestion: a.suggestion } } : null;
        case 'suggest-all':
            return { action } as OverviewAction;
        case 'suggest-toggle':
        case 'suggest-closed-toggle':
            return typeof a.open === 'boolean' ? { action, args: { open: a.open } } : null;
        case 'line-state': {
            if (!str(a.directionId) || (a.do !== 'pause' && a.do !== 'resume' && a.do !== 'done')) return null;
            if (a.reason !== undefined && typeof a.reason !== 'string') return null;
            return { action, args: { directionId: a.directionId, do: a.do, ...(a.reason ? { reason: a.reason as string } : {}) } };
        }
        case 'line-move': {
            if (!str(a.directionId)) return null;
            const m = a.move;
            if (m === 'up' || m === 'down' || m === 'top') return { action, args: { directionId: a.directionId, move: m } };
            const drop = obj(m).drop;
            return typeof drop === 'number' && Number.isInteger(drop) && drop >= 0 ? { action, args: { directionId: a.directionId, move: { drop } } } : null;
        }
        case 'waiting-answer': {
            if (!str(a.itemId) || typeof a.text !== 'string') return null;
            if (a.check !== undefined && a.check !== 'works' && a.check !== 'view' && a.check !== 'no') return null;
            if (a.files !== undefined && (!Array.isArray(a.files) || a.files.length > 20 || !a.files.every(isFile))) return null;
            if (a.then !== undefined && a.then !== 'now' && a.then !== 'next') return null;
            const files = Array.isArray(a.files) && a.files.length ? { files: [...a.files] as File[] } : {};
            // "Process now" / "Do next" pressed in the window (spec 185 §6): the main window's toast and next say the rest.
            const then: { then?: 'now' | 'next' } = a.then === 'now' || a.then === 'next' ? { then: a.then } : {};
            return { action, args: { itemId: a.itemId, text: a.text, ...(a.check ? { check: a.check } : {}), ...files, ...then } };
        }
        case 'waiting-answer-edit':
            return str(a.itemId) && typeof a.text === 'string' && str(a.expect) && a.expect.length <= 40
                ? { action, args: { itemId: a.itemId, text: a.text, expect: a.expect } } : null;
        case 'queue-answer-whole':
            return str(a.task) && a.task.length <= 40 ? { action, args: { task: a.task } } : null;
        case 'queue-answer': {
            if (!str(a.task) || !str(a.expect) || a.expect.length > 40) return null;
            if (a.do === 'undo') return { action, args: { task: a.task, do: 'undo', expect: a.expect } };
            return a.do === 'edit' && typeof a.text === 'string' ? { action, args: { task: a.task, do: 'edit', text: a.text, expect: a.expect } } : null;
        }
        case 'waiting-sent': {
            if (!str(a.itemId)) return null;
            const day = a.day === undefined ? undefined : calendarDay(a.day);
            if (day === '' || (a.change !== undefined && (a.change !== true || !day))) return null;
            return { action, args: { itemId: a.itemId, ...(day ? { day } : {}), ...(a.change === true ? { change: true as const } : {}) } };
        }
        case 'waiting-decide':
            return str(a.itemId) && (a.take === 'user' || a.take === 'research') ? { action, args: { itemId: a.itemId, take: a.take } } : null;
        case 'waiting-unsent':
        case 'waiting-retry':
        case 'waiting-agent-retry':
        case 'answer-task':
        case 'waiting-proposal':
            return str(a.itemId) ? { action, args: { itemId: a.itemId } } as OverviewAction : null;
        case 'waiting-group-sent': {
            if (!str(a.group)) return null;
            const day = a.day === undefined ? undefined : calendarDay(a.day);
            return day === '' ? null : { action, args: { group: a.group, ...(day ? { day } : {}) } };
        }
        case 'waiting-group-agent-retry':
            return str(a.group) ? { action, args: { group: a.group } } : null;
        case 'waiting-scope': {
            if (a.scope === null) return { action, args: { scope: null } };
            const sc = a.scope as Record<string, unknown> | undefined;
            if (!sc || typeof sc !== 'object' || typeof sc.name !== 'string' || sc.name.length > 200) return null;
            if (sc.kind === 'line' && typeof sc.id === 'string' && /^G\d{1,9}$/.test(sc.id)) return { action, args: { scope: { kind: 'line', id: sc.id, name: sc.name } } };
            if (sc.kind === 'person' && typeof sc.ref === 'string' && /^P\d{1,9}$/.test(sc.ref)) return { action, args: { scope: { kind: 'person', ref: sc.ref, name: sc.name } } };
            return null;
        }
        case 'waiting-audit':
            if (!str(a.itemId)) return null;
            if (a.do === 'fix') return str(a.expect) && a.expect.length <= 120 ? { action, args: { itemId: a.itemId, do: 'fix', expect: a.expect } } : null;
            return a.do === 'keep' || a.do === 'unkeep' || a.do === 'preview' || a.do === 'unfix' ? { action, args: { itemId: a.itemId, do: a.do } } : null;
        case 'waiting-aside': {
            if (!str(a.itemId) || (a.do !== 'discard' && a.do !== 'take' && a.do !== 'image')) return null;
            if (a.do !== 'image') return a.image === undefined ? { action, args: { itemId: a.itemId, do: a.do } } : null;
            const n = imageNumber(a.image);
            return n !== null && a.image === n ? { action, args: { itemId: a.itemId, do: 'image', image: n } } : null;
        }
        case 'waiting-import':
            return str(a.itemId) && (a.do === 'preview' || a.do === 'import' || a.do === 'own') ? { action, args: { itemId: a.itemId, do: a.do } } : null;
        case 'waiting-deleted': {
            if (!str(a.itemId)) return null;
            if (a.do === 'preview') return { action, args: { itemId: a.itemId, do: 'preview' } };
            const answer = a.do === 'undo' ? null : deletedAskAnswer(a.do, a.items);
            if (!answer || answer.do === 'undo') return null;
            return { action, args: answer.do === 'take' ? { itemId: a.itemId, do: 'take', items: answer.items } : { itemId: a.itemId, do: 'keep' } };
        }
        case 'waiting-missing':
            return str(a.itemId) && (a.do === 'preview' || a.do === 'keep' || a.do === 'each') ? { action, args: { itemId: a.itemId, do: a.do } } : null;
        case 'waiting-file':
            return str(a.itemId) && isFile(a.file) ? { action, args: { itemId: a.itemId, file: a.file } } : null;
        case 'hypothesis-ask': {
            if (!str(a.hypothesisId) || (a.do !== 'decide' && a.do !== 'abandon' && a.do !== 'keep-open')) return null;
            if (a.variant !== undefined && !str(a.variant)) return null;
            return { action, args: { hypothesisId: a.hypothesisId, do: a.do, ...(a.variant ? { variant: a.variant as string } : {}) } };
        }
        case 'hypotheses-accept':
            return strs(a.ids) && a.ids.length > 0 ? { action, args: { ids: [...a.ids] } } : null;
        case 'research-link': {
            if (typeof a.link !== 'string' || !LINK_ACTIONS.has(a.link)) return null;
            const params = linkParams(a.params);
            if (!params) return null;
            if (a.kind !== undefined && a.kind !== 'terminal' && a.kind !== 'agent') return null;
            return { action, args: { link: a.link as ResearchLinkAction, params, ...(a.kind ? { kind: a.kind as 'terminal' | 'agent' } : {}) } };
        }
        case 'queue-order': {
            if (!str(a.task)) return null;
            if (a.do === 'restore') {
                const was = sanitizeTaskOrderWas(a.was);
                return was ? { action, args: { task: a.task, do: 'restore', was } } : null;
            }
            return a.do === 'next' || a.do === 'last' || a.do === 'default' ? { action, args: { task: a.task, do: a.do } } : null;
        }
        case 'queue-bulk': {
            const req = sanitizeQueueBulkRequest(a);
            return req ? { action, args: req } : null;
        }
        case 'diary-read': {
            const q = readDiaryQuery(a);
            return q ? { action, args: q } : null;
        }
        case 'log-read': {
            // Two moments as ISO times (what periodSpan says), the bridge checks the rest.
            const iso = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(v)
                && Number.isFinite(Date.parse(v));
            return iso(a.since) && iso(a.until) ? { action, args: { since: a.since, until: a.until } } : null;
        }
        case 'diary-search': {
            // A text of at most 200 characters, the app's language; the bridge checks the rest (400 diary.q).
            if (a.way !== 'diary' && a.way !== 'people') return null;
            if (typeof a.q !== 'string' || !a.q.trim() || a.q.length > 200) return null;
            const lang = typeof a.lang === 'string' && /^[a-z]{2}$/.test(a.lang) ? a.lang : '';
            return { action, args: { way: a.way, q: a.q, lang } };
        }
        case 'browser-fix': {
            const ask = readBrowserFixAsk(args);
            return ask ? { action, args: ask } : null;
        }
        case 'review-decided': {
            if (typeof a.q !== 'string' || !Array.isArray(a.dids) || !pageFrom(a.from) || !pageCount(a.count)) return null;
            const dids = decidedDids(a.dids);
            if (dids.length !== a.dids.length) return null;
            return { action, args: { dids, q: decidedQuery(a.q), from: a.from, count: a.count } };
        }
        case 'queue-list': {
            const filter = queueFilter(a.filter);
            if (!filter || !pageFrom(a.from) || !pageCount(a.count)) return null;
            return { action, args: { filter, from: a.from, count: a.count } };
        }
        default:
            return null;
    }
}

// ==================== 6g: THE MAIN WINDOW WITH AN OVERVIEW WINDOW OPEN ====================

/** How the main window's UI learns about its overview window (set by the main window's start; none elsewhere). */
export interface OverviewWindowProbe {
    /** A window of the whole overview is open (it said hello, or was just opened from here); one of a section does not count. */
    open(): boolean;
    /** Bring it to the front. */
    focus(): void;
}

let probe: OverviewWindowProbe | null = null;
let changeListener: (() => void) | null = null;

export function setOverviewWindowProbe(p: OverviewWindowProbe | null): void {
    probe = p;
}

/** The Research overview is in a window of its own now: the main window draws none (6g). */
export function overviewInWindow(): boolean {
    try {
        return !!probe?.open();
    } catch {
        return false;
    }
}

/** Bring the overview window to the front (⤢, Research › Research overview while it is open). */
export function focusOverviewWindow(): void {
    probe?.focus();
}

/** Who hears that what the overview shows may have changed (the main window's snapshot poster). */
export function setOverviewChangeListener(fn: (() => void) | null): void {
    changeListener = fn;
}

/** Others told of the same hint (the agent's state for other windows, spec 097). */
const hintListeners = new Set<() => void>();

export function onOverviewChanged(fn: () => void): () => void {
    hintListeners.add(fn);
    return () => { hintListeners.delete(fn); };
}

/** What the overview shows may have changed (every redraw of the research panel says so). */
export function overviewChanged(): void {
    changeListener?.();
    for (const fn of [...hintListeners]) fn();
}

// ==================== SECTIONS IN WINDOWS OF THEIR OWN (spec 161) ====================

/**
 * What a window knows of the overview's sections in windows of their own:
 * the main window from its list of windows, the overview's window from the
 * main window's snapshot (`extras.sectionWindows`). None elsewhere.
 */
export interface SectionWindowsAccess {
    /** The sections in a window of their own now. */
    open(): readonly OverviewSectionKey[];
    /** That section's window to the front. */
    focus(key: OverviewSectionKey): void;
    /** Open that section's window (only in a click's handler); the browser's block is said by the opener. */
    spawn(key: OverviewSectionKey): void;
}

let sectionAccess: SectionWindowsAccess | null = null;

export function setSectionWindowsAccess(a: SectionWindowsAccess | null): void {
    sectionAccess = a;
}

/** Sections can be opened in windows of their own here (the main window where windows are offered, the overview's window). */
export function sectionWindowsOffered(): boolean {
    return sectionAccess !== null;
}

/** The sections in a window of their own now (overview keys). */
export function sectionWindowsOpen(): Set<OverviewSectionKey> {
    try {
        return new Set(sectionAccess?.open() ?? []);
    } catch {
        return new Set();
    }
}

/** A section's window to the front. */
export function focusSectionWindow(key: OverviewSectionKey): void {
    sectionAccess?.focus(key);
}

/** "Open in a window" of a section (K1.4): its window to the front when it is open, else a new one. */
export function openSectionWindow(key: OverviewSectionKey): void {
    if (!sectionAccess) return;
    if (sectionWindowsOpen().has(key)) sectionAccess.focus(key);
    else sectionAccess.spawn(key);
}
