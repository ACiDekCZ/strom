/**
 * The start of a window by its role (spec 079 §0, §2, §5), the parts that do
 * not belong to the app's own start in main.ts:
 *
 * - main: the window's name, the registry of satellite windows (undo / redo
 *   as the app does them, links other windows pass on);
 * - satellite: its name and address, the client, launches of the installed
 *   app that reach it (passed on to the main window, never handled here);
 * - second tab: the screen that says the app is open elsewhere, its link and
 *   launches passed on to the main window (second-tab.ts).
 */

import { UI } from '../ui.js';
import { strings } from '../strings.js';
import { WindowBus } from './window-bus.js';
import { WindowRegistry, dataManagerHost } from './window-registry.js';
import { SatelliteClient } from './satellite.js';
import { holdTabLock, otherAppWindows } from '../tab-lock.js';
import { registerPoolAloneCheck } from '../media-pool.js';
import { satellitesHolding } from './window-images.js';
import { MAIN_WINDOW_NAME, newWindowId, satelliteViewMode, satelliteWindowName, tryBecomeMain, type SatelliteParams } from './window-role.js';
import { becomeMain, writeBecomeMainMark, type BecomeMainMark } from './become-main.js';
import { recordReloadPoint } from '../resume-view.js';
import { openForwardedLink, type ForwardedLink, type LinkOpenerDeps } from './window-link.js';
import { SecondTab, renderSecondTab, removeSecondTabScreen } from './second-tab.js';
import { DataManager } from '../data.js';
import { decodeSelectionRef } from '../view-selection-ref.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { PERSON_MENU_ACTION, runSatelliteResearchRow, SatelliteResearchMenu, setSatelliteResearchMenu } from './window-research-menu.js';
import { startOverviewMain } from './overview-main.js';
import { onOverviewChanged } from './overview-window.js';
import { openInNewWindow } from './window-open.js';
import { startAgentMain, type AgentMain } from './agent-main.js';
import { setAgentStateHint } from '../ui/research-ui.js';
import { onBridgeStatus } from '../ui/research-sync-ui.js';
import { onDirectionPlaces } from '../research-directions-write.js';
import type { PersonId } from '../types.js';
import { cardInView, wireMainSelection, wireSatelliteSelection, type MainFocusDeps, type SelectionDeps } from './window-selection.js';
import { hideWindowNotice, showWindowNotice } from '../ui/window-notice.js';
import { windowAgentFollow } from './agent-follow-state.js';
import { setTableResearchForward, TABLE_BUBBLE_ACTION } from './window-table-research.js';
import { setShowOnMapForward } from './window-show-on-map.js';
import { runMainResearchAction, setSatResearchForward } from './window-sat-research.js';
import { registerSatelliteResearchActions } from '../ui/sat-research-main.js';
import { adoptWindowSelection, getSelection } from '../ui/view-selection-ui.js';
import { SettingsManager } from '../settings.js';
import type { MapKind } from '../places.js';
import type { SatelliteKind } from './window-role.js';
import {
    applyViewStateAfterDraw, applyViewStateBeforeDraw, captureViewState, carriedSelectionOf, chooseWindowStart, parseMainFocus, parseViewState,
    readStoredWindowState, storedWindowStateJson, windowStateKey, withCarriedSelection, type CarriedSelection,
    type StoredWindowState, type ViewStateSource, type ViewStateTarget, type ViewWindowState,
} from './view-window-state.js';

/** The main window's registry (null in any other window). */
let registry: WindowRegistry | null = null;

export function getWindowRegistry(): WindowRegistry | null {
    return registry;
}

/** A launch handle as launchQueue gives it (a FileSystemFileHandle). */
interface FileHandleLike {
    getFile?: () => Promise<File>;
}

/** How the main window opens a link: the handlers its own start uses (main.ts, research-ui, deep links). */
const appLinkOpener: LinkOpenerDeps = {
    currentTree: () => {
        const id = DataManager.getCurrentTreeId();
        if (!id) return null;
        return { id, researchId: TreeManager.getTreeMetadata(id)?.research?.id ?? null };
    },
    pickTree: (params) => {
        const tree = TreeManager.getTreeFromUrl(params);
        return tree ? { id: tree.id, researchId: tree.research?.id ?? null } : null;
    },
    switchTree: async (treeId) => { await UI.switchToTree(treeId); },
    externalRequest: (params) => UI.runExternalRequest(params),
    search: (query) => UI.handleSearchResults(DataManager.searchPersons(query), query),
    deepLink: (link, matches) => UI.openDeepLink(link, matches),
    openFile: (handle) => {
        const h = handle as FileHandleLike | null;
        if (!h || typeof h.getFile !== 'function') return;
        void h.getFile().then(
            (file) => UI.openGedcomFile(file),
            (err) => console.warn('Forwarded file unreadable', err),
        );
    },
};

/** Open what another window passed on: an address (a person, a search, the research's requests), files of the installed app. */
export function openLinkFromWindow(link: ForwardedLink): Promise<void> {
    return openForwardedLink(link, appLinkOpener).catch((err) => console.warn('Forwarded link not opened', err));
}

/**
 * The main window opens links of other windows from now on (after its first
 * render, as its own address's): those that came before are opened now.
 */
export function openLinksFromOtherWindows(): void {
    registry?.setLinkHandler((link) => { void openLinkFromWindow(link); });
}

/** The main window: its name (other windows find it by it) and the registry of satellites. */
export function startMainWindow(): WindowRegistry {
    try { window.name = MAIN_WINDOW_NAME; } catch { /* not settable */ }
    const windowId = newWindowId();
    // The pool's cleanup removes an unused image at once only when no other window of the app runs (spec 135).
    holdTabLock(windowId);
    registerPoolAloneCheck(async () => !(await otherAppWindows(satellitesHolding())));
    registry = new WindowRegistry({
        bus: new WindowBus(windowId),
        host: dataManagerHost({
            // As the app's own Undo: the drawing, the toolbar and the toast follow.
            undo: () => UI.performUndo(),
            redo: () => UI.performRedo(),
            // Where a satellite without a state of its own starts (its reload, another tree).
            focus: () => mainFocusNow(),
            // Following the agent, a centre chosen in another window is only marked (spec 110 §4): the satellites say so.
            followingAgent: () => mainFollowsAgent(),
        }),
    });
    registry.start();
    // The research's stream rests only while every window of the app is hidden (K063): the satellites say when they are seen.
    UI.watchSatellitesSeen(registry);
    wireMainSelection(registry, { ...selectionDeps(), mainFocus: mainFocusDeps() });
    // The person menu's research rows of a satellite (§2, 2g): listed and run here, as this window's own menu.
    const researchItems = (personId: string) => (DataManager.getPerson(personId as PersonId) ? UI.personResearchMenuItems(personId as PersonId) : null);
    registry.setResearchMenuProvider((personId) => researchItems(personId) ?? []);
    // The Research overview in a window of its own (spec 079 K3): its state sent there, its actions run here.
    const overview = startOverviewMain(registry, {
        state: () => UI.overviewWindowState(),
        run: (a) => UI.runOverviewWindowAction(a),
        openChanged: (open) => UI.overviewWindowOpenChanged(open),
        // The overview's sections in windows of their own (spec 161): rows in the overview here, a section back when its window closed.
        sectionsChanged: (open, closed) => UI.sectionWindowsChanged(open, closed),
        openSection: (key) => {
            UI.noteSectionWindowOpening(key);
            openInNewWindow('overview', undefined, key);
        },
    });
    wireAgentMain(registry);
    // "On the map" of a satellite (spec 098 §6): its selection on this window's map, in the same tree only.
    registry.setShowOnMapHandler((ref, treeId) => {
        if (treeId && treeId !== DataManager.getCurrentTreeId()) return;
        const sel = decodeSelectionRef(ref);
        if (sel) UI.showSelectionOnMap(sel);
    });
    // The research actions a satellite asks for (its map's "Look up in the research", …): run here.
    registerSatelliteResearchActions(UI);
    registry.setResearchActionHandler((action, args) => {
        const own = runMainResearchAction(action, args);
        if (own.handled) return own.result;
        if (action === PERSON_MENU_ACTION) {
            runSatelliteResearchRow(args, { items: researchItems, run: (personId, a) => UI.runPersonMenuAction(personId as PersonId, a) });
            return;
        }
        // A research bubble's action of a satellite's Table (spec 097 §5): only one this window's bubble offers.
        if (action === TABLE_BUBBLE_ACTION) {
            UI.runForwardedTableResearchAction(args);
            return;
        }
        return overview.handle(action, args).result;
    });
    return registry;
}

/** The agent's state for the other windows (spec 097 K1.3; null: not the main window). */
let agentMain: AgentMain | null = null;

export function mainAgentState(): AgentMain | null {
    return agentMain;
}

/**
 * The agent's state sent to the other windows (spec 097 K1.3): after every
 * hint of a change (the research panel drawn, the cards' research word, a
 * bridge's status, the lines' places read, another tree), at most one post
 * per tick; the whole state to a window that says hello or asks.
 */
function wireAgentMain(reg: WindowRegistry): void {
    agentMain = startAgentMain(reg, { sections: () => UI.agentWindowState() });
    const hint = () => agentMain?.changed();
    setAgentStateHint(hint);
    onOverviewChanged(hint);
    onBridgeStatus(hint);
    onDirectionPlaces(hint);
    window.addEventListener('strom:tree-switched', hint);
}

/** The app's side of the shared selection (spec 079 §2). */
function selectionDeps(): SelectionDeps {
    return {
        viewMode: () => TreeRenderer.getViewMode(),
        setTableSelectionShare: (share) => UI.setTableSelectionShare(share),
        tableSharedSelect: (id, scroll) => UI.tableSharedSelect(id, scroll),
        setWindowSelected: (id) => TreeRenderer.setWindowSelected(id),
        glideTo: (id) => { ZoomPan.glideToPerson(id); },
        reveal: (id) => TreeRenderer.revealWindowSelected(id),
        recenter: (id) => recenterOn(id),
    };
}

/** The main window follows the research agent now (spec 097 §4): following on and not paused here. */
function mainFollowsAgent(): boolean {
    return UI.liveFollowView() !== null && !UI.liveFollowPausedHere();
}

/**
 * A centre chosen in another window (spec 110 §3): as the card's Focus, in
 * the view shown (Descendants stays Descendants, its new root); stored as
 * the tree's last focus as the card's Focus stores it. The Timeline and the
 * Map bring the person into view, the Table selects their row.
 */
function focusFromWindow(id: PersonId, history: 'push' | 'replace'): void {
    const mode = TreeRenderer.getViewMode();
    const reveal = mode === 'timeline' ? (pid: PersonId) => TreeRenderer.revealTimelinePerson(pid)
        : mode === 'map' ? (pid: PersonId) => UI.revealMapPerson(pid)
        : undefined;
    void TreeRenderer.setFocus(id, true, reveal, { history }).then(() => {
        if (TreeRenderer.getViewMode() === 'table') UI.tableSharedSelect(id, true);
    });
}

/** The app's side of a centre chosen in another window (spec 110 §2–§7). */
function mainFocusDeps(): MainFocusDeps {
    return {
        focusId: () => TreeRenderer.getFocusPersonId(),
        exists: (id) => !!DataManager.getPerson(id),
        // Hidden here (§7): the main window's Table leaves the person out (its filter, search or list).
        // The charts hide no one (privacy hides only in an export).
        hidden: (id) => UI.tableHidesPerson(id),
        followingAgent: () => mainFollowsAgent(),
        focus: (id, history) => focusFromWindow(id, history),
        showNotice: (n, announce, actions) => showWindowNotice(n, announce, actions),
        hideNotice: () => hideWindowNotice(),
        drawn: (id) => {
            const mode = TreeRenderer.getViewMode();
            if (mode === 'family' || mode === 'descendants') return cardInView(document, id) !== null;
            if (mode === 'fan') return TreeRenderer.getFanView()?.hasPerson(id) ?? null;
            return null;
        },
        back: () => { void TreeRenderer.goBack(); },
        goTo: (id) => { void TreeRenderer.setFocus(id); },
    };
}

/**
 * Another window's choice made this window's centre (spec 079 K2.1), as the
 * card's Focus does: the new focus's depth; the family chart glides to the
 * card with its zoom kept, Descendants and the Fan place it as their Focus
 * does. Nothing is stored in the tree (the main window does not change).
 */
function recenterOn(id: PersonId): boolean {
    if (!DataManager.getPerson(id)) return false;
    if (TreeRenderer.getViewMode() === 'family') {
        const scale = ZoomPan.getScale();
        void TreeRenderer.setFocus(id, false, (pid) => { ZoomPan.glideToPerson(pid, scale); });
    } else {
        void TreeRenderer.setFocus(id, false);
    }
    return true;
}

/** A satellite's side of the shared selection (spec 079 §2); following the agent, another window's choice is only marked (spec 097 §4). */
export function startSatelliteSelection(client: SatelliteClient): void {
    wireSatelliteSelection(client, { ...selectionDeps(), agentAttached: () => windowAgentFollow() === 'attached' });
    // The person menu's research rows come from the main window and run there (§2, 2g).
    setSatelliteResearchMenu(new SatelliteResearchMenu(client));
    // So do the research actions of the Table's bubbles (spec 097 §5).
    setTableResearchForward({
        mainOpen: () => client.connection === 'connected',
        run: (args, focusMain) => {
            client.researchAction(TABLE_BUBBLE_ACTION, args);
            if (focusMain) void client.requestMainFocus();
        },
    });
    // "On the map" (spec 098 §6): the main window shows the selection on its map and comes forward.
    setShowOnMapForward({
        mainOpen: () => client.connection === 'connected',
        send: (ref) => { client.showOnMap(ref); void client.requestMainFocus(); },
    });
    // The other research actions this window holds no bridge for (its map's "Look up in the research", …).
    setSatResearchForward({
        mainOpen: () => client.connection === 'connected',
        run: (id, args, focusMain) => {
            client.researchAction(id, args);
            if (focusMain) void client.requestMainFocus();
        },
        ask: (id, args, waitMs) => client.researchActionResult(id, args, waitMs),
    });
    // The open source's images come through the main window: what it says of them follows its closing and return.
    client.on('connection', () => UI.researchImagesBridgeChanged());
}

/** A launch as launchQueue hands it over. */
interface LaunchParamsLike {
    files?: ArrayLike<unknown>;
    targetURL?: string;
}

/**
 * Launches of the installed app that reach a window which does not open them
 * (a satellite, a second tab): `forward` passes each to the main window. The
 * launch that opened this window (its own address) is not one.
 */
export function forwardLaunches(forward: (link: ForwardedLink) => void, startSearch: string): void {
    const lq = (window as unknown as { launchQueue?: { setConsumer?: (consumer: (params: LaunchParamsLike) => void) => void } }).launchQueue;
    if (!lq || typeof lq.setConsumer !== 'function') return;
    let startupSeen = false;
    try {
        lq.setConsumer((params) => {
            let search = '';
            if (typeof params?.targetURL === 'string') {
                try { search = new URL(params.targetURL).search; } catch { /* not a URL */ }
            }
            const files = params?.files ? Array.from(params.files) : [];
            const isStartup = !startupSeen && search === startSearch;
            startupSeen = true;
            const link = { ...(search && !isStartup ? { search } : {}), ...(files.length ? { files } : {}) };
            if (!link.search && !link.files) return;
            forward(link);
        });
    } catch (err) {
        console.warn('launchQueue unavailable', err);
    }
}

/** A satellite's launches: the main window opens them; it is asked to the front and this window says so. */
export function forwardSatelliteLaunches(client: SatelliteClient, startSearch: string): void {
    forwardLaunches((link) => {
        client.forwardLink(link);
        void client.requestMainFocus();
        UI.showToast(strings.win.linkForwarded, 4000);
    }, startSearch);
}

/**
 * A satellite window: its name, its id written into the address (a reload
 * keeps it), and the client that gets the tree from the main window.
 */
export function startSatelliteClient(params: SatelliteParams): SatelliteClient {
    try { window.name = satelliteWindowName(params.windowId); } catch { /* not settable */ }
    if (params.newId) {
        try {
            const url = new URL(window.location.href);
            url.searchParams.set('w', params.windowId);
            history.replaceState(null, '', url.toString());
        } catch { /* the address stays */ }
    }
    // Its memory holds pooled images the main window's pool cleanup must know of (spec 135).
    holdTabLock(params.windowId);
    return new SatelliteClient(params);
}

/**
 * Another tab while the main window is open (§5): nothing is loaded or
 * stored; the screen saying so, its link and launches passed on to the main
 * window. "Open as another window" removes the screen and `startSatellite`
 * starts the app as a satellite here (no reload).
 */
export function showSecondTab(startSatellite: (params: SatelliteParams) => void): SecondTab {
    const startSearch = window.location.search;
    const tab = new SecondTab({
        becomeSatellite: (params) => {
            removeSecondTabScreen();
            startSatellite(params);
        },
        // The main window closed (§5): this tab starts as the main window, with the link it did not pass on.
        becomeMain: (search) => becomeMain({
            tryLock: () => tryBecomeMain(),
            prepare: () => prepareMainStart({ tree: null, search }),
            restart: () => window.location.reload(),
        }),
    });
    tab.start();
    renderSecondTab(tab);
    forwardLaunches((link) => tab.forwardLink(link), startSearch);
    return tab;
}

/**
 * What a window writes before it starts again as the main window (§3.3, §5):
 * the mark (the new page tries again for the lock a moment), the reload point
 * and the Table's state of a satellite, its address without `okno=`.
 */
function prepareMainStart(opts: { tree: string | null; search?: string | null; table?: unknown; live?: BecomeMainMark['live'] }): void {
    writeBecomeMainMark({ tree: opts.tree, ...(opts.table !== undefined ? { table: opts.table } : {}), ...(opts.live ? { live: opts.live } : {}), at: Date.now() });
    try {
        const url = new URL(window.location.href);
        if (opts.search) url.search = opts.search;
        else url.search = opts.tree ? `?tree=${encodeURIComponent(opts.tree)}` : '';
        url.hash = '';
        history.replaceState(null, '', url.toString());
    } catch { /* the address stays */ }
}

/** What a satellite writes before it starts again as the main window: its view (the reload point), its Table, the mark. */
function prepareSatelliteMain(client: SatelliteClient, kind: SatelliteParams['kind'], live?: BecomeMainMark['live']): void {
    const tree = client.treeId;
    const view = satelliteViewMode(kind);
    // The reload point needs a person: the focus, else the first one of the tree (the Table keeps its own row).
    const person = TreeRenderer.getFocusPersonId() ?? DataManager.getAllPersons().find(p => !p.isPlaceholder)?.id ?? null;
    if (tree && person) recordReloadPoint({ tree, person, view });
    prepareMainStart({ tree, table: view === 'table' ? UI.tableWindowState() : undefined, live });
}

/**
 * "Make this the main window" in a satellite (§3.3): the lock taken (another
 * window has it: nothing happens), then the window starts again as the main
 * one — its tree from storage (the saved state, newer than this copy may be),
 * its view (the reload point) and the Table's state kept. The opener's live
 * session copied into this window is not its own and goes.
 */
export function makeSatelliteMain(client: SatelliteClient, kind: SatelliteParams['kind']): Promise<boolean> {
    return becomeMain({
        tryLock: () => tryBecomeMain(),
        prepare: () => {
            try { sessionStorage.removeItem('strom.live'); } catch { /* no storage */ }
            prepareSatelliteMain(client, kind);
        },
        restart: () => window.location.reload(),
    });
}

/**
 * Taking over after the main window closed while it followed a research
 * (spec 097 §7): as "Make this the main window", with the research followed
 * in the mark (the new main window follows it again, ◎ as it was); the
 * session's copy (`strom.live`) is not removed here, the new main window
 * writes it anew from the bridge address stored in this browser.
 * `locked`: the lock is held, before the reload.
 */
export function takeOverAsMain(client: SatelliteClient, kind: SatelliteParams['kind'], live: NonNullable<BecomeMainMark['live']>, locked: () => void): Promise<boolean> {
    return becomeMain({
        tryLock: () => tryBecomeMain(),
        prepare: () => {
            locked();
            prepareSatelliteMain(client, kind, live);
        },
        restart: () => window.location.reload(),
    });
}

/**
 * "Open Strom" in a satellite whose main window closed (§3.3): a new main
 * window at the app's own address (its path kept: a file opened from disk,
 * /strom.html), without this window's session (`noopener`).
 */
export function openMainWindow(): void {
    let href = './';
    try {
        const url = new URL(window.location.href);
        url.search = '';
        url.hash = '';
        href = url.toString();
    } catch { /* the folder */ }
    try { window.open(href, MAIN_WINDOW_NAME, 'noopener'); } catch (err) { console.warn('Main window not opened', err); }
}

// ---- the state a new window of a view takes over (spec 079 §1) ----

/** This window's person in the centre (the Table's: its active row's person) and its generations. */
function mainFocusNow(): { personId: string; depthUp: number; depthDown: number } | null {
    const personId = appViewStateSource.viewMode() === 'table' ? appViewStateSource.tableFocus() ?? appViewStateSource.focus() : appViewStateSource.focus();
    if (!personId) return null;
    return { personId, depthUp: TreeRenderer.getFocusDepthUp(), depthDown: TreeRenderer.getFocusDepthDown() };
}

/** The main window's views, as a new window of a view takes them over. */
const appViewStateSource: ViewStateSource = {
    viewMode: () => TreeRenderer.getViewMode(),
    focus: () => TreeRenderer.getFocusPersonId(),
    tableFocus: () => UI.tableFocusPerson(TreeRenderer.getFocusPersonId()),
    windowSelected: () => TreeRenderer.getWindowSelected(),
    depthUp: () => TreeRenderer.getFocusDepthUp(),
    depthDown: () => TreeRenderer.getFocusDepthDown(),
    chartZoom: () => {
        const view = TreeRenderer.getViewMode();
        if (view !== 'family' && view !== 'descendants') return null;
        const { width, height } = ZoomPan.getViewportSize();
        if (!width || !height) return null;
        const middle = ZoomPan.viewCenterWorld();
        return { scale: ZoomPan.getScale(), x: middle.x, y: middle.y };
    },
    fullFamilies: () => TreeRenderer.isDescendantsFullFamilies(),
    fan: () => ({
        generations: TreeRenderer.getFanGenerations(),
        ...(TreeRenderer.isFanAllGenerations() ? { allGenerations: true } : {}),
        descGenerations: TreeRenderer.getFanDescGenerations(),
        shape: TreeRenderer.getFanShape(),
        colorMode: TreeRenderer.getFanColorMode(),
        ...TreeRenderer.getFanLook(),
    }),
    map: () => ({
        scope: UI.mapScope,
        center: UI.mapCenter ? { lat: UI.mapCenter.lat, lon: UI.mapCenter.lon } : null,
        zoom: UI.mapZoom,
        kinds: SettingsManager.getMapKindsStored(),
        time: {
            on: UI.mapTimeOn, year: UI.mapTimeYear,
            ...(UI.mapPathTarget ? { path: UI.mapPathTarget, mode: UI.mapLineMode, colors: UI.mapLineColors } : {}),
        },
    }),
};

/** A satellite's views, as they take the main window's state over (nothing stored). */
const appViewStateTarget: ViewStateTarget = {
    hasPerson: (id) => !!DataManager.getPerson(id) && !DataManager.getPerson(id)?.isPlaceholder,
    setFocus: (id, up, down) => TreeRenderer.setWindowStart(id, up, down),
    setWindowSelected: (id) => TreeRenderer.setWindowSelected(id),
    setFullFamilies: (on) => TreeRenderer.setDescendantsFullFamilies(on),
    setFan: (fan) => TreeRenderer.setWindowFan(fan),
    setMap: (m) => {
        UI.applyMapScopeFromWindow(m.scope);
        UI.mapCenter = m.center ? { lat: m.center.lat, lon: m.center.lon } : null;
        UI.mapZoom = m.zoom;
        // The kinds are this device's: the same here unless changed meanwhile (a satellite keeps them in its memory).
        const kinds = m.kinds as MapKind[];
        // An empty list: only the Family houses (1215).
        if (Array.isArray(kinds) && kinds.join() !== SettingsManager.getMapKindsStored().join()) SettingsManager.setMapKinds(kinds);
        UI.mapTimeOn = m.time.on;
        UI.mapTimeYear = m.time.year;
        UI.mapPathTarget = m.time.path && DataManager.getPerson(m.time.path) ? m.time.path : null;
        UI.mapLineMode = m.time.mode ?? 'quarter';
        UI.mapLineColors = m.time.colors ?? true;
    },
    restoreZoom: (zoom) => ZoomPan.restoreView(zoom.scale, zoom.x, zoom.y),
    centerView: () => TreeRenderer.centerForViewMode(),
};

/**
 * The starting state a new window of `kind` gets from this window (§1 "What
 * is carried over"; the main window's ⧉ and a satellite's alike).
 */
export function windowStartState(kind: SatelliteKind): unknown {
    if (kind !== 'table') return withWindowSelection(kind, captureAppViewState(kind));
    const state = UI.tableWindowState();
    // From another view: the person selected here is the selected row there.
    if (TreeRenderer.getViewMode() !== 'table' && state.rowType === 'persons') {
        const focus = TreeRenderer.getFocusPersonId();
        if (focus) state.selected = `p:${focus}`;
    }
    return withWindowSelection(kind, state);
}

/** This window's selection with "Hide others" and the views' scopes of the open tree (spec 098 §7, §11.0). */
function windowSelectionNow(): CarriedSelection {
    return {
        selection: getSelection(),
        mapScope: UI.mapScopeNow(),
        timelineScope: UI.viewScopeNow('timeline'),
        tableScope: UI.viewScopeNow('table'),
    };
}

/**
 * A starting state of a window of a tree's view with this window's
 * selection and map scope beside it (spec 098 §7); the overview's window
 * has neither.
 */
export function withWindowSelection(kind: SatelliteKind, state: unknown): unknown {
    if (kind === 'overview') return state;
    return withCarriedSelection(state, windowSelectionNow());
}

/** The main window's state of its views for a new window of `kind` (undefined: the Table's is table-ui's). */
export function captureAppViewState(kind: SatelliteKind): ViewWindowState | undefined {
    return captureViewState(kind, appViewStateSource);
}

/**
 * A satellite's start of every tree it gets (the returned function, called
 * after the tree's default person was chosen and before the drawing):
 *
 * - its first tree: the state the main window sent (`init`, before the
 *   tree), else the state this window kept over its reload (`kept`, the
 *   same tree) — its person, generations, the view's own settings;
 * - a state whose person the tree no longer has counts as none; without a
 *   person of a state (a reload without one, another tree from the main
 *   window) the main window's person in the centre, sent with the tree —
 *   never the tree's first person with all its family for want of a state;
 * - after the drawing Family and Descendants take the zoom and middle of
 *   the state, or centre as they would on their own.
 */
export function wireSatelliteViewStart(client: SatelliteClient, kept: StoredWindowState | null = null): () => void {
    let init: ViewWindowState | null = null;
    let initSelection: CarriedSelection | null = null;
    let first = true;
    let afterDraw: ViewWindowState | null = null;
    let drawnTree: string | null = null;
    client.on('init', ({ kind, state }) => {
        if (!first) return;
        init = parseViewState(kind, state);
        initSelection = carriedSelectionOf(state);
    });
    client.on('tree', ({ treeId }) => {
        if (treeId === drawnTree) return;
        drawnTree = treeId;
        const state = afterDraw;
        afterDraw = null;
        // Only the charts frame themselves after drawing (the Table, the fan, the timeline and the map do it while drawing).
        const view = TreeRenderer.getViewMode();
        if (view !== 'family' && view !== 'descendants') return;
        void TreeRenderer.renderAsync().then(() => applyViewStateAfterDraw(state, TreeRenderer.getViewMode(), appViewStateTarget));
    });
    return () => {
        const treeId = DataManager.getCurrentTreeId();
        let state: ViewWindowState | null = null;
        let carried: CarriedSelection | null = null;
        if (first) {
            first = false;
            // The main window switched trees meanwhile: its state was another tree's.
            const sameTree = !client.requestedTreeId || treeId === client.requestedTreeId;
            if (init || initSelection) {
                state = sameTree ? init : null;
                carried = sameTree ? initSelection : null;
            } else if (kept && kept.tree === treeId) {
                state = parseViewState(kept.kind, kept.state);
                carried = carriedSelectionOf(kept.state);
            }
            init = null;
            initSelection = null;
        }
        // The selection and the map's scope first: the map's scope Selection needs the selection (§7).
        if (carried) {
            adoptWindowSelection(carried.selection);
            UI.applyMapScopeFromWindow(carried.mapScope);
            if (carried.timelineScope) UI.applyViewScopeFromWindow('timeline', carried.timelineScope);
            if (carried.tableScope) UI.applyViewScopeFromWindow('table', carried.tableScope);
        }
        const start = chooseWindowStart(state, parseMainFocus(client.mainFocus), appViewStateTarget.hasPerson);
        if (start.focus) appViewStateTarget.setFocus(start.focus.personId, start.focus.depthUp, start.focus.depthDown);
        if (start.state) applyViewStateBeforeDraw(start.state, appViewStateTarget);
        afterDraw = start.state;
    };
}

/**
 * What a satellite kept of itself for its reload (§1): its tree, view and
 * the view's state, read once at its start; null when there is none for the
 * view of its address.
 */
export function keptSatelliteState(windowId: string, kind: SatelliteKind): StoredWindowState | null {
    let raw: string | null = null;
    try { raw = sessionStorage.getItem(windowStateKey(windowId)); } catch { /* no storage */ }
    return readStoredWindowState(raw, kind);
}

/**
 * A satellite keeps its own state for its reload (F5, the window restored by
 * the browser) in its sessionStorage — written as the page goes or is
 * hidden; never localStorage or IndexedDB: the person in the centre, the
 * generations, the zoom and middle, the fan's and the map's settings, or the
 * Table's row type, view, filters, sort and row.
 */
export function keepSatelliteState(client: SatelliteClient): void {
    const save = (): void => {
        if (!client.hasTree) return;
        const kind = client.kind;
        let json: string | null = null;
        try {
            const state = withWindowSelection(kind, kind === 'table' ? UI.tableWindowState() : captureAppViewState(kind));
            json = storedWindowStateJson(client.treeId, kind, state);
        } catch (err) {
            console.warn('Window state not kept', err);
        }
        if (!json) return;
        try { sessionStorage.setItem(windowStateKey(client.windowId), json); } catch { /* no storage */ }
    };
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });
}
