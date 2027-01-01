/**
 * The check of a tree (validation.ts) shared by all that show it: the Data issues of Tree health, the Table view,
 * the Tree overview, the dialog after an import and the warning before a merge. The open tree is checked once for
 * its state; until the tree changes, everyone reads that result. Any other tree is checked anew for each question,
 * as nobody says when it changed.
 *
 * What the result depends on besides the tree is part of its state here (`stateOf`): the language of the texts, how
 * names show, the images this browser holds and what the research says of the houses. A caller never changes the
 * result: it is the others' too.
 */

import { DataManager } from './data.js';
import { imagesKnown } from './image-meta.js';
import { surnameDisplay, titlesShown } from './person-name.js';
import { runToEnd } from './steps.js';
import { getCurrentLanguage } from './strings.js';
import { StromData } from './types.js';
import { runInParts } from './ui/in-parts.js';
import { houseResearchState, validateTreeData, validateTreeDataSteps, type ValidationResult } from './validation.js';

interface CheckState {
    data: StromData;
    revision: number;
    /** Language, names, images. */
    setting: string;
    /** What the research's houses are read from (compared as it is). */
    houses: unknown;
}

interface Kept<T> extends CheckState { value: T }

let full: Kept<ValidationResult> | null = null;
/** A check going in parts now: who asks meanwhile waits for it. */
let going: Kept<Promise<ValidationResult>> | null = null;

/** What the check of `data` depends on now; null when it is not the open tree (nothing is kept for it). */
function stateOf(data: StromData): CheckState | null {
    if (DataManager.getData() !== data) return null;
    return {
        data, revision: DataManager.getContentRevision(),
        setting: `${getCurrentLanguage()}|${titlesShown()}|${surnameDisplay()}|${imagesKnown()}`,
        houses: houseResearchState(data),
    };
}

const same = (a: CheckState | null, b: CheckState | null): boolean => !!a && !!b
    && a.data === b.data && a.revision === b.revision && a.setting === b.setting && a.houses === b.houses;

/** Keep a full result counted for `state`, when the tree is still in it. */
function keep(state: CheckState | null, value: ValidationResult): void {
    if (state && same(state, stateOf(state.data))) full = { ...state, value };
}

/** validateTreeData(data), for the open tree once per its state. */
export function checkTree(data: StromData): ValidationResult {
    const state = stateOf(data);
    if (full && same(full, state)) return full.value;
    const value = runToEnd(validateTreeDataSteps(data));
    keep(state, value);
    return value;
}

/**
 * The counts of errors and warnings of `data`. The open tree is checked whole (a check without the information
 * takes nearly as long), so what is opened next has its result; another tree only for its errors and warnings.
 */
export function checkTreeCounts(data: StromData): { errors: number; warnings: number } {
    return (stateOf(data) ? checkTree(data) : validateTreeData(data, { summary: true })).stats;
}

/** The check of `data` going in parts now (checkTreeInParts), or null: who is not in a hurry waits for it. */
export function treeCheckGoing(data: StromData): Promise<ValidationResult> | null {
    return going && same(going, stateOf(data)) ? going.value : null;
}

/** checkTree in parts, the page let go between them; the check already going for the same state is waited for. */
export function checkTreeInParts(data: StromData): Promise<ValidationResult> {
    const state = stateOf(data);
    if (full && same(full, state)) return Promise.resolve(full.value);
    if (going && same(going, state)) return going.value;
    const value = runInParts(validateTreeDataSteps(data)).then(result => { keep(state, result); return result; });
    if (!state) return value;
    const mine = { ...state, value };
    going = mine;
    const done = (): void => { if (going === mine) going = null; };
    value.then(done, done);
    return value;
}
