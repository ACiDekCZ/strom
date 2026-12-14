/**
 * The house page's map opens at the house's street when the house has a point, by a person or the research
 * (spec 145, 1214): the page is first drawn before the research's result of the house is read (the town's point,
 * the town's zoom), and drawn again when it comes; the zoom then follows the house's point unless changed by hand.
 */
import { describe, expect, it } from 'vitest';
import { houseMapStateFor } from '../ui/house-map-ui.js';
import { HOUSE_MAP_TOWN_ZOOM, HOUSE_MAP_ZOOM } from '../house-map.js';

describe('house map: the zoom it opens at (1214)', () => {
    it('a house with its own point opens at the street, one without at the town', () => {
        expect(houseMapStateFor(null, 'belokamen|16', true).zoom).toBe(HOUSE_MAP_ZOOM);
        expect(houseMapStateFor(null, 'belokamen|16', false).zoom).toBe(HOUSE_MAP_TOWN_ZOOM);
        expect(HOUSE_MAP_ZOOM).toBe(17);
    });

    it('the research\'s point read after the page opened at the town: the map goes to the street', () => {
        const first = houseMapStateFor(null, 'belokamen|16', false);
        expect(first.zoom).toBe(HOUSE_MAP_TOWN_ZOOM);
        const again = houseMapStateFor(first, 'belokamen|16', true);
        expect(again.zoom).toBe(HOUSE_MAP_ZOOM);
    });

    it('a zoom changed by hand stays when the page is drawn again, the point come or not', () => {
        const s = houseMapStateFor(null, 'belokamen|16', false);
        s.zoom = 12;
        expect(houseMapStateFor(s, 'belokamen|16', true).zoom).toBe(12);
        const own = houseMapStateFor(null, 'belokamen|9', true);
        own.zoom = 15;
        own.view = 'aerial';
        const kept = houseMapStateFor(own, 'belokamen|9', true);
        expect(kept).toMatchObject({ zoom: 15, view: 'aerial' });
    });

    it('another house starts afresh', () => {
        const s = houseMapStateFor(null, 'belokamen|16', false);
        s.zoom = 12;
        expect(houseMapStateFor(s, 'mlynkovice|8', true)).toMatchObject({ houseId: 'mlynkovice|8', zoom: HOUSE_MAP_ZOOM, view: 'today', moving: null });
    });
});
