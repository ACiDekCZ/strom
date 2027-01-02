import { describe, it, expect } from 'vitest';
import { getStringsForLang } from '../strings.js';

/** The strings holding `remainsSaved`, wherever the section is. */
type Remains = { remains: (n: number, of: number) => string; remainsSaved: (n: number, of: number) => string };
function remainsOf(o: unknown): Remains | null {
    if (!o || typeof o !== 'object') return null;
    if ('remainsSaved' in o) return o as Remains;
    for (const v of Object.values(o)) { const found = remainsOf(v); if (found) return found; }
    return null;
}

describe('what is left of a damaged tree of one person', () => {
    it.each([['cs', '1 z 1 osoby', '45 z 60 osob'], ['pl', '1 z 1 osoby', '45 z 60 osób']] as const)('%s: "of one" takes the singular', (lang, one, many) => {
        const s = remainsOf(getStringsForLang(lang))!;
        for (const text of [s.remains, s.remainsSaved]) {
            expect(text(1, 1)).toContain(one);
            expect(text(45, 60)).toContain(many);
        }
    });
});
