/**
 * Shared time on the Timeline (spec 164 §4, K1.4): what the lives of the
 * person X and a relative Y had in common, said from X, by every rule in
 * order; an estimated birth, the last record for an unknown death, the
 * living, a protected living person, a birth and death in one year. On a
 * fixed clock. Fictional people only.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { sharedTime } from '../timeline.js';
import { livingPersonIds } from '../privacy.js';
import type { Person, PersonId, StromData } from '../types.js';

const NOW = new Date('2026-06-15T10:30:00.000Z');

interface Life { born?: string; died?: string; first?: string; last?: string; deceased?: boolean; children?: string[] }

function data(people: Record<string, Life>): StromData {
    const persons: Record<string, Person> = {};
    for (const [id, l] of Object.entries(people)) {
        persons[id] = {
            id: id as PersonId, firstName: l.first ?? 'Kvirin', lastName: l.last ?? 'Lísek', gender: 'male', isPlaceholder: false,
            partnerships: [], parentIds: [], childIds: (l.children ?? []) as PersonId[],
            ...(l.born ? { birthDate: l.born } : {}), ...(l.died ? { deathDate: l.died } : {}),
            ...(l.deceased ? { isDeceased: true } : {}),
        } as Person;
    }
    for (const p of Object.values(persons)) for (const ch of p.childIds) persons[ch]?.parentIds.push(p.id);
    return { version: 13, persons, partnerships: {} } as StromData;
}

const st = (x: Life, y: Life, extra: Record<string, Life> = {}) => sharedTime(data({ x, y, ...extra }), 'x', 'y', NOW);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

describe('sharedTime (spec 164 §4)', () => {
    it('never met: the lives do not overlap', () => {
        expect(st({ born: '1870', died: '1944' }, { born: '1786', died: '1841' })).toEqual({ kind: 'never' });
        expect(st({ born: '1870', died: '1944' }, { born: '1950' })).toEqual({ kind: 'never' });
    });

    it('both living', () => {
        expect(st({ born: '1960' }, { born: '1990-04-02' })).toEqual({ kind: 'bothLiving' });
    });

    it('a death unknown: together until the last record, at least', () => {
        // Y died, no death date; the last record is a child's birth in 1840.
        const r = st({ born: '1830', died: '1900' }, { born: '1800', deceased: true, children: ['c'] }, { c: { born: '1840' } });
        expect(r).toEqual({ kind: 'together', years: 10, approx: false, atLeast: true });
        // The same from the other side: X's own death is the unknown one.
        const r2 = st({ born: '1820', deceased: true, children: ['c'] }, { born: '1830', died: '1890' }, { c: { born: '1850' } });
        expect(r2).toEqual({ kind: 'together', years: 20, approx: false, atLeast: true });
    });

    it('a death unknown and no record after the birth: when Y was born, not "at least 0 years"', () => {
        expect(st({ born: '1830', died: '1900' }, { born: '1860', deceased: true })).toEqual({ kind: 'born', age: 30, approx: false });
    });

    it('Y born and dead during X’s life: together, the length of Y’s life', () => {
        expect(st({ born: '1870', died: '1944' }, { born: '1898', died: '1916' })).toEqual({ kind: 'together', years: 18, approx: false });
    });

    it('Y born during X’s life: X’s age then', () => {
        expect(st({ born: '1870', died: '1944' }, { born: '1895', died: '1980' })).toEqual({ kind: 'born', age: 25, approx: false });
        // X living.
        expect(st({ born: '1950-03-10' }, { born: '1980-02-01', died: '2030' })?.kind).toBe('born');
        expect(st({ born: '1950-03-10' }, { born: '1980-02-01', died: '2020-01-01' })).toEqual({ kind: 'together', years: 39, approx: false });
        expect(st({ born: '1950-03-10' }, { born: '1980-02-01' })).toEqual({ kind: 'bothLiving' });
    });

    it('Y dead during X’s life, born before: X’s age then (dates count as ageBetween does)', () => {
        expect(st({ born: '1870', died: '1944' }, { born: '1843', died: '1901' })).toEqual({ kind: 'died', age: 31, approx: false });
        expect(st({ born: '1870-05-20', died: '1944' }, { born: '1843', died: '1875-05-19' })).toEqual({ kind: 'died', age: 4, approx: false });
        expect(st({ born: '1870-05-20', died: '1944' }, { born: '1843', died: '1875-05-20' })).toEqual({ kind: 'died', age: 5, approx: false });
        // X living.
        expect(st({ born: '1950' }, { born: '1920', died: '1990' })).toEqual({ kind: 'died', age: 40, approx: false });
    });

    it('Y dead in the year X was born', () => {
        expect(st({ born: '1870', died: '1944' }, { born: '1868', died: '1870' })).toEqual({ kind: 'diedBirthYear' });
        expect(st({ born: '1870-03-01', died: '1944' }, { born: '1868', died: '1870-12-01' })).toEqual({ kind: 'diedBirthYear' });
    });

    it('Y’s life holds X’s: together, the length of X’s life', () => {
        expect(st({ born: '1900', died: '1910' }, { born: '1850', died: '1950' })).toEqual({ kind: 'together', years: 10, approx: false });
        // Y living, X dead.
        expect(st({ born: '1990', died: '2000' }, { born: '1960' })).toEqual({ kind: 'together', years: 10, approx: false });
    });

    it('an estimated birth of X or Y is approximate', () => {
        expect(st({ born: '~1870', died: '1944' }, { born: '1843', died: '1901' })).toEqual({ kind: 'died', age: 31, approx: true });
        expect(st({ born: '1870', died: '1944' }, { born: '~1895', died: '1980' })).toEqual({ kind: 'born', age: 25, approx: true });
    });

    it('nothing without a birth year, for a protected file\'s living person or someone not in the tree', () => {
        expect(st({ born: '1870', died: '1944' }, { died: '1901' })).toBeNull();
        expect(st({ died: '1944' }, { born: '1843', died: '1901' })).toBeNull();
        expect(sharedTime(data({ x: { born: '1900' } }), 'x', 'nobody', NOW)).toBeNull();
        // A protected file (its own word, spec 166 K2.8): its living get no shared time, whatever their names.
        const prot = (x: Life, y: Life) => {
            const d = data({ x, y });
            return sharedTime(d, 'x', 'y', NOW, { living: livingPersonIds(d, NOW.getFullYear()), protectedFile: true });
        };
        expect(prot({ born: '1950' }, { born: '1980', first: 'K.', last: 'L.' })).toBeNull();
        expect(prot({ born: '1950', first: 'Living person', last: '' }, { born: '1920', died: '1990' })).toBeNull();
        expect(prot({ born: '1870', died: '1944' }, { born: '1843', died: '1901' })).toEqual({ kind: 'died', age: 31, approx: false });
    });

    it('the own tree: a real "K. L." is a person like any other (no guess from the name, spec 166 K2.8)', () => {
        expect(st({ born: '1950' }, { born: '1980', first: 'K.', last: 'L.' })).toEqual({ kind: 'bothLiving' });
        expect(st({ born: '1950', first: 'K', last: '' }, { born: '1920', died: '1990' })).toEqual({ kind: 'died', age: 40, approx: false });
    });

    it('reads the clock when no day is given', () => {
        expect(sharedTime(data({ x: { born: '1960' }, y: { born: '1920', died: '1990' } }), 'x', 'y')).toEqual({ kind: 'died', age: 30, approx: false });
    });
});
