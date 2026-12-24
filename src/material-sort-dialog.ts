/**
 * The dialog of Process with the agent (199, `material.sort.what`), without the page: which files each scope
 * sends for what is asked, and what the dialog shows of it.
 */

import { SORT_WHATS, type MaterialItem, type SortWhat } from './materials.js';
import {
    sortDataLacking, sortFramesLacking, sortFramesNeedy, sortIsPhoto, sortNeedy, sortOnlyFrames, sortWanted, sortable,
    type SortLeftMap, type SortNextOpts,
} from './material-sort.js';

/** What the dialog sorts: every unsorted file, the selected ones, a batch's, the first 50 only, a run's rest, photos without frames. */
export type SortScope = 'all' | 'selection' | 'batch' | 'first' | 'rest' | 'frames';

/** Over this many batches the dialog says the cost loudly and offers First 50 only (spec 102 §2, §12). */
export const SORT_MANY_BATCHES = 10;

/** The files a scope is about, before anything is asked: whether there is a photo among them decides the second option. */
export function sortScopeFiles(scope: SortScope, target: readonly MaterialItem[], all: readonly MaterialItem[]): MaterialItem[] {
    if (scope === 'selection' || scope === 'batch' || scope === 'rest') return target.filter(i => sortable(i) && !i.hidden);
    return scope === 'frames' ? sortFramesNeedy(all) : sortNeedy(all);
}

/**
 * What `sortNext` is asked for a scope and `what`. The research itself leaves out what a file already has; here
 * only the files that lack nothing of what is asked are not sent, so that the count is true and nothing starts
 * for nothing.
 */
export function sortScopePlan(scope: SortScope, what: readonly SortWhat[], target: readonly MaterialItem[], all: readonly MaterialItem[]):
    { items: MaterialItem[]; scope: 'all' | 'selection'; frames?: SortNextOpts['frames'] } {
    const data = what.includes('data');
    const frames = what.includes('regions');
    const lacking = (i: MaterialItem) => (data && sortDataLacking(i)) || (frames && sortFramesLacking(i));
    switch (scope) {
        // Selected by hand: all of them as selected, unless none lacks anything; frames alone only go to photos without them.
        case 'selection':
            return { items: !data ? target.filter(sortFramesLacking) : target.some(lacking) ? [...target] : [], scope: 'selection' };
        case 'frames': return { items: sortFramesNeedy(all).filter(lacking), scope: 'selection' };
        // What is left of a run goes as it went: the files still without a title or a person, and the photos still without frames.
        case 'rest': {
            const needy = data ? new Set(sortNeedy(target)) : new Set<MaterialItem>();
            return { items: target.filter(i => needy.has(i) || (frames && sortFramesLacking(i))), scope: 'selection' };
        }
        case 'batch': return { items: [...target], scope: 'all', ...(frames ? { frames: data ? 'add' as const : 'only' as const } : {}) };
        default:
            return data ? { items: [...all], scope: 'all' }
                : { items: all.filter(i => sortFramesLacking(i) && (i.noSort || sortWanted(i))), scope: 'all', frames: 'only' };
    }
}

/** One option of what the agent does: chosen, `locked` the last one chosen, `off` not possible here (no photo). */
export interface SortOption { on: boolean; locked: boolean; off?: boolean }

export interface SortDialogState {
    /** What is asked with this scope (always at least one). */
    what: SortWhat[];
    data: SortOption;
    regions: SortOption;
}

/** The two options for a scope: without a photo only details, and the last option on stays on. */
export function sortDialogOptions(chosen: ReadonlySet<SortWhat>, hasPhoto: boolean): SortDialogState {
    const regionsOn = hasPhoto && chosen.has('regions');
    const dataOn = chosen.has('data') || !regionsOn;
    return {
        what: SORT_WHATS.filter(w => w === 'data' ? dataOn : regionsOn),
        data: { on: dataOn, locked: dataOn && !regionsOn },
        regions: { on: regionsOn, locked: regionsOn && !dataOn, ...(hasPhoto ? {} : { off: true }) },
    };
}

export interface SortDialogView {
    /** The number of files sent (the title, the button on). */
    n: number;
    /** Nothing sent and nothing left out: said in place of the previews. */
    nothing: boolean;
    /** The plan's sentence: only with more batches than one. */
    plan: boolean;
    /** The cost's sentence: none (not asked, said loudly already, nothing sent), one task's, a run's. */
    cost: 'one' | 'run' | null;
    /** The cost said loudly (more batches than SORT_MANY_BATCHES). */
    big: boolean;
    /** "For N photos only frames are added": the photos whose details are settled. */
    onlyFrames: number;
    /** "Same next time" is offered: the frames chosen otherwise than they came and than the research's setting says. */
    nextSame: boolean;
}

export function sortDialogView(input: {
    scope: SortScope; options: SortDialogState; files: readonly MaterialItem[]; batches: number;
    /** Files left out with a reason, text files that can be added too. */
    leftOut: number;
    left: SortLeftMap;
    /** The research wants the cost said (`sort.confirm`). */
    asks: boolean;
    /** Frames as they came with the dialog, and by the research's setting. */
    came: boolean; setting: boolean;
    /** The setting can be written from here. */
    canSave: boolean;
}): SortDialogView {
    const n = input.files.length;
    const big = input.asks && input.batches > SORT_MANY_BATCHES;
    const { data, regions } = input.options;
    return {
        n,
        nothing: !n && !input.leftOut,
        plan: input.batches > 1,
        cost: !input.asks || big || !n ? null : input.batches > 1 ? 'run' : 'one',
        big,
        onlyFrames: data.on && regions.on ? sortOnlyFrames(input.files, input.left) : 0,
        nextSame: input.canSave && input.scope !== 'frames' && !regions.off && regions.on !== input.came && regions.on !== input.setting,
    };
}

/** Whether some file of the scope is a photo (only there people and houses are looked for). */
export function sortHasPhoto(files: readonly MaterialItem[]): boolean {
    return files.some(sortIsPhoto);
}
