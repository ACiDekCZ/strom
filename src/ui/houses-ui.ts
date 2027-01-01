/**
 * The Houses window (spec 030 §1, K1.1–K1.2): the houses of the tree worked
 * out from its facts, by town. Houses with history (2 generations or 30
 * years) first, the others folded under "More houses". A row opens in place
 * with its interesting facts and its people by year (a click puts the person
 * in the middle of the tree). Its ⋯ menu joins it with another house or tells
 * a number apart (StromData.houses), one undo step each.
 *
 * The research's state of a house and its actions come from the hooks
 * `renderHouseStateSlot`, `houseStateSlotClick`, `houseMenuResearchItems`
 * (spec 030 §2 fills them); `houseResearchNumbers` reads the research's row.
 */

import { treeHouses, treeHousesOf } from '../tree-held.js';
import { DataManager } from '../data.js';
import { slideshowIcon } from './slideshow-icon.js';
import { strings, getCurrentLanguage, joinAnd } from '../strings.js';
import type { HouseId, Person, PersonId, PortraitCrop, ResearchLine, StromData } from '../types.js';
import {
    collectHousesSteps, houseFacts, houseInteresting, houseLabel, houseTitle, houseTownKey, withResearchNumbers,
    type HouseFact, type HouseNumber, type ResearchHouseNumber, type TreeHouse,
} from '../houses.js';
import {
    houseFormerNumbers, houseGroupIds, houseInView, houseMatches, houseSearchText, houseTownGroups, housesActionScope, housesByThreshold,
    housesViewSet, mergeHouseChanges,
    readHousesSort, splitHouseChanges, type HouseDoneOf, type HouseFamilyOf, type HousesFilter, type HousesSort, type HousesView, type HousesViewSet,
    type HouseTownGroup,
} from '../houses-view.js';
import { housesFilterChosen, housesFilterRule, type HousesFilterPart, type HousesShown } from '../item-list-filter-rule.js';
import { filterRefusal } from './item-list-add.js';
import { encodeHousesView, housesViewMemoryKey, loadHousesView, parseHousesView, saveHousesView } from '../houses-view-memory.js';
import { TreeRenderer } from '../renderer.js';
import { resolveDefaultTarget } from './default-focus.js';
import { researchLinesOf, selectionLines } from './table-view/table-research.js';
import { researchTableLive } from './research-ui.js';
import { directionGlyph } from './research-directions-ui.js';
import { houseIsStreet, houseKey, placeKey } from '../places.js';
import { foldSearch } from '../history-manage.js';
import {
    confirmHouse, fetchHouse, houseCache, houseFeature, houseHistoryMissing, houseLocateNotFound, houseLookLamp, houseManyFeature, housePicture, houseStatus, houseWindow, requestHousesMany,
    type HouseExtendDir, type HouseManyKind, type HouseResearch, type HouseManyResult, type HousePicture, type HouseTaskSkipped,
} from '../house-bridge.js';
import { runBusy } from './busy.js';
import { requestHouseMapMove } from './house-map-ui.js';
import { houseUsd, houseWorkDuration } from './houses-auto-view.js';
import { researchBridgeActionLabel, researchBridgeAgentLabel } from './research-open-mark.js';
import { houseRequestCostText } from './house-request-ui.js';
import { houseMaterialError } from './house-material-ui.js';
import { imgSrcAttr } from '../image-src.js';
import { autoPortraitNeed, autoPortraitSource } from '../house-portrait-auto.js';
import { createAutoPortraitQueue } from '../house-portrait-queue.js';
import { fetchThumb, fileUrl } from '../materials.js';
import { fetchPicture } from './house-portrait-ui.js';
import { compressPhoto, defaultPortraitCrop } from '../photo.js';
import { researchBridgeMark } from '../research-link.js';
import { houseWalkHouses, type HousePageSectionKey } from '../house-page.js';
import { districtText } from '../places-dialog.js';
import { shownName } from '../person-name.js';
import { coupleEventLabel } from '../events.js';
import { eventTypeLabel } from './person-events.js';
import { uiModule } from './module.js';
import { HOUSES_OPEN_ACTION, satResearchForward, type HousesOpenArgs } from '../windows/window-sat-research.js';
import { normalizeModal } from './modal-skeleton.js';
import { helpMark } from './help-mark.js';
import { isMobile } from '../breakpoints.js';
import { closeHeadMenu, type HeadMenuEnd } from './table-view/table-headmenu.js';
import { houseListItems } from './house-list-ui.js';
import { houseAlertSymsHtml, openHouseAlertPanel } from './house-alert-ui.js';
import { giftFileHouseResearch } from '../gift-file-research.js';
import { shownHouses } from '../item-lists.js';
import { listDisplayName } from '../person-lists.js';
import { treeWritesFree } from '../image-loads.js';
import { runInParts } from './in-parts.js';
import { rethrowNotWhole } from '../whole-tree.js';

/** From this many people the houses are looked through in parts. */
const HOUSES_IN_PARTS_FROM = 3000;
/** The background queue of the houses' automatic portraits (spec 145 T14 §3) and the pictures that did not come. */
const autoPortraits = createAutoPortraitQueue();
const autoPortraitFailed = new Set<string>();

/** Rows of a town drawn at once; the rest come as the list scrolls to them. */
export const HOUSES_BATCH = 40;
/** People of a house's detail before "and N more records…". */
export const HOUSE_DETAIL_ROWS = 8;

const MODAL_ID = 'houses-modal';
const MERGE_ID = 'house-merge-modal';
const SPLIT_ID = 'house-split-modal';

/** A number of a house the research knows (with its id, for its word on it). */
export interface HouseResearchNumber extends ResearchHouseNumber {
    id?: string;
}

/**
 * What the town's ⋯ and the view's ⋯ ask of many houses with this dialog (spec 145 T18; T34 §4 the family outside the
 * tree, T35 §6 the history one holder further).
 */
export type HouseManyAsk = Extract<HouseManyKind, 'locate' | 'request' | 'story' | 'family' | 'extend'>;

/** The town's houses at once in the order of its ⋯ (spec 145 T18, T34, T35). */
export const HOUSE_MANY_ORDER: readonly HouseManyAsk[] = ['locate', 'request', 'story', 'family', 'extend'];

/**
 * Each one's group of marks (RESEARCH_BRIDGE_MARKS): the agent's work through the bridge (the family's search without
 * its follow-up: `house-family-find-plain`, no mark).
 */
export const HOUSE_MANY_MARK = {
    locate: 'house-locate', request: 'house-request-many', story: 'house-story', family: 'house-family-find', extend: 'house-extend',
} as const;

/** From so many new sessions of the research an action over many houses is a big job (spec 145 T31 §2.3). */
export const HOUSES_BIG_TASKS = 20;

/** What an action over many houses takes (spec 145 T31 §2): the view's houses of one town, or every one shown. */
export type HousesManyScope = { townKey: string } | { shown: true };

/** How many houses of a scope each action would take (its label's count; 0: the action is not offered). */
export interface HousesManyCounts {
    /** Houses not researched and with no task of their history in the queue (spec 208 K7.1). */
    request: number;
    locate: number;
    story: number;
    find: number;
    /** Researched houses with a row off the tree to search (spec 145 T34 §4). */
    family: number;
    /** Researched houses whose history can go one holder further (spec 145 T35 §6). */
    extend: number;
}

/** A town's houses at once or one house (spec 145 T18): the research asked, the opener busy meanwhile. */
function houseManyAsk(b: { base: string; features: readonly string[] }, kind: HouseManyAsk, refs: readonly string[],
    opener: HTMLElement | null | undefined, preview: boolean, top?: boolean): Promise<HouseManyResult | undefined> {
    const send = (): Promise<HouseManyResult> => requestHousesMany(b.base, kind, refs, b.features, { preview, ...(top !== undefined ? { top } : {}) });
    return opener?.isConnected
        ? runBusy(opener, send, { label: preview ? strings.busy.generic : strings.busy.sending, kind: 'write' })
        : send();
}

/**
 * A preview of houses at once that failed, in the preview's own words (it writes nothing: never "writing failed",
 * 1220-app-145-t31-hromadne): no answer, the research busy, the request not taken; null: the house's or town's own
 * refusal (unknown house, archive, a town), said as a write's.
 */
export function houseManyPreviewError(r: Extract<HouseManyResult, { ok: false }>): string | null {
    const M = strings.houses.many;
    switch (r.code) {
        case 'network': case 'timeout': return M.previewFailed;
        case 'busy': return M.previewBusy;
        case 'invalid': case 'locked': case 'newer': case 'none': case 'unknown': case 'full': return M.previewRefused;
        default: return null;
    }
}

/** The houses left out counted by their reason's text, in the order first met. */
function houseManySkippedCounts(skipped: readonly HouseTaskSkipped[]): [string, number][] {
    const M = strings.houses.many;
    const counts = new Map<string, number>();
    for (const k of skipped) {
        const reason = M.reason(k.reasonCode);
        counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
    return [...counts];
}

/** The houses left out, one line a reason with its count ("location known already: 3"), in the order first met. */
export function houseManySkippedLines(skipped: readonly HouseTaskSkipped[]): string[] {
    return houseManySkippedCounts(skipped).map(([reason, n]) => strings.houses.many.reasonLine(reason, n));
}

/** "Nothing to do" of a town's houses at once: its sentence, then each reason a sentence of its own ("History not researched yet: 2."). */
export function houseManyNoneText(kind: HouseManyAsk, skipped: readonly HouseTaskSkipped[], shown = false): string {
    const M = strings.houses.many;
    return [M.none(kind, shown), ...houseManySkippedCounts(skipped).map(([reason, n]) => M.reasonSentence(reason, n))].join(' ');
}

/** A row of a house's ⋯ menu. */
export interface HouseMenuItem {
    key: string;
    label: string;
    /** The label as markup (a research action with its mark), in place of `label`. */
    html?: string;
    /** A quiet second line under the label (spec 145 T31 §2.2: what part of the houses it takes). */
    note?: string;
    /** The tooltip. */
    title?: string;
    /**
     * Greyed and not run (spec 172 §4, spec 145 T31 §4): a research action while the research is off; `title` says
     * what waits for it.
     */
    off?: boolean;
    /** A second level beside the menu ("Add to list…", spec 191 §3) in place of `run`: opened by a click, Enter or →. */
    flyout?: (row: HTMLElement, menu: HTMLElement, onEnd: (how: HeadMenuEnd) => void) => void;
    run: () => void;
}

interface HousesWindowState {
    filter: HousesFilter;
    sort: HousesSort;
    parent: string | null;
    houses: TreeHouse[];
    byId: Map<HouseId, TreeHouse>;
    texts: Map<HouseId, string>;
    open: Set<HouseId>;
    allRecords: Set<HouseId>;
    closedTowns: Set<string>;
    moreOpen: Set<string>;
    shown: Map<string, number>;
    observer: IntersectionObserver | null;
    /** A house of the list (after its filter) has a portrait (spec 145 T14 §7): every row has the column of pictures. */
    pics: boolean;
    /** The houses listed now, in the window's order (the view, the search, the chips). */
    listed: TreeHouse[];
    /** The view "Show" (spec 145 T31 §1). */
    view: HousesView;
    /** The home person of "Ancestors' houses" (the person in the tree's centre, or the one the opener gave). */
    homeId: PersonId | null;
    /** The tree's home person (the target of ⌂) while it is not `homeId`: "Show" offers their ancestors' houses too (1221). */
    mainId: PersonId | null;
    /** The home person came from the opener (a person's page): a redraw keeps it. */
    homeGiven: boolean;
    /**
     * The people of the view, worked out once: on opening, on a change of the view and when the data change
     * (refreshHousesWindow), never for a drawing of the list (a big tree).
     */
    viewSet: HousesViewSet;
    /** Houses of the view in the whole tree (its empty state). */
    viewCount: number;
    /** The research lines offered in "Show" (the research's tree only). */
    lines: ResearchLine[];
    /** Opened outside the view (a house or a town from elsewhere): "All houses" for this opening only, and the view it left. */
    scopeNote: { house?: HouseId; town?: string; was: HousesView } | null;
    /** Opened with the houses of one list (spec 203), for this opening only; null: none. */
    list: { id: string; name: string; ids: ReadonlySet<HouseId> } | null;
}

let state: HousesWindowState | null = null;
/**
 * The houses with a task alive the research would still make one of the history for (spec 208 K7.1), by its own preview
 * at a head of its list (`rev`), each window's own: a row
 * does not say whether the task is the history's. `asking`: a preview on its way.
 */
let historyAsked: { base: string; rev: string; asked: ReadonlySet<string>; make: ReadonlySet<string>; out: ReadonlySet<string>; asking: boolean } | null = null;
/** Closes the open ⋯ menu of a house, a town or the bar (the gallery's tiles have it without the window). */
let closeOpenMenu: (() => void) | null = null;

function freshState(parent: string | null): HousesWindowState {
    return {
        filter: { query: '', onlyHistory: false }, sort: 'number', parent,
        houses: [], byId: new Map(), texts: new Map(),
        open: new Set(), allRecords: new Set(), closedTowns: new Set(), moreOpen: new Set(), shown: new Map(),
        observer: null, pics: false, listed: [],
        view: { kind: 'ancestors' }, homeId: null, mainId: null, homeGiven: false, viewSet: null, viewCount: 0, lines: [], scopeNote: null, list: null,
    };
}

/** This device's storage for the remembered view (none where there is no window, e.g. the unit tests). */
function housesViewStorage(): Storage | null {
    try { return window.localStorage; } catch { return null; }
}

/** The value of "Show" while the window shows one list's houses. */
const LIST_VIEW = 'list';

/** The houses of a list as the window has them now; null: no such list, or none of its houses is in the tree. */
function housesOfList(listId: string): HousesWindowState['list'] {
    const list = DataManager.getItemList(listId);
    if (list?.kind !== 'houses') return null;
    const ids = new Set(shownHouses(DataManager.getData(), DataManager.liveItemList(list), []).flatMap(h => (h.house ? [h.house.id] : [])));
    return ids.size ? { id: listId, name: listDisplayName(list), ids } : null;
}

/** What the window is narrowed to: a list's houses, else the view's; null: every house. */
function windowInView(st: HousesWindowState): ((h: TreeHouse) => boolean) | null {
    const { view, viewSet, list } = st;
    if (list) return h => list.ids.has(h.id);
    return view.kind === 'all' ? null : h => houseInView(h, view, viewSet);
}

/** A research line's glyph as the research's lines show it (↑ ↓ ⌕ ?). */
function lineGlyph(l: ResearchLine): string {
    return directionGlyph({ id: l.id, name: l.name, state: l.state ?? 'active', ...(l.kind ? { direction: l.kind } : {}) });
}

/**
 * The view's names (spec 145 T31 §1.8): the option of "Show", the form after "among" (a house opened outside it),
 * the form after "none of" (a search without a hit), the short one after "Back to" and the one of the town's note
 * ("only … in the town", its own case in de and pl); null for "All houses".
 */
function housesViewNames(view: HousesView, home: string, lines: readonly ResearchLine[]): { option: string; among: string; gen: string; short: string; note: string } | null {
    const V = strings.houses.view;
    if (view.kind === 'ancestors' || view.kind === 'home') {
        return { option: V.ancestors(home || '–'), among: V.among.ancestors(home), gen: V.gen.ancestors(home), short: V.short.ancestors, note: V.note.ancestors };
    }
    if (view.kind === 'line') {
        const l = lines.find(x => x.id === view.lineId);
        const g = l ? lineGlyph(l) : '·';
        const n = l ? (l.name || l.id) : view.lineId;
        return { option: V.line(g, n), among: V.among.line(g, n), gen: V.gen.line(g, n), short: V.short.line(g, n), note: V.note.line(g, n) };
    }
    return null;
}

/** A number as "formerly" shows it beside the house's own: "9" of "čp. 9", a street whole. */
function shortNumber(text: string): string {
    return houseIsStreet(text) ? text.trim() : houseKey(text);
}

function yearsText(h: Pick<TreeHouse, 'period'>): string {
    if (!h.period) return '';
    return h.period.from === h.period.to ? String(h.period.from) : `${h.period.from}–${h.period.to}`;
}

const femaleOf = (p: Person | undefined): boolean => p?.gender === 'female';

export const housesMethods = uiModule({
    // ==================== HOOKS (spec 030 §2 fills them) ====================

    // The research's state in the row's right column (renderHouseStateSlot, houseStateSlotClick) and in the
    // detail (renderHouseResearchDetail, houseResearchDetailClick): src/ui/house-state-ui.ts.

    // The research's rows of a house's ⋯ menu (above the line), houseMenuResearchItems: src/ui/house-material-ui.ts.

    /** The numbers the research knows of a house (its own included): its row of `GET /houses`. */
    houseResearchNumbers(id: HouseId, house?: Pick<TreeHouse, 'id' | 'townKey' | 'numbers'>): HouseResearchNumber[] {
        const h = house ?? state?.byId.get(id) ?? { id, townKey: houseTownKey(id), numbers: [] };
        return this.houseResearchRow(h)?.numbers ?? [];
    },

    // ==================== WINDOW ====================

    /**
     * Open the Houses window: `town` shows one town only, `house` opens its
     * row; `onlyHistory` starts with the chip "With history" on (spec 145 T9,
     * the tree overview); `parent` is the dialog it came from (back to it on close);
     * `list` shows the houses of that list only, until every house is asked for (spec 203).
     */
    showHousesWindow(opts: { town?: string; house?: HouseId; onlyHistory?: boolean; parent?: string; home?: PersonId; list?: string } = {}): void {
        const data = DataManager.getData();
        const parent = opts.parent ?? null;
        historyAsked = null;
        state = freshState(parent);
        if (opts.town) state.filter.town = placeKey(opts.town);
        if (opts.onlyHistory) state.filter.onlyHistory = true;
        this.loadHouses(data);
        const target = opts.house ? state.byId.get(opts.house) : undefined;
        if (target) {
            state.open.add(target.id);
            state.filter.town ??= target.townKey;
        }
        // The view (spec 145 T31 §1): the one remembered for this tree, its people worked out once here.
        state.homeGiven = !!opts.home && !!data.persons[opts.home];
        state.homeId = state.homeGiven ? opts.home! : this.housesHomeNow();
        state.mainId = this.housesMainNow(state.homeId);
        const treeId = DataManager.getCurrentTreeId() ?? null;
        let remembered: string | null = null;
        try { remembered = treeId ? housesViewStorage()?.getItem(housesViewMemoryKey(treeId)) ?? null : null; } catch { /* none */ }
        const keep = parseHousesView(remembered);
        state.lines = this.housesOfferedLines(data, keep?.kind === 'line' ? keep.lineId : null);
        state.view = loadHousesView(housesViewStorage(), treeId, state.lines.map(l => l.id), !!state.mainId);
        state.list = opts.list ? housesOfList(opts.list) : null;
        if (state.list) state.view = { kind: 'all' };
        this.computeHousesViewSet(data);
        // Opened from elsewhere on a house (or a town) outside the view: every house for this opening only, and a word on it.
        if (state.view.kind !== 'all') {
            const was = state.view;
            const inView = (h: TreeHouse): boolean => houseInView(h, was, state!.viewSet);
            if (target && !inView(target)) state.scopeNote = { house: target.id, was };
            else if (!target && opts.town && !state.houses.some(h => h.townKey === state!.filter.town && inView(h))
                && state.houses.some(h => h.townKey === state!.filter.town)) {
                state.scopeNote = { town: state.filter.town!, was };
            }
            if (state.scopeNote) {
                state.view = { kind: 'all' };
                this.computeHousesViewSet(data);
            }
        }
        const s = strings.houses;
        document.getElementById(MODAL_ID)?.remove();
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = MODAL_ID;
        overlay.innerHTML = `
            <div class="modal houses-modal modal--lg" role="dialog" data-dialog-kind="info" aria-modal="true" aria-labelledby="houses-title">
                <div class="modal-header">
                    <h2 id="houses-title">${this.escapeHtml(s.title)}</h2>
                    <button type="button" class="houses-head-terms" id="houses-head-terms" aria-expanded="false" aria-controls="houses-terms">${this.escapeHtml(s.terms)}</button>
                    <button type="button" class="houses-head-gallery" id="houses-head-gallery" hidden>${this.escapeHtml(s.gallery.action)}</button>
                    <button class="close-btn" id="houses-close-x" aria-label="${this.escapeHtml(strings.buttons.close)}">&times;</button>
                </div>
                <p class="houses-scope-note" id="houses-scope-note" hidden></p>
                <p class="houses-intro">${this.escapeHtml(s.intro)}</p>
                <div class="houses-list" id="houses-list"></div>
                <div class="buttons houses-footer">
                    <button type="button" class="houses-terms-link" id="houses-terms-link" aria-expanded="false" aria-controls="houses-terms">${this.escapeHtml(s.terms)}</button>
                    <button type="button" class="secondary" id="houses-close" data-dismiss>${this.escapeHtml(strings.buttons.close)}</button>
                </div>
            </div>`;
        const help = helpMark('houses');
        overlay.querySelector('#houses-head-terms')?.after(help);
        // Spec 172: the research off here, the houses' states wait for it (one mark, at the heading).
        help.after(this.researchLiveBadgeSlot(DataManager.getCurrentTreeId() ?? '', s.researchOffWhy));
        overlay.addEventListener('researchbadgechange', () => {
            this.renderHousesResearchedChip(this.houseDoneOf());
            this.renderHousesFamilyChip(this.houseFamilyOf());
            // The bar's ⋯ follows (spec 145 T31 §4: with the research off its items greyed, not hidden).
            const shown = this.housesShownInView();
            this.renderHousesBarMore(shown.length > 0);
            this.renderHousesUnresearched(shown);
        });
        document.body.appendChild(overlay);
        const modal = overlay.querySelector('.modal') as HTMLElement;
        normalizeModal(modal);
        const bar = document.createElement('div');
        bar.className = 'places-bar houses-bar';
        bar.innerHTML = `
            <div class="hm-search">
                <svg class="hm-search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"></circle><path d="M16 16l4.5 4.5"></path></svg>
                <input type="search" id="houses-filter" autocomplete="off" spellcheck="false" enterkeyhint="search"
                       placeholder="${this.escapeHtml(s.searchPh)}" aria-label="${this.escapeHtml(s.searchPh)}">
                <span class="hm-search-count" id="houses-filter-count" aria-live="polite"></span>
                <button type="button" class="hm-search-clear" id="houses-filter-clear" hidden aria-label="${this.escapeHtml(s.searchClear)}">&times;</button>
            </div>
            <select class="places-sort houses-view" id="houses-view" aria-label="${this.escapeHtml(s.view.aria)}" title="${this.escapeHtml(s.view.aria)}"></select>
            <button type="button" class="secondary houses-unresearched" id="houses-unresearched" hidden></button>
            <span class="houses-bar-break"></span>
            <span class="houses-town-chip-host"></span>
            <button type="button" class="places-chip sel-opt houses-history-chip" id="houses-only-history" aria-pressed="false">${this.escapeHtml(s.onlyHistory)}</button>
            <button type="button" class="places-chip sel-opt houses-researched-chip" id="houses-researched" aria-pressed="false" hidden>${this.escapeHtml(s.researchedOnly)}</button>
            <button type="button" class="places-chip sel-opt houses-family-chip" id="houses-family" aria-pressed="false" hidden>${this.escapeHtml(s.familyOnly)}</button>
            <select class="places-sort" id="houses-sort" aria-label="${this.escapeHtml(s.sortLabel)}" title="${this.escapeHtml(s.sortLabel)}">
                ${([['number', s.sortNumber], ['oldest', s.sortOldest], ['people', s.sortPeople], ['researched', s.sortResearched]] as const)
                    .map(([v, label]) => `<option value="${v}"${v === 'researched' ? ' hidden disabled' : ''}>${this.escapeHtml(label)}</option>`).join('')}
            </select>
            <button type="button" class="secondary houses-show" id="houses-show" aria-label="${this.escapeHtml(strings.slideshow.play)}">${slideshowIcon()}<span>${this.escapeHtml(strings.slideshow.play)}</span></button>
            <span class="houses-count" id="houses-count"></span>
            <button type="button" class="house-more-btn houses-bar-more" id="houses-bar-more" aria-haspopup="menu" aria-label="${this.escapeHtml(s.many.barMore)}" hidden>⋯</button>`;
        modal.insertBefore(bar, modal.querySelector(':scope > .modal-content'));
        this.renderHousesViewSelect();
        this.bindHousesWindow(overlay);

        // Back to the dialog it came from on close; a parent already in the stack (Places opened
        // from the tree's menu) keeps the dialogs under it.
        if (parent && this.dialogStack.includes(parent)) {
            this.dialogStack = this.dialogStack.slice(0, this.dialogStack.indexOf(parent) + 1);
        } else {
            this.clearDialogStack();
            if (parent) this.pushDialog(parent);
        }
        if (parent) this.closeDialogById(parent);
        this.pushDialog(MODAL_ID);
        this.renderHousesList();
        if (opts.house) {
            const row = overlay.querySelector<HTMLElement>(`.house-row[data-house="${CSS.escape(opts.house)}"]`);
            row?.scrollIntoView({ block: 'center' });
        }
    },

    /** The houses of the tree with the research's numbers, and their search texts. */
    loadHouses(data: StromData): void {
        if (!state) return;
        const houses = treeHousesOf(data).map(h => {
            const research = this.houseResearchNumbers(h.id, h);
            return research.length ? { ...h, numbers: withResearchNumbers(h, research, data.houses?.[h.id]) } : h;
        });
        state.houses = houses;
        state.byId = new Map(houses.map(h => [h.id, h]));
        // The research's code of the house (its record, "A0043" of its row in GET /houses) is found too (1211).
        state.texts = new Map(houses.map(h => [h.id, houseSearchText(h, data, this.houseResearchRow(h)?.id)]));
    },

    /** The home person of "Ancestors' houses" now: the person in the tree's centre, as the Table has it (spec 145 T31 CH2). */
    housesHomeNow(): PersonId | null {
        const id = TreeRenderer.getFocusPersonId();
        const p = id ? DataManager.getData().persons[id] : undefined;
        return p && !p.isPlaceholder ? p.id : null;
    },

    /** The tree's home person (the target of ⌂, src/default-person.ts) when it is another one than `chosen`; else null (1221). */
    housesMainNow(chosen: PersonId | null): PersonId | null {
        const id = resolveDefaultTarget()?.id;
        const p = id && id !== chosen ? DataManager.getData().persons[id] : undefined;
        return p && !p.isPlaceholder ? p.id : null;
    },

    /**
     * The research lines "Show" offers (spec 145 T31 §1.3): a tree with the research (its bridge, or the research
     * off, spec 172: the lines of its file) whose file has lines; an ended one only when `keep` (the one chosen).
     */
    housesOfferedLines(data: StromData, keep: string | null): ResearchLine[] {
        const research = !!this.houseResearchBridge() || !!this.researchLiveBadgeState(DataManager.getCurrentTreeId() ?? '');
        if (!research || researchLinesOf(data).source === 'none') return [];
        let places = null;
        try { places = researchTableLive().places ?? null; } catch { /* the file's lines */ }
        return selectionLines(data, places, keep);
    },

    /** The people of the view and its houses in the tree, worked out once (opening, a change of the view or of the data). */
    computeHousesViewSet(data: StromData): void {
        if (!state) return;
        const view = state.view;
        state.viewSet = housesViewSet(data, view, view.kind === 'home' ? state.mainId : state.homeId, () => {
            let places = null;
            try { places = researchTableLive().places ?? null; } catch { /* the file's lines */ }
            return researchLinesOf(data, places);
        });
        state.viewCount = view.kind === 'all' ? state.houses.length : state.houses.filter(h => houseInView(h, view, state!.viewSet)).length;
    },

    /** Switch the view: its people anew, the list from its start; `remember`: for this tree on this device. */
    setHousesView(view: HousesView, remember: boolean): void {
        if (!state) return;
        state.view = view;
        state.scopeNote = null;
        if (state.list) {
            state.list = null;
            this.renderHousesViewSelect();
        }
        state.shown.clear();
        this.computeHousesViewSet(DataManager.getData());
        if (remember) saveHousesView(housesViewStorage(), DataManager.getCurrentTreeId() ?? null, view);
        this.renderHousesList();
    },

    /** The options of "Show": the ancestors' houses (the chosen person's, and the home person's when another), the research lines (with the research), every house. */
    renderHousesViewSelect(): void {
        const sel = document.getElementById('houses-view') as HTMLSelectElement | null;
        if (!state || !sel) return;
        const V = strings.houses.view;
        const homeName = this.housesHomeName({ kind: 'ancestors' });
        const opt = (value: string, label: string): string => `<option value="${this.escapeHtml(value)}">${this.escapeHtml(label)}</option>`;
        const lines = state.lines.map(l => opt(encodeHousesView({ kind: 'line', lineId: l.id }), housesViewNames({ kind: 'line', lineId: l.id }, homeName, state!.lines)!.option));
        sel.innerHTML = (state.list ? opt(LIST_VIEW, V.list(state.list.name)) : '') + opt('ancestors', V.ancestors(homeName || '–'))
            + (state.mainId ? opt('home', V.ancestors(this.housesHomeName({ kind: 'home' }))) : '')
            + (lines.length ? `<optgroup label="${this.escapeHtml(V.linesGroup)}">${lines.join('')}</optgroup>` : '')
            + opt('all', V.all);
    },

    /** The name of the person whose ancestors a view shows (by default the window's view; '' without one). */
    housesHomeName(view?: HousesView): string {
        const id = (view ?? state?.view)?.kind === 'home' ? state?.mainId : state?.homeId;
        const home = id ? DataManager.getData().persons[id] : undefined;
        return home ? shownName(home) : '';
    },

    bindHousesWindow(overlay: HTMLElement): void {
        const input = overlay.querySelector('#houses-filter') as HTMLInputElement;
        const setQuery = (q: string): void => {
            if (!state) return;
            state.filter.query = q;
            state.shown.clear();
            this.renderHousesList();
        };
        input.addEventListener('input', () => setQuery(input.value));
        input.addEventListener('keydown', (e) => {
            // Escape empties the search first; the next one closes the window.
            if (e.key === 'Escape' && input.value) {
                e.preventDefault();
                e.stopPropagation();
                input.value = '';
                setQuery('');
            }
        });
        (overlay.querySelector('#houses-filter-clear') as HTMLButtonElement).onclick = () => {
            input.value = '';
            setQuery('');
            input.focus();
        };
        const chip = overlay.querySelector('#houses-only-history') as HTMLButtonElement;
        chip.onclick = () => {
            if (!state) return;
            state.filter.onlyHistory = !state.filter.onlyHistory;
            state.shown.clear();
            this.renderHousesList();
        };
        const researched = overlay.querySelector('#houses-researched') as HTMLButtonElement;
        researched.onclick = () => {
            // Greyed while the research is off (spec 172 §4): its states come once it runs.
            if (!state || researched.classList.contains('is-off')) return;
            state.filter.researched = !state.filter.researched;
            state.shown.clear();
            this.renderHousesList();
        };
        // "With maybe family" (spec 145 T34): the houses with open hypotheses of the family of those off the tree.
        const family = overlay.querySelector('#houses-family') as HTMLButtonElement;
        family.onclick = () => {
            if (!state) return;
            state.filter.family = !state.filter.family;
            state.shown.clear();
            this.renderHousesList();
        };
        // The slideshow of the houses shown (spec 056 §2).
        const show = overlay.querySelector('#houses-show') as HTMLButtonElement;
        show.onclick = () => this.showHousesSlideshow(state?.listed ?? [], { title: strings.slideshow.shownHouses, from: 'houses', returnFocus: show });
        // "Research the unresearched (N)…" (spec 208 K7.1): the same dialog as the bar's ⋯.
        const unresearched = overlay.querySelector('#houses-unresearched') as HTMLButtonElement | null;
        if (unresearched) {
            unresearched.onclick = () => {
                if (unresearched.getAttribute('aria-disabled') !== 'true') void this.askHousesMany({ shown: true }, 'request', unresearched);
            };
        }
        // The bar's ⋯ (spec 145 T31 §2.2): the actions over every house of the view.
        const barMore = overlay.querySelector('#houses-bar-more') as HTMLButtonElement | null;
        if (barMore) barMore.onclick = () => this.openHousesBarMenu(barMore);
        const view = overlay.querySelector('#houses-view') as HTMLSelectElement;
        view.onchange = () => {
            if (!state) return;
            this.setHousesView(parseHousesView(view.value) ?? { kind: 'ancestors' }, true);
        };
        const sort = overlay.querySelector('#houses-sort') as HTMLSelectElement;
        sort.onchange = () => {
            if (!state) return;
            state.sort = readHousesSort(sort.value);
            state.shown.clear();
            this.renderHousesList();
        };
        const close = (): void => this.closeHousesWindow();
        (overlay.querySelector('#houses-close-x') as HTMLButtonElement).onclick = close;
        (overlay.querySelector('#houses-close') as HTMLButtonElement).onclick = close;
        // Terms: the footer's link; on a phone (no footer) a text button in the header (question 3: one item needs no ⋯).
        (overlay.querySelector('#houses-terms-link') as HTMLButtonElement).onclick = () => this.toggleHousesTerms();
        (overlay.querySelector('#houses-head-terms') as HTMLButtonElement).onclick = () => this.toggleHousesTerms();
        // The house gallery (spec 145 T29 §3, O5): the town chip narrows it, the search and the chips do not.
        (overlay.querySelector('#houses-head-gallery') as HTMLButtonElement).onclick = () =>
            this.openHousesGallery({ ...(state?.filter.town ? { town: state.filter.town } : {}), parent: MODAL_ID });
        overlay.addEventListener('click', (e) => {
            const t = e.target as HTMLElement;
            if (t === overlay) { close(); return; }
            this.housesListClick(t);
        });
    },

    /** A click in the list: a town, More houses, Show more, a person, ⋯, the state column, a row. */
    housesListClick(t: HTMLElement): void {
        if (!state) return;
        const terms = document.getElementById('houses-terms');
        if (terms && !t.closest('#houses-terms, #houses-terms-link, #houses-head-terms')) this.toggleHousesTerms(false);
        const townChip = t.closest<HTMLElement>('.houses-town-chip');
        if (townChip) {
            delete state.filter.town;
            state.shown.clear();
            this.renderHousesList();
            (document.getElementById('houses-filter') as HTMLInputElement | null)?.focus();
            return;
        }
        // "Back to the ancestors' houses" (spec 145 T31 §1.5): the view remembered, the town it was opened on let go.
        if (t.closest('.houses-scope-back')) {
            const was = state.scopeNote?.was;
            if (state.list) this.setHousesView({ kind: 'all' }, false);
            else if (was) {
                if (state.filter.town && (state.scopeNote?.town || state.scopeNote?.house)) delete state.filter.town;
                this.setHousesView(was, false);
            }
            return;
        }
        // "Show all houses" / "Search all houses" of an empty list (spec 145 T31 §1.6): the search stays.
        if (t.closest('.houses-empty-all')) {
            this.setHousesView({ kind: 'all' }, !state.list);
            return;
        }
        if (t.closest('.houses-empty-clear')) {
            state.filter.query = '';
            state.filter.onlyHistory = false;
            state.filter.researched = false;
            state.filter.family = false;
            const input = document.getElementById('houses-filter') as HTMLInputElement | null;
            if (input) input.value = '';
            this.renderHousesList();
            input?.focus();
            return;
        }
        // A town's ⋯ (spec 145 T15): looking up its houses' portraits, persons' tasks of panorama snapshots.
        const townMore = t.closest<HTMLElement>('.house-town-more');
        if (townMore) {
            this.openHouseTownMenu(townMore, townMore.closest<HTMLElement>('.house-town')?.dataset.town ?? '');
            return;
        }
        // "Gallery" of a town (spec 145 T29 §3): its houses' pictures, over the list.
        const townGal = t.closest<HTMLElement>('.house-town-gal');
        if (townGal) {
            const key = townGal.closest<HTMLElement>('.house-town')?.dataset.town ?? '';
            if (key) this.openHousesGallery({ town: key, parent: MODAL_ID });
            return;
        }
        // "On the map" of a town (spec 145 T13): its houses on the Map tab.
        const townMap = t.closest<HTMLElement>('.house-town-map');
        if (townMap) {
            void this.showTownHousesOnMap(townMap.closest<HTMLElement>('.house-town')?.dataset.town ?? '');
            return;
        }
        const town = t.closest<HTMLElement>('.house-town-h');
        if (town) {
            const key = town.closest<HTMLElement>('.house-town')?.dataset.town ?? '';
            if (state.closedTowns.has(key)) state.closedTowns.delete(key); else state.closedTowns.add(key);
            this.renderHousesList();
            return;
        }
        const moreH = t.closest<HTMLElement>('.house-more-h');
        if (moreH) {
            const key = moreH.closest<HTMLElement>('.house-town')?.dataset.town ?? '';
            if (state.moreOpen.has(key)) state.moreOpen.delete(key); else state.moreOpen.add(key);
            this.renderHousesList();
            return;
        }
        const load = t.closest<HTMLElement>('.houses-load-more');
        if (load) {
            this.loadMoreHouses(load);
            return;
        }
        const person = t.closest<HTMLElement>('[data-person-id]');
        if (person) {
            const id = person.dataset.personId ?? '';
            this.closeHousesWindow(false);
            this.focusFromMap(id);
            return;
        }
        const research = t.closest<HTMLElement>('.house-research');
        if (research) {
            const h = state.byId.get(research.closest<HTMLElement>('.house-detail')?.dataset.house ?? '');
            if (h) this.houseResearchDetailClick(t, h);
            return;
        }
        const pageLink = t.closest<HTMLElement>('.house-page-link');
        if (pageLink) {
            const id = pageLink.closest<HTMLElement>('.house-detail')?.dataset.house ?? '';
            if (id) this.openHouse(id, MODAL_ID);
            return;
        }
        const records = t.closest<HTMLElement>('.house-more-records');
        if (records) {
            const id = records.closest<HTMLElement>('.house-detail')?.dataset.house ?? '';
            state.allRecords.add(id);
            this.redrawHouseRow(id);
            return;
        }
        const syms = t.closest<HTMLElement>('[data-house-alert]');
        if (syms) { openHouseAlertPanel(this, syms); return; }
        const rowEl = t.closest<HTMLElement>('.house-row');
        const house = rowEl ? state.byId.get(rowEl.dataset.house ?? '') : undefined;
        if (!rowEl || !house) return;
        const more = t.closest<HTMLElement>('.house-more-btn');
        if (more) {
            this.openHouseRowMenu(more, house);
            return;
        }
        const side = t.closest<HTMLElement>('.house-side');
        if (side && this.houseStateSlotClick(t, house)) return;
        if (t.closest('a, input, select')) return;
        if (state.open.has(house.id)) state.open.delete(house.id); else state.open.add(house.id);
        this.redrawHouseRow(house.id);
    },

    /** Draw the list (towns, rows, the counts and the empty state) from the state. */
    renderHousesList(): void {
        const list = document.getElementById('houses-list');
        if (!state || !list) return;
        state.observer?.disconnect();
        state.observer = null;
        const s = strings.houses;
        const lang = getCurrentLanguage();
        // "Researched" and "Recently researched": only with the research's houses (their states).
        const doneOf = this.houseDoneOf();
        // "maybe family N" and "With maybe family": only with a research that counts them (spec 145 T34).
        const familyOf = this.houseFamilyOf();
        // The view first (spec 145 T31 §1.1): its people were worked out when it was chosen, here only looked up.
        const view = state.view;
        const viewSet = state.viewSet;
        const inView = windowInView(state);
        const filter: HousesFilter = { ...state.filter, view, ...(inView ? { inView } : {}) };
        const result = houseTownGroups(state.houses, filter, doneOf ? state.sort : (state.sort === 'researched' ? 'number' : state.sort),
            state.texts, lang, doneOf ?? undefined, familyOf ?? undefined);
        const V = s.view;
        const names = housesViewNames(view, this.housesHomeName(), state.lines);
        const ids = state.filter.town || result.groups.length ? this.placeIdentitiesNowSafe(result.groups.map(g => g.townKey)) : new Map<string, string>();
        // The bar: search count, town chip, chip state, the sort, the totals.
        const q = state.filter.query.trim();
        const count = document.getElementById('houses-filter-count');
        if (count) count.textContent = q ? s.searchCount(result.shown, result.total) : '';
        const clear = document.getElementById('houses-filter-clear');
        if (clear) clear.hidden = !q;
        const chip = document.getElementById('houses-only-history');
        chip?.setAttribute('aria-pressed', String(state.filter.onlyHistory));
        this.renderHousesResearchedChip(doneOf);
        this.renderHousesFamilyChip(familyOf);
        const sort = document.getElementById('houses-sort') as HTMLSelectElement | null;
        if (sort) {
            const opt = sort.querySelector<HTMLOptionElement>('option[value="researched"]');
            if (opt) { opt.hidden = !doneOf; opt.disabled = !doneOf; }
            sort.value = doneOf || state.sort !== 'researched' ? state.sort : 'number';
        }
        const viewSel = document.getElementById('houses-view') as HTMLSelectElement | null;
        if (viewSel) {
            viewSel.value = state.list ? LIST_VIEW : encodeHousesView(view);
            viewSel.title = state.list ? V.list(state.list.name) : names?.option ?? V.all;
        }
        // "12 houses in 3 towns · of 48": the view hides some houses, they are not gone.
        const totals = document.getElementById('houses-count');
        if (totals) {
            totals.innerHTML = this.escapeHtml(s.count(result.shown, result.towns))
                + (inView && result.totalTree > result.shown ? ` <span class="houses-count-all">${this.escapeHtml(V.countOf(result.totalTree))}</span>` : '');
        }
        state.listed = result.groups.flatMap(g => [...g.houses, ...g.more]);
        const showBtn = document.getElementById('houses-show');
        if (showBtn) {
            showBtn.setAttribute('aria-disabled', String(!state.listed.length));
            showBtn.title = state.listed.length ? strings.slideshow.play : strings.slideshow.noHouse;
        }
        // Opened outside the view (spec 145 T31 §1.5): which view it is not in, and back to it.
        const note = document.getElementById('houses-scope-note');
        if (note) {
            const scope = state.scopeNote;
            const was = scope ? housesViewNames(scope.was, this.housesHomeName(scope.was), state.lines) : null;
            if (scope && was) {
                const house = scope.house ? state.byId.get(scope.house) : undefined;
                const town = scope.town ? state.houses.find(h => h.townKey === scope.town)?.ref.town ?? scope.town : '';
                const text = house ? V.outside(V.houseWhat(houseTitle(house)), was.among) : V.outsideTown(town, was.among);
                note.innerHTML = `${this.escapeHtml(text)}<button type="button" class="houses-load-more houses-scope-back">${this.escapeHtml(V.back(was.short))}</button>`;
                note.hidden = false;
            } else if (state.list) {
                note.innerHTML = `${this.escapeHtml(V.list(state.list.name))}<button type="button" class="houses-load-more houses-scope-back">${this.escapeHtml(V.showAll)}</button>`;
                note.hidden = false;
            } else {
                note.innerHTML = '';
                note.hidden = true;
            }
        }
        const host = document.querySelector('#houses-modal .houses-town-chip-host');
        if (host) {
            const town = state.filter.town ? state.houses.find(h => h.townKey === state!.filter.town)?.ref.town ?? state.filter.town : '';
            host.innerHTML = town
                ? `<button type="button" class="places-chip sel-opt houses-town-chip" aria-pressed="true" aria-label="${this.escapeHtml(s.townClear)}" title="${this.escapeHtml(s.townAll)}">${this.escapeHtml(s.townOnly(town))}<span class="houses-town-chip-x" aria-hidden="true">&times;</span></button>`
                : '';
        }
        // The column of the houses' portraits (spec 145 T14 §7): when a house of the list has one, every row has it.
        const data = DataManager.getData();
        const shownOf = this.housesShownOf();
        state.pics = result.groups.some(g => g.houses.some(h => !!shownOf(h)?.portrait) || g.more.some(h => !!shownOf(h)?.portrait));
        document.querySelector('#houses-modal .houses-modal')?.classList.toggle('houses-pics', state.pics);
        // "Gallery" at the heading (spec 145 T29 §3): when a house of the window has a portrait.
        const galleryBtn = document.getElementById('houses-head-gallery');
        if (galleryBtn) galleryBtn.hidden = !state.pics;
        // The houses the actions take (spec 145 T31 §2.1): the view and the chips, not the search; one pass for every
        // town, from the window's own houses (nothing collected for a drawing of the list, 1214).
        const scope = housesActionScope(state.houses, filter, doneOf, undefined, familyOf);
        const scopeByTown = new Map<string, TreeHouse[]>();
        for (const h of scope) {
            const town = scopeByTown.get(h.townKey);
            if (town) town.push(h); else scopeByTown.set(h.townKey, [h]);
        }
        this.renderHousesBarMore(scope.length > 0);
        this.renderHousesUnresearched(scope);
        if (result.groups.length === 0) {
            const btn = (cls: string, label: string): string => `<button type="button" class="secondary ${cls}">${this.escapeHtml(label)}</button>`;
            // The view has no house at all (spec 145 T31 §1.6): say so, and offer every house.
            if (view.kind !== 'all' && state.viewCount === 0) {
                const line = view.kind === 'line' ? state.lines.find(l => l.id === view.lineId) : undefined;
                const text = view.kind === 'ancestors' || view.kind === 'home'
                    ? (viewSet ? V.emptyAncestors(this.housesHomeName()) : V.emptyNoHome)
                    : V.emptyLine(line ? lineGlyph(line) : '·', line ? (line.name || line.id) : (view.kind === 'line' ? view.lineId : ''));
                list.innerHTML = `<div class="houses-empty"><p>${this.escapeHtml(text)}</p>
                    <div class="houses-empty-btns">${btn('houses-empty-all', V.showAll)}</div></div>`;
                return;
            }
            const text = q ? (names ? V.emptyQuery(names.gen, q) : s.empty(q))
                : doneOf && state.filter.researched ? s.emptyResearched
                : familyOf && state.filter.family ? s.emptyFamily : s.emptyHistory;
            // Clearing the search and the chips keeps the view; "Search all houses" switches the view and keeps the search.
            list.innerHTML = `<div class="houses-empty"><p>${this.escapeHtml(text)}</p>
                <div class="houses-empty-btns">${btn('houses-empty-clear', s.clearSearch)}${names || state.list ? btn('houses-empty-all', q ? V.searchAll : V.showAll) : ''}</div></div>`;
            return;
        }
        const onMap = this.townsWithHousePointNow();
        // The research's list of houses read (or asked for) once for the whole list, not for each row (1214).
        this.houseStatesSync();
        // The towns with a house picture: their "Gallery" (spec 145 T29 §3), in one pass over the window's houses
        // (asking `collectHouses` for each town took seconds in a big tree, 1214).
        const withPortrait = new Set<string>();
        for (const h of state.houses) if (shownOf(h)?.portrait) withPortrait.add(h.townKey);
        // "Go through the town's houses (N)" (spec 145 T28 §4, T31 §2.1: the view's houses): counted in one pass, the
        // research read only from what is already here (no reading for a drawing of the list).
        const walkCount = new Map<string, number>();
        if (!DataManager.housesReadOnly() && !DataManager.isBrowse()) {
            const researchOf = this.houseWalkResearchOf();
            for (const h of houseWalkHouses(scope, data, researchOf)) walkCount.set(h.townKey, (walkCount.get(h.townKey) ?? 0) + 1);
        }
        list.innerHTML = result.groups.map(g => this.renderHouseTown(g, ids.get(g.townKey) ?? '', onMap.has(g.townKey),
            scopeByTown.get(g.townKey) ?? [], walkCount.get(g.townKey) ?? 0, withPortrait.has(g.townKey))).join('');
        this.watchHousesLoadMore(list);
    },

    /** The chip "Researched": with the research's states; greyed while the research is off (spec 172 §4); else hidden. */
    renderHousesResearchedChip(doneOf: HouseDoneOf | null): void {
        if (!state) return;
        const s = strings.houses;
        const researchedChip = document.getElementById('houses-researched');
        if (researchedChip) {
            // With the research off (spec 172 §4) the chip stays, greyed: what it would show waits for the research.
            const off = !doneOf && !!this.researchLiveBadgeState(DataManager.getCurrentTreeId() ?? '');
            researchedChip.hidden = !doneOf && !off;
            researchedChip.classList.toggle('is-off', off);
            if (off) {
                researchedChip.setAttribute('aria-disabled', 'true');
                researchedChip.title = s.researchOffWhy;
            } else {
                researchedChip.removeAttribute('aria-disabled');
                researchedChip.removeAttribute('title');
            }
            researchedChip.setAttribute('aria-pressed', String(!!doneOf && !!state.filter.researched));
        }
    },

    /** The chip "With maybe family" (spec 145 T34): only with a research that counts the houses' open hypotheses. */
    renderHousesFamilyChip(familyOf: HouseFamilyOf | null): void {
        if (!state) return;
        const chip = document.getElementById('houses-family');
        if (!chip) return;
        chip.hidden = !familyOf;
        chip.setAttribute('aria-pressed', String(!!familyOf && !!state.filter.family));
    },

    /** "maybe family N" of a house (spec 145 T34): the research's count of its open hypotheses, nothing without one. */
    houseFamilyTagHtml(h: TreeHouse, familyOf: HouseFamilyOf | null): string {
        const n = familyOf ? familyOf(h) : 0;
        if (n <= 0) return '';
        const s = strings.houses;
        return `<span class="house-tag house-tag--family" title="${this.escapeHtml(s.page.familySummary(n))}">${this.escapeHtml(s.familyTag(n))}</span>`;
    },

    /** Today's district of the towns, from the research's place records (none without them). */
    placeIdentitiesNowSafe(townKeys: readonly string[]): Map<string, string> {
        const out = new Map<string, string>();
        if (!townKeys.length || !this.placesResearchContext().researchId) return out;
        try {
            const ids = this.placeIdentitiesNow(townKeys);
            for (const k of townKeys) {
                const d = ids.get(k)?.today?.district;
                if (d) out.set(k, districtText(d, getCurrentLanguage()));
            }
        } catch (err) { rethrowNotWhole(err); /* no identities: no district */ }
        return out;
    },

    /**
     * A town's group; `onMap`: a house of it has a point ("On the map" at its heading, spec 145 T13); `inView`: the
     * town's houses its ⋯ takes (the view and the chips, not the search, spec 145 T31 §2.1).
     */
    renderHouseTown(g: HouseTownGroup, district: string, onMap = false, inView?: readonly TreeHouse[], walkN?: number, pic = false): string {
        if (!state) return '';
        const s = strings.houses;
        const closed = state.closedTowns.has(g.townKey);
        // A search or "Researched" (the houses done may all be below the threshold): the town's count of hits.
        const searching = !!state.filter.query.trim() || (!!state.filter.researched && !!this.houseDoneOf())
            || (!!state.filter.family && !!this.houseFamilyOf());
        const full = [district, s.townMeta(g.withHistory, g.numbers, g.persons)].filter(Boolean).join(' · ');
        const short = s.townMetaShort(g.withHistory, g.numbers);
        const meta = searching ? [district, s.searchCount(g.houses.length + g.more.length, g.total)].filter(Boolean).join(' · ') : full;
        const limit = state.shown.get(g.townKey) ?? HOUSES_BATCH;
        const rows = g.houses.slice(0, limit).map(h => this.renderHouseRowHtml(h)).join('');
        const rest = g.houses.length - Math.min(limit, g.houses.length);
        // "Researched": the houses done below the threshold shown too (the chip asks for every one of them).
        const moreOpen = state.moreOpen.has(g.townKey) || (searching && g.houses.length === 0)
            || (!!state.filter.researched && !!this.houseDoneOf()) || (!!state.filter.family && !!this.houseFamilyOf());
        const moreLimit = state.shown.get(`${g.townKey}\u0000more`) ?? HOUSES_BATCH;
        const more = g.more.length ? `
            <div class="house-more">
                <button type="button" class="house-more-h" aria-expanded="${moreOpen}">
                    <span class="tw" aria-hidden="true">${moreOpen ? '▾' : '▸'}</span>${this.escapeHtml(s.more(g.more.length))}<span class="c"> · ${this.escapeHtml(s.moreWhy)}</span>
                </button>
                ${moreOpen ? `<div class="house-more-list">
                    ${g.more.slice(0, moreLimit).map(h => this.renderHouseRowHtml(h, true)).join('')}
                    ${g.more.length > moreLimit ? this.loadMoreHtml(`${g.townKey}\u0000more`, g.more.length - moreLimit) : ''}
                </div>` : ''}
            </div>` : '';
        return `
            <section class="house-town${closed ? ' is-closed' : ''}" data-town="${this.escapeHtml(g.townKey)}">
                <div class="house-town-hrow">
                    <button type="button" class="house-town-h" aria-expanded="${!closed}">
                        <span class="t">${this.escapeHtml(g.town)}</span>
                        <span class="c"><span class="c-full">${this.escapeHtml(meta)}</span><span class="c-short">${this.escapeHtml(searching ? meta : short)}</span></span>
                        <span class="tw" aria-hidden="true">${closed ? '▸' : '▾'}</span>
                    </button>
                    ${onMap ? `<button type="button" class="house-town-map" aria-label="${this.escapeHtml(s.townOnMapAria(g.town))}" title="${this.escapeHtml(s.townOnMapAria(g.town))}">${this.escapeHtml(s.page.onMap)}</button>` : ''}
                    ${pic ? `<button type="button" class="house-town-gal" aria-label="${this.escapeHtml(s.gallery.townAria(g.town))}" title="${this.escapeHtml(s.gallery.townAria(g.town))}">${this.escapeHtml(s.gallery.action)}</button>` : ''}
                    ${((work) => work || pic ? `<button type="button" class="house-more-btn house-town-more${work ? '' : ' house-town-more--narrow'}" aria-haspopup="menu" aria-expanded="false" aria-label="${this.escapeHtml(s.rowMenu(g.town))}">⋯</button>` : '')(this.houseTownWorkItems(g.townKey, null, inView, walkN).length > 0)}
                </div>
                ${closed ? '' : `<div class="house-town-list">${rows}${rest > 0 ? this.loadMoreHtml(g.townKey, rest) : ''}</div>${more}`}
            </section>`;
    },

    loadMoreHtml(key: string, rest: number): string {
        return `<button type="button" class="houses-load-more" data-key="${this.escapeHtml(key)}">${this.escapeHtml(strings.houses.loadMore(rest))}</button>`;
    },

    /** "Show more": the next batch of rows of that town (or of its More houses). */
    loadMoreHouses(btn: HTMLElement): void {
        if (!state) return;
        const key = btn.dataset.key ?? '';
        state.shown.set(key, (state.shown.get(key) ?? HOUSES_BATCH) + HOUSES_BATCH);
        const list = document.getElementById('houses-list');
        const top = list?.closest('.modal-content')?.scrollTop ?? 0;
        this.renderHousesList();
        const content = document.getElementById('houses-list')?.closest('.modal-content');
        if (content) content.scrollTop = top;
    },

    /** The next batch comes by itself when "Show more" scrolls into view. */
    watchHousesLoadMore(list: HTMLElement): void {
        if (!state || typeof IntersectionObserver === 'undefined') return;
        const buttons = list.querySelectorAll<HTMLElement>('.houses-load-more');
        if (!buttons.length) return;
        const root = list.closest('.modal-content');
        state.observer = new IntersectionObserver((entries) => {
            const hit = entries.find(e => e.isIntersecting);
            if (hit) this.loadMoreHouses(hit.target as HTMLElement);
        }, { root, rootMargin: '200px' });
        buttons.forEach(b => state!.observer!.observe(b));
    },

    /** A row (with its detail when open); `simple`: a house below the threshold. */
    renderHouseRowHtml(h: TreeHouse, simple = false): string {
        if (!state) return '';
        const s = strings.houses;
        const open = state.open.has(h.id);
        const data = DataManager.getData();
        const former = houseFormerNumbers(h, h.numbers);
        const fromResearch = h.numbers.some(n => n.source === 'research');
        const was = former.length
            ? ` <span class="was"${fromResearch ? ` title="${this.escapeHtml(s.probablySame)}"` : ''}>${this.escapeHtml(s.was(former.join(', ')))}</span>` : '';
        const name = h.name ? `<span class="hn">${this.escapeHtml(h.name)}</span>` : '';
        const detailId = `house-detail-${this.housesDomId(h.id)}`;
        const chev = `<button type="button" class="house-chev" aria-expanded="${open}" aria-controls="${detailId}" aria-label="${this.escapeHtml(houseTitle(h))}">${open ? '▾' : '▸'}</button>`;
        const look = this.houseLookImageHtml(h);
        const pic = state.pics ? this.housePicHtml(h) : '';
        const num = `<b>${this.escapeHtml(houseLabel(h.text))}</b>`;
        // The symbols of the lists that highlight the house (spec 191 §6).
        const marks = houseAlertSymsHtml(h.id);
        const no = `<span class="house-no">${look || marks ? `<span class="house-no-n">${num}${look}${marks}</span>` : num}${was}${name}</span>`;
        // ⋯ on every row, a house below the threshold too (its page first; any house of the tree may be asked for, Milan 27 Nov 2026).
        const menu = `<button type="button" class="house-more-btn" aria-haspopup="menu" aria-label="${this.escapeHtml(s.rowMenu(houseTitle(h)))}">⋯</button>`;
        if (simple) {
            const first = h.personIds[0] ? data.persons[h.personIds[0]] : undefined;
            const line = [first ? shownName(first) : '', yearsText(h)].filter(Boolean).join(' · ');
            const fam = this.houseFamilyTagHtml(h, this.houseFamilyOf());
            // The house's state only when the research has it at work or done (spec 145 T31 §3.7): "not researched" and
            // "not known" stay in the detail, the folded list stays quiet.
            const row = this.houseShownRow(h);
            const side = row && row.state !== 'none' ? this.renderHouseStateSlot(h) : '';
            return `
                <div class="house-row house-simple${open ? ' open' : ''}${side ? ' has-side' : ''}" data-house="${this.escapeHtml(h.id)}">
                    ${chev}${pic}${no}<span class="house-main"><span class="l1">${this.escapeHtml(line)}${fam}</span></span>${side ? `<span class="house-side">${side}</span>` : ''}${menu}
                </div>${open ? this.renderHouseDetailHtml(h, detailId) : ''}`;
        }
        const query = foldSearch(state.filter.query.trim());
        const seq = h.surnames.map(n => {
            const text = this.escapeHtml(n);
            return query && query.split(/\s+/).some(w => w && foldSearch(n).includes(w)) ? `<mark>${text}</mark>` : text;
        }).join(' <span class="ar">→</span> ');
        const married = h.marriedIn.map(m => {
            const p = data.persons[m.personId];
            if (!p) return '';
            return `<span class="house-tag">${this.escapeHtml(m.sex === 'f' ? s.marriedInF : s.marriedInM)} <span class="nm">${this.escapeHtml(shownName(p))}</span></span>`;
        }).filter(Boolean);
        const side = this.renderHouseStateSlot(h);
        const fam = this.houseFamilyTagHtml(h, this.houseFamilyOf());
        return `
            <div class="house-row${open ? ' open' : ''}${side ? ' has-side' : ''}" data-house="${this.escapeHtml(h.id)}">
                ${chev}${pic}${no}
                <span class="house-main">
                    <span class="l1"><span class="per">${this.escapeHtml(yearsText(h))}</span> <span class="seq">${seq}</span></span>
                    <span class="l2"><span class="l2-n">${this.escapeHtml(`${s.persons(h.persons)} · ${s.generations(h.generations)}`)}</span>${fam}${married.join('')}</span>
                </span>
                ${side ? `<span class="house-side">${side}</span>` : ''}
                ${menu}
            </div>${open ? this.renderHouseDetailHtml(h, detailId) : ''}`;
    },

    /**
     * The houses' automatic portraits (spec 145 T14 §3, D2), after the research's houses were read: each house whose
     * stored picture should make its portrait goes to the background queue (one at a time, at most 5 a minute).
     * Never where the tree cannot change, in a window of its own; on a device the picture comes through its gateway (spec 157 K3.4).
     */
    queueAutoPortraits(): void {
        const b = this.houseResearchBridge();
        if (!b || !houseFeature(b.features, 'house.picture') || DataManager.housesReadOnly()) return;
        const queue = (houses: readonly TreeHouse[]): void => {
            const data = DataManager.getData();
            for (const h of houses) {
                const pic = housePicture(b.features, this.houseResearchRow(h));
                if (!pic || autoPortraitFailed.has(`${b.base}|${pic.sha}`)) continue;
                if (!autoPortraitNeed(data.houses?.[h.id], { picture: pic }, true)) continue;
                autoPortraits.add(`${h.id}|${pic.sha}`, () => this.makeAutoPortrait(h.id, pic.sha));
            }
        };
        const data = DataManager.getData();
        if (Object.keys(data.persons).length < HOUSES_IN_PARTS_FROM) return queue(treeHousesOf(data));
        // Thousands of people: looked through in parts (each house is checked again before its portrait is made).
        const treeId = DataManager.getCurrentTreeId();
        void runInParts(collectHousesSteps(data)).then(houses => { if (DataManager.getCurrentTreeId() === treeId) queue(houses); });
    },

    /**
     * One automatic portrait: the stored picture from the bridge (its 512 px preview when the browser cannot read
     * the file), its centre square as the portrait (JPEG up to 1200 px, spec 145 T30), its author, licence and page from the house's look; written without an undo step and
     * checked again just before (a person may have chosen one meanwhile). A picture that did not come is not asked
     * again in this session.
     */
    async makeAutoPortrait(id: HouseId, sha: string): Promise<void> {
        const b = this.houseResearchBridge();
        if (!b) return;
        const fresh = (): { house: TreeHouse; pic: HousePicture } | null => {
            const house = treeHouses().find(h => h.id === id);
            const pic = house ? housePicture(b.features, this.houseResearchRow(house)) : undefined;
            if (!house || !pic || pic.sha !== sha || DataManager.housesReadOnly()) return null;
            // One chosen by a person on another device goes first (spec 145 T38, B3).
            if (this.housePortraitRow(house)) return null;
            return autoPortraitNeed(DataManager.getData().houses?.[id], { picture: pic }, true) ? { house, pic } : null;
        };
        const first = fresh();
        if (!first) return;
        const failed = `${b.base}|${sha}`;
        // The stored picture itself (a portrait up to 1200 px, spec 145 T30); one the browser cannot read (HEIC…)
        // or that did not come: its 512 px preview, as before.
        const cut = async (blob: Blob): Promise<{ crop: PortraitCrop; portrait: string } | null> => {
            try {
                const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
                const crop = defaultPortraitCrop(bmp.width, bmp.height);
                bmp.close();
                return { crop, portrait: await compressPhoto(new File([blob], 'house.jpg', { type: blob.type || 'image/jpeg' }), { house: true }) };
            } catch {
                return null;
            }
        };
        const file = await fetchPicture(fileUrl(b.base, sha), false);
        let made = file ? await cut(file) : null;
        if (!made) {
            const thumb = await fetchThumb(b.base, sha, 512);
            made = thumb.ok ? await cut(thumb.value) : null;
        }
        if (!made) { autoPortraitFailed.add(failed); return; }
        const { crop, portrait } = made;
        const key = this.houseResearchRow(first.house)?.key ?? id;
        const detail = await fetchHouse(b.base, key);
        const im = detail.ok ? detail.house.look?.images.find(i => i.sha?.toLowerCase() === sha.toLowerCase()) : undefined;
        // A version of the research is being loaded over the tree: written after it, into what is there then.
        await treeWritesFree();
        const now = fresh();
        if (!now) return;
        const { photo: _photo, portraitOff: _off, ...user } = DataManager.getData().houses?.[id] ?? {};
        const written = DataManager.setHouseUserDataQuiet(id, {
            ...user,
            portrait,
            portraitSource: { ...autoPortraitSource({ ...now.pic, sha }, im), ...crop },
        }, strings.houses.portrait.autoLog(houseTitle(now.house)));
        if (written) this.housePortraitAutoCame(id);
    },

    /**
     * A17: a small house beside the number. With `house.picture` (spec 145 T14 §7) only for a house without a
     * portrait in the tree whose research keeps a photo of it (`summary.picture`: the portrait removed, the tree
     * read-only, the automatic one not made yet) and whose picture cannot be shown in its place (spec 145 T38), "Photo of the house in the research"; an older research by
     * `summary.lookImage` as before; none known: nothing.
     */
    houseLookImageHtml(h: TreeHouse): string {
        const b = this.houseResearchBridge();
        if (!b || !(houseFeature(b.features, 'house.lookImage') || houseFeature(b.features, 'house.picture'))) return '';
        // The research's list: read by the list's drawing (renderHousesList, redrawHouseRow), once, not for each row.
        if (!houseLookLamp(b.features, this.houseResearchRow(h), this.housesShownOf()(h))) return '';
        const label = this.escapeHtml(houseFeature(b.features, 'house.picture') ? strings.houses.portrait.housePhoto : strings.houses.lookImage);
        return `<span class="house-look-img" role="img" aria-label="${label}" title="${label}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">`
            + '<path d="M2.5 7.5 8 3l5.5 4.5M4 6.5V13h8V6.5M6.75 13V9.75h2.5V13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
    },

    /**
     * A house's portrait changed (saved, removed, made by itself): its row drawn again, the whole list when the
     * column of portraits comes or goes (§7). The focus stays where it is (the house page, a dialog, the queue).
     */
    housesListPortraitChanged(id: HouseId): void {
        // An open house gallery adds or drops the house's tile (spec 145 T29 §9).
        this.housesGalleryPortraitChanged(id);
        if (!state) return;
        // A first portrait, or one removed (perhaps the last of the list): the list decides its column again; so does
        // a town's "Gallery" (spec 145 T29 §3) that comes or goes.
        const shownOf = this.housesShownOf();
        const house = state.byId.get(id);
        const townKey = house?.townKey;
        const townPic = !!townKey && state.houses.some(h => h.townKey === townKey && !!shownOf(h)?.portrait);
        const drawn = !!townKey && !!document.querySelector(`#houses-list .house-town[data-town="${CSS.escape(townKey)}"] .house-town-gal`);
        const townShown = !!townKey && !!document.querySelector(`#houses-list .house-town[data-town="${CSS.escape(townKey)}"]`);
        if (!!(house ? shownOf(house) : DataManager.getData().houses?.[id])?.portrait !== state.pics || (townShown && townPic !== drawn)) {
            const content = document.getElementById('houses-list')?.closest('.modal-content');
            const top = content?.scrollTop ?? 0;
            this.renderHousesList();
            if (content) content.scrollTop = top;
            return;
        }
        this.redrawHouseRow(id, false);
    },

    /**
     * The row's picture (spec 145 T14 §7) in the list's column of portraits: the house's portrait (or the research's
     * picture until it has one, T38), else an empty place keeping the column. Not a control of its own: a click on it is a click on the row.
     */
    housePicHtml(h: TreeHouse): string {
        const src = this.housesShownOf()(h)?.portrait;
        if (!src) return '<span class="house-pic" aria-hidden="true"></span>';
        const label = this.escapeHtml(strings.houses.portrait.thumb);
        return `<span class="house-pic" title="${label}"><img ${imgSrcAttr(src)} alt="${label}" loading="lazy" decoding="async"></span>`;
    },

    housesDomId(id: HouseId): string {
        return foldSearch(id).replace(/[^a-z0-9]+/g, '-');
    },

    /** The detail of an open row: the interesting facts, then the people by year. */
    renderHouseDetailHtml(h: TreeHouse, domId: string): string {
        if (!state) return '';
        const s = strings.houses;
        const data = DataManager.getData();
        const facts = houseInteresting(h).map(it => it.kind === 'family' ? s.family(it.years)
            : it.kind === 'numbers' ? s.numbers(it.count) : s.oldest(it.year)).join(' · ');
        const line = facts ? facts.charAt(0).toLocaleUpperCase(getCurrentLanguage()) + facts.slice(1) : '';
        const groups = this.houseRecordGroups(h);
        const all = state.allRecords.has(h.id);
        const shown = all ? groups : groups.slice(0, HOUSE_DETAIL_ROWS);
        const rows = shown.map(g => {
            const names = g.persons.map(pid => {
                const p = data.persons[pid];
                return p ? `<button type="button" class="p" data-person-id="${this.escapeHtml(pid)}" title="${this.escapeHtml(s.showInTree)}">${this.escapeHtml(shownName(p))}</button>` : '';
            }).filter(Boolean);
            return `<div class="house-person"><span class="y">${g.year ?? '—'}</span><span class="e">${this.escapeHtml(g.label)}</span><span class="ps">${this.joinNamesHtml(names)}</span></div>`;
        }).join('');
        const rest = groups.length - shown.length;
        return `
            <div class="house-detail" id="${domId}" data-house="${this.escapeHtml(h.id)}">
                ${line ? `<p class="house-facts">${this.escapeHtml(line)}</p>` : ''}
                <div class="house-people">${rows}</div>
                ${rest > 0 ? `<button type="button" class="house-more-records">${this.escapeHtml(s.moreRecords(rest))}</button>` : ''}
                ${this.renderHouseResearchDetail(h)}
                <button type="button" class="house-page-link">${this.escapeHtml(s.page.open)}</button>
            </div>`;
    },

    joinNamesHtml(names: string[]): string {
        if (names.length <= 1) return names[0] ?? '';
        const lang = getCurrentLanguage();
        const and = joinAnd(lang, ['\u0001', '\u0002']).replace('\u0001', '').replace('\u0002', '');
        return `${names.slice(0, -1).join(', ')}${this.escapeHtml(and)}${names[names.length - 1]}`;
    },

    /** The house's records as rows: one per fact (a wedding with both partners), by year. */
    houseRecordGroups(h: TreeHouse): { year?: number; label: string; persons: PersonId[] }[] {
        const data = DataManager.getData();
        const s = strings.houses;
        const married = new Map(h.marriedIn.map(m => [m.personId, m.sex]));
        const groups = new Map<string, { year?: number; label: string; persons: PersonId[] }>();
        for (const f of houseFacts(h)) {
            const g = groups.get(f.factRef);
            if (g) {
                if (!g.persons.includes(f.personId)) g.persons.push(f.personId);
                continue;
            }
            groups.set(f.factRef, { year: f.year, label: '', persons: [f.personId] });
        }
        for (const [ref, g] of groups) {
            const fact = houseFacts(h).find(f => f.factRef === ref)!;
            g.label = this.houseFactLabel(fact, data);
            if (fact.kind === 'marriage') {
                const inPerson = g.persons.find(p => married.has(p));
                if (inPerson) g.label += ` · ${married.get(inPerson) === 'f' ? s.marriedInF : s.marriedInM}`;
            }
        }
        return [...groups.values()];
    },

    /** What a record is: born, died, marriage, census, residence or the event's own name. */
    houseFactLabel(f: HouseFact, data: StromData): string {
        const ev = strings.houses.ev;
        const p = data.persons[f.personId];
        const fem = femaleOf(p);
        if (f.kind === 'birth') return fem ? ev.bornF : ev.bornM;
        if (f.kind === 'death') return fem ? ev.diedF : ev.diedM;
        if (f.kind === 'marriage') return ev.marriage;
        if (f.kind === 'census') return ev.census;
        if (f.kind === 'residence') return ev.residence;
        const [kind, id] = [f.factRef.slice(0, f.factRef.indexOf(':')), f.factRef.slice(f.factRef.indexOf(':') + 1)];
        if (kind === 'event') {
            const e = p?.events?.find(x => x.id === id);
            if (e) return eventTypeLabel(e);
        }
        if (kind === 'coupleEvent') {
            for (const u of Object.values(data.partnerships)) {
                const e = u.events?.find(x => x.id === id);
                if (e) return coupleEventLabel(e);
            }
        }
        return ev.event;
    },

    /** Draw one row again (opened, closed, all its records) without the rest of the list. */
    redrawHouseRow(id: HouseId, focus = true): void {
        if (!state) return;
        const h = state.byId.get(id);
        const row = document.querySelector<HTMLElement>(`#houses-modal .house-row[data-house="${CSS.escape(id)}"]`);
        if (!h || !row) return;
        const detail = row.nextElementSibling?.classList.contains('house-detail') ? row.nextElementSibling : null;
        const tmp = document.createElement('div');
        this.houseStatesSync();
        tmp.innerHTML = this.renderHouseRowHtml(h, row.classList.contains('house-simple'));
        detail?.remove();
        row.replaceWith(...tmp.childNodes);
        if (focus) document.querySelector<HTMLElement>(`#houses-modal .house-row[data-house="${CSS.escape(id)}"] .house-chev`)?.focus({ preventScroll: true });
    },

    // ==================== MENUS ====================

    /**
     * A row's ⋯ (Milan 27 Nov 2026; spec 145 T31 §3.3): the house's page and the map first (every house, read-only
     * too), the house's main action, its other research actions, material and one's own research, then the tree's
     * own changes (merge, split).
     */
    openHouseRowMenu(btn: HTMLElement, h: TreeHouse): void {
        const s = strings.houses;
        // View mode (spec 153 §6): the house page only.
        if (DataManager.isBrowse()) {
            this.openHousesMenu(btn, s.rowMenu(houseTitle(h)), [[{ key: 'page', label: s.pageItem, run: () => this.openHouse(h.id, MODAL_ID) }]]);
            return;
        }
        const go: HouseMenuItem[] = [
            { key: 'page', label: s.pageItem, run: () => this.openHouse(h.id, MODAL_ID) },
            ...(this.houseOnMapPossible(h, this.housePageResearch(h))
                ? [{ key: 'map', label: s.page.onMap, run: () => this.showHouseOnMap(h, this.housePageResearch(h)) }] : []),
            ...houseListItems(this, h),
        ];
        const research = this.houseMenuResearchItems(h, btn);
        const tree: HouseMenuItem[] = DataManager.housesReadOnly() ? [] : [
            { key: 'merge', label: s.merge, run: () => this.showHouseMergeDialog(h.id) },
            ...(this.houseSplitCandidates(h).length ? [{ key: 'split', label: s.split, run: () => this.showHouseSplitDialog(h.id) }] : []),
        ];
        this.openHousesMenu(btn, s.rowMenu(houseTitle(h)), [go, research.main, research.sub, research.own, tree]);
    },

    /**
     * The town's houses without a portrait in the tree (spec 145 T15), every one of them (not only those the filter
     * shows): from the open Houses window's houses, else collected (one action: a click, not a drawing of the list).
     */
    houseTownWithoutPortrait(townKey: string): TreeHouse[] {
        const data = DataManager.getData();
        return (state?.houses ?? treeHousesOf(data)).filter(h => h.townKey === townKey && !data.houses?.[h.id]?.portrait);
    },

    /**
     * The research of a house as far as it is here (the list's cache, a house read before): nothing is asked for, so a
     * drawing of the list and the walk's count read no house (spec 145 T28 §4).
     */
    houseWalkResearchOf(): (house: TreeHouse) => HouseResearch | null {
        const b = this.houseResearchBridge();
        const cache = b ? houseCache(b.base) : null;
        return (h) => {
            // A gift's app file (1220): the results it carries.
            if (!b) return giftFileHouseResearch(h.id);
            const row = this.houseResearchRow(h);
            return (row && cache?.get(row.key)) || this.houseResearchRead(h);
        };
    },

    /** The Houses window's sort as the list uses it (none open, or "Researched" without the research: by number). */
    housesWindowSort(): HousesSort {
        const doneOf = this.houseDoneOf();
        return state ? (doneOf || state.sort !== 'researched' ? state.sort : 'number') : 'number';
    },

    /**
     * The houses "Go through the town's houses" visits (spec 145 T28 §4): every house of the town with a point and
     * without a portrait or with the view from above alone, in the list's order (the window's sort), the houses below
     * the threshold after; only the houses of the view and the chips (spec 145 T31 §2.1).
     */
    houseWalkHouses(townKey: string): TreeHouse[] {
        const doneOf = this.houseDoneOf() ?? undefined;
        const sort = this.housesWindowSort();
        return houseWalkHouses(this.houseTownInView(townKey), DataManager.getData(), this.houseWalkResearchOf(), sort, doneOf);
    },

    /** The window's view and chips as the actions take them (spec 145 T31 §2.1): never its search. */
    housesActionFilter(): Pick<HousesFilter, 'inView' | 'onlyHistory' | 'researched' | 'family'> {
        if (!state) return { onlyHistory: false };
        const inView = windowInView(state);
        return {
            onlyHistory: state.filter.onlyHistory,
            ...(state.filter.researched ? { researched: true } : {}),
            ...(state.filter.family ? { family: true } : {}),
            ...(inView ? { inView } : {}),
        };
    },

    /**
     * A town's houses its ⋯ takes (spec 145 T31 §2.1): those of the view that pass the chips ("With history",
     * "Researched"), not the search; every house of the town without the window. Reads only the window's houses.
     */
    houseTownInView(townKey: string): TreeHouse[] {
        if (!state) return this.houseTownAll(townKey);
        return housesActionScope(state.houses, this.housesActionFilter(), this.houseDoneOf(), townKey, this.houseFamilyOf());
    },

    /** Every house of the view the bar's ⋯ takes (spec 145 T31 §2.1): the view and the chips across the towns, not the search. */
    housesShownInView(): TreeHouse[] {
        if (!state) return [];
        return housesActionScope(state.houses, this.housesActionFilter(), this.houseDoneOf(), undefined, this.houseFamilyOf());
    },

    /** The houses of a scope of an action over many houses. */
    housesOfScope(scope: HousesManyScope): TreeHouse[] {
        return 'townKey' in scope ? this.houseTownInView(scope.townKey) : this.housesShownInView();
    },

    /** The scope's name after a dialog's title: the town, or the view ("Ancestors' houses: Kvido Ostružník", "All houses"). */
    housesScopeName(scope: HousesManyScope): string {
        if ('townKey' in scope) return this.houseTownName(scope.townKey);
        if (!state) return strings.houses.view.all;
        if (state.list) return strings.houses.view.list(state.list.name);
        return housesViewNames(state.view, this.housesHomeName(), state.lines)?.option ?? strings.houses.view.all;
    },

    /**
     * How many of the houses an action takes (`main` of housesByThreshold) need it (spec 145 T31 §2.2): the research of
     * those not researched (spec 208 K7.1; those of `extra`, below the threshold, too: a view never counts fewer than a part
     * of it, and the dialog says how many of them lie below), the location of those without a point, a story of those researched without one, a portrait of
     * those without one. Only what the research can do is counted.
     */
    housesManyCounts(main: readonly TreeHouse[], extra: readonly TreeHouse[] = []): HousesManyCounts {
        const out: HousesManyCounts = { request: 0, locate: 0, story: 0, find: 0, family: 0, extend: 0 };
        const b = this.houseResearchBridge();
        if (!b) return out;
        const data = DataManager.getData();
        if (houseManyFeature(b.features, 'request')) out.request = this.housesUnresearched([...main, ...extra]);
        if (houseManyFeature(b.features, 'locate')) out.locate = main.filter(h => !this.houseLocated(h)).length;
        if (houseManyFeature(b.features, 'story')) {
            out.story = main.filter(h => {
                const row = this.houseResearchRow(h);
                return this.houseDone(h) && !row?.storyState?.status;
            }).length;
        }
        if (houseFeature(b.features, 'house.findPicture')) out.find = main.filter(h => !data.houses?.[h.id]?.portrait).length;
        // spec 145 T34 §4: as one house's ⋯ offers it (a house whose result is not read counts: the research answers).
        if (houseManyFeature(b.features, 'family')) out.family = main.filter(h => this.houseFamilyFindOffered(h)).length;
        // spec 145 T35 §6: researched houses, but not one whose window (when read) has nothing further or is being extended.
        if (houseManyFeature(b.features, 'extend') && researchBridgeMark('house-extend') !== 'none') {
            out.extend = main.filter(h => {
                if (!this.houseDone(h)) return false;
                const research = this.housePageResearch(h, false);
                if (!research) return true;
                const win = houseWindow(b.features, research);
                return !!win && !win.extending && (win.past === 'more' || win.future === 'more');
            }).length;
        }
        return out;
    },

    /**
     * How many of the houses the research would make a task of the history for (spec 208 K7.1): each house of the
     * research once; 0 until its list of houses is read (which of them are researched is not known).
     */
    housesUnresearched(houses: readonly TreeHouse[]): number {
        if (!this.houseStatesRead()) return 0;
        const b = this.houseResearchBridge();
        const said = historyAsked && historyAsked.base === b?.base ? historyAsked : null;
        const seen = new Set<string>();
        for (const h of houses) {
            const missing = this.houseHistoryMissing(h);
            const row = this.houseResearchRow(h);
            // A house of the tree alone: one the research would leave out (its town no place there) does not count.
            const ref = row ? null : this.houseRequestKey(h);
            if (!row && (!ref || said?.out.has(ref))) continue;
            if (missing ?? (!!row && !!said?.make.has(row.id ?? row.key))) seen.add(row?.key ?? h.id);
        }
        return seen.size;
    },

    /** Whether the research would make a task of a house's history; null: a task of it is alive, its row says not which. */
    houseHistoryMissing(h: TreeHouse): boolean | null {
        if (this.houseResearchUnknown(h)) return false;
        const row = this.houseResearchRow(h);
        // Only a detail read already (no reading for a count); its window is there once the history is researched.
        const researched = !!row && !!houseWindow(this.houseResearchBridge()?.features, this.housePageResearch(h, false));
        return houseHistoryMissing(row, researched, this.houseResearchBridge()?.features);
    },

    /**
     * Asks the research's preview (nothing written) of the houses its list does not tell: which of those with a task alive
     * it would still make a task of the history for, and which of the tree's houses it has no row of it would leave out.
     * Each once for a head of its list; the button is drawn again. The last answer counts until the new one comes; a
     * refused one: none of those with a task, every one without a row.
     */
    async askHistoryOfUnsure(houses: readonly TreeHouse[]): Promise<void> {
        const b = this.houseResearchBridge();
        if (!b || !this.houseStatesRead() || !houseManyFeature(b.features, 'request')) return;
        const rev = this.houseStatesRev();
        const had = historyAsked?.base === b.base ? historyAsked : null;
        if (had?.asking) return;
        const same = had?.rev === rev ? had : null;
        const list = [...new Set(houses.flatMap(h => {
            const row = this.houseResearchRow(h);
            const missing = this.houseHistoryMissing(h);
            const ref = row ? (missing === null ? row.id ?? row.key : null) : missing ? this.houseRequestKey(h) : null;
            return ref && !same?.asked.has(ref) ? [ref] : [];
        }))].sort();
        if (!list.length) return;
        const mine = { base: b.base, rev, asked: new Set([...(same?.asked ?? []), ...list]), make: had?.make ?? new Set<string>(), out: had?.out ?? new Set<string>(), asking: true };
        historyAsked = mine;
        const res = await requestHousesMany(b.base, 'request', list, b.features, { preview: true });
        mine.make = new Set([...(same?.make ?? []), ...(res.ok ? res.houses : [])]);
        mine.out = new Set([...(same?.out ?? []), ...(res.ok ? res.skipped.map(s => s.house) : [])]);
        mine.asking = false;
        if (historyAsked === mine && state) this.renderHousesUnresearched(this.housesShownInView());
    },

    /** The second line of the action over the houses shown: the view and its towns, or "regardless of the search". */
    housesShownNote(houses: readonly TreeHouse[]): string {
        const N = strings.houses.many.shown;
        const view = this.housesScopeName({ shown: true });
        return state?.filter.query.trim() ? N.noteSearch(view) : N.note(view, new Set(houses.map(h => h.townKey)).size);
    },

    /**
     * A town's ⋯ (spec 145 T15, T18, T28 §4), in a tree that can be changed: first "Go through the town's houses (N)"
     * (with or without a research, no mark: it stays in the app); with a research that can, each only with its
     * feature: "Look up house locations", "Research the town's houses…", "Write stories about the houses" (the
     * view's houses of the town at once, a dialog from the research's preview first) and "Look up portraits" of its
     * houses without one (all the agent's work through the bridge: the AI badge alone). The person's manual tasks of
     * panorama snapshots are gone (spec 145 T28 §5): saving a portrait closes an open one. `inView`: the town's houses
     * of the view when known (houseTownInView), `walkN`: the walk's count when known.
     */
    houseTownMenuItems(townKey: string, opener?: HTMLElement | null, inView?: readonly TreeHouse[], walkN?: number): HouseMenuItem[] {
        // On a phone the town's "Gallery" has no room at its heading (spec 145 T29 §3, B05): the ⋯'s first item, in a
        // tree that cannot be changed too.
        const data = DataManager.getData();
        const gallery: HouseMenuItem[] = isMobile()
            && this.houseTownAll(townKey).some((shownOf => h => !!shownOf(h)?.portrait)(this.housesShownOf()))
            ? [{ key: 'gallery', label: strings.houses.gallery.title, run: () => this.openHousesGallery({ town: townKey, parent: MODAL_ID }) }]
            : [];
        return [...gallery, ...this.houseTownWorkItems(townKey, opener, inView, walkN)];
    },

    /**
     * A town's ⋯ without the phone's "Gallery": what can be done with the view's houses of the town (spec 145 T31
     * §2.2), each research action with its count (none offered at 0); nothing in a tree that cannot change.
     */
    houseTownWorkItems(townKey: string, opener?: HTMLElement | null, inView?: readonly TreeHouse[], walkN?: number): HouseMenuItem[] {
        if (DataManager.housesReadOnly() || DataManager.isBrowse()) return [];
        const n = walkN ?? this.houseWalkHouses(townKey).length;
        const PT = strings.houses.portrait;
        const walk: HouseMenuItem[] = n ? [{
            key: 'walk', label: PT.walkMenu(n), title: PT.walkTip(this.houseTownName(townKey), n),
            run: () => this.openHouseWalk(townKey, opener),
        }] : [];
        const b = this.houseResearchBridge();
        if (!b) return [...walk, ...this.houseTownOffItems(townKey, inView)];
        const find = houseFeature(b.features, 'house.findPicture');
        const many = HOUSE_MANY_ORDER.filter(k => houseManyFeature(b.features, k));
        if (!find && !many.length) return walk;
        const M = strings.houses.many;
        const { main, extra } = housesByThreshold(inView ?? this.houseTownInView(townKey));
        const counts = this.housesManyCounts(main, extra);
        const scope: HousesManyScope = { townKey };
        // "only the ancestors' houses in the town": the history's second line, not for "All houses".
        const names = state ? housesViewNames(state.view, this.housesHomeName(), state.lines) : null;
        const label = { locate: M.locateN, request: M.unresearchedN, story: M.storyN, family: M.familyN, extend: M.extendN } as const;
        const items: HouseMenuItem[] = [...walk, ...many.filter(kind => counts[kind] > 0).map(kind => ({
            key: `many-${kind}`, label: '', html: researchBridgeActionLabel(label[kind](counts[kind]), HOUSE_MANY_MARK[kind]),
            ...((kind === 'request' || kind === 'family' || kind === 'extend') && names ? { note: M.townNote(names.note) } : {}),
            run: () => { void this.askHousesMany(scope, kind, opener); },
        }))];
        if (!find || !counts.find) return items;
        return [
            ...items,
            { key: 'find', label: '', html: researchBridgeActionLabel(PT.findTownN(counts.find), 'house-picture'), run: () => { void this.askPortraitFindMany(scope, opener); } },
        ];
    },

    /**
     * The tree's research is there but off now (spec 172; spec 145 T31 §4): its actions over many houses stay in the
     * ⋯ menus, greyed. Not in view mode nor in a tree that cannot change (no action there at all).
     */
    housesResearchOff(): boolean {
        if (DataManager.housesReadOnly() || DataManager.isBrowse() || this.houseResearchBridge()) return false;
        return !!this.researchLiveBadgeState(DataManager.getCurrentTreeId() ?? '');
    },

    /** A greyed research action (the research off): its label and mark as when it runs, the title says why. */
    houseOffItem(key: string, html: string, note?: string): HouseMenuItem {
        return { key, label: '', html, title: strings.houses.researchOffWhy, off: true, ...(note ? { note } : {}), run: () => {} };
    },

    /**
     * A town's research actions with the research off (spec 145 T31 §4): greyed, with the counts the tree knows
     * itself (those without a point, without a portrait). Which house is researched waits for the research's states: its
     * research is without a count (spec 208 K7.1), "Write stories" is not offered.
     */
    houseTownOffItems(townKey: string, inView?: readonly TreeHouse[]): HouseMenuItem[] {
        if (!this.housesResearchOff()) return [];
        const { main } = housesByThreshold(inView ?? this.houseTownInView(townKey));
        if (!main.length) return [];
        const M = strings.houses.many;
        const data = DataManager.getData();
        const names = state ? housesViewNames(state.view, this.housesHomeName(), state.lines) : null;
        const noPoint = main.filter(h => !this.houseLocated(h)).length;
        const noPic = main.filter(h => !data.houses?.[h.id]?.portrait).length;
        return [
            ...(noPoint ? [this.houseOffItem('many-locate', researchBridgeActionLabel(M.locateN(noPoint), HOUSE_MANY_MARK.locate))] : []),
            this.houseOffItem('many-request', researchBridgeActionLabel(M.unresearched, HOUSE_MANY_MARK.request),
                names ? M.townNote(names.note) : undefined),
            ...(noPic ? [this.houseOffItem('find', researchBridgeActionLabel(strings.houses.portrait.findTownN(noPic), 'house-picture'))] : []),
        ];
    },

    /** The bar's actions with the research off (spec 145 T31 §4): the same four as when it runs, greyed. */
    housesBarOffItems(): HouseMenuItem[] {
        if (!state || !this.housesResearchOff()) return [];
        const houses = this.housesShownInView();
        const { main } = housesByThreshold(houses);
        if (!main.length) return [];
        const M = strings.houses.many;
        const data = DataManager.getData();
        return [
            this.houseOffItem('many-request', researchBridgeActionLabel(M.unresearched, HOUSE_MANY_MARK.request), this.housesShownNote(houses)),
            this.houseOffItem('many-locate', researchBridgeActionLabel(M.shown.locate, HOUSE_MANY_MARK.locate)),
            ...(main.some(h => !data.houses?.[h.id]?.portrait) ? [this.houseOffItem('find', researchBridgeActionLabel(M.shown.find, 'house-picture'))] : []),
            this.houseOffItem('many-story', researchBridgeActionLabel(M.shown.story, HOUSE_MANY_MARK.story)),
        ];
    },

    /**
     * The bar's ⋯ over every house of the view (spec 145 T31 §2.2): the same four actions as a town's ⋯; with "Research
     * the unresearched (N)…" a second line naming the view and its towns (or saying the search does not count).
     */
    housesBarItems(opener?: HTMLElement | null): HouseMenuItem[] {
        if (!state || DataManager.housesReadOnly() || DataManager.isBrowse()) return [];
        const b = this.houseResearchBridge();
        if (!b) return this.housesBarOffItems();
        const M = strings.houses.many;
        const houses = this.housesShownInView();
        if (!houses.length) return [];
        const { main, extra } = housesByThreshold(houses);
        const counts = this.housesManyCounts(main, extra);
        const scope: HousesManyScope = { shown: true };
        const items: HouseMenuItem[] = [];
        if (counts.request) {
            items.push({ key: 'many-request', label: '', html: researchBridgeActionLabel(M.unresearchedN(counts.request), HOUSE_MANY_MARK.request),
                note: this.housesShownNote(houses), run: () => { void this.askHousesMany(scope, 'request', opener); } });
        }
        if (houseManyFeature(b.features, 'locate') && main.length) {
            items.push({ key: 'many-locate', label: '', html: researchBridgeActionLabel(M.shown.locate, HOUSE_MANY_MARK.locate),
                run: () => { void this.askHousesMany(scope, 'locate', opener); } });
        }
        if (counts.find) {
            items.push({ key: 'find', label: '', html: researchBridgeActionLabel(M.shown.find, 'house-picture'),
                run: () => { void this.askPortraitFindMany(scope, opener); } });
        }
        if (houseManyFeature(b.features, 'story') && main.length) {
            items.push({ key: 'many-story', label: '', html: researchBridgeActionLabel(M.shown.story, HOUSE_MANY_MARK.story),
                run: () => { void this.askHousesMany(scope, 'story', opener); } });
        }
        // spec 145 T34 §4, T35 §6: the family outside the tree and the history one holder further, with their counts.
        for (const kind of ['family', 'extend'] as const) {
            if (!counts[kind]) continue;
            items.push({ key: `many-${kind}`, label: '', html: researchBridgeActionLabel((kind === 'family' ? M.familyN : M.extendN)(counts[kind]), HOUSE_MANY_MARK[kind]),
                run: () => { void this.askHousesMany(scope, kind, opener); } });
        }
        return items;
    },

    /**
     * The bar's ⋯ (spec 145 T31 §2.2, §4): only with a research that can do one of its actions (or the research off:
     * its items greyed), in a tree that can change, and with a house of the view; hidden otherwise.
     */
    renderHousesBarMore(any: boolean): void {
        const btn = document.getElementById('houses-bar-more');
        if (!btn) return;
        const can = any && !DataManager.housesReadOnly() && !DataManager.isBrowse();
        const b = can ? this.houseResearchBridge() : null;
        const on = !!b && (houseFeature(b.features, 'house.findPicture') || HOUSE_MANY_ORDER.some(k => houseManyFeature(b.features, k)));
        btn.hidden = !on && !(can && this.housesResearchOff()) && !(any && state && housesFilterChosen(this.housesShownFilter()) && this.housesSaveFilterItem());
    },

    /**
     * The bar's "Research the unresearched (N)…" (spec 208 K7.1) over the houses the view and the chips show (`houses`):
     * hidden with none to research, a research that cannot or a tree that cannot change; greyed with the reason, without
     * a count, while the research is off.
     */
    renderHousesUnresearched(houses: readonly TreeHouse[]): void {
        const btn = document.getElementById('houses-unresearched');
        if (!btn) return;
        const can = houses.length > 0 && !DataManager.housesReadOnly() && !DataManager.isBrowse();
        const off = can && this.housesResearchOff();
        if (can && !off) void this.askHistoryOfUnsure(houses);
        const b = can && !off ? this.houseResearchBridge() : null;
        const n = b && houseManyFeature(b.features, 'request') ? this.housesUnresearched(houses) : 0;
        btn.hidden = !off && !n;
        if (btn.hidden) return;
        const M = strings.houses.many;
        btn.innerHTML = researchBridgeActionLabel(off ? M.unresearched : M.unresearchedN(n), HOUSE_MANY_MARK.request);
        btn.title = off ? strings.houses.researchOffWhy : this.housesShownNote(houses);
        btn.classList.toggle('is-off', off);
        if (off) btn.setAttribute('aria-disabled', 'true');
        else btn.removeAttribute('aria-disabled');
    },

    /** The bar's ⋯ opened: its actions over the houses shown. */
    openHousesBarMenu(btn: HTMLElement): void {
        const save = this.housesSaveFilterItem(btn);
        this.openHousesMenu(btn, strings.houses.many.barMore, [this.housesBarItems(btn), save ? [save] : []]);
    },

    /** What the window shows, as "Save filter as a list…" reads it: only the chips that work now. */
    housesShownFilter(): HousesShown {
        const { filter: f, view, viewSet } = state!;
        return { filter: { ...f, researched: !!f.researched && !!this.houseDoneOf(), family: !!f.family && !!this.houseFamilyOf() }, view, viewSet };
    },

    /**
     * "Save filter as a list…", the last of the bar's ⋯ (spec 202 §7), with what the filter holds; a filter no rule gives
     * exactly: greyed, with the parts it is for. None with every house shown or where the lists cannot change.
     */
    housesSaveFilterItem(opener?: HTMLElement | null): HouseMenuItem | null {
        if (!state || DataManager.listsReadOnly() || DataManager.isBrowse()) return null;
        const shown = this.housesShownFilter();
        const lines = state.lines;
        const rule = housesFilterRule(DataManager.getLineageIndex(), shown, { line: id => lines.find(l => l.id === id)?.name || id });
        if (!rule) return null;
        const s = strings.houses, t = strings.lists.items;
        const label = (part: HousesFilterPart): string => {
            switch (part) {
                case 'line': case 'ancestors': return this.housesScopeName({ shown: true });
                case 'town': return state?.houses.find(h => h.townKey === shown.filter.town)?.ref.town ?? shown.filter.town ?? '';
                case 'history': return s.onlyHistory;
                case 'researched': return s.researchedOnly;
                case 'family': return s.familyOnly;
                case 'search': return t.filterNo.search;
            }
        };
        const labels = rule.parts.map(label);
        const item = { key: 'save-filter', label: t.saveFilter };
        if (!rule.ok) return { ...item, note: filterRefusal(rule.why, 'houses', labels), off: true, run: () => {} };
        return {
            ...item, note: labels.join(' · '),
            run: () => {
                opener?.focus({ preventScroll: true });
                this.showNewListOfFilter('houses', rule.root, s.title, labels, labels.join(', '));
            },
        };
    },

    /** A preview of houses at once refused or unanswered: its own words, else the refusal as a write's. */
    houseManyPreviewRefused(r: Extract<HouseManyResult, { ok: false }>): void {
        const text = houseManyPreviewError(r);
        if (text) this.showToast(text, 6000);
        else this.houseTasksRefused(r);
    },

    /** Every house of a town (not only those the filter shows), as houseTownWithoutPortrait collects them. */
    houseTownAll(townKey: string): TreeHouse[] {
        return (state?.houses ?? treeHouses()).filter(h => h.townKey === townKey);
    },

    /**
     * Many houses at once (spec 145 T18, T31 §2.3): the view's houses of a town or every one shown. The research's
     * preview first (`preview: true`, nothing written) of the houses over the threshold and, when the scope has houses
     * below it too, a second one with them at the same time: how many houses in how many towns get work, the sessions,
     * the time and, once measured, the price ("A big job" first from 20 sessions), the houses left out by their reason.
     * "On top of the queue" (the research, ticked unless a big job) and "Houses below the threshold too" (unticked;
     * the message then says the second preview's numbers). Nothing to do: a sentence, not an error. On a yes the same
     * houses without the preview.
     */
    async askHousesMany(scope: HousesManyScope, kind: HouseManyAsk, opener?: HTMLElement | null): Promise<void> {
        const b = this.houseResearchBridge();
        if (!b || !houseManyFeature(b.features, kind) || DataManager.housesReadOnly() || DataManager.isBrowse()) return;
        const { main, extra } = housesByThreshold(this.housesOfScope(scope));
        // Each house's reference for the research and its town (the towns a preview's houses lie in).
        const refTown = new Map<string, string>();
        const refsOf = (houses: readonly TreeHouse[]): string[] => {
            const out = new Set<string>();
            for (const h of houses) {
                const row = this.houseResearchRow(h);
                if (row?.id && !refTown.has(row.id)) refTown.set(row.id, h.townKey);
                for (const ref of this.houseTaskRefs([h]).refs) {
                    if (!refTown.has(ref)) refTown.set(ref, h.townKey);
                    out.add(ref);
                }
            }
            return [...out];
        };
        const refsMain = refsOf(main);
        const inMain = new Set(refsMain);
        const refsAll = extra.length ? [...refsMain, ...refsOf(extra).filter(r => !inMain.has(r))] : refsMain;
        if (!refsMain.length) return;
        const M = strings.houses.many;
        const shown = 'shown' in scope;
        // spec 145 T34 §4: the family's search with its follow-up (unticked: the hypotheses alone, no agent); T35 §6:
        // the way the history goes one holder further (into the past ticked; both ticked: both ways).
        let check = true;
        let dir: HouseExtendDir = 'past';
        // The latest change of the ways (an earlier preview's late answer must not enable the button again, 1221).
        let dirSeq = 0;
        const send = (refs: readonly string[], preview: boolean, top?: boolean): Promise<HouseManyResult> =>
            requestHousesMany(b.base, kind, refs, b.features, {
                preview, ...(top !== undefined ? { top } : {}),
                ...(kind === 'family' && !check ? { check: false } : {}), ...(kind === 'extend' ? { dir } : {}),
            });
        // Both previews at once: the second one's numbers are the checkbox's hint as soon as the dialog opens.
        const both = (): Promise<[HouseManyResult, HouseManyResult | null]> =>
            Promise.all([send(refsMain, true), refsAll.length > refsMain.length ? send(refsAll, true) : Promise.resolve(null)]);
        const got = opener?.isConnected
            ? await runBusy(opener, both, { label: strings.busy.generic, kind: 'write' })
            : await both();
        if (!got) return;
        const [preview0, previewAll] = got;
        if (!preview0.ok) { this.houseManyPreviewRefused(preview0); return; }
        type Ok = Extract<HouseManyResult, { ok: true }>;
        let preview: Ok = preview0;
        let all: Ok | null = previewAll?.ok ? previewAll : null;
        const count = (p: Ok): number => p.houses.length + p.alive.length;
        // The houses the dialog speaks of: for their research those it makes a task for (the button's count, spec 208
        // K7.1; those in the queue already have their own sentence), else every one it takes.
        const taken = (p: Ok): number => (kind === 'request' && p.houses.length) || count(p);
        const n = count(preview);
        const nAll = all ? count(all) : 0;
        if (!n && !nAll) {
            this.showToast(houseManyNoneText(kind, preview.skipped, shown), 6000);
            return;
        }
        // The follow-ups' time: the preview's, else (not said) the research's measure of one follow-up each.
        const perCheck = kind === 'family' ? houseStatus(this.researchStatusOf(b.researchId))?.estimate?.perFamilyCheck : undefined;
        const minutesOf = (p: Ok): number => p.estimate.minutes || (perCheck ? perCheck.minutes * p.tasks : 0);
        const usdOf = (p: Ok): string | null => p.estimate.usd !== undefined ? houseUsd(p.estimate.usd) : null;
        // The agent works (and is paid for): every kind but the family's search without its follow-up.
        const agent = (): boolean => kind !== 'family' || check;
        const big = (p: Ok): boolean => agent() && p.tasks >= HOUSES_BIG_TASKS;
        const messageOf = (p: Ok): string => {
            const k = taken(p);
            // A house the research names by its key: its town is the key's first part.
            const towns = new Set((k === p.houses.length ? p.houses : [...p.houses, ...p.alive]).map(r => refTown.get(r) ?? (r.includes('|') ? houseTownKey(r as HouseId) : '')).filter(Boolean)).size || 1;
            const dur = houseWorkDuration(minutesOf(p));
            // The button counts those below the threshold too: said while they are not taken.
            const below = kind === 'request' && all && p !== all ? Math.max(0, all.houses.length - p.houses.length) : 0;
            return [big(p) ? M.big(k, towns, p.tasks, dur, usdOf(p)) : '', M.body(kind, k, towns), below ? M.belowMore(below) : '', p.alive.length ? M.alive(p.alive.length) : '',
                kind === 'family' && p.links ? M.familyLinks(p.links) : '',
                kind === 'family' ? (check ? M.familyCheckOn : M.familyPlain) : '',
                agent() ? M.cost(p.tasks, dur, usdOf(p)) : '', kind === 'request' || !agent() ? '' : M.queueTop].filter(Boolean).join(' ');
        };
        const listOf = (p: Ok): { lead: string; items: string[]; after?: string } | null => {
            const items = houseManySkippedLines(p.skipped);
            if (!items.length) return null;
            return { lead: M.skippedLead, items, ...(p.skipped.some(x => x.reasonCode === 'house.unknown') ? { after: M.unknownAfter } : {}) };
        };
        // The confirm's label: with the AI badge while the agent works, plain for the family's hypotheses alone.
        const goHtml = (): string => agent() ? researchBridgeAgentLabel(M.go(kind)) : researchBridgeActionLabel(M.go(kind), 'house-family-find-plain');
        // Nothing to do over the threshold, something below it: the dialog starts with the houses below it.
        const startAll = !!all && (!n || (kind === 'request' && !preview.houses.length && all.houses.length > 0));
        const first = startAll ? all! : preview;
        const firstList = listOf(first);
        const checkboxes: { id: string; label: string; hint?: string; checked: boolean }[] = [];
        if (kind === 'request') {
            const heavy = big(first);
            checkboxes.push({ id: 'top', label: M.top, hint: heavy ? M.topBigHint : M.topHint, checked: !heavy });
        }
        if (kind === 'family') checkboxes.push({ id: 'check', label: M.familyCheck, hint: M.familyCheckHint, checked: true });
        if (kind === 'extend') {
            checkboxes.push({ id: 'past', label: M.past, hint: M.pastHint, checked: true },
                { id: 'future', label: M.future, hint: M.futureHint, checked: false });
        }
        if (all && extra.length) {
            checkboxes.push({
                id: 'below', label: M.below(extra.length),
                hint: M.belowHint(taken(all), all.tasks, houseWorkDuration(minutesOf(all)), usdOf(all)), checked: startAll,
            });
        }
        // The way of an extension by its two checkboxes (none: nothing to send).
        const dirOf = (c: Record<string, boolean>): HouseExtendDir | null =>
            c.past && c.future ? 'both' : c.past ? 'past' : c.future ? 'future' : null;
        const update = (below?: boolean) => {
            const p = all && (below ?? !!this.confirmChecks?.below) ? all : preview;
            return { message: messageOf(p), list: listOf(p), confirmHtml: goHtml(), disabled: count(p) === 0 };
        };
        const ok = await this.showConfirm(messageOf(first), M.title(M.verb(kind), this.housesScopeName(scope)), {
            confirmLabel: M.go(kind),
            confirmHtml: goHtml(),
            ...(firstList ? { list: firstList } : {}),
            ...(checkboxes.length ? { checkboxes } : {}),
            ...(all || kind === 'family' || kind === 'extend' ? {
                onCheck: (id: string, checked: boolean) => {
                    if (id === 'check') { check = checked; return update(); }
                    if (id === 'past' || id === 'future') {
                        const seq = ++dirSeq;
                        const d = dirOf(this.confirmChecks ?? {});
                        if (!d) return { disabled: true };
                        dir = d;
                        // The previews again for the new way (their numbers differ); a later change answers instead.
                        return both().then(([p, pa]) => {
                            if (seq !== dirSeq) return;
                            if (p.ok) { preview = p; all = pa?.ok ? pa : null; }
                            return update();
                        });
                    }
                    if (id === 'below') return update(checked);
                    return;
                },
            } : {}),
        });
        if (!ok) { if (opener?.isConnected) opener.focus({ preventScroll: true }); return; }
        const checks = this.confirmChecks ?? {};
        const refs = all && checks.below ? refsAll : refsMain;
        const top = kind === 'request' ? !!checks.top : undefined;
        if (kind === 'family') check = checks.check !== false;
        if (kind === 'extend') {
            const d = dirOf(checks);
            if (!d) return;
            dir = d;
        }
        const r = opener?.isConnected
            ? await runBusy(opener, () => send(refs, false, top), { label: strings.busy.sending, kind: 'write' })
            : await send(refs, false, top);
        if (!r) return;
        if (!r.ok) { this.houseTasksRefused(r); return; }
        if (kind === 'family') {
            // The search's result comes at once: the houses with a new "maybe family", their follow-ups in the queue.
            const found = new Set([...(r.found ?? []).map(f => f.house), ...r.houses, ...r.alive]).size;
            // Rows linked to people of the tree (spec 145 T36) are news too.
            this.showToast([r.links ? strings.houses.familyLinked(r.links) : '', r.found?.length ? M.toast(kind, found) : '',
                r.found?.length && r.made > 0 ? strings.houses.familyCheckToast : ''].filter(Boolean).join(' ') || M.familyNothing, 5000);
        } else {
            const done = r.houses.length + r.alive.length;
            this.showToast(done ? M.toast(kind, done) : M.none(kind, shown), 5000);
        }
        void this.loadHouseStates();
    },

    /**
     * "Look up house location" of one house (a house's ⋯ and its page's ⋯; drobnosti 18. 12.): the research looks up
     * where houses stand (`house.locate`, on a device as its gateway allows) and the house has no point yet, neither
     * the tree's nor the research's. Never where the tree cannot change, as the town's "Look up house locations".
     * Not while the house's research is queued or under way (it looks the location up itself), nor once the research
     * did not find it ("Set the location by hand…" in its place, spec 145 T31 §3.3, §3.5).
     */
    houseLocateOffered(house: TreeHouse): boolean {
        const b = this.houseResearchBridge();
        if (!b || !houseManyFeature(b.features, 'locate') || DataManager.housesReadOnly() || DataManager.isBrowse()) return false;
        const row = this.houseResearchRow(house);
        if (row?.state === 'queued' || row?.state === 'running' || houseLocateNotFound(row, b.features)) return false;
        return !this.houseLocated(house);
    },

    /**
     * "Set the location by hand…" is offered (spec 145 T31 §3.5): the research looked the location up and did not
     * find it, or knows it only roughly (1224), the house has no exact point yet, and the tree can change.
     */
    houseLocateHandOffered(house: TreeHouse): boolean {
        const b = this.houseResearchBridge();
        if (!b || DataManager.housesReadOnly() || DataManager.isBrowse()) return false;
        const point = this.housePointState(house);
        return point === 'rough' || (point === 'none' && houseLocateNotFound(this.houseResearchRow(house), b.features));
    },

    /**
     * "Set the location by hand…" (spec 145 T31 §3.5): the house's page on its map with the point being moved; the
     * point saved there (`POST /houses/confirm`) closes the research's task of it. `parent`: the dialog under the page.
     */
    houseLocateByHand(house: TreeHouse, parent?: string): void {
        if (DataManager.housesReadOnly() || DataManager.isBrowse()) return;
        requestHouseMapMove(house.id);
        this.openHouse(house.id, parent, { section: 'map' });
    },

    /** The house's ⋯ item of "Look up house location" (the agent's work through the bridge: the AI badge alone). */
    houseLocateMenuLabel(): string {
        return researchBridgeActionLabel(strings.houses.many.locateOne, HOUSE_MANY_MARK.locate);
    },

    /**
     * One house's location looked up (drobnosti 18. 12.), the town's flow with one house (`POST /houses/locate
     * {houses: [A…]}`): the research's preview first (nothing written) with its cost, a yes, then the task on top of
     * the queue. A house that needs nothing: the research's reason in a sentence (location known already, not found
     * before and nothing new since, its history's task looks it up too), not an error.
     */
    async askHouseLocate(house: TreeHouse, opener?: HTMLElement | null): Promise<void> {
        const b = this.houseResearchBridge();
        if (!b || !houseManyFeature(b.features, 'locate') || DataManager.housesReadOnly()) return;
        const { refs } = this.houseTaskRefs([house]);
        if (!refs.length) return;
        const M = strings.houses.many;
        const none = (skipped: readonly HouseTaskSkipped[]): string => M.locateOneNone(skipped[0] ? M.reason(skipped[0].reasonCode) : '');
        const preview = await houseManyAsk(b, 'locate', refs, opener, true);
        if (!preview) return;
        if (!preview.ok) { this.houseManyPreviewRefused(preview); return; }
        if (!preview.houses.length && !preview.alive.length) { this.showToast(none(preview.skipped), 6000); return; }
        const e = preview.estimate;
        const message = [preview.alive.length ? M.locateOneAlive : M.locateOneBody,
            M.cost(preview.tasks, houseWorkDuration(e.minutes), e.usd !== undefined ? houseUsd(e.usd) : null), M.queueTop].join(' ');
        const ok = await this.showConfirm(message, M.title(M.locateOne, houseTitle(house)), { confirmLabel: M.go('locate') });
        if (!ok) { if (opener?.isConnected) opener.focus({ preventScroll: true }); return; }
        const r = await houseManyAsk(b, 'locate', refs, opener, false);
        if (!r) return;
        if (!r.ok) { this.houseTasksRefused(r); return; }
        this.showToast(r.houses.length + r.alive.length ? M.locateOneToast : none(r.skipped), 5000);
        void this.loadHouseStates();
    },

    openHouseTownMenu(btn: HTMLElement, townKey: string): void {
        this.openHousesMenu(btn, strings.houses.rowMenu(this.houseTownName(townKey)), [this.houseTownMenuItems(townKey, btn)]);
    },

    /** A town's name as the list writes it (its houses' most common), the key without houses. */
    houseTownName(townKey: string): string {
        return (state?.houses ?? treeHouses()).find(h => h.townKey === townKey)?.ref.town ?? townKey;
    },

    /**
     * "Look up portraits" of the view's houses of a town or of every house shown (spec 145 T15, T31 §2.3): the houses
     * the scope takes (over the threshold; below it when there are none over it) without a portrait, how many and what
     * it takes (`estimate.perPicture`), then one task a house on top of the research's queue.
     */
    async askPortraitFindMany(scope: HousesManyScope, opener?: HTMLElement | null): Promise<void> {
        const b = this.houseResearchBridge();
        const data = DataManager.getData();
        const wanting = housesByThreshold(this.housesOfScope(scope)).main.filter(h => !data.houses?.[h.id]?.portrait);
        // Houses the research said it does not know are left out, and said so.
        const houses = wanting.filter(h => !this.houseResearchUnknown(h));
        const PT = strings.houses.portrait;
        if (!b) return;
        if (!houses.length && wanting.length) { this.showToast(strings.houses.req.unknownToast, 4000); return; }
        if (!houses.length) { this.showToast(PT.findTownNone, 4000); return; }
        const per = houseStatus(this.researchStatusOf(b.researchId))?.estimate;
        const n = houses.length;
        const cost = per?.perPicture ? houseRequestCostText({
            minutes: per.perPicture.minutes * n,
            usd: per.measured && per.perPicture.usd !== undefined ? per.perPicture.usd * n : null,
        }) : '';
        const ok = await this.showConfirm([PT.findTownBody(n), houses.length < wanting.length ? strings.houses.many.unknownAfter : '', cost].filter(Boolean).join(' '), PT.findTownTitle(this.housesScopeName(scope)),
            { confirmLabel: PT.findTownStart });
        if (!ok) { if (opener?.isConnected) opener.focus({ preventScroll: true }); return; }
        await this.askHousePortraitFind(houses.map(h => h.id), opener);
    },

    /** A small `.context-menu` under its button (groups split by a line): arrows move, Enter runs, Escape or a press outside closes it. */
    openHousesMenu(btn: HTMLElement, title: string, groups: HouseMenuItem[][]): void {
        closeOpenMenu?.();
        const filled = groups.filter(g => g.length);
        const all = filled.flat();
        if (!all.length) return;
        const menu = document.createElement('div');
        menu.className = 'context-menu houses-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', title);
        const rows: HTMLElement[] = [];
        const add = (it: HouseMenuItem): void => {
            const row = document.createElement('div');
            row.className = 'context-menu-item';
            row.setAttribute('role', 'menuitem');
            row.tabIndex = -1;
            row.dataset.action = it.key;
            const label = it.html ?? this.escapeHtml(it.label);
            if (it.note) row.innerHTML = `<span class="menu-item-label">${label}<span class="menu-item-note">${this.escapeHtml(it.note)}</span></span>`;
            else if (it.html) row.innerHTML = it.html;
            else if (it.flyout) {
                row.classList.add('menu-submenu-row');
                row.setAttribute('aria-haspopup', 'menu');
                row.setAttribute('aria-expanded', 'false');
                row.innerHTML = `<span class="menu-item-label">${label}</span><span class="menu-item-chev" aria-hidden="true">›</span>`;
            } else row.textContent = it.label;
            if (it.title) row.title = it.title;
            if (it.off) {
                row.classList.add('is-disabled', 'is-off');
                row.setAttribute('aria-disabled', 'true');
            }
            menu.appendChild(row);
            rows.push(row);
        };
        filled.forEach((g, i) => {
            if (i) {
                const hr = document.createElement('div');
                hr.className = 'context-menu-divider';
                hr.setAttribute('role', 'separator');
                menu.appendChild(hr);
            }
            g.forEach(add);
        });
        (btn.closest('.modal-overlay') ?? document.body).appendChild(menu);
        const M = 8, w = menu.offsetWidth, hgt = menu.offsetHeight;
        const r = btn.getBoundingClientRect();
        let x = r.right - w, y = r.bottom + 4;
        if (x < M) x = M;
        if (x + w > window.innerWidth - M) x = Math.max(M, window.innerWidth - M - w);
        if (y + hgt > window.innerHeight - M) y = Math.max(M, r.top - hgt - 4);
        menu.style.left = `${Math.round(x)}px`;
        menu.style.top = `${Math.round(y)}px`;
        btn.setAttribute('aria-expanded', 'true');
        let open = true;
        const close = (focusBack: boolean): void => {
            if (!open) return;
            open = false;
            window.removeEventListener('keydown', onKey, true);
            document.removeEventListener('pointerdown', onDown, true);
            window.removeEventListener('resize', onAway);
            menu.remove();
            btn.setAttribute('aria-expanded', 'false');
            closeOpenMenu = null;
            closeHeadMenu();
            if (focusBack && btn.isConnected) btn.focus({ preventScroll: true });
        };
        /** The second level is open: the keys and the presses in it are its own. */
        let inFlyout = false;
        const showFlyout = (row: HTMLElement, flyout: NonNullable<HouseMenuItem['flyout']>): void => {
            closeHeadMenu();
            inFlyout = true;
            row.classList.add('submenu-open');
            row.setAttribute('aria-expanded', 'true');
            flyout(row, menu, (how) => {
                inFlyout = false;
                row.classList.remove('submenu-open');
                row.setAttribute('aria-expanded', 'false');
                if (how === 'chosen') close(true);
            });
        };
        const run = (row: HTMLElement): void => {
            const it = all.find(x => x.key === row.dataset.action);
            // A greyed action (the research off) stays as it is: its title says why.
            if (it?.off) return;
            if (it?.flyout) { showFlyout(row, it.flyout); return; }
            close(false);
            it?.run();
        };
        menu.addEventListener('click', (e) => {
            e.stopPropagation();
            const row = (e.target as Element).closest<HTMLElement>('[role="menuitem"]');
            if (row) run(row);
        });
        const onKey = (e: KeyboardEvent): void => {
            if (inFlyout) return;
            const i = rows.indexOf(document.activeElement as HTMLElement);
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
            if (e.key === 'Tab') { e.preventDefault(); close(true); return; }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
                e.preventDefault(); e.stopPropagation();
                const n = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1
                    : (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
                rows[n]?.focus();
                return;
            }
            if (e.key === 'ArrowRight' && rows[i]?.matches('.menu-submenu-row')) { e.preventDefault(); e.stopPropagation(); run(rows[i]); return; }
            if ((e.key === 'Enter' || e.key === ' ') && i >= 0) { e.preventDefault(); e.stopPropagation(); run(rows[i]); }
        };
        const onDown = (e: PointerEvent): void => {
            if (inFlyout && (e.target as Element).closest?.('.tv-menu')) return;
            if (!menu.contains(e.target as Node) && !btn.contains(e.target as Node)) close(false);
        };
        // A touch device's keyboard makes the window lower while a list's name is typed: the second level decides.
        const onAway = (): void => { setTimeout(() => { if (!inFlyout) close(false); }, 0); };
        window.addEventListener('keydown', onKey, true);
        document.addEventListener('pointerdown', onDown, true);
        window.addEventListener('resize', onAway);
        closeOpenMenu = () => close(false);
        rows[0]?.focus({ preventScroll: true });
    },

    /** The glossary panel over the footer (open / close / toggle). */
    toggleHousesTerms(force?: boolean): void {
        const modal = document.querySelector('#houses-modal .houses-modal');
        if (!modal) return;
        const links = document.querySelectorAll('#houses-terms-link, #houses-head-terms');
        const existing = document.getElementById('houses-terms');
        const want = force ?? !existing;
        if (!want) {
            existing?.remove();
            links.forEach(l => l.setAttribute('aria-expanded', 'false'));
            return;
        }
        if (existing) return;
        const s = strings.houses;
        const panel = document.createElement('div');
        panel.className = 'houses-terms';
        panel.id = 'houses-terms';
        panel.setAttribute('role', 'region');
        panel.setAttribute('aria-label', s.terms);
        panel.tabIndex = -1;
        panel.innerHTML = `<h3>${this.escapeHtml(s.terms)}</h3><dl>${s.glossary.map(g =>
            `<dt>${this.escapeHtml(g.term)}</dt><dd>${this.escapeHtml(g.text)}</dd>`).join('')}</dl>`;
        modal.appendChild(panel);
        links.forEach(l => l.setAttribute('aria-expanded', 'true'));
        panel.focus({ preventScroll: true });
    },

    // ==================== MERGE / SPLIT ====================

    /** The numbers that can be told apart from a house: those joined into it, the research's. */
    houseSplitCandidates(h: TreeHouse): { id: HouseId; text: string; research?: HouseResearchNumber }[] {
        const out: { id: HouseId; text: string; research?: HouseResearchNumber }[] = [];
        const seen = new Set<HouseId>([h.id]);
        for (const n of h.numbers) {
            const id = `${h.townKey}|${houseKey(n.house)}`;
            if (seen.has(id)) continue;
            seen.add(id);
            const research = n.source === 'research' ? this.houseResearchNumbers(h.id).find(r => houseKey(r.number) === houseKey(n.house)) : undefined;
            out.push({ id, text: n.house, ...(research ? { research } : {}) });
        }
        for (const r of this.houseResearchNumbers(h.id)) {
            const id = `${h.townKey}|${houseKey(r.number)}`;
            if (seen.has(id) || !r.proposed) continue;
            seen.add(id);
            out.push({ id, text: r.number, research: r });
        }
        return out;
    },

    /** A small dialog of its own over the window: header ×, body, Cancel + the primary. */
    openHouseSubDialog(id: string, title: string, sub: string, body: string, primary: string): HTMLElement {
        document.getElementById(id)?.remove();
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active house-sub-overlay';
        overlay.id = id;
        overlay.innerHTML = `
            <div class="modal modal--sm house-sub-modal" role="dialog" aria-modal="true" aria-labelledby="${id}-title">
                <div class="modal-header">
                    <h2 id="${id}-title">${this.escapeHtml(title)}</h2>
                    <button class="close-btn" aria-label="${this.escapeHtml(strings.buttons.close)}">&times;</button>
                </div>
                <p class="house-sub-sub">${this.escapeHtml(sub)}</p>
                ${body}
                <div class="buttons">
                    <button type="button" class="secondary" data-dismiss>${this.escapeHtml(strings.buttons.cancel)}</button>
                    <button type="button" class="primary house-sub-go" disabled>${this.escapeHtml(primary)}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        const close = (): void => this.closeHouseSubDialog(id);
        (overlay.querySelector('.close-btn') as HTMLButtonElement).onclick = close;
        (overlay.querySelector('[data-dismiss]') as HTMLButtonElement).onclick = close;
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
        return overlay;
    },

    closeHouseSubDialog(id: string): void {
        document.getElementById(id)?.remove();
        (document.querySelector('#houses-modal .house-more-btn[aria-expanded="false"]:focus') as HTMLElement | null)?.focus();
    },

    /** "Merge with another house…": the other houses of the town to pick from, with a search. */
    showHouseMergeDialog(id: HouseId): void {
        const h = state?.byId.get(id);
        if (!state || !h) return;
        const s = strings.houses;
        const others = state.houses.filter(x => x.townKey === h.townKey && x.id !== h.id);
        const sub = [houseTitle(h), h.name ? `(${h.name})` : ''].filter(Boolean).join(' ');
        const overlay = this.openHouseSubDialog(MERGE_ID, s.mergeTitle, sub, `
            <p class="house-sub-note">${this.escapeHtml(s.mergeNote)}</p>
            ${others.length ? `<div class="hm-search house-pick-search">
                <input type="search" class="house-pick-q" autocomplete="off" spellcheck="false" placeholder="${this.escapeHtml(s.mergeSearchPh)}" aria-label="${this.escapeHtml(s.mergeSearchPh)}">
            </div>
            <div class="house-pick" role="listbox" aria-label="${this.escapeHtml(s.mergeTitle)}"></div>
            <p class="house-pick-after" aria-live="polite"></p>` : `<p class="house-sub-note">${this.escapeHtml(s.mergeNone)}</p>`}`, s.mergeBtn);
        const list = overlay.querySelector('.house-pick') as HTMLElement | null;
        const after = overlay.querySelector('.house-pick-after') as HTMLElement | null;
        const go = overlay.querySelector('.house-sub-go') as HTMLButtonElement;
        let picked: TreeHouse | null = null;
        const data = DataManager.getData();
        const draw = (q: string): void => {
            if (!list) return;
            const shown = others.filter(o => houseMatches(o, q, state?.texts.get(o.id)));
            list.innerHTML = shown.map(o => {
                const first = o.personIds[0] ? data.persons[o.personIds[0]] : undefined;
                const years = [...new Set(o.facts.map(f => f.year).filter((y): y is number => y !== undefined))].slice(0, 3).join(', ');
                const on = picked?.id === o.id;
                return `<button type="button" class="r sel-opt" data-sel-form="row" role="option" aria-selected="${on}" data-house="${this.escapeHtml(o.id)}">
                    <span class="n">${this.escapeHtml(houseLabel(o.text))}</span>
                    <span class="w">${this.escapeHtml([first ? shownName(first) : '', years].filter(Boolean).join(' · '))}</span>
                    <span class="t">${this.escapeHtml(o.ref.town)}</span>
                </button>`;
            }).join('');
        };
        draw('');
        const q = overlay.querySelector('.house-pick-q') as HTMLInputElement | null;
        q?.addEventListener('input', () => draw(q.value));
        list?.addEventListener('click', (e) => {
            const r = (e.target as HTMLElement).closest<HTMLElement>('.r');
            const o = r ? others.find(x => x.id === r.dataset.house) : undefined;
            if (!o) return;
            picked = o;
            for (const el of list.querySelectorAll<HTMLElement>('.r')) el.setAttribute('aria-selected', String(el.dataset.house === o.id));
            const label = `${houseLabel(h.text)} ${s.was([...houseFormerNumbers(h, h.numbers), shortNumber(o.text)].join(', '))}`;
            if (after) after.textContent = s.mergeAfter(label, houseFacts(o).length);
            go.disabled = false;
        });
        go.onclick = () => {
            if (!picked) return;
            const changes = mergeHouseChanges(DataManager.getData().houses, h.id, picked.id);
            this.closeHouseSubDialog(MERGE_ID);
            if (DataManager.setHousesUserData(changes, houseTitle(h))) this.refreshHousesWindow();
        };
        (q ?? go).focus();
    },

    /** "It is a different house…": which number leaves, and (with the research) its answer. */
    showHouseSplitDialog(id: HouseId): void {
        const h = state?.byId.get(id);
        if (!state || !h) return;
        const s = strings.houses;
        const candidates = this.houseSplitCandidates(h);
        if (!candidates.length) return;
        const ctx = this.placesResearchContext();
        const canSend = !!ctx.base && houseFeature(ctx.features, 'house.confirm');
        const label = `${houseLabel(h.text)}${houseFormerNumbers(h, h.numbers).length ? ` ${s.was(houseFormerNumbers(h, h.numbers).join(', '))}` : ''}`;
        const textOf = (c: (typeof candidates)[number]): string => c.research && !state?.byId.has(c.id) && !houseGroupIds(h).includes(c.id)
            ? s.splitTextResearch(houseLabel(c.text), houseLabel(h.text)) : s.splitText(houseLabel(c.text), houseLabel(h.text));
        const choose = candidates.length > 1 ? `
            <fieldset class="house-split-which"><legend>${this.escapeHtml(s.splitWhich)}</legend>
                ${candidates.map((c, i) => `<label><input type="radio" name="house-split-which" value="${i}"${i === 0 ? ' checked' : ''}> ${this.escapeHtml(houseLabel(c.text))}</label>`).join('')}
            </fieldset>` : '';
        const overlay = this.openHouseSubDialog(SPLIT_ID, s.splitTitle, `${h.ref.town} ${label}`, `
            ${choose}
            <p class="house-split-text">${this.escapeHtml(textOf(candidates[0]))}</p>
            ${canSend ? `<label class="house-split-send"><input type="checkbox" checked> <span>${this.escapeHtml(s.splitSend)}<span class="sub">${this.escapeHtml(s.splitSendSub)}</span></span></label>` : ''}`, s.splitBtn);
        const go = overlay.querySelector('.house-sub-go') as HTMLButtonElement;
        go.disabled = false;
        let pick = candidates[0];
        overlay.querySelectorAll<HTMLInputElement>('input[name="house-split-which"]').forEach(r => {
            r.onchange = () => {
                pick = candidates[Number(r.value)] ?? candidates[0];
                (overlay.querySelector('.house-split-text') as HTMLElement).textContent = textOf(pick);
            };
        });
        go.onclick = () => {
            const send = canSend && !!(overlay.querySelector('.house-split-send input') as HTMLInputElement | null)?.checked;
            const changes = splitHouseChanges(DataManager.getData().houses, h.id, pick.id, houseGroupIds(h));
            this.closeHouseSubDialog(SPLIT_ID);
            if (DataManager.setHousesUserData(changes, houseTitle(h))) this.refreshHousesWindow();
            if (send && ctx.base) {
                void confirmHouse(ctx.base, { house: h.id, what: 'notSame', ...(pick.research?.id ? { id: pick.research.id } : {}) }, ctx.features)
                    .then(r => { if (!r.ok) this.showToast(s.splitSendFailed(houseMaterialError(r, () => (r.held ? this.researchWriteHeldText(r.held, false).toast : ''))), 6000); });
            }
        };
        go.focus();
    },

    // ==================== CLOSE / REDRAW ====================

    /** Redraw the open window (filter, open rows and scroll kept). */
    refreshHousesWindow(): void {
        if (!state || !document.getElementById(MODAL_ID)) return;
        const content = document.querySelector('#houses-modal .modal-content');
        const top = content?.scrollTop ?? 0;
        const data = DataManager.getData();
        this.loadHouses(data);
        for (const id of [...state.open]) if (!state.byId.has(id)) state.open.delete(id);
        if (state.filter.town && !state.houses.some(h => h.townKey === state!.filter.town)) delete state.filter.town;
        // The data changed: the view's people anew (the home person too, unless the opener gave one).
        if (!state.homeGiven || !state.homeId || !data.persons[state.homeId]) {
            state.homeGiven = false;
            state.homeId = this.housesHomeNow();
        }
        state.mainId = this.housesMainNow(state.homeId);
        if (!state.mainId) {
            // The home person is the chosen one now (or gone): one view of ancestors' houses.
            if (state.view.kind === 'home') state.view = { kind: 'ancestors' };
            if (state.scopeNote?.was.kind === 'home') state.scopeNote.was = { kind: 'ancestors' };
        }
        state.lines = this.housesOfferedLines(data, state.view.kind === 'line' ? state.view.lineId
            : state.scopeNote?.was.kind === 'line' ? state.scopeNote.was.lineId : null);
        // The list's houses anew too; the list gone, or empty: every house.
        if (state.list) state.list = housesOfList(state.list.id);
        this.computeHousesViewSet(data);
        this.renderHousesViewSelect();
        this.renderHousesList();
        if (content) content.scrollTop = top;
    },

    /** The tree changed under the open window (Undo, Redo): redraw it, if it is open. */
    housesWindowTreeChanged(): void {
        if (!document.getElementById(MODAL_ID)) return;
        if (!state) return;
        if (!treeHouses().length) { this.closeHousesWindow(); return; }
        this.refreshHousesWindow();
    },

    /** Close the window (its menus and small dialogs too); `back`: return to the dialog it came from. */
    closeHousesWindow(back = true): void {
        closeOpenMenu?.();
        state?.observer?.disconnect();
        document.getElementById(MERGE_ID)?.remove();
        document.getElementById(SPLIT_ID)?.remove();
        document.getElementById(MODAL_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== MODAL_ID);
        state = null;
        if (!back) {
            // To the tree: every dialog under the window closes too (Places is drawn afresh next time).
            for (const id of [...this.dialogStack].reverse()) {
                if (id === 'places-modal') document.getElementById(id)?.remove();
                else this.closeFloatingDialog(id);
            }
            this.clearDialogStack();
            return;
        }
        const parent = this.dialogStack[this.dialogStack.length - 1];
        if (parent) this.openDialogById(parent);
    },

    /**
     * Escape in the window (`topId`: the top dialog): a small dialog closes
     * first, then the glossary, then the window. False: not the window's.
     */
    housesEscape(topId: string | undefined): boolean {
        if (topId === MERGE_ID || topId === SPLIT_ID) {
            this.closeHouseSubDialog(topId);
            return true;
        }
        if (topId !== MODAL_ID) return false;
        if (document.getElementById('houses-terms')) {
            this.toggleHousesTerms(false);
            // Back to the Terms that is shown: the footer's, on a phone the header's.
            const back = [...document.querySelectorAll<HTMLElement>('#houses-terms-link, #houses-head-terms')].find(b => b.offsetParent !== null);
            back?.focus();
            return true;
        }
        this.closeHousesWindow();
        return true;
    },

    /**
     * "Houses of the town ›" (Places dialog, the map's town bubble): the window on that town. A satellite whose
     * tree has a research with the main window's bridge answering: the main window opens it (with the research's
     * part, which goes through its bridge) and comes forward; without a research, here as before.
     */
    showTownHouses(town: string, parent?: string): void {
        const ctx = this.placesResearchContext();
        const main = ctx.viaMain && ctx.researchId && this.researchBridgeUp(ctx.researchId) ? satResearchForward() : null;
        if (main?.mainOpen()) {
            const args: HousesOpenArgs = { town };
            main.run(HOUSES_OPEN_ACTION, args, true);
            return;
        }
        this.showHousesWindow({ town, ...(parent ? { parent } : {}) });
    },

    /**
     * A house of the tree opened from elsewhere ("House page ›" in Places, a house number in the person panel's
     * timeline, the place menu, the Houses window's "House page ›"): the one place that opens a house — its page
     * (spec 030 §3). A satellite as "Houses in this town ›" (the main window opens the page).
     */
    openHouse(id: string, parent?: string, opts: { section?: HousePageSectionKey } = {}): void {
        const h = this.treeHouseOf(id);
        if (!h) return;
        const main = this.houseOpenMain();
        if (main) {
            const args: HousesOpenArgs = { town: h.ref.town, house: h.id };
            main.run(HOUSES_OPEN_ACTION, args, true);
            return;
        }
        this.openHousePage(h.id, parent, opts);
    },

    /** The main window a satellite opens a house in (the Houses window there), or null: the house page here (openHouse). */
    houseOpenMain(): ReturnType<typeof satResearchForward> | null {
        const ctx = this.placesResearchContext();
        const main = ctx.viaMain && ctx.researchId && this.researchBridgeUp(ctx.researchId) ? satResearchForward() : null;
        return main?.mainOpen() ? main : null;
    },
});

/** The houses of a town in the tree (for "Houses of the town ›"): their count. */
export function townHouseCount(data: StromData, town: string): number {
    const key = placeKey(town);
    return treeHousesOf(data).filter(h => h.townKey === key).length;
}

export type { HouseNumber };
