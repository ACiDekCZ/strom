/**
 * The two directions of a merge of two trees (spec 204 §4): "Swap direction"
 * makes the target the import. What was decided (who is who, whom to add,
 * what applies) belongs to the direction it was decided in: it is put aside
 * with it, never read the other way round, and comes back with it. Kept in
 * the guide's saved place, so Save for later keeps both directions.
 */

import type { FieldConflict, MatchDecision, MergeState, MergeWizardState, PersonMatch } from './types.js';
import type { WizardChoices } from './plan.js';
import type { PartnershipId, PersonId, TreeId } from '../types.js';
import { detectConflicts } from './matching.js';

/** The guide's choices that say something of one direction's people; the rest (mode, scope) goes with both. */
const OF_DIRECTION = ['rules', 'relations', 'variant', 'leftOut', 'leftOutReason', 'placeholders', 'skipLiving', 'groups', 'splitGroups', 'offLinks', 'pickPeople', 'into'] as const;

/** One direction put aside: plain data, saved with the guide's place. */
export interface ParkedDirection {
    source: TreeId;
    target: TreeId;
    decisions: Array<[PersonId, MatchDecision]>;
    /** The offered pairs a decision "same" speaks of (a decision does not name the tree's person itself). */
    pairs: Array<Omit<PersonMatch, 'existingPerson' | 'incomingPerson' | 'conflicts'>>;
    conflicts: Array<[PersonId, FieldConflict[]]>;
    unions: Array<[PartnershipId, NonNullable<ReturnType<NonNullable<MergeState['partnershipResolutions']>['get']>>]>;
    choices: Partial<Pick<WizardChoices, typeof OF_DIRECTION[number]>>;
}

/** The choices without what belongs to one direction. */
export function withoutDirection(c: WizardChoices): WizardChoices {
    const rest = { ...c };
    for (const key of OF_DIRECTION) delete rest[key];
    return rest;
}

/** The parked directions after the one of `state` (`source` → `target`) is put aside too. */
export function parkDirection(state: MergeState, source: TreeId, target: TreeId): ParkedDirection[] {
    const ws = state.wizard;
    const others = (ws?.parked ?? []).filter(p => p.source !== source || p.target !== target);
    const choices: ParkedDirection['choices'] = {};
    for (const key of OF_DIRECTION) {
        const value = ws?.choices[key];
        if (value !== undefined) Object.assign(choices, { [key]: structuredClone(value) });
    }
    const pairs: ParkedDirection['pairs'] = [];
    for (const m of state.matches) {
        if (!state.decisions.has(m.incomingId)) continue;
        const { existingPerson: _e, incomingPerson: _i, conflicts: _c, ...pair } = m;
        pairs.push(structuredClone(pair));
    }
    return [...others, structuredClone({
        source, target, pairs, choices,
        decisions: [...state.decisions],
        conflicts: [...state.conflictResolutions],
        unions: [...(state.partnershipResolutions ?? [])],
    })];
}

/**
 * `next` (a fresh state of `source` → `target`, its guide's place holding the
 * parked directions) with what was decided in this direction before; the
 * comparison to come checks it against the data as they are now
 * (rebaseMergeState). Untouched when nothing was.
 */
export function restoreDirection(next: MergeState, source: TreeId, target: TreeId): void {
    const ws: MergeWizardState | undefined = next.wizard;
    const mine = ws?.parked?.find(p => p.source === source && p.target === target);
    if (!ws || !mine) return;
    const rest = ws.parked!.filter(p => p !== mine);
    if (rest.length) ws.parked = rest; else delete ws.parked;
    ws.choices = { ...ws.choices, ...mine.choices };
    next.decisions = new Map(mine.decisions);
    next.conflictResolutions = new Map(mine.conflicts);
    next.partnershipResolutions = new Map(mine.unions);
    next.matches = mine.pairs.flatMap(pair => {
        const existingPerson = next.existingData.persons[pair.existingId];
        const incomingPerson = next.incomingData.persons[pair.incomingId];
        return existingPerson && incomingPerson
            ? [{ ...pair, existingPerson, incomingPerson, conflicts: detectConflicts(existingPerson, incomingPerson) } as PersonMatch] : [];
    });
}
