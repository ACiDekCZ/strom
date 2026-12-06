/**
 * History of places — the manager (#history-modal, spec 020 K4.3/K4.4): the
 * header with the research's state, the Regions / Places / Hidden (/ Deleted)
 * switch with a search, the rows and their actions. The pure model is
 * src/history-manage.ts; the page's history state is history-ui.ts.
 *
 * Detail of a region (§2) nests in the same dialog: `openHistoryManageDetail`
 * draws its frame ("‹ History of places", title, state) and leaves
 * `.hm-detail-body` to the detail's own drawing.
 */

import { researchActionLabel, researchBridgeAgentLabel, type ResearchNoteLink } from './research-open-mark.js';
import { strings, getCurrentLanguage, type Language } from '../strings.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { SettingsManager } from '../settings.js';
import { shownName } from '../person-name.js';
import { placeKey } from '../places.js';
import { MQ_MOBILE, MQ_DESKTOP } from '../breakpoints.js';
import {
    treePlaceNames, HISTORY_KINDS, type HistoryPayload, type HistoryTask, type HistoryTaskLink, type HistoryDeleted, type EffectiveHidden, type HistoryKind, type HistoryKindsFill,
} from '../history.js';
import {
    regionGroups, placeGroups, hiddenRows, hiddenAlignKinds, deletedRows, manageHeader, manageCan, matchesQuery, regionName, manageSearchOn,
    detailOwner, siteKey, siteHead,
    type ManageEnv, type ManageNames, type ManageTab, type RegionRow, type PlaceRow, type RegionGroup, type PlaceGroup,
    type HiddenRow, type HiddenAlignKind, type DeletedRow, type PlaceSort, type ManageRowTask, type ManageTone, type ManageTaskAction,
    manageRowTask, manageTaskActions,
} from '../history-manage.js';
import {
    postBridgeFirst, postBridgeSkip, postBridgeDelete, postBridgeMap, postHistoryAlignUndo, HISTORY_READ_TIMEOUT_MS,
    type HistoryWriteRefusal, type HistorySkipBody,
} from '../history-bridge.js';
import { HISTORY_ALIGN_FEATURE, researchLinkMark } from '../research-link.js';
import { historyKindSvg } from '../history-symbols.js';
import { HISTORY_MANAGE_DIALOG_ID } from './history-ui.js';
import { HISTORY_STEP_ACTION, satMainForward } from '../windows/window-sat-research.js';
import { mapUndoBody } from './history-map-ui.js';
import { uiModule } from './module.js';
import { undoInToast } from './toast.js';
import { historyOriginPendKey } from './history-kinds-ui.js';
import { endPend, isPend, pendAttrs, pendRefusalHtml, pendStatusHtml, startPend, type PendRefusal } from './switch-pend.js';
import { busyButtonHtml, busySpinHtml, runBusy } from './busy.js';
import { guardEdit } from './browse-mode-ui.js';
import { PICK_HIDDEN, PICK_DELETED, hiddenPickId, pickedIn, pickBoxHtml, type PickPool } from './history-pick-ui.js';

/**
 * A row's link in text ("Search again", "Map automatically", §5, 5b): its 12 px slot drawn from the start, so
 * the line does not move; its write on its way, the spinner in the slot after the text (seen past 120 ms, CSS),
 * the link locked but keeping its focus (`aria-disabled`, not `disabled`).
 */
function rowLinkHtml(hm: string, key: string, label: string, busy: boolean): string {
    const state = busy ? ' aria-disabled="true" aria-busy="true" data-busy="busy"' : '';
    return ` <button type="button" class="link hm-row-link" data-hm="${hm}" data-key="${esc(key)}"${state}>${esc(label)}`
        + `<span class="busy-slot is-later" aria-hidden="true">${busy ? busySpinHtml(12) : ''}</span></button>`;
}

/**
 * A row's "⋯" (or its button) while its write is on its way (B201, B204): locked but keeping its focus, its
 * working look drawn with it (the spinner in the icon's place, or beside the words), so a redraw keeps it.
 */
export function rowBusyAttrs(busy: boolean): string {
    return busy ? ' aria-disabled="true" aria-busy="true" data-busy="busy"' : '';
}

/** The "⋯" of a row: its spinner in the dots' place while the row's write is on its way. */
export function rowDotsInner(busy: boolean): string {
    return busy ? busyButtonHtml('⋯', '') : '⋯';
}

/** Rows drawn at once per group; "Show n more rows" adds as many again. */
const PAGE = 200;

type RowNote = { text: string; tone: 'info' | 'error'; link?: ResearchNoteLink };

/** An item of a row's "⋯" (`danger`: a delete, red). */
type MenuItem = { id: string; label: string; sub: string; danger?: boolean };

interface ManageView {
    tab: ManageTab;
    query: string;
    /** A region's detail (§2) open in the dialog: its row key. */
    detail: string | null;
    /** Rows shown per group (paging). */
    shown: Map<string, number>;
    /** A sentence under a row (busy, "comes first", archive): by row key. */
    notes: Map<string, RowNote>;
    /** Rows whose write is on its way. */
    busy: Set<string>;
    /** A place to bring into view on the Places tab (payload key). */
    focusPlace: string | null;
    /** Phone sideways: pace and summary unfolded. */
    stateOpen: boolean;
    /** spec 171 §1: the list's scroll when a detail opened from it (back restores it). */
    listScroll: number | null;
    /** spec 171 §1: the details a detail was opened from ("Whole region ›" of a place's detail); back returns there. */
    prev: string[];
}

function freshView(): ManageView {
    return { tab: 'regions', query: '', detail: null, shown: new Map(), notes: new Map(), busy: new Set(), focusPlace: null, stateOpen: false, listScroll: null, prev: [] };
}

let view: ManageView = freshView();

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function lang(): Language {
    return getCurrentLanguage();
}

function media(query: string): boolean {
    return typeof matchMedia === 'function' && matchMedia(query).matches;
}

function formatDate(iso: string): string {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    return new Intl.DateTimeFormat(lang(), { day: 'numeric', month: 'numeric', year: 'numeric' }).format(new Date(t));
}

function formatTime(iso: string): string {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    return new Intl.DateTimeFormat(lang(), { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(t));
}

function nowIso(): string {
    return new Date().toISOString();
}

function langAttr(code: string): string {
    return code && code !== lang() && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(code) ? ` lang="${esc(code)}"` : '';
}

/** Names the tree gives: a payload place key's spelling in the tree, a person's shown name. */
function treeNames(p: HistoryPayload): ManageNames {
    const data = DataManager.getData();
    const spelled = treePlaceNames(data, p);
    return {
        place: key => spelled.get(key) ?? key,
        person: (refn, id) => {
            const byId = id ? data.persons[id as keyof typeof data.persons] : undefined;
            const person = byId ?? (refn ? Object.values(data.persons).find(x => x.refn === refn) : undefined);
            return person ? shownName(person) : '';
        },
    };
}

/** What the manager draws now (null: no tree with a research). */
export interface Drawn {
    rid: string;
    payload: HistoryPayload | null | undefined;
    env: ManageEnv;
    names: ManageNames;
    base: string | null;
    features: readonly string[];
}

/** The tab's rows that match the query, and how many there are in all. */
interface TabRows {
    regions: RegionGroup[];
    places: PlaceGroup[];
    hidden: HiddenRow[];
    /** spec 035: events hidden by aligning with the kinds searched, by kind (the Hidden tab's first group). */
    alignHidden: HiddenAlignKind[];
    deleted: DeletedRow[];
}

/** spec 035: "searching kinds: ⚔ war · queued" under a region's or a place's row (a task for kinds added to the search). */
function kindsFillHtml(fill: HistoryKindsFill | undefined, cls: string): string {
    if (!fill || !fill.kinds.length) return '';
    const h = strings.history;
    const kinds = fill.kinds.map(k => `<b class="hm-fill-kind">${historyKindSvg(k, 12)}${esc(h.kinds[k])}</b>`).join(', ');
    return `<span class="hm-fill ${cls} is-${fill.state}"><span class="hm-fill-dot" aria-hidden="true"></span>`
        + `<span class="hm-fill-text">${esc(h.kindsFillLabel)} ${kinds} · ${esc(fill.state === 'running' ? h.kindsFillRunning : h.kindsFillQueued)}</span></span>`;
}

/**
 * spec 171 §3: a task's label ("T0412", a button opening it in the research's Queue), "+1" with the kinds of the other
 * tasks in its title, and "· last known" when it comes from the copy without the bridge.
 */
function taskTagHtml(t: ManageRowTask, withMore = true): string {
    const h = strings.history;
    const more = withMore && t.more
        ? ` <span class="hm-task-more" title="${esc(h.taskMoreTitle(t.moreWhat.map(w => h.taskWhat[w]).join(', ')))}">+${t.more}</span>` : '';
    return taskIdHtml(t.main.id) + more + (t.last ? ` <span class="hm-task-last">· ${esc(h.taskLast)}</span>` : '');
}

function lcFirst(text: string): string {
    return text.charAt(0).toLocaleLowerCase(lang()) + text.slice(1);
}

function taskIdHtml(id: string): string {
    return `<button type="button" class="hm-task-id" data-hm="task" data-task="${esc(id)}" title="${esc(strings.history.taskTitle)}">${esc(id)}</button>`;
}

/** "Plan (AI)" in a row's state (a cancelled task, a place not looked for): the agent's work through the bridge. */
function planLinkHtml(hm: string, key: string, cls: string, busy: boolean): string {
    const state = busy ? ' aria-disabled="true" aria-busy="true" data-busy="busy"' : '';
    return `<button type="button" class="link hm-row-link ${cls}" data-hm="${hm}" data-key="${esc(key)}"${state}>${researchBridgeAgentLabel(strings.history.plan)}`
        + `<span class="busy-slot is-later" aria-hidden="true">${busy ? busySpinHtml(12) : ''}</span></button>`;
}

/** The glyph and tone of a place's own history on its row (spec 171 §3, §6). */
function placeHistLook(r: PlaceRow): { glyph: string; tone: ManageTone } {
    if (r.task && (r.hist === 'planned' || r.hist === 'first' || r.hist === 'running' || r.hist === 'waiting')) {
        return { glyph: r.task.glyph, tone: r.task.tone };
    }
    switch (r.hist) {
        case 'running': return { glyph: '●', tone: 'primary' };
        case 'first': return { glyph: '↑', tone: 'primary' };
        case 'done': return { glyph: '▲', tone: 'light' };
        case 'waiting': return { glyph: '‖', tone: 'accent' };
        default: return { glyph: '', tone: 'faint' };
    }
}

export const historyManageMethods = uiModule({
    /**
     * Open "History of places" (§1.1): `tab`, `place` (Places with the search
     * set to it) or `region` (its detail at once). Over the dialog it came from
     * (Settings, the person card); Close returns there.
     */
    openHistoryManage(opts: { tab?: ManageTab; place?: string; region?: string; site?: string } = {}): void {
        // A satellite with the main window open: the manager is the main window's (its bridge writes every row's
        // step); it opens there, at the same tab, place or region, and the main window comes forward.
        const main = satMainForward();
        if (main) {
            main.run(HISTORY_STEP_ACTION, {
                step: 'manage', ...(opts.tab ? { tab: opts.tab } : {}), ...(opts.place ? { place: opts.place } : {}), ...(opts.region ? { region: opts.region } : {}),
                ...(opts.site ? { site: opts.site } : {}),
            }, true);
            return;
        }
        const modal = document.getElementById(HISTORY_MANAGE_DIALOG_ID);
        if (!modal) return;
        const reopen = modal.classList.contains('active');
        view = freshView();
        this.resetHistoryDetail();
        this.historyPickReset();
        if (opts.tab) view.tab = opts.tab;
        if (opts.place) {
            view.tab = 'places';
            view.focusPlace = opts.place;
        }
        if (opts.region) view.detail = opts.region.startsWith('place:') ? siteKey(opts.region.slice('place:'.length)) : opts.region;
        // spec 171 §3: a place's detail (the way back from a task of its own history in the research's Queue).
        if (opts.site) view.detail = siteKey(opts.site);
        const ctx = this.historyManageContext();
        if (ctx && ctx.payload === undefined) void this.ensureHistoryCache(ctx.researchId).then(() => this.renderHistoryManage());
        // A fresh read whenever it opens with the bridge running (the copy may be older than the research).
        if (ctx?.status && (ctx.status.features ?? []).includes('history.events')) void this.readBridgeHistory(ctx.researchId);
        const input = document.getElementById('history-manage-search') as HTMLInputElement | null;
        if (input) {
            input.value = '';
            if (opts.place && ctx?.payload) {
                const name = treeNames(ctx.payload).place(opts.place);
                input.value = name;
                view.query = name;
            }
        }
        if (!reopen) {
            this.pushDialog(HISTORY_MANAGE_DIALOG_ID);
            modal.classList.add('active');
        }
        this.renderHistoryManage();
        const first = view.detail
            ? modal.querySelector<HTMLElement>('.hm-detail-title')
            : modal.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
        first?.focus({ preventScroll: true });
    },

    /**
     * spec 171 §3: the way back from a task of history in the research's Queue — "History: Moravia ›" (the region's
     * detail), "Local history: Horní Ostrovid ›" (the place's detail), "Place mapping ›" (Places). Null: nothing to
     * go back to (view mode: History of places is not offered).
     */
    historyQueueBack(link: HistoryTaskLink | undefined): { label: string; run: () => void } | null {
        if (!link || DataManager.isViewMode()) return null;
        const h = strings.history;
        const payload = this.historyManageContext()?.payload ?? null;
        if (link.what === 'places') return { label: h.queueBackMapping, run: () => this.openHistoryManage({ tab: 'places' }) };
        if ('region' in link) {
            const region = link.region;
            const name = regionName(payload?.regions?.[region] ?? payload?.events.find(e => e.region?.id === region)?.region ?? { id: region }, lang());
            return { label: h.queueBackRegion(name), run: () => this.openHistoryManage({ region }) };
        }
        const key = link.key ?? (payload ? Object.entries(payload.places).find(([, pl]) => pl.id === link.place)?.[0] : undefined);
        if (!key) return { label: h.queueBackPlace(link.place), run: () => this.openHistoryManage({ tab: 'places' }) };
        const name = payload ? treeNames(payload).place(key) : key;
        return { label: h.queueBackPlace(name), run: () => this.openHistoryManage({ site: key }) };
    },

    /** The way back (§3) after a queued task's kind tag in the research's Queue: `button.live-queue-hist`. */
    appendQueueHistBack(text: HTMLElement, q: { history?: HistoryTaskLink }): void {
        const back = this.historyQueueBack(q.history);
        if (!back) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'link-button live-queue-hist';
        btn.textContent = back.label;
        btn.onclick = (e) => {
            e.stopPropagation();
            back.run();
        };
        text.append(' ', btn);
    },

    /** A menu or link opening it (string arguments for inline handlers). */
    openHistoryManageFrom(from: string): void {
        // View mode (spec 153 §6): History of places is not offered (H4, H5).
        if (!guardEdit('edit')) return;
        if (from === 'legend') this.closeLifelineHistoryPopups();
        if (from === 'hidden') this.openHistoryManage({ tab: 'hidden' });
        else this.openHistoryManage({ tab: 'regions' });
    },

    closeHistoryManage(): void {
        this.closeLifelineHistoryPopups();
        document.getElementById(HISTORY_MANAGE_DIALOG_ID)?.classList.remove('active');
        this.dialogStack = this.dialogStack.filter(d => d !== HISTORY_MANAGE_DIALOG_ID);
        view = freshView();
        this.resetHistoryDetail();
        this.historyPickReset();
        this.historyPickFoot(null);
        this.renderHistorySettingsIfOpen();
    },

    /** The environment of the pure model for the open tree. */
    historyManageDrawn(): Drawn | null {
        const ctx = this.historyManageContext();
        if (!ctx) return null;
        const features = ctx.features;
        const status = ctx.status;
        const env: ManageEnv = {
            lang: lang(),
            features,
            // A satellite: the main window's bridge, as the main window mirrors it.
            bridgeUp: !!status && (!!ctx.base || ctx.viaMain),
            queue: ctx.queue,
            ...(status?.treeState ? { treeState: status.treeState } : {}),
            ...(status?.experiments ? { searchOn: status.experiments.history } : {}),
            offDone: ctx.offDone,
            canLinkOn: ctx.canLinkOn,
            ...(ctx.split ? { split: ctx.split } : {}),
            canOff: ctx.canOff,
            ...(status?.historyPace ? { pace: status.historyPace } : {}),
            // spec 171 §5: the way of searching and the local history by itself (the status's word).
            ...(status?.experiments?.historyMode ? { mode: status.experiments.historyMode } : {}),
            ...(typeof status?.experiments?.historyPlaces === 'boolean' ? { placesSelf: status.experiments.historyPlaces } : {}),
            formatDate,
            formatTime,
        };
        return {
            rid: ctx.researchId, payload: ctx.payload, env,
            names: ctx.payload ? treeNames(ctx.payload) : { place: k => k, person: () => '' },
            base: ctx.base, features,
        };
    },

    /** Redraw the open dialog (a read, a hiding, a write): the header, the tabs and the list; the search keeps its focus. */
    renderHistoryManage(): void {
        const modal = document.getElementById(HISTORY_MANAGE_DIALOG_ID);
        if (!modal) return;
        const h = strings.history;
        const treeId = DataManager.getCurrentTreeId();
        const tree = document.getElementById('history-manage-tree');
        if (tree) tree.textContent = (treeId ? TreeManager.getTreeMetadata(treeId)?.name : '') ?? '';
        const top = modal.querySelector<HTMLElement>('.hm-top');
        const stateEl = document.getElementById('history-manage-state');
        const body = document.getElementById('history-manage-body');
        if (!stateEl || !body || !top) return;
        const d = this.historyManageDrawn();
        modal.classList.toggle('is-detail', !!view.detail);
        const back = modal.querySelector<HTMLElement>('.hm-back');
        if (back) back.hidden = !view.detail;
        if (!d || !d.payload) {
            const noBridge = !!d && d.payload === null && !d.env.bridgeUp;
            const failed = d && !noBridge ? this.historyReadFailure(d.rid) : undefined;
            // §10.3: a read that did not come back within its limit says so, with Try again (not "Loading…" for ever).
            stateEl.innerHTML = failed
                ? `<div class="busy-msg is-err hm-read-failed" role="alert"><span class="busy-msg__text">${esc(failed === 'timeout'
                    ? strings.busy.errTimeout(Math.round(HISTORY_READ_TIMEOUT_MS / 1000)) : strings.busy.errOffline)}</span>`
                    + `<button type="button" class="link busy-msg__retry" data-hm="readAgain">${esc(strings.busy.retry)}</button></div>`
                : `<p class="hm-state-text">${esc(noBridge ? h.manageNoBridge : h.manageLoading)}</p>`;
            this.renderHistoryManageTabs(null);
            body.innerHTML = '';
            this.historyPickFoot(d);
            return;
        }
        // Header (§1.2). The kinds box's control keeps the focus across the redraw.
        const activeEl = document.activeElement as HTMLElement | null;
        const kindsFocus = activeEl && stateEl.contains(activeEl) && activeEl.closest('#hm-kinds')
            ? (activeEl.dataset.searchKind ? `[data-search-kind="${activeEl.dataset.searchKind}"]`
                : activeEl.dataset.hkAction ? `[data-hk-action="${activeEl.dataset.hkAction}"]`
                    : activeEl.dataset.hm ? `[data-hm="${activeEl.dataset.hm}"]` : '')
            : '';
        const head = manageHeader(d.payload, d.env);
        const link = head.link === 'enable'
            ? ` <button type="button" class="link hm-state-link" data-hm="enable">${researchActionLabel(h.enableSearch, researchLinkMark('experiment', { experimentDo: 'on' }), { size: 12 })}</button>` : '';
        const extra = (head.pace ? `<p class="hm-state-pace">${esc(head.pace)}</p>` : '')
            + `<p class="hm-state-summary">${esc(head.summary)}</p>`
            // spec 171 §3: the tasks of history in the research's queue (inside "Status ▾" on a phone held sideways).
            + (head.queueSummary ? `<p class="hm-state-summary hm-queue-summary">${esc(head.queueSummary)}</p>` : '');
        // K8.5: the history of regions and of places apart — off through the bridge, on only by the research's link.
        const switches = head.switches.length
            ? `<ul class="hm-switches">${head.switches.map(sw => `<li class="hm-switch${sw.on ? ' is-on' : ''}" data-switch="${sw.key}">`
                + `<span class="hm-switch-text">${esc(sw.text)}</span>`
                + (sw.action === 'off' ? ` <button type="button" class="link hm-state-link" data-hm="switchOff" data-key="${sw.key}"${pendAttrs(historyOriginPendKey(d.rid, sw.key))}>${esc(h.switchOff)}</button>`
                    + pendStatusHtml(historyOriginPendKey(d.rid, sw.key))
                    : sw.action === 'linkOn' ? ` <button type="button" class="link hm-state-link" data-hm="switchOn" data-key="${sw.key}">${researchActionLabel(h.switchOnLink, researchLinkMark('experiment', { experimentDo: 'on' }), { size: 12 })}</button>` : '')
                + pendRefusalHtml(historyOriginPendKey(d.rid, sw.key))
                + '</li>').join('')}</ul>`
            : '';
        stateEl.innerHTML = `<p class="hm-state-text">${esc(head.text)}${link}</p>`
            + head.notes.map(n => `<p class="hm-state-note">${esc(n)}</p>`).join('')
            + `<button type="button" class="hm-state-toggle" data-hm="state" aria-expanded="${view.stateOpen}">${esc(h.manageStateToggle)} <span aria-hidden="true">▾</span></button>`
            // After the toggle: on a phone held sideways "Status ▾" stays beside the sentence.
            + switches
            + `<div class="hm-state-extra${view.stateOpen ? ' is-open' : ''}">${extra}</div>`
            // spec 035: what the research searches (the same switches as Settings), and the alignment's link.
            + this.historyKindsManageHtml(d.rid);
        if (kindsFocus) stateEl.querySelector<HTMLElement>(`#hm-kinds ${kindsFocus}`)?.focus({ preventScroll: true });

        const rows = this.historyManageRows(d);
        this.renderHistoryManageTabs(rows);
        if (view.detail) {
            this.renderHistoryManageDetail(d, rows);
            this.historyPickFoot(d);
            return;
        }
        // Back from a detail: the list's own scroll (spec 171 §1).
        const scrollTop = view.listScroll ?? body.scrollTop;
        view.listScroll = null;
        // A row's link keeps its focus across the redraw (its write on its way, §5).
        const linkFocus = activeEl && body.contains(activeEl) && activeEl.matches('.hm-row-link[data-hm][data-key]')
            ? `.hm-row-link[data-hm="${CSS.escape(activeEl.dataset.hm!)}"][data-key="${CSS.escape(activeEl.dataset.key!)}"]` : '';
        body.innerHTML = this.historyManageList(d, rows);
        body.scrollTop = scrollTop;
        if (linkFocus) body.querySelector<HTMLElement>(linkFocus)?.focus({ preventScroll: true });
        if (view.focusPlace && view.tab === 'places') {
            const row = body.querySelector<HTMLElement>(`[data-place="${CSS.escape(view.focusPlace)}"]`);
            row?.classList.add('is-focus');
            row?.scrollIntoView({ block: 'center' });
            view.focusPlace = null;
        }
        this.historyPickFoot(d);
    },

    /** The detail open in the dialog (null: a tab's list). */
    historyManageDetailKey(): string | null {
        return view.detail;
    },

    /** spec 171 §2: the Hidden (by hand) or Deleted tab's rows the selection is counted over; null: not on that tab. */
    historyManagePickPool(d: Drawn, key: string): PickPool | null {
        if (view.detail || !d.payload) return null;
        const q = view.query;
        const filtered = q.trim() !== '';
        if (key === PICK_HIDDEN && view.tab === 'hidden') {
            const rows = hiddenRows(d.payload, d.env, d.names);
            return { all: rows.map(r => hiddenPickId(r.hide)), shown: rows.filter(r => matchesQuery(r.search, q)).map(r => hiddenPickId(r.hide)), filtered };
        }
        if (key === PICK_DELETED && view.tab === 'deleted') {
            const rows = deletedRows(d.payload, d.env, d.names);
            return { all: rows.map(r => r.event), shown: rows.filter(r => matchesQuery(r.search, q)).map(r => r.event), filtered };
        }
        return null;
    },

    /** Every tab's rows (search applied to the active one only — the counts of the others stay whole). */
    historyManageRows(d: Drawn): TabRows {
        const p = d.payload!;
        const sort: PlaceSort = SettingsManager.getHistoryPlacesSort();
        return {
            regions: regionGroups(p, d.env, d.names),
            places: placeGroups(p, d.env, d.names, sort),
            hidden: hiddenRows(p, d.env, d.names),
            alignHidden: hiddenAlignKinds(p, d.env),
            deleted: deletedRows(p, d.env, d.names),
        };
    },

    /** The switch (§1.3): Regions · Places · Hidden (· Deleted while there is one), with counts; the search's count. */
    renderHistoryManageTabs(rows: TabRows | null): void {
        const tabs = document.getElementById('history-manage-tabs');
        if (!tabs) return;
        const h = strings.history;
        const regionCount = rows ? rows.regions.reduce((n, g) => n + g.rows.length, 0) : 0;
        const placeCount = rows ? rows.places.find(g => g.key === 'all')?.rows.length ?? 0 : 0;
        const list: [ManageTab, string, number][] = [
            ['regions', h.tabRegions, regionCount],
            ['places', h.tabPlaces, placeCount],
            ['hidden', h.tabHidden, rows ? rows.hidden.length + rows.alignHidden.reduce((n, k) => n + k.n, 0) : 0],
        ];
        if (rows && rows.deleted.length) list.push(['deleted', h.tabDeleted, rows.deleted.length]);
        // Nothing deleted (any more): Hidden. While the copy loads the asked tab stays.
        if (rows && view.tab === 'deleted' && !rows.deleted.length) view.tab = 'hidden';
        tabs.innerHTML = list.map(([tab, label, n]) => {
            const on = tab === view.tab;
            return `<button type="button" role="tab" class="hm-tab sel-tab${on ? ' is-active' : ''}" data-sel-dir="down" id="hm-tab-${tab}" data-tab="${tab}"`
                + ` aria-selected="${on}" aria-controls="history-manage-body" tabindex="${on ? 0 : -1}">`
                + `<span class="sel-l" data-label="${esc(label)}">${esc(label)}</span> <span class="hm-tab-count">${n}</span></button>`;
        }).join('');
        const count = document.getElementById('history-manage-count');
        const clear = document.getElementById('history-manage-clear');
        if (count) {
            const total = !rows ? 0 : view.tab === 'regions' ? regionCount : view.tab === 'places' ? Object.keys(this.historyManageDrawn()?.payload?.places ?? {}).length
                : view.tab === 'hidden' ? rows.hidden.length + rows.alignHidden.length : rows.deleted.length;
            const found = !rows || !view.query ? 0 : this.historyManageMatches(rows).length;
            count.textContent = view.query ? h.searchCount(found, total) : '';
        }
        if (clear) clear.hidden = !view.query;
    },

    /** Keys of the active tab's rows matching the query. */
    historyManageMatches(rows: TabRows): string[] {
        const q = view.query;
        if (view.tab === 'regions') return rows.regions.flatMap(g => g.rows).filter(r => matchesQuery(r.search, q)).map(r => r.key);
        if (view.tab === 'places') {
            const all = rows.places.find(g => g.key === 'all')?.rows ?? [];
            return all.filter(r => matchesQuery(r.search, q)).map(r => r.key);
        }
        if (view.tab === 'hidden') {
            return [...rows.alignHidden.filter(k => matchesQuery(this.historyAlignKindSearch(k.kind), q)).map(k => `kind:${k.kind}`),
                ...rows.hidden.filter(r => matchesQuery(r.search, q)).map((_, i) => String(i))];
        }
        return rows.deleted.filter(r => matchesQuery(r.search, q)).map(r => r.event);
    },

    /** The active tab's list. */
    historyManageList(d: Drawn, rows: TabRows): string {
        const h = strings.history;
        const q = view.query;
        const none = `<p class="hm-empty">${esc(h.searchNone)}</p>`;
        const page = (key: string, items: string[]): string => {
            const limit = view.shown.get(key) ?? PAGE;
            const more = items.length - limit;
            return items.slice(0, limit).join('')
                + (more > 0 ? `<button type="button" class="hm-more" data-hm="more" data-group="${esc(key)}">${esc(h.showMore(Math.min(more, PAGE)))}</button>` : '');
        };
        if (view.tab === 'regions') {
            if (!rows.regions.length) return `<p class="hm-empty">${esc(h.regionsEmpty)}</p>`;
            const groups = rows.regions.map(g => ({ g, rows: g.rows.filter(r => matchesQuery(r.search, q)) })).filter(x => x.rows.length);
            if (!groups.length) return none;
            return groups.map(({ g, rows: rs }) => {
                const title = g.key === 'queue' ? h.groupQueue : g.key === 'done' ? h.groupDone : g.key === 'skip' ? h.groupSkip
                    : g.key === 'noRegion' ? h.groupNoRegion : '';
                const note = g.key === 'queue' ? (g.archive ? h.groupArchiveNote : h.groupQueueNote) : '';
                return `<section class="hm-group" data-group="${g.key}">`
                    + (title ? `<div class="hm-group-head"><h3 class="hm-group-title">${esc(title)}</h3>${note ? `<span class="hm-group-note">${esc(note)}</span>` : ''}</div>` : '')
                    + `<div class="hm-rows">${page(g.key, rs.map(r => this.historyManageRegionRow(r, g.key === 'all')))}</div></section>`;
            }).join('');
        }
        if (view.tab === 'places') {
            if (!Object.keys(d.payload!.places).length) return `<p class="hm-empty">${esc(h.placesEmpty)}</p>`;
            const r1 = !!d.payload!.regions;
            // The suggestions lead only to "Find local history…" (R6): without that flow they are not shown.
            const canFind = !!this.historyManagePlaceHook('find');
            const groups = rows.places.filter(g => g.key !== 'suggest' || canFind)
                .map(g => ({ g, rows: g.rows.filter(r => matchesQuery(r.search, q)) })).filter(x => x.rows.length);
            if (!groups.length) return none;
            return groups.map(({ g, rows: rs }) => {
                const title = g.key === 'unassigned' ? h.unassigned : g.key === 'suggest' ? h.suggest : `${h.allPlaces} · ${g.rows.length}`;
                const note = g.key === 'suggest' ? `<span class="hm-group-note">${esc(h.suggestNote)}</span>` : '';
                const sort = g.key === 'all' && r1
                    ? `<label class="hm-sort"><span class="sr-only">${esc(h.sortLabel)}</span><select data-hm="sort" aria-label="${esc(h.sortLabel)}">`
                        + `<option value="persons"${SettingsManager.getHistoryPlacesSort() === 'persons' ? ' selected' : ''}>${esc(h.sortPersons)}</option>`
                        + `<option value="alpha"${SettingsManager.getHistoryPlacesSort() === 'alpha' ? ' selected' : ''}>${esc(h.sortAlpha)}</option></select></label>`
                    : '';
                // A street under its municipality only while the municipality's row is listed too (a search may leave it out).
                const listed = new Set(rs.map(r => r.key));
                return `<section class="hm-group" data-group="${g.key}"><div class="hm-group-head"><h3 class="hm-group-title">${esc(title)}</h3>${note}${sort}</div>`
                    + `<div class="hm-rows">${page(g.key, rs.map(r => this.historyManagePlaceRow(r.under && !listed.has(r.under.key) ? { ...r, under: undefined } : r, g.key)))}</div></section>`;
            }).join('');
        }
        if (view.tab === 'hidden') {
            const canHide = manageCan(d.env, 'hide') || manageCan(d.env, 'hideAll');
            // spec 171 §2: "Select" beside the note; selecting, the boxes before the rows and "Select all (n)" over them.
            const note = this.historyManageNoteLine(h.hiddenListNote, this.historyPickButtonHtml(d, PICK_HIDDEN, rows.hidden.length > 0));
            const picked = pickedIn(PICK_HIDDEN);
            const hand = (): string => {
                if (!rows.hidden.length) return note + `<p class="hm-empty">${esc(h.hiddenEmpty)}</p>`;
                const items = rows.hidden.map((r, i) => ({ r, i })).filter(x => matchesQuery(x.r.search, q));
                if (!items.length) return note + none;
                return note + this.historyPickHeadHtml(d, PICK_HIDDEN)
                    + `<div class="hm-rows">${page('hidden', items.map(({ r, i }) => this.historyManageHiddenRow(r, i, canHide, picked)))}</div>`;
            };
            // spec 035: events hidden by aligning go first, by kind; then the hidings by hand as before.
            if (!rows.alignHidden.length && !d.features.includes(HISTORY_ALIGN_FEATURE)) return hand();
            const kinds = rows.alignHidden.filter(k => matchesQuery(this.historyAlignKindSearch(k.kind), q));
            const align = q && !kinds.length ? ''
                : '<section class="hm-group hm-align-group" data-group="align"><div class="hm-group-head">'
                    + `<h3 class="hm-group-title">${esc(h.hiddenAlignGroup)}</h3><span class="hm-group-note">${esc(h.hiddenAlignSub)}</span></div>`
                    + (kinds.length ? `<div class="hm-align-rows">${kinds.map(k => this.historyManageAlignRow(k, canHide)).join('')}</div>`
                        : `<p class="hm-align-empty">${esc(h.hiddenAlignEmpty)}</p>`)
                    + `<p class="hm-note hm-align-note">${esc(h.hiddenAlignNote)}</p></section>`;
            return align + `<section class="hm-group hm-hand-group" data-group="hand"><div class="hm-group-head"><h3 class="hm-group-title">${esc(h.hiddenHandGroup)}</h3></div>`
                + hand() + '</section>';
        }
        const note = this.historyManageNoteLine(h.deletedNote, this.historyPickButtonHtml(d, PICK_DELETED, rows.deleted.length > 0));
        const items = rows.deleted.filter(r => matchesQuery(r.search, q));
        if (!items.length) return note + none;
        const canRestore = manageCan(d.env, 'delete');
        const picked = pickedIn(PICK_DELETED);
        return note + this.historyPickHeadHtml(d, PICK_DELETED)
            + `<div class="hm-rows">${page('deleted', items.map(r => this.historyManageDeletedRow(r, canRestore, picked)))}</div>`;
    },

    historyManageRegionRow(r: RegionRow, plain: boolean): string {
        const h = strings.history;
        const mark = r.kind === 'local' ? '<span class="hm-mark is-local" aria-hidden="true"></span>'
            : r.kind === 'place' ? '<span class="hm-mark is-place" aria-hidden="true">▲</span>' : '';
        const busy = view.busy.has(r.key);
        const link = r.link
            ? rowLinkHtml(r.link, r.key, r.link === 'searchAgain' ? h.searchAgain : h.showAgain, busy) : '';
        // spec 171 §3: the task in the state's sentence ("Up · 37th in line · T0412 +1"), or its own line on a done region
        // ("filling years · T0588 · up"); a cancelled one offers planning again.
        const inLine = r.task && !r.taskLine ? ` · ${taskTagHtml(r.task)}` : '';
        const replan = !r.task && r.dropped && r.state && r.actions.includes('plan') ? ` · ${planLinkHtml('plan', r.key, 'hm-r-plan', busy)}` : '';
        const taskLine = r.task && r.taskLine
            ? `<span class="hm-r-task">${esc(r.taskLine).replace(esc(r.task.main.id), taskTagHtml(r.task, false))}`
                + (r.task.more ? ` <span class="hm-task-more" title="${esc(h.taskMoreTitle(r.task.moreWhat.map(w => h.taskWhat[w]).join(', ')))}">+${r.task.more}</span>` : '')
                + '</span>'
            : '';
        const state = r.state
            ? `<span class="hm-r-state-line"><span class="hm-glyph" aria-hidden="true">${esc(r.glyph)}</span><span>${esc(r.state)}${inLine}${replan}</span></span>`
                + (r.why ? `<span class="hm-r-why">${esc(r.why)}</span>` : '') + taskLine + link
            : taskLine + link;
        const actions = this.historyManageRegionActions(r);
        const note = view.notes.get(r.key);
        return `<div class="hm-row hm-region${r.dim ? ' is-dim' : ''}${plain ? ' is-plain' : ''}${r.open ? ' is-open' : ''}" data-key="${esc(r.key)}"`
            + `${r.open ? ` data-hm="open" tabindex="0" role="button" aria-label="${esc(r.name)}"` : ''}>`
            + `<div class="hm-r-name"><span class="hm-r-title-line">${mark}<span class="hm-r-title">${esc(r.name)}</span>`
            + (r.parent ? `<span class="hm-r-parent">${esc(r.parent)}</span>` : '') + '</span>'
            + (r.meta ? `<span class="hm-r-meta">${esc(r.meta)}</span>` : '')
            + (r.gaps ? `<span class="hm-r-gaps">${esc(r.gaps)}</span>` : '')
            + kindsFillHtml(r.fill, 'hm-r-fill') + '</div>'
            + `<div class="hm-r-state tone-${r.tone}">${state}</div>`
            + `<div class="hm-r-count"><span class="hm-r-events">${r.events === null ? '–' : r.events}</span>`
            + (r.hidden ? `<span class="hm-r-hidden">${esc(h.regionHidden(r.hidden))}</span>` : '') + '</div>'
            + `<div class="hm-r-act">${actions.length
                ? `<button type="button" class="hm-dots" data-hm="menu" data-kind="region" data-key="${esc(r.key)}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(h.more)}"${rowBusyAttrs(busy)}>${rowDotsInner(busy)}</button>` : ''}`
            + `<span class="hm-chev" aria-hidden="true">${r.open ? '›' : ''}</span></div>`
            + '</div>'
            + (note ? this.historyManageNote(r.key, note) : '');
    },

    /** The "⋯" items a region row has. */
    historyManageRegionActions(r: RegionRow): MenuItem[] {
        const h = strings.history;
        const out: MenuItem[] = [];
        if (r.actions.includes('first')) out.push({ id: 'first', label: h.findFirst, sub: h.findFirstSub });
        if (r.actions.includes('hideAll')) out.push({ id: 'hideAll', label: h.hideAllMenu, sub: h.hideAllSub });
        if (r.actions.includes('skip')) out.push({ id: 'skip', label: h.skipRegionMenu, sub: h.skipRegionSub });
        // spec 171 §2: always confirmed with its count.
        if (r.actions.includes('deleteAll')) out.push({ id: 'deleteAll', label: h.deleteAllRegion, sub: h.deleteAllRegionHint, danger: true });
        return out;
    },

    /** "Houses in this town (N) ›" of a place whose town has family houses (spec 030 §5): the Houses window on it. */
    historyManageHousesLink(r: PlaceRow): string {
        if (r.under) return '';
        const n = this.townFamilyHouseCount(r.name);
        return n ? `<button type="button" class="link hm-row-link hm-houses" data-hm="houses" data-key="${esc(r.key)}" data-town="${esc(r.name)}">${esc(strings.houses.familyHouses.townLink(n))}</button>` : '';
    },

    historyManagePlaceRow(r: PlaceRow, group: string): string {
        const h = strings.history;
        const busy = view.busy.has(`place:${r.key}`);
        const actions = this.historyManagePlaceActions(r);
        const assign = r.assign && this.historyManagePlaceHook('assign');
        const find = r.find && this.historyManagePlaceHook('find');
        const note = view.notes.get(`place:${r.key}`);
        const name = r.under
            ? `<span class="hm-p-name" title="${esc(r.name)}"><span class="hm-p-under" aria-hidden="true">↳</span>${esc(r.under.name)}<span class="sr-only">, ${esc(r.name)}</span></span>`
            : `<span class="hm-p-name">${esc(r.name)}</span>`;
        // spec 171 §1: the row opens the place's detail (a click outside its buttons and links, Enter).
        const open = r.open ? ` data-hm="openSite" data-key="${esc(r.key)}" tabindex="0" role="button" aria-label="${esc(r.name)}"` : '';
        return `<div class="hm-row hm-place${r.dim ? ' is-dim' : ''}${r.under ? ' is-under' : ''}${r.open ? ' is-open' : ''}" data-place="${esc(r.key)}" data-group="${esc(group)}"${open}>`
            + `<div class="hm-p-main">${name}`
            + (r.meta ? `<span class="hm-p-meta">${esc(r.meta)}</span>` : '')
            + (group === 'unassigned' && !r.meta && r.persons ? `<span class="hm-p-meta">${esc(h.placePersons(r.persons))}</span>` : '')
            + (r.why ? `<span class="hm-p-why">${esc(r.why)}</span>` : '')
            + kindsFillHtml(r.fill, 'hm-p-fill') + '</div>'
            + this.historyManagePlaceState(r, busy)
            + (r.events !== null && group === 'all' ? `<span class="hm-p-count">${r.events}</span>` : '')
            + (assign ? `<button type="button" class="hm-assign" data-hm="assign" data-key="${esc(r.key)}">${esc(h.assign)}</button>` : '')
            + (find ? `<button type="button" class="link hm-row-link" data-hm="find" data-key="${esc(r.key)}">${esc(h.placeFind)}</button>` : '')
            + this.historyManageHousesLink(r)
            + (actions.length ? `<button type="button" class="hm-dots" data-hm="menu" data-kind="place" data-key="${esc(r.key)}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(h.more)}"${rowBusyAttrs(busy)}>${rowDotsInner(busy)}</button>` : '')
            + (r.open ? '<span class="hm-chev" aria-hidden="true">›</span>' : '')
            + '</div>'
            + (note ? this.historyManageNote(`place:${r.key}`, note) : '');
    },

    /**
     * A place's state on its row: the research's word (a region waiting, skipped) and the state of its own history
     * ("Local history: first · T0601", spec 171 §3, §6) in one sentence; "Plan (AI)" where it is not looked for.
     */
    historyManagePlaceState(r: PlaceRow, busy: boolean): string {
        const h = strings.history;
        const link = r.link ? rowLinkHtml(r.link === 'auto' ? 'mapAuto' : 'searchAgainPlace', r.key, r.link === 'auto' ? h.mapAuto : h.searchAgain, busy) : '';
        if (!r.histText) {
            return r.state || r.link ? `<span class="hm-p-state tone-${r.tone}">${esc(r.state)}${link}</span>` : '';
        }
        const look = placeHistLook(r);
        const tone = r.state && r.tone !== 'light' ? r.tone : look.tone;
        const own = r.task && (r.hist === 'planned' || r.hist === 'first' || r.hist === 'running' || r.hist === 'waiting');
        const tail = r.task ? ` · ${taskTagHtml(r.task)}` : '';
        const plan = !own && r.plan && r.actions.includes('plan') ? ` · ${planLinkHtml('plan', `place:${r.key}`, 'hm-p-plan', busy)}` : '';
        return `<span class="hm-p-state tone-${tone}">`
            + (look.glyph ? `<span class="hm-glyph" aria-hidden="true">${esc(look.glyph)}</span>` : '')
            + `<span>${esc([r.state, r.histText].filter(Boolean).join(' · '))}${tail}${plan}</span>${link}</span>`;
    },

    /** A place's "⋯" items (R5 / R6 only once their flows are there). */
    historyManagePlaceActions(r: PlaceRow): MenuItem[] {
        const h = strings.history;
        const out: MenuItem[] = [];
        if (r.actions.includes('changeRegion') && this.historyManagePlaceHook('assign')) out.push({ id: 'assign', label: h.changeRegion, sub: '' });
        if (r.actions.includes('placeFind') && this.historyManagePlaceHook('find')) out.push({ id: 'find', label: h.placeFind, sub: '' });
        if (r.actions.includes('skip')) out.push({ id: 'skipPlace', label: h.skipPlaceMenu, sub: '' });
        if (r.actions.includes('openInPlaces')) out.push({ id: 'openInPlaces', label: `${h.openInPlaces} ›`, sub: '' });
        if (r.actions.includes('deleteAll')) out.push({ id: 'deleteAllPlace', label: h.deleteAllPlace, sub: h.deleteAllPlaceHint, danger: true });
        return out;
    },

    /**
     * A place flow of a later part: region choice (R5, `openHistoryRegionPicker(key)`)
     * or its own history (R6, `openHistoryPlaceFind(key)`). Not there: not offered.
     */
    historyManagePlaceHook(which: 'assign' | 'find'): ((key: string) => void) | null {
        const ui = this as unknown as Record<string, unknown>;
        const fn = ui[which === 'assign' ? 'openHistoryRegionPicker' : 'openHistoryPlaceFind'];
        return typeof fn === 'function' ? (key: string) => (fn as (k: string) => void).call(this, key) : null;
    },

    /** A tab's note with "Select" beside it (spec 171 §2; without it the note alone). */
    historyManageNoteLine(text: string, pickBtn: string): string {
        const note = `<p class="hm-note">${esc(text)}</p>`;
        return pickBtn ? `<div class="hm-note-line">${note}${pickBtn}</div>` : note;
    },

    historyManageHiddenRow(r: HiddenRow, index: number, canShow: boolean, picked: ReadonlySet<string> | null = null): string {
        const h = strings.history;
        const pid = hiddenPickId(r.hide);
        const on = !!picked?.has(pid);
        return `<div class="hm-row hm-hidden${r.region ? ' is-region' : ''}${on ? ' is-picked' : ''}" data-index="${index}" data-pick-id="${esc(pid)}">`
            + (picked ? pickBoxHtml(pid, on) : '')
            + `<span class="hm-h-year">${esc(r.year)}</span>`
            + `<span class="hm-h-main"><span class="hm-h-text"${langAttr(r.textLang)}>${esc(r.text)}</span><span class="hm-h-meta">${esc(r.meta)}</span></span>`
            + (canShow && !picked ? `<button type="button" class="link hm-h-act" data-hm="restoreHidden" data-index="${index}">${esc(r.region ? h.showAgain : h.restore)}</button>` : '')
            + '</div>';
    },

    /** A kind hidden by aligning: its symbol, "War · 3", regional and local, Show again. */
    historyManageAlignRow(k: HiddenAlignKind, canShow: boolean): string {
        const h = strings.history;
        const name = h.kinds[k.kind];
        const shown = name.charAt(0).toLocaleUpperCase() + name.slice(1);
        return `<div class="hm-row hm-align-kind" data-kind="${k.kind}">`
            + `<span class="hm-ak-mark" aria-hidden="true">${historyKindSvg(k.kind, 15)}</span>`
            + `<span class="hm-h-main"><span class="hm-h-text">${esc(shown)} · ${k.n}</span><span class="hm-h-meta">${esc(h.hiddenAlignMeta(k.general, k.local))}</span></span>`
            + (canShow ? `<button type="button" class="hm-ak-act" data-hm="showAgainKind" data-key="${k.kind}"${rowBusyAttrs(view.busy.has(`kind:${k.kind}`))}>`
                + `${busyButtonHtml(esc(h.showAgain), strings.busy.saving)}</button>` : '')
            + '</div>';
    },

    /** What the Hidden tab's search finds a kind by: its name in the UI language. */
    historyAlignKindSearch(kind: HistoryKind): string {
        return strings.history.kinds[kind].toLocaleLowerCase();
    },

    historyManageDeletedRow(r: DeletedRow, canRestore: boolean, picked: ReadonlySet<string> | null = null): string {
        const h = strings.history;
        const note = view.notes.get(`deleted:${r.event}`);
        const on = !!picked?.has(r.event);
        return `<div class="hm-row hm-hidden hm-deleted${on ? ' is-picked' : ''}" data-event="${esc(r.event)}" data-pick-id="${esc(r.event)}">`
            + (picked ? pickBoxHtml(r.event, on) : '')
            + `<span class="hm-h-year">${esc(r.year)}</span>`
            + `<span class="hm-h-main"><span class="hm-h-text"${langAttr(r.textLang)}>${esc(r.text)}</span><span class="hm-h-meta">${esc(r.meta)}</span></span>`
            + (canRestore && !picked ? `<button type="button" class="link hm-h-act" data-hm="restoreDeleted" data-key="${esc(r.event)}"${rowBusyAttrs(view.busy.has(`deleted:${r.event}`))}>${esc(h.restoreDeleted)}`
                + `<span class="busy-slot is-later" aria-hidden="true">${view.busy.has(`deleted:${r.event}`) ? busySpinHtml(12) : ''}</span></button>` : '')
            + '</div>'
            + (note ? this.historyManageNote(`deleted:${r.event}`, note) : '');
    },

    historyManageNote(key: string, note: RowNote): string {
        return `<p class="hm-row-note is-${note.tone}" data-note="${esc(key)}" role="status">${esc(note.text)}`
            + (note.link ? ` <button type="button" class="link" data-hm="noteLink" data-key="${esc(key)}">${researchActionLabel(note.link.label, note.link.mark ?? 'none', { size: 12 })}</button>` : '')
            + '</p>';
    },

    /**
     * A detail (§2), nested: its mark, name, sub-line, state (with the gaps)
     * and the region's "⋯" under the header's "‹ History of places" (the
     * header's own title and the switch step aside). The events (filters,
     * list, menus) are drawn into `.hm-detail-body` by history-detail-ui.ts.
     * A redraw of the same detail keeps its scroll and the focused control
     * (`data-hfocus`, with the caret of a text field).
     */
    renderHistoryManageDetail(d: Drawn, rows: TabRows): void {
        const body = document.getElementById('history-manage-body');
        if (!body || !view.detail) return;
        const key = view.detail;
        const same = body.querySelector<HTMLElement>('.hm-detail')?.dataset.key === key;
        const active = document.activeElement as HTMLElement | null;
        const focusKey = same && active && body.contains(active) ? active.closest<HTMLElement>('[data-hfocus]')?.dataset.hfocus ?? null : null;
        const caret = active instanceof HTMLInputElement && active.type === 'search' ? [active.selectionStart, active.selectionEnd] as const : null;
        const scrollTop = same ? body.scrollTop : 0;

        const site = detailOwner(key).kind === 'site';
        const head0 = site ? this.historyManageSiteHead(d, rows, key) : null;
        const row = rows.regions.flatMap(g => g.rows).find(r => r.key === key);
        const owner = row?.kind ?? (key === 'local' ? 'local' : key.startsWith('place:') ? 'place' : 'region');
        const title = row?.name ?? regionName({ id: key }, lang());
        const head = this.historyDetailHead(d, key, row);
        const state = [head.state, head.gaps].filter(Boolean).join(' · ');
        const mark = owner === 'local' ? '<span class="hm-mark is-local" aria-hidden="true"></span>'
            : owner === 'place' ? '<span class="hm-mark is-place" aria-hidden="true">▲</span>'
                : '<span class="hm-mark is-region" aria-hidden="true"></span>';
        const dots = row?.actions.length
            ? `<button type="button" class="hm-dots hm-detail-dots" data-hm="menu" data-kind="region" data-key="${esc(key)}" aria-haspopup="menu" aria-expanded="false"`
                + ` aria-label="${esc(strings.history.more)}" data-hfocus="dots"${rowBusyAttrs(view.busy.has(key))}>${rowDotsInner(view.busy.has(key))}</button>` : '';
        // §6a.6: a place done — "Search again in the research" opens the research's terminal (nothing starts here).
        const placeKeyOf = owner === 'place' ? key.slice('place:'.length) : '';
        const again = placeKeyOf && this.historyPlaceSearchAgainShown(placeKeyOf)
            ? `${state ? ' · ' : ''}<button type="button" class="link hm-detail-again" data-hm="placeAgain" data-key="${esc(placeKeyOf)}" data-hfocus="placeAgain">${esc(strings.history.placeSearchAgain)}</button>`
            : '';
        const note = view.notes.get(key);
        const fill = this.historyManageDetailFill(d, key);
        // spec 171 §2: "Select" beside the title (the detail has events and hiding goes).
        const pickBtn = this.historyPickButtonHtml(d, key, this.historyDetailRows(d, key).length > 0);
        body.innerHTML = `<div class="hm-detail" data-key="${esc(key)}">`
            + (head0 ?? ('<div class="hm-detail-head"><div class="hm-detail-line">'
            + `<h3 class="hm-detail-title" tabindex="-1" data-hfocus="title">${mark}<span class="hm-detail-name">${esc(title)}</span>`
            + (head.sub ? ` <span class="hm-detail-sub">${esc(head.sub)}</span>` : '') + '</h3>' + pickBtn + dots + '</div>'
            + (state || again ? `<p class="hm-detail-state">${esc(state)}${again}</p>` : '')))
            + (head0 ? '' : this.historyManageTasksHtml(d, key, manageCan(d.env, 'tasks') ? d.payload?.regions?.[key]?.tasks ?? [] : []))
            + (fill ? `<p class="hm-detail-fill">${fill}</p>` : '')
            + (note ? `<p class="hm-detail-note is-${note.tone}" role="status">${esc(note.text)}</p>` : '')
            + '</div><div class="hm-detail-body"></div></div>';
        this.renderHistoryRegionDetail(body.querySelector('.hm-detail-body') as HTMLElement, key, d);
        body.scrollTop = scrollTop;
        if (!focusKey) return;
        const target = body.querySelector<HTMLElement>(`[data-hfocus="${CSS.escape(focusKey)}"]`);
        target?.focus({ preventScroll: true });
        if (caret && target instanceof HTMLInputElement) {
            try { target.setSelectionRange(caret[0], caret[1]); } catch { /* not a text field */ }
        }
    },

    /**
     * The head of a place's detail (spec 171 §1, without its closing `</div>`'s siblings): the tree's spelling and "place",
     * Select and the place's "⋯"; its regions with years, people and events; "▲ Local history and surroundings: {state} ·
     * {area}" with "Search again in the research" where it goes (an older research too).
     */
    historyManageSiteHead(d: Drawn, rows: TabRows, key: string): string {
        const h = strings.history;
        const placeKeyOf = key.slice('site:'.length);
        const sh = siteHead(d.payload!, d.env, d.names, key);
        const prow = rows.places.flatMap(g => g.rows).find(r => r.key === placeKeyOf);
        const busy = view.busy.has(`place:${placeKeyOf}`);
        const dots = prow && this.historyManagePlaceActions(prow).length
            ? `<button type="button" class="hm-dots hm-detail-dots" data-hm="menu" data-kind="place" data-key="${esc(placeKeyOf)}" aria-haspopup="menu" aria-expanded="false"`
                + ` aria-label="${esc(h.more)}" data-hfocus="dots"${rowBusyAttrs(busy)}>${rowDotsInner(busy)}</button>` : '';
        const has = this.historyDetailRows(d, key).length > 0;
        const again = this.historyPlaceSearchAgainShown(placeKeyOf)
            ? `<button type="button" class="link hm-detail-again" data-hm="placeAgain" data-key="${esc(placeKeyOf)}" data-hfocus="placeAgain">${esc(h.placeSearchAgain)}</button>`
            : '';
        // spec 171 §3, §4: its own history's task in the line ("first · T0601") with the task's actions under it;
        // "Plan (AI)" where it is not looked for, on a device the computer's sentence instead.
        const tasks = manageCan(d.env, 'tasks') ? d.payload!.places[placeKeyOf]?.tasks ?? [] : [];
        const ownTask = tasks.find(t => t.what === 'place');
        const parts = [sh.own, sh.area].filter(Boolean).map(esc);
        if (ownTask && sh.own) parts.splice(1, 0, taskIdHtml(ownTask.id));
        if (!ownTask && prow?.plan && prow.actions.includes('plan')) parts.push(planLinkHtml('plan', `place:${placeKeyOf}`, 'hm-detail-plan', busy));
        else if (!ownTask && prow?.planOnComputer) parts.push(`<span class="hm-detail-why">${esc(h.planOnComputer)}</span>`);
        const own = parts.join(' · ');
        const ownLine = own || again
            ? `<p class="hm-detail-state hm-detail-place"><span class="hm-mark is-place" aria-hidden="true">▲</span> ${own}${own && again ? ' · ' : ''}${again}</p>` : '';
        const acts = ownTask ? this.historyManageTaskActsHtml(d, `place:${placeKeyOf}`, ownTask) : '';
        return '<div class="hm-detail-head"><div class="hm-detail-line">'
            + `<h3 class="hm-detail-title" tabindex="-1" data-hfocus="title"><span class="hm-detail-name">${esc(sh.name)}</span> <span class="hm-detail-sub">${esc(h.siteSub)}</span></h3>`
            + this.historyPickButtonHtml(d, key, has) + dots + '</div>'
            + (sh.meta ? `<p class="hm-detail-state">${esc(sh.meta)}</p>` : '')
            + ownLine + acts
            + this.historyManageTasksHtml(d, `place:${placeKeyOf}`, tasks.filter(t => t !== ownTask));
    },

    /**
     * A detail's tasks in the queue (spec 171 §3): "Tasks in the queue · n", a row per living task — its label, its kind
     * and state, the reason it was parked, and its own "⋯" (§4). '' without tasks (or `history.tasks`).
     */
    historyManageTasksHtml(d: Drawn, rowKey: string, tasks: readonly HistoryTask[]): string {
        if (!tasks.length || !manageCan(d.env, 'tasks')) return '';
        const h = strings.history;
        const busy = view.busy.has(rowKey);
        const rows = tasks.map(t => {
            const look = manageRowTask([t], d.env);
            const text = [h.taskWhat[t.what], look ? lcFirst(look.state) : '', t.reason ? h.taskReason(t.reason) : ''].filter(Boolean).join(' · ');
            const menu = manageTaskActions(t, d.env).length > 0 || t.state === 'doing';
            return `<div class="hm-task-row" data-task="${esc(t.id)}">${taskIdHtml(t.id)}<span class="hm-task-text">${esc(text)}</span>`
                + (menu ? `<button type="button" class="hm-dots" data-hm="taskMenu" data-task="${esc(t.id)}" data-key="${esc(rowKey)}" aria-haspopup="menu" aria-expanded="false"`
                    + ` aria-label="${esc(strings.research.taskMenu)}" data-hfocus="task-${esc(t.id)}"${rowBusyAttrs(busy)}>${rowDotsInner(busy)}</button>` : '')
                + '</div>';
        }).join('');
        return `<div class="hm-tasks"><p class="hm-tasks-title">${esc(h.tasksTitle(tasks.length))}</p>${rows}</div>`;
    },

    /** A place's own task's actions as links under its line (spec 171 §4: "Back to its usual place · Park… · Cancel task…"). */
    historyManageTaskActsHtml(d: Drawn, rowKey: string, task: HistoryTask): string {
        const h = strings.history;
        const acts = manageTaskActions(task, d.env);
        if (task.state === 'doing') return `<p class="hm-detail-acts"><span class="hm-detail-why">${esc(h.taskRunning)}</span></p>`;
        if (!acts.length) return '';
        const label: Record<ManageTaskAction, string> = {
            taskNext: h.taskNext, taskDefault: h.taskDefault, taskPark: h.taskPark, taskWake: h.taskWake, taskCancel: h.taskCancel,
        };
        const busy = view.busy.has(rowKey);
        return '<p class="hm-detail-acts">' + acts.map(a => `<button type="button" class="link hm-row-link" data-hm="taskAct" data-act="${a}" data-task="${esc(task.id)}"`
            + ` data-key="${esc(rowKey)}" data-hfocus="act-${a}"${busy ? ' aria-disabled="true"' : ''}>${esc(label[a])}</button>`).join('') + '</p>';
    },

    /** spec 035: the detail's "searching kinds" line (a region's or a place's `kindsFill`). */
    historyManageDetailFill(d: Drawn, key: string): string {
        const placeOf = key.startsWith('place:') ? key.slice('place:'.length) : key.startsWith('site:') ? key.slice('site:'.length) : '';
        const fill = placeOf ? d.payload?.places[placeOf]?.kindsFill : d.payload?.regions?.[key]?.kindsFill;
        return kindsFillHtml(fill, 'hm-detail-fill-line');
    },

    /** Open a row's detail (a click on the row). */
    openHistoryManageDetail(key: string): void {
        // spec 171 §1: a place's own history ("X and surroundings", old links) opens the place's detail.
        const to = key.startsWith('place:') ? siteKey(key.slice('place:'.length)) : key;
        if (view.detail === to) return;
        if (view.detail) view.prev.push(view.detail);
        else view.listScroll = document.getElementById('history-manage-body')?.scrollTop ?? null;
        view.detail = to;
        this.historyPickReset();
        this.renderHistoryManage();
        document.querySelector<HTMLElement>(`#${HISTORY_MANAGE_DIALOG_ID} .hm-detail-title`)?.focus({ preventScroll: true });
    },

    /**
     * Escape (§2.1): on a desktop it closes the dialog, detail or not; on a
     * tablet or a phone it leaves a detail first.
     */
    historyManageEscape(): void {
        // Selecting: Escape ends the selection first.
        const scope = view.detail ?? (view.tab === 'hidden' ? PICK_HIDDEN : view.tab === 'deleted' ? PICK_DELETED : '');
        if (scope && pickedIn(scope)) { this.historyPickToggle(scope); return; }
        if (view.detail && !media(MQ_DESKTOP)) this.closeHistoryManageDetail();
        else this.closeHistoryManage();
    },

    /** "‹ History of places": back to the list, its row focused. */
    closeHistoryManageDetail(): void {
        const key = view.detail;
        this.historyPickReset();
        // A detail opened from another one ("Whole region ›" of a place's detail): back there.
        const prev = view.prev.pop();
        if (prev) {
            view.detail = prev;
            this.renderHistoryManage();
            document.querySelector<HTMLElement>(`#${HISTORY_MANAGE_DIALOG_ID} .hm-detail-title`)?.focus({ preventScroll: true });
            return;
        }
        view.detail = null;
        this.renderHistoryManage();
        if (!key) return;
        // A place's detail: back to its row (Places, or "X and surroundings" under Without region).
        const owner = detailOwner(key);
        const sel = owner.kind === 'site'
            ? `[data-place="${CSS.escape(owner.id)}"][data-hm="openSite"], [data-key="${CSS.escape(`place:${owner.id}`)}"]`
            : `[data-key="${CSS.escape(key)}"]`;
        document.querySelector<HTMLElement>(`#history-manage-body ${sel.split(', ').join(', #history-manage-body ')}`)?.focus({ preventScroll: true });
    },

    // ─── Events of the dialog (wired once) ────────────────────────────────

    /** Wire the static dialog's handlers (once, at startup). */
    initHistoryManage(): void {
        const modal = document.getElementById(HISTORY_MANAGE_DIALOG_ID);
        if (!modal || modal.dataset.wired) return;
        modal.dataset.wired = '1';
        const input = document.getElementById('history-manage-search') as HTMLInputElement | null;
        input?.addEventListener('input', () => {
            view.query = input.value;
            view.shown.clear();
            this.renderHistoryManage();
        });
        input?.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && input.value) {
                e.preventDefault();
                e.stopPropagation();
                input.value = '';
                view.query = '';
                this.renderHistoryManage();
            }
        });
        document.getElementById('history-manage-clear')?.addEventListener('click', () => {
            if (!input) return;
            input.value = '';
            view.query = '';
            this.renderHistoryManage();
            input.focus();
        });
        const tabs = document.getElementById('history-manage-tabs');
        tabs?.addEventListener('click', (e) => {
            const tab = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]');
            if (tab) this.historyManageTab(tab.dataset.tab as ManageTab);
        });
        tabs?.addEventListener('keydown', (e) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
            const all = Array.from(tabs.querySelectorAll<HTMLElement>('[data-tab]'));
            const at = all.findIndex(t => t.dataset.tab === view.tab);
            const next = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1
                : e.key === 'ArrowRight' ? (at + 1) % all.length : (at + all.length - 1) % all.length;
            e.preventDefault();
            this.historyManageTab(all[next].dataset.tab as ManageTab);
            tabs.querySelector<HTMLElement>(`[data-tab="${all[next].dataset.tab}"]`)?.focus();
        });
        modal.addEventListener('click', (e) => this.historyManageClick(e));
        modal.addEventListener('change', (e) => {
            const box = (e.target as HTMLElement).closest<HTMLInputElement>('input[data-pick]');
            if (box) { this.historyPickBox(box); return; }
            const sel = (e.target as HTMLElement).closest<HTMLSelectElement>('select[data-hm="sort"]');
            if (!sel) return;
            SettingsManager.setHistoryPlacesSort(sel.value === 'alpha' ? 'alpha' : 'persons');
            this.renderHistoryManage();
        });
        modal.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const row = e.target as HTMLElement;
            if (row.matches?.('.hm-region[data-hm="open"]')) {
                e.preventDefault();
                this.openHistoryManageDetail(row.dataset.key ?? '');
            } else if (row.matches?.('.hm-place[data-hm="openSite"]')) {
                e.preventDefault();
                this.openHistoryManageDetail(siteKey(row.dataset.key ?? ''));
            }
        });
    },

    /**
     * The header's "Switch off" of the history of regions or of places (6.1, B197): the link dashed and locked with
     * "Turning off…" until the research answers; refused, its sentence under the switch's line with "Try again".
     */
    async historyManageSwitchOff(which: 'regions' | 'places'): Promise<void> {
        const rid = this.historyManageDrawn()?.rid;
        if (!rid) return;
        const key = historyOriginPendKey(rid, which);
        if (isPend(key)) return;
        startPend(key, { label: strings.busy.turningOff, redraw: () => this.renderHistoryManage() });
        this.renderHistoryManage();
        let refused: PendRefusal | undefined;
        const ok = await this.historyDisableSearch(which, {
            onRefused: (text, alt) => {
                refused = { text, retry: () => void this.historyManageSwitchOff(which), ...(alt ? { alt } : {}) };
            },
        });
        await endPend(key, ok ? undefined : refused);
        this.renderHistoryManage();
        this.renderHistorySettingsIfOpen();
    },

    historyManageTab(tab: ManageTab): void {
        if (view.tab === tab) return;
        view.tab = tab;
        this.historyPickReset();
        view.shown.clear();
        this.renderHistoryManage();
    },

    /** One click handler for the dialog's buttons and rows. */
    historyManageClick(e: MouseEvent): void {
        const t = e.target as HTMLElement;
        // spec 171 §2: selecting, a click on a row flips its box.
        if (this.historyPickRowClick(e)) return;
        const el = t.closest<HTMLElement>('[data-hm]');
        if (!el || !(e.currentTarget as HTMLElement).contains(el)) return;
        // A row's write on its way: its button and "⋯" wait (drawn locked, focus kept).
        if (el.getAttribute('aria-busy') === 'true') return;
        const act = el.dataset.hm;
        const key = el.dataset.key ?? '';
        switch (act) {
            case 'open':
                if (t.closest('button, a, select')) return;
                this.openHistoryManageDetail(key);
                return;
            case 'openSite':
                if (t.closest('button, a, select, input, label')) return;
                this.openHistoryManageDetail(siteKey(key));
                return;
            case 'back': this.closeHistoryManageDetail(); return;
            // spec 171 §3: a task's label — the research's Queue with the task searched (the manager closes: the overview is a side panel).
            case 'task': {
                const id = el.dataset.task ?? '';
                if (!id) return;
                this.closeHistoryManage();
                this.openQueueSearch(id);
                return;
            }
            case 'pick': this.historyPickToggle(key); return;
            case 'pf': this.historyPickAction(el.dataset.pf ?? '', el); return;
            case 'enable': this.historyEnableSearch(); return;
            case 'readAgain': {
                const d = this.historyManageDrawn();
                if (!d) return;
                // The read starts at once (its failure is cleared while it runs): "Loading…" again until it ends.
                const read = this.historyReadRetry(d.rid);
                this.renderHistoryManage();
                void read;
                return;
            }
            case 'switchOff': if (key === 'regions' || key === 'places') void this.historyManageSwitchOff(key); return;
            case 'switchOn': if (key === 'regions' || key === 'places') this.historyLaunchExperiment('on', key); return;
            case 'state':
                view.stateOpen = !view.stateOpen;
                this.renderHistoryManage();
                document.querySelector<HTMLElement>(`#${HISTORY_MANAGE_DIALOG_ID} .hm-state-toggle`)?.focus();
                return;
            case 'more': {
                const g = el.dataset.group ?? '';
                view.shown.set(g, (view.shown.get(g) ?? PAGE) + PAGE);
                this.renderHistoryManage();
                return;
            }
            case 'menu': this.historyManageMenu(el.dataset.kind as 'region' | 'place', key, el); return;
            case 'searchAgain': void this.historyManageSkip({ region: key, do: 'undo' }, key); return;
            case 'searchAgainPlace': void this.historyManageSkip({ place: key, do: 'undo' }, `place:${key}`); return;
            case 'mapAuto': void this.historyManageMapAuto(key); return;
            case 'showAgain': this.historyManageShowAgain(key); return;
            case 'assign': this.historyManagePlaceHook('assign')?.(key); return;
            case 'find': this.historyManagePlaceHook('find')?.(key); return;
            case 'houses': if (el.dataset.town) this.showTownHouses(el.dataset.town, HISTORY_MANAGE_DIALOG_ID); return;
            // Working from the click until the research answers (B192): one send however often it is asked.
            case 'placeAgain': void runBusy(el, () => this.historyPlaceSearchAgain(key), { label: strings.busy.sending, kind: 'write' }); return;
            case 'restoreHidden': this.historyManageRestoreHidden(Number(el.dataset.index)); return;
            case 'kindsToggle': this.historyKindsManageToggle(); return;
            case 'align': this.openHistoryAlign(); return;
            case 'showAgainKind': if ((HISTORY_KINDS as readonly string[]).includes(key)) void this.historyManageShowAgainKind(key as HistoryKind); return;
            case 'restoreDeleted': void this.historyManageRestoreDeleted(key); return;
            case 'noteLink': view.notes.get(key)?.link?.run(); return;
            default: return;
        }
    },

    /** A row's "⋯": a menu by the button; on a phone a bottom sheet with Cancel. */
    historyManageMenu(kind: 'region' | 'place', key: string, anchor: HTMLElement): void {
        const d = this.historyManageDrawn();
        if (!d?.payload) return;
        const rows = this.historyManageRows(d);
        let head = '';
        let items: MenuItem[] = [];
        if (kind === 'region') {
            const r = rows.regions.flatMap(g => g.rows).find(x => x.key === key);
            if (!r) return;
            head = [r.name, r.state].filter(Boolean).join(' · ');
            items = this.historyManageRegionActions(r);
        } else {
            // A place can be listed in several groups (a suggestion and All places): take the button's own row.
            const group = anchor.closest<HTMLElement>('.hm-place[data-group]')?.dataset.group;
            // The place's detail (spec 171 §1): its row wherever it is listed.
            const r = rows.places.find(g => g.key === group)?.rows.find(x => x.key === key)
                ?? rows.places.flatMap(g => g.rows).find(x => x.key === key);
            if (!r) return;
            head = [r.name, r.meta].filter(Boolean).join(' · ');
            items = this.historyManagePlaceActions(r);
        }
        if (!items.length) return;
        const run = (id: string): void => this.historyManageRowAction(id, key);
        const item = (cls: string, it: MenuItem): string =>
            (it.danger ? '<div class="hd-menu-sep" role="separator"></div>' : '')
            + `<button type="button" role="menuitem" class="${cls}${it.danger ? ' is-danger' : ''}" data-scope="${esc(it.id)}">`
            + `<span class="pm-lifeline-hmenu-label">${esc(it.label)}</span>${it.sub ? `<span class="pm-lifeline-hmenu-hint">${esc(it.sub)}</span>` : ''}</button>`;
        if (media(MQ_MOBILE)) {
            const sheet = this.showLifelineHistorySheet('hm-menu-sheet', 'menu', head,
                `<div class="pm-lifeline-hsheet-head">${esc(head)}</div><div class="bottom-sheet-items">${items.map(it => item('bottom-sheet-item pm-lifeline-hsheet-item', it)).join('')}</div>`
                + `<button type="button" class="bottom-sheet-item pm-lifeline-hsheet-cancel">${esc(strings.buttons.cancel)}</button>`);
            sheet.addEventListener('click', (e) => {
                const target = e.target as HTMLElement;
                const row = target.closest<HTMLElement>('[data-scope]');
                if (row) {
                    this.hideBottomSheet();
                    run(row.dataset.scope ?? '');
                } else if (target.closest('.pm-lifeline-hsheet-cancel')) {
                    this.hideBottomSheet();
                }
            });
            sheet.addEventListener('keydown', (e) => this.lifelineHistoryMenuKeys(e, sheet));
            sheet.querySelector<HTMLElement>('[data-scope]')?.focus({ preventScroll: true });
            return;
        }
        if (anchor.getAttribute('aria-expanded') === 'true') {
            this.closeLifelineHistoryPopups();
            anchor.focus();
            return;
        }
        this.closeLifelineHistoryPopups();
        const menu = document.createElement('div');
        menu.className = 'pm-lifeline-hmenu hm-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', head);
        menu.innerHTML = `<div class="pm-lifeline-hmenu-head" role="presentation">${esc(head)}</div>`
            + items.map(it => item('pm-lifeline-hmenu-item', it)).join('');
        menu.addEventListener('click', (e) => {
            const row = (e.target as HTMLElement).closest<HTMLElement>('[data-scope]');
            if (!row) return;
            e.stopPropagation();
            this.closeLifelineHistoryPopups();
            anchor.setAttribute('aria-expanded', 'false');
            run(row.dataset.scope ?? '');
        });
        this.openLifelineHistoryPopup(menu, anchor, (e) => this.lifelineHistoryMenuKeys(e, menu));
        menu.querySelector<HTMLElement>('[data-scope]')?.focus();
    },

    historyManageRowAction(id: string, key: string): void {
        switch (id) {
            case 'first': void this.historyManageFirst(key); return;
            case 'hideAll': void this.historyManageHideAll(key); return;
            case 'skip': void this.historyManageSkipRegion(key); return;
            case 'skipPlace': void this.historyManageSkipPlace(key); return;
            case 'assign': this.historyManagePlaceHook('assign')?.(key); return;
            case 'find': this.historyManagePlaceHook('find')?.(key); return;
            case 'openInPlaces': this.historyManageOpenInPlaces(key); return;
            case 'deleteAll': void this.historyDeleteAllRegion(key); return;
            case 'deleteAllPlace': void this.historyDeleteAllPlace(key); return;
            default: return;
        }
    },

    // ─── Row actions (§3.3–§3.5, §5.2) ─────────────────────────────────────

    /** "Back to the research's choice" (§4.3): `{place, do: 'auto'}`, Undo puts the regions by hand back. */
    async historyManageMapAuto(key: string): Promise<void> {
        const d = this.historyManageDrawn();
        const rowKey = `place:${key}`;
        if (!d?.base || !d.payload || view.busy.has(rowKey)) return;
        const undo = mapUndoBody(key, d.payload.places[key]);
        const name = d.names.place(key);
        view.busy.add(rowKey);
        view.notes.delete(rowKey);
        this.renderHistoryManage();
        const before = this.researchHeadNow(d.rid);
        const r = await postBridgeMap(d.base, { place: key, do: 'auto' }, d.features);
        view.busy.delete(rowKey);
        if (!r.ok) { this.historyManageRefused(rowKey, r); return; }
        this.historyManageWritten(d.rid, before, r);
        this.renderHistoryManage();
        this.showToast(strings.history.toastAuto(name), 8000, {
            kind: 'history-map',
            // Undo works in the toast (§4): "Undoing…", then its end there.
            action: { label: strings.history.undo, run: () => undoInToast(said => this.historyMapWrite(undo, said)), work: { label: strings.busy.reverting, sub: name } },
        });
    },

    /** A region's name in the UI language (its id when the payload has none). */
    historyManageRegionName(key: string): string {
        const d = this.historyManageDrawn();
        const r = d?.payload?.regions?.[key] ?? d?.payload?.events.find(e => e.region?.id === key)?.region;
        return regionName(r ?? { id: key }, lang());
    },

    /** A refusal of a write (§3.7): busy under the row, the rest a toast with the bridge's sentence. The rows stay. */
    historyManageRefused(rowKey: string, r: HistoryWriteRefusal): void {
        const h = strings.history;
        if (r.code === 'busy') {
            view.notes.set(rowKey, { text: h.errBusy, tone: 'error' });
        } else if (r.code === 'off') {
            // Only "Find first" is refused so (the history of regions off).
            view.notes.set(rowKey, { ...this.historyOffNote(r, 'regions'), tone: 'info' });
        } else if (r.code === 'archive') {
            view.notes.set(rowKey, { text: h.findArchive(r.reason), tone: 'info' });
        } else if (r.code === 'skipped') {
            // R4: "first" of a region not searched for this tree — "Search again" first (the bridge never undoes the choice itself).
            const d = this.historyManageDrawn();
            view.notes.set(rowKey, {
                text: h.toastSkipped(this.historyManageRegionName(rowKey)), tone: 'info',
                ...(d && manageCan(d.env, 'skip') ? {
                    link: { label: h.searchAgain, run: () => { void this.historyManageSkip({ region: rowKey, do: 'undo' }, rowKey); } },
                } : {}),
            });
            const ctx = this.historyManageContext();
            if (ctx) void this.readBridgeHistory(ctx.researchId);
        } else if (r.code === 'gone' || r.code === 'done') {
            const ctx = this.historyManageContext();
            if (ctx) void this.readBridgeHistory(ctx.researchId);
        } else {
            const text = r.reason || (r.held ? this.researchWriteHeldText(r.held, false).toast : strings.live.waitingWrite.writeFailed);
            this.showToast(text, 5000);
        }
        this.renderHistoryManage();
    },

    /**
     * A write accepted: the research's head is the app's own, the history is
     * read again. A regional delete (R4) changes only the shared catalogue:
     * `head` equals `parent`, no new version of the tree — still a done write
     * (its `deleted` is taken at once, the read brings the rest).
     */
    historyManageWritten(rid: string, before: string | null | undefined, r: { head: string; parent: string; deleted?: HistoryDeleted[] }): void {
        if (r.head && r.head !== r.parent) this.researchTakeOwnWriteHead(rid, before ?? '', r.head, r.parent);
        if (r.deleted) this.historyTakeDeleted(rid, r.deleted);
        void this.readBridgeHistory(rid);
    },

    /** "Find first" (§5.2): the sentence under the row; again = the same sentence. */
    async historyManageFirst(key: string): Promise<void> {
        const d = this.historyManageDrawn();
        if (!d?.base || view.busy.has(key)) return;
        const h = strings.history;
        view.busy.add(key);
        view.notes.delete(key);
        this.renderHistoryManage();
        const before = this.researchHeadNow(d.rid);
        const r = await postBridgeFirst(d.base, key, d.features, this.historyOffCheck(d.rid, 'regions'));
        view.busy.delete(key);
        if (!r.ok) {
            if (r.code === 'gone' && r.bridgeCode === 'history.region') view.notes.set(key, { text: h.findMapping, tone: 'info' });
            else { this.historyManageRefused(key, r); return; }
            this.renderHistoryManage();
            return;
        }
        const pace = d.env.pace === 'rare' ? h.firstPaceRare : d.env.pace === 'idle' ? h.firstPaceIdle : d.env.pace ? h.firstPaceSometimes : '';
        view.notes.set(key, { text: h.firstDone(this.historyManageRegionName(key), pace), tone: 'info' });
        this.historyManageWritten(d.rid, before, r);
        this.renderHistoryManage();
    },

    /** "Hide all in this tree" (§3.4): confirmed, then into the queue like every hiding; a toast with Undo. */
    async historyManageHideAll(key: string): Promise<void> {
        const h = strings.history;
        const name = this.historyManageRegionName(key);
        const ok = await this.showConfirm(`${h.hideAllBody} ${h.hideAllUndo}`, h.hideAllTitle(name), {
            confirmLabel: h.hideAllConfirm,
        });
        if (!ok) return;
        void this.applyHistoryHide({ region: key, at: nowIso() });
        this.showToast(h.toastHiddenAll(name), 8000, {
            kind: 'history-hide',
            action: { label: h.undo, run: () => { void this.applyHistoryHide({ region: key, do: 'show', at: nowIso() }); } },
        });
    },

    /** "Show again" of a region hidden as a whole. */
    historyManageShowAgain(key: string): void {
        const h = strings.history;
        const name = this.historyManageRegionName(key);
        void this.applyHistoryHide({ region: key, do: 'show', at: nowIso() });
        this.showToast(h.toastShownAgain(name), 6000, {
            kind: 'history-hide',
            action: { label: h.undo, run: () => { void this.applyHistoryHide({ region: key, at: nowIso() }); } },
        });
    },

    /** "Do not search for this tree" (§3.5), confirmed. */
    async historyManageSkipRegion(key: string): Promise<void> {
        const h = strings.history;
        const name = this.historyManageRegionName(key);
        const ok = await this.showConfirm(h.skipRegionBody, h.skipRegionTitle(name), { confirmLabel: h.skipConfirm });
        if (ok) await this.historyManageSkip({ region: key }, key);
    },

    /** "Do not search for this place" (§3.5), confirmed. */
    async historyManageSkipPlace(key: string): Promise<void> {
        const h = strings.history;
        const d = this.historyManageDrawn();
        const name = d ? d.names.place(key) : key;
        const ok = await this.showConfirm(h.skipPlaceBody, h.skipPlaceTitle(name), { confirmLabel: h.skipConfirm });
        if (ok) await this.historyManageSkip({ place: key }, `place:${key}`);
    },

    /** `POST /history/skip` (or its undo): a toast, Undo for a skip; the history read again. */
    /**
     * `said`: the toast's Undo working in it (§4): the row stays as it is, a refusal's sentence goes there and its
     * end ("Search again…" said) is the toast's.
     */
    async historyManageSkip(body: HistorySkipBody, rowKey: string, said?: (text: string) => void): Promise<boolean> {
        const d = this.historyManageDrawn();
        if (!d?.base || view.busy.has(rowKey)) return false;
        const h = strings.history;
        view.busy.add(rowKey);
        view.notes.delete(rowKey);
        this.renderHistoryManage();
        const before = this.researchHeadNow(d.rid);
        const r = await postBridgeSkip(d.base, body, d.features);
        view.busy.delete(rowKey);
        if (!r.ok) {
            if (said) {
                said(this.historyMapRefusedText(r));
                this.renderHistoryManage();
            } else this.historyManageRefused(rowKey, r);
            return false;
        }
        this.historyManageWritten(d.rid, before, r);
        const undo = body.do === 'undo';
        const name = 'region' in body ? this.historyManageRegionName(body.region) : d.names.place(body.place);
        const text = 'region' in body ? (undo ? h.toastSearchAgain(name) : h.toastSkipped(name))
            : (undo ? h.toastSearchAgainPlace(name) : h.toastSkippedPlace(name));
        const back: HistorySkipBody = 'region' in body ? { region: body.region, ...(undo ? {} : { do: 'undo' as const }) }
            : { place: body.place, ...(undo ? {} : { do: 'undo' as const }) };
        if (said) {
            this.renderHistoryManage();
            return true;
        }
        const backName = 'region' in back ? this.historyManageRegionName(back.region) : d.names.place(back.place);
        this.showToast(text, undo ? 4000 : 8000, undo ? {} : {
            // Undo works in the toast (§4): "Undoing…", then "Search again" said there.
            action: {
                label: h.undo, work: { label: strings.busy.reverting, sub: backName },
                run: () => undoInToast(s => this.historyManageSkip(back, rowKey, s),
                    'region' in back ? h.toastSearchAgain(backName) : h.toastSearchAgainPlace(backName)),
            },
        });
        this.renderHistoryManage();
        return true;
    },

    /** The Hidden tab's "Restore" / "Show again". */
    historyManageRestoreHidden(index: number): void {
        const d = this.historyManageDrawn();
        if (!d?.payload) return;
        const row = hiddenRows(d.payload, d.env, d.names)[index];
        if (!row) return;
        const by: EffectiveHidden = row.hide;
        if (by.region && !by.event) {
            this.historyManageShowAgain(by.region);
            return;
        }
        this.restoreHistoryHide(by);
    },

    /**
     * "Show again" of a kind hidden by aligning (spec 035): the alignment's
     * undo when it hid exactly these events, else each event shown again in
     * the tree (`do: "show"`). Undo in the toast hides them again by hand.
     */
    async historyManageShowAgainKind(kind: HistoryKind): Promise<void> {
        const d = this.historyManageDrawn();
        const rowKey = `kind:${kind}`;
        if (!d?.payload || view.busy.has(rowKey)) return;
        const k = hiddenAlignKinds(d.payload, d.env).find(x => x.kind === kind);
        if (!k) return;
        const h = strings.history;
        const name = h.kinds[kind];
        const hideAgain = async (): Promise<void> => {
            for (const event of k.events) await this.applyHistoryHide({ event, tree: true, at: nowIso() });
        };
        const shown = (): void => {
            this.showToast(h.tShownKind(name), 8000, { kind: 'history-hide', action: { label: h.undo, run: () => { void hideAgain(); } } });
        };
        if (k.undo && d.base && d.features.includes(HISTORY_ALIGN_FEATURE)) {
            view.busy.add(rowKey);
            this.renderHistoryManage();
            const before = this.researchHeadNow(d.rid);
            const r = await postHistoryAlignUndo(d.base, k.undo, d.features);
            view.busy.delete(rowKey);
            if (r.ok) {
                this.historyManageWritten(d.rid, before, r);
                this.historyAlignNotePreview(d.rid, null);
                this.renderHistoryManage();
                shown();
                return;
            }
            if (r.code !== 'gone' && r.code !== 'undone') {
                this.showToast(r.code === 'busy' ? h.errBusy : r.reason || strings.live.waitingWrite.writeFailed, 5000);
                this.renderHistoryManage();
                return;
            }
            // That alignment is gone or undone already: each event on its own.
        }
        for (const event of k.events) await this.applyHistoryHide({ event, tree: true, do: 'show', at: nowIso() });
        this.historyAlignNotePreview(d.rid, null);
        this.renderHistoryManage();
        shown();
    },

    /** The Deleted tab's "Restore" (`do: "restore"`). */
    async historyManageRestoreDeleted(event: string): Promise<void> {
        const d = this.historyManageDrawn();
        const rowKey = `deleted:${event}`;
        if (!d?.base || view.busy.has(rowKey)) return;
        view.busy.add(rowKey);
        this.renderHistoryManage();
        const before = this.researchHeadNow(d.rid);
        const r = await postBridgeDelete(d.base, { event, do: 'restore' }, d.features);
        view.busy.delete(rowKey);
        if (!r.ok) { this.historyManageRefused(rowKey, r); return; }
        this.historyManageWritten(d.rid, before, r);
        this.showToast(strings.history.toastRestored, 4000);
        this.renderHistoryManage();
    },

    /** "Open in Places": the places manager on the tree's spelling of the place; its Close comes back here. */
    historyManageOpenInPlaces(key: string): void {
        const d = this.historyManageDrawn();
        const spelled = d ? d.names.place(key) : key;
        this.showPlacesManager(placeKey(spelled), HISTORY_MANAGE_DIALOG_ID, 'tree');
    },

    /** The research menu's summary under "History of places" ('' none). */
    historyManageMenuSub(): string {
        const ctx = this.historyManageContext();
        if (!ctx?.payload) return '';
        const d = this.historyManageDrawn();
        if (!d) return '';
        const p = ctx.payload;
        const regions = regionGroups(p, d.env, d.names).reduce((n, g) => n + g.rows.filter(r => r.kind === 'region').length, 0);
        return strings.history.manageSummary(regions, p.events.length);
    },

    /** Search on for the tree (the manager's view of it). */
    historyManageSearching(): boolean {
        const d = this.historyManageDrawn();
        return !!d?.payload && manageSearchOn(d.payload, d.env);
    },
});
