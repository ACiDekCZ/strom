/**
 * The canvas counts from an origin near the view (src/canvas-origin.ts): no
 * place on it ever reaches the largest one a browser can lay out.
 */
import { describe, expect, it, vi } from 'vitest';
import { ORIGIN_STEP, canvasOrigin, canvasX, followCanvasOrigin, onCanvasOriginMoved } from '../canvas-origin.js';
import { CardIndex } from '../card-index.js';
import type { PersonId } from '../types.js';

/** 2^31 / 64: where a browser stops. */
const BROWSER_MAX = 33_554_432;

describe('the origin of the canvas', () => {
    it('stays at 0 as long as the view is near it', () => {
        const moved = vi.fn();
        onCanvasOriginMoved(moved);
        for (const x of [0, -ORIGIN_STEP, ORIGIN_STEP, NaN]) followCanvasOrigin(x);
        expect(canvasOrigin()).toBe(0);
        expect(moved).not.toHaveBeenCalled();
    });

    it('goes along with a view far away, and back, whole steps only', () => {
        const moved = vi.fn();
        onCanvasOriginMoved(moved);
        followCanvasOrigin(90_123_456.5);
        expect(canvasOrigin()).toBe(90 * ORIGIN_STEP);
        expect(canvasX(90_123_456.5)).toBe(123_456.5);
        followCanvasOrigin(90_900_000);
        expect(moved).toHaveBeenCalledTimes(1);
        followCanvasOrigin(12);
        expect(canvasOrigin()).toBe(0);
        expect(moved).toHaveBeenCalledTimes(2);
    });

    it('keeps what the view shows far under the browser\'s largest place, wherever it looks', () => {
        for (let x = -200_000_000; x <= 200_000_000; x += 777_777) {
            followCanvasOrigin(x);
            expect(Math.abs(canvasX(x))).toBeLessThan(BROWSER_MAX / 30);
        }
        followCanvasOrigin(0);
    });
});

describe('the bounds of the cards from the layout', () => {
    it('are those of all cards, also far out and with a taller card', () => {
        const at = new Map<PersonId, { x: number; y: number }>([['a', { x: 40_000_000, y: 0 }], ['b', { x: 40_000_300, y: 0 }],
            ['c', { x: 39_999_000, y: 200 }]] as [PersonId, { x: number; y: number }][]);
        const index = new CardIndex(at, 120, id => id === 'c' ? 90 : 60);
        expect(index.bounds()).toEqual({ left: 39_999_000, top: 0, right: 40_000_420, bottom: 290 });
        expect(index.topRowLeft(2)).toBe(40_000_000);
        expect(new CardIndex(new Map(), 120, () => 60).bounds()).toBeNull();
    });
});
