/**
 * Tree actions: ONE list of whole-tree actions ("Tree: {name} ›", menu 1020
 * §3). The ⋯ actions menu's flyout (desktop), More → "Tree: {name}" (the
 * sheet) and the tree manager's ⋯ (its menu, its sheet on touch) all render
 * it, so the actions and their order never drift apart:
 *   Overview · Research · Tree settings (with the person card timeline's
 *   default, K4.5) · Change structure… · Manage (in the manager also "Store
 *   as one record…" for a tree stored in parts) · [Manage trees… — not manager]
 * The tree manager's sheet (touch) starts with Change structure… · Export…
 * (spec 139 §10.2); its desktop row menu has neither (they are buttons in the
 * row, §8).
 * A tree that is not open gets the list without the rows that need the open
 * tree; a read-only tree (locked, followed live, locked data) only the rows
 * that read it (overview, quality, history) and Unlock when it is locked.
 */

import { researchOpenMark, researchOpenSrHtml } from './research-open-mark.js';
import { researchLinkMark, researchDeviceAllows } from '../research-link.js';
import { TreeId } from '../types.js';
import { LAST_FOCUSED } from '../model-values.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { DataManager } from '../data.js';
import { hasNumberedHouse } from '../houses.js';
import { countFamilies } from '../ged-exporter.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { formatFileSize, formatRelativeDateTime } from '../format.js';
import { uiModule } from './module.js';
import { shownNameOrEmpty } from '../person-name.js';
import { researchReachable } from './research-ui.js';
import { SettingsManager } from '../settings.js';
import { inDeviceMode } from './device-mode-ui.js';
import { pickMenuReport, healthMenuSignal } from '../tree-health.js';

/** The tree's default of the person card timeline, as its settings row says it (K4.5). */
function lifelineDefaultsSummary(treeId: TreeId): string {
    const d = SettingsManager.getLifelineDefaults(treeId);
    // The tree's own kinds of history (K8.6) in brackets: "History (Regional history, From research sources)".
    const h = strings.history;
    const kinds = SettingsManager.getHistoryKinds(treeId);
    const own = SettingsManager.isHistoryLayer() && SettingsManager.hasTreeHistoryKinds(treeId)
        ? [kinds.region ? h.kindRegion : '', kinds.place ? h.kindPlace : '', kinds.local ? h.kindLocal : ''].filter(Boolean) : [];
    const history = own.length ? `${h.chip} (${own.join(', ')})` : h.chip;
    const on = [d.childEvents ? strings.personModal.lifelineChildEvents : '', d.history ? history : ''].filter(Boolean);
    return on.length ? on.join(', ') : strings.treeManager.lifelineDefaultsNone;
}

/** Drag on the sheet's head: this far up expands it, this far down closes it. */
const SHEET_EXPAND_PX = 40;
const SHEET_CLOSE_PX = 80;

/**
 * Where the list is opened from: the tree manager (its dialogs return there),
 * More (the sheet) or the ⋯ actions menu (its flyout).
 */
export type TreeActionSource = 'manager' | 'more' | 'actions';

export interface TreeActionRow {
    /** Stable key (tests, focus). */
    key: string;
    label: string;
    run: () => void;
    danger?: boolean;
    /** Hidden in read-only (view) mode. */
    editOnly?: boolean;
    /** A checkable row toggled in place ("Open at startup"). */
    checked?: boolean;
    /** A value shown at the row's end ("Default person: Johan Berg"). */
    value?: string;
    /** A quiet hint (tooltip). */
    hint?: string;
    /** Something waits for a person in it (spec 184 §2: unread AI findings): the dot before its value. */
    dot?: boolean;
    /** Opens the research: its mark at the row's end. */
    research?: boolean;
    /** Leads to a dialog of its own steps: "›" at its end in the sheet (Change structure…). */
    next?: boolean;
}

export type TreeActionGroupKey = 'sample' | 'overview' | 'research' | 'settings' | 'structure' | 'manage' | 'delete' | 'trees';

export interface TreeActionGroup {
    key: TreeActionGroupKey;
    /** A heading over the rows (Research, Tree settings); without one a divider separates the group. */
    header?: string;
    rows: TreeActionRow[];
}

export interface TreeActionGroupsOptions {
    /** The tree manager's desktop row menu (openTreeRowMenu): Change structure… and Export… are buttons in the row. */
    inRow?: boolean;
}

/**
 * The only rows that depend on where the list is opened (menu 1020 §3.1).
 * Export… and Send changes are one level up in Actions / More (the Research
 * menu sends), so the list carries them in the tree manager only, where they
 * act on any tree; "Manage trees…" closes the list everywhere but there.
 * The manager's desktop row menu has neither Change structure… nor Export…
 * (buttons in its row); its sheet on touch has both first (spec 139 §1.1).
 */
function sourceRows(source: TreeActionSource, opts: TreeActionGroupsOptions = {}): {
    export: boolean; structure: boolean; structureFirst: boolean; researchSend: boolean; manageTrees: boolean;
} {
    const manager = source === 'manager';
    return {
        export: manager && !opts.inRow,
        structure: !(manager && opts.inRow),
        structureFirst: manager,
        researchSend: manager,
        manageTrees: !manager,
    };
}

/**
 * Strom Research runs in a terminal on a computer: phones and tablets (a
 * coarse pointer) never reach its bridge, so they get no "send to research".
 */
export function researchRunsHere(): boolean {
    try { return !(window.matchMedia?.('(pointer: coarse)').matches ?? false); } catch { return true; }
}

/** View mode or locked data: rows marked editOnly are left out. */
export function editOnlyHidden(): boolean {
    const body = document.body.classList;
    return body.contains('view-mode') || body.contains('data-locked');
}

/** Touch in the bottom-navigation regime: the tree manager's ⋯ opens the sheet. */
export function treeActionsAsSheet(): boolean {
    try { return window.matchMedia?.('(max-width: 1024px) and (pointer: coarse)').matches ?? false; } catch { return false; }
}

export const treeActionsMethods = uiModule({
    /** The tree's action groups; empty groups are left out. */
    async treeActionGroups(treeId: TreeId, source: TreeActionSource, opts: TreeActionGroupsOptions = {}): Promise<TreeActionGroup[]> {
        const tree = TreeManager.getTreeMetadata(treeId);
        if (!tree) return [];
        const s = strings.treeManager;
        const g = strings.treeActions.group;
        const isActive = treeId === TreeManager.getActiveTreeId();
        const by = sourceRows(source, opts);
        // A device of the home network: the tree belongs to the computer's research — no
        // deleting it, no browser backups, no managing trees here (spec 094 §3).
        const device = inDeviceMode();
        // The tree manager's dialogs return to it on close.
        const parent = source === 'manager' ? 'tree-manager-modal' : undefined;
        const id = tree.id;
        // Only the research's owner has research actions: a copy is a tree without research (spec 139 K5.1).
        const owner = TreeManager.canSendToResearch(id);
        // Read-only: a locked tree, the open tree followed live or locked data
        // (menu 1020 §10), a tree a newer app saved — only what reads the
        // tree, and Unlock when locked.
        const live = isActive && DataManager.isLiveFollowing();
        const readOnly = tree.isLocked === true || live || (isActive && DataManager.isReadOnly()) || TreeManager.isTreeNewer(id);

        const treeData = await TreeManager.getTreeData(id);
        const defaultSetting = treeData?.defaultPersonId;
        // Nothing set opens the tree on its first person (DataManager.getStartupFocus): the row says so.
        let defaultPerson = '';
        if (defaultSetting === LAST_FOCUSED) {
            defaultPerson = s.defaultPersonLastFocused;
        } else if (defaultSetting && treeData?.persons[defaultSetting]) {
            const p = treeData.persons[defaultSetting];
            defaultPerson = shownNameOrEmpty(p);
        }
        // A tree opening in its last used view says so after the person (1101).
        const defaultPersonValue = (defaultPerson || s.defaultPersonFirstPerson)
            + (treeData?.defaultView === 'last' ? ` \u00b7 ${s.defaultViewLastSummary}` : '');
        const auditOffered = isActive && (AuditLogManager.isEnabled() || await AuditLogManager.hasEntries(id));
        const editable = !readOnly;
        // Merge history… (spec 134 §9): a tree with a merge in its record; a locked tree too (it says why no undo).
        const merged = !!(DataManager.getDataFor(id) ?? treeData)?.merges?.length;

        // Change structure… (spec 139 §1): one row opening the dialog, which decides what each option can do.
        // A tree followed live has it too: following stops only writing into this tree (§2.4, K5.7).
        const structurable = editable || (live && tree.isLocked !== true && !DataManager.isReadOnly() && !TreeManager.isTreeNewer(id));
        const structureRows: TreeActionRow[] = structurable && by.structure
            ? [{ key: 'structure', label: strings.structure.menuItem, editOnly: true, next: true,
                run: () => this.showStructureDialog(id, { source, parent }) }] : [];
        const exportRows: TreeActionRow[] = by.export
            ? [{ key: 'export', label: s.export, run: () => this.showExportDialogFromManager(id) }] : [];

        // The tree check (spec 184 §2, in place of "Data quality"): its reports (the one D2 picks) once there is
        // one, else "Check the tree…" (the choice, the whole tree). Unread AI findings: the dot and their reports
        // counted; an AI check waiting or running: "running". View mode only reads a kept report (§11).
        const h = strings.health;
        const reports = (isActive ? DataManager.getData().healthReports : treeData?.healthReports) ?? [];
        const picked = pickMenuReport(reports);
        const signal = healthMenuSignal(reports);
        const healthRows: TreeActionRow[] = picked
            ? [{
                key: 'health', label: h.title,
                ...(signal.unread > 0 ? { dot: true, value: String(signal.unread), hint: h.menuUnread(signal.unread) }
                    : signal.running ? { value: h.menuRunning } : {}),
                run: () => void this.openTreeHealthReport({ treeId: id, reportId: picked.id, ...(parent ? { parentDialogId: parent } : {}) }),
            }]
            : DataManager.isBrowse() && isActive ? []
                : [{ key: 'health', label: h.checkTree, run: () => this.openTreeHealthDialog({ treeId: id, scope: { kind: 'tree' }, ...(parent ? { parentDialogId: parent } : {}) }) }];

        // Houses… only for a tree with a numbered house (spec 030 §1); a read-only tree has it too (followed live,
        // locked, a preview: the window shows read-only, 1127), the only row of its Settings group then.
        const housesRows: TreeActionRow[] = isActive && hasNumberedHouse(DataManager.getData())
            ? [{ key: 'houses', label: strings.houses.menu, run: () => this.showHousesWindow({ parent }) }] : [];

        // A newer version of a sample tree known here (spec 143 §2): its update first, in Manage trees only.
        const newerSample = source === 'manager' && editable && tree.sample ? this.showcaseNewerVersion(id) : null;
        const groups: TreeActionGroup[] = [
            ...(newerSample ? [{ key: 'sample' as const, rows: [{ key: 'sampleUpdate', label: strings.sample.updateMenu(newerSample), editOnly: true,
                run: () => void this.updateShowcase(id) }] }] : []),
            ...(by.structureFirst ? [{ key: 'structure' as const, rows: [...structureRows, ...exportRows] }] : []),
            { key: 'overview', rows: [
                { key: 'overview', label: strings.treeOverview.menu, run: () => void this.showTreeOverview(id, { parent }) },
                // The Statistics (spec 138 §10.1): read only, so any tree; a plain close comes back to the manager.
                { key: 'stats', label: strings.treeStats.menu, run: () => void this.showTreeStats(id, { parent }) },
                ...healthRows,
                ...(editable && !device ? [{ key: 'snapshots', label: strings.snapshots.menu, editOnly: true, run: () => void this.showSnapshotsDialog(id, parent) }] : []),
                ...(merged ? [{ key: 'mergeHistory', label: strings.mergeWizard.menuHistory, run: () => void this.showMergeHistory(id, parent) }] : []),
                ...(auditOffered ? [{ key: 'audit', label: strings.auditLog.viewLog, run: () => this.showAuditLogDialog(id, parent) }] : []),
            ] },
            { key: 'research', header: g.research, rows: [
                // The open tree's research overview, followed or not, read-only too, where no Research menu has it
                // (a phone, a tablet; spec 057 §7.1, §6b).
                ...(isActive && owner && this.canOpenResearchOverview() && !this.researchMenuShown()
                    ? [{ key: 'researchOverview', label: strings.live.overviewTitle, run: () => this.openResearchOverview() }] : []),
                // A copy is a tree without research: nothing to send, no research settings (spec 139 K5.1, K5.2).
                ...(!editable ? [] : by.researchSend && owner && tree.research && researchRunsHere()
                    // Through the bridge with no mark; without it, the send link opens the research's terminal.
                    ? [{ key: 'researchSend', label: strings.research.sendMenu, editOnly: true,
                        research: !this.researchSyncCapable(tree.research.id) && this.researchLinkAvailable('send') && researchLinkMark('send') !== 'none',
                        run: () => void this.researchSendTree(id) }] : []),
                ...(editable ? this.treeResearchRow(id, isActive) : []),
            ] },
            { key: 'settings', header: g.settings, rows: editable ? [
                { key: 'rename', label: s.rename, editOnly: true, run: () => this.showRenameTreeDialog(id, parent) },
                // The narrow flyout may cut the label and the value: the tooltip says both.
                { key: 'defaultPerson', label: s.defaultPersonViewTitle, value: defaultPersonValue, hint: `${s.defaultPersonViewTitle}: ${defaultPersonValue}`, editOnly: true, run: () => void this.showDefaultPersonDialog(id, parent) },
                { key: 'startup', label: s.openAtStartup, checked: TreeManager.getDefaultTree() === id, editOnly: true, run: () => this.toggleStartupTree(id) },
                { key: 'lifeline', label: s.lifelineDefaults, value: lifelineDefaultsSummary(id), editOnly: true, run: () => this.showLifelineDefaultsDialog(id, parent) },
                ...(isActive ? [
                    { key: 'places', label: strings.map.placesMenu, editOnly: true, run: () => this.showPlacesManager(undefined, parent) },
                    ...housesRows,
                    { key: 'surnames', label: strings.surnames.menu, editOnly: true, run: () => this.showSurnamesDialog(parent) },
                ] : []),
            ] : housesRows },
            ...(by.structureFirst ? [] : [{ key: 'structure' as const, rows: structureRows }]),
            { key: 'manage', rows: editable ? [
                { key: 'visibility', label: tree.isHidden ? s.showTree : s.hideTree, editOnly: true, run: () => void this.toggleTreeVisibility(id) },
                { key: 'lock', label: strings.lock.lockTree, editOnly: true, run: () => this.toggleTreeLock(id) },
                // The way back for an older app (spec 160 U3a): a tree stored in parts, in Manage trees only (seldom used).
                ...(source === 'manager' && !device && TreeManager.isStoredInParts(id)
                    ? [{ key: 'joinParts', label: s.joinParts, hint: s.joinPartsHint, editOnly: true, run: () => void this.confirmJoinTreeParts(id, parent) }] : []),
            ] : tree.isLocked
                ? [{ key: 'lock', label: strings.lock.unlockTree, editOnly: true, run: () => this.toggleTreeLock(id) }]
                : [] },
            // Delete tree… last of the tree's own rows, apart behind a line (spec 139 §8.2).
            { key: 'delete', rows: editable && !device
                ? [{ key: 'delete', label: s.delete, danger: true, editOnly: true, run: () => void this.confirmDeleteTree(id, parent) }] : [] },
            { key: 'trees', rows: by.manageTrees && !device
                ? [{ key: 'manageTrees', label: s.manage, run: () => this.showTreeManagerDialog() }] : [] },
        ];
        return groups.filter(group => group.rows.length > 0);
    },

    /**
     * The Research group's one row for a tree (menu 1020 §3.1): its research's
     * dialog when it has one, else the way in — "Start research" (the research mark) where the
     * research runs on this computer, "Finish installing…" while an
     * installation waits, "Ancestor research" (what it is) otherwise.
     */
    treeResearchRow(id: TreeId, isActive: boolean): TreeActionRow[] {
        const tree = TreeManager.getTreeMetadata(id);
        if (!tree) return [];
        // A copy of a research tree: a tree without research, its tie only a mark of where it came from. Its
        // research is turned on through the dialog (a new research of its own, spec 139 §11.4, K5.4) — never
        // quietly the original's; where the research does not run here, nothing.
        if (!TreeManager.canSendToResearch(id) && TreeManager.researchCopyOrigin(id)) {
            return this.copyResearchAvailable(tree)
                ? [{ key: 'researchCopy', label: strings.structure.turnOnResearch, editOnly: true, research: researchLinkMark('new') !== 'none', run: () => this.showCopyResearchDialog(id) }]
                : [];
        }
        if (tree.research && !TreeManager.canSendToResearch(id)) return [];
        if (tree.research) {
            // Not on a device of the home network (spec 094 §6): the tree's settings in the research are the computer's.
            if (this.researchTranscriptsCapable(tree.research.id) && researchDeviceAllows('tree-settings')) {
                return [{ key: 'researchSettings', label: strings.sync.treeSettings, run: () => void this.showResearchTreeSettings(id) }];
            }
            // A phone or tablet: where its research is (the explanation dialog says so).
            return isActive && !researchReachable() && this.researchMenuItemVisible()
                ? [{ key: 'researchInfo', label: strings.research.menuItem, run: () => this.showResearchInfoDialog() }] : [];
        }
        if (this.researchAdoptAvailable(tree)) {
            return [{ key: 'researchAdopt', label: strings.research.adoptTree, editOnly: true, research: researchLinkMark('new') !== 'none', run: () => this.treeActionStartResearch(id) }];
        }
        if (!isActive || !this.researchMenuItemVisible()) return [];
        if (this.researchInstallPending()) {
            return [{ key: 'researchInstall', label: strings.install.menuResume, editOnly: true, run: () => this.showResearchInfoDialog() }];
        }
        return [{ key: 'researchInfo', label: strings.research.menuItem, run: () => this.showResearchInfoDialog() }];
    },

    /**
     * The tree-actions sheet (2.2): the tree's name and summary on top, the
     * groups as 48px rows below. Opens at 80% of the window, a drag up on its
     * head takes the full height, down closes it. "Open at startup" toggles in
     * place; every other row closes the sheet and runs. From the tree manager
     * it is a second layer: the manager stays open under it.
     */
    async presentTreeActionsSheet(treeId: TreeId, opts: { source: TreeActionSource }): Promise<void> {
        const tree = TreeManager.getTreeMetadata(treeId);
        if (!tree) return;
        const readOnly = editOnlyHidden();
        const groups = (await this.treeActionGroups(treeId, opts.source))
            .map(group => ({ ...group, rows: group.rows.filter(row => !(readOnly && row.editOnly)) }))
            .filter(group => group.rows.length > 0);
        const isActive = treeId === TreeManager.getActiveTreeId();
        const t = strings.treeActions;
        // A copy of a research tree says so, never "linked to research" (spec 139 K5.2).
        const copy = TreeManager.researchCopyOrigin(treeId);

        this.noteBottomSheetTrigger();
        this.hideBottomSheet();
        const overlay = document.createElement('div');
        overlay.className = 'bottom-sheet-overlay';
        const sheet = document.createElement('div');
        sheet.className = 'bottom-sheet bottom-sheet-menu bottom-sheet-tree-actions';
        sheet.setAttribute('role', 'dialog');
        sheet.setAttribute('aria-modal', 'true');
        sheet.setAttribute('aria-label', tree.name);

        // Head: handle, name + ×, subtitle, summary.
        const head = document.createElement('div');
        head.className = 'tree-actions-head';
        const handle = document.createElement('div');
        handle.className = 'bottom-sheet-handle';
        const titleRow = document.createElement('div');
        titleRow.className = 'tree-actions-title-row';
        const title = document.createElement('div');
        title.className = 'tree-actions-title';
        title.textContent = tree.name;
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'tree-actions-close';
        close.setAttribute('aria-label', strings.buttons.close);
        close.textContent = '\u00d7';
        close.addEventListener('click', () => this.hideBottomSheet());
        titleRow.append(title, close);
        const sub = document.createElement('div');
        sub.className = 'tree-actions-sub';
        sub.textContent = isActive ? t.subActive : t.subOther;
        const summary = document.createElement('div');
        summary.className = 'tree-actions-summary';
        const treeData = await TreeManager.getTreeData(treeId);
        const lang = getCurrentLanguage();
        const facts = [
            strings.treeManager.persons(tree.personCount),
            strings.treeManager.families(treeData ? countFamilies(treeData) : 0),
            formatFileSize(tree.sizeBytes, lang),
            isActive
                ? t.edited(formatRelativeDateTime(new Date(tree.lastModifiedAt).getTime(), lang))
                : (copy ? '' : tree.research ? t.researchLinked : t.researchNone),
            copy ? strings.research.copyOf(copy.name) : '',
        ].filter(Boolean);
        for (const fact of facts) {
            const span = document.createElement('span');
            span.textContent = fact;
            summary.appendChild(span);
        }
        head.append(handle, titleRow, sub, summary);
        sheet.appendChild(head);

        const list = document.createElement('div');
        list.className = 'bottom-sheet-items tree-actions-list';
        list.setAttribute('role', 'menu');
        list.setAttribute('aria-label', tree.name);
        const rowButton = (row: TreeActionRow): HTMLButtonElement => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bottom-sheet-item tree-actions-row' + (row.danger ? ' danger' : '');
            btn.dataset.action = row.key;
            const label = document.createElement('span');
            label.className = 'bottom-sheet-label';
            label.textContent = row.label;
            btn.appendChild(label);
            if (row.research) {
                label.insertAdjacentHTML('beforeend', researchOpenSrHtml());
                btn.insertAdjacentHTML('beforeend', researchOpenMark({ size: 16, sr: false }));
            }
            if (row.checked !== undefined) {
                btn.setAttribute('role', 'menuitemcheckbox');
                btn.setAttribute('aria-checked', String(row.checked));
                const toggle = document.createElement('span');
                toggle.className = 'tree-actions-switch';
                toggle.setAttribute('aria-hidden', 'true');
                btn.appendChild(toggle);
                btn.addEventListener('click', () => {
                    row.run();
                    btn.setAttribute('aria-checked', String(TreeManager.getDefaultTree() === treeId));
                });
            } else {
                btn.setAttribute('role', 'menuitem');
                if (row.dot) btn.insertAdjacentHTML('beforeend', '<span class="kst-dot" aria-hidden="true"></span>');
                if (row.hint && row.dot) btn.setAttribute('aria-label', `${row.label}: ${row.hint}`);
                if (row.value !== undefined || row.key === 'defaultPerson' || row.next) {
                    const value = document.createElement('span');
                    value.className = 'tree-actions-value';
                    value.textContent = row.value ?? '';
                    if (row.value !== undefined || row.key === 'defaultPerson') btn.appendChild(value);
                    const chevron = document.createElement('span');
                    chevron.className = 'tree-actions-chevron';
                    chevron.setAttribute('aria-hidden', 'true');
                    chevron.textContent = '\u203a';
                    btn.appendChild(chevron);
                }
                btn.addEventListener('click', () => {
                    this.hideBottomSheet();
                    row.run();
                });
            }
            return btn;
        };
        groups.forEach((group, index) => {
            if (group.header) {
                const header = document.createElement('div');
                header.className = 'bottom-sheet-section';
                header.setAttribute('role', 'presentation');
                header.textContent = group.header;
                list.appendChild(header);
            } else if (index > 0) {
                const divider = document.createElement('div');
                divider.className = 'tree-actions-divider';
                divider.setAttribute('role', 'separator');
                list.appendChild(divider);
            }
            for (const row of group.rows) list.appendChild(rowButton(row));
        });
        if (!isActive && !readOnly) {
            const note = document.createElement('p');
            note.className = 'tree-actions-note';
            note.textContent = t.moreWhenOpen;
            list.appendChild(note);
        }
        sheet.appendChild(list);
        overlay.appendChild(sheet);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) this.hideBottomSheet();
        });

        // A drag on the head: up = full height, down = close (the list scrolls itself).
        let startY = 0;
        let dragging = false;
        head.addEventListener('touchstart', (e) => {
            startY = e.touches[0].clientY;
            dragging = true;
            sheet.style.transition = 'none';
        }, { passive: true });
        head.addEventListener('touchmove', (e) => {
            if (!dragging) return;
            const dy = e.touches[0].clientY - startY;
            if (dy > 0) sheet.style.transform = `translateY(${dy}px)`;
        }, { passive: true });
        head.addEventListener('touchend', (e) => {
            dragging = false;
            sheet.style.transition = '';
            sheet.style.transform = '';
            const dy = e.changedTouches[0].clientY - startY;
            if (dy > SHEET_CLOSE_PX) this.hideBottomSheet();
            else if (dy < -SHEET_EXPAND_PX) sheet.classList.add('expanded');
        });

        document.body.appendChild(overlay);
        this.bottomSheet = overlay;
        requestAnimationFrame(() => overlay.classList.add('active'));
        list.querySelector<HTMLElement>('.tree-actions-row')?.focus({ preventScroll: true });
    },
});
