/**
 * View mode (spec 153, "Prohlížení"): the app as a viewer of the family tree,
 * without editing, checks or research actions. One rule for the whole app:
 *
 * - the state: the open tree's metadata (`TreeMetadata.viewMode`, kept per
 *   tree) or the open file's envelope (`EmbeddedDataEnvelope.viewMode`: a
 *   gift's app, an HTML export with the switch on), read by
 *   `DataManager.isBrowse()`; `DataManager.isReadOnly()` includes it, so every
 *   read-only gate of the app applies by itself;
 * - one class on the root, `body.browse-mode`, set only by `syncBrowseState`;
 * - one guard for the actions, `guardEdit`: false in view mode, with a notice
 *   (at most once in 5 s) that offers Edit. The data layer refuses an edit
 *   that got past the UI (beginMutation).
 *
 * Turning it on or off never touches the undo history and is no edit of the
 * tree: the tree's metadata, not its data, keeps it.
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { SettingsManager } from '../settings.js';
import { TreeRenderer } from '../renderer.js';
import { strings } from '../strings.js';
import { iconSvg } from '../icons.js';
import { treeSampleKind } from '../tree-row.js';
import { showToast, clearMessageToasts } from './toast.js';
import { showSampleWhy, hideSampleWhy } from './sample-tag.js';
import { browseIntroLabel } from './browse-start-ui.js';
import { uiModule } from './module.js';
import { updateToolbarFit } from './toolbar-fit.js';
import { isPhoneBar } from '../breakpoints.js';

/** Fired on window whenever view mode turns on or off (open views redraw without their edits). */
export const BROWSE_CHANGED_EVENT = 'strom:browse-changed';

/** What a guarded action is: an edit, a research action, a check (hidden quietly) or a dropped file. */
export type BrowseGuardKind = 'edit' | 'research' | 'check' | 'drop';

const NOTICE_GAP_MS = 5000;
let lastNoticeAt = Number.NEGATIVE_INFINITY;
let leaveHandler: (() => void) | null = null;

/** The app is in view mode now (the open tree's or the open file's). */
export function isBrowse(): boolean {
    return DataManager.isBrowse();
}

/** View mode in the person's own app (a stored tree), not in a gift or an exported file. */
export function isBrowseOwn(): boolean {
    return DataManager.isBrowse() && !DataManager.isViewMode();
}

/**
 * "The tree does not change in view mode." with Edit: the first time in an
 * opening, then at most once in 5 s — one counter for keys and dropped files.
 */
export function noticeBrowseBlocked(): void {
    const now = Date.now();
    if (now - lastNoticeAt < NOTICE_GAP_MS) return;
    lastNoticeAt = now;
    showToast(strings.viewMode.blocked, 4000, {
        notice: true,
        action: { label: strings.viewMode.edit, run: () => leaveHandler?.() },
    });
}

/**
 * The one guard of the actions: true when the action may run. In view mode
 * false, with the notice (a check is only left out, without one).
 */
export function guardEdit(kind: BrowseGuardKind = 'edit'): boolean {
    if (!DataManager.isBrowse()) return true;
    if (kind !== 'check') noticeBrowseBlocked();
    return false;
}

/** For tests: the notice counter from the start. */
export function resetBrowseNoticeForTests(): void {
    lastNoticeAt = Number.NEGATIVE_INFINITY;
}

function el<T extends HTMLElement = HTMLElement>(id: string): T | null {
    return typeof document === 'undefined' ? null : document.getElementById(id) as T | null;
}

function button(className: string, html: string, run: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = className;
    b.innerHTML = html;
    b.addEventListener('click', (e) => { e.stopPropagation(); hideSampleWhy(); run(); });
    return b;
}

function text(tag: string, className: string, value: string): HTMLElement {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value;
    return node;
}

export const browseModeMethods = uiModule({
    /** The app is in view mode now. */
    isBrowse(): boolean {
        return DataManager.isBrowse();
    },

    /**
     * View mode can be turned on here: the main window (a satellite takes the
     * main window's state, spec 079), not on a device of the home network
     * (spec 094), not in the sample tree (spec 143: it shows the edits too),
     * with a stored tree open or a file that asks for it.
     */
    browseOffered(): boolean {
        if (SettingsManager.isReadOnly()) return false;
        if (this.phoneResearchActive()) return false;
        if (DataManager.isViewMode()) return DataManager.isBrowseFromFile();
        const id = DataManager.getCurrentTreeId();
        if (!id) return false;
        const meta = TreeManager.getTreeMetadata(id);
        return !!meta && !treeSampleKind(meta);
    },

    /**
     * Put the root class and the places that show the state (toolbar, ⋯ row,
     * Settings row) in line with the state. Called on every data change and
     * after each switch; returns whether the state flipped.
     */
    syncBrowseState(): boolean {
        if (typeof document === 'undefined') return false;
        leaveHandler = () => { void this.leaveBrowse(); };
        const on = DataManager.isBrowse();
        const was = document.body.classList.contains('browse-mode');
        document.body.classList.toggle('browse-mode', on);
        const fromFile = DataManager.isBrowseFromFile();
        document.body.classList.toggle('browse-file', on && fromFile);
        // The "Standalone file" banner only while the file can be edited (1220).
        this.syncEmbeddedBanner();
        const group = el('vw-mode-group');
        if (group && group.hidden === on) {
            group.hidden = !on;
            updateToolbarFit();
        }
        const edit = el('vw-edit-btn');
        if (edit) {
            if (fromFile) edit.dataset.localOnly = '1';
            else delete edit.dataset.localOnly;
        }
        const offered = this.browseOffered();
        const row = el('actions-browse-row');
        if (row) {
            row.hidden = !offered;
            row.setAttribute('aria-checked', String(on));
            row.querySelector('.osw')?.setAttribute('aria-checked', String(on));
        }
        const divider = el('actions-browse-divider');
        if (divider) divider.hidden = !offered;
        this.syncBrowseSettingRow();
        // "⭐ Recommended" for the lists for recipients (spec 189 §11).
        this.syncAlertRecommend();
        if (on !== was) {
            // Whatever edit surface was open closes; the drawing goes without its edits and marks.
            this.hideContextMenu();
            this.hideBottomSheet();
            hideSampleWhy();
            this.refreshUndoRedoToolbar();
            // The research's Send button and marks go with the research menu (K1.3), now, not after a reload.
            this.renderResearchSyncPill();
            if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(BROWSE_CHANGED_EVENT, { detail: { on } }));
        }
        return on !== was;
    },

    /** Settings › Tree display: the row for the open tree (checked, its name), hidden where view mode is not offered. */
    syncBrowseSettingRow(): void {
        const row = el('view-mode-tree-row');
        if (!row) return;
        const offered = this.browseOffered();
        row.hidden = !offered;
        const toggle = el<HTMLInputElement>('view-mode-tree-toggle');
        if (toggle) toggle.checked = DataManager.isBrowse();
        const name = el('view-mode-tree-name');
        if (name) {
            const id = DataManager.getCurrentTreeId();
            const treeName = id ? TreeManager.getTreeMetadata(id)?.name : DataManager.getEmbeddedEnvelope()?.treeName;
            name.textContent = treeName ? ` ${strings.viewMode.settingTree(treeName)}` : '';
        }
    },

    /**
     * The state changed here: root class, toolbar, the drawing and the switcher redrawn. The messages before it
     * go at once (an edit's Undo, the notice's Edit), so the switch's own message shows at once (N1, N7).
     */
    async afterBrowseChange(): Promise<void> {
        this.dismissUndoToast();
        clearMessageToasts();
        this.syncBrowseState();
        this.updateTreeSwitcher();
        await TreeRenderer.renderAsync();
    },

    /** Turn view mode on (the own app) or leave it (Edit). */
    async setBrowse(on: boolean): Promise<void> {
        if (!on) return this.leaveBrowse();
        if (DataManager.isBrowse() || !this.browseOffered()) return;
        const id = DataManager.getCurrentTreeId();
        if (!id || DataManager.isViewMode()) return;
        TreeManager.setViewModeTree(id, true);
        await this.afterBrowseChange();
        showToast(strings.viewMode.onToast, 4000, { notice: true });
    },

    /** The ⋯ row, the More sheet row: flip the state. */
    async toggleBrowse(): Promise<void> {
        await this.setBrowse(!DataManager.isBrowse());
    },

    /** Settings › Tree display: the row's checkbox. */
    async toggleBrowseSetting(on: boolean): Promise<void> {
        await this.setBrowse(on);
        this.syncBrowseSettingRow();
    },

    /**
     * Edit (K2.3): one click, no password, no confirmation. In the own app
     * the tree's view mode goes off. In a gift or a file with the switch the
     * file is saved in this browser first, as a new tree without view mode
     * (the stored-tree dialog of a file saved before stays as it is).
     */
    async leaveBrowse(): Promise<void> {
        hideSampleWhy();
        if (DataManager.isBrowseFromFile()) {
            await this.stayWithFile();
            if (!DataManager.isViewMode()) {
                this.dismissUndoToast();
                clearMessageToasts();
                this.syncBrowseState();
                showToast(strings.viewMode.offToastLocal, 4000, { notice: true });
            }
            return;
        }
        const id = DataManager.getCurrentTreeId();
        if (!id || !TreeManager.isViewModeTree(id)) return;
        TreeManager.setViewModeTree(id, false);
        await this.afterBrowseChange();
        showToast(strings.viewMode.offToast, 4000, { notice: true });
    },

    /** "Save in this browser" in a gift or a file with the switch: saved with view mode kept (spec 153 rozhodnutí). */
    async saveBrowseFileHere(): Promise<void> {
        hideSampleWhy();
        if (!DataManager.isBrowseFromFile()) return;
        await this.importAsNew({ keepBrowse: true });
        this.syncBrowseState();
    },

    /** The toolbar's state tag: the bubble with what view mode is and Edit (in a gift also saving and the hosted app). */
    showBrowseStateBubble(anchor: HTMLElement): void {
        // A phone either way up: the state sheet instead of the bubble (spec 153 §9).
        if (isPhoneBar()) {
            this.showBrowseStateSheet();
            return;
        }
        if (document.getElementById('sample-why') && anchor.getAttribute('aria-expanded') === 'true') {
            hideSampleWhy();
            anchor.setAttribute('aria-expanded', 'false');
            return;
        }
        const v = strings.viewMode;
        const nodes: Node[] = [text('b', '', v.browse), text('span', 'what', v.browseDesc)];
        const fromFile = DataManager.isBrowseFromFile();
        if (fromFile) nodes.push(text('span', 'vw-local', v.localOnly));
        const acts = document.createElement('span');
        acts.className = 'vw-why-acts';
        acts.appendChild(button('vw-why-edit', `${iconSvg('pencil')}<span>${v.edit}</span>`, () => { void this.leaveBrowse(); }));
        // The start again (1221 §3): who does not know where to go clicks the eye; the keyboard back on it.
        const intro = button('vw-why-row', '', () => this.showBrowseStart({ reopen: true, opener: anchor }));
        intro.classList.add('vw-why-intro');
        intro.textContent = browseIntroLabel();
        acts.appendChild(intro);
        nodes.push(acts);
        if (fromFile) {
            const sep = document.createElement('span');
            sep.className = 'vw-why-sep';
            sep.setAttribute('aria-hidden', 'true');
            nodes.push(sep);
            nodes.push(button('vw-why-row', '', () => { void this.saveBrowseFileHere(); }));
            (nodes[nodes.length - 1] as HTMLElement).textContent = v.saveHere;
            const online = button('vw-why-row', '', () => {
                const link = document.getElementById('view-mode-go-online') as HTMLAnchorElement | null;
                link?.click();
            });
            online.textContent = `${v.goOnline} ↗`;
            nodes.push(online);
        }
        const bubble = showSampleWhy(anchor, nodes);
        bubble.setAttribute('role', 'dialog');
        bubble.setAttribute('aria-label', v.browse);
        bubble.classList.add('vw-why');
        anchor.setAttribute('aria-expanded', 'true');
        const observer = new MutationObserver(() => {
            if (!bubble.isConnected) {
                anchor.setAttribute('aria-expanded', 'false');
                observer.disconnect();
            }
        });
        observer.observe(document.body, { childList: true });
        (bubble.querySelector('button') as HTMLButtonElement | null)?.focus();
    },

    /** Edit's hint in a gift or a file (hover, focus): the changes stay in this browser only. */
    showBrowseEditHint(anchor: HTMLElement): void {
        if (!DataManager.isBrowseFromFile()) return;
        if (document.getElementById('sample-why')?.classList.contains('vw-why')) return;
        showSampleWhy(anchor, strings.viewMode.localOnly);
    },

    hideBrowseEditHint(): void {
        const bubble = document.getElementById('sample-why');
        if (bubble && !bubble.classList.contains('vw-why')) hideSampleWhy();
    },
});
