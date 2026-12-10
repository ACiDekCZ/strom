/**
 * A date the field cannot read, said under the field (spec 178 §11, K6):
 * a day the month does not have (leap years too), a month past 12, text that
 * is no date; "1926?" is about 1926 and says how it will be saved.
 */

import { describe, it, expect } from 'vitest';
import { explainInvalidDate, dateProblem, questionMarkNote, isQuestionMarkDate, normalizeDateInput } from '../dates.js';

describe('explainInvalidDate (spec 178 §11)', () => {
    it('says nothing for an empty field or a date', () => {
        for (const text of ['', '  ', '15. 5. 1880', 'kolem 1880', 'před 1900', '1880–1885', '29. 2. 1880', '1926?']) {
            expect(explainInvalidDate(text, 'cs'), text).toBeNull();
        }
    });

    it('names a day its month does not have, February by the year', () => {
        expect(explainInvalidDate('31. 2. 1880', 'cs')).toBe('31. 2. neexistuje (únor má nejvýš 29 dní).');
        expect(explainInvalidDate('29. 2. 1881', 'cs')).toBe('29. 2. neexistuje (únor má nejvýš 28 dní).');
        expect(explainInvalidDate('29. 2. 1900', 'cs')).toBe('29. 2. neexistuje (únor má nejvýš 28 dní).');
        expect(explainInvalidDate('29. 2. 2000', 'cs')).toBeNull();
        expect(explainInvalidDate('31.4.1880', 'cs')).toBe('31. 4. neexistuje (duben má nejvýš 30 dní).');
        // Inside a qualifier or a range too.
        expect(explainInvalidDate('kolem 31. 2. 1880', 'cs')).toBe('31. 2. neexistuje (únor má nejvýš 29 dní).');
        expect(explainInvalidDate('mezi 1. 1. 1880 a 30. 2. 1880', 'cs')).toBe('30. 2. neexistuje (únor má nejvýš 29 dní).');
        expect(explainInvalidDate('1880-02-30', 'cs')).toBe('30. 2. neexistuje (únor má nejvýš 29 dní).');
    });

    it('names a month past 12', () => {
        expect(explainInvalidDate('15. 13. 1880', 'cs')).toBe('Měsíc 13 neexistuje.');
        expect(explainInvalidDate('13/1880', 'cs')).toBe('Měsíc 13 neexistuje.');
        expect(explainInvalidDate('1880-13', 'cs')).toBe('Měsíc 13 neexistuje.');
        expect(dateProblem('15. 13. 1880', 'cs')).toEqual({ kind: 'month', month: 13 });
    });

    it('says what can be written for text that is no date', () => {
        const unreadable = 'Zápis nejde přečíst; jde např. 15. 5. 1880, kolem 1880, před 1900.';
        for (const text of ['nonsense', 'Cca 1850?', '0. 5. 1880', '1852-1850', '15. 5. 18']) {
            expect(explainInvalidDate(text, 'cs'), text).toBe(unreadable);
        }
    });

    it('reads day and month in the order of the language (English slash month first)', () => {
        expect(explainInvalidDate('2/30/1880', 'en')).toBe('30 February does not exist (at most 29 days).');
        expect(explainInvalidDate('30/2/1880', 'en')).toBe('30 February does not exist (at most 29 days).');
        expect(explainInvalidDate('Feb 30, 1881', 'en')).toBe('30 February does not exist (at most 28 days).');
        expect(explainInvalidDate('31 Apr 1880', 'en')).toBe('31 April does not exist (at most 30 days).');
        expect(explainInvalidDate('13/13/1880', 'en')).toBe('Month 13 does not exist.');
        expect(explainInvalidDate('nonsense', 'en')).toBe("The date can't be read; e.g. 15 May 1880, about 1880, before 1900.");
        expect(explainInvalidDate('31.2.1880', 'de')).toBe('Den 31. Februar gibt es nicht (höchstens 29 Tage).');
        expect(explainInvalidDate('31/4/1880', 'de')).toBe('Den 31. April gibt es nicht (höchstens 30 Tage).');
        expect(explainInvalidDate('1.13.1880', 'de')).toBe('Einen Monat 13 gibt es nicht.');
        expect(explainInvalidDate('31.2.1880', 'pl')).toBe('31 lutego nie istnieje (luty ma najwyżej 29 dni).');
    });
});

describe('a date with a question mark (spec 178 §11)', () => {
    it('is about that date', () => {
        expect(normalizeDateInput('1926?', 'cs')).toBe('~1926');
        expect(normalizeDateInput('1926 ?', 'cs')).toBe('~1926');
        expect(normalizeDateInput('5. 1926?', 'cs')).toBe('~1926-05');
        expect(normalizeDateInput('15. 5. 1926?', 'cs')).toBe('~1926-05-15');
        expect(normalizeDateInput('1926?', 'en')).toBe('~1926');
        expect(isQuestionMarkDate('1926?', 'cs')).toBe(true);
        expect(isQuestionMarkDate('1926', 'cs')).toBe(false);
    });

    it('takes no second guess and no impossible date', () => {
        for (const text of ['kolem 1926?', 'Cca 1926?', '31. 2. 1926?', '1926??', '?']) {
            expect(normalizeDateInput(text, 'cs'), text).toBeNull();
        }
        expect(explainInvalidDate('31. 2. 1926?', 'cs')).toBe('31. 2. neexistuje (únor má nejvýš 28 dní).');
    });

    it('says how it will be saved', () => {
        expect(questionMarkNote('1926?', 'cs')).toBe('uloží se jako kolem 1926');
        expect(questionMarkNote('1926?', 'en')).toBe('will be saved as about 1926');
        expect(questionMarkNote('1926?', 'de')).toBe('wird als „um 1926“ gespeichert');
        expect(questionMarkNote('1926?', 'pl')).toBe('zostanie zapisane jako ok. 1926');
        expect(questionMarkNote('5. 1926?', 'en')).toBe('will be saved as about May 1926');
        expect(questionMarkNote('1926', 'cs')).toBeNull();
        expect(questionMarkNote('nonsense?', 'cs')).toBeNull();
    });
});
