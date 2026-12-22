/**
 * The main window's window controls (spec 079 §1, §4; every view but the book):
 *
 * - ⧉ after the view tabs (`#view-window-btn`): its menu opens a view in a
 *   new window; with satellites open it is the indicator ("⧉ 2 more
 *   windows", below 1280 px the number alone) and its menu lists them first
 *   (Bring to front, ×, Close all; from 5 windows an amber note);
 * - every tab of the view tabs (and of the bottom bar at a tablet's width):
 *   Ctrl/Cmd+click and the middle button open its view in a new window, a
 *   right click (Shift+F10, the Menu key) offers it in a small menu; this
 *   window keeps its view;
 * - a window the browser blocked: a toast with "Try again" (10 s); the
 *   sixth window and every further one: a toast that windows need memory.
 *
 * Shown only where windows are offered (window-open.ts): nothing on a phone,
 * a tablet's system (Android, iOS, iPadOS) or in an exported file.
 */

import { UI } from '../ui.js';
import { strings } from '../strings.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import type { WindowRegistry, WindowEntry } from './window-registry.js';
import { windowStartState, withWindowSelection } from './window-start.js';
import { focusOverviewWindow, overviewInWindow } from './overview-window.js';
import type { OverviewSectionKey, SatelliteKind } from './window-role.js';
import { overviewSectionLabel } from '../ui/live-section-edit.js';
import {
    canOpenWindows, onWindowOfferChange, openInNewWindow, setViewModeCheck, setWindowControlsRefresher, setWindowOpener,
} from './window-open.js';
import { putToast } from '../ui/toast.js';
import { onResearchOverviewOpened } from '../ui/research-overview-ui.js';
import { forgetLayout, layoutListLabel, readLayout, restoreLayout } from './window-layout.js';
import { WindowRestore } from './window-restore.js';
import { askScreens, watchScreens } from './window-screens.js';
import { openWithScreenAsk } from './window-screen-ask.js';

/** From this many satellites the menu warns about memory (§4 "Many windows"). */
export const MANY_WINDOWS = 5;
/** Below this width the indicator shows the number alone (§4, 4c). */
export const INDICATOR_TEXT_MIN_WIDTH = 1280;
/** The blocked window's toast stands this long: it is a how-to (4d). */
export const BLOCKED_TOAST_MS = 10000;
/** The many-windows toast after an opening (4e). */
export const MANY_TOAST_MS = 6000;

/** The views that open in a window, in the order of the view tabs (not the book: it is not a view of its own). */
export const WINDOW_VIEWS: readonly SatelliteKind[] = ['family', 'descendants', 'timeline', 'fan', 'map', 'table'];

let registry: WindowRegistry | null = null;
/** The remembered windows' restore (spec 162; null before initWindowControls). */
let restore: WindowRestore | null = null;
/** The restore opens a window now (not "another way": its bar stays). */
let restoring = false;
let menu: HTMLElement | null = null;
let ctxMenu: { el: HTMLElement; anchor: HTMLElement } | null = null;
/** Windows whose "Bring to front" the browser did not honour (said under their row while the menu is open). */
const focusFailed = new Set<string>();

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
}

/** A view's (or the research overview's, or one of its sections': spec 161 §4) name. */
export function windowKindLabel(kind: SatelliteKind, section?: OverviewSectionKey | null): string {
    if (kind === 'overview') return section ? overviewSectionLabel(section) : strings.live.overviewTitle;
    return strings.viewModeSwitch[kind];
}

function treeNameOf(entry: WindowEntry): string {
    if (!entry.treeId) return '';
    return TreeManager.getTrees().find(t => t.id === entry.treeId)?.name ?? '';
}

function isMac(): boolean {
    return UI.isMacPlatform();
}

// ---- opening ----

/**
 * Open a satellite window (from a click's handler only). Blocked by the
 * browser: the toast with "Try again" (a new click, a new permission). A
 * remembered window whose screen needs the permission not asked yet: the
 * sentence and the browser's question first (spec 162 K1.3); refused: on this
 * screen, said with where it is allowed.
 */
function openWindow(kind: SatelliteKind, initial?: unknown, section?: OverviewSectionKey | null): void {
    if (!registry) return;
    const reg = registry;
    // The Table's own state comes in; the window's selection and map scope go beside it (spec 098 §7).
    const start = initial !== undefined ? withWindowSelection(kind, initial) : windowStartState(kind);
    let before = reg.size;
    openWithScreenAsk({
        toast: putToast,
        ask: askScreens,
        where: () => reg.rememberedWhere(kind, section ?? null),
        open: () => {
            before = reg.size;
            return reg.openSatellite(kind, start, section);
        },
        blocked: () => {
            UI.showToast(strings.win.blocked, BLOCKED_TOAST_MS, {
                notice: true,
                hold: true,
                kind: 'window-blocked',
                action: { label: strings.win.retry, run: () => { openInNewWindow(kind, start, section); } },
            });
        },
        opened: (said) => {
            if (!said && before >= MANY_WINDOWS) UI.showToast(strings.win.manyWindows(reg.size), MANY_TOAST_MS, { notice: true, kind: 'window-many' });
            // The whole overview in its window: the tree's remembered sections come with it (spec 162).
            if (kind === 'overview' && !section) restore?.openSections();
        },
    });
}

/** The open tree's id as the registry has it. */
function currentTreeId(): string | null {
    return DataManager.getCurrentTreeId?.() ?? null;
}

/** The restore's side in the main window. */
function makeRestore(reg: WindowRegistry): WindowRestore {
    return new WindowRestore({
        treeId: currentTreeId,
        running: () => reg.list().map(e => ({ kind: e.kind, ...(e.section ? { section: e.section } : {}), treeId: e.treeId })),
        canOverview: () => UI.canOpenResearchOverview(),
        geometry: () => reg.geometryNow(),
        screens: () => reg.screensNow(),
        open: (w, place) => {
            if (!canOpenWindows()) return null;
            if (w.kind === 'overview' && w.section) UI.noteSectionWindowOpening(w.section);
            restoring = true;
            try {
                return reg.openSatellite(w.kind, windowStartState(w.kind), w.section ?? null, place);
            } finally {
                restoring = false;
            }
        },
        label: (k, sec) => windowKindLabel(k, sec),
        toast: (m, ms, opts) => putToast(m, ms, opts),
    });
}

/** The main window's group "Window layout" (spec 162 §2): its windows, "Restore windows (N)", "Forget the layout". */
function layoutSection(): HTMLElement | null {
    const treeId = currentTreeId();
    const layout = readLayout(treeId);
    if (!treeId || !layout || !registry) return null;
    const reg = registry;
    const W = strings.win;
    const wrap = el('div', 'view-window-layout');
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-labelledby', 'view-window-layout-head');
    const head = el('div', 'view-window-head', W.layoutGroup);
    head.id = 'view-window-layout-head';
    wrap.appendChild(head);
    const sum = layoutListLabel(layout.windows, (k, sec) => windowKindLabel(k, sec), W.restoreMore);
    wrap.appendChild(el('div', 'view-window-layout-sum', W.layoutSummary(sum, layout.windows.length)));
    const missing = restore?.missing(treeId) ?? [];
    if (missing.length) {
        const again = el('button', 'view-window-item');
        again.type = 'button';
        again.setAttribute('role', 'menuitem');
        again.dataset.key = 'layout:restore';
        again.appendChild(el('span', 'view-window-item-label', W.restoreWindows(missing.length)));
        again.addEventListener('click', () => {
            closeMenu(false);
            restore?.restoreFromClick();
        });
        wrap.appendChild(again);
    }
    const forget = el('button', 'view-window-item');
    forget.type = 'button';
    forget.setAttribute('role', 'menuitem');
    forget.dataset.key = 'layout:forget';
    forget.appendChild(el('span', 'view-window-item-label', W.forgetLayout));
    forget.addEventListener('click', () => {
        const old = forgetLayout(treeId);
        restore?.hide();
        reg.layoutChanged();
        closeMenu(true);
        if (!old) return;
        putToast(W.layoutForgotten, BLOCKED_TOAST_MS, {
            kind: 'win-layout-forgotten',
            action: { label: strings.undo.undo, run: () => { restoreLayout(treeId, old); reg.layoutChanged(); } },
        });
    });
    wrap.appendChild(forget);
    wrap.appendChild(el('div', 'view-window-sep'));
    return wrap;
}

// ---- ⧉ and the indicator ----

function windowButton(): HTMLButtonElement | null {
    return document.getElementById('view-window-btn') as HTMLButtonElement | null;
}

/** ⧉ as the window count stands: hidden where windows are not offered, the indicator with satellites. */
function updateButton(): void {
    const wrap = document.getElementById('view-window-wrap');
    const btn = windowButton();
    if (!wrap || !btn) return;
    const offered = canOpenWindows();
    wrap.hidden = !offered;
    if (!offered) {
        closeMenu(false);
        closeCtxMenu(false);
    }
    const n = registry?.size ?? 0;
    const W = strings.win;
    btn.classList.toggle('has-windows', n > 0);
    const count = btn.querySelector<HTMLElement>('.view-window-count');
    if (count) {
        count.hidden = n === 0;
        count.textContent = n === 0 ? '' : window.innerWidth >= INDICATOR_TEXT_MIN_WIDTH ? W.otherWindows(n) : String(n);
    }
    const label = n > 0 ? `${W.openInNewWindow} · ${W.otherWindows(n)}` : W.openInNewWindow;
    btn.setAttribute('aria-label', label);
    btn.title = n > 0 ? W.otherWindows(n) : W.openInNewWindow;
    btn.setAttribute('aria-expanded', menu ? 'true' : 'false');
    updateSegmentTitles();
}

/** The view tabs' tooltips name the shortcut, only where windows are offered (§1). */
function updateSegmentTitles(): void {
    const offered = canOpenWindows();
    for (const kind of WINDOW_VIEWS) {
        const name = windowKindLabel(kind);
        for (const tab of [document.getElementById(`view-mode-${kind}`), document.getElementById(`bb-view-${kind}`)]) {
            if (!tab) continue;
            if (offered) tab.title = isMac() ? strings.win.segmentHintMac(name) : strings.win.segmentHint(name);
            else tab.removeAttribute('title');
        }
    }
}

// ---- the menu ----

function menuItems(root: HTMLElement): HTMLElement[] {
    return [...root.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter(i => !i.hasAttribute('disabled') && i.offsetParent !== null);
}

function moveFocus(root: HTMLElement, e: KeyboardEvent): boolean {
    const items = menuItems(root);
    if (!items.length) return false;
    const at = items.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (e.key === 'ArrowDown') next = at < 0 ? 0 : (at + 1) % items.length;
    else if (e.key === 'ArrowUp') next = at < 0 ? items.length - 1 : (at - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    if (next < 0) return false;
    items[next].focus();
    return true;
}

/** Place a menu under its anchor, kept inside the window; it scrolls inside below the bottom. */
function placeMenu(m: HTMLElement, anchor: HTMLElement, width: number): void {
    const r = anchor.getBoundingClientRect();
    const top = Math.round(r.bottom + 6);
    const left = Math.round(Math.max(8, Math.min(r.left, window.innerWidth - width - 8)));
    m.style.width = `${width}px`;
    m.style.top = `${top}px`;
    m.style.left = `${left}px`;
    m.style.maxHeight = `calc(100vh - ${top}px - 12px)`;
}

function menuWidth(): number {
    return window.innerWidth <= 1100 ? 330 : 350;
}

/** The section "Open windows" (§4): one row per satellite, Close all, the many-windows note. */
function windowsSection(list: WindowEntry[]): HTMLElement {
    const W = strings.win;
    const sec = el('div', 'view-window-list');
    sec.setAttribute('role', 'group');
    const head = el('div', 'view-window-head', W.openWindows);
    head.id = 'view-window-list-head';
    sec.setAttribute('aria-labelledby', head.id);
    sec.appendChild(head);
    if (list.length >= MANY_WINDOWS) sec.appendChild(el('div', 'view-window-many', W.manyWindows(list.length)));
    for (const entry of list) {
        const row = el('div', 'view-window-row');
        row.dataset.windowId = entry.id;
        const line = el('div', 'view-window-line');
        const name = el('span', 'view-window-name');
        const label = windowKindLabel(entry.kind, entry.section);
        const view = el('strong', undefined, label);
        name.appendChild(view);
        const tree = treeNameOf(entry);
        // A section's window (spec 161 §4): "Diary · Research overview · {tree}".
        const rest = entry.section ? (tree ? `${strings.live.overviewTitle} · ${tree}` : strings.live.overviewTitle) : tree;
        if (rest) name.appendChild(el('span', 'view-window-tree', ` · ${rest}`));
        name.title = rest ? `${label} · ${rest}` : label;
        const front = el('button', 'view-window-front', W.bringToFront);
        front.type = 'button';
        front.setAttribute('role', 'menuitem');
        front.setAttribute('aria-label', `${W.bringToFront}: ${name.title}`);
        front.addEventListener('click', () => { void bringToFront(entry.id); });
        const close = el('button', 'view-window-close');
        close.type = 'button';
        close.setAttribute('role', 'menuitem');
        close.setAttribute('aria-label', `${W.closeWindow}: ${name.title}`);
        close.title = W.closeWindow;
        close.innerHTML = '<span aria-hidden="true">×</span>';
        close.addEventListener('click', () => {
            registry?.closeWindow(entry.id);
            focusFailed.delete(entry.id);
        });
        line.append(name, front, close);
        row.appendChild(line);
        if (focusFailed.has(entry.id)) {
            row.classList.add('is-focus-failed');
            const note = el('div', 'view-window-failed', W.focusFailed);
            note.setAttribute('role', 'status');
            row.appendChild(note);
        }
        sec.appendChild(row);
    }
    const foot = el('div', 'view-window-foot');
    const all = el('button', 'view-window-closeall', W.closeAll);
    all.type = 'button';
    all.setAttribute('role', 'menuitem');
    all.addEventListener('click', () => {
        registry?.closeAll();
        focusFailed.clear();
        // The list is gone: the keyboard goes on in the menu's views.
        if (menu) menuItems(menu)[0]?.focus();
    });
    foot.appendChild(all);
    sec.appendChild(foot);
    sec.appendChild(el('div', 'view-window-sep'));
    return sec;
}

async function bringToFront(id: string): Promise<void> {
    if (!registry) return;
    focusFailed.delete(id);
    const ok = await registry.focusWindow(id);
    if (ok) {
        focusFailed.delete(id);
        closeMenu(false);
        return;
    }
    focusFailed.add(id);
    renderMenu();
}

/** The menu's content as the windows stand; the focus stays on the item it was on. */
function renderMenu(): void {
    if (!menu || !registry) return;
    const W = strings.win;
    const focusedKey = (document.activeElement as HTMLElement | null)?.closest('[data-key]')?.getAttribute('data-key') ?? null;
    menu.innerHTML = '';
    const list = registry.list();
    if (list.length) menu.appendChild(windowsSection(list));
    const layout = layoutSection();
    if (layout) menu.appendChild(layout);
    const head = el('div', 'view-window-head', W.openInNewWindow);
    menu.appendChild(head);
    const current = TreeRenderer.getViewMode();
    for (const kind of WINDOW_VIEWS) {
        const item = el('button', 'view-window-item');
        item.type = 'button';
        item.setAttribute('role', 'menuitem');
        item.dataset.view = kind;
        item.dataset.key = `view:${kind}`;
        item.appendChild(el('span', 'view-window-item-label', windowKindLabel(kind)));
        if (kind === current) item.appendChild(el('span', 'view-window-item-note', W.thisView));
        item.addEventListener('click', () => {
            closeMenu(false);
            openInNewWindow(kind);
        });
        menu.appendChild(item);
    }
    // The Research overview (K3): only for a tree with a research; open already, its window comes to the front (6g).
    if (UI.canOpenResearchOverview()) {
        menu.appendChild(el('div', 'view-window-sep'));
        const item = el('button', 'view-window-item');
        item.type = 'button';
        item.setAttribute('role', 'menuitem');
        item.dataset.view = 'overview';
        item.dataset.key = 'view:overview';
        item.appendChild(el('span', 'view-window-item-label', windowKindLabel('overview')));
        if (overviewInWindow()) item.title = W.overviewInWindow;
        item.addEventListener('click', () => {
            closeMenu(false);
            if (overviewInWindow()) focusOverviewWindow();
            else openInNewWindow('overview');
        });
        menu.appendChild(item);
    }
    // Keys of the rows' buttons, to give the focus back after a redraw.
    menu.querySelectorAll<HTMLElement>('.view-window-row').forEach(row => {
        const id = row.dataset.windowId;
        row.querySelector('.view-window-front')?.setAttribute('data-key', `front:${id}`);
        row.querySelector('.view-window-close')?.setAttribute('data-key', `close:${id}`);
    });
    menu.querySelector('.view-window-closeall')?.setAttribute('data-key', 'closeall');
    if (focusedKey) {
        const again = menu.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusedKey)}"]`);
        (again ?? menuItems(menu)[0])?.focus();
    }
    const btn = windowButton();
    if (btn) placeMenu(menu, btn, menuWidth());
}

function onMenuKey(e: KeyboardEvent): void {
    if (!menu) return;
    if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
        return;
    }
    if (e.key === 'Tab') {
        closeMenu(false);
        return;
    }
    if (moveFocus(menu, e)) e.preventDefault();
}

function onOutside(e: Event): void {
    const t = e.target as Node | null;
    if (menu && t && !menu.contains(t) && !windowButton()?.contains(t)) closeMenu(false);
    if (ctxMenu && t && !ctxMenu.el.contains(t)) closeCtxMenu(false);
}

function onViewportChange(): void {
    closeMenu(false);
    closeCtxMenu(false);
}

function openMenu(): void {
    const btn = windowButton();
    if (!btn || !canOpenWindows()) return;
    closeCtxMenu(false);
    UI.closeAllMenusExcept('sheet');
    menu = el('div', 'view-window-menu');
    menu.id = 'view-window-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', strings.win.openInNewWindow);
    menu.addEventListener('keydown', onMenuKey);
    document.body.appendChild(menu);
    btn.setAttribute('aria-expanded', 'true');
    btn.classList.add('is-open');
    renderMenu();
    menuItems(menu)[0]?.focus();
    document.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('resize', onViewportChange);
}

function closeMenu(returnFocus: boolean): void {
    if (!menu) return;
    menu.remove();
    menu = null;
    focusFailed.clear();
    const btn = windowButton();
    btn?.setAttribute('aria-expanded', 'false');
    btn?.classList.remove('is-open');
    if (!ctxMenu) {
        document.removeEventListener('pointerdown', onOutside, true);
        window.removeEventListener('resize', onViewportChange);
    }
    if (returnFocus) btn?.focus();
}

function toggleMenu(): void {
    if (menu) closeMenu(false);
    else openMenu();
}

// ---- the view tabs: Ctrl/Cmd+click, the middle button, the small menu ----

function openCtxMenu(tab: HTMLElement, kind: SatelliteKind): void {
    closeMenu(false);
    closeCtxMenu(false);
    const m = el('div', 'view-window-menu view-window-ctx');
    m.setAttribute('role', 'menu');
    m.setAttribute('aria-label', windowKindLabel(kind));
    const item = el('button', 'view-window-item');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.dataset.view = kind;
    item.innerHTML = '<span class="view-window-item-icon" aria-hidden="true">⧉</span>';
    item.appendChild(el('span', 'view-window-item-label', strings.win.viewInNewWindow(windowKindLabel(kind))));
    item.addEventListener('click', () => {
        closeCtxMenu(true);
        openInNewWindow(kind);
    });
    m.appendChild(item);
    m.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeCtxMenu(true);
        } else if (e.key === 'Tab') {
            closeCtxMenu(false);
        } else if (moveFocus(m, e)) {
            e.preventDefault();
        }
    });
    document.body.appendChild(m);
    placeMenu(m, tab, 260);
    m.style.maxHeight = '';
    // A tab of the bottom bar: the menu stands above it.
    const r = tab.getBoundingClientRect();
    if (r.bottom + 6 + m.offsetHeight > window.innerHeight - 8) m.style.top = `${Math.max(8, Math.round(r.top - 6 - m.offsetHeight))}px`;
    tab.classList.add('is-window-ctx');
    ctxMenu = { el: m, anchor: tab };
    item.focus();
    document.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('resize', onViewportChange);
}

function closeCtxMenu(returnFocus: boolean): void {
    if (!ctxMenu) return;
    const { el: m, anchor } = ctxMenu;
    ctxMenu = null;
    m.remove();
    anchor.classList.remove('is-window-ctx');
    if (!menu) {
        document.removeEventListener('pointerdown', onOutside, true);
        window.removeEventListener('resize', onViewportChange);
    }
    if (returnFocus) anchor.focus();
}

/** The view tab (of the view tabs or the bottom bar; not More) of a view that opens in a window, or null. */
export function windowTabOf(target: EventTarget | null): { tab: HTMLElement; kind: SatelliteKind } | null {
    const tab = (target as Element | null)?.closest?.<HTMLElement>('#view-mode-segment > button, #bottom-bar > button[id^="bb-view-"]') ?? null;
    if (!tab) return null;
    const kind = tab.id.replace(/^(view-mode|bb-view)-/, '') as SatelliteKind;
    return WINDOW_VIEWS.includes(kind) ? { tab, kind } : null;
}

function wireSegment(): void {
    for (const id of ['view-mode-segment', 'bottom-bar']) {
        const seg = document.getElementById(id);
        if (seg) wireTabs(seg);
    }
}

function wireTabs(seg: HTMLElement): void {
    // Capture: before the tab's own click switches this window's view.
    seg.addEventListener('click', (e) => {
        if (!(e.ctrlKey || e.metaKey) || !canOpenWindows()) return;
        const hit = windowTabOf(e.target);
        if (!hit) return;
        e.preventDefault();
        e.stopPropagation();
        openInNewWindow(hit.kind);
    }, true);
    // The middle button: no autoscroll, then the window.
    seg.addEventListener('mousedown', (e) => {
        if (e.button === 1 && canOpenWindows() && windowTabOf(e.target)) e.preventDefault();
    });
    seg.addEventListener('auxclick', (e) => {
        if (e.button !== 1 || !canOpenWindows()) return;
        const hit = windowTabOf(e.target);
        if (!hit) return;
        e.preventDefault();
        openInNewWindow(hit.kind);
    });
    seg.addEventListener('contextmenu', (e) => {
        if (!canOpenWindows()) return;
        const hit = windowTabOf(e.target);
        if (!hit) return;
        e.preventDefault();
        openCtxMenu(hit.tab, hit.kind);
    });
    seg.addEventListener('keydown', (e) => {
        if (!((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') || !canOpenWindows()) return;
        const hit = windowTabOf(e.target);
        if (!hit) return;
        e.preventDefault();
        openCtxMenu(hit.tab, hit.kind);
    });
}

// ---- start ----

function refresh(): void {
    updateButton();
    UI.syncTableWindowButton();
    if (menu) renderMenu();
}

/** The main window's controls of its windows (after the registry started). */
export function initWindowControls(reg: WindowRegistry): void {
    registry = reg;
    setViewModeCheck(() => DataManager.isViewMode());
    setWindowOpener(openWindow);
    const btn = windowButton();
    if (btn) {
        btn.addEventListener('click', () => toggleMenu());
        btn.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown' && !menu) {
                e.preventDefault();
                openMenu();
            }
        });
    }
    wireSegment();
    restore = makeRestore(reg);
    let size = reg.size;
    reg.onChange(() => {
        // A window gone: its failed focus is no longer said.
        const ids = new Set(reg.list().map(w => w.id));
        for (const id of [...focusFailed]) if (!ids.has(id)) focusFailed.delete(id);
        // A window opened another way (⧉, Ctrl/⌘+click, a satellite's ⧉): the restore bar goes (D4).
        if (reg.size > size && !restoring) restore?.otherOpened();
        size = reg.size;
        refresh();
    });
    reg.onLayoutChange(() => { if (menu) renderMenu(); });
    // The remembered windows after the start and after a switch of the tree (spec 162 §1).
    let restoreTree = currentTreeId();
    if (canOpenWindows()) {
        void watchScreens();
        restore.start();
    }
    // Every other tree says both data-changed and tree-switched, the open one read again only the first: the tree's id decides.
    const treeMaybeSwitched = (): void => {
        const now = currentTreeId();
        if (now === restoreTree) return;
        restoreTree = now;
        if (canOpenWindows()) restore?.start();
    };
    window.addEventListener('strom:tree-switched', treeMaybeSwitched);
    window.addEventListener('strom:data-changed', treeMaybeSwitched);
    onResearchOverviewOpened(() => { if (canOpenWindows()) restore?.openSections(); });
    onWindowOfferChange(refresh);
    // The indicator's words or number follow the width (1280 px).
    let wide = window.innerWidth >= INDICATOR_TEXT_MIN_WIDTH;
    window.addEventListener('resize', () => {
        const now = window.innerWidth >= INDICATOR_TEXT_MIN_WIDTH;
        if (now !== wide) { wide = now; updateButton(); }
    });
    window.addEventListener('strom:tree-renamed', () => { if (menu) renderMenu(); });
    setWindowControlsRefresher(() => {
        updateButton();
        if (menu) renderMenu();
    });
    refresh();
}
