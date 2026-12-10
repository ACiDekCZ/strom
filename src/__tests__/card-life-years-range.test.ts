/**
 * A birth or death given as a range of years marks both ends of a life on
 * the card (UX review 1210, Z9): "1925–1928 – 2001" read as three dates.
 */
import { describe, it, expect } from 'vitest';
import { cardYears, cardLifeYears } from '../card-fields.js';
import { shortYearRanges } from '../dates.js';
import type { Person, PersonId } from '../types.js';

const person = (birthDate?: string, deathDate?: string): Person => ({
    id: 'p1' as PersonId, firstName: 'Anna', lastName: 'Svobodová', gender: 'female',
    partnerships: [], parentIds: [], childIds: [],
    ...(birthDate ? { birthDate } : {}), ...(deathDate ? { deathDate } : {}),
} as unknown as Person);

describe('card life years with a range of years', () => {
    it('a range on either side says * and † instead of a second dash', () => {
        expect(cardYears(person('1925..1928', '2001'))).toBe('* 1925–1928 † 2001');
        expect(cardYears(person('1650..1655', '1720..1725'))).toBe('* 1650–1655 † 1720–1725');
        expect(cardYears(person(undefined, '1720..1725'))).toBe('† 1720–1725');
    });
    it('single years keep the spaced dash', () => {
        expect(cardYears(person('1841', '1922'))).toBe('1841 – 1922');
        expect(cardYears(person('<1930', '1990'))).toBe('before 1930 – 1990');
        expect(cardLifeYears('1872–1875', '', true)).toBe('1872–1875 †');
        expect(cardLifeYears('1958', '')).toBe('* 1958');
    });
    it('short for a narrow row: the marks hold to their years', () => {
        expect(shortYearRanges('* 1650–1655 † 1720–1725')).toBe('*1650–55 †1720–25');
        expect(shortYearRanges('* 1698–1702 † 1760')).toBe('* 1698–1702 † 1760');
    });
});
