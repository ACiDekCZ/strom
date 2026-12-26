/**
 * spec 202: the conditions of automatic lists of materials, by the files they give. The files are those of the Materials
 * window, so a condition takes what the window's filter of the same name takes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { evalItemNode, evalItemRuleCounts, itemCustomLabel, itemRuleKnown, liveItemList, setHouseFactsSource, withItemRuleFilled, withItemSnapshot } from '../item-list-rules.js';
import { mediaFactsOf, mediaFactsText } from '../item-list-media-files.js';
import { mediaFactsNow, setMediaFilesSource, type MediaFacts } from '../item-list-rules-media.js';
import type { ItemList } from '../list-kinds.js';
import { emptyFilters, overviewItems, passesFilters, type OverviewFilters, type TreeRecord } from '../materials-overview.js';
import type { MaterialItem, MaterialList } from '../materials.js';
import { customMissing, ruleIssues } from '../person-list-rules.js';
import { lineageIndexOf } from '../person-lists.js';
import { setLanguage } from '../strings.js';
import type { Attachment, CustomRule, HouseId, PersonId, PersonList, RuleCond, RuleGroup, RuleNode, StromData } from '../types.js';
import { village } from './helpers/house-village-fixture.js';
import { budgetReport, measureAgainstBudget } from './helpers/perf-budget.js';
import { syntheticTree } from './helpers/synthetic-tree.js';

const AT = '2026-06-01T10:00:00.000Z';
const NOW = new Date('2026-06-15T12:00:00Z');
const cond = (c: string, p: object, not = false): RuleCond => ({ t: 'cond', c, p, ...(not ? { not: true } : {}) } as unknown as RuleCond);
const group = (op: 'all' | 'any', ...items: RuleNode[]): RuleGroup => ({ t: 'group', op, items });
const all = (...items: RuleNode[]): RuleGroup => group('all', ...items);
const auto = (root: RuleGroup): CustomRule & { auto: boolean } => ({ v: 1, root, auto: true });
const list = (id: string, kind: string, more: object): PersonList =>
    ({ id, name: id, kind, dynamic: false, sort: kind === 'media' ? 'date' : kind ? 'place' : 'old', updated: AT, personIds: [], ...more } as unknown as PersonList);
const sha = (c: string): string => c.repeat(64);

/** Records whose image cannot be read: working a rule out must not try. */
function att(id: string, more: Partial<Attachment> = {}): Attachment {
    const a = { id, name: `${id}.jpg`, mimeType: 'image/jpeg', sizeBytes: 10, places: [], ...more } as unknown as Attachment;
    Object.defineProperty(a, 'dataUrl', { enumerable: false, get() { throw new Error('an image was read'); } });
    return a;
}

/** The research's materials: a letter, a photo of a batch, a register of a house, a hidden file, a family tree file. */
const MATERIAL = {
    files: [
        { id: 'I1', name: 'dopis.jpg', title: 'Dopis z Bělokamene', sha: sha('1'), persons: ['P0001'], kind: 'document', date: '3 MAY 1924', at: '2026-06-14T10:00:00Z' },
        { id: 'I2', name: 'foto.jpg', sha: sha('2'), persons: [], batch: 'B1', kind: 'photo', date: 'BET 1900 AND 1910', at: '2026-01-10T10:00:00Z', houses: [{ key: 'belokamen|9' }] },
        { id: 'I3', name: 'matrika.jpg', sha: sha('3'), persons: [], sorted: { persons: ['P0002'] }, houses: [{ key: 'h:A77' }] },
        { id: 'I4', name: 'skryty.jpg', sha: sha('4'), persons: ['P0001'], kind: 'document', hidden: { reason: 'unrelated' } },
        { id: 'I5', name: 'strom.ged', sha: sha('5'), persons: [], tree: true, kind: 'tree' },
        { id: 'I6', name: 'volny.jpg', title: 'Volný list', sha: sha('6'), persons: [], date: '1905' },
    ],
    batches: [{ id: 'B1', name: 'Skeny z půdy', files: 1, persons: ['P0002'] }],
    people: {}, fetchedAt: 1,
} as unknown as MaterialList;

function tree(...lists: PersonList[]): StromData {
    const d = village();
    Object.assign(d.persons['hostivit' as PersonId], { refn: 'P0001' });
    Object.assign(d.persons['kunhuta' as PersonId], { refn: 'P0002' });
    d.personLists = lists;
    return d;
}
/** A file of the tree at Lubor, whom the research has no number of. */
const OWN: TreeRecord = { att: att('a1', { title: 'Lubor u domu', kind: 'photo', addedAt: '2026-06-15T08:00:00Z', places: [{ personId: 'lubor' as PersonId }] } as Partial<Attachment>), persons: [], uses: 1 };

let items: MaterialItem[] = [];
function source(material: MaterialList | null, records: TreeRecord[], houseKeys: ReadonlyMap<HouseId, string> | null = new Map()): MediaFacts {
    items = overviewItems(material, records, { sourceOf: !!material });
    const made = mediaFactsOf(items, { archive: !!material, batches: material?.batches, houseKeys });
    const facts = { ...made, key: mediaFactsText(made, !!material) };
    setMediaFilesSource(() => facts);
    return facts;
}
const give = (d: StromData, node: RuleNode, listId?: string): string[] => [...evalItemNode(lineageIndexOf(d), node, { now: NOW.getTime() }, { visiting: new Set(listId ? [listId] : []) })].sort();
const filtered = (f: Partial<OverviewFilters>): string[] => items.filter(i => passesFilters(i, { ...emptyFilters(), ...f })).map(i => i.key).sort();

beforeEach(() => { setLanguage('cs'); vi.useFakeTimers({ toFake: ['Date'], now: NOW }); source(MATERIAL, [OWN]); });
afterEach(() => { setMediaFilesSource(null); setHouseFactsSource(null); vi.useRealTimers(); });

const SHOWN = ['I1', 'I2', 'I3', 'I5', 'I6'];
const keyOf = (id: string): string => items.find(i => i.file?.id === id || i.attachment?.id === id)!.key;
const keys = (...ids: string[]): string[] => ids.map(keyOf).sort();

describe('conditions about people', () => {
    it('a person takes their own files, those from sorting and through the batch, never a hidden one; as the filter does', () => {
        const d = tree();
        const of = (personId: string): RuleCond => cond('mPeople', { by: 'person', personId, personName: '' });
        expect(give(d, of('hostivit'))).toEqual(keys('I1'));
        expect(give(d, of('hostivit'))).toEqual(filtered({ person: 'P0001' }));
        expect(give(d, of('kunhuta'))).toEqual(keys('I2', 'I3'));
        expect(give(d, of('kunhuta'))).toEqual(filtered({ person: 'P0002' }));
        // Nobody the research knows: by the place of the file in the tree.
        expect(give(d, of('lubor'))).toEqual(keys('a1'));
        expect(give(d, of('dobromil'))).toEqual([]);
    });

    it('a family line and a list of people, fixed or automatic', () => {
        const d = tree(
            list('pl-dva', '', { kind: undefined, personIds: ['hostivit', 'lubor'] }),
            list('pl-zeny', '', { kind: undefined, custom: auto(all(cond('gender', { value: 'female' }))) }));
        const rod = lineageIndexOf(d).rodByPerson.get('lubor' as PersonId);
        expect(give(d, cond('mPeople', { by: 'rod', rodIds: [rod], rodName: '' }))).toEqual(keys('I1', 'a1'));
        const by = (listId: string): RuleCond => cond('mPeople', { by: 'list', listId, listName: '' });
        expect(give(d, by('pl-dva'))).toEqual(keys('I1', 'a1'));
        expect(give(d, by('pl-zeny'))).toEqual(keys('I2', 'I3'));
        expect(give(d, cond('mPeople', { by: 'list', listId: 'pl-dva', listName: '' }, true)).length).toBe(2);
        expect(give(d, all(cond('mPeople', { by: 'list', listId: 'pl-dva', listName: '' }, true), cond('mPeople', { by: 'person', personId: 'kunhuta', personName: '' })))).toEqual(keys('I2', 'I3'));
    });

    it('without a research people go by the tree’s own id', () => {
        source(null, [{ ...OWN, persons: ['lubor'] }, { att: att('a2', { places: [{ sourceId: 's1' }] } as never), persons: [], uses: 1 }]);
        const d = tree();
        expect(give(d, cond('mPeople', { by: 'person', personId: 'lubor', personName: '' }))).toEqual(keys('a1'));
        expect(give(d, cond('mNoPerson', {}))).toEqual(filtered({ noPerson: true }));
        expect(give(d, cond('mNoPerson', {}))).toEqual(keys('a2'));
    });

    it('without a person: as the filter, a family tree file and one through a batch are not there', () => {
        expect(give(tree(), cond('mNoPerson', {}))).toEqual(keys('I6'));
        expect(give(tree(), cond('mNoPerson', {}))).toEqual(filtered({ noPerson: true }));
    });
});

describe('conditions about the file', () => {
    it('the kind, more of them, none and a family tree file', () => {
        const kind = (...kinds: string[]): string[] => give(tree(), cond('mKind', { kinds }));
        expect(kind('document')).toEqual(keys('I1'));
        expect(kind('photo', 'document')).toEqual(keys('I1', 'I2', 'a1'));
        expect(kind('none')).toEqual(filtered({ kinds: ['none'] }));
        expect(kind('tree')).toEqual(keys('I5'));
    });

    it('the text: what the window\u2019s search takes, a note and the folder too; a note told otherwise is another key', () => {
        const noted = (note: string): void => void source({ ...MATERIAL, files: MATERIAL.files.map(f => (f.id === 'I6' ? { ...f, path: 'Truhla/volny.jpg', notes: [{ by: 'user', text: note }] } : f)) } as MaterialList, [OWN]);
        const key = (): string => mediaFactsNow(tree())!.key;
        noted('Žňová slavnost');
        const before = key();
        for (const query of ['znova', 'truhla SLAVNOST']) {
            expect(give(tree(), cond('mText', { query }))).toEqual(keys('I6'));
            expect(give(tree(), cond('mText', { query }))).toEqual(filtered({ query }));
        }
        expect(give(tree(), all(cond('mYears', { from: 1905 }), cond('mText', { query: 'znova' }, true)))).toEqual(keys('I1'));
        noted('Žňová slavnost');
        expect(key()).toBe(before);
        noted('Posvícení');
        expect(key()).not.toBe(before);
        expect(give(tree(), cond('mText', { query: 'znova' }))).toEqual([]);
        expect(give(tree(), cond('mText', { query: 'posviceni' }))).toEqual(keys('I6'));
    });

    it('the batch, the words of the title without accents, the day it came', () => {
        expect(give(tree(), cond('mBatch', { batch: 'B1', batchName: 'Skeny' }))).toEqual(keys('I2'));
        expect(give(tree(), cond('mText', { query: 'BELOKAMENE dopis' }))).toEqual(keys('I1'));
        expect(give(tree(), cond('mText', { query: 'dopis nikde' }))).toEqual([]);
        expect(give(tree(), cond('mAdded', { days: 7 }))).toEqual(keys('I1', 'a1'));
        expect(give(tree(), cond('mAdded', { since: '2026-01-01' }))).toEqual(keys('I1', 'I2', 'a1'));
    });

    it('the years: the whole of the date is inside, a file without a date is not there, nor by "except"', () => {
        expect(give(tree(), cond('mYears', { from: 1900, to: 1910 }))).toEqual(keys('I2', 'I6'));
        expect(give(tree(), cond('mYears', { from: 1905 }))).toEqual(keys('I1', 'I6'));
        expect(give(tree(), cond('mYears', { to: 1899 }))).toEqual([]);
    });

    it('one file by any of its keys, and left out by hand', () => {
        for (const p of [{ sha: sha('1') }, { file: 'I1' }]) expect(give(tree(), cond('mItem', { ...p, name: 'x' }))).toEqual(keys('I1'));
        expect(give(tree(), cond('mItem', { att: 'a1', name: 'x' }))).toEqual(keys('a1'));
        expect(give(tree(), cond('mItem', { file: 'I4', name: 'x' })), 'hidden').toEqual([]);
        expect(give(tree(), all(cond('mKind', { kinds: ['document', 'photo'] }), cond('mItem', { sha: sha('2'), name: 'x' }, true)))).toEqual(keys('I1', 'a1'));
    });

    it('a rule of "except" only gives nothing of the hidden files', () => {
        const got = give(tree(), group('any', cond('mKind', { kinds: ['document', 'photo', 'tree', 'none'] })));
        expect(got).toEqual(keys(...SHOWN, 'a1'));
    });

    it('two files with the same content are one row', () => {
        source({ ...MATERIAL, files: [...MATERIAL.files, { ...MATERIAL.files[0], id: 'I9' }] } as MaterialList, []);
        const d = tree(list('pl-m', 'media', { custom: auto(all(cond('mKind', { kinds: ['document'] }))) }));
        expect(evalItemRuleCounts(lineageIndexOf(d), all(cond('mKind', { kinds: ['document'] }))).total).toBe(1);
        expect(liveItemList(lineageIndexOf(d), d.personLists![0] as ItemList).media).toHaveLength(1);
    });
});

describe('conditions about houses', () => {
    const HOUSE = cond('mHouse', { by: 'house', house: 'mlynkovice|8', houseName: 'Mlýnkovice 8' });

    it('any house, one house with those joined to it, the houses of a list', () => {
        const d = tree(list('pl-d', 'houses', { houses: [], custom: auto(all(cond('hText', { query: 'belokamen' }))) }));
        expect(give(d, cond('mHouse', { by: 'any' }))).toEqual(filtered({ house: 'any' }));
        expect(give(d, cond('mHouse', { by: 'any' }))).toEqual(keys('I2', 'I3'));
        expect(give(d, cond('mHouse', { by: 'house', house: 'belokamen|16', houseName: '' }))).toEqual(keys('I2'));
        expect(give(d, cond('mHouse', { by: 'list', listId: 'pl-d', listName: '' }))).toEqual(keys('I2'));
        expect(give(d, HOUSE)).toEqual([]);
        source(MATERIAL, [OWN], new Map([['mlynkovice|8' as HouseId, 'h:A77']]));
        expect(give(d, HOUSE)).toEqual(keys('I3'));
    });

    it('while the research’s keys of houses are not known, only a rule about houses is not worked out', () => {
        source(MATERIAL, [OWN], null);
        const index = lineageIndexOf(tree());
        expect(itemRuleKnown(index, all(HOUSE))).toBe(false);
        expect(itemRuleKnown(index, all(group('any', cond('mHouse', { by: 'list', listId: 'x', listName: '' }))))).toBe(false);
        expect(itemRuleKnown(index, all(cond('mHouse', { by: 'any' }), cond('mKind', { kinds: ['photo'] })))).toBe(true);
    });
});

describe('links over lists and what is missing', () => {
    it('another list of materials: fixed, automatic, and with its last content while it is not known', () => {
        const d = tree(
            list('pl-pevny', 'media', { media: [{ file: 'I1', name: 'x' }, { file: 'I4', name: 'x' }, { file: 'gone', name: 'x' }] }),
            list('pl-auto', 'media', { media: [], custom: auto(all(cond('mKind', { kinds: ['photo'] }))) }),
            list('pl-dum', 'media', { media: [{ sha: sha('6'), name: 'x' }], custom: auto(all(cond('mHouse', { by: 'house', house: 'mlynkovice|8', houseName: '' }))) }));
        const of = (listId: string): RuleCond => cond('mList', { listId, listName: '' });
        expect(give(d, of('pl-pevny'))).toEqual(keys('I1'));
        expect(give(d, of('pl-auto'))).toEqual(keys('I2', 'a1'));
        expect(give(d, of('pl-dum'))).toEqual([]);
        source(MATERIAL, [OWN], null);
        expect(give(d, of('pl-dum'))).toEqual(keys('I6'));
    });

    it('a loop through materials, houses and people is an issue and ends', () => {
        const lists = [
            list('pl-m', 'media', { media: [], custom: auto(all(cond('mPeople', { by: 'list', listId: 'pl-p', listName: '' }), cond('mList', { listId: 'pl-m2', listName: '' }))) }),
            list('pl-m2', 'media', { media: [], custom: auto(all(cond('mList', { listId: 'pl-m', listName: '' }))) }),
            list('pl-h', 'houses', { houses: [], custom: auto(all(cond('hPeople', { by: 'list', listId: 'pl-p', listName: '' }))) }),
            list('pl-p', '', { kind: undefined, custom: auto(all(cond('livedInHouseList', { listId: 'pl-h', listName: '' }))) }),
        ];
        const d = tree(...lists);
        const issues = (l: PersonList): string[] => ruleIssues(l.custom!.root, { lists: d.personLists!, listId: l.id }).map(i => i.kind);
        expect(issues(lists[0])).toContain('cycle');
        expect(issues(lists[1])).toContain('cycle');
        for (const l of lists.slice(0, 2)) expect(liveItemList(lineageIndexOf(d), l as ItemList).media).toEqual([]);
        const ok = all(cond('mHouse', { by: 'list', listId: 'pl-d', listName: '' }));
        expect(ruleIssues(ok, { lists: [list('pl-d', 'houses', { houses: [] })], listId: 'pl-x' })).toEqual([]);
    });

    it('what is gone is said; a batch and a file only while the files are known', () => {
        const root = all(
            cond('mPeople', { by: 'person', personId: 'nikdo', personName: 'Bořivoj Kvitelka' }), cond('mHouse', { by: 'house', house: 'zmizela|1', houseName: 'Zmizelá 1' }),
            cond('mHouse', { by: 'list', listId: 'pl-0', listName: 'Domy' }), cond('mBatch', { batch: 'B9', batchName: 'Krabice' }),
            cond('mItem', { file: 'I99', name: 'pryč.jpg' }), cond('mList', { listId: 'pl-0', listName: 'Listiny' }));
        const index = lineageIndexOf(tree());
        const missing = (): unknown[] => customMissing(index, { v: 1, root } as CustomRule).map(m => [m.kind, m.name]);
        const always = [['person', 'Bořivoj Kvitelka'], ['house', 'Zmizelá 1'], ['list', 'Domy']];
        expect(missing()).toEqual([...always, ['batch', 'Krabice'], ['file', 'pryč.jpg'], ['list', 'Listiny']]);
        expect(give(index.data, root)).toEqual([]);
        setMediaFilesSource(null);
        expect(missing()).toEqual([...always, ['list', 'Listiny']]);
    });

    it('every condition has words in every language, "except" others', () => {
        const conds: [string, object][] = [
            ['mPeople', { by: 'person', personId: 'lubor', personName: '' }], ['mNoPerson', {}], ['mHouse', { by: 'any' }], ['mKind', { kinds: ['photo', 'none'] }],
            ['mBatch', { batch: 'B1', batchName: '' }], ['mYears', { from: 1900 }], ['mAdded', { days: 7 }],
        ];
        const index = lineageIndexOf(tree());
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(lang);
            for (const [c, p] of conds) {
                const [is, not] = [false, true].map(n => itemCustomLabel(all(cond(c, p, n)), index));
                expect(is, `${lang} ${c}`).not.toMatch(/undefined|\?/);
                expect(is.length).toBeGreaterThan(3);
                expect(not, `${lang} ${c}`).not.toBe(is);
            }
        }
    });
});

describe('the stored content', () => {
    const LETTERS = auto(all(cond('mKind', { kinds: ['document', 'photo'] })));
    const of = (more: object): StromData => tree(list('pl-m', 'media', { media: [], custom: LETTERS, ...more }));
    const snap = (d: StromData): PersonList | null => withItemSnapshot(lineageIndexOf(d), d.personLists![0]);

    it('is as a list filled by hand has it, by date and name', () => {
        expect(snap(of({}))!.media).toEqual([
            { sha: sha('2'), file: 'I2', name: 'foto.jpg' }, { sha: sha('1'), file: 'I1', name: 'Dopis z Bělokamene' }, { att: 'a1', name: 'Lubor u domu' },
        ]);
    });

    it('a hash known later, another name or order is no change; another file is', () => {
        const media = snap(of({}))!.media!;
        const again = of({ media: [...media].reverse().map(i => ({ ...i, name: 'jinak' })) });
        expect(snap(again)).toBeNull();
        source(MATERIAL, [{ ...OWN, att: att('a1', { ...{ kind: 'photo' }, original: { sha256: sha('a') }, places: [{ personId: 'lubor' as PersonId }] } as never) }]);
        expect(snap(of({ media }))).toBeNull();
        source(MATERIAL, []);
        expect(snap(of({ media }))!.media).toHaveLength(2);
    });

    it('is left alone while the files are not known, and nothing is added from the rule', () => {
        const d = of({ media: [{ file: 'I6', name: 'x' }] });
        setMediaFilesSource(null);
        expect(snap(d)).toBeNull();
        expect(liveItemList(lineageIndexOf(d), d.personLists![0] as ItemList)).toBe(d.personLists![0]);
        expect(withItemRuleFilled(lineageIndexOf(d), { ...d.personLists![0], custom: { ...LETTERS, auto: false } } as ItemList)).toBeNull();
    });

    it('"Add from the rule" adds only what the list has not got, under any of its keys', () => {
        const d = of({ media: [{ file: 'I1', name: 'x', note: 'n' }], custom: { ...LETTERS, auto: false } });
        const r = withItemRuleFilled(lineageIndexOf(d), d.personLists![0] as ItemList)!;
        expect(r.added).toBe(2);
        expect(r.list.media!.map(i => i.file ?? i.att)).toEqual(['I1', 'I2', 'a1']);
        expect(r.list.media![0].note).toBe('n');
    });
});

describe('time on a large made-up tree', () => {
    const BUDGET = 60;
    it(`the files told again and four automatic lists of materials within ${BUDGET} ms after a change`, () => {
        // 5 000 people, 3 000 files of the research, each at one of them.
        const { data } = syntheticTree({ persons: 5000 });
        const people = Object.values(data.persons);
        people.forEach((p, i) => { p.refn = `P${i + 1}`; });
        const material = {
            files: Array.from({ length: 3000 }, (_, i) => ({
                id: `I${i}`, name: `sken-${i}.jpg`, title: `Pohled ${i}`, sha: i.toString(16).padStart(64, '0'), persons: [`P${1 + (i * 7) % people.length}`],
                kind: i % 3 ? 'photo' : 'document', date: String(1780 + (i % 170)), at: '2026-06-14T10:00:00Z', path: `Krabice ${i % 40}/sken-${i}.jpg`, notes: [{ by: 'user', text: `Žňová slavnost ${i}` }],
            })),
            batches: [], people: {}, fetchedAt: 1,
        } as unknown as MaterialList;
        const rod = [...lineageIndexOf(data).rods.keys()][0]!;
        const lists = [
            list('lide', '', { kind: undefined, custom: auto(all(cond('born', { from: 1750, to: 1850 }))) }),
            list('fotky', 'media', { custom: auto(all(cond('mKind', { kinds: ['photo'] }))) }),
            list('rod', 'media', { custom: auto(all(cond('mPeople', { by: 'rod', rodIds: [rod], rodName: '' }))) }),
            list('ze-seznamu', 'media', { custom: auto(all(cond('mPeople', { by: 'list', listId: 'lide', listName: '' }), cond('mYears', { from: 1800, to: 1900 }))) }),
            list('text', 'media', { custom: auto(all(cond('mText', { query: '7' }))) }),
        ];
        const d = { ...data, personLists: lists };
        source(material, []);
        for (const l of lists.slice(1)) expect(liveItemList(lineageIndexOf(d), l as ItemList).media!.length, l.id).toBeGreaterThan(0);
        let ix = lineageIndexOf(d);
        const run = (): void => { source(material, []); for (const l of lists) withItemSnapshot(ix, l); };
        // The index is made after each change with no list at all too, so its time is not the lists'.
        const m = measureAgainstBudget(() => { run(); ix = { ...ix, data: { ...d } }; }, { budgetMs: BUDGET, calibrationRounds: 4, referenceMs: 22, minPairs: 2, maxPairs: 5, maxWallMs: 60_000 });
        console.log(budgetReport('four automatic lists of materials, 3 000 files', m, BUDGET));
        if (m.judged) expect(m.ms).toBeLessThan(BUDGET);
    }, 180_000);
});
