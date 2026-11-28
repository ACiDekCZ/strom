/**
 * Step 2: Build Layout Model
 *
 * Converts the selected subgraph into a LayoutModel with:
 * - PersonNodes: Individual persons
 * - UnionNodes: Atomic couples (never split!)
 * - ParentChildEdges: Parent-child relationships
 *
 * Key principle: UnionNode is the ATOMIC UNIT for layout.
 * Partners are ordered: male left, otherwise alphabetically by ID.
 */

import { PersonId, PartnershipId, Partnership, StromData } from '../../types.js';
import { coupleSides } from '../../model-values.js';
import { marriageOrderIndex } from '../../marriage-order.js';
import {
    BuildModelInput,
    LayoutModel,
    PersonNode,
    UnionNode,
    ParentChildEdge,
    UnionId,
    toUnionId,
    GenerationalModel,
    DisplayPolicy,
    DEFAULT_DISPLAY_POLICY,
    PartnerChain
} from './types.js';

/**
 * Build the layout model from selected subgraph.
 */
export function buildLayoutModel(input: BuildModelInput): LayoutModel {
    const { data, selection, focusPersonId, displayPolicy = DEFAULT_DISPLAY_POLICY } = input;

    const persons = new Map<PersonId, PersonNode>();
    const unions = new Map<UnionId, UnionNode>();
    const edges: ParentChildEdge[] = [];
    const personToUnion = new Map<PersonId, UnionId>();
    const childToParentUnion = new Map<PersonId, UnionId>();

    // Track which persons have been assigned to a union
    const assignedPersons = new Set<PersonId>();

    // Get focus person's biological parents for priority sorting
    const focusPerson = data.persons[focusPersonId];
    const focusParentIds = new Set(focusPerson?.parentIds ?? []);

    // Partnerships the focus person descends from (see Priority 3)
    const lineagePartnershipIds = collectLineagePartnerships(data, focusPersonId);

    // Step 1: Create PersonNodes for all selected persons
    for (const personId of selection.persons) {
        const person = data.persons[personId];
        if (person) {
            persons.set(personId, {
                id: personId,
                firstName: person.firstName,
                lastName: person.lastName,
                gender: person.gender,
                birthDate: person.birthDate
            });
        }
    }

    // Step 2: Create UnionNodes from partnerships
    // Sort partnerships by priority:
    // 1. Biological parent partnership (both partners are focus person's parents)
    // 2. isPrimary flag set
    // 3. A partnership the focus person descends from
    // 4. A union with children before a childless one (the line runs through it)
    // 5. Active status (married/partners/undefined) before terminated (divorced/separated)
    // 6. By wedding date (newest first)
    // 7. By ID for determinism
    const sortedPartnershipIds = [...selection.partnerships].sort((aId, bId) => {
        const a = data.partnerships[aId];
        const b = data.partnerships[bId];
        if (!a || !b) return 0;

        // Priority 1: Biological parents of focus person
        const aIsBioParent = focusParentIds.has(a.person1Id) && focusParentIds.has(a.person2Id);
        const bIsBioParent = focusParentIds.has(b.person1Id) && focusParentIds.has(b.person2Id);
        if (aIsBioParent && !bIsBioParent) return -1;
        if (!aIsBioParent && bIsBioParent) return 1;

        // Priority 2: isPrimary flag
        if (a.isPrimary && !b.isPrimary) return -1;
        if (!a.isPrimary && b.isPrimary) return 1;

        // Priority 3: the marriage the focus person actually descends from.
        //
        // An ancestor who married twice keeps only one union as the primary
        // one — the couple that gets the block, the children hanging off it
        // and the walk further up to their own parents. Ordering by wedding
        // date handed that role to whichever marriage happened to carry a
        // date, so a documented second marriage outranked the undocumented
        // first one the line really runs through: the ancestral wife's own
        // parents were never built (her card kept a "hidden parents" badge)
        // and the line down to her child was drawn from her card centre
        // instead of from the middle of the couple.
        //
        // The lineage is read from the DATA, so it does not depend on how
        // wide the current view happens to be.
        const aLineage = lineagePartnershipIds.has(aId);
        const bLineage = lineagePartnershipIds.has(bId);
        if (aLineage && !bLineage) return -1;
        if (!aLineage && bLineage) return 1;

        // Priority 4: a marriage that produced children outranks a childless one.
        //
        // Whichever union wins here becomes the couple everything hangs off:
        // the block, its children, and — for an ancestor — the walk further up
        // to their own parents. Ordering by wedding date handed that role to
        // the LATER marriage, so an ancestor who remarried late in life had his
        // childless second union chosen, and the parents of the wife the line
        // actually runs through were never built at all: their grandson's card
        // showed a "hidden parents" badge and the branch stopped there.
        //
        // Childlessness is read from the DATA, so the choice does not depend on
        // how wide the current view happens to be, and two child-bearing unions
        // still fall through to the existing date/id order — the arrangement
        // every layout in the etalon was tuned against.
        const aChildless = a.childIds.length === 0;
        const bChildless = b.childIds.length === 0;
        if (!aChildless && bChildless) return -1;
        if (aChildless && !bChildless) return 1;

        // Priority 5: Active status beats terminated
        const isTerminated = (s?: string) => s === 'divorced' || s === 'separated';
        const aTerminated = isTerminated(a.status);
        const bTerminated = isTerminated(b.status);
        if (!aTerminated && bTerminated) return -1;
        if (aTerminated && !bTerminated) return 1;

        // Priority 6: Start date (newest first)
        const aDate = a.startDate ?? '';
        const bDate = b.startDate ?? '';
        if (aDate !== bDate) return bDate.localeCompare(aDate);

        // Priority 7: ID for determinism
        return aId.localeCompare(bId);
    });

    // Process partnerships to create unions
    for (const partnershipId of sortedPartnershipIds) {
        const partnership = data.partnerships[partnershipId];
        if (!partnership) continue;

        // Both partners must be in selection
        if (!selection.persons.has(partnership.person1Id) ||
            !selection.persons.has(partnership.person2Id)) {
            continue;
        }

        // Check if either partner is already assigned to a union
        // (handles multiple partnerships)
        const p1Assigned = assignedPersons.has(partnership.person1Id);
        const p2Assigned = assignedPersons.has(partnership.person2Id);

        if (p1Assigned && p2Assigned) {
            // Both already assigned - this partnership's children go to the union
            // that contains person1 (arbitrary but deterministic)
            const existingUnionId = personToUnion.get(partnership.person1Id);
            if (existingUnionId) {
                addChildrenToUnion(unions, existingUnionId, partnership, selection, data, childToParentUnion, edges);
            }
            continue;
        }

        // Order partners: male left, otherwise alphabetical
        const [partnerA, partnerB] = orderPartners(
            partnership.person1Id,
            partnership.person2Id,
            data
        );

        // Create union ID from sorted partner IDs (deterministic)
        const unionId = createUnionId(partnerA, partnerB);

        // Get children that are in selection, sorted
        const childIds = getSelectedChildren(partnership, selection, data);

        const union: UnionNode = {
            id: unionId,
            partnerA,
            partnerB,
            partnershipId,
            childIds
        };

        unions.set(unionId, union);
        // Only set personToUnion for first (highest priority) partnership
        // so the focus union is always the primary one
        if (!personToUnion.has(partnerA)) personToUnion.set(partnerA, unionId);
        if (!personToUnion.has(partnerB)) personToUnion.set(partnerB, unionId);
        assignedPersons.add(partnerA);
        assignedPersons.add(partnerB);

        // Create parent-child edges
        for (const childId of childIds) {
            childToParentUnion.set(childId, unionId);
            edges.push({
                parentUnionId: unionId,
                childPersonId: childId
            });
        }
    }

    // Step 3: Create single-person unions for persons without partners in selection
    for (const personId of selection.persons) {
        if (assignedPersons.has(personId)) continue;

        const person = data.persons[personId];
        if (!person) continue;

        // Create single-person union
        const unionId = createUnionId(personId, null);

        // Find children of this person that are in selection
        // For single parents (placeholders), include children from childIds directly
        // For parents with partnerships, only include from those partnerships
        const hasPartnerships = person.partnerships.length > 0;
        const childIds = person.childIds
            .filter(childId => selection.persons.has(childId))
            .filter(childId => {
                if (!hasPartnerships) {
                    // Single parent (placeholder) - include all children from childIds
                    // that have this person as a parent
                    const child = data.persons[childId];
                    return child && child.parentIds.includes(personId);
                }
                // Only include if child's parent partnership includes this person
                // (its own partnerships first, the whole data only when not found there)
                const ofUnion = (p: { childIds: PersonId[]; person1Id: PersonId; person2Id: PersonId } | undefined) => !!p &&
                    p.childIds.includes(childId) && (p.person1Id === personId || p.person2Id === personId);
                return person.partnerships.some(u => ofUnion(data.partnerships[u]))
                    || Object.values(data.partnerships).some(ofUnion);
            });

        // Sort children
        const sortedChildIds = sortChildren(childIds, data);

        const union: UnionNode = {
            id: unionId,
            partnerA: personId,
            partnerB: null,
            partnershipId: null,
            childIds: sortedChildIds
        };

        unions.set(unionId, union);
        personToUnion.set(personId, unionId);
        assignedPersons.add(personId);

        // Create parent-child edges
        for (const childId of sortedChildIds) {
            if (!childToParentUnion.has(childId)) {
                childToParentUnion.set(childId, unionId);
                edges.push({
                    parentUnionId: unionId,
                    childPersonId: childId
                });
            }
        }
    }

    // Step 4: Expand partner chains for expanded display mode
    const partnerChains = new Map<PersonId, PartnerChain>();

    // Appendage persons (deep ancestors) form chains too — their extra
    // spouse card inlines next to them via the same chain mechanism
    const chainPersonIds = new Set(displayPolicy.expandedPersonIds ?? []);
    for (const id of displayPolicy.appendagePersonIds ?? []) chainPersonIds.add(id);

    if (displayPolicy.mode === 'expanded' && chainPersonIds.size > 0) {
        expandPartnerChains(
            chainPersonIds,
            data,
            selection,
            unions,
            edges,
            personToUnion,
            childToParentUnion,
            partnerChains,
            displayPolicy.chainPartnershipsOf,
            (displayPolicy.partnerOrder ?? 'chronological') === 'chronological',
            displayPolicy.compactChainPersonIds
        );
    }

    return {
        persons,
        unions,
        edges,
        personToUnion,
        childToParentUnion,
        partnerChains
    };
}

/**
 * Collect every partnership the focus person descends from.
 *
 * Walks up the parent chain and records, for each generation, the partnership
 * that produced the person below. Pedigree collapse is handled by the visited
 * set, so a shared ancestor is walked once.
 */
function collectLineagePartnerships(
    data: StromData,
    focusPersonId: PersonId
): Set<PartnershipId> {
    const result = new Set<PartnershipId>();
    const visited = new Set<PersonId>();
    const queue: PersonId[] = [focusPersonId];
    // The partnerships each child stands in, read once
    let unionsOfChild: Map<PersonId, Partnership[]> | null = null;
    const unionsOf = (childId: PersonId): Partnership[] => {
        if (!unionsOfChild) {
            unionsOfChild = new Map();
            for (const partnershipId in data.partnerships) {
                const partnership = data.partnerships[partnershipId as PartnershipId];
                for (const c of partnership.childIds) {
                    const list = unionsOfChild.get(c);
                    if (list) list.push(partnership);
                    else unionsOfChild.set(c, [partnership]);
                }
            }
        }
        return unionsOfChild.get(childId) ?? [];
    };

    while (queue.length > 0) {
        const childId = queue.shift()!;
        if (visited.has(childId)) continue;
        visited.add(childId);

        const child = data.persons[childId];
        if (!child || child.parentIds.length === 0) continue;

        for (const partnership of unionsOf(childId)) {
            // Only a partnership of the recorded parents counts as the line
            if (!child.parentIds.includes(partnership.person1Id) &&
                !child.parentIds.includes(partnership.person2Id)) {
                continue;
            }
            result.add(partnership.id);
        }

        for (const parentId of child.parentIds) queue.push(parentId);
    }

    return result;
}

/**
 * Order partners: male left, female right; a person of unknown sex on the
 * side the other one leaves free; two of unknown sex in data order (the
 * partnership's person1 first: GEDCOM HUSB); two men or two women
 * alphabetical by ID.
 */
function orderPartners(
    p1: PersonId,
    p2: PersonId,
    data: StromData
): [PersonId, PersonId] {
    const g1 = data.persons[p1]?.gender;
    const g2 = data.persons[p2]?.gender;

    // Same known gender: alphabetical by ID
    if (g1 === g2 && g1 !== 'unknown') return p1 < p2 ? [p1, p2] : [p2, p1];

    // Male on the left, female on the right, unknown where the other leaves room
    const [left, right] = coupleSides({ id: p1, gender: g1 }, { id: p2, gender: g2 });
    return [left.id, right.id];
}

/**
 * Create deterministic union ID.
 */
function createUnionId(partnerA: PersonId, partnerB: PersonId | null): UnionId {
    if (partnerB === null) {
        return toUnionId(`union_${partnerA}_single`);
    }
    // Use sorted IDs for determinism
    const sorted = [partnerA, partnerB].sort();
    return toUnionId(`union_${sorted[0]}_${sorted[1]}`);
}

/**
 * Get children from partnership that are in selection, sorted.
 */
function getSelectedChildren(
    partnership: { childIds: PersonId[] },
    selection: { persons: Set<PersonId> },
    data: StromData
): PersonId[] {
    const children = partnership.childIds.filter(id => selection.persons.has(id));
    return sortChildren(children, data);
}


/** Strip a flex-date qualifier prefix ('~', '<', '>', or '/' of a period) for sorting. */
function stripDateQualifier(value: string): string {
    return /^[~<>/]/.test(value) ? value.slice(1) : value;
}

/**
 * Sort children by birthDate, then by ID.
 */
function sortChildren(childIds: PersonId[], data: StromData): PersonId[] {
    return [...childIds].sort((a, b) => {
        const personA = data.persons[a];
        const personB = data.persons[b];

        // Sort by birth date first (flex-date qualifier chars like '~' must
        // not affect ordering — strip them; precision-by-omission compares
        // fine lexically: '1880' < '1880-05' < '1880-05-15' < '1881')
        const birthA = stripDateQualifier(personA?.birthDate ?? '');
        const birthB = stripDateQualifier(personB?.birthDate ?? '');
        if (birthA !== birthB) {
            return birthA.localeCompare(birthB);
        }

        // Then by ID for determinism
        return a.localeCompare(b);
    });
}

/**
 * Get child union IDs for a parent union in deterministic order.
 * Returns deduplicated union IDs preserving the order of children in the parent union.
 */
export function getChildUnions(
    parentUnionId: UnionId,
    model: LayoutModel,
    genModel: GenerationalModel
): UnionId[] {
    const union = model.unions.get(parentUnionId);
    if (!union) return [];

    const parentGen = genModel.unionGen.get(parentUnionId) ?? 0;
    const result: UnionId[] = [];
    const seen = new Set<UnionId>();

    for (const childId of union.childIds) {
        const childUnionId = model.personToUnion.get(childId);
        if (!childUnionId || seen.has(childUnionId)) continue;
        const childGen = genModel.unionGen.get(childUnionId);
        if (childGen === undefined || childGen <= parentGen) continue;
        seen.add(childUnionId);
        result.push(childUnionId);
    }

    return result;
}

/**
 * Add children from a partnership to an existing union.
 * Used when both partners are already in unions (multiple partnerships).
 */
function addChildrenToUnion(
    unions: Map<UnionId, UnionNode>,
    unionId: UnionId,
    partnership: { childIds: PersonId[] },
    selection: { persons: Set<PersonId> },
    data: StromData,
    childToParentUnion: Map<PersonId, UnionId>,
    edges: ParentChildEdge[]
): void {
    const union = unions.get(unionId);
    if (!union) return;

    const newChildren = getSelectedChildren(partnership, selection, data);
    for (const childId of newChildren) {
        if (!union.childIds.includes(childId)) {
            union.childIds.push(childId);
            if (!childToParentUnion.has(childId)) {
                childToParentUnion.set(childId, unionId);
                edges.push({
                    parentUnionId: unionId,
                    childPersonId: childId
                });
            }
        }
    }

    // Re-sort children
    union.childIds = sortChildren(union.childIds, data);
}

/**
 * Expand partner chains for expanded persons.
 *
 * For each expanded person with multiple partnerships:
 * 1. Find the primary union (already created)
 * 2. For each additional partnership that was "folded" (both partners assigned):
 *    create a NEW UnionNode with a chain-specific ID
 * 3. Move children that belong to that specific partnership from primary union
 *    to the new chain union
 * 4. Build a PartnerChain record with ordered union IDs
 *
 * Key: personToUnion for the shared person still points to the PRIMARY union.
 * Secondary partners in chain unions get their personToUnion updated.
 */
function expandPartnerChains(
    expandedPersonIds: Set<PersonId>,
    data: StromData,
    selection: { persons: Set<PersonId>; partnerships: Set<PartnershipId> },
    unions: Map<UnionId, UnionNode>,
    edges: ParentChildEdge[],
    personToUnion: Map<PersonId, UnionId>,
    childToParentUnion: Map<PersonId, UnionId>,
    partnerChains: Map<PersonId, PartnerChain>,
    chainPartnershipsOf?: ReadonlyMap<PersonId, ReadonlySet<PartnershipId>>,
    chronological = false,
    compactChainPersonIds?: ReadonlySet<PersonId>
): void {
    // Build reverse lookup: partnershipId → existing unionId
    const partnershipToUnion = new Map<PartnershipId, UnionId>();
    for (const [unionId, union] of unions) {
        if (union.partnershipId) {
            partnershipToUnion.set(union.partnershipId, unionId);
        }
    }

    for (const sharedPersonId of expandedPersonIds) {
        const person = data.persons[sharedPersonId];
        if (!person) continue;

        // Find primary union for this person
        const primaryUnionId = personToUnion.get(sharedPersonId);
        if (!primaryUnionId) continue;

        const primaryUnion = unions.get(primaryUnionId);
        if (!primaryUnion) continue;

        // Collect all partnerships for this person that are in selection, in
        // the valid order of the marriages (marriageOrder: set by hand, else
        // the wedding date or its latest possible date — the union's end, its
        // first child's birth — then data order; T13, T50, spec 152): the
        // extra partners on one side of the shared person then stand in the
        // order of the marriages, the earliest next to the person
        // (buildChainBlockPersonOrder walks them in this order).
        // A chain limited to some unions (DisplayPolicy.chainPartnershipsOf)
        const allowed = chainPartnershipsOf?.get(sharedPersonId);
        const rank = marriageOrderIndex(data, sharedPersonId);
        const personPartnerships = person.partnerships
            .map((pid, index) => ({ id: pid, index, partnership: data.partnerships[pid] }))
            .filter(p => selection.partnerships.has(p.id))
            .filter(p => !allowed || allowed.has(p.id) || p.id === primaryUnion.partnershipId)
            .filter(p => p.partnership && selection.persons.has(p.partnership.person1Id) && selection.persons.has(p.partnership.person2Id))
            .sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || a.index - b.index);

        if (personPartnerships.length <= 1) {
            continue;
        }

        const primaryPartnershipId = primaryUnion.partnershipId;
        const chainUnionIds: UnionId[] = [primaryUnionId];
        // All the chain's unions in the order of the marriages (T13)
        const chronologicalUnionIds: UnionId[] = [];

        for (const { id: partnershipId, partnership } of personPartnerships) {
            if (partnershipId === primaryPartnershipId) {
                chronologicalUnionIds.push(primaryUnionId);
                continue;
            }

            const partnerId = partnership.person1Id === sharedPersonId
                ? partnership.person2Id
                : partnership.person1Id;

            // Check if a union already exists for this partnership
            const existingUnionId = partnershipToUnion.get(partnershipId);

            if (existingUnionId) {
                // Union already exists (partner was not folded) — reuse it
                chainUnionIds.push(existingUnionId);
                chronologicalUnionIds.push(existingUnionId);
            } else {
                // Partnership was folded (both partners already assigned) —
                // create a new chain union and move children from primary union
                const [partnerA, partnerB] = orderPartners(partnership.person1Id, partnership.person2Id, data);
                const chainUnionId = toUnionId(`chain_${sharedPersonId}_${partnershipId}`);

                const partnershipChildIds = partnership.childIds.filter(id => selection.persons.has(id));
                const sortedChildIds = sortChildren(partnershipChildIds, data);

                const chainUnion: UnionNode = {
                    id: chainUnionId,
                    partnerA,
                    partnerB,
                    partnershipId,
                    childIds: sortedChildIds
                };

                unions.set(chainUnionId, chainUnion);
                chainUnionIds.push(chainUnionId);
                chronologicalUnionIds.push(chainUnionId);
                // A partnership folded for BOTH partners (each primary
                // elsewhere, both expanded) gets one chain union: the other
                // partner's chain reuses it, so mergeOverlappingChains joins
                // the two chains through it. A second copy would leave the
                // other chain without a shared union, never built as a block.
                partnershipToUnion.set(partnershipId, chainUnionId);

                // Update personToUnion for the secondary partner
                const existingPartnerUnion = personToUnion.get(partnerId);
                if (existingPartnerUnion === primaryUnionId) {
                    personToUnion.set(partnerId, chainUnionId);
                }

                // Move children to the chain union from the union that held
                // them: the primary union, or (a partnership folded for both
                // partners) the other partner's primary union
                for (const childId of sortedChildIds) {
                    const fromUnionIds = new Set<UnionId>([primaryUnionId]);
                    const heldBy = childToParentUnion.get(childId);
                    if (heldBy) fromUnionIds.add(heldBy);
                    for (const fromUnionId of fromUnionIds) {
                        const fromUnion = unions.get(fromUnionId);
                        const idx = fromUnion ? fromUnion.childIds.indexOf(childId) : -1;
                        if (idx !== -1) fromUnion!.childIds.splice(idx, 1);
                        const oldEdgeIdx = edges.findIndex(e =>
                            e.parentUnionId === fromUnionId && e.childPersonId === childId
                        );
                        if (oldEdgeIdx !== -1) edges.splice(oldEdgeIdx, 1);
                    }

                    childToParentUnion.set(childId, chainUnionId);
                    edges.push({
                        parentUnionId: chainUnionId,
                        childPersonId: childId
                    });
                }
            }
        }

        partnerChains.set(sharedPersonId, {
            sharedPersonId,
            unionIds: chainUnionIds,
            width: 0, // Computed later in measure step
            sharedPersonCenterX: 0, // Computed later in place step
            ...(chronological && !compactChainPersonIds?.has(sharedPersonId)
                && chronologicalUnionIds.length === chainUnionIds.length
                ? { chronologicalUnionIds } : {})
        });
    }

    // Post-process: merge chains that share a union
    // This happens when BOTH partners in a couple are expanded (both have multiple partnerships)
    mergeOverlappingChains(partnerChains, unions, personToUnion);

}

/**
 * Merge chains that share a union (transitively).
 *
 * When both partners (A and B) in a couple have multiple partnerships
 * and both are expanded, each gets its own chain with a shared union (the
 * primary union, or one chain union of a partnership folded for both).
 * This merges them into a single chain owned by the first of them.
 *
 * Result: one chain with unionIds from all of them, sharedPersonId = the kept chain's person.
 * buildChainBlockPersonOrder in measure step will then produce:
 * [A's extras LEFT, A, B, B's extras RIGHT]
 */
function mergeOverlappingChains(
    partnerChains: Map<PersonId, PartnerChain>,
    _unions: Map<UnionId, UnionNode>,
    _personToUnion: Map<PersonId, UnionId>
): void {
    // Chains that share a union belong together, transitively: in a
    // marriage cascade (b-c, c-d, d-e, all expanded) c's chain shares one
    // union with d's and another with b's, so all three are one chain.
    // Each group is kept by its first chain (partnerChains order).
    const order = [...partnerChains.keys()];
    const rank = new Map(order.map((id, i) => [id, i]));
    const root = new Map<PersonId, PersonId>(order.map(id => [id, id]));
    const find = (id: PersonId): PersonId => {
        let r = id;
        while (root.get(r) !== r) r = root.get(r)!;
        root.set(id, r);
        return r;
    };
    const unionOwner = new Map<UnionId, PersonId>();
    for (const [personId, chain] of partnerChains) {
        for (const uid of chain.unionIds) {
            const owner = unionOwner.get(uid);
            if (!owner) { unionOwner.set(uid, personId); continue; }
            const a = find(owner);
            const b = find(personId);
            if (a === b) continue;
            if (rank.get(a)! < rank.get(b)!) root.set(b, a); else root.set(a, b);
        }
    }

    for (const personId of order) {
        const keepId = find(personId);
        if (keepId === personId) continue;
        const keepChain = partnerChains.get(keepId)!;
        const absorbChain = partnerChains.get(personId)!;
        const allUnionIds = new Set<UnionId>(keepChain.unionIds);
        for (const uid of absorbChain.unionIds) allUnionIds.add(uid);
        keepChain.unionIds = [...allUnionIds];
        // The partners of a merged chain hang off more than one person:
        // they keep the compact order
        delete keepChain.chronologicalUnionIds;
        partnerChains.delete(personId);
    }
}
