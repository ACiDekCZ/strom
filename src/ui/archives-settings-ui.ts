/**
 * The archives of a research (spec 206): the group in "Research for this tree"
 * from `/status.archives`, and the window "Archives" with the list and the
 * detail of one archive from `GET /archives`. The list is read when the window
 * opens and again when the research says it changed; the last one read is kept
 * for a research that does not run. A choice is written only by the person's
 * click on it; what the research answers is what is shown.
 */

import { getCurrentLanguage, strings } from '../strings.js';
import { uiModule } from './module.js';
import {
    archiveChosen, archiveRoutesShown, archivesCommonShown, archivesOn, fetchArchives, keepArchives, keptArchives,
    type ArchiveItem, type ArchiveRoute, type ArchivesCommon, type ArchivesList, type RouteState,
} from '../research-archives.js';
import { browserWithoutByHand, byHandHosts, byHandMatters, notOfferedHostsOf } from '../research-archives-by-hand.js';
import { postArchiveRoute, postArchivesCommon, type ArchivesWriteRefusal } from '../research-archives-write.js';
import { researchDeviceAllows, researchSchemeUrl, type BrowserInfo, type LiveStatus } from '../research-link.js';
import { computerLabelOf, pairingNow } from '../device/device-store.js';
import { announcedResearchScheme } from '../research-device.js';
import { BRIDGE_ANSWER_MS } from '../bridge-ask.js';
import {
    ARCHIVES_PEND, archiveDetailHtml, archivesGroupHtml, archivesHeadHtml, archivesListHtml, archivesPendKey, archivesRowsHtml,
    type ArchivesChoice, type ArchivesView,
} from './archives-settings-view.js';
import { ARCHIVES_WINDOW_ID } from './archives-window-id.js';
import { inDeviceMode } from './device-mode-ui.js';
import { reserveBusySlot } from './busy.js';
import { bridgeBase } from './history-ui.js';
import { normalizeModal } from './modal-skeleton.js';
import { lastBridgeStatus } from './research-sync-ui.js';
import { liveSession, researchSession } from './research-ui.js';
import { anyPend, clearPendRefusals, endPend, setPendRefusal, startPend, type PendRefusal } from './switch-pend.js';
import { writeRefusedText } from './house-write-said.js';

const SETTINGS_ID = 'research-tree-settings-modal';

const view: {
    rid: string;
    query: string;
    /** The state the list is narrowed to ('' All); it lasts as long as the window. */
    filter: RouteState | '';
    /** The archive whose detail is shown (its key); '' the list. */
    key: string;
    /** The list's scroll, for the way back. */
    scroll: number;
    /** The number of the read on its way (0 none); an answer of an older one is dropped. */
    reading: number;
    /** The research's `archives.rev` the last read was made for. */
    readFor?: string;
    failed?: 'busy' | 'failed' | 'computer';
    /** The state shown now, to redraw only when it changed. */
    drawn?: string;
    /** The choice on its way, the last confirmed one, and one sent without an answer (the next read says how it ended). */
    ask?: ArchivesChoice;
    ok?: ArchivesChoice & { text: string };
    unsure?: ArchivesChoice;
    /** The research cannot write the choices (its bridge has no such address). */
    readOnly?: boolean;
    /** Where the focus belongs after the next redraw. */
    focus?: string;
} = { rid: '', query: '', filter: '', key: '', scroll: 0, reading: 0 };
let readNo = 0;
/** The list read for the archives by hand only: the research's `archives.rev` it was last read for, and when. */
const byHandRead = new Map<string, { rev: string; at: number }>();
const BY_HAND_AGAIN_MS = 60_000;

/** What the list says is chosen at `key` ('' the common choice); null: no such archive. */
function chosenIn(list: ArchivesList | null | undefined, key: string): string | null {
    if (!key) return list?.common ?? null;
    const item = list?.items.find(i => i.key === key);
    return item ? archiveChosen(item) : null;
}

const choiceSelector = (c: ArchivesChoice): string => (c.key ? `input[name="archives-route"][value="${c.value}"]` : `[data-common="${c.value}"]`);

/** The same picture: a refusal's sentence is an alert only when first drawn. */
const picture = (html: string): string => html.replace(/ role="alert"/g, '');

let group: { rid: string; open: boolean } = { rid: '', open: false };
/** What opened the window when not the settings' button (a device: its menu, its Research screen), for the focus back. */
let opener = '';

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
    showResearchArchives(rid: string, from = ''): void {
        opener = from;
        document.getElementById(ARCHIVES_WINDOW_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== ARCHIVES_WINDOW_ID);
        Object.assign(view, { rid, query: '', filter: '', key: '', scroll: 0, reading: 0, readFor: undefined, failed: undefined, drawn: undefined, ok: undefined, unsure: undefined, readOnly: undefined, focus: undefined });
        clearPendRefusals(ARCHIVES_PEND);
        this.leaveArchiveSign();
        this.forgetArchivesSignable();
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
        document.body.appendChild(overlay);
        this.pushDialog(ARCHIVES_WINDOW_ID);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) this.closeResearchArchives(); });
        overlay.querySelector('#research-archives-x')!.addEventListener('click', () => this.closeResearchArchives());
        overlay.querySelector('#research-archives-done')!.addEventListener('click', (e) => {
            // From an archive back to the list, from the list out; the second click of a double one does not go on.
            if (view.key) this.openArchiveDetail('');
            else if ((e as MouseEvent).detail < 2) this.closeResearchArchives();
        });
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        this.renderResearchArchives();
        overlay.querySelector<HTMLElement>('#research-archives-done')?.focus({ preventScroll: true });
        void this.readResearchArchives();
    },

    closeResearchArchives(): void {
        const overlay = document.getElementById(ARCHIVES_WINDOW_ID);
        if (!overlay) return;
        overlay.remove();
        this.leaveArchiveSign();
        view.reading = 0;
        this.dialogStack = this.dialogStack.filter(d => d !== ARCHIVES_WINDOW_ID);
        document.querySelector<HTMLElement>(opener || `#${SETTINGS_ID} #research-archives-open`)?.focus({ preventScroll: true });
    },

    /** The research whose archives the window shows. */
    archivesWindowResearch(): string {
        return view.rid;
    },

    /** Escape: from a page of a signature back to its archive, from an archive back to the list, from the list out. */
    researchArchivesEscape(): void {
        if (this.archiveSignEscape()) return;
        if (view.key) this.openArchiveDetail('');
        else this.closeResearchArchives();
    },

    archivesView(): ArchivesView {
        const kept = keptArchives(view.rid);
        // Answering slowly or working its state out: it runs, only busy (never "not running").
        const busy = !this.researchBridgeUp(view.rid) && !!this.researchBridgeAnswer(view.rid)?.busy;
        const up = busy || this.researchBridgeUp(view.rid);
        return {
            list: kept?.list ?? null, at: kept?.at ?? null, up,
            failed: busy ? 'busy' : view.failed ?? null, lang: getCurrentLanguage(),
            write: up && !view.readOnly && researchDeviceAllows('archives-route') && !!bridgeBase(view.rid),
            ask: view.ask ?? null, ok: view.ok ?? null, revoke: researchDeviceAllows('archives-revoke'),
            back: this.researchLinkAvailable('archive'),
            ...(inDeviceMode() ? { device: true, pc: computerLabelOf(pairingNow()?.computer) } : { device: false }),
            ...this.archivesSignView(view.rid),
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
            this.takeArchivesList(rid, r.list);
            delete view.failed;
        } else {
            view.failed = r.code === 'busy' || r.code === 'computer' ? r.code : 'failed';
        }
        this.renderResearchArchives();
    },

    /** A list just read: kept, what is by hand only follows it, and a write that got no answer is told as it ended. */
    takeArchivesList(rid: string, list: ArchivesList): void {
        const before = [...byHandHosts(keptArchives(rid)?.list), '|', ...byHandHosts(keptArchives(rid)?.list, true)].join();
        keepArchives(rid, list);
        this.noteArchivesSignable(rid, list);
        const sent = rid === view.rid ? view.unsure : undefined;
        if (sent) {
            delete view.unsure;
            if (chosenIn(list, sent.key) === sent.value) {
                clearPendRefusals(archivesPendKey(sent.key));
                view.ok = { ...sent, text: strings.treeSettings.archives.ok };
            }
        }
        if ([...byHandHosts(list), '|', ...byHandHosts(list, true)].join() !== before) this.archivesByHandChanged(rid);
    },

    /** One archive as the research has just said it, in its place in the list known here. */
    takeArchiveItem(rid: string, item: ArchiveItem): void {
        const known = keptArchives(rid)?.list;
        if (!known) return;
        // The list known here never says what can be signed: what was fresh of the others stays.
        const { signable } = this.archivesSignView(rid);
        this.takeArchivesList(rid, { ...known, items: known.items.map(i => (i.key === item.key ? item : signable?.has(i.key) ? { ...i, signable: true as const } : i)) });
    },

    /**
     * The person's choice (spec 206 §2, §3): the way of one archive, or (`key` '') the choice for the archives without
     * a decision. Shown at once, dashed; confirmed it stays, refused the real state is back with the reason. Without
     * an answer the list is read (the write may have gone through); the write itself is never sent again unasked.
     */
    async setArchivesChoice(key: string, value: string): Promise<void> {
        const t = strings.treeSettings.archives;
        const rid = view.rid;
        const pend = archivesPendKey(key);
        const list = keptArchives(rid)?.list;
        const item = list?.items.find(i => i.key === key);
        if (anyPend(ARCHIVES_PEND) || !list || chosenIn(list, key) === value) return;
        const device = inDeviceMode();
        if (key ? !(item && archiveRoutesShown(item, device).some(r => r === value)) : !archivesCommonShown(list.common, device).some(c => c === value)) return;
        const choice: ArchivesChoice = { key, value };
        const again = (): void => { void this.setArchivesChoice(key, value); };
        clearPendRefusals(ARCHIVES_PEND);
        delete view.ok;
        delete view.unsure;
        view.focus = choiceSelector(choice);
        const base = bridgeBase(rid);
        if (!base || !this.archivesView().write) {
            if (!this.archivesView().up) setPendRefusal(pend, { text: t.refusedDown, retry: again });
            this.renderResearchArchives();
            return;
        }
        view.ask = choice;
        startPend(pend, { label: strings.treeSettings.rtBusy, redraw: () => this.renderResearchArchives() });
        this.renderResearchArchives();
        const res = key ? await postArchiveRoute(base, key, value as ArchiveRoute | 'default') : await postArchivesCommon(base, value as ArchivesCommon);
        // A read that began before the answer may say the state before it: dropped.
        if (view.rid === rid) view.reading = 0;
        let refusal: PendRefusal | undefined;
        let ok = t.ok;
        const known = keptArchives(rid)?.list ?? list;
        if (res.ok) {
            if ('item' in res) {
                if (res.item) this.takeArchiveItem(rid, res.item);
            } else {
                this.takeArchivesList(rid, { ...known, common: res.common, commonAffected: res.affected ?? known.commonAffected });
                if (res.requeued > 0) ok = `${t.ok} ${t.tasksReturned}`;
            }
        } else {
            if (res.item?.key === key) this.takeArchiveItem(rid, res.item);
            const read = res.code === 'network' ? await fetchArchives(base) : null;
            if (read?.ok) this.takeArchivesList(rid, read.list);
            if (!read?.ok || chosenIn(read.list, key) !== value) {
                refusal = { text: this.archivesRefusalText(res), ...(this.archivesRetryMakesSense(res, rid, key, value) ? { retry: again } : {}) };
                if (res.code === 'network' && !read?.ok && view.rid === rid) view.unsure = choice;
            }
        }
        await endPend(pend, refusal);
        delete view.ask;
        if (view.rid !== rid) return;
        if (!res.ok && res.code === 'unsupported') view.readOnly = true;
        // Said only when it is what the research says now.
        if (!refusal) view.ok = { ...choice, text: ok };
        this.renderResearchArchives();
        const win = document.getElementById(ARCHIVES_WINDOW_ID);
        if (!win) return;
        // On a phone the answer may stand under the edge.
        win.querySelector('.research-readtask-note.is-ok, [data-pend-retry]')?.scrollIntoView({ block: 'nearest' });
        if (res.ok || (res.code !== 'network' && res.code !== 'busy')) void this.readResearchArchives();
        void this.askResearchBridge(rid, BRIDGE_ANSWER_MS, base);
    },

    archivesRefusalText(res: ArchivesWriteRefusal): string {
        const t = strings.treeSettings.archives;
        const W = strings.live.waitingWrite;
        switch (res.code) {
            case 'raise': return res.command ? `${t.refusedRaise} ${t.raiseCommand(res.command)}` : t.refusedRaise;
            case 'computer': return t.refusedComputer;
            case 'not-allowed': return t.refusedNotAllowed;
            case 'unknown-archive': return t.refusedUnknown;
            case 'unsupported': return t.refusedVersion;
            case 'network': return t.refusedDown;
            case 'busy': return strings.treeSettings.booksBusyErr;
            case 'locked': return W.locked;
            default: return writeRefusedText(res, () => '');
        }
    },

    /** "Try again" only where the same choice can still go through. */
    archivesRetryMakesSense(res: ArchivesWriteRefusal, rid: string, key: string, value: string): boolean {
        if (['unsupported', 'computer', 'unknown-archive', 'archive', 'invalid'].includes(res.code)) return false;
        const device = inDeviceMode();
        // Milder than what applies: a device never gets it through.
        if (device && res.code === 'raise') return false;
        const list = keptArchives(rid)?.list;
        const item = list?.items.find(i => i.key === key);
        return key ? !!item && archiveRoutesShown(item, device).some(r => r === value) : archivesCommonShown(list?.common ?? null, device).some(c => c === value);
    },

    /** The browser of the research as it is offered: without the archives by hand only (their list read when it matters). */
    offeredBrowser(rid: string, status: LiveStatus): BrowserInfo | undefined {
        void this.readArchivesByHand(rid, status);
        return browserWithoutByHand(status.browser, notOfferedHostsOf(rid, status.features ?? []));
    },

    /** The list read beside the status, once for each change of it, only where an archive could be offered the browser or a retry. */
    async readArchivesByHand(rid: string, status: LiveStatus): Promise<void> {
        const rev = status.archives?.rev;
        if (rev === undefined || !archivesOn(status) || !byHandMatters(status) || !researchDeviceAllows('archives-read')) return;
        if (rev && keptArchives(rid)?.list.rev === rev) return;
        const last = byHandRead.get(rid);
        if (last?.rev === rev && Date.now() - last.at < BY_HAND_AGAIN_MS) return;
        const base = bridgeBase(rid);
        if (!base) return;
        byHandRead.set(rid, { rev, at: Date.now() });
        const r = await fetchArchives(base);
        // The window reads it by itself, after its own writes too.
        if (r.ok && !(view.rid === rid && document.getElementById(ARCHIVES_WINDOW_ID))) this.takeArchivesList(rid, r.list);
    },

    /** Which archives are by hand only changed: the waiting tasks, the browser's notes and rows drawn again. */
    archivesByHandChanged(rid: string): void {
        const status = lastBridgeStatus(rid);
        for (const s of new Set([liveSession(), researchSession()])) {
            if (!s || s.researchId !== rid) continue;
            s.browser = browserWithoutByHand(status?.browser ?? s.browser, notOfferedHostsOf(rid, s.features));
            this.reshowLiveWaiting(s);
        }
        this.renderResearchOverview();
        if (status) this.redrawBrowserRows(rid, status);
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
            this.forgetArchivesSignable();
        } else if (said && said.rev !== view.readFor) {
            delete view.failed;
            void this.readResearchArchives();
        }
        const status = this.archivesStatus(rid);
        if (status && this.researchBridgeUp(rid)) this.takeArchiveSign(status);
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
        const sign = this.archiveSignPage(item);
        const headHtml = sign?.head ?? archivesHeadHtml(item, v);
        const html = sign ? sign.body : item ? archiveDetailHtml(item, v) : archivesListHtml(v, view.query, view.filter);
        const drawn = picture(headHtml + html + (sign?.foot ?? ''));
        if (view.drawn === drawn) return;
        const active = overlay!.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
        const row = active?.dataset.archive;
        const focus = active && overlay!.querySelector('.modal')?.contains(active) ? (row ? `[data-archive="${CSS.escape(row)}"]`
            : active.id ? `#${active.id}`
                : active.dataset.stateFilter !== undefined ? `[data-state-filter="${active.dataset.stateFilter}"]`
                : active.dataset.common ? `[data-common="${active.dataset.common}"]`
                    : active.dataset.pendRetry !== undefined ? '[data-pend-retry]'
                        : active instanceof HTMLInputElement && active.type === 'radio' ? `input[name="${active.name}"][value="${active.value}"]` : '') : '';
        const target = view.focus ?? focus;
        delete view.focus;
        const caret = active instanceof HTMLInputElement && active.type === 'search' ? active.selectionStart : null;
        view.drawn = drawn;
        head.innerHTML = headHtml;
        body.innerHTML = html;
        const foot = overlay!.querySelector<HTMLElement>('.modal > .buttons');
        if (foot) {
            const done = foot.querySelector<HTMLElement>('#research-archives-done')!;
            done.hidden = !!sign;
            done.textContent = item ? strings.treeSettings.archives.backList : strings.treeSettings.archives.done;
            for (const el of [...foot.children]) if (el.id !== 'research-archives-done') el.remove();
            if (sign) foot.insertAdjacentHTML('beforeend', sign.foot);
        }
        this.bindArchiveSign(overlay!, view.key);
        const back = body.querySelector<HTMLElement>('#archives-kept-back');
        if (back) {
            reserveBusySlot(back);
            back.addEventListener('click', () => {
                const url = researchSchemeUrl('archive', { tree: view.rid, host: back.dataset.host! }, announcedResearchScheme());
                if (url) this.launchResearchLink(url, 'terminal', back);
            });
        }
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
            if (rows) rows.innerHTML = archivesRowsHtml(this.archivesView(), view.query, view.filter);
            view.drawn = picture(archivesHeadHtml(null, this.archivesView()) + archivesListHtml(this.archivesView(), view.query, view.filter));
        });
        // The chips over the rows, and "Clear filter" where the filter left none.
        body.querySelector('.state-filter')?.addEventListener('click', (e) => this.pickArchivesFilter(e.target as HTMLElement));
        body.querySelector('#archives-rows')?.addEventListener('click', (e) => {
            this.pickArchivesFilter(e.target as HTMLElement);
            const key = (e.target as HTMLElement).closest<HTMLElement>('[data-archive]')?.dataset.archive;
            if (key) this.openArchiveDetail(key);
        });
        body.querySelector<HTMLElement>('.archives-common')?.addEventListener('click', (e) => {
            const b = (e.target as HTMLElement).closest<HTMLElement>('[data-common]');
            if (b?.dataset.common && b.getAttribute('aria-disabled') !== 'true') void this.setArchivesChoice('', b.dataset.common);
        });
        body.querySelector<HTMLElement>('.archives-tiles')?.addEventListener('click', (e) => {
            // While a choice is written the others stay as they are.
            if (anyPend(ARCHIVES_PEND)) e.preventDefault();
        });
        body.querySelector<HTMLElement>('.archives-tiles')?.addEventListener('change', (e) => {
            void this.setArchivesChoice(view.key, (e.target as HTMLInputElement).value);
        });
        // The arrows only move the focus: a way passed on the way to another is not chosen (Space or Enter chooses).
        for (const choices of body.querySelectorAll<HTMLElement>('.archives-common, .archives-tiles')) {
            choices.addEventListener('keydown', (e) => {
                const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
                const all = [...choices.querySelectorAll<HTMLElement>('[data-common], input[type="radio"]')];
                const at = all.indexOf(e.target as HTMLElement);
                if (at < 0) return;
                if (step) {
                    e.preventDefault();
                    all[(at + step + all.length) % all.length].focus();
                } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
                    e.preventDefault();
                    e.target.click();
                }
            });
        }
        if (target) {
            const el = overlay!.querySelector<HTMLElement>(target) ?? overlay!.querySelector<HTMLElement>('#research-archives-done');
            el?.focus({ preventScroll: true });
            if (caret !== null && el instanceof HTMLInputElement) el.setSelectionRange(caret, caret);
        }
    },

    /** A state picked (or the filter cleared); the search's text stays. */
    pickArchivesFilter(on: HTMLElement): void {
        const chip = on.closest<HTMLElement>('[data-state-filter]');
        if (!chip || chip.dataset.stateFilter === view.filter) return;
        view.filter = chip.dataset.stateFilter as RouteState | '';
        view.focus = `[data-state-filter="${view.filter}"]`;
        this.renderResearchArchives();
    },

    /** The detail of an archive, or ('') back to the list, where it was left. */
    openArchiveDetail(key: string): void {
        const overlay = document.getElementById(ARCHIVES_WINDOW_ID);
        if (!overlay) return;
        const box = overlay.querySelector<HTMLElement>('.modal-content') ?? overlay.querySelector<HTMLElement>('#research-archives-body');
        const from = view.key;
        this.leaveArchiveSign();
        if (key && !from) view.scroll = box?.scrollTop ?? 0;
        view.key = key;
        // What was said of a choice belongs to the page left.
        delete view.ok;
        clearPendRefusals(ARCHIVES_PEND);
        this.renderResearchArchives();
        if (box) box.scrollTop = view.key ? 0 : view.scroll;
        const target = view.key ? '#research-archives-title' : `[data-archive="${CSS.escape(from)}"]`;
        // Its state changed in the detail and the filter left it out: the state picked, or the search when that emptied.
        (overlay.querySelector<HTMLElement>(target) ?? overlay.querySelector<HTMLElement>('[data-state-filter][aria-pressed="true"]')
            ?? overlay.querySelector<HTMLElement>('#archives-search'))
            ?.focus({ preventScroll: true });
    },
});
