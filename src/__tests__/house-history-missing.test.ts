/**
 * Which houses the research makes a task of the history for (spec 208 K7.1): the app's word on a row of `GET /houses`
 * is that of the research's planRequest.
 */
import { describe, expect, it } from 'vitest';
import { houseHistoryDone, houseHistoryMissing, type HouseListRow } from '../house-bridge.js';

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

    it('a research that says which histories are researched is taken at its word (spec 208)', () => {
        const F = ['house', 'house.lookTask', 'house.researched'];
        expect(houseHistoryMissing(row({ state: 'done', work: 'house', look: true }), false, F)).toBe(true);
        expect(houseHistoryMissing(row({ state: 'done', work: 'house', look: true, researched: true }), false, F)).toBe(false);
        // Its counts say nothing then: events of a history taken from elsewhere are no researched history.
        expect(houseHistoryMissing(row({ state: 'none', events: 3 }), false, F)).toBe(true);
        expect(houseHistoryMissing(row({ state: 'queued', work: 'house', look: true, researched: true }), false, F)).toBe(false);
        expect(houseHistoryMissing(row({ state: 'queued', work: 'house', look: true }), false, F)).toBeNull();
        expect(houseHistoryMissing(row({ state: 'none', persons: 0 }), false, F)).toBe(false);
    });
});

describe('houseHistoryDone (spec 208)', () => {
    const F = ['house', 'house.lookTask', 'house.researched'];

    it('the look or location alone is not a researched house; a researched one stays done under it', () => {
        expect(houseHistoryDone(row({ state: 'done', work: 'house' }), F)).toBe(true);
        expect(houseHistoryDone(row({ state: 'done', work: 'house', look: true }), F)).toBe(false);
        for (const state of ['done', 'queued', 'running'] as const) {
            expect(houseHistoryDone(row({ state, work: 'house', look: true, researched: true }), F)).toBe(true);
        }
        // Its history being researched again.
        expect(houseHistoryDone(row({ state: 'running', work: 'house', researched: true }), F)).toBe(false);
        expect(houseHistoryDone(null, F)).toBe(false);
    });

    it('an older research: the state of its task, as before', () => {
        expect(houseHistoryDone(row({ state: 'done', work: 'house' }), ['house'])).toBe(true);
        expect(houseHistoryDone(row({ state: 'done', work: 'house', look: true }), ['house'])).toBe(true);
        expect(houseHistoryDone(row({ state: 'queued', work: 'house' }), ['house'])).toBe(false);
    });
});
