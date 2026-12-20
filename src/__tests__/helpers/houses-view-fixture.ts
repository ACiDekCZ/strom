/**
 * A fictional tree for the Houses window's view "Show" (spec 145 T31 §1): villages Bělokamen and Hvozdnice.
 * Radhost Kvitelka (the home person) was born in Bělokamen čp. 16, his parents Dobroslava and Dobromil and her
 * parents Svatobor and Radegunda Prouzal lived there; Radhost lived in Hvozdnice čp. 5 later. Dobromil's second wife
 * Vendelína (not Radhost's mother) lived in Hvozdnice čp. 8; the Trnovec family in Bělokamen čp. 7 and čp. 40
 * (below the threshold) are no kin.
 */
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../../types.js';
import { STROM_DATA_VERSION } from '../../version.js';

function person(id: string, first: string, last: string, gender: Person['gender'], o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: last, gender,
        isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...o,
    };
}

function union(id: string, a: string, b: string, o: Partial<Partnership> = {}): Partnership {
    return { id: id as PartnershipId, person1Id: a as PersonId, person2Id: b as PersonId, childIds: [], status: 'married', ...o };
}

export function villages(): StromData {
    const persons = [
        person('svatobor', 'Svatobor', 'Prouzal', 'male', {
            refn: 'P1', birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820',
            partnerships: ['u1' as PartnershipId], childIds: ['dobroslava'] as PersonId[],
        }),
        person('radegunda', 'Radegunda', 'Prouzalová', 'female', {
            refn: 'P2', deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1890',
            partnerships: ['u1' as PartnershipId], childIds: ['dobroslava'] as PersonId[],
        }),
        person('dobroslava', 'Dobroslava', 'Prouzalová', 'female', {
            refn: 'P3', birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1850',
            parentIds: ['svatobor', 'radegunda'] as PersonId[], partnerships: ['u2' as PartnershipId], childIds: ['radhost'] as PersonId[],
        }),
        person('dobromil', 'Dobromil', 'Kvitelka', 'male', {
            refn: 'P4', deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1915',
            partnerships: ['u2', 'u3'] as PartnershipId[], childIds: ['radhost'] as PersonId[],
        }),
        person('vendelina', 'Vendelína', 'Kvitelková', 'female', {
            refn: 'P5', birthPlace: 'Hvozdnice', birthAddress: 'čp. 8', birthDate: '1860', partnerships: ['u3' as PartnershipId],
            events: [{ id: 'e-vend-res', type: 'residence', place: 'Hvozdnice', address: 'čp. 8', date: '1900' }],
        }),
        person('radhost', 'Radhost', 'Kvitelka', 'male', {
            refn: 'P6', birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1875', parentIds: ['dobroslava', 'dobromil'] as PersonId[],
            events: [{ id: 'e-radhost-res', type: 'residence', place: 'Hvozdnice', address: 'čp. 5', date: '1900' }],
        }),
        person('lubomir', 'Lubomír', 'Trnovec', 'male', {
            refn: 'P7', birthPlace: 'Bělokamen', birthAddress: 'čp. 7', birthDate: '1830', childIds: ['kresomysl'] as PersonId[],
        }),
        person('kresomysl', 'Křesomysl', 'Trnovec', 'male', {
            refn: 'P8', birthPlace: 'Bělokamen', birthAddress: 'čp. 7', birthDate: '1862', parentIds: ['lubomir'] as PersonId[],
        }),
        person('hroznata', 'Hroznata', 'Trnovec', 'male', {
            refn: 'P9', birthPlace: 'Bělokamen', birthAddress: 'čp. 40', birthDate: '1900',
        }),
    ];
    return {
        version: STROM_DATA_VERSION,
        persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'],
        partnerships: {
            u1: union('u1', 'svatobor', 'radegunda', { childIds: ['dobroslava'] as PersonId[] }),
            u2: union('u2', 'dobromil', 'dobroslava', { startDate: '1872', childIds: ['radhost'] as PersonId[] }),
            u3: union('u3', 'dobromil', 'vendelina', { startDate: '1899' }),
        } as StromData['partnerships'],
    };
}

/**
 * The research's lines in the file: G1 "Trnovci" with Lubomír in it, Křesomysl in a side branch added to it and
 * Vendelína in it only as a partner; G2 "Kvitelkové" with Radhost.
 */
export function withLines(data: StromData): StromData {
    const place = (id: string, places: NonNullable<NonNullable<Person['research']>['places']>): void => {
        data.persons[id as PersonId]!.research = { places };
    };
    data.researchDirections = {
        complete: false,
        lines: [{ id: 'G1', name: 'Trnovci', kind: 'ancestors' }, { id: 'G2', name: 'Kvitelkové', kind: 'descendants' }],
        branches: [{ id: 'B-P8', person: 'P8', line: 'G1' }],
    };
    place('lubomir', [{ role: 'line', line: 'G1' }]);
    place('kresomysl', [{ role: 'branch', branch: 'B-P8' }]);
    place('vendelina', [{ role: 'partner', line: 'G1' }]);
    place('radhost', [{ role: 'line', line: 'G2' }]);
    return data;
}

