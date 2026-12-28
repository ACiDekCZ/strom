/**
 * Which houses the research makes a task of the history for (spec 208 K7.1): the app's word on a row of `GET /houses`
 * is that of the research's planRequest.
 */
import { describe, expect, it } from 'vitest';
import { houseHistoryMissing, type HouseListRow } from '../house-bridge.js';

const row = (o: Partial<HouseListRow> & { events?: number; passed?: number }): HouseListRow => {
    const { events = 0, passed = 0, ...rest } = o;
    return {
        key: 'lhota|1', place: { key: 'lhota', id: 'L0001', name: 'Lhota' }, house: '1', state: 'none', persons: 2,
        summary: { events, holders: 0, residents: 0, unknown: 0, materials: 0, passed }, ...rest,
    } as HouseListRow;
};

describe('houseHistoryMissing (spec 208 K7.1)', () => {
    it('no row, no task: not researched', () => {
        expect(houseHistoryMissing(null)).toBe(true);
        expect(houseHistoryMissing(row({}))).toBe(true);
    });

    it('its history done (its line of what was gone through): nothing to make, whatever else of it is alive', () => {
        expect(houseHistoryMissing(row({ state: 'done', work: 'house', passed: 1 }))).toBe(false);
        expect(houseHistoryMissing(row({ state: 'done', work: 'house', events: 3 }))).toBe(false);
        expect(houseHistoryMissing(row({ state: 'queued', work: 'house', passed: 1 }))).toBe(false);
        expect(houseHistoryMissing(row({ state: 'done', work: 'takeover' }))).toBe(false);
    });

    it('a task of it alive: the row does not say whether the history\'s, the research is asked', () => {
        for (const state of ['queued', 'running', 'waiting', 'held'] as const) {
            expect(houseHistoryMissing(row({ state, work: 'house' }))).toBeNull();
            expect(houseHistoryMissing(row({ state, work: 'takeover', passed: 2 }))).toBeNull();
        }
    });

    it('only its look or location looked up: missing, unless its detail read says the history is researched', () => {
        expect(houseHistoryMissing(row({ state: 'done', work: 'house' }))).toBe(true);
        expect(houseHistoryMissing(row({ state: 'done', work: 'house' }), true)).toBe(false);
    });

    it('nobody of the research\'s tree in it, a town that is no place there: the research leaves it out', () => {
        expect(houseHistoryMissing(row({ persons: 0 }))).toBe(false);
        expect(houseHistoryMissing(row({ place: { key: 'lhota', name: 'Lhota' } }))).toBe(false);
    });
});
