/**
 * The history and the undo toast name a person with the birth year as
 * people write it (UX review 1210, Z9): "před 1930", "1925–1928", "kolem
 * 1957", never the stored signs "<1930", "1925..1928", "~1957".
 */
import { describe, it, expect, afterEach } from 'vitest';
import { auditPersonName } from '../data.js';
import { readableYear } from '../dates.js';
import { setLanguage } from '../strings.js';
import type { Person, PersonId } from '../types.js';

const person = (birthDate?: string): Person => ({
    id: 'p1' as PersonId, firstName: 'Karel', lastName: 'Novák', gender: 'male',
    partnerships: [], parentIds: [], childIds: [], ...(birthDate ? { birthDate } : {}),
} as unknown as Person);

afterEach(() => setLanguage('en'));

describe('auditPersonName: the birth year in words', () => {
    it('cs', () => {
        setLanguage('cs');
        expect(auditPersonName(person('<1930'))).toBe('Karel Novák (* před 1930)');
        expect(auditPersonName(person('1925..1928'))).toBe('Karel Novák (*1925–1928)');
        expect(auditPersonName(person('~1957'))).toBe('Karel Novák (* kolem 1957)');
        expect(auditPersonName(person('>1900'))).toBe('Karel Novák (* po 1900)');
        expect(auditPersonName(person('1930-05-12'))).toBe('Karel Novák (*1930)');
        expect(auditPersonName(person())).toBe('Karel Novák');
    });
    it('en, de, pl', () => {
        setLanguage('en');
        expect(auditPersonName(person('<1930'))).toBe('Karel Novák (* before 1930)');
        setLanguage('de');
        expect(auditPersonName(person('~1957'))).toBe('Karel Novák (* um 1957)');
        setLanguage('pl');
        expect(auditPersonName(person('~1957'))).toBe('Karel Novák (* ok. 1957)');
    });
    it('a period and a range in one year', () => {
        expect(readableYear('1871/1882', 'cs')).toBe('od 1871 do 1882');
        expect(readableYear('1930-01..1930-06', 'en')).toBe('1930');
        expect(readableYear('nonsense', 'en')).toBe('');
    });
});
