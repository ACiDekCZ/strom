/**
 * spec 202 K1.2, K1.3: every condition of a rule of a list of houses against houses told here by name (not a snapshot),
 * with its number of people, years, negation and links; what a rule names follows a corrected number (K1.5); and the
 * time a large made-up tree takes to have its automatic lists worked out after a change.
 */
import { describe, expect, it } from 'vitest';
import type { CustomRule, HouseUserData, Person, PersonId, PersonList, RuleCond, RuleGroup, StromData } from '../types.js';
import { village } from './helpers/house-village-fixture.js';
import { syntheticTree } from './helpers/synthetic-tree.js';
import { budgetReport, measureAgainstBudget } from './helpers/perf-budget.js';
import { evalItemNode, liveItemList, withItemSnapshot } from '../item-list-rules.js';
import { listsWithHousesMoved } from '../item-lists.js';
import type { ItemList } from '../list-kinds.js';
import { lineageIndexOf } from '../person-lists.js';
import { compareHouses, housesComparer } from '../places.js';
import { ruleIssues } from '../person-list-rules.js';

const AT = '2026-06-01T10:00:00.000Z';
const B9 = 'belokamen|9', B16 = 'belokamen|16', M8 = 'mlynkovice|8', ALL = [B16, B9, M8];
const cond = (c: string, p: object, not = false): RuleCond => ({ t: 'cond', c, p, ...(not ? { not: true } : {}) } as unknown as RuleCond);
const group = (op: 'all' | 'any', ...items: (RuleCond | RuleGroup)[]): RuleGroup => ({ t: 'group', op, items });
const auto = (root: RuleGroup, on = true): CustomRule & { auto: boolean } => ({ v: 1, root, auto: on });
const houses = (id: string, more: object): PersonList =>
    ({ id, kind: 'houses', name: id, dynamic: false, sort: 'place', updated: AT, personIds: [], houses: [], ...more } as unknown as PersonList);

/** The village with its three houses apart, 5.6 km between the towns; Bělokamen 9 stands by Mlýnkovice. */
function tree(more: Partial<StromData> = {}): StromData {
    const d = village();
    d.houses = {
        [B9]: { name: 'U Prouzalů', location: { lat: 50.05, lng: 14, how: 'manual' } } as HouseUserData,
        [M8]: { portrait: 'data:image/jpeg;base64,AA' } as HouseUserData,
    };
    d.places = { belokamen: { lat: 50, lon: 14 }, mlynkovice: { lat: 50.05, lon: 14 } } as StromData['places'];
    return { ...d, ...more };
}
const give = (d: StromData, node: RuleCond | RuleGroup): string[] => [...evalItemNode(lineageIndexOf(d), node)].sort();
const of = (by: object, more: object = {}): RuleCond => cond('hPeople', { ...by, ...more });

describe('conditions about people (K1.2)', () => {
    it('a family line, a list of people (fixed and automatic) and a person', () => {
        const d = tree({
            personLists: [
                { id: 'pevny', name: 'pevny', dynamic: false, sort: 'manual', updated: AT, personIds: ['dobromil'] },
                { id: 'sam', name: 'sam', dynamic: false, sort: 'old', updated: AT, personIds: [], custom: auto(group('all', cond('born', { to: 1805 }))) },
            ] as unknown as PersonList[],
        });
        const rod = (id: string): RuleCond => of({ by: 'rod', rodIds: [lineageIndexOf(d).rodByPerson.get(id as PersonId)], rodName: '' });
        expect(give(d, rod('lubor'))).toEqual([B16, B9]);
        expect(give(d, rod('dobromil'))).toEqual([M8]);
        expect(give(d, of({ by: 'list', listId: 'pevny', listName: '' }))).toEqual([M8]);
        // Svatobor, born 1801 in no. 9, dead in no. 16.
        expect(give(d, of({ by: 'list', listId: 'sam', listName: '' }))).toEqual([B16, B9]);
        expect(give(d, of({ by: 'person', personId: 'lubor', personName: '' }))).toEqual([B16]);
        expect(give(d, of({ by: 'person', personId: 'nikdo', personName: 'Nikdo' }))).toEqual([]);
        expect(give(d, of({ by: 'list', listId: 'smazany', listName: '' }))).toEqual([]);
    });

    it('a research line', () => {
        const d = tree({ researchDirections: { lines: [{ id: 'L1', name: 'Prouzal', state: 'open' }], branches: [], complete: true } as never });
        Object.assign(d.persons['radegunda' as PersonId], { refn: 'P1', research: { places: [{ role: 'line', line: 'L1' }] } });
        const line = give(d, of({ by: 'line', directionId: 'L1', lineName: '' }));
        expect(line).toEqual([B9, M8]);
        expect(give(d, of({ by: 'line', directionId: 'L9', lineName: '' }))).toEqual([]);
    });

    it('at least so many of them, and in the years', () => {
        const d = tree({ personLists: [{ id: 'v', name: 'v', dynamic: false, sort: 'manual', updated: AT, personIds: ['hostivit', 'lubor', 'dobromil'] }] as unknown as PersonList[] });
        const v = { by: 'list', listId: 'v', listName: '' };
        expect(give(d, of(v))).toEqual([B16, M8]);
        expect(give(d, of(v, { min: 2 }))).toEqual([B16]);
        expect(give(d, of(v, { min: 3 }))).toEqual([]);
        expect(give(d, of(v, { years: { from: 1905 } }))).toEqual([B16]);
        // Lubor alone is there in those years.
        expect(give(d, of(v, { min: 2, years: { from: 1905 } }))).toEqual([]);
        expect(give(d, of(v, { years: { to: 1820 } }))).toEqual([M8]);
    });

    it('someone married into it, the wedding in the years', () => {
        const d = tree();
        const any = give(d, cond('hMarriedIn', {}));
        expect(any).toContain(B16);
        expect(give(d, cond('hMarriedIn', { years: { from: 1860, to: 1865 } }))).toEqual([B16]);
        expect(give(d, cond('hMarriedIn', { years: { from: 1900 } }))).toEqual([]);
    });
});

describe('conditions about the house (K1.3)', () => {
    it('has and has not a picture, a location, a name of its own', () => {
        const d = tree();
        const has = (what: string, have = true): string[] => give(d, cond('hHas', { what, have }));
        expect([has('portrait'), has('portrait', false)]).toEqual([[M8], [B16, B9]]);
        expect([has('location'), has('location', false)]).toEqual([[B9], [B16, M8]]);
        expect([has('name'), has('name', false)]).toEqual([[B9], [B16, M8]]);
    });

    it('people and generations, at least and at most', () => {
        const d = tree();
        const n = (what: string, cmp: string, k: number): string[] => give(d, cond('hCount', { what, cmp, n: k }));
        expect(n('persons', 'min', 0)).toEqual(ALL);
        for (const what of ['persons', 'generations']) for (const k of [1, 2, 3, 4]) {
            expect([...n(what, 'min', k), ...n(what, 'max', k - 1)].sort(), `${what} ${k}`).toEqual(ALL);
        }
        // Svatobor and Radegunda in no. 9.
        expect(n('persons', 'max', 2)).toContain(B9);
        expect(n('generations', 'min', 2)).toContain(B16);
    });

    it('a town, and its surroundings by the house’s own location, else by its town', () => {
        const d = tree();
        const near = (placeKey: string, km: number): string[] => give(d, cond('hNear', { placeKey, placeName: '', km }));
        expect(near('belokamen', 0)).toEqual([B16, B9]);
        expect(near('mlynkovice', 0)).toEqual([M8]);
        // No. 9 of Bělokamen stands by Mlýnkovice.
        expect(near('mlynkovice', 2)).toEqual([B9, M8]);
        expect(near('mlynkovice', 10)).toEqual(ALL);
    });

    it('a period, a text without accents, a house and another list', () => {
        const d = tree({ personLists: [houses('jine', { houses: [{ house: M8, name: '' }] }), houses('sam', { custom: auto(group('all', cond('hText', { query: 'belokamen' }))) })] });
        expect(give(d, cond('hYears', { from: 1930 }))).toEqual([B16]);
        expect(give(d, cond('hYears', { to: 1803 }))).toEqual([B9]);
        expect(give(d, cond('hText', { query: 'u prouzalu' }))).toEqual([B9]);
        expect(give(d, cond('hText', { query: 'BĚLOKAMEN 16' }))).toEqual([B16]);
        expect(give(d, cond('hItem', { house: M8, houseName: '' }))).toEqual([M8]);
        expect(give(d, cond('hList', { listId: 'jine', listName: '' }))).toEqual([M8]);
        expect(give(d, cond('hList', { listId: 'sam', listName: '' }))).toEqual([B16, B9]);
    });

    it('or, a group in a group, and one house added or left out by hand (K1.5)', () => {
        const d = tree();
        const item = (house: string, not = false): RuleCond => cond('hItem', { house, houseName: '' }, not);
        expect(give(d, group('any', cond('hHas', { what: 'name', have: true }), item(M8)))).toEqual([B9, M8]);
        expect(give(d, group('all', cond('hText', { query: 'belokamen' }), item(B9, true)))).toEqual([B16]);
        expect(give(d, group('any', group('all', cond('hText', { query: 'belokamen' }), cond('hHas', { what: 'name', have: false })), item(M8)))).toEqual([B16, M8]);
    });

    it('a loop through three lists of both kinds is an issue (K3.2)', () => {
        const people = (id: string, listId: string): PersonList => ({ id, name: id, dynamic: false, sort: 'old', updated: AT, personIds: [], custom: auto(group('all', cond('livedInHouseList', { listId, listName: listId }))) } as unknown as PersonList);
        const lists = [people('lide', 'b'), houses('a', {}), houses('b', { custom: auto(group('all', cond('hList', { listId: 'a', listName: 'a' }))) })];
        const back = group('all', cond('hPeople', { by: 'list', listId: 'lide', listName: 'lide' }));
        expect(ruleIssues(back, { lists, listId: 'a' })).toEqual([expect.objectContaining({ kind: 'cycle', names: ['a', 'lide', 'b', 'a'] })]);
        expect(ruleIssues(back, { lists, listId: 'jiny' })).toEqual([]);
    });
});

describe('a corrected number', () => {
    const renumbered = (d: StromData): StromData => {
        const next = structuredClone(d);
        for (const p of Object.values(next.persons)) {
            if (p.birthAddress === 'čp. 8') p.birthAddress = 'čp. 18';
            if (p.deathAddress === 'čp. 8') p.deathAddress = 'čp. 18';
        }
        return next;
    };
    const item = (not = false): RuleCond => cond('hItem', { house: M8, houseName: 'Mlýnkovice čp. 8' }, not);

    it('the house a rule names follows it, in a group and after "except" too; the list is then a changed one', () => {
        const d = tree();
        const lists = [houses('l', { custom: auto(group('all', cond('hCount', { what: 'persons', cmp: 'min', n: 1 }), group('any', item()))) }), houses('bez', { custom: auto(group('all', item(true)), false) })];
        const [l, bez] = listsWithHousesMoved(lists, d, renumbered(d), 'NOW')!;
        expect((l!.custom!.root.items[1] as RuleGroup).items[0]).toMatchObject({ c: 'hItem', p: { house: 'mlynkovice|18' } });
        expect(((l!.custom!.root.items[1] as RuleGroup).items[0] as { p: { houseName: string } }).p.houseName).toContain('18');
        expect(bez!.custom!.root.items[0]).toMatchObject({ not: true, p: { house: 'mlynkovice|18' } });
        expect([l!.updated, bez!.updated]).toEqual(['NOW', 'NOW']);
        expect(give(renumbered(d), l!.custom!.root)).toEqual(['mlynkovice|18']);
    });

    it('only the content of an automatic list moved: its time stays; a fixed list has the new one', () => {
        const d = tree();
        const kept = [{ house: M8, name: 'Mlýnkovice čp. 8' }];
        const lists = [houses('sam', { houses: kept, custom: auto(group('all', cond('hHistory', {}))) }), houses('pevny', { houses: kept })];
        const out = listsWithHousesMoved(lists, d, renumbered(d), 'NOW')! as ItemList[];
        expect(out.map(l => [l.houses![0]!.house, l.updated])).toEqual([['mlynkovice|18', AT], ['mlynkovice|18', 'NOW']]);
        expect(listsWithHousesMoved(lists, d, d, 'NOW')).toBe(lists);
    });
});

describe('time on a large made-up tree', () => {
    it('the order read once for a long sort is the same order', () => {
        const texts = ['čp. 12', '4', 'Kopřivná 12', 'mlýn', '13/2', 'Haus Nr. 4', '12a', 'kopřivná 2', 'čp. 4', 'u kostela', ''];
        const byNumber = housesComparer();
        for (const a of texts) for (const b of texts) expect(Math.sign(byNumber(a, b)), `${a} ${b}`).toBe(Math.sign(compareHouses(a, b)));
        expect([...texts].sort(byNumber)).toEqual([...texts].sort(compareHouses));
    });

    /** 5 000 people, a house at every place they were born, lived or died: over 1 000 houses in 120 villages. */
    function setup(): { data: StromData; lists: PersonList[] } {
        const { data } = syntheticTree({ persons: 5000 });
        (Object.values(data.persons) as Person[]).forEach((p, i) => {
            if (p.birthPlace) p.birthAddress = `čp. ${1 + (i % 23)}`;
            if (p.deathPlace) p.deathAddress = `čp. ${1 + ((i * 7) % 23)}`;
        });
        const rod = [...lineageIndexOf(data).rods.keys()][0]!;
        const people = { id: 'lide', name: 'lide', dynamic: false, sort: 'old', updated: AT, personIds: [], custom: auto(group('all', cond('born', { from: 1750, to: 1850 }))) } as unknown as PersonList;
        const lists = [
            people,
            houses('rod', { custom: auto(group('all', of({ by: 'rod', rodIds: [rod], rodName: '' }))) }),
            houses('ze-seznamu', { custom: auto(group('all', of({ by: 'list', listId: 'lide', listName: '' }, { min: 2 }), cond('hCount', { what: 'persons', cmp: 'min', n: 3 }))) }),
            houses('historie', { custom: auto(group('all', cond('hHistory', {}), cond('hYears', { from: 1800, to: 1850 }))) }),
        ];
        return { data: { ...data, personLists: lists }, lists };
    }

    const BUDGET = 150;
    it(`three automatic lists of houses within ${BUDGET} ms over the tree's own index`, () => {
        const { data, lists } = setup();
        const all = evalItemNode(lineageIndexOf(data), cond('hCount', { what: 'persons', cmp: 'min', n: 0 })).size;
        expect(all).toBeGreaterThan(1000);
        for (const l of lists.slice(1)) expect(liveItemList(lineageIndexOf(data), l as ItemList).houses!.length, l.id).toBeGreaterThan(0);
        let ix = lineageIndexOf({ ...data });
        const run = (): void => { for (const l of lists) withItemSnapshot(ix, l); };
        // The index is made after each change with no list at all too, so its time is not the lists'.
        const m = measureAgainstBudget(() => { run(); ix = { ...ix, data: { ...data } }; }, { budgetMs: BUDGET, calibrationRounds: 4, referenceMs: 22, minPairs: 2, maxPairs: 5, maxWallMs: 60_000 });
        console.log(budgetReport(`three automatic lists of houses, ${all} houses`, m, BUDGET));
        if (m.judged) expect(m.ms).toBeLessThan(BUDGET);
    }, 180_000);
});
