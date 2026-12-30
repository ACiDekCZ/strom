/**
 * What a version of the research keeps of the tree it is loaded over, before
 * its ids are matched to the tree's (stabilizeIds): one chain for every load
 * (by hand, followed live, the research's version as a decision of a
 * conflict shows it), so a new kind of the tree's own record is kept by all
 * of them. What is kept after the ids are matched (the tree's images, its
 * decisions, its state: src/tree-state.ts) is carryOverMedia's.
 */

import type { StromData } from './types.js';
import { keepHouses } from './houses.js';
import { keepImports } from './import-origin.js';
import { keepSourceNotes } from './source-note-keep.js';
import { keepTableViews } from './table-views-data.js';
import {
    keepContacts, keepEventShares, keepLineageOverrides, keepMarriageOrder, keepMarriedSurname, keepNameFormKinds,
    keepSurnameVariants, keepTitles, personsPrevToNext,
} from './research-link.js';

/**
 * `next` (a version of the research, its own ids) with what the tree
 * `previous` has of its own and the version lacks: titles (T07, B18-1; `hasTitles`:
 * researchHasTitles), the surname after marriage, the order of marriages,
 * the surname groups, the lineage corrections, the imports, the saved views,
 * the shared events, the contacts, the houses and the kinds of name forms.
 * `features`: the research's. `notesBase`: the research's version the tree
 * builds on while a source's note may be edited here and not sent (UI
 * researchNotesBase); such a note is kept (keepSourceNotes). Neither input is
 * changed.
 */
export function keepTreeOwn(next: StromData, previous: StromData, features: readonly string[] | null | undefined, hasTitles: boolean,
    notesBase?: StromData | null): StromData {
    let data = keepTitles(next, previous, features, hasTitles);
    data = keepMarriedSurname(data, previous, features);
    data = keepMarriageOrder(data, previous, features);
    data = keepSurnameVariants(data, previous);
    data = keepLineageOverrides(data, previous);
    data = keepImports(data, previous, features);
    data = keepTableViews(data, previous);
    data = keepEventShares(data, previous, features);
    data = keepContacts(data, previous, features);
    data = keepHouses(data, previous, () => personsPrevToNext(data, previous));
    return keepSourceNotes(keepNameFormKinds(data, previous), previous, notesBase);
}
