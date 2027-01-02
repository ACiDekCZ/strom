/**
 * The highlights of lists of people (spec 189 U3): which lists highlight a
 * person where (a card in the tree, the Table; in browse mode only the lists
 * for recipients), in what order, and the markup of their symbols, the
 * card's mark and its bubble. Pure apart from the strings: the renderer, the
 * Table and the panel place what this returns.
 */

import { strings, getCurrentLanguage } from './strings.js';
import type { LineageIndex } from './lineage.js';
import type { HouseId, PersonId, PersonList, PersonListAlertPreset, PersonListAlertSymbol, StromData } from './types.js';
import { collectHouses, type HouseKeyRow, type TreeHouse } from './houses.js';
import { itemListAlert, shownHouses } from './item-lists.js';
import { houseFactsOf, liveItemList } from './item-list-rules.js';
import { isItemList } from './list-kinds.js';
import { listsLeadingToItems } from './lists-out.js';
import { listIsAuto, personListsOf } from './person-lists-data.js';
import { listDisplayName, listPersonIds } from './person-lists.js';
import { clipText } from './card-signal-marks.js';

/** Where a highlight is read: in edit mode (the work lists too) or in browse mode (lists for recipients only), on a card or in the Table. */
export interface AlertCtx {
    mode: 'edit' | 'browse';
    where: 'card' | 'table';
}

/** One list that highlights a person (or a house): the list, its name and symbol, its note and the person's (the house's) note. */
export interface AlertMark {
    listId: string;
    name: string;
    symbol: PersonListAlertSymbol;
    note?: string;
    personNote?: string;
    gift: boolean;
    auto: boolean;
}

/** The ready-made symbols (spec 189 §2): an emoji each, kept with its presentation selector where it has a text form. */
export const PRESET_EMOJI: Readonly<Record<PersonListAlertPreset, string>> = {
    story: '\u2B50',
    soldier: '\u{1F396}\uFE0F',
    document: '\u{1F4DC}',
    photo: '\u{1F4F7}',
    house: '\u{1F3E0}',
    verify: '\u2753',
    memory: '\u{1F56F}\uFE0F',
};

/** A ready-made symbol's name ("Soldier"): the name a list takes from it (V5). */
export function presetName(preset: PersonListAlertPreset): string {
    return strings.lists.alert.presets[preset] ?? preset;
}

/** The short text of a flag emoji ("🇵🇱" → "PL"), or null. */
export function flagText(emoji: string): string | null {
    const letters = [...emoji].filter(c => { const cp = c.codePointAt(0) ?? 0; return cp >= 0x1F1E6 && cp <= 0x1F1FF; });
    if (letters.length !== 2) return null;
    return letters.map(c => String.fromCharCode((c.codePointAt(0) ?? 0) - 0x1F1E6 + 65)).join('');
}

/**
 * The lists that highlight in this context, in order. Edit mode: for
 * recipients first, then the others, by name (the app's language). View mode:
 * the lists for recipients in the order of the data (a gift's lists in the
 * order its giver chose them).
 */
export function alertLists(lists: readonly PersonList[], ctx: AlertCtx): PersonList[] {
    const lang = getCurrentLanguage();
    const on = lists.filter(l => l.alert?.on && (ctx.mode === 'browse' ? l.alert.gift : l.alert.where[ctx.where]));
    if (ctx.mode === 'browse') return on;
    return on
        .sort((a, b) => Number(!!b.alert?.gift) - Number(!!a.alert?.gift)
            || listDisplayName(a).localeCompare(listDisplayName(b), lang)
            || a.id.localeCompare(b.id));
}

/**
 * alertIndex of a tree whose index is not built yet: `index` is asked for only when a list highlights someone here. The
 * index of tens of thousands of people takes a second on a phone, and most trees have no such list (160 E3).
 */
export function alertIndexOf(data: StromData, index: () => LineageIndex, ctx: AlertCtx): AlertMap {
    return alertLists(personListsOf(data), ctx).length === 0 ? EMPTY : alertIndex(index(), ctx);
}

type AlertMap = ReadonlyMap<PersonId, readonly AlertMark[]>;
const caches = new WeakMap<LineageIndex, Map<string, AlertMap>>();

/** What of the lists a highlight reads (a change of any of it draws the marks again). */
function listsKey(lists: readonly PersonList[]): string {
    return lists.map(l => `${l.id}\u0001${listDisplayName(l)}\u0001${l.updated}\u0001${JSON.stringify(l.alert)}\u0001${JSON.stringify(l.personNotes ?? null)}\u0001${(l.personIds ?? []).join(',')}`).join('\u0002');
}

/**
 * What the research knows of the houses, when one of the highlighting lists leads to a list of houses (spec 202): their
 * people change with it, though neither the tree nor the lists do.
 */
function factsKey(data: Pick<StromData, 'personLists'>, lists: readonly PersonList[]): string {
    const all = data.personLists;
    if (!all?.some(l => l.kind === 'houses' && listIsAuto(l)) || !lists.some(l => l.custom?.auto)) return '';
    const leading = listsLeadingToItems(all);
    return lists.some(l => leading.has(l.id)) ? `\u0003${houseFactsOf(data as StromData)?.key ?? ''}` : '';
}

/** What the highlights of the open tree were last drawn with (the tree or the Table). */
let drawnKey = '';

/** What the highlights read of the lists that highlight at all: a change of it draws the tree or the Table again. */
export function alertsKey(data: Pick<StromData, 'personLists' | 'personListsDropped'>): string {
    const on = personListsOf(data).filter(l => l.alert?.on);
    return listsKey(on) + factsKey(data, on);
}

/** A render draws the highlights as they are now. */
export function noteAlertsDrawn(data: Pick<StromData, 'personLists' | 'personListsDropped'>): void {
    drawnKey = alertsKey(data);
}

/** Whether a change of the lists alone (no render of its own) left the drawn highlights behind. */
export function alertsStale(data: Pick<StromData, 'personLists' | 'personListsDropped'>): boolean {
    return alertsKey(data) !== drawnKey;
}

/**
 * Every highlighted person with the lists that highlight them in this
 * context, in the lists' order (cached per tree index and lists).
 */
export function alertIndex(index: LineageIndex, ctx: AlertCtx): AlertMap {
    const lists = alertLists(personListsOf(index.data), ctx);
    if (lists.length === 0) return EMPTY;
    let byKey = caches.get(index);
    if (!byKey) { byKey = new Map(); caches.set(index, byKey); }
    const key = `${ctx.mode}|${ctx.where}|${getCurrentLanguage()}|${listsKey(lists)}${factsKey(index.data, lists)}`;
    const hit = byKey.get(key);
    if (hit) return hit;
    const out = new Map<PersonId, AlertMark[]>();
    for (const list of lists) {
        const auto = listIsAuto(list);
        const notes = new Map((list.personNotes ?? []).map(n => [n.person, n.note]));
        for (const pid of listPersonIds(index, list)) {
            const mark: AlertMark = {
                listId: list.id,
                name: listDisplayName(list),
                symbol: list.alert!.symbol,
                gift: !!list.alert!.gift,
                auto,
            };
            if (list.alert!.note) mark.note = list.alert!.note;
            const pn = auto ? undefined : notes.get(pid);
            if (pn) mark.personNote = pn;
            const at = out.get(pid);
            if (at) at.push(mark); else out.set(pid, [mark]);
        }
    }
    // One cache per index is enough: an older key is the lists before a change.
    if (byKey.size > 8) byKey.clear();
    byKey.set(key, out);
    return out;
}
const EMPTY: AlertMap = new Map();

/**
 * Every highlighted house (its id among collectHouses, so houses joined by hand under the one that stands for them) with
 * the lists of houses whose highlight is on, by the lists' names. `personNote` is the house's note. `rows`: the
 * research's houses, when known; `houses`: collectHouses(data), when the caller has it. `index`: the tree's index, asked for
 * only with an automatic list (spec 202: its houses now; without it the ones stored with it).
 */
export function houseAlertIndex(data: StromData, rows: readonly HouseKeyRow[] = [], houses?: readonly TreeHouse[],
    index?: () => LineageIndex): Map<HouseId, AlertMark[]> {
    const out = new Map<HouseId, AlertMark[]>();
    const lang = getCurrentLanguage();
    const lists = (data.personLists ?? []).filter(isItemList).filter(l => l.kind === 'houses')
        .flatMap(list => {
            const alert = itemListAlert(list);
            return alert?.on ? [{ list, alert }] : [];
        })
        .sort((a, b) => a.list.name.localeCompare(b.list.name, lang) || a.list.id.localeCompare(b.list.id));
    if (!lists.length) return out;
    const all = houses ?? collectHouses(data);
    for (const { list, alert } of lists) {
        const auto = listIsAuto(list);
        for (const row of shownHouses(data, auto && index ? liveItemList(index(), list) : list, rows, all)) {
            if (!row.house) continue;
            const mark: AlertMark = { listId: list.id, name: list.name, symbol: alert.symbol, gift: alert.gift, auto };
            if (alert.note) mark.note = alert.note;
            if (row.note && !auto) mark.personNote = row.note;
            const at = out.get(row.house.id);
            if (at) at.push(mark); else out.set(row.house.id, [mark]);
        }
    }
    return out;
}

/** The people a list highlights, in the list's order. */
export function alertListPeople(index: LineageIndex, list: PersonList): PersonId[] {
    return listPersonIds(index, list);
}

/** Escaped for text and attribute values. */
function esc(text: string): string {
    return (text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The app's general mark (no symbol): a bookmark, unlike the action badges' !, ≠, ? and ⇄. */
export const ALERT_GENERIC_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 3.5h10v17l-5-4-5 4z"/></svg>';

/**
 * A list's symbol (spec 189 §2): an emoji, a short text label, or the
 * general mark. `size`: a class for the place (pill, row, head).
 */
export function alertSymbolHtml(symbol: PersonListAlertSymbol, size = ''): string {
    const cls = size ? ` ${size}` : '';
    if (!symbol) return `<span class="ua-sym is-generic${cls}" aria-hidden="true">${ALERT_GENERIC_SVG}</span>`;
    if (symbol.t === 'text') return `<span class="ua-sym is-text${cls}" aria-hidden="true">${esc(symbol.v)}</span>`;
    return `<span class="ua-sym is-emoji${cls}" aria-hidden="true">${esc(symbol.v)}</span>`;
}

/** The lists' names for a screen reader and a bubble ("Soldiers, To verify"). */
export function alertNames(marks: readonly AlertMark[]): string {
    return marks.map(m => m.name).join(', ');
}

/**
 * The mark's bubble (spec 189 §7): a row per list (symbol, name, the list's
 * note on one line, the person's note up to three lines), at most three
 * lists and "and n more", then what a click does.
 */
export function alertTipHtml(id: string, marks: readonly AlertMark[], below = false): string {
    const a = strings.lists.alert;
    const shown = marks.slice(0, 3);
    const rows = shown.map(m => '<span class="mt-row ua-tip-row">'
        + alertSymbolHtml(m.symbol, 'mt-glyph')
        + `<span class="mt-row-text"><span class="mt-row-head">${esc(m.name)}</span>`
        + (m.note ? `<span class="mt-row-sub">${esc(clipText(m.note.replace(/\s+/g, ' '), 90))}</span>` : '')
        + (m.personNote ? `<span class="ua-tip-pnote">${esc(m.personNote)}</span>` : '')
        + '</span></span>').join('');
    const more = marks.length > shown.length ? `<span class="badge-tooltip-body ua-tip-more">${esc(a.more(marks.length - shown.length))}</span>` : '';
    return `<span class="badge-tooltip mark-tip mt-ua${below ? ' below' : ''}" id="mt-ua-${esc(id)}" role="tooltip">`
        + `<span class="badge-tooltip-header">${esc(a.head)}</span>`
        + rows + more
        + `<span class="badge-tooltip-action">${esc(a.click)}</span>`
        + '</span>';
}

/**
 * The card's mark (spec 189 §6): at most two symbols (one on a narrow card)
 * and "+k", with its bubble; and the dot standing for it zoomed far out.
 */
export function alertPillHtml(id: string, marks: readonly AlertMark[], narrow: boolean, below = false): string {
    if (marks.length === 0) return '';
    const max = narrow ? 1 : 2;
    const syms = marks.slice(0, max).map(m => alertSymbolHtml(m.symbol)).join('');
    const rest = marks.length - Math.min(max, marks.length);
    const more = rest > 0 ? `<span class="ua-more">+${rest}</span>` : '';
    return `<button type="button" class="ua-pill" data-mark="ua" data-person-id="${esc(id)}" aria-haspopup="dialog" aria-label="${esc(strings.lists.alert.aria(alertNames(marks)))}">`
        + syms + more + alertTipHtml(id, marks, below) + '</button>';
}

/** The dot on the card's corner zoomed far out: the first list's symbol. */
export function alertDotHtml(marks: readonly AlertMark[]): string {
    if (marks.length === 0) return '';
    return `<span class="ua-dot" aria-hidden="true">${alertSymbolHtml(marks[0].symbol)}</span>`;
}

/** The symbols after a name in the Table (at most two and "+k"), with the lists' names for a screen reader. */
export function alertCellSymsHtml(id: string, marks: readonly AlertMark[]): string {
    if (marks.length === 0) return '';
    const syms = marks.slice(0, 2).map(m => alertSymbolHtml(m.symbol)).join('');
    const more = marks.length > 2 ? `<span class="ua-more">+${marks.length - 2}</span>` : '';
    return `<span class="ua-cellsyms" role="img" data-person-id="${esc(id)}" aria-label="${esc(strings.lists.alert.aria(alertNames(marks)))}">${syms}${more}</span>`;
}

/** The same after a house's number (spec 191 §6), a button that opens the panel; `tab` false: the Table's cell, reached by its keys. */
export function alertHouseSymsHtml(id: HouseId, marks: readonly AlertMark[], tab = true): string {
    if (marks.length === 0) return '';
    const syms = marks.slice(0, 2).map(m => alertSymbolHtml(m.symbol)).join('');
    const more = marks.length > 2 ? `<span class="ua-more">+${marks.length - 2}</span>` : '';
    return `<button type="button" class="ua-cellsyms" data-house-alert="${esc(id)}"${tab ? '' : ' tabindex="-1"'} aria-haspopup="dialog" aria-label="${esc(strings.lists.alert.aria(alertNames(marks)))}">${syms}${more}</button>`;
}

/** The Table column's text: "{name}: {person note}; …" (CSV and the cell). */
export function alertColumnText(marks: readonly AlertMark[]): string {
    return marks.map(m => (m.personNote ? `${m.name}: ${m.personNote.replace(/\s+/g, ' ')}` : m.name)).join('; ');
}

/** The tour's range (1221): every recommended list ('all') or one list by its id. */
export type AlertTourScope = 'all' | string;

/** A recommended list with its people in the list's order (the people shown in the tree). */
export interface AlertTourList {
    list: PersonList;
    people: readonly PersonId[];
}

/** A step of the tour of the recommended people (spec 189 §14, 1221 §1). */
export interface AlertTourStep {
    pid: PersonId;
    /** The list the step belongs to (its name and symbol at the top of the card). */
    list: PersonList;
    /** The other recommended lists the person is in (their symbols after "also"). */
    also: PersonList[];
    /** The person's notes: of the step's list first, then of the others. */
    notes: string[];
    /** The list's note on its first person. */
    listNote: string;
    /** The index of the step's list among the recommended lists (its part of the progress bar). */
    seg: number;
}

function personNoteOf(list: PersonList, pid: PersonId): string {
    return list.personNotes?.find(n => n.person === pid)?.note ?? '';
}

/**
 * The tour's steps for a range. 'all': the lists in their order, inside a
 * list its own order, a person once (at their first list, with the notes of
 * every list they are in). A list's id: that list's people in its order, each
 * with the other lists they are in; no list of that id: no steps.
 */
export function alertTourSteps(lists: readonly AlertTourList[], scope: AlertTourScope): AlertTourStep[] {
    if (scope !== 'all') {
        const k = lists.findIndex(l => l.list.id === scope);
        if (k < 0) return [];
        const { list, people } = lists[k];
        return people.map((pid, i) => {
            const others = lists.filter((l, j) => j !== k && l.people.includes(pid)).map(l => l.list);
            const notes = [list, ...others].map(l => personNoteOf(l, pid)).filter(Boolean);
            return { pid, list, also: others, notes, listNote: i === 0 ? list.alert?.note ?? '' : '', seg: k };
        });
    }
    const seen = new Map<PersonId, AlertTourStep>();
    const steps: AlertTourStep[] = [];
    lists.forEach(({ list, people }, k) => {
        people.forEach((pid, i) => {
            const note = personNoteOf(list, pid);
            const had = seen.get(pid);
            if (had) {
                had.also.push(list);
                if (note) had.notes.push(note);
                return;
            }
            const step: AlertTourStep = { pid, list, also: [], notes: note ? [note] : [], listNote: i === 0 ? list.alert?.note ?? '' : '', seg: k };
            seen.set(pid, step);
            steps.push(step);
        });
    });
    return steps;
}

/**
 * The tour's progress bar at step `i`: a part per list in the range (its
 * share of the steps) and how much of it is done (0–1; the step shown counts).
 */
export function alertTourProgress(steps: readonly AlertTourStep[], i: number): { n: number; done: number }[] {
    const parts: { seg: number; start: number; n: number }[] = [];
    steps.forEach((st, k) => {
        const last = parts[parts.length - 1];
        if (last && last.seg === st.seg) last.n++;
        else parts.push({ seg: st.seg, start: k, n: 1 });
    });
    return parts.map(p => ({ n: p.n, done: Math.max(0, Math.min(1, (i - p.start + 1) / p.n)) }));
}

/** A tour's saved place in a range (1221 §2): the person, the step's index, the range's steps then, when (ms). */
export interface AlertTourPlace {
    pid: PersonId;
    i: number;
    n: number;
    at: number;
}

/** The saved places by range ('all' or a list's id) out of the stored text; anything unreadable is left out. */
export function parseAlertTourPlaces(raw: string | null): Record<string, AlertTourPlace> {
    if (!raw) return {};
    let v: unknown;
    try { v = JSON.parse(raw); } catch { return {}; }
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Record<string, AlertTourPlace> = {};
    for (const [scope, p] of Object.entries(v as Record<string, unknown>)) {
        if (!p || typeof p !== 'object') continue;
        const { pid, i, n, at } = p as Record<string, unknown>;
        out[scope] = {
            pid: (typeof pid === 'string' ? pid : '') as PersonId,
            i: typeof i === 'number' ? i : NaN,
            n: typeof n === 'number' ? n : 0,
            at: typeof at === 'number' ? at : 0,
        };
    }
    return out;
}

/**
 * The step a saved place points to in the range's steps now: its person's
 * step; a person no longer there: its index (not past the end); neither: null.
 */
export function alertTourPlaceIndex(place: Pick<AlertTourPlace, 'pid' | 'i'> | undefined, steps: readonly AlertTourStep[]): number | null {
    if (!place || steps.length === 0) return null;
    const k = place.pid ? steps.findIndex(st => st.pid === place.pid) : -1;
    if (k >= 0) return k;
    if (!Number.isFinite(place.i) || place.i < 0) return null;
    return Math.min(Math.trunc(place.i), steps.length - 1);
}

/** The place worth offering ("Continue from N"): past the first person and before the last; else null. */
export function alertTourResumeIndex(place: Pick<AlertTourPlace, 'pid' | 'i'> | undefined, steps: readonly AlertTourStep[]): number | null {
    const k = alertTourPlaceIndex(place, steps);
    return k !== null && k >= 1 && k < steps.length - 1 ? k : null;
}
