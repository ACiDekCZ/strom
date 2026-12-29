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
    treePlaceNames, HISTORY_KINDS, historyWaiting, type HistoryPayload, type HistoryTask, type HistoryTaskLink, type HistoryDeleted, type EffectiveHidden, type HistoryKind, type HistoryKindsFill,
} from '../history.js';
import {
    regionGroups, placeGroups, hiddenRows, hiddenAlignKinds, deletedRows, manageHeader, manageCan, matchesQuery, regionName, manageSearchOn,
    detailOwner, siteKey, siteHead,
    type ManageEnv, type ManageNames, type ManageTab, type RegionRow, type PlaceRow, type RegionGroup, type PlaceGroup,
    type HiddenRow, type HiddenAlignKind, type DeletedRow, type PlaceSort, type ManageRowTask, type ManageTone, type ManageTaskAction,
    manageRowTask, manageTaskActions, parkUntil, planSessions, tasksAtWork, manageQueueCounts, manageOnComputerOnly, type ManageHeader,
    placeHistCounts, filterPlaceRows, type PlaceHistoryFilter, manageSwitchOn,
} from '../history-manage.js';
import { setTaskOrder, setTaskState, TASK_REASON_MAX, type TaskStateOptions, type DirectionWriteRefused } from '../research-directions-write.js';
import { directionRefusedText } from './research-directions-ui.js';
import {
    postBridgeFirst, postBridgeSkip, postBridgeDelete, postBridgeMap, postHistoryAlignUndo, postBridgePlan, postBridgeExperiments, HISTORY_READ_TIMEOUT_MS,
    type HistoryWriteRefusal, type HistorySkipBody,
} from '../history-bridge.js';
import { HISTORY_ALIGN_FEATURE, HISTORY_PLAN_FEATURE, researchLinkMark, type HistoryMode } from '../research-link.js';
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
import { onResearchCameUp } from './research-came-up.js';
import { writeRefusedText } from './house-write-said.js';

// Spec 172 §6 (171 U4): switched on from the mark, the open window takes in the research's tasks "last known" made
// live, "Searching ▾" and the actions of planning without being opened again (its status reads the history anew).
onResearchCameUp(function () {
    if (document.getElementById(HISTORY_MANAGE_DIALOG_ID)?.classList.contains('active')) this.renderHistoryManage();
});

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
/**
 * A menu's item: `html` — a label with its mark (Plan with the AI badge); `note` — a sentence, not an action (`error`:
 * a refusal); `sep` — a line before it (the task's actions apart from the rest, spec 171 §4).
 */
type MenuItem = { id: string; label: string; sub: string; danger?: boolean; html?: string; note?: boolean; error?: boolean; sep?: boolean };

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

/** spec 171 §5: "Searching ▾" open (kept for the page's session, like the kinds' box). */
let setOpen = false;
/**
 * spec 171 §8: the open "⋯" of a row with a task, checked at each redraw — the task started meanwhile: the menu closes
 * and the row says so (`taskChanged`). Null: no such menu open.
 */
let menuWatch: (() => void) | null = null;

/**
 * spec 171 §5: a way of searching or the places' history by itself just written: shown so at once, until the
 * bridge's status says the same (by research id).
 */
const setTaken = new Map<string, { mode?: HistoryMode; placesSelf?: boolean }>();

/** The key of a "Searching ▾" write (the way of searching, the places' history by itself). */
function setPendKey(rid: string, what: 'mode' | 'self'): string {
    return `hm-set:${rid.toLowerCase()}:${what}`;
}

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
/** A task's write refused, in one sentence (spec 171 §4): started or done meanwhile, gone, else the bridge's words. */
function taskWriteRefusedText(r: DirectionWriteRefused, id: string): string {
    if (r.errorCode === 'queue.doing') return strings.history.errTaskDoing(id);
    if (r.errorCode === 'history.done') return strings.history.errTaskDone;
    if (r.errorCode === 'queue.state' || r.errorCode === 'queue.none') return strings.live.taskStateWas;
    return directionRefusedText(r);
}

/** A task's own items in a "⋯" (spec 171 §4), in the order of its table; the hints say how they differ. */
function taskMenuItems(actions: readonly string[]): MenuItem[] {
    const h = strings.history;
    const out: MenuItem[] = [];
    if (actions.includes('taskNext')) out.push({ id: 'taskNext', label: h.taskNext, sub: h.taskNextHint });
    if (actions.includes('taskDefault')) out.push({ id: 'taskDefault', label: h.taskDefault, sub: '' });
    if (actions.includes('taskWake')) out.push({ id: 'taskWake', label: h.taskWake, sub: '' });
    if (actions.includes('taskPark')) out.push({ id: 'taskPark', label: h.taskPark, sub: '' });
    if (actions.includes('taskCancel')) out.push({ id: 'taskCancel', label: h.taskCancel, sub: h.taskCancelHint });
    return out;
}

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
            // Spec 172 §6: the mark "Research off" at the end of the heading, made anew for each opening (a research
            // switched on meanwhile keeps its place only while the window stays open).
            const heading = modal.querySelector<HTMLElement>('.hm-heading');
            heading?.querySelector(':scope > .research-live--badge')?.remove();
            heading?.appendChild(this.researchLiveBadgeSlot(DataManager.getCurrentTreeId() ?? '', strings.history.manageOffWhy, { inline: true }));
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
        const known = status ?? ctx.lastStatus ?? this.historyKindsStatusOf(ctx.researchId);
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
            // spec 171 §5: the way of searching and the local history by itself (the status's word; §8 without the
            // bridge the last one known, read only).
            ...(known?.experiments?.historyMode ? { mode: known.experiments.historyMode } : {}),
            ...(typeof known?.experiments?.historyPlaces === 'boolean' ? { placesSelf: known.experiments.historyPlaces } : {}),
            // A write of "Searching ▾" shown at once until the status agrees.
            ...this.historyManageSetTaken(ctx.researchId, status?.experiments),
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
        menuWatch?.();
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
                // Spec 172 §6: no copy and the research off — nothing to say here, the heading's mark says it.
                : noBridge ? '' : `<p class="hm-state-text">${esc(h.manageLoading)}</p>`;
            this.renderHistoryManageTabs(null);
            body.innerHTML = '';
            this.historyPickFoot(d);
            return;
        }
        // Header (§1.2). The kinds box's control keeps the focus across the redraw.
        const activeEl = document.activeElement as HTMLElement | null;
        const kindsFocus = activeEl && stateEl.contains(activeEl) && activeEl.closest('#hm-set')
            ? (activeEl.dataset.searchKind ? `[data-search-kind="${activeEl.dataset.searchKind}"]`
                : activeEl.dataset.hkAction ? `[data-hk-action="${activeEl.dataset.hkAction}"]`
                    : activeEl.dataset.hm ? `[data-hm="${activeEl.dataset.hm}"]${activeEl.dataset.mode ? `[data-mode="${activeEl.dataset.mode}"]` : ''}`
                        + (activeEl.dataset.key ? `[data-key="${activeEl.dataset.key}"]` : '') : '')
            : '';
        const head = manageHeader(d.payload, d.env);
        const link = head.link === 'enable'
            ? ` <button type="button" class="link hm-state-link" data-hm="enable">${researchActionLabel(h.enableSearch, researchLinkMark('experiment', { experimentDo: 'on' }), { size: 12 })}</button>` : '';
        const extra = `<p class="hm-state-summary">${esc(head.summary)}</p>`
            // spec 171 §3: the tasks of history in the research's queue (inside "Status ▾" on a phone held sideways).
            + (head.queueSummary ? `<p class="hm-state-summary hm-queue-summary">${esc(head.queueSummary)}</p>` : '');
        stateEl.innerHTML = `<p class="hm-state-text">${esc(head.text)}${link}</p>`
            + head.notes.map(n => `<p class="hm-state-note">${esc(n)}</p>`).join('')
            + `<button type="button" class="hm-state-toggle" data-hm="state" aria-expanded="${view.stateOpen}">${esc(h.manageStateToggle)} <span aria-hidden="true">▾</span></button>`
            + `<div class="hm-state-extra${view.stateOpen ? ' is-open' : ''}">${extra}</div>`
            // spec 171 §5: the switches, the way of searching, the pace and what is searched in one "Searching ▾".
            + this.historyManageSetHtml(d, head);
        if (kindsFocus) stateEl.querySelector<HTMLElement>(`#hm-set ${kindsFocus}`)?.focus({ preventScroll: true });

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

    /** "Searching ▾" written values the status does not say yet (dropped once it does). */
    historyManageSetTaken(rid: string, ex: { historyMode?: HistoryMode; historyPlaces?: boolean } | undefined): { mode?: HistoryMode; placesSelf?: boolean } {
        const t = setTaken.get(rid);
        if (!t) return {};
        if (t.mode !== undefined && ex?.historyMode === t.mode) delete t.mode;
        if (t.placesSelf !== undefined && ex?.historyPlaces === t.placesSelf) delete t.placesSelf;
        if (t.mode === undefined && t.placesSelf === undefined) { setTaken.delete(rid); return {}; }
        return { ...t };
    },

    /**
     * spec 171 §5: "Searching ▾" — closed, one line ("automatically, sometimes · regions and places · all 9 kinds"); open,
     * the way of searching (with `experiments.historyMode`), the switches of regions and places with "Local history by
     * itself" (with `experiments.historyPlaces.on`), the pace and what the research searches (the kinds' box inside).
     * An older research: only the switches, the pace and the kinds. A device: read only, with its sentence.
     */
    historyManageSetHtml(d: Drawn, head: ManageHeader): string {
        const h = strings.history;
        const p = d.payload!;
        const env = d.env;
        const kinds = this.historyKindsManageHtml(d.rid);
        const switches = head.switches;
        const on = (k: 'regions' | 'places'): boolean => switches.length ? !!switches.find(sw => sw.key === k)?.on : manageSearchOn(p, env);
        const self = head.placesSelf !== null && head.mode !== 'planned' && on('places') ? head.placesSelf : null;
        if (head.mode === null && !switches.length && self === null && !head.pace && !kinds) return '';
        const searched = this.historyKindsSearched(d.rid);
        const modeSum = head.mode === 'planned' ? h.setSumPlanned : head.mode === 'auto' ? h.setSumAuto(env.pace) : '';
        const what = on('regions') && on('places') ? h.setSumBoth : on('regions') ? h.setSumRegions : on('places') ? h.setSumPlaces : h.setSumNone;
        const sum = h.searchSetSum(modeSum, what, searched ? h.setSumKinds(searched.kinds.length, HISTORY_KINDS.length) : '');
        let html = '<div class="hm-kinds hm-set" id="hm-set"><div class="hm-kinds-head">'
            + `<button type="button" class="hm-kinds-toggle hm-set-toggle" data-hm="setToggle" aria-expanded="${setOpen}" aria-controls="hm-set-body">`
            + `<span class="hm-kinds-title">${esc(h.searchSet)}</span><span class="hm-kinds-chev" aria-hidden="true">▾</span>`
            + `<span class="hm-kinds-sum hm-set-sum">${esc(sum)}</span></button></div>`;
        if (!setOpen) return html + '</div>';
        html += '<div class="hm-kinds-body hm-set-body" id="hm-set-body">';
        if (head.mode) {
            const key = setPendKey(d.rid, 'mode');
            // Read only without the bridge: its title says what still goes (spec 172 §6, never a line of its own).
            const locked = head.modeEdit ? '' : env.bridgeUp ? ' disabled' : ` disabled title="${esc(h.manageNoBridgeNote)}"`;
            html += `<div class="hm-set-row"><span class="hm-set-label" id="hm-set-mode-l">${esc(h.modeLabel)}</span>`
                + '<div class="segment sel-seg hm-set-seg" role="radiogroup" aria-labelledby="hm-set-mode-l">'
                + (['auto', 'planned'] as const).map(m => `<button type="button" class="segment-btn sel-opt" data-sel-form="seg" role="radio" data-hm="mode" data-mode="${m}"`
                    + ` aria-checked="${head.mode === m}"${head.mode === m ? ' aria-pressed="true"' : ''}${locked}${head.modeEdit ? pendAttrs(key) : ''}>`
                    + `${esc(m === 'auto' ? h.modeAuto : h.modePlanned)}</button>`).join('')
                + `</div>${pendStatusHtml(key)}</div>${pendRefusalHtml(key)}`
                + `<p class="hm-set-note">${esc(head.mode === 'planned' ? h.modePlannedNote : h.modeAutoNote)}</p>`;
            // "Only what is planned": the tasks already queued stay (nothing is cancelled by itself).
            const queued = head.mode === 'planned' && manageCan(env, 'tasks') ? manageQueueCounts(p).n : 0;
            if (queued) {
                html += `<p class="hm-set-note hm-set-warn">${esc(h.planOnlyQueued(queued))}`
                    + (env.bridgeUp ? ` <button type="button" class="link hm-row-link" data-hm="showQueueHistory">${esc(h.planOnlyShow)}</button>` : '') + '</p>';
            }
        }
        // K8.5: the history of regions and of places apart — off through the bridge, on only by the research's link.
        const items = switches.map(sw => `<li class="hm-switch${sw.on ? ' is-on' : ''}" data-switch="${sw.key}">`
            + `<span class="hm-switch-text">${esc(sw.text)}</span>`
            + (sw.action === 'off' ? ` <button type="button" class="link hm-state-link" data-hm="switchOff" data-key="${sw.key}"${pendAttrs(historyOriginPendKey(d.rid, sw.key))}>${esc(h.switchOff)}</button>`
                + pendStatusHtml(historyOriginPendKey(d.rid, sw.key))
                : sw.action === 'linkOn' ? ` <button type="button" class="link hm-state-link" data-hm="switchOn" data-key="${sw.key}">${researchActionLabel(h.switchOnLink, researchLinkMark('experiment', { experimentDo: 'on' }), { size: 12 })}</button>` : '')
            + pendRefusalHtml(historyOriginPendKey(d.rid, sw.key))
            + '</li>');
        if (self !== null) {
            // "Local history by itself": on through the bridge (the agent's paid work: the AI badge), off as every switch.
            const key = setPendKey(d.rid, 'self');
            items.push(`<li class="hm-switch${self ? ' is-on' : ''}" data-switch="placesSelf">`
                + `<span class="hm-switch-text">${esc(h.switchState(h.switchPlacesSelf, self))}</span>`
                + (head.placesSelfEdit ? ` <button type="button" class="link hm-state-link" data-hm="${self ? 'selfOff' : 'selfOn'}"${pendAttrs(key)}>`
                    + `${self ? esc(h.switchOff) : researchBridgeAgentLabel(h.switchOn)}</button>${pendStatusHtml(key)}` : '')
                + pendRefusalHtml(key) + '</li>');
        }
        if (items.length) html += `<ul class="hm-switches hm-set-switches">${items.join('')}</ul>`;
        if (self !== null) html += `<p class="hm-set-note">${esc(h.placesSelfNote)}</p>`;
        // spec 171 §7: on a device the way of searching and "by itself" are read only.
        if (manageOnComputerOnly(env, 'mode') || manageOnComputerOnly(env, 'placesSelf')) html += `<p class="hm-set-note hm-set-device">${esc(h.searchSetDevice)}</p>`;
        if (head.pace) html += `<p class="hm-state-pace">${esc(head.pace)}</p>`;
        // spec 035: what the research searches (the same switches as Settings), and the alignment's link.
        return html + kinds + '</div></div>';
    },

    /** "Searching ▾" open or closed. */
    historyManageSetToggle(): void {
        setOpen = !setOpen;
        this.renderHistoryManage();
        document.querySelector<HTMLElement>('#hm-set .hm-set-toggle')?.focus();
    },

    /**
     * spec 171 §5: the way of searching (`POST /experiments {historyMode}`) or the places' history by itself on / off
     * (`{historyPlaces}`) through the bridge — the computer only; shown at once, a refusal said at its control
     * (409 history.off: the places' history is off, with the research's link to turn it on).
     */
    async historyManageSetWrite(body: { historyMode: HistoryMode } | { historyPlaces: boolean }): Promise<void> {
        const d = this.historyManageDrawn();
        if (!d?.base || !d.payload) return;
        const head = manageHeader(d.payload, d.env);
        const isMode = 'historyMode' in body;
        if (isMode ? !head.modeEdit || head.mode === body.historyMode : !head.placesSelfEdit || head.placesSelf === body.historyPlaces) return;
        const key = setPendKey(d.rid, isMode ? 'mode' : 'self');
        if (isPend(key)) return;
        const h = strings.history;
        startPend(key, {
            label: isMode ? strings.busy.saving : body.historyPlaces ? strings.busy.turningOn : strings.busy.turningOff,
            redraw: () => this.renderHistoryManage(),
        });
        this.renderHistoryManage();
        const before = this.researchHeadNow(d.rid);
        const r = await postBridgeExperiments(d.base, body, d.features, this.historyOffCheck(d.rid, 'places'));
        let refused: PendRefusal | undefined;
        if (r.ok) {
            const t = setTaken.get(d.rid) ?? {};
            if (isMode) t.mode = r.historyMode ?? body.historyMode;
            else t.placesSelf = r.historyPlaces ?? body.historyPlaces;
            setTaken.set(d.rid, t);
            if (r.head && r.head !== r.parent) this.researchTakeOwnWriteHead(d.rid, before ?? '', r.head, r.parent);
            void this.pollResearchBridge({ reschedule: false });
        } else if (r.code === 'off') {
            const note = this.historyOffNote(r, 'places');
            refused = { text: note.text, ...(note.link ? { alt: { label: note.link.label, run: note.link.run, ...(note.link.mark ? { mark: note.link.mark } : {}) } } : {}) };
        } else {
            const text = r.code === 'busy' ? h.errBusy
                : writeRefusedText(r, held => this.researchWriteHeldText(held, false).toast);
            refused = { text, retry: () => void this.historyManageSetWrite(body) };
        }
        await endPend(key, refused);
        this.renderHistoryManage();
    },

    /** "Show history tasks in the queue": the overview's Queue narrowed to the kind `history` (the manager closes: a side panel). */
    historyManageShowQueueHistory(): void {
        this.closeHistoryManage();
        this.showOverviewQueueKind('history');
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
            // spec 171 §6: all places by the state of their own history (kept as the sort is), where the rows say it.
            const allRows = rows.places.find(g => g.key === 'all')?.rows ?? [];
            const withHist = r1 && allRows.some(r => r.histText);
            const filter: PlaceHistoryFilter = withHist ? SettingsManager.getHistoryPlacesFilter() : 'all';
            const groups = rows.places.filter(g => g.key !== 'suggest' || canFind)
                .map(g => ({ g, rows: (g.key === 'all' ? filterPlaceRows(g.rows, filter) : g.rows).filter(r => matchesQuery(r.search, q)) }))
                .filter(x => x.rows.length || (x.g.key === 'all' && filter !== 'all'));
            // How a place's own history comes (with planning over the bridge): planned here, by itself only when on.
            // spec 171 §8: the places' search off (the other one on) — no Plan: its sentence and the way to switch it on.
            const planHere = r1 && !!d.payload && d.features.includes(HISTORY_PLAN_FEATURE);
            const placesOff = planHere && d.env.bridgeUp && manageSearchOn(d.payload!, d.env) && !manageSwitchOn(d.payload!, d.env, 'places')
                && !historyWaiting(d.payload!, d.env.treeState);
            const off = placesOff ? this.historyOffNote({}, 'places') : null;
            const how = off
                ? `<p class="hm-note hm-places-how hm-places-off">${esc(off.text)}${off.link
                    ? ` <button type="button" class="link hm-state-link" data-hm="placesOn">${researchActionLabel(off.link.label, off.link.mark ?? 'terminal', { size: 12 })}</button>` : ''}</p>`
                : planHere ? `<p class="hm-note hm-places-how">${esc(h.placesHowNote)}</p>` : '';
            if (!groups.length) return how + none;
            return how + groups.map(({ g, rows: rs }) => {
                const title = g.key === 'unassigned' ? h.unassigned : g.key === 'suggest' ? h.suggest
                    : `${h.allPlaces} · ${filter === 'all' ? g.rows.length : filterPlaceRows(g.rows, filter).length}`;
                const note = g.key === 'suggest' ? `<span class="hm-group-note">${esc(h.suggestNote)}</span>` : '';
                const sort = g.key === 'all' && r1
                    ? `<label class="hm-sort"><span class="sr-only">${esc(h.sortLabel)}</span><select data-hm="sort" aria-label="${esc(h.sortLabel)}">`
                        + `<option value="persons"${SettingsManager.getHistoryPlacesSort() === 'persons' ? ' selected' : ''}>${esc(h.sortPersons)}</option>`
                        + `<option value="alpha"${SettingsManager.getHistoryPlacesSort() === 'alpha' ? ' selected' : ''}>${esc(h.sortAlpha)}</option></select></label>`
                    : '';
                const pfilter = g.key === 'all' && withHist ? this.historyManagePlacesFilterHtml(allRows, filter) : '';
                // A street under its municipality only while the municipality's row is listed too (a search may leave it out).
                const listed = new Set(rs.map(r => r.key));
                return `<section class="hm-group" data-group="${g.key}"><div class="hm-group-head"><h3 class="hm-group-title">${esc(title)}</h3>${note}${pfilter}${sort}</div>`
                    + (rs.length ? `<div class="hm-rows">${page(g.key, rs.map(r => this.historyManagePlaceRow(r.under && !listed.has(r.under.key) ? { ...r, under: undefined } : r, g.key)))}</div>`
                        : none)
                    + '</section>';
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

    /** spec 171 §6: "Local history: all / not looked for (n) / planned (n) / done (n)" beside the sort of All places. */
    historyManagePlacesFilterHtml(rows: readonly PlaceRow[], filter: PlaceHistoryFilter): string {
        const h = strings.history;
        const n = placeHistCounts(rows);
        const opt = (v: PlaceHistoryFilter, label: string) => `<option value="${v}"${filter === v ? ' selected' : ''}>${esc(label)}</option>`;
        return `<label class="hm-sort hm-pfilter"><span class="hm-pfilter-label">${esc(h.placesFilterLabel)}</span>`
            + `<select data-hm="pfilter" aria-label="${esc(h.placesFilterLabel)}">`
            + opt('all', h.placesFilterAll) + opt('none', h.placesFilterNone(n.none)) + opt('planned', h.placesFilterPlanned(n.planned))
            + opt('done', h.placesFilterDone(n.done)) + '</select></label>';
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
        // The "·" goes with the tag or the link: a wrap never leaves it hanging at the end of a line.
        const inLine = r.task && !r.taskLine ? ` <span class="hm-nowrap">· ${taskTagHtml(r.task)}</span>` : '';
        const replan = !r.task && r.dropped && r.state && r.actions.includes('plan') ? ` <span class="hm-nowrap">· ${planLinkHtml('plan', r.key, 'hm-r-plan', busy)}</span>` : '';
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

    /**
     * The "⋯" items a region row has (spec 171 §4's table): on top the task's own (Plan / Plan first with the AI badge,
     * or First, Back to its usual place, Park ›, Back to the queue, Cancel task…; while it runs the sentence), under a
     * line the region's (Hide all…, Don't look for…, Delete all…). Each only with its feature (a device: the sentence).
     */
    historyManageRegionActions(r: RegionRow): MenuItem[] {
        const h = strings.history;
        const out: MenuItem[] = [];
        const d = this.historyManageDrawn();
        const tasks = !!d && manageCan(d.env, 'tasks');
        if (r.actions.includes('plan')) out.push({ id: 'plan', label: h.plan, html: researchBridgeAgentLabel(h.plan), sub: h.planHint });
        if (r.actions.includes('planFirst')) out.push({ id: 'planFirst', label: h.planFirst, html: researchBridgeAgentLabel(h.planFirst), sub: h.planFirstHint });
        if (r.planOnComputer) out.push({ id: 'note', label: h.planOnComputer, sub: '', note: true });
        if (r.task?.main.state === 'doing') out.push({ id: 'note', label: h.taskRunning, sub: '', note: true });
        out.push(...taskMenuItems(r.actions));
        if (r.actions.includes('first')) out.push({ id: 'first', label: h.findFirst, sub: h.findFirstSub });
        const top = out.length;
        if (r.actions.includes('hideAll')) out.push({ id: 'hideAll', label: h.hideAllMenu, sub: h.hideAllSub });
        // spec 171 §4: with tasks the hint says how it differs from cancelling a task.
        if (r.actions.includes('skip')) out.push({ id: 'skip', label: h.skipRegionMenu, sub: tasks ? h.skipHint : h.skipRegionSub });
        if (top && out.length > top && out[top].id !== 'deleteAll') out[top] = { ...out[top], sep: true };
        // spec 171 §2: always confirmed with its count.
        if (r.actions.includes('deleteAll')) out.push({ id: 'deleteAll', label: h.deleteAllRegion, sub: h.deleteAllRegionHint, danger: true });
        // A menu of sentences only is no menu – except a device's word on planning (spec 171 §7: its only place on a region).
        return out.some(it => !it.note) || r.planOnComputer ? out : [];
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
            // spec 171 §7: a device says where planning goes instead of "Plan".
            + (r.planOnComputer ? `<span class="hm-p-why hm-p-device">${esc(h.planOnComputer)}</span>` : '')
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
        const tail = r.task ? ` <span class="hm-nowrap">· ${taskTagHtml(r.task)}</span>` : '';
        const plan = !own && r.plan && r.actions.includes('plan') ? ` <span class="hm-nowrap">· ${planLinkHtml('plan', `place:${r.key}`, 'hm-p-plan', busy)}</span>` : '';
        return `<span class="hm-p-state tone-${tone}">`
            + (look.glyph ? `<span class="hm-glyph" aria-hidden="true">${esc(look.glyph)}</span>` : '')
            + `<span>${esc([r.state, r.histText].filter(Boolean).join(' · '))}${tail}${plan}</span>${link}</span>`;
    },

    /**
     * A place's "⋯" items (R5 / R6 only once their flows are there). spec 171 §4: on top its own history's — "Plan local
     * history…" (the AI badge; a confirmation with the cost) or the task's own actions — under a line the place's.
     */
    historyManagePlaceActions(r: PlaceRow): MenuItem[] {
        const h = strings.history;
        const out: MenuItem[] = [];
        if (r.actions.includes('plan')) out.push({ id: 'planPlace', label: h.planPlaceItem, html: researchBridgeAgentLabel(h.planPlaceItem), sub: h.planPlaceItemHint });
        if (r.planOnComputer) out.push({ id: 'note', label: h.planOnComputer, sub: '', note: true });
        if (r.task?.main.state === 'doing') out.push({ id: 'note', label: h.taskRunning, sub: '', note: true });
        out.push(...taskMenuItems(r.actions));
        // A place done: "Search again" in its menu too where it goes over the bridge (spec 171 §4).
        if (this.historyPlaceCanPlan(r.key, true)) out.push({ id: 'placeAgain', label: h.placeSearchAgain, html: this.historyPlaceAgainLabel(r.key), sub: h.planPlaceItemHint });
        const top = out.length;
        if (r.actions.includes('changeRegion') && this.historyManagePlaceHook('assign')) out.push({ id: 'assign', label: h.changeRegion, sub: '' });
        if (r.actions.includes('placeFind') && this.historyManagePlaceHook('find')) out.push({ id: 'find', label: h.placeFind, sub: '' });
        if (r.actions.includes('skip')) out.push({ id: 'skipPlace', label: h.skipPlaceMenu, sub: '' });
        if (r.actions.includes('openInPlaces')) out.push({ id: 'openInPlaces', label: `${h.openInPlaces} ›`, sub: '' });
        if (top && out.length > top) out[top] = { ...out[top], sep: true };
        if (r.actions.includes('deleteAll')) out.push({ id: 'deleteAllPlace', label: h.deleteAllPlace, sub: h.deleteAllPlaceHint, danger: true });
        return out.some(it => !it.note) ? out : [];
    },

    /** "Search again in the research": over the bridge with `history.plan` (the AI badge, spec 171 §4), else as before. */
    historyPlaceAgainLabel(key: string): string {
        const h = strings.history;
        return this.historyPlaceCanPlan(key, true) ? researchBridgeAgentLabel(h.placeSearchAgain) : esc(h.placeSearchAgain);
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
            ? `${state ? ' · ' : ''}<button type="button" class="link hm-detail-again" data-hm="placeAgain" data-key="${esc(placeKeyOf)}" data-hfocus="placeAgain">${this.historyPlaceAgainLabel(placeKeyOf)}</button>`
            : '';
        // A place's detail says its row's sentences too (a plan or a task refused, spec 171 §4).
        const note = view.notes.get(key) ?? (key.startsWith('site:') ? view.notes.get(`place:${key.slice('site:'.length)}`) : undefined);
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
            ? `<button type="button" class="link hm-detail-again" data-hm="placeAgain" data-key="${esc(placeKeyOf)}" data-hfocus="placeAgain">${this.historyPlaceAgainLabel(placeKeyOf)}</button>`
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
            const pf = (e.target as HTMLElement).closest<HTMLSelectElement>('select[data-hm="pfilter"]');
            if (pf) {
                const v = pf.value;
                SettingsManager.setHistoryPlacesFilter(v === 'none' || v === 'planned' || v === 'done' ? v : 'all');
                this.renderHistoryManage();
                document.getElementById(HISTORY_MANAGE_DIALOG_ID)?.querySelector<HTMLSelectElement>('select[data-hm="pfilter"]')?.focus();
                return;
            }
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
            // spec 171 §4: "Plan (AI)" on a row or a detail — a region at once, a place through its confirmation.
            case 'plan':
                if (el.getAttribute('aria-disabled') === 'true') return;
                if (key.startsWith('place:')) this.historyManagePlaceHook('find')?.(key.slice('place:'.length));
                else void this.historyManagePlanRegion(key, false);
                return;
            case 'taskMenu': this.historyManageMenu('task', key, el, 'main', el.dataset.task ?? ''); return;
            case 'taskAct': {
                if (el.getAttribute('aria-disabled') === 'true') return;
                const d = this.historyManageDrawn();
                const task = d ? this.historyManageTaskOf(d, key, el.dataset.task ?? '') : null;
                const act = el.dataset.act as ManageTaskAction | undefined;
                if (!task || !act) return;
                if (act === 'taskPark') this.historyManageMenu('task', key, el, 'park', task.id);
                else void this.historyManageTaskAction(key, task, act);
                return;
            }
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
            // spec 171 §5: "Searching ▾".
            case 'setToggle': this.historyManageSetToggle(); return;
            case 'mode': {
                const m = el.dataset.mode;
                if (m === 'auto' || m === 'planned') void this.historyManageSetWrite({ historyMode: m });
                return;
            }
            case 'selfOn': void this.historyManageSetWrite({ historyPlaces: true }); return;
            case 'selfOff': void this.historyManageSetWrite({ historyPlaces: false }); return;
            case 'showQueueHistory': this.historyManageShowQueueHistory(); return;
            case 'placesOn': this.historyOffNote({}, 'places').link?.run(); return;
            case 'align': this.openHistoryAlign(); return;
            case 'showAgainKind': if ((HISTORY_KINDS as readonly string[]).includes(key)) void this.historyManageShowAgainKind(key as HistoryKind); return;
            case 'restoreDeleted': void this.historyManageRestoreDeleted(key); return;
            case 'noteLink': view.notes.get(key)?.link?.run(); return;
            default: return;
        }
    },

    /**
     * A row's "⋯" (a region, a place) or a task's in a detail (spec 171 §3): a menu by the button, on a phone a bottom
     * sheet with Cancel. "Park ›" (spec 171 §4) is a second level in the same menu — For a week, For a month, No date and
     * a reason — with "‹ Back"; Escape there goes back to the first. `start: 'park'`: a detail's "Park ›" link opens it.
     */
    historyManageMenu(kind: 'region' | 'place' | 'task', key: string, anchor: HTMLElement, start: 'main' | 'park' = 'main', taskId = ''): void {
        const d0 = this.historyManageDrawn();
        if (!d0?.payload) return;
        const h = strings.history;
        const mobile = media(MQ_MOBILE);
        // The row's key for its notes and its busy state; a task's menu has it as its key already.
        const rowKey = kind === 'place' ? `place:${key}` : key;
        let level = start;
        let reason = '';
        let box: HTMLElement;
        let close: () => void;
        const now = (): { head: string; items: MenuItem[]; task: HistoryTask | null } | null => {
            const d = this.historyManageDrawn();
            if (!d?.payload) return null;
            const rows = this.historyManageRows(d);
            if (kind === 'task') {
                const task = this.historyManageTaskOf(d, rowKey, taskId);
                if (!task) return null;
                return { head: `${task.id} · ${h.taskWhat[task.what]}`, items: this.historyManageTaskItems(d, task), task };
            }
            if (kind === 'region') {
                const r = rows.regions.flatMap(g => g.rows).find(x => x.key === key);
                if (!r) return null;
                return { head: [r.name, r.state].filter(Boolean).join(' · '), items: this.historyManageRegionActions(r), task: r.task?.main ?? null };
            }
            // A place can be listed in several groups (a suggestion and All places): take the button's own row.
            const group = anchor.closest<HTMLElement>('.hm-place[data-group]')?.dataset.group;
            // The place's detail (spec 171 §1): its row wherever it is listed.
            const r = rows.places.find(g => g.key === group)?.rows.find(x => x.key === key)
                ?? rows.places.flatMap(g => g.rows).find(x => x.key === key);
            if (!r) return null;
            return { head: [r.name, r.meta].filter(Boolean).join(' · '), items: this.historyManagePlaceActions(r), task: r.task?.main ?? null };
        };
        const first = now();
        if (!first || (!first.items.length && start === 'main')) return;
        const itemHtml = (it: MenuItem): string => {
            const cls = mobile ? 'bottom-sheet-item pm-lifeline-hsheet-item' : 'pm-lifeline-hmenu-item';
            if (it.note) return `<p class="hd-menu-note${it.error ? ' is-err' : ''}">${esc(it.label)}</p>`;
            return (it.danger || it.sep ? '<div class="hd-menu-sep" role="separator"></div>' : '')
                + `<button type="button" role="menuitem" class="${cls}${it.danger ? ' is-danger' : ''}" data-scope="${esc(it.id)}">`
                + `<span class="pm-lifeline-hmenu-label">${it.html ?? esc(it.label)}</span>${it.sub ? `<span class="pm-lifeline-hmenu-hint">${esc(it.sub)}</span>` : ''}</button>`;
        };
        const html = (): string => {
            const x = now();
            if (!x) return '';
            const headHtml = `<div class="${mobile ? 'pm-lifeline-hsheet-head' : 'pm-lifeline-hmenu-head'}" role="presentation">${esc(x.head)}</div>`;
            const cancel = mobile ? `<button type="button" class="bottom-sheet-item pm-lifeline-hsheet-cancel" data-menu="cancel">${esc(strings.buttons.cancel)}</button>` : '';
            if (level === 'main' || !x.task) return headHtml + x.items.map(itemHtml).join('') + cancel;
            // "Park ›": the dates from today (the local calendar), a reason of its own.
            const today = new Date();
            const formatDate = (iso: string): string => this.historyManageDrawn()?.env.formatDate(iso) ?? iso;
            const week = parkUntil(today, 7);
            const month = parkUntil(today, 30);
            return (start === 'main' ? `<button type="button" class="hd-menu-back" data-scope="back">‹ ${esc(strings.contextMenu.back)}</button>` : '')
                + headHtml
                + itemHtml({ id: 'park:7', label: h.parkWeek(formatDate(week)), sub: '' })
                + itemHtml({ id: 'park:30', label: h.parkMonth(formatDate(month)), sub: '' })
                + itemHtml({ id: 'park:0', label: h.parkNoDate, sub: '' })
                + `<label class="hd-menu-field"><span>${esc(h.parkReason)}</span><input type="text" class="hd-menu-search" data-menu="reason" maxlength="${TASK_REASON_MAX}"`
                + ` value="${esc(reason)}" autocomplete="off"></label>`
                + cancel;
        };
        const draw = (): void => {
            box.innerHTML = html();
            box.querySelector<HTMLElement>('[data-scope]:not([data-scope="back"])')?.focus({ preventScroll: true });
        };
        const act = (scope: string): void => {
            const x = now();
            if (!x) { close(); return; }
            if (scope === 'back') { level = 'main'; draw(); return; }
            if (scope === 'taskPark') { level = 'park'; draw(); return; }
            const task = x.task;
            close();
            if (scope.startsWith('park:') && task) {
                const days = Number(scope.slice(5));
                void this.historyManageTaskWrite(rowKey, task.id, 'park', { ...(days ? { until: parkUntil(new Date(), days) } : {}), reason: reason.trim() });
            } else if (task && (scope === 'taskNext' || scope === 'taskDefault' || scope === 'taskWake' || scope === 'taskCancel')) {
                void this.historyManageTaskAction(rowKey, task, scope);
            } else this.historyManageRowAction(scope, kind === 'task' ? rowKey : key);
        };
        if (mobile) {
            const sheet = this.showLifelineHistorySheet('hm-menu-sheet hd-menu-sheet', 'menu', first.head, '<div class="hd-sheet-body"></div>');
            box = sheet.querySelector<HTMLElement>('.hd-sheet-body')!;
            close = () => this.hideBottomSheet();
            sheet.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && level !== start) {
                    e.preventDefault();
                    e.stopPropagation();
                    level = start;
                    draw();
                    return;
                }
                if ((e.target as HTMLElement).closest('input')) return;
                this.lifelineHistoryMenuKeys(e, sheet);
            });
            draw();
        } else {
            if (anchor.getAttribute('aria-expanded') === 'true') {
                this.closeLifelineHistoryPopups();
                anchor.focus();
                return;
            }
            this.closeLifelineHistoryPopups();
            box = document.createElement('div');
            box.className = 'pm-lifeline-hmenu hm-menu hd-menu';
            box.setAttribute('role', 'menu');
            box.setAttribute('aria-label', first.head);
            close = () => {
                this.closeLifelineHistoryPopups();
                anchor.setAttribute('aria-expanded', 'false');
                if (anchor.isConnected) anchor.focus({ preventScroll: true });
            };
            box.innerHTML = html();
            this.openLifelineHistoryPopup(box, anchor, (e) => {
                if ((e.target as HTMLElement).closest('input') && e.key !== 'Escape' && e.key !== 'Tab') return;
                this.lifelineHistoryMenuKeys(e, box);
            }, () => {
                if (level === start) return false;
                level = start;
                draw();
                return true;
            });
            box.querySelector<HTMLElement>('[data-scope]:not([data-scope="back"])')?.focus();
        }
        // spec 171 §8: a task that starts while its menu is open closes the menu; the row says why.
        const watched = first.task && first.task.state !== 'doing' ? first.task.id : '';
        menuWatch = watched ? () => {
            if (!box.isConnected) { menuWatch = null; return; }
            const t = now()?.task;
            if (!t || t.id !== watched || t.state !== 'doing') return;
            menuWatch = null;
            close();
            view.notes.set(rowKey, { text: h.taskChanged(watched), tone: 'info' });
        } : null;
        box.addEventListener('click', (e) => {
            // The sheet's Cancel: no item of the menu (its items are the `data-scope` ones).
            if ((e.target as HTMLElement).closest('[data-menu="cancel"]')) { e.stopPropagation(); close(); return; }
            const row = (e.target as HTMLElement).closest<HTMLElement>('[data-scope]');
            if (!row) return;
            e.stopPropagation();
            act(row.dataset.scope ?? '');
        });
        box.addEventListener('input', (e) => {
            const input = (e.target as HTMLElement).closest<HTMLInputElement>('[data-menu="reason"]');
            if (input) reason = input.value;
        });
        box.addEventListener('keydown', (e) => {
            // Enter in the reason: parked without a date (the reason given).
            if (e.key === 'Enter' && (e.target as HTMLElement).closest('[data-menu="reason"]')) {
                e.preventDefault();
                act('park:0');
            }
        });
    },

    historyManageRowAction(id: string, key: string): void {
        switch (id) {
            case 'first': void this.historyManageFirst(key); return;
            case 'plan': void this.historyManagePlanRegion(key, false); return;
            case 'planFirst': void this.historyManagePlanRegion(key, true); return;
            case 'planPlace': this.historyManagePlaceHook('find')?.(key); return;
            case 'placeAgain': void this.historyPlaceSearchAgain(key); return;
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

    // ─── Tasks of history (spec 171 §4) ─────────────────────────────────────

    /** A living task of a row (a region's key or `place:<key>`) by its id, as the history has it now. */
    historyManageTaskOf(d: Drawn, rowKey: string, id: string): HistoryTask | null {
        const p = d.payload;
        if (!p || !manageCan(d.env, 'tasks')) return null;
        const own = rowKey.startsWith('place:') ? p.places[rowKey.slice('place:'.length)]?.tasks : p.regions?.[rowKey]?.tasks;
        return own?.find(t => t.id === id) ?? null;
    },

    /** A detail's task's "⋯" (spec 171 §4): its own actions; while it runs the sentence alone. */
    historyManageTaskItems(d: Drawn, task: HistoryTask): MenuItem[] {
        const items = taskMenuItems(manageTaskActions(task, d.env));
        return task.state === 'doing' ? [{ id: 'note', label: strings.history.taskRunning, sub: '', note: true }, ...items] : items;
    },

    /** A row's name for a task's sentences: the region's, or the place's (`place:<key>`). */
    historyManageRowName(rowKey: string): string {
        const d = this.historyManageDrawn();
        if (rowKey.startsWith('place:')) return d?.names.place(rowKey.slice('place:'.length)) ?? rowKey.slice('place:'.length);
        return this.historyManageRegionName(rowKey);
    },

    /**
     * A task's action from a "⋯" or a detail's link (spec 171 §4): First / Back to its usual place / Back to the queue
     * at once; Cancel task… confirmed ("Keep the task" · "Cancel task", the primary one not red: no data goes).
     */
    async historyManageTaskAction(rowKey: string, task: HistoryTask, act: 'taskNext' | 'taskDefault' | 'taskWake' | 'taskCancel'): Promise<void> {
        if (act !== 'taskCancel') {
            await this.historyManageTaskWrite(rowKey, task.id, act === 'taskNext' ? 'next' : act === 'taskDefault' ? 'default' : 'wake');
            return;
        }
        const h = strings.history;
        const name = this.historyManageRowName(rowKey);
        // The way not to look for it at all is the region's (a place has its own "Don't look for" beside it).
        const body = rowKey.startsWith('place:') ? h.cancelTaskBody(task.id, name) : `${h.cancelTaskBody(task.id, name)} ${h.cancelTaskNot}`;
        const asked = await this.showChoice(body, h.cancelTaskTitle(task.id), [{ id: 'drop', label: h.cancelTaskGo }], undefined,
            { cancelLabel: h.cancelTaskKeep });
        if (asked !== 'drop') return;
        await this.historyManageTaskWrite(rowKey, task.id, 'drop');
    },

    /**
     * A task's write (`POST /queue/<T>`: its place, or park / drop / wake with a date and a reason): the row busy, a
     * refusal one sentence under it (the task started meanwhile, done…), done a toast; the history read again.
     */
    async historyManageTaskWrite(rowKey: string, id: string, what: 'next' | 'default' | 'wake' | 'park' | 'drop', opts: TaskStateOptions = {}): Promise<boolean> {
        const d = this.historyManageDrawn();
        if (!d?.base || view.busy.has(rowKey)) return false;
        const h = strings.history;
        view.busy.add(rowKey);
        view.notes.delete(rowKey);
        this.renderHistoryManage();
        const before = this.researchHeadNow(d.rid);
        const r = what === 'next' || what === 'default' ? await setTaskOrder(d.base, id, what) : await setTaskState(d.base, id, what, opts);
        view.busy.delete(rowKey);
        if (!r.ok) {
            view.notes.set(rowKey, { text: taskWriteRefusedText(r, id), tone: 'error' });
            // The task changed meanwhile: its row as it is now.
            if (r.errorCode.startsWith('queue.') || r.errorCode === 'history.done') void this.readBridgeHistory(d.rid);
            this.renderHistoryManage();
            return false;
        }
        if (r.head) this.researchTakeOwnWriteHead(d.rid, before ?? '', r.head, r.parent);
        void this.readBridgeHistory(d.rid);
        this.renderHistoryManage();
        this.showToast(what === 'next' ? h.toastTaskNext(id) : what === 'default' ? h.toastTaskDefault(id) : what === 'wake' ? h.toastTaskWoken(id)
            : what === 'park' ? h.toastTaskParked(id, opts.until ? d.env.formatDate(opts.until) : undefined) : h.toastTaskCancelled(id), 6000);
        return true;
    },

    /**
     * "Plan" / "Plan first" of a region (spec 171 §4, O-F): no confirmation, `POST /history/plan {region, first?}`;
     * a toast with the task and Undo (`{do:'drop'}` of the task just raised — none when it lived already).
     */
    async historyManagePlanRegion(key: string, first: boolean): Promise<void> {
        const d = this.historyManageDrawn();
        if (!d?.base || view.busy.has(key)) return;
        const h = strings.history;
        view.busy.add(key);
        view.notes.delete(key);
        this.renderHistoryManage();
        const before = this.researchHeadNow(d.rid);
        const r = await postBridgePlan(d.base, { region: key, ...(first ? { first: true as const } : {}) }, d.features, this.historyOffCheck(d.rid, 'regions'));
        view.busy.delete(key);
        if (!r.ok) { this.historyManagePlanRefused(key, r); return; }
        this.historyManageWritten(d.rid, before, r);
        this.renderHistoryManage();
        const name = this.historyManageRegionName(key);
        const t = r.task;
        if (!t) return;
        this.showToast(h.toastPlannedRegion(name, t.id, planSessions(t.pos, tasksAtWork(this.researchStatusOf(d.rid)?.working))), 8000, {
            kind: 'history-plan',
            ...(r.planned ? {
                action: { label: h.undo, run: () => undoInToast(said => this.historyManageUnplan(t.id, said)), work: { label: strings.busy.reverting, sub: name } },
            } : {}),
        });
    },

    /** Undo of a plan: the task just raised cancelled (`{do:'drop'}`); its refusal said in the toast. */
    async historyManageUnplan(id: string, said: (text: string, final?: boolean) => void): Promise<boolean> {
        const d = this.historyManageDrawn();
        if (!d?.base) return false;
        const before = this.researchHeadNow(d.rid);
        const r = await setTaskState(d.base, id, 'drop');
        if (!r.ok) {
            said(taskWriteRefusedText(r, id), r.errorCode === 'queue.doing');
            void this.readBridgeHistory(d.rid);
            return false;
        }
        if (r.head) this.researchTakeOwnWriteHead(d.rid, before ?? '', r.head, r.parent);
        void this.readBridgeHistory(d.rid);
        return true;
    },

    /**
     * A plan refused (spec 171 §4, the research's codes): one sentence under the row — nobody lived there, no shared
     * history, a place without its region, the task started or done meanwhile; the rest as every write's refusal.
     */
    historyManagePlanRefused(rowKey: string, r: HistoryWriteRefusal): void {
        const h = strings.history;
        const d = this.historyManageDrawn();
        const taskId = d ? this.historyManageRowTaskId(d, rowKey) : '';
        const text = r.code === 'nobody' ? h.errNobody : r.code === 'shared' ? h.errShared : r.code === 'unlocated' ? h.errUnlocated
            : r.code === 'doing' ? (taskId ? h.errTaskDoing(taskId) : h.taskRunning) : r.code === 'done' ? h.errTaskDone : '';
        if (!text) { this.historyManageRefused(rowKey, r); return; }
        view.notes.set(rowKey, { text, tone: 'error' });
        if (d && (r.code === 'doing' || r.code === 'done')) void this.readBridgeHistory(d.rid);
        this.renderHistoryManage();
    },

    /** The id of a row's first living task ('' none). */
    historyManageRowTaskId(d: Drawn, rowKey: string): string {
        const p = d.payload;
        const tasks = rowKey.startsWith('place:') ? p?.places[rowKey.slice('place:'.length)]?.tasks : p?.regions?.[rowKey]?.tasks;
        return tasks?.[0]?.id ?? '';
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
            const text = writeRefusedText(r, held => this.researchWriteHeldText(held, false).toast);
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
                this.showToast(r.code === 'busy' ? h.errBusy : writeRefusedText(r, held => this.researchWriteHeldText(held, false).toast), 5000);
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
