/** The way of the slideshow's map from house to house (spec 056 §6). */

import { describe, expect, it } from 'vitest';
import {
    cameraCenter, drawnSeenBy, flightMsBetween, HOUSE_ANCHOR, HOUSE_ZOOM, houseCamera, introCamera, mapFlight, onScreen, regionCamera, TOWN_ANCHOR, type HouseSpot,
} from '../slideshow-map.js';
import { estimateMinutes, extraAt, SLIDESHOW_TEMPO, stopHold, type TimedStop } from '../slideshow-tempo.js';

const size = { w: 1920, h: 1080 };
const spot = (lat: number, lng: number, town = 'Hollowmere', exact = true): HouseSpot => ({ lat, lng, exact, town });
const geo = (s: HouseSpot) => ({ lat: s.lat, lon: s.lng });
const A = spot(49.95, 15.8), B = spot(49.953, 15.806), FAR = spot(48.2, 16.4, 'Fennmark'), TOWN = spot(49.95, 15.8, 'Hollowmere', false);

describe('the camera of a house', () => {
    it('holds the house at its place beside the text, a town farther away', () => {
        const at = onScreen(geo(A), houseCamera(A, size), size);
        expect(at.x).toBeCloseTo(size.w * HOUSE_ANCHOR.x, 3);
        expect(at.y).toBeCloseTo(size.h * HOUSE_ANCHOR.y, 3);
        const town = houseCamera(TOWN, size);
        expect(town.zoom).toBeLessThan(HOUSE_ZOOM);
        expect(onScreen(geo(TOWN), regionCamera(TOWN, size), size).x).toBeCloseTo(size.w * TOWN_ANCHOR.x, 3);
    });

    it('the opening view has every house on the screen; without a house there is none', () => {
        const spots = [A, B, FAR];
        const camera = introCamera(spots, size)!;
        for (const s of spots) {
            const p = onScreen(geo(s), camera, size);
            expect(p.x).toBeGreaterThanOrEqual(0);
            expect(p.x).toBeLessThanOrEqual(size.w);
            expect(p.y).toBeGreaterThanOrEqual(0);
            expect(p.y).toBeLessThanOrEqual(size.h);
        }
        expect(introCamera([], size)).toBeNull();
        expect(cameraCenter(introCamera([A], size)!).lat).toBeGreaterThan(40);
    });
});

describe('the flight', () => {
    it('starts and ends exactly at the two views and rises between towns', () => {
        const [a, b] = [houseCamera(A, size), houseCamera(FAR, size)];
        const flight = mapFlight(a, b, size.w);
        for (const [t, want] of [[0, a], [1, b]] as const) {
            expect(flight.at(t).x).toBeCloseTo(want.x, 6);
            expect(flight.at(t).y).toBeCloseTo(want.y, 6);
            expect(flight.at(t).zoom).toBeCloseTo(want.zoom, 6);
        }
        expect(flight.top.zoom).toBeLessThan(HOUSE_ZOOM - 4);
        for (let t = 0; t <= 1; t += 0.05) expect(flight.at(t).zoom).toBeGreaterThanOrEqual(flight.top.zoom - 1e-6);
    });

    it('the ground under the flight reaches wherever the flight looks at its height, whichever way it goes', () => {
        for (const to of [FAR, spot(47, 15.8, 'South'), spot(49.95, 21, 'East')]) {
            const flight = mapFlight(houseCamera(A, size), houseCamera(to, size), size.w);
            for (let t = 0; t <= 1; t += 0.02) {
                const now = flight.at(t);
                const { x, y, scale } = drawnSeenBy(flight.top, now, size);
                expect(x).toBeLessThanOrEqual(1);
                expect(y).toBeLessThanOrEqual(1);
                expect(x + size.w * scale).toBeGreaterThanOrEqual(size.w - 1);
                expect(y + size.h * scale).toBeGreaterThanOrEqual(size.h - 1);
            }
        }
    });

    it('never gives a number that is none, also for the same place or a mere change of scale', () => {
        const house = houseCamera(A, size);
        for (const [a, b] of [[house, house], [house, { ...house, zoom: 9 }], [{ ...house, zoom: 9 }, house]] as const) {
            const flight = mapFlight(a, b, size.w);
            for (const t of [0, 0.3, 1]) expect(Object.values(flight.at(t)).every(Number.isFinite)).toBe(true);
            expect(flight.at(1).zoom).toBeCloseTo(b.zoom, 6);
        }
    });

    it('a picture drawn for one view lies right under another', () => {
        const [drawn, now] = [houseCamera(A, size), { ...houseCamera(B, size), zoom: 15 }];
        const { x, y, scale } = drawnSeenBy(drawn, now, size);
        const inDrawn = onScreen(geo(B), drawn, size), inNow = onScreen(geo(B), now, size);
        expect(x + inDrawn.x * scale).toBeCloseTo(inNow.x, 3);
        expect(y + inDrawn.y * scale).toBeCloseTo(inNow.y, 3);
    });

    it('is short in a town, longer between towns, and does not fly without a place', () => {
        expect(flightMsBetween(A, B)).toBe(SLIDESHOW_TEMPO.flightMs);
        const far = flightMsBetween(A, FAR);
        expect(far).toBeGreaterThan(SLIDESHOW_TEMPO.flightMs);
        expect(far).toBeLessThanOrEqual(SLIDESHOW_TEMPO.flightMaxMs);
        expect(flightMsBetween(A, spot(-33, 151, 'Elsewhere'))).toBe(SLIDESHOW_TEMPO.flightMaxMs);
        for (const [a, b] of [[A, A], [null, A], [A, null], [null, null]] as const) expect(flightMsBetween(a, b)).toBe(0);
    });
});

describe('the time of a house with a flight before it', () => {
    const house = (more: object = {}): TimedStop => ({ kind: 'house', ...more });

    it('the flight is added to the stop and moves its picture', () => {
        const stop = house({ picture: {} });
        expect(stopHold(stop, 'medium', 2000)).toBeGreaterThan(stopHold(stop, 'medium'));
        expect(extraAt(stop, 'medium', 2000)!).toBeGreaterThan(extraAt(stop, 'medium')!);
        expect(extraAt(stop, 'fast', 3000)!).toBeLessThan(stopHold(stop, 'fast', 3000));
    });

    it('the estimate counts the flights', () => {
        const at = (s: HouseSpot): TimedStop => house({ location: s, town: s.town });
        const opts = { pace: 'medium', intro: false } as const;
        const flying = Array.from({ length: 40 }, (_, i) => at(i % 2 ? A : FAR));
        const standing = Array.from({ length: 40 }, () => at(A));
        expect(estimateMinutes(flying, opts)).toBeGreaterThan(estimateMinutes(standing, opts));
    });
});
