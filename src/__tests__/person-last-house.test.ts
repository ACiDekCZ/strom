/**
 * The person editor's house (1 Dec 2026): the house a person lived in last, by the latest year of the person's facts
 * there; undated houses only when none is dated.
 */
import { describe, it, expect } from 'vitest';
import { lastPersonHouse, type PersonHouse } from '../person-houses.js';
import type { HouseId } from '../types.js';

const h = (id: string, from?: number, to?: number): PersonHouse =>
    ({ id: id as HouseId, town: 'Hvozdolín', text: `čp. ${id}`, ...(from !== undefined ? { from, to: to ?? from } : {}) });

describe('lastPersonHouse', () => {
    it('none: null', () => expect(lastPersonHouse([])).toBeNull());
    it('the latest year wins, not the first in the list', () => {
        expect(lastPersonHouse([h('7', 1880, 1900), h('12', 1890, 1950), h('3', 1920, 1930)])!.id).toBe('12');
    });
    it('an undated house never beats a dated one; all undated: the first', () => {
        expect(lastPersonHouse([h('7', 1880), h('9')])!.id).toBe('7');
        expect(lastPersonHouse([h('9'), h('7', 1880)])!.id).toBe('7');
        expect(lastPersonHouse([h('9'), h('4')])!.id).toBe('9');
    });
    it('a tie keeps the earlier in the list', () => {
        expect(lastPersonHouse([h('7', 1900), h('8', 1900)])!.id).toBe('7');
    });
});
