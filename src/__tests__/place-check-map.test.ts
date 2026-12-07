/**
 * The check's small map of a place (Places › "Show on the map", 1207): the
 * view around the place, never the whole tree — a tree with places from
 * Britain to Turkey showed Europe with the place as a dot. A far place shows
 * with the family's places it is measured by. Fictional places and people
 * only; coordinates are made up around one spot (1° of latitude ≈ 111 km).
 */

import { describe, it, expect } from 'vitest';
import {
    checkMapFit, smallMapView, CHECK_MAP_NEAR_KM, FIND_AWAY_KM, MINI_MAX_ZOOM, MINI_REGION_ZOOM, type FindTreePoint,
} from '../place-find.js';
import { checkPlaces, distanceKm, farComparedPoints } from '../place-check.js';
import { pointInViewport } from '../map.js';
import { StromData, Person, PersonId } from '../types.js';

const W = 210;
const H = 200;
const PAD = 22;
const BASE = { lat: 49.6, lon: 15.2 };
const KM_LAT = 111.195;
const north = (km: number): { lat: number; lon: number } => ({ lat: BASE.lat + km / KM_LAT, lon: BASE.lon });

/** Far corners of Europe in the tree (made-up spots in those regions). */
const EUROPE: FindTreePoint[] = [
    { key: 'westford', name: 'Westford', lat: 51.5, lon: -0.6 },
    { key: 'romello', name: 'Romello', lat: 41.9, lon: 12.4 },
    { key: 'kalibey', name: 'Kalibey', lat: 41.0, lon: 28.9 },
    { key: 'sainval', name: 'Sainval', lat: 48.8, lon: 2.3 },
    { key: 'nordvik', name: 'Nordvik', lat: 59.9, lon: 10.7 },
];

const tp = (key: string, at: { lat: number; lon: number }): FindTreePoint => ({ key, name: key, ...at });

/** Is a point inside the view (with a margin for the dot). */
function inView(p: { lat: number; lon: number }, view: { center: { lat: number; lon: number }; zoom: number }): boolean {
    const at = pointInViewport(p, view.center, view.zoom, W, H);
    return at.x >= 0 && at.y >= 0 && at.x <= W && at.y <= H;
}

describe('the check map around a place (1207)', () => {
    it('a tree with places all over Europe: the view is the place’s region, not Europe', () => {
        const near = tp('jinov', north(20));
        const tree = [...EUROPE, near];
        const view = smallMapView(checkMapFit(BASE, tree), W, H, PAD);
        expect(inView(BASE, view)).toBe(true);
        expect(inView(near, view)).toBe(true);
        for (const p of EUROPE) expect(inView(p, view)).toBe(false);
        expect(view.zoom).toBeGreaterThanOrEqual(8);
        expect(view.zoom).toBeLessThanOrEqual(MINI_MAX_ZOOM);
    });

    it('only the tree’s places within CHECK_MAP_NEAR_KM join the view', () => {
        const pts = checkMapFit(BASE, [...EUROPE, tp('a', north(10)), tp('b', north(-CHECK_MAP_NEAR_KM + 5)), tp('c', north(CHECK_MAP_NEAR_KM + 30))]);
        expect(pts).toHaveLength(3);
        for (const p of pts) expect(distanceKm(BASE, p)).toBeLessThanOrEqual(CHECK_MAP_NEAR_KM);
    });

    it('no place near: the nearest one joins when within FIND_AWAY_KM', () => {
        const nearest = tp('dalov', north(150));
        const pts = checkMapFit(BASE, [...EUROPE, nearest]);
        expect(pts).toEqual([BASE, { lat: nearest.lat, lon: nearest.lon }]);
        const view = smallMapView(pts, W, H, PAD);
        expect(inView(BASE, view) && inView(nearest, view)).toBe(true);
        expect(view.zoom).toBeGreaterThanOrEqual(5);
    });

    it('nothing within FIND_AWAY_KM: the place alone in the middle, a region around it', () => {
        const pts = checkMapFit(BASE, EUROPE);
        expect(pts).toEqual([BASE]);
        expect(smallMapView(pts, W, H, PAD)).toEqual({ center: BASE, zoom: MINI_REGION_ZOOM });
        expect(smallMapView(checkMapFit(BASE, []), W, H, PAD)).toEqual({ center: BASE, zoom: MINI_REGION_ZOOM });
        // Further than FIND_AWAY_KM is left out.
        expect(checkMapFit(BASE, [tp('far', north(FIND_AWAY_KM + 20))])).toEqual([BASE]);
    });

    it('a place right beside another is not a street plan beyond MINI_MAX_ZOOM', () => {
        const view = smallMapView(checkMapFit(BASE, [tp('next', north(0.05))]), W, H, PAD);
        expect(view.zoom).toBeLessThanOrEqual(MINI_MAX_ZOOM);
    });

    it('a far place: the view holds the place and the family’s places it is measured by, not the whole tree', () => {
        // The family lives 85 km south; the rest of the tree is spread over Europe.
        const fam1 = north(-85);
        const fam2 = { ...north(-90), lon: BASE.lon + 0.2 };
        // One more of the family's places, far beyond (an emigrated branch): left out.
        const famAway = { lat: 41.9, lon: 12.4 };
        const tree = [...EUROPE, tp('fam1', fam1), tp('fam2', fam2)];
        const pts = checkMapFit(BASE, tree, [fam1, fam2, famAway]);
        const view = smallMapView(pts, W, H, PAD);
        for (const p of [BASE, fam1, fam2]) expect(inView(p, view)).toBe(true);
        expect(inView(famAway, view)).toBe(false);
        for (const p of EUROPE) expect(inView(p, view)).toBe(false);
        expect(view.zoom).toBeGreaterThanOrEqual(6);
    });
});

let seq = 0;
function person(lastName: string, birthPlace: string, birthDate: string): Person {
    const id = `p${++seq}` as PersonId;
    return {
        id, firstName: 'Jan', lastName, gender: 'male', isPlaceholder: false,
        parentIds: [], childIds: [], partnerships: [], birthPlace, birthDate,
    } as Person;
}

describe('farComparedPoints: the places a far location is measured by (1207)', () => {
    const people = [
        person('Lhoták', 'Lhota', '1820'),
        person('Lhoták', 'Lhotov', '1840'),
        person('Lhoták', 'Horní Lhota', '1850'),
        person('Lhoták', 'Lhotínek', '1860'),
    ];
    const data: StromData = {
        persons: Object.fromEntries(people.map(p => [p.id, p])),
        partnerships: {},
        places: {
            lhota: { ...BASE, label: 'Lhota, Česko' },
            lhotov: { ...north(-4), label: 'Lhotov, Česko' },
            'horni lhota': { ...north(2), label: 'Horní Lhota, Česko' },
            lhotinek: { ...north(120), label: 'Lhotínek, Česko' },
        },
    };

    it('the far finding’s family places, the ones its sentence measures by', () => {
        expect(checkPlaces(data).get('lhotinek')?.[0]).toMatchObject({ kind: 'far' });
        const pts = farComparedPoints(data, 'lhotinek');
        expect(pts).toHaveLength(2);
        expect(pts).toContainEqual(north(-4));
        expect(pts).toContainEqual(north(2));
        // And the check map shows them with the place.
        const view = smallMapView(checkMapFit(data.places!.lhotinek, [], pts), W, H, PAD);
        for (const p of [data.places!.lhotinek, ...pts]) expect(inView(p, view)).toBe(true);
    });

    it('a place that does not lie far, or has no location: none', () => {
        expect(farComparedPoints(data, 'lhota')).toEqual([]);
        expect(farComparedPoints(data, 'nowhere')).toEqual([]);
    });
});
