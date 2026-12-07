/**
 * Two texts of deciding a conflict in the app (doc N5, N8): the code for
 * pairing stands in a system window titled "Strom" (the research's
 * ui.here.window.title), so the app names that window, not "a Strom Research
 * window"; children taken over into other families read in the plural in
 * every language, the Polish with a collective numeral.
 */
import { describe, it, expect } from 'vitest';
import { getStringsForLang, SUPPORTED_LANGUAGES } from '../strings.js';

describe('the pairing code window and children taken over (doc N5, N8)', () => {
    it('every language names the window by its title "Strom"', () => {
        for (const { code } of SUPPORTED_LANGUAGES) {
            const c = getStringsForLang(code).conflict;
            for (const text of [c.pairNote, c.pairCode, c.pairCodeLabel]) {
                expect(text, `${code}: ${text}`).not.toContain('Strom Research');
                expect(text, `${code}: ${text}`).toMatch(/[„“"]Strom[“”"]/);
            }
        }
    });

    it('children taken over: one family for one child, other families for more', () => {
        const take = (lang: 'cs' | 'en' | 'de' | 'pl', n: number) => getStringsForLang(lang).conflict.bulkChildrenTake(n);
        expect(take('cs', 1)).toBe('1 dítě se přesune do jiné rodiny');
        expect(take('cs', 2)).toBe('2 děti se přesunou do jiných rodin');
        expect(take('cs', 5)).toBe('5 dětí se přesune do jiných rodin');
        expect(take('en', 2)).toBe('2 children move to other families');
        expect(take('de', 2)).toBe('2 Kinder wechseln in andere Familien');
        expect(take('pl', 1)).toBe('1 dziecko przejdzie do innej rodziny');
        expect(take('pl', 2)).toBe('dwoje dzieci przejdzie do innych rodzin');
        expect(take('pl', 4)).toBe('czworo dzieci przejdzie do innych rodzin');
        expect(take('pl', 7)).toBe('7 dzieci przejdzie do innych rodzin');
        expect(getStringsForLang('pl').conflict.bulkChildrenKeep(3)).toBe('troje dzieci zostaje w rodzinach z aplikacji');
    });
});
