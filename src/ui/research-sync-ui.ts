/**
 * Where a research tree stands with its research, and sending changes to it
 * (Strom Research 1.12+, which says so in its status: `accepts`).
 *
 * The app remembers the research's bridge (its address comes with every
 * ?live= / ?send=), asks it now and then how things are (`/status?poll=1`, which
 * does not keep the bridge awake) and shows ONE state: a block at the top of
 * ⋯ → Research, a dot on ⋯ when the user has something to do, and one place
 * in the toolbar — a quiet mark while changes go by themselves, the Send
 * button when the user sends by hand, an amber pill only when something needs
 * the user.
 *
 * Changes go by themselves by default (ResearchLink.sendMode 'auto'): after
 * two quiet minutes, when the user switches trees and when the page is left —
 * only to a running bridge, never by opening anything. The research writes a
 * send at once (an archive mirrors it; with an agent an edit of a documented
 * fact becomes a conflict) or keeps it for the user (`sync.auto: "off"`).
 * After a write the research's new version loads quietly when nothing here
 * changed since and nothing would be lost. An older research (no `accepts`)
 * keeps every old path unchanged.
 */

import { askErrorCode, inShowcase, researchMarkNone, showcaseResearchKnown, showcaseWhy } from '../research-link.js';
import { forgetFindAnswered } from '../research-find.js';
import { showcaseOffAttrs } from './sample-why.js';
import { canvasBusy } from './canvas-busy.js';
import { researchActionLabel, researchMarkFlags, researchLinkFlags } from './research-open-mark.js';
import { askErrorPassed } from './help-ask-ui.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { researchCitationsOut, setCitationFeaturesLookup } from '../citation-gates.js';
import { deletedSourcesToSend, forgetDeletedSources, forgetDeletedSourcesBack, setSourceRetractLookup } from '../source-retract.js';
import { TreeRenderer } from '../renderer.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { TreeId, PersonId, ResearchLink, ResearchSend, ResearchSendMode, StromData, TreeMetadata, ResearchConflict, ResearchHypothesis, Person } from '../types.js';
import { HypothesisPick, hypothesisPickable } from '../research-hypothesis-pick.js';
import { formatLiveClock } from '../live-time.js';
import { PhoneSummary } from '../phone.js';
import { localNetworkDenied } from '../local-network.js';
import { BRIDGE_ANSWER_MS, BridgeStatusBusy, askOnce, bridgeAlive, statusBusyOf, tallyBridgeAsk, waitAtMost } from '../bridge-ask.js';
import { completeStatus, statusAskUrl } from '../status-parts.js';
import { currentAppBrowser } from '../research-transfer.js';
import { isTreeStale } from '../tab-sync.js';
import { formatFlexDate } from '../dates.js';
import { parseGedcom, parseGedcomSteps, convertToStrom, convertToStromSteps } from '../ged-parser.js';
import { runInParts } from './in-parts.js';
import {
    LiveStatus, type ResearchHypothesesDecide, contentFingerprint, personsWithMainFirst, fingerprintLike, sanitizeLiveStatus, sanitizeSyncReply, isSafariBrowser,
    parseLiveBridge, researchSchemeUrl, readResearchHeader, stabilizeIds, researchPersonRef, ResearchAccepts,
    researchIdsByContent, holdsResearchIds, ResearchSendRecord, AdoptIds, ExportXrefs, applySyncIds, sourceIdOfXref, researchGedcomTitles, researchSendsReadings, researchSendsSourceFields, SyncReading,
    researchHasTitles, hasTitles, withoutTitles, TITLES_FEATURE, withMarriageOrderOf, hasManualMarriageOrder, MARRIAGE_ORDER_FEATURE, researchConflictRef, isResearchHead, SYNC_REMOVED_FEATURE, SYNC_DELETED_FEATURE, SYNC_BASE_FEATURE, MEDIA_APP_FEATURE, APP_RECORDS_FEATURE, SyncPersonConflict, type SyncAsk,
    SYNC_NW_CODES_FEATURE, researchLinkMark, researchUrlMark, type ResearchActionMark,
    researchMediaOut, researchSendDeclaresMedia, researchSyncUrl, researchMediaFirstSendDue, researchKeepsAppMedia,
    noteResearchDeviceActions, researchDeviceAllows,
} from '../research-link.js';
import { deviceAwayNow, deviceComputerName, inDeviceMode } from './device-mode-ui.js';
import { noteDeviceTrees } from '../device/device-trees.js';
import { isAnswerLost } from '../device/gateway-client.js';
import { SettingsManager } from '../settings.js';
import { loadResearchCopy } from '../research-copy.js';
import { foreignSendCheck } from '../research-foreign-send.js';
import { SYNC_MEDIA_REF_FEATURE, isMediaRefUnknown, mediaRefGate, mediaRefUnknownShas, noteMediaRefRefused, prepareMediaRef, utf8Length } from '../research-media-ref.js';
import { ResearchWriteHeld, joinSaid, writeHeldOfRefusal, writeHeldOfStatus, writeHeldSettled } from '../research-write-held.js';
import { forgetOriginalsHeld } from './originals-ui.js';
import {
    noteResearchLinks, noteResearchWaiting, noteResearchBridgeStatus, researchTreeOfStatus, storedResearchBridge, storedResearchDemo, researchLinksEnabled,
    researchAutoState, patchResearchAutoState, researchWriteKey, researchWriteIsNews, researchAutoIntroSeen, noteResearchAutoIntroSeen, forgetResearchWaitingItems, anyResearchBridgeKnown,
    researchSendPreviewSkipped, announcedResearchScheme, RESEARCH_BRIDGE_MOVED_EVENT,
    ResearchAutoState, ResearchHeldConflicts, StoredResearchTree, rememberConflictSent, forgetConflictSent, researchConflictSides, deletedSaidOf, deletedSaidKept, openDeletedAsks,
} from '../research-device.js';
import { deviceClient } from '../device-client.js';
import { conflictDeviceWords, conflictDevicePair, conflictDevicePairLine, otherDeviceWords, sharedConflictWords, type ConflictDeviceWords } from '../conflict-devices.js';
import {
    conflictsGoneThere,
    ResearchSyncState, ResearchSyncKind, researchSyncState, researchSyncWantsAttention, researchSyncUnsent,
    pendingSendFate, sourceReadings, THEN_LOAD_MAX_AGE_MS, conflictTakeovers, heldConflicts,
    researchKeepsTakenBack, latestUndone, nextUndone, openUndone, undoneLeftBehind, syncRefusalReason, unloadedWrittenSends, writtenConflictCount,
    ownWriteHeadTarget, replyNotWritten, sendRecordNotWritten, writtenOf, withAsksApart, withMissingAsk, personAskChanges, sameNotWritten, type KnownConflicts,
    researchBaseStands, researchSendAfter,
} from '../research-sync.js';
import { MATERIAL_ASSIGN_FEATURE } from '../materials.js';
import { rememberedMaterialFeatures } from './materials-ui.js';
import { setResearchConflictsProvider } from '../card-signals.js';
import { ConflictDecideMode, DecideMode, decideMode, DecideKind, DecideBody, DecideResult, postDecide, decideTarget, canDecideInApp, canDecideClaimsInApp, DECIDE_CLAIMS_FEATURE, DECIDE_HERE_FEATURE, DecideBulkItem, DecideBulkResult, postDecideBulk as postDecideBulkTo, postHypothesisMove, type HypothesisMoveBody, type HypothesisMoveResult } from '../research-decide.js';
import { researchDeviceState } from '../research-link.js';
import { finishHerePairing, herePairingFor, loadHerePairings, onHerePairingChange, startHerePairing, type HerePaired, type HerePairRefused, type HereStart } from '../research-here.js';
import { postBridgeRevert, researchShowsOrigin, RevertRequest, RevertResult } from '../research-revert.js';
import { researchConflictTitle } from './person-research-ui.js';
import { uiModule } from './module.js';
import { computeUnder } from './canvas-busy.js';
import { showProgressToast, type ProgressToastHandle, type ToastAction, type ToastHandle, type ToastWorkEnd } from './toast.js';
import { runBusy, isBusy, activatedElement, busyToast, BUSY_MIN_MS, BUSY_SHOW_MS, BUSY_TIMEOUTS, type BusyCtl, type BusyEnd } from './busy.js';
import { holdLeave, noteLeftAdopt, takeLeftPending } from './busy-leave.js';
import { startTreeLoad, currentTreeLoad } from './tree-load-progress.js';
import { researchWrittenList, isRemovedNw } from './research-changes-ui.js';
import { liveSession, fetchWithTimeout, readStatusPart, readResearchTreeFile, postSync, readTree, researchGedcom, researchGedcomWithImages, researchReachable, researchDevice } from './research-ui.js';
import { overviewChanged } from '../windows/overview-window.js';
import type { RunChoices } from '../run-choices.js';
import type { SecondReader } from '../second-reader.js';
import { shownNameOrEmpty } from '../person-name.js';
import { browserMediaFingerprint, browserMediaSafe, treeHasAppMedia, archiveHoldsAppMedia } from '../browser-media.js';
import { poolRefSnapshot } from '../image-expand.js';
import { waitingToSend, withoutOutdatedToSend, withWaitingToSend, type WaitingToSend } from '../image-loads.js';
import { tellSharedNumber } from '../shared-number.js';
import { filesCarried, filesLeftAfterSend, filesNotTaken, noFileTakenOff, filesTakenOff, filesToldAfterSend, toldDifferences, toldKind, type ToldDifference, type ToldKind, type ToldKinds } from '../files-told.js';
import { gedcomText } from '../ged-export-images.js';
import { settleMergeHold, syncMergeHold } from '../merge/research-hold.js';
import { TreeNotWholeError, rethrowNotWhole } from '../whole-tree.js';

/** A person's conflicts less those still open that were decided since (`settled`, by id); the same list when none goes. */
function withoutSettled(list: ResearchConflict[], settled: Set<string> | null): ResearchConflict[] {
    return settled && list.some(c => c.status === 'open' && settled.has(c.id)) ? list.filter(c => !(c.status === 'open' && settled.has(c.id))) : list;
}

/** The "told once" mark of sending held for want of the research's numbers (see tellResearchNoIds). */
const NO_IDS = 'no-ids';

/** A button of the research state block: the action researchSyncAction runs, its label, a link look. */
/** How waiting for the open tree's changes before it is left ended (researchSendOpenTreeNow). */
export type SendBeforeLeave = 'none' | 'sent' | 'timeout' | 'cancelled';

export interface ResearchSyncBlockAction { action: string; label: string; asLink?: boolean }

/** The state block's actions that open the research, by the link each launches in `researchSyncAction` (their mark). */
const SYNC_ACTION_MARKS: Readonly<Record<string, ResearchActionMark>> = {
    sealTakeOver: researchLinkMark('seal'),
    // researchStartUrl: the research's `open` (or `live`, see syncActionMark).
    startResearch: researchLinkMark('open'),
    // sendTreeToResearch: the `send` link.
    startAndSend: researchLinkMark('send'),
    openResearch: researchLinkMark('open'),
    // researchDecideUrl: one conflict to decide.
    decideInResearch: researchLinkMark('conflict', { conflictDo: 'decide' }),
};

/** The mark of a state block action (none for what stays in the app); "Start research" by the link it would launch. */
export function syncActionMark(action: string, startUrl?: string | null): ResearchActionMark {
    if (action === 'startResearch' && startUrl) return researchUrlMark(startUrl) ?? SYNC_ACTION_MARKS.startResearch;
    return SYNC_ACTION_MARKS[action] ?? 'none';
}

/** The state block's actions that open the research (they carry its mark). */
export const RESEARCH_OPENING_SYNC_ACTIONS: readonly string[] = Object.keys(SYNC_ACTION_MARKS).filter(a => SYNC_ACTION_MARKS[a] !== 'none');
/** The research state block's content (the menu draws it in full, the More sheet as one line). */
export interface ResearchSyncBlock {
    kind: string;
    tone: 'warn' | 'neutral' | 'quiet';
    title: string;
    sub?: string;
    /** What the short second line leaves out, as a sentence (the status's tooltip and description). */
    note?: string;
    actions: ResearchSyncBlockAction[];
    /** A line above the buttons: whom and what "Show" leads to ("Anna Fíšková · Birth"). */
    lead?: string;
    spinner: boolean;
    /** A send of this tree is on its way (the send buttons wait). */
    sendingNow: boolean;
}

/** What reading the research's numbers came to (researchReadIds). */
type NoIdsResult ={ ok: true } | { ok: false; why: 'unavailable' | 'unreachable' | 'other-tree' | 'unmatched'; research?: StromData; header?: ReturnType<typeof readResearchHeader> };
/** How often the bridge is asked, the window visible: normally / while a send waits. */
const POLL_MS = 20_000;
const POLL_PENDING_MS = 15_000;
/** A phone whose person does not look at the research (liveRests): its light status only this often. */
const POLL_RESTS_MS = 60_000;
/** The last status took a part as it was kept here: read in full once the research is looked at. */
let pollRested = false;
/** The bridge not answering while changes wait for it: asked more often, so it is found soon after it starts. */
const POLL_DOWN_MS = 15_000;
/** A status this fresh counts as "the bridge runs" without asking again. */
const FRESH_MS = 30_000;
/**
 * Timeouts: the background ask (as long as the bridge's own answer may take, a little more: a
 * big research needs seconds), the ask before a send (it goes on with the last status known
 * meanwhile), the send itself (the research writes it, up to 20 s and then 202).
 */
const POLL_TIMEOUT_MS = BRIDGE_ANSWER_MS + 1000;
const PING_TIMEOUT_MS = 1500;
const SEND_TIMEOUT_MS = 120_000;
/** An answer younger than this is not asked again when the menu opens or the window comes back. */
const RECHECK_MS = 5000;
/** Quiet after the last edit before the state is worked out again. */
const RECOMPUTE_DEBOUNCE_MS = 1500;
/** Quiet after the last edit before the changes go by themselves. */
const AUTO_QUIET_MS = 120_000;
/** The ✓ on the mark after a write. */
const WRITTEN_MARK_MS = 2000;
/** The note under the mark about a new conflict. */
const CONFLICT_NOTE_MS = 8000;
/** A keepalive request body is capped at 64 kB: a bigger tree goes as a normal request. */
const KEEPALIVE_MAX_CHARS = 60_000;
/** A send made as the page was left is found in the research's record from this long before it (clocks apart). */
const LEFT_SEND_SKEW_MS = 60_000;
/** A device's send without an answer: the research is asked after these waits what became of it (157 N4). */
const LEFT_SEND_ASKS_MS = [0, 2000, 3000, 5000];
/** No longer than this altogether (the send's own state on the page lasts SEND_TIMEOUT_MS). */
const LEFT_SEND_ASKING_MS = 25_000;
/** So many answers without the send in them: it never came there (the research notes a send before it writes it). */
const LEFT_SEND_MISSING = 2;
/** The toolbar keeps a place for the research from this width (index.html has the same breakpoint). */
const TOOLBAR_MIN_WIDTH = 1180;

/** A Retry-After header (seconds) as ms, between 1 s and 30 s; 5 s when it says nothing usable. */
function retryAfterMs(value: string | null): number {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.min(30_000, Math.max(1000, n * 1000)) : 5000;
}

/**
 * The research that took a copy in (`was`) is the one that answers now (`now`):
 * either not known counts as the same (a copy kept before the version was kept).
 */
export function researchSameVersion(was: string | undefined, now: string): boolean {
    return !was || !now || was === now;
}

/** A catch-up of titles the research never got is running (researchTitlesCatchUp). */
let titlesCatchingUp = false;
/** researchMarriageOrderCatchUp is at work (never twice at once). */
let orderCatchingUp = false;

/** Researches that said nothing of what they take, asked once in this page whether they do now. */
const olderAsked = new Set<string>();
/** The state block's actions that send the tree (greyed in the showcase). */
const BLOCK_SEND_ACTIONS = new Set(['send', 'sendThenLoad', 'retry', 'sendAgain', 'startAndSend']);

/** A state block's action that sends the tree (greyed in the showcase, wherever the block's action is drawn). */
export function isBlockSendAction(action: string): boolean {
    return BLOCK_SEND_ACTIONS.has(action);
}
/** Researches whose write answers said their `parent` (researchHeadBeforeWrite asks no /status for them). */
const parentSaid = new Set<string>();
/** Researches whose write answers said their new head (they commit the app's writes). */
const headSaid = new Set<string>();
/** Reading sources the research did not take as entries of its reading, already said (`read/entry/code`). */
const readingsSaid = new Set<string>();

/** What the app knows about one research's bridge in this page. */
interface BridgeRuntime {
    up: boolean;
    checkedAt: number;
    status: LiveStatus | null;
    /** The last ask failed the way Safari fails (a TypeError on a local address). */
    blocked: boolean;
    /** It answered 503 (busy): asked again from this time (ms), sooner than a bridge that is down. */
    busyUntil?: number;
    /**
     * It said 503 `research.busy` before any state of it was known in this page: it runs but
     * is still working its state out ("busy", never "not running" nor the way to start it).
     */
    busy?: boolean;
    /** Busy as above because its status did not come in time (connected, no answer yet): "answering slowly" (1216). */
    slow?: boolean;
    /** Since when it does not answer (ms; 0 = it answers). */
    downSince: number;
    /**
     * How the last ask failed: `hung` — connected, no answer in time several
     * asks in a row (HUNG_AFTER_TIMEOUTS: the bridge runs but is stuck; one slow
     * answer leaves the last state standing); `refused` — it answered but not to this address (the
     * token or the tree no longer its: open the research from the app again);
     * `denied` — the browser blocks the address (its local network permission,
     * "Apps on device" in Edge): the research may well be running;
     * '' — nothing there (not running, or another port).
     */
    why?: '' | 'hung' | 'refused' | 'denied';
}

const runtime = new Map<string, BridgeRuntime>();
/** Asks in a row a research's bridge did not answer in time (tallyBridgeAsk). */
const strikes = new Map<string, number>();

/** Where to allow the research in this browser's site settings (Brave: its localhost access). */
const blockedSub = (): string => strings.sync.blockedSub(currentAppBrowser() === 'brave' ? strings.sync.settingBrave : strings.sync.settingApps);
/** Trees whose windows' lock this window holds now (see researchWindowLock). */
const heldLocks = new Set<TreeId>();
/** A send pending this long with no tries said is stuck: it goes again. */
const STUCK_PENDING_MS = 5 * 60 * 1000;
/**
 * When a research's bridge answered again after it was asked in this page and did not (ms): a send left
 * unfinished is counted stuck only from then — the research first writes what it took before it stopped (1216).
 */
const bridgeBackAt = new Map<string, number>();
/** Sends the research no longer knows that went once more from this page (by their mark): never a second time. */
const unknownSentAgain = new Set<string>();
/** Edits unsent this long are "only in the browser" again (the storage pill shows). */
const RESEARCH_HOLD_MS = 10 * 60 * 1000;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
/** When the scheduled ask runs (ms). */
let pollDueAt = 0;
let recomputeTimer: ReturnType<typeof setTimeout> | null = null;
let polling = false;
let started = false;
/** The tree a send is on its way for (one at a time). */
let sendingTree: TreeId | null = null;
/**
 * A send asked by hand, from the click to its end (waiting buttons §1.5): its working state (steps in the
 * progress toast, the bar's button kept as it is), how it ended. A second start meanwhile does nothing.
 */
/** A load of the research's version asked, before its toast (the bridge is asked first): a second click does nothing. */
let loadAsking = false;
/**
 * A load of the research's version from its click to the load's own toast (A3): the bridge asked and a send of what
 * the research lacks said on the element clicked, or a progress toast when that element went with its menu or panel.
 * `sending`: the send goes; its own load after it (asked again from inside the send) runs under this state.
 */
interface LoadAsk { sending: boolean; saySend(): void; handOver(): void }
let loadAsk: LoadAsk | null = null;
/** "Load the research's version" after a send taken back, asked and not yet loading: a second click does nothing. */
let acceptAsking = false;

/** The progress toast of a load asked without its element: seen after 120 ms, the send said in it, gone when the load's toast comes. */
function loadAskToast(title: string): LoadAsk {
    let words = title;
    let toast: ProgressToastHandle | null = null;
    let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => { timer = null; toast = showProgressToast({ title: words }); }, BUSY_SHOW_MS);
    return {
        sending: false,
        saySend() { words = strings.busy.sendTitle; toast?.update({ title: words }); },
        handOver() {
            if (timer) clearTimeout(timer);
            timer = null;
            toast?.close();
            toast = null;
        },
    };
}
let pillRedrawTimer: ReturnType<typeof setTimeout> | null = null;
let handSend: { ctl: BusyCtl; treeId: TreeId; failed: Extract<BusyEnd, { ok: false }> | null; settle: () => void } | null = null;

/** The research answered a send asked by hand and a question follows (a refusal…): its working state ends here. */
function settleHandSend(treeId: TreeId): void {
    if (handSend?.treeId === treeId) handSend.settle();
}

/** The element a send asked by hand shows its state on: the bar's Send when seen, else the click's, else a toast. */
function sendBusyTarget(el?: HTMLElement | null): HTMLElement {
    const bar = document.getElementById('research-sync-send');
    if (bar && bar.isConnected && bar.getClientRects().length > 0) return bar;
    return el ?? document.createElement('span');
}
/** The quiet-time timer of the open tree. */
let autoTimer: ReturnType<typeof setTimeout> | null = null;
let autoTimerTree: TreeId | null = null;
/** When the running quiet time ends (ms), for "sent at 16:57". */
let autoDueAt = 0;
/** Trees whose quiet time ran out while the bridge was not there: sent when it comes back. */
const autoDue = new Set<TreeId>();
/** When the open tree's missing files were last looked for in its research by themselves, and how often at most. */
const filesCheckedAt = new Map<TreeId, number>();
const FILES_CHECK_MS = 5 * 60_000;
/** How long a send waits for them. */
const FILES_CHECK_WAIT_MS = 15_000;

/** The missing files may be looked for at once again (tests). */
export function forgetFilesChecked(): void {
    filesCheckedAt.clear();
}
/** Trees whose first write with their files (spec 108 K2.7) went by itself on this page: not again after every answer. */
const mediaFirstTried = new Set<TreeId>();

/** A version with the tree's files left some of its own out of the archive: one write with them may go by itself again. */
export function researchMediaFirstAgain(treeId: TreeId): void {
    mediaFirstTried.delete(treeId);
}
/** The send whose "Written N, not written M" was told (its plain "Written" toast is then not shown too). */
let toldNotWritten = '';
/** The toast that says what a send did not write, by its tree: it goes once a later write leaves nothing unwritten (1222). */
let notWrittenToast: { treeId: TreeId; toast: ToastHandle } | null = null;
function closeNotWrittenToast(treeId: TreeId): void {
    if (notWrittenToast?.treeId !== treeId) return;
    notWrittenToast.toast.close();
    notWrittenToast = null;
}
/** Sends by hand the research wrote before sending by itself is offered. */
const OFFER_AFTER_WRITES = 5;
/** "Restore the state before loading" is offered this long after a load (and only while the tree is unchanged). */
const LOAD_BACKUP_MS = 7 * 24 * 60 * 60 * 1000;
/** The ✓ shown on the mark for a moment after a write. */
let justWritten: { treeId: TreeId; until: number } | null = null;
/** The open tree as last seen (a switch sends the one left). */
let lastActiveTree: TreeId | null = null;
/** The research's numbers are going onto the tree: that is not the user's edit. */
let quietLoading = false;
/**
 * The research's heads ("<research id>|<head>") a decision made here wrote and whose version this page loads next
 * (spec 174 U4 K1.5): while it reads and loads (or asks to load), that head is no "newer version"
 * (researchDecideLoadEnd forgets it).
 */
const decideLoading = new Set<string>();
/**
 * A pairing here asked of the active research's bridge (spec 174 U4): its id and secret until the code shown in the
 * research's window is typed (researchHerePairFinish); never stored, never shown.
 */
let herePending: { researchId: string; base: string; start: HereStart; own?: boolean } | null = null;
/**
 * The fingerprints of the active tree, worked out lazily (cleared by every
 * edit), for the data they were worked out from: data read in since (the
 * tree loaded at startup, a switch, a restore) are worked out again — asked
 * before the startup tree was in, the empty stand-in's stayed until an edit.
 */
let fpCache: { treeId: TreeId; current: string; matchesBase: boolean; base: string; data: StromData } | null = null;
/** The open tree's fingerprint of the pictures and files only the browser keeps (browser-media.ts), with fpCache. */
let mediaFpCache: { treeId: TreeId; fp: string; data: StromData } | null = null;
/** The note under the mark (a new conflict, the first start of sending by itself). */
let note: { kind: 'conflict' | 'intro'; html: string; timer: ReturnType<typeof setTimeout> | null } | null = null;

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const call = (method: string, arg = ''): string => `window.Strom.UI.${method}(${arg})`;

/** The number of changes waiting, small beside the quiet mark ('' for none; the mark's label says it in words). */
function markCount(n: number): string {
    return n > 0 ? `<span class="research-sync-mark-count" aria-hidden="true">${n > 99 ? '99+' : n}</span>` : '';
}

/** "Research version loaded" stands as a block this long after a load (then only the menu row, O2). */
const LOADED_BLOCK_MS = 60 * 60 * 1000;

function safariBrowser(): boolean {
    // A device of the gateway (spec 094 P3) asks its own origin: Safari's block of 127.0.0.1 does not apply.
    if (researchDevice()) return false;
    return typeof navigator !== 'undefined' && isSafariBrowser(navigator.userAgent || '')
        && /apple/i.test(navigator.vendor || '');
}

function visible(): boolean {
    return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

/** This browser can ask the research bridges at all (not Safari, which cannot reach them; spec 011 asks the other trees'). */
export function researchBridgesAskable(): boolean {
    return !safariBrowser();
}

/** The page is seen (a hidden page asks no bridge). */
export function researchPageVisible(): boolean {
    return visible();
}

/** The toolbar has the research's place (the mark, the button, the pill) at this width. */
function toolbarWide(): boolean {
    return typeof window === 'undefined' || window.innerWidth >= TOOLBAR_MIN_WIDTH;
}

/** "14:32" today, a date otherwise. */
function when(iso: string | undefined): string {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(t) ? formatLiveClock(t, Date.now(), getCurrentLanguage()) : '';
}

function whenMs(ms: number): string {
    return ms > 0 ? formatLiveClock(ms, Date.now(), getCurrentLanguage()) : '';
}

/** A dialog or an editor is open: the tree is not replaced under it. */
function anyDialogOpen(): boolean {
    return typeof document !== 'undefined' && !!document.querySelector('.modal-overlay.active');
}

/** The app's persons the research's refs name ("P0012"), in order, found ones only. */
export function personsByResearchRefs(data: StromData, refs: readonly string[]): PersonId[] {
    const out: PersonId[] = [];
    for (const ref of refs) {
        const hit = Object.entries(data.persons ?? {}).find(([, p]) => researchPersonRef(p?.refn) === ref);
        if (hit && !out.includes(hit[0] as PersonId)) out.push(hit[0] as PersonId);
    }
    return out;
}

/** What of the tie fpCache stands for. */
function fpKeyOf(link: ResearchLink): string {
    return `${link.fingerprint}|${link.syncedAt}|${link.sent?.at ?? ''}|${link.sent?.state ?? ''}`;
}

/** The fingerprints of a tree's data against its research link. */
function fingerprintsOf(data: StromData, link: ResearchLink): { current: string; matchesBase: boolean } {
    const current = contentFingerprint(data);
    return {
        current,
        matchesBase: researchBaseStands(link) && !!link.fingerprint && fingerprintLike(data, link.fingerprint, current) === link.fingerprint,
    };
}

/** Told of every status a research's bridge gives in this page (e.g. the research's "What's new"). */
type BridgeStatusListener = (researchId: string, status: LiveStatus) => void;
const bridgeStatusListeners: BridgeStatusListener[] = [];

export function onBridgeStatus(listener: BridgeStatusListener): void {
    if (!bridgeStatusListeners.includes(listener)) bridgeStatusListeners.push(listener);
}

/**
 * The last status each research's bridge gave in this page, kept while the
 * bridge is down (the runtime forgets it then): what a row at rest shows.
 */
const lastSaidStatus = new Map<string, LiveStatus>();

/** What a research's bridge last said in this page (also while it is down now), or null. */
export function lastBridgeStatus(researchId: string): LiveStatus | null {
    return lastSaidStatus.get(researchId.toLowerCase()) ?? null;
}

/** The last `treesRoot` any bridge said in this page (a computer's setting: every research here says the same). */
let lastTreesRoot: string | null = null;

/**
 * Where the research on this computer makes a new research (`/status.treesRoot`, Strom Research 1.37), as a
 * known status said it: `researchId`'s own when it said one, else the last any bridge said in this page; null:
 * none said (an older research, none known) — the copy's dialog then shows the name alone (spec 139 §11.4).
 */
export function knownResearchTreesRoot(researchId?: string | null): string | null {
    const own = researchId ? (researchStatusNow(researchId) ?? lastBridgeStatus(researchId))?.treesRoot : undefined;
    return own ?? lastTreesRoot;
}

function tellBridgeStatus(researchId: string, status: LiveStatus): void {
    lastSaidStatus.set(researchId.toLowerCase(), status);
    if (status.treesRoot) lastTreesRoot = status.treesRoot;
    for (const listener of bridgeStatusListeners) {
        try { listener(researchId, status); } catch (err) { console.warn('Bridge status listener failed', err); }
    }
}

/** The research's last status in this page, as its bridge answers now (null: not asked yet, or it does not answer). */
export function researchStatusNow(researchId: string): LiveStatus | null {
    return runtime.get(researchId)?.status ?? null;
}

/** How fresh a failed ask must be to call the bridge down (waiting buttons §3.1). */
const BRIDGE_DOWN_FRESH_MS = 30_000;

/** A bridge long at work on its status counts as busy at least this long after an ask. */
const COUNTING_RETRY_MS = 30_000;

/** How a research not reached is named on its marks: busy working its state out, else not running. */
function bridgeDownWord(researchId: string): string {
    const rt = runtime.get(researchId);
    return rt?.slow ? strings.sync.stateSlow : rt?.busy ? strings.sync.stateBusy : strings.sync.stateBridgeDown;
}

/**
 * The research's bridge is down for sure: its last ask, less than 30 s ago, got no answer (not a slow or stuck
 * bridge, not one answering busy, not a browser refusing the address).
 */
export function researchBridgeDownNow(researchId: string, now = Date.now()): boolean {
    const rt = runtime.get(researchId);
    if (!rt || rt.up || now - rt.checkedAt >= BRIDGE_DOWN_FRESH_MS) return false;
    return rt.why !== 'hung' && rt.why !== 'denied' && !rt.slow && !(rt.busyUntil && rt.busyUntil > now);
}

// The citation gates (main citation, removal, order) read the features from here.
setCitationFeaturesLookup(id => (researchStatusNow(id) ?? lastBridgeStatus(id))?.features ?? null);

// Deleting a source of a followed tree (spec 117 §1) reads the bridge from here: its features (now, else as last said),
// whether it answers now with its address known, and whether the research can be written here (not sealed elsewhere).
setSourceRetractLookup(id => {
    const status = researchStatusNow(id) ?? lastBridgeStatus(id);
    return {
        features: status?.features ?? null,
        bridgeUp: !!runtime.get(id)?.up && !!parseLiveBridge(storedResearchBridge(id)?.base),
        readOnly: status?.seal === 'elsewhere',
    };
});

/**
 * A satellite window (spec 097 K1.3): the research's status as the main
 * window has it (the agent's mirror), so what reads the status here (the
 * features, the mode) reads the main window's; null forgets it. `up`: the
 * main window's bridge answers now (false: down here too, its last status
 * kept as the main window keeps it). Nothing listening to a bridge's status
 * hears it: this window asks no bridge.
 */
export function setMirroredResearchStatus(researchId: string, status: LiveStatus | null, up = true): void {
    if (!status) {
        runtime.delete(researchId);
        lastSaidStatus.delete(researchId.toLowerCase());
        return;
    }
    const prev = runtime.get(researchId);
    const downSince = up ? 0 : (prev && !prev.up && prev.downSince ? prev.downSince : Date.now());
    runtime.set(researchId, { up, checkedAt: Date.now(), status, blocked: false, downSince });
    lastSaidStatus.set(researchId.toLowerCase(), status);
}

/** A status the bridge gave elsewhere (?live=, ?send=, following): it runs, and this is what it said. */
export function rememberBridgeStatus(researchId: string, status: LiveStatus): void {
    runtime.set(researchId, { up: true, checkedAt: Date.now(), status, blocked: false, downSince: 0 });
    tellBridgeStatus(researchId, status);
}

/** The research's name as its bridge said it (else the generic one). */
export function researchDisplayName(researchId: string): string {
    return runtime.get(researchId)?.status?.name || strings.research.defaultName;
}

/** How a tree's changes go to its research (missing: by themselves, a tie from before 3.9). */
export function researchSendMode(link: ResearchLink | undefined): ResearchSendMode {
    return link?.sendMode === 'manual' || link?.sendMode === 'off' ? link.sendMode : 'auto';
}


/** From this many people the list of changes says its state at once (comparing takes longer than 120 ms). */
export const CHANGES_SHOWN_AT_ONCE = 5000;

/** The list of changes computed under `el` (a button that stays) or the canvas overlay (a menu's item, §8). */
function changesUnder(el: HTMLElement | null | undefined, work: () => void): Promise<void | undefined> {
    const stays = el && !el.closest('[role="menu"], [role="menuitem"], .actions-menu, .bottom-sheet') ? el : null;
    const n = Object.keys(DataManager.getData().persons).length;
    return computeUnder(stays, work, { label: strings.busy.findingChanges, atOnce: n >= CHANGES_SHOWN_AT_ONCE });
}
export const researchSyncMethods = uiModule({
    /**
     * A send's answer about the sources sent as entries of a reading
     * (`readings`): one not taken as such (`ok: false`) stays a source of the
     * app's own there. Said once in a quiet line; the code goes to the console.
     */
    noteReadingsNotTaken(readings: readonly SyncReading[]): void {
        const fresh = readings.filter(r => !r.ok && !readingsSaid.has(`${r.read}/${r.entry}/${r.code}`));
        if (fresh.length === 0) return;
        for (const r of fresh) readingsSaid.add(`${r.read}/${r.entry}/${r.code}`);
        console.warn('The research took reading sources as sources of the app', fresh.map(r => `${r.source} ${r.read} ${r.code}`).join(', '));
        this.showToast(strings.read.readingNotTaken, 6000);
    },

    /** Start watching the active research tree (after the first render; once). */
    initResearchSync(): void {
        if (started || typeof window === 'undefined') return;
        // Cards count the conflicts as the research has them now (its version not loaded, finding 40).
        setResearchConflictsProvider(id => {
            const treeId = DataManager.getCurrentTreeId();
            const held = treeId ? this.researchHeld(treeId) : null;
            // Decided in the research since this version was loaded (V-E, or here: conflict-decide-ui.ts): not open here either.
            const settled = treeId ? this.researchSettledConflicts(treeId) : null;
            const list = held && id in held.persons ? held.persons[id] : DataManager.getPerson(id)?.research?.conflicts;
            const left = list ? withoutSettled(list, settled) : list;
            return left !== list || (held && id in held.persons) ? left ?? null : null;
        });
        started = true;
        lastActiveTree = DataManager.getCurrentTreeId();
        // A pairing here made, read or forgotten (spec 174 U4): the conflicts' cards decide here, or ask for it, again.
        // The research panel's pairing line and a check's "Pair and send" too (spec 175 K1.3, K4).
        onHerePairingChange(() => {
            this.refreshResearchConflictCards();
            this.renderLivePanel();
        });
        // A research just connected: pairing offered once when it answers (spec 174 U4 §7).
        onBridgeStatus((researchId, status) => this.researchHerePairOffer(researchId, status));
        void loadHerePairings();
        // Lists asked of the agent (spec 190 U4 §4): their states from the queue, their arrival with the tree.
        this.initListTasks();
        // The page was closed while something was written to the research: its result is not known (§2.7).
        // A hand-over's is asked for by itself (resumePendingAdopts): said only when the research does not tell it.
        const left = takeLeftPending();
        if (left?.kind === 'adopt') noteLeftAdopt(left.treeId);
        else if (left) this.tellResearchUnknownAfterLeave(() => { void this.researchFindOutAfterLeave(); });
        const changed = (): void => {
            fpCache = null;
            mediaFpCache = null;
            this.researchNoteTreeSwitch();
            if (recomputeTimer) clearTimeout(recomputeTimer);
            recomputeTimer = setTimeout(() => { recomputeTimer = null; this.refreshResearchSyncUi(); }, RECOMPUTE_DEBOUNCE_MS);
        };
        window.addEventListener('strom:file-copy', changed);
        window.addEventListener('strom:data-changed', changed);
        window.addEventListener('strom:user-change', (e) => {
            const treeId = (e as CustomEvent<{ treeId?: TreeId }>).detail?.treeId;
            if (treeId) this.researchNoteUserChange(treeId);
        });
        // The research's bridge at a new address (started again: a new token): a refusal of the old one is over.
        window.addEventListener(RESEARCH_BRIDGE_MOVED_EVENT, (e) => {
            const researchId = (e as CustomEvent<{ researchId?: string }>).detail?.researchId;
            if (researchId) this.researchBridgeMoved(researchId);
        });
        window.addEventListener('strom:tree-switched', () => {
            fpCache = null;
            mediaFpCache = null;
            this.researchNoteTreeSwitch();
            this.researchShowRemotePhotos();
            this.refreshResearchSyncUi();
            void this.pollResearchBridge();
        });
        // Back to the window: ask at once (a hidden window does not ask at all).
        // Leaving it: the changes go now (the quiet time may never end).
        document.addEventListener('visibilitychange', () => {
            if (visible()) this.refreshResearchStateSoon();
            else void this.researchAutoLeave();
        });
        // The page ends (closed, another address): when it was not seen hidden first.
        window.addEventListener('pagehide', () => { void this.researchAutoLeave(); });
        window.addEventListener('focus', () => this.refreshResearchStateSoon());
        let resizeTimer: ReturnType<typeof setTimeout> | null = null;
        window.addEventListener('resize', () => {
            if (resizeTimer) clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => { resizeTimer = null; this.refreshResearchSyncUi(); }, 200);
        });
        // The note under the mark closes on Esc and on a click elsewhere.
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && note) this.closeResearchSyncNote(); });
        document.addEventListener('mousedown', (e) => {
            if (note && !(e.target as Element | null)?.closest?.('#research-sync-pill')) this.closeResearchSyncNote();
        }, true);
        this.researchShowRemotePhotos();
        void this.pollResearchBridge();
        this.researchAutoArm();
    },

    /**
     * The active tree's research link, when the new behaviour applies to it (else null).
     * Only the research's owner has one: a copy is a tree without research (spec 139 K5.1).
     */
    researchSyncLink(): { treeId: TreeId; link: ResearchLink } | null {
        if (DataManager.isViewMode()) return null;
        const treeId = DataManager.getCurrentTreeId();
        const link = treeId ? TreeManager.getTreeMetadata(treeId)?.research : undefined;
        // A first load still putting the tree in place: as before its tie (0102).
        return treeId && link && !TreeManager.isArriving(link.id) && TreeManager.canSendToResearch(treeId) ? { treeId, link } : null;
    },

    /**
     * Run `fn` as the only window of this app doing a research step for the
     * tree (Web Lock per tree; windows of the same browser share it).
     * `ifAvailable`: skip when another window holds it (the automatic steps);
     * else wait for it (a send by hand). Without Web Locks: just run.
     * Resolves whether `fn` ran.
     */
    async researchWindowLock(treeId: TreeId, ifAvailable: boolean, fn: () => Promise<void>): Promise<boolean> {
        // No navigator at all (a runtime without one, such as Node 20 under the unit tests): no Web Locks.
        const locks = typeof navigator !== 'undefined' && navigator
            ? (navigator as Navigator & { locks?: LockManager }).locks
            : undefined;
        // Held by this window already (the quiet load after its own send): go on.
        if (!locks?.request || heldLocks.has(treeId)) {
            await fn();
            return true;
        }
        let ran = false;
        await locks.request(`strom-research-${treeId}`, { ifAvailable }, async (lock) => {
            if (!lock) return;
            ran = true;
            heldLocks.add(treeId);
            try {
                await fn();
            } finally {
                heldLocks.delete(treeId);
            }
        });
        return ran;
    },

    /** What the research takes (its last status, else what it said before), or null. */
    researchAcceptsOf(researchId: string): ResearchAccepts | null {
        return runtime.get(researchId)?.status?.accepts ?? storedResearchBridge(researchId)?.accepts ?? null;
    },

    /** The research's last status in this page (null: not asked yet, or it did not answer). */
    researchStatusOf(researchId: string): LiveStatus | null {
        return runtime.get(researchId)?.status ?? null;
    },

    /**
     * The phone connection as the dialog just read it (`GET phone`), put into
     * the last status so the menu item and the button's dot follow at once
     * instead of at the next status poll. Only for a research that has it.
     * True: it changed (the menu is to be redrawn).
     */
    notePhoneSummary(researchId: string, phone: PhoneSummary): boolean {
        const rt = runtime.get(researchId);
        if (!rt?.status?.phone) return false;
        if (rt.status.phone.state === phone.state && rt.status.phone.phones === phone.phones) return false;
        runtime.set(researchId, { ...rt, status: { ...rt.status, phone } });
        return true;
    },

    /**
     * `POST /settings/run` written (spec 123 P2): its value put into the last status's `work.confirm` at once (no
     * commit, so no event may follow), until the next status says it. Only for a status that has `work`.
     */
    noteRunConfirm(researchId: string, confirm: 'ask' | 'no'): void {
        const rt = runtime.get(researchId);
        if (!rt?.status?.work || rt.status.work.confirm === confirm) return;
        runtime.set(researchId, { ...rt, status: { ...rt.status, work: { ...rt.status.work, confirm } } });
    },

    /**
     * `POST /hypotheses` written (spec 060): who decides in the last status until the next one says it, so "Research
     * for this tree" opened right after the choice does not start with the old one. Only for a status that says it.
     */
    noteHypothesesDecide(researchId: string, decide: ResearchHypothesesDecide): void {
        const rt = runtime.get(researchId);
        if (!rt?.status?.hypothesesDecide || rt.status.hypothesesDecide === decide) return;
        runtime.set(researchId, { ...rt, status: { ...rt.status, hypothesesDecide: decide } });
    },

    /**
     * `POST /intake` or `/settings/regions` written (199): the new value in the last status until the next one says
     * it, so a dialog opened meanwhile starts with it.
     */
    noteProcessing(researchId: string, change: { intake?: boolean; regions?: boolean }): void {
        const rt = runtime.get(researchId);
        if (!rt?.status) return;
        const status = { ...rt.status };
        if (change.intake !== undefined) status.intake = { ...status.intake, auto: change.intake };
        if (change.regions !== undefined) status.regions = { ...status.regions, auto: change.regions };
        runtime.set(researchId, { ...rt, status });
    },

    /** `POST /settings/read-together` written (spec 212): the new value in the last status until the next one says it. */
    noteReadTogether(researchId: string, on: boolean): void {
        const rt = runtime.get(researchId);
        if (!rt?.status) return;
        runtime.set(researchId, { ...rt, status: { ...rt.status, readTogether: { tried: true, ...rt.status.readTogether, on } } });
    },

    /**
     * `POST /settings/agent` written (spec 181, 1212): the research's new offer (`work.choices`) put at once into the
     * followed session's `work`, the last status and the overview's own window (no commit, so no event may follow),
     * until the next status says it. Only where `work` is there.
     */
    noteRunChoices(researchId: string, choices: RunChoices): void {
        const s = liveSession();
        if (s?.researchId === researchId && s.work) {
            s.work = { ...s.work, choices };
            s.workAt = Date.now();
            overviewChanged();
        }
        const rt = runtime.get(researchId);
        if (rt?.status?.work) runtime.set(researchId, { ...rt, status: { ...rt.status, work: { ...rt.status.work, choices } } });
    },

    /** `POST /settings/second-reader` written (spec 193): the research's answer in the last status until the next one says it. */
    noteSecondReader(researchId: string, secondReader: SecondReader): void {
        const s = liveSession();
        if (s?.researchId === researchId && s.work) s.work = { ...s.work, secondReader };
        const rt = runtime.get(researchId);
        if (rt?.status?.work) runtime.set(researchId, { ...rt, status: { ...rt.status, work: { ...rt.status.work, secondReader } } });
    },

    /** The research's version as its bridge said it in this page ('' = not asked yet, or not said). */
    researchBridgeVersion(researchId: string): string {
        return runtime.get(researchId)?.status?.version ?? '';
    },

    /** The research keeps a family of one spouse and no children (its `family.alone`); not known: no. */
    researchKeepsLoneFamilies(researchId: string): boolean {
        return !!runtime.get(researchId)?.status?.features?.includes('family.alone');
    },

    /**
     * How a conflict of the active research tree is decided here (src/research-decide.ts, spec 174 U4): sealed as the
     * app paired here (its bridge says `decide.here`; not paired yet: `pair`), through a device's gateway, else a link
     * into the research, else not on this device.
     */
    researchConflictDecideMode(): ConflictDecideMode {
        return this.researchDecideMode('conflict');
    },

    /**
     * The app offers to decide this conflict by a side (canDecideInApp) with the active research's features as its
     * bridge says them now, else as it said them last in this page: a child's parents and a person removed on one
     * side only when the research decides them so (spec 174 U4 §1, §2).
     */
    researchConflictDecidable(c: ResearchConflict | null | undefined, person: Pick<Person, 'refn'> | null | undefined): boolean {
        const id = this.activeResearchId();
        const features = id ? (this.researchStatusOf(id) ?? lastBridgeStatus(id))?.features : null;
        return canDecideInApp(c, person, features, this.researchConflictAsk(c) !== null);
    },

    /**
     * The app offers to decide this conflict of the sources by a claim or a conclusion (canDecideClaimsInApp, spec 177
     * §1) with the active research's features as its bridge says them now, else as it said them last in this page.
     */
    researchClaimsDecidable(c: ResearchConflict | null | undefined, person: Pick<Person, 'refn'> | null | undefined): boolean {
        // A device of the home network: its gateway's actions say it (`conflict.claims`, spec 177 §9), not the features.
        if (inDeviceMode() && !DataManager.isBrowse()) {
            return canDecideClaimsInApp(c, person, researchDeviceAllows('conflict-claim') ? [DECIDE_CLAIMS_FEATURE, DECIDE_HERE_FEATURE] : []);
        }
        const id = this.activeResearchId();
        const features = id ? (this.researchStatusOf(id) ?? lastBridgeStatus(id))?.features : null;
        return canDecideClaimsInApp(c, person, features);
    },

    /**
     * How a conflict of the sources is decided here (spec 177 §9): as any conflict (researchDecideMode), on a device
     * only when its gateway announced deciding them (`conflict.claims`), else not on this device.
     */
    researchClaimsDecideMode(): DecideMode {
        if (inDeviceMode() && !DataManager.isBrowse()) return researchDeviceAllows('conflict-claim') && !deviceAwayNow() ? 'device' : 'none';
        return this.researchDecideMode('conflict');
    },

    /** How a conflict or a hypothesis of the active research tree is decided here (researchConflictDecideMode). */
    researchDecideMode(kind: DecideKind): DecideMode {
        // View mode (spec 153 §5): the sides only to read, no choice.
        if (DataManager.isBrowse()) return 'none';
        // A device of the home network (spec 094 §4, 4.8): through its gateway when announced, never a link.
        // Away from home (spec 174 U4 §8): decided on the computer or a device at home.
        if (inDeviceMode()) return researchDeviceAllows(kind) && !deviceAwayNow() ? 'device' : 'none';
        // The showcase (spec 143 K4.1): never through its bridge (only read); its links drawn greyed.
        if (inShowcase()) return this.researchLinkAvailable(kind) ? 'link' : 'none';
        const id = this.activeResearchId();
        const status = id ? this.researchStatusOf(id) : null;
        return decideMode({
            features: status?.features ?? null,
            paired: !!id && herePairingFor(id) !== null,
            device: false,
            deviceAllows: false,
            linkAvailable: this.researchLinkAvailable(kind),
        });
    },

    /**
     * How the card of a hypothesis of the active research tree is offered (spec 074, DEV §2):
     * the research's features as its bridge says them now, else as it said them last in this
     * page; the `hypothesis` link announced on this computer; a tree that takes no edits only read.
     * `direct: false`: as through the link only (the surfaces that do not decide here yet).
     */
    researchHypothesisPickable(h: ResearchHypothesis, opts: { direct?: boolean } = {}): HypothesisPick {
        const id = this.activeResearchId();
        const status = id ? this.researchStatusOf(id) ?? lastBridgeStatus(id) : null;
        return hypothesisPickable(h, {
            readOnly: !id || DataManager.isReadOnly(),
            features: status?.features ?? null,
            // A device decides through its gateway when announced (spec 094 §4, 4.8).
            linkAvailable: inDeviceMode() ? researchDeviceAllows('hypothesis') : this.researchLinkAvailable('hypothesis'),
            // The research's bridge decides as the app paired here, or a device's gateway (spec 174 U4 §5, §8): no terminal.
            ...(opts.direct === false ? {} : { decide: this.researchDecideMode('hypothesis') }),
        });
    },

    /**
     * Ask the active research's bridge to pair this page here (spec 174 U4): the code shows in a window of the
     * research's computer, typed then into researchHerePairFinish. Refused: why (HerePairRefused); no research
     * bridge known for the active tree: `unknown`. `target`: a research of its own (the followed one's bridge, spec
     * 175 K1.3, K4.2) in place of the active tree's.
     */
    async researchHerePairStart(target?: { base: string; researchId: string }): Promise<{ ok: true; tries: number; expiresAt: number } | HerePairRefused> {
        const ctx = target ? null : this.researchSyncLink();
        const bridge = ctx ? parseLiveBridge(storedResearchBridge(ctx.link.id)?.base) : null;
        const to = target ?? (ctx && bridge ? { base: bridge.base, researchId: ctx.link.id } : null);
        herePending = null;
        if (!to) return { ok: false, code: 'unknown', status: 0, reason: '' };
        const r = await startHerePairing(to.base);
        if (!r.ok) return r;
        herePending = { researchId: to.researchId, base: to.base, start: r.start, ...(target ? { own: true } : {}) };
        return { ok: true, tries: r.start.tries, expiresAt: r.start.expiresAt };
    },

    /**
     * Finish the pairing asked (researchHerePairStart) by the code the research's window shows: kept for that research
     * (its key in this browser's IndexedDB only). None asked, or asked of another research than the active one:
     * `pair.expired` (ask again). A wrong code: `pair.code` with the tries left (the pairing asked stays).
     */
    async researchHerePairFinish(code: string): Promise<{ ok: true; paired: HerePaired } | HerePairRefused> {
        const pending = herePending;
        const ctx = this.researchSyncLink();
        if (!pending || (!pending.own && (!ctx || ctx.link.id !== pending.researchId))) {
            herePending = null;
            return { ok: false, code: 'pair.expired', status: 0, reason: '' };
        }
        const r = await finishHerePairing(pending.base, pending.researchId, pending.start, code);
        if (r.ok || r.code !== 'pair.code') herePending = null;
        if (r.ok) this.refreshResearchSyncUi();
        return r;
    },

    /**
     * Decide a conflict or a hypothesis of the active research tree: sealed as the app paired here, or through a
     * device's gateway (never unsealed through the bridge: a mode that is not one of those sends nothing); one
     * request, as the only window doing a research step for the tree (a send of another window goes first). The
     * answer typed; never throws. Changes nothing of the tree. `ownHead`: the decision leaves the tree's data as
     * they are (the app's value kept) — its commit is the tree's own, the research's new head taken
     * (researchTakeOwnWriteHead; K1.5: no "newer version" for a tree that did not change); else the research's new
     * head is only noted (its version brings the value: loaded as after any decision for the research's side).
     */
    async postDecide<K extends DecideKind>(kind: K, id: string, body: DecideBody<K>, opts: { ownHead?: boolean; claims?: boolean } = {}): Promise<DecideResult> {
        const ctx = this.researchSyncLink();
        const bridge = ctx ? parseLiveBridge(storedResearchBridge(ctx.link.id)?.base) : null;
        let result: DecideResult = { ok: false, code: 'network', status: 0, reason: '' };
        if (!ctx || !bridge) return result;
        // A conflict of the sources (spec 177): on a device by its own right of the gateway.
        const mode = opts.claims ? this.researchClaimsDecideMode() : this.researchDecideMode(kind);
        const target = decideTarget(mode, bridge.base, ctx.link.id);
        if (!target) return { ok: false, code: mode === 'pair' ? 'unpaired' : 'invalid', status: 0, reason: '' };
        await this.researchWindowLock(ctx.treeId, false, async () => {
            result = await postDecide(target, kind, id, body);
        });
        // The research's version after the write: known at once (not only at the next ask). Its own: the commit's
        // `parent` the research says with every decision is the head before it (nothing asked first — a status that
        // hangs would hold the decision); an answer without it is only noted (an agent's commit meanwhile is never
        // taken in as the tree's own).
        const answer = result as DecideResult;
        if (answer.ok && answer.head && answer.parent && opts.ownHead) {
            this.researchTakeOwnWriteHead(ctx.link.id, '', answer.head, answer.parent);
        } else if (answer.ok && answer.head) {
            // Its version loads next (the caller ends that: researchDecideLoadEnd), never said as newer meanwhile.
            decideLoading.add(`${ctx.link.id}|${answer.head}`);
            const rt = runtime.get(ctx.link.id);
            if (rt?.status) runtime.set(ctx.link.id, { ...rt, status: { ...rt.status, head: answer.head } });
            noteResearchBridgeStatus(ctx.link.id, null, answer.head);
        }
        // Its "Awaiting action" as the research has it now in the overview viewed without following.
        if (answer.ok) this.researchViewedStatusAfterWrite(ctx.link.id);
        return answer;
    },

    /**
     * A child's move after a hypothesis decided (spec 194 U4 V6, K5.1): moved, kept where it is, or an agent's move
     * undone — through the bridge as a decision of the hypothesis (sealed as the app paired here, or a device's
     * gateway; any other mode sends nothing). A move written: the research's new head only noted (its version brings
     * the child's family: loaded after, then researchDecideLoadEnd). Never throws.
     */
    async postChildMove(id: string, body: HypothesisMoveBody): Promise<HypothesisMoveResult> {
        const ctx = this.researchSyncLink();
        const bridge = ctx ? parseLiveBridge(storedResearchBridge(ctx.link.id)?.base) : null;
        let result: HypothesisMoveResult = { ok: false, code: 'network', status: 0, reason: '' };
        if (!ctx || !bridge) return result;
        const mode = this.researchDecideMode('hypothesis');
        const target = decideTarget(mode, bridge.base, ctx.link.id);
        if (!target) return { ok: false, code: mode === 'pair' ? 'unpaired' : 'invalid', status: 0, reason: '' };
        await this.researchWindowLock(ctx.treeId, false, async () => {
            result = await postHypothesisMove(target, id, body);
        });
        const answer = result as HypothesisMoveResult;
        if (answer.ok && answer.head) {
            decideLoading.add(`${ctx.link.id}|${answer.head}`);
            const rt = runtime.get(ctx.link.id);
            if (rt?.status) runtime.set(ctx.link.id, { ...rt, status: { ...rt.status, head: answer.head } });
            noteResearchBridgeStatus(ctx.link.id, null, answer.head);
        }
        if (answer.ok) this.researchViewedStatusAfterWrite(ctx.link.id);
        return answer;
    },

    /**
     * Decide several of the active research tree at once (spec 174 U4 §6): sealed as the app paired here, or through a
     * device's gateway (several in one request when it announces that, else one by one); as postDecide — nothing of
     * the tree changes, `ownHead`: none of them changes the tree's data, the research's new head is the tree's own
     * (K1.5), else only noted (its version is loaded after).
     */
    async postDecideBulk(kind: DecideKind, items: readonly DecideBulkItem[], note: string, opts: { ownHead?: boolean } = {}): Promise<DecideBulkResult> {
        const ctx = this.researchSyncLink();
        const bridge = ctx ? parseLiveBridge(storedResearchBridge(ctx.link.id)?.base) : null;
        let result: DecideBulkResult = { ok: false, code: 'network', status: 0, reason: '' };
        if (!ctx || !bridge) return result;
        const mode = this.researchDecideMode(kind);
        const target = decideTarget(mode, bridge.base, ctx.link.id, mode === 'device' ? researchDeviceState()?.actions ?? [] : []);
        if (!target) return { ok: false, code: mode === 'pair' ? 'unpaired' : 'invalid', status: 0, reason: '' };
        // The tree's head as the run starts: the research writes the items one after another under its write lock, a
        // commit each, and says the last one's parent — with several written that is the one before it, its own too.
        const before = ctx.link.head ?? '';
        await this.researchWindowLock(ctx.treeId, false, async () => {
            result = await postDecideBulkTo(target, items, note);
        });
        const answer = result as DecideBulkResult;
        if (answer.ok && answer.decided > 0 && answer.head && answer.parent && opts.ownHead) {
            this.researchTakeOwnWriteHead(ctx.link.id, '', answer.head, answer.decided === 1 ? answer.parent : before);
        } else if (answer.ok && answer.head) {
            if (answer.decided > 0) decideLoading.add(`${ctx.link.id}|${answer.head}`);
            const rt = runtime.get(ctx.link.id);
            if (rt?.status) runtime.set(ctx.link.id, { ...rt, status: { ...rt.status, head: answer.head } });
            noteResearchBridgeStatus(ctx.link.id, null, answer.head);
        }
        if (answer.ok && answer.decided > 0) this.researchViewedStatusAfterWrite(ctx.link.id);
        return answer;
    },

    /**
     * The version of a decision made here is loaded, or left for later (the Load dialog's "Later", not readable,
     * another tree): its head (the decision's answer's) is said as any again — a newer version when not loaded.
     */
    researchDecideLoadEnd(head: string | undefined): void {
        if (!head || decideLoading.size === 0) return;
        let gone = false;
        for (const key of [...decideLoading]) if (key.endsWith(`|${head}`)) gone = decideLoading.delete(key) || gone;
        if (gone) this.refreshResearchSyncUi();
    },

    /**
     * The active research tree's bridge shows where its values came from and
     * puts back a family tree's value (`origin` in /status.features). Off
     * (no bridge, an older research, a tree that is no research's): the
     * person card shows only the app's own "from family tree" mark, no
     * "Originally" row and no Revert.
     */
    researchShowsOriginNow(): boolean {
        const id = this.activeResearchId();
        return researchShowsOrigin(id ? this.researchStatusOf(id)?.features : null);
    },

    /**
     * Put back a family tree's value in the active research tree through its
     * bridge (POST <token>/facts/revert), as the only window doing a research
     * step for the tree. The answer typed; never throws; no bridge:
     * `noBridge`. Changes nothing of the tree (the research's new head is
     * noted); researchRevertFact loads the value.
     */
    async postRevert(req: RevertRequest): Promise<RevertResult> {
        const ctx = this.researchSyncLink();
        const bridge = ctx ? parseLiveBridge(storedResearchBridge(ctx.link.id)?.base) : null;
        let result: RevertResult = { kind: 'noBridge' };
        if (!ctx || !bridge) return result;
        const features = this.researchStatusOf(ctx.link.id)?.features;
        await this.researchWindowLock(ctx.treeId, false, async () => {
            result = await postBridgeRevert(bridge.base, req, features);
        });
        const answer = result as RevertResult;
        if (answer.kind === 'ok' && answer.head) {
            const rt = runtime.get(ctx.link.id);
            if (rt?.status) runtime.set(ctx.link.id, { ...rt, status: { ...rt.status, head: answer.head } });
            noteResearchBridgeStatus(ctx.link.id, null, answer.head);
        }
        if (answer.kind === 'ok') this.researchViewedStatusAfterWrite(ctx.link.id);
        return answer;
    },

    /**
     * One write of the app's own through the active research tree's bridge
     * (verifying a fact, confirming one from the scan): `send` gets the
     * bridge's address and the features it said, run as the only window
     * doing a research step for the tree (a send of another window goes
     * first). On an answer with a head, the research's new version is noted
     * at once and (unless `load: false`) taken quietly when it changes no
     * value here, as after a decided conflict (researchConflictKeptLoad).
     * The overview viewing the research without following asks its status
     * at once (not for a `dry` preview, which writes nothing).
     * Null: no bridge, or `send` threw. Never throws.
     */
    async postResearchBridgeWrite<T extends { ok: boolean }>(send: (base: string, features: readonly string[]) => Promise<T>,
        opts: { load?: boolean; dry?: boolean } = {}): Promise<T | null> {
        const ctx = this.researchSyncLink();
        const bridge = ctx ? parseLiveBridge(storedResearchBridge(ctx.link.id)?.base) : null;
        if (!ctx || !bridge) return null;
        const features = (this.researchStatusOf(ctx.link.id) ?? lastBridgeStatus(ctx.link.id))?.features ?? [];
        let result: T | null = null;
        await this.researchWindowLock(ctx.treeId, false, async () => {
            try { result = await send(bridge.base, features); } catch { result = null; }
        });
        const answer = result as T | null;
        const head = answer?.ok ? (answer as { head?: unknown }).head : undefined;
        if (typeof head === 'string' && head) {
            const rt = runtime.get(ctx.link.id);
            if (rt?.status) runtime.set(ctx.link.id, { ...rt, status: { ...rt.status, head } });
            noteResearchBridgeStatus(ctx.link.id, null, head);
            if (opts.load !== false) void this.researchConflictKeptLoad(head).catch(() => undefined);
        }
        // A real write (not a preview): the overview viewed without following asks the research at once.
        if (answer?.ok && !opts.dry) this.researchViewedStatusAfterWrite(ctx.link.id);
        return answer;
    },

    /** The research's head as this page knows it now ('' = not known). */
    researchHeadNow(researchId: string): string {
        return runtime.get(researchId)?.status?.head || storedResearchBridge(researchId)?.head || '';
    },

    /**
     * The research's head right before a write of the app's own (the family's
     * material), for researchTakeOwnWriteHead. A research whose write answers
     * say their `parent` needs no asking (the answer is sure); one that does
     * not is asked its `/status` now, never the last poll's — a commit of its
     * agent since then would otherwise be taken in as the tree's own. '' (it
     * does not answer): nothing will be taken. `ask`: asked even before it
     * said a head (a write it may commit, "Awaiting action"); `base`: at the
     * address the write goes to (the followed bridge), not the one kept.
     */
    async researchHeadBeforeWrite(researchId: string, opts: { ask?: boolean; base?: string } = {}): Promise<string> {
        const id = researchId.toLowerCase();
        if (parentSaid.has(id)) return this.researchHeadNow(researchId);
        // A research that commits none of the app's writes (no `material.assign`, never a head in an answer): nothing asked.
        if (!opts.ask && !headSaid.has(id) && !rememberedMaterialFeatures(researchId)?.includes(MATERIAL_ASSIGN_FEATURE)) return '';
        try {
            return (await this.askResearchBridge(researchId, POLL_TIMEOUT_MS, opts.base))?.head ?? '';
        } catch {
            return '';
        }
    },

    /**
     * A write of this app that leaves the tree as it is (the family's
     * material) moved the research's head to `after` (its answer's `head`),
     * written on `parentRaw` (its answer's `parent`; not said by an older
     * research: `before`, its head asked right before the write,
     * researchHeadBeforeWrite). The open tree in step with the research
     * before the write takes the new head as that version — the write is its
     * own, nothing newer to load came of it. Not in step: the tree's head
     * stays, so a change made elsewhere meanwhile is still said (ownWriteHeadTarget).
     */
    researchTakeOwnWriteHead(researchId: string, before: string, after: unknown, parentRaw?: unknown): void {
        const head = isResearchHead(after);
        if (!head) return;
        headSaid.add(researchId.toLowerCase());
        const parent = isResearchHead(parentRaw) ?? '';
        if (parent) parentSaid.add(researchId.toLowerCase());
        const ctx = this.researchSyncLink();
        const target = ctx && ctx.link.id === researchId.toLowerCase() && !ctx.link.copy && !isTreeStale(ctx.treeId)
            ? ownWriteHeadTarget(ctx.link, before, head, parent) : null;
        if (!ctx || !target) {
            // Not taken: the research's new head is known at once (its newer version said now, not at the next ask).
            const rt = runtime.get(researchId);
            if (rt?.status) runtime.set(researchId, { ...rt, status: { ...rt.status, head } });
            if (storedResearchBridge(researchId)) noteResearchBridgeStatus(researchId, null, head);
            this.refreshResearchSyncUi();
            return;
        }
        const { treeId, link } = ctx;
        if (target === 'base') {
            const { lastCopy, held, settledConflicts } = researchAutoState(treeId);
            const from = link.head ?? '';
            TreeManager.patchResearchLink(treeId, { head });
            // An edit undone later stays on the research's head: the write left the data as they were.
            DataManager.rebaseUndoHead(treeId, from, head);
            // The copy the research took in still is the base of the next send (no version was loaded).
            if (lastCopy?.base === (parent || before)) patchResearchAutoState(treeId, { lastCopy: { ...lastCopy, base: head } });
            // The conflicts read from a version not loaded and those decided from here still go with the tree's
            // head (the read ones are read again from the new head: researchConflictSettle, the next ask).
            if (held?.base === from) patchResearchAutoState(treeId, { held: { ...held, base: head } });
            if (settledConflicts?.base === from) patchResearchAutoState(treeId, { settledConflicts: { ...settledConflicts, base: head } });
        } else {
            TreeManager.patchResearchLink(treeId, { sent: { ...link.sent!, replyHead: head } });
        }
        const rt = runtime.get(link.id);
        if (rt?.status) runtime.set(link.id, { ...rt, status: { ...rt.status, head } });
        noteResearchBridgeStatus(link.id, null, head);
        this.refreshResearchSyncUi();
    },

    /** The research said what it takes (now or before): sending straight and the states are on. */
    researchSyncCapable(researchId: string): boolean {
        return !!(runtime.get(researchId)?.status?.accepts ?? storedResearchBridge(researchId)?.accepts);
    },

    /** It knows how much a transcript weighs (Research for this tree, "Transcription verified"). */
    researchTranscriptsCapable(researchId: string | undefined): boolean {
        if (!researchId) return false;
        const accepts = runtime.get(researchId)?.status?.accepts ?? storedResearchBridge(researchId)?.accepts;
        return !!accepts?.verified;
    },

    /** Agent or archive: the bridge's word (now or last time), else the file's (`_STROM_MODE`). */
    researchModeOf(researchId: string, link?: Pick<ResearchLink, 'mode'>): 'agent' | 'archive' {
        const accepts = runtime.get(researchId)?.status?.accepts ?? storedResearchBridge(researchId)?.accepts;
        // A bridge that does not say its mode (older) does not outweigh the file's archive.
        if (accepts && (accepts.modeSaid || link?.mode !== 'archive')) return accepts.mode;
        return link?.mode === 'archive' ? 'archive' : 'agent';
    },

    /**
     * What the bridge said the tree is (`tree.kind`, `tree.state`): its status
     * now, else as kept from the last one; undefined when it never said (an
     * older research: then `accepts` decides, as before).
     */
    researchTreeSaid(researchId: string): StoredResearchTree | undefined {
        const status = runtime.get(researchId)?.status;
        const tree = status ? researchTreeOfStatus(status) : storedResearchBridge(researchId)?.tree;
        return tree && (tree.kind || tree.state) ? tree : undefined;
    },

    /**
     * Archive or research as this browser knows it — the bridge's word (now or
     * kept) or the file's archive; null when nothing says it (no label then).
     * A research waiting for its agent saves as an archive does and is shown
     * as one until the bridge says the agent is here (spec 017 decision e).
     */
    researchKindOf(link: Pick<ResearchLink, 'id' | 'mode'>): 'agent' | 'archive' | null {
        // `tree.kind` when the bridge says it (`tree.kind` in its features): its word decides.
        const said = this.researchTreeSaid(link.id);
        if (said?.kind) return said.kind === 'archive' ? 'archive' : 'agent';
        const accepts = runtime.get(link.id)?.status?.accepts ?? storedResearchBridge(link.id)?.accepts;
        if (!accepts && link.mode !== 'archive') return null;
        return this.researchAgentlessFor(link.id, link) ? 'archive' : 'agent';
    },

    /**
     * The link as its transcripts weigh in the research: an archive takes them as leads
     * (a source the user ticked as verified aside), so the tree's setting is neither
     * offered there nor sent (`_STROM_TRANSCRIPTS`); it is kept for a switch to research.
     */
    researchTranscriptsLink<L extends Pick<ResearchLink, 'id' | 'transcripts' | 'mode'>>(link: L): L {
        return link.transcripts !== undefined && this.researchModeOf(link.id, link) === 'archive'
            ? { ...link, transcripts: undefined } : link;
    },

    /**
     * The active research tree's mode is known here: its bridge answered (now or
     * before), or its file says archive. Researches hand their bridge over
     * (1.11+); when this browser knows bridges of others but never heard of this
     * one's (it reached another browser, or the public app), the tree is neither
     * shown as working with an agent nor given its old "waiting for you". With
     * no bridge known at all (an older research, links from its file), as before.
     */
    activeResearchModeKnown(): boolean {
        const ctx = this.researchSyncLink();
        if (!ctx) return false;
        const id = ctx.link.id;
        return !!runtime.get(id)?.status || !!storedResearchBridge(id)?.base || ctx.link.mode === 'archive' || !anyResearchBridgeKnown();
    },

    /**
     * Nothing that leads to an agent: an archive, a research waiting for its agent, one whose mode is not known
     * here, or the showcase `strom demo` made (spec 143 K2).
     */
    activeResearchNoAgent(): boolean {
        return this.activeResearchAgentless() || !this.activeResearchModeKnown() || this.activeResearchDemo();
    },

    /**
     * The active research tree's research is the showcase `strom demo` made (`tree.demo` of its status, now or
     * as last kept): read like any research, written through its bridge, nothing of the agent's offered.
     */
    activeResearchDemo(): boolean {
        const ctx = this.researchSyncLink();
        if (!ctx) return false;
        const now = runtime.get(ctx.link.id)?.status;
        return now ? now.treeDemo === true : storedResearchDemo(ctx.link.id);
    },

    /**
     * A research (not an archive) whose agent is not on this computer
     * (`accepts.agentHere: false`): it waits for one, takes the app's data as
     * an archive does, and the app offers nothing of the agent's. Its mode
     * stays research (no switch said), but it is shown as an archive until
     * the agent starts (researchKindOf, the archive tag and texts).
     */
    researchAgentAway(researchId: string, link?: Pick<ResearchLink, 'mode'>): boolean {
        // `tree.state` when the bridge says it: "waiting" is a research waiting for its agent.
        const state = this.researchTreeSaid(researchId)?.state;
        if (state) return state === 'waiting';
        const accepts = runtime.get(researchId)?.status?.accepts ?? storedResearchBridge(researchId)?.accepts;
        return accepts?.agentHere === false && this.researchModeOf(researchId, link) !== 'archive';
    },

    /** This research works without an agent now: an archive, or a research waiting for its agent. */
    researchAgentlessFor(researchId: string, link?: Pick<ResearchLink, 'mode'>): boolean {
        const kind = this.researchTreeSaid(researchId)?.kind;
        if (kind) return kind === 'archive';
        return this.researchModeOf(researchId, link) === 'archive' || this.researchAgentAway(researchId, link);
    },

    /** The active research tree waits for its agent (see researchAgentAway). */
    activeResearchAgentAway(): boolean {
        const ctx = this.researchSyncLink();
        return !!ctx && this.researchAgentAway(ctx.link.id, ctx.link);
    },

    /** The active research tree works without an agent now: an archive, or a research waiting for its agent. */
    activeResearchAgentless(): boolean {
        const ctx = this.researchSyncLink();
        return !!ctx && this.researchAgentlessFor(ctx.link.id, ctx.link);
    },

    /** The active research tree is an archive (no agent): the agent's actions are not offered. */
    activeResearchArchive(): boolean {
        const ctx = this.researchSyncLink();
        return !!ctx && this.researchModeOf(ctx.link.id, ctx.link) === 'archive';
    },

    /** A send waits in the research's inbox for the user (`sync.auto: "off"`). */
    researchReviewOn(researchId: string): boolean {
        const accepts = runtime.get(researchId)?.status?.accepts ?? storedResearchBridge(researchId)?.accepts;
        return !!accepts?.review;
    },

    /** The tree's changes go by themselves (a research that tells what it has, not Safari). */
    researchAutoOn(link: ResearchLink | undefined): boolean {
        // (Out of "only load" with changes waiting: the first send goes by hand, through "What will be sent";
        // a merge not sent yet waits for a send by hand too, spec 134 K9.2.)
        // A copy never sends (spec 139 K5.1; postResearchSend asks the owner too).
        return !!link && !link.copy && researchSendMode(link) === 'auto' && !link.previewDue && !link.mergeHold && this.researchSyncCapable(link.id) && !safariBrowser();
    },

    /** The bridge answered within FRESH_MS. */
    /** The bridge answered the last time it was asked (however long ago; polls keep it current). */
    researchBridgeUp(researchId: string): boolean {
        return !!runtime.get(researchId)?.up;
    },

    /**
     * How the research's bridge is reached, when not: not running, not
     * responding (stuck), or turning this app down — with what to do. Null
     * while it answers. Said beside any state, never hidden by one (A1).
     */
    researchConnectionNote(researchId: string): { title: string; sub: string; warn: boolean } | null {
        const rt = runtime.get(researchId);
        if (!rt || rt.up) return null;
        const s = strings.sync;
        if (rt.busy) return rt.slow ? { title: s.stateSlow, sub: s.slowSub, warn: false } : { title: s.stateBusy, sub: s.busySub, warn: false };
        if (rt.why === 'hung') return { title: s.stateNotResponding, sub: s.notRespondingSub, warn: true };
        if (rt.why === 'refused') return { title: s.stateAddressRefused, sub: s.addressRefusedSub, warn: true };
        if (rt.why === 'denied') return { title: s.stateBlocked, sub: blockedSub(), warn: true };
        return { title: s.stateBridgeDown, sub: s.bridgeDownSub, warn: false };
    },

    /**
     * How the last ask of a research's bridge in this page went (null: not
     * asked): up, or how it failed; `busy` — it said 503 (its state stands).
     */
    researchBridgeAnswer(researchId: string): { up: boolean; why: '' | 'hung' | 'refused' | 'denied'; busy: boolean; at: number; status: LiveStatus | null } | null {
        const rt = runtime.get(researchId);
        if (!rt) return null;
        return { up: rt.up, why: rt.why ?? '', busy: !rt.up && (!!rt.busyUntil || !!rt.slow), at: rt.checkedAt, status: rt.status };
    },

    /** The bridge was asked in this page and did not answer (stopped): what it listed waits until it runs. */
    researchBridgeKnownDown(researchId: string): boolean {
        const rt = runtime.get(researchId);
        return !!rt && !rt.up;
    },

    researchBridgeFresh(researchId: string): boolean {
        const rt = runtime.get(researchId);
        return !!rt?.up && Date.now() - rt.checkedAt < FRESH_MS;
    },

    /** The open tree is `data` whose fingerprint `current` is known (worked out before it came): asked next, it is not again. */
    researchNoteFingerprint(treeId: TreeId, data: StromData, current: string): void {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || link.fingerprint !== current || DataManager.getData() !== data || DataManager.getCurrentTreeId() !== treeId) return;
        fpCache = { treeId, current, matchesBase: researchBaseStands(link), base: fpKeyOf(link), data };
    },

    /** Images were put into the open tree in place: its fingerprint is another one. */
    researchForgetFingerprint(): void {
        fpCache = null;
        mediaFpCache = null;
    },

    /** The fingerprints of the active tree now (cached until the next edit). */
    researchSyncFingerprints(treeId: TreeId, link: ResearchLink): { current: string; matchesBase: boolean } {
        const key = fpKeyOf(link);
        const data = DataManager.getData();
        if (fpCache && fpCache.treeId === treeId && fpCache.base === key && fpCache.data === data) return fpCache;
        const fps = fingerprintsOf(data, link);
        fpCache = { treeId, ...fps, base: key, data };
        return fpCache;
    },

    /**
     * Writes would not go now, as the research's status says (sealed on
     * another computer, files not downloaded yet; 017 U7): read only while
     * its bridge answers and from one that names the capability. Null: they go.
     */
    researchWriteHeldNow(researchId: string): ResearchWriteHeld | null {
        const rt = runtime.get(researchId);
        return rt?.up ? writeHeldOfStatus(rt.status) : null;
    },

    /** What holds the writes, in the app's words: the title, the sentence, the research's own first when it said one (the seal's always the app's: the research may speak another language). */
    researchWriteHeldText(held: ResearchWriteHeld, ahead: boolean): { title: string; sub: string; pill: string; toast: string } {
        const h = strings.sync.held;
        const title = held.kind === 'seal' ? h.titleSeal : held.kind === 'cloud' ? h.titleCloud : h.titleDisk;
        const pill = held.kind === 'seal' ? h.pillSeal : held.kind === 'cloud' ? h.pillCloud : h.pillDisk;
        const own = held.kind === 'seal' ? h.aheadSeal : held.kind === 'cloud' ? h.aheadCloud(held.n ?? 0) : '';
        // The research's sentence (in its language) says what to do there; the app adds that the edits wait in this browser.
        const theirs = held.kind === 'seal' ? '' : held.said;
        const said = theirs || own;
        const sub = joinSaid(said, ahead ? h.keptAhead : h.kept);
        return { title, pill, sub, toast: theirs || held.kind === 'seal' ? sub : joinSaid(title, sub) };
    },

    /** A state block action's mark ("Start research" by the link it launches now). */
    researchSyncActionMark(action: string): ResearchActionMark {
        return syncActionMark(action, action === 'startResearch' ? this.researchStartUrl() : null);
    },

    /** A state block action's label as HTML: the mark of the link it launches. */
    researchSyncActionLabel(action: string, label: string): string {
        return researchActionLabel(label, this.researchSyncActionMark(action));
    },

    /** "Take over on this computer": the research's own way of taking the seal over (`strom-research://seal`). */
    researchSealAction(held: ResearchWriteHeld | undefined): ResearchSyncBlockAction[] {
        return held?.kind === 'seal' && this.researchLinkAvailable('seal') && this.activeResearchLink('seal')
            ? [{ action: 'sealTakeOver', label: strings.sync.held.sealButton }] : [];
    },

    /** The one state of the active tree (kind 'none': nothing new is shown). */
    currentResearchSyncState(): ResearchSyncState {
        const ctx = this.researchSyncLink();
        if (!ctx) return { kind: 'none', core: 'none' };
        const { treeId, link } = ctx;
        const shown = researchReachable() && researchLinksEnabled() && !DataManager.isTreeLocked();
        const capable = this.researchSyncCapable(link.id);
        if (!shown || !capable) return { kind: 'none', core: 'none' };
        const rt = runtime.get(link.id);
        const fps = this.researchSyncFingerprints(treeId, link);
        const remoteHead = rt?.status?.head || storedResearchBridge(link.id)?.head || '';
        const safari = safariBrowser() && (!rt || rt.blocked || !storedResearchBridge(link.id)?.base);
        const auto = researchSendMode(link) === 'auto' && !link.previewDue;
        const mode = this.researchModeOf(link.id, link);
        const st = researchAutoState(treeId);
        return researchSyncState({
            link, capable, shown,
            matchesBase: fps.matchesBase,
            untold: this.researchUntold(treeId, link, DataManager.getData()),
            filesLeft: filesNotTaken(st.filesLeft),
            current: fps.current,
            bridgeUp: !!rt?.up,
            // Asked in this page and not running (or not answering), not merely busy: a send left unfinished waits (1216).
            bridgeDown: !!rt && !rt.up && !rt.busy,
            safari,
            remoteHead,
            ownHead: link.sent?.state === 'written' && link.sent.ownBase ? link.sent.replyHead ?? '' : '',
            ownLoading: !!remoteHead && decideLoading.has(`${link.id}|${remoteHead}`),
            stale: isTreeStale(treeId),
            heldConflicts: (this.researchHeld(treeId)?.takeovers.length ?? 0) > 0,
            openConflicts: this.researchSendsOpenConflicts(treeId, link) > 0,
            auto,
            sendOff: researchSendMode(link) === 'off',
            // A research waiting for its agent writes a send at once, as an archive does.
            archive: mode === 'archive' || this.researchAgentAway(link.id, link),
            sending: sendingTree === treeId,
            held: this.researchWriteHeldNow(link.id),
            autoDue: autoDue.has(treeId),
            // A write already seen is no news (being in sync), also when its send is remembered again.
            written: researchWriteIsNews(st, this.researchWrittenConflictsOpen(treeId)) ? st.lastWritten ?? null : null,
            switched: !!st.modeSeen && st.modeSeen !== mode,
            // By hand and written a few times: sending by itself is offered, once (never at once).
            offerDue: researchSendMode(link) === 'manual' && !st.offerSeen && (st.manualWrites ?? 0) >= OFFER_AFTER_WRITES,
            introDue: auto && !toolbarWide() && !researchAutoIntroSeen(),
            notWritten: !!st.notWritten && link.sent?.state === 'written' && st.notWritten.fingerprint === link.sent.fingerprint,
            notWrittenSeen: !!st.notWritten?.seen,
            piled: !!link.previewDue && researchSendMode(link) !== 'off',
            loaded: (() => {
                const lb = this.researchLoadBackup(treeId);
                return !!lb && Date.now() - Date.parse(lb.at) < LOADED_BLOCK_MS;
            })(),
        });
    },

    // ==================== ASKING THE BRIDGE ====================

    /**
     * Ask a research's bridge for its status; takes in what it says. Null: it does not answer.
     * `timeout`: how long this caller waits — the ask itself may take BRIDGE_ANSWER_MS (a big
     * research needs seconds), one at a time per bridge; a caller whose time is up goes on with
     * what was last known (the answer is taken in when it comes). Only HUNG_AFTER_TIMEOUTS asks
     * in a row without an answer make it "not responding".
     * `base`: at that address (the followed bridge) instead of the one kept.
     */
    async askResearchBridge(researchId: string, timeout: number, base?: string): Promise<LiveStatus | null> {
        const bridge = parseLiveBridge(base ?? storedResearchBridge(researchId)?.base);
        if (!bridge) return null;
        const url = `${bridge.status}?poll=1`;
        const ask = askOnce(`${researchId} ${url}`, async (): Promise<LiveStatus | null> => {
            let status: LiveStatus | null = null;
            let blocked = false;
            let busyFor = 0;
            let busy: BridgeStatusBusy | null = null;
            let why: BridgeRuntime['why'] = '';
            let timedOut = false;
            let deviceActions: unknown;
            let deviceOthers: unknown;
            try {
                // A bridge that answers the light status: its heavy parts read only when they changed.
                const res = await fetchWithTimeout(statusAskUrl(url), BRIDGE_ANSWER_MS);
                if (res.ok) {
                    const json: unknown = await res.json();
                    const device = (json as { device?: { actions?: unknown; others?: unknown } } | null)?.device;
                    deviceActions = device?.actions;
                    deviceOthers = device?.others;
                    if (researchDevice()) noteDeviceTrees(json);
                    // A phone not looking at the research: the light status and what waits; the rest once it is looked at.
                    const rests = this.liveRests() && this.researchSyncLink()?.link.sent?.state !== 'pending';
                    status = sanitizeLiveStatus(await completeStatus(url, json, readStatusPart,
                        rests ? { onOlder: () => { pollRested = true; } } : undefined));
                }
                // Busy (starting up, a long write): ask again after the time it names.
                else if (res.status === 503) {
                    busy = await statusBusyOf(res);
                    busyFor = busy?.retryMs ?? retryAfterMs(res.headers.get('Retry-After'));
                }
                // Something answers there, but not to this address (an old token, another tree's bridge).
                else if (res.status === 401 || res.status === 403 || res.status === 404) why = 'refused';
            } catch (err) {
                // A part of the status said research.busy (/status/<part>): busy as the status itself.
                if (err instanceof BridgeStatusBusy) { busy = err; busyFor = err.retryMs; }
                else blocked = err instanceof TypeError;
                // No answer in time: slow, or stuck once it happens a few times in a row (B5 of the rc.22 round).
                if ((err as { name?: string })?.name === 'AbortError' || (err as { name?: string })?.name === 'TimeoutError') timedOut = true;
                // Refused by the browser itself: never said as "not running" (F4 of the Windows round).
                else if (blocked && await localNetworkDenied()) why = 'denied';
            }
            const tally = tallyBridgeAsk(strikes.get(researchId) ?? 0, timedOut ? 'timeout' : 'answer');
            strikes.set(researchId, tally.strikes);
            const prev = runtime.get(researchId);
            // Slow, not stuck: what it said last stands (nothing is called off, no "strom live stop"). Nothing known
            // in this page yet (or it was down): it runs, answering slowly — never "not running" (1216).
            if (tally.keepLast) {
                if (prev?.up) return prev.status;
                runtime.set(researchId, { up: false, checkedAt: prev?.checkedAt ?? 0, status: null, blocked: false,
                    downSince: prev?.downSince || Date.now(), busyUntil: 0, busy: true, slow: true, why: '' });
                return null;
            }
            // Busy working its state out (503 research.busy): it runs. What it said last stands, as with
            // a slow answer; asked again after its Retry-After. Nothing known yet: "busy", not "not running".
            if (busy && !status) {
                const until = Date.now() + busyFor;
                if (prev?.up) { prev.busyUntil = until; return prev.status; }
                runtime.set(researchId, { up: false, checkedAt: Date.now(), status: null, blocked: false,
                    downSince: prev?.downSince || Date.now(), busyUntil: until, busy: true, why: '' });
                return null;
            }
            if (tally.hung) {
                // Its process answers, only its status takes long: busy, asked again — "strom live stop" would end its work (B091).
                if (!researchDevice() && await bridgeAlive(bridge.base)) {
                    runtime.set(researchId, { up: false, checkedAt: Date.now(), status: null, blocked: false,
                        downSince: prev?.downSince || Date.now(), busyUntil: Date.now() + COUNTING_RETRY_MS, busy: true, why: '' });
                    return null;
                }
                why = 'hung';
            }
            // An address of another research (the port went to another tree's bridge): not ours.
            if (status && status.treeId !== researchId) { status = null; why = 'refused'; }
            const downSince = status ? 0 : (prev?.up || !prev?.downSince ? Date.now() : prev.downSince);
            if (status && prev && !prev.up) bridgeBackAt.set(researchId, Date.now());
            runtime.set(researchId, { up: !!status, checkedAt: Date.now(), status, blocked: !status && blocked, downSince,
                busyUntil: busyFor ? Date.now() + busyFor : 0, why: status ? '' : why });
            // Down: the research builds its search index again when it comes back, its first query waits longer (spec 165 §7).
            if (!status) forgetFindAnswered(bridge.base);
            // A showcase (spec 143 K4): its snapshot, read as any status; nothing of it kept as this computer's
            // research's links or what waits there.
            if (status && showcaseResearchKnown(researchId)) tellBridgeStatus(researchId, status);
            else if (status) {
                // A device (spec 094): the actions the gateway announced for it; it hands over no links.
                if (researchDevice()) noteResearchDeviceActions(deviceActions, deviceOthers, status.features);
                else noteResearchLinks(status.links, status.linkScheme);
                noteResearchWaiting(researchId, status.waiting, status);
                noteResearchBridgeStatus(researchId, status.accepts, status.head, researchTreeOfStatus(status));
                tellBridgeStatus(researchId, status);
            }
            return status;
        });
        const waited = await waitAtMost(ask, timeout);
        if (waited.done) return waited.value;
        // Still on its way: this caller goes on with what was last known; the answer is shown when it comes.
        void ask.then(() => this.refreshResearchSyncUi());
        const rt = runtime.get(researchId);
        return rt?.up ? rt.status : null;
    },

    /**
     * Ask the active research's bridge how things are (`/status?poll=1`, short
     * timeout), take in what it says, settle a waiting send, send what waits
     * for it, load a written send's new version quietly, redraw. Schedules the
     * next ask. Never throws.
     */
    async pollResearchBridge(opts: { timeout?: number; reschedule?: boolean } = {}): Promise<boolean> {
        if (opts.reschedule !== false) this.scheduleResearchPoll();
        const ctx = this.researchSyncLink();
        if (!ctx || !researchReachable() || !researchLinksEnabled()) return false;
        const researchId = ctx.link.id;
        // A research that said what it takes (at a ?live= / ?send=) is asked
        // on its own. One that did not (an older version) is asked once per
        // page, quietly: it may have been updated since, and then it says
        // what it takes and the tree goes on by itself. Nothing more unasked.
        const bridgeKnown = !!parseLiveBridge(storedResearchBridge(researchId)?.base);
        const capable = this.researchSyncCapable(researchId);
        if (!bridgeKnown || (!capable && olderAsked.has(researchId))) {
            this.refreshResearchSyncUi();
            return false;
        }
        if (!capable) olderAsked.add(researchId);
        if (polling && opts.timeout === undefined) return this.researchBridgeFresh(researchId);
        polling = true;
        let status: LiveStatus | null;
        const healthBefore = runtime.get(researchId)?.status?.health;
        const askedAt = Date.now();
        try {
            status = await this.askResearchBridge(researchId, opts.timeout ?? POLL_TIMEOUT_MS);
        } finally {
            polling = false;
        }
        // No answer in time (slow): not yet known to be an older research, asked again (1216).
        if (!capable && runtime.get(researchId)?.slow) olderAsked.delete(researchId);
        // The tree check of an editable tree talks to this bridge (tree-health-ui healthBridgeOf, N2): its
        // `health` moved, the open report reads its run again (a followed tree's live status says it itself).
        const live = liveSession();
        if (status && !(live && !live.ended && live.researchId === researchId) && status.health?.rev !== healthBefore?.rev) {
            this.treeHealthStatusChanged(healthBefore, status.health);
        }
        // Followed live and now an archive or waiting for its agent: following ends (the stream may never say so).
        if (status) this.liveEndIfAgentless(researchId, status);
        this.researchNoteMode(ctx.treeId);
        // The next ask by what this one found (down with changes waiting: soon).
        if (opts.reschedule !== false) this.scheduleResearchPoll();
        if (status) {
            this.researchNoteHeldSettled(researchId, status);
            // What became of a send only from an answer to this ask: a slow bridge's last status (kept while it
            // answers late) is older than the send and would call it unknown or discarded (1216).
            if ((runtime.get(researchId)?.checkedAt ?? 0) >= askedAt) {
                this.researchSettleLeftSend(ctx.treeId, status);
                await this.settleResearchSend(ctx.treeId, status);
            }
            void this.researchSettleAwaiting(ctx.treeId, status);
            this.researchNoteUndone(ctx.treeId, status);
            this.researchNoteWrittenAgain(ctx.treeId, status);
            this.researchNoteConflictsSettled(ctx.treeId, status);
            await this.researchNoteConflictsGone(ctx.treeId, status, askedAt);
            this.researchNoteRemovedSettled(ctx.treeId, status);
            this.researchTakeMainPerson(ctx.treeId, status);
            // Its version moved on since its conflicts were read (a send taken back closed them, or one
            // was decided there): read again, never counted from the old one (B1 of beta.56).
            const held = this.researchHeld(ctx.treeId);
            if (held && status.head && status.head !== held.head) await this.researchReadHeld(ctx.treeId);
            // A hypothesis asked from this page: its new version read, the decision loaded (spec 074 DEV §4).
            if (status.head) await this.researchHypothesesHeadSeen(ctx.treeId, status.head);
        }
        this.refreshResearchSyncUi();
        // Updated since: it takes sends now — what waits starts its quiet time.
        if (status && !capable && this.researchSyncCapable(researchId)) this.researchAutoArm();
        if (status && opts.reschedule !== false) void this.researchAutoCheck();
        // Files the tree lacks though nobody took them off are had again (1222).
        if (status) void this.researchCheckFiles(ctx.treeId, ctx.link);
        // Photos that stay in the research are to be had again (spec 160 K5.2).
        if (status) this.researchPhotosReached(ctx.treeId, researchId);
        // Originals waiting for it go while it answers.
        if (status) void this.researchOriginalsKick();
        // A device: photos handed over whose batch a reload or the computer away cut go again by themselves.
        if (status) void this.batchResumeDevicePhotos();
        // Answers with files kept on the device go the same way (spec 157 K3.8).
        if (status) void this.deviceAnswersGo(researchId);
        // A tree just imported or linked: its places not on the map, offered once (spec 034 U5 point 7).
        if (status) void this.maybeOfferPlaces();
        // A photo's "Find people and houses" waiting or running (spec 188 §5): its file read again, no timer of its own.
        if (status) void this.regionsFindPoll();
        return !!status;
    },

    /**
     * A send refused for what the research had to settle first (sealed on
     * another computer, files not downloaded; 017 U7) and its status now says
     * it is settled: the refusal is over for every tree of that research, so
     * the block no longer says it holds. The edits show as unsent; with
     * sending by itself on they go once, as after a seal known from the status.
     */
    researchNoteHeldSettled(researchId: string, status: LiveStatus): void {
        if (status.treeId !== researchId) return;
        for (const tree of TreeManager.getTrees()) {
            const link = tree.research;
            if (link?.id !== researchId || !link.refused?.held || !writeHeldSettled(link.refused.held, status)) continue;
            TreeManager.patchResearchLink(tree.id, { refused: undefined });
            patchResearchAutoState(tree.id, { toldRefused: undefined });
            if (this.researchAutoOn(link)) autoDue.add(tree.id);
        }
    },

    /**
     * A research's bridge answers at a new address (a ?live= / ?send= / ?adopt= /
     * tree.ged after it started again with a new token, N20): what the old
     * address said is forgotten, a refusal of a send is over for every tree
     * of that research, and changes waiting go by themselves again — asked
     * at once, so the open tree's changes go without the user.
     */
    researchBridgeMoved(researchId: string): void {
        runtime.delete(researchId);
        strikes.delete(researchId);
        olderAsked.delete(researchId);
        for (const tree of TreeManager.getTrees()) {
            const link = tree.research;
            if (link?.id !== researchId || !link.refused) continue;
            TreeManager.patchResearchLink(tree.id, { refused: undefined });
            patchResearchAutoState(tree.id, { toldRefused: undefined });
            if (this.researchAutoOn(link)) autoDue.add(tree.id);
        }
        this.refreshResearchSyncUi();
        // After the caller has taken in the new address's status (fetchStatus goes on after this).
        if (this.researchSyncLink()?.link.id === researchId) {
            void Promise.resolve().then(() => this.pollResearchBridge({ timeout: POLL_TIMEOUT_MS }));
        }
    },

    /** Ask now unless the last answer is only seconds old (menu opened, window back). */
    refreshResearchStateSoon(): void {
        const ctx = this.researchSyncLink();
        const rt = ctx ? runtime.get(ctx.link.id) : undefined;
        if (rt && Date.now() - rt.checkedAt < RECHECK_MS) return;
        void this.pollResearchBridge();
    },

    /** The research is looked at again on a phone: asked now when parts of its status were left, else at the usual pace. */
    researchPollLookedAt(): void {
        if (!this.liveOnPhone()) return;
        if (!pollRested) { this.scheduleResearchPoll(true); return; }
        pollRested = false;
        void this.pollResearchBridge();
    },

    /** Schedule the next ask; `onlySooner`: only when that comes sooner than the one already scheduled. */
    scheduleResearchPoll(onlySooner = false): void {
        const ctx = this.researchSyncLink();
        const waiting = ctx?.link.sent?.state === 'pending';
        const rt = ctx ? runtime.get(ctx.link.id) : undefined;
        // Down with changes the research lacks (sent by hand or by itself): look again soon.
        const downWithChanges = !!ctx && !!rt && !rt.up && this.researchSyncCapable(ctx.link.id)
            && (() => {
                const fps = this.researchSyncFingerprints(ctx.treeId, ctx.link);
                return (!fps.matchesBase && fps.current !== ctx.link.sent?.fingerprint) || this.researchUntold(ctx.treeId, ctx.link, DataManager.getData());
            })();
        const busy = rt?.busyUntil && rt.busyUntil > Date.now() ? Math.max(1000, rt.busyUntil - Date.now()) : 0;
        const delay = busy || (downWithChanges ? POLL_DOWN_MS : waiting ? POLL_PENDING_MS : this.liveRests() ? POLL_RESTS_MS : POLL_MS);
        if (onlySooner && pollTimer && pollDueAt <= Date.now() + delay) return;
        if (pollTimer) clearTimeout(pollTimer);
        pollDueAt = Date.now() + delay;
        pollTimer = setTimeout(() => {
            pollTimer = null;
            if (visible()) void this.pollResearchBridge();
            else this.scheduleResearchPoll();
        }, delay);
    },

    /** The research's mode as first seen is remembered quietly; a later switch is said once. */
    researchNoteMode(treeId: TreeId): void {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || !this.researchSyncCapable(link.id)) return;
        const mode = this.researchModeOf(link.id, link);
        const st = researchAutoState(treeId);
        if (!st.modeSeen) patchResearchAutoState(treeId, { modeSeen: mode, modeNoticed: mode });
        else {
            // The mode noticed last (kept before: the one seen, or the one already dated): each
            // switch since dates the line anew (the last switch, A1), by the bridge's own date when it says.
            const noticed = st.modeNoticed ?? (st.modeSince ? mode : st.modeSeen);
            if (noticed !== mode) {
                const said = (runtime.get(link.id)?.status?.accepts ?? storedResearchBridge(link.id)?.accepts)?.modeSince;
                patchResearchAutoState(treeId, { modeSince: said || new Date().toISOString(), modeNoticed: mode });
            } else if (st.modeNoticed !== mode) patchResearchAutoState(treeId, { modeNoticed: mode });
        }
        // An archive: the tasks it listed with an agent are not the user's any more.
        if (mode === 'archive') forgetResearchWaitingItems(link.id);
    },

    /**
     * A send that went as the page was left (its answer never came back): the
     * research's record of sends has it — this tree's last send now, settled
     * as any waiting one (written, nothing new, discarded); never sent again.
     * Not there (the bridge was not running, or it does not list its sends):
     * the changes wait and go as usual. Asked once (audit 017 a-D1).
     */
    researchSettleLeftSend(treeId: TreeId, status: LiveStatus): void {
        const left = researchAutoState(treeId).leftSend;
        if (!left) return;
        patchResearchAutoState(treeId, { leftSend: undefined });
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || !status.sends || link.id !== status.treeId) return;
        // A send of this tree after it (another window): that one stands.
        if (link.sent && Date.parse(link.sent.at) > Date.parse(left.at)) return;
        const since = Date.parse(left.at) - LEFT_SEND_SKEW_MS;
        const rec = status.sends.find(r => (r.tree === treeId || r.tree === link.id) && r.sent === left.fingerprint
            && r.state !== 'replaced' && Date.parse(r.at) >= since);
        if (!rec) return;
        TreeManager.patchResearchLink(treeId, { refused: undefined,
            sent: { fingerprint: left.fingerprint, at: left.at, changes: rec.changes, head: left.head, intake: rec.intake, state: 'pending',
                ...researchSendAfter(link, left.fingerprint),
                ...(left.ownBase ? { ownBase: true } : {}), ...(left.titles ? { titles: true as const } : {}) } });
        patchResearchAutoState(treeId, { lastCopy: { intake: rec.intake, base: link.head ?? '', ...(left.version ? { version: left.version } : {}) } });
        if (DataManager.getCurrentTreeId() === treeId && this.researchSyncFingerprints(treeId, link).current === left.fingerprint) {
            TreeManager.patchResearchLink(treeId, { sentSources: sourceReadings(DataManager.getData()) });
            patchResearchAutoState(treeId, { edits: undefined, unsentSince: undefined, toldRefused: undefined });
            DataManager.noteLineNamesSent(treeId, DataManager.getData());
            // What is open here is that very copy.
            void TreeManager.noteDataCopy(treeId, rec.intake);
        }
        autoDue.delete(treeId);
    },

    /**
     * A device's send whose answer did not come (157 N4): the research is asked what became of it, never said to
     * have failed while it may be written there. `there`: the research has it (written, or being written: settled as
     * any waiting send); `missing`: it answers and has none; `unsure`: it does not answer — the send stays
     * remembered, the next answer settles it.
     */
    async askLeftSend(treeId: TreeId, researchId: string, left: NonNullable<ResearchAutoState['leftSend']>, again?: string): Promise<'there' | 'missing' | 'unsure'> {
        let missing = 0;
        const until = Date.now() + LEFT_SEND_ASKING_MS;
        for (const wait of LEFT_SEND_ASKS_MS) {
            if (Date.now() >= until) break;
            if (wait) await new Promise(resolve => setTimeout(resolve, wait));
            if (!again) patchResearchAutoState(treeId, { leftSend: left });
            const askedAt = Date.now();
            const status = await this.askResearchBridge(researchId, BRIDGE_ANSWER_MS);
            // Only what the research said to this ask (a slow one's last status is older than the send).
            if (!status?.sends || (runtime.get(researchId)?.checkedAt ?? 0) < askedAt) continue;
            if (again ? !!status.sends.find(r => r.intake === again)?.again : this.researchTakeLeftSend(treeId, status, left)) {
                if (again) this.researchNoteWrittenAgain(treeId, status);
                else await this.settleResearchSend(treeId, status);
                return 'there';
            }
            if (++missing >= LEFT_SEND_MISSING) {
                patchResearchAutoState(treeId, { leftSend: undefined });
                return 'missing';
            }
        }
        return 'unsure';
    },

    /** The send left without an answer settled from this status; true: the research has it. */
    researchTakeLeftSend(treeId: TreeId, status: LiveStatus, left: NonNullable<ResearchAutoState['leftSend']>): boolean {
        // (A look of the page meanwhile may have settled it already.)
        this.researchSettleLeftSend(treeId, status);
        const sent = TreeManager.getTreeMetadata(treeId)?.research?.sent;
        return !!sent && sent.at === left.at && sent.fingerprint === left.fingerprint;
    },

    /** A send waiting in the research (its inbox, or still being written): written, discarded, or still there. */
    async settleResearchSend(treeId: TreeId, status: LiveStatus): Promise<void> {
        // The sources deleted here that a written send of this tree retracted (spec 117 §4; under review: once confirmed there).
        const retracted = (status.sends ?? []).filter(r => r.state === 'written' && r.tree === treeId).flatMap(r => r.retracted ?? []);
        if (retracted.length) forgetDeletedSources(treeId, retracted);
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        const sent = link?.sent;
        if (!link || !sent || sent.state !== 'pending') return;
        // "Send, then load" waits a day at most.
        if (sent.thenLoad && Date.now() - Date.parse(sent.at) > THEN_LOAD_MAX_AGE_MS) {
            TreeManager.patchResearchLink(treeId, { sent: { ...sent, thenLoad: false } });
        }
        let fate = pendingSendFate(sent, treeId, link.id, status);
        if (fate === null) return;
        const mine = DataManager.getCurrentTreeId() === treeId && !link.copy;
        // The research lists its sends and has none of this one (the research stopped before it took it in): it
        // goes once more, as it would have gone (1216) — the research never had it, nothing is written twice.
        if (fate.unknown) {
            const mark = sent.intake || sent.at;
            if (mine && !unknownSentAgain.has(mark)) {
                unknownSentAgain.add(mark);
                void this.postResearchSend(treeId, { auto: true, again: true, ...(sent.thenLoad ? { thenLoad: true } : {}) });
                return;
            }
            // Gone once more already (or not this window's): still waiting, never "discarded" without the research
            // saying so (1216); a send left stuck goes again below.
            fate = { ...fate, state: 'pending', unknown: false };
        }
        if (fate.state === 'pending') {
            // Stuck: the research is not trying it again (no tries said) and
            // it has been a while — send again (a send is idempotent). Counted from
            // when the research runs again, if it did not in this page: it first writes
            // what it took before it stopped (1216).
            const age = Date.now() - Math.max(Date.parse(sent.at), bridgeBackAt.get(link.id) ?? 0);
            if (!fate.tries && age > STUCK_PENDING_MS && mine) {
                void this.postResearchSend(treeId, { auto: true, again: true });
            }
            return;
        }
        const closed: ResearchSend = {
            ...sent, state: fate.state, closedAt: fate.at || new Date().toISOString(),
            // A discard keeps the user's own words from the research; a failed write's reason is said in its toast only.
            ...(fate.reason && !fate.failed ? { reason: fate.reason } : {}),
            ...(fate.nothing ? { changes: 0 } : {}),
            ...(fate.failed ? { failed: true } : {}),
            ...(fate.inherited ? { inherited: true } : {}),
            // The research's version with this write in it: its own, not "a newer version" to load.
            ...(fate.state === 'written' && sent.ownBase && status.head && status.head !== sent.head ? { replyHead: status.head } : {}),
        };
        delete closed.writing;
        delete closed.files;
        TreeManager.patchResearchLink(treeId, { sent: closed,
            // Written with the titles: the research has them now (B18-1).
            ...(fate.state === 'written' && sent.titles ? { titlesIn: sent.intake || sent.at } : {}) });
        const s = strings.sync;
        if (fate.state === 'discarded') {
            if (!sent.noticed) {
                TreeManager.patchResearchLink(treeId, { sent: { ...closed, noticed: true } });
                // A failed write says why: in the app's words by the research's code, else its own sentence (1216).
                const failedWhy = fate.failed ? syncRefusalReason(fate.reasonCode ?? '', s.refusedCodes) || fate.reason : '';
                this.showToast(fate.failed ? s.failedToast(when(sent.at), failedWhy) : s.rejectedToast(when(sent.at), fate.reason), Infinity, {
                    closable: true,
                    action: { label: s.sendAgain, run: () => { void this.researchSendTree(treeId); } },
                });
            }
            return;
        }
        // What it did not write, as its record says (`sync.notWritten.codes`, V5): kept as a send's answer keeps
        // it — the block of the send and "What was written" show it (R15) —, without a toast.
        const rec = status.features?.includes(SYNC_NW_CODES_FEATURE) && !fate.inherited
            ? status.sends?.find(r => r.intake === sent.intake && (r.state === 'written' || r.state === 'nothing')) : undefined;
        const recNw = rec ? sendRecordNotWritten(rec, !!status.features?.includes(SYNC_REMOVED_FEATURE)) : null;
        // What went away there as deleted here, and what the research asks about before it does (`sync.deleted`).
        const deletedOn = !!status.features?.includes(SYNC_DELETED_FEATURE);
        const deletedRec = deletedOn && !fate.inherited ? status.sends?.find(r => r.intake === sent.intake && (r.state === 'written' || r.state === 'nothing')) : undefined;
        const deletedSaid = deletedRec ? deletedSaidOf(deletedRec, closed.closedAt!, sent.fingerprint) : null;
        if (deletedRec) patchResearchAutoState(treeId, { deletedSaid: deletedSaidKept(researchAutoState(treeId).deletedSaid, deletedSaid, deletedRec.state === 'nothing') });
        // The one question about the people the file did not have (`waiting.missing`): among what it counted, nothing written.
        const missing = fate.inherited ? undefined : status.sends?.find(r => r.intake === sent.intake && (r.state === 'written' || r.state === 'nothing'))?.missing;
        const askedN = (deletedSaid?.asks.length ?? 0) + (missing ? 1 : 0);
        if (recNw) {
            this.researchKeepNotWritten(treeId, { at: closed.closedAt!, fingerprint: sent.fingerprint,
                written: fate.nothing ? 0 : Math.max(0, (rec!.changes ?? closed.changes ?? 0) - askedN), items: recNw.items, unexplained: recNw.unexplained, codes: true },
            DataManager.getCurrentTreeId() === treeId ? DataManager.getData() : null);
        } else if (deletedRec && rec && (rec.state !== 'nothing' || researchAutoState(treeId).notWritten?.fingerprint !== sent.fingerprint)) {
            patchResearchAutoState(treeId, { notWritten: undefined });
            closeNotWrittenToast(treeId);
        }
        // The files it carried: told, or not taken without a reason (1223).
        const saidWhy = !!recNw?.items.length || !!deletedSaid?.waiting.length || !!deletedSaid?.kept.length || !!missing;
        if (!fate.inherited && (!fate.nothing || !saidWhy)) {
            const filesRec = rec ?? deletedRec;
            patchResearchAutoState(treeId, { filesLeft: filesLeftAfterSend(researchAutoState(treeId).filesLeft, sent.files ?? [], { nothing: !!fate.nothing, files: (filesRec?.mediaCount ?? 0) > 0,
                offUnsaid: !saidWhy && noFileTakenOff(filesRec?.media ?? [], filesRec?.mediaCount ?? 0) }) });
        }
        if (!fate.nothing) {
            patchResearchAutoState(treeId, { lastWritten: { at: closed.closedAt!, changes: writtenOf(closed.changes, askedN), conflicts: 0,
                ...(closed.intake ? { intake: closed.intake } : {}), fingerprint: closed.fingerprint } });
            // What it wrote of the tree's own files, as its record says (spec 108 K2.6, a research with `media.app`).
            const mediaRec = fate.inherited ? undefined : status.sends?.find(r => r.intake === sent.intake && r.state === 'written');
            this.researchNoteWritten(treeId, sent.fingerprint, closed.closedAt!, undefined,
                { items: mediaRec?.media ?? [], count: mediaRec?.mediaCount ?? 0 }, mediaRec?.retracted ?? []);
        } else if (!fate.inherited) {
            this.researchNoteTookNothing(treeId, sent.fingerprint);
        }
        // Written: "Send, then load" loads the version that has the changes now — not one that left
        // conflicts (it holds the research's values in place of the user's): told, it waits for the user.
        const leftConflicts = (fate.conflicts ?? 0) > 0;
        if (leftConflicts) TreeManager.patchResearchLink(treeId, { sent: { ...closed, conflicts: fate.conflicts! } });
        // Nor one that asks whether many people go: its version would bring them back here unasked.
        if (sent.thenLoad && !leftConflicts && !missing && DataManager.getCurrentTreeId() === treeId) {
            const fps = this.researchSyncFingerprints(treeId, link);
            // The images that came since it went are the research's own: still the state sent.
            this.researchSettleImages(treeId);
            const now = TreeManager.getTreeMetadata(treeId)?.research?.sent;
            if (fps.current === sent.fingerprint || (now?.state === 'written' && fps.current === now.fingerprint)) await this.researchLoadNewer({ afterSend: true });
            else await this.researchLoadNewer();
            return;
        }
        // A write that took longer (202), or one that left conflicts: its result now, as the reply would have said it.
        if (sent.writing || leftConflicts || missing) {
            await this.researchAfterWrite(treeId, closed, withMissingAsk(withAsksApart(
                fate.conflicts !== undefined ? { conflicts: fate.conflicts ?? null, refs: fate.conflictPersons ?? [] } : undefined, deletedRec?.asks), missing));
        }
    },

    /**
     * The last write of the tree was seen (its list opened, the menu showing it closed): no news any more,
     * also what it did not write ("Written N, not written M" goes neutral, no dot on the Research button).
     */
    researchNoteWrittenSeen(treeId: TreeId): void {
        const st = researchAutoState(treeId);
        const patch: Partial<ResearchAutoState> = {};
        if (st.lastWritten && st.writtenSeen !== researchWriteKey(st.lastWritten)) patch.writtenSeen = researchWriteKey(st.lastWritten);
        if (st.notWritten && !st.notWritten.seen) patch.notWritten = { ...st.notWritten, seen: true };
        if (Object.keys(patch).length) patchResearchAutoState(treeId, patch);
    },

    /** When a send of this tree went, by the research's mark: its record there, else this app's own. */
    researchSendTime(treeId: TreeId, link: ResearchLink, intake: string): string {
        if (!intake) return '';
        const rec = runtime.get(link.id)?.status?.sends?.find(r => r.intake === intake);
        if (rec?.at) return rec.at;
        if (link.sent?.intake === intake) return link.sent.at;
        const lw = researchAutoState(treeId).lastWritten;
        return lw?.intake === intake ? lw.at : '';
    },

    /**
     * The research took a written send back (`strom sync undo`): the changes
     * are here and not there any more, told once. Nothing goes by itself until
     * the user decides — Send again (theirs again) or load the research's
     * version (the undo kept, asked): any copy sent meanwhile would carry what
     * was taken back and write it there again (finding 43). Edits since wait.
     */
    researchNoteUndone(treeId: TreeId, status: LiveStatus): void {
        const lw = researchAutoState(treeId).lastWritten;
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || !status.sends) return;
        const rec = lw?.intake ? status.sends.find(r => r.intake === lw.intake) : undefined;
        if (!lw?.intake || rec?.state !== 'undone' || rec.again) {
            this.researchNoteOlderUndone(treeId, link, status);
            return;
        }
        // The state now stands for the send taken back (the version loaded after the write is that state,
        // its ids from the research); edited since, the written state does, and the edits go again.
        const fps = this.researchSyncFingerprints(treeId, link);
        const fingerprint = fps.matchesBase || !lw.fingerprint ? fps.current : lw.fingerprint;
        TreeManager.patchResearchLink(treeId, {
            // No base any more: an update from the research asks first.
            fingerprint: '',
            sent: { fingerprint, at: lw.at, changes: lw.changes, head: '', state: 'undone', closedAt: rec.decidedAt || new Date().toISOString(),
                intake: lw.intake, noticed: true },
        });
        patchResearchAutoState(treeId, { lastWritten: undefined });
        fpCache = null;
        const s = strings.sync;
        // Not this tree's own: never offered again, its version loads instead (1115).
        const after = TreeManager.getTreeMetadata(treeId)?.research;
        const foreign = !!after && this.researchUndoneForeign(treeId, after);
        this.showToast(s.undoneToast(when(lw.at)), Infinity, {
            closable: true,
            action: foreign
                ? this.researchAcceptUndoAction()
                : { label: s.sendAgain, run: () => { void this.researchSendTree(treeId, { undoAgain: true }); } },
        });
    },

    /**
     * A send of this tree the research took back that this app was not told of
     * as it happened (taken back before this page, or not the last write): in
     * sight like any other, with its own Send again — unless the research's
     * version was loaded after it (the undo kept), or it was written again.
     */
    researchNoteOlderUndone(treeId: TreeId, link: ResearchLink, status: LiveStatus): void {
        if (link.sent?.state === 'undone' || link.sent?.state === 'pending' || link.copy) return;
        const open = openUndone(status.sends, tree => tree === treeId || tree === link.id, researchAutoState(treeId).resent ?? [], link.syncedAt);
        const rec = open[0];
        if (!rec) return;
        TreeManager.patchResearchLink(treeId, {
            fingerprint: '',
            sent: { fingerprint: link.sent?.fingerprint ?? '', at: rec.at || new Date().toISOString(), changes: rec.changes, head: '',
                state: 'undone', closedAt: rec.decidedAt || new Date().toISOString(), intake: rec.intake, noticed: true },
        });
        fpCache = null;
        this.refreshResearchSyncUi();
    },

    /**
     * The send shown as taken back was written again since (`again` in its
     * record: Send again from another window, or in the research): not taken
     * back any more (finding B). Its changes are there again; what was edited
     * since goes as usual.
     */
    researchNoteWrittenAgain(treeId: TreeId, status: LiveStatus): void {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        const sent = link?.sent;
        if (!link || sent?.state !== 'undone' || !sent.intake || !status.sends) return;
        const rec = status.sends.find(r => r.intake === sent.intake);
        if (!rec?.again) return;
        // A send taken back before it is an older state: never offered (R3 of the rc.49 round).
        const next = nextUndone(status.sends, tree => tree === treeId || tree === link.id, [...(researchAutoState(treeId).resent ?? []), sent.intake]);
        TreeManager.patchResearchLink(treeId, { sent: next
            ? { ...sent, at: next.at || sent.at, intake: next.intake, closedAt: next.decidedAt || sent.closedAt, takenBack: undefined }
            : { ...sent, state: 'written', closedAt: rec.decidedAt || new Date().toISOString(), takenBack: undefined } });
        fpCache = null;
        this.refreshResearchSyncUi();
        this.researchAutoArm();
    },

    /**
     * The research's main person is another one than the tree's first person,
     * though its version is the one here (it works the person out, no new head
     * comes): taken without a question while the tree is in sync, as with
     * Load the new version (researchTakeSameVersion). The order of people
     * alone changes and the tie with it, so nothing waits to be sent; a
     * default person set here stays. An edit in a dialog now: at the next ask.
     */
    researchTakeMainPerson(treeId: TreeId, status: LiveStatus): void {
        if (!status.mainPerson || DataManager.getCurrentTreeId() !== treeId || DataManager.isEditSessionActive()) return;
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link?.fingerprint || link.id !== status.treeId || !status.head || link.head !== status.head) return;
        const persons = personsWithMainFirst(DataManager.getData(), status.mainPerson);
        if (!persons || !['inSync', 'written'].includes(this.currentResearchSyncState().core)) return;
        if (!this.researchSyncFingerprints(treeId, link).matchesBase || this.researchUntold(treeId, link, DataManager.getData())) return;
        if (!DataManager.takePersonOrder(treeId, { ...DataManager.getData(), persons })) return;
        TreeManager.patchResearchLink(treeId, { fingerprint: contentFingerprint(DataManager.getData()) });
        this.researchKeepCopy(treeId, DataManager.getData());
        fpCache = null;
    },

    /**
     * Conflicts a write left, decided in the research since (V-E): its record
     * says none is open any more, and no other send of this tree it keeps has
     * one open — no "1 conflict to decide" here; its version still loads when asked.
     */
    researchNoteConflictsSettled(treeId: TreeId, status: LiveStatus): void {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        const sent = link?.sent;
        if (!link || !sent || sent.state !== 'written' || !sent.intake || !status.sends) return;
        const st = researchAutoState(treeId);
        const shown = (sent.conflicts ?? 0) > 0 || (st.lastWritten?.conflicts ?? 0) > 0 || !!st.held;
        if (!shown) return;
        const rec = status.sends.find(r => r.intake === sent.intake);
        if (!rec || rec.conflicts !== 0) return;
        if (this.researchUnloadedSends(treeId, link).some(r => (r.conflicts ?? 0) > 0)) return;
        TreeManager.patchResearchLink(treeId, { sent: { ...sent, conflicts: undefined } });
        // The conflicts it named are decided there: the cards stop showing them until its version is loaded.
        const ids = [...new Set([...(st.lastWritten?.conflictIds ?? []), ...(st.deletedSaid?.asks ?? []).map(a => a.id), ...(st.settledConflicts?.base === (link.head ?? '') ? st.settledConflicts.ids : [])])];
        patchResearchAutoState(treeId, {
            held: undefined,
            ...(ids.length ? { settledConflicts: { ...(st.settledConflicts?.base === (link.head ?? '') ? st.settledConflicts : {}), base: link.head ?? '', ids } } : {}),
            ...(st.lastWritten ? { lastWritten: { ...st.lastWritten, conflicts: 0, persons: undefined, conflictIds: undefined } } : {}),
        });
        fpCache = null;
        // The cards' conflict badges follow.
        if (DataManager.getCurrentTreeId() === treeId) TreeRenderer.render();
    },

    /**
     * The questions held here — the last write's, those about what was deleted, those of the version loaded or
     * read — that the research no longer lists (conflictsGoneThere): off the list, the counts and the persons'
     * cards. Only by an answer newer than all of them (`askedAt`: when the research was asked).
     */
    async researchNoteConflictsGone(treeId: TreeId, status: LiveStatus, askedAt: number): Promise<void> {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || DataManager.getCurrentTreeId() !== treeId || (runtime.get(link.id)?.checkedAt ?? 0) < askedAt) return;
        const st = researchAutoState(treeId);
        if ([link.syncedAt, st.lastWritten?.at, st.deletedSaid?.at].some(at => !!at && Date.parse(at) > askedAt)) return;
        // A version read and not loaded says its own questions, when it is the one the research has now.
        const held = this.researchHeld(treeId);
        if (held && status.head && held.head !== status.head) return;
        const settled = this.researchSettledConflicts(treeId);
        const ids = [...(st.lastWritten?.conflictIds ?? []), ...(st.deletedSaid?.asks ?? []).map(a => a.id)];
        for (const c of this.researchOpenConflicts(treeId)) if (c.take) ids.push(c.id);
        const gone = conflictsGoneThere(ids.filter(id => !settled?.has(id)), status);
        // One missing in an answer before and listed again: open, as it was.
        const known = settled ? st.settledConflicts! : null;
        const back = (known?.gone ?? []).filter(id => status.waiting.some(w => w.kind === 'conflict' && w.id === id));
        if (!gone.length && !back.length) return;
        if (known && back.length) {
            const left = (list: readonly string[]): string[] => list.filter(id => !back.includes(id));
            patchResearchAutoState(treeId, { settledConflicts: { base: known.base, ids: left(known.ids), gone: left(known.gone!) } });
        }
        await this.researchConflictSettle(treeId, ...gone);
        const now = researchAutoState(treeId).settledConflicts;
        if (now && gone.length) patchResearchAutoState(treeId, { settledConflicts: { ...now, gone: [...new Set([...(now.gone ?? []), ...gone])] } });
        // "What the research knows" open: their cards go too.
        this.refreshResearchConflictCards();
    },

    // ==================== SENDING BY ITSELF ====================

    /** The user edited a tree: count it, and the quiet time starts again. */
    researchNoteUserChange(treeId: TreeId): void {
        if (quietLoading) return;
        // "Restore the state before loading" stands until the next edit of the tree (O2, V-H): never offered
        // again, not even when an undo brings the tree back to what was loaded.
        if (researchAutoState(treeId).loadBackup) patchResearchAutoState(treeId, { loadBackup: undefined });
        // Following the research: the one edit open is a list of people (N2), which the research never gets —
        // nothing waits to be sent and nothing goes.
        if (DataManager.getCurrentTreeId() === treeId && DataManager.isLiveFollowing()) return;
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        // A copy: nothing waits for a research it does not own (spec 139 K5.1).
        if (!link || !TreeManager.canSendToResearch(treeId) || !this.researchSyncCapable(link.id)) return;
        fpCache = null;
        const st = researchAutoState(treeId);
        patchResearchAutoState(treeId, {
            edits: (st.edits ?? 0) + 1,
            ...(st.unsentSince ? {} : { unsentSince: new Date().toISOString() }),
        });
        autoDue.delete(treeId);
        // The bridge not answering and now changes wait for it: look for it sooner.
        if (DataManager.getCurrentTreeId() === treeId && !runtime.get(link.id)?.up) this.scheduleResearchPoll(true);
        if (DataManager.getCurrentTreeId() === treeId && this.researchAutoOn(link) && !this.researchHoldsForUndo(link)) this.scheduleResearchAutoSend(treeId);
    },

    /** A send on its way (any tree): resolves once it is answered, or after `maxMs` (true: none on its way any more). */
    async researchSendSettled(maxMs: number, signal?: AbortSignal): Promise<boolean> {
        const until = Date.now() + maxMs;
        while (sendingTree && Date.now() < until && !signal?.aborted) await new Promise(resolve => setTimeout(resolve, 100));
        return !sendingTree;
    },

    /**
     * Before the open tree is left (spec 011): what it has that the research
     * lacks goes now, if it goes by itself, and the switch waits for the
     * answer (at most `maxMs`). A bridge known not to answer is not waited
     * for: those changes wait for it, kept in the tree. `onWait` is told when
     * it really waits (a send on its way, or one started now); `signal` stops
     * the waiting (the send goes on). The outcome: 'none' nothing waited for,
     * 'sent' answered (or failed: the changes stay in the tree), 'timeout'
     * not answered within `maxMs`, 'cancelled' the waiting stopped.
     */
    async researchSendOpenTreeNow(maxMs: number, opts: { signal?: AbortSignal; onWait?: () => void } = {}): Promise<SendBeforeLeave> {
        const treeId = DataManager.getCurrentTreeId();
        if (treeId) this.researchSettleImages(treeId);
        const link = treeId ? TreeManager.getTreeMetadata(treeId)?.research : undefined;
        if (!treeId || !link || !this.researchAutoOn(link) || link.refused || this.researchBridgeKnownDown(link.id)) return 'none';
        const { signal } = opts;
        const until = Date.now() + maxMs;
        let waited = false;
        if (sendingTree) {
            waited = true;
            opts.onWait?.();
            const settled = await this.researchSendSettled(maxMs, signal);
            if (signal?.aborted) return 'cancelled';
            if (!settled) return 'timeout';
        }
        if (DataManager.getCurrentTreeId() !== treeId) return waited ? 'sent' : 'none';
        const fps = this.researchSyncFingerprints(treeId, link);
        if ((fps.matchesBase || fps.current === link.sent?.fingerprint) && !this.researchUntold(treeId, link, DataManager.getData())) return waited ? 'sent' : 'none';
        if (autoTimerTree === treeId) this.clearResearchAutoTimer();
        if (!waited) opts.onWait?.();
        const left = Math.max(0, until - Date.now());
        let timer: ReturnType<typeof setTimeout> | null = null;
        const stop = new Promise<'timeout' | 'cancelled'>(resolve => {
            timer = setTimeout(() => resolve('timeout'), left);
            signal?.addEventListener('abort', () => resolve('cancelled'), { once: true });
        });
        const first = await Promise.race([this.researchAutoSend(treeId, 'switch').then(() => 'sent' as const, (err: unknown) => { rethrowNotWhole(err); return 'sent' as const; }), stop]);
        if (timer) clearTimeout(timer);
        return first;
    },

    /** The open tree changed: the one left goes now (its quiet time would never end), the new one is watched. */
    researchNoteTreeSwitch(): void {
        const current = DataManager.getCurrentTreeId();
        if (current === lastActiveTree) return;
        const left = lastActiveTree;
        lastActiveTree = current;
        if (autoTimerTree === left) this.clearResearchAutoTimer();
        if (left) {
            const link = TreeManager.getTreeMetadata(left)?.research;
            if (this.researchAutoOn(link)) void this.researchAutoSend(left, 'switch');
        }
        this.researchAutoArm();
    },

    /** The open tree has changes that go by themselves and no timer runs: start the quiet time. */
    researchAutoArm(): void {
        const ctx = this.researchSyncLink();
        if (!ctx || !this.researchAutoOn(ctx.link) || autoTimerTree === ctx.treeId || autoDue.has(ctx.treeId)) return;
        if (this.researchHoldsForUndo(ctx.link)) return;
        this.researchSettleImages(ctx.treeId);
        const link = TreeManager.getTreeMetadata(ctx.treeId)?.research ?? ctx.link;
        const fps = this.researchSyncFingerprints(ctx.treeId, link);
        if ((fps.matchesBase || fps.current === link.sent?.fingerprint) && !this.researchUntold(ctx.treeId, link, DataManager.getData())) return;
        this.scheduleResearchAutoSend(ctx.treeId);
    },

    scheduleResearchAutoSend(treeId: TreeId, delay = AUTO_QUIET_MS): void {
        this.clearResearchAutoTimer();
        autoTimerTree = treeId;
        autoDueAt = Date.now() + delay;
        autoTimer = setTimeout(() => {
            autoTimer = null;
            autoTimerTree = null;
            autoDueAt = 0;
            void this.researchAutoSend(treeId, 'quiet');
        }, delay);
    },

    /** How many changes of the open tree wait (as its Send button counts them; 0 = not known). */
    researchChangesWaitingCount(treeId: TreeId): number {
        const n = this.researchChangesCount();
        return (n ? n.persons + n.other : 0) || (researchAutoState(treeId).edits ?? 0);
    },

    /**
     * Changes waiting for a research that is not running (or not confirmed running since the start):
     * how many, as the quiet mark shows them beside it and the More tab on narrow windows (audit 017 a-D6).
     * 0 when the state is any other.
     */
    researchRestingWaitingCount(): number {
        const ctx = this.researchSyncLink();
        if (!ctx || safariBrowser()) return 0;
        const core = this.currentResearchSyncState().core;
        const resting = this.researchAutoOn(ctx.link)
            ? core === 'autoWaiting' && !runtime.get(ctx.link.id)?.up
            : core === 'unsentBridgeDown' && researchSendMode(ctx.link) !== 'off';
        return resting ? this.researchChangesWaitingCount(ctx.treeId) : 0;
    },

    /** "16:57": when the open tree's quiet time ends and its changes go ('' = no timer runs for it). */
    researchAutoDueClock(treeId: TreeId | null | undefined): string {
        return treeId && autoTimerTree === treeId && autoDueAt > 0 ? when(new Date(autoDueAt).toISOString()) : '';
    },

    clearResearchAutoTimer(): void {
        if (autoTimer) clearTimeout(autoTimer);
        autoTimer = null;
        autoTimerTree = null;
        autoDueAt = 0;
    },

    /** Leaving the page (hidden): the open tree's changes go now, the request outliving the page when small. */
    async researchAutoLeave(): Promise<void> {
        const ctx = this.researchSyncLink();
        // A switch reading another tree: the changes wait (sent with the switch's own send or the next time).
        if (!ctx || !this.researchAutoOn(ctx.link) || DataManager.isSwitchingTree()) return;
        this.clearResearchAutoTimer();
        await this.researchAutoSend(ctx.treeId, 'leave');
    },

    /**
     * Send a tree's changes by themselves, when everything allows it: the
     * tree sends by itself, the research did not stop it (a refusal), the
     * state is not the one sent or discarded already, nothing else is on its
     * way, and the bridge answers. The bridge not there: nothing is opened,
     * the changes wait ("not running") and go when it answers again.
     */
    async researchAutoSend(treeId: TreeId, why: 'quiet' | 'switch' | 'leave' | 'bridge' | 'newer' | 'media'): Promise<void> {
        this.researchSettleImages(treeId);
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || !TreeManager.canSendToResearch(treeId) || !this.researchAutoOn(link) || link.refused) return;
        // A tree in view mode sends nothing (spec 153 K1.3), its changes wait until it is edited again.
        if (TreeManager.isViewModeTree(treeId)) return;
        // A send taken back and a research that would write it again from a copy: the user decides first
        // (Send again, or the research's version), never a copy by itself (finding 43).
        if (this.researchHoldsForUndo(link)) return;
        if (sendingTree) {
            // One at a time: the open tree tries again after the quiet time.
            if (sendingTree !== treeId && DataManager.getCurrentTreeId() === treeId) this.scheduleResearchAutoSend(treeId);
            return;
        }
        // While a switch reads this tree to open it, it does not go: its changes wait for the next answer
        // of the bridge once it is open. Any other tree goes as ever — the open one with its own data
        // (getDataFor), another read from storage — so the tree left, sent as the switch starts, is not
        // held back by a switch that follows at once.
        if (DataManager.isSwitchingTo(treeId)) {
            autoDue.add(treeId);
            return;
        }
        const active = DataManager.getCurrentTreeId() === treeId;
        if (active && (DataManager.isTreeLocked() || DataManager.isReadOnly())) return;
        const data = active ? DataManager.getDataFor(treeId) : await readTree(treeId);
        if (!data) return;
        const fps = active ? this.researchSyncFingerprints(treeId, link) : fingerprintsOf(data, link);
        // Nothing the research lacks: its version, the state sent, or the state it discarded (sent again only after an edit) —
        // unless the tree's files have not reached its archive yet (spec 108 K2.7).
        if ((fps.matchesBase || fps.current === link.sent?.fingerprint) && !this.researchMediaFirstDue(treeId, link, data)) {
            autoDue.delete(treeId);
            return;
        }
        // Leaving the page: the send goes at once, without asking the bridge first — the page ends before
        // an answer (audit 017 a-D1). A bridge not there turns the request down and the changes wait here
        // as ever. Not to one known to turn this app down, or stuck: asked as usual.
        const rt = runtime.get(link.id);
        const leaving = why === 'leave' && active && !(rt && !rt.up && rt.why);
        const up = leaving || this.researchBridgeFresh(link.id) || !!await this.askResearchBridge(link.id, PING_TIMEOUT_MS);
        if (!up) {
            autoDue.add(treeId);
            this.refreshResearchSyncUi();
            return;
        }
        // Its status says nothing would be written (sealed elsewhere, files not downloaded): the changes wait,
        // said in the state, and go after the first answer that no longer says so (017 U7).
        if (this.researchWriteHeldNow(link.id)) {
            autoDue.add(treeId);
            this.refreshResearchSyncUi();
            return;
        }
        // The research newer: its version stays "newer" after the write, loaded only when the user asks.
        await this.postResearchSend(treeId, { auto: true, keepalive: why === 'leave' });
    },

    /**
     * Following stopped by the user: "How should changes go to the research?" comes now, not at the next
     * answer of the bridge (063 U3 A7) — under the same conditions (its research running and taking sends,
     * asked once). The bridge not heard from yet: it is asked now, and its answer asks.
     */
    researchAskSendModeAfterFollow(): void {
        const ctx = this.researchSyncLink();
        if (!ctx) return;
        if (runtime.get(ctx.link.id)?.up && this.researchSyncCapable(ctx.link.id)) this.maybeAskResearchSendMode(ctx.treeId);
        else void this.pollResearchBridge();
    },

    /** After an answer from the bridge: what waited for it goes now (the research's version loads only when asked). */
    async researchAutoCheck(): Promise<void> {
        const ctx = this.researchSyncLink();
        // A switch reading another tree: the next answer after it decides.
        if (!ctx || DataManager.isSwitchingTree()) return;
        const { treeId, link } = ctx;
        // Once per tree: how should changes go (asked while its research runs).
        if (runtime.get(link.id)?.up && this.researchSyncCapable(link.id)) this.maybeAskResearchSendMode(treeId);
        if (this.researchAutoOn(link) && this.researchBridgeFresh(link.id) && !sendingTree) {
            const kind = this.currentResearchSyncState().core;
            // Not sent, and the research has a newer version: send now (it loads after the write) — unless
            // that version is the one a write left conflicts in: it does not load after a send anyway, and
            // each edit would go at once (a new conflict each); then the quiet time as any edit.
            const conflictsLeft = (link.sent?.state === 'written' && (link.sent.conflicts ?? 0) > 0)
                || (this.researchHeld(treeId)?.takeovers.length ?? 0) > 0;
            // Edits still coming (the quiet time after one runs): they wait for it and go as one send — a research
            // that moved meanwhile (as by the commit of an original just sent from here) never sends each edit
            // on its own (1216: seven portraits added one after another went as six sends).
            const quietRuns = autoTimerTree === treeId && autoDueAt > Date.now();
            if (kind === 'unsentAndNewer' && !conflictsLeft && !quietRuns) { await this.researchAutoSend(treeId, 'newer'); return; }
            if (autoDue.has(treeId)) { await this.researchAutoSend(treeId, kind === 'unsentAndNewer' ? 'newer' : 'bridge'); return; }
            // A research that now keeps the app's files, and the tree's have not reached it (spec 108 K2.7): one write goes
            // by itself, even with nothing else to send — once on this page; a failure waits as any send (autoDue).
            if (!mediaFirstTried.has(treeId) && this.researchMediaFirstDue(treeId, link, DataManager.getDataFor(treeId))) {
                mediaFirstTried.add(treeId);
                await this.researchAutoSend(treeId, 'media');
            }
        }
    },

    /**
     * A write of this tree says it carries every file of the tree (`POST /sync?media=app`, spec 108 P4): a research
     * that keeps the app's files, and the tree holds the research's files too (images taken: the setting, its last load;
     * its last version came with the tree's files, not the file with its images in it after they could not all be had).
     */
    researchSendDeclaresMediaFor(treeId: TreeId, link: ResearchLink): boolean {
        const missed = researchAutoState(treeId).mediaMissed;
        return researchSendDeclaresMedia(this.researchStatusOf(link.id), {
            importImages: SettingsManager.isImportImages(),
            loadedWithoutImages: link.treeEtag?.images === false || (!!missed && missed.toLowerCase() === link.id.toLowerCase()),
        });
    },

    /** `data` of tree `treeId` with the files it waits for named in their places (withWaitingToSend): to compare it with a version of the research. */
    researchTreeWithWaiting(treeId: TreeId | null, data: StromData): StromData {
        const pending = treeId ? this.researchFilesWaiting(treeId, data)?.pending : undefined;
        return pending?.length ? withWaitingToSend(data, pending).data : data;
    },

    /**
     * What the tree still waits for of its files (waitingToSend); one missing that nobody took off (never stored here,
     * 1222) counts as one that cannot be named: such a send only adds, until researchRepairFiles has it.
     */
    researchFilesWaiting(treeId: TreeId, data: StromData): WaitingToSend {
        const w = waitingToSend(treeId, data, TreeManager.getTreeMetadata(treeId)?.pendingImages);
        return !w.unknown && TreeManager.researchFilesLost(treeId, data, w.pending).length ? { ...w, unknown: true } : w;
    },

    /**
     * How many files taken off here the next send leaves in the research: it only adds while others of the tree are not
     * loaded here (or cannot be named), and takes the removal once they are (1223). 0: nothing waits so.
     */
    researchRemovalsWaiting(treeId: TreeId, link: ResearchLink, data: StromData | null | undefined): number {
        const told = data ? researchAutoState(treeId).filesTold : undefined;
        const features = this.researchStatusOf(link.id)?.features;
        // A research that does not keep the tree's files is said on its own (olderMedia).
        if (!data || !told || !features?.includes(MEDIA_APP_FEATURE)) return 0;
        if (this.researchSendDeclaresMediaFor(treeId, link)) {
            const waiting = this.researchFilesWaiting(treeId, data);
            if (!waiting.unknown && (!waiting.pending.length || features.includes(SYNC_MEDIA_REF_FEATURE))) return 0;
        }
        return filesTakenOff(told, data);
    },

    /** Files of the open tree missing though nobody took them off: found in the research again, while it answers (not at every look). */
    async researchCheckFiles(treeId: TreeId, link: ResearchLink): Promise<void> {
        const data = DataManager.getDataFor(treeId);
        if (!data || !this.researchSendDeclaresMediaFor(treeId, link) || !this.researchFilesWaiting(treeId, data).unknown) return;
        if (Date.now() - (filesCheckedAt.get(treeId) ?? -Infinity) < FILES_CHECK_MS) return;
        filesCheckedAt.set(treeId, Date.now());
        if (await this.researchRepairFiles(treeId)) this.refreshResearchSyncUi();
    },

    /** Before a send: files missing here that nobody took off, looked for in the research. True when it was asked (not answered in time: the send only adds). */
    async researchFilesFirst(treeId: TreeId, link: ResearchLink, byHand: boolean): Promise<boolean> {
        const data = DataManager.getDataFor(treeId);
        if (!data || !this.researchSendDeclaresMediaFor(treeId, link) || !this.researchFilesWaiting(treeId, data).unknown
            || (!byHand && Date.now() - (filesCheckedAt.get(treeId) ?? -Infinity) < FILES_CHECK_MS)) return false;
        filesCheckedAt.set(treeId, Date.now());
        await waitAtMost(this.researchRepairFiles(treeId), FILES_CHECK_WAIT_MS);
        return true;
    },

    /** The tree's files have not reached its research's archive yet, or one added, changed or taken off was not told there (spec 108 K2.7, researchMediaFirstSendDue). */
    researchMediaFirstDue(treeId: TreeId, link: ResearchLink, data: StromData | null | undefined, byHand = false): boolean {
        if (!data) return false;
        if (this.researchUntold(treeId, link, data, byHand)) return true;
        const st = researchAutoState(treeId);
        // Files of it still on their way (or not loaded): once they are here.
        const waiting = this.researchFilesWaiting(treeId, data);
        if (waiting.unknown || waiting.pending.length) return false;
        return researchMediaFirstSendDue({ declares: this.researchSendDeclaresMediaFor(treeId, link), hasMedia: treeHasAppMedia(data),
            researchId: link.id, sentTo: st.appMediaSent });
    },

    /**
     * What of the things the fingerprint does not count a send of this tree tells its research (files-told.ts): `put`
     * what is added or changed (what every send carries and the research takes in), `off` what is missing in it, once
     * the send says that kind whole.
     */
    researchToldKinds(treeId: TreeId, link: ResearchLink): ToldKinds {
        const features = this.researchStatusOf(link.id)?.features ?? [];
        const files = features.includes(MEDIA_APP_FEATURE);
        const lists = features.includes(APP_RECORDS_FEATURE);
        const media = this.researchSendDeclaresMediaFor(treeId, link);
        // An older research only reports what is gone: beyond the files (as before) nothing is due there.
        const deleted = features.includes(SYNC_DELETED_FEATURE);
        const put: ToldKind[] = [...(files ? ['file' as const, 'text' as const] : []), 'house', ...(lists ? ['list' as const] : [])];
        const off: ToldKind[] = [...(media ? ['file' as const] : []), ...(media && deleted ? ['text' as const] : []),
            ...(deleted ? ['house' as const] : []), ...(deleted && lists ? ['list' as const] : [])];
        return { put, off };
    },

    /**
     * Something the tree's fingerprint does not count was added, changed or taken off — a file, its title, what was said
     * of a house, a list — and its research was not told: a send is due with nothing else changed. A file while others
     * are on their way (or not loaded): once they are here — or, sent by hand to a research that takes them by their
     * hash, now.
     */
    researchUntold(treeId: TreeId, link: ResearchLink, data: StromData | null | undefined, byHand = false): boolean {
        const told = data ? researchAutoState(treeId).filesTold : undefined;
        if (!data || !told) return false;
        const off = toldDifferences(told, data, this.researchToldKinds(treeId, link)).map(d => toldKind(d.key));
        if (!off.length) return false;
        if (off.some(k => k === 'house' || k === 'list')) return true;
        const waiting = this.researchFilesWaiting(treeId, data);
        if (waiting.unknown) return false;
        return !waiting.pending.length || (byHand && !!this.researchStatusOf(link.id)?.features?.includes(SYNC_MEDIA_REF_FEATURE));
    },

    // ==================== SENDING ====================

    /** Is the bridge up right now? A fresh status, else a quick ask. */
    async researchBridgeReady(researchId: string): Promise<boolean> {
        if (this.researchBridgeFresh(researchId)) return true;
        const ctx = this.researchSyncLink();
        if (ctx?.link.id === researchId) return this.pollResearchBridge({ timeout: PING_TIMEOUT_MS, reschedule: false });
        return !!await this.askResearchBridge(researchId, PING_TIMEOUT_MS);
    },

    /**
     * "Send changes" (the Send button, the menus): straight to the bridge when
     * it runs (no dialog), else the old way through the terminal. `thenLoad`:
     * load the research's new version once the send is written there.
     */
    async researchSendNow(opts: { thenLoad?: boolean; treeId?: TreeId; undoAgain?: boolean; previewed?: boolean } = {}, el?: HTMLElement | null): Promise<void> {
        const ctx = this.researchSyncLink();
        if (!ctx || handSend) return;
        if (opts.treeId && ctx.treeId !== opts.treeId) return;
        const treeId = ctx.treeId;
        const b = strings.busy;
        // The click's element is taken before anything waits (a menu closes, focus moves).
        const target = sendBusyTarget(el ?? activatedElement());
        // The state of the send before still ending on it (its refusal's question came within the state's
        // minimum time and its Try again was clicked): this send waits for it — never a click that does nothing.
        for (let waited = 0; isBusy(target) && !handSend && waited < BUSY_MIN_MS + 500; waited += 50) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (handSend) return;
        const before = TreeManager.getTreeMetadata(treeId)?.research?.sent?.at ?? null;
        // Drawn at the click (no 120 ms wait) on a Send that is seen; a state with nothing seen to stand on keeps
        // the usual wait for its progress toast, which a quick answer then never flashes beside its result.
        const drawn = target.isConnected && target.getClientRects().length > 0;
        const busyOpts = { label: b.sending, kind: 'tree' as const, timeoutMs: SEND_TIMEOUT_MS + 15_000, long: { title: b.sendTitle },
            endToast: true, stepsInToast: true, toastWhenGone: true, atOnce: drawn };
        // A send already on its way (by itself, or one sent again): the click shows it at once and waits for its
        // answer — never a click that does nothing while a big tree is written there (1216). No second send.
        if (sendingTree) {
            await runBusy(target, async (ctl) => {
                await this.researchSendSettled(SEND_TIMEOUT_MS + 15_000, ctl.signal);
                // Its result says the rest (its own toast, the pill drawn anew).
                ctl.end({ ok: true, summary: null });
            }, busyOpts);
            return;
        }
        // The state is drawn at the click (atOnce, on a Send seen): the bridge and the list of changes come after it.
        await runBusy(target, async (ctl) => {
            let settle = (): void => undefined;
            const settled = new Promise<void>(resolve => { settle = resolve; });
            const st: NonNullable<typeof handSend> = { ctl, treeId, failed: null, settle };
            handSend = st;
            const run = this.researchSendNowRun(opts);
            try {
                // A question after the answer (a refusal, people removed) is the send's end: the
                // state goes, and that question's own Try again may send again.
                await Promise.race([run, settled]);
            } finally {
                if (handSend === st) handSend = null;
                run.catch(err => console.warn('Sending to the research failed', err));
            }
            if (st.failed) {
                ctl.end(st.failed);
                return;
            }
            const sent = TreeManager.getTreeMetadata(treeId)?.research?.sent;
            const written = !!sent && sent.state === 'written' && sent.at !== before;
            // The result's own toast tells the rest: the progress toast just goes.
            ctl.end(written ? { ok: true, done: b.done.written, summary: null } : { ok: true, summary: null });
        }, busyOpts);
    },

    async researchSendNowRun(opts: { thenLoad?: boolean; treeId?: TreeId; undoAgain?: boolean; previewed?: boolean } = {}): Promise<void> {
        const ctx = this.researchSyncLink();
        if (!ctx || sendingTree) return;
        // Asked for one tree: never send another (the open tree changed meanwhile).
        if (opts.treeId && ctx.treeId !== opts.treeId) return;
        const { treeId, link } = ctx;
        // View mode (spec 153 K1.3): nothing goes to the research, not even changes made before it was on.
        if (DataManager.isBrowse() || TreeManager.isViewModeTree(treeId)) return;
        if (!this.researchSyncCapable(link.id)) {
            // An older research: the old way, it starts it in the terminal (?send= comes back).
            await this.sendTreeToResearch(treeId);
            return;
        }
        // A send asked by hand: its steps in its progress toast (the bridge asked, the list of changes made).
        const hand = handSend?.treeId === treeId ? handSend : null;
        hand?.ctl.step(strings.busy.sendCheck);
        if (!await this.researchBridgeReady(link.id)) {
            const conn = this.researchConnectionNote(link.id);
            // Not running and it can be started from here: the research starts and takes the send.
            if (!conn?.warn && this.researchLinkAvailable('send')) {
                await this.sendTreeToResearch(treeId);
                return;
            }
            // Stuck, turned down, or not running with no way to start it from here: said, the changes
            // stay and wait — never the old manual way, which this research no longer has (A2, B6).
            this.showToast(conn?.warn ? `${conn.title}. ${conn.sub}` : strings.sync.sendWhenRunning, Infinity, {
                closable: true,
                action: { label: strings.sync.retry, run: () => { void this.researchSendTree(treeId, { thenLoad: opts.thenLoad, undoAgain: opts.undoAgain }); } },
            });
            return;
        }
        if (!await this.ensureLocalUnlocked()) return;
        // A send taken back: only "Send again" writes it there again (`/again`). Any other send is a copy —
        // a research that leaves out what was taken back takes it; an older one would write it again, so
        // there the user decides first (finding A of the rc.19 round).
        if (!opts.undoAgain && this.researchHoldsForUndo(link)) {
            this.tellResearchUndoneChoice(strings.sync.undoneDecideFirst);
            return;
        }
        // By hand, what would go is shown first and Send there sends — unless the user said "next time
        // without the preview"; the first send out of "only load" always shows it. ("Send again" and
        // "send, then load" are their own decisions.)
        // Never skipped while something waits: a list that cannot be told exactly here (its base moved:
        // a restore before loading, a send taken back) says so in the panel, and Send there sends (A of rc.34).
        if (!opts.previewed && !opts.undoAgain && !opts.thenLoad && researchSendMode(link) !== 'off'
            && (link.previewDue || !researchSendPreviewSkipped(treeId))) {
            hand?.ctl.step(strings.busy.sendList);
            // Files missing here that nobody took off: looked for first, so the list says what really goes (1223).
            await this.researchFilesFirst(treeId, link, true);
            if (DataManager.getCurrentTreeId() !== treeId) return;
            const list = await this.researchChangesReady();
            const fps = this.researchSyncFingerprints(treeId, link);
            const waiting = (!fps.matchesBase && fps.current !== link.sent?.fingerprint) || this.researchUntold(treeId, link, DataManager.getData(), true);
            const n = list ? this.researchChangesCount() : null;
            // Only what the research did not write before, listed once already: sent at once, its answer says it again.
            if (((n && n.persons + n.other > 0) || waiting) && !this.researchOnlyHeldPreviewed()) {
                // "Cannot be told exactly" only without a base to compare with; rows of sources, couples,
                // places or surname variants are rows too.
                this.showResearchChanges('send', { confirm: true, inexact: list === null });
                return;
            }
        }
        // "Send again" writes what was taken back; the edits made since go after it like any send, never
        // left waiting behind the taken-back bar (beta.59 round, 1).
        const editsSince = !!opts.undoAgain && link.sent?.state === 'undone'
            && (this.researchSyncFingerprints(treeId, link).current !== link.sent.fingerprint || this.researchUntold(treeId, link, DataManager.getData(), true));
        await this.postResearchSend(treeId, { auto: false, thenLoad: opts.thenLoad, undoAgain: opts.undoAgain });
        if (!editsSince || DataManager.getCurrentTreeId() !== treeId) return;
        const after = TreeManager.getTreeMetadata(treeId)?.research;
        if (!after || after.refused) return;
        const fps = this.researchSyncFingerprints(treeId, after);
        if ((fps.matchesBase || fps.current === after.sent?.fingerprint) && !this.researchUntold(treeId, after, DataManager.getData(), true)) return;
        await this.researchSendNowRun({ treeId });
    },

    /**
     * Post a tree to its research's bridge and take in the answer. By hand,
     * the result is told (a toast, the refusal dialog, the old way when the
     * bridge is gone); by itself, only what needs the user is (a refusal,
     * once per reason) and the mark shows the rest.
     */
    async postResearchSend(treeId: TreeId, opts: { auto: boolean; thenLoad?: boolean; keepalive?: boolean; again?: boolean; undoAgain?: boolean }): Promise<void> {
        const meta = TreeManager.getTreeMetadata(treeId);
        const link = meta?.research;
        if (!link || sendingTree) return;
        // The showcase (spec 143 K4.1): its research is only read; asked by hand, only why is said.
        if (meta?.sample) {
            if (!opts.auto) showcaseWhy(null, 'send');
            return;
        }
        // Only the research's owner writes to it: never a copy, a second tree of the same research, nor the
        // sample tree (a tie it got before 3.29 included; spec 139 K5.1).
        if (!TreeManager.canSendToResearch(treeId)) {
            console.warn(meta?.demo ? 'Not sending the sample tree to a research' : 'Not sending a tree that does not own its research', treeId);
            return;
        }
        const s = strings.sync;
        // "Only load from the research": nothing goes, ever — said when the user asked to send.
        if (researchSendMode(link) === 'off') {
            if (!opts.auto) this.tellResearchSendOff(treeId);
            return;
        }
        // Another window stored this tree since: what this one holds would
        // take back what that one has. Never send it; a reload brings it up to date.
        // Leaving the page: only what is known at once (another window's save is told to this one as it
        // happens, and the base this window last stored or read) — reading the stored base takes longer
        // than the page has (audit 017 a-D1).
        if (isTreeStale(treeId) || (opts.keepalive ? !TreeManager.researchBaseKnownMatches(treeId) : !await TreeManager.researchBaseMatches(treeId))) {
            console.warn('Not sending a stale copy of the tree to the research', treeId);
            if (!opts.auto) this.showToast(s.staleTab, 8000, { action: { label: strings.storageSafety.reload, run: () => window.location.reload() } });
            return;
        }
        // Leaving the page: at once, not after the windows' lock (granted later than the page lasts); the
        // research takes the same copy from two windows once.
        if (opts.keepalive) {
            await this.postResearchSendNow(treeId, opts);
            return;
        }
        // One window sends by itself (another window of this tree may be at it).
        if (opts.auto) {
            const ran = await this.researchWindowLock(treeId, true, () => this.postResearchSendNow(treeId, opts));
            // Another window is at it: this one tries again after the quiet time.
            if (!ran && DataManager.getCurrentTreeId() === treeId) this.scheduleResearchAutoSend(treeId);
            return;
        }
        await this.researchWindowLock(treeId, false, () => this.postResearchSendNow(treeId, opts));
    },

    /** The send itself (postResearchSend, under the windows' lock). */
    async postResearchSendNow(treeId: TreeId, opts: { auto: boolean; thenLoad?: boolean; keepalive?: boolean; again?: boolean; undoAgain?: boolean; noIdsRetried?: boolean; mediaRefRetried?: boolean }): Promise<void> {
        this.researchSettleImages(treeId);
        const meta = TreeManager.getTreeMetadata(treeId);
        const link = meta?.research;
        if (!link || sendingTree || !TreeManager.canSendToResearch(treeId) || TreeManager.getTreeMetadata(treeId)?.sample) return;
        const s = strings.sync;
        // Never while a switch reads this tree to open it: what goes is the tree's own data, with its own
        // id and link. Sent by itself, it waits for the next answer of the bridge once it is open.
        if (DataManager.isSwitchingTo(treeId)) {
            if (opts.auto) autoDue.add(treeId);
            return;
        }
        const active = DataManager.getCurrentTreeId() === treeId;
        let data = active ? DataManager.getDataFor(treeId) : await readTree(treeId);
        const bridge = parseLiveBridge(storedResearchBridge(link.id)?.base);
        if (!data || !bridge) return;
        // Files missing here that nobody took off (1222): waited for first, so this send names them as those still on their way.
        if (active && !opts.keepalive && await this.researchFilesFirst(treeId, link, !opts.auto)) {
            if (sendingTree) return;
            if (DataManager.getCurrentTreeId() !== treeId) return this.postResearchSendNow(treeId, opts);
            data = DataManager.getData();
        }
        const fps = active ? this.researchSyncFingerprints(treeId, link) : fingerprintsOf(data, link);
        // The tree's files not in the research's archive yet (spec 108 K2.7): the tree goes even as its version.
        if (fps.matchesBase && !this.researchMediaFirstDue(treeId, link, data, !opts.auto) && (opts.auto || !filesNotTaken(researchAutoState(treeId).filesLeft))) {
            TreeManager.patchResearchLink(treeId, { refused: undefined });
            if (!opts.auto) {
                // "Send, then load": nothing to send, its version loads (asked as any load) — never "the same tree".
                if (opts.thenLoad) await this.researchLoadNewer();
                else this.showToast(s.nothingToast, 4000);
            }
            this.refreshResearchSyncUi();
            return;
        }
        // A copy that went over without the research's numbers: never sent as it is (it would read
        // there as a second family tree) — its numbers first, from the research's version.
        if (link.awaitingIds && holdsResearchIds(data)) {
            // Its people carry the research's numbers already (the mark outlived them, e.g. set by a
            // refusal of a send that named them): nothing to wait for.
            TreeManager.patchResearchLink(treeId, { awaitingIds: undefined });
            patchResearchAutoState(treeId, { toldRefused: (researchAutoState(treeId).toldRefused ?? []).filter(r => r !== NO_IDS) });
        } else if (link.awaitingIds) {
            // Another tree (sent on a switch): it waits, and is told once it is open. Leaving the page:
            // no time to fetch the numbers — it waits for the next time.
            if (!active || opts.keepalive) return;
            if (!await this.researchFetchIds(treeId)) {
                // Nobody in the research: it still writes the tree, or never took it. That is settled and said
                // first (researchSettleAwaiting), never "load its version" of a research with nothing to load.
                const status = this.researchStatusOf(link.id);
                if (status?.persons === 0) {
                    if (opts.auto) { autoDue.add(treeId); return; }
                    await this.researchSettleAwaiting(treeId, status);
                    if (!TreeManager.getTreeMetadata(treeId)?.research) return;
                }
                this.tellResearchNoIds(treeId, opts.auto);
                return;
            }
            if (!opts.auto) this.showToast(s.noIdsLoaded, 4000);
            return this.postResearchSendNow(treeId, opts);
        }
        // Its version as it is now: one the poll has not seen yet (a person added there just before)
        // would read as this tree's own after the write, and never be offered to load (R3 of beta.56).
        const polledHead = runtime.get(link.id)?.status?.head ?? '';
        const hand = !opts.auto && handSend?.treeId === treeId ? handSend : null;
        hand?.ctl.step(strings.busy.sendCheck);
        const headAskedAt = Date.now();
        const said = opts.keepalive ? null : await this.askResearchBridge(link.id, PING_TIMEOUT_MS);
        const head = said?.head || polledHead;
        // Another send started while it was asked: one at a time.
        if (sendingTree) return;
        // A send before without an answer: the research has it after all — settled first, what is newer goes after it (157 N4).
        const before = opts.keepalive ? undefined : researchAutoState(treeId).leftSend;
        if (said && before && (runtime.get(link.id)?.checkedAt ?? 0) >= headAskedAt) {
            const same = before.fingerprint === fps.current;
            if (this.researchTakeLeftSend(treeId, said, before)) {
                await this.settleResearchSend(treeId, said);
                this.refreshResearchSyncUi();
                return same ? undefined : this.postResearchSendNow(treeId, opts);
            }
        }
        // The research had nothing this tree lacks: its write of this copy is this tree's own version.
        const ownBase = !head || head === link.head || (link.sent?.state === 'written' && !!link.sent.ownBase && head === link.sent.replyHead);
        // "Send again" by hand for a send the research took back (`strom sync undo`): the research
        // writes it again from what it kept, on the state it was sent from (POST /sync/<R…>/again,
        // 1.12). A copy sent instead reads there as "removed by the research": nothing written (finding 35).
        const again = opts.undoAgain && !opts.auto && link.sent?.state === 'undone' && link.sent.intake ? link.sent : null;
        // Not this tree's own: its people hardly name anyone of the research's version (another tree's data
        // under this tie, the sample tree). Never sent — the changes wait here, the send can be asked again.
        // A send taken back that was so is not written there again either (1115).
        if (again && this.researchUndoneForeign(treeId, link)) {
            console.warn('Not writing again a send taken back that was not this tree\'s own', treeId, again.intake);
            this.refreshResearchSyncUi();
            // Asked by hand (an older toast): said why nothing went.
            this.showToast(s.undoneForeignNotSent, 10000, { closable: true });
            return;
        }
        if (!again) {
            const baseRefs = await this.researchBaseRefs(treeId, !!opts.keepalive);
            if (sendingTree) return;
            const check = baseRefs ? foreignSendCheck(baseRefs, data) : null;
            if (check?.foreign) {
                console.warn('Not sending a copy that hardly names the research\'s people (another tree\'s data?)', treeId, check);
                this.refreshResearchSyncUi();
                // Asked by hand: said why nothing went (by itself only the mark shows the changes waiting).
                if (!opts.auto) this.showToast(s.foreignNotSent, 10000, { closable: true });
                return;
            }
        }
        // What goes over is then the state that send had, not this one (edits since go after it).
        const sentFp = again ? again.fingerprint : fps.current;
        // The research took in an earlier copy of this tree and its version was not loaded here since: this copy
        // is that one plus the edits since — said, so the research takes that copy as the base (a bridge that says
        // sync.since), whether that send was written, brought nothing new, or went beside a send taken back (A4).
        // Always when known, whatever the bridge said it takes (its status may not be read yet; an older
        // research passes the line by): without it the research guesses the base (finding N1). Only a version
        // of the research loaded here since makes it wrong — that version (_STROM_HEAD) is the base then.
        // A copy another version of the research took in is no such base (B18-2): `strom update` from 1.12.1 to 1.13
        // — what 1.12 left out of it (a known sex set unknown, N33) would read in it as given already, and never be
        // taken; without the line the newer one finds the base in its own history.
        const lastCopy = researchAutoState(treeId).lastCopy;
        const version = this.researchBridgeVersion(link.id);
        const since = lastCopy && lastCopy.base === (link.head ?? '') && researchSameVersion(lastCopy.version, version) ? lastCopy.intake : undefined;
        // `since` is the tree's, whichever window sent it; which send this window's own data hold is said beside it.
        const standsOn = since && this.researchStatusOf(link.id)?.features?.includes(SYNC_BASE_FEATURE)
            ? await TreeManager.dataCopyOf(treeId, active) || 'unsure' : undefined;
        if (sendingTree) return;
        // The titles as the research takes them (B-1); a send that carries them, once written, leaves them there (B18-1).
        const titles = researchGedcomTitles(this.researchStatusOf(link.id));
        const carriesTitles = again ? !!again.titles : titles === 'line';
        // Every file of the tree goes (portraits, couples' photos, attachments; an attachment only its original
        // by name and hash): said so (`?media=app`), the archive takes off what the tree no longer has (spec 108 P4).
        // A send taken back, written again, is as it was said then (the research keeps that).
        const canDeclare = !again && this.researchSendDeclaresMediaFor(treeId, link);
        let declaresMedia = canDeclare;
        // The sources deleted here in edit mode (spec 117 §4): one back in the tree (Undo) forgotten, the rest said deleted.
        if (!again) forgetDeletedSourcesBack(treeId, data);
        const deletedSources = again ? [] : deletedSourcesToSend(TreeManager.getTreeMetadata(treeId)?.research);
        // The tree as it is now, its pooled images as references: each is read as the GEDCOM is written
        // (ged-export-images.ts), the tree is never expanded whole.
        const own = again ? null : poolRefSnapshot(data);
        // Its files not loaded here yet (on their way, or left when the page was closed or following ended): the tree
        // does not lack them. They go by their hash, in their place; the research reads none as taken away (1222).
        const waiting = own ? this.researchFilesWaiting(treeId, own) : null;
        const named = own && waiting?.pending.length ? withWaitingToSend(own, waiting.pending) : null;
        let whole = named?.data ?? own;
        // A large tree's copy of the research's version, let go while in step: what this send carries is told against it.
        if (active && !again && !opts.keepalive) await this.researchCopyBack(treeId);
        // The pictures the research holds go by reference (spec 133): never in a send written again (nothing is
        // exported), nor in the one send with every picture's data after a reference it did not find.
        const mediaFeatures = this.researchStatusOf(link.id)?.features;
        const mediaRef = !whole || opts.mediaRefRetried ? undefined
            : await prepareMediaRef({ researchId: link.id, base: bridge.base, features: mediaFeatures, data: whole, keepalive: !!opts.keepalive });
        if (own && waiting && (waiting.unknown || named?.standIns.some(url => !mediaRef?.dataSha(url)))) {
            // Some cannot be named (an older research, one it does not hold, no time to ask): this send only adds, and
            // what the user took off goes with the send that says every file, once they are here (researchMediaFirstDue).
            whole = withoutOutdatedToSend(own, waiting.pending);
            declaresMedia = false;
        }
        // Another send started while it was asked: one at a time.
        if (sendingTree) return;
        const exported = !whole ? null : await researchGedcomWithImages(whole, meta?.name ?? '', {
            id: link.id, head: link.head, appTree: treeId, transcripts: this.researchTranscriptsLink(link).transcripts, sent: fps.current,
            client: deviceClient(), ...(since ? { since } : {}), ...(standsOn ? { standsOn } : {}), ...(deletedSources.length ? { deletedSources } : {}),
            ...(link.mergedPersons?.length ? { merged: link.mergedPersons } : {}),
        }, titles, researchSendsReadings(this.researchStatusOf(link.id)), researchSendsSourceFields(this.researchStatusOf(link.id)), researchCitationsOut(this.researchStatusOf(link.id)),
        researchMediaOut(this.researchStatusOf(link.id)), mediaRef);
        // The images were read before this send counts as going: another send asked meanwhile is stopped here, not posted beside it.
        if (sendingTree) return;
        const gedcom = exported ? gedcomText(exported) : '';
        // What went by reference and how big the send is (no names; spec 133 K3.2).
        if (exported && mediaRefGate(mediaFeatures)) {
            console.info('Research send', { chars: gedcom.length, bytes: utf8Length(gedcom), ...exported.media, withData: !!opts.mediaRefRetried });
        }
        // What this send carries, person by person (what was written, once it is).
        if (!again) this.researchNoteSending(treeId, data, fps.current);
        sendingTree = treeId;
        // Before this tree first goes to the research from this browser: a backup, whatever the setting
        // (not while the page is being left — the send must go at once).
        // A backup that throws never leaves the send marked as going (a spinner without end, 1216): it goes as after a
        // backup that did not succeed.
        if (active && DataManager.getCurrentTreeId() === treeId && !again && !opts.keepalive && !researchAutoState(treeId).firstSendBackup) {
            try {
                if (await DataManager.snapshotNow('pre-first-send')) patchResearchAutoState(treeId, { firstSendBackup: true });
            } catch (err) {
                // The tree is not whole: it does not go, and the send is not marked as going.
                if (err instanceof TreeNotWholeError) sendingTree = null;
                rethrowNotWhole(err);
                console.warn('The backup before the first send failed', err);
            }
        }
        if (autoTimerTree === treeId) this.clearResearchAutoTimer();
        this.refreshResearchSyncUi();
        // Leaving the page: its answer may never come back here — remembered, so the next look at the
        // research takes this send as the last one, never sends it a second time (audit 017 a-D1).
        const sentAt = new Date().toISOString();
        const leftSend = () => ({ fingerprint: sentFp, at: sentAt, head,
            ...(ownBase ? { ownBase: true as const } : {}), ...(carriesTitles ? { titles: true as const } : {}), ...(version ? { version } : {}) });
        if (opts.keepalive && !again) patchResearchAutoState(treeId, { leftSend: leftSend() });
        if (hand) {
            const n = this.researchChangesCount();
            const k = n ? n.persons + n.other : 0;
            hand.ctl.step(k > 0 ? strings.busy.sendWriting(k) : strings.busy.sendTitle);
        }
        // Leaving the page while it is written asks first, and a note says its result is not known (§2.7).
        const releaseLeave = opts.auto ? null : holdLeave('send', treeId);
        let res: Response;
        try {
            res = await postSync(again ? `${bridge.base}/sync/${encodeURIComponent(again.intake!)}/again` : researchSyncUrl(bridge.base, declaresMedia),
                gedcom, SEND_TIMEOUT_MS, !!opts.keepalive && gedcom.length < KEEPALIVE_MAX_CHARS);
            // The page is still here: the answer is taken in as any.
            if (opts.keepalive) patchResearchAutoState(treeId, { leftSend: undefined });
        } catch (err) {
            if (opts.keepalive) patchResearchAutoState(treeId, { leftSend: undefined });
            // A device whose answer did not come in time or was cut (the gateway took the send already and only its answer
            // was lost, U9d): the research may have it, or be writing it still. Never sent again before it says so.
            const asked = researchDevice() && !opts.keepalive && isAnswerLost(err)
                ? await this.askLeftSend(treeId, link.id, leftSend(), again?.intake) : null;
            if (asked === 'there') {
                sendingTree = null;
                const sent = TreeManager.getTreeMetadata(treeId)?.research?.sent;
                if (opts.thenLoad && sent?.state === 'pending') TreeManager.patchResearchLink(treeId, { sent: { ...sent, thenLoad: true } });
                this.refreshResearchSyncUi();
                this.scheduleResearchPoll();
                return;
            }
            console.warn('Sending to the research failed', err);
            sendingTree = null;
            const prev = runtime.get(link.id);
            // It answers, only that send never came there: running, not down.
            if (asked !== 'missing') runtime.set(link.id, { up: false, checkedAt: Date.now(), status: null, blocked: err instanceof TypeError,
                downSince: prev?.downSince || Date.now() });
            if (opts.auto) {
                autoDue.add(treeId);
                this.refreshResearchSyncUi();
            } else {
                // The research answered before, so it takes sends straight: not the old way through its
                // terminal, but said what happened, with the way to try again and the file to take (1e).
                this.refreshResearchSyncUi();
                const text = asked === 'unsure' || (!asked && err instanceof DOMException && err.name === 'AbortError') ? s.sendNoAnswer : s.sendUnreachable;
                const retry = () => { void this.researchSendTree(treeId, { undoAgain: !!again }); };
                const alt = { label: strings.research.sendExportGedcom, run: () => { void this.downloadResearchGedcom(treeId); } };
                if (hand) hand.failed = { ok: false, kind: err instanceof DOMException && err.name === 'AbortError' ? 'timeout' : 'network', text, title: strings.busy.sendFailed, retry, alt };
                else {
                    this.showToast(text, Infinity, {
                        closable: true, title: strings.busy.sendFailed,
                        action: { label: s.retry, run: retry }, more: alt,
                    });
                }
            }
            return;
        } finally {
            releaseLeave?.();
        }
        // What it did not write keeps its codes only from a research that says it sends them.
        const replyFeatures = this.researchStatusOf(link.id)?.features;
        let reply = sanitizeSyncReply(null);
        let replyBody: unknown = null;
        try {
            replyBody = await res.json();
            reply = sanitizeSyncReply(replyBody, replyFeatures);
        } catch { /* a refusal without a reason */ }
        sendingTree = null;
        // A picture by reference the research does not find (spec 133 §1.4): nothing was taken. Those hashes go
        // with data from now on, and the same tree goes once more with every picture's data — nothing to tell.
        if (!res.ok && isMediaRefUnknown(replyBody) && mediaRef && !opts.mediaRefRetried) {
            const unknown = mediaRefUnknownShas(replyBody);
            noteMediaRefRefused(link.id, unknown);
            console.info('Research send: a picture by reference not found there, sent again with data', { unknown: unknown.length });
            return this.postResearchSendNow(treeId, { ...opts, mediaRefRetried: true });
        }
        // The research has this copy now (any answer with its mark; a send written again is the old copy, not this one).
        if (res.ok && reply.ok && reply.intake && !again) {
            patchResearchAutoState(treeId, { lastCopy: { intake: reply.intake, base: link.head ?? '', ...(version ? { version } : {}) } });
            void TreeManager.noteDataCopy(treeId, reply.intake);
        }
        // Conflicts between this send and an earlier one (another device's, spec 094 K2.4): said only in this answer,
        // shown later too. An older research says none: nothing is kept.
        if (res.ok && reply.conflictSent.length) rememberConflictSent(treeId, reply.conflictSent);
        // What changed beyond the fingerprint went with it; what is missing, as this send said it whole (the files only
        // when it said so). A step made since it left stays due.
        /** The lists and saved views it told: the research keeps them beside its changes and never counts them. */
        let listsTold = 0;
        /** Files taken off here that stay in the research after this send (it only added, 1223). */
        let filesWait = 0;
        /** Files (their titles, notes…) added, changed or taken off that went with it. */
        let filesSent: ToldDifference[] = [];
        if (res.ok && reply.ok && whole && researchAutoState(treeId).filesTold) {
            const kinds = this.researchToldKinds(treeId, link);
            const now = DataManager.getCurrentTreeId() === treeId ? DataManager.getData() : whole;
            const off: ToldKind[] = [...(declaresMedia ? ['file' as const, 'text' as const] : []), ...kinds.off.filter(k => k === 'house' || k === 'list')];
            const lists = (of: readonly ToldKind[]) => of.filter(k => k === 'list');
            listsTold = toldDifferences(researchAutoState(treeId).filesTold, whole, { put: lists(kinds.put), off: lists(off) }).length;
            filesSent = filesCarried(researchAutoState(treeId).filesTold, whole, { put: kinds.put, off });
            patchResearchAutoState(treeId, { filesTold: filesToldAfterSend(researchAutoState(treeId).filesTold, whole, now, { put: kinds.put, off }) });
            if (!declaresMedia && this.researchStatusOf(link.id)?.features?.includes(MEDIA_APP_FEATURE)) filesWait = filesTakenOff(researchAutoState(treeId).filesTold, whole);
        }
        // The tree's files went with it, said so: its research's archive has them (spec 108 K2.7).
        if (res.ok && reply.ok && declaresMedia) {
            patchResearchAutoState(treeId, { appMediaSent: link.id });
            // What the tree has is known from now on (a tree of an older app).
            const here = DataManager.getDataFor(treeId);
            if (here && !TreeManager.researchFilesHeld(treeId)) TreeManager.setResearchFiles(treeId, here, waitingToSend(treeId, here, TreeManager.getTreeMetadata(treeId)?.pendingImages).pending);
        }
        // One that could not say so for files not loaded here: such a send is due once they are.
        else if (res.ok && reply.ok && canDeclare) {
            patchResearchAutoState(treeId, { appMediaSent: undefined });
            mediaFirstTried.delete(treeId);
        }
        // The first send out of "only load" went (through the preview): sending by itself may go on.
        if (res.ok && reply.ok && link.previewDue) TreeManager.patchResearchLink(treeId, { previewDue: undefined });
        // A merge waiting for a send went with it (spec 134 §11): marked sent, sending by itself goes on.
        if (res.ok && reply.ok && !again) await settleMergeHold(treeId, data, reply.intake);
        // Busy (503): not a refusal — it goes again at the next look.
        if (res.status === 503) {
            if (opts.auto) autoDue.add(treeId);
            this.refreshResearchSyncUi();
            return;
        }
        // Not kept there any more (only its last 30 sends), or a research without the way back: said, the bar stays.
        if (again && res.status === 404) {
            console.warn('The research does not keep the send taken back any more', again.intake, reply.code);
            this.refreshResearchSyncUi();
            this.tellResearchUndoneChoice(s.againGone);
            return;
        }
        // Refused as a copy without the research's numbers (`tree.no-ids`, 1.12): they come from its
        // version, then the send goes again (once).
        // A send that named the research's people refused so is the research's own matter (as
        // Strom Research rc.9 did): told as any refusal, never waiting for numbers it has.
        if (reply.code === 'tree.no-ids' && active && !holdsResearchIds(data)) {
            TreeManager.patchResearchLink(treeId, { awaitingIds: true });
            if (!opts.noIdsRetried && await this.researchFetchIds(treeId)) {
                if (!opts.auto) this.showToast(s.noIdsLoaded, 4000);
                return this.postResearchSendNow(treeId, { ...opts, noIdsRetried: true });
            }
            this.refreshResearchSyncUi();
            this.tellResearchNoIds(treeId, opts.auto);
            return;
        }
        // Refused for what the research has to settle first (sealed elsewhere, files not downloaded, a full disk):
        // its own sentence, the edits waiting here; never sent again by itself (017 U7).
        const held = !res.ok || !reply.ok ? writeHeldOfRefusal(reply.code, reply.error, this.researchStatusOf(link.id)?.features) : null;
        if (held) {
            TreeManager.patchResearchLink(treeId, { refused: { reason: held.said, at: new Date().toISOString(), held } });
            this.refreshResearchSyncUi();
            if (opts.auto) this.tellResearchWriteHeld(treeId, held);
            else {
                settleHandSend(treeId);
                await this.showResearchWriteHeld(held);
            }
            return;
        }
        if (!res.ok || !reply.ok) {
            // The bridge's own sentence is in the research's language: not put into this app's sentences.
            // Its code says why in the app's words (a code it does not know: no reason); its technical
            // reason only as the dialog's details, to pass on.
            const why = syncRefusalReason(reply.code, s.refusedCodes);
            TreeManager.patchResearchLink(treeId, { refused: { reason: '', at: new Date().toISOString() } });
            this.refreshResearchSyncUi();
            if (opts.auto) this.tellResearchAutoStopped(treeId, why);
            else {
                settleHandSend(treeId);
                await this.showResearchRefused(why, { ...opts, details: reply.reason, code: reply.code });
            }
            return;
        }
        // Written again: what the research held back of the files may go too.
        forgetOriginalsHeld(link.id);
        // Sources sent as entries of a reading that the research took as sources of the app's own: said quietly, once.
        this.noteReadingsNotTaken(reply.readings);
        const now = new Date().toISOString();
        // A send taken back, sent again, and the research still writes nothing: the changes are here
        // and not there — never shown as in step (finding 35). The bar stays; said why, with the way out.
        if (again && reply.changes === 0) {
            console.warn('Sent again after the research took it back, and it wrote nothing', again.intake);
            this.refreshResearchSyncUi();
            this.tellResearchUndoneChoice(s.againNothing);
            return;
        }
        // Written at once (the research's own word), or nothing it could take (0 changes).
        const writing = reply.inbox === false && reply.pending;
        const written = (reply.inbox === false && !reply.pending) || reply.changes === 0;
        const changes = reply.applied ?? reply.changes;
        // Changes the research counted but neither wrote nor said why (not skipped, not left out as taken
        // back, not a conflict): never silent — the user's edits would stand here only (A5 of the rc.23 round).
        // What it lists (`notWritten`, rc.25) is said with its reason (taken back has its own word); with codes
        // (`sync.notWritten.codes`) what it skipped too, in the same list.
        const removedOn = !!this.researchStatusOf(link.id)?.features?.includes(SYNC_REMOVED_FEATURE);
        const codes = !!replyFeatures?.includes(SYNC_NW_CODES_FEATURE);
        // What went away there as deleted here, what it asks about first, and what stays by an earlier decision (`sync.deleted`).
        const deletedOn = !!replyFeatures?.includes(SYNC_DELETED_FEATURE);
        const deletedSaid = written && deletedOn ? deletedSaidOf(reply, now, sentFp) : null;
        // Whether a person comes back or goes (`sync.removed`): asked on its own, one question per person with
        // that person's fact conflicts, never also among the conflicts to decide (nor a second time).
        const personAsks: SyncPersonConflict[] = written && removedOn ? reply.personConflicts : [];
        const { ids: askedIds, changes: personAskedN } = personAskChanges(personAsks, reply.conflictIds);
        // The one question about the people the file does not have (`waiting.missing`): counted, nothing of it written.
        const missing = written ? reply.missing : undefined;
        const askedN = (deletedSaid?.asks.filter(a => !askedIds.has(a.id)).length ?? 0) + personAskedN + (missing ? 1 : 0);
        if (written && deletedOn) patchResearchAutoState(treeId, { deletedSaid: deletedSaidKept(researchAutoState(treeId).deletedSaid, deletedSaid, reply.changes === 0) });
        const wrote = Math.max(0, writtenOf(changes, askedN) ?? 0);
        const nwReply = replyNotWritten(reply, { written, codes, removedOn, asks: askedN,
            // A source by the sent file's xref: the app's own id is known from that file.
            sourceIdOf: xref => exported ? sourceIdOfXref(exported.xrefs, xref) : '' });
        const notWrittenCount = nwReply.count;
        if (notWrittenCount > 0) {
            if (nwReply.unexplained > 0) console.warn('The research wrote fewer changes than it counted, without saying why', reply);
            // What it wrote is its `applied`, never what this app sent: the rest is kept as not written (the
            // state, "What was written") until the next send is written (V-J).
            const again = this.researchKeepNotWritten(treeId, { at: now, fingerprint: sentFp, written: wrote,
                items: nwReply.items, unexplained: nwReply.unexplained, ...(codes ? { codes: true as const } : {}) }, data);
            toldNotWritten = sentFp;
            const show = { label: s.showConflicts, run: () => this.showResearchChanges('written') };
            // Still the same ones, after a send by itself: they stay listed, told once.
            if (again && opts.auto) toldNotWritten = '';
            // A person an earlier send removed, still here: named at every send, nothing more to do about it. By hand
            // too it is told once; later sends say what they wrote, or in passing that nothing was taken.
            else if (again && nwReply.items.length > 0 && nwReply.items.every(isRemovedNw)) {
                if (wrote > 0) toldNotWritten = '';
                else this.showToast(nwReply.notTaken ? s.notTakenToast(notWrittenCount) : s.writtenCount(wrote, notWrittenCount), 6000, { action: show });
            } else if (nwReply.notTaken) {
                // Nothing taken, the changes named: never "nothing new" (by hand and by itself alike).
                closeNotWrittenToast(treeId);
                notWrittenToast = { treeId, toast: this.showToast(s.notTakenToast(notWrittenCount), Infinity, { closable: true, action: show }) };
            } else {
                closeNotWrittenToast(treeId);
                // "Written N, not written M · Show": by hand and by itself alike (the written count is in it).
                const listed = nwReply.items.length > 0;
                const toast = this.showToast(`${s.writtenCount(wrote, notWrittenCount)} ${listed ? s.notWrittenListed(notWrittenCount) : s.notWrittenToast(notWrittenCount)}`, Infinity, {
                    closable: true, action: show,
                });
                notWrittenToast = { treeId, toast };
            }
        } else if (written && (reply.changes !== 0 || (deletedOn && researchAutoState(treeId).notWritten?.fingerprint !== sentFp))) {
            // Nothing new to write of a tree changed since: what was not written is taken back here. The same tree sent
            // again changes nothing about it (the research does not name everything a second time).
            patchResearchAutoState(treeId, { notWritten: undefined });
            closeNotWrittenToast(treeId);
        }
        const known = withMissingAsk(withAsksApart(reply.conflicts !== null ? {
            conflicts: Math.max(0, reply.conflicts - reply.conflictIds.filter(id => askedIds.has(id)).length),
            refs: reply.conflictPersons.filter(p => !personAsks.some(a => a.person === p)),
            ids: reply.conflictIds.filter(id => !askedIds.has(id)),
            ...(personAsks.length ? { people: { asks: personAsks.length, changes: personAskedN } } : {}),
        } : undefined, deletedOn ? reply.asks?.filter(a => !askedIds.has(a.id)) : undefined), missing);
        if (personAsks.length) await this.researchTakeRemovedAsks(treeId, personAsks, data, reply.intake, now);
        // Nothing written and nothing said of why: files it carried are not known to be there (1223).
        const unsaid = notWrittenCount === 0 && !deletedSaid?.waiting.length && !deletedSaid?.kept.length && !missing;
        if (written && !again && (reply.changes !== 0 || unsaid)) {
            patchResearchAutoState(treeId, { filesLeft: filesLeftAfterSend(researchAutoState(treeId).filesLeft, filesSent, { nothing: reply.changes === 0, files: reply.mediaCount > 0,
                offUnsaid: unsaid && noFileTakenOff(reply.media, reply.mediaCount) }) });
        }
        const sent: ResearchSend = {
            fingerprint: sentFp, at: now, changes, head,
            ...(!written && filesSent.length ? { files: filesSent } : {}),
            ...(reply.intake ? { intake: reply.intake } : {}),
            state: written ? 'written' : 'pending',
            ...(written ? { closedAt: now } : {}),
            ...(opts.thenLoad && !written ? { thenLoad: true } : {}),
            ...(writing ? { writing: true } : {}),
            ...(opts.auto ? {} : { manual: true }),
            ...(written && reply.head ? { replyHead: reply.head } : {}),
            ...(ownBase ? { ownBase: true } : {}),
            ...researchSendAfter(TreeManager.getTreeMetadata(treeId)?.research ?? link, sentFp),
            ...(carriesTitles ? { titles: true as const } : {}),
        };
        // The copy still carries sends the research took back since its base (`undoneSince`, 1.12): what
        // it wrote stands, but the app and the research differ by those — never shown as in step, nor
        // loaded quietly over them. The bar "taken back" names the send taken back, at its own time
        // (findings 38, 39): Send again (theirs again) or load (the undo kept).
        // The latest of them, never simply the last mark (finding B).
        const undoneIntake = again ? '' : latestUndone(reply.undoneSince, runtime.get(link.id)?.status?.sends, researchAutoState(treeId).resent);
        const undone = !!undoneIntake;
        // Written with the titles: the research has them now. Gone without them (a research that does not keep them,
        // or one not asked: in NPFX / NSFX only, which 1.12 drops): it may lack them.
        const titlesIn = written && carriesTitles ? reply.intake || now : !again && titles !== 'line' ? undefined : link.titlesIn;
        DataManager.noteLineNamesSent(treeId, data);
        TreeManager.patchResearchLink(treeId, { refused: undefined, sentSources: sourceReadings(data), titlesIn,
            sent: undone ? { ...sent, at: this.researchSendTime(treeId, link, undoneIntake) || now, state: 'undone', intake: undoneIntake,
                closedAt: now, noticed: true, ...(reply.takenBack ? { takenBack: reply.takenBack } : {}) } : sent });
        // Written again: never offered again (the research may still list it as taken back); a send taken
        // back before it is an older state, never offered either (R3 of the rc.49 round, over finding B2).
        if (again && written) {
            const resent = [...(researchAutoState(treeId).resent ?? []).filter(x => x !== again.intake), again.intake!].slice(-30);
            patchResearchAutoState(treeId, { resent });
            const next = nextUndone(runtime.get(link.id)?.status?.sends, tree => tree === treeId || tree === link.id, resent);
            if (next) {
                TreeManager.patchResearchLink(treeId, { sent: { ...sent, at: next.at || now, state: 'undone', intake: next.intake,
                    closedAt: next.decidedAt || now, noticed: true } });
            }
        }
        // The research's numbers for what this send added (`ids`, rc.26): kept on those people and sources,
        // so the next sends name them even while its version is not loaded here (no duplicate person).
        const retagged = written && reply.ids && exported && active ? this.researchTakeSyncIds(treeId, exported.xrefs, reply.ids, sentFp) : null;
        // The research's version is the state sent with its numbers: the copy goes under the fingerprint the send now has.
        if (written && reply.changes !== 0) this.researchNoteWritten(treeId, sentFp, now, retagged ?? undefined, { items: reply.media, count: reply.mediaCount }, reply.retracted,
            reply.ids && exported ? { xrefs: exported.xrefs, ids: reply.ids } : undefined);
        // The sources deleted here that the write retracted (spec 117 §4): no longer said deleted.
        if (reply.retracted.length) forgetDeletedSources(treeId, reply.retracted);
        // Nothing new taken: the copy stays the research's version, now for this send too (N40).
        else if (written && reply.changes === 0 && !undone) this.researchNoteTookNothing(treeId, sentFp, retagged?.fingerprint);
        // Edits since the send taken back were not in it: they still wait.
        if (sentFp === fps.current) patchResearchAutoState(treeId, { edits: undefined, unsentSince: undefined, toldRefused: undefined });
        else patchResearchAutoState(treeId, { toldRefused: undefined });
        if (undone) {
            console.warn('The copy sent carries sends the research took back since', reply.undoneSince);
            this.refreshResearchSyncUi();
            // The research left those changes out (rc.19): said, with Send again to have them back there.
            if (reply.takenBack) {
                this.showToast(s.takenBackToast(reply.takenBack), Infinity, {
                    closable: true, action: { label: s.sendAgain, run: () => { void this.researchSendTree(treeId, { undoAgain: true }); } },
                });
            } else {
                this.tellResearchUndoneChoice(s.undoneSinceToast(reply.undoneSince.length));
            }
            // This send itself was written: remembered and its conflicts told like any write (nothing loads —
            // the copy and the research differ by the send taken back).
            if (written && reply.changes !== 0) await this.researchAfterWrite(treeId, sent, known, filesWait);
            settleHandSend(treeId);
            await this.tellResearchRemovedAsks(treeId, !!opts.auto);
            return;
        }
        autoDue.delete(treeId);
        // The commit the write made is the research's version now.
        if (written && reply.head) {
            const rt = runtime.get(link.id);
            if (rt?.status) runtime.set(link.id, { ...rt, status: { ...rt.status, head: reply.head } });
            noteResearchBridgeStatus(link.id, null, reply.head);
        }
        this.refreshResearchSyncUi();
        this.scheduleResearchPoll();
        if (reply.changes === 0) {
            // Edits went, the research took none of them: said so (its tree may be ahead, never "the same").
            // "Send, then load" loads its version all the same — asked first, what it replaces shown (N60-4).
            // What it named as not taken was told above ("The research did not take N changes"), never "nothing new".
            // Nothing new, since what is deleted here waits there for a decision, or was decided to stay: that said.
            const waits = (deletedSaid?.waiting.length ?? 0) + (missing ? 1 : 0);
            const why = [waits ? `${s.asksToDecide(waits)}.` : '',
                deletedSaid?.kept.length ? `${s.goneKeptN(deletedSaid.kept.length)}.` : '', filesWait ? s.removalsWait(filesWait) : ''].filter(Boolean).join(' ');
            // A list or a saved view it keeps is written, though not among the changes it counts (1222).
            const lists = notWrittenCount === 0 && listsTold > 0 ? s.writtenToast(listsTold) : '';
            // Its version had all of it already (the copy kept of it says so): that said, nothing was left out.
            const same = notWrittenCount === 0 && !why && this.researchSettleSame(treeId);
            if (!opts.auto && !nwReply.notTaken) {
                this.showToast([lists, why].filter(Boolean).join(' ') || (same ? s.nothingToast : s.nothingTakenToast), why ? 8000 : 6000, waits
                    ? { action: { label: s.showConflicts, run: () => this.showResearchWaiting() } } : {});
            }
            // The research holds all of the tree (its lists taken, the rest there from before): loaded without a second question.
            const holdsAll = notWrittenCount === 0 && !why && !researchAutoState(treeId).notWritten && !filesNotTaken(researchAutoState(treeId).filesLeft) && (fps.matchesBase || !!sent.repeat || same);
            if (opts.thenLoad && active && (holdsAll || !opts.auto)) await this.researchLoadNewer(holdsAll ? { afterSend: true } : {});
        } else if (written) {
            // A write that left conflicts never loads after itself: told as any write (the note, the
            // conflicts), its version waits for the user — it holds the research's values in place of theirs.
            // Nor one that left changes unwritten: loading would drop them here without a word (V-J).
            // Nor one that left files taken off here in the research: they would come back (1223).
            // Nor one that asks whether a person comes back or goes, or many at once: its version would decide it here unasked.
            if (opts.thenLoad && active && !((reply.conflicts ?? 0) > 0) && notWrittenCount === 0 && !personAsks.length && !missing && !filesWait) {
                patchResearchAutoState(treeId, { lastWritten: { at: now, changes: writtenOf(changes, askedN), conflicts: 0, ...(sent.intake ? { intake: sent.intake } : {}), fingerprint: sentFp } });
                if (!opts.auto) this.showToast(s.writtenToast(changes ?? 0), 6000);
                await this.researchLoadNewer({ afterSend: true });
            } else {
                await this.researchAfterWrite(treeId, sent, known, filesWait);
            }
            settleHandSend(treeId);
            await this.tellResearchRemovedAsks(treeId, !!opts.auto);
        } else if (writing) {
            if (!opts.auto) this.showToast(strings.sync.markWriting, 4000);
        } else if (!opts.auto) {
            const open = this.researchLinkAvailable('open') ? researchSchemeUrl('open', { tree: link.id }, announcedResearchScheme()) : null;
            this.showToast([s.sentToast(reply.changes), filesWait ? s.removalsWait(filesWait) : ''].filter(Boolean).join(' '), filesWait ? 10000 : 6000, open
                ? { action: { label: s.openResearch, run: () => this.launchResearchLink(open), ...researchLinkFlags(open) } } : {});
        }
        // Written, but some changes it could not write and skipped (1.12): said in this app's words
        // (the research's `why` is its own text — shown once it sends a code to say it here).
        // With codes, what it skipped with a code is in the list of what was not written (told above).
        if (nwReply.skippedApart) {
            this.showToast(s.skippedToast(nwReply.skippedApart, ''), 12000, { closable: true });
        }
        // Edited while it was on its way: the quiet time starts again.
        this.researchAutoArm();
    },

    /**
     * A send the research wrote: remember it, show the ✓ and tell the conflicts
     * it left (by hand: a toast; by itself: the note under the mark, for new
     * ones only). Its new version is not loaded: only when the user asks.
     */
    async researchAfterWrite(treeId: TreeId, sent: ResearchSend, known?: KnownConflicts, filesWait = 0): Promise<void> {
        const at = sent.closedAt ?? new Date().toISOString();
        // A question about something deleted is counted in the research's changes; nothing of it is written yet.
        const asks = known?.asks ?? 0;
        const people = known?.people ?? { asks: 0, changes: 0 };
        const missing = known?.missing ? 1 : 0;
        const changes = writtenOf(sent.changes, asks + people.changes + missing);
        const base = { at, changes, ...(sent.intake ? { intake: sent.intake } : {}), fingerprint: sent.fingerprint };
        patchResearchAutoState(treeId, { lastWritten: { ...base, conflicts: 0 } });
        justWritten = { treeId, until: Date.now() + WRITTEN_MARK_MS };
        setTimeout(() => { justWritten = null; this.renderResearchSyncPill(); }, WRITTEN_MARK_MS + 50);
        // Files taken off people before the send: the research took it in now (1220), its list is read again.
        this.materialsAfterWrittenSend(treeId);
        this.refreshResearchSyncUi();
        // Conflicts the research names in its reply: known before anything loads — the version keeps
        // the research's values in their place, so it is not loaded over the user's quietly.
        if (known && (known.conflicts ?? 0) + asks > 0) {
            const now = TreeManager.getTreeMetadata(treeId)?.research;
            if (now?.sent && now.sent.at === sent.at) TreeManager.patchResearchLink(treeId, { sent: { ...now.sent, conflicts: (known.conflicts ?? 0) + asks } });
        }
        // The research's version is loaded only when the user asks (all modes): the research's word on the
        // conflicts, and what its conflicts say now, read from that version without loading it (finding 40).
        const active = DataManager.getCurrentTreeId() === treeId;
        const data = active ? DataManager.getData() : null;
        const persons = known && known.conflicts !== null && data ? personsByResearchRefs(data, known.refs) : [];
        const conflicts = known && known.conflicts !== null ? known.conflicts : 0;
        if (conflicts + asks > 0 || this.researchHeld(treeId)) await this.researchReadHeld(treeId);
        if (conflicts > 0) {
            patchResearchAutoState(treeId, { lastWritten: { ...base, conflicts, persons: persons.slice(0, 20),
                ...(known?.ids?.length ? { conflictIds: known.ids.slice(0, 20) } : {}) } });
            const link = TreeManager.getTreeMetadata(treeId)?.research;
            if (link?.sent && link.sent.at === sent.at) TreeManager.patchResearchLink(treeId, { sent: { ...link.sent, conflicts: conflicts + asks } });
        }
        const s = strings.sync;
        if (sent.manual && sent.changes !== 0) patchResearchAutoState(treeId, { manualWrites: (researchAutoState(treeId).manualWrites ?? 0) + 1 });
        const questions = asks + people.asks + missing;
        const asked = [questions > 0 ? `${s.asksToDecide(questions)}.` : '', filesWait ? s.removalsWait(filesWait) : ''].filter(Boolean).join(' ');
        if (sent.manual) {
            if (conflicts > 0) {
                const devices = this.researchConflictsDevices(treeId, known?.ids ?? []);
                this.showToast([s.writtenConflictToast(changes ?? 0, conflicts), devices ? conflictDevicePairLine(devices) : '', asked].filter(Boolean).join(' '), 8000,
                    { action: { label: s.showConflicts, run: () => this.researchShowConflicts(persons) } });
            } else if (questions > 0) {
                const told = toldNotWritten === sent.fingerprint || !((changes ?? 0) > 0);
                // Its toast takes the place of "Written N, not written M": that count said here with it.
                const nw = toldNotWritten === sent.fingerprint ? researchAutoState(treeId).notWritten : undefined;
                const nwText = nw ? s.writtenCount(nw.written, nw.items.length + nw.unexplained) : '';
                this.showToast([told ? nwText : s.writtenToast(changes!), asked].filter(Boolean).join(' '), 8000,
                    { action: { label: s.showConflicts, run: () => this.showResearchWaiting() } });
            } else if (sent.changes !== 0 && toldNotWritten !== sent.fingerprint) {
                // (0 written: nothing to say here — what was left out or skipped is told on its own;
                // "Written N, not written M" said it already.)
                this.showToast([s.writtenToast(sent.changes ?? 0), asked].filter(Boolean).join(' '), filesWait ? 10000 : 6000);
            } else if (filesWait) {
                this.showToast(asked, 10000);
            }
        } else if (conflicts > 0) {
            this.showResearchConflictNote(conflicts, persons, this.researchConflictsDevices(treeId, known?.ids ?? []));
        } else if (asks + missing > 0) {
            this.showResearchAsksNote(asks + missing);
        }
        this.refreshResearchSyncUi();
    },

    /**
     * A copy that went over without the research's numbers (awaitingIds):
     * they come from the research's version. Unchanged since, that version
     * loads quietly; else its numbers go onto the people they belong to
     * (matched to what went over), the edits kept. True when the tree names
     * the research's people now.
     */
    async researchFetchIds(treeId: TreeId): Promise<boolean> {
        return (await this.researchReadIds(treeId)).ok;
    },

    /** researchFetchIds, saying why not: the research unreachable, its version another tree, or none of its people matched (with that version). */
    async researchReadIds(treeId: TreeId): Promise<NoIdsResult> {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || DataManager.getCurrentTreeId() !== treeId || DataManager.isTreeLocked() || DataManager.isReadOnly()) return { ok: false, why: 'unavailable' };
        const bridge = parseLiveBridge(storedResearchBridge(link.id)?.base);
        if (!bridge) return { ok: false, why: 'unreachable' };
        let text: string;
        let images: ReadonlyMap<string, string> | undefined;
        let media: true | undefined;
        try {
            ({ text, images, media } = await readResearchTreeFile(bridge.ged, this.researchStatusOf(link.id)?.features));
        } catch (err) {
            console.warn('Loading the research version for its numbers failed', err);
            return { ok: false, why: 'unreachable' };
        }
        const header = readResearchHeader(text);
        if (!header.isStromResearch || header.treeId !== link.id) {
            console.warn('The research version is not this tree', { stromResearch: header.isStromResearch, tree: header.treeId, expected: link.id });
            return { ok: false, why: 'other-tree' };
        }
        const research = (await runInParts(convertToStromSteps(await runInParts(parseGedcomSteps(text)), { images }))).data;
        // Nobody in it: the research has not written the tree yet.
        if (this.researchVersionEmptied(treeId, research)) return { ok: false, why: 'unreachable' };
        if (DataManager.getCurrentTreeId() !== treeId) return { ok: false, why: 'unavailable' };
        if (this.researchSyncFingerprints(treeId, link).matchesBase) {
            // Nothing asked: what its version would take away keeps the tree as it is, with the numbers.
            await this.applyResearch(research, { ...header, ...(media ? { appMedia: true as const } : {}) }, { quiet: true, noDialog: true });
            return !TreeManager.getTreeMetadata(treeId)?.research?.awaitingIds
                ? { ok: true } : { ok: false, why: 'unavailable' };
        }
        // The tree may have been left while the research's version was read.
        const current = DataManager.getDataFor(treeId);
        if (!current) return { ok: false, why: 'unavailable' };
        const kept = await loadResearchCopy(treeId);
        const base = kept ?? current;
        const next = researchIdsByContent(current, base, research);
        // Success is the tree naming the research's people — also when they all did already
        // (nothing new to number), never "none matched".
        if (!holdsResearchIds(next.data)) {
            const people = (d: StromData) => Object.values(d.persons ?? {}).filter(p => p && !p.isPlaceholder);
            console.warn('The research version names none of the people that went over', link.id, {
                theirs: people(research).length, theirsNumbered: people(research).filter(p => !!p.refn).length,
                wentOver: people(base).length, keptCopy: !!kept, hereNumberedOtherwise: people(current).filter(p => !!p.refn).length,
            });
            return { ok: false, why: 'unmatched', research, header };
        }
        if (next.persons + next.sources > 0 && !DataManager.replaceWithSourceData(treeId, next.data)) return { ok: false, why: 'unavailable' };
        // The kept version gets them too: changes per person stay the user's own.
        this.researchKeepCopy(treeId, researchIdsByContent(base, base, research).data, link.fingerprint);
        TreeManager.patchResearchLink(treeId, { awaitingIds: undefined });
        this.refreshResearchSyncUi();
        return { ok: true };
    },

    /** Not sent for want of the research's numbers: by hand a toast with "Load the research's version", by itself once. */
    tellResearchNoIds(treeId: TreeId, auto: boolean): void {
        if (auto) {
            const told = researchAutoState(treeId).toldRefused ?? [];
            if (told.includes(NO_IDS)) return;
            patchResearchAutoState(treeId, { toldRefused: [...told, NO_IDS] });
        }
        const s = strings.sync;
        this.showToast(s.noIdsToast, Infinity, {
            closable: true,
            // It works in the toast (A189): the research's version loading, then its end there.
            action: { label: s.loadVersion, run: () => this.researchLoadIds(treeId, { inToast: true }),
                work: { label: strings.busy.loadingTree, timeoutMs: Infinity } },
        });
    },

    /**
     * "Load the research's version" for a copy without its numbers: then what
     * waits goes. When none of its people match what went over, the way out
     * is taking that version (over this tree, a backup kept, or as a new tree):
     * asked, never done by itself.
     */
    async researchLoadIds(treeId: TreeId, opts: { inToast?: boolean } = {}): Promise<ToastWorkEnd | undefined> {
        if (DataManager.getCurrentTreeId() !== treeId || !await this.ensureLocalUnlocked()) return undefined;
        const s = strings.sync;
        const got = await this.researchReadIds(treeId);
        if (!got.ok) {
            if (got.why === 'unmatched' && got.research && got.header) {
                const { research, header } = got;
                const ask = async (): Promise<void> => {
                    if (!await this.showConfirm(s.noIdsUnmatched, s.noIdsUnmatchedTitle, { confirmLabel: s.loadVersion })) return;
                    await this.applyResearch(research, header, { plainAsk: true });
                    this.refreshResearchSyncUi();
                };
                // The toast goes; the question is asked on its own.
                if (opts.inToast) void ask(); else await ask();
                return undefined;
            }
            const text = got.why === 'other-tree' ? s.noIdsOtherTree : s.noIdsFailed;
            if (opts.inToast) return { ok: false, text, whole: true, retry: got.why === 'unreachable' };
            this.showToast(text, 6000);
            return undefined;
        }
        patchResearchAutoState(treeId, { toldRefused: (researchAutoState(treeId).toldRefused ?? []).filter(r => r !== NO_IDS) });
        this.refreshResearchSyncUi();
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (link && !this.researchSyncFingerprints(treeId, link).matchesBase) {
            if (opts.inToast) {
                // Said in the toast (its work ended first); the send then shows its own progress.
                setTimeout(() => void this.postResearchSend(treeId, { auto: false }), 0);
                return { ok: true, text: s.noIdsLoaded };
            }
            this.showToast(s.noIdsLoaded, 4000);
            await this.postResearchSend(treeId, { auto: false });
        }
        return undefined;
    },

    /** Sending by itself stopped on a held write: said once per kind, with the research's sentence (and the seal's way). */
    tellResearchWriteHeld(treeId: TreeId, held: ResearchWriteHeld): void {
        const told = researchAutoState(treeId).toldRefused ?? [];
        const key = `held:${held.kind}`;
        if (told.includes(key)) return;
        patchResearchAutoState(treeId, { toldRefused: [...told, key] });
        const text = this.researchWriteHeldText(held, false);
        const seal = this.researchSealAction(held)[0];
        this.showToast(text.toast, Infinity, {
            closable: true,
            ...(seal ? { action: { label: seal.label, run: () => this.researchSyncAction(seal.action), ...researchMarkFlags(this.researchSyncActionMark(seal.action)) } } : {}),
        });
    },

    /** A send held by the research (sent by hand): its sentence, that nothing is lost, the seal's way — never "try again". */
    async showResearchWriteHeld(held: ResearchWriteHeld): Promise<void> {
        const text = this.researchWriteHeldText(held, false);
        const seal = this.researchSealAction(held)[0];
        const pick = await this.showChoice(text.sub, text.title, seal ? [{ id: 'seal', label: seal.label, research: this.researchSyncActionMark(seal.action) !== 'none' }] : [], undefined,
            { cancelLabel: strings.buttons.close });
        if (pick === 'seal' && seal) this.researchSyncAction(seal.action);
    },

    /** Sending by itself stopped (the research refused): said once per reason, with "Send again". */
    tellResearchAutoStopped(treeId: TreeId, reason: string): void {
        const told = researchAutoState(treeId).toldRefused ?? [];
        if (told.includes(reason)) return;
        patchResearchAutoState(treeId, { toldRefused: [...told, reason] });
        const s = strings.sync;
        this.showToast(s.autoStoppedToast(reason), Infinity, {
            closable: true,
            action: { label: s.sendAgain, run: () => { void this.researchSendTree(treeId); } },
        });
    },

    /**
     * The open tree has nothing the research does not: it is what was loaded
     * or sent last, no edit or file waits (SnapshotMeta.clean). False when
     * that is not known.
     */
    researchNothingOwn(treeId: TreeId): boolean {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link?.fingerprint || DataManager.getCurrentTreeId() !== treeId) return false;
        const st = researchAutoState(treeId);
        return !st.edits && !st.unsentSince && this.researchSyncFingerprints(treeId, link).current === link.fingerprint
            && !this.researchUntold(treeId, link, DataManager.getData());
    },

    /**
     * The backup taken before the research's version was last loaded, while
     * the open tree is still just what was loaded (no edit since) and for a
     * week at most: "Restore the state before loading".
     */
    researchLoadBackup(treeId: TreeId): { id: string; at: string } | null {
        const lb = researchAutoState(treeId).loadBackup;
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!lb || !link || DataManager.getCurrentTreeId() !== treeId) return null;
        if (Date.now() - Date.parse(lb.at) > LOAD_BACKUP_MS) return null;
        return this.researchSyncFingerprints(treeId, link).current === lb.fingerprint ? lb : null;
    },

    /**
     * Back to the tree as it was before the research's version was loaded (Ctrl+Z brings the load back).
     * `inToast`: the load toast's action (A185), its end given back to that toast.
     */
    async researchRestoreBeforeLoad(treeId: TreeId, opts: { inToast?: boolean } = {}): Promise<ToastWorkEnd | undefined> {
        const lb = researchAutoState(treeId).loadBackup;
        if (!lb || DataManager.getCurrentTreeId() !== treeId || DataManager.isReadOnly()) return undefined;
        // The tree as it was, built on the tie it had then: the next send names that head (and the copy since),
        // the research's version is "newer" again, to load when asked (V-B).
        const before = lb.before;
        const restored = await DataManager.restoreSnapshot(lb.id, before ? { head: before.head, fingerprint: before.fingerprint } : null, lb.told ?? null).catch(() => null);
        if (!restored) {
            if (opts.inToast) return { ok: false, text: strings.storageSafety.snapshotFailed, whole: true, retry: false };
            this.showToast(strings.storageSafety.snapshotFailed, 5000);
            return undefined;
        }
        if (before) TreeManager.patchResearchLink(treeId, { syncedAt: before.syncedAt, sent: before.sent });
        // The merges as they were before the load: one not sent holds the tree again (K077).
        syncMergeHold(treeId, DataManager.getData());
        patchResearchAutoState(treeId, { loadBackup: undefined, held: undefined });
        fpCache = null;
        // A75, A92, 8a: the tree as it was drawn anew under the canvas overlay (painted first).
        await canvasBusy(() => TreeRenderer.renderAsync());
        this.refreshSearch();
        this.refreshResearchSyncUi();
        // (another tree open by now: its last change is not this one)
        const undo = { label: strings.undo.undo, run: () => { if (DataManager.getCurrentTreeId() === treeId) this.performUndo(); } };
        if (opts.inToast) return { ok: true, text: strings.sync.restoredBeforeLoad, action: undo };
        this.showToast(strings.sync.restoredBeforeLoad, 8000, { action: undo });
        return undefined;
    },

    /** "Only load from the research" and the user asked to send: said, with the way to change it. */
    tellResearchSendOff(treeId: TreeId): void {
        this.showToast(strings.sync.sendOffToast, 8000,
            { action: { label: strings.sync.sendOffChange, run: () => { void this.showResearchTreeSettings(treeId); } } });
    },

    /** Tree menus' "Send changes": the same send for any tree (switched to first when a running research takes it straight). */
    async researchSendTree(treeId: TreeId, opts: { thenLoad?: boolean; undoAgain?: boolean } = {}): Promise<void> {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        // The showcase (spec 143 K4.1): nothing of it goes anywhere, only why is said.
        if (link && TreeManager.getTreeMetadata(treeId)?.sample) {
            showcaseWhy(null, 'send');
            return;
        }
        // A copy is a tree without research: nothing of it goes there (spec 139 K5.1).
        if (!link || !TreeManager.canSendToResearch(treeId)) return;
        if (!this.researchSyncCapable(link.id)) {
            await this.sendTreeToResearch(treeId);
            return;
        }
        if (DataManager.getCurrentTreeId() !== treeId) {
            await this.switchToTree(treeId, { follow: false });
            if (DataManager.getCurrentTreeId() !== treeId) return;
        }
        await this.researchSendNow({ ...opts, treeId });
    },

    /** The bridge refused the send: say why, offer to try again; the agent can be asked what it means (spec 099, the dialog stays). */
    async showResearchRefused(reason: string, opts: { thenLoad?: boolean; details?: string; code?: string } = {}): Promise<void> {
        const s = strings.sync;
        const details = opts.details && opts.details !== reason ? s.refusedDetails(opts.details) : '';
        const message = [reason ? s.refusedReason(reason) : '', s.refusedBody, details].filter(Boolean).join('\n\n');
        const pick = await this.showChoice(message, s.refusedTitle, [{ id: 'retry', label: s.retry }], undefined, {
            cancelLabel: strings.buttons.close,
            ...(this.helpAskState() === 'link' ? { stayLink: {
                label: strings.helpAsk.label, mark: researchLinkMark('ask'),
                note: `${strings.helpAsk.short}\n${askErrorPassed(opts.code)}`,
                run: (el: HTMLElement) => this.helpAskLaunch('error', { error: askErrorCode(opts.code) }, el),
            } } : {}),
        });
        if (pick === 'retry') await this.researchSendNow({ thenLoad: opts.thenLoad });
    },

    /**
     * Load the research's version: straight from the bridge when it runs (the
     * usual update path asks when the tree has changes), else the old link.
     * `afterSend`: the version holds the user's changes (they were sent and
     * written): replace without asking. Sending by itself to a research that
     * writes at once: changes it lacks go first and the version loads after
     * (no question — the write cannot lose them).
     */
    async researchLoadNewer(opts: { afterSend?: boolean } = {}, el?: HTMLElement | null): Promise<void> {
        const ctx = this.researchSyncLink();
        // One load at a time (waiting buttons §2.3): a second click while one goes does nothing (the send of a load
        // asked loads after itself through here).
        if (!ctx || loadAsking || currentTreeLoad() || loadAsk && !loadAsk.sending) return;
        const { treeId, link } = ctx;
        const bridge = parseLiveBridge(storedResearchBridge(link.id)?.base);
        const shown = el?.isConnected ? el : null;
        const ping = async (): Promise<boolean> => {
            loadAsking = true;
            try {
                return await this.researchBridgeReady(link.id);
            } finally {
                loadAsking = false;
            }
        };
        const load = async (ged: string): Promise<void> => {
            if (!opts.afterSend && this.researchAutoOn(link) && !this.researchReviewOn(link.id) && !link.refused) {
                const fps = this.researchSyncFingerprints(treeId, link);
                // (What the fingerprint does not count — a file's title, a house's name, a list — goes first too.)
                if ((!fps.matchesBase && fps.current !== link.sent?.fingerprint) || this.researchUntold(treeId, link, DataManager.getData(), true)) {
                    // The send said first (on the element, or its toast), the load after it under the same state.
                    const ask = loadAsk;
                    if (ask) { ask.sending = true; ask.saySend(); }
                    try {
                        await this.postResearchSend(treeId, { auto: true, thenLoad: true });
                    } finally {
                        if (ask) ask.sending = false;
                    }
                    return;
                }
            }
            // (Changes the last send left unwritten would go: the load dialog says so, V-J.)
            // (The very same tree under a new head — a write of the family's material — is only taken.)
            if (currentTreeLoad()) return;
            // The load's own progress toast takes over from the toast of the ask.
            loadAsk?.handOver();
            const run = startTreeLoad({ el: null, treeId, retry: () => { void this.researchLoadNewer(opts); } });
            await this.importResearchFromUrl(ged, { ...(opts.afterSend ? { afterSend: treeId } : { takeSame: true }), load: run });
        };
        if (bridge) {
            // Through the bridge: its answer, a send of what it lacks and the load under the element's state from the
            // click on (network work, shown at once; A3); without the element (its menu or panel closed) the same
            // under a progress toast until the load's own toast.
            let ran = false;
            let ready = false;
            const ged = `${bridge.base}/tree.ged`;
            if (loadAsk) {
                // Asked again by the send of a load asked: under that load's state.
                ready = await ping();
                if (ready) await load(ged);
            } else if (shown) {
                await runBusy(shown, async (ctl) => {
                    ran = true;
                    const ask: LoadAsk = { sending: false, saySend: () => ctl.step(strings.busy.sending), handOver: () => undefined };
                    loadAsk = ask;
                    try {
                        ready = await ping();
                        if (ready) await load(ged);
                    } finally {
                        if (loadAsk === ask) loadAsk = null;
                    }
                }, { label: strings.busy.generic, atOnce: true, kind: 'local' });
                // Working already (a second click): nothing more.
                if (!ran) return;
            } else {
                const ask = loadAskToast(strings.busy.loadingTree);
                loadAsk = ask;
                try {
                    ready = await ping();
                    if (ready) await load(ged);
                } finally {
                    if (loadAsk === ask) loadAsk = null;
                    ask.handOver();
                }
            }
            if (ready) return;
        }
        const url = this.activeResearchLink('app');
        if (url) this.launchResearchLink(url, 'version', el ?? undefined);
    },

    /** A send taken back that cannot go again as it is: why, and "Load the research's version" (the undo kept). */
    tellResearchUndoneChoice(message: string): void {
        this.showToast(message, Infinity, {
            closable: true,
            action: this.researchAcceptUndoAction(),
        });
    },

    /** "Load the research's version" in a toast: the bridge asked in the toast itself, then the load's own toast (A67). */
    researchAcceptUndoAction(): ToastAction {
        return {
            label: strings.sync.loadVersion,
            run: () => this.researchAcceptUndo(null, { inToast: true }),
            work: { label: strings.busy.generic, timeoutMs: BUSY_TIMEOUTS.bridge },
        };
    },

    /**
     * Keep what the research took back: its version over this tree, asked
     * plainly (replace it, a backup kept, or open as a copy) — never "send
     * first", which would only send it again. `el`: the element clicked, its state from the click through the
     * bridge's answer and the load (a progress toast when it went with its menu, A67); `inToast`: a toast's action
     * working in it, which ends when the load's own toast comes (a failure is the toast's end).
     */
    async researchAcceptUndo(el?: HTMLElement | null, opts: { inToast?: boolean } = {}): Promise<ToastWorkEnd | void> {
        const ctx = this.researchSyncLink();
        const bridge = ctx ? parseLiveBridge(storedResearchBridge(ctx.link.id)?.base) : null;
        const failed = (): ToastWorkEnd | void => {
            if (opts.inToast) return { ok: false, text: strings.sync.noIdsFailed, whole: true };
            this.showToast(strings.sync.noIdsFailed, 6000);
        };
        if (!ctx || !bridge) return failed();
        // Asked already (a second click), or a load goes: nothing more.
        if (acceptAsking || currentTreeLoad()) return;
        const ask = async (): Promise<boolean> => {
            acceptAsking = true;
            try {
                return await this.researchBridgeReady(ctx.link.id);
            } finally {
                acceptAsking = false;
            }
        };
        const go = async (): Promise<void> => {
            if (currentTreeLoad()) return;
            const load = startTreeLoad({ treeId: ctx.treeId, retry: () => { void this.researchAcceptUndo(); } });
            await this.importResearchFromUrl(`${bridge.base}/tree.ged`, { plainAsk: true, load });
            this.refreshResearchSyncUi();
        };
        if (opts.inToast) {
            if (!await ask()) return failed();
            void go();
            return;
        }
        const shown = el?.isConnected ? el : null;
        if (shown) {
            let ran = false;
            let ready = false;
            await runBusy(shown, async () => {
                ran = true;
                ready = await ask();
                if (ready) await go();
            }, { label: strings.busy.generic, atOnce: true, kind: 'local' });
            if (ran && !ready) failed();
            return;
        }
        if (!await busyToast(strings.busy.loadingTree, ask)) return failed();
        await go();
    },

    /** "Cancel loading": the send stays, the new version is not loaded by itself. */
    researchCancelThenLoad(): void {
        const ctx = this.researchSyncLink();
        const sent = ctx?.link.sent;
        if (!ctx || !sent) return;
        TreeManager.patchResearchLink(ctx.treeId, { sent: { ...sent, thenLoad: false } });
        this.refreshResearchSyncUi();
    },

    /**
     * Switch how the tree's changes go; to "by themselves" with changes waiting starts the quiet time.
     * `told`: the dialog that switched says what piled up itself (no toast).
     */
    setResearchSendMode(treeId: TreeId, mode: ResearchSendMode, opts: { told?: boolean } = {}): void {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || researchSendMode(link) === mode) return;
        const wasOff = researchSendMode(link) === 'off';
        TreeManager.patchResearchLink(treeId, { sendMode: mode });
        // Out of "only load": the first send goes through "What will be sent" (set below when changes wait).
        if (mode === 'off' || !wasOff) TreeManager.patchResearchLink(treeId, { previewDue: undefined });
        // Out of "only load": nothing goes before what piled up meanwhile was seen (held at once, the list may
        // still be loading; let go when nothing piled up), and it is said, with what would go.
        if (wasOff && DataManager.getCurrentTreeId() === treeId) {
            fpCache = null;
            TreeManager.patchResearchLink(treeId, { previewDue: true });
            void this.researchChangesReady().then(list => {
                const now = TreeManager.getTreeMetadata(treeId)?.research;
                if (!now?.previewDue || researchSendMode(now) === 'off' || DataManager.getCurrentTreeId() !== treeId) return;
                if (list && list.length === 0) {
                    TreeManager.patchResearchLink(treeId, { previewDue: undefined });
                    this.refreshResearchSyncUi();
                } else if (list && !opts.told) {
                    this.showToast(strings.sync.offPiledUp(list.length), 10000,
                        { action: { label: strings.changes.whatWillBeSent, run: () => this.showResearchChanges('send', { confirm: true }) } });
                }
            });
        }
        if (mode !== 'auto') {
            if (autoTimerTree === treeId) this.clearResearchAutoTimer();
            autoDue.delete(treeId);
        } else {
            this.researchAutoArm();
        }
        this.refreshResearchSyncUi();
    },

    /** The conflicts a write left: one person — that person; more — "Waiting for you". */
    researchShowConflicts(persons: readonly PersonId[]): void {
        this.closeResearchSyncNote();
        this.closeActionsMenu();
        const live = persons.filter(id => DataManager.getPerson(id));
        if (live.length === 1) {
            const id = live[0];
            // A77, 8a: the tree laid out round the person under the canvas overlay, then the person's dialog.
            void canvasBusy(() => TreeRenderer.setFocus(id)).then(() => this.showPersonResearchDialog(id));
            return;
        }
        this.showResearchWaiting();
    },

    /** A button of the state block / pill / data row. */
    researchSyncAction(action: string): void {
        const ctx = this.researchSyncLink();
        if (!ctx) return;
        const keepMenu = action === 'cancelLoad';
        // The element of the click, before the menu closes (its working state, or a toast for it).
        const el = activatedElement();
        if (!keepMenu) this.closeActionsMenu();
        switch (action) {
            case 'send': case 'retry': void this.researchSendNow({}, el); break;
            // "Send again" on a send taken back writes that send again (`/again`); on a discarded one, the changes go again.
            case 'sendAgain': void this.researchSendNow({ undoAgain: ctx.link.sent?.state === 'undone' }, el); break;
            case 'acceptUndo': void this.researchAcceptUndo(el); break;
            case 'sealTakeOver': {
                const url = this.activeResearchLink('seal');
                if (url) this.launchResearchLink(url);
                break;
            }
            case 'sendThenLoad': void this.researchSendNow({ thenLoad: true }, el); break;
            // §8: the changes against the research's version are one computation over the tree: under the
            // button's working state, or the canvas overlay when a menu closes on the choice.
            case 'showChanges': void changesUnder(el, () => this.showResearchChanges('send')); break;
            case 'showChangesFirst': void changesUnder(el, () => this.showResearchChanges('send', { confirm: true })); break;
            case 'showOriginals': this.showOriginalsQueue(); break;
            case 'showWritten': void changesUnder(el, () => this.showResearchChanges('written')); break;
            case 'loadNewer': void this.researchLoadNewer({}, el); break;
            case 'reload': window.location.reload(); break;
            case 'cancelLoad': this.researchCancelThenLoad(); break;
            case 'startResearch': {
                const url = this.researchStartUrl();
                if (url) this.launchResearchLink(url);
                break;
            }
            case 'installResearch': this.showResearchInstall(); break;
            case 'startAndSend': void this.sendTreeToResearch(ctx.treeId); break;
            // Blocked by the browser: the way to allow it, then asked again.
            case 'allowHow':
                void this.showResearchConnectFailed(new TypeError('blocked')).then(retry => {
                    if (retry) void this.pollResearchBridge({ reschedule: false });
                });
                break;
            case 'openResearch': {
                const url = this.activeResearchLink('open');
                if (url) this.launchResearchLink(url);
                break;
            }
            case 'downloadGedcom': void this.downloadResearchGedcom(ctx.treeId); break;
            case 'restoreBeforeLoad': void this.researchRestoreBeforeLoad(ctx.treeId); break;
            case 'changeSendMode': this.closeActionsMenu(); void this.showResearchTreeSettings(ctx.treeId); break;
            case 'showWaiting': this.showResearchWaiting(); break;
            case 'showConflicts': this.researchShowConflicts(this.researchWrittenConflictPersons(ctx.treeId)); break;
            case 'showConflict': this.researchShowOneConflict(ctx.treeId); break;
            case 'removedAsk': void this.showResearchRemovedAsk(ctx.treeId); break;
            case 'conflicts': this.openResearchSyncMenu(); break;
            case 'decideInResearch': {
                const url = this.researchDecideUrl(ctx.treeId);
                if (url) this.launchResearchLink(url);
                break;
            }
            case 'gotIt':
                patchResearchAutoState(ctx.treeId, { modeSeen: this.researchModeOf(ctx.link.id, ctx.link) });
                this.refreshResearchSyncUi();
                break;
            case 'offerYes':
                patchResearchAutoState(ctx.treeId, { offerSeen: true });
                this.setResearchSendMode(ctx.treeId, 'auto');
                break;
            case 'offerNo':
                patchResearchAutoState(ctx.treeId, { offerSeen: true });
                this.refreshResearchSyncUi();
                break;
            case 'introSeen':
                noteResearchAutoIntroSeen();
                this.refreshResearchSyncUi();
                break;
            case 'introChange':
                noteResearchAutoIntroSeen();
                this.closeResearchSyncNote();
                void this.showResearchTreeSettings(ctx.treeId);
                this.refreshResearchSyncUi();
                break;
        }
    },

    /**
     * The last write's conflicts are still open here, as its block counts them: one of the people it
     * named has an open conflict; none named, any open in the tree. A count that outlived them keeps
     * no write as news (1031).
     */
    researchWrittenConflictsOpen(treeId: TreeId): boolean {
        const lw = researchAutoState(treeId).lastWritten;
        if (!lw || !((lw.conflicts ?? 0) > 0)) return false;
        if (DataManager.getCurrentTreeId() !== treeId) return true;
        const persons = (lw.persons ?? []) as PersonId[];
        return persons.length
            ? persons.some(id => !!DataManager.getPerson(id) && this.personOpenConflicts(id).length > 0)
            : this.researchOpenConflictTotal(treeId) > 0;
    },

    /** The persons the last write's conflicts are about, while they are still open. */
    researchWrittenConflictPersons(treeId: TreeId): PersonId[] {
        const persons = (researchAutoState(treeId).lastWritten?.persons ?? []) as PersonId[];
        // The research's version not loaded: its new conflicts are not in this tree yet — the people it named.
        const kind = this.currentResearchSyncState().core;
        if (kind === 'writtenConflicts' || (kind === 'rejected' && this.researchUndoneConflicts(treeId) > 0)) {
            const held = kind === 'writtenConflicts' ? (this.researchHeld(treeId)?.takeovers ?? []) as PersonId[] : [];
            return [...new Set([...persons, ...held])].filter(id => DataManager.getPerson(id));
        }
        return persons.filter(id => this.personOpenConflicts(id).length > 0);
    },

    /**
     * The conflicts a write named, when every one is between the same two sends' devices (spec 094 K2.4):
     * those devices; null otherwise (one with the research's own value, none known, or different pairs).
     */
    researchConflictsDevices(treeId: TreeId, ids: readonly string[]): ConflictDeviceWords | null {
        const pc = inDeviceMode() ? deviceComputerName() : '';
        return sharedConflictWords(ids.map(id => conflictDeviceWords(researchConflictSides(treeId, id), undefined, pc)));
    },

    /** "Decide in the research (research)": the one open conflict of the one person, when the research announced the link. */
    researchDecideUrl(treeId: TreeId): string | null {
        if (!this.researchLinkAvailable('conflict')) return null;
        // The one conflict the write's reply named (it may not be in this tree yet).
        const named = researchAutoState(treeId).lastWritten?.conflictIds ?? [];
        if (named.length === 1) return this.activeResearchLink('conflict', { conflict: named[0], conflictDo: 'decide' });
        if (named.length > 1) return null;
        const persons = this.researchWrittenConflictPersons(treeId);
        if (persons.length !== 1) return null;
        const open = this.personOpenConflicts(persons[0]);
        return open.length === 1 && open[0].id ? this.activeResearchLink('conflict', { conflict: open[0].id, conflictDo: 'decide' }) : null;
    },

    /**
     * The one conflict the last write left, when the app can decide it by a
     * side (DEV §6.2): its person (the first of a couple's two), its id and
     * the line saying whom and what the menu's "Show" leads to. Null: more
     * than one, none known here, or one decided in the research only.
     */
    researchShowConflictTarget(treeId: TreeId): { personId: PersonId; conflictId: string; lead: string; devices: ConflictDeviceWords | null } | null {
        const named = researchAutoState(treeId).lastWritten?.conflictIds ?? [];
        if (named.length > 1) return null;
        // Named by the write: wherever it is shown here; unnamed: one person with one open conflict (as "Decide in the research (research)").
        const persons = named.length === 1 ? Object.keys(DataManager.getData().persons) as PersonId[] : this.researchWrittenConflictPersons(treeId);
        if (named.length === 0 && persons.length !== 1) return null;
        const found = new Map<string, { personId: PersonId; conflict: ResearchConflict }>();
        for (const personId of persons) {
            for (const c of this.researchConflictsOf(personId)) {
                const id = researchConflictRef(c.id);
                if (c.status !== 'open' || !id || (named.length === 1 && id !== named[0]) || found.has(id)) continue;
                found.set(id, { personId, conflict: c });
            }
        }
        if (found.size !== 1) return null;
        const [[conflictId, { personId, conflict }]] = [...found];
        const person = DataManager.getPerson(personId);
        if (!person || !this.researchConflictDecidable(conflict, person)) return null;
        // Between two sends of two devices (spec 094 K2.4): whose edits, after whom and what.
        const devices = conflictDeviceWords(researchConflictSides(treeId, conflictId));
        return { personId, conflictId, devices, lead: [shownNameOrEmpty(person), researchConflictTitle(conflict), devices ? conflictDevicePair(devices) : ''].filter(Boolean).join(' · ') };
    },

    /** "Show" (DEV §6.2): the person's "What the research knows" at the conflict's card; else the conflicts as before. */
    researchShowOneConflict(treeId: TreeId): void {
        const target = this.researchShowConflictTarget(treeId);
        if (!target) {
            this.researchShowConflicts(this.researchWrittenConflictPersons(treeId));
            return;
        }
        this.closeResearchSyncNote();
        this.closeActionsMenu();
        // A77, 8a: the tree laid out round the person under the canvas overlay, then the dialog at the conflict.
        void canvasBusy(() => TreeRenderer.setFocus(target.personId))
            .then(() => this.showPersonResearchDialog(target.personId, { conflict: target.conflictId }));
    },

    /** What a delete adds in an archive the research already wrote to: it is set aside there, not lost. */
    researchArchiveDeleteNote(): { tag: string; text: string } | undefined {
        const ctx = this.researchSyncLink();
        if (!ctx || !researchReachable() || !this.researchSyncCapable(ctx.link.id)) return undefined;
        if (this.researchModeOf(ctx.link.id, ctx.link) !== 'archive') return undefined;
        // The archive has the tree: it came from there, or a send was written there.
        if (!ctx.link.head && !researchAutoState(ctx.treeId).lastWritten) return undefined;
        return { tag: strings.sync.archiveTag, text: strings.sync.archiveDeleteNote };
    },

    // ==================== SHOWING IT ====================

    /** Redraw everything that shows the state (menu block, ⋯ dot, toolbar). */
    refreshResearchSyncUi(): void {
        void this.researchTitlesCatchUp();
        void this.researchMarriageOrderCatchUp();
        this.refreshActionMenuBadges();
        this.renderResearchSyncPill();
        // "Only in browser" depends on what the research holds.
        this.refreshUnsavedForResearch();
        // A bridge that says whether it knows what variants connect: the view links show or go.
        this.viewLinksBridgeChanged();
        // The conflicts' cards: how they are decided here, and whether sending comes first.
        this.refreshResearchConflictCards();
        // The switcher's research marks (the open tree's own ask answered; spec 011).
        this.refreshResearchMarks();
        // The Sample tag of a tree whose research `strom demo` made: its status says so (spec 143 K2).
        this.setCurrentTreeTag(this.phoneResearchTreeName() ? null : TreeManager.getActiveTreeMetadata());
        // Source images left out of the research's file: loadable while its bridge runs.
        this.researchImagesBridgeChanged();
        // Materials: the research's capabilities remembered, the person's section and the cards' counts.
        this.materialsBridgeChanged();
        // The spelling suggestions of the research (spec 021 §4): the dialog's state follows the bridge.
        this.surnameSuggestBridgeChanged();
        // The archives' group and window (spec 206): the last known state once the bridge is gone, the fresh one when it is back.
        this.archivesBridgeChanged();
        // The sources of houses (spec 209): their row and window know the bridge is gone, or back.
        this.houseRegionsBridgeChanged();
        // Kinds of history in Settings (spec 035 §5): the Search column follows the bridge, up or gone.
        this.historyKindsBridgeChanged();
        // The Research overview open without following: drawn from what the bridge says now (spec 057 §7.2).
        this.syncOverviewViewing();
        // The Table's agent and queue cells without following (spec 057 §7.4): drawn again when what the bridge says changed.
        this.tableResearchAgentChanged();
    },

    /**
     * A research that keeps titles now (updated from 1.12) and never got this
     * tree's: they stayed here while it did not know them, or the tree went
     * before it said so (B18-1). The open tree in step with it holds titles
     * its version lacks, so that version — the one loaded, or the send it
     * wrote — is the tree without them: its fingerprint and the kept copy say
     * so, and the titles are changes to send ("What will be sent", the next
     * send). A send still in its inbox is waited for; one discarded or taken
     * back there waits for the user's next step as it does.
     */
    async researchTitlesCatchUp(): Promise<void> {
        if (titlesCatchingUp) return;
        const ctx = this.researchSyncLink();
        if (!ctx || DataManager.isReadOnly() || DataManager.isTreeLocked()) return;
        const features = this.researchStatusOf(ctx.link.id)?.features;
        if (researchHasTitles(ctx.link, features) || !features?.includes(TITLES_FEATURE) || ctx.link.sent?.state === 'pending') return;
        if (!hasTitles(DataManager.getData())) return;
        titlesCatchingUp = true;
        try {
            // The copy read first (the changes per person count from it).
            await this.researchChangesReady();
            const now = this.researchSyncLink();
            if (!now || now.treeId !== ctx.treeId || researchHasTitles(now.link, features) || now.link.sent?.state === 'pending') return;
            const { treeId, link } = now;
            const data = DataManager.getData();
            if (!hasTitles(data)) return;
            const fps = this.researchSyncFingerprints(treeId, link);
            const sentHere = link.sent?.state === 'written' && fps.current === link.sent.fingerprint;
            if (!fps.matchesBase && !sentHere) return;
            const bare = contentFingerprint(withoutTitles(data));
            if (bare === fps.current) return;
            await this.researchRetagCopy(treeId, [link.fingerprint, ...(sentHere ? [link.sent!.fingerprint] : [])], bare, withoutTitles);
            TreeManager.patchResearchLink(treeId, {
                ...(fps.matchesBase ? { fingerprint: bare } : {}),
                ...(sentHere ? { sent: { ...link.sent!, fingerprint: bare } } : {}),
            });
            fpCache = null;
        } finally {
            titlesCatchingUp = false;
        }
        this.refreshResearchSyncUi();
        this.researchAutoArm();
    },

    /**
     * A research that does not keep an order of marriages set by hand (1.37:
     * no `person.marriageOrder`) gives its version back in an order of its own,
     * and the order stays here (keepMarriageOrder). Where the order (withMarriageOrderOf) is all the
     * open tree has that the research's version lacks, it is nothing to send:
     * the research would write nothing of it ("Send" lit for good, a send
     * taking 0 changes; cross-version N2 of 3.33.0). The kept copy and the tie's
     * fingerprint take this tree's order, so the tree is in step; the research
     * menu says the order stays in the app only (researchOlderBlockHtml).
     */
    async researchMarriageOrderCatchUp(): Promise<void> {
        if (orderCatchingUp) return;
        const ctx = this.researchSyncLink();
        if (!ctx || DataManager.isReadOnly() || DataManager.isTreeLocked()) return;
        const features = this.researchStatusOf(ctx.link.id)?.features;
        if (!features || features.includes(MARRIAGE_ORDER_FEATURE) || ctx.link.sent?.state === 'pending') return;
        if (!hasManualMarriageOrder(DataManager.getData())) return;
        orderCatchingUp = true;
        try {
            await this.researchChangesReady();
            const now = this.researchSyncLink();
            if (!now || now.treeId !== ctx.treeId || now.link.sent?.state === 'pending') return;
            const base = this.researchChangesBase();
            if (!base || base === 'same' || base.treeId !== now.treeId) return;
            const { treeId, link } = now;
            const data = DataManager.getData();
            const fps = this.researchSyncFingerprints(treeId, link);
            const asHere = (copyData: StromData): StromData => withMarriageOrderOf(copyData, data);
            const standsBase = researchBaseStands(link);
            const sentHere = link.sent?.state === 'written' && !standsBase;
            // The fingerprint the research's version has here: the tree with the research's order is that version.
            const target = standsBase ? link.fingerprint : sentHere ? link.sent!.fingerprint : '';
            const back = withMarriageOrderOf(data, base.base);
            if (!target || back === data || fingerprintLike(back, target) !== target) return;
            await this.researchRetagCopy(treeId, [link.fingerprint, ...(link.sent?.fingerprint ? [link.sent.fingerprint] : [])].filter((f): f is string => !!f), fps.current, asHere);
            TreeManager.patchResearchLink(treeId, {
                ...(standsBase ? { fingerprint: fps.current } : {}),
                ...(sentHere ? { sent: { ...link.sent!, fingerprint: fps.current } } : {}),
            });
            fpCache = null;
        } finally {
            orderCatchingUp = false;
        }
        this.refreshResearchSyncUi();
    },

    /**
     * Does the research hold this tree's edits, so the "only in browser"
     * pill need not show? Yes when it has everything (in sync, or the last
     * send taken in), and while edits are fresh — they go within minutes;
     * no once they stay unsent for RESEARCH_HOLD_MS (the bridge down, refused,
     * by hand and not sent). `until`: when a "yes" turns into "no".
     * Only on a computer, for a research that says what it takes, and never
     * while the tree has portraits, couples' photos or attachments no file
     * copy holds: the research does not keep those (spec 108 K1b.1) — unless
     * it keeps them and a write handed them over (researchArchiveHoldsMedia).
     * `photos`: it holds everything but those (the indicator says it is the
     * photos; `until`, if any, is when the rest stops being held too).
     */
    researchHoldsTree(treeId: TreeId, now = Date.now()): { holds: boolean; until?: number; photos?: boolean } {
        const meta = TreeManager.getTreeMetadata(treeId);
        const link = meta?.research;
        if (!link || !researchReachable() || !researchLinksEnabled() || !this.researchSyncCapable(link.id)) return { holds: false };
        const rest = this.researchHoldsTreeText(treeId, now);
        if (browserMediaSafe(this.researchTreeMediaFp(treeId, meta), meta.fileCopyMediaFp, this.researchArchiveHoldsMedia(treeId))) return rest;
        return rest.holds ? { holds: false, photos: true, ...(rest.until ? { until: rest.until } : {}) } : { holds: false };
    },

    /** researchHoldsTree without the pictures: the tree's data is in the research or on its way (a linked tree only). */
    researchHoldsTreeText(treeId: TreeId, now: number): { holds: boolean; until?: number } {
        const meta = TreeManager.getTreeMetadata(treeId);
        const link = meta?.research;
        if (!meta || !link) return { holds: false };
        const st = researchAutoState(treeId);
        const sentGone = link.sent?.state === 'discarded' || link.sent?.state === 'undone';
        let unsent: boolean;
        if (treeId === DataManager.getCurrentTreeId()) {
            const fps = this.researchSyncFingerprints(treeId, link);
            unsent = !fps.matchesBase && (sentGone || fps.current !== link.sent?.fingerprint);
        } else {
            unsent = sentGone || !!st.unsentSince;
        }
        if (!unsent) return { holds: true };
        const since = Date.parse(st.unsentSince ?? (sentGone ? link.sent?.at ?? '' : meta?.changedAt ?? ''));
        if (!Number.isFinite(since)) return { holds: false };
        const until = since + RESEARCH_HOLD_MS;
        return now < until ? { holds: true, until } : { holds: false };
    },

    /**
     * The tree's research keeps its portraits, couples' photos and attachments (spec 108 K2.6): it says
     * `media.app` (not asked in this page: its word at the write) and a write of this tree handed them over.
     */
    researchArchiveHoldsMedia(treeId: TreeId): boolean {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link) return false;
        const features = this.researchStatusOf(link.id)?.features;
        return archiveHoldsAppMedia({ keeps: features ? researchKeepsAppMedia({ features }) : null, researchId: link.id,
            sentTo: researchAutoState(treeId).appMediaSent });
    },

    /** The tree's fingerprint of the pictures and files only the browser keeps: the open one's from memory. */
    researchTreeMediaFp(treeId: TreeId, meta: TreeMetadata): string | undefined {
        if (treeId !== DataManager.getCurrentTreeId()) return meta.mediaFp;
        const data = DataManager.getData();
        if (mediaFpCache?.treeId !== treeId || mediaFpCache.data !== data) {
            mediaFpCache = { treeId, fp: browserMediaFingerprint(data), data };
        }
        return mediaFpCache.fp;
    },

    /** The state block at the top of the research menu: its tone, text and actions (null when there is none). */
    researchSyncBlockData(): ResearchSyncBlock | null {
        const state = this.currentResearchSyncState();
        if (state.kind === 'none') return null;
        const s = strings.sync;
        const ctx = this.researchSyncLink();
        const link = ctx?.link;
        const treeId = ctx?.treeId;
        const archive = !!link && this.researchModeOf(link.id, link) === 'archive';
        // Shown as an archive: one, or a research waiting for its agent (a switch of mode is the real one's).
        const shownArchive = archive || (!!link && this.researchAgentAway(link.id, link));
        const auto = researchSendMode(link) === 'auto';
        const autoState = treeId ? researchAutoState(treeId) : {};
        type Action = ResearchSyncBlockAction;
        type Block = { tone: 'warn' | 'neutral' | 'quiet'; title: string; sub?: string; note?: string; actions?: Action[]; lead?: string; spinner?: boolean };
        const changed = treeId ? when(TreeManager.getTreeMetadata(treeId)?.changedAt) : '';
        const edits = Math.max(1, autoState.edits ?? 1);
        const rt = link ? runtime.get(link.id) : undefined;
        // A research tree on a computer can always be started (announced or not); while the research is not known
        // to be on this computer, the way to install it goes beside.
        const start: Action[] = this.researchStartUrl()
            ? [{ action: 'startResearch', label: s.startResearch },
                ...(this.researchKnownHere() ? [] : [{ action: 'installResearch', label: strings.research.awaitingNotInstalled, asLink: true }])]
            : [];
        const blocks: Record<Exclude<ResearchSyncKind, 'none'>, () => Block> = {
            inSync: () => ({ tone: 'quiet', title: s.stateInSync,
                sub: s.sinceTime(when(link?.sent?.state === 'written' ? link.sent.closedAt : link?.syncedAt)) }),
            written: () => {
                const lw = autoState.lastWritten;
                const persons = treeId ? this.researchWrittenConflictPersons(treeId) : [];
                // Known persons: while one of them still has an open conflict; unknown ones: the research's count.
                const conflicts = persons.length > 0 || !lw?.persons?.length ? lw?.conflicts ?? 0 : 0;
                const asks = treeId ? this.researchDeletedAsks(treeId).length : 0;
                const parts = [shownArchive ? '' : lw?.changes ? s.changesN(lw.changes) : '', conflicts > 0 ? s.conflictsN(conflicts) : '', asks > 0 ? s.asksToDecide(asks) : ''].filter(Boolean);
                const actions: Action[] = asks > 0 && !(conflicts > 0) ? [{ action: 'showWaiting', label: s.showConflicts, asLink: true }] : [];
                // The one conflict decidable here: "Show" at its card, whom and what said above it (DEV §6.2).
                const show = conflicts > 0 && treeId ? this.researchShowConflictTarget(treeId) : null;
                if (show) {
                    actions.push({ action: 'showConflict', label: strings.conflict.show });
                } else if (conflicts > 0) {
                    const one = persons.length === 1 ? DataManager.getPerson(persons[0]) : null;
                    const name = one ? shownNameOrEmpty(one) : '';
                    actions.push({ action: 'showConflicts', label: name ? `${name} ›` : `${s.showConflicts} ›`, asLink: true });
                    if (treeId && this.researchDecideUrl(treeId)) actions.push({ action: 'decideInResearch', label: s.decideInResearch, asLink: true });
                    // Several between the same two devices' sends: that pair (one is said in the lead).
                    const devices = treeId ? this.researchConflictsDevices(treeId, lw?.conflictIds ?? []) : null;
                    if (devices) parts.push(conflictDevicePair(devices));
                }
                return { tone: 'quiet', title: s.writtenAt(when(lw?.at)), sub: parts.join(' · ') || undefined, actions, lead: show?.lead };
            },
            writtenConflicts: () => {
                const lw = autoState.lastWritten;
                const conflicts = treeId ? this.researchHeldConflictCount(treeId, state.sent) : 0;
                const persons = treeId ? this.researchWrittenConflictPersons(treeId) : [];
                const one = persons.length === 1 ? DataManager.getPerson(persons[0]) : null;
                const name = one ? shownNameOrEmpty(one) : '';
                const actions: Action[] = [];
                // The one conflict decidable here: "Show" at its card, whom and what said above it (DEV §6.2).
                const show = conflicts > 0 && treeId ? this.researchShowConflictTarget(treeId) : null;
                if (show) {
                    actions.push({ action: 'showConflict', label: strings.conflict.show });
                } else {
                    if (treeId && this.researchDecideUrl(treeId)) actions.push({ action: 'decideInResearch', label: s.decideInResearch, asLink: true });
                    if (persons.length) actions.push({ action: 'showConflicts', label: name ? `${name} ›` : `${s.showConflicts} ›`, asLink: true });
                }
                const asks = treeId ? this.researchDeletedAsks(treeId).length : 0;
                if (asks > 0 && conflicts === 0) actions.push({ action: 'showWaiting', label: s.showConflicts, asLink: true });
                actions.push({ action: 'loadNewer', label: s.loadVersion, asLink: true });
                // How the research is reached, said beside the conflict (it outranks the connection as the state).
                const conn = link ? this.researchConnectionNote(link.id) : null;
                // The research's value stands there only while a conflict really is open.
                const at = s.writtenAt(when(lw?.at ?? state.sent?.closedAt));
                // Between two devices' sends (the one in the lead, or several of the same pair): what stays here
                // and what stands in the research said by device, not as the app's value and the research's.
                const devices = conflicts > 0 && treeId ? (show ? show.devices : this.researchConflictsDevices(treeId, lw?.conflictIds ?? [])) : null;
                const held = devices ? strings.conflict.heldFrom(devices.user, devices.research) : s.writtenConflictsSub;
                return { tone: conn && conn.warn ? 'warn' : 'neutral', title: conflicts > 0 ? s.flyConflict(conflicts) : at,
                    sub: [conn ? `${conn.title}.` : '', conn?.sub ?? '', conflicts > 0 ? at : '', asks > 0 ? `${s.asksToDecide(asks)}.` : '', conflicts > 0 ? held : ''].filter(Boolean).join(' '), actions, lead: show?.lead };
            },
            unsent: () => ({ tone: 'warn', title: s.stateUnsentShort, sub: changed ? s.changedAt(changed) : undefined, actions: [{ action: 'send', label: s.send }] }),
            notTaken: () => ({ tone: 'neutral', title: s.stateUnsentShort, ...(state.sent?.changes === 0 ? { sub: s.notTakenSub } : {}),
                // The way out when a send brings the same answer again: its version.
                actions: [{ action: 'send', label: s.send }, { action: 'loadNewer', label: s.loadVersion, asLink: true }] }),
            sentPending: () => ({ tone: 'neutral', title: s.stateSent(when(state.sent?.at), state.sent?.changes ?? null),
                sub: s.statePendingSub, actions: this.researchLinkAvailable('open') ? [{ action: 'openResearch', label: s.openResearch, asLink: true }] : [] }),
            newer: () => {
                const at = rt?.status?.headAt;
                return { tone: 'neutral', title: s.stateNewer, sub: s.newerSub(at ? when(at) : ''), actions: [{ action: 'loadNewer', label: s.load }] };
            },
            // The last send left changes unwritten: amber (a dot) until the list was seen, then neutral; until the next send.
            notWritten: () => {
                const nw = autoState.notWritten;
                const m = (nw?.items.length ?? 0) + (nw?.unexplained ?? 0);
                // The archive still holds what was not written (a removal taken back there, audit 017 a-D2), or another
                // window removed the person there (`sync.removed`): its version at once.
                // Or the research has a newer version since (it may have settled them there): that one to load.
                const kept = !!nw?.items.some(i => i.why === 'kept' || i.why === 'removed') || state.core === 'newer';
                // Nothing written, its changes named by codes: "The research did not take N changes" (R15).
                const title = nw?.codes && nw.written === 0 ? s.notTakenTitle(m) : s.writtenCount(nw?.written ?? 0, m).replace(/\.$/, '');
                return { tone: nw?.seen ? 'neutral' : 'warn', title,
                    sub: s.notWrittenSub(when(nw?.at)), actions: [{ action: 'showWritten', label: s.showConflicts, asLink: true },
                        ...(kept ? [{ action: 'loadNewer' as const, label: s.loadVersion, asLink: true }] : [])] };
            },
            // Out of "only load": what piled up meanwhile, nothing goes before it is seen.
            piled: () => {
                const n = this.researchChangesShown()?.length ?? 0;
                return { tone: 'neutral', title: n ? strings.treeSettings.piled(n) : s.stateUnsentShort,
                    actions: [{ action: 'showChangesFirst', label: strings.treeSettings.whatWillBeSent }] };
            },
            // The research's version loaded within the hour: the way back in sight (later only the menu row).
            loaded: () => {
                const lb = treeId ? this.researchLoadBackup(treeId) : null;
                return { tone: 'quiet', title: s.loadedTitle(when(lb?.at)), actions: [{ action: 'restoreBeforeLoad', label: s.restoreBeforeLoad, asLink: true }] };
            },
            // Only loading: a quiet line in place of the state, with the way to change it.
            // A showcase only reads its research (spec 143 K4.1): no way to change it to sending.
            off: () => ({ tone: 'quiet', title: s.sendOffLine, actions: inShowcase() ? [] : [{ action: 'changeSendMode', label: s.sendOffChange, asLink: true }] }),
            // Send goes as any send (by hand through "What will be sent"); the newer version loads only when asked (V-I).
            unsentAndNewer: () => ({ tone: 'warn', title: s.stateUnsentShort, sub: s.unsentNewerSub, actions: [{ action: 'send', label: s.send }] }),
            waitThenLoad: () => ({ tone: 'neutral', title: s.stateSent(when(state.sent?.at), state.sent?.changes ?? null),
                sub: s.waitThenLoadSub, actions: [{ action: 'cancelLoad', label: s.cancelLoad, asLink: true }] }),
            // Stuck or blocked by the browser: the way out first, starting the research always beside it (never neither).
            bridgeDown: () => rt?.busy
                ? { tone: 'quiet', title: rt.slow ? s.stateSlow : s.stateBusy, sub: rt.slow ? s.slowSub : s.busySub }
                : rt?.why === 'hung'
                ? { tone: 'warn', title: s.stateNotResponding, sub: s.notRespondingSub, actions: start.map(a => ({ ...a, asLink: true })) }
                : rt?.why === 'denied'
                    ? { tone: 'warn', title: s.stateBlocked, sub: blockedSub(), actions: [{ action: 'allowHow', label: s.allowHow }, ...start.map(a => ({ ...a, asLink: true }))] }
                : rt?.why === 'refused'
                    ? { tone: 'warn', title: s.stateAddressRefused, sub: s.addressRefusedSub, actions: start }
                    : { tone: 'quiet', title: s.stateBridgeDown, sub: s.bridgeDownSub, actions: start.map(a => ({ ...a, asLink: true })) },
            // The fact first (menu 1020 §2.7, 2b): the research is not running; the changes and when, the sentence in the tooltip.
            unsentBridgeDown: () => ({ tone: 'warn', title: s.stateBridgeDown, sub: changed ? s.changedAt(changed) : undefined, note: s.unsentBridgeDownSub,
                actions: this.researchLinkAvailable('send') ? [{ action: 'startAndSend', label: s.startAndSend }] : start }),
            refused: () => ({ tone: 'warn', title: s.stateRefused,
                sub: [state.reason, s.staysHere].filter(Boolean).join(' '), actions: [{ action: 'retry', label: s.retry }] }),
            rejected: () => state.sent?.state === 'undone'
                ? this.researchUndoneBlock(treeId, auto, state.sent)
                : state.sent?.failed
                    ? { tone: 'warn', title: s.stateFailed(when(state.sent?.at)), sub: s.failedSub(''),
                        actions: [{ action: 'sendAgain', label: s.sendAgain }] }
                : ({ tone: 'warn', title: s.stateRejected(when(state.sent?.at)),
                sub: auto
                    ? s.rejectedAutoSub(when(state.sent?.closedAt), state.sent?.reason ?? '')
                    : [s.rejectedSub(when(state.sent?.closedAt)), state.sent?.reason ? `(${state.sent.reason})` : ''].filter(Boolean).join(' '),
                actions: [{ action: 'sendAgain', label: s.sendAgain }] }),
            stale: () => ({ tone: 'warn', title: s.stateStale, sub: s.staleSub, actions: [{ action: 'reload', label: strings.storageSafety.reload }] }),
            safari: () => ({ tone: 'neutral', title: s.stateSafari, sub: s.safariSub, actions: [{ action: 'downloadGedcom', label: s.downloadGedcom, asLink: true }] }),
            autoWaiting: () => ({ tone: 'quiet', title: s.autoWaitingTitle,
                // When they go only while the bridge is confirmed running (audit 017 a-D6).
                sub: [changed ? s.changedAt(changed) : '', rt?.up && this.researchAutoDueClock(treeId) ? s.autoSendsAt(this.researchAutoDueClock(treeId)) : ''].filter(Boolean).join(' · ') || undefined,
                actions: [{ action: 'send', label: s.sendNow, asLink: true }] }),
            // An archive, or a research waiting for its agent: a send is written at once.
            sending: () => ({ tone: 'quiet', title: shownArchive ? s.markWriting : s.markSending, spinner: true }),
            // A send left unfinished and the research not running (1216): it waits, no spinner; its answer is asked
            // once the research runs. Not running is said in its words (never beside "Sending…").
            sendWaits: () => {
                const conn = link ? this.researchConnectionNote(link.id) : null;
                const thenLoad = !!state.sent?.thenLoad;
                const writes = !!state.sent?.writing || archive;
                const sub = conn?.warn ? `${conn.title}. ${conn.sub}`
                    : !thenLoad ? s.sendWaitsSub : writes ? s.waitsResearchSub : `${s.stateBridgeDown}. ${s.waitThenLoadSub}`;
                return { tone: conn?.warn ? 'warn' : 'quiet', title: thenLoad ? s.waitsResearch : s.sendWaitsTitle, sub,
                    actions: [...start.map(a => ({ ...a, asLink: true })), ...(thenLoad ? [{ action: 'cancelLoad', label: s.cancelLoad, asLink: true }] : [])] };
            },
            autoBridgeDown: () => shownArchive
                ? { tone: 'warn', title: s.archiveBridgeDownSince(whenMs(rt?.downSince ?? 0) || changed), sub: s.archiveBridgeDownSub(edits), actions: start }
                : { tone: 'warn', title: s.stateBridgeDown, sub: s.autoBridgeDownSub(changed), actions: start },
            writeHeld: () => {
                const held = state.held ?? { kind: 'seal' as const, said: '' };
                const text = this.researchWriteHeldText(held, !!state.ahead);
                // Never sent again by itself: "Send again" only after a refusal, once things are settled there.
                return { tone: 'warn', title: text.title, sub: text.sub,
                    actions: [...this.researchSealAction(held), ...(state.ahead ? [] : [{ action: 'sendAgain', label: s.sendAgain, asLink: true }])] };
            },
            autoPaused: () => ({ tone: 'warn', title: s.stateRefused,
                sub: [state.reason ? `${state.reason}.` : '', s.autoStoppedSub].filter(Boolean).join(' '), actions: [{ action: 'sendAgain', label: s.sendAgain }] }),
            switched: () => archive
                ? { tone: 'neutral', title: s.switchedToArchiveTitle, sub: s.switchedToArchiveSub, actions: [{ action: 'gotIt', label: s.gotIt, asLink: true }] }
                : { tone: 'neutral', title: s.switchedToAgentTitle, sub: s.switchedToAgentSub, actions: [{ action: 'gotIt', label: s.gotIt, asLink: true }] },
            offerAuto: () => ({ tone: 'neutral', title: s.offerAutoTitle,
                actions: [{ action: 'offerYes', label: s.offerAutoYes }, { action: 'offerNo', label: s.offerAutoNo, asLink: true }] }),
            autoIntro: () => ({ tone: 'neutral', title: s.autoIntroTitle, sub: s.autoWhen,
                actions: [{ action: 'introSeen', label: s.gotIt, asLink: true }, { action: 'introChange', label: s.autoIntroChange, asLink: true }] }),
        };
        const b = blocks[state.kind]();
        // How the research is reached, said in every other state too (A1): not running, stuck, or turning this app down.
        const connNote = link ? this.researchConnectionNote(link.id) : null;
        if (connNote && !['bridgeDown', 'unsentBridgeDown', 'autoBridgeDown', 'writtenConflicts', 'rejected', 'safari', 'stale', 'sendWaits'].includes(state.kind)) {
            b.sub = [b.sub, `${connNote.title}.`, connNote.sub].filter(Boolean).join(' ');
            if (connNote.warn) b.tone = 'warn';
        }
        // The bridge there but busy working its state out: no "not running", no way to start it.
        if (rt && !rt.up && rt.busy && ['unsentBridgeDown', 'autoBridgeDown'].includes(state.kind)) {
            b.tone = 'quiet';
            b.title = rt.slow ? s.stateSlow : s.stateBusy;
            b.note = undefined;
            b.sub = [b.sub, rt.slow ? s.slowSub : s.busySub].filter(Boolean).join(' ');
            b.actions = [];
        }
        // The bridge there but stuck, or answering not to this app: said as such whatever waits (B4, B5).
        if (rt && !rt.up && (rt.why === 'hung' || rt.why === 'refused' || rt.why === 'denied') && ['unsentBridgeDown', 'autoBridgeDown'].includes(state.kind)) {
            b.tone = 'warn';
            if (rt.why === 'denied') {
                // The changes wait; what keeps them is the browser (starting the research only beside, never neither).
                b.title = s.stateBlocked;
                b.sub = [s.staysHere, blockedSub()].join(' ');
                b.actions = [{ action: 'allowHow', label: s.allowHow }, ...start.map(a => ({ ...a, asLink: true }))];
            } else {
                b.title = rt.why === 'hung' ? s.stateNotResponding : s.stateAddressRefused;
                b.sub = [b.sub, rt.why === 'hung' ? s.notRespondingSub : s.addressRefusedSub].filter(Boolean).join(' ');
            }
        }
        // A switch of mode not yet acknowledged: said under the state, with its "Got it".
        if (state.switchedNote) {
            b.sub = [b.sub, archive ? s.switchedToArchiveTitle : s.switchedToAgentTitle].filter(Boolean).join(' · ');
            b.actions = [...(b.actions ?? []), { action: 'gotIt', label: s.gotIt, asLink: true }];
        }
        // Changes per person: how many people, and "What will be sent ›" / "What was written ›".
        if (['unsent', 'autoWaiting', 'unsentBridgeDown', 'unsentAndNewer', 'notTaken'].includes(state.kind)) {
            const list = this.researchChangesShown();
            if (list && list.length > 0) {
                // The facts on one line (menu 1020 §2.2): "2 people changed · 14:32", not "… · Changed 14:32".
                const timeOnly = (state.kind === 'unsent' || state.kind === 'unsentBridgeDown') && !!changed && b.sub === s.changedAt(changed);
                // The time never stands alone on a line of a narrow block: "· 16:01" stays with the word before it,
                // and a 12-hour time keeps its "PM" ("11:13 PM" is one word).
                const facts = timeOnly ? changed.replace(/\s/g, '\u00a0') : b.sub;
                b.sub = [strings.changes.personsChanged(list.length), facts].filter(Boolean).join(timeOnly ? '\u00a0·\u00a0' : ' · ');
                b.actions = [...(b.actions ?? []), { action: 'showChanges', label: strings.changes.whatWillBeSent, asLink: true }];
            }
        } else if (state.kind === 'written' && treeId && ((w) => !!w && w.list.length + w.other.length + w.more > 0)(researchWrittenList(treeId)) && researchSendMode(link) !== 'off') {
            b.actions = [...(b.actions ?? []), { action: 'showWritten', label: strings.changes.whatWasWritten, asLink: true }];
        }
        // Changes of an older send taken back, left behind by Send again of a later one (R3 keeps them out of
        // Send again, a copy never writes them): said with the way to see the difference, never silent.
        const behind = this.researchUndoneLeftBehind();
        if (behind && !['rejected', 'stale', 'safari', 'sending'].includes(state.kind)) {
            b.tone = 'warn';
            const from = otherDeviceWords(behind.client);
            b.sub = [b.sub, s.leftBehind(when(behind.at)), from ? strings.research.sentFromDevice(from) : ''].filter(Boolean).join(' ');
            if (!(b.actions ?? []).some(a => a.action === 'loadNewer')) b.actions = [...(b.actions ?? []), { action: 'loadNewer', label: s.loadVersion, asLink: true }];
        }
        // Whether a person comes back or goes, asked by a send and not decided there yet: said in any state
        // but those that come first, with Decide (the question again).
        const asks = treeId ? this.researchRemovedAsks(treeId) : [];
        if (asks.length && !['stale', 'safari', 'sending'].includes(state.kind)) {
            b.tone = 'warn';
            b.sub = [b.sub, strings.conflict.person.blockLine(asks.length)].filter(Boolean).join(' ');
            b.actions = [{ action: 'removedAsk', label: strings.conflict.person.decide }, ...(b.actions ?? [])];
        }
        // ("Only load from the research" is the quiet `off` block; a real state of the research outranks it.
        // "Restore the state before loading" is the `loaded` block for an hour, then a row of the menu.)
        return { kind: state.kind, tone: b.tone, title: b.title, sub: b.sub, ...(b.note ? { note: b.note } : {}), actions: b.actions ?? [], ...(b.lead ? { lead: b.lead } : {}), spinner: !!b.spinner,
            sendingNow: !!treeId && sendingTree === treeId };
    },

    /** Send by hand shows "What will be sent" first (not skipped for this tree, or due after "only load"). */
    researchSendPreviews(): boolean {
        const ctx = this.researchSyncLink();
        return !!ctx && researchSendMode(ctx.link) !== 'off' && (!!ctx.link.previewDue || !researchSendPreviewSkipped(ctx.treeId))
            && !this.researchOnlyHeldPreviewed();
    },

    /**
     * Nothing changed since the last send but what the research did not write then, and "What will be sent" listed
     * that already: a change refused for good never opens the preview at every Send (1222).
     */
    researchOnlyHeldPreviewed(): boolean {
        const ctx = this.researchSyncLink();
        if (!ctx || ctx.link.previewDue || !researchAutoState(ctx.treeId).notWritten?.previewed) return false;
        const n = this.researchChangesCount();
        if (!n || !n.held || n.persons + n.other > n.held) return false;
        const fps = this.researchSyncFingerprints(ctx.treeId, ctx.link);
        return fps.current === researchAutoState(ctx.treeId).notWritten?.fingerprint && !this.researchUntold(ctx.treeId, ctx.link, DataManager.getData(), true);
    },

    /**
     * "What will be sent" of a state block, when its one button does not lead there (menu 1020 §2.2):
     * a row of "Other actions" then. Send by hand opens it first, so beside Send it is not needed.
     */
    researchBlockChangesElsewhere(b: ResearchSyncBlock | null | undefined): boolean {
        const [first, ...rest] = b?.actions ?? [];
        if (!rest.some(a => a.action === 'showChanges')) return false;
        return !(first?.action === 'send' && this.researchSendPreviews());
    },

    /**
     * The state block as the research menu draws it ('' when there is none): a dot, the title in bold
     * (`tag` beside it: the archive), a short second line (the sentence it leaves out as the tooltip),
     * and at most one button on the right — the first action, labelled short ("Send…", "Start (research)"). The
     * others stay as quiet links under the text, except "What will be sent": the preview Send opens,
     * or a row of "Other actions" (researchBlockChangesElsewhere). A group named by its title; only
     * the text is a live region, the buttons are items of the menu (the first described by the text).
     */
    researchSyncBlockHtml(data?: ResearchSyncBlock | null, opts: { tag?: string } = {}): string {
        const b = data === undefined ? this.researchSyncBlockData() : data;
        if (!b) return '';
        const s = strings.sync;
        const sendingNow = b.sendingNow;
        const [first, ...rest] = b.actions;
        const others = rest.filter(a => a.action !== 'showChanges');
        // The one button stays short beside the title (the menu is 320 px wide).
        const short = (a: ResearchSyncBlockAction): string => a.asLink ? a.label
            : a.action === 'send' ? (this.researchSendPreviews() ? `${s.sendShort}…` : s.sendShort)
            : a.action === 'startResearch' ? s.startShort
            : a.label;
        const button = (a: ResearchSyncBlockAction, main: boolean): string => {
            // A send in the showcase: in sight greyed with its own mark, a click says why (as the bar's Send).
            const off = BLOCK_SEND_ACTIONS.has(a.action)
                ? showcaseOffAttrs('send', a.label, main ? 'research-sync-status' : '', this.researchSyncActionMark(a.action)) : '';
            const describe = main && !off ? ' aria-describedby="research-sync-status"' : '';
            const busy = sendingNow && !a.asLink && ['send', 'sendThenLoad', 'retry', 'sendAgain'].includes(a.action);
            const cls = main ? ' research-sync-main' : '';
            const label = main ? short(a) : a.label;
            // The short label is spoken whole ("Send changes"): it starts the same, so voice control finds it.
            const named = label !== a.label && !busy ? ` aria-label="${esc(a.label)}"` : '';
            return a.asLink
                ? `<button type="button" class="research-sync-link${cls}" role="menuitem" data-action="${a.action}"${describe}${off} onclick="${call('researchSyncAction', `'${a.action}'`)}">${this.researchSyncActionLabel(a.action, label)}</button>`
                : `<button type="button" class="primary btn-sm research-sync-btn${cls}" role="menuitem" data-action="${a.action}"${named}${describe}${off}${busy ? ' disabled aria-busy="true"' : ''}`
                    + ` onclick="${call('researchSyncAction', `'${a.action}'`)}">${busy ? `<i class="busy-spin s12" aria-hidden="true"></i>${esc(s.sending)}` : this.researchSyncActionLabel(a.action, label)}</button>`;
        };
        const note = b.note ? ` title="${esc(b.note)}" aria-description="${esc(b.note)}"` : '';
        return `<div class="research-sync-block research-sync-block--${b.tone}" id="research-sync-block" data-state="${b.kind}" role="group" aria-label="${esc(b.title)}">`
            + '<span class="research-sync-dot" aria-hidden="true"></span>'
            + `<div class="research-sync-status" id="research-sync-status" role="status" aria-live="polite"${note}>`
            + `<div class="research-sync-title">${b.spinner ? '<i class="busy-spin s12" aria-hidden="true"></i>' : ''}<span>${esc(b.title)}</span></div>`
            // A tag ("Strom archive") opens the second line, before the facts: the title stays one line (menu 1020 D17).
            + (b.sub || opts.tag ? '<div class="research-sync-sub">'
                + (opts.tag ? `<span class="research-sync-tag" id="research-menu-archive">${esc(opts.tag)}</span>` : '')
                + (b.sub ? esc(b.sub) : '') + '</div>' : '')
            + '</div>'
            + (first ? button(first, true) : '')
            + (b.lead ? `<div class="research-sync-lead">${esc(b.lead)}</div>` : '')
            + (others.length ? `<div class="research-sync-actions">${others.map(a => button(a, false)).join('')}</div>` : '')
            + this.originalsQueueLineHtml()
            + this.batchLineHtml()
            + '</div>';
    },

    /**
     * The block of a send taken back: Send again, or keep the undo. A send
     * written since that left conflicts (its copy still carried the send taken
     * back) is in sight beside it — what it wrote stands (finding 39).
     */
    researchUndoneBlock(treeId: TreeId | undefined, auto: boolean, sent: ResearchSend | undefined): {
        tone: 'warn'; title: string; sub: string; actions: { action: string; label: string; asLink?: boolean }[];
    } {
        const s = strings.sync;
        const conflicts = treeId ? this.researchUndoneConflicts(treeId) : 0;
        const link = treeId ? TreeManager.getTreeMetadata(treeId)?.research : undefined;
        // Not this tree's own (another tree's data went under its tie): never offered again — loading the
        // research's version is the way on (1115).
        const foreign = !!treeId && !!link && this.researchUndoneForeign(treeId, link);
        const actions: { action: string; label: string; asLink?: boolean }[] = foreign ? [] : [{ action: 'sendAgain', label: s.sendAgain }];
        const kept = !!link && !this.researchHoldsForUndo(link);
        const sub = [foreign ? s.undoneForeignSub(when(sent?.closedAt))
            : kept ? s.undoneKeptSub(when(sent?.closedAt)) : auto ? s.undoneAutoSub(when(sent?.closedAt)) : s.undoneSub(when(sent?.closedAt))];
        if (sent?.takenBack) sub.push(s.takenBackSub(sent.takenBack));
        // A send of another browser (spec 094 K2.4): which one, first.
        const from = link && sent?.intake ? this.researchSendDevice(link.id, sent.intake) : '';
        if (from) sub.unshift(strings.research.sentFromDevice(from));
        const conn = link ? this.researchConnectionNote(link.id) : null;
        if (conn) sub.unshift(`${conn.title}.`, ...(conn.warn ? [conn.sub] : []));
        if (treeId && conflicts > 0) {
            // The time of that write when known; never empty brackets (R5 of the N1 round).
            const at = when(researchAutoState(treeId).lastWritten?.at);
            sub.push(at ? `${s.flyConflict(conflicts)} (${at}).` : `${s.flyConflict(conflicts)}.`);
            const persons = this.researchWrittenConflictPersons(treeId);
            const one = persons.length === 1 ? DataManager.getPerson(persons[0]) : null;
            const name = one ? shownNameOrEmpty(one) : '';
            actions.push({ action: 'showConflicts', label: name ? `${name} ›` : `${s.showConflicts} ›`, asLink: true });
            if (this.researchDecideUrl(treeId)) actions.push({ action: 'decideInResearch', label: s.decideInResearch, asLink: true });
        }
        // The main action when Send again is not offered; a link beside it otherwise.
        if (foreign) actions.unshift({ action: 'acceptUndo', label: s.loadVersion });
        else actions.push({ action: 'acceptUndo', label: s.loadVersion, asLink: true });
        return { tone: 'warn', title: s.stateUndone(when(sent?.at)), sub: sub.join(' '), actions };
    },

    /** The browser a send of the research came from, when another one than this (spec 094 K2.4); '' this one or none said. */
    researchSendDevice(researchId: string, intake: string): string {
        return otherDeviceWords(this.researchStatusOf(researchId)?.sends?.find(r => r.intake === intake)?.client);
    },

    /**
     * The send taken back was not this tree's own, so it is never written
     * there again: the research's record of it names another app tree, or
     * its content (kept here as the research's version once it was written)
     * hardly names anyone of the research's other kept version
     * (foreignSendCheck). Not known: as any send taken back.
     */
    researchUndoneForeign(treeId: TreeId, link: ResearchLink): boolean {
        const sent = link.sent;
        if (sent?.state !== 'undone') return false;
        const rec = sent.intake ? this.researchStatusOf(link.id)?.sends?.find(r => r.intake === sent.intake) : undefined;
        if (rec?.tree && rec.tree !== treeId && rec.tree !== link.id) return true;
        return this.researchKeptSendForeign(treeId, [rec?.sent ?? '', sent.fingerprint]) === true;
    },

    /**
     * The research's conflicts read from its version that was not loaded
     * (researchReadHeld), while the tree still builds on the head it was read
     * against; null: none, or the tree moved on (that version or a later one loaded).
     */
    researchHeld(treeId: TreeId): ResearchHeldConflicts | null {
        const held = researchAutoState(treeId).held;
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        return held && link && held.base === (link.head ?? '') ? held : null;
    },

    /**
     * A person's conflicts as the research has them now: its unloaded version's when read (finding 40), else the
     * tree's — less those still open there that were decided since (V-E, or here: conflict-decide-ui.ts).
     */
    researchConflictsOf(personId: PersonId): ResearchConflict[] {
        return this.researchConflictsReader()(personId);
    },

    /** researchConflictsOf for a walk of the whole tree: what is kept of the research is read once, not per person. */
    researchConflictsReader(): (personId: PersonId) => ResearchConflict[] {
        const treeId = DataManager.getCurrentTreeId();
        const held = treeId ? this.researchHeld(treeId) : null;
        const settled = treeId ? this.researchSettledConflicts(treeId) : null;
        return (personId) => withoutSettled(held && personId in held.persons ? held.persons[personId]
            : DataManager.getPerson(personId)?.research?.conflicts ?? [], settled);
    },

    /**
     * The conflicts "What the research knows" shows: researchConflictsOf, and
     * those decided from this page whose card still says so (they fold into
     * the decided row later, conflict-decide-ui.ts).
     */
    researchConflictsShown(personId: PersonId): ResearchConflict[] {
        const treeId = DataManager.getCurrentTreeId();
        const held = treeId ? this.researchHeld(treeId) : null;
        const own = held && personId in held.persons ? held.persons[personId] : DataManager.getPerson(personId)?.research?.conflicts ?? [];
        // A child's parents (FAMC) are shown at the parents of both sides too (spec 174 U4 §1).
        const parents = this.researchParentConflicts(personId);
        const list = parents.length ? [...own, ...parents] : own;
        const settled = treeId ? this.researchSettledConflicts(treeId) : null;
        if (!settled) return list;
        return list.filter(c => !(c.status === 'open' && settled.has(c.id)) || !!this.researchConflictCardState(researchConflictRef(c.id) ?? ''));
    },

    /**
     * The conflicts of a child's parents (FAMC) a person is a parent of on either side — as the research names the
     * parents by their numbers —, from the children's conflicts (held from a version not loaded, else the data's).
     */
    researchParentConflicts(personId: PersonId): ResearchConflict[] {
        const refn = DataManager.getPerson(personId)?.refn?.trim();
        if (!refn) return [];
        const treeId = DataManager.getCurrentTreeId();
        const held = treeId ? this.researchHeld(treeId) : null;
        const found: ResearchConflict[] = [];
        const seen = new Set<string>();
        const scan = (list: readonly ResearchConflict[] | undefined): void => {
            for (const c of list ?? []) {
                if (c.fact.trim().toUpperCase() !== 'FAMC' || seen.has(c.id) || c.child === refn) continue;
                if (!c.values.some(v => v.parents?.persons.includes(refn))) continue;
                seen.add(c.id);
                found.push(c);
            }
        };
        for (const p of DataManager.getAllPersons()) {
            if (p.id === personId) continue;
            scan(held && p.id in held.persons ? held.persons[p.id] : p.research?.conflicts);
        }
        return found;
    },

    /**
     * Conflicts decided from this page (or found gone there): no badge, no
     * count for them from now on — the cards' ≠, the Research menu — until the
     * research's version is loaded; the conflicts read
     * from a version not loaded are read again (the research moved on).
     */
    async researchConflictSettle(treeId: TreeId, ...conflictIds: string[]): Promise<void> {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || DataManager.getCurrentTreeId() !== treeId) return;
        const st = researchAutoState(treeId);
        const base = link.head ?? '';
        const ids = [...new Set([...(st.settledConflicts?.base === base ? st.settledConflicts.ids : []), ...conflictIds])];
        // The last write's own count: this one off it (its record there follows at the next ask).
        const lw = st.lastWritten;
        const named = conflictIds.filter(id => lw?.conflictIds?.includes(id));
        const counted = conflictIds.filter(id => named.includes(id) || st.deletedSaid?.asks.some(a => a.id === id));
        for (const id of conflictIds) forgetConflictSent(treeId, id);
        patchResearchAutoState(treeId, {
            settledConflicts: { ...(st.settledConflicts?.base === base ? st.settledConflicts : {}), base, ids },
            ...(lw && named.length ? { lastWritten: { ...lw, conflicts: Math.max(0, (lw.conflicts ?? 0) - named.length), conflictIds: lw.conflictIds!.filter(x => !named.includes(x)) } } : {}),
        });
        if (counted.length && link.sent?.state === 'written' && (link.sent.conflicts ?? 0) > 0) {
            TreeManager.patchResearchLink(treeId, { sent: { ...link.sent, conflicts: Math.max(0, link.sent.conflicts! - counted.length) || undefined } });
        }
        // None open known here any more: nothing left of the write's count either.
        if (this.researchOpenConflictTotal(treeId) === 0) {
            const now = researchAutoState(treeId).lastWritten;
            if (now?.conflicts) patchResearchAutoState(treeId, { lastWritten: { ...now, conflicts: 0, persons: undefined, conflictIds: undefined } });
            const sent = TreeManager.getTreeMetadata(treeId)?.research?.sent;
            if (sent?.state === 'written' && sent.conflicts) TreeManager.patchResearchLink(treeId, { sent: { ...sent, conflicts: undefined } });
        }
        fpCache = null;
        TreeRenderer.render();
        this.refreshResearchSyncUi();
        // Everything else that counts the open conflicts: the edit form's tags, the overview's list.
        this.refreshPersonFormConflicts();
        if (this.isResearchOverviewOpen()) this.renderResearchOverview();
        if (this.researchHeld(treeId)) await this.researchReadHeld(treeId);
    },

    /** The questions the last write left about what was deleted here, still open (`sync.deleted`): they wait in Awaiting action. */
    researchDeletedAsks(treeId: TreeId): SyncAsk[] {
        const st = researchAutoState(treeId);
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!st.deletedSaid?.asks.length || !link) return [];
        const intake = st.lastWritten?.fingerprint === st.deletedSaid.fingerprint ? st.lastWritten.intake : link.sent?.fingerprint === st.deletedSaid.fingerprint ? link.sent.intake : '';
        const rec = intake ? this.researchStatusOf(link.id)?.sends?.find(r => r.intake === intake) : undefined;
        return openDeletedAsks(st.deletedSaid, this.researchSettledConflicts(treeId), rec ? { count: rec.conflicts, ids: rec.conflictIds } : null);
    },

    /**
     * What a write left unwritten, kept until the next one says otherwise (the state, "What was written"): each named as
     * far as the send tells (tellSharedNumber). True: the very changes the last answer named, told already.
     */
    researchKeepNotWritten(treeId: TreeId, nw: NonNullable<ResearchAutoState['notWritten']>, data: StromData | null): boolean {
        const before = researchAutoState(treeId).notWritten;
        const sent = this.researchSentRows(treeId, nw.fingerprint);
        const items = data ? nw.items.map(i => tellSharedNumber(i, sent, data, before?.items)) : nw.items;
        const again = !!nw.codes && nw.unexplained === 0 && sameNotWritten(before?.items, items);
        patchResearchAutoState(treeId, { notWritten: { ...nw, items, ...(again && before?.seen ? { seen: true as const } : {}),
            ...(before?.previewed && before.unexplained === nw.unexplained && (sameNotWritten(before.items, items) || (!before.items.length && !items.length)) ? { previewed: true as const } : {}) } });
        return again;
    },

    /** Conflicts decided in the research since the tree's version was loaded (null: none known). */
    researchSettledConflicts(treeId: TreeId): Set<string> | null {
        const sc = researchAutoState(treeId).settledConflicts;
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        return sc && link && sc.base === (link.head ?? '') && sc.ids.length ? new Set(sc.ids) : null;
    },

    /**
     * "Written, N conflicts to decide": the conflicts the writes this tree has not loaded left open there,
     * each once (writtenConflictCount) — never every conflict open in the tree (a write loaded since, the
     * research's own work: "Waiting for you"). A write the research's records do not list yet: what its
     * reply said (kept up as conflicts are decided here). Only a version read but not loaded that would
     * take values over: the open conflicts of those persons. 0: none known.
     */
    researchHeldConflictCount(treeId: TreeId, sent: ResearchSend | undefined): number {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link) return 0;
        const records = this.researchWithoutRemovedAsks(treeId, this.researchUnloadedSends(treeId, link));
        const listed = (intake: string | undefined): boolean => !!intake && records.some(r => r.intake === intake && r.conflicts !== null);
        const lw = researchAutoState(treeId).lastWritten;
        // The last write's own count, while its version is not loaded here (it outlives loading).
        const lwSaid = lw && !listed(lw.intake) && !(Date.parse(lw.at) <= Date.parse(link.syncedAt)) ? lw.conflicts ?? 0 : 0;
        // The questions about what was deleted here are no conflict of two values: counted apart (researchDeletedAsks).
        const asks = this.researchDeletedAsks(treeId);
        const sentSaid = sent && !listed(sent.intake) ? Math.max(0, (sent.conflicts ?? 0) - asks.length) : 0;
        const apart = asks.length ? new Set([...(this.researchSettledConflicts(treeId) ?? []), ...asks.map(a => a.id)]) : this.researchSettledConflicts(treeId);
        const n = Math.max(writtenConflictCount(records, apart), sentSaid, lwSaid);
        if (n > 0) return n;
        const held = this.researchHeld(treeId);
        return (held?.takeovers ?? []).reduce((k, id) => k + this.researchConflictsOf(id as PersonId).filter(c => c.status === 'open').length, 0);
    },

    /**
     * The conflicts still open in the research from this tree's sends written after its version was loaded,
     * as its `/status.sends` says (0: none, or not known). Those of a send the tree loaded since are here.
     */
    researchSendsOpenConflicts(treeId: TreeId, link: ResearchLink): number {
        return this.researchWithoutRemovedAsks(treeId, this.researchUnloadedSends(treeId, link)).reduce((n, r) => n + Math.max(0, r.conflicts ?? 0), 0);
    },

    /** This tree's sends the research wrote after the tree last loaded its version (`/status.sends`). */
    researchUnloadedSends(treeId: TreeId, link: ResearchLink): ResearchSendRecord[] {
        return unloadedWrittenSends(runtime.get(link.id)?.status?.sends, tree => tree === treeId || tree === link.id, link.syncedAt);
    },

    /** The conflicts open in the research for the open tree's people: its unloaded version's where read, else the tree's. */
    researchOpenConflictTotal(treeId: TreeId): number {
        if (DataManager.getCurrentTreeId() !== treeId) return 0;
        return this.researchOpenConflicts(treeId).length;
    },

    /** Those conflicts, person by person (researchConflictsOf of everyone, what is held and settled read once for all). */
    researchOpenConflicts(treeId: TreeId): ResearchConflict[] {
        const held = this.researchHeld(treeId);
        const settled = this.researchSettledConflicts(treeId);
        const out: ResearchConflict[] = [];
        for (const [id, p] of Object.entries(DataManager.getData().persons)) {
            const list = held && id in held.persons ? held.persons[id as PersonId] : p.research?.conflicts;
            if (list?.length) out.push(...withoutSettled(list, settled).filter(c => c.status === 'open'));
        }
        return out;
    },

    /** Read the research's version (not loading it) for what its conflicts say now; true when read. */
    async researchReadHeld(treeId: TreeId): Promise<boolean> {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || DataManager.getCurrentTreeId() !== treeId) return false;
        const bridge = parseLiveBridge(storedResearchBridge(link.id)?.base);
        if (!bridge) return false;
        let text: string;
        let images: ReadonlyMap<string, string> | undefined;
        try {
            ({ text, images } = await readResearchTreeFile(bridge.ged, this.researchStatusOf(link.id)?.features));
        } catch {
            return false;
        }
        const header = readResearchHeader(text);
        if (!header.isStromResearch || header.treeId !== link.id) return false;
        let data: StromData;
        try {
            data = convertToStrom(parseGedcom(text), { images }).data;
        } catch {
            return false;
        }
        const now = TreeManager.getTreeMetadata(treeId)?.research;
        if (DataManager.getCurrentTreeId() !== treeId || !now || now.head !== link.head) return false;
        const previous = DataManager.getData();
        const head = header.head || runtime.get(link.id)?.status?.head || '';
        patchResearchAutoState(treeId, { held: heldConflicts(previous, stabilizeIds(data, previous), link.head ?? '', head) });
        this.refreshResearchSyncUi();
        TreeRenderer.render();
        return true;
    },

    /**
     * A send taken back holds what goes by itself: a research before 1.12.0-rc.19
     * would write it again from any copy (finding 43). A later one leaves it out
     * (`takenBack`), so edits since go as usual and the send taken back stays out.
     */
    researchHoldsForUndo(link: ResearchLink): boolean {
        return link.sent?.state === 'undone'
            && !researchKeepsTakenBack(this.researchBridgeVersion(link.id), runtime.get(link.id)?.status?.features);
    },

    /**
     * Numbers the research gave what a send added, by that file's xrefs, onto
     * the open tree's people and sources without one — quietly: a number of
     * the research is no edit of the user's. When nothing was edited since the
     * send, the sent state takes them in too (it is not "changes to send"),
     * and that state with its fingerprint is returned (else null).
     */
    researchTakeSyncIds(treeId: TreeId, xrefs: ExportXrefs, ids: AdoptIds, sentFp: string): { fingerprint: string; data: StromData } | null {
        if (DataManager.getCurrentTreeId() !== treeId || DataManager.isReadOnly() || DataManager.isTreeLocked()) return null;
        const before = DataManager.getData();
        const unchanged = contentFingerprint(before) === sentFp;
        const { data, changed } = applySyncIds(before, xrefs, ids);
        if (!changed) return null;
        quietLoading = true;
        try {
            DataManager.replaceWithSourceData(treeId, data);
        } finally {
            quietLoading = false;
        }
        fpCache = null;
        let retagged: { fingerprint: string; data: StromData } | null = null;
        if (unchanged) {
            const link = TreeManager.getTreeMetadata(treeId)?.research;
            const fp = contentFingerprint(DataManager.getData());
            if (link?.sent && link.sent.fingerprint === sentFp) {
                TreeManager.patchResearchLink(treeId, { sent: { ...link.sent, fingerprint: fp } });
                retagged = { fingerprint: fp, data: DataManager.getData() };
            }
        }
        // Originals that waited for these people or sources to be known there go now (F2).
        void this.researchOriginalsKick();
        return retagged;
    },

    /** Conflicts a send written beside a send taken back left open (0: none). */
    researchUndoneConflicts(treeId: TreeId): number {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (link?.sent?.state !== 'undone') return 0;
        // Every conflict open there, each once (as the cards count them), not only those the last write named.
        const cards = this.researchOpenConflictTotal(treeId);
        return cards > 0 ? cards : researchAutoState(treeId).lastWritten?.conflicts ?? 0;
    },

    /** The newest older send taken back whose changes Send again of a later one left here only (see undoneLeftBehind). */
    researchUndoneLeftBehind(): ResearchSendRecord | null {
        const ctx = this.researchSyncLink();
        if (!ctx) return null;
        const { treeId, link } = ctx;
        if (link.sent?.state === 'undone') return null;
        return undoneLeftBehind(runtime.get(link.id)?.status?.sends, tree => tree === treeId || tree === link.id,
            researchAutoState(treeId).resent ?? [], link.syncedAt)[0] ?? null;
    },

    /** The sync state asks for the user (the Research button's dot, after a waiting count). */
    researchSyncAttention(): boolean {
        const state = this.currentResearchSyncState();
        const kind = state.kind;
        // Not written: a dot until its list was seen.
        const ctx = this.researchSyncLink();
        const notWrittenSeen = kind === 'notWritten' && !!ctx && !!researchAutoState(ctx.treeId).notWritten?.seen;
        // A person to return or remove, not answered from this window yet.
        const asked = !!ctx && this.researchRemovedAsks(ctx.treeId).some(a => !a.taken);
        return (researchSyncWantsAttention(kind) && !notWrittenSeen) || this.originalsQueueWarn() || !!this.researchUndoneLeftBehind() || asked;
    },

    /**
     * Changes not sent: `dot` as the toolbar has them (a block over them, e.g.
     * "piled up", does not hide them); `label` for the Research button's name.
     */
    researchSyncUnsentNow(): { dot: boolean; label: boolean } {
        const state = this.currentResearchSyncState();
        return { dot: state.core === 'unsent' || state.core === 'notTaken',
            label: researchSyncUnsent(state.kind) || researchSyncUnsent(state.core) };
    },

    /**
     * The research's one place in the toolbar: the amber pill when something
     * needs the user; sent by hand, the Send button while changes wait and
     * the bridge runs; sent by itself, the quiet mark (it stays, so the
     * toolbar does not move while a send goes).
     */
    renderResearchSyncPill(): void {
        const pill = document.getElementById('research-sync-pill');
        if (!pill) return;
        const state = this.currentResearchSyncState();
        const kind = state.core;
        const s = strings.sync;
        const ctx = this.researchSyncLink();
        const link = ctx?.link;
        const auto = this.researchAutoOn(link);
        // An archive, or a research waiting for its agent: shown as an archive.
        const archive = !!link && this.researchAgentlessFor(link.id, link);
        const hide = (): void => {
            pill.style.display = 'none';
            pill.innerHTML = '';
            pill.dataset.html = '';
            pill.className = 'storage-pill research-sync-pill';
            this.closeResearchSyncNote();
        };
        // View mode (spec 153 K1.3): no Send button and no research mark in the toolbar.
        if (kind === 'none' || !ctx || DataManager.isBrowse()) { hide(); return; }
        // On a device the computer's state is the tree switcher's second line (094 §3.1): no quiet mark of the
        // bridge beside it, which would stay green while the computer is away.
        const quietMarkOff = inDeviceMode();
        const set = (cls: string, html: string, title = ''): void => {
            const full = html + (note ? `<div class="research-sync-note" role="status">${note.html}</div>` : '');
            // A button of the bar in its working state or its ✓: redrawn after it (waiting buttons §1.5).
            if (pill.dataset.html !== full && pill.querySelector('[data-busy="lock"], [data-busy="busy"], [data-busy="done"]')) {
                if (!pillRedrawTimer) pillRedrawTimer = setTimeout(() => { pillRedrawTimer = null; this.renderResearchSyncPill(); }, 300);
                return;
            }
            pill.onclick = null;
            pill.style.display = '';
            pill.className = `storage-pill research-sync-pill ${cls}`;
            if (title) pill.title = title;
            else pill.removeAttribute('title');
            if (pill.dataset.html !== full) {
                pill.innerHTML = full;
                pill.dataset.html = full;
            }
        };
        // Attention: the amber pill (sent by hand, only when changes would be lost).
        const warn: Partial<Record<ResearchSyncKind, { text: string; button: string; action: string }>> = {
            unsentAndNewer: { text: s.barUnsent, button: s.barSend, action: 'send' },
            stale: { text: s.pillStale, button: strings.storageSafety.reload, action: 'reload' },
            // A write left conflicts: they stay in sight until decided or the version is loaded (finding 40).
            // A send taken back or discarded: in sight however changes go (sent by hand too, B1).
            rejected: { text: state.sent?.state === 'undone'
                ? [s.pillUndone, this.researchUndoneConflicts(ctx.treeId) > 0 ? s.conflictsN(this.researchUndoneConflicts(ctx.treeId)) : ''].filter(Boolean).join(' · ')
                : state.sent?.failed ? s.pillFailed : s.pillRejected,
                // A send taken back that was not this tree's own: its version loads, nothing is sent again (1115).
                ...(state.sent?.state === 'undone' && this.researchUndoneForeign(ctx.treeId, ctx.link)
                    ? { button: s.loadVersion, action: 'acceptUndo' } : { button: s.sendAgain, action: 'sendAgain' }) },
            writtenConflicts: { text: [this.researchHeldConflictCount(ctx.treeId, state.sent) > 0
                ? s.flyConflict(this.researchHeldConflictCount(ctx.treeId, state.sent)) : s.writtenAt(when(researchAutoState(ctx.treeId).lastWritten?.at ?? state.sent?.closedAt)),
                this.researchConnectionNote(ctx.link.id)?.title ?? ''].filter(Boolean).join(' · '), button: s.showConflicts, action: 'conflicts' },
            // Writes wait for something in the research: said whichever way changes go (017 U7).
            writeHeld: (() => {
                const held = state.held ?? { kind: 'seal' as const, said: '' };
                const seal = this.researchSealAction(held)[0];
                return { text: this.researchWriteHeldText(held, !!state.ahead).pill,
                    button: seal ? seal.label : s.showConflicts, action: seal ? seal.action : 'conflicts' };
            })(),
            ...(auto ? {
                autoBridgeDown: { text: archive ? s.pillBridgeDownWaiting(Math.max(1, researchAutoState(ctx.treeId).edits ?? 1)) : s.pillBridgeDown,
                    button: s.pillStart, action: 'startResearch' },
                autoPaused: { text: s.pillRefused, button: s.sendAgain, action: 'retry' },
            } : {}),
        };
        // The bridge there but stuck, or answering not to this app: in sight, never the quiet mark (B4, B5).
        const rtNow = runtime.get(link!.id);
        // (Beside another warning it is said in that one's text; alone, in its own — whatever the state, A1.)
        const badBridge = !!rtNow && !rtNow.up && (rtNow.why === 'hung' || rtNow.why === 'refused' || rtNow.why === 'denied')
            && (!warn[kind] || kind === 'unsentBridgeDown' || kind === 'autoBridgeDown') && kind !== 'safari' && kind !== 'stale';
        const conn = this.researchConnectionNote(link!.id);
        const base = warn[kind];
        const w = badBridge
            ? { text: rtNow!.why === 'hung' ? s.stateNotResponding : rtNow!.why === 'denied' ? s.pillBlocked : s.stateAddressRefused, button: s.showConflicts, action: 'conflicts' }
            : base && conn?.warn && kind !== 'writtenConflicts' ? { ...base, text: `${base.text} · ${conn.title}` } : base;
        // A new conflict's note (with the person) first; the pill once it goes.
        const noteFirst = kind === 'writtenConflicts' && note?.kind === 'conflict';
        if (w && !noteFirst && (w.action !== 'startResearch' || !!this.researchStartUrl())) {
            this.closeResearchSyncNote();
            // The research's reason, when it gave one, on hover too (not only in the block).
            const tip = kind === 'rejected' && !state.sent?.failed && state.sent?.reason ? `${w.text}: ${state.sent.reason}` : w.text;
            const sendAct = w.action === 'send' || w.action === 'retry';
            // A send of this tree on its way not asked by hand (by itself, one sent again): its Send says so,
            // as the toolbar's does — never a Send that seems to do nothing for the minute a big tree is written (1216).
            const sendingNow = sendAct && sendingTree === ctx.treeId && !handSend;
            // The state (mark, text, its title) opens the details; only the button acts (R4 of the rc.49
            // round: the pill named by the state, its text hidden, had the button in its middle).
            set('is-warn', `<span class="research-sync-pill-mark" title="${esc(tip)}" aria-hidden="true">!</span>`
                + `<span class="research-sync-pill-label" title="${esc(tip)}">${esc(w.text)}</span>`
                + `<button type="button" class="research-sync-pill-send" data-action="${w.action}"${sendingNow ? ' disabled aria-busy="true"' : ''}${sendAct ? showcaseOffAttrs('send', w.button, '', this.researchSyncActionMark(w.action)) : ''} onclick="event.stopPropagation(); ${call('researchSyncAction', `'${w.action}'`)}">`
                + `${sendingNow ? `<i class="busy-spin s12" aria-hidden="true"></i><span>${esc(s.sending)}</span>` : this.researchSyncActionLabel(w.action, w.button)}</button>`);
            pill.onclick = (e) => {
                if (!(e.target as Element | null)?.closest('button')) this.openResearchSyncMenu();
            };
            pill.setAttribute('aria-live', 'polite');
            return;
        }
        // Originals waiting 3 days or more, or their space nearly full: the amber pill "Originals waiting"
        // (not over the Send button while changes wait to go by hand).
        if (this.originalsQueueWarn() && (auto || kind !== 'unsent') && !safariBrowser()) {
            this.closeResearchSyncNote();
            const canStart = this.researchLinkAvailable('open') || this.researchLinkAvailable('live');
            const action = canStart ? 'startResearch' : 'showOriginals';
            set('is-warn is-media', '<span class="research-sync-pill-mark" aria-hidden="true">!</span>'
                + `<span class="research-sync-pill-label" onclick="${call('showOriginalsQueue')}">${esc(strings.mediaQueue.pill)}</span>`
                + `<button type="button" class="research-sync-pill-send" data-action="${action}" onclick="event.stopPropagation(); ${call('researchSyncAction', `'${action}'`)}">`
                + `${canStart ? this.researchSyncActionLabel(action, s.pillStart) : esc(strings.mediaQueue.show)}</button>`, strings.mediaQueue.pill);
            pill.setAttribute('aria-live', 'polite');
            return;
        }
        pill.removeAttribute('aria-live');
        if (kind === 'waitThenLoad') {
            set('is-wait', '<i class="busy-spin s12" aria-hidden="true"></i>'
                + `<span class="research-sync-pill-label" onclick="${call('openResearchSyncMenu')}">${esc(s.waitThenLoad)}</span>`, s.waitThenLoad);
            return;
        }
        // "Send, then load" left unfinished, the research not running: it waits for the research, no spinner (1216).
        if (kind === 'sendWaits' && state.sent?.thenLoad) {
            // The quiet dot of a research not running in the spinner's place (below 1600 px the pill is only that).
            set('is-wait', '<span class="research-sync-mark-ghost" aria-hidden="true"></span>'
                + `<span class="research-sync-pill-label" onclick="${call('openResearchSyncMenu')}">${esc(s.waitsResearch)}</span>`, s.waitsResearch);
            return;
        }
        // Sent by hand: the Send button while changes wait and the bridge runs.
        if (!auto) {
            if (safariBrowser()) { hide(); return; }
            // "Only load from the research": never a Send button — the quiet mark says nothing goes.
            if (researchSendMode(link) === 'off') {
                if (quietMarkOff) { hide(); return; }
                const down = kind === 'bridgeDown';
                const label = down ? bridgeDownWord(ctx.link.id) : s.sendOffLine;
                set('is-send', `<button type="button" class="research-sync-mark" id="research-sync-mark" data-look="${down ? 'ghost' : 'off'}"`
                    + ` title="${esc(label)}" aria-label="${esc(label)}" onclick="${call('openResearchSyncMenu')}">`
                    + `<span class="research-sync-mark-${down ? 'ghost' : 'dot'}" aria-hidden="true"></span></button>`);
                return;
            }
            // Nothing to send: the button's place stays (empty), so the toolbar does not move when it comes.
            if (kind !== 'unsent' && kind !== 'notTaken') {
                if (quietMarkOff) { hide(); return; }
                // In its place the quiet mark (in step, or the research not running), at the end next to the tree switcher.
                const down = kind === 'bridgeDown' || kind === 'unsentBridgeDown' || kind === 'sendWaits';
                // Changes waiting for a research that is not running: their number stays in sight beside the mark (audit 017 a-D6).
                const waiting = kind === 'unsentBridgeDown' ? this.researchRestingWaitingCount() : 0;
                const lwm = researchAutoState(ctx.treeId).lastWritten;
                const downWord = bridgeDownWord(ctx.link.id);
                const label = waiting ? `${downWord} · ${s.waitingN(waiting)}`
                    : kind === 'sendWaits' ? s.sendWaitsMark
                    : down ? (lwm && !runtime.get(ctx.link.id)?.busy ? s.markBridgeDown(when(lwm.at)) : downWord) : lwm ? s.writtenAt(when(lwm.at)) : s.stateInSync;
                set('is-send is-reserved', `<button type="button" class="research-sync-mark research-sync-mark--reserved${waiting ? ' research-sync-mark--count' : ''}" id="research-sync-mark" data-look="${down ? 'ghost' : 'dot'}"`
                    + ` title="${esc(label)}" aria-label="${esc(label)}" onclick="${call('openResearchSyncMenu')}">`
                    + `<span class="research-sync-mark-${down ? 'ghost' : 'dot'}" aria-hidden="true"></span>${markCount(waiting)}</button>`
                    + `<span class="research-sync-send research-sync-send--placeholder" aria-hidden="true">`
                    + `<span class="research-sync-send-long">${esc(s.sendButton)}</span><span class="research-sync-send-short">${esc(s.barSend)}</span></span>`
                    + this.researchSendMoreHtml(true));
                return;
            }
            // A send asked by hand keeps the button as it is: its working state is on it (runBusy).
            const busy = sendingTree === ctx.treeId && !handSend;
            // Split: "Send to research | 3 ⌄", the second part shows who changed (A2).
            const more = this.researchSendMoreHtml(busy);
            // The showcase (spec 143 K4.1): in sight greyed, a click says why (it goes through the bridge: no mark).
            const showcase = showcaseOffAttrs('send', s.sendButton, '', researchMarkNone());
            set(`is-send${more.startsWith('<button') ? ' is-split' : ''}`, `<button type="button" class="research-sync-send" id="research-sync-send"${busy ? ' disabled aria-busy="true"' : ''}`
                + ` title="${esc(s.sendButtonTitle)}"${showcase} onclick="${call('researchSyncAction', "'send'")}">`
                + (busy
                    ? `<i class="busy-spin s12" aria-hidden="true"></i><span>${esc(s.sending)}</span>`
                    : `<span class="research-sync-send-long">${esc(s.sendButton)}</span><span class="research-sync-send-short">${esc(s.barSend)}</span>`)
                + '</button>' + more);
            return;
        }
        // Sent by itself: the mark, always there (the toolbar does not move while a send goes).
        if (quietMarkOff) { hide(); return; }
        const lw = researchAutoState(ctx.treeId).lastWritten;
        const writtenAt = lw ? s.writtenAt(when(lw.at)) : s.stateInSync;
        let look: 'ring' | 'spin' | 'check' | 'dot' | 'ghost';
        let label: string;
        let count = 0;
        if (justWritten && justWritten.treeId === ctx.treeId && Date.now() < justWritten.until) {
            look = 'check';
            label = [writtenAt, lw?.changes ? s.changesN(lw.changes) : ''].filter(Boolean).join(' · ');
        } else if (kind === 'sending') {
            look = 'spin';
            label = archive ? s.markWriting : s.markSending;
        } else if (kind === 'autoWaiting' && !runtime.get(ctx.link.id)?.up) {
            // The bridge not confirmed (not asked yet since the start, or not running): no time promised —
            // the changes wait, with their number in sight (audit 017 a-D6).
            const known = runtime.has(ctx.link.id);
            look = known ? 'ghost' : 'ring';
            count = this.researchRestingWaitingCount();
            const waiting = count ? s.waitingN(count) : s.stateUnsentShort;
            label = known ? `${bridgeDownWord(ctx.link.id)} · ${waiting}` : waiting;
        } else if (kind === 'autoWaiting') {
            look = 'ring';
            label = s.markWaiting(this.researchAutoDueClock(ctx.treeId));
        } else if (kind === 'sentPending') {
            look = 'ring';
            label = s.markPending(when(state.sent?.at));
        } else if (kind === 'sendWaits') {
            // Left unfinished, the research not running (1216): quiet, no spinner.
            look = 'ghost';
            label = s.sendWaitsMark;
        } else if (kind === 'bridgeDown' || kind === 'autoBridgeDown') {
            look = 'ghost';
            label = lw && !runtime.get(ctx.link.id)?.busy ? s.markBridgeDown(when(lw.at)) : bridgeDownWord(ctx.link.id);
        } else if (kind === 'notTaken') {
            look = 'dot';
            label = s.stateUnsent;
        } else {
            look = 'dot';
            label = writtenAt;
        }
        set('is-mark', `<button type="button" class="research-sync-mark${count ? ' research-sync-mark--count' : ''}" id="research-sync-mark" data-look="${look}"`
            + ` title="${esc(label)}" aria-label="${esc(label)}" onclick="${call('openResearchSyncMenu')}">`
            + (look === 'spin' ? '<i class="busy-spin s12" aria-hidden="true"></i>'
                : look === 'check' ? '<span class="research-sync-mark-check" aria-hidden="true">✓</span>'
                : `<span class="research-sync-mark-${look}" aria-hidden="true"></span>`)
            + markCount(count) + '</button>');
        // The first time the mark shows on this install: say once that changes now go by themselves.
        if (!note && toolbarWide() && !researchAutoIntroSeen()) this.showResearchIntroNote();
    },

    /** A page closed while it wrote to the research, its result not known: said, with "Find out". */
    tellResearchUnknownAfterLeave(findOut: () => void): void {
        this.showToast(strings.busy.unknownAfterLeave, Infinity, {
            closable: true, kind: 'busy-left', action: { label: strings.busy.findOut, run: findOut },
        });
    },

    /** "Find out" after a page closed mid-write: the bridge asked now, its state shown in the research menu. */
    async researchFindOutAfterLeave(): Promise<void> {
        await this.pollResearchBridge({ reschedule: false });
        this.refreshResearchSyncUi();
        if (this.researchSyncLink()) this.openResearchSyncMenu();
    },

    /** The pill (its state, the mark): the research menu, focus back here when it closes. */
    openResearchSyncMenu(): void {
        this.closeResearchSyncNote();
        if (this.isResearchMenuOpen()) {
            this.closeResearchMenu();
            return;
        }
        const pill = document.getElementById('research-sync-pill');
        const active = document.activeElement;
        const opener = pill && active instanceof HTMLElement && pill.contains(active)
            ? active : pill?.querySelector<HTMLElement>('button') ?? null;
        this.openResearchMenu({ opener });
    },

    /** The note under the mark: a send by itself left a new conflict. */
    showResearchConflictNote(conflicts: number, persons: readonly PersonId[], devices: ConflictDeviceWords | null = null): void {
        const s = strings.sync;
        const one = persons.length === 1 ? DataManager.getPerson(persons[0]) : null;
        const name = one ? shownNameOrEmpty(one) : '';
        // Between two sends of two devices (spec 094 K2.4): the pair after the count.
        const said = [s.flyConflict(conflicts), devices ? conflictDevicePairLine(devices) : ''].filter(Boolean);
        // No room for the note under the mark: a toast says it, with the way to the conflicts.
        if (!toolbarWide()) {
            this.showToast(said.join('. '), CONFLICT_NOTE_MS,
                { action: { label: name || s.showConflicts, run: () => this.researchShowConflicts([...persons]) } });
            return;
        }
        const ids = JSON.stringify(persons).replace(/"/g, '&quot;');
        this.setResearchSyncNote('conflict', `<span class="research-sync-note-text">${esc(said.join('. '))}</span>`
            + `<button type="button" class="research-sync-note-link" onclick="${call('researchShowConflicts', ids)}">${esc(name || s.showConflicts)} ›</button>`
            + `<button type="button" class="research-sync-note-x" aria-label="${esc(strings.buttons.close)}" onclick="${call('closeResearchSyncNote')}">&times;</button>`,
        CONFLICT_NOTE_MS);
    },

    /** The note under the mark: a send by itself left questions about what was deleted here. */
    showResearchAsksNote(n: number): void {
        const s = strings.sync;
        if (!toolbarWide()) {
            this.showToast(`${s.asksToDecide(n)}.`, CONFLICT_NOTE_MS, { action: { label: s.showConflicts, run: () => this.showResearchWaiting() } });
            return;
        }
        this.setResearchSyncNote('conflict', `<span class="research-sync-note-text">${esc(s.asksToDecide(n))}</span>`
            + `<button type="button" class="research-sync-note-link" onclick="${call('showResearchWaiting')}">${esc(s.showConflicts)} ›</button>`
            + `<button type="button" class="research-sync-note-x" aria-label="${esc(strings.buttons.close)}" onclick="${call('closeResearchSyncNote')}">&times;</button>`,
        CONFLICT_NOTE_MS);
    },

    /** The note under the mark at its first appearance: changes now go by themselves. */
    showResearchIntroNote(): void {
        const s = strings.sync;
        this.setResearchSyncNote('intro', `<span class="research-sync-note-text">${esc(s.autoIntro)}</span>`
            + `<button type="button" class="research-sync-note-link" onclick="${call('researchSyncAction', "'introChange'")}">${esc(s.autoIntroChange)}</button>`
            + `<button type="button" class="research-sync-note-x" aria-label="${esc(strings.buttons.close)}" onclick="${call('closeResearchSyncNote')}">&times;</button>`,
        0);
    },

    setResearchSyncNote(kind: 'conflict' | 'intro', html: string, ms: number): void {
        if (note?.timer) clearTimeout(note.timer);
        note = { kind, html, timer: ms > 0 ? setTimeout(() => this.closeResearchSyncNote(), ms) : null };
        const pill = document.getElementById('research-sync-pill');
        if (pill) pill.dataset.html = '';
        this.renderResearchSyncPill();
    },

    closeResearchSyncNote(): void {
        if (!note) return;
        if (note.timer) clearTimeout(note.timer);
        if (note.kind === 'intro') noteResearchAutoIntroSeen();
        const wasConflict = note.kind === 'conflict';
        note = null;
        const pill = document.getElementById('research-sync-pill');
        pill?.querySelector('.research-sync-note')?.remove();
        if (pill) pill.dataset.html = pill.innerHTML;
        // The conflicts it told may still wait (the pill says so from now on).
        if (wasConflict) this.renderResearchSyncPill();
    },

    /** The row in "Where your data is" while the research lacks the changes (null otherwise). */
    researchSyncDataRow(): HTMLElement | null {
        const kind = this.currentResearchSyncState().kind;
        if (!researchSyncUnsent(kind)) return null;
        const s = strings.sync;
        const row = document.createElement('div');
        row.className = 'storage-status-research';
        const label = document.createElement('span');
        label.className = 'storage-status-research-label';
        const strong = document.createElement('strong');
        strong.textContent = s.dataRowLabel;
        label.append(strong, document.createTextNode(` ${s.stateUnsent}`));
        const send = document.createElement('button');
        send.type = 'button';
        send.className = 'link-button storage-status-research-send';
        send.textContent = s.barSend;
        send.onclick = () => {
            this.closeStorageStatusDialog();
            void this.researchSendNow();
        };
        row.append(label, send);
        return row;
    },

    /** "Research for this tree": the line about how things stand (null: nothing to say). */
    researchTreeStatusLine(treeId: TreeId): { text: string; warn: boolean; action?: string } | null {
        const t = strings.treeSettings;
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link) return null;
        if (safariBrowser()) return { text: t.statusSafari, warn: true };
        const auto = researchSendMode(link) === 'auto';
        // An archive, or a research waiting for its agent: shown as an archive.
        const archive = this.researchAgentlessFor(link.id, link);
        const st = researchAutoState(treeId);
        const lastLine = st.lastWritten ? { text: t.statusLast(when(st.lastWritten.at), st.lastWritten.changes ?? 0), warn: false } : null;
        if (link.awaitingIds) return { text: t.statusNoIds, warn: true, action: 'loadVersion' };
        if (DataManager.getCurrentTreeId() !== treeId) return lastLine;
        const state = this.currentResearchSyncState();
        switch (state.core) {
            case 'autoPaused': return { text: t.statusStopped(state.reason ?? ''), warn: true, action: 'sendAgain' };
            case 'writeHeld': {
                const text = this.researchWriteHeldText(state.held ?? { kind: 'seal', said: '' }, !!state.ahead);
                return { text: `${text.title}. ${text.sub}`, warn: true, ...(state.ahead ? {} : { action: 'sendAgain' }) };
            }
            case 'refused': return { text: state.reason ? `${strings.sync.stateRefused}: ${state.reason}.` : `${strings.sync.stateRefused}.`, warn: true, action: 'sendAgain' };
            case 'rejected': return { text: state.sent?.state !== 'undone' ? t.statusRejected(when(state.sent?.at))
                : !this.researchHoldsForUndo(link) ? t.statusUndoneKept(when(state.sent?.at)) : t.statusUndone(when(state.sent?.at)),
                warn: true, action: 'sendAgain' };
            case 'sentPending': case 'waitThenLoad': return { text: strings.sync.markPending(when(state.sent?.at)), warn: false };
            case 'sendWaits': return { text: state.sent?.thenLoad ? strings.sync.waitsResearch : strings.sync.sendWaitsMark, warn: false };
            case 'autoBridgeDown':
                if (runtime.get(link.id)?.why === 'denied') return { text: t.statusBlocked, warn: true };
                if (archive) {
                    const rt = runtime.get(link.id);
                    return { text: t.statusArchiveBridgeDown(whenMs(rt?.downSince ?? 0), Math.max(1, st.edits ?? 1)), warn: true };
                }
                return { text: t.statusBridgeDown, warn: false };
            case 'bridgeDown': case 'unsentBridgeDown':
                return runtime.get(link.id)?.why === 'denied' ? { text: t.statusBlocked, warn: true } : { text: t.statusBridgeDown, warn: false };
            default:
                if (!auto && !lastLine) return null;
                return lastLine;
        }
    },

    /** "Research for this tree": when the research last switched mode, said by date. */
    researchModeSinceLine(treeId: TreeId): string {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        const since = researchAutoState(treeId).modeSince;
        if (!link || !since) return '';
        const d = new Date(since);
        const date = formatFlexDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
        return this.researchModeOf(link.id, link) === 'archive'
            ? strings.treeSettings.modeArchiveSince(date) : strings.treeSettings.modeAgentSince(date);
    },
});
