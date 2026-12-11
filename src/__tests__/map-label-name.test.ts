/**
 * A place's name cut for a map label (mapa-obci-shluky §2, 1211): at a word's end, never ending with a
 * preposition or a word of two letters, "…" after; a name within the limit stays whole. Made-up names.
 */

import { describe, it, expect } from 'vitest';
import { labelName } from '../person-page-map.js';

describe('labelName (1211)', () => {
    it('cuts at a word\'s end, drops a short word or a preposition before "…"', () => {
        expect(labelName('Horní Lhota pod Kozím vrchem', 22)).toBe('Horní Lhota pod Kozím…');
        expect(labelName('Nová Ves u Vysokého Brodu', 16)).toBe('Nová Ves…');
        expect(labelName('Kirchdorf an der Hohen Wand', 16)).toBe('Kirchdorf…');
        expect(labelName('Wola Mała przy Lesie Dużym', 12)).toBe('Wola Mała…');
    });

    it('keeps a name within the limit; cuts a long single word inside it', () => {
        expect(labelName('Mlhovec', 16)).toBe('Mlhovec');
        expect(labelName('Pstružečná Ves', 14)).toBe('Pstružečná Ves');
        expect(labelName('Pstružečnohlohovice', 12)).toBe('Pstružečnoh…');
        for (const max of [12, 16, 22]) {
            for (const n of ['Horní Lhota pod Kozím vrchem', 'Nová Ves u Vysokého Brodu', 'Pstružečnohlohovice nad Řekou']) {
                expect(labelName(n, max).length, `${n} ${max}`).toBeLessThanOrEqual(max);
            }
        }
    });
});
