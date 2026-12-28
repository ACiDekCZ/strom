/**
 * The dialog Lists (spec 084 §2, §15, §16; spec 191 §5): every list of the
 * tree in one place, of people, of houses and of files (the detail of the
 * last two is in ./item-lists-ui.ts; their rows stand in the people's place
 * here, a row's key where a person's id is). On the left the overview (by name or by change, a search
 * from 9 lists), on the right the chosen list: its name (edited in place),
 * its kind, its rule, what it says of its people (the tiles) and its people.
 * On a phone (and a phone held sideways) the two take turns on the whole
 * screen: the overview, then the list with ‹ back.
 *
 * Every change goes through DataManager (one undo step each, the main window
 * writes); a read-only tree (an exported page, a locked tree) shows the
 * lists without any way to change them — the actions are not there at all.
 *
 * What other parts add (the New list dialog, Edit rule…, Add person…, the
 * Table's scope, more rows of ⋯) comes through ./person-list-hooks.ts.
 * A fixed list in the manual order is arranged by the handle (a mouse or a
 * finger), by Alt+↑/↓ on a focused row and by Move up / down in a person's
 * ⋯ (the only way on a phone, which draws no handle). A checklist ticks its
 * people off and shows All / Left / Done.
 */

import { slideshowItemsOf, slideshowTreeId } from './slideshow-dialog.js';
import { readSlideshowPrefs } from './slideshow-prefs.js';
import { livingPersonIds } from '../privacy.js';
import { DataManager } from '../data.js';
import { strings, getCurrentLanguage } from '../strings.js';
import type { ItemListSort, PersonId, PersonList, PersonListAlert, PersonListSort } from '../types.js';
import {
    foldListName, itemsByRule, listDisplayName, listGenerations, listIsAuto, listKind, listPersonIds, listRuleLabel, listSummary, proposedSet, ruleBroken,
    PERSON_LIST_SORTS, type ListKind,
} from '../person-lists.js';
import { addedTime } from '../person-lists-data.js';
import { listTemplateName } from '../person-list-templates.js';
import { customMissing, listUsedBy, type MissingRef } from '../person-list-rules.js';
import { shownName } from '../person-name.js';
import { cardYears } from '../card-fields.js';
import { ITEM_LIST_ICON, listKindIcon, LIST_KIND_COLOR } from './list-kind-icon.js';
import { itemRuleRows, personListHooks, type ListMenuRow } from './person-list-hooks.js';
import { uiModule } from './module.js';
import { alertOn, alertSectionHtml, personNoteHtml, presetsFor, symbolMenuHtml, type SymbolMenuState } from './person-list-alert-detail.js';
import { alertSymbolHtml, flagText, PRESET_EMOJI, presetName } from '../person-list-alerts.js';
import { ALERT_NOTE_MAX, ALERT_PERSON_NOTE_MAX, cleanEmoji, cleanShortText, FLAG_LETTER, graphemeCount } from '../person-lists-data.js';
import { PENDING_PREFIX, pendingListDetailHtml, pendingRowHtml } from './person-list-agent-ui.js';
import {
    confirmAllHtml, confirmButtonHtml, noneFoundHtml, peopleFilterHtml, peopleFilterOpts, proposedSourcesHtml, proposedSrHtml, proposedTagHtml,
    removedLinkHtml, removedMenuHtml, removedPeopleOf, requestRowHtml, reviewIds, shownPeopleFilter, sourcesByRef, type PeopleFilter,
    type RemovedPerson, type RequestRowOpts,
} from './person-list-agent-detail.js';
import type { PersonListAlertPreset } from '../types.js';
import { isItemList, listKindOf, type ItemList, type ItemListKind } from '../list-kinds.js';
import { ITEM_SORTS, itemListAlert, itemListSort } from '../item-lists.js';
import { countShown, itemAlertOn, itemListDetailHtml, itemListMeta, itemRows, listNothingToShow, openListInMaterials, resetItemRows, type ItemRow } from './item-lists-ui.js';
import { sayItemListRefused } from './item-list-add.js';
import { MATERIALS_EVENT, primeMaterials } from '../materials.js';

const OVERLAY_ID = 'person-lists-modal';
/** People rows drawn in the detail at most (16b): the rest is in the Table. */
export const LIST_DETAIL_ROWS = 200;
/** From this many lists the overview has a search (2d). */
const SEARCH_FROM = 9;
/** The version from which a person's date added is recorded. */
const ADDED_SINCE = '3.30';
/** The phone, and a phone held sideways: the overview and the list take turns. */
const NARROW_QUERY = '(max-width: 640px), (max-width: 1024px) and (max-height: 500px) and (orientation: landscape)';

type Order = 'name' | 'change';
/** What the overview shows: every list, or those of one kind (spec 191 §5). */
type KindFilter = 'all' | 'people' | ItemListKind;
const KIND_FILTERS: readonly KindFilter[] = ['all', 'people', 'houses', 'media'];
/** What a checklist shows (§13): everyone, those left, those done; any list with the agent's proposals: those to check (spec 190 §6). */
type DoneFilter = PeopleFilter;

interface ListsState {
    selId: string | null;
    order: Order;
    kinds: KindFilter;
    search: string;
    /** On a narrow screen: the overview or the chosen list. */
    view: 'list' | 'detail';
    renaming: boolean;
    draft: string;
    /** The open popup: a list's ⋯ (by its anchor), the sort choice or a person's ⋯. */
    menu: { kind: 'list'; listId: string; from: 'row' | 'detail'; sub?: string } | { kind: 'sort' } | { kind: 'person'; pid: PersonId }
        | ({ kind: 'symbol'; listId: string } & SymbolMenuState) | { kind: 'removed' } | null;
    /** The list's note being typed (spec 189 §3): saved on leaving the field or Ctrl+Enter. */
    noteDraft: { listId: string; text: string } | null;
    /** A person's note being edited in place. */
    pnote: { listId: string; pid: PersonId; text: string } | null;
    /** A checklist's view of its people (back to All when another list is chosen). */
    filter: DoneFilter;
    /** The person row that takes the keyboard in the manual order (one tab stop). */
    focusPid: PersonId | null;
    /** The grid of Highlight unfolded by "Edit ›" (spec 189 K1.13 §2.5); kept until another list is chosen. */
    uaOpen: boolean;
    /** The rule or the brief unfolded by "Whole rule ›" / "Whole brief ›" (§2.3); kept until another list is chosen. */
    ruleWhole: 'rule' | 'req' | null;
    /** The list the two above belong to. */
    foldOf: string | null;
}

/** A row being dragged by its handle (§5): where it started and where it would land. */
interface DragState {
    listId: string;
    pid: PersonId;
    pointerId: number;
    row: HTMLElement;
    box: HTMLElement;
    line: HTMLElement;
    startY: number;
    startScroll: number;
    /** Land before this person, else after `after` (the end of the drawn rows). */
    before: PersonId | null;
    after: PersonId | null;
    cleanup: () => void;
}

let state: ListsState | null = null;
let unsubscribe: (() => void) | null = null;
let renderQueued = false;
let narrowMql: MediaQueryList | null = null;
let drag: DragState | null = null;
/** A redraw asked for while a row is dragged: done when it lands. */
let renderAfterDrag = false;

function esc(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function isNarrow(): boolean {
    return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(NARROW_QUERY).matches;
}

function fmtNum(n: number): string {
    return n.toLocaleString(getCurrentLanguage());
}

/** "12. 11." / "12 Nov" (with the year when it is not this year). */
function shortDate(iso: string | undefined, withYear = false): string {
    const t = addedTime(iso);
    if (!Number.isFinite(t)) return '';
    const d = new Date(t);
    const lang = getCurrentLanguage();
    const year = withYear || d.getFullYear() !== new Date().getFullYear();
    const opts: Intl.DateTimeFormatOptions = lang === 'en'
        ? { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }
        : { day: 'numeric', month: 'numeric', ...(year ? { year: 'numeric' } : {}) };
    return d.toLocaleDateString(lang, opts);
}

/** Where a list came from, in words: a template or the agent, with the day (spec 136 §8); '' for a list made by hand. */
export function listOriginText(list: PersonList): string {
    const t = strings.lists;
    const o = list.origin;
    if (o?.by === 'template') return t.origin.template(listTemplateName(o), shortDate(o.at, true));
    return o?.by === 'agent' ? t.origin.agent(shortDate(o.at, true)) : '';
}

function kindWord(kind: ListKind): string {
    return strings.lists.kind[kind];
}

/** The overview's order: by name (the language's collation) or by the latest change. */
function orderedLists(lists: PersonList[], order: Order): PersonList[] {
    const collator = new Intl.Collator(getCurrentLanguage(), { sensitivity: 'base', numeric: true });
    const out = lists.slice();
    if (order === 'name') out.sort((a, b) => collator.compare(listDisplayName(a), listDisplayName(b)));
    else out.sort((a, b) => (addedTime(b.updated) || 0) - (addedTime(a.updated) || 0) || collator.compare(listDisplayName(a), listDisplayName(b)));
    return out;
}

/** A list of the dialog, of any kind. */
function anyList(id: string): PersonList | undefined {
    return DataManager.getPersonList(id) ?? DataManager.getItemList(id);
}

/** Every list of the dialog: of people, then of houses and of files. */
function allLists(): PersonList[] {
    const items = DataManager.getItemLists();
    return items.length ? [...DataManager.getPersonLists(), ...items] : DataManager.getPersonLists();
}

/** The highlight of a list of any kind. */
function alertOf(list: PersonList): PersonListAlert | undefined {
    return isItemList(list) ? itemListAlert(list) ?? undefined : list.alert;
}

/** Change the highlight of a list of any kind: one undo step. */
function changeAlert(listId: string, patch: Partial<PersonListAlert>, opts: { name?: string; toast?: string }): void {
    if (DataManager.getItemList(listId)) DataManager.changeItemListAlert(listId, patch, opts);
    else DataManager.setPersonListAlert(listId, patch, opts);
}

/** The kinds of lists the tree has; the switch of kinds is offered from two of them. */
function listKinds(pending: number): Set<KindFilter> {
    const out = new Set<KindFilter>(DataManager.getItemLists().map(l => l.kind));
    if (pending || DataManager.getPersonLists().length) out.add('people');
    return out;
}

/** The lists the overview shows: of the kind chosen, in its order, narrowed by the search (without diacritics). */
function shownLists(st: ListsState): PersonList[] {
    const all = orderedLists(allLists().filter(l => st.kinds === 'all' || listKindOf(l) === st.kinds), st.order);
    const q = foldListName(st.search);
    return q ? all.filter(l => foldListName(listDisplayName(l)).includes(q)) : all;
}

/** The first reference of an automatic list's custom rule no longer in the tree (spec 136 §11), or null. */
function listMissing(list: PersonList): MissingRef | null {
    return list.custom && listIsAuto(list) ? customMissing(DataManager.getLineageIndex(), list.custom)[0] ?? null : null;
}

/** The line under a list's name in the overview: its kind and what tells it apart; the agent's proposals to check at the end (spec 190 §6). */
function rowMeta(list: PersonList, review = false): string {
    const base = rowMetaBase(list);
    const n = review && !listIsAuto(list) ? list.proposed?.length ?? 0 : 0;
    return n ? `${base} · ${strings.lists.agent.metaReview(n)}` : base;
}

function rowMetaBase(list: PersonList): string {
    const kind = listKind(list);
    const index = DataManager.getLineageIndex();
    const gone = listMissing(list);
    // A list that highlights says so after its kind (spec 189 §1).
    const word = list.alert?.on ? `${kindWord(kind)} · ${strings.lists.alert.kindWord}` : kindWord(kind);
    if (gone) return `${word} · ${strings.lists.rules.missingRef[gone.kind]}`;
    if (kind === 'auto') return `${word} · ${listRuleLabel(list, index)}`;
    if (kind === 'work') {
        const s = listSummary(index, list);
        return `${word} · ${strings.lists.left(s.left ?? 0, s.persons)}`;
    }
    const d = shortDate(list.updated);
    return d ? `${word} · ${strings.lists.changed(d)}` : word;
}

const DOTS = '<span aria-hidden="true">⋯</span>';

/** The people of a checklist ticked off (only those still in the list). */
function doneSet(list: PersonList, ids: readonly PersonId[]): Set<PersonId> {
    if (!list.checklist || listIsAuto(list) || !list.done?.length) return new Set();
    const inList = new Set(ids);
    return new Set(list.done.filter(id => inList.has(id)));
}

/** The people a checklist shows under All / Left / Done, any list under To check (else all). */
function filteredIds(list: PersonList, ids: PersonId[], filter: DoneFilter, proposed: ReadonlySet<PersonId>): PersonId[] {
    if (filter === 'review') return reviewIds(ids, proposed);
    if (!list.checklist || listIsAuto(list) || filter === 'all') return ids;
    const done = doneSet(list, ids);
    return ids.filter(id => done.has(id) === (filter === 'done'));
}

/**
 * The manual order with `pid` put before `before` (else after `after`, else
 * at the end); null when nothing changes.
 */
function placedOrder(order: readonly PersonId[], pid: PersonId, before: PersonId | null, after: PersonId | null): PersonId[] | null {
    if (!order.includes(pid) || before === pid || after === pid) return null;
    const out = order.filter(id => id !== pid);
    const at = before && out.includes(before) ? out.indexOf(before)
        : after && out.includes(after) ? out.indexOf(after) + 1 : out.length;
    out.splice(at, 0, pid);
    return out.every((id, i) => id === order[i]) ? null : out;
}

export const personListsMethods = uiModule({
    /**
     * Open the dialog Lists of people (⋯ › Lists of people…, More on a
     * phone). `listId` chooses a list (on a phone: its detail); `rename`
     * opens its name for editing (a list just made).
     */
    showPersonLists(opts: { listId?: string; rename?: boolean; kind?: ItemListKind } = {}): void {
        const reopen = !!state && !!document.getElementById(OVERLAY_ID);
        if (!reopen) {
            state = {
                selId: null, order: 'name', kinds: 'all', search: '', view: 'list', renaming: false, draft: '', menu: null, filter: 'all', focusPid: null, noteDraft: null, pnote: null,
                uaOpen: false, ruleWhole: null, foldOf: null,
            };
        }
        const st = state!;
        const kinds = listKinds(this.pendingPersonLists().length);
        if (opts.kind) st.kinds = kinds.size > 1 ? opts.kind : 'all';
        const asked = opts.listId ? anyList(opts.listId) : undefined;
        if (opts.listId && asked) {
            // A list the chosen kind hides: every kind again.
            if (st.kinds !== 'all' && listKindOf(asked) !== st.kinds) st.kinds = 'all';
            if (st.selId !== opts.listId) { st.filter = 'all'; st.focusPid = null; }
            st.selId = opts.listId;
            st.view = 'detail';
            st.search = '';
        }
        st.menu = null;
        st.renaming = false;
        if (opts.rename && st.selId && !DataManager.listsReadOnly()) {
            st.renaming = true;
            st.draft = listDisplayName(anyList(st.selId)!);
        }
        // The names and dates of the research's files (kept in this browser): the dialog draws them as they come.
        if (!reopen) { resetItemRows(); this.openPersonListsOverlay(); this.primeItemListFiles(); }
        this.renderPersonLists();
        if (!reopen || opts.rename) this.focusPersonLists(st.renaming ? '[data-key="name-input"]' : null);
    },

    /** Build the overlay and start following the tree's changes. */
    openPersonListsOverlay(): void {
        document.getElementById(OVERLAY_ID)?.remove();
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active pl-overlay';
        overlay.id = OVERLAY_ID;
        overlay.innerHTML = `<div class="modal modal--lg pl-modal" role="dialog" aria-modal="true" aria-labelledby="pl-title" data-dialog-kind="info" data-skeleton="skip"></div>`
            + `<div class="pl-live" role="status" aria-live="polite"></div>`;
        document.body.appendChild(overlay);
        overlay.addEventListener('mousedown', (e) => {
            if (e.target === overlay) this.closePersonLists();
        });
        overlay.addEventListener('click', (e) => this.onPersonListsClick(e));
        overlay.addEventListener('keydown', (e) => this.onPersonListsKey(e));
        overlay.addEventListener('input', (e) => this.onPersonListsInput(e));
        overlay.addEventListener('focusout', (e) => this.onPersonListsFocusOut(e));
        overlay.addEventListener('pointerdown', (e) => this.onPersonListsPointerDown(e));
        this.clearDialogStack();
        this.pushDialog(OVERLAY_ID);
        const refresh = (): void => this.queuePersonListsRender();
        const offSaved = DataManager.onTreeSaved(refresh);
        window.addEventListener('strom:data-changed', refresh);
        window.addEventListener('strom:tree-switched', refresh);
        const files = (): void => { resetItemRows(); refresh(); };
        window.addEventListener(MATERIALS_EVENT, files);
        narrowMql = window.matchMedia ? window.matchMedia(NARROW_QUERY) : null;
        narrowMql?.addEventListener?.('change', refresh);
        // "Whole rule ›" follows whether the rule's words fit (§2.3) as the window changes.
        const measure = (): void => this.measurePersonListRule();
        window.addEventListener('resize', measure);
        unsubscribe = () => {
            offSaved();
            window.removeEventListener('resize', measure);
            window.removeEventListener('strom:data-changed', refresh);
            window.removeEventListener(MATERIALS_EVENT, files);
            window.removeEventListener('strom:tree-switched', refresh);
            narrowMql?.removeEventListener?.('change', refresh);
            narrowMql = null;
        };
    },

    /** The research's files of a tree with a list of files, read from this browser's copy when they are not yet. */
    primeItemListFiles(): void {
        const ctx = DataManager.getItemLists('media').length ? this.materialsContext() : null;
        if (!ctx?.caps.list) return;
        void primeMaterials(ctx.treeId).then(rec => {
            if (!rec || !state) return;
            resetItemRows();
            this.queuePersonListsRender();
        });
    },

    /**
     * A rule on one line shows "Whole rule ›" only when its words do not fit (spec 189 K1.13 §2.3): `.has-more` on
     * the rule, measured after drawing.
     */
    measurePersonListRule(): void {
        const rules = document.querySelectorAll<HTMLElement>(`#${OVERLAY_ID} .pl-rule.is-line:not(.pa-req)`);
        for (const rule of rules) {
            const words = rule.querySelector<HTMLElement>('.pl-rule-t');
            rule.classList.toggle('has-more', !!words && words.scrollWidth > words.clientWidth + 1);
        }
    },

    /** The chosen row's id (a list's, or `pending:<id>` of a list the agent is making), or null. */
    personListsSelId(): string | null {
        return state?.selId ?? null;
    },

    isPersonListsOpen(): boolean {
        return !!document.getElementById(OVERLAY_ID);
    },

    closePersonLists(): void {
        drag?.cleanup();
        drag = null;
        document.getElementById(OVERLAY_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(id => id !== OVERLAY_ID);
        unsubscribe?.();
        unsubscribe = null;
        state = null;
    },

    /** Escape: an open menu, then the name being edited, then the dialog. */
    personListsEscape(): void {
        const st = state;
        if (!st) return;
        if (drag) {
            this.endPersonListDrag(false);
            return;
        }
        // A person's note being edited: put back as it was (spec 189 §3).
        if (st.pnote) {
            const pid = st.pnote.pid;
            st.pnote = null;
            this.renderPersonLists();
            this.focusPersonNote(pid);
            return;
        }
        // The field of another emoji or a short text: back to the symbols.
        if (st.menu?.kind === 'symbol' && st.menu.mode !== 'main') {
            st.menu = { ...st.menu, mode: 'main', draft: '', err: null, flag: null };
            this.renderPersonLists();
            this.focusPersonLists('.ua-symmenu .pl-menu-item');
            return;
        }
        if (st.menu?.kind === 'list' && st.menu.sub) {
            const back = st.menu.sub;
            st.menu = { ...st.menu, sub: undefined };
            this.renderPersonLists();
            this.focusPersonLists(`[data-act="menu-sub"][data-run="${CSS.escape(back)}"]`);
            return;
        }
        if (st.menu) {
            const back = st.menu.kind === 'sort' ? '[data-act="sort"]'
                : st.menu.kind === 'symbol' ? '[data-act="ua-sym"]'
                : st.menu.kind === 'person' ? `[data-key="pdots-${CSS.escape(st.menu.pid)}"]`
                : st.menu.kind === 'removed' ? '[data-act="pa-removed"]'
                    : st.menu.from === 'detail' ? '[data-act="menu-detail"]' : null;
            st.menu = null;
            this.renderPersonLists();
            this.focusPersonLists(back);
            return;
        }
        if (st.renaming) {
            st.renaming = false;
            this.renderPersonLists();
            this.focusPersonLists(isNarrow() ? '[data-act="menu-detail"]' : '[data-key="name"]');
            return;
        }
        this.closePersonLists();
    },

    queuePersonListsRender(): void {
        if (renderQueued) return;
        renderQueued = true;
        requestAnimationFrame(() => {
            renderQueued = false;
            if (drag) { renderAfterDrag = true; return; }
            if (state && this.isPersonListsOpen()) this.renderPersonLists();
        });
    },

    /** Draw the dialog from the state, keeping the keyboard focus on the same control. */
    renderPersonLists(): void {
        const st = state;
        const modal = document.querySelector<HTMLElement>(`#${OVERLAY_ID} .pl-modal`);
        if (!st || !modal) return;
        const active = document.activeElement as HTMLElement | null;
        const focusKey = active && modal.contains(active) ? active.dataset.key ?? null : null;
        const caret = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active.selectionStart : null;
        const detailScroll = modal.querySelector<HTMLElement>('.pl-detail')?.scrollTop ?? 0;
        const listScroll = modal.querySelector<HTMLElement>('.pl-rows')?.scrollTop ?? 0;
        const peopleScroll = modal.querySelector<HTMLElement>('.pl-people')?.scrollTop ?? 0;

        const all = allLists();
        const kinds = listKinds(this.pendingPersonLists().length);
        if (kinds.size < 2) st.kinds = 'all';
        const shown = shownLists(st);
        const narrow = isNarrow();
        // A list the agent is making (spec 190 §4): its row stays chosen while it waits.
        const pend = this.pendingPersonLists();
        const pendSel = this.pendingPersonListOf(st.selId);
        // A waiting list that came with the tree (§4): its row's choice moves to it, also when this render comes first.
        if (st.selId?.startsWith(PENDING_PREFIX) && !pendSel && all.some(l => l.id === st.selId!.slice(PENDING_PREFIX.length))) {
            st.selId = st.selId.slice(PENDING_PREFIX.length);
        }
        // The chosen list: kept while it exists; else the one in its place, else the first.
        if (st.selId && !pendSel && !all.some(l => l.id === st.selId)) {
            st.selId = shown[0]?.id ?? null;
            st.renaming = false;
            if (narrow) st.view = 'list';
        }
        // A list the chosen kind does not show: the first shown one instead.
        const selList = st.selId ? all.find(l => l.id === st.selId) : undefined;
        if (st.kinds !== 'all' && ((selList && listKindOf(selList) !== st.kinds) || (pendSel && st.kinds !== 'people'))) {
            st.selId = shown[0]?.id ?? null;
            st.renaming = false;
            if (narrow) st.view = 'list';
        }
        if (!st.selId && !narrow) st.selId = shown[0]?.id ?? null;
        if (narrow && (!st.selId || (all.length === 0 && !pendSel))) st.view = 'list';
        const sel = st.selId ? all.find(l => l.id === st.selId) ?? null : null;
        if (st.menu?.kind === 'list' && !all.some(l => l.id === (st.menu as { listId: string }).listId)) st.menu = null;
        const items = sel && isItemList(sel) ? sel : null;
        const rows = items ? itemRows(this, items) : [];
        if (items) {
            if (st.menu?.kind === 'person' && !rows.some(r => r.id === (st.menu as { pid: string }).pid) || st.menu?.kind === 'person' && itemsByRule(items)) st.menu = null;
        } else if (st.menu?.kind === 'person' && !(sel && !listIsAuto(sel) && sel.personIds?.includes(st.menu.pid))) st.menu = null;
        if (st.menu?.kind === 'removed' && !(sel && this.personListRemovedPeople(sel).length)) st.menu = null;
        // A list that is not a checklist (any more) shows everyone; switched on again it starts at All. To check (spec 190 §6)
        // stays: the detail sends it back to All when nobody is left to check.
        if ((!sel?.checklist || listIsAuto(sel)) && st.filter !== 'review') st.filter = 'all';
        // Highlight's grid and the whole rule or brief stay unfolded only for the list they were unfolded in.
        if (st.foldOf !== st.selId) { st.uaOpen = false; st.ruleWhole = null; st.foldOf = st.selId; }
        // The whole detail scrolls (the people's head sticking) only while Highlight's grid is open (§2.6).
        const hasUa = !!sel && !!alertOf(sel)?.on && st.uaOpen && !DataManager.listsReadOnly();

        const view = narrow ? st.view : 'both';
        modal.dataset.view = view;
        modal.classList.toggle('pl-narrow', narrow);
        modal.innerHTML = this.personListsHeadHtml(sel, narrow, all.length + pend.length)
            + `<div class="pl-body">${all.length === 0 && pend.length === 0 ? this.personListsNoneHtml()
                : this.personListsSideHtml(shown, all.length + pend.length, narrow) + `<div class="pl-detail${hasUa ? ' has-ua' : ''}${pendSel ? ' is-pending' : ''}">${items ? this.itemListDetail(items, rows, narrow) : sel ? this.personListDetailHtml(sel, narrow) : pendSel ? pendingListDetailHtml(pendSel) : ''}</div>`}</div>`
            + this.personListsMenuHtml();

        modal.querySelector<HTMLElement>('.pl-rows')?.scrollTo(0, listScroll);
        modal.querySelector<HTMLElement>('.pl-people')?.scrollTo(0, peopleScroll);
        modal.querySelector<HTMLElement>('.pl-detail')?.scrollTo(0, detailScroll);
        this.measurePersonListRule();
        this.placePersonListsMenu();
        this.wantItemListThumbs(modal, rows);
        if (focusKey) {
            const el = modal.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`);
            if (el) {
                el.focus({ preventScroll: true });
                if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && caret !== null) el.setSelectionRange(caret, caret);
            }
        }
    },

    /** Focus a control of the dialog (a selector), else the chosen row, else the first row. */
    focusPersonLists(selector: string | null): void {
        const modal = document.querySelector<HTMLElement>(`#${OVERLAY_ID} .pl-modal`);
        if (!modal) return;
        const el = (selector ? modal.querySelector<HTMLElement>(selector) : null)
            ?? modal.querySelector<HTMLElement>('.pl-row[tabindex="0"]')
            ?? modal.querySelector<HTMLElement>('.pl-close');
        el?.focus({ preventScroll: true });
        if (el instanceof HTMLInputElement) el.select();
    },

    personListsHeadHtml(sel: PersonList | null, narrow: boolean, count: number): string {
        const t = strings.lists;
        const ro = DataManager.listsReadOnly();
        const pendSel = this.pendingPersonListOf(state!.selId);
        const detail = narrow && state!.view === 'detail' && (!!sel || !!pendSel);
        const back = detail
            ? `<button type="button" class="pl-back" data-act="back" data-key="back" aria-label="${esc(t.back)}" title="${esc(t.back)}"><span aria-hidden="true">‹</span></button>` : '';
        const title = detail ? (sel ? listDisplayName(sel) : pendSel!.name) : t.title;
        const newBtn = !ro && !narrow && count > 0
            ? `<button type="button" class="primary pl-new" data-act="new" data-key="new">+ ${esc(t.new.button)}</button>` : '';
        const roBadge = ro ? `<span class="pl-ro">${esc(t.readOnly)}</span>` : '';
        const sym = detail && sel && alertOf(sel)?.on ? alertSymbolHtml(alertOf(sel)!.symbol) : '';
        return `<div class="pl-head">${back}<h2 class="pl-title${detail ? ' pl-title--list' : ''}" id="pl-title"${detail ? ` title="${esc(title)}"` : ''}>${sym}${esc(title)}</h2>${roBadge}<span class="pl-head-gap"></span>${newBtn}`
            + `<button type="button" class="pl-close" data-act="close" data-key="close" aria-label="${esc(strings.buttons.close)}" title="${esc(strings.buttons.close)}">&times;</button></div>`;
    },

    /** No list at all (2c): what a list is for, and New list…. */
    personListsNoneHtml(): string {
        const t = strings.lists;
        const btn = DataManager.listsReadOnly() ? ''
            : `<button type="button" class="primary pl-new" data-act="new" data-key="new-empty">+ ${esc(t.new.button)}</button>`;
        return `<div class="pl-none"><span class="pl-none-icon">${listKindIcon('fixed', 26)}</span>`
            + `<p class="pl-none-title">${esc(t.empty)}</p><p class="pl-none-sub">${esc(t.emptySub)}</p>${btn}</div>`;
    },

    /** The overview: order, search, one row per list. */
    personListsSideHtml(shown: PersonList[], total: number, narrow: boolean): string {
        const st = state!;
        const t = strings.lists;
        const ro = DataManager.listsReadOnly();
        const index = DataManager.getLineageIndex();
        const seg = (['name', 'change'] as const).map(o => `<button type="button" class="sel-opt pl-order-opt" data-sel-form="seg" data-act="order" data-order="${o}" data-key="order-${o}" aria-pressed="${st.order === o}">${esc(o === 'name' ? t.byName : t.byChange)}</button>`).join('');
        const newBtn = !ro && narrow
            ? `<button type="button" class="primary pl-new" data-act="new" data-key="new">+ ${esc(t.new.button)}</button>` : '';
        const search = total >= SEARCH_FROM || st.search
            ? `<input type="search" class="pl-search" data-key="search" placeholder="${esc(t.search)}" aria-label="${esc(t.search)}" value="${esc(st.search)}" autocomplete="off">` : '';
        // The lists the agent is making (spec 190 §4): by change on top, by name among the others.
        const q = st.search.trim().toLocaleLowerCase();
        const pend = (st.kinds === 'all' || st.kinds === 'people' ? this.pendingPersonLists() : []).filter(p => !q || p.name.toLocaleLowerCase().includes(q));
        const ids = [...shown.map(l => l.id), ...pend.map(p => PENDING_PREFIX + p.list)];
        const focusable = ids.includes(st.selId ?? '') ? st.selId : (st.order === 'change' ? pend.map(p => PENDING_PREFIX + p.list)[0] : undefined) ?? shown[0]?.id ?? ids[0];
        // The agent's proposals to check, said after the kind (spec 190 §6; not beside the archive).
        const review = this.listProposedShown();
        const pendRow = (p: (typeof pend)[number]): string => pendingRowHtml(p, { selected: !narrow && st.selId === PENDING_PREFIX + p.list, focusable: focusable === PENDING_PREFIX + p.list });
        const listRows = shown.map(l => {
            const items = isItemList(l) ? itemRows(this, l) : null;
            const kind = isItemList(l) ? ITEM_LIST_ICON[l.kind] : listKind(l);
            const name = listDisplayName(l);
            const n = items ? items.length : listPersonIds(index, l).length;
            const alert = alertOf(l);
            const on = !narrow && l.id === st.selId;
            const hot = st.menu?.kind === 'list' && st.menu.listId === l.id && st.menu.from === 'row';
            const has = isItemList(l) ? countShown(l, items ?? []) : 0;
            const what = isItemList(l) ? `${t.items.rowMeta[l.kind](n).split(' · ')[0]}, ${has === '–' ? has : fmtNum(has)}${itemsByRule(l) ? `, ${kindWord('auto')}` : ''}` : `${kindWord(listKind(l))}, ${t.persons(n)}`;
            const aria = `${name}, ${what}${alert?.on ? `, ${t.alert.kindWord}` : ''}`;
            const sym = alert?.on ? alertSymbolHtml(alert.symbol) : '';
            const dots = ro ? '' : `<button type="button" class="pl-dots${hot ? ' is-open' : ''}" data-act="menu-row" data-key="dots-${esc(l.id)}" tabindex="-1" aria-label="${esc(t.actions)}" aria-haspopup="menu" aria-expanded="${hot}">${DOTS}</button>`;
            return `<div class="sel-opt pl-row" data-sel-form="row" role="option" data-list="${esc(l.id)}" data-key="row-${esc(l.id)}" data-kind="${kind}" aria-selected="${on}" aria-label="${esc(aria)}" tabindex="${l.id === focusable ? 0 : -1}">`
                + `<span class="pl-row-icon">${listKindIcon(kind, 16)}</span>`
                + `<span class="pl-row-mid"><span class="pl-row-name" title="${esc(name)}">${sym}${esc(name)}</span><span class="pl-row-meta${listMissing(l) ? ' is-warn' : ''}">${esc(items ? itemListMeta(l as ItemList, items) : rowMeta(l, review))}</span></span>`
                + `<span class="pl-row-count">${items ? '' : fmtNum(n)}</span>${dots}</div>`;
        });
        let rows: string;
        if (st.order === 'change') rows = pend.map(pendRow).join('') + listRows.join('');
        else {
            const out = [...listRows];
            // Each waiting list before the first list whose name comes after it.
            for (const p of [...pend].sort((a, b) => b.name.localeCompare(a.name, getCurrentLanguage()))) {
                const at = shown.findIndex(l => listDisplayName(l).localeCompare(p.name, getCurrentLanguage()) > 0);
                out.splice(at < 0 ? out.length : at, 0, pendRow(p));
            }
            rows = out.join('');
        }
        // The kinds (spec 191 §5): only a tree with lists of two kinds has them; nobody else sees a difference.
        const kindSeg = listKinds(this.pendingPersonLists().length).size < 2 ? '' : `<div class="pl-tools pl-tools--kinds"><div class="sel-seg pl-kinds" role="group" aria-label="${esc(t.items.kindsAria)}">`
            + KIND_FILTERS.map(k => `<button type="button" class="sel-opt pl-order-opt" data-sel-form="seg" data-act="kinds" data-kinds="${k}" data-key="kinds-${k}" aria-pressed="${st.kinds === k}">${esc(t.items.kinds[k])}</button>`).join('') + '</div></div>';
        if (!rows && !st.search && st.kinds !== 'all') rows = `<p class="pl-empty-text">${esc(st.kinds === 'people' ? t.empty : t.items.empty[st.kinds])}</p>`;
        return `<div class="pl-side">${kindSeg}<div class="pl-tools">${newBtn}<div class="sel-seg pl-order" role="group" aria-label="${esc(t.title)}">${seg}</div></div>${search}`
            + `<div class="pl-rows" role="listbox" aria-label="${esc(t.title)}">${rows}</div></div>`;
    },

    /** The chosen list of houses or files, from the dialog's state (./item-lists-ui.ts draws it). */
    itemListDetail(list: ItemList, rows: ItemRow[], narrow: boolean): string {
        const st = state!;
        return itemListDetailHtml(list, rows, {
            ro: DataManager.listsReadOnly(), narrow, nameRow: acts => this.personListNameRowHtml(list, narrow, acts),
            ruleRow: this.personListRuleRowHtml(list, narrow, false), ruleNote: this.personListMissingHtml(list),
            editRule: DataManager.listsReadOnly() || !list.custom || !personListHooks.editRule ? ''
                : `<button type="button" class="secondary" data-act="edit-rule" data-key="empty-edit-rule">${esc(strings.lists.editRule)}</button>`,
            menuOpen: st.menu?.kind === 'list' && st.menu.from === 'detail', sortOpen: st.menu?.kind === 'sort', symOpen: st.menu?.kind === 'symbol',
            uaOpen: st.uaOpen, noteDraft: st.noteDraft?.listId === list.id ? st.noteDraft.text : null,
            menuRow: st.menu?.kind === 'person' ? st.menu.pid : null,
            noteEdit: st.pnote?.listId === list.id ? { id: st.pnote.pid, text: st.pnote.text } : null, focusRow: st.focusPid,
        });
    },

    /** The name of the chosen list with its actions: edited in place (click, ✎, F2); Enter saves, Escape returns. */
    personListNameRowHtml(list: PersonList, narrow: boolean, acts: string): string {
        const st = state!;
        const t = strings.lists;
        const ro = DataManager.listsReadOnly();
        const name = listDisplayName(list);
        if (st.renaming && !ro) {
            const draft = st.draft.trim();
            const taken = !!draft && DataManager.isPersonListNameTaken(draft, list.id);
            const err = taken ? `<p class="pl-name-err" id="pl-name-err">${esc(t.save.dup(DataManager.suggestPersonListName(draft, list.id)))}</p>` : '';
            return `<div class="pl-name-row is-renaming"><input type="text" class="pl-name-input" data-key="name-input" value="${esc(st.draft)}" aria-label="${esc(t.menu.rename)}"${taken || !draft ? ' aria-invalid="true"' : ''}${taken ? ' aria-describedby="pl-name-err"' : ''} maxlength="200">${narrow ? '' : acts}</div>${err}`;
        }
        // A phone: the name stands in the head (‹ back · name), Rename is in ⋯.
        if (narrow) return '';
        const pencil = ro ? '' : `<button type="button" class="pl-pencil" data-act="rename" data-key="pencil" aria-label="${esc(t.menu.rename)}" title="${esc(t.menu.rename)}"><span aria-hidden="true">✎</span></button>`;
        const alert = alertOf(list);
        const sym = alert?.on ? alertSymbolHtml(alert.symbol) : '';
        return `<div class="pl-name-row"><h3 class="pl-name" title="${esc(name)}"${ro ? '' : ` data-act="rename" data-key="name" tabindex="0"`}>${sym}${esc(name)}</h3>${pencil}${acts}</div>`;
    },

    /** The rule of a list of any kind in words, on one line, with what can be done with it ('' = a list without one). */
    personListRuleRowHtml(list: PersonList, narrow: boolean, broken: boolean): string {
        if (!list.rule && !list.custom) return '';
        const st = state!;
        const t = strings.lists;
        const ro = DataManager.listsReadOnly();
        const auto = listIsAuto(list);
        // Edit rule… (automatic) or Add from the rule (fixed), then Add condition… (spec 136 §9).
        const link = ro || broken ? ''
            : (auto ? (personListHooks.editRule ? `<button type="button" class="pl-link" data-act="edit-rule" data-key="edit-rule">${esc(t.editRule)}</button>` : '')
                : `<button type="button" class="pl-link" data-act="fill" data-key="fill">${esc(t.fill)}</button>`)
            + `<button type="button" class="pl-link" data-act="add-condition" data-key="add-condition">${esc(t.addCondition)}</button>`;
        const words = listRuleLabel(list, DataManager.getLineageIndex());
        // On one line, whole in the tooltip (§2.3). A computer: "Whole rule ›" only when the words do not fit
        // (measured after drawing), it unfolds them in place with "Collapse"; a phone: "Whole rule ›" always, the
        // rule's dialog, or the words unfolded in a read-only tree (the dialog does not open there).
        const unfolded = st.ruleWhole === 'rule';
        const whole = unfolded
            ? `<button type="button" class="pl-link pl-rule-whole" data-act="rule-fold" data-key="fold-rule">${esc(t.fold)}</button>`
            : narrow
                ? (ro || personListHooks.editRule ? `<button type="button" class="pl-link pl-rule-whole" data-act="${ro ? 'whole-rule' : 'edit-rule'}" data-key="whole-rule">${esc(t.wholeRule)}</button>` : '')
                : `<button type="button" class="pl-link pl-rule-whole" data-act="rule-whole" data-key="whole-rule">${esc(t.wholeRule)}</button>`;
        return `<div class="pl-rule${unfolded ? ' is-whole' : ' is-line'}"><div class="pl-rule-t" title="${esc(words)}"><span class="pl-rule-k">${esc(auto ? t.rule.key : t.rule.origin)}</span> <span class="pl-rule-v">${esc(words)}</span></div>`
            + `${whole}${link ? `<div class="pl-rule-acts">${link}</div>` : ''}</div>`;
    },

    /** The note that an automatic list's rule leads to what the tree has no more ('' = none). */
    personListMissingHtml(list: PersonList): string {
        const gone = listMissing(list);
        if (!gone) return '';
        const t = strings.lists;
        const acts = DataManager.listsReadOnly() || !personListHooks.editRule ? '' : `<button type="button" class="secondary" data-act="edit-rule" data-key="note-edit-rule">${esc(t.editRule)}</button>`;
        return `<div class="pl-note pl-note--warn" role="note"><span class="pl-note-dot" aria-hidden="true"></span><span class="pl-note-text">${esc(t.rules.missingNote(t.rules.missingRef[gone.kind], gone.name))}</span>${acts}</div>`;
    },

    /**
     * The chosen list (spec 189 K1.13 §2): the name with the actions on its row (a phone: the actions on their own
     * row), a quiet line (kind, origin, an automatic list's note), the rule and the brief on one line each, the
     * numbers in one line, Highlight folded to its row, then the people take the rest.
     */
    personListDetailHtml(list: PersonList, narrow: boolean): string {
        const st = state!;
        const t = strings.lists;
        const ro = DataManager.listsReadOnly();
        const index = DataManager.getLineageIndex();
        const kind = listKind(list);
        const name = listDisplayName(list);
        const auto = listIsAuto(list);

        // The actions: on the name's row (a computer, a tablet), on their own row on a phone (§2.1).
        const menuOpen = st.menu?.kind === 'list' && st.menu.from === 'detail';
        const more = ro ? '' : `<button type="button" class="secondary pl-more${menuOpen ? ' is-open' : ''}" data-act="menu-detail" data-key="menu-detail" aria-label="${esc(t.actions)}" title="${esc(t.actions)}" aria-haspopup="menu" aria-expanded="${menuOpen}">${DOTS}</button>`;
        const onMap = this.showOnMapState();
        const mapBtn = `<button type="button" class="secondary pl-onmap" data-act="on-map" data-key="on-map" title="${esc(onMap.why ?? t.onMapTitle)}"${onMap.disabled ? ' aria-disabled="true"' : ''}>${esc(t.onMap)}</button>`;
        // The slideshow of the list (spec 056 §2); a phone has it in ⋯ only, a tablet too (hidden by its styles).
        const play = narrow ? null : this.playListState(list.id);
        const playBtn = !play ? '' : `<button type="button" class="secondary pl-play" data-act="play" data-key="play"${play.disabled ? ` aria-disabled="true" title="${esc(play.why!)}" aria-describedby="pl-play-why"` : ''}>${esc(strings.slideshow.play)}</button>`
            + (play.disabled ? `<span class="pl-play-why" id="pl-play-why">${esc(play.why!)}</span>` : '');
        const acts = `<div class="pl-acts"><button type="button" class="primary" data-act="open-table" data-key="open-table">${esc(t.openTable)}</button>${mapBtn}${playBtn}${more}</div>`;

        const nameRow = this.personListNameRowHtml(list, narrow, acts);

        // The rule: what an automatic list is worked out from, what a fixed one was made from.
        const broken = auto ? ruleBroken(index, list.rule) : null;
        let ruleRow = this.personListRuleRowHtml(list, narrow, !!broken);
        // The brief of a list from the agent (spec 190 §5): under the rule when the list has both.
        let reqOpts: RequestRowOpts | null = null;
        if (list.request?.text && !DataManager.isViewMode() && !DataManager.isBrowse()) {
            const gate = this.listAgentDetailGate();
            reqOpts = { gate, narrow, ro, open: gate === 'on' || gate === 'offRun' ? this.listOpenTaskOf(list) : null };
            ruleRow += requestRowHtml(list, { ...reqOpts, line: true, whole: st.ruleWhole === 'req' });
        }
        const gone = broken ? null : listMissing(list);
        let note = '';
        if (gone) {
            note = this.personListMissingHtml(list);
        } else if (broken) {
            const text = broken.kind === 'person' ? t.ruleGone(broken.name) : broken.kind === 'rod' ? t.ruleGoneRod : t.ruleGoneLine;
            const acts = ro ? '' : (personListHooks.editRule ? `<button type="button" class="secondary" data-act="edit-rule" data-key="note-edit-rule">${esc(t.editRule)}</button>` : '')
                + `<button type="button" class="secondary" data-act="delete" data-key="note-delete">${esc(t.deleteList)}</button>`;
            note = `<div class="pl-note pl-note--warn" role="note"><span class="pl-note-dot" aria-hidden="true"></span><span class="pl-note-text">${esc(text)}</span>${acts}</div>`;
        }

        // The quiet line under the name (§2.2): the kind (a computer; a phone has none), where the list came from (a
        // template or the agent, with the day; spec 136 §8), an automatic list's note (no warning in force).
        const origin = listOriginText(list);
        const subParts = [
            narrow ? '' : `<span class="pl-badge" style="color:${LIST_KIND_COLOR[kind]}">${listKindIcon(kind, 13)}<span>${esc(t.badge[kind])}</span></span>`,
            origin ? `<div class="pl-origin">${esc(origin)}</div>` : '',
            auto && !gone && !broken ? `<span class="pl-sub-note">${esc(t.autoInfo)}</span>` : '',
        ].join('');
        const sub = subParts ? `<div class="pl-sub">${subParts}</div>` : '';

        // The numbers in one line (§2.4; K8.2): only "without citation" leads on (the Table's chip).
        const s = listSummary(index, list);
        const item = (html: string): string => `<span class="pl-sum-i">${html}</span>`;
        const val = (v: string): string => `<span class="pl-sum-v">${esc(v)}</span>`;
        // "11 people": the number bold, the word as the plural gives it.
        const persons = t.persons(s.persons);
        const lead = String(s.persons);
        const personsHtml = persons.startsWith(lead) ? val(fmtNum(s.persons)) + esc(persons.slice(lead.length)) : esc(persons);
        const sumItems: string[] = [];
        if (s.left !== undefined && s.persons > 0) sumItems.push(item(`${esc(t.sum.left)} ${val(`${fmtNum(s.left)} / ${fmtNum(s.persons)}`)}`));
        sumItems.push(item(personsHtml));
        if (s.persons > 0) {
            sumItems.push(item(`${esc(t.sum.birth)} ${val(s.birthMin === null ? '–' : s.birthMin === s.birthMax ? String(s.birthMin) : `${s.birthMin}–${s.birthMax}`)}`));
            sumItems.push(item(`${esc(t.sum.photo)} ${val(fmtNum(s.withPhoto))}`));
            const noCite = s.noCite > 0 ? `<button type="button" class="pl-tile-link" data-act="no-cite" data-key="no-cite">${esc(t.sum.noCite(s.noCite))}</button>` : '';
            sumItems.push(item(`${esc(t.sum.cite)} ${val(fmtNum(s.withCitation))}${noCite}`));
            sumItems.push(item(`${esc(t.sum.story)} ${val(fmtNum(s.withStory))}`));
        }
        const sumHtml = `<div class="pl-sum">${sumItems.join('')}</div>`;

        // The people.
        const ids = listPersonIds(index, list);
        const sortOpen = st.menu?.kind === 'sort';
        const sortBtn = `<button type="button" class="pl-sort" data-act="sort" data-key="sort" aria-haspopup="menu" aria-expanded="${sortOpen}">${esc(t.sortBy(t.sort[list.sort]))}<span class="pl-caret" aria-hidden="true">▾</span></button>`;
        // The agent's proposals (spec 190 §6): counted once for the drawing; none beside the archive.
        const proposed = !auto && this.listProposedShown() ? proposedSet(list) : new Set<PersonId>();
        const review = reviewIds(ids, proposed);
        // To check with none left (all confirmed, or the proposals not shown here): back to All.
        st.filter = shownPeopleFilter(st.filter, review.length);
        // A checklist: All / Left n / Done n between the title and the sort (§13); To check n after them when the
        // agent proposed people (one segment), a fixed list: All · To check n.
        const shownIds = filteredIds(list, ids, st.filter, proposed);
        const checklist = !!list.checklist && !auto;
        const opts = peopleFilterOpts({ checklist, total: ids.length, done: checklist ? doneSet(list, ids).size : 0, review: review.length });
        const seg = peopleFilterHtml(opts, st.filter, checklist ? t.badge.work : t.agent.proposedTitle);
        // Confirm all (n) under To check: every person to check, the rows not drawn too (spec 190 §11).
        const confirmAll = confirmAllHtml(st.filter, review.length, ro);
        // For recipients: the order of the people is the gift's tour (spec 189 §3).
        // A phone: under the head (it scrolls away); a computer: in the head, shortened, whole in its tooltip (§2.6).
        const gift = !!alertOn(list)?.gift;
        const orderHint = gift && !narrow ? `<span class="ua-order-hint" title="${esc(t.alert.orderHint)}">${esc(t.alert.orderHint)}</span>` : '';
        const peopleHint = gift && narrow ? `<p class="ua-order-hint pl-people-hint">${esc(t.alert.orderHint)}</p>` : '';
        const peopleHead = `<div class="pl-people-head"><span class="pl-people-title">${esc(t.people(ids.length))}</span><span class="pl-head-gap"></span>${seg}${confirmAll}${orderHint}${sortBtn}</div>${peopleHint}`;
        // The section Highlight (spec 189 §1–§4) between the numbers and the people, folded to its row (K1.13 §2.5).
        const uaSec = alertSectionHtml(list, {
            ro, empty: ids.length === 0,
            noteDraft: st.noteDraft?.listId === list.id ? st.noteDraft.text : null,
            symOpen: st.menu?.kind === 'symbol',
            line: true, open: st.uaOpen,
        });
        let people: string;
        if (ids.length > 0 && shownIds.length === 0) {
            people = `<div class="pl-people pl-people--empty"></div>`;
        } else if (ids.length === 0 && reqOpts && noneFoundHtml(list, reqOpts)) {
            // A list from the agent that came empty (spec 190 §11): Add from the brief (AI) and Edit the brief….
            people = noneFoundHtml(list, reqOpts);
        } else if (ids.length === 0) {
            const empty = list.rule?.kind === 'added' ? t.addedNone(ADDED_SINCE) : t.emptyList;
            const add = !ro && !auto && personListHooks.addPerson
                ? `<button type="button" class="secondary" data-act="add-person" data-key="add-person-empty">${esc(t.addPerson)}</button>` : '';
            people = `<div class="pl-people pl-people--empty"><p class="pl-empty-text">${esc(empty)}</p>${add}</div>`;
        } else {
            people = `<div class="pl-people" role="list" aria-label="${esc(t.people(ids.length))}">${this.personListRowsHtml(list, shownIds.slice(0, LIST_DETAIL_ROWS), narrow, ids, proposed)}</div>`;
        }
        const footParts: string[] = [];
        if (!ro && !auto && ids.length > 0 && personListHooks.addPerson) {
            footParts.push(`<button type="button" class="pl-link" data-act="add-person" data-key="add-person">+ ${esc(t.addPerson)}</button>`);
        }
        // The people taken out by hand (spec 190 §7): "Removed by hand: n ›", their list over the foot.
        const removedLink = removedLinkHtml(this.personListRemovedPeople(list).length, st.menu?.kind === 'removed');
        if (removedLink) footParts.push(removedLink);
        if (shownIds.length > LIST_DETAIL_ROWS) {
            footParts.push(`<span class="pl-foot-note">${esc(t.large(LIST_DETAIL_ROWS, shownIds.length))}</span>`);
            footParts.push(`<button type="button" class="pl-link" data-act="open-table" data-key="open-table-foot">${esc(t.openTable)}</button>`);
        }
        const foot = footParts.length ? `<div class="pl-foot">${footParts.join('')}</div>` : '';

        return narrow
            ? `${nameRow}${sub}${ruleRow}${note}${acts}${sumHtml}${uaSec}${peopleHead}${people}${foot}`
            : `${nameRow}${sub}${ruleRow}${note}${sumHtml}${uaSec}${peopleHead}${people}${foot}`;
    },

    /**
     * The people's rows: the handle (the manual order), the position in the
     * whole list, the checklist's box, name, years, what the order goes by,
     * ⋯ and × (a fixed list). `all` is the whole list in its order.
     */
    personListRowsHtml(list: PersonList, ids: PersonId[], narrow: boolean, all: PersonId[] = ids, proposed: ReadonlySet<PersonId> = new Set()): string {
        const t = strings.lists;
        const st = state!;
        const data = DataManager.getData();
        const ro = DataManager.listsReadOnly();
        const removable = !ro && !listIsAuto(list);
        const manual = removable && list.sort === 'manual';
        const check = !listIsAuto(list) && !!list.checklist;
        const done = check ? doneSet(list, all) : null;
        const pos = new Map(all.map((id, i) => [id, i + 1]));
        // The manual order: one row takes the keyboard (Alt+↑/↓ moves it).
        const tabPid = manual ? (st.focusPid && ids.includes(st.focusPid) ? st.focusPid : ids[0]) : null;
        const rule = list.rule;
        const byRule = rule && (rule.kind === 'ancestors' || rule.kind === 'descendants') && list.sort === 'gen';
        const gens = byRule ? listGenerations(DataManager.getLineageIndex(), list, ids) : null;
        const metaOf = (id: PersonId): { text: string; quiet?: boolean } => {
            const p = data.persons[id];
            if (gens && rule) {
                const g = gens.get(id) ?? 0;
                return { text: g === 0 ? t.ruleSelf : rule.kind === 'ancestors' ? strings.treeOverview.ancestorGeneration(g) : strings.treeOverview.descendantGeneration(g) };
            }
            if (list.sort === 'added') {
                const d = shortDate(p?.addedAt, true);
                return d ? { text: d } : { text: t.earlier, quiet: true };
            }
            return { text: p?.birthPlace ?? '' };
        };
        // The sources of the agent's proposals by their research id (spec 190 §6), read once when any names one.
        const byRef = proposed.size && list.proposed?.some(x => x.sources?.length) ? sourcesByRef(data.sources) : null;
        return ids.map((id, i) => {
            const p = data.persons[id];
            if (!p) return '';
            const name = shownName(p);
            const isProposed = proposed.has(id);
            const meta = metaOf(id);
            const isDone = !!done?.has(id);
            // A phone draws no handle: Move up / down are in the person's ⋯ (15g).
            const handle = manual && !narrow
                ? `<span class="pl-handle" role="img" aria-label="${esc(t.handle)}" title="${esc(t.handle)}"><span aria-hidden="true">⠿</span></span>` : '';
            const box = check && !ro
                ? `<button type="button" class="pl-check" role="checkbox" aria-checked="${isDone}" data-act="done" data-key="chk-${esc(id)}" aria-label="${esc(name)}"><span class="pl-check-box" aria-hidden="true">${isDone ? '✓' : ''}</span></button>` : '';
            const x = removable && !narrow
                ? `<button type="button" class="pl-x" data-act="remove" data-key="x-${esc(id)}" aria-label="${esc(`${t.remove}: ${name}`)}" title="${esc(t.remove)}"><span aria-hidden="true">×</span></button>` : '';
            const open = st.menu?.kind === 'person' && st.menu.pid === id;
            const dots = removable && (narrow || manual)
                ? `<button type="button" class="pl-dots pl-person-dots${narrow ? '' : ' pl-person-dots--quiet'}${open ? ' is-open' : ''}" data-act="person-menu" data-key="pdots-${esc(id)}" aria-label="${esc(`${t.actions}: ${name}`)}" aria-haspopup="menu" aria-expanded="${open}"${manual && !narrow ? ' tabindex="-1"' : ''}>${DOTS}</button>` : '';
            const focus = manual ? ` tabindex="${id === tabPid ? 0 : -1}" data-key="p-${esc(id)}"` : '';
            // A person's note of a list that highlights (spec 189 §3), under the name.
            // A person the agent proposed (spec 190 §6): the AI tag after the name, ✓ Confirm, the reason's sources.
            const src = isProposed && byRef ? proposedSourcesHtml(list, id, byRef) : '';
            const pn = personNoteHtml(list, id, { ro, edit: st.pnote?.listId === list.id && st.pnote.pid === id ? st.pnote.text : null, src });
            const described = pn.describedBy ? ` aria-describedby="${esc(pn.describedBy)}"` : '';
            const ok = isProposed && !ro ? confirmButtonHtml(id, name) : '';
            return `<div class="pl-person${isDone ? ' is-done' : ''}${pn.cls}${isProposed ? ' is-proposed' : ''}" role="listitem" data-pid="${esc(id)}"${focus}${described}>${handle}<span class="pl-num">${pos.get(id) ?? i + 1}</span>${box}`
                + `<span class="pl-pname" title="${esc(name)}">${esc(name)}${isProposed ? proposedSrHtml() : ''}</span>${isProposed ? proposedTagHtml() : ''}<span class="pl-years">${esc(cardYears(p, false, 'signs'))}</span>`
                + `<span class="pl-meta${meta.quiet ? ' is-quiet' : ''}" title="${esc(meta.text)}">${esc(meta.text)}</span>${ok}${dots}${x}${pn.html}</div>`;
        }).join('');
    },

    /** The rows of a list's ⋯: Open in Table · On the map · Rename · Duplicate · (Freeze or Tick off done, more from the hooks) · Delete. */
    personListMenuRows(list: PersonList): ListMenuRow[] {
        const t = strings.lists;
        // Houses and files (spec 191 §5): their items have no Table scope, map or checklist; their rule's rows are the hooks' (spec 202).
        if (isItemList(list)) {
            const why = listNothingToShow(list.kind, itemRows(this, list));
            return [
                { id: 'play', label: strings.slideshow.play, ...(why ? { disabled: true, why } : {}), run: () => this.playPersonList(list.id) },
                { id: 'rename', label: t.menu.rename, run: () => this.startPersonListRename(list.id) },
                { id: 'dup', label: t.menu.dup, run: () => this.duplicatePersonListUi(list.id) },
                ...itemRuleRows(this, list),
                { id: 'delete', label: t.menu.delete, danger: true, run: () => this.deletePersonListUi(list.id) },
            ];
        }
        const rows: ListMenuRow[] = [
            { id: 'open', label: t.openTable, run: () => personListHooks.openInTable(this, list.id) },
            { id: 'map', label: t.onMap, ...this.showOnMapState(), run: () => personListHooks.showOnMap(this, list.id) },
            { id: 'play', label: strings.slideshow.play, ...this.playListState(list.id), run: () => this.playPersonList(list.id) },
            { id: 'rename', label: t.menu.rename, run: () => this.startPersonListRename(list.id) },
            { id: 'dup', label: t.menu.dup, run: () => this.duplicatePersonListUi(list.id) },
        ];
        for (const extra of personListHooks.listMenu) rows.push(...extra(this, list));
        rows.push({ id: 'delete', label: t.menu.delete, danger: true, run: () => this.deletePersonListUi(list.id) });
        return rows;
    },

    /** Is there somebody to show in the list's slideshow with the remembered choices? */
    playListState(listId: string): { disabled?: boolean; why?: string } {
        const { living } = readSlideshowPrefs(slideshowTreeId(), 'persons');
        const livingIds = living === 'omit' ? livingPersonIds(DataManager.getData()) : new Set<PersonId>();
        const { items } = slideshowItemsOf({ kind: 'persons', scope: 'list', listId }, living, livingIds, () => []);
        return items.length ? {} : { disabled: true, why: strings.slideshow.emptyList };
    },

    /** The slideshow's dialog over the window of lists; the focus comes back to Slideshow (or ⋯ where it is not). */
    playPersonList(listId: string): void {
        const back = document.querySelector<HTMLElement>('#person-lists-modal [data-key="play"]') ?? document.querySelector<HTMLElement>('#person-lists-modal [data-key="menu-detail"]');
        const items = DataManager.getItemList(listId);
        if (items?.kind === 'houses') { this.showSlideshowDialog({ source: { kind: 'houses', scope: 'list', listId }, from: 'list', returnFocus: back }); return; }
        if (items) { void this.showPhotosSlideshow({ kind: 'photos', scope: 'list', listId }, 'list', back); return; }
        this.showSlideshowDialog({ source: { kind: 'persons', scope: 'list', listId }, from: 'list', returnFocus: back });
    },

    /** The open popup (a list's ⋯, the sort choice) as markup; placed after drawing. */
    personListsMenuHtml(): string {
        const st = state!;
        const menu = st.menu;
        if (!menu) return '';
        const t = strings.lists;
        if (menu.kind === 'symbol') {
            const list = anyList(menu.listId);
            return list ? symbolMenuHtml(alertOf(list), menu, list.kind === 'houses') : '';
        }
        if (menu.kind === 'removed') {
            const list = st.selId ? DataManager.getPersonList(st.selId) : undefined;
            return list ? removedMenuHtml(this.personListRemovedPeople(list)) : '';
        }
        if (menu.kind === 'sort') {
            const list = st.selId ? DataManager.getPersonList(st.selId) : undefined;
            const ro = DataManager.listsReadOnly();
            const own = st.selId ? DataManager.getItemList(st.selId) : undefined;
            if (own) {
                const cur = itemListSort(own);
                const words = t.items.sort;
                return `<div class="pl-menu" role="menu" aria-label="${esc(t.sortBy(words[cur]))}" data-anchor="sort">${ITEM_SORTS[own.kind].filter(s => s !== 'manual' || !itemsByRule(own)).map(s =>
                    `<button type="button" class="pl-menu-item" role="menuitemradio" aria-checked="${s === cur}" data-act="set-sort" data-sort="${s}" data-key="sort-${s}"${ro ? ' aria-disabled="true"' : ''}>`
                    + `<span class="pl-menu-label">${esc(words[s])}</span><span class="pl-menu-check" aria-hidden="true">${s === cur ? '✓' : ''}</span></button>`).join('')}</div>`;
            }
            if (!list) return '';
            const items = PERSON_LIST_SORTS.map(s => {
                const off = s === 'manual' && listIsAuto(list);
                const on = list.sort === s;
                const sub = off ? `<span class="pl-menu-sub">${esc(t.manualOff)}</span>` : '';
                return `<button type="button" class="pl-menu-item" role="menuitemradio" aria-checked="${on}" data-act="set-sort" data-sort="${s}" data-key="sort-${s}"${off || ro ? ' aria-disabled="true"' : ''}>`
                    + `<span class="pl-menu-label">${esc(t.sort[s])}${sub}</span><span class="pl-menu-check" aria-hidden="true">${on ? '✓' : ''}</span></button>`;
            }).join('');
            return `<div class="pl-menu" role="menu" aria-label="${esc(t.sortBy(t.sort[list.sort]))}" data-anchor="sort">${items}</div>`;
        }
        if (menu.kind === 'person') {
            const own = st.selId ? DataManager.getItemList(st.selId) : undefined;
            if (own) return this.itemRowMenuHtml(own, menu.pid);
            const list = st.selId ? DataManager.getPersonList(st.selId) : undefined;
            const p = DataManager.getData().persons[menu.pid];
            if (!list || !p) return '';
            const order = filteredIds(list, listPersonIds(DataManager.getLineageIndex(), list), st.filter, proposedSet(list));
            const at = order.indexOf(menu.pid);
            const item = (run: string, label: string, icon: string, key: string, off: boolean): string =>
                `<button type="button" class="pl-menu-item" role="menuitem" data-act="person-run" data-run="${run}" data-key="pmenu-${run}"${off ? ' aria-disabled="true"' : ''}>`
                + `<span class="pl-menu-icon" aria-hidden="true">${icon}</span><span class="pl-menu-label">${esc(label)}</span>`
                + (key ? `<span class="pl-menu-key" aria-hidden="true">${key}</span>` : '') + '</button>';
            const manual = list.sort === 'manual';
            const moves = manual
                ? item('up', t.up, '↑', 'Alt+↑', at <= 0) + item('down', t.down, '↓', 'Alt+↓', at < 0 || at >= order.length - 1) + '<div class="pl-menu-sep" role="separator"></div>' : '';
            return `<div class="pl-menu" role="menu" aria-label="${esc(shownName(p))}" data-anchor="${esc(`person:${menu.pid}`)}">${moves}${item('remove', t.remove, '×', '', false)}</div>`;
        }
        const list = anyList(menu.listId);
        if (!list) return '';
        const rows = this.personListMenuRows(list);
        const item = (r: ListMenuRow): string => {
            if (r.children) {
                const open = menu.sub === r.id;
                return `<button type="button" class="pl-menu-item${open ? ' is-open' : ''}" role="menuitem" aria-haspopup="menu" aria-expanded="${open}" data-act="menu-sub" data-run="${esc(r.id)}" data-key="menu-${esc(r.id)}">`
                    + `<span class="pl-menu-label">${esc(r.label)}</span><span class="pl-menu-check pl-menu-chev" aria-hidden="true">›</span></button>`;
            }
            const role = r.checked === undefined ? 'menuitem' : `menuitemcheckbox" aria-checked="${r.checked}`;
            return `<button type="button" class="pl-menu-item${r.danger ? ' is-danger' : ''}" role="${role}" data-act="menu-run" data-run="${esc(r.id)}" data-key="menu-${esc(r.id)}"${r.disabled ? ' aria-disabled="true"' : ''}${r.why ? ` title="${esc(r.why)}"` : ''}>`
                + `<span class="pl-menu-label">${esc(r.label)}${r.sub ? `<span class="pl-menu-sub">${esc(r.sub)}</span>` : ''}</span><span class="pl-menu-check" aria-hidden="true">${r.checked ? '✓' : ''}</span></button>`;
        };
        const items = rows.map((r, i) => {
            const sep = r.id === 'rename' || r.id === 'delete' ? '<div class="pl-menu-sep" role="separator"></div>' : '';
            return `${i ? sep : ''}${item(r)}`;
        }).join('');
        const anchor = menu.from === 'detail' ? 'menu-detail' : `row:${menu.listId}`;
        // An open second level ("Export ›") beside its row.
        const parent = menu.sub ? rows.find(r => r.id === menu.sub && r.children) : undefined;
        const sub = parent
            ? `<div class="pl-menu pl-submenu" role="menu" aria-label="${esc(parent.label)}" data-anchor="${esc(`sub:${parent.id}`)}">${parent.children!.map(item).join('')}</div>` : '';
        return `<div class="pl-menu" role="menu" aria-label="${esc(listDisplayName(list))}" data-anchor="${esc(anchor)}">${items}</div>${sub}`;
    },

    /** What a house's or a file's ⋯ offers: Move up / down (the first one puts the list in the manual order), open, its note, out of the list. */
    itemRowActions(list: ItemList, id: string): Array<{ id: string; label: string; icon: string; key?: string; off?: boolean; run: () => void }> {
        const t = strings.lists;
        const rows = itemRows(this, list);
        const at = rows.findIndex(r => r.id === id);
        const row = rows[at];
        if (!row) return [];
        if (itemsByRule(list)) return [];
        const pid = id as PersonId;
        const move = (dir: -1 | 1): void => { this.movePersonListPerson(list.id, pid, dir); this.focusPersonListRow(pid); };
        return [
            { id: 'up', label: t.up, icon: '↑', key: 'Alt+↑', off: at <= 0, run: () => move(-1) },
            { id: 'down', label: t.down, icon: '↓', key: 'Alt+↓', off: at >= rows.length - 1, run: () => move(1) },
            ...(row.gone ? [] : [{ id: 'open', label: list.kind === 'houses' ? t.items.openHouse : t.items.openFile, icon: '', run: () => this.openItemRow(list, id, OVERLAY_ID) }]),
            { id: 'note', label: t.items.note[list.kind], icon: '✎', run: () => this.startPersonNoteEdit(list.id, pid) },
            { id: 'remove', label: t.remove, icon: '×', run: () => this.removeItemRow(list.id, id) },
        ];
    },

    itemRowMenuHtml(list: ItemList, id: string): string {
        const row = itemRows(this, list).find(r => r.id === id);
        if (!row) return '';
        const acts = this.itemRowActions(list, id);
        const items = acts.map((a, i) => `${i && (acts[i - 1]!.id === 'down' || a.id === 'remove') ? '<div class="pl-menu-sep" role="separator"></div>' : ''}`
            + `<button type="button" class="pl-menu-item" role="menuitem" data-act="person-run" data-run="${a.id}" data-key="pmenu-${a.id}"${a.off ? ' aria-disabled="true"' : ''}>`
            + `<span class="pl-menu-icon" aria-hidden="true">${a.icon}</span><span class="pl-menu-label">${esc(a.label)}</span>${a.key ? `<span class="pl-menu-key" aria-hidden="true">${a.key}</span>` : ''}</button>`).join('');
        return `<div class="pl-menu" role="menu" aria-label="${esc(row.title)}" data-anchor="${esc(`person:${id}`)}">${items}</div>`;
    },

    /** A house or a file out of the list, with Undo; the keyboard to the next row's Remove. */
    removeItemRow(listId: string, id: string): void {
        const list = DataManager.getItemList(listId);
        const rows = list ? itemRows(this, list) : [];
        const at = rows.findIndex(r => r.id === id);
        const row = rows[at];
        if (!row || itemsByRule(list!)) return;
        const next = rows[at + 1] ?? rows[at - 1];
        DataManager.removeFromItemList(listId, row.keys, () => strings.lists.items.removed(row.title));
        this.renderPersonLists();
        this.focusPersonLists(next ? `[data-key="x-${CSS.escape(next.id)}"]` : '[data-act="sort"]');
    },

    /** Put the open popup under (or above) its button, inside the dialog. */
    placePersonListsMenu(): void {
        const modal = document.querySelector<HTMLElement>(`#${OVERLAY_ID} .pl-modal`);
        const menu = modal?.querySelector<HTMLElement>('.pl-menu:not(.pl-submenu)');
        if (!modal || !menu) return;
        const anchorKey = menu.dataset.anchor ?? '';
        const anchor = anchorKey === 'ua-sym' ? modal.querySelector<HTMLElement>('[data-act="ua-sym"]')
            : anchorKey === 'sort' ? modal.querySelector<HTMLElement>('[data-act="sort"]')
            : anchorKey === 'menu-detail' ? modal.querySelector<HTMLElement>('[data-act="menu-detail"]')
            : anchorKey === 'pa-removed' ? modal.querySelector<HTMLElement>('[data-act="pa-removed"]')
                : anchorKey.startsWith('person:') ? modal.querySelector<HTMLElement>(`.pl-person[data-pid="${CSS.escape(anchorKey.slice(7))}"] .pl-person-dots`)
                    : modal.querySelector<HTMLElement>(`.pl-row[data-list="${CSS.escape(anchorKey.slice(4))}"] .pl-dots`);
        if (!anchor) return;
        const box = modal.getBoundingClientRect();
        const a = anchor.getBoundingClientRect();
        const w = menu.offsetWidth;
        const h = menu.offsetHeight;
        let left = Math.min(a.right - box.left - w, box.width - w - 8);
        if (anchorKey.startsWith('row:') || anchorKey === 'ua-sym' || anchorKey === 'pa-removed') left = Math.min(a.left - box.left, box.width - w - 8);
        left = Math.max(8, left);
        let top = a.bottom - box.top + 4;
        if (top + h > box.height - 8) top = Math.max(8, a.top - box.top - h - 4);
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;
        // The second level: beside its row (to the right, else to the left of the menu), inside the dialog.
        const sub = modal.querySelector<HTMLElement>('.pl-submenu');
        const parent = sub ? menu.querySelector<HTMLElement>(`[data-act="menu-sub"][data-run="${CSS.escape((sub.dataset.anchor ?? '').slice(4))}"]`) : null;
        if (!sub || !parent) return;
        const m = menu.getBoundingClientRect();
        const r = parent.getBoundingClientRect();
        const sw = sub.offsetWidth;
        const sh = sub.offsetHeight;
        let sl = m.right - box.left + 2;
        if (sl + sw > box.width - 8) sl = Math.max(8, m.left - box.left - sw - 2);
        let st = r.top - box.top - 4;
        if (st + sh > box.height - 8) st = Math.max(8, box.height - 8 - sh);
        sub.style.left = `${Math.round(sl)}px`;
        sub.style.top = `${Math.round(st)}px`;
    },

    /** A list's ⋯: a popup by its button; on a phone a sheet from below. */
    openPersonListMenu(listId: string, from: 'row' | 'detail'): void {
        const st = state;
        const list = anyList(listId);
        if (!st || !list || DataManager.listsReadOnly()) return;
        if (isNarrow()) {
            st.menu = null;
            const rows = this.personListMenuRows(list);
            const blocks = [
                { rows: rows.filter(r => r.id === 'open' || r.id === 'map'), divider: false },
                { rows: rows.filter(r => r.id !== 'open' && r.id !== 'map' && r.id !== 'delete'), divider: true },
                { rows: rows.filter(r => r.id === 'delete'), divider: true },
            ].filter(b => b.rows.length).map(b => ({ ...b, rows: b.rows.map(r => sheetRow(r)) }));
            this.presentMenuSheet(listDisplayName(list), blocks, { subtitle: isItemList(list) ? itemListMeta(list, itemRows(this, list)) : rowMeta(list, this.listProposedShown()) });
            return;
        }
        st.menu = st.menu?.kind === 'list' && st.menu.listId === listId && st.menu.from === from ? null : { kind: 'list', listId, from };
        this.renderPersonLists();
        if (st.menu) this.focusPersonLists('.pl-menu .pl-menu-item');
    },

    /** The people taken out of a list by hand that the tree still has (spec 190 §7); none where the lists cannot change. */
    personListRemovedPeople(list: PersonList): RemovedPerson[] {
        if (!list.removed?.length) return [];
        const persons = DataManager.getData().persons;
        return removedPeopleOf(list, pid => {
            const p = persons[pid];
            return p && !p.isPlaceholder ? { name: shownName(p), years: cardYears(p, false, 'signs') } : null;
        }, DataManager.listsReadOnly());
    },

    /** "Removed by hand: n ›": their list over the foot; on a phone a sheet whose rows put a person back. */
    openPersonListRemoved(listId: string): void {
        const st = state;
        const list = DataManager.getPersonList(listId);
        if (!st || !list) return;
        const people = this.personListRemovedPeople(list);
        if (!people.length) return;
        if (isNarrow()) {
            st.menu = null;
            const a = strings.lists.agent;
            const rows = people.map(p => ({
                label: p.name, ...(p.years ? { sub: p.years } : {}), value: a.putBack, ariaLabel: `${a.putBack}: ${p.name}`,
                run: () => { DataManager.restorePersonToList(listId, p.id); },
            }));
            this.presentMenuSheet(a.removedTitle(people.length), [{ rows }], { subtitle: a.removedLead });
            return;
        }
        st.menu = st.menu?.kind === 'removed' ? null : { kind: 'removed' };
        this.renderPersonLists();
        if (st.menu) this.focusPersonLists('.pa-rm [data-act="pa-putback"]');
    },

    /** Open or close a second level of a list's ⋯ ("Export ›"), its first row focused when it opens. */
    togglePersonListSubmenu(id: string): void {
        const st = state;
        if (st?.menu?.kind !== 'list') return;
        const open = st.menu.sub === id ? undefined : id;
        st.menu = { ...st.menu, sub: open };
        this.renderPersonLists();
        this.focusPersonLists(open ? '.pl-submenu .pl-menu-item' : `[data-act="menu-sub"][data-run="${CSS.escape(id)}"]`);
    },

    /**
     * A person's ⋯: on a phone a sheet (Move up / down in the manual order,
     * the only way there; Remove from the list), elsewhere a popup by it.
     */
    openPersonListPersonMenu(listId: string, personId: PersonId): void {
        const st = state;
        const own = DataManager.getItemList(listId);
        if (st && own) {
            if (DataManager.listsReadOnly() || itemsByRule(own)) return;
            if (isNarrow()) {
                const row = itemRows(this, own).find(r => r.id === personId);
                const acts = this.itemRowActions(own, personId).filter(a => !a.off).map(a => ({ label: a.label, id: `pl-sheet-${a.id}`, icon: a.icon, run: a.run }));
                const of = (...ids: string[]): typeof acts => acts.filter(a => ids.includes(a.id.slice(9)));
                const blocks = [of('up', 'down'), of('open', 'note'), of('remove')].filter(b => b.length).map((rows, i) => ({ rows, divider: i > 0 }));
                st.menu = null;
                if (row) this.presentMenuSheet(row.name, blocks, { subtitle: (own.kind === 'media' ? [row.years, row.note].filter(Boolean).join(' · ') : row.meta) || undefined });
                return;
            }
            st.menu = st.menu?.kind === 'person' && st.menu.pid === personId ? null : { kind: 'person', pid: personId };
            this.renderPersonLists();
            if (st.menu) this.focusPersonLists('.pl-menu .pl-menu-item:not([aria-disabled="true"])');
            return;
        }
        const list = DataManager.getPersonList(listId);
        const p = DataManager.getData().persons[personId];
        if (!st || !list || !p || DataManager.listsReadOnly() || listIsAuto(list)) return;
        if (!isNarrow()) {
            st.menu = st.menu?.kind === 'person' && st.menu.pid === personId ? null : { kind: 'person', pid: personId };
            this.renderPersonLists();
            if (st.menu) this.focusPersonLists('.pl-menu .pl-menu-item:not([aria-disabled="true"])');
            return;
        }
        st.menu = null;
        const t = strings.lists;
        const order = filteredIds(list, listPersonIds(DataManager.getLineageIndex(), list), st.filter, proposedSet(list));
        const at = order.indexOf(personId);
        const moves: Array<{ label: string; id: string; icon: string; run: () => void }> = [];
        if (list.sort === 'manual') {
            if (at > 0) moves.push({ label: t.up, id: 'pl-sheet-up', icon: '↑', run: () => this.movePersonListPerson(listId, personId, -1) });
            if (at >= 0 && at < order.length - 1) moves.push({ label: t.down, id: 'pl-sheet-down', icon: '↓', run: () => this.movePersonListPerson(listId, personId, 1) });
        }
        const remove = { label: t.remove, id: 'pl-sheet-remove', icon: '×', run: () => { DataManager.removePersonsFromList(listId, [personId]); } };
        const pos = listPersonIds(DataManager.getLineageIndex(), list).indexOf(personId) + 1;
        const years = cardYears(p, false, 'signs');
        this.presentMenuSheet(shownName(p), moves.length ? [{ rows: moves }, { rows: [remove], divider: true }] : [{ rows: [remove] }],
            { subtitle: list.sort === 'manual' && pos > 0 ? [String(pos), years].filter(Boolean).join(' · ') : years || undefined });
    },

    /**
     * One step up or down in the manual order (Alt+↑/↓, Move up / down):
     * past the next person shown (a checklist's Left or Done skips the
     * others); said aloud for a screen reader.
     */
    movePersonListPerson(listId: string, personId: PersonId, dir: -1 | 1): boolean {
        const st = state;
        const own = DataManager.getItemList(listId);
        if (st && own) {
            if (itemsByRule(own)) return false;
            const order = itemRows(this, own).map(r => r.id as PersonId);
            const other = order[order.indexOf(personId) + dir];
            const next = other ? placedOrder(order, personId, dir < 0 ? other : null, dir < 0 ? null : other) : null;
            if (!next || !this.orderItemRows(own, personId, next)) return false;
            this.renderPersonLists();
            return true;
        }
        const list = DataManager.getPersonList(listId);
        if (!st || !list || listIsAuto(list) || list.sort !== 'manual' || DataManager.listsReadOnly()) return false;
        const order = list.personIds ?? [];
        const shown = filteredIds(list, listPersonIds(DataManager.getLineageIndex(), list), st.filter, proposedSet(list));
        const at = shown.indexOf(personId);
        const other = shown[at + dir];
        if (at < 0 || !other) return false;
        const next = dir < 0 ? placedOrder(order, personId, other, null) : placedOrder(order, personId, null, other);
        if (!next || !DataManager.setPersonListOrder(listId, next)) return false;
        this.announcePersonListMove(personId, next);
        this.renderPersonLists();
        return true;
    },

    /** The rows of a list of houses or files in a new order: saved, the list is in the manual order; said aloud. */
    orderItemRows(list: ItemList, id: PersonId, order: readonly PersonId[]): boolean {
        const rows = new Map(itemRows(this, list).map(r => [r.id, r]));
        const result = DataManager.orderItemList(list.id, order.flatMap(k => rows.get(k)?.keys ?? []));
        if (sayItemListRefused(this, list, result) || !result.ok) return false;
        this.announcePersonListMove(id, order, rows.get(id)?.title);
        return true;
    },

    /** Say where a moved person (a house, a file) is now (aria-live). */
    announcePersonListMove(personId: PersonId, order: readonly PersonId[], title?: string): void {
        const live = document.querySelector<HTMLElement>(`#${OVERLAY_ID} .pl-live`);
        const p = DataManager.getData().persons[personId];
        const name = title ?? (p ? shownName(p) : '');
        if (!live || !name) return;
        live.textContent = strings.lists.moved(name, order.indexOf(personId) + 1, order.length);
    },

    selectPersonList(listId: string, focus = true): void {
        const st = state;
        if (!st) return;
        if (st.selId !== listId) {
            st.selId = listId;
            st.renaming = false;
            st.filter = 'all';
            st.focusPid = null;
        }
        st.menu = null;
        if (isNarrow()) st.view = 'detail';
        this.renderPersonLists();
        if (focus) this.focusPersonLists(isNarrow() ? '[data-act="back"]' : `.pl-row[data-list="${CSS.escape(listId)}"]`);
    },

    startPersonListRename(listId: string): void {
        const st = state;
        const list = anyList(listId);
        if (!st || !list || DataManager.listsReadOnly()) return;
        st.selId = listId;
        st.menu = null;
        st.renaming = true;
        st.draft = listDisplayName(list);
        if (isNarrow()) st.view = 'detail';
        this.renderPersonLists();
        this.focusPersonLists('[data-key="name-input"]');
    },

    /** Save the edited name; an empty or taken one is not saved (the field says why). True when the editing ended. */
    commitPersonListRename(): boolean {
        const st = state;
        if (!st || !st.renaming || !st.selId) return true;
        const list = anyList(st.selId);
        const draft = st.draft.trim();
        if (!list) { st.renaming = false; return true; }
        if (!draft || DataManager.isPersonListNameTaken(draft, list.id)) return false;
        st.renaming = false;
        if (draft !== listDisplayName(list)) {
            if (isItemList(list)) sayItemListRefused(this, list, DataManager.renameItemList(list.id, draft));
            else DataManager.renamePersonList(list.id, draft);
        }
        this.renderPersonLists();
        this.focusPersonLists(isNarrow() ? '[data-act="menu-detail"]' : '[data-key="name"]');
        return true;
    },

    duplicatePersonListUi(listId: string): void {
        const own = DataManager.getItemList(listId);
        if (own) {
            const result = DataManager.duplicateItemList(listId);
            if (!sayItemListRefused(this, own, result) && result.ok && state) this.selectPersonList(result.list.id);
            return;
        }
        const copy = DataManager.duplicatePersonList(listId);
        if (copy && state) this.selectPersonList(copy.id);
    },

    /**
     * Delete without asking (2e): the toast offers Undo; the next list is chosen. A list another list's rule
     * (of any kind) uses asks first, naming those lists (spec 136 §11); Undo brings the references back with the list.
     */
    deletePersonListUi(listId: string): void {
        const st = state;
        if (!st) return;
        const list = anyList(listId);
        const users = list ? listUsedBy(DataManager.getAllLists(), listId) : [];
        if (list && users.length) {
            const t = strings.lists;
            const shown = users.slice(0, 3).map(l => listDisplayName(l)).join(', ');
            st.menu = null;
            const more = Math.max(0, users.length - 3);
            const keeps = isItemList(list) ? t.items.deleteKeeps[list.kind] : t.deletePeople(t.persons(listPersonIds(DataManager.getLineageIndex(), list).length));
            // "Another list" is the condition of a list of the same kind only.
            const used = listKindOf(list) === 'people' && users.every(l => listKindOf(l) === 'people') ? t.deleteUsedBy(shown, more) : t.items.usedBy(shown, more);
            void this.showConfirm(`${keeps}\n\n${used}`,
                t.deleteTitle(listDisplayName(list)), { confirmLabel: t.menu.delete, variant: 'danger', note: { text: t.deleteUsedNote } })
                .then(ok => {
                    if (ok && state === st) this.deletePersonListNow(listId);
                    else if (state === st) this.renderPersonLists();
                });
            return;
        }
        this.deletePersonListNow(listId);
    },

    deletePersonListNow(listId: string): void {
        const st = state;
        if (!st) return;
        const shown = shownLists(st);
        const at = shown.findIndex(l => l.id === listId);
        if (!(DataManager.getItemList(listId) ? DataManager.deleteItemList(listId) : DataManager.deletePersonList(listId))) return;
        st.menu = null;
        // The last list of the kind chosen: every kind again.
        if (!st.search && shown.length === 1) st.kinds = 'all';
        if (st.selId === listId) {
            const rest = (shown.length > 1 ? shown : shownLists(st)).filter(l => l.id !== listId);
            st.selId = rest[Math.min(Math.max(at, 0), rest.length - 1)]?.id ?? null;
            st.renaming = false;
            if (isNarrow()) st.view = 'list';
        }
        this.renderPersonLists();
        this.focusPersonLists(null);
    },

    setPersonListSortUi(sort: PersonListSort | ItemListSort): void {
        const st = state;
        if (!st?.selId) return;
        const own = DataManager.getItemList(st.selId);
        if (own) {
            st.menu = null;
            DataManager.sortItemList(own.id, sort as ItemListSort);
            this.renderPersonLists();
            this.focusPersonLists('[data-act="sort"]');
            return;
        }
        const list = DataManager.getPersonList(st.selId);
        st.menu = null;
        if (list && !(sort === 'manual' && listIsAuto(list)) && list.sort !== sort) DataManager.setPersonListSort(list.id, sort as PersonListSort);
        this.renderPersonLists();
        this.focusPersonLists('[data-act="sort"]');
    },

    // ---- The highlight of the chosen list (spec 189 §1–§4) ----

    /** Switch the highlight on or off (off keeps the symbol, notes and choices); one undo step with a toast. */
    togglePersonListAlert(listId: string): void {
        const list = anyList(listId);
        if (!list || DataManager.listsReadOnly()) return;
        const a = strings.lists.alert;
        const on = !!alertOf(list)?.on;
        // Switched on, its grid is in sight at once (§2.5).
        if (state) state.uaOpen = !on;
        changeAlert(listId, { on: !on }, { toast: on ? a.offToast : a.onToast(listDisplayName(list)) });
        this.renderPersonLists();
        this.focusPersonLists('[data-key="ua-toggle"]');
    },

    /** The symbol's menu by its button; on a phone a sheet from below. */
    openAlertSymbolMenu(listId: string): void {
        const st = state;
        const list = anyList(listId);
        const alert = list && alertOf(list);
        if (!st || !list || !alert || DataManager.listsReadOnly()) return;
        if (st.menu?.kind === 'symbol') {
            st.menu = null;
            this.renderPersonLists();
            this.focusPersonLists('[data-key="ua-sym"]');
            return;
        }
        if (isNarrow()) {
            st.menu = null;
            const a = strings.lists.alert;
            const cur = alert.symbol;
            const presets = presetsFor(list.kind === 'houses').map(p => ({
                id: `ua-sheet-${p}`, label: presetName(p), iconHtml: alertSymbolHtml({ t: 'emoji', v: PRESET_EMOJI[p] }),
                value: cur?.t === 'emoji' && cur.v === PRESET_EMOJI[p] ? '✓' : undefined,
                run: () => this.setAlertPreset(listId, p),
            }));
            const own = [
                { id: 'ua-sheet-emoji', label: a.otherEmoji, run: () => this.openAlertSymbolField(listId, 'emoji') },
                { id: 'ua-sheet-text', label: a.shortText, sub: a.shortTextSub, run: () => this.openAlertSymbolField(listId, 'text') },
            ];
            const none = [{ id: 'ua-sheet-none', label: a.none, sub: a.noneSub, iconHtml: alertSymbolHtml(null), value: cur ? undefined : '✓', run: () => this.setAlertSymbol(listId, null) }];
            this.presentMenuSheet(a.symbol, [{ rows: presets }, { rows: own, divider: true }, { rows: none, divider: true }], { subtitle: a.prepared });
            return;
        }
        st.menu = { kind: 'symbol', listId, mode: 'main', draft: '', err: null, flag: null };
        this.renderPersonLists();
        this.focusPersonLists('.ua-symmenu [aria-checked="true"]') ;
        if (!document.activeElement?.closest('.ua-symmenu')) this.focusPersonLists('.ua-symmenu .pl-menu-item');
    },

    /** The field of another emoji or a short text (the symbol menu's second page). */
    openAlertSymbolField(listId: string, mode: 'emoji' | 'text'): void {
        const st = state;
        const list = anyList(listId);
        const alert = list && alertOf(list);
        if (!st || !alert) return;
        const cur = alert.symbol;
        const draft = cur && (cur.t === 'text') === (mode === 'text') && !(mode === 'emoji' && alert.preset) ? cur.v : '';
        st.menu = { kind: 'symbol', listId, mode, draft, err: null, flag: null };
        this.renderPersonLists();
        this.focusPersonLists('#ua-own-in');
    },

    /** A ready-made symbol; its name fills a list's empty name or the name the previous one filled (V5). */
    setAlertPreset(listId: string, preset: PersonListAlertPreset): void {
        const list = anyList(listId);
        if (!list || !PRESET_EMOJI[preset]) return;
        const had = alertOf(list)?.preset;
        const prev = had ? presetName(had) : null;
        let name: string | undefined;
        if (!list.name.trim() || (prev !== null && list.name === prev)) {
            name = presetName(preset);
            if (DataManager.isPersonListNameTaken(name, listId)) name = DataManager.suggestPersonListName(name, listId);
        }
        this.applyAlertSymbol(listId, { symbol: { t: 'emoji', v: PRESET_EMOJI[preset] }, preset }, name);
    },

    /** Another emoji, a short text or none (no ready-made symbol then). */
    setAlertSymbol(listId: string, symbol: { t: 'emoji' | 'text'; v: string } | null): void {
        this.applyAlertSymbol(listId, { symbol, preset: undefined });
    },

    applyAlertSymbol(listId: string, patch: { symbol: { t: 'emoji' | 'text'; v: string } | null; preset: PersonListAlertPreset | undefined }, name?: string): void {
        const st = state;
        const list = anyList(listId);
        if (!list || DataManager.listsReadOnly()) return;
        changeAlert(listId, patch, { name, toast: strings.lists.alert.savedToast(name ?? listDisplayName(list)) });
        if (st) st.menu = null;
        this.renderPersonLists();
        this.focusPersonLists('[data-key="ua-sym"]');
    },

    /** Use what the symbol's field holds: one emoji (a flag offers its short text instead) or 1–3 letters or digits. */
    useAlertSymbolDraft(): void {
        const st = state;
        const m = st?.menu;
        if (!st || m?.kind !== 'symbol' || m.mode === 'main') return;
        const a = strings.lists.alert;
        const raw = m.draft.trim();
        if (m.mode === 'emoji') {
            if (FLAG_LETTER.test(raw)) {
                st.menu = { ...m, err: a.flag, flag: flagText(raw) };
            } else {
                const v = cleanEmoji(raw);
                if (v) { this.setAlertSymbol(m.listId, { t: 'emoji', v }); return; }
                st.menu = { ...m, err: a.badEmoji, flag: null };
            }
        } else {
            const v = cleanShortText(raw);
            if (v) { this.setAlertSymbol(m.listId, { t: 'text', v }); return; }
            st.menu = { ...m, err: a.badText, flag: null };
        }
        this.renderPersonLists();
        this.focusPersonLists('#ua-own-in');
    },

    /** Typing in a note or the symbol's field: the draft and its count, without a redraw. */
    onAlertFieldInput(el: HTMLTextAreaElement | HTMLInputElement): void {
        const st = state;
        if (!st) return;
        if (el.id === 'ua-own-in') {
            if (st.menu?.kind === 'symbol') st.menu = { ...st.menu, draft: el.value };
            return;
        }
        let max = 0;
        let counter: HTMLElement | null = null;
        if (el.id === 'ua-note' && st.selId) {
            st.noteDraft = { listId: st.selId, text: el.value };
            max = ALERT_NOTE_MAX;
            counter = document.getElementById('ua-note-n');
        } else if (el.classList.contains('ua-pnote-ta') && st.pnote) {
            st.pnote = { ...st.pnote, text: el.value };
            max = ALERT_PERSON_NOTE_MAX;
            counter = el.parentElement?.querySelector<HTMLElement>('.ua-count') ?? null;
        }
        if (!counter) return;
        const n = graphemeCount(el.value);
        counter.textContent = strings.lists.alert.count(n, max);
        counter.classList.toggle('is-over', n > max);
    },

    /** Save the list's note (leaving the field, Ctrl+Enter); a longer one is kept at 500 characters with a toast. */
    commitAlertNote(keepFocus: boolean): void {
        const st = state;
        const d = st?.noteDraft;
        if (!st || !d) return;
        st.noteDraft = null;
        const list = anyList(d.listId);
        if (!list || !alertOf(list) || DataManager.listsReadOnly()) return;
        const a = strings.lists.alert;
        const over = graphemeCount(d.text.trim()) > ALERT_NOTE_MAX;
        changeAlert(d.listId, { note: d.text.trim() || undefined }, { toast: over ? a.noteClipped(ALERT_NOTE_MAX) : a.savedToast(listDisplayName(list)) });
        this.renderPersonLists();
        if (keepFocus) this.focusPersonLists('#ua-note');
    },

    /** Edit a person's note in place (a fixed list that highlights). */
    startPersonNoteEdit(listId: string, pid: PersonId): void {
        const st = state;
        const list = anyList(listId);
        if (!st || !list || DataManager.listsReadOnly()) return;
        const row = isItemList(list) ? itemRows(this, list).find(r => r.id === pid) : undefined;
        if (isItemList(list) ? !row || itemsByRule(list) : listIsAuto(list) || !list.alert?.on) return;
        if (st.pnote && st.pnote.pid !== pid) this.commitPersonNote(false);
        st.pnote = { listId, pid, text: row ? row.note : list.personNotes?.find(n => n.person === pid)?.note ?? '' };
        this.renderPersonLists();
        const ta = document.querySelector<HTMLTextAreaElement>(`#${OVERLAY_ID} .ua-pnote-ta`);
        if (ta) {
            ta.focus({ preventScroll: false });
            ta.setSelectionRange(ta.value.length, ta.value.length);
        }
    },

    /** Save a person's note (Enter, leaving the field); a longer one is kept at 300 characters with a toast. */
    commitPersonNote(keepFocus: boolean): void {
        const st = state;
        const d = st?.pnote;
        if (!st || !d) return;
        st.pnote = null;
        const over = graphemeCount(d.text.trim()) > ALERT_PERSON_NOTE_MAX;
        const own = DataManager.getItemList(d.listId);
        const row = own && itemRows(this, own).find(r => r.id === d.pid);
        if (own && row) {
            // Unchanged: nothing to save (the notes of joined houses stay each with its own).
            if (d.text.trim() !== row.note) sayItemListRefused(this, own, DataManager.setItemListNote(own.id, row.keys, d.text));
        } else if (!own) DataManager.setPersonListNote(d.listId, d.pid, d.text);
        if (over) this.showToast(strings.lists.alert.noteClipped(ALERT_PERSON_NOTE_MAX));
        this.renderPersonLists();
        if (keepFocus) this.focusPersonNote(d.pid);
    },

    /** The keyboard back on a person's note (its text, else "+ Add note", else the row). */
    focusPersonNote(pid: PersonId): void {
        const modal = document.querySelector<HTMLElement>(`#${OVERLAY_ID} .pl-modal`);
        const row = modal?.querySelector<HTMLElement>(`.pl-person[data-pid="${CSS.escape(pid)}"]`);
        const el = row?.querySelector<HTMLElement>('.ua-pnote [data-act="ua-pnote"]') ?? row;
        el?.focus({ preventScroll: true });
    },

    onPersonListsClick(e: MouseEvent): void {
        const st = state;
        const target = e.target as HTMLElement;
        if (!st) return;
        const el = target.closest<HTMLElement>('[data-act]');
        const act = el?.dataset.act;
        // A click beside an open popup closes it (and does nothing else).
        if (st.menu && !target.closest('.pl-menu') && act !== 'menu-row' && act !== 'menu-detail' && act !== 'sort' && act !== 'person-menu' && act !== 'ua-sym' && act !== 'pa-removed') {
            st.menu = null;
            this.renderPersonLists();
            return;
        }
        const row = target.closest<HTMLElement>('.pl-row');
        if (!act) {
            if (row?.dataset.list) this.selectPersonList(row.dataset.list);
            const person = target.closest<HTMLElement>('.pl-person[tabindex]');
            if (person?.dataset.pid && !target.closest('textarea, input')) this.focusPersonListRow(person.dataset.pid as PersonId);
            // A house or a file opens by a click on its row (not on the handle or its note).
            const own = person?.dataset.pid && st.selId && !target.closest('.pl-handle, .ua-pnote, .ua-pnote-edit') ? DataManager.getItemList(st.selId) : undefined;
            if (own) this.openItemRow(own, person!.dataset.pid!, OVERLAY_ID);
            return;
        }
        const listId = st.selId;
        switch (act) {
            case 'close': this.closePersonLists(); return;
            case 'back':
                st.view = 'list';
                st.renaming = false;
                st.menu = null;
                this.renderPersonLists();
                this.focusPersonLists(listId ? `.pl-row[data-list="${CSS.escape(listId)}"]` : null);
                return;
            case 'new': personListHooks.newList(this, st.kinds === 'houses' || st.kinds === 'media' ? st.kinds : undefined); return;
            case 'kinds':
                st.kinds = (el!.dataset.kinds as KindFilter) ?? 'all';
                this.renderPersonLists();
                return;
            case 'in-materials': if (listId && el!.getAttribute('aria-disabled') !== 'true') openListInMaterials.run?.(this, listId); return;
            // A list the agent is making: its task in the research's queue (spec 190 §4).
            case 'pa-in-queue': if (el!.dataset.task) this.showQueueTask(el!.dataset.task); return;
            case 'order':
                st.order = (el!.dataset.order as Order) ?? 'name';
                this.renderPersonLists();
                return;
            case 'menu-row': if (row?.dataset.list) this.openPersonListMenu(row.dataset.list, 'row'); return;
            case 'menu-detail': if (listId) this.openPersonListMenu(listId, 'detail'); return;
            case 'menu-run': {
                const menu = st.menu;
                if (menu?.kind !== 'list') return;
                const list = anyList(menu.listId);
                const item = list ? this.personListMenuRows(list).flatMap(r => [r, ...(r.children ?? [])]).find(r => r.id === el!.dataset.run && !r.children) : undefined;
                if (item?.disabled) return;
                st.menu = null;
                this.renderPersonLists();
                item?.run();
                return;
            }
            case 'menu-sub': this.togglePersonListSubmenu(el!.dataset.run ?? ''); return;
            case 'sort':
                st.menu = st.menu?.kind === 'sort' ? null : { kind: 'sort' };
                this.renderPersonLists();
                if (st.menu) this.focusPersonLists('.pl-menu [aria-checked="true"]');
                return;
            case 'set-sort':
                if (el!.getAttribute('aria-disabled') === 'true') return;
                this.setPersonListSortUi(el!.dataset.sort as PersonListSort | ItemListSort);
                return;
            case 'rename': if (listId) this.startPersonListRename(listId); return;
            case 'open-table': if (listId) personListHooks.openInTable(this, listId); return;
            case 'play': if (listId && el?.getAttribute('aria-disabled') !== 'true') this.playPersonList(listId); return;
            case 'on-map': if (listId) personListHooks.showOnMap(this, listId); return;
            case 'no-cite': if (listId) personListHooks.openInTable(this, listId, { noSource: true }); return;
            case 'edit-rule': if (listId) personListHooks.editRule?.(this, listId); return;
            case 'rule-whole':
            case 'rule-fold': {
                // The rule or the brief unfolded in place (its whole words, a brief's meta and hint) and folded back (§2.3).
                const req = el?.dataset.key?.endsWith('-req');
                st.ruleWhole = act === 'rule-whole' ? (req ? 'req' : 'rule') : null;
                this.renderPersonLists();
                this.focusPersonLists(`[data-key="${act === 'rule-whole' ? (req ? 'fold-req' : 'fold-rule') : (req ? 'whole-req' : 'whole-rule')}"]`);
                return;
            }
            case 'ua-edit':
                // Highlight's grid unfolded under its row and folded back (§2.5).
                st.uaOpen = !st.uaOpen;
                this.renderPersonLists();
                this.focusPersonLists('[data-key="ua-edit"]');
                return;
            case 'whole-rule':
                // A read-only tree on a phone: the rule's words unfolded in place, kept in the state so that the
                // next drawing (a count coming in) keeps them unfolded; "Collapse" folds them back.
                st.ruleWhole = 'rule';
                this.renderPersonLists();
                this.focusPersonLists('[data-key="fold-rule"]');
                return;
            case 'add-condition': if (listId) this.showNewPersonList({ listId, startWith: 'addCondition' }); return;
            case 'add-person': if (listId) personListHooks.addPerson?.(this, listId); return;
            case 'fill': {
                if (!listId) return;
                const own = DataManager.getItemList(listId);
                if (own) {
                    const result = DataManager.fillItemList(listId);
                    if (!sayItemListRefused(this, own, result) && !result.added) this.showToast(strings.lists.toast.full);
                    return;
                }
                if (DataManager.fillPersonList(listId) === 0) this.showToast(strings.lists.toast.full);
                return;
            }
            case 'delete': if (listId) this.deletePersonListUi(listId); return;
            case 'remove': {
                const pid = target.closest<HTMLElement>('.pl-person')?.dataset.pid as PersonId | undefined;
                if (listId && pid && DataManager.getItemList(listId)) { this.removeItemRow(listId, pid); return; }
                if (listId && pid) {
                    // Keep the keyboard in the rows: the next person's ×, else the previous one's.
                    const next = target.closest('.pl-person')?.nextElementSibling ?? target.closest('.pl-person')?.previousElementSibling;
                    const nextKey = (next as HTMLElement | null)?.querySelector<HTMLElement>('.pl-x')?.dataset.key;
                    DataManager.removePersonsFromList(listId, [pid]);
                    this.renderPersonLists();
                    this.focusPersonLists(nextKey ? `[data-key="${CSS.escape(nextKey)}"]` : '[data-act="sort"]');
                }
                return;
            }
            case 'person-menu': {
                const pid = target.closest<HTMLElement>('.pl-person')?.dataset.pid as PersonId | undefined;
                if (listId && pid) this.openPersonListPersonMenu(listId, pid);
                return;
            }
            case 'person-run': {
                const menu = st.menu;
                if (menu?.kind !== 'person' || !listId || el!.getAttribute('aria-disabled') === 'true') return;
                st.menu = null;
                const run = el!.dataset.run;
                const own = DataManager.getItemList(listId);
                if (own) {
                    const what = this.itemRowActions(own, menu.pid).find(a => a.id === run);
                    this.renderPersonLists();
                    what?.run();
                    return;
                }
                if (run === 'remove') {
                    DataManager.removePersonsFromList(listId, [menu.pid]);
                    this.renderPersonLists();
                    this.focusPersonLists('[data-act="sort"]');
                    return;
                }
                if (!this.movePersonListPerson(listId, menu.pid, run === 'up' ? -1 : 1)) this.renderPersonLists();
                this.focusPersonListRow(menu.pid);
                return;
            }
            case 'ua-toggle': if (listId) this.togglePersonListAlert(listId); return;
            case 'ua-sym': if (listId) this.openAlertSymbolMenu(listId); return;
            case 'ua-preset': if (listId) this.setAlertPreset(listId, el!.dataset.preset as PersonListAlertPreset); return;
            case 'ua-sym-emoji':
            case 'ua-sym-text': if (listId) this.openAlertSymbolField(listId, act === 'ua-sym-text' ? 'text' : 'emoji'); return;
            case 'ua-sym-none': if (listId) this.setAlertSymbol(listId, null); return;
            case 'ua-sym-use': this.useAlertSymbolDraft(); return;
            case 'ua-sym-flag': {
                const m = st.menu;
                if (listId && m?.kind === 'symbol' && m.flag) this.setAlertSymbol(listId, { t: 'text', v: m.flag });
                return;
            }
            case 'ua-where':
            case 'ua-gift': {
                if (!listId || !(el instanceof HTMLInputElement)) return;
                const list = anyList(listId);
                const a = strings.lists.alert;
                const patch = act === 'ua-gift' ? { gift: el.checked } : { where: { [el.dataset.where === 'table' ? 'table' : 'card']: el.checked } as { card: boolean; table: boolean } };
                if (list) changeAlert(listId, patch, { toast: a.savedToast(listDisplayName(list)) });
                this.renderPersonLists();
                this.focusPersonLists(`[data-key="${CSS.escape(el.dataset.key ?? '')}"]`);
                return;
            }
            case 'ua-pnote': {
                const pid = target.closest<HTMLElement>('.pl-person')?.dataset.pid as PersonId | undefined;
                if (listId && pid) this.startPersonNoteEdit(listId, pid);
                return;
            }
            case 'filter':
                st.filter = (el!.dataset.filter as DoneFilter) ?? 'all';
                this.renderPersonLists();
                return;
            // A list from the agent (spec 190 §5, §6).
            case 'pa-fill':
                if (listId && el!.getAttribute('aria-disabled') !== 'true') void this.fillPersonListFromBrief(listId, el!);
                return;
            case 'pa-edit': if (listId) this.openListAgentDialog(listId, 'edit'); return;
            // The people taken out by hand (spec 190 §7): their list; one put back at the end of the list.
            case 'pa-removed': if (listId) this.openPersonListRemoved(listId); return;
            case 'pa-putback': {
                const pid = el!.dataset.pid as PersonId | undefined;
                if (!listId || !pid) return;
                const rowEl = el!.closest('.pa-rm-row');
                const nextPid = ((rowEl?.nextElementSibling ?? rowEl?.previousElementSibling) as HTMLElement | null)?.dataset.pid;
                DataManager.restorePersonToList(listId, pid);
                this.renderPersonLists();
                this.focusPersonLists(st.menu?.kind === 'removed' && nextPid ? `[data-key="pa-putback-${CSS.escape(nextPid)}"]` : '[data-act="sort"]');
                return;
            }
            case 'pa-ok': {
                const rowEl = target.closest<HTMLElement>('.pl-person');
                const pid = rowEl?.dataset.pid as PersonId | undefined;
                if (!listId || !pid) return;
                // The keyboard to the next ✓ (the row stays under All and loses its ✓; under To check it goes).
                const nextOk = (rowEl?.nextElementSibling ?? null)?.querySelector<HTMLElement>('.pa-ok')?.dataset.key
                    ?? (st.filter === 'review' ? rowEl?.previousElementSibling?.querySelector<HTMLElement>('.pa-ok')?.dataset.key : undefined);
                DataManager.confirmProposedInList(listId, [pid]);
                this.renderPersonLists();
                this.focusPersonLists(nextOk ? `[data-key="${CSS.escape(nextOk)}"]` : '[data-act="sort"]');
                return;
            }
            case 'pa-all': {
                const list = listId ? DataManager.getPersonList(listId) : undefined;
                if (!list) return;
                const all = reviewIds(listPersonIds(DataManager.getLineageIndex(), list), proposedSet(list));
                DataManager.confirmProposedInList(list.id, all, true);
                this.renderPersonLists();
                this.focusPersonLists('[data-key="filter-all"]');
                return;
            }
            case 'pa-src': {
                const pid = target.closest<HTMLElement>('.pl-person')?.dataset.pid as PersonId | undefined;
                if (el!.dataset.source) this.showSourceViewer(el!.dataset.source, pid ? { personId: pid } : null);
                return;
            }
            case 'done': {
                const pid = target.closest<HTMLElement>('.pl-person')?.dataset.pid as PersonId | undefined;
                if (!listId || !pid) return;
                // Under Left or Done the row goes away: the keyboard goes to the next box.
                const rowEl = target.closest('.pl-person');
                const next = (rowEl?.nextElementSibling ?? rowEl?.previousElementSibling) as HTMLElement | null;
                const nextKey = st.filter !== 'all' ? next?.querySelector<HTMLElement>('.pl-check')?.dataset.key : el!.dataset.key;
                DataManager.togglePersonListDone(listId, pid);
                this.renderPersonLists();
                this.focusPersonLists(nextKey ? `[data-key="${CSS.escape(nextKey)}"]` : '[data-act="sort"]');
                return;
            }
        }
    },

    onPersonListsKey(e: KeyboardEvent): void {
        const st = state;
        const target = e.target as HTMLElement;
        if (!st) return;
        // The highlight's fields (spec 189 §2, §3): the symbol's own field, the list's note, a person's note.
        if (target.id === 'ua-own-in') {
            if (e.key === 'Enter') { e.preventDefault(); this.useAlertSymbolDraft(); }
            return;
        }
        if (target.id === 'ua-note') {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.commitAlertNote(true); }
            return;
        }
        if (target.classList.contains('ua-pnote-ta')) {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.commitPersonNote(true); }
            return;
        }
        if (target.classList.contains('ua-pnote-t') && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            const pid = target.closest<HTMLElement>('.pl-person')?.dataset.pid as PersonId | undefined;
            if (st.selId && pid) this.startPersonNoteEdit(st.selId, pid);
            return;
        }
        if (e.key === 'Tab' && target.closest('.ua-own')) return;
        // The name being edited: Enter saves, Escape (the global handler) returns.
        if (target.classList.contains('pl-name-input')) {
            if (e.key === 'Enter') {
                e.preventDefault();
                this.commitPersonListRename();
            }
            return;
        }
        // A second level: → (or Enter) on its row opens it, ← in it goes back to the row.
        if (st.menu?.kind === 'list' && e.key === 'ArrowRight' && target.dataset.act === 'menu-sub') {
            e.preventDefault();
            if (st.menu.sub !== target.dataset.run) this.togglePersonListSubmenu(target.dataset.run ?? '');
            else this.focusPersonLists('.pl-submenu .pl-menu-item');
            return;
        }
        if (st.menu?.kind === 'list' && st.menu.sub && e.key === 'ArrowLeft' && target.closest('.pl-submenu')) {
            e.preventDefault();
            const back = st.menu.sub;
            st.menu = { ...st.menu, sub: undefined };
            this.renderPersonLists();
            this.focusPersonLists(`[data-act="menu-sub"][data-run="${CSS.escape(back)}"]`);
            return;
        }
        // An open popup: arrows move, Home / End jump (Escape: the global handler).
        const menu = target.closest<HTMLElement>('.pl-menu');
        if (menu && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End')) {
            e.preventDefault();
            const items = [...menu.querySelectorAll<HTMLElement>('.pl-menu-item, [data-act="pa-putback"]')];
            const i = items.indexOf(target.closest<HTMLElement>('.pl-menu-item, [data-act="pa-putback"]') as HTMLElement);
            const n = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
            items[n]?.focus();
            return;
        }
        // The removed people's list: Tab goes from one "Put back" to the next; past its first or last it closes.
        if (e.key === 'Tab' && st.menu?.kind === 'removed' && menu) {
            const backs = [...menu.querySelectorAll<HTMLElement>('[data-act="pa-putback"]')];
            const i = backs.indexOf(target);
            if (i >= 0 && backs[i + (e.shiftKey ? -1 : 1)]) return;
        }
        if (e.key === 'Tab' && st.menu) {
            st.menu = null;
            this.renderPersonLists();
            return;
        }
        if (target.dataset.key === 'name' && (e.key === 'Enter' || e.key === ' ' || e.key === 'F2')) {
            e.preventDefault();
            if (st.selId) this.startPersonListRename(st.selId);
            return;
        }
        if (e.key === 'F2' && st.selId && !target.closest('input')) {
            e.preventDefault();
            this.startPersonListRename(st.selId);
            return;
        }
        if (target.classList.contains('pl-person') && target.dataset.pid) {
            this.onPersonListRowKey(e, target.dataset.pid as PersonId);
            return;
        }
        const row = target.classList.contains('pl-row') ? target : null;
        if (!row) return;
        const rows = [...document.querySelectorAll<HTMLElement>(`#${OVERLAY_ID} .pl-row`)];
        const i = rows.indexOf(row);
        const go = (n: number): void => {
            const r = rows[Math.max(0, Math.min(rows.length - 1, n))];
            if (!r?.dataset.list) return;
            if (isNarrow()) {
                rows.forEach(x => { x.tabIndex = x === r ? 0 : -1; });
                r.focus();
            } else this.selectPersonList(r.dataset.list);
        };
        switch (e.key) {
            case 'ArrowDown': e.preventDefault(); go(i + 1); return;
            case 'ArrowUp': e.preventDefault(); go(i - 1); return;
            case 'Home': e.preventDefault(); go(0); return;
            case 'End': e.preventDefault(); go(rows.length - 1); return;
            case 'Enter':
            case ' ': {
                e.preventDefault();
                const id = row.dataset.list;
                if (!id) return;
                // A list the agent is still making (spec 190 §4): chosen on a phone, never renamed.
                if (isNarrow()) this.selectPersonList(id);
                else if (e.key === 'Enter' && !id.startsWith(PENDING_PREFIX)) this.startPersonListRename(id);
                return;
            }
            case 'Delete':
                e.preventDefault();
                // A waiting list is not deleted here: its task is dropped in the research's queue (§9).
                if (row.dataset.list && !row.dataset.list.startsWith(PENDING_PREFIX) && !DataManager.listsReadOnly()) this.deletePersonListUi(row.dataset.list);
                return;
        }
    },

    /** The keyboard on a person row of the manual order (one tab stop, roving). */
    focusPersonListRow(pid: PersonId): void {
        const st = state;
        const rows = [...document.querySelectorAll<HTMLElement>(`#${OVERLAY_ID} .pl-person[tabindex]`)];
        const el = rows.find(r => r.dataset.pid === pid);
        if (!st || !el) return;
        st.focusPid = pid;
        rows.forEach(r => { r.tabIndex = r === el ? 0 : -1; });
        el.focus({ preventScroll: true });
        el.scrollIntoView?.({ block: 'nearest' });
    },

    /** A focused person row: ↑/↓ Home/End go along, Alt+↑/↓ move the person. */
    onPersonListRowKey(e: KeyboardEvent, pid: PersonId): void {
        const st = state;
        const listId = st?.selId;
        if (!st || !listId) return;
        const rows = [...document.querySelectorAll<HTMLElement>(`#${OVERLAY_ID} .pl-person[tabindex]`)];
        const i = rows.findIndex(r => r.dataset.pid === pid);
        const go = (n: number): void => {
            const r = rows[Math.max(0, Math.min(rows.length - 1, n))];
            if (r?.dataset.pid) this.focusPersonListRow(r.dataset.pid as PersonId);
        };
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault();
            this.movePersonListPerson(listId, pid, e.key === 'ArrowUp' ? -1 : 1);
            this.focusPersonListRow(pid);
            return;
        }
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        switch (e.key) {
            case 'ArrowDown': e.preventDefault(); go(i + 1); return;
            case 'ArrowUp': e.preventDefault(); go(i - 1); return;
            case 'Home': e.preventDefault(); go(0); return;
            case 'End': e.preventDefault(); go(rows.length - 1); return;
            case 'Enter':
            case ' ': {
                const own = DataManager.getItemList(listId);
                if (!own) return;
                e.preventDefault();
                this.openItemRow(own, pid, OVERLAY_ID);
                return;
            }
        }
    },

    /**
     * The handle pressed (a mouse or a finger, §5): the row lifts and follows
     * the pointer, a line shows where it lands; letting go there saves the
     * order (one undo step), Escape or a cancelled pointer puts it back.
     */
    onPersonListsPointerDown(e: PointerEvent): void {
        const st = state;
        const handle = (e.target as HTMLElement).closest<HTMLElement>('.pl-handle');
        if (!st?.selId || !handle || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
        const row = handle.closest<HTMLElement>('.pl-person');
        const box = row?.closest<HTMLElement>('.pl-people');
        const pid = row?.dataset.pid as PersonId | undefined;
        const list = anyList(st.selId);
        if (!row || !box || !pid || !list || DataManager.listsReadOnly()) return;
        // Houses and files are arranged from any order: the first move makes it the manual one.
        if (isItemList(list) ? itemsByRule(list) : listIsAuto(list) || list.sort !== 'manual') return;
        e.preventDefault();
        st.menu = null;
        document.querySelector(`#${OVERLAY_ID} .pl-menu`)?.remove();
        const line = document.createElement('div');
        line.className = 'pl-drop';
        line.setAttribute('aria-hidden', 'true');
        box.appendChild(line);
        row.classList.add('is-lifted');
        box.classList.add('is-dragging');
        try { handle.setPointerCapture(e.pointerId); } catch { /* the pointer is gone already */ }
        const move = (ev: PointerEvent): void => { if (ev.pointerId === e.pointerId) this.movePersonListDrag(ev.clientY); };
        const up = (ev: PointerEvent): void => { if (ev.pointerId === e.pointerId) this.endPersonListDrag(true); };
        const cancel = (ev: PointerEvent): void => { if (ev.pointerId === e.pointerId) this.endPersonListDrag(false); };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', cancel);
        drag = {
            listId: list.id, pid, pointerId: e.pointerId, row, box, line,
            startY: e.clientY, startScroll: box.scrollTop, before: null, after: null,
            cleanup: () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                window.removeEventListener('pointercancel', cancel);
                try { handle.releasePointerCapture(e.pointerId); } catch { /* released */ }
                row.classList.remove('is-lifted');
                row.style.transform = '';
                box.classList.remove('is-dragging');
                line.remove();
            },
        };
        this.movePersonListDrag(e.clientY);
    },

    /** The lifted row follows the pointer; the line goes into the gap it would land in (the list scrolls at its edges). */
    movePersonListDrag(y: number): void {
        const d = drag;
        if (!d) return;
        const view = d.box.getBoundingClientRect();
        const edge = 28;
        if (y < view.top + edge) d.box.scrollTop -= 10;
        else if (y > view.bottom - edge) d.box.scrollTop += 10;
        d.row.style.transform = `translateY(${Math.round(y - d.startY + d.box.scrollTop - d.startScroll)}px)`;
        const others = [...d.box.querySelectorAll<HTMLElement>('.pl-person')].filter(r => r !== d.row);
        if (!others.length) return;
        let k = 0;
        for (const r of others) {
            const b = r.getBoundingClientRect();
            if (y > b.top + b.height / 2) k++;
            else break;
        }
        const target = others[k];
        d.before = target ? target.dataset.pid as PersonId : null;
        d.after = target ? null : others[others.length - 1].dataset.pid as PersonId;
        const ref = target ?? others[others.length - 1];
        const rb = ref.getBoundingClientRect();
        const top = (target ? rb.top : rb.bottom) - view.top + d.box.scrollTop;
        d.line.style.top = `${Math.round(top - 1.5)}px`;
    },

    /** Let go (`drop`: save where the line is) or put back (Escape, a cancelled pointer). */
    endPersonListDrag(drop: boolean): void {
        const d = drag;
        if (!d) return;
        drag = null;
        d.cleanup();
        const own = DataManager.getItemList(d.listId);
        const list = own ?? DataManager.getPersonList(d.listId);
        const order = own ? itemRows(this, own).map(r => r.id as PersonId) : list?.personIds ?? [];
        const next = drop && list ? placedOrder(order, d.pid, d.before, d.after) : null;
        if (own) {
            if (next) this.orderItemRows(own, d.pid, next);
        } else if (next && DataManager.setPersonListOrder(d.listId, next)) this.announcePersonListMove(d.pid, next);
        renderAfterDrag = false;
        if (state) state.focusPid = d.pid;
        this.renderPersonLists();
        this.focusPersonListRow(d.pid);
    },

    onPersonListsInput(e: Event): void {
        const st = state;
        const el = e.target as HTMLElement;
        if (!st) return;
        if (el instanceof HTMLTextAreaElement || el.id === 'ua-own-in') {
            this.onAlertFieldInput(el as HTMLTextAreaElement | HTMLInputElement);
            return;
        }
        if (!(el instanceof HTMLInputElement)) return;
        if (el.classList.contains('pl-search')) {
            st.search = el.value;
            this.renderPersonLists();
        } else if (el.classList.contains('pl-name-input')) {
            st.draft = el.value;
            // Only the warning under the field changes: redraw it without losing the caret.
            const draft = st.draft.trim();
            const taken = !!draft && !!st.selId && DataManager.isPersonListNameTaken(draft, st.selId);
            el.setAttribute('aria-invalid', String(taken || !draft));
            const row = el.closest('.pl-name-row');
            let err = row?.nextElementSibling?.classList.contains('pl-name-err') ? row.nextElementSibling as HTMLElement : null;
            if (taken) {
                if (!err) {
                    err = document.createElement('p');
                    err.className = 'pl-name-err';
                    err.id = 'pl-name-err';
                    row?.after(err);
                }
                err.textContent = strings.lists.save.dup(DataManager.suggestPersonListName(draft, st.selId!));
                el.setAttribute('aria-describedby', 'pl-name-err');
            } else {
                err?.remove();
                el.removeAttribute('aria-describedby');
            }
        }
    },

    /** Leaving the name field saves it (an empty or taken name: the old one stays). */
    onPersonListsFocusOut(e: FocusEvent): void {
        const st = state;
        const el = e.target as HTMLElement;
        // The notes are saved when the keyboard leaves them (a redraw that keeps the field does not count).
        if (st && (el.id === 'ua-note' || el.classList.contains('ua-pnote-ta'))) {
            const key = el.dataset.key;
            setTimeout(() => {
                const now = document.activeElement as HTMLElement | null;
                if (!state || now?.dataset.key === key) return;
                if (key === 'ua-note') this.commitAlertNote(false);
                else this.commitPersonNote(false);
            }, 0);
            return;
        }
        if (!st || !st.renaming || !el.classList.contains('pl-name-input')) return;
        // A redraw takes the field away too: only a real move of the focus elsewhere ends the editing.
        setTimeout(() => {
            if (!state || !state.renaming) return;
            const now = document.activeElement;
            if (now instanceof HTMLElement && now.classList.contains('pl-name-input')) return;
            if (!this.commitPersonListRename()) {
                state.renaming = false;
                this.renderPersonLists();
            }
        }, 0);
    },
});

/** A row of a list's ⋯ in the phone's sheet; a second level ("Export ›") is a page of the sheet. */
function sheetRow(r: ListMenuRow): { label: string; sub?: string; danger?: boolean; value?: string; id: string; run: () => void; disabled?: boolean; why?: string; page?: { title: string; rows: ReturnType<typeof sheetRow>[] } } {
    return {
        label: r.label, sub: r.sub, danger: r.danger, value: r.checked ? '✓' : undefined, id: `pl-sheet-${r.id}`, run: r.run,
        ...(r.disabled ? { disabled: true, why: r.why } : {}),
        ...(r.children ? { page: { title: r.label, rows: r.children.map(sheetRow) } } : {}),
    };
}
