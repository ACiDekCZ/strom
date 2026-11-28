/**
 * The houses in "What the research knows" (spec 145 T9 §7): the rows of
 * `GET /houses` with a record paired with the tree's houses, a house the
 * research knows nothing of left out, the parts of a row (an older research
 * without `summary.look` never says "look known"), the section's summary
 * and search with houses, and nothing at all in a tree without houses or
 * from a research without `house`. The tree is invented: the Prouzals of
 * Bělokamen, the Kvitelkas of Kopřivná and Horní Lhotka.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import type { HouseId, Person, PersonId, StromData } from '../types.js';
import type { HouseListRow, HouseSummary } from '../house-bridge.js';
import { collectHouses, type TreeHouse } from '../houses.js';
import { houseKnowsSomething, knowsHouseParts, knowsHouseRows } from '../knows-houses.js';
import { knowsSearchDoc, knowsSearchIndex, knowsSearchSource, type KnowsSearchRow } from '../knows-search.js';
import { knowsKindChoice, knowsKindOfKey } from '../knows-kind.js';
import { chipCount, searchSection } from '../section-search-filter.js';
import { tokenize } from '../section-search-match.js';
import { getStringsForLang, setLanguage, strings } from '../strings.js';
import { DataManager } from '../data.js';
import { researchOverviewMethods } from '../ui/research-overview-ui.js';

afterEach(() => {
    setLanguage('cs');
    vi.restoreAllMocks();
});

function person(id: string, first: string, last: string, o: Partial<Person> = {}): Person {
    return { id: id as PersonId, firstName: first, lastName: last, gender: 'male', isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...o };
}

/** Five houses in three towns, a person born in each (one of Bělokamen čp. 16 named after the farm). */
function village(): StromData {
    const at = (id: string, town: string, house: string, year: string): Person =>
        person(id, 'Bořivoj', 'Prouzal', { birthPlace: town, birthAddress: house, birthDate: year });
    const persons = [
        at('a', 'Kopřivná', 'čp. 21', '1850'),
        at('b', 'Bělokamen', 'čp. 16', '1801'),
        at('c', 'Bělokamen', 'čp. 7', '1820'),
        at('d', 'Horní Lhotka', 'čp. 2', '1830'),
        at('e', 'Kopřivná', 'čp. 3', '1840'),
        at('f', 'Bělokamen', 'čp. 40', '1860'),
    ];
    return {
        persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'], partnerships: {},
        houses: { ['belokamen|16' as HouseId]: { name: 'U Prouzalů' } },
    } as StromData;
}

/** No house anywhere: places without a number. */
function noHouses(): StromData {
    const persons = [person('a', 'Bořivoj', 'Prouzal', { birthPlace: 'Bělokamen', birthDate: '1801' })];
    return { persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'], partnerships: {} };
}

const sum = (o: Partial<HouseSummary> = {}): HouseSummary => ({ events: 0, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0, ...o });

function row(key: string, town: string, house: string, s: HouseSummary, o: Partial<HouseListRow> = {}): HouseListRow {
    return { id: `A${key.length}${house.replace(/\D/g, '')}`, key: key as HouseId, place: { key: town.toLowerCase(), name: town }, house, state: 'done', persons: 1, summary: s, ...o };
}

/** The research's list (as `GET /houses` sends it): Bělokamen čp. 40 known by a task only, Kopřivná čp. 21 with nothing known. */
const LIST: HouseListRow[] = [
    row('belokamen|16', 'Bělokamen', 'čp. 16', sum({ holders: 4, residents: 7, unknown: 2, events: 3, look: true }), { numbers: [{ number: '12', certainty: 'high' }, { number: '16' }] }),
    row('belokamen|7', 'Bělokamen', 'čp. 7', sum({ holders: 2, residents: 5, unknown: 1 })),
    row('horni lhotka|2', 'Horní Lhotka', 'čp. 2', sum({ holders: 1, residents: 3 })),
    // An older research: no `look` (nor `located`) in its summary.
    row('koprivna|3', 'Kopřivná', 'čp. 3', sum({ holders: 3, residents: 6 })),
    row('koprivna|21', 'Kopřivná', 'čp. 21', sum()),
    { ...row('belokamen|40', 'Bělokamen', 'čp. 40', sum({ materials: 2 })), id: undefined, state: 'queued' },
];
const byKey = new Map(LIST.map(r => [r.key as string, r]));
const rowOf = (h: TreeHouse): HouseListRow | null => byKey.get(h.id) ?? null;

describe('the houses the research knows (§7)', () => {
    const houses = collectHouses(village());

    it('one row per house with a record, in the tree\'s order (town, then number); a house the research knows nothing of left out', () => {
        const rows = knowsHouseRows(houses, rowOf);
        expect(rows.map(r => r.key)).toEqual(['x:belokamen|7', 'x:belokamen|16', 'x:horni lhotka|2', 'x:koprivna|3']);
        // Bělokamen čp. 40: known by a task only (no `id`); Kopřivná čp. 21: every count 0, no look.
        expect(rows.some(r => r.houseId === ('belokamen|40' as HouseId))).toBe(false);
        expect(rows.some(r => r.houseId === ('koprivna|21' as HouseId))).toBe(false);
        expect(houseKnowsSomething(LIST[4])).toBe(false);
        expect(houseKnowsSomething({ summary: sum({ look: true }) })).toBe(true);
        expect(houseKnowsSomething({ summary: sum({ passed: 1 }) })).toBe(true);
        const r16 = rows[1];
        expect(r16).toMatchObject({ houseId: 'belokamen|16', title: 'Bělokamen čp. 16', holders: 4, residents: 7, look: true, unknown: 2, conflict: false, house: true });
    });

    it('a row\'s parts: holders, residents, the look known; a part with 0 left out (cs, en, de, pl)', () => {
        const rows = knowsHouseRows(houses, rowOf);
        setLanguage('cs');
        expect(knowsHouseParts(rows[1])).toEqual(['4 držitelé', '7 obyvatel', 'podoba známá']);
        expect(knowsHouseParts(rows[2])).toEqual(['1 držitel', '3 obyvatelé']);
        expect(knowsHouseParts({ holders: 0, residents: 0, look: true })).toEqual(['podoba známá']);
        setLanguage('en');
        expect(knowsHouseParts(rows[1])).toEqual(['4 holders', '7 residents', 'look known']);
        expect(strings.live.knowsHouseUnknown(2)).toBe('What is not known: 2 ›');
        expect([getStringsForLang('de').live.knowsHouseHolders(4), getStringsForLang('de').live.knowsHouseLook]).toEqual(['4 Besitzer', 'Aussehen bekannt']);
        expect([getStringsForLang('pl').live.knowsHouseResidents(7), getStringsForLang('pl').live.knowsHouseUnknown(2)]).toEqual(['7 mieszkańców', 'Czego nie wiemy: 2 ›']);
        expect(getStringsForLang('cs').live.knowsHouseUnknownAria('Bělokamen čp. 16', 2)).toBe('Co nevíme o domě Bělokamen čp. 16: 2');
    });

    it('an older research without summary.look: no "look known", nothing breaks', () => {
        const rows = knowsHouseRows(houses, rowOf);
        const kopr = rows.find(r => r.houseId === ('koprivna|3' as HouseId))!;
        expect(kopr.look).toBe(false);
        setLanguage('cs');
        expect(knowsHouseParts(kopr)).toEqual(['3 držitelé', '6 obyvatel']);
        // A row without any of the T9 fields at all (nor `numbers`): still a row.
        const old = { ...LIST[1], summary: { events: 0, holders: 2, residents: 0, unknown: 0, materials: 0, passed: 0 } };
        const only = knowsHouseRows(houses, h => h.id === ('belokamen|7' as HouseId) ? old : null);
        expect(only.map(r => [r.key, r.look])).toEqual([['x:belokamen|7', false]]);
        expect(knowsHouseParts(only[0])).toEqual(['2 držitelé']);
    });

    it('a research row reached by two houses of the tree counts once', () => {
        const one = LIST[1];
        const rows = knowsHouseRows(houses, h => h.townKey === 'belokamen' ? one : null);
        expect(rows).toHaveLength(1);
    });
});

describe('the section\'s summary with houses (§7)', () => {
    it('"2 conflicts · 3 hypotheses · 5 houses"; a part with 0 left out (cs, en, de, pl)', () => {
        expect(getStringsForLang('cs').live.knowsSum(2, 3, 5)).toBe('2 rozpory · 3 hypotézy · 5 domů');
        expect(getStringsForLang('en').live.knowsSum(2, 3, 5)).toBe('2 conflicts · 3 hypotheses · 5 houses');
        expect(getStringsForLang('de').live.knowsSum(2, 3, 1)).toBe('2 Widersprüche · 3 Hypothesen · 1 Haus');
        expect(getStringsForLang('pl').live.knowsSum(2, 3, 5)).toBe('2 sprzeczności · 3 hipotezy · 5 domów');
        expect(getStringsForLang('cs').live.knowsSum(0, 0, 2)).toBe('2 domy');
        // No houses (a tree without houses, a research without `house`): as before, no part, no "0 houses".
        expect(getStringsForLang('cs').live.knowsSum(2, 3, 0)).toBe('2 rozpory · 3 hypotézy');
        expect(getStringsForLang('en').live.knowsSum(1, 0, 0)).toBe('1 conflict');
    });
});

describe('the section\'s search with houses (§7)', () => {
    const houses = knowsHouseRows(collectHouses(village()), rowOf);
    const CONFLICT: KnowsSearchRow = { key: 'c:p1:X0007', conflict: true, name: 'Kunhuta Hejlová', personRef: 'P0031', words: ['Místo sňatku', 'Bělokamen', 'Kopřivná'] };
    const HYPO: KnowsSearchRow = { key: 'h:p2:H0022', conflict: false, name: 'Vendelín Kvitelka', personRef: 'P0047', words: ['Otec je Matěj Kvitelka'], hypoId: 'H0022' };
    const all = [CONFLICT, HYPO, ...houses];
    const find = (q: string, chip: 'all' | 'con' | 'hyp' | 'house' = 'all') =>
        searchSection(knowsSearchIndex(null, all, 'cs').index, tokenize(q), knowsKindOfKey, chip);

    it('a house is searched by its town and number, its older numbers and its name; it has no H…', () => {
        const b16 = houses.find(r => r.key === 'x:belokamen|16')!;
        expect(knowsSearchSource(b16)).toBe('Bělokamen čp. 16 12 U Prouzalů');
        expect(knowsSearchDoc(b16).hn).toBeUndefined();
        expect(find('prouzalu').matched).toEqual(['x:belokamen|16']);
        // An older number (the research's čp. 12).
        expect(find('belokamen 12').matched).toEqual(['x:belokamen|16']);
        expect(find('lhotka').matched).toEqual(['x:horni lhotka|2']);
    });

    it('"bělo" finds the conflict and the houses; the chips count what was found of each kind', () => {
        const res = find('bělo');
        expect(res.matched).toEqual(['c:p1:X0007', 'x:belokamen|7', 'x:belokamen|16']);
        expect(chipCount(res, 'all', all.length)).toBe(3);
        expect(chipCount(res, 'house', houses.length)).toBe(2);
        expect(chipCount(res, 'hyp', 1)).toBe(0);
        // Under Houses only the houses are shown.
        expect(find('bělo', 'house').shown).toEqual(['x:belokamen|7', 'x:belokamen|16']);
        expect(find('', 'house').total).toBe(houses.length);
    });

    it('the index is built anew when a house\'s row says something else (a name given)', () => {
        const a = knowsSearchIndex(null, all, 'cs');
        expect(knowsSearchIndex(a, all.map(r => ({ ...r })), 'cs').index).toBe(a.index);
        const named = all.map(r => r.key === 'x:koprivna|3' ? { ...r, words: [...r.words, 'Na Kopečku'] } : r);
        expect(knowsSearchIndex(a, named, 'cs').index).not.toBe(a.index);
    });

    it('the kind chips with houses', () => {
        expect(knowsKindChoice(1, 1, houses.length, 'house')).toEqual({ kind: 'house', chips: true, kinds: ['con', 'hyp', 'house'] });
    });
});

describe('where the houses come from (§7)', () => {
    /** The overview's UI, the research's list as given; every method not named answers "nothing". */
    function ui(o: { bridge: boolean; list?: HouseListRow[] }): never {
        const rows = new Map((o.list ?? []).map(r => [r.key as string, r]));
        const target: Record<string, unknown> = {
            houseResearchBridge: () => o.bridge ? { researchId: 'R1', base: 'http://127.0.0.1:1', features: ['house'] } : null,
            houseStatesSync: () => {},
            houseResearchRow: (h: TreeHouse) => rows.get(h.id) ?? null,
        };
        return new Proxy(target, { get: (t, k) => (k in t ? t[k as string] : () => null) }) as never;
    }

    it('from the research\'s list paired with the tree\'s houses', () => {
        vi.spyOn(DataManager, 'getData').mockReturnValue(village());
        vi.spyOn(DataManager, 'getRevision').mockReturnValue(9101);
        const rows = researchOverviewMethods.knowsHousesNow.call(ui({ bridge: true, list: LIST }));
        expect(rows.map(r => r.key)).toEqual(['x:belokamen|7', 'x:belokamen|16', 'x:horni lhotka|2', 'x:koprivna|3']);
    });

    it('a research without the feature `house`: no houses (the list is not even asked for)', () => {
        const data = vi.spyOn(DataManager, 'getData').mockReturnValue(village());
        const sync = vi.fn();
        const u = ui({ bridge: false, list: LIST }) as unknown as Record<string, unknown>;
        const withSync = new Proxy(u, { get: (t, k) => (k === 'houseStatesSync' ? sync : t[k as string]) }) as never;
        expect(researchOverviewMethods.knowsHousesNow.call(withSync)).toEqual([]);
        expect(sync).not.toHaveBeenCalled();
        expect(data).not.toHaveBeenCalled();
    });

    it('a tree without houses: none, whatever the research lists', () => {
        vi.spyOn(DataManager, 'getData').mockReturnValue(noHouses());
        vi.spyOn(DataManager, 'getRevision').mockReturnValue(9102);
        expect(collectHouses(noHouses())).toEqual([]);
        expect(researchOverviewMethods.knowsHousesNow.call(ui({ bridge: true, list: LIST }))).toEqual([]);
        // So the section stays as before: no chip, no part of the summary.
        expect(knowsKindChoice(2, 3, 0, 'all').kinds).toEqual(['con', 'hyp']);
        expect(getStringsForLang('cs').live.knowsSum(2, 3, 0)).toBe('2 rozpory · 3 hypotézy');
    });

    it('a research that knows nothing of the tree\'s houses: none', () => {
        vi.spyOn(DataManager, 'getData').mockReturnValue(village());
        vi.spyOn(DataManager, 'getRevision').mockReturnValue(9103);
        expect(researchOverviewMethods.knowsHousesNow.call(ui({ bridge: true, list: [LIST[4], LIST[5]] }))).toEqual([]);
        expect(researchOverviewMethods.knowsHousesNow.call(ui({ bridge: true, list: [] }))).toEqual([]);
    });
});
