/**
 * The houses of a person (spec 030 §12): which house of the tree an event's
 * address is, and the houses a person had facts at with the person's years
 * there. Read on the tree an output shows (a protected copy for a file), so
 * nothing of a protected person comes in. Pure.
 */

import { collectHousesSteps, findHouse, houseContextSteps, houseOfFact, type HouseContext, type TreeHouse } from './houses.js';
import { forEachPlaceFact } from './places.js';
import { runToEnd } from './steps.js';
import type { HouseId, PersonId, StromData } from './types.js';

/** A person's house on the person page: the town, the house as the tree writes it, the person's years there. */
export interface PersonHouse {
    id: HouseId;
    town: string;
    text: string;
    from?: number;
    to?: number;
}

/** The tree's houses and the house of each place + address the tree writes. */
export interface TreeHouseIndex {
    houses: readonly TreeHouse[];
    byAddress: Map<string, HouseId>;
}

const addressKey = (place: string, address: string): string => `${place.trim()}\u0000${address.trim()}`;

/** The houses of a tree and the house of every address its facts write (once per tree; `read`: its houses worked out already). */
export function treeHouseIndex(data: StromData, read?: { houses: readonly TreeHouse[]; context: () => HouseContext }): TreeHouseIndex {
    return runToEnd(treeHouseIndexSteps(data, read));
}

/** treeHouseIndex in steps (src/steps.ts), the same index. */
export function* treeHouseIndexSteps(data: StromData, read?: { houses: readonly TreeHouse[]; context: () => HouseContext }): Generator<void, TreeHouseIndex, void> {
    const houses = read?.houses ?? (yield* collectHousesSteps(data));
    const byAddress = new Map<string, HouseId>();
    if (!houses.length) return { houses, byAddress };
    const ctx = read?.context() ?? (yield* houseContextSteps(data));
    yield;
    // The house is the place's and the address's alone (houseOfFact): each pair is looked up once.
    const pairs = new Map<string, { place: string; house: string }>();
    forEachPlaceFact(data, fact => {
        const place = fact.place?.trim();
        const house = fact.house?.trim();
        if (!place || !house) return;
        const key = addressKey(place, house);
        if (!pairs.has(key)) pairs.set(key, { place, house });
    });
    let done = 0;
    for (const [key, pair] of pairs) {
        const ref = houseOfFact(pair, ctx);
        const house = ref ? findHouse(data, ref.town, ref.house, houses) : null;
        if (house) byAddress.set(key, house.id);
        if (++done % 100 === 0) yield;
    }
    return { houses, byAddress };
}

/** The house an event's place and address are (null: no house of the tree). */
export function houseOfAddress(index: TreeHouseIndex, place: string | undefined, address: string | undefined): HouseId | null {
    if (!place?.trim() || !address?.trim()) return null;
    return index.byAddress.get(addressKey(place, address)) ?? null;
}

/** The houses a person had facts at, by the person's first year there (undated last). */
export function personHouses(index: TreeHouseIndex, personId: PersonId): PersonHouse[] {
    const out: PersonHouse[] = [];
    for (const h of index.houses) {
        if (!h.personIds.includes(personId)) continue;
        const years = h.facts.filter(f => f.personId === personId && f.year !== undefined).map(f => f.year!);
        out.push({
            id: h.id, town: h.ref.town, text: h.text,
            ...(years.length ? { from: Math.min(...years), to: Math.max(...years) } : {}),
        });
    }
    return out.sort((a, b) => (a.from ?? Number.POSITIVE_INFINITY) - (b.from ?? Number.POSITIVE_INFINITY)
        || a.town.localeCompare(b.town) || a.text.localeCompare(b.text));
}

/**
 * The house a person lived in last (the person editor's header, 1 Dec 2026): the latest year of the person's facts
 * there; undated houses only when none is dated (then the first). null: no house.
 */
export function lastPersonHouse(list: readonly PersonHouse[]): PersonHouse | null {
    let best: PersonHouse | null = null;
    for (const h of list) {
        if (!best) { best = h; continue; }
        if (h.to !== undefined && (best.to === undefined || h.to > best.to)) best = h;
    }
    return best;
}
