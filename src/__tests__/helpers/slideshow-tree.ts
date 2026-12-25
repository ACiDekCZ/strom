/** A small invented tree for the slideshow's tests: three generations, a list, a file, a house. */
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../../types.js';

type Extra = Omit<Partial<Person>, 'parentIds'> & { parentIds?: string[] };

export function person(id: string, first: string, last: string, gender: 'male' | 'female' | 'unknown', extra: Extra = {}): Person {
    return { id, firstName: first, lastName: last, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra } as unknown as Person;
}

export function tree(people: Person[], unions: { id: string; a: string; b: string; kids?: string[]; extra?: Partial<Partnership> }[], extra: Partial<StromData> = {}): StromData {
    const persons = Object.fromEntries(people.map(p => [p.id, p])) as Record<string, Person>;
    const partnerships: Record<string, Partnership> = {};
    for (const u of unions) {
        const kids = u.kids ?? [];
        partnerships[u.id] = { id: u.id, person1Id: u.a, person2Id: u.b, childIds: kids, status: 'married', ...u.extra } as unknown as Partnership;
        for (const p of [u.a, u.b]) {
            persons[p].partnerships.push(u.id as PartnershipId);
            persons[p].childIds.push(...kids as PersonId[]);
        }
        for (const k of kids) persons[k].parentIds.push(u.a as PersonId, u.b as PersonId);
    }
    return { persons, partnerships, ...extra } as unknown as StromData;
}

export const PNG = 'data:image/png;base64,iVBORw0KGgo=';

/** Kesmar and Lorvina, their children Hostivít and Velena (living), Hostivít's son Radhost (living). */
export function family(extra: Partial<StromData> = {}): StromData {
    return tree([
        person('gf', 'Kesmar', 'Kroppwendt', 'male', { birthDate: '3.5.1868', birthPlace: 'Mrholín', deathDate: '1930', deathPlace: 'Pazderov' }),
        person('gm', 'Lorvina', 'Ulbernaskel', 'female', { birthDate: '1870', deathDate: '1941' }),
        person('f', 'Hostivít', 'Kroppwendt', 'male', { birthDate: '1902', deathDate: '1975' }),
        person('a', 'Velena', 'Kroppwendt', 'female', { birthDate: '1895', deathDate: '1950' }),
        person('m', 'Pastela', 'Trubanec', 'female', { birthDate: '1948' }),
        person('s', 'Radhost', 'Kroppwendt', 'male', { birthDate: '1980', birthPlace: 'Mrholín', photo: PNG }),
    ], [
        { id: 'u1', a: 'gf', b: 'gm', kids: ['f', 'a'], extra: { startDate: '1893' } },
        { id: 'u2', a: 'f', b: 'm', kids: ['s'] },
    ], extra);
}
