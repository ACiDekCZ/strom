/**
 * The ancestors' path by houses (spec 145 T19 §3, §4): each ancestor's house
 * (R5: birth → first dated residence, census or death → marriage; houses
 * joined by hand are one), the path model with houses (a located house is its
 * own point, a house without a location stands at its town's point, a parent
 * and child of one house have no line between them), the generations of a
 * house and the folding of a house near its town (R6). The tree is invented:
 * the Prouzals of Bělokamen.
 */
import { describe, it, expect } from 'vitest';
import type { HouseId, Person, PersonId, PlaceGeo, StromData } from '../types.js';
import { ancestorHouse, ancestorHouses, collectHouses } from '../houses.js';
import { buildPathModel, pathFoldHouses, pathHouseGenerations, PATH_HOUSE_KEY, type PathHouse } from '../map-lines.js';
import { placeKey } from '../places.js';

function person(id: string, first: string, gender: 'male' | 'female', parents: string[], o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: gender === 'male' ? 'Prouzal' : 'Prouzalová', gender,
        isPlaceholder: false, parentIds: parents as PersonId[], childIds: [], partnerships: [], ...o,
    };
}

const id = (s: string): PersonId => s as PersonId;

describe('the house of an ancestor (R5)', () => {
    it('birth first, then the first dated residence, census or death, then a marriage', () => {
        const data: StromData = {
            persons: Object.fromEntries([
                // Born in čp. 16, later lived in čp. 4: the birth's house.
                person('svatobor', 'Svatobor', 'male', [], {
                    birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1801',
                    events: [{ id: 'e1', type: 'residence', date: '1830', place: 'Bělokamen', address: 'čp. 4' }],
                }),
                // No birth house: the earliest dated fact of residence or death (čp. 9 in 1850 before the death in čp. 4).
                person('hostivit', 'Hostivít', 'male', [], {
                    birthPlace: 'Bělokamen', birthDate: '1820', deathPlace: 'Bělokamen', deathAddress: 'čp. 4', deathDate: '1890',
                    events: [{ id: 'e2', type: 'residence', date: '1850', place: 'Bělokamen', address: 'čp. 9' }],
                }),
                // A residence without a year does not count.
                person('lubor', 'Lubor', 'male', [], {
                    events: [{ id: 'e3', type: 'residence', place: 'Bělokamen', address: 'čp. 30' }],
                }),
            ].map(p => [p.id, p])) as StromData['persons'],
            partnerships: {},
        };
        const houses = collectHouses(data);
        expect(ancestorHouse(houses, id('svatobor'))).toMatchObject({ house: { id: 'belokamen|16' }, kind: 'birth', year: 1801 });
        expect(ancestorHouse(houses, id('hostivit'))).toMatchObject({ house: { id: 'belokamen|9' }, kind: 'residence', year: 1850 });
        expect(ancestorHouse(houses, id('lubor'))).toBeNull();
        expect(ancestorHouses(houses).get(id('hostivit'))?.house.id).toBe('belokamen|9');
    });

    it('a marriage only when nothing else names a house', () => {
        const data: StromData = {
            persons: Object.fromEntries([
                person('kunhuta', 'Kunhuta', 'female', [], { birthPlace: 'Mlýnkovice', birthDate: '1840' }),
                person('dobromil', 'Dobromil', 'male', [], { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1838' }),
            ].map(p => [p.id, p])) as StromData['persons'],
            partnerships: {
                u1: {
                    id: 'u1', person1Id: id('dobromil'), person2Id: id('kunhuta'), childIds: [], status: 'married',
                    startDate: '1862', startPlace: 'Bělokamen', address: 'čp. 7',
                },
            } as unknown as StromData['partnerships'],
        };
        const houses = collectHouses(data);
        expect(ancestorHouse(houses, id('kunhuta'))).toMatchObject({ house: { id: 'belokamen|7' }, kind: 'marriage', year: 1862 });
        // The groom's birth wins over the wedding's house.
        expect(ancestorHouse(houses, id('dobromil'))).toMatchObject({ house: { id: 'belokamen|16' }, kind: 'birth' });
    });

    it('houses joined by hand are one house', () => {
        const data: StromData = {
            persons: Object.fromEntries([
                person('a', 'Ada', 'female', [], { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1900' }),
                person('b', 'Bohuslav', 'male', [], { birthPlace: 'Bělokamen', birthAddress: 'čp. 116', birthDate: '1930' }),
            ].map(p => [p.id, p])) as StromData['persons'],
            partnerships: {},
            houses: { ['belokamen|16' as HouseId]: { merged: ['belokamen|116' as HouseId] } },
        };
        const houses = collectHouses(data);
        expect(ancestorHouse(houses, id('a'))?.house.id).toBe('belokamen|16');
        expect(ancestorHouse(houses, id('b'))?.house.id).toBe('belokamen|16');
    });
});

/** T ← F (both of čp. 16), M (čp. 30 without a location); FF of čp. 16 too, MF of the town only. */
function family(): StromData {
    const persons = [
        person('t', 'Josef', 'male', ['f', 'm'], { birthPlace: 'Bělokamen', birthDate: '1892' }),
        person('f', 'Lubor', 'male', ['ff'], { birthPlace: 'Bělokamen', birthDate: '1866' }),
        person('m', 'Marta', 'female', ['mf'], { birthPlace: 'Bělokamen', birthDate: '1870' }),
        person('ff', 'Hostivít', 'male', [], { birthPlace: 'Bělokamen', birthDate: '1838' }),
        person('mf', 'Vratislav', 'male', [], { birthPlace: 'Zálesí', birthDate: '1840' }),
    ];
    return {
        persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'],
        partnerships: {},
        places: { [placeKey('Bělokamen')]: { lat: 49.5, lon: 15.5 }, [placeKey('Zálesí')]: { lat: 49.7, lon: 15.9 } },
    };
}

const town: PlaceGeo = { lat: 49.5, lon: 15.5 };
const house16: PathHouse = {
    houseId: 'belokamen|16' as HouseId, label: 'čp. 16', townPointKey: placeKey('Bělokamen'), townGeo: town,
    geo: { lat: 49.5005, lon: 15.5008 },
};
const house30: PathHouse = { houseId: 'belokamen|30' as HouseId, label: 'čp. 30', townPointKey: placeKey('Bělokamen'), townGeo: town, geo: null };
const houseOf = (p: PersonId): PathHouse | null =>
    p === 't' || p === 'f' || p === 'ff' ? house16 : p === 'm' ? house30 : null;

describe('the path by houses', () => {
    const data = family();
    const locate = (raw: string) => {
        const key = placeKey(raw);
        const geo = data.places?.[key];
        return geo ? { key, geo } : null;
    };
    const model = buildPathModel(data, id('t'), { locate, houseOf });
    const rec = (pid: string) => model.ancestors.find(a => a.personId === pid)!;

    it('a located house is its own point; a house without a location stands at its town; no house = the place', () => {
        expect(model.target.pointKey).toBe(`${PATH_HOUSE_KEY}belokamen|16`);
        expect(model.target).toMatchObject({ houseId: 'belokamen|16', houseLabel: 'čp. 16', houseLocated: true });
        expect(rec('f')).toMatchObject({ pointKey: `${PATH_HOUSE_KEY}belokamen|16`, houseLocated: true });
        expect(rec('m')).toMatchObject({ pointKey: placeKey('Bělokamen'), houseId: 'belokamen|30', houseLocated: false });
        expect(rec('mf').pointKey).toBe(placeKey('Zálesí'));
        expect(rec('mf').houseId).toBeUndefined();
        expect(model.points.get(`${PATH_HOUSE_KEY}belokamen|16`)).toEqual(house16.geo);
        expect(model.houseTowns?.get(`${PATH_HOUSE_KEY}belokamen|16`)?.key).toBe(placeKey('Bělokamen'));
    });

    it('a parent and a child of one house have no line between them', () => {
        const pairs = model.links.map(l => `${l.parentId}>${l.childId}`);
        expect(pairs).not.toContain('ff>f');
        expect(pairs).not.toContain('f>t');
        expect(pairs).toContain('m>t');
        expect(pairs).toContain('mf>m');
    });

    it('without houseOf the same tree stays by places', () => {
        const byPlaces = buildPathModel(data, id('t'), { locate });
        expect(byPlaces.target.pointKey).toBe(placeKey('Bělokamen'));
        expect(byPlaces.houseTowns).toBeUndefined();
        expect(byPlaces.ancestors.some(a => a.houseId)).toBe(false);
    });

    it('the generations of a house (the target counts as one), its years', () => {
        expect(pathHouseGenerations(model, `${PATH_HOUSE_KEY}belokamen|16`)).toEqual({ gens: 3, from: 1838, to: 1892 });
        expect(pathHouseGenerations(model, placeKey('Zálesí'))).toEqual({ gens: 1, from: 1840, to: 1840 });
    });

    it('a house folded into its town: its records and lines move to the town point, a line within it goes', () => {
        const folded = pathFoldHouses(model, new Set([`${PATH_HOUSE_KEY}belokamen|16`]));
        expect(folded.target.pointKey).toBe(placeKey('Bělokamen'));
        expect(folded.onMap.find(a => a.personId === 'f')?.pointKey).toBe(placeKey('Bělokamen'));
        expect(folded.onMap.find(a => a.personId === 'f')?.houseLocated).toBe(true);
        // M's line to T lay from the town to the house; folded, both stand in the town.
        expect(folded.links.map(l => `${l.parentId}>${l.childId}`)).not.toContain('m>t');
        expect(folded.links.map(l => `${l.parentId}>${l.childId}`)).toContain('mf>m');
        expect(pathFoldHouses(model, new Set())).toBe(model);
    });
});
