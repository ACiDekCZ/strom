/**
 * What a tree keeps of the app's own, whatever replaces its data (K077): where
 * the work stands and how the tree opens (the default person and view, the
 * last focus), and a person's and a couple's own settings. None is anything
 * the research has: a version of the research loaded over the tree (by hand or
 * followed live), a merge written into it and a satellite window's edit all
 * keep them. A load keeps the tree's records too (keepTreeRecords): the tree
 * check's reports and the merge history.
 *
 * STROM_DATA_FIELDS says of every field of StromData what a research's
 * version does with it, so a new field is never forgotten
 * (src/__tests__/tree-state.test.ts fails on a field it does not name).
 */

import type { Partnership, PartnershipId, Person, PersonId, StromData } from './types.js';
import { LAST_FOCUSED } from './model-values.js';

/** Where the work stands in the tree and how it opens: the app's alone, the research never has them. */
export const TREE_STATE_KEYS = ['lastFocusPersonId', 'lastFocusDepthUp', 'lastFocusDepthDown', 'defaultPersonId', 'defaultView'] as const satisfies readonly (keyof StromData)[];

/** A person's settings of the app's alone (the research never has them): kept over a research's version. */
export const PERSON_STATE_KEYS = ['isLocked'] as const satisfies readonly (keyof Person)[];

/**
 * A couple's settings of the app's alone: the main relationship ("Primary
 * relationship", shown first of a person's partners; no GEDCOM tag, Milan
 * 15. 12.). Kept over a research's version, never a change to send.
 */
export const PARTNERSHIP_STATE_KEYS = ['isPrimary'] as const satisfies readonly (keyof Partnership)[];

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
 * state (TREE_STATE_KEYS), each person's settings (PERSON_STATE_KEYS) and
 * each couple's (PARTNERSHIP_STATE_KEYS). `next` must carry the previous ids
 * already (stabilizeIds): a person the version no longer has is no default
 * person or last focus any more (the tree opens on its first person, as after
 * a merge taken back); a person or couple it no longer has keeps nothing.
 * Returns a new object, or `next` itself when nothing changes; neither input
 * is changed.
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

    const persons = keepRecordKeys(next.persons, previous.persons, PERSON_STATE_KEYS);
    const partnerships = keepRecordKeys(next.partnerships, previous.partnerships, PARTNERSHIP_STATE_KEYS);

    const same = TREE_STATE_KEYS.every(k => next[k] === state[k]);
    if (same && !persons && !partnerships) return next;
    const out: StromData = { ...next, ...(persons ? { persons } : {}), ...(partnerships ? { partnerships } : {}) };
    copyTreeState(out, state as StromData);
    return out;
}

/**
 * `next`'s records with the `keys` their previous selves had and they lack
 * (a record `next` no longer has keeps nothing); null when none changes.
 */
function keepRecordKeys<T extends object, Id extends string>(next: Record<Id, T> | undefined, previous: Record<Id, T> | undefined,
    keys: readonly (keyof T)[]): Record<Id, T> | null {
    let out: Record<Id, T> | null = null;
    for (const [id, was] of Object.entries(previous ?? {}) as [Id, T][]) {
        const now = next?.[id];
        if (!was || !now) continue;
        let changed: T | null = null;
        for (const key of keys) {
            if (was[key] === undefined || now[key] !== undefined) continue;
            changed ??= { ...now };
            changed[key] = was[key];
        }
        if (!changed) continue;
        out ??= { ...next } as Record<Id, T>;
        out[id] = changed;
    }
    return out;
}

/**
 * The tree's records a research's version over the tree `previous` keeps
 * (K077): the tree check's reports (the research never has them), and the
 * merge history, each merge marked `loadedOver` (`at`): the version replaced
 * what it brought, so it is undone no more and waits for no send
 * (src/merge/research-hold.ts), but the history still tells it. Returns a
 * new object, or `next` itself when nothing changes; neither input is changed.
 */
export function keepTreeRecords(next: StromData, previous: StromData, at: string): StromData {
    const reports = !next.healthReports && previous.healthReports ? previous.healthReports : null;
    const merges = !next.merges?.length && previous.merges?.length
        ? previous.merges.map(r => r.loadedOver ? r : { ...r, loadedOver: at }) : null;
    if (!reports && !merges) return next;
    return { ...next, ...(reports ? { healthReports: reports } : {}), ...(merges ? { merges } : {}) };
}

/**
 * What a research's version loaded over the tree does with a field of StromData:
 * - `research`: the version brings it (or the app works it out from what it brings);
 * - `treeOwn`: the tree's own, kept by the load (a `keep…` of src/research-keep.ts, carryOverMedia or keepTreeRecords);
 * - `treeState`: TREE_STATE_KEYS (keepTreeState);
 * - `transient`: never stored.
 */
export type StromDataFieldKind = 'research' | 'treeOwn' | 'treeState' | 'transient';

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
    // The tree check's reports (keepTreeRecords, Milan 15. 12.).
    healthReports: 'treeOwn',
    lineageOverrides: 'treeOwn',
    lineNamesKnown: 'treeOwn',
    tableViews: 'treeOwn',
    personLists: 'treeOwn',
    personListsDropped: 'treeOwn',
    personListsDeleted: 'treeOwn',
    tableViewsDeleted: 'treeOwn',
    appRecordsIn: 'transient',
    researchAsOf: 'research',
    researchDirections: 'research',
    imports: 'treeOwn',
    // The merge history (spec 134 §0.3): kept for the history only (keepTreeRecords, Milan 15. 12.).
    merges: 'treeOwn',
    houses: 'treeOwn',
    lastFocusPersonId: 'treeState',
    lastFocusDepthUp: 'treeState',
    lastFocusDepthDown: 'treeState',
};
