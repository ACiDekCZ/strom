/**
 * The archives of a research (spec 206): the group in "Research for this tree"
 * from `/status.archives`, and the window "Archives" with the list and the
 * detail of one archive from `GET /archives`. The list is read when the window
 * opens and again when the research says it changed; the last one read is kept
 * for a research that does not run. Only reads.
 */

import { getCurrentLanguage, strings } from '../strings.js';
import { uiModule } from './module.js';
import { archivesOn, fetchArchives, keepArchives, keptArchives, type ArchiveItem } from '../research-archives.js';
import type { LiveStatus } from '../research-link.js';
import { archiveDetailHtml, archivesGroupHtml, archivesHeadHtml, archivesListHtml, archivesRowsHtml, type ArchivesView } from './archives-settings-view.js';
import { bridgeBase } from './history-ui.js';
import { normalizeModal } from './modal-skeleton.js';
import { lastBridgeStatus } from './research-sync-ui.js';

export const ARCHIVES_WINDOW_ID = 'research-archives-modal';
const SETTINGS_ID = 'research-tree-settings-modal';

const view: {
    rid: string;
    query: string;
    /** The archive whose detail is shown (its key); '' the list. */
    key: string;
    /** The list's scroll, for the way back. */
    scroll: number;
    /** The number of the read on its way (0 none); an answer of an older one is dropped. */
    reading: number;
    /** The research's `archives.rev` the last read was made for. */
    readFor?: string;
    failed?: 'busy' | 'failed';
    /** The state shown now, to redraw only when it changed. */
    drawn?: string;
} = { rid: '', query: '', key: '', scroll: 0, reading: 0 };
let readNo = 0;
let group: { rid: string; open: boolean } = { rid: '', open: false };

export const archivesSettingsMethods = uiModule({
    /** The last status of the research (its bridge's own, or as it was last heard). */
    archivesStatus(rid: string): LiveStatus | null {
        return this.researchStatusOf(rid) ?? lastBridgeStatus(rid);
    },

    /** The group "Archives" of "Research for this tree" (no host there: an archive or a research waiting for its agent). */
    renderResearchArchivesRow(rid?: string): void {
        const host = document.querySelector<HTMLElement>(`#${SETTINGS_ID} #research-archives-host`);
        if (!host) return;
        if (rid !== undefined) group = { rid, open: false };
        const status = this.archivesStatus(group.rid);
        // Not heard from since the app opened: as it was last read. A research without them: nothing.
        const kept = status ? null : keptArchives(group.rid)?.list ?? null;
        const now = archivesOn(status) ? { used: status!.archives!.used, common: status!.archives!.common }
            : kept ? { used: kept.items.filter(i => i.used).length, common: kept.common } : null;
        // A second window without the bridge's address of its own has nothing to read from.
        if (!now || (this.researchBridgeUp(group.rid) && !bridgeBase(group.rid))) {
            host.innerHTML = '';
            return;
        }
        const was = host.querySelector<HTMLDetailsElement>('#research-archives-group');
        if (was) group.open = was.open;
        const html = archivesGroupHtml({ ...now, open: group.open });
        if (host.dataset.drawn === html && was) return;
        const active = host.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
        const focus = active?.id === 'research-archives-open' ? '#research-archives-open' : active ? 'summary' : '';
        host.innerHTML = html;
        host.dataset.drawn = html;
        host.querySelector('#research-archives-open')?.addEventListener('click', () => this.showResearchArchives(group.rid));
        if (focus) host.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
    },

    /** The window "Archives": at once with what is known, the fresh list as it comes. */
    showResearchArchives(rid: string): void {
        document.getElementById(ARCHIVES_WINDOW_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== ARCHIVES_WINDOW_ID);
        Object.assign(view, { rid, query: '', key: '', scroll: 0, reading: 0, readFor: undefined, failed: undefined, drawn: undefined });
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = ARCHIVES_WINDOW_ID;
        overlay.innerHTML = `
            <div class="modal modal--lg archives-window" role="dialog" data-dialog-kind="settings" aria-modal="true" aria-labelledby="research-archives-title">
                <div class="modal-header">
                    <div class="audit-log-heading" id="research-archives-head"></div>
                    <button type="button" class="close-btn" id="research-archives-x" aria-label="${strings.buttons.close}">&times;</button>
                </div>
                <div class="archives-body" id="research-archives-body"></div>
                <div class="buttons"><button type="button" class="primary" id="research-archives-done" data-dismiss></button></div>
            </div>`;
        overlay.querySelector('#research-archives-done')!.textContent = strings.treeSettings.archives.done;
        document.body.appendChild(overlay);
        this.pushDialog(ARCHIVES_WINDOW_ID);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) this.closeResearchArchives(); });
        overlay.querySelector('#research-archives-x')!.addEventListener('click', () => this.closeResearchArchives());
        overlay.querySelector('#research-archives-done')!.addEventListener('click', () => this.closeResearchArchives());
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        this.renderResearchArchives();
        overlay.querySelector<HTMLElement>('#research-archives-done')?.focus({ preventScroll: true });
        void this.readResearchArchives();
    },

    closeResearchArchives(): void {
        const overlay = document.getElementById(ARCHIVES_WINDOW_ID);
        if (!overlay) return;
        overlay.remove();
        view.reading = 0;
        this.dialogStack = this.dialogStack.filter(d => d !== ARCHIVES_WINDOW_ID);
        document.querySelector<HTMLElement>(`#${SETTINGS_ID} #research-archives-open`)?.focus({ preventScroll: true });
    },

    /** Escape: from an archive back to the list, from the list out. */
    researchArchivesEscape(): void {
        if (view.key) this.openArchiveDetail('');
        else this.closeResearchArchives();
    },

    archivesView(): ArchivesView {
        const kept = keptArchives(view.rid);
        // Answering slowly or working its state out: it runs, only busy (never "not running").
        const busy = !this.researchBridgeUp(view.rid) && !!this.researchBridgeAnswer(view.rid)?.busy;
        return {
            list: kept?.list ?? null, at: kept?.at ?? null, up: busy || this.researchBridgeUp(view.rid),
            failed: busy ? 'busy' : view.failed ?? null, lang: getCurrentLanguage(), write: false,
        };
    },

    /** One read of the list; an answer that comes after the window closed (or after a newer read) is dropped. */
    async readResearchArchives(): Promise<void> {
        const rid = view.rid;
        const base = this.researchBridgeUp(rid) ? bridgeBase(rid) : null;
        if (!base) return;
        const no = ++readNo;
        view.reading = no;
        view.readFor = this.archivesStatus(rid)?.archives?.rev;
        const r = await fetchArchives(base);
        if (view.reading !== no) return;
        view.reading = 0;
        if (r.ok) {
            keepArchives(rid, r.list);
            delete view.failed;
        } else {
            view.failed = r.code === 'busy' ? 'busy' : 'failed';
        }
        this.renderResearchArchives();
    },

    /** The bridge was asked: up, or gone (its status listeners hear only of an answer). */
    archivesBridgeChanged(): void {
        if (document.querySelector(`#${SETTINGS_ID}, #${ARCHIVES_WINDOW_ID}`)) this.noteArchivesStatus(group.rid);
    },

    /** The research's status came: the group follows it, an open window reads again what changed. */
    noteArchivesStatus(rid: string): void {
        if (rid === group.rid) this.renderResearchArchivesRow();
        if (rid !== view.rid || !document.getElementById(ARCHIVES_WINDOW_ID)) return;
        const said = this.archivesStatus(rid)?.archives;
        if (!this.researchBridgeUp(rid)) {
            // Read again once the research runs, whatever it says then.
            view.readFor = undefined;
            view.reading = 0;
            delete view.failed;
        } else if (said && said.rev !== view.readFor) {
            delete view.failed;
            void this.readResearchArchives();
        }
        this.renderResearchArchives();
    },

    /** The window redrawn, when what it shows changed; the search's text, the focus and the scroll stay. */
    renderResearchArchives(): void {
        const overlay = document.getElementById(ARCHIVES_WINDOW_ID);
        const head = overlay?.querySelector<HTMLElement>('#research-archives-head');
        const body = overlay?.querySelector<HTMLElement>('#research-archives-body');
        if (!head || !body) return;
        const v = this.archivesView();
        const item: ArchiveItem | null = v.list?.items.find(i => i.key === view.key) ?? null;
        if (!item) view.key = '';
        const headHtml = archivesHeadHtml(item);
        const html = item ? archiveDetailHtml(item, v) : archivesListHtml(v, view.query);
        if (view.drawn === headHtml + html) return;
        const active = overlay!.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
        const row = active?.dataset.archive;
        const focus = active && (head.contains(active) || body.contains(active)) ? (row ? `[data-archive="${CSS.escape(row)}"]` : active.id ? `#${active.id}` : '') : '';
        const caret = active instanceof HTMLInputElement && active.type === 'search' ? active.selectionStart : null;
        view.drawn = headHtml + html;
        head.innerHTML = headHtml;
        body.innerHTML = html;
        head.querySelector('#archives-back')?.addEventListener('click', () => this.openArchiveDetail(''));
        body.querySelector('#archives-retry')?.addEventListener('click', () => {
            delete view.failed;
            this.renderResearchArchives();
            if (this.researchBridgeUp(view.rid)) void this.readResearchArchives();
            else void this.pollResearchBridge();
        });
        body.querySelector<HTMLInputElement>('#archives-search')?.addEventListener('input', (e) => {
            view.query = (e.currentTarget as HTMLInputElement).value;
            const rows = body.querySelector<HTMLElement>('#archives-rows');
            if (rows) rows.innerHTML = archivesRowsHtml(this.archivesView(), view.query);
            view.drawn = archivesHeadHtml(null) + archivesListHtml(this.archivesView(), view.query);
        });
        body.querySelector('#archives-rows')?.addEventListener('click', (e) => {
            const key = (e.target as HTMLElement).closest<HTMLElement>('[data-archive]')?.dataset.archive;
            if (key) this.openArchiveDetail(key);
        });
        if (focus) {
            const el = overlay!.querySelector<HTMLElement>(focus) ?? overlay!.querySelector<HTMLElement>('#research-archives-done');
            el?.focus({ preventScroll: true });
            if (caret !== null && el instanceof HTMLInputElement) el.setSelectionRange(caret, caret);
        }
    },

    /** The detail of an archive, or ('') back to the list, where it was left. */
    openArchiveDetail(key: string): void {
        const overlay = document.getElementById(ARCHIVES_WINDOW_ID);
        if (!overlay) return;
        const box = overlay.querySelector<HTMLElement>('.modal-content') ?? overlay.querySelector<HTMLElement>('#research-archives-body');
        const from = view.key;
        if (key && !from) view.scroll = box?.scrollTop ?? 0;
        view.key = key;
        this.renderResearchArchives();
        if (box) box.scrollTop = view.key ? 0 : view.scroll;
        const target = view.key ? '#research-archives-title' : `[data-archive="${CSS.escape(from)}"]`;
        overlay.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
    },
});
