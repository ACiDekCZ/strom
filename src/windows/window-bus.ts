/**
 * The app's windows talk over one BroadcastChannel, `strom-windows`
 * (spec 079 §0 "Zprávy"). Every message is `{ type, from, ... }`, `from`
 * being the sending window's id; a message with `to` is meant for that
 * window only. A window never handles its own messages.
 *
 * The tree goes to the satellites as the whole data object (`data`, a
 * JSON-shaped copy the channel clones): no window builds a string of the
 * whole tree. A big tree's images made that string hundreds of MB, twice
 * over with any non-Latin letter, once in the main window and once more in
 * every window it reached, at every change (out of memory with the Research
 * overview open). A satellite's edit still travels as JSON (`json`).
 * The tree's stored images go as the pool references the tree holds, with
 * their catalog entries (`imageMeta`), to every satellite that takes them
 * (`poolRefs` in its hello): it reads their bytes through the main window,
 * found through `opener`, or else asks for them here (`images-req`, answered
 * with the Blobs). Any other window gets them whole (window-images.ts,
 * spec 135).
 * A window that does not say `takesData` (3.31 and before) gets the tree as
 * one JSON string (`json`), and while one is open, so do all.
 */

import type { TreeId } from '../types.js';
import type { SatelliteKind } from './window-role.js';
import type { AgentFollow } from './agent-follow-state.js';

export const WINDOW_CHANNEL = 'strom-windows';

/** The main window's state every satellite follows (sent on change and as a heartbeat ≤ 1 s). */
export interface WindowStatus {
    /** The open tree follows a live research: satellites are read-only (§3.2). */
    live: boolean;
    /** The open tree is locked (encryption): satellites show "locked" (§3.6). */
    locked: boolean;
    /** Nothing may be edited now (live, locked, a newer app's tree, the tree locked against edits). */
    readOnly: boolean;
    /** The main window is in View mode (spec 153 §11): satellites draw the tree without its edits too. */
    browse?: boolean;
    /** The lists of people may be changed, also while `readOnly` because the tree follows a research (N2). */
    listsOpen?: boolean;
    /** The research's state for the overview window (K3); null = no research. */
    researchState: unknown;
    /** The main window has a tree open that exists. */
    treeExists: boolean;
    /** The tree open in the main window and its window revision. */
    treeId: TreeId | null;
    /** The open tree's name, as renamed meanwhile (the satellites' titles follow it). */
    treeName: string;
    revision: number;
    canUndo: boolean;
    canRedo: boolean;
    /** The step to undo / redo goes also while `readOnly` (a list's step while following a research, N2). */
    undoOpen?: boolean;
    redoOpen?: boolean;
    /** The satellites the main window knows (one missing from it says hello again: a main window after its reload). */
    windows: string[];
    /** The open tree's remembered windows (spec 162; layoutKey: a view's kind, `overview`, `overview:{section}`). */
    remembered?: string[];
    /**
     * The revision of the agent's state (`agent-state`, spec 097 K1.3) the
     * main window sent last (null: none yet): a window whose mirror stands
     * elsewhere missed one and asks for the whole state.
     */
    agentRev?: number | null;
    /**
     * Each window's own following of the agent as it last said (spec 097 §7:
     * the order of taking over); only the windows that have one.
     */
    agents?: Record<string, AgentFollow>;
    /**
     * The main window follows the research agent now (spec 097 §4, attached:
     * not paused): a choice sent to it with `focus` is only marked there
     * (spec 110 §4). Missing: no.
     */
    followingAgent?: boolean;
}

/** Where a satellite stands on screen (K4 layout). */
export interface WindowBounds {
    left: number;
    top: number;
    width: number;
    height: number;
}

export type WindowMessageBody =
    /**
     * sat → main: after start and after its reload. `state`: the view's own
     * state (K4). `agent`: the window's own following of the agent (spec 097
     * §1–§3; none without a live session), for the order of taking over (§7).
     */
    | { type: 'hello'; windowId: string; kind: SatelliteKind; treeId: TreeId | null; state?: unknown; agent?: AgentFollow | null; takesData?: true; poolRefs?: true; section?: string; visible?: boolean }
    /** main → sat: the view's starting state from openSatellite (once, before `tree`). */
    | { type: 'init'; to: string; kind: SatelliteKind; state: unknown }
    /**
     * main → sat: the whole open tree (unlocked). To one window (`to`) after
     * its hello or a refused edit; to all after a tree switch. `replaces`: the
     * tree sent before it, and whether that one still exists (deleted: §3.5b).
     * `focus`: the main window's person in the centre and its generations
     * (`{ personId, depthUp, depthDown }`), where a window without a state of
     * its own starts.
     */
    | { type: 'tree'; to?: string; treeId: TreeId; name: string; revision: number; data?: unknown; json?: string; imageMeta?: Record<string, unknown>; replaces?: { treeId: TreeId; exists: boolean }; focus?: unknown }
    /**
     * main → all: the tree after a save (any: own edit, a satellite's, undo, the research); `data` (an older main
     * window's: `json`). `images`: the same revision, its new images now as their pool references (spec 135).
     */
    | { type: 'patch'; treeId: TreeId; revision: number; data?: unknown; json?: string; imageMeta?: Record<string, unknown>; images?: true }
    /** sat → main: the pooled images `ids` as Blobs, for a window that does not reach the main window's pool (spec 135). */
    | { type: 'images-req'; windowId: string; reqId: string; ids: string[] }
    /** main → all: the photos of the tree that stay in its research (remote-photos.ts RemotePhotosState; null: none does). */
    | { type: 'photos-remote'; to?: string; treeId: TreeId; remote: unknown }
    /** sat → main: photos in the research opened here (their places in the tree). */
    | { type: 'photos-want'; windowId: string; treeId: TreeId; keys: string[] }
    /** main → sat: the answer to `images-req` (null: not in the pool, or not readable now). */
    | { type: 'images'; to: string; reqId: string; blobs: Record<string, Blob | null> }
    /** sat → main: an edit made on the copy of revision `baseRevision`; `json` = the whole data after it. */
    | { type: 'edit'; windowId: string; editId: string; treeId: TreeId; baseRevision: number; json: string; label: string; listsOnly?: true }
    /** main → sat: the edit's result; `ok: false` = not applied (a fresh `tree` follows to that window). */
    | { type: 'edit-result'; to: string; editId: string; ok: boolean; revision: number; reason?: EditRefusal }
    /**
     * all → all: the selected person (only windows following the selection
     * send and take it). A satellite's says what the choice does in the main
     * window (`intent`, spec 110: `focus` makes the person its centre, `mark`
     * or none only marks) and numbers its choices (`seq`, rising in the
     * window: the main window takes only the newest).
     */
    | { type: 'select'; personId: string | null; treeId: TreeId | null; origin: string; intent?: 'mark' | 'focus'; seq?: number }
    /**
     * sat → main: what a choice in the window does in the main window now
     * (spec 110 §1: its send mode, `mark` while it sends nothing or its view
     * offers no choice); another than `focus` ends a run of its choices there.
     */
    | { type: 'send-mode'; windowId: string; mode: 'mark' | 'focus' }
    /** sat → main: undo / redo from the main window's history (the result comes as `patch`). */
    | { type: 'undo' }
    | { type: 'redo' }
    /** main → all */
    | ({ type: 'status' } & WindowStatus)
    /** a request to come to the front, and its confirmation (the window got the focus). */
    | { type: 'focus-req'; to: string }
    | { type: 'focused'; to: string }
    /**
     * sat / overview → main: a research action to run in the main window (§2,
     * §6); with `reqId` its outcome comes back to that window only.
     */
    | { type: 'research-action'; action: string; args?: unknown; reqId?: string; treeId?: TreeId | null }
    | { type: 'research-action-result'; to: string; reqId: string; result: unknown }
    /**
     * sat → main: the research's rows of the person menu (§2, 2g), as the
     * main window offers them now; the answer goes to that window only.
     */
    | { type: 'research-menu-req'; reqId: string; personId: string; treeId: TreeId | null }
    | { type: 'research-menu'; to: string; reqId: string; items: unknown[] }
    /** main → overview window: the research's state (§6, K3). */
    | { type: 'research-state'; state: unknown }
    /**
     * main → sat: the agent's state as the main window has it (spec 097 K1.3,
     * src/windows/agent-state.ts): the sections changed since the last
     * revision, or all of them (to one window after its hello or its ask).
     * No bridge address or token crosses.
     */
    | { type: 'agent-state'; to?: string; state: unknown }
    /**
     * main → sat: the slots of the fan's family lines the main window remembers
     * (spec 114 §3), after every change of them (to one window after its
     * hello); a satellite starts its fan from them. Empty: forgotten.
     */
    | { type: 'fan-rod-colors'; to?: string; treeId: TreeId | null; memory: Array<[string, string]> }
    /** sat → main: the whole agent's state for this window (its mirror missed a revision, a new main window). */
    | { type: 'agent-state-req'; windowId: string }
    /** sat → main: the window switched its view (its kind in the main window's list, its address), or its following of the agent changed. */
    | { type: 'view'; windowId: string; kind: SatelliteKind; agent?: AgentFollow | null }
    /**
     * sat → main: this window opened another one itself (§2 ⧉ "Open another
     * window"); its starting state goes to it as `init` after its hello.
     */
    | { type: 'spawn'; windowId: string; kind: SatelliteKind; treeId: TreeId | null; state?: unknown; section?: string }
    /**
     * sat → main: the window is seen or hidden (K063), when that changes and
     * every SEEN_SAY_MS while seen: the main window keeps the research's
     * stream open while any window of the app is seen.
     */
    | { type: 'seen'; windowId: string; visible: boolean }
    /** sat → main: the window is going away. */
    | { type: 'bye'; windowId: string; bounds?: WindowBounds }
    /**
     * sat → main: "Remember this window" (again) or, with `forget`, "Forget
     * this window" (spec 162): the main window writes the tree's layout and
     * answers with `remember-result`.
     */
    | { type: 'remember'; windowId: string; reqId: string; kind: SatelliteKind; section?: string; treeId: TreeId | null; bounds?: WindowBounds; inner?: { width: number; height: number }; screen?: unknown; forget?: true }
    /** main → sat: the layout written (`ok`), and whether the window is remembered now. */
    | { type: 'remember-result'; to: string; reqId: string; ok: boolean; remembered: boolean }
    /** main → all: the main window is going away. */
    | { type: 'main-bye' }
    /** sat → all: this window takes over after the main window closed (spec 097 §7); the others wait for it. */
    | { type: 'taking-over'; windowId: string }
    /** second tab / sat → main: an address or a launch to open there (?person= ?live= ?send= ?import-url=, files). */
    | { type: 'link'; search?: string; files?: unknown[] }
    /**
     * sat → main: "On the map" of a satellite's Table (spec 098 §6): the main
     * window takes the selection (an encoded SelectionRef), shows the Map in
     * the scope Selection and comes forward.
     */
    | { type: 'show-on-map'; ref: string; treeId: TreeId | null }
    /** main → sat: close yourself (a window the main window holds no reference to). */
    | { type: 'close'; to: string };

/** Why an edit was not applied. */
export type EditRefusal = 'revision' | 'tree' | 'read-only' | 'busy' | 'invalid';

export type WindowMessageType = WindowMessageBody['type'];
export type WindowMessage = WindowMessageBody & { from: string };
export type MessageOf<T extends WindowMessageType> = Extract<WindowMessage, { type: T }>;

/** The part of BroadcastChannel the bus uses (a test passes its own). */
export interface ChannelLike {
    postMessage(message: unknown): void;
    addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
    removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
    close(): void;
}

const TYPES = new Set<string>(['hello', 'init', 'tree', 'patch', 'edit', 'edit-result', 'select', 'send-mode', 'undo', 'redo', 'status',
    'focus-req', 'focused', 'research-action', 'research-action-result', 'research-menu-req', 'research-menu', 'research-state', 'agent-state', 'agent-state-req', 'fan-rod-colors', 'view', 'spawn', 'seen', 'bye', 'remember', 'remember-result', 'main-bye', 'taking-over', 'link', 'show-on-map', 'close', 'images-req', 'images', 'photos-remote', 'photos-want']);

function isWindowMessage(data: unknown): data is WindowMessage {
    if (!data || typeof data !== 'object') return false;
    const m = data as { type?: unknown; from?: unknown };
    return typeof m.type === 'string' && TYPES.has(m.type) && typeof m.from === 'string';
}

type AnyHandler = (message: WindowMessage) => void;

/** One window's end of the channel. */
export class WindowBus {
    private readonly channel: ChannelLike;
    private readonly handlers = new Map<string, Set<AnyHandler>>();
    private readonly anyHandlers = new Set<AnyHandler>();
    private closed = false;
    private readonly listener = (event: { data: unknown }) => this.receive(event.data);

    /** `id`: this window's id (the `from` of what it sends). */
    constructor(readonly id: string, channel?: ChannelLike) {
        this.channel = channel ?? (new BroadcastChannel(WINDOW_CHANNEL) as unknown as ChannelLike);
        this.channel.addEventListener('message', this.listener);
    }

    /** Send a message to the other windows. */
    post(message: WindowMessageBody): void {
        if (this.closed) return;
        try {
            this.channel.postMessage({ ...message, from: this.id });
        } catch (err) {
            console.error('window message not sent', message.type, err);
        }
    }

    /** Handle messages of one type. Returns the unsubscribe. */
    on<T extends WindowMessageType>(type: T, handler: (message: MessageOf<T>) => void): () => void {
        let set = this.handlers.get(type);
        if (!set) { set = new Set(); this.handlers.set(type, set); }
        const h = handler as AnyHandler;
        set.add(h);
        return () => { set!.delete(h); };
    }

    /** Handle every message (after the typed handlers). */
    onAny(handler: AnyHandler): () => void {
        this.anyHandlers.add(handler);
        return () => { this.anyHandlers.delete(handler); };
    }

    close(): void {
        if (this.closed) return;
        this.closed = true;
        this.channel.removeEventListener('message', this.listener);
        this.channel.close();
        this.handlers.clear();
        this.anyHandlers.clear();
    }

    private receive(data: unknown): void {
        if (this.closed || !isWindowMessage(data)) return;
        if (data.from === this.id) return;
        const to = (data as { to?: unknown }).to;
        if (typeof to === 'string' && to !== this.id) return;
        for (const h of [...(this.handlers.get(data.type) ?? [])]) {
            try { h(data); } catch (err) { console.error('window message handler failed', data.type, err); }
        }
        for (const h of [...this.anyHandlers]) {
            try { h(data); } catch (err) { console.error('window message handler failed', data.type, err); }
        }
    }
}

/** How long a request to come to the front waits for the window's confirmation (§4). */
export const FOCUS_WAIT_MS = 400;

/**
 * Answer a request to come to the front once this window has the focus
 * (now, or on its `focus` event within a second). Shared by the main window
 * and the satellites.
 */
export function answerWhenFocused(bus: WindowBus, to: string, hasFocus: () => boolean): Promise<boolean> {
    if (hasFocus()) {
        bus.post({ type: 'focused', to });
        return Promise.resolve(true);
    }
    if (typeof window === 'undefined') return Promise.resolve(false);
    return new Promise((resolve) => {
        const done = (ok: boolean) => {
            window.removeEventListener('focus', onFocus);
            clearTimeout(timer);
            if (ok) bus.post({ type: 'focused', to });
            resolve(ok);
        };
        const onFocus = () => done(true);
        const timer = setTimeout(() => done(false), 1000);
        window.addEventListener('focus', onFocus);
    });
}

/**
 * Channels of one in-memory "origin" (tests): what one posts, the others get
 * asynchronously as a structured clone, as BroadcastChannel does.
 */
export function createMemoryHub(): { channel(): ChannelLike; flush(): Promise<void> } {
    const members = new Set<{ listeners: Set<(e: { data: unknown }) => void> }>();
    let pending: Promise<void> = Promise.resolve();
    return {
        channel(): ChannelLike {
            const me = { listeners: new Set<(e: { data: unknown }) => void>() };
            members.add(me);
            return {
                postMessage(message: unknown) {
                    const copy = structuredClone(message);
                    const targets = [...members].filter(m => m !== me);
                    pending = pending.then(() => {
                        for (const t of targets) for (const l of [...t.listeners]) l({ data: copy });
                    });
                },
                addEventListener(_type, listener) { me.listeners.add(listener); },
                removeEventListener(_type, listener) { me.listeners.delete(listener); },
                close() { members.delete(me); },
            };
        },
        /** Wait until every message posted so far (and those posted while delivering) was delivered. */
        async flush() {
            let last: Promise<void> | null = null;
            while (last !== pending) {
                last = pending;
                await last;
            }
        },
    };
}
