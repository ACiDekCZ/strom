import { describe, it, expect } from 'vitest';
import { buildNameIndex, familyCitations, namesAnotherPerson, pickerGroups, titleNamedPersons } from '../source-picker-groups.js';
import type { Person, PersonId, Source, StromData } from '../types.js';

const pid = (id: string) => id as PersonId;

function person(id: string, firstName: string, lastName: string, gender: Person['gender'], extra: Partial<Person> = {}): Person {
    return { id: pid(id), firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra } as Person;
}

/** The Ostrovids: Bořek and Radmila with Velimír, Vendula (the one cited for) and Bohumila; Vendula married to Ctimír Lindvallský, their child Bořek. */
function ostrovids(): StromData {
    const persons: Record<string, Person> = {
        father: person('father', 'Bořek', 'Ostrovid', 'male', { childIds: [pid('brother'), pid('self'), pid('sister')], partnerships: ['u1' as never], sourceIds: ['s-census'] }),
        mother: person('mother', 'Radmila', 'Ostrovidová', 'female', { childIds: [pid('brother'), pid('self'), pid('sister')], partnerships: ['u1' as never], sourceIds: ['s-census'] }),
        brother: person('brother', 'Velimír', 'Ostrovid', 'male', { parentIds: [pid('father'), pid('mother')], birthSourceIds: ['s-brother'] }),
        self: person('self', 'Vendula', 'Ostrovidová', 'female', { parentIds: [pid('father'), pid('mother')], childIds: [pid('kid')], partnerships: ['u2' as never], birthSourceIds: ['s-self'] }),
        sister: person('sister', 'Bohumila', 'Ostrovidová', 'female', { parentIds: [pid('father'), pid('mother')], events: [{ id: 'e1', type: 'residence', sourceIds: ['s-sister'] }] as never }),
        spouse: person('spouse', 'Ctimír', 'Lindvallský', 'male', { childIds: [pid('kid')], partnerships: ['u2' as never], deathSourceIds: ['s-spouse'] }),
        kid: person('kid', 'Bořek', 'Lindvallský', 'unknown', { parentIds: [pid('self'), pid('spouse')], sourceIds: ['s-kid', 's-brother'] }),
        far: person('far', 'Bohuslav', 'Ostrovid', 'male', { sourceIds: ['s-far'] }),
    };
    return {
        persons, partnerships: {
            u1: { id: 'u1', person1Id: pid('father'), person2Id: pid('mother'), childIds: [], sourceIds: ['s-wedding'] },
            u2: { id: 'u2', person1Id: pid('self'), person2Id: pid('spouse'), childIds: [pid('kid')] },
        },
    } as unknown as StromData;
}

const src = (id: string, title: string): Source => ({ id, title });

describe('the picker\'s "From the family" (spec 178 §8)', () => {
    it('sources of the parents, their marriage, siblings, partners and children, each with at whom; never the person\'s own', () => {
        const fam = familyCitations(ostrovids(), [pid('self')]);
        expect(fam.get('s-wedding')).toEqual({ kind: 'parents' });
        // Cited at both parents: the parents'.
        expect(fam.get('s-census')).toEqual({ kind: 'parents' });
        expect(fam.get('s-brother')).toEqual({ kind: 'brother', personId: 'brother' });
        expect(fam.get('s-sister')).toEqual({ kind: 'sister', personId: 'sister' });
        expect(fam.get('s-spouse')).toEqual({ kind: 'husband', personId: 'spouse' });
        expect(fam.get('s-kid')).toEqual({ kind: 'child', personId: 'kid' });
        expect(fam.has('s-self')).toBe(false);
        expect(fam.has('s-far')).toBe(false);
    });

    it('a couple: both partners are the self, their parents and children the family', () => {
        const fam = familyCitations(ostrovids(), [pid('self'), pid('spouse')]);
        expect(fam.has('s-spouse')).toBe(false);
        expect(fam.has('s-self')).toBe(false);
        expect(fam.get('s-kid')).toEqual({ kind: 'child', personId: 'kid' });
        expect(fam.get('s-brother')).toEqual({ kind: 'brother', personId: 'brother' });
    });
});

describe('the picker\'s groups', () => {
    const catalog: Record<string, Source> = Object.fromEntries([
        src('a', 'Census 1900, Norhamn'), src('b', 'Birth – Velimír Ostrovid, 1851'), src('c', 'Marriage – Bořek Ostrovid and Radmila Ostrovidová'),
        src('d', 'Emigrants, Norhamn 1868'), src('e', 'Death record – Bohuslav Ostrovid'), src('f', 'Land register'),
    ].map(s => [s.id, s]));

    it('recent first (at most five), then the family by title, then the others by title — none repeated, the cited ones nowhere', () => {
        const family = new Map([['c', { kind: 'parents' as const }], ['b', { kind: 'brother' as const, personId: pid('brother') }], ['a', { kind: 'parents' as const }]]);
        const g = pickerGroups(catalog, new Set(['f']), ['a', 'gone', 'a'], family);
        expect(g.recent.map(s => s.id)).toEqual(['a']);
        expect(g.family.map(f => f.source.id)).toEqual(['b', 'c']);
        expect(g.others.map(s => s.id)).toEqual(['e', 'd']);
        const all = [...g.recent.map(s => s.id), ...g.family.map(f => f.source.id), ...g.others.map(s => s.id)];
        expect(new Set(all).size).toBe(all.length);
        expect(all).not.toContain('f');
    });

    it('at most five recent ones', () => {
        const many: Record<string, Source> = Object.fromEntries('pqrstuv'.split('').map(id => [id, src(id, id)]));
        const g = pickerGroups(many, new Set(), 'pqrstuv'.split(''), new Map());
        expect(g.recent).toHaveLength(5);
        expect(g.others.map(s => s.id)).toEqual(['u', 'v']);
    });
});

describe('another person\'s record', () => {
    const index = buildNameIndex(ostrovids().persons);

    it('a title naming someone by the full name, word by word', () => {
        expect(titleNamedPersons('Birth – Velimír Ostrovid, 1851', index)).toEqual(['brother']);
        expect(titleNamedPersons('Marriage – Bořek Ostrovid and Radmila Ostrovidová', index).sort()).toEqual(['father', 'mother']);
        expect(titleNamedPersons('Register of Ostrovidov', index)).toEqual([]);
        // A longer name is not a match for a shorter one.
        expect(titleNamedPersons('Birth – Velimír Ostrovidský', index)).toEqual([]);
    });

    it('names another person unless it names the one cited for', () => {
        expect(namesAnotherPerson('Birth – Velimír Ostrovid, 1851', index, [pid('self')])).toBe(true);
        expect(namesAnotherPerson('Birth – Vendula Ostrovidová, 1855', index, [pid('self')])).toBe(false);
        expect(namesAnotherPerson('Marriage – Vendula Ostrovidová and Ctimír Lindvallský', index, [pid('self')])).toBe(false);
        expect(namesAnotherPerson('Census 1900, Norhamn', index, [pid('self')])).toBe(false);
    });
});
