/**
 * A lineage's name (spec 207 U1): the surname most of its members carry, not
 * the founder's. Fictional trees only: every name below is invented.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { buildLineages, rods, rodFormerSurname, rodLabels, withShownNames, Rod } from '../lineage.js';
import { searchRods } from '../rods-overview.js';
import { protectPersonPageTree } from '../person-page.js';
import { buildBookModel } from '../book-model.js';
import { getCurrentLanguage, setLanguage } from '../strings.js';
import { StromData, PersonId, Person } from '../types.js';

type Sex = 'male' | 'female';
/** id: [first name, surname, sex, parent id, birth year] */
type Row = [string, string, Sex, string?, string?, Partial<Person>?];

function tree(rows: Record<string, Row>, extra: Partial<StromData> = {}): StromData {
    const persons: Record<string, Person> = {};
    for (const [id, [first, last, sex, parent, born, more]] of Object.entries(rows)) {
        persons[id] = {
            id: id as PersonId, firstName: first, lastName: last, gender: sex, isPlaceholder: false,
            partnerships: [], parentIds: parent ? [parent as PersonId] : [], childIds: [], birthDate: born, ...more,
        } as Person;
    }
    for (const p of Object.values(persons)) for (const q of p.parentIds) persons[q].childIds.push(p.id);
    return { version: 34, persons, partnerships: {}, ...extra } as StromData;
}
const only = (data: StromData): Rod => {
    const list = rods(buildLineages(data));
    expect(list).toHaveLength(1);
    return list[0];
};

// The founder wrote himself Kudlibal, everybody after him Bobrník.
const renamed: Record<string, Row> = {
    a: ['Hostivít', 'Kudlibal', 'male', undefined, '1700'],
    b: ['Bořivoj', 'Bobrník', 'male', 'a', '1730'],
    c: ['Radoslava', 'Bobrníková', 'female', 'a', '1732'],
    d: ['Bolemír', 'Bobrník', 'male', 'b', '1760'],
};

const language = getCurrentLanguage();
beforeEach(() => setLanguage('cs'));
afterEach(() => setLanguage(language));

describe('a lineage is named by the surname most of it carries (K1.1)', () => {
    it('not by the founder; the gender forms count together and the male one is the name', () => {
        const r = only(tree(renamed));
        expect(r.name).toBe('Bobrník');
        expect(r.surname).toBe('Kudlibal');
        expect(r.forms).toEqual(['Bobrník', 'Bobrníková']);
        expect(r.otherForms).toEqual(['Kudlibal']);
    });

    it('more women than men still give the male form', () => {
        const r = only(tree({ ...renamed, e: ['Dobromila', 'Bobrníková', 'female', 'b'], f: ['Lubomíra', 'Bobrníková', 'female', 'b'] }));
        expect(r.name).toBe('Bobrník');
    });

    it('a name only women carry is told in its male form', () => {
        const wed = only(tree({ a: renamed.a, c: renamed.c, e: ['Dobromila', 'Bobrníková', 'female', 'a'] }));
        expect(wed.name).toBe('Bobrník');
        expect(wed.forms).toEqual(['Bobrníková']);
        // The founder herself: the line is hers.
        expect(only(tree({ a: ['Dobromila', 'Bobrníková', 'female'], b: ['Lubomíra', 'Bobrníková', 'female', 'a'] })).name).toBe('Bobrníková');
    });

    it('spellings of one group count together, the most used male one is the name', () => {
        const rows: Record<string, Row> = {
            a: ['Hostivít', 'Kudlibal', 'male'],
            b: ['Bořivoj', 'Kudlibal', 'male', 'a'],
            c: ['Bolemír', 'Zvonílek', 'male', 'a'],
            d: ['Spytihněv', 'Zvonýlek', 'male', 'c'],
            e: ['Božetěch', 'Zvonýlek', 'male', 'c'],
        };
        // Apart they are 2 : 1 : 2 — the later generation decides; as one name 3 : 2.
        expect(only(tree(rows, { surnameVariants: [['Zvonílek', 'Zvonýlek']] })).name).toBe('Zvonýlek');
        expect(only(tree(rows, { surnameVariants: [['Zvonílek', 'Zvonýlek']] })).forms).toEqual(['Zvonýlek', 'Zvonílek']);
    });

    it('placeholders and nameless marks never name it', () => {
        const gap = { isPlaceholder: true };
        const r = only(tree({
            a: ['Hostivít', 'Kudlibal', 'male'], b: ['?', 'Bobrník', 'male', 'a', undefined, gap],
            c: ['?', 'Bobrník', 'male', 'a', undefined, gap], d: ['Bolemír', '[?]', 'male', 'a'], e: ['Bořivoj', '[?]', 'male', 'a'],
        }));
        expect(r.name).toBe('Kudlibal');
    });

    it('two names carried equally often: the later generation\'s', () => {
        expect(only(tree({ a: renamed.a, b: ['Bořivoj', 'Bobrník', 'male', 'a'] })).name).toBe('Bobrník');
    });

    it('a tie the generation does not decide: the founder\'s surname, as before', () => {
        const r = only(tree({
            a: ['Hostivít', 'Kudlibal', 'male'], b: ['Bořivoj', 'Bobrník', 'male', 'a'], c: ['Bolemír', 'Čmelda', 'male', 'a'],
        }));
        expect(r.name).toBe('Kudlibal');
    });

    it('a line founded by a woman is named by her sons', () => {
        const r = only(tree({
            a: ['Dobromila', 'Bobrníková', 'female'], b: ['Bořivoj', 'Bobrník', 'male', 'a'], c: ['Bolemír', 'Bobrník', 'male', 'b'],
        }));
        expect([r.name, r.surname]).toEqual(['Bobrník', 'Bobrník']);
        expect(rodFormerSurname(r, tree({}))).toBeNull();
    });

    it('a Polish tree: the Polish forms are one name', () => {
        const r = only(tree({
            a: ['Mirogniew', 'Świerszczyk', 'male'], b: ['Dobrogost', 'Bąkalski', 'male', 'a'], c: ['Sulisława', 'Bąkalska', 'female', 'a'],
            d: ['Ziemowit', 'Bąkalski', 'male', 'b'],
        }));
        expect(r.name).toBe('Bąkalski');
        expect(r.forms).toEqual(['Bąkalski', 'Bąkalska']);
    });

    it('who belongs to the line, its id and its founder stay as they were (K1.2)', () => {
        const r = only(tree(renamed));
        expect([r.id, r.founderId, r.memberIds]).toEqual(['a', 'a', ['a', 'b', 'd', 'c']]);
    });

    it('the tree itself is not touched: nothing to send (K1.2)', () => {
        const data = tree(renamed);
        const before = JSON.stringify(data);
        rodLabels(buildLineages(data));
        expect(JSON.stringify(data)).toBe(before);
    });
});

describe('the former name (K1.3)', () => {
    it('is told when the founder was written otherwise, and the search finds the line by it', () => {
        const data = tree(renamed);
        const index = buildLineages(data);
        const r = rods(index)[0];
        expect(rodFormerSurname(r, data)).toBe('Kudlibal');
        const labels = rodLabels(index);
        for (const q of ['kudlibal', 'bobrnik']) expect(searchRods([r], q, data, labels).map(x => x.id)).toEqual(['a']);
    });

    it('another gender\'s or a linked spelling is not a former name', () => {
        const data = tree({ a: ['Hostivít', 'Zvonílek', 'male'], b: ['Bořivoj', 'Zvonýlek', 'male', 'a'], c: ['Bolemír', 'Zvonýlek', 'male', 'a'] },
            { surnameVariants: [['Zvonílek', 'Zvonýlek']] });
        const r = only(data);
        expect(r.name).toBe('Zvonýlek');
        expect(rodFormerSurname(r, data)).toBeNull();
    });
});

describe('an output that protects the living (K1.4)', () => {
    // The two youngest took another name; nobody dead carries it.
    const rows: Record<string, Row> = {
        a: ['Hostivít', 'Kudlibal', 'male', undefined, '1890', { deathDate: '1950' }],
        b: ['Bořivoj', 'Bobrník', 'male', 'a', '1990'],
        c: ['Radoslava', 'Bobrníková', 'female', 'a', '1992'],
        d: ['Bolemír', 'Bobrník', 'male', 'a', '1994'],
    };
    const living = new Set(['b', 'c', 'd'] as PersonId[]);

    it('a surname only the protected carry gives way to the founder\'s', () => {
        const index = buildLineages(tree(rows));
        expect(rods(index)[0].name).toBe('Bobrník');
        const shown = rods(withShownNames(index, living))[0];
        expect(shown.name).toBe('Kudlibal');
        expect(JSON.stringify([shown.forms, shown.otherForms])).not.toMatch(/Bobrn/);
        expect([...rodLabels(index, living).values()].join()).not.toMatch(/Bobrn/);
    });

    it('a name one of the dead carries too stays', () => {
        const index = buildLineages(tree({ ...rows, e: ['Čestmír', 'Bobrník', 'male', 'a', '1900', { deathDate: '1960' }] }));
        expect(rods(withShownNames(index, living))[0].name).toBe('Bobrník');
        expect(withShownNames(index)).toBe(index);
    });

    it('the pages and the book name it so', () => {
        const data = tree(rows);
        const now = new Date(Date.UTC(2026, 5, 15, 12));
        const pages = protectPersonPageTree(data, 'initials' as never, now);
        expect([...pages.rodLabels.values()].join()).not.toMatch(/Bobrn/);
        expect(rods(pages.lineages).map(r => r.name).join()).not.toMatch(/Bobrn/);
        const model = buildBookModel(data, { kind: 'tree' }, undefined, undefined, living);
        expect(JSON.stringify([...model.index.rods.values()].map(r => [r.name, r.forms, r.otherForms]))).not.toMatch(/Bobrn/);
    });
});
