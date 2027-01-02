/**
 * Opening a research from Strom Research, the command-line research tool:
 *
 *   A. File Handling API — the installed app opens a .ged (launchQueue);
 *   B. ?import-url=<file on this computer> — fetched once and imported;
 *   C. a .ged dropped anywhere onto the window;
 *   D. ?live=<bridge on this computer> — follow a running research: the tree
 *      refreshes by itself, changed people glow, a small panel says who is
 *      at work, what changed and what waits for the user.
 *
 * All four end in the same place: a Strom Research file (header
 * `1 SOUR STROM_RESEARCH` + `1 _STROM_TREE <uuid>`) creates its tree the
 * first time and updates that tree afterwards, asking first when the user
 * changed it in the app. Any other GEDCOM goes to the normal import dialog.
 * Other trees are never touched.
 *
 * Every browser API used here is optional: without launchQueue, EventSource,
 * drag and drop or AbortController the matching feature is simply absent.
 * Everything from a bridge is untrusted text and is rendered as text only.
 * The pure logic lives in src/research-link.ts.
 */

import { offerSearchHouses, searchHousesOf, searchHousesSteps, type SearchHouses } from '../house-search.js';
import { phoneResearchShown } from './phone-research-ui.js';
import { handedFromDiffers } from '../handed-from.js';
import { handoverAskKind, handoverAskLine, handoverAskTitle } from './handover-ask-words.js';
import { byHandHostsOf, waitingWithoutByHand } from '../research-archives-by-hand.js';
import { holdRedrawWhilePressed } from './press-hold.js';
import { holdScrollPlace } from './scroll-place.js';
import { inDeviceMode } from './device-mode-ui.js';
import { handedOf, handoverOffered, queueTaskFrom } from '../task-handover-view.js';
import { handedQueueSum, handoverResultLine } from './handover-give-ui.js';
import { takeHandoverGo } from './handover-recipient-ui.js';
import { batchHeldChange } from '../batch.js';
import { allMedia } from '../media.js';
import { cloneTreeDataAsJson } from '../clone.js';
import { noteOverviewSectionRows } from './overview-columns-ui.js';
import { waitingAuditMarkEl, waitingAuditShown } from './waiting-task-ui.js';
import { answeredQueueTag, queueAnswerEditable, queueAnswerTaken } from './queue-answered-ui.js';
import { stampResearchTree } from '../person-lists-data.js';
import { pressOnToast } from '../sheet-toasts.js';
import { setResearchActionLabel, researchActionMark, researchBridgeActionLabel } from './research-open-mark.js';
import { queueRowLit } from './queue-row-lit.js';
import { agentTaskRowFlash, agentTasksDoneOpen, instructionRest, queueInstructionOpen, setAgentTasksDoneOpen, toggleQueueInstruction } from './agent-task-changes-ui.js';
import { previewEl } from './material-sort-ui.js';
import { cachedMaterialList, materialFileItem } from '../materials.js';
import { DataManager, migrateData, migrateDataSteps, storedTreeForExport } from '../data.js';
import { guardEdit } from './browse-mode-ui.js';
import { countLivingPersons } from '../privacy.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { holdImageWrites, IMAGES_CARRIED_EVENT, imageLoads, notesOf, pendingFromNotes, startImageLoad, withCameImages, withFilledImages, withWaitingImages, type ImageLoadQueue, type ImageWritesHold, type ImageFill, takePendingImages, windowEmit, withArrivedImages, type PendingImage } from '../image-loads.js';
import { ZoomPan } from '../zoom.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { researchHypothesisLogLine } from '../research-hypotheses.js';
import { sessionTone } from '../live-follow-targets.js';
import { hasFollowPrefs, resetFollowPrefs, restoreFollowPrefs } from '../live-follow-prefs.js';
import { helpMark, keepHelpMarkFocus } from './help-mark.js';
import type { HelpTopic } from '../help/topics.js';
import { deletedSourcesToSend } from '../source-retract.js';
import { StromData, TreeId, PersonId, ResearchLink, SourceExcerpt, TreeImagesVariant } from '../types.js';
import { runToEnd } from '../steps.js';
import { baseCopySteps } from '../research-changes.js';
import { inOwnTask, paintPause, pauseWhenLong, runInParts } from './in-parts.js';
import { inputRests } from './quiet-input.js';
import { parseGedcom, parseGedcomSteps, convertToStrom, convertToStromSteps, decodeGedcomFile, parseGedcomDate } from '../ged-parser.js';
import { formatFlexDate, instantLocalDay } from '../dates.js';
import { formatLiveTime, formatLiveClock } from '../live-time.js';
import { runOnceTitleText, runWithLabel } from '../research-runs-text.js';
import type { RunChoices } from '../run-choices.js';
import { generalQueueCount, lineRunGroups, lineRunOf, linesWithRun, liveRuns, queueTaskTakenByLine, runLinesOn } from '../research-runs.js';
import { isDesktop, isMobile } from '../breakpoints.js';
import { returningText } from './research-load-ui.js';
import { livePanelDrawnSections, livePanelNothingAtWork, livePanelWorkingOnly } from './live-panel-working-only.js';
import {
    readResearchHeader, parseLoopbackUrl, parseLiveBridge, contentFingerprint, personsInOrderOf, fingerprintLike, isCurrentFingerprint,
    decideResearchOpen, stabilizeIds, stabilizeIdsSteps, contentFingerprintSteps, keepTitles, researchHasTitles, withResearchTitles, TITLES_FEATURE, carryOverMedia, carryOverMediaSteps, carryOverUnknownPartners, sanitizeLiveStatus, sanitizeLiveChange,
    sanitizeLiveEnd, sanitizeWorking, WORKING_HELPS_FEATURE, WORKING_SAVING_FEATURE, holdsSaid, researchFamilyPartners, researchFamilyPartnersSteps, workingWithFamilyPersons, parseEventData, extractChangedRefs, personsByRefs,
    humanizeChange, isGedcomFileName, isSafariBrowser,
    parseSendBridge, sanitizeSyncReply, researchSchemeUrl, researchConflictRef, researchTaskRef,
    ResearchLinkAction, ResearchLinkParams, LiveBridgeUrls, LiveStatus, LiveChange, LiveWorker, LiveWaiting,
    LiveQueueItem, LiveSpend, LiveIntake, LiveDirection, LiveBusy, LiveRunWire, LiveRunEnded, LiveRunLimits, LiveAgent, LiveWork, ResearchCaps, BrowserInfo, LiveOffLine, LiveBooks, ResearchHeaderInfo, ExportXrefs, ResearchAccepts, statusAgentless,
    LiveQueueCounts, QUEUE_PAGE_FEATURE, QUEUE_SEARCH_FEATURE, type QueueTaskKind,
    researchLinkMark, researchMarkNone, researchUrlMark, researchMediaKeys, researchFilesChanged, researchHoldsMoreFiles, MEDIA_BASE_MAX, researchMediaSentAfterReturn,
    hasPeople,
} from '../research-link.js';
import type { HealthStatus } from '../research-health-ai.js';
import { keepTreeOwn } from '../research-keep.js';
import { keepSourceNotes, withResearchNotes } from '../source-note-keep.js';
import { syncMergeHold } from '../merge/research-hold.js';
import { uiModule } from './module.js';
import { fileLooksLikeShowcase, showcaseLangParam } from '../showcase-download.js';
import { returnFocusAfterViewer } from './sources.js';
import { researchDevicePage, researchDeviceState, noteResearchDeviceActions, parseDeviceBridge, researchDeviceAgentLink, researchDeviceLinkAllows, researchLinkActionOf, type ResearchLinkMarkParams } from '../research-link.js';
import { showcaseQueueActions } from './sample-why.js';
import { TASK_INSTRUCTION_FEATURE, TASK_REVIEW_FEATURE, reviewPersonCount, type LiveReview, type ReviewDecidedDid, ReviewDecidedItem, type ReviewItem } from '../research-link.js';
import { noteReviewEvent, syncReview } from '../research-review-write.js';
import { appItemsChanged } from '../ged-lists.js';
import { type LiveWaitingCounts } from '../research-link.js';
import { inShowcase, researchNow, researchShowcaseShown, showcaseActionOfLink, showcaseActionOfUrl, showcaseWhy, parseShowcaseBridge } from '../research-link.js';
import { suggestAfterStatus, type LiveSuggest } from '../research-suggest.js';
import { showcaseEventSource } from '../showcase-bridge.js';
import { noteDeviceTrees } from '../device/device-trees.js';
import { deviceEventSource, isDeviceTunnelled } from '../device/device-bridge.js';
import { filesNotTaken, filesToldAfterSend, filesToldWithout, toldKind, type FilesTold, type ToldKind } from '../files-told.js';
import { withAppVersion, researchGedcomTitles, researchSendsReadings, researchSendsSourceFields, researchMediaOut, NO_MEDIA_FEATURES, type ResearchMediaOut, TitlesInGedcom, changeKind, changeAdds, sanitizeLiveLog, sourceIdsByRef, findSourceTitle, lineNewerThanLoaded, textKind, textPersonRefs, textWithoutRefs, LiveChangeKind, LiveLogEntry, LiveCommitAdds, LiveRecent, waitingAnswerPlace, booksOn, waitingGainOn, LOG_SINCE_FEATURE } from '../research-link.js';
import { logPeriod, periodSpan } from '../research-period-log.js';
import { overviewChanged, overviewInWindow, sectionWindowsOpen } from '../windows/overview-window.js';
import { AGENT_DONE_MS, AGENT_DONE_FADE_MS, ResearchCardInfo, setResearchCardInfoProvider } from '../card-signals.js';
import {
    activeDirections, directionGlyph, directionsMulti, keepLineFocus, lineGlyphFor, linesMulti, queueDirectionFilter, selectedLine,
    taskDirectionName, workingLineCount, workingLineGroups,
} from './research-directions-ui.js';
import { iconSvg } from '../icons.js';
import { queueHoldText, waitsText, workingHoldText } from '../research-holds.js';
import {
    branchName, focusQueueMoved, personByRefn, queueBranchFilter, queueNextFor, queueNextOffered, queueRowFlash, queueWhyText, setQueueBranchFilter, taskMenuOrders, taskOrderOffered, taskStateOffered,
    taskProblemBox, waitBranchText, waitingLineText, workingWhyText,
} from './research-offline-ui.js';
import { drawRowMoreBusy } from './row-busy.js';
import { directionPlacesKept, type TaskOrderDo, type DirectionPlaces } from '../research-directions-write.js';
import { ownWriteRunning, ownWritesSettled } from '../research-own-writes.js';
import { agentMirror } from '../windows/agent-mirror.js';
import { type WaitingScope } from '../research-waiting.js';
import { handedFileOf, handedFileTitle, onePerHandedFile, waitingHandedFileLine, waitingHandedLine } from '../task-handed.js';
import type { HandoverLogAccept, LiveHandover } from '../task-handover.js';
import { isOffLine, waitingItemOpenKeys, waitingLineTodoCount, waitingOffLineCount, waitingOffLineOn } from '../research-waiting.js';
import { FLAT_GROUP, OTHER_GROUP, listedBook, panelWaiting, panelWaitingGroups, textWithLinks, todoWaiting, waitingSection, waitingTodoCount, type WaitingGroupOpts } from '../research-waiting.js';
import { bookHeadTitle, bookTitle, urgentBooks } from '../research-books.js';
import { agoShort } from '../research-others.js';
import {
    PrefKey, SECTION_PREFS_EVENT, SectionPref, autoFoldOrder, hasSectionPrefs, isImportantWaiting, resetSectionPrefs, restoreSectionPrefs, newWaiting, noteWaitingSeen, panelSectionOrder, sectionPrefs, sectionPrefsSnapshot, setSectionPref, topPrefs,
    waitingSeen, watchSectionPrefsStorage, PANEL_PREF_KEYS,
} from './live-section-prefs.js';
import { groupTitleMoreEl, shownWaitingGroups, waitingGainEl, storedWaitingGroupMode, storedWaitingOrder, waitingGroupName, waitingSinceText } from './waiting-order-ui.js';
import {
    QUEUE_ROWS_CAP, QueueFilter, QueueList, loadMoreQueueList, noteQueueRev, onQueueListsChange, queueList, queueListItem, queueRemote, requestQueueList,
    resetQueueLists, retryQueueList,
} from '../research-queue-pages.js';
import { resetDecidedLists } from '../research-decided-pages.js';
import {
    QueueSearch, activeQueueSearch, clearQueueSearch, markQueueSearchPending, queueSearchFor, queueSearchOffered, sayQueueSearch,
} from './queue-search-ui.js';
import {
    type QueueFilterChip, type QueueFilterGroup, type QueueNarrowing, type QueueStateFilter, addQueueFilterKind, clearQueueFilter,
    pickQueueFilterState, queueFilterEmptyRow, queueFilterFor, queueFilterKindsOf, queueFilterLinesOf, queueFilterRow, queueItemNarrowed,
    queueKindChips, queueKindName, queueKindsSaid, queueLinesNarrowed, queueManyTags, queueOwnNextCount, queueOwnNextSaid, queueStateFilterOf,
    setQueueFilterKinds, setQueueFilterLines, toggleQueueFilterKind,
} from './queue-filter-ui.js';
import {
    finishQueuePickAll, noteQueuePickShown, pruneQueuePick, queuePickAllPending, queuePickFlashing, queuePickOn, queuePickProblem,
    queueTaskAtWork,
} from './queue-pick-ui.js';
import { parseDeepLink } from '../deep-link.js';
import { followNotice, researchNameBeside, FOLLOW_NOTICE_MS, FOLLOW_HIGHLIGHT_MS, FollowTreeRef } from '../research-follow.js';
import { SettingsManager } from '../settings.js';
import { countImages, stripMedia } from '../attachments.js';
import { photosStayInResearch } from '../remote-photos.js';
import { setRemoteThumbSource } from '../remote-thumbs.js';
import { refillRemoteThumbs } from '../image-src.js';
import { exportToGedcom, countFamilies, type GedcomMediaCounts, type GedcomMediaRef } from '../ged-exporter.js';
import { NO_CITATION_FEATURES, researchCitationsOut, type ResearchCitationsOut } from '../citation-gates.js';
import { safeFileName } from '../filenames.js';
import {
    noteResearchLinks, announcedResearchLinks, announcedResearchScheme, researchLinksEnabled, noteResearchWaiting, storedResearchWaiting,
    noteResearchBridge, noteResearchBridgeStatus, researchTreeOfStatus, patchResearchAutoState, researchAutoState, researchIdAtBridge, ResearchLinkBefore,
    storedResearchBridge, isBridgelessWindow,
} from '../research-device.js';
import { satResearchForward } from '../windows/window-sat-research.js';
import { rememberBridgeStatus, researchSendMode, researchStatusNow, researchMediaFirstAgain, researchBridgeDownNow } from './research-sync-ui.js';
import { openResearchBusy, withHandoff, type OpenBusyResult, type OpenBusyOpts } from './research-open-busy.js';
import { endResearchAdoptWait } from './research-adopt-ui.js';
import { countGedcomPersons, readBodyWithProgress, type TreeDownloadWatch, type TreeLoadRun } from './tree-load-progress.js';
import type { ProgressToastHandle, ToastHandle } from './toast.js';
import { holdLeave } from './busy-leave.js';
import { BUSY_SHOW_MS, TREE_LOAD_STATE_MS, announceBusy, busyErrFromBridge, busyShownOn, busySpinHtml, busyStep, runBusy } from './busy.js';
import { TreeEditLock } from './tree-edit-lock.js';
import { sourceReadings, researchSendVouches, conflictTakeovers, heldConflicts } from '../research-sync.js';
import { currentAppBrowser, appBrowserName } from '../research-transfer.js';
import { localNetworkStatus } from '../local-network.js';
import { pendingAdopt } from './pending-adopt.js';
import { shownName, shownNameOrEmpty, fitNameHtml } from '../person-name.js';
import { researchPersonRef } from '../verify.js';
import { bindSectionMenu, keepSectionControlFocus, sectionClickSwallowed, sectionMovedNow } from './live-section-edit-ui.js';
import { BRIDGE_ANSWER_MS, BridgeStatusBusy, askWhileBusy, statusBusyOf } from '../bridge-ask.js';
import { findLostFiles, researchVersionStandIns } from '../research-files.js';
import { treeImageShas } from '../research-media-ref.js';
import { bridgeGivesEtag, bridgeGivesImagesByHash, bridgeGivesStale, staleTreeUrl, storedTreeEtag, treeAsksAppMedia, treeFamilyPartners, treeFileState, treeReplyEtag, treeReplyHeads, treeReplyImages, type TreeReplyHeads } from '../research-tree-file.js';
import { gedStateUrlOf, readGedState, waitForTree, TreeSilentError, TREE_GED_SILENCE_MS, type GedStateRead } from '../research-tree-wait.js';
import { setStoredImagesBridge, withFetchedImages } from '../stored-images.js';
import { imagesBeforeOutput } from './output-images.js';
import { ImageBatchFailed, addHeldImages, fetchImagesHad, findImageRefsSteps, findNamedFileShasSteps, forgetHeldImages, heldImageIds, imagesUrlOf, internHeldImages, refTreeUrl, treeUrlOfImages, resolveHeldImageRefs, resolveImageRefs, sha256Hex, type ImageRef, type ImageResolveDeps } from '../research-image-refs.js';
import { imageIdsBySha, imageMetaOf } from '../image-meta.js';
import { arrivedPoolIds, poolArrivedImages, pooledIds } from '../media-pool.js';
import { POOL_REF, poolIdOf } from '../image-ref.js';
import { onImagesInterned } from '../image-intern.js';
import { registerMemoryImages } from '../pool-memory.js';
import { completeStatus, statusAskUrl } from '../status-parts.js';
import { expandedData } from '../image-expand.js';
import { exportGedcomWithImages, gedcomText, type GedcomRun, type GedcomWithImages } from '../ged-export-images.js';
import { looksLikeGedcom } from './file-pick.js';
import { draggedFile, dragLooksLikeJson, dropRoute, isJsonFileName, isZipFileName } from '../drop-route.js';
import type { DropInto } from '../tree-drop.js';
import { createSha256 } from '../sha256.js';
import { localIsoDay } from '../import-origin.js';
import { deviceClient, type DeviceClient } from '../device-client.js';
import { otherDeviceWords, sendSourceWords } from '../conflict-devices.js';
import { importAskWho } from '../research-import-ask.js';
import { missingAskWho } from './waiting-missing-ui.js';
import { storyWaitingTarget, storyWithDraft } from './story-compare-ui.js';
import { isWaitingLink, waitingWay, type WaitingWay } from '../waiting-way.js';
import { noteLastFollowed } from '../live-last-followed.js';

/** What a research open needs to know from the file (or the bridge). */
export interface ResearchSource {
    treeId: string | null;
    name: string | null;
    date: string | null;
    /** Header `_STROM_ASOF` (an ISO instant in UTC, or a bare day from older research). */
    asOf?: string;
    /** The research commit (file header `_STROM_HEAD`); the bridge passes it in opts. */
    head?: string | null;
    /** `_STROM_MODE archive`: the research works without an agent. */
    mode?: 'archive' | null;
    /** The file came with the tree's own files (`media=app`, spec 108 §5): its media are the archive's. */
    appMedia?: true;
}

/**
 * The media the archive gave tree `treeId` at its last return with them
 * (spec 108 §5), as researchMediaKeys: what is in it and missing now was
 * taken away there and is not kept. Null — every medium of the app kept —
 * when none came yet (K2.7); undefined when this file did not come with them
 * (carryOverMedia as ever).
 */
export function researchMediaBaseOf(treeId: TreeId | null | undefined, source: ResearchSource): ReadonlySet<string> | null | undefined {
    if (!source.appMedia || !source.treeId) return undefined;
    if (!treeId) return null;
    const base = researchAutoState(treeId).mediaBase;
    return base && base.research === source.treeId ? new Set(base.keys) : null;
}

/**
 * A file with the tree's own files was loaded into `treeId` with its images
 * (`research`, as it came): its media are the base of the next return, and
 * when nothing of the app's own had to be kept (`carried`), the archive
 * holds them all — no first write with them is due (K2.7, spec 108); when
 * some were, one write with them is due (researchMediaSentAfterReturn).
 * `told`: what the research was still not told of the files (toldAfterVersion).
 */
export function noteResearchMediaReturn(treeId: TreeId, researchId: string, research: StromData, carried: number, told?: FilesTold): void {
    // Files kept here that the archive lacks: the mark goes, and one write with them goes by itself (once more on this page).
    const sent = researchMediaSentAfterReturn(researchId, carried);
    patchResearchAutoState(treeId, {
        mediaBase: { research: researchId, keys: researchMediaKeys(research).slice(0, MEDIA_BASE_MAX) },
        appMediaSent: sent,
        filesTold: told ?? filesToldWithout(researchAutoState(treeId).filesTold, ['file', 'text']),
        mediaMissed: undefined,
        filesLeft: undefined,
    });
    if (!sent) researchMediaFirstAgain(treeId);
    mediaRetryDone(treeId);
}

/**
 * What the research was not told yet of `kinds`, once its version `research`
 * (as it came) is in place as `loaded` over `previous`: a thing of the tree's
 * own kept over it that it lacks stays due, all it has is told. Other kinds as
 * they were.
 */
export function toldAfterVersion(treeId: TreeId, research: StromData, previous: StromData | null, loaded: StromData, kinds: readonly ToldKind[]): FilesTold | undefined {
    const told = researchAutoState(treeId).filesTold;
    if (!told || !Object.keys(told).some(k => kinds.includes(toldKind(k)))) return told;
    if (!previous) return filesToldWithout(told, kinds);
    return filesToldAfterSend(told, stabilizeIds(research, previous), loaded, { put: kinds, off: kinds });
}

/**
 * A version of a research that keeps the tree's own files was loaded into
 * `treeId` without them (its images by hash could not all be had, so the file
 * with its images in it came, which never has them): the tree may lack files
 * the archive holds, so its writes only add, never take one off there, until
 * a version with them comes (noteResearchMediaReturn).
 */
export function noteResearchMediaMissed(treeId: TreeId, researchId: string): void {
    patchResearchAutoState(treeId, { mediaMissed: researchId });
}

/**
 * After a version came without the tree's own files (noteResearchMediaMissed):
 * the waits before each new attempt to have them, then the notice with "Try
 * again". The images themselves are each asked again a few times already
 * (IMAGE_RETRY_MS); these try the whole file with them once the bridge may
 * have recovered.
 */
export const MEDIA_RETRY_MS: readonly number[] = [5_000, 30_000];
/** Trees whose files are being tried again (attempts planned or running): one round each. */
const mediaRetrying = new Set<TreeId>();
/** Trees whose missing files are being compared with their research now (researchRepairFiles). */
const repairing = new Map<TreeId, Promise<boolean>>();

/** Images of the tree are being downloaded now. */
function imagesComing(treeId: TreeId): boolean {
    const load = imageLoads.current();
    return load?.treeId === treeId && load.snapshot().phase === 'running';
}
/** Trees told this session that the research's photos could not be loaded (said once, unless asked again). */
const mediaTold = new Set<TreeId>();
/** The notice's kind (its toast is taken away once the photos come). */
const MEDIA_MISSED_TOAST = 'research-media-missed';

/** Since when a queue filter's first page has been read (6.3: shown after 120 ms, said once). */
const queueLoadSince = new Map<string, number>();

/**
 * Whether a filter's first page on its way shows yet (120 ms after it began; until then
 * the overview is drawn again at that moment). Said once in the shared busy region.
 */
function queueLoadShown(key: string, redraw: () => void): boolean {
    const now = Date.now();
    const since = queueLoadSince.get(key);
    if (since === undefined) {
        queueLoadSince.set(key, now);
        setTimeout(() => {
            if (queueLoadSince.get(key) !== now) return;
            announceBusy(strings.live.queueLoading);
            redraw();
        }, BUSY_SHOW_MS);
        return false;
    }
    return now - since >= BUSY_SHOW_MS;
}

/** "Loading tasks…" in the queue's heading while a filter's first page is read. */
function queueLoadingStatus(): HTMLElement {
    const st = el('span', 'busy-st live-queue-loading');
    st.innerHTML = busySpinHtml(12);
    st.append(strings.live.queueLoading);
    return st;
}

/** A version with the tree's own files came: no attempt or notice for it is due any more. */
function mediaRetryDone(treeId: TreeId): void {
    mediaTold.delete(treeId);
    if (typeof document === 'undefined') return;
    document.querySelector(`.toast[data-kind="${MEDIA_MISSED_TOAST}"]`)?.remove();
}

export interface LiveChangeItem {
    text: string;
    at: string;
    personIds: PersonId[];
    /** What it is about (the overview's filters). */
    kind: LiveChangeKind;
    /** The agent's task when it came ('' = none known). */
    task: string;
    /** The research version it came with ('' = unknown). */
    head: string;
    /** The research direction it was for ("G0002"; a newer research). */
    research?: string;
    /** The sources the line names, by the research's IDs ("S0012"; a newer research). */
    sourceRefs?: string[];
    /** A hypothesis decided in the Strom app (its `what` line says so; spec 074 V14). */
    inApp?: boolean;
    /** The browser whose send wrote it (`via`, spec 094 K2.4); absent: not a send, or one without a device. */
    via?: DeviceClient;
    /** The first line of a change that took a result over (spec 201 §7): what the diary says of it. */
    accept?: HandoverLogAccept;
}

/** The research has the gateway of the home network's devices (spec 094 §9): `pc` the computer's name ('' on it). */
export interface ChangeSourceGateway {
    pc: string;
}

/** What one research commit added (the "+N people, +N sources" of the last 24 hours). */
export type LiveAdds = LiveCommitAdds;

/** The panel's sections (each folds on its own). */
export type LiveSectionKey = 'working' | 'waiting' | 'changes' | 'queue';

/** The overview's "Awaiting action" while open: what is unfolded, the open detail, what is new. */
export interface WaitingView {
    /** Phases ("phase:todo") and groups ("group:sent:<key>") folded or unfolded by hand or by a new item. */
    open: Map<string, boolean>;
    /** The one item whose detail is open (by id). */
    detail: string | null;
    /** Items to do that came while following, new to the user until the overview closes. */
    fresh: Set<string>;
    /**
     * Items to do the record of Awaiting action had not seen when the overview
     * drew them: tagged "new" until the overview closes (spec 083 K5.3, H1 a).
     */
    tagged: Set<string>;
    /** What the agent did that "Decided by the agent" is narrowed to (several at once; none: everything; B097). */
    decidedDids?: ReviewDecidedDid[];
}

export function newWaitingView(): WaitingView {
    return { open: new Map(), detail: null, fresh: new Set(), tagged: new Set() };
}

export interface LiveSession {
    bridge: LiveBridgeUrls;
    researchId: string;
    treeId: TreeId;
    name: string;
    /** The research's commit the followed tree holds (the loaded file's head with `ged.stale`). */
    head: string;
    /** `/status.directions.rev`: the print of who stands where in the lines (`directions.places`). */
    directionsRev?: string;
    /**
     * The tree shown is an older one the bridge gave at once (`tree.ged?stale=1`):
     * a newer version is being built, loaded when it comes (false: none).
     */
    preparing?: boolean;
    /** When the research last changed (ISO; '' = unknown). */
    headAt: string;
    working: LiveWorker[];
    /** The research's waiting list as shown: its last status with the rows moved by a write not yet in it (research-waiting-write-ui.ts). */
    waiting: LiveWaiting[];
    /** What the bridge can do (its last status's `features`; null: not said). */
    features: string[] | null;
    /** What the research takes from the app (its last status's `accepts`). */
    accepts: ResearchAccepts | null;
    queue: LiveQueueItem[];
    queueMore: number;
    /** The queue's counts for the filters (its last status's `queueCounts`, `queue.page`; absent: not said). */
    queueCounts?: LiveQueueCounts;
    /** The items to do by the directions and outside them (its last status's `waitingCounts`, spec 050; absent: not said). */
    waitingCounts?: LiveWaitingCounts;
    /** Tasks handed over, their results and the files being made (its last status's `handover`, spec 201; absent: not said). */
    handover?: LiveHandover;
    /**
     * Tasks to look at again (spec 194 U4, `task.review`): `/status.review`, the marked tasks read by its print
     * (`GET /review`; null: not read yet), the print read and whether there are more (research-review-write).
     */
    review?: LiveReview;
    reviewItems?: ReviewItem[] | null;
    reviewRev?: string;
    reviewMore?: boolean;
    /** What the agent decided itself, and its print (`task.review.agent`, spec 194 K6.6; absent: none). */
    reviewDecided?: ReviewDecidedItem[];
    reviewDecidedRev?: string;
    /** The tree check's print and last report (its last status's `health`, spec 091; absent: not said). */
    health?: HealthStatus;
    update: { version: string } | null;
    /** Sessions and runs working now (its last status's `busy`; absent: not said). */
    busy?: LiveBusy;
    /** The runs working now (its last status's `runs`, with `run.lines`, spec 126 U10; absent: not said). */
    runs?: LiveRunWire[];
    /** The runs ended in the research's last 10 minutes (its last status's `runsEnded`, with `run.lines`; absent: not said). */
    runsEnded?: LiveRunEnded[];
    /** The most runs at once and how many run (its last status's `limits`, with `run.lines`; absent: not said). */
    limits?: LiveRunLimits;
    /** The agents the research can start (its last status's `agents`, with `run.agents`; absent: not said). */
    agents?: LiveAgent[];
    /** The gate and a session's length for "Work on the queue…" (its last status's `work`, `work.link`; absent: not said). */
    work?: LiveWork;
    /** When `work` was last read from `/status` (ms; 1212: the run's start says how old the default it knew was). */
    workAt?: number;
    spend: LiveSpend | null;
    lastIntake: LiveIntake | null;
    /** The research's directions (empty: an older research). */
    researches: LiveDirection[];
    /** What the bridge does with the directions (its last status's `caps`; absent: an older research). */
    caps?: ResearchCaps;
    /** The agent's browser (its last status's `browser`, spec 048 §11; absent: not said). */
    browser?: BrowserInfo;
    /** Work outside the directions by branches (its last status's `offLine`; absent: not said). */
    offLine?: LiveOffLine;
    /**
     * Suggestions of new directions (its last status's `suggest`, spec 183; absent: not said). The same print
     * (`rev`) keeps the object held, so they are not drawn anew and one taken here meanwhile stays gone.
     */
    suggest?: LiveSuggest;
    /** The books of the tasks (its last status's `books`, spec 105; absent: not said). */
    books?: LiveBooks;
    /** Sections the panel folded by itself for lack of room (not remembered). */
    autoCollapsed: Set<LiveSectionKey>;
    /** Waiting task ids already shown: a new one unfolds "Waiting for you" (unless the user keeps it collapsed or hidden). */
    seenWaiting: Set<string>;
    /** New items to do that came while "Awaiting action" was collapsed or hidden: their phase and groups open when it is expanded. */
    waitingPendingOpen: Set<string>;
    /** Overview sections shown expanded until it closes (a chip, a link to them), whatever their choice; hidden ones say so. */
    overviewShown: Set<string>;
    /** How the overview shows "Awaiting action" (kept until it closes). */
    waitingView: WaitingView;
    /**
     * "Awaiting action" narrowed to a direction or a person (spec 150), until ✕ or the overview closes. The main
     * window's: it crosses to the overview's own window, whose ✕ asks the main window to drop it.
     */
    waitingScope?: WaitingScope | null;
    /**
     * An item of Awaiting action the main window asks the overview's window to show (a house's "Answer"): it crosses
     * with one snapshot only; the window opens it there.
     */
    waitingReveal?: { id: string } | null;
    /** A branch outside the directions to show in Directions there ("Show the branch ›", spec 050): with one snapshot only. */
    branchReveal?: { id: string } | null;
    /** Changes seen with the Changes section open (for "N new"). */
    seenInSection: number;
    /** A backup of the tree was taken before following first replaced it. */
    backedUp?: boolean;
    /** When following began, and the tree's people and sources then. */
    startedAt: number;
    startPersons: number;
    startSources: number;
    /** The Research overview is open instead of the small panel. */
    overview: boolean;
    /** The changes come from the research's own history (/log), not only from following. */
    logged: boolean;
    /**
     * The last /log held the research's whole history (fewer commits than it gives, every line kept): every
     * day is in `changes`. Else a day older than the oldest change kept is read of the period (spec 142 D4).
     */
    logWhole?: boolean;
    changes: LiveChangeItem[];
    /** Every commit seen (also those with nothing to show), newest first. */
    adds: LiveAdds[];
    /** The bridge's own count of the last 24 hours, from the latest status (null: that status had none; count from `adds`). */
    recent: LiveRecent | null;
    ended: boolean;
    collapsed: boolean;
    /** Changes already seen when the panel was collapsed (for "N new"). */
    seenChanges: number;
    es: EventSource | null;
    timer: ReturnType<typeof setTimeout> | null;
    /** A status asked after someone started or stopped working (null: none waiting). */
    statusSoon?: ReturnType<typeof setTimeout> | null;
    /** When that status was last asked (ms). */
    statusAskedAt?: number;
    /** The next regular look at the status while the overview is on screen (liveSteadyStatus; null: none waits). */
    steady?: ReturnType<typeof setTimeout> | null;
    /** The head such a look drew last (the tree itself follows with the research's own event). */
    steadyHead?: string;
    /** The status waited for is asked for a write of this page, not only for an event of the research. */
    statusOwn?: boolean;
    /**
     * How many `working` events came (absent: none). A status asked before
     * the last one answers with who worked then: its `working` is older than
     * the event's and is not taken (the bridge's status carries no sequence).
     */
    workingEvents?: number;
    failures: number;
    /** Since when the bridge does not answer (null: it does); it may come back (a restart). */
    lostSince: number | null;
    /** The bridge said another one comes up on its address: silence until then is no loss, even after the old one still answered (null: not said). */
    backBy?: number | null;
    /** Serialises tree refreshes (a change never overtakes another). */
    chain: Promise<void>;
}

/** Following started by opening a tree waits this long for its bridge's status (it answered seconds ago). */
const AUTO_CONNECT_MS = 3000;
/** Its bridge asked once more after following could not start (as the research's own quick ask). */
const AUTO_ASK_MS = 1500;
/** One ask of the bridge while a link waits for its proof (asked about once a second). */
const OPEN_ASK_TIMEOUT_MS = 1500;
/**
 * Wait before reconnecting to the bridge's events / between status polls
 * (also the step of the backoff while the bridge is silent). A test may
 * shorten it through `__LIVE_RECONNECT_MS`; nothing else sets it.
 */
function reconnectMs(): number {
    return (globalThis as { __LIVE_RECONNECT_MS?: number }).__LIVE_RECONNECT_MS ?? 2000;
}
/** Poll interval when the browser has no EventSource. */
const POLL_MS = 10000;
/** "Defaults restored" with its Undo stays this long (spec 057 §5). */
const RESTORED_TOAST_MS = 8000;
/** After someone starts or stops working: the status is asked this much later (the events settle)... */
const WORKING_STATUS_DELAY_MS = 1000;
/** ...and at most once in this long. */
const WORKING_STATUS_MIN_MS = 5000;
/**
 * While the overview is on screen the status is looked at this often: the research tells a change only once its
 * writes stop coming (it makes the tree for the app first), so a series of them would show only after the last one.
 */
const STEADY_STATUS_MS = 5000;
/**
 * How long the bridge may stay silent before following ends: strom can take a
 * moment to come back (a restart, a busy moment while two runs write), so the
 * app keeps asking meanwhile and says so. A test may shorten it.
 */
function lostGraceMs(): number {
    return (globalThis as { __LIVE_GRACE_MS?: number }).__LIVE_GRACE_MS ?? 60_000;
}
/** After the bridge said another one comes up on its address: so long its silence shows no loss. */
const BACK_QUIET_MS = 15000;
/**
 * The app's windows all hidden this long close the event stream to the research's bridge (K063): an open
 * stream keeps the bridge at work (git every tick). One seen again (this tab, or a satellite: the overview's
 * window, a section's, a view's, all drawn from this window's state) opens it again; its hello, the /log and a
 * new tree.ged bring what happened meanwhile.
 */
const HIDDEN_PARK_MS = 5 * 60_000;
/** Runs while this tab is hidden, until HIDDEN_PARK_MS after the last moment a window of the app was seen. */
let hiddenParkTimer: ReturnType<typeof setTimeout> | null = null;
/** Since when this tab is hidden (null: seen). */
let mainHiddenAt: number | null = null;
/**
 * The satellites' last moment seen (window-registry lastSeenAt; null: none said). A satellite seen says so
 * every SEEN_SAY_MS; one gone without a word (a crash) counts as seen until its last word.
 */
let satellitesSeenAt: () => number | null = () => null;
/** What became of a change: the tree has it (or following is over), the research left before it was in place, not to be had now. */
type LiveTaken = 'taken' | 'left' | 'failed';
/** The tab has been hidden HIDDEN_PARK_MS: no stream to (and no reconnect of) the bridge until it is seen again. */
let liveParked = false;

/** A head the regular look at the status found that neither the tree nor the last look has. */
export function steadyStatusNews(head: string, shown: { head: string; steadyHead?: string }): boolean {
    return !!head && head !== shown.head && head !== shown.steadyHead;
}

/** Following of a bridge on this computer (not a gateway's device stream, not a showcase): the one a hidden tab lets rest. */
function parksWhenHidden(s: LiveSession): boolean {
    return !parseDeviceBridge(s.bridge.events) && !parseShowcaseBridge(s.bridge.events);
}
/** The first status asked after that (the new bridge starts). */
const BACK_FIRST_MS = 500;
/** The longest wait between two attempts while the bridge is silent. */
const RETRY_MAX_MS = 5000;
/** Most change lines kept while following (the overview lists them all). */
const MAX_CHANGES = 3000;
/** The most commits /log gives (sanitizeLiveLog's limit): fewer is the research's whole history. */
const MAX_LOG_ENTRIES = 500;
/** Change lines in the small panel. */
const PANEL_CHANGES = 5;

/** The small panel hides on another tree and while the overview (which shows the same) is drawn. */
function livePanelHidden(s: LiveSession): boolean {
    // The overview in its own window (spec 079 6g): the small panel stays here.
    return DataManager.getCurrentTreeId() !== s.treeId || (s.overview && !s.ended && !overviewInWindow()) || viewingShown();
}

/**
 * The overview open without following on the tree on screen: it hides the
 * panel (an ended following's, or the one without following) as a followed
 * research's overview does; the panel lay over its ⤡ and took its click.
 */
function viewingShown(): boolean {
    // Kept for the overview's own window (6g): nothing is drawn over the panel here.
    return !!viewing && viewing.treeId === DataManager.getCurrentTreeId() && !overviewInWindow();
}

/** Whether a panel section is folded: the user's choice, else the panel's own. */
function panelSectionCollapsed(s: LiveSession, key: LiveSectionKey): boolean {
    const p = sectionPrefs()[key];
    return p === 'collapsed' ? true : p === 'expanded' ? false : s.autoCollapsed.has(key);
}

/** A section the user hid: not drawn at all. */
function panelSectionHidden(key: PrefKey): boolean {
    return sectionPrefs()[key] === 'hidden';
}

/**
 * How a panel section shows now and why (for the Customize panel editor):
 * `autoFolded` = folded by the panel itself for lack of room (no choice made).
 */
export function livePanelSectionState(key: LiveSectionKey): { current: SectionPref; autoFolded: boolean } {
    const p = sectionPrefs()[key];
    const s = live;
    if (p) return { current: p, autoFolded: false };
    const autoFolded = !!s && s.autoCollapsed.has(key);
    return { current: autoFolded ? 'collapsed' : 'expanded', autoFolded };
}

/**
 * "Awaiting action" in a heading while it is collapsed or hidden: the items
 * to do, those not seen yet, and whether any (of all to do / of the new) is
 * important. The first look at a tree notes what is there as seen.
 */
export function waitingHeadInfo(s: LiveSession): { todo: number; off: number; fresh: number; important: boolean; freshImportant: boolean } {
    const all = todoWaiting(s.waiting);
    let seen = waitingSeen(s.treeId);
    if (!seen) {
        noteWaitingSeen(s.treeId, all.map(w => w.id));
        seen = new Set(all.map(w => w.id));
    }
    // The work outside the directions is said apart (spec 050): it neither counts nor alerts as the rest does.
    const todo = waitingOffLineOn(s) ? all.filter(w => !isOffLine(w)) : all;
    const fresh = newWaiting(todo, seen);
    // The tasks to reconsider (spec 194 U4 §1) count as tasks to do, each that waits for a person (K6.6).
    return { todo: waitingLineTodoCount(s) + reviewPersonCount(s.review), off: waitingOffLineCount(s), fresh: fresh.length, important: todo.some(isImportantWaiting), freshImportant: fresh.some(isImportantWaiting) };
}

/** "Awaiting action" is expanded and in view: what is to do now is seen. */
export function noteWaitingShown(s: LiveSession): void {
    noteWaitingSeen(s.treeId, todoWaiting(s.waiting).map(w => w.id));
}

/** The "N new" chip in the heading of a collapsed "Awaiting action" (null: nothing new). */
export function waitingNewChip(s: LiveSession): HTMLElement | null {
    const info = waitingHeadInfo(s);
    if (info.fresh === 0) return null;
    const chip = el('span', `live-panel-chip live-panel-new live-section__new${info.freshImportant ? ' is-important' : ''}`, strings.live.newChanges(info.fresh));
    if (info.freshImportant) chip.title = strings.live.importantHint;
    return chip;
}

/**
 * The "Waiting N" chip that keeps a collapsed or hidden "Awaiting action"
 * in sight (amber; solid with a dot while a decision or a permission waits).
 * With nothing but work outside the directions (spec 050): "+ N outside the directions", quiet.
 */
export function waitingChip(s: LiveSession, onClick: () => void, cls = ''): HTMLButtonElement | null {
    const info = waitingHeadInfo(s);
    if ((info.todo === 0 && info.off === 0) || s.ended) return null;
    const L = strings.live;
    const chip = info.todo === 0
        ? el('button', `live-panel-chip live-panel-waitchip${cls ? ` ${cls}` : ''}`, L.waitingOffLineMore(info.off))
        : el('button', `live-panel-chip live-panel-chip--warn live-panel-waitchip${cls ? ` ${cls}` : ''}${info.important ? ' is-important' : ''}`, L.waitingShort(info.todo));
    chip.type = 'button';
    chip.setAttribute('aria-label', info.todo === 0 ? `${strings.research.waiting}: ${L.waitingOffLineMore(info.off)}` : L.waitingChipAria(info.todo));
    if (info.important) chip.title = L.importantHint;
    chip.onclick = (e) => {
        e.stopPropagation();
        onClick();
    };
    return chip;
}

/** The box that says every section is hidden, with the way to Customize panel. */
export function appendAllHidden(host: HTMLElement, onEdit: (anchor: HTMLElement) => void): void {
    const L = strings.live;
    const box = host.appendChild(el('div', 'live-panel-allhidden'));
    box.appendChild(el('span', 'live-panel-allhidden__text', L.allHidden));
    const link = box.appendChild(el('button', 'link-button live-panel-allhidden__edit', L.editPanel));
    link.type = 'button';
    link.onclick = () => onEdit(link);
}

/** "16 min", "1 h 5 min" since a moment. */
export function liveDuration(since: number, now = researchNow()): string {
    const min = Math.max(0, Math.floor((now - since) / 60000));
    return min < 60 ? strings.live.minutes(min) : strings.live.hoursMinutes(Math.floor(min / 60), min % 60);
}

/** How a section of the panel or the overview folds, and what its heading carries besides the title. */
export interface LiveFold {
    id: string;
    collapsed: boolean;
    onToggle: () => void;
    /** Chips after the title, inside the heading's button (part of its name): "N new", "hidden". */
    extra?: HTMLElement[];
    /** Shown expanded for a while whatever the choice: the heading does not fold. */
    locked?: boolean;
    /** A line between the heading and the body ("Hidden section, shown until the overview closes."). */
    note?: HTMLElement;
    /** The section's own menu (right click, a long press, Menu / Shift+F10): at the pointer, or under the heading (null). */
    menu?: (head: HTMLElement, at: { x: number; y: number } | null) => void;
    /** ⧉ "Open in a window" of an overview section (spec 161 K1.1): after the heading's control, before "?". */
    window?: { label: string; open: () => void };
    /**
     * The section drawn alone in a window of its own (spec 161 §2): no heading; its title, chips, summary and "?"
     * go to the window's head, its control stays at the top of the body.
     */
    alone?: (parts: LiveSectionParts) => void;
}

/** What a section's heading carries, handed to the head of a window that shows the section alone (spec 161 §2). */
export interface LiveSectionParts {
    title: string;
    extra: HTMLElement[];
    summary: HTMLElement | null;
    help: HelpTopic | null;
}

/** ⧉ of a section's heading: the section in a window of its own (spec 161 K1.1). */
function sectionWindowButton(w: NonNullable<LiveFold['window']>): HTMLElement {
    const btn = el('button', 'research-overview__window live-section__window', '⧉');
    btn.type = 'button';
    btn.setAttribute('aria-label', strings.win.sectionOpenAria(w.label));
    btn.title = strings.win.sectionOpen;
    btn.onclick = () => w.open();
    return btn;
}

/**
 * A section in a window of its own, in its place in the overview (spec 161 §3): one button as a folded heading,
 * "Diary is in a separate window · click brings it to the front".
 */
export function sectionAwayRow(key: string, title: string, focus: () => void): HTMLElement {
    const W = strings.win;
    const row = el('button', 'live-panel-heading live-section__head live-section__head--away');
    row.type = 'button';
    row.dataset.sec = key;
    const whole = W.sectionAwayAria(title);
    row.title = whole;
    row.setAttribute('aria-label', whole);
    row.appendChild(el('span', 'live-section__chevron')).setAttribute('aria-hidden', 'true');
    row.append(el('span', 'live-section__title', title), el('span', 'live-section__away', W.sectionAway));
    row.appendChild(el('span', 'live-section__sum live-section__away-mark', '⧉')).setAttribute('aria-hidden', 'true');
    row.onclick = () => focus();
    return row;
}

/**
 * A section heading that folds its section: ▾/▸, the title, and a summary
 * on the right. Returns the section's body (empty and hidden when folded).
 */
export function liveSection(host: HTMLElement, o: {
    id: string; title: string; summary?: string; summaryCls?: string;
    /** In place of `summary`: an element of its own (a folded section's search, spec 083 §1). */
    summaryEl?: HTMLElement;
    collapsed: boolean; headCls?: string; onToggle: () => void;
    /** A control beside the heading (not inside its button). */
    aside?: HTMLElement;
    /** A class of the heading's row (with `aside`). */
    rowCls?: string;
    /** The help mark "?" of this place: the last item of the heading row, after `aside`. */
    help?: HelpTopic;
    /** Right after the title, before `extra` ("+ 12 outside the directions", spec 050). */
    after?: HTMLElement;
    extra?: HTMLElement[];
    locked?: boolean;
    note?: HTMLElement;
    menu?: LiveFold['menu'];
    window?: LiveFold['window'];
    alone?: LiveFold['alone'];
}): HTMLElement {
    if (o.alone) {
        // Alone in its window (spec 161 §2): the heading's parts go to the window's head; the body never folds.
        const summary = o.summaryEl ?? (o.summary ? el('span', `live-section__sum${o.summaryCls ? ` ${o.summaryCls}` : ''}`, o.summary) : null);
        o.alone({ title: o.title, extra: [...(o.after ? [o.after] : []), ...(o.extra ?? [])], summary, help: o.help ?? null });
        if (o.aside) {
            const row = el('div', 'live-section__headrow live-section__headrow--aside');
            row.append(o.aside);
            host.append(row);
        }
        if (o.note) host.append(o.note);
        const body = el('div', 'live-section__body');
        body.id = o.id;
        host.append(body);
        return body;
    }
    const head = el('button', `live-panel-heading live-section__head${o.headCls ? ` ${o.headCls}` : ''}`);
    head.type = 'button';
    head.setAttribute('aria-expanded', String(!o.collapsed));
    head.setAttribute('aria-controls', o.id);
    const chevron = el('span', 'live-section__chevron', o.collapsed ? '▸' : '▾');
    chevron.setAttribute('aria-hidden', 'true');
    head.append(chevron, el('span', 'live-section__title', o.title));
    // A pause between the title and each chip for a screen reader (the spans would run together).
    for (const x of [...(o.after ? [o.after] : []), ...(o.extra ?? [])]) head.append(el('span', 'live-section__sep', ', '), x);
    if (o.summaryEl) head.appendChild(o.summaryEl);
    else if (o.summary) head.appendChild(el('span', `live-section__sum${o.summaryCls ? ` ${o.summaryCls}` : ''}`, o.summary));
    if (o.locked) {
        head.setAttribute('aria-disabled', 'true');
        head.classList.add('is-locked');
    } else {
        // The release of a long press that opened the section's menu does not fold it too.
        head.onclick = () => {
            if (!sectionClickSwallowed()) o.onToggle();
        };
    }
    if (o.menu) bindSectionMenu(head, o.menu);
    const body = el('div', 'live-section__body');
    body.id = o.id;
    body.hidden = o.collapsed;
    // Just moved in Customize panel: lit for a while.
    if (sectionMovedNow(o.id)) {
        head.classList.add('is-moved');
        body.classList.add('is-moved');
    }
    // ⧉ of an overview section (spec 161 K1.1): after the control, before "?".
    const win = o.window ? [sectionWindowButton(o.window)] : [];
    if (o.aside && o.help) {
        // The control and "?" go under the heading together when they do not fit beside it.
        const row = el('div', `live-section__headrow live-section__headrow--m${o.rowCls ? ` ${o.rowCls}` : ''}`);
        const tail = el('span', 'live-section__tail');
        tail.append(o.aside, ...win, helpMark(o.help));
        row.append(head, tail);
        host.append(row);
    } else if (o.aside) {
        const row = el('div', `live-section__headrow${o.rowCls ? ` ${o.rowCls}` : ''}`);
        row.append(head, o.aside, ...win);
        host.append(row);
    } else if (o.help) {
        const row = el('div', 'live-section__headrow live-section__headrow--help live-section__headrow--m');
        row.append(head, ...win, helpMark(o.help));
        host.append(row);
    } else if (win.length) {
        const row = el('div', 'live-section__headrow live-section__headrow--win');
        row.append(head, ...win);
        host.append(row);
    } else {
        host.append(head);
    }
    if (o.note) host.append(o.note);
    host.append(body);
    return body;
}

/** The help of the Now heading: how the agent works, or why it pauses while some run is paused (1105 §10). */
export function nowHelpTopic(s: LiveSession): HelpTopic {
    return s.working.some(w => w.paused) ? 'nowPaused' : 'now';
}

/** A change's text with the people in it as links (a click shows them in the tree). */
/**
 * The rows of one research commit, newest line first: its text in the
 * research's language (a newer research; an empty text shows nothing), else
 * its `what` lines put into words here.
 */
/** The sentence that a session or run at work is not interrupted by an update ('' = nothing at work, or not said). */
export function updateBusyText(busy: LiveBusy | undefined): string {
    return busy && (busy.sessions > 0 || busy.runs > 0) ? strings.research.updateBusy(busy.sessions, busy.runs) : '';
}

/** Why a queued task waits at the end (off the lines), or why it goes with its line (`helps`); '' = neither said. */
export function queueNoteText(q: LiveQueueItem): string {
    const r = strings.research;
    if (q.offLine === 'never') return r.queueOffNever;
    if (q.offLine === 'last') return r.queueOffLast;
    return q.helps ? r.queueHelps[q.helps] : '';
}

/** A queued task's kind in words ("story", "history"); '' = the research did not say. */
export function queueKindText(q: Pick<LiveQueueItem, 'kind'>): string {
    return q.kind ? strings.live.queueKind[q.kind] ?? '' : '';
}

/** A queued task's tags that filter the overview's Queue (spec 180 K2.1): its kind, "up next", its line. */
export interface QueueTagPick {
    kind(kind: QueueTaskKind): void;
    next(): void;
    line(id: string): void;
}

/** A tag of a row that filters the queue: a button with "Filter: …" as its title, its click the row's own. */
function filterTag(tag: HTMLElement, label: string, pick: () => void): HTMLElement {
    tag.title = strings.live.tagFilter(label);
    tag.onclick = (e) => {
        // The row's own click (a selection's toggle) is not this one.
        e.stopPropagation();
        pick();
    };
    return tag;
}

/** The tag "Instruction" of a task with the person's own instruction (spec 173 U4 §4) beyond the Queue (Now, the diary). */
export function instructionTag(): HTMLElement {
    const tag = el('span', 'live-queue-kind', strings.agentTask.kind);
    tag.dataset.kind = 'instruction';
    return tag;
}

/**
 * The small tag of a queued task's kind after its text (null: no kind said): a task with its kind of work
 * (`taskKind`) says the word of its chip in the Queue's filter ("Registers", "Instructions", spec 180 K2.1), a
 * button adding it to the filter where the Queue is filtered (`pick`); without it as before ("story", "history",
 * "Instruction", "Houses"); the task of the AI tree check (`checkTask`, `healthCheckTask`) says "Tree check".
 */
export function queueKindTag(q: Pick<LiveQueueItem, 'kind'> & { id?: string; taskKind?: LiveQueueItem['taskKind']; instruction?: LiveQueueItem['instruction'] },
    pick?: QueueTagPick | null, checkTask?: string): HTMLElement | null {
    const taskKind = q.taskKind;
    // The task of the AI tree check (origin `health:C…`, its level enrich): "Tree check", not "Beyond the registers"
    // (1217); a plain tag, its kind's filter would name another word.
    if (checkTask && q.id === checkTask) {
        const tag = el('span', 'live-queue-kind', strings.health.title);
        tag.dataset.kind = 'check';
        if (taskKind) tag.dataset.taskKind = taskKind;
        return tag;
    }
    if (taskKind) {
        const word = queueKindName(taskKind);
        const tag = el(pick ? 'button' : 'span', 'live-queue-kind', word);
        tag.dataset.kind = taskKind === 'instruction' || q.instruction ? 'instruction' : q.kind ?? taskKind;
        tag.dataset.taskKind = taskKind;
        if (pick) {
            (tag as HTMLButtonElement).type = 'button';
            filterTag(tag, word, () => pick.kind(taskKind));
        }
        return tag;
    }
    // A task with the person's own instruction (spec 173 U4 §4): "Instruction".
    if (q.instruction) return instructionTag();
    const text = queueKindText(q);
    if (!text) return null;
    const tag = el('span', 'live-queue-kind', text);
    tag.dataset.kind = q.kind!;
    return tag;
}

/**
 * The task of the AI tree check now in the queue (`/status.health.last.task`, spec 184): one check at a time, so the
 * last report's task is the only one of the check that can wait or run (1217).
 */
export function healthCheckTask(s: Pick<LiveSession, 'health'>): string | undefined {
    return s.health?.last?.task;
}

/** A task set to come next with `queue.next` (its "next" tag). */
function queueNextTagged(q: LiveQueueItem, s: LiveSession): boolean {
    // An answered task (spec 185 §4): "Answered" instead of "next".
    if (q.answered) return false;
    return q.state === 'next' && q.own === 'next' && queueNextOffered(s);
}

/** A queued task's row with `queue.next`: its "next" tag after the text, lit for a while when just moved. */
function markQueueNextRow(li: HTMLElement, text: HTMLElement, q: LiveQueueItem, s: LiveSession, pick?: QueueTagPick | null): void {
    if (queueNextTagged(q, s)) {
        // Where the Queue is filtered: a button narrowing it to the tasks put up next (spec 180 K2.1).
        const word = strings.live.queueTagNext;
        const tag = el(pick ? 'button' : 'span', 'research-queue__tag-next', word);
        if (pick) {
            (tag as HTMLButtonElement).type = 'button';
            filterTag(tag, strings.live.queueStateNext, () => pick.next());
        }
        text.append(' ', tag);
    }
    // Holding the person's answer until the agent takes it up (spec 185 §4): "Answered"; taken up meanwhile, no tag.
    if (q.answered && !queueAnswerTaken(s, q.id)) text.append(' ', answeredQueueTag());
    if (queueRowFlash(q.id) || agentTaskRowFlash(q.id)) {
        li.classList.add('research-queue__row--flash');
        if (!li.hasAttribute('tabindex')) li.tabIndex = -1;
    }
    // "Queue ›" of an answer's toast (spec 185 §3): lit with the "Line" selection for a while, over redraws too.
    if (queueRowLit(q.id)) {
        li.classList.add('is-lit');
        if (!li.hasAttribute('tabindex')) li.tabIndex = -1;
    }
}

/** The line's name after a queued task's text (" · Fíšek line"): where the Queue is filtered a button adding the line. */
function queueDirTag(name: string, research: string | undefined, pick?: QueueTagPick | null): HTMLElement {
    if (!pick || !research) return el('span', 'research-overview__dir', ` · ${name}`);
    const tag = el('button', 'research-overview__dir', `· ${name}`);
    tag.type = 'button';
    const wrap = el('span', 'research-overview__dir-wrap');
    wrap.append(' ', filterTag(tag, name, () => pick.line(research)));
    return wrap;
}

/**
 * The note of a queued task another session holds, or whose archive is used
 * now (spec 127), or which is tried again later (null: none). A task in the status's window takes the
 * status's word (fresh); a page's item beyond it keeps its own. `cls`: the
 * note's class where the row is drawn. `byHand`: "Save by hand" of a task tried again later, after its sentence.
 */
export function queueHoldNote(q: LiveQueueItem, s: LiveSession, cls = 'live-queue-note live-queue-held', byHand?: HTMLElement | null): HTMLElement | null {
    const fresh = s.queue.find(x => x.id === q.id) ?? q;
    // The row names the task's line itself (two or more lines): the sentence leaves it out.
    const text = queueHoldText(fresh, '');
    if (!text) return null;
    const note = el('span', cls, text);
    note.dataset.held = fresh.heldBy ? 'task' : fresh.archiveHeld ? 'archive' : 'later';
    if (byHand && note.dataset.held === 'later') note.append(' ', byHand);
    return note;
}

/** A queued task has its ⋯: the research's actions, a place by hand, or "Do next" for it. */
function queueRowMenu(s: LiveSession, q: LiveQueueItem, canTask: boolean, canOrder: boolean): boolean {
    // The showcase (spec 143 K4.1): no task's ⋯ (its order and its writes), the Queue's greyed actions say why.
    if (inShowcase()) return false;
    return canTask || canOrder || (queueNextOffered(s) && queueNextFor(s, q)) || (!!q.answered && queueAnswerEditable(s)) || handoverOffered(s, inDeviceMode());
}

/**
 * The note under a queued task's text (a quiet second line): why it stands
 * where it stands (a research with branches; one line, the whole sentence
 * in its title), else what an older research says of it.
 */
function appendQueueNote(text: HTMLElement, q: LiveQueueItem, s: LiveSession, byHand: HTMLElement | null = null): void {
    // Who holds the task, or who uses its archive (spec 127): before anything else, whatever its place.
    const held = queueHoldNote(q, s, undefined, byHand);
    if (held) text.appendChild(held);
    // Come back unfinished (spec 201): whose result, and what is left in the other person's words.
    const back = handoverResultLine(s, q.id);
    if (back) text.appendChild(el('span', 'live-queue-note live-queue-result', back));
    // A task of somebody else's research (spec 201): from whom.
    const from = queueTaskFrom(s.handover, q.id, getCurrentLanguage());
    if (from) text.append(' ', el('small', 'live-queue-from', from));
    // `queue.next`: a task set to come next carries its tag instead of the sentence; an answered one its line (spec 185 §4).
    if (queueNextTagged(q, s) || q.answered) return;
    const why = queueWhyText(q, s);
    if (why) {
        const note = el('span', 'live-queue-note live-queue-why', why);
        note.title = why;
        text.appendChild(note);
        return;
    }
    const note = queueNoteText(q);
    if (note) text.appendChild(el('span', 'live-queue-note', note));
}

/** The changes of the research's commits (newest first), with the people of the followed tree when it is open. */
function logItems(s: LiveSession, entries: readonly LiveLogEntry[]): LiveChangeItem[] {
    const data = DataManager.getCurrentTreeId() === s.treeId ? DataManager.getData() : null;
    const nameOf = (ref: string): string | null => {
        const [id] = data ? personsByRefs(data, [ref]) : [];
        const p = id && data ? data.persons[id] : undefined;
        return p ? shownNameOrEmpty(p) || null : null;
    };
    return entries.flatMap(e => entryItems(e, data, nameOf));
}

/** The changes of a period read of the research (by its entries), once per list read. */
const periodItemLists = new WeakMap<readonly LiveLogEntry[], LiveChangeItem[]>();

/**
 * The research's changes of the days from–to when the session's own list does not reach them (spec 142 D4):
 * read of the period with `log.since` (/log?since=&until=, paged), null when the list holds them, the research
 * cannot say a period (an older one: the list as before), or the period is being read or failed (the list
 * meanwhile; the overview draws again when it comes). The caller takes the days' changes out of it.
 */
export function periodChangeItems(s: LiveSession, from: string, to: string): LiveChangeItem[] | null {
    if (!s.logged || !s.features?.includes(LOG_SINCE_FEATURE) || changesReach(s, from)) return null;
    const entries = logPeriod(s.bridge.log, from, to, s.headAt);
    if (!entries) return null;
    let items = periodItemLists.get(entries);
    if (!items) {
        items = logItems(s, entries).slice(0, MAX_CHANGES);
        periodItemLists.set(entries, items);
    }
    return items;
}

/** The session's changes hold every change of the day `from` and after (newest first: the oldest kept is older). */
/**
 * Where the changes held stop short of a period (spec 142 D4): the time of the oldest change held when the
 * list does not reach `from` and the research cannot be asked for that period (no `log.since`); else null.
 */
export function changesHeldSince(s: LiveSession, from: string): string | null {
    if (changesReach(s, from) || (s.logged && s.features?.includes(LOG_SINCE_FEATURE))) return null;
    return s.changes[s.changes.length - 1]?.at ?? null;
}

function changesReach(s: LiveSession, from: string): boolean {
    if (s.logWhole && s.changes.length < MAX_CHANGES) return true;
    const oldest = Date.parse(s.changes[s.changes.length - 1]?.at ?? '');
    const start = Date.parse(periodSpan(from, from)?.since ?? '');
    return Number.isFinite(oldest) && Number.isFinite(start) && oldest < start;
}

function entryItems(e: LiveLogEntry, data: StromData | null, nameOf: (ref: string) => string | null): LiveChangeItem[] {
    const base = { at: e.at, task: e.task, head: e.head, ...(e.research ? { research: e.research } : {}), ...(e.via ? { via: e.via } : {}) };
    const ids = (refs: string[]): PersonId[] => (data && refs.length > 0 ? personsByRefs(data, refs) : []);
    // Hypotheses decided in the Strom app: their lines tagged (the research's text, or the line in these words).
    const inApp = new Set(e.what.map(line => researchHypothesisLogLine(line)?.id).filter((id): id is string => !!id));
    if (e.text) {
        return e.text.map((line, i) => ({
            ...base, text: textWithoutRefs(line), personIds: ids(textPersonRefs(line)), kind: e.kinds?.[i] ?? textKind(line, e.what),
            ...(e.sources?.[i]?.length ? { sourceRefs: e.sources[i] } : {}),
            ...(inApp.has(/^(H\d+)\b/.exec(line.trim())?.[1] ?? '') ? { inApp: true } : {}),
            ...(i === 0 && e.accept ? { accept: e.accept } : {}),
        })).reverse();
    }
    return [...e.what].reverse().map((line, i, all) => {
        const hypo = researchHypothesisLogLine(line);
        return {
            ...base,
            text: hypo ? hypo.text : humanizeChange(line, nameOf, strings.research.changeWords),
            personIds: ids(extractChangedRefs([line])),
            kind: changeKind(line),
            ...(hypo ? { inApp: true } : {}),
            ...(i === all.length - 1 && e.accept ? { accept: e.accept } : {}),
        };
    });
}

/** What a commit added: its `+P…` and `+S…` lines (whatever the text says). */
function entryAdds(e: LiveLogEntry): LiveAdds {
    let persons = 0;
    let sources = 0;
    for (const line of e.what) {
        const a = changeAdds(line);
        if (a === 'person') persons++;
        else if (a === 'source') sources++;
    }
    return { head: e.head, at: e.at, persons, sources };
}

/** A history line's sources as links: the followed tree's data (null: another tree is open, no links). */
export interface ChangeSourceLinks {
    data: StromData | null;
    open: (sourceId: string, link: HTMLButtonElement) => void;
}

/**
 * A change's text with the people in it as links (a click shows them in the
 * tree) and, with `sources`, the sources it names (a click opens the source).
 * Returns whether the line names a source the app's version does not have.
 * With `gateway` (the research has the home network's devices, spec 094 §9)
 * every line says where it came from: a device, the computer, the agent.
 */
export function appendChangeText(host: HTMLElement, c: LiveChangeItem, show: (id: PersonId) => void, sources?: ChangeSourceLinks,
    gateway?: ChangeSourceGateway): boolean {
    type Mark = { person?: PersonId; source?: string; name: string; at: number; length: number };
    const marks: Mark[] = [];
    for (const id of c.personIds) {
        const p = DataManager.getPerson(id);
        const name = p ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() : '';
        const at = name ? c.text.indexOf(name) : -1;
        if (at >= 0) marks.push({ person: id, name, at, length: name.length });
    }
    let missing = false;
    if (sources?.data && c.sourceRefs?.length) {
        const byRef = sourceIdsByRef(sources.data);
        for (const ref of c.sourceRefs) {
            const id = byRef.get(ref);
            const src = id ? sources.data.sources?.[id] : undefined;
            if (!id || !src) {
                missing = true;
                continue;
            }
            const hit = findSourceTitle(c.text, src.title ?? '');
            if (hit) marks.push({ source: id, name: c.text.slice(hit.at, hit.at + hit.length), ...hit });
        }
    }
    // Left to right; one that overlaps an earlier mark stays text.
    marks.sort((a, b) => a.at - b.at || b.length - a.length);
    let pos = 0;
    for (const m of marks) {
        if (m.at < pos) continue;
        if (m.at > pos) host.appendChild(document.createTextNode(c.text.slice(pos, m.at)));
        const link = el('button', m.source ? 'live-person-link live-source-link' : 'live-person-link', m.name);
        link.type = 'button';
        if (m.source) {
            const id = m.source;
            link.dataset.source = id;
            link.title = strings.live.showSource;
            link.onclick = (e) => {
                e.stopPropagation();
                sources?.open(id, link);
            };
        } else {
            const id = m.person!;
            link.title = strings.research.showInTree;
            link.onclick = (e) => {
                e.stopPropagation();
                show(id);
            };
        }
        host.appendChild(link);
        pos = m.at + m.length;
    }
    if (pos < c.text.length) host.appendChild(document.createTextNode(c.text.slice(pos)));
    // A hypothesis decided in the app (spec 074 DEV §5): the same tag as in the Load dialog.
    if (c.inApp) host.append(' ', el('span', 'research-change-inapp', strings.research.hypoInApp));
    // Written by a send of another browser (spec 094 K2.4): which one, quietly after the line; with the
    // gateway of the devices (§9) every line's source: a device, the computer, the agent.
    const other = gateway ? '' : otherDeviceWords(c.via);
    const from = gateway ? sendSourceWords(c.via, !!c.task, gateway.pc) : other ? strings.research.fromDevice(other) : '';
    if (from) host.append(' ', el('span', 'research-change-via', from));
    return missing;
}

/**
 * The followed bridge, kept for a reload of this tab (sessionStorage: survives
 * F5 in the same window, never reaches another window or the next start of
 * the app — the bridge address carries a secret token).
 */
const LIVE_RESUME_KEY = 'strom.live';

export function rememberLiveBridge(base: string, treeId: string): void {
    try {
        sessionStorage.setItem(LIVE_RESUME_KEY, JSON.stringify({ bridge: base, treeId }));
    } catch { /* no storage: a reload just ends following */ }
}

function forgetLiveBridge(): void {
    try {
        sessionStorage.removeItem(LIVE_RESUME_KEY);
    } catch { /* nothing stored */ }
}

/** The bridge to follow again after a reload, or null. */
export function rememberedLiveBridge(): string | null {
    try {
        const raw = sessionStorage.getItem(LIVE_RESUME_KEY);
        if (!raw) return null;
        const bridge = (JSON.parse(raw) as { bridge?: unknown }).bridge;
        return typeof bridge === 'string' && parseLiveBridge(bridge) ? bridge : null;
    } catch {
        return null;
    }
}

let externalReady = false;
/** Removes the listeners of the open ⋯ task menu (null: none open). */
let liveTaskMenuCleanup: (() => void) | null = null;
/** "Task for the agent…" did not fit the Queue's heading at this language and width: it stays in ⋯ there. */
let queueHeadInMenu: string | null = null;
const queueHeadKey = (): string => `${getCurrentLanguage()}|${window.innerWidth}|${document.documentElement.classList.contains('window-overview') ? 'w' : 'm'}`;
let live: LiveSession | null = null;
/**
 * The followed research's changes held while a batch of this page is sent to it
 * (media.queued, batchHoldsLive): its tree is read once, after the batch's close.
 */
let heldLive: { session: LiveSession; changes: LiveChange[] } | null = null;

/**
 * What came for a phone of the home network while its person looked elsewhere in the app (spec 160 K6.5,
 * liveRests), or still waits to be read: the changes (oldest first), and whether the status or the history
 * was not asked for. Taken once the research is looked at (liveLookedAt), all the changes as one.
 */
let restedLive: { session: LiveSession; changes: LiveChange[]; status: boolean; log: boolean } | null = null;
/** The tree drawn under the overview or the Research screen of a phone, not drawn again since (holdTreeDraw). */
let heldDraw: { treeId: TreeId | null; previous: StromData | null } | null = null;
/** The following whose waiting changes are being read now (liveTakeRested). */
let takingRested: LiveSession | null = null;
/** A version read in parts on a phone: work at most this long, then the page is let go... */
const LIVE_SLICE_MS = 24;
/** From this many people the research's version is taken in parts on a computer too. */
const LOAD_IN_PARTS_FROM = 3000;
/** ...and the file of one is at least this long (characters), known before it is read. */
const READ_IN_PARTS_LENGTH = 1_000_000;
/** The text of a research's file on its way in: who reads it empties this, so nobody further out keeps it. */
interface HeldText { text: string }
/** How a version of a research is loaded (applyResearch). */
interface ApplyResearchOpts {
    head?: string; quiet?: boolean; afterSend?: TreeId; plainAsk?: boolean; noAsk?: boolean; live?: string; force?: boolean; noDialog?: boolean;
    /** "Load the new version" from the running research: the very same tree under a new head is only taken (no question). */
    takeSame?: boolean;
    /** Only in place of a tree whose first load was cut (TreeManager.firstLoadBroken); stored meanwhile, nothing is done. */
    onlyCut?: boolean;
    /** Told back: whether the file's images were taken (the setting, or the choice in a question). */
    taken?: { images: boolean };
    /**
     * Images of the file still on their way (stand-ins in `data`, spec 116): they come after
     * the tree from `url`; `onDone` once all came or failed (`failed` of them did not come).
     */
    pendingImages?: { refs: ReadonlyMap<string, ImageRef>; url: string; onDone?(o: { treeId: TreeId; failed: number }): void };
}
/** A load that finds the tree edited since it began starts anew at most this many times, the last time with the edits waiting. */
const LOAD_TRIES = 3;

/** What was answered to the question of a load, for the same load begun anew: valid while no person changed the tree since. */
interface LoadAnswer {
    /** The tree the question was about (DataManager.getHandRevision). */
    hand: number;
    images: boolean;
    /** Loaded without the notes of sources edited here. */
    plain: boolean;
}
/** ...and a moving finger waited for at most this long at each pause. */
const LIVE_INPUT_WAIT_MS = 2000;
/** The research left while its version was read in parts: nothing of it is put in place. */
class LiveLeft extends Error {}
/** Changes coming one after another are waited for this long before the tree is read (a phone). */
const REST_GATHER_MS = 500;

function restedOf(s: LiveSession): NonNullable<typeof restedLive> {
    if (restedLive?.session !== s) restedLive = { session: s, changes: [], status: false, log: false };
    return restedLive;
}

/** How many change lines wait for the research to be looked at (a phone; else 0). */
function restedLines(s: LiveSession): number {
    const change = restedLive?.session === s ? batchHeldChange(restedLive.changes) : null;
    return (change?.entries ?? []).reduce((n, e) => n + Math.max(1, e.what.length), 0);
}
/** The "Waiting for you" panel while no research is followed (the research's id). */
let idlePanel: string | null = null;
/**
 * One person's waiting items the card's ! (or the person menu) led to: shown
 * first in the panel and the overview and lit, until the panel closes or
 * "Waiting for you" opens for everyone. `why`: none of them can be answered
 * here — their row says why.
 */
let waitingFocus: { treeId: TreeId; ids: ReadonlySet<string>; why: boolean } | null = null;

/**
 * The overview's own window: the items the main window lit for one person (its snapshot's `waitingFocus`,
 * 1209 N1); null there while none is lit, and always in the main window.
 */
let windowWaitingFocus: { ids: ReadonlySet<string>; why: boolean } | null = null;

/** The ids of the waiting items lit for one person (empty: none, or another tree's). */
function waitingFocusIds(): ReadonlySet<string> {
    if (windowWaitingFocus) return windowWaitingFocus.ids;
    return waitingFocus && waitingFocus.treeId === DataManager.getCurrentTreeId() ? waitingFocus.ids : new Set();
}

/** The items lit for one person, for the overview's own window (null: none lit). */
export function waitingFocusForWindows(): { ids: string[]; why: boolean } | null {
    const ids = waitingFocusIds();
    return ids.size > 0 ? { ids: [...ids], why: !!waitingFocus?.why } : null;
}

/** The overview's own window: the items the main window lit, as its snapshot says (null: none). */
export function setWindowWaitingFocus(focus: { ids: readonly string[]; why: boolean } | null | undefined): void {
    windowWaitingFocus = focus && focus.ids.length > 0 ? { ids: new Set(focus.ids), why: focus.why } : null;
}

/** Light a waiting item's row when it is one of the person's the card led to. */
export function markWaitingFocus(li: HTMLElement, w: LiveWaiting): void {
    li.dataset.waitingId = w.id;
    if (!waitingFocusIds().has(w.id)) return;
    // Lit: a row of the one selection indicator, always in its chosen state.
    li.classList.add('is-person-focus', 'sel-opt', 'is-selected');
    li.dataset.selForm = 'row';
}

/** The line under a lit row that cannot be answered here (null: none). */
export function waitingWhyEl(w: LiveWaiting): HTMLElement | null {
    // A device of the home network answers through the bridge: no "not answerable here" (spec 094 §4).
    if (!(windowWaitingFocus ?? waitingFocus)?.why || !waitingFocusIds().has(w.id) || inDeviceMode()) return null;
    const p = el('p', 'live-waiting-why', strings.live.waitingNoAnswerHere);
    p.setAttribute('role', 'note');
    return p;
}

/**
 * The panel's line once following began (spec 011): which tree is followed
 * now. Its countdown waits while the pointer or the keyboard's focus is in the
 * panel (or the overview); one node, so a polite live region announces it once.
 */
interface FollowNote {
    treeId: TreeId;
    text: string;
    /** Time left (ms) and since when it counts (null: held). */
    remaining: number;
    since: number | null;
    timer: ReturnType<typeof setTimeout> | null;
    /** Its text was put into the live region already (a redraw only moves it). */
    said: boolean;
}
let followNote: FollowNote | null = null;
let followNoteNode: HTMLElement | null = null;
/** What holds the line's countdown: hover / focus in the panel or the overview. */
const followNoteHolds = new Map<string, HTMLElement>();
/** The followed tree's name is lit in the head for a while after a switch. */
let litTree: TreeId | null = null;
let litTimer: ReturnType<typeof setTimeout> | null = null;
/** Researches whose open tree's idle panel saw nobody at work: an agent there later "has started work". */
const idleSeen = new Set<string>();

function followNoteHeld(): boolean {
    // The small panel hides under the pointer as the overview opens: no mouseleave comes from it.
    for (const [key, host] of followNoteHolds) if (!host.isConnected || !host.getClientRects().length) followNoteHolds.delete(key);
    return followNoteHolds.size > 0;
}

function runFollowNote(): void {
    const n = followNote;
    if (!n || n.timer || followNoteHeld()) return;
    n.since = Date.now();
    n.timer = setTimeout(() => {
        if (followNote !== n) return;
        followNote = null;
        followNoteNode?.remove();
    }, n.remaining);
}

function holdFollowNote(key: string, host: HTMLElement, on: boolean): void {
    if (on) followNoteHolds.set(key, host);
    else followNoteHolds.delete(key);
    const n = followNote;
    if (!n) return;
    if (followNoteHeld()) {
        if (n.timer) {
            clearTimeout(n.timer);
            n.timer = null;
            n.remaining = Math.max(0, n.remaining - (Date.now() - (n.since ?? Date.now())));
            n.since = null;
        }
    } else runFollowNote();
}

/** The line about the switch waits while the pointer or the keyboard's focus is in `host` (the panel or the overview). */
export function holdFollowNoteIn(host: HTMLElement, key: string): void {
    host.addEventListener('mouseenter', () => holdFollowNote(`${key}:hover`, host, true));
    host.addEventListener('mouseleave', () => holdFollowNote(`${key}:hover`, host, false));
    // Only a focus the keyboard sees: a click, or the overview opened by one, leaves the focus on a button, and a redraw keeps it there.
    host.addEventListener('focusin', (e) => holdFollowNote(`${key}:focus`, host, (e.target as Element).matches(':focus-visible')));
    host.addEventListener('focusout', (e) => {
        if (!host.contains(e.relatedTarget as Node | null)) holdFollowNote(`${key}:focus`, host, false);
    });
}

function clearFollowNote(): void {
    if (followNote?.timer) clearTimeout(followNote.timer);
    followNote = null;
    followNoteNode?.remove();
    if (litTimer) clearTimeout(litTimer);
    litTimer = null;
    litTree = null;
    document.querySelectorAll('.live-panel-title.is-fresh').forEach(t => t.classList.remove('is-fresh'));
}

/** The line about the switch, under the head of the followed tree's panel or overview (nothing when there is none). */
export function appendFollowNote(host: HTMLElement, s: LiveSession): void {
    const n = followNote;
    if (!n || s.ended || n.treeId !== s.treeId) return;
    if (!followNoteNode) {
        followNoteNode = el('p', 'live-follow-note');
        followNoteNode.setAttribute('aria-live', 'polite');
    }
    const node = followNoteNode;
    host.appendChild(node);
    if (n.said) {
        node.textContent = n.text;
        return;
    }
    // The region first, then its text: read out once.
    n.said = true;
    node.textContent = '';
    setTimeout(() => {
        if (followNote === n) node.textContent = n.text;
    }, 50);
}

/**
 * The research's word per person REFN for the cards: what waits for the user
 * (live, or as last heard within a week) and, while following, whom the agent
 * works on right now (its arc), who is in its queue (tooltip only: a dozen
 * queued people would all look worked on) and whom it was just done with (a
 * short check). Only for the active research tree.
 */
function researchCardInfo(): Map<string, ResearchCardInfo> {
    const out = new Map<string, ResearchCardInfo>();
    if (DataManager.isViewMode()) return out;
    const treeId = DataManager.getCurrentTreeId();
    if (!treeId) return out;
    // Another window of the app (spec 097 K1.3): the main window's word, for the tree it has open.
    const mirror = agentMirror();
    if (mirror) return mirror.treeId() === treeId ? new Map(mirror.cards() as Map<string, ResearchCardInfo>) : out;
    const following = followedHere();
    const researchId = TreeManager.getTreeMetadata(treeId)?.research?.id;
    const waiting = following?.waiting ?? (researchId ? storedResearchWaiting(researchId)?.items : undefined) ?? [];
    const note = (ref: string | undefined, what: 'waiting' | 'agent' | 'queued', text: string): void => {
        if (!ref || !text) return;
        const info = out.get(ref) ?? {};
        info[what] ??= text;
        out.set(ref, info);
    };
    // What was sent and waits for a reply asks nothing of the user now.
    for (const w of todoWaiting(waiting)) {
        if (w.kind !== 'story') {
            // Everyone the task is about (spec 150 K2.2: `persons`), its `person` with an older research.
            for (const ref of new Set([w.person, ...(w.personIds ?? [])])) note(ref, 'waiting', w.what);
            continue;
        }
        // A story's new version: the app's own words, on both partners of a couple.
        for (const ref of [w.person, w.partner]) {
            if (!ref || out.get(ref)?.waiting) continue;
            note(ref, 'waiting', strings.story.nvWaitingItem);
            out.get(ref)!.waitingStory = true;
        }
    }
    if (following) {
        for (const w of following.working) if (!w.paused) note(w.person, 'agent', w.task || w.who);
        for (const q of following.queue) if (q.state === 'next') note(q.person, 'queued', q.text);
        const now = Date.now();
        for (const [ref, at] of agentDone) {
            if (now - at < AGENT_DONE_MS + AGENT_DONE_FADE_MS) out.set(ref, { ...out.get(ref), done: at });
        }
    }
    return out;
}
setResearchCardInfoProvider(researchCardInfo);

/** The research's word per person REFN for the cards, as this window has it (the agent's mirror sends it, spec 097). */
export function researchCardInfoNow(): Map<string, ResearchCardInfo> {
    return researchCardInfo();
}

/** The live session of the tree on screen (null: not following it); in another window, the main window's (spec 097 K1.3). */
function followedHere(): LiveSession | null {
    const treeId = DataManager.getCurrentTreeId();
    const mirror = agentMirror();
    const s = mirror ? mirror.session() : live;
    return s && !s.ended && s.treeId === treeId ? s : null;
}

/** What the Table view's research cells read beyond the tree (spec 073 §16). */
export interface ResearchTableLive {
    /**
     * The agent's work and queue are known now: the tree on screen is followed
     * live, or (on a computer) its research's bridge answers the regular ask
     * (spec 057 §7.4: the cells look as while following).
     */
    live: boolean;
    /** What waits: live, else as last heard (≤ 7 days). */
    waiting: LiveSession['waiting'];
    working: LiveSession['working'];
    queue: LiveSession['queue'];
    /** People (REFN) the agent was just done with, since when. */
    done: ReadonlyMap<string, number>;
    /** The followed bridge (its lines' places); null when not followed. */
    base: string | null;
    /** Followed here (else, when live, the bridge answers without following). */
    followed: boolean;
    /** The followed research's lines' places, as read (null: none). */
    places: DirectionPlaces | null;
    /** The tasks to reconsider of the followed research (`task.review`, spec 194 U4 §4); absent: none read. */
    review?: readonly ReviewItem[];
}

const NO_DONE: ReadonlyMap<string, number> = new Map();
const NO_WAITING: LiveSession['waiting'] = [];
const NO_WORKING: LiveSession['working'] = [];
const NO_QUEUE: LiveSession['queue'] = [];
/** The kept waiting list last given out: the same list again while it does not change (the table builds its research anew only on a change). */
let storedWaiting: { key: string; items: LiveSession['waiting'] } | null = null;

/** The agent's work as the last status of an unfollowed research said it (the same list again for the same status). */
let unfollowedAgent: { status: LiveStatus; working: LiveSession['working'] } | null = null;

/**
 * The agent's work and queue of the open tree's research without following
 * (spec 057 §7.4): what its bridge said at the regular ask (its status, whose
 * `queue[]` is the queue's window), while it answers; null otherwise (a phone
 * never asks, a bridge down said nothing).
 */
function unfollowedAgentNow(researchId: string): Pick<LiveSession, 'working' | 'queue'> | null {
    if (!researchReachable()) return null;
    const status = researchStatusNow(researchId);
    if (!status || status.treeId !== researchId) return null;
    if (unfollowedAgent?.status !== status) {
        const bridge = parseLiveBridge(storedResearchBridge(researchId)?.base);
        unfollowedAgent = { status, working: bridge ? withFamilyPersons(status.working, bridge) : status.working };
    }
    return { working: unfollowedAgent.working, queue: status.queue };
}

/**
 * The research's live state for the Table view: the followed session, else
 * what its bridge says without following (the agent's work and queue) beside
 * the waiting list kept from the last time.
 */
export function researchTableLive(): ResearchTableLive {
    const mirror = agentMirror();
    if (mirror) return mirroredTableLive(mirror);
    const s = followedHere();
    if (s) {
        const base = s.bridge.base || null;
        return { live: true, waiting: s.waiting, working: s.working, queue: s.queue, done: agentDone, base, followed: true, places: base ? directionPlacesKept(base) : null,
            ...(s.features?.includes(TASK_REVIEW_FEATURE) && s.reviewItems?.length ? { review: s.reviewItems } : {}) };
    }
    const treeId = DataManager.getCurrentTreeId();
    const researchId = treeId && !DataManager.isViewMode() ? TreeManager.getTreeMetadata(treeId)?.research?.id : undefined;
    const items = (researchId ? storedResearchWaiting(researchId)?.items : undefined) ?? NO_WAITING;
    let waiting = NO_WAITING;
    if (items.length > 0) {
        const key = `${researchId}|${JSON.stringify(items)}`;
        if (storedWaiting?.key !== key) storedWaiting = { key, items };
        waiting = storedWaiting.items;
    }
    const agent = researchId ? unfollowedAgentNow(researchId) : null;
    if (agent) return { live: true, waiting, working: agent.working, queue: agent.queue, done: NO_DONE, base: null, followed: false, places: null };
    return { live: false, waiting, working: NO_WORKING, queue: NO_QUEUE, done: NO_DONE, base: null, followed: false, places: null };
}

/** The Table's research input of another window (spec 097 K1.3): the main window's, the same object until it changes. */
let mirroredLive: { work: unknown; places: unknown; value: ResearchTableLive } | null = null;
const NOT_LIVE: ResearchTableLive = { live: false, waiting: NO_WAITING, working: NO_WORKING, queue: NO_QUEUE, done: NO_DONE, base: null, followed: false, places: null };

function mirroredTableLive(mirror: NonNullable<ReturnType<typeof agentMirror>>): ResearchTableLive {
    const work = mirror.work();
    if (!work || DataManager.isViewMode() || mirror.treeId() !== DataManager.getCurrentTreeId()) return NOT_LIVE;
    const places = mirror.places();
    if (mirroredLive?.work !== work || mirroredLive.places !== places) {
        mirroredLive = {
            work, places,
            value: {
                live: work.live, followed: work.followed,
                waiting: work.waiting as LiveSession['waiting'], working: work.working as LiveSession['working'], queue: work.queue as LiveSession['queue'],
                done: new Map(work.done), base: null, places: work.followed ? places : null,
            },
        };
    }
    return mirroredLive.value;
}

/**
 * Whom the agent was just done with: REFN → when it left `working[]`.
 * Only a live change counts (never what a page load finds), so the session
 * whose `working[]` was last seen is kept alongside.
 */
const agentDone = new Map<string, number>();
let lastWorked: { session: LiveSession; refs: Set<string> } | null = null;
let agentDoneTimer: ReturnType<typeof setTimeout> | null = null;

function trackAgentDone(): void {
    // Another window: the main window tracks it (its cards' word and its Table's input carry it).
    if (agentMirror()) return;
    const s = followedHere();
    if (!s) {
        lastWorked = null;
        agentDone.clear();
        return;
    }
    // A paused run is still at work on its person.
    const refs = new Set(s.working.map(w => w.person).filter((r): r is string => !!r));
    if (lastWorked?.session === s) {
        const now = Date.now();
        for (const ref of lastWorked.refs) if (!refs.has(ref)) agentDone.set(ref, now);
    }
    for (const ref of refs) agentDone.delete(ref);
    lastWorked = { session: s, refs };
    // Redraw once the oldest check has faded, dropping it.
    const now = Date.now();
    for (const [ref, at] of agentDone) if (now - at >= AGENT_DONE_MS + AGENT_DONE_FADE_MS) agentDone.delete(ref);
    if (agentDoneTimer) clearTimeout(agentDoneTimer);
    agentDoneTimer = null;
    if (agentDone.size > 0) {
        const next = Math.min(...agentDone.values()) + AGENT_DONE_MS + AGENT_DONE_FADE_MS - now;
        agentDoneTimer = setTimeout(() => { agentDoneTimer = null; syncResearchCardInfo(); }, Math.max(0, next) + 20);
    }
}

/** The badges last drawn from the research (a change redraws the cards). */
let cardInfoKey = '[]';
let cardInfoPending = false;

/** Told when the research's word about people may have changed (the agent's state for other windows, spec 097). */
let agentStateHint: (() => void) | null = null;

export function setAgentStateHint(fn: (() => void) | null): void {
    agentStateHint = fn;
}

/** Another window's mirror of the agent's state changed: the cards follow (spec 097 K1.3). */
export function researchMirrorChanged(): void {
    syncResearchCardInfo();
}

/** Redraw the cards once the research's word about people changed. */
function syncResearchCardInfo(): void {
    agentStateHint?.();
    if (cardInfoPending) return;
    cardInfoPending = true;
    queueMicrotask(() => {
        cardInfoPending = false;
        trackAgentDone();
        const key = JSON.stringify([...researchCardInfo()].sort(([a], [b]) => a.localeCompare(b)));
        if (key === cardInfoKey) return;
        cardInfoKey = key;
        TreeRenderer.render();
    });
}

/** How long "Load new version" waits for the research to send it. */
const VERSION_WAIT_MS = 20_000;
let versionWait: ReturnType<typeof setTimeout> | null = null;
/** The progress toast of that wait (waiting buttons §2.3). */
let versionWaitToast: ProgressToastHandle | null = null;
/**
 * A new version the research sent to another tab (the app open in a browser,
 * not installed: the address opens a new tab) also ends this tab's wait.
 */
const VERSION_CHANNEL = 'strom-research-version';
let versionChannel: BroadcastChannel | null = null;

/** What the page says after handing a link over: it cannot tell whether anything opened. */
export type ResearchLinkKind = 'terminal' | 'agent' | 'version';

/** What waits for the user in the active tree's research: live, or as last heard. */
export interface ResearchWaitingState {
    items: LiveWaiting[];
    at: number;
    live: boolean;
    /** A newer Strom Research is out, as its bridge says now (a live session, or an answer within the last half minute). */
    update: { version: string } | null;
    /** Sessions and runs working in it now, as its bridge says with the update (absent: not said). */
    busy?: LiveBusy;
    /** The last send the research took in. */
    lastIntake: LiveIntake | null;
}
/** One open at a time: a second file waits for the first dialog. */
let openChain: Promise<unknown> = Promise.resolve();

/** Where "Follow live" through a bridge stands: connecting (its status), then the tree loading. */
export type FollowStartStep = 'connect' | 'tree';
/** How a "Follow live" ended: following, not (a dialog said why, or nothing to follow), already starting, a link handed over, nothing to do. */
export type FollowLiveOutcome = 'on' | 'off' | 'busy' | 'link' | 'none';
/**
 * "Follow live" starting through a bridge (by its address): its research and step. A second ask meanwhile (a
 * second click, another place, the overview's own window) does nothing — nothing is queued after the first.
 */
const followStarts = new Map<string, { researchId: string; step: FollowStartStep }>();

/** The step of "Follow live" starting for `researchId` now (null: none) — the overview's own window shows it. */
export function followStartOf(researchId: string | null | undefined): FollowStartStep | null {
    if (!researchId) return null;
    for (const f of followStarts.values()) if (f.researchId === researchId) return f.step;
    return null;
}

/**
 * How following starts (startLiveFollow). `progress`: "Follow live" asked by a person — its step said
 * (connecting, then the tree), and `settle` right before a dialog says why it cannot (the state ends there).
 * `hint`: the words about the browser's question on the local network, said in that same state (no toast of
 * their own over it); without it they come in a toast of their own. `building`: the research says it still puts the
 * tree together (K071; the step 'tree' again once its file comes); without it a toast of its own says so.
 */
export interface LiveFollowOpts {
    resume?: boolean;
    follow?: boolean;
    auto?: { researchId: string; treeId: TreeId };
    from?: { followed: TreeId | null; open: TreeId | null };
    progress?: FollowStartUi;
}

/** What a start of following says while it runs (LiveFollowOpts.progress). */
interface FollowStartUi { step(step: FollowStartStep): void; settle(): void; hint?(text: string): void; building?(): void }

/** The toast "Connected to the research again" (its "Follow live" says its work in it). */
const RECONNECTED_TOAST = 'research-reconnected';
/** The toast of following started by a link (?live=, nothing else says its state): the research still puts the tree together. */
const FOLLOW_BUILDING_TOAST = 'research-follow-building';
/** The toast of following whose tree never came (no word from the research, K071), with Try again. */
const FOLLOW_SILENT_TOAST = 'research-follow-silent';

/** The key of a bridge's address (null: not a bridge here). */
function followKey(raw: string): string | null {
    return parseLiveBridge(raw)?.base ?? null;
}

function enqueueOpen<T>(job: () => Promise<T>): Promise<T | undefined> {
    const next = openChain.then(job, job).catch((err) => {
        console.error('Opening a research failed', err);
        return undefined;
    });
    openChain = next;
    return next;
}

/** A connection refused this soon was refused by the computer (Windows tries for 2 s), not by an answer to the browser's question. */
const REFUSED_WITHIN_MS = 2500;
/** The failures of connections refused so. */
const refusedAtOnce = new WeakSet<TypeError>();

/**
 * fetch with a timeout where AbortController exists; never sends cookies.
 * The timeout covers reading the body too (`res.json()` / `res.text()`):
 * a bridge that sends its headers and then nothing more must not leave the
 * caller waiting for ever (a stuck read stopped all asking in that page).
 */
export async function fetchWithTimeout(url: string, ms: number, headers?: Record<string, string>, signal?: AbortSignal): Promise<Response> {
    const askedAt = Date.now();
    if (typeof fetch !== 'function') throw new Error('fetch unavailable');
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), ms) : null;
    // Cancelled by the person (a load's Cancel, §2.4): the same as the limit for the request.
    if (ctl && signal) {
        if (signal.aborted) ctl.abort();
        else signal.addEventListener('abort', () => ctl.abort(), { once: true });
    }
    try {
        return await fetch(withAppVersion(url), {
            method: 'GET',
            mode: 'cors',
            credentials: 'omit',
            cache: 'no-store',
            // Only when asked for (a header outside the simple ones makes the browser ask the bridge first).
            ...(headers ? { headers } : {}),
            signal: ctl?.signal,
        });
    } catch (err) {
        if (timer) clearTimeout(timer);
        if (err instanceof TypeError && Date.now() - askedAt < REFUSED_WITHIN_MS) refusedAtOnce.add(err);
        throw err;
    }
}

/** One heavy part of a light status (`GET <token>/status/<part>`, research 1.26.0). */
export async function readStatusPart(url: string): Promise<unknown> {
    const res = await fetchWithTimeout(url, BRIDGE_ANSWER_MS);
    if (!res.ok) throw await statusBusyOf(res) ?? new Error(`HTTP ${res.status}`);
    return res.json();
}

/** A tree this browser holds that is exactly a file of its research's bridge (its ETag kept). */
interface HeldResearchFile {
    treeId: TreeId;
    /** The tag to ask with (`If-None-Match`). */
    etag: string;
    /** The tree as stored. */
    data: StromData;
    /** The head that file was written from ('' when not known). */
    head: string;
    mode: 'archive' | null;
}

/** The research's tree as fetched, with what the answer's headers say of it. */
export interface FetchedTree extends TreeReplyHeads {
    text: string;
    /** The file's `ETag` (a bridge with `ged.etag`; null without one, or when not readable here). */
    etag: string | null;
    /** 304: the bridge would send the very file `etag` asked with (`text` is then empty). */
    notModified?: true;
    /** Which file came: its images by their hash (`ref`) or in it (`data`); its tag is of that variant. */
    variant: TreeImagesVariant;
    /** The images the file names by their hash, resolved: the parser takes them (convertToStrom `images`). */
    images?: ReadonlyMap<string, string>;
    /** It came with the tree's own files (`media=app`, spec 108 §5): its portraits, couples' photos and attachments are the archive's. */
    media?: true;
    /**
     * The images the file names that are neither held nor in the stored tree
     * (a load with `defer`, spec 116): the parser puts a stand-in for each
     * (convertToStrom `pendingImages`), they come after the tree from `imagesUrl`.
     */
    pendingImages?: ReadonlyMap<string, ImageRef>;
    imagesUrl?: string;
}

/**
 * The images and files of the tree stored for a research (the open one as it
 * is in memory): its excerpts, and its portraits, couples' photos and
 * attachments — what a file with the tree's own files (spec 108) names again.
 */
async function researchTreeImages(researchId: string): Promise<string[]> {
    const meta = TreeManager.findTreeByResearchId(researchId);
    if (!meta || TreeManager.isTreeUnreadable(meta.id)) return [];
    const read = await readTree(meta.id);
    // Hashed are the images themselves: a pooled one whole (image-expand.ts), unless the image catalog knows
    // its hash (pooledImagesBySha gave it already).
    const data = read ? await expandedData(withoutHashedImages(read)) : null;
    const out: string[] = [];
    for (const src of Object.values(data?.sources ?? {})) {
        for (const exc of src.excerpts ?? []) if (exc.dataUrl) out.push(exc.dataUrl);
    }
    for (const p of Object.values(data?.persons ?? {})) {
        if (p?.photo) out.push(p.photo);
    }
    for (const a of data ? allMedia(data) : []) if (!a.originalOnly && a.dataUrl) out.push(a.dataUrl);
    for (const u of Object.values(data?.partnerships ?? {})) if (u?.photo) out.push(u.photo);
    return out;
}

/** A copy of tree data (strings shared) without the pooled images whose hash the image catalog has. */
function withoutHashedImages(data: StromData): StromData {
    const copy = cloneTreeDataAsJson(data);
    const known = (v: string | undefined): boolean => !!v && !!poolIdOf(v) && !!imageMetaOf(v)?.sha;
    for (const p of Object.values(copy.persons ?? {})) if (p && known(p.photo)) delete p.photo;
    for (const u of Object.values(copy.partnerships ?? {})) if (u && known(u.photo)) delete u.photo;
    for (const a of allMedia(copy)) if (known(a.dataUrl)) a.dataUrl = '';
    for (const src of Object.values(copy.sources ?? {})) {
        for (const exc of src.excerpts ?? []) if (exc && known(exc.dataUrl)) exc.dataUrl = '';
    }
    return copy;
}

/** This browser's pooled images by the hash of their bytes (the image catalog): sha → reference. */
async function pooledImagesBySha(shas: readonly string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const bySha = imageIdsBySha(shas);
    if (bySha.size === 0) return out;
    const kind = SettingsManager.isEncryptionEnabled() ? 'e:' : 'p:';
    const held = await pooledIds([...bySha.values()].flat());
    for (const [sha, ids] of bySha) {
        // One of the current kind first: a save need not store it again.
        const id = ids.filter(i => held.has(i)).sort((a, b) => Number(b.startsWith(kind)) - Number(a.startsWith(kind)))[0];
        if (id) out.set(sha, POOL_REF + id);
    }
    return out;
}

// The images held for a research take their references once stored (spec 135, D6), and so do those the
// load of the tree's images kept of what came: none of them stays a whole image in memory.
onImagesInterned((treeId, map) => {
    internHeldImages(map);
    const load = imageLoads.current();
    if (load && load.treeId === treeId) load.internArrived(map);
});
registerMemoryImages(heldImageIds);
registerMemoryImages(arrivedPoolIds);

/** The images coming after a tree stop when another tree opens (wired once). */
let imageLoadsWired = false;

/** What resolving the images by hash takes from the app: the network, hashing, the stored tree. */
const imageDeps: ImageResolveDeps = {
    fetch: (url, init) => fetch(url, init),
    sha256Hex,
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    address: url => withAppVersion(url),
    // A device's images come through the gateway's sealed tunnel: taken under the hash the research named.
    sealed: isDeviceTunnelled,
    treeImages: researchTreeImages,
    pooledBySha: pooledImagesBySha,
};

/**
 * The research's file (`tree.ged`, any variant) asked and read whole, waited for while its bridge says it still
 * makes it (K071, research-tree-wait.ts): the time limit counts only silence, and when it runs out the file is
 * asked once more by itself. `body`: null for an answer that is no file (304, a refusal). Never sends cookies.
 */
async function askTreeFile(url: string, headers: Record<string, string> | undefined, watch: TreeDownloadWatch | undefined): Promise<{ res: Response; body: ArrayBuffer | null }> {
    if (typeof fetch !== 'function') throw new Error('fetch unavailable');
    const stateUrl = researchDevice() ? null : gedStateUrlOf(url);
    const readState = stateUrl ? async (signal: AbortSignal): Promise<GedStateRead> => {
        const res = await fetchWithTimeout(stateUrl, BRIDGE_ANSWER_MS, undefined, signal);
        if (res.status === 404) return 'unsupported';
        return res.ok ? readGedState(await res.json()) : null;
    } : null;
    return waitForTree(async (signal, alive) => {
        const res = await fetch(withAppVersion(url), {
            method: 'GET',
            mode: 'cors',
            credentials: 'omit',
            cache: 'no-store',
            // Only when asked for (a header outside the simple ones makes the browser ask the bridge first).
            ...(headers ? { headers } : {}),
            signal,
        });
        if (!res.ok) return { res, body: null };
        // Each part of the file that comes is a word from the bridge (the limit starts again).
        const body = await readBodyWithProgress(res, {
            signal,
            progress(loaded, total) {
                alive();
                watch?.progress?.(loaded, total);
            },
        });
        return { res, body };
    }, {
        readState,
        ...(watch?.signal ? { signal: watch.signal } : {}),
        onState: state => watch?.building?.(state),
        onAgain: () => console.warn('The research gave no word on its tree, asking it once more', url),
    });
}

/**
 * The research's tree from `url` (its bridge's `tree.ged`). `stale`: the last
 * tree the bridge built, at once (a bridge with `ged.stale`); without it the
 * bridge answers once the tree of its head now is built. `etag`: the tag of
 * the file the tree holds (a bridge with `ged.etag`), sent as `If-None-Match`;
 * a 304 then comes back as `notModified` with no text. `byHash`: the bridge
 * has `ged.imagesByHash` — the file comes with its images by their hash and
 * only the images not held here are downloaded (`etag` must then be a tag of
 * that variant); `images: false` leaves them out (not resolved). Anything
 * that keeps an image from being had loads the file with its images in it.
 * `media` (with `byHash`, treeAsksAppMedia): the file with the tree's own
 * files (`media=app`, spec 108 §5) — the answer says so (`media`); the file
 * with the images in it it falls back to never has them. `defer`: only the
 * images held here come with the file, the others are named (`pendingImages`).
 * `partial`: those the bridge gives come too, and only what it does not have
 * is named so — never the whole file for them.
 */
export async function fetchResearchTree(url: string, opts: { stale?: boolean; etag?: string | null; byHash?: boolean; images?: boolean; media?: boolean; defer?: boolean; partial?: boolean; watch?: TreeDownloadWatch } = {}): Promise<FetchedTree> {
    if (opts.byHash) {
        const got = await fetchRefTree(url, opts);
        if (got) return got;
        // The images could not all be had: this load takes the file with them in it.
        return fetchResearchTree(url, { stale: opts.stale, ...(opts.watch ? { watch: opts.watch } : {}) });
    }
    const { res, body } = await askTreeFile(opts.stale ? staleTreeUrl(url) : url,
        opts.etag ? { 'If-None-Match': opts.etag } : undefined, opts.watch);
    const get = (name: string): string | null => res.headers?.get(name) ?? null;
    if (opts.etag && res.status === 304) return { text: '', notModified: true, variant: 'data', etag: treeReplyEtag(get) ?? opts.etag, ...treeReplyHeads(get) };
    if (!res.ok || !body) throw new Error(`HTTP ${res.status}`);
    const text = decodeGedcomFile(body);
    noteFamilyPartners(url, researchFamilyPartners(text));
    // Its images are in it: those held for the last file would only be a second copy.
    forgetHeldImages();
    return { text, variant: 'data', etag: treeReplyEtag(get), ...treeReplyHeads(get) };
}

/**
 * The tree's file with its images by their hash asked anew, so that the
 * bridge makes it and knows its images again (ImageLoadDeps.renew); the file
 * itself is not used. Throws ImageBatchFailed when it could not be had.
 */
async function renewTreeImages(ged: string, media: boolean, signal: AbortSignal | undefined): Promise<void> {
    try {
        const { res, body } = await askTreeFile(refTreeUrl(ged, media), undefined, signal ? { signal } : undefined);
        if (!res.ok || !body) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
        throw new ImageBatchFailed(err instanceof TreeSilentError ? 'timeout' : 'offline', err);
    }
}

/** Where the images of research `researchId` are asked for, as far as it is known here; '' else. */
function storedImagesUrl(researchId: string): string {
    const bridge = parseLiveBridge(storedResearchBridge(researchId)?.base);
    return bridge ? imagesUrlOf(bridge.ged) : '';
}

// The photos of a tree that is not open, for an output, a copy or a merge of it (spec 160 K5.5).
setStoredImagesBridge(treeId => {
    const researchId = TreeManager.getTreeMetadata(treeId)?.research?.id;
    const url = researchId ? storedImagesUrl(researchId) : '';
    if (!url) return null;
    return { url, deps: {
        fetch: imageDeps,
        renew: signal => renewTreeImages(treeUrlOfImages(url), SettingsManager.isImportImages(), signal),
        pool: images => poolArrivedImages(images, SettingsManager.isEncryptionEnabled()),
    } };
});

/** The research's overview or the Research screen is over the whole phone: the tree is not seen. */
function treeCovered(): boolean {
    return !!document.querySelector('#research-overview.research-overview--sheet') || phoneResearchShown();
}

/** A tree file from this many characters on is walked with pauses (fetchRefTree). */
const LARGE_TREE_FILE = 2_000_000;

/**
 * The file with its images by their hash (`images=ref`) and those images;
 * null when they could not all be had (the caller then takes the file with
 * them in it). A bridge that cannot be reached throws, as for the whole file.
 */
async function fetchRefTree(url: string, opts: { stale?: boolean; etag?: string | null; images?: boolean; media?: boolean; defer?: boolean; partial?: boolean; watch?: TreeDownloadWatch }): Promise<FetchedTree | null> {
    const { res, body } = await askTreeFile(refTreeUrl(opts.stale ? staleTreeUrl(url) : url, !!opts.media),
        opts.etag ? { 'If-None-Match': opts.etag } : undefined, opts.watch);
    const get = (name: string): string | null => res.headers?.get(name) ?? null;
    const media = opts.media ? { media: true as const } : {};
    if (opts.etag && res.status === 304) return { text: '', notModified: true, variant: 'ref', etag: treeReplyEtag(get) ?? opts.etag, ...treeReplyHeads(get), ...media };
    if (!res.ok || !body) {
        console.warn('The tree with its images by hash was refused, loading the whole file', res.status);
        return null;
    }
    const text = decodeGedcomFile(body);
    const said = treeReplyImages(get);
    const base = { text, etag: treeReplyEtag(get), ...treeReplyHeads(get), ...media };
    // A large file is walked several times: the page goes on between them (spec 160 K6.1).
    const large = text.length > LARGE_TREE_FILE;
    const breathe = (): Promise<void> => large ? paintPause() : Promise.resolve();
    const walk = <T>(steps: Generator<unknown, T, void>): Promise<T> => large ? runInParts(steps) : Promise.resolve(runToEnd(steps));
    await breathe();
    noteFamilyPartners(url, await walk(researchFamilyPartnersSteps(text)));
    await breathe();
    // The bridge sent the file with its images in it after all: it is complete as it is.
    if (said === 'data') {
        forgetHeldImages();
        return { ...base, variant: 'data' };
    }
    if (opts.images === false) return { ...base, variant: 'ref' };
    const refs = await walk(findImageRefsSteps(text));
    await breathe();
    // The tree's files the archive names by their name alone: the very files this browser holds stay (a PDF).
    const files = opts.media ? await walk(findNamedFileShasSteps(text)) : [];
    await breathe();
    /** What this browser holds, the others named: they come after the tree (spec 116). */
    const heldNow = async (): Promise<FetchedTree> => {
        const got = await resolveHeldImageRefs({ researchId: readResearchHeader(text).treeId, refs, files }, imageDeps);
        const pending = got.pending.length ? { pendingImages: new Map(got.pending.map(r => [r.sha, r])), imagesUrl: imagesUrlOf(url) } : {};
        return { ...base, variant: 'ref', images: got.images, ...pending };
    };
    if (opts.defer) return heldNow();
    if (opts.partial) {
        const now = await heldNow();
        if (!now.pendingImages) return now;
        const came = await fetchImagesHad(imagesUrlOf(url), [...now.pendingImages.values()], imageDeps, opts.watch?.signal);
        const researchId = readResearchHeader(text).treeId;
        if (researchId) addHeldImages(researchId, came);
        const left = new Map([...now.pendingImages].filter(([sha]) => !came.has(sha)));
        const { pendingImages: _named, imagesUrl, ...tree } = now;
        return { ...tree, images: new Map([...(now.images ?? []), ...came]), ...(left.size ? { pendingImages: left, imagesUrl } : {}) };
    }
    try {
        const got = await resolveImageRefs({ researchId: readResearchHeader(text).treeId, refs, imagesUrl: imagesUrlOf(url), files,
            ...(opts.watch?.signal ? { signal: opts.watch.signal } : {}) }, imageDeps);
        return { ...base, variant: 'ref', images: got.images };
    } catch (err) {
        // Cancelled: no file with the images in it after all.
        if (opts.watch?.signal?.aborted) throw err;
        console.warn('The images by hash could not all be had, loading the whole file', err);
        forgetHeldImages();
        return null;
    }
}

/**
 * The research's tree with the tree's own files (`images=ref&media=app`) and
 * every image it names; null when they could not all be had — never the file
 * with its images in it (an attempt to have the files again, researchRetryMedia).
 */
export async function fetchResearchTreeWithMedia(url: string): Promise<FetchedTree | null> {
    return fetchRefTree(url, { media: true });
}

export async function fetchGedcomText(url: string, watch?: TreeDownloadWatch): Promise<string> {
    return (await fetchResearchTree(url, watch ? { watch } : {})).text;
}

/**
 * The research's tree for reading, its images as the file with them in it
 * would carry: by their hash when the bridge's `features` (its last status)
 * say it gives them so, else the whole file — with the tree's own files when
 * the research keeps them and the tree takes images (treeAsksAppMedia;
 * `media`: they came).
 */
export async function readResearchTreeFile(url: string, features: readonly string[] | null | undefined, watch?: TreeDownloadWatch): Promise<{ text: string; images?: ReadonlyMap<string, string>; media?: true }> {
    const got = await fetchResearchTree(url, { byHash: bridgeGivesImagesByHash(features), media: treeAsksAppMedia(features, SettingsManager.isImportImages()), ...(watch ? { watch } : {}) });
    return { text: got.text, ...(got.images ? { images: got.images } : {}), ...(got.media ? { media: true as const } : {}) };
}

/** The partners of the research's families by the tree's address (its last read), for rows of `working[]` about a couple. */
const familyPartners = new Map<string, Map<string, string[]>>();

function noteFamilyPartners(url: string, partners: Map<string, string[]>): void {
    familyPartners.delete(url);
    // The trees of a few researches at most (an old one goes first).
    while (familyPartners.size >= 4) familyPartners.delete(familyPartners.keys().next().value!);
    familyPartners.set(url, partners);
    // The live session's rows about a couple get their person now that the families are known.
    if (live && live.bridge.ged === url) live.working = workingWithFamilyPersons(live.working, familyPartners.get(url)!);
}

/** Bridges whose tree is being read only for its families (a row about a couple came before the tree). */
const familiesReading = new Set<string>();

/** `working[]` of a bridge with the person of a couple's row filled in (see workingWithFamilyPersons). */
function withFamilyPersons(working: LiveWorker[], bridge: LiveBridgeUrls): LiveWorker[] {
    return workingWithFamilyPersons(working, familyPartners.get(bridge.ged) ?? null);
}

/** A text this long (characters) is encoded for its way in parts: 50 MB at once held the page for a third of a second. */
const BODY_IN_PARTS_FROM = 4_000_000;
const BODY_PART = 1_000_000;

/** `text` as UTF-8 in a Blob (outside the page's memory of scripts), made in parts; the same bytes as of the text itself. */
export async function textInParts(text: string, part = BODY_PART): Promise<Blob> {
    const breathe = pauseWhenLong(LIVE_SLICE_MS);
    const parts: Blob[] = [];
    for (let at = 0; at < text.length;) {
        let end = Math.min(at + part, text.length);
        // Never between the two halves of one character.
        if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]) && /[\uDC00-\uDFFF]/.test(text[end])) end += 1;
        parts.push(new Blob([text.slice(at, end)]));
        at = end;
        await breathe();
    }
    return new Blob(parts);
}

/** POST the tree to the send bridge; never sends cookies. */
export async function postSync(url: string, gedcom: string, ms: number, keepalive = false): Promise<Response> {
    if (typeof fetch !== 'function') throw new Error('fetch unavailable');
    const body = gedcom.length < BODY_IN_PARTS_FROM ? gedcom : await textInParts(gedcom);
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), ms) : null;
    try {
        // text/plain keeps it a simple request (no CORS preflight beyond the
        // browser's own private-network check).
        return await fetch(withAppVersion(url), {
            method: 'POST',
            mode: 'cors',
            credentials: 'omit',
            cache: 'no-store',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            body,
            signal: ctl?.signal,
            // Leaving the page: a small tree still reaches the bridge (a keepalive body is capped at 64 kB).
            ...(keepalive ? { keepalive: true } : {}),
        });
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/** Why nothing is sent: the research ends its wait at once and says why. */
export type SendCancelReason = 'unchanged' | 'cancelled' | 'no-tree';

/** Tell the send bridge nothing is coming (fire and forget; errors ignored). */
export function postCancel(url: string, reason: SendCancelReason): void {
    if (typeof fetch !== 'function') return;
    void fetch(withAppVersion(url), {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: JSON.stringify({ reason }),
    }).catch(() => { /* the research gives up on its own */ });
}

/**
 * The base a loaded research version leaves (its fingerprint and kept copy)
 * and whether the research has had the tree's titles (ResearchLink.titlesIn),
 * B18-1. `loaded`: the tree as loaded; `research`: the research's version as
 * it came, before keepTitles. A version with every title of the tree has had
 * them (`titlesIn`: the one before, else 'load'). One that lacks some kept
 * here has not: a research that keeps titles (`knowsTitles`) holds the tree
 * with its own names, so those titles are changes to send; one that does not
 * know titles (or not said yet) cannot take them — they stay here, in step.
 */
export function researchTitlesBase(loaded: StromData, research: StromData, knowsTitles: boolean, before: string | undefined): { base: StromData; titlesIn: string | undefined } {
    const theirs = withResearchTitles(loaded, research);
    if (theirs === loaded) return { base: loaded, titlesIn: before || 'load' };
    return { base: knowsTitles ? theirs : loaded, titlesIn: undefined };
}

/**
 * The GEDCOM the research gets back: the whole tree, as is, naming its
 * research and version. `titles`: how the names carry their titles, by what
 * the research said of itself (researchGedcomTitles).
 */
export function researchGedcom(data: StromData, treeName: string, link: ResearchHeaderInfo, titles: TitlesInGedcom, readings = false, sourceFields = false, citations: ResearchCitationsOut = NO_CITATION_FEATURES, media: ResearchMediaOut = NO_MEDIA_FEATURES): string {
    return exportToGedcom(data, treeName, { research: link, titles, readings, sourceFields, ...citations, ...media }).content;
}

/**
 * researchGedcomExport of a tree holding pooled image references: each image
 * read as the text is written (ged-export-images.ts), the tree never expanded.
 */
export function researchGedcomWithImages(data: StromData, treeName: string, link: ResearchHeaderInfo, titles: TitlesInGedcom, readings = false, sourceFields = false, citations: ResearchCitationsOut = NO_CITATION_FEATURES, media: ResearchMediaOut = NO_MEDIA_FEATURES, mediaRef?: GedcomMediaRef, run?: GedcomRun): Promise<GedcomWithImages> {
    return exportGedcomWithImages(data, treeName, { research: link, titles, readings, sourceFields, ...citations, ...media, ...(mediaRef ? { mediaRef } : {}) }, run);
}

/**
 * researchGedcom with the xrefs it gave the records (a send's `ids` answer by
 * them). `readings`: the sources' reading marks go along (researchSendsReadings).
 * `mediaRef`: the pictures the research holds go by reference (spec 133,
 * prepareMediaRef); `media` counts what went so and what with data.
 */
export function researchGedcomExport(data: StromData, treeName: string, link: ResearchHeaderInfo, titles: TitlesInGedcom, readings = false, sourceFields = false, citations: ResearchCitationsOut = NO_CITATION_FEATURES, media: ResearchMediaOut = NO_MEDIA_FEATURES, mediaRef?: GedcomMediaRef): { content: string; xrefs: ExportXrefs; media: GedcomMediaCounts } {
    const r = exportToGedcom(data, treeName, { research: link, titles, readings, sourceFields, ...citations, ...media, ...(mediaRef ? { mediaRef } : {}) });
    return { content: r.content, xrefs: r.xrefs, media: r.media };
}

/**
 * The first contact from a link the research opened (?live= / ?send= /
 * ?adopt=): long enough for the browser's question about access to the local
 * network (Chrome holds the request until the user answers it).
 */
export const CONNECT_TIMEOUT_MS = 60000;
/** After this long the user is told what is being waited for. */
const CONNECT_HINT_MS = 1500;

/** Why a bridge could not be reached: it timed out (a prompt unanswered, or blocked), it refused, or Safari. */
export type BridgeFailure = 'timeout' | 'unreachable' | 'safari';

export function bridgeFailure(err: unknown): BridgeFailure {
    // A device of the gateway (spec 094 P3) asks its own origin: never Safari's block of 127.0.0.1.
    if (!researchDevice() && typeof navigator !== 'undefined' && isSafariBrowser(navigator.userAgent || '')) return 'safari';
    return err instanceof DOMException && (err.name === 'AbortError' || err.name === 'TimeoutError') ? 'timeout' : 'unreachable';
}

/** Why a bridge could not be reached, as far as the browser tells (the connect-failed dialog). */
/** `refused`: something answered at the address, but not to it (an old token, another tree's bridge on that port). */
/** `busy`: the research runs but still answered busy (its state not made) when the time to connect was up. */
export type ConnectReason = 'denied' | 'prompt' | 'down' | 'unknown' | 'safari' | 'refused' | 'busy';
const CONNECT_FAILED_ID = 'research-connect-failed';

/**
 * denied / prompt as the browser says; granted and still unreachable = the research is down; no answer = unknown.
 * The browser asks only once something answers at the address: refused at once with no answer of the user's yet,
 * nothing runs there, and no question is on the screen.
 */
async function localNetworkReason(err: unknown): Promise<ConnectReason> {
    const st = await localNetworkStatus();
    if (!st) return 'unknown';
    if (st.state === 'denied') return 'denied';
    return st.state === 'prompt' && !(err instanceof TypeError && refusedAtOnce.has(err)) ? 'prompt' : 'down';
}

export async function fetchStatus(url: string, ms = BRIDGE_ANSWER_MS): Promise<LiveStatus | null> {
    const res = await fetchWithTimeout(statusAskUrl(url), ms);
    // 503 research.busy (its state not made yet): BridgeStatusBusy, the first contact asks again (askWhileBusy).
    if (!res.ok) throw await statusBusyOf(res) ?? new Error(`HTTP ${res.status}`);
    const json: unknown = await res.json();
    const status = sanitizeLiveStatus(await completeStatus(url, json, readStatusPart));
    // A showcase (spec 143 K4): its snapshot, answered in the page — read as any status, nothing of it kept as what
    // this computer's research announces or keeps waiting (the links of the person's own research stay as they were).
    if (parseShowcaseBridge(url)) {
        if (status?.treeId) rememberBridgeStatus(status.treeId, status);
        syncResearchCardInfo();
        return status;
    }
    // The bridge runs on this computer: what it announces holds here. A device (spec 094 P3): the actions
    // the gateway announced for it (status.device.actions); the gateway hands over no links.
    if (status && researchDevice()) {
        const device = (json as { device?: { actions?: unknown; others?: unknown } } | null)?.device;
        noteResearchDeviceActions(device?.actions, device?.others, status.features);
        noteDeviceTrees(json);
    }
    else if (status) noteResearchLinks(status.links, status.linkScheme);
    if (status?.treeId) {
        noteResearchWaiting(status.treeId, status.waiting, status);
        // Where this research's bridge is now (the port can change between runs).
        noteResearchBridge(status.treeId, url.replace(/\/status(\?.*)?$/, ''));
        noteResearchBridgeStatus(status.treeId, status.accepts, status.head, researchTreeOfStatus(status));
        rememberBridgeStatus(status.treeId, status);
    }
    syncResearchCardInfo();
    return status;
}

/**
 * The research's bridge and terminal on this very computer (127.0.0.1): a
 * computer with a mouse, not a page of the research's gateway on another device
 * (spec 094 P3). Strom Research runs in a terminal, never on a phone or tablet.
 */
export function researchHere(): boolean {
    // The showcase (spec 143 K4): its research is a snapshot in the page, no research on this computer for it.
    if (researchDevicePage() || inShowcase()) return false;
    try { return !(window.matchMedia?.('(pointer: coarse)').matches ?? false); } catch { return true; }
}

/**
 * The app on a device of the home network, paired with the computer's
 * research (spec 094 P3): its bridge through the gateway, no terminal, only
 * what §6 allows (researchDeviceAllows).
 */
export function researchDevice(): boolean {
    return researchDeviceState() !== null;
}

/** The research reachable from here at all: its bridge on this computer, or through the gateway on a device. */
export function researchReachable(): boolean {
    // The showcase's research: read from its snapshot in the page (its shim of a bridge).
    return researchHere() || researchDevice() || inShowcase();
}

/** The older name of researchHere (the research on this computer). */
export const onComputer = researchHere;

/** Read a File as bytes (FileReader fallback for browsers without File.arrayBuffer). */
function readFileBuffer(file: Blob): Promise<ArrayBuffer> {
    if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(file);
    });
}

/** A tree's stored data as the app would load it, or null when unreadable. */
export async function readTree(treeId: TreeId): Promise<StromData | null> {
    // The open tree's data only when they are this tree's (never another
    // tree's beside this id while a switch reads it).
    const open = DataManager.getDataFor(treeId);
    if (open && !DataManager.isLocked()) return open;
    try {
        const data = await TreeManager.getTreeData(treeId);
        return data ? migrateData(data) : null;
    } catch {
        return null;
    }
}

/** Bytes of photos, attachments and excerpts a research brings (0 = none). */
function incomingImageBytes(data: StromData): number {
    return countImages(data).bytes;
}

function todayIso(): string {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * "23. 9. 2026" / "23 Sep 2026": the local day of the header `_STROM_ASOF`
 * instant when it carries a time, else the header `1 DATE` (a GEDCOM day,
 * UTC), else today.
 */
export function researchDateLabel(gedDate: string | null, asOf?: string | null): string {
    const local = instantLocalDay(asOf);
    if (local) return formatFlexDate(local);
    let iso = '';
    try {
        iso = gedDate ? parseGedcomDate(gedDate) : '';
    } catch {
        iso = '';
    }
    return formatFlexDate(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : todayIso());
}

/** Panel times ("5 min ago") are refreshed this often. */
const TIME_TICK_MS = 30_000;

let timeTicker: ReturnType<typeof setInterval> | null = null;

/**
 * A time element of the panel: `ago` = "just now / N min ago / 14:36",
 * `since` = "since 14:36". Refreshed by the ticker from its data-ts.
 */
export function timeEl(value: string, kind: LiveTimeKind): HTMLElement | null {
    const ts = Date.parse(value);
    if (!Number.isFinite(ts)) return null;
    const node = el('small', 'live-time');
    node.dataset.ts = String(ts);
    node.dataset.kind = kind;
    node.textContent = liveTimeText(ts, kind);
    return node;
}

/** A working row's time: since the start of its session when the research says it (`sessionSince`), else as said. */
export function workingSinceEl(w: LiveWorker): HTMLElement | null {
    return timeEl(w.sessionSince ?? w.since, 'sincefor');
}

/**
 * A run started with a one-off choice (spec 181 §4, `runs[].chosen`): the tag "one-off" (as the reading's
 * "changed"), its title what the default is (`work.choices.default`; without it the tag's word alone).
 */
export function runOnceTagEl(choices: RunChoices | null | undefined, cls = ''): HTMLElement {
    const tag = el('span', `read-who-tag${cls ? ` ${cls}` : ''}`, strings.live.runOnceTag);
    tag.title = runOnceTitleText(choices);
    return tag;
}

/**
 * A run's own start and its sessions beside its session's time ("run since 09:51 · 62 sessions"): only when the
 * research says the session's start (an older research's row says the run's start alone, as before).
 */
export function workingRunSinceEl(w: LiveWorker, runs: readonly { id: string; sessions?: number }[] | null | undefined): HTMLElement | null {
    if (!w.sessionSince || !w.run) return null;
    const ts = Date.parse(w.since);
    if (!Number.isFinite(ts)) return null;
    const sessions = runs?.find(r => r.id === w.run)?.sessions;
    return el('small', 'live-time live-run-since', strings.live.runSince(formatLiveClock(ts, researchNow(), getCurrentLanguage()), sessions));
}

/** How a time is said: ago, since, since and for how long, the last change, the bridge's last answer. */
type LiveTimeKind = 'ago' | 'since' | 'sincefor' | 'lastchange' | 'refreshed' | 'waitsince';

function liveTimeText(ts: number, kind: LiveTimeKind): string {
    const lang = getCurrentLanguage();
    // The research's now: the showcase's own time there (spec 143 K4.1), else the clock.
    const now = researchNow();
    // An item's "waits since" in a time order of Awaiting action (spec 083 §5).
    if (kind === 'waitsince') return waitingSinceText(ts);
    if (kind === 'refreshed') return strings.live.refreshedAgo(formatLiveTime(ts, now, lang, strings.research.justNow));
    if (kind === 'lastchange') return strings.live.lastChange(formatLiveTime(ts, now, lang, strings.research.justNow));
    if (kind === 'sincefor') return strings.live.sinceFor(formatLiveClock(ts, now, lang), liveDuration(ts, now));
    return kind === 'since'
        ? strings.research.since(formatLiveClock(ts, now, lang))
        : formatLiveTime(ts, now, lang, strings.research.justNow);
}

/** The short label of a waiting item's kind (text, not an icon). */
export function waitingKindLabel(w: LiveWaiting): HTMLElement {
    const section = waitingSection(w);
    // Handed over (spec 201): a kind of its own under the chip Other.
    return el('span', `live-kind live-kind--${section}`, w.kind === 'handed' ? strings.live.waitingHandedKind : w.handoverAsk ? handoverAskKind(w.handoverAsk) : strings.live.waitingKinds[section]);
}

/** Text with its http(s) addresses as links (each piece set as text, never HTML). */
export function appendLinkedText(host: HTMLElement, text: string): void {
    for (const piece of textWithLinks(text)) {
        if (!piece.url) { host.append(piece.text); continue; }
        const a = el('a', 'live-text-link', piece.text);
        a.href = piece.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        host.appendChild(a);
    }
}

/** The research's state in a word: at work, waiting for the user, paused (its runs wait for their gate), idle. */
export function liveState(s: LiveSession): { label: string; cls: 'is-working' | 'is-waiting' | 'is-paused' | 'is-idle' | 'is-lost' } {
    const L = strings.live;
    if (s.lostSince !== null && !s.ended) return { label: L.stateLost, cls: 'is-lost' };
    if (s.working.some(w => !w.paused)) return { label: L.stateWorking, cls: 'is-working' };
    if (waitingLineTodoCount(s) > 0) return { label: L.stateWaiting, cls: 'is-waiting' };
    if (s.working.length > 0) return { label: L.statePaused, cls: 'is-paused' };
    return { label: L.stateIdle, cls: 'is-idle' };
}

/**
 * Why a run is paused (`paused.reason`): the research's codes `limit` and `archive` in the app's words,
 * any other reason (free text in the research's language) as it is (spec 126 U10).
 */
export function pausedReasonText(reason: string): string {
    const L = strings.live;
    return reason === 'limit' ? L.runStateLimitNoTime : reason === 'archive' ? L.runStateArchiveNoTime : reason;
}

/** A paused run: "Paused · <why> · resumes at 21:30" (what the research says of it). */
export function pausedText(w: LiveWorker): string {
    if (!w.paused) return '';
    const L = strings.live;
    // Waiting for an archive (spec 127): which one, and when the run gives up (not "resumes").
    if (w.waits) return [L.statePaused, waitsText(w)].join(' · ');
    const ts = Date.parse(w.paused.until);
    return [L.statePaused, pausedReasonText(w.paused.reason), Number.isFinite(ts) ? L.pausedUntil(formatLiveClock(ts, researchNow(), getCurrentLanguage())) : '']
        .filter(Boolean).join(' · ');
}

/** A row at work: its last sign and when its hold ends (spec 127; nothing without a hold or beyond its since). */
export function workingHoldEl(w: LiveWorker): HTMLElement | null {
    const text = w.paused ? '' : workingHoldText(w.hold);
    return text ? el('span', 'live-hold', text) : null;
}

/**
 * "agent saving images (3 of 5)" beside a row's task while the agent's own browser saves its images
 * (`working.saving`; no bar: `of` grows). `lead`: something stands before it, so " · " opens it.
 */
export function workingSavingEl(w: LiveWorker, lead = true): HTMLElement | null {
    if (!w.saving) return null;
    const text = strings.live.workingSaving(w.saving.saved, w.saving.of);
    return el('span', 'live-saving', lead ? ` · ${text}` : text);
}

/** `workingHoldEl` as a line of its own under a row's since (a block of its own there). */
export function appendWorkingHold(host: HTMLElement, w: LiveWorker): void {
    const hold = workingHoldEl(w);
    if (!hold) return;
    hold.classList.add('live-hold--line');
    host.appendChild(hold);
}

/** "Preparing a newer version…" with a small spinner (the tree shown is an older one the bridge gave at once). */
function livePreparing(tag: 'p' | 'span', cls: string): HTMLElement {
    const note = el(tag, cls);
    note.setAttribute('role', 'status');
    const spin = note.appendChild(el('i', 'busy-spin s12'));
    spin.setAttribute('aria-hidden', 'true');
    note.appendChild(el('span', 'live-panel-preparing-text', strings.research.newerPreparing));
    return note;
}

/** Keep the panel's (and the overview's) times fresh while shown. */
function tickLiveTimes(): void {
    const hosts = [document.getElementById('live-panel'), document.getElementById('research-overview')].filter(Boolean) as HTMLElement[];
    if (hosts.length === 0) {
        if (timeTicker) clearInterval(timeTicker);
        timeTicker = null;
        return;
    }
    for (const host of hosts) {
        host.querySelectorAll<HTMLElement>('.live-time[data-ts]').forEach((node) => {
            const k = node.dataset.kind;
            const kind = k === 'since' || k === 'sincefor' || k === 'lastchange' || k === 'refreshed' || k === 'waitsince' ? k : 'ago';
            node.textContent = liveTimeText(Number(node.dataset.ts), kind);
        });
    }
}

/** Start the time ticker (the overview draws times too). */
export function ensureLiveTicker(): void {
    if (!timeTicker) timeTicker = setInterval(tickLiveTimes, TIME_TICK_MS);
}

/** "user" (or nothing) is who the section heading already names. */
export function waitsOnUser(on: string | undefined): boolean {
    return !on || /^\s*user\s*$/i.test(on);
}

/**
 * `--live-strip-h` on the root: how much room the phone's strip takes above
 * the bottom bar (its height and the 8px gap above it; 0 without a strip, or
 * when the panel is a card at the top). The tree's pills stand on top of it.
 */
/** A session's number in "At work": a 20px circle in the session's colour (a run's label, "↑ 2", in the run's). */
export function workingNumberBadge(m: { session: number; label?: string; tone?: 'primary' | 'accent' }): HTMLElement {
    const label = m.label ?? String(m.session);
    const badge = el('span', `live-working-num follow-${m.tone ?? sessionTone(m.session)}${label.length > 2 ? ' is-wide' : ''}`, label);
    badge.title = strings.live.sessionN(m.session);
    return badge;
}

function publishLiveStrip(): void {
    const panel = document.getElementById('live-panel');
    const phone = window.matchMedia?.('(max-width: 640px)').matches === true;
    const h = panel && !panel.hidden && phone ? panel.getBoundingClientRect().height : 0;
    const value = h > 0 ? `${Math.ceil(h) + 8}px` : '0px';
    const root = document.documentElement.style;
    if (root.getPropertyValue('--live-strip-h') === value) return;
    root.setProperty('--live-strip-h', value);
    // The map lifts its bottom bars above the strip: it measures them again.
    window.dispatchEvent(new Event('strom:live-strip'));
}

/**
 * Where the panel may be: below whatever sits at the top on its side (the
 * standalone-file banner, the collaboration bar or badge), above whatever
 * sits at the bottom (zoom controls, bottom bar). Top-anchored layouts only;
 * the phone strip is placed by CSS.
 */
function placeLivePanel(panel: HTMLElement): void {
    panel.style.top = '';
    panel.style.maxHeight = '';
    if (panel.hidden || window.matchMedia('(max-width: 640px)').matches) return;
    const base = panel.getBoundingClientRect();
    const overlaps = (r: DOMRect) => r.width > 0 && r.height > 0 && r.left < base.right && r.right > base.left;
    let top = base.top;
    // The Table's and the Timeline's bars span the width under the top bar (and may wrap): the card stands below it.
    for (const sel of ['#collab-bar', '#collab-badge', 'body[data-view-mode="table"] #table-container > .tv-bar', 'body[data-view-mode="timeline"] #timeline-toolbar']) {
        const node = document.querySelector<HTMLElement>(sel);
        if (!node || getComputedStyle(node).display === 'none') continue;
        const r = node.getBoundingClientRect();
        if (overlaps(r) && r.top < window.innerHeight / 3) top = Math.max(top, r.bottom + 8);
    }
    let bottom = window.innerHeight - 12;
    for (const sel of ['.control-block', '.zoom-controls', '.fan-zoom-controls', '.bottom-bar', '#view-mode-banner.visible', 'body[data-view-mode="table"] #table-container > .tv-status']) {
        const node = document.querySelector<HTMLElement>(sel);
        if (!node) continue;
        const r = node.getBoundingClientRect();
        if (overlaps(r) && r.top > top) bottom = Math.min(bottom, r.top - 8);
    }
    if (top !== base.top) panel.style.top = `${Math.round(top)}px`;
    panel.style.maxHeight = `min(60vh, 520px, ${Math.max(120, Math.round(bottom - top))}px)`;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

/**
 * A task's number, quiet and small (the queue search's style): where a list shows research tasks, so a task is
 * known by what the research and its agent call it (Milan 16 Dec 2026). Null for an id that is no task number.
 */
export function taskCodeEl(id: unknown, cls = 'live-queue-id'): HTMLElement | null {
    const ref = researchTaskRef(id);
    if (!ref) return null;
    const node = el('span', `${cls} task-code`, ref);
    node.title = strings.live.waitingTask.taskNo;
    return node;
}

/**
 * The Research overview in a window of its own (spec 079 K3): what it draws,
 * taken from the main window's snapshot (null: this is not that window).
 * Its session is the followed one or the viewed one; nothing here follows or
 * asks a bridge for it.
 */
let windowDrawn: { live: LiveSession | null; viewing: OverviewViewing | null } | null = null;

/** The overview window's research as the main window last said it (null: not that window). */
export function setOverviewWindowDrawn(d: { live: LiveSession | null; viewing: OverviewViewing | null } | null): void {
    windowDrawn = d;
}

/** The followed research (null: none), for the overview. */
export function liveSession(): LiveSession | null {
    if (windowDrawn) return windowDrawn.live;
    // Another window of the app (spec 097 K1.3): the main window's session, with an empty bridge (nothing here asks it).
    const mirror = agentMirror();
    return mirror ? mirror.session() : live;
}

/**
 * The Research overview open without following (spec 057 §7): the open
 * tree's research, drawn from what its bridge says (its status, /log and
 * /queue as the regular ask brings them) or, while it does not answer (a
 * phone never asks), from the tree and what was last said. `session` is
 * shaped as the followed one for the overview's helpers but is never `live`:
 * the tree is neither replaced nor locked.
 */
export interface OverviewViewing {
    treeId: TreeId;
    researchId: string;
    /** Where it is drawn from now: the bridge answers, or only the tree (and what it said last). */
    kind: 'bridge' | 'tree';
    session: LiveSession;
    /** The bridge's last status taken in (null: none, drawn from the tree). */
    status: LiveStatus | null;
    /** "Follow live" was asked from the overview: it stays open with following. */
    follow?: boolean;
    /** When the bridge last answered (ms; 0: not since the overview opened). */
    refreshedAt: number;
    /** Someone worked at the last answer (null: not known yet). */
    working: boolean | null;
    /** An agent began while the overview was open (§7.3): said, never followed by itself. */
    agentStarted: boolean;
    /** The research's head whose history (/log) was read last ('' : none yet). */
    logHead: string;
    /** Bridge-less: when the waiting list kept on this device was said (ms; 0: none kept). */
    waitingAt: number;
}
let viewing: OverviewViewing | null = null;

/** The overview open without following (null: not open, or open while following). */
/**
 * The overview without following was opened only for windows of its sections (spec 161): the main window does not
 * draw it (its ⤢ shows it again). Gone with the viewing.
 */
let viewingForWindows = false;

export function setOverviewViewingForWindows(on: boolean): void {
    viewingForWindows = on;
}

export function overviewViewingForWindows(): boolean {
    return viewingForWindows && viewing !== null;
}

export function overviewViewing(): OverviewViewing | null {
    return windowDrawn ? windowDrawn.viewing : viewing;
}

/** What the overview and its sections act on: the followed research, else the one viewed through its bridge. */
export function researchSession(): LiveSession | null {
    const l = liveSession();
    if (l && !l.ended) return l;
    const v = overviewViewing();
    return v?.kind === 'bridge' ? v.session : null;
}

/**
 * The small panel of a followed research, folded or open, kept on this device
 * for every research ('1' open, '0' folded; anything else is open): a new
 * following, another research and a reload take it. Only the panel's arrow
 * writes it, never a phone (its strip opens the overview sheet). Without
 * storage (a private window) it lasts while the page is open.
 */
const MINI_OPEN_KEY = 'strom-research-mini-open';
let miniFoldedInMemory = false;

function miniPanelFolded(): boolean {
    try {
        return localStorage.getItem(MINI_OPEN_KEY) === '0';
    } catch {
        return miniFoldedInMemory;
    }
}

function rememberMiniPanelFolded(folded: boolean): void {
    miniFoldedInMemory = folded;
    try {
        localStorage.setItem(MINI_OPEN_KEY, folded ? '0' : '1');
    } catch { /* storage unavailable: kept in memory */ }
}

/** No bridge known (the overview drawn from the tree). */
const EMPTY_BRIDGE: LiveBridgeUrls = { base: '', status: '', ged: '', events: '', log: '' };

/** An empty session-shaped record of a research viewed without following (filled from its status). */
function viewingSessionOf(bridge: LiveBridgeUrls, researchId: string, treeId: TreeId, name: string): LiveSession {
    const data = DataManager.getData();
    return {
        bridge, researchId, treeId, name, head: '', headAt: '',
        working: [], waiting: [], features: null, accepts: null, queue: [], queueMore: 0, update: null, spend: null,
        lastIntake: null, researches: [], autoCollapsed: new Set(), seenWaiting: new Set(), waitingPendingOpen: new Set(),
        overviewShown: new Set(), waitingView: newWaitingView(), seenInSection: 0, startedAt: Date.now(),
        startPersons: Object.values(data.persons).filter(p => !p.isPlaceholder).length,
        startSources: Object.keys(data.sources ?? {}).length,
        overview: true, logged: false, changes: [], adds: [], recent: null, ended: false, collapsed: false, seenChanges: 0,
        es: null, timer: null, failures: 0, lostSince: null, chain: Promise.resolve(),
    };
}

/**
 * The open tree's research as its bridge said it at the regular ask, neither followed nor viewed in the overview (a
 * material's detail acts on it); null: its bridge does not answer, or it is another research's.
 */
export function researchStatusSession(): LiveSession | null {
    const treeId = DataManager.getCurrentTreeId();
    const research = treeId && !DataManager.isViewMode() && !agentMirror() ? TreeManager.getTreeMetadata(treeId)?.research : undefined;
    if (!treeId || !research || !researchReachable()) return null;
    const status = researchStatusNow(research.id);
    const bridge = parseLiveBridge(storedResearchBridge(research.id)?.base);
    if (!status || !bridge || status.treeId !== research.id) return null;
    const { head, features, accepts, waiting, queue, books, browser } = status;
    return Object.assign(viewingSessionOf(bridge, research.id, treeId, status.name || ''), { head, features, accepts, waiting, queue, books, browser });
}

/**
 * How the status of `s` is asked after a write through its bridge: `live`
 * (followed: its stream's way), `bridge` (the overview viewing it through
 * its bridge without following: the bridge asked at once), or null (neither,
 * e.g. ended, another research, or the bridge not answering).
 */
export function statusAfterWriteWay(s: LiveSession, followed: LiveSession | null, viewed: OverviewViewing | null): 'live' | 'bridge' | null {
    if (s.ended) return null;
    if (followed === s) return 'live';
    return viewed?.kind === 'bridge' && viewed.session === s && !!s.bridge.base ? 'bridge' : null;
}

/**
 * The research viewed through its bridge without following whose status a
 * write of `researchId` made elsewhere (not from the overview's lists) asks
 * at once; null: followed (its stream says it), another research, the
 * overview drawn from the tree or not open.
 */
export function viewedWriteSession(researchId: string, followed: LiveSession | null, viewed: OverviewViewing | null): LiveSession | null {
    if (followed && !followed.ended) return null;
    const s = viewed?.kind === 'bridge' ? viewed.session : null;
    if (!s || s.researchId.toLowerCase() !== researchId.toLowerCase()) return null;
    return statusAfterWriteWay(s, followed, viewed) === 'bridge' ? s : null;
}

/** The followed research's whole queue is read by pages now (`queue.page`, its bridge answering). */
export function queuePaged(s: LiveSession | null): boolean {
    if (!s || s.ended || s.lostSince !== null || !s.features?.includes(QUEUE_PAGE_FEATURE)) return false;
    // The overview's own window: its pages asked of the main window while its bridge answers, with the search
    // only (spec 052 §1 there); a research without `queue.search` keeps the window's queue as before.
    const remote = queueRemote();
    if (remote) return remote.up() && s.features.includes(QUEUE_SEARCH_FEATURE);
    return !!s.bridge.base;
}

/** A queued task by id: in the status's window, else in a page read past it. */
export function liveQueueItem(s: LiveSession | null, id: string): LiveQueueItem | null {
    if (!s) return null;
    return s.queue.find(q => q.id === id) ?? queueListItem(s.bridge.base, id);
}

export const researchUiMethods = uiModule({
    // ==================== ENTRY POINTS ====================

    /**
     * After the first render: read (and drop) ?import-url= / ?live= / ?open=,
     * start the file handler. Runs once; never throws. Returns the opening
     * it started, settled once its tree is in (null: none), so a link to a
     * person on the same address waits for that tree.
     */
    initExternalOpen(): Promise<void> | null {
        if (externalReady) return null;
        externalReady = true;
        let opening: Promise<void> | null = null;
        try {
            const startSearch = window.location.search;
            const params = new URLSearchParams(startSearch);
            const importUrl = params.get('import-url');
            const liveUrl = params.get('live');
            const sendUrl = params.get('send');
            // ?demo=<lang>: the showcase of that language (spec 143); any other value is ignored.
            const demoLang = showcaseLangParam(params.get('demo'));
            // A hand-over this tab was in before a reload comes first — before the old bridge or research.
            const adoptUrl = params.get('adopt') ?? (importUrl === null && liveUrl === null && sendUrl === null && !params.has('open') ? pendingAdopt() : null);
            if (importUrl !== null || liveUrl !== null || sendUrl !== null || adoptUrl !== null || params.has('open')) {
                try {
                    const url = new URL(window.location.href);
                    url.searchParams.delete('import-url');
                    url.searchParams.delete('live');
                    url.searchParams.delete('send');
                    url.searchParams.delete('adopt');
                    url.searchParams.delete('open');
                    history.replaceState(null, '', url.toString());
                } catch { /* keep the address as it is */ }
            }
            // ?demo= leaves the address at once, any value (a reload never downloads the showcase again).
            if (params.has('demo')) {
                try {
                    const url = new URL(window.location.href);
                    url.searchParams.delete('demo');
                    history.replaceState(null, '', url.toString());
                } catch { /* keep the address as it is */ }
            }
            window.addEventListener('strom:data-changed', inOwnTask(() => this.liveOnPhone(), () => this.syncLivePanelVisibility()));
            window.addEventListener('strom:tree-switched', () => this.syncLivePanelVisibility());
            window.addEventListener('resize', () => this.placeLivePanel());
            // A section choice (panel, overview, Settings, another tab) redraws what follows the research.
            document.addEventListener(SECTION_PREFS_EVENT, () => this.onLiveSectionPrefs());
            watchSectionPrefsStorage();
            // The Fan view's toolbar moved (the card stands below it).
            window.addEventListener('strom:fan-toolbar-moved', () => this.placeLivePanel());
            this.initLiveHiddenPark();
            this.initLaunchQueue(startSearch);
            this.initResearchVersionChannel(importUrl !== null || liveUrl !== null || adoptUrl !== null);
            const reveal = (): void => document.documentElement.classList.remove('external-opening');
            const explicit = liveUrl !== null || importUrl !== null || sendUrl !== null || adoptUrl !== null || params.has('open') || demoLang !== null;
            // Something else was asked for in this tab: the old bridge is over.
            if (explicit) forgetLiveBridge();
            const resume = explicit ? null : rememberedLiveBridge();
            if (sendUrl !== null) { reveal(); opening = this.sendChangesToResearch(sendUrl); }
            else if (adoptUrl !== null) { reveal(); opening = this.adoptFromResearch(adoptUrl); }
            else if (liveUrl !== null) opening = this.startLiveFollow(liveUrl).finally(reveal);
            else if (importUrl !== null) opening = this.importResearchFromUrl(importUrl).finally(reveal);
            else if (demoLang !== null && !params.has('open')) { reveal(); opening = this.openShowcaseFromUrl(demoLang); }
            // A reload while following: follow the same bridge again, quietly.
            else if (resume !== null) opening = this.startLiveFollow(resume, { resume: true }).finally(reveal);
            else reveal();
            // The link sent from a phone (?research=install): the install dialog, once.
            if (params.get('research') === 'install') {
                try {
                    const url = new URL(window.location.href);
                    url.searchParams.delete('research');
                    history.replaceState(null, '', url.toString());
                } catch { /* keep the address */ }
                if (!explicit) this.openResearchInstallFromLink();
            }
        } catch (err) {
            document.documentElement.classList.remove('external-opening');
            console.warn('External open unavailable', err);
        }
        // Hand-overs a closed or reloaded window left unfinished, once what this page was opened with is in.
        void (opening ?? Promise.resolve()).catch(() => undefined).then(() => this.resumePendingAdopts())
            .catch(err => console.warn('Going on with a hand-over failed', err));
        return opening ? opening.catch(() => undefined) : null;
    },

    /**
     * A. The installed app launched again (manifest launch_handler
     * "focus-existing"): the open window is brought forward and gets the launch
     * here — .ged files (File Handling API) and/or the address it was opened
     * with (`targetURL`), e.g. ?send= from Strom Research. The launch that
     * started this page arrives here too; its address was already handled by
     * initExternalOpen, so it is skipped once.
     */
    initLaunchQueue(startSearch = ''): void {
        type LaunchParamsLike = { files?: ArrayLike<{ getFile?: () => Promise<File> }>; targetURL?: string };
        const lq = (window as unknown as {
            launchQueue?: { setConsumer?: (consumer: (params: LaunchParamsLike) => void) => void };
        }).launchQueue;
        if (!lq || typeof lq.setConsumer !== 'function') return;
        let startupLaunchSeen = false;
        try {
            lq.setConsumer((params) => {
                if (typeof params?.targetURL === 'string') {
                    let search = '';
                    try { search = new URL(params.targetURL).search; } catch { /* not a URL */ }
                    const isStartup = !startupLaunchSeen && search === startSearch;
                    startupLaunchSeen = true;
                    if (!isStartup) {
                        const launch = new URLSearchParams(search);
                        const opening = this.runExternalRequest(launch);
                        // `strom app --person P…` into the open window: the person once the research's tree is in.
                        const link = opening ? parseDeepLink(launch) : null;
                        if (opening && link) void opening.then(() => this.openDeepLinkFor(link, launch));
                    }
                }
                const files = params?.files ? Array.from(params.files) : [];
                for (const handle of files) {
                    if (!handle || typeof handle.getFile !== 'function') continue;
                    void handle.getFile().then(
                        (file) => this.openDroppedFile(file),
                        (err) => console.warn('Launch file unreadable', err)
                    );
                }
            });
        } catch (err) {
            console.warn('launchQueue unavailable', err);
        }
    },

    /**
     * A request from Strom Research reaching the window that is already open
     * (a later launch of the installed app): the same handling as at startup.
     * Returns whether the address carried such a request; its handling runs
     * on (runExternalRequest gives it, for what waits on the tree coming in).
     */
    openExternalRequest(params: URLSearchParams): boolean {
        return this.runExternalRequest(params) !== null;
    },

    /** openExternalRequest's handling, settled once it is done (its tree in); null when the address has none. */
    runExternalRequest(params: URLSearchParams): Promise<void> | null {
        const sendUrl = params.get('send');
        const liveUrl = params.get('live');
        const importUrl = params.get('import-url');
        const adoptUrl = params.get('adopt');
        const demoLang = showcaseLangParam(params.get('demo'));
        if (sendUrl === null && liveUrl === null && importUrl === null && adoptUrl === null) {
            // The installed app launched with ?demo=<lang> (spec 143): the showcase.
            return demoLang !== null ? this.openShowcaseFromUrl(demoLang).catch(() => undefined) : null;
        }
        // Something else was asked for: the old bridge is over.
        forgetLiveBridge();
        this.settleResearchVersion();
        const run = sendUrl !== null ? this.sendChangesToResearch(sendUrl)
            : adoptUrl !== null ? this.adoptFromResearch(adoptUrl)
                : liveUrl !== null ? this.startLiveFollow(liveUrl)
                    : this.importResearchFromUrl(importUrl!);
        return run.catch(() => undefined);
    },

    /** C. A file dropped anywhere onto the window. No-op without drag and drop. */
    initFileDrop(): void {
        if (typeof window === 'undefined' || typeof document === 'undefined') return;
        let depth = 0;
        const hasFiles = (e: DragEvent): boolean => {
            const types = e.dataTransfer?.types;
            if (!types) return false;
            return Array.prototype.indexOf.call(types, 'Files') >= 0;
        };
        // A file field, or a place that takes files itself (images for a waiting task): not the window's drop.
        const onFileInput = (e: Event): boolean =>
            !!(e.target as Element | null)?.closest?.('input[type="file"], .takes-images, .waiting-upload');
        const modalOpen = (): boolean => !!document.querySelector('.modal-overlay.active');
        // Files reading can take (spec 013): two zones, "Read now" left and "Add to materials" right.
        let readZones = false;
        let dropCancelled = false;
        // One JSON file dragged: a tree for the guide, never material (K10.2).
        let jsonDrag = false;
        // ...and its header readable while dragged says a showcase (spec 143 §4): the overlay says it opens as a sample.
        let showcaseDrag = false;
        const zoneAt = (e: DragEvent): 'read' | 'add' => (!this.batchAvailable() || e.clientX < window.innerWidth / 2 ? 'read' : 'add');
        const overlay = (show: boolean): void => {
            let node = document.getElementById('drop-overlay');
            if (!show) {
                node?.classList.remove('active', 'drop-overlay--read');
                return;
            }
            if (!node) {
                node = el('div', 'drop-overlay');
                node.id = 'drop-overlay';
                node.setAttribute('aria-hidden', 'true');
                node.appendChild(el('div', 'drop-overlay-box', strings.research.dropHint));
                document.body.appendChild(node);
            }
            node.querySelector('.drop-zones')?.remove();
            const box = node.firstElementChild as HTMLElement | null;
            if (box) box.hidden = readZones;
            node.classList.toggle('drop-overlay--read', readZones);
            if (readZones) {
                const t = strings.read;
                const zones = el('div', 'drop-zones');
                const zone = (kind: 'read' | 'add', title: string, sub: string, ai: boolean): HTMLElement => {
                    const z = el('div', `drop-zone drop-zone--${kind}`);
                    z.dataset.zone = kind;
                    const head = z.appendChild(el('div', 'drop-overlay-title'));
                    head.appendChild(el('span', undefined, title));
                    if (ai) head.appendChild(el('span', 'research-ai-badge', strings.research.aiBadge));
                    z.appendChild(el('div', 'drop-overlay-sub', sub));
                    return z;
                };
                zones.appendChild(zone('read', t.dropRead, t.dropReadSub, true));
                if (this.batchAvailable()) zones.appendChild(zone('add', t.dropAdd, t.dropAddSub, false));
                node.appendChild(zones);
            } else if (box && showcaseDrag) {
                box.innerHTML = '';
                box.appendChild(el('div', 'drop-overlay-title', strings.sample.dropTitle));
                box.appendChild(el('div', 'drop-overlay-sub', strings.sample.dropSub));
            } else if (box && this.batchAvailable() && !jsonDrag) {
                // A tree linked to a research that takes batches: other files go there as material.
                box.innerHTML = '';
                box.appendChild(el('div', 'drop-overlay-title', strings.batch.dropTitle));
                box.appendChild(el('div', 'drop-overlay-sub', strings.batch.dropSub));
            } else if (box) {
                // The import guide opens for the file; nothing is written before its last step (spec 134 §2, 2a).
                box.innerHTML = '';
                box.appendChild(el('div', 'drop-overlay-title', strings.research.dropHint));
                box.appendChild(el('div', 'drop-overlay-sub', strings.mergeWizard.dropGedSub));
            }
            node.classList.add('active');
        };

        try {
            window.addEventListener('dragenter', (e) => {
                if (!hasFiles(e) || onFileInput(e)) return;
                e.preventDefault();
                // View mode (spec 153 §11): no overlay, the drop only says why nothing happens.
                if (DataManager.isBrowse()) return;
                if (depth === 0) {
                    dropCancelled = false;
                    readZones = !modalOpen() && this.readDropOffered(e.dataTransfer);
                    jsonDrag = dragLooksLikeJson(e.dataTransfer?.items);
                    showcaseDrag = false;
                    // Most browsers keep a dragged file closed until it is dropped: then today's text stays.
                    const dragged = jsonDrag ? draggedFile(e.dataTransfer) : null;
                    if (dragged) {
                        void fileLooksLikeShowcase(dragged).then(yes => {
                            if (!yes || depth === 0 || dropCancelled) return;
                            showcaseDrag = true;
                            if (!modalOpen()) overlay(true);
                        });
                    }
                }
                depth++;
                if (!modalOpen() && !dropCancelled) overlay(true);
            });
            window.addEventListener('dragover', (e) => {
                if (!hasFiles(e) || onFileInput(e)) return;
                // Without this the browser would navigate away to the file.
                e.preventDefault();
                // With a dialog open the drop is taken too: a GEDCOM file then says the dialog needs finishing first (2k).
                if (DataManager.isBrowse()) return;
                if (e.dataTransfer) e.dataTransfer.dropEffect = dropCancelled ? 'none' : 'copy';
                if (readZones && !dropCancelled) {
                    const at = zoneAt(e);
                    document.querySelectorAll<HTMLElement>('#drop-overlay .drop-zone').forEach(z => z.classList.toggle('is-over', z.dataset.zone === at));
                }
            });
            // Esc while dragging: the overlay goes, the drop does nothing.
            window.addEventListener('keydown', (e) => {
                if (e.key !== 'Escape' || !document.getElementById('drop-overlay')?.classList.contains('active')) return;
                dropCancelled = true;
                overlay(false);
            });
            window.addEventListener('dragleave', (e) => {
                if (!hasFiles(e)) return;
                depth = Math.max(0, depth - 1);
                if (depth === 0) overlay(false);
            });
            window.addEventListener('drop', (e) => {
                depth = 0;
                showcaseDrag = false;
                overlay(false);
                if (!hasFiles(e) || onFileInput(e)) return;
                // A place inside a dialog took the files itself.
                if (e.defaultPrevented) return;
                e.preventDefault();
                // View mode (spec 153 §11): nothing is read, imported or added (the Materials window's drop too).
                if (DataManager.isBrowse()) { dropCancelled = false; guardEdit('drop'); return; }
                if (dropCancelled) { dropCancelled = false; return; }
                if (modalOpen()) {
                    const one = e.dataTransfer?.files?.[0];
                    if (e.dataTransfer?.files.length === 1 && one) {
                        if (isGedcomFileName(one.name) || isJsonFileName(one.name)) this.gedcomDropAfterDialog(one);
                        // A task from another research (spec 201): told by its inside, said over the dialog the same way.
                        else if (isZipFileName(one.name)) void this.handoverFileFor(one).then(said => { if (said) this.gedcomDropAfterDialog(one); });
                    }
                    return;
                }
                // The tree is being replaced: a file dropped now waits for the load (§2.6).
                if (TreeEditLock.refuse()) return;
                const files = Array.from(e.dataTransfer?.files ?? []);
                const read = readZones && zoneAt(e) === 'read';
                readZones = false;
                const batch = this.batchAvailable();
                // One zip: a task from another research (spec 201) is told by its inside; any other goes on as before.
                if (externalReady && files.length === 1 && isZipFileName(files[0].name)) {
                    const list = batch && !read ? this.batchFilesFromDrop(e.dataTransfer) : null;
                    void this.handoverFileFor(files[0]).then(async said => {
                        if (said) this.showHandoverOpen(files[0], said);
                        else if (read) this.showReadDocumentDialog({ files });
                        else if (list) this.showBatchDialog({ files: await list });
                        else await this.openGedcomFile(files[0]);
                    });
                    return;
                }
                // "Read now": the dialog with the files in it (reading starts from there).
                if (read) {
                    this.showReadDocumentDialog({ files });
                    return;
                }
                const route = dropRoute(files.map(f => f.name), { batch });
                // Anything but one family tree (.ged or .json), for a research that takes batches: the batch's review.
                if (route === 'batch') {
                    void this.batchFilesFromDrop(e.dataTransfer).then(list => this.showBatchDialog({ files: list }));
                    return;
                }
                const file = files[0];
                if (!file) return;
                if (route === 'json') void this.openJsonFile(file, { batch });
                else void this.openGedcomFile(file);
            });
        } catch (err) {
            console.warn('Drag and drop unavailable', err);
        }
    },

    /**
     * A GEDCOM file or a Strom tree (.json) dropped while a dialog is open (spec 134 §2, 2k, K10.2): a toast
     * says the dialog needs finishing first, with Open now, which closes the
     * dialog as its Esc does and opens the file in the guide; a dialog that
     * stays (it asks about its changes) keeps the file out.
     */
    gedcomDropAfterDialog(file: File): void {
        const open = Array.from(document.querySelectorAll<HTMLElement>('.modal-overlay.active'));
        const top = open[open.length - 1];
        const title = top?.querySelector('h2, h3, [role="dialog"] [id$="-title"]')?.textContent?.trim()
            || top?.querySelector('[role="dialog"]')?.getAttribute('aria-label') || '';
        // Over the dialog (its action can be pressed), above the dialog's buttons.
        const foot = top?.id ? `#${top.id} :is(.buttons, [class*="footer"])` : undefined;
        const toast = this.showToast(isZipFileName(file.name) ? strings.live.handover.otherDialog(title) : strings.mergeWizard.otherDialog(title), 10000, {
            closable: true,
            kind: 'over-dialog',
            ...(foot ? { clearOf: foot } : {}),
            action: {
                label: strings.mergeWizard.openNow,
                run: () => {
                    toast.close?.();
                    const at = document.activeElement ?? document.body;
                    at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                    window.setTimeout(() => {
                        if (!document.querySelector('.modal-overlay.active')) void this.openDroppedFile(file);
                    }, 0);
                },
            },
        });
    },

    /** A local file (dropped or from the file handler): a .json as a Strom tree, anything else as GEDCOM. */
    async openDroppedFile(file: File): Promise<void> {
        const said = isZipFileName(file?.name) ? await this.handoverFileFor(file) : null;
        if (said) this.showHandoverOpen(file, said);
        else if (isJsonFileName(file?.name)) await this.openJsonFile(file, { batch: this.batchAvailable() });
        else await this.openGedcomFile(file);
    },

    /**
     * A Strom tree (.json) dropped onto the window (spec 134 K10.2): the import
     * guide as for a GEDCOM file, the open tree its target (as Add from a file
     * to this tree), read and checked by the JSON import; an encrypted file
     * asks its password first. An "Export all" backup or a change packet goes
     * the JSON import's own way. A file that is no file of the app is material
     * for a research that takes batches (`batch`), otherwise said unreadable.
     */
    async openJsonFile(file: File, opts: { batch: boolean; into?: DropInto }): Promise<void> {
        if (!externalReady) {
            this.showToast(strings.research.notReady);
            return;
        }
        if (DataManager.isViewMode()) {
            this.showToast(strings.research.notInViewMode, 5000);
            return;
        }
        await enqueueOpen(() => this.importDroppedJson(file, opts));
    },

    /**
     * A local GEDCOM file (dropped or from the file handler). `into`: dropped
     * on a tree's row in Manage trees (K10.3), that tree the guide's target.
     */
    async openGedcomFile(file: File, into?: DropInto): Promise<void> {
        if (!externalReady) {
            this.showToast(strings.research.notReady);
            return;
        }
        if (!isGedcomFileName(file?.name)) {
            this.showToast(strings.research.onlyGedcom, 4000);
            return;
        }
        let buffer: ArrayBuffer;
        try {
            buffer = await readFileBuffer(file);
        } catch {
            await this.showAlert(strings.gedcom.parseError, 'error');
            return;
        }
        await enqueueOpen(async () => {
            let text: string;
            try {
                text = decodeGedcomFile(buffer);
            } catch {
                await this.showAlert(strings.mergeWizard.unreadable(file.name), 'error');
                return;
            }
            // Not a GEDCOM file (no header): said so, nothing changed (spec 134 §2, 2i).
            if (!looksLikeGedcom(text)) {
                await this.showAlert(strings.mergeWizard.unreadable(file.name), 'error');
                return;
            }
            // The guide's step 1 names the file and keeps its fingerprint, as Import → GEDCOM does.
            const sha = createSha256();
            sha.update(new Uint8Array(buffer));
            await this.openGedcomText(text, { file: { name: file.name, sha: sha.digestHex(), at: localIsoDay() }, ...(into ? { into } : {}) });
        });
    },

    /** B. ?import-url=: a file offered by Strom Research on this computer. */
    /**
     * `load`: a load of the research's version the person asked for (startTreeLoad): its progress, Cancel while
     * the file downloads, its failure said in its toast (never the manual way), its end at the end.
     */
    async importResearchFromUrl(raw: string, opts: { afterSend?: TreeId; plainAsk?: boolean; takeSame?: boolean; onlyCut?: boolean; load?: TreeLoadRun } = {}): Promise<void> {
        const { load, ...rest } = opts;
        try {
            await this.importResearchFromUrlNow(raw, rest, load);
        } finally {
            load?.done();
        }
    },

    async importResearchFromUrlNow(raw: string, opts: { afterSend?: TreeId; plainAsk?: boolean; takeSame?: boolean; onlyCut?: boolean }, load?: TreeLoadRun): Promise<void> {
        // "Load new version" asked for this: its spinner is done.
        this.settleResearchVersion();
        // A device (spec 094 P3): the tree's bridge through the gateway, at the device's own origin.
        const url = parseLoopbackUrl(raw) ?? (parseDeviceBridge(raw) ? new URL(raw, location.href) : null);
        if (!url) {
            this.showToast(strings.research.notLocal, 6000);
            return;
        }
        if (DataManager.isViewMode()) {
            this.showToast(strings.research.notInViewMode, 5000);
            return;
        }
        await enqueueOpen(async () => {
            /** Let go by openGedcomText once it is read. */
            const held: HeldText = { text: '' };
            let images: ReadonlyMap<string, string> | undefined;
            let media: true | undefined;
            /** A device's images still to come after the tree (spec 116): the tree opens before them. */
            let later: { refs: ReadonlyMap<string, ImageRef>; url: string } | null = null;
            // A bridge known here whose research keeps the tree's own files: the file with them (spec 108 §5);
            // any other as always, the whole file.
            const device = parseDeviceBridge(url.href);
            const at = device?.path === 'tree.ged' ? device.treeId
                : /\/tree\.ged$/.test(url.pathname) ? researchIdAtBridge(`${url.origin}${url.pathname.replace(/\/tree\.ged$/, '')}`) : null;
            let features = at ? this.researchStatusOf(at)?.features : null;
            try {
                // A device's first open of a tree (spec 094): its status not asked yet — asked now through the
                // gateway, so the file comes as on the computer (its images by hash), never the whole file with
                // its images in it (a big research is 100 MB and more over the home network).
                if (!features && device?.path === 'tree.ged') features = (await fetchStatus(`${device.base}/status`).catch(() => null))?.features;
                if (load?.cancelled) return;
                const takeImages = SettingsManager.isImportImages();
                if (device && takeImages && bridgeGivesImagesByHash(features)) {
                    // A device: the tree first, its images after it (as the live follow takes them, spec 116) —
                    // a phone never holds a big research's photos all at once, and the tree shows in seconds.
                    const got = await fetchResearchTree(url.href, { byHash: true, media: treeAsksAppMedia(features, takeImages), defer: true,
                        ...(load?.watch ? { watch: load.watch } : {}) });
                    held.text = got.text;
                    got.text = '';
                    images = got.images;
                    if (got.media) media = true;
                    later = got.pendingImages && got.imagesUrl ? { refs: got.pendingImages, url: got.imagesUrl } : null;
                } else if (treeAsksAppMedia(features, takeImages)) ({ text: held.text, images, media } = await readResearchTreeFile(url.href, features, load?.watch));
                else held.text = await fetchGedcomText(url.href, load?.watch);
            } catch (err) {
                // Cancelled: nothing changed, nothing to say.
                if (load?.cancelled) return;
                console.warn('Fetching the research failed', err);
                // Asked from the app (its bridge known): said in the load's toast, with Try again.
                if (load) {
                    load.fail(err);
                    return;
                }
                await this.offerManualImport(strings.research.fetchFailed);
                return;
            }
            if (load?.cancelled) return;
            // Served from 127.0.0.1: the research is on this computer.
            const header = readResearchHeader(held.text);
            if (header.isStromResearch) noteResearchLinks(header.links, header.scheme);
            // Served by the research's bridge (…/tree.ged): where it runs, and how (its mode, what it
            // takes) — asked, so the tree knows its bridge from now on, not only after a ?live=.
            if (header.isStromResearch && header.treeId && /\/tree\.ged$/.test(url.pathname)) {
                const base = `${url.origin}${url.pathname.replace(/\/tree\.ged$/, '')}`;
                void fetchStatus(`${base}/status`).then(() => this.refreshResearchSyncUi()).catch(() => undefined);
            }
            if (load) await load.processing(countGedcomPersons(held.text));
            await this.openGedcomText(held, { ...opts, ...(images ? { images } : {}), ...(media ? { appMedia: true } : {}), ...(later ? { pendingImages: later } : {}) });
        });
    },

    /** The browser refused the local address: explain, offer the file picker. */
    /**
     * Wait for a bridge the user just came from; after a moment say what is
     * waited for (the browser may be asking about the local network). `say`:
     * a state that already says the connecting (an element, a progress toast)
     * takes these words, instead of a toast of their own over it.
     * `ask` gets `busy`: a research answering busy (still working out its state) is said as such,
     * never as waiting for the browser.
     */
    async connectResearchBridge<T>(ask: (busy: () => void) => Promise<T>, say?: (text: string) => void): Promise<T> {
        const hint = setTimeout(() => {
            if (say) say(strings.research.connectingHint);
            else this.showToast(strings.research.connecting, CONNECT_TIMEOUT_MS, { spinner: true, kind: 'research-connect' });
        }, CONNECT_HINT_MS);
        const busy = (): void => {
            clearTimeout(hint);
            const text = `${strings.sync.stateBusy}. ${strings.sync.busySub}`;
            if (say) { say(text); return; }
            document.querySelector('.toast[data-kind="research-connect"]')?.remove();
            this.showToast(text, CONNECT_TIMEOUT_MS, { spinner: true, kind: 'research-connect' });
        };
        try {
            return await ask(busy);
        } finally {
            clearTimeout(hint);
            document.querySelector('.toast[data-kind="research-connect"]')?.remove();
        }
    },

    /**
     * The research could not be reached from a link it opened: say why (as
     * far as the browser lets us know) instead of leaving an empty tree.
     * Resolves true when the user wants to try again. Safari: the ways that
     * work there.
     */
    async showResearchConnectFailed(err: unknown, request?: { param: 'adopt' | 'send' | 'live'; value: string }): Promise<boolean> {
        const reason: ConnectReason = bridgeFailure(err) === 'safari' ? 'safari'
            : err instanceof BridgeStatusBusy ? 'busy'
            : err instanceof Error && /^HTTP (401|403|404)$/.test(err.message) ? 'refused' : await localNetworkReason(err);
        const c = strings.connect;
        const tree = TreeManager.getActiveTreeMetadata();
        const people = Object.values(DataManager.getData().persons).some(p => !p.isPlaceholder);
        // A hand-over (?adopt=) names its tree only at the bridge, never reached here: the open one is not it.
        const handOver = request?.param === 'adopt';
        const texts: Record<ConnectReason, [string, string]> = {
            denied: [c.reasonDenied(appBrowserName(currentAppBrowser())), c.textDenied], prompt: [c.reasonPrompt, c.textPrompt],
            down: [c.reasonDown, c.textDown], unknown: [c.reasonUnknown, c.textUnknown], safari: [c.reasonSafari, c.textSafari],
            refused: [c.reasonRefused, c.textRefused], busy: [c.reasonBusy, c.textBusy],
        };
        const [why, browserText] = texts[reason];
        // A ?live= link on a phone: the research runs on a computer, and a browser of the phone
        // (all of them WebKit on an iPhone) is never the way to it. A touch computer without
        // a phone's browser or size keeps the computer's texts.
        const onPhone = request?.param === 'live' && !researchHere()
            && (reason === 'safari' || isMobile() || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || ''));
        const text = onPhone ? c.textPhoneLive : browserText;
        // The heading too: no browser of the phone is the cause, the computer is the way.
        const heading = onPhone ? c.reasonPhoneLive : why;
        // The way to allow it: open where it is the cause, folded where it may be.
        const how = !onPhone && (reason === 'denied' || reason === 'unknown') ? `
            <details class="connect-how"${reason === 'denied' ? ' open' : ''}>
                <summary>${this.escapeHtml(c.howTitle)}</summary>
                <ol>${(currentAppBrowser() === 'brave' ? c.howBrave : currentAppBrowser() === 'firefox' ? c.howFirefox : c.how).map(t => `<li>${this.escapeHtml(t)}</li>`).join('')}</ol>
            </details>` : '';
        document.getElementById(CONNECT_FAILED_ID)?.remove();
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = CONNECT_FAILED_ID;
        overlay.innerHTML = `
            <div class="modal research-connect-failed" role="dialog" data-dialog-kind="decision" aria-modal="true" aria-labelledby="connect-failed-title" data-reason="${reason}">
                <div class="modal-header">
                    <div class="audit-log-heading">
                        <h2 id="connect-failed-title">${this.escapeHtml(c.title)}</h2>
                        <div class="audit-log-subtitle connect-reason"><span class="connect-dot" aria-hidden="true"></span>${this.escapeHtml(heading)}</div>
                    </div>
                </div>
                <div class="modal-content">
                    <p class="connect-text">${this.escapeHtml(text)}</p>
                    ${how}
                    <p class="connect-nothing">${this.escapeHtml(tree && people && !handOver ? c.nothingChanged(tree.name) : c.nothingChangedEmpty)}</p>
                </div>
                <div class="buttons">
                    <button type="button" class="secondary" data-act="close" data-dismiss>${this.escapeHtml(strings.buttons.close)}</button>
                    <button type="button" class="primary" data-act="${reason === 'safari' ? 'copy' : 'retry'}">${this.escapeHtml(reason === 'safari' ? c.copyLink : c.retry)}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        this.pushDialog(CONNECT_FAILED_ID);
        return new Promise<boolean>((resolve) => {
            let settled = false;
            let watch: PermissionStatus | null = null;
            const finish = (retry: boolean): void => {
                if (settled) return;
                settled = true;
                if (watch) watch.onchange = null;
                this.closeResearchConnectFailed();
                resolve(retry);
            };
            this.researchConnectFailedResolve = () => finish(false);
            overlay.querySelectorAll<HTMLElement>('[data-act]').forEach(el => el.addEventListener('click', () => {
                const act = el.dataset.act;
                if (act === 'retry') finish(true);
                else if (act === 'close') finish(false);
                else if (act === 'copy') {
                    const url = new URL(window.location.href);
                    url.search = '';
                    url.hash = '';
                    if (request) url.searchParams.set(request.param, request.value);
                    void navigator.clipboard.writeText(url.toString()).then(
                        () => this.showToast(c.linkCopied, 5000),
                        () => this.showToast(url.toString(), 10000));
                }
            }));
            // Waiting for the user's answer to the browser, or blocked and changed in its settings:
            // once allowed, connect by itself — no reload (which used to lose ?adopt=).
            if (reason === 'prompt' || reason === 'denied') {
                void localNetworkStatus().then(st => {
                    if (!st || settled) return;
                    watch = st;
                    st.onchange = () => { if (st.state === 'granted') finish(true); };
                });
            }
            overlay.querySelector<HTMLElement>('.primary')?.focus();
        });
    },

    /** Escape on the dialog = Close. */
    cancelResearchConnectFailed(): void {
        const resolve = this.researchConnectFailedResolve;
        if (resolve) resolve();
        else this.closeResearchConnectFailed();
    },

    closeResearchConnectFailed(): void {
        this.researchConnectFailedResolve = null;
        document.getElementById(CONNECT_FAILED_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== CONNECT_FAILED_ID);
    },

    async offerManualImport(message: string): Promise<void> {
        // Safari blocks the local connection for good: say so and point to
        // the ways that work there (another browser, or drag the file in).
        const safari = typeof navigator !== 'undefined' && isSafariBrowser(navigator.userAgent || '');
        if (safari) message = strings.research.safariBlocked;
        const pick = await this.showConfirm(message, strings.research.fetchFailedTitle, {
            ok: strings.research.importManually,
            cancel: strings.research.close,
        });
        if (pick) this.startGedcomImportPlain();
    },

    // ==================== THE SHARED FLOW ====================

    /**
     * GEDCOM text from outside. A Strom Research file opens its research
     * tree; any other GEDCOM goes to the normal import dialog.
     */
    async openGedcomText(source: string | HeldText, opts: { afterSend?: TreeId; plainAsk?: boolean; takeSame?: boolean; onlyCut?: boolean;
        /** The images the research's file names by their hash, resolved (readResearchTreeFile). */
        images?: ReadonlyMap<string, string>;
        /** The file came with the tree's own files (spec 108 §5). */
        appMedia?: boolean;
        /** Images the research's file names that come after the tree (spec 116): stand-ins until then. */
        pendingImages?: { refs: ReadonlyMap<string, ImageRef>; url: string };
        /** A local file (dropped, opened from the system): its name and fingerprint for the import guide. */
        file?: { name: string; sha: string; at: string };
        /** Dropped on a tree's row in Manage trees (K10.3): the guide's target, back to Manage trees on close. */
        into?: DropInto } = {}): Promise<void> {
        if (DataManager.isViewMode()) {
            this.showToast(strings.research.notInViewMode, 5000);
            return;
        }
        const held = typeof source === 'string' ? { text: source } : source;
        const header = readResearchHeader(held.text);
        let result;
        try {
            const from = { ...(opts.images ? { images: opts.images } : {}), ...(opts.pendingImages ? { pendingImages: opts.pendingImages.refs } : {}) };
            if (typeof source !== 'string' && countGedcomPersons(held.text) >= LOAD_IN_PARTS_FROM) {
                // A large one in parts, each stage let go before the next: the text before the conversion, all of it
                // before the tree is made, copied and drawn (spec 160 E3).
                const sliced = { sliceMs: LIVE_SLICE_MS };
                const reading = parseGedcomSteps(held.text);
                held.text = '';
                result = await runInParts(convertToStromSteps(await runInParts(reading, sliced), from), sliced);
            } else result = convertToStrom(parseGedcom(held.text), from);
            held.text = '';
        } catch (err) {
            console.error('GEDCOM parse error:', err);
            await this.showAlert(strings.gedcom.parseError, 'error');
            return;
        }
        // Dropped on a tree's row: Manage trees gives way to what the file opens.
        if (opts.into) this.closeTreeManagerDialog();
        // A protected file (spec 151 §13, B6), even the research's own: never a
        // research tree to open or update, only the import guide (a new tree first).
        if (!header.isStromResearch || header.protected) {
            // The same way as Import → GEDCOM: the import guide, the file's summary in its step 1.
            this.importFromTreeManager = false;
            this.importToCurrentTree = false;
            this.gedcomResult = result;
            this.gedcomFileInfo = opts.file ?? null;
            this.gedcomRawBuffer = null;
            this.gedcomDecoding = null;
            this.gedcomImportImages = null;
            this.openGedcomGuide(!!opts.into, opts.into?.target);
            return;
        }
        if (!await this.ensureLocalUnlocked()) return;
        await this.applyResearch(result.data, { ...header, ...(opts.appMedia ? { appMedia: true as const } : {}) }, { ...(opts.afterSend ? { afterSend: opts.afterSend } : {}), ...(opts.plainAsk ? { plainAsk: true } : {}),
            ...(opts.takeSame ? { takeSame: true } : {}), ...(opts.onlyCut ? { onlyCut: true } : {}), ...(opts.pendingImages ? { pendingImages: opts.pendingImages } : {}) });
    },

    /**
     * The research's version (`data` as read, `research` as it came) is the
     * open tree `treeId` as it is and its base unchanged — its head moved on
     * by a write that left the tree alone (the family's material), or not
     * moved at all (nothing new): its head is taken, and its order of people
     * (the first person) when it is another one; nothing loaded, no backup, said briefly. False when anything would change (the usual load
     * then asks).
     */
    researchTakeSameVersion(treeId: TreeId, previous: StromData, data: StromData, research: StromData, source: ResearchSource,
        head: string, includeImages: boolean, knowsTitles: boolean): boolean {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!head || !link || !source.treeId || DataManager.getCurrentTreeId() !== treeId) return false;
        const incoming = includeImages ? data : stripMedia(data);
        const carry = carryOverMedia(stabilizeIds(incoming, previous), previous, includeImages ? researchMediaBaseOf(treeId, source) : undefined);
        const kept = carry.data;
        const stable = this.researchKeepsLoneFamilies(source.treeId) ? kept : carryOverUnknownPartners(kept, previous);
        // Another order of people alone (another first person there) is no change to ask about: it is taken (1225).
        const ordered = personsInOrderOf(previous, stable);
        if (contentFingerprint(stable) !== contentFingerprint(ordered ? { ...previous, persons: ordered } : previous)) return false;
        // Lists or saved views of its own (an agent's list, spec 190 §4): a version to load.
        if (appItemsChanged(stable, previous)) return false;
        // Whom something came from said otherwise (spec 201 U9; a result accepted or taken back): the fingerprint does not know it.
        if (handedFromDiffers(stable, previous)) return false;
        // A file added or taken off there (or a house named) with nothing else changed: a version to load too.
        // (The files still in the research only, or on their way, are the tree's too.)
        const whole = source.appMedia && includeImages ? this.researchTreeWithWaiting(treeId, previous) : previous;
        if (source.appMedia && includeImages && researchFilesChanged(stabilizeIds(data, previous), whole, researchMediaBaseOf(treeId, source), researchAutoState(treeId).filesTold)) return false;
        // One taken off here that the research still holds, told as not taken: its version brings it back (1223).
        if (source.appMedia && includeImages && filesNotTaken(researchAutoState(treeId).filesLeft) && researchHoldsMoreFiles(stabilizeIds(data, previous), whole)) return false;
        const { base, titlesIn } = researchTitlesBase(stable, research, knowsTitles, link.titlesIn);
        // (The tie's fingerprint is of the order the tree had until now.)
        const asBefore = ordered ? { ...base, persons: personsInOrderOf(base, previous) ?? base.persons } : base;
        if (fingerprintLike(asBefore, link.fingerprint) !== link.fingerprint) return false;
        const reordered = !!ordered && DataManager.takePersonOrder(treeId, stable);
        if (ordered && !reordered) return false;
        TreeManager.patchResearchLink(treeId, {
            head, syncedAt: new Date().toISOString(), titlesIn,
            ...(reordered ? { fingerprint: contentFingerprint(base) } : {}),
            ...(source.mode === 'archive' ? { mode: 'archive' as const } : {}),
        });
        if (reordered) this.researchKeepCopy(treeId, base);
        // The tree stays as it is: what of its files the research was not told yet is still due.
        if (source.appMedia && includeImages) noteResearchMediaReturn(treeId, source.treeId, data, carry.carried, researchAutoState(treeId).filesTold ?? {});
        else if (treeAsksAppMedia(this.researchStatusOf(source.treeId)?.features, includeImages)) this.researchMediaMissed(treeId, source.treeId);
        this.refreshResearchSyncUi();
        this.showToast(strings.sync.stateInSync, 4000, { yieldsTo: 'handover' });
        return true;
    },

    /**
     * Put a research into the right tree: create it the first time, update it
     * afterwards (asking when the user changed it in the app), switch to it.
     * Returns the tree, or null when the user cancelled.
     * `force`: the caller showed what the load changes, or it changes only
     * what a decision of a conflict brings (conflict-decide-ui.ts): loaded
     * over the tree (a backup first), nothing asked.
     * `noDialog`: following that opening the tree started (spec 011): loaded
     * only over a tree that is the research's version or holds nothing it
     * lacks; anything that would ask leaves the tree as it is (null), and
     * the load says nothing.
     */
    async applyResearch(data: StromData, source: ResearchSource, opts: ApplyResearchOpts): Promise<TreeId | null> {
        // The tree stands still under the load: images on their way go in with the version, or after it.
        const photos = holdImageWrites();
        try {
            return await this.applyResearchHeld(data, source, opts, photos, 0, null);
        } finally {
            photos.release();
            if (source.treeId) TreeManager.arrivalEnded(source.treeId);
        }
    },

    /** The research's version has nobody in it while the tree here has people: nothing of it is ever put over the tree. */
    researchVersionEmptied(treeId: TreeId, version: StromData): boolean {
        if (hasPeople(version)) return false;
        const open = DataManager.getDataFor(treeId);
        return open && !DataManager.isLocked() ? hasPeople(open) : (TreeManager.getTreeMetadata(treeId)?.personCount ?? 0) > 0;
    },

    /**
     * applyResearchHeld once more, for a change made meanwhile. The last time the edits wait (as while a version
     * downloads). `answer`: what the person said already; asked again only when a person edited the tree since.
     */
    async applyResearchAgain(data: StromData, source: ResearchSource, opts: ApplyResearchOpts, photos: ImageWritesHold, tries: number, answer: LoadAnswer | null): Promise<TreeId | null> {
        if (tries > LOAD_TRIES) {
            // Edited even so: never loaded over it, and never tried for ever.
            if (!opts.noDialog) this.showToast(`${strings.busy.loadFailed} ${strings.busy.treeUnchanged}`, 6000);
            return null;
        }
        const free = tries === LOAD_TRIES ? TreeEditLock.hold('load') : null;
        try {
            return await this.applyResearchHeld(data, source, opts, photos, tries, answer);
        } finally {
            free?.();
        }
    },

    /** applyResearch with the writes of images held by `photos`; `tries`: how many times it began anew for a change made meanwhile; `answer`: what was said before. */
    async applyResearchHeld(data: StromData, source: ResearchSource, opts: ApplyResearchOpts, photos: ImageWritesHold, tries: number, answer: LoadAnswer | null): Promise<TreeId | null> {
        const name = source.name || strings.research.defaultName;
        const dateLabel = researchDateLabel(source.date, source.asOf);
        // A tree on its way there and not tied yet: its version came (the research is done), tied first — never a second tree.
        const sent = source.treeId && tries === 0 ? TreeManager.findTreeByPendingAdopt({ research: source.treeId }) : null;
        if (sent && !TreeManager.findTreeByResearchId(source.treeId!)) {
            if (!hasPeople(data) || TreeManager.isTreeUnreadable(sent.id)) return null;
            await this.tiePendingAdopt(sent.id, source.treeId!, data, opts.head || source.head || null);
        }
        const existing = source.treeId ? TreeManager.findTreeByResearchId(source.treeId) : null;

        let previous: StromData | null = null;
        let includeImages = SettingsManager.isImportImages();
        let action = decideResearchOpen(null, null);
        let asCopy = false;
        let holdsSent = false;
        // "Load the research version?" with the values it overwrites (asked at every load the user asks for).
        let askLoad = false;
        /** The research's version as it came, before the titles it never got were kept (B18-1). */
        const research = data;
        /** That version without the notes of sources edited here and not sent: a new copy, or loading without the changes here. */
        let plain = data;
        const features = source.treeId ? this.researchStatusOf(source.treeId)?.features : null;
        const knowsTitles = !!features?.includes(TITLES_FEATURE);
        /** Media the archive gave at its last return with them (spec 108 §5): those it took away since are not kept. */
        const mediaBase = researchMediaBaseOf(existing?.id, source);
        /** Media of the app's own kept over the archive's (none for a new tree). */
        let carried = 0;
        if (opts.noDialog && (!existing || TreeManager.isTreeUnreadable(existing.id))) return null;
        // The first load of this research ended before its tree was stored (a phone out of memory, 0102): it is made
        // again in its place, nothing asked — there is nothing of the tree to go.
        const broken = !!existing && hasPeople(data) && await TreeManager.firstLoadBroken(existing.id);
        if (opts.onlyCut && !broken) return null;
        // A version with nobody in it never replaces a tree with people, whatever brought it and whoever asked:
        // the research is still writing it, or its writing failed.
        if (existing && this.researchVersionEmptied(existing.id, data)) {
            if (!opts.quiet && !opts.noDialog) this.showToast(`${strings.research.versionEmpty} ${strings.busy.treeUnchanged}`, 6000);
            return null;
        }
        // Tied without the research's numbers: they come first, so the images and notes here find their people.
        if (existing?.research?.awaitingIds && !TreeManager.isTreeUnreadable(existing.id)) await this.researchNumberByVersion(existing.id, data);
        // A phone lets the page go between the parts of the load (spec 160 K6.1). What was written meanwhile (there, or
        // anywhere while a question stands) is looked at like what was before: the load begins anew with it
        // (`editedMeanwhile`), never over it.
        // So does a computer with a tree of thousands of people: no part of its load holds the page (0101).
        const large = Object.keys(data.persons).length >= LOAD_IN_PARTS_FROM;
        const phone = this.liveOnPhone() || large;
        // The reading of the file ends just before: its last part and the first one here are two.
        if (large) await paintPause();
        const breathe = pauseWhenLong(LIVE_SLICE_MS);
        /** A computation run in parts there, else at once. */
        const inSteps = async <T>(steps: Generator<unknown, T, void>): Promise<T> =>
            phone ? runInParts(steps, { sliceMs: LIVE_SLICE_MS }) : runToEnd(steps);
        /** The version with the ids of the tree here (stabilizeIds), worked out once for each pair. */
        let settledAs: { data: StromData; over: StromData; out: StromData } | null = null;
        const settled = async (version: StromData, over: StromData): Promise<StromData> => {
            if (settledAs?.data !== version || settledAs.over !== over) settledAs = { data: version, over, out: await inSteps(stabilizeIdsSteps(version, over)) };
            return settledAs.out;
        };
        // Images that came by themselves are no edit; while a question stands they go on into the tree.
        let openRev = existing && DataManager.getCurrentTreeId() === existing.id ? DataManager.getEditRevision() : null;
        const editedMeanwhile = (): boolean => openRev !== null && DataManager.getCurrentTreeId() === existing?.id && DataManager.getEditRevision() !== openRev;
        // One "Load" is one answer: begun anew for what the app itself wrote meanwhile (a house's portrait), the same
        // answer goes on; a person's edit since is a new question.
        let hand = DataManager.getHandRevision();
        const said = answer && openRev !== null && answer.hand === hand ? answer : null;
        let agreed: LoadAnswer | null = said;
        /** The tree was opened for its question: what is written into it from now on counts too. */
        const nowOpen = (): void => { openRev = DataManager.getEditRevision(); hand = DataManager.getHandRevision(); };
        const asked = async <T>(question: () => Promise<T>): Promise<T> => {
            photos.release();
            try {
                return await question();
            } finally {
                photos.again();
            }
        };
        if (existing && !broken) {
            const unreadable = TreeManager.isTreeUnreadable(existing.id);
            previous = unreadable ? null : await readTree(existing.id);
            if (phone) await breathe();
            if (previous) {
                // Titles a research that does not know them dropped stay (T07), and so do those a research that
                // knows them never got (B18-1): never asked about, never lost. The surname after marriage
                // likewise, from a research that does not keep a name's kind, and the surname-variant groups
                // from a version that carries none.
                plain = keepTreeOwn(data, previous, features, researchHasTitles(existing.research, features));
                // A source's note edited here and not sent yet stays too (no dialog of a load names it), until it is sent.
                data = keepSourceNotes(plain, previous, await this.researchNotesBase(existing.id, previous));
            }
            if (phone) await breathe();
            const linkFp = existing.research?.fingerprint;
            action = decideResearchOpen(existing.research, !previous ? null
                : phone && linkFp && isCurrentFingerprint(linkFp) ? await runInParts(contentFingerprintSteps(previous), { sliceMs: LIVE_SLICE_MS })
                : fingerprintLike(previous, linkFp));
            // The app's images stay (carryOverMedia); those of people or sources
            // the research dropped would go — never without asking, even over a
            // tree unchanged since.
            const changed = action === 'ask';
            const lost = previous ? (await inSteps(carryOverMediaSteps(await settled(data, previous), previous, mediaBase))).lost : 0;
            if (lost > 0) action = 'ask';
            if (phone) await breathe();
            // Only what the fingerprint does not count was changed here (a file's title, a house's name, a list) and the
            // research was not told: its version may say it otherwise, so it is asked as for any other change. (The very
            // same tree under a new head is only taken: nothing here goes.)
            const untold = !changed && !!previous && !!existing.research && !opts.force && opts.afterSend !== existing.id
                && researchSendMode(existing.research) !== 'off' && this.researchSyncCapable(existing.research.id)
                && (this.researchUntold(existing.id, existing.research, previous, true) || this.researchRemovalsWaiting(existing.id, existing.research, previous) > 0);
            if (untold && lost === 0 && opts.takeSame && !opts.quiet && source.treeId
                && this.researchTakeSameVersion(existing.id, previous!, data, research, source, opts.head || source.head || '', includeImages, knowsTitles)) return existing.id;
            const edited = changed || untold;
            if (untold) action = 'ask';
            if (phone) await breathe();
            // Nothing here the research lacks: the last send was written there and
            // the tree has not changed since — its newer version holds it all.
            const sent = existing.research?.sent;
            const sentIsTree = !untold && !!previous && !!sent && await inSteps(contentFingerprintSteps(previous)) === sent.fingerprint;
            // …unless a conflict still open there is about a value the user has here: theirs would go (finding 37).
            const takeovers = previous ? conflictTakeovers(previous, await settled(data, previous)) : [];
            const takesOver = takeovers.length > 0;
            // Just written ("Send, then load"), and its version holds the research's values over open conflicts:
            // not loaded and nothing asked (finding 37) — the conflict stays in sight, read from that version.
            if (opts.afterSend === existing.id && takesOver && previous && !opts.force) {
                patchResearchAutoState(existing.id, { held: heldConflicts(previous, await settled(data, previous), existing.research?.head ?? '', opts.head || source.head || '') });
                this.refreshResearchSyncUi();
                TreeRenderer.render();
                return null;
            }
            const holdsChanges = edited && lost === 0 && sentIsTree && researchSendVouches(sent) && !takesOver;
            // The tree is what was sent and written, but the research did not take it all (nothing
            // written, a conflict left): asked plainly — "send first" would send nothing new (findings 29, 35).
            // (Waiting in its inbox, or taken back: "send, then load" still means something.)
            const plainAsk = !!opts.plainAsk || (sentIsTree && sent?.state === 'written' && (!researchSendVouches(sent) || takesOver));
            // Nothing asked: changes here the research lacks, or images it would drop, keep the tree as it is.
            if (opts.noDialog && action === 'ask' && !holdsChanges) return null;
            // The question is about that tree: show it behind the dialog, never
            // whichever tree was open (the user must see what they decide on).
            if (action === 'ask' && previous && !unreadable && !holdsChanges && !opts.force && DataManager.getCurrentTreeId() !== existing.id) {
                if (existing.isHidden) TreeManager.setTreeVisibility(existing.id, false);
                await this.switchToTree(existing.id, { follow: false });
                if (DataManager.getCurrentTreeId() !== existing.id) return null;
                nowOpen();
            }
            if (unreadable || !previous) {
                // Cannot be read with this session's key: never overwrite it.
                asCopy = true;
            } else if (opts.force) {
                // Asked already, or nothing to ask (a decision's load): over the tree.
            } else if (said) {
                // Answered already, and no person changed the tree since: as said then.
                if (said.plain) data = plain;
                includeImages = said.images;
                holdsSent = holdsChanges;
            } else if (holdsChanges) {
                // Nothing here the research lacks (a backup is still kept below): what it overwrites shown first.
                holdsSent = true;
                askLoad = true;
            } else if (edited && existing.research && researchSendMode(existing.research) === 'off' && !plainAsk) {
                // Only loading from the research: these values go — said in the load dialog, never "send first".
                askLoad = true;
            } else if (edited && existing.research && !plainAsk && this.researchSyncCapable(existing.research.id)) {
                // (plainAsk: a copy that cannot send yet — "send first" would only come back here.)
                // A research that tells what it has: send first, or decide knowing it.
                // "The research has a newer version" only when it has (not a ?live= with the same head, N61-4).
                const incoming = opts.head || source.head || '';
                const newer = !incoming || incoming !== (existing.research.head ?? '');
                const choice = await asked(() => this.showResearchUpdateConflict(existing.id, existing.name, data, includeImages, newer, mediaBase));
                if (choice === null) return null;
                if (choice === 'sendThenLoad') {
                    const live = opts.live;
                    if (live) {
                        // Starting to follow live: sent and its version loaded (no preview — the choice was
                        // made here), then following starts — on a tree that is the research's version now,
                        // nothing is asked again (R3 of the N1 round, of beta.56). A write left with conflicts
                        // or not loaded: the tree stays as it is, the research menu tells what is next.
                        void this.researchSendTree(existing.id, { thenLoad: true }).then(() => {
                            const link = TreeManager.getTreeMetadata(existing.id)?.research;
                            if (link && DataManager.getCurrentTreeId() === existing.id
                                && this.researchSyncFingerprints(existing.id, link).matchesBase) void this.startLiveFollow(live);
                        });
                        return null;
                    }
                    // That tree, named — never the one that happens to be open.
                    void this.researchSendTree(existing.id, { thenLoad: true });
                    return null;
                }
                asCopy = choice === 'copy';
                // Loaded without the changes here, as chosen: the notes too.
                data = plain;
                if (incomingImageBytes(data) > 0) includeImages = this.choiceCheckboxChecked;
                agreed = { hand, images: includeImages, plain: true };
            } else if (action === 'ask') {
                const backup = TreeManager.isAutoBackupEnabled(existing.id);
                const ownMedia = countImages(previous);
                // What was deleted here and the research keeps or still asks about: named, it comes back with the load.
                const kept = edited && DataManager.getCurrentTreeId() === existing.id ? stabilizeIds(plain, previous) : null;
                const message = edited
                    ? [strings.research.editedMessage(existing.name, backup),
                        // Values the user has where a conflict is open there: said, by name (finding 37).
                        takesOver ? strings.research.conflictTakeover(takeovers.map(id => {
                            const p = previous!.persons[id];
                            return p ? shownNameOrEmpty(p) : '';
                        }).filter(Boolean).slice(0, 5).join(', ')) : '',
                        lost > 0 ? strings.research.mediaLost(lost)
                            : ownMedia.photos + ownMedia.attachments + ownMedia.excerpts > 0 ? strings.research.mediaKept : '',
                        kept ? returningText(this.researchReturning(kept, previous), kept) : '',
                    ].filter(Boolean).join('\n\n')
                    : strings.research.mediaLostMessage(existing.name, lost, backup);
                const choice = await asked(() => this.showChoice(
                    message,
                    edited ? strings.research.editedTitle : strings.research.mediaLostTitle,
                    [
                        { id: 'update', label: strings.research.update, variant: 'danger' },
                        { id: 'copy', label: strings.research.openCopy },
                    ],
                    incomingImageBytes(data) > 0
                        ? { label: strings.importImages.label, checked: includeImages,
                            detail: strings.importImages.size((incomingImageBytes(data) / (1024 * 1024)).toFixed(1)) }
                        : undefined
                ));
                if (choice === null) return null;
                asCopy = choice === 'copy';
                if (edited) data = plain;
                if (incomingImageBytes(data) > 0) includeImages = this.choiceCheckboxChecked;
                agreed = { hand, images: includeImages, plain: edited };
            } else {
                askLoad = true;
            }
            // Asked when the user asked for the version (not after a hand-over, a send that loads after
            // itself, or following live): each value here it changes or removes, what it adds, the backup.
            // Following live asks too when it would replace changes made here the research lacks (only
            // loading): once, at the start — while it follows, the tree is read-only.
            if (askLoad && previous && !asCopy && !opts.quiet && !opts.afterSend && (!opts.noAsk || (edited && !holdsSent))) {
                // The research's version is this tree as it is (its head moved by a write that left the
                // tree alone — the family's material): nothing to load or to ask; its head is taken.
                if (opts.takeSame && !edited && !holdsSent && source.treeId && this.researchTakeSameVersion(existing.id, previous, data, research, source, opts.head || source.head || '', includeImages, knowsTitles)) {
                    return existing.id;
                }
                if (DataManager.getCurrentTreeId() !== existing.id) {
                    if (existing.isHidden) TreeManager.setTreeVisibility(existing.id, false);
                    await this.switchToTree(existing.id, { follow: false });
                    if (DataManager.getCurrentTreeId() !== existing.id) return null;
                    nowOpen();
                }
                const st = researchAutoState(existing.id);
                const sent = existing.research?.sent;
                const nw = st.notWritten && sent?.state === 'written' && st.notWritten.fingerprint === sent.fingerprint
                    ? st.notWritten.items.length + st.notWritten.unexplained : 0;
                const bytes = incomingImageBytes(data);
                const there = await settled(data, previous);
                const over = previous;
                const load = await asked(() => this.askResearchLoad(existing.name, dateLabel, over, there, {
                    off: researchSendMode(existing.research) === 'off', notWritten: nw,
                    hypotheses: this.researchHypothesisRowsFor(over, data),
                    ...(bytes > 0 ? { images: { label: strings.importImages.label, checked: includeImages, detail: strings.importImages.size((bytes / (1024 * 1024)).toFixed(1)) } } : {}),
                }));
                if (!load) return null;
                asCopy = load.choice === 'copy';
                if (bytes > 0) includeImages = load.images;
                agreed = { hand, images: includeImages, plain: false };
            }
        }
        if (asCopy) data = plain;
        // Images stay out when the user said so (the setting, or the checkbox).
        if (!includeImages) data = stripMedia(data);
        if (opts.taken) opts.taken.images = includeImages;

        const previousTreeId = DataManager.getCurrentTreeId();
        let treeId: TreeId;
        let created = false;
        /** The backup of the tree as it was before the research's version replaced it, and the tie it built on. */
        let backupId: string | null = null;
        let tieBefore: ResearchLinkBefore | undefined;
        /** What the research was not told yet before it (files-told.ts). */
        let toldBefore: FilesTold | undefined;
        /** The images of the file still to come, by their place in the tree as loaded. */
        let waiting: PendingImage[] = [];
        /** Those that came before the tree was replaced (hash → image). */
        let came: ReadonlyMap<string, string> = new Map();
        /** The tree kept as it was ("Open as a new copy"): a copy of the new tree, without research. */
        let copied: TreeId | null = null;
        const baseOf = (loaded: StromData): ReturnType<typeof researchTitlesBase> =>
            researchTitlesBase(withResearchNotes(loaded, data, research), research, knowsTitles, existing?.research?.titlesIn);
        /** The tree's tie to the version just loaded. */
        const tieOf = (t: { fingerprint: string; titlesIn?: ResearchLink['titlesIn'] }): ResearchLink => {
            const head = opts.head || source.head;
            return {
                id: source.treeId!,
                fingerprint: t.fingerprint,
                syncedAt: new Date().toISOString(),
                ...(head ? { head } : {}),
                ...(source.mode === 'archive' ? { mode: 'archive' as const } : {}),
                ...(t.titlesIn ? { titlesIn: t.titlesIn } : {}),
            };
        };
        const agentless = (): boolean => this.researchAgentlessFor(source.treeId!, source.mode === 'archive' ? { mode: 'archive' } : undefined);
        /** On a phone, and of a new tree: the base of the tie worked out ahead in parts, so the tree and its tie change together (spec 160 K6.1). */
        let ahead: (ReturnType<typeof researchTitlesBase> & { of: StromData; fingerprint: string; copy: StromData }) | null = null;
        if (!existing || asCopy || broken) {
            // The new tree takes the updates: the next open of this research
            // updates it. The tree the user changed stays exactly as it is, as a copy without research (one
            // research, one tree: spec 139 K5.1): marked a copy at once, its tie dropped once the new tree has it.
            if (existing?.research && !broken) {
                TreeManager.setResearchLink(existing.id, { ...existing.research, copy: true });
                copied = existing.id;
            }
            const treeName = broken ? existing!.name : existing ? strings.research.copyName(name, formatFlexDate(todayIso())) : name;
            // Everyone comes into the new tree now, or on the research's own date (spec 084 §8).
            // Images still on their way stay out of what is stored: the tree shows at once, they follow (spec 116).
            const out = takePendingImages(data, null, opts.pendingImages?.refs);
            waiting = out.pending;
            const stamped = stampResearchTree(out.data, new Date().toISOString());
            if (source.treeId) {
                // The tie is worked out before the tree is there, so the list never has the tree without it (0102).
                const of = await inSteps(migrateDataSteps(stamped));
                await breathe();
                const tied = baseOf(of);
                ahead = { ...tied, of, fingerprint: await inSteps(contentFingerprintSteps(tied.base)), copy: await inSteps(baseCopySteps(tied.base)) };
                await breathe();
                // Stored meanwhile (another window): that tree stays, and this version is what any newer one is to it.
                if (broken && !await TreeManager.firstLoadBroken(existing!.id)) return this.applyResearchAgain(research, source, opts, photos, tries + 1, null);
                treeId = await DataManager.importAsNewTree(of, treeName, { migrated: true, arrival: {
                    link: tieOf(ahead), agentless: agentless(), pending: waiting, files: !!source.appMedia && includeImages,
                    ...(broken ? { into: existing!.id } : {}) } });
            } else treeId = await DataManager.importAsNewTree(stamped, treeName);
            created = true;
        } else {
            treeId = existing.id;
            if (phone) await breathe();
            if (editedMeanwhile()) return this.applyResearchAgain(research, source, opts, photos, tries + 1, agreed);
            if (existing.isHidden) TreeManager.setTreeVisibility(treeId, false);
            const carry = await inSteps(carryOverMediaSteps(await settled(data, previous!), previous!, includeImages ? mediaBase : undefined));
            carried = carry.carried;
            const kept = carry.data;
            // "Married, the spouse unknown": a research that drops such a family never takes it from here (N1).
            const stable = source.treeId && this.researchKeepsLoneFamilies(source.treeId) ? kept : carryOverUnknownPartners(kept, previous!);
            if (DataManager.getCurrentTreeId() !== treeId) {
                if (!await DataManager.switchTree(treeId)) return null;
                TreeRenderer.restoreFromSession();
            }
            // Images still on their way: a field keeps the image it had until the new one comes (spec 116).
            // Those that came since the file was read go in with it.
            came = imageLoads.cameFor(treeId);
            const out = withCameImages(takePendingImages(stable, previous, opts.pendingImages?.refs), came);
            waiting = out.pending;
            if (phone && source.treeId) {
                const run = <S, T>(steps: Generator<S, T, void>): Promise<T> => runInParts(steps, { sliceMs: LIVE_SLICE_MS });
                await breathe();
                const of = await run(migrateDataSteps(out.data));
                await breathe();
                const tied = baseOf(of);
                await breathe();
                ahead = { ...tied, of, fingerprint: await run(contentFingerprintSteps(tied.base)), copy: await run(baseCopySteps(tied.base)) };
                await breathe();
            }
            // Always a backup first (whatever the setting): the load can be taken back — with the tie it built on.
            backupId = await DataManager.snapshotNow('pre-research-load', { clean: this.researchNothingOwn(treeId) });
            // Another tree is open by now (switched, or this one is gone from the device): never loaded into that one.
            if (phone && DataManager.getCurrentTreeId() !== treeId) return null;
            if (editedMeanwhile()) return this.applyResearchAgain(research, source, opts, photos, tries + 1, agreed);
            const was = TreeManager.getTreeMetadata(treeId)?.research;
            if (was) tieBefore = { head: was.head ?? '', fingerprint: was.fingerprint ?? '', syncedAt: was.syncedAt, ...(was.sent ? { sent: was.sent } : {}) };
            toldBefore = researchAutoState(treeId).filesTold;
            DataManager.loadStromData(ahead?.of ?? out.data, { researchVersion: true, ...(ahead ? { migrated: true } : {}) });
        }

        if (source.treeId) {
            const loaded = DataManager.getCurrentTreeId() === treeId ? DataManager.getData() : data;
            if (ahead && loaded !== ahead.of) ahead = null;
            const { base, titlesIn } = ahead ?? baseOf(loaded);
            TreeManager.arrivalEnded(source.treeId);
            TreeManager.setResearchLink(treeId, tieOf({ fingerprint: ahead?.fingerprint ?? contentFingerprint(base), titlesIn }), { agentless: agentless() });
            if (!titlesIn) TreeManager.patchResearchLink(treeId, { titlesIn: undefined });
            // The load itself counted as an edit (it went through the edit path before the tie moved on): nothing waits now.
            // What it kept of the things deleted here was named in the question; a house's name or a list kept over it is still due.
            patchResearchAutoState(treeId, { edits: undefined, unsentSince: undefined, deletedSaid: undefined, deletedSent: undefined,
                filesTold: toldAfterVersion(treeId, research, previous, loaded, ['house', 'list']) });
            // With the tree's own files and its images taken: the base of the next return (spec 108 §5).
            if (source.appMedia && includeImages) noteResearchMediaReturn(treeId, source.treeId, came.size && !waiting.length ? withArrivedImages(data, came) : data, carried, toldAfterVersion(treeId, research, previous, loaded, ['file', 'text']) ?? {});
            // Asked with them and they did not come (the file with its images in it): its writes only add.
            else if (treeAsksAppMedia(this.researchStatusOf(source.treeId)?.features, includeImages)) this.researchMediaMissed(treeId, source.treeId);
            // Its fingerprint is known already: the panels asking for it do not work it out again.
            if (ahead && base === loaded) this.researchNoteFingerprint(treeId, loaded, ahead.fingerprint);
            this.researchKeepCopy(treeId, base, undefined, ahead?.copy);
            // The merges the load replaced wait for no send any more (K077, keepTreeRecords): their hold goes.
            syncMergeHold(treeId, loaded);
        }
        if (copied) TreeManager.detachAsCopy(copied, { treeId, name: TreeManager.getTreeMetadata(treeId)?.name ?? '' });
        // "Restore the state before loading", offered while the tree is just what was loaded.
        if (backupId && DataManager.getCurrentTreeId() === treeId) {
            patchResearchAutoState(treeId, { loadBackup: { id: backupId, at: new Date().toISOString(), fingerprint: ahead && ahead.base === DataManager.getData() ? ahead.fingerprint : contentFingerprint(DataManager.getData()),
                ...(tieBefore ? { before: tieBefore } : {}), ...(toldBefore ? { told: toldBefore } : {}) } });
        }
        const loadedAfterSend = !created && (holdsSent || (!!opts.afterSend && opts.afterSend === treeId));
        if (waiting.length && opts.pendingImages && DataManager.getCurrentTreeId() === treeId) {
            this.researchLoadImagesLater(treeId, source.treeId, waiting, opts.pendingImages, source.appMedia && includeImages && source.treeId
                ? { researchId: source.treeId, research: data, carried } : null);
        }
        // What the tree is to have from now on: its files, and those still on their way (1222).
        if (source.treeId) {
            const here = DataManager.getCurrentTreeId() === treeId ? DataManager.getData() : null;
            TreeManager.setResearchFiles(treeId, source.appMedia && includeImages ? here : null, waiting);
        }
        // The version is in place: the images go on.
        photos.release();

        const switched = previousTreeId !== treeId;
        if (phone) await breathe();
        this.updateTreeSwitcher();
        this.updateTreeManagerList();
        if (created) TreeRenderer.resetFocusHistory();
        if (phone) await breathe();
        await TreeRenderer.renderAsync();
        if (switched) ZoomPan.centerOnFocusWithContext();
        if (large) await paintPause();
        this.refreshSearch();
        this.updateUrlTreeParam(treeId);

        const stored = DataManager.getData();
        // Count real people only: "?" placeholders (unknown partners) are not
        // part of the research and would inflate the summary.
        const persons = Object.values(stored.persons).filter(p => !p.isPlaceholder).length;
        const families = countFamilies(stored);
        const restore = backupId
            // It works in the toast (A185): "Undoing…", then the state restored with its Undo, or why not.
            ? { action: { label: strings.sync.restoreBeforeLoad, run: () => this.researchRestoreBeforeLoad(treeId, { inToast: true }),
                work: { label: strings.busy.reverting, timeoutMs: Infinity } } } : {};
        // Loaded over the tree: "Research version loaded · Restore the state before loading" (10 s).
        if (opts.noDialog) {
            // Said by the research panel's line (which tree is followed now), never a toast.
        } else if (loadedAfterSend) this.showToast(strings.sync.loadedToast, 10000, restore);
        else if (!opts.quiet) {
            if (created) this.showToast(strings.research.opened(name, persons, families, dateLabel), 6000);
            else if (backupId) this.showToast(strings.sync.loadedToast, 10000, restore);
            else this.showToast(strings.research.updated(name, persons, families, dateLabel), 6000);
        }
        if (large) await paintPause();
        this.refreshResearchSyncUi();
        // The houses' automatic portraits the tree lacks now: their list says nothing new, so no reading of it asks for them.
        this.queueAutoPortraits();
        // Shown links the new version no longer holds: said once (after the load's own notice).
        // Hypotheses asked from this page and now decided in it: said, the waits end (spec 074).
        if (!created) this.researchHypothesesLoaded(treeId);
        if (!created && previous) this.noteViewLinksAfterLoad(treeId, previous);
        // A tree new from the research: its places not on the map, offered once (spec 034 U5 point 7).
        if (created && source.treeId) this.armPlacesOffer(treeId);
        return treeId;
    },

    /**
     * An update over a tree with changes the research does not have (a
     * research that tells what it has). Its bridge runs: send them first (the
     * new version then holds them), open as a copy, or load without them. It
     * does not run: the copy is the advice; overwriting stays possible.
     * `newer`: the research's version is newer than the one the tree builds on.
     * Resolves 'sendThenLoad' | 'update' | 'copy', or null (cancelled).
     */
    async showResearchUpdateConflict(treeId: TreeId, treeName: string, data: StromData, includeImages: boolean, newer = true,
        mediaBase?: ReadonlySet<string> | null): Promise<'sendThenLoad' | 'update' | 'copy' | null> {
        const u = strings.researchUpdate;
        const r = strings.research;
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        const bridgeUp = !!link && await this.researchBridgeReady(link.id);
        const previous = await readTree(treeId);
        // The app's images stay; only those of people or sources the research dropped would go.
        const lost = previous ? carryOverMedia(stabilizeIds(data, previous), previous, mediaBase).lost : 0;
        const own = previous ? countImages(previous) : null;
        const mediaLine = lost > 0 ? r.mediaLost(lost)
            : own && own.photos + own.attachments + own.excerpts > 0 ? r.mediaKept : '';
        const images = incomingImageBytes(data) > 0
            ? { label: strings.importImages.label, checked: includeImages,
                detail: strings.importImages.size((incomingImageBytes(data) / (1024 * 1024)).toFixed(1)) }
            : undefined;
        // Who would lose what (A2): at most five people, then "and N more".
        const names = treeId === DataManager.getCurrentTreeId() ? await this.researchOverwriteNames() : '';
        if (bridgeUp) {
            // Confirmed in the research only while sends wait in its inbox; else written at once (an archive, writing straight).
            const review = !!link && this.researchReviewOn(link.id);
            const message = [u.unsentBody(treeName, review), names, mediaLine].filter(Boolean).join('\n\n');
            // "Only load from the research": sending first is no way out here.
            const sendOff = link?.sendMode === 'off';
            const pick = await this.showChoice(message, u.unsentTitle, [
                { id: 'copy', label: r.openCopy },
                ...(sendOff ? [] : [{ id: 'sendThenLoad', label: strings.sync.sendThenLoad }]),
            ], images, { subtitle: newer ? `${treeName} · ${u.newerSub}` : treeName, aside: { id: 'update', label: u.loadWithout, sub: u.loadWithoutSub } });
            return pick as 'sendThenLoad' | 'update' | 'copy' | null;
        }
        const message = [u.bridgeDownBody(treeName), names, u.bridgeDownAdvice, mediaLine].filter(Boolean).join('\n\n');
        const start = link && this.researchLinkAvailable('open') ? researchSchemeUrl('open', { tree: link.id }, announcedResearchScheme()) : null;
        const pick = await this.showChoice(message, r.editedTitle, [{ id: 'copy', label: r.openCopy }], images, {
            aside: { id: 'update', label: u.overwrite },
            ...(start ? { link: { label: u.startResearch, run: () => this.launchResearchLink(start), research: researchLinkMark('open') !== 'none' } } : {}),
        });
        return pick as 'update' | 'copy' | null;
    },

    // ==================== E. SENDING CHANGES BACK ====================

    /**
     * ?send=: Strom Research asks for the user's changes to one of its trees.
     * The app sends one tree, as a faithful GEDCOM naming the research and
     * the version it came from; the research works out the changes, shows
     * them and writes nothing without the user. The app's data is untouched.
     */
    async sendChangesToResearch(raw: string): Promise<void> {
        const r = strings.research;
        const bridge = parseSendBridge(raw);
        if (!bridge) {
            this.showToast(r.notLocal, 6000);
            return;
        }
        const cancel = (reason: SendCancelReason): void => postCancel(bridge.cancel, reason);
        if (DataManager.isViewMode()) {
            cancel('cancelled');
            this.showToast(r.notInViewMode, 5000);
            return;
        }
        let status: LiveStatus | null = null;
        try {
            status = await this.connectResearchBridge(busy => askWhileBusy(ms => fetchStatus(bridge.status, ms), CONNECT_TIMEOUT_MS, busy));
        } catch (err) {
            console.warn('The research bridge did not answer', err);
            if (await this.showResearchConnectFailed(err, { param: 'send', value: raw })) {
                void this.sendChangesToResearch(raw);
                return;
            }
        }
        if (!status?.treeId) {
            await this.offerResearchGedcom(r.sendUnreachable, null);
            return;
        }
        const researchName = status.name || r.defaultName;
        // Only the research's owner is sent: a copy is a tree without research (spec 139 K5.1).
        const owner = TreeManager.findTreeByResearchId(status.treeId);
        const tree = owner && TreeManager.canSendToResearch(owner.id) ? owner : null;
        if (!tree) {
            cancel('no-tree');
            await this.showAlert(r.sendNoTree(researchName), 'info');
            return;
        }
        const link = tree.research;
        if (!link) { cancel('no-tree'); return; }
        if (!await this.ensureLocalUnlocked()) { cancel('cancelled'); return; }
        const data = TreeManager.isTreeUnreadable(tree.id) ? null : await readTree(tree.id);
        if (!data) {
            cancel('cancelled');
            await this.showAlert(strings.storageSafety.treeLocked, 'warning');
            return;
        }
        // Show the tree being sent behind the dialogs, not whichever was open.
        if (DataManager.getCurrentTreeId() !== tree.id) await this.switchToTree(tree.id, { follow: false });
        const capable = !!status.accepts;
        // Nothing changed since the research sent it (a tree followed live
        // is read-only, so it always lands here).
        if (link.fingerprint && fingerprintLike(data, link.fingerprint) === link.fingerprint) {
            cancel('unchanged');
            if (capable) this.showToast(strings.sync.nothingToast, 4000);
            else await this.showAlert(r.sendNothing(tree.name), 'info');
            return;
        }
        // A research that tells what it has: no question, the same send as
        // "Send changes" in the app (the research shows the changes and asks).
        if (capable) {
            await this.researchSendNow();
            return;
        }
        const ok = await this.showConfirm(r.sendConfirm(tree.name, researchName), r.sendConfirmTitle, { confirmLabel: r.sendButton });
        if (!ok) { cancel('cancelled'); return; }

        // One progress toast from the send to its end (waiting buttons §2.3, A161–A162): the result in it, no alert.
        const b = strings.busy;
        const toast = this.showProgressToast({ title: b.sendTitle }, {});
        const exportGedcom = { label: r.sendExportGedcom, run: () => { void this.downloadResearchGedcom(tree.id); } };
        const releaseLeave = holdLeave('send', tree.id);
        let res: Response;
        try {
            res = await postSync(bridge.sync, gedcomText(await researchGedcomWithImages(data, tree.name, { id: link.id, head: link.head, appTree: tree.id, transcripts: this.researchTranscriptsLink(link).transcripts, deletedSources: deletedSourcesToSend(link), client: deviceClient() }, researchGedcomTitles(status), researchSendsReadings(status), researchSendsSourceFields(status), researchCitationsOut(status))), 120000);
        } catch (err) {
            releaseLeave();
            console.warn('Sending to the research failed', err);
            const timedOut = err instanceof DOMException && err.name === 'AbortError';
            toast.fail(timedOut ? b.errTimeout(120) : r.sendUnreachable, { label: b.retry, run: () => { void this.sendChangesToResearch(raw); } },
                { title: b.sendFailed, more: exportGedcom });
            return;
        }
        releaseLeave();
        let reply = sanitizeSyncReply(null);
        try {
            reply = sanitizeSyncReply(await res.json());
        } catch { /* not JSON: a refusal without a reason */ }
        if (res.ok && reply.ok) {
            // What the research now has of the user's transcripts (Research for this tree).
            TreeManager.patchResearchLink(tree.id, { sentSources: sourceReadings(data) });
            toast.done(r.sent);
        } else toast.fail(r.sendRefused(reply.error), undefined, { more: exportGedcom });
    },

    /** Explain the way back to the research; offer the faithful GEDCOM of the tree. */
    async offerResearchGedcom(message: string, treeId: TreeId | null): Promise<void> {
        const r = strings.research;
        const id = treeId ?? DataManager.getCurrentTreeId();
        const linked = id ? TreeManager.getTreeMetadata(id)?.research : undefined;
        if (!id || !linked) {
            await this.showAlert(message, 'warning');
            return;
        }
        // The faithful file carries everyone's details: an output for oneself (spec 151 §11), said when it has living people.
        const data = id === DataManager.getCurrentTreeId() ? DataManager.getData() : await storedTreeForExport(id).catch(() => null);
        const selfLine = data && countLivingPersons(data) > 0 ? strings.privacy.selfOnly : undefined;
        const pick = await this.showConfirm(message, r.sendHowTitle, { confirmLabel: r.sendExportGedcom, cancel: r.close, ...(selfLine ? { selfLine } : {}) });
        if (pick) await this.downloadResearchGedcom(id);
    },

    /** Tree menu: how to send changes back (the research starts it), or the file. */
    async showSendToResearchHelp(treeId: TreeId): Promise<void> {
        await this.offerResearchGedcom(strings.research.sendHow, treeId);
    },

    // ==================== F. LINKS INTO THE RESEARCH (strom-research://) ====================

    /** The research on this computer handles `action` (announced, not switched off, on a computer). */
    researchLinkAvailable(action: ResearchLinkAction): boolean {
        // View mode (spec 153 §5): no button into the research anywhere (one rule for every "in the research").
        if (DataManager.isBrowse()) return false;
        // The showcase (spec 143 K4.1): its main actions drawn (greyed, they only say why), the rest not.
        if (inShowcase()) return researchShowcaseShown(showcaseActionOfLink(action)) !== 'hide';
        return researchHere() && researchLinksEnabled() && announcedResearchLinks().includes(action);
    },

    /**
     * A link offered in this page: on the computer as researchLinkAvailable, on a paired device when its gateway takes
     * it (`researchDeviceLinkAllows`; activeResearchLink then gives its url, asked first on the device).
     */
    researchLinkHere(action: ResearchLinkAction, p: ResearchLinkMarkParams = {}): boolean {
        return this.researchLinkAvailable(action)
            || (!DataManager.isBrowse() && !inShowcase() && !!researchDeviceState() && researchDeviceLinkAllows(action, p));
    },

    /** Hand a strom-research:// link to the system (the browser asks first). */
    handOverResearchLink(url: string, handoff?: string | null): void {
        // The showcase (spec 143 K4.1): no link leaves it, only why is said.
        if (inShowcase()) {
            showcaseWhy(null, showcaseActionOfUrl(url));
            return;
        }
        // A device of the home network: the agent's link starts through the gateway, never as a link (spec 094 K3.15).
        if (researchDeviceAgentLink(url)) {
            void this.startAgentFromDevice(url);
            return;
        }
        const a = document.createElement('a');
        a.href = handoff ? withHandoff(url, handoff) : url;
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
    },

    /**
     * Open a strom-research:// link: the element that started it (`el`, else the one of the click) says
     * "Opening the research…" until the research proves it took the link, or a sentence after the limit
     * (waiting buttons §3.1, src/ui/research-open-busy.ts). A new version from the research waits as before.
     */
    launchResearchLink(url: string, kind: ResearchLinkKind = 'terminal', el?: HTMLElement | null,
        launch: Omit<OpenBusyOpts, 'agent' | 'relayed'> & Pick<ResearchLinkMarkParams, 'fixPaid'> = {}): Promise<OpenBusyResult> {
        // `fixPaid`: a fix its agent reads again (the link does not say so) — on a device it starts as the agent's work.
        const { fixPaid, ...opts } = launch;
        // The showcase (spec 143 K4.1): nothing opens, the control says why.
        if (inShowcase()) {
            showcaseWhy(el ?? null, showcaseActionOfUrl(url));
            return Promise.resolve('opened');
        }
        if (kind === 'version') {
            this.handOverResearchLink(url);
            this.awaitResearchVersion();
            return Promise.resolve('opened');
        }
        // A window of its own (no bridge here): the main window builds the link for its tree and hands it over, its
        // bridge proving it (no false "did not open" here); the element's state a moment, the main window stays where it is.
        const main = isBridgelessWindow() ? satResearchForward() : null;
        const relayed = main?.mainOpen() ? researchLinkActionOf(url) : null;
        if (main && relayed) {
            const args = { ...relayed, ...(kind === 'agent' ? { kind: 'agent' as const } : {}) };
            return openResearchBusy(el ?? null, url, { ...opts, agent: kind === 'agent', relayed: true }, {
                handOver: () => main.run('research-link', args, false),
                ask: async () => null,
                statusNow: () => null,
                bridgeDown: () => false,
            });
        }
        // A device of the home network: the agent's work starts through the gateway (device/agent), its own
        // confirmation and state (device-agent-ui.ts); the computer opens the link as before.
        if (researchDeviceAgentLink(url, fixPaid ? { fixPaid } : {})) {
            return this.startAgentFromDevice(url, { from: el ?? null, ...(opts.quiet ? { quiet: true } : {}), ...(fixPaid ? { sheet: { paid: true } } : {}) })
                .then(r => r === 'busy' ? 'busy' : 'opened');
        }
        return openResearchBusy(el ?? null, url, { agent: kind === 'agent', ...opts }, {
            handOver: (link, handoff) => this.handOverResearchLink(link, handoff),
            ask: (id) => this.askResearchBridge(id, OPEN_ASK_TIMEOUT_MS),
            statusNow: (id) => researchStatusNow(id),
            bridgeDown: (id) => researchBridgeDownNow(id),
        });
    },

    /** Listen for a version that reached another tab; announce one that reached this tab. */
    initResearchVersionChannel(arrivedHere: boolean): void {
        if (typeof BroadcastChannel !== 'function') return;
        try {
            versionChannel = new BroadcastChannel(VERSION_CHANNEL);
            versionChannel.onmessage = () => {
                this.settleResearchVersion();
                // The research came back for the tree in another tab: stop waiting here.
                endResearchAdoptWait();
            };
            if (arrivedHere) versionChannel.postMessage('arrived');
        } catch { /* no channel: the wait just ends on its own */ }
    },

    /** "Load new version": a spinner until the research sends ?import-url=, at most 20 s. */
    awaitResearchVersion(): void {
        const r = strings.research;
        if (versionWait) clearTimeout(versionWait);
        // A new wait: the toast of the one before goes, also its "did not answer".
        versionWaitToast?.close();
        const toast = this.showProgressToast({ title: r.awaitingVersion }, {});
        versionWaitToast = toast;
        versionWait = setTimeout(() => {
            versionWait = null;
            toast.fail(r.noAnswer, { label: strings.busy.retry, run: () => {
                const url = this.activeResearchLink('app');
                if (url) this.launchResearchLink(url, 'version');
            } });
        }, VERSION_WAIT_MS);
    },

    /** The version came (or something else was asked for): stop waiting quietly. */
    settleResearchVersion(): void {
        // Its toast goes, also a "did not answer" of a wait over (the version came late).
        versionWaitToast?.close();
        versionWaitToast = null;
        if (!versionWait) return;
        clearTimeout(versionWait);
        versionWait = null;
    },

    /** The active tree's research id, when it is a research tree (the app's own trees and copies of a research's: null). */
    activeResearchId(): string | null {
        if (DataManager.isViewMode()) return null;
        const id = DataManager.getCurrentTreeId();
        // A copy is a tree without research (spec 139 K5.1): no Research menu of the original's research.
        return (id && TreeManager.canSendToResearch(id) ? TreeManager.getTreeMetadata(id)?.research?.id : undefined) ?? null;
    },

    /** A strom-research:// link for the active research tree, or null (not announced, not a research tree, bad id). */
    activeResearchLink(action: ResearchLinkAction, params: Omit<ResearchLinkParams, 'tree'> = {},
        extra: Pick<ResearchLinkMarkParams, 'fixPaid'> = {}): string | null {
        if (!this.researchLinkAvailable(action)) {
            // A device: the agent's links (`agent.start`) and a terminal's links the gateway names (`link.*`), started
            // through the gateway (`extra.fixPaid`: a fix its agent reads again).
            const tree = researchDeviceState() ? this.activeResearchId() : null;
            const url = tree ? researchSchemeUrl(action, { tree, ...params }) : null;
            return url && researchDeviceAgentLink(url, extra) ? url : null;
        }
        const tree = this.activeResearchId();
        return tree ? researchSchemeUrl(action, { tree, ...params }, announcedResearchScheme()) : null;
    },

    /**
     * The link that starts the active research tree's research: the announced
     * one, else — on a computer, the links not switched off — the open link by
     * the last known scheme. The tree came from a research, so it is offered
     * even when no announcement holds now (a bridge that said "none" while
     * starting, updating or ending); the system says so when nothing takes it.
     */
    researchStartUrl(): string | null {
        const announced = this.activeResearchLink('open') ?? this.activeResearchLink('live');
        if (announced) return announced;
        const tree = this.activeResearchId();
        if (!tree || !researchHere() || !researchLinksEnabled()) return null;
        return researchSchemeUrl('open', { tree }, announcedResearchScheme());
    },

    /** The active tree's research is known to be on this computer: it announced its links, or its bridge answered here. */
    researchKnownHere(): boolean {
        if (this.researchAnyAnnounced()) return true;
        const tree = this.activeResearchId();
        return !!tree && !!storedResearchBridge(tree)?.base;
    },

    /** What waits for the user in the active tree's research (null: nothing known, or older than a week). */
    researchWaiting(): ResearchWaitingState | null {
        const treeId = DataManager.getCurrentTreeId();
        if (live && !live.ended && live.treeId === treeId) {
            // An archive (or a research waiting for its agent) has no tasks for the user, live or not.
            return { items: this.activeResearchAgentless() ? [] : live.waiting, at: Date.now(), live: true, update: live.update, ...(live.busy ? { busy: live.busy } : {}), lastIntake: live.lastIntake };
        }
        const researchId = this.activeResearchId();
        const stored = researchId ? storedResearchWaiting(researchId) : null;
        if (!stored) return null;
        // An archive has no tasks for the user (whatever its status or an old list says); its update and last send stay.
        // A research that stopped running here has none either until it runs again ("not running" shows instead).
        const none = this.activeResearchAgentless() || (!!researchId && this.researchBridgeKnownDown(researchId));
        // A newer version only as the bridge says it now: one remembered from an earlier answer may be
        // the very version installed since (the research updated, or not running, or not asked in this page yet).
        const fresh = !!researchId && this.researchBridgeFresh(researchId);
        const { busy, ...rest } = stored;
        // What works there now, likewise only as the bridge says it now.
        return { ...rest, items: none ? [] : stored.items, update: fresh ? stored.update : null, ...(fresh && busy ? { busy } : {}), live: false };
    },

    /** Research menu "Waiting for you": the live panel open at that section, or the last known state. */
    showResearchWaiting(): void {
        waitingFocus = null;
        this.openResearchWaiting();
    },

    /**
     * One person's waiting items (the card's !, the person menu): the panel
     * open with them first and lit, in view; the overview when the panel
     * cannot show them (a phone, the section folded or hidden, the overview
     * open). `why`: none can be answered here, their rows say why.
     */
    showPersonWaiting(items: readonly LiveWaiting[], why = false): void {
        const treeId = DataManager.getCurrentTreeId();
        if (!treeId || items.length === 0) {
            this.showResearchWaiting();
            return;
        }
        waitingFocus = { treeId, ids: new Set(items.map(w => w.id)), why };
        const s = live && !live.ended && live.treeId === treeId ? live : null;
        const phone = window.matchMedia?.('(max-width: 640px)').matches === true;
        if (s && (phone || s.overview || panelSectionHidden('waiting') || panelSectionCollapsed(s, 'waiting'))) {
            this.openWaitingItems(s, items);
            // Asked for by the person: also what stands folded outside the directions (spec 050).
            for (const w of items) if (isOffLine(w)) for (const key of waitingItemOpenKeys(w)) s.waitingView.open.set(key, true);
            this.openResearchOverview({ showWaiting: true });
            const row = document.querySelector<HTMLElement>('#research-overview .research-overview__waiting-item.is-person-focus');
            row?.scrollIntoView({ block: 'nearest' });
            return;
        }
        this.openResearchWaiting();
    },

    /**
     * One person's waiting items where they can be read before anything opens (the card's !, the person menu,
     * the phone's bubble, a satellite's; 1208): the overview's Awaiting action — one item at it (lit, its detail
     * open with its whole text, in view), more narrowed to the person ("Person: … ✕", spec 150 K2.3, its groups
     * unfolded) and lit; the research's terminal only by a row's own button. The overview whenever it can draw the
     * research: while following, while it is open without following (spec 057 §7), or while its bridge answers
     * (it opens; 1209: the ! did nothing with the overview open and not followed). Otherwise (no bridge, a phone,
     * a person without their research record) the panel lit as before (`showPersonWaiting`).
     */
    showPersonWaitingItems(personId: PersonId, items: readonly LiveWaiting[], why = false): void {
        const treeId = DataManager.getCurrentTreeId();
        const s = live && !live.ended && live.treeId === treeId ? live : null;
        const person = DataManager.getPerson(personId);
        const ref = researchPersonRef(person?.refn);
        if (!treeId || !person || items.length === 0 || DataManager.isBrowse() || (items.length > 1 && !ref) || !(s || this.overviewDrawsResearch())) {
            this.showPersonWaiting(items, why);
            return;
        }
        waitingFocus = { treeId, ids: new Set(items.map(w => w.id)), why };
        if (items.length === 1) {
            this.showOverviewWaitingItem(items[0].id);
            return;
        }
        this.openWaitingScope({ kind: 'person', ref: ref!, name: shownName(person) });
        document.querySelector<HTMLElement>('#research-overview .research-overview__waiting-item.is-person-focus')?.scrollIntoView({ block: 'nearest' });
    },

    /**
     * Without following, whether the overview shows the open tree's research with what awaits action: it is open
     * (here or in its own window), or the research's bridge answers (it opens viewed, spec 057 §7; a phone never asks it).
     */
    overviewDrawsResearch(): boolean {
        const treeId = DataManager.getCurrentTreeId();
        if (!treeId) return false;
        if (viewing && viewing.treeId === treeId) return true;
        const rid = this.activeResearchId();
        return !!rid && this.researchBridgeUp(rid);
    },

    /** The panel open at "Waiting for you": at the lit person's first row, else at the heading. */
    openResearchWaiting(): void {
        const treeId = DataManager.getCurrentTreeId();
        if (live && !live.ended && live.treeId === treeId) {
            live.collapsed = false;
            this.renderLivePanel();
        } else {
            const researchId = this.activeResearchId();
            if (!researchId) return;
            if (live) {
                // The ended session's panel makes way for the current state.
                live = null;
            }
            idlePanel = researchId;
            this.renderLivePanel();
        }
        const panel = document.getElementById('live-panel');
        const body = panel?.querySelector<HTMLElement>('.live-panel-body');
        const heading = panel?.querySelector<HTMLElement>('.live-panel-heading-waiting');
        const lit = panel?.querySelector<HTMLElement>('.live-waiting-row.is-person-focus');
        const at = lit ?? heading;
        if (body && at) body.scrollTop = Math.max(0, at.offsetTop - body.offsetTop - 4);
    },

    /** A card's agent badge: the followed research's panel, unfolded. */
    showLiveResearchNow(): void {
        // A window of its own (spec 097 §1–§3): the research the main window follows is followed here by this
        // window's own state (attached, its strip saying so); it has no research panel of its own.
        if (isBridgelessWindow()) {
            const followed = liveSession();
            if (followed && !followed.ended) this.setLiveFollow(true);
            return;
        }
        if (!live || live.ended) return;
        live.collapsed = false;
        this.renderLivePanel();
    },

    /** Close the "Waiting for you" panel shown without following. */
    closeResearchIdlePanel(): void {
        if (!idlePanel) return;
        idlePanel = null;
        waitingFocus = null;
        this.renderLivePanel();
    },

    isResearchIdlePanelOpen(): boolean {
        return idlePanel !== null && !!document.getElementById('live-panel');
    },

    /** The research panel of the open tree without following (never over a research followed now). */
    openResearchIdlePanel(researchId: string): void {
        if (live && !live.ended) return;
        if (this.activeResearchId() !== researchId) return;
        if (live) {
            // The ended session's panel makes way for the current state.
            live = null;
        }
        idlePanel = researchId;
        this.renderLivePanel();
    },

    /**
     * Following that opening a tree started could not begin (its bridge did
     * not answer in time, a change here the research lacks, another research
     * at the address): asked once more for the marks, the tree stays as it is
     * and its research panel says how things are — never a dialog.
     */
    async researchFollowFailed(researchId: string, treeId: TreeId): Promise<void> {
        await this.askResearchBridge(researchId, AUTO_ASK_MS);
        this.refreshResearchSyncUi();
        if (DataManager.getCurrentTreeId() !== treeId || (live && !live.ended)) return;
        this.openResearchIdlePanel(researchId);
    },

    /** "Follow live" in the idle panel: the open tree's research, through its bridge here (else its link). */
    followResearchHere(researchId: string, el?: HTMLElement | null): void {
        void this.startFollowLive('panel', researchId, el);
    },

    /**
     * "Follow live", wherever it is asked (the Research menu, the idle panel,
     * the overview's strip; spec 057 §7.1): the research through its bridge
     * here when this browser knows it (the tree switches to the research's
     * version), else its link (the research starts its bridge and opens
     * ?live= here). One way for all of them.
     *
     * Through the bridge, `el` (the button) shows the state at once (network
     * work, waiting buttons §1) until following is on or a dialog says why
     * not: connecting, then the tree loading; without it (the menu closed) a
     * progress toast does (§2.1). `window`: asked by the overview's own
     * window, which shows the state itself (§11.2) and hears the outcome.
     */
    startFollowLive(origin: 'menu' | 'panel' | 'overview' | 'window', forResearch?: string, el?: HTMLElement | null): Promise<FollowLiveOutcome> {
        const researchId = forResearch ?? this.activeResearchId();
        // The showcase (spec 143 K4.1): its research is a snapshot, nothing to follow (the switch is not drawn there).
        if (!researchId || inShowcase()) return Promise.resolve('none');
        const base = storedResearchBridge(researchId)?.base;
        const key = base ? followKey(base) : null;
        if (base && key) {
            // Starting already (a second click, another place): nothing more is queued.
            if (followStarts.has(key)) return Promise.resolve('busy');
            // From the overview: it stays open, now the followed research's.
            if ((origin === 'overview' || origin === 'window') && viewing) viewing.follow = true;
            const startOpts = { follow: true, from: { followed: null, open: null } };
            if (origin === 'window') return this.followLiveGuarded(base, researchId, startOpts);
            return this.followLiveWithState(base, researchId, startOpts, el ?? null);
        }
        const url = this.activeResearchLink('live');
        if (!url) return Promise.resolve('none');
        void this.launchResearchLink(url);
        return Promise.resolve('link');
    },

    /**
     * Following through a bridge with the state on `el` from the click on (shown at once: the work is the
     * network's): "Connecting to the research…", then "Loading the tree from the research…", until following is
     * on, or gone before a dialog that says why not. Without `el` (or once it is gone) a progress toast says it.
     */
    async followLiveWithState(base: string, researchId: string, startOpts: LiveFollowOpts, el: HTMLElement | null): Promise<FollowLiveOutcome> {
        const started: { outcome?: Promise<FollowLiveOutcome> } = {};
        const target = el ?? document.createElement('span');
        // The browser's question on the local network: a quiet line under the element still seen, else the
        // progress toast's line (its title keeps "Connecting…"); the tree's step takes its place.
        let hintLine: { clear(): void } | null = null;
        const clearHint = (): void => { hintLine?.clear(); hintLine = null; };
        await runBusy(target, (ctl) => new Promise<void>((resolve) => {
            started.outcome = this.followLiveGuarded(base, researchId, startOpts, {
                step: (step) => {
                    if (step !== 'tree') return;
                    clearHint();
                    ctl.step(strings.busy.loadingTree);
                },
                settle: () => { clearHint(); resolve(); },
                hint: (text) => {
                    clearHint();
                    // Drawn anew meanwhile (the overview redraws): the element in its place.
                    const shown = busyShownOn(target);
                    if (shown) hintLine = busyStep(shown, text);
                    else ctl.step(text);
                },
                // The research still puts the tree together: said in the step (its file coming says the tree again).
                building: () => {
                    clearHint();
                    ctl.step(strings.busy.treeBuilding);
                },
            });
            started.outcome.then(() => resolve(), () => resolve());
            // No limit of its own: the start's limits (connecting, the tree's silence) end it and say why (K071).
        }), { label: strings.busy.connectingResearch, atOnce: true, kind: 'tree', timeoutMs: TREE_LOAD_STATE_MS, toastWhenGone: true });
        clearHint();
        return started.outcome ?? 'busy';
    },

    /**
     * Start following through `raw`'s bridge unless a start for it runs already ('busy'); its step said to `ui`
     * and to the overview's own window (its snapshot), `ui.settle` right before a dialog says why it cannot.
     * Resolves once the start ended: following ('on') or not ('off').
     */
    async followLiveGuarded(raw: string, researchId: string, startOpts: LiveFollowOpts,
        ui?: FollowStartUi): Promise<FollowLiveOutcome> {
        const key = followKey(raw);
        if (!key) return 'none';
        if (followStarts.has(key)) return 'busy';
        const step = (s: FollowStartStep): void => {
            followStarts.set(key, { researchId, step: s });
            overviewChanged();
            ui?.step(s);
        };
        step('connect');
        try {
            const hint = ui?.hint ? (text: string): void => ui.hint?.(text) : undefined;
            const building = ui?.building ? (): void => ui.building?.() : undefined;
            await this.startLiveFollow(raw, { ...startOpts, progress: { step, settle: () => ui?.settle(), ...(hint ? { hint } : {}), ...(building ? { building } : {}) } });
        } finally {
            followStarts.delete(key);
            overviewChanged();
        }
        return live && !live.ended && live.bridge.base === key ? 'on' : 'off';
    },

    // ==================== THE OVERVIEW WITHOUT FOLLOWING (spec 057 §7) ====================

    /** Open the overview of the open tree's research without following (false: not a research tree). */
    openOverviewViewing(): boolean {
        const treeId = DataManager.getCurrentTreeId();
        const researchId = this.activeResearchId();
        if (!treeId || !researchId) return false;
        if (!viewing || viewing.treeId !== treeId || viewing.researchId !== researchId) {
            const name = TreeManager.getTreeMetadata(treeId)?.name || strings.research.defaultName;
            viewing = {
                treeId, researchId, kind: 'tree', session: viewingSessionOf(EMPTY_BRIDGE, researchId, treeId, name),
                status: null, refreshedAt: 0, working: null, agentStarted: false, logHead: '', waitingAt: 0,
            };
        }
        this.syncOverviewViewing(false);
        // What the bridge says now (unless it said so seconds ago): the overview follows its answer.
        if (researchReachable()) this.refreshResearchStateSoon();
        return true;
    },

    /** Close the overview opened without following (its record goes; nothing else changes). */
    closeOverviewViewing(): void {
        viewingForWindows = false;
        if (!viewing) return;
        viewing = null;
        resetQueueLists();
        resetDecidedLists();
        onQueueListsChange(null);
    },

    /**
     * The overview open without following takes in what the bridge says now
     * (each answer of the regular ask; a phone never asks): its status, the
     * history when the research moved on, and an agent who began meanwhile.
     * Another tree, or following begun: it goes. `draw`: redraw it.
     */
    syncOverviewViewing(draw = true): void {
        const v = viewing;
        if (!v) return;
        if (DataManager.getCurrentTreeId() !== v.treeId || this.activeResearchId() !== v.researchId || (live && !live.ended)) {
            this.closeOverviewViewing();
            // The panel it hid shows again (and the overview goes with the redraw).
            if (draw) this.renderLivePanel();
            return;
        }
        // The showcase's research never moves (its snapshot): once read, a redraw at each ask says
        // nothing new, and it closed the bubble of a greyed action and took its focus.
        if (inShowcase() && v.kind === 'bridge') return;
        const status = researchReachable() ? this.researchStatusOf(v.researchId) : null;
        const bridge = status ? parseLiveBridge(storedResearchBridge(v.researchId)?.base) : null;
        if (status && bridge && status.treeId === v.researchId) {
            if (status !== v.status) this.takeViewingStatus(v, status, bridge);
        } else {
            this.viewingFromTree(v);
        }
        if (draw) this.renderResearchOverview();
    },

    /** A status of the viewed research: the overview's record follows it (no tree loaded, nothing locked). */
    takeViewingStatus(v: OverviewViewing, status: LiveStatus, bridge: LiveBridgeUrls): void {
        const first = v.kind !== 'bridge' || v.session.bridge.base !== bridge.base;
        if (first) {
            // Drawn from the stored state until now: what was opened or shown there meanwhile stays so.
            const { waitingView, overviewShown } = v.session;
            v.session = Object.assign(viewingSessionOf(bridge, v.researchId, v.treeId, v.session.name), { waitingView, overviewShown });
            v.logHead = '';
            // Pages of the queue read through the bridge redraw the overview when they come.
            resetQueueLists();
            resetDecidedLists();
            onQueueListsChange(() => this.queueListsChanged());
        }
        const s = v.session;
        v.kind = 'bridge';
        v.status = status;
        v.refreshedAt = Date.now();
        if (status.name) s.name = status.name;
        s.head = status.head;
        if (status.headAt) s.headAt = status.headAt;
        s.working = withFamilyPersons(status.working, s.bridge);
        s.features = status.features;
        s.accepts = status.accepts;
        s.waiting = this.withoutConflictAnswers(this.withoutMissingAnswers(s, this.withoutDeletedAnswers(s, this.withoutImportAnswers(this.withoutAsideAnswers(this.withoutBranchAnswers(this.withoutHandoverAnswers(s, this.liveWaitingShown(s, status.waiting))))))));
        // A task new since the overview opened unfolds as it does while following (the first answer is no news).
        const fresh = status.waiting.filter(w => !s.seenWaiting.has(w.id));
        for (const w of fresh) s.seenWaiting.add(w.id);
        if (!first) {
            const freshTodo = todoWaiting(fresh);
            for (const w of freshTodo) s.waitingView.fresh.add(w.id);
            const pref = sectionPrefs().waiting;
            if (freshTodo.length > 0 && (pref === undefined || pref === 'expanded')) this.openWaitingItems(s, freshTodo);
            else for (const w of freshTodo) s.waitingPendingOpen.add(w.id);
        }
        s.queue = status.queue;
        s.queueMore = status.queueMore;
        s.queueCounts = status.queueCounts;
        s.waitingCounts = status.waitingCounts;
        s.handover = status.handover;
        this.handoverStatusRead(s);
        // Tasks to look at again (spec 194 U4): the list read again when its print changes.
        syncReview(s, s.bridge.base, status.review, () => this.renderResearchOverview());
        // A task for the agent seen in the queue and gone from it (spec 173 U4 §3 N3), the overview without following too.
        this.noteAgentTasksQueue(s);
        if (status.queueCounts) noteQueueRev(s.bridge.base, status.queueCounts.rev, status.features);
        s.researches = status.researches;
        s.caps = status.caps;
        s.offLine = status.offLine;
        s.suggest = suggestAfterStatus(s.suggest, status.suggest);
        s.books = status.books;
        s.update = status.update;
        s.busy = status.busy;
        s.runs = status.runs;
        s.runsEnded = status.runsEnded;
        s.limits = status.limits;
        s.agents = status.agents;
        s.work = status.work;
        s.workAt = Date.now();
        s.browser = this.offeredBrowser(s.researchId, status);
        s.spend = status.spend;
        s.lastIntake = status.lastIntake;
        s.recent = status.recent;
        s.directionsRev = status.directionsRev;
        // An agent began while it was open: said in its strip, never followed by itself (§7.3).
        const working = status.working.some(w => !w.paused);
        if (v.working === false && working) v.agentStarted = true;
        if (!working) v.agentStarted = false;
        v.working = working;
        // The research moved on: its history read again (the changes, the last 24 hours).
        if (status.head !== v.logHead) {
            v.logHead = status.head;
            void this.fetchLiveLog(s);
        }
    },

    /** The bridge does not answer (or a phone): the tree and the waiting list said last on this device (≤ 7 days). */
    viewingFromTree(v: OverviewViewing): void {
        if (v.kind === 'bridge') {
            v.session = viewingSessionOf(EMPTY_BRIDGE, v.researchId, v.treeId, v.session.name);
            resetQueueLists();
            resetDecidedLists();
            onQueueListsChange(null);
        }
        v.kind = 'tree';
        v.status = null;
        v.working = null;
        v.agentStarted = false;
        v.logHead = '';
        const stored = this.activeResearchAgentless() ? null : storedResearchWaiting(v.researchId);
        v.session.waiting = waitingWithoutByHand(stored?.items ?? [], byHandHostsOf(v.researchId));
        // The suggested directions said last (spec 183 §7): shown read only, as of when.
        if (stored?.suggest) v.session.suggest = stored.suggest;
        else delete v.session.suggest;
        v.waitingAt = stored?.at ?? 0;
    },

    /** Opening the tree found its bridge answering with nobody at work: an agent there later "has started work". */
    researchNoteIdle(researchId: string): void {
        idleSeen.add(researchId);
    },

    /** The tree's name as the panel's head shows it. */
    liveTreeName(treeId: TreeId, fallback: string): string {
        return TreeManager.getTreeMetadata(treeId)?.name || fallback;
    },

    /**
     * Following began: the panel says which tree is followed now and which stays (or is editable again), and
     * lights its name; following the open tree with nothing else changing says nothing and lights nothing.
     */
    noteLiveFollowStarted(s: LiveSession, from: { followed: TreeId | null; open: TreeId | null }): void {
        clearFollowNote();
        const ref = (id: TreeId | null): FollowTreeRef | null => {
            const meta = id ? TreeManager.getTreeMetadata(id) : null;
            return meta ? { id: meta.id, name: meta.name } : null;
        };
        // The tree open before is named only when it is a research tree (it stays editable beside this one).
        const open = from.open && TreeManager.getTreeMetadata(from.open)?.research ? ref(from.open) : null;
        const notice = followNotice({ tree: { id: s.treeId, name: this.liveTreeName(s.treeId, s.name) }, prevFollowed: ref(from.followed), prevOpen: open });
        if (!notice) return;
        const o = strings.otherResearch;
        followNote = {
            treeId: s.treeId,
            text: notice.kind === 'moved' ? o.followMoved(notice.tree, notice.prev ?? '') : o.followStarted(notice.tree, notice.prev),
            remaining: FOLLOW_NOTICE_MS, since: null, timer: null, said: false,
        };
        runFollowNote();
        litTree = s.treeId;
        litTimer = setTimeout(() => {
            litTimer = null;
            litTree = null;
            document.querySelectorAll('.live-panel-title.is-fresh').forEach(t => t.classList.remove('is-fresh'));
        }, FOLLOW_HIGHLIGHT_MS);
    },

    /**
     * Where a waiting item's main button leads (`waiting-way.ts`): done in the app where it can be, else the
     * research's link to exactly that item; null: nothing leads there, no button (B091: never the research's menu).
     */
    waitingAnswerWay(w: LiveWaiting): WaitingWay | null {
        return waitingWay(w, {
            link: (a) => this.researchLinkAvailable(a),
            approve: () => this.deviceStoryOn(),
            story: (x) => {
                const target = storyWaitingTarget(x);
                return !!target && !!storyWithDraft(target);
            },
            house: (x) => !!x.house && !!this.treeHouseOf(x.house),
            places: () => this.waitingPlacesAccess().canAnswer,
            row: () => {
                const s = liveSession();
                return !!s && !s.ended && this.canExpandLivePanel();
            },
            card: (x) => (x.kind === 'hypothesis' ? !!this.waitingHypothesisPerson(x) : !!this.waitingConflictInTree(x)),
            decide: () => this.researchDecideMode('conflict'),
        });
    },

    /** The item's main button: what its way (waitingAnswerWay) does. */
    answerResearchTask(w: LiveWaiting): void {
        const way = this.waitingAnswerWay(w);
        if (!way) return;
        if (isWaitingLink(way)) {
            const url = this.activeResearchLink(way.link, way.params);
            if (url) this.launchResearchLink(url);
            return;
        }
        if (way === 'compare') {
            const target = storyWaitingTarget(w);
            if (target) this.showStoryCompare(target);
        } else if (way === 'house') this.openHouseStoryWaiting(w);
        else if (way === 'approve') this.openDeviceStoryWaiting(w);
        else if (way === 'places') this.showWaitingPlaces(w.place ?? w.id);
        else if (way === 'row') this.showOverviewWaitingItem(w.id);
        else if (w.kind === 'hypothesis') {
            const personId = this.waitingHypothesisPerson(w);
            if (personId) this.showPersonResearchDialog(personId, { hypo: { id: w.id } });
        } else {
            // A conflict: its card at the person (both choices with the reason), else its row in the overview.
            const at = this.waitingConflictInTree(w);
            if (at) this.showPersonResearchDialog(at.personId, { conflict: researchConflictRef(at.c.id) ?? w.id });
            else this.showOverviewWaitingItem(w.id);
        }
    },

    /** The item's main button stays in the app (1208); a research link opens the research's terminal. */
    researchTaskAnswersInApp(w: LiveWaiting): boolean {
        const way = this.waitingAnswerWay(w);
        return !!way && !isWaitingLink(way);
    },

    /** The item has a main button here. */
    canAnswerResearchWaiting(w: LiveWaiting): boolean {
        return this.waitingAnswerWay(w) !== null;
    },

    /** Tree menu "Send changes to the research": one click when the research handles it, else the way there. */
    async sendTreeToResearch(treeId: TreeId): Promise<void> {
        // A copy is a tree without research: no way to send it there either (spec 139 K5.1).
        if (!TreeManager.canSendToResearch(treeId)) return;
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        const url = link && this.researchLinkAvailable('send') ? researchSchemeUrl('send', { tree: link.id }, announcedResearchScheme()) : null;
        if (url) this.launchResearchLink(url, 'terminal');
        else await this.showSendToResearchHelp(treeId);
    },

    /**
     * The link opening an excerpt of a source at full quality in the
     * research, or null: only crops the research marked (`_STROM_CLIP`) have
     * an original there. `excerpt` is its index among the file's excerpts or
     * the excerpt itself (one loaded from the research).
     */
    excerptResearchUrl(sourceId: string, excerpt: number | SourceExcerpt): string | null {
        if (!this.researchLinkAvailable('excerpt')) return null;
        const treeId = DataManager.getCurrentTreeId();
        const link = treeId ? TreeManager.getTreeMetadata(treeId)?.research : undefined;
        const source = DataManager.getData().sources?.[sourceId];
        const clip = typeof excerpt === 'number' ? source?.excerpts?.[excerpt]?.clip : excerpt.clip;
        if (!link || !source?.refn || !clip) return null;
        return researchSchemeUrl('excerpt', { tree: link.id, source: source.refn, clip }, announcedResearchScheme());
    },

    /** Download the faithful GEDCOM of a research tree (naming its research and version). */
    async downloadResearchGedcom(treeId: TreeId): Promise<void> {
        const meta = TreeManager.getTreeMetadata(treeId);
        if (!meta?.research) return;
        if (!await this.ensureLocalUnlocked()) return;
        // The research reads a file the tree does not name as taken away: all of them are here first (spec 160 K5.5).
        if (await imagesBeforeOutput(strings.photos.out.gedcom, { treeId }) === 'cancelled') return;
        const read = TreeManager.isTreeUnreadable(treeId) ? null : await readTree(treeId);
        const data = read && withFetchedImages(treeId, read);
        if (!data) {
            await this.showAlert(strings.storageSafety.treeLocked, 'warning');
            return;
        }
        const research = { id: meta.research.id, head: meta.research.head, appTree: treeId, transcripts: this.researchTranscriptsLink(meta.research).transcripts, deletedSources: deletedSourcesToSend(meta.research), merged: meta.research.mergedPersons };
        const blob = new Blob((await researchGedcomWithImages(data, meta.name, research, researchGedcomTitles(this.researchStatusOf(meta.research.id)), researchSendsReadings(this.researchStatusOf(meta.research.id)), researchSendsSourceFields(this.researchStatusOf(meta.research.id)), researchCitationsOut(this.researchStatusOf(meta.research.id)), researchMediaOut(this.researchStatusOf(meta.research.id)))).parts, { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${safeFileName(meta.name, 'family-tree')}.ged`;
        a.click();
        URL.revokeObjectURL(url);
        TreeManager.noteFileCopy([treeId]);
    },

    // ==================== D. LIVE BRIDGE ====================

    /**
     * The tree of that research this browser holds, when it is exactly a file
     * its bridge sent with an ETag (`ged.etag`): readable, the tie's base the
     * load gave, the tree unchanged since, its images taken as the setting
     * says now, the tag of the file's `variant` about to be asked (the one
     * with its images by hash and the one with them in it have their own
     * tags; `media`: the one with the tree's own files, spec 108, has its
     * own too). Null otherwise (the file is then asked without a tag).
     */
    async researchHeldFile(researchId: string, variant: TreeImagesVariant = 'data', media = false): Promise<HeldResearchFile | null> {
        const meta = TreeManager.findTreeByResearchId(researchId);
        const link = meta?.research;
        if (!meta || !link?.treeEtag || TreeManager.isTreeUnreadable(meta.id)) return null;
        const data = await readTree(meta.id);
        if (!data) return null;
        const etag = storedTreeEtag(link, fingerprintLike(data, link.fingerprint), SettingsManager.isImportImages(), variant, media);
        if (!etag) return null;
        return { treeId: meta.id, etag, data, head: link.head ?? '', mode: link.mode ?? null };
    },

    /** Keep the tag of the file just loaded into `treeId` with its tie (only that research's, not a copy's), with the file's variant (and whether it had the tree's own files). */
    /**
     * The images of a research's version still on their way into the tree
     * just loaded (spec 116): asked from its bridge in the background, the
     * people shown first, put in as they come (no undo step, no change of the
     * user's). A tree that was in step with the research stays in step;
     * `appMedia`: the base of the tree's own files is noted again with the
     * images that came. Once all came or failed, `o.onDone`.
     */
    researchLoadImagesLater(treeId: TreeId, researchId: string | null | undefined, waiting: readonly PendingImage[], o: { url: string; onDone?(r: { treeId: TreeId; failed: number }): void; history?: 'now' | 'all'; failedBefore?: ReadonlySet<string>; absentBefore?: ReadonlySet<string> },
        appMedia: { researchId: string; research: StromData; carried: number } | null): void {
        if (!imageLoadsWired) {
            imageLoadsWired = true;
            window.addEventListener('strom:tree-switched', () => imageLoads.onTreeSwitch(DataManager.getCurrentTreeId()));
            window.addEventListener(IMAGES_CARRIED_EVENT, e => this.researchPhotosCarried((e as CustomEvent<{ treeId: TreeId }>).detail.treeId));
        }
        // The history from now on takes the images that come (undo, redo never bring the older ones back: I3).
        DataManager.noteImageLoadStart(treeId, o.history);
        // A phone: the tree's fingerprint with a batch in it worked out in parts before the batch goes in (spec 160 K6.1).
        const phone = this.liveOnPhone();
        // A very large tree (spec 160 K5.2): its photos stay in the research, each comes as it is opened.
        const onDemand = this.researchPhotosStay(treeId, researchId, waiting);
        const running = imageLoads.current();
        /** Opened photos on their way as a newer version takes over: still wanted. */
        const opened = onDemand && running?.treeId === treeId ? running.entries().filter(e => e.state === 'pending').map(e => e.key) : [];
        const inParts = <T>(steps: Generator<unknown, T, void>): Promise<T> =>
            runInParts(steps, { sliceMs: LIVE_SLICE_MS, pause: async () => { await paintPause(); await inputRests(LIVE_INPUT_WAIT_MS); } });
        /** The open tree at a revision and its fingerprint; `next`: the one with the batch about to go in, `keys` of it. */
        let known: { data: StromData; rev: number; fp: string; next?: string; keys?: number } | null = null;
        const knownNow = (): typeof known => (known && known.data === DataManager.getData() && known.rev === DataManager.getContentRevision() ? known : null);
        const prepare = async (id: string, fills: readonly ImageFill[]): Promise<void> => {
            const linkFp = TreeManager.getTreeMetadata(id as TreeId)?.research?.fingerprint;
            if (!researchAutoState(id).loadBackup?.fingerprint && !(linkFp && isCurrentFingerprint(linkFp))) return;
            const data = DataManager.getData();
            const rev = DataManager.getContentRevision();
            const fp = knownNow()?.fp ?? await inParts(contentFingerprintSteps(data));
            const filled = withFilledImages(data, fills);
            const next = await inParts(contentFingerprintSteps(filled.data));
            known = { data, rev, fp, next, keys: filled.written.length };
        };
        const q: ImageLoadQueue | null = startImageLoad({
            treeId,
            url: o.url,
            pending: waiting,
            ...(onDemand ? { onDemand: true } : {}),
            ...(o.failedBefore ? { failedBefore: o.failedBefore } : {}),
            ...(o.absentBefore ? { absentBefore: o.absentBefore } : {}),
            // The cards on screen first, then around the focus (K1.6); a pan or a zoom orders them anew (TreeRenderer).
            priority: TreeRenderer.imagePriority(),
            deps: {
                fetch: imageDeps,
                // "Missing" said by a bridge that lost its images (an update of the research): the file made anew first.
                renew: signal => renewTreeImages(treeUrlOfImages(q?.url ?? o.url), treeAsksAppMedia((researchId ? this.researchStatusOf(researchId)?.features : undefined), SettingsManager.isImportImages()), signal),
                currentTreeId: () => DataManager.getCurrentTreeId(),
                ...(phone ? { rest: () => inputRests(LIVE_INPUT_WAIT_MS), prepare } : {}),
                write: (id, fills) => {
                    // Changed since it was prepared: worked out here, as on a computer.
                    const ready = knownNow();
                    const link = TreeManager.getTreeMetadata(id as TreeId)?.research;
                    const linkFp = link?.fingerprint;
                    // Only the fingerprints used, each once (a tree's fingerprint per batch of photos was most of
                    // what the page made while they came, spec 159): the link's in the current format is the content's.
                    const current = !linkFp || isCurrentFingerprint(linkFp);
                    const backupFp = researchAutoState(id).loadBackup?.fingerprint;
                    const before = backupFp || (linkFp && current) ? ready?.fp ?? contentFingerprint(DataManager.getData()) : null;
                    const inStep = !!linkFp && (current ? before : fingerprintLike(DataManager.getData(), linkFp)) === linkFp;
                    const written = DataManager.writeArrivedImages(id as TreeId, fills) ?? [];
                    if (!written.length) return written;
                    const backup = researchAutoState(id).loadBackup;
                    const followBackup = !!before && backup?.fingerprint === before;
                    // Just what the last written send wrote: still so with the images in it.
                    const followSent = !!before && link?.sent?.state === 'written' && link.sent.fingerprint === before;
                    const after = followBackup || followSent || (inStep && current)
                        ? (ready?.next && ready.keys === written.length ? ready.next : contentFingerprint(DataManager.getData())) : null;
                    known = after ? { data: DataManager.getData(), rev: DataManager.getContentRevision(), fp: after } : null;
                    // Images coming are no change: the tree in step with the research stays so, and the load stays undoable.
                    if (inStep && linkFp) {
                        const fingerprint = current ? after! : fingerprintLike(DataManager.getData(), linkFp);
                        // The file it was loaded from stays the one it holds: a reload does not take the tree whole again for an opened photo.
                        const etag = link?.treeEtag?.fingerprint === linkFp ? { treeEtag: { ...link.treeEtag, fingerprint } } : {};
                        TreeManager.patchResearchLink(id as TreeId, { fingerprint, ...etag });
                    }
                    if (followSent) this.researchFollowFingerprint(id as TreeId, before!, after!);
                    // The research's version kept for the changes takes them too: never counted as made here.
                    this.researchCopyTakeImages(id as TreeId, fills, after && (inStep || followSent) ? { from: before!, to: after } : null);
                    if (followBackup && backup) patchResearchAutoState(id, { loadBackup: { ...backup, fingerprint: after! } });
                    if (phone && after) this.researchNoteFingerprint(id as TreeId, DataManager.getData(), after);
                    // No redraw: the cards take the images in place (strom:images-arrived, TreeRenderer.updateCardImages).
                    return written;
                },
                store: id => {
                    this.researchStoreCopyImages(id as TreeId);
                    return DataManager.storeArrivedImages(id as TreeId);
                },
                // Into the pool as they come: the tree holds their references, never their text (spec 159).
                pool: images => poolArrivedImages(images, SettingsManager.isEncryptionEnabled()),
                emit: windowEmit,
                // The images held for the research's next file grow by them (a reload asks no more for them).
                arrived: images => { if (researchId) addHeldImages(researchId, images); },
            },
            onDone: ({ arrived, failed }) => {
                if (DataManager.getCurrentTreeId() !== treeId) return;
                // Photos that stay in the research: the version kept for its changes and the base of its files name them as
                // they are; one that was opened is in both by its write.
                if (onDemand) {
                    if (arrived.size) this.researchSettleImages(treeId);
                    if (appMedia && failed > 0) noteResearchMediaMissed(treeId, appMedia.researchId);
                    o.onDone?.({ treeId, failed });
                    return;
                }
                const link = TreeManager.getTreeMetadata(treeId)?.research;
                // The research's version as kept for its changes: with the images that came.
                const linkFp = link?.fingerprint;
                const inStep = (fp: string): boolean => !!linkFp && fp === linkFp;
                if (linkFp && !(phone && isCurrentFingerprint(linkFp))) {
                    if (inStep(knownNow()?.fp ?? fingerprintLike(DataManager.getData(), linkFp))) this.researchKeepCopy(treeId, DataManager.getData());
                } else if (linkFp) {
                    const data = DataManager.getData();
                    const rev = DataManager.getContentRevision();
                    // An edit or a newer version meanwhile: that one's own copy stands (or the next load's).
                    const same = (): boolean => DataManager.getData() === data && DataManager.getContentRevision() === rev;
                    void (async () => {
                        if (!inStep(knownNow()?.fp ?? await inParts(contentFingerprintSteps(data))) || !same()) return;
                        const copied = await inParts(baseCopySteps(data));
                        if (same()) this.researchKeepCopy(treeId, data, undefined, copied);
                    })();
                }
                this.researchSettleImages(treeId);
                if (appMedia) {
                    patchResearchAutoState(treeId, { mediaBase: { research: appMedia.researchId,
                        keys: researchMediaKeys(withArrivedImages(appMedia.research, arrived)).slice(0, MEDIA_BASE_MAX) } });
                    // The tree lacks files the archive holds: its writes only add until they came (spec 108). The images
                    // not had are said by the photos' notice with Try again (spec 116 §7, src/ui/image-load-chip.ts).
                    if (failed > 0) noteResearchMediaMissed(treeId, appMedia.researchId);
                    else if (researchAutoState(treeId).mediaMissed?.toLowerCase() === appMedia.researchId.toLowerCase()) {
                        // A Try again brought them all: the tree holds the archive's files again.
                        patchResearchAutoState(treeId, { mediaMissed: undefined });
                        mediaRetryDone(treeId);
                    }
                }
                o.onDone?.({ treeId, failed });
            },
        });
        // Noted with the tree at once: a page closed before they came asks for them at the next connect (I1).
        if (q) TreeManager.setPendingImages(treeId, q.notes(!SettingsManager.isEncryptionEnabled()));
        if (!q || !onDemand) {
            setRemoteThumbSource(null);
            return;
        }
        setRemoteThumbSource({
            url: () => (imageLoads.current() === q ? q.url : ''),
            deps: imageDeps,
            refOf: sha => { const s = q.stateOfSha(sha); return s && s.state !== 'loaded' ? s.entry.ref : null; },
            renew: async () => !await q.renewFile(),
        });
        if (opened.length) q.want(opened);
        refillRemoteThumbs();
        TreeRenderer.updateCardImages();
    },

    /** Do the photos of the open tree stay in its research (`waiting`: those it lacks)? */
    researchPhotosStay(treeId: TreeId, researchId: string | null | undefined, waiting: readonly PendingImage[]): boolean {
        const { photos, attachments, excerpts, bytes } = countImages(withWaitingImages(DataManager.getData(), waiting));
        const phone = this.liveOnPhone();
        // The houses' portraits still to come count too (0101): on a phone they alone can be too many.
        const more = phone ? this.housePortraitsToCome() : { count: 0, bytes: 0 };
        return photosStayInResearch({ count: photos + attachments + excerpts + more.count, bytes: bytes + more.bytes, phone,
            features: researchId ? this.researchStatusOf(researchId)?.features : null,
            encrypted: SettingsManager.isEncryptionEnabled(), keepAll: !!TreeManager.getTreeMetadata(treeId)?.keepAllPhotos });
    },

    /**
     * The open tree is one whose photos stay in the research and the research
     * was not reached yet: its places show the small pictures kept here (spec
     * 160 K5.4). Nothing is asked; the research's answer goes on from here
     * (researchPhotosReached).
     */
    researchShowRemotePhotos(): void {
        const treeId = DataManager.getCurrentTreeId();
        const meta = treeId ? TreeManager.getTreeMetadata(treeId) : null;
        if (!treeId || !meta?.research || !meta.pendingImages || imageLoads.current()?.treeId === treeId) return;
        const waiting = pendingFromNotes(DataManager.getData(), meta.pendingImages);
        if (!waiting.length || !this.researchPhotosStay(treeId, meta.research.id, waiting)) return;
        this.researchLoadImagesLater(treeId, meta.research.id, waiting, { url: '', history: 'all' }, null);
    },

    /** After a merge, a backup or an undo: the photos that stay in the research shown again, asked there when it is known. */
    researchPhotosCarried(treeId: TreeId): void {
        const researchId = TreeManager.getTreeMetadata(treeId)?.research?.id;
        if (DataManager.getCurrentTreeId() !== treeId || !researchId) return;
        const url = imageLoads.current()?.treeId === treeId ? '' : storedImagesUrl(researchId);
        if (url) this.researchResumePendingImages(treeId, researchId, url);
        else this.researchShowRemotePhotos();
    },

    /** The research of the open tree answered: the photos that stay in it are asked of it there. */
    researchPhotosReached(treeId: TreeId, researchId: string): void {
        const load = imageLoads.current();
        if (DataManager.getCurrentTreeId() !== treeId || load?.treeId !== treeId || !load.isOnDemand()) return;
        const bridge = parseLiveBridge(storedResearchBridge(researchId)?.base);
        if (bridge) this.researchResumePendingImages(treeId, researchId, imagesUrlOf(bridge.ged));
    },

    /** Settings: "Save all photos on this device", offered only for a tree whose photos stay in its research without it. */
    syncKeepPhotosRow(): void {
        const row = document.getElementById('keep-photos-row');
        if (!row) return;
        const treeId = DataManager.getCurrentTreeId();
        const meta = treeId ? TreeManager.getTreeMetadata(treeId) : null;
        const on = !!meta?.keepAllPhotos;
        const load = imageLoads.current();
        const waiting = !treeId ? [] : load?.treeId === treeId ? load.notIn() : pendingFromNotes(DataManager.getData(), meta?.pendingImages);
        row.hidden = !treeId || !meta?.research || !(on || this.researchPhotosStay(treeId, meta.research.id, waiting));
        const toggle = document.getElementById('keep-photos-toggle') as HTMLInputElement | null;
        if (toggle) toggle.checked = on;
    },

    toggleKeepAllPhotos(on: boolean): void {
        const treeId = DataManager.getCurrentTreeId();
        if (treeId) this.researchKeepAllPhotos(treeId, on);
    },

    /** "Keep all photos on this device" (K5.3): on, all that are missing are loaded; off, those here stay. */
    researchKeepAllPhotos(treeId: TreeId, on: boolean): void {
        TreeManager.setKeepAllPhotos(treeId, on);
        const load = imageLoads.current();
        if (DataManager.getCurrentTreeId() !== treeId || load?.treeId !== treeId) return;
        const researchId = TreeManager.getTreeMetadata(treeId)?.research?.id;
        const waiting = load.notIn();
        if (researchId && waiting.length && load.url) this.researchLoadImagesLater(treeId, researchId, waiting, { url: load.url, history: 'all' }, null);
    },

    /**
     * The images noted with the open tree `treeId` as not come (a page closed
     * or a bridge gone while they came, spec 116 I1): those the tree still
     * waits for are asked from the research's bridge `imagesUrl` again —
     * unless a load of the tree runs already. What no longer waits is let go.
     */
    researchResumePendingImages(treeId: TreeId, researchId: string, imagesUrl: string): void {
        if (DataManager.getCurrentTreeId() !== treeId) return;
        const load = imageLoads.current();
        if (load?.treeId === treeId) {
            if (!load.isOnDemand()) return;
            const left = load.notIn();
            if (this.researchPhotosStay(treeId, researchId, left)) {
                load.reachAt(imagesUrl);
                load.wantAgain();
                refillRemoteThumbs();
                TreeRenderer.updateCardImages();
            } else if (left.length) {
                // The research gives no small pictures, or all photos are to be kept here: loaded as those of any tree.
                this.researchLoadImagesLater(treeId, researchId, left, { url: imagesUrl, history: 'all' }, null);
            }
            return;
        }
        const notes = TreeManager.getTreeMetadata(treeId)?.pendingImages;
        if (!notes) return;
        const waiting = pendingFromNotes(DataManager.getData(), notes);
        if (!waiting.length) {
            TreeManager.setPendingImages(treeId, null);
            return;
        }
        this.researchLoadImagesLater(treeId, researchId, waiting, { url: imagesUrl, history: 'all' }, null);
    },

    /**
     * Files the open tree is to have from its research and lacks though nobody
     * took them off (TreeManager.researchFilesLost: the page ended before they
     * were stored, 1222): found in the research's version as it is there and
     * asked for as any still on their way. True: the tree now has or waits for
     * every file; false: not known (no answer, another version there) — its
     * sends only add meanwhile.
     */
    async researchRepairFiles(treeId: TreeId): Promise<boolean> {
        const running = repairing.get(treeId);
        if (running) return running;
        const run = this.researchRepairFilesNow(treeId).catch(err => {
            console.warn('Files missing in the tree could not be compared with its research', err);
            return false;
        }).finally(() => repairing.delete(treeId));
        repairing.set(treeId, run);
        return run;
    },

    async researchRepairFilesNow(treeId: TreeId): Promise<boolean> {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        const data = DataManager.getDataFor(treeId);
        const bridge = link && parseLiveBridge(storedResearchBridge(link.id)?.base);
        if (!link || link.copy || !data || !bridge || imagesComing(treeId)) return false;
        const waits = () => pendingFromNotes(DataManager.getData(), TreeManager.getTreeMetadata(treeId)?.pendingImages);
        const before = TreeManager.researchFilesLost(treeId, data, waits());
        if (!before.length) return true;
        const status = this.researchStatusOf(link.id);
        if (!bridgeGivesImagesByHash(status?.features) || !treeAsksAppMedia(status?.features, SettingsManager.isImportImages())) return false;
        // A tree of an older app says nothing of what it had: only the very version it holds tells what is missing.
        const sameVersion = (head: string | null | undefined) => before !== 'unknown' || (!!head && head === link.head);
        if (!sameVersion(status?.head)) return false;
        const got = await fetchResearchTree(bridge.ged, { byHash: true, media: true, images: false });
        const header = readResearchHeader(got.text);
        if (got.variant !== 'ref' || !got.media || header.treeId !== link.id || !sameVersion(got.head ?? header.head)) return false;
        const shas = await treeImageShas(DataManager.getData());
        // Everything below in one go, over the tree as it is now.
        const now = DataManager.getDataFor(treeId);
        if (!now || DataManager.getCurrentTreeId() !== treeId || imagesComing(treeId) || TreeManager.getTreeMetadata(treeId)?.research?.id !== link.id) return false;
        const pending = waits();
        const lost = TreeManager.researchFilesLost(treeId, now, pending);
        const found = lost.length ? findLostFiles({ research: researchVersionStandIns(got.text, now), data: now, files: TreeManager.researchFilesHeld(treeId), lost,
            told: researchAutoState(treeId).filesTold, waiting: pending, shas, names: sha => got.text.toLowerCase().includes(sha) }) : { pending: [], named: [], kept: {} };
        const all = [...pending, ...found.pending];
        // Those it gives no copy of are the tree's again by their name, as a load would have them: no step of the user's,
        // and the sends say every file again (a file taken off beside them goes, 1223).
        if (found.named.length) {
            DataManager.noteImageLoadStart(treeId, 'all');
            const back = new Set(DataManager.writeArrivedImages(treeId, found.named) ?? []);
            for (const { entry } of found.named) if (!back.has(entry.key)) found.kept[entry.key] = entry.ref.sha;
            if (back.size) void DataManager.storeArrivedImages(treeId);
        }
        TreeManager.setResearchFiles(treeId, now, all, found.kept);
        console.info('Files missing in the tree compared with its research', { found: found.pending.length, named: found.named.length, kept: Object.keys(found.kept).length, waiting: pending.length });
        if (found.pending.length) this.researchLoadImagesLater(treeId, link.id, all, { url: imagesUrlOf(bridge.ged), history: 'all' }, null);
        return true;
    },

    researchKeepTreeEtag(treeId: TreeId, researchId: string, tag: string, images: boolean, variant: TreeImagesVariant = 'data', media = false): void {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || link.copy || link.id !== researchId.toLowerCase() || !link.fingerprint) return;
        TreeManager.patchResearchLink(treeId, { treeEtag: { tag, head: link.head ?? '', fingerprint: link.fingerprint, images,
            ...(variant === 'ref' ? { variant } : {}), ...(media ? { media: true as const } : {}) } });
    },

    /**
     * The bridge would send the very file the tree holds (a 304 to its tag):
     * what loading that file over the unchanged tree does, without the load —
     * the tree opened, its tie set as a load sets it (on the file's `head`),
     * nothing replaced (so no backup). Returns the tree, or null when it could
     * not be opened.
     */
    async researchKeepHeldFile(held: HeldResearchFile, researchId: string, opts: { head: string; quiet?: boolean; noDialog?: boolean }): Promise<TreeId | null> {
        const treeId = held.treeId;
        const meta = TreeManager.getTreeMetadata(treeId);
        const link = meta?.research;
        if (!meta || !link) return null;
        const previousTreeId = DataManager.getCurrentTreeId();
        if (meta.isHidden) TreeManager.setTreeVisibility(treeId, false);
        if (previousTreeId !== treeId) {
            if (!await DataManager.switchTree(treeId)) return null;
            TreeRenderer.restoreFromSession();
        }
        const head = opts.head || link.head || '';
        const archive = link.mode === 'archive';
        TreeManager.setResearchLink(treeId, {
            id: researchId,
            fingerprint: link.fingerprint,
            syncedAt: new Date().toISOString(),
            ...(head ? { head } : {}),
            ...(archive ? { mode: 'archive' as const } : {}),
            ...(link.treeEtag ? { treeEtag: { ...link.treeEtag, head } } : {}),
        }, { agentless: this.researchAgentlessFor(researchId, archive ? { mode: 'archive' } : undefined) });
        patchResearchAutoState(treeId, { edits: undefined, unsentSince: undefined });
        this.researchKeepCopy(treeId, held.data);
        const switched = previousTreeId !== treeId;
        this.updateTreeSwitcher();
        this.updateTreeManagerList();
        await TreeRenderer.renderAsync();
        if (switched) ZoomPan.centerOnFocusWithContext();
        this.refreshSearch();
        this.updateUrlTreeParam(treeId);
        // Nothing loaded: the tree is the research's version as it is.
        if (!opts.quiet && !opts.noDialog) this.showToast(strings.sync.stateInSync, 4000, { yieldsTo: 'handover' });
        this.refreshResearchSyncUi();
        return treeId;
    },

    /**
     * A ?live= from a research whose version is the one this tree builds on,
     * the tree changed since: nothing to receive — its bridge is known again
     * (the status just asked noted it) and what waits goes as usual. True when
     * handled so. Following is not started (it would replace those changes):
     * "Follow live" on the toast starts it the usual way, asking first.
     */
    async researchReconnectOnly(status: LiveStatus, raw: string): Promise<boolean> {
        const existing = status.treeId ? TreeManager.findTreeByResearchId(status.treeId) : null;
        const link = existing?.research;
        if (!existing || !link || link.copy || !status.head || !status.accepts) return false;
        // Nothing new there: its head is the one the tree builds on, the one this app's last write made, or
        // the one a conflict kept from loading (its conflicts read already) — A3 of the rc.23 round.
        const held = researchAutoState(existing.id).held;
        const known = [link.head, link.sent?.replyHead, held && held.base === (link.head ?? '') ? held.head : undefined];
        if (!known.includes(status.head)) return false;
        const previous = await readTree(existing.id);
        if (!previous || fingerprintLike(previous, link.fingerprint) === link.fingerprint) return false;
        // The tree is the send the research wrote whole (no conflict kept, nothing left unwritten): nothing here
        // it lacks, its version loads (R3 of the N1 round). With a conflict its version holds the research's value.
        const nw = researchAutoState(existing.id).notWritten;
        if (researchSendVouches(link.sent) && contentFingerprint(previous) === link.sent!.fingerprint && !held
            && !(nw && nw.fingerprint === link.sent!.fingerprint)) return false;
        if (DataManager.getCurrentTreeId() !== existing.id) {
            await this.switchToTree(existing.id, { follow: false });
            if (DataManager.getCurrentTreeId() !== existing.id) return false;
        }
        rememberBridgeStatus(status.treeId!, status);
        const researchId = status.treeId!;
        this.showToast(strings.research.reconnected, 10000, {
            closable: true,
            kind: RECONNECTED_TOAST,
            // The toast stays and says the work (§4) until following is on, or goes before a dialog that says why not.
            action: {
                label: strings.research.followLive,
                run: () => new Promise<void>((resolve) => {
                    const title = (): Element | null => document.querySelector(`.toast[data-kind="${RECONNECTED_TOAST}"] .toast-title`);
                    // The browser's question on the local network: the toast's quiet line, under its title.
                    const sub = (text: string | null): void => {
                        const body = title()?.parentElement;
                        if (!body) return;
                        let line = body.querySelector<HTMLElement>('.t-sub');
                        if (text === null) { line?.remove(); return; }
                        if (!line) {
                            line = document.createElement('span');
                            line.className = 't-sub';
                            body.appendChild(line);
                        }
                        line.textContent = text;
                    };
                    void this.followLiveGuarded(raw, researchId, { follow: true }, {
                        step: (step) => {
                            const t = title();
                            if (!t || step !== 'tree') return;
                            t.textContent = strings.busy.loadingTree;
                            sub(null);
                        },
                        settle: resolve,
                        hint: (text) => sub(text),
                        // The research still puts the tree together: the quiet line says so (the title stays the load).
                        building: () => sub(strings.busy.treeBuilding),
                    }).then(() => resolve(), () => resolve());
                }),
                // No limit of its own: the start's limits (connecting, the tree's silence) end it and say why (K071).
                work: { label: strings.busy.connectingResearch, timeoutMs: TREE_LOAD_STATE_MS },
            },
        });
        this.refreshResearchSyncUi();
        void this.pollResearchBridge();
        return true;
    },

    /**
     * ?live=: follow a running research through its bridge on this computer.
     * `auto`: opening its tree started it (an agent works there, spec 011):
     * nothing is asked and nothing said when it cannot be followed — the tree
     * stays as it is, editable, its research panel says how things are.
     * `from`: the tree followed and the tree open before (the panel's line
     * says which tree is followed now); by default as they are now.
     */
    async startLiveFollow(raw: string, opts: LiveFollowOpts = {}): Promise<void> {
        const bridge = parseLiveBridge(raw);
        if (!bridge) {
            if (opts.resume) forgetLiveBridge();
            else if (!opts.auto) this.showToast(strings.research.notLocal, 6000);
            return;
        }
        if (DataManager.isViewMode()) {
            if (opts.resume) forgetLiveBridge();
            else if (!opts.auto) this.showToast(strings.research.notInViewMode, 5000);
            return;
        }
        const auto = opts.auto;
        // Following could not start: passive, the research panel of that tree says how things are (no dialog).
        const passive = (): void => {
            if (auto) void this.researchFollowFailed(auto.researchId, auto.treeId);
        };
        await enqueueOpen(async () => {
            // Opened by a switch: only while that tree is still the one open, and never a password asked.
            if (auto && (DataManager.getCurrentTreeId() !== auto.treeId || TreeManager.isTreeUnreadable(auto.treeId))) return;
            if (!auto && !await this.ensureLocalUnlocked()) {
                if (opts.resume) forgetLiveBridge();
                return;
            }
            // Which tree was followed and which was open: the panel's line names them once following began.
            const from = opts.resume ? null : opts.from ?? {
                followed: live && !live.ended ? live.treeId : null,
                open: DataManager.getCurrentTreeId(),
            };
            this.stopLiveFollow(true);

            let status: LiveStatus | null;
            let text: string;
            // A bridge with `ged.stale` gives its last built tree at once; the tree's state is then that file's head.
            let reply: TreeReplyHeads | null = null;
            // A bridge with `ged.etag`: the file's tag (kept once it is loaded), and the tree this browser holds
            // when the bridge answered 304 to its tag (the very file it would send: nothing downloaded or parsed).
            let etag: string | null = null;
            let held: HeldResearchFile | null = null;
            // A bridge with `ged.imagesByHash`: the file with its images by their hash, and those images.
            let images: ReadonlyMap<string, string> | undefined;
            // Those not held here: they come after the tree is shown (spec 116).
            let later: { refs: ReadonlyMap<string, ImageRef>; url: string } | null = null;
            let variant: TreeImagesVariant = 'data';
            /** The file came with the tree's own files (spec 108 §5). */
            let appMedia = false;
            try {
                status = opts.resume || auto
                    ? await fetchStatus(bridge.status, auto ? AUTO_CONNECT_MS : undefined)
                    : await this.connectResearchBridge(busy => askWhileBusy(ms => fetchStatus(bridge.status, ms), CONNECT_TIMEOUT_MS, busy), opts.progress?.hint);
                if (!status) throw new Error('bad status');
                if (auto && status.treeId !== auto.researchId) {
                    passive();
                    return;
                }
                if (!status.treeId) {
                    opts.progress?.settle();
                    await this.showAlert(strings.research.liveNoTree, 'error');
                    return;
                }
                // The tree here is on its way to this research: its end is waited for, its version comes then.
                const sent = TreeManager.findTreeByPendingAdopt({ research: status.treeId, base: bridge.base });
                if (sent && !TreeManager.findTreeByResearchId(status.treeId)) {
                    opts.progress?.settle();
                    TreeManager.setResearchAdoptPending(sent.id, { ...sent.researchAdoptPending!, research: status.treeId, base: bridge.base });
                    void this.adoptFromResearch(bridge.base);
                    return;
                }
                const stale = bridgeGivesStale(status.features);
                const tagged = bridgeGivesEtag(status.features);
                const byHash = bridgeGivesImagesByHash(status.features);
                const asked: TreeImagesVariant = byHash ? 'ref' : 'data';
                // With the tree's own files when the research keeps them and the tree takes images (spec 108 §5).
                const media = treeAsksAppMedia(status.features, SettingsManager.isImportImages());
                opts.progress?.step('tree');
                const ask = tagged ? await this.researchHeldFile(status.treeId, asked, media) : null;
                // The research still puts the tree together (K071, a bridge with ged.building): said while the load
                // waits on — in the state of the click, else (a link, ?live=) in a toast of its own — until its file comes.
                let building = false;
                const said: { toast: ToastHandle | null } = { toast: null };
                const watch: TreeDownloadWatch = {
                    building: () => {
                        if (building) return;
                        building = true;
                        if (opts.progress?.building) opts.progress.building();
                        else if (!auto) said.toast = this.showToast(strings.busy.treeBuilding, Infinity, { title: strings.busy.loadingTree, spinner: true, kind: FOLLOW_BUILDING_TOAST });
                    },
                    progress: () => {
                        if (!building) return;
                        building = false;
                        said.toast?.close();
                        said.toast = null;
                        opts.progress?.step('tree');
                    },
                };
                let got: FetchedTree;
                try {
                    got = await fetchResearchTree(bridge.ged, { stale, etag: ask?.etag, byHash, media, defer: true, watch });
                    if (got.notModified) {
                        // Still exactly that tree (nothing changed it meanwhile): kept. Else the file itself.
                        const now = await this.researchHeldFile(status.treeId, asked, media);
                        if (now && now.etag === ask?.etag && now.treeId === ask.treeId) {
                            held = now;
                        } else {
                            got = await fetchResearchTree(bridge.ged, { stale, byHash, media, defer: true, watch });
                        }
                    }
                } finally {
                    said.toast?.close();
                }
                text = got.text;
                images = got.images;
                later = got.pendingImages && got.imagesUrl ? { refs: got.pendingImages, url: got.imagesUrl } : null;
                variant = got.variant;
                appMedia = !!got.media && !got.notModified;
                if (stale) reply = got;
                if (tagged) etag = got.etag;
            } catch (err) {
                console.warn('Connecting to the research bridge failed', err);
                if (auto) {
                    passive();
                    return;
                }
                if (opts.resume) {
                    // The bridge stopped while the page reloaded (strom ends it
                    // after 2 h idle): nothing to import, just say so briefly.
                    forgetLiveBridge();
                    this.showToast(strings.research.ended, 4000);
                    return;
                }
                opts.progress?.settle();
                // The bridge answered, its tree never came: no word from it for the whole limit, on both asks (K071).
                // Said so, never as the browser's question on the local network (that one stops the status too).
                if (err instanceof TreeSilentError) {
                    const b = strings.busy;
                    this.showToast(`${busyErrFromBridge(err, { timeoutMs: TREE_GED_SILENCE_MS }).text} ${b.treeUnchanged}`, Infinity, {
                        title: b.loadFailed, closable: true, alert: true, kind: FOLLOW_SILENT_TOAST,
                        // Under the sentence: beside it on a phone the sentence went a word a line.
                        actionsBelow: true,
                        action: { label: b.retry, run: () => { void this.startLiveFollow(raw); } },
                    });
                    return;
                }
                // The tree of that research, when this browser knows its address: the question is about it,
                // never about whichever tree the page started with (rc.27 round).
                const knownId = researchIdAtBridge(bridge.base);
                const knownTree = knownId ? TreeManager.findTreeByResearchId(knownId) : null;
                if (knownTree && DataManager.getCurrentTreeId() !== knownTree.id) await this.switchToTree(knownTree.id, { follow: false });
                if (await this.showResearchConnectFailed(err, { param: 'live', value: raw })) void this.startLiveFollow(raw);
                return;
            }
            // The tree held: what its file said is in its tie (the research, the head, the mode).
            const header = held
                ? { ...readResearchHeader(''), treeId: status.treeId, head: held.head || null, mode: held.mode }
                : readResearchHeader(text);
            // A protected file (spec 151 §13, B6) is never followed: it is not the research's tree.
            if (header.protected || (header.treeId && header.treeId !== status.treeId)) {
                opts.progress?.settle();
                if (auto) passive();
                else await this.showAlert(strings.research.liveOtherTree, 'error');
                return;
            }
            let data: StromData;
            try {
                const from = { images, ...(later ? { pendingImages: later.refs } : {}) };
                if (held) data = held.data;
                // A phone reads it in short parts (spec 160 K6.1), a computer the file of a large tree.
                else if (this.liveOnPhone() || text.length >= READ_IN_PARTS_LENGTH) data = (await runInParts(convertToStromSteps(await runInParts(parseGedcomSteps(text), { sliceMs: LIVE_SLICE_MS }), from), { sliceMs: LIVE_SLICE_MS })).data;
                else data = convertToStrom(parseGedcom(text), from).data;
            } catch {
                opts.progress?.settle();
                if (auto) passive();
                else await this.showAlert(strings.gedcom.parseError, 'error');
                return;
            }
            // Its couples by the research's families (a row of `working[]` about a couple), as the file would say.
            if (held) noteFamilyPartners(bridge.ged, treeFamilyPartners(held.data));
            const name = status.name || header.name || strings.research.defaultName;
            const file = reply ? treeFileState(reply, header.head, status.head) : { head: status.head, preparing: false, headNow: '' };
            // The research has nothing new beyond what this tree builds on, and the tree has changes it lacks
            // (opened again from it, e.g. its bridge on a new port): connected again, the changes go to it —
            // never asked whether to replace them (B3 of the rc.22 round). `follow`: "Follow live" asked for it.
            if (!opts.resume && !opts.follow && !auto && await this.researchReconnectOnly(status, raw)) return;
            // A research still waiting for its tree from here (opened before the hand-over): the hand-over,
            // not a second, empty tree (J7 of the language round).
            if (!opts.resume && !auto && Object.keys(data.persons ?? {}).length === 0 && !TreeManager.findTreeByResearchId(status.treeId)
                && await this.researchAwaitsHandOver(bridge.base)) {
                opts.progress?.settle();
                void this.adoptFromResearch(bridge.base);
                return;
            }
            const taken = { images: SettingsManager.isImportImages() };
            /** Every image came after the tree: the file's tag is kept with it then (a reload asks with it). */
            const tag = etag;
            const researchId = status.treeId;
            const keepTag = (r: { treeId: TreeId; failed: number }): void => {
                if (tag && r.failed === 0) this.researchKeepTreeEtag(r.treeId, researchId, tag, taken.images, variant, appMedia);
            };
            const treeId = held
                ? await this.researchKeepHeldFile(held, status.treeId, { head: file.head, quiet: opts.resume, noDialog: !!auto })
                : await this.applyResearch(
                    data,
                    { treeId: status.treeId, name, date: header.date, ...(header.asOf ? { asOf: header.asOf } : {}), mode: header.mode,
                        ...(appMedia ? { appMedia: true as const } : {}) },
                    { head: file.head, quiet: opts.resume, noAsk: true, live: raw, ...(auto ? { noDialog: true } : {}), taken,
                        ...(later ? { pendingImages: { ...later, onDone: keepTag } } : {}) }
                );
            // The file's tag kept with the tree it was loaded into (only a file sent with one: one built without
            // all its images has none and is never kept as a finished state — nor is it while its images still come).
            if (treeId && etag && !held && !(later && imageLoads.current()?.treeId === treeId)) this.researchKeepTreeEtag(treeId, status.treeId, etag, taken.images, variant, appMedia);
            if (!treeId) {
                if (opts.resume) forgetLiveBridge();
                passive();
                return;
            }
            // Images of an earlier load the tree still lacks (the page closed while they came): asked again (spec 116, I1).
            if (bridgeGivesImagesByHash(status.features)) this.researchResumePendingImages(treeId, status.treeId, imagesUrlOf(bridge.ged));
            // An archive has no agent to follow: the tree opens for editing, its
            // bridge remembered (the changes go to it by themselves).
            if (statusAgentless(status)) {
                if (opts.resume) forgetLiveBridge();
                passive();
                this.refreshResearchSyncUi();
                void this.pollResearchBridge();
                return;
            }
            rememberLiveBridge(bridge.base, treeId);

            live = {
                bridge,
                researchId: status.treeId,
                treeId,
                name,
                head: file.head,
                ...(file.preparing ? { preparing: true } : {}),
                headAt: status.headAt,
                working: withFamilyPersons(status.working, bridge),
                waiting: status.waiting,
                features: status.features,
                accepts: status.accepts,
                queue: status.queue,
                queueMore: status.queueMore,
                ...(status.queueCounts ? { queueCounts: status.queueCounts } : {}),
                ...(status.waitingCounts ? { waitingCounts: status.waitingCounts } : {}),
                ...(status.handover ? { handover: status.handover } : {}),
                ...(status.health ? { health: status.health } : {}),
                update: status.update,
                ...(status.busy ? { busy: status.busy } : {}),
                ...(status.runs ? { runs: status.runs } : {}),
                ...(status.runsEnded ? { runsEnded: status.runsEnded } : {}),
                ...(status.limits ? { limits: status.limits } : {}),
                ...(status.agents ? { agents: status.agents } : {}),
                ...(status.work ? { work: status.work } : {}),
                spend: status.spend,
                lastIntake: status.lastIntake,
                researches: status.researches,
                ...(status.caps ? { caps: status.caps } : {}),
                ...(status.offLine ? { offLine: status.offLine } : {}),
                ...(status.suggest ? { suggest: status.suggest } : {}),
                ...(status.books ? { books: status.books } : {}),
                autoCollapsed: new Set(window.innerHeight < 700 ? ['queue'] : []),
                seenWaiting: new Set(status.waiting.map(w => w.id)),
                waitingPendingOpen: new Set(),
                overviewShown: new Set(),
                waitingView: newWaitingView(),
                seenInSection: 0,
                startedAt: Date.now(),
                startPersons: Object.values(data.persons).filter(p => !p.isPlaceholder).length,
                startSources: Object.keys(data.sources ?? {}).length,
                overview: false,
                logged: false,
                changes: [],
                adds: [],
                recent: status.recent,
                ended: false,
                collapsed: isMobile() || miniPanelFolded(),
                seenChanges: 0,
                es: null,
                timer: null,
                failures: 0,
                lostSince: null,
                chain: Promise.resolve(),
            };
            // The overview open without following stays open, now of the followed research: "Follow live" was asked
            // from it, or it was opened while this following was starting (on a phone nothing remembers it: it
            // closed by itself). What was opened or shown in it stays so. Else it opens as it was left last time.
            const open = viewing?.treeId === treeId && viewing.researchId === status.treeId ? viewing : null;
            const viewed = !!open && (!!open.follow || (!viewingForWindows && !overviewInWindow()));
            if (open) {
                live.waitingView = open.session.waitingView;
                live.overviewShown = open.session.overviewShown;
            }
            viewing = null;
            // A research just made of a task opens at its overview (spec 201: what is next stands there).
            const go = takeHandoverGo(status.treeId);
            live.overview = viewed || go || this.researchOverviewRemembered();
            // Pages of the queue read through the bridge redraw the overview when they come.
            resetQueueLists();
            resetDecidedLists();
            if (live.queueCounts) noteQueueRev(bridge.base, live.queueCounts.rev, live.features);
            onQueueListsChange(() => this.queueListsChanged());
            // Which tree is followed now, said in the panel (never a toast): started, or moved from another tree.
            if (from) this.noteLiveFollowStarted(live, from);
            DataManager.setLiveTree(treeId);
            TreeRenderer.render();
            this.renderLivePanel();
            this.refreshActionMenuBadges();
            this.connectLiveEvents(live);
            void this.fetchLiveLog(live);
            this.refreshDirectionPeople(live, live.head);
            // An older tree shown at once: the newer one is waited for now (the bridge answers once it is built),
            // never only on an event that may have gone before the stream opened.
            const s = live;
            if (file.preparing && file.headNow) this.enqueueLive(s, () => this.onLiveChange(s, { head: file.headNow, what: [], at: '' }));
        });
    },

    /** Open the bridge's event stream (or poll its status without EventSource). */
    connectLiveEvents(s: LiveSession): void {
        if (s.ended || live !== s) return;
        // A device of the home network (spec 094 P3): the gateway's own event stream stands in for the bridge's.
        const device = parseDeviceBridge(s.bridge.events);
        if (device) {
            const des = deviceEventSource(device.treeId);
            if (!des) {
                this.scheduleLive(s, () => this.probeLive(s), POLL_MS);
                return;
            }
            this.listenLiveEvents(s, des as unknown as EventSource);
            return;
        }
        // A showcase (spec 143 K4): its snapshot says one hello and nothing more.
        const showcase = showcaseEventSource(s.bridge.events);
        if (showcase) {
            this.listenLiveEvents(s, showcase as unknown as EventSource);
            return;
        }
        // The app's windows hidden long: the stream waits until one is seen again (liveHiddenBack).
        if (liveParked) return;
        if (typeof EventSource !== 'function') {
            this.scheduleLive(s, () => this.probeLive(s), POLL_MS);
            return;
        }
        let es: EventSource;
        try {
            es = new EventSource(withAppVersion(s.bridge.events));
        } catch {
            this.scheduleLive(s, () => this.probeLive(s), POLL_MS);
            return;
        }
        this.listenLiveEvents(s, es);
    },

    /** The live events of the research (its bridge's stream, or the gateway's on a device) taken in. */
    listenLiveEvents(s: LiveSession, es: EventSource): void {
        s.es = es;
        const payload = (e: Event): unknown => parseEventData((e as MessageEvent).data);
        es.addEventListener('hello', (e) => {
            this.liveBridgeBack(s);
            this.liveSteadyStatus(s, es);
            const status = sanitizeLiveStatus(payload(e));
            if (status) this.onLiveStatus(s, status);
            // After a reconnect: what happened meanwhile, from the research's history.
            if (s.logged && !s.ended) {
                if (this.liveRests()) restedOf(s).log = true;
                else void this.fetchLiveLog(s);
            }
        });
        es.addEventListener('change', (e) => {
            this.liveBridgeBack(s);
            const change = sanitizeLiveChange(payload(e));
            if (change) this.liveChangeOrHold(s, change);
            // The stream stays open (hello comes once): a change may be a switch of mode
            // (`strom mode archive` commits), which only the status says.
            this.liveEventStatus(s);
        });
        // A reading's new state (spec 013): at once, its full status soon after.
        es.addEventListener('read', (e) => {
            this.liveBridgeBack(s);
            this.noteReadEvent(s.researchId, payload(e));
            // Images read (spec 193): who read them is asked again where it is shown.
            this.noteReadersEvent(s.researchId, payload(e));
            this.liveEventStatus(s);
        });
        // The research's events of the time changed without a commit (spec 020): read them by their rev.
        es.addEventListener('history', (e) => {
            this.liveBridgeBack(s);
            this.noteHistoryEvent(s.researchId, payload(e));
        });
        // The research's "not an error" marks changed (spec 021 §D): read them by their rev.
        es.addEventListener('quality', (e) => {
            this.liveBridgeBack(s);
            this.noteQualityEvent(s.researchId, payload(e));
        });
        // Tasks to look at again changed (spec 194 U4, `task.review`): the list read by its new print.
        es.addEventListener('review', (e) => {
            this.liveBridgeBack(s);
            if (s.features?.includes(TASK_REVIEW_FEATURE)) noteReviewEvent(s, s.bridge.base, payload(e), () => this.reviewListChanged());
        });
        // A device of the home network paired, connected, gone… (spec 094 P3, device.events).
        es.addEventListener('device', (e) => {
            this.liveBridgeBack(s);
            this.noteDeviceEvent(s.researchId, payload(e));
        });
        es.addEventListener('working', (e) => {
            s.workingEvents = (s.workingEvents ?? 0) + 1;
            s.working = withFamilyPersons(sanitizeWorking(payload(e), !!s.features?.includes(WORKING_HELPS_FEATURE), holdsSaid(s.features),
                !!s.features?.includes(WORKING_SAVING_FEATURE)), s.bridge);
            this.renderLivePanel();
            // The event names only who works: the directions (their spinner, tasks and what waits) come with a status.
            this.liveEventStatus(s);
        });
        // The bridge says it ends (`live.end`): gone for good → ended at once; another one coming → reconnect quietly.
        es.addEventListener('end', (e) => {
            if (s.es !== es) return;
            es.close();
            s.es = null;
            const end = sanitizeLiveEnd(payload(e));
            // Switched off (here or in the terminal) or after a time without work: kept for the switch's text (spec 064).
            this.noteResearchLiveEnd(s.researchId, end.reason, end.by);
            if (end.back === false) {
                this.endLiveFollow(s, 'ended');
            } else if (end.back === true) {
                s.backBy = Date.now() + BACK_QUIET_MS;
                this.scheduleLive(s, () => this.probeLive(s), BACK_FIRST_MS);
            } else {
                void this.probeLive(s);
            }
        });
        es.onerror = () => {
            if (s.es !== es) return;
            // The stream dropped: find out whether the bridge is still there
            // before reconnecting (EventSource alone would retry forever).
            es.close();
            s.es = null;
            void this.probeLive(s);
        };
    },

    /** Ask the bridge for its status: alive → reconnect; gone → ended. */
    async probeLive(s: LiveSession): Promise<void> {
        if (s.ended || live !== s) return;
        // A tab hidden long asks nothing; seen again, the stream opens at once.
        if (liveParked && parksWhenHidden(s)) return;
        try {
            const asked = s.workingEvents ?? 0;
            const status = await fetchStatus(s.bridge.status);
            if (!status) throw new Error('bad status');
            this.liveBridgeBack(s);
            this.onLiveStatus(s, status, asked);
            if (s.ended) return;
            if (typeof EventSource === 'function') this.scheduleLive(s, () => this.connectLiveEvents(s), reconnectMs());
            else this.scheduleLive(s, () => this.probeLive(s), POLL_MS);
        } catch {
            s.failures++;
            const now = Date.now();
            if (s.backBy && now < s.backBy) {
                // A new bridge is starting on this address: no loss yet.
                this.scheduleLive(s, () => this.probeLive(s), Math.min(reconnectMs() * s.failures, RETRY_MAX_MS));
                return;
            }
            s.backBy = null;
            if (s.lostSince === null) {
                s.lostSince = now;
                this.renderLivePanel();
            }
            if (now - s.lostSince >= lostGraceMs()) this.endLiveFollow(s, 'ended');
            else this.scheduleLive(s, () => this.probeLive(s), Math.min(reconnectMs() * s.failures, RETRY_MAX_MS));
        }
    },

    /**
     * Someone started or stopped working: the status, for the directions'
     * spinners and counts, asked once the events settle (`?poll=1`, at most
     * once in WORKING_STATUS_MIN_MS; events meanwhile wait for that one).
     */
    liveStatusSoon(s: LiveSession, event = false): void {
        // Asked for a write of this page: read wherever the person is.
        if (!event) s.statusOwn = true;
        if (s.statusSoon || s.ended || live !== s) return;
        const wait = Math.max(WORKING_STATUS_DELAY_MS, (s.statusAskedAt ?? 0) + WORKING_STATUS_MIN_MS - Date.now());
        s.statusSoon = setTimeout(() => {
            s.statusSoon = null;
            if (s.ended || live !== s) return;
            const own = !!s.statusOwn;
            s.statusOwn = false;
            // Left meanwhile (a phone): the status waits for the research to be looked at.
            if (!own && this.liveRests()) { restedOf(s).status = true; return; }
            s.statusAskedAt = Date.now();
            const asked = s.workingEvents ?? 0;
            fetchStatus(`${s.bridge.status}?poll=1`).then((status) => {
                if (status && !s.ended && live === s) this.onLiveStatus(s, status, asked);
            }).catch(() => { /* the event stream says when the bridge is gone */ });
        }, wait);
    },

    /**
     * The upper bound of waiting for what the research writes: while its stream `es` is open and the overview on
     * screen (here or in windows of its own), the light status is looked at every STEADY_STATUS_MS. A head not
     * shown yet: its lists are taken in and drawn once; the same head draws nothing. The tree waits for the
     * research's own event, as it makes the file first. A phone paired with the research: never (spec 160 K6.5).
     */
    liveSteadyStatus(s: LiveSession, es: EventSource): void {
        if (s.steady) clearTimeout(s.steady);
        s.steady = null;
        if (s.ended || live !== s || s.es !== es || this.liveOnPhone()) return;
        s.steady = setTimeout(() => {
            s.steady = null;
            if (s.ended || live !== s || s.es !== es) return;
            const wanted = !s.statusSoon
                && (mainHiddenAt === null && this.isResearchOverviewOpen() || overviewInWindow() || sectionWindowsOpen().size > 0)
                && Date.now() - (s.statusAskedAt ?? 0) >= STEADY_STATUS_MS / 2;
            if (!wanted) { this.liveSteadyStatus(s, es); return; }
            s.statusAskedAt = Date.now();
            const asked = s.workingEvents ?? 0;
            fetchStatus(`${s.bridge.status}?poll=1`).then((status) => {
                if (!status || s.ended || live !== s || !steadyStatusNews(status.head, s)) return;
                s.steadyHead = status.head;
                this.onLiveStatus(s, status, asked, true);
            }).catch(() => { /* busy or gone: the next look, the stream */ }).finally(() => this.liveSteadyStatus(s, es));
        }, STEADY_STATUS_MS);
    },

    /**
     * A write through the bridge changed the research `s` (a task's place,
     * an item of Awaiting action, a line): its status, so the overview shows
     * the research's own again. Followed: as
     * after its events (liveStatusSoon). Viewed without following (spec 057
     * §7): its bridge asked at once, not at the next regular ask, and the
     * overview takes the answer in (nothing is followed, the tree stays).
     */
    researchStatusAfterWrite(s: LiveSession): void {
        const way = statusAfterWriteWay(s, live, viewing);
        if (way === 'live') {
            this.liveStatusSoon(s);
            return;
        }
        if (way !== 'bridge' || !researchReachable()) return;
        const v = viewing!;
        void this.askResearchBridge(v.researchId, BRIDGE_ANSWER_MS, s.bridge.base).then(() => {
            // Still the overview of that research: it takes in what the bridge said (with the rest of the app).
            if (viewing === v) this.refreshResearchSyncUi();
        });
    },

    /**
     * A write through the bridge of the research `researchId` made outside the
     * overview's own lists (a conflict decided, a fact verified, a place
     * answered): the overview viewing it through its bridge without following
     * asks it at once (researchStatusAfterWrite). Followed: nothing changes
     * here (its stream says it, as ever).
     */
    researchViewedStatusAfterWrite(researchId: string): void {
        const s = viewedWriteSession(researchId, live, viewing);
        if (s) this.researchStatusAfterWrite(s);
    },

    /**
     * A write of this page through the bridge changed the followed tree (a
     * source deleted or put back): its new version loaded now, not when the
     * stream says it (the stream's own event for the same head is then
     * nothing new). No head said: the status is asked, a new head loads.
     * False: the tree is not followed here.
     */
    async liveLoadAfterWrite(head: string): Promise<boolean> {
        const s = live;
        if (!s || s.ended || DataManager.getCurrentTreeId() !== s.treeId) return false;
        if (!head) {
            this.liveStatusSoon(s);
            return true;
        }
        this.enqueueLive(s, () => this.liveChangeNow(s, { head, what: [], at: '' }));
        await s.chain;
        return true;
    },

    /** The bridge answered: following goes on (after a silence: say so by redrawing). */
    liveBridgeBack(s: LiveSession): void {
        s.failures = 0;
        if (s.lostSince === null) return;
        s.lostSince = null;
        this.renderLivePanel();
    },

    /** The tab's visibility watched for the bridge's event stream (K063): once, at the start. */
    initLiveHiddenPark(): void {
        if (typeof document === 'undefined') return;
        const read = (): void => {
            const hidden = document.visibilityState === 'hidden';
            if (!hidden) mainHiddenAt = null;
            else if (mainHiddenAt === null) mainHiddenAt = Date.now();
        };
        document.addEventListener('visibilitychange', () => {
            read();
            this.liveSeenCheck();
            if (mainHiddenAt === null) this.liveLookedAt();
        });
        read();
        if (mainHiddenAt !== null) this.liveSeenCheck();
    },

    /**
     * The main window's satellites told (K063): their word that they are seen or hidden, and their list (a closed
     * one counts no more), check the stream again.
     */
    watchSatellitesSeen(source: { lastSeenAt(): number | null; onSeenChange(cb: () => void): () => void; onChange(cb: () => void): () => void }): void {
        satellitesSeenAt = () => source.lastSeenAt();
        source.onSeenChange(() => this.liveSeenCheck());
        source.onChange(() => this.liveSeenCheck());
    },

    /**
     * This tab seen: the stream as ever. Hidden: the stream rests HIDDEN_PARK_MS after the last moment a window
     * of the app was seen (this tab's hiding, a satellite's last word); a satellite seen meanwhile opens it again.
     */
    liveSeenCheck(): void {
        if (hiddenParkTimer) clearTimeout(hiddenParkTimer);
        hiddenParkTimer = null;
        if (mainHiddenAt === null) {
            this.liveHiddenBack();
            return;
        }
        const sat = satellitesSeenAt();
        const last = sat !== null && sat > mainHiddenAt ? sat : mainHiddenAt;
        const due = last + HIDDEN_PARK_MS - Date.now();
        if (due <= 0) {
            if (!liveParked) this.parkLive();
            return;
        }
        this.liveHiddenBack();
        hiddenParkTimer = setTimeout(() => {
            hiddenParkTimer = null;
            this.liveSeenCheck();
        }, due);
    },

    /** Hidden long: the stream closed and its reconnect dropped; following goes on (nothing said in the panel). */
    parkLive(): void {
        liveParked = true;
        const s = live;
        if (!s || s.ended || !parksWhenHidden(s)) return;
        if (s.timer) clearTimeout(s.timer);
        s.timer = null;
        try {
            s.es?.close();
        } catch { /* already closed */ }
        s.es = null;
    },

    /** A window seen again: a short hiding changes nothing; after a long one the stream opens now (its hello says what changed). */
    liveHiddenBack(): void {
        if (!liveParked) return;
        liveParked = false;
        const s = live;
        if (!s || s.ended || s.es || !parksWhenHidden(s)) return;
        if (s.timer) clearTimeout(s.timer);
        s.timer = null;
        this.connectLiveEvents(s);
    },

    scheduleLive(s: LiveSession, run: () => void, ms: number): void {
        if (s.timer) clearTimeout(s.timer);
        s.timer = setTimeout(() => {
            s.timer = null;
            if (!s.ended && live === s) run();
        }, ms);
    },

    /**
     * A change of the followed research: its tree read now — or, while a batch of this page goes to it
     * (batchHoldsLive), held until the batch is closed and then read once for all (liveReleaseHeld).
     */
    liveChangeOrHold(s: LiveSession, change: LiveChange): void {
        if (this.liveOnPhone() && !this.batchHoldsLive(s.researchId)) {
            // The version the tree has, or one waiting already with its lines: nothing new.
            const waiting = restedOf(s).changes;
            if (change.head && (change.head === s.head && !waiting.length
                || !change.what.length && !change.entries && waiting.some(c => c.head === change.head))) return;
            waiting.push(change);
            if (this.liveRests()) this.renderLivePanel();
            else void this.liveTakeRested(s);
            return;
        }
        if (this.batchHoldsLive(s.researchId)) {
            if (heldLive?.session !== s) heldLive = { session: s, changes: [] };
            heldLive.changes.push(change);
            return;
        }
        this.enqueueLive(s, () => this.onLiveChange(s, change));
    },

    /** The batch is closed (or paused): the changes held meanwhile read as one (nothing held: nothing). */
    liveReleaseHeld(): void {
        const held = heldLive;
        heldLive = null;
        const s = held?.session;
        const change = held ? batchHeldChange(held.changes) : null;
        // Following that ended or moved on meanwhile: nothing (onLiveChange looks again as it runs).
        if (!s || !change || s.ended) return;
        this.enqueueLive(s, () => this.liveChangeNow(s, change));
    },

    /** The tree of a phone paired through the gateway of the home network (spec 160 K6.5). */
    liveOnPhone(): boolean {
        return researchDevice() && document.body.classList.contains('device-phone');
    },

    /**
     * On a phone the research's changes are taken only while they are looked at (Milan 31 Dec 2026): in its
     * overview or on the Research screen, the page seen. Elsewhere only that something came is noted — no tree,
     * no full status, no photo is read and nothing is drawn again. A computer: never.
     */
    liveRests(): boolean {
        if (!this.liveOnPhone()) return false;
        if (document.visibilityState === 'hidden') return true;
        return !this.isResearchOverviewOpen() && !this.phoneResearchActive();
    },

    /**
     * A version that came while the research's overview or the Research screen covers the whole phone: the tree under
     * it is drawn once that goes (drawHeldTree), not at each version. True: held.
     */
    holdTreeDraw(previous: StromData | null | undefined): boolean {
        if (!this.liveOnPhone() || !treeCovered()) return false;
        const treeId = DataManager.getCurrentTreeId();
        // The tree still drawn is the one before the first of them.
        if (heldDraw?.treeId !== treeId) heldDraw = { treeId, previous: previous ?? null };
        return true;
    },

    /** The overview or the Research screen went: the tree it covered drawn as it is now. */
    drawHeldTree(): void {
        if (!heldDraw || treeCovered()) return;
        const held = heldDraw;
        heldDraw = null;
        if (held.treeId === DataManager.getCurrentTreeId()) void TreeRenderer.renderLive(held.previous);
    },

    /** The status after an event of the research: asked soon, or (a phone looking elsewhere) once it is looked at. */
    liveEventStatus(s: LiveSession): void {
        if (this.liveRests()) restedOf(s).status = true;
        else this.liveStatusSoon(s, true);
    },

    /** The research is looked at (its overview, the Research screen, the page back on one of them): what waited is read once. */
    liveLookedAt(): void {
        if (this.liveRests()) return;
        this.researchPollLookedAt();
        const s = live;
        const r = restedLive;
        if (!s || !r || r.session !== s || s.ended) return;
        if (r.status) { r.status = false; this.liveStatusSoon(s, true); }
        if (r.log) { r.log = false; void this.fetchLiveLog(s); }
        void this.liveTakeRested(s);
    },

    /**
     * The changes that wait on a phone read as one, while the research is looked at: those that come meanwhile
     * after it, again as one. Left before the tree is in place: nothing of it is kept and the changes wait on.
     */
    async liveTakeRested(s: LiveSession): Promise<void> {
        if (takingRested === s) return;
        takingRested = s;
        try {
            for (;;) {
                await new Promise(done => setTimeout(done, REST_GATHER_MS));
                const r = restedLive;
                if (!r || r.session !== s || !r.changes.length || s.ended || live !== s || this.liveRests()) return;
                const got = r.changes.splice(0);
                const change = batchHeldChange(got)!;
                let end: LiveTaken = 'failed';
                this.enqueueLive(s, async () => { end = await this.onLiveChange(s, change, () => this.liveRests()); });
                await s.chain;
                if ((end as LiveTaken) !== 'taken' && restedLive === r) {
                    r.changes.unshift(...got);
                    this.renderLivePanel();
                }
                // Not to be had now: it waits for the next event, status or look.
                if ((end as LiveTaken) === 'failed') return;
            }
        } finally {
            if (takingRested === s) takingRested = null;
        }
    },

    /** A version this page's own write made (or asked for): read now wherever the person is, with the changes that waited. */
    async liveChangeNow(s: LiveSession, change: LiveChange): Promise<void> {
        const waited = restedLive?.session === s ? restedLive.changes.splice(0) : [];
        const end = await this.onLiveChange(s, waited.length ? batchHeldChange([...waited, change])! : change);
        if (end !== 'taken' && !s.ended && this.liveOnPhone()) restedOf(s).changes.unshift(...waited, change);
    },

    enqueueLive(s: LiveSession, job: () => Promise<unknown>): void {
        s.chain = s.chain.then(async () => { await job(); }).catch((err) => console.warn('Live update failed', err));
    },

    /**
     * A status (hello or probe): lists for the panel; a new head means a missed change.
     * `workingAsked`: how many `working` events had come when it was asked (absent: it came
     * on the stream, in order with them); a `working` event after that is newer than its `working`.
     * `treeLater`: its new head is not loaded now, the research says it once its file is made (liveSteadyStatus).
     */
    onLiveStatus(s: LiveSession, status: LiveStatus, workingAsked?: number, treeLater = false): void {
        if (status.treeId && status.treeId !== s.researchId) {
            this.endLiveFollow(s, 'other');
            return;
        }
        if (this.liveEndIfAgentless(s.researchId, status)) {
            void this.pollResearchBridge();
            return;
        }
        if (status.headAt) s.headAt = status.headAt;
        if (workingAsked === undefined || workingAsked === (s.workingEvents ?? 0)) s.working = withFamilyPersons(status.working, s.bridge);
        // Asked before the last `working` event: who works comes from the event; a fresh status is asked for the rest.
        else this.liveEventStatus(s);
        s.features = status.features;
        s.accepts = status.accepts;
        // A row moved by a write the research has not reported yet stays where it was moved.
        s.waiting = this.withoutConflictAnswers(this.withoutMissingAnswers(s, this.withoutDeletedAnswers(s, this.withoutImportAnswers(this.withoutAsideAnswers(this.withoutBranchAnswers(this.withoutHandoverAnswers(s, this.liveWaitingShown(s, status.waiting))))))));
        // A task that was not there before unfolds "Waiting for you" (its phase and its group;
        // the section is expanded by default). Collapsed or hidden by the user, nothing opens:
        // the heading counts it as new, and expanding it later opens what came meanwhile.
        // What came already sent needs nothing from the user: it unfolds nothing (an item
        // that moves to sent keeps its id and is not new).
        const fresh = status.waiting.filter(w => !s.seenWaiting.has(w.id));
        for (const w of fresh) s.seenWaiting.add(w.id);
        const freshTodo = todoWaiting(fresh);
        for (const w of freshTodo) s.waitingView.fresh.add(w.id);
        const pref = sectionPrefs().waiting;
        if (freshTodo.length > 0 && (pref === undefined || pref === 'expanded')) {
            s.autoCollapsed.delete('waiting');
            this.openWaitingItems(s, freshTodo);
        } else {
            for (const w of freshTodo) s.waitingPendingOpen.add(w.id);
        }
        s.queue = status.queue;
        s.queueMore = status.queueMore;
        s.queueCounts = status.queueCounts;
        s.waitingCounts = status.waitingCounts;
        s.handover = status.handover;
        this.handoverStatusRead(s);
        // Tasks to look at again (spec 194 U4): the list read again when its print changes.
        syncReview(s, s.bridge.base, status.review, () => this.reviewListChanged());
        // A task for the agent seen in the queue and gone from it: done, its toast once (spec 173 U4 §3 N3).
        this.noteAgentTasksQueue(s);
        const healthBefore = s.health;
        s.health = status.health;
        if (status.health?.rev !== healthBefore?.rev) this.treeHealthStatusChanged(healthBefore, status.health);
        // A new order of the queue: the pages on screen are read again (after a pause), the others forgotten.
        if (status.queueCounts) noteQueueRev(s.bridge.base, status.queueCounts.rev, status.features);
        s.researches = status.researches;
        s.caps = status.caps;
        s.offLine = status.offLine;
        s.suggest = suggestAfterStatus(s.suggest, status.suggest);
        s.books = status.books;
        s.update = status.update;
        s.busy = status.busy;
        s.runs = status.runs;
        s.runsEnded = status.runsEnded;
        s.limits = status.limits;
        s.agents = status.agents;
        s.work = status.work;
        s.workAt = Date.now();
        s.browser = this.offeredBrowser(s.researchId, status);
        s.spend = status.spend;
        s.lastIntake = status.lastIntake;
        // The latest status decides: without its count (an older research, a bridge just started) the history counts.
        s.recent = status.recent;
        s.directionsRev = status.directionsRev;
        if (status.treeId) noteResearchWaiting(status.treeId, status.waiting, status);
        this.refreshActionMenuBadges();
        if (status.head && status.head !== s.head && !treeLater) this.liveChangeOrHold(s, { head: status.head, what: [], at: '' });
        this.refreshDirectionPeople(s, status.head || s.head);
        this.renderLivePanel();
    },

    /**
     * Switched to an archive while followed (or its agent gone from this computer): nobody works
     * in it to follow, so following ends and the tree opens for editing, as a ?live= to an archive
     * does (A2). Any status of the followed research decides (the stream's, or the regular ask's),
     * said once. True when following ended here.
     */
    liveEndIfAgentless(researchId: string, status: LiveStatus): boolean {
        const s = live;
        if (!s || s.ended || s.researchId !== researchId) return false;
        const accepts = status.accepts;
        if (!statusAgentless(status)) return false;
        if (status.treeId) noteResearchBridgeStatus(status.treeId, accepts, status.head, researchTreeOfStatus(status));
        this.endLiveFollow(s, 'stopped');
        this.renderLiveFollowPill();
        const archive = status.treeState ? status.treeState === 'archive' : accepts?.mode === 'archive';
        this.showToast(archive ? strings.research.liveEndedArchive : strings.research.liveEndedNoAgent, 6000);
        this.refreshResearchSyncUi();
        return true;
    },

    /**
     * A change: refresh the tree, list what changed, light up those people. `left`: the research is not looked
     * at any more (a phone) — then nothing is put in place.
     */
    async onLiveChange(s: LiveSession, change: LiveChange, left?: () => boolean): Promise<LiveTaken> {
        if (s.ended || live !== s) return 'taken';
        // A reconnect replays the last change; the tree already has it.
        if (change.head && change.head === s.head) return 'taken';
        // A write of this app on its way to the research: the head it commits may be heard before its answer,
        // which takes that head as the tree's own (researchTakeOwnWriteHead). Its answer first, then looked at again.
        if (change.head && ownWriteRunning(s.bridge.base)) {
            await ownWritesSettled(s.bridge.base);
            if (s.ended || live !== s || change.head === s.head) return 'taken';
        }
        const data = await this.refreshLiveTree(s, change.head, undefined, left);
        if (!data) return left?.() ? 'left' : 'failed';
        // A phone: the tree is in place, what tells of it is drawn in a task of its own (spec 160 K6.1).
        if (this.liveOnPhone()) await paintPause();
        // Following live: a hypothesis asked from this page and decided in this version is said (spec 074).
        if (DataManager.getCurrentTreeId() === s.treeId) this.researchHypothesesLoaded(s.treeId);
        const nameOf = (ref: string): string | null => {
            const [id] = personsByRefs(data, [ref]);
            const p = id ? data.persons[id] : undefined;
            return p ? shownNameOrEmpty(p) || null : null;
        };
        // An older research does not say when it changed: a change says it.
        if (change.at && Date.parse(change.at) > (Date.parse(s.headAt) || 0)) s.headAt = change.at;
        // Already there from the research's history.
        if (change.head && s.adds.some(a => a.head === change.head)) {
            this.renderLivePanel();
            return 'taken';
        }
        // A newer research sends the commits as /log does (each with its task
        // and text); an older one only the lines (the task: whatever runs now).
        const entries: LiveLogEntry[] = change.entries ?? [{
            head: change.head, at: change.at || new Date().toISOString(), what: change.what, task: s.working[0]?.task ?? '',
        }];
        const known = new Set(s.adds.map(a => a.head));
        const items: LiveChangeItem[] = [];
        const adds: LiveAdds[] = [];
        for (const e of entries) {
            if (e.head && known.has(e.head)) continue;
            items.push(...entryItems(e, data, nameOf));
            adds.push(entryAdds(e));
        }
        s.changes = [...items, ...s.changes].slice(0, MAX_CHANGES);
        s.adds = [...adds, ...s.adds].slice(0, MAX_CHANGES);
        // The cards show what came by themselves (TreeRenderer.renderLive: the scene of the load).
        this.renderLivePanel();
        return 'taken';
    },

    /**
     * The research's own history (a bridge of Strom Research 1.8+): the
     * changes as the research made them, not only those seen while following.
     * Replaces the list; an older bridge (404) leaves following as it was.
     */
    async fetchLiveLog(s: LiveSession): Promise<void> {
        let entries: LiveLogEntry[] | null = null;
        try {
            const res = await fetchWithTimeout(s.bridge.log, 10000);
            if (res.ok) entries = sanitizeLiveLog(await res.json());
        } catch {
            return;
        }
        // Followed, or the overview open without following (spec 057 §7.2).
        if (!entries || s.ended || (live !== s && viewing?.session !== s)) return;
        const items = logItems(s, entries);
        const fresh = items.length - s.changes.length;
        s.changes = items.slice(0, MAX_CHANGES);
        s.logWhole = entries.length < MAX_LOG_ENTRIES && items.length <= MAX_CHANGES;
        s.adds = entries.map(entryAdds);
        // Nothing new to announce on the first load: the history is not news.
        if (!s.logged) {
            s.seenChanges = s.changes.length;
            s.seenInSection = s.changes.length;
        } else if (fresh < 0) {
            s.seenChanges = Math.min(s.seenChanges, s.changes.length);
        }
        s.logged = true;
        if (entries[0] && (Date.parse(entries[0].at) || 0) > (Date.parse(s.headAt) || 0)) s.headAt = entries[0].at;
        this.renderLivePanel();
    },

    /**
     * Fetch the research's current GEDCOM and put it into the followed tree only.
     * `head`: the change's; a bridge with `ged.stale` says the file's own head,
     * which is the state the tree then holds.
     */
    async refreshLiveTree(s: LiveSession, head: string, prefetched?: FetchedTree, left?: () => boolean): Promise<StromData | null> {
        let photos: ImageWritesHold | null = null;
        try {
            return await this.refreshLiveTreeHeld(s, head, prefetched, left, () => { photos ??= holdImageWrites(); });
        } finally {
            (photos as ImageWritesHold | null)?.release();
        }
    },

    /** refreshLiveTree; `holdPhotos` is called before the version is matched to the tree: images on their way wait from then on. */
    async refreshLiveTreeHeld(s: LiveSession, head: string, prefetched: FetchedTree | undefined, left: (() => boolean) | undefined, holdPhotos: () => void): Promise<StromData | null> {
        let text: string;
        let fileHead: string | null = null;
        let etag: string | null = null;
        const ownHead = bridgeGivesStale(s.features);
        // Following live asks nothing: the setting decides about images (not taken: not even downloaded).
        const takeImages = SettingsManager.isImportImages();
        let images: ReadonlyMap<string, string> | undefined;
        let variant: TreeImagesVariant = 'data';
        /** The file came with the tree's own files (spec 108 §5). */
        let appMedia = false;
        /** Images the version names that are not here: they come after it, as after a load (spec 116). */
        let later: { refs: ReadonlyMap<string, ImageRef>; url: string } | null = null;
        // A phone takes the version in short parts, the page let go between them (spec 160 K6.1): a pan of the tree
        // goes first. Left meanwhile, or following ended: nothing of it is put in place (LiveLeft). A computer: so the version of a large tree, a smaller one at once.
        const phone = this.liveOnPhone();
        let parts = phone;
        const over = (): boolean => s.ended || live !== s || !!left?.();
        const rest = async (): Promise<void> => {
            await paintPause();
            if (phone) await inputRests(LIVE_INPUT_WAIT_MS);
            if (over()) throw new LiveLeft();
        };
        const run = <T>(steps: Generator<unknown, T, void>): Promise<T> =>
            parts ? runInParts(steps, { sliceMs: LIVE_SLICE_MS, pause: rest }) : Promise.resolve(runToEnd(steps));
        const pause = (): Promise<void> => parts ? rest() : Promise.resolve();
        const stop = phone ? new AbortController() : null;
        const look = stop ? setInterval(() => { if (over()) stop.abort(); }, 250) : null;
        try {
            // `prefetched`: the file with the tree's own files an attempt to have them again got (researchRetryMedia).
            const got = prefetched ?? await fetchResearchTree(s.bridge.ged, { byHash: bridgeGivesImagesByHash(s.features), images: takeImages,
                media: treeAsksAppMedia(s.features, takeImages),
                // Never the whole file with every photo in it because one is not at the bridge (spec 160 K6.3).
                // Another tree is open: nothing brings them later, so what the bridge has comes with the file.
                ...(DataManager.getCurrentTreeId() === s.treeId ? { defer: true } : { partial: true }),
                ...(stop ? { watch: { signal: stop.signal } } : {}) });
            text = got.text;
            images = got.images;
            variant = got.variant;
            appMedia = !!got.media;
            if (takeImages && got.pendingImages?.size && got.imagesUrl) later = { refs: got.pendingImages, url: got.imagesUrl };
            if (!takeImages) forgetHeldImages();
            if (bridgeGivesEtag(s.features)) etag = got.etag;
            if (ownHead) fileHead = got.head ?? readResearchHeader(text).head;
        } catch {
            // The probe after the stream error decides whether the bridge is gone.
            return null;
        } finally {
            if (look) clearInterval(look);
        }
        if (over()) return null;
        const large = text.length >= READ_IN_PARTS_LENGTH;
        parts = phone || large;
        const header = readResearchHeader(text);
        if (header.protected || (header.treeId && header.treeId !== s.researchId)) {
            this.endLiveFollow(s, 'other');
            return null;
        }
        let data: StromData;
        try {
            data = (await run(convertToStromSteps(await run(parseGedcomSteps(text)), { images, ...(later ? { pendingImages: later.refs } : {}) }))).data;
        } catch {
            return null;
        }
        if (over()) return null;
        if (!takeImages) data = stripMedia(data);
        if (!TreeManager.getTreeMetadata(s.treeId)) {
            // The user deleted the followed tree: stop, never recreate it.
            this.endLiveFollow(s, 'ended');
            return null;
        }
        // Nobody in it (being written there, or emptied by a failure): the tree stays.
        if (this.researchVersionEmptied(s.treeId, data)) return null;
        if (TreeManager.getTreeMetadata(s.treeId)?.research?.awaitingIds) await this.researchNumberByVersion(s.treeId, data);
        // Images added in the app before following stay (the research has none of them).
        // Titles a research that does not know them dropped stay (T07), and those it never got (B18-1).
        const features = this.researchStatusOf(s.researchId)?.features;
        const knowsTitles = !!features?.includes(TITLES_FEATURE);
        const link = TreeManager.getTreeMetadata(s.treeId)?.research;
        const mediaBase = researchMediaBaseOf(s.treeId, { treeId: s.researchId, name: null, date: null, ...(appMedia ? { appMedia: true as const } : {}) });
        let active: boolean;
        let previous: StromData | null;
        let known: StromData;
        let stable: StromData;
        let carried: number;
        type Tied = ReturnType<typeof researchTitlesBase> & { fingerprint?: string; copied?: StromData };
        let baseOf: (loaded: StromData) => Tied;
        let ahead: Tied | null = null;
        let houses: SearchHouses | null = null;
        let waiting: PendingImage[] = [];
        /** Images that came before the tree is replaced (hash → image). */
        let came: ReadonlyMap<string, string> = new Map();
        try {
            holdPhotos();
            // When the tree was written last: one not open may be opened, changed and left again while it is matched.
            const storedAt = (): string | undefined => TreeManager.getTreeMetadata(s.treeId)?.lastModifiedAt;
            // The tree changed here while it was matched in parts: matched again, a few times — never put over the change.
            for (let tries = 0; ; tries++) {
                // Edited all the while: a computer matches it at once the last time, so the version still comes.
                if (!phone && tries >= LOAD_TRIES - 1) parts = false;
                const rev = DataManager.getEditRevision();
                active = DataManager.getCurrentTreeId() === s.treeId;
                const written = storedAt();
                previous = await readTree(s.treeId);
                await pause();
                // Asked for just below (what was changed here): worked out in parts first.
                if (large && parts && active && previous) this.researchNoteFingerprint(s.treeId, previous, await run(contentFingerprintSteps(previous)));
                known = previous ? keepTreeOwn(data, previous, features, researchHasTitles(link, features), await this.researchNotesBase(s.treeId, previous)) : data;
                await pause();
                const matched = previous ? await run(stabilizeIdsSteps(known, previous)) : null;
                await pause();
                const carry = previous && matched ? carryOverMedia(matched, previous, mediaBase) : null;
                carried = carry?.carried ?? 0;
                const kept = carry ? carry.data : data;
                await pause();
                let next = previous && !this.researchKeepsLoneFamilies(s.researchId) ? carryOverUnknownPartners(kept, previous) : kept;
                waiting = [];
                if (later) {
                    // A field keeps the image it had until the new one comes.
                    came = imageLoads.cameFor(s.treeId);
                    const out = withCameImages(takePendingImages(next, previous, later.refs), came);
                    next = out.data;
                    waiting = out.pending;
                }
                await pause();
                stable = await run(migrateDataSteps(next));
                await pause();
                // The base of the tie worked out ahead: the tree and its tie change together.
                const tied = known;
                baseOf = (loaded) => researchTitlesBase(withResearchNotes(loaded, tied, data), data, knowsTitles, link?.titlesIn);
                if (parts) {
                    const of = baseOf(stable);
                    await pause();
                    ahead = { ...of, fingerprint: await run(contentFingerprintSteps(of.base)), copied: await run(baseCopySteps(of.base)) };
                    await pause();
                    houses = active ? await run(searchHousesSteps(stable)) : null;
                    await pause();
                }
                // Following replaces the tree again and again: one backup, before the first time.
                if (active && !s.backedUp) s.backedUp = !!await DataManager.snapshotNow('pre-research-load', { clean: this.researchNothingOwn(s.treeId) });
                await pause();
                if (parts && over()) return null;
                // Just being opened: what it reads is the tree before this version.
                while (!active && DataManager.isOpening(s.treeId)) await paintPause();
                // What was changed in it goes to the storage first, then it is looked at once more.
                if (!active) await TreeManager.flush(s.treeId);
                // Left, opened or changed meanwhile: matched again to the tree as it was left, or to the one open now.
                if (active === (DataManager.getCurrentTreeId() === s.treeId) && (active || storedAt() === written)
                    && (!parts || !active || (DataManager.getData() === previous && DataManager.getEditRevision() === rev))) break;
                if (tries >= LOAD_TRIES) return null;
            }
        } catch (err) {
            if (err instanceof LiveLeft) return null;
            throw err;
        }
        // Read before the tree is replaced: what did not come for the version before is no news for this one.
        const failedBefore = imageLoads.current()?.treeId === s.treeId ? imageLoads.current()!.failedShas() : undefined;
        const absentBefore = imageLoads.current()?.treeId === s.treeId ? imageLoads.current()!.absentShas() : undefined;
        if (active) {
            if (houses) offerSearchHouses({ data: stable, value: houses });
            if (DataManager.replaceWithSourceData(s.treeId, stable, true)) this.refreshSearch();
            // Left while the backup was taken: stored for that tree, as for one not open.
            else if (DataManager.getCurrentTreeId() !== s.treeId) active = false;
            if (houses && active) searchHousesOf(DataManager.getData(), DataManager.getContentRevision());
            offerSearchHouses(null);
        }
        if (!active) TreeManager.updateTreeFromImport(s.treeId, stable);
        if (fileHead || head) s.head = fileHead || head;
        // The tree of the research's head now (asked without `stale`): nothing newer is being built for it.
        s.preparing = false;
        // Titles kept that the research never got: its version without them is the base, they go with the next send.
        const loaded = active ? DataManager.getData() : stable;
        const { base, titlesIn, fingerprint, copied } = ahead && loaded === stable ? ahead : baseOf(loaded);
        TreeManager.setResearchLink(s.treeId, {
            id: s.researchId,
            fingerprint: fingerprint ?? contentFingerprint(base),
            syncedAt: new Date().toISOString(),
            ...(s.head ? { head: s.head } : {}),
            ...(header.mode === 'archive' ? { mode: 'archive' as const } : {}),
            ...(titlesIn ? { titlesIn } : {}),
        }, { agentless: this.researchAgentlessFor(s.researchId, header.mode === 'archive' ? { mode: 'archive' } : undefined) });
        if (!titlesIn) TreeManager.patchResearchLink(s.treeId, { titlesIn: undefined });
        // Its fingerprint is known already: the panels asking for it do not work it out again.
        if (fingerprint && base === loaded) this.researchNoteFingerprint(s.treeId, loaded, fingerprint);
        this.researchKeepCopy(s.treeId, base, undefined, copied);
        // The merges the load replaced wait for no send any more (K077, keepTreeRecords): their hold goes.
        syncMergeHold(s.treeId, loaded);
        // With the tree's own files (asked only while images are taken): the base of the next return (spec 108 §5).
        patchResearchAutoState(s.treeId, { filesTold: toldAfterVersion(s.treeId, data, previous, loaded, ['house', 'list']) });
        if (appMedia) noteResearchMediaReturn(s.treeId, s.researchId, came.size && !waiting.length ? withArrivedImages(data, came) : data, carried, toldAfterVersion(s.treeId, data, previous, loaded, ['file', 'text']) ?? {});
        // Asked with them and they did not come (the file with its images in it): its writes only add.
        else if (treeAsksAppMedia(s.features, takeImages)) this.researchMediaMissed(s.treeId, s.researchId);
        if (waiting.length && later) {
            const keepTag = (r: { failed: number }): void => {
                if (etag && r.failed === 0) this.researchKeepTreeEtag(s.treeId, s.researchId, etag, takeImages, variant, appMedia);
            };
            // Another tree is open by now: noted, asked for once this one is (researchResumePendingImages).
            if (!active) TreeManager.setPendingImages(s.treeId, notesOf(waiting, !SettingsManager.isEncryptionEnabled()));
            else this.researchLoadImagesLater(s.treeId, s.researchId, waiting, { url: later.url, onDone: keepTag, ...(failedBefore?.size ? { failedBefore } : {}), ...(absentBefore?.size ? { absentBefore } : {}) },
                appMedia ? { researchId: s.researchId, research: data, carried } : null);
        }
        TreeManager.setResearchFiles(s.treeId, appMedia ? loaded : null, waiting);
        // The file's tag (one sent with it): a reload while the research stays here keeps this tree (a 304).
        if (etag && !waiting.length) this.researchKeepTreeEtag(s.treeId, s.researchId, etag, takeImages, variant, appMedia);
        return loaded;
    },

    /**
     * A version of a research that keeps the tree's own files came into
     * `treeId` without them (noteResearchMediaMissed: its writes only add
     * meanwhile): tried again by itself after a while (MEDIA_RETRY_MS), and
     * when the files still cannot be had, said once with "Try again".
     */
    researchMediaMissed(treeId: TreeId, researchId: string): void {
        noteResearchMediaMissed(treeId, researchId);
        if (mediaRetrying.has(treeId)) return;
        mediaRetrying.add(treeId);
        const attempt = (i: number): void => {
            if (i >= MEDIA_RETRY_MS.length) {
                mediaRetrying.delete(treeId);
                this.tellResearchMediaMissed(treeId);
                return;
            }
            setTimeout(() => {
                void this.researchRetryMedia(treeId, true).then(got => {
                    if (got === 'failed') return attempt(i + 1);
                    mediaRetrying.delete(treeId);
                    // Loading them would ask (changes here, or a newer version): said, "Try again" asks.
                    if (got === 'asks') this.tellResearchMediaMissed(treeId);
                });
            }, MEDIA_RETRY_MS[i]);
        };
        attempt(0);
    },

    /** "The research's photos could not be loaded" with "Try again": once per tree, unless asked again by hand (`again`). */
    tellResearchMediaMissed(treeId: TreeId, again = false): void {
        if ((!again && mediaTold.has(treeId)) || DataManager.getCurrentTreeId() !== treeId) return;
        mediaTold.add(treeId);
        this.showToast(strings.sync.mediaMissed, Infinity, {
            closable: true, notice: true, kind: MEDIA_MISSED_TOAST,
            // The toast stays and says the work (§4) until the files are in, or says again that they are not.
            action: {
                label: strings.sync.retry,
                run: async () => (await this.researchRetryMediaNow(treeId, true) === 'failed'
                    ? { ok: false, text: strings.sync.mediaMissed, whole: true } : undefined),
                // The load has its own limit (the tree's silence, K071): none of the toast's own above it.
                work: { label: strings.busy.loadingTree, timeoutMs: TREE_LOAD_STATE_MS },
            },
        });
    },

    /**
     * "Try again" of that notice: the file with the tree's own files asked once more, loading it may ask as any
     * load. `inToast`: the notice's toast says a failure itself (its Try again again), none new.
     */
    async researchRetryMediaNow(treeId: TreeId, inToast = false): Promise<'loaded' | 'failed' | 'asks' | 'gone' | 'busy'> {
        if (mediaRetrying.has(treeId)) return 'busy';
        mediaRetrying.add(treeId);
        try {
            const got = await this.researchRetryMedia(treeId, false);
            if (got === 'failed' && !inToast) this.tellResearchMediaMissed(treeId, true);
            return got;
        } finally {
            mediaRetrying.delete(treeId);
        }
    },

    /**
     * One attempt to have the tree's own files of its research again (the
     * file with them, never the one with its images in it): loaded as that
     * version is (following live: as the next change). `auto`: only over a
     * tree that is that very version, nothing asked ('asks' otherwise).
     * 'gone': nothing to try any more (another tree open, the files came
     * meanwhile, the question cancelled).
     */
    async researchRetryMedia(treeId: TreeId, auto: boolean): Promise<'loaded' | 'failed' | 'asks' | 'gone'> {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        const missed = researchAutoState(treeId).mediaMissed;
        if (!link || !missed || missed.toLowerCase() !== link.id.toLowerCase() || DataManager.getCurrentTreeId() !== treeId) return 'gone';
        const s = live && !live.ended && live.treeId === treeId ? live : null;
        const ged = s ? s.bridge.ged : parseLiveBridge(storedResearchBridge(link.id)?.base)?.ged;
        if (!ged) return 'failed';
        let got: FetchedTree | null;
        try {
            got = await fetchResearchTreeWithMedia(ged);
        } catch (err) {
            console.warn('The research\'s files could not be had again', err);
            got = null;
        }
        if (!got) return 'failed';
        if (s) {
            if (s.ended || live !== s) return 'gone';
            return await this.refreshLiveTree(s, s.head, got) ? 'loaded' : 'failed';
        }
        const header = readResearchHeader(got.text);
        const ours = () => {
            const now = TreeManager.getTreeMetadata(treeId)?.research;
            return now && header.treeId === now.id && DataManager.getCurrentTreeId() === treeId ? now : null;
        };
        if (!ours()) return 'gone';
        let research: StromData;
        try {
            research = (await runInParts(convertToStromSteps(await runInParts(parseGedcomSteps(got.text)), { images: got.images }))).data;
        } catch {
            return 'failed';
        }
        // (The page went on while it was read.)
        const now = ours();
        if (!now) return 'gone';
        // The very version the tree is, unchanged here: its files go in quietly. Else the load asks as any.
        const quiet = !!header.head && header.head === (now.head ?? '') && this.researchSyncFingerprints(treeId, now).matchesBase;
        if (!quiet && auto) return 'asks';
        const done = await this.applyResearch(research, { ...header, appMedia: true }, quiet ? { quiet: true } : {});
        return done === treeId && !researchAutoState(treeId).mediaMissed ? 'loaded' : 'gone';
    },

    /** The user stops following (or a new ?live= replaces the session). */
    stopLiveFollow(silent = false): void {
        const s = live;
        if (!s) return;
        // The diary's "Since last followed" starts here (spec 142 §19).
        if (!s.ended) noteLastFollowed(s.treeId);
        // "Stop following" asked with the overview open: it stays (an end the app makes closes it).
        const keepOverview = !silent && !s.ended && s.overview
            && DataManager.getCurrentTreeId() === s.treeId && this.isResearchOverviewOpen();
        this.endLiveFollow(s, 'stopped', { keepOverview });
        if (silent) return;
        this.showToast(strings.research.stopped);
        // The one-time "How should changes go?" right away, not at a later click (063 U3 A7).
        this.researchAskSendModeAfterFollow();
    },

    /** End a session: close the stream, lift read-only, keep the last state. */
    endLiveFollow(s: LiveSession, reason: 'ended' | 'other' | 'stopped', opts: { keepOverview?: boolean } = {}): void {
        if (live !== s) return;
        forgetLiveBridge();
        resetQueueLists();
        resetDecidedLists();
        const wasEnded = s.ended;
        s.ended = true;
        if (s.timer) clearTimeout(s.timer);
        s.timer = null;
        if (s.statusSoon) clearTimeout(s.statusSoon);
        s.statusSoon = null;
        if (s.steady) clearTimeout(s.steady);
        s.steady = null;
        try {
            s.es?.close();
        } catch { /* already closed */ }
        s.es = null;
        if (DataManager.getLiveTreeId() === s.treeId) DataManager.setLiveTree(null);
        if (followNote?.treeId === s.treeId) clearFollowNote();
        if (reason === 'stopped') {
            live = null;
            // Stopped with its overview open: following ends, the overview stays, now without following
            // (only its ⤡, × or Escape close it).
            if (opts.keepOverview) this.openOverviewViewing();
        } else if (!wasEnded && reason === 'other') {
            this.showToast(strings.research.liveOtherTree, 6000);
        }
        if (DataManager.getCurrentTreeId() === s.treeId) TreeRenderer.render();
        this.renderLivePanel();
    },

    /** Close the "following ended" panel. */
    closeLivePanel(): void {
        if (live && !live.ended) return;
        live = null;
        this.renderLivePanel();
    },

    toggleLivePanel(): void {
        if (!live) return;
        live.collapsed = !live.collapsed;
        // The phone's strip opens the overview sheet: its state is not the small panel's.
        if (!isMobile()) rememberMiniPanelFolded(live.collapsed);
        if (live.collapsed) {
            live.seenChanges = live.changes.length;
            waitingFocus = null;
        }
        this.renderLivePanel();
    },

    /** The followed research's panel shows unfolded (a phone held sideways folds it for the photos' indicator or a message). */
    livePanelOpen(): boolean {
        return !!live && !live.ended && !live.collapsed && !(document.getElementById('live-panel')?.hidden ?? true);
    },

    /** Fold the panel to its strip for something it would cover; not remembered as the computer's choice, no unfolding later. */
    foldLivePanelForOverlay(): void {
        if (!live || live.ended || live.collapsed) return;
        live.collapsed = true;
        live.seenChanges = live.changes.length;
        waitingFocus = null;
        this.renderLivePanel();
    },

    syncLivePanelVisibility(): void {
        this.renderResearchOverview();
        const panel = document.getElementById('live-panel');
        if (!panel) return;
        // The same rule as the panel's own redraw: a drawn overview hides it.
        if (live) panel.hidden = livePanelHidden(live);
        else if (idlePanel) panel.hidden = this.activeResearchId() !== idlePanel || viewingShown();
    },

    /** The panel element (created on first use). */
    livePanelElement(): HTMLElement {
        let panel = document.getElementById('live-panel');
        if (!panel) {
            panel = el('aside', 'live-panel');
            panel.id = 'live-panel';
            panel.setAttribute('role', 'region');
            holdFollowNoteIn(panel, 'panel');
            document.body.appendChild(panel);
            // Its size (the strip grows with a note, hides, goes) moves the tree's pills on a phone.
            if (typeof ResizeObserver === 'function') new ResizeObserver(publishLiveStrip).observe(panel);
        }
        return panel;
    },

    /**
     * The "Waiting for you" section: the first few tasks to do (in the
     * research's order, with their kind), since when, and (while the research
     * runs) "Answer (research)" into the research; the rest in the overview. Bridge
     * text is text only. Returns the section's body. Without `fold` the
     * heading does not fold (the panel shown without following).
     */
    appendWaitingSection(body: HTMLElement, items: readonly LiveWaiting[], answerable: boolean,
        fold?: LiveFold): HTMLElement {
        const r = strings.research;
        const L = strings.live;
        // The work outside the directions (spec 050) is not listed here, only how much of it there is; one person's
        // items, asked for by their card, are.
        const followed = liveSession();
        const rid = this.activeResearchId();
        const said = followed && followed.waiting === items ? followed : rid ? this.researchStatusOf(rid) : null;
        const lines = said && waitingOffLineOn(said) ? { features: said.features, researches: said.researches, waitingCounts: said.waitingCounts, waiting: items } : null;
        const focused = waitingFocusIds();
        const onLines = lines ? items.filter(w => !isOffLine(w) || focused.has(w.id)) : items;
        // Tasks handed over in one file (spec 201 U9): one row for the file.
        const handover = (said ?? researchSession())?.handover;
        const listed = onePerHandedFile(onLines, handover, items);
        const all = waitingTodoCount(items);
        const todo = lines ? waitingLineTodoCount(lines) : all;
        const sent = items.length - all;
        const title = `${r.waiting} · ${todo}`;
        const replies = sent > 0 ? L.waitingReplyCount(sent) : undefined;
        let host: HTMLElement;
        if (fold) {
            host = liveSection(body, { ...fold, title, summary: replies, headCls: 'live-panel-heading-waiting', help: 'waiting' });
        } else {
            const row = body.appendChild(el('div', 'live-section__headrow live-section__headrow--help live-section__headrow--m'));
            const h = row.appendChild(el('h4', 'live-panel-heading live-panel-heading-waiting'));
            h.appendChild(el('span', 'live-section__title', title));
            if (replies) h.appendChild(el('span', 'live-section__sum', replies));
            row.appendChild(helpMark('waiting'));
            host = body;
        }
        // The research's books (spec 105 §5, 5g): the order and the groups chosen, the books' heads compact.
        const ls = liveSession();
        const books = !!ls && ls.waiting === items && booksOn(ls) && items.some(w => w.section);
        // "Most helpful" (spec 105 K4.1): the panel with the books draws the order chosen, with why each item helps.
        const panelOrder = books ? storedWaitingOrder(true, waitingGainOn(ls)) : 'recommended';
        const rowOf = (w: LiveWaiting): HTMLLIElement => {
            const li = el('li', 'live-waiting-row');
            markWaitingFocus(li, w);
            const text = el('div', 'live-waiting-text');
            if (w.kind === 'story') {
                // A story's new version: compared here, not answered there.
                const compare = this.appendStoryWaiting(text, w, (id) => this.showLivePerson(id));
                const at = timeEl(w.at, 'ago');
                if (at) text.appendChild(at);
                const whyStory = waitingWhyEl(w);
                if (whyStory) text.appendChild(whyStory);
                li.append(text, ...(compare ? [compare] : []));
                return li;
            }
            if (w.kind === 'houseStory') {
                // A house's story (spec 145 T4): its page at the story, where it is approved or compared.
                const open = this.appendHouseStoryWaiting(text, w);
                const at = timeEl(w.at, 'ago');
                if (at) text.appendChild(at);
                li.append(text, ...(open ? [open] : []));
                return li;
            }
            if (w.kind === 'import' || w.deletedAsk || w.missingAsk || w.handoverAsk) {
                // A question about a send of the app (1127), things deleted here earlier (1222), people missing from a file sent (1224): decided in the overview's row (it opens there).
                const q = text.appendChild(el('span', 'live-waiting-what'));
                q.append(waitingKindLabel(w), w.deletedAsk ? strings.live.deletedAsk.title(w.deletedAsk.count)
                    : w.missingAsk ? strings.live.missingAsk.title(w.missingAsk.count, w.missingAsk.of) : w.handoverAsk ? handoverAskTitle(w.handoverAsk) : strings.live.importAsk.question);
                if (w.handoverAsk) {
                    if (handoverAskLine(w.handoverAsk)) text.appendChild(el('small', 'live-time live-waiting-on', handoverAskLine(w.handoverAsk)));
                } else if (!w.deletedAsk) text.appendChild(el('small', 'live-time live-waiting-on', w.missingAsk ? missingAskWho(w) : importAskWho(w, strings.live.importAsk.count)));
                const at = timeEl(w.at, 'ago');
                if (at) text.appendChild(at);
                li.appendChild(text);
                if (answerable && this.canExpandLivePanel()) {
                    const open = el('button', 'live-waiting-answer', strings.live.aside.panelOpen);
                    open.type = 'button';
                    open.dataset.action = `${w.kind}-open`;
                    open.onclick = () => this.showOverviewWaitingItem(w.id);
                    li.appendChild(open);
                }
                return li;
            }
            const what = text.appendChild(el('span', 'live-waiting-what'));
            // A finding of how the task is recorded (spec 109 §5.3): only its mark here; the overview shows the finding.
            if (waitingAuditShown(liveSession(), w)) what.appendChild(waitingAuditMarkEl(strings.live.waitingAudit.auditMarkPanel));
            // A newer research names the kind: a short label before the text.
            if (w.kind === 'branch') what.appendChild(el('span', 'live-kind live-kind--decide', strings.live.waitBranchKind));
            else if (w.section) what.appendChild(waitingKindLabel(w));
            // A hypothesis (spec 074 §9): its id before its question.
            if (w.kind === 'hypothesis') what.append(el('strong', 'hwr-id', w.id), ' · ');
            const file = handedFileOf(items, handover, w);
            what.append(w.kind === 'branch' ? waitBranchText(w, liveSession()) : w.kind === 'aside' ? this.asideText(w, researchSession()) : file ? handedFileTitle(file, getCurrentLanguage()) : w.what);
            // Where its task stands beside the directions, one line (spec 050).
            const lineText = waitingLineText(lines, w);
            if (lineText) text.appendChild(el('small', 'live-time live-waiting-line', lineText)).title = lineText;
            // "on" is the agent's free text; "user" only repeats the heading.
            // A compact row: a long instruction is clamped to two lines here, whole in the overview.
            const handed = w.kind === 'handed' ? file ? waitingHandedFileLine(file, getCurrentLanguage(), researchNow(), handover) : waitingHandedLine(w, getCurrentLanguage(), researchNow(), handover) : '';
            if (handed || !waitsOnUser(w.on)) {
                const on = text.appendChild(el('small', 'live-time live-waiting-on', handed || r.waitingOn(w.on!)));
                on.title = on.textContent ?? '';
            }
            const at = timeEl(w.at, 'ago');
            if (at) text.appendChild(at);
            const gainWhy = waitingGainEl(w, panelOrder, 'small', 'live-time');
            if (gainWhy) text.appendChild(gainWhy);
            const why = waitingWhyEl(w);
            if (why) text.appendChild(why);
            li.appendChild(text);
            const s = answerable ? liveSession() : null;
            const proposal = this.waitingProposalButton(s, w, 'live-waiting-answer');
            if (proposal) {
                // A transcript the agent proposed: decided at its source in the app (spec 175 K2.1).
                li.appendChild(proposal);
            } else if (s && !s.ended && this.appendPanelWaitingTask(li, what, s, w)) {
                // Images, a website or a check (spec 048 §7): their short state and one main action, drawn there.
            } else if (w.kind === 'place' && this.waitingPlacesAccess().canAnswer) {
                // A question about a place: its card, answered through the bridge.
                const answer = el('button', 'live-waiting-answer', strings.places.waiting.answer);
                answer.type = 'button';
                answer.dataset.action = 'place';
                answer.onclick = () => this.showWaitingPlaces(w.place ?? w.id);
                li.appendChild(answer);
            } else if (w.kind === 'aside') {
                // A file of a book's inbox set aside: decided in the overview's row (it opens there).
                if (answerable && this.canExpandLivePanel()) {
                    const open = el('button', 'live-waiting-answer', strings.live.aside.panelOpen);
                    open.type = 'button';
                    open.dataset.action = 'aside-open';
                    open.onclick = () => this.showOverviewWaitingItem(w.id);
                    li.appendChild(open);
                }
            } else if (w.kind === 'hypothesis') {
                // A hypothesis: decided in its card (or in the overview's row), "More ›" leads there.
                const personId = this.waitingHypothesisPerson(w);
                if (personId) li.appendChild(this.waitingHypothesisMoreEl(w.id, personId, 'panel'));
            } else if (answerable || waitingFocusIds().has(w.id)) {
                // Not following, the rows the card's ! lit (1208): the item in the research, only by this button.
                const way = this.waitingAnswerWay(w);
                if (way === 'choice') {
                    // A conflict of an edit made here (B091): both sides and the two choices under the text.
                    li.classList.add('has-choice');
                    text.appendChild(this.waitingConflictChoiceEl(w, { sides: true }));
                } else {
                    const answer = this.waitingWayButton(w, way);
                    if (answer) li.appendChild(answer);
                }
            }
            return li;
        };
        let more: number;
        if (books && ls) {
            more = this.appendPanelWaitingBooks(host, ls, listed, rowOf);
        } else {
            const list = el('ul', 'live-panel-list live-waiting');
            host.appendChild(list);
            const panel = panelWaiting(listed, undefined, focused);
            for (const w of panel.shown) list.appendChild(rowOf(w));
            more = panel.more;
        }
        if (more > 0) {
            // The rest in the overview (where it can open), else just how many.
            if (this.canExpandLivePanel()) {
                const btn = el('button', 'link-button live-waiting-more', L.waitingMore(more));
                btn.type = 'button';
                btn.onclick = () => this.openResearchOverview();
                host.appendChild(btn);
            } else {
                host.appendChild(el('p', 'live-waiting-more', L.waitingMore(more).replace(/\s*⤢$/, '')));
            }
        }
        const off = lines ? waitingOffLineCount(lines) - todoWaiting(listed).filter(isOffLine).length : 0;
        if (off > 0) {
            const text = L.waitingOffLineMore(off);
            if (this.canExpandLivePanel()) {
                const btn = el('button', 'link-button live-waiting-more live-waiting-offmore', text);
                btn.type = 'button';
                btn.onclick = () => this.openResearchOverview({ showWaiting: true });
                host.appendChild(btn);
            } else {
                host.appendChild(el('p', 'live-waiting-more', text));
            }
        }
        // The books offered to download (spec 105 §5, Q2): one line, never counted; the overview opens with them.
        const urgent = ls && ls.waiting === items && booksOn(ls) ? urgentBooks(ls.books).length : 0;
        if (urgent > 0) {
            const text = L.books.panelUrgent(urgent);
            if (this.canExpandLivePanel()) {
                const btn = el('button', 'link-button live-waiting-urgent', text);
                btn.type = 'button';
                btn.onclick = () => this.showOverviewBooksOffer();
                host.appendChild(btn);
            } else {
                host.appendChild(el('p', 'live-waiting-urgent', text.replace(/\s*⤢$/, '')));
            }
        }
        return host;
    },

    /**
     * Awaiting action of the small panel with the research's books (spec 105
     * §5, 5g): "⇅ Order ▾" and "Groups: … ▾" (a menu; a sheet on a phone),
     * the first rows to do in that order and grouping — a book's head its
     * title, how many wait for it and how many, a place's its name and how
     * many, "No book" before the places after the books; the books' actions
     * stay in the overview. Returns how many more there are to do.
     */
    appendPanelWaitingBooks(host: HTMLElement, s: LiveSession, items: readonly LiveWaiting[], rowOf: (w: LiveWaiting) => HTMLLIElement): number {
        const B = strings.live.books;
        const gain = waitingGainOn(s);
        const order = storedWaitingOrder(true, gain);
        const groupsShown = shownWaitingGroups(storedWaitingGroupMode(), order, true);
        const opts: WaitingGroupOpts = { ...(groupsShown === 'book' ? { by: 'book' as const } : {}), books: s.books };
        if (todoWaiting(items).length >= 2) {
            host.appendChild(this.overviewWaitingOrderEl(order, true, 'docked', true, { compact: true, gain, redraw: () => this.renderLivePanel() }));
        }
        const { groups, more } = panelWaitingGroups(items, order, groupsShown !== 'none', opts, undefined, waitingFocusIds());
        for (const { rows, total } of groups) {
            if (rows.key !== FLAT_GROUP) {
                if (rows.afterBooks) host.appendChild(el('div', 'live-waiting-nobook', B.noBook));
                const head = el('div', `live-waiting-grouphead${rows.book ? ' is-book' : ''}`);
                head.dataset.group = rows.key;
                const book = listedBook(rows.book);
                const name = rows.book ? (book ? bookTitle(book) : rows.book.title) : waitingGroupName(rows.items[0]);
                // Its title wrapped up to four lines, "more" under a cut one (spec 105 U4 §1, 1e, 1h).
                const title = el('span', 'live-waiting-grouptitle', name);
                title.title = book ? bookHeadTitle(book) : name;
                const side = el('span', 'live-waiting-groupside');
                if (book) side.appendChild(el('span', 'live-waiting-groupwait', B.waiting(book.waiting)));
                side.appendChild(el('span', 'live-waiting-groupcount', String(total)));
                head.append(title, side, groupTitleMoreEl(title, rows.key, s.waitingView.open));
                host.appendChild(head);
            }
            // A group's rows hang on its line under its band (spec 105 U4 §2, D1: no indent in the panel).
            const list = el('ul', `live-panel-list live-waiting${rows.key !== FLAT_GROUP ? ' is-grouped' : ''}`);
            for (const w of rows.items) list.appendChild(rowOf(w));
            host.appendChild(list);
        }
        return more;
    },

    /** Fold or unfold a section of the small panel: a lasting choice (this device, panel and overview alike). */
    toggleLiveSection(key: LiveSectionKey): void {
        const s = live;
        if (!s) return;
        const collapsed = panelSectionCollapsed(s, key);
        s.autoCollapsed.delete(key);
        if (key === 'changes' && collapsed) s.seenInSection = s.changes.length;
        // The choice redraws (strom:live-section-prefs); an unchanged one redraws here.
        const before = sectionPrefs()[key];
        setSectionPref(key, collapsed ? 'expanded' : 'collapsed');
        if (before === (collapsed ? 'expanded' : 'collapsed')) this.renderLivePanel();
    },

    /** Open the phase "To do" and the groups of these items in the overview's "Awaiting action". */
    openWaitingItems(s: LiveSession, items: readonly LiveWaiting[]): void {
        if (items.length === 0) return;
        s.waitingView.open.set('phase:todo', true);
        for (const w of items) s.waitingView.open.set(`group:todo:${w.group?.key ?? OTHER_GROUP}`, true);
    },

    /**
     * The section choices changed (here, in Settings, in another tab): what
     * came while "Awaiting action" was collapsed or hidden opens once it is
     * expanded (as it would have opened then), and both places redraw.
     */
    onLiveSectionPrefs(): void {
        // Settings, when open, shows the same choices.
        this.renderResearchFollowSettings();
        // An open editor or section menu shows the new choices (also with no panel drawn).
        this.syncLiveSectionEditor();
        const s = live;
        if (!s) {
            this.renderLivePanel();
            return;
        }
        const pref = sectionPrefs().waiting;
        if (s.waitingPendingOpen.size > 0 && (pref === undefined || pref === 'expanded')) {
            this.openWaitingItems(s, s.waiting.filter(w => s.waitingPendingOpen.has(w.id)));
            s.waitingPendingOpen.clear();
        }
        this.renderLivePanel();
    },

    /** Reset to default: every choice goes (no question), with Undo for a while. Nothing chosen: nothing happens. */
    resetLiveSections(withFollow = false): void {
        const follow = withFollow && hasFollowPrefs();
        if (!hasSectionPrefs() && !follow) return;
        // The choices of following first: the sections' reset redraws Settings.
        const followBefore = follow ? resetFollowPrefs() : null;
        const before = hasSectionPrefs() ? resetSectionPrefs() : null;
        if (!before) this.renderResearchFollowSettings();
        this.showToast(strings.live.restoredToast, RESTORED_TOAST_MS, {
            kind: 'live-sections',
            action: {
                label: strings.live.undo,
                run: () => {
                    if (followBefore) restoreFollowPrefs(followBefore);
                    if (before) restoreSectionPrefs(before);
                    else this.renderResearchFollowSettings();
                },
            },
        });
    },

    /** A section hidden from its menu (it vanishes where it was clicked): said, with Undo for a while. */
    hideLiveSection(key: PrefKey): void {
        const before = sectionPrefsSnapshot();
        if (before.s[key] === 'hidden') return;
        setSectionPref(key, 'hidden');
        this.showToast(strings.live.hiddenToast, 6000, {
            kind: 'live-sections',
            action: { label: strings.undo.undo, run: () => restoreSectionPrefs(before) },
        });
    },

    /** Show a person from a live change: focus them and bring them into view. */
    showLivePerson(id: PersonId): void {
        if (!DataManager.getPerson(id)) return;
        TreeRenderer.setFocus(id);
        void TreeRenderer.renderAsync().then(() => ZoomPan.centerOnFocusWithContext());
    },

    /** "Working": who, on what, since when and for how long. */
    appendWorkingList(host: HTMLElement, s: LiveSession): void {
        const r = strings.research;
        const working = el('ul', 'live-panel-list live-working');
        host.appendChild(working);
        if (s.working.length === 0) working.appendChild(el('li', 'live-empty', r.nobodyWorking));
        s.working.forEach((w, i) => {
            const li = el('li');
            // Two or more runs while following: the session's number in its colour (as in the fan).
            const num = this.liveWorkingNumber(i);
            if (num !== null) {
                li.classList.add('has-num');
                li.appendChild(workingNumberBadge(num));
            }
            li.appendChild(el('strong', undefined, w.who));
            if (w.task) li.appendChild(el('span', 'live-task', ` — ${w.task}`));
            const saving = workingSavingEl(w);
            if (saving) li.appendChild(saving);
            // Whom it works on, a click shows them (focused when the tree on screen lacks them).
            const person = w.person ? Object.values(DataManager.getData().persons).find(p => p.refn === w.person) : undefined;
            if (person) {
                li.appendChild(document.createTextNode(' · '));
                const link = el('button', 'live-person-link live-working__person', shownNameOrEmpty(person) || r.showInTree);
                if (shownNameOrEmpty(person)) link.innerHTML = fitNameHtml(person, shownNameOrEmpty(person));
                link.type = 'button';
                link.title = r.showInTree;
                link.onclick = () => this.overviewShowPerson(person.id, 'docked');
                li.appendChild(link);
            } else if (w.person) {
                // A person the app's tree does not have: the research's identifier, no link.
                li.appendChild(document.createTextNode(' · '));
                const ref = el('span', 'live-person-unknown live-working__person', w.person);
                ref.title = strings.live.personNotInApp;
                li.appendChild(ref);
            }
            // How the task helps its line, or its branch outside the lines (as in the overview's Now).
            const why = workingWhyText(w, s);
            if (why) li.appendChild(el('span', 'live-working__why', ` · ${why}`));
            if (w.paused) li.appendChild(el('span', 'live-paused', pausedText(w)));
            const since = workingSinceEl(w);
            if (since) li.appendChild(since);
            const runSince = workingRunSinceEl(w, s.runs);
            if (runSince) li.append(' · ', runSince);
            appendWorkingHold(li, w);
            working.appendChild(li);
        });
    },

    /**
     * The sources of the research's history as links: the viewer opens over
     * the panel or the overview (a sheet stays under it), only to read;
     * following goes on, the focus comes back to the link once it closes.
     */
    liveSourceLinks(s: LiveSession, overSheet = false): ChangeSourceLinks {
        return {
            data: DataManager.getCurrentTreeId() === s.treeId ? DataManager.getData() : null,
            open: (id, link) => {
                this.showSourceViewer(id, null, { readOnly: true, overSheet });
                const host = link.closest('#research-overview') ? '#research-overview' : '#live-panel';
                returnFocusAfterViewer(link, () => document.querySelector<HTMLElement>(`${host} .live-source-link[data-source="${CSS.escape(id)}"]`));
            },
        };
    },

    /**
     * Under a history line naming a source the app's version does not have:
     * "The source is in a newer research version." — only for a line newer
     * than that version (an older one: the source was taken back or merged).
     * `withLoad`: "Load new version" when one waits (the overview; the panel
     * has it in its bar).
     */
    appendSourceInNewer(host: HTMLElement, s: LiveSession, c: LiveChangeItem, withLoad: boolean): void {
        const link = TreeManager.getTreeMetadata(s.treeId)?.research;
        const st = DataManager.getCurrentTreeId() === s.treeId ? this.currentResearchSyncState() : null;
        const waits = !!st && (['newer', 'unsentAndNewer'] as string[]).some(k => k === st.kind || k === st.core);
        if (!lineNewerThanLoaded(c.head, s.adds.map(a => a.head), link?.head || s.head, waits)) return;
        const hint = el('div', 'live-hint', strings.live.sourceInNewer);
        if (withLoad && waits) {
            const load = el('button', 'link-button live-hint__load', strings.sync.loadNewer);
            load.type = 'button';
            load.onclick = (e) => {
                e.stopPropagation();
                this.researchSyncAction('loadNewer');
            };
            hint.append(' ', load);
        }
        host.appendChild(hint);
    },

    /** Change rows (text with the people as links, then the time). */
    appendChangeRows(list: HTMLElement, changes: readonly LiveChangeItem[], glyph?: (c: LiveChangeItem) => string): void {
        const r = strings.research;
        if (changes.length === 0) list.appendChild(el('li', 'live-empty', r.noChanges));
        const s = live;
        const sources = s ? this.liveSourceLinks(s) : undefined;
        for (const c of changes) {
            const li = el('li');
            const row = el('div', 'live-change');
            const text = el('span', 'live-change-text');
            const missing = c.accept && s ? this.fillAcceptChange(text, c, s) : appendChangeText(text, c, (id) => this.showLivePerson(id), sources, s ? this.changeSourceGateway(s.researchId) : undefined);
            if (missing && s) this.appendSourceInNewer(text, s, c, false);
            row.appendChild(text);
            const at = timeEl(c.at, 'ago');
            // Two or more lines at work: the change's line before its time ("↑ · 2 min ago").
            const g = glyph?.(c) ?? '';
            if (g) {
                const meta = el('small', 'live-change-meta');
                meta.appendChild(el('span', 'live-change-dir', g));
                if (at) meta.append(' · ', at);
                row.appendChild(meta);
            } else if (at) row.appendChild(at);
            li.appendChild(row);
            list.appendChild(li);
        }
    },

    /**
     * A row of `working[]` about a couple whose family the app does not know
     * yet (the tree was not read from this bridge since it opened): read the
     * tree once for its families, then draw again with the couple's person.
     */
    readWorkingFamilies(): void {
        const s = live;
        if (!s || s.ended || familyPartners.has(s.bridge.ged) || familiesReading.has(s.bridge.ged)) return;
        if (!s.working.some(w => w.family && !w.person)) return;
        const url = s.bridge.ged;
        familiesReading.add(url);
        // Only its families are read: the file with its images by hash is enough, its images are not asked.
        void fetchResearchTree(url, { byHash: bridgeGivesImagesByHash(s.features), images: false,
            media: treeAsksAppMedia(s.features, SettingsManager.isImportImages()) }).then(() => {
            if (live === s) this.renderLivePanel();
        }, () => { /* the next status tries again */ }).finally(() => familiesReading.delete(url));
    },

    /** Draw the "Research now" panel. Bridge text is set as text, never HTML. */
    renderLivePanel(): void {
        // A pointer pressed on a control of the panel: drawn anew after its click (press-hold.ts).
        if (holdRedrawWhilePressed(document.getElementById('live-panel'), () => this.renderLivePanel())) return;
        this.readWorkingFamilies();
        queueMicrotask(keepLineFocus());
        queueMicrotask(keepSectionControlFocus());
        queueMicrotask(keepHelpMarkFocus());
        queueMicrotask(focusQueueMoved);
        syncResearchCardInfo();
        // A selected line drops with the tree it was made in or the end of following.
        this.syncLineSelection();
        // The switcher's marks follow the live status (in place, after this redraw).
        this.refreshResearchMarks();
        this.noteResearchMarksDrawn();
        // Research for this tree, when open: its work outside the directions follows the status.
        this.renderOffLineSettings();
        // Following the agent in the tree reacts to every status and change (after this redraw).
        queueMicrotask(() => this.syncLiveFollow());
        const s = live;
        // On a phone the overview or the Research screen shows what came: nothing of it is new once back in the tree.
        if (s && this.liveOnPhone() && !this.liveRests()) s.seenChanges = s.changes.length;
        // View mode (spec 153 §5): following goes on and the tree redraws, without the panel (the ⋯ menu says it).
        if ((!s && !idlePanel) || DataManager.isBrowse()) {
            document.getElementById('live-panel')?.remove();
            publishLiveStrip();
            this.renderResearchOverview();
            return;
        }
        const panel = this.livePanelElement();
        if (!s) {
            this.renderResearchOverview();
            this.renderIdleResearchPanel(panel);
            return;
        }
        // Following a research: its panel says it all.
        idlePanel = null;
        const r = strings.research;
        const L = strings.live;
        // Phones: the panel is a strip (head and a summary); a tap opens the overview sheet.
        const phone = window.matchMedia?.('(max-width: 640px)').matches === true;
        const collapsed = s.collapsed || phone;
        // The overview in its own window, on a computer (spec 079 U9): the head and "Working" only, the rest is there.
        const workingOnly = livePanelWorkingOnly({ overviewInWindow: overviewInWindow(), desktop: isDesktop(), ended: s.ended });
        panel.setAttribute('aria-label', r.panelLabel);
        panel.classList.remove('idle');
        panel.classList.toggle('ended', s.ended);
        panel.classList.toggle('lost', !s.ended && s.lostSince !== null);
        panel.classList.toggle('collapsed', collapsed);
        panel.classList.toggle('phone-strip', phone && !s.ended);
        panel.classList.toggle('working-only', workingOnly);
        // The overview shows the same (a drawn overview hides the panel).
        panel.hidden = livePanelHidden(s);
        // A redraw replaces the ⋯ buttons: an open task menu moves to the new one.
        const menuTask = document.getElementById('live-task-menu')?.dataset.task ?? null;
        this.closeLiveTaskMenu();
        const putScrollBack = holdScrollPlace(panel, '.live-panel-body');
        panel.replaceChildren();
        this.renderResearchOverview();

        const head = el('div', 'live-panel-head');
        head.appendChild(el('span', 'live-dot'));
        const toggle = el('button', 'live-panel-toggle');
        toggle.type = 'button';
        toggle.setAttribute('aria-expanded', String(!collapsed));
        toggle.title = phone ? L.openOverview : collapsed ? r.show : r.hide;
        // A phone with "Awaiting action" hidden: the sheet shows it until it closes (the strip counts it).
        toggle.onclick = () => (phone && !s.ended
            ? this.openResearchOverview({ showWaiting: panelSectionHidden('waiting') && waitingTodoCount(s.waiting) > 0 })
            : this.toggleLivePanel());
        // The followed tree by name ("Live research" stays the panel's label); lit for a while after a switch.
        const treeName = this.liveTreeName(s.treeId, s.name);
        const title = toggle.appendChild(el('span', 'live-panel-title', s.ended ? r.ended : treeName));
        if (!s.ended) title.title = treeName;
        if (!s.ended && litTree === s.treeId) title.classList.add('is-fresh');
        const chevron = el('span', 'live-panel-chevron');
        chevron.setAttribute('aria-hidden', 'true');
        chevron.innerHTML = iconSvg('chevron-down', { size: 14 });
        toggle.appendChild(chevron);
        head.appendChild(toggle);
        // The buttons as one group: a name that does not fit beside them puts them all on a row under it.
        const actions = head.appendChild(el('div', 'live-panel-actions'));
        // "Awaiting action" hidden: its count stays in the head, first (a click shows it in the overview).
        // Folded, the summary has it; a phone's strip has its own.
        const waitHidden = panelSectionHidden('waiting');
        const headWaitChip = waitHidden && !collapsed && !phone && !workingOnly ? waitingChip(s, () => this.openResearchOverview({ showWaiting: true })) : null;
        if (headWaitChip) actions.appendChild(headWaitChip);
        // Folded: the other trees as one chip (unfolds the panel with them shown; spec 011).
        const otherChip = collapsed && !phone && !s.ended ? this.researchElsewhereChip('collapsed') : null;
        if (otherChip) actions.appendChild(otherChip);
        // ◎ ⤢ ⋯ close together (one row with Stop under a long name, 260px wide on a tablet).
        const icons = el('div', 'live-panel-icons');
        const followBtn = phone ? null : this.liveFollowButton('panel');
        if (followBtn) icons.appendChild(followBtn);
        if (this.canExpandLivePanel()) {
            const expand = el('button', 'live-panel-expand', '⤢');
            expand.type = 'button';
            // The overview in its own window (6g): ⤢ brings that window to the front.
            const label = overviewInWindow() ? strings.win.overviewInWindow : L.openOverview;
            expand.setAttribute('aria-label', label);
            expand.title = label;
            expand.onclick = () => this.openResearchOverview();
            icons.appendChild(expand);
        }
        // Customize panel (a phone's strip has none: its sheet has it).
        if (!phone) icons.appendChild(this.liveSectionMoreButton('live-panel-more', 'panel'));
        if (icons.childElementCount > 0) actions.appendChild(icons);
        const action = el('button', 'live-panel-action', s.ended ? r.close : r.stop);
        action.type = 'button';
        action.onclick = () => (s.ended ? this.closeLivePanel() : this.stopLiveFollow());
        actions.appendChild(action);
        panel.appendChild(head);
        // Following on: "Follow in: Family / Fan / Map" right under the head (also folded; a phone has it as the strip's second row).
        const followView = phone ? null : this.liveFollowViewRow('panel');
        if (followView) panel.appendChild(followView);
        // Which tree is followed now (after a switch): under the head, above "Elsewhere".
        if (!panel.hidden) appendFollowNote(panel, s);
        if (!s.ended && s.update && !phone) this.appendUpdateStrip(panel, s.update.version, s.busy);
        // Under the head: a document being read (spec 013), then the other trees where an agent works or something waits (spec 011).
        if (!collapsed && !s.ended) this.appendReadStrip(panel);
        if (!collapsed && !s.ended) this.appendResearchElsewhere(panel, 'panel');
        // Collapsed: what the hidden body would say first. On a phone: the state and what waits.
        if (collapsed) {
            const summary = el('div', 'live-panel-summary');
            if (phone && !s.ended) {
                summary.appendChild(el('span', 'live-panel-chip', liveState(s).label));
                const todo = waitingLineTodoCount(s);
                const off = waitingOffLineCount(s);
                // Only work outside the directions (spec 050): how much, quiet.
                if (todo === 0 && off > 0) summary.appendChild(el('span', 'live-panel-chip', L.waitingOffLineMore(off)));
                if (todo > 0) {
                    // A decision or a permission among them: solid amber with a dot.
                    const important = todoWaiting(s.waiting).some(w => isImportantWaiting(w) && !(off > 0 && isOffLine(w)));
                    const chip = summary.appendChild(el('span', `live-panel-chip live-panel-chip--warn${important ? ' is-important' : ''}`, `${r.waiting} ${todo}`));
                    if (important) chip.title = L.importantHint;
                }
                // The other trees: a chip of its own that opens the tree list.
                const chip = this.researchElsewhereChip('phone');
                if (chip) summary.appendChild(chip);
            }
            // "Awaiting action" collapsed or hidden: its count first (a click opens the overview; hidden, shown there).
            if (!phone && !workingOnly && (waitHidden || panelSectionCollapsed(s, 'waiting'))) {
                const chip = waitingChip(s, () => this.openResearchOverview({ showWaiting: waitHidden }));
                if (chip) summary.appendChild(chip);
            }
            const fresh = s.changes.length - s.seenChanges + restedLines(s);
            if (fresh > 0 && !workingOnly) summary.appendChild(el('span', 'live-panel-chip live-panel-new', r.newChanges(fresh)));
            // An older tree shown at once: the newer one comes by itself.
            if (s.preparing && !s.ended) summary.appendChild(livePreparing('span', 'live-panel-chip live-panel-preparing'));
            if (!s.ended && !phone) summary.appendChild(el('span', 'live-panel-chip', r.readOnly));
            // Phone: the follow switch at the strip's right end.
            const phoneFollow = phone ? this.liveFollowButton('phone') : null;
            if (phoneFollow) summary.appendChild(phoneFollow);
            if (summary.childElementCount > 0) panel.appendChild(summary);
            // The phone strip's second row: "Follow in" while following is on.
            const phoneView = phone ? this.liveFollowViewRow('phone') : null;
            if (phoneView) panel.appendChild(phoneView);
        }

        const body = el('div', 'live-panel-body');
        const stateText = s.ended ? r.endedText : s.lostSince !== null ? r.reconnecting
            : strings.otherResearch.followingTree(treeName, researchNameBeside(treeName, s.name));
        const stateLine = body.appendChild(el('p', 'live-panel-state', stateText));
        if (!s.ended && s.lostSince !== null) {
            stateLine.classList.add('is-lost');
            stateLine.setAttribute('role', 'status');
        }
        if (s.preparing && !s.ended) body.appendChild(livePreparing('p', 'live-panel-preparing'));
        // Paired with the research or not, with "Pair" / "Unpair" (spec 175 K4; only with `here.state`).
        this.appendHerePairRow(body, s, phone);
        // "Research on" (spec 064): once following ended, the tree's bridge can be switched on again here
        // (while following, the panel's room is the agent's; the idle panel and the tree manager have the switch).
        if (!phone && s.ended) body.appendChild(this.researchLiveSlot(s.treeId, 'panel'));
        const fold = (key: LiveSectionKey): LiveFold => ({
            id: `live-sec-${key}`,
            collapsed: panelSectionCollapsed(s, key),
            onToggle: () => this.toggleLiveSection(key),
            menu: (h, at) => this.openLiveSectionMenu(h, key, 'panel', at),
        });
        // Every section hidden: a word and the way back instead (the head keeps the count of what waits).
        if (!workingOnly && PANEL_PREF_KEYS.every(k => panelSectionHidden(k))) {
            appendAllHidden(body, (anchor) => this.openLiveSectionEditor(anchor, 'panel'));
        }

        // Once following has ended the bridge's "who is working" is stale —
        // show it only while live.
        const multi = linesMulti(s);
        const sel = selectedLine(s);
        // Beside the overview's window "Working" stays expanded (folded it would leave the panel a head).
        const workingFoldNow = (): LiveFold & { locked?: boolean } => (workingOnly
            ? { ...fold('working'), collapsed: false, locked: true } : fold('working'));
        const drawWorking = (): void => {
            if (workingOnly && livePanelNothingAtWork(s.working)) {
                // Beside the overview's window, nobody at work: a line in place of the section.
                body.appendChild(el('p', 'live-panel-nowork', L.nothingAtWork));
            } else if (panelSectionHidden('working') && !workingOnly) {
                // Hidden by the user: not drawn (beside the overview's window it is all the panel has).
            } else if (!s.ended && multi) {
                // Two or more lines at work: a row each, one can be selected (spec 011).
                const o = strings.otherResearch;
                const groups = workingLineGroups(s);
                const n = workingLineCount(groups);
                const glyphs = groups.filter(g => g.id).map(g => directionGlyph(g.direction)).join(' ');
                const summary = sel ? o.lineSelected(directionGlyph(sel), sel.name)
                    : [glyphs, o.linesWorking(n)].filter(Boolean).join(' · ');
                // Folded, the summary says the lines or the selection; unfolded, the title says the count
                // and "All directions" drops a selection.
                const workingFold = workingFoldNow();
                const title = n >= 2 && !workingFold.collapsed ? o.linesTitle(n) : r.atWork;
                let aside: HTMLButtonElement | undefined;
                if (sel && !workingFold.collapsed) {
                    aside = el('button', 'link-button live-lines-all', o.linesAll);
                    aside.type = 'button';
                    // Focus goes back to the dropped line's row after the redraw.
                    aside.dataset.direction = sel.id;
                    aside.onclick = () => this.setWorkingLine('all');
                }
                const host = liveSection(body, { ...workingFold, title, summary: workingFold.collapsed ? summary : undefined, aside, help: nowHelpTopic(s) });
                this.appendWorkingLines(host, s, groups);
            } else if (!s.ended) {
                const w = s.working[0];
                const since = w ? Date.parse(w.sessionSince ?? w.since) : NaN;
                const summary = w ? [w.who, w.paused ? L.statePaused : Number.isFinite(since) ? liveDuration(since) : ''].filter(Boolean).join(' · ') : L.nobody;
                const host = liveSection(body, { ...workingFoldNow(), title: r.atWork, summary, help: nowHelpTopic(s) });
                this.appendWorkingList(host, s);
            }
        };

        // What waits for the user (by default before what changed: it needs them).
        const drawWaiting = (): void => {
            if (s.waiting.length > 0 && !panelSectionHidden('waiting')) {
                const waitingFold = fold('waiting');
                // Collapsed: "N new" beside the title (inside the heading's button); expanded and in view: all seen.
                const newChip = waitingFold.collapsed ? waitingNewChip(s) : null;
                if (!waitingFold.collapsed && !collapsed && !panel.hidden) noteWaitingShown(s);
                const host = this.appendWaitingSection(body, s.waiting, !s.ended, { ...waitingFold, ...(newChip ? { extra: [newChip] } : {}) });
                if (!s.ended) {
                    // A question about a place is answered here (its Answer opens the dialog), the rest in the research.
                    const where = waitingAnswerPlace(s.waiting, this.waitingPlacesAccess().canAnswer);
                    host.appendChild(el('p', 'live-panel-hint', where === 'here' ? r.answerHere : where === 'mixed' ? r.answerMixed : r.answerWhere));
                }
            }
        };

        // The Diary (spec 142 §17): the last few changes here, the whole diary in the overview; a selected line: only its own.
        const drawChanges = (): void => {
            const changesHidden = panelSectionHidden('changes');
            const changesFold = fold('changes');
            if (!changesFold.collapsed && !changesHidden) s.seenInSection = s.changes.length;
            const freshInSection = s.changes.length - s.seenInSection;
            const shownChanges = sel ? s.changes.filter(c => c.research === sel.id) : s.changes;
            if (!changesHidden) {
                const changesHost = liveSection(body, {
                    ...changesFold, title: L.diary.title,
                    ...(sel ? { summary: strings.otherResearch.lineOnly(directionGlyph(sel), sel.name) }
                        : { summary: freshInSection > 0 ? L.newChanges(freshInSection) : undefined, summaryCls: 'live-section__sum--new' }),
                });
                const changes = el('ul', 'live-panel-list live-changes');
                changesHost.appendChild(changes);
                this.appendChangeRows(changes, shownChanges.slice(0, PANEL_CHANGES), multi ? (c) => lineGlyphFor(s, c.research) : undefined);
                // Always (not only past the few shown): views, periods and filters are the overview's.
                if (this.canExpandLivePanel()) {
                    const all = el('button', 'link-button live-all-changes dv-all', L.diary.allDiary);
                    all.type = 'button';
                    all.onclick = () => this.showOverviewDiary();
                    changesHost.appendChild(all);
                }
            }
        };

        // The agent's queue: only while live (an old queue misleads).
        const drawQueue = (): void => {
            if (!s.ended && !panelSectionHidden('queue')) this.appendQueueSection(body, s, fold('queue'), 3);
        };
        // In the sections' order (one for the panel and the overview; the panel has four of them).
        const draw: Record<LiveSectionKey, () => void> = { working: drawWorking, waiting: drawWaiting, changes: drawChanges, queue: drawQueue };
        for (const key of livePanelDrawnSections(panelSectionOrder(), workingOnly)) draw[key]();
        panel.appendChild(body);
        if (!s.ended && s.spend && !phone) this.appendSpendFoot(panel, s.spend);
        placeLivePanel(panel);
        putScrollBack();
        const again = menuTask ? panel.querySelector<HTMLElement>(`.live-queue-more[data-task="${menuTask}"]`) : null;
        if (again && menuTask) this.openLiveTaskMenu(again, menuTask, true);
        // Too tall for the window: fold from the bottom up (by default Up next, then Changes, then Working;
        // never Waiting, never a section with a choice: one kept expanded makes the panel scroll). Not remembered.
        // Beside the overview's window "Working" alone stays expanded and scrolls.
        if (!collapsed && !workingOnly && !panel.hidden && body.scrollHeight > body.clientHeight + 1) {
            const prefs = sectionPrefs();
            const next = autoFoldOrder().find(k => prefs[k] === undefined && !s.autoCollapsed.has(k)
                && body.querySelector(`#live-sec-${k}`));
            if (next) {
                s.autoCollapsed.add(next);
                this.renderLivePanel();
                return;
            }
        }
        if (!timeTicker) timeTicker = setInterval(tickLiveTimes, TIME_TICK_MS);
        // An open Customize panel or section menu follows the redraw.
        this.syncLiveSectionEditor();
    },

    appendUpdateStrip(panel: HTMLElement, version: string, busy?: LiveBusy): void {
        const r = strings.research;
        const strip = el('div', 'live-panel-update');
        strip.appendChild(el('span', 'live-panel-update-text', r.updateAvailable(version)));
        const url = this.activeResearchLink('update');
        if (url) {
            const btn = setResearchActionLabel(el('button', 'link-button live-panel-update-link'), r.updateResearch, researchLinkMark('update'));
            btn.type = 'button';
            btn.onclick = () => this.launchResearchLink(url);
            strip.appendChild(btn);
        }
        // A session or run at work: the update does not interrupt it (it finishes on the current version).
        const working = updateBusyText(busy);
        if (working) {
            const note = el('span', 'live-panel-update-busy', working);
            note.title = r.updateBusyHint;
            strip.appendChild(note);
        }
        panel.appendChild(strip);
    },

    /**
     * "Up next": the first `limit` tasks of the agent's queue (⋯ parks or
     * drops one in the research), parked ones below (Resume (research)), the rest as
     * one link. Nothing changes here after an action: the next status tells.
     */
    appendQueueSection(body: HTMLElement, s: LiveSession,
        fold: LiveFold, limit: number, title = strings.research.queue,
        directions = false): void {
        const r = strings.research;
        const L = strings.live;
        // The overview, two or more directions running: each task names its
        // direction, and pills filter the queue by one. The filter is the
        // panel's selected line too (one choice), so it narrows both.
        const dirFilter = queueDirectionFilter(s);
        const multi = directions && (directionsMulti(s) || dirFilter !== 'all');
        // The overview narrowed to one branch outside the directions ("All N tasks in the queue ›").
        const branch = directions ? queueBranchFilter(s) : null;
        const allNext = s.queue.filter(q => q.state === 'next');
        const counts = s.queueCounts;
        if (s.queue.length === 0 && s.queueMore === 0 && !(counts && counts.next + counts.parked > 0)) {
            // Nothing queued, a task for the agent can be given (spec 173 U4 §1): the section with its action, said empty.
            if (directions && this.agentTaskGate() === 'on') {
                const action = fold.collapsed ? null : this.queueHeadAction(s);
                const host = liveSection(body, { ...fold, title, headCls: 'live-queue-toggle', help: 'queue', ...(action ? { aside: action } : {}) });
                if (action) this.fitQueueHead(action);
                if (!fold.collapsed) host.appendChild(el('p', 'live-empty', strings.agentTask.queueEmpty));
                this.appendAgentTasksDone(host);
            }
            return;
        }
        // Runs side by side (spec 126 U10 §6): the tasks of the directions with their own run are not the whole
        // queue's – folded into a row per direction above it, its count and its numbers without them.
        const runsAll = directions && runLinesOn(s.features) && Array.isArray(s.runs) ? liveRuns(s) : [];
        const runLines = linesWithRun(runsAll);
        // The overview reads the whole queue by pages through the bridge (`queue.page`): a filter's
        // tasks from all of it, the rest of the queue by "Load more"; never while the section is folded.
        const paged = directions && !fold.collapsed && !!counts && queuePaged(s);
        // The queue's filter by tags (spec 180 K2.1–K2.3), read by pages only: the kinds of work, the lines picked
        // at once (`queue.kinds`; one line is the selected one), the state. A branch replaces the lines.
        const fKinds = paged ? queueFilterKindsOf(s) : [];
        const manyLines = paged && !branch && dirFilter === 'all' ? queueFilterLinesOf(s) : [];
        const fState = paged ? queueStateFilterOf(s) : null;
        // "Up next" picked with a research that cannot narrow to it (no `queue.ownNext`): those tasks picked here.
        const ownNextApp = fState === 'next-own' && !queueOwnNextSaid(s);
        const tagged = fKinds.length > 0 || manyLines.length > 0 || fState !== null;
        const apart = runLines.size > 0 && dirFilter === 'all' && !branch && manyLines.length === 0;
        const filterRun = runLines.size > 0 && dirFilter !== 'all' && !branch ? lineRunOf(runsAll, dirFilter) : null;
        const forGeneral = (q: LiveQueueItem): boolean => !queueTaskTakenByLine(q, runLines, runsAll);
        // The counts of the whole queue (`queueCounts`), else of the status's window (the general run's, with runs side by side).
        const nextCount = runLines.size === 0 ? (counts ? counts.next : allNext.length + s.queueMore)
            : counts ? generalQueueCount(s.queue, counts, runsAll) : allNext.filter(forGeneral).length + s.queueMore;
        const lineCount = (id: string): number => counts ? counts.research[id] ?? 0 : allNext.filter(q => q.research === id).length;
        const narrowing: QueueNarrowing = { branch, lines: queueLinesNarrowed(dirFilter, manyLines), kinds: fKinds, state: fState };
        const inFilter = (q: LiveQueueItem): boolean => queueItemNarrowed(q, narrowing);
        const base = s.bridge.base;
        const filter: QueueFilter | null = paged ? queueFilterFor(narrowing, !ownNextApp) : null;
        const whole: QueueFilter = { state: 'next' };
        // A filter's list is read when shown; the whole queue's only once "Load more" was asked.
        const read = filter ? requestQueueList(base, filter, 'queue')
            : paged && queueList(base, whole) ? requestQueueList(base, whole, 'queue') : null;
        // A filter's first page on its way (6.3, read once): its tasks of the status's window stay, the list dimmed and
        // aria-busy, "Loading tasks…" in the heading (both after 120 ms); a failed read keeps its row with Try again.
        const loadingFirst = !!read && read.total === null && !read.error;
        const list = loadingFirst ? null : read;
        const loadShown = loadingFirst && queueLoadShown(read.key, () => this.renderResearchOverview());
        if (read && !loadingFirst) queueLoadSince.delete(read.key);
        const next = (list ? list.items.filter(q => q.state === 'next' && (!ownNextApp || q.own === 'next')) : allNext.filter(inFilter))
            .filter(q => !apart || forGeneral(q));
        const windowParked = s.queue.filter(q => q.state === 'parked' && inFilter(q));
        const parked = fState === 'next-own' ? [] : list ? [...list.items.filter(q => q.state === 'parked'),
            ...windowParked.filter(q => !list.items.some(x => x.id === q.id))] : windowParked;
        const shownNext = list ? next : next.slice(0, limit);
        const shownParked = list ? parked : parked.slice(0, limit);
        const hidden = s.queueMore + (next.length - shownNext.length) + (parked.length - shownParked.length);
        // The overview's own window guesses its height for its columns; more loaded splits them anew.
        if (directions) noteOverviewSectionRows('queue', shownNext.length + shownParked.length, list ? list.items.length : 0);
        // Several tasks picked at once (spec 180 K1): "Select" in the filter's row (a phone also by a long press on a
        // task, §7), the selection kept through redraws, a task gone from the queue out of it.
        const pickBtn = directions && !fold.collapsed ? this.queuePickButton(s) : null;
        const picking = !!pickBtn && queuePickOn(s);
        if (picking) {
            pruneQueuePick(s, id => s.queue.some(q => q.id === id) || !!queueListItem(base, id), JSON.stringify(counts ?? null));
            noteQueuePickShown(s, [...shownNext, ...shownParked]);
        }

        const sel = !directions && dirFilter !== 'all' ? s.researches.find(d => d.id === dirFilter) : undefined;
        // The overview's queue searched through the bridge (`queue.search`): the field under the heading, once unfolded.
        const searchable = directions && queueSearchOffered(s);
        const search = searchable && paged ? queueSearchFor(s, () => this.renderResearchOverview()) : null;
        // The heading's own action on its right (unfolded only), and the count in the title whenever the field or it is there.
        const action = directions && !fold.collapsed ? this.queueHeadAction(s) : null;
        const counted = searchable || !!action;
        const handedSum = directions ? handedQueueSum(s) : '';
        const host = liveSection(body, {
            ...fold, title: counted ? [L.queueTitleCount(title, nextCount), handedSum].filter(Boolean).join(' · ') : title, headCls: 'live-queue-toggle', help: 'queue',
            ...(action ? { aside: action } : {}),
            ...(loadShown ? { extra: [queueLoadingStatus()] } : {}),
            ...(counted ? {} : {
                summary: sel ? strings.otherResearch.lineQueueOf(counts ? lineCount(sel.id) : next.length, nextCount, directionGlyph(sel))
                    : [L.queueCount(nextCount), handedSum].filter(Boolean).join(' · '),
            }),
        });
        if (action) this.fitQueueHead(action);
        // "Work on the queue…" held at the most runs at once (spec 126 U10 §5, 5d): the reason under the heading.
        if (action?.dataset.offer === 'limit') host.appendChild(this.queueWorkLimitNote(s, 'queue-work-limit-queue'));
        if (search) search.field.mount(host);
        // The lines' counts: those of the list read (`counts` with `queue.kinds`: under the other tags), else the status's.
        const listCounts = paged ? (list ?? read)?.counts ?? null : null;
        const pillCount = (id: string): number => listCounts ? listCounts.research[id] ?? 0 : lineCount(id);
        // Two or more lines at once (`queue.kinds`): the lines' pills are toggles ("or"), All clears them.
        const linesMany = paged && queueManyTags(s);
        const lineOptions = (): [string, string, number][] => {
            const active = activeDirections(s);
            // A selected line no longer running keeps its pill (the lines picked at once too).
            for (const id of [dirFilter, ...manyLines]) {
                const picked = s.researches.find(d => d.id === id);
                if (picked && !active.includes(picked)) active.push(picked);
            }
            return [
                ['all', L.filterAll, runLines.size > 0 ? nextCount : counts ? counts.next : allNext.length],
                ...active.map(d => [d.id, d.name, pillCount(d.id)] as [string, string, number]),
            ];
        };
        const lineOn = (id: string): boolean => branch ? false : id === 'all' ? narrowing.lines.length === 0 : narrowing.lines.includes(id);
        if (multi) {
            const pills = el('div', 'research-overview__filters research-overview__queue-filters');
            pills.setAttribute('role', linesMany ? 'group' : 'radiogroup');
            pills.setAttribute('aria-label', L.dirFilterLabel);
            for (const [id, label, n] of lineOptions()) {
                const chip = el('button', 'research-overview__filter sel-opt', `${label} ${n}`);
                chip.type = 'button';
                if (linesMany) chip.setAttribute('aria-pressed', String(lineOn(id)));
                else {
                    chip.setAttribute('role', 'radio');
                    chip.setAttribute('aria-checked', String(dirFilter === id));
                }
                chip.dataset.direction = id;
                // A line's pill replaces a branch's narrowing.
                chip.onclick = () => this.pickQueueLine(s, id);
                pills.appendChild(chip);
            }
            host.appendChild(pills);
        }
        if (branch) {
            // The branch's chip beside the lines' ones; × shows the whole queue again.
            const n = counts ? counts.branch[branch] ?? 0 : allNext.filter(q => q.branch === branch).length;
            const chip = this.branchQueueChip(s, branch, n);
            let pills = host.querySelector<HTMLElement>('.research-overview__queue-filters');
            if (!pills) {
                pills = el('div', 'research-overview__filters research-overview__queue-filters');
                host.appendChild(pills);
            } else {
                pills.querySelectorAll('[role="radio"]').forEach(c => c.setAttribute('aria-checked', 'false'));
                pills.querySelectorAll('[aria-pressed]').forEach(c => c.setAttribute('aria-pressed', 'false'));
            }
            // First in the row: the active narrowing, never scrolled out of a narrow row.
            pills.prepend(chip);
            pills.scrollLeft = 0;
        }
        // The filter's row under the lines' ones (spec 180 K2.1): "Filter ▾", the tags picked, Clear filter.
        const clearTags = (): void => {
            clearQueueFilter(s, true);
            // A phone's sheet holds the lines too: cleared with the rest.
            if (isMobile() && !branch && dirFilter !== 'all') this.setWorkingLine('all');
            else this.renderResearchOverview();
        };
        // The row's tags (a task's kind, "up next", its line) add themselves to the filter.
        const tags: QueueTagPick | null = paged ? {
            kind: (k) => { addQueueFilterKind(s, k); this.renderResearchOverview(); },
            next: () => { pickQueueFilterState(s, 'next-own', false); this.renderResearchOverview(); },
            line: (id) => this.pickQueueLine(s, id, true),
        } : null;
        if (paged) {
            const searchList = search?.applied ? requestQueueList(base, { ...(filter ?? {}), q: search.applied }, 'search') : null;
            const ownSeen = queueOwnNextCount([...allNext, ...(list?.items ?? [])], list ? list.next !== null : s.queueMore > 0);
            const shownTotal = ownNextApp ? ownSeen.n : list?.total ?? (filter ? null : nextCount);
            const row = this.queueFilterRowFor(s, {
                multi, linesMany, lineOptions, lineOn, branch, kinds: fKinds, state: fState, ownSeen,
                kindCounts: searchList && searchList.total !== null ? searchList.counts?.kind ?? null : listCounts?.kind ?? null,
                searching: !!search?.applied, ownTotal: fState === 'next-own' && !ownNextApp ? list?.total ?? null : null,
                shown: shownTotal, clear: clearTags,
            }, pickBtn);
            if (row) host.appendChild(row);
        } else if (pickBtn) {
            const row = queueFilterRow(null, [pickBtn]);
            if (row) host.appendChild(row);
        }
        if (search && this.appendQueueSearchResult(host, s, search, { base, branch, multi, narrow: filter, lines: narrowing.lines, kinds: fKinds, tags })) return;
        // A row per direction with its own run above the whole queue's tasks; its own tasks under its filter, said so.
        if (apart) {
            for (const g of lineRunGroups(s.queue, counts, runsAll, s.researches)) {
                if (g.tasks > 0) host.appendChild(this.queueLineRunRow(s, g.research, g.direction, runWithLabel(g.run, { effort: false }) || g.run.agentName, g.tasks));
            }
        }
        if (filterRun) {
            const at = Date.parse(filterRun.since);
            const time = Number.isFinite(at) ? formatLiveClock(at, researchNow(), getCurrentLanguage()) : '';
            host.appendChild(el('p', 'research-queue__line-run-filtered', L.queueLineRunFiltered(runWithLabel(filterRun, { effort: false }) || filterRun.agentName, time)));
        }
        // "Select all the filter shows" above the list ("Select all N" added once the pages' count is known).
        const pickHead = picking ? this.queuePickHead(s, [...shownNext, ...shownParked], tagged || !!branch || dirFilter !== 'all', null) : null;
        // The marked tasks outside the queue (spec 194 U4 §4), the overview only: "Out of the queue to reconsider: n · Show ›".
        const reviewOut = directions ? this.reviewQueueOutEl(s) : null;
        if (reviewOut) host.appendChild(reviewOut);
        if (pickHead) host.appendChild(pickHead);
        const ul = el('ul', 'live-panel-list live-queue');
        if (picking) ul.classList.add('is-picking');
        host.appendChild(ul);
        // The showcase's overview: the queue's order and "Process now" under the tasks, greyed (spec 143 K4.1).
        if (directions && inShowcase()) host.appendChild(showcaseQueueActions());
        if (loadingFirst) {
            ul.setAttribute('aria-busy', 'true');
            if (loadShown) ul.classList.add('busy-list-dim');
        }
        if (search) this.queueRowsKeys(ul, search);
        if (list && list.total === null) {
            // The filter's first page not read yet: being read, or failed (try again).
            this.appendQueueListState(ul, list.error, () => {
                retryQueueList(base, list.filter, 'queue');
                this.renderResearchOverview();
            });
            return;
        }
        // Set aside / drop / wake through the bridge where the research can (`queue.state`): no mark, a device too.
        const stateOn = taskStateOffered(s);
        const canTask = stateOn || this.researchLinkAvailable('task');
        // A task's own place (Do next / To the end) is set through the bridge, no mark.
        const canOrder = taskOrderOffered(s);
        // Narrowed to a branch: each task keeps its place in the whole queue,
        // the same number as under the branch (a line's filter counts anew,
        // unless the bridge says each task's place).
        const placeOf = branch ? new Map(allNext.map((q, i) => [q.id, i + 1])) : null;
        // The general run's tasks and a direction's own run's are numbered anew, in the order each takes them.
        const renumbered = apart || !!filterRun;
        const placeAt = (q: LiveQueueItem, i: number): number => renumbered ? i + 1
            : (list || branch || dirFilter === 'all' ? q.pos : undefined) ?? placeOf?.get(q.id) ?? i + 1;
        // One width for every number of the list (the widest place's digits): the texts start in one column.
        const widest = shownNext.reduce((m, q, i) => Math.max(m, placeAt(q, i)), 0);
        if (widest >= 10) ul.style.setProperty('--live-queue-num', `${String(widest).length}ch`);
        const houseTask = this.houseTaskViews();
        // A list's task (spec 190 §9): the list's name and its brief in words, "Open the list ›" after the kind.
        const listTask = this.queueListTaskViews();
        shownNext.forEach((q, i) => {
            const li = el('li', 'live-queue-row');
            li.dataset.task = q.id;
            // With the search: ↓ from its field comes here.
            if (search) li.tabIndex = -1;
            const place = placeAt(q, i);
            const num = el('span', 'live-queue-num', String(place));
            if ((placeOf || list) && !renumbered) num.setAttribute('aria-label', L.branchQueuePos(place));
            li.appendChild(num);
            const house = houseTask(q);
            const listView = house ? null : listTask(q);
            const text = el('span', 'live-queue-text', house?.text ?? listView?.text ?? q.text);
            // The panel, two or more lines at work: the task's line first.
            const glyph = directions ? '' : lineGlyphFor(s, q.research);
            if (glyph) text.prepend(el('span', 'live-queue-dir', `${glyph} `));
            const kind = queueKindTag(q, tags, healthCheckTask(s));
            if (kind) text.append(' ', kind);
            this.appendHouseTaskLink(text, house);
            this.appendQueueListLink(text, listView);
            this.appendQueueHistBack(text, q);
            markQueueNextRow(li, text, q, s, tags);
            const dir = multi ? taskDirectionName(s, q.research) : '';
            if (dir) text.appendChild(queueDirTag(dir, q.research, tags));
            appendQueueNote(text, q, s, picking ? null : this.laterImagesButton(s, q.id));
            // Its answer kept until the agent takes it up (spec 185 §4): the line; the overview its text and actions too.
            this.appendQueueAnswered(text, q, s, directions);
            this.appendQueueInstruction(text, q);
            this.appendReviewQueueMark(text, s, q);
            const problem = this.taskOrderProblem(q.id) || queuePickProblem(s, q.id);
            if (problem) text.appendChild(taskProblemBox(problem, this.taskOrderRetry(q.id)));
            if (this.taskOrderBusy(q.id)) li.setAttribute('aria-busy', 'true');
            if (queuePickFlashing(q.id)) li.classList.add('is-moved');
            li.appendChild(text);
            // Its number, quiet at the row's end: in the overview (the small panel stays compact, its height budgeted).
            const code = directions ? taskCodeEl(q.id) : null;
            if (code) li.appendChild(code);
            // A phone: a long press on the task starts the selection with it (spec 180 §7).
            if (!picking && pickBtn) this.queuePickPress(s, li, q);
            if (picking) this.queuePickRow(s, li, q);
            else if (queueRowMenu(s, q, canTask, canOrder)) {
                const more = el('button', 'live-queue-more', '⋯');
                more.type = 'button';
                more.setAttribute('aria-label', r.taskMenu);
                more.setAttribute('aria-haspopup', 'menu');
                more.dataset.task = q.id;
                // Its place on its way (§4, 4a): the spinner in the ⋯'s place, no menu meanwhile.
                if (!drawRowMoreBusy(more, this.taskOrderView(q.id))) {
                    more.onclick = (e) => {
                        e.stopPropagation();
                        this.openLiveTaskMenu(more, q.id);
                    };
                }
                li.appendChild(more);
            }
            ul.appendChild(li);
        });
        for (const q of shownParked) {
            const li = el('li', 'live-queue-row live-queue-row--parked');
            li.dataset.task = q.id;
            if (search) li.tabIndex = -1;
            const house = houseTask(q);
            const listView = house ? null : listTask(q);
            const text = el('span', 'live-queue-text', `${r.parkedPrefix} ${house?.text ?? listView?.text ?? q.text}`);
            const kind = queueKindTag(q, tags, healthCheckTask(s));
            if (kind) text.append(' ', kind);
            this.appendHouseTaskLink(text, house);
            this.appendQueueListLink(text, listView);
            this.appendQueueHistBack(text, q);
            appendQueueNote(text, q, s, picking ? null : this.laterImagesButton(s, q.id));
            // Its answer kept until the agent takes it up (spec 185 §4): the line; the overview its text and actions too.
            this.appendQueueAnswered(text, q, s, directions);
            this.appendQueueInstruction(text, q);
            this.appendReviewQueueMark(text, s, q);
            const problem = this.taskOrderProblem(q.id) || queuePickProblem(s, q.id);
            if (problem) text.appendChild(taskProblemBox(problem, this.taskOrderRetry(q.id)));
            if (this.taskOrderBusy(q.id)) li.setAttribute('aria-busy', 'true');
            if (queuePickFlashing(q.id)) li.classList.add('is-moved');
            li.appendChild(text);
            const code = directions ? taskCodeEl(q.id) : null;
            if (code) li.appendChild(code);
            if (!picking && pickBtn) this.queuePickPress(s, li, q);
            if (picking) this.queuePickRow(s, li, q);
            else if (canTask) {
                const wake = setResearchActionLabel(el('button', 'link-button live-queue-wake'), r.wake, stateOn ? 'none' : researchLinkMark('task', { taskDo: 'wake' }));
                wake.type = 'button';
                wake.onclick = () => this.runLiveTask(q.id, 'wake');
                li.appendChild(wake);
            }
            ul.appendChild(li);
        }
        // Handed over (spec 201): after the parked, without a place; not while a filter, a search or a choice of tasks narrows the list.
        if (directions && !tagged && !filter && !branch && !search?.applied && !picking) this.appendHandedQueueRows(ul, s);
        // Nothing matches the tags picked: said in the list, with Clear filter (spec 180 §8).
        if (tagged && shownNext.length === 0 && shownParked.length === 0) ul.appendChild(queueFilterEmptyRow(clearTags));
        // The selection's bar under the list (sticky at the overview's bottom).
        const pickBar = picking ? this.queuePickBar(s) : null;
        if (pickBar) host.insertBefore(pickBar, ul.nextSibling);
        // Finished tasks for the agent under the queue (spec 173 U4 §4), the overview only.
        if (directions && !fold.collapsed) this.appendAgentTasksDone(host);
        const open = this.activeResearchLink('open');
        if (paged && counts && !loadingFirst) {
            // How far the list goes: "Load more" (a page) while there is more, the cap said at its end.
            // Only the tasks up next count, as the chips do: a filter's list holds the set-aside ones
            // after them (the research's order), never part of "N of M shown".
            // A kind with a line or a branch: the count of the list read (the status counts each alone).
            // Several kinds or lines, a state: the count of the list read.
            const kindsF = !!filter && (!!filter.kind || !!filter.kinds);
            const filterNext = !filter ? counts.next
                : filter.kinds || filter.researches || filter.state || filter.own ? undefined
                : filter.kind ? (filter.branch || filter.research ? undefined : counts.kind?.[filter.kind] ?? 0)
                : filter.branch ? counts.branch[filter.branch] : filter.research ? counts.research[filter.research] : undefined;
            // "Up next" picked here (no `queue.ownNext`): those read so far, more while the last read is one of them.
            const own = ownNextApp ? queueOwnNextCount([...allNext, ...(list?.items ?? [])], list ? list.next !== null : s.queueMore > 0) : null;
            const total = own ? own.n : apart && !kindsF ? nextCount : list ? filterNext ?? list.total ?? 0 : counts.next;
            const parkedOnly = fState === 'parked';
            const has = parkedOnly ? parked.length : list || apart || fState ? next.length : allNext.length;
            const more = own ? own.plus : list ? list.next !== null && has < total : allNext.length < counts.next;
            const loadPage = (): void => loadMoreQueueList(base, filter ?? whole, 'queue', filter ? undefined : { items: allNext, total: counts.next });
            if (picking && pickHead && !own && !parkedOnly) {
                // "Select all N" (D1): the pages read to the cap, then every task shown picked.
                const shownIds = [...shownNext, ...shownParked].filter(q => !queueTaskAtWork(s, q)).map(q => q.id);
                if (queuePickAllPending(s)) {
                    if (list?.error || !(more && has < QUEUE_ROWS_CAP)) {
                        finishQueuePickAll(s, shownIds, total, QUEUE_ROWS_CAP);
                        queueMicrotask(() => this.renderResearchOverview());
                    } else if (!list?.loading) loadPage();
                }
                const fresh = this.queuePickHead(s, [...shownNext, ...shownParked], tagged || !!branch || dirFilter !== 'all',
                    more ? { total, load: () => { loadPage(); this.renderResearchOverview(); } } : null);
                if (fresh) pickHead.replaceWith(fresh);
            }
            if (list?.error) {
                this.appendQueueListState(ul, list.error, () => {
                    loadMoreQueueList(base, list.filter, 'queue');
                    this.renderResearchOverview();
                });
            } else if (more && has < QUEUE_ROWS_CAP) {
                const li = el('li', 'live-queue-row live-queue-row--more live-queue-row--load');
                const busy = !!list?.loading;
                const btn = el('button', 'link-button live-queue-load', busy ? L.queueLoading : L.queueLoadMore);
                btn.type = 'button';
                btn.dataset.do = 'queue-more';
                if (busy) {
                    // The next page on its way (A212): the spinner before its words, the button locked with its focus.
                    btn.insertAdjacentHTML('afterbegin', busySpinHtml(14));
                    btn.setAttribute('aria-disabled', 'true');
                    li.setAttribute('aria-busy', 'true');
                } else {
                    btn.onclick = () => {
                        loadPage();
                        this.renderResearchOverview();
                        document.querySelector<HTMLElement>('#research-overview .live-queue-load')?.focus({ preventScroll: true });
                    };
                }
                li.appendChild(btn);
                if (!own) li.appendChild(el('span', 'live-queue-shown', L.queueShown(has, total)));
                // Right under the tasks up next (more of them come there), above the set-aside ones (the parked alone: at the end).
                ul.insertBefore(li, parkedOnly ? null : ul.querySelector('.live-queue-row--parked'));
            } else if (has >= QUEUE_ROWS_CAP && total > has) {
                const li = el('li', 'live-queue-row live-queue-row--more live-queue-row--cap');
                li.appendChild(el('span', 'live-queue-shown', L.queueCapNote(has, total)));
                if (open) {
                    const rest = setResearchActionLabel(el('button', 'link-button live-queue-rest'), r.queueMore(total - has), researchLinkMark('open'));
                    rest.type = 'button';
                    rest.onclick = () => this.launchResearchLink(open);
                    li.appendChild(rest);
                }
                ul.insertBefore(li, ul.querySelector('.live-queue-row--parked'));
            }
            return;
        }
        if (hidden > 0 && open) {
            const li = el('li', 'live-queue-row live-queue-row--more');
            const more = setResearchActionLabel(el('button', 'link-button live-queue-rest'), r.queueMore(hidden), researchLinkMark('open'));
            more.type = 'button';
            more.onclick = () => this.launchResearchLink(open);
            li.appendChild(more);
            ul.appendChild(li);
        }
        // The small panel: "Search the queue…" opens the overview's queue with the caret in its field (not on a phone).
        if (!directions && this.canExpandLivePanel() && queueSearchOffered(s)) {
            const link = el('button', 'link-button live-queue-search-link', L.queueSearchLink);
            link.type = 'button';
            link.onclick = () => this.openQueueSearch();
            host.appendChild(link);
        }
    },

    /**
     * A direction with its own run in the whole queue (spec 126 U10 §6, 6a): its glyph, name and tasks, under
     * it who does them with its code, and "Show ›" = the queue's filter of that direction.
     */
    queueLineRunRow(s: LiveSession, id: string, d: LiveDirection | undefined, agent: string, tasks: number): HTMLElement {
        const L = strings.live;
        const row = el('div', 'research-queue__line-run');
        row.dataset.direction = id;
        const glyph = el('span', 'research-queue__line-run-glyph', directionGlyph(d));
        glyph.setAttribute('aria-hidden', 'true');
        row.appendChild(glyph);
        const text = el('div', 'research-queue__line-run-text');
        const head = el('div', 'research-queue__line-run-head');
        head.append(el('strong', undefined, d?.name ?? id), ` · ${L.dirTasks(tasks)}`);
        text.appendChild(head);
        const note = el('div', 'research-queue__line-run-note', `${L.queueLineRunNote(agent)} `);
        note.appendChild(el('span', 'research-overview__run-code research-queue__line-run-code', id));
        text.appendChild(note);
        row.appendChild(text);
        const show = el('button', 'link-button research-queue__line-run-show', L.queueLineRunShow);
        show.type = 'button';
        show.setAttribute('aria-label', `${L.queueLineRunShow.replace(/\s*›\s*$/, '')}: ${d?.name ?? id}`);
        show.onclick = () => {
            setQueueBranchFilter(s, null);
            this.setWorkingLine(id);
        };
        row.appendChild(show);
        return row;
    },

    /**
     * The control on the right of the overview's Queue heading (null: none). Its
     * being there also puts the queue's count into the title ("QUEUE · 1 240").
     */
    queueHeadAction(s: LiveSession): HTMLElement | null {
        // "Work on the queue…" (spec 052 §5), or "At work ›" while the research works.
        const work = this.queueWorkHead(s);
        // "Task for the agent…" before it (spec 173 U4 §1): only where a task can be given now (greyed: none, N1).
        if (this.agentTaskGate() !== 'on') return work;
        const box = el('span', 'queue-head-acts');
        box.style.display = 'contents';
        const inMenu = queueHeadInMenu === queueHeadKey();
        if (!inMenu) box.appendChild(this.queueTaskButton());
        if (work) {
            box.appendChild(work);
            if (work.dataset.offer) box.dataset.offer = work.dataset.offer;
        }
        if (inMenu) box.appendChild(this.queueHeadMore());
        return box;
    },

    /**
     * The tag "Instruction" after a running task in Now (spec 173 U4 §4): the session's task is a queued task with
     * the person's own instruction, or a task for the agent at work by the research's list (matched by its text).
     */
    nowInstructionTag(s: LiveSession, task: string): HTMLElement | null {
        if (!task || !s.features?.includes(TASK_INSTRUCTION_FEATURE)) return null;
        const t = task.trim();
        const ours = s.queue.some(q => (q.taskKind === 'instruction' || !!q.instruction) && q.text.trim() === t)
            || this.agentTasksCached().some(x => x.state === 'doing' && x.text.trim() === t);
        return ours ? instructionTag() : null;
    },

    /** "Task for the agent… AI" of the Queue's heading: its dialog without materials. */
    queueTaskButton(): HTMLButtonElement {
        const btn = el('button', 'queue-work-btn queue-task-btn');
        btn.type = 'button';
        btn.setAttribute('aria-haspopup', 'dialog');
        btn.innerHTML = researchBridgeActionLabel(strings.agentTask.act, 'agent-task');
        btn.onclick = (e) => {
            e.stopPropagation();
            this.openAgentTaskDialog({ items: [], from: 'queue' });
        };
        return btn;
    },

    /** The heading's ⋯ when "Task for the agent…" does not fit beside its title (de, 1024, the own window's columns). */
    queueHeadMore(): HTMLButtonElement {
        const more = el('button', 'research-overview__window live-section__more', '⋯');
        more.type = 'button';
        more.setAttribute('aria-label', strings.agentTask.headMore);
        more.title = strings.agentTask.headMore;
        more.setAttribute('aria-haspopup', 'menu');
        more.setAttribute('aria-expanded', 'false');
        more.onclick = (e) => {
            e.stopPropagation();
            this.openQueueHeadMenu(more);
        };
        return more;
    },

    /**
     * After the Queue's heading is drawn: "Task for the agent…" that does not fit (the row overflows, or its tail
     * wraps under the title) goes into ⋯, kept so for this language and width (the heading does not jump).
     */
    fitQueueHead(action: HTMLElement): void {
        const btn = action.querySelector<HTMLElement>('.queue-task-btn');
        if (!btn) return;
        requestAnimationFrame(() => {
            const row = btn.closest<HTMLElement>('.live-section__headrow');
            if (!row || !btn.isConnected) return;
            const head = row.querySelector<HTMLElement>('.live-section__head');
            const tail = btn.closest<HTMLElement>('.live-section__tail') ?? btn;
            const wraps = !!head && tail.getBoundingClientRect().top >= head.getBoundingClientRect().bottom - 1;
            const nameCut = !!head && head.scrollWidth > head.clientWidth + 1;
            if (row.scrollWidth <= row.clientWidth + 1 && !wraps && !nameCut) return;
            queueHeadInMenu = queueHeadKey();
            const more = this.queueHeadMore();
            const work = btn.nextElementSibling;
            btn.remove();
            if (work) work.after(more);
            else action.appendChild(more);
        });
    },

    /** The ⋯ menu of the Queue's heading: its one item, "Task for the agent… AI". */
    openQueueHeadMenu(anchor: HTMLElement): void {
        const wasOpen = document.getElementById('live-task-menu')?.dataset.task === '';
        this.closeLiveTaskMenu();
        if (wasOpen) return;
        const menu = el('div', 'context-menu live-task-menu queue-head-menu');
        menu.id = 'live-task-menu';
        menu.dataset.task = '';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', strings.agentTask.headMore);
        const item = el('div', 'context-menu-item');
        item.setAttribute('role', 'menuitem');
        item.tabIndex = -1;
        item.dataset.action = 'agent-task';
        item.innerHTML = researchBridgeActionLabel(strings.agentTask.act, 'agent-task');
        const go = (): void => {
            this.closeLiveTaskMenu();
            this.openAgentTaskDialog({ items: [], from: 'queue' });
        };
        item.onclick = go;
        item.onkeydown = (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
        };
        menu.appendChild(item);
        document.body.appendChild(menu);
        anchor.setAttribute('aria-expanded', 'true');
        const rect = anchor.getBoundingClientRect();
        const left = Math.max(8, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8));
        const below = rect.bottom + 4;
        const top = below + menu.offsetHeight > window.innerHeight - 8 ? rect.top - menu.offsetHeight - 4 : below;
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;
        item.focus();
        const onKey = (e: KeyboardEvent): void => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopImmediatePropagation();
            this.closeLiveTaskMenu();
            anchor.focus();
        };
        const onDown = (e: Event): void => {
            if (!menu.contains(e.target as Node)) this.closeLiveTaskMenu();
        };
        document.addEventListener('keydown', onKey, true);
        const arm = setTimeout(() => document.addEventListener('mousedown', onDown, true), 0);
        liveTaskMenuCleanup = () => {
            clearTimeout(arm);
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('mousedown', onDown, true);
            anchor.setAttribute('aria-expanded', 'false');
        };
    },

    /**
     * A queued task with the person's own instruction (spec 173 U4 §4): the second line (its materials, where and
     * when it was given) with "Whole instruction" / "Less"; open, the rest of the instruction and its materials.
     */
    appendQueueInstruction(text: HTMLElement, q: LiveQueueItem): void {
        const ins = q.instruction;
        if (!ins) return;
        const s = strings.agentTask;
        // The queue of `/status` says no time (`instruction {text, materials, from}`): the task's own, as `GET /tasks` says it.
        const given = ins.at ?? this.agentTasksCached().find(t => t.id === q.id)?.created;
        const at = given ? Date.parse(given) : NaN;
        const when = Number.isFinite(at) ? formatLiveClock(at, researchNow(), getCurrentLanguage()) : '';
        const made = (ins.from === 'cli' ? s.madeTerm(when) : s.madeApp(when)).trim();
        const note = el('span', 'live-queue-note live-queue-instr-note', ins.materials.length ? `${s.mats(ins.materials.length)} · ${made}` : made);
        text.appendChild(note);
        const rest = instructionRest(ins.text, q.text);
        if (!rest && !ins.materials.length) return;
        const open = queueInstructionOpen(q.id);
        const toggle = el('button', 'link-button live-queue-instr-toggle', open ? s.less : s.whole);
        toggle.type = 'button';
        toggle.setAttribute('aria-expanded', String(open));
        // A redraw of the research followed live (a poll, the sync state's refresh) keeps the focus on it (keepKeyFocus).
        toggle.dataset.focusKey = `queue-instr:${q.id}`;
        toggle.onclick = (e) => {
            e.stopPropagation();
            toggleQueueInstruction(q.id);
            this.renderResearchOverview();
            document.querySelector<HTMLElement>(`#research-overview li.live-queue-row[data-task="${CSS.escape(q.id)}"] .live-queue-instr-toggle`)?.focus({ preventScroll: true });
        };
        note.appendChild(toggle);
        if (!open) return;
        const box = el('div', 'live-queue-instr');
        if (rest) box.appendChild(el('p', 'live-queue-instr-text', rest));
        const mc = this.materialsContext();
        if (ins.materials.length && mc) {
            const list = cachedMaterialList(mc.treeId);
            const strip = el('ul', 'mdlg-task-strip');
            const gone: string[] = [];
            const items = ins.materials.map(id => {
                const file = list?.files.find(f => f.id === id);
                return file && list ? materialFileItem(file, list) : null;
            });
            ins.materials.forEach((id, i) => {
                const item = items[i];
                const li = el('li', 'mdlg-task-file');
                li.dataset.material = id;
                const tile = previewEl(mc, item, 'mdlg-sort-preview');
                if (item) {
                    tile.title = item.title;
                    tile.setAttribute('role', 'button');
                    tile.tabIndex = 0;
                    tile.setAttribute('aria-label', item.title);
                    const view = (): void => {
                        const shown = items.filter((x): x is NonNullable<typeof x> => !!x);
                        this.openMaterialItems(shown, Math.max(0, shown.indexOf(item)), { where: 'section', label: s.kind });
                    };
                    tile.onclick = (e) => { e.stopPropagation(); view(); };
                    tile.onkeydown = (e) => {
                        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); view(); }
                    };
                } else if (list) {
                    // The research no longer has it (the list read and the file not in it).
                    li.classList.add('is-gone');
                    gone.push(id);
                }
                li.appendChild(tile);
                strip.appendChild(li);
            });
            box.appendChild(strip);
            for (const id of gone) box.appendChild(el('span', 'live-queue-note', s.gone(id)));
        }
        text.appendChild(box);
    },

    /**
     * "Finished tasks for the agent (n)" under the Queue (spec 173 U4 §4, N3): folded, read only when unfolded
     * (the list kept a minute); each row its state, time and summary, "Show changes" when done or undone.
     */
    appendAgentTasksDone(host: HTMLElement): void {
        if (!this.agentTaskReadOn()) return;
        const s = strings.agentTask;
        const open = agentTasksDoneOpen();
        const known = this.agentTasksCached();
        const finished = known.filter(t => t.state === 'done' || t.state === 'dropped' || !!t.undone);
        // Not read yet and folded: the count comes with the first read (asked in the background, a minute's memory).
        if (!known.length) {
            void this.agentTasksKnown().then(list => {
                if (list?.some(t => t.state === 'done' || t.state === 'dropped' || !!t.undone)) this.renderResearchOverview();
            });
            if (!open) return;
        }
        if (!finished.length && !open) return;
        const box = el('div', 'research-queue__done');
        const head = el('button', 'link-button research-overview__group-more', `${s.doneHead(finished.length)} ${open ? '▾' : '›'}`);
        head.type = 'button';
        head.setAttribute('aria-expanded', String(open));
        head.onclick = (e) => {
            e.stopPropagation();
            setAgentTasksDoneOpen(!open);
            if (!open) void this.agentTasksKnown().then(() => this.renderResearchOverview());
            this.renderResearchOverview();
            document.querySelector<HTMLElement>('#research-overview .research-queue__done > .research-overview__group-more')?.focus({ preventScroll: true });
        };
        box.appendChild(head);
        if (open && finished.length) {
            const ul = el('ul', 'live-panel-list live-queue');
            const now = researchNow();
            const lang = getCurrentLanguage();
            for (const t of [...finished].sort((a, b) => (Date.parse(b.undone?.at ?? b.at) || 0) - (Date.parse(a.undone?.at ?? a.at) || 0))) {
                const li = el('li', 'live-queue-row');
                li.dataset.task = t.id;
                const text = el('span', 'live-queue-text', t.text);
                const state = t.undone ? 'undone' : t.state;
                const atIso = t.undone?.at ?? t.at;
                const at = Date.parse(atIso);
                const parts = [s.st[state] ?? state, Number.isFinite(at) ? formatLiveClock(at, now, lang) : '', t.result ?? ''].filter(Boolean);
                text.appendChild(el('span', 'live-queue-note live-queue-state', parts.join(' · ')));
                li.appendChild(text);
                const code = taskCodeEl(t.id);
                if (code) li.appendChild(code);
                if (t.state === 'done' || t.undone) {
                    const show = el('button', 'link-button live-queue-changes', s.showChanges);
                    show.type = 'button';
                    show.onclick = (e) => {
                        e.stopPropagation();
                        this.openAgentTaskChanges(t.id);
                    };
                    li.appendChild(show);
                }
                ul.appendChild(li);
            }
            box.appendChild(ul);
        }
        host.appendChild(box);
    },

    /**
     * A line's pill (or a row's line tag, `add`) of the overview's Queue: with `queue.kinds` a toggle of the
     * lines picked at once ("or"; a tag only adds), else that line alone; All: every line. A branch's narrowing goes.
     */
    pickQueueLine(s: LiveSession, id: string, add = false): void {
        setQueueBranchFilter(s, null);
        if (id === 'all' || !queueManyTags(s)) {
            this.setWorkingLine(id);
            return;
        }
        const now = queueLinesNarrowed(queueDirectionFilter(s), queueFilterLinesOf(s));
        if (add && now.includes(id)) return;
        const lines = now.includes(id) ? now.filter(x => x !== id) : [...now, id];
        if (lines.length < 2) {
            this.setWorkingLine(lines[0] ?? 'all');
            return;
        }
        // Two or more: no line selected (the panel and the tree light none), the lines kept by the filter.
        this.setWorkingLine('all');
        setQueueFilterLines(s, lines);
        this.renderResearchOverview();
    },

    /**
     * The Queue's filter row (spec 180 K2.1–K2.3; null: nothing to filter): its popover's groups (a phone's sheet
     * also the lines, whose row is hidden there), the tags picked beside "Filter ▾", the tasks shown.
     */
    queueFilterRowFor(s: LiveSession, o: {
        multi: boolean; linesMany: boolean; lineOptions: () => [string, string, number][]; lineOn: (id: string) => boolean;
        branch: string | null; kinds: QueueTaskKind[]; state: QueueStateFilter | null; ownSeen: { n: number; plus: boolean };
        kindCounts: Partial<Record<QueueTaskKind, number>> | null; searching: boolean; ownTotal: number | null;
        shown: number | null; clear: () => void;
    }, pick: HTMLElement | null = null): HTMLElement | null {
        const L = strings.live;
        const phone = isMobile();
        const many = queueManyTags(s);
        const redraw = (): void => this.renderResearchOverview();
        const groups: QueueFilterGroup[] = [];
        const tags: QueueFilterChip[] = [];
        // The lines (a phone only: the lines' row is hidden there), also beside a branch's narrowing (its chip stays
        // in its row; a line picked here replaces it).
        if (phone && o.multi) {
            const chips = o.lineOptions().map(([id, label, n]): QueueFilterChip => ({
                id: `line:${id}`, label, count: String(n), on: o.lineOn(id), data: { direction: id },
                pick: () => this.pickQueueLine(s, id),
            }));
            groups.push({ id: 'lines', title: L.queueFilterLines, one: !o.linesMany, chips });
            for (const c of chips) if (c.on && c.data.direction !== 'all') tags.push({ ...c, count: undefined });
        }
        if (queueKindsSaid(s)) {
            const chips = queueKindChips(s.queueCounts, o.kinds, o.kindCounts).map(({ kind, n }): QueueFilterChip => ({
                id: `kind:${kind}`, label: queueKindName(kind), count: String(n), on: o.kinds.includes(kind),
                empty: o.searching && !!o.kindCounts && n === 0, data: { taskKind: kind },
                pick: () => { toggleQueueFilterKind(s, kind); redraw(); },
            }));
            groups.push({ id: 'kinds', title: L.taskKindLabel, one: !many, oneSaid: !many && chips.length > 1, chips });
            for (const c of chips) if (c.on) tags.push({ ...c, count: undefined });
        }
        // The state, always one at a time: the tasks put up next, the parked ones (each only when there are some).
        const state: QueueFilterChip[] = [];
        const nextN = o.ownTotal ?? o.ownSeen.n;
        if (queueNextOffered(s) && (nextN > 0 || o.state === 'next-own')) {
            state.push({
                id: 'state:next-own', label: L.queueStateNext, count: `${nextN}${o.ownTotal === null && o.ownSeen.plus ? '+' : ''}`,
                on: o.state === 'next-own', data: { queueState: 'next-own' },
                pick: () => { pickQueueFilterState(s, 'next-own'); redraw(); },
            });
        }
        const parkedN = s.queueCounts?.parked ?? 0;
        if (parkedN > 0 || o.state === 'parked') {
            state.push({
                id: 'state:parked', label: L.queueStateParked, count: String(parkedN), on: o.state === 'parked', data: { queueState: 'parked' },
                pick: () => { pickQueueFilterState(s, 'parked'); redraw(); },
            });
        }
        if (state.length > 0) {
            groups.push({ id: 'state', title: L.queueFilterState, one: true, chips: state });
            for (const c of state) if (c.on) tags.push({ ...c, count: undefined });
        }
        return queueFilterRow({ groups, tags, count: tags.length, shown: o.shown, clear: o.clear }, pick ? [pick] : [], phone);
    },

    /**
     * The search's answer under the field (`queue.search`): the line saying what
     * was found, then its tasks. False: nothing searched (or the first answer not
     * read yet), the queue itself is drawn (dimmed while a search is typed or read).
     */
    appendQueueSearchResult(host: HTMLElement, s: LiveSession, search: QueueSearch,
        o: { base: string; branch: string | null; multi: boolean; narrow: QueueFilter | null; lines: readonly string[]; kinds: readonly QueueTaskKind[]; tags: QueueTagPick | null }): boolean {
        const L = strings.live;
        if (!search.applied) {
            search.shown = null;
            markQueueSearchPending(search.typing);
            return false;
        }
        // The chips and the filter narrow the search too: the tasks of the chips and tags that match the text.
        const filter: QueueFilter = { ...(o.narrow ?? {}), q: search.applied };
        const kindName = o.kinds.map(queueKindName).join(', ');
        const list = requestQueueList(o.base, filter, 'search');
        const read = list.total !== null;
        if (read) search.shown = list;
        const failed = !read && !!list.error;
        markQueueSearchPending(search.typing || (!read && !failed));
        const narrowed = o.branch ? branchName(o.branch) : o.lines.map(id => taskDirectionName(s, id) || id).join(', ');
        const line = el('div', 'research-overview__queue-result');
        const cancel = (): HTMLElement => {
            const b = el('button', 'link-button research-overview__queue-cancel', L.queueSearchCancel);
            b.type = 'button';
            b.onclick = () => clearQueueSearch();
            return b;
        };
        if (failed) {
            // The bridge failed or is busy: why, and Try again; the text stays in the field.
            line.classList.add('is-error');
            line.appendChild(el('span', 'research-overview__queue-result-text', list.error === 'busy' ? L.queueSearchBusy : L.queueSearchErr));
            const retry = el('button', 'link-button live-queue-retry', L.dirRetry);
            retry.type = 'button';
            retry.dataset.do = 'queue-retry';
            retry.onclick = () => {
                retryQueueList(o.base, filter, 'search');
                this.renderResearchOverview();
            };
            line.appendChild(retry);
            host.appendChild(line);
            return true;
        }
        const drawn = read ? list : search.shown;
        if (!drawn || drawn.total === null) {
            // The first answer not read yet: the queue stays, dimmed.
            search.shown = null;
            return false;
        }
        const total = drawn.total;
        let said: string;
        if (total > 0 || drawn.items.length > 0) {
            said = L.queueSearchFound(total) + (narrowed ? ` · ${L.queueSearchInDir(narrowed)}` : '')
                + (kindName ? ` · ${L.queueSearchInKind(kindName)}` : '');
            line.appendChild(el('span', 'research-overview__queue-result-text', said));
        } else if (drawn.elsewhere) {
            // A task's number outside the queue: where it is now.
            const state = L.queueState[drawn.elsewhere.state] ?? drawn.elsewhere.state;
            said = L.queueSearchElsewhere(drawn.elsewhere.id, state);
            line.append(el('span', 'research-overview__queue-result-text', said), cancel());
        } else {
            said = narrowed ? L.queueSearchNoneDir(narrowed) : kindName ? L.queueSearchNoneKind(kindName) : L.queueSearchNone;
            line.appendChild(el('span', 'research-overview__queue-result-text', said));
            if (!narrowed && kindName) {
                // The same text among every kind: the kind's chip cleared.
                const all = el('button', 'link-button research-overview__queue-all', L.queueSearchAllKinds);
                all.type = 'button';
                all.dataset.do = 'all-kinds';
                all.onclick = () => {
                    setQueueFilterKinds(s, []);
                    this.renderResearchOverview();
                    activeQueueSearch()?.input.focus({ preventScroll: true });
                };
                line.appendChild(all);
            }
            if (narrowed) {
                // The same text in the whole queue: the chip back on All.
                const all = el('button', 'link-button research-overview__queue-all', L.queueSearchAllDirs);
                all.type = 'button';
                all.onclick = () => {
                    setQueueBranchFilter(s, null);
                    this.setWorkingLine('all');
                    activeQueueSearch()?.input.focus({ preventScroll: true });
                };
                line.appendChild(all);
            }
            line.appendChild(cancel());
        }
        host.appendChild(line);
        if (read) sayQueueSearch(list.key, said);
        if (drawn.items.length === 0) return true;
        const ul = el('ul', 'live-panel-list live-queue research-overview__queue-found');
        host.appendChild(ul);
        this.queueRowsKeys(ul, search);
        // The selection over what was found: its boxes, "Select all the filter shows", its bar.
        const picking = queuePickOn(s);
        if (picking) {
            const found = [...drawn.items.filter(q => q.state === 'next'), ...drawn.items.filter(q => q.state === 'parked')];
            noteQueuePickShown(s, found);
            const head = this.queuePickHead(s, found, true, null);
            if (head) host.insertBefore(head, ul);
            ul.classList.add('is-picking');
        }
        this.appendQueueSearchRows(ul, s, drawn, o.multi, o.tags, picking);
        const pickBar = picking ? this.queuePickBar(s) : null;
        if (pickBar) host.appendChild(pickBar);
        const has = drawn.items.length;
        if (drawn === list && list.error) {
            this.appendQueueListState(ul, list.error, () => {
                loadMoreQueueList(o.base, filter, 'search');
                this.renderResearchOverview();
            });
        } else if (drawn.next !== null && has < total && has < QUEUE_ROWS_CAP) {
            const li = el('li', 'live-queue-row live-queue-row--more live-queue-row--load');
            const busy = !!drawn.loading;
            const btn = el('button', 'link-button live-queue-load', busy ? L.queueLoading : L.queueLoadMore);
            btn.type = 'button';
            btn.dataset.do = 'queue-more';
            if (busy) {
                // The next page on its way (A212): the spinner before its words, the button locked with its focus.
                btn.insertAdjacentHTML('afterbegin', busySpinHtml(14));
                btn.setAttribute('aria-disabled', 'true');
                li.setAttribute('aria-busy', 'true');
            } else if (drawn === list) {
                btn.onclick = () => {
                    loadMoreQueueList(o.base, filter, 'search');
                    this.renderResearchOverview();
                    document.querySelector<HTMLElement>('#research-overview .live-queue-load')?.focus({ preventScroll: true });
                };
            }
            li.append(btn, el('span', 'live-queue-shown', L.queueShown(has, total)));
            ul.insertBefore(li, ul.querySelector('.live-queue-row--parked'));
        } else if (has >= QUEUE_ROWS_CAP && total > has) {
            const li = el('li', 'live-queue-row live-queue-row--more live-queue-row--cap');
            li.appendChild(el('span', 'live-queue-shown', L.queueCapNote(has, total)));
            ul.insertBefore(li, ul.querySelector('.live-queue-row--parked'));
        }
        return true;
    },

    /** The tasks found: the queue's rows with the task's number under the text (lit when the number or the person matched). */
    appendQueueSearchRows(ul: HTMLElement, s: LiveSession, list: QueueList, multi: boolean, tags: QueueTagPick | null = null, picking = false): void {
        const r = strings.research;
        const L = strings.live;
        // Set aside / drop / wake through the bridge where the research can (`queue.state`): no mark, a device too.
        const stateOn = taskStateOffered(s);
        const canTask = stateOn || this.researchLinkAvailable('task');
        const canOrder = taskOrderOffered(s);
        // Set-aside ones last (the research's order), without a place.
        const items = [...list.items.filter(q => q.state === 'next'), ...list.items.filter(q => q.state === 'parked')];
        const houseTask = this.houseTaskViews();
        // A list's task (spec 190 §9): the list's name and its brief in words, "Open the list ›" after the kind.
        const listTask = this.queueListTaskViews();
        const widest = items.reduce((m, q) => Math.max(m, q.pos ?? 0), 0);
        if (widest >= 10) ul.style.setProperty('--live-queue-num', `${String(widest).length}ch`);
        for (const q of items) {
            const parked = q.state === 'parked';
            const li = el('li', `live-queue-row${parked ? ' live-queue-row--parked' : ''}`);
            li.dataset.task = q.id;
            li.tabIndex = -1;
            const place = !parked ? q.pos : undefined;
            // Found by its place in the queue (`match: "pos"`, a search for 12 or #12): the number lit as a match.
            const posMatch = place !== undefined && list.match?.[q.id] === 'pos';
            const num = el('span', `live-queue-num${posMatch ? ' live-queue-num--match' : ''}`, place !== undefined ? String(place) : '–');
            if (place !== undefined) num.setAttribute('aria-label', L.branchQueuePos(place));
            li.appendChild(num);
            const house = houseTask(q);
            const listView = house ? null : listTask(q);
            const text = el('span', 'live-queue-text', house?.text ?? listView?.text ?? q.text);
            const kind = queueKindTag(q, tags, healthCheckTask(s));
            if (kind) text.append(' ', kind);
            this.appendHouseTaskLink(text, house);
            this.appendQueueListLink(text, listView);
            this.appendQueueHistBack(text, q);
            if (!parked) markQueueNextRow(li, text, q, s, tags);
            const dir = multi ? taskDirectionName(s, q.research) : '';
            if (dir) text.appendChild(queueDirTag(dir, q.research, tags));
            appendQueueNote(text, q, s, this.laterImagesButton(s, q.id));
            if (!parked) this.appendQueueAnswered(text, q, s, true);
            this.appendReviewQueueMark(text, s, q);
            // The task's number (lit when it matched), the person who matched, "deferred".
            const how = list.match?.[q.id];
            const meta = el('span', 'live-queue-meta');
            meta.appendChild(el('span', how === 'id' ? 'research-queue__match' : 'live-queue-id', q.id));
            if (how === 'person' && q.person) {
                const p = personByRefn(q.person);
                meta.appendChild(el('span', 'research-queue__match', p ? `${q.person} ${shownName(p)}` : q.person));
            }
            if (parked) meta.appendChild(el('span', 'research-queue__deferred', L.queueTagDeferred));
            text.appendChild(meta);
            const problem = this.taskOrderProblem(q.id) || queuePickProblem(s, q.id);
            if (problem) text.appendChild(taskProblemBox(problem, this.taskOrderRetry(q.id)));
            if (this.taskOrderBusy(q.id)) li.setAttribute('aria-busy', 'true');
            li.appendChild(text);
            if (!picking) this.queuePickPress(s, li, q);
            if (picking) this.queuePickRow(s, li, q);
            else if (!parked && queueRowMenu(s, q, canTask, canOrder)) {
                const more = el('button', 'live-queue-more', '⋯');
                more.type = 'button';
                more.setAttribute('aria-label', r.taskMenu);
                more.setAttribute('aria-haspopup', 'menu');
                more.dataset.task = q.id;
                // Its place on its way (§4, 4a): the spinner in the ⋯'s place, no menu meanwhile.
                if (!drawRowMoreBusy(more, this.taskOrderView(q.id))) {
                    more.onclick = (e) => {
                        e.stopPropagation();
                        this.openLiveTaskMenu(more, q.id);
                    };
                }
                li.appendChild(more);
            } else if (parked && canTask) {
                const wake = setResearchActionLabel(el('button', 'link-button live-queue-wake'), r.wake, stateOn ? 'none' : researchLinkMark('task', { taskDo: 'wake' }));
                wake.type = 'button';
                wake.onclick = () => this.runLiveTask(q.id, 'wake');
                li.appendChild(wake);
            }
            ul.appendChild(li);
        }
    },

    /** The rows under the search's field: ↑/↓ from row to row, ↑ from the first back to the field. */
    queueRowsKeys(ul: HTMLElement, search: QueueSearch): void {
        ul.addEventListener('keydown', (e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            const row = (e.target as HTMLElement | null)?.closest<HTMLElement>('li.live-queue-row[data-task]');
            if (!row || e.target !== row) return;
            const rows = [...ul.querySelectorAll<HTMLElement>(':scope > li.live-queue-row[data-task]')];
            const i = rows.indexOf(row);
            e.preventDefault();
            if (e.key === 'ArrowDown') rows[i + 1]?.focus();
            else if (i > 0) rows[i - 1].focus();
            else search.input.focus();
        });
    },

    /** A list of the queue not read: "Loading tasks…", or why it failed with Try again. */
    appendQueueListState(host: HTMLElement, error: 'busy' | 'failed' | null, retry: () => void): void {
        const L = strings.live;
        const tag = host.tagName === 'UL' ? 'li' : 'div';
        const row = el(tag, `live-queue-state${error ? ' is-error' : ''}`);
        if (!error) {
            row.setAttribute('aria-busy', 'true');
            row.setAttribute('role', 'status');
            row.appendChild(el('span', 'live-queue-state__text', L.queueLoading));
        } else {
            row.appendChild(el('span', 'live-queue-state__text', error === 'busy' ? L.queueLoadBusy : L.queueLoadFailed));
            const btn = el('button', 'link-button live-queue-retry', L.dirRetry);
            btn.type = 'button';
            btn.dataset.do = 'queue-retry';
            btn.onclick = (e) => {
                e.stopPropagation();
                retry();
                document.querySelector<HTMLElement>(`#research-overview .live-queue-state[aria-busy="true"], #research-overview .live-queue-load`)
                    ?.focus?.({ preventScroll: true });
            };
            row.appendChild(btn);
        }
        host.appendChild(row);
    },

    /** Pages of the queue came (or failed): the overview drawn again, the focus kept on "Load more" or moved to the rows it brought. */
    queueListsChanged(draw?: () => void): void {
        const a = document.activeElement as HTMLElement | null;
        const fromLoad = !!a?.matches?.('#research-overview .live-queue-load, #research-overview .live-queue-retry');
        const before = fromLoad ? document.querySelectorAll('#research-overview .live-queue > .live-queue-row:not(.live-queue-row--more)').length : 0;
        // `draw`: the overview's own window draws its states over the overview too (greyed while the main window is closed).
        if (draw) draw();
        else this.renderResearchOverview();
        const now = document.activeElement;
        if (!fromLoad || (now && now !== document.body && now.isConnected)) return;
        const load = document.querySelector<HTMLElement>('#research-overview .live-queue-load');
        if (load) {
            load.focus({ preventScroll: true });
            return;
        }
        // The list's end: the first task it brought (its ⋯), else the list's last control.
        const rows = [...document.querySelectorAll<HTMLElement>('#research-overview .live-queue > .live-queue-row:not(.live-queue-row--more)')];
        const first = rows[before] ?? rows[rows.length - 1];
        first?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    },

    /** Park / drop / wake a queued task in the research. */
    runLiveTask(task: string, what: 'park' | 'drop' | 'wake'): void {
        this.closeLiveTaskMenu();
        // Through the bridge where the research can (`queue.state`, spec 157 K1.4): no terminal, a device too.
        if (taskStateOffered(researchSession())) { void this.changeTaskState(task, what); return; }
        const url = this.activeResearchLink('task', { task, taskDo: what });
        if (url) this.launchResearchLink(url);
    },

    /**
     * The small ⋯ menu of a queued task: Park / Drop (in the research). Escape or a click elsewhere closes it.
     * `again`: drawn anew after a panel redraw (a phone's sheet stands at once, without sliding up again).
     */
    openLiveTaskMenu(anchor: HTMLElement, task: string, again = false): void {
        const wasOpen = document.getElementById('live-task-menu')?.dataset.task === task;
        this.closeLiveTaskMenu();
        if (wasOpen) return;
        const r = strings.research;
        const menu = el('div', 'context-menu live-task-menu');
        menu.id = 'live-task-menu';
        menu.dataset.task = task;
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', r.taskMenu);
        // The followed research, else the one viewed through its bridge without following (spec 057 §7).
        const s = researchSession();
        const q = liveQueueItem(s, task);
        // `queue.next`: "Do next" (exact Undo) first, also without branches; not for a task first already, at work or set aside.
        const { next: nextOn, orders: allOrders } = taskMenuOrders(s, q);
        // An answered task is first already (spec 185 §5): its answer's change and take-back instead of "Do next".
        const answered = s && q?.answered && !queueAnswerTaken(s, q.id) && queueAnswerEditable(s) ? q.answered : null;
        const orders = answered ? allOrders.filter(o => o !== 'next') : allOrders;
        // On a phone, with `queue.next`: a sheet at the bottom titled by the task.
        const sheet = nextOn && !!q && window.matchMedia('(max-width: 640px)').matches;
        if (sheet && q) {
            // The app's bottom sheet: its handle on top, over a darkened window (bottom-sheet.ts).
            menu.classList.add('live-task-menu--sheet', 'bottom-sheet');
            const handle = el('div', 'bottom-sheet-handle');
            handle.setAttribute('aria-hidden', 'true');
            menu.appendChild(handle);
            const title = el('div', 'live-task-menu__title');
            title.append(el('span', 'live-task-menu__num', q.id), document.createTextNode(` ${q.text}`));
            menu.appendChild(title);
        }
        if (answered) {
            const T = strings.live.waitingTask;
            // In the overview's Queue under the row, elsewhere (the small panel) a dialog.
            const inline = !!anchor.closest('#research-overview');
            const items: [string, string, string | undefined, () => void][] = [
                ['answer-edit', T.answerEdit, undefined, () => this.openQueueAnswerEdit(task, inline)],
            ];
            if (answered.undo) items.push(['answer-undo', T.answerUndo, T.answerUndoHint, () => this.openQueueAnswerUndo(task, inline)]);
            for (const [what, label, hint, run] of items) {
                const item = el('div', 'context-menu-item research-direction-menu__item');
                item.setAttribute('role', 'menuitem');
                item.tabIndex = -1;
                item.dataset.action = what;
                item.appendChild(el('span', 'research-direction-menu__label', label));
                if (hint) item.appendChild(el('span', 'research-direction-menu__hint', hint));
                const go = (): void => { this.closeLiveTaskMenu(); run(); };
                item.onclick = go;
                item.onkeydown = (e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
                };
                menu.appendChild(item);
            }
            const sep = el('div', 'context-menu-divider');
            sep.setAttribute('role', 'separator');
            menu.appendChild(sep);
        }
        if (s && q && orders.length > 0) {
            const L = strings.live;
            const labels: Record<TaskOrderDo, [string, string | undefined]> = {
                next: nextOn ? [L.queueNext, L.queueNextHint] : [L.taskDoNext, L.taskDoNextHint],
                last: [L.taskDoLast, L.taskDoLastHint],
                default: [L.taskOrderReset, undefined],
            };
            const own = orders.map(what => [what, ...labels[what]] as const);
            for (const [what, label, hint] of own) {
                const item = el('div', 'context-menu-item research-direction-menu__item');
                item.setAttribute('role', 'menuitem');
                item.tabIndex = -1;
                item.dataset.order = what;
                if (q.own === what) item.setAttribute('aria-current', 'true');
                item.appendChild(el('span', 'research-direction-menu__label', label));
                if (hint) item.appendChild(el('span', 'research-direction-menu__hint', hint));
                const go = (): void => { void (nextOn && what === 'next' ? this.doTaskNext(task) : this.changeTaskOrder(task, what)); };
                item.onclick = go;
                item.onkeydown = (e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
                };
                menu.appendChild(item);
            }
            if (own.length && (taskStateOffered(s) || this.researchLinkAvailable('task'))) {
                const sep = el('div', 'context-menu-divider');
                sep.setAttribute('role', 'separator');
                menu.appendChild(sep);
            }
        }
        const handed = !!s && !!handedOf(s.handover, task) && handoverOffered(s, inDeviceMode());
        if (s && handed) this.appendHandedItems(menu, s, task, anchor);
        else if (s && q) this.appendHandoverItem(menu, s, q, anchor);
        const viaBridge = taskStateOffered(s);
        // A person's task marked to reconsider (spec 194 U4 §4, N7): Keep and "Give up…" (its row in What waits
        // asks) in place of Give up, then Set aside. Through the bridge, no mark.
        const reviewTask = !!s && !!q?.review && !!s.features?.includes(TASK_REVIEW_FEATURE);
        if (reviewTask && s) {
            const k = r.reconsider;
            const keepOn = this.reviewDecideOn(s);
            const rows: [string, string, () => void][] = [
                ...(keepOn ? [['review-keep', k.keep, () => void this.reviewQueueKeep(task)] as [string, string, () => void]] : []),
                ['review-drop', k.menuDrop, () => this.showOverviewReview({ ask: task })],
            ];
            for (const [what, label, run] of rows) {
                const item = setResearchActionLabel(el('div', 'context-menu-item'), label, researchMarkNone());
                item.setAttribute('role', 'menuitem');
                item.tabIndex = -1;
                item.dataset.action = what;
                const go = (): void => { this.closeLiveTaskMenu(); run(); };
                item.onclick = go;
                item.onkeydown = (e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
                };
                menu.appendChild(item);
            }
        }
        for (const [what, label] of (handed ? [] : viaBridge || this.researchLinkAvailable('task') ? reviewTask ? [['park', r.park]] as const : [['park', r.park], ['drop', r.drop]] as const : [])) {
            const item = setResearchActionLabel(el('div', 'context-menu-item'), label, viaBridge ? 'none' : researchLinkMark('task', { taskDo: what }));
            item.setAttribute('role', 'menuitem');
            item.tabIndex = -1;
            item.dataset.action = what;
            item.onclick = () => this.runLiveTask(task, what);
            item.onkeydown = (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.runLiveTask(task, what); }
            };
            menu.appendChild(item);
        }
        // spec 171 §3: a task of history — the way back to its region, place or Places, after a line.
        const back = this.historyQueueBack(q?.history);
        if (back) {
            if (menu.querySelector('.context-menu-item')) {
                const sep = el('div', 'context-menu-divider');
                sep.setAttribute('role', 'separator');
                menu.appendChild(sep);
            }
            const item = el('div', 'context-menu-item live-task-menu__hist', back.label);
            item.setAttribute('role', 'menuitem');
            item.tabIndex = -1;
            const go = (): void => { this.closeLiveTaskMenu(); back.run(); };
            item.onclick = go;
            item.onkeydown = (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
            };
            menu.appendChild(item);
        }
        // A phone's sheet: over the app's darkened backdrop; a tap on it closes the sheet (focus back on the ⋯).
        const backdrop = sheet ? el('div', 'bottom-sheet-overlay live-task-sheet') : null;
        if (backdrop) {
            backdrop.appendChild(menu);
            backdrop.addEventListener('click', (e) => {
                if (e.target !== backdrop) return;
                this.closeLiveTaskMenu();
                anchor.focus({ preventScroll: true });
            });
            if (again) backdrop.classList.add('active');
            document.body.appendChild(backdrop);
            if (!again) requestAnimationFrame(() => backdrop.classList.add('active'));
        } else document.body.appendChild(menu);
        anchor.setAttribute('aria-expanded', 'true');
        if (!sheet) {
            const rect = anchor.getBoundingClientRect();
            const left = Math.max(8, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8));
            const below = rect.bottom + 4;
            const top = below + menu.offsetHeight > window.innerHeight - 8 ? rect.top - menu.offsetHeight - 4 : below;
            menu.style.left = `${Math.round(left)}px`;
            menu.style.top = `${Math.round(top)}px`;
        }
        menu.querySelector<HTMLElement>('.context-menu-item')?.focus();
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.closeLiveTaskMenu();
                anchor.focus();
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const items = [...menu.querySelectorAll<HTMLElement>('.context-menu-item')];
                const i = items.indexOf(document.activeElement as HTMLElement);
                items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
            }
        };
        const onDown = (e: Event): void => {
            // A sheet's backdrop closes it on its click (a press there alone would let the click fall through).
            if (backdrop && e.target === backdrop) return;
            // A press on a toast over the sheet (its Undo) leaves it open: else the toast would glide away under it.
            if (pressOnToast(e.target)) return;
            if (!menu.contains(e.target as Node)) this.closeLiveTaskMenu();
        };
        document.addEventListener('keydown', onKey, true);
        // Armed after the press that opened it. A menu closed before that
        // (Escape at once, a panel redraw) disarms it too: added after the
        // cleanup, the stray listener closed every later menu at its first press.
        const arm = setTimeout(() => document.addEventListener('mousedown', onDown, true), 0);
        liveTaskMenuCleanup = () => {
            clearTimeout(arm);
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('mousedown', onDown, true);
            anchor.setAttribute('aria-expanded', 'false');
        };
    },

    closeLiveTaskMenu(): void {
        liveTaskMenuCleanup?.();
        liveTaskMenuCleanup = null;
        const menu = document.getElementById('live-task-menu');
        (menu?.parentElement?.classList.contains('live-task-sheet') ? menu.parentElement : menu)?.remove();
    },

    /** "Agent this month: 4 sessions · $3.20" at the foot of the panel, (research) to the sessions. */
    appendSpendFoot(panel: HTMLElement, spend: LiveSpend): void {
        const r = strings.research;
        let amount: string;
        try {
            amount = new Intl.NumberFormat(getCurrentLanguage(), { style: 'currency', currency: spend.currency }).format(spend.amount);
        } catch {
            amount = `${spend.amount.toFixed(2)} ${spend.currency}`;
        }
        // The parts the top shows (the cost only when switched on); neither: no foot.
        const top = topPrefs();
        const sessions = top['month.sessions'];
        const price = top['month.price'];
        if (!sessions && !price) return;
        const text = sessions && price ? r.spend(spend.sessions, amount) : sessions ? r.spendSessions(spend.sessions) : r.spendAmount(amount);
        const foot = el('div', 'live-panel-spend');
        foot.appendChild(el('span', 'live-panel-spend-text', text));
        const url = this.activeResearchLink('sessions');
        if (url) {
            const btn = el('button', 'live-panel-spend-link');
            btn.innerHTML = researchActionMark(researchLinkMark('sessions'), { sr: false });
            btn.type = 'button';
            btn.setAttribute('aria-label', r.spendOpenSr);
            btn.title = r.spendOpenSr;
            btn.onclick = () => this.launchResearchLink(url);
            foot.appendChild(btn);
        }
        panel.appendChild(foot);
    },

    /** The panel without following: what waited for the user when the research last said so. */
    renderIdleResearchPanel(panel: HTMLElement): void {
        const r = strings.research;
        const researchId = idlePanel;
        const state = researchId ? storedResearchWaiting(researchId) : null;
        panel.setAttribute('aria-label', r.panelIdle);
        panel.classList.remove('ended', 'collapsed', 'working-only');
        panel.classList.add('idle');
        // The overview open without following shows the same (and the panel lay over its ⤡).
        panel.hidden = this.activeResearchId() !== researchId || viewingShown();
        const putScrollBack = holdScrollPlace(panel, '.live-panel-body');
        panel.replaceChildren();

        const head = el('div', 'live-panel-head');
        head.appendChild(el('span', 'live-dot'));
        // The open tree by name ("Research" stays the panel's label).
        const treeId = DataManager.getCurrentTreeId();
        const treeName = (treeId ? TreeManager.getTreeMetadata(treeId)?.name : '') || r.panelIdle;
        const title = head.appendChild(el('span', 'live-panel-title live-panel-title--static', treeName));
        title.title = treeName;
        const close = el('button', 'live-panel-close');
        close.type = 'button';
        close.innerHTML = '&times;';
        close.setAttribute('aria-label', r.close);
        close.title = r.close;
        close.onclick = () => this.closeResearchIdlePanel();
        head.appendChild(close);
        panel.appendChild(head);
        // Under the head: a document being read (spec 013), then the other trees where an agent works or something waits (spec 011).
        this.appendReadStrip(panel);
        this.appendResearchElsewhere(panel, 'panel');

        const body = el('div', 'live-panel-body');
        const o = strings.otherResearch;
        const answer = researchId && this.otherResearchEnabled() ? this.researchAnswerOf(researchId) : null;
        // Its bridge did not answer (not the browser's refusal): not running — no list to act on, how it reconnects (§5).
        const off = !!researchId && answer?.result === 'off' && this.researchModeOf(researchId) !== 'archive';
        panel.classList.toggle('is-off', off);
        // "Research on" (spec 064): the open tree's bridge, first in the panel while it runs.
        if (treeId && !off) body.appendChild(this.researchLiveSlot(treeId, 'idle'));
        if (off) {
            body.appendChild(el('p', 'live-panel-state', o.offPanel));
            const last = state ? waitingTodoCount(state.items) : 0;
            if (last > 0) body.appendChild(el('p', 'live-panel-hint rs-off-hint', o.offLast(last, agoShort(state!.at, Date.now(), getCurrentLanguage()))));
            // Off: only "Switch on" (the quiet link) and under it the one command, in case the link does nothing.
            if (treeId && this.researchLiveState(treeId)) body.appendChild(this.researchLiveSlot(treeId, 'start'));
            else body.appendChild(this.researchLiveStartHow());
        } else {
            // Connected, nobody at work: how edits reach it follows the tree's send mode.
            const status = answer?.result === 'up' ? answer.status : null;
            const agentless = this.activeResearchAgentless();
            const working = !!status && !agentless && status.working.some(w => !w.paused);
            const connected = !!status && !agentless && !working;
            if (connected && researchId) idleSeen.add(researchId);
            // An agent began while the tree was open: never locked by itself (an edit may be under way), offered instead.
            if (working && researchId && idleSeen.has(researchId)) {
                const row = body.appendChild(el('div', 'live-agent-started'));
                row.setAttribute('role', 'status');
                row.appendChild(el('span', 'live-agent-started-text', o.agentStarted));
                const go = row.appendChild(el('button', 'link-button live-agent-started-follow', r.followLive));
                go.type = 'button';
                go.dataset.action = 'follow-live-agent';
                go.onclick = () => this.followResearchHere(researchId, go);
            }
            if (connected) {
                // Back from "only load" with changes meanwhile, the first send goes by hand.
                const link = treeId ? TreeManager.getTreeMetadata(treeId)?.research : undefined;
                const mode = researchSendMode(link);
                body.appendChild(el('p', 'live-panel-state', o.idlePanel(mode === 'auto' && link?.previewDue ? 'manual' : mode)));
            }
            this.appendWaitingSection(body, state?.items ?? [], false);
            // "As of …, not running" only when it is not known to answer now.
            if (state && !status) {
                const when = new Date(state.at).toLocaleString(getCurrentLanguage(), {
                    day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit',
                });
                body.appendChild(el('p', 'live-panel-hint', r.waitingAsOf(when)));
            }
        }
        panel.appendChild(body);

        const open = this.activeResearchLink('open');
        // Its bridge answers and an agent is there: following is the user's choice (by itself only when opening a tree where one works).
        const upHere = !off && !!researchId && answer?.result === 'up' && !!answer.status && !this.activeResearchAgentless()
            && !panel.querySelector('.live-agent-started') && !inShowcase();
        if (open || upHere) {
            const foot = el('div', 'live-panel-foot busy-host');
            if (upHere && researchId) {
                const follow = el('button', 'live-panel-follow', r.followLive);
                follow.type = 'button';
                follow.dataset.action = 'follow-live';
                follow.onclick = () => this.followResearchHere(researchId, follow);
                foot.appendChild(follow);
            }
            if (open) {
                const btn = setResearchActionLabel(el('button', 'primary live-panel-open'), r.openResearch, researchLinkMark('open'));
                btn.type = 'button';
                // Found again when the panel is drawn anew while it waits: the state and its sentence follow (§3.1).
                btn.dataset.action = 'open-research';
                btn.onclick = () => { void this.launchResearchLink(open, 'terminal', btn); };
                foot.appendChild(btn);
            }
            panel.appendChild(foot);
        }
        placeLivePanel(panel);
        putScrollBack();
        if (!timeTicker) timeTicker = setInterval(tickLiveTimes, TIME_TICK_MS);
    },

    /** Re-place the panel (window resized, a bar appeared). */
    placeLivePanel(): void {
        // Across the phone / tablet / desktop widths the panel and the overview change form.
        const overview = document.getElementById('research-overview');
        const phone = window.matchMedia?.('(max-width: 640px)').matches === true;
        const form = `${phone}:${window.innerWidth >= 1280}`;
        if (overview && overview.dataset.form !== form) {
            overview.dataset.form = form;
            this.renderLivePanel();
            return;
        }
        const panel = document.getElementById('live-panel');
        if (panel && live && panel.classList.contains('phone-strip') !== (phone && !live.ended)) {
            this.renderLivePanel();
            return;
        }
        // Across 1024 px beside the overview's window: the head and "Working" only on a computer, all below.
        if (panel && live && panel.classList.contains('working-only')
            !== livePanelWorkingOnly({ overviewInWindow: overviewInWindow(), desktop: isDesktop(), ended: live.ended })) {
            this.renderLivePanel();
            return;
        }
        if (panel) placeLivePanel(panel);
        publishLiveStrip();
    },
});

/** A button that lights a group in the tree: which group (its kind and name, as the pill holds them). */
export function lightsGroup(btn: HTMLElement, kind: string, name: string): void {
    btn.dataset.lights = kind;
    btn.dataset.lightsName = name;
}

/** The buttons whose group the main window's tree lights now are lit (`is-lit`, aria-current); the rest not. */
export function markOverviewLit(root: HTMLElement, lit: { kind: string; label: string } | null): void {
    for (const btn of root.querySelectorAll<HTMLElement>('[data-lights]')) {
        const on = !!lit && btn.dataset.lights === lit.kind && btn.dataset.lightsName === lit.label;
        btn.classList.toggle('is-lit', on);
        if (on) btn.setAttribute('aria-current', 'true');
        else btn.removeAttribute('aria-current');
    }
}
