/**
 * Spec 178 §1 (K1.1, K1.2): Add parent / partner / child / sibling fills in
 * the surname and the birth place the family gives. Invented families only
 * (Ostrovid, Berg, Rossi).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prefillSurname, prefillBirthPlace, surnameForSex } from '../ui/relation-prefill.js';
import { setLanguage } from '../strings.js';
import type { Gender, Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import { toPersonId } from '../ids.js';

interface P { id: string; first: string; last: string; gender: Gender; birth?: string; place?: string; placeholder?: boolean }

/** A tree of these people; `unions` are [a, b, wedding place?], `children` [parentA, parentB, child]. */
function tree(people: P[], unions: [string, string, string?][] = [], children: [string, string | null, string][] = []): StromData {
    const persons: Record<PersonId, Person> = {};
    for (const p of people) {
        persons[toPersonId(p.id)] = {
            id: toPersonId(p.id), firstName: p.first, lastName: p.last, gender: p.gender,
            isPlaceholder: !!p.placeholder, partnerships: [], parentIds: [], childIds: [],
            ...(p.birth ? { birthDate: p.birth } : {}), ...(p.place ? { birthPlace: p.place } : {}),
        } as Person;
    }
    const partnerships: Record<PartnershipId, Partnership> = {};
    unions.forEach(([a, b, place], i) => {
        const id = `u${i}` as PartnershipId;
        partnerships[id] = {
            id, person1Id: toPersonId(a), person2Id: toPersonId(b), status: 'married', childIds: [],
            ...(place ? { startPlace: place } : {}),
        } as unknown as Partnership;
        persons[toPersonId(a)].partnerships.push(id);
        persons[toPersonId(b)].partnerships.push(id);
    });
    for (const [a, b, c] of children) {
        for (const parent of [a, b]) {
            if (!parent) continue;
            persons[toPersonId(parent)].childIds.push(toPersonId(c));
            persons[toPersonId(c)].parentIds.push(toPersonId(parent));
        }
    }
    return { persons, partnerships } as StromData;
}

const id = (s: string): PersonId => toPersonId(s);

describe('relation prefill on a Czech tree', () => {
    beforeAll(() => setLanguage('cs'));
    afterAll(() => setLanguage('en'));

    const family = (): StromData => tree([
        { id: 'tomas', first: 'Tomáš', last: 'Ostrovid', gender: 'male' },
        { id: 'anezka', first: 'Anežka', last: 'Ostrovidová', gender: 'female' },
        { id: 'josef', first: 'Josef', last: 'Ostrovid', gender: 'male', birth: '1880', place: 'Ostrovidov' },
        { id: 'marie', first: 'Marie', last: 'Ostrovidová', gender: 'female', birth: '1884', place: 'Vrbnička' },
    ], [['tomas', 'anezka', 'Ostrovidov']], [['tomas', 'anezka', 'josef'], ['tomas', 'anezka', 'marie']]);

    it('a child takes the father\'s surname, a daughter in the feminine form', () => {
        const data = family();
        const ctx = { personId: id('anezka'), relationType: 'child' as const, otherParentId: id('tomas') };
        expect(prefillSurname(data, ctx, 'unknown')).toEqual({ value: 'Ostrovid', from: 'father', feminine: false });
        expect(prefillSurname(data, ctx, 'male')).toEqual({ value: 'Ostrovid', from: 'father', feminine: false });
        expect(prefillSurname(data, ctx, 'female')).toEqual({ value: 'Ostrovidová', from: 'father', feminine: true });
    });

    it('without a father the mother\'s; her son gets the masculine form', () => {
        const data = family();
        const ctx = { personId: id('anezka'), relationType: 'child' as const };
        expect(prefillSurname(data, ctx, 'male')).toEqual({ value: 'Ostrovid', from: 'mother', feminine: false });
        expect(prefillSurname(data, ctx, 'female')).toEqual({ value: 'Ostrovidová', from: 'mother', feminine: false });
    });

    it('the masculine form the tree already has wins (Svobodová → Svoboda)', () => {
        const data = tree([
            { id: 'eva', first: 'Eva', last: 'Svobodová', gender: 'female' },
            { id: 'karel', first: 'Ctibor', last: 'Svoboda', gender: 'male' },
        ]);
        expect(prefillSurname(data, { personId: id('eva'), relationType: 'child' }, 'male')?.value).toBe('Svoboda');
    });

    it('a father the child\'s surname, masculine; a mother and a partner none', () => {
        const data = family();
        expect(prefillSurname(data, { personId: id('marie'), relationType: 'parent' }, 'male'))
            .toEqual({ value: 'Ostrovid', from: 'child', feminine: false });
        expect(prefillSurname(data, { personId: id('marie'), relationType: 'parent' }, 'female')).toBeNull();
        expect(prefillSurname(data, { personId: id('josef'), relationType: 'partner' }, 'female')).toBeNull();
        expect(prefillSurname(data, { personId: id('marie'), relationType: 'partner' }, 'male')).toBeNull();
    });

    it('a sibling the anchor\'s birth surname in the form for its sex', () => {
        const data = family();
        expect(prefillSurname(data, { personId: id('josef'), relationType: 'sibling' }, 'female'))
            .toEqual({ value: 'Ostrovidová', from: 'sibling', feminine: true });
        expect(prefillSurname(data, { personId: id('marie'), relationType: 'sibling' }, 'male'))
            .toEqual({ value: 'Ostrovid', from: 'sibling', feminine: false });
    });

    it('surnames of several parts and indeclinable ones keep their form', () => {
        const data = family();
        expect(surnameForSex('von Berg', 'female', data)).toEqual({ value: 'von Berg', feminine: false });
        expect(surnameForSex('Dvořáček-Hohenstein', 'female', data)).toEqual({ value: 'Dvořáček-Hohenstein', feminine: false });
        expect(surnameForSex('Macků', 'female', data)).toEqual({ value: 'Macků', feminine: false });
        expect(surnameForSex('Kočí', 'female', data)).toEqual({ value: 'Kočí', feminine: false });
        expect(surnameForSex('Nových', 'female', data)).toEqual({ value: 'Nových', feminine: false });
        expect(surnameForSex('Ostrovid', 'female', data)).toEqual({ value: 'Ostrovidová', feminine: true });
        expect(surnameForSex('Ostrovidová', 'male', data)).toEqual({ value: 'Ostrovid', feminine: false });
    });

    it('a birth place: the parents\' wedding, else the youngest sibling\'s', () => {
        const data = family();
        expect(prefillBirthPlace(data, { personId: id('tomas'), relationType: 'child', otherParentId: id('anezka') }))
            .toEqual({ value: 'Ostrovidov', from: 'parentsMarriage' });
        expect(prefillBirthPlace(data, { personId: id('josef'), relationType: 'sibling' }))
            .toEqual({ value: 'Ostrovidov', from: 'parentsMarriage' });
        // A new unknown other parent: no wedding, the youngest child of the anchor with a place.
        expect(prefillBirthPlace(data, { personId: id('tomas'), relationType: 'child' }))
            .toEqual({ value: 'Vrbnička', from: 'sibling', siblingName: 'Marie' });
        expect(prefillBirthPlace(data, { personId: id('tomas'), relationType: 'parent' })).toBeNull();
        expect(prefillBirthPlace(data, { personId: id('tomas'), relationType: 'partner' })).toBeNull();
    });

    it('a sibling: the wedding of the anchor\'s parents', () => {
        const data = tree([
            { id: 'f', first: 'Tomáš', last: 'Ostrovid', gender: 'male' },
            { id: 'm', first: 'Anežka', last: 'Ostrovidová', gender: 'female' },
            { id: 'c', first: 'Josef', last: 'Ostrovid', gender: 'male' },
        ], [['f', 'm', 'Ostrovidov']], [['f', 'm', 'c']]);
        expect(prefillBirthPlace(data, { personId: id('c'), relationType: 'sibling' }))
            .toEqual({ value: 'Ostrovidov', from: 'parentsMarriage' });
    });
});

describe('a sibling without the parents\' wedding place', () => {
    it('takes the youngest dated sibling\'s birth place, the anchor included', () => {
        const data = tree([
            { id: 'f', first: 'Halvard', last: 'Berg', gender: 'male' },
            { id: 'm', first: 'Livia', last: 'Rossi', gender: 'female' },
            { id: 'a', first: 'Solvi', last: 'Berg', gender: 'female', birth: '1902', place: 'Norhamn' },
            { id: 'b', first: 'Hugo', last: 'Berg', gender: 'male', birth: '1899', place: 'Sundby' },
        ], [['f', 'm']], [['f', 'm', 'a'], ['f', 'm', 'b']]);
        expect(prefillBirthPlace(data, { personId: id('b'), relationType: 'sibling' }))
            .toEqual({ value: 'Norhamn', from: 'sibling', siblingName: 'Solvi' });
    });
});

describe('relation prefill on a tree the Czech rules do not apply to', () => {
    beforeAll(() => setLanguage('en'));

    it('Berg, Rossi and Smith stay as they are for a daughter', () => {
        const data = tree([
            { id: 'halvard', first: 'Halvard', last: 'Berg', gender: 'male' },
            { id: 'rosa', first: 'Livia', last: 'Rossi', gender: 'female' },
            { id: 'solvi', first: 'Solvi', last: 'Rossi', gender: 'female', birth: '1902', place: 'Norhamn' },
            { id: 'ann', first: 'Ann', last: 'Smith', gender: 'female' },
        ], [], [['rosa', null, 'solvi']]);
        expect(prefillSurname(data, { personId: id('halvard'), relationType: 'child' }, 'female'))
            .toEqual({ value: 'Berg', from: 'father', feminine: false });
        expect(prefillSurname(data, { personId: id('rosa'), relationType: 'child' }, 'male'))
            .toEqual({ value: 'Rossi', from: 'mother', feminine: false });
        expect(surnameForSex('Smith', 'female', data)).toEqual({ value: 'Smith', feminine: false });
        expect(surnameForSex('Ostrovid', 'female', data)).toEqual({ value: 'Ostrovid', feminine: false });
        expect(prefillBirthPlace(data, { personId: id('rosa'), relationType: 'child' }))
            .toEqual({ value: 'Norhamn', from: 'sibling', siblingName: 'Solvi' });
    });

    it('a Polish surname takes its own feminine form on any tree', () => {
        const data = tree([{ id: 'w', first: 'Wojciech', last: 'Jaworski', gender: 'male' }]);
        expect(prefillSurname(data, { personId: id('w'), relationType: 'child' }, 'female'))
            .toEqual({ value: 'Jaworska', from: 'father', feminine: true });
    });

    it('a "?" stand-in passes on nothing', () => {
        const data = tree([
            { id: 'q', first: '?', last: '', gender: 'male', placeholder: true },
            { id: 'rosa', first: 'Livia', last: 'Rossi', gender: 'female' },
        ]);
        expect(prefillSurname(data, { personId: id('rosa'), relationType: 'child', otherParentId: id('q') }, 'male'))
            .toEqual({ value: 'Rossi', from: 'mother', feminine: false });
        expect(prefillSurname(data, { personId: id('q'), relationType: 'child' }, 'male')).toBeNull();
    });
});
