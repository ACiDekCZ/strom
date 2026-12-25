/**
 * The row held in its place over a redraw (`ui/scroll-place.ts`, 1225): which one it is when the rows change.
 * The places on the screen and a redraw waiting for the user's scroll to end: e2e overview-place-keep.spec.ts.
 */

import { describe, expect, it } from 'vitest';
import { chooseAnchor, keptInOrder } from '../ui/scroll-place.js';

const HEIGHT = 100;
/** Rows 20 px high from −40 px on (the third one is the first in sight), all in one section. */
const rows = (keys: string, sec = 's') => [...keys].map((key, i) => ({ key, sec, top: i * 20 - 40, bottom: i * 20 - 20, whole: false }));
const order = (keys: string): Map<string, number> => new Map([...keys].map((k, i) => [k, i]));

describe('the row held', () => {
    it('the first in sight, where it stood, whatever came above', () => {
        expect(chooseAnchor(rows('abcdefghij'), 0, HEIGHT, order('xyzabcdefghij'))).toEqual({ key: 'c', top: 0, sure: true, seen: true });
    });

    it('gone: the next one that stayed, at its own place', () => {
        expect(chooseAnchor(rows('abcdefghij'), 0, HEIGHT, order('abefghij'))).toEqual({ key: 'e', top: 40, sure: false, seen: true });
    });

    it('moved to the front ("Do next"): not followed there', () => {
        expect(chooseAnchor(rows('abcdefghij'), 0, HEIGHT, order('cabdefghij'))?.key).toBe('d');
    });

    it('all in sight gone: what followed takes the place of the first', () => {
        expect(chooseAnchor(rows('abcdefghij'), 0, HEIGHT, order('abij'))).toEqual({ key: 'i', top: 0, sure: false, seen: false });
    });

    it('under what sticks to the top edge no row counts as seen', () => {
        expect(chooseAnchor(rows('abcdefghij'), 30, HEIGHT, order('abcdefghij'))?.key).toBe('e');
    });

    it('none stayed: nothing to hold', () => {
        expect(chooseAnchor(rows('abc'), 0, HEIGHT, order('xyz'))).toBeNull();
    });

    it('the longest run that kept its order', () => {
        expect([...keptInOrder([5, 0, 1, 2, 9, 3])].sort((a, b) => a - b)).toEqual([1, 2, 3, 5]);
        expect(keptInOrder([]).size).toBe(0);
    });
});
