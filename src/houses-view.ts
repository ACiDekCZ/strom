/**
 * The Houses window's list (spec 030 §1, K1.2), without the DOM: the search
 * (town, number, surname), the chip "With history only", the sort, the towns
 * with their counts, and what joining or telling houses apart writes into
 * StromData.houses. The houses themselves come from collectHouses.
 */

import type { HouseId, HouseUserData, PersonId, StromData } from './types.js';
import { compareHouses, houseIsStreet, houseKey, placeKey, sameHouseNumber } from './places.js';
import { foldSearch } from './history-manage.js';
import type { HouseNumber, TreeHouse } from './houses.js';
import { ancestorGenerations } from './lineage.js';
import type { ResearchLinesModel } from './ui/table-view/table-research.js';

/**
 * How the houses of a town are ordered: by number, the oldest first, the most people first, the research's most
 * recently done first ('researched': only with the research's houses).
 */
export type HousesSort = 'number' | 'oldest' | 'people' | 'researched';

export const HOUSES_SORTS: readonly HousesSort[] = ['number', 'oldest', 'people', 'researched'];

/**
 * The research's word on a house for the list: the day its history was done (ISO, '' without a date) when its
 * state is done, else null. Without it (no research with `house`) "Researched" and "Recently researched" do nothing.
 */
export type HouseDoneOf = (house: TreeHouse) => string | null;

/**
 * The research's count of a house's open hypotheses of the family of those off the tree (spec 145 T34,
 * `summary.family` of `GET /houses`; rejected and decided ones not counted): 0 none or not said. Without it (no
 * research with `house.family`, its list not read yet) "maybe family N" and the chip "With maybe family" do nothing.
 */
export type HouseFamilyOf = (house: TreeHouse) => number;

export function readHousesSort(v: unknown): HousesSort {
    return HOUSES_SORTS.includes(v as HousesSort) ? v as HousesSort : 'number';
}

// ==================== THE VIEW "SHOW" (spec 145 T31 §1) ====================

/**
 * Which houses the window shows (spec 145 T31 §1): the houses of the chosen person (the one in the tree's
 * centre) and their direct ancestors, those of the tree's home person (`home`, offered while another person is chosen,
 * 1221), the houses of one research line's people, or every house of the tree.
 */
export type HousesView = { kind: 'ancestors' } | { kind: 'home' } | { kind: 'line'; lineId: string } | { kind: 'all' };

/**
 * The people of a view, worked out once when the window opens (or its home person or the data change), never for
 * a drawing of the list: null for "All houses" and for "Ancestors' houses" without a home person.
 */
export type HousesViewSet = ReadonlySet<PersonId> | null;

/** The home person and their direct ancestors (both parents' sides, every generation; no partner of an ancestor). */
export function ancestorsViewSet(data: StromData, homeId: PersonId | null | undefined): Set<PersonId> | null {
    if (!homeId || !data.persons[homeId]) return null;
    return new Set<PersonId>([homeId, ...ancestorGenerations(data, homeId, 'both', 'all').flat()]);
}

/**
 * The people of a research line: those whose place in the research names the line, a side branch added to it
 * counted; a person who stands in it only as a partner is not (spec 145 T31 §1, CH3).
 */
export function lineViewSet(data: StromData, model: ResearchLinesModel, lineId: string): Set<PersonId> {
    const out = new Set<PersonId>();
    if (model.source === 'none') return out;
    const lineOf = (place: ReturnType<ResearchLinesModel['placesOf']>[number]): string | undefined =>
        place.role === 'line' ? place.line
            : place.role === 'branch' ? (model.branches.find(b => b.id === place.branch)?.line ?? place.line)
            : undefined;
    for (const p of Object.values(data.persons)) {
        if (!p.refn) continue;
        if (model.placesOf(p.refn).some(place => lineOf(place) === lineId)) out.add(p.id);
    }
    return out;
}

/** The people of a view (housesViewSet), for "All houses" null; `homeId` the person whose ancestors the view shows. */
export function housesViewSet(data: StromData, view: HousesView, homeId: PersonId | null | undefined,
    lines: () => ResearchLinesModel): HousesViewSet {
    if (view.kind === 'ancestors' || view.kind === 'home') return ancestorsViewSet(data, homeId);
    if (view.kind === 'line') return lineViewSet(data, lines(), view.lineId);
    return null;
}

/** A house is in the view when someone of its people (with a fact there) is of the view; every house for "All houses". */
export function houseInView(h: Pick<TreeHouse, 'personIds'>, view: HousesView, set: HousesViewSet): boolean {
    if (view.kind === 'all') return true;
    if (!set) return false;
    return h.personIds.some(id => set.has(id));
}

/** Two views are the same (the same line). */
export function sameHousesView(a: HousesView, b: HousesView): boolean {
    return a.kind === b.kind && (a.kind !== 'line' || a.lineId === (b as { lineId: string }).lineId);
}

export interface HousesFilter {
    /** The view "Show" (spec 145 T31 §1), as the window chose it; `inView` applies it. */
    view?: HousesView;
    /** A house of the view: applied before every other filter, the towns' counts follow it. */
    inView?: (h: TreeHouse) => boolean;
    query: string;
    onlyHistory: boolean;
    /** Only houses the research has done ("Researched"). */
    researched?: boolean;
    /** Only houses with open hypotheses of the family ("With maybe family", spec 145 T34). */
    family?: boolean;
    /** One town only (its placeKey), when opened from a town. */
    town?: string;
}

/** A town of the window: its houses with history (sorted), the others under "More houses", its counts. */
export interface HouseTownGroup {
    townKey: string;
    /** The town as the tree writes it most. */
    town: string;
    /** Houses with history (over the threshold) that pass the filter, sorted. */
    houses: TreeHouse[];
    /** Houses below the threshold that pass the filter, by number. */
    more: TreeHouse[];
    /** Every house of the town (before the filter). */
    total: number;
    /** Houses with history of the town (before the filter). */
    withHistory: number;
    /** Distinct house numbers of the town (every number of every house). */
    numbers: number;
    /** Distinct people with a fact at a house of the town. */
    persons: number;
}

export interface HousesListResult {
    groups: HouseTownGroup[];
    /** Houses shown (after the filter). */
    shown: number;
    /** Every house of the view (before the filter, within the town when one is chosen). */
    total: number;
    /** Every house of the tree regardless of the view (within the town when one is chosen): "· of 48". */
    totalTree: number;
    /** Towns with a house shown. */
    towns: number;
}

/**
 * The search text of a house: its town, numbers, name, surnames and the surnames of its people, and the research's
 * code of the house when known (`code`, "A0043").
 */
export function houseSearchText(house: TreeHouse, data?: StromData, code?: string): string {
    const parts = [house.ref.town, house.text, ...house.numbers.map(n => n.house), house.name ?? '', ...house.surnames, code ?? ''];
    if (data) {
        for (const id of house.personIds) {
            const p = data.persons[id];
            if (p?.lastName) parts.push(p.lastName);
            if (p?.marriedSurname) parts.push(p.marriedSurname);
        }
    }
    return foldSearch(parts.join(' \u0001 '));
}

/**
 * Does a house match the search: a number written any way ("16", "čp. 16")
 * is that house; otherwise every word of the query is in its town, numbers,
 * name or surnames (folded, without diacritics).
 */
export function houseMatches(house: TreeHouse, query: string, searchText?: string): boolean {
    const q = query.trim();
    if (!q) return true;
    if (/\d/.test(q)) {
        const key = houseKey(q);
        if (key && house.numbers.some(n => houseKey(n.house) === key)) return true;
    }
    const text = searchText ?? houseSearchText(house);
    return foldSearch(q).split(/\s+/).filter(Boolean).every(w => text.includes(w));
}

/**
 * The houses in the order of the sort (ties by number). 'researched': the houses done, the latest first (one
 * without a date after the dated ones), then the others by number.
 */
export function sortHouses(list: readonly TreeHouse[], sort: HousesSort, doneOf?: HouseDoneOf): TreeHouse[] {
    const byNumber = (a: TreeHouse, b: TreeHouse): number => compareHouses(a.text, b.text);
    const from = (h: TreeHouse): number => h.period?.from ?? Number.POSITIVE_INFINITY;
    const done = sort === 'researched' && doneOf ? new Map(list.map(h => [h.id, doneOf(h)])) : null;
    return [...list].sort((a, b) => {
        if (sort === 'oldest') return from(a) - from(b) || byNumber(a, b);
        if (sort === 'people') return b.persons - a.persons || byNumber(a, b);
        if (done) {
            const da = done.get(a.id) ?? null, db = done.get(b.id) ?? null;
            if ((da === null) !== (db === null)) return da === null ? 1 : -1;
            if (da !== null && db !== null && da !== db) return da < db ? 1 : -1;
        }
        return byNumber(a, b);
    });
}

const mostOf = (m: ReadonlyMap<string, number>): string =>
    [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? '';

/**
 * The window's towns: each with its houses with history (sorted) and the
 * others (by number), the counts of the whole town, towns by their number of
 * houses (most first), then by name. A town with nothing left after the
 * filter is left out. The view (`filter.inView`) goes first: a town's counts
 * and its "More houses" count only the houses of the view. `searchTexts` (by house id) saves building them again.
 */
export function houseTownGroups(houses: readonly TreeHouse[], filter: HousesFilter, sort: HousesSort,
    searchTexts?: ReadonlyMap<HouseId, string>, lang?: string, doneOf?: HouseDoneOf, familyOf?: HouseFamilyOf): HousesListResult {
    const researched = !!filter.researched && !!doneOf;
    const family = !!filter.family && !!familyOf;
    const town = filter.town ? placeKey(filter.town) : '';
    const byTown = new Map<string, TreeHouse[]>();
    let totalTree = 0;
    for (const h of houses) {
        if (town && h.townKey !== town) continue;
        totalTree++;
        if (filter.inView && !filter.inView(h)) continue;
        const list = byTown.get(h.townKey) ?? [];
        list.push(h);
        byTown.set(h.townKey, list);
    }
    const collator = new Intl.Collator(lang, { sensitivity: 'base', numeric: true });
    const groups: HouseTownGroup[] = [];
    let shown = 0;
    let total = 0;
    for (const [townKey, list] of byTown) {
        total += list.length;
        const names = new Map<string, number>();
        const numbers = new Set<string>();
        const persons = new Set<PersonId>();
        for (const h of list) {
            names.set(h.ref.town, (names.get(h.ref.town) ?? 0) + h.facts.length);
            for (const n of h.numbers) numbers.add(houseKey(n.house));
            for (const p of h.personIds) persons.add(p);
        }
        const passing = list.filter(h => (!filter.onlyHistory || h.overThreshold)
            && (!researched || doneOf!(h) !== null)
            && (!family || familyOf!(h) > 0)
            && houseMatches(h, filter.query, searchTexts?.get(h.id)));
        if (passing.length === 0) continue;
        shown += passing.length;
        groups.push({
            townKey,
            town: mostOf(names),
            houses: sortHouses(passing.filter(h => h.overThreshold), sort, doneOf),
            more: sortHouses(passing.filter(h => !h.overThreshold), sort === 'researched' ? sort : 'number', doneOf),
            total: list.length,
            withHistory: list.filter(h => h.overThreshold).length,
            numbers: numbers.size,
            persons: persons.size,
        });
    }
    groups.sort((a, b) => b.total - a.total || collator.compare(a.town, b.town) || (a.townKey < b.townKey ? -1 : 1));
    return { groups, shown, total, totalTree, towns: groups.length };
}

/**
 * The houses an action over the view takes (spec 145 T31 §2.1): those of the view (`filter.inView`) that pass the
 * chips ("With history", "Researched"), never the search (the text searched does not change what an action takes);
 * one town only with `townKey`. Reads only the houses given (the window's own), nothing collected.
 */
export function housesActionScope(houses: readonly TreeHouse[], filter: Pick<HousesFilter, 'inView' | 'onlyHistory' | 'researched' | 'family'>,
    doneOf?: HouseDoneOf | null, townKey?: string, familyOf?: HouseFamilyOf | null): TreeHouse[] {
    const researched = !!filter.researched && !!doneOf;
    const family = !!filter.family && !!familyOf;
    return houses.filter(h => (!townKey || h.townKey === townKey)
        && (!filter.inView || filter.inView(h))
        && (!filter.onlyHistory || h.overThreshold)
        && (!researched || doneOf!(h) !== null)
        && (!family || familyOf!(h) > 0));
}

/**
 * A scope of an action split by the threshold (spec 145 T31 §2.1, CH5): `main` what it takes (the houses over the
 * threshold; when there are none, the ones below it), `extra` the houses below the threshold it takes only when asked
 * ("Houses below the threshold too").
 */
export function housesByThreshold(list: readonly TreeHouse[]): { main: TreeHouse[]; extra: TreeHouse[] } {
    const over = list.filter(h => h.overThreshold);
    const below = list.filter(h => !h.overThreshold);
    return over.length ? { main: over, extra: below } : { main: below, extra: [] };
}

/** The number a house goes by now (its own, the last of its numbers in time when they are dated). */
export function houseCurrentNumber(house: Pick<TreeHouse, 'text'>): string {
    return house.text;
}

/**
 * The house's other numbers, oldest first, as "formerly" shows them: the
 * number alone ("9" of "čp. 9"), a street with its number whole. Its own
 * number and repeats are left out.
 */
export function houseFormerNumbers(house: Pick<TreeHouse, 'text'>, numbers: readonly HouseNumber[]): string[] {
    const own = houseKey(house.text);
    const seen = new Set<string>([own]);
    const out: string[] = [];
    for (const n of numbers) {
        const key = houseKey(n.house);
        if (seen.has(key)) continue;
        seen.add(key);
        // Today's number written without its street ("2" of "Jalovcová 2") is no former one (145 T11).
        if (sameHouseNumber(n.house, house.text)) continue;
        out.push(houseIsStreet(n.house) ? n.house.trim() : key);
    }
    return out;
}

// ==================== JOINED / TOLD APART (StromData.houses) ====================

type HouseChanges = Record<HouseId, HouseUserData | undefined>;

const without = (list: readonly HouseId[] | undefined, ids: ReadonlySet<HouseId>): HouseId[] | undefined => {
    const next = (list ?? []).filter(x => !ids.has(x));
    return next.length ? next : undefined;
};

function entry(base: HouseUserData | undefined, patch: Partial<HouseUserData>): HouseUserData | undefined {
    const next: HouseUserData = { ...(base ?? {}), ...patch };
    for (const k of Object.keys(next) as (keyof HouseUserData)[]) if (next[k] === undefined) delete next[k];
    return Object.keys(next).length ? next : undefined;
}

/**
 * "Merge with another house…": the house `other` (with whatever was joined
 * into it) becomes a former number of `into`. A word that told the two apart
 * goes (on both sides). The portrait stays with `into`; one only `other` has
 * moves over with its source, photo and view from above (spec 145 T14 §5, T28). Returns the changed
 * entries only.
 */
export function mergeHouseChanges(user: Readonly<Record<HouseId, HouseUserData>> | undefined, into: HouseId, other: HouseId): HouseChanges {
    if (into === other) return {};
    const out: HouseChanges = {};
    const here = user?.[into];
    const there = user?.[other];
    const merged = [...new Set([...(here?.merged ?? []), other])];
    const movePortrait = !here?.portrait && !!there?.portrait;
    const portrait: Partial<HouseUserData> = movePortrait
        ? { portrait: there!.portrait, portraitSource: there!.portraitSource, photo: there!.photo,
            topView: there!.topView, topViewSource: there!.topViewSource, portraitOff: undefined } : {};
    out[into] = entry(here, { merged, split: without(here?.split, new Set([other])), ...portrait });
    const thereSplit = there?.split?.includes(into) ? { split: without(there.split, new Set([into])) } : {};
    const thereGone: Partial<HouseUserData> = movePortrait
        ? { portrait: undefined, portraitSource: undefined, photo: undefined, topView: undefined, topViewSource: undefined } : {};
    if (Object.keys(thereSplit).length || movePortrait) out[other] = entry(there, { ...thereSplit, ...thereGone });
    return out;
}

/**
 * "It is a different house…": the number `member` leaves the house `house`
 * (whose numbers are `group`, the ids joined into it) and stays apart from
 * it: no entry joins it any more, it joins none of the group, and the house
 * keeps the word in `split` (a proposal of the research to join them again
 * is refused too). A number the research only proposes (not a house of the
 * tree) just gets the word. Returns the changed entries only.
 */
export function splitHouseChanges(user: Readonly<Record<HouseId, HouseUserData>> | undefined, house: HouseId, member: HouseId,
    group: readonly HouseId[] = []): HouseChanges {
    if (house === member) return {};
    const out: HouseChanges = {};
    const gone = new Set([member]);
    for (const [id, e] of Object.entries(user ?? {})) {
        if (id === member || id === house || !e.merged?.includes(member)) continue;
        out[id] = entry(e, { merged: without(e.merged, gone) });
    }
    const own = user?.[member];
    const ofGroup = new Set<HouseId>([house, ...group]);
    if (own?.merged?.some(x => ofGroup.has(x))) out[member] = entry(own, { merged: without(own.merged, ofGroup) });
    const here = user?.[house];
    out[house] = entry(here, { merged: without(here?.merged, gone), split: [...new Set([...(here?.split ?? []), member])] });
    return out;
}

/** The ids of the tree's houses that make up a house (its own and those joined into it), from its numbers. */
export function houseGroupIds(house: Pick<TreeHouse, 'id' | 'townKey' | 'numbers'>): HouseId[] {
    const ids = new Set<HouseId>([house.id]);
    for (const n of house.numbers) if (n.source !== 'research') ids.add(`${house.townKey}|${houseKey(n.house)}`);
    return [...ids];
}
