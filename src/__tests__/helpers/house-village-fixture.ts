/** The village of the house tests (spec 030 §15, spec 145 T9): a fictional family in Bělokamen and Mlýnkovice. */
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../../types.js';

export function person(id: string, first: string, last: string, gender: Person['gender'], o: Partial<Person> = {}): Person {
    return { id: id as PersonId, firstName: first, lastName: last, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...o };
}

export function union(id: string, a: string, b: string, children: string[], o: Partial<Partnership> = {}): Partnership {
    return { id: id as PartnershipId, person1Id: a as PersonId, person2Id: b as PersonId, childIds: children as PersonId[], status: 'married', ...o };
}

/**
 * Svatobor Prouzal (1801 čp. 9, † 1856 čp. 16) ∞ 1830 Radegunda (from Mlýnkovice čp. 8)
 *   └ Hostivít Prouzal (1838 čp. 16, census 1880 čp. 16, † 1901 čp. 16) ∞ 1862 Kunhuta Kvitelková (1840, Mlýnkovice čp. 8)
 *       └ Lubor Prouzal (1866 čp. 16, † 1934 čp. 16)
 * Dobromil Kvitelka (1810 Mlýnkovice čp. 8, † 1874 Mlýnkovice čp. 8). Vratislav Hejl (1862 Zálesí, no house).
 */
export function village(): StromData {
    const persons = [
        person('svatobor', 'Svatobor', 'Prouzal', 'male', {
            birthPlace: 'Bělokamen', birthAddress: 'čp. 9', birthDate: '1801', deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1856',
            partnerships: ['u1' as PartnershipId], childIds: ['hostivit'] as PersonId[],
        }),
        person('radegunda', 'Radegunda', 'Prouzalová', 'female', {
            birthPlace: 'Mlýnkovice', birthAddress: 'čp. 8', birthDate: '1806', partnerships: ['u1' as PartnershipId], childIds: ['hostivit'] as PersonId[],
        }),
        person('hostivit', 'Hostivít', 'Prouzal', 'male', {
            birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1838', deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1901',
            parentIds: ['svatobor', 'radegunda'] as PersonId[], partnerships: ['u2' as PartnershipId], childIds: ['lubor'] as PersonId[],
            events: [{ id: 'e-host-census', type: 'census', place: 'Bělokamen', address: 'čp. 16', date: '1880' }],
        }),
        person('kunhuta', 'Kunhuta', 'Kvitelková', 'female', {
            birthPlace: 'Mlýnkovice', birthAddress: 'čp. 8', birthDate: '1840', partnerships: ['u2' as PartnershipId], childIds: ['lubor'] as PersonId[],
        }),
        person('lubor', 'Lubor', 'Prouzal', 'male', {
            birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1866', deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1934',
            parentIds: ['hostivit', 'kunhuta'] as PersonId[],
        }),
        person('dobromil', 'Dobromil', 'Kvitelka', 'male', {
            birthPlace: 'Mlýnkovice', birthAddress: 'čp. 8', birthDate: '1810', deathPlace: 'Mlýnkovice', deathAddress: 'čp. 8', deathDate: '1874',
        }),
        person('vratislav', 'Vratislav', 'Hejl', 'male', { birthPlace: 'Zálesí', birthDate: '1862' }),
    ];
    return {
        persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'],
        partnerships: {
            u1: union('u1', 'svatobor', 'radegunda', ['hostivit'], { startDate: '1830', startPlace: 'Bělokamen', address: 'čp. 9' }),
            u2: union('u2', 'hostivit', 'kunhuta', ['lubor'], { startDate: '1862', startPlace: 'Bělokamen', address: 'čp. 16' }),
        } as StromData['partnerships'],
        houses: { 'belokamen|16': { merged: ['belokamen|9'] } },
    };
}
