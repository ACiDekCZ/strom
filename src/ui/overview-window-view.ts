/**
 * The Research overview in a window of its own (spec 079 K3, §6): the
 * window's side. Today's renderer (research-overview-ui) draws it in mode
 * 'window' over the main window's snapshot (`research-state`); every research
 * action it offers is asked of the main window (`research-action`, the
 * contract in windows/overview-window.ts), which runs it with today's
 * functions. This window never follows a research, never asks its bridge
 * and never writes the tree's storage: only what "⋯ Edit panel" chooses is
 * kept (localStorage, as everywhere). Folds, open details, a typed answer and
 * the filters stay here.
 */

import { readBrowserFixAnswer, type BrowserFixAnswer, type BrowserFixAsk } from '../browser-fix-bridge.js';
import type { PersonId, ResearchHypothesis } from '../types.js';
import type { LiveDirection, LiveStatus, LiveWaiting } from '../research-link.js';
import { cleanText, liveAnswered, researchSchemeUrl, researchTaskRef, RESEARCH_LINK_ACTIONS, type ResearchConflictTake, type ResearchLinkAction, type ResearchLinkParams } from '../research-link.js';
import { announcedResearchScheme } from '../research-device.js';
import type { DirectionMove } from '../research-directions.js';
import type { DirectionStateDo, TaskOrderDo } from '../research-directions-write.js';
import { queueBulkWrittenOf, type QueueBulkRequest, type QueueBulkWritten } from '../research-queue-bulk.js';
import type { FollowView } from '../live-follow-prefs.js';
import { PLACES_ANSWER_FEATURE, PLACES_UNDO_FEATURE } from '../places-bridge.js';
import { sameWaitingScope, todoWaiting, type WaitingScope } from '../research-waiting.js';
import { replacePendingHypotheses, type PendingHypothesis } from '../research-hypothesis-wait.js';
import { setAcceptBatch, type AcceptBatch } from '../research-hypothesis-waiting.js';
import { askWhileAway } from '../windows/away-ask.js';
import { applyDiaryHandover, onDiaryChange, readDiaryResult, resetDiary, setDiaryRemote } from '../research-diary.js';
import { readWholeResult, setWholeSearchRemote } from '../research-diary-search.js';
import { readLogPage, setLogPeriodRemote } from '../research-period-log.js';
import { applyDiaryViewHandover, keepDiaryFocus, resetDiaryView } from './research-diary-ui.js';
import { readDecidedPage, resetDecidedLists, type DecidedAsk, type DecidedPageResult } from '../research-decided-pages.js';
import { moveQueueItemFirst, noteQueueRev, placeQueueItemInLists, onQueueListsChange, readQueuePage, resetQueueLists, setQueueRemote } from '../research-queue-pages.js';
import { BRIDGE_ANSWER_MS } from '../bridge-ask.js';
import { VERIFY_TIMEOUT_MS } from '../research-verify.js';
import { strings } from '../strings.js';
import type { UIClass } from './index.js';
import { isWaitingLink, type WaitingWay } from '../waiting-way.js';
import type { ConflictRowAnswer, ConflictRowState } from './waiting-decide-ui.js';
import { el, liveSession, researchSession, setOverviewWindowDrawn, setWindowWaitingFocus, type LiveSession, type OverviewViewing } from './research-ui.js';
import { applyDirectionsWindowState, setQueueDirectionFilter } from './research-directions-ui.js';
import { applyQueueFilterHandover } from './queue-filter-ui.js';
import { applyWaitingFilterHandover } from './waiting-filter-ui.js';
import { setOverviewOwnWindow } from './research-overview-ui.js';
import { openResearchBusy, type OpenBusyResult } from './research-open-busy.js';
import { askMainWindow, followLiveFromWindow } from './overview-window-follow.js';
import { activatedElement } from './busy.js';
import { setMirroredResearchStatus } from './research-sync-ui.js';
import type { ResearchLinkKind } from './research-ui.js';
import { auditRefusalOf, auditResearchUnavailable, setWaitingAuditState } from './waiting-task-ui.js';
import { asAuditPreview } from '../research-audit.js';
import type { ReviewDecideBody, ReviewDecided, ReviewRunAsked, ReviewUndone, ReviewWriteResult } from '../research-review-write.js';
import { applyReviewRunWindowState, readReviewWindowAnswer } from './review-waiting-ui.js';
import { readAsideOutcome, type AsideDo, type AsideOutcome } from '../research-aside.js';
import {
    readImportAskOutcome, readImportAskWritten, sanitizeImportAskPreview,
    type ImportAskDo, type ImportAskOutcome, type ImportAskPreview, type ImportAskWritten,
} from '../research-import-ask.js';
import { readDeletedAskWritten, sanitizeDeletedAskPreview, type DeletedAskAnswer, type DeletedAskPreview, type DeletedAskWritten } from '../research-deleted-ask.js';
import { readMissingAskWritten, sanitizeMissingAskPreview, type MissingAskPreview, type MissingAskWritten } from '../research-missing-ask.js';
import type { GroupRetryResult, WaitingAuditPreviewResult, WaitingAuditResult, WaitingFileResult, WaitingRetryResult } from '../research-waiting-write.js';
import { itemKey } from './waiting-images-ui.js';
import { SECTION_PREFS_EVENT, prefKeyOfOverview, sectionPrefs, watchSectionPrefsStorage } from './live-section-prefs.js';
import {
    overviewClosedStrip, overviewWindowScreen, renderOverviewWindowState,
    type OverviewWindowScreen, type OverviewWindowStateActions,
} from './overview-window-states.js';
import type { DirectionFormOptions } from './direction-form-ui.js';
import type { ClosedSuggestion, LineSuggestion } from '../research-suggest.js';
import type { WaitingAnswerOutcome, WaitingAnswerSendResult } from './waiting-answer-form.js';
import { waitingAnswerWholeReply, type WaitingCheck } from '../research-waiting-write.js';
import type { RowNote } from './waiting-row-notes.js';
import type { RowBusyView } from './row-busy.js';
import { taskOrderOutcomeOf, type TaskOrderOutcome, type TaskOrderWrite } from './research-offline-ui.js';
import {
    OVERVIEW_ACTIONS_TO_MAIN, emptyOverviewExtras, overviewSessionFromData, overviewStatusFrom, readOverviewState,
    setSectionWindowsAccess, type OverviewAction, type OverviewActionId, type OverviewResearchState,
} from '../windows/overview-window.js';
import { overviewSectionKey, type OverviewSectionKey } from '../windows/window-role.js';
import { overviewSectionLabel } from './live-section-edit.js';
import { noteSectionMoved } from './live-section-edit-ui.js';
import { parseAgentTask, type AgentTask } from '../agent-task-bridge.js';
import { QUEUE_ANSWER_OUTCOMES, type QueueAnswerOutcome } from './queue-answered-ui.js';

/** How the window reaches the main window (the satellite client, or a test's double). */
/** Longest a file written by the main window is waited for (at least; a big file longer, as its write). */
const FILE_RELAY_MIN_MS = 60_000;

export interface OverviewWindowPort {
    /** Ask the main window for an action. */
    send(action: OverviewActionId, args?: unknown): void;
    /** Ask and wait for its outcome (null: no answer in `waitMs`). */
    ask(action: OverviewActionId, args: unknown, waitMs: number): Promise<unknown>;
    /** The main window to the front (an action that shows something in its tree). */
    focusMain(): void;
}

/**
 * What the window knows of its main window (the satellite client) and what
 * its states offer (§3.3: Make this the main window, Open Strom; no research
 * or the tree deleted: Close window; the tree locked: Go to the main window).
 */
export interface OverviewWindowHost extends OverviewWindowStateActions {
    connection(): 'connecting' | 'connected' | 'main-closed';
    /** When the main window was last heard (ms; 0: never). */
    lastHeardAt(): number;
    /** The tree of this window was deleted in the main window (§3.5b). */
    treeGone(): boolean;
    /** The main window's tree is locked (its status, §3.6). */
    locked(): boolean;
    /** This window shows one section of the overview (spec 161; null or absent: the whole overview). */
    section?(): OverviewSectionKey | null;
    /** Open a section's own window from this one (spec 161 K1.4; a click's handler; the block said here). Absent: none. */
    spawnSection?(key: OverviewSectionKey, state: unknown): void;
    /** ⧉ of the window's head (spec 162: Remember this window). */
    windowMenu?(): HTMLElement | null;
}

/** The sections in windows of their own, as the main window's snapshot says them (spec 161 §3). */
export function sectionWindowsOf(state: OverviewResearchState | null): OverviewSectionKey[] {
    const raw: unknown = state?.extras?.sectionWindows;
    if (!Array.isArray(raw)) return [];
    const keys: OverviewSectionKey[] = [];
    for (const v of raw) {
        const k = overviewSectionKey(v);
        if (k && !keys.includes(k)) keys.push(k);
    }
    return keys;
}

/**
 * The port as the window uses it: while the main window is closed nothing
 * is sent (every action is greyed; a call that slips through is dropped)
 * and an asked outcome is none.
 */
export function gatedOverviewPort(port: OverviewWindowPort, closed: () => boolean): OverviewWindowPort {
    return {
        send: (action, args) => { if (!closed()) port.send(action, args); },
        ask: (action, args, waitMs) => (closed() ? Promise.resolve(null) : port.ask(action, args, waitMs)),
        focusMain: () => { if (!closed()) port.focusMain(); },
    };
}

/** How long an answer sent from the window waits for the main window's outcome. */
export const OVERVIEW_ANSWER_WAIT_MS = 30_000;
/** A decision that first asks a person in the main window (a pairing code, a deletion): their time too. */
const CONFLICT_PERSON_WAIT_MS = 5 * 60_000;
/** Conflicts whose decision from this window waits for the main window's outcome. */
const deciding = new Set<string>();

const ANSWER_OUTCOMES: ReadonlySet<string> = new Set<WaitingAnswerOutcome>(['saved', 'kept', 'gone', 'changed', 'no-answer', 'busy', 'fail', 'skipped', 'unpaired', 'answered']);

/** An answer's outcome as the main window sent it (an answer given meanwhile checked as the research's own); else failed. */
function answerOutcomeOf(r: unknown): WaitingAnswerSendResult {
    if (typeof r === 'string') return ANSWER_OUTCOMES.has(r) && r !== 'answered' ? r as WaitingAnswerOutcome : 'fail';
    const answered = r && typeof r === 'object' ? liveAnswered((r as { answered?: unknown }).answered) : null;
    if (answered) return { answered };
    const refused = r && typeof r === 'object' ? cleanText((r as { refused?: unknown }).refused, 400) : '';
    return refused ? { refused } : 'fail';
}

/** A queued task's answer's outcome as the main window sent it; else failed. */
function queueAnswerOutcomeOf(r: unknown): QueueAnswerOutcome {
    return typeof r === 'string' && QUEUE_ANSWER_OUTCOMES.has(r) ? r as QueueAnswerOutcome : 'fail';
}

/** The whole text of an answer as the main window sent it, checked as the research's own; else none. */
function answerWholeOf(r: unknown): { text: string; at?: string } | null {
    const got = r && typeof r === 'object' ? waitingAnswerWholeReply(200, { whole: (r as { text?: unknown }).text, at: (r as { at?: unknown }).at }) : null;
    return got?.ok ? { text: got.text, ...(got.at ? { at: got.at } : {}) } : null;
}

/** How long a page of the queue asked of the main window is waited for: the bridge's own time and a little more. */
export const OVERVIEW_PAGE_WAIT_MS = BRIDGE_ANSWER_MS + 2000;

/**
 * A session's fields that are this window's own view: what is unfolded and
 * new in "Awaiting action", the sections shown for a while, what was seen.
 * The main window's next snapshot does not overwrite them.
 */
const VIEW_FIELDS = ['waitingView', 'overviewShown', 'seenWaiting', 'waitingPendingOpen', 'autoCollapsed', 'seenInSection', 'seenChanges', 'collapsed'] as const;

/** What the window draws from a snapshot: the followed research, or the one viewed without following. */
export interface OverviewWindowDrawn {
    live: LiveSession | null;
    viewing: OverviewViewing | null;
}

/**
 * The sessions the renderer draws from a snapshot. `prev` (the session drawn
 * before) gives this window's own view when it is the same research of the
 * same tree; the first snapshot of a research brings the main window's.
 * Returns the waiting items new since `prev` too (the renderer unfolds them).
 */
export function overviewWindowDrawn(state: OverviewResearchState, prev: LiveSession | null): OverviewWindowDrawn & { fresh: LiveWaiting[] } {
    if (!state.session || !state.source) return { live: null, viewing: null, fresh: [] };
    const s = overviewSessionFromData(state.session);
    let fresh: LiveWaiting[] = [];
    if (prev && prev.researchId === s.researchId && prev.treeId === s.treeId) {
        const rec = s as unknown as Record<string, unknown>;
        const old = prev as unknown as Record<string, unknown>;
        for (const k of VIEW_FIELDS) rec[k] = old[k];
        // A new scope of Awaiting action (spec 150): the section shown, its place groups unfolded.
        if (s.waitingScope && !sameWaitingScope(prev.waitingScope, s.waitingScope)) {
            s.overviewShown.add('waiting');
            for (const key of [...s.waitingView.open.keys()]) if (key.startsWith('group:')) s.waitingView.open.delete(key);
        }
        fresh = s.waiting.filter(w => !s.seenWaiting.has(w.id));
        for (const w of fresh) s.seenWaiting.add(w.id);
    }
    // The overview is what this window shows: open whatever the main window's own is.
    s.overview = true;
    if (state.source === 'live') return { live: s, viewing: null, fresh };
    const v = state.viewing;
    return {
        live: null,
        viewing: {
            treeId: s.treeId, researchId: state.researchId ?? s.researchId, kind: state.source, session: s, status: null,
            follow: v?.follow, refreshedAt: v?.refreshedAt ?? 0, working: v?.working ?? null, agentStarted: !!v?.agentStarted,
            logHead: v?.logHead ?? '', waitingAt: v?.waitingAt ?? 0,
        },
        fresh,
    };
}

/** The window's state now (null: the main window has said nothing yet). */
export interface OverviewWindowView {
    /** The main window's last snapshot (null: none yet). */
    state(): OverviewResearchState | null;
    /** A `research-state` heard: taken in and drawn (false: not one this window can draw). */
    apply(raw: unknown): boolean;
    /** Draw again (the language, the main window closed or back). */
    render(): void;
    /** What the window shows now (the overview, loading, no research; the main window closed). */
    screen(): OverviewWindowScreen;
    stop(): void;
}

/** The tasks for the agent of the main window's snapshot, each read again (a record that is no task: left out). */
/** The snapshot's lit items (`extras.waitingFocus`): ids as strings only; none: null. */
export function readWaitingFocus(raw: unknown): { ids: string[]; why: boolean } | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as { ids?: unknown; why?: unknown };
    const ids = Array.isArray(r.ids) ? r.ids.filter((x): x is string => typeof x === 'string').slice(0, 500) : [];
    return ids.length > 0 ? { ids, why: r.why === true } : null;
}

function windowAgentTasks(raw: unknown[] | undefined): AgentTask[] {
    return (Array.isArray(raw) ? raw : []).map(parseAgentTask).filter((t): t is AgentTask => t !== null);
}

/**
 * The renderer's calls that, in the main window, reach its research, its
 * bridge or its tree: here each one asks the main window (the contract's
 * action) or reads the snapshot. Assigned onto the UI instance of this window.
 */
export function overviewWindowOverrides(port: OverviewWindowPort, read: () => OverviewResearchState | null): Partial<UIClass> & ThisType<UIClass> {
    const extras = () => read()?.extras ?? emptyOverviewExtras();
    const session = (): LiveSession | null => (read()?.source ? drawnNow?.live ?? drawnNow?.viewing?.session ?? null : null);
    /** An action asked; one that shows something in the main window's tree brings that window forward. */
    const run = <T extends OverviewActionId>(action: T, args?: Extract<OverviewAction, { action: T }>['args']): void => {
        port.send(action, args);
        if (OVERVIEW_ACTIONS_TO_MAIN.has(action)) port.focusMain();
    };
    /** The link of an action as `activeResearchLink` built it here: what the main window builds for its tree. */
    const links = new Map<string, { link: ResearchLinkAction; params: Record<string, unknown> }>();
    return {
        // ---- what the overview reads of the main window ----
        activeResearchId(): string | null { return read()?.researchId ?? null; },
        activeResearchAgentless(): boolean { return extras().agentless; },
        activeResearchNoAgent(): boolean { return extras().noAgent; },
        isFollowingActiveResearch(): boolean { return read()?.source === 'live'; },
        isLiveFollowOn(): boolean { return extras().follow.on; },
        liveFollowView(): FollowView | null { return extras().follow.view; },
        followedRun(): string | null { return extras().follow.run ?? null; },
        researchLiveState(this: UIClass, _treeId: string) {
            return extras().liveSwitch as ReturnType<UIClass['researchLiveState']>;
        },
        // The main window's light (the pill): what its tree lights now, as the snapshot says it.
        evidenceHighlightKind() { return (extras().highlight?.kind ?? null) as ReturnType<UIClass['evidenceHighlightKind']>; },
        evidenceHighlightNow() { return extras().highlight ?? null; },
        /** The light ended (a filter with nobody left): the main window ends it, if it still lights that group. */
        endEvidenceHighlight(): void {
            const kind = extras().highlight?.kind;
            if (kind) run('highlight-end', { kind });
        },
        pauseLiveFollow(): void { /* following runs in the main window */ },
        /** Places answered through the main window's dialog: what the research's status says it takes. */
        waitingPlacesAccess() {
            const features = session()?.features ?? [];
            const canAnswer = read()?.bridgeUp === true && features.includes(PLACES_ANSWER_FEATURE);
            return { canAnswer, canUndo: canAnswer && features.includes(PLACES_UNDO_FEATURE), base: null, features, unknownAll: false };
        },
        // The tree's "Verifying" as the main window's snapshot says it: Stop asked there, the bulk dialog opened there.
        treeVerifyNow() { return extras().verify ?? null; },
        // The houses of What the research knows (spec 145 T9 §7) as the main window read them; a house's page there.
        knowsHousesNow() { return extras().houses ?? []; },
        openHouse(id: string, _parent?: string, opts: { section?: string } = {}): void {
            run('open-house', { houseId: id, ...(opts.section === 'unknown' ? { section: 'unknown' as const } : {}) });
        },
        // A list's task in the Queue (spec 190 §9): its list opened in the main window.
        openQueueList(listId: string): void { run('open-list', { listId }); },
        // Handing a task over (spec 201): its dialogs and what is written stand in the main window (its pairing).
        showHandover(given: string | readonly string[], opts: { again?: boolean; line?: { id: string; name: string; n: number } } = {}): void {
            const tasks = typeof given === 'string' ? [given] : [...given];
            if (opts.line) run('handover', { do: 'line', line: opts.line });
            else if (tasks.length > 1) run('handover', { do: 'give', task: tasks[0], tasks });
            else run('handover', { do: opts.again ? 'again' : 'give', task: tasks[0] });
        },
        showHandoverReturn(): void { run('handover', { do: 'return', task: session()?.handover?.from?.tasks[0]?.id ?? '' }); },
        showHandoverTakeBack(task: string, _from?: unknown, _given?: unknown, all = false): void { run('handover', { do: 'take-back', task, ...(all ? { all: true } : {}) }); },
        handoverAcceptOpen(task: string): void { run('handover', { do: 'accept', task }); },
        showHandoverUndo(_where: unknown, task: string): void { run('handover', { do: 'undo', task }); },
        handoverLeftOpen(id: string): void { run('handover', { do: 'left', task: id }); },
        async handoverSameDecide(id: string, take: 'same' | 'other'): Promise<void> { run('handover', { do: take, task: id }); },
        handoverReviewGo(task: string): void { run('handover', { do: 'review', task }); },
        async handoverReviewHalt(task: string): Promise<void> { run('handover', { do: 'review-stop', task }); },
        async handoverSnooze(task: string): Promise<void> { run('handover', { do: 'snooze', task }); },
        /**
         * Stop written by the main window (its bridge): the button here says the work until its outcome (§11.2);
         * nothing heard of the main window for 10 s: "The main Strom window does not respond."
         */
        async writeVerifyStop(): Promise<{ ok: true } | { ok: false; text: string }> {
            const got = await askMainWindow({
                ask: (waitMs) => port.ask('verify-stop', undefined, waitMs),
                waitMs: VERIFY_TIMEOUT_MS + BRIDGE_ANSWER_MS,
                working: () => extras().verifyStopping === true,
                signal: new AbortController().signal,
            });
            const a = got.answer;
            if (a && typeof a === 'object' && 'ok' in a) return a as { ok: true } | { ok: false; text: string };
            if (got.silent) return { ok: false, text: strings.busy.mainWindowSilent };
            // The main window offers no Stop now (the verification ended there meanwhile).
            return { ok: false, text: strings.verify.failed };
        },
        showVerifyBulkDialog(): void { run('verify-bulk'); },
        // Stop of one run (spec 126 U10 §4): written by the main window (its bridge), its outcome said here.
        async writeRunStop(runId: string, finish = false): Promise<{ ok: true } | { ok: false; text: string }> {
            const a = await port.ask('run-stop', { run: runId, ...(finish ? { finish: true } : {}) }, OVERVIEW_ANSWER_WAIT_MS);
            if (a && typeof a === 'object' && 'ok' in a) return a as { ok: true } | { ok: false; text: string };
            return { ok: false, text: a === null ? strings.busy.mainWindowSilent : strings.live.runStopFailed };
        },
        // "Work on the queue…" just opened here: the main window asks the research's bridge, its `work` comes back.
        async freshWorkState(): Promise<Pick<LiveSession, 'work'> | null> {
            const a = await port.ask('work-state', undefined, BRIDGE_ANSWER_MS + OVERVIEW_ANSWER_WAIT_MS);
            return a && typeof a === 'object' && 'work' in a ? a as Pick<LiveSession, 'work'> : null;
        },
        // Research for this tree at the work outside the directions: a dialog of the main window.
        openOffLineSettings(): void { run('offline-settings'); },
        // Research for this tree at Books (Faster by downloading › Settings…): a dialog of the main window.
        openBooksSettings(): void { run('books-settings'); },
        openRunsSettings(): void { run('runs-settings'); },
        offLineSettingsOffered(): boolean { return extras().offLineSettings === true; },
        // Its own overview (no small panel here); none opened or closed here.
        renderLivePanel(this: UIClass): void { this.renderResearchOverview(); },
        openOverviewViewing(): boolean { return !!read()?.source; },
        closeOverviewViewing(): void { /* the main window's */ },
        /** The ◎ switch: following in the main window's tree, as that window says it. */
        liveFollowButton(this: UIClass, size: 'panel' | 'overview' | 'phone'): HTMLButtonElement | null {
            if (read()?.source !== 'live') return null;
            const on = extras().follow.on;
            const L = strings.live;
            const btn = el('button', `live-follow-btn live-follow-btn--${size} sel-opt`, '◎');
            btn.dataset.selForm = 'chip';
            btn.type = 'button';
            btn.setAttribute('aria-pressed', String(on));
            btn.classList.toggle('is-on', on);
            const label = on ? L.followOff : L.followOn;
            btn.setAttribute('aria-label', label);
            btn.title = label;
            btn.onclick = () => this.setLiveFollow(!on);
            return btn;
        },
        // "Follow in" belongs to the main window's views (its small panel has it).
        liveFollowViewRow(): HTMLElement | null { return null; },

        // ---- the actions: asked of the main window ----
        stopLiveFollow(): void { run('stop-follow'); },
        // The state on the element clicked here until the main window says how the start ended (§11.2).
        startFollowLive(_origin?: unknown, _forResearch?: string, el?: HTMLElement | null) {
            return followLiveFromWindow(el ?? activatedElement(), {
                ask: (waitMs) => port.ask('follow-live', undefined, waitMs),
                followStart: () => extras().followStart ?? null,
            }) as ReturnType<UIClass['startFollowLive']>;
        },
        setLiveFollow(on: boolean): void { run('follow-tree', { on }); },
        setLiveFollowView(view: FollowView): void { run('follow-view', { view }); },
        setFollowedRun(id: string | null): void { if (id) run('follow-run', { run: id }); },
        async toggleResearchLive(): Promise<void> { run('turn-on'); },
        async startResearchLive(): Promise<void> { run('turn-on'); },
        overviewShowPerson(id: PersonId): void { run('show-person', { personId: id }); },
        startPersonHighlight(_kind: string, label: string, ids: PersonId[], _recount?: unknown, opts?: { quiet?: boolean }): void {
            const args = { title: label, personIds: [...ids] };
            // Lit again after a filter (nobody asked anew): the main window stays where it is.
            if (opts?.quiet) port.send('show-people', args);
            else run('show-people', args);
        },
        showDirectionInTree(d: LiveDirection): void { run('show-direction', { directionId: d.id }); },
        showDirectionFoundInTree(d: LiveDirection): boolean {
            run('direction-found', { directionId: d.id });
            return true;
        },
        showPersonResearchDialog(personId: PersonId, opts: { hypo?: { id: string }; conflict?: string } = {}): void {
            run('person-research', {
                personId, ...(opts.conflict ? { conflict: opts.conflict } : {}), ...(opts.hypo?.id ? { hypo: opts.hypo.id } : {}),
            });
        },
        async showTreeOverview(): Promise<void> { run('tree-overview'); },
        showWaitingPlaces(focus?: string): void { run('waiting-places', focus ? { focus } : {}); },
        /**
         * The queries' text read by the main window and shown there (it comes forward): the button here says the
         * work until its outcome, a failure under it (§11.2); nothing heard of the main window for 10 s: its silence.
         */
        async readWaitingGroupNote(_s: LiveSession, key: string, name: string): Promise<string | null> {
            port.focusMain();
            const got = await askMainWindow({
                ask: (waitMs) => port.ask('waiting-group-note', { group: key, name }, waitMs),
                waitMs: OVERVIEW_ANSWER_WAIT_MS + BRIDGE_ANSWER_MS,
                working: () => extras().noteReading?.includes(key) ?? false,
                signal: new AbortController().signal,
            });
            const a = got.answer;
            if (a && typeof a === 'object' && 'failed' in a) return typeof a.failed === 'string' ? a.failed : null;
            return got.silent ? strings.busy.mainWindowSilent : null;
        },
        openWaitingImages(_s: LiveSession, w: LiveWaiting, files?: readonly File[]): void {
            run('waiting-images', { itemId: w.id, ...(files?.length ? { files: [...files] } : {}) });
        },
        async openLaterImages(_s: LiveSession, id: string): Promise<void> {
            run('waiting-images', { itemId: id });
        },
        openDirectionForm(opts: DirectionFormOptions): void {
            if (opts.mode === 'edit' && opts.direction) run('line-edit', { directionId: opts.direction.id });
            else if (opts.mode === 'new') run('line-new');
        },
        setWorkingLine(this: UIClass, id: string): void {
            // Selected here at once; the main window's light and queue follow.
            setQueueDirectionFilter(id);
            run('line-select', { directionId: id });
            this.renderResearchOverview();
        },
        async changeDirectionState(d: LiveDirection, what: DirectionStateDo, opts: { reason?: string } = {}): Promise<boolean> {
            if (what !== 'pause' && what !== 'resume' && what !== 'done') return false;
            run('line-state', { directionId: d.id, do: what, ...(opts.reason ? { reason: opts.reason } : {}) });
            return true;
        },
        moveDirection(id: string, move: DirectionMove | { drop: number }): void { run('line-move', { directionId: id, move }); },
        // The suggested directions (spec 183 §8): written by the main window, their state mirrored here as the lines'.
        async createFromSuggestion(sg: LineSuggestion): Promise<void> { run('suggest-create', { suggestion: sg.id }); },
        async closeSuggestion(sg: LineSuggestion): Promise<void> { run('suggest-close', { suggestion: sg.id }); },
        async reopenClosedSuggestion(c: ClosedSuggestion): Promise<void> { run('suggest-reopen', { suggestion: c.id }); },
        editFromSuggestion(_s: LiveSession, sg: LineSuggestion): void { run('suggest-edit', { suggestion: sg.id }); },
        openSuggestBulk(): void { run('suggest-all'); },
        // The closed ones are read by the main window (this window asks no bridge).
        async loadClosedSuggestions(): Promise<void> { /* read there */ },
        toggleSuggestions(this: UIClass, open: boolean): void {
            run('suggest-toggle', { open });
            this.renderResearchOverview();
        },
        toggleClosedSuggestions(this: UIClass, open: boolean): void {
            run('suggest-closed-toggle', { open });
            this.renderResearchOverview();
        },
        // A task's place in the queue: written by the main window (its toast with Undo, a refusal said at the task here).
        async changeTaskOrder(this: UIClass, task: string, what: TaskOrderDo): Promise<boolean> {
            this.closeLiveTaskMenu();
            run('queue-order', { task, do: what });
            return true;
        },
        // "Do next" and its Undo (`queue.next`): written by the main window, its outcome shown here (no answer: the bridge's).
        async writeTaskOrder(this: UIClass, task: string, body: TaskOrderWrite): Promise<TaskOrderOutcome> {
            const r = await port.ask('queue-order', body.do === 'restore' ? { task, do: 'restore', was: body.was } : { task, do: 'next' }, OVERVIEW_ANSWER_WAIT_MS);
            const out = taskOrderOutcomeOf(r) ?? { ok: false, why: 'bridge' };
            if (!out.ok) return out;
            // This window's pages (a search's too): the task first meanwhile, as the main window's are; the next print reads them again.
            if (body.do === 'next') moveQueueItemFirst('', task);
            else if (out.task?.id === task) {
                // Undo: back at once where the bridge's answer puts it (its place, tag and sentence), not with the next status.
                placeQueueItemInLists('', out.task);
                this.renderResearchOverview();
            }
            return out;
        },
        // Tasks to reconsider (spec 194 U4 §1, §2): each write by the main window through its bridge (`review`), its
        // outcome said here (the row, the toast with Undo, the run's state); the list comes again with its next state.
        async reviewPost(_s: LiveSession, body: ReviewDecideBody): Promise<ReviewWriteResult<ReviewDecided>> {
            return readReviewWindowAnswer<ReviewDecided>(await port.ask('review', { do: body.do, ...(body.tasks?.length ? { tasks: [...body.tasks] } : {}), ...(body.expect ? { expect: body.expect } : {}) }, OVERVIEW_ANSWER_WAIT_MS));
        },
        async reviewUndoPost(_s: LiveSession, undo: string): Promise<ReviewWriteResult<ReviewUndone>> {
            return readReviewWindowAnswer<ReviewUndone>(await port.ask('review', { do: 'undo', undo }, OVERVIEW_ANSWER_WAIT_MS));
        },
        async reviewRunPost(_s: LiveSession): Promise<ReviewWriteResult<ReviewRunAsked>> {
            return readReviewWindowAnswer<ReviewRunAsked>(await port.ask('review', { do: 'run' }, OVERVIEW_ANSWER_WAIT_MS));
        },
        async reviewStopPost(_s: LiveSession): Promise<ReviewWriteResult<{ stopped: true }>> {
            return readReviewWindowAnswer<{ stopped: true }>(await port.ask('review', { do: 'stop' }, OVERVIEW_ANSWER_WAIT_MS));
        },
        async reviewEstimateAsk(_s: LiveSession): Promise<[number, number] | null> {
            const r = await port.ask('review', { do: 'dry' }, OVERVIEW_ANSWER_WAIT_MS);
            return Array.isArray(r) && r.length === 2 && r.every(n => typeof n === 'number' && Number.isFinite(n)) ? [r[0] as number, r[1] as number] : null;
        },
        // The card of the agent's browser (spec 156 K3.3): hidden or shown again by the main window through its bridge.
        async browserFixPost(_s: LiveSession, ask: BrowserFixAsk): Promise<BrowserFixAnswer> {
            return readBrowserFixAnswer(await port.ask('browser-fix', ask, OVERVIEW_ANSWER_WAIT_MS));
        },
        // A page of what the agent decided (B097): read by the main window from its bridge, checked here.
        async reviewDecidedPage(_s: LiveSession, ask: DecidedAsk, from: number, count: number): Promise<DecidedPageResult> {
            return readDecidedPage(await port.ask('review-decided', { dids: [...ask.dids], q: ask.q, from, count }, OVERVIEW_PAGE_WAIT_MS));
        },
        // The list read again by the main window (its write's answer); here it comes with the next state.
        reviewReadAgain(): void { /* the main window's */ },
        // A write of the Queue's selection (or its Undo): by the main window, its outcome checked here; this window's pages meanwhile.
        async queueBulkWrite(this: UIClass, req: QueueBulkRequest): Promise<QueueBulkWritten> {
            const r = queueBulkWrittenOf(await port.ask('queue-bulk', req, OVERVIEW_ANSWER_WAIT_MS));
            if (r.ok && req.do === 'next') for (const d of [...r.done].reverse()) moveQueueItemFirst('', d.task);
            return r;
        },
        // A check of a site (spec 175 K1.3): this window asks no bridge, so it cannot pair; paired in the main window
        // (or a device), the main window sends it.
        waitingCheckCanPair(): boolean { return false; },
        taskOrderBusy(id: string): boolean { return extras().taskOrder.busy.includes(id); },
        // The row's state as the main window has it (§4: the spinner past 120 ms there).
        taskOrderView(id: string): RowBusyView | null {
            const t = extras().taskOrder;
            if (!t.busy.includes(id)) return null;
            const m = t.shown?.find(x => x.id === id);
            return { shown: m?.shown ?? false, label: m?.label ?? '' };
        },
        taskOrderRetry(): (() => void) | null { return null; },
        taskOrderProblem(id: string): string { return extras().taskOrder.problems[id] ?? ''; },
        async sendWaitingAnswer(_s: LiveSession, w: LiveWaiting, text: string, _expect?: string, check?: WaitingCheck,
            opts: { files?: readonly File[]; then?: 'now' | 'next' } = {}): Promise<WaitingAnswerSendResult> {
            const files = opts.files?.length ? { files: [...opts.files] } : {};
            const then = opts.then ? { then: opts.then } : {};
            return answerOutcomeOf(await port.ask('waiting-answer', { itemId: w.id, text, ...(check ? { check } : {}), ...files, ...then }, OVERVIEW_ANSWER_WAIT_MS));
        },
        // "Replace with this one" (spec 185 §5): written by the main window (its toast), the outcome back.
        async replaceWaitingAnswer(_s: LiveSession, w: LiveWaiting, text: string, expect: string): Promise<WaitingAnswerSendResult> {
            return answerOutcomeOf(await port.ask('waiting-answer-edit', { itemId: w.id, text, expect }, OVERVIEW_ANSWER_WAIT_MS));
        },
        // A queued task's answer changed or taken back (spec 185 §5): written by the main window (its toast), the outcome back.
        async editQueueAnswer(_s: LiveSession, task: string, text: string, expect: string): Promise<QueueAnswerOutcome> {
            return queueAnswerOutcomeOf(await port.ask('queue-answer', { task, do: 'edit', text, expect }, OVERVIEW_ANSWER_WAIT_MS));
        },
        // The whole text of a queued task's answer (its excerpt alone here): read by the main window's bridge.
        async readQueueAnswerWhole(_s: LiveSession, task: string): Promise<{ text: string; at?: string } | null> {
            return answerWholeOf(await port.ask('queue-answer-whole', { task }, OVERVIEW_ANSWER_WAIT_MS));
        },
        async undoQueueAnswer(s: LiveSession, task: string, expect: string): Promise<QueueAnswerOutcome> {
            const out = queueAnswerOutcomeOf(await port.ask('queue-answer', { task, do: 'undo', expect }, OVERVIEW_ANSWER_WAIT_MS));
            // Taken back: the task waits again, out of this window's queue at once.
            if (out === 'saved') s.queue = s.queue.filter(x => x.id !== task);
            return out;
        },
        // A file of a book's inbox set aside: written by the main window (its toast); answered or gone, the item goes here at once.
        async writeAsideAnswer(this: UIClass, s: LiveSession, w: LiveWaiting, what: AsideDo, image?: number): Promise<AsideOutcome> {
            const r = await port.ask('waiting-aside', { itemId: w.id, do: what, ...(what === 'image' && image !== undefined ? { image } : {}) }, OVERVIEW_ANSWER_WAIT_MS);
            const out = readAsideOutcome(r) ?? { ok: false, text: strings.busy.mainWindowSilent, retry: true, tone: 'danger' };
            if (out.ok || out.gone) s.waiting = s.waiting.filter(x => x.id !== w.id);
            return out;
        },
        // "Did this come from a family tree?" (1127): read and written by the main window (its toast, its tree loaded again).
        async readImportAskItem(_s: LiveSession, w: LiveWaiting): Promise<ImportAskOutcome<ImportAskPreview>> {
            const r = await port.ask('waiting-import', { itemId: w.id, do: 'preview' }, OVERVIEW_ANSWER_WAIT_MS);
            return readImportAskOutcome(r, sanitizeImportAskPreview) ?? { ok: false, text: strings.busy.mainWindowSilent, retry: true, tone: 'danger' };
        },
        async writeImportAskAnswer(this: UIClass, s: LiveSession, w: LiveWaiting, what: ImportAskDo): Promise<ImportAskOutcome<ImportAskWritten>> {
            const r = await port.ask('waiting-import', { itemId: w.id, do: what }, OVERVIEW_ANSWER_WAIT_MS);
            const out = readImportAskOutcome(r, readImportAskWritten) ?? { ok: false, text: strings.busy.mainWindowSilent, retry: true, tone: 'danger' };
            if (out.ok || out.gone) s.waiting = s.waiting.filter(x => x.id !== w.id);
            return out;
        },
        // Things deleted in the app earlier (`waiting.deleted`): the same way (its toast with Undo is the main window's).
        async readDeletedAskItem(_s: LiveSession, w: LiveWaiting): Promise<ImportAskOutcome<DeletedAskPreview>> {
            const r = await port.ask('waiting-deleted', { itemId: w.id, do: 'preview' }, OVERVIEW_ANSWER_WAIT_MS);
            return readImportAskOutcome(r, sanitizeDeletedAskPreview) ?? { ok: false, text: strings.busy.mainWindowSilent, retry: true, tone: 'danger' };
        },
        async writeDeletedAskAnswer(this: UIClass, s: LiveSession, w: LiveWaiting, answer: DeletedAskAnswer): Promise<ImportAskOutcome<DeletedAskWritten>> {
            const args = answer.do === 'take' ? { itemId: w.id, do: 'take' as const, items: answer.items } : { itemId: w.id, do: 'keep' as const };
            const r = await port.ask('waiting-deleted', args, OVERVIEW_ANSWER_WAIT_MS);
            const out = readImportAskOutcome(r, readDeletedAskWritten) ?? { ok: false, text: strings.busy.mainWindowSilent, retry: true, tone: 'danger' };
            if (out.ok || out.gone) s.waiting = s.waiting.filter(x => x.id !== w.id);
            return out;
        },
        // People missing from the last file sent (`waiting.missing`): the same way.
        async readMissingAskItem(_s: LiveSession, w: LiveWaiting): Promise<ImportAskOutcome<MissingAskPreview>> {
            const r = await port.ask('waiting-missing', { itemId: w.id, do: 'preview' }, OVERVIEW_ANSWER_WAIT_MS);
            return readImportAskOutcome(r, sanitizeMissingAskPreview) ?? { ok: false, text: strings.busy.mainWindowSilent, retry: true, tone: 'danger' };
        },
        async writeMissingAskAnswer(this: UIClass, s: LiveSession, w: LiveWaiting, what: 'keep' | 'each'): Promise<ImportAskOutcome<MissingAskWritten>> {
            const r = await port.ask('waiting-missing', { itemId: w.id, do: what }, OVERVIEW_ANSWER_WAIT_MS);
            const out = readImportAskOutcome(r, readMissingAskWritten) ?? { ok: false, text: strings.busy.mainWindowSilent, retry: true, tone: 'danger' };
            if (out.ok || out.gone) s.waiting = s.waiting.filter(x => x.id !== w.id);
            return out;
        },
        // "Retry with the agent" (spec 089 §1.3): written by the main window (its toast); taken, the item goes here at once.
        async retryWaitingItem(this: UIClass, s: LiveSession, w: LiveWaiting): Promise<WaitingRetryResult | null> {
            const r = await port.ask('waiting-agent-retry', { itemId: w.id }, OVERVIEW_ANSWER_WAIT_MS) as WaitingRetryResult | null;
            if (r && typeof r === 'object' && r.ok === true) {
                s.waiting = s.waiting.filter(x => x.id !== w.id);
                this.renderResearchOverview();
            }
            return r && typeof r === 'object' && typeof r.ok === 'boolean' ? r : null;
        },
        // "Retry all with the agent" of a place (spec 089 §4): written by the main window (its toast); what it took back goes here at once.
        async retryWaitingGroup(this: UIClass, s: LiveSession, key: string): Promise<GroupRetryResult | null> {
            const r = await port.ask('waiting-group-agent-retry', { group: key }, OVERVIEW_ANSWER_WAIT_MS) as GroupRetryResult | null;
            if (!r || typeof r !== 'object' || typeof r.ok !== 'boolean') return null;
            if (r.ok && Array.isArray(r.retried) && r.retried.length > 0) {
                const taken = new Set(r.retried);
                s.waiting = s.waiting.filter(x => !(x.group?.key === key && taken.has(researchTaskRef(x.id) ?? '')));
                this.renderResearchOverview();
            }
            return r;
        },
        async markWaitingSent(_s: LiveSession, w: LiveWaiting, day?: string): Promise<void> { run('waiting-sent', { itemId: w.id, ...(day ? { day } : {}) }); },
        async changeWaitingSentDay(_s: LiveSession, w: LiveWaiting, day: string): Promise<undefined> {
            run('waiting-sent', { itemId: w.id, day, change: true });
            return undefined;
        },
        async markWaitingUnsent(_s: LiveSession, id: string): Promise<undefined> { run('waiting-unsent', { itemId: id }); return undefined; },
        async markWaitingGroupSent(_s: LiveSession, key: string, day?: string): Promise<void> { run('waiting-group-sent', { group: key, ...(day ? { day } : {}) }); },
        // The scope of Awaiting action is the main window's (spec 150): it sets it, its next snapshot draws it here.
        openWaitingScope(scope: WaitingScope): void { run('waiting-scope', { scope }); },
        clearWaitingScope(_s?: LiveSession | null): void { run('waiting-scope', { scope: null }); },
        // A row's own write (§7) as the main window has it: "saving", or refused with its sentence; Try again asks it.
        waitingRowNote(_s: LiveSession, id: string): RowNote | null {
            const ww = extras().waitingWrite;
            if (!ww) return null;
            if (ww.saving.includes(id)) return { kind: 'saving' };
            const r = ww.refused.find(x => x.id === id);
            if (!r) return null;
            const said = refusalsSaid.get(id) === r.text;
            refusalsSaid.set(id, r.text);
            return {
                kind: 'refused', tint: r.tint,
                refusal: { text: r.text, phase: 'todo', at: 0, untinted: !r.tint, said, ...(r.retry ? { retry: () => run('waiting-retry', { itemId: id }) } : {}) },
            };
        },
        touchWaitingRow(): boolean { return false; },
        retryWaitingRow(_s: LiveSession, id: string): boolean {
            run('waiting-retry', { itemId: id });
            return true;
        },
        // Leave as is at a finding (spec 109 §4): written by the main window (its toast with Undo); the row goes here at once.
        async keepWaitingAudit(this: UIClass, s: LiveSession, w: LiveWaiting): Promise<void> {
            if (!w.audit || auditResearchUnavailable(s)) return;
            setWaitingAuditState(itemKey(s, w.id), { phase: 'kept', stamp: w.audit.stamp });
            run('waiting-audit', { itemId: w.id, do: 'keep' });
            this.renderResearchOverview();
        },
        async unkeepWaitingAudit(this: UIClass, s: LiveSession, id: string): Promise<undefined> {
            setWaitingAuditState(itemKey(s, id), null);
            run('waiting-audit', { itemId: id, do: 'unkeep' });
            this.renderResearchOverview();
            return undefined;
        },
        // The fix (spec 109 §2): its preview read and the fix written by the main window (its toast with Undo there);
        // the preview, its refusals and the focus are this window's.
        async readWaitingAuditPreview(_s: LiveSession, w: LiveWaiting): Promise<WaitingAuditPreviewResult> {
            const r = await port.ask('waiting-audit', { itemId: w.id, do: 'preview' }, OVERVIEW_ANSWER_WAIT_MS);
            const o = r && typeof r === 'object' ? r as Record<string, unknown> : null;
            const preview = o?.ok === true ? asAuditPreview(o.preview) : null;
            return preview ? { ok: true, preview } : auditRefusalOf(o?.ok === false ? o : { code: 'network' });
        },
        async writeWaitingAuditFix(_s: LiveSession, w: LiveWaiting, expect: string): Promise<WaitingAuditResult> {
            const r = await port.ask('waiting-audit', { itemId: w.id, do: 'fix', expect }, OVERVIEW_ANSWER_WAIT_MS);
            const o = r && typeof r === 'object' ? r as Record<string, unknown> : null;
            if (o?.ok === true) {
                const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof researchTaskRef(x) === 'string') : []);
                return { ok: true, task: researchTaskRef(o.task) ?? '', tasks: ids(o.tasks), woke: ids(o.woke), head: '' };
            }
            return auditRefusalOf(o?.ok === false ? o : { code: 'network' });
        },
        async undoWaitingAuditFix(this: UIClass, _s: LiveSession, id: string): Promise<undefined> {
            run('waiting-audit', { itemId: id, do: 'unfix' });
            return undefined;
        },
        /**
         * The file written by the main window (its write, its version): the button here says the work until its
         * outcome; nothing heard of the main window for 10 s, null ("The main Strom window does not respond.").
         */
        async writeWaitingFile(s: LiveSession, task: string, file: File): Promise<WaitingFileResult | null> {
            const w = s.waiting.find(x => researchTaskRef(x.id) === task);
            if (!w) return { ok: false, code: 'none', status: 0, retryAfter: null, reason: '' };
            const got = await askMainWindow({
                ask: (waitMs) => port.ask('waiting-file', { itemId: w.id, file }, waitMs),
                waitMs: Math.max(FILE_RELAY_MIN_MS, file.size / 2000) + BRIDGE_ANSWER_MS,
                working: () => extras().fileSending?.includes(w.id) ?? false,
                signal: new AbortController().signal,
            });
            const answer = got.answer;
            if (answer && typeof answer === 'object' && 'ok' in answer) return answer as WaitingFileResult;
            // The main window cannot write it (the row gone, writes off there): as a row gone.
            if (answer === false) return { ok: false, code: 'none', status: 0, retryAfter: null, reason: '' };
            return null;
        },
        askWaitingHypothesis(h: ResearchHypothesis, what: 'decide' | 'abandon' | 'keep-open', variant?: string): void {
            if (!h.id) return;
            run('hypothesis-ask', { hypothesisId: h.id, do: what, ...(variant ? { variant } : {}) });
        },
        acceptHypothesisProposals(ids: readonly string[]): void { run('hypotheses-accept', { ids: [...ids] }); },
        // Where an item leads and how a conflict's row stands (B091): as the main window says; what shows there brings it forward.
        waitingAnswerWay(w: LiveWaiting): WaitingWay | null { return extras().waitingWays?.[w.id] ?? null; },
        waitingConflictRow(w: LiveWaiting): ConflictRowState | undefined {
            return deciding.has(w.id) ? { busy: true } : extras().conflictRows?.[w.id];
        },
        answerResearchTask(this: UIClass, w: LiveWaiting): void {
            const way = this.waitingAnswerWay(w);
            run('answer-task', { itemId: w.id });
            if (way && !isWaitingLink(way)) port.focusMain();
        },
        async decideWaitingConflict(this: UIClass, w: LiveWaiting, take: ResearchConflictTake): Promise<void> {
            if (this.waitingConflictRow(w)?.busy) return;
            const forward = extras().conflictRows?.[w.id]?.main === true;
            deciding.add(w.id);
            this.renderResearchOverview();
            // A code, a confirmation or an edit to send shows there; so long as somebody reads it, its answer is waited for.
            if (forward) port.focusMain();
            const r = await port.ask('waiting-decide', { itemId: w.id, take }, forward ? CONFLICT_PERSON_WAIT_MS : OVERVIEW_ANSWER_WAIT_MS);
            deciding.delete(w.id);
            const a = r && typeof r === 'object' && typeof (r as ConflictRowAnswer).said === 'string' ? r as ConflictRowAnswer : null;
            if (a?.gone) for (const s of new Set([liveSession(), researchSession()])) if (s) s.waiting = s.waiting.filter(x => x.id !== w.id);
            this.renderResearchOverview();
            const said = a ? a.said : strings.busy.mainWindowSilent;
            if (said) this.showToast(said, 6000, a?.gone ? { action: { label: strings.conflict.show, run: () => port.focusMain() } } : {});
        },
        // A transcript the agent proposed (spec 175 K2.1): this window has no tree; the main window opens the source.
        waitingProposalButton(s: LiveSession | null, w: LiveWaiting, cls: string): HTMLButtonElement | null {
            if (!w.proposalSource || !s || s.ended) return null;
            const T = strings.live.waitingTask;
            const btn = document.createElement('button');
            btn.className = cls;
            btn.type = 'button';
            btn.textContent = T.proposalOpen;
            btn.dataset.action = 'proposal';
            btn.title = T.proposalOpenHint(w.proposalSource);
            btn.onclick = () => run('waiting-proposal', { itemId: w.id });
            return btn;
        },
        // A task for the agent (spec 173 U4 §9): the main window's gates and the tasks it knows; given and shown there.
        agentTaskGate() { return extras().agentTask?.gate ?? null; },
        agentTaskUndoGate() { return extras().agentTask?.undo ?? null; },
        agentTaskReadOn(): boolean { return extras().agentTask?.read === true; },
        agentTasksCached(): AgentTask[] { return windowAgentTasks(extras().agentTask?.tasks); },
        async agentTasksKnown(): Promise<AgentTask[] | null> {
            const t = extras().agentTask;
            return t?.read ? windowAgentTasks(t.tasks) : null;
        },
        agentTasksStale(): void { /* the main window asks its bridge */ },
        openAgentTaskDialog(): void { run('agent-task', {}); },
        openAgentTaskChanges(id: string): void { run('agent-task-changes', { task: id }); },
        /** The research's link as the main window would build it for its tree (kept to be asked by action). */
        activeResearchLink(this: UIClass, action: ResearchLinkAction, params: Omit<ResearchLinkParams, 'tree'> = {}): string | null {
            if (!this.researchLinkAvailable(action)) return null;
            const tree = read()?.researchId;
            const url = tree ? researchSchemeUrl(action, { tree, ...params }, announcedResearchScheme()) : null;
            if (url) links.set(url, { link: action, params: { ...params } });
            return url;
        },
        /** Handing the link over: the main window builds it for its open tree and launches it. */
        handOverResearchLink(url: string): void {
            const l = links.get(url);
            if (!l || !(RESEARCH_LINK_ACTIONS as readonly string[]).includes(l.link)) return;
            // "Work on the queue…" starts the agent there: the main window says so as for its own link.
            port.send('research-link', { link: l.link, params: l.params, ...(l.link === 'work' ? { kind: 'agent' } : {}) });
        },
        /** "Work on the queue…" or a direction's own run started from here: the main window hands it over and keeps its state (3a). */
        beginRunWork(this: UIClass, url: string, scope?: string): void {
            lastWorkUrls.set(scope ?? 'queue', url);
            this.handOverResearchLink(url);
        },
        /** The start of the queue's work as the main window has it. */
        queueStartNow(): { phase: 'starting' | 'silent'; startedAt: number } | null {
            return extras().queueStart ?? null;
        },
        /** Every start of the research's work as the main window has it. */
        runStartsNow(): Array<{ scope: string; view: { phase: 'starting' | 'silent'; startedAt: number } }> {
            return extras().runStarts ?? [];
        },
        /** Try again: the same link once more through the main window. */
        retryQueueWork(this: UIClass, scope?: string): void {
            const url = lastWorkUrls.get(scope ?? 'queue');
            if (url) this.handOverResearchLink(url);
        },
        /** A link from here: the element's state a moment; the main window hands it over and waits for its proof. */
        launchResearchLink(this: UIClass, url: string, kind: ResearchLinkKind = 'terminal', el?: HTMLElement | null): Promise<OpenBusyResult> {
            if (kind === 'version') { this.handOverResearchLink(url); return Promise.resolve('opened'); }
            return openResearchBusy(el ?? null, url, { agent: kind === 'agent', relayed: true }, {
                handOver: (link) => this.handOverResearchLink(link),
                ask: async () => null,
                statusNow: () => null,
                bridgeDown: () => false,
            });
        },
    };
}

/** The last "Work on the queue…" link and each direction's run link started from this window, by scope (their Try again). */
const lastWorkUrls = new Map<string, string>();
/** A refused row's sentence drawn here already (its text): `role=alert` only on its first drawing. */
const refusalsSaid = new Map<string, string>();

/** The drawn sessions now (the overrides read the session of the last snapshot). */
let drawnNow: OverviewWindowDrawn | null = null;

/**
 * Start the overview's own window: the overrides on `ui`, the queue's lists
 * from the main window, and every `research-state` drawn as it comes.
 */
export function startOverviewWindowView(ui: UIClass, mainPort: OverviewWindowPort, treeName: () => string, host: OverviewWindowHost | null = null): OverviewWindowView {
    let state: OverviewResearchState | null = null;
    const screen = (): OverviewWindowScreen => overviewWindowScreen({
        state, connection: host?.connection() ?? 'connected', lastHeardAt: host?.lastHeardAt() ?? 0,
        gone: host?.treeGone() ?? false, locked: host?.locked() ?? false,
    });
    /**
     * The tree locked in the main window (§3.6): what was drawn of its
     * research goes (not shown, not kept); the main window sends it again
     * after the unlock. The snapshot that says so stays (it holds nothing).
     */
    const dropLocked = (): void => {
        if (state && !state.locked) state = null;
        drawnNow = null;
        setOverviewWindowDrawn(null);
        resetQueueLists();
        resetDecidedLists();
        resetDiary();
        mirrorStatus(null, null);
    };
    /** The main window's status said locked when last drawn (its snapshot may come before or after it). */
    let statusLocked = false;
    /** The research whose status this window reads as the main window's (it goes with another research or none). */
    let mirroredId: string | null = null;
    /**
     * The research's status as the main window has it, read here as there (its features: Accept proposals, a
     * hypothesis decided in place, a device's sends); none for a locked tree, a tree without research or none said.
     */
    const mirrorStatus = (next: OverviewResearchState | null, session: LiveSession | null): void => {
        const rid = next && !next.locked ? next.researchId : null;
        const st = next && rid ? overviewStatusFrom(next, session) : null;
        if (mirroredId && mirroredId !== rid) setMirroredResearchStatus(mirroredId, null);
        mirroredId = rid;
        if (!rid) return;
        if (st) setMirroredResearchStatus(rid, st.status as unknown as LiveStatus, st.up);
        else setMirroredResearchStatus(rid, null);
    };
    const port = gatedOverviewPort(mainPort, () => host?.connection() === 'main-closed');
    Object.assign(ui, overviewWindowOverrides(port, () => state));
    const ownSection = host?.section?.() ?? null;
    setOverviewOwnWindow({
        treeName,
        section: () => ownSection,
        windowMenu: () => host?.windowMenu?.() ?? null,
        hover: (id) => port.send('hover-person', { personId: id }),
        frozenAt: () => {
            const sc = screen();
            return sc.closed ? sc.asOf : null;
        },
        strip: () => {
            const sc = screen();
            return sc.closed && host ? overviewClosedStrip(sc.asOf, host) : null;
        },
    });
    // The whole overview's window opens its sections in windows of their own (spec 161); a section's window opens none.
    const spawnSection = host?.spawnSection;
    if (!ownSection && spawnSection) {
        setSectionWindowsAccess({
            open: () => sectionWindowsOf(state),
            focus: (key) => port.send('section-focus', { section: key }),
            spawn: (key) => spawnSection(key, null),
        });
    }
    /** Directions are drawn in this window: their own, or the whole overview with them in it. */
    const directionsHere = (st: OverviewResearchState | null): boolean =>
        ownSection ? ownSection === 'directions' : !sectionWindowsOf(st).includes('directions');
    // "Show the branch ›" (spec 050): here, else the main window shows it (in the overview there, or the window with Directions).
    ui.showOffLineBranch = (id: string): void => {
        if (directionsHere(state)) {
            ui.revealOffLineBranch(id);
            return;
        }
        port.send('show-branch', { branch: id });
        if (!sectionWindowsOf(state).includes('directions')) port.focusMain();
    };
    // A read at the moment the main window reloads or connects to the research again: asked again, not failed at once.
    const readOfMain = (action: OverviewActionId, args: unknown): Promise<unknown> =>
        askWhileAway(ms => port.ask(action, args, ms), OVERVIEW_PAGE_WAIT_MS,
            () => host?.connection() !== 'main-closed' && !!state && !state.locked && state.bridgeUp);
    // The queue's pages and its search (spec 052 §1 here): this window's own lists, each page asked of the main window.
    setQueueRemote({
        page: async (filter, from, count) => readQueuePage(await readOfMain('queue-list', { filter, from, count })),
        up: () => !!state && !state.locked && state.bridgeUp,
    });
    // The diary (spec 142 §6 here): each read asked of the main window, which asks its bridge.
    setDiaryRemote({ read: async (q) => readDiaryResult(await readOfMain('diary-read', q)) });
    // The Diary's search in the whole research (spec 142 §21): asked of the main window, which asks its bridge.
    setWholeSearchRemote({ search: async (way, q, lang) => readWholeResult(await readOfMain('diary-search', { way, q, lang })) });
    // The changes of a day older than the snapshot's list reaches (spec 142 D4): each page asked of the main window.
    setLogPeriodRemote({ page: async (since, until) => readLogPage(await readOfMain('log-read', { since, until })) });
    /** The overview over the snapshot, or what stands in its place (the renderer draws nothing without a session). */
    const render = (): void => {
        // The status turned to locked: what is drawn goes now (the main window's locked snapshot follows).
        const lockedNow = host?.locked() ?? false;
        if (lockedNow && !statusLocked) dropLocked();
        statusLocked = lockedNow;
        const sc = screen();
        if (sc.content === 'locked') dropLocked();
        // The tree deleted: the overview of the tree the main window shows now is not drawn here (its snapshot is kept).
        setOverviewWindowDrawn(sc.content === 'gone' ? null : drawnNow);
        ui.renderResearchOverview();
        if (!host || typeof document === 'undefined') return;
        renderOverviewWindowState(screen(), state?.treeName || treeName(), host, ownSection ? overviewSectionLabel(ownSection) : null);
    };
    // A page came (or failed): drawn again, the focus kept on Load more or moved to the rows it brought.
    onQueueListsChange(() => ui.queueListsChanged(render));
    // A day of the diary came (or failed): drawn again, the focus kept on the day's arrows.
    onDiaryChange(() => {
        const back = keepDiaryFocus();
        render();
        back();
    });
    // A section's choice made here, in the main window or in Settings: drawn again (the record is shared).
    const onPrefs = (): void => { if (state) render(); };
    if (typeof document !== 'undefined') {
        document.addEventListener(SECTION_PREFS_EVENT, onPrefs);
        watchSectionPrefsStorage();
    }
    return {
        state: () => state,
        apply(raw: unknown): boolean {
            const next = readOverviewState(raw);
            if (!next) return false;
            // A locked tree's: nothing of it is taken in.
            if (next.locked) {
                state = next;
                mirrorStatus(null, null);
                render();
                return true;
            }
            const prevSession = drawnNow?.live ?? drawnNow?.viewing?.session ?? null;
            const sameResearch = !!state && state.researchId === next.researchId && state.treeId === next.treeId;
            // A section whose window closed comes back here lit for a while (spec 161 §4, as in the main window).
            if (!ownSection && state) {
                const now = sectionWindowsOf(next);
                for (const key of sectionWindowsOf(state)) {
                    const pk = now.includes(key) ? null : prefKeyOfOverview(key);
                    if (pk) noteSectionMoved(pk);
                }
            }
            state = next;
            const d = overviewWindowDrawn(next, sameResearch ? prevSession : null);
            drawnNow = { live: d.live, viewing: d.viewing };
            setOverviewWindowDrawn(drawnNow);
            const s = d.live ?? d.viewing?.session ?? null;
            mirrorStatus(next, s);
            // What only the main window knows: the lines' writes, the hypotheses waited for, the queue's pages.
            applyDirectionsWindowState(next.extras.lines, s, (id) => port.send('line-retry', { directionId: id }));
            // The person's items the main window's ! lit (1209 N1): lit here too.
            setWindowWaitingFocus(readWaitingFocus(next.extras.waitingFocus));
            // The runs of the agent asked, stopping or refused in the main window (spec 194 U4 §1).
            applyReviewRunWindowState(next.extras.review);
            if (next.researchId) {
                replacePendingHypotheses(next.researchId, next.extras.hypotheses.pending as Record<string, PendingHypothesis>);
                setAcceptBatch(next.researchId, next.extras.hypotheses.batch as AcceptBatch | null);
            }
            // Another research: its pages are read anew; the queue's new print reads the lists shown again.
            if (!sameResearch) {
                resetQueueLists();
                resetDecidedLists();
                resetDiary();
                resetDiaryView();
                // The diary the main window showed (spec 142 §7): the same day, direction and unfolded sessions here.
                const held = next.extras.diary;
                if (held && held.researchId === next.researchId && applyDiaryHandover(held.read)) applyDiaryViewHandover(held.view);
                // The Queue's filter the main window's overview had (spec 180 K2.3): the same tags here.
                applyQueueFilterHandover(next.extras.queueFilter, s);
                // Awaiting action's place and phase too (its sections are kept on the device, read here alike).
                applyWaitingFilterHandover(next.extras.waitingFilter, s);
            }
            if (s?.queueCounts?.rev) noteQueueRev('', s.queueCounts.rev);
            // New to do since the last snapshot: unfolded here as while following (unless kept collapsed or hidden).
            const freshTodo = s ? todoWaiting(d.fresh) : [];
            if (s && freshTodo.length > 0) {
                for (const w of freshTodo) s.waitingView.fresh.add(w.id);
                const pref = sectionPrefs().waiting;
                if (pref === undefined || pref === 'expanded') ui.openWaitingItems(s, freshTodo);
                else for (const w of freshTodo) s.waitingPendingOpen.add(w.id);
            }
            render();
            // An item the main window asks to show (a house's "Answer"): opened here, in view.
            const reveal = s?.waitingReveal?.id;
            if (s && reveal && screen().content === 'overview') {
                s.waitingReveal = null;
                ui.revealOverviewWaitingItem(reveal);
            }
            const branch = s?.branchReveal?.id;
            if (s && branch) {
                s.branchReveal = null;
                if (directionsHere(next) && screen().content === 'overview') ui.revealOffLineBranch(branch);
            }
            return true;
        },
        render,
        screen,
        stop(): void {
            if (typeof document !== 'undefined') document.removeEventListener(SECTION_PREFS_EVENT, onPrefs);
            setOverviewOwnWindow(null);
            setOverviewWindowDrawn(null);
            setWindowWaitingFocus(null);
            onQueueListsChange(null);
            setQueueRemote(null);
            onDiaryChange(null);
            setDiaryRemote(null);
            setWholeSearchRemote(null);
            setLogPeriodRemote(null);
            mirrorStatus(null, null);
            drawnNow = null;
        },
    };
}

/**
 * This window asks no bridge (§6): a request to another origin or a stream
 * is refused here, whatever code would make it (a safety net under the
 * overrides). Returns how to put them back (tests).
 */
export function guardOverviewWindowNetwork(win: Window & typeof globalThis = window): () => void {
    const fetchBefore = win.fetch;
    const esBefore = win.EventSource;
    const own = (url: string): boolean => {
        try {
            const u = new URL(url, win.location.href);
            return u.protocol === 'data:' || u.protocol === 'blob:' || u.origin === win.location.origin;
        } catch {
            return false;
        }
    };
    if (typeof fetchBefore === 'function') {
        win.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
            if (!own(url)) return Promise.reject(new TypeError('The overview window asks no bridge'));
            return fetchBefore.call(win, input, init);
        }) as typeof fetch;
    }
    if (typeof esBefore === 'function') {
        win.EventSource = class {
            constructor() { throw new TypeError('The overview window follows no bridge'); }
        } as unknown as typeof EventSource;
    }
    return () => {
        win.fetch = fetchBefore;
        win.EventSource = esBefore;
    };
}
