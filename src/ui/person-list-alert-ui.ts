/**
 * "Highlight…" from a person's menu (spec 189 §5, V1): the person into a
 * fixed list that highlights its people, with a note on the person; or a new
 * such list (a ready-made symbol, its name, where it shows); or, when the
 * person is in the chosen list already, their note changed or the person
 * taken out. Every change is one undo step with its toast (DataManager).
 */

import { ensureCard } from '../card-drawing.js';
import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import type { PersonId, PersonList, PersonListAlertPreset, PersonListAlertSymbol } from '../types.js';
import { listDisplayName, listIsAuto } from '../person-lists.js';
import { ALERT_PERSON_NOTE_MAX, ALERT_PRESETS, cleanEmoji, cleanShortText, FLAG_LETTER, graphemeCount } from '../person-lists-data.js';
import {
    alertIndex, alertListPeople, alertLists, alertsStale, alertSymbolHtml, alertTourProgress, alertTourResumeIndex, alertTourSteps, flagText,
    parseAlertTourPlaces, PRESET_EMOJI, presetName,
    type AlertCtx, type AlertMark, type AlertTourList, type AlertTourPlace, type AlertTourScope, type AlertTourStep,
} from '../person-list-alerts.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { isMobile, MQ_PHONE_BAR, MQ_PHONE_LANDSCAPE } from '../breakpoints.js';
import { personHasStory } from '../story-text.js';
import { closeStatusTip, openPanelTip, statusTipTrigger } from './status-tip.js';
import { selectionGroup } from './view-selection-ui.js';
import { shownName } from '../person-name.js';
import { cardYears } from '../card-fields.js';
import { uiModule } from './module.js';
import { flashRecLight, REC_BTN_ID, requestRecLight } from './rec-light.js';
import { playHashList, tourHashScope } from '../browse-start.js';
import { isItemList, type ItemList } from '../list-kinds.js';
import { itemListAlert } from '../item-lists.js';
import { itemRows, openListInMaterials } from './item-lists-ui.js';
import { SLIDESHOW_DIALOG_ID } from './slideshow-dialog.js';
import type { SlideshowSource } from '../slideshow-items.js';
import type { UIClass } from './index.js';

const DIALOG_ID = 'person-list-alert';

const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface HighlightState {
    pid: PersonId;
    mode: 'pick' | 'new';
    listId: string | null;
    note: string;
    noteTouched: boolean;
    /** New highlight: the ready-made symbol, or "Other" with its field. */
    preset: PersonListAlertPreset | 'other' | null;
    other: string;
    otherErr: string | null;
    name: string;
    nameTouched: boolean;
    card: boolean;
    table: boolean;
    gift: boolean;
    opener: HTMLElement | null;
}

let hl: HighlightState | null = null;

/** The highlight's panel (spec 189 §8): whose, which list, where its marks are, the note being edited. */
interface PanelState {
    pid: PersonId;
    listId: string;
    where: AlertCtx['where'];
    editing: boolean;
    sheet: boolean;
}
let panel: PanelState | null = null;

function alertCtx(where: AlertCtx['where']): AlertCtx {
    return { mode: DataManager.isBrowse() ? 'browse' : 'edit', where };
}

function marksOf(pid: PersonId, where: AlertCtx['where']): readonly AlertMark[] {
    return alertIndex(DataManager.getLineageIndex(), alertCtx(where)).get(pid) ?? [];
}

/** The panel's tabs: the lists that highlight the same person or house ('' for one). */
export function alertPanelTabsHtml(marks: readonly AlertMark[], current: string): string {
    if (marks.length < 2) return '';
    const symOnly = marks.length >= 3;
    return `<div class="ua-p-tabs" role="tablist" aria-label="${esc(strings.lists.alert.head)}">` + marks.map(m =>
        `<button type="button" class="sel-tab${symOnly ? ' ua-tab-sym' : ''}" role="tab" aria-selected="${m.listId === current}" data-ua="tab" data-list="${esc(m.listId)}"`
        + `${symOnly ? ` title="${esc(m.name)}" aria-label="${esc(m.name)}"` : ''}>${alertSymbolHtml(m.symbol)}`
        + `${symOnly ? '' : `<span class="ua-p-tab-t">${esc(m.name)}</span>`}</button>`).join('') + '</div>';
}

/** The panel's head: the list's symbol and name, ‹ i of n › through its people or houses. */
export function alertPanelHeadHtml(mark: AlertMark, i: number, n: number, prev: string, next: string): string {
    const nav = n > 1
        ? `<span class="ua-p-nav"><button type="button" data-ua="prev" aria-label="${esc(prev)}" aria-disabled="${i <= 0}">‹</button>`
            + `<span class="ua-p-pos">${esc(strings.lists.alert.pos(i + 1, n))}</span>`
            + `<button type="button" data-ua="next" aria-label="${esc(next)}" aria-disabled="${i < 0 || i >= n - 1}">›</button></span>`
        : '';
    return `<div class="ua-p-head"><span class="ua-p-title">${alertSymbolHtml(mark.symbol)}<span class="ua-p-title-t" title="${esc(mark.name)}">${esc(mark.name)}</span></span>${nav}</div>`;
}

/** The panel's markup: tabs of the lists, the list with ‹ ›, its note, the person, the actions. */
function panelHtml(st: PanelState, marks: readonly AlertMark[]): string {
    const a = strings.lists.alert;
    const mark = marks.find(m => m.listId === st.listId) ?? marks[0];
    const list = DataManager.getPersonList(mark.listId);
    const p = DataManager.getData().persons[st.pid];
    if (!list || !p) return '';
    const browse = DataManager.isBrowse();
    const ro = browse || DataManager.listsReadOnly();
    const people = alertListPeople(DataManager.getLineageIndex(), list);
    const i = people.indexOf(st.pid);
    const tabs = alertPanelTabsHtml(marks, mark.listId);
    const head = alertPanelHeadHtml(mark, i, people.length, a.prev, a.next);
    const lnote = mark.note ? `<div class="ua-p-lnote">${esc(mark.note)}</div>` : '';
    const years = cardYears(p, false, 'signs');
    const pn = mark.personNote ?? '';
    const noteEditable = !ro && !mark.auto;
    const pnote = st.editing && noteEditable
        ? `<div class="ua-p-edit"><textarea class="ua-ta" id="ua-p-ta" rows="3" aria-label="${esc(a.personNote)}" aria-describedby="ua-p-ta-n">${esc(pn)}</textarea>`
            + `<span class="ua-count" id="ua-p-ta-n">${esc(a.count(graphemeCount(pn), ALERT_PERSON_NOTE_MAX))}</span></div>`
        : pn ? `<div class="ua-p-pnote">${esc(pn)}</div>`
        : mark.auto ? '' : `<div class="ua-p-pnote is-empty">${esc(a.noPersonNote)}</div>`;
    const act = (key: string, label: string, danger = false): string =>
        `<button type="button" class="st-link${danger ? ' ua-danger' : ''}" data-ua="${key}">${esc(label)}</button>`;
    const acts: string[] = [];
    if (browse) {
        acts.push(act('person', a.openPerson));
    } else if (st.editing && noteEditable) {
        acts.push(act('save', a.save), act('cancel', strings.buttons.cancel));
    } else {
        if (noteEditable) acts.push(act('note', pn ? a.editNote : a.addNote));
        acts.push(act('tree', a.highlightTree), act('list', a.openList));
        if (noteEditable) acts.push(act('remove', a.removeFromList, true));
    }
    return tabs + head + lnote
        + `<div class="ua-p-person"><span class="ua-p-name">${esc(shownName(p))}</span>${years ? `<span class="ua-p-years">${esc(years)}</span>` : ''}${pnote}</div>`
        + `<div class="ua-p-acts">${acts.join('')}</div>`;
}

/** The card's mark of the person (or the card, or the Table's symbols). */
function panelTrigger(pid: PersonId, where: AlertCtx['where']): HTMLElement | null {
    const id = CSS.escape(pid);
    if (where === 'table') return document.querySelector<HTMLElement>(`.ua-cellsyms[data-person-id="${id}"]`);
    ensureCard(pid);
    return document.querySelector<HTMLElement>(`#tree-canvas .person-card[data-id="${id}"] .ua-pill`)
        ?? document.querySelector<HTMLElement>(`#tree-canvas .person-card[data-id="${id}"]`);
}

/** A list for recipients as it is offered: how many people, houses or files of it there are now. */
export interface RecommendedList { list: PersonList; kind: 'people' | ItemList['kind']; symbol: PersonListAlertSymbol; count: number }

/** `lists`: the lists of people, those the tour goes through, `n` their people in all; `all`: every list in the giver's order (spec 203). */
export type Recommended = {
    lists: (AlertTourList & { people: PersonId[] })[]; n: number;
    all: RecommendedList[]; houses: number; files: number; total: number;
};

/** The lists for recipients in view mode (spec 189 §11, 203) with what is in them, and how many of each kind in all. */
export function recommended(ui: UIClass): Recommended {
    if (!DataManager.isBrowse()) return { lists: [], n: 0, all: [], houses: 0, files: 0, total: 0 };
    const index = DataManager.getLineageIndex();
    const lists = alertLists(DataManager.getPersonLists(), { mode: 'browse', where: 'card' })
        .map(list => ({ list, people: alertListPeople(index, list).filter(id => !!index.data.persons[id] && !index.data.persons[id].isPlaceholder) }))
        .filter(l => l.people.length > 0);
    const people = new Map(lists.map(l => [l.list.id, l]));
    const ids = { houses: new Set<string>(), media: new Set<string>() };
    const all: RecommendedList[] = [];
    for (const list of DataManager.getAllLists()) {
        const own = people.get(list.id);
        if (own) all.push({ list: own.list, kind: 'people', symbol: own.list.alert!.symbol, count: own.people.length });
        if (!isItemList(list)) continue;
        const alert = itemListAlert(list);
        if (!alert?.on || !alert.gift) continue;
        const rows = itemRows(ui, list).filter(r => !r.gone);
        for (const r of rows) ids[list.kind].add(r.house?.id ?? r.id);
        if (rows.length) all.push({ list, kind: list.kind, symbol: alert.symbol, count: rows.length });
    }
    // The giver's order: as the package carries the lists (getAllLists puts those of people first).
    const order = new Map((index.data.personLists ?? []).map((l, i) => [l.id, i]));
    all.sort((a, b) => (order.get(a.list.id) ?? -1) - (order.get(b.list.id) ?? -1));
    const n = new Set(lists.flatMap(l => l.people)).size;
    return { lists, n, all, houses: ids.houses.size, files: ids.media.size, total: n + ids.houses.size + ids.media.size };
}

const countOf = (kind: RecommendedList['kind'], n: number): string =>
    (kind === 'people' ? strings.giftTree.alert.people(n) : strings.lists.items.sum[kind](n));

/** "7 people, 12 houses, 5 items": each kind by its own name. */
function recommendWhat(rec: Recommended): string {
    return ([['people', rec.n], ['houses', rec.houses], ['media', rec.files]] as const)
        .filter(([, n]) => n > 0).map(([kind, n]) => countOf(kind, n)).join(', ');
}

/** The sentence under "Recommended to look at": what there is, in how many lists. */
export const recommendLeadText = (rec: Recommended): string => strings.lists.alert.recommendLead(recommendWhat(rec), rec.all.length);

/** The relation of a highlighted person to the recipient, as the gift worked it out (spec 189 V3); '' without one. */
function giftRelation(pid: PersonId): string {
    const rel = DataManager.getEmbeddedEnvelope()?.giftAlerts?.relations;
    return rel?.find(r => r.person === pid)?.text ?? '';
}

const TOUR_ID = 'ua-tour';
const SCOPE_MENU_ID = 'ua-scope-menu';

/**
 * The tour now: its range and steps (the recommended lists as it started),
 * the step shown, where the focus goes back to at the end, the card made
 * small (`min`, until the end), the card's button that opened a window
 * (`opener`, the focus back there when it closes).
 */
interface TourState {
    lists: AlertTourList[];
    scope: AlertTourScope;
    steps: AlertTourStep[];
    i: number;
    back: PersonId | null;
    onKey: (e: KeyboardEvent) => void;
    min: boolean;
    opener: string | null;
    /** The saved place the card offers ("Continue from N") until the first step; null: none. */
    resume: number | null;
    /** The button the last step was made with: the focus stays there. */
    focusAct: 'prev' | 'next';
    /** The person's notes unfolded ("Whole note"); folded again at each step. */
    noteOpen: boolean;
    /** Hidden under a window or a sheet from below (1221 §3). */
    paused: boolean;
    watch: MutationObserver | null;
    /** The phone's bar (≤ 640 px or held sideways) came or went: the card drawn anew. */
    onBar: (() => void) | null;
    /** A finger's press on the card (a swipe steps). */
    swipe: { x: number; y: number; id: number } | null;
}
let tour: TourState | null = null;

/** The saved places of the tours (1221 §2), per file: in this browser only, never in the tree's data. */
function tourPlacesKey(): string {
    return `strom.uaTour.${DataManager.getCurrentTreeId() ?? location.pathname}`;
}

function readTourPlaces(): Record<string, AlertTourPlace> {
    try { return parseAlertTourPlaces(localStorage.getItem(tourPlacesKey())); } catch { return {}; }
}

function writeTourPlaces(places: Record<string, AlertTourPlace>): void {
    try {
        if (Object.keys(places).length) localStorage.setItem(tourPlacesKey(), JSON.stringify(places));
        else localStorage.removeItem(tourPlacesKey());
    } catch { /* storage refused: no place kept */ }
}

/** The step shown is the range's place now. */
function saveTourPlace(t: TourState): void {
    const st = t.steps[t.i];
    if (!st) return;
    const places = readTourPlaces();
    places[t.scope] = { pid: st.pid, i: t.i, n: t.steps.length, at: Date.now() };
    writeTourPlaces(places);
}

function forgetTourPlace(scope: AlertTourScope): void {
    const places = readTourPlaces();
    if (!(scope in places)) return;
    delete places[scope];
    writeTourPlaces(places);
}

/** The range's saved place worth offering (past its first person, before its last), else null. */
function tourResumeOf(scope: AlertTourScope, steps: readonly AlertTourStep[]): number | null {
    return alertTourResumeIndex(readTourPlaces()[scope], steps);
}

/** A window or a sheet from below over the tree: the card waits under it. */
const tourCovered = (top: HTMLElement | null): boolean => !!top || !!document.querySelector('.bottom-sheet-overlay');

/** Something above the card takes the keys: a field, a window, a sheet, a menu, the panel Recommended, a bubble. */
function tourKeysTaken(target: EventTarget | null, top: HTMLElement | null): boolean {
    const t = target as HTMLElement | null;
    if (t?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return true;
    if (tourCovered(top)) return true;
    if (document.querySelector(`#${SCOPE_MENU_ID}, .context-menu, #ua-rec`)) return true;
    const tip = document.getElementById('status-tip');
    return !!tip && !tip.hidden;
}

const CHEV_DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
const CHEV_UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>';

/** "#tour=<list>" (or "#tour=all") of the address the page opened with: the cover page's link into a list's tour. */
const BOOT_TOUR_HASH = typeof location !== 'undefined' ? location.hash : '';
let bootTourRead = false;

/** The step to start at: a person of the range, or an index (clamped); else the first. */
function tourIndexOf(steps: readonly AlertTourStep[], at: PersonId | number | undefined): number {
    if (typeof at === 'number') return Number.isFinite(at) ? Math.max(0, Math.min(steps.length - 1, Math.trunc(at))) : 0;
    if (at) {
        const k = steps.findIndex(st => st.pid === at);
        if (k >= 0) return k;
    }
    return 0;
}

const REC_ID = 'ua-rec';

/**
 * What "Recommended" offers, shared by its panel and the recipient's start
 * (1221 §1): the lists, whether there are more, the range of the tour of them
 * all (one list: its own) and where that tour stopped last time.
 */
export interface RecommendBlock {
    rec: Recommended;
    many: boolean;
    /** A row per list: more lists of any kind, or a lone one of houses or files. */
    rows: boolean;
    scope: AlertTourScope;
    resume: number | null;
}

export function recommendBlock(ui: UIClass): RecommendBlock | null {
    const rec = recommended(ui);
    if (rec.total === 0) return null;
    const many = rec.lists.length > 1;
    const scope: AlertTourScope = many || !rec.lists.length ? 'all' : rec.lists[0].list.id;
    return { rec, many, rows: rec.all.length > 1 || !rec.lists.length, scope, resume: tourResumeOf(scope, alertTourSteps(rec.lists, scope)) };
}

function recommendGoList(list: PersonList, n: number): string {
    const a = strings.lists.alert;
    return `<button type="button" class="ua-rec-go" data-rec="list" data-list="${esc(list.id)}" aria-label="${esc(a.tourListAria(listDisplayName(list), n))}">${esc(a.tourList)}</button>`;
}

/** A list's slideshow at once (spec 203). `cls`: how the button looks where it stands. */
function recommendPlayBtn({ list, kind, count }: RecommendedList, cls = 'ua-rec-go'): string {
    const a = strings.lists.alert;
    return `<button type="button" class="${cls}" data-rec="play" data-list="${esc(list.id)}" data-key="ua-rec-play-${esc(list.id)}"`
        + ` aria-label="${esc(a.recommendPlayAria(listDisplayName(list), countOf(kind, count)))}">${esc(a.recommendPlay)}</button>`;
}

/** What a list offers: its tour (people) or its window (houses, files), and its slideshow. */
function recommendActs(l: RecommendedList): string {
    const a = strings.lists.alert;
    const first = l.kind === 'people' ? recommendGoList(l.list, l.count)
        : `<button type="button" class="ua-rec-go" data-rec="open" data-list="${esc(l.list.id)}" aria-label="${esc(a.recommendOpenAria[l.kind](listDisplayName(l.list)))}">${esc(a.recommendOpen)}</button>`;
    return `<span class="ua-rec-acts">${first}${recommendPlayBtn(l)}</span>`;
}

/** A press on a list's Slideshow: it plays at once, the focus back on the button after it. */
export function playRecommended(ui: UIClass, target: HTMLElement): boolean {
    const btn = target.closest<HTMLElement>('[data-rec="play"]');
    const listId = btn?.dataset.list;
    if (!btn || !listId) return false;
    ui.startSlideshowOf(listShowSource(listId), btn);
    return true;
}

function listShowSource(listId: string): SlideshowSource {
    const kind = DataManager.getItemList(listId)?.kind;
    return { kind: kind === 'houses' ? 'houses' : kind === 'media' ? 'photos' : 'persons', scope: 'list', listId };
}

/** The recommended lists with something to show in a slideshow now (of files: a picture). */
export function playableLists(ui: UIClass, rec: Recommended | undefined): string[] {
    return (rec?.all ?? []).map(l => l.list.id).filter(id => ui.slideshowHasItems(listShowSource(id)));
}

/** A list of houses in the Houses window, a list of files in Materials. */
export function openRecommendedItems(ui: UIClass, listId: string): void {
    if (DataManager.getItemList(listId)?.kind === 'houses') ui.showHousesWindow({ list: listId });
    else openListInMaterials.run?.(ui, listId);
}

/**
 * More lists: a row per list (symbol, name, count, what it offers); one list of people: none.
 * The panel's names jump to the list's part (buttons); the start's are text.
 */
export function recommendOverviewHtml(b: RecommendBlock, names: 'button' | 'text'): string {
    if (!b.rows) return '';
    return `<div class="ua-rec-ov" role="list">` + b.rec.all.map((l) => {
        const { list } = l;
        return `<div class="ua-rec-ov-r" role="listitem">${alertSymbolHtml(l.symbol)}`
        + (names === 'button'
            ? `<button type="button" class="ua-rec-ov-name" data-rec="show" data-list="${esc(list.id)}">${esc(listDisplayName(list))}</button>`
            : `<span class="ua-rec-ov-name">${esc(listDisplayName(list))}</span>`)
        + `<span class="ua-rec-cnt">${l.count}</span>${recommendActs(l)}</div>`;
    }).join('') + '</div>';
}

/**
 * The tour of them all (one list: its tour), or where the last one stopped
 * (1221 §2) with "Continue from N" / "From the start". `primary`: the panel's
 * main button; the start keeps its buttons secondary (Browse is its primary).
 * Without a list of people there is no tour; a lone list of people has its
 * slideshow here (more lists have it in their rows).
 */
export function recommendStartHtml(b: RecommendBlock, primary: boolean): string {
    const a = strings.lists.alert;
    if (!b.rec.lists.length) return '';
    const main = primary ? 'primary' : 'secondary';
    const play = b.rows ? '' : recommendPlayBtn(b.rec.all[0], 'secondary ua-rec-restart ua-rec-play');
    // Beside houses and files "all" would be more than the people the tour goes through.
    const all = b.many && b.rec.all.length === b.rec.lists.length;
    return b.resume !== null
        ? `<p class="ua-rec-resume">${esc(a.tourLast(b.resume + 1))}</p><div class="ua-rec-resume-row">`
            + `<button type="button" class="${main} ua-rec-tour" data-rec="resume">${esc(a.tourResume(b.resume + 1))}</button>`
            + `<button type="button" class="secondary ua-rec-restart" data-rec="restart">${esc(a.tourRestart)}</button>${play}</div>`
        : ((tour) => (play ? `<div class="ua-rec-resume-row">${tour}${play}</div>` : tour))(
            `<button type="button" class="${main} ua-rec-tour" data-rec="tour">${esc(all ? a.tourAll(b.rec.n) : a.tourStart(b.rec.n))}</button>`);
}

/** The tour a press in those parts starts (from the start again forgets the place); null: none of them. */
export function recommendTourOf(t: HTMLElement, b: RecommendBlock): { scope: AlertTourScope; at?: number } | null {
    if (t.closest('[data-rec="tour"]')) return { scope: b.scope };
    if (t.closest('[data-rec="resume"]') && b.resume !== null) return { scope: b.scope, at: b.resume };
    if (t.closest('[data-rec="restart"]')) { forgetTourPlace(b.scope); return { scope: b.scope }; }
    const go = t.closest<HTMLElement>('[data-rec="list"]');
    return go?.dataset.list ? { scope: go.dataset.list } : null;
}

export const isSheetView = (): boolean => isMobile() || (typeof window.matchMedia === 'function' && window.matchMedia(MQ_PHONE_LANDSCAPE).matches);

/** The fixed lists that highlight, the most recently changed first. */
function highlightLists(): PersonList[] {
    return DataManager.getPersonLists().filter(l => !listIsAuto(l) && l.alert?.on)
        .sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0));
}

function noteOf(list: PersonList | undefined, pid: PersonId): string {
    return list?.personNotes?.find(n => n.person === pid)?.note ?? '';
}

/** The new highlight's symbol from the chips (null: the app's general mark), or an error. */
function newSymbol(st: HighlightState): { symbol: PersonListAlertSymbol; err?: string; flag?: string | null } {
    if (st.preset === null) return { symbol: null };
    if (st.preset !== 'other') return { symbol: { t: 'emoji', v: PRESET_EMOJI[st.preset] } };
    const raw = st.other.trim();
    if (!raw) return { symbol: null };
    const a = strings.lists.alert;
    if (FLAG_LETTER.test(raw)) return { symbol: null, err: a.flag, flag: flagText(raw) };
    const text = cleanShortText(raw);
    if (text) return { symbol: { t: 'text', v: text } };
    const emoji = cleanEmoji(raw);
    return emoji ? { symbol: { t: 'emoji', v: emoji } } : { symbol: null, err: a.badEmoji };
}

let staleCheck = 0;

export const personListAlertMethods = uiModule({
    /**
     * After every commit and undo: when the lists' highlights changed and no
     * render followed (a list's change draws no tree of its own), the tree or
     * the Table is drawn again, once a frame; "Recommended" follows too.
     */
    alertMarksChanged(): void {
        if (typeof requestAnimationFrame === 'undefined' || staleCheck) return;
        staleCheck = requestAnimationFrame(() => {
            staleCheck = 0;
            if (!alertsStale(DataManager.getData())) return;
            TreeRenderer.render();
            this.syncAlertRecommend();
        });
    },

    /**
     * View mode (spec 189 §11): "⭐ Recommended 7" after Edit in the toolbar
     * while lists for recipients have something in them, lit up once per file.
     */
    syncAlertRecommend(): void {
        if (typeof document === 'undefined') return;
        const group = document.getElementById('vw-mode-group');
        if (!group) return;
        const rec = recommended(this);
        let btn = document.getElementById(REC_BTN_ID) as HTMLButtonElement | null;
        if (rec.lists.length === 0) this.endAlertTour(false);
        if (rec.total === 0) {
            if (btn) btn.hidden = true;
            this.closeAlertRecommend(false);
            return;
        }
        const a = strings.lists.alert;
        if (!btn) {
            btn = document.createElement('button');
            btn.type = 'button';
            btn.id = REC_BTN_ID;
            btn.className = 'secondary vw-edit ua-rec-btn';
            btn.setAttribute('aria-haspopup', 'dialog');
            btn.setAttribute('aria-expanded', 'false');
            btn.addEventListener('click', () => this.toggleAlertRecommend());
            group.appendChild(btn);
        }
        btn.hidden = false;
        btn.innerHTML = `${alertSymbolHtml(rec.all[0].symbol)}<span class="ua-rec-label">${esc(a.recommend)}</span><span class="ua-rec-n">${rec.total}</span>`;
        btn.setAttribute('aria-label', a.recommendAria(recommendWhat(rec)));
        btn.title = a.recommendTitle;
        // Lit up the first time in an opening of the file (sessionStorage), 4 s; under the recipient's start, once it closes (1221 §2).
        requestRecLight(`strom.uaRecHl.${DataManager.getCurrentTreeId() ?? location.pathname}`);
        this.alertTourFromAddress(rec);
    },

    /** The recipient's start closed: "Recommended" lights up now if it waited for that. */
    flashAlertRecommend(): void {
        flashRecLight();
    },

    /**
     * The cover page's link into a list's tour (1221 §1): "#tour=<list>" (or
     * "#tour=all") of the address the page opened with starts that tour once
     * the tree is drawn, and leaves the address (a reload does not start it
     * again). "#play=<list>" starts a list's slideshow the same way (spec 203
     * K3.3), full screen or not. An unknown list: nothing, the app opens as ever.
     */
    alertTourFromAddress(rec: Recommended): void {
        if (bootTourRead) return;
        bootTourRead = true;
        const scope = tourHashScope(BOOT_TOUR_HASH, rec.lists.map(l => l.list.id));
        const play = BOOT_TOUR_HASH.startsWith('#play=') ? playHashList(BOOT_TOUR_HASH, playableLists(this, rec)) : null;
        if (scope === null && play === null) return;
        const until = Date.now() + 15000;
        const go = (): void => {
            if (!document.querySelector('#tree-canvas .person-card') && Date.now() < until) { setTimeout(go, 100); return; }
            requestAnimationFrame(() => {
                if (play !== null) {
                    // The focus after it: Recommended in the toolbar, on a phone More of the bottom bar.
                    const back = [REC_BTN_ID, 'bb-view-more'].map(id => document.getElementById(id)).find(el => !!el?.offsetParent) ?? null;
                    this.startSlideshowOf(listShowSource(play), back);
                } else if (scope !== null) void this.startAlertTour({ scope });
                if (/^#(tour|play)=/.test(location.hash)) {
                    try { history.replaceState(history.state, '', location.pathname + location.search); } catch { /* the address stays */ }
                }
            });
        };
        go();
    },

    /** The row "Recommended to look at (7)" of the phone's More sheet (none without such a list). */
    alertRecommendSheetRow(): { id: string; label: string; run: () => void } | null {
        const rec = recommended(this);
        return rec.total ? { id: 'sheet-ua-rec', label: strings.lists.alert.recommendRow(rec.total), run: () => this.openAlertRecommend() } : null;
    },

    toggleAlertRecommend(): void {
        if (document.getElementById(REC_ID)) this.closeAlertRecommend();
        else this.openAlertRecommend();
    },

    /** The panel of the lists for recipients in the giver's order, with their people; a person shown in the tree. */
    openAlertRecommend(): void {
        this.closeAlertRecommend(false);
        const b = recommendBlock(this);
        if (!b) return;
        const { rec } = b;
        const a = strings.lists.alert;
        const data = DataManager.getData();
        const peopleOf = new Map(rec.lists.map(l => [l.list.id, l.people]));
        const lists = rec.all.map((l) => {
            const { list } = l;
            const people = l.kind === 'people' ? peopleOf.get(list.id) ?? [] : [];
            const notes = new Map((list.personNotes ?? []).map(n => [n.person, n.note]));
            const rows = people.map(pid => {
                const p = data.persons[pid];
                const years = cardYears(p, false, 'signs');
                const pn = notes.get(pid);
                const rel = giftRelation(pid);
                return `<button type="button" class="ua-rec-p" data-pid="${esc(pid)}" data-list="${esc(list.id)}"><span class="ua-rec-pn">${esc(shownName(p))}</span>`
                    + (years ? `<span class="ua-rec-py">${esc(years)}</span>` : '')
                    + (rel ? `<span class="ua-rec-pr">${esc(rel)}</span>` : '')
                    + (pn ? `<span class="ua-rec-pt">${esc(pn)}</span>` : '') + '</button>';
            }).join('');
            return `<section class="ua-rec-list" data-list="${esc(list.id)}"><div class="ua-rec-lname">${alertSymbolHtml(l.symbol)}<span class="ua-rec-lname-t">${esc(listDisplayName(list))}</span>`
                + `<span class="ua-rec-cnt">${l.count}</span>${b.rows ? recommendActs(l) : ''}</div>`
                + (list.alert?.note ? `<p class="ua-rec-lnote">${esc(list.alert.note)}</p>` : '') + rows + '</section>';
        }).join('');
        // More lists: a row per list with its own tour, then the tour of them all; one list: its tour.
        const overview = recommendOverviewHtml(b, 'button');
        const start = recommendStartHtml(b, true);
        const box = document.createElement('div');
        box.id = REC_ID;
        box.className = 'ua-rec';
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-labelledby', 'ua-rec-title');
        box.innerHTML = `<div class="ua-rec-head"><h2 class="ua-rec-title" id="ua-rec-title">${esc(a.recommendTitle)}</h2>`
            + `<button type="button" class="ua-rec-close" data-rec="close" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`
            + `<div class="ua-rec-top"><p class="ua-rec-lead">${esc(recommendLeadText(rec))}</p>${overview}${start}</div>`
            + `<div class="ua-rec-body">${lists}</div>`;
        box.addEventListener('click', (e) => {
            const t = e.target as HTMLElement;
            if (t.closest('[data-rec="close"]')) { this.closeAlertRecommend(); return; }
            // The panel stays open under a list's slideshow and gets the focus back after it.
            if (playRecommended(this, t)) return;
            const items = t.closest<HTMLElement>('[data-rec="open"]')?.dataset.list;
            if (items) { this.closeAlertRecommend(false); openRecommendedItems(this, items); return; }
            const tourOf = recommendTourOf(t, b);
            if (tourOf) { this.closeAlertRecommend(false); void this.startAlertTour(tourOf); return; }
            const show = t.closest<HTMLElement>('[data-rec="show"]');
            if (show?.dataset.list) {
                // The overview's name: the panel at the list's part, the focus on its first person (houses, files: on what the list offers).
                const sec = box.querySelector<HTMLElement>(`.ua-rec-list[data-list="${CSS.escape(show.dataset.list)}"]`);
                sec?.scrollIntoView({ block: 'start' });
                sec?.querySelector<HTMLElement>('.ua-rec-p, [data-rec="open"]')?.focus({ preventScroll: true });
                return;
            }
            const row = t.closest<HTMLElement>('.ua-rec-p');
            if (row) void this.showRecommendedPerson(row.dataset.pid as PersonId, row.dataset.list ?? null);
        });
        box.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.closeAlertRecommend(); }
        });
        document.body.appendChild(box);
        const btn = document.getElementById(REC_BTN_ID);
        const r = btn && !btn.hidden && btn.offsetParent ? btn.getBoundingClientRect() : null;
        if (r) {
            box.style.top = `${Math.round(r.bottom + 8)}px`;
            box.style.left = `${Math.round(Math.max(12, Math.min(r.left, window.innerWidth - box.offsetWidth - 12)))}px`;
            btn!.setAttribute('aria-expanded', 'true');
        } else {
            box.style.top = '72px';
            box.style.left = `${Math.round(Math.max(12, (window.innerWidth - box.offsetWidth) / 2))}px`;
        }
        // A press beside the panel closes it (not the button: that toggles).
        const away = (e: PointerEvent): void => {
            const t = e.target as HTMLElement | null;
            if (!document.getElementById(REC_ID)) { document.removeEventListener('pointerdown', away, true); return; }
            // Its list's slideshow over it (or why there is nothing to show): the panel waits under it.
            if (this.slideshowActive) return;
            if (t?.closest?.(`#${REC_ID}, #${REC_BTN_ID}, #status-tip, .bottom-sheet, #${SLIDESHOW_DIALOG_ID}`)) return;
            this.closeAlertRecommend(false);
        };
        document.addEventListener('pointerdown', away, true);
        box.querySelector<HTMLElement>('.ua-rec-p, .ua-rec-close')?.focus({ preventScroll: true });
    },

    /**
     * The tour of the recommended people (spec 189 §14): a card at the bottom
     * (on a phone held sideways a panel on the right) with the list, the
     * person, their relation to the recipient and the notes; each step puts
     * the person in focus (no history step) and in the middle; the end brings
     * back the focus it started from. The tree stays usable meanwhile; a
     * window or a sheet from below hides the card until it closes (1221 §3).
     */
    async startAlertTour(opts: { scope?: AlertTourScope; at?: PersonId | number } = {}): Promise<void> {
        this.endAlertTour(false);
        const lists = recommended(this).lists;
        // One list: its tour; more: all of them (unless a range is asked for); an unknown list: all of them.
        let scope: AlertTourScope = opts.scope ?? (lists.length === 1 ? lists[0].list.id : 'all');
        let steps = alertTourSteps(lists, scope);
        if (steps.length === 0 && scope !== 'all') {
            scope = 'all';
            steps = alertTourSteps(lists, scope);
        }
        if (steps.length === 0) return;
        // The highlight's bubble and the panel Recommended give way to the card.
        if (panel) this.closeAlertPanel(); else closeStatusTip();
        this.closeAlertRecommend(false);
        const box = document.createElement('div');
        box.id = TOUR_ID;
        box.className = 'ua-tour';
        box.setAttribute('role', 'region');
        box.setAttribute('aria-label', strings.lists.alert.tourAria);
        // The parts stay (the live region is announced when its content changes, not when it is made anew).
        box.innerHTML = '<div class="ua-tour-top"></div><div class="ua-tour-progress" aria-hidden="true"></div>'
            + '<div class="ua-tour-resume" hidden></div><div class="ua-tour-live" aria-live="polite"></div>'
            + '<div class="ua-tour-more" hidden></div><div class="ua-tour-acts"></div><div class="ua-tour-bar"></div>';
        box.addEventListener('click', (e) => {
            const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tour]');
            if (!b || !tour) return;
            this.runAlertTour(b.dataset.tour ?? '', b);
        });
        // A finger's swipe across the card (not on a button, not in unfolded notes that scroll): ← Next, → Previous.
        box.addEventListener('pointerdown', (e) => {
            if (!tour || e.pointerType !== 'touch') return;
            const t = e.target as HTMLElement;
            const live = box.querySelector<HTMLElement>('.ua-tour-live');
            if (t.closest('button, a') || (tour.noteOpen && live?.contains(t) && live.scrollHeight > live.clientHeight)) { tour.swipe = null; return; }
            tour.swipe = { x: e.clientX, y: e.clientY, id: e.pointerId };
        });
        box.addEventListener('pointerup', (e) => {
            const s = tour?.swipe;
            if (!tour || !s || s.id !== e.pointerId) return;
            tour.swipe = null;
            const dx = e.clientX - s.x;
            const dy = e.clientY - s.y;
            if (Math.abs(dx) >= 48 && Math.abs(dx) > 2 * Math.abs(dy)) void this.alertTourGo(dx < 0 ? 1 : -1);
        });
        box.addEventListener('pointercancel', () => { if (tour) tour.swipe = null; });
        const onKey = (e: KeyboardEvent): void => {
            if (!tour || !document.getElementById(TOUR_ID) || e.altKey || e.ctrlKey || e.metaKey) return;
            // A window, a sheet, a menu, the panel or a bubble above the card takes the keys first (Esc closes it, not the tour).
            if (tourKeysTaken(e.target, this.topActiveOverlay())) return;
            const n = tour.steps.length;
            const to = (i: number, act: 'prev' | 'next'): void => {
                e.preventDefault();
                e.stopPropagation();
                if (tour) tour.focusAct = act;
                void this.alertTourAt(i);
            };
            if (e.key === 'ArrowLeft' || e.key === 'PageUp') to(tour.i - 1, 'prev');
            else if (e.key === 'ArrowRight' || e.key === 'PageDown') to(tour.i + 1, 'next');
            else if (e.key === 'Home') to(0, 'prev');
            else if (e.key === 'End') to(n - 1, 'next');
            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.endAlertTour(); }
        };
        document.addEventListener('keydown', onKey, true);
        const at = opts.at === undefined ? 0 : tourIndexOf(steps, opts.at);
        tour = {
            lists, scope, steps, i: at, back: TreeRenderer.getFocusPersonId(), onKey, min: false, opener: null,
            // Started anew: the range's saved place offered on the card; started at a place: none.
            resume: opts.at === undefined ? tourResumeOf(scope, steps) : null,
            focusAct: 'next', noteOpen: false, paused: false, watch: null, onBar: null, swipe: null,
        };
        if (opts.at !== undefined) saveTourPlace(tour);
        document.body.appendChild(box);
        // A window or a sheet from below opened or closed: the card hidden under it, back on the same step after.
        const t = tour;
        t.watch = new MutationObserver((records) => {
            if (tour !== t) return;
            for (const r of records) {
                r.addedNodes.forEach(n => {
                    if (n instanceof HTMLElement && n.classList.contains('modal-overlay')) t.watch?.observe(n, { attributes: true, attributeFilter: ['class'] });
                });
            }
            this.syncAlertTourPause();
        });
        t.watch.observe(document.body, { childList: true });
        document.querySelectorAll('.modal-overlay').forEach(n => t.watch?.observe(n, { attributes: true, attributeFilter: ['class'] }));
        if (typeof window.matchMedia === 'function') {
            const mq = window.matchMedia(MQ_PHONE_BAR);
            const onBar = (): void => { if (tour === t) void this.alertTourShow({ center: false }); };
            mq.addEventListener?.('change', onBar);
            t.onBar = () => mq.removeEventListener?.('change', onBar);
        }
        this.syncAlertTourPause();
        await this.alertTourShow();
        if (tour !== t) return;
        box.querySelector<HTMLElement>('[data-tour="next"], [data-tour="end"]')?.focus({ preventScroll: true });
    },

    /** A button of the tour's card. */
    runAlertTour(act: string, el: HTMLElement): void {
        const t = tour;
        if (!t) return;
        const st = t.steps[t.i];
        switch (act) {
            case 'prev': case 'next':
                if ((el as HTMLButtonElement).disabled) return;
                t.focusAct = act;
                void this.alertTourGo(act === 'prev' ? -1 : 1);
                return;
            case 'scope':
                this.toggleAlertTourScope();
                return;
            case 'min':
                t.min = !t.min;
                void this.alertTourShow({ focus: 'min' });
                return;
            case 'more': {
                t.noteOpen = !t.noteOpen;
                this.alertTourNotes();
                document.querySelector<HTMLElement>(`#${TOUR_ID} [data-tour="more"]`)?.focus({ preventScroll: true });
                return;
            }
            case 'resume':
                if (t.resume === null) return;
                void this.alertTourAt(t.resume);
                return;
            case 'person':
                if (!st) return;
                t.opener = 'person';
                this.showPersonReadDetail(st.pid, null);
                return;
            case 'story':
                if (!st) return;
                t.opener = 'story';
                this.clearDialogStack();
                this.pushDialog('person-story-modal');
                this.showPersonStoryDialog(st.pid);
                return;
            case 'start':
                // The last step's "What else works here ›": the tour ends there, the start opens again.
                if (t.i === t.steps.length - 1) forgetTourPlace(t.scope);
                this.endAlertTour();
                this.showBrowseStart({ reopen: this.browseStartSeen() });
                return;
            case 'end':
                // The end at the last person: the range's place is done with.
                if (t.i === t.steps.length - 1) forgetTourPlace(t.scope);
                this.endAlertTour();
                return;
        }
    },

    /** The tour's range changed (the card's list choice): its steps anew, from the range's first person. */
    async alertTourScope(scope: AlertTourScope): Promise<void> {
        const t = tour;
        if (!t) return;
        const steps = alertTourSteps(t.lists, scope);
        if (steps.length === 0) return;
        t.scope = scope;
        t.steps = steps;
        t.i = 0;
        t.noteOpen = false;
        t.resume = tourResumeOf(scope, steps);
        await this.alertTourShow();
        if (tour !== t) return;
        document.querySelector<HTMLElement>(`#${TOUR_ID} [data-tour="scope"]`)?.focus({ preventScroll: true });
    },

    /** The tour's range now ('all' or a list's id); null without a tour. */
    alertTourRange(): AlertTourScope | null {
        return tour?.scope ?? null;
    },

    isAlertTourOn(): boolean {
        return !!tour && !!document.getElementById(TOUR_ID);
    },

    /** One step back or on (not past the ends). */
    async alertTourGo(d: number): Promise<void> {
        if (!tour) return;
        await this.alertTourAt(tour.i + d);
    },

    /** The step `i` of the range (clamped to its ends), its place saved. */
    async alertTourAt(i: number): Promise<void> {
        const t = tour;
        if (!t) return;
        const k = Math.max(0, Math.min(t.steps.length - 1, i));
        if (k === t.i && t.resume === null) return;
        t.i = k;
        t.resume = null;
        t.noteOpen = false;
        saveTourPlace(t);
        await this.alertTourShow();
    },

    /**
     * A person of the tour's range: the tour moved to them (true); not in the
     * range or no tour: false (1221 §2, a mark on a card or the panel
     * Recommended during the tour).
     */
    alertTourGoTo(pid: PersonId): boolean {
        const t = tour;
        if (!t) return false;
        const k = t.steps.findIndex(st => st.pid === pid);
        if (k < 0) return false;
        t.i = k;
        t.resume = null;
        t.noteOpen = false;
        saveTourPlace(t);
        void this.alertTourShow();
        return true;
    },

    /** The card made small (a bubble opened beside it); not on a phone, which has no small card. */
    alertTourMinimize(): void {
        const t = tour;
        if (!t || t.min || isSheetView()) return;
        t.min = true;
        void this.alertTourShow({ center: false, focus: 'none' });
    },

    /**
     * The card of the step now, and the tree on its person. `center: false`:
     * the tree stays (the card only drawn anew); `focus`: the card's button
     * to focus ('none': the focus stays where it is).
     */
    async alertTourShow(opts: { center?: boolean; focus?: string } = {}): Promise<void> {
        const box = document.getElementById(TOUR_ID);
        const t = tour;
        if (!t || !box) return;
        const { steps, i } = t;
        const st = steps[i];
        const a = strings.lists.alert;
        const p = DataManager.getData().persons[st.pid];
        if (!p) return;
        const last = i === steps.length - 1;
        // The phone's bar (also held sideways): Konec · ‹ · Next › in one row, no small card.
        const compact = isSheetView();
        const phone = isMobile();
        const min = t.min && !compact;
        const years = cardYears(p, false, 'signs');
        const rel = giftRelation(st.pid);
        const name = listDisplayName(st.list);
        const sym = alertSymbolHtml(st.list.alert?.symbol ?? null);
        const part = (cls: string): HTMLElement => box.querySelector<HTMLElement>(`.${cls}`)!;
        const hadFocus = box.contains(document.activeElement);
        box.classList.toggle('is-min', min);
        box.dataset.pid = st.pid;
        if (min) {
            // One row: the list, "· the person" (all the live region says), the position, ‹ ›, larger.
            part('ua-tour-top').innerHTML = `${sym}<span class="ua-tour-list">${esc(name)}</span>`;
            part('ua-tour-progress').innerHTML = '';
            part('ua-tour-resume').hidden = true;
            part('ua-tour-live').innerHTML = `<span class="ua-tour-mname">· ${esc(shownName(p))}</span>`;
            part('ua-tour-more').hidden = true;
            part('ua-tour-acts').innerHTML = '';
            part('ua-tour-bar').innerHTML = `<span class="ua-tour-pos">${esc(a.tourPos(i + 1, steps.length))}</span>`
                + `<button type="button" class="secondary ua-tour-ibtn" data-tour="prev" aria-label="${esc(a.prev)}"${i === 0 ? ' disabled' : ''}>‹</button>`
                + `<button type="button" class="secondary ua-tour-ibtn" data-tour="next" aria-label="${esc(a.next)}"${last ? ' disabled' : ''}>›</button>`
                + `<button type="button" class="secondary ua-tour-ibtn ua-tour-min" data-tour="min" aria-expanded="false" aria-label="${esc(a.tourMax)}">${CHEV_UP}</button>`;
        } else {
            const also = st.also.length
                ? `<span class="ua-tour-also">· ${esc(a.tourAlso)} ${st.also.map(l => alertSymbolHtml(l.alert?.symbol ?? null)).join(' ')}</span>` : '';
            // A part per list of the range, as long as its share of the steps (no dot per person).
            const progress = alertTourProgress(steps, i)
                .map(pt => `<span style="flex: ${pt.n} 1 0"><b style="width: ${Math.round(pt.done * 1000) / 10}%"></b></span>`).join('');
            // More lists: the list's name chooses the range (a menu, a sheet on a phone); one list: its name.
            const listPart = t.lists.length > 1
                ? `<button type="button" class="ua-tour-scope" data-tour="scope" aria-haspopup="${compact ? 'dialog' : 'menu'}" aria-expanded="${!!document.getElementById(SCOPE_MENU_ID)}"`
                    + ` aria-label="${esc(a.tourScopeAria(name))}">${sym}<span class="ua-tour-list">${esc(name)}</span>`
                    + '<span class="ua-tour-chev" aria-hidden="true">▾</span></button>'
                : `${sym}<span class="ua-tour-list">${esc(name)}</span>`;
            const minBtn = compact ? ''
                : `<button type="button" class="secondary ua-tour-ibtn ua-tour-min" data-tour="min" aria-expanded="true" aria-label="${esc(a.tourMin)}">${CHEV_DOWN}</button>`;
            part('ua-tour-top').innerHTML = `${listPart}${also}<span class="ua-tour-pos">${esc(a.tourPos(i + 1, steps.length))}</span>${minBtn}`;
            part('ua-tour-progress').innerHTML = progress;
            // "Last time up to person 23. Continue from 23" while the tour has not stepped yet.
            const resume = part('ua-tour-resume');
            resume.hidden = t.resume === null;
            resume.innerHTML = t.resume === null ? ''
                : `${esc(a.tourLast(t.resume + 1))} <button type="button" class="st-link" data-tour="resume">${esc(a.tourResumeLink(t.resume + 1))}</button>`;
            // The list's note before the person; on a phone with the person's notes (folded together to 2 lines).
            const lnote = st.listNote ? `<div class="ua-tour-lnote">${esc(st.listNote)}</div>` : '';
            const notes = st.notes.map(n => `<div class="ua-tour-note">${esc(n)}</div>`).join('');
            const folded = phone ? lnote + notes : notes;
            part('ua-tour-live').innerHTML = (phone ? '' : lnote)
                + `<div class="ua-tour-name">${esc(shownName(p))}${years ? `<span class="ua-tour-years">${esc(years)}</span>` : ''}</div>`
                + (rel ? `<div class="ua-tour-rel">${esc(rel)}</div>` : '')
                + (folded ? `<div class="ua-tour-notes">${folded}</div>` : '');
            // To read on: the person's detail, their story when they have one (no editing here).
            const acts = [`<button type="button" class="st-link" data-tour="person">${esc(a.openPerson)}</button>`];
            if (personHasStory(DataManager.getData(), p)) {
                acts.push(`<button type="button" class="st-link" data-tour="story">${esc(strings.story.readerTitle)}</button>`);
            }
            // The last step of a file opened in view mode: "What else works here ›" back to the recipient's start (1221 §2).
            if (last && DataManager.isBrowseFromFile()) {
                acts.push(`<button type="button" class="st-link" data-tour="start">${esc(strings.browseStart.whatNext)}</button>`);
            }
            part('ua-tour-acts').innerHTML = acts.join('');
            const prev = compact
                ? `<button type="button" class="secondary ua-tour-ibtn" data-tour="prev" aria-label="${esc(a.prev)}"${i === 0 ? ' disabled' : ''}>‹</button>`
                : `<button type="button" class="secondary" data-tour="prev"${i === 0 ? ' disabled' : ''}>${esc(a.tourPrev)}</button>`;
            const keys = compact ? '' : `<span class="ua-tour-keys">${esc(a.tourKeys)}</span>`;
            // The last step: one way out, the primary End tour (no Close beside it).
            part('ua-tour-bar').innerHTML = last
                ? `${keys}${prev}<button type="button" class="primary" data-tour="end">${esc(a.tourEnd)}</button>`
                : (compact
                    ? `<button type="button" class="secondary ua-tour-end" data-tour="end" aria-label="${esc(a.tourEnd)}">${esc(a.tourEndShort)}</button>`
                    : `<button type="button" class="secondary ua-tour-end" data-tour="end">${esc(a.tourEnd)}</button>`)
                  + `${keys}${prev}<button type="button" class="primary" data-tour="next">${esc(a.tourNext)}</button>`;
            this.alertTourNotes();
        }
        // The focus where it was: the button stepped with (at an end the one beside it), or the one asked for.
        if (opts.focus !== 'none' && (opts.focus || hadFocus || document.activeElement === document.body)) {
            const want = opts.focus ?? t.focusAct;
            const usable = (act: string): HTMLElement | null => {
                const el = box.querySelector<HTMLButtonElement>(`[data-tour="${act}"]`);
                return el && !el.disabled ? el : null;
            };
            const order = want === 'prev' ? ['prev', 'next', 'end'] : want === 'next' ? ['next', 'end', 'prev'] : [want, 'next', 'end'];
            const el = order.map(usable).find(Boolean) ?? usable('min');
            if (!t.paused) el?.focus({ preventScroll: true });
        }
        if (opts.center === false) return;
        if (TreeRenderer.getFocusPersonId() !== st.pid) await TreeRenderer.setFocus(st.pid, true, undefined, { history: 'replace' });
        if (tour !== t) return;
        ZoomPan.centerOnPerson(st.pid, { avoid: document.getElementById(TOUR_ID) });
    },

    /** The person's notes folded to 4 lines (2 on a phone) with "Whole note" when longer, or unfolded. */
    alertTourNotes(): void {
        const t = tour;
        const box = document.getElementById(TOUR_ID);
        const more = box?.querySelector<HTMLElement>('.ua-tour-more');
        if (!t || !box || !more) return;
        const notes = box.querySelector<HTMLElement>('.ua-tour-notes');
        if (!notes) { more.hidden = true; more.innerHTML = ''; return; }
        // The whole height against the folded one (a clamped box reports no overflow of its own).
        notes.classList.remove('is-folded');
        const whole = notes.getBoundingClientRect().height;
        notes.classList.add('is-folded');
        const long = whole > notes.getBoundingClientRect().height + 1;
        notes.classList.toggle('is-folded', long && !t.noteOpen);
        more.hidden = !long;
        const a = strings.lists.alert;
        more.innerHTML = long
            ? `<button type="button" class="st-link" data-tour="more" aria-expanded="${t.noteOpen}">${esc(t.noteOpen ? a.tourNoteLess : a.tourNoteMore)}</button>` : '';
    },

    /**
     * A window or a sheet from below opened or closed over the tour (1221 §3):
     * the card hidden and inert under it; after, on the same step, the tree
     * back on its person when it went out of sight, the focus on the button
     * that opened the window (else on Next when the focus was lost).
     */
    syncAlertTourPause(): void {
        const t = tour;
        const box = document.getElementById(TOUR_ID);
        if (!t || !box) return;
        const paused = tourCovered(this.topActiveOverlay());
        box.inert = paused;
        if (paused) { t.paused = true; return; }
        const was = t.paused;
        t.paused = false;
        // A menu (the person's detail beside the card) is still open: the focus is its.
        if (document.querySelector('.context-menu')) return;
        const lost = !document.activeElement || document.activeElement === document.body;
        if (t.opener) {
            const el = box.querySelector<HTMLElement>(`[data-tour="${t.opener}"]`);
            t.opener = null;
            if (was || lost) el?.focus({ preventScroll: true });
        } else if (was && lost) {
            box.querySelector<HTMLElement>('[data-tour="next"], [data-tour="end"]')?.focus({ preventScroll: true });
        }
        if (!was) return;
        // The person moved out of sight meanwhile: the tree back on them.
        const pid = t.steps[t.i]?.pid;
        ensureCard(pid);
        const card = pid ? document.querySelector<HTMLElement>(`#tree-canvas .person-card[data-id="${CSS.escape(pid)}"]`) : null;
        const r = card?.getBoundingClientRect();
        const inView = !!r && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
        if (pid && !inView) {
            if (TreeRenderer.getFocusPersonId() !== pid || !TreeRenderer.isVisible(pid)) {
                void TreeRenderer.setFocus(pid, true, undefined, { history: 'replace' }).then(() => ZoomPan.centerOnPerson(pid, { avoid: document.getElementById(TOUR_ID) }));
            } else {
                ZoomPan.centerOnPerson(pid, { avoid: box });
            }
        }
    },

    /** The tour ended: the card gone, the focus back where it started (the recipient in a gift). */
    endAlertTour(restore = true): void {
        const t = tour;
        tour = null;
        this.closeAlertTourScope(false);
        document.getElementById(TOUR_ID)?.remove();
        if (!t) return;
        document.removeEventListener('keydown', t.onKey, true);
        t.watch?.disconnect();
        t.onBar?.();
        if (restore && t.back && DataManager.getData().persons[t.back] && TreeRenderer.getFocusPersonId() !== t.back) {
            void TreeRenderer.setFocus(t.back, true, undefined, { history: 'replace' }).then(() => ZoomPan.centerOnPerson(t.back!));
        } else if (restore && t.back) {
            ZoomPan.centerOnPerson(t.back);
        }
    },

    /** The card's list choice: opened, or closed when open. */
    toggleAlertTourScope(): void {
        if (document.getElementById(SCOPE_MENU_ID)) this.closeAlertTourScope();
        else this.openAlertTourScope();
    },

    /**
     * The tour's range to choose (1221 §1): "All lists · 58" and each list
     * with its count, the range chosen marked (the selection "Line"). A menu
     * above the list's name on a computer and a tablet, a sheet from below on
     * a phone (also held sideways).
     */
    openAlertTourScope(): void {
        const t = tour;
        const btn = document.querySelector<HTMLElement>(`#${TOUR_ID} [data-tour="scope"]`);
        if (!t || !btn) return;
        this.closeAlertTourScope(false);
        const a = strings.lists.alert;
        const all = alertTourSteps(t.lists, 'all').length;
        const opts: { scope: AlertTourScope; html: string }[] = [
            { scope: 'all', html: `<span class="ua-scope-name">${esc(a.tourScopeAll(all))}</span>` },
            ...t.lists.map(({ list, people }) => ({
                scope: list.id,
                html: `${alertSymbolHtml(list.alert?.symbol ?? null)}<span class="ua-scope-name">${esc(listDisplayName(list))}</span><span class="ua-scope-n">${people.length}</span>`,
            })),
        ];
        const choose = (scope: AlertTourScope): void => {
            if (scope === t.scope) { btn.focus({ preventScroll: true }); return; }
            void this.alertTourScope(scope);
        };
        if (isSheetView()) {
            // The sheet hides the card; after, the focus back on the list's name.
            t.opener = 'scope';
            const body = this.presentPortraitSheet(esc(a.tourScopeHead), {
                label: a.tourScopeHead,
                onClose: () => document.querySelector(`#${TOUR_ID} [data-tour="scope"]`)?.setAttribute('aria-expanded', 'false'),
            });
            const group = document.createElement('div');
            group.className = 'ua-scope-sheet';
            group.setAttribute('role', 'radiogroup');
            group.setAttribute('aria-label', a.tourScopeHead);
            group.innerHTML = opts.map(o => `<button type="button" class="bottom-sheet-item sel-opt ua-scope-row" data-sel-form="row" role="radio"`
                + ` aria-checked="${o.scope === t.scope}" data-scope="${esc(o.scope)}">${o.html}</button>`).join('');
            group.addEventListener('click', (e) => {
                const row = (e.target as HTMLElement).closest<HTMLElement>('[data-scope]');
                if (!row) return;
                this.hideBottomSheet();
                choose(row.dataset.scope as AlertTourScope);
            });
            body.appendChild(group);
            btn.setAttribute('aria-expanded', 'true');
            requestAnimationFrame(() => group.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true }));
            return;
        }
        const menu = document.createElement('div');
        menu.id = SCOPE_MENU_ID;
        menu.className = 'context-menu ua-scope-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', a.tourScopeHead);
        menu.innerHTML = opts.map(o => `<div class="context-menu-item sel-opt ua-scope-row" data-sel-form="row" role="menuitemradio" tabindex="-1"`
            + ` aria-checked="${o.scope === t.scope}" data-scope="${esc(o.scope)}">${o.html}</div>`).join('');
        document.body.appendChild(menu);
        // Above the list's name (the card is at the bottom), at its left edge.
        const r = btn.getBoundingClientRect();
        const h = menu.offsetHeight;
        const top = Math.max(8, r.top - h - 6);
        menu.style.top = `${Math.round(top)}px`;
        menu.style.left = `${Math.round(Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)))}px`;
        if (top + h > r.top - 6) menu.style.maxHeight = `${Math.max(120, Math.round(r.top - 14))}px`;
        btn.setAttribute('aria-expanded', 'true');
        btn.classList.add('is-open');
        const items = (): HTMLElement[] => [...menu.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
        menu.addEventListener('click', (e) => {
            const item = (e.target as HTMLElement).closest<HTMLElement>('[data-scope]');
            if (!item) return;
            this.closeAlertTourScope(false);
            choose(item.dataset.scope as AlertTourScope);
        });
        menu.addEventListener('keydown', (e) => {
            const list = items();
            const k = list.indexOf(document.activeElement as HTMLElement);
            const to = (j: number): void => { e.preventDefault(); list[(j + list.length) % list.length]?.focus(); };
            if (e.key === 'ArrowDown') to(k + 1);
            else if (e.key === 'ArrowUp') to(k - 1);
            else if (e.key === 'Home') to(0);
            else if (e.key === 'End') to(list.length - 1);
            else if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                if (k >= 0) { this.closeAlertTourScope(false); choose(list[k].dataset.scope as AlertTourScope); }
            } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                this.closeAlertTourScope();
            } else if (e.key === 'Tab') {
                // Tab goes on from the list's name.
                this.closeAlertTourScope();
            }
        });
        // A press beside the menu closes it (the name toggles it itself).
        const away = (e: PointerEvent): void => {
            const target = e.target as HTMLElement | null;
            if (!document.getElementById(SCOPE_MENU_ID)) { document.removeEventListener('pointerdown', away, true); return; }
            if (target?.closest?.(`#${SCOPE_MENU_ID}, #${TOUR_ID} [data-tour="scope"]`)) return;
            this.closeAlertTourScope(false);
        };
        document.addEventListener('pointerdown', away, true);
        (items().find(x => x.getAttribute('aria-checked') === 'true') ?? items()[0])?.focus({ preventScroll: true });
    },

    /** The list choice's menu closed (the focus back on the list's name when asked). */
    closeAlertTourScope(restoreFocus = true): void {
        const menu = document.getElementById(SCOPE_MENU_ID);
        if (!menu) return;
        menu.remove();
        const btn = document.querySelector<HTMLElement>(`#${TOUR_ID} [data-tour="scope"]`);
        btn?.setAttribute('aria-expanded', 'false');
        btn?.classList.remove('is-open');
        if (restoreFocus) btn?.focus({ preventScroll: true });
    },

    isAlertRecommendOpen(): boolean {
        return !!document.getElementById(REC_ID);
    },

    closeAlertRecommend(restoreFocus = true): void {
        const box = document.getElementById(REC_ID);
        if (!box) return;
        box.remove();
        const btn = document.getElementById(REC_BTN_ID);
        btn?.setAttribute('aria-expanded', 'false');
        if (restoreFocus && btn && !btn.hidden && btn.offsetParent) btn.focus({ preventScroll: true });
    },

    /** A person of the panel: the tree moved to them (the focus there when they are not drawn), their highlight's panel. */
    async showRecommendedPerson(pid: PersonId, listId: string | null): Promise<void> {
        // During the tour (1221 §2): the tour on the person (the range all lists when they are outside it), the panel closed.
        const t = tour;
        if (t) {
            this.closeAlertRecommend(false);
            if (this.alertTourGoTo(pid)) return;
            t.scope = 'all';
            t.steps = alertTourSteps(t.lists, 'all');
            if (this.alertTourGoTo(pid)) return;
        }
        if (isSheetView()) this.closeAlertRecommend(false);
        if (!TreeRenderer.isVisible(pid)) await TreeRenderer.setFocus(pid);
        ZoomPan.centerOnPerson(pid);
        this.openAlertPanel(pid, listId);
    },

    /**
     * The highlight's panel (spec 189 §8) by a person's mark: the lists as
     * tabs, the list's note, the person and their note, ‹ › through the
     * list's people; on a phone a sheet from below.
     */
    openAlertPanel(personId: PersonId, listId: string | null, trigger?: HTMLElement | null, opts: { where?: AlertCtx['where']; focus?: string } = {}): void {
        const where = opts.where ?? 'card';
        const marks = marksOf(personId, where);
        if (marks.length === 0) { this.closeAlertPanel(); return; }
        const keep = panel && panel.pid === personId ? panel : null;
        const chosen = marks.find(m => m.listId === (listId ?? keep?.listId)) ?? marks[0];
        const st: PanelState = { pid: personId, listId: chosen.listId, where, editing: !!keep?.editing && keep.listId === chosen.listId, sheet: isSheetView() };
        panel = st;
        const a = strings.lists.alert;
        const html = panelHtml(st, marks);
        let box: HTMLElement | null;
        if (st.sheet) {
            const open = document.querySelector<HTMLElement>('.bottom-sheet .ua-panel.ua-sheet');
            if (open) box = open;
            else {
                const body = this.presentPortraitSheet(esc(a.head), { label: a.head, onClose: () => { if (panel === st) panel = null; } });
                box = document.createElement('div');
                box.className = 'ua-panel ua-sheet';
                body.appendChild(box);
                this.bindAlertPanel(box);
            }
            box.innerHTML = html;
        } else {
            const t = trigger ?? panelTrigger(personId, where);
            if (!t) { panel = null; return; }
            box = openPanelTip(t, 'ua-panel', a.head, html);
            if (box) this.bindAlertPanel(box);
        }
        if (!box) { panel = null; return; }
        if (opts.focus) box.querySelector<HTMLElement>(opts.focus)?.focus({ preventScroll: true });
        if (st.editing) {
            const ta = box.querySelector<HTMLTextAreaElement>('#ua-p-ta');
            if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
        }
    },

    closeAlertPanel(): void {
        const st = panel;
        panel = null;
        if (!st) return;
        if (st.sheet) this.hideBottomSheet();
        else if (statusTipTrigger()) closeStatusTip();
    },

    bindAlertPanel(box: HTMLElement): void {
        box.addEventListener('click', (e) => {
            const el = (e.target as HTMLElement).closest<HTMLElement>('[data-ua]');
            if (!el || !panel) return;
            e.stopPropagation();
            this.runAlertPanel(el.dataset.ua ?? '', el);
        });
        box.addEventListener('keydown', (e) => {
            const st = panel;
            if (!st) return;
            const t = e.target as HTMLElement;
            if (t.id === 'ua-p-ta') {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.runAlertPanel('save', t); }
                return;
            }
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                void this.stepAlertPanel(e.key === 'ArrowLeft' ? -1 : 1);
            }
        });
        box.addEventListener('input', (e) => {
            const ta = e.target as HTMLTextAreaElement;
            if (ta.id !== 'ua-p-ta') return;
            const n = graphemeCount(ta.value);
            const c = box.querySelector<HTMLElement>('#ua-p-ta-n');
            if (c) {
                c.textContent = strings.lists.alert.count(n, ALERT_PERSON_NOTE_MAX);
                c.classList.toggle('is-over', n > ALERT_PERSON_NOTE_MAX);
            }
        });
    },

    runAlertPanel(act: string, el: HTMLElement): void {
        const st = panel;
        if (!st) return;
        const a = strings.lists.alert;
        const list = DataManager.getPersonList(st.listId);
        switch (act) {
            case 'tab':
                this.openAlertPanel(st.pid, el.dataset.list ?? null, null, { where: st.where, focus: `[data-ua="tab"][data-list="${CSS.escape(el.dataset.list ?? '')}"]` });
                return;
            case 'prev': case 'next':
                if (el.getAttribute('aria-disabled') === 'true') return;
                void this.stepAlertPanel(act === 'prev' ? -1 : 1);
                return;
            case 'note':
                st.editing = true;
                this.openAlertPanel(st.pid, st.listId, statusTipTrigger(), { where: st.where });
                return;
            case 'cancel':
                st.editing = false;
                this.openAlertPanel(st.pid, st.listId, statusTipTrigger(), { where: st.where, focus: '[data-ua="note"]' });
                return;
            case 'save': {
                const ta = document.getElementById('ua-p-ta') as HTMLTextAreaElement | null;
                st.editing = false;
                if (list && ta) {
                    const over = graphemeCount(ta.value.trim()) > ALERT_PERSON_NOTE_MAX;
                    if (DataManager.setPersonListNote(list.id, st.pid, ta.value)) this.showToast(a.savedToast(listDisplayName(list)));
                    if (over) this.showToast(a.noteClipped(ALERT_PERSON_NOTE_MAX));
                }
                // The card (or the Table) is drawn again with the note: the panel at its new mark.
                void TreeRenderer.renderAsync().then(() => {
                    if (panel === st) this.openAlertPanel(st.pid, st.listId, null, { where: st.where, focus: '[data-ua="note"]' });
                });
                return;
            }
            case 'tree': {
                this.closeAlertPanel();
                const group = list ? selectionGroup({ kind: 'list', listId: list.id }) : null;
                if (group) this.highlightGroup(group);
                return;
            }
            case 'list':
                this.closeAlertPanel();
                if (list) this.showPersonLists({ listId: list.id });
                return;
            case 'remove':
                this.closeAlertPanel();
                if (list) DataManager.removePersonsFromList(list.id, [st.pid]);
                return;
            case 'person':
                this.closeAlertPanel();
                this.showPersonReadDetail(st.pid, null);
                return;
        }
    },

    /** ‹ ›: the list's previous or next person, the tree moved to them (the focus there when they are not drawn). */
    async stepAlertPanel(dir: -1 | 1): Promise<void> {
        const st = panel;
        const list = st ? DataManager.getPersonList(st.listId) : undefined;
        if (!st || !list) return;
        const people = alertListPeople(DataManager.getLineageIndex(), list);
        const next = people[people.indexOf(st.pid) + dir];
        if (!next) return;
        st.editing = false;
        st.pid = next;
        if (st.where === 'card') {
            if (!TreeRenderer.isVisible(next)) {
                if (!st.sheet) closeStatusTip();
                await TreeRenderer.setFocus(next);
                if (panel !== st) panel = st;
            }
            ZoomPan.centerOnPerson(next);
        }
        this.openAlertPanel(next, st.listId, null, { where: st.where, focus: `[data-ua="${dir < 0 ? 'prev' : 'next'}"]` });
        // At the list's edge the arrow is unavailable: the focus on the other one.
        const box = document.querySelector<HTMLElement>(st.sheet ? '.ua-panel.ua-sheet' : '#status-tip');
        const f = document.activeElement as HTMLElement | null;
        if (box && f?.getAttribute('aria-disabled') === 'true') box.querySelector<HTMLElement>(`[data-ua="${dir < 0 ? 'next' : 'prev'}"]`)?.focus();
    },

    /** Open "Highlight…" for a person (not in a read-only tree). */
    showHighlightPerson(personId: PersonId): void {
        const p = DataManager.getData().persons[personId];
        if (!p || p.isPlaceholder || DataManager.listsReadOnly()) return;
        this.closeHighlightPerson(false);
        const lists = highlightLists();
        const inOne = lists.find(l => l.personIds?.includes(personId));
        const first = inOne ?? lists[0];
        const active = document.activeElement;
        hl = {
            pid: personId, mode: lists.length ? 'pick' : 'new', listId: first?.id ?? null,
            note: noteOf(inOne, personId), noteTouched: false,
            preset: null, other: '', otherErr: null, name: '', nameTouched: false,
            card: true, table: false, gift: false,
            opener: active instanceof HTMLElement ? active : null,
        };
        const a = strings.lists.alert;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active pln-overlay';
        overlay.id = DIALOG_ID;
        overlay.innerHTML = `<div class="modal modal--md pln-modal ua-modal" role="dialog" aria-modal="true" aria-labelledby="ua-dlg-title" data-dialog-kind="form">`
            + `<div class="modal-header pln-head"><h2 id="ua-dlg-title">${esc(a.dlgTitle)}</h2>`
            + `<button type="button" class="close-btn" data-act="close" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`
            + `<div class="modal-content ua-body"></div><div class="buttons ua-foot"></div></div>`;
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) this.closeHighlightPerson(); });
        overlay.addEventListener('click', (e) => this.onHighlightClick(e));
        overlay.addEventListener('input', (e) => this.onHighlightInput(e));
        overlay.addEventListener('keydown', (e) => {
            const t = e.target as HTMLElement;
            if (e.key === 'Enter' && (t.matches('input.ua-name, input.ua-input') || (t.matches('textarea') && (e.ctrlKey || e.metaKey)))) {
                e.preventDefault();
                this.confirmHighlightPerson();
            }
        });
        document.body.appendChild(overlay);
        this.pushDialog(DIALOG_ID);
        this.renderHighlightPerson();
        const focus = overlay.querySelector<HTMLElement>('.ua-pick[aria-selected="true"], .ua-chips .sel-opt, .ua-pick');
        focus?.focus({ preventScroll: true });
    },

    isHighlightPersonOpen(): boolean {
        return !!hl && !!document.getElementById(DIALOG_ID);
    },

    closeHighlightPerson(restoreFocus = true): void {
        const st = hl;
        hl = null;
        document.getElementById(DIALOG_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== DIALOG_ID);
        if (restoreFocus && st?.opener?.isConnected) st.opener.focus({ preventScroll: true });
    },

    /** Escape: the new highlight goes back to the lists (when there are any), else the dialog closes. */
    highlightPersonEscape(): void {
        if (hl?.mode === 'new' && highlightLists().length) {
            hl.mode = 'pick';
            this.renderHighlightPerson();
            document.querySelector<HTMLElement>(`#${DIALOG_ID} .ua-pick[aria-selected="true"]`)?.focus();
            return;
        }
        this.closeHighlightPerson();
    },

    renderHighlightPerson(): void {
        const st = hl;
        const body = document.querySelector<HTMLElement>(`#${DIALOG_ID} .ua-body`);
        const foot = document.querySelector<HTMLElement>(`#${DIALOG_ID} .ua-foot`);
        const p = st ? DataManager.getData().persons[st.pid] : undefined;
        if (!st || !body || !foot || !p) return;
        const a = strings.lists.alert;
        const years = cardYears(p, false, 'signs');
        const who = `<p class="ua-who"><b>${esc(shownName(p))}</b>${years ? ` ${esc(years)}` : ''}</p>`;
        const n = graphemeCount(st.note);
        const noteField = `<div class="ua-field"><label for="ua-dlg-note">${esc(a.personNote)}</label>`
            + `<textarea class="ua-ta" id="ua-dlg-note" rows="2" aria-describedby="ua-dlg-note-n">${esc(st.note)}</textarea>`
            + `<span class="ua-count${n > ALERT_PERSON_NOTE_MAX ? ' is-over' : ''}" id="ua-dlg-note-n">${esc(a.count(n, ALERT_PERSON_NOTE_MAX))}</span></div>`;
        const cancel = `<button type="button" class="secondary" data-act="close">${esc(strings.buttons.cancel)}</button>`;
        if (st.mode === 'pick') {
            const lists = highlightLists();
            const rows = lists.map(l => {
                const on = l.id === st.listId;
                const has = !!l.personIds?.includes(st.pid);
                const meta = has ? a.inList : a.pickMeta(l.personIds?.length ?? 0, !!l.alert?.gift);
                return `<button type="button" class="sel-opt ua-pick" data-sel-form="row" role="option" aria-selected="${on}" data-act="pick" data-list="${esc(l.id)}">`
                    + `${alertSymbolHtml(l.alert!.symbol)}<span class="ua-pick-name" title="${esc(listDisplayName(l))}">${esc(listDisplayName(l))}</span><span class="ua-pick-meta">${esc(meta)}</span></button>`;
            }).join('');
            const newRow = `<button type="button" class="sel-opt ua-pick is-new" data-sel-form="row" data-act="new"><span class="ua-sym" aria-hidden="true"></span><span class="ua-pick-name">${esc(a.newAlert)}</span></button>`;
            body.innerHTML = `${who}<div class="ua-field"><span class="ua-flabel" id="ua-dlg-pick">${esc(a.pickList)}</span>`
                + `<div class="ua-picks" role="listbox" aria-labelledby="ua-dlg-pick">${rows}</div>${newRow}</div>${noteField}`;
            const chosen = lists.find(l => l.id === st.listId);
            const already = !!chosen?.personIds?.includes(st.pid);
            foot.innerHTML = (already ? `<span class="ua-foot-left"><button type="button" class="pl-link is-danger" data-act="remove">${esc(a.remove)}</button></span>` : '')
                + cancel + `<button type="button" class="primary" data-act="ok"${chosen ? '' : ' disabled'}>${esc(already ? a.save : a.highlight)}</button>`;
            return;
        }
        const chips = ALERT_PRESETS.map(pr => `<button type="button" class="sel-opt" data-sel-form="chip" aria-pressed="${st.preset === pr}" data-act="preset" data-preset="${pr}">`
            + `${alertSymbolHtml({ t: 'emoji', v: PRESET_EMOJI[pr] })}<span>${esc(presetName(pr))}</span></button>`).join('')
            + `<button type="button" class="sel-opt" data-sel-form="chip" aria-pressed="${st.preset === 'other'}" data-act="preset" data-preset="other"><span>${esc(a.other)}</span></button>`;
        const sym = newSymbol(st);
        const other = st.preset === 'other'
            ? `<div class="ua-own-row"><input type="text" class="ua-input" id="ua-dlg-other" value="${esc(st.other)}" aria-label="${esc(`${a.emojiField} / ${a.shortTextField}`)}" autocomplete="off" spellcheck="false"${st.otherErr ? ' aria-invalid="true" aria-describedby="ua-dlg-other-err"' : ''}></div>`
                + (st.otherErr ? `<p class="ua-err" id="ua-dlg-other-err">${esc(st.otherErr)}</p>` : '')
                + (sym.flag ? `<button type="button" class="pl-link" data-act="flag" data-flag="${esc(sym.flag)}">${esc(a.useText(sym.flag))}</button>` : '')
            : '';
        const check = (key: 'card' | 'table' | 'gift', label: string): string =>
            `<label class="ua-check"><input type="checkbox" data-act="where" data-where="${key}"${st[key] ? ' checked' : ''}><span>${esc(label)}</span></label>`;
        body.innerHTML = `${who}<div class="ua-field"><span class="ua-flabel" id="ua-dlg-sym">${esc(a.symbol)}</span><div class="ua-chips" role="group" aria-labelledby="ua-dlg-sym">${chips}</div>${other}</div>`
            + `<div class="ua-field"><label for="ua-dlg-name">${esc(a.listName)}</label><input type="text" class="ua-name" id="ua-dlg-name" maxlength="200" value="${esc(st.name)}" autocomplete="off"></div>`
            + `<div class="ua-field" role="group" aria-labelledby="ua-dlg-where"><span class="ua-flabel" id="ua-dlg-where">${esc(a.whereShort)}</span><div class="ua-row">${check('card', a.card)}${check('table', a.table)}${check('gift', a.gift)}</div>`
            + `<span class="ua-hint">${esc(a.newHint)}</span></div>${noteField}`;
        const back = highlightLists().length ? `<span class="ua-foot-left"><button type="button" class="pl-link" data-act="back">${esc(a.back)}</button></span>` : '';
        foot.innerHTML = back + cancel + `<button type="button" class="primary" data-act="ok"${st.name.trim() ? '' : ' disabled'}>${esc(a.createHighlight)}</button>`;
    },

    onHighlightClick(e: MouseEvent): void {
        const st = hl;
        const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
        if (!st || !el) return;
        const a = strings.lists.alert;
        switch (el.dataset.act) {
            case 'close': this.closeHighlightPerson(); return;
            case 'ok': this.confirmHighlightPerson(); return;
            case 'pick': {
                st.listId = el.dataset.list ?? null;
                const list = st.listId ? DataManager.getPersonList(st.listId) : undefined;
                if (!st.noteTouched) st.note = noteOf(list, st.pid);
                this.renderHighlightPerson();
                document.querySelector<HTMLElement>(`#${DIALOG_ID} .ua-pick[data-list="${CSS.escape(st.listId ?? '')}"]`)?.focus();
                return;
            }
            case 'new':
                st.mode = 'new';
                if (!st.noteTouched) st.note = '';
                this.renderHighlightPerson();
                document.querySelector<HTMLElement>(`#${DIALOG_ID} .ua-chips .sel-opt`)?.focus();
                return;
            case 'back':
                st.mode = 'pick';
                this.renderHighlightPerson();
                document.querySelector<HTMLElement>(`#${DIALOG_ID} .ua-pick[aria-selected="true"]`)?.focus();
                return;
            case 'preset': {
                const pr = el.dataset.preset as PersonListAlertPreset | 'other';
                st.preset = st.preset === pr ? null : pr;
                st.otherErr = null;
                if (!st.nameTouched) st.name = st.preset && st.preset !== 'other' ? presetName(st.preset) : '';
                this.renderHighlightPerson();
                const next = st.preset === 'other' ? `#ua-dlg-other` : `.ua-chips [data-preset="${pr}"]`;
                document.querySelector<HTMLElement>(`#${DIALOG_ID} ${next}`)?.focus();
                return;
            }
            case 'flag':
                st.other = el.dataset.flag ?? '';
                st.otherErr = null;
                this.renderHighlightPerson();
                document.getElementById('ua-dlg-other')?.focus();
                return;
            case 'where': {
                const key = el.dataset.where as 'card' | 'table' | 'gift';
                if (el instanceof HTMLInputElement) st[key] = el.checked;
                return;
            }
            case 'remove': {
                // Out of the list (its note goes with it); the list's own toast offers Undo.
                const list = st.listId ? DataManager.getPersonList(st.listId) : undefined;
                this.closeHighlightPerson();
                if (list) DataManager.removePersonsFromList(list.id, [st.pid]);
                return;
            }
        }
    },

    onHighlightInput(e: Event): void {
        const st = hl;
        const el = e.target as HTMLInputElement | HTMLTextAreaElement;
        if (!st) return;
        if (el.id === 'ua-dlg-note') {
            st.note = el.value;
            st.noteTouched = true;
            const n = graphemeCount(el.value);
            const c = document.getElementById('ua-dlg-note-n');
            if (c) {
                c.textContent = strings.lists.alert.count(n, ALERT_PERSON_NOTE_MAX);
                c.classList.toggle('is-over', n > ALERT_PERSON_NOTE_MAX);
            }
        } else if (el.id === 'ua-dlg-name') {
            st.name = el.value;
            st.nameTouched = true;
            const ok = document.querySelector<HTMLButtonElement>(`#${DIALOG_ID} [data-act="ok"]`);
            if (ok) ok.disabled = !st.name.trim();
        } else if (el.id === 'ua-dlg-other') {
            st.other = el.value;
            if (st.otherErr) {
                st.otherErr = null;
                el.removeAttribute('aria-invalid');
                el.removeAttribute('aria-describedby');
                document.getElementById('ua-dlg-other-err')?.remove();
            }
        }
    },

    /** Highlight (into the chosen list), Save (the note of a person in it already), or Create and highlight. */
    confirmHighlightPerson(): void {
        const st = hl;
        if (!st) return;
        const a = strings.lists.alert;
        const over = graphemeCount(st.note.trim()) > ALERT_PERSON_NOTE_MAX;
        if (st.mode === 'pick') {
            const list = st.listId ? DataManager.getPersonList(st.listId) : undefined;
            if (!list) return;
            this.closeHighlightPerson();
            if (list.personIds?.includes(st.pid)) {
                if (DataManager.setPersonListNote(list.id, st.pid, st.note)) this.showToast(a.savedToast(listDisplayName(list)));
            } else {
                DataManager.highlightPerson(st.pid, { listId: list.id }, st.note);
            }
            if (over) this.showToast(a.noteClipped(ALERT_PERSON_NOTE_MAX));
            return;
        }
        const name = st.name.trim();
        if (!name) return;
        const sym = newSymbol(st);
        if (sym.err) {
            st.otherErr = sym.err;
            this.renderHighlightPerson();
            document.getElementById('ua-dlg-other')?.focus();
            return;
        }
        const preset = st.preset && st.preset !== 'other' ? st.preset : undefined;
        this.closeHighlightPerson();
        DataManager.highlightPerson(st.pid, {
            create: { name, alert: { on: true, symbol: sym.symbol, ...(preset ? { preset } : {}), where: { card: st.card, table: st.table }, gift: st.gift } },
        }, st.note);
        if (over) this.showToast(a.noteClipped(ALERT_PERSON_NOTE_MAX));
    },
});
