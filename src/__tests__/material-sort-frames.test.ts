import { describe, it, expect } from 'vitest';
import { parseSortJob, saveChunks, saveMaterials, saveItemSays, MATERIAL_SAVE_PHOTOS_MAX, type MaterialItem, type SaveItem, type SaveResult, type SortJob, type SortLink } from '../materials.js';
import {
    parseSortRevert, sortAcceptSum, sortBackRow, sortDropRegion, sortMaybeNames, sortRegionsRows, sortJobPlain, sortJobsMerged, sortLinkKey, sortRegionSummary, sortRegionsAccepted, sortRevertItem, sortRevertOf,
    sortRowFramesOnly, sortRowProposes, sortRowRefused, sortRows, sortWrite, sortWriteWhole, type SortChip, type SortRow,
} from '../material-sort.js';

/** Details and frames of one proposal, accepted and taken back in one write (199 §4, §5). Invented data. */

const SORT = 'sort-20261224120000-ab12';
const frame = (n: number, init: Record<string, unknown> = {}) => ({
    id: `r${n}`, x: 0.1 * n, y: 0.123456789, w: 0.05, h: 0.07, kind: 'person', part: 'head', by: 'agent', state: 'proposal', confidence: 'high', ...init,
});
const FRAMES = [
    frame(1, { suggestPersonId: 'P0001', suggestSure: 'high' }),
    frame(2, { suggestPersonId: 'P0002', suggestSure: 'medium' }),
    frame(3, { confidence: 'low', suggestPersonId: 'P0001', suggestSure: 'high' }),
    frame(4, { suggestPersonId: 'P0009', suggestSure: 'high' }),
    { ...frame(5, { kind: 'house', suggestHouseId: 'A0016', suggestSure: 'high' }), part: undefined },
];
const LINKS: SortLink[] = [{ type: 'person', ref: 'P0001' }, { type: 'house', ref: 'A0016' }];
const raw = (init: Record<string, unknown> = {}) => ({
    id: 'I0001', title: 'Harvest', date: '1931', sure: 'high', why: 'Written on it', links: LINKS, regions: FRAMES, regionsBase: '', ...init,
});
const job = (proposals: unknown[], files = ['I0001'], id = SORT): SortJob =>
    parseSortJob({ id, state: 'done', files, at: '2026-12-24T12:00:00Z', proposals: JSON.parse(JSON.stringify(proposals)) })!;

function item(id: string, init: Partial<MaterialItem> = {}, file: Record<string, unknown> = {}): MaterialItem {
    return {
        key: `m:${id}`, origin: 'archive', title: `${id}.jpg`, name: `${id}.jpg`, titled: false, persons: [], viaBatch: [], here: true,
        file: { id, name: `${id}.jpg`, sha: id.padEnd(64, '0'), persons: [], ...file } as unknown as MaterialItem['file'], ...init,
    };
}
const chip = (link: SortLink): SortChip => ({
    link, kind: link.type === 'house' ? 'house' : link.type === 'source' ? 'source' : 'person', person: link.type === 'person' ? link.ref : null,
    place: null, label: link.ref, ...(link.type === 'house' ? { house: link.ref } : {}),
});
const rowOf = (j: SortJob, it: MaterialItem = item('I0001')): SortRow => sortRows(j, id => (id === it.file!.id ? it : null), chip)[0];

describe('reading frames and houses of a proposal', () => {
    it('keeps the frames with what they were made on, and the house link', () => {
        const p = job([raw({ regionsPartial: true })]).proposals[0];
        expect(p.regions!.map(r => [r.id, r.kind, r.confidence, r.suggestSure])).toEqual([
            ['r1', 'person', 'high', 'high'], ['r2', 'person', 'high', 'medium'], ['r3', 'person', 'low', 'high'], ['r4', 'person', 'high', 'high'], ['r5', 'house', 'high', 'high'],
        ]);
        expect(p.regionsBase).toBe('');
        expect(p.regionsPartial).toBe(true);
        expect(p.links).toEqual(LINKS);
    });

    it('one frame off, twice the same, or no base: no frames at all (a missing one would be turned down)', () => {
        for (const off of [
            raw({ regions: [...FRAMES, { id: 'bad' }] }), raw({ regions: [FRAMES[0], FRAMES[0]] }), raw({ regionsBase: undefined }),
            raw({ regions: [frame(1, { state: 'confirmed' })] }), raw({ regions: 'x' }),
        ]) {
            const p = job([off]).proposals[0];
            expect(p.regions).toBeUndefined();
            expect(p.title).toBe('Harvest');
        }
    });

    it('a photo with nothing but frames is a proposal of its own kind; one without any is none', () => {
        const only = rowOf(job([{ id: 'I0001', sure: 'high', why: '', links: [], regions: FRAMES, regionsBase: '' }]));
        expect([sortRowProposes(only), sortRowFramesOnly(only)]).toEqual([true, true]);
        expect(sortRowFramesOnly(rowOf(job([raw()])))).toBe(false);
        expect(sortRowProposes(rowOf(job([{ id: 'I0001', sure: 'high', why: '', links: [], regionsPartial: true }])))).toBe(false);
    });

    it('a house the file is at already is not offered; a run names the sorting of each row, not itself', () => {
        expect(rowOf(job([raw()]), item('I0001', {}, { houses: [{ key: 'k', id: 'A0016' }] })).chips.map(c => c.link.type)).toEqual(['person']);
        const other = 'sort-20261224130000-cd34';
        const merged = sortJobsMerged('run-1', 'done', [job([raw()]), job([raw({ id: 'I0002' })], ['I0002'], other)]);
        expect(sortRows(merged, id => item(id), chip).map(r => r.sort)).toEqual([SORT, other]);
    });

    it('a research without the frames in its write is shown the proposal as before', () => {
        const plain = job([raw({ links: [LINKS[0]], regions: undefined, regionsBase: undefined })]);
        expect(sortJobPlain(plain)).toBe(plain);
        expect(sortJobPlain(job([raw({ regionsPartial: true })])).proposals).toEqual(plain.proposals);
        expect(sortJobPlain(job([{ id: 'I0001', sure: 'high', why: '', links: [LINKS[1]], regions: FRAMES, regionsBase: '' }])).proposals).toEqual([]);
    });
});

describe('accepting frames with the details', () => {
    it('confirms the sure ones, names only a sure name of someone the file is of, leaves an unsure one as it came', () => {
        const out = sortRegionsAccepted(rowOf(job([raw()])))!;
        expect(out.map(r => [r.id, r.state, r.personId ?? r.houseId ?? null])).toEqual([
            ['r1', 'confirmed', 'P0001'], ['r2', 'confirmed', null], ['r3', 'proposal', null], ['r4', 'confirmed', null], ['r5', 'confirmed', 'A0016'],
        ]);
        expect(out[0]).toEqual({ id: 'r1', x: 0.1, y: 0.123456789, w: 0.05, h: 0.07, kind: 'person', part: 'head', personId: 'P0001', by: 'agent', state: 'confirmed' });
        expect(out[2]).toEqual(JSON.parse(JSON.stringify(FRAMES[2])));
    });

    it('all in one item: title, date, people, houses, frames, the sorting', () => {
        const w = sortWrite(rowOf(job([raw()])))!;
        expect(w).toMatchObject({ fileId: 'I0001', title: { value: 'Harvest' }, date: { value: '1931' }, persons: ['P0001'], houses: ['A0016'], regionsBase: '', sort: SORT });
        expect(w.regions).toHaveLength(5);
        expect(w.places).toEqual([]);
        expect(sortWriteWhole(w)).toBe(true);
    });

    it('a value or a frame left out is not written; a person left out leaves the frame without a name', () => {
        const row = rowOf(job([raw()]));
        const dropped = { title: true as const, links: new Set([sortLinkKey(LINKS[0]), sortLinkKey(LINKS[1])]), regions: new Set(['r2']) };
        const w = sortWrite(row, {}, dropped)!;
        expect(w.title).toBeUndefined();
        expect([w.persons, w.houses]).toEqual([[], undefined]);
        expect(w.regions!.map(r => [r.id, r.personId ?? r.houseId ?? null])).toEqual([['r1', null], ['r3', null], ['r4', null], ['r5', null]]);
        expect(sortWrite(row, {}, { regions: 'all' })).toMatchObject({ regions: [], regionsBase: '', sort: SORT });
        // An edit's own people count as well: the person taken away there names no frame.
        expect(sortRegionsAccepted(row, undefined, { edit: { title: 'x', date: '', kind: '', chips: [] } })![0].personId).toBeUndefined();
    });

    it('everything left out writes nothing, and a proposal without frames says none', () => {
        const plain = rowOf(job([raw({ regions: undefined, regionsBase: undefined, links: [] })]));
        expect(sortWrite(plain, {}, { title: true, date: true })).toBeNull();
        expect(sortWrite(plain)!.regions).toBeUndefined();
        expect(sortRegionsAccepted(plain)).toBeNull();
    });

    it('its numbers: heads, houses, named, unsure and the people only guessed', () => {
        const row = rowOf(job([raw()]));
        expect(sortRegionSummary(row)).toEqual({ heads: 4, houses: 1, named: 2, unsure: 1, maybe: ['P0002', 'P0009'] });
        expect(sortRegionSummary(row, { regions: 'all' })).toEqual({ heads: 0, houses: 0, named: 0, unsure: 0, maybe: [] });
    });

    it('a back side names the sorting only when it was sent with it', () => {
        const pair = [raw({ links: [...LINKS, { type: 'back', ref: 'I0002' }] })];
        const back = (files: string[]) => sortBackRow(sortRows(job(pair, files), id => item(id), chip)[0], x => `${x} (back)`)!.row;
        expect(back(['I0001', 'I0002']).sort).toBe(SORT);
        expect(back(['I0001']).sort).toBeUndefined();
        expect(back(['I0001']).regions).toBeUndefined();
    });

    it('refused for its frames: accepted again it writes the rest, never the frames; other refusals change nothing', () => {
        const row = rowOf(job([raw()]));
        for (const code of ['material.regions-changed', 'material.not-image']) {
            const w = sortWrite(sortRowRefused(row, code)!)!;
            expect([w.regions, w.regionsBase, w.sort, w.title?.value, w.houses]).toEqual([undefined, undefined, SORT, 'Harvest', ['A0016']]);
        }
        expect(sortWrite(sortRowRefused(row, 'material.sort')!)!.sort).toBeUndefined();
        expect(sortRowRefused(row, 'material.person')).toBeNull();
        // Nothing but frames: it still waits to be decided, and writes nothing.
        const only = sortRowRefused(rowOf(job([{ id: 'I0001', sure: 'high', why: '', links: [], regions: FRAMES, regionsBase: '' }])), 'material.regions-changed')!;
        expect([sortRowProposes(only), sortWrite(only)]).toEqual([true, null]);
    });
});

describe('taking an acceptance back', () => {
    const before = [{ id: 'r9', x: 0.123456789, y: 0, w: 0.1, h: 0.1, kind: 'person', by: 'user', state: 'confirmed', extra: 'kept' }];
    const res = (init: Partial<Extract<SaveResult, { ok: true }>>): Extract<SaveResult, { ok: true }> => ({ id: 'I0001', ok: true, changed: true, was: {}, added: [], removed: [], ...init });

    it('is the exact reverse, on the version the acceptance left, without the sorting', () => {
        const rv = parseSortRevert(JSON.parse(JSON.stringify(sortRevertOf(res({
            was: { title: '', date: '', regions: before, regionsVersion: 'aaaabbbbcccc' }, added: ['P0001'], removed: ['P0007'], addedHouses: ['A0016'], removedHouses: ['A0003'], regionsVersion: 'ddddeeeeffff',
        })))))!;
        expect(sortRevertItem('I0001', rv)).toEqual({
            id: 'I0001', title: '', date: '', remove: ['P0001'], add: ['P0007'], removeHouses: ['A0016'], addHouses: ['A0003'], regions: before, regionsBase: 'ddddeeeeffff',
        });
    });

    it('frames there were none of go back to none; frames not touched are not sent; nothing written: nothing to take back', () => {
        expect(sortRevertItem('I0001', sortRevertOf(res({ was: { regions: [], regionsVersion: '' }, regionsVersion: 'dddd' })))).toEqual({ id: 'I0001', regions: [], regionsBase: 'dddd' });
        expect(sortRevertItem('I0001', sortRevertOf(res({ was: { title: 'x' }, regionsVersion: 'dddd' })))).toEqual({ id: 'I0001', title: 'x' });
        expect(sortRevertItem('I0001', sortRevertOf(res({ changed: false })))).toBeNull();
    });

    it('a group photo gives back everybody it added', () => {
        const persons = Array.from({ length: 60 }, (_, i) => `P${String(i + 1).padStart(4, '0')}`);
        expect(parseSortRevert({ persons })!.persons).toHaveLength(60);
    });
});

describe('the write of frames', () => {
    const save = async (items: SaveItem[], results: unknown[]) => {
        const bodies: Array<{ items: unknown[] }> = [];
        const out = await saveMaterials('http://127.0.0.1:4000/tok', '3f0c0000-0000-4000-a000-000000000001', items, {
            fetchImpl: async (_u: string, init?: RequestInit) => { bodies.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ head: 'a'.repeat(40), files: [], people: {}, results }), { status: 200 }); },
        });
        return { bodies, out };
    };

    it('carries houses, frames and the sorting, and reads what undoes them to the letter', async () => {
        const it1: SaveItem = { id: 'I0001', title: 'T', addHouses: ['A0016'], regions: [{ id: 'r1' }], regionsBase: '', sort: SORT };
        const { bodies, out } = await save([it1], [{ id: 'I0001', ok: true, changed: true, was: { title: '', regions: [{ id: 'r9', odd: 1.23456789 }], regionsVersion: 'aaaabbbbcccc' }, added: [], removed: [], addedHouses: ['A0016', 'x'], removedHouses: [], regionsVersion: 'ddddeeeeffff' }]);
        expect(bodies[0].items).toEqual([it1]);
        if (!out.ok) throw new Error('refused');
        expect(out.value.results[0]).toEqual({ id: 'I0001', ok: true, changed: true, was: { title: '', regions: [{ id: 'r9', odd: 1.23456789 }], regionsVersion: 'aaaabbbbcccc' }, added: [], removed: [], addedHouses: ['A0016'], regionsVersion: 'ddddeeeeffff' });
    });

    it('nothing wrong is sent: the sorting alone, frames without a base, a bad house', async () => {
        expect(saveItemSays({ id: 'I0001', sort: SORT })).toBe(false);
        for (const bad of [{ id: 'I0001', sort: SORT }, { id: 'I0001', regions: [] }, { id: 'I0001', addHouses: ['P0001'] }]) {
            const { bodies, out } = await save([bad], []);
            expect([bodies.length, out.ok]).toEqual([0, false]);
        }
    });

    it('is cut by photos and by size; without frames as before', () => {
        const items = Array.from({ length: 250 }, (_, i): SaveItem => ({ id: `I${i}`, regions: [{ id: 'r1' }], regionsBase: '' }));
        const cut = saveChunks(items);
        expect(cut.flat()).toHaveLength(250);
        expect(Math.max(...cut.map(c => c.length))).toBe(MATERIAL_SAVE_PHOTOS_MAX);
        const big = Array.from({ length: 4 }, (_, i): SaveItem => ({ id: `I${i}`, regions: [{ id: 'r1', pad: 'x'.repeat(1_400_000) }], regionsBase: '' }));
        expect(saveChunks(big).map(c => c.length)).toEqual([2, 2]);
        expect(saveChunks(items.map(({ id }) => ({ id, title: 'x' }))).length).toBe(1);
    });
});

describe('leaving a part of the proposal out (199 §4)', () => {
    const none = () => undefined;

    it('a frame off and back; all of them off one by one is the same as all at once', () => {
        const r = rowOf(job([raw()]));
        const one = sortDropRegion(r, undefined, 'r1');
        expect(one).toEqual(new Set(['r1']));
        expect(sortDropRegion(r, { regions: one }, 'r1')).toBeUndefined();
        let all = one;
        for (const id of ['r2', 'r3', 'r4', 'r5']) all = sortDropRegion(r, { regions: all }, id);
        expect(all).toBe('all');
        expect(sortDropRegion(r, { regions: 'all' }, 'r2')).toEqual(new Set(['r1', 'r3', 'r4', 'r5']));
        expect(sortWrite(r, undefined, { regions: one })!.regions!.map(x => x.id)).toEqual(['r2', 'r3', 'r4', 'r5']);
    });

    it('title, date and kind off are not written; put back they are', () => {
        const r = rowOf(job([raw({ kind: 'photo' })]));
        const w = sortWrite(r, undefined, { title: true, date: true, kind: true })!;
        expect([w.title, w.date, w.kind]).toEqual([undefined, undefined, undefined]);
        expect(w.regions).toHaveLength(5);
        expect(sortWrite(r, undefined, { title: undefined })).toEqual(sortWrite(r));
    });

    it('the footer counts what is written: a frame off, unsure ones, everything off', () => {
        const r = rowOf(job([raw()]));
        expect(sortAcceptSum([r], none, none)).toEqual({ files: 1, frames: 4, names: 2, unsure: 1, gone: false, photos: false });
        expect(sortAcceptSum([r], none, () => ({ regions: new Set(['r1', 'r3']) }))).toEqual({ files: 1, frames: 3, names: 1, unsure: 0, gone: true, photos: false });
        expect(sortAcceptSum([r], none, () => ({ regions: 'all' }))).toMatchObject({ files: 1, frames: 0, names: 0, unsure: 0, gone: true });
        expect(sortAcceptSum([], none, none)).toEqual({ files: 0, frames: 0, names: 0, unsure: 0, gone: false, photos: false });
    });
});

describe('names kept for Who is in the photos (199 §7)', () => {
    const regions = [
        frame(1, { suggestPersonId: 'P0001', suggestSure: 'high' }), frame(2, { suggestPersonId: 'P0002', suggestSure: 'low' }),
        frame(3, { suggestPersonId: 'P0003', confidence: 'low' }), frame(4),
    ];
    const r = () => rowOf(job([raw({ regions })]));

    it('only heads confirmed without their name: not a written one, an unsure frame nor one with no name', () => {
        expect(sortMaybeNames(r(), sortWrite(r())!)).toEqual([{ region: 'r2', ref: 'P0002' }]);
    });

    it('a frame taken off keeps nothing, a person taken off the row is not offered again', () => {
        const off = { regions: new Set(['r2']) };
        expect(sortMaybeNames(r(), sortWrite(r(), undefined, off)!, off)).toEqual([]);
        const person = { links: new Set([sortLinkKey({ type: 'person', ref: 'P0001' })]) };
        expect(sortMaybeNames(r(), sortWrite(r(), undefined, person)!, person)).toEqual([{ region: 'r2', ref: 'P0002' }]);
    });
});

describe('frames to confirm outside a sorting (199 §4)', () => {
    const kept = frame(8, { state: 'confirmed', by: 'user', personId: 'P0003', confidence: undefined });
    const waiting = [frame(1, { suggestPersonId: 'P0001' }), frame(2, { confidence: 'low' }), kept];
    const photo = (id: string, regions: unknown[], init: Partial<MaterialItem> = {}) => item(id, init, { regions, regionsVersion: 'abc' });

    it('only photos with a proposal; not hidden ones, nor one looked for right now', () => {
        const rows = sortRegionsRows([photo('I0001', waiting), photo('I0002', [kept]), photo('I0003', waiting, { hidden: { at: '' } as unknown as MaterialItem['hidden'] }), photo('I0004', waiting), item('I0005')],
            i => i.file!.id === 'I0004');
        expect(rows.map(r => r.id)).toEqual(['I0001']);
        expect(rows[0].regions!.map(r => r.id)).toEqual(['r1', 'r2']);
        expect(sortRowFramesOnly(rows[0])).toBe(true);
    });

    it('the write keeps what is confirmed on the photo, also with every proposal turned down', () => {
        const [r] = sortRegionsRows([photo('I0001', waiting)], () => false);
        const w = sortWrite(r)!;
        expect(w.regionsBase).toBe('abc');
        expect(w.regions!.map(x => [x.id, x.state])).toEqual([['r8', 'confirmed'], ['r1', 'confirmed'], ['r2', 'proposal']]);
        // The archive does not say how sure the name is: it is not written.
        expect(w.regions![1].personId).toBeUndefined();
        expect(sortWrite(r, undefined, { regions: 'all' })!.regions!.map(x => x.id)).toEqual(['r8']);
        expect(sortAcceptSum([r], () => undefined, () => undefined)).toEqual({ files: 1, frames: 1, names: 0, unsure: 1, gone: false, photos: true });
    });
});
