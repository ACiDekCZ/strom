/**
 * The search finds houses (spec 030 §15): the group "Houses" above the people
 * of the toolbar's search lists the tree's houses whose title, name, number
 * (an older one of a joined house too) or "town number" holds the query; a
 * person found by a house number on a fact leads to that house ("House ›").
 */

import type { StromData } from './types.js';
import { collectHousesSteps, findHouse, houseContextSteps, houseOfFact, houseTitle, type HouseContext, type TreeHouse } from './houses.js';
import { normalizeSearchText as normalizeName } from './name-search.js';
import { houseKey } from './places.js';
import { runToEnd } from './steps.js';
import { runInParts } from './ui/in-parts.js';
import type { DetailMatch } from './search-filter.js';

/** How many houses the group shows. */
export const SEARCH_HOUSES_MAX = 5;

/** The tree's houses for a search, read once per data revision. */
export interface SearchHouses {
    houses: TreeHouse[];
    ctx: HouseContext;
}

let cached: { data: StromData; rev: number; value: SearchHouses } | null = null;
let offered: { data: StromData; value: SearchHouses } | null = null;

/** The houses of `data` at content revision `rev` (DataManager.getContentRevision; read again after a change). */
export function searchHousesOf(data: StromData, rev: number): SearchHouses {
    if (cached && cached.data === data && cached.rev === rev) return cached.value;
    const value = offered?.data === data ? offered.value : runToEnd(searchHousesSteps(data));
    cached = { data, rev, value };
    return value;
}

/** Whether they are read already (searchHousesOf answers at once). */
export function searchHousesKnown(data: StromData, rev: number): boolean {
    return offered?.data === data || (!!cached && cached.data === data && cached.rev === rev);
}

let warming: { data: StromData; rev: number; done: Promise<void> } | null = null;

/** Read them in short tasks before a search asks for them, one reading at a time; resolves when they are there. */
export function warmSearchHouses(data: StromData, rev: number): Promise<void> {
    if (searchHousesKnown(data, rev)) return Promise.resolve();
    if (warming?.data === data && warming.rev === rev) return warming.done;
    const pause = (): Promise<void> => new Promise(r => setTimeout(r, 0));
    const mine = { data, rev, done: Promise.resolve() };
    warming = mine;
    // Never in the task that asked: a character typed is answered first.
    mine.done = pause()
        .then(() => runInParts(searchHousesSteps(data), { sliceMs: 8, pause }))
        .then(value => { cached = { data, rev, value }; })
        .finally(() => { if (warming === mine) warming = null; });
    return mine.done;
}

/** The houses of `data` in steps (src/steps.ts), of a tree about to be the open one. */
export function* searchHousesSteps(data: StromData): Generator<void, SearchHouses, void> {
    const houses = yield* collectHousesSteps(data);
    yield;
    return { houses, ctx: yield* houseContextSteps(data) };
}

/**
 * The houses of a tree about to be the open one, worked out before it is (null: none any more). Taken by the first
 * reader of that very tree (searchHousesOf); the caller takes them away once the tree is open, before any edit of it.
 */
export function offerSearchHouses(next: { data: StromData; value: SearchHouses } | null): void {
    offered = next;
}

/** The words a house is found by: its title, name, numbers and "town number" forms. */
function houseWords(h: TreeHouse): string[] {
    const town = h.ref.town;
    // "Bělokamen čp. 16" and "Bělokamen 16" (the number without its "čp.").
    const words = [houseTitle(h), `${town} ${h.text}`, `${town} ${houseKey(h.text)}`];
    if (h.name) words.push(h.name);
    for (const n of h.numbers) words.push(n.house, `${town} ${n.house}`, `${town} ${houseKey(n.house)}`);
    return words.map(w => normalizeName(w));
}

/**
 * The houses a query finds (normalized as the people's search does, at least
 * three letters), in the tree's order (town, then number), at most `max`.
 */
export function findHousesByQuery(houses: readonly TreeHouse[], query: string, max = SEARCH_HOUSES_MAX): TreeHouse[] {
    const q = normalizeName(query.trim());
    if (q.length < 3) return [];
    const out: TreeHouse[] = [];
    for (const h of houses) {
        if (out.length >= max) break;
        if (h.persons && houseWords(h).some(w => w.includes(q))) out.push(h);
    }
    return out;
}

/** The house a person's found-by line names (a house number on a fact), or null (a cause, a note…). */
export function houseOfDetailMatch(data: StromData, m: DetailMatch, s: SearchHouses): TreeHouse | null {
    if (!m.place?.trim()) return null;
    const ref = houseOfFact({ place: m.place, house: m.value }, s.ctx);
    return ref ? findHouse(data, ref.town, ref.house, s.houses) : null;
}
