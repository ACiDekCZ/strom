import { describe, it, expect } from 'vitest';
import { IntervalIndex } from '../pipeline/interval-index.js';

/** A repeatable sequence of numbers in [0, 1). */
function sequence(seed: number): () => number {
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

describe('IntervalIndex', () => {
    it('finds the same intervals as a walk over all of them, ends included', () => {
        const next = sequence(7);
        for (let round = 0; round < 200; round++) {
            // Whole numbers, so that ends often meet; a few intervals over everything
            const intervals = Array.from({ length: Math.floor(next() * 40) }, (): [number, number] => {
                const left = Math.floor(next() * 50);
                return [left, left + Math.floor(next() * (next() < 0.1 ? 60 : 6))];
            });
            const index = new IntervalIndex(intervals);
            for (let q = 0; q < 20; q++) {
                const left = Math.floor(next() * 60) - 5, right = left + Math.floor(next() * 8);
                const all = intervals.flatMap(([l, r], i) => l <= right && r >= left ? [i] : []);
                expect(index.touching(left, right)).toEqual(all);
            }
        }
    });

    it('has nothing to find among no intervals', () => {
        expect(new IntervalIndex([]).touching(0, 10)).toEqual([]);
    });
});
