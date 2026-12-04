/**
 * The Quastlinger tree of spec 166 C19 / X2: years known only as estimates or
 * bounds, and a union of partners who never married. All people are invented.
 */

import type { Gender, Partnership, PartnershipId, Person, PersonId, StromData } from '../../types.js';

function p(id: string, first: string, last: string, gender: Gender, o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: last, gender, isPlaceholder: false,
        parentIds: [], childIds: [], partnerships: [], ...o,
    } as Person;
}


/**
 * Brunhart Quastlinger, born about 1798 in Altweil, and Lisandra Fenchelmoor (born 1802–1804, died before
 * 1850), married 1823; three children, the last born about 1829; the son Taddeo and Quirina with two
 * children. Lisandra's father Ansgarius (about 1775) makes the small lineage Fenchelmoor.
 */
export function quastTree(): StromData {
    const people: Person[] = [
        p('brunhart', 'Brunhart', 'Quastlinger', 'male', { birthDate: '~1798', birthPlace: 'Altweil', deathDate: '1861-01-17', deathPlace: 'Altweil',
            partnerships: ['u1' as PartnershipId], childIds: ['taddeo', 'mirabel', 'jorinde'] as PersonId[] }),
        p('lisandra', 'Lisandra', 'Fenchelmoor', 'female', { birthDate: '1802..1804', birthPlace: 'Altweil', deathDate: '<1850', deathPlace: 'Altweil',
            partnerships: ['u1' as PartnershipId], parentIds: ['ansgarius'] as PersonId[], childIds: ['taddeo', 'mirabel', 'jorinde'] as PersonId[] }),
        p('ansgarius', 'Ansgarius', 'Fenchelmoor', 'male', { birthDate: '~1775', deathDate: '1840', childIds: ['lisandra'] as PersonId[] }),
        p('taddeo', 'Taddeo', 'Quastlinger', 'male', { birthDate: '1825-03-14', birthPlace: 'Altweil', deathDate: '1899', deathPlace: 'Neustein',
            parentIds: ['brunhart', 'lisandra'] as PersonId[], partnerships: ['u2' as PartnershipId], childIds: ['bonifaz', 'edeltraut'] as PersonId[] }),
        p('mirabel', 'Mirabel', 'Quastlinger', 'female', { birthDate: '1827', deathDate: '1900', parentIds: ['brunhart', 'lisandra'] as PersonId[] }),
        p('jorinde', 'Jorinde', 'Quastlinger', 'female', { birthDate: '~1829', deathDate: '>1880', parentIds: ['brunhart', 'lisandra'] as PersonId[],
            partnerships: ['u3' as PartnershipId] }),
        p('kasimiro', 'Kasimiro', 'Brunhart', 'male', { birthDate: '1826', deathDate: '1890', partnerships: ['u3' as PartnershipId] }),
        p('quirina', 'Quirina', 'Ludmira', 'female', { birthDate: '1830', deathDate: '1910', partnerships: ['u2' as PartnershipId],
            childIds: ['bonifaz', 'edeltraut'] as PersonId[] }),
        p('bonifaz', 'Bonifaz', 'Quastlinger', 'male', { birthDate: '1851', deathDate: '1920', birthPlace: 'Neustein', parentIds: ['taddeo', 'quirina'] as PersonId[] }),
        p('edeltraut', 'Edeltraut', 'Quastlinger', 'female', { birthDate: '1853', deathDate: '1930', birthPlace: 'Neustein', parentIds: ['taddeo', 'quirina'] as PersonId[] }),
    ];
    const unions: Partnership[] = [
        { id: 'u1' as PartnershipId, person1Id: 'brunhart' as PersonId, person2Id: 'lisandra' as PersonId, status: 'married', startDate: '1823', startPlace: 'Altweil',
            childIds: ['taddeo', 'mirabel', 'jorinde'] as PersonId[] },
        { id: 'u2' as PartnershipId, person1Id: 'taddeo' as PersonId, person2Id: 'quirina' as PersonId, status: 'married', startDate: '1850-06-02', startPlace: 'Altweil',
            childIds: ['bonifaz', 'edeltraut'] as PersonId[] },
        // Jorinde and Kasimiro lived together unmarried.
        { id: 'u3' as PartnershipId, person1Id: 'kasimiro' as PersonId, person2Id: 'jorinde' as PersonId, status: 'partners', startDate: '1852',
            childIds: [] },
    ];
    return {
        persons: Object.fromEntries(people.map(x => [x.id, x])) as StromData['persons'],
        partnerships: Object.fromEntries(unions.map(x => [x.id, x])) as StromData['partnerships'],
    } as StromData;
}
