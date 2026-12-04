import { describe, it, expect } from 'vitest';
import { parseQuery, ftQueryReady } from '../fulltext-query.js';

describe('parseQuery', () => {
    it('words, folded, split at spaces, commas and semicolons', () => {
        expect(parseQuery(' Mlynář, Brodec;MLÝN ')).toEqual([
            { k: 'w', t: 'mlynar' }, { k: 'w', t: 'brodec' }, { k: 'w', t: 'mlyn' },
        ]);
        expect(parseQuery('')).toEqual([]);
        expect(parseQuery(' ,; ')).toEqual([]);
    });
    it('a phrase in "…", „…“ or “…”, with words around it', () => {
        expect(parseQuery('"mlýn vyhořel"')).toEqual([{ k: 'q', t: 'mlyn vyhorel' }]);
        expect(parseQuery('Hrotek „mlýn   vyhořel“ 1842')).toEqual([
            { k: 'w', t: 'hrotek' }, { k: 'q', t: 'mlyn vyhorel' }, { k: 'w', t: '1842' },
        ]);
        expect(parseQuery('“the mill burned”')).toEqual([{ k: 'q', t: 'the mill burned' }]);
        expect(parseQuery('„młyn spłonął”')).toEqual([{ k: 'q', t: 'mlyn splonal' }]);
    });
    it('a quote left open runs to the end', () => {
        expect(parseQuery('brodec "mlýn vyh')).toEqual([{ k: 'w', t: 'brodec' }, { k: 'q', t: 'mlyn vyh' }]);
        expect(parseQuery('"')).toEqual([]);
    });
    it('numbers of the research: P12 / P0012 a person, H22 a hypothesis, X5 a conflict', () => {
        expect(parseQuery('P12')).toEqual([{ k: 'w', t: 'p12', num: { kind: 'p', n: 12 } }]);
        expect(parseQuery('p0012')).toEqual([{ k: 'w', t: 'p0012', num: { kind: 'p', n: 12 } }]);
        expect(parseQuery('H22 X5')).toEqual([
            { k: 'w', t: 'h22', num: { kind: 'h', n: 22 } }, { k: 'w', t: 'x5', num: { kind: 'x', n: 5 } },
        ]);
        // Not a number of the research.
        expect(parseQuery('T815 12')).toEqual([{ k: 'w', t: 't815' }, { k: 'w', t: '12' }]);
    });
});

describe('ftQueryReady', () => {
    it('other types from a word of three characters, a phrase or a number', () => {
        expect(ftQueryReady(parseQuery('ml'))).toBe(false);
        expect(ftQueryReady(parseQuery('ml br'))).toBe(false);
        expect(ftQueryReady(parseQuery('mly'))).toBe(true);
        expect(ftQueryReady(parseQuery('"ml"'))).toBe(true);
        expect(ftQueryReady(parseQuery('P1'))).toBe(true);
        expect(ftQueryReady([])).toBe(false);
        // Punctuation does not count: a house number is the houses' and the people's.
        expect(ftQueryReady(parseQuery('čp. 9'))).toBe(false);
        expect(ftQueryReady(parseQuery('čp. 12'))).toBe(false);
        expect(ftQueryReady(parseQuery('čp. 123'))).toBe(true);
    });
});
