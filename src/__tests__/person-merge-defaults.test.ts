import { describe, it, expect } from 'vitest';
import type { Person, PersonId, StromData } from '../types.js';
import {
    personRichness, defaultKeep, defaultConflictChoice, datePrecision, namesNotTaken,
} from '../person-merge-defaults.js';

/**
 * Spec 178 §9: the person merge's defaults. The richer person is kept; a
 * conflicting value with a source or a confirmation wins, then the more
 * precise date, then the richer person's name, else the kept one's.
 */

const P = (id: string, extra: Partial<Person> = {}): Person => ({
    id: id as PersonId, firstName: 'Halvar', lastName: 'Quennby', gender: 'male', isPlaceholder: false,
    partnerships: [], parentIds: [], childIds: [], ...extra,
});

function tree(persons: Person[]): StromData {
    return {
        persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'],
        partnerships: {} as StromData['partnerships'],
        sources: { s1: { id: 's1', title: 'Matrika Ostrovidov' } } as unknown as StromData['sources'],
    };
}

describe('personRichness and the person kept', () => {
    it('counts fields, links, citations and events', () => {
        const empty = P('a', { lastName: '' });
        const full = P('b', { birthDate: '1851-08-10', birthPlace: 'Ostrovidov', parentIds: ['x' as PersonId],
            sourceIds: ['s1'], events: [{ id: 'e1', type: 'occupation', note: 'kovář' }] as Person['events'] });
        const data = tree([empty, full]);
        expect(personRichness(data, empty)).toBe(1);
        // first name, surname, birth date, birth place, a parent, a citation, an event
        expect(personRichness(data, full)).toBe(7);
    });

    it('keeps the richer person; on a tie the one opened from', () => {
        const empty = P('a', { lastName: 'Quenby' });
        const full = P('b', { birthDate: '1851-08-10' });
        const data = tree([empty, full]);
        expect(defaultKeep(data, empty, full).id).toBe('b');
        expect(defaultKeep(data, full, empty).id).toBe('b');
        const twin = P('c', { birthDate: '1851' });
        expect(defaultKeep(data, full, twin).id).toBe('b');
        expect(defaultKeep(data, twin, full).id).toBe('c');
    });
});

describe('defaultConflictChoice', () => {
    it('the more precise date: 10. 8. 1851 over 1851, either side', () => {
        const day = P('a', { birthDate: '1851-08-10' });
        const year = P('b', { birthDate: '1851' });
        const data = tree([day, year]);
        expect(defaultConflictChoice(data, day, year, 'birthDate')).toEqual({ choice: 'keep', why: 'precise' });
        expect(defaultConflictChoice(data, year, day, 'birthDate')).toEqual({ choice: 'other', why: 'precise' });
    });

    it('precision: a day, a month, a year, then an estimate or a range', () => {
        expect(datePrecision('1851-08-10')).toBe(3);
        expect(datePrecision('1851-08')).toBe(2);
        expect(datePrecision('1851')).toBe(1);
        expect(datePrecision('~1851')).toBe(0);
        expect(datePrecision('1850..1852')).toBe(0);
        expect(datePrecision(undefined)).toBe(-1);
    });

    it('a source beats precision', () => {
        const cited = P('a', { birthDate: '1851', birthSourceIds: ['s1'] });
        const precise = P('b', { birthDate: '1851-08-10' });
        const data = tree([cited, precise]);
        expect(defaultConflictChoice(data, precise, cited, 'birthDate')).toEqual({ choice: 'other', why: 'source' });
        expect(defaultConflictChoice(data, cited, precise, 'birthDate')).toEqual({ choice: 'keep', why: 'source' });
    });

    it('a citation of a source the tree does not have does not count', () => {
        const ghost = P('a', { birthDate: '1851', birthSourceIds: ['gone'] });
        const precise = P('b', { birthDate: '1851-08-10' });
        const data = tree([ghost, precise]);
        expect(defaultConflictChoice(data, ghost, precise, 'birthDate')).toEqual({ choice: 'other', why: 'precise' });
    });

    it('Quennby with a source over Quenby, even from the poorer person', () => {
        const berg = P('a', { lastName: 'Quennby', sourceIds: ['s1'] });
        const quenby = P('b', { lastName: 'Quenby', birthDate: '1851', birthPlace: 'Ostrovidov', childIds: ['k' as PersonId] });
        const data = tree([berg, quenby]);
        expect(defaultConflictChoice(data, quenby, berg, 'lastName')).toEqual({ choice: 'other', why: 'source' });
        expect(defaultConflictChoice(data, berg, quenby, 'lastName')).toEqual({ choice: 'keep', why: 'source' });
    });

    it('a confirmed value wins', () => {
        const confirmed = P('a', { birthPlace: 'Ostrovidov', confirmed: { birth: { at: '2026-01-05' } } });
        const plain = P('b', { birthPlace: 'Ostrovidy', birthDate: '1851-08-10', childIds: ['k' as PersonId] });
        const data = tree([confirmed, plain]);
        expect(defaultConflictChoice(data, plain, confirmed, 'birthPlace')).toEqual({ choice: 'other', why: 'confirmed' });
        // A strong status of the research counts as a confirmation too; a lead does not.
        const proven = P('c', { birthPlace: 'Ostrovidov', birthStatus: 'proven' });
        const lead = P('d', { birthPlace: 'Ostrovidov', birthStatus: 'lead' });
        expect(defaultConflictChoice(tree([plain, proven]), plain, proven, 'birthPlace')).toEqual({ choice: 'other', why: 'confirmed' });
        expect(defaultConflictChoice(tree([plain, lead]), plain, lead, 'birthPlace')).toEqual({ choice: 'keep', why: null });
    });

    it('a confirmation that no longer fits the value does not count', () => {
        const stale = P('a', { birthPlace: 'Ostrovidov', confirmed: { birth: { at: '2026-01-05', value: 'Jinde' } } });
        const plain = P('b', { birthPlace: 'Ostrovidy' });
        const data = tree([stale, plain]);
        expect(defaultConflictChoice(data, plain, stale, 'birthPlace')).toEqual({ choice: 'keep', why: null });
    });

    it('both or neither backed: the next rule decides', () => {
        const a = P('a', { birthDate: '1851', birthSourceIds: ['s1'] });
        const b = P('b', { birthDate: '1851-08-10', birthSourceIds: ['s1'] });
        const data = tree([a, b]);
        expect(defaultConflictChoice(data, a, b, 'birthDate')).toEqual({ choice: 'other', why: 'precise' });
    });

    it('a name from the richer person, a place stays the kept one', () => {
        const poor = P('a', { firstName: 'Halvard', birthPlace: 'Ostrovidy' });
        const rich = P('b', { birthPlace: 'Ostrovidov', parentIds: ['x' as PersonId], childIds: ['k' as PersonId] });
        const data = tree([poor, rich]);
        expect(defaultConflictChoice(data, poor, rich, 'firstName')).toEqual({ choice: 'other', why: 'richer' });
        expect(defaultConflictChoice(data, rich, poor, 'firstName')).toEqual({ choice: 'keep', why: 'richer' });
        expect(defaultConflictChoice(data, poor, rich, 'birthPlace')).toEqual({ choice: 'keep', why: null });
    });
});

describe('namesNotTaken', () => {
    const conflicts = [
        { field: 'lastName', keepValue: 'Quennby', otherValue: 'Quenby' },
        { field: 'birthDate', keepValue: '1851-08-10', otherValue: '1851' },
    ];

    it('the losing form of the name, once', () => {
        const keep = P('a');
        expect(namesNotTaken(keep, conflicts, new Map([['lastName', 'keep']]))).toEqual(['Halvar Quenby']);
        expect(namesNotTaken(keep, conflicts, new Map([['lastName', 'other']]))).toEqual(['Halvar Quennby']);
        expect(namesNotTaken(P('a', { nameVariants: ['quenby'] }), conflicts, new Map([['lastName', 'keep']]))).toEqual([]);
    });

    it('never a date, never the name the person ends with', () => {
        const keep = P('a', { firstName: 'Halvar' });
        const both = [{ field: 'firstName', keepValue: 'Halvar', otherValue: 'Quennby' }, conflicts[0]];
        // "Quennby" lost as a first name is the surname kept: not another form.
        expect(namesNotTaken(keep, both, new Map([['firstName', 'keep'], ['lastName', 'keep']]))).toEqual(['Halvar Quenby']);
    });
});
