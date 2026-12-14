/**
 * "Look up house portrait" / "Look up portraits" (spec 145 T17): the request carries a house's point only when a
 * person pinned it (data.houses[…].location). A point the research gave, of any certainty, is not sent back: the
 * research would take it for a person's pin and skip its location task. The house's page still shows the
 * research's point. Invented data (Bělokamen).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { DataManager } from '../data.js';
import { housePortraitMethods } from '../ui/house-portrait-ui.js';
import { houseShownPoint } from '../house-page.js';
import type { HouseResearch, HouseCertainty } from '../house-bridge.js';
import type { TreeHouse } from '../houses.js';
import type { HouseId, StromData } from '../types.js';

const house = (n: number): TreeHouse => ({ id: `belokamen|${n}` as HouseId, townKey: 'belokamen', text: `čp. ${n}` } as unknown as TreeHouse);

const research = (n: number, certainty?: HouseCertainty): HouseResearch => ({
    id: `A${n}`, key: `belokamen|${n}` as HouseId, house: `čp. ${n}`,
    location: { lat: 49.5 + n / 100, lon: 15.1, confirmed: null, sources: [], ...(certainty ? { certainty } : {}) },
} as unknown as HouseResearch);

function refsFor(houses: TreeHouse[], data: Partial<StromData>, researches: Record<string, HouseResearch | null>) {
    vi.spyOn(DataManager, 'getData').mockReturnValue(data as StromData);
    const self = {
        housePageResearch: (h: TreeHouse) => researches[h.id] ?? null,
        houseResearchRead: () => null,
        houseResearchRow: () => null,
        houseRequestKey: (h: TreeHouse) => h.id,
    };
    return housePortraitMethods.houseTaskRefs.call(self as never, houses);
}

afterEach(() => vi.restoreAllMocks());

describe('houseTaskRefs: the portrait request carries a person’s pin only', () => {
    it('a house with a person’s pin: the pin is sent (also when the research has a point of its own)', () => {
        const data = { houses: { ['belokamen|16' as HouseId]: { location: { lat: 49.61, lng: 15.22, how: 'manual' } } } } as Partial<StromData>;
        const r = refsFor([house(16)], data, { 'belokamen|16': research(16, 'high') });
        expect(r).toEqual({ refs: ['A16'], points: { A16: { lat: 49.61, lon: 15.22 } } });
    });

    it.each<[string, HouseCertainty | undefined]>([
        ['high', 'high'], ['medium', 'medium'], ['probable', 'probable'], ['a guess', 'guess'], ['no certainty given', undefined],
    ])('a research’s point with certainty %s: not sent', (_label, certainty) => {
        const r = refsFor([house(4)], {}, { 'belokamen|4': research(4, certainty) });
        expect(r).toEqual({ refs: ['A4'], points: {} });
    });

    it('a house without a point: the reference alone', () => {
        const r = refsFor([house(9)], {}, { 'belokamen|9': null });
        expect(r).toEqual({ refs: ['belokamen|9'], points: {} });
    });

    it('"Look up portraits" for a town: house by house, a person’s pins only', () => {
        const data = { houses: { ['belokamen|16' as HouseId]: { location: { lat: 49.61, lng: 15.22, how: 'confirmed' } } } } as Partial<StromData>;
        const r = refsFor([house(16), house(4), house(7), house(9)], data, {
            'belokamen|16': research(16, 'guess'), 'belokamen|4': research(4, 'high'), 'belokamen|7': research(7, 'guess'), 'belokamen|9': null,
        });
        expect(r).toEqual({ refs: ['A16', 'A4', 'A7', 'belokamen|9'], points: { A16: { lat: 49.61, lon: 15.22 } } });
    });

    it('the house’s page still shows the research’s point', () => {
        expect(houseShownPoint({} as StromData, house(4), research(4, 'guess'))).toEqual({ lat: 49.54, lng: 15.1 });
        const data = { houses: { ['belokamen|4' as HouseId]: { location: { lat: 49.7, lng: 15.3, how: 'manual' } } } } as unknown as StromData;
        expect(houseShownPoint(data, house(4), research(4, 'high'))).toEqual({ lat: 49.7, lng: 15.3 });
    });
});
