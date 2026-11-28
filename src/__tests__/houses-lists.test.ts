/**
 * Houses in the Table, the lists' rules, the statistics and the search (spec 030 §15). The tree is invented:
 * Bělokamen čp. 16 (once čp. 9, joined by hand), the Prouzals and the Kvitelkas; Mlýnkovice čp. 8.
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { PersonId, RuleCond, RuleParamsMap, StromData } from '../types.js';
import { person, union, village } from './helpers/house-village-fixture.js';
import { buildTableModel } from '../ui/table-view/table-model.js';
import { cellOf, columnById } from '../ui/table-view/table-columns.js';
import { sortRows } from '../ui/table-view/table-filter.js';
import { houseLinkHtml } from '../ui/table-view/table-grid.js';
import { lineageIndexOf } from '../person-lists.js';
import { condLabel, condMissing, condNeed, evalNode, livedInHouseIds, ruleHouseChoices, stripTemplateParams } from '../person-list-rules.js';
import { sanitizeCustomRule } from '../person-lists-data.js';
import { ruleCatalog } from '../ui/person-list-rule-editors.js';
import '../ui/person-list-rule-near.js';
import { withYears } from '../ui/person-list-rule-house.js';
import { getStringsForLang, setLanguage } from '../strings.js';
import { DEFAULT_STATS_OPTIONS, STATS_GROUPS, defaultSort, isValueTopic, sortRows as sortStatsRows, statsContext, statsCsv, statsGroupsOf, statsTable } from '../tree-stats.js';
import { housePeriodText, houseRowLabelHtml, houseRowTargetHtml, houseStatsParts, houseStatsSentencesHtml } from '../ui/tree-stats-ui.js';
import { findHousesByQuery, houseOfDetailMatch, searchHousesOf } from '../house-search.js';
import { detailMatch } from '../search-filter.js';
import { normalizeSearchText } from '../name-search.js';

export { village } from './helpers/house-village-fixture.js';

describe('the Table\'s House column (§15)', () => {
    const model = buildTableModel(village(), { rev: 1, homeId: null, lang: 'cs', year: 2026 });
    const col = columnById('persons', 'house')!;
    const cell = (id: string) => cellOf(model, model.persons.find(r => r.id === id)!, col);

    it('a person\'s birth house: the tree\'s house, the older number faint in brackets, none without a house', () => {
        expect(col).toBeTruthy();
        expect(cell('hostivit')).toMatchObject({ text: 'Bělokamen čp.\u00a016', house: { id: 'belokamen|16', title: 'Bělokamen čp.\u00a016' }, empty: false });
        expect(cell('hostivit').house!.old).toBeUndefined();
        expect(cell('svatobor')).toMatchObject({ text: 'Bělokamen čp.\u00a016 (9)', house: { id: 'belokamen|16', old: '9' } });
        expect(cell('kunhuta').house?.id).toBe('mlynkovice|8');
        expect(cell('vratislav')).toMatchObject({ empty: true, text: '' });
        expect(cell('vratislav').house).toBeUndefined();
    });

    it('sorts by town, then number; the people without a house last', () => {
        const order = sortRows(model, 'persons', model.persons, [{ col: 'house', dir: 'asc' }]).map(r => r.id);
        expect(order.indexOf('hostivit')).toBeLessThan(order.indexOf('kunhuta'));
        expect(order[order.length - 1]).toBe('vratislav');
    });

    it('an event\'s house: a census, a wedding and a death', () => {
        const ev = columnById('events', 'evHouse')!;
        expect(ev).toBeTruthy();
        const of = (pred: (r: typeof model.events[number]) => boolean) => cellOf(model, model.events.find(pred)!, ev);
        expect(of(r => r.event?.id === 'e-host-census').house?.id).toBe('belokamen|16');
        expect(of(r => r.source === 'marriage' && r.union?.id === 'u1')).toMatchObject({ text: 'Bělokamen čp.\u00a016 (9)' });
        expect(of(r => r.source === 'death' && r.persons[0]?.id === 'dobromil').house?.id).toBe('mlynkovice|8');
    });

    it('the cell is a link to the house page with the older number outside it', () => {
        const html = houseLinkHtml({ id: 'belokamen|16', title: 'Bělokamen čp. 16', old: '9' });
        expect(html).toContain('class="tv-house" data-house="belokamen|16"');
        expect(html).toContain('<span class="tv-house-old"> (9)</span>');
        expect(houseLinkHtml({ id: 'a|<1>', title: '<b>' })).not.toContain('<b>');
    });
});

describe('the lists\' rule Lived in the house (§15)', () => {
    afterEach(() => setLanguage('cs'));
    const index = lineageIndexOf(village());
    const cond = (p: RuleParamsMap['livedInHouse']): RuleCond => ({ t: 'cond', c: 'livedInHouse', p });
    const ids = (p: RuleParamsMap['livedInHouse']) => [...livedInHouseIds(index, p)].sort();

    it('takes in a birth, marriage, census, residence or death at the house, the joined older number too', () => {
        expect(ids({ house: 'belokamen|16', houseName: '' })).toEqual(['hostivit', 'kunhuta', 'lubor', 'radegunda', 'svatobor']);
        // The older number is the same house.
        expect(ids({ house: 'belokamen|9', houseName: '' })).toEqual(ids({ house: 'belokamen|16', houseName: '' }));
        expect(ids({ house: 'mlynkovice|8', houseName: '' })).toEqual(['dobromil', 'kunhuta', 'radegunda']);
    });

    it('in the years: only the facts dated within them', () => {
        expect(ids({ house: 'belokamen|16', houseName: '', years: { from: 1860, to: 1870 } })).toEqual(['hostivit', 'kunhuta', 'lubor']);
        expect(ids({ house: 'belokamen|16', houseName: '', years: { to: 1835 } })).toEqual(['radegunda', 'svatobor']);
        expect(evalNode(index, cond({ house: 'mlynkovice|8', houseName: '', years: { from: 1870 } })).size).toBe(1);
    });

    it('needs a house; a house gone from the tree is missing; a template forgets it', () => {
        expect(condNeed(cond({ house: '', houseName: '' }))).toBe('place');
        expect(condNeed(cond({ house: 'belokamen|16', houseName: '' }))).toBeNull();
        expect(condNeed(cond({ house: 'belokamen|16', houseName: '', years: { from: 1900, to: 1800 } }))).toBe('years');
        expect(condMissing(index, cond({ house: 'zalesi|1', houseName: 'Zálesí čp. 1' }))).toEqual({ kind: 'place', name: 'Zálesí čp. 1' });
        expect(condMissing(index, cond({ house: 'belokamen|9', houseName: '' }))).toBeNull();
        const root = stripTemplateParams({ t: 'group', op: 'all', items: [cond({ house: 'belokamen|16', houseName: 'x', years: { from: 1800 } })] });
        expect(root.items[0]).toMatchObject({ c: 'livedInHouse', p: { house: '', houseName: '', years: { from: 1800 } } });
    });

    it('in words, in every language', () => {
        setLanguage('cs');
        expect(condLabel(cond({ house: 'belokamen|16', houseName: '' }), index)).toBe('žil(a) v domě Bělokamen čp.\u00a016');
        expect(condLabel(cond({ house: 'belokamen|16', houseName: '', years: { from: 1850, to: 1900 } }), index)).toBe('žil(a) v domě Bělokamen čp.\u00a016 v letech 1850–1900');
        setLanguage('en');
        expect(condLabel(cond({ house: 'belokamen|16', houseName: '' }), index)).toBe('lived in the house Bělokamen čp.\u00a016');
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const t = getStringsForLang(lang);
            expect(t.lists.rules.cond.livedInHouse, lang).toBeTruthy();
            expect(t.lists.rules.say.livedInHouse('B 16', '1850–1900'), lang).toContain('1850–1900');
            expect(t.houses.integration.rulePreview(5), lang).toMatch(/5/);
        }
    });

    it('is kept by the list\'s data; the years only when one end is set', () => {
        const ok = sanitizeCustomRule({ v: 1, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'livedInHouse', p: { house: 'belokamen|16', houseName: 'U Prouzalů', years: { from: 1850 } } }] } });
        expect(ok?.root.items[0]).toMatchObject({ c: 'livedInHouse', p: { house: 'belokamen|16', houseName: 'U Prouzalů', years: { from: 1850 } } });
        const bare = sanitizeCustomRule({ v: 1, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'livedInHouse', p: { house: 'belokamen|16', years: {} } }] } });
        expect((bare?.root.items[0] as RuleCond).p).toEqual({ house: 'belokamen|16', houseName: '' });
        expect(withYears({ house: 'a|1', houseName: '' }, {})).toEqual({ house: 'a|1', houseName: '' });
    });

    it('is offered next to Place and surroundings, only in a tree with houses', () => {
        const cat = ruleCatalog(index).map(e => e.c);
        expect(cat.indexOf('livedInHouse')).toBe(cat.indexOf('near') + 1);
        expect(ruleHouseChoices(index).map(h => h.name)).toEqual(['Bělokamen čp.\u00a016', 'Mlýnkovice čp.\u00a08']);
        const none = village();
        for (const p of Object.values(none.persons)) { delete p!.birthAddress; delete p!.deathAddress; delete p!.events; }
        for (const u of Object.values(none.partnerships)) delete u!.address;
        expect(ruleCatalog(lineageIndexOf(none)).map(e => e.c)).not.toContain('livedInHouse');
    });
});

describe('the statistics of houses (§15)', () => {
    afterEach(() => setLanguage('cs'));
    const data = village();
    const all = Object.keys(data.persons) as PersonId[];
    const table = (ids: PersonId[]) => statsTable(data, ids, 'houses', { ...DEFAULT_STATS_OPTIONS }, statsContext(data));

    it('a topic Houses among the places, only in a tree with a house', () => {
        expect(STATS_GROUPS.find(g => g.id === 'places')!.topics).toContain('houses');
        expect(statsGroupsOf(data, statsContext(data)).find(g => g.id === 'places')!.topics).toEqual(['birthPlaces', 'deathPlaces', 'marriagePlaces', 'houses']);
        const none: StromData = { persons: { vratislav: data.persons['vratislav' as PersonId]! } as StromData['persons'], partnerships: {} };
        expect(statsGroupsOf(none, statsContext(none)).flatMap(g => g.topics)).not.toContain('houses');
    });

    it('ranks the houses by their people (a person under each house), those at none Not given', () => {
        const t = table(all);
        expect(t.rows.map(r => [r.label, r.count])).toEqual([['Bělokamen čp.\u00a016', 5], ['Mlýnkovice čp.\u00a08', 3]]);
        expect(t.none).toEqual(['vratislav']);
        expect(t.units).toBe(7);
        expect(t.known).toBe(6);
        // A scope counts only its people.
        expect(table(['dobromil', 'vratislav'] as PersonId[]).rows.map(r => [r.label, r.count])).toEqual([['Mlýnkovice čp.\u00a08', 1]]);
    });

    it('the house one family held longest and the houses with history somebody married into', () => {
        const t = table(all);
        expect(t.houses?.longest).toMatchObject({ id: 'belokamen|16', title: 'Bělokamen čp.\u00a016' });
        expect(t.houses!.longest!.years).toBeGreaterThanOrEqual(100);
        expect(t.houses!.marriedIn.of).toBeGreaterThanOrEqual(1);
        expect(t.houses!.marriedIn.houses).toBeGreaterThanOrEqual(1);
        setLanguage('cs');
        const parts = houseStatsParts(t);
        expect(parts[0]).toBe(`Nejdéle jedna rodina: Bělokamen čp.\u00a016, ${t.houses!.longest!.years} let`);
        expect(parts[1]).toMatch(/^Přiženění nebo přivdání: \d+ z \d+ dom/);
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const S = getStringsForLang(lang);
            expect(S.treeStats.topics.houses, lang).toBeTruthy();
            expect(S.treeStats.empty.houses, lang).toBeTruthy();
            expect(S.treeStats.note.houses, lang).toBeTruthy();
            expect(S.houses.integration.statsMarriedIn(1, 2), lang).toMatch(/1.*2/);
        }
    });
});

describe('Statistics › Houses by house or by town (spec 145 T9)', () => {
    afterEach(() => setLanguage('cs'));
    const data = village();
    const byHouse = { ...DEFAULT_STATS_OPTIONS };
    const byTown = { ...DEFAULT_STATS_OPTIONS, houseGroup: 'town' as const };
    const table = (d: StromData, o = byHouse, ids = Object.keys(d.persons) as PersonId[]) => statsTable(d, ids, 'houses', o, statsContext(d));

    it('by house: a row carries its house and period; sorted by the period by default, by town and number on a tie', () => {
        expect(DEFAULT_STATS_OPTIONS.houseGroup).toBe('house');
        expect(isValueTopic('houses', byHouse)).toBe(true);
        expect(isValueTopic('houses', byTown)).toBe(false);
        expect(defaultSort('houses', byHouse)).toBe('value');
        expect(defaultSort('houses', byTown)).toBe('count');
        const t = table(data);
        const bel = t.rows.find(r => r.key === 'belokamen|16')!;
        expect(bel.house).toEqual({ id: 'belokamen|16', period: { from: 1801, to: 1934 }, no: 'čp.\u00a016' });
        expect(housePeriodText(bel.house!.period)).toBe('1801–1934');
        expect(housePeriodText({ from: 1880, to: 1880 })).toBe('1880');
        expect(housePeriodText(undefined)).toBe('');
        // Mlýnkovice čp. 8 with an earlier fact: first by the period, second by the count.
        const older = village();
        older.persons['dobromil' as PersonId]!.birthDate = '1790';
        const o = table(older);
        expect(sortStatsRows(o.rows, 'value', 'cs').map(r => r.key)).toEqual(['mlynkovice|8', 'belokamen|16']);
        expect(sortStatsRows(o.rows, 'count', 'cs').map(r => r.key)).toEqual(['belokamen|16', 'mlynkovice|8']);
    });

    it('by house: a long town shortens, the house\'s number has its own part and stays seen (145 T9, check 1128)', () => {
        const d = village();
        const long = 'Bělokamen nad Mlýnkovickou u Kvitelkova Hrádku';
        for (const p of Object.values(d.persons)) if (p.birthPlace === 'Bělokamen') p.birthPlace = long;
        for (const p of Object.values(d.persons)) for (const e of p.events ?? []) if (e.place === 'Bělokamen') e.place = long;
        const row = table(d).rows.find(r => r.house?.no === 'čp.\u00a016')!;
        expect(row).toBeDefined();
        const html = houseRowLabelHtml(row, 'ds-grid', '');
        expect(html).toMatch(/^<span class="ds-hl"><span class="ds-town">[^<]+<\/span> <span class="ds-no">čp.\u00a016<\/span><\/span>$/);
        expect(html.replace(/<[^>]+>/g, '')).toBe(row.label);
        // The search's marks in both parts; by town and without a house: the label as it was.
        expect(houseRowLabelHtml(row, 'ds-grid', '16')).toContain('<span class="ds-no">čp.\u00a0<mark');
        expect(houseRowLabelHtml(row, 'ds-grid--towns', '')).not.toContain('ds-no');
        expect(houseRowLabelHtml({ ...row, house: undefined }, 'ds-grid', '')).not.toContain('ds-no');
    });

    it('by town: each person once over the town\'s houses, and its number of houses', () => {
        const t = table(data, byTown);
        expect(t.rows.map(r => [r.label, r.count, r.town?.houses])).toEqual([['Bělokamen', 5, 1], ['Mlýnkovice', 3, 1]]);
        expect(t.rows[0]!.town).toEqual({ key: t.rows[0]!.key, name: 'Bělokamen', houses: 1 });
        expect(t.rows.every(r => !r.house)).toBe(true);
        expect(t.none).toEqual(['vratislav']);
        // A second house in Bělokamen: two houses, a person living in both counted once.
        const two = village();
        two.persons['lubor' as PersonId]!.deathAddress = 'čp. 40';
        const tt = table(two, byTown);
        expect(tt.rows.map(r => [r.label, r.count, r.town?.houses])).toEqual([['Bělokamen', 5, 2], ['Mlýnkovice', 3, 1]]);
        expect(table(two).rows.map(r => r.count).reduce((a, b) => a + b)).toBe(9);
    });

    it('the total in four languages, by house and by town', () => {
        const t = table(data);
        expect(t.houses!.summary).toEqual({ houses: 2, withHistory: t.houses!.marriedIn.of, towns: 2 });
        expect(table(data, byTown).houses!.summary).toEqual(t.houses!.summary);
        const S = (l: 'cs' | 'en' | 'de' | 'pl') => getStringsForLang(l).houses.integration;
        expect(S('cs').statsSummary(12, 5, 3, 48)).toBe('12 domů · 5 s historií · 3 obce · 48 osob');
        expect(S('en').statsSummary(12, 5, 3, 48)).toBe('12 houses · 5 with history · 3 towns · 48 people');
        expect(S('de').statsSummary(12, 5, 3, 48)).toBe('12 Häuser · 5 mit Geschichte · 3 Orte · 48 Personen');
        expect(S('pl').statsSummary(12, 5, 3, 48)).toBe('12 domów · 5 z historią · 3 miejscowości · 48 osób');
        expect(S('cs').statsTownSummary(3, 12, 48)).toBe('3 obce · 12 domů · 48 osob');
        expect(S('en').statsTownSummary(1, 1, 1)).toBe('1 town · 1 house · 1 person');
        for (const l of ['cs', 'en', 'de', 'pl'] as const) {
            const L = getStringsForLang(l);
            expect(L.houses.integration.statsByHouse && L.houses.integration.statsByTown, l).toBeTruthy();
            expect(L.houses.integration.townHousesAria('Bělokamen'), l).toContain('Bělokamen');
            expect(L.treeStats.col.value.town && L.treeStats.note.housesTowns && L.treeStats.houseKey, l).toBeTruthy();
            expect(L.treeStats.optDesc.byHouse && L.treeStats.optDesc.byTown, l).toBeTruthy();
        }
    });

    it('a row\'s own target: House › to its page, Houses of the town ›; nothing to open in a tree that is not open', () => {
        setLanguage('cs');
        const house = table(data).rows.find(r => r.house)!;
        expect(houseRowTargetHtml(house, true)).toBe('<button type="button" class="ds-house" tabindex="-1" aria-label="Stránka domu Bělokamen čp.\u00a016">'
            + '<span class="ds-house-t">Dům ›</span><span class="ds-house-g" aria-hidden="true">›</span></button>');
        const town = table(data, byTown).rows[0]!;
        expect(houseRowTargetHtml(town, true)).toContain('aria-label="Domy obce Bělokamen"');
        expect(houseRowTargetHtml(town, true)).toContain('Domy obce ›');
        expect(houseRowTargetHtml(house, false)).toBe('<span class="ds-gohdr"></span>');
    });

    it('the sentences under the total: the longest house a link in the open tree only', () => {
        setLanguage('cs');
        const t = table(data);
        const html = houseStatsSentencesHtml(t, true);
        expect(html).toContain(`Nejdéle jedna rodina: <button type="button" class="tov-link" data-stv="house" data-id="belokamen|16">Bělokamen čp.\u00a016</button>, ${t.houses!.longest!.years} let`);
        expect(html).toContain(' · Přiženění nebo přivdání:');
        expect(houseStatsSentencesHtml(t, false)).not.toContain('<button');
        expect(houseStatsSentencesHtml(t, false)).toBe(houseStatsParts(t).join(' · '));
    });

    it('the CSV: House, Period, Count, Share – or Town, Houses, Count, Share', () => {
        const t = table(data);
        const rows = sortStatsRows(t.rows, 'value', 'cs');
        const base = { desc: 'Domy', head: ['Dům', 'Počet', 'Podíl'] as const, none: 'Neuvedeno', total: 'Celkem' };
        const csv = statsCsv(t, rows, { ...base, extra: { head: 'Období', cell: r => housePeriodText(r.house?.period) } }, 'cs');
        const lines = csv.replace('\uFEFF', '').trim().split('\r\n');
        expect(lines[1]).toBe('Dům;Období;Počet;Podíl');
        expect(lines[2]).toMatch(/^Bělokamen čp.\u00a016;1801–1934;5;/);
        expect(lines[lines.length - 2]).toBe('Neuvedeno;;1;');
        expect(lines[lines.length - 1]).toBe('Celkem;;7;');
        const tt = table(data, byTown);
        const csv2 = statsCsv(tt, tt.rows, { ...base, head: ['Obec', 'Počet', 'Podíl'], extra: { head: 'Domy', cell: r => String(r.town?.houses ?? '') } }, 'cs');
        expect(csv2.split('\r\n')[2]).toMatch(/^Bělokamen;1;5;/);
        // Without the extra column nothing changes.
        expect(statsCsv(t, rows, base, 'cs').split('\r\n')[1]).toBe('Dům;Počet;Podíl');
    });

    it('a tree without houses offers no topic Houses, and its table is empty', () => {
        const none: StromData = { persons: { vratislav: data.persons['vratislav' as PersonId]! } as StromData['persons'], partnerships: {} };
        expect(statsGroupsOf(none, statsContext(none)).flatMap(g => g.topics)).not.toContain('houses');
        const t = table(none, byTown);
        expect(t.rows).toEqual([]);
        expect(t.houses!.summary).toEqual({ houses: 0, withHistory: 0, towns: 0 });
        expect(houseStatsSentencesHtml(t, true)).toBe('');
    });
});

describe('the search finds houses (§15)', () => {
    const data = village();
    data.houses = { 'belokamen|16': { merged: ['belokamen|9'], name: 'U Prouzalů' } };
    const s = searchHousesOf(data, 1);
    const found = (q: string) => findHousesByQuery(s.houses, q).map(h => h.id);

    it('by the title, the town and number, an older number, the name; three letters at least', () => {
        expect(found('Bělokamen čp. 16')).toEqual(['belokamen|16']);
        expect(found('belokamen 16')).toEqual(['belokamen|16']);
        expect(found('čp. 9')).toEqual(['belokamen|16']);
        expect(found('prouzalu')).toEqual(['belokamen|16']);
        expect(found('čp. 8')).toEqual(['mlynkovice|8']);
        expect(found('čp.')).toEqual([]);
        expect(found('16')).toEqual([]);
        expect(found('Zálesí')).toEqual([]);
        expect(findHousesByQuery(s.houses, 'Bělokamen', 0)).toHaveLength(0);
    });

    it('a person found by a house number leads to that house; by a cause to none', () => {
        const q = normalizeSearchText('čp. 9');
        const m = detailMatch(data.persons['svatobor' as PersonId]!, q, data)!;
        expect(m.value).toBe('čp. 9');
        expect(houseOfDetailMatch(data, m, s)?.id).toBe('belokamen|16');
        expect(houseOfDetailMatch(data, { type: 'death', place: 'Bělokamen', value: 'cholera' }, s)).toBeNull();
        expect(houseOfDetailMatch(data, { type: 'death', value: 'čp. 9' }, s)).toBeNull();
    });

    it('reads the houses once per revision', () => {
        expect(searchHousesOf(data, 1)).toBe(s);
        expect(searchHousesOf(data, 2)).not.toBe(s);
    });
});
