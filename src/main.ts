/**
 * Strom - Family Tree Application
 * Main entry point
 */

import { DataManager, DataChangedDetail } from './data.js';
import { TreeManager } from './tree-manager.js';
import { TreeRenderer } from './renderer.js';
import { UI } from './ui.js';
import { ZoomPan, setTreeRendererGetter } from './zoom.js';
import { installCardTapTarget } from './card-tap.js';
import { AppExporter } from './export.js';
import { MergerUI } from './merge/index.js';
import { SettingsManager } from './settings.js';
import { guardOverviewWindowNetwork, startOverviewWindowView } from './ui/overview-window-view.js';
import { AuditLogManager } from './audit-log.js';
import { TreePreview, TreeCompare } from './tree-preview.js';
import { initModalSkeleton } from './ui/modal-skeleton.js';
import { setHelpAsk, setHelpResearchVersion, setHelpTour } from './ui/help-ui.js';
import { activeResearchId } from './ui/history-ui.js';
import { initToolbarFit } from './ui/toolbar-fit.js';
import { initDefaultFocusButtons } from './ui/default-focus.js';
import { DebugOptions, DebugStep, DebugPhase } from './layout/pipeline/debug-types.js';
import { CryptoSession } from './crypto.js';
import { AppMode, TreeId } from './types.js';
import { APP_VERSION } from './version.js';
import { strings, getCurrentLanguage } from './strings.js';
import { onTreeSavedElsewhere } from './tab-sync.js';
import { StorageManager } from './storage.js';
import { PERSISTENCE_EVENT } from './persistence.js';
import { FILE_COPY_EVENT, RESEARCH_BASE_EVENT, UPDATE_BACKUP_FAILED_EVENT } from './tree-manager.js';
import { SNAPSHOTS_TRIMMED_EVENT, SNAPSHOT_CREATED_EVENT, SnapshotTrim } from './snapshots.js';
import { collectPoolGarbage } from './media-pool.js';
import { dropUnneededRemoteThumbs } from './remote-thumbs.js';
import { convertOldRecords } from './convert-records.js';
import './share-baselines.js';
import { backfillImageMeta } from './image-meta-backfill.js';
import { imageCacheStats, setImageCacheLimits, releaseImageUrls } from './image-src.js';
import { expandedData } from './image-expand.js';
import { satellitesHolding } from './windows/window-images.js';
import { MemoryLimit, initMemoryLimitNotice } from './ui/memory-limit-ui.js';
import { holdAnniversaryCount, releaseAnniversaryCount } from './ui/anniversaries-ui.js';
import { sweepGoneSpools } from './spool.js';
import { keepLifelineChipsFor } from './lifeline-view.js';
import { parseDeepLink, stripDeepLinkParams } from './deep-link.js';
import { shouldRegisterServiceWorker, registerServiceWorker, linkManifest, isBetaBuild, appModeFor, captureInstallPrompt, INSTALL_AVAILABILITY_EVENT, isSafariOnComputer, safariAppName } from './pwa.js';
import { decideWindowRole, getWindowRole, setWindowRole, satelliteViewMode, tryBecomeMain, type SatelliteKind, type SatelliteParams } from './windows/window-role.js';
import { startMainWindow, startSatelliteClient, startSatelliteSelection, forwardSatelliteLaunches, showSecondTab, openLinksFromOtherWindows, makeSatelliteMain, takeOverAsMain, openMainWindow, wireSatelliteViewStart, keptSatelliteState, keepSatelliteState } from './windows/window-start.js';
import { mountSatStates, SWITCHED_TOAST_MS } from './windows/sat-states.js';
import { SCREEN_NOTE_MS } from './windows/window-restore.js';
import { startAgentMirror } from './windows/agent-mirror.js';
import { startAgentFollowState, type AgentFollow } from './windows/agent-follow-state.js';
import { hasStoredResearchBridge, setBridgelessWindow, storedResearchBridge } from './research-device.js';
import { adoptLiveFollowOn, setLiveFollowScope } from './ui/live-follow-ui.js';
import { rememberLiveBridge } from './ui/research-ui.js';
import { Takeover } from './windows/takeover.js';
import { wireWindowDrafts } from './windows/window-drafts.js';
import { peekBecomeMainMark, retryBecomeMain, takeBecomeMainMark } from './windows/become-main.js';
import { formatLiveClock } from './live-time.js';
import { startedAgainAsMain } from './resume-view.js';
import { initWindowControls } from './windows/window-controls.js';
import { initImageLoadChip } from './ui/image-load-chip.js';
import { watchLandscapePanelFold } from './ui/landscape-panel-fold.js';
import { windowTitle } from './windows/window-title.js';
import { overviewSectionLabel } from './ui/live-section-edit.js';
import { mountSatHeader, SAT_VIEWS } from './windows/sat-header.js';
import { followSatelliteView, openAnotherWindow, openSectionFromSatellite } from './windows/sat-views.js';
import { attachWindowMenu, rememberDeps } from './windows/window-menu.js';
import { currentSystem, isDesktopSystem, setWindowControlsRefresher } from './windows/window-open.js';
import type { SatelliteClient } from './windows/satellite.js';
import { wirePreviewBackfill } from './ui/preview-backfill.js';
import type { WindowRegistry } from './windows/window-registry.js';
import { deviceModeCandidate } from './device/device-mode.js';
import { setResearchDevicePage } from './research-link.js';

// Make modules available globally for HTML event handlers
declare global {
    interface Window {
        Strom: {
            DataManager: typeof DataManager;
            TreeManager: typeof TreeManager;
            TreeRenderer: typeof TreeRenderer;
            UI: typeof UI;
            ZoomPan: typeof ZoomPan;
            AppExporter: typeof AppExporter;
            MergerUI: typeof MergerUI;
            SettingsManager: typeof SettingsManager;
            TreePreview: typeof TreePreview;
            TreeCompare: typeof TreeCompare;
            Images: {
                imageCacheStats: typeof imageCacheStats;
                setImageCacheLimits: typeof setImageCacheLimits;
                releaseImageUrls: typeof releaseImageUrls;
                /** Tree data (or any part) with every pooled image whole: what tests compare with the images they put in. */
                expandedData: typeof expandedData;
                /** The satellites that tell the main window which pooled images they hold (spec 135). */
                satellitesHolding: typeof satellitesHolding;
            };
            /** The memory limit's estimate and a stand-in limit (spec 135). */
            MemoryLimit: typeof MemoryLimit;
            /** The main window's registry of its satellite windows (spec 079; absent in other windows). */
            Windows?: WindowRegistry;
        };
    }
}

/**
 * Detect application mode based on hostname (see appModeFor in pwa.ts)
 */
function detectAppMode(): AppMode {
    return appModeFor(window.location.hostname);
}

/** Current application mode */
export const APP_MODE = detectAppMode();

/**
 * Parse debug options from URL query parameters.
 * Usage: ?debug=1&step=5 or ?debug=1&step=6&phase=A
 */
function parseDebugOptions(): DebugOptions {
    const params = new URLSearchParams(window.location.search);
    const debugParam = params.get('debug');
    const stepParam = params.get('step');
    const phaseParam = params.get('phase');

    const enabled = debugParam === '1' || debugParam === 'true';

    let step: DebugStep = 8; // Default to full pipeline
    if (stepParam) {
        const parsed = parseInt(stepParam, 10);
        if (parsed >= 1 && parsed <= 8) {
            step = parsed as DebugStep;
        }
    }

    // Parse phase parameter (only relevant for step 6)
    let phase: DebugPhase | undefined;
    if (phaseParam && ['A', 'B'].includes(phaseParam.toUpperCase())) {
        phase = phaseParam.toUpperCase() as DebugPhase;
    }

    return { enabled, step, phase };
}

/**
 * Get tree ID from URL parameters (`?research=` UUID, else the tree slug)
 * @returns tree ID or null if not found
 */
function getTreeIdFromUrl(): string | null {
    const tree = TreeManager.getTreeFromUrl(new URLSearchParams(window.location.search));
    return tree?.id || null;
}

/**
 * Handle URL search parameter
 * Searches for person and focuses/highlights them
 */
function handleUrlSearchParam(): void {
    const params = new URLSearchParams(window.location.search);
    const searchQuery = params.get('search');

    if (searchQuery) {
        const results = DataManager.searchPersons(searchQuery);
        UI.handleSearchResults(results, searchQuery);
    }
}

/**
 * Handle URL import parameter
 * Shows new tree menu when coming from offline version
 * @returns true if import dialog was shown
 */
function handleUrlImportParam(): boolean {
    const params = new URLSearchParams(window.location.search);

    if (params.get('import') === 'from-file') {
        // Clear URL parameters
        history.replaceState(null, '', window.location.pathname);

        // Show new tree menu with intro text explaining the situation
        UI.showNewTreeMenu(true);
        return true;
    }
    return false;
}

/**
 * Sync the `?tree=` URL parameter with the current tree (refresh persistence
 * and bookmarking). Drops the parameter when there is no tree to name.
 */
function syncUrlTreeParam(): void {
    const currentTreeId = DataManager.getCurrentTreeId();
    const url = new URL(window.location.href);
    const currentUrlSlug = url.searchParams.get('tree');
    const treeSlug = currentTreeId ? TreeManager.getTreeSlug(currentTreeId) : null;
    // `?research=` only picks the startup tree; the slug names it from then on.
    // So do `person` / `show` (a link from outside, handled once: src/deep-link.ts).
    const hadResearch = stripDeepLinkParams(url) || url.searchParams.has('research');
    url.searchParams.delete('research');
    if (treeSlug) {
        // Only update if slug changed
        if (currentUrlSlug === treeSlug && !hadResearch) return;
        url.searchParams.set('tree', treeSlug);
    } else {
        if ((currentUrlSlug === null && !hadResearch) || DataManager.isViewMode()) return;
        url.searchParams.delete('tree');
    }
    history.replaceState(null, '', url.toString());
}

/** Listeners every startup path needs — including the locked ones (V3). */
function registerAppListeners(): void {
    // Listen for data changes (e.g., after import)
    window.addEventListener('strom:data-changed', (e) => {
        // The card timeline's chips change the open tree's default for a while only (K4.5): another tree, its default.
        keepLifelineChipsFor(DataManager.getCurrentTreeId());
        // Locked ↔ readable flips with every tree (re)load: sync the
        // read-only gating before the render reads it.
        UI.syncLockedState();
        UI.syncNewerDataState();
        // View mode is the open tree's (spec 153): the root class before the render reads it.
        UI.syncBrowseState();
        // A live load from the research's source: the tree goes over without a flash (spec 055).
        const detail = (e as CustomEvent<DataChangedDetail | undefined>).detail;
        if (detail?.source === 'live' && UI.holdTreeDraw(detail.previous)) { /* drawn once the overview goes */ }
        else if (detail?.source === 'live') void TreeRenderer.renderLive(detail.previous);
        else TreeRenderer.render();
        UI.refreshSearch();
        // Track changes for embedded mode unsaved warning
        UI.markDataChanged();
    });

    // Listen for tree switches
    window.addEventListener('strom:tree-switched', () => {
        UI.updateTreeSwitcher();
        UI.updateCollabBar();
        void UI.updateFileIndicator();
        void UI.refreshUnsavedIndicator();
        // A warning about another tab belongs to the tree it was raised for.
        document.getElementById('other-tab-notice')?.remove();
        // So does "on this day": the new tree gets its own (once a day).
        UI.dismissOnThisDay();
        void UI.maybeShowOnThisDay();
        // And the notes at its place: "Undo" of a change made in the tree left (it would take back
        // the next change of this one), the offer to add that tree's person's family.
        UI.dismissUndoToast();
        document.querySelector('.family-offer')?.remove();
    });

    // Persistence failures (quota, locked session) must reach the user —
    // they used to be swallowed rejections with memory/disk divergence.
    window.addEventListener('strom:save-failed', () => {
        UI.showToast(UI.getString('errors.saveFailed'), 6000);
    });

    // Backups removed by the rotation: said when one made by hand went, or the storage is full.
    window.addEventListener(SNAPSHOTS_TRIMMED_EVENT, (e) => {
        UI.handleSnapshotsTrimmed((e as CustomEvent<SnapshotTrim>).detail);
    });
    window.addEventListener(SNAPSHOT_CREATED_EVENT, (e) => {
        UI.handleSnapshotCreated((e as CustomEvent<{ treeId: string }>).detail.treeId);
    });

    // A tree that could not be decrypted is never saved over (K8).
    window.addEventListener('strom:save-blocked', (e) => {
        const treeId = (e as CustomEvent<{ treeId?: TreeId }>).detail?.treeId;
        UI.showToast(treeId && TreeManager.treeFailure(treeId) ? strings.storageSafety.failedNotSaved : strings.storageSafety.saveBlocked, 6000);
    });
    // A tree saved by a newer app, opened by switching or reloaded: it is
    // read-only here, with the bar saying so (prod 3.17 N1, then "1a").
    window.addEventListener('strom:newer-data', () => UI.syncNewerDataState());
    // A write a newer app's tree refused (a path the read-only UI does not
    // close, e.g. a tree updated in the background): said once per tree.
    const newerNotSaved = new Set<string>();
    window.addEventListener('strom:save-newer', (e) => {
        const treeId = (e as CustomEvent<{ treeId?: string }>).detail?.treeId;
        if (!treeId || newerNotSaved.has(treeId)) return;
        newerNotSaved.add(treeId);
        UI.showToast(strings.storageSafety.newerNotSaved, 8000, { closable: true, notice: true, kind: 'newer-data' });
    });
    window.addEventListener('strom:tree-unreadable', (e) => {
        // Locked session → Unlock banner; unlocked but another key → ask for
        // that tree's password and re-encrypt it (K8).
        UI.handleUnreadableTree((e as CustomEvent<{ treeId?: TreeId }>).detail?.treeId);
        UI.syncLockedState();
    });

    // Another tab saved the tree open here: warn and offer a reload — this
    // tab's next save would silently overwrite that work (V6).
    // A tree's research base changed (loaded from the research, undone): its
    // data are stored again with it, in one transaction.
    window.addEventListener(RESEARCH_BASE_EVENT, (e) => {
        const treeId = (e as CustomEvent<{ treeId: string }>).detail?.treeId;
        if (treeId && treeId === DataManager.getCurrentTreeId()) DataManager.resaveCurrent();
    });

    // This window's copy is older than the stored one: an edit here was
    // not written over it. Say so plainly, every time, with the reload.
    window.addEventListener('strom:save-stale', (e) => {
        const treeId = (e as CustomEvent<{ treeId?: string }>).detail?.treeId;
        if (!treeId || treeId !== DataManager.getCurrentTreeId()) return;
        document.getElementById('other-tab-notice')?.remove();
        UI.showStorageNotice('other-tab-notice', strings.storageSafety.otherTabNotSaved, {
            label: strings.storageSafety.reload,
            run: () => window.location.reload(),
        });
    });

    // The open tree's portraits get their previews in the background (spec 159 U4); a satellite reads the main window's pool.
    if (getWindowRole() !== 'satellite') wirePreviewBackfill();

    // A satellite window's tree is the main window's: its saves are this window's data coming in.
    if (getWindowRole() !== 'satellite') onTreeSavedElsewhere((treeId) => {
        if (DataManager.isViewMode() || treeId !== DataManager.getCurrentTreeId()) return;
        // What this window holds is kept as a backup, once: another window — an older app too, which
        // knows no stale-copy guard — may have saved over this window's saved work (N2).
        void DataManager.snapshotOtherWindow(treeId as TreeId);
        // A research tree says it too: nothing of this copy is sent until a reload.
        UI.refreshResearchSyncUi();
        UI.showStorageNotice('other-tab-notice', strings.storageSafety.otherTabSaved, {
            label: strings.storageSafety.reload,
            run: () => window.location.reload(),
        });
    });

    // A locked start is read-only from the first paint (no add/edit entry
    // points behind the password prompt).
    UI.syncLockedState();
}

/** The satellite's client (null in any other window). */
let satelliteClient: SatelliteClient | null = null;
let satelliteKind: SatelliteParams['kind'] | null = null;
/** "● " before the title for a while: the main window could not bring this window forward (§4, 4c). */
let titleMark = false;
let titleMarkTimer: ReturnType<typeof setTimeout> | null = null;
/** How long the mark stands. */
const TITLE_MARK_MS = 3000;

function markWindowTitle(): void {
    titleMark = true;
    if (titleMarkTimer) clearTimeout(titleMarkTimer);
    titleMarkTimer = setTimeout(() => { titleMark = false; titleMarkTimer = null; updateWindowTitle(); }, TITLE_MARK_MS);
    updateWindowTitle();
}

/** The window's title by its role, its tree (and a satellite's view); again at every switch or rename. */
function updateWindowTitle(): void {
    const role = getWindowRole();
    let treeName = '';
    if (role === 'satellite') {
        treeName = satelliteClient?.hasTree ? satelliteClient.treeName : '';
    } else if (role === 'main') {
        // An empty tree (the first start's) is no tree yet: the app's name alone.
        const id = DataManager.getCurrentTreeId();
        let hasPeople = false;
        for (const _ in DataManager.getData().persons) { hasPeople = true; break; }
        treeName = id && hasPeople ? TreeManager.getTreeMetadata(id)?.name ?? '' : '';
    }
    const section = role === 'satellite' && satelliteClient?.section ? overviewSectionLabel(satelliteClient.section) : null;
    const title = windowTitle({ role, kind: satelliteKind, treeName, beta: isBetaBuild(APP_MODE), section });
    document.title = titleMark ? `● ${title}` : title;
}

/**
 * A satellite's own following of the agent follows the main window's status
 * (spec 097 §1, §6): attached once it follows live (detached as the window
 * left it), and at the end of the session the strip goes, the tree can be
 * edited again (the status does that) and a toast says so. The main window's
 * list hears the window's state (§7); the strip looks again at each change.
 */
function wireAgentFollow(client: SatelliteClient, state: ReturnType<typeof startAgentFollowState>, update: () => void): void {
    let lastMain: string | null = null;
    client.on('status', (status) => {
        const main = client.mainWindowId;
        const sameMain = main !== null && main === lastMain;
        lastMain = main;
        state.setLive(status.live, sameMain);
    });
    let was: AgentFollow | null = null;
    state.onChange(({ value, ended }) => {
        const before = was;
        was = value;
        client.setAgentFollow(value);
        if (value === null) UI.resetLiveFollowHere();
        else if (before === null) queueMicrotask(() => UI.syncLiveFollow());
        if (ended) UI.showToast(strings.win.followEnded, SWITCHED_TOAST_MS);
        update();
        // The Table's agent row: tinted, scrolled to again once attached, its hidden note (§5).
        UI.tableAgentFollowChanged();
        // "Focus on the centre of the selection" only while not following (spec 098 §13).
        TreeRenderer.refreshSelectionCenter();
    });
}

/**
 * A satellite window (spec 079 §2): the view of the main window's tree. No
 * storage is read or written here — no tree, no tree index, no settings, no
 * last view or reload point; the research, links from outside, the welcome
 * and "What's new" are the main window's. The tree comes with the client's
 * first `tree` message; until then the view stays empty.
 */
function startSatelliteWindow(params: SatelliteParams, debugOptions: DebugOptions): void {
    document.documentElement.classList.add('window-satellite');
    satelliteKind = params.kind;
    TreeRenderer.setWindowView(satelliteViewMode(params.kind));
    const client = startSatelliteClient(params);
    satelliteClient = client;
    // The header in place of the toolbar (§2): the toolbar and the bottom bar are not mounted.
    const header = mountSatHeader(document, client, {
        kind: () => client.kind,
        // K2: the view switcher (this window only) and ⧉ "Open another window" on a computer's system (§1).
        ...(SAT_VIEWS.includes(params.kind) ? { switchView: (kind: SatelliteKind) => TreeRenderer.setViewMode(satelliteViewMode(kind)) } : {}),
        ...(isDesktopSystem(currentSystem()) ? {
            openAnother: () => openAnotherWindow(client),
            // Without the main window (§3.3) no window can join: its tooltip says why.
            anotherBlocked: () => {
                if (client.connection === 'main-closed') return strings.win.mainClosed(formatLiveClock(client.lastHeardAt, Date.now(), getCurrentLanguage()));
                return client.connection === 'connected' && client.hasTree ? '' : strings.win.openAnother;
            },
            remember: rememberDeps(client, window, (t) => UI.showToast(t, t === strings.win.rememberedNoScreen ? SCREEN_NOTE_MS : SWITCHED_TOAST_MS)),
        } : {}),
        undo: () => UI.performUndo(),
        redo: () => UI.performRedo(),
        refreshUndoRedo: () => UI.refreshUndoRedoToolbar(),
        // The selected row's shared look follows the switch.
        onFollowChange: () => {
            const table = document.getElementById('table-container');
            if (table && TreeRenderer.getViewMode() === 'table') UI.renderTableView(table);
        },
    });
    startSatelliteSelection(client);
    // The research (spec 097 K1.3): only the main window talks to its bridge; this window draws the agent's
    // state from its mirror of the main window's and follows the agent by its own state (§1–§3).
    setBridgelessWindow(true);
    const mirror = startAgentMirror(client);
    const agentFollow = startAgentFollowState(params.windowId);
    setLiveFollowScope({
        on: () => agentFollow.following,
        setOn: (on) => { if (on) agentFollow.attach(); else agentFollow.detach(); },
        setPaused: (paused) => agentFollow.setPaused(paused),
    });
    // Before the states' own listener: the strip is first written with the window's state as it is now.
    wireAgentFollow(client, agentFollow, () => states.update());
    // A refused edit was not applied: its Undo pill (standing or waiting) goes before the toast says so.
    client.on('conflict', () => UI.dismissUndoToast());
    // The main window opened another tree: the pill of a change in the one before would undo in the new one.
    client.on('tree', (m) => { if (m.switchedFrom) UI.dismissUndoToast(); });
    // The fan starts from the main window's colours of the family lines (spec 114 §3).
    client.on('fan-rod-colors', (m) => {
        if (m.treeId === client.treeId) TreeRenderer.getFanView()?.adoptRodColors(m.memory);
    });
    // The main window closed while it followed a research (§7): one window takes over, the others say so once it is there.
    const takeover = new Takeover(client, {
        researchId: () => mirror.live()?.researchId ?? mirror.status()?.researchId ?? null,
        followOn: () => mirror.follow().on,
        hasBridge: (researchId) => hasStoredResearchBridge(researchId),
        become: (live, locked) => takeOverAsMain(client, client.kind, live, locked),
        changed: () => states.update(),
        takenOver: () => UI.showToast(strings.win.takenOver, SWITCHED_TOAST_MS),
    }).start();
    // Its states under the header or in place of the view (§3).
    const states = mountSatStates(document, client, {
        goToMain: () => { void client.requestMainFocus(); },
        openStrom: () => openMainWindow(),
        makeMain: () => { void makeSatelliteMain(client, client.kind); },
        closeWindow: () => window.close(),
        toast: (message, ms) => UI.showToast(message, ms),
        formatTime: (ts) => formatLiveClock(ts, Date.now(), getCurrentLanguage()),
        content: () => document.getElementById('tree-container'),
        // The window's own following of the agent (spec 097 §1–§3, §6).
        agent: () => {
            const follow = agentFollow.value;
            const mode = TreeRenderer.getViewMode();
            return {
                follow,
                idle: follow === 'attached' && !UI.liveFollowHasTarget(),
                noJump: mode === 'descendants' || mode === 'timeline',
                lost: !!mirror.live()?.lostSince,
                takeover: takeover.stripPhase,
            };
        },
        detach: () => UI.setLiveFollow(false),
        attach: () => UI.setLiveFollow(true),
        back: () => UI.liveFollowBack(),
    });
    mirror.onChange((changed) => {
        UI.agentMirrorApplied(changed);
        // Whom the agent works on, the bridge lost or back: following here and the strip look again.
        // The run followed chosen in the main window (spec 126 U10 §7): the marks and the jump follow it.
        if (changed.includes('live') || changed.includes('follow')) {
            UI.syncLiveFollow();
            states.update();
        }
    });
    // A refused edit's draft comes back once the fresh tree is in (§3.4, 3d).
    wireWindowDrafts(client, {
        reopenCell: (draft) => UI.tableReopenDraft(draft),
        reopenPerson: (draft) => UI.reopenPersonDraft(draft),
        markOpenCell: () => UI.tableMarkOpenDraft(),
    });

    // The shell (as in the main window, without the tree switcher, files, research and the app's offers).
    ZoomPan.init();
    installCardTapTarget();
    UI.installStatusTipHost();
    UI.initMinimap();
    UI.initTreeLegend();
    UI.initGenLabels();
    setTreeRendererGetter(() => TreeRenderer);
    UI.initHasFallback();
    UI.initKeyboard();
    UI.initSearch();
    UI.initHistoryManage();
    // The window's own selection of people (spec 098 §7): highlighted, Hide others, the map's scope Selection.
    UI.initRodView();
    if (debugOptions.enabled) TreeRenderer.setDebugOptions(debugOptions);

    // The view switched in this window (K2): its address, the main window's list, the header and the title follow.
    setWindowControlsRefresher(followSatelliteView(client, (kind) => {
        satelliteKind = kind;
        header.refresh();
        // Following in the view shown (§4): the descendants and the timeline have no jumps.
        states.update();
        updateWindowTitle();
    }));

    // The view's state carried from the main window (§1): its person, generations, zoom, the map's frame.
    // F5 of this window: the state it kept for itself (its sessionStorage), unless the main window sends one.
    const kept = keptSatelliteState(params.windowId, params.kind);
    if (kept?.kind === 'table') UI.setTableWindowStart(kept.tree, kept.state);
    const applyViewStart = wireSatelliteViewStart(client, kept);
    keepSatelliteState(client);
    // Another tree (the first one, a switch in the main window): the window's state or the main window's person,
    // before the drawing below (the tree's default person only when neither is there).
    let shownTree: TreeId | null = null;
    window.addEventListener('strom:data-changed', () => {
        const treeId = DataManager.getCurrentTreeId();
        if (treeId === shownTree) return;
        shownTree = treeId;
        TreeRenderer.restoreFromSession();
        applyViewStart();
    });
    registerAppListeners();
    UI.initOnlineIndicator();

    // The settings are the main window's: what it stores shows here too.
    SettingsManager.watchOtherWindows(({ languageBefore }) => {
        if (SettingsManager.getLanguage() !== languageBefore) UI.setLanguage(SettingsManager.getLanguage());
        else TreeRenderer.render();
        header.refresh();
        states.refresh();
        updateWindowTitle();
    });

    client.on('tree', () => {
        document.documentElement.classList.remove('app-loading');
        updateWindowTitle();
    });
    client.on('tree-gone', () => updateWindowTitle());
    client.on('renamed', () => updateWindowTitle());
    // The Table's state carried from the main window (§1): its row type, view, filters, sort, search and row.
    client.on('init', ({ kind, state }) => {
        if (kind === 'table') UI.setTableWindowStart(client.requestedTreeId ?? '', state);
    });
    // Asked forward without getting the focus: the title is marked for a while, to be found among the windows.
    client.on('attention', () => markWindowTitle());
    // Whether anything may be edited here follows the connection and the main window's status (§3).
    let readOnly = client.readOnly();
    const followReadOnly = (): void => {
        // View mode follows the main window too (spec 153 §11): the drawing without its edits and marks.
        const flipped = UI.syncBrowseState();
        if (client.readOnly() === readOnly && !flipped) return;
        readOnly = client.readOnly();
        UI.syncLockedState();
        if (client.hasTree) TreeRenderer.render();
    };
    client.on('status', followReadOnly);
    client.on('connection', followReadOnly);
    client.start();
    forwardSatelliteLaunches(client, window.location.search);
    updateWindowTitle();
    console.log(`Strom v${APP_VERSION} initialized (window ${params.windowId})`);
}

/**
 * The Research overview in a window of its own (spec 079 K3, §6): no tree
 * view, no header of the views, only the overview drawn over the main
 * window's snapshot (`research-state`). Its research actions go to the main
 * window; it never follows the research, asks its bridge or writes the
 * tree's storage (only "⋯ Edit panel" keeps its choice, as everywhere).
 */
/** ⧉ of the overview's (or a section's) window head: its menu "Remember this window" (spec 162). */
function overviewWindowMenuButton(client: SatelliteClient): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sat-icon-btn sat-another sat-window-btn';
    btn.innerHTML = '<span aria-hidden="true">⧉</span>';
    const menu = attachWindowMenu(document, btn, rememberDeps(client, window, (t) => UI.showToast(t, t === strings.win.rememberedNoScreen ? SCREEN_NOTE_MS : SWITCHED_TOAST_MS)));
    for (const ev of ['status', 'connection'] as const) client.on(ev, () => menu.refresh());
    return btn;
}

function startOverviewWindow(params: SatelliteParams): void {
    document.documentElement.classList.add('window-satellite', 'window-overview');
    satelliteKind = params.kind;
    guardOverviewWindowNetwork();
    const client = startSatelliteClient(params);
    satelliteClient = client;
    const windowMenuBtn = isDesktopSystem(currentSystem()) ? overviewWindowMenuButton(client) : null;
    const view = startOverviewWindowView(UI, {
        send: (action, args) => client.researchAction(action, args),
        ask: (action, args, waitMs) => client.researchActionResult(action, args, waitMs),
        focusMain: () => { void client.requestMainFocus(); },
    }, () => (client.hasTree ? client.treeName : ''), {
        connection: () => client.connection,
        lastHeardAt: () => client.lastHeardAt,
        treeGone: () => client.treeGone,
        locked: () => !!client.status?.locked,
        makeMain: () => { void makeSatelliteMain(client, client.kind); },
        openStrom: () => openMainWindow(),
        closeWindow: () => window.close(),
        goToMain: () => { void client.requestMainFocus(); },
        formatTime: (ts) => formatLiveClock(ts, Date.now(), getCurrentLanguage()),
        // One section of the overview in this window (spec 161), or the whole one, which opens its sections in windows.
        section: () => client.section,
        spawnSection: (key, state) => openSectionFromSatellite(client, key, state),
        // ⧉ "Remember this window" (spec 162), on a computer's system.
        ...(windowMenuBtn ? { windowMenu: () => windowMenuBtn } : {}),
    });
    if (client.section) document.documentElement.classList.add('window-overview-section');
    client.on('research-state', (raw) => {
        if (view.apply(raw)) document.documentElement.classList.remove('app-loading');
    });
    // The main window closed (§3.3: the strip, the last state frozen, every action greyed) or back (live again).
    client.on('connection', () => {
        document.documentElement.classList.remove('app-loading');
        view.render();
    });
    // The tree's people and sources (What the research knows, the tiles) and its name in the head.
    window.addEventListener('strom:data-changed', () => view.render());
    client.on('tree', () => {
        document.documentElement.classList.remove('app-loading');
        updateWindowTitle();
        // After the tree was deleted: another tree of the main window, its overview again.
        view.render();
    });
    // The tree deleted (§3.5b) or locked (§3.6) in the main window: the window says so in place of the overview.
    client.on('tree-gone', () => {
        updateWindowTitle();
        view.render();
    });
    let wasLocked = false;
    client.on('status', () => {
        const locked = !!client.status?.locked;
        if (locked === wasLocked) return;
        wasLocked = locked;
        document.documentElement.classList.remove('app-loading');
        view.render();
    });
    client.on('renamed', () => {
        updateWindowTitle();
        view.render();
    });
    client.on('attention', () => markWindowTitle());
    // One, two or three columns by the width: the overview moves its sections itself (spec 083 §4), nothing drawn anew.
    UI.installStatusTipHost();
    // The settings are the main window's: its language and theme show here too.
    SettingsManager.watchOtherWindows(({ languageBefore }) => {
        if (SettingsManager.getLanguage() !== languageBefore) {
            SettingsManager.setLanguage(SettingsManager.getLanguage());
            UI.initializeStrings();
        }
        view.render();
        updateWindowTitle();
    });
    client.start();
    // Before the main window's first state: the head and the skeleton (its label after 300 ms).
    view.render();
    forwardSatelliteLaunches(client, window.location.search);
    updateWindowTitle();
    console.log(`Strom v${APP_VERSION} initialized (overview window ${params.windowId})`);
}

/**
 * What every window that shows the app needs before its views: the UI's
 * strings, the dialogs' skeleton, the modules on window.Strom (the password
 * prompt's buttons). Returns the debug options of the address.
 */
function initShell(): DebugOptions {
    // Initialize UI strings from strings.ts
    UI.initializeStrings();

    // Unify all dialogs onto the flex skeleton (fixed header + scrolling body +
    // fixed actions) and watch for dynamically inserted modals.
    initModalSkeleton();

    // Expose modules globally early (needed for password prompt buttons)
    window.Strom = {
        DataManager,
        TreeManager,
        TreeRenderer,
        UI,
        ZoomPan,
        AppExporter,
        MergerUI,
        SettingsManager,
        TreePreview,
        TreeCompare,
        // The pooled images' object URLs (image-src.ts): their count and bounds.
        Images: { imageCacheStats, setImageCacheLimits, releaseImageUrls, expandedData, satellitesHolding },
        MemoryLimit,
    };

    // Parse debug options from URL
    return parseDebugOptions();
}

/** IndexedDB could not be opened: say so instead of a blank page (S22). */
function showStartupError(err: unknown): void {
    console.error('Startup failed', err);
    document.documentElement.classList.remove('app-booting', 'app-loading');
    void UI.showAlert(strings.storageSafety.storageInitFailed, 'error');
}

// Initialize on DOM ready
document.addEventListener('DOMContentLoaded', async () => {
    // The welcome stays hidden until the first render (renderer.ts); a safety
    // net in case startup stops short of one (a password prompt left open).
    setTimeout(() => document.documentElement.classList.remove('app-booting'), 10000);

    // Check if we have embedded data (from exported HTML)
    const hasEmbeddedData = !!(window as Window & { STROM_EMBEDDED_DATA?: unknown }).STROM_EMBEDDED_DATA;

    // The window's role, before anything is read or stored (spec 079 §0): a
    // satellite and a second tab never write the settings, the tree index or a tree.
    // A satellite or a second tab starting again as the main window (spec 079 §3.3, §5): the lock
    // its previous page released may not be free yet at this moment.
    const becomeMark = hasEmbeddedData ? null : peekBecomeMainMark();
    // Its view and person as before (the reload point it wrote).
    if (becomeMark) startedAgainAsMain();
    let role = await decideWindowRole({ embedded: hasEmbeddedData });
    if (role.role === 'second-tab' && becomeMark) {
        const lock = await retryBecomeMain(() => tryBecomeMain());
        if (lock) role = { role: 'main', lock };
    }
    setWindowRole(role.role);
    const satellite = role.role === 'satellite' ? role.satellite ?? null : null;
    if (role.role === 'satellite' || role.role === 'second-tab') SettingsManager.setReadOnly(true);
    if (role.role === 'second-tab') {
        SettingsManager.init();
        updateWindowTitle();
        // "Open as another window": this tab starts as a satellite, without a reload.
        showSecondTab((params) => {
            setWindowRole('satellite');
            const debug = initShell();
            if (params.kind === 'overview') startOverviewWindow(params);
            else startSatelliteWindow(params, debug);
        });
        console.log(`Strom v${APP_VERSION}: open in another window`);
        return;
    }

    // Opening a research from outside (?import-url= / ?live=): keep the canvas
    // blank until that tree is in, instead of flashing the last-opened tree.
    // Cleared by UI.initExternalOpen when the open settles (with a safety net).
    // A satellite opens nothing from outside (its copy of the opener's session is not its own).
    if (!satellite) try {
        const params = new URLSearchParams(window.location.search);
        let resumingLive = false;
        try {
            // Taking over after the main window closed (spec 097 §7): following comes back as after a reload.
            resumingLive = !!sessionStorage.getItem('strom.live') || !!becomeMark?.live;
        } catch { /* no storage */ }
        if (params.has('import-url') || params.has('live') || resumingLive) {
            document.documentElement.classList.add('external-opening');
            setTimeout(() => document.documentElement.classList.remove('external-opening'), 20000);
        }
    } catch { /* no URLSearchParams: nothing to hide */ }

    // Initialize settings (theme) early for smooth loading
    SettingsManager.init();

    // Initialize audit log (reads enabled state from settings). A satellite
    // keeps none: the main window logs the edits it saves for it.
    if (!satellite) AuditLogManager.init();

    const debugOptions = initShell();

    if (satellite?.kind === 'overview') {
        startOverviewWindow(satellite);
        return;
    }
    if (satellite) {
        startSatelliteWindow(satellite, debugOptions);
        return;
    }

    // A link beyond the tree (?person= / ?show=waiting): read before anything rewrites the address.
    const startParams = new URLSearchParams(window.location.search);
    const startDeepLink = parseDeepLink(startParams);

    // Storage connection problems (registered before init: onblocked can
    // fire while the database is opening).
    window.addEventListener('strom:storage-blocked', () => {
        UI.showStorageNotice('storage-blocked-notice', strings.storageSafety.storageBlocked);
    });
    // A stored tree left as it was, as the backup before its data update
    // failed (registered before init: the start reads the open tree).
    window.addEventListener(UPDATE_BACKUP_FAILED_EVENT, (e) => {
        const treeId = (e as CustomEvent<{ treeId?: TreeId }>).detail?.treeId;
        const name = treeId ? TreeManager.getTreeMetadata(treeId)?.name ?? '' : '';
        UI.showStorageNotice('update-backup-notice', strings.storageSafety.updateBackupFailed(name));
    });
    window.addEventListener('strom:storage-reopened', () => { void DataManager.storageReopened(); });
    window.addEventListener('strom:storage-closed', () => {
        UI.showStorageNotice('storage-closed-notice', strings.storageSafety.storageClosed, {
            label: strings.storageSafety.reload,
            run: () => window.location.reload(),
        });
    });

    try {
        // Initialize IndexedDB
        await StorageManager.init();

        // Initialize data (includes TreeManager initialization)
        await DataManager.init();

        // Check for tree ID in URL - if specified and valid, switch to it
        const urlTreeId = getTreeIdFromUrl();
        if (urlTreeId && DataManager.getCurrentTreeId() !== urlTreeId) {
            await DataManager.switchTree(urlTreeId as any);
        }
    } catch (err) {
        showStartupError(err);
        return;
    }
    // A satellite that became the main window keeps its Table's state (§3.3; its view: the reload point).
    const becameMain = takeBecomeMainMark();
    if (role.role === 'main' && becameMain?.tree && becameMain.table !== undefined && DataManager.getCurrentTreeId() === becameMain.tree) {
        UI.setTableWindowStart(becameMain.tree, becameMain.table);
    }
    // It took over while the closed main window followed a research (spec 097 §7): that research is followed
    // again as after a reload (its bridge address as stored in this browser), ◎ as it was.
    const tookOver = role.role === 'main' ? becameMain?.live : undefined;
    if (tookOver && DataManager.getCurrentTreeId() === tookOver.treeId) {
        const base = storedResearchBridge(tookOver.researchId)?.base;
        if (base) {
            rememberLiveBridge(base, tookOver.treeId);
            adoptLiveFollowOn(tookOver.follow);
        }
    }
    // The main window: the satellites get their tree from here (spec 079 §0).
    // ⧉ after the view tabs, the indicator of open windows, the Table tab's shortcuts (§1, §4).
    if (role.role === 'main') {
        const windows = startMainWindow();
        window.Strom.Windows = windows;
        initWindowControls(windows);
    }
    // Its title names the open tree, as switched or renamed.
    updateWindowTitle();
    if (role.role === 'main') {
        window.addEventListener('strom:tree-switched', updateWindowTitle);
        window.addEventListener('strom:tree-renamed', updateWindowTitle);
        window.addEventListener('strom:data-changed', updateWindowTitle);
    }
    // "What's new": whether this browser held trees before anything can be added.
    UI.captureReleaseNotesStart();
    // "How Strom works" compares a rule's version with the research connected to the tree.
    setHelpResearchVersion(() => {
        const rid = activeResearchId();
        return rid ? UI.researchBridgeVersion(rid) : '';
    });
    // Its contents start the app tour.
    setHelpTour(() => UI.startTour());
    // "Ask the agent about Strom": the research's agent answers in its terminal (spec 099).
    setHelpAsk({
        state: () => UI.helpAskState(),
        launch: (q, el) => UI.helpAskLaunch('help', { q }, el),
        howToUpdate: () => UI.showResearchUpdateHelp(true),
    });
    // The startup tree is in memory: editing may begin (see .app-loading).
    document.documentElement.classList.remove('app-loading');
    document.getElementById('storage-blocked-notice')?.remove();

    // ---- Shell: everything that does not need readable data ----

    // Initialize zoom/pan
    ZoomPan.init();
    // A touch tap on a card beside its edge pills stays the card's
    installCardTapTarget();
    // The status tip of every reliability pill and card mark
    UI.installStatusTipHost();

    // Overview minimap (wires ZoomPan.onChange + canvas handlers)
    UI.initMinimap();
    UI.initTreeLegend();

    // Sticky generation labels (wires ZoomPan.onChange + resize)
    UI.initGenLabels();

    // Set up TreeRenderer getter for ZoomPan (for centering on reset)
    setTreeRendererGetter(() => TreeRenderer);

    // CSS :has() fallback for older Safari (toast stacking). No-op elsewhere.
    UI.initHasFallback();

    // Initialize keyboard shortcuts
    UI.initKeyboard();

    // Initialize search
    UI.initSearch();

    // Initialize tree switcher
    // The menu's anniversaries read the whole tree: counted after the first render (spec 160 U2).
    holdAnniversaryCount();
    UI.initTreeSwitcher();

    // "History of places": its static dialog's handlers
    UI.initHistoryManage();

    // The add button folds to ＋ where the desktop toolbar does not fit its labels
    initToolbarFit();

    // ⌂ "Focus default person" beside "Focused on" (spec 111)
    initDefaultFocusButtons();

    // Set debug options before rendering
    if (debugOptions.enabled) {
        TreeRenderer.setDebugOptions(debugOptions);
    }

    // Listeners (save failures, tree switches, other tabs) — before any
    // password prompt, so a locked start never saves silently (V3).
    registerAppListeners();

    // A device of the home network (spec 094 P3): only a page at the research's
    // gateway (its port, a code in its address, a pairing of this origin) asks
    // the gateway anything; the app on the web makes no new request.
    if (deviceModeCandidate()) {
        // The start screen, the pairing by the address's code, the tree chosen and followed through the gateway (spec 094 §2).
        void UI.startDeviceApp(APP_VERSION).catch(err => {
            setResearchDevicePage(false);
            UI.closeDeviceBoot();
            console.warn('Device mode did not start', err);
        });
    }

    // PWA: offline indicator always; register the service worker only on the
    // hosted PWA (never in embedded/file:// exports or dev).
    UI.initOnlineIndicator();
    if (shouldRegisterServiceWorker(APP_MODE)) {
        const nav = navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } };
        linkManifest(isSafariOnComputer(nav.userAgent || '', nav.platform || '', nav.maxTouchPoints ?? 0, nav.userAgentData?.brands?.map(b => b.brand))
            ? safariAppName(isBetaBuild(APP_MODE)) : null);
        captureInstallPrompt();
        registerServiceWorker(() => UI.showUpdateAvailable());
    }
    // The pre-release test build (/beta/) says so next to the wordmark.
    if (isBetaBuild(APP_MODE)) {
        // The window title says "Strom Beta" too (as the installed app's name): updateWindowTitle.
        // The phone's More sheet shows "BETA · version" by About (no badge room there).
        document.body.classList.add('beta-build');
        const logo = document.querySelector('.app-wordmark');
        if (logo && !logo.querySelector('.beta-badge')) {
            const badge = document.createElement('span');
            badge.className = 'beta-badge';
            badge.textContent = strings.about.betaBadge;
            badge.title = strings.about.betaTitle;
            // Right after the name, before the unsaved-changes indicator.
            logo.querySelector('.app-logo')?.after(badge);
        }
    }

    // File System Access (reveal controls if supported; sync the file indicator).
    UI.initFileAccess();

    // A .ged dropped anywhere onto the window opens it (no-op without drag and drop).
    UI.initFileDrop();

    // Initialize embedded mode UI (for file:// or non-PWA domains)
    UI.initEmbeddedMode(APP_MODE);

    // Strom Research in the app: welcome-screen offer + menu item gating.
    UI.initResearchPromo();

    // The tree's photos on their way: "Photos k / n" and the notice of those that did not load (spec 116 §6, §7).
    initImageLoadChip(() => DataManager.getCurrentTreeId(), () => DataManager.isReadOnly() || DataManager.isTreeLocked());
    // A phone held sideways: the followed research's panel folds for that indicator and for messages (spec 116).
    watchLandscapePanelFold(() => UI.livePanelOpen(), () => UI.foldLivePanelForOverlay());

    // History in the life timeline (on by default): bridge statuses, tree switches.
    UI.initHistoryLayer();
    UI.initQualityBridge();
    UI.initResearchFixes();
    UI.initVerifyPerson();
    UI.initSurnameSuggest();

    // Linked in the view only: the live bridge's say, other windows' changes of the shown links.
    UI.initViewLinks();
    // A view's print with protected living people goes through the poster's print (spec 166 C7).
    UI.initViewPrint();

    // The family line chosen in the tree view (spec 039): remembered per tree.
    UI.initRodView();


    // ---- Data: runs once the data is readable ----

    /** URL parameters and idle extras after the first real render. */
    const afterFirstRender = (): void => {
        // Handle URL search parameter after render (may override fitToScreen)
        handleUrlSearchParam();

        // Opening from outside: ?import-url= / ?live= (Strom Research on this
        // computer) and the installed app's file handler (launchQueue). Reads
        // its parameters before handleUrlImportParam may clear the address.
        // The showcases' research (spec 143 K4): their snapshots answer again in the page, before anything asks.
        UI.initShowcaseResearch();
        const externalOpen = UI.initExternalOpen();
        // Where a research tree stands with its research (a research that says so).
        UI.initResearchSync();
        // The other research trees' state (switcher marks, "Elsewhere" in the panel).
        UI.initOtherResearch();
        // The switches "Research on" of the research trees (spec 064).
        UI.initResearchLive();
        // Originals waiting for a research (their state lines).
        void UI.initOriginalsQueue();
        // The family's materials from the research (cards' counts, the person's section).
        UI.initMaterials();
        // A tree downloaded in Safari to move to another browser for the research: its banner.
        UI.initResearchTransferBanner();
        // A copy the one-time repair took off a shared research: said once, at its opening.
        UI.initResearchDetachedNotice();
        // A private window: its trees go when it closes (said once).
        void UI.initPrivateWindowNotice();
        // A tree near the memory one page may use: said once (spec 135).
        initMemoryLimitNotice();

        // Handle URL import parameter (from offline version redirect)
        handleUrlImportParam();

        // Sync URL with current tree slug (for refresh persistence and bookmarking)
        syncUrlTreeParam();

        // A link to a person or to "Waiting for you" (the macOS widget, spec 019 U4). With ?import-url= / ?live=
        // (`strom app --person`) once that research's tree is in: it may not be in this browser yet (081).
        if (startDeepLink && !hasEmbeddedData) {
            const link = startDeepLink;
            if (externalOpen) void externalOpen.then(() => UI.openDeepLinkFor(link, startParams));
            else void UI.openDeepLinkFor(link, startParams);
        }
        // Links other windows passed on (a second tab's ?person=, a satellite's launch): from now on, as this window's own.
        openLinksFromOtherWindows();

        // Strom Research: light the "New" marker, maybe the one-time 3.0 card.
        UI.researchPromoAfterFirstRender();
        releaseAnniversaryCount(() => UI.refreshActionMenuBadges());
        // The tree check's dot (spec 184 §2): a report stored, its AI state moved, a report read.
        DataManager.onTreeSaved(() => UI.refreshTreeHealthDots());

        // "What's new" at the first start of a new version, once the app is free.
        UI.initReleaseNotes();
        // Portraits of houses chosen by hand, the same on every device of the research (spec 145 T38).
        UI.initHousePortraitSync();

        // Where the data is: the "changes only in the browser" indicator, and
        // the notice at an edit no file holds (src/file-copy.ts).
        void UI.refreshUnsavedIndicator();
        // Research trees an older index knows no pictures of (spec 108): learnt from their stored data, then painted again.
        void TreeManager.learnMediaFingerprints().then(n => { if (n > 0) UI.refreshUnsavedForResearch(); }).catch(() => undefined);
        window.addEventListener(PERSISTENCE_EVENT, () => { void UI.refreshUnsavedIndicator(); });
        window.addEventListener(FILE_COPY_EVENT, (e) => {
            void UI.handleFileCopyChange((e as CustomEvent<{ treeId: string }>).detail.treeId);
        });
        window.addEventListener(INSTALL_AVAILABILITY_EVENT, () => {
            if (document.getElementById('storage-status-modal')?.classList.contains('active')) {
                void UI.refreshStorageStatusDialog();
            }
        });

        // "On this day" reminder — after the first render, off the critical path.
        const showOtd = () => { void UI.maybeShowOnThisDay(); };
        // The page's own files of pages now closed (a large package's, spool.ts): removed while the app is idle.
        const sweepSpools = () => { void sweepGoneSpools(); };
        if ('requestIdleCallback' in window) {
            (window as unknown as { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(showOtd);
            (window as unknown as { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(sweepSpools);
        } else {
            setTimeout(showOtd, 800);
            setTimeout(sweepSpools, 1000);
        }
    };

    let dataInitDone = false;
    const finishDataInit = async (): Promise<void> => {
        dataInitDone = true;

        // A tree that already cites sources belongs to someone who uses the
        // research fields — keep them visible for that user (one-time default).
        SettingsManager.defaultAdvancedFieldsFromData(DataManager.getData());

        // A tree a newer app saved opens read-only, never written (also
        // after unlocking: an older build never migrates newer data, V3).
        if (!hasEmbeddedData) UI.syncNewerDataState();
        // A tree kept in view mode opens in it (spec 153 K2.2).
        if (!hasEmbeddedData) UI.syncBrowseState();
        // The tree to open is gone or damaged: said, with its backups.
        const openId = DataManager.getCurrentTreeId();
        if (!DataManager.isViewMode() && openId && TreeManager.treeFailure(openId)) UI.handleUnreadableTree(openId);

        // Initialize view mode UI if we have embedded data
        let fileForEdit = false;
        if (hasEmbeddedData) {
            fileForEdit = await UI.initViewMode();
            // If newer version dialog is shown, stop here
            if (DataManager.hasNewerVersionData()) {
                return;
            }
        }

        // Restore focus based on tree's defaultPersonId setting
        if (!hasEmbeddedData || !DataManager.isViewMode()) {
            // Normal app: use tree's defaultPersonId setting (first person, last focused, or specific)
            TreeRenderer.restoreFromSession();
        }
        // For view mode with embedded data: use data as-is (no saved focus state);
        // a gift's app opens with every ancestor shown, in the Family and the Fan view (1220).
        else if (DataManager.isGiftFile()) TreeRenderer.openGiftDepths();

        // Initial render
        await TreeRenderer.renderAsync();

        // Center on focused person with context on initial load
        ZoomPan.centerOnFocusWithContext();

        afterFirstRender();
        if (fileForEdit) UI.tellChangesStayHere();

        // A tree merge interrupted mid-review (reload, crash) is offered back.
        if (!DataManager.isViewMode()) void UI.checkPendingMerges();
        // So is the first load of a research the page ended in, over the empty tree of a new browser.
        void UI.openCutFirstLoad();
    };

    // Local data unlocked (startup prompt, the "Unlock" banner, or before an
    // import): reload the tree now readable, then run the data init once.
    UI.onLocalDataUnlocked = async () => {
        // A switch of the encryption left unfinished goes on with the key now at hand (audit A1).
        if (!DataManager.isViewMode()) await UI.finishPendingEncryptionSwitch();
        if (!DataManager.isViewMode()) {
            await DataManager.reloadCurrentTree();
            const treeId = DataManager.getCurrentTreeId();
            if (treeId) await AuditLogManager.loadForTree(treeId);
            // The history layer's device copy is encrypted too: read it again now.
            void UI.reloadHistoryAfterUnlock();
        }
        if (!dataInitDone) {
            await finishDataInit();
            return;
        }
        // Viewing an embedded file: unlocking only prepares a later import.
        if (DataManager.isViewMode()) return;
        TreeRenderer.restoreFromSession();
        await TreeRenderer.renderAsync();
        ZoomPan.centerOnFocusWithContext();
    };

    // Reconcile the encryption FLAG (localStorage) with what actually sits
    // on disk (IndexedDB): browsers can evict them independently, and a lost
    // flag used to skip the password prompt, load the tree as silently EMPTY
    // and let a subsequent save overwrite the ciphertext (audit K4).
    // A switch OFF left unfinished keeps encrypted trees on purpose: not a lost flag.
    if (!SettingsManager.isEncryptionEnabled() && SettingsManager.getEncryptionPending() !== 'off'
        && await TreeManager.hasEncryptedTrees()) {
        SettingsManager.setEncryption(true);
    }
    // A switch of the encryption left unfinished (a refused write, the page left
    // midway, audit A1): settled now when no password is needed, else after the unlock.
    const switchNeedsUnlock = await UI.settleEncryptionSwitchAtStart();

    // Encrypted embedded file: its password decrypts only this file, with a
    // key of its own — the local session key is never replaced (K8).
    if (DataManager.hasPendingEncryptedData()) {
        UI.showEmbeddedPasswordPrompt(async () => {
            dataInitDone = true;
            // Initialize view mode UI if needed
            const fileForEdit = await UI.initViewMode();

            // Restore focus and render
            TreeRenderer.restoreFromSession();
            await TreeRenderer.renderAsync();
            ZoomPan.centerOnFocusWithContext();
            afterFirstRender();
            if (fileForEdit) UI.tellChangesStayHere();
        });
        console.log(`Strom v${APP_VERSION} initialized (awaiting file password)`);
        return;
    }

    // Encrypted local data: prompt; the data init runs after unlocking.
    // Cancelling leaves an "Unlock" banner (V3). A plain embedded file is
    // shown right away — the local password is asked for only when the
    // file is saved into local storage (ensureLocalUnlocked).
    // Pooled images nothing names any more (no stored tree, backup or state in
    // memory): marked, and removed by a cleanup a week later. Off the startup path.
    // Then the image catalog for trees stored before it (one image at a time;
    // encrypted ones once unlocked — again a while after unlocking).
    // Then the records of older versions kept in today's smaller form (backups, baselines).
    setTimeout(() => {
        void collectPoolGarbage()
            .then(() => dropUnneededRemoteThumbs(TreeManager.waitedImageShas()))
            .then(convertOldRecords)
            .then(() => backfillImageMeta(TreeManager.getTrees().map(t => t.id)))
            .catch(err => console.warn('Image catalog backfill failed', err));
    }, 30_000);

    const showingEmbedded = DataManager.isViewMode() || DataManager.hasNewerVersionData();
    if (!showingEmbedded && !CryptoSession.isUnlocked()
        && (switchNeedsUnlock || (SettingsManager.isEncryptionEnabled() && await TreeManager.hasEncryptedTrees()))) {
        void UI.showLocalUnlockPrompt(async () => {
            await UI.onLocalDataUnlocked?.();
            setTimeout(() => {
                void convertOldRecords().then(() => backfillImageMeta(TreeManager.getTrees().map(t => t.id))).catch(err => console.warn('Image catalog backfill failed', err));
            }, 30_000);
        });
        console.log(`Strom v${APP_VERSION} initialized (locked)`);
        return;
    }

    await finishDataInit();

    console.log(`Strom v${APP_VERSION} initialized`);
});
