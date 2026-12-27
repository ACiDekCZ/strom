/**
 * The Materials window's House filter (spec 145 T9 §8): files of any house or of one house of the tree (its
 * numbers joined by hand and the research's row key included), only "any house" remembered, counted among the
 * filters, the list of houses with their counts of files, offered only in a tree with houses beside a research
 * that says the houses of files (an older research: nothing), the satellite's forwarding of a house, and the
 * house page's "Show in Materials ›" (the app only, never in the saved file, only with materials). Invented data.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { setLanguage } from '../strings.js';
import { createEmptyData } from '../data.js';
import { collectHouses, type TreeHouse } from '../houses.js';
import { materialCaps, type MaterialEnv, type MaterialFile, type MaterialList } from '../materials.js';
import {
    activeFilterCount, emptyFilters, houseFilterHouses, houseFilterOffered, houseFilterRows, itemOfHouse, matchHouseRows,
    narrowing, overviewItems, parseFilters, passesFilters, storedFilters, type HouseFilterHouse, type OverviewFilters,
} from '../materials-overview.js';
import { houseListHtml } from '../ui/materials-window.js';
import { materialsMethods } from '../ui/materials-ui.js';
import { readResearchDialogArgs } from '../windows/window-sat-research.js';
import { buildHousePage, buildHousePageDocument } from '../house-page.js';
import type { HouseResearch } from '../house-bridge.js';
import { HOUSE_ID, HOUSE_NOW, OLD_HOUSE_ID, houseResearch, houseTree } from './helpers/house-book-fixture.js';

afterEach(() => setLanguage('en'));

const sha = (n: number) => n.toString(16).padStart(64, '0');
const file = (n: number, init: Partial<MaterialFile> = {}): MaterialFile => ({
    id: `I${String(n).padStart(4, '0')}`, name: `scan-${n}.jpg`, sha: sha(n), persons: [], at: '2026-10-10T10:00:00.000Z', ...init,
});
const list = (files: MaterialFile[]): MaterialList => ({ files, batches: [], people: {}, fetchedAt: 1 });
const filters = (f: Partial<OverviewFilters> = {}): OverviewFilters => ({ ...emptyFilters(), ...f });

/** Three files of houses (one of two houses, one hidden), one of a renumbered house's older number, two without. */
function sample(): MaterialList {
    return list([
        file(1, { houses: [{ key: 'belokamen|16', id: 'A0001' }] }),
        file(2, { houses: [{ key: 'belokamen|16' }, { key: 'mlynkovice|3' }] }),
        file(3, { houses: [{ key: 'belokamen|16' }], hidden: { reason: 'unrelated' } }),
        file(4, { houses: [{ key: 'belokamen|9' }] }),
        file(5, { houses: [{ key: 'kdesi|1' }] }),
        file(6),
        file(7, { persons: ['P0001'] }),
    ]);
}

/** Bělokamen čp. 16 (once čp. 9, joined by hand) and Mlýnkovice čp. 3, as the filter knows them. */
const HOUSES: HouseFilterHouse[] = [
    { id: 'belokamen|16', title: 'Bělokamen čp. 16', town: 'Bělokamen', keys: ['belokamen|16', 'belokamen|9'] },
    { id: 'mlynkovice|3', title: 'Mlýnkovice čp. 3', town: 'Mlýnkovice', keys: ['mlynkovice|3'] },
    { id: 'belokamen|7', title: 'Bělokamen čp. 7', town: 'Bělokamen', keys: ['belokamen|7'] },
];

const ids = (items: ReturnType<typeof overviewItems>, f: OverviewFilters) => items.filter(i => passesFilters(i, f)).map(i => i.file?.id);

describe('the House filter', () => {
    it('any house: the files of at least one house (hidden ones only while shown)', () => {
        const items = overviewItems(sample(), []);
        expect(ids(items, filters({ house: 'any' }))).toEqual(['I0001', 'I0002', 'I0004', 'I0005']);
        expect(ids(items, filters({ house: 'any', showHidden: true }))).toEqual(['I0001', 'I0002', 'I0003', 'I0004', 'I0005']);
    });

    it('a house: the files of its keys (a number joined by hand too); without keys its id alone', () => {
        const items = overviewItems(sample(), []);
        expect(ids(items, filters({ house: 'belokamen|16', houseKeys: HOUSES[0].keys }))).toEqual(['I0001', 'I0002', 'I0004']);
        expect(ids(items, filters({ house: 'belokamen|16' }))).toEqual(['I0001', 'I0002']);
        expect(ids(items, filters({ house: 'mlynkovice|3', houseKeys: HOUSES[1].keys }))).toEqual(['I0002']);
        expect(ids(items, filters({ house: 'belokamen|7', houseKeys: HOUSES[2].keys }))).toEqual([]);
        // A file of the tree alone has no houses: never a house's file.
        expect(itemOfHouse({ file: undefined }, 'any')).toBe(false);
    });

    it('combines with the other filters', () => {
        const items = overviewItems(sample(), []);
        expect(ids(items, filters({ house: 'any', query: 'scan-2' }))).toEqual(['I0002']);
        expect(ids(items, filters({ house: 'any', noPerson: true }))).toEqual(['I0001', 'I0002', 'I0004', 'I0005']);
        expect(ids(items, filters({ house: 'any', person: 'P0001' }))).toEqual([]);
    });

    it('remembers only "any house" (a house is not kept, as a person is not)', () => {
        expect(parseFilters({ house: 'any' })).toEqual({ house: 'any' });
        expect(parseFilters({ house: 'belokamen|16' })).toEqual({});
        expect(parseFilters({ house: 7 })).toEqual({});
        expect(storedFilters(filters({ house: 'any' }))).toEqual({ house: 'any' });
        expect(storedFilters(filters({ house: 'belokamen|16', houseKeys: ['belokamen|16'] }))).toEqual({});
        expect(emptyFilters().house).toBeNull();
    });

    it('counts among the filters and narrows the groups', () => {
        expect(activeFilterCount(filters())).toBe(0);
        expect(activeFilterCount(filters({ house: 'any' }))).toBe(1);
        expect(activeFilterCount(filters({ house: 'belokamen|16', person: 'P0001' }))).toBe(2);
        expect(narrowing(filters({ house: 'any' }))).toBe(true);
        expect(narrowing(filters())).toBe(false);
    });
});

describe('the list of houses', () => {
    it('Any house with its count, then the houses some file is of, most files first, each file once per house', () => {
        const items = overviewItems(sample(), []);
        const got = houseFilterRows(items, HOUSES);
        expect(got.any).toBe(4);
        // Bělokamen čp. 16: I0001, I0002 and I0004 by its older number; no row for a house without files nor a key outside the tree.
        expect(got.rows.map(r => [r.id, r.count])).toEqual([['belokamen|16', 3], ['mlynkovice|3', 1]]);
        expect(houseFilterRows(items, HOUSES, true).rows[0].count).toBe(4);
    });

    it('searched by town or number, without diacritics', () => {
        const rows = houseFilterRows(overviewItems(sample(), []), HOUSES).rows;
        expect(matchHouseRows(rows, 'mlyn').map(r => r.id)).toEqual(['mlynkovice|3']);
        expect(matchHouseRows(rows, 'belo 16').map(r => r.id)).toEqual(['belokamen|16']);
        expect(matchHouseRows(rows, '').length).toBe(2);
        expect(matchHouseRows(rows, 'nikde')).toEqual([]);
    });

    it('drawn as the person picker\'s rows with the counts, the chosen one selected', () => {
        setLanguage('cs');
        const html = houseListHtml(houseFilterRows(overviewItems(sample(), []), HOUSES), '', 'belokamen|16');
        expect(html).toContain('<span class="ds-hrow-t ds-any">Kterýkoli dům</span><span class="ds-hrow-n">4 materiály</span>');
        expect(html).toContain('data-house="belokamen|16"><span class="person-picker-name ds-hrow"><span class="ds-hrow-t">Bělokamen čp. 16</span><span class="ds-hrow-n">3 materiály</span>');
        expect(html).toContain('aria-selected="true" data-pop="house" data-house="belokamen|16"');
        expect(html).toContain('aria-selected="false" data-pop="house" data-house="any"');
        expect(html).toContain('Mlýnkovice čp. 3</span><span class="ds-hrow-n">1 materiál</span>');
        // Searched: Any house stays first.
        const found = houseListHtml(houseFilterRows(overviewItems(sample(), []), HOUSES), 'mlyn', 'any');
        expect(found).toContain('aria-selected="true" data-pop="house" data-house="any"');
        expect(found).not.toContain('Bělokamen čp. 16');
        setLanguage('en');
        expect(houseListHtml({ any: 1, rows: [] }, '', null)).toContain('Any house</span><span class="ds-hrow-n">1 material</span>');
    });

    it('the tree\'s houses with the research\'s keys of each (its numbers, its row\'s key)', () => {
        const houses = collectHouses(houseTree());
        const got = houseFilterHouses(houses, h => (h.id === HOUSE_ID ? 'belokamen|16a' : null));
        const main = got.find(h => h.id === HOUSE_ID)!;
        // The number kept to its marker (a no-break space, houseLabel).
        expect(main.title).toBe('Bělokamen čp.\u00a016');
        expect(main.keys).toContain(HOUSE_ID);
        expect(main.keys).toContain('belokamen|16a');
        expect(got.find(h => h.id === OLD_HOUSE_ID)!.keys).toEqual([OLD_HOUSE_ID]);
    });
});

describe('when the House filter is offered', () => {
    const items = overviewItems(sample(), []);
    const plain = overviewItems(list([file(1), file(2)]), []);

    it('a tree with houses beside a research that says the houses of files', () => {
        expect(houseFilterOffered({ archive: true, treeHouses: 3, feature: true, items: plain })).toBe(true);
        // Files that carry houses say it without the feature too.
        expect(houseFilterOffered({ archive: true, treeHouses: 3, feature: false, items })).toBe(true);
    });

    it('a tree without houses: nothing', () => {
        expect(collectHouses(createEmptyData())).toEqual([]);
        expect(houseFilterHouses(collectHouses(createEmptyData()))).toEqual([]);
        expect(houseFilterOffered({ archive: true, treeHouses: 0, feature: true, items })).toBe(false);
    });

    it('an older research without material.houses: nothing, and nothing breaks', () => {
        expect(houseFilterOffered({ archive: true, treeHouses: 3, feature: false, items: plain })).toBe(false);
        const env = { linked: true, onComputer: true, bridgeUp: true, features: ['material.list'] } as MaterialEnv;
        expect(materialCaps(env).houses).toBeUndefined();
        // Files without houses: no file of any house, the list says 0.
        expect(houseFilterRows(plain, HOUSES)).toEqual({ any: 0, rows: [] });
        expect(plain.filter(i => passesFilters(i, filters({ house: 'any' })))).toEqual([]);
    });

    it('the tree\'s own files alone (no research): nothing', () => {
        expect(houseFilterOffered({ archive: false, treeHouses: 3, feature: true, items })).toBe(false);
    });

    it('the house page\'s gate: a research listing materials with material.houses', () => {
        const gate = (caps: Record<string, unknown> | null, windowOn = true) => materialsMethods.materialsHousesOn.call({
            materialsContext: () => (caps ? { treeId: 'tree-x', caps } : null),
            materialsWindowOn: () => windowOn,
        } as never);
        expect(gate({ list: true, houses: true })).toBe(true);
        expect(gate({ list: true })).toBe(false);
        expect(gate({ list: false, houses: true })).toBe(false);
        expect(gate({ list: true, houses: true }, false)).toBe(false);
        expect(gate(null)).toBe(false);
    });
});

describe('a satellite\'s Materials on a house', () => {
    it('forwards a house of the tree (a town with spaces too); a malformed one is refused', () => {
        expect(readResearchDialogArgs({ dialog: 'materials', house: 'belokamen|16' })).toEqual({ dialog: 'materials', house: 'belokamen|16' });
        expect(readResearchDialogArgs({ dialog: 'materials', house: 'sankt johann im belokamenwald|16' }))
            .toEqual({ dialog: 'materials', house: 'sankt johann im belokamenwald|16' });
        expect(readResearchDialogArgs({ dialog: 'materials', house: 'no-bar' })).toBeNull();
        expect(readResearchDialogArgs({ dialog: 'materials', house: 'a|b|c' })).toBeNull();
        expect(readResearchDialogArgs({ dialog: 'materials', house: 16 })).toBeNull();
        // A list of files (spec 191 §2).
        expect(readResearchDialogArgs({ dialog: 'materials', list: 'l-1' })).toEqual({ dialog: 'materials', list: 'l-1' });
        expect(readResearchDialogArgs({ dialog: 'materials', list: 'a b' })).toBeNull();
    });
});

describe('the house page: Show in Materials ›', () => {
    const LINK = '<button type="button" class="pp-act" data-hp-act="materials">Show in Materials ›</button>';
    const withMaterials = (): HouseResearch => {
        const r = houseResearch();
        r.materials = [{ id: 'm1', kind: 'file', title: 'Pozemková kniha, vložka 16', file: 'pk-16.pdf', at: '2026-03-12' }];
        return r;
    };
    const house = (): { data: ReturnType<typeof houseTree>; h: TreeHouse } => {
        const data = houseTree();
        return { data, h: collectHouses(data).find(x => x.id === HOUSE_ID)! };
    };
    const opts = { lang: 'en' as const, now: HOUSE_NOW };

    it('in the app beside House materials', () => {
        const { data, h } = house();
        const html = buildHousePage(data, h, withMaterials(), 'app', { ...opts, app: { materialsLinkHtml: LINK } });
        expect(html).toContain(`<div class="hp-h3-row"><h3 class="hp-h3">House materials</h3>${LINK}</div><div class="hp-mats">`);
    });

    it('not without materials of the house, nor without the window\'s link', () => {
        const { data, h } = house();
        const r = withMaterials();
        r.materials = [];
        expect(buildHousePage(data, h, r, 'app', { ...opts, app: { materialsLinkHtml: LINK } })).not.toContain('data-hp-act="materials"');
        const plain = buildHousePage(data, h, withMaterials(), 'app', opts);
        expect(plain).not.toContain('data-hp-act="materials"');
        expect(plain).toContain('<h3 class="hp-h3">House materials</h3><div class="hp-mats">');
    });

    it('never in the saved file', () => {
        const { data, h } = house();
        const file = buildHousePage(data, h, withMaterials(), 'file', { ...opts, app: { materialsLinkHtml: LINK } });
        expect(file).not.toContain('data-hp-act="materials"');
        expect(file).not.toContain('Show in Materials');
        const doc = buildHousePageDocument(data, h, withMaterials(), { ...opts, app: { materialsLinkHtml: LINK } });
        expect(doc).not.toContain('Show in Materials');
    });
});
