/**
 * The Family houses layer of the Map tab (spec 030 §9): which houses get a
 * point of their own and where, the switch, the bubble's summary, and the
 * town point's "⌂ N" counting only the houses without a point.
 */
import { describe, expect, it } from 'vitest';
import type { HouseUserData, PersonId, PlaceGeo, StromData } from '../types.js';
import type { HouseResearch } from '../house-bridge.js';
import { collectHouses, type TreeHouse } from '../houses.js';
import { MAX_ZOOM, pointInViewport } from '../map.js';
import { collectPlaces, groupTownPoints, placeKey, type MappedPlaceInput, type TownPoint } from '../places.js';
import {
    HOUSE_TOWN_GAP_PX, housesApartFromTowns, housesWithPoint, mapHouseLocation, mapHousePoints, mapHouseSummary, mapHousesSwitch,
    TOWN_HOUSE_ZOOM, townHousesOnMap, townHousesView, townsWithHousePoint,
} from '../map-houses.js';
import { HOUSE_ID, OLD_HOUSE_ID, houseResearch, houseTree } from './helpers/house-book-fixture.js';

const P = (id: string) => id as PersonId;

describe('mapHouseLocation', () => {
    it('takes the point a person placed or confirmed, else the research’s, else none', () => {
        const data = houseTree();
        const research = houseResearch();
        expect(mapHouseLocation({ id: HOUSE_ID }, data.houses, research)).toEqual({ lat: 49.5, lon: 15.2, how: 'manual' });
        expect(mapHouseLocation({ id: OLD_HOUSE_ID }, data.houses, null)).toEqual({ lat: 49.6, lon: 15.3, how: 'confirmed' });
        expect(mapHouseLocation({ id: HOUSE_ID }, undefined, research)).toEqual({ lat: 49.51, lon: 15.21, how: 'research' });
        // Without the bridge (no result) only the person's point.
        expect(mapHouseLocation({ id: HOUSE_ID }, undefined, null)).toBeNull();
        // A broken point is no point.
        const broken = { ...research, location: { ...research.location!, lat: Number.NaN } } as HouseResearch;
        expect(mapHouseLocation({ id: HOUSE_ID }, {}, broken)).toBeNull();
    });
});

describe('mapHousePoints', () => {
    it('draws the houses with a point, numbered without "čp.", narrowed to the map’s people', () => {
        const data = houseTree();
        const houses = collectHouses(data);
        const all = mapHousePoints(houses, data.houses, () => null);
        expect(all.map(p => [p.id, p.label, p.how])).toEqual([
            [HOUSE_ID, '16', 'manual'],
            [OLD_HOUSE_ID, '3', 'confirmed'],
        ]);
        // Only Drahobud and Radegunda were at Mlýnkovice čp. 3.
        const scoped = mapHousePoints(houses, data.houses, () => null, new Set([P('drahobud')]));
        expect(scoped.map(p => p.id)).toEqual([OLD_HOUSE_ID]);
        expect(mapHousePoints(houses, data.houses, () => null, new Set([P('nobody')]))).toEqual([]);
    });

    it('takes the research’s point of a house without one of the person', () => {
        const data = houseTree();
        delete data.houses![HOUSE_ID].location;
        const houses = collectHouses(data);
        const research = houseResearch();
        const points = mapHousePoints(houses, data.houses, h => h.id === HOUSE_ID ? research : null);
        expect(points.find(p => p.id === HOUSE_ID)).toMatchObject({ lat: 49.51, lon: 15.21, how: 'research' });
        // Nothing read yet: only the confirmed house.
        expect(mapHousePoints(houses, data.houses, () => null).map(p => p.id)).toEqual([OLD_HOUSE_ID]);
    });

    it('lists a house’s joined numbers among the ids with a point', () => {
        const data = houseTree();
        data.persons[P('hostivit')].deathAddress = 'čp. 9';
        data.houses![HOUSE_ID].merged = ['belokamen|9'];
        const points = mapHousePoints(collectHouses(data), data.houses, () => null);
        expect(points.map(p => p.id)).toEqual([HOUSE_ID, OLD_HOUSE_ID]);
        expect([...housesWithPoint(points)].sort()).toEqual(['belokamen|9', HOUSE_ID, OLD_HOUSE_ID].sort());
    });
});

describe('mapHousesSwitch', () => {
    it('is shown only with a house point, on by default and as last switched', () => {
        expect(mapHousesSwitch(false, null)).toEqual({ shown: false, on: false });
        expect(mapHousesSwitch(false, true)).toEqual({ shown: false, on: false });
        expect(mapHousesSwitch(true, null)).toEqual({ shown: true, on: true });
        expect(mapHousesSwitch(true, true)).toEqual({ shown: true, on: true });
        expect(mapHousesSwitch(true, false)).toEqual({ shown: true, on: false });
    });
});

describe('mapHouseSummary', () => {
    it('joins the years, the surnames and the people', () => {
        const persons = (n: number) => `${n} people`;
        expect(mapHouseSummary({ period: { from: 1781, to: 1934 }, surnames: ['Prouzal', 'Kvitelka', 'Prouzal'], persons: 23 }, persons))
            .toBe('1781–1934 · Prouzal → Kvitelka → Prouzal · 23 people');
        expect(mapHouseSummary({ period: { from: 1900, to: 1900 }, surnames: [], persons: 1 }, persons)).toBe('1900 · 1 people');
        expect(mapHouseSummary({ surnames: [], persons: 0 }, persons)).toBe('');
    });
});

describe('groupTownPoints with houses drawn on their own', () => {
    const mapped = (data: StromData): MappedPlaceInput[] =>
        [...collectPlaces(data)].filter(([k]) => data.places?.[k]).map(([key, usage]) => ({ key, usage, geo: data.places![key] }));

    it('counts in the town’s tag only the houses without a point of their own', () => {
        const data = houseTree();
        // A second and a third house of Bělokamen, none with a point.
        data.persons[P('hostivit')].deathAddress = 'čp. 4';
        data.persons[P('lubor')].deathAddress = 'čp. 31';
        const exact: PlaceGeo = { lat: 49.5, lon: 15.2 };
        data.places = { [placeKey('Bělokamen')]: exact };
        const town = (withPoint?: ReadonlySet<string>) =>
            groupTownPoints(mapped(data), undefined, withPoint).find(p => p.type === 'town') as TownPoint;
        const plain = town();
        expect(plain.houses.map(h => h.house)).toEqual(['čp. 4', 'čp. 16', 'čp. 31']);
        expect(plain.houseCount).toBe(3);
        expect(plain.housesHere).toBe(3);
        const drawn = town(new Set([HOUSE_ID]));
        expect(drawn.houseCount).toBe(3);
        expect(drawn.housesHere).toBe(2);
        // A house of another town with a point changes nothing here.
        expect(town(new Set([OLD_HOUSE_ID])).housesHere).toBe(3);
    });
});

describe('housesApartFromTowns', () => {
    const town: PlaceGeo = { lat: 49.5, lon: 15.2 };
    // About 330 m north of the town's point.
    const near = { id: 'a', townKey: 'belokamen', lat: 49.503, lon: 15.2 };
    const towns = new Map([['belokamen', town]]);

    it('keeps a house over its town\'s point in the town at a town\'s zoom, draws it once zoomed in', () => {
        // Zoom 11 (the map of one town): ~7 px from the town's dot, under it.
        expect(housesApartFromTowns([near], towns, 11)).toEqual([]);
        // Zoom 14: ~55 px apart, its own pill.
        expect(housesApartFromTowns([near], towns, 14)).toEqual([near]);
    });

    it('measures the gap in screen pixels: under it the house stays in the town', () => {
        // Zoom 13: ~27 px apart, the pill (24 px) would still touch the town's dot (26 px).
        expect(HOUSE_TOWN_GAP_PX).toBeGreaterThanOrEqual(26);
        expect(housesApartFromTowns([near], towns, 13)).toEqual([]);
        expect(housesApartFromTowns([near], towns, 13, 26)).toEqual([near]);
    });

    it('a house whose town is not on the map keeps its pill', () => {
        expect(housesApartFromTowns([{ ...near, townKey: 'zalesi' }], towns, 5)).toHaveLength(1);
    });
});

describe('the houses of a town on the map (spec 145 T13)', () => {
    const house = (id: string, town: string, n: string): TreeHouse =>
        ({ id: `${town}|${n}`, townKey: town, text: `čp. ${n}`, ref: { town: id, house: `čp. ${n}` }, personIds: [], numbers: [] }) as unknown as TreeHouse;
    const houses = [house('Bělokamen', 'belokamen', '16'), house('Bělokamen', 'belokamen', '17'), house('Bělokamen', 'belokamen', '40'),
        house('Hvozdnice', 'hvozdnice', '3')];
    const user = {
        'belokamen|16': { location: { lat: 49.5, lng: 15.2, how: 'manual' } },
        'hvozdnice|3': { location: { lat: 49.7, lng: 15.4, how: 'manual' } },
    } as unknown as Record<string, HouseUserData>;
    const research17 = { location: { lat: 49.502, lon: 15.204, confirmed: null, sources: [] } } as unknown as HouseResearch;

    it('picks the town’s houses with a point and counts the ones without', () => {
        const none = townHousesOnMap(houses, 'belokamen', user, () => null);
        expect(none.points.map(p => p.label)).toEqual(['16']);
        expect(none.without).toBe(2);
        // The research's point of čp. 17 read: two on the map, one without.
        const read = townHousesOnMap(houses, 'belokamen', user, h => h.id === 'belokamen|17' ? research17 : null);
        expect(read.points.map(p => [p.label, p.how])).toEqual([['16', 'manual'], ['17', 'research']]);
        expect(read.without).toBe(1);
        // Another town's houses are not the town's.
        expect(townHousesOnMap(houses, 'hvozdnice', user, () => null)).toMatchObject({ without: 0, points: [{ label: '3' }] });
        expect(townHousesOnMap(houses, 'lhota', user, () => null)).toEqual({ points: [], without: 0 });
    });

    it('offers "On the map" for a town with a point known now or one the research’s list says it placed', () => {
        expect([...townsWithHousePoint(houses, user, () => null, () => false)].sort()).toEqual(['belokamen', 'hvozdnice']);
        expect([...townsWithHousePoint(houses, {}, () => null, () => false)]).toEqual([]);
        expect([...townsWithHousePoint(houses, {}, () => null, h => h.id === 'belokamen|40')]).toEqual(['belokamen']);
        expect([...townsWithHousePoint(houses, {}, h => h.id === 'belokamen|17' ? research17 : null, () => false)]).toEqual(['belokamen']);
    });

    it('frames the town’s houses: every one in the view, a single one at the house zoom, apart from the town’s point', () => {
        const pts = [
            { townKey: 'belokamen', lat: 49.5, lon: 15.2 },
            { townKey: 'belokamen', lat: 49.502, lon: 15.204 },
            { townKey: 'belokamen', lat: 49.496, lon: 15.197 },
        ];
        const town: PlaceGeo = { lat: 49.499, lon: 15.201 };
        const v = townHousesView(pts, town, 800, 600, 72);
        for (const p of pts) {
            const at = pointInViewport(p, v.center, v.zoom, 800, 600);
            expect(at.x).toBeGreaterThanOrEqual(36);
            expect(at.x).toBeLessThanOrEqual(800 - 36);
            expect(at.y).toBeGreaterThanOrEqual(36);
            expect(at.y).toBeLessThanOrEqual(600 - 36);
        }
        expect(v.zoom).toBeGreaterThanOrEqual(15);
        expect(v.zoom).toBeLessThanOrEqual(MAX_ZOOM);
        // One house: centred at the house zoom, more when it would still stand in its town's point.
        expect(townHousesView([pts[0]], undefined, 800, 600)).toEqual({ center: { lat: 49.5, lon: 15.2 }, zoom: TOWN_HOUSE_ZOOM });
        const near = townHousesView([{ townKey: 'belokamen', lat: 49.4991, lon: 15.2011 }], town, 800, 600);
        expect(near.zoom).toBeGreaterThan(TOWN_HOUSE_ZOOM);
        const apart = housesApartFromTowns([{ townKey: 'belokamen', lat: 49.4991, lon: 15.2011 }], new Map([['belokamen', town]]), near.zoom);
        expect(apart.length === 1 || near.zoom === MAX_ZOOM).toBe(true);
        // Houses far apart (two villages' worth): framed by fitBounds, never zoomed past the frame.
        const wide = townHousesView([{ townKey: 'x', lat: 49.5, lon: 15.2 }, { townKey: 'x', lat: 49.6, lon: 15.4 }], undefined, 800, 600, 72);
        expect(wide.zoom).toBeLessThan(13);
    });
});
