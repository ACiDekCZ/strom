/**
 * Merge persons in Czech (3.38.0 N4): a name after a preposition follows
 * "osoby", so the name keeps its nominative ("se sloučí do osoby Jan Novák",
 * not "do Jan Novák").
 */

import { describe, it, expect, afterEach } from 'vitest';
import { setLanguage, strings } from '../strings.js';

afterEach(() => setLanguage('en'));

describe('personMerge cs: names after a preposition', () => {
    it('into and keepWhy say "osoby" before the name', () => {
        setLanguage('cs');
        const M = strings.personMerge;
        expect(M.into('Halvar Quenby', 'Halvar Quennby')).toBe('Osoba Halvar Quenby se sloučí do osoby Halvar Quennby. Vazby, prameny a fotky se přenesou.');
        expect(M.keepWhy('Halvar Quenby')).toBe('víc údajů a vazeb · otevřeno u osoby Halvar Quenby');
        // No bare name right after "do" or "z".
        for (const t of [M.into('A', 'B'), M.keepWhy('B')]) expect(t).not.toMatch(/\b(?:do|z|u) [AB]\b/);
    });
});
