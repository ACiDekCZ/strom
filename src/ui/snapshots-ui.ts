/**
 * Backups UI: a per-tree dialog listing versioned snapshots (time capsules) with
 * restore + download actions, plus a "create backup now" button. The snapshot
 * store lives in src/snapshots.ts; restore goes through DataManager (migrateData
 * + undo path). See src/ui/module.ts for the composition pattern.
 */

import { DataManager, storedTreeForExport } from '../data.js';
import { countLivingPersons } from '../privacy.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { PersonId, TreeId } from '../types.js';
import { listSnapshots, totalSnapshotBytes, getSnapshotJson, deleteSnapshotsForTree, SnapshotMeta, SnapshotTrim, MAX_SNAPSHOTS_PER_TREE, snapshotCosts, snapshotBudgetBytes, treeImageIds } from '../snapshots.js';
import { takeStorageFullNotice, trimmedBackups } from '../backup-trims.js';
import { deleteBaselineRecords, listBaselines, parseShareBaselineKey, type BaselineInfo, type BaselineKind } from '../share-baselines.js';
import { collectPoolGarbage } from '../media-pool.js';
import { shownName } from '../person-name.js';
import { uiModule } from './module.js';
import { activatedElement, busyLocal } from './busy.js';
import { safeFileName } from '../filenames.js';
import { formatRelativeDateTime, formatFileSize } from '../format.js';
import { emptyStateHtml } from './empty-state.js';
import { lastExportAll } from '../research-device.js';
import { formatFlexDate } from '../dates.js';

/** A day as the app writes dates (an ISO time → "12. 9. 2026"). */
export function exportDate(iso: string): string {
    const d = new Date(iso);
    return formatFlexDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
}

import { iconSvg } from '../icons.js';
import { SettingsManager } from '../settings.js';
/** Locked encryption vs anything else (quota, corrupt record). */
function snapshotErrorMessage(err: unknown): string {
    const msg = err instanceof Error ? err.message : String(err);
    return /lock/i.test(msg) ? strings.storageSafety.snapshotLocked : strings.storageSafety.snapshotFailed;
}

/** Backups named in one notice; the others are only counted. */
const TRIM_NOTICE_NAMED = 3;
const TRIM_NOTICE_ID = 'snapshots-trimmed-notice';
/** The removed backups the notice on the screen names: another removal adds to them. */
let toldTrims: { treeId: string; own: NonNullable<SnapshotTrim['own']> } | null = null;

/** The kept state's kind as the dialog groups it: a record of an older version by what the tree knows of its shares. */
function baselineKind(b: BaselineInfo, treeId: TreeId): BaselineKind | null {
    if (b.kind) return b.kind;
    const { exportId, seq } = parseShareBaselineKey(b.exportId);
    if (seq > 0 || TreeManager.getShares(treeId).some(s => s.exportId === exportId)) return 'share';
    return TreeManager.getTreeMetadata(treeId)?.receivedExportId === exportId ? 'received' : null;
}

/** "today 14:36" — backups are told apart by when they were taken. */
function snapshotWhen(createdAt: number): string {
    return formatRelativeDateTime(createdAt, getCurrentLanguage());
}

/** '' below 1 MB: a few kilobytes of JSON is not worth the reader's attention. */
function snapshotSize(bytes: number): string {
    return formatFileSize(bytes, getCurrentLanguage());
}

export const snapshotsUiMethods = uiModule({
    async showSnapshotsDialog(treeId?: string, parentDialogId?: string): Promise<void> {
        this.closeMobileMenu?.();
        this.snapshotsTreeId = (treeId as TreeId) || DataManager.getCurrentTreeId();
        if (!this.snapshotsTreeId) return;
        // Dialog stack: Escape returns to the parent (e.g. the tree manager).
        this.clearDialogStack();
        if (parentDialogId) {
            this.pushDialog(parentDialogId);
            this.closeDialogById(parentDialogId);
        } else {
            document.getElementById('tree-manager-modal')?.classList.remove('active');
        }
        this.pushDialog('snapshots-modal');
        document.getElementById('snapshots-modal')?.classList.add('active');
        void this.renderPersistenceNote();
        this.renderExportReminder();
        void this.renderSnapshotsSelfLine();
        await this.renderSnapshotsList();
    },

    /**
     * A backup downloads with everyone's details: one quiet sentence of an
     * output for oneself (spec 151 §11, K3.1), none for a tree without living people.
     */
    async renderSnapshotsSelfLine(): Promise<void> {
        const line = document.getElementById('snapshots-self');
        if (!line) return;
        line.hidden = true;
        const treeId = this.snapshotsTreeId;
        if (!treeId) return;
        const data = treeId === DataManager.getCurrentTreeId() ? DataManager.getData() : await storedTreeForExport(treeId).catch(() => null);
        if (this.snapshotsTreeId !== treeId) return;
        line.textContent = strings.privacy.selfOnly;
        line.hidden = !data || countLivingPersons(data) === 0;
    },

    /** "Last export of all trees: …" · Export all — for users with a research (O3), always in Backups. */
    renderExportReminder(): void {
        const el = document.getElementById('snapshots-export');
        if (!el) return;
        const shown = TreeManager.getTrees().some(t => !!t.research);
        el.hidden = !shown;
        if (!shown) return;
        const last = lastExportAll();
        const text = document.createElement('span');
        text.textContent = last ? strings.snapshots.exportLast(exportDate(last)) : strings.snapshots.exportNever;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'link-button';
        btn.id = 'snapshots-export-all';
        btn.textContent = strings.snapshots.exportAll;
        btn.addEventListener('click', () => {
            this.closeSnapshotsDialog();
            this.showExportAllDialog();
        });
        el.replaceChildren(text, btn);
    },

    /** Whether the browser keeps this data for good — said where backups live. */
    async renderPersistenceNote(): Promise<void> {
        const el = document.getElementById('snapshots-persistence');
        if (!el) return;
        await this.refreshUnsavedIndicator();
        const text = document.createElement('span');
        text.textContent = this.storageStatusParagraphs().join(' ') + ' ';
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'link-button';
        more.textContent = strings.fileCopy.details;
        more.addEventListener('click', () => void this.showStorageStatusDialog());
        el.replaceChildren(text, more);
        el.hidden = false;
    },

    /**
     * Backups were removed by the rotation. Automatic ones only give way to
     * newer ones: the backups window has a line about them, no banner. One
     * made by hand (or with edits kept nowhere else): a banner with its date
     * and the way to a lasting copy, once, as it goes once. The browser's
     * storage nearly full: once until it is freed (backup-trims.ts).
     */
    handleSnapshotsTrimmed(trim: SnapshotTrim): void {
        const s = strings.snapshots;
        const action = {
            label: s.persistenceSave,
            run: () => {
                document.getElementById(TRIM_NOTICE_ID)?.remove();
                this.showExportDialog();
            },
        };
        if (trim.own?.length) {
            if (trim.why === 'full') takeStorageFullNotice();
            const shown = toldTrims?.treeId === trim.treeId && document.getElementById(TRIM_NOTICE_ID) ? toldTrims.own : [];
            const own = [...trim.own, ...shown].sort((a, b) => b.createdAt - a.createdAt);
            toldTrims = { treeId: trim.treeId, own };
            const name = TreeManager.getTreeMetadata(trim.treeId as TreeId)?.name ?? '';
            const limit = trim.why === 'full' ? s.trimmedWhyFull(trim.kept)
                : trim.why === 'count' ? s.trimmedWhyCount(name, MAX_SNAPSHOTS_PER_TREE)
                : s.trimmedWhySpace(name, snapshotSize(trim.budget), trim.cause);
            const named = own.slice(0, TRIM_NOTICE_NAMED).map(m => `${snapshotWhen(m.createdAt)} (${s.reasons[m.reason]})`);
            this.showStorageNotice(TRIM_NOTICE_ID, `${limit} ${s.trimmedOwn(own.length, named, own.length - named.length)}`, action);
        } else if (trim.tooBig) {
            this.handleSnapshotsTooBig(trim);
            return;
        } else if (trim.why === 'full' && takeStorageFullNotice()) {
            toldTrims = null;
            this.showStorageNotice(TRIM_NOTICE_ID, s.trimmedFull(trim.kept), action);
        }
        if (this.snapshotsTreeId === trim.treeId) void this.renderSnapshotsList();
    },

    /** A backup finished (often an automatic one, in the background): refresh an open list. */
    handleSnapshotCreated(treeId: string): void {
        if (this.snapshotsTreeId !== treeId) return;
        if (document.getElementById('snapshots-modal')?.classList.contains('active')) void this.renderSnapshotsList();
    },

    /**
     * Even one backup of the tree does not fit what this device gives backups
     * (a phone with scans): advise turning them off — once per tree; the
     * button opens the backups dialog, where the switch is.
     */
    handleSnapshotsTooBig(trim: SnapshotTrim): void {
        if (!TreeManager.takeBackupsTooBigNotice(trim.treeId as TreeId)) return;
        const name = TreeManager.getTreeMetadata(trim.treeId as TreeId)?.name ?? '';
        void snapshotBudgetBytes().then(budget => {
            this.showStorageNotice(TRIM_NOTICE_ID, strings.snapshots.tooBig(name, snapshotSize(budget)), {
                label: strings.snapshots.tooBigAction,
                run: () => {
                    document.getElementById(TRIM_NOTICE_ID)?.remove();
                    void this.showSnapshotsDialog(trim.treeId);
                },
            });
        });
        if (this.snapshotsTreeId === trim.treeId) void this.renderSnapshotsList();
    },

    /**
     * The tree's automatic backups on/off. Turning them off asks whether the
     * existing backups stay or go (that is where the space is).
     */
    async toggleTreeAutoBackups(enabled: boolean): Promise<void> {
        const treeId = this.snapshotsTreeId;
        if (!treeId) return;
        if (enabled) {
            TreeManager.setAutoBackups(treeId, true);
            return;
        }
        const snaps = await listSnapshots(treeId);
        if (snaps.length > 0) {
            const s = strings.snapshots;
            const bytes = snaps.reduce((n, m) => n + (m.sizeBytes || 0), 0);
            const choice = await this.showChoice(s.autoOffMessage(snaps.length, snapshotSize(bytes)), s.autoOffTitle, [
                { id: 'delete', label: s.autoOffDelete, variant: 'danger' },
                { id: 'keep', label: s.autoOffKeep },
            ]);
            if (choice === null) {
                // Cancelled: nothing changes, the switch goes back on.
                const toggle = document.getElementById('snapshots-auto-toggle') as HTMLInputElement | null;
                if (toggle) toggle.checked = true;
                return;
            }
            if (choice === 'delete') await deleteSnapshotsForTree(treeId);
        }
        TreeManager.setAutoBackups(treeId, false);
        await this.renderSnapshotsList();
    },

    closeSnapshotsDialog(): void {
        document.getElementById('snapshots-modal')?.classList.remove('active');
        this.snapshotsTreeId = null;
        // Close (button, ×, backdrop) returns to the parent like Escape does.
        if (this.dialogStack[this.dialogStack.length - 1] === 'snapshots-modal') this.returnToParentDialog();
    },

    async renderSnapshotsList(): Promise<void> {
        const treeId = this.snapshotsTreeId;
        const list = document.getElementById('snapshots-list');
        const totalEl = document.getElementById('snapshots-total');
        if (!treeId || !list) return;
        const autoToggle = document.getElementById('snapshots-auto-toggle') as HTMLInputElement | null;
        if (autoToggle) autoToggle.checked = TreeManager.isAutoBackupEnabled(treeId as TreeId);

        const [snaps, totalBytes, budget, free] = await Promise.all([
            listSnapshots(treeId),
            totalSnapshotBytes(treeId),
            snapshotBudgetBytes(),
            treeImageIds(treeId),
        ]);
        // What each backup adds: images the tree or a newer backup has are
        // counted there.
        const costs = snapshotCosts(snaps, free);

        if (totalEl) {
            totalEl.textContent = snaps.length
                ? strings.snapshots.total(snaps.length, snapshotSize(totalBytes))
                : '';
        }
        // A tree whose backups cannot all fit the space budget keeps fewer:
        // say so where the list is, not only in a banner that went away.
        const budgetEl = document.getElementById('snapshots-budget-note');
        if (budgetEl) {
            // Full set estimate: the newest with its images, the rest text only.
            const newest = snaps.length ? costs.get(snaps[0].id) ?? 0 : 0;
            const text = Math.max(0, ...snaps.map(m => m.sizeBytes || 0));
            const limited = newest + text * (MAX_SNAPSHOTS_PER_TREE - 1) > budget;
            budgetEl.hidden = !limited;
            budgetEl.textContent = limited ? strings.snapshots.budgetNote(snapshotSize(budget)) : '';
        }

        // How many automatic ones gave way to newer ones: said only here.
        const trimmedEl = document.getElementById('snapshots-trimmed-note');
        if (trimmedEl) {
            const trimmed = trimmedBackups(treeId);
            trimmedEl.hidden = !trimmed;
            trimmedEl.textContent = trimmed ? strings.snapshots.trimmedNote(trimmed.count, snapshotWhen(trimmed.at)) : '';
        }

        await this.renderKeptBaselines(treeId, new Set([...free, ...snaps.flatMap(m => Object.keys(m.media ?? {}))]));

        // While the list is empty the empty state carries "Create backup now";
        // the footer copy of it hides so the dialog has one primary action.
        const createBtn = document.querySelector<HTMLElement>('#snapshots-modal .snapshots-footer .primary');
        // Nothing to back up of a tree that is gone or damaged.
        const failed = TreeManager.treeFailure(treeId) !== null;
        if (createBtn) createBtn.hidden = snaps.length === 0 || failed;

        if (!snaps.length) {
            const e = strings.emptyStates;
            list.innerHTML = emptyStateHtml({
                title: e.backupsTitle,
                text: e.backupsText,
                ...(failed ? {} : { actionLabel: strings.snapshots.createNow, actionId: 'snapshots-empty-create' }),
                className: 'snapshots-empty',
            });
            document.getElementById('snapshots-empty-create')
                ?.addEventListener('click', () => { void this.createManualSnapshot(); });
            return;
        }

        const del = strings.danger.deleteBackup;
        list.innerHTML = snaps.map((s: SnapshotMeta) => {
            const date = snapshotWhen(s.createdAt);
            const reason = strings.snapshots.reasons[s.reason] || s.reason;
            // Backups around the research stand out among the automatic ones (bold).
            const around = s.reason === 'pre-research-load' || s.reason === 'pre-first-send';
            // The column header is a heading, not a count — reusing it gave "1 people".
            const meta = [around ? `<strong class="snapshot-reason-research">${reason}</strong>` : reason,
                strings.snapshots.persons(s.personCount), snapshotSize(costs.get(s.id) ?? s.sizeBytes)]
                .filter(Boolean).join(' · ');
            return `<div class="snapshot-row">
                <div class="snapshot-main">
                    <div class="snapshot-date">${date}</div>
                    <div class="snapshot-meta">${meta}</div>
                </div>
                <div class="snapshot-actions">
                    <button onclick="window.Strom.UI.restoreSnapshotFromUI('${s.id}')">${strings.snapshots.restore}</button>
                    <button onclick="window.Strom.UI.downloadSnapshot('${s.id}')">${strings.snapshots.download}</button>
                    <button class="snapshot-delete" onclick="window.Strom.UI.deleteSnapshotFromUI('${s.id}')"
                            title="${del}" aria-label="${del}">${iconSvg('trash')}</button>
                </div>
            </div>`;
        }).join('');
    },

    /**
     * The states kept for additions from relatives (share-baselines.ts): how
     * many the tree has and what they take, unfolded each with its date, whom
     * it is for and its Delete. `free`: images the tree or a backup holds
     * anyway. The copies kept for the research are not among them.
     */
    async renderKeptBaselines(treeId: TreeId, free: ReadonlySet<string>): Promise<void> {
        const box = document.getElementById('snapshots-baselines') as HTMLDetailsElement | null;
        if (!box) return;
        const all = await listBaselines(treeId).catch(() => []);
        if (this.snapshotsTreeId !== treeId) return;
        box.hidden = all.length === 0;
        if (!all.length) { box.replaceChildren(); return; }
        const s = strings.snapshots.baselines;
        const people = treeId === DataManager.getCurrentTreeId() ? DataManager.getData().persons : null;
        const seen = new Set(free);
        const rows = all.map(b => {
            let bytes = b.size;
            for (const [id, size] of Object.entries(b.media)) if (!seen.has(id)) { seen.add(id); bytes += size; }
            const kind = baselineKind(b, treeId);
            const person = b.person ? people?.[b.person as PersonId] : undefined;
            const share = TreeManager.getShares(treeId).find(r => r.exportId === parseShareBaselineKey(b.exportId).exportId)?.name;
            const what = kind === 'gift' ? (person ? s.giftFor(shownName(person)) : s.gift)
                : kind === 'share' ? (share ? s.shareFor(share) : s.share) : kind === 'received' ? s.received : s.unknown;
            return { b, kind, bytes, what };
        });
        const gifts = rows.filter(r => r.kind === 'gift');
        const esc = (t: string): string => this.escapeHtml(t);
        const del = strings.buttons.delete;
        box.innerHTML = `<summary><span class="snapshots-baselines-t">${esc(s.title)}</span> <span class="snapshot-meta">${esc(s.sum(rows.length, snapshotSize(rows.reduce((n, r) => n + r.bytes, 0))))}</span></summary>`
            + `<p class="snapshots-budget-note">${esc(s.hint)}</p>`
            + rows.map((r, i) => `<div class="snapshot-row"><div class="snapshot-main"><div class="snapshot-date">${esc(r.what)}</div>`
                + `<div class="snapshot-meta">${esc([snapshotWhen(r.b.savedAt), snapshotSize(r.bytes), r.b.usable ? '' : s.lost].filter(Boolean).join(' · '))}</div></div>`
                + `<div class="snapshot-actions"><button type="button" class="snapshot-delete" data-baseline="${i}" title="${esc(del)}" aria-label="${esc(`${del}: ${r.what}, ${snapshotWhen(r.b.savedAt)}`)}">${iconSvg('trash')}</button></div></div>`).join('')
            + (gifts.length > 1 ? `<button type="button" class="secondary" data-baseline="gifts">${esc(s.deleteGifts(gifts.length))}</button>` : '');
        box.onclick = (e) => {
            const which = (e.target as Element).closest<HTMLElement>('[data-baseline]')?.dataset.baseline;
            if (which === undefined) return;
            void this.deleteKeptBaselines(which === 'gifts' ? gifts : [rows[Number(which)]]);
        };
    },

    /** Delete kept states after a question that says what goes and what stays; their images go with the usual cleanup. */
    async deleteKeptBaselines(rows: { b: BaselineInfo; kind: BaselineKind | null; bytes: number; what: string }[]): Promise<void> {
        const origin = activatedElement();
        const s = strings.snapshots.baselines;
        const names = rows.map(r => [r.what, snapshotWhen(r.b.savedAt), snapshotSize(r.bytes)].filter(Boolean).join(' · ')).join('\n');
        const message = s.deleteMessage(names) + (rows.some(r => r.kind !== 'gift') ? ` ${s.deleteChanges}` : '');
        if (!await this.showConfirm(message, s.deleteTitle(rows.length), { confirmLabel: strings.buttons.delete, variant: 'danger' })) return;
        const done = await busyLocal(origin, strings.busy.deleting, async () => {
            await deleteBaselineRecords(rows.map(r => r.b.exportId));
            await collectPoolGarbage();
            return true;
        }, err => ({ ok: false, kind: 'error', text: snapshotErrorMessage(err), retry: () => { void this.deleteKeptBaselines(rows); } }));
        if (!done) return;
        this.showToast(s.deleted(rows.length));
        await this.renderSnapshotsList();
    },

    /**
     * Delete one backup. Only the backup goes — saying so on the confirm matters,
     * because "delete" in a list of your family's history reads alarming.
     */
    async deleteSnapshotFromUI(snapshotId: string): Promise<void> {
        // The row's button carries the deleting (§1); the list is drawn anew after it.
        const origin = activatedElement();
        // Which backup: they are told apart by when they were taken.
        const snaps = await listSnapshots(this.snapshotsTreeId!);
        const snap = snaps.find(s => s.id === snapshotId);
        if (!snap) return;
        const d = strings.danger;
        if (!await this.showConfirm(d.deleteBackupMessage(snap.personCount), d.deleteBackupTitle(snapshotWhen(snap.createdAt)),
            { confirmLabel: d.deleteBackup, variant: 'danger' })) return;
        const done = await busyLocal(origin, strings.busy.deleting, async () => {
            const { deleteSnapshot } = await import('../snapshots.js');
            await deleteSnapshot(snapshotId);
            return true;
        }, err => ({ ok: false, kind: 'error', text: snapshotErrorMessage(err),
            retry: () => { void this.deleteSnapshotFromUI(snapshotId); } }));
        if (!done) return;
        this.showToast(strings.snapshots.deleted);
        await this.renderSnapshotsList();
    },

    async createManualSnapshot(): Promise<void> {
        const treeId = this.snapshotsTreeId;
        if (!treeId) return;
        const done = await busyLocal(activatedElement(), strings.busy.saving, async () => {
            if (treeId !== DataManager.getCurrentTreeId()) {
                await DataManager.switchTree(treeId);
            }
            await DataManager.snapshotNow('manual');
            return true;
        }, err => ({ ok: false, kind: 'error', text: snapshotErrorMessage(err), retry: () => { void this.createManualSnapshot(); } }));
        if (!done) return;
        this.showToast(strings.snapshots.created);
        await this.renderSnapshotsList();
    },

    async restoreSnapshotFromUI(snapshotId: string): Promise<void> {
        const treeId = this.snapshotsTreeId;
        if (!treeId) return;
        const origin = activatedElement();
        // Restoring overwrites the whole tree — say WHICH backup, the same way
        // deleting does: they are told apart by when they were taken.
        const snaps = await listSnapshots(treeId);
        const snap = snaps.find(s => s.id === snapshotId);
        const what = snap ? strings.snapshots.persons(snap.personCount) : '';
        // A tree gone or damaged has no state to keep: the backup takes its place (restoreFailedTree).
        if (DataManager.isViewMode() || treeId !== DataManager.getCurrentTreeId()) await TreeManager.getTreeData(treeId);
        const failed = TreeManager.treeFailure(treeId) !== null;
        const confirmed = await this.showConfirm(failed ? strings.storageSafety.restoreFailedConfirm(what) : strings.snapshots.restoreConfirm(what),
            snap ? strings.danger.restoreBackupTitle(snapshotWhen(snap.createdAt)) : strings.snapshots.restore,
            { confirmLabel: strings.danger.restoreBackup });
        if (!confirmed) return;
        // The row's button carries the restoring (§1): the tree read back, then drawn.
        const restored = await busyLocal(origin, strings.busy.restoring, async () => {
            if (!failed && treeId !== DataManager.getCurrentTreeId()) {
                await DataManager.switchTree(treeId);
            }
            const got = failed ? await DataManager.restoreFailedTree(treeId, snapshotId) : await DataManager.restoreSnapshot(snapshotId);
            if (!got) throw new Error('snapshot-failed');
            return got;
        }, err => ({ ok: false, kind: 'error',
            text: err instanceof Error && err.message === 'snapshot-failed' ? strings.storageSafety.snapshotFailed : snapshotErrorMessage(err),
            retry: () => { void this.restoreSnapshotFromUI(snapshotId); } }));
        if (!restored) return;
        this.closeSnapshotsDialog();
        if (failed) {
            this.hideViewModeBanner();
            this.hideLockedBanner();
            this.updateTreeSwitcher();
            TreeRenderer.restoreFromSession();
        }
        TreeRenderer.render();
        if (failed) ZoomPan.centerOnFocusWithContext();
        this.showToast(restored.missingImages
            ? strings.snapshots.restoredMissingImages(restored.missingImages)
            : strings.snapshots.restored, restored.missingImages ? 8000 : undefined);
    },

    async downloadSnapshot(snapshotId: string): Promise<void> {
        // The row's button carries the reading (§1); the browser's download shows the file.
        const json = await busyLocal(activatedElement(), strings.busy.saving, () => getSnapshotJson(snapshotId),
            err => ({ ok: false, kind: 'error', text: snapshotErrorMessage(err), retry: () => { void this.downloadSnapshot(snapshotId); } }));
        if (!json) return;
        // Name it after the tree whose backups the dialog shows, not the
        // active tree (the dialog can be opened for any tree).
        const treeId = this.snapshotsTreeId ?? DataManager.getCurrentTreeId();
        const treeMeta = treeId ? TreeManager.getTreeMetadata(treeId) : TreeManager.getActiveTreeMetadata();
        const treeName = safeFileName(treeMeta?.name, 'strom');
        const stamp = new Date().toISOString().slice(0, 10);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${treeName}-backup-${stamp}.json`;
        a.click();
        URL.revokeObjectURL(url);
    },
});
