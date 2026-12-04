import { describe, it, expect } from 'vitest';
import { foldText, foldSearch2, foldWithMap } from '../fulltext-fold.js';
import { foldSearch2 as foldFromSection } from '../../section-search-match.js';

describe('foldText', () => {
    it('folds case, diacritics and the letters NFD keeps whole', () => {
        expect(foldText('Mlynář')).toBe('mlynar');
        expect(foldText('MLÝN')).toBe(foldText('mlýn'));
        expect(foldText('Großhof GROẞHOF')).toBe('grosshof grosshof');
        expect(foldText('Łódź Białe')).toBe('lodz biale');
        expect(foldText('Søren Æbelø Œuvre Đurić')).toBe('soren aebelo oeuvre duric');
    });
    it('a run of white space is one space, the ends trimmed', () => {
        expect(foldText('  mlýn \n\t vyhořel  ')).toBe('mlyn vyhorel');
    });
    it('is foldSearch2 with the white space collapsed', () => {
        for (const s of ['Olšinky', 'Pfarramt Großhof', 'Białe Pole, Łódź', 'čp. 12', 'a  b', 'Đurić Søren']) {
            expect(foldText(s)).toBe(foldSearch2(s).replace(/\s+/g, ' '));
        }
        // The Research overview keeps the same function.
        expect(foldFromSection).toBe(foldSearch2);
    });
});

describe('foldWithMap', () => {
    it('folds as foldText and maps each folded character to its source', () => {
        for (const s of ['Mlynář z Brodce', '  Großhof  a\n\nŁódź ', 'Ærø', 'éte', '😀 mlýn']) {
            expect(foldWithMap(s).folded).toBe(foldText(s));
        }
        const m = foldWithMap('Groß hof');
        expect(m.folded).toBe('gross hof');
        // Both s of ß point at the ß.
        expect(m.start[3]).toBe(3);
        expect(m.start[4]).toBe(3);
        expect(m.end[4]).toBe(4);
    });
    it('a run of white space maps to the whole run', () => {
        const m = foldWithMap('a \n b');
        expect(m.folded).toBe('a b');
        expect(m.start[1]).toBe(1);
        expect(m.end[1]).toBe(4);
    });
});
