import { describe, it, expect } from 'vitest';
import { CardIndex } from '../card-index.js';
import type { PersonId, Position } from '../types.js';

describe('the cards by place', () => {
    let state = 7;
    const next = (to: number): number => (state = (state * 16807) % 2147483647) % to;
    const width = 130, positions = new Map<PersonId, Position>(), heights = new Map<PersonId, number>();
    for (let i = 0; i < 600; i++) {
        const id = `p${i}` as PersonId;
        positions.set(id, { x: next(40000) - 20000, y: next(5) * 160 - 320 });
        heights.set(id, [70, 90, 134][next(3)]);
    }
    const index = new CardIndex(positions, width, id => heights.get(id)!);

    it('finds the very cards a walk over all of them finds', () => {
        let found = 0;
        for (let i = 0; i < 500; i++) {
            const left = next(44000) - 22000, right = left + next(4000), top = next(900) - 450, bottom = top + next(500);
            const all = [...positions].filter(([id, p]) => p.x + width > left && p.x < right && p.y + heights.get(id)! > top && p.y < bottom).map(([id]) => id);
            const some = index.within(left, right, top, bottom);
            expect(new Set(some)).toEqual(new Set(all));
            expect(some).toHaveLength(all.length);
            found += all.length;
        }
        expect(found).toBeGreaterThan(1000);
    });

    it('gives a row from left to right, and nobody from an empty view', () => {
        const x = index.within(-Infinity, Infinity, 0, 1).map(id => positions.get(id)!.x);
        expect(x.length).toBeGreaterThan(50);
        expect(x).toEqual([...x].sort((a, b) => a - b));
        expect(new CardIndex(new Map(), width, () => 70).within(-1e9, 1e9, -1e9, 1e9)).toEqual([]);
    });
});
