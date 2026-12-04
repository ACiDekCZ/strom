/**
 * Search-filter tests (filterPersons): AND combination of last name, place,
 * birth-year range, gender and living/deceased, with diacritics-insensitive
 * text matching. Pure function — no DOM.
 */

import { describe, it, expect } from 'vitest';
import { filterPersons, hasSearchCriteria, detailMatch } from '../search-filter.js';
import { filterAndSort } from '../person-picker.js';
import { normalizeName } from '../merge/matching.js';
import { foldText } from '../fulltext/fulltext-fold.js';
import { strings } from '../strings.js';
import { StromData, PersonId, Person, Gender } from '../types.js';

function p(id: string, firstName: string, lastName: string, gender: Gender, opts: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName, lastName, gender, isPlaceholder: false,
        partnerships: [], parentIds: [], childIds: [], ...opts,
    };
}

function tree(...persons: Person[]): StromData {
    const map: StromData['persons'] = {};
    for (const person of persons) map[person.id] = person;
    return { persons: map, partnerships: {} };
}

const data = tree(
    p('borivoj', 'Bořivoj', 'Přemyslovec', 'male', { birthDate: '~0852', deathDate: '0889', birthPlace: 'Praha' }),
    p('vaclav', 'Václav', 'Přemyslovec', 'male', { birthDate: '~0907', deathDate: '0935', birthPlace: 'Stochov' }),
    p('otakar', 'Otakar', 'Přemyslovec', 'male', { birthDate: '1233', deathDate: '1278' }),
    p('anna', 'Anna', 'Nováková', 'female', { birthDate: '1990' }),  // living, no death
    p('ph', 'Unknown', '', 'male', { isPlaceholder: true }),
);

describe('filterPersons', () => {
    it('filters by last name (diacritics-insensitive)', () => {
        const ids = filterPersons(data, { lastName: 'premyslovec' });
        expect(ids.sort()).toEqual(['borivoj', 'otakar', 'vaclav']);
    });

    it('combines last name + birth-year range (AND)', () => {
        const ids = filterPersons(data, { lastName: 'Přemyslovec', birthFrom: 900, birthTo: 1000 });
        expect(ids).toEqual(['vaclav']);
    });

    it('filters by place across birth/death', () => {
        expect(filterPersons(data, { place: 'praha' })).toEqual(['borivoj']);
    });

    it('filters by gender', () => {
        expect(filterPersons(data, { gender: 'female' })).toEqual(['anna']);
    });

    it('filters living vs deceased (heuristic)', () => {
        expect(filterPersons(data, { living: 'living' }, 2026)).toEqual(['anna']);
        expect(filterPersons(data, { living: 'deceased' }, 2026).sort()).toEqual(['borivoj', 'otakar', 'vaclav']);
    });

    it('skips placeholders and returns all with no criteria', () => {
        const ids = filterPersons(data, {});
        expect(ids).not.toContain('ph');
        expect(ids).toHaveLength(4);
    });

    it('matches free-text query on the full name', () => {
        expect(filterPersons(data, { query: 'vaclav prem' })).toEqual(['vaclav']);
    });

    it('hasSearchCriteria detects active criteria', () => {
        expect(hasSearchCriteria({})).toBe(false);
        expect(hasSearchCriteria({ lastName: '  ' })).toBe(false);
        expect(hasSearchCriteria({ gender: 'male' })).toBe(true);
        expect(hasSearchCriteria({ birthFrom: 1900 })).toBe(true);
    });
});

describe('detailMatch: the details of spec 166 C22 (occupation, custom event, GEDCOM line, question, reference number)', () => {
    const t = tree(
        p('mlynar', 'Vavřinec', 'Hrotek', 'male', {
            birthDate: '1801', deathDate: '1866', refn: 'P0012', question: 'Kdo byl kmotrem?\nA kdo kmotrou?',
            events: [
                { id: 'o', type: 'occupation', note: 'Mlynář v Brodci', date: '1830' },
                { id: 'c', type: 'custom', customLabel: 'Převzetí mlýna', date: '1828', place: 'Brodec' },
                { id: 'g', type: 'residence', gedcomValue: 'Brodec čp. 12 (dle GEDCOM)' },
            ],
        }),
        p('marie', 'Marie', 'Quellmayerová', 'female', { birthDate: '1805', marriedFirstName: 'Mariana' }),
        p('hrotek', 'Hrotek', 'Mlynářský', 'male', { birthDate: '1900' }),
    );
    const id = (x: string): PersonId => x as PersonId;

    it('the occupation, its line', () => {
        expect(detailMatch(t.persons[id('mlynar')], 'mlynar v', t)).toMatchObject({ type: 'occupation', value: 'Mlynář v Brodci', date: '1830' });
    });
    it('a custom event by its name', () => {
        expect(detailMatch(t.persons[id('mlynar')], 'prevzeti', t)).toMatchObject({ type: 'custom', label: 'Převzetí mlýna', value: 'Převzetí mlýna' });
    });
    it('what another program wrote on the event\'s line', () => {
        expect(detailMatch(t.persons[id('mlynar')], 'dle gedcom', t)).toMatchObject({ type: 'residence', value: 'Brodec čp. 12 (dle GEDCOM)' });
    });
    it('the open question (its line) and the reference number', () => {
        expect(detailMatch(t.persons[id('mlynar')], 'kmotrou', t)).toMatchObject({ label: strings.labels.question, value: 'A kdo kmotrou?' });
        expect(detailMatch(t.persons[id('mlynar')], 'p0012', t)).toMatchObject({ label: strings.labels.refn, value: 'P0012' });
    });
    it('the given names after marriage', () => {
        expect(detailMatch(t.persons[id('marie')], 'mariana', t)?.value).toBe('Mariana');
    });
    it('short queries and no match: null', () => {
        expect(detailMatch(t.persons[id('mlynar')], 'ml', t)).toBeNull();
        expect(detailMatch(t.persons[id('marie')], 'mlynar', t)).toBeNull();
    });
    it('the toolbar search: found by the name first, then by a detail; the order of names unchanged', () => {
        const persons = Object.values(t.persons);
        // Without details: only the name.
        expect(filterAndSort('mlynar', persons, t).map(x => x.id)).toEqual(['hrotek']);
        // With details: the name's match first, the occupation's after it.
        expect(filterAndSort('mlynar', persons, t, true).map(x => x.id)).toEqual(['hrotek', 'mlynar']);
        // A name query is ordered as before: the detail fields add nobody.
        expect(filterAndSort('hrotek', persons, t, true).map(x => x.id)).toEqual(filterAndSort('hrotek', persons, t).map(x => x.id));
    });
});

describe('one folding (spec 165): People keep normalizeName', () => {
    it('a name without punctuation folds the same under both', () => {
        for (const s of ['Přemyslovec', 'Łódź', 'Großhof', 'Søren Ærø', 'Đurić', 'Nováková  Anna']) {
            expect(normalizeName(s)).toBe(foldText(s));
        }
    });
    it('punctuation: normalizeName drops it, so People still find "O\'Brien" by "obrien" and "Ann-Marie" by "ann marie"', () => {
        const t = tree(p('ob', 'Seán', "O'Brien", 'male'), p('am', 'Ann-Marie', 'Smith', 'female'));
        const persons = Object.values(t.persons);
        expect(filterAndSort('obrien', persons, t).map(x => x.id)).toEqual(['ob']);
        expect(filterAndSort('ann marie', persons, t).map(x => x.id)).toEqual(['am']);
        // foldText keeps it: with it People would lose these finds.
        expect(foldText("O'Brien")).not.toContain('obrien');
    });
});
