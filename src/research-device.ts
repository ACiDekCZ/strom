/**
 * Strom Research on THIS computer: which strom-research:// links it handles.
 * A web page cannot tell whether a program registered a link scheme, so the
 * research announces it whenever it talks to the app from this computer (the
 * bridge status, a file it serves on 127.0.0.1). Remembered per browser
 * until a later announcement replaces it (an empty one never does, see
 * noteResearchLinks). The user can also
 * switch the features off (Settings → Data).
 */

import {
    ResearchLinkAction, LiveWaiting, LiveIntake, ResearchAccepts, sanitizeResearchLinks, sanitizeWaiting, asideWaiting, sanitizeBooksAside, WAITING_GROUPS_FEATURE, sanitizeUpdate, sanitizeIntake, sanitizeBusy, LiveBusy,
    sanitizeAccepts, parseLiveBridge, researchDeviceState, deviceBridgeBase, isResearchHead, researchLinkScheme, DEFAULT_RESEARCH_SCHEME,
    ResearchTreeKind, ResearchTreeState, sanitizeTreeKind, sanitizeTreeState,
    researchConflictRef, sanitizeResearchClient, type SyncConflictSent, showcaseResearchKnown, showcaseBridgeBase,
} from './research-link.js';
import { ResearchConflict, ResearchSend } from './types.js';
import { DIRECTIONS_SUGGEST_FEATURE, sanitizeSuggest, type LiveSuggest } from './research-suggest.js';
import type { NotWrittenItem } from './research-changes.js';
import { isDeletedAsk, sanitizeDeletedSaid, type SyncAsk, type SyncDeletedSaid, type SyncRemovedItem } from './research-link.js';
import { deletedThingsFrom, type DeletedThing } from './deleted-things.js';
import { FILES_TOLD_KEY_MAX, FILES_TOLD_MAX, FILES_TOLD_VALUE_MAX, type FilesLeft, type FilesTold, type ToldHow } from './files-told.js';

const LINKS_KEY = 'strom-research-links';
const OFF_KEY = 'strom-research-links-off';
const WAITING_KEY = 'strom-research-waiting:';
const BRIDGE_KEY = 'strom-research-bridge:';
/** A remembered "Waiting for you" older than this is not shown any more. */
const WAITING_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * This window never talks to a research's bridge (a satellite window, spec
 * 097 K1.3): no bridge is known here, so nothing here reaches one; the
 * research's state comes from the main window (src/windows/agent-mirror.ts).
 */
let bridgelessWindow = false;

export function setBridgelessWindow(on: boolean): void {
    bridgelessWindow = on;
}

export function isBridgelessWindow(): boolean {
    return bridgelessWindow;
}

/**
 * Remember what the research on this computer announced, and the link scheme
 * it named (a second install's own, e.g. strom-research-beta; not named: the
 * main one, strom-research). An empty list is "not now", never "forget": a
 * bridge that has just started or was updated, one that could not ask the
 * system for a moment, or another bridge on this computer without links of
 * its own (an isolated copy of a research) says none, and a GEDCOM file
 * without the announcement says nothing at all — none of them may take the
 * research's links (and "Start the research") away. What was announced last
 * stays until another list replaces it; the user can switch them off.
 */
export function noteResearchLinks(links: readonly ResearchLinkAction[], scheme?: string): void {
    if (links.length === 0) return;
    try {
        const own = researchLinkScheme(scheme);
        localStorage.setItem(LINKS_KEY, JSON.stringify({
            actions: links, at: new Date().toISOString(), ...(own !== DEFAULT_RESEARCH_SCHEME ? { scheme: own } : {}),
        }));
    } catch { /* no storage: the features just stay hidden */ }
}

/** The link scheme of the research on this computer, as it last said (none known: strom-research). */
export function announcedResearchScheme(): string {
    try {
        const raw = localStorage.getItem(LINKS_KEY);
        return researchLinkScheme(raw ? (JSON.parse(raw) as { scheme?: unknown }).scheme : null);
    } catch {
        return DEFAULT_RESEARCH_SCHEME;
    }
}

/** The announced actions, whether or not the user switched them off. */
export function announcedResearchLinks(): ResearchLinkAction[] {
    try {
        const raw = localStorage.getItem(LINKS_KEY);
        return raw ? sanitizeResearchLinks((JSON.parse(raw) as { actions?: unknown }).actions) : [];
    } catch {
        return [];
    }
}

export function researchLinksEnabled(): boolean {
    try { return localStorage.getItem(OFF_KEY) !== '1'; } catch { return true; }
}

export function setResearchLinksEnabled(on: boolean): void {
    try {
        if (on) localStorage.removeItem(OFF_KEY);
        else localStorage.setItem(OFF_KEY, '1');
    } catch { /* ignore */ }
}

/** What the research last said waits for the user (from its status), and when. */
export interface StoredResearchWaiting {
    items: LiveWaiting[];
    /** When the research said so (ms). */
    at: number;
    /** A newer Strom Research was out. */
    update: { version: string } | null;
    /** Sessions and runs working in it then (`busy`; absent: not said). */
    busy?: LiveBusy;
    /** The last send it took in. */
    lastIntake: LiveIntake | null;
    /** Its suggested directions then (spec 183 §7; only from a research with `directions.suggest`). */
    suggest?: LiveSuggest;
}

/**
 * Remember the research's "waiting" list (task id, text, time and person refs only; an
 * archive's question also its host and terms; from a research with `waiting.groups`
 * also its kind, group, phase, order and actions), the
 * update it announced and its last intake, per research tree.
 */
export function noteResearchWaiting(
    researchId: string,
    items: readonly LiveWaiting[],
    extra: { update?: { version: string } | null; busy?: LiveBusy; lastIntake?: LiveIntake | null; features?: readonly string[] | null; suggest?: LiveSuggest } = {}
): void {
    // A showcase's research (spec 143 K4): its snapshot is read from the page, nothing of it kept as waiting here.
    if (showcaseResearchKnown(researchId)) return;
    try {
        const groups = !!extra.features?.includes(WAITING_GROUPS_FEATURE);
        // The suggested directions (spec 183 §7): shown as last said while the bridge does not answer.
        const suggest = extra.features?.includes(DIRECTIONS_SUGGEST_FEATURE) ? sanitizeSuggest(extra.suggest) : null;
        // A file of a book's inbox set aside is kept as the research said it (made an item again when read).
        const aside = items.flatMap(w => (w.kind === 'aside' && w.aside ? [w.aside] : []));
        // A question about a send of the app (1127) is kept as the research said it (read again only with it).
        const imports = items.flatMap(w => (w.kind === 'import' && w.importAsk ? [{
            id: w.id, what: w.what, at: w.at, kind: w.kind, section: w.section, ...(w.group ? { group: w.group } : {}),
            ...(w.order !== undefined ? { order: w.order } : {}), ...w.importAsk,
        }] : []));
        // Things deleted here earlier (`waiting.deleted`): the same.
        const deleted = items.flatMap(w => (w.kind === 'deleted' && w.deletedAsk ? [{
            id: w.id, what: w.what, at: w.at, kind: w.kind, section: w.section, ...(w.group ? { group: w.group } : {}),
            ...(w.order !== undefined ? { order: w.order } : {}), count: w.deletedAsk.count,
        }] : []));
        // People missing from the last file sent (`waiting.missing`): the same.
        const missing = items.flatMap(w => (w.kind === 'missing' && w.missingAsk ? [{
            id: w.id, what: w.what, at: w.at, kind: w.kind, section: w.section, ...(w.group ? { group: w.group } : {}),
            ...(w.order !== undefined ? { order: w.order } : {}), ...w.missingAsk,
        }] : []));
        // What a result of a task handed over left to decide (spec 201): the same.
        const handover = items.flatMap(w => (w.handoverAsk ? [{ ...w.handoverAsk, what: w.what, at: w.at, ...(w.order !== undefined ? { order: w.order } : {}) }] : []));
        const kept = items.filter(w => !w.handoverAsk && w.kind !== 'aside' && w.kind !== 'import' && w.kind !== 'deleted' && w.kind !== 'missing').map(w => ({
            id: w.id, what: w.what, at: w.at, ...(w.person ? { person: w.person } : {}),
            // Everyone the task is about (spec 150 K2.2): the card's ! lights them without following too (1209 N1).
            ...(w.personIds?.length ? { personIds: w.personIds } : {}),
            // An archive's question keeps what answers it there, and its terms.
            ...(w.kind === 'permission' && w.host ? { kind: w.kind, host: w.host, on: w.on } : {}),
            // A question about a place keeps what it asks (read with or without the research's groups).
            ...(w.kind === 'place' && w.place ? {
                kind: w.kind, place: w.place, forms: w.forms, question: w.question,
                candidates: w.candidates, current: w.current, by: w.by, change: w.change,
            } : {}),
            ...(groups ? {
                ...(w.kind && w.kind !== 'permission' ? { kind: w.kind } : {}), ...(w.partner ? { partner: w.partner } : {}),
                section: w.section, group: w.group, phase: w.phase, sentAt: w.sentAt, order: w.order, priority: w.priority,
                url: w.url, note: w.note, to: w.to, inbox: w.inbox, actions: w.actions,
            } : {}),
        }));
        localStorage.setItem(WAITING_KEY + researchId, JSON.stringify({
            items: [...kept, ...imports, ...deleted, ...missing, ...handover],
            ...(handover.length > 0 ? { handover: true } : {}),
            ...(aside.length > 0 ? { aside } : {}),
            ...(imports.length > 0 ? { imports: true } : {}),
            ...(deleted.length > 0 ? { deleted: true } : {}),
            ...(missing.length > 0 ? { missing: true } : {}),
            ...(groups ? { groups: true } : {}),
            at: new Date().toISOString(),
            ...(extra.update ? { update: extra.update } : {}),
            ...(extra.busy ? { busy: extra.busy } : {}),
            ...(extra.lastIntake ? { lastIntake: extra.lastIntake } : {}),
            ...(suggest ? { suggest } : {}),
        }));
    } catch { /* no storage: the count just is not remembered */ }
}

/** Drop the remembered tasks (an archive has none for the user); its update and last send stay. */
export function forgetResearchWaitingItems(researchId: string): void {
    try {
        const raw = localStorage.getItem(WAITING_KEY + researchId);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (!Array.isArray(parsed.items) || parsed.items.length === 0) return;
        localStorage.setItem(WAITING_KEY + researchId, JSON.stringify({ ...parsed, items: [] }));
    } catch { /* nothing remembered */ }
}

/** Drop one remembered item settled here, before the research says so itself (its next status is remembered whole). */
export function dropResearchWaitingItem(researchId: string, id: string): void {
    try {
        const raw = localStorage.getItem(WAITING_KEY + researchId);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (!Array.isArray(parsed.items)) return;
        const items = parsed.items.filter(x => (x as { id?: unknown } | null)?.id !== id);
        if (items.length < parsed.items.length) localStorage.setItem(WAITING_KEY + researchId, JSON.stringify({ ...parsed, items }));
    } catch { /* nothing remembered */ }
}

/** The remembered list, or null when there is none or it is older than a week. */
export function storedResearchWaiting(researchId: string, now = Date.now()): StoredResearchWaiting | null {
    try {
        const raw = localStorage.getItem(WAITING_KEY + researchId);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { items?: unknown; aside?: unknown; groups?: unknown; imports?: unknown; deleted?: unknown; missing?: unknown; handover?: unknown; at?: unknown; update?: unknown; busy?: unknown; lastIntake?: unknown; suggest?: unknown };
        const at = typeof parsed.at === 'string' ? Date.parse(parsed.at) : NaN;
        if (!Number.isFinite(at) || now - at > WAITING_MAX_AGE_MS) return null;
        return {
            items: [...sanitizeWaiting(parsed.items, parsed.groups === true, false, false, false, false, parsed.imports === true, false, false, parsed.deleted === true, parsed.missing === true, false, parsed.handover === true), ...asideWaiting({ aside: sanitizeBooksAside(parsed.aside) })],
            at,
            update: sanitizeUpdate(parsed.update),
            ...(sanitizeBusy(parsed.busy) ? { busy: sanitizeBusy(parsed.busy)! } : {}),
            lastIntake: sanitizeIntake(parsed.lastIntake),
            ...(sanitizeSuggest(parsed.suggest) ? { suggest: sanitizeSuggest(parsed.suggest)! } : {}),
        };
    } catch {
        return null;
    }
}

/**
 * The research's bridge on this computer, per research tree: its address (the
 * token stays, the port can change — every ?live= / ?send= rewrites it), what
 * it takes from the app (`accepts`, kept after the bridge stops: a research
 * that once said so still does) and its last known head.
 */
export interface StoredResearchBridge {
    /** `http://127.0.0.1:<port>/<token>`, or '' when only `accepts` is known. */
    base: string;
    accepts: ResearchAccepts | null;
    /** The research's head at the last status ('' = unknown). */
    head: string;
    /** What the last status said the tree is (`tree.kind`, `tree.state`); absent: not said (an older research). */
    tree?: StoredResearchTree;
}

/** `tree.kind`, `tree.state` and `tree.demo` of the last status, each only when the bridge said it. */
export interface StoredResearchTree {
    kind?: ResearchTreeKind;
    state?: ResearchTreeState;
    /** The showcase `strom demo` made (spec 143 K2): its tag, nothing of the agent's. */
    demo?: true;
}

function storedTree(value: unknown): StoredResearchTree | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const v = value as { kind?: unknown; state?: unknown; demo?: unknown };
    const kind = sanitizeTreeKind(v.kind);
    const state = sanitizeTreeState(v.state);
    const demo = v.demo === true;
    return kind || state || demo ? { ...(kind ? { kind } : {}), ...(state ? { state } : {}), ...(demo ? { demo: true as const } : {}) } : undefined;
}

/**
 * Whether this browser keeps an address of the research's bridge (read from
 * storage only, the bridge is not asked). Another window of the app may ask
 * before it takes over as the main window (spec 097 §7): only the main
 * window it becomes then talks to the bridge.
 */
export function hasStoredResearchBridge(researchId: string): boolean {
    if (showcaseResearchKnown(researchId)) return true;
    try {
        const raw = localStorage.getItem(BRIDGE_KEY + researchId);
        if (!raw) return !!deviceTreeBridge(researchId);
        return !!parseLiveBridge((JSON.parse(raw) as { base?: unknown }).base);
    } catch {
        return false;
    }
}

/** A device (spec 094 P3): a tree its pairing opens has its bridge through the gateway, before any status said so. */
function deviceTreeBridge(researchId: string): StoredResearchBridge | null {
    return researchDeviceState()?.trees.includes(researchId) ? { base: deviceBridgeBase(researchId), accepts: null, head: '' } : null;
}

export function storedResearchBridge(researchId: string): StoredResearchBridge | null {
    // Another window of the app (spec 097 K1.3): only the main window talks to a bridge.
    if (bridgelessWindow) return null;
    // A showcase (spec 143 K4): its snapshot answers in the page; nothing of it is stored as a bridge.
    if (showcaseResearchKnown(researchId)) return { base: showcaseBridgeBase(researchId), accepts: null, head: '' };
    try {
        const raw = localStorage.getItem(BRIDGE_KEY + researchId);
        if (!raw) return deviceTreeBridge(researchId);
        const parsed = JSON.parse(raw) as { base?: unknown; accepts?: unknown; head?: unknown; tree?: unknown };
        const base = parseLiveBridge(parsed.base)?.base ?? deviceTreeBridge(researchId)?.base ?? '';
        const head = isResearchHead(parsed.head) ?? '';
        const tree = storedTree(parsed.tree);
        return { base, accepts: sanitizeAccepts(parsed.accepts), head, ...(tree ? { tree } : {}) };
    } catch {
        return null;
    }
}

function writeBridge(researchId: string, value: StoredResearchBridge): void {
    // A showcase's bridge is its snapshot in the page: never kept as a bridge of this computer.
    if (showcaseResearchKnown(researchId)) return;
    try {
        localStorage.setItem(BRIDGE_KEY + researchId, JSON.stringify({
            base: value.base,
            ...(value.accepts ? { accepts: {
                sync: { auto: value.accepts.syncAuto }, sources: value.accepts.sources,
                verified: value.accepts.verified, ...(value.accepts.media ? { media: {
                    ...(value.accepts.mediaMaxBytes ? { max: value.accepts.mediaMaxBytes } : {}),
                    ...(value.accepts.mediaRegion ? { region: true } : {}),
                    // A couple's original (spec 108 K2.4): a photo chosen while the bridge is not there still keeps its original.
                    ...(value.accepts.mediaFamily ? { family: true } : {}),
                    ...(value.accepts.mediaBatch ? { batch: value.accepts.mediaBatch } : {}),
                    ...(value.accepts.mediaEstimate ? { estimate: value.accepts.mediaEstimate } : {}),
                } } : {}),
                // Said by the bridge: kept either way (an archive switched back to research too).
                ...(value.accepts.mode === 'archive' ? { mode: 'archive' } : value.accepts.modeSaid ? { mode: 'research' } : {}),
                ...(value.accepts.agentHere === false ? { agentHere: false } : {}),
                ...(value.accepts.modeSince ? { modeSince: value.accepts.modeSince } : {}),
            } } : {}),
            ...(value.head ? { head: value.head } : {}),
            ...(storedTree(value.tree) ? { tree: storedTree(value.tree) } : {}),
        }));
    } catch { /* no storage: the bridge is found again at the next ?live= / ?send= */ }
}

/** Does this browser know the bridge of any research (one that hands its bridge over, 1.11+)? */
export function anyResearchBridgeKnown(): boolean {
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key?.startsWith(BRIDGE_KEY) && storedResearchBridge(key.slice(BRIDGE_KEY.length))?.base) return true;
        }
    } catch { /* no storage */ }
    return false;
}

/**
 * The research this browser last reached at `base`: the same address (port
 * and token), else the only one known on that port. Null when none or not one.
 */
export function researchIdAtBridge(base: string): string | null {
    const target = parseLiveBridge(base);
    if (!target) return null;
    const port = (b: string): string => { try { return new URL(b).port; } catch { return ''; } };
    const onPort: string[] = [];
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (!key?.startsWith(BRIDGE_KEY)) continue;
            const id = key.slice(BRIDGE_KEY.length);
            const known = storedResearchBridge(id)?.base;
            if (!known) continue;
            if (known === target.base) return id;
            if (port(known) === port(target.base)) onPort.push(id);
        }
    } catch { /* no storage */ }
    return onPort.length === 1 ? onPort[0] : null;
}

/** Said on window when a research's bridge address changes (its port or token, N20): `detail.researchId`. */
export const RESEARCH_BRIDGE_MOVED_EVENT = 'strom:research-bridge-moved';

/**
 * The research reached this page at `base` (?live= / ?send= / ?adopt= / a
 * status from it): remember where. Another address than the one known (the
 * research started again: a new port, a new token) is said on window
 * (RESEARCH_BRIDGE_MOVED_EVENT): what the old address turned down may go to
 * the new one.
 */
export function noteResearchBridge(researchId: string, base: string): void {
    const bridge = parseLiveBridge(base);
    if (!bridge) return;
    const prev = storedResearchBridge(researchId);
    writeBridge(researchId, { base: bridge.base, accepts: prev?.accepts ?? null, head: prev?.head ?? '', tree: prev?.tree });
    if (prev?.base && prev.base !== bridge.base && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(RESEARCH_BRIDGE_MOVED_EVENT, { detail: { researchId } }));
    }
}

/**
 * What the bridge's status said: its `accepts` (only when it says), head and
 * what the tree is (`tree`: from a whole status, replacing the last one, so a
 * kind no longer said is forgotten; left out: kept as it was).
 */
export function noteResearchBridgeStatus(researchId: string, accepts: ResearchAccepts | null, head: string, tree?: StoredResearchTree): void {
    const prev = storedResearchBridge(researchId);
    writeBridge(researchId, {
        base: prev?.base ?? '',
        accepts: accepts ?? prev?.accepts ?? null,
        head: isResearchHead(head) ?? prev?.head ?? '',
        tree: tree === undefined ? prev?.tree : tree,
    });
}

/** The tree as a status says it (`tree.kind`, `tree.state`), for noteResearchBridgeStatus. */
export function researchTreeOfStatus(status: { treeKind?: ResearchTreeKind; treeState?: ResearchTreeState; treeDemo?: true }): StoredResearchTree {
    return { ...(status.treeKind ? { kind: status.treeKind } : {}), ...(status.treeState ? { state: status.treeState } : {}),
        ...(status.treeDemo ? { demo: true as const } : {}) };
}

/** The research is the showcase `strom demo` made, as its last status said (spec 143 K2; read from storage only). */
export function storedResearchDemo(researchId: string | null | undefined): boolean {
    return !!researchId && storedResearchBridge(researchId)?.tree?.demo === true;
}

// ==================== "WHAT WILL BE SENT" FIRST (per tree, this browser) ====================

/** The user said "Send without preview next time" for this tree (sending by hand then goes at once). */
export function researchSendPreviewSkipped(treeId: string): boolean {
    return researchAutoState(treeId).skipPreview === true;
}

export function noteResearchSendPreviewSkipped(treeId: string, skip: boolean): void {
    patchResearchAutoState(treeId, { skipPreview: skip ? true : undefined });
}

// ==================== SENDING BY ITSELF (per tree, this browser) ====================

const AUTO_KEY = 'strom-research-auto:';
const INTRO_KEY = 'strom-research-auto-intro-seen';

/**
 * What this browser keeps about a research tree's sending, beside the tree's
 * research link: the last send the research wrote (it outlives loading the
 * new version), the research's mode as last shown (a switch is said once),
 * the one-time offer to send by itself, and the user's edits not sent yet.
 */
/** The most batches one action sends (1500 files; spec 102 K1.12, the research's `SORT_RUN_MOST_FILES`). */
const SORT_RUN_MAX_BATCHES = 30;
/** The most files one batch (one sorting) takes. */
const SORT_BATCH_MAX_FILES = 50;
/** The most earlier sortings one proposal keeps (Try again and Continue over a whole run). */
const SORT_EARLIER_MAX = 60;
const SORT_ID = /^sort-[0-9A-Za-z-]{1,60}$/;
const FILE_REF = /^I\d{1,7}$/;

/** Why a batch of a run did not run (spec 102 §3). */
export type SortRunErrorCode = 'limit' | 'queue' | 'agent' | 'other';

/**
 * A run of batches (spec 102 §2, §3): one action of a person sorts more than
 * one batch. Missing: one batch (the sorting before 3.30).
 */
export interface ResearchSortRun {
    /** The research's run (`run-…`, when the research keeps the run: `material.sortRun`); else the app sends the batches. */
    id?: string;
    /** The files (I…) of each batch, in the order sent; at most SORT_RUN_MAX_BATCHES. */
    batches: string[][];
    /** The sortings (`sort-…`) of the batches finished and at work (index = batch). */
    sorts: string[];
    /** The batch that runs or is to run next (index). */
    next: number;
    /** What the dialog sorted. */
    scope: 'all' | 'selection' | 'batch' | 'filter';
    /** A batch did not run (spec 102 §3). */
    error?: { batch: number; code: SortRunErrorCode; reason?: string };
    /** The run stopped before all its batches ran and not here (cancelled elsewhere): it goes on only with a new action. */
    stopped?: true;
    /** Cancelled here (Cancel): the batches not run stay unsorted, nothing to go on with. */
    cancelled?: true;
    /** The batches finished (index), kept once the run ended: their proposals; the others are what is left. */
    done?: number[];
    /** The error or the stop was closed here (Close): not said again. */
    closed?: true;
}

/** The agent's sorting of materials the app asked for (spec 102 §13): kept so its proposal outlives the window and a reload. */
export interface ResearchSortRemembered {
    /** The research's sorting (`sort-…`): of the batch at work or the last one. */
    id: string;
    /** The files sent (I…) in that batch. */
    files: string[];
    /** What was said about the files (sent as it is). */
    text: string;
    /** The batch the files came in (its name, for the header), when all of one batch. */
    batch?: string;
    at: string;
    /** The rows decided here (I… → accepted / rejected), over every batch of the run. */
    decided: Record<string, 'accepted' | 'rejected'>;
    /** What undoes each accepted row (I… → SortRevert of src/material-sort.ts, checked when used). */
    reverts?: Record<string, unknown>;
    /** The sorting ended without a proposal (failed, cancelled): said once in the strip. */
    ended?: 'failed' | 'cancelled';
    /** A run of batches (spec 102 §2, §3); missing: one batch. */
    run?: ResearchSortRun;
    /**
     * The finished sortings of the same proposal before Try again or Continue
     * (spec 102 §3): their proposals stay in it beside the new batches'.
     */
    earlier?: string[];
    /** Files deleted for good while it was remembered (spec 102 §9, §12): their proposals are not shown. */
    gone?: string[];
    /** What the agent was asked for (`material.sort.what`, 199): the next sorting starts with it; missing: details only. */
    what?: ('data' | 'regions')[];
}

/**
 * A sorting's proposal closed (spec 102 §6): what the strip says after it
 * ("Done: 40 handled · 10 unassigned · 17 unsorted left") until the next
 * sorting starts or the line is closed with its ×.
 */
export interface ResearchSortClosed {
    at: string;
    /** Rows accepted or rejected. */
    handled: number;
    /** Files without a proposal (or not about the family). */
    unassigned: number;
    /** Files sent over the whole run and its batches. */
    files: number;
    batches: number;
}

/** A file the agent left unassigned (spec 102 §4.4): not sent again unless selected. */
export interface ResearchSortLeft {
    at: string;
    /** The research's reason (`unproposed[].why`), when it said one. */
    why?: string;
}

function sortRunFrom(v: unknown): ResearchSortRun | null {
    if (!v || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    if (!Array.isArray(o.batches)) return null;
    const batches = o.batches.slice(0, SORT_RUN_MAX_BATCHES)
        .map(b => Array.isArray(b) ? b.filter((f): f is string => typeof f === 'string' && FILE_REF.test(f)).slice(0, SORT_BATCH_MAX_FILES) : [])
        .filter(b => b.length > 0);
    if (!batches.length) return null;
    const sorts = Array.isArray(o.sorts) ? o.sorts.filter((x): x is string => typeof x === 'string' && SORT_ID.test(x)).slice(0, batches.length) : [];
    const next = typeof o.next === 'number' && Number.isFinite(o.next) ? Math.max(0, Math.min(batches.length, Math.floor(o.next))) : 0;
    const scope = o.scope === 'selection' || o.scope === 'batch' || o.scope === 'filter' ? o.scope : 'all';
    const run: ResearchSortRun = { batches, sorts, next, scope };
    if (typeof o.id === 'string' && /^run-[0-9A-Za-z-]{1,60}$/.test(o.id)) run.id = o.id;
    const e = o.error as Record<string, unknown> | undefined;
    if (e && typeof e === 'object' && typeof e.batch === 'number' && e.batch >= 0 && e.batch < batches.length) {
        const code: SortRunErrorCode = e.code === 'limit' || e.code === 'queue' || e.code === 'agent' ? e.code : 'other';
        run.error = { batch: Math.floor(e.batch), code, ...(typeof e.reason === 'string' && e.reason ? { reason: e.reason.slice(0, 300) } : {}) };
    }
    if (o.stopped === true) run.stopped = true;
    if (o.cancelled === true) run.cancelled = true;
    if (o.closed === true) run.closed = true;
    if (Array.isArray(o.done)) {
        run.done = [...new Set(o.done.filter((i): i is number => typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < batches.length))].sort((a, b) => a - b);
    }
    return run;
}

/** A remembered sorting as stored; one stored before runs of batches reads as a run of one batch (no `run`). */
export function sortRememberedFrom(v: unknown): ResearchSortRemembered | null {
    if (!v || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    if (typeof o.id !== 'string' || !SORT_ID.test(o.id) || !Array.isArray(o.files)) return null;
    const files = o.files.filter((f): f is string => typeof f === 'string' && FILE_REF.test(f)).slice(0, SORT_BATCH_MAX_FILES);
    const run = sortRunFrom(o.run);
    const earlier = Array.isArray(o.earlier)
        ? [...new Set(o.earlier.filter((x): x is string => typeof x === 'string' && SORT_ID.test(x)))].slice(-SORT_EARLIER_MAX) : [];
    // Decided rows of every batch of the run (one batch: its files); with earlier sortings their files too (not known here).
    const sent = new Set([...files, ...(run?.batches.flat() ?? [])]);
    const decided: Record<string, 'accepted' | 'rejected'> = {};
    if (o.decided && typeof o.decided === 'object') {
        for (const [k, d] of Object.entries(o.decided as Record<string, unknown>)) {
            if ((sent.has(k) || (earlier.length && FILE_REF.test(k))) && (d === 'accepted' || d === 'rejected')) decided[k] = d;
        }
    }
    return {
        id: o.id, files, decided,
        text: typeof o.text === 'string' ? o.text.slice(0, 2000) : '',
        at: typeof o.at === 'string' ? o.at : '',
        ...(typeof o.batch === 'string' && o.batch ? { batch: o.batch.slice(0, 200) } : {}),
        ...(o.ended === 'failed' || o.ended === 'cancelled' ? { ended: o.ended } : {}),
        ...sortReverts(o.reverts, decided),
        ...(run ? { run } : {}),
        ...(earlier.length ? { earlier } : {}),
        ...goneFrom(o.gone),
        ...whatFrom(o.what),
    };
}

/** What a remembered sorting was asked for, as stored (anything off: not said). */
function whatFrom(v: unknown): Pick<ResearchSortRemembered, 'what'> {
    const what = Array.isArray(v) ? (['data', 'regions'] as const).filter(w => v.includes(w)) : [];
    return what.length ? { what } : {};
}

/** Files deleted for good while a sorting was remembered, as stored (at most SORT_GONE_KEPT, the newest kept). */
const SORT_GONE_KEPT = 1500;
function goneFrom(v: unknown): { gone?: string[] } {
    if (!Array.isArray(v)) return {};
    const gone = [...new Set(v.filter((f): f is string => typeof f === 'string' && FILE_REF.test(f)))].slice(-SORT_GONE_KEPT);
    return gone.length ? { gone } : {};
}

/** The closed proposal's line as stored (anything off: none). */
export function sortClosedFrom(v: unknown): ResearchSortClosed | null {
    if (!v || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    const n = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.min(Math.floor(x), 1_000_000) : 0;
    if (typeof o.at !== 'string' || !Number.isFinite(Date.parse(o.at))) return null;
    return { at: o.at, handled: n(o.handled), unassigned: n(o.unassigned), files: n(o.files), batches: Math.max(1, n(o.batches)) };
}

/** The files the agent left unassigned, as stored (I… → when, why); at most SORT_LEFT_MAX, the newest kept. */
export const SORT_LEFT_MAX = 5000;
export function sortLeftFrom(v: unknown): Record<string, ResearchSortLeft> {
    const out: Record<string, ResearchSortLeft> = {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
    const rows = Object.entries(v as Record<string, unknown>)
        .filter(([k, x]) => FILE_REF.test(k) && !!x && typeof x === 'object' && typeof (x as Record<string, unknown>).at === 'string')
        .slice(-SORT_LEFT_MAX);
    for (const [k, x] of rows) {
        const o = x as Record<string, unknown>;
        out[k] = { at: (o.at as string).slice(0, 40), ...(typeof o.why === 'string' && /^[a-z-]{1,24}$/.test(o.why) ? { why: o.why } : {}) };
    }
    return out;
}

/**
 * The files a person marked Don't sort (1216), as stored (I… → when, ISO); at most SORT_LEFT_MAX, the newest kept.
 * Only this browser keeps them: they outlive a send and a load of the tree (they are not in its data).
 */
export function sortNoSortFrom(v: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
    const rows = Object.entries(v as Record<string, unknown>)
        .filter(([k, x]) => FILE_REF.test(k) && typeof x === 'string' && Number.isFinite(Date.parse(x)))
        .slice(-SORT_LEFT_MAX);
    for (const [k, x] of rows) out[k] = (x as string).slice(0, 40);
    return out;
}

/** The accepted rows' reverts as stored (only of accepted rows; their shape is checked when used). */
function sortReverts(v: unknown, decided: Record<string, 'accepted' | 'rejected'>): { reverts?: Record<string, unknown> } {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Record<string, unknown> = {};
    for (const [k, r] of Object.entries(v as Record<string, unknown>)) {
        if (decided[k] === 'accepted' && r && typeof r === 'object') out[k] = r;
    }
    return Object.keys(out).length ? { reverts: out } : {};
}

export interface ResearchAutoState {
    /**
     * Tasks for the agent this app saw open in the queue, and those told done (spec 173 U4 §3 N3): a task's
     * "done" toast is shown once, also when the app was closed while the agent worked.
     */
    agentTasksSeen?: { open?: string[]; told?: string[] };
    /** The agent's sorting of materials (spec 102 §13). */
    materialSort?: ResearchSortRemembered;
    /** The last sorting's proposal closed (spec 102 §6): the strip's "Done: …" line. */
    sortClosed?: ResearchSortClosed;
    /** Files the agent left unassigned (spec 102 §4.4, a research without `material.left`): I… → when, why. */
    sortLeft?: Record<string, ResearchSortLeft>;
    /** Files a person marked Don't sort (1216): I… → when. Settled: not sent to the agent unless selected. */
    noSort?: Record<string, string>;
    /** The last send the research wrote, and the conflicts it left. */
    lastWritten?: { at: string; changes: number | null; conflicts: number; persons?: string[]; conflictIds?: string[]; intake?: string; fingerprint?: string };
    /** The research's mode the user last saw ("switched" is said once). */
    modeSeen?: 'agent' | 'archive';
    /** When the mode last switched (ISO): the line in Research for this tree. */
    modeSince?: string;
    /** The research's mode as last noticed (a later switch dates `modeSince` anew). */
    modeNoticed?: 'agent' | 'archive';
    /** The offer to send by itself (an archive, a tree sent by hand) was answered. */
    offerSeen?: true;
    /**
     * The last write the user saw (its list opened, or the menu showing it closed), by what names that
     * write ({@link researchWriteKey}): the same write remembered again (its send closed anew after the
     * bridge started again, an update) stays seen; another write does not.
     */
    writtenSeen?: string;
    /** Edits since the last send ("3 changes waiting"). */
    edits?: number;
    /** When the first of those edits was made (ISO): the "only in browser" pill waits 10 minutes from it. */
    unsentSince?: string;
    /** The reasons a refusal was already told (once each). */
    toldRefused?: string[];
    /** The research's conflicts read from a version that was not loaded (see ResearchHeldConflicts). */
    held?: ResearchHeldConflicts;
    /** Sends taken back that this app had written again (`/again`), by their marks: never offered again (finding B2). */
    resent?: string[];
    /**
     * The last copy of this tree the research took in (its mark), and the head
     * the tree stood on when it went: while the tree still stands there (the
     * research's version not loaded since), the next copy is that one plus the
     * edits since (`_STROM_SINCE`) — written, nothing new, or beside a send
     * taken back alike. `version`: the research's version that took it in
     * (none: not known, kept before 3.10.0-beta.19).
     */
    lastCopy?: { intake: string; base: string; version?: string };
    /**
     * A send that went as the page was left (keepalive): its answer never
     * came back to a page that ended. The next look at the research finds it
     * in its record of sends (`/status.sends`, by the state's fingerprint) and
     * takes it as this tree's last send — never sent a second time.
     */
    leftSend?: { fingerprint: string; at: string; head: string; ownBase?: true; titles?: true; version?: string };
    /**
     * The backup taken before the research's version was last loaded, and the
     * tree's fingerprint right after that load: "Restore the state before
     * loading" is offered while the tree is still just that (no edit since).
     */
    /** `told`: what the research was not told yet before that load (filesTold then). */
    loadBackup?: { id: string; at: string; fingerprint: string; before?: ResearchLinkBefore; told?: FilesTold };
    /** A backup was taken before this tree's first send from this browser. */
    firstSendBackup?: true;
    /**
     * The research (its id) a write of this tree went to saying it carries
     * every file of the tree (`POST /sync?media=app`, spec 108 K2.7): the
     * tree's portraits, couples' photos and attachments reached its archive.
     * Until then one write goes by itself, even with nothing else to send.
     */
    appMediaSent?: string;
    /** What was added, changed or taken off of the things the fingerprint does not count (files, houses, lists) and the research was not told (files-told.ts): a send is due. */
    filesTold?: FilesTold;
    /** File changes sent that the research wrote nothing of, no reason said (files-told.ts, 1223; filesNotTaken says whether that is to be told): until its version is loaded with its files or it takes them. */
    filesLeft?: FilesLeft;
    /**
     * The places of the tree's own files in the last version of the research
     * (its id) that came with them (`tree.ged?…&media=app`, researchMediaKeys):
     * the next such version is read against it (carryOverMedia) — a file it
     * gave that is gone now was taken off there, one not in it is kept.
     */
    mediaBase?: { research: string; keys: string[] };
    /**
     * The research (its id) whose last version came without the tree's own
     * files although it keeps them (its images by hash could not all be had,
     * so the file with its images in it was taken, which never has them):
     * the tree may lack files its archive holds, so a write only adds
     * (researchSendDeclaresMedia) until a version with them comes.
     */
    mediaMissed?: string;
    /** How changes go was chosen or asked once (the hand-over, or the one-time question after 3.9). */
    modeAsked?: true;
    /** Sends by hand the research wrote: after a few, sending by itself is offered (once). */
    manualWrites?: number;
    /** "Send without preview next time": sending by hand goes at once (unless the tie asks for a preview). */
    skipPreview?: true;
    /**
     * The last written send left changes unwritten: what the research named (person, fact, why) and how
     * many it did not name, by the send's fingerprint. It stays the state until the next send is written;
     * `seen` once the list was shown (no dot then).
     */
    notWritten?: ResearchNotWritten;
    /** What the last written send took away in the research, what it asks before it does and what stays there as decided (`sync.deleted`). */
    deletedSaid?: ResearchDeletedSaid;
    /** What was deleted here and sent since the research's version was loaded: the next load names those it brings back. */
    deletedSent?: DeletedThing[];
    /** Conflicts decided in the research since the tree's version was loaded (its head `base`): no badge for them here (V-E). */
    settledConflicts?: { base: string; ids: string[]; gone?: string[] };
    /** Whether a person comes back or goes, asked by a written send (`sync.removed`): until the research has it decided. */
    removedAsk?: ResearchRemovedAsk[];
    /**
     * "N places not on the map – look them up?" (spec 034 U5 point 7): `armed` once the tree was
     * imported or linked with a research, `done` once it was offered (or there was nothing to offer).
     */
    placesOffer?: 'armed' | 'done';
    /**
     * Conflicts between two sends (spec 094 K2.4) as a send's answer named them (`conflicts[].sent`): which
     * device's edit stands in the research and which came later. Said only in that answer, the conflict is
     * shown later too; newest last, at most {@link CONFLICT_SENT_MOST}, forgotten as the conflict is decided here.
     */
    conflictSent?: StoredConflictSent[];
}

/** What a send's answer (or its record in `/status.sends`) said of deletions, kept by the send's fingerprint. */
export interface ResearchDeletedSaid {
    at: string;
    fingerprint: string;
    /** Taken away in the research (at most 50), and how many in all. */
    removed: SyncRemovedItem[];
    removedCount: number;
    /** Asked before it is taken away there (`gone`, or a value emptied): each waits for a decision. */
    asks: SyncAsk[];
    /** Asked by an earlier send, still open. */
    waiting: string[];
    /** Decided to stay in the research. */
    kept: string[];
}

/** What a send's answer said, as it is kept (null: nothing of deletions). */
export function deletedSaidOf(said: SyncDeletedSaid, at: string, fingerprint: string): ResearchDeletedSaid | null {
    const asks = (said.asks ?? []).filter(isDeletedAsk);
    const out = { at, fingerprint, removed: said.removed ?? [], removedCount: said.removedCount ?? 0, asks, waiting: said.waiting ?? [], kept: said.keptByDecision ?? [] };
    return out.removedCount || asks.length || out.waiting.length || out.kept.length ? out : null;
}

/**
 * What is kept after an answer that said `now`: an answer that wrote nothing
 * leaves the questions of the last write as they are ("What was written" is
 * still that write's); they go as they are decided (openDeletedAsks).
 */
export function deletedSaidKept(before: ResearchDeletedSaid | undefined, now: ResearchDeletedSaid | null, nothing: boolean): ResearchDeletedSaid | undefined {
    return nothing && before?.asks.length && !now?.asks.length ? before : now ?? undefined;
}

/**
 * The questions about deleted things of the write `said` is of, still open:
 * none decided here since (`settled`), nor there by the write's record
 * (`open`: the conflicts it names open; null: it does not say).
 */
export function openDeletedAsks(said: ResearchDeletedSaid | undefined, settled: ReadonlySet<string> | null, open: { count: number | null; ids?: readonly string[] } | null = null): SyncAsk[] {
    if (!said || open?.count === 0) return [];
    return said.asks.filter(a => !settled?.has(a.id) && (!open?.ids?.length || open.ids.includes(a.id)));
}

/** The facts of one number a not-written change names (`either`), from storage (untrusted). */
function storedEither(value: unknown): { either?: NonNullable<NotWrittenItem['either']> } {
    const out = (Array.isArray(value) ? value.slice(0, 6) : []).flatMap(v => {
        const r = v && typeof v === 'object' ? v as Record<string, unknown> : {};
        if (typeof r.ref !== 'string' || !/^[PF]\d{1,9}$/.test(r.ref) || typeof r.fact !== 'string' || !/^[A-Z_]{2,8}$/.test(r.fact)) return [];
        return [{ ref: r.ref, fact: r.fact, ...(typeof r.name === 'string' && r.name ? { name: r.name.slice(0, 120) } : {}) }];
    });
    return out.length ? { either: out } : {};
}

/** The same from storage (untrusted): read as the answer itself. */
function deletedSaidFrom(value: unknown): ResearchDeletedSaid | null {
    const r = value && typeof value === 'object' ? value as Record<string, unknown> : null;
    if (!r || typeof r.at !== 'string' || !Number.isFinite(Date.parse(r.at)) || typeof r.fingerprint !== 'string') return null;
    return deletedSaidOf(sanitizeDeletedSaid({ removed: r.removed, removedCount: r.removedCount, conflicts: r.asks, waiting: r.waiting, keptByDecision: r.kept }), r.at, r.fingerprint);
}

/** A device as remembered for a side of a conflict (none said: neither). */
export interface ConflictSideDevice {
    id?: string;
    name?: string;
}

/** One conflict between two sends, remembered (see ResearchAutoState.conflictSent). */
export interface StoredConflictSent {
    /** The research's conflict ("X0007"). */
    id: string;
    /** The send whose value stands in the research; `input` its research input (I…) when said. */
    earlier: ConflictSideDevice & { input?: string };
    /** The later send (the one that met the conflict). */
    later: ConflictSideDevice;
}

/** The devices of a conflict's two sends (an empty side: that send carried none). */
export interface ConflictSides {
    /** With the research's input its send wrote (`I0412`), when the answer said it. */
    earlier: ConflictSideDevice & { input?: string };
    later: ConflictSideDevice;
}

/** Most conflicts between sends remembered per tree. */
export const CONFLICT_SENT_MOST = 50;

const deviceOf = (c: { id: string; name?: string } | undefined): ConflictSideDevice =>
    c ? { id: c.id, ...(c.name ? { name: c.name } : {}) } : {};

/**
 * The remembered conflicts with those of a new answer: a conflict named again takes its new sides and
 * moves last; the oldest go past `most`. Pure.
 */
export function mergeConflictSent(stored: readonly StoredConflictSent[] | undefined, incoming: readonly SyncConflictSent[],
    most = CONFLICT_SENT_MOST): StoredConflictSent[] {
    const fresh: StoredConflictSent[] = incoming.map(c => ({
        id: c.id,
        earlier: { ...deviceOf(c.earlier.client), ...(c.earlier.input ? { input: c.earlier.input } : {}) },
        later: deviceOf(c.later.client),
    }));
    const ids = new Set(fresh.map(c => c.id));
    return [...(stored ?? []).filter(c => !ids.has(c.id)), ...fresh].slice(-most);
}

/** A conflict's two sides as remembered (null: not a conflict between two sends known here). Pure. */
export function conflictSidesOf(stored: readonly StoredConflictSent[] | undefined, conflictId: string): ConflictSides | null {
    const id = researchConflictRef(conflictId);
    const c = id ? stored?.find(x => x.id === id) : undefined;
    if (!c) return null;
    const side = (d: ConflictSideDevice): ConflictSideDevice => ({ ...(d.id ? { id: d.id } : {}), ...(d.name ? { name: d.name } : {}) });
    return { earlier: { ...side(c.earlier), ...(c.earlier.input ? { input: c.earlier.input } : {}) }, later: side(c.later) };
}

/** Remember the conflicts between two sends a send's answer named (none: nothing changes). */
export function rememberConflictSent(treeId: string, incoming: readonly SyncConflictSent[]): void {
    if (!incoming.length) return;
    patchResearchAutoState(treeId, { conflictSent: mergeConflictSent(researchAutoState(treeId).conflictSent, incoming) });
}

/** The devices of a conflict's two sends in this tree (null: none known). */
export function researchConflictSides(treeId: string, conflictId: string): ConflictSides | null {
    return conflictSidesOf(researchAutoState(treeId).conflictSent, conflictId);
}

/** A conflict was decided: its sides are no longer kept. */
export function forgetConflictSent(treeId: string, conflictId: string): void {
    const id = researchConflictRef(conflictId);
    const stored = researchAutoState(treeId).conflictSent;
    if (!id || !stored?.some(c => c.id === id)) return;
    const rest = stored.filter(c => c.id !== id);
    patchResearchAutoState(treeId, { conflictSent: rest.length ? rest : undefined });
}

/** A stored device of a side, checked (the stored state is read like any outside input). */
function storedSideDevice(value: unknown): ConflictSideDevice | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const v = value as Record<string, unknown>;
    if (v.id === undefined) return {};
    const client = sanitizeResearchClient(v);
    return client ? deviceOf(client) : null;
}

function storedConflictSentFrom(value: unknown): StoredConflictSent[] {
    if (!Array.isArray(value)) return [];
    const out: StoredConflictSent[] = [];
    for (const item of value.slice(-CONFLICT_SENT_MOST)) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const id = researchConflictRef(r.id);
        const earlier = storedSideDevice(r.earlier);
        const later = storedSideDevice(r.later);
        if (!id || !earlier || !later || out.some(c => c.id === id)) continue;
        const e = r.earlier as Record<string, unknown>;
        const input = typeof e.input === 'string' && /^I\d{1,9}$/.test(e.input) ? e.input : '';
        out.push({ id, earlier: { ...earlier, ...(input ? { input } : {}) }, later });
    }
    return out;
}

/**
 * One person's "comes back or goes" (a `PERSON` conflict a send's answer
 * asked): `way` 'back' — removed by another window, edited in this one, the
 * person still here; 'remove' — removed here, edited elsewhere, the person
 * not in this copy. The sides as the research words them; `facts`: that
 * person's fact conflicts, decided with it. `taken`: the side this window
 * asked for (its version loads once the research has it decided).
 */
export interface ResearchRemovedAsk {
    id: string;
    person: string;
    name: string;
    way: 'back' | 'remove';
    user: string;
    research: string;
    facts: string[];
    /** The send that asked it (its mark in `/status.sends`). */
    intake: string;
    at: string;
    taken?: 'user' | 'research';
}

/** What a written send did not write (`ResearchAutoState.notWritten`). */
export interface ResearchNotWritten {
    at: string;
    fingerprint: string;
    /** Changes the research wrote (its `applied`). */
    written: number;
    /**
     * `family`: the research's family ("F0003") the change was about, when it said one; `source`: its source
     * ("S0012", or the sent file's "@S12@"), `sourceId` that source here; `place`: a place by its name.
     */
    items: NotWrittenItem[];
    /** Changes it counted but neither wrote nor named. */
    unexplained: number;
    seen?: true;
    /** "What will be sent" listed them: Send does not open it again for them alone until the list is another (1222). */
    previewed?: true;
    /** Told by a research with `sync.notWritten.codes`: its items carry codes (a send that wrote nothing is "not taken"). */
    codes?: true;
}

/** A kept item's params: short words by short keys (at most 12), or null when none. */
function storedParams(value: unknown): Record<string, string> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 12)) {
        if (/^[a-z][a-zA-Z]{0,19}$/.test(k) && typeof v === 'string' && v.trim()) out[k] = v.slice(0, 200);
    }
    return Object.keys(out).length ? out : null;
}

/** A kept item's cited sources (`cites`, the research's or the file's refs) and their ids here (`citeIds`), at most 20. */
function storedCites(cites: unknown, ids: unknown): { cites?: string[]; citeIds?: string[] } {
    if (!Array.isArray(cites)) return {};
    const refs = cites.slice(0, 20).filter((c): c is string => typeof c === 'string' && /^(S\d{1,9}|@[A-Za-z0-9_-]{1,20}@)$/.test(c));
    if (!refs.length) return {};
    // The ids go by the order of the refs: kept only while each ref was kept.
    const own = refs.length === Math.min(cites.length, 20) && Array.isArray(ids) && ids.length === refs.length && ids.every(x => typeof x === 'string')
        ? (ids as string[]).map(x => x.slice(0, 80)) : [];
    return { cites: refs, ...(own.some(Boolean) ? { citeIds: own } : {}) };
}

/** The tie as it stood before the research's version was loaded: what a restore of that backup builds on again (V-B). */
export interface ResearchLinkBefore {
    head: string;
    fingerprint: string;
    syncedAt: string;
    sent?: ResearchSend;
}

/**
 * The research's conflicts as its version has them, read without loading that
 * version (it holds the research's values where they are open, finding 40):
 * what a conflict says now — the user's latest value in it — and whose values
 * that version would take over. Stands while the tree builds on `base`.
 */
export interface ResearchHeldConflicts {
    /** The research's head the tree builds on (its link's head) when read. */
    base: string;
    /** The research's head read. */
    head: string;
    /** Person id → the research's conflicts of that person, where they differ from the tree's. */
    persons: Record<string, ResearchConflict[]>;
    /** People whose values that version would replace over an open conflict. */
    takeovers: string[];
}

/** At most this many people's conflicts are kept (a large first write). */
const HELD_MAX_PERSONS = 50;

function heldConflictsFrom(v: unknown): ResearchHeldConflicts | undefined {
    if (!v || typeof v !== 'object') return undefined;
    const h = v as Record<string, unknown>;
    if (typeof h.base !== 'string' || typeof h.head !== 'string' || !h.persons || typeof h.persons !== 'object') return undefined;
    const persons: Record<string, ResearchConflict[]> = {};
    for (const [id, list] of Object.entries(h.persons as Record<string, unknown>).slice(0, HELD_MAX_PERSONS)) {
        if (!Array.isArray(list)) continue;
        persons[id] = list.filter((c): c is ResearchConflict => !!c && typeof c === 'object'
            && typeof (c as ResearchConflict).id === 'string' && Array.isArray((c as ResearchConflict).values)
            && ((c as ResearchConflict).status === 'open' || (c as ResearchConflict).status === 'decided'))
            .map(heldConflictSides);
    }
    const takeovers = Array.isArray(h.takeovers) ? h.takeovers.filter((x): x is string => typeof x === 'string').slice(0, HELD_MAX_PERSONS) : [];
    return { base: h.base, head: h.head, persons, takeovers };
}

/**
 * A kept conflict's decision by a side as the parser reads it (take only
 * `true`, a value's side only user / research, its raw sex only M / F / U):
 * anything else stored goes, so a conflict is never offered on a guess.
 */
function heldConflictSides(c: ResearchConflict): ResearchConflict {
    const { take, ...rest } = c;
    return {
        ...rest,
        values: c.values.map(v => {
            if (!v || typeof v !== 'object') return v;
            const { side, raw, ...plain } = v;
            return {
                ...plain,
                ...(side === 'user' || side === 'research' ? { side } : {}),
                ...(c.fact === 'SEX' && (raw === 'M' || raw === 'F' || raw === 'U') ? { raw } : {}),
            };
        }),
        ...(take === true ? { take } : {}),
    };
}

/** Keep at most HELD_MAX_PERSONS people of a reading (the takeovers first). */
export function trimHeldConflicts(held: ResearchHeldConflicts): ResearchHeldConflicts {
    const ids = Object.keys(held.persons);
    if (ids.length <= HELD_MAX_PERSONS) return held;
    const keep = [...held.takeovers.filter(id => id in held.persons), ...ids.filter(id => !held.takeovers.includes(id))].slice(0, HELD_MAX_PERSONS);
    return { ...held, persons: Object.fromEntries(keep.map(id => [id, held.persons[id]])) };
}

/** A kept "comes back or goes", checked (anything off: dropped, never asked on a guess). */
function removedAskFrom(v: unknown): ResearchRemovedAsk | null {
    if (!v || typeof v !== 'object') return null;
    const a = v as Record<string, unknown>;
    if (typeof a.id !== 'string' || !/^X\d{1,9}$/.test(a.id) || typeof a.person !== 'string' || !/^P\d{1,9}$/.test(a.person)) return null;
    if (a.way !== 'back' && a.way !== 'remove') return null;
    const text = (x: unknown, max: number) => typeof x === 'string' ? x.slice(0, max) : '';
    return {
        id: a.id, person: a.person, name: text(a.name, 120), way: a.way,
        user: text(a.user, 300), research: text(a.research, 300),
        facts: Array.isArray(a.facts) ? a.facts.filter((x): x is string => typeof x === 'string' && /^X\d{1,9}$/.test(x)).slice(0, 20) : [],
        intake: text(a.intake, 80), at: typeof a.at === 'string' && Number.isFinite(Date.parse(a.at)) ? a.at : '',
        ...(a.taken === 'user' || a.taken === 'research' ? { taken: a.taken } : {}),
    };
}

/** What names a write: the research's mark of its send, else when it was written. */
export function researchWriteKey(written: { at: string; intake?: string }): string {
    return written.intake || written.at;
}

/**
 * The last write is still news (the menu's "Written to the research", "What was written ›"): not seen
 * yet, or one whose conflicts are still open (they stay in sight until decided). Seen, it is just being
 * in sync — also when the count it left outlived its conflicts (decided, or never shown here: 1031).
 * `conflictsOpen`: whether those conflicts are open now (the caller knows the tree); not said, its count.
 */
export function researchWriteIsNews(state: Pick<ResearchAutoState, 'lastWritten' | 'writtenSeen'>, conflictsOpen?: boolean): boolean {
    const lw = state.lastWritten;
    if (!lw) return false;
    if (state.writtenSeen !== researchWriteKey(lw)) return true;
    return (lw.conflicts ?? 0) > 0 && (conflictsOpen ?? true);
}

/** The state read last, by the text it was read from: asked for each person of a tree, that text is up to 300 kB (spec 160 U11). */
let autoStateRead: { raw: string; state: ResearchAutoState } | null = null;

/** What the browser notes of the tree's research. Its parts are shared between the callers: never changed in place (patchResearchAutoState). */
export function researchAutoState(treeId: string): ResearchAutoState {
    let raw: string | null;
    try {
        raw = localStorage.getItem(AUTO_KEY + treeId);
    } catch {
        return {};
    }
    if (!raw) return {};
    if (autoStateRead?.raw !== raw) autoStateRead = { raw, state: autoStateFrom(raw) };
    return { ...autoStateRead.state };
}

function autoStateFrom(raw: string): ResearchAutoState {
    try {
        const p = JSON.parse(raw) as Record<string, unknown>;
        const out: ResearchAutoState = {};
        const lw = p.lastWritten as Record<string, unknown> | undefined;
        if (lw && typeof lw.at === 'string' && Number.isFinite(Date.parse(lw.at))) {
            out.lastWritten = {
                at: lw.at,
                changes: typeof lw.changes === 'number' && lw.changes >= 0 ? Math.floor(lw.changes) : null,
                conflicts: typeof lw.conflicts === 'number' && lw.conflicts > 0 ? Math.floor(lw.conflicts) : 0,
                ...(Array.isArray(lw.persons) ? { persons: lw.persons.filter((x): x is string => typeof x === 'string').slice(0, 20) } : {}),
                ...(Array.isArray(lw.conflictIds) ? { conflictIds: lw.conflictIds.filter((x): x is string => typeof x === 'string' && /^X\d{1,9}$/.test(x)).slice(0, 20) } : {}),
                ...(typeof lw.intake === 'string' ? { intake: lw.intake } : {}),
                ...(typeof lw.fingerprint === 'string' ? { fingerprint: lw.fingerprint } : {}),
            };
        }
        if (p.modeSeen === 'agent' || p.modeSeen === 'archive') out.modeSeen = p.modeSeen;
        if (typeof p.modeSince === 'string' && Number.isFinite(Date.parse(p.modeSince))) out.modeSince = p.modeSince;
        if (p.modeNoticed === 'agent' || p.modeNoticed === 'archive') out.modeNoticed = p.modeNoticed;
        if (p.offerSeen === true) out.offerSeen = true;
        if (typeof p.writtenSeen === 'string' && p.writtenSeen.length <= 120) out.writtenSeen = p.writtenSeen;
        if (typeof p.edits === 'number' && p.edits > 0) out.edits = Math.min(Math.floor(p.edits), 99999);
        if (typeof p.unsentSince === 'string' && Number.isFinite(Date.parse(p.unsentSince))) out.unsentSince = p.unsentSince;
        if (Array.isArray(p.toldRefused)) out.toldRefused = p.toldRefused.filter((r): r is string => typeof r === 'string').slice(-10);
        const held = heldConflictsFrom(p.held);
        if (held) out.held = held;
        const lc = p.lastCopy as Record<string, unknown> | undefined;
        if (lc && typeof lc.intake === 'string' && lc.intake.length <= 80 && typeof lc.base === 'string') {
            out.lastCopy = { intake: lc.intake, base: lc.base,
                ...(typeof lc.version === 'string' && lc.version && lc.version.length <= 40 ? { version: lc.version } : {}) };
        }
        const ls = p.leftSend as Record<string, unknown> | undefined;
        if (ls && typeof ls.fingerprint === 'string' && ls.fingerprint.length <= 80 && typeof ls.at === 'string' && Number.isFinite(Date.parse(ls.at))) {
            out.leftSend = { fingerprint: ls.fingerprint, at: ls.at, head: typeof ls.head === 'string' ? ls.head.slice(0, 80) : '',
                ...(ls.ownBase === true ? { ownBase: true as const } : {}), ...(ls.titles === true ? { titles: true as const } : {}),
                ...(typeof ls.version === 'string' && ls.version && ls.version.length <= 40 ? { version: ls.version } : {}) };
        }
        if (Array.isArray(p.resent)) out.resent = p.resent.filter((r): r is string => typeof r === 'string' && r.length <= 80).slice(-30);
        const lb = p.loadBackup as Record<string, unknown> | undefined;
        if (lb && typeof lb.id === 'string' && lb.id.length <= 80 && typeof lb.at === 'string' && Number.isFinite(Date.parse(lb.at))
            && typeof lb.fingerprint === 'string') {
            const b = lb.before as Record<string, unknown> | undefined;
            const sent = b?.sent as ResearchSend | undefined;
            const before: ResearchLinkBefore | undefined = b && typeof b.head === 'string' && typeof b.fingerprint === 'string' && typeof b.syncedAt === 'string'
                ? { head: b.head, fingerprint: b.fingerprint, syncedAt: b.syncedAt,
                    ...(sent && typeof sent === 'object' && typeof sent.fingerprint === 'string' && typeof sent.at === 'string' && typeof sent.state === 'string' ? { sent } : {}) }
                : undefined;
            const told = filesToldFrom(lb.told);
            out.loadBackup = { id: lb.id, at: lb.at, fingerprint: lb.fingerprint, ...(before ? { before } : {}), ...(told ? { told } : {}) };
        }
        if (p.firstSendBackup === true) out.firstSendBackup = true;
        if (typeof p.appMediaSent === 'string' && p.appMediaSent && p.appMediaSent.length <= 80) out.appMediaSent = p.appMediaSent;
        const filesTold = filesToldFrom(p.filesTold);
        if (filesTold) out.filesTold = filesTold;
        const filesLeft = filesLeftFrom(p.filesLeft);
        if (filesLeft) out.filesLeft = filesLeft;
        const mb = p.mediaBase as Record<string, unknown> | undefined;
        if (mb && typeof mb.research === 'string' && mb.research && mb.research.length <= 80 && Array.isArray(mb.keys)) {
            out.mediaBase = { research: mb.research, keys: mb.keys.filter((k): k is string => typeof k === 'string' && /^[0-9a-z]{1,8}\.[0-9a-z]{1,8}$/.test(k)).slice(0, 20000) };
        }
        if (typeof p.mediaMissed === 'string' && p.mediaMissed && p.mediaMissed.length <= 80) out.mediaMissed = p.mediaMissed;
        if (p.modeAsked === true) out.modeAsked = true;
        if (typeof p.manualWrites === 'number' && p.manualWrites > 0) out.manualWrites = Math.min(Math.floor(p.manualWrites), 9999);
        if (p.skipPreview === true) out.skipPreview = true;
        if (p.placesOffer === 'armed' || p.placesOffer === 'done') out.placesOffer = p.placesOffer;
        const cs = storedConflictSentFrom(p.conflictSent);
        if (cs.length) out.conflictSent = cs;
        const sc = p.settledConflicts as Record<string, unknown> | undefined;
        if (sc && typeof sc.base === 'string' && Array.isArray(sc.ids)) {
            const refs = (v: unknown[]): string[] => v.filter((x): x is string => typeof x === 'string' && /^X\d{1,9}$/.test(x)).slice(-200);
            const gone = Array.isArray(sc.gone) ? refs(sc.gone) : [];
            out.settledConflicts = { base: sc.base, ids: refs(sc.ids), ...(gone.length ? { gone } : {}) };
        }
        const sort = sortRememberedFrom(p.materialSort);
        if (sort) out.materialSort = sort;
        const closed = sortClosedFrom(p.sortClosed);
        if (closed) out.sortClosed = closed;
        const left = sortLeftFrom(p.sortLeft);
        if (Object.keys(left).length) out.sortLeft = left;
        const noSort = sortNoSortFrom(p.noSort);
        if (Object.keys(noSort).length) out.noSort = noSort;
        if (Array.isArray(p.removedAsk)) {
            const asks = p.removedAsk.slice(0, 20).map(removedAskFrom).filter((a): a is ResearchRemovedAsk => !!a);
            if (asks.length) out.removedAsk = asks;
        }
        const ats = p.agentTasksSeen as Record<string, unknown> | undefined;
        if (ats && typeof ats === 'object') {
            const ids = (v: unknown): string[] => Array.isArray(v)
                ? v.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(x)).slice(-50) : [];
            out.agentTasksSeen = { open: ids(ats.open), told: ids(ats.told) };
        }
        const nw = p.notWritten as Record<string, unknown> | undefined;
        if (nw && typeof nw.at === 'string' && typeof nw.fingerprint === 'string' && Array.isArray(nw.items)) {
            out.notWritten = {
                at: nw.at, fingerprint: nw.fingerprint,
                written: typeof nw.written === 'number' && nw.written >= 0 ? Math.floor(nw.written) : 0,
                items: nw.items.slice(0, 50).map(i => i as Record<string, unknown>).filter(i => !!i && typeof i === 'object')
                    .map(i => ({ person: typeof i.person === 'string' ? i.person.slice(0, 12) : '', fact: typeof i.fact === 'string' ? i.fact.slice(0, 8) : '',
                        why: typeof i.why === 'string' ? i.why.slice(0, 12) : '',
                        ...(typeof i.kind === 'string' && /^[a-z][a-zA-Z.-]{0,39}$/.test(i.kind) ? { kind: i.kind } : {}),
                        ...(typeof i.name === 'string' && i.name ? { name: i.name.slice(0, 120) } : {}),
                        ...(typeof i.family === 'string' && /^F\d{1,9}$/.test(i.family) ? { family: i.family } : {}),
                        ...(typeof i.source === 'string' && /^(S\d{1,9}|@[A-Za-z0-9_-]{1,20}@)$/.test(i.source) ? { source: i.source } : {}),
                        ...(typeof i.sourceId === 'string' && i.sourceId ? { sourceId: i.sourceId.slice(0, 80) } : {}),
                        ...(typeof i.place === 'string' && i.place.trim() ? { place: i.place.slice(0, 200) } : {}),
                        ...(typeof i.removedBy === 'string' && /^I\d{1,9}$/.test(i.removedBy) ? { removedBy: i.removedBy } : {}),
                        ...(typeof i.code === 'string' && /^[A-Za-z][A-Za-z0-9.-]{0,47}$/.test(i.code) ? { code: i.code } : {}),
                        ...(storedParams(i.params) ? { params: storedParams(i.params)! } : {}),
                        ...storedCites(i.cites, i.citeIds),
                        ...(i.skipped === true ? { skipped: true as const } : {}),
                        ...storedEither(i.either) })),
                unexplained: typeof nw.unexplained === 'number' && nw.unexplained > 0 ? Math.floor(nw.unexplained) : 0,
                ...(nw.seen === true ? { seen: true as const } : {}),
                ...(nw.previewed === true ? { previewed: true as const } : {}),
                ...(nw.codes === true ? { codes: true as const } : {}),
            };
        }
        const said = deletedSaidFrom(p.deletedSaid);
        if (said) out.deletedSaid = said;
        const deleted = deletedThingsFrom(p.deletedSent);
        if (deleted) out.deletedSent = deleted;
        return out;
    } catch {
        return {};
    }
}

/** filesTold as stored, checked; none = undefined. */
function filesToldFrom(value: unknown): FilesTold | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const told = Object.entries(value as Record<string, unknown>)
        .filter((e): e is [string, boolean | string] => e[0].length <= FILES_TOLD_KEY_MAX
            && (typeof e[1] === 'boolean' || (typeof e[1] === 'string' && !!e[1] && e[1].length <= FILES_TOLD_VALUE_MAX))).slice(-FILES_TOLD_MAX);
    return told.length ? Object.fromEntries(told) : undefined;
}

/** filesLeft as stored, checked; none = undefined. */
function filesLeftFrom(value: unknown): FilesLeft | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const left = Object.entries(value as Record<string, unknown>)
        .filter((e): e is [string, ToldHow] => e[0].length <= FILES_TOLD_KEY_MAX && (e[1] === 'add' || e[1] === 'edit' || e[1] === 'off')).slice(-FILES_TOLD_MAX);
    return left.length ? Object.fromEntries(left) : undefined;
}

/** Change part of it (undefined removes a field). */
export function patchResearchAutoState(treeId: string, patch: Partial<ResearchAutoState>): void {
    try {
        const next: Record<string, unknown> = { ...researchAutoState(treeId), ...patch };
        for (const [k, v] of Object.entries(patch)) if (v === undefined) delete next[k];
        localStorage.setItem(AUTO_KEY + treeId, JSON.stringify(next));
    } catch { /* no storage: the notices may show again */ }
}

/** "Changes now go to the research by themselves" was shown once on this install. */
export function researchAutoIntroSeen(): boolean {
    try { return localStorage.getItem(INTRO_KEY) === '1'; } catch { return true; }
}

export function noteResearchAutoIntroSeen(): void {
    try { localStorage.setItem(INTRO_KEY, '1'); } catch { /* shown again next time */ }
}

// ==================== "EXPORT ALL" REMINDER (this browser) ====================

const LAST_EXPORT_ALL_KEY = 'strom-last-export-all';
const EXPORT_REMINDER_KEY = 'strom-export-reminder';
/** Not backed up: the last "Export all" is this old (or there was none). A click on the reminder rests it as long. */
export const EXPORT_REMINDER_MS = 21 * 24 * 60 * 60 * 1000;

/** When every tree was last exported in full ("Export all"), or null. */
export function lastExportAll(): string | null {
    try {
        const v = localStorage.getItem(LAST_EXPORT_ALL_KEY);
        return v && Number.isFinite(Date.parse(v)) ? v : null;
    } catch { return null; }
}

/** A full "Export all" went out: the date moves, the reminder rests. */
export function noteExportAll(now = Date.now()): void {
    try {
        localStorage.setItem(LAST_EXPORT_ALL_KEY, new Date(now).toISOString());
        localStorage.removeItem(EXPORT_REMINDER_KEY);
    } catch { /* not remembered: reminded again */ }
}

/** The local calendar day of a moment ("2026-10-08"): the reminder comes at most once in one. */
function localDay(now: number): string {
    const d = new Date(now);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function reminderState(): { day: string; restUntil: number } {
    try {
        const p = JSON.parse(localStorage.getItem(EXPORT_REMINDER_KEY) ?? '{}') as { day?: unknown; restUntil?: unknown };
        return { day: typeof p.day === 'string' ? p.day : '', restUntil: typeof p.restUntil === 'number' ? p.restUntil : 0 };
    } catch { return { day: '', restUntil: 0 }; }
}

/**
 * Is the "Export all" reminder due in a menu now: not backed up (21 days
 * since the last export of all trees, or never), not resting after a click,
 * and not shown yet today (the first menu opening of a day shows it).
 */
export function exportReminderDue(now = Date.now()): boolean {
    const last = lastExportAll();
    if (last && now - Date.parse(last) < EXPORT_REMINDER_MS) return false;
    const st = reminderState();
    return now >= st.restUntil && st.day !== localDay(now);
}

/** A menu showed it: not again today. `rest` (a click on it): quiet for 21 days. */
export function noteExportReminderShown(rest = false, now = Date.now()): void {
    const st = reminderState();
    const next = rest ? { day: localDay(now), restUntil: now + EXPORT_REMINDER_MS } : { day: localDay(now), restUntil: st.restUntil };
    try { localStorage.setItem(EXPORT_REMINDER_KEY, JSON.stringify(next)); } catch { /* shown again */ }
}
