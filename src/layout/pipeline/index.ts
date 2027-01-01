/**
 * Layout Pipeline - Main Orchestrator
 *
 * Combines all 8 pipeline steps into a single layout computation.
 *
 * Pipeline:
 * 1. selectSubgraph()     → GraphSelection
 * 2. buildLayoutModel()   → LayoutModel
 * 3. assignGenerations()  → GenerationalModel
 * 4. measureSubtrees()    → MeasuredModel
 * 5. placeX()             → PlacedModel
 * 6. applyConstraints()   → ConstrainedModel
 * 7. routeEdges()         → RoutedModel
 * 8. emitLayoutResult()   → LayoutResult
 */

// Re-export types
export * from './types.js';
export * from './debug-types.js';

// Re-export individual steps
export { selectSubgraph, expandSelectionForDisplay, expandChildrenInSelection, foldAncestorsInSelection, extendAncestorDepth, partnerIdsShownInPlace, showPartnersInSelection, showPartnerUnionsInSelection } from './1-select-subgraph.js';
export { buildLayoutModel, getChildUnions } from './2-build-model.js';
export { assignGenerations, validateGenerations } from './3-assign-generations.js';
export { measureSubtrees, getTotalWidth } from './4-measure.js';
export { placeX } from './5-place-x.js';
export { applyConstraints, getBlockCardExtent } from './6-constraints.js';
export { routeEdges, detectStaircaseEdges, validateNoStaircaseEdges, type StaircaseViolation } from './7-route-edges.js';
export { emitLayoutResult } from './8-emit-result.js';
export { validateLayout } from './validation.js';
export { computeDebugValidation } from './debug-validation.js';
export { computeDebugGeometry } from './debug-geometry.js';
export { buildViewLayer, flagViewLayer, type ViewLayer } from './view-layer.js';
export { planShownChildrenFolding, planShownChildrenFoldingSteps, type ShownChildrenFolding } from './shown-children-folding.js';

import { PersonId, PartnershipId, StromData } from '../../types.js';
import {
    PipelineInput,
    LayoutResult,
    LayoutRequest,
    LayoutEngine,
    DisplayPolicy,
    DEFAULT_DISPLAY_POLICY,
    GraphSelection
} from './types.js';

import {
    DebugOptions,
    DebugStep,
    DebugSnapshot,
    DebugPipelineResult,
    DEBUG_STEP_NAMES
} from './debug-types.js';

import { selectSubgraph, expandSelectionForDisplay, expandChildrenInSelection, foldAncestorsInSelection, extendAncestorDepth, showPartnersInSelection, showPartnerUnionsInSelection } from './1-select-subgraph.js';
import { buildLayoutModel } from './2-build-model.js';
import { assignGenerations } from './3-assign-generations.js';
import { measureSubtrees } from './4-measure.js';
import { placeX } from './5-place-x.js';
import { applyConstraints } from './6-constraints.js';
import { LARGE_TREE_CARDS } from './pack-large.js';
export { LARGE_TREE_CARDS };
import { routeEdges, routeEdgesSteps } from './7-route-edges.js';
import { emitLayoutResult } from './8-emit-result.js';
import { validateLayout } from './validation.js';
import { yearOf } from '../../dates.js';
import { runToEnd } from '../../steps.js';
import { computeDebugValidation } from './debug-validation.js';
import { computeDebugGeometry } from './debug-geometry.js';
import { foldPlaceholderFamilies, hidePlaceholders } from './placeholders.js';
import { buildViewLayer, flagViewLayer } from './view-layer.js';
import { FilterGroup, FilterOrder, keptPersons, mergeGroups, nextRepresentative, restrictSelection } from './person-filter.js';

/**
 * Find persons with multiple partnerships for auto-expansion.
 *
 * Expansion scope (direct line + their partners at every generation):
 * - Gen -1: biological parents of focus person + parents' partners
 * - Gen  0: focus person + their partners + siblings + siblings' partners
 * - Gen 1+: descendants of all gen-0 members + descendants' partners
 * - Gen <= -2: all direct-line ancestors of scope members + their partners
 *
 * All persons in scope who have multiple partnerships get auto-expanded.
 */
export function findAutoExpandPersonIds(
    data: StromData,
    focusPersonId: PersonId,
    selection: GraphSelection
): Set<PersonId> {
    const expandScope = new Set<PersonId>();

    const focusPerson = data.persons[focusPersonId];
    if (!focusPerson) return new Set();

    // Gen 0: focus person
    expandScope.add(focusPersonId);

    // Gen 0: partners of focus person
    for (const pid of focusPerson.partnerships) {
        if (!selection.partnerships.has(pid)) continue;
        const p = data.partnerships[pid];
        if (!p) continue;
        const partnerId = p.person1Id === focusPersonId ? p.person2Id : p.person1Id;
        if (selection.persons.has(partnerId)) {
            expandScope.add(partnerId);
        }
    }

    // Gen 0: siblings of focus person (children of focus's parents)
    // and their partners
    for (const parentId of focusPerson.parentIds) {
        const parent = data.persons[parentId];
        if (!parent) continue;
        for (const ppid of parent.partnerships) {
            if (!selection.partnerships.has(ppid)) continue;
            const pp = data.partnerships[ppid];
            if (!pp) continue;
            for (const siblingId of pp.childIds) {
                if (!selection.persons.has(siblingId)) continue;
                expandScope.add(siblingId);
                // Partners of sibling
                const sibling = data.persons[siblingId];
                if (!sibling) continue;
                for (const spid of sibling.partnerships) {
                    if (!selection.partnerships.has(spid)) continue;
                    const sp = data.partnerships[spid];
                    if (!sp) continue;
                    const sibPartnerId = sp.person1Id === siblingId ? sp.person2Id : sp.person1Id;
                    if (selection.persons.has(sibPartnerId)) {
                        expandScope.add(sibPartnerId);
                    }
                }
            }
        }
    }

    // Gen -1: parents + parents' partners + parents' siblings + their partners
    // (same "family cluster" logic as gen 0)
    for (const parentId of focusPerson.parentIds) {
        if (!selection.persons.has(parentId)) continue;
        expandScope.add(parentId);
        const parent = data.persons[parentId];
        if (!parent) continue;
        // Partners of parent
        for (const ppid of parent.partnerships) {
            if (!selection.partnerships.has(ppid)) continue;
            const pp = data.partnerships[ppid];
            if (!pp) continue;
            const parentPartnerId = pp.person1Id === parentId ? pp.person2Id : pp.person1Id;
            if (selection.persons.has(parentPartnerId)) {
                expandScope.add(parentPartnerId);
            }
        }
        // Siblings of parent (children of grandparents) + their partners
        for (const gpId of parent.parentIds) {
            const gp = data.persons[gpId];
            if (!gp) continue;
            for (const gpPid of gp.partnerships) {
                if (!selection.partnerships.has(gpPid)) continue;
                const gpP = data.partnerships[gpPid];
                if (!gpP) continue;
                for (const auntUncleId of gpP.childIds) {
                    if (!selection.persons.has(auntUncleId)) continue;
                    expandScope.add(auntUncleId);
                    const auntUncle = data.persons[auntUncleId];
                    if (!auntUncle) continue;
                    for (const auPid of auntUncle.partnerships) {
                        if (!selection.partnerships.has(auPid)) continue;
                        const auP = data.partnerships[auPid];
                        if (!auP) continue;
                        const auPartnerId = auP.person1Id === auntUncleId ? auP.person2Id : auP.person1Id;
                        if (selection.persons.has(auPartnerId)) {
                            expandScope.add(auPartnerId);
                        }
                    }
                }
            }
        }
    }

    // Gen >= 1: biological descendants of ALL gen-0 family members (BFS)
    // Parents (gen -1) are excluded from descendant seeding
    const parentIds = new Set(focusPerson.parentIds);
    const queue: PersonId[] = [];
    for (const gen0Id of expandScope) {
        if (parentIds.has(gen0Id)) continue;
        const person = data.persons[gen0Id];
        if (!person) continue;
        for (const pid of person.partnerships) {
            if (!selection.partnerships.has(pid)) continue;
            const p = data.partnerships[pid];
            if (!p) continue;
            for (const childId of p.childIds) {
                if (selection.persons.has(childId) && !expandScope.has(childId)) {
                    queue.push(childId);
                }
            }
        }
    }

    while (queue.length > 0) {
        const childId = queue.shift()!;
        if (expandScope.has(childId)) continue;
        expandScope.add(childId);
        const child = data.persons[childId];
        if (!child) continue;
        for (const pid of child.partnerships) {
            if (!selection.partnerships.has(pid)) continue;
            const p = data.partnerships[pid];
            if (!p) continue;
            // Add partner of descendant to scope
            const partnerId = p.person1Id === childId ? p.person2Id : p.person1Id;
            if (partnerId && selection.persons.has(partnerId) && !expandScope.has(partnerId)) {
                expandScope.add(partnerId);
            }
            for (const gcId of p.childIds) {
                if (selection.persons.has(gcId) && !expandScope.has(gcId)) {
                    queue.push(gcId);
                }
            }
        }
    }

    // Filter to persons with multiple partnerships (in data, not selection —
    // expandSelectionForDisplay will add missing partnerships later)
    const result = new Set<PersonId>();
    for (const personId of expandScope) {
        const person = data.persons[personId];
        if (!person || person.partnerships.length <= 1) continue;
        result.add(personId);
    }

    return result;
}

/**
 * Find DIRECT-LINE ancestors beyond gen -1 whose extra spouses should render
 * inline next to them as APPENDAGE cards (partner + partnership only — the
 * extra union's children are NOT pulled into the selection).
 *
 * Walks parentIds up from the focus person and the focus's partners.
 * Deliberately NOT seeded from in-laws or siblings' spouses — their ancestor
 * chains would need to span children anchored above unrelated gen-0
 * families, producing tree-wide buses.
 *
 * A deep ancestor qualifies only when at most ONE of their partnerships has
 * children in the selection: the extra spouses are then childless appendage
 * cards with no structural impact. Ancestors with several child-bearing
 * unions in the selection keep the standard rendering — their gen -1
 * children carry whole sibling-family branches that the chain layout cannot
 * claim (they anchor above other families).
 */
export function findAppendageAncestorIds(
    data: StromData,
    focusPersonId: PersonId,
    selection: GraphSelection
): Set<PersonId> {
    const result = new Set<PersonId>();

    const focusPerson = data.persons[focusPersonId];
    if (!focusPerson) return result;

    const hasAtMostOneFertileUnion = (personId: PersonId): boolean => {
        const person = data.persons[personId];
        if (!person) return false;
        let fertile = 0;
        for (const pid of person.partnerships) {
            const p = data.partnerships[pid];
            if (!p) continue;
            if (p.childIds.some(cid => selection.persons.has(cid))) fertile++;
        }
        return fertile <= 1;
    };

    const upQueue: PersonId[] = [focusPersonId];
    for (const pid of focusPerson.partnerships) {
        const p = data.partnerships[pid];
        if (!p) continue;
        const partnerId = p.person1Id === focusPersonId ? p.person2Id : p.person1Id;
        if (partnerId && selection.persons.has(partnerId)) upQueue.push(partnerId);
    }

    const upVisited = new Set<PersonId>(upQueue);
    while (upQueue.length > 0) {
        const currentId = upQueue.pop()!;
        const current = data.persons[currentId];
        if (!current) continue;
        for (const ancestorId of current.parentIds) {
            if (upVisited.has(ancestorId)) continue;
            upVisited.add(ancestorId);
            if (!selection.persons.has(ancestorId)) continue;
            upQueue.push(ancestorId);
            const ancestor = data.persons[ancestorId];
            if (!ancestor) continue;
            if (ancestor.partnerships.length > 1 && hasAtMostOneFertileUnion(ancestorId)) {
                result.add(ancestorId);
            }
            // Partners of the ancestor with their own extra partnerships
            for (const apid of ancestor.partnerships) {
                if (!selection.partnerships.has(apid)) continue;
                const ap = data.partnerships[apid];
                if (!ap) continue;
                const aPartnerId = ap.person1Id === ancestorId ? ap.person2Id : ap.person1Id;
                if (!aPartnerId || !selection.persons.has(aPartnerId)) continue;
                const aPartner = data.persons[aPartnerId];
                if (aPartner && aPartner.partnerships.length > 1
                    && hasAtMostOneFertileUnion(aPartnerId)) {
                    result.add(aPartnerId);
                }
            }
        }
    }

    return result;
}

/**
 * Focus person + everyone descended from them by blood (BFS over childIds).
 */
export function collectBloodDescendants(data: StromData, focusPersonId: PersonId): Set<PersonId> {
    const blood = new Set<PersonId>([focusPersonId]);
    const queue: PersonId[] = [focusPersonId];
    while (queue.length > 0) {
        const person = data.persons[queue.shift()!];
        if (!person) continue;
        for (const childId of person.childIds) {
            if (!blood.has(childId)) {
                blood.add(childId);
                queue.push(childId);
            }
        }
    }
    return blood;
}

/**
 * Blood relatives of a person: the up-closure through parentIds (the person
 * plus every ancestor), THEN the down-closure of that whole set through
 * childIds (every descendant of every ancestor — so siblings, uncles/aunts,
 * cousins, and the person's own descendants).
 *
 * The two phases are deliberate and must not be collapsed into one BFS over
 * parent+child edges together: a combined traversal leaks into the in-law's
 * family through a shared child (from a child you step up to the OTHER,
 * non-ancestor parent and then out to their blood). Going up first, then only
 * down, never walks a child back up to a non-ancestor parent.
 */
export function collectBloodRelatives(data: StromData, personId: PersonId): Set<PersonId> {
    // Phase 1: up-closure through parentIds (person + all ancestors).
    const ancestors = new Set<PersonId>([personId]);
    const upQueue: PersonId[] = [personId];
    while (upQueue.length > 0) {
        const person = data.persons[upQueue.shift()!];
        if (!person) continue;
        for (const parentId of person.parentIds) {
            if (!ancestors.has(parentId)) {
                ancestors.add(parentId);
                upQueue.push(parentId);
            }
        }
    }
    // Phase 2: down-closure of the ancestor set through childIds.
    const blood = new Set<PersonId>(ancestors);
    const downQueue: PersonId[] = [...ancestors];
    while (downQueue.length > 0) {
        const person = data.persons[downQueue.shift()!];
        if (!person) continue;
        for (const childId of person.childIds) {
            if (!blood.has(childId)) {
                blood.add(childId);
                downQueue.push(childId);
            }
        }
    }
    return blood;
}

/**
 * Show the children of the given persons in place (the card's "children"
 * tab, PipelineInput.expandChildrenOf), after the display expansion has
 * pulled in everyone it adds. A person who now stands in more than one
 * union is laid out as a partner chain (each union's children under
 * that union), as the expanded mode does: the standard mode draws one union
 * per person and would leave the others' children out. The children come
 * with their partners (expandChildrenInSelection): the standard mode brings
 * one of them, as it draws any relative (the partner of the union whose
 * children are in view, else the first marriage), the expanded mode all.
 */
function withChildrenShown(
    data: StromData,
    selection: GraphSelection,
    policy: DisplayPolicy,
    personIds: readonly PersonId[] | undefined,
    unions: readonly PartnershipId[] | undefined,
    drawnBefore: () => ReadonlySet<PersonId> = () => new Set()
): DisplayPolicy {
    if (!personIds?.length && !unions?.length) return policy;
    const before = new Set(selection.persons);
    const allPartners = policy.autoExpand !== false;
    // The marriages with children a "▸ ∞" shows (PipelineInput.showPartnerUnions) come as children shown
    const owners = expandChildrenInSelection(data, selection, personIds ?? [], allPartners, unions ?? []);
    // With every partner drawn (the expanded mode) a child the step brought
    // with partners of several unions stands in a chain with all of them
    const brought = allPartners ? [...selection.persons].filter(id => !before.has(id)) : [];
    const chained = [...new Set([...(personIds ?? []), ...owners, ...brought])].filter(id => selection.persons.has(id)
        && (data.persons[id]?.partnerships ?? []).filter(pid => selection.partnerships.has(pid)).length > 1);
    if (chained.length === 0) return policy;
    // A person chained only for marriages a "▸ ∞" picked takes only those
    const limited = limitChains(data, policy, chained.filter(id => owners.includes(id)
        && !personIds?.includes(id) && !brought.includes(id)), unions ?? [], drawnBefore);
    const expanded = new Set(policy.expandedPersonIds ?? []);
    for (const id of chained) expanded.add(id);
    const appendage = policy.appendagePersonIds && new Set([...policy.appendagePersonIds].filter(id => !expanded.has(id)));
    return {
        ...policy, mode: 'expanded', expandedPersonIds: expanded,
        ...(appendage ? { appendagePersonIds: appendage } : {}),
        ...(limited ? { chainPartnershipsOf: limited } : {}),
    };
}

/**
 * Chains that only things shown in place made (the children tab, the
 * "▸ ∞" pill) keep the compact partner order (DisplayPolicy
 * compactChainPersonIds): their partners join on the side away from the
 * partner drawn before, so the cards drawn before stay where they were.
 */
function withInPlaceChainsCompact(before: DisplayPolicy, after: DisplayPolicy): DisplayPolicy {
    if (after === before) return after;
    const chainedBefore = new Set([...before.expandedPersonIds ?? [], ...before.appendagePersonIds ?? []]);
    const compact = new Set<PersonId>();
    for (const id of [...after.expandedPersonIds ?? [], ...after.appendagePersonIds ?? []]) {
        if (!chainedBefore.has(id)) compact.add(id);
    }
    for (const id of after.chainPartnershipsOf?.keys() ?? []) compact.add(id);
    return compact.size > 0 ? { ...after, compactChainPersonIds: compact } : after;
}

/**
 * The chains limited to the marriages a "▸ ∞" picked (PipelineInput
 * showPartnerUnions, DisplayPolicy.chainPartnershipsOf): each of `owners`
 * not chained before (or chained before only so) takes only its listed
 * unions and the ones whose partner the view draws without them
 * (`drawnBefore`, the same input without showPartnerUnions). The standard
 * mode leaves a person's other unions undrawn even when the selection holds
 * them (a focus's other marriages, a partner's other spouse), and a chain
 * would draw them all: a click on one name brings that marriage alone.
 * Undefined when nothing is limited (the policy keeps no map).
 */
function limitChains(
    data: StromData,
    policy: DisplayPolicy,
    owners: readonly PersonId[],
    unions: readonly PartnershipId[],
    drawnBefore: () => ReadonlySet<PersonId>
): Map<PersonId, Set<PartnershipId>> | undefined {
    const limited = new Map(policy.chainPartnershipsOf ?? []);
    for (const id of owners) {
        const chainedBefore = policy.expandedPersonIds?.has(id) || policy.appendagePersonIds?.has(id);
        if (chainedBefore && !policy.chainPartnershipsOf?.has(id)) continue;
        const allowed = new Set(policy.chainPartnershipsOf?.get(id) ?? []);
        for (const pid of data.persons[id]?.partnerships ?? []) {
            const u = data.partnerships[pid];
            if (!u) continue;
            const partnerId = u.person1Id === id ? u.person2Id : u.person1Id;
            if (unions.includes(pid) || drawnBefore().has(partnerId)) allowed.add(pid);
        }
        limited.set(id, allowed);
    }
    return limited.size > 0 ? limited : undefined;
}

/**
 * Show the other partners of the given persons in place (the "▸ ∞" pill,
 * PipelineInput.showPartnersOf), after the display expansion and the
 * children shown. A person who now stands in more than one union is laid
 * out as a partner chain (the extra partner on the side away from the
 * partner drawn already, the way the expanded mode draws extra marriages
 * and a deep ancestor's appendage spouses).
 */
function withPartnersShown(
    data: StromData,
    selection: GraphSelection,
    policy: DisplayPolicy,
    personIds: readonly PersonId[] | undefined,
    unions: readonly PartnershipId[] | undefined,
    drawnBefore: () => ReadonlySet<PersonId> = () => new Set()
): DisplayPolicy {
    if (!personIds?.length && !unions?.length) return policy;
    const shownOf = personIds?.length ? showPartnersInSelection(data, selection, personIds) : [];
    // The marriages a "▸ ∞" shows one by one (PipelineInput.showPartnerUnions)
    const unionOwners = unions?.length ? showPartnerUnionsInSelection(data, selection, unions) : [];
    const chained = [...new Set([...shownOf, ...unionOwners])];
    if (chained.length === 0) return policy;
    const limited = limitChains(data, policy, unionOwners.filter(id => !shownOf.includes(id) && !personIds?.includes(id)), unions ?? [], drawnBefore);
    // Chained after every chain person before: merged chains are kept by
    // their first person (mergeOverlappingChains), whose generation the
    // chain's unions take, and a partner shown on an appendage spouse of a
    // deep ancestor has no generation of its own (the ancestor has).
    const appendage = new Set(policy.appendagePersonIds ?? []);
    for (const id of chained) if (!policy.expandedPersonIds?.has(id)) appendage.add(id);
    return { ...policy, mode: 'expanded', appendagePersonIds: appendage, ...(limited ? { chainPartnershipsOf: limited } : {}) };
}

/**
 * The drawn persons of the line whose parents are out of view only because
 * of the ancestor depth (LayoutResult.ancestorDepthEdge): reached at the
 * depth with parents beyond it, no parent drawn (a parent drawn another way,
 * or folded for children shown, is not the depth's doing), and a parent the
 * view would draw (not only "?" stand-ins). In selection order.
 */
function ancestorDepthEdge(data: StromData, selection: GraphSelection, result: LayoutResult): PersonId[] {
    const out: PersonId[] = [];
    for (const id of selection.ancestorLimitPersons ?? []) {
        if (!result.positions.has(id)) continue;
        const parents = data.persons[id]?.parentIds ?? [];
        if (parents.some(p => selection.persons.has(p) || result.positions.has(p))) continue;
        if (!parents.some(p => data.persons[p] && !data.persons[p].isPlaceholder)) continue;
        out.push(id);
    }
    return out;
}

/**
 * Drawn persons whose parents are laid out but none of them drawn
 * (LayoutResult.parentsNotBuilt): the parents' union is in the layout model
 * (selected, within the depth) with a parent the view would draw (not an
 * empty "?" stand-in), but got no block — the person's branch was built as
 * a family's descendants (a pedigree collapse; step 4, parentsWithoutBlock).
 */
function parentsNotBuilt(data: StromData, withoutBlock: readonly PersonId[] | undefined, result: LayoutResult, hidden: ReadonlySet<PersonId>): PersonId[] {
    const out: PersonId[] = [];
    for (const id of withoutBlock ?? []) {
        if (!result.positions.has(id)) continue;
        const parents = data.persons[id]?.parentIds ?? [];
        if (parents.length === 0 || parents.some(p => result.positions.has(p))) continue;
        if (!parents.some(p => !hidden.has(p) && data.persons[p] && !data.persons[p].isPlaceholder)) continue;
        out.push(id);
    }
    return out;
}

/**
 * The persons the view draws without its parents shown beyond the depth
 * (the same input without extraDepthFor): the ones extendAncestorDepth
 * keeps when it leaves the shown parents' other children out.
 */
function drawnWithoutExtraDepth(input: PipelineInput): ReadonlySet<PersonId> {
    const { extraDepthFor: _extra, ...without } = input;
    return new Set(runLayoutPipeline(without).positions.keys());
}

/**
 * The persons the view draws without the marriages a "▸ ∞" picked (the
 * same input without showPartnerUnions), worked out once and only when a
 * chain is limited to them (limitChains).
 */
function drawnWithoutPartnerUnions(input: PipelineInput): () => ReadonlySet<PersonId> {
    let drawn: ReadonlySet<PersonId> | undefined;
    return () => {
        if (!drawn) {
            const { showPartnerUnions: _unions, ...without } = input;
            drawn = new Set(runLayoutPipeline(without).positions.keys());
        }
        return drawn;
    };
}

/**
 * Run the complete layout pipeline.
 *
 * The chronological partner order (DisplayPolicy.partnerOrder, T13) is kept
 * only where it costs no line: when step 7 left a line out of a layout whose
 * partner chains stand in that order, the tree is laid out once more in the
 * compact order, and the layout with fewer lines left out wins (the
 * chronological one on a tie). A chain whose half-siblings marry into the
 * other half of the pedigree can knot that way (edge-children-elsewhere,
 * etalon-half-sisters).
 */
export function runLayoutPipeline(input: PipelineInput): LayoutResult {
    return runToEnd(runLayoutPipelineSteps(input));
}

/** runLayoutPipeline in steps (src/steps.ts): a large tree's page is let go between them. */
export function* runLayoutPipelineSteps(input: PipelineInput): Generator<void, LayoutResult, void> {
    return yield* input.personFilter ? layoutWithPersonFilter(input) : runWithPartnerOrder(input);
}

/** One layout, again with the compact partner order when that leaves fewer lines out. `keep`: see selectStage. */
function* runWithPartnerOrder(input: PipelineInput, keep?: ReadonlySet<PersonId>): Generator<void, LayoutResult, void> {
    const result = yield* runLayoutPipelineOnce(input, keep);
    const omitted = result.omittedEdges?.length ?? 0;
    // A large tree is laid out once: the second order would cost as much again
    if (omitted === 0 || result.positions.size > LARGE_TREE_CARDS || ![...result.partnerChains?.values() ?? []].some(c => c.chronologicalOrderUsed)) return result;
    const policy = input.displayPolicy ?? DEFAULT_DISPLAY_POLICY;
    const compact = yield* runLayoutPipelineOnce({ ...input, displayPolicy: { ...policy, partnerOrder: 'compact' } }, keep);
    return (compact.omittedEdges?.length ?? 0) < omitted ? compact : result;
}

/** The input without its person filter (the whole view). */
function withoutPersonFilter(input: PipelineInput): PipelineInput {
    const { personFilter: _filter, filterReach: _reach, ...rest } = input;
    return rest;
}

/**
 * The whole view the person filter applies to: the input without the
 * filter, the paths of PipelineInput.filterReach shown in place with the
 * input's own expansions (never twice).
 */
function filterBase(input: PipelineInput): PipelineInput {
    const base = withoutPersonFilter(input);
    const reach = input.filterReach;
    if (!reach) return base;
    const join = (own: readonly PersonId[] | undefined, more: readonly PersonId[]): PersonId[] | undefined => {
        const all = [...own ?? []];
        for (const id of more) if (!all.includes(id)) all.push(id);
        return all.length > 0 ? all : undefined;
    };
    const expandChildrenOf = join(base.expandChildrenOf, reach.expandChildrenOf);
    const extraDepthFor = join(base.extraDepthFor, reach.extraDepthFor);
    return {
        ...base,
        ...(expandChildrenOf ? { expandChildrenOf } : {}),
        ...(extraDepthFor ? { extraDepthFor } : {}),
    };
}

/**
 * The persons of PipelineInput.filterReach's `loose` the filter keeps and the
 * whole view does not draw, each with a place in its order: the row whose
 * kept persons have the median year of birth nearest the person's (no year,
 * or no row with years: the focus's row), right of everyone (x +∞), so the
 * loop of groups lays each out in a group of its own and mergeGroups puts it
 * right of the focus's group.
 */
function looseOrder(input: PipelineInput, order: ReadonlyMap<PersonId, FilterOrder>, keep: ReadonlySet<PersonId>): Map<PersonId, FilterOrder> {
    const out = new Map<PersonId, FilterOrder>();
    const loose = input.filterReach?.loose ?? [];
    const filter = input.personFilter;
    if (loose.length === 0 || !filter) return out;
    const data = input.data;
    const yearOfBirth = (id: PersonId): number | null => {
        const p = data.persons[id];
        return p && !p.isPlaceholder ? yearOf(p.birthDate) : null;
    };
    // The kept persons' years by row, and each row's median
    const years = new Map<number, number[]>();
    for (const id of keep) {
        const at = order.get(id), y = yearOfBirth(id);
        if (!at || y === null) continue;
        const list = years.get(at.gen);
        if (list) list.push(y); else years.set(at.gen, [y]);
    }
    const medians: { gen: number; year: number }[] = [];
    for (const [gen, list] of years) {
        list.sort((a, b) => a - b);
        const mid = list.length >> 1;
        medians.push({ gen, year: list.length % 2 === 1 ? list[mid] : (list[mid - 1] + list[mid]) / 2 });
    }
    const focusGen = order.get(input.focusPersonId)?.gen ?? 0;
    for (const id of loose) {
        if (order.has(id) || !filter.has(id) || !data.persons[id] || data.persons[id].isPlaceholder) continue;
        const y = yearOfBirth(id);
        let gen = focusGen;
        if (y !== null && medians.length > 0) {
            // Nearest median; on a tie the row nearer the focus, then the upper one
            let best = medians[0];
            for (const m of medians) {
                const d = Math.abs(m.year - y), bd = Math.abs(best.year - y);
                if (d < bd || (d === bd && (Math.abs(m.gen - focusGen) < Math.abs(best.gen - focusGen)
                    || (Math.abs(m.gen - focusGen) === Math.abs(best.gen - focusGen) && m.gen < best.gen)))) best = m;
            }
            gen = best.gen;
        }
        out.set(id, { gen, x: Infinity });
    }
    return out;
}

/**
 * The persons the whole view draws with their generation and their X after
 * step 5 (the order of a row: later steps shift blocks, never reorder them).
 */
function drawnOrder(input: PipelineInput): Map<PersonId, FilterOrder> {
    const out = new Map<PersonId, FilterOrder>();
    const stage = selectStage(input);
    if (!stage) return out;
    const { data, selection, effectivePolicy, hiddenPersonIds } = stage;
    const model = buildLayoutModel({ data, selection, focusPersonId: input.focusPersonId, displayPolicy: effectivePolicy });
    if (hiddenPersonIds.size > 0) model.hiddenPersonIds = hiddenPersonIds;
    const genModel = assignGenerations({ model, focusPersonId: input.focusPersonId });
    const measured = measureSubtrees({ genModel, config: input.config, focusPersonId: input.focusPersonId, expandChildrenOf: input.expandChildrenOf, parentsInPlaceFor: input.extraDepthFor });
    const { personX } = placeX({ measured, config: input.config });
    for (const id of model.persons.keys()) {
        const x = personX.get(id), gen = genModel.personGen.get(id);
        if (hiddenPersonIds.has(id) || x === undefined || gen === undefined) continue;
        out.set(id, { gen, x });
    }
    return out;
}

/**
 * The layout of PipelineInput.personFilter (src/layout/pipeline/person-filter.ts):
 * the whole view's persons of the filter (the focus always) laid out anew,
 * the focus's group first, then a group around each kept person no group
 * reached yet, side by side in the rows of their generations.
 */
function* layoutWithPersonFilter(input: PipelineInput): Generator<void, LayoutResult, void> {
    const base = filterBase(input);
    const order = drawnOrder(base);
    if (order.size === 0) return emptyResult();
    const keep = keptPersons(order, input.personFilter!, input.focusPersonId);
    // The persons no path reaches (filterReach.loose): a place of their own right of everyone
    const loose = looseOrder(input, order, keep);
    if (loose.size === 0 && keep.size === order.size) return yield* runWithPartnerOrder(base);
    for (const [id, at] of loose) { order.set(id, at); keep.add(id); }
    yield;
    const main = yield* runWithPartnerOrder(base, keep);
    const groups: FilterGroup[] = [{ result: main, rep: input.focusPersonId }];
    let rest = [...keep].filter(id => !main.positions.has(id));
    while (rest.length > 0) {
        const rep = nextRepresentative(rest, order);
        const gens = rest.map(id => order.get(id)?.gen ?? 0);
        const span = Math.max(...gens) - Math.min(...gens);
        const result = yield* runWithPartnerOrder({
            data: base.data,
            focusPersonId: rep,
            config: base.config,
            ancestorDepth: span,
            descendantDepth: span,
            includeSpouseAncestors: false,
            includeParentSiblings: true,
            includeParentSiblingDescendants: true,
            ...(base.maxIterations !== undefined ? { maxIterations: base.maxIterations } : {}),
            ...(base.tolerance !== undefined ? { tolerance: base.tolerance } : {}),
            ...(base.displayPolicy ? { displayPolicy: base.displayPolicy } : {}),
            ...(base.viewLinks ? { viewLinks: base.viewLinks } : {}),
            ...(base.includeView !== undefined ? { includeView: base.includeView } : {}),
        }, new Set(rest));
        if (result.positions.size > 0) groups.push({ result, rep });
        // The person laid out around is never tried again (nothing left behind for ever)
        rest = rest.filter(id => id !== rep && !result.positions.has(id));
    }
    if (groups.length === 1) return main;
    const merged = mergeGroups(groups, order, base.config);
    const validation = validateLayout(merged, base.config);
    merged.diagnostics.validationPassed = validation.passed;
    merged.diagnostics.errors = validation.errors;
    return merged;
}

/** What step 1 and the in-place expansions leave for the layout (selectStage). */
interface SelectedStage {
    data: StromData;
    viewLayer: ReturnType<typeof buildViewLayer> | null;
    selection: GraphSelection;
    effectivePolicy: DisplayPolicy;
    hiddenPersonIds: Set<PersonId>;
    extraDepthDrawn: PersonId[];
}

/**
 * Step 1 with everything that changes who is drawn before the layout model:
 * the view links, the parents beyond the depth, the auto-expanded partners,
 * the children and partners shown in place, the folded ancestors and the
 * empty "?" stand-ins. Null when nobody is selected.
 */
function selectStage(input: PipelineInput, keep?: ReadonlySet<PersonId>): SelectedStage | null {
    const {
        data: inputData,
        focusPersonId,
        ancestorDepth,
        descendantDepth,
        includeSpouseAncestors,
        includeParentSiblings,
        includeParentSiblingDescendants,
        displayPolicy = DEFAULT_DISPLAY_POLICY
    } = input;

    // Links "linked in the view only" stand in a derived copy as if real (never in the data)
    const viewLayer = input.includeView === false ? null : buildViewLayer(inputData, input.viewLinks);

    // Several "?" families of one parent are drawn as one (T11)
    const data = foldPlaceholderFamilies(viewLayer?.data ?? inputData, focusPersonId, input.browse === true);

    // Step 1: Select subgraph
    const selection = selectSubgraph({
        data,
        focusPersonId,
        ancestorDepth,
        descendantDepth,
        includeSpouseAncestors,
        includeParentSiblings,
        includeParentSiblingDescendants
    });
    // Parents shown in place beyond the ancestor depth (an edge ancestor's "▸ parents")
    const extraDepthDrawn = input.extraDepthFor?.length
        ? extendAncestorDepth(data, selection, input.extraDepthFor, () => drawnWithoutExtraDepth(input)) : [];

    if (selection.persons.size === 0) return null;
    // Auto-expand: find persons at gen >= -1 with multiple partnerships,
    // plus deep direct-line ancestors whose extra spouses render as appendages
    let effectivePolicy = displayPolicy;
    if (displayPolicy.autoExpand !== false) {
        const autoExpandIds = findAutoExpandPersonIds(data, focusPersonId, selection);
        if (displayPolicy.expandLineageOnly) {
            // Lineage-only expansion (descendants view): a partner of a
            // descendant keeps their card, but their other unions and
            // step-children must not be pulled in — only persons of the
            // blood line themselves get their partnerships expanded.
            const blood = collectBloodDescendants(data, focusPersonId);
            for (const id of [...autoExpandIds]) {
                if (!blood.has(id)) autoExpandIds.delete(id);
            }
        }
        const appendageIds = findAppendageAncestorIds(data, focusPersonId, selection);
        for (const id of autoExpandIds) appendageIds.delete(id);
        if (autoExpandIds.size > 0 || appendageIds.size > 0) {
            const merged = new Set(autoExpandIds);
            if (displayPolicy.expandedPersonIds) {
                for (const id of displayPolicy.expandedPersonIds) merged.add(id);
            }
            effectivePolicy = {
                mode: 'expanded',
                expandedPersonIds: merged,
                appendagePersonIds: appendageIds,
                autoExpand: true,
                ...(displayPolicy.partnerOrder ? { partnerOrder: displayPolicy.partnerOrder } : {})
            };
        }
    }

    // Expand selection for expanded persons (add missing partners/children)
    expandSelectionForDisplay(data, selection, effectivePolicy);
    // Children shown in place (the card's "children" tab)
    const drawnBeforeUnions = drawnWithoutPartnerUnions(input);
    const effectivePolicyBefore = effectivePolicy;
    effectivePolicy = withChildrenShown(data, selection, effectivePolicy, input.expandChildrenOf, input.showPartnerUnions, drawnBeforeUnions);
    // Other partners shown in place (the "▸ ∞" pill)
    effectivePolicy = withPartnersShown(data, selection, effectivePolicy, input.showPartnersOf, input.showPartnerUnions, drawnBeforeUnions);
    effectivePolicy = withInPlaceChainsCompact(effectivePolicyBefore, effectivePolicy);
    // Ancestors folded for now to make room for the children shown
    if (input.expandChildrenOf?.length && input.foldAncestorsOf?.length) {
        foldAncestorsInSelection(data, selection, input.foldAncestorsOf, focusPersonId);
    }

    // Empty "?" stand-ins are not drawn (T11)
    const hiddenPersonIds = hidePlaceholders(data, selection, focusPersonId, input.browse === true);

    // "Hide others" (PipelineInput.personFilter): only the kept persons are laid out
    if (keep) {
        restrictSelection(selection, keep, data);
        for (const id of [...hiddenPersonIds]) if (!selection.persons.has(id)) hiddenPersonIds.delete(id);
        const drawnExtra = extraDepthDrawn.filter(id => selection.persons.has(id));
        if (selection.persons.size === 0) return null;
        return { data, viewLayer, selection, effectivePolicy, hiddenPersonIds, extraDepthDrawn: drawnExtra };
    }

    return { data, viewLayer, selection, effectivePolicy, hiddenPersonIds, extraDepthDrawn };
}

/**
 * The persons a layout of `input` draws (the keys of its positions) without
 * the costly part of it: steps 1 to 5, the persons placed in a block (a
 * selected person no block of the focus reaches is not drawn), the empty
 * "?" stand-ins left out. The view's folds are the input's
 * (foldAncestorsOf), not planned. Children and siblings at once counts the
 * people a step adds with it (bulk-family.ts).
 */
export function drawnPersonIds(input: PipelineInput): Set<PersonId> {
    // "Hide others": the whole view's persons of the filter, the focus always (every one of them is drawn)
    if (input.personFilter) {
        const all = drawnPersonIds(filterBase(input));
        const filter = input.personFilter;
        const out = new Set([...all].filter(id => id === input.focusPersonId || filter.has(id)));
        // The persons no path reaches stand in groups of their own (layoutWithPersonFilter)
        for (const id of input.filterReach?.loose ?? []) {
            if (filter.has(id) && input.data.persons[id] && !input.data.persons[id].isPlaceholder) out.add(id);
        }
        return out;
    }
    const stage = selectStage(input);
    if (!stage) return new Set();
    const { data, selection, effectivePolicy, hiddenPersonIds } = stage;
    const model = buildLayoutModel({ data, selection, focusPersonId: input.focusPersonId, displayPolicy: effectivePolicy });
    if (hiddenPersonIds.size > 0) model.hiddenPersonIds = hiddenPersonIds;
    const genModel = assignGenerations({ model, focusPersonId: input.focusPersonId });
    const measured = measureSubtrees({ genModel, config: input.config, focusPersonId: input.focusPersonId, expandChildrenOf: input.expandChildrenOf, parentsInPlaceFor: input.extraDepthFor });
    const { personX } = placeX({ measured, config: input.config });
    return new Set([...model.persons.keys()].filter(id => !hiddenPersonIds.has(id) && personX.has(id) && genModel.personGen.has(id)));
}

/** Who the layout of `input` draws, as chosen by steps 1 and 2 (a large tree's cards are measured for them before it). */
export function selectedPersonIds(input: PipelineInput): Set<PersonId> {
    const stage = selectStage(input);
    if (!stage) return new Set();
    const model = buildLayoutModel({ data: stage.data, selection: stage.selection, focusPersonId: input.focusPersonId, displayPolicy: stage.effectivePolicy });
    return new Set([...model.persons.keys()].filter(id => !stage.hiddenPersonIds.has(id)));
}

function* runLayoutPipelineOnce(input: PipelineInput, keep?: ReadonlySet<PersonId>): Generator<void, LayoutResult, void> {
    const {
        focusPersonId,
        config,
        maxIterations = 20,
        tolerance = 0.5,
    } = input;

    const stage = selectStage(input, keep);
    // Early return if no persons selected
    if (!stage) return emptyResult();
    const { data, viewLayer, selection, effectivePolicy, hiddenPersonIds, extraDepthDrawn } = stage;

    yield;
    // Step 2: Build layout model
    const model = buildLayoutModel({
        data,
        selection,
        focusPersonId,
        displayPolicy: effectivePolicy
    });
    if (hiddenPersonIds.size > 0) model.hiddenPersonIds = hiddenPersonIds;

    yield;
    // Step 3: Assign generations
    const genModel = assignGenerations({
        model,
        focusPersonId
    });

    yield;
    // Step 4: Measure subtrees (builds FamilyBlocks)
    const measured = measureSubtrees({
        genModel,
        config,
        focusPersonId,
        expandChildrenOf: input.expandChildrenOf,
        parentsInPlaceFor: input.extraDepthFor
    });

    yield;
    // Step 5: Place X positions (block-based)
    const placed = placeX({
        measured,
        config
    });

    yield;
    // Step 6: Apply constraints
    const constrained = applyConstraints({
        placed,
        config,
        maxIterations,
        tolerance,
        focusPersonId,
        expandChildrenOf: input.expandChildrenOf
    });

    yield;
    // Step 7: Route edges
    const routed = yield* routeEdgesSteps({
        constrained,
        config,
        focusPersonId
    });

    yield;
    // Step 8: Emit result
    const result = emitLayoutResult({
        routed,
        config
    });

    yield;
    // Validate and update diagnostics
    const validation = validateLayout(result, config);
    result.diagnostics.validationPassed = validation.passed;
    result.diagnostics.errors = validation.errors;

    yield;
    if (viewLayer) flagViewLayer(result, model, viewLayer);
    if (model.innerSiblingRuns?.length) result.innerSiblingRuns = model.innerSiblingRuns;
    const depthEdge = ancestorDepthEdge(data, selection, result);
    if (depthEdge.length) result.ancestorDepthEdge = depthEdge;
    const shownDrawn = [...extraDepthDrawn, ...(measured.parentsBuiltInPlace ?? []).filter(id => !extraDepthDrawn.includes(id))];
    if (shownDrawn.length) result.extraDepthDrawn = shownDrawn;
    const notBuilt = parentsNotBuilt(data, measured.parentsWithoutBlock, result, hiddenPersonIds);
    if (notBuilt.length) result.parentsNotBuilt = notBuilt;

    return result;
}

/**
 * Compute which phases were run based on stopAfterPhase.
 */
function computePhasesRun(stopAfterPhase?: 'A' | 'B'): ('A' | 'B')[] {
    if (!stopAfterPhase) return ['A', 'B'];
    if (stopAfterPhase === 'A') return ['A'];
    return ['A', 'B'];
}

/**
 * Create an empty layout result.
 */
function emptyResult(): LayoutResult {
    return {
        positions: new Map(),
        connections: [],
        spouseLines: [],
        diagnostics: {
            totalPersons: 0,
            totalUnions: 0,
            generationRange: [0, 0],
            iterations: 0,
            validationPassed: true,
            errors: []
        }
    };
}

/**
 * Run the layout pipeline with debug snapshots at each step.
 * Stops at the specified target step.
 */
export function runLayoutPipelineWithDebug(
    input: PipelineInput,
    debugOptions: DebugOptions
): DebugPipelineResult {
    const snapshots: DebugSnapshot[] = [];
    const { step: targetStep } = debugOptions;

    const {
        data: inputData,
        focusPersonId,
        config,
        ancestorDepth,
        descendantDepth,
        includeSpouseAncestors,
        includeParentSiblings,
        includeParentSiblingDescendants,
        maxIterations = 20,
        tolerance = 0.5,
        displayPolicy = DEFAULT_DISPLAY_POLICY
    } = input;

    // Links "linked in the view only" stand in a derived copy as if real (never in the data)
    const viewLayer = input.includeView === false ? null : buildViewLayer(inputData, input.viewLinks);

    // Several "?" families of one parent are drawn as one (T11)
    const data = foldPlaceholderFamilies(viewLayer?.data ?? inputData, focusPersonId, input.browse === true);

    // Helper to create a snapshot
    const createSnapshot = (step: DebugStep, state: Partial<DebugSnapshot>): DebugSnapshot => {
        const snapshot: DebugSnapshot = {
            step,
            stepName: DEBUG_STEP_NAMES[step],
            selection: state.selection ?? null,
            model: state.model ?? null,
            genModel: state.genModel ?? null,
            measured: state.measured ?? null,
            placed: state.placed ?? null,
            constrained: state.constrained ?? null,
            routed: state.routed ?? null,
            result: state.result ?? null,
            validation: null,
            geometry: null
        };

        // Compute validation and geometry for steps 5+
        if (step >= 5 && snapshot.placed) {
            snapshot.validation = computeDebugValidation(snapshot, config);
            snapshot.geometry = computeDebugGeometry(snapshot, config);
        }

        return snapshot;
    };

    // Step 1: Select subgraph
    const selection = selectSubgraph({
        data,
        focusPersonId,
        ancestorDepth,
        descendantDepth,
        includeSpouseAncestors,
        includeParentSiblings,
        includeParentSiblingDescendants
    });
    const extraDepthDrawn = input.extraDepthFor?.length
        ? extendAncestorDepth(data, selection, input.extraDepthFor, () => drawnWithoutExtraDepth(input)) : [];

    // Auto-expand: find persons at gen >= -1 with multiple partnerships,
    // plus deep direct-line ancestors whose extra spouses render as appendages
    let effectivePolicyDebug = displayPolicy;
    if (displayPolicy.autoExpand !== false) {
        const autoExpandIdsDebug = findAutoExpandPersonIds(data, focusPersonId, selection);
        const appendageIdsDebug = findAppendageAncestorIds(data, focusPersonId, selection);
        for (const id of autoExpandIdsDebug) appendageIdsDebug.delete(id);
        if (autoExpandIdsDebug.size > 0 || appendageIdsDebug.size > 0) {
            const merged = new Set(autoExpandIdsDebug);
            if (displayPolicy.expandedPersonIds) {
                for (const id of displayPolicy.expandedPersonIds) merged.add(id);
            }
            effectivePolicyDebug = {
                mode: 'expanded',
                expandedPersonIds: merged,
                appendagePersonIds: appendageIdsDebug,
                autoExpand: true,
                ...(displayPolicy.partnerOrder ? { partnerOrder: displayPolicy.partnerOrder } : {})
            };
        }
    }

    // Expand selection for expanded persons (add missing partners/children)
    expandSelectionForDisplay(data, selection, effectivePolicyDebug);
    const drawnBeforeUnionsDebug = drawnWithoutPartnerUnions(input);
    const effectivePolicyDebugBefore = effectivePolicyDebug;
    effectivePolicyDebug = withChildrenShown(data, selection, effectivePolicyDebug, input.expandChildrenOf, input.showPartnerUnions, drawnBeforeUnionsDebug);
    effectivePolicyDebug = withPartnersShown(data, selection, effectivePolicyDebug, input.showPartnersOf, input.showPartnerUnions, drawnBeforeUnionsDebug);
    effectivePolicyDebug = withInPlaceChainsCompact(effectivePolicyDebugBefore, effectivePolicyDebug);
    if (input.expandChildrenOf?.length && input.foldAncestorsOf?.length) {
        foldAncestorsInSelection(data, selection, input.foldAncestorsOf, focusPersonId);
    }
    const hiddenPersonIdsDebug = hidePlaceholders(data, selection, focusPersonId, input.browse === true);

    snapshots.push(createSnapshot(1, { selection }));
    if (targetStep === 1 || selection.persons.size === 0) {
        return { result: emptyResult(), snapshots };
    }

    // Step 2: Build layout model
    const model = buildLayoutModel({
        data,
        selection,
        focusPersonId,
        displayPolicy: effectivePolicyDebug
    });
    if (hiddenPersonIdsDebug.size > 0) model.hiddenPersonIds = hiddenPersonIdsDebug;

    snapshots.push(createSnapshot(2, { selection, model }));
    if (targetStep === 2) {
        return { result: emptyResult(), snapshots };
    }

    // Step 3: Assign generations
    const genModel = assignGenerations({
        model,
        focusPersonId
    });

    snapshots.push(createSnapshot(3, { selection, model, genModel }));
    if (targetStep === 3) {
        return { result: emptyResult(), snapshots };
    }

    // Step 4: Measure subtrees (builds FamilyBlocks)
    const measured = measureSubtrees({
        genModel,
        config,
        focusPersonId,
        expandChildrenOf: input.expandChildrenOf,
        parentsInPlaceFor: input.extraDepthFor
    });

    snapshots.push(createSnapshot(4, { selection, model, genModel, measured }));
    if (targetStep === 4) {
        return { result: emptyResult(), snapshots };
    }

    // Step 5: Place X positions (block-based)
    const placed = placeX({
        measured,
        config
    });

    snapshots.push(createSnapshot(5, { selection, model, genModel, measured, placed }));
    if (targetStep === 5) {
        // Return partial result with positions for rendering boxes only
        const partialResult = emitLayoutResult({
            routed: {
                constrained: { placed, iterations: 0, finalMaxViolation: 0 },
                connections: [],
                spouseLines: []
            },
            config
        });
        partialResult.connections = [];
        partialResult.spouseLines = [];
        return { result: partialResult, snapshots };
    }

    // Step 6: Apply constraints
    const constrained = applyConstraints({
        placed,
        config,
        maxIterations,
        tolerance,
        focusPersonId,
        expandChildrenOf: input.expandChildrenOf,
        stopAfterPhase: debugOptions.phase
    });

    snapshots.push(createSnapshot(6, { selection, model, genModel, measured, placed: constrained.placed, constrained }));

    // If phase is specified OR targetStep is 6, skip routing and return early
    if (targetStep === 6 || debugOptions.phase) {
        const partialResult = emitLayoutResult({
            routed: {
                constrained,
                connections: [],
                spouseLines: []
            },
            config
        });
        partialResult.connections = [];
        partialResult.spouseLines = [];
        // Add debug diagnostics
        partialResult.diagnostics.routedEdges = false;
        partialResult.diagnostics.phasesRun = computePhasesRun(debugOptions.phase);
        return { result: partialResult, snapshots };
    }

    // Step 7: Route edges
    const routed = routeEdges({
        constrained,
        config,
        focusPersonId
    });

    snapshots.push(createSnapshot(7, { selection, model, genModel, measured, placed: constrained.placed, constrained, routed }));
    if (targetStep === 7) {
        const result = emitLayoutResult({ routed, config });
        return { result, snapshots };
    }

    // Step 8: Emit result
    const result = emitLayoutResult({
        routed,
        config
    });

    // Validate and update diagnostics
    const validation = validateLayout(result, config);
    result.diagnostics.validationPassed = validation.passed;
    result.diagnostics.errors = validation.errors;
    if (viewLayer) flagViewLayer(result, model, viewLayer);
    if (model.innerSiblingRuns?.length) result.innerSiblingRuns = model.innerSiblingRuns;
    const depthEdge = ancestorDepthEdge(data, selection, result);
    if (depthEdge.length) result.ancestorDepthEdge = depthEdge;
    const shownDrawn = [...extraDepthDrawn, ...(measured.parentsBuiltInPlace ?? []).filter(id => !extraDepthDrawn.includes(id))];
    if (shownDrawn.length) result.extraDepthDrawn = shownDrawn;
    const notBuilt = parentsNotBuilt(data, measured.parentsWithoutBlock, result, hiddenPersonIdsDebug);
    if (notBuilt.length) result.parentsNotBuilt = notBuilt;

    snapshots.push(createSnapshot(8, { selection, model, genModel, measured, placed: constrained.placed, constrained, routed, result }));

    return { result, snapshots };
}

/**
 * StromLayoutEngine - wrapper class implementing LayoutEngine interface.
 * Provides backwards compatibility with existing code.
 */
export class StromLayoutEngine implements LayoutEngine {
    layout(request: LayoutRequest): LayoutResult {
        return runLayoutPipeline(pipelineInputFromRequest(request));
    }
}

/**
 * The pipeline input of a layout request (StromLayoutEngine), e.g. for
 * planShownChildrenFolding.
 */
export function pipelineInputFromRequest(request: LayoutRequest): PipelineInput {
    return {
        data: request.data,
        focusPersonId: request.focusPersonId,
        config: request.config,
        ancestorDepth: request.policy.ancestorDepth,
        descendantDepth: request.policy.descendantDepth,
        includeSpouseAncestors: false,  // Only show focus person's ancestors
        includeParentSiblings: request.policy.includeAuntsUncles,
        includeParentSiblingDescendants: request.policy.includeCousins,
        displayPolicy: request.displayPolicy,
        viewLinks: request.viewLinks,
        includeView: request.includeView,
        expandChildrenOf: request.expandChildrenOf,
        foldAncestorsOf: request.foldAncestorsOf,
        extraDepthFor: request.extraDepthFor,
        showPartnersOf: request.showPartnersOf,
        showPartnerUnions: request.showPartnerUnions,
        ...(request.personFilter ? { personFilter: request.personFilter } : {}),
        ...(request.personFilter && request.filterReach ? { filterReach: request.filterReach } : {}),
        ...(request.browse ? { browse: true } : {})
    };
}

/**
 * Convenience function for computing layout with default config.
 */
export function computeLayout(
    engine: LayoutEngine,
    request: LayoutRequest
): LayoutResult {
    return engine.layout(request);
}
