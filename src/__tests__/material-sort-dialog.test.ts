/** The dialog of Process with the agent (199): which files go for what is asked, and the states of the dialog. */
import { describe, expect, it } from 'vitest';
import type { MaterialItem, SortWhat } from '../materials.js';
import { sortFramesWanted, sortNext, type SortLeftMap } from '../material-sort.js';
import { sortDialogOptions, sortDialogView, sortHasPhoto, sortScopeFiles, sortScopePlan, type SortScope } from '../material-sort-dialog.js';

const item = (id: string, init: Partial<MaterialItem> = {}, file: Record<string, unknown> = {}): MaterialItem => ({
    key: `m:${id}`, origin: 'archive', title: `${id}.jpg`, name: `${id}.jpg`, titled: false, persons: [], viaBatch: [], here: true, mime: 'image/jpeg',
    file: { id, name: `${id}.jpg`, mime: 'image/jpeg', sha: id.padEnd(64, '0'), persons: init.persons ?? [], ...file } as unknown as MaterialItem['file'],
    ...init,
});
const DETAILS: Partial<MaterialItem> = { title: 'Harvest', titled: true, persons: ['I0001'], date: '1931', kind: 'photo' as MaterialItem['kind'] };
const NEW = item('f1');
const NO_FRAMES = item('f2', DETAILS);
const LOOKED = item('f3', DETAILS, { regionsLooked: '2026-12-01T10:00:00Z' });
const PDF = item('f4', { name: 'f4.pdf', mime: 'application/pdf' }, { name: 'f4.pdf', mime: 'application/pdf' });
const NONE: SortLeftMap = new Map();
const what = (...w: SortWhat[]) => new Set<SortWhat>(w);

/** The files sent for a scope and a choice, as the dialog counts them. */
const sent = (scope: SortScope, w: SortWhat[], target: MaterialItem[], all: MaterialItem[]) => {
    const p = sortScopePlan(scope, w, target, all);
    return sortNext(p.items, { left: NONE, scope: p.scope, ...(p.frames ? { frames: p.frames } : {}) })
        .batches.flat().map(i => i.file!.id);
};
const view = (over: Partial<Parameters<typeof sortDialogView>[0]> = {}) => sortDialogView({
    scope: 'selection', options: sortDialogOptions(what('data', 'regions'), true), files: [NEW], batches: 1, leftOut: 0, left: NONE,
    asks: true, came: false, setting: false, canSave: true, ...over,
});

describe('sortFramesWanted', () => {
    it('a photo without frames nobody looked for yet', () => {
        expect(sortFramesWanted(NO_FRAMES)).toBe(true);
        expect(sortFramesWanted(LOOKED)).toBe(false);
        expect(sortFramesWanted(PDF)).toBe(false);
        expect(sortFramesWanted(item('f5', { hidden: {} }))).toBe(false);
    });
});

describe('the files of a scope', () => {
    const all = [NEW, NO_FRAMES, LOOKED, PDF];
    it('all: the files without details; frames alone only to photos of them', () => {
        expect(sent('all', ['data'], [], all)).toEqual(['f1', 'f4']);
        expect(sent('all', ['data', 'regions'], [], all)).toEqual(['f1', 'f4']);
        expect(sent('all', ['regions'], [], all)).toEqual(['f1']);
    });
    it('photos without frames: also those with details', () => {
        expect(sent('frames', ['regions'], [], all).sort()).toEqual(['f1', 'f2']);
    });
    it('selected: everything selected, nothing when nothing is lacking', () => {
        expect(sent('selection', ['data'], [NO_FRAMES], all)).toEqual([]);
        expect(sent('selection', ['data', 'regions'], [NO_FRAMES], all)).toEqual(['f2']);
        expect(sent('selection', ['data', 'regions'], [LOOKED], all)).toEqual([]);
        expect(sent('selection', ['regions'], [NEW, LOOKED, PDF], all)).toEqual(['f1']);
    });
    it('a batch: photos without frames are added when frames are asked', () => {
        expect(sent('batch', ['data'], all, all)).toEqual(['f1', 'f4']);
        expect(sent('batch', ['data', 'regions'], all, all).sort()).toEqual(['f1', 'f2', 'f4']);
        expect(sent('batch', ['regions'], all, all).sort()).toEqual(['f1', 'f2']);
    });
    it('a photo decides whether frames can be asked', () => {
        expect(sortHasPhoto(sortScopeFiles('selection', [PDF], all))).toBe(false);
        expect(sortHasPhoto(sortScopeFiles('all', [], all))).toBe(true);
    });
});

describe('the dialog: its states', () => {
    it('1 opened: details on and locked, frames off, one task costs', () => {
        const o = sortDialogOptions(what('data'), true);
        expect(o).toEqual({ what: ['data'], data: { on: true, locked: true }, regions: { on: false, locked: false } });
        expect(view({ options: o })).toMatchObject({ n: 1, nothing: false, plan: false, cost: 'one', onlyFrames: 0, nextSame: false });
    });
    it('2 both: nothing locked, how many get frames only', () => {
        const o = sortDialogOptions(what('data', 'regions'), true);
        expect([o.data.locked, o.regions.locked]).toEqual([false, false]);
        expect(view({ files: [NEW, NO_FRAMES] }).onlyFrames).toBe(1);
    });
    it('3 frames only: frames locked, nothing said of frames only', () => {
        const o = sortDialogOptions(what('regions'), true);
        expect(o).toMatchObject({ what: ['regions'], regions: { on: true, locked: true }, data: { on: false, locked: false } });
        expect(view({ options: o, files: [NO_FRAMES] }).onlyFrames).toBe(0);
    });
    it('4 no photo: frames off, details locked, whatever was chosen', () => {
        const o = sortDialogOptions(what('regions'), false);
        expect(o).toEqual({ what: ['data'], data: { on: true, locked: true }, regions: { on: false, locked: false, off: true } });
        expect(view({ options: o, files: [PDF], came: true }).nextSame).toBe(false);
    });
    it('5 more batches: the plan and the cost of the run', () => {
        expect(view({ batches: 3 })).toMatchObject({ plan: true, cost: 'run', big: false });
    });
    it('6 very many batches: the cost said loudly, once', () => {
        expect(view({ batches: 11 })).toMatchObject({ plan: true, cost: null, big: true });
    });
    it('7 nothing to do; files left out are not nothing', () => {
        expect(view({ files: [], batches: 0 })).toMatchObject({ n: 0, nothing: true, cost: null });
        expect(view({ files: [], batches: 0, leftOut: 2 }).nothing).toBe(false);
    });
    it('8 the cost is not asked: no sentence of it', () => {
        expect(view({ asks: false, batches: 11 })).toMatchObject({ cost: null, big: false });
    });
    it('Same next time: only with frames chosen otherwise than they came and than the setting', () => {
        expect(view().nextSame).toBe(true);
        expect(view({ setting: true, came: true }).nextSame).toBe(false);
        expect(view({ setting: true }).nextSame).toBe(false);
        expect(view({ canSave: false }).nextSame).toBe(false);
        expect(view({ scope: 'frames' }).nextSame).toBe(false);
    });
});
