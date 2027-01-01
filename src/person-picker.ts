/**
 * PersonPicker - Smart person selection component
 * Replaces plain <select> elements with searchable dropdown
 */

import { HouseId, Person, PersonId, StromData } from './types.js';
import { strings } from './strings.js';
import { DataManager } from './data.js';
import { normalizeSearchText as normalizeText, alternateNames, nameMatchesQuery } from './name-search.js';
import { detailMatch } from './search-filter.js';
import { findHousesByQuery, houseOfDetailMatch, type SearchHouses } from './house-search.js';
import { houseTitle, type TreeHouse } from './houses.js';
import { displayYear, shownYear } from './dates.js';
import { nameHtml, surnameDisplay, shownName, shownNameParts, shownSurnameIsBirth, showsBothSurnames, titlesShown, birthNoteText } from './person-name.js';
import { surnameForms, withSurnameRules } from './surnames.js';
import { PickerDistinguisher, RowKeys } from './picker-distinguish.js';
import {
    directLineIds, effectiveScope, getSearchScope, narrowIds, offeredScopes, onSearchScope, setSearchScope, stepScope,
    SEARCH_SCOPES, type ScopeSets, type SearchScope,
} from './search-scope.js';
import { isPhoneBar } from './breakpoints.js';
import { iconSvg } from './icons.js';
import type { FtIndex, FtType } from './fulltext/fulltext-index.js';
import { FT_TYPES } from './fulltext/fulltext-index.js';
import { ftGroupLimit, searchFtAsync, type FtHit } from './fulltext/fulltext-search.js';
import { ftQueryReady, parseQuery, type FtToken } from './fulltext/fulltext-query.js';
import { ftHitSnippet } from './fulltext/fulltext-snippet.js';
import { getFtTypes, onFtTypes, setFtTypes, toggleFtType, ftTypeShown } from './fulltext/fulltext-choice.js';
import { FT_NARROWED, ftChipsHtml, ftFieldLabel, ftGroupHeadHtml, ftHitKey, ftHitRowHtml, ftGroupLabel } from './fulltext/fulltext-rows.js';
import { FtResearchQuery, FIND_LIMIT_LIST, sortFindReply, type FindRow, type FindSorted } from './research-find.js';
import { patchRows, SteadyList } from './fulltext/steady-list.js';
import { PersonSearchIndex, personRowScore, personSearchIndex, runFor, TYPING_SLICE_MS, warmPersonSearch } from './person-search-index.js';
import { FT_RES_SUB_LIMIT, ftGroupHeadResHtml, ftResInresHtml, ftResNoteHtml, ftResRowHtml, ftResKey } from './fulltext/fulltext-research-rows.js';
import { rethrowNotWhole } from './whole-tree.js';

/**
 * Where a picker's scope comes from (spec 137 §1.5): the person whose direct
 * line it narrows to and the people of the view behind it.
 */
export interface PickerScopeSource {
    /** The direct line's person; null = the segment Direct line is not offered. */
    refPersonId(): PersonId | null;
    /** 'main' = the tree's main person (Map, Table): the line under the segments says so. */
    refKind(): 'center' | 'main' | 'dialog';
    /** The view's people; null = no view behind the picker, or it shows the whole tree: In view is not offered. */
    viewPersonIds(): ReadonlySet<PersonId> | null;
    /** The view's name for "In view: Family · 24 people". */
    viewLabel(): string;
}

/** What a picker's scope head shows (renderScopeHead). */
interface ScopeHeadState {
    sets: ScopeSets;
    refPerson: Person | null;
    refKind: 'center' | 'main' | 'dialog';
    viewLabel: string;
    /** The rows after the narrowing. */
    count: number;
    /** A line under the scope's line (the search of the tree: what the scope narrows, spec 165 §1). */
    note?: string;
}

function escHtml(text: string): string {
    return (text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** "Jan Ostrožný (*1871)": the name and the birth year as the picker's rows give it. */
function refPlain(p: Person): string {
    const year = shownYear(p.birthDate);
    return `${shownName(p)}${year ? ` (*${year})` : ''}`;
}

/** The same with the name in bold (HTML). */
function refHtml(p: Person): string {
    const year = shownYear(p.birthDate);
    return `<b>${escHtml(shownName(p))}</b>${year ? ` (*${escHtml(year)})` : ''}`;
}

/** Keyboards (a fine pointer) get the shortcut in the segments' titles. */
function hasKeyboardHint(): boolean {
    return typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: fine)').matches;
}

/** The scope head's markup: the segments, the count and the line saying what the narrowing keeps. */
function buildScopeHead(): HTMLElement {
    const S = strings.searchScope;
    const head = document.createElement('div');
    head.className = 'person-picker-head';
    const label = (s: SearchScope) => s === 'tree' ? S.tree : s === 'line' ? S.line : S.view;
    head.innerHTML = `<div class="person-picker-head-row">`
        + `<div class="sel-seg person-picker-scope" role="radiogroup" aria-label="${escHtml(S.group)}">`
        + SEARCH_SCOPES.map(s => `<button type="button" class="sel-opt" data-sel-form="seg" role="radio" aria-checked="false" tabindex="-1" data-scope="${s}">${escHtml(label(s))}</button>`).join('')
        + `</div><span class="person-picker-count" aria-live="polite"></span></div>`
        + `<div class="person-picker-ref" hidden></div>`;
    return head;
}

/**
 * Draw a scope head's state (both pickers draw the same): the offered
 * segments (a scope not offered here is hidden), the one in effect checked,
 * the titles, the count and the line under the segments. The buttons stay
 * (no redraw), so the focus and the hover are kept.
 */
function renderScopeHead(head: HTMLElement, st: ScopeHeadState): void {
    const S = strings.searchScope;
    const scope = effectiveScope(getSearchScope(), st.sets);
    const offered = offeredScopes(st.sets);
    const keys = hasKeyboardHint() ? ` ${S.altKeys}` : '';
    head.querySelectorAll<HTMLButtonElement>('.person-picker-scope > [data-scope]').forEach(btn => {
        const s = btn.dataset.scope as SearchScope;
        btn.hidden = !offered.includes(s);
        btn.classList.toggle('is-last', s === offered[offered.length - 1]);
        btn.setAttribute('aria-checked', String(s === scope));
        btn.tabIndex = s === scope ? 0 : -1;
        const title = s === 'tree' ? S.treeTitle
            : s === 'line' ? (st.refPerson ? S.lineTitle(refPlain(st.refPerson)) : '')
            : S.viewTitle(st.sets.view?.size ?? 0);
        btn.title = title + keys;
    });
    const countText = strings.search.resultCount(st.count);
    const count = head.querySelector<HTMLElement>('.person-picker-count');
    if (count && count.textContent !== countText) count.textContent = countText;
    const ref = head.querySelector<HTMLElement>('.person-picker-ref');
    if (!ref) return;
    let html = '';
    if (scope === 'line' && st.refPerson) {
        html = st.refKind === 'main' ? S.lineRefMain(refHtml(st.refPerson)) : S.lineRef(refHtml(st.refPerson));
    } else if (scope === 'view' && st.sets.view) {
        html = S.viewRef(escHtml(st.viewLabel), st.sets.view.size);
    }
    if (html && st.note) html += `<br><span class="person-picker-scopenote">${escHtml(st.note)}</span>`;
    // A phone has no room beside the segments: the count ends the line under them.
    if (isPhoneBar()) html = html ? `${html} · <b>${escHtml(countText)}</b>` : `<b>${escHtml(countText)}</b>`;
    ref.hidden = !html;
    if (ref.innerHTML !== html) ref.innerHTML = html;
}

/**
 * A press on a control of the list keeps the focus in the field (a blur would
 * fold the toolbar's search or close a dialog's list). Only the mouse's
 * pointerdown is cancelled: WebKit on a touch screen (iPhone, iPad) drops the
 * tap's click with a cancelled pointerdown, so there the compatibility
 * mousedown keeps the focus and the tap still clicks.
 */
export function keepFocusOnPress(el: HTMLElement, when: (e: Event) => boolean = () => true): void {
    el.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse' && when(e)) e.preventDefault(); });
    el.addEventListener('mousedown', (e) => { if (when(e)) e.preventDefault(); });
}

/**
 * Wire a scope head: a press keeps the focus in the field (a blur would fold
 * the toolbar's search or close a dialog's list), a click chooses, ←/→ walk
 * the segments, Esc goes back to the field.
 */
function wireScopeHead(head: HTMLElement, input: HTMLInputElement, sets: () => ScopeSets): void {
    keepFocusOnPress(head, e => !!(e.target as HTMLElement).closest('.person-picker-head'));
    head.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-scope]');
        if (!btn) return;
        e.stopPropagation();
        const keyboard = document.activeElement === btn;
        setSearchScope(btn.dataset.scope as SearchScope);
        // Chosen on the segment by the keyboard: it keeps the focus; by a click the field has it.
        if (!keyboard) input.focus();
    });
    head.addEventListener('keydown', (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-scope]');
        if (!btn) return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            const next = stepScope(getSearchScope(), sets(), e.key === 'ArrowLeft' ? -1 : 1);
            setSearchScope(next);
            head.querySelector<HTMLButtonElement>(`[data-scope="${next}"]`)?.focus();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            input.focus();
        }
    });
}

/**
 * Sort persons by name (lastName, firstName)
 */
function sortByName(a: Person, b: Person): number {
    const nameA = `${a.lastName} ${a.firstName}`.toLowerCase();
    const nameB = `${b.lastName} ${b.firstName}`.toLowerCase();
    return nameA.localeCompare(nameB);
}

/**
 * Calculate match score for a person against a query
 * Higher score = better match
 */
function calculateMatchScore(person: Person, query: string, data: StromData | null, details = false): number {
    const firstName = normalizeText(person.firstName);
    const lastName = normalizeText(person.lastName);
    const fullName = `${firstName} ${lastName}`;

    // Exact match at beginning = highest score
    if (firstName.startsWith(query)) return 100;
    if (lastName.startsWith(query)) return 90;
    if (fullName.startsWith(query)) return 85;

    // Match anywhere in name
    const firstNameIdx = firstName.indexOf(query);
    const lastNameIdx = lastName.indexOf(query);

    if (firstNameIdx >= 0) return 70 - firstNameIdx;  // Earlier position = higher score
    if (lastNameIdx >= 0) return 60 - lastNameIdx;

    // Other forms of the surname and the person's name variants: someone
    // searching "Fisek" must find "Fíšková", "Fischek" the alias.
    const alternates = alternateNames(person, data);
    if (alternates.some(n => n.startsWith(query))) return 55;
    if (alternates.some(n => n.includes(query))) return 45;
    // Multi-word query spread over first name and an alternate surname.
    if (query.includes(' ') && nameMatchesQuery(person, query, data)) return 40;

    // Birth year match
    const birthYear = person.birthDate?.split('-')[0] || '';
    if (birthYear && birthYear.includes(query)) return 30;

    // A cause of death or a house ("cholera", "čp. 13") — the toolbar search only.
    if (details && detailMatch(person, query, data)) return 20;

    return 0;  // No match
}

/**
 * Filter and sort persons based on search query
 */
export function filterAndSort(query: string, persons: Person[], data: StromData | null, details = false): Person[] {
    const normalized = normalizeText(query.trim());

    if (!normalized) {
        // Empty query - return all sorted alphabetically
        return [...persons].sort(sortByName);
    }

    // Score and filter matching persons, as one pass over the tree: the
    // tree's surname rules are worked out once, not per person (counting the
    // tree's people for every scored person took 11-18 s a keystroke at 20 000).
    const score = () => persons.map(p => ({
        person: p,
        score: calculateMatchScore(p, normalized, data, details)
    }));
    return (data ? withSurnameRules(data, score) : score())
        .filter(item => item.score > 0)
        .sort((a, b) => {
            // Higher score first
            if (b.score !== a.score) return b.score - a.score;
            // Then alphabetically
            return sortByName(a.person, b.person);
        })
        .map(item => item.person);
}

/**
 * Found by the surname the shown name leaves out (Settings → "Surname
 * display", Person.primaryName), as a row under the name: "po sňatku
 * Nováková" when only the birth surname shows, "dříve Zástěrová" when the
 * person goes by the birth surname, "roz. Dvořáková" when only the married
 * one shows, the surname marked. '' when nothing is hidden, the name already
 * carries "(roz. …)", or no word of `query` matched only the hidden surname.
 */
export function hiddenSurnameMatchHtml(person: Person, query: string, data: StromData | null, display = surnameDisplay()): string {
    const married = person.marriedSurname?.trim();
    if (!married || person.isPlaceholder) return '';
    // Both surnames shown as one official name (spec 192): nothing is hidden.
    if (showsBothSurnames(person)) return '';
    if (shownNameParts(person, '', titlesShown(), display).birthNote) return '';
    const words = normalizeText(query.trim()).split(' ').filter(Boolean);
    if (!words.length) return '';
    const formsOf = (surname: string): string[] =>
        (data ? surnameForms(surname, data) : [surname]).map(f => normalizeText(f)).filter(Boolean);
    const shownIsBirth = shownSurnameIsBirth(person, display);
    const hidden = shownIsBirth ? married : person.lastName ?? '';
    const shown = [normalizeText(person.firstName ?? ''), ...formsOf(shownIsBirth ? person.lastName ?? '' : married)];
    const hiddenForms = formsOf(hidden);
    const found = words.some(w => !shown.some(n => n.includes(w)) && hiddenForms.some(n => n.includes(w)));
    if (!found || !hidden.trim()) return '';
    const marked = `\u0000`;
    const label = !shownIsBirth ? strings.search.birth
        : person.primaryName === 'birth' && display !== 'birth' ? strings.search.former
        : strings.search.married;
    const [before, after = ''] = label(marked).split(marked);
    const esc = (text: string): string => text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    return `<div class="person-picker-match">${esc(before)}<mark>${esc(hidden.trim())}</mark>${esc(after)}</div>`;
}

/** The text of a small piece of the picker's own HTML (tags dropped, entities read). */
function htmlToText(html: string): string {
    if (!html) return '';
    return html.replace(/<[^>]*>/g, '')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
        .trim();
}

export interface PersonPickerOptions {
    containerId: string;
    onSelect: (personId: PersonId) => void;
    filter?: (person: Person) => boolean;
    placeholder?: string;
    showBirthYear?: boolean;
    persons?: Person[];
    /** Tree the persons belong to (surname groups); defaults to the active tree. */
    data?: StromData;
    /** Also find people by a cause of death or a house, and say where it matched. */
    searchDetails?: boolean;
    /** Open the list as soon as the field gets focus (the toolbar search); otherwise on a click, typing or ArrowDown. */
    openOnFocus?: boolean;
    /**
     * A row's tag after the name and a link under it (the map's search: a
     * person outside the selection, "Show in the whole tree"); null: none.
     * The link closes the list and clears the field.
     */
    rowNote?: (person: Person) => { tag: string; action?: { label: string; run: (id: PersonId) => void } } | null;
    /** The search scope (spec 137): without it the picker has no scope head. */
    scope?: PickerScopeSource;
    /**
     * Houses in the search (spec 030 §15): the group "Houses" above the people
     * (a row opens the house's page) and "House ›" on a person found by a
     * house number. `of` gives the tree's houses (null: none).
     */
    houses?: {
        of(data: StromData): SearchHouses | null;
        open(id: HouseId): void;
        /** Read them in short tasks beforehand (the search of the tree). */
        warm?(): Promise<void>;
        /** Known already that the tree has none. */
        none?(data: StromData): boolean;
    };
    /**
     * The search of the tree (spec 165, the toolbar only): under the people
     * the groups of the other types, the type chips in the head, the panel of
     * all results. Without it the picker searches people only.
     */
    fulltext?: PickerFulltext;
    /**
     * The list in groups (spec 178 §15, Reassign…): the rows in the order of
     * the groups (within a group as the search ranks them), the group's
     * heading over its first row, a quiet note after a row's name, the rows
     * of the `muted` group dimmed. `of` is a lookup worked out when the
     * picker opens, never a walk of the tree.
     */
    groups?: PickerGroups;
    /**
     * A pencil "Edit {name}" on every person's row (spec 178 §12, the toolbar's
     * search only; with `fulltext`, where it may edit): the person's editor;
     * Shift+Enter on the row does the same. It takes the place of "Edit ›".
     */
    editButton?: boolean;
}

/** The groups of a picker's list (PersonPickerOptions.groups). */
export interface PickerGroups {
    labels: readonly string[];
    of(person: Person): number;
    note?(person: Person): string;
    muted?: number;
}

/** What the search of the tree needs from its host (spec 165, `src/ui/search.ts`). */
export interface PickerFulltext {
    /** The index of the tree now, when it is built (null: not yet). */
    peek(): FtIndex | null;
    /** Build the index of the tree now (or take the one built): the field's first focus after a change of the data. */
    build(): Promise<FtIndex>;
    /** Is a type there to open in this copy (a type that is not has no group). */
    available?(type: FtType): boolean;
    /** Open a result (the list closes, the query stays); `edit`: a person's "Edit ›". */
    open(hit: FtHit, how?: { edit?: boolean }): void;
    /** The panel of all results, with these types chosen (null: every type). */
    showAll(query: string, types: readonly FtType[] | null): void;
    /** May a row offer "Edit ›" (not in a copy to read only). */
    canEdit(): boolean;
    /** The list opened or closed (the badge of the chosen types). */
    onOpen?(open: boolean): void;
    /** The research asked through its bridge (spec 165 §7): the group "In the research", a house's story and history. */
    research?: PickerFtResearch;
}

/** What the group "In the research" needs from its host (spec 165 §7). */
export interface PickerFtResearch {
    /** The bridge's address when the research may be asked now (running, `find`, not a device, not view mode); null: no group, quietly. */
    base(): string | null;
    /** The tree's house of a research's house key (null: the tree does not know it). */
    treeHouse(key: string): { id: string; title: string } | null;
    /** Open a row of the research: the queue at its task, the overview's waiting, the house's page, the terminal. */
    open(row: FindRow, query: string): void;
    /** "In the research files: n lines › strom grep": the terminal with the query. */
    openFiles(query: string): void;
    /** The line "Searching the tree only." with the mark "Research off" (spec 172 §8); '' when the research is not off. */
    offLine?(): string;
}

/** The state of one query of the search of the tree. */
interface FtState {
    query: string;
    toks: FtToken[];
    /** A word of 3 characters or a phrase: the other types are searched. */
    ready: boolean;
    /** The scope's people (null: the whole tree). */
    narrow: ReadonlySet<PersonId> | null;
    /** The groups found so far in the scope, in the order they came. */
    groups: Map<FtType, FtHit[]>;
    /** The results of each type in the whole tree (what the narrowing hid). */
    whole: Map<FtType, number>;
    /** The people the index found and filterAndSort did not: the field it was in. */
    personHits: Map<PersonId, FtHit>;
    done: boolean;
    abort: AbortController | null;
    /** The state of the tree the people were searched in (the same query is not searched again in it). */
    revision: string;
    /** Anything is searched beyond the people. */
    rest: boolean;
    /** The types this tree can answer with: their chips are there while they are searched. */
    types: FtType[];
    /** The list's width for this query: it stays what it was when the people came. */
    width: number | null;
}

/** The people of a query being searched: in short tasks, ended by the next character. */
interface FtPeopleRun {
    query: string;
    steps: Generator<void, Person[], void>;
    people: PersonSearchIndex;
    keepChosen: boolean;
    /** How long after `since` the other types and the research are searched. */
    pause: number;
    since: number;
    timer: ReturnType<typeof setTimeout> | null;
}

/** A pause in typing after which the other types and the research are searched (ms). */
const FT_REST_PAUSE_MS = 300;
/** The people are drawn in the character's own task when they are found within this (ms). */
const FT_FIRST_SLICE_MS = 12;
/** What can be pressed in the list of the search of the tree. */
const FT_ACTIONS = '.person-picker-item, .person-picker-house, .person-picker-list button, .person-picker-types [data-type], .person-picker-all, .person-picker-retry';

const BATCH_SIZE = 50;

export class PersonPicker {
    private options: PersonPickerOptions;
    private container: HTMLElement;
    private input: HTMLInputElement;
    private dropdown: HTMLElement;
    private toggleBtn: HTMLButtonElement;
    private selectedIndex: number = -1;
    /** The houses the query finds (spec 030 §15), above the people; the selection counts them first. */
    private houseHits: TreeHouse[] = [];
    private filteredPersons: Person[] = [];
    private allPersons: Person[] = [];
    private selectedPersonId: PersonId | null = null;
    private isOpen: boolean = false;
    private outsideClickHandler: ((e: MouseEvent) => void) | null = null;
    private displayedCount: number = BATCH_SIZE;
    /** Lines telling apart the rows of the same name in the current result. */
    private distinguisher: PickerDistinguisher | null = null;
    /** The scrolled list of rows: the dropdown itself, or under the scope head (spec 137). */
    private list: HTMLElement;
    private head: HTMLElement | null = null;
    /** The narrowed scopes' people, worked out when the list opens (never while typing). */
    private scopeSets: ScopeSets | null = null;
    /** The matches in the whole tree before the narrowing. */
    private wholeCount = 0;
    private offScope: (() => void) | null = null;
    /** The search of the tree (spec 165): the query's state, the results by their key, the chips, the foot. */
    private ft: FtState | null = null;
    private ftHits = new Map<string, FtHit>();
    private ftChips: HTMLElement | null = null;
    private ftFoot: HTMLElement | null = null;
    /** The visual viewport is followed (the keyboard of a phone, spec 165 §6). */
    private ftKeyboardWired = false;
    private ftLive: HTMLElement | null = null;
    private ftLiveTimer: ReturnType<typeof setTimeout> | null = null;
    /** Nothing in the scope (people and their texts), something in the whole tree (Enter searches there). */
    private ftNarrowEmpty = false;
    /** The rows are groups (no lazy loading of the people). */
    private ftGrouped = false;
    /** Rows before and after the people of a plain list (the hint of an empty field, "Other types from 3 characters"). */
    private listPrefix = '';
    private listSuffix = '';
    private offTypes: (() => void) | null = null;
    /** The research's query (spec 165 §7), its rows by their key, its status line under the chips. */
    private ftRes: FtResearchQuery | null = null;
    /**
     * The list's size held while a query is still being searched (1214): the tree's groups come one by one and the
     * research answers later, each drawing the list again; it keeps the size it had (its rows scroll inside) and
     * takes the new one once, when everything is there. Null: the list sizes to its content.
     */
    private held: { w: number; h: number } | null = null;
    private ftResRows = new Map<string, FindRow>();
    private ftResNote: HTMLElement | null = null;
    /** The people of the newest query, until they are found; the list shows the query before. */
    private ftRun: FtPeopleRun | null = null;
    /** The wait before the other types are searched. */
    private ftRestTimer: ReturnType<typeof setTimeout> | null = null;
    /** The open tree's people as the search read them last. */
    private ftPeople: PersonSearchIndex | null = null;
    /** What the search reads is being read (ensureFtIndex). */
    private ftWarming = false;
    /** What was pressed in the list and when; nothing is drawn under a press (`ftDrawLater`). */
    private ftSteady: SteadyList | null = null;
    private ftDrawLater: { keep: boolean } | null = null;
    /** Something of the open list is drawn. */
    private ftDrawn = false;
    /** The rows' keys for the distinguishing lines, in one state of the tree. */
    private ftKeys: { revision: string; keys: RowKeys } | null = null;
    /** The distinguishing lines of the rows the index added: the rows before them keep theirs. */
    private ftAddedLines: PickerDistinguisher | null = null;
    /** The heights the chips and the research's line may take, by what decides them. */
    private ftPlaces = new Map<string, number>();

    constructor(options: PersonPickerOptions) {
        this.options = {
            showBirthYear: true,
            placeholder: strings.personPicker.placeholder,
            ...options
        };

        const container = document.getElementById(options.containerId);
        if (!container) {
            throw new Error(`Container not found: ${options.containerId}`);
        }
        this.container = container;
        this.input = document.createElement('input');
        this.dropdown = document.createElement('div');
        this.list = this.dropdown;
        this.toggleBtn = document.createElement('button');

        this.init();
    }

    private init(): void {
        // Set persons - use provided list or get all from DataManager
        this.allPersons = this.options.persons || DataManager.getAllPersons();
        if (this.options.filter) {
            this.allPersons = this.allPersons.filter(this.options.filter);
        }

        // Build HTML structure
        this.container.innerHTML = '';
        this.container.className = 'person-picker';

        // Input
        this.input = document.createElement('input');
        this.input.type = 'text';
        this.input.className = 'person-picker-input';
        this.input.placeholder = this.options.placeholder || '';
        this.input.autocomplete = 'off';
        // A name search, not prose: no auto-capitals, corrections or spell
        // check (a phone keyboard rewrote the query while typing).
        this.input.setAttribute('autocapitalize', 'off');
        this.input.setAttribute('autocorrect', 'off');
        this.input.spellcheck = false;
        this.container.appendChild(this.input);

        // Toggle button
        this.toggleBtn = document.createElement('button');
        this.toggleBtn.type = 'button';
        this.toggleBtn.className = 'person-picker-toggle';
        this.toggleBtn.innerHTML = '&#9662;';  // Down arrow
        this.toggleBtn.setAttribute('aria-label', strings.personPicker.showList);
        this.container.appendChild(this.toggleBtn);

        // Dropdown
        this.dropdown = document.createElement('div');
        this.dropdown.className = 'person-picker-dropdown';
        this.list = this.dropdown;
        if (this.options.scope) {
            // The scope head stands, only the rows scroll (spec 137 §1.2).
            this.dropdown.classList.add('has-scope');
            this.dropdown.setAttribute('role', 'presentation');
            this.head = buildScopeHead();
            this.list = document.createElement('div');
            this.list.className = 'person-picker-list';
            this.dropdown.append(this.head, this.list);
            wireScopeHead(this.head, this.input, () => this.currentSets());
            // Tab from the last segment (or away by a click elsewhere): the list closes.
            this.dropdown.addEventListener('focusout', (e) => {
                const to = e.relatedTarget as Node | null;
                if (to && !this.container.contains(to)) this.hide();
            });
            this.offScope = onSearchScope(() => {
                if (!this.isOpen) return;
                this.computeScopeSets();
                this.renderDropdown();
            });
        }
        this.list.setAttribute('role', 'listbox');
        this.list.setAttribute('aria-label', this.options.placeholder || strings.personPicker.placeholder);
        if (this.options.fulltext) this.initFulltext();
        this.container.appendChild(this.dropdown);

        // Event listeners
        this.input.addEventListener('input', () => this.handleInput());
        // Open on a deliberate gesture (click/tap, typing, ArrowDown), not on
        // focus alone: a dialog that focuses this field on opening would drop
        // the list over its own buttons.
        this.input.addEventListener('click', () => { if (!this.isOpen) this.show(); });
        if (this.options.openOnFocus) this.input.addEventListener('focus', () => this.show());
        this.input.addEventListener('keydown', (e) => this.handleKeydown(e));
        this.toggleBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (this.isOpen) {
                this.hide();
            } else {
                this.show();
                this.input.focus();
            }
        });

        // Close on outside click. Keep the reference — destroy() must remove
        // it, or every picker instance leaks a document-level handler (and
        // retains its whole persons array) for the page lifetime.
        this.outsideClickHandler = (e: MouseEvent) => {
            if (!this.container.contains(e.target as Node)) {
                this.hide();
            }
        };
        document.addEventListener('click', this.outsideClickHandler);
    }

    /**
     * Update the list of persons (useful when persons change)
     */
    setPersons(persons: Person[]): void {
        this.allPersons = persons;
        if (this.options.filter) {
            this.allPersons = this.allPersons.filter(this.options.filter);
        }
        if (this.isOpen) {
            this.renderDropdown();
        }
    }

    /**
     * Show dropdown. `pause`: how long the search of the tree waits before it goes beyond the people (while typing).
     */
    show(pause = 0): void {
        // The narrowed sets are worked out on opening, not on every keystroke (spec 137 §0.2).
        if (!this.isOpen || !this.scopeSets) this.computeScopeSets();
        const opening = !this.isOpen;
        this.isOpen = true;
        if (opening) this.options.fulltext?.onOpen?.(true);
        // Render first so the dropdown has content: its width is content-driven
        // (see positionDropdown), which requires the items to be in the DOM and
        // the dropdown to be visible before we can measure it. A list already open
        // (the field focused again) keeps the row the arrows chose.
        if (this.options.fulltext) this.renderFt(!opening, pause);
        else this.renderDropdown();
        this.dropdown.classList.add('active');
        this.positionDropdown();
    }

    /**
     * Position dropdown using fixed positioning.
     *
     * The dropdown sizes to its content (long names must not be squashed to the
     * width of a narrow search input, esp. on mobile where the toolbar search is
     * ~140px): min-width matches the input so it is never narrower than before,
     * width follows the content, and max-width is clamped to the viewport. The
     * left edge is then clamped so the dropdown never overflows the screen edge.
     */
    private positionDropdown(): void {
        const inputRect = this.input.getBoundingClientRect();
        const margin = 8;  // keep the dropdown off the very screen edge
        this.dropdown.style.top = `${inputRect.bottom + 4}px`;
        if (this.head && isPhoneBar()) {
            // A phone (spec 137 §5): the three 44px segments need the room — the
            // screen's width upright, sideways from the field's left edge, at most 440px.
            // 8px under the field: the 44px hit areas of the field's × and funnel reach below it.
            this.dropdown.style.top = `${inputRect.bottom + 8}px`;
            const upright = window.innerWidth <= 640;
            // The search of the tree (spec 165 §6): upright the list takes the screen under the bar (its bottom over the
            // keyboard); sideways it stays under the field, as tall as the window leaves it.
            this.placeFtPhone(upright, inputRect.bottom);
            const left = upright ? margin : Math.max(margin, inputRect.left);
            const width = upright ? window.innerWidth - margin * 2 : Math.min(440, window.innerWidth - margin - left);
            this.dropdown.style.minWidth = '';
            this.dropdown.style.maxWidth = '';
            this.dropdown.style.width = `${width}px`;
            this.dropdown.style.left = `${left}px`;
            this.dropdown.style.height = this.held && !upright ? `${this.held.h}px` : '';
            return;
        }
        this.dropdown.style.minWidth = `${inputRect.width}px`;
        this.dropdown.style.maxWidth = `${Math.max(inputRect.width, window.innerWidth - margin * 2)}px`;
        // The search of the tree: a query keeps the width it got with its people, its height is held while it is searched.
        const width = this.options.fulltext ? this.ft?.width : this.held?.w;
        this.dropdown.style.width = width ? `${width}px` : 'max-content';
        this.dropdown.style.height = this.held ? `${this.held.h}px` : '';

        // Measure the resolved width and clamp horizontally so the dropdown
        // stays fully on-screen (extend right from the input when there is room,
        // otherwise flip/clamp against the right edge).
        const dropdownWidth = this.dropdown.offsetWidth;
        let left = inputRect.left;
        if (left + dropdownWidth > window.innerWidth - margin) {
            left = window.innerWidth - margin - dropdownWidth;
        }
        if (left < margin) left = margin;
        this.dropdown.style.left = `${left}px`;
    }

    /**
     * The search of the tree on a phone (spec 165 §6): upright `ft-full`, the
     * list over the whole screen from under the bar (`--ft-top`) to the
     * on-screen keyboard (`--ft-bottom`, from `visualViewport`); sideways
     * `ft-land`, under the field, at most the window's height minus the bar
     * and 16 px (`--ft-max`).
     */
    private placeFtPhone(upright: boolean, top: number): void {
        if (!this.options.fulltext) return;
        this.dropdown.classList.toggle('ft-full', upright);
        this.dropdown.classList.toggle('ft-land', !upright);
        this.dropdown.style.setProperty('--ft-top', `${Math.round(top + 8)}px`);
        this.dropdown.style.setProperty('--ft-max', `${Math.max(120, Math.round(window.innerHeight - top - 8 - 16))}px`);
        this.followFtKeyboard();
    }

    /** The list's bottom over the on-screen keyboard while it is open (the chips and "All results" stay seen). */
    private followFtKeyboard(): void {
        const vv = typeof window !== 'undefined' ? window.visualViewport : null;
        const place = () => {
            const covered = vv && this.isOpen ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
            if (covered) this.dropdown.style.setProperty('--ft-bottom', `${Math.round(covered)}px`);
            else this.dropdown.style.removeProperty('--ft-bottom');
        };
        place();
        if (!vv || this.ftKeyboardWired) return;
        this.ftKeyboardWired = true;
        vv.addEventListener('resize', place);
        vv.addEventListener('scroll', place);
    }

    /**
     * Hide dropdown
     */
    hide(): void {
        const wasOpen = this.isOpen;
        this.isOpen = false;
        this.dropdown.classList.remove('active', 'ft-full', 'ft-land');
        this.releaseSize();
        this.selectedIndex = -1;
        // A search of the tree still running stops; the next opening searches anew.
        this.stopFt();
        this.ft = null;
        this.ftDrawn = false;
        this.ftDrawLater = null;
        this.ftSteady?.reset();
        if (wasOpen) this.options.fulltext?.onOpen?.(false);
    }

    /**
     * Clear selection
     */
    clear(): void {
        this.input.value = '';
        this.selectedPersonId = null;
        this.selectedIndex = -1;
    }

    /**
     * Get selected person ID
     */
    getValue(): PersonId | null {
        return this.selectedPersonId;
    }

    /**
     * Set selected person
     */
    setValue(personId: PersonId): void {
        const person = this.allPersons.find(p => p.id === personId);
        if (person) {
            this.selectedPersonId = personId;
            this.input.value = this.formatPersonName(person);
        }
    }

    /**
     * Handle input changes
     */
    private handleInput(): void {
        this.selectedPersonId = null;  // Clear selection when typing
        // The query erased: the choice of types ends with it (spec 165 §3).
        if (this.options.fulltext && !this.input.value.trim()) setFtTypes(null);
        this.show(FT_REST_PAUSE_MS);
    }

    /**
     * Handle keyboard navigation
     */
    private handleKeydown(e: KeyboardEvent): void {
        switch (e.key) {
            case 'ArrowDown':
                e.preventDefault();
                if (!this.isOpen) { this.show(); break; }
                this.settlePeople();
                this.navigateList(1);
                break;
            case 'ArrowUp':
                e.preventDefault();
                this.settlePeople();
                this.navigateList(-1);
                break;
            case 'Enter':
                e.preventDefault();
                // What is written is what Enter takes from: its people first, when they are still being searched.
                this.settlePeople();
                // Nobody in the narrowed scope, matches in the whole tree: Enter searches there (spec 137 §3).
                if (this.isOpen && this.narrowedEmpty()) {
                    setSearchScope('tree');
                    break;
                }
                if (this.options.fulltext) {
                    // The selected row, else the list's first (spec 165 §2).
                    const opts = this.optionRows();
                    const row = opts[this.selectedIndex] ?? opts[0];
                    // Shift+Enter: the person's editor, as its pencil (spec 178 §12).
                    const pencil = e.shiftKey ? row?.querySelector<HTMLElement>(':scope > .person-picker-pencil') : null;
                    if (pencil) pencil.click();
                    else if (row) this.activateRow(row, this.ft?.query ?? '');
                    // Nobody of that name: the other types now, without the pause.
                    else if (this.ft && !this.ft.done && this.ftRestTimer) this.searchRest(this.ft);
                    break;
                }
                if (this.selectedIndex >= 0 && this.selectedIndex < this.houseHits.length) {
                    this.openHouse(this.houseHits[this.selectedIndex].id);
                } else if (this.selectedIndex >= 0 && this.filteredPersons[this.selectedIndex - this.houseHits.length]) {
                    this.selectPerson(this.filteredPersons[this.selectedIndex - this.houseHits.length].id);
                } else if (this.filteredPersons.length > 0) {
                    this.selectPerson(this.filteredPersons[0].id);
                } else if (this.houseHits.length > 0) {
                    this.openHouse(this.houseHits[0].id);
                }
                break;
            case 'Escape':
                // Esc in an empty field closes the search: the choice of types ends (spec 165 §3).
                if (this.options.fulltext && !this.input.value.trim()) setFtTypes(null);
                // If dropdown is open, close it and stop propagation
                // Otherwise, let ESC propagate to document handler for modal closing
                if (this.isOpen) {
                    this.hide();
                    e.stopPropagation();
                }
                break;
            case 'Tab':
                // Open with a scope head: Tab goes to the segment in effect (spec 137 §1.4).
                if (this.head && this.isOpen && !e.shiftKey) {
                    // The search of the tree: the type chips first (spec 165 §2 Keyboard).
                    const chip = this.ftChips && !this.ftChips.hidden
                        ? this.ftChips.querySelector<HTMLButtonElement>('[tabindex="0"]') : null;
                    if (chip) {
                        e.preventDefault();
                        chip.focus();
                        break;
                    }
                    const seg = this.head.querySelector<HTMLButtonElement>('[data-scope][aria-checked="true"]');
                    if (seg) {
                        e.preventDefault();
                        seg.focus();
                        break;
                    }
                }
                this.hide();
                break;
            case 'ArrowLeft':
            case 'ArrowRight':
                // Alt+←/→: the previous or next offered scope, the focus staying in the field.
                if (this.head && this.isOpen && e.altKey && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    setSearchScope(stepScope(getSearchScope(), this.currentSets(), e.key === 'ArrowLeft' ? -1 : 1));
                }
                break;
        }
    }

    /** The narrowed scopes' people (both null before they are worked out or without a scope). */
    private currentSets(): ScopeSets {
        return this.scopeSets ?? { line: null, view: null };
    }

    /** Work out the people of the direct line and of the view (on opening, a change of the scope or of the view). */
    private computeScopeSets(): void {
        const src = this.options.scope;
        if (!src) { this.scopeSets = null; return; }
        const data = this.searchData();
        const ref = src.refPersonId();
        const person = ref && data ? data.persons[ref] : undefined;
        let revision: number | undefined;
        if (!this.options.data) {
            try { revision = DataManager.getRevision(); } catch { revision = undefined; }
        }
        const line = person && !person.isPlaceholder && data ? directLineIds(data, person.id, revision) : null;
        this.scopeSets = { line, view: src.viewPersonIds() };
    }

    /**
     * The view or the centre changed (spec 137 §2.5): an open list works out
     * its sets and draws anew, the row the arrows chose kept (nobody typed
     * anything); a closed one only forgets them.
     */
    refreshScope(): void {
        if (!this.options.scope) return;
        if (!this.isOpen) { this.scopeSets = null; return; }
        this.computeScopeSets();
        this.renderDropdown(true);
    }

    /** Nobody in the narrowed scope while the whole tree has matches. */
    private narrowedEmpty(): boolean {
        if (this.options.fulltext && this.ft) return this.ftNarrowEmpty;
        return !!this.head && this.filteredPersons.length === 0 && this.wholeCount > 0
            && effectiveScope(getSearchScope(), this.currentSets()) !== 'tree';
    }

    /**
     * Navigate through list items
     */
    private navigateList(direction: number): void {
        const maxIndex = this.options.fulltext
            ? this.optionRows().length - 1
            : this.houseHits.length + this.filteredPersons.length - 1;
        if (maxIndex < 0) return;

        let newIndex = this.selectedIndex + direction;
        if (newIndex < 0) newIndex = maxIndex;
        if (newIndex > maxIndex) newIndex = 0;

        this.selectedIndex = newIndex;
        this.updateSelection();
    }

    /**
     * Update visual selection in dropdown
     */
    private updateSelection(scroll = true): void {
        const items = this.options.fulltext
            ? this.optionRows()
            : this.dropdown.querySelectorAll('.person-picker-house, .person-picker-item');
        items.forEach((item, index) => {
            item.classList.toggle('selected', index === this.selectedIndex);
            item.setAttribute('aria-selected', String(index === this.selectedIndex));
            if (scroll && index === this.selectedIndex) {
                item.scrollIntoView({ block: 'nearest' });
            }
        });
    }

    /**
     * Select a person
     */
    private selectPerson(personId: PersonId): void {
        const person = this.allPersons.find(p => p.id === personId);
        if (!person) return;

        this.selectedPersonId = personId;
        this.input.value = this.formatPersonName(person);
        this.hide();
        this.options.onSelect(personId);
    }

    /** A house's page from the list (a row of the group Houses, or "House ›" of a person): the list closes and the field clears. */
    private openHouse(id: HouseId): void {
        this.hide();
        this.clear();
        this.options.houses?.open(id);
    }

    /** Tree data used to resolve other surname forms while searching. */
    private searchData(): StromData | null {
        if (this.options.data) return this.options.data;
        try {
            return DataManager.getData();
        } catch (err) {
            rethrowNotWhole(err);
            return null;
        }
    }

    /**
     * Render dropdown items
     */
    private renderDropdown(keepChosen = false): void {
        if (this.options.fulltext) { this.renderFt(keepChosen); return; }
        const query = this.input.value.trim();
        const data = this.searchData();
        const whole = filterAndSort(query, this.allPersons, data, !!this.options.searchDetails);
        this.wholeCount = whole.length;
        // The scope narrows the matches (a Set lookup per row): the direct line or the view.
        const narrow = this.head ? narrowIds(getSearchScope(), this.currentSets()) : null;
        this.filteredPersons = narrow ? whole.filter(p => narrow.has(p.id)) : whole;
        const groups = this.options.groups;
        if (groups) {
            // The groups' order, each group as ranked (a stable sort).
            const at = new Map(this.filteredPersons.map(p => [p.id, groups.of(p)] as const));
            this.filteredPersons = [...this.filteredPersons].sort((a, b) => (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0));
        }
        const houses = this.options.houses && data && query ? this.options.houses.of(data) : null;
        this.houseHits = houses ? findHousesByQuery(houses.houses, query) : [];
        // Same names of the whole result are counted now; each row's line is worked out when it is drawn.
        this.distinguisher = new PickerDistinguisher(this.filteredPersons, data, !!this.options.showBirthYear,
            person => htmlToText(this.matchHtml(person)));
        this.selectedIndex = -1;
        this.displayedCount = BATCH_SIZE;
        this.renderHead();
        this.list.scrollTop = 0;

        if (this.narrowedEmpty()) {
            // Nobody here, someone in the whole tree (spec 137 §3): say so, with the way there.
            const S = strings.searchScope;
            const text = effectiveScope(getSearchScope(), this.currentSets()) === 'line' ? S.emptyLine(this.wholeCount) : S.emptyView(this.wholeCount);
            this.list.innerHTML = `<div class="person-picker-narrow-empty">${escHtml(text)}<br>`
                + `<button type="button" class="link-button person-picker-whole">${escHtml(S.searchWhole)}</button></div>`;
            const btn = this.list.querySelector<HTMLButtonElement>('.person-picker-whole');
            if (btn) keepFocusOnPress(btn);
            btn?.addEventListener('click', (e) => {
                e.stopPropagation();
                setSearchScope('tree');
                this.input.focus();
            });
            return;
        }
        if (this.filteredPersons.length === 0 && !this.houseHits.length) {
            this.list.innerHTML = `
                <div class="person-picker-empty">${strings.personPicker.noResults}</div>
            `;
            return;
        }

        this.renderItems();
        this.attachScrollListener();
    }

    /** The scope head's state now (renderScopeHead). */
    private renderHead(): void {
        const src = this.options.scope;
        if (!this.head || !src) return;
        const data = this.searchData();
        const ref = src.refPersonId();
        renderScopeHead(this.head, {
            sets: this.currentSets(),
            refPerson: ref && data ? data.persons[ref] ?? null : null,
            refKind: src.refKind(),
            viewLabel: src.viewLabel(),
            count: this.filteredPersons.length,
            note: this.options.fulltext ? strings.search.scopeNote : undefined,
        });
    }

    /**
     * Render currently visible items
     */
    private renderItems(): void {
        const itemsToShow = this.filteredPersons.slice(0, this.displayedCount);
        const hasMore = this.displayedCount < this.filteredPersons.length;

        const groups = this.options.groups;
        let last = '';
        const html = this.listPrefix + this.housesHtml() + itemsToShow
            .map((person, index) => {
                if (!groups) return this.renderItem(person, index);
                // A group's heading over its first row (groups of one label share it).
                const label = groups.labels[groups.of(person)] ?? '';
                const head = label && label !== last
                    ? `<div class="source-picker-section person-picker-section" role="presentation">${this.escapeHtml(label)}</div>` : '';
                last = label;
                return head + this.renderItem(person, index);
            })
            .join('') + (hasMore ? '<div class="person-picker-loading">…</div>' : this.listSuffix);
        // The search of the tree keeps its rows and takes their clicks at the list (ftSteady).
        if (this.options.fulltext) { patchRows(this.list, html); return; }
        this.list.innerHTML = html;
        this.wireRows();
    }

    /** The rows' clicks: a person, a house, "House ›", a row's link (not in the search of the tree: ftAct). */
    private wireRows(): void {
        // A house's row and a person's "House ›" open the house's page (spec 030 §15).
        this.list.querySelectorAll<HTMLElement>('.person-picker-house, .person-picker-houseact').forEach(el => {
            keepFocusOnPress(el);
            el.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = el.dataset.house;
                if (id) this.openHouse(id);
            });
        });

        // Attach click listeners
        this.list.querySelectorAll<HTMLElement>('.person-picker-rowact').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = btn.closest<HTMLElement>('.person-picker-item')?.dataset.id as PersonId | undefined;
                const person = id ? this.allPersons.find(p => p.id === id) : undefined;
                const run = person ? this.options.rowNote?.(person)?.action?.run : undefined;
                this.hide();
                this.clear();
                if (id && run) run(id);
            });
        });
        this.list.querySelectorAll('.person-picker-item').forEach(item => {
            item.addEventListener('click', () => {
                const personId = item.getAttribute('data-id') as PersonId;
                if (personId) {
                    this.selectPerson(personId);
                }
            });
        });
    }

    // -----------------------------------------------------------------------
    // The search of the tree (spec 165 §1–§4): the toolbar's list only.

    /** The chips under the scope's segments, the foot under the list, the summary read out. */
    private initFulltext(): void {
        this.dropdown.classList.add('has-groups');
        if (this.head) {
            this.ftChips = document.createElement('div');
            this.ftChips.className = 'research-overview__filters person-picker-types';
            this.ftChips.setAttribute('role', 'group');
            this.ftChips.setAttribute('aria-label', strings.search.ft.typesAria);
            this.ftChips.hidden = true;
            this.head.appendChild(this.ftChips);
            if (this.options.fulltext?.research) {
                // The research's state under the chips, seen without scrolling (spec 165 §7, frames 7.3, 7.4).
                this.ftResNote = document.createElement('div');
                this.ftResNote.className = 'person-picker-resnote';
                this.ftResNote.hidden = true;
                // Its place stands while it is empty: its coming and going never moves the rows.
                const place = document.createElement('div');
                place.className = 'person-picker-resplace';
                place.appendChild(this.ftResNote);
                this.head.appendChild(place);
                keepFocusOnPress(this.ftResNote);
                // The mark "Research off" at the end of the results (spec 172 §8): a press keeps the field's focus.
                keepFocusOnPress(this.list, e => !!(e.target as HTMLElement).closest('.person-picker-resoff'));
            }
            this.ftLive = document.createElement('span');
            this.ftLive.className = 'person-picker-sr';
            this.ftLive.setAttribute('aria-live', 'polite');
            this.head.appendChild(this.ftLive);
            this.ftChips.addEventListener('keydown', (e) => {
                const chip = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-type]');
                if (!chip || !this.ftChips) return;
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    e.preventDefault();
                    e.stopPropagation();
                    const chips = [...this.ftChips.querySelectorAll<HTMLButtonElement>('[data-type]')];
                    const at = chips.indexOf(chip);
                    const next = chips[(at + (e.key === 'ArrowLeft' ? -1 : 1) + chips.length) % chips.length];
                    chips.forEach(c => { c.tabIndex = c === next ? 0 : -1; });
                    next.focus();
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    this.input.focus();
                }
            });
        }
        this.ftFoot = document.createElement('div');
        this.ftFoot.className = 'person-picker-foot';
        this.ftFoot.hidden = true;
        this.ftFoot.innerHTML = '<button type="button" class="link-button person-picker-all"></button>';
        this.dropdown.appendChild(this.ftFoot);
        const all = this.ftFoot.querySelector<HTMLButtonElement>('.person-picker-all')!;
        keepFocusOnPress(all);
        if (this.options.fulltext?.research) {
            this.ftRes = new FtResearchQuery({
                limit: FIND_LIMIT_LIST,
                // The pause in typing is waited for here (ftRestTimer).
                debounceMs: 0,
                // An answer (or none) draws the list again, the scroll and the row chosen kept; the tree's groups never wait for it.
                onChange: () => { if (this.isOpen && this.ft) this.drawFt(true); },
            });
        }
        keepFocusOnPress(this.list, e => !!(e.target as HTMLElement).closest('button, .person-picker-house'));
        this.ftSteady = new SteadyList({
            root: this.dropdown,
            list: this.list,
            actions: FT_ACTIONS,
            fixed: '.person-picker-scope',
            act: (el, query) => this.ftAct(el, query),
            onRelease: () => {
                const later = this.ftDrawLater;
                this.ftDrawLater = null;
                if (later && this.isOpen) this.drawFt(later.keep);
            },
        });
        // The index is built on the field's first focus after a change of the data, not at the start.
        this.input.addEventListener('focus', () => { this.ensureFtIndex(); });
        this.offTypes = onFtTypes(() => {
            if (this.isOpen && this.ft) this.drawFt(false);
        });
    }

    /** Read what the search needs, in short tasks while nobody waits for it: the people, the houses, the index of the other types. */
    private ensureFtIndex(): void {
        const ft = this.options.fulltext;
        if (!ft) return;
        if (this.ftWarming) return;
        this.ftWarming = true;
        void this.warmPeople()
            .then(() => this.warmRowKeys())
            .then(() => this.options.houses?.warm?.())
            .then(async () => { if (this.container.isConnected && !ft.peek()) await ft.build(); })
            .catch(() => { /* read when it is searched */ })
            .finally(() => { this.ftWarming = false; });
    }

    private warmPeople(): Promise<void> {
        return this.options.data ? Promise.resolve() : warmPersonSearch();
    }

    /** The people of the tree as the search reads them (a tree given to the picker is read for each search). */
    private peopleIndex(data: StromData | null): PersonSearchIndex {
        return this.options.data || !data ? new PersonSearchIndex(data, this.allPersons) : personSearchIndex();
    }

    /** The rows a press of an arrow walks: every option of every group. */
    private optionRows(): HTMLElement[] {
        return [...this.list.querySelectorAll<HTMLElement>('[role="option"]')];
    }

    /** Enter on a row: a person (focus), a house (its page) or a result of another type (opened where it was found). */
    private activateRow(row: HTMLElement, query: string): void {
        if (row.dataset.hit) this.openHit(row.dataset.hit);
        else if (row.dataset.res) this.openRes(row.dataset.res, query);
        else if (row.dataset.house) this.openHouse(row.dataset.house);
        else if (row.dataset.id) this.selectPerson(row.dataset.id as PersonId);
    }

    /** A result opened: the list closes, the query stays (another result can be opened, spec 165 §5). */
    private openHit(key: string, how?: { edit?: boolean }): void {
        const hit = this.ftHits.get(key);
        if (!hit) return;
        this.hide();
        this.options.fulltext?.open(hit, how);
    }

    /** A row of the research opened (spec 165 §7): the list closes, the query stays. */
    private openRes(key: string, query: string): void {
        const row = this.ftResRows.get(key);
        const research = this.options.fulltext?.research;
        if (!row || !research) return;
        this.hide();
        research.open(row, query);
    }

    /** A control of the list pressed: `el` as it was seen (it may be out of the list by now), `query` what its list was searched for. */
    private ftAct(el: HTMLElement, query: string): void {
        const has = (name: string): boolean => el.classList.contains(name);
        if (el.closest('.person-picker-types') || has('research-overview__filter')) {
            const keyboard = document.activeElement === el;
            const type = el.dataset.type!;
            if (type === 'all') setFtTypes(null); else toggleFtType(type as FtType);
            if (keyboard) this.ftChips?.querySelector<HTMLButtonElement>(`[data-type="${type}"]`)?.focus();
            else this.input.focus();
        } else if (has('person-picker-retry')) {
            this.ftRes?.retry();
            this.input.focus();
        } else if (has('person-picker-all')) {
            const chosen = getFtTypes();
            this.hide();
            this.options.fulltext?.showAll(query, chosen ? [...chosen] : null);
        } else if (has('person-picker-more')) {
            this.hide();
            this.options.fulltext?.showAll(query, [el.dataset.type as FtType]);
        } else if (has('person-picker-whole')) {
            if (el.dataset.types === 'all') setFtTypes(null);
            else setSearchScope('tree');
            this.input.focus();
        } else if (has('person-picker-files')) {
            this.hide();
            this.options.fulltext?.research?.openFiles(query);
        } else if (has('person-picker-resact')) {
            const key = el.closest<HTMLElement>('[data-res]')?.dataset.res;
            if (key) this.openRes(key, query);
        } else if (has('person-picker-edit')) {
            const id = el.dataset.edit as PersonId | undefined;
            if (!id) return;
            const hit: FtHit = this.ft?.personHits.get(id) ?? {
                type: 'person', id, title: '', titleOwn: false, fieldKey: 'name', snippetSource: '', byTitle: false, byNumber: false,
            };
            this.ftHits.set(ftHitKey(hit), hit);
            this.openHit(ftHitKey(hit), { edit: true });
        } else if (has('person-picker-houseact')) {
            if (el.dataset.house) this.openHouse(el.dataset.house);
        } else if (has('person-picker-rowact')) {
            const id = el.closest<HTMLElement>('.person-picker-item')?.dataset.id as PersonId | undefined;
            const person = id ? this.allPersons.find(p => p.id === id) : undefined;
            const run = person ? this.options.rowNote?.(person)?.action?.run : undefined;
            this.hide();
            this.clear();
            if (id && run) run(id);
        } else if (el.getAttribute('role') === 'option') this.activateRow(el, query);
    }

    /** Everything under way for a query ends: its people, the wait, the other types, the research. */
    private stopFt(): void {
        if (this.ftRun?.timer) clearTimeout(this.ftRun.timer);
        this.ftRun = null;
        if (this.ftRestTimer) clearTimeout(this.ftRestTimer);
        this.ftRestTimer = null;
        this.ft?.abort?.abort();
        this.ftRes?.stop();
    }

    /** The state of the tree a search reads (another one: the same query is searched again). */
    private ftRevision(): string {
        if (this.options.data) return '';
        try { return String(DataManager.getContentRevision()); } catch { return ''; }
    }

    private ftNarrow(): ReadonlySet<PersonId> | null {
        return this.head ? narrowIds(getSearchScope(), this.currentSets()) : null;
    }

    /**
     * A query typed (or the scope changed): its people, at once or in short
     * tasks the next character ends; the other types and the research after a
     * pause in typing (`pause`, searchRest). `keepChosen`: the row the arrows
     * chose stays chosen when it is there again, found by what it is; the same
     * query in the same tree is not searched again.
     */
    private renderFt(keepChosen = false, pause = 0): void {
        const query = this.input.value.trim();
        const st = this.ft;
        if (keepChosen && st && !this.ftRun && st.query === query && st.narrow === this.ftNarrow() && st.revision === this.ftRevision()) {
            this.drawFt(true);
            return;
        }
        this.stopFt();
        const people = this.peopleIndex(this.searchData());
        this.ftRun = {
            query, people, keepChosen, pause, since: performance.now(), timer: null,
            steps: people.search(query, this.allPersons, !!this.options.searchDetails),
        };
        this.ensureFtIndex();
        this.searchPeople(FT_FIRST_SLICE_MS);
        if (this.ftRun && !this.ftDrawn) {
            // Nothing in the list yet: it says that it searches.
            this.ftSteady?.change('', () => patchRows(this.list, `<div class="person-picker-note">${this.escapeHtml(strings.search.ft.pending)}</div>`));
        }
    }

    /** Search the people for about `ms`, the rest in the next tasks; found: drawn. */
    private searchPeople(ms: number): void {
        const run = this.ftRun;
        if (!run) return;
        run.timer = null;
        const found = runFor(run.steps, ms);
        if (!found) {
            run.timer = setTimeout(() => { if (this.ftRun === run) this.searchPeople(TYPING_SLICE_MS); }, 0);
            return;
        }
        this.ftRun = null;
        this.peopleFound(run, found.value);
    }

    /** The people of what is written, now (Enter or an arrow right after a character). */
    private settlePeople(): void {
        if (this.ftRun?.timer) clearTimeout(this.ftRun.timer);
        this.searchPeople(Infinity);
    }

    /** The people of a query found: drawn in their last order; the rest of the search after the pause. */
    private peopleFound(run: FtPeopleRun, whole: Person[]): void {
        const query = run.query;
        const toks = query ? parseQuery(query) : [];
        const ready = !!query && ftQueryReady(toks);
        const narrow = this.ftNarrow();
        this.ftPeople = run.people;
        this.wholeCount = whole.length;
        this.filteredPersons = narrow ? whole.filter(p => narrow.has(p.id)) : whole;
        this.houseHits = [];
        this.distinguisher = this.ftLines();
        this.ftAddedLines = null;
        const chosenKey = run.keepChosen ? this.rowKey(this.optionRows()[this.selectedIndex]) : null;
        // Too short for the index ("čp. 9"): the houses alone are searched, they need none.
        const rest = ready || this.ftHousesAlone(query);
        const st: FtState = {
            query, toks, ready, narrow, groups: new Map(), whole: new Map(), personHits: new Map(),
            rest, done: !rest, abort: null, revision: this.ftRevision(), types: ready ? this.ftPossibleTypes() : [], width: null,
        };
        this.ft = st;
        this.drawFt(false);
        this.chooseByKey(chosenKey);
        if (!rest) return;
        const wait = Math.max(0, run.pause - (performance.now() - run.since));
        this.ftRestTimer = setTimeout(() => this.searchRest(st), wait);
    }

    /** Whether a query too short for the index may still find a house (findHousesByQuery reads from three characters). */
    private ftHousesAlone(query: string): boolean {
        const ft = this.options.fulltext!;
        const data = this.searchData();
        return !!this.options.houses && normalizeText(query).length >= 3 && (!ft.available || ft.available('house'))
            && !(data && this.options.houses.none?.(data));
    }

    /** The types the search can find anything of: those the tree has (all of them until its index is there), the research when it is joined. */
    private ftPossibleTypes(): FtType[] {
        const ft = this.options.fulltext!;
        const index = ft.peek();
        const data = this.searchData();
        return FT_TYPES.filter(t => {
            if (t === 'inres') return !!ft.research?.base();
            if (ft.available && !ft.available(t)) return false;
            if (t === 'house') return !!this.options.houses && !(data && this.options.houses.none?.(data));
            return !index || t === 'person' || !!index.byType.get(t)?.length;
        });
    }

    private ftLines(): PickerDistinguisher {
        return new PickerDistinguisher(this.filteredPersons, this.searchData(), !!this.options.showBirthYear,
            person => htmlToText(this.matchHtml(person)), this.rowKeys().of);
    }

    private rowKeys(): RowKeys {
        const revision = this.ftRevision();
        const k = this.ftKeys;
        if (k && !this.options.data && k.revision === revision && k.keys.current()) return k.keys;
        const keys = new RowKeys(!!this.options.showBirthYear);
        this.ftKeys = { revision, keys };
        return keys;
    }

    /** Work the keys out in short tasks: a single letter finds thousands. */
    private async warmRowKeys(): Promise<void> {
        const keys = this.rowKeys();
        const persons = this.allPersons;
        let until = performance.now() + TYPING_SLICE_MS;
        for (let i = 0; i < persons.length; i++) {
            keys.of(persons[i]);
            if (i % 64 !== 63 || performance.now() < until) continue;
            await new Promise(r => setTimeout(r, 0));
            if (this.ftKeys?.keys !== keys) return;
            until = performance.now() + TYPING_SLICE_MS;
        }
    }

    /**
     * Beyond the people of a query, when the typing rests: the people the index finds by what the people's search
     * does not read (appended, spec 165 §2), the houses, the other types, and the research, asked at the same time
     * and drawn last. Each comes under the rows already there. The next character ends it.
     */
    private searchRest(st: FtState): void {
        if (this.ftRestTimer) clearTimeout(this.ftRestTimer);
        this.ftRestTimer = null;
        if (this.ft !== st || !this.isOpen) return;
        const ctrl = new AbortController();
        st.abort = ctrl;
        const live = (): boolean => this.ft === st && !ctrl.signal.aborted;
        if (st.ready) this.ftRes?.set(st.query, this.options.fulltext!.research?.base() ?? null);
        this.searchOthers(st, ctrl.signal, live).catch((err: unknown) => { rethrowNotWhole(err); /* no index: the people alone */ }).then(() => {
            if (!live()) return;
            st.done = true;
            this.drawFt(true);
        });
    }

    private async searchOthers(st: FtState, signal: AbortSignal, live: () => boolean): Promise<void> {
        const ftOpts = this.options.fulltext!;
        const available = (t: FtType): boolean => !ftOpts.available || ftOpts.available(t);
        await this.warmPeople();
        const index = st.ready ? ftOpts.peek() ?? await ftOpts.build() : null;
        if (!live()) return;
        let found: TreeHouse[] = [];
        if (this.options.houses && available('house')) {
            await this.options.houses.warm?.();
            if (!live()) return;
            const data = this.searchData();
            const houses = data ? this.options.houses.of(data) : null;
            found = houses ? findHousesByQuery(houses.houses, st.query) : [];
        }
        // The houses come under every person, also the ones the index adds.
        const putHouses = (): void => {
            if (!found.length) return;
            this.houseHits = found;
            found = [];
            this.drawFt(true);
        };
        if (!index) {
            putHouses();
            return;
        }
        await searchFtAsync(index, st.toks, {
            signal,
            available: t => t !== 'house' && available(t),
            onGroup: (g) => {
                if (!live()) return;
                if (g.type === 'person') this.addPeople(st, g.hits);
                putHouses();
                if (g.type === 'person') return;
                st.whole.set(g.type, g.hits.length);
                const hits = st.narrow && FT_NARROWED.has(g.type)
                    ? g.hits.filter(h => h.owners?.some(id => st.narrow!.has(id)))
                    : g.hits;
                if (!hits.length) return;
                st.groups.set(g.type, hits);
                this.drawFt(true);
            },
        });
        if (live()) putHouses();
    }

    /** People the index found and the people's search did not: under the ones it did. */
    private addPeople(st: FtState, hits: readonly FtHit[]): void {
        const have = new Set<string>(this.filteredPersons.map(p => p.id));
        const allowed = hits.length ? new Map(this.allPersons.map(p => [p.id as string, p])) : null;
        const added: Person[] = [];
        const index = this.ftPeople;
        const q = normalizeText(st.query);
        for (const hit of hits) {
            const p = allowed!.get(hit.id);
            // Found by the people's search too, outside the scope.
            if (!p || have.has(hit.id) || (index && personRowScore(index.row(p), q, !!this.options.searchDetails) > 0)) continue;
            st.personHits.set(p.id, hit);
            added.push(p);
        }
        if (!added.length) return;
        this.wholeCount += added.length;
        const shown = st.narrow ? added.filter(p => st.narrow!.has(p.id)) : added;
        if (!shown.length) return;
        this.filteredPersons = [...this.filteredPersons, ...shown];
        this.ftAddedLines = this.ftLines();
        this.drawFt(true);
    }

    /** The row chosen before the list was drawn again, chosen in the new one (none, or not there: nothing). */
    private chooseByKey(key: string | null): void {
        if (!key) return;
        const at = this.optionRows().findIndex(r => this.rowKey(r) === key);
        if (at < 0) return;
        this.selectedIndex = at;
        this.updateSelection(false);
    }

    /** What a row of the list is (a person, a house, a record found, the research's row), whatever its place. */
    private rowKey(row: HTMLElement | undefined): string | null {
        const d = row?.dataset;
        if (!d) return null;
        return d.id ? `id:${d.id}` : d.house ? `house:${d.house}` : d.hit ? `hit:${d.hit}` : d.res ? `res:${d.res}` : null;
    }

    /** The research's answer for the query of `st`, sorted (null: none, or not this query's). */
    private ftResSorted(st: FtState): FindSorted | null {
        const res = this.ftRes;
        const research = this.options.fulltext?.research;
        // Under the tree's own groups: not before they are all there.
        if (!st.done || !res || !research || res.phase !== 'done' || !res.reply || res.query !== st.query || !st.ready) return null;
        return sortFindReply(res.reply, key => research.treeHouse(key));
    }

    /**
     * The research came up after its mark showed (spec 172 §8): the query typed is asked of it too, the scroll and
     * the row chosen kept; "In the research" comes when it answers.
     */
    ftResearchCameUp(): void {
        const st = this.ft;
        const base = this.options.fulltext?.research?.base() ?? null;
        // Not searched beyond the people yet: it is asked with the other types.
        if (!this.isOpen || !st || !st.ready || !this.ftRes || this.ftRun || this.ftRestTimer) return;
        this.ftRes.set(st.query, base);
        this.drawFt(true);
    }

    /** One line at the end of the results while the research here is off (spec 172 §8): its mark; '' otherwise. */
    private ftOffLineHtml(st: FtState): string {
        if (!st.query || !st.ready) return '';
        const html = this.options.fulltext?.research?.offLine?.() ?? '';
        return html ? `<div class="person-picker-resnote person-picker-resoff">${html}</div>` : '';
    }

    /** The research's status line under the chips: searching, or did not answer with "Try again". */
    private drawResNote(st: FtState): void {
        const note = this.ftResNote;
        if (!note) return;
        const res = this.ftRes;
        const phase = res && res.query === st.query && (res.phase === 'pending' || res.phase === 'failed') ? res.phase : null;
        const html = ftResNoteHtml(phase);
        this.keepPlace(note.parentElement!, note, st.ready && !!(html || this.options.fulltext?.research?.base())
            ? [ftResNoteHtml('pending'), ftResNoteHtml('failed')] : []);
        note.hidden = !html;
        if (note.innerHTML !== html) note.innerHTML = html;
    }

    /**
     * Keep a place in the head as high as the tallest of what may come into `el` (`htmls`; none: no place kept), so
     * that its coming, going or changing moves no row. Measured on a copy, once per width and contents.
     */
    private keepPlace(place: HTMLElement, el: HTMLElement, htmls: readonly string[]): void {
        let height = 0;
        if (htmls.length && this.dropdown.classList.contains('active')) {
            const width = this.ft?.width ?? 0;
            const room = isPhoneBar() ? window.innerWidth : width;
            const key = `${room}|${htmls.join('|')}`;
            const known = this.ftPlaces.get(key);
            if (known !== undefined) height = known;
            else {
                const copy = el.cloneNode(false) as HTMLElement;
                copy.hidden = false;
                copy.style.minHeight = '';
                copy.style.visibility = 'hidden';
                copy.setAttribute('aria-hidden', 'true');
                el.parentElement!.appendChild(copy);
                for (const html of htmls) {
                    copy.innerHTML = html;
                    height = Math.max(height, Math.ceil(copy.getBoundingClientRect().height));
                }
                copy.remove();
                this.ftPlaces.set(key, height);
            }
        }
        const min = height ? `${height}px` : '';
        if (place.style.minHeight !== min) place.style.minHeight = min;
    }

    /** Whether everything of the query is there: the tree's groups and the research's answer (or nothing to wait for). */
    private ftSettled(st: FtState): boolean {
        if (!st.done) return false;
        const res = this.ftRes;
        return !(res && st.ready && res.query === st.query && (res.phase === 'wait' || res.phase === 'pending'));
    }

    /** Keep the list's size while its query is searched (the size it has now; the one held already stays). */
    private holdSize(): void {
        if (this.held || !this.isOpen || this.dropdown.classList.contains('ft-full')) return;
        const w = this.dropdown.offsetWidth;
        const h = this.dropdown.offsetHeight;
        if (!w || !h) return;
        this.held = { w, h };
        this.dropdown.classList.add('ft-held');
    }

    /** The list sizes to its content again (positionDropdown sets its width). */
    private releaseSize(): void {
        if (!this.held) return;
        this.held = null;
        this.dropdown.classList.remove('ft-held');
        this.dropdown.style.height = '';
    }

    /**
     * Draw the list of the search of the tree: the groups in their order,
     * each below the ones drawn before; `keep` (a group came): the scroll and
     * the row chosen by the arrows stay.
     */
    private drawFt(keep: boolean): void {
        const st = this.ft;
        if (!st) return;
        // Under a press nothing moves: drawn when it ends.
        if (this.ftSteady?.pressed) {
            this.ftDrawLater = { keep: keep && (this.ftDrawLater?.keep ?? true) };
            return;
        }
        this.ftSteady!.change(st.query, () => this.drawFtNow(st, keep));
        this.ftDrawn = true;
    }

    private drawFtNow(st: FtState, keep: boolean): void {
        const settled = this.ftSettled(st);
        if (settled) this.releaseSize(); else this.holdSize();
        const F = strings.search.ft;
        const chosen = getFtTypes();
        const scrollTop = keep ? this.list.scrollTop : 0;
        // Found again by what it is: rows of the research may come above it.
        const chosenKey = keep ? this.rowKey(this.optionRows()[this.selectedIndex]) : null;
        // The results stay known by their keys while the list is open: a press may still be on a row just gone.
        this.selectedIndex = -1;
        if (!keep) this.displayedCount = BATCH_SIZE;
        this.listPrefix = '';
        this.listSuffix = '';
        this.ftGrouped = false;
        this.ftNarrowEmpty = false;
        const data = this.searchData();

        // What the query found in the scope, by type, in the groups' order (the other groups as they came).
        const order: FtType[] = [];
        const counts = new Map<FtType, number>();
        if (this.filteredPersons.length) { order.push('person'); counts.set('person', this.filteredPersons.length); }
        if (this.houseHits.length) { order.push('house'); counts.set('house', this.houseHits.length); }
        for (const [t, hits] of st.groups) { order.push(t); counts.set(t, hits.length); }
        // The research's rows (spec 165 §7): a house's story and history in Stories and Houses, its own records last;
        // a group that was not there comes under the others, never between them.
        const sorted = this.ftResSorted(st);
        const resStory = sorted?.story ?? [];
        const shownHouses = new Set(this.houseHits.map(h => h.id as string));
        const resHouse = (sorted?.house ?? []).filter(r => !shownHouses.has(r.treeHouse!.id));
        const withRes = new Set<FtType>();
        // Where its rows would come between rows already shown, they come under "In the research" instead.
        const last = order.filter(t => ftTypeShown(t, chosen)).pop();
        const apart: { type: FtType; label: string; rows: readonly FindRow[] }[] = [];
        for (const [t, rows] of [['story', resStory], ['house', resHouse]] as const) {
            if (!rows.length) continue;
            if (counts.has(t) && t !== last && ftTypeShown(t, chosen)) {
                apart.push({ type: t, label: ftGroupLabel(t), rows });
                continue;
            }
            if (!counts.has(t)) order.push(t);
            counts.set(t, (counts.get(t) ?? 0) + rows.length);
            withRes.add(t);
        }
        if (sorted && (sorted.inres || sorted.files || apart.length)) {
            order.push('inres');
            counts.set('inres', apart.reduce((n, g) => n + g.rows.length, sorted.inres));
        }
        this.drawResNote(st);
        let total = 0;
        for (const n of counts.values()) total += n;
        const shown = order.filter(t => ftTypeShown(t, chosen));
        let hiddenByChoice = 0;
        for (const t of order) if (!ftTypeShown(t, chosen)) hiddenByChoice += counts.get(t) ?? 0;

        this.renderHead();
        this.renderChips(st, counts, chosen, settled);
        let foot = false;
        // People alone chosen: no other group can come, every one of them at once.
        const onlyPeople = !!chosen && chosen.size === 1 && chosen.has('person');

        const esc = (t: string) => this.escapeHtml(t);
        const offLine = this.ftOffLineHtml(st);
        if (!st.query) {
            // The empty field: the hint and the syntax over today's list of people.
            this.listPrefix = `<div class="person-picker-note">${esc(strings.search.fulltextHint)}<br>${esc(strings.search.fulltextSyntax)}</div>`;
            this.drawPlain(scrollTop);
        } else if (!total && st.done && !sorted?.files?.lines) {
            const scope = this.head ? effectiveScope(getSearchScope(), this.currentSets()) : 'tree';
            let wholeOther = 0;
            for (const n of st.whole.values()) wholeOther += n;
            if (scope !== 'tree' && this.wholeCount + wholeOther > 0) {
                // Nothing in the scope, something in the whole tree (spec 165 §4, frame 4.5).
                this.ftNarrowEmpty = true;
                const parts = [this.wholeCount ? F.countOf('person', this.wholeCount) : '']
                    .concat(FT_TYPES.filter(t => t !== 'person' && (st.whole.get(t) ?? 0) > 0).map(t => F.countOf(t, st.whole.get(t)!)))
                    .filter(Boolean).join(', ');
                const text = F.narrowElsewhere(scope === 'line' ? F.scopeLine : F.scopeView, parts);
                patchRows(this.list, `<div class="person-picker-narrow-empty">${esc(text)}<br>`
                    + `<button type="button" class="link-button person-picker-whole">${esc(strings.searchScope.searchWhole)}</button></div>` + offLine);
            } else {
                patchRows(this.list, `<div class="person-picker-empty">${esc(F.nothing(st.query))}</div>`
                    + (st.ready ? '' : `<div class="person-picker-note">${esc(F.min3)}</div>`) + offLine);
            }
        } else if (!shown.length && hiddenByChoice > 0 && (st.done || chosen)) {
            // The choice hides everything (spec 165 §3, frame 3.2).
            patchRows(this.list, `<div class="person-picker-narrow-empty">${esc(F.typesNone(hiddenByChoice))}<br>`
                + `<button type="button" class="link-button person-picker-whole" data-types="all">${esc(F.searchAllTypes)}</button></div>`
                + (st.done ? '' : `<div class="person-picker-note">${esc(F.pending)}</div>`) + offLine);
            foot = true;
        } else if ((!shown.length || (shown.length === 1 && shown[0] === 'person')) && (settled || onlyPeople) && !(chosen && !chosen.has('person'))) {
            // People alone: all of them as they scroll. Where other types were searched, the first rows are there
            // already under their heading: it stays and the others come under them.
            if (st.rest && !onlyPeople) this.listPrefix = ftGroupHeadHtml('person', this.filteredPersons.length);
            this.listSuffix = (st.ready ? '' : `<div class="person-picker-note">${esc(F.min3)}</div>`) + offLine;
            this.drawPlain(scrollTop);
            foot = hiddenByChoice > 0;
        } else {
            this.ftGrouped = true;
            let html = '';
            for (const t of shown) {
                const n = counts.get(t) ?? 0;
                const limit = ftGroupLimit(t);
                if (t === 'inres' && sorted) {
                    const inres = ftResInresHtml(sorted, st.toks, FT_RES_SUB_LIMIT, this.ftResRows, undefined, apart);
                    html += inres.html;
                    if (inres.collapsed) foot = true;
                    continue;
                }
                html += withRes.has(t) ? ftGroupHeadResHtml(t, ftGroupLabel(t), n, true) : ftGroupHeadHtml(t, n);
                let room = limit;
                if (t === 'person') {
                    html += this.filteredPersons.slice(0, limit).map((p, i) => this.renderItem(p, i - 1000)).join('');
                } else if (t === 'house') {
                    const own = this.houseHits.slice(0, limit);
                    html += this.houseRowsHtml(own);
                    room -= own.length;
                } else {
                    for (const hit of (st.groups.get(t) ?? []).slice(0, limit)) {
                        this.ftHits.set(ftHitKey(hit), hit);
                        html += ftHitRowHtml(hit, data, st.toks);
                        room--;
                    }
                }
                // The research's rows of the group under the tree's own.
                const resRows: readonly FindRow[] = t === 'story' ? resStory : t === 'house' ? resHouse : [];
                for (const row of resRows.slice(0, Math.max(0, room))) {
                    this.ftResRows.set(ftResKey(row), row);
                    html += ftResRowHtml(row, st.toks);
                }
                if (n > limit) {
                    foot = true;
                    html += `<button type="button" class="link-button person-picker-more" data-type="${t}">${esc(F.more(n))}</button>`;
                }
            }
            if (!st.done) html += `<div class="person-picker-note">${esc(F.pending)}</div>`;
            if (!st.ready) html += `<div class="person-picker-note">${esc(F.min3)}</div>`;
            html += offLine;
            if (hiddenByChoice > 0) foot = true;
            patchRows(this.list, html);
            if (this.list.scrollTop !== scrollTop) this.list.scrollTop = scrollTop;
        }

        if (this.ftFoot) {
            // Its place is there from the start: when it comes, nothing moves.
            const waits = !foot && st.ready && !settled;
            this.ftFoot.hidden = !foot && !waits;
            this.ftFoot.classList.toggle('is-waiting', waits);
            const btn = this.ftFoot.querySelector<HTMLButtonElement>('.person-picker-all');
            const text = F.all(total);
            if (btn && btn.textContent !== text) btn.textContent = text;
        }
        this.chooseByKey(chosenKey);
        this.announceFt(st, total);
        if (!this.isOpen) return;
        this.positionDropdown();
        if (st.rest && st.width === null && this.dropdown.offsetWidth) {
            st.width = this.dropdown.offsetWidth;
            // The places in the head by the width the query keeps.
            this.drawResNote(st);
            this.renderChips(st, counts, chosen, settled);
        }
    }

    /** Today's list of people (lazy, as it scrolls), with the rows before and after it. */
    private drawPlain(scrollTop: number): void {
        if (!this.filteredPersons.length && !this.houseHits.length) {
            patchRows(this.list, this.listPrefix + this.listSuffix);
            return;
        }
        this.renderItems();
        this.attachScrollListener();
        if (this.list.scrollTop !== scrollTop) this.list.scrollTop = scrollTop;
    }

    /** The chips of the types (only with a query long enough for the other types and something found, or a choice). */
    private renderChips(st: FtState, counts: ReadonlyMap<FtType, number>, chosen: ReadonlySet<FtType> | null, settled: boolean): void {
        const box = this.ftChips;
        if (!box) return;
        let total = 0;
        for (const n of counts.values()) total += n;
        const show = st.ready && (total > 0 || !!chosen || !settled);
        box.hidden = !show;
        // Every type is there while it is searched, its number when it is known.
        const types = st.types;
        const pending = new Set(settled ? [] : types.filter(t => t === 'inres' ? true : t !== 'person' && !st.done));
        const most = new Map(types.map(t => [t, t === 'person' ? 9999 : 99] as const));
        this.keepPlace(box, box, show && !isPhoneBar() ? [ftChipsHtml(most, chosen, FT_TYPES)] : []);
        if (!show) { if (box.innerHTML) box.innerHTML = ''; return; }
        const html = ftChipsHtml(counts, chosen, FT_TYPES, pending);
        if (box.innerHTML === html) return;
        const focused = box.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.type : undefined;
        box.innerHTML = html;
        if (focused) {
            const again = box.querySelector<HTMLButtonElement>(`[data-type="${focused}"]`);
            if (again) {
                box.querySelectorAll<HTMLButtonElement>('[data-type]').forEach(c => { c.tabIndex = c === again ? 0 : -1; });
                again.focus();
            } else this.input.focus();
        }
    }

    /** "6 people · 19 in total" read out 500 ms after the search of a query ends (spec 165 §2 Screen reader). */
    private announceFt(st: FtState, total: number): void {
        if (!this.ftLive) return;
        if (this.ftLiveTimer) clearTimeout(this.ftLiveTimer);
        this.ftLiveTimer = null;
        if (!st.done || !st.query) return;
        this.ftLiveTimer = setTimeout(() => {
            this.ftLiveTimer = null;
            if (this.ft !== st || !this.ftLive) return;
            this.ftLive.textContent = strings.search.ft.resultsSummary(strings.search.resultCount(this.filteredPersons.length), total);
        }, 500);
    }

    /**
     * Attach scroll listener for lazy loading
     */
    private attachScrollListener(): void {
        this.list.onscroll = () => {
            const { scrollTop, scrollHeight, clientHeight } = this.list;
            // Load more when scrolled near bottom (within 50px)
            if (scrollTop + clientHeight >= scrollHeight - 50) {
                this.loadMore();
            }
        };
    }

    /**
     * Load more items
     */
    private loadMore(): void {
        if (this.ftGrouped || this.displayedCount >= this.filteredPersons.length) return;

        this.displayedCount += BATCH_SIZE;
        this.renderItems();
    }

    /** The group "Houses" above the people (spec 030 §15): a house's title, its years, surnames and people, and "House page ›". */
    private housesHtml(): string {
        if (!this.houseHits.length) return '';
        const I = strings.houses.integration;
        const rows = this.houseRowsHtml(this.houseHits);
        return `<div class="person-picker-group" role="presentation">${this.escapeHtml(I.searchGroup)}</div>${rows}`
            + (this.filteredPersons.length ? `<div class="person-picker-group" role="presentation">${this.escapeHtml(strings.houses.integration.searchPeople)}</div>` : '');
    }

    /** The rows of houses: a house's title, its years, surnames and people, and "House page ›". */
    private houseRowsHtml(hits: TreeHouse[]): string {
        const I = strings.houses.integration;
        return hits.map((h, i) => {
            const selected = i === this.selectedIndex;
            const title = houseTitle(h);
            const meta = [
                h.name ?? '',
                h.period ? (h.period.from === h.period.to ? String(h.period.from) : `${h.period.from}–${h.period.to}`) : '',
                h.surnames.join(' → '),
                I.statsPeople(h.persons),
            ].filter(Boolean).join(' · ');
            return `<div class="person-picker-house sel-opt${selected ? ' selected' : ''}" data-sel-form="row" role="option" aria-selected="${selected}"`
                + ` data-house="${this.escapeHtml(h.id)}" aria-label="${this.escapeHtml(`${title} · ${meta}`)}">`
                + `<span class="person-picker-name">${this.escapeHtml(title)}</span>`
                + `<div class="person-picker-dist">${this.escapeHtml(meta)}</div>`
                + `<span class="link-button person-picker-houselink" aria-hidden="true">${this.escapeHtml(strings.houses.familyHouses.page)}</span></div>`;
        }).join('');
    }

    /** The house a person was found by (a house number on a fact), for "House ›"; null: none. */
    private houseOfPerson(person: Person): TreeHouse | null {
        const data = this.searchData();
        if (!this.options.searchDetails || !this.options.houses || !data) return null;
        const query = normalizeText(this.listQuery());
        if (!query || this.nameScore(person, query, data) > 0) return null;
        const m = detailMatch(person, query, data);
        const houses = m ? this.options.houses.of(data) : null;
        return m && houses ? houseOfDetailMatch(data, m, houses) : null;
    }

    /**
     * Render a single item: the name (with the birth year when shown) and,
     * under it, at most one quiet row — what tells it apart from rows of the
     * same name, what it was found by, or both on one row.
     */
    private renderItem(person: Person, index: number): string {
        // The list shows the name with its titles; the input keeps the bare
        // name (formatPersonName), which is what the search matches.
        const year = this.options.showBirthYear ? shownYear(person.birthDate) : '';
        const birthYear = year ? `<span class="birth-year">(*${this.escapeHtml(year)})</span>` : '';
        const match = this.matchHtml(person);
        const dist = (this.ft?.personHits.has(person.id) ? this.ftAddedLines : this.distinguisher)?.line(person) ?? null;
        let below = match;
        let label = '';
        if (dist) {
            const inline = match
                ? ` · ${match.replace(/^<div class="person-picker-match">/, '<span class="person-picker-match">').replace(/<\/div>$/, '</span>')}`
                : '';
            below = `<div class="person-picker-dist">${this.escapeHtml(dist)}${inline}</div>`;
            const matchText = htmlToText(match);
            const parts = shownNameParts(person, '');
            const note = birthNoteText(parts.birthNote);
            const name = shownName(person) + (note ? ` (${note})` : '') + (year ? ` (*${year})` : '');
            label = `${name}, ${dist}${matchText ? ` · ${matchText}` : ''}`;
        }
        const selected = index + this.houseHits.length === this.selectedIndex;
        const note = this.options.rowNote?.(person) ?? null;
        if (note && label) label = `${label} · ${note.tag}`;
        const labelAttrs = label
            ? ` aria-label="${this.escapeHtml(label)}" title="${this.escapeHtml(label)}"`
            : '';
        const tag = note ? ` <span class="tagx person-picker-tagx">${this.escapeHtml(note.tag)}</span>` : '';
        // A group's note after the name ("∞ Erik Berg 1886", "born after the child"), the muted group dimmed.
        const groups = this.options.groups;
        const gNote = groups?.note?.(person) ?? '';
        const gHtml = gNote ? ` <span class="person-picker-gnote">${this.escapeHtml(gNote)}</span>` : '';
        const muted = !!groups && groups.muted !== undefined && groups.of(person) === groups.muted;
        const act = note?.action
            ? `<button type="button" class="map-link person-picker-rowact">${this.escapeHtml(note.action.label)}</button>` : '';
        const house = this.houseOfPerson(person);
        let houseAct = house
            ? `<button type="button" class="link-button person-picker-houseact" data-house="${this.escapeHtml(house.id)}" tabindex="-1"`
                + ` aria-label="${this.escapeHtml(strings.houses.integration.searchHouseAria(houseTitle(house)))}">${this.escapeHtml(strings.houses.integration.searchHouse)}</button>`
            : '';
        // The toolbar's search: the pencil on every person's row (spec 178 §12), in place of "Edit ›".
        const pencil = this.options.editButton && this.options.fulltext?.canEdit()
            ? `<button type="button" class="person-picker-edit person-picker-pencil" data-edit="${this.escapeHtml(person.id)}" tabindex="-1"`
                + ` aria-label="${this.escapeHtml(strings.search.edit(shownName(person)))}" title="${this.escapeHtml(strings.search.editTitle)}">`
                + `${iconSvg('pencil', { size: 15 })}</button>`
            : '';
        // The search of the tree: a person found by a fact, not the name, has "Edit ›" (spec 165 §5).
        if (!pencil && !houseAct && this.ft?.query && this.options.fulltext?.canEdit()
            && (this.ft.personHits.has(person.id) || this.detailMatchHtml(person))) {
            houseAct = `<button type="button" class="link-button person-picker-houseact person-picker-edit" data-edit="${this.escapeHtml(person.id)}" tabindex="-1">`
                + `${this.escapeHtml(strings.search.ft.edit)}</button>`;
        }

        return `
            <div class="person-picker-item sel-opt${selected ? ' selected' : ''}${dist ? ' has-dist' : ''}${note ? ' has-note' : ''}${muted ? ' is-muted' : ''}${pencil ? ' has-pencil' : ''}" data-sel-form="row" role="option" aria-selected="${selected}"${labelAttrs}
                 data-id="${this.escapeHtml(person.id)}">
                <span class="person-picker-name"><span class="person-picker-nm">${nameHtml(person)}</span> ${birthYear}${tag}${gHtml}</span>${below}${act}${houseAct}${pencil}
            </div>
        `;
    }

    /** What the rows being drawn were searched for (the field may be ahead of them). */
    private listQuery(): string {
        return this.options.fulltext && this.ft ? this.ft.query : this.input.value.trim();
    }

    /** The score by the names and the birth year alone. */
    private nameScore(person: Person, query: string, data: StromData | null): number {
        return this.options.fulltext && this.ftPeople
            ? personRowScore(this.ftPeople.row(person), query) : calculateMatchScore(person, query, data);
    }

    /** The row's found-by line (a hidden surname, a cause or a house), '' for none. */
    private matchHtml(person: Person): string {
        const own = this.hiddenSurnameMatchHtml(person) + this.detailMatchHtml(person);
        const hit = own ? undefined : this.ft?.personHits.get(person.id);
        if (!hit) return own;
        // Found by the index in what the people's search does not read: the field and its snippet (spec 165 §2).
        const label = ftFieldLabel(hit.fieldKey);
        const snip = ftHitSnippet(hit, this.ft!.toks);
        return snip ? `<div class="person-picker-match">${label ? `${this.escapeHtml(label)} · ` : ''}${snip}</div>` : '';
    }

    /** Found by the surname the shown name leaves out (hiddenSurnameMatchHtml). */
    private hiddenSurnameMatchHtml(person: Person): string {
        return hiddenSurnameMatchHtml(person, this.listQuery(), this.searchData());
    }

    /**
     * Found by a cause or a house rather than the name: say so under the name,
     * the matching words marked — "† 1866 Horní Lhota · cholera".
     */
    private detailMatchHtml(person: Person): string {
        if (!this.options.searchDetails) return '';
        const query = normalizeText(this.listQuery());
        if (!query || this.nameScore(person, query, this.searchData()) > 0) return '';
        const m = detailMatch(person, query, this.searchData());
        if (!m) return '';
        // A couple's event found by its name: the name is the marked part.
        const mark = m.label !== undefined
            ? (m.label === m.value ? '' : m.label)
            : m.type === 'death' ? '†' : m.type === 'birth' ? '*' : strings.events.types[m.type];
        const head = [mark, displayYear(m.date), m.place?.trim() === m.value ? '' : m.place?.trim() ?? '']
            .filter(Boolean).join(' ');
        return `<div class="person-picker-match">${this.escapeHtml(head)} · <mark>${this.escapeHtml(m.value)}</mark></div>`;
    }

    /**
     * Format person name for display
     */
    private formatPersonName(person: Person): string {
        return `${person.firstName} ${person.lastName}`.trim();
    }

    /**
     * Escape HTML
     */
    private escapeHtml(text: string): string {
        // Must also escape quotes: callers interpolate into HTML attributes.
        return (text || '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    /**
     * Focus the search input
     */
    focusInput(): void {
        this.input.focus();
    }

    /**
     * Search for `query` (a name typed elsewhere): in the field, focused, the
     * matches listed. The list opens after the click that asked for it has
     * passed, or that click (outside the picker) would close it at once.
     */
    search(query: string): void {
        this.input.value = query;
        this.selectedPersonId = null;
        this.selectedIndex = -1;
        this.input.focus();
        if (!query.trim()) return;
        setTimeout(() => {
            if (document.activeElement === this.input && this.input.value === query && !this.isOpen) this.show();
        }, 0);
    }

    /**
     * Destroy the picker
     */
    destroy(): void {
        if (this.outsideClickHandler) {
            document.removeEventListener('click', this.outsideClickHandler);
            this.outsideClickHandler = null;
        }
        this.offScope?.();
        this.offScope = null;
        this.offTypes?.();
        this.offTypes = null;
        this.stopFt();
        this.ft = null;
        this.ftSteady?.reset();
        if (this.ftLiveTimer) clearTimeout(this.ftLiveTimer);
        this.container.innerHTML = '';
    }
}

/** The multi-person mode (assigning a file to several people): chips of the chosen, a search, a list with checkboxes. */
export interface MultiPersonPickerOptions {
    /** The host: by id, or the element itself (a dialog's rows written as markup). */
    containerId?: string;
    container?: HTMLElement;
    multi: true;
    persons?: Person[];
    data?: StromData;
    placeholder?: string;
    /** At most this many chosen (default 50). */
    max?: number;
    /** Why a person cannot be chosen (said under the name; null: they can). */
    blocked?: (person: Person) => string | null;
    /** Already there for everything asked: shown ticked and not changeable. */
    fixed?: (person: Person) => boolean;
    onChange?: (ids: PersonId[]) => void;
    /** Texts: the empty chips line, a chip's ×, the note at the limit, a fixed row's title. */
    noneLabel: string;
    removeLabel: (name: string) => string;
    maxLabel?: (max: number) => string;
    fixedLabel?: string;
    /**
     * The fixed people named above the list (each with `fixedLabel`, without
     * ×), in this order: the chips line never says "Nobody yet" beside them.
     */
    fixedChips?: PersonId[];
    /** Chosen at the start (in this order). */
    initial?: PersonId[];
    /** At most this many chips, then "+ N more" (moreLabel); default all. */
    chipsShown?: number;
    moreLabel?: (n: number) => string;
    /** The search scope (spec 137 §1.5): the same head as PersonPicker's above the list. */
    scope?: PickerScopeSource;
    /**
     * A person's family on top (spec 178 §14, "Who is in the photo?"): under
     * `label` these people (in this order), then the rest under "Whole tree";
     * a typed search drops the groups. `ids` are worked out once by the host.
     */
    family?: { label: string; ids: readonly PersonId[] };
}

const MULTI_BATCH = 100;

export class MultiPersonPicker {
    private options: MultiPersonPickerOptions;
    private container: HTMLElement;
    private chips!: HTMLElement;
    private input!: HTMLInputElement;
    private list!: HTMLElement;
    private note!: HTMLElement;
    private allPersons: Person[];
    private filtered: Person[] = [];
    private shown = MULTI_BATCH;
    private chosen: PersonId[] = [];
    private head: HTMLElement | null = null;
    private scopeSets: ScopeSets = { line: null, view: null };
    private wholeCount = 0;
    private offScope: (() => void) | null = null;

    constructor(options: MultiPersonPickerOptions) {
        this.options = { max: 50, ...options };
        const container = options.container ?? (options.containerId ? document.getElementById(options.containerId) : null);
        if (!container) throw new Error(`Container not found: ${options.containerId ?? ''}`);
        this.container = container;
        this.allPersons = options.persons ?? DataManager.getAllPersons();
        const known = new Set(this.allPersons.map(p => p.id));
        this.chosen = (options.initial ?? []).filter((id, i, all) => known.has(id) && all.indexOf(id) === i);
        this.build();
    }

    private build(): void {
        this.container.innerHTML = '';
        this.container.className = 'person-picker person-picker--multi';
        this.chips = document.createElement('div');
        this.chips.className = 'ppm-chips';
        this.chips.setAttribute('aria-live', 'polite');
        this.input = document.createElement('input');
        this.input.type = 'search';
        this.input.className = 'person-picker-input ppm-search';
        this.input.placeholder = this.options.placeholder ?? strings.personPicker.placeholder;
        this.input.setAttribute('aria-label', this.input.placeholder);
        this.input.autocomplete = 'off';
        this.input.setAttribute('autocapitalize', 'off');
        this.input.setAttribute('autocorrect', 'off');
        this.input.spellcheck = false;
        this.list = document.createElement('div');
        this.list.className = 'ppm-list';
        this.list.setAttribute('role', 'group');
        this.note = document.createElement('div');
        this.note.className = 'ppm-note';
        this.note.hidden = true;
        this.container.append(this.chips, this.input, this.list, this.note);
        if (this.options.scope) {
            this.head = buildScopeHead();
            this.head.classList.add('ppm-head');
            this.container.insertBefore(this.head, this.list);
            wireScopeHead(this.head, this.input, () => this.scopeSets);
            this.computeScopeSets();
            this.offScope = onSearchScope(() => {
                // A picker whose dialog went without destroy() stops listening.
                if (!this.container.isConnected) { this.offScope?.(); this.offScope = null; return; }
                this.computeScopeSets();
                this.shown = MULTI_BATCH;
                this.renderList();
            });
            this.input.addEventListener('keydown', (e) => {
                if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.altKey && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    setSearchScope(stepScope(getSearchScope(), this.scopeSets, e.key === 'ArrowLeft' ? -1 : 1));
                } else if (e.key === 'Enter' && this.narrowedEmpty()) {
                    e.preventDefault();
                    setSearchScope('tree');
                }
            });
        }
        this.input.addEventListener('input', () => { this.shown = MULTI_BATCH; this.renderList(); });
        this.input.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                this.list.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus();
            }
        });
        this.list.addEventListener('change', (e) => {
            const box = e.target as HTMLInputElement;
            const id = box.closest<HTMLElement>('[data-id]')?.dataset.id as PersonId | undefined;
            if (id) this.toggle(id, box.checked);
        });
        this.list.addEventListener('keydown', (e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            const boxes = Array.from(this.list.querySelectorAll<HTMLInputElement>('input:not(:disabled)'));
            const i = boxes.indexOf(document.activeElement as HTMLInputElement);
            if (i < 0) return;
            e.preventDefault();
            if (e.key === 'ArrowUp' && i === 0) { this.input.focus(); return; }
            boxes[Math.min(boxes.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
        });
        this.list.addEventListener('scroll', () => {
            const { scrollTop, scrollHeight, clientHeight } = this.list;
            if (scrollTop + clientHeight >= scrollHeight - 60 && this.shown < this.filtered.length) {
                this.shown += MULTI_BATCH;
                this.renderList(false);
            }
        });
        this.chips.addEventListener('click', (e) => {
            const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-remove]');
            if (btn) this.toggle(btn.dataset.remove as PersonId, false);
        });
        this.renderChips();
        this.renderList();
    }

    private searchData(): StromData | null {
        if (this.options.data) return this.options.data;
        try { return DataManager.getData(); } catch (err) { rethrowNotWhole(err); return null; }
    }

    private esc(text: string): string {
        return (text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    private full(): boolean {
        return this.chosen.length >= (this.options.max ?? 50);
    }

    private toggle(id: PersonId, on: boolean): void {
        const person = this.allPersons.find(p => p.id === id);
        if (!person || this.options.blocked?.(person) || this.options.fixed?.(person)) return;
        const has = this.chosen.includes(id);
        if (on && !has && !this.full()) this.chosen.push(id);
        else if (!on && has) this.chosen = this.chosen.filter(x => x !== id);
        this.renderChips();
        this.renderList(false);
        this.options.onChange?.([...this.chosen]);
    }

    private renderChips(): void {
        const fixedChips = (this.options.fixedChips ?? []).flatMap(id => {
            const p = this.allPersons.find(x => x.id === id);
            if (!p) return [];
            const name = `${p.firstName} ${p.lastName}`.trim();
            const mark = this.options.fixedLabel ? `<span class="ppm-chip-mark">${this.esc(this.options.fixedLabel)}</span>` : '';
            return [`<span class="ppm-chip ppm-chip--fixed">${this.esc(name)}${mark}</span>`];
        }).join('');
        if (this.chosen.length === 0) {
            this.chips.innerHTML = fixedChips || `<span class="ppm-none">${this.esc(this.options.noneLabel)}</span>`;
            return;
        }
        const limit = this.options.chipsShown ?? Infinity;
        const shown = this.chosen.length > limit ? this.chosen.slice(0, limit) : this.chosen;
        const rest = this.chosen.length - shown.length;
        this.chips.innerHTML = fixedChips + shown.map(id => {
            const p = this.allPersons.find(x => x.id === id);
            const name = p ? `${p.firstName} ${p.lastName}`.trim() : id;
            return `<span class="ppm-chip">${this.esc(name)}<button type="button" class="ppm-chip-x" data-remove="${this.esc(id)}" aria-label="${this.esc(this.options.removeLabel(name))}">&times;</button></span>`;
        }).join('') + (rest > 0 && this.options.moreLabel ? `<span class="ppm-chip ppm-chip--more">${this.esc(this.options.moreLabel(rest))}</span>` : '');
    }

    /** The people of the direct line and of the view (spec 137 §0.2): on building and on a change of the scope. */
    private computeScopeSets(): void {
        const src = this.options.scope;
        if (!src) return;
        const data = this.searchData();
        const ref = src.refPersonId();
        const person = ref && data ? data.persons[ref] : undefined;
        let revision: number | undefined;
        if (!this.options.data) {
            try { revision = DataManager.getRevision(); } catch { revision = undefined; }
        }
        const line = person && !person.isPlaceholder && data ? directLineIds(data, person.id, revision) : null;
        this.scopeSets = { line, view: src.viewPersonIds() };
    }

    private narrowedEmpty(): boolean {
        return !!this.head && this.filtered.length === 0 && this.wholeCount > 0
            && effectiveScope(getSearchScope(), this.scopeSets) !== 'tree';
    }

    private renderList(refilter = true): void {
        if (refilter) {
            const whole = filterAndSort(this.input.value, this.allPersons, this.searchData());
            this.wholeCount = whole.length;
            const narrow = this.head ? narrowIds(getSearchScope(), this.scopeSets) : null;
            this.filtered = narrow ? whole.filter(p => narrow.has(p.id)) : whole;
        }
        const src = this.options.scope;
        if (this.head && src) {
            const data = this.searchData();
            const ref = src.refPersonId();
            renderScopeHead(this.head, {
                sets: this.scopeSets, refPerson: ref && data ? data.persons[ref] ?? null : null,
                refKind: src.refKind(), viewLabel: src.viewLabel(), count: this.filtered.length,
            });
        }
        const scroll = this.list.scrollTop;
        if (this.narrowedEmpty()) {
            const S = strings.searchScope;
            const text = effectiveScope(getSearchScope(), this.scopeSets) === 'line' ? S.emptyLine(this.wholeCount) : S.emptyView(this.wholeCount);
            this.list.innerHTML = `<div class="person-picker-narrow-empty">${this.esc(text)}<br>`
                + `<button type="button" class="link-button person-picker-whole">${this.esc(S.searchWhole)}</button></div>`;
            this.list.querySelector<HTMLButtonElement>('.person-picker-whole')?.addEventListener('click', () => {
                setSearchScope('tree');
                this.input.focus();
            });
        } else if (this.filtered.length === 0) {
            this.list.innerHTML = `<div class="person-picker-empty">${strings.personPicker.noResults}</div>`;
        } else {
            const full = this.full();
            const row = (p: Person): string => {
                const why = this.options.blocked?.(p) ?? null;
                const fixed = !why && !!this.options.fixed?.(p);
                const on = fixed || this.chosen.includes(p.id);
                const off = !!why || fixed || (full && !on);
                const year = shownYear(p.birthDate) ? ` <span class="birth-year">(*${this.esc(shownYear(p.birthDate))})</span>` : '';
                const cls = `ppm-row${why ? ' is-blocked' : ''}${fixed ? ' is-fixed' : ''}`;
                const title = fixed && this.options.fixedLabel ? ` title="${this.esc(this.options.fixedLabel)}"` : '';
                return `<label class="${cls}" data-id="${this.esc(p.id)}"${title}>
                    <input type="checkbox" class="ppm-check"${on ? ' checked' : ''}${off ? ' disabled' : ''}>
                    <span class="ppm-text"><span class="ppm-name">${nameHtml(p)}${year}</span>${why ? `<span class="ppm-why">${this.esc(why)}</span>` : ''}</span>
                </label>`;
            };
            const family = this.familyRows();
            if (family) {
                const ids = new Set(family.map(p => p.id));
                const rest = this.filtered.filter(p => !ids.has(p.id));
                const head = (label: string) => `<div class="source-picker-section ppm-section" role="presentation">${this.esc(label)}</div>`;
                this.list.innerHTML = head(this.options.family!.label) + family.map(row).join('')
                    + (rest.length ? head(strings.searchScope.tree) + rest.slice(0, this.shown).map(row).join('') : '');
            } else {
                this.list.innerHTML = this.filtered.slice(0, this.shown).map(row).join('');
            }
        }
        this.list.scrollTop = scroll;
        const max = this.options.max ?? 50;
        this.note.hidden = !this.full() || !this.options.maxLabel;
        this.note.textContent = this.full() && this.options.maxLabel ? this.options.maxLabel(max) : '';
    }

    /** The family group's people on top (spec 178 §14): only while nothing is typed, those the list shows. */
    private familyRows(): Person[] | null {
        const fam = this.options.family;
        if (!fam || !fam.ids.length || this.input.value.trim()) return null;
        const shown = new Map(this.filtered.map(p => [p.id, p] as const));
        const rows = fam.ids.map(id => shown.get(id)).filter((p): p is Person => !!p);
        return rows.length ? rows : null;
    }

    /** The chosen people (in the order chosen). */
    getValue(): PersonId[] {
        return [...this.chosen];
    }

    focusInput(): void {
        this.input.focus();
    }

    destroy(): void {
        this.offScope?.();
        this.offScope = null;
        this.container.innerHTML = '';
    }
}

/**
 * The path mode (Migration over time, spec 054 §1): choose the person the
 * ancestors' path runs to. A title with a close button, a search field and
 * at most `limit` rows — no list of everyone (a big tree has thousands); an
 * empty field shows the last focused person. Each row says how many
 * ancestors are on the map; a person with none is greyed out and cannot be
 * chosen. The counts are asked lazily, only for the rows shown (the caller
 * caches them by id).
 */
export interface PathPersonPickerOptions {
    mode: 'path';
    container: HTMLElement;
    persons?: Person[];
    data?: StromData;
    /** The person in the tree's focus ("Last focused" on an empty field). */
    recentId?: PersonId | null;
    /** The person chosen now (its row highlighted). */
    selectedId?: PersonId | null;
    /** Distinct ancestors on the map of a person (0 = cannot be chosen). */
    onMapCount: (id: PersonId) => number;
    /** Distinct ancestors on the map in a house ("· 19 in houses"), 0 = not said (a tree without houses). */
    inHouses?: (id: PersonId) => number;
    onSelect: (id: PersonId) => void;
    onClose: () => void;
    /** At most this many found rows (default 30). */
    limit?: number;
}

export class PathPersonPicker {
    private options: PathPersonPickerOptions;
    private container: HTMLElement;
    private input!: HTMLInputElement;
    private list!: HTMLElement;
    private allPersons: Person[];
    private rows: { person: Person; count: number }[] = [];

    constructor(options: PathPersonPickerOptions) {
        this.options = { limit: 30, ...options };
        this.container = options.container;
        this.allPersons = (options.persons ?? DataManager.getAllPersons()).filter(p => !p.isPlaceholder);
        this.build();
    }

    private esc(text: string): string {
        return (text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    private searchData(): StromData | null {
        if (this.options.data) return this.options.data;
        try { return DataManager.getData(); } catch (err) { rethrowNotWhole(err); return null; }
    }

    private build(): void {
        const m = strings.map;
        this.container.classList.add('path-picker');
        this.container.innerHTML = `
            <div class="path-picker-head">
                <div class="path-picker-title-row">
                    <span class="path-picker-title" id="path-picker-title">${this.esc(m.pathPickTitle)}</span>
                    <button type="button" class="path-picker-close" aria-label="${this.esc(strings.buttons.close)}" title="${this.esc(strings.buttons.close)}">&times;</button>
                </div>
                <label class="path-picker-field">
                    <span class="path-picker-glass" aria-hidden="true">⌕</span>
                    <input type="search" class="path-picker-input" placeholder="${this.esc(m.pathPickPlaceholder)}" aria-label="${this.esc(m.pathPickPlaceholder)}"
                           autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">
                </label>
            </div>
            <div class="path-picker-body">
                <div class="path-picker-list" role="listbox" aria-labelledby="path-picker-title"></div>
                <div class="path-picker-foot">${this.esc(m.pathPickWholeTree)}</div>
            </div>`;
        this.input = this.container.querySelector('.path-picker-input') as HTMLInputElement;
        this.list = this.container.querySelector('.path-picker-list') as HTMLElement;
        this.container.querySelector('.path-picker-close')?.addEventListener('click', () => this.options.onClose());
        this.input.addEventListener('input', () => this.render());
        this.input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                const first = this.rows.find(r => r.count > 0);
                if (first) this.options.onSelect(first.person.id);
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                this.rowEls()[0]?.focus();
            }
        });
        this.container.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                this.options.onClose();
            }
        });
        this.list.addEventListener('click', (e) => {
            const row = (e.target as HTMLElement).closest<HTMLElement>('.path-picker-row');
            if (!row || row.getAttribute('aria-disabled') === 'true') return;
            this.options.onSelect(row.dataset.id as PersonId);
        });
        this.list.addEventListener('keydown', (e) => {
            const rows = this.rowEls();
            const i = rows.indexOf(document.activeElement as HTMLElement);
            if (i < 0) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (e.key === 'ArrowUp' && i === 0) { this.input.focus(); return; }
                rows[Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
            }
        });
        this.render();
    }

    private rowEls(): HTMLElement[] {
        return Array.from(this.list.querySelectorAll<HTMLElement>('.path-picker-row'));
    }

    private render(): void {
        const m = strings.map;
        const query = this.input.value.trim();
        let found: Person[];
        if (query) {
            found = filterAndSort(query, this.allPersons, this.searchData()).slice(0, this.options.limit);
        } else {
            const recent = this.options.recentId ? this.allPersons.find(p => p.id === this.options.recentId) : undefined;
            found = recent ? [recent] : [];
        }
        this.rows = found.map(person => ({ person, count: this.options.onMapCount(person.id) }));
        const head = query ? `${m.pathPickFound} (${this.rows.length})` : m.pathPickRecent;
        const rowsHtml = this.rows.map(({ person, count }) => {
            const year = shownYear(person.birthDate);
            const off = count === 0;
            const inHouses = off ? 0 : this.options.inHouses?.(person.id) ?? 0;
            const sub = [year ? `* ${year}` : '', off ? m.pathPickNone : m.pathPickOnMap(count),
                inHouses > 0 ? m.pathPickInHouses(inHouses) : ''].filter(Boolean).join(' · ');
            const chosen = person.id === this.options.selectedId;
            return `<div class="path-picker-row sel-opt${off ? ' is-off' : ''}${chosen ? ' is-chosen' : ''}" data-sel-form="row" role="option" tabindex="${off ? -1 : 0}"
                        data-id="${this.esc(person.id)}" aria-selected="${chosen}" aria-disabled="${off}">
                    <span class="path-picker-name">${nameHtml(person)}</span>
                    <span class="path-picker-sub">${this.esc(sub)}</span>
                </div>`;
        }).join('');
        this.list.innerHTML = (this.rows.length || query ? `<div class="path-picker-group">${this.esc(head)}</div>` : '')
            + (rowsHtml || (query ? `<div class="person-picker-empty">${this.esc(strings.personPicker.noResults)}</div>` : ''));
        this.list.querySelectorAll<HTMLElement>('.path-picker-row').forEach(row => {
            row.addEventListener('keydown', (e) => {
                if ((e.key === 'Enter' || e.key === ' ') && row.getAttribute('aria-disabled') !== 'true') {
                    e.preventDefault();
                    this.options.onSelect(row.dataset.id as PersonId);
                }
            });
        });
    }

    focusInput(): void {
        this.input.focus();
    }

    destroy(): void {
        this.container.innerHTML = '';
        this.container.classList.remove('path-picker');
    }
}
