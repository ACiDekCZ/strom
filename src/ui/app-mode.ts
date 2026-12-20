/**
 * app mode UI methods (view mode, embedded mode, version compatibility,
 * cross-tree navigation, audit log). Extracted from the original UIClass;
 */

import { DataManager, auditPersonName } from '../data.js';
import { deviceModeCandidate } from '../device/device-mode.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import type { FanLook } from '../fan-look.js';
import { ZoomPan } from '../zoom.js';
import { TreePreview, TreeCompare } from '../tree-preview.js';
import {
    Person,
    PersonId,
    PartnershipId,
    PartnershipStatus,
    Gender,
    RelationType,
    RelationContext,
    StromData,
    TreeId,
    LastFocusedMarker,
    BranchMarker,
} from '../types.js';
import { LAST_FOCUSED, BRANCH_MARKERS } from '../model-values.js';
import { applyBranchMarkerAttrs } from '../branch-marker-attrs.js';
import { syncBranchMarkerSetting } from './branch-marker-ui.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { parseGedcom, convertToStrom, GedcomConversionResult } from '../ged-parser.js';
import {
    validateJsonImport,
    ValidationResult,
    MergerUI,
    getCurrentMergeInfo,
    listMergeSessionsInfo,
    deleteMergeSession,
    renameMergeSession
} from '../merge/index.js';
import { PersonPicker } from '../person-picker.js';

/** The links to the hosted app that carry the tree name (exported file: view mode, banner, info dialog). */
const GO_ONLINE_LINK_IDS = ['view-mode-go-online', 'go-online-link', 'embedded-info-go-online', 'about-file-go-online'];
/** The "Standalone file" banner closed with its × (stays closed until the page is left). */
let embeddedBannerClosed = false;
/** Keeps --embedded-banner-h in step with the banner's height (it wraps on narrow widths). */
let embeddedBannerWatch: ResizeObserver | null = null;

/** "4. 10. 2026 8:12": a moment in the app's language. */
function formatDateTime(iso: string): string {
    const t = Date.parse(iso);
    return Number.isFinite(t) ? new Date(t).toLocaleString(getCurrentLanguage(), { dateStyle: 'short', timeStyle: 'short' }) : '';
}
import { AppExporter } from '../export.js';
import { SettingsManager } from '../settings.js';
import { PRIVACY_ORDER, type PrivacyMode } from '../privacy.js';
import { ThemeMode, LanguageSetting, AppMode, AuditLog, SurnameDisplay } from '../types.js';
import { APP_VERSION } from '../version.js';
import { importFromFileUrl } from '../pwa.js';
import { normalizeCardDensity } from '../card-fields.js';
import { CryptoSession, isEncrypted, encrypt, decrypt, EncryptedData } from '../crypto.js';
import { validateTreeData, ValidationResult as TreeValidationResult, ValidationIssue } from '../validation.js';
import * as CrossTree from '../cross-tree.js';
import { AuditLogManager } from '../audit-log.js';
import { uiModule } from './module.js';
import { activatedElement, busyLocal, busyToast } from './busy.js';
import { safeFileName } from '../filenames.js';
import { forgetCardTypeCopy } from './card-fields-ui.js';
import { canvasBusy } from './canvas-busy.js';

/**
 * C80, §8: an appearance choice that lays the tree out anew (card type, spacing, titles, surnames, full
 * families). The choice is written at once; the view is drawn again under the canvas overlay ("Calculating the
 * layout…" past 120 ms, painted first), as a switched view is (C5). Resolves when the view is drawn.
 */
export function redrawUnderOverlay(draw: () => Promise<void>): Promise<void> {
    const label = TreeRenderer.getViewMode() === 'map' ? strings.busy.mapCalc : strings.busy.layout;
    return canvasBusy(async ready => { await ready(); await draw(); }, { stateFirst: true, label });
}

export const appModeMethods = uiModule({
    // ---- EMBEDDED MODE INFO ----
    /**
     * Show embedded mode info dialog
     */
    showEmbeddedInfoDialog(): void {
        this.clearDialogStack();
        this.pushDialog('embedded-info-modal');
        document.getElementById('embedded-info-modal')?.classList.add('active');
    },

    /**
     * Close embedded mode info dialog
     */
    closeEmbeddedInfoDialog(): void {
        document.getElementById('embedded-info-modal')?.classList.remove('active');
        this.clearDialogStack();
    },

    /**
     * Export JSON for transferring to online version
     */
    exportJsonForOnline(): void {
        const data = DataManager.exportJSON();
        const dataStr = JSON.stringify(data, null, 2);
        const blob = new Blob([dataStr], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'strom-data.json';
        a.click();
        URL.revokeObjectURL(a.href);
        this.showToast(strings.buttons.exportComplete);
    },

    // ---- VIEW MODE ----
    /**
     * Check if in view mode (proxy to DataManager)
     */
    isViewMode(): boolean {
        return DataManager.isViewMode();
    },

    /**
     * Show the view mode banner
     */
    showViewModeBanner(): void {
        const banner = document.getElementById('view-mode-banner');
        if (banner) {
            banner.classList.add('visible');
        }
        document.body.classList.add('view-mode');

        // Update go-online link with tree name
        this.updateViewModeGoOnlineLink();
    },

    /**
     * Update view mode go-online link with tree name
     */
    updateViewModeGoOnlineLink(): void {
        this.updateGoOnlineLinks();
    },

    /**
     * Hide the view mode banner
     */
    hideViewModeBanner(): void {
        const banner = document.getElementById('view-mode-banner');
        if (banner) {
            banner.classList.remove('visible');
        }
        document.body.classList.remove('view-mode');
    },

    /**
     * Show the existing export dialog (tree from this export already exists)
     */
    async showExistingExportDialog(): Promise<void> {
        const existingTree = DataManager.getExistingTreeFromExport();
        if (existingTree) {
            const nameEl = document.getElementById('existing-export-tree-name');
            if (nameEl) {
                nameEl.textContent = `"${existingTree.name}"`;
            }
        }
        // Changed here after the file was made: said, and Update storage is no longer the default.
        const newer = await DataManager.storedNewerThanEmbedded();
        const note = document.getElementById('existing-export-newer');
        if (note) {
            note.textContent = newer ? strings.viewMode.storedNewer(formatDateTime(newer.changedAt), formatDateTime(newer.exportedAt)) : '';
            note.hidden = !newer;
        }
        const update = document.getElementById('existing-export-update');
        if (update) update.className = newer ? 'danger' : 'primary';
        document.getElementById('existing-export-modal')?.classList.add('active');
    },

    /**
     * Close existing export dialog
     */
    closeExistingExportDialog(): void {
        document.getElementById('existing-export-modal')?.classList.remove('active');
    },

    /**
     * View the stored version (switch to localStorage tree)
     */
    async viewStoredVersion(): Promise<void> {
        this.closeExistingExportDialog();
        // The stored tree may be encrypted: unlock the LOCAL data first.
        if (!await this.ensureLocalUnlocked()) return;
        // The dialog is gone with the choice: the reading as a progress toast past 120 ms (§1).
        await busyToast(strings.busy.generic, async () => {
            await DataManager.switchToStoredVersion();
            this.hideViewModeBanner();
            await TreeRenderer.renderAsync();
        });
        ZoomPan.centerOnFocusWithContext();
    },

    /**
     * View the embedded version (stay in view mode)
     */
    async viewEmbeddedVersion(): Promise<void> {
        this.closeExistingExportDialog();
        // Already in view mode, just render
        await TreeRenderer.renderAsync();
        ZoomPan.centerOnFocusWithContext();
    },

    /**
     * Update stored version with embedded data
     */
    async updateStoredVersion(): Promise<void> {
        this.closeExistingExportDialog();
        // The stored tree has newer changes: replacing them is asked (a backup is kept).
        const newer = await DataManager.storedNewerThanEmbedded();
        if (newer && !await this.showConfirm(
            strings.viewMode.storedNewerConfirm(formatDateTime(newer.changedAt), formatDateTime(newer.exportedAt)),
            strings.viewMode.storedNewerTitle, { confirmLabel: strings.viewMode.updateStored, variant: 'danger' })) return;
        if (!await this.ensureLocalUnlocked()) return;
        await busyToast(strings.busy.saving, () => DataManager.importFromViewMode('update'));
        this.hideViewModeBanner();
        this.showToast(strings.viewMode.updateSuccess);
        await TreeRenderer.renderAsync();
        ZoomPan.centerOnFocusWithContext();
    },

    /**
     * Show the view mode import dialog (from view mode banner)
     */
    showViewModeImportDialog(): void {
        const envelope = DataManager.getEmbeddedEnvelope();
        if (envelope) {
            const nameEl = document.getElementById('import-view-mode-tree-name');
            if (nameEl) {
                nameEl.textContent = `"${envelope.treeName}"`;
            }
        }
        document.getElementById('import-view-mode-modal')?.classList.add('active');
    },

    /**
     * Close import view mode dialog
     */
    closeImportViewModeDialog(): void {
        document.getElementById('import-view-mode-modal')?.classList.remove('active');
    },

    /**
     * View-mode banner "Stay with this file": keep the file in this browser.
     * When a tree from this very export is already stored, offer that tree
     * again (view / update) instead of silently adding another copy (V7) —
     * closing the offer and clicking the banner used to duplicate the tree.
     */
    async stayWithFile(): Promise<void> {
        if (DataManager.getExistingTreeFromExport()) {
            this.showExistingExportDialog();
            return;
        }
        await this.importAsNew();
    },

    /**
     * Import embedded trees to storage (handles both single and multiple trees)
     * Always creates new trees, adds date suffix if name already exists
     */
    async importAsNew(opts: { keepBrowse?: boolean } = {}): Promise<void> {
        this.closeImportViewModeDialog();
        this.closeExistingExportDialog();
        // New trees are written encrypted when local encryption is on — the
        // local session must be unlocked (the file's own password never is).
        if (!await this.ensureLocalUnlocked()) return;

        // Import all embedded trees (works for single tree too); the dialog is gone: a progress toast past 120 ms (§1).
        const result = await busyToast(strings.busy.importing, () => DataManager.importAllEmbeddedTrees(opts));
        this.hideViewModeBanner();

        if (result.imported > 1) {
            this.showToast(strings.viewMode.importAllSuccess(result.imported));
        } else {
            this.showToast(strings.viewMode.importSuccess);
        }

        this.updateTreeSwitcher();
        await TreeRenderer.renderAsync();
        ZoomPan.centerOnFocusWithContext();
    },

    /**
     * Import as copy
     */
    async importAsCopy(): Promise<void> {
        this.closeImportViewModeDialog();
        if (!await this.ensureLocalUnlocked()) return;
        await busyToast(strings.busy.importing, () => DataManager.importFromViewMode('copy'));
        this.hideViewModeBanner();
        this.showToast(strings.viewMode.importSuccess);
        this.updateTreeSwitcher();
        await TreeRenderer.renderAsync();
        ZoomPan.centerOnFocusWithContext();
    },

    /**
     * Initialize view mode UI based on DataManager state
     * Called after init to set up view mode banner if needed
     */
    initViewMode(): void {
        // First check for newer version data (embedded)
        if (DataManager.hasNewerVersionData()) {
            const source = DataManager.getNewerVersionSource();
            if (source === 'embedded') {
                this.showNewerVersionViewModeDialog();
            }
            return;
        }

        if (DataManager.isViewMode()) {
            // Check if import is blocked due to version
            if (DataManager.isImportBlocked()) {
                this.showViewModeBannerNoImport();
            } else {
                // A gift's app or an export with the switch (spec 153 §7):
                // view mode instead of the file's read-only bar.
                if (DataManager.isBrowseFromFile()) {
                    this.syncBrowseState();
                    // The state bubble's "Go to stromapp.info" carries the tree's name.
                    this.updateViewModeGoOnlineLink();
                } else this.showViewModeBanner();
                // Update tree switcher to show embedded trees
                this.updateTreeSwitcher();
                // Reopening a file already saved locally offers that tree
                // instead of silently adding another copy (V7). A reply to
                // one of my shares keeps its merge offer.
                const envelope = DataManager.getEmbeddedEnvelope();
                const isReply = !!envelope?.replyToExportId
                    && !!TreeManager.findTreeBySharedExportId(envelope.replyToExportId);
                if (!isReply && DataManager.getExistingTreeFromExport()) {
                    this.showExistingExportDialog();
                } else {
                    // Collaboration surfaces (reply-merge offer / welcome screen)
                    // sit on top of the regular view-mode banner.
                    this.maybeShowShareSurface();
                }
            }
        }
        // Local trees saved from a shared file show the collaboration bar.
        this.updateCollabBar();
    },

    // ---- VERSION COMPATIBILITY ----
    /**
     * Show newer version warning dialog for view mode (allows viewing, blocks import)
     */
    showNewerVersionViewModeDialog(): void {
        const info = DataManager.getNewerVersionInfo();

        const yourVersionEl = document.getElementById('viewmode-your-version');
        const dataVersionEl = document.getElementById('viewmode-data-version');

        if (yourVersionEl) {
            yourVersionEl.textContent = String(info?.currentVersion ?? 1);
        }
        if (dataVersionEl) {
            dataVersionEl.textContent = String(info?.dataVersion ?? '?');
        }

        document.getElementById('newer-version-viewmode-modal')?.classList.add('active');
    },

    /**
     * Close newer version view mode dialog
     */
    closeNewerVersionViewMode(): void {
        document.getElementById('newer-version-viewmode-modal')?.classList.remove('active');
    },

    /**
     * View newer version data in read-only mode (import will be blocked)
     */
    async viewNewerVersionData(): Promise<void> {
        document.getElementById('newer-version-viewmode-modal')?.classList.remove('active');
        DataManager.viewNewerVersionData();

        // Show view mode banner (without import button functional)
        this.showViewModeBannerNoImport();

        await TreeRenderer.renderAsync();
        ZoomPan.centerOnFocusWithContext();
    },

    /**
     * Show view mode banner with import disabled
     */
    showViewModeBannerNoImport(): void {
        const banner = document.getElementById('view-mode-banner');
        if (banner) {
            banner.classList.add('visible');
        }
        document.body.classList.add('view-mode');

        // Disable import button
        const importBtn = document.getElementById('view-mode-import-btn');
        if (importBtn) {
            importBtn.setAttribute('disabled', 'true');
            importBtn.textContent = strings.validation.importBlocked;
            importBtn.onclick = () => {
                this.showAlert(strings.validation.importBlockedNewer, 'warning');
            };
        }
    },

    /**
     * A tree a newer app saved is open (at start or switched to): it is
     * read-only — `data-newer` hides the edit entry points like locked data —
     * and a bar says why and how to get out (update the app). The bar comes
     * once per opening of such a tree and goes when another tree opens.
     * Called on every data change.
     */
    syncNewerDataState(): void {
        const newer = DataManager.isNewerData();
        const was = document.body.classList.contains('data-newer');
        document.body.classList.toggle('data-newer', newer);
        const treeId = newer ? DataManager.getCurrentTreeId() : null;
        if (newer && !was) {
            // Close whatever edit surface was open on the previous tree.
            this.hideContextMenu();
            this.hideBottomSheet();
        }
        if (newer !== was) this.refreshUndoRedoToolbar();
        if (treeId === this.newerNoticeTreeId) return;
        this.newerNoticeTreeId = treeId;
        if (treeId) this.showStorageNotice('newer-data-notice', strings.storageSafety.newerReadOnly);
        else document.getElementById('newer-data-notice')?.remove();
    },

    /** The UI language changed: the read-only bar, while it stands, says it in the new one. */
    retranslateNewerDataNotice(): void {
        const el = document.getElementById('newer-data-notice');
        if (!el) return;
        const text = el.querySelector(':scope > span');
        if (text) text.textContent = strings.storageSafety.newerReadOnly;
        el.querySelector('.pwa-update-close')?.setAttribute('aria-label', strings.buttons.close);
    },

    /**
     * Check JSON version before import
     * @returns true if OK to import, false if blocked
     */
    checkJsonVersionBeforeImport(data: StromData): boolean {
        const check = DataManager.checkJsonVersion(data);
        if (!check.compatible) {
            const message = strings.validation.jsonNewerVersion
                .replace('%d', String(check.dataVersion))
                .replace('%d', String(check.currentVersion));
            this.showAlert(message, 'error');
            return false;
        }
        return true;
    },

    // ---- EMBEDDED MODE ----
    /**
     * Initialize embedded mode based on detected app mode
     */
    initEmbeddedMode(mode: AppMode): void {
        this.appMode = mode;
        this.refreshGoOnlineLinksOnClick();

        // A device of the home network (spec 094 P3): the app at the research's gateway is no standalone file.
        if (mode === 'embedded' && !deviceModeCandidate()) {
            this.showEmbeddedBanner();
            this.updateExportButtonForEmbedded();
            this.setupBeforeUnloadWarning();
        }
    },

    /**
     * Show the embedded mode banner
     */
    showEmbeddedBanner(): void {
        document.body.classList.add('embedded-mode');
        this.syncEmbeddedBanner();

        // Update go-online links with tree name parameter
        this.updateGoOnlineLinks();
    },

    /**
     * Update every go-online link (view mode button, banner, info dialog) with
     * the tree name in the URL: the tree shown from the file while viewing it,
     * else the active tree of the file's own storage.
     */
    updateGoOnlineLinks(): void {
        const treeName = DataManager.getCurrentEmbeddedTreeName() || TreeManager.getActiveTreeMetadata()?.name;
        if (!treeName) return;

        const url = importFromFileUrl(treeName, location.hostname, APP_VERSION);
        for (const id of GO_ONLINE_LINK_IDS) {
            document.getElementById(id)?.setAttribute('href', url);
        }
    },

    /** The tree may change after the links were set (imported, switched): each click takes the current one. */
    refreshGoOnlineLinksOnClick(): void {
        for (const id of GO_ONLINE_LINK_IDS) {
            document.getElementById(id)?.addEventListener('click', () => this.updateGoOnlineLinks());
        }
    },

    /**
     * Hide the embedded mode banner
     */
    hideEmbeddedBanner(): void {
        embeddedBannerClosed = true;
        this.syncEmbeddedBanner();
        // Keep embedded-mode class on body for potential other UI adjustments
    },

    /**
     * The "Standalone file" banner shows in a standalone file while it can be edited, unless closed (1220):
     * never in View mode (a gift opens in it; the separate storage is told in About), shown after Edit.
     */
    syncEmbeddedBanner(): void {
        const banner = document.getElementById('embedded-mode-banner');
        if (!banner) return;
        const show = document.body.classList.contains('embedded-mode') && !embeddedBannerClosed && !DataManager.isBrowse();
        banner.classList.toggle('visible', show);
        // Its height for the bars that go under it (the depth steppers' panel and badge, index.html).
        const measure = (): void => {
            if (banner.offsetHeight) document.documentElement.style.setProperty('--embedded-banner-h', `${banner.offsetHeight}px`);
        };
        measure();
        if (show && !embeddedBannerWatch && typeof ResizeObserver !== 'undefined') {
            embeddedBannerWatch = new ResizeObserver(measure);
            embeddedBannerWatch.observe(banner);
        }
    },

    /**
     * Update export button text/title for embedded mode
     */
    updateExportButtonForEmbedded(): void {
        // Update toolbar export button title
        const exportBtn = document.querySelector('.toolbar-buttons .menu-btn[onclick*="showExportMenu"]');
        if (exportBtn) {
            exportBtn.setAttribute('title', strings.embeddedMode.saveFileTitle);
        }
    },

    /**
     * Setup beforeunload warning for embedded mode
     */
    setupBeforeUnloadWarning(): void {
        window.addEventListener('beforeunload', (e) => {
            if (this.hasUnsavedChanges()) {
                e.preventDefault();
                e.returnValue = strings.embeddedMode.unsavedWarning;
                return e.returnValue;
            }
        });
    },

    /**
     * Mark that data has changed (call after any data modification)
     */
    markDataChanged(): void {
        this.lastChangeTime = Date.now();
    },

    /**
     * Mark that data was exported (call after successful export)
     */
    markExported(): void {
        this.lastExportTime = Date.now();
    },

    /**
     * Check if there are unsaved changes since last export
     */
    hasUnsavedChanges(): boolean {
        return this.lastChangeTime > this.lastExportTime;
    },

    /**
     * Get current app mode
     */
    getAppMode(): AppMode {
        return this.appMode;
    },

    // ---- CROSS-TREE NAVIGATION ----
    /**
     * Switch to another tree and focus on a specific person
     * Used for cross-tree link navigation
     */
    async switchToTreeAndFocus(treeId: TreeId, personId: PersonId): Promise<void> {
        // Switch to the target tree
        if (await DataManager.switchTree(treeId)) {
            // Update UI to reflect tree switch
            this.updateTreeSwitcher();

            // Re-render the tree
            TreeRenderer.restoreFromSession();
            await TreeRenderer.renderAsync();

            // Focus on the person
            TreeRenderer.setFocus(personId, false);

            // Center view on the person
            ZoomPan.centerOnPerson(personId);
        }
    },

    /**
     * Cross-tree chooser: when a person matches persons in more than one other
     * tree, clicking the badge opens this small floating menu so the user can
     * pick which tree to switch to (instead of blindly cycling). A single
     * match switches directly and never opens the chooser.
     *
     * Modelled on the card context menu (floating, position: fixed, appended
     * to <body>): closes on outside click, canvas pan/zoom (mousedown/touch/
     * wheel outside the menu), Escape (see the keydown handler in ui/misc.ts)
     * and re-render (renderer calls hideCrossTreeChooser()).
     */
    showCrossTreeChooser(matches: CrossTree.CrossTreeMatch[], anchor: HTMLElement): void {
        this.hideCrossTreeChooser();
        if (matches.length === 0) return;

        const menu = document.createElement('div');
        menu.className = 'cross-tree-chooser';
        // User data (tree + person names) is escaped and carried via a data
        // attribute index, never interpolated into inline handlers.
        const header = `<div class="cross-tree-chooser-header">${this.escapeHtml(strings.crossTree.chooserHeader)}</div>`;
        const rows = matches.map((m, i) =>
            `<div class="cross-tree-chooser-item" data-index="${i}" role="button" tabindex="0">
                <div class="cross-tree-chooser-tree">${this.escapeHtml(m.treeName)}</div>
                <div class="cross-tree-chooser-person">${this.escapeHtml(m.personName)}</div>
                <div class="cross-tree-chooser-reason">${this.escapeHtml(CrossTree.matchReasonsText(m))}</div>
            </div>`
        ).join('');
        menu.innerHTML = header + rows;

        // Initial position: left-aligned to the badge, just below it.
        const rect = anchor.getBoundingClientRect();
        menu.style.left = `${rect.left}px`;
        menu.style.top = `${rect.bottom + 6}px`;

        menu.querySelectorAll('.cross-tree-chooser-item').forEach(item => {
            const choose = () => {
                const idx = parseInt((item as HTMLElement).dataset.index ?? '', 10);
                const match = matches[idx];
                this.hideCrossTreeChooser();
                if (match) void this.switchToTreeAndFocus(match.treeId, match.personId);
            };
            item.addEventListener('click', choose);
            item.addEventListener('keydown', (e) => {
                const ke = e as KeyboardEvent;
                if (ke.key === 'Enter' || ke.key === ' ') {
                    ke.preventDefault();
                    choose();
                }
            });
        });

        document.body.appendChild(menu);
        this.crossTreeChooser = menu;

        // Keep the menu on screen (mirror of the context menu adjustment).
        requestAnimationFrame(() => {
            const menuRect = menu.getBoundingClientRect();
            const padding = 10;
            let left = parseFloat(menu.style.left);
            let top = parseFloat(menu.style.top);
            if (menuRect.right > window.innerWidth - padding) {
                left = window.innerWidth - menuRect.width - padding;
            }
            if (left < padding) left = padding;
            if (menuRect.bottom > window.innerHeight - padding) {
                // No room below → flip above the badge.
                top = Math.max(padding, rect.top - menuRect.height - 6);
            }
            if (top < padding) top = padding;
            menu.style.left = `${left}px`;
            menu.style.top = `${top}px`;
        });

        // Outside click / canvas pan / wheel zoom closes the chooser.
        this.crossTreeChooserCloseHandler = (e: Event) => {
            const target = e.target as Node;
            if (this.crossTreeChooser && this.crossTreeChooser.contains(target)) return;
            this.hideCrossTreeChooser();
        };
        setTimeout(() => {
            document.addEventListener('mousedown', this.crossTreeChooserCloseHandler!, true);
            document.addEventListener('touchstart', this.crossTreeChooserCloseHandler!, true);
            document.addEventListener('wheel', this.crossTreeChooserCloseHandler!, true);
        }, 10);
    },

    hideCrossTreeChooser(): void {
        if (this.crossTreeChooserCloseHandler) {
            document.removeEventListener('mousedown', this.crossTreeChooserCloseHandler, true);
            document.removeEventListener('touchstart', this.crossTreeChooserCloseHandler, true);
            document.removeEventListener('wheel', this.crossTreeChooserCloseHandler, true);
            this.crossTreeChooserCloseHandler = null;
        }
        if (this.crossTreeChooser) {
            this.crossTreeChooser.remove();
            this.crossTreeChooser = null;
        }
    },

    // ---- AUDIT LOG ----
    toggleAuditLog(enabled: boolean): void {
        AuditLogManager.setEnabled(enabled);
        const status = document.getElementById('audit-log-status');
        if (status) {
            status.textContent = enabled
                ? strings.auditLog.enabled
                : strings.auditLog.disabled;
        }
    },

    toggleSuggestDuplicates(enabled: boolean): void {
        SettingsManager.setSuggestDuplicates(enabled);
    },

    toggleMinimap(enabled: boolean): void {
        SettingsManager.setMinimap(enabled);
        this.updateMinimap();
    },

    toggleGenLabels(enabled: boolean): void {
        SettingsManager.setGenLabels(enabled);
        this.updateGenLabels();
    },

    toggleZoomControls(enabled: boolean): void {
        SettingsManager.setZoomControls(enabled);
        this.updateViewModeUI(); // owns the zoom-controls visibility
    },

    toggleBranchLegend(enabled: boolean): void {
        SettingsManager.setBranchLegend(enabled);
        this.updateViewModeUI(); // owns the legend visibility
    },

    /**
     * Turning this off withdraws consent: no further place names are sent.
     * Coordinates already found stay in the tree — they are the user's data now.
     */
    toggleGeocoding(enabled: boolean): void {
        SettingsManager.setGeocodingAllowed(enabled);
    },

    toggleAdvancedFields(enabled: boolean): void {
        SettingsManager.setAdvancedFields(enabled);
    },

    toggleImportImages(enabled: boolean): void {
        SettingsManager.setImportImages(enabled);
    },

    /** Settings → Data → Web photos in outputs (spec 145 T8, 1129): 'embed' in the file (default), 'load' from the web or 'link' only. */
    setOutputWebPhotos(value: string): void {
        SettingsManager.setOutputWebPhotosMode(value === 'link' ? 'link' : value === 'load' ? 'load' : 'embed');
    },

    /** Settings → Data → House location in outputs (spec 145 T10): 'show' (default) or 'hide'. */
    setOutputHouseLocation(value: string): void {
        SettingsManager.setOutputHouseLocation(value !== 'hide');
    },

    /** Settings → Data → Fact reliability in outputs (spec 167 §4): the outputs' switch "Fact reliability" starts from it. */
    setOutputReliability(on: boolean): void {
        SettingsManager.setOutputReliability(on);
    },

    /** Settings → Data → Protecting living people in outputs (spec 151 §10): the mode the outputs start with. */
    setOutputPrivacy(value: string): void {
        if ((PRIVACY_ORDER as readonly string[]).includes(value)) SettingsManager.setOutputPrivacy(value as PrivacyMode);
    },

    toggleFamilyButton(enabled: boolean): void {
        SettingsManager.setFamilyButton(enabled);
        this.updateViewModeUI(); // owns the toolbar family-button visibility
    },

    /** Card type: the cards change their size, the view keeps its anchor card in place (spec 069 D3). */
    setCardDensity(density: string): Promise<void> {
        SettingsManager.setCardDensity(normalizeCardDensity(density));
        forgetCardTypeCopy();
        const drawn = redrawUnderOverlay(() => TreeRenderer.renderKeepingView());
        this.renderCardSignalSettings();
        return drawn;
    },

    /**
     * Settings > Person card > Spacing (spec 069 §1): the tree behind the
     * open dialog is drawn again at once, its anchor card kept in place (D3).
     */
    setTreeSpacing(spacing: string): Promise<void> {
        SettingsManager.setTreeSpacing(spacing === 'dense' ? 'dense' : 'normal');
        this.syncTreeSpacingSetting();
        return redrawUnderOverlay(() => TreeRenderer.renderKeepingView());
    },

    toggleFanKekule(enabled: boolean): void {
        SettingsManager.setFanKekule(enabled);
        TreeRenderer.render();
    },

    /**
     * Settings › Fan (spec 118 §10): the default look kept on the device at
     * once; the fan follows only while its current look was the default (a
     * look changed in the Appearance panel stays).
     */
    setFanDefaultLook(field: 'style' | 'rodScope' | 'content' | 'portraits', value: string | boolean): void {
        TreeRenderer.setFanLookDefault({ [field]: value } as Partial<FanLook>);
        this.syncFanDefaultSetting();
    },

    /** Titles of the name on cards and in lists: the view is drawn again (card names, their widths). */
    toggleShowTitles(enabled: boolean): Promise<void> {
        SettingsManager.setShowTitles(enabled);
        // The later choice wins over an author's default (spec 166 C23).
        DataManager.dropAuthorNames('titlesShown');
        return redrawUnderOverlay(() => TreeRenderer.renderAsync());
    },

    /** The reliability marks on the person card (spec 066 §2f): an open card is marked again. */
    toggleReliabilityCard(enabled: boolean): void {
        SettingsManager.setReliabilityCard(enabled);
        this.refreshPersonReliability();
    },

    /** Settings > Surname display: redraw everything that shows names. */
    setSurnameDisplay(display: SurnameDisplay): Promise<void> {
        SettingsManager.setSurnameDisplay(display);
        // The later choice wins over an author's default (spec 166 C23).
        DataManager.dropAuthorNames('surnameDisplay');
        this.syncSurnameDisplaySetting();
        const drawn = redrawUnderOverlay(() => TreeRenderer.renderAsync());
        this.refreshSearch();
        if (this.relationshipsPanelPersonId) this.refreshRelationshipsPanel();
        return drawn;
    },

    /** The ⇄ N pill (Settings → Show on card → Links): the switch there follows, the view is drawn again. */
    toggleCrossTreeBadges(enabled: boolean): void {
        SettingsManager.setCrossTreeBadges(enabled);
        const box = document.querySelector<HTMLInputElement>('#card-signals-settings input[data-signal="crossTree"]');
        if (box) box.checked = enabled;
        TreeRenderer.render();
    },

    /** Lineage marker shape (spec 112, R1): the cards are drawn again with it; the Settings' rows follow. */
    setBranchMarker(marker: BranchMarker): void {
        if (!(BRANCH_MARKERS as readonly string[]).includes(marker)) return;
        SettingsManager.setBranchMarker(marker);
        syncBranchMarkerSetting(marker, SettingsManager.isBranchTintOn());
        this.applyBranchMarkerAttrs();
        TreeRenderer.render();   // re-render to add/remove the markers
        this.updateViewModeUI(); // owns the legend visibility
    },

    /** Tint the marked cards in their lineage colour, with any shape or alone. */
    setBranchTint(on: boolean): void {
        SettingsManager.setBranchTint(on);
        syncBranchMarkerSetting(SettingsManager.getBranchMarker(), on);
        this.applyBranchMarkerAttrs();
        TreeRenderer.render();
        this.updateViewModeUI();
    },

    /** The marker's state on <body> (shape, tint, tag letters, the screen reader's texts) from the settings. */
    applyBranchMarkerAttrs(): void {
        applyBranchMarkerAttrs(SettingsManager.getBranchMarker(), SettingsManager.isBranchTintOn());
    },

    /** Badge toggle in the descendants view: flip ad hoc and re-render. */
    toggleDescendantsFullFamilies(): Promise<void> {
        TreeRenderer.setDescendantsFullFamilies(!TreeRenderer.isDescendantsFullFamilies());
        // The chart width changes markedly when step-families appear/vanish, so
        // re-frame once the new cards are in the DOM (keeps the focus visible).
        const drawn = redrawUnderOverlay(() => TreeRenderer.renderAsync().then(() => TreeRenderer.centerForViewMode()));
        this.updateViewModeUI(); // toggle state at once; the badge count again from the drawn view
        return drawn.then(() => this.updateViewModeUI());
    },

    /** Settings default: also applies immediately as the current choice. */
    setDescendantsFullFamiliesDefault(enabled: boolean): void {
        SettingsManager.setDescendantsFullFamiliesDefault(enabled);
        TreeRenderer.setDescendantsFullFamilies(enabled);
        if (TreeRenderer.getViewMode() === 'descendants') {
            void redrawUnderOverlay(() => TreeRenderer.renderAsync()).then(() => this.updateViewModeUI());
            this.updateViewModeUI();
        }
    },

    toggleOnThisDay(enabled: boolean): void {
        SettingsManager.setOnThisDay(enabled);
        if (!enabled) this.dismissOnThisDay();
    },

    toggleOnThisDayAllTrees(enabled: boolean): void {
        SettingsManager.setOnThisDayAllTrees(enabled);
        // A card from another tree must not stay when that is switched off.
        if (!enabled && document.getElementById('otd-card')?.dataset.treeId) this.dismissOnThisDay();
    },

    toggleDeathAnniversaries(enabled: boolean): void {
        SettingsManager.setDeathAnniversaries(enabled);
        this.updateTreeSwitcher();   // badge count may change
    },

    showAuditLogDialog(treeId?: TreeId | string, parentDialogId?: string): void {
        const modal = document.getElementById('audit-log-modal');
        if (!modal) return;

        const targetTreeId = (treeId || DataManager.getCurrentTreeId()) as TreeId;
        if (!targetTreeId) return;

        // Store target tree id for clear action
        modal.dataset.treeId = targetTreeId;

        // The title stays the plain "Change history"; the tree name and the
        // entry count live in the subtitle, set while rendering the entries.
        const titleEl = modal.querySelector('.audit-log-title-text');
        if (titleEl) titleEl.textContent = strings.auditLog.title;

        this.renderAuditLogEntries(targetTreeId);

        // Handle dialog stack for ESC navigation
        this.clearDialogStack();
        if (parentDialogId) {
            this.pushDialog(parentDialogId);
            this.closeDialogById(parentDialogId);
        }
        this.pushDialog('audit-log-modal');
        modal.classList.add('active');
    },

    async renderAuditLogEntries(treeId: TreeId): Promise<void> {
        const listEl = document.getElementById('audit-log-list');
        if (!listEl) return;

        const log = await AuditLogManager.load(treeId);
        const treeName = TreeManager.getTreeMetadata(treeId)?.name ?? '';

        // Subtitle: "{tree} · {n} entries" (the standalone count row is gone).
        const subtitleEl = document.getElementById('audit-log-count');
        if (subtitleEl) {
            const count = strings.auditLog.entries(log.entries.length);
            subtitleEl.textContent = treeName ? `${treeName} · ${count}` : count;
        }

        // Export/clear act on the log; there is nothing to do when it is empty.
        const clearBtn = document.getElementById('audit-log-clear') as HTMLButtonElement | null;
        const exportBtn = document.getElementById('audit-log-export') as HTMLButtonElement | null;
        const isEmpty = log.entries.length === 0;
        if (clearBtn) clearBtn.disabled = isEmpty;
        if (exportBtn) exportBtn.disabled = isEmpty;

        if (isEmpty) {
            listEl.innerHTML = `<div class="audit-log-empty">${strings.auditLog.empty}</div>`;
            return;
        }

        // Newest first, grouped under a day header (Today / Yesterday / date).
        const entries = [...log.entries].reverse();
        let html = '';
        let lastDayKey = '';
        for (const entry of entries) {
            const date = new Date(entry.t);
            const dayKey = this.auditLogDayKey(date);
            if (dayKey !== lastDayKey) {
                html += `<div class="audit-log-day">${this.escapeHtml(this.auditLogDayLabel(date))}</div>`;
                lastDayKey = dayKey;
            }
            const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const { glyph, cls } = this.auditLogGlyph(entry.a);
            html += `
                <div class="audit-log-entry">
                    <span class="audit-log-time">${this.escapeHtml(timeStr)}</span>
                    <span class="audit-log-icon ${cls}">${glyph}</span>
                    <span class="audit-log-desc">${this.escapeHtml(entry.d)}</span>
                </div>
            `;
        }

        listEl.innerHTML = html;
    },

    /** Local-midnight key so entries on the same calendar day group together. */
    auditLogDayKey(date: Date): string {
        return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    },

    /** "Today" / "Yesterday" / a localised day-and-month (e.g. "15 July"). */
    auditLogDayLabel(date: Date): string {
        const now = new Date();
        const key = this.auditLogDayKey(date);
        if (key === this.auditLogDayKey(now)) return strings.auditLog.today;
        const yesterday = new Date(now);
        yesterday.setDate(now.getDate() - 1);
        if (key === this.auditLogDayKey(yesterday)) return strings.auditLog.yesterday;
        const curLang = getCurrentLanguage();
        const locale = curLang === 'cs' ? 'cs-CZ' : curLang === 'de' ? 'de-DE' : curLang === 'pl' ? 'pl-PL' : 'en-US';
        const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' };
        if (date.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
        return date.toLocaleDateString(locale, opts);
    },

    /** Action → inline SVG glyph + a colour class. Inline SVG (not a font glyph)
     *  so the mark is monochrome and obeys `color` in every browser — a bare
     *  dingbat/arrow character renders as a colour emoji on macOS/iOS and ignores CSS colour.
     *  Shapes keep the established mapping: pencil, plus, minus, swap, alert, download. */
    auditLogGlyph(action: string): { glyph: string; cls: string } {
        const svg = (paths: string): string =>
            `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
        if (action.includes('update')) {  // pencil
            return { glyph: svg('<path d="M4 20l4-.8L19 8.2a2 2 0 0 0-2.8-2.8L3.8 16z"/><path d="M14 7l3 3"/>'), cls: 'accent' };
        }
        if (action.includes('delete') || action.includes('remove') || action.includes('clean')) {  // minus
            return { glyph: svg('<path d="M5 12h14"/>'), cls: 'danger' };
        }
        if (action.includes('merge')) {  // ⇄
            return { glyph: svg('<path d="M4 9h13M14 6l3 3-3 3"/><path d="M20 15H7M10 12l-3 3 3 3"/>'), cls: 'muted' };
        }
        if (action === 'data.clear') {  // !
            return { glyph: svg('<path d="M12 4v9"/><path d="M12 18h.01"/>'), cls: 'danger' };
        }
        if (action === 'data.load' || action === 'data.import') {  // ↓
            return { glyph: svg('<path d="M12 4v14M6 12l6 6 6-6"/>'), cls: 'muted' };
        }
        return { glyph: svg('<path d="M12 5v14M5 12h14"/>'), cls: 'primary' };  // ＋
    },

    closeAuditLogDialog(): void {
        document.getElementById('audit-log-modal')?.classList.remove('active');
        this.returnToParentDialog();
    },

    async exportAuditLogTxt(): Promise<void> {
        const modal = document.getElementById('audit-log-modal');
        const treeId = modal?.dataset.treeId as TreeId;
        if (!treeId) return;

        // The dialog's button carries the reading of the history (§1).
        const log = await busyLocal(activatedElement(), strings.busy.saving, () => AuditLogManager.load(treeId),
            () => ({ ok: false, kind: 'error', text: strings.busy.fileSaveFailed, retry: () => { void this.exportAuditLogTxt(); } }));
        if (!log || log.entries.length === 0) return;

        const treeMeta = TreeManager.getTreeMetadata(treeId);
        const treeName = treeMeta?.name || 'tree';

        const lines: string[] = [];
        lines.push(`${strings.auditLog.title} — ${treeName}`);
        lines.push(`${strings.auditLog.entries(log.entries.length)}`);
        lines.push('');

        // Chronological order (oldest first) for TXT export
        for (const entry of log.entries) {
            const date = new Date(entry.t);
            const timeStr = date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            lines.push(`${timeStr}  ${entry.d}`);
        }

        const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `audit-log-${safeFileName(treeName, 'tree')}.txt`;
        a.click();
        URL.revokeObjectURL(url);
    },

    async clearAuditLog(): Promise<void> {
        const modal = document.getElementById('audit-log-modal');
        const treeId = modal?.dataset.treeId as TreeId;
        if (!treeId) return;

        const d = strings.danger;
        const confirmed = await this.showConfirm(d.clearHistoryMessage, d.clearHistoryTitle,
            { confirmLabel: d.clearHistory, variant: 'danger' });
        if (!confirmed) return;

        await AuditLogManager.clear(treeId);
        this.renderAuditLogEntries(treeId);  // async, fire and forget
    },
});
