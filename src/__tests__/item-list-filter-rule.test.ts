/**
 * spec 202 §7: "Save filter as a list…". Every combination of the filters of the Materials and Houses windows is either a
 * rule that gives exactly the items the filter shows, or is refused with the parts it is for; nothing is left out silently.
 * Invented names only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FILTER_FILES_MAX, housesFilterRule, materialsFilterRule, type HousesFilterPart, type MaterialsFilterPart } from '../item-list-filter-rule.js';
import { evalItemNode } from '../item-list-rules.js';
import { mediaFactsOf, mediaFactsText } from '../item-list-media-files.js';
import { setMediaFilesSource } from '../item-list-rules-media.js';
import { houseInView, housesViewSet, type HousesView } from '../houses-view.js';
import { researchLinesOf } from '../ui/table-view/table-research.js';
import { emptyFilters, overviewItems, passesFilters, type OverviewFilters, type TreeRecord } from '../materials-overview.js';
import type { MaterialItem, MaterialList } from '../materials.js';
import { housesOf } from '../person-list-rules.js';
import { lineageIndexOf } from '../person-lists.js';
import { setLanguage } from '../strings.js';
import type { Attachment, PersonId, PersonList, StromData } from '../types.js';
import { village } from './helpers/house-village-fixture.js';
import { villages, withLines } from './helpers/houses-view-fixture.js';

const NOW = new Date('2026-06-15T12:00:00Z');
const sha = (c: string): string => c.repeat(64);

/** Records whose image cannot be read: turning a filter into a rule must not try. */
function att(id: string, more: Partial<Attachment> = {}): Attachment {
    const a = { id, name: `${id}.jpg`, mimeType: 'image/jpeg', sizeBytes: 10, places: [], ...more } as unknown as Attachment;
    Object.defineProperty(a, 'dataUrl', { enumerable: false, get() { throw new Error('an image was read'); } });
    return a;
}

const MATERIAL = {
    files: [
        { id: 'I1', name: 'dopis.jpg', title: 'Dopis', sha: sha('1'), persons: ['P0001'], kind: 'document' },
        { id: 'I2', name: 'foto.jpg', sha: sha('2'), persons: [], batch: 'B1', kind: 'photo', path: 'Krabice/Půda/foto.jpg', houses: [{ key: 'belokamen|16' }] },
        { id: 'I3', name: 'matrika.jpg', sha: sha('3'), persons: [], sorted: { persons: ['P0002'] }, houses: [{ key: 'belokamen|16' }] },
        { id: 'I4', name: 'skryty.jpg', sha: sha('4'), persons: ['P0001'], kind: 'document', hidden: { reason: 'unrelated' } },
        { id: 'I5', name: 'strom.ged', sha: sha('5'), persons: [], tree: true, kind: 'tree' },
        { id: 'I6', name: 'volny.jpg', sha: sha('6'), persons: [], notes: [{ by: 'user', text: 'Žňová slavnost, dopis chybí' }] },
        { id: 'I7', name: 'dopis-kopie.jpg', sha: sha('1'), persons: ['P0001'], batch: 'B1', kind: 'photo' },
    ],
    batches: [{ id: 'B1', name: 'Skeny', files: 2, persons: ['P0002'] }], people: {}, fetchedAt: 1,
} as unknown as MaterialList;
const RECORDS: TreeRecord[] = [
    { att: att('a1', { kind: 'photo', places: [{ personId: 'lubor' as PersonId }] } as Partial<Attachment>), persons: [], uses: 1 },
    { att: att('a2', { kind: 'document', places: [{ sourceId: 's1' }] } as never), persons: [], uses: 1 },
];
const OWN: TreeRecord[] = [
    { att: att('a1', { kind: 'photo', places: [{ personId: 'lubor' as PersonId }] } as Partial<Attachment>), persons: ['lubor'], uses: 1 },
    { att: att('a2', { kind: 'document', note: 'Žňová slavnost', places: [{ personId: 'hostivit' as PersonId }] } as Partial<Attachment>), persons: ['hostivit'], uses: 1 },
    { att: att('a3', { places: [{ sourceId: 's1' }] } as never), persons: [], uses: 1 },
];

let items: MaterialItem[] = [];
const HOUSE = 'belokamen|16';

function tree(): StromData {
    const d = village();
    Object.assign(d.persons['hostivit' as PersonId]!, { refn: 'P0001' });
    Object.assign(d.persons['kunhuta' as PersonId]!, { refn: 'P0002' });
    d.personLists = [{
        id: 'ml', name: 'Fotky', kind: 'media', dynamic: true, sort: 'date', updated: NOW.toISOString(), personIds: [], media: [],
        custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'mKind', p: { kinds: ['photo'] } }] } },
    } as unknown as PersonList];
    return d;
}
function source(material: MaterialList | null, records: TreeRecord[]): void {
    items = overviewItems(material, records, { sourceOf: !!material });
    const made = mediaFactsOf(items, { archive: !!material, batches: material?.batches, houseKeys: new Map() });
    const facts = { ...made, key: mediaFactsText(made, !!material) };
    setMediaFilesSource(() => facts);
}
const NAMES = { person: (k: string) => k, batch: (k: string) => k, house: (k: string) => k, list: (k: string) => k };
const filter = (f: Partial<OverviewFilters>): OverviewFilters => ({ ...emptyFilters(), ...f });
const toRule = (d: StromData, f: Partial<OverviewFilters>) => materialsFilterRule(lineageIndexOf(d), filter(f), items, NAMES);
const contents = (keys: Iterable<string>): string[] => {
    const by = new Map(items.map(i => [i.key, i.file?.sha ?? i.key]));
    return [...new Set([...keys].map(k => by.get(k) ?? k))].sort();
};
const shown = (f: Partial<OverviewFilters>): string[] => contents(items.filter(i => passesFilters(i, filter(f))).map(i => i.key));

/** Every combination of one choice of each axis. */
function combos<T extends object>(axes: readonly (readonly Partial<T>[])[]): Partial<T>[] {
    return axes.reduce<Partial<T>[]>((out, axis) => out.flatMap(o => axis.map(a => ({ ...o, ...a }))), [{}]);
}

beforeEach(() => { setLanguage('cs'); vi.useFakeTimers({ toFake: ['Date'], now: NOW }); source(MATERIAL, RECORDS); });
afterEach(() => { setMediaFilesSource(null); vi.useRealTimers(); });

describe('the filter of the Materials window', () => {
    /** Every combination that becomes a rule gives what the filter shows; how many did. */
    function check(d: StromData, all: readonly Partial<OverviewFilters>[]): { ok: number; refused: number } {
        let ok = 0, refused = 0;
        for (const f of all) {
            const rule = toRule(d, f);
            if (!rule) { expect(f).toEqual({}); continue; }
            if (!rule.ok) { refused++; expect(rule.parts.length, JSON.stringify(f)).toBeGreaterThan(0); continue; }
            ok++;
            expect(rule.root.items.length).toBe(Object.keys(f).filter(k => !['houseKeys', 'listKeys'].includes(k)).length);
            expect(contents(evalItemNode(lineageIndexOf(d), rule.root)), JSON.stringify(f)).toEqual(shown(f));
        }
        return { ok, refused };
    }
    const listKeys = (): Set<string> => new Set(items.filter(i => passesFilters(i, filter({ kinds: ['photo'] }))).map(i => i.key));

    it('every combination, with an archive', () => {
        const id = (x: string): string => (items.find(i => i.file?.id === x)!.file!.id);
        const got = check(tree(), combos<OverviewFilters>([
            [{}, { person: 'P0001' }, { person: 'P0002' }], [{}, { kinds: ['photo'] }, { kinds: ['document', 'none'] }, { kinds: ['tree'] }],
            [{}, { batch: 'B1' }], [{}, { noPerson: true }], [{}, { files: [id('I1'), id('I2')] }],
            [{}, { house: 'any' }, { house: HOUSE, houseKeys: [HOUSE] }], [{}, { list: 'ml', listKeys: listKeys() }],
            // Two words, one of a note alone, one of a folder alone, none.
            [{}, { query: ' DOPIS jpg ' }, { query: 'znova' }, { query: 'krabice puda' }, { query: 'nikde' }],
        ]));
        expect(got.refused).toBe(0);
        expect(got.ok).toBe(3 * 4 * 2 * 2 * 2 * 3 * 2 * 5 - 1);
    });

    it('every combination, without an archive', () => {
        source(null, OWN);
        const got = check(tree(), combos<OverviewFilters>([
            [{}, { person: 'lubor' }, { person: 'hostivit' }], [{}, { kinds: ['photo'] }, { kinds: ['none'] }], [{}, { noPerson: true }],
            [{}, { list: 'ml', listKeys: listKeys() }], [{}, { query: 'ZNOVA slavnost' }, { query: 'a3' }],
        ]));
        expect(got.refused).toBe(0);
        expect(got.ok).toBe(107);
    });

    it('the search: every word, without accents, also one only in a note or in the folder', () => {
        const found = (query: string): string[] => {
            const rule = toRule(tree(), { query });
            expect(rule).toEqual({ ok: true, parts: ['search'], root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'mText', p: { query: query.trim() } }] } });
            const got = rule?.ok ? evalItemNode(lineageIndexOf(tree()), rule.root) : new Set<string>();
            return items.filter(i => got.has(i.key)).map(i => i.file!.id);
        };
        expect(found('žňová')).toEqual(['I6']);
        expect(found(' SLAVNOST dopis ')).toEqual(['I6']);
        expect(found('Krabice')).toEqual(['I2']);
        expect(found('skryty')).toEqual([]);
        expect(toRule(tree(), { query: '  ' })).toBeNull();
    });

    it('no filter: nothing to save; a part no condition says is named, alone and beside others', () => {
        expect(toRule(tree(), {})).toBeNull();
        const parts: [Partial<OverviewFilters>, MaterialsFilterPart][] = [
            [{ showHidden: true }, 'hidden'], [{ noTitle: true }, 'noTitle'], [{ noSource: true }, 'noSource'],
            [{ where: 'tree' }, 'inTree'], [{ where: 'archive' }, 'onlyArchive'], [{ left: true }, 'left'], [{ noSort: true }, 'noSort'],
        ];
        for (const [f, part] of parts) {
            expect(toRule(tree(), f)).toEqual({ ok: false, why: 'cannot', parts: [part] });
            expect(toRule(tree(), { ...f, kinds: ['photo'] })).toEqual({ ok: false, why: 'cannot', parts: [part] });
        }
        expect(toRule(tree(), Object.assign({}, ...parts.slice(0, 4).map(p => p[0])))).toMatchObject({ parts: ['hidden', 'noTitle', 'noSource', 'inTree'] });
    });

    it('files: any of them up to the limit, over it refused', () => {
        const many = (n: number): MaterialList => ({
            files: Array.from({ length: n }, (_, i) => ({ id: `M${i}`, name: `m${i}.jpg`, sha: String(i).padStart(64, '0'), persons: [] })), batches: [], people: {}, fetchedAt: 1,
        } as unknown as MaterialList);
        source(many(FILTER_FILES_MAX + 1), []);
        const ids = items.map(i => i.file!.id);
        const fits = toRule(tree(), { files: ids.slice(0, FILTER_FILES_MAX) });
        expect(fits).toMatchObject({ ok: true, root: { op: 'all', items: [{ t: 'group', op: 'any' }] } });
        expect(toRule(tree(), { files: ids })).toEqual({ ok: false, why: 'cannot', parts: ['files'] });
    });

    it('a person the tree has not got, a house and a list whose content is another now: refused by name', () => {
        expect(toRule(tree(), { person: 'P0099' })).toEqual({ ok: false, why: 'differs', parts: ['person'] });
        expect(toRule(tree(), { list: 'ml', listKeys: new Set(), kinds: ['photo'] })).toEqual({ ok: false, why: 'differs', parts: ['list'] });
        expect(toRule(tree(), { list: 'gone', listKeys: new Set() })).toEqual({ ok: false, why: 'differs', parts: ['list'] });
    });

    it('files not known now: nothing is compared, so nothing is saved', () => {
        setMediaFilesSource(() => null);
        expect(toRule(tree(), { kinds: ['photo'] })).toEqual({ ok: false, why: 'unknown', parts: [] });
    });
});

describe('the filter of the Houses window', () => {
    const NONE = { query: '', onlyHistory: false, researched: false, family: false, town: null };
    const rule = (d: StromData, view: HousesView, f: Partial<typeof NONE> | { town: string | null } = {}) => housesFilterRule(lineageIndexOf(d),
        { filter: { ...NONE, ...f } as never, view, viewSet: housesViewSet(d, view, 'radhost' as PersonId, () => researchLinesOf(d)) }, { line: id => id });

    it('every combination of a town, the history and a line gives the same houses or names the part it is refused for', () => {
        const d = withLines(villages());
        const houses = housesOf(lineageIndexOf(d)).list;
        const towns = [...new Set(houses.map(h => h.townKey))];
        expect(towns.length).toBeGreaterThan(1);
        let ok = 0;
        for (const view of [{ kind: 'all' }, { kind: 'line', lineId: 'G1' }, { kind: 'line', lineId: 'G2' }] as HousesView[]) {
            const set = housesViewSet(d, view, 'radhost' as PersonId, () => researchLinesOf(d));
            for (const town of [null, ...towns]) for (const onlyHistory of [false, true]) {
                const got = rule(d, view, { town, onlyHistory } as never);
                if (view.kind === 'all' && !town && !onlyHistory) { expect(got).toBeNull(); continue; }
                if (!got!.ok) { expect(got!.parts.length).toBeGreaterThan(0); continue; }
                ok++;
                const want = houses.filter(h => houseInView(h, view, set) && (!town || h.townKey === town) && (!onlyHistory || h.overThreshold)).map(h => h.id);
                expect([...evalItemNode(lineageIndexOf(d), got!.root)].sort()).toEqual(want.sort());
            }
        }
        expect(ok).toBeGreaterThanOrEqual(5);
        expect(rule(d, { kind: 'all' }, { town: towns[0]!, onlyHistory: true } as never)).toMatchObject({ ok: true, parts: ['town', 'history'] });
    });

    it('the ancestors’ houses, the search, Researched and With maybe family are named, alone and beside others', () => {
        const d = withLines(villages());
        const cannot = (parts: HousesFilterPart[]) => ({ ok: false, why: 'cannot', parts });
        expect(rule(d, { kind: 'ancestors' })).toEqual(cannot(['ancestors']));
        expect(rule(d, { kind: 'home' }, { onlyHistory: true })).toEqual(cannot(['ancestors']));
        expect(rule(d, { kind: 'all' }, { query: 'Trnovec' })).toEqual(cannot(['search']));
        expect(rule(d, { kind: 'all' }, { researched: true, family: true, onlyHistory: true })).toEqual(cannot(['researched', 'family']));
    });

    it('a line whose person only has a record at a house, without living there: refused, the rule would give fewer houses', () => {
        const d = withLines(villages());
        d.persons['radhost' as PersonId]!.events!.push({ id: 'e-w', type: 'other', place: 'Bělokamen', address: 'čp. 40', date: '1901' } as never);
        expect(rule(d, { kind: 'line', lineId: 'G2' })).toEqual({ ok: false, why: 'differs', parts: ['line'] });
    });
});
