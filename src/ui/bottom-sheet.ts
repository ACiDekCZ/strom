/**
 * Bottom sheet: the touch / bottom-navigation counterpart of the desktop
 * context menu. A tap (or long-press) on a card opens a sheet with the SAME
 * actions (shared from context-menu.ts — same action list + dispatch,
 * different markup). Desktop (> 1024px, fine pointer) keeps the floating menu. See src/ui/module.ts for the composition pattern.
 */

import { researchOpenMark, setResearchOpenLabel } from './research-open-mark.js';
import { iconSvg } from '../icons.js';
import { browseIntroLabel } from './browse-start-ui.js';
import { PersonId } from '../types.js';
import { uiModule } from './module.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { SettingsManager } from '../settings.js';
import { TreeRenderer } from '../renderer.js';
import { TreeManager } from '../tree-manager.js';
import { DataManager } from '../data.js';
import { pickMenuReport, healthMenuSignal } from '../tree-health.js';
import { hasNumberedHouse } from '../houses.js';
import { ZoomPan, CARD_PAN_THRESHOLD_PX } from '../zoom.js';
import { syncKeyedRows } from './keyed-rows.js';
import { isPhoneBar, isTabletOrMobile, MQ_PHONE_LANDSCAPE, MQ_SHORT_PHONE_LANDSCAPE, MQ_SHORT_PHONE_PORTRAIT } from '../breakpoints.js';
import { currentFullscreenOffer, toggleFullscreen } from './fullscreen.js';
import { menuItemBody, menuItemAria, menuItemOffAttrs, PersonMenuAction } from './context-menu.js';
import { shownName, shownNameFull, nameHtml } from '../person-name.js';
import type { ResearchSheetGroup } from './research-actions-ui.js';
import { markShowcaseOff } from './sample-why.js';
import { getSelection, selectionText } from './view-selection-ui.js';
import { selectionOffered } from './selection-picker-ui.js';
import { satelliteResearchMenu } from '../windows/window-research-menu.js';
import { phoneResearchReady } from './phone-research-ui.js';
import { nameFormElement, type NameForm } from './name-form.js';

/** A row / section in a menu-style bottom sheet (the "More" and "Tree" sheets). */
export interface MenuRow {
    label: string; run: () => void; danger?: boolean; badge?: number; active?: boolean;
    /** Tooltip of the count badge (what the number counts). */
    badgeTitle?: string;
    /** Carries the "New" label (Strom Research menu item while it is new). */
    isNew?: boolean;
    /** Accessible name when it differs from the visible label. */
    ariaLabel?: string;
    /** A quiet second line under the label ("whole tree or current view"). */
    sub?: string;
    /** A quiet value at the row's end ("BETA · 3.9.0"). */
    value?: string;
    /** The count in the research's colour (Awaiting action). */
    warnBadge?: boolean;
    /** Starts an AI agent: the AI label. */
    ai?: boolean;
    /** Continues in the research: its mark. */
    ext?: boolean;
    /** A quiet line with a link under the row (the "Export all" reminder under Export…). */
    after?: { id: string; text: string; link: string; run: () => void };
    /** The tree the row opens (its research marks update in place). */
    treeId?: string;
    /** A shortcut chip (shown only with a mouse): Ctrl+Z, Ctrl+⇧+Z, Ctrl+S. */
    kbd?: 'undo' | 'redo' | 'save';
    /** A second level in the same sheet ("For the family ›"): its title and rows, ‹ Back returns. */
    page?: { title: string; rows: MenuRow[]; note?: string };
    /** A name asked for on a page of its own in this sheet (spec 191: "New list…"). */
    form?: NameForm;
    /** A stable id for the row (tests, focus). */
    id?: string;
    /** An extra class of the row (a device's research tree: its name and second line as in the chooser). */
    className?: string;
    /** What the row shows, for a block whose rows change while the sheet is open (`MenuBlock.live`). */
    key?: string;
    /** A small sign before the label (the Table view's row actions: ⌖ ▤ ✎); '' keeps its place empty. */
    icon?: string;
    /** A drawn sign (an SVG, trusted markup) in place of `icon`'s text (the Table's pin). */
    iconHtml?: string;
    /** A tag right after the label's words (a sample tree's "Sample"). */
    tag?: HTMLElement;
    /** A second line of the row's own (the tree's research marks). */
    extra?: HTMLElement;
    /** Offered but not working now (`aria-disabled`, never `disabled`: it can be focused and read); a click does nothing. */
    disabled?: boolean;
    /** Why it does not work now: a quiet line under the label. */
    why?: string;
}
/** The prominent "Strom: {name}" row that opens the second-level tree sheet
 *  (serif name + chevron + tinted background — mirrors the desktop submenu row). */
interface TreeRow { prefix: string; name: string; run: () => void; /** Unread AI findings of the tree check (spec 184 §2). */ dot?: boolean; }
/** The "Only in browser" state row on top of the "More" sheet. */
interface StorageRow { title: string; sub?: string; run: () => void; }
/** "Family line · {line} ›" under the view tiles (a phone, spec 039 §5.1): the line chosen or the whole tree. */
interface ValueRow { label: string; value: string; run: () => void; id?: string; }
interface MenuBlock {
    /** The rows may change while the sheet is open: given the way to bring them to others in place (rows with the same `key` stay). */
    live?: (sync: (rows: MenuRow[]) => void) => void;
    header?: string; rows: MenuRow[]; pair?: MenuRow[]; treeRow?: TreeRow; divider?: boolean; storageRow?: StorageRow; note?: string;
    /** A quiet sentence after the rows (what is not here, and where it is). */
    quiet?: string;
    /** A quiet label at the start of the pair's line ("View:"). */
    pairLabel?: string;
    /** A framed row across the sheet under the pair ("Family line · Whole tree ›"). */
    valueRow?: ValueRow;
    /** The value row at the end of the pair's line instead of under it (a phone held sideways has no height for a row more). */
    valueInPair?: boolean;
    /** The research group (a narrow window with a mouse): title, state, frequent actions, "All research actions ›". */
    research?: ResearchSheetGroup;
    /** A quiet line with its link before the block (the research programs out of the browser's reach); hidden until it applies. */
    lead?: { id: string; text: string; link: string; run: () => void; hidden?: boolean };
    /** What the block shows before its rows, read only (a phone's group of finds with their times). */
    content?: HTMLElement;
    /** An element of its own at the end of the pair's line (More's View mode tile on a short phone). */
    pairExtra?: HTMLElement;
    /** The rows as tiles of one wrapping line (More's Anniversaries · Export… · For the family › on a short phone held sideways). */
    tiles?: boolean;
}

/** View mode's eye (spec 153 §9): the state sheet's title, as the toolbar's tag draws it. */
const BROWSE_EYE_SVG = '<svg class="vw-title-eye" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';

/** Coarse pointer = touch device; used to gate touch-only behaviour. */
export function isCoarsePointer(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const LONG_PRESS_MS = 500;
/** The long-press gives up where a drag from the card starts to pan the canvas (T38). */
const MOVE_CANCEL_PX = CARD_PAN_THRESHOLD_PX;
const SWIPE_CLOSE_PX = 80;
const SWIPE_BACK_PX = 60;
/** The person sheet's tiles, in this order (each when the menu offers it). */
const TILE_ACTIONS = ['edit', 'focus', 'view', 'sources', 'story'];

export const bottomSheetMethods = uiModule({
    /**
     * Open the person action sheet (touch, and every viewport in the
     * bottom-navigation regime). Built from the shared action list: the
     * person's own four (edit, focus, sources, story) as tiles on top, the
     * "Add" grid, then the rows; a row with a second level ("Research ›",
     * "More ›") turns the sheet into that page (‹ Back returns).
     */
    showPersonBottomSheet(personId: PersonId, fromCard = false, read?: { head: string; label: string }): void {
        // A satellite asks the main window for the research's rows first (at most RESEARCH_MENU_WAIT_MS).
        const satResearch = satelliteResearchMenu();
        if (satResearch?.needsFetch(personId)) {
            void satResearch.fetch(personId).then(() => this.showPersonBottomSheet(personId, fromCard, read));
            return;
        }
        // View mode (spec 153 §2): the person's detail to read (as a sheet on a phone), never the edit menu.
        if (!read && DataManager.isBrowse()) {
            this.showPersonReadDetail(personId, null);
            return;
        }
        this.noteBottomSheetTrigger();
        this.hideBottomSheet();
        const actions = this.getPersonMenuActions(personId, fromCard);
        if (actions.length === 0) return;

        const person = DataManager.getPerson(personId);
        const personName = person ? shownName(person) : '';

        // The tiles: in this order, each when the menu offers it.
        // The detail to read: its rows as rows, the person above them (no tiles, no Add).
        const tiles = read ? [] : TILE_ACTIONS.map(t => actions.find(a => a.action === t)).filter((a): a is PersonMenuAction => !!a);
        const add = read ? undefined : actions.find(a => a.chips);
        // Under the tiles: "Add" first, then the rows — those about the person
        // as one group, the last group ("Research ›", "More ›") on its own.
        // A ghost's own block above the tiles; "Show as linked" and its kin right under them (by "Focus").
        const lead = actions.map((a, index) => ({ a, index })).filter(({ a }) => a.lead);
        const top = actions.map((a, index) => ({ a, index })).filter(({ a }) => a.sheetTop);
        const rest = actions.map((a, index) => ({ a, index }))
            .filter(({ a }) => (read ? !a.lead : !TILE_ACTIONS.includes(a.action) && !a.chips && !a.lead && !a.sheetTop));
        const lastGroup = rest.map(r => !!r.a.divider).lastIndexOf(true);
        rest.forEach((r, i) => { if (i < lastGroup || lastGroup === -1) r.a = { ...r.a, divider: i === 0 && !!add }; });

        const itemHtml = (a: PersonMenuAction, index: number): string => {
            const divider = a.divider ? '<div class="bottom-sheet-divider" role="separator"></div>' : '';
            const header = (a.section ? `<div class="bottom-sheet-section win-research-head" role="presentation">${esc(a.section)}</div>` : '')
                + (a.header ? `<div class="bottom-sheet-section" role="presentation">${esc(a.header)}</div>` : '');
            if (a.hint) return `${divider}${header}<p class="bottom-sheet-hint" role="note">${esc(a.label)}</p>`;
            if (a.caption) {
                return `${divider}${header}<div class="bottom-sheet-caption" role="menuitem" aria-disabled="true"><span class="view-link-icon" aria-hidden="true"></span><span>${esc(a.label)}</span></div>`;
            }
            if (a.submenu) {
                return `${divider}${header}<button type="button" class="bottom-sheet-item sheet-submenu-row" role="menuitem" aria-haspopup="menu" data-submenu="${index}" data-menu="${esc(a.action)}"${menuItemAria(a)}>${menuItemBody(a)}</button>`;
            }
            // Keep the class out of the attribute (see context-menu.ts note).
            const cls = a.danger ? 'bottom-sheet-item danger' : a.strong ? 'bottom-sheet-item is-strong'
                : a.disabled ? 'bottom-sheet-item is-disabled' : a.link ? 'bottom-sheet-item is-link' : 'bottom-sheet-item';
            const note = a.sheetNote ? `<p class="bottom-sheet-row-note">${esc(a.sheetNote)}</p>` : '';
            // Greyed: read out, a tap runs nothing and the sheet stays (no data-action).
            const dimCls = a.dim ? `${cls} is-dim` : cls;
            if (a.disabled) return `${divider}${header}<button type="button" class="${dimCls}" role="menuitem"${menuItemOffAttrs(a)}${menuItemAria(a)}>${menuItemBody(a)}</button>${note}`;
            return `${divider}${header}<button type="button" class="${cls}" role="menuitem" data-action="${esc(a.action)}"${menuItemAria(a)}>${menuItemBody(a)}</button>${note}`;
        };
        const tilesHtml = tiles.length === 0 ? '' : `<div class="sheet-tiles" style="--tiles: ${tiles.length}">`
            + tiles.map(t => `<button type="button" class="bottom-sheet-item sheet-tile" role="menuitem" data-action="${esc(t.action)}"${menuItemAria(t)}>`
                + `<span class="sheet-tile-label">${esc(t.label)}</span>`
                + (t.meta ? `<span class="sheet-tile-meta" aria-hidden="true">${esc(t.meta)}</span>` : '')
                + '</button>').join('')
            + '</div>';
        const addHtml = add?.chips ? `<div class="bottom-sheet-section" role="presentation">${esc(add.label)}</div>`
            + `<div class="menu-chip-grid sheet-chip-grid" role="group" aria-label="${esc(add.label)}">`
            + add.chips.map(ch => `<button type="button" class="bottom-sheet-item menu-chip" role="menuitem" data-action="${esc(ch.action)}"${menuItemAria(ch)}>${esc(ch.label)}</button>`).join('')
            + '</div>' : '';

        const overlay = document.createElement('div');
        overlay.className = 'bottom-sheet-overlay';
        overlay.innerHTML = read ? `
            <div class="bottom-sheet bottom-sheet-person" role="dialog" aria-label="${esc(read.label)}">
                <div class="bottom-sheet-handle"></div>
                <div class="sheet-page sheet-page-root">
                    <div class="vw-detail-sheet">${read.head}</div>
                    <div class="bottom-sheet-items" role="menu" aria-label="${esc(read.label)}">
                        ${rest.map(r => itemHtml(r.a, r.index)).join('')}
                    </div>
                </div>
                <div class="sheet-page sheet-page-sub" hidden></div>
            </div>
        ` : `
            <div class="bottom-sheet bottom-sheet-person" role="menu"${personName && person ? ` aria-label="${esc(shownNameFull(person))}"` : ''}>
                <div class="bottom-sheet-handle"></div>
                <div class="sheet-page sheet-page-root">
                    ${personName && person ? `<div class="bs-person-head"><div class="bottom-sheet-menu-title">${nameHtml(person, { former: true })}</div>`
                        + `<button type="button" class="bs-page-btn" role="menuitem" data-action="page" aria-label="${esc(strings.personPage.menuAria(shownNameFull(person)))}">`
                        + `${esc(strings.personPage.menu)} ›</button></div>` : ''}
                    <div class="bottom-sheet-items">
                        ${lead.length > 0 ? `<div class="sheet-view-link-head">${lead.map(r => itemHtml(r.a, r.index)).join('')}</div><div class="bottom-sheet-divider" role="separator"></div>` : ''}
                        ${this.personSignalsMenuHtml(personId, true, 'bottom-sheet-item')}
                        ${tilesHtml}
                        ${top.map(r => itemHtml({ ...r.a, divider: false }, r.index)).join('')}
                        ${addHtml}
                        ${rest.map(r => itemHtml(r.a, r.index)).join('')}
                    </div>
                </div>
                <div class="sheet-page sheet-page-sub" hidden></div>
            </div>
        `;

        // Tap outside (on the overlay backdrop) closes.
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) this.hideBottomSheet();
        });

        const sheet = overlay.querySelector('.bottom-sheet') as HTMLElement;
        const root = sheet.querySelector('.sheet-page-root') as HTMLElement;
        const sub = sheet.querySelector('.sheet-page-sub') as HTMLElement;
        let openRow: HTMLElement | null = null;

        // One page replaces the other in place: the content slides in from
        // the side and the sheet's height follows smoothly (no jump).
        const switchPage = (show: HTMLElement, hide: HTMLElement, from: 1 | -1): void => {
            const before = sheet.offsetHeight;
            hide.hidden = true;
            show.hidden = false;
            const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
            if (reduced || typeof sheet.animate !== 'function') return;
            const after = sheet.offsetHeight;
            const timing = { duration: 200, easing: 'ease' };
            sheet.animate([{ height: `${before}px` }, { height: `${after}px` }], timing);
            show.animate([{ transform: `translateX(${from * 100}%)` }, { transform: 'none' }], timing);
        };
        const openSubmenu = (row: HTMLElement): void => {
            const a = actions[Number(row.dataset.submenu)];
            if (!a?.submenu) return;
            openRow = row;
            sub.innerHTML = `<div class="sheet-subhead">`
                + `<button type="button" class="sheet-back">‹ ${esc(strings.contextMenu.back)}</button>`
                + `<span class="sheet-subhead-title">${esc(a.label)}</span></div>`
                + `<div class="bottom-sheet-items">${a.submenu.map((x, i) => itemHtml(x, i)).join('')}</div>`;
            switchPage(sub, root, 1);
            sub.querySelector<HTMLElement>('.bottom-sheet-item')?.focus({ preventScroll: true });
        };
        const back = (): void => {
            if (sub.hidden) return;
            switchPage(root, sub, -1);
            openRow?.focus({ preventScroll: true });
        };

        sheet.addEventListener('click', (e) => {
            const target = e.target as HTMLElement;
            if (target.closest('.sheet-back')) { back(); return; }
            const row = target.closest<HTMLElement>('[data-submenu]');
            if (row) { openSubmenu(row); return; }
            const item = target.closest<HTMLElement>('[data-action]');
            if (!item || !sheet.contains(item)) return;
            const action = item.dataset.action;
            this.hideBottomSheet();
            // The detail's links name their own person (a parent, a spouse, a child: focus on them).
            if (action) this.runPersonMenuAction((item.dataset.person as PersonId | undefined) ?? personId, action);
        });
        sheet.addEventListener('keydown', (e) => {
            // Esc / ← on the second page: back to the first (a second Esc closes).
            if ((e.key === 'Escape' || e.key === 'ArrowLeft') && !sub.hidden) {
                e.preventDefault();
                e.stopPropagation();
                back();
            }
        });

        // Swipe down to dismiss; on the second page a swipe right goes back.
        // A phone held sideways shows the sheet as a panel at the right (spec 066
        // P4 §9): there a swipe right dismisses it and a swipe down scrolls.
        const panel = (): boolean => typeof matchMedia === 'function' && matchMedia(MQ_PHONE_LANDSCAPE).matches;
        let dragStartX = 0;
        let dragStartY = 0;
        let dragging = false;
        sheet.addEventListener('touchstart', (e) => {
            dragStartX = e.touches[0].clientX;
            dragStartY = e.touches[0].clientY;
            dragging = true;
            sheet.style.transition = 'none';
        }, { passive: true });
        sheet.addEventListener('touchmove', (e) => {
            if (!dragging) return;
            const dy = e.touches[0].clientY - dragStartY;
            const dx = e.touches[0].clientX - dragStartX;
            if (panel()) {
                if (sub.hidden && dx > 0 && dx > Math.abs(dy)) sheet.style.transform = `translateX(${dx}px)`;
            } else if (dy > 0 && dy > Math.abs(dx)) sheet.style.transform = `translateY(${dy}px)`;
        }, { passive: true });
        sheet.addEventListener('touchend', (e) => {
            // A touch whose start the sheet never saw (a greyed control of the showcase stops it) is no swipe.
            if (!dragging) return;
            dragging = false;
            sheet.style.transition = '';
            const dy = e.changedTouches[0].clientY - dragStartY;
            const dx = e.changedTouches[0].clientX - dragStartX;
            const away = panel() ? sub.hidden && dx > SWIPE_CLOSE_PX && dx > Math.abs(dy) : dy > SWIPE_CLOSE_PX && dy > Math.abs(dx);
            if (away) {
                this.hideBottomSheet();
                return;
            }
            sheet.style.transform = '';
            if (!sub.hidden && dx > SWIPE_BACK_PX && Math.abs(dy) < dx / 2) back();
        });

        document.body.appendChild(overlay);
        this.bottomSheet = overlay;
        // Trigger the slide-up animation.
        requestAnimationFrame(() => overlay.classList.add('active'));
    },

    /** The person panel's name: the person's sheet on a phone, centring elsewhere. */
    focusNameTap(): void {
        const id = TreeRenderer.getFocusPersonId();
        if (id && isPhoneBar()) this.showPersonBottomSheet(id);
        else ZoomPan.centerOnFocusWithContext();
    },

    /**
     * Phone person panel: a ↑n / ↓n chip unfolds (or folds) the steppers' row;
     * a tap into the tree folds it too.
     */
    toggleFocusSteppers(open?: boolean): void {
        const next = open ?? !document.body.classList.contains('focus-steppers-open');
        document.body.classList.toggle('focus-steppers-open', next);
        document.querySelectorAll('.focus-chip').forEach(chip => chip.setAttribute('aria-expanded', String(next)));
        const tree = document.getElementById('tree-container');
        if (next && tree && !tree.dataset.foldsSteppers) {
            tree.dataset.foldsSteppers = '1';
            tree.addEventListener('pointerdown', () => {
                if (document.body.classList.contains('focus-steppers-open')) this.toggleFocusSteppers(false);
            });
        }
    },

    hideBottomSheet(): void {
        if (this.bottomSheet) {
            // Its research page showed the last write: seen, as when the toolbar's research menu closes.
            this.researchNoteMenuWrittenSeen();
            this.bottomSheet.remove();
            this.bottomSheet = null;
            const onClose = this.bottomSheetOnClose;
            this.bottomSheetOnClose = null;
            onClose?.();
            this.exportReminderClosed();
            // Focus back to what opened the sheet — unless the row's action
            // already put it somewhere (a dialog it opened).
            const trigger = this.bottomSheetTrigger;
            this.bottomSheetTrigger = null;
            requestAnimationFrame(() => {
                // Replaced by another sheet: that one hands the focus back later.
                if (this.bottomSheet) {
                    if (!this.bottomSheetTrigger) this.bottomSheetTrigger = trigger;
                    return;
                }
                if (trigger?.isConnected && (document.activeElement === document.body || !document.activeElement)) {
                    trigger.focus({ preventScroll: true });
                }
            });
        }
    },

    /** Remember the opener (once per sheet; a sheet replacing another keeps the first). */
    noteBottomSheetTrigger(): void {
        if (this.bottomSheet) return;
        const active = document.activeElement;
        this.bottomSheetTrigger = active instanceof HTMLElement && active !== document.body ? active : null;
    },

    /**
     * The mobile "More" (Více) navigation sheet. It MIRRORS the desktop ⋯
     * actions menu (index.html #actions-menu-dropdown), ordered by how often
     * each is used (menu 1020 §7): Undo | Redo tiles on top (desktop has them
     * in the toolbar), the storage state when it needs action, the research
     * group (a narrow window with a mouse), Anniversaries · Sources ·
     * Export… · "For the family ›" (a second level in this sheet), the extra
     * views (Fan | Map — no bottom-bar tab), "Tree: {name} ›" and Add family,
     * Settings | About tiles last. Opened from the bottom-bar "More" tab and
     * the top bar's ⋯ button. The tree manager is reached from the tree
     * switcher (the tree's name in the top bar) and the last row of Tree ›.
     * View mode (an exported page, §10): only what reads the tree.
     */
    showMoreMenuSheet(opts: { research?: boolean } = {}): void {
        this.noteBottomSheetTrigger();
        this.hideBottomSheet();
        this.closeAllMenusExcept('sheet');
        this.hideWhatsNewCard();

        const s = strings;
        // Read-only: an embedded file's view mode, locked local data or View mode (spec 153).
        const isView = DataManager.isReadOnly();
        const viewMode = DataManager.isViewMode();
        const mode = TreeRenderer.getViewMode();
        const active = isView ? null : TreeManager.getActiveTreeMetadata();
        // View mode (spec 153 §9): what reads the tree, no undo, Tree ›, family guide, research or import.
        const browse = DataManager.isBrowse();
        // ...in the own app the tree's reading rows stay (its lists, materials, Export…, the overview).
        const readTree = browse && !viewMode ? TreeManager.getActiveTreeMetadata() : null;
        const browseRow = this.browseOffered() ? this.browseSheetRow() : null;
        const sideways = typeof matchMedia === 'function' && matchMedia(MQ_PHONE_LANDSCAPE).matches;
        // A short phone (360×640 upright, any phone held sideways) has no height for a row more: the first
        // level fits without scrolling (menu 1020 §7). There View mode, while off, is one tile without its
        // description: beside Full screen upright, in the Undo | Redo line held sideways (spec 153 §9).
        const browseTile = !browse && !isView && browseRow && typeof matchMedia === 'function'
            && (sideways || matchMedia(MQ_SHORT_PHONE_PORTRAIT).matches) ? browseRow : null;
        if (browseTile) browseTile.classList.add('vw-mode-tile');

        const blocks: MenuBlock[] = [];

        // 0) View mode: the first row while it is on.
        if (browse && browseRow) {
            blocks.push({ rows: [], content: browseRow });
            // Under it, while the tree follows the research, the same quiet note as in ⋯ (§5).
            if (DataManager.isLiveFollowing()) {
                const note = document.createElement('p');
                note.className = 'vw-follow';
                note.id = 'sheet-browse-follow';
                note.setAttribute('role', 'note');
                note.textContent = s.viewMode.follows;
                blocks.push({ rows: [], content: note });
            }
        }

        // ...then "Introduction and message" (1221 §3) and "Recommended to look at (7)": the lists for recipients
        // (spec 189 §11), one block. The start's keyboard goes back to what opened this sheet.
        const recRow = browse ? this.alertRecommendSheetRow() : null;
        const sheetOpener = this.bottomSheetTrigger ?? document.getElementById('bb-view-more');
        const introRow = browse
            ? { label: browseIntroLabel(), id: 'sheet-intro', run: () => this.showBrowseStart({ reopen: true, opener: sheetOpener }) }
            : null;
        const viewRows = [introRow, recRow].filter((r): r is NonNullable<typeof r> => !!r);
        if (viewRows.length) blocks.push({ divider: blocks.length > 0, rows: viewRows });

        // 1) Undo / Redo tiles — the mobile home for these beyond the toast.
        if (!isView) {
            blocks.push({ rows: [], pair: [
                { label: `↶ ${s.undo.undo}`, ariaLabel: s.undo.undo, kbd: 'undo', id: 'sheet-undo', run: () => this.performUndo() },
                { label: `↷ ${s.undo.redo}`, ariaLabel: s.undo.redo, kbd: 'redo', id: 'sheet-redo', run: () => this.performRedo() },
            ], pairExtra: browseTile && sideways ? browseTile : undefined });
        }
        // ...and right under Undo / Redo while it is off (spec 153 §9).
        if (!browse && browseRow && !browseTile) blocks.push({ divider: blocks.length > 0, rows: [], content: browseRow });

        // 2) The storage state, only when it needs action: edits only in the
        //    browser, a linked file to save into, offline.
        if (!isView && this.isUnsavedInBrowser()) {
            // (A storage row comes before its block's divider: the next block separates it.)
            blocks.push({ rows: [], storageRow: {
                title: this.isUnsavedPhotosOnly() ? s.fileCopy.photosShort : s.fileCopy.menuUnsaved,
                run: () => { void this.showStorageStatusDialog(); },
            } });
        }
        // Save into the linked file: in View mode of the own app too (its data, unchanged).
        if ((!isView || readTree) && this.activeFileHandleName) {
            blocks.push({ rows: [{ label: s.fileAccess.save, sub: s.fileAccess.linkedTo(this.activeFileHandleName), run: () => void this.saveActiveTreeToFile() }] });
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            blocks.push({ rows: [], note: s.pwa.offline });
        }

        // 3) The research group (a research tree on a computer whose window has no room for the
        //    Research button): its state, the frequent actions and the way to all of them.
        const researchGroup = browse ? null : this.researchSheetGroup();
        if (researchGroup) blocks.push({ divider: blocks.length > 0, rows: [], research: researchGroup });

        // 4) Anniversaries · Sources · Export… · For the family ›.
        // The count's meaning (the next days, T33): the badge's tooltip and the row's spoken name.
        const annCount = this.anniversaryBadgeCount();
        const annHint = annCount > 0 ? this.anniversaryBadgeHint(annCount) : undefined;
        const annRow: MenuRow = { label: s.anniversaries.menu, id: 'sheet-ann', run: () => this.showAnniversariesDialog(), badge: annCount,
            badgeTitle: annHint, ariaLabel: annHint ? `${s.anniversaries.menu}: ${annHint}` : undefined };
        const bookRow: MenuRow = { label: s.book.menu, id: 'sheet-book', run: () => this.showBookDialog() };
        // Wherever the book is, the family pages follow it (026 §9.6).
        const pagesRow: MenuRow = { label: s.familyPages.menuItem, id: 'sheet-pages', run: () => this.openFamilyPagesForFocus() };
        const treePagesRow: MenuRow = { label: s.familyPages.treePagesAction, id: 'sheet-tree-pages', run: () => this.openTreePages() };
        const slideshowRow: MenuRow = { label: s.slideshow.menuItem, id: 'sheet-slideshow', run: () => this.showSlideshowDialog({ from: 'actions', returnFocus: null }) };
        // Under Export…, now and then, "Export all" (not backed up; once a day at most).
        const lastExport = viewMode ? undefined : this.exportReminderLast();
        const reminder = lastExport === undefined ? undefined
            : { id: 'sheet-export-reminder', text: this.exportReminderText(lastExport), link: s.snapshots.exportAll, run: () => this.researchActionExportAll() };
        // Lists of people (spec 084 §2, 15a): after Sources, an exported page reads them too.
        // The row keeps its name of today; only the window it opens is called Lists (spec 191 §5).
        const listsRow: MenuRow = { label: s.selection.secLists, id: 'sheet-lists', run: () => this.showPersonLists() };
        // "For the family ›": the book and the family pages (an exported page has them too), the poster, the fly-through.
        // Materials on a phone: the desktop has them in the same block beside "For the family ›";
        // the phone's first level stays without scrolling, so they head this page instead.
        const materialsRow: MenuRow | null = (active || readTree) && !viewMode && this.isMaterialsMenuOffered()
            ? { label: s.materials.menu, id: 'sheet-materials', value: this.materialsAppCount().toLocaleString(getCurrentLanguage()), run: () => this.openMaterials() }
            : null;
        const familyRow: MenuRow = { label: s.menu.forFamily, id: 'sheet-family', run: () => {}, page: { title: s.menu.forFamily, rows: [
            // Give a family tree… (spec 093 §1 [7]): first, for the person in focus; not on an exported page.
            // (Giving stays in the own app's View mode: it writes a file, the tree stays as it is.)
            ...((active || readTree) && !viewMode ? [{ label: s.giftTree.menu, id: 'sheet-gift', run: () => this.showGiftTree() }] : []),
            ...(materialsRow && isPhoneBar() && !readTree ? [materialsRow] : []),
            ...(active || readTree || viewMode ? [bookRow, pagesRow, treePagesRow] : []),
            { label: s.menu.poster, id: 'sheet-poster', run: () => this.showPosterDialog() },
            slideshowRow,
        ] } };
        // A phone held sideways and short (568×320) has no height for their lines of two: there these rows are
        // tiles of one line, each as wide as its name (menu 1020 §7: the first level without scrolling).
        const tiles = typeof matchMedia === 'function' && matchMedia(MQ_SHORT_PHONE_LANDSCAPE).matches;
        // View mode, of the own app or of a file (1220): what Tree › offers to read, beside the overview — the
        // Statistics and Houses… (a tree with a numbered house) — and Sources to read after the lists, as in ⋯.
        const readRows: MenuRow[] = browse ? [
            { label: s.treeStats.menu, id: 'sheet-stats', run: () => this.showActiveTreeStats() },
            ...(hasNumberedHouse(DataManager.getData()) ? [{ label: s.houses.menu, id: 'sheet-houses', run: () => this.showHousesWindow() }] : []),
        ] : [];
        const browseSources: MenuRow[] = browse && this.isSourcesMenuOffered()
            ? [{ label: s.sources.menu, id: 'sheet-sources', run: () => this.showSourcesDialog() }] : [];
        if (viewMode) {
            // An exported page (menu 1020 §10, D1): the overview takes the place of Tree ›.
            blocks.push({ divider: blocks.length > 0, tiles, rows: [
                annRow, listsRow, ...browseSources, familyRow,
                { label: s.treeOverview.menu, id: 'sheet-overview', run: () => this.showActiveTreeOverview() },
                ...readRows,
            ] });
        } else if (readTree) {
            // View mode of the own app (spec 153 §9): its first level has room, Materials stay on it.
            blocks.push({ divider: blocks.length > 0, tiles, rows: [
                annRow, listsRow,
                ...(materialsRow ? [materialsRow] : []),
                ...browseSources,
                familyRow,
                { label: s.menu.exportAll, id: 'sheet-export', run: () => this.showExportDialog() },
                { label: s.treeOverview.menu, id: 'sheet-overview', run: () => this.showActiveTreeOverview() },
                ...readRows,
                // A kept report of the tree check, to read (spec 184 §11).
                ...(pickMenuReport(DataManager.getData().healthReports)
                    ? [{ label: s.health.title, id: 'sheet-health', run: () => this.openBrowseTreeHealth() }] : []),
            ] });
        } else {
            blocks.push({ divider: blocks.length > 0, tiles, rows: [
                ...(active ? [annRow] : []),
                ...(active && this.isSourcesMenuOffered() ? [{ label: s.sources.menu, run: () => this.showSourcesDialog() }] : []),
                // Materials N (spec 102 §1) on a tablet; a phone's sheet keeps its first level without scrolling.
                ...(materialsRow && !isPhoneBar() ? [materialsRow] : []),
                ...(active ? [listsRow] : []),
                // One Export…: the whole tree or the current view, chosen in its dialog
                // (locked data exports what it shows).
                active
                    ? { label: s.menu.exportAll, id: 'sheet-export', run: () => this.showExportDialog(), after: reminder }
                    : { label: s.menu.exportAll, id: 'sheet-export', run: () => this.exportFocusedJSON(), after: reminder },
                familyRow,
            ] });
        }

        // 5) View: Fan | Map | Timeline tiles (no bottom-bar tab of their own); on a phone under them the
        //    window's selection (spec 098 §10: in every tree with people in Family, Descendants and the fan, not
        //    on the timeline, the map, the table; a tablet has it in its top bar).
        const sel = getSelection().ref;
        const selectionRow: ValueRow | undefined = isPhoneBar() && mode !== 'timeline' && mode !== 'map' && mode !== 'table' && selectionOffered()
            ? { label: s.selection.row, value: sel ? selectionText(sel) : s.selection.none, id: 'sheet-rod', run: () => this.showSelectionSheet() }
            : undefined;
        // Full screen (spec 082 K1.3): only in the bottom-bar regime; on an iPhone the way to the Home Screen.
        // Held sideways the sheet has no height to spare: there it joins the View line as a fourth tile,
        // and the selection closes that line (a row of its own would make the first level scroll).
        const fullscreen = isTabletOrMobile() ? currentFullscreenOffer() : null;
        const fullscreenRow: MenuRow | null = fullscreen ? {
            id: 'sheet-fullscreen',
            label: fullscreen === 'exit' ? s.mobileMenu.fullscreenExit
                : fullscreen === 'ios-hint' ? s.mobileMenu.fullscreenIos : s.mobileMenu.fullscreen,
            run: fullscreen === 'ios-hint'
                ? () => { void this.showAlert(s.mobileMenu.fullscreenIosText, 'info', s.mobileMenu.fullscreen); }
                : () => toggleFullscreen(),
        } : null;
        // A phone's Research screen takes Descendants' place in the bar (spec 094 §1 point 3): here instead.
        const descendantsTile = phoneResearchReady()
            ? [{ label: s.viewModeSwitch.descendants, id: 'sheet-descendants', run: () => this.setDisplayViewMode('descendants'), active: !this.phoneResearchActive() && mode === 'descendants' }]
            : [];
        blocks.push({ divider: true, rows: [], pairLabel: s.menu.sectionView, pair: [
            ...descendantsTile,
            { label: s.viewModeSwitch.fan, run: () => this.setDisplayViewMode('fan'), active: mode === 'fan' },
            { label: s.viewModeSwitch.map, run: () => this.setDisplayViewMode('map'), active: mode === 'map' },
            { label: s.viewModeSwitch.timeline, run: () => this.setDisplayViewMode('timeline'), active: mode === 'timeline' },
            // The Statistics (spec 138 §10.1): no view mode, a window over the tree; an exported page has none
            // (in View mode, of the own app or of a file, a row beside the overview, 1220).
            ...(viewMode || readTree ? [] : [{ label: s.treeStats.menu, id: 'sheet-stats', run: () => this.showActiveTreeStats() }]),
            ...(fullscreenRow && sideways ? [fullscreenRow] : []),
        ], valueRow: selectionRow, valueInPair: sideways });
        if (browseTile && !sideways) blocks.push({ rows: [], pair: fullscreenRow ? [fullscreenRow] : [], pairExtra: browseTile });
        else if (fullscreenRow && !sideways) blocks.push({ rows: [fullscreenRow] });

        // 6) [Ancestor research · New] · "Tree: {name} ›" (every whole-tree action) · Add family.
        // ("AI ancestor research" only where the research group is not: it is this tree's research.)
        const research = researchGroup || browse ? null : this.researchMenuSheetRow();
        const managed: MenuBlock = { divider: true, rows: research ? [research] : [] };
        if (active) {
            managed.treeRow = {
                prefix: s.menu.treeActions,
                name: active.name,
                run: () => this.showTreeActionsSheet(),
                ...(healthMenuSignal(DataManager.getData().healthReports).unread > 0 ? { dot: true } : {}),
            };
        }
        if (managed.rows.length > 0 || managed.treeRow) blocks.push(managed);
        if (!isView) {
            blocks.push({ divider: !managed.treeRow && managed.rows.length === 0, rows: [
                { label: s.familyWizard.menu, run: () => this.startFamilyWizardFromToolbar() },
            ] });
        }

        // 7) Settings | How Strom works | About tiles (the version is in About).
        blocks.push({ divider: true, rows: [], pair: [
            { label: s.menu.settings, id: 'sheet-settings', run: () => this.showSettingsDialog() },
            { label: s.help.title, id: 'sheet-help', run: () => this.showHelp() },
            { label: s.about.title, id: 'sheet-about', run: () => this.showAboutDialog() },
        ] });

        this.presentMenuSheet(s.mobileMenu.more, blocks, { research: opts.research, more: true });
        if (reminder) this.exportReminderOpened();
    },

    /** More's View mode row (spec 153 §9): the name, what it is and the switch; a tap flips it. */
    browseSheetRow(): HTMLButtonElement {
        const v = strings.viewMode;
        const on = DataManager.isBrowse();
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'sheet-browse';
        btn.className = 'bottom-sheet-item vw-mode-row';
        btn.setAttribute('role', 'menuitemcheckbox');
        btn.setAttribute('aria-checked', String(on));
        const label = document.createElement('span');
        label.className = 'bottom-sheet-label';
        label.textContent = v.browse;
        const sub = document.createElement('span');
        sub.className = 'bottom-sheet-sub';
        sub.textContent = v.browseDesc;
        label.appendChild(sub);
        const sw = document.createElement('span');
        sw.className = 'osw';
        sw.setAttribute('aria-checked', String(on));
        sw.setAttribute('aria-hidden', 'true');
        sw.innerHTML = '<span class="osw-track"></span>';
        btn.append(label, sw);
        btn.addEventListener('click', () => {
            this.hideBottomSheet();
            void this.toggleBrowse();
        });
        return btn;
    },

    /**
     * The phone's state sheet (spec 153 §9): a tap on the top bar's eye. What View mode is,
     * Edit across the sheet; in a gift or a file also where changes stay, saving here and the hosted app.
     */
    showBrowseStateSheet(): void {
        if (!DataManager.isBrowse()) return;
        this.noteBottomSheetTrigger();
        this.hideBottomSheet();
        this.closeAllMenusExcept('sheet');
        const v = strings.viewMode;
        const fromFile = DataManager.isBrowseFromFile();
        const wrap = document.createElement('div');
        wrap.className = 'vw-sheet-edit-wrap';
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.id = 'sheet-browse-edit';
        edit.className = 'vw-sheet-edit';
        edit.innerHTML = `${iconSvg('pencil')}<span></span>`;
        (edit.lastElementChild as HTMLElement).textContent = v.edit;
        edit.addEventListener('click', () => {
            this.hideBottomSheet();
            void this.leaveBrowse();
        });
        wrap.appendChild(edit);
        // Under Edit the start again (1221 §3), its keyboard back to the eye.
        const sheetOpener = this.bottomSheetTrigger ?? document.getElementById('vw-state-btn');
        const blocks: MenuBlock[] = [
            { rows: [], quiet: v.browseDesc },
            ...(fromFile ? [{ rows: [], quiet: v.localOnly }] : []),
            { rows: [], content: wrap },
            { rows: [{ label: browseIntroLabel(), id: 'sheet-browse-intro', run: () => this.showBrowseStart({ reopen: true, opener: sheetOpener }) }] },
        ];
        if (fromFile) {
            blocks.push({ divider: true, rows: [
                { label: v.saveHere, id: 'sheet-browse-save', run: () => { void this.saveBrowseFileHere(); } },
                { label: `${v.goOnline} ↗`, id: 'sheet-browse-online', run: () => {
                    (document.getElementById('view-mode-go-online') as HTMLAnchorElement | null)?.click();
                } },
            ] });
        }
        this.presentMenuSheet(v.browse, blocks, { titleIconHtml: BROWSE_EYE_SVG });
    },

    /** More → "Strom: {name}": the open tree's actions sheet (the shared list, tree-actions.ts). */
    showTreeActionsSheet(): void {
        const id = TreeManager.getActiveTreeId();
        // Locked or followed live, it still opens: the list keeps what reads the tree (menu 1020 §10).
        if (!id || DataManager.isViewMode()) return;
        void this.presentTreeActionsSheet(id, { source: 'more' });
    },

    /**
     * Build and show a menu-style bottom sheet from section blocks: section
     * headers, flat action rows (no emoji), optional side-by-side "pair" row,
     * overlay + swipe-to-dismiss chrome. Shared by the "More" and "Tree" sheets.
     */
    presentMenuSheet(titleText: string, blocks: MenuBlock[], opts: {
        research?: boolean; more?: boolean;
        /** A quiet line under the title (the fan's sector: years and number). */
        subtitle?: string;
        /** Quiet words after the title on its line (a person's years). */
        titleAside?: string;
        /** A drawn sign before the title (trusted SVG markup: View mode's eye). */
        titleIconHtml?: string;
        /** Extra class of the overlay (its own scrim). */
        overlayClass?: string;
        /** Called once when the sheet closes (any way). */
        onClose?: () => void;
    } = {}): void {
        const overlay = document.createElement('div');
        overlay.className = 'bottom-sheet-overlay' + (opts.overlayClass ? ` ${opts.overlayClass}` : '');
        const sheet = document.createElement('div');
        // More: no visible title (its name stays for assistive technology), the window's height when needed.
        sheet.className = 'bottom-sheet bottom-sheet-menu' + (opts.more ? ' bottom-sheet-more' : '');
        sheet.setAttribute('role', 'menu');
        sheet.setAttribute('aria-label', titleText);

        const handle = document.createElement('div');
        handle.className = 'bottom-sheet-handle';
        sheet.appendChild(handle);

        const title = document.createElement('div');
        title.className = 'bottom-sheet-menu-title';
        title.textContent = titleText;
        if (opts.titleIconHtml) title.insertAdjacentHTML('afterbegin', opts.titleIconHtml);
        if (opts.titleAside) {
            const aside = document.createElement('span');
            aside.className = 'bottom-sheet-menu-aside';
            aside.textContent = ` · ${opts.titleAside}`;
            title.appendChild(aside);
        }
        sheet.appendChild(title);
        // The quiet line under the title goes with it on a second page.
        let subLine: HTMLElement | null = null;
        if (opts.subtitle) {
            subLine = document.createElement('div');
            subLine.className = 'bottom-sheet-menu-sub';
            subLine.textContent = opts.subtitle;
            sheet.appendChild(subLine);
        }

        const list = document.createElement('div');
        list.className = 'bottom-sheet-items';
        sheet.appendChild(list);

        const makeButton = (row: MenuRow): HTMLButtonElement => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bottom-sheet-item' + (row.danger ? ' danger' : '') + (row.active ? ' active' : '');
            // A choice (a tree, a view): a row of the one selection indicator (a tile in a pair).
            if (row.active !== undefined) {
                btn.classList.add('sel-opt');
                btn.dataset.selForm = 'row';
            }
            if (row.id) btn.id = row.id;
            if (row.className) btn.classList.add(row.className);
            if (row.key) btn.dataset.rowKey = row.key;
            if (row.icon !== undefined) {
                const icon = document.createElement('span');
                icon.className = 'bottom-sheet-icon';
                icon.setAttribute('aria-hidden', 'true');
                if (row.iconHtml) icon.innerHTML = row.iconHtml;
                else icon.textContent = row.icon;
                btn.appendChild(icon);
            }
            const label = document.createElement('span');
            label.className = 'bottom-sheet-label';
            label.textContent = row.label;
            if (row.tag) label.appendChild(row.tag);
            if (row.sub) {
                const sub = document.createElement('span');
                sub.className = 'bottom-sheet-sub';
                sub.textContent = row.sub;
                label.appendChild(sub);
            }
            if (row.extra) label.appendChild(row.extra);
            if (row.why) {
                const why = document.createElement('span');
                why.className = 'bottom-sheet-why';
                why.textContent = row.why;
                label.appendChild(why);
            }
            btn.appendChild(label);
            if (row.treeId) btn.dataset.treeId = row.treeId;
            if (row.value) {
                const value = document.createElement('span');
                value.className = 'bottom-sheet-value';
                value.textContent = row.value;
                btn.appendChild(value);
            }
            if (row.badge && row.badge > 0) {
                const badge = document.createElement('span');
                badge.className = 'tree-switcher-badge';
                badge.textContent = String(row.badge);
                if (row.badgeTitle) badge.title = row.badgeTitle;
                btn.appendChild(badge);
            }
            if (row.isNew) {
                const badge = document.createElement('span');
                badge.className = 'research-new-badge research-new-badge--sheet';
                badge.setAttribute('aria-hidden', 'true');
                badge.textContent = strings.research.newBadge;
                btn.appendChild(badge);
            }
            if (row.ai) {
                const ai = document.createElement('span');
                ai.className = 'research-ai-badge';
                ai.setAttribute('aria-hidden', 'true');
                ai.title = strings.research.aiCostHint;
                ai.textContent = strings.research.aiBadge;
                btn.appendChild(ai);
            }
            if (row.ext) btn.insertAdjacentHTML('beforeend', researchOpenMark({ size: 16, sr: false }));
            if (row.kbd) {
                const kbd = document.createElement('kbd');
                kbd.className = 'menu-kbd';
                kbd.dataset.shortcut = row.kbd;
                btn.appendChild(kbd);
            }
            if (row.warnBadge) btn.querySelector('.tree-switcher-badge')?.classList.add('research-count-badge');
            if (row.ariaLabel) btn.setAttribute('aria-label', row.ariaLabel);
            btn.setAttribute('role', 'menuitem');
            if (row.page) {
                // A second level in this sheet ("For the family ›").
                const page = row.page;
                btn.setAttribute('aria-haspopup', 'menu');
                const chevron = document.createElement('span');
                chevron.className = 'bottom-sheet-tree-chevron';
                chevron.setAttribute('aria-hidden', 'true');
                chevron.textContent = '›';
                btn.appendChild(chevron);
                btn.addEventListener('click', () => showSubPage(btn, page));
                return btn;
            }
            if (row.form) {
                const form = row.form;
                btn.setAttribute('aria-haspopup', 'dialog');
                btn.addEventListener('click', () => {
                    const made = nameFormElement(form, { cancel: () => hideSubPage(), done: () => this.hideBottomSheet() });
                    showSubPage(btn, { title: form.title, rows: [] }, made.el);
                    made.focus();
                });
                return btn;
            }
            if (row.disabled) {
                btn.setAttribute('aria-disabled', 'true');
                return btn;
            }
            btn.addEventListener('click', () => {
                this.hideBottomSheet();
                row.run();
            });
            return btn;
        };

        // A second level ("For the family ›") replaces the list in this same sheet: ‹ Back returns.
        let subPage: HTMLElement | null = null;
        let subOpener: HTMLElement | null = null;
        // A name asked for from the second level (`content`): that level waits under it.
        let under: { page: HTMLElement; opener: HTMLElement | null } | null = null;
        const showSubPage = (opener: HTMLElement, page: NonNullable<MenuRow['page']>, content?: HTMLElement): void => {
            if (content && subPage) {
                under = { page: subPage, opener: subOpener };
                subPage.hidden = true;
            } else subPage?.remove();
            subOpener = opener;
            subPage = document.createElement('div');
            subPage.className = 'sheet-page bottom-sheet-subpage';
            const head = document.createElement('div');
            head.className = 'sheet-subhead';
            const backBtn = document.createElement('button');
            backBtn.type = 'button';
            backBtn.className = 'sheet-back';
            backBtn.setAttribute('role', 'menuitem');
            backBtn.textContent = `‹ ${strings.contextMenu.back}`;
            backBtn.addEventListener('click', hideSubPage);
            const subTitle = document.createElement('span');
            subTitle.className = 'sheet-subhead-title';
            subTitle.textContent = page.title;
            head.append(backBtn, subTitle);
            const items = document.createElement('div');
            items.className = 'bottom-sheet-items';
            for (const row of page.rows) items.appendChild(makeButton(row));
            if (content) items.appendChild(content);
            // A quiet note under the rows, not an action (Add to list: automatic lists fill themselves).
            if (page.note) {
                const note = document.createElement('p');
                note.className = 'bottom-sheet-hint';
                note.setAttribute('role', 'note');
                note.textContent = page.note;
                items.appendChild(note);
            }
            subPage.append(head, items);
            sheet.appendChild(subPage);
            title.hidden = true;
            if (subLine) subLine.hidden = true;
            list.hidden = true;
            items.querySelector<HTMLElement>('.bottom-sheet-item')?.focus({ preventScroll: true });
        };
        const hideSubPage = (): void => {
            if (!subPage) return;
            subPage.remove();
            if (under) {
                subPage = under.page;
                subPage.hidden = false;
                const from = subOpener;
                subOpener = under.opener;
                under = null;
                from?.focus({ preventScroll: true });
                return;
            }
            subPage = null;
            title.hidden = false;
            if (subLine) subLine.hidden = false;
            list.hidden = false;
            subOpener?.focus({ preventScroll: true });
        };
        /** The quiet line with its link under a row ("Export all"). */
        const makeAfter = (after: NonNullable<MenuRow['after']>): HTMLElement => {
            const line = document.createElement('div');
            line.className = 'export-reminder export-reminder--sheet';
            line.id = after.id;
            const text = document.createElement('span');
            text.className = 'export-reminder-text';
            text.textContent = after.text;
            const link = document.createElement('button');
            link.type = 'button';
            link.className = 'link-button export-reminder-link';
            link.setAttribute('role', 'menuitem');
            link.textContent = after.link;
            link.addEventListener('click', () => {
                this.hideBottomSheet();
                after.run();
            });
            line.append(text, link);
            return line;
        };

        const makeTreeButton = (row: TreeRow): HTMLButtonElement => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bottom-sheet-item bottom-sheet-tree-row';
            btn.setAttribute('aria-haspopup', 'true');
            const prefix = document.createElement('span');
            prefix.className = 'bottom-sheet-tree-prefix';
            prefix.textContent = row.prefix;
            const name = document.createElement('span');
            name.className = 'bottom-sheet-tree-name';
            name.textContent = row.name;
            btn.appendChild(prefix);
            btn.appendChild(name);
            if (row.dot) btn.insertAdjacentHTML('beforeend', '<span class="kst-dot" aria-hidden="true"></span>');
            const chevron = document.createElement('span');
            chevron.className = 'bottom-sheet-tree-chevron';
            chevron.setAttribute('aria-hidden', 'true');
            chevron.textContent = '›'; // ›
            btn.appendChild(chevron);
            btn.addEventListener('click', () => {
                this.hideBottomSheet();
                row.run();
            });
            return btn;
        };

        const makeValueButton = (row: ValueRow): HTMLButtonElement => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bottom-sheet-item more-rod-row';
            if (row.id) btn.id = row.id;
            btn.setAttribute('role', 'menuitem');
            btn.setAttribute('aria-haspopup', 'dialog');
            const label = document.createElement('span');
            label.className = 'more-rod-row-label';
            label.textContent = row.label;
            const value = document.createElement('span');
            value.className = 'more-rod-row-value';
            value.textContent = row.value;
            value.title = row.value;
            const chevron = document.createElement('span');
            chevron.className = 'bottom-sheet-tree-chevron';
            chevron.setAttribute('aria-hidden', 'true');
            chevron.textContent = '›';
            btn.append(label, value, chevron);
            btn.addEventListener('click', () => {
                this.hideBottomSheet();
                row.run();
            });
            return btn;
        };

        const makeStorageButton = (row: StorageRow): HTMLButtonElement => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bottom-sheet-item bottom-sheet-storage-row';
            btn.insertAdjacentHTML('beforeend', iconSvg('alert-triangle', { size: 18 }));
            const text = document.createElement('span');
            text.className = 'bottom-sheet-storage-text';
            const title = document.createElement('span');
            title.className = 'bottom-sheet-storage-title';
            title.textContent = row.title;
            text.append(title);
            if (row.sub) {
                const sub = document.createElement('span');
                sub.className = 'bottom-sheet-storage-sub';
                sub.textContent = row.sub;
                text.append(sub);
            }
            // Ctrl+S / ⌘S saves the copy (shown with a mouse only).
            const kbd = document.createElement('kbd');
            kbd.className = 'menu-kbd';
            kbd.dataset.shortcut = 'save';
            const chevron = document.createElement('span');
            chevron.className = 'bottom-sheet-storage-chevron';
            chevron.setAttribute('aria-hidden', 'true');
            chevron.textContent = '\u203a';
            btn.append(text, kbd, chevron);
            btn.setAttribute('role', 'menuitem');
            btn.addEventListener('click', () => {
                this.hideBottomSheet();
                row.run();
            });
            return btn;
        };

        // The research page: the whole research menu in this same sheet (‹ back to the list).
        let researchPage: HTMLElement | null = null;
        let allRow: HTMLButtonElement | null = null;
        const showResearchPage = (): void => {
            if (!researchPage) return;
            title.hidden = true;
            if (subLine) subLine.hidden = true;
            list.hidden = true;
            researchPage.hidden = false;
            // The second level is the whole research menu, "Other actions" open.
            this.setResearchMoreOpen(true);
            this.refreshResearchMenu();
            this.focusResearchMenuItem('first');
        };
        const hideResearchPage = (): void => {
            if (!researchPage || researchPage.hidden) return;
            this.researchNoteMenuWrittenSeen();
            researchPage.hidden = true;
            this.setResearchMoreOpen(false);
            title.hidden = false;
            if (subLine) subLine.hidden = false;
            list.hidden = false;
            const body = researchPage.querySelector<HTMLElement>('#research-sheet-menu');
            if (body) {
                body.innerHTML = '';
                body.dataset.html = '';
            }
            // Drawn in the toolbar's dropdown again (one place at a time).
            this.refreshResearchMenu();
            allRow?.focus({ preventScroll: true });
        };
        const appendResearchGroup = (group: ResearchSheetGroup): void => {
            const r = strings.research;
            const head = document.createElement('div');
            head.className = 'bottom-sheet-section research-sheet-heading';
            head.innerHTML = `<span>${esc(r.menuTitle)}</span>`;
            list.appendChild(head);
            if (group.state) {
                const st = group.state;
                const line = document.createElement('div');
                line.className = `research-sheet-state is-${st.tone}`;
                line.id = 'research-sheet-state';
                const dot = document.createElement('span');
                dot.className = 'research-sheet-state-dot';
                dot.setAttribute('aria-hidden', 'true');
                const text = document.createElement('span');
                text.className = 'research-sheet-state-text';
                text.id = 'research-sheet-state-text';
                text.textContent = st.title;
                line.append(dot, text);
                list.appendChild(line);
            }
            if (group.state?.action) {
                const st = { ...group.state, action: group.state.action };
                const line = list.querySelector<HTMLElement>('#research-sheet-state')!;
                const act = document.createElement('button');
                act.type = 'button';
                act.className = st.action.asLink ? 'research-sync-link' : 'primary btn-sm research-sync-btn';
                act.setAttribute('role', 'menuitem');
                act.setAttribute('aria-describedby', 'research-sheet-state-text');
                if (st.action.research) setResearchOpenLabel(act, st.action.label, { size: 16, ai: st.action.ai });
                else act.textContent = st.action.label;
                if (st.action.showcase) {
                    // The showcase: in sight greyed, a tap says why (the bubble stops the click before it runs).
                    markShowcaseOff(act, st.action.showcase, st.action.label);
                    act.setAttribute('aria-describedby', 'sample-why research-sheet-state-text');
                }
                act.addEventListener('click', () => {
                    this.hideBottomSheet();
                    st.action.run();
                });
                line.appendChild(act);
            }
            for (const row of group.rows) {
                const btn = makeButton({ label: row.label, run: row.run, badge: row.count, warnBadge: true, ai: row.ai, ext: row.ext, ariaLabel: row.ariaLabel, value: row.value, id: row.id });
                if (row.disabled) {
                    // Grey and still read by a screen reader (a disabled button would be skipped).
                    btn.classList.add('is-disabled');
                    btn.setAttribute('aria-disabled', 'true');
                    btn.addEventListener('click', (e) => e.stopImmediatePropagation(), { capture: true });
                }
                if (row.showcase) markShowcaseOff(btn, row.showcase, row.label);
                list.appendChild(btn);
            }
            allRow = document.createElement('button');
            allRow.type = 'button';
            allRow.className = 'bottom-sheet-item research-sheet-all';
            allRow.id = 'research-sheet-all';
            allRow.setAttribute('role', 'menuitem');
            allRow.setAttribute('aria-haspopup', 'menu');
            const label = document.createElement('span');
            label.className = 'bottom-sheet-label';
            label.textContent = r.allActions;
            const chevron = document.createElement('span');
            chevron.className = 'bottom-sheet-tree-chevron';
            chevron.setAttribute('aria-hidden', 'true');
            chevron.textContent = '›';
            allRow.append(label, chevron);
            allRow.addEventListener('click', showResearchPage);
            list.appendChild(allRow);

            researchPage = document.createElement('div');
            researchPage.className = 'sheet-page-research';
            researchPage.hidden = true;
            researchPage.innerHTML = '<div id="research-sheet-menu" class="research-menu-body research-sheet-body" role="menu" aria-labelledby="research-menu-title"></div>';
            researchPage.addEventListener('keydown', (e) => this.researchMenuKeydown(e));
            researchPage.addEventListener('click', (e) => {
                const target = e.target as Element | null;
                if (target?.closest('.research-menu-back')) {
                    hideResearchPage();
                    return;
                }
                // An item done closes the sheet (unless it put another sheet in its place).
                const item = target?.closest('[role="menuitem"]');
                if (!item || item.matches('.research-item-more, #research-item-tools, .research-tools-back, [data-action="cancelLoad"], [data-action="conflicts"]')) return;
                if (this.bottomSheet === overlay) this.hideBottomSheet();
            });
            sheet.appendChild(researchPage);
        };

        for (const block of blocks) {
            if (block.storageRow) list.appendChild(makeStorageButton(block.storageRow));
            if (block.lead) {
                const lead = makeAfter(block.lead);
                lead.classList.add('bottom-sheet-lead');
                lead.hidden = !!block.lead.hidden;
                list.appendChild(lead);
            }
            if (block.note) {
                const note = document.createElement('p');
                note.className = 'bottom-sheet-note';
                note.textContent = block.note;
                list.appendChild(note);
            }
            if (block.quiet) {
                const quiet = document.createElement('p');
                quiet.className = 'bottom-sheet-quiet';
                quiet.textContent = block.quiet;
                list.appendChild(quiet);
            }
            if (block.divider) {
                const divider = document.createElement('div');
                divider.className = 'bottom-sheet-divider';
                divider.setAttribute('role', 'separator');
                list.appendChild(divider);
            }
            if (block.header) {
                const header = document.createElement('div');
                header.className = 'bottom-sheet-section';
                header.textContent = block.header;
                list.appendChild(header);
            }
            if (block.research) appendResearchGroup(block.research);
            if (block.content) list.appendChild(block.content);
            const tileLine = block.tiles && block.rows.length > 0 ? document.createElement('div') : null;
            if (tileLine) {
                tileLine.className = 'bottom-sheet-tiles';
                list.appendChild(tileLine);
            }
            let blockRows: HTMLElement[] = [];
            for (const row of block.rows) {
                blockRows.push((tileLine ?? list).appendChild(makeButton(row)));
                if (row.after) list.appendChild(makeAfter(row.after));
            }
            block.live?.(rows => { blockRows = syncKeyedRows(blockRows, rows.map(makeButton)); });
            if (block.treeRow) list.appendChild(makeTreeButton(block.treeRow));
            if (block.pair) {
                const pairRow = document.createElement('div');
                pairRow.className = 'bottom-sheet-pair';
                if (block.pairLabel) {
                    const label = document.createElement('span');
                    label.className = 'bottom-sheet-pair-label';
                    label.textContent = block.pairLabel;
                    pairRow.appendChild(label);
                    pairRow.setAttribute('role', 'group');
                    pairRow.setAttribute('aria-label', block.pairLabel);
                }
                for (const row of block.pair) {
                    const btn = pairRow.appendChild(makeButton(row));
                    if (btn.classList.contains('sel-opt')) btn.dataset.selForm = 'tile';
                }
                if (block.valueRow && block.valueInPair) pairRow.appendChild(makeValueButton(block.valueRow));
                if (block.pairExtra) pairRow.appendChild(block.pairExtra);
                list.appendChild(pairRow);
            }
            if (block.valueRow && !(block.valueInPair && block.pair)) list.appendChild(makeValueButton(block.valueRow));
        }

        overlay.appendChild(sheet);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) this.hideBottomSheet();
        });
        // Escape on the research page: back to the list, focus on "All research actions" (a second one closes).
        sheet.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && researchPage && !researchPage.hidden) {
                e.preventDefault();
                e.stopPropagation();
                hideResearchPage();
                return;
            }
            // Esc / ← on a second level: back to the list (a second Esc closes).
            if ((e.key === 'Escape' || e.key === 'ArrowLeft') && subPage) {
                e.preventDefault();
                e.stopPropagation();
                hideSubPage();
            }
        });
        this.fillMenuShortcuts(sheet);

        // Swipe-down to dismiss (mirrors the person sheet).
        let dragStartY = 0;
        let dragging = false;
        sheet.addEventListener('touchstart', (e) => {
            dragStartY = e.touches[0].clientY;
            dragging = true;
            sheet.style.transition = 'none';
        }, { passive: true });
        sheet.addEventListener('touchmove', (e) => {
            if (!dragging) return;
            const dy = e.touches[0].clientY - dragStartY;
            if (dy > 0) sheet.style.transform = `translateY(${dy}px)`;
        }, { passive: true });
        sheet.addEventListener('touchend', (e) => {
            // A touch whose start the sheet never saw (a greyed control of the showcase stops it) is no swipe.
            if (!dragging) return;
            dragging = false;
            sheet.style.transition = '';
            const dy = e.changedTouches[0].clientY - dragStartY;
            if (dy > SWIPE_CLOSE_PX) this.hideBottomSheet();
            else sheet.style.transform = '';
        });

        document.body.appendChild(overlay);
        this.bottomSheet = overlay;
        this.bottomSheetOnClose = opts.onClose ?? null;
        // Opened for the research (its state in the toolbar, a narrow window): straight on its page.
        if (opts.research) showResearchPage();
        requestAnimationFrame(() => overlay.classList.add('active'));
    },

    /**
     * The sheet of the portrait picker (touch, a window up to 1024 px; spec
     * 107): the same overlay, handle and swipe-down as the menu sheets, the
     * person's name as its title (`titleHtml`: trusted markup), and an empty
     * body the picker draws itself (returned). A phone held sideways shows it
     * as a panel at the right.
     */
    presentPortraitSheet(titleHtml: string, opts: { label?: string; onClose?: () => void } = {}): HTMLElement {
        const overlay = document.createElement('div');
        overlay.className = 'bottom-sheet-overlay';
        const sheet = document.createElement('div');
        sheet.className = 'bottom-sheet bottom-sheet-menu portrait-pick-sheet';
        sheet.setAttribute('role', 'dialog');
        if (opts.label) sheet.setAttribute('aria-label', opts.label);
        const handle = document.createElement('div');
        handle.className = 'bottom-sheet-handle';
        const title = document.createElement('div');
        title.className = 'bottom-sheet-menu-title';
        title.innerHTML = titleHtml;
        const body = document.createElement('div');
        body.className = 'portrait-pick-body';
        sheet.append(handle, title, body);
        overlay.appendChild(sheet);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) this.hideBottomSheet();
        });
        // Swipe-down to dismiss (a swipe right on a phone held sideways), as the person sheet.
        let startX = 0;
        let startY = 0;
        let dragging = false;
        const side = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia(MQ_PHONE_LANDSCAPE).matches;
        sheet.addEventListener('touchstart', (e) => {
            // The grid scrolls: a drag inside it moves it, not the sheet.
            if ((e.target as Element | null)?.closest?.('.portrait-pick-grid') && sheet.scrollTop > 0) return;
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            dragging = true;
            sheet.style.transition = 'none';
        }, { passive: true });
        sheet.addEventListener('touchmove', (e) => {
            if (!dragging) return;
            const d = side() ? e.touches[0].clientX - startX : e.touches[0].clientY - startY;
            if (d > 0) sheet.style.transform = side() ? `translateX(${d}px)` : `translateY(${d}px)`;
        }, { passive: true });
        sheet.addEventListener('touchend', (e) => {
            if (!dragging) return;
            dragging = false;
            sheet.style.transition = '';
            const d = side() ? e.changedTouches[0].clientX - startX : e.changedTouches[0].clientY - startY;
            if (d > SWIPE_CLOSE_PX) this.hideBottomSheet();
            else sheet.style.transform = '';
        });
        this.noteBottomSheetTrigger();
        this.hideBottomSheet();
        document.body.appendChild(overlay);
        this.bottomSheet = overlay;
        this.bottomSheetOnClose = opts.onClose ?? null;
        requestAnimationFrame(() => overlay.classList.add('active'));
        return body;
    },

    /**
     * Attach a long-press gesture to a card: on a coarse pointer, holding for
     * LONG_PRESS_MS without moving > MOVE_CANCEL_PX opens the bottom sheet and
     * suppresses the following click (so the desktop context menu never fires).
     * A pan (finger drag) cancels the long-press. A long press on one of
     * the card's tabs opens the tab's bubble instead (`onTab` true: it did).
     */
    attachCardLongPress(card: HTMLElement, person: PersonId | ((x: number, y: number) => PersonId | null), onTab?: (x: number, y: number) => boolean): void {
        if (!isCoarsePointer()) return;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let startX = 0, startY = 0, fired = false;

        const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };

        card.addEventListener('touchstart', (e) => {
            // A second finger makes it a pinch: no long-press (its first finger's
            // timer, left running, opened the sheet in the middle of the zoom).
            cancel();
            if (e.touches.length > 1) return;
            const t = e.touches[0];
            startX = t.clientX; startY = t.clientY; fired = false;
            const personId = typeof person === 'function' ? person(startX, startY) : person;
            if (!personId) return;
            timer = setTimeout(() => {
                fired = true;
                ZoomPan.releaseTouch();   // the finger moving on now must not pan under the sheet (the bubble)
                if (onTab?.(startX, startY)) return;
                this.showPersonBottomSheet(personId, true);
            }, LONG_PRESS_MS);
        }, { passive: true });

        card.addEventListener('touchmove', (e) => {
            const t = e.touches[0];
            if (Math.hypot(t.clientX - startX, t.clientY - startY) > MOVE_CANCEL_PX) cancel();
        }, { passive: true });

        card.addEventListener('touchend', (e) => {
            cancel();
            if (fired) {
                e.preventDefault(); // stop the synthetic click
                card.dataset.suppressClick = '1';
                setTimeout(() => { delete card.dataset.suppressClick; }, 400);
            }
        }, { passive: false });

        card.addEventListener('touchcancel', cancel, { passive: true });
    },
});
