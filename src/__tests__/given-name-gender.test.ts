import { describe, it, expect } from 'vitest';
import {
    guessGender,
    givenNameKey,
    GIVEN_NAME_GENDER,
    GIVEN_NAME_LIST_CONFLICTS,
    AMBIGUOUS_GIVEN_NAMES,
} from '../given-name-gender.js';

describe('guessGender (spec 178 §2)', () => {
    it('reads the common names of the registers in every language', () => {
        expect(guessGender('Jan')).toBe('male');
        expect(guessGender('Marie')).toBe('female');
        expect(guessGender('Joannes')).toBe('male');
        expect(guessGender('Wenceslaus')).toBe('male');
        expect(guessGender('Anna')).toBe('female');
        expect(guessGender('Josef')).toBe('male');
        expect(guessGender('Anežka')).toBe('female');
        expect(guessGender('Wilhelmine')).toBe('female');
        expect(guessGender('Margaret')).toBe('female');
        expect(guessGender('Michał')).toBe('male');
        expect(guessGender('Józefa')).toBe('female');
        expect(guessGender('Catharina')).toBe('female');
        expect(guessGender('Paolo')).toBe('male');
    });

    it('lets the first word decide', () => {
        expect(guessGender('Jan Maria')).toBe('male');
        expect(guessGender('Maria Anna')).toBe('female');
        expect(guessGender('Anna-Lena')).toBe('female');
        expect(guessGender('  josef  ')).toBe('male');
    });

    it('says nothing for a name of either sex, an unknown name or none', () => {
        expect(guessGender('Kim')).toBeNull();
        expect(guessGender('Alex')).toBeNull();
        expect(guessGender('Andrea')).toBeNull();
        expect(guessGender('Nikola')).toBeNull();
        expect(guessGender('Ostrovid')).toBeNull();
        expect(guessGender('')).toBeNull();
        expect(guessGender('?')).toBeNull();
    });

    it('knows the common names and pet names of Czech, Slovak, German and Polish families; one of either sex says nothing', () => {
        for (const name of ['Květa', 'Jarka', 'Vanesa', 'Máňa', 'Maruška', 'Bětka', 'Zuzka', 'Vierka', 'Małgosia', 'Kasia', 'Käthe', 'Resl']) expect(guessGender(name), name).toBe('female');
        for (const name of ['Jarda', 'Toník', 'Vítek', 'Juraj', 'Ďuro', 'Jožko', 'Staszek', 'Wojtek', 'Schorsch', 'Rudi']) expect(guessGender(name), name).toBe('male');
        for (const name of ['Jindra', 'Kája', 'Míla', 'Stáňa', 'Friedl']) expect(guessGender(name), name).toBeNull();
    });

    it('compares without accents and case', () => {
        expect(givenNameKey('Václav')).toBe('vaclav');
        expect(givenNameKey('Łukasz')).toBe('lukasz');
        expect(guessGender('VÁCLAV')).toBe('male');
        expect(guessGender('vaclav')).toBe('male');
    });

    it('keeps the lists clean: no name in both, no ambiguous name in either, a useful size', () => {
        expect(GIVEN_NAME_LIST_CONFLICTS).toEqual([]);
        for (const name of AMBIGUOUS_GIVEN_NAMES) expect(GIVEN_NAME_GENDER[givenNameKey(name)], name).toBeUndefined();
        const size = Object.keys(GIVEN_NAME_GENDER).length;
        expect(size).toBeGreaterThanOrEqual(1500);
        expect(size).toBeLessThanOrEqual(3000);
    });
});
