/**
 * The main window's side of the Research overview in a window of its own
 * (spec 079 §6, K3): the state it sends there (`research-state`) and the
 * research actions it runs for it (`research-action`) with today's functions.
 * The contract is windows/overview-window.ts; the posting is wired in
 * windows/window-start.ts.
 */

import { readBrowserFixAnswer } from '../browser-fix-bridge.js';
import { DataManager } from '../data.js';
import { storedResearchBridge } from '../research-device.js';
import { TreeManager } from '../tree-manager.js';
import type { PersonId, TreeId } from '../types.js';
import { DIARY_SEARCH_FEATURE, LOG_SINCE_FEATURE, researchTaskRef, type ResearchLinkParams } from '../research-link.js';
import { strings } from '../strings.js';
import type { WaitingWay } from '../waiting-way.js';
import type { ConflictRowState } from './waiting-decide-ui.js';
import { PEOPLE_SEARCH_FEATURE } from '../device/device-research-data.js';
import { fetchWholeSearch, type WholeResult } from '../research-diary-search.js';
import { waitingFileWritable } from '../research-waiting-write.js';
import { pendingHypothesesOf } from '../research-hypothesis-wait.js';
import { acceptBatch } from '../research-hypothesis-waiting.js';
import { decidedPaged, readDecidedPage } from '../research-decided-pages.js';
import { fetchQueuePage, type QueuePageResult } from '../research-queue-pages.js';
import { READ_AWAY } from '../windows/away-ask.js';
import { diaryHandover, diaryOffered, fetchDiary, type DiaryResult } from '../research-diary.js';
import { fetchLogPage, type LogPage } from '../research-period-log.js';
import { diaryViewHandover } from './research-diary-ui.js';
import { researchHypotheses } from '../view-links.js';
import { uiModule } from './module.js';
import { scopedWaiting } from '../research-waiting.js';
import { followStartOf, liveSession, overviewViewing, overviewViewingForWindows, queuePaged, researchSession, setOverviewViewingForWindows, waitingFocusForWindows, type LiveSession } from './research-ui.js';
import { closedSuggestionRead, directionsWindowState, retryDirectionProblem } from './research-directions-ui.js';
import { reviewRunWindowState } from './review-waiting-ui.js';
import { queueNextOffered, taskOrderWindowState } from './research-offline-ui.js';
import { hoverCard } from './research-overview-ui.js';
import { noteSectionMoved } from './live-section-edit-ui.js';
import { prefKeyOfOverview } from './live-section-prefs.js';
import { OVERVIEW_START_MS } from './research-live-ui.js';
import { queueFilterHandover, type QueueFilterHandover } from './queue-filter-ui.js';
import { waitingFilterHandover, type WaitingFilterHandover } from './waiting-filter-ui.js';
import {
    OVERVIEW_STATE_VERSION, bridgeSecrets, cloneSafe, emptyOverviewExtras, focusOverviewWindow, focusSectionWindow, overviewChanged, overviewInWindow, overviewSessionData, overviewStatusData,
    sectionWindowsOpen,
    type OverviewAction, type OverviewExtras, type OverviewResearchState, type OverviewSource, type OverviewViewingData,
} from '../windows/overview-window.js';

/** Rows whose file the main window writes for the overview window now (its snapshot says so). */
const filesSending = new Set<string>();
/** Places whose queries' text the main window reads for the overview window now. */
const notesReading = new Set<string>();
/** Stop of the verification asked by the overview window and written here now. */
let verifyStopping = false;
/** The diary the overview here showed when it moved to its own window (spec 142 §7), sent with its snapshots. */
let diaryHeld: { researchId: string; read: unknown; view: unknown } | null = null;
/** The Queue's filter of the overview here when it moved to its own window (spec 180 K2.3), for that research. */
let queueFilterHeld: { researchId: string; filter: QueueFilterHandover } | null = null;
/** Awaiting action's place and phase picked here when the overview moved to its own window (spec 180 K2.3). */
let waitingFilterHeld: { researchId: string; filter: WaitingFilterHandover } | null = null;

/** What the overview window draws: the followed research of the open tree, else its research viewed without following. */
function windowSession(): { s: LiveSession; source: OverviewSource } | null {
    const treeId = DataManager.getCurrentTreeId();
    const l = liveSession();
    if (l && !l.ended && l.treeId === treeId) return { s: l, source: 'live' };
    const v = overviewViewing();
    if (v && v.treeId === treeId) return { s: v.session, source: v.kind };
    return null;
}

/** The research's session is being opened, restored or connected to again: its reads are for a moment later. */
function sessionAway(s: LiveSession | null | undefined): boolean {
    return !s || (!s.ended && (s.lostSince !== null || !s.features));
}

export const overviewWindowMethods = uiModule({
    /**
     * An overview window opened or closed (spec 079 6g). Opened: the overview
     * here closes (whatever it showed) and does not open again while the
     * window lasts; the small panel stays. Closed: as before it opened; the
     * overview it showed without following goes with it, and a following
     * begun meanwhile does not open one here.
     */
    overviewWindowOpenChanged(open: boolean): void {
        if (open) {
            // The diary shown here goes along to the window (its day, direction, unfolded sessions), before it is forgotten here.
            const researchId = DataManager.getCurrentTreeId() ? this.activeResearchId() : null;
            const read = researchId && windowSession() ? diaryHandover() : null;
            diaryHeld = researchId && read ? { researchId, read, view: diaryViewHandover() } : null;
            // The Queue's filter goes along too (spec 180 K2.3), before the overview here closes and forgets it.
            const filter = researchId ? queueFilterHandover(windowSession()?.s) : null;
            queueFilterHeld = researchId && filter ? { researchId, filter } : null;
            const waitingFilter = researchId ? waitingFilterHandover(windowSession()?.s) : null;
            waitingFilterHeld = researchId && waitingFilter ? { researchId, filter: waitingFilter } : null;
            this.closeResearchOverview();
            this.renderLivePanel();
            return;
        }
        diaryHeld = null;
        queueFilterHeld = null;
        waitingFilterHeld = null;
        const s = liveSession();
        if (s) {
            s.overview = false;
            // Its scope of Awaiting action went with it (spec 150).
            s.waitingScope = null;
        }
        this.closeOverviewViewing();
        this.renderLivePanel();
    },

    /**
     * A section's window is about to open from here (spec 161 §4): the Diary shown here goes along (its day,
     * direction and unfolded sessions), as to the overview's own window.
     */
    noteSectionWindowOpening(key: string): void {
        if (key !== 'timeline') return;
        const researchId = DataManager.getCurrentTreeId() ? this.activeResearchId() : null;
        const read = researchId && windowSession() ? diaryHandover() : null;
        if (researchId && read) diaryHeld = { researchId, read, view: diaryViewHandover() };
    },

    /**
     * The overview's sections in windows of their own changed (spec 161 §3, §4): the overview here draws a row
     * for each; a section whose window closed comes back in its place, lit for a while (as after a move).
     */
    sectionWindowsChanged(open: readonly string[], closed: readonly string[]): void {
        // The last one closed and nothing else showed the overview: the viewing opened for them goes.
        if (open.length === 0 && !overviewInWindow() && overviewViewingForWindows()) this.closeOverviewViewing();
        for (const key of closed) {
            const pk = prefKeyOfOverview(key);
            if (pk) noteSectionMoved(pk);
        }
        this.renderLivePanel();
    },

    /**
     * One item of Awaiting action shown in the overview's own window, or in Awaiting action's window (spec 161):
     * the next snapshot carries it once (`waitingReveal`), that window opens the item and comes to the front. A
     * scope of Awaiting action that would hide it goes (the window's ✕ is the main window's too).
     */
    revealWaitingInWindows(id: string): void {
        const w = windowSession();
        if (w) {
            const scope = w.s.waitingScope;
            if (scope && !scopedWaiting(w.s.waiting, scope).some(x => x.id === id)) w.s.waitingScope = null;
            w.s.waitingReveal = { id };
        }
        this.renderLivePanel();
        overviewChanged();
        if (overviewInWindow()) focusOverviewWindow();
        else focusSectionWindow('waiting');
    },

    /**
     * A branch outside the directions shown in the window that has Directions (their own, spec 161, else the
     * overview's): the next snapshot carries it once (`branchReveal`), the window comes forward (spec 050).
     */
    revealBranchInWindows(id: string): void {
        const w = windowSession();
        if (w) w.s.branchReveal = { id };
        overviewChanged();
        if (sectionWindowsOpen().has('directions')) focusSectionWindow('directions');
        else focusOverviewWindow();
    },

    /**
     * The overview window's state now (`research-state`): the session it
     * draws, where it comes from, and what only this window knows. Without a
     * session of the open tree's research (not followed), its overview
     * without following is opened for the window, as ⤢ opens it here.
     */
    overviewWindowState(): OverviewResearchState {
        const treeId = DataManager.getCurrentTreeId();
        // A locked tree (§3.6): its name only; nothing of its research leaves this window.
        if (treeId && DataManager.isLocked()) {
            return {
                v: OVERVIEW_STATE_VERSION, at: Date.now(), treeId, treeName: TreeManager.getTreeMetadata(treeId as TreeId)?.name ?? '',
                researchId: null, researchName: '', source: null, bridgeUp: false, session: null, viewing: null,
                extras: emptyOverviewExtras(), locked: true,
            };
        }
        const researchId = treeId ? this.activeResearchId() : null;
        let w = windowSession();
        const l = liveSession();
        // Following another tree's research ends a viewing at once (syncOverviewViewing): none is opened then.
        if (!w && researchId && !(l && !l.ended)) {
            // Opened only for the windows (a section's, spec 161): the overview here stays closed.
            const shownHere = this.isResearchOverviewOpen();
            this.openOverviewViewing();
            if (!shownHere) setOverviewViewingForWindows(true);
            w = windowSession();
        }
        const v = overviewViewing();
        const secrets = bridgeSecrets(w?.s.bridge.base, l?.bridge.base, v?.session.bridge.base, researchId ? storedResearchBridge(researchId)?.base : null);
        const viewing: OverviewViewingData | null = w && w.source !== 'live' && v ? {
            treeId: v.treeId, researchId: v.researchId, kind: v.kind, follow: v.follow, refreshedAt: v.refreshedAt,
            working: v.working, agentStarted: v.agentStarted, logHead: v.logHead, waitingAt: v.waitingAt,
        } : null;
        const extras: OverviewExtras = emptyOverviewExtras();
        if (treeId && researchId) {
            const sw = this.researchLiveState(treeId);
            extras.liveSwitch = sw ? { on: sw.on, pending: sw.pending, canStart: sw.canStart, canStop: sw.canStop, ended: sw.ended, note: sw.note } : null;
            extras.agentless = this.activeResearchAgentless();
            extras.noAgent = this.activeResearchNoAgent();
            extras.hypotheses = {
                pending: Object.fromEntries(pendingHypothesesOf(researchId)),
                batch: acceptBatch(researchId),
            };
            // The tree's "Verifying" as the docked overview draws it (its Stop and bulk verification are run here).
            extras.verify = this.treeVerifyNow();
            // The houses of What the research knows (spec 145 T9 §7): read here through this window's bridge.
            const houses = this.knowsHousesNow();
            if (houses?.length) extras.houses = houses.map(h => ({ ...h, words: [...h.words] }));
            extras.offLineSettings = this.offLineSettingsOffered(treeId);
            extras.queueStart = this.queueStartNow();
            extras.runStarts = this.runStartsNow();
            extras.followStart = followStartOf(researchId);
            if (filesSending.size) extras.fileSending = [...filesSending];
            if (notesReading.size) extras.noteReading = [...notesReading];
            if (verifyStopping) extras.verifyStopping = true;
            // A task for the agent (spec 173 U4 §9): given and its changes shown here, for the window's queue and Now.
            const gate = this.agentTaskGate();
            const read = this.agentTaskReadOn();
            if (gate || read) {
                const known = this.agentTasksCached();
                extras.agentTask = { gate, undo: this.agentTaskUndoGate(), read, tasks: known.map(t => ({ ...t })) };
                // The list read here at most once a minute; a new one goes to the window with the next snapshot.
                if (read) void this.agentTasksKnown().then(list => { if (list && list !== known) overviewChanged(); });
            }
        }
        // Where each waiting item's button leads and what a conflict's row says (B091): the window has no tree and no bridge.
        const ways: Record<string, WaitingWay> = {};
        const rows: Record<string, ConflictRowState> = {};
        for (const w of windowSession()?.s.waiting ?? []) {
            const way = this.waitingAnswerWay(w);
            if (way) ways[w.id] = way;
            const row = way === 'choice' ? this.waitingConflictRow(w) : undefined;
            if (row) rows[w.id] = row;
        }
        extras.waitingWays = ways;
        if (Object.keys(rows).length) extras.conflictRows = rows;
        // What the evidence pill lights up in the tree here (the window's rows say it).
        extras.highlight = this.evidenceHighlightNow();
        // The run followed only with runs (spec 126 U10 §7): the state of before otherwise.
        const followedRun = this.followedRun();
        extras.follow = { on: this.isLiveFollowOn(), view: this.liveFollowView(), ...(followedRun ? { run: followedRun } : {}) };
        extras.lines = directionsWindowState(researchSession());
        if (diaryHeld && diaryHeld.researchId === researchId) extras.diary = diaryHeld;
        if (queueFilterHeld && queueFilterHeld.researchId === researchId) extras.queueFilter = queueFilterHeld.filter;
        if (waitingFilterHeld && waitingFilterHeld.researchId === researchId) extras.waitingFilter = waitingFilterHeld.filter;
        // The sections in windows of their own (spec 161 §3): the overview's window draws a row for each.
        const away = [...sectionWindowsOpen()];
        if (away.length) extras.sectionWindows = away;
        extras.taskOrder = taskOrderWindowState();
        extras.review = reviewRunWindowState();
        extras.waitingWrite = this.waitingRowsWindowState(w?.s ?? null);
        extras.waitingFocus = waitingFocusForWindows();
        const meta = treeId ? TreeManager.getTreeMetadata(treeId as TreeId) : null;
        const state: OverviewResearchState = {
            v: OVERVIEW_STATE_VERSION,
            at: Date.now(),
            treeId: treeId ?? null,
            treeName: meta?.name ?? '',
            researchId,
            researchName: w?.s.name ?? '',
            source: w?.source ?? null,
            bridgeUp: !!w && (w.source === 'live' ? w.s.lostSince === null : w.source === 'bridge'),
            session: w ? overviewSessionData(w.s, secrets) : null,
            viewing,
            extras,
        };
        // The research's status as read here (its features), with whether its bridge answers here now.
        const status = researchId ? this.researchStatusOf(researchId) : null;
        if (researchId && status) state.status = overviewStatusData(status, this.researchBridgeUp(researchId), secrets);
        // An item to show (revealWaitingInWindows) goes with this snapshot only.
        if (w?.s.waitingReveal) w.s.waitingReveal = null;
        if (w?.s.branchReveal) w.s.branchReveal = null;
        return cloneSafe(state, secrets) as OverviewResearchState;
    },

    /**
     * Run a research action the overview window asked for (checked by
     * readOverviewAction), as its control here runs it. Returns its outcome
     * where the window waits for one (an answer sent), else whether it ran.
     */
    runOverviewWindowAction(a: OverviewAction): unknown {
        const ws = windowSession();
        const s = ws?.s ?? null;
        const item = (id: string) => s?.waiting.find(w => w.id === id) ?? null;
        const line = (id: string) => researchSession()?.researches.find(d => d.id === id) ?? null;
        const treeId = DataManager.getCurrentTreeId();
        switch (a.action) {
            case 'section-focus':
                // A section's row in the overview's window (spec 161 §3): its own window to the front.
                focusSectionWindow(a.args.section);
                return true;
            case 'show-branch':
                // "Show the branch ›" in a window without Directions (spec 050): here, or in the window that has them.
                this.showOffLineBranch(a.args.branch);
                return true;
            case 'agent-task':
                // The queue's heading in the overview's window (spec 173 U4 §9): the dialog here, the queue its place.
                if (this.agentTaskGate() !== 'on') return false;
                this.openAgentTaskDialog({ items: [], from: 'queue' });
                return true;
            case 'agent-task-changes':
                this.openAgentTaskChanges(a.args.task);
                return true;
            case 'show-person':
                this.overviewShowPerson(a.args.personId as PersonId, 'docked');
                return true;
            case 'show-people':
                this.startPersonHighlight('changed', a.args.title, a.args.personIds as PersonId[], null);
                return true;
            case 'show-direction': {
                const d = line(a.args.directionId);
                if (!d) return false;
                this.showDirectionInTree(d, 'docked');
                return true;
            }
            case 'direction-found': {
                const d = line(a.args.directionId);
                return d ? this.showDirectionFoundInTree(d, 'docked') : false;
            }
            case 'person-research':
                this.showPersonResearchDialog(a.args.personId as PersonId, {
                    ...(a.args.conflict ? { conflict: a.args.conflict }
                        : a.args.hypo ? { hypo: { id: a.args.hypo, ...(a.args.variant ? { variant: a.args.variant } : {}) } } : {}),
                    ...(a.args.edge ? { edge: true } : {}), ...(a.args.questions ? { questions: true } : {}),
                });
                return true;
            case 'open-house':
                if (!this.treeHouseOf(a.args.houseId)) return false;
                this.openHouse(a.args.houseId, undefined, a.args.section ? { section: a.args.section } : {});
                return true;
            case 'handover':
                if (a.args.do === 'line') this.showHandover([], { line: a.args.line });
                else if (a.args.do === 'take-back') this.showHandoverTakeBack(a.args.task, null, undefined, a.args.all === true);
                else if (a.args.do === 'return') this.showHandoverReturn();
                else if (a.args.do === 'accept') this.showHandoverPick();
                else if (a.args.do === 'undo') this.handoverUndoHere(a.args.task);
                else if (a.args.do === 'left') this.handoverLeftOpen(a.args.task);
                else if (a.args.do === 'same' || a.args.do === 'other') void this.handoverSameDecide(a.args.task, a.args.do);
                else if (a.args.do === 'review') this.handoverReviewGo(a.args.task);
                else if (a.args.do === 'review-stop') void this.handoverReviewHalt(a.args.task);
                else if (a.args.do === 'snooze') void this.handoverSnooze(a.args.task);
                else this.showHandover(a.args.tasks ?? a.args.task, { again: a.args.do === 'again' });
                return true;
            case 'open-list':
                this.openQueueList(a.args.listId);
                return true;
            case 'tree-overview':
                if (!treeId) return false;
                void this.showTreeOverview(treeId, { section: 'quality', scroll: true });
                return true;
            case 'waiting-places':
                this.showWaitingPlaces(a.args.focus);
                return true;
            case 'waiting-group-note': {
                if (!s || !this.liveWaitingWrites(s).note) return false;
                // Read here, its window shown here; the failure's sentence goes back to the window's button, its
                // snapshot says the read runs meanwhile (it heard the ask, §11.2).
                const key = a.args.group;
                notesReading.add(key);
                overviewChanged();
                return this.readWaitingGroupNote(s, key, a.args.name).then(failed => ({ failed })).finally(() => {
                    notesReading.delete(key);
                    overviewChanged();
                });
            }
            case 'waiting-images': {
                const w = item(a.args.itemId);
                if (!s) return false;
                // A task set aside until its images are tried again is not in the list: read and opened by its id.
                if (!w && this.laterImagesOffered(s, a.args.itemId)) void this.openLaterImages(s, a.args.itemId);
                if (!w) return this.laterImagesOffered(s, a.args.itemId);
                this.openWaitingImages(s, w, a.args.files);
                return true;
            }
            case 'line-edit': {
                const d = line(a.args.directionId);
                if (!d) return false;
                this.openDirectionForm({ mode: 'edit', direction: d });
                return true;
            }
            case 'line-new':
                if (!researchSession()) return false;
                this.openDirectionForm({ mode: 'new' });
                return true;
            case 'hover-person':
                hoverCard(a.args.personId as PersonId | null);
                return true;
            case 'verify-bulk':
                // Today's "Verify facts in the tree…": its dialog here (this window comes forward).
                if (!this.verifyBulkAvailable()) return false;
                this.showVerifyBulkDialog();
                return true;
            case 'offline-settings':
                this.openOffLineSettings();
                return true;
            case 'runs-settings':
                this.openRunsSettings();
                return true;
            case 'books-settings':
                this.openBooksSettings();
                return true;
            case 'verify-stop':
                if (!this.treeVerifyNow()?.stop) return false;
                // Written here; its outcome goes back to the window's Stop, the snapshot says the write runs (§11.2).
                verifyStopping = true;
                overviewChanged();
                return this.writeVerifyStop().finally(() => {
                    verifyStopping = false;
                    overviewChanged();
                });
            case 'run-stop':
                // Written here (its bridge); the outcome goes back to the window's Stop.
                return this.writeRunStop(a.args.run, a.args.finish === true);
            case 'highlight-end':
                // Only the highlight the window saw: another one begun here since stays.
                if (this.evidenceHighlightKind() !== a.args.kind) return false;
                this.endEvidenceHighlight();
                return true;
            case 'follow-live':
                // Its outcome goes back once the start ended: the window shows the state till then (§11.2).
                return this.startFollowLive('window');
            case 'stop-follow':
                if (ws?.source !== 'live') return false;
                this.stopLiveFollow();
                return true;
            case 'follow-tree':
                this.setLiveFollow(a.args.on);
                return true;
            case 'follow-view':
                this.setLiveFollowView(a.args.view);
                return true;
            case 'follow-run':
                this.setFollowedRun(a.args.run);
                return true;
            case 'turn-on': {
                // "Turn on" only: the same switch would stop a research that runs.
                const sw = treeId ? this.researchLiveState(treeId) : null;
                if (!treeId || !sw || sw.on || sw.pending || !sw.canStart) return false;
                void this.startResearchLive(treeId, { limitMs: OVERVIEW_START_MS });
                return true;
            }
            case 'line-select':
                this.setWorkingLine(a.args.directionId);
                return true;
            case 'line-state': {
                const d = line(a.args.directionId);
                if (!d) return false;
                return this.changeDirectionState(d, a.args.do, a.args.reason ? { reason: a.args.reason } : {});
            }
            case 'line-move':
                this.moveDirection(a.args.directionId, a.args.move);
                return true;
            case 'line-retry':
                return retryDirectionProblem(a.args.directionId);
            // The suggested directions (spec 183 §8): written here, their state mirrored back as the lines'.
            case 'suggest-create':
            case 'suggest-close':
            case 'suggest-edit': {
                const rs = researchSession();
                const sg = rs?.suggest?.items.find(x => x.id === a.args.suggestion);
                if (!rs || !sg) return false;
                if (a.action === 'suggest-create') void this.createFromSuggestion(sg);
                else if (a.action === 'suggest-close') void this.closeSuggestion(sg);
                else this.editFromSuggestion(rs, sg, document.body);
                return true;
            }
            case 'suggest-reopen': {
                const c = closedSuggestionRead(a.args.suggestion);
                if (!c) return false;
                void this.reopenClosedSuggestion(c);
                return true;
            }
            case 'suggest-all':
                if (!researchSession()) return false;
                this.openSuggestBulk(null);
                return true;
            case 'suggest-toggle':
                this.toggleSuggestions(a.args.open);
                return true;
            case 'suggest-closed-toggle':
                this.toggleClosedSuggestions(a.args.open);
                return true;
            case 'waiting-answer': {
                const w = item(a.args.itemId);
                if (!s || !w) return 'gone';
                // Files chosen in the window's form go first (spec 185 §3).
                const opts = { ...(a.args.files ? { files: a.args.files } : {}), ...(a.args.then ? { then: a.args.then } : {}) };
                return Object.keys(opts).length > 0
                    ? this.sendWaitingAnswer(s, w, a.args.text, undefined, a.args.check, opts)
                    : this.sendWaitingAnswer(s, w, a.args.text, undefined, a.args.check);
            }
            case 'waiting-answer-edit': {
                // "Replace with this one" (spec 185 §5): the answer the task holds, as the window read it, changed here.
                const w = item(a.args.itemId);
                if (!s || !w) return 'gone';
                return this.replaceWaitingAnswer(s, w, a.args.text, a.args.expect);
            }
            case 'queue-answer-whole':
                // The whole text of a queued task's answer, for its change in the window (null: not read).
                return s ? this.readQueueAnswerWhole(s, a.args.task) : null;
            case 'queue-answer': {
                // A queued task's answer (spec 185 §5): changed or taken back here (its toast), the outcome back.
                if (!s) return 'none';
                return a.args.do === 'undo' ? this.undoQueueAnswer(s, a.args.task, a.args.expect)
                    : this.editQueueAnswer(s, a.args.task, a.args.text ?? '', a.args.expect);
            }
            case 'waiting-sent': {
                const w = item(a.args.itemId);
                if (!s || !w) return false;
                if (a.args.change && a.args.day) void this.changeWaitingSentDay(s, w, a.args.day);
                else void this.markWaitingSent(s, w, a.args.day);
                return true;
            }
            case 'waiting-unsent':
                if (!s) return false;
                void this.markWaitingUnsent(s, a.args.itemId);
                return true;
            case 'waiting-group-sent':
                if (!s) return false;
                void this.markWaitingGroupSent(s, a.args.group, a.args.day);
                return true;
            case 'waiting-scope':
                if (!s) return false;
                if (a.args.scope) this.openWaitingScope(a.args.scope);
                else this.clearWaitingScope(s);
                return true;
            case 'waiting-retry':
                return !!s && this.retryWaitingRow(s, a.args.itemId);
            case 'waiting-group-agent-retry':
                // A place's tasks back to the agent, written here (its toast here), the outcome to the window.
                return s ? this.retryWaitingGroup(s, a.args.group) : null;
            case 'waiting-agent-retry': {
                // Written through this window's bridge (its toast here), the outcome to the window.
                const w = item(a.args.itemId);
                if (!s || !w) return null;
                return this.retryWaitingItem(s, w);
            }
            case 'waiting-audit': {
                const args = a.args;
                if (args.do === 'preview' || args.do === 'fix') {
                    // Read or written through this window's bridge, the outcome to the window (it shows the preview and its refusals).
                    const w = item(args.itemId);
                    if (!s || !w?.audit) return { ok: false, code: 'audit-none', status: 0 };
                    return args.do === 'fix' ? this.writeWaitingAuditFix(s, w, args.expect) : this.readWaitingAuditPreview(s, w);
                }
                if (!s) return false;
                if (args.do === 'unkeep') {
                    void this.unkeepWaitingAudit(s, args.itemId);
                    return true;
                }
                if (args.do === 'unfix') {
                    void this.undoWaitingAuditFix(s, args.itemId);
                    return true;
                }
                const w = item(args.itemId);
                if (!w?.audit) return false;
                void this.keepWaitingAudit(s, w);
                return true;
            }
            case 'waiting-file': {
                const w = item(a.args.itemId);
                const task = w ? researchTaskRef(w.id) : null;
                if (!s || !w || !task || !this.liveWaitingWrites(s).file || !waitingFileWritable(w)) return false;
                // The write's outcome goes back; the window says it on its button, its snapshot says the write runs
                // (it heard the ask, §11.2).
                const id = w.id;
                filesSending.add(id);
                overviewChanged();
                return this.writeWaitingFile(s, task, a.args.file).finally(() => {
                    filesSending.delete(id);
                    overviewChanged();
                });
            }
            case 'waiting-aside': {
                // Written through this window's bridge, the outcome to the window (it says a refusal at its item).
                const w = item(a.args.itemId);
                if (!s || !w?.aside) return { ok: false, gone: true };
                return this.writeAsideAnswer(s, w, a.args.do, a.args.image);
            }
            case 'waiting-import': {
                // Read or written through this window's bridge, the outcome to the window (it says a refusal at its item).
                const w = item(a.args.itemId);
                if (!s || !w?.importAsk) return { ok: false, gone: true };
                return a.args.do === 'preview' ? this.readImportAskItem(s, w) : this.writeImportAskAnswer(s, w, a.args.do);
            }
            case 'waiting-deleted': {
                const w = item(a.args.itemId);
                if (!s || !w?.deletedAsk) return { ok: false, gone: true };
                return a.args.do === 'preview' ? this.readDeletedAskItem(s, w)
                    : this.writeDeletedAskAnswer(s, w, a.args.do === 'take' ? { do: 'take', items: a.args.items } : { do: 'keep' });
            }
            case 'waiting-missing': {
                const w = item(a.args.itemId);
                if (!s || !w?.missingAsk) return { ok: false, gone: true };
                return a.args.do === 'preview' ? this.readMissingAskItem(s, w) : this.writeMissingAskAnswer(s, w, a.args.do);
            }
            case 'hypothesis-ask': {
                const h = researchHypotheses(DataManager.getData()).get(a.args.hypothesisId);
                if (!h) return false;
                this.askWaitingHypothesis(h, a.args.do, a.args.variant);
                return true;
            }
            case 'hypotheses-accept':
                this.acceptHypothesisProposals(a.args.ids);
                return true;
            case 'answer-task': {
                const w = item(a.args.itemId);
                if (!w) return false;
                this.answerResearchTask(w);
                return true;
            }
            case 'waiting-decide': {
                const w = item(a.args.itemId);
                return w?.conflict ? this.decideWaitingConflictFor(w, a.args.take) : { ok: false, gone: true, said: strings.live.missingAsk.gone };
            }
            case 'waiting-proposal': {
                // The source shown here; another tree shown or the source gone: as "Answer" before.
                const w = item(a.args.itemId);
                if (!w) return false;
                const proposal = this.waitingProposalButton(s ?? null, w, '');
                if (proposal) proposal.click();
                else this.answerResearchTask(w);
                return true;
            }
            case 'research-link': {
                // Built here for the open tree from the action and its parameters (never an address the window sends).
                const url = this.activeResearchLink(a.args.link, (a.args.params ?? {}) as Omit<ResearchLinkParams, 'tree'>);
                if (!url) return false;
                // "Work on the queue…" and a direction's own run start here, their state in Now of both windows (3a).
                if (a.args.link === 'work') {
                    const line = (a.args.params as { research?: unknown } | undefined)?.research;
                    this.beginRunWork(url, typeof line === 'string' ? line : undefined);
                }
                else this.launchResearchLink(url, a.args.kind ?? 'terminal');
                return true;
            }
            case 'queue-order': {
                // `queue.next`: "Do next" and its Undo written here, the outcome (with the place before) to the window, which shows it.
                const args = a.args;
                if (args.do === 'restore') return this.writeTaskOrder(args.task, { do: 'restore', was: args.was });
                if (args.do === 'next' && queueNextOffered(s)) return this.writeTaskOrder(args.task, { do: 'next' });
                // Today's own place of a task: the bridge's write, the toast with Undo and a refusal at the task are this window's.
                return this.changeTaskOrder(args.task, args.do);
            }
            case 'review':
                // Tasks to reconsider (spec 194 U4): a decision, its Undo, the agent's run, its estimate or Stop through
                // this window's bridge; the outcome to the window, which says it (its toasts, its rows).
                return this.reviewWindowWrite(s, a.args);
            case 'browser-fix': {
                if (!s || s.ended || !s.bridge?.base) return Promise.resolve(readBrowserFixAnswer(null));
                return this.browserFixPost(s, a.args);
            }
            case 'review-decided': {
                // A page of what the agent decided (B097), read from this window's bridge as the docked overview reads it.
                if (!s || !decidedPaged(s)) return Promise.resolve(readDecidedPage(null));
                return this.reviewDecidedPage(s, { dids: a.args.dids, q: a.args.q }, a.args.from, a.args.count);
            }
            case 'work-state':
                // "Work on the queue…" opened in the window: the bridge asked here, only its `work` goes back.
                if (!s) return null;
                return this.freshWorkState(s.researchId, s.bridge.base)
                    .then(now => (now ? { work: cloneSafe(now.work, bridgeSecrets(s.bridge.base)) } : null));
            case 'queue-bulk': {
                // A write of the Queue's selection (or its Undo) through this window's bridge; its outcome to the window.
                return this.queueBulkWrite(a.args);
            }
            case 'queue-list': {
                // A page of the queue or of its search, read from this window's bridge as the docked overview reads it.
                if (sessionAway(s)) return Promise.resolve(READ_AWAY);
                if (!s || !queuePaged(s)) return Promise.resolve<QueuePageResult>({ ok: false, code: 'failed' });
                return fetchQueuePage(s.bridge.base, a.args.filter, a.args.from, a.args.count, undefined, s.features);
            }
            case 'diary-read': {
                // A read of the diary from this window's bridge, as the docked overview reads it.
                if (sessionAway(s)) return Promise.resolve(READ_AWAY);
                if (!s || !diaryOffered(s, this.activeResearchAgentless())) return Promise.resolve<DiaryResult>({ ok: false, code: 'failed' });
                return fetchDiary(s.bridge.base, a.args);
            }
            case 'log-read': {
                // A page of a period's changes from this window's bridge (log.since), as the docked overview reads it.
                if (sessionAway(s)) return Promise.resolve(READ_AWAY);
                if (!s || !s.features?.includes(LOG_SINCE_FEATURE)) return Promise.resolve<LogPage>({ ok: false, code: 'failed' });
                return fetchLogPage(s.bridge.log, a.args.since, a.args.until);
            }
            case 'diary-search': {
                // The Diary's search in the whole research from this window's bridge, as the docked overview asks it.
                const feature = a.args.way === 'diary' ? DIARY_SEARCH_FEATURE : PEOPLE_SEARCH_FEATURE;
                if (sessionAway(s)) return Promise.resolve(READ_AWAY);
                if (!s || !s.features?.includes(feature)) return Promise.resolve<WholeResult>({ ok: false, code: 'failed' });
                return fetchWholeSearch(s.bridge.base, a.args.way, a.args.q, a.args.lang);
            }
        }
    },
});
