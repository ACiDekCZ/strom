/**
 * The main window's side of the app's windows (spec 079 §0, §4): the list of
 * satellite windows, the window revision of the open tree, and the messages
 * that keep every satellite's copy of the tree in step.
 *
 * Window revision: a number of the open tree that only the main window
 * raises — on every change of it (an edit here or from a satellite, undo,
 * redo, a load from the research, unlocking, a switch to another tree). A
 * satellite's edit names the revision it was made on; another revision means
 * the tree changed meanwhile and the edit is refused (§3.4). The revision is
 * read from the tree's state itself (its id, its data object, the data's
 * content revision, the lock), so no change can slip past it; saves and data
 * events only make it be read at once. A save that changes no content (the
 * last focus, the default person) raises nothing: no edit is refused for it.
 */

import { publishPoolSource, holdSatelliteImages } from './window-images.js';
import { imageMetaFor } from '../image-meta.js';
import { DataManager } from '../data.js';
import { expandedData } from '../image-expand.js';
import { treeImages, onImagesInterned } from '../image-intern.js';
import { IMAGES_ARRIVED_EVENT, imageLoads, type FieldKey } from '../image-loads.js';
import { blobsForWindow, remotePhotosOf, watchRemotePhotos } from './remote-photos.js';
import { TreeManager } from '../tree-manager.js';
import type { TreeId } from '../types.js';
import { WindowBus, answerWhenFocused, FOCUS_WAIT_MS, type MessageOf, type WindowMessageBody, type WindowBounds, type WindowStatus, type EditRefusal } from './window-bus.js';
import { newWindowId, overviewSectionKey, satelliteUrl, satelliteWindowName, type OverviewSectionKey, type SatelliteKind } from './window-role.js';
import { placeSectionWindow, rememberSectionBounds } from './section-window-place.js';
import { parseAgentFollow, type AgentFollow } from './agent-follow-state.js';
import { forgetWindow, layoutKey, readLayoutWindow, rememberWindow, rememberedKeys, rememberedWindow, setWindowInMain } from './window-layout.js';
import { placeRemembered, screensNow, type PlaceWhere, type ScreensNow, type WindowPlace } from './window-screens.js';

/** What the registry needs of the main window (DataManager's by default; a test passes its own). */
export interface MainWindowHost {
    treeId(): TreeId | null;
    treeName(treeId: TreeId): string;
    treeExists(treeId: TreeId): boolean;
    /** The open tree as stored, as a JSON-shaped object for the channel to clone (never one string of the whole tree). */
    storedData(): unknown;
    /** Values that change whenever the open tree changes (compared item by item, by identity). */
    stateStamp(): readonly unknown[];
    /** Save a satellite's edit as an edit of this window (one undo step named `label`). */
    /** `listsOnly`: the edit changed only the lists of people (N2): only those are taken. */
    applyEdit(json: string, label: string, listsOnly?: boolean): boolean;
    /** A staged dialog is open here: no edit from outside now. */
    busy(): boolean;
    undo(): void;
    redo(): void;
    canUndo(): boolean;
    canRedo(): boolean;
    live(): boolean;
    locked(): boolean;
    readOnly(): boolean;
    /** View mode (spec 153): the satellites take it from the status. */
    browse?(): boolean;
    /** The lists of people may be changed (also while readOnly because the tree follows a research, N2). */
    listsOpen?(): boolean;
    /** Undo / redo would be refused now (DataManager.undoLocked: a list's step goes while following, N2). */
    undoLocked?(which: 'undo' | 'redo'): boolean;
    researchState(): unknown;
    /** Subscribe to every save of the open tree; returns the unsubscribe. */
    onSaved(cb: () => void): () => void;
    focusSelf(): void;
    hasFocus(): boolean;
    /** The person in the centre and its generations (sent with the tree: where a satellite without a state starts); null: none. */
    focus?(): { personId: string; depthUp: number; depthDown: number } | null;
    /** This window follows the research agent now (spec 097 §4, not paused): the status says it (spec 110 §4). */
    followingAgent?(): boolean;
    /**
     * The open tree holds new images (data URLs) that a save under way puts
     * into the pool, after which the tree holds their references (spec 135).
     */
    imagesSettling?(): boolean;
    /** Subscribe to the open tree's new images becoming pool references after a save (spec 135); returns the unsubscribe. */
    onImagesInterned?(cb: () => void): () => void;
}

/** The main window as DataManager and TreeManager have it. */
export function dataManagerHost(overrides: Partial<MainWindowHost> = {}): MainWindowHost {
    const changed = () => {
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
    };
    return {
        treeId: () => DataManager.getCurrentTreeId(),
        treeName: (id) => TreeManager.getTrees().find(t => t.id === id)?.name ?? '',
        treeExists: (id) => TreeManager.getTrees().some(t => t.id === id),
        storedData: () => DataManager.storedWindowData(),
        stateStamp: () => [DataManager.getCurrentTreeId(), DataManager.getData(), DataManager.getContentRevision(), DataManager.isLocked()],
        applyEdit: (json, label, listsOnly) => DataManager.applyWindowEdit(json, label, listsOnly),
        busy: () => DataManager.isEditSessionActive(),
        undo: () => { if (DataManager.undo()) changed(); },
        redo: () => { if (DataManager.redo()) changed(); },
        canUndo: () => DataManager.canUndo(),
        canRedo: () => DataManager.canRedo(),
        live: () => DataManager.isLiveFollowing(),
        locked: () => DataManager.isLocked(),
        readOnly: () => DataManager.isReadOnly() || DataManager.isTreeLocked(),
        browse: () => DataManager.isBrowse(),
        listsOpen: () => !DataManager.listsReadOnly(),
        undoLocked: (which) => DataManager.undoLocked(which),
        researchState: () => null,
        onSaved: (cb) => DataManager.onTreeSaved(cb),
        focusSelf: () => { if (typeof window !== 'undefined') window.focus(); },
        hasFocus: () => typeof document !== 'undefined' && document.hasFocus(),
        focus: () => null,
        imagesSettling: () => {
            const id = DataManager.getCurrentTreeId();
            return !!id && TreeManager.hasUnsettledSave(id) && treeImages(DataManager.getData()).urls.size > 0;
        },
        onImagesInterned: (cb) => onImagesInterned((treeId) => { if (treeId === DataManager.getCurrentTreeId()) cb(); }),
        ...overrides,
    };
}

/** A satellite window as the main window knows it. */
export interface WindowEntry {
    id: string;
    kind: SatelliteKind;
    treeId: TreeId | null;
    /** This main window opened it and holds its reference (focus, close, `closed`). */
    opened: boolean;
    /** It said hello (it runs and has the tree or gets it). */
    connected: boolean;
    /** Its view's state from its hello (K4), and where it stood when it left. */
    state?: unknown;
    bounds?: WindowBounds;
    /** An overview window of one section (spec 161): the section's key. */
    section?: OverviewSectionKey;
    /** Its own following of the agent as it last said (spec 097; null: none, no live session). */
    agent?: AgentFollow | null;
    /** It reads the tree's pooled images from their references (spec 135): they go as they are. */
    poolRefs?: boolean;
    /** It takes the tree as `data` (an older window, 3.31 and before, only as one JSON string). */
    takesData?: boolean;
    /** It is seen as it last said (K063; absent: it never said, an older window). */
    visible?: boolean;
    /** The last moment it was known to be seen (its last word while seen, or its word that it hid). */
    seenAt?: number;
}

interface Entry extends WindowEntry {
    win: Window | null;
    initial?: unknown;
    initSent: boolean;
    /**
     * Another satellite of this window's browsing context opened it (§2 ⧉):
     * `window.open('', its name)` finds it, so it can be brought forward
     * and closed as one this window opened.
     */
    reachable?: boolean;
}

/** A window a satellite opened, until its hello (§2 ⧉). */
interface Spawned {
    kind: SatelliteKind;
    state?: unknown;
    reachable: boolean;
    at: number;
}

/** A window a satellite opened that has not said hello by then is forgotten (blocked meanwhile, closed at once). */
export const SPAWN_FORGET_MS = 60000;

/** Window size per kind (§1 openSatellite). */
export const DEFAULT_WINDOW_SIZE: Record<SatelliteKind, { width: number; height: number }> = {
    table: { width: 1200, height: 800 },
    family: { width: 1000, height: 750 },
    descendants: { width: 1000, height: 750 },
    timeline: { width: 1000, height: 750 },
    fan: { width: 1000, height: 750 },
    map: { width: 1000, height: 750 },
    overview: { width: 900, height: 900 },
};

/** The main window and its screen (what placeNextTo reads). */
export interface ScreenGeometry {
    screenX: number;
    screenY: number;
    outerWidth: number;
    outerHeight: number;
    availLeft: number;
    availTop: number;
    availWidth: number;
    availHeight: number;
}

/** This window and its screen now (null outside a browser). */
export function currentGeometry(): ScreenGeometry | null {
    if (typeof window === 'undefined' || typeof screen === 'undefined') return null;
    const s = screen as Screen & { availLeft?: number; availTop?: number };
    return {
        screenX: window.screenX, screenY: window.screenY, outerWidth: window.outerWidth, outerHeight: window.outerHeight,
        availLeft: s.availLeft ?? 0, availTop: s.availTop ?? 0, availWidth: s.availWidth, availHeight: s.availHeight,
    };
}

/**
 * Where a new window goes without the Window Management API (§7): right of
 * the main window when it fits, else left of it, else over it shifted
 * +32/+32 per window already open; the size cut to the available area.
 */
export function placeNextTo(width: number, height: number, g: ScreenGeometry, openCount = 0): { left: number; top: number; width: number; height: number } {
    const w = Math.max(200, Math.min(width, g.availWidth));
    const h = Math.max(200, Math.min(height, g.availHeight));
    const right = g.availLeft + g.availWidth;
    const bottom = g.availTop + g.availHeight;
    const fitTop = (t: number) => Math.max(g.availTop, Math.min(t, bottom - h));
    if (g.screenX + g.outerWidth + w <= right) return { left: g.screenX + g.outerWidth, top: fitTop(g.screenY), width: w, height: h };
    if (g.screenX - w >= g.availLeft) return { left: g.screenX - w, top: fitTop(g.screenY), width: w, height: h };
    const step = 32 * (openCount + 1);
    const left = Math.max(g.availLeft, Math.min(g.screenX + step, right - w));
    return { left, top: fitTop(g.screenY + step), width: w, height: h };
}

export interface WindowRegistryOptions {
    bus: WindowBus;
    host?: MainWindowHost;
    /** window.open (a test passes its own). */
    openWindow?: (url: string, name: string, features: string) => Window | null;
    geometry?: () => ScreenGeometry | null;
    /** The screens and the Window Management permission as read (spec 162 §3; a test passes its own). */
    screens?: () => ScreensNow;
}

/** Patches go out at most this often (a burst of changes, e.g. Undo ×10, makes one). */
export const PATCH_INTERVAL_MS = 500;
/**
 * New images of the tree wait at most this long for the save that puts them
 * into the pool before the satellites get them whole (spec 135).
 */
export const IMAGES_SETTLE_MAX_MS = 10_000;
/** The most images one `images-req` gets (a satellite asks in batches of what it shows). */
export const IMAGES_PER_REQUEST = 256;
/** The status is sent at least this often (the satellites tell a closed main window by its silence). */
export const HEARTBEAT_MS = 1000;
/**
 * A remembered window closed is written "back in the main window" this long after (spec 162): a main window
 * going meanwhile (closed, reloaded, the browser quit) never writes it.
 */
export const IN_MAIN_DELAY_MS = 1500;

/** What a satellite's choice does here (spec 110): `focus` makes the person the centre; its number rises in that window. */
export interface SelectMeta {
    intent: 'mark' | 'focus';
    seq: number | null;
}
/** The tree as one message carries it (WindowRegistry.outgoing). */
type Outgoing = { data: unknown; imageMeta?: Record<string, unknown> } | { json: string };

/** The message of the tree once its form is had (at once, or after an older window's images are read). */
function withOutgoing(out: Outgoing | Promise<Outgoing>, make: (o: Outgoing) => WindowMessageBody): WindowMessageBody | Promise<WindowMessageBody> {
    return out instanceof Promise ? out.then(make) : make(out);
}

type SelectHandler = (personId: string | null, origin: string, meta: SelectMeta) => void;
type LinkHandler = (link: { search?: string; files?: unknown[] }, from: string) => void;
/** Runs a research action; what it returns (or its promise resolves to) goes back to an action sent with `reqId`. */
type ResearchActionHandler = (action: string, args: unknown, from: string) => unknown;
type HeldAction = { action: string; args: unknown; from: string; reqId?: string; treeId?: TreeId | null };

export class WindowRegistry {
    private readonly bus: WindowBus;
    private readonly host: MainWindowHost;
    private readonly openWindowFn: (url: string, name: string, features: string) => Window | null;
    private readonly geometry: () => ScreenGeometry | null;
    private readonly screens: () => ScreensNow;
    private readonly layoutListeners = new Set<() => void>();
    private readonly entries = new Map<string, Entry>();
    private readonly spawned = new Map<string, Spawned>();
    private readonly changeListeners = new Set<() => void>();
    private readonly selectHandlers = new Set<SelectHandler>();
    private readonly sendEndHandlers = new Set<(windowId: string) => void>();
    private linkHandler: LinkHandler | null = null;
    private researchHandler: ResearchActionHandler | null = null;
    /** "On the map" of a satellite's Table (spec 098 §6): the selection's encoded ref and its tree. */
    private showOnMapHandler: ((ref: string, treeId: TreeId | null) => void) | null = null;
    private researchMenuProvider: ((personId: string) => unknown[]) | null = null;
    private readonly heldLinks: { link: { search?: string; files?: unknown[] }; from: string }[] = [];
    private readonly heldActions: HeldAction[] = [];
    private readonly helloListeners = new Set<(id: string, kind: SatelliteKind) => void>();
    private readonly seenListeners = new Set<() => void>();
    /** The last moment a satellite that went away was seen (K063; null: none). */
    private goneSeenAt: number | null = null;
    /** The fan's family-line slots last told (spec 114 §3). */
    private fanRodColors: Array<[string, string]> | null = null;
    private readonly agentReqListeners = new Set<(id: string) => void>();
    /** The agent's state's revision sent last (spec 097 K1.3; null: none). */
    private agentRev: number | null = null;
    private readonly focusWaiters = new Map<string, () => void>();
    private readonly unsubscribe: (() => void)[] = [];

    /** Starts at the clock: a later main window (after a reload) never repeats an earlier one's revisions. */
    private rev = Date.now();
    private lastStamp: readonly unknown[] | null = null;
    private lastSent: { treeId: TreeId | null; withData: boolean } | null = null;
    private lastBroadcastAt = 0;
    private broadcastTimer: ReturnType<typeof setTimeout> | null = null;
    private heartbeat: ReturnType<typeof setInterval> | null = null;
    private ticks = 0;
    private lastStatusJson = '';
    private lastSelection: string | null = null;
    private applyingRemoteSelection = false;
    private started = false;
    /** Since when new images held the broadcast back (imagesSettling); null: not now. */
    private settlingSince: number | null = null;
    /**
     * The revision whose new images (data URLs) became pool references after
     * its save (null: none since the last broadcast): a satellite that holds
     * that revision (it sent the edit, or got the images whole) takes it once
     * more, as a patch with `images`.
     */
    private imagesInternedAt: number | null = null;
    /** Messages behind a tree still being made whole for an older window (outgoing): sent in their order. */
    private sendQueue: Promise<void> | null = null;

    /** Remembered windows closed meanwhile, to be written back in the main window (key: tree and layoutKey). */
    private readonly inMainTimers = new Map<string, ReturnType<typeof setTimeout>>();
    /** This main window is going (its pagehide): windows closing now go with it. */
    private leaving = false;

    constructor(opts: WindowRegistryOptions) {
        this.bus = opts.bus;
        this.host = opts.host ?? dataManagerHost();
        this.openWindowFn = opts.openWindow ?? ((url, name, features) => (typeof window !== 'undefined' ? window.open(url, name, features) : null));
        this.geometry = opts.geometry ?? currentGeometry;
        this.screens = opts.screens ?? screensNow;
        // Pooled images' bytes for the satellites (they keep no storage, no key); what they hold of the pool, for its cleanup.
        publishPoolSource({ blobs: ids => blobsForWindow(ids), hold: holdSatelliteImages });
    }

    /** This main window's id (the `from` of its messages). */
    get id(): string {
        return this.bus.id;
    }

    /** Start listening, send the first status (satellites of an earlier main window say hello again) and the heartbeat. */
    start(): void {
        if (this.started) return;
        this.started = true;
        this.lastStamp = this.host.stateStamp();
        const b = this.bus;
        this.unsubscribe.push(
            b.on('hello', m => this.onHello(m)),
            b.on('images-req', m => this.onImagesRequest(m)),
            b.on('photos-want', m => {
                if (m.treeId === this.host.treeId() && Array.isArray(m.keys)) imageLoads.want(m.keys.filter((k): k is FieldKey => typeof k === 'string'));
            }),
            b.on('edit', m => this.onEdit(m)),
            b.on('undo', () => { this.host.undo(); this.sync(); }),
            b.on('redo', () => { this.host.redo(); this.sync(); }),
            b.on('bye', m => this.onBye(m)),
            b.on('remember', m => this.onRemember(m)),
            b.on('seen', m => this.onSeen(m.windowId || m.from, m.visible)),
            b.on('view', m => this.onView(m)),
            b.on('spawn', m => this.onSpawn(m)),
            b.on('select', m => this.handleSelect(m)),
            b.on('send-mode', m => { if (m.mode !== 'focus') this.sendEnded(m.windowId || m.from); }),
            b.on('focus-req', m => this.onFocusRequest(m.from)),
            b.on('focused', m => this.focusWaiters.get(m.from)?.()),
            b.on('link', m => this.onLink({ search: m.search, files: m.files }, m.from)),
            b.on('research-action', m => this.onResearchAction({ action: m.action, args: m.args, from: m.from, reqId: m.reqId, treeId: m.treeId })),
            b.on('research-menu-req', m => this.onResearchMenuRequest(m)),
            b.on('show-on-map', m => this.showOnMapHandler?.(m.ref, m.treeId)),
            b.on('agent-state-req', m => this.agentStateAsked(m.windowId || m.from)),
            this.host.onSaved(() => this.sync()),
            this.host.onImagesInterned?.(() => {
                this.checkRevision();
                this.imagesInternedAt = this.rev;
                if (this.anyConnected()) this.scheduleBroadcast();
            }) ?? (() => {}),
        );
        if (typeof window !== 'undefined') {
            const sync = () => this.sync();
            const bye = () => this.leave();
            const back = () => { this.leaving = false; };
            const rodColors = (e: Event) => this.postFanRodColors((e as CustomEvent<Array<[string, string]>>).detail);
            window.addEventListener('strom:fan-rod-colors', rodColors);
            window.addEventListener('strom:data-changed', sync);
            window.addEventListener('strom:tree-switched', sync);
            window.addEventListener('strom:tree-renamed', sync);
            // Images that came after the tree (spec 116, I6): to the satellites as any change of the data, no edit.
            window.addEventListener(IMAGES_ARRIVED_EVENT, sync);
            window.addEventListener('pagehide', bye);
            window.addEventListener('pageshow', back);
            this.unsubscribe.push(watchRemotePhotos(() => { if (this.anyConnected()) this.sendRemotePhotos(); }));
            this.unsubscribe.push(() => {
                window.removeEventListener('pageshow', back);
                window.removeEventListener('strom:data-changed', sync);
                window.removeEventListener('strom:tree-switched', sync);
                window.removeEventListener('strom:tree-renamed', sync);
                window.removeEventListener(IMAGES_ARRIVED_EVENT, sync);
                window.removeEventListener('strom:fan-rod-colors', rodColors);
                window.removeEventListener('pagehide', bye);
            });
        }
        this.heartbeat = setInterval(() => this.tick(), HEARTBEAT_MS);
        this.postStatus(true);
    }

    stop(): void {
        if (!this.started) return;
        this.started = false;
        for (const u of this.unsubscribe.splice(0)) u();
        this.cancelInMain();
        if (this.heartbeat) clearInterval(this.heartbeat);
        if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
        this.heartbeat = null;
        this.broadcastTimer = null;
    }

    /** This main window goes (its pagehide): the satellites hear it; windows closing now are not "back in the main window" (spec 162). */
    leave(): void {
        this.leaving = true;
        this.cancelInMain();
        this.send({ type: 'main-bye' });
    }

    /** The open tree's window revision (read from its state now). */
    get revision(): number {
        this.checkRevision();
        return this.rev;
    }

    /** The satellite windows, in the order they appeared. */
    list(): WindowEntry[] {
        return [...this.entries.values()].map(({ id, kind, treeId, opened, connected, state, bounds, agent, section }) => ({
            id, kind, treeId, opened, connected, state, bounds, ...(agent ? { agent } : {}), ...(section ? { section } : {}),
        }));
    }

    get size(): number {
        return this.entries.size;
    }

    /** Listen to changes of the list. Returns the unsubscribe. */
    onChange(cb: () => void): () => void {
        this.changeListeners.add(cb);
        return () => { this.changeListeners.delete(cb); };
    }

    /**
     * Open a satellite window of `kind`; `initial` = its view's starting state
     * (sent as `init` after its hello). Call only from a click's handler (a
     * browser blocks a window opened later). Returns the window's id, or null
     * when the browser blocked it (§4d: the caller says so and offers a retry).
     * `section`: the overview's window of that one section (spec 161), 480 × 800 or where it last stood.
     * A remembered window of the kind (spec 162) opens where it was remembered; `place` puts it elsewhere.
     */
    openSatellite(kind: SatelliteKind, initial?: unknown, section?: OverviewSectionKey | null, place?: WindowPlace): string | null {
        const id = newWindowId();
        const sec = kind === 'overview' && section ? section : null;
        const at = place ?? this.placeOf(kind, sec);
        const features = `popup,width=${at.width},height=${at.height},left=${at.left},top=${at.top}`;
        let win: Window | null = null;
        try {
            win = this.openWindowFn(satelliteUrl(kind, this.host.treeId(), id, sec), satelliteWindowName(id), features);
        } catch {
            win = null;
        }
        if (!win) return null;
        this.entries.set(id, {
            id, kind, treeId: this.host.treeId(), opened: true, connected: false, win, initial, initSent: false, ...(sec ? { section: sec } : {}),
        });
        // A remembered window back in the main window is out again: offered after the start again.
        this.clearInMain(this.host.treeId(), kind, sec);
        this.emitChange();
        return id;
    }

    /**
     * Where a new window of `kind` opens: where it was remembered (spec 162:
     * whole on its screen, else on this one), else a section's window where it
     * last stood or beside this window, any other beside this window.
     */
    placeOf(kind: SatelliteKind, section: OverviewSectionKey | null): WindowPlace {
        const size = DEFAULT_WINDOW_SIZE[kind];
        const g = this.geometry();
        const kept = g ? rememberedWindow(this.host.treeId(), kind, section) : null;
        if (g && kept) {
            const at = placeRemembered(kept, g, this.screens()).place;
            // One of the same kind open already (there): the next a step down and right of it.
            const same = [...this.entries.values()].filter(e => e.kind === kind && (e.section ?? null) === section).length;
            return same ? { ...at, left: at.left + 30 * same, top: at.top + 30 * same } : at;
        }
        return section ? placeSectionWindow(section, g, this.entries.size)
            : g ? placeNextTo(size.width, size.height, g, this.entries.size) : { left: 0, top: 0, ...size };
    }

    /**
     * Where a remembered window of `kind` would open now (spec 162 §3): `ask` its screen there but the
     * permission not asked yet, `denied` refused (both: this screen); null: none remembered (or no screen known).
     */
    rememberedWhere(kind: SatelliteKind, section: OverviewSectionKey | null): PlaceWhere | null {
        const g = this.geometry();
        const kept = g ? rememberedWindow(this.host.treeId(), kind, kind === 'overview' ? section : null) : null;
        return g && kept ? placeRemembered(kept, g, this.screens()).where : null;
    }

    /** The main window's screen now (null: none, a test). */
    geometryNow(): ScreenGeometry | null {
        return this.geometry();
    }

    /** The screens and the permission as read (spec 162 §3). */
    screensNow(): ScreensNow {
        return this.screens();
    }

        /** Listen to changes of the remembered windows (spec 162). Returns the unsubscribe. */
    onLayoutChange(cb: () => void): () => void {
        this.layoutListeners.add(cb);
        return () => { this.layoutListeners.delete(cb); };
    }

    /** The remembered windows changed (here, or from a satellite): the satellites hear it in the status. */
    layoutChanged(): void {
        this.postStatus(false);
        for (const cb of [...this.layoutListeners]) {
            try { cb(); } catch (err) { console.error('layout listener failed', err); }
        }
    }

    /**
     * Bring a satellite to the front: focus() on its reference and a request
     * it answers once it has the focus. True when it confirmed within 400 ms
     * (§4: else the menu says the browser did not bring it forward).
     */
    focusWindow(id: string): Promise<boolean> {
        const entry = this.entries.get(id);
        if (!entry) return Promise.resolve(false);
        // A window another satellite opened: found by its name (only one known to live: else a blank one would open).
        if (!entry.win && entry.reachable && entry.connected) {
            try { entry.win = this.openWindowFn('', satelliteWindowName(id), ''); } catch { entry.win = null; }
        }
        try { entry.win?.focus(); } catch { /* a closed window */ }
        const answered = this.waitFocused(id);
        this.send({ type: 'focus-req', to: id });
        return answered;
    }

    /** Close a satellite (its reference, else it is asked to close itself). */
    closeWindow(id: string): void {
        const entry = this.entries.get(id);
        if (!entry) return;
        this.markInMain(entry.treeId, entry.kind, entry.section ?? null);
        if (entry.win && !entry.win.closed) {
            try { entry.win.close(); } catch { /* gone already */ }
        } else {
            this.send({ type: 'close', to: id });
        }
        this.dropEntry(id);
        this.emitChange();
    }

    closeAll(): void {
        for (const id of [...this.entries.keys()]) this.closeWindow(id);
    }

    /**
     * The person selected here (the main window always follows the
     * selection). Not sent again when it came from another window.
     */
    announceSelection(personId: string | null): void {
        if (this.applyingRemoteSelection || personId === this.lastSelection) return;
        this.lastSelection = personId;
        this.send({ type: 'select', personId, treeId: this.host.treeId(), origin: this.bus.id });
    }

    /** A person selected in another window (the main view highlights it). Returns the unsubscribe. */
    onSelect(cb: SelectHandler): () => void {
        this.selectHandlers.add(cb);
        return () => { this.selectHandlers.delete(cb); };
    }

    /**
     * A window's choices no longer make this window's centre (spec 110 §2,
     * §7): it chose another send mode, switched to a view without one,
     * stopped sending, or went away. Returns the unsubscribe.
     */
    onSendEnded(cb: (windowId: string) => void): () => void {
        this.sendEndHandlers.add(cb);
        return () => { this.sendEndHandlers.delete(cb); };
    }

    private sendEnded(id: string): void {
        for (const cb of [...this.sendEndHandlers]) {
            try { cb(id); } catch (err) { console.error('send end handler failed', err); }
        }
    }

    /** Who opens an address or a launch another window passed on (§5); links that came before are handed over now. */
    setLinkHandler(cb: LinkHandler | null): void {
        this.linkHandler = cb;
        if (cb) for (const l of this.heldLinks.splice(0)) cb(l.link, l.from);
    }

    /** Who lists the research's rows of a person's menu for a satellite (§2, 2g); none: no rows. */
    setResearchMenuProvider(cb: ((personId: string) => unknown[]) | null): void {
        this.researchMenuProvider = cb;
    }

    /** Who runs a research action asked for by a satellite (§2, §6). */
    /** Who shows a satellite's selection on the map here (spec 098 §6). */
    setShowOnMapHandler(cb: ((ref: string, treeId: TreeId | null) => void) | null): void {
        this.showOnMapHandler = cb;
    }

    setResearchActionHandler(cb: ResearchActionHandler | null): void {
        this.researchHandler = cb;
        if (cb) for (const a of this.heldActions.splice(0)) this.runResearchAction(a);
    }

    /**
     * The last moment a satellite was known to be seen (K063): now-ish while
     * one is seen (each says so every SEEN_SAY_MS), when the last one hid, or
     * the last word of one gone without a word, the moment one seen went
     * away. Null: none ever said.
     */
    lastSeenAt(): number | null {
        let at: number | null = this.goneSeenAt;
        for (const e of this.entries.values()) if (e.seenAt !== undefined && (at === null || e.seenAt > at)) at = e.seenAt;
        return at;
    }

    /** A satellite said it is seen or hidden (K063). Returns the unsubscribe. */
    onSeenChange(cb: () => void): () => void {
        this.seenListeners.add(cb);
        return () => { this.seenListeners.delete(cb); };
    }

    /** A satellite leaves the list; one seen until now was seen until now (the stream rests HIDDEN_PARK_MS after it). */
    /**
     * A remembered window closed while this main window runs on: back in the main window (spec 162, Milan's
     * word of 2 Dec 2026), written a moment later, so that windows closing with this one (its close, a reload,
     * the browser quit) are not counted, nor one of them reloading.
     */
    private markInMain(treeId: string | null | undefined, kind: SatelliteKind, section: OverviewSectionKey | null): void {
        const sec = kind === 'overview' ? section : null;
        if (this.leaving || !treeId || !rememberedWindow(treeId, kind, sec)) return;
        const key = `${treeId}\n${layoutKey(kind, sec)}`;
        const old = this.inMainTimers.get(key);
        if (old) clearTimeout(old);
        this.inMainTimers.set(key, setTimeout(() => {
            this.inMainTimers.delete(key);
            if (this.leaving) return;
            const runs = [...this.entries.values()].some(e => e.treeId === treeId && e.kind === kind && (e.section ?? null) === sec);
            if (!runs && setWindowInMain(treeId, kind, sec, true)) this.layoutChanged();
        }, IN_MAIN_DELAY_MS));
    }

    /** A window of the kind runs again: no longer back in the main window. */
    private clearInMain(treeId: string | null | undefined, kind: SatelliteKind, section: OverviewSectionKey | null): void {
        if (!treeId) return;
        const sec = kind === 'overview' ? section : null;
        const key = `${treeId}\n${layoutKey(kind, sec)}`;
        const old = this.inMainTimers.get(key);
        if (old) { clearTimeout(old); this.inMainTimers.delete(key); }
        if (setWindowInMain(treeId, kind, sec, false)) this.layoutChanged();
    }

    private cancelInMain(): void {
        for (const t of this.inMainTimers.values()) clearTimeout(t);
        this.inMainTimers.clear();
    }

    private dropEntry(id: string): boolean {
        const e = this.entries.get(id);
        if (!e) return false;
        this.entries.delete(id);
        const at = e.visible ? Date.now() : e.seenAt;
        if (at !== undefined && (this.goneSeenAt === null || at > this.goneSeenAt)) this.goneSeenAt = at;
        return true;
    }

    private onSeen(id: string, visible: unknown): void {
        const entry = this.entries.get(id);
        if (!entry || typeof visible !== 'boolean') return;
        this.noteSeen(entry, visible);
        for (const cb of [...this.seenListeners]) {
            try { cb(); } catch (err) { console.error('seen listener failed', err); }
        }
    }

    /** Seen now, or hidden now after being seen (it was seen until now); hidden again changes nothing. */
    private noteSeen(entry: Entry, visible: boolean): void {
        if (visible || entry.visible !== false) entry.seenAt = Date.now();
        entry.visible = visible;
    }

    /** A window said hello (a new one, or one reloaded): what only it needs now goes to it (K3: the research's state). */
    onWindowHello(cb: (id: string, kind: SatelliteKind) => void): () => void {
        this.helloListeners.add(cb);
        return () => this.helloListeners.delete(cb);
    }

    /**
     * The fan's family-line slots this window remembers (spec 114 §3), to every
     * satellite; kept for a window that says hello later. Empty: forgotten.
     */
    postFanRodColors(memory: Array<[string, string]> | null | undefined, to?: string): void {
        if (!to) this.fanRodColors = Array.isArray(memory) && memory.length ? memory : null;
        const mem = to ? memory : this.fanRodColors;
        const treeId = this.host.treeId();
        this.send(to ? { type: 'fan-rod-colors', to, treeId, memory: mem ?? [] } : { type: 'fan-rod-colors', treeId, memory: mem ?? [] });
    }

    /** The research's state for an overview window (K3). */
    postResearchState(state: unknown): void {
        this.send({ type: 'research-state', state });
    }

    /**
     * The agent's state for the other windows (spec 097 K1.3): to every one,
     * or to one (`to`: after its hello or its ask).
     */
    postAgentState(state: unknown, to?: string): void {
        this.send(to ? { type: 'agent-state', to, state } : { type: 'agent-state', state });
    }

    /** The revision of the agent's state sent last: the status carries it (a window that missed one asks). */
    setAgentRev(rev: number | null): void {
        if (rev === this.agentRev) return;
        this.agentRev = rev;
        this.postStatus(false);
    }

    /** A window asked for the whole agent's state (its mirror missed a revision). */
    onAgentStateRequest(cb: (id: string) => void): () => void {
        this.agentReqListeners.add(cb);
        return () => this.agentReqListeners.delete(cb);
    }

    /** Something may have changed (a hint from the app): read the revision and the status now. */
    notifyChanged(): void {
        this.sync();
    }

    // ---- inside ----

    private emitChange(): void {
        for (const cb of [...this.changeListeners]) {
            try { cb(); } catch (err) { console.error('window list listener failed', err); }
        }
    }

    private sync(): void {
        this.checkRevision();
        this.postStatus(false);
    }

    /** Raise the revision when the open tree's state differs from the last one seen; the satellites then get it. */
    private checkRevision(): void {
        const stamp = this.host.stateStamp();
        const last = this.lastStamp;
        if (last && last.length === stamp.length && last.every((v, i) => v === stamp[i])) return;
        this.lastStamp = stamp;
        this.rev++;
        this.scheduleBroadcast();
    }

    private scheduleBroadcast(): void {
        if (this.broadcastTimer) return;
        const wait = Math.max(0, this.lastBroadcastAt + PATCH_INTERVAL_MS - Date.now());
        this.broadcastTimer = setTimeout(() => {
            this.broadcastTimer = null;
            this.broadcast();
        }, wait);
    }

    /** The tree's present state to every satellite: a patch, or the whole tree after a switch or an unlock. */
    private broadcast(): void {
        this.checkRevision();
        if (this.broadcastTimer) { clearTimeout(this.broadcastTimer); this.broadcastTimer = null; }
        this.lastBroadcastAt = Date.now();
        const treeId = this.host.treeId();
        const withData = !!treeId && !this.host.locked();
        const prev = this.lastSent;
        this.lastSent = { treeId, withData };
        if (!treeId || !withData) {
            this.postStatus(true);
            return;
        }
        // No window holds a copy of the tree: nothing is copied or sent. A
        // window that says hello later gets the whole tree then (onHello),
        // and the first broadcast after it a patch.
        if (!this.anyConnected()) {
            this.lastSent = null;
            this.postStatus(false);
            return;
        }
        // New images a save under way puts into the pool: the satellites get the tree once it holds their
        // references (the save makes it change again), not every image whole meanwhile — at most a while.
        if (this.host.imagesSettling?.()) {
            const now = Date.now();
            this.settlingSince ??= now;
            if (now - this.settlingSince < IMAGES_SETTLE_MAX_MS) {
                this.lastSent = prev;
                this.broadcastTimer = setTimeout(() => { this.broadcastTimer = null; this.broadcast(); }, PATCH_INTERVAL_MS);
                this.postStatus(false);
                return;
            }
        }
        this.settlingSince = null;
        // One message for all: the pooled images' references as they are when every window reads them.
        const out = this.outgoing([...this.entries.values()].filter(e => e.connected));
        const revision = this.rev;
        // Its new images are references now: a satellite that holds this revision takes it once more.
        const images = this.imagesInternedAt === revision;
        this.imagesInternedAt = null;
        if (prev && prev.treeId === treeId && prev.withData) {
            this.send(withOutgoing(out, o => ({ type: 'patch', treeId, revision, ...o, ...(images ? { images: true as const } : {}) })));
        } else {
            const replaces = prev?.treeId && prev.treeId !== treeId ? { treeId: prev.treeId, exists: this.host.treeExists(prev.treeId) } : undefined;
            const name = this.host.treeName(treeId);
            const focus = this.focusField();
            this.send(withOutgoing(out, o => ({ type: 'tree', treeId, name, revision, ...o, ...(replaces ? { replaces } : {}), ...focus })));
        }
        this.postStatus(false);
    }

    /** A satellite said hello and is still listed (it holds the tree, or gets it). */
    private anyConnected(): boolean {
        for (const e of this.entries.values()) if (e.connected) return true;
        return false;
    }

    /** The whole open tree to one window (after its hello, after a refused edit). */
    private sendTreeTo(to: string): void {
        const treeId = this.host.treeId();
        if (!treeId || this.host.locked()) return;   // the status says why
        const name = this.host.treeName(treeId);
        const revision = this.rev;
        const focus = this.focusField();
        this.send(withOutgoing(this.outgoing([this.entries.get(to)]), o => ({ type: 'tree', to, treeId, name, revision, ...o, ...focus })));
        if (remotePhotosOf(treeId)) this.sendRemotePhotos(to);
        if (!this.lastSent) this.lastSent = { treeId, withData: true };
    }

    /** The photos that stay in the research, after the tree they are of. */
    private sendRemotePhotos(to?: string): void {
        const treeId = this.host.treeId();
        if (!treeId || this.host.locked()) return;
        this.send({ type: 'photos-remote', ...(to ? { to } : {}), treeId, remote: remotePhotosOf(treeId) });
    }

    /** A message to the other windows, after the ones still waiting (send): at once when none waits. */
    private send(message: WindowMessageBody | Promise<WindowMessageBody>): void {
        if (!this.sendQueue && !(message instanceof Promise)) {
            this.bus.post(message);
            return;
        }
        const queue: Promise<void> = (this.sendQueue ?? Promise.resolve())
            .then(() => message)
            .then(m => { this.bus.post(m); }, err => { console.error('window message not sent', err); })
            .finally(() => { if (this.sendQueue === queue) this.sendQueue = null; });
        this.sendQueue = queue;
    }

    /**
     * The open tree to send. Its pooled images go as the references it holds,
     * with their catalog entries, when every receiver reads them from here
     * (spec 135); new images not in the pool yet go as they are (data URLs).
     * Otherwise every image whole (image-expand.ts; the data taken now, the
     * images read after): as data, or as one JSON string while a window of
     * 3.31 or before is open (it takes only that).
     */
    private outgoing(to: (WindowEntry | undefined)[]): Outgoing | Promise<Outgoing> {
        const data = this.host.storedData();
        const images = data && typeof data === 'object' ? treeImages(data as Parameters<typeof treeImages>[0]) : { urls: new Set<string>(), refIds: new Set<string>() };
        const ids = images.refIds;
        if (to.some(e => e?.takesData !== true)) {
            return ids.size > 0 ? expandedData(data).then(full => ({ json: JSON.stringify(full) })) : { json: JSON.stringify(data) };
        }
        if (ids.size === 0) return { data };
        if (to.every(e => e?.poolRefs === true)) return { data, imageMeta: imageMetaFor(ids) };
        return expandedData(data).then(full => ({ data: full }));
    }

    /**
     * A satellite that does not reach this window's pool through `opener`
     * asks for images by their content ids (spec 135): their Blobs (this
     * window reads and decrypts them), at most IMAGES_PER_REQUEST.
     */
    private onImagesRequest(m: MessageOf<'images-req'>): void {
        const to = m.windowId || m.from;
        if (typeof m.reqId !== 'string' || !Array.isArray(m.ids)) return;
        const ids = m.ids.filter((id): id is string => typeof id === 'string' && /^(?:[pe]:[0-9a-f]{40}|s:[0-9a-f]{64})$/.test(id)).slice(0, IMAGES_PER_REQUEST);
        void blobsForWindow(ids).catch(() => new Map<string, Blob | null>()).then((blobs) => {
            this.send({ type: 'images', to, reqId: m.reqId, blobs: Object.fromEntries(ids.map(id => [id, blobs.get(id) ?? null])) });
        });
    }

    /** The person in the centre here, with the tree (a satellite without a state of its own starts there). */
    private focusField(): { focus?: { personId: string; depthUp: number; depthDown: number } } {
        let focus: { personId: string; depthUp: number; depthDown: number } | null = null;
        try { focus = this.host.focus?.() ?? null; } catch { /* none */ }
        return focus ? { focus } : {};
    }

    private status(): WindowStatus {
        const treeId = this.host.treeId();
        return {
            live: this.host.live(),
            locked: this.host.locked(),
            readOnly: this.host.readOnly(),
            ...(this.host.browse?.() ? { browse: true } : {}),
            listsOpen: this.host.listsOpen?.() ?? !this.host.readOnly(),
            researchState: this.host.researchState(),
            treeExists: !!treeId && this.host.treeExists(treeId),
            treeId,
            treeName: treeId ? this.host.treeName(treeId) : '',
            revision: this.rev,
            canUndo: this.host.canUndo(),
            canRedo: this.host.canRedo(),
            undoOpen: this.host.canUndo() && !(this.host.undoLocked?.('undo') ?? this.host.readOnly()),
            redoOpen: this.host.canRedo() && !(this.host.undoLocked?.('redo') ?? this.host.readOnly()),
            windows: [...this.entries.keys()],
            remembered: rememberedKeys(treeId),
            agentRev: this.agentRev,
            ...this.agentsField(),
            ...(this.host.followingAgent?.() ? { followingAgent: true } : {}),
        };
    }

    /** The windows' own following of the agent (spec 097 §7: the order of taking over); none without any. */
    private agentsField(): { agents?: Record<string, AgentFollow> } {
        const agents: Record<string, AgentFollow> = {};
        for (const [id, e] of this.entries) if (e.agent) agents[id] = e.agent;
        return Object.keys(agents).length > 0 ? { agents } : {};
    }

    private agentStateAsked(id: string): void {
        for (const cb of [...this.agentReqListeners]) {
            try { cb(id); } catch (err) { console.error('agent state request failed', err); }
        }
    }

    private postStatus(force: boolean): void {
        const s = this.status();
        const json = JSON.stringify(s);
        if (!force && json === this.lastStatusJson) return;
        this.lastStatusJson = json;
        this.send({ type: 'status', ...s });
    }

    private tick(): void {
        this.checkRevision();
        this.postStatus(true);
        // Windows this one opened: one closed without a word (a crash) leaves the list (every 2 s).
        if (++this.ticks % 2 === 0) {
            let changed = false;
            for (const [id, e] of this.entries) {
                if (e.win && e.win.closed) { this.dropEntry(id); changed = true; this.sendEnded(id); }
            }
            if (changed) this.emitChange();
        }
    }

    private onHello(m: MessageOf<'hello'>): void {
        const id = m.windowId || m.from;
        let entry = this.entries.get(id);
        if (!entry) {
            entry = { id, kind: m.kind, treeId: m.treeId, opened: false, connected: false, win: null, initSent: false };
            // Opened by another satellite: its starting state, as for a window opened here.
            const spawn = this.spawned.get(id);
            if (spawn) {
                this.spawned.delete(id);
                if (spawn.state !== undefined) entry.initial = spawn.state;
                entry.reachable = spawn.reachable;
            }
        }
        entry.kind = m.kind;
        // The overview's window of one section (spec 161) says which (a reload of this window learns it so).
        const section = m.kind === 'overview' ? overviewSectionKey(m.section) : null;
        if (section) entry.section = section;
        else delete entry.section;
        entry.treeId = m.treeId;
        // Out of the main window again (a reload of it, or opened another way).
        this.clearInMain(m.treeId, m.kind, section);
        entry.connected = true;
        entry.agent = parseAgentFollow(m.agent);
        entry.poolRefs = m.poolRefs === true;
        entry.takesData = m.takesData === true;
        if (m.state !== undefined) entry.state = m.state;
        // Seen at its hello (K063); one that starts hidden was not seen meanwhile.
        if (typeof m.visible === 'boolean') {
            if (m.visible) entry.seenAt = Date.now();
            entry.visible = m.visible;
        }
        this.entries.set(id, entry);
        if (!entry.initSent) {
            entry.initSent = true;
            if (entry.initial !== undefined) this.send({ type: 'init', to: id, kind: entry.kind, state: entry.initial });
        }
        this.checkRevision();
        this.sendTreeTo(id);
        this.postStatus(true);
        if (this.fanRodColors && m.kind === 'fan') this.postFanRodColors(this.fanRodColors, id);
        this.emitChange();
        for (const cb of [...this.helloListeners]) {
            try { cb(id, entry.kind); } catch (err) { console.error('hello listener failed', err); }
        }
    }

    private onEdit(m: MessageOf<'edit'>): void {
        this.checkRevision();
        const refuse = (reason: EditRefusal) => {
            this.send({ type: 'edit-result', to: m.from, editId: m.editId, ok: false, revision: this.rev, reason });
            this.sendTreeTo(m.from);
            this.postStatus(true);
        };
        if (m.treeId !== this.host.treeId()) return refuse('tree');
        // A change of the lists alone also while the tree follows a research (N2).
        const listsOnly = m.listsOnly === true;
        if (this.host.locked() || (this.host.readOnly() && !(listsOnly && this.host.listsOpen?.()))) return refuse('read-only');
        if (this.host.busy()) return refuse('busy');
        if (m.baseRevision !== this.rev) return refuse('revision');
        if (!this.host.applyEdit(m.json, m.label, listsOnly)) return refuse('invalid');
        this.checkRevision();
        this.send({ type: 'edit-result', to: m.from, editId: m.editId, ok: true, revision: this.rev });
        this.postStatus(false);
    }

    /** A satellite switched its view (§2 K2): the list names the new one. */
    private onView(m: MessageOf<'view'>): void {
        const entry = this.entries.get(m.windowId || m.from);
        if (!entry) return;
        // Its following of the agent (spec 097): kept for the order of taking over, not shown here (§8).
        if (m.agent !== undefined) {
            const agent = parseAgentFollow(m.agent);
            if (agent !== (entry.agent ?? null)) {
                entry.agent = agent;
                // The status says it at once: a main window closed before its next heartbeat leaves the right order.
                this.postStatus(false);
            }
        }
        if (entry.kind === m.kind) return;
        entry.kind = m.kind;
        if (m.kind === 'fan' && this.fanRodColors) this.postFanRodColors(this.fanRodColors, entry.id);
        this.emitChange();
    }

    /**
     * A satellite opened another window itself (§2 ⧉): noted until its hello,
     * which then gets `state` as `init`. Reachable by its name when the
     * opener is (a window opened here, or by such a window).
     */
    private onSpawn(m: MessageOf<'spawn'>): void {
        const now = Date.now();
        for (const [id, s] of this.spawned) if (now - s.at > SPAWN_FORGET_MS) this.spawned.delete(id);
        if (!m.windowId || this.entries.has(m.windowId)) return;
        const opener = this.entries.get(m.from);
        const reachable = !!opener && (opener.opened || !!opener.reachable);
        this.spawned.set(m.windowId, { kind: m.kind, ...(m.state !== undefined ? { state: m.state } : {}), reachable, at: now });
    }

    private onBye(m: MessageOf<'bye'>): void {
        const id = m.windowId || m.from;
        // A section's window keeps where it stood on this device (spec 161 P2): the next one of it opens there.
        const gone = this.entries.get(id);
        const section = gone?.section;
        if (section && m.bounds) rememberSectionBounds(section, m.bounds);
        if (gone) this.markInMain(gone.treeId, gone.kind, section ?? null);
        this.sendEnded(id);
        if (!this.dropEntry(id)) return;
        this.emitChange();
    }

    /** A satellite's "Remember this window" / "Forget this window" (spec 162): written to its tree's layout. */
    private onRemember(m: MessageOf<'remember'>): void {
        const id = m.windowId || m.from;
        const treeId = m.treeId ?? this.entries.get(id)?.treeId ?? this.host.treeId();
        const section = m.kind === 'overview' ? overviewSectionKey(m.section) : null;
        let ok = false;
        let remembered = false;
        if (treeId) {
            if (m.forget) {
                forgetWindow(treeId, m.kind, section);
                ok = true;
            } else {
                const win = readLayoutWindow({ kind: m.kind, section, bounds: m.bounds, inner: m.inner, screen: m.screen });
                if (win) {
                    rememberWindow(treeId, win);
                    ok = true;
                    remembered = true;
                }
            }
        }
        if (!ok) remembered = rememberedWindow(treeId, m.kind, section) !== null;
        // The status first: the window's menu says "again" by the time it hears the result.
        if (ok) this.layoutChanged();
        this.send({ type: 'remember-result', to: m.from, reqId: m.reqId, ok, remembered });
    }

    private handleSelect(m: MessageOf<'select'>): void {
        if (m.treeId && m.treeId !== this.host.treeId()) return;
        this.lastSelection = m.personId;
        this.applyingRemoteSelection = true;
        try {
            const meta: SelectMeta = { intent: m.intent === 'focus' ? 'focus' : 'mark', seq: typeof m.seq === 'number' ? m.seq : null };
            for (const cb of [...this.selectHandlers]) cb(m.personId, m.origin, meta);
        } catch (err) {
            console.error('select handler failed', err);
        } finally {
            this.applyingRemoteSelection = false;
        }
    }

    private onFocusRequest(from: string): void {
        this.host.focusSelf();
        void answerWhenFocused(this.bus, from, () => this.host.hasFocus());
    }

    private onLink(link: { search?: string; files?: unknown[] }, from: string): void {
        if (this.linkHandler) this.linkHandler(link, from);
        else this.heldLinks.push({ link, from });
    }

    private onResearchMenuRequest(m: MessageOf<'research-menu-req'>): void {
        let items: unknown[] = [];
        if (this.researchMenuProvider && (!m.treeId || m.treeId === this.host.treeId())) {
            try { items = this.researchMenuProvider(m.personId); } catch (err) { console.error('research menu failed', err); }
        }
        this.send({ type: 'research-menu', to: m.from, reqId: m.reqId, items });
    }

    private onResearchAction(a: HeldAction): void {
        if (this.researchHandler) this.runResearchAction(a);
        else this.heldActions.push(a);
    }

    private runResearchAction(a: HeldAction): void {
        let result: unknown = null;
        // An action for another tree (the main window switched meanwhile) does not run here: no outcome.
        const sameTree = !a.treeId || a.treeId === this.host.treeId();
        try {
            if (sameTree) result = this.researchHandler?.(a.action, a.args, a.from);
        } catch (err) {
            console.error('research action failed', err);
        }
        const reqId = a.reqId;
        if (!reqId) return;
        const answer = (value: unknown) => {
            try {
                this.send({ type: 'research-action-result', to: a.from, reqId, result: value ?? null });
            } catch (err) {
                // An outcome a structured clone does not take: the window hears "no outcome".
                console.error('research action result not sent', err);
                this.send({ type: 'research-action-result', to: a.from, reqId, result: null });
            }
        };
        Promise.resolve(result).then(answer, (err) => { console.error('research action failed', err); answer(null); });
    }

    private waitFocused(id: string): Promise<boolean> {
        return new Promise((resolve) => {
            const timer = setTimeout(() => { this.focusWaiters.delete(id); resolve(false); }, FOCUS_WAIT_MS);
            this.focusWaiters.set(id, () => { clearTimeout(timer); this.focusWaiters.delete(id); resolve(true); });
        });
    }
}
