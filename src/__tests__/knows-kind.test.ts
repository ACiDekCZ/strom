/**
 * The kind chips of "What the research knows" (spec 052 §3, spec 145 T9 §7):
 * offered only with two kinds there (conflicts, hypotheses, houses), a kind
 * without items never offered nor chosen.
 */

import { describe, it, expect } from 'vitest';
import { knowsKindChoice, knowsKindOfKey, knowsKindShows } from '../knows-kind.js';

describe('the kind shown in What the research knows', () => {
    it('offers the chips only when conflicts and hypotheses are both there (no houses)', () => {
        expect(knowsKindChoice(3, 12, 0, 'all')).toEqual({ kind: 'all', chips: true, kinds: ['con', 'hyp'] });
        expect(knowsKindChoice(3, 12, 0, 'hyp')).toEqual({ kind: 'hyp', chips: true, kinds: ['con', 'hyp'] });
        // One kind left: no chips, the whole list (a choice made before does not hide it).
        expect(knowsKindChoice(0, 12, 0, 'con')).toEqual({ kind: 'all', chips: false, kinds: [] });
        expect(knowsKindChoice(3, 0, 0, 'hyp')).toEqual({ kind: 'all', chips: false, kinds: [] });
    });

    it('houses count as a kind: their chip with conflicts or hypotheses, none with houses alone', () => {
        expect(knowsKindChoice(2, 3, 5, 'all')).toEqual({ kind: 'all', chips: true, kinds: ['con', 'hyp', 'house'] });
        expect(knowsKindChoice(2, 3, 5, 'house')).toEqual({ kind: 'house', chips: true, kinds: ['con', 'hyp', 'house'] });
        // Houses and conflicts: Hypotheses not offered.
        expect(knowsKindChoice(2, 0, 5, 'all')).toEqual({ kind: 'all', chips: true, kinds: ['con', 'house'] });
        expect(knowsKindChoice(0, 3, 5, 'house')).toEqual({ kind: 'house', chips: true, kinds: ['hyp', 'house'] });
        // A kind no longer there (the last conflict decided) shows All.
        expect(knowsKindChoice(0, 3, 5, 'con')).toEqual({ kind: 'all', chips: true, kinds: ['hyp', 'house'] });
        // Houses alone: no chips.
        expect(knowsKindChoice(0, 0, 5, 'house')).toEqual({ kind: 'all', chips: false, kinds: [] });
        // The houses gone (a research without houses, a tree without houses): as before.
        expect(knowsKindChoice(2, 3, 0, 'house')).toEqual({ kind: 'all', chips: true, kinds: ['con', 'hyp'] });
    });

    it('shows the rows of the kind chosen', () => {
        expect([knowsKindShows('all', 'con'), knowsKindShows('all', 'hyp'), knowsKindShows('all', 'house')]).toEqual([true, true, true]);
        expect([knowsKindShows('con', 'con'), knowsKindShows('con', 'hyp'), knowsKindShows('con', 'house')]).toEqual([true, false, false]);
        expect([knowsKindShows('hyp', 'con'), knowsKindShows('hyp', 'hyp'), knowsKindShows('hyp', 'house')]).toEqual([false, true, false]);
        expect([knowsKindShows('house', 'con'), knowsKindShows('house', 'hyp'), knowsKindShows('house', 'house')]).toEqual([false, false, true]);
    });

    it('a row\'s kind by its key', () => {
        expect(knowsKindOfKey('c:p1:X0007')).toBe('con');
        expect(knowsKindOfKey('h:p2:H0022')).toBe('hyp');
        expect(knowsKindOfKey('x:belokamen|16')).toBe('house');
    });
});
