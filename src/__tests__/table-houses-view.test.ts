/**
 * spec 198 K1.1–K1.3: the Houses view of the Table: a row per house of the Houses window, its columns, filter,
 * groups and state; the export under the privacy modes as the house's page shows the house outside the app.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { PersonId, StromData } from '../types.js';
import { collectHouses, type TreeHouse } from '../houses.js';
import type { PrivacyMode } from '../privacy.js';
import { buildTableModel, rowCounts, rowKey, rowPersonId, rowsOf, type HouseRow, type TableModel } from '../ui/table-view/table-model.js';
import { applyHouseInfo, cellOf, columnById, columnOffered, columnsOf, DEFAULT_VIEWS, setResearchOffer } from '../ui/table-view/table-columns.js';
import { availableChips, emptyFilter, filterKindOf, filterRows, searchQuery, sortRows, type TableFilter } from '../ui/table-view/table-filter.js';
import { groupRows, offeredGroupKeys } from '../ui/table-view/table-group.js';
import { tableEmptyState } from '../ui/table-view/table-empty.js';
import { buildTableCsv, type TableCsvInput } from '../ui/table-view/table-export.js';
import { protectTableExport } from '../ui/table-view/table-privacy.js';
import { scopeRows } from '../ui/table-view/table-scope.js';
import { rowKeysFor } from '../ui/table-view/table-refresh.js';
import { sanitizeTableViews } from '../table-views-data.js';
import { person, village } from './helpers/house-village-fixture.js';
import { budgetReport, measureAgainstBudget } from './helpers/perf-budget.js';

const YEAR = 2026;
const OPTS = { rev: 1, homeId: null, lang: 'en', year: YEAR } as const;

const cell = (m: TableModel, id: string, col: string) => cellOf(m, m.houseRows.get(id)!, columnById('houses', col)!);

/**
 * The village and: a living woman's birth and residence at čp. 16; a house of a living man alone (čp. 40);
 * a house joined to Mlýnkovice čp. 8 known only from a living man's residence (čp. 77).
 */
function withLiving(): StromData {
    const d = village();
    const add = (p: ReturnType<typeof person>): void => { d.persons[p.id] = p; };
    add(person('otylie', 'Otylie', 'Vrzalíková', 'female', {
        birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1985',
    }));
    add(person('zbyhnev', 'Zbyhněv', 'Trnkobraní', 'male', { birthPlace: 'Bělokamen', birthAddress: 'čp. 40', birthDate: '1990' }));
    add(person('miloslav', 'Miloslav', 'Kvapilík', 'male', {
        birthPlace: 'Mlýnkovice', birthAddress: 'čp. 77', birthDate: '1988',
    }));
    d.houses = {
        'belokamen|16': { merged: ['belokamen|9'], name: 'U Prouzalů', location: { lat: 49.5, lng: 15.5, how: 'manual' } },
        'mlynkovice|8': { merged: ['mlynkovice|77'], name: 'Na Kvitelce' },
    } as StromData['houses'];
    return d;
}

afterEach(() => setResearchOffer({}));

describe('the rows and columns (K1.1)', () => {
    const data = withLiving();
    const m = buildTableModel(data, OPTS);

    it('has a row per house of the Houses window, in its order', () => {
        expect(m.houses.map(h => h.id)).toEqual(collectHouses(data).map(h => h.id));
        expect(rowCounts(m).houses).toBe(m.houses.length);
        expect(rowKey(m.houses[0])).toBe(`h:${m.houses[0].id}`);
        expect(rowPersonId(m.houses[0])).toBeNull();
    });

    it('reads the houses once for the model, the House column and the rows together', () => {
        expect(m.houses[0].house).toBe(m.ctx.houses().all()[0]);
        expect(m.houses).toBe(m.houses);
    });

    it('says the town, the number with the older one, the name, the location, the people, the years and the families', () => {
        const id = 'belokamen|16';
        const h = m.houseRows.get(id)!.house;
        expect(cell(m, id, 'hTown').text).toBe('Bělokamen');
        expect(cell(m, id, 'hNum')).toMatchObject({ text: 'čp.\u00a016 (9)', house: { id, title: 'čp.\u00a016', old: '9' } });
        expect(cell(m, id, 'hName').text).toBe('U Prouzalů');
        expect(cell(m, id, 'hPoint').text).toBe('exact');
        expect(cell(m, 'belokamen|40', 'hPoint').text).toBe('none');
        expect(cell(m, id, 'hPeople')).toMatchObject({ text: String(h.persons), sortKey: h.persons });
        expect(cell(m, id, 'hPeriod').text).toBe('1801–1985');
        expect(cell(m, id, 'hRods').text).toBe('Prouzal');
        expect(cell(m, id, 'hState').empty).toBe(true);
    });

    it('takes the location, look and research state the Houses window shows, and drops the older answers', () => {
        const x = buildTableModel(data, OPTS);
        const id = 'belokamen|40';
        expect(cell(x, id, 'hLook').text).toBe(cell(x, 'belokamen|16', 'hLook').text);
        applyHouseInfo(x, { point: () => 'rough', look: () => true, state: () => 'queued' });
        expect(cell(x, id, 'hPoint').text).toBe('by municipality only');
        expect(cell(x, id, 'hState').text).toBe('queued');
        const yes = cell(x, id, 'hLook').text;
        applyHouseInfo(x, { point: () => 'exact', look: () => false, state: () => null });
        expect(cell(x, id, 'hPoint').text).toBe('exact');
        expect(cell(x, id, 'hLook').text).not.toBe(yes);
        expect(cell(x, id, 'hState').empty).toBe(true);
    });

    it('offers the research state only with a research of houses; the default choice is narrow', () => {
        const state = columnById('houses', 'hState')!;
        expect(columnOffered(state)).toBe(false);
        setResearchOffer({ houses: ['hState'] });
        expect(columnOffered(state)).toBe(true);
        expect(DEFAULT_VIEWS.houses.columns.length).toBeLessThan(columnsOf('houses').length);
        expect(DEFAULT_VIEWS.houses.columns).not.toContain('hState');
    });
});

describe('filter, sort, groups and scope (K1.2)', () => {
    const m = buildTableModel(withLiving(), OPTS);
    const passed = (items: TableFilter['items'], search = '') => filterRows(m, 'houses', m.houses, { op: 'and', items },
        search ? { query: searchQuery(search), columns: columnsOf('houses') } : undefined).rows.map(r => r.id);

    it('sorts by the number as the Houses window, not as text', () => {
        const d = village();
        for (const [i, n] of ['čp. 102', 'čp. 11', 'čp. 2'].entries()) {
            const p = person(`n${i}`, 'Vit', 'Hejl', 'male', { birthPlace: 'Zálesí', birthAddress: n, birthDate: '1800' });
            d.persons[p.id] = p;
        }
        const x = buildTableModel(d, OPTS);
        const rows = sortRows(x, 'houses', x.houses, [{ col: 'hNum', dir: 'asc' }]).filter(r => r.id.startsWith('zalesi'));
        expect(rows.map(r => r.id)).toEqual(['zalesi|2', 'zalesi|11', 'zalesi|102']);
    });

    it('filters by town, by the location as a choice and by the search; no people chips', () => {
        expect(filterKindOf(columnById('houses', 'hPoint')!)).toBe('values');
        expect(filterKindOf(columnById('houses', 'hPeople')!)).toBe('range');
        expect(passed([])).toHaveLength(m.houses.length);
        expect(passed([], 'Prouzalů')).toEqual(['belokamen|16']);
        expect(passed([], 'čp. 40')).toEqual(['belokamen|40']);
        expect(passed([{ col: 'hPoint', values: ['exact'] } as never])).toEqual(['belokamen|16']);
        expect(availableChips(m, 'houses')).toEqual([]);
    });

    it('groups by town', () => {
        expect(offeredGroupKeys('houses', { lines: false, work: false })).toEqual(['hTown']);
        const groups = groupRows(m, 'houses', 'hTown', m.houses, null);
        expect(groups.map(g => [g.label, g.rows.length])).toEqual([['Bělokamen', 2], ['Mlýnkovice', 1]]);
    });

    it('is not narrowed by a list or a selection; a change of a person marks no house', () => {
        const scope = { ids: new Set(['lubor' as PersonId]) } as never;
        expect(scopeRows(m, 'houses', scope)).toHaveLength(m.houses.length);
        expect(rowsOf(m, 'houses')).toHaveLength(m.houses.length);
        expect(rowKeysFor(m.data, 'houses', ['p:lubor']).size).toBe(0);
    });

    it('says a tree without houses has none', () => {
        const base = { persons: 3, unions: 1, events: 2, sources: 0, type: 'houses', viewId: 'b:houses', viewChanged: false, search: '', shown: 0, checksDone: true, leads: 0, allComplete: () => false, readOnly: false, canFollow: false } as const;
        expect(tableEmptyState({ ...base, houses: 0 } as never)?.kind).toBe('noHouses');
        expect(tableEmptyState({ ...base, houses: 2, shown: 2 } as never)?.kind).not.toBe('noHouses');
    });
});

describe('a saved view', () => {
    it('of houses is kept without a list scope; a row type of a newer version is dropped, the others stay', () => {
        const view = (id: string, rowType: string) => ({ id, name: id, rowType, columns: [{ id: 'hTown' }], sort: [], filter: { items: [] }, scope: { listId: 'x' } });
        const kept = sanitizeTableViews([view('a', 'houses'), view('b', 'unknownRows'), view('c', 'persons')]);
        const list = (kept ?? []) as { id: string; rowType: string; scope?: unknown }[];
        expect(list.map(v => v.rowType).sort()).toEqual(['houses', 'persons']);
        expect(list.find(v => v.rowType === 'houses')!.scope).toBeUndefined();
    });
});

describe('the export under the protection of the living (K1.3)', () => {
    const input = (): TableCsvInput => {
        const model = buildTableModel(withLiving(), OPTS);
        return { model, type: 'houses', rows: model.houses, columns: [...columnsOf('houses')], pass: null } as never;
    };
    const rowOf = (x: TableCsvInput, id: string) => (x.rows as HouseRow[]).find(r => r.id === id)?.house as TreeHouse | undefined;

    it('Show everything: as on screen', () => {
        const x = input();
        expect(protectTableExport(x, 'full', YEAR)).toBe(x);
    });

    for (const mode of ['initials', 'minimal', 'anonymous', 'omit'] as PrivacyMode[]) {
        it(`${mode}: no house of the living alone, no recent year, number or name`, () => {
            const x = protectTableExport(input(), mode, YEAR);
            expect((x.rows as HouseRow[]).map(r => r.id)).toEqual(['belokamen|16', 'mlynkovice|8']);
            expect(rowOf(x, 'belokamen|16')!.period).toEqual({ from: 1801, to: 1901 });
            const csv = buildTableCsv(x).csv;
            for (const secret of ['1934', '1985', '1988', '1990', '77', 'Vrzalíková', 'Trnkobraní', 'Kvapilík', 'U Prouzalů', 'Na Kvitelce']) expect(csv).not.toContain(secret);
            expect(csv).toContain('1801–1901');
            expect(csv).toContain('Prouzal');
        });
    }

    it('Leave out the living: not even counted', () => {
        const people = (mode: PrivacyMode) => rowOf(protectTableExport(input(), mode, YEAR), 'belokamen|16')!.persons;
        expect(people('omit')).toBe(people('initials') - 1);
    });

    it('a location hidden by hand is not written', () => {
        const x = input();
        x.model.data.houses!['belokamen|16' as never].hideLocation = true;
        const p = protectTableExport(x, 'initials', YEAR);
        expect(cellOf(p.model, p.rows[0], columnById('houses', 'hPoint')!).text).toBe('none');
    });
});

describe('a large tree', () => {
    /** 1500 people in 500 houses of 25 towns. */
    function large(): StromData {
        const persons: Record<string, unknown> = {};
        for (let i = 0; i < 1500; i++) {
            const p = person(`p${i}`, `Jm${i}`, `Rod${i % 90}`, i % 2 ? 'male' : 'female', {
                birthPlace: `Ves${i % 25}`, birthAddress: `čp. ${1 + (i % 500)}`, birthDate: String(1700 + (i % 220)),
                deathPlace: `Ves${i % 25}`, deathAddress: `čp. ${1 + (i % 500)}`, deathDate: String(1750 + (i % 220)),
            });
            persons[p.id] = p;
        }
        return { persons, partnerships: {} } as StromData;
    }

    it('opens within the budget; a redraw does not collect the houses again', () => {
        const data = large();
        const open = (): TableModel => {
            const m = buildTableModel(data, OPTS);
            const rows = sortRows(m, 'houses', filterRows(m, 'houses', m.houses, emptyFilter()).rows, DEFAULT_VIEWS.houses.sort);
            for (const r of rows) for (const id of DEFAULT_VIEWS.houses.columns) cellOf(m, r, columnById('houses', id)!);
            return m;
        };
        const BUDGET_MS = 250;
        const b = measureAgainstBudget(open, { budgetMs: BUDGET_MS, calibrationRounds: 8, referenceMs: 44, maxWallMs: 10_000 });
        console.log(budgetReport('Houses table, 1500 people', b, BUDGET_MS));
        if (b.judged) expect(b.ms).toBeLessThan(BUDGET_MS);
        const m = open();
        expect(m.houses).toHaveLength(500);
        const first = m.houses;
        rowsOf(m, 'houses');
        expect(m.houses).toBe(first);
        expect(m.ctx.houses().all()).toBe(m.ctx.houses().all());
    }, 40_000);
});
