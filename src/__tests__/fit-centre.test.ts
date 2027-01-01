import { describe, it, expect } from 'vitest';
import { fitCentre } from '../zoom.js';

const card = (left: number, top = 0) => ({ left, top, width: 200, height: 80 });
const around = (cards: ReturnType<typeof card>[]) => ({
    left: Math.min(...cards.map(c => c.left)), right: Math.max(...cards.map(c => c.left + c.width)),
    top: Math.min(...cards.map(c => c.top)), bottom: Math.max(...cards.map(c => c.top + c.height)),
});

/** The view of a phone at the lowest scale: 390 x 700 px at 0.05. */
const view = { width: 7800, height: 14000 };

describe('the middle of a view too small for the whole tree', () => {
    it('stays on the tree where a card shows there', () => {
        const cards = [card(0), card(10000), card(19800)];
        expect(fitCentre(around(cards), view, cards, cards[0])).toEqual({ x: 10000, y: 40 });
    });

    it('goes to the focused person when the middle is a gap, the rows kept where they fit', () => {
        const cards = [card(0), card(1000, 400), card(19000, 400), card(19800)];
        expect(fitCentre(around(cards), view, cards, cards[1])).toEqual({ x: 1100, y: 240 });
    });

    it('goes to the card nearest the middle with nobody focused', () => {
        const cards = [card(0), card(3000), card(18000), card(19800)];
        expect(fitCentre(around(cards), view, cards, null).x).toBe(3100);
    });

    it('a tree too tall goes up or down to the card', () => {
        const cards = [card(0), card(300, 2000), card(0, 39920)];
        expect(fitCentre(around(cards), view, cards, null)).toEqual({ x: 250, y: 2040 });
    });
});
