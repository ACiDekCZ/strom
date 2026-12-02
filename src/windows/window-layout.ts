/**
 * The remembered windows of each tree (spec 162 §1, Milan's word of 2 Dec 2026:
 * "remember this window as it is"): a satellite's ⧉ "Remember this window"
 * keeps its kind (a view, the Research overview, one of its sections), where
 * it stands, its size and its screen (only with the Window Management
 * permission) for the tree it shows. Nothing is kept by itself: a window moved
 * after it was remembered is kept where it was remembered, until it is
 * remembered again. One remembered window per kind and section; remembering
 * it again replaces it.
 *
 * What it is for: the main window opens a remembered kind there (⧉, any time),
 * offers the remembered windows that do not run after its start (the restore
 * bar, window-restore.ts) and opens the remembered sections with the Research
 * overview. The window's content (its view's state, the Table's filters) is
 * not kept (K1.3): it comes from the main window as from ⧉.
 *
 * One record for this browser (`localStorage`), by tree (K1.6), at most
 * MAX_LAYOUT_TREES trees (the oldest write goes). An unknown version or broken
 * JSON reads as no layout (nothing is deleted; the next write replaces it).
 * The exported file and a device never read or write it (canOpenWindows).
 */

import type { WindowBounds } from './window-bus.js';
import { overviewSectionKey, type OverviewSectionKey, type SatelliteKind } from './window-role.js';

/** localStorage: the remembered windows of each tree. */
export const LAYOUT_KEY = 'strom-window-layout';
/** At most this many trees keep remembered windows (the one written longest ago goes). */
export const MAX_LAYOUT_TREES = 20;
/** At most this many names in a list of windows, then "+ N". */
export const LAYOUT_LIST_NAMES = 3;

const KINDS: readonly SatelliteKind[] = ['family', 'descendants', 'timeline', 'fan', 'map', 'table', 'overview'];

/** The screen a window stood on (only with the Window Management permission, §3). */
export interface LayoutScreen {
    label: string;
    left: number;
    top: number;
    width: number;
    height: number;
}

/** One remembered window. */
export interface LayoutWindow {
    kind: SatelliteKind;
    /** A window of one overview section (spec 161). */
    section?: OverviewSectionKey;
    /** The window's outer box (screenX/Y, outerWidth/Height) in the whole desktop's coordinates. */
    bounds: WindowBounds;
    /** Its content's size (innerWidth/Height): what `window.open` takes as width and height. */
    inner?: { width: number; height: number };
    screen?: LayoutScreen;
    /**
     * Closed while the main window ran on ("back in the main window", Milan's word of 2 Dec 2026): not
     * offered after the start; its place, size and screen stay for ⧉, and opened again it is offered again.
     */
    inMain?: true;
}

/** A tree's remembered windows. */
export interface WindowLayout {
    v: 1;
    /** The last write. */
    savedAt: number;
    /** In the order they were remembered. */
    windows: LayoutWindow[];
}

interface StoredLayouts {
    v: 1;
    trees: Record<string, WindowLayout>;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function storageOrNull(): StorageLike | null {
    try {
        return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
        return null;
    }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A window's identity in a layout: its kind, a section's window by its section. */
export function layoutKey(kind: SatelliteKind, section?: OverviewSectionKey | null): string {
    return kind === 'overview' && section ? `overview:${section}` : kind;
}

function readBox(v: unknown, min = 100): WindowBounds | null {
    if (!v || typeof v !== 'object') return null;
    const b = v as Record<string, unknown>;
    if (!isNum(b.left) || !isNum(b.top) || !isNum(b.width) || !isNum(b.height)) return null;
    if (b.width < min || b.height < min) return null;
    return { left: Math.round(b.left), top: Math.round(b.top), width: Math.round(b.width), height: Math.round(b.height) };
}

/** A remembered window as read (null: not one). */
export function readLayoutWindow(v: unknown): LayoutWindow | null {
    if (!v || typeof v !== 'object') return null;
    const w = v as Record<string, unknown>;
    const kind = KINDS.find(k => k === w.kind);
    const bounds = readBox(w.bounds);
    if (!kind || !bounds) return null;
    const out: LayoutWindow = { kind, bounds };
    if (kind === 'overview') {
        const section = overviewSectionKey(w.section);
        if (section) out.section = section;
    }
    const inner = w.inner && typeof w.inner === 'object' ? w.inner as Record<string, unknown> : null;
    if (inner && isNum(inner.width) && isNum(inner.height) && inner.width >= 100 && inner.height >= 100) {
        out.inner = { width: Math.round(inner.width), height: Math.round(inner.height) };
    }
    const scr = w.screen && typeof w.screen === 'object' ? w.screen as Record<string, unknown> : null;
    const box = scr ? readBox(scr, 1) : null;
    if (scr && box) out.screen = { label: typeof scr.label === 'string' ? scr.label : '', ...box };
    if (w.inMain === true) out.inMain = true;
    return out;
}

function readLayoutValue(v: unknown): WindowLayout | null {
    if (!v || typeof v !== 'object') return null;
    const l = v as Record<string, unknown>;
    if (l.v !== 1 || !Array.isArray(l.windows)) return null;
    const seen = new Set<string>();
    const windows: LayoutWindow[] = [];
    for (const raw of l.windows) {
        const w = readLayoutWindow(raw);
        if (!w) continue;
        const key = layoutKey(w.kind, w.section);
        if (seen.has(key)) continue;
        seen.add(key);
        windows.push(w);
    }
    return { v: 1, savedAt: isNum(l.savedAt) ? l.savedAt : 0, windows };
}

function readAll(storage: StorageLike | null): StoredLayouts {
    try {
        const raw = storage?.getItem(LAYOUT_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : null;
        if (!parsed || typeof parsed !== 'object') return { v: 1, trees: {} };
        const p = parsed as Record<string, unknown>;
        if (p.v !== 1 || !p.trees || typeof p.trees !== 'object') return { v: 1, trees: {} };
        const trees: Record<string, WindowLayout> = {};
        for (const [id, v] of Object.entries(p.trees as Record<string, unknown>)) {
            const l = readLayoutValue(v);
            if (l) trees[id] = l;
        }
        return { v: 1, trees };
    } catch {
        return { v: 1, trees: {} };
    }
}

function writeAll(all: StoredLayouts, storage: StorageLike | null): void {
    if (!storage) return;
    const ids = Object.keys(all.trees);
    if (ids.length > MAX_LAYOUT_TREES) {
        ids.sort((a, b) => all.trees[a].savedAt - all.trees[b].savedAt);
        for (const id of ids.slice(0, ids.length - MAX_LAYOUT_TREES)) delete all.trees[id];
    }
    try { storage.setItem(LAYOUT_KEY, JSON.stringify(all)); } catch { /* not kept */ }
}

/** The tree's remembered windows (null: none). */
export function readLayout(treeId: string | null, storage: StorageLike | null = storageOrNull()): WindowLayout | null {
    if (!treeId) return null;
    const l = readAll(storage).trees[treeId];
    return l && l.windows.length > 0 ? l : null;
}

/** The tree's layout written whole (an empty one removes the tree's record). */
export function writeLayout(treeId: string, layout: WindowLayout | null, storage: StorageLike | null = storageOrNull(), now = Date.now()): void {
    const all = readAll(storage);
    if (!layout || layout.windows.length === 0) delete all.trees[treeId];
    else all.trees[treeId] = { v: 1, savedAt: now, windows: layout.windows.map(w => ({ ...w })) };
    writeAll(all, storage);
}

/** The remembered window of this kind (and section) of the tree, or null. */
export function rememberedWindow(
    treeId: string | null, kind: SatelliteKind, section?: OverviewSectionKey | null, storage: StorageLike | null = storageOrNull(),
): LayoutWindow | null {
    const key = layoutKey(kind, section);
    return readLayout(treeId, storage)?.windows.find(w => layoutKey(w.kind, w.section) === key) ?? null;
}

/** The keys of the tree's remembered windows (layoutKey). */
export function rememberedKeys(treeId: string | null, storage: StorageLike | null = storageOrNull()): string[] {
    return readLayout(treeId, storage)?.windows.map(w => layoutKey(w.kind, w.section)) ?? [];
}

/** "Remember this window" (again): kept as it is now; one of the same kind and section is replaced in its place. */
export function rememberWindow(treeId: string, win: LayoutWindow, storage: StorageLike | null = storageOrNull(), now = Date.now()): void {
    const read = readLayoutWindow(win);
    if (!read) return;
    const prev = readLayout(treeId, storage);
    const windows = prev ? [...prev.windows] : [];
    const key = layoutKey(read.kind, read.section);
    const at = windows.findIndex(w => layoutKey(w.kind, w.section) === key);
    if (at >= 0) windows[at] = read;
    else windows.push(read);
    writeLayout(treeId, { v: 1, savedAt: now, windows }, storage, now);
}

/**
 * The remembered window back in the main window (`inMain`) or out again: its place stays. True when it changed
 * (not remembered, or already so: false).
 */
export function setWindowInMain(
    treeId: string, kind: SatelliteKind, section: OverviewSectionKey | null, inMain: boolean,
    storage: StorageLike | null = storageOrNull(), now = Date.now(),
): boolean {
    const prev = readLayout(treeId, storage);
    if (!prev) return false;
    const key = layoutKey(kind, section);
    const at = prev.windows.findIndex(w => layoutKey(w.kind, w.section) === key);
    if (at < 0 || (prev.windows[at].inMain === true) === inMain) return false;
    const windows = [...prev.windows];
    const { inMain: _was, ...rest } = windows[at];
    windows[at] = inMain ? { ...rest, inMain: true } : rest;
    writeLayout(treeId, { v: 1, savedAt: now, windows }, storage, now);
    return true;
}

/** "Forget this window": true when it was remembered. */
export function forgetWindow(
    treeId: string, kind: SatelliteKind, section?: OverviewSectionKey | null, storage: StorageLike | null = storageOrNull(), now = Date.now(),
): boolean {
    const prev = readLayout(treeId, storage);
    if (!prev) return false;
    const key = layoutKey(kind, section);
    const windows = prev.windows.filter(w => layoutKey(w.kind, w.section) !== key);
    if (windows.length === prev.windows.length) return false;
    writeLayout(treeId, { v: 1, savedAt: now, windows }, storage, now);
    return true;
}

/** "Forget the layout" (§2): every remembered window of the tree goes; the layout gone is given back (for Undo). */
export function forgetLayout(treeId: string, storage: StorageLike | null = storageOrNull()): WindowLayout | null {
    const prev = readLayout(treeId, storage);
    if (!prev) return null;
    writeLayout(treeId, null, storage);
    return prev;
}

/** Undo of "Forget the layout": the layout back as it was. */
export function restoreLayout(treeId: string, layout: WindowLayout, storage: StorageLike | null = storageOrNull(), now = Date.now()): void {
    writeLayout(treeId, layout, storage, now);
}

/** What `missingWindows` reads of a running window. */
export interface RunningWindow {
    kind: SatelliteKind;
    section?: OverviewSectionKey;
    treeId?: string | null;
}

/**
 * The layout's windows that do not run now: each running window of the same kind and section takes one away;
 * one back in the main window (`inMain`) is not missing.
 */
export function missingWindows(layout: WindowLayout | null, running: readonly RunningWindow[]): LayoutWindow[] {
    if (!layout) return [];
    const count = new Map<string, number>();
    for (const r of running) {
        const k = layoutKey(r.kind, r.section);
        count.set(k, (count.get(k) ?? 0) + 1);
    }
    const out: LayoutWindow[] = [];
    for (const w of layout.windows) {
        if (w.inMain) continue;
        const k = layoutKey(w.kind, w.section);
        const n = count.get(k) ?? 0;
        if (n > 0) count.set(k, n - 1);
        else out.push(w);
    }
    return out;
}

/** "Table, Map, Now" (at most three names, then "+ N"; `more` gives "+ N"). */
export function layoutListLabel(
    windows: readonly Pick<LayoutWindow, 'kind' | 'section'>[], name: (kind: SatelliteKind, section?: OverviewSectionKey) => string,
    more: (n: number) => string,
): string {
    const names = windows.slice(0, LAYOUT_LIST_NAMES).map(w => name(w.kind, w.section));
    const rest = windows.length - names.length;
    return rest > 0 ? `${names.join(', ')} ${more(rest)}` : names.join(', ');
}
