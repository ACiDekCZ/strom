/**
 * One hint of the date's forms wherever a date is typed (UX review 1210,
 * Z9): the person's editor, Add relative, the relationships and the family
 * wizard show the same examples, an estimate, "before" and a range of years
 * among them, each read by the date field of its language.
 */
import { describe, it, expect } from 'vitest';
import { getStringsForLang } from '../strings.js';
import { normalizeDateInput } from '../dates.js';

const LANGS = ['cs', 'en', 'de', 'pl'] as const;

describe('one date hint everywhere', () => {
    for (const lang of LANGS) {
        it(lang, () => {
            const s = getStringsForLang(lang);
            const samples = s.placeholders.flexDate.split(' · ');
            const read = samples.map(x => normalizeDateInput(x, lang));
            expect(read.every(Boolean)).toBe(true);
            // An exact day, an estimate, "before" and a range.
            expect(read).toEqual(['1880-05-15', '~1880', '<1900', '1880..1885']);
            // The hint under the birth date says the same examples.
            expect(s.personModal.dateHint.endsWith(`: ${s.placeholders.flexDate}`)).toBe(true);
            // The family wizard's birth field shows an estimate as an example.
            const wizardExample = s.familyWizard.year.match(/(\S+\s)?1950$/)?.[0] ?? '';
            expect(normalizeDateInput(wizardExample, lang)).toBe('~1950');
        });
    }
});
