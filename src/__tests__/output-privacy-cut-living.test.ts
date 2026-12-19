/**
 * A cut's living judged by the whole tree it is from (N4 of the 3.39/1.44 check): the research's
 * `strom export gedcom --person … --living omit` kept two people more (891 × 889) than the app's
 * "Family tree of a person" with Leave out the living. A great-aunt and her husband with no dates
 * of their own are dated only by their daughter born 1860, who is not in the cut: by the cut alone
 * they may be living, by the whole tree they are not. Invented people, fixed clock.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cutLivingIds, protectForOutput } from '../output-privacy.js';
import { privacyMarkFor } from '../privacy.js';
import { extractSubtree } from '../subtree.js';
import type { PersonId, StromData } from '../types.js';

const YEAR = 2026;

/**
 * Gorlan Vetch (1835–1900) × Imbra (1840–1910); children Pell Vetch (1862–1930) and Wenna (no dates).
 * Wenna × Tobrik Ashel (no dates): daughter Sabeth Ashel b. 1860.
 * Pell × Orla: son Corvin Vetch (1890–1960); Corvin's daughter Lysa Vetch b. 1990 (living).
 */
function tree(): StromData {
    const p = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    return {
        version: 28,
        persons: {
            g1: { ...p, id: 'g1', firstName: 'Gorlan', lastName: 'Vetch', gender: 'male', birthDate: '1835', deathDate: '1900', partnerships: ['u0'], childIds: ['p1', 'w1'] },
            g2: { ...p, id: 'g2', firstName: 'Imbra', lastName: 'Vetch', gender: 'female', birthDate: '1840', deathDate: '1910', partnerships: ['u0'], childIds: ['p1', 'w1'] },
            p1: { ...p, id: 'p1', firstName: 'Pell', lastName: 'Vetch', gender: 'male', birthDate: '1862', deathDate: '1930', parentIds: ['g1', 'g2'], partnerships: ['u1'], childIds: ['c1'] },
            o1: { ...p, id: 'o1', firstName: 'Orla', lastName: 'Vetch', gender: 'female', birthDate: '1865', deathDate: '1940', partnerships: ['u1'], childIds: ['c1'] },
            w1: { ...p, id: 'w1', firstName: 'Wenna', lastName: 'Vetch', gender: 'female', parentIds: ['g1', 'g2'], partnerships: ['u2'], childIds: ['s1'] },
            t1: { ...p, id: 't1', firstName: 'Tobrik', lastName: 'Ashel', gender: 'male', partnerships: ['u2'], childIds: ['s1'] },
            s1: { ...p, id: 's1', firstName: 'Sabeth', lastName: 'Ashel', gender: 'female', birthDate: '1860', parentIds: ['w1', 't1'] },
            c1: { ...p, id: 'c1', firstName: 'Corvin', lastName: 'Vetch', gender: 'male', birthDate: '1890', deathDate: '1960', parentIds: ['p1', 'o1'], childIds: ['l1'] },
            l1: { ...p, id: 'l1', firstName: 'Lysa', lastName: 'Vetch', gender: 'female', birthDate: '1990', parentIds: ['c1'] },
        },
        partnerships: {
            u0: { id: 'u0', person1Id: 'g1', person2Id: 'g2', childIds: ['p1', 'w1'] },
            u1: { id: 'u1', person1Id: 'p1', person2Id: 'o1', childIds: ['c1'] },
            u2: { id: 'u2', person1Id: 't1', person2Id: 'w1', childIds: ['s1'] },
        },
    } as unknown as StromData;
}

/** Lysa's family tree without the great-aunt's daughter (as a person's family tree cuts it). */
function cut(whole: StromData): StromData {
    const ids = new Set(['l1', 'c1', 'p1', 'o1', 'g1', 'g2', 'w1', 't1'] as PersonId[]);
    return { version: whole.version, ...extractSubtree(whole, ids) };
}

beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
});
afterAll(() => vi.useRealTimers());

describe('a cut judged by its whole tree (N4)', () => {
    it('the cut alone takes the undated great-aunt and her husband for living; the whole tree does not', () => {
        const whole = tree();
        const part = cut(whole);
        expect(part.persons['s1' as PersonId]).toBeUndefined();
        expect(part.persons['w1' as PersonId]).toBeDefined();
        const byCut = protectForOutput(part, 'omit', 'gedcom', { year: YEAR });
        expect(Object.keys(byCut.persons).filter(id => !byCut.persons[id as PersonId].isPlaceholder).sort())
            .toEqual(['c1', 'g1', 'g2', 'o1', 'p1']);
        expect([...cutLivingIds(part, whole, YEAR)].sort()).toEqual(['l1']);
    });

    it('Leave out the living keeps them with the whole tree given, and leaves out the living one only', () => {
        const whole = tree();
        const part = cut(whole);
        const out = protectForOutput(part, 'omit', 'gedcom', { year: YEAR, whole });
        const kept = Object.keys(out.persons).filter(id => !out.persons[id as PersonId].isPlaceholder).sort();
        expect(kept).toEqual(['c1', 'g1', 'g2', 'o1', 'p1', 't1', 'w1']);
        expect(out.persons['w1' as PersonId].firstName).toBe('Wenna');
        expect(JSON.stringify(out)).not.toContain('Lysa');
        // The file's mark counts the one living left out, as the whole tree judges.
        expect(privacyMarkFor(part, 'omit', YEAR, cutLivingIds(part, whole, YEAR))).toEqual({ mode: 'omit', living: 1 });
        expect(privacyMarkFor(part, 'omit', YEAR)).toEqual({ mode: 'omit', living: 3 });
    });

    it('Initials name the great-aunt in full by the whole tree; the living one stays protected', () => {
        const whole = tree();
        const out = protectForOutput(cut(whole), 'initials', 'gedcom', { year: YEAR, whole });
        expect(out.persons['w1' as PersonId].firstName).toBe('Wenna');
        expect(out.persons['t1' as PersonId].firstName).toBe('Tobrik');
        expect(out.persons['l1' as PersonId].firstName).not.toBe('Lysa');
    });

    it('a person of the cut the whole tree does not hold is judged on the cut (never taken for dead)', () => {
        const whole = tree();
        const part = cut(whole);
        part.persons['n1' as PersonId] = { ...part.persons['l1' as PersonId], id: 'n1' as PersonId, firstName: 'Nessa', birthDate: '2001', parentIds: [] };
        expect(cutLivingIds(part, whole, YEAR).has('n1' as PersonId)).toBe(true);
        const out = protectForOutput(part, 'omit', 'gedcom', { year: YEAR, whole });
        expect(JSON.stringify(out)).not.toContain('Nessa');
    });
});
