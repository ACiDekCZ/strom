/**
 * The Houses window's view "Show" without the DOM (spec 145 T31 §1.1): the ancestors' houses of the home person
 * (direct ancestors only, a partner of an ancestor not), the houses of a research line (a side branch added to it
 * counted, a person in it only as a partner not), and what the view does to the towns' counts, "More houses" and
 * the count of every house of the tree ("· of 48").
 *
 * The tree: helpers/houses-view-fixture.ts (Radhost Kvitelka the home person).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { collectHouses } from '../houses.js';
import {
    ancestorsViewSet, houseInView, houseSearchText, houseTownGroups, housesActionScope, housesByThreshold, housesViewSet, lineViewSet,
    sameHousesView, type HousesView,
} from '../houses-view.js';
import { researchLinesOf } from '../ui/table-view/table-research.js';
import { setLanguage, strings } from '../strings.js';
import type { PersonId } from '../types.js';
import { villages, withLines } from './helpers/houses-view-fixture.js';

const ANCESTORS: HousesView = { kind: 'ancestors' };
const ALL: HousesView = { kind: 'all' };

beforeAll(() => setLanguage('en'));

describe('the view "Ancestors\' houses"', () => {
    const data = villages();
    const houses = collectHouses(data);
    const set = ancestorsViewSet(data, 'radhost' as PersonId);
    const ids = (view: HousesView, s = set): string[] => houses.filter(h => houseInView(h, view, s)).map(h => h.id).sort();

    it('holds the home person and the direct ancestors, never a partner of an ancestor', () => {
        expect([...set!].sort()).toEqual(['dobromil', 'dobroslava', 'radegunda', 'radhost', 'svatobor']);
        expect(set!.has('vendelina' as PersonId)).toBe(false);
    });

    it('an ancestor\'s house and the home person\'s own are in it; the house of an ancestor\'s partner and of no kin are not', () => {
        expect(ids(ANCESTORS)).toEqual(['belokamen|16', 'hvozdnice|5']);
        expect(houses.some(h => h.id === 'hvozdnice|8')).toBe(true);
    });

    it('without a home person there is no set and no house; "All houses" has every one', () => {
        expect(ancestorsViewSet(data, null)).toBeNull();
        expect(ancestorsViewSet(data, 'nobody' as PersonId)).toBeNull();
        expect(ids(ANCESTORS, null)).toEqual([]);
        expect(ids(ALL, null)).toEqual(houses.map(h => h.id).sort());
    });

    it('the home person\'s view shows the ancestors of the person given for it, and is not the chosen person\'s view (1221)', () => {
        const lines = (): never => { throw new Error('no lines for ancestors'); };
        const home: HousesView = { kind: 'home' };
        const s = housesViewSet(data, home, 'radhost' as PersonId, lines);
        expect(houses.filter(h => houseInView(h, home, s)).map(h => h.id).sort()).toEqual(['belokamen|16', 'hvozdnice|5']);
        expect(sameHousesView(home, ANCESTORS)).toBe(false);
    });

    it('housesViewSet works the set out for the view (none for "All houses")', () => {
        const lines = (): never => { throw new Error('no lines for ancestors'); };
        expect([...housesViewSet(data, ANCESTORS, 'radhost' as PersonId, lines)!].sort()).toEqual([...set!].sort());
        expect(housesViewSet(data, ALL, 'radhost' as PersonId, lines)).toBeNull();
    });
});

describe('the view "Houses of a line"', () => {
    const data = withLines(villages());
    const houses = collectHouses(data);
    const model = researchLinesOf(data);

    it('holds the line\'s people and a side branch added to it, never one in it only as a partner', () => {
        expect([...lineViewSet(data, model, 'G1')].sort()).toEqual(['kresomysl', 'lubomir']);
        expect([...lineViewSet(data, model, 'G2')]).toEqual(['radhost']);
        expect(lineViewSet(data, model, 'G9').size).toBe(0);
    });

    it('its houses: the line\'s people\'s, not the partner\'s', () => {
        const view: HousesView = { kind: 'line', lineId: 'G1' };
        const set = housesViewSet(data, view, null, () => model);
        expect(houses.filter(h => houseInView(h, view, set)).map(h => h.id)).toEqual(['belokamen|7']);
    });

    it('a tree without lines: an empty set', () => {
        const plain = villages();
        expect(lineViewSet(plain, researchLinesOf(plain), 'G1').size).toBe(0);
    });

    it('sameHousesView compares the kind and the line', () => {
        expect(sameHousesView({ kind: 'line', lineId: 'G1' }, { kind: 'line', lineId: 'G1' })).toBe(true);
        expect(sameHousesView({ kind: 'line', lineId: 'G1' }, { kind: 'line', lineId: 'G2' })).toBe(false);
        expect(sameHousesView(ANCESTORS, ALL)).toBe(false);
    });
});

describe('houseTownGroups with a view', () => {
    const data = villages();
    const houses = collectHouses(data);
    const texts = new Map(houses.map(h => [h.id, houseSearchText(h, data)]));
    const set = ancestorsViewSet(data, 'radhost' as PersonId);
    const inView = (h: Parameters<typeof houseInView>[0]): boolean => houseInView(h, ANCESTORS, set);

    it('without a view: every house, totalTree the same as total', () => {
        const r = houseTownGroups(houses, { query: '', onlyHistory: false }, 'number', texts, 'en');
        expect(r).toMatchObject({ shown: houses.length, total: houses.length, totalTree: houses.length });
    });

    it('counts only the view\'s houses (the towns\' meta and "More houses" too); totalTree counts every house of the tree', () => {
        const r = houseTownGroups(houses, { query: '', onlyHistory: false, view: ANCESTORS, inView }, 'number', texts, 'en');
        expect(r.shown).toBe(2);
        expect(r.total).toBe(2);
        expect(r.totalTree).toBe(houses.length);
        const bel = r.groups.find(g => g.townKey === 'belokamen')!;
        const hvo = r.groups.find(g => g.townKey === 'hvozdnice')!;
        // Bělokamen in the view: čp. 16 only (čp. 7 and čp. 40 of the Trnovec family are not).
        expect(bel.total).toBe(1);
        expect([...bel.houses, ...bel.more].map(h => h.id)).toEqual(['belokamen|16']);
        expect(bel.persons).toBe(5);
        // Hvozdnice: Radhost's čp. 5 (below the threshold, "More houses (1)"), not Vendelína's čp. 8.
        expect(hvo.total).toBe(1);
        expect(hvo.more.map(h => h.id)).toEqual(['hvozdnice|5']);
        expect(strings.houses.more(hvo.more.length)).toContain('1');
        // Without the view Hvozdnice has both houses (Vendelína's čp. 8 too).
        const all = houseTownGroups(houses, { query: '', onlyHistory: false }, 'number', texts, 'en');
        const hvoAll = all.groups.find(g => g.townKey === 'hvozdnice')!;
        expect([...hvoAll.houses, ...hvoAll.more].map(h => h.id).sort()).toEqual(['hvozdnice|5', 'hvozdnice|8']);
    });

    it('the search and the town work inside the view; totalTree keeps to the town chosen', () => {
        const q = houseTownGroups(houses, { query: 'Trnovec', onlyHistory: false, view: ANCESTORS, inView }, 'number', texts, 'en');
        expect(q.shown).toBe(0);
        const t = houseTownGroups(houses, { query: '', onlyHistory: false, town: 'Bělokamen', view: ANCESTORS, inView }, 'number', texts, 'en');
        expect(t).toMatchObject({ shown: 1, total: 1, totalTree: 3, towns: 1 });
    });

    it('the bar\'s "· of N" and the view\'s names in every language', () => {
        expect(strings.houses.view.countOf(48)).toBe('· of 48');
        setLanguage('cs');
        try {
            expect(strings.houses.view.countOf(48)).toBe('· z 48');
            expect(strings.houses.view.emptyQuery(strings.houses.view.gen.ancestors('Radhost Kvitelka'), 'Kapr'))
                .toBe('Žádný z domů předků osoby Radhost Kvitelka neodpovídá hledání „Kapr“.');
            expect(strings.houses.view.outside(strings.houses.view.houseWhat('Bělokamen čp. 7'), strings.houses.view.among.ancestors('Radhost Kvitelka')))
                .toBe('Dům Bělokamen čp. 7 není mezi domy předků osoby Radhost Kvitelka; zobrazeny jsou všechny domy.');
            expect(strings.houses.view.back(strings.houses.view.short.ancestors)).toBe('Zpět na domy předků');
            setLanguage('de');
            expect(strings.houses.view.emptyQuery(strings.houses.view.gen.ancestors('Radhost Kvitelka'), 'Kapr'))
                .toBe('Keines der Häuser der Vorfahren von Radhost Kvitelka passt zur Suche „Kapr“.');
            setLanguage('pl');
            expect(strings.houses.view.back(strings.houses.view.short.line('↑', 'Trnovci'))).toBe('Wróć do domów linii ↑ Trnovci');
        } finally {
            setLanguage('en');
        }
    });

    it('the town\'s note "only … in the town" in its own case, not the form after "Back to" (drobnosti 20 Dec 2026)', () => {
        const note = (): [string, string] => [strings.houses.many.townNote(strings.houses.view.note.ancestors),
            strings.houses.many.townNote(strings.houses.view.note.line('↑', 'Trnovci'))];
        expect(note()).toEqual(['only ancestors’ houses in the town', 'only houses of line ↑ Trnovci in the town']);
        try {
            setLanguage('cs');
            expect(note()).toEqual(['jen domy předků v obci', 'jen domy linie ↑ Trnovci v obci']);
            setLanguage('de');
            expect(note()).toEqual(['nur die Häuser der Vorfahren im Ort', 'nur die Häuser der Linie ↑ Trnovci im Ort']);
            // "Back to" keeps its dative.
            expect(strings.houses.view.back(strings.houses.view.short.ancestors)).toBe('Zurück zu den Häusern der Vorfahren');
            setLanguage('pl');
            expect(note()).toEqual(['tylko domy przodków w miejscowości', 'tylko domy linii ↑ Trnovci w miejscowości']);
            expect(strings.houses.view.back(strings.houses.view.short.ancestors)).toBe('Wróć do domów przodków');
        } finally {
            setLanguage('en');
        }
    });
});

describe('the houses an action over the view takes (spec 145 T31 §2.1)', () => {
    const data = villages();
    const houses = collectHouses(data);
    const set = ancestorsViewSet(data, 'radhost' as PersonId);
    const inView = (h: Parameters<typeof houseInView>[0]): boolean => houseInView(h, ANCESTORS, set);
    const ids = (list: readonly { id: string }[]): string[] => list.map(h => h.id).sort();

    it('the view\'s houses (every town, or one), never an other\'s; without a view every house', () => {
        expect(ids(housesActionScope(houses, { inView, onlyHistory: false }))).toEqual(['belokamen|16', 'hvozdnice|5']);
        expect(ids(housesActionScope(houses, { inView, onlyHistory: false }, null, 'hvozdnice'))).toEqual(['hvozdnice|5']);
        expect(housesActionScope(houses, { onlyHistory: false })).toHaveLength(houses.length);
    });

    it('the chips count ("With history", "Researched" with the research\'s states), the search does not', () => {
        expect(ids(housesActionScope(houses, { inView, onlyHistory: true }))).toEqual(['belokamen|16']);
        const doneOf = (h: { id: string }): string | null => (h.id === 'hvozdnice|5' ? '2026-12-01' : null);
        expect(ids(housesActionScope(houses, { inView, onlyHistory: false, researched: true }, doneOf))).toEqual(['hvozdnice|5']);
        // "Researched" without the research's states: no chip at all (as the list).
        expect(ids(housesActionScope(houses, { inView, onlyHistory: false, researched: true }, null))).toEqual(['belokamen|16', 'hvozdnice|5']);
        // A filter with a search text: the type has no place for it, the list's search never narrows an action.
        const withSearch = { inView, onlyHistory: false, query: 'Trnovec' };
        expect(ids(housesActionScope(houses, withSearch))).toEqual(['belokamen|16', 'hvozdnice|5']);
    });

    it('"With maybe family" (spec 145 T34): the houses with open hypotheses of the family, nothing without the research\'s count', () => {
        const familyOf = (h: { id: string }): number => (h.id === 'belokamen|16' ? 2 : 0);
        expect(ids(housesActionScope(houses, { inView, onlyHistory: false, family: true }, null, undefined, familyOf))).toEqual(['belokamen|16']);
        expect(ids(housesActionScope(houses, { inView, onlyHistory: false, family: true }, null, undefined, null))).toEqual(['belokamen|16', 'hvozdnice|5']);
        // The list as the action: one town left with a house below the threshold passing (shown under "More houses").
        const below = (h: { id: string }): number => (h.id === 'hvozdnice|5' ? 1 : 0);
        const r = houseTownGroups(houses, { query: '', onlyHistory: false, family: true }, 'number', undefined, 'en', undefined, below);
        expect(r.shown).toBe(1);
        expect(r.groups.map(g => [...g.houses, ...g.more].map(h => h.id))).toEqual([['hvozdnice|5']]);
        expect(houseTownGroups(houses, { query: '', onlyHistory: false, family: true }, 'number', undefined, 'en').shown).toBe(houses.length);
    });

    it('split by the threshold: the houses over it, those below only when asked; none over it: those below', () => {
        const split = housesByThreshold(housesActionScope(houses, { inView, onlyHistory: false }));
        expect(ids(split.main)).toEqual(['belokamen|16']);
        expect(ids(split.extra)).toEqual(['hvozdnice|5']);
        const below = housesByThreshold(housesActionScope(houses, { inView, onlyHistory: false }, null, 'hvozdnice'));
        expect(ids(below.main)).toEqual(['hvozdnice|5']);
        expect(below.extra).toEqual([]);
    });
});
