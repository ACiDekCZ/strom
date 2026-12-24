/**
 * The words of Process with the agent (199): a research that is told what to do (`material.sort.what`) with
 * `material.save.regions` is spoken to in the new words, an older one keeps the words it always had.
 */

import { strings } from '../strings.js';

export type SortWords = typeof strings.materials.agentSort;
export type BatchWords = typeof strings.batch;

/** `whatOn`: the research takes `what` (caps.sortWhat and caps.saveRegions). */
export function sortWords(whatOn: boolean): SortWords {
    const m = strings.materials;
    return whatOn ? m.agentSort : { ...m.agentSort, ...m.agentSortOlder };
}

export function batchWords(whatOn: boolean): BatchWords {
    const b = strings.batch;
    return whatOn ? b : { ...b, ...b.older };
}
