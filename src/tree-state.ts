/**
 * What a tree keeps of the app's own, whatever replaces its data (K077): where
 * the work stands and how the tree opens (the default person and view, the
 * last focus), and a person's own settings. Neither is anything the research
 * has: a version of the research loaded over the tree (by hand or followed
 * live), a merge written into it and a satellite window's edit all keep them.
 *
 * STROM_DATA_FIELDS says of every field of StromData what a research's
 * version does with it, so a new field is never forgotten
 * (src/__tests__/tree-state.test.ts fails on a field it does not name).
 */

import type { Person, PersonId, StromData } from './types.js';
import { LAST_FOCUSED } from './model-values.js';

/** Where the work stands in the tree and how it opens: the app's alone, the research never has them. */
export const TREE_STATE_KEYS = ['lastFocusPersonId', 'lastFocusDepthUp', 'lastFocusDepthDown', 'defaultPersonId', 'defaultView'] as const satisfies readonly (keyof StromData)[];

/** A person's settings of the app's alone (the research never has them): kept over a research's version. */
export const PERSON_STATE_KEYS = ['isLocked'] as const satisfies readonly (keyof Person)[];

/**
 * `into` takes `from`'s tree state as it is (a key `from` lacks is removed
 * from `into`). Changes `into`.
 */
export function copyTreeState(into: StromData, from: StromData): void {
    const target = into as unknown as Record<string, unknown>;
    for (const key of TREE_STATE_KEYS) {
        if (from[key] === undefined) delete target[key];
        else target[key] = from[key];
    }
}

/**
 * A research's version over the tree `previous` (K077): it keeps the tree's
 * state (TREE_STATE_KEYS) and each person's settings (PERSON_STATE_KEYS).
 * `next` must carry the previous ids already (stabilizeIds): a person the
 * version no longer has is no default person or last focus any more (the
 * tree opens on its first person, as after a merge taken back). Returns a
 * new object, or `next` itself when nothing changes; neither input is changed.
 */
export function keepTreeState(next: StromData, previous: StromData): StromData {
    const has = (id: PersonId | undefined): boolean => !!id && !!next.persons?.[id];
    const state: Partial<Pick<StromData, typeof TREE_STATE_KEYS[number]>> = {};
    for (const key of TREE_STATE_KEYS) {
        const value = previous[key];
        if (value !== undefined) (state as Record<string, unknown>)[key] = value;
    }
    if (state.defaultPersonId !== undefined && state.defaultPersonId !== LAST_FOCUSED && !has(state.defaultPersonId)) delete state.defaultPersonId;
    if (state.lastFocusPersonId !== undefined && !has(state.lastFocusPersonId)) delete state.lastFocusPersonId;

    let persons: StromData['persons'] | null = null;
    for (const [id, was] of Object.entries(previous.persons ?? {})) {
        const p = next.persons?.[id as PersonId];
        if (!was || !p) continue;
        let changed: Person | null = null;
        for (const key of PERSON_STATE_KEYS) {
            if (was[key] === undefined || p[key] !== undefined) continue;
            changed ??= { ...p };
            (changed as unknown as Record<string, unknown>)[key] = was[key];
        }
        if (!changed) continue;
        persons ??= { ...next.persons };
        persons[id as PersonId] = changed;
    }

    const same = TREE_STATE_KEYS.every(k => next[k] === state[k]);
    if (same && !persons) return next;
    const out: StromData = { ...next, ...(persons ? { persons } : {}) };
    copyTreeState(out, state as StromData);
    return out;
}

/**
 * What a research's version loaded over the tree does with a field of StromData:
 * - `research`: the version brings it (or the app works it out from what it brings);
 * - `treeOwn`: the tree's own, kept by the load (a `keep…` of src/research-keep.ts or carryOverMedia);
 * - `treeState`: TREE_STATE_KEYS (keepTreeState);
 * - `notKept`: the tree's own, the version replaces it (an open question of K077, kept as it was);
 * - `transient`: never stored.
 */
export type StromDataFieldKind = 'research' | 'treeOwn' | 'treeState' | 'notKept' | 'transient';

export const STROM_DATA_FIELDS: { readonly [K in keyof Required<StromData>]: StromDataFieldKind } = {
    version: 'research',
    persons: 'research',
    partnerships: 'research',
    sources: 'research',
    media: 'research',
    defaultPersonId: 'treeState',
    defaultView: 'treeState',
    places: 'research',
    placeRecords: 'research',
    placeRefs: 'research',
    placeAliases: 'treeOwn',
    placesMissed: 'treeOwn',
    surnameVariants: 'treeOwn',
    surnameRejections: 'treeOwn',
    qualityDismissed: 'treeOwn',
    // The tree check's reports: the research keeps its own (spec 091 D2). Open question of K077.
    healthReports: 'notKept',
    lineageOverrides: 'treeOwn',
    tableViews: 'treeOwn',
    personLists: 'treeOwn',
    personListsDropped: 'treeOwn',
    personListsDeleted: 'treeOwn',
    tableViewsDeleted: 'treeOwn',
    appRecordsIn: 'transient',
    researchAsOf: 'research',
    researchDirections: 'research',
    imports: 'treeOwn',
    // The merge history (spec 134 §0.3). Open question of K077.
    merges: 'notKept',
    houses: 'treeOwn',
    lastFocusPersonId: 'treeState',
    lastFocusDepthUp: 'treeState',
    lastFocusDepthDown: 'treeState',
};
