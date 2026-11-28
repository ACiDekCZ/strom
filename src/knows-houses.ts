/**
 * The houses in "What the research knows" (spec 145 T9 §7): one row per house
 * of the tree the research has a record of (a row of `GET /houses` with its
 * `id`), with what the research knows of it: its holders, its residents and,
 * from a research that says so (`summary.look`), that its look is known. A
 * house the research knows nothing of (every count 0 and no look) has no row.
 * In the tree's order of houses (town, then number).
 */

import { houseTitle, type TreeHouse } from './houses.js';
import { houseKey } from './places.js';
import type { HouseListRow } from './house-bridge.js';
import type { KnowsSearchRow } from './knows-search.js';
import { strings } from './strings.js';

/** A house's row of the section, as searched (KnowsSearchRow) and as drawn. */
export interface KnowsHouseRow extends KnowsSearchRow {
    /** `x:{houseId}`. */
    key: string;
    house: true;
    /** The tree's house. */
    houseId: TreeHouse['id'];
    /** "Bělokamen čp. 16" as shown. */
    title: string;
    holders: number;
    residents: number;
    /** The research says its look is known (an older research without `summary.look`: false). */
    look: boolean;
    /** What the research does not know of it (0: no "Not known: N ›"). */
    unknown: number;
}

/** The research knows something of the house: a count above 0 or its look. */
export function houseKnowsSomething(row: Pick<HouseListRow, 'summary'>): boolean {
    const s = row.summary;
    if (!s) return false;
    return s.look === true || [s.events, s.holders, s.residents, s.unknown, s.materials, s.passed].some(n => (n ?? 0) > 0);
}

/**
 * The rows of the tree's houses the research knows (`rowOf`: its row of `GET /houses`, or null). A research row
 * reached by two houses of the tree counts once.
 */
export function knowsHouseRows(houses: readonly TreeHouse[], rowOf: (h: TreeHouse) => HouseListRow | null): KnowsHouseRow[] {
    const out: KnowsHouseRow[] = [];
    const seen = new Set<string>();
    for (const h of houses) {
        const r = rowOf(h);
        if (!r?.id || seen.has(r.id) || !houseKnowsSomething(r)) continue;
        seen.add(r.id);
        const town = h.ref.town;
        // Its older numbers (the tree's, those joined by hand and the research's), each once, not the one shown.
        const shown = houseKey(h.text);
        const numbers = new Set<string>();
        for (const n of [...h.numbers.map(x => x.house), ...(r.numbers ?? []).map(x => x.number)]) {
            if (n && houseKey(n) !== shown) numbers.add(n);
        }
        out.push({
            key: `x:${h.id}`, house: true, conflict: false,
            name: `${town} ${h.text}`, personRef: null,
            words: [...numbers, ...(h.name ? [h.name] : [])],
            houseId: h.id, title: houseTitle(h),
            holders: r.summary.holders ?? 0, residents: r.summary.residents ?? 0,
            look: r.summary.look === true, unknown: r.summary.unknown ?? 0,
        });
    }
    return out;
}

/** The parts of a house's row after its title ("4 holders", "7 residents", "look known"); a part with 0 left out. */
export function knowsHouseParts(r: Pick<KnowsHouseRow, 'holders' | 'residents' | 'look'>): string[] {
    const L = strings.live;
    return [
        ...(r.holders > 0 ? [L.knowsHouseHolders(r.holders)] : []),
        ...(r.residents > 0 ? [L.knowsHouseResidents(r.residents)] : []),
        ...(r.look ? [L.knowsHouseLook] : []),
    ];
}
