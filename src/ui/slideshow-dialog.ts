/**
 * The dialog before the slideshow (spec 056 §1): what to show, how it moves
 * on, what is told and what of the living. The same for people, houses and
 * photos; every place that starts a show hands over its source
 * (SlideshowDialogInput). Its choices are remembered (slideshow-prefs.ts),
 * the counts come from slideshow-items.ts and slideshow-stop.ts.
 */

import { DataManager } from '../data.js';
import { TreeRenderer } from '../renderer.js';
import { getCurrentLanguage, strings } from '../strings.js';
import { uiModule } from './module.js';
import { ensureDialogName } from './dialog-focus.js';
import { livingPersonIds } from '../privacy.js';
import { rodOf } from '../lineage.js';
import { rodIndex } from './rod-view.js';
import { shownName } from '../person-name.js';
import { listDisplayName } from '../person-lists.js';
import { isPeopleList } from '../list-kinds.js';
import type { HouseResearch } from '../house-bridge.js';
import { collectHouses } from '../houses.js';
import { buildItems, type SlideshowItems, type SlideshowKind, type SlideshowLiving, type SlideshowSource } from '../slideshow-items.js';
import { availableDetails, stopContext, stopOf, type SlideshowDetail, type StopContext } from '../slideshow-stop.js';
import { estimateMinutes, type TimedStop } from '../slideshow-tempo.js';
import { readSlideshowPrefs, writeSlideshowPrefs, type SlideshowPrefs } from './slideshow-prefs.js';
import { yearCardsBefore } from '../slideshow-photo.js';
import { showFiles, type ShowFiles } from './slideshow-files.js';
import { allMedia } from '../media.js';
import type { PersonId, StromData } from '../types.js';

export const SLIDESHOW_DIALOG_ID = 'slideshow-dialog';
/** Over so many items the times and the counts of details are worked out after the dialog is open. */
const LATER_FROM = 2000;

export interface SlideshowDialogInput {
    /** None: the scope used last, else the family line of the person in focus, else the people on the screen. */
    source?: SlideshowSource;
    from: 'actions' | 'person' | 'list' | 'materials' | 'houses' | 'table';
    /** Gets the focus back when the dialog, or the show it started, ends. */
    returnFocus: HTMLElement | null;
    /** The files of a show of photos, those only the research has too (showPhotosSlideshow reads them). */
    files?: ShowFiles;
}

/** One row of "What to show". */
interface ScopeRow { key: string; label: string; source: SlideshowSource; count: number }
interface ListChoice { kind: SlideshowKind; id: string; name: string; count: number }

export interface SlideshowDialogState {
    kind: SlideshowKind;
    from: SlideshowDialogInput['from'];
    source: SlideshowSource;
    scopes: ScopeRow[];
    /** The lists offered: of every kind from the Actions menu and a person (K6.2), else of the kind it was opened with. */
    lists: ListChoice[];
    /** The files of a list of photos are being read: nothing to start yet. */
    reading?: boolean;
    prefs: SlideshowPrefs;
    /** "Content and privacy" unfolded; not remembered. */
    open: boolean;
    built: SlideshowItems;
    /** null = still being counted. */
    details: { key: SlideshowDetail; count: number }[] | null;
    minutes: number | null;
}

const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

let state: SlideshowDialogState | null = null;
let returnFocus: HTMLElement | null = null;
/** The work of this opening: the living, the houses, the counts by scope and living. */
let shared: { data: StromData; livingIds: Set<PersonId>; ctx: StopContext; files?: ShowFiles; reading?: boolean; counted: Map<string, SlideshowDialogState['details']> } | null = null;
let later = 0;

const LIST_KINDS: readonly SlideshowKind[] = ['persons', 'houses', 'photos'];

const sourceKey = (s: SlideshowSource): string => (s.scope === 'list' ? 'list' : s.scope);

export function slideshowTreeId(): string | null {
    return DataManager.isViewMode() || DataManager.isBrowse() ? null : DataManager.getCurrentTreeId();
}

/** The items of a source as the tree is now. */
export function slideshowItemsOf(source: SlideshowSource, living: SlideshowLiving, livingIds: ReadonlySet<PersonId>, visible: () => PersonId[], files?: ShowFiles): SlideshowItems {
    const data = DataManager.getData();
    return buildItems(data, source, {
        living, livingIds, index: DataManager.getLineageIndex(),
        ...(source.scope === 'visible' ? { visible: visible() } : {}),
        listEnv: { homeId: TreeRenderer.getFocusPersonId(), lang: getCurrentLanguage() },
        ...(source.kind === 'houses' ? { houses: collectHouses(data) } : {}),
        ...(source.kind === 'photos' && files ? { files: files.list, known: files.known } : {}),
    });
}

/** The person the relationship is told to: the tree's own choice, else the one in focus. */
export function slideshowHomeId(data: StromData): PersonId | null {
    const own = (data as StromData & { defaultPersonId?: PersonId }).defaultPersonId;
    return own && data.persons[own] ? own : TreeRenderer.getFocusPersonId() ?? null;
}

/** Give the focus back; a window drawn anew meanwhile has another button under the same key. */
export function focusSlideshowOrigin(el: HTMLElement | null | undefined): void {
    if (!el) return;
    const key = el.dataset.key;
    const now = el.isConnected ? el : key ? document.querySelector<HTMLElement>(`.modal-overlay.active [data-key="${key}"]`) : null;
    now?.focus({ preventScroll: true });
}

const canStart = (st: SlideshowDialogState): boolean => !st.reading && st.built.items.length > 0;

function reasonText(st: SlideshowDialogState): string {
    if (canStart(st) || st.reading) return '';
    const s = strings.slideshow;
    if (st.kind === 'houses') return st.source.scope === 'list' ? s.listNoHouse : s.noHouse;
    if (st.kind === 'photos') return st.source.scope === 'list' ? s.listNoImage : s.noImage;
    return st.built.living > 0 && st.prefs.living === 'omit' ? s.allLiving : st.source.scope === 'list' ? s.emptyList : '';
}

const titleOf = (kind: SlideshowKind): string => ({ persons: strings.slideshow.titlePersons, houses: strings.slideshow.titleHouses, photos: strings.slideshow.titlePhotos })[kind];

function contextOf(data: StromData, livingIds: Set<PersonId>, files?: ShowFiles): StopContext {
    // What is shown of the living and which details: set with each count (countSlideshowDialog).
    return stopContext(data, { lang: getCurrentLanguage(), details: [], living: 'full', livingIds, homeId: slideshowHomeId(data), files: files?.known });
}

/** The choice about the living has something to change: living people go through the show, or are named on its photos and at its houses. */
const asksOfLiving = (st: SlideshowDialogState): boolean => st.built.living > 0;

/** "48 people · 6 living · about 6 minutes", the numbers in bold. */
export function slideshowDialogSummary(st: SlideshowDialogState): string {
    const s = strings.slideshow;
    const { built, prefs } = st;
    if (st.reading) return '…';
    const parts = [s[st.kind](built.items.length)];
    if (st.kind === 'persons' && built.living > 0) parts.push(prefs.living === 'omit' ? s.livingLeftOut(built.living) : s.living(built.living));
    if (built.skipped > 0) parts.push(s.skipped(built.skipped));
    // On click nobody knows how long it takes.
    if (prefs.advance === 'auto' && canStart(st)) parts.push(st.minutes === null ? '…' : s.minutes(st.minutes));
    return parts.map(p => esc(p).replace(/\d+/g, '<b>$&</b>')).join(' · ');
}

function contentSummary(st: SlideshowDialogState): string {
    const s = strings.slideshow;
    const on = (st.details ?? []).filter(d => st.prefs.details.includes(d.key)).map(d => s.details[d.key]);
    const lang = getCurrentLanguage();
    // German nouns keep their capitals.
    const words = on.map((t, i) => (i > 0 && lang !== 'de' ? t.charAt(0).toLocaleLowerCase(lang) + t.slice(1) : t)).join(', ');
    const living = { full: s.livingFull, nameAndPhoto: s.livingNamePhoto, omit: s.livingOmit }[st.prefs.living];
    const about = asksOfLiving(st) ? `${s.livingLabel}: ${lang === 'de' ? living : living.charAt(0).toLocaleLowerCase(lang) + living.slice(1)}` : '';
    return st.details === null ? '…' : [words, about].filter(Boolean).join(' · ');
}

function segment(name: string, label: string, options: readonly (readonly [string, string])[], value: string): string {
    return `<div class="ssd-label" id="ssd-l-${name}">${esc(label)}</div>`
        + `<div class="sel-seg ssd-seg" role="radiogroup" aria-labelledby="ssd-l-${name}">`
        + options.map(([v, l]) => `<button type="button" class="sel-opt" data-sel-form="seg" role="radio" aria-checked="${v === value}" tabindex="${v === value ? 0 : -1}" data-ssd="${name}" data-value="${v}" data-key="${name}-${v}">${esc(l)}</button>`).join('')
        + '</div>';
}

/** The lists' options, in groups by their kind when there is more than one kind (K6.2). */
function listOptions(st: SlideshowDialogState): string {
    const s = strings.slideshow;
    const chosen = st.scopes.find(r => r.key === 'list')?.source;
    const option = (l: ListChoice): string =>
        `<option value="${esc(l.id)}"${chosen?.scope === 'list' && chosen.listId === l.id ? ' selected' : ''}>${esc(l.name)} · ${l.count}</option>`;
    const groups = LIST_KINDS.map(kind => ({ kind, lists: st.lists.filter(l => l.kind === kind) })).filter(g => g.lists.length);
    return groups.length < 2 && groups[0]?.kind === st.kind ? st.lists.map(option).join('')
        : groups.map(g => `<optgroup label="${esc(s.listGroups[g.kind])}">${g.lists.map(option).join('')}</optgroup>`).join('');
}

/** The dialog's body, everything between its heading and its buttons. */
export function slideshowDialogHtml(st: SlideshowDialogState): string {
    const s = strings.slideshow;
    const { prefs } = st;
    const scopes = st.scopes.map(r => {
        const on = r.key === sourceKey(st.source);
        const isList = r.key === 'list';
        const select = isList && st.lists.length
            ? `<select class="ssd-list" data-ssd="list" data-key="list-select" aria-label="${esc(s.scopeList)}">`
                + listOptions(st)
                + '</select>'
            : '';
        return `<div class="ssd-scope"><label class="ssd-row"><input type="radio" name="ssd-scope" value="${r.key}"${on ? ' checked' : ''} data-ssd="scope" data-key="scope-${r.key}">`
            + `<span class="ssd-row-label">${esc(r.label)}</span>${isList ? '' : `<span class="ssd-count">${r.count}</span>`}</label>${select}</div>`;
    }).join('');
    const checks = (st.details ?? []).map(d => {
        const on = prefs.details.includes(d.key);
        return `<label class="content-check ssd-check"><input type="checkbox"${on ? ' checked' : ''} data-ssd="detail" value="${d.key}" data-key="detail-${d.key}">`
            + `<span class="ssd-check-label">${esc(s.details[d.key])}</span><span class="ssd-count">${esc(s.countOf(d.count, st.built.items.length))}</span></label>`;
    }).join('');
    const livingRow = (v: SlideshowLiving, label: string): string =>
        `<label class="ssd-row ssd-row--living"><input type="radio" name="ssd-living" value="${v}"${prefs.living === v ? ' checked' : ''} data-ssd="living" data-key="living-${v}"><span class="ssd-row-label">${esc(label)}</span></label>`;
    const living = asksOfLiving(st)
        ? `<div class="ssd-label" id="ssd-l-living">${esc(s.livingLabel)}</div><div role="radiogroup" aria-labelledby="ssd-l-living">`
            + livingRow('full', s.livingFull) + livingRow('nameAndPhoto', s.livingNamePhoto) + livingRow('omit', s.livingOmit) + '</div>'
            + (st.kind === 'photos' ? `<div class="settings-desc ssd-hint">${esc(s.livingPhotosStay)}</div>` : '')
        : '';
    return `<div class="ssd-label" id="ssd-l-what">${esc(s.what)}</div>`
        + `<div class="ssd-scopes" role="radiogroup" aria-labelledby="ssd-l-what">${scopes}</div>`
        + `<p class="ssd-summary">${slideshowDialogSummary(st)}</p>`
        + segment('advance', s.advance, [['auto', s.auto], ['click', s.click]], prefs.advance)
        + (prefs.advance === 'click' ? `<div class="settings-desc ssd-hint">${esc(s.hintClick)}</div>`
            : segment('pace', s.pace, [['slow', s.slow], ['medium', s.medium], ['fast', s.fast]], prefs.pace))
        + `<button type="button" class="ssd-more" data-ssd="more" data-key="more" aria-expanded="${st.open}" aria-controls="ssd-content">`
        + `<span class="ssd-more-text"><span class="ssd-more-title">${esc(s.content)}</span><span class="ssd-more-sum">${esc(contentSummary(st))}</span></span>`
        + `<span class="ssd-more-mark" aria-hidden="true">${st.open ? '▾' : '▸'}</span></button>`
        + (st.open
            ? `<div id="ssd-content" class="ssd-content">`
                + (checks ? `<div class="ssd-label" id="ssd-l-shown">${esc(s.shown)}</div><div class="content-checks ssd-checks" role="group" aria-labelledby="ssd-l-shown">${checks}</div>` : '')
                + living
                + `<label class="settings-checkbox ssd-intro"><input type="checkbox" role="switch"${prefs.intro ? ' checked' : ''} data-ssd="intro" data-key="intro"><span>${esc(s.intro)}</span></label></div>`
            : '');
}

export const slideshowDialogMethods = uiModule({
    showSlideshowDialog(input: SlideshowDialogInput): void {
        this.closeSlideshowDialog(false);
        const data = DataManager.getData();
        // From the menu: the kind of what was shown last, its list still there.
        const last = input.source ? undefined : readSlideshowPrefs(slideshowTreeId(), 'persons').scope;
        const anyKind = !input.source || (input.source.kind === 'persons' && input.from === 'person');
        const livingIds = livingPersonIds(data);
        shared = {
            data, livingIds, counted: new Map(), files: input.files, ctx: contextOf(data, livingIds, input.files),
        };
        const lists = (anyKind ? LIST_KINDS : [input.source!.kind]).flatMap(k => this.slideshowLists(k));
        const wanted = input.source ?? last;
        const scopes = this.slideshowScopes(input.source?.kind ?? 'persons', wanted, lists);
        const found = wanted && scopes.find(r => (wanted.scope === 'list'
            ? r.key === 'list' && lists.some(l => l.id === wanted.listId)
            : JSON.stringify(r.source) === JSON.stringify(wanted)));
        // Remembered "Ancestors" are those of whoever is in focus now.
        const alike = !input.source && wanted ? scopes.find(r => r.key === wanted.scope && r.key !== 'list') : undefined;
        const row = found ?? alike ?? scopes.find(r => r.key === 'rod') ?? scopes.find(r => r.key === 'visible') ?? scopes[0];
        const source = found && wanted ? wanted : row?.source;
        if (!source) return;
        returnFocus = input.returnFocus;
        const kind = source.kind;
        const prefs = readSlideshowPrefs(slideshowTreeId(), kind);
        state = { kind, from: input.from, source, scopes, lists, prefs, open: false, built: { kind, items: [], skipped: 0, living: 0 }, details: null, minutes: null };
        this.openSlideshowDialogOverlay();
        this.readSlideshowFiles();
        this.countSlideshowDialog();
        this.renderSlideshowDialog();
        document.querySelector<HTMLElement>(`#${SLIDESHOW_DIALOG_ID} [data-ssd="start"]`)?.focus();
    },

    /** The files for a list of photos chosen in the dialog, read only then (K6.2): the dialog does not wait for them. */
    readSlideshowFiles(): void {
        const st = state;
        const sh = shared;
        if (!st || !sh) return;
        st.reading = st.kind === 'photos' && !sh.files;
        if (!st.reading || sh.reading) return;
        sh.reading = true;
        void showFiles(this).catch(() => undefined).then(files => {
            // The dialog closed (or opened anew) meanwhile.
            if (shared !== sh || !state) return;
            // Not read: the tree's own files are shown.
            sh.files = files ?? { list: allMedia(sh.data).map(a => ({ att: a.id, name: a.title || a.name, ...(a.date ? { date: a.date } : {}) })), known: { get: () => undefined }, archive: async () => null };
            sh.ctx = contextOf(sh.data, sh.livingIds, sh.files);
            sh.counted.clear();
            state.lists = state.lists.filter(l => l.kind !== 'photos').concat(this.slideshowLists('photos'));
            state.reading = false;
            if (state.kind !== 'photos') return;
            this.countSlideshowDialog();
            this.renderSlideshowDialog();
        });
    },

    /** The lists of the kind, in the order of the Lists window, with their people (those the agent proposed too). */
    slideshowLists(kind: SlideshowKind): ListChoice[] {
        if (!shared) return [];
        const { livingIds, files } = shared;
        const collator = new Intl.Collator(getCurrentLanguage(), { sensitivity: 'base', numeric: true });
        const lists = kind !== 'persons' ? DataManager.getItemLists(kind === 'photos' ? 'media' : 'houses').map(l => ({ kind, id: l.id, name: l.name }))
            : DataManager.getPersonLists().filter(isPeopleList).map(l => ({ kind, id: l.id, name: listDisplayName(l) }));
        return lists
            .map(l => {
                const built = slideshowItemsOf({ kind, scope: 'list', listId: l.id } as SlideshowSource, 'full', livingIds, () => [], files);
                // Until the research's files are read, those the tree lacks count too: the list's number.
                return { ...l, count: built.items.length + (kind === 'photos' && !files ? built.skipped : 0) };
            })
            .sort((a, b) => collator.compare(a.name, b.name));
    },

    slideshowScopes(kind: SlideshowKind, given: SlideshowSource | undefined, lists: ListChoice[]): ScopeRow[] {
        const s = strings.slideshow;
        const { data, livingIds, files } = shared!;
        const count = (source: SlideshowSource): number => slideshowItemsOf(source, 'full', livingIds, () => this.buildSlideshowStops(), files).items.length;
        const rows: ScopeRow[] = [];
        const add = (key: string, label: string, source: SlideshowSource): void => { rows.push({ key, label, source, count: count(source) }); };
        if (kind !== 'persons') {
            if (given?.scope === 'given') add('given', given.title, given);
            const listId = given?.scope === 'list' ? given.listId : (lists.find(l => l.count > 0) ?? lists[0])?.id;
            if (listId) rows.push({ key: 'list', label: s.scopeList, source: { kind, scope: 'list', listId }, count: 0 });
            return rows;
        }
        const about = given && 'personId' in given ? given.personId : TreeRenderer.getFocusPersonId();
        const person = about ? data.persons[about] : undefined;
        const { index, labels } = rodIndex();
        const rodId = given?.scope === 'rod' ? given.rodId : person ? rodOf(index, person.id) : null;
        if (rodId) add('rod', s.scopeRod(labels.get(rodId) ?? index.rods.get(rodId)?.surname ?? ''), { kind: 'persons', scope: 'rod', rodId });
        if (person && !person.isPlaceholder) {
            add('ancestors', s.scopeAncestors(shownName(person)), { kind: 'persons', scope: 'ancestors', personId: person.id });
            add('descendants', s.scopeDescendants(shownName(person)), { kind: 'persons', scope: 'descendants', personId: person.id });
        }
        add('visible', s.scopeVisible, { kind: 'persons', scope: 'visible' });
        if (lists.length) {
            // A list with somebody in it first, unless the one asked for is here.
            const first = lists.find(l => l.count > 0) ?? lists[0];
            const listId = given?.scope === 'list' && lists.some(l => l.id === given.listId) ? given.listId : first.id;
            const listKind = lists.find(l => l.id === listId)!.kind;
            rows.push({ key: 'list', label: s.scopeList, source: { kind: listKind, scope: 'list', listId } as SlideshowSource, count: 0 });
        }
        // An empty scope (nobody on the screen, as on the map) is not offered.
        return rows.filter(r => r.key === 'list' || r.count > 0);
    },

    openSlideshowDialogOverlay(): void {
        const st = state!;
        const s = strings.slideshow;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active ssd-overlay';
        overlay.id = SLIDESHOW_DIALOG_ID;
        overlay.innerHTML = '<div class="modal ssd-modal" role="dialog" aria-modal="true" data-dialog-kind="choice" data-skeleton="done">'
            + '<div class="ssd-grip" aria-hidden="true"></div>'
            + `<div class="modal-header"><h2>${esc(titleOf(st.kind))}</h2><button type="button" class="close-btn ssd-x" data-ssd="cancel" aria-label="${esc(strings.buttons.close)}">×</button></div>`
            + '<div class="modal-content"><div class="ssd-body"></div><p class="ssd-reason" id="ssd-reason" role="status"></p></div>'
            + `<div class="buttons"><button type="button" class="secondary" data-dismiss data-ssd="cancel">${esc(strings.buttons.cancel)}</button>`
            + `<button type="button" class="primary" data-ssd="start">${esc(s.start)}</button></div></div>`;
        document.body.appendChild(overlay);
        ensureDialogName(overlay);
        overlay.addEventListener('click', e => this.onSlideshowDialogClick(e));
        overlay.addEventListener('change', e => this.onSlideshowDialogChange(e));
        overlay.addEventListener('keydown', e => this.onSlideshowDialogKey(e));
        this.pushDialog(SLIDESHOW_DIALOG_ID);
    },

    /** The items at once; the time and the counts of details at once too, or for a large show when the browser has time. */
    countSlideshowDialog(): void {
        const st = state!;
        const sh = shared!;
        const run = ++later;
        st.built = slideshowItemsOf(st.source, st.prefs.living, sh.livingIds, () => this.buildSlideshowStops(), sh.files);
        const key = `${JSON.stringify(st.source)}|${st.prefs.living}`;
        const { items } = st.built;
        // The houses' stories are counted (and offered) once the research gave them.
        if (st.kind === 'houses') {
            void this.readHousesAhead(items.map(i => i.id), () => state === st && later === run).then(came => {
                if (!came || state !== st || later !== run) return;
                sh.counted.clear();
                this.countSlideshowDialog();
                this.renderSlideshowDialog();
            });
        }
        const count = (): void => {
            const ctx: StopContext = { ...sh.ctx, living: st.prefs.living, details: new Set(st.prefs.details) };
            // What the research says of a house: what was read so far (readHousesAhead).
            const byId = st.kind === 'houses' ? new Map(ctx.houses().map(h => [h.id as string, h])) : null;
            const research = (id: string): HouseResearch | null => { const h = byId?.get(id); return h ? this.housePageResearch(h, false) : null; };
            const stops = items.map(i => stopOf(ctx, st.kind, i, research(i.id)));
            const cards = st.kind === 'photos' ? yearCardsBefore(stops, !!st.built.byDate).size : 0;
            // Cards with a year stand only between photos that go by date.
            const known = sh.counted.get(key) ?? availableDetails(ctx, st.kind, items, research)
                .filter(d => d.key !== 'yearCards' || !!st.built.byDate);
            sh.counted.set(key, known);
            st.details = known;
            st.minutes = estimateMinutes(stops.filter(x => !!x) as TimedStop[],
                { pace: st.prefs.pace, intro: st.prefs.intro, yearCards: st.prefs.details.includes('yearCards') ? cards : 0 });
        };
        if (items.length <= LATER_FROM) { count(); return; }
        st.details = sh.counted.get(key) ?? null;
        st.minutes = null;
        const idle = window.requestIdleCallback ?? ((cb: () => void): number => window.setTimeout(cb, 0));
        idle(() => {
            if (state !== st || later !== run) return;
            count();
            this.renderSlideshowDialog();
        });
    },

    /** Draw the dialog's body anew, the focus and the scroll where they were. */
    renderSlideshowDialog(): void {
        const overlay = document.getElementById(SLIDESHOW_DIALOG_ID);
        const body = overlay?.querySelector<HTMLElement>('.ssd-body');
        if (!overlay || !body || !state) return;
        const active = document.activeElement;
        const key = active instanceof HTMLElement && body.contains(active) ? active.dataset.key : undefined;
        const scroller = body.parentElement!;
        const top = scroller.scrollTop;
        body.innerHTML = slideshowDialogHtml(state);
        scroller.scrollTop = top;
        if (key) body.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus({ preventScroll: true });
        const reason = reasonText(state);
        const line = overlay.querySelector<HTMLElement>('.ssd-reason')!;
        if (line.textContent !== reason) line.textContent = reason;
        const start = overlay.querySelector<HTMLElement>('[data-ssd="start"]')!;
        if (canStart(state)) { start.removeAttribute('aria-disabled'); start.removeAttribute('aria-describedby'); } else {
            start.setAttribute('aria-disabled', 'true');
            start.setAttribute('aria-describedby', 'ssd-reason');
        }
    },

    /** A choice changed: counted and drawn again. */
    updateSlideshowDialog(change: Partial<SlideshowPrefs>, source?: SlideshowSource): void {
        if (!state) return;
        state.prefs = { ...state.prefs, ...change };
        if (source) {
            state.source = source;
            // Another kind has its own settings (K6.2).
            if (source.kind !== state.kind) {
                state.kind = source.kind;
                state.prefs = readSlideshowPrefs(slideshowTreeId(), source.kind);
                const h2 = document.querySelector(`#${SLIDESHOW_DIALOG_ID} h2`);
                if (h2) h2.textContent = titleOf(source.kind);
            }
            this.readSlideshowFiles();
        }
        this.countSlideshowDialog();
        this.renderSlideshowDialog();
    },

    onSlideshowDialogClick(e: Event): void {
        const el = (e.target as Element).closest<HTMLElement>('[data-ssd]');
        if (!state || !el) return;
        const value = el.dataset.value;
        switch (el.dataset.ssd) {
            case 'cancel': this.closeSlideshowDialog(); return;
            case 'start': this.startFromSlideshowDialog(); return;
            case 'more': state.open = !state.open; this.renderSlideshowDialog(); return;
            case 'advance': this.updateSlideshowDialog({ advance: value as SlideshowPrefs['advance'] }); return;
            case 'pace': this.updateSlideshowDialog({ pace: value as SlideshowPrefs['pace'] }); return;
        }
    },

    onSlideshowDialogChange(e: Event): void {
        const el = (e.target as Element).closest<HTMLInputElement | HTMLSelectElement>('[data-ssd]');
        if (!state || !el) return;
        switch (el.dataset.ssd) {
            case 'scope': this.updateSlideshowDialog({}, state.scopes.find(r => r.key === el.value)?.source); return;
            case 'list': {
                const kind = state.lists.find(l => l.id === el.value)?.kind ?? state.kind;
                const source = { kind, scope: 'list', listId: el.value } as SlideshowSource;
                const row = state.scopes.find(r => r.key === 'list');
                if (row) row.source = source;
                this.updateSlideshowDialog({}, source);
                return;
            }
            case 'detail': {
                const on = (el as HTMLInputElement).checked;
                const rest = state.prefs.details.filter(k => k !== el.value);
                this.updateSlideshowDialog({ details: on ? [...rest, el.value] : rest });
                return;
            }
            case 'living': this.updateSlideshowDialog({ living: el.value as SlideshowLiving }); return;
            case 'intro': this.updateSlideshowDialog({ intro: (el as HTMLInputElement).checked }); return;
        }
    },

    onSlideshowDialogKey(e: KeyboardEvent): void {
        const el = e.target as HTMLElement;
        if (e.key === 'Enter' && !e.isComposing) {
            // Enter starts the show from anywhere but the list's choice and Cancel.
            if (el.tagName === 'SELECT' || el.dataset.ssd === 'cancel') return;
            e.preventDefault();
            this.startFromSlideshowDialog();
            return;
        }
        // The arrows move within a segment, as within any radio group.
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        const seg = step ? el.closest('.ssd-seg') : null;
        if (!seg) return;
        e.preventDefault();
        const cells = [...seg.querySelectorAll<HTMLElement>('.sel-opt')];
        const next = cells[(cells.indexOf(el) + step + cells.length) % cells.length];
        next.focus();
        next.click();
    },

    startFromSlideshowDialog(): void {
        if (!state || !canStart(state)) return;
        const { kind, source, prefs, built, from } = state;
        const treeId = slideshowTreeId();
        const { scope: kept, ...choices } = prefs;
        const scope = from === 'actions' ? source : kept;
        if (kind === 'persons') writeSlideshowPrefs(treeId, kind, scope ? { ...choices, scope } : choices);
        else {
            writeSlideshowPrefs(treeId, kind, choices);
            // What the menu showed last is kept with the people's choices, whatever its kind.
            if (from === 'actions') writeSlideshowPrefs(treeId, 'persons', { ...readSlideshowPrefs(treeId, 'persons'), scope: source });
        }
        const back = returnFocus;
        const files = shared?.files;
        this.closeSlideshowDialog(false);
        // The window of lists under the show: its Slideshow follows the choice about the living.
        if (from === 'list') this.renderPersonLists();
        void this.startSlideshow({
            source, items: built.items, prefs: choices, returnFocus: back,
            ...(built.byDate ? { byDate: true } : {}), ...(files ? { files: files.known, archive: files.archive } : {}),
        });
    },

    closeSlideshowDialog(giveBack = true): void {
        const overlay = document.getElementById(SLIDESHOW_DIALOG_ID);
        state = null;
        shared = null;
        later++;
        if (!overlay) return;
        overlay.remove();
        this.dialogStack = this.dialogStack.filter(id => id !== SLIDESHOW_DIALOG_ID);
        const back = returnFocus;
        returnFocus = null;
        if (giveBack) focusSlideshowOrigin(back);
    },
});
