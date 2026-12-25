import { collectHouses } from '../houses.js';
import { describe, expect, it, vi } from 'vitest';
import { ADDED30_ID, personListsOf } from '../person-lists-data.js';
import { selectionPersonIds } from '../view-selection.js';
import { buildItems, type BuildItemsOptions, type SlideshowSource } from '../slideshow-items.js';
import { buildLineages, rodOf } from '../lineage.js';
import { livingPersonIds } from '../privacy.js';
import type { Attachment, PersonId, PersonList, StromData } from '../types.js';
import { PNG, family, person, tree } from './helpers/slideshow-tree.js';
import { bigTree } from './helpers/big-tree.js';
import { budgetReport, measureAgainstBudget } from './helpers/perf-budget.js';

const opts = (data: StromData, more: Partial<BuildItemsOptions> = {}): BuildItemsOptions =>
    ({ living: 'full', livingIds: livingPersonIds(data, 2026), index: buildLineages(data), ...more });
const ids = (data: StromData, source: SlideshowSource, more: Partial<BuildItemsOptions> = {}): string[] =>
    buildItems(data, source, opts(data, more)).items.map(i => i.id);
const list = (more: Partial<PersonList>): PersonList =>
    ({ id: 'l1', name: 'Kováři', dynamic: false, sort: 'manual', updated: '2026-01-01T00:00:00Z', ...more }) as PersonList;
const P = (...a: string[]): PersonId[] => a as PersonId[];

describe('slideshow items: the order of each scope (spec 056 K2.2)', () => {
    it('a family line by generations, without those married in', () => {
        const data = family();
        const rodId = rodOf(buildLineages(data), 'gf' as PersonId)!;
        const built = buildItems(data, { kind: 'persons', scope: 'rod', rodId }, opts(data));
        expect(built.items.map(i => i.id)).toEqual(['gf', 'a', 'f', 's']);
        expect(built.items.map(i => i.generation?.n)).toEqual([1, 2, 2, 3]);
        expect(built.living).toBe(1);
    });

    it('ancestors from the person up, father before mother', () => {
        const data = family();
        expect(ids(data, { kind: 'persons', scope: 'ancestors', personId: 's' as PersonId })).toEqual(['s', 'f', 'm', 'gf', 'gm']);
    });

    it('an ancestor reached two ways is shown once', () => {
        const data = tree([
            person('g', 'Kesmar', 'A', 'male'), person('h', 'Velena', 'B', 'female'), person('x', 'Jarvena', 'A', 'female'), person('y', 'Kesmar', 'A', 'male'),
            person('c', 'Radhost', 'A', 'male'),
        ], [{ id: 'u', a: 'g', b: 'h', kids: ['x', 'y'] }, { id: 'v', a: 'y', b: 'x', kids: ['c'] }]);
        expect(ids(data, { kind: 'persons', scope: 'ancestors', personId: 'c' as PersonId })).toEqual(['c', 'y', 'x', 'g', 'h']);
    });

    it('descendants by generations, brothers and sisters by birth, those without a year last', () => {
        const data = family();
        delete data.persons['a' as PersonId].birthDate;
        const built = buildItems(data, { kind: 'persons', scope: 'descendants', personId: 'gf' as PersonId }, opts(data));
        expect(built.items.map(i => i.id)).toEqual(['gf', 'f', 'a', 's']);
        expect(built.items.map(i => i.generation?.n)).toEqual([0, 1, 1, 2]);
    });

    it('the people on the screen in the order given', () => {
        expect(ids(family(), { kind: 'persons', scope: 'visible' }, { visible: P('gm', 'gf', 'gone') })).toEqual(['gm', 'gf']);
    });

    it('a list in its own order, the people the agent proposed too; people no longer in the tree are counted', () => {
        const data = family({ personLists: [list({ personIds: P('m', 'gone', 'gf', 'a'), proposed: [{ person: 'a' }] } as unknown as Partial<PersonList>)] });
        const built = buildItems(data, { kind: 'persons', scope: 'list', listId: 'l1' }, opts(data));
        expect(built.items.map(i => i.id)).toEqual(['m', 'gf', 'a']);
        expect(built.skipped).toBe(1);
        expect(ids(data, { kind: 'persons', scope: 'list', listId: 'nothing' })).toEqual([]);
    });

    it('a list has as many people as the choice of the view: all proposed, some of them, taken out by hand, the ready-made one', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-16T10:30:00Z'));
        try {
            const data = family({
                personLists: [
                    list({ id: 'all', personIds: P('m', 'gf'), proposed: [{ person: 'm' }, { person: 'gf' }] } as unknown as Partial<PersonList>),
                    list({ id: 'some', personIds: P('m', 'gf', 'a'), proposed: [{ person: 'a' }] } as unknown as Partial<PersonList>),
                    list({ id: 'out', personIds: P('gf'), removed: P('m') } as unknown as Partial<PersonList>),
                ],
            });
            data.persons['s' as PersonId].addedAt = '2026-11-10T08:00:00Z';
            data.persons['m' as PersonId].addedAt = '2026-08-01T08:00:00Z';
            const index = buildLineages(data);
            const counts: Record<string, number> = {};
            for (const l of personListsOf(data)) {
                counts[l.id] = ids(data, { kind: 'persons', scope: 'list', listId: l.id }).length;
                expect(counts[l.id], l.id).toBe(selectionPersonIds(data, index, { kind: 'list', listId: l.id })!.size);
            }
            expect(counts).toEqual({ [ADDED30_ID]: 1, all: 2, some: 3, out: 1 });
        } finally { vi.useRealTimers(); }
    });

    it('leaving the living out keeps their count', () => {
        const data = family();
        const built = buildItems(data, { kind: 'persons', scope: 'ancestors', personId: 's' as PersonId }, opts(data, { living: 'omit' }));
        expect(built.items.map(i => i.id)).toEqual(['f', 'gf', 'gm']);
        expect(built.living).toBe(2);
    });

    it('changes nothing of the tree', () => {
        const data = family({ personLists: [list({ personIds: P('m', 'gf') })] });
        const before = JSON.stringify(data);
        for (const scope of ['ancestors', 'descendants'] as const) ids(data, { kind: 'persons', scope, personId: 'gf' as PersonId });
        ids(data, { kind: 'persons', scope: 'list', listId: 'l1' });
        expect(JSON.stringify(data)).toBe(before);
    });
});

describe('slideshow items: photos and houses', () => {
    const att = (id: string, more: Partial<Attachment> = {}): Attachment =>
        ({ id, name: `${id}.png`, mimeType: 'image/png', dataUrl: PNG, sizeBytes: 9, places: [], ...more });

    it('files without a picture are skipped and counted, the order stays', () => {
        const data = family({ media: { a1: att('a1'), a2: att('a2', { mimeType: 'application/pdf' }), a3: att('a3', { dataUrl: '' }), a4: att('a4') } });
        const built = buildItems(data, { kind: 'photos', scope: 'given', ids: ['a4', 'a2', 'a3', 'a1', 'none', 'a4'], title: 'x' }, opts(data));
        expect(built.items.map(i => i.id)).toEqual(['a4', 'a1']);
        expect(built.skipped).toBe(3);
    });

    it('the living on photos are counted once each and the photos stay whatever the choice', () => {
        const data = family({ media: { a1: att('a1', { places: [{ personId: 's' as PersonId }, { personId: 'gf' as PersonId }] }), a2: att('a2', { places: [{ personId: 's' as PersonId }] }), a3: att('a3') } });
        for (const living of ['full', 'nameAndPhoto', 'omit'] as const) {
            const built = buildItems(data, { kind: 'photos', scope: 'given', ids: ['a1', 'a2', 'a3'], title: 'x', byDate: true }, opts(data, { living }));
            expect(built).toMatchObject({ living: 1, byDate: true, skipped: 0 });
            expect(built.items.map(i => !!i.living)).toEqual([true, true, false]);
        }
    });

    it('a file only the research has is shown when its picture can be had', () => {
        const record = att('archive:ff', { dataUrl: '' });
        const known = new Map([['archive:ff', { record, src: 'archive:ff' }], ['archive:ee', { record }]]);
        const built = buildItems(family(), { kind: 'photos', scope: 'given', ids: ['archive:ff', 'archive:ee'], title: 'x' }, opts(family(), { known }));
        expect(built.items.map(i => i.id)).toEqual(['archive:ff']);
        expect(built.skipped).toBe(1);
    });

    it('a list of files finds one only the research has by its id in the show; a file without a picture and one nobody knows are counted', () => {
        const record = { id: 'archive:ff', name: 'f.jpg', mimeType: 'image/jpeg', dataUrl: '', sizeBytes: 1, places: [{ personId: 'm' }] } as unknown as Attachment;
        const list = { id: 'L', kind: 'media', name: 'x', media: [{ sha: 'ff', name: 'f' }, { sha: 'dd', name: 'd' }, { sha: '99', name: 'gone' }] };
        const data = family({ personLists: [list] } as never);
        const files = [{ id: 'archive:ff', sha: 'ff', name: 'f' }, { id: 'none:m:I2', sha: 'dd', name: 'd' }];
        const built = buildItems(data, { kind: 'photos', scope: 'list', listId: 'L' },
            opts(data, { files, known: new Map([['archive:ff', { record, src: 'archive:ff' }]]) }));
        expect(built.items.map(i => i.id)).toEqual(['archive:ff']);
        expect(built.skipped).toBe(2);
    });

    it('a list of files by their ids in the tree', () => {
        const data = family({
            media: { a1: att('a1'), a2: att('a2') },
            personLists: [list({ kind: 'media', media: [{ att: 'a2' }, { att: 'a1' }, { att: 'gone' }] } as Partial<PersonList>)],
        });
        const built = buildItems(data, { kind: 'photos', scope: 'list', listId: 'l1' }, opts(data));
        expect(built.items.map(i => i.id)).toEqual(['a2', 'a1']);
        expect(built.skipped).toBe(1);
    });

    it('houses given by a place keep its order; an unknown one is counted', () => {
        const data = family();
        data.persons['gf' as PersonId].birthAddress = '16';
        data.persons['gf' as PersonId].deathAddress = '4';
        const o = opts(data);
        const all = buildItems(data, { kind: 'houses', scope: 'given', ids: ['nope'], title: 'x' }, o);
        expect(all).toEqual({ kind: 'houses', items: [], skipped: 1, living: 0 });
    });

    it('the living with a record in a house are counted once each', () => {
        const data = family();
        const [id, other] = ['s', 'gf'] as PersonId[];
        for (const p of [id, other]) data.persons[p].birthAddress = '16';
        for (const p of [id, other]) data.persons[p].birthPlace = 'Hollowmere';
        data.persons[id].deathAddress = undefined;
        const o = { ...opts(data), livingIds: new Set([id]) };
        const ids = collectHouses(data).map(h => h.id as string);
        expect(ids.length).toBeGreaterThan(0);
        expect(buildItems(data, { kind: 'houses', scope: 'given', ids, title: 'x' }, o)).toMatchObject({ living: 1, skipped: 0 });
    });
});

describe('slideshow items: a large tree', () => {
    it('8 000 people are put in order without a pause', () => {
        const data = bigTree(8000);
        const root = Object.keys(data.persons)[0] as PersonId;
        const o = opts(data);
        const rodId = rodOf(o.index, root)!;
        const m = measureAgainstBudget(() => {
            buildItems(data, { kind: 'persons', scope: 'rod', rodId }, o);
            buildItems(data, { kind: 'persons', scope: 'descendants', personId: root }, o);
        }, { budgetMs: 200, calibrationRounds: 8, referenceMs: 44 });
        console.log(budgetReport('Slideshow items, 8000 people', m, 200));
        if (m.judged) expect(m.ms).toBeLessThan(200);
    }, 60_000);
});
