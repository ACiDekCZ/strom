import { describe, it, expect } from 'vitest';
import { researchLosesOf, withMarriageOrderOf } from '../research-link.js';
import type { StromData, Person, PersonId, PartnershipId, HouseId } from '../types.js';

/** What an older research does not keep (prod 3.33.0 N3, cross-version N2). Invented names. */

const P = (id: string, extra: Partial<Person> = {}): Person =>
    ({ id: id as PersonId, firstName: id, lastName: 'Novák', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra }) as Person;

function tree(extra: Partial<StromData> = {}, josef: Partial<Person> = {}): StromData {
    return {
        persons: { josef: P('josef', { partnerships: ['u1', 'u2'] as PartnershipId[], ...josef }) } as StromData['persons'],
        partnerships: {},
        ...extra,
    } as StromData;
}

const F137 = ['family.alone', 'person.titles', 'person.marriedSurname'];
const F138 = [...F137, 'house', 'person.marriageOrder'];

describe('researchLosesOf', () => {
    it('nothing when the features are not known', () => {
        expect(researchLosesOf(tree({}, { marriageOrderManual: true }), null)).toEqual([]);
    });
    it('1.37: an order of marriages set by hand, house names and hidden house locations stay here', () => {
        const houses = { A1: { name: 'U Prouzalů' } } as unknown as StromData['houses'];
        expect(researchLosesOf(tree({ houses }, { marriageOrderManual: true }), F137)).toEqual(['houses', 'order']);
        const hidden = { A1: { hideLocation: true } } as unknown as StromData['houses'];
        expect(researchLosesOf(tree({ houses: hidden }), F137)).toEqual(['houses']);
        // A house joined to another only: the GEDCOM carries no name, nothing said.
        const joined = { A1: { merged: ['A2' as HouseId] } } as unknown as StromData['houses'];
        expect(researchLosesOf(tree({ houses: joined }), F137)).toEqual([]);
    });
    it('1.38 keeps them; 1.12 loses titles too', () => {
        const houses = { A1: { name: 'U Prouzalů' } } as unknown as StromData['houses'];
        expect(researchLosesOf(tree({ houses }, { marriageOrderManual: true }), F138)).toEqual([]);
        expect(researchLosesOf(tree({}, { titleBefore: 'Ing.', marriageOrderManual: true }), ['family.alone'])).toEqual(['titles', 'order']);
    });
});

describe('withMarriageOrderOf', () => {
    const research = tree();
    it('takes the order, its mark and the time of the edit', () => {
        const here = tree({}, { partnerships: ['u2', 'u1'] as PartnershipId[], marriageOrderManual: true, changedAt: '2026-11-29T10:00:00Z' });
        const out = withMarriageOrderOf(research, here);
        expect(out.persons['josef' as PersonId]).toBe(here.persons['josef' as PersonId]);
        expect(research.persons['josef' as PersonId].partnerships).toEqual(['u1', 'u2']);
    });
    it('a person with any other change is left as the research has it', () => {
        const here = tree({}, { partnerships: ['u2', 'u1'] as PartnershipId[], marriageOrderManual: true, birthPlace: 'Čáslav' });
        expect(withMarriageOrderOf(research, here)).toBe(research);
    });
    it('another union is no order', () => {
        const here = tree({}, { partnerships: ['u2', 'u3'] as PartnershipId[], marriageOrderManual: true });
        expect(withMarriageOrderOf(research, here)).toBe(research);
    });
});
