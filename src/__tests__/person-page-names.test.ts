/** The small tree of a person's page counts a name's lines for its row's height (1225). */
import { describe, expect, it } from 'vitest';
import { ftNameLines } from '../person-page.js';

describe('ftNameLines', () => {
    it('a usual name takes one line of a parent\'s card', () => {
        for (const name of ['Jan Malý', 'Marie Dvořáková', 'Anna Nowak', '?', '']) expect(ftNameLines(name, 150)).toBe(1);
    });
    it('a long double surname breaks at the space and after the hyphen, a word longer than the card within itself', () => {
        expect(ftNameLines('Ottilie Hohenwarther-Schwarzenbrunnerová', 150)).toBeGreaterThanOrEqual(3);
        expect(ftNameLines('Ottilie Hohenwarther-Schwarzenbrunnerová', 110)).toBeGreaterThanOrEqual(4);
        expect(ftNameLines('W'.repeat(60), 150)).toBeGreaterThanOrEqual(5);
    });
    it('a word nearly as wide as the card counts as broken: a font a little wider breaks it', () => {
        expect(ftNameLines('Hohenwarther-', 126)).toBe(2);
        expect(ftNameLines('Maxmilián Krátký', 150)).toBe(1);
    });
    it('combining marks take no width of their own, wide characters more', () => {
        expect(ftNameLines('Dvořáková Černá'.normalize('NFD'), 150)).toBe(ftNameLines('Dvořáková Černá', 150));
        expect(ftNameLines('山田太郎山田太郎山田太郎', 150)).toBe(2);
    });
});
