/**
 * The person search reads the tree once (src/person-search-index.ts): the
 * people found and their order are those of filterAndSort and filterPersons,
 * whatever the query, in whatever parts it ran.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { syntheticTree } from './helpers/synthetic-tree.js';
import { filterAndSort } from '../person-picker.js';
import { PersonSearchIndex, personSearchRow, rowDetailMatches, rowNamesMatch, runFor } from '../person-search-index.js';
import { detailMatch, filterPersons } from '../search-filter.js';
import { normalizeSearchText } from '../name-search.js';
import { runToEnd } from '../steps.js';
import { LifeEvent, Person, StromData } from '../types.js';
import { setLanguage } from '../strings.js';

/** A tree with something in every field the search reads. */
function tree(): { data: StromData; people: Person[] } {
    const { data } = syntheticTree({ persons: 500, founders: 20 });
    const people = Object.values(data.persons).filter(p => !p.isPlaceholder);
    const ev = (e: Partial<LifeEvent>, i: number): LifeEvent => ({ id: `e${i}`, type: 'residence', ...e } as LifeEvent);
    people.forEach((p, i) => {
        if (i % 7 === 0) p.marriedSurname = 'Orechotová';
        if (i % 11 === 0) p.nameVariants = ['Fischek', 'U Lípy'];
        if (i % 9 === 0) p.deathCause = 'Cholera';
        if (i % 13 === 0) p.birthAddress = 'čp. 13';
        if (i % 17 === 0) p.deathAddress = 'čp. 130';
        if (i % 19 === 0) p.question = 'Kde se narodil?\nV Bělokameni?';
        if (i % 23 === 0) p.refn = 'REF-23';
        if (i % 29 === 0) p.marriedFirstName = 'Žofie Marie';
        if (i % 31 === 0) p.birthDate = undefined;
        p.events = [
            ...(i % 5 === 0 ? [ev({ type: 'occupation', note: 'mlynář\nna panském' }, i)] : []),
            ...(i % 8 === 0 ? [ev({ type: 'custom', customLabel: 'Přísaha', gedcomValue: 'věrnosti' }, i)] : []),
            ...(i % 12 === 0 ? [ev({ cause: 'požár', address: 'Dolní 5' }, i)] : []),
        ];
    });
    Object.values(data.partnerships).forEach((u, i) => {
        if (i % 3 === 0) u.events = [{ id: `u${i}`, type: 'banns', place: 'Kamenná Lhota', address: 'čp. 7', note: 'třikrát' }];
    });
    return { data, people };
}

const QUERIES = [
    '', ' ', 'a', 'an', 'ana', 'nov', 'Nová', 'no va', 'orech', 'orechota', 'fisch', 'lip', 'chol', 'CHOLERA', '13', 'čp. 13', 'cp 13',
    '18', '1830', 'mlyn', 'panskem', 'přísaha', 'vernosti', 'pozar', 'dolni', 'kamenna', 'trikrat', 'belokam', 'ref', 'zofie', 'jan nov',
    'nov jan', 'qwx', '-', '., -',
];

describe('the person search reads the tree once', () => {
    beforeEach(() => setLanguage('cs'));

    for (const lang of ['cs', 'en'] as const) {
        it(`finds the same people in the same order as filterAndSort (${lang})`, () => {
            setLanguage(lang);
            const { data, people } = tree();
            const index = new PersonSearchIndex(data);
            const names = people.flatMap(p => [p.firstName, p.lastName, `${p.firstName} ${p.lastName}`.slice(0, 7)]);
            const queries = [...new Set([...QUERIES, ...names.slice(0, 90), ...names.slice(0, 60).map(n => n.slice(1, 4))])];
            let found = 0;
            for (const q of queries) {
                for (const details of [true, false]) {
                    const want = filterAndSort(q, people, data, details).map(p => p.id);
                    expect(runToEnd(index.search(q, people, details)).map(p => p.id), `"${q}" ${details}`).toEqual(want);
                    if (q.trim()) found += want.length;
                }
            }
            expect(found).toBeGreaterThan(1000);
        });
    }

    it('finds the same people before the order of the whole tree is worked out, and in parts', () => {
        const { data, people } = tree();
        for (const q of ['', 'a', 'nov', 'mlyn']) {
            const index = new PersonSearchIndex(data);
            const steps = index.search(q, people, true);
            let r = runFor(steps, 0);
            let parts = 1;
            for (; !r; parts++) r = runFor(steps, 0);
            expect(parts).toBeGreaterThan(3);
            expect(r.value.map(p => p.id)).toEqual(filterAndSort(q, people, data, true).map(p => p.id));
        }
    });

    it('reads every field detailMatch looks into, and no other', () => {
        const { data, people } = tree();
        for (const q of QUERIES.map(normalizeSearchText).filter(Boolean)) {
            for (const p of people) {
                expect(rowDetailMatches(personSearchRow(p, data), q), `${q} ${p.id}`).toBe(!!detailMatch(p, q, data));
            }
        }
    });

    it('the highlight in the tree finds the same people with it', () => {
        const { data } = tree();
        const index = new PersonSearchIndex(data);
        while (index.step());
        for (const query of QUERIES.filter(q => q.trim())) {
            for (const living of [undefined, 'living', 'deceased'] as const) {
                expect(filterPersons(data, { query, living }, 2020, (p, q) => rowNamesMatch(index.row(p), q) || rowDetailMatches(index.row(p), q)))
                    .toEqual(filterPersons(data, { query, living }, 2020));
            }
        }
    });

    it('a person changed or put in after the reading is read as they are', () => {
        const { data, people } = tree();
        const index = new PersonSearchIndex(data);
        while (index.step());
        const changed = { ...people[3], firstName: 'Xaverius' };
        const list = [...people];
        list[3] = changed;
        expect(runToEnd(index.search('xaver', list))).toEqual([changed]);
    });
});
