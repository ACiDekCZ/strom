/**
 * The tree of the round-trip app → GEDCOM → Strom Research → app (spec 170 U3,
 * src/__tests__/ged-houses-research.test.ts): fictional Bělokamen and Hvozdnice,
 * every word a person can say about a house, and a name whose emoji, combining
 * marks and CJK fall right at the line's CONC cut.
 */
import type { HouseUserData, Person, PersonId, StromData } from '../../types.js';
import { STROM_DATA_VERSION } from '../../types.js';

function person(id: string, first: string, last: string, gender: Person['gender'], o: Partial<Person> = {}): Person {
    return { id: id as PersonId, firstName: first, lastName: last, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...o };
}

/**
 * A value's line holds 200 bytes (the exporter's MAX_VALUE_BYTES): "U Prouzalů " is 12, 62 CJK characters fill it
 * to 198, the emoji family crosses the cut, a combining mark and a character beyond the BMP follow.
 */
export const HOUSE_ROUNDTRIP_NAME = 'U Prouzalů ' + '家族'.repeat(31) + '👨‍👩‍👧' + 'ạ̈' + '𠮷' + ' na návsi';

export const HOUSE_ROUNDTRIP_HOUSES: Record<string, HouseUserData> = {
    'belokamen|16': {
        name: HOUSE_ROUNDTRIP_NAME, merged: ['belokamen|9'], split: ['belokamen|61'],
        location: { lat: 49.5, lng: 15.2, how: 'manual' }, revealInOutputs: ['E3', 'E7'], hideLocation: true,
    },
    'hvozdnice|3': { location: { lat: 49.612345, lng: 15.654321, how: 'confirmed' } },
};

export function houseRoundTripTree(): StromData {
    const persons = [
        person('svatobor', 'Svatobor', 'Prouzal', 'male', {
            birthPlace: 'Bělokamen', birthAddress: 'čp. 9', birthDate: '1820-03-02',
            deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1890-11-01',
            childIds: ['hostivit'] as PersonId[],
        }),
        person('hostivit', 'Hostivít', 'Prouzal', 'male', {
            birthPlace: 'Bělokamen', birthAddress: 'čp. 9', birthDate: '1848',
            deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1910',
            parentIds: ['svatobor'] as PersonId[],
        }),
        person('drahoslav', 'Drahoslav', 'Kořínek', 'male', { birthPlace: 'Bělokamen', birthAddress: 'čp. 61', birthDate: '1852', deathDate: '1911' }),
        person('kapradin', 'Kapradin', 'Trnovec', 'male', { birthPlace: 'Hvozdnice', birthAddress: 'čp. 3', birthDate: '1880', deathDate: '1931' }),
    ];
    return {
        version: STROM_DATA_VERSION,
        persons: Object.fromEntries(persons.map(p => [p.id, p])),
        partnerships: {},
        houses: structuredClone(HOUSE_ROUNDTRIP_HOUSES),
    } as StromData;
}
