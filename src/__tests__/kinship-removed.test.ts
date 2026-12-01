/**
 * Removed cousins said through the person in between (151): in Czech,
 * German and Polish "the daughter of a cousin" or "the cousin of the
 * father", by the sex of B and of that person; English keeps "once
 * removed". And the dialog's sentences both ways, with the years for two
 * persons of the same name. Invented data.
 */

import { describe, it, expect } from 'vitest';
import { findRelationship } from '../kinship.js';
import { kinshipBothWays, kinshipNames, kinshipFromName } from '../kinship-sentence.js';
import type { StromData, PersonId, Gender } from '../types.js';

type G = Extract<Gender, 'male' | 'female' | 'unknown'>;

/**
 * Two lines from one common ancestor: A is m generations below it, B is n.
 * `link` is the sex of the person a removed cousin is said through (A's
 * cousin on B's line, or A's ancestor), the other line members are men.
 */
function lines(m: number, n: number, bGender: G, link: G): StromData {
    const d = { persons: {}, partnerships: {} } as unknown as StromData;
    const add = (id: string, gender: G, parent?: string) => {
        d.persons[id as PersonId] = {
            id: id as PersonId, firstName: id, lastName: '', gender, isPlaceholder: false,
            partnerships: [], parentIds: parent ? [parent as PersonId] : [], childIds: [],
        } as unknown as StromData['persons'][PersonId];
        if (parent) d.persons[parent as PersonId].childIds.push(id as PersonId);
    };
    add('ca', 'male');
    // a1 … am (A = am), b1 … bn (B = bn); depth k below the common ancestor.
    const linkA = m > n ? n : -1;   // A's ancestor at B's depth
    const linkB = n > m ? m : -1;   // A's cousin on B's line
    for (let k = 1; k <= m; k++) add(`a${k}`, k === linkA ? link : 'male', k === 1 ? 'ca' : `a${k - 1}`);
    for (let k = 1; k <= n; k++) add(`b${k}`, k === n ? bGender : k === linkB ? link : 'male', k === 1 ? 'ca' : `b${k - 1}`);
    return d;
}

const term = (m: number, n: number, b: G, link: G) =>
    findRelationship(lines(m, n, b, link), `a${m}` as PersonId, `b${n}` as PersonId)!.term;

describe('removed cousins in Czech: m × n (2..4), both sexes and unknown', () => {
    // [m, n, B male + link male, B female + link female, both unknown]
    const table: [number, number, string, string, string][] = [
        [2, 3, 'syn bratrance', 'dcera sestřenice', 'dítě bratrance / sestřenice'],
        [2, 4, 'vnuk bratrance', 'vnučka sestřenice', 'vnouče bratrance / sestřenice'],
        [3, 4, 'syn bratrance 2. stupně', 'dcera sestřenice 2. stupně', 'dítě bratrance / sestřenice 2. stupně'],
        [3, 2, 'bratranec otce', 'sestřenice matky', 'bratranec / sestřenice rodiče'],
        [4, 2, 'bratranec dědečka', 'sestřenice babičky', 'bratranec / sestřenice prarodiče'],
        [4, 3, 'bratranec 2. stupně otce', 'sestřenice 2. stupně matky', 'bratranec / sestřenice 2. stupně rodiče'],
    ];
    for (const [m, n, male, female, unknown] of table) {
        it(`m=${m}, n=${n}`, () => {
            expect(term(m, n, 'male', 'male').cs).toBe(male);
            expect(term(m, n, 'female', 'female').cs).toBe(female);
            expect(term(m, n, 'unknown', 'unknown').cs).toBe(unknown);
        });
    }

    it("B's word follows B's sex, the word in between follows that person's", () => {
        expect(term(2, 3, 'female', 'male').cs).toBe('dcera bratrance');
        expect(term(2, 3, 'male', 'female').cs).toBe('syn sestřenice');
        expect(term(3, 2, 'female', 'male').cs).toBe('sestřenice otce');
        expect(term(3, 2, 'male', 'female').cs).toBe('bratranec matky');
    });

    it('further generations', () => {
        expect(term(2, 5, 'male', 'female').cs).toBe('pravnuk sestřenice');
        expect(term(5, 2, 'female', 'male').cs).toBe('sestřenice pradědečka');
        expect(term(5, 2, 'female', 'unknown').cs).toBe('sestřenice praprarodiče');
    });

    it('cousins of one generation and the other relations stay as they were', () => {
        expect(term(2, 2, 'male', 'male').cs).toBe('bratranec');
        expect(term(3, 3, 'female', 'male').cs).toBe('sestřenice 2. stupně');
        expect(term(2, 1, 'male', 'male').cs).toBe('strýc');
        expect(term(3, 1, 'female', 'male').cs).toBe('prateta');
        expect(term(1, 2, 'male', 'male').cs).toBe('synovec');
    });
});

describe('removed cousins in English, German and Polish', () => {
    it('English keeps "removed"', () => {
        expect(term(2, 3, 'female', 'male').en).toBe('first cousin once removed');
        expect(term(3, 2, 'female', 'male').en).toBe('first cousin once removed');
        expect(term(4, 2, 'male', 'female').en).toBe('first cousin twice removed');
        expect(term(3, 4, 'male', 'male').en).toBe('second cousin once removed');
    });

    it('German', () => {
        expect(term(2, 3, 'male', 'male').de).toBe('Sohn des Cousins');
        expect(term(2, 3, 'female', 'female').de).toBe('Tochter der Cousine');
        expect(term(2, 4, 'unknown', 'unknown').de).toBe('Enkelkind des Cousins / der Cousine');
        expect(term(3, 2, 'female', 'male').de).toBe('Cousine des Vaters');
        expect(term(4, 2, 'male', 'female').de).toBe('Cousin der Großmutter');
        expect(term(5, 2, 'male', 'male').de).toBe('Cousin des Urgroßvaters');
        expect(term(4, 3, 'male', 'female').de).toBe('Cousin 2. Grades der Mutter');
        expect(term(3, 4, 'female', 'male').de).toBe('Tochter des Cousins 2. Grades');
    });

    it('Polish', () => {
        expect(term(2, 3, 'male', 'male').pl).toBe('syn kuzyna');
        expect(term(2, 3, 'female', 'female').pl).toBe('córka kuzynki');
        expect(term(2, 3, 'unknown', 'unknown').pl).toBe('dziecko kuzyna / kuzynki');
        expect(term(3, 2, 'female', 'female').pl).toBe('kuzynka matki');
        expect(term(4, 2, 'male', 'male').pl).toBe('kuzyn dziadka');
        expect(term(4, 2, 'male', 'female').pl).toBe('kuzyn babci');
        expect(term(4, 3, 'male', 'male').pl).toBe('kuzyn 2. stopnia ojca');
        expect(term(3, 4, 'male', 'female').pl).toBe('syn kuzynki 2. stopnia');
    });
});

/**
 * The family of the request: Radoslava is the daughter of the brother of
 * the grandfather of Radomil Ostružina — a cousin of his father. The
 * grandson is named after his grandfather.
 */
function family(): StromData {
    const d = { persons: {}, partnerships: {} } as unknown as StromData;
    const add = (id: string, firstName: string, gender: G, birthDate?: string, parent?: string) => {
        d.persons[id as PersonId] = {
            id: id as PersonId, firstName, lastName: 'Ostružina', gender, isPlaceholder: false,
            partnerships: [], parentIds: parent ? [parent as PersonId] : [], childIds: [], birthDate,
        } as unknown as StromData['persons'][PersonId];
        if (parent) d.persons[parent as PersonId].childIds.push(id as PersonId);
    };
    add('ggf', 'Hostivít', 'male', '1880');
    add('gf', 'Radomil', 'male', '1910', 'ggf');
    add('gfBrother', 'Budivoj', 'male', '1912', 'ggf');
    add('father', 'Želibor', 'male', '1940', 'gf');
    add('radoslava', 'Radoslava', 'female', '1945', 'gfBrother');
    add('grandson', 'Radomil', 'male', '1970', 'father');
    return d;
}

describe('the dialog: both ways, persons of the same name told apart', () => {
    const d = family();
    const P = (id: string) => id as PersonId;

    it('says the relation both ways', () => {
        const both = kinshipBothWays(d, P('grandson'), P('radoslava'))!;
        expect(both.forward.term.cs).toBe('sestřenice otce');
        expect(both.back!.term.cs).toBe('syn bratrance');
        expect(both.forward.term.en).toBe('first cousin once removed');
        expect(both.back!.term.en).toBe('first cousin once removed');
        expect(both.forward.path[0]).toBe('grandson');
        expect(both.forward.path[both.forward.path.length - 1]).toBe('radoslava');
    });

    it('a grandfather and the grandson of his name', () => {
        const both = kinshipBothWays(d, P('gf'), P('grandson'))!;
        expect(both.forward.term.cs).toBe('vnuk');
        expect(both.back!.term.cs).toBe('děd');
        expect(kinshipNames(d, P('gf'), P('grandson'))).toEqual({ a: 'Radomil Ostružina (*1910)', b: 'Radomil Ostružina (*1970)' });
        // Another name: no years.
        expect(kinshipNames(d, P('grandson'), P('radoslava'))).toEqual({ a: 'Radomil Ostružina', b: 'Radoslava Ostružina' });
    });

    it('the person the dialog starts from: years only with a namesake in the tree', () => {
        expect(kinshipFromName(d, P('gf'))).toBe('Radomil Ostružina (*1910)');
        expect(kinshipFromName(d, P('father'))).toBe('Želibor Ostružina');
    });

    it('without a birth year the death year, without either the name alone', () => {
        const copy = structuredClone(d);
        delete copy.persons[P('gf')].birthDate;
        copy.persons[P('gf')].deathDate = '1985';
        delete copy.persons[P('grandson')].birthDate;
        expect(kinshipNames(copy, P('gf'), P('grandson'))).toEqual({ a: 'Radomil Ostružina (†1985)', b: 'Radomil Ostružina' });
    });

    it('no relation: null', () => {
        const copy = structuredClone(d);
        copy.persons[P('stranger')] = { ...copy.persons[P('father')], id: P('stranger'), parentIds: [], childIds: [] };
        expect(kinshipBothWays(copy, P('grandson'), P('stranger'))).toBeNull();
    });
});
