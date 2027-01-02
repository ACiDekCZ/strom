import { describe, expect, it } from 'vitest';
import { parseByPattern, parseFlexDate } from '../dates.js';

/** The dates of a large tree are read without the patterns where they are plain: the same answer either way. */
describe('a plain date read without the patterns', () => {
    it('says what the patterns say, for every month and day and for what is no date', () => {
        const two = (n: number): string => String(n).padStart(2, '0');
        for (const year of ['0000', '0099', '0100', '1700', '1899', '1900', '1904', '2000', '2023', '9999']) {
            expect(parseFlexDate(year), year).toEqual(parseByPattern(year));
            for (let m = 0; m <= 14; m++) {
                expect(parseFlexDate(`${year}-${two(m)}`), `${year}-${m}`).toEqual(m >= 1 && m <= 12 ? parseByPattern(`${year}-${two(m)}`) : null);
                for (let d = 0; d <= 33; d++) {
                    const text = `${year}-${two(m)}-${two(d)}`;
                    const pattern = parseByPattern(text);
                    if (pattern) expect(parseFlexDate(text), text).toStrictEqual(pattern);
                    else expect(parseFlexDate(text)?.day, text).toBeUndefined();
                }
            }
        }
    });

    it('leaves every other form to them', () => {
        for (const text of ['188', '188-5', '1880-5', '1880-5-1', '~1880', '<1880-05', '>1880-05-01', '1880..1885', '1880/1885', '1880/', '/1880',
            ' 1880 ', '1880-05 ', '18800', '1880-1-12', '1880-05..1881']) {
            expect(parseFlexDate(text), text).toStrictEqual(parseByPattern(text));
        }
        for (const text of ['18a0', '1880.05', '1880-0a', '1880/05/01', '1880-05/01']) expect(parseByPattern(text), text).toBeNull();
    });

    it('a date read is the reader’s own', () => {
        const a = parseFlexDate('1880-05-01')!;
        a.year = 1;
        expect(parseFlexDate('1880-05-01')!.year).toBe(1880);
    });
});
