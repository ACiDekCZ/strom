import { describe, it, expect } from 'vitest';
import { revealStep, type RevealState } from '../ui/reveal.js';

/** Spec 178 §12: what the reveal of a person just added does next. */
const base: RevealState = {
    cards: true, drawn: 1, allInView: true, parentBeyondDepth: false, canDeepen: true,
    deepened: false, refocused: false, hasAnchor: true,
};

describe('revealStep (spec 178 §12)', () => {
    it('only lights a card already in the view', () => {
        expect(revealStep(base)).toBe('highlight');
    });

    it('moves the view to a card drawn out of it', () => {
        expect(revealStep({ ...base, allInView: false })).toBe('center');
    });

    it('raises the ancestor depth for a parent beyond it', () => {
        expect(revealStep({ ...base, drawn: 0, parentBeyondDepth: true })).toBe('deeper');
    });

    it('raises it once only, then focuses the child', () => {
        expect(revealStep({ ...base, drawn: 0, parentBeyondDepth: true, deepened: true })).toBe('focus-anchor');
    });

    it('focuses the child when the depth is already the most', () => {
        expect(revealStep({ ...base, drawn: 0, parentBeyondDepth: true, canDeepen: false })).toBe('focus-anchor');
    });

    it('focuses a person on its own', () => {
        expect(revealStep({ ...base, drawn: 0, hasAnchor: false })).toBe('focus-self');
    });

    it('gives up after a change of focus that still draws nobody', () => {
        expect(revealStep({ ...base, drawn: 0, refocused: true })).toBe('none');
    });

    it('does nothing in a view without person cards', () => {
        expect(revealStep({ ...base, cards: false, drawn: 0 })).toBe('none');
    });
});
