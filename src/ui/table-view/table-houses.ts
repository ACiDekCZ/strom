/**
 * The Table's House column (spec 030 §15): a person's birth house, an event's
 * house — the tree's house a fact's place and address name (as the Houses
 * window collects them). The cell names the house ("Bělokamen čp. 16") and
 * leads to its page; a fact written with an older number of the house says it
 * faint in brackets ("(9)"). Sorted by town, then by number.
 */

import type { PersonId, StromData } from '../../types.js';
import { collectHouses, findHouse, houseContext, type HouseContext, houseLabel, houseOfFact, houseTitle, livedAtHouse, type TreeHouse } from '../../houses.js';
import { houseFormerNumbers } from '../../houses-view.js';
import { houseKey } from '../../places.js';
import type { CellValue } from './table-model.js';

/** A fact's house: the tree's house, its place in the town-and-number order, the older number the fact names. */
export interface TableHouse {
    house: TreeHouse;
    rank: number;
    old?: string;
}

export interface TableHouses {
    /** The house of a fact's place and address (null: none with a number, or not a house of the tree). */
    of(place: string | undefined, address: string | undefined): TableHouse | null;
    /** Whether the tree has a house (spec 145 T9: the Marriage house column and the house chips only then). */
    any(): boolean;
    /** Every house of the tree, by town and number (the rows of the Houses table, spec 198). */
    all(): readonly TreeHouse[];
    /** A house's place in that order. */
    rank(id: string): number;
    /** The people who lived in a house (`livedAtHouse`), in any and in one with history (spec 145 T9 §5 chips). */
    lived(): { any: ReadonlySet<PersonId>; history: ReadonlySet<PersonId> };
}

/** Where a tree's houses come from (tree-held.ts holds the open tree's; the data layer stands on this file, so it is handed in). */
export interface HousesHeld {
    houses(data: StromData): readonly TreeHouse[];
    context(data: StromData): HouseContext;
}

/** The tree's houses for one model: read at the first fact asked about. */
export function tableHouses(data: StromData, held: HousesHeld = { houses: collectHouses, context: houseContext }): TableHouses {
    let all: { houses: readonly TreeHouse[]; rank: Map<string, number>; ctx: HouseContext } | null = null;
    let lived: { any: Set<PersonId>; history: Set<PersonId> } | null = null;
    const read = () => {
        if (!all) {
            const houses = held.houses(data);
            all = { houses, rank: new Map(houses.map((h, i) => [h.id, i])), ctx: held.context(data) };
        }
        return all;
    };
    return {
        any: () => read().houses.length > 0,
        all: () => read().houses,
        rank: id => read().rank.get(id) ?? Number.MAX_SAFE_INTEGER,
        lived() {
            if (!lived) {
                lived = { any: new Set(), history: new Set() };
                for (const h of read().houses) {
                    for (const id of livedAtHouse(h)) {
                        lived.any.add(id);
                        if (h.overThreshold) lived.history.add(id);
                    }
                }
            }
            return lived;
        },
        of(place, address) {
            if (!place?.trim()) return null;
            const all = read();
            const ref = houseOfFact({ place, ...(address?.trim() ? { house: address } : {}) }, all.ctx);
            const house = ref ? findHouse(data, ref.town, ref.house, all.houses) : null;
            if (!ref || !house) return null;
            const said = houseKey(ref.house);
            return { house, rank: all.rank.get(house.id) ?? Number.MAX_SAFE_INTEGER, ...(said !== houseKey(house.text) ? { old: said } : {}) };
        },
    };
}

const NONE: CellValue = { text: '', sortKey: null, empty: true, na: false, subst: null, computed: true, approx: false, uncertain: false };

/** The house number of a row of the Houses table: a link to its page, its older numbers faint; sorted in the houses' order. */
export function houseNumberCell(house: TreeHouse, rank: number): CellValue {
    const title = houseLabel(house.text);
    const old = houseFormerNumbers(house, house.numbers).join(', ');
    const text = old ? `${title} (${old})` : title;
    return {
        ...NONE, computed: false,
        text,
        // The column is narrow: a text it may cut is whole in the tooltip (the grid's own rule starts at 25 characters).
        ...(text.length > 14 ? { title: text } : {}),
        sortKey: rank,
        empty: false,
        house: { id: house.id, title, ...(old ? { old } : {}) },
    };
}

/** The House cell: the house's title (with the older number) as a link to its page, sorted by town and number. */
export function houseCell(found: TableHouse | null): CellValue {
    if (!found) return NONE;
    const title = houseTitle(found.house);
    return {
        ...NONE,
        text: found.old ? `${title} (${found.old})` : title,
        sortKey: found.rank,
        empty: false,
        house: { id: found.house.id, title, ...(found.old ? { old: found.old } : {}) },
    };
}
