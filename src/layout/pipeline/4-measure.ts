/**
 * Step 4: Build FamilyBlocks and Measure Widths
 *
 * Builds a FamilyBlock tree from the focus union and computes widths bottom-up:
 * - coupleWidth: cardWidth*2 + partnerGap (or cardWidth for single)
 * - childrenWidth: sum(child.width) + (n-1)*horizontalGap
 * - width: max(coupleWidth, childrenWidth)
 *
 * Also populates legacy width maps for backward compatibility with Steps 7/8.
 */

import { PersonId, LayoutConfig } from '../../types.js';
import {
    MeasureInput,
    FamilyBlockModel,
    BranchModel,
    SiblingFamilyBranch,
    FamilyBlock,
    FamilyBlockId,
    BranchId,
    BlockSide,
    UnionId,
    UnionNode,
    GenerationalModel,
    LayoutModel,
    PartnerChain,
    toFamilyBlockId,
    toBranchId
} from './types.js';
import { getChildUnions } from './2-build-model.js';
import { updateGenerationBands } from './3-assign-generations.js';

/**
 * Build FamilyBlocks, measure all widths, and compute branch structure.
 * Returns a BranchModel (superset of FamilyBlockModel with branch separation data).
 */
export function measureSubtrees(input: MeasureInput): BranchModel {
    const { genModel, config } = input;
    const { model } = genModel;
    const shown = new Set<PersonId>(input.expandChildrenOf ?? []);

    // Find focus person (gen=0)
    const focusPersonId = input.focusPersonId ??
        Array.from(genModel.personGen.entries()).find(([, gen]) => gen === 0)?.[0];

    if (!focusPersonId) {
        return emptyBranchModel(genModel, config);
    }

    const focusUnionId = model.personToUnion.get(focusPersonId);
    if (!focusUnionId) {
        return emptyBranchModel(genModel, config);
    }

    // Build FamilyBlock tree
    const blocks = new Map<FamilyBlockId, FamilyBlock>();
    const unionToBlock = new Map<UnionId, FamilyBlockId>();

    // Build focus block and its descendants
    const focusBlockId = buildBlockRecursive(
        focusUnionId,
        null,
        'BOTH',
        genModel,
        model,
        config,
        blocks,
        unionToBlock
    );

    if (focusBlockId) {
        // Build ancestor blocks
        const focusUnion = model.unions.get(focusUnionId);
        if (focusUnion) {
            // Determine which partner is the focus person (if any)
            // The focus person's parent chain is the "true" focus parents
            const isFocusPersonPartnerA = focusUnion.partnerA === focusPersonId;
            const isFocusPersonPartnerB = focusUnion.partnerB === focusPersonId;

            // PartnerA (husband) ancestors
            buildAncestorBlocks(
                focusUnion.partnerA,
                focusBlockId,
                'HUSBAND',
                genModel,
                model,
                config,
                blocks,
                unionToBlock,
                focusUnionId,
                isFocusPersonPartnerA,  // true if this is the focus person's direct ancestor chain
                shown
            );

            // PartnerB (wife) ancestors
            if (focusUnion.partnerB) {
                buildAncestorBlocks(
                    focusUnion.partnerB,
                    focusBlockId,
                    'WIFE',
                    genModel,
                    model,
                    config,
                    blocks,
                    unionToBlock,
                    focusUnionId,
                    isFocusPersonPartnerB,  // true if this is the focus person's direct ancestor chain
                    shown
                );
            }
        }
    }

    // Parents shown in place of a person whose own ancestors got no block
    // (PipelineInput.extraDepthFor): the person stands in a branch built as a
    // family's descendants (a pedigree collapse: the second line of shared
    // ancestors, its in-laws), so the walk above never reached their parents.
    // Their ancestors are built from the person's own union as the line.
    const parentsBuiltInPlace: PersonId[] = [];
    for (const personId of input.parentsInPlaceFor ?? []) {
        const parentUnionId = model.childToParentUnion.get(personId);
        if (!parentUnionId || unionToBlock.has(findChainPrimaryUnionId(parentUnionId, model) ?? parentUnionId)) continue;
        const ownUnionId = model.personToUnion.get(personId);
        const ownBlock = ownUnionId ? blocks.get(unionToBlock.get(ownUnionId)!) : undefined;
        if (!ownUnionId || !ownBlock) continue;
        buildAncestorBlocks(personId, ownBlock.id, ownBlock.side, genModel, model, config, blocks, unionToBlock, ownUnionId, false, shown);
        if (unionToBlock.has(findChainPrimaryUnionId(parentUnionId, model) ?? parentUnionId)) parentsBuiltInPlace.push(personId);
    }
    buildSkippedChildren(genModel, model, config, blocks, unionToBlock, focusUnionId);
    // Persons in a block whose parents' union is laid out but got no block (LayoutResult.parentsNotBuilt)
    const parentsWithoutBlock: PersonId[] = [];
    for (const [personId, ownUnionId] of model.personToUnion) {
        const parentUnionId = model.childToParentUnion.get(personId);
        if (!parentUnionId || !model.unions.has(parentUnionId) || !unionToBlock.has(ownUnionId)) continue;
        if (!unionToBlock.has(findChainPrimaryUnionId(parentUnionId, model) ?? parentUnionId)) parentsWithoutBlock.push(personId);
    }

    // Determine root blocks (those with no parent)
    const rootBlockIds: FamilyBlockId[] = [];
    for (const [blockId, block] of blocks) {
        if (block.parentBlockId === null) {
            rootBlockIds.push(blockId);
        }
    }

    // Measure widths bottom-up
    measureBlockWidths(blocks, config, model);

    // Compute envelopes (after widths are known)
    computeEnvelopes(blocks, genModel.model, config);

    // Populate legacy maps
    const personWidth = new Map<PersonId, number>();
    const unionWidth = new Map<UnionId, number>();
    const subtreeWidth = new Map<UnionId, number>();

    for (const personId of model.persons.keys()) {
        personWidth.set(personId, config.cardWidth);
    }

    for (const [unionId, union] of model.unions) {
        const w = union.partnerB
            ? config.cardWidth * 2 + config.partnerGap
            : config.cardWidth;
        unionWidth.set(unionId, w);
    }

    // For unions WITH blocks, use block.width
    for (const [, block] of blocks) {
        subtreeWidth.set(block.rootUnionId, block.width);
    }

    // For unions WITHOUT blocks, compute subtreeWidth using legacy recursive method
    computeLegacySubtreeWidths(genModel, unionWidth, subtreeWidth, config.horizontalGap);

    // Compute branch structure
    const branchData = computeBranches(blocks, unionToBlock, model);

    return {
        genModel,
        personWidth,
        unionWidth,
        subtreeWidth,
        blocks,
        rootBlockIds,
        unionToBlock,
        ...branchData,
        ...(parentsBuiltInPlace.length ? { parentsBuiltInPlace } : {}),
        ...(parentsWithoutBlock.length ? { parentsWithoutBlock } : {})
    };
}

/**
 * Recursively build a FamilyBlock for a union and its descendants.
 */
function buildBlockRecursive(
    unionId: UnionId,
    parentBlockId: FamilyBlockId | null,
    side: BlockSide,
    genModel: GenerationalModel,
    model: LayoutModel,
    config: LayoutConfig,
    blocks: Map<FamilyBlockId, FamilyBlock>,
    unionToBlock: Map<UnionId, FamilyBlockId>
): FamilyBlockId | null {
    // Avoid duplicates
    if (unionToBlock.has(unionId)) {
        return unionToBlock.get(unionId)!;
    }

    // If this union is a NON-PRIMARY member of a PartnerChain, build the chain
    // block rooted at the primary union instead. Building a standalone block here
    // would leave a duplicate root block in the map once the chain block forms
    // and remaps this union — the orphan would still participate in collision
    // resolution as a ghost.
    const primaryUnionId = findChainPrimaryUnionId(unionId, model);
    if (primaryUnionId && primaryUnionId !== unionId) {
        return buildBlockRecursive(
            primaryUnionId,
            parentBlockId,
            side,
            genModel,
            model,
            config,
            blocks,
            unionToBlock
        );
    }

    const union = model.unions.get(unionId);
    if (!union) return null;

    // Check if this union is the primary union of a PartnerChain
    const chain = findChainForPrimaryUnion(unionId, model);

    const gen = genModel.unionGen.get(unionId) ?? 0;
    const blockId = toFamilyBlockId(`block_${unionId}`);

    let coupleWidth: number;
    let chainInfo: FamilyBlock['chainInfo'];

    if (chain) {
        // Chain block: wider coupleWidth for all unique persons
        const personOrder = buildChainBlockPersonOrder(chain, model);
        const uniquePersonCount = personOrder.length;
        coupleWidth = uniquePersonCount * config.cardWidth + (uniquePersonCount - 1) * config.partnerGap;
        chainInfo = {
            chainPersonId: chain.sharedPersonId,
            unionIds: [...chain.unionIds],
            personOrder,
            personPositions: new Map(),
            personSlotCenters: new Map(),
            unionChildBlockIds: new Map(),
            personsWithChildren: new Set(),
            personSlotWidths: new Map(),
            primaryCouple: getChainPrimaryCouple(chain, model)
        };
    } else {
        coupleWidth = union.partnerB
            ? config.cardWidth * 2 + config.partnerGap
            : config.cardWidth;
    }

    const block: FamilyBlock = {
        id: blockId,
        rootUnionId: unionId,
        childBlockIds: [],
        parentBlockId,
        side,
        generation: gen,
        branchId: null,
        width: coupleWidth,
        coupleWidth,
        childrenWidth: 0,
        envelopeWidth: coupleWidth,
        leftExtent: coupleWidth / 2,
        rightExtent: coupleWidth / 2,
        xLeft: 0,
        xRight: 0,
        xCenter: 0,
        husbandAnchorX: 0,
        wifeAnchorX: 0,
        childrenCenterX: 0,
        coupleCenterX: 0,
        chainInfo
    };

    blocks.set(blockId, block);
    unionToBlock.set(unionId, blockId);

    // Map ALL chain unions to this same block
    if (chain) {
        for (const chainUnionId of chain.unionIds) {
            unionToBlock.set(chainUnionId, blockId);
        }
    }

    // Build child blocks for descendants
    // For chain blocks, include children from ALL chain unions and track per-union mapping
    // NOTE: a child union already claimed by another parent block (pedigree
    // collapse — e.g. cousins marrying) must NOT be attached again; both
    // parents would center over the same block and end up at identical X.
    if (chain && chainInfo) {
        const seenChildUnions = new Set<UnionId>();
        for (const chainUnionId of chain.unionIds) {
            const perUnionChildBlocks: FamilyBlockId[] = [];
            const childUnions = getChildUnions(chainUnionId, model, genModel);
            for (const childUnionId of childUnions) {
                if (seenChildUnions.has(childUnionId)) continue;
                seenChildUnions.add(childUnionId);
                if (unionToBlock.has(childUnionId)) continue; // claimed elsewhere
                const childBlockId = buildBlockRecursive(
                    childUnionId,
                    blockId,
                    side,
                    genModel,
                    model,
                    config,
                    blocks,
                    unionToBlock
                );
                if (childBlockId) {
                    block.childBlockIds.push(childBlockId);
                    perUnionChildBlocks.push(childBlockId);
                }
            }
            if (perUnionChildBlocks.length > 0) {
                chainInfo.unionChildBlockIds.set(chainUnionId, perUnionChildBlocks);
                const cu = model.unions.get(chainUnionId);
                if (cu) {
                    chainInfo.personsWithChildren.add(cu.partnerA);
                    if (cu.partnerB) chainInfo.personsWithChildren.add(cu.partnerB);
                }
            }
        }
    } else {
        const childUnionIds = getChildUnions(unionId, model, genModel);
        for (const childUnionId of childUnionIds) {
            if (unionToBlock.has(childUnionId)) continue; // claimed elsewhere
            const childBlockId = buildBlockRecursive(
                childUnionId,
                blockId,
                side,
                genModel,
                model,
                config,
                blocks,
                unionToBlock
            );
            if (childBlockId) {
                block.childBlockIds.push(childBlockId);
            }
        }
    }

    return blockId;
}

/**
 * Build the children a couple of two generations lost. Step 3 gives such a
 * couple (someone married a relative a generation above) the lower row of
 * the two, but its children already had their row from the upper partner:
 * the couple's own row, where getChildUnions leaves them out. Those no other
 * family took get a block here, in the row below their parents, and so do
 * their descendants; the couple itself stands in one row. Only a family that
 * lost a child is touched: a tree that lost nobody is laid out as before.
 */
function buildSkippedChildren(
    genModel: GenerationalModel,
    model: LayoutModel,
    config: LayoutConfig,
    blocks: Map<FamilyBlockId, FamilyBlock>,
    unionToBlock: Map<UnionId, FamilyBlockId>,
    focusUnionId: UnionId
): void {
    let moved = false;
    const unionIdsOf = (block: FamilyBlock): UnionId[] => block.chainInfo?.unionIds ?? [block.rootUnionId];
    const childUnionsOf = (unionId: UnionId): UnionId[] => (model.unions.get(unionId)?.childIds ?? [])
        .map(id => model.personToUnion.get(id)).filter((id): id is UnionId => id !== undefined);
    // A block built here joins the end of the map: its own families are looked at too
    for (const block of blocks.values()) {
        const unionIds = unionIdsOf(block);
        if (!unionIds.some(id => childUnionsOf(id).some(child => !unionToBlock.has(child)))) continue;
        moved = true;
        setBlockRow(block, block.generation, genModel, unionToBlock);
        // The children of the partner's other marriages go down with the couple
        for (const childBlockId of block.childBlockIds) {
            const family = [blocks.get(childBlockId)!];
            for (const member of family) family.push(...member.childBlockIds.map(id => blocks.get(id)!));
            const down = block.generation + 1 - family[0].generation;
            if (down <= 0 || family.some(member => unionIdsOf(member).includes(focusUnionId))) continue;
            for (const member of family) setBlockRow(member, member.generation + down, genModel, unionToBlock);
        }
        const builtOf = new Map<UnionId, FamilyBlockId[]>();
        for (const unionId of unionIds) {
            for (const childUnionId of childUnionsOf(unionId)) {
                if (unionToBlock.has(childUnionId)) continue;
                lowerUnbuiltFamily(childUnionId, block.generation + 1, genModel, model, unionToBlock);
                const childBlockId = buildBlockRecursive(childUnionId, block.id, block.side, genModel, model, config, blocks, unionToBlock);
                if (childBlockId) builtOf.set(unionId, [...builtOf.get(unionId) ?? [], childBlockId]);
            }
        }
        // Brothers and sisters stay in the order of the family
        const place = new Map<FamilyBlockId, number>();
        for (const childUnionId of unionIds.flatMap(childUnionsOf)) {
            const id = unionToBlock.get(childUnionId);
            if (id && !place.has(id)) place.set(id, place.size);
        }
        const inOrder = (ids: FamilyBlockId[]): FamilyBlockId[] => ids.sort((a, b) => (place.get(a) ?? 0) - (place.get(b) ?? 0));
        block.childBlockIds = inOrder([...block.childBlockIds, ...[...builtOf.values()].flat()]);
        for (const [unionId, built] of block.chainInfo ? builtOf : []) {
            const { unionChildBlockIds, personsWithChildren } = block.chainInfo!;
            unionChildBlockIds.set(unionId, inOrder([...unionChildBlockIds.get(unionId) ?? [], ...built]));
            const { partnerA, partnerB } = model.unions.get(unionId)!;
            personsWithChildren.add(partnerA);
            if (partnerB) personsWithChildren.add(partnerB);
        }
    }
    if (!moved) return;
    genModel.rowsLowered = true;
    updateGenerationBands(genModel);
}

/** Put a block with its marriages and the people who belong to it into the row `gen`. */
function setBlockRow(block: FamilyBlock, gen: number, genModel: GenerationalModel, unionToBlock: ReadonlyMap<UnionId, FamilyBlockId>): void {
    const { model, unionGen, personGen } = genModel;
    block.generation = gen;
    for (const unionId of block.chainInfo?.unionIds ?? [block.rootUnionId]) {
        const union = model.unions.get(unionId);
        if (!union) continue;
        unionGen.set(unionId, gen);
        for (const personId of [union.partnerA, union.partnerB]) {
            const own = personId && model.personToUnion.get(personId);
            if (own && unionToBlock.get(own) === block.id) personGen.set(personId, gen);
        }
    }
}

/** Give a family without a block the row `gen`, and its descendants without one the rows below. */
function lowerUnbuiltFamily(
    unionId: UnionId,
    gen: number,
    genModel: GenerationalModel,
    model: LayoutModel,
    unionToBlock: ReadonlyMap<UnionId, FamilyBlockId>
): void {
    const seen = new Set<UnionId>();
    const queue: Array<[UnionId, number]> = [[unionId, gen]];
    for (const [id, row] of queue) {
        if (seen.has(id) || unionToBlock.has(id)) continue;
        // Every marriage of a partner chain stands in one row
        const family = chainsOf(model).byMember.get(id)?.unionIds ?? [id];
        for (const member of family) seen.add(member);
        for (const member of family) {
            const union = model.unions.get(member);
            if (!union) continue;
            genModel.unionGen.set(member, row);
            for (const personId of [union.partnerA, union.partnerB]) {
                const own = personId && model.personToUnion.get(personId);
                if (personId && !(own && unionToBlock.has(own))) genModel.personGen.set(personId, row);
            }
            for (const childId of union.childIds) {
                const childUnionId = model.personToUnion.get(childId);
                if (childUnionId) queue.push([childUnionId, row + 1]);
            }
        }
    }
}

/**
 * Find the PartnerChain whose primary union matches the given union.
 * The primary union is identified via personToUnion for the chain's shared person.
 * Returns null if the union is not the primary of any chain.
 */
function findChainForPrimaryUnion(
    unionId: UnionId,
    model: LayoutModel
): PartnerChain | null {
    return chainsOf(model).byPrimary.get(unionId) ?? null;
}

/** The first chain of each primary union and of each member union; built once for a model. */
interface ChainIndex { size: number; byPrimary: Map<UnionId, PartnerChain>; byMember: Map<UnionId, PartnerChain> }
const chainIndexes = new WeakMap<LayoutModel, ChainIndex>();

function chainsOf(model: LayoutModel): ChainIndex {
    let index = chainIndexes.get(model);
    if (index?.size === model.partnerChains.size) return index;
    index = { size: model.partnerChains.size, byPrimary: new Map(), byMember: new Map() };
    for (const chain of model.partnerChains.values()) {
        const primary = model.personToUnion.get(chain.sharedPersonId);
        if (primary && !index.byPrimary.has(primary)) index.byPrimary.set(primary, chain);
        for (const id of chain.unionIds) if (!index.byMember.has(id)) index.byMember.set(id, chain);
    }
    chainIndexes.set(model, index);
    return index;
}

/**
 * Partners of a chain's primary union (the couple that stays adjacent at the
 * center of the chain block).
 */
function getChainPrimaryCouple(chain: PartnerChain, model: LayoutModel): PersonId[] {
    const primaryUnionId = model.personToUnion.get(chain.sharedPersonId);
    const primaryUnion = primaryUnionId ? model.unions.get(primaryUnionId) : null;
    if (!primaryUnion) return [chain.sharedPersonId];
    return primaryUnion.partnerB
        ? [primaryUnion.partnerA, primaryUnion.partnerB]
        : [primaryUnion.partnerA];
}

/**
 * Find the primary union ID of the PartnerChain containing the given union
 * (as ANY member, not just primary). Returns null if the union is not part
 * of any chain, or the chain's primary union cannot be resolved.
 */
function findChainPrimaryUnionId(
    unionId: UnionId,
    model: LayoutModel
): UnionId | null {
    const chain = chainsOf(model).byMember.get(unionId);
    return chain ? model.personToUnion.get(chain.sharedPersonId) ?? null : null;
}

/**
 * Build person order for a chain block (left-to-right unique persons).
 *
 * Extra partners go on the OUTER side of their assigned parent:
 *   [partnerA_extras, partnerA, partnerB, partnerB_extras]
 *
 * If shared person is male (partnerA = LEFT):
 *   [sharedExtras(reversed), sharedPerson, primaryPartner, primaryExtras]
 *   Shared person's extras go LEFT of him, primary partner's extras go RIGHT of her.
 *
 * If shared person is female (partnerB = RIGHT):
 *   [primaryExtras(reversed), primaryPartner, sharedPerson, sharedExtras]
 *   Primary partner's extras go LEFT of him, shared person's extras go RIGHT of her.
 */
function buildChainBlockPersonOrder(
    chain: PartnerChain,
    model: LayoutModel,
    chronologicalAllowed = true
): PersonId[] {
    const primaryUnionId = model.personToUnion.get(chain.sharedPersonId);
    if (!primaryUnionId) return [chain.sharedPersonId];

    const primaryUnion = model.unions.get(primaryUnionId);
    if (!primaryUnion) return [chain.sharedPersonId];

    const chronological = chronologicalAllowed ? chronologicalChainPersonOrder(chain, primaryUnionId, model) : null;

    const partnerA = primaryUnion.partnerA;  // Left (typically male)
    const partnerB = primaryUnion.partnerB;  // Right (typically female)

    // Build person→unions index for this chain
    const chainUnionSet = new Set(chain.unionIds);
    const personUnions = new Map<PersonId, UnionId[]>();
    for (const uid of chain.unionIds) {
        const u = model.unions.get(uid);
        if (!u) continue;
        if (!personUnions.has(u.partnerA)) personUnions.set(u.partnerA, []);
        personUnions.get(u.partnerA)!.push(uid);
        if (u.partnerB) {
            if (!personUnions.has(u.partnerB)) personUnions.set(u.partnerB, []);
            personUnions.get(u.partnerB)!.push(uid);
        }
    }

    // Walk LEFT from partnerA: follow extra unions transitively
    const leftSide: PersonId[] = [];
    const visited = new Set<PersonId>();
    visited.add(partnerA);
    if (partnerB) visited.add(partnerB);

    // A hidden "?" stand-in (a family of the person alone, placeholders.ts)
    // stands right beside its parent, before the real other partners: its
    // children then stand next to the parent's card and their short line
    // from that card passes over no other family's children (1214).
    const hidden = model.hiddenPersonIds;
    const otherOf = (uid: UnionId, p: PersonId): PersonId | null => {
        const u = model.unions.get(uid);
        return u ? (u.partnerA === p ? u.partnerB : u.partnerA) : null;
    };
    function walkExtras(fromPerson: PersonId, result: PersonId[]): void {
        const all = personUnions.get(fromPerson) || [];
        const standIn = (uid: UnionId) => { const o = otherOf(uid, fromPerson); return !!o && !!hidden?.has(o); };
        const uids = hidden?.size ? [...all.filter(standIn), ...all.filter(u => !standIn(u))] : all;
        for (const uid of uids) {
            if (uid === primaryUnionId) continue;
            const u = model.unions.get(uid);
            if (!u) continue;
            const other = u.partnerA === fromPerson ? u.partnerB : u.partnerA;
            if (!other || visited.has(other)) continue;
            visited.add(other);
            result.push(other);
            // Continue walking from this new person
            walkExtras(other, result);
        }
    }

    walkExtras(partnerA, leftSide);
    const rightSide: PersonId[] = [];
    if (partnerB) walkExtras(partnerB, rightSide);

    // Build order: [leftExtras(reversed, outer left), partnerA, partnerB, rightExtras(outer right)]
    const order: PersonId[] = [...leftSide.reverse()];
    order.push(partnerA);
    if (partnerB) order.push(partnerB);
    order.push(...rightSide);
    if (chronological && chronological.some((p, i) => p !== order[i])) {
        // runLayoutPipeline compares the result with the compact order
        chain.chronologicalOrderUsed = true;
        return chronological;
    }
    return order;
}

/**
 * The chronological partner order of a chain (DisplayPolicy.partnerOrder,
 * T13): the partners of the shared person left to right in the order of the
 * marriages, the older ⌈n/2⌉ unions left of the person (the oldest outermost),
 * the newer right. The primary union stays next to the person: when it would
 * not, the split moves to the nearest place where it does (the order stays
 * chronological, only the number on the left changes), so the primary couple
 * may stand "wife left, husband right".
 *
 * Only for a chain of one person's own unions (chain.chronologicalUnionIds,
 * not a merged chain) and only while no partner has parents in view: their
 * lines up would cross the other partners' (6-constraints keeps a partner's
 * parents on that partner's side). Otherwise null: the compact order. An
 * ancestor couple in the grandparents' rows and above keeps the compact
 * order too (buildAncestorBlocks): faceLineSiblings sets its other partners
 * by the line child's siblings, and a deep ancestor's appendage spouses stand
 * beside the line as before.
 */
function chronologicalChainPersonOrder(
    chain: PartnerChain,
    primaryUnionId: UnionId,
    model: LayoutModel
): PersonId[] | null {
    const unionIds = chain.chronologicalUnionIds;
    if (!unionIds || unionIds.length < 2 || unionIds.length !== chain.unionIds.length) return null;
    const shared = chain.sharedPersonId;
    const partners: PersonId[] = [];
    for (const uid of unionIds) {
        const u = model.unions.get(uid);
        if (!u || !u.partnerB) return null;
        const partner = u.partnerA === shared ? u.partnerB : u.partnerB === shared ? u.partnerA : null;
        if (!partner || partner === shared || partners.includes(partner)) return null;
        if (model.childToParentUnion.has(partner)) return null;
        partners.push(partner);
    }
    const primaryIdx = unionIds.indexOf(primaryUnionId);
    if (primaryIdx < 0) return null;
    // Partners left of the person: ⌈n/2⌉, moved so the primary partner is adjacent
    let left = Math.ceil(partners.length / 2);
    if (primaryIdx < left - 1) left = primaryIdx + 1;
    else if (primaryIdx > left) left = primaryIdx;
    return [...partners.slice(0, left), shared, ...partners.slice(left)];
}

/**
 * An ancestor's other partners in the grandparents' rows and above
 * (gen <= -2) stand on the side where the children of those marriages stand
 * beside the ancestor's child on the line. When they stand on the opposite
 * side (by default a man's other partners stand left of him, a woman's right
 * of her), the line from the couple to the child on the line runs across all
 * the half-siblings' lines and is dropped.
 *
 * Where the line child's siblings stand (Phase B's sibling runs,
 * attachSiblingRuns): a wife's to the right of her, a husband's to the left
 * of him; beyond the partner instead when the partner has no parents in view
 * and the siblings would face the other half of the pedigree (the inner side:
 * a wife's in the couple of a husband's parents, a husband's in the couple of
 * a wife's parents; a couple with other partners keeps the first rule); a
 * line child without a partner has them on the tree's outer side (the
 * father's ancestors left, the mother's right). In the grandparents' row the
 * line child is a parent of the focus, placed by Phase A: only the first rule
 * applies there, with a partner who has parents in view.
 *
 * Only when the ancestors' children are shown (PipelineInput.expandChildrenOf),
 * for a primary couple that is the line child's parents, when only the shared
 * person has other partners and one of those marriages has children in view.
 */
function faceLineSiblings(
    order: PersonId[],
    parentUnion: UnionNode,
    lineChildId: PersonId,
    lineUnionId: UnionId,
    gen: number,
    side: BlockSide,
    lineCoupleChildRole: 'H' | 'W' | null,
    shown: ReadonlySet<PersonId>,
    model: LayoutModel,
    unionIds: readonly UnionId[],
    blocks: Map<FamilyBlockId, FamilyBlock>,
    unionToBlock: Map<UnionId, FamilyBlockId>
): PersonId[] {
    if (gen > -2 || !parentUnion.partnerB || !order.some(p => shown.has(p))) return order;
    if (!unionIds.some(u => u !== parentUnion.id && (model.unions.get(u)?.childIds.length ?? 0) > 0)) return order;
    const a = order.indexOf(parentUnion.partnerA);
    const b = order.indexOf(parentUnion.partnerB);
    if (a < 0 || b !== a + 1) return order;
    const lineUnion = model.unions.get(lineUnionId);
    if (!lineUnion) return order;
    let siblingsRight: boolean;
    if (!lineUnion.partnerB) {
        if (gen === -2 || side === 'BOTH') return order;
        siblingsRight = side === 'WIFE';
    } else {
        const wife = lineUnion.partnerB === lineChildId;
        const partner = wife ? lineUnion.partnerA : lineUnion.partnerB;
        const lineBlockId = unionToBlock.get(lineUnionId);
        const chainCouple = !!(lineBlockId && blocks.get(lineBlockId)?.chainInfo);
        if (model.childToParentUnion.has(partner) || chainCouple) siblingsRight = wife;
        else if (gen === -2) return order;
        else {
            const inner = wife ? lineCoupleChildRole === 'H' : lineCoupleChildRole === 'W';
            siblingsRight = inner ? !wife : wife;
        }
    }
    if (siblingsRight && b === order.length - 1 && a > 0) {
        // [extras..., A, B] -> [A, B, extras (nearest first)...]
        return [order[a], order[b], ...order.slice(0, a).reverse()];
    }
    if (!siblingsRight && a === 0 && b < order.length - 1) {
        // [A, B, extras...] -> [extras (outermost first)..., A, B]
        return [...order.slice(b + 1).reverse(), order[a], order[b]];
    }
    return order;
}

/**
 * An existing block that an ancestor block may take as its child: one no
 * other block has claimed, and never the ancestor block itself. A child's
 * own union can be one of the parents' chain unions (a widow who married her
 * late husband's father: the son's union and the father's two unions form
 * one partner chain), so it maps to this very block; taking it as a child
 * would make the block its own child, and 5-place-x would descend into it
 * without end (GitHub #11).
 */
function isUnclaimedChild(existing: FamilyBlock | undefined, blockId: FamilyBlockId): existing is FamilyBlock {
    return !!existing && existing.id !== blockId && existing.parentBlockId === null;
}

/**
 * Build ancestor blocks for a person, traversing up the tree.
 * Each ancestor union gets a block with the specified side.
 * The ancestor block's children include ALL children of the ancestor union
 * (including the direct-line child, which is the already-built focus/intermediate block).
 * This ensures siblings are placed contiguously with no interleaving.
 *
 * IMPORTANT: The side attribute determines whether blocks belong to:
 * - 'HUSBAND': Focus person's father's side (paternal)
 * - 'WIFE': Focus person's mother's side (maternal)
 * - 'BOTH': Focus block and its descendants
 *
 * When we reach the focus parents (gen -1, the first ancestor block of the FOCUS PERSON),
 * we assign side='BOTH' to that block. Then when recursing upward:
 * - partnerA's ancestors (father's line) get side='HUSBAND'
 * - partnerB's ancestors (mother's line) get side='WIFE'
 *
 * Note: The spouse's parents (gen -1 but not the focus person's direct parents) do NOT
 * get side='BOTH' - they keep their assigned side ('HUSBAND' or 'WIFE').
 *
 * @param isFocusPersonAncestorChain - true if this chain starts from the focus person
 *        (as opposed to starting from the focus person's spouse)
 */
function buildAncestorBlocks(
    personId: PersonId,
    _childBlockId: FamilyBlockId,
    side: BlockSide,
    genModel: GenerationalModel,
    model: LayoutModel,
    config: LayoutConfig,
    blocks: Map<FamilyBlockId, FamilyBlock>,
    unionToBlock: Map<UnionId, FamilyBlockId>,
    directLineUnionId: UnionId,
    isFocusPersonAncestorChain: boolean = false,
    shown: ReadonlySet<PersonId> = new Set(),
    lineCoupleChildRole: 'H' | 'W' | null = null
): void {
    let parentUnionId = model.childToParentUnion.get(personId);
    if (!parentUnionId) return;

    // If the parent union is a NON-PRIMARY member of a PartnerChain, build the
    // chain block rooted at the primary union instead (same reasoning as in
    // buildBlockRecursive — avoids a duplicate ghost block for this union).
    const primaryParentUnionId = findChainPrimaryUnionId(parentUnionId, model);
    if (primaryParentUnionId && model.unions.has(primaryParentUnionId)) {
        parentUnionId = primaryParentUnionId;
    }

    if (unionToBlock.has(parentUnionId)) return;

    const parentUnion = model.unions.get(parentUnionId);
    if (!parentUnion) return;

    const gen = genModel.unionGen.get(parentUnionId) ?? 0;
    const blockId = toFamilyBlockId(`block_${parentUnionId}`);

    // Check if this union is the primary union of a PartnerChain
    const chain = findChainForPrimaryUnion(parentUnionId, model);

    let coupleWidth: number;
    let chainInfo: FamilyBlock['chainInfo'];

    if (chain) {
        // Chain block: wider coupleWidth for all unique persons
        const personOrder = faceLineSiblings(
            buildChainBlockPersonOrder(chain, model, gen > -2), parentUnion, personId, directLineUnionId, gen, side, lineCoupleChildRole, shown, model, chain.unionIds, blocks, unionToBlock);
        const uniquePersonCount = personOrder.length;
        coupleWidth = uniquePersonCount * config.cardWidth + (uniquePersonCount - 1) * config.partnerGap;
        chainInfo = {
            chainPersonId: chain.sharedPersonId,
            unionIds: [...chain.unionIds],
            personOrder,
            personPositions: new Map(),
            personSlotCenters: new Map(),
            unionChildBlockIds: new Map(),
            personsWithChildren: new Set(),
            personSlotWidths: new Map(),
            primaryCouple: getChainPrimaryCouple(chain, model)
        };
    } else {
        coupleWidth = parentUnion.partnerB
            ? config.cardWidth * 2 + config.partnerGap
            : config.cardWidth;
    }

    // Detect if this is the focus parents block:
    // - directLineUnionId is the focus union (gen 0)
    // - this parent union is at gen -1
    // - AND this is the focus person's direct ancestor chain (not spouse's)
    const directLineGen = genModel.unionGen.get(directLineUnionId) ?? 0;
    const isFocusParents = directLineGen === 0 && gen === -1 && isFocusPersonAncestorChain;

    // Focus parents get side='BOTH', all deeper ancestors keep their assigned side
    const blockSide: BlockSide = isFocusParents ? 'BOTH' : side;

    const block: FamilyBlock = {
        id: blockId,
        rootUnionId: parentUnionId,
        childBlockIds: [],
        parentBlockId: null, // Ancestor blocks are roots in the tree
        side: blockSide,
        generation: gen,
        branchId: null,
        width: coupleWidth,
        coupleWidth,
        childrenWidth: 0,
        envelopeWidth: coupleWidth,
        leftExtent: coupleWidth / 2,
        rightExtent: coupleWidth / 2,
        xLeft: 0,
        xRight: 0,
        xCenter: 0,
        husbandAnchorX: 0,
        wifeAnchorX: 0,
        childrenCenterX: 0,
        coupleCenterX: 0,
        chainInfo
    };

    blocks.set(blockId, block);
    unionToBlock.set(parentUnionId, blockId);

    // Map ALL chain unions to this same block
    if (chain) {
        for (const chainUnionId of chain.unionIds) {
            unionToBlock.set(chainUnionId, blockId);
        }
    }

    // Build child blocks
    if (chain && chainInfo) {
        // Chain block: collect children from ALL chain unions, tracking per-union mapping
        const seenChildUnions = new Set<UnionId>();
        for (const chainUnionId of chain.unionIds) {
            const perUnionChildBlocks: FamilyBlockId[] = [];
            const childUnionIds = getChildUnions(chainUnionId, model, genModel);
            for (const childUnionId of childUnionIds) {
                if (seenChildUnions.has(childUnionId)) continue;
                seenChildUnions.add(childUnionId);

                if (childUnionId === directLineUnionId) {
                    // Include the already-built direct-line block
                    const existingBlockId = unionToBlock.get(directLineUnionId);
                    if (existingBlockId) {
                        const existingBlock = blocks.get(existingBlockId);
                        if (isUnclaimedChild(existingBlock, blockId)) {
                            block.childBlockIds.push(existingBlockId);
                            existingBlock.parentBlockId = blockId;
                            perUnionChildBlocks.push(existingBlockId);
                        }
                    }
                } else if (!unionToBlock.has(childUnionId)) {
                    const siblingBlockId = buildBlockRecursive(
                        childUnionId,
                        blockId,
                        side,
                        genModel,
                        model,
                        config,
                        blocks,
                        unionToBlock
                    );
                    if (siblingBlockId) {
                        block.childBlockIds.push(siblingBlockId);
                        perUnionChildBlocks.push(siblingBlockId);
                    }
                } else {
                    const existingBlockId = unionToBlock.get(childUnionId)!;
                    const existingBlock = blocks.get(existingBlockId);
                    if (isUnclaimedChild(existingBlock, blockId)) {
                        block.childBlockIds.push(existingBlockId);
                        existingBlock.parentBlockId = blockId;
                        perUnionChildBlocks.push(existingBlockId);
                    }
                }
            }
            chainInfo.unionChildBlockIds.set(chainUnionId, perUnionChildBlocks);
            if (perUnionChildBlocks.length > 0) {
                const cu = model.unions.get(chainUnionId);
                if (cu) {
                    chainInfo.personsWithChildren.add(cu.partnerA);
                    if (cu.partnerB) chainInfo.personsWithChildren.add(cu.partnerB);
                }
            }
        }
    } else {
        // Standard: build child blocks from this union only
        const childUnionIds = getChildUnions(parentUnionId, model, genModel);
        for (const childUnionId of childUnionIds) {
            if (childUnionId === directLineUnionId) {
                // Include the already-built direct-line block as a child,
                // but only if it doesn't already have a parent
                const existingBlockId = unionToBlock.get(directLineUnionId);
                if (existingBlockId) {
                    const existingBlock = blocks.get(existingBlockId);
                    if (isUnclaimedChild(existingBlock, blockId)) {
                        block.childBlockIds.push(existingBlockId);
                        existingBlock.parentBlockId = blockId;
                    }
                    // If already claimed by another ancestor, skip
                }
            } else if (!unionToBlock.has(childUnionId)) {
                // For siblings at gen -1 (aunts/uncles), we need to determine which side they belong to:
                // - If we're building from partnerA (father), siblings get 'HUSBAND'
                // - If we're building from partnerB (mother), siblings get 'WIFE'
                // The 'side' parameter already tells us which partner we traced through
                const siblingBlockId = buildBlockRecursive(
                    childUnionId,
                    blockId,
                    side,  // Use the side we were called with (HUSBAND for father's siblings, WIFE for mother's)
                    genModel,
                    model,
                    config,
                    blocks,
                    unionToBlock
                );
                if (siblingBlockId) {
                    block.childBlockIds.push(siblingBlockId);
                }
            } else {
                // Block already exists - include as child only if unclaimed
                const existingBlockId = unionToBlock.get(childUnionId)!;
                const existingBlock = blocks.get(existingBlockId);
                if (isUnclaimedChild(existingBlock, blockId)) {
                    block.childBlockIds.push(existingBlockId);
                    existingBlock.parentBlockId = blockId;
                }
            }
        }
    }

    // Continue up the tree
    // When recursing from focus parents (side='BOTH'), we need to assign proper sides:
    // - partnerA (father) ancestors → 'HUSBAND'
    // - partnerB (mother) ancestors → 'WIFE'
    // For all other ancestor blocks, keep the inherited side
    // Note: After the focus parents level, isFocusPersonAncestorChain becomes false
    // because we're no longer tracing from the focus person directly.
    const husbandSide: BlockSide = isFocusParents ? 'HUSBAND' : side;
    const wifeSide: BlockSide = isFocusParents ? 'WIFE' : side;
    // The parents' couple's child on the line is this person: husband or wife
    // in their own couple (where Phase B puts the parents' siblings)
    const lineUnionNode = model.unions.get(directLineUnionId);
    const childRole: 'H' | 'W' | null = !lineUnionNode?.partnerB ? null
        : lineUnionNode.partnerA === personId ? 'H' : lineUnionNode.partnerB === personId ? 'W' : null;

    buildAncestorBlocks(
        parentUnion.partnerA,
        blockId,
        husbandSide,
        genModel,
        model,
        config,
        blocks,
        unionToBlock,
        parentUnionId,
        false,  // After first level, no longer the focus person's direct chain
        shown,
        childRole
    );

    if (parentUnion.partnerB) {
        buildAncestorBlocks(
            parentUnion.partnerB,
            blockId,
            wifeSide,
            genModel,
            model,
            config,
            blocks,
            unionToBlock,
            parentUnionId,
            false,  // After first level, no longer the focus person's direct chain
            shown,
            childRole
        );
    }
}

/**
 * Measure block widths bottom-up (leaves first).
 */
function measureBlockWidths(
    blocks: Map<FamilyBlockId, FamilyBlock>,
    config: LayoutConfig,
    model: LayoutModel
): void {
    // Sort blocks by generation (highest first = leaves first)
    const sorted = Array.from(blocks.values()).sort((a, b) => b.generation - a.generation);

    for (const block of sorted) {
        if (block.childBlockIds.length === 0) {
            block.childrenWidth = 0;
            block.width = block.coupleWidth;
        } else if (block.chainInfo && block.chainInfo.unionChildBlockIds.size > 0) {
            // Chain block: adjust coupleWidth so extra partners have room for subtrees
            block.coupleWidth = computeChainCoupleWidth(block, blocks, config, model);
            // childrenWidth = sum of all child block widths (used for overall block width)
            let totalChildWidth = 0;
            for (const childId of block.childBlockIds) {
                const childBlock = blocks.get(childId);
                if (childBlock) {
                    totalChildWidth += childBlock.width;
                }
            }
            totalChildWidth += (block.childBlockIds.length - 1) * config.horizontalGap;
            block.childrenWidth = totalChildWidth;
            block.width = Math.max(block.coupleWidth, block.childrenWidth);
        } else {
            let totalChildWidth = 0;
            for (const childId of block.childBlockIds) {
                const childBlock = blocks.get(childId);
                if (childBlock) {
                    totalChildWidth += childBlock.width;
                }
            }
            totalChildWidth += (block.childBlockIds.length - 1) * config.horizontalGap;
            block.childrenWidth = totalChildWidth;
            block.width = Math.max(block.coupleWidth, block.childrenWidth);
        }
    }
}

/**
 * Compute coupleWidth for a chain block, widening gaps for extra partners
 * whose children subtree is wider than cardWidth.
 *
 * Each extra partner gets a slot of max(cardWidth, subtreeWidth) so the
 * children tree fits entirely under them (MyHeritage convention).
 */
function computeChainCoupleWidth(
    block: FamilyBlock,
    blocks: Map<FamilyBlockId, FamilyBlock>,
    config: LayoutConfig,
    model: LayoutModel
): number {
    if (!block.chainInfo) return block.coupleWidth;

    const { chainPersonId } = block.chainInfo;
    const { unionChildBlockIds } = block.chainInfo;
    const personOrder = block.chainInfo.personOrder;

    // Determine primary couple persons
    const primaryUnionId = model.personToUnion.get(chainPersonId);
    const primaryUnion = primaryUnionId ? model.unions.get(primaryUnionId) : null;
    const primaryCoupleIds = new Set<PersonId>();
    primaryCoupleIds.add(chainPersonId);
    if (primaryUnion?.partnerA) primaryCoupleIds.add(primaryUnion.partnerA);
    if (primaryUnion?.partnerB) primaryCoupleIds.add(primaryUnion.partnerB);

    // Build map: extra partner personId → subtree width of their union's children
    const extraPartnerSubtreeWidth = new Map<PersonId, number>();
    // Total children width of the primary union (for the primary couple's slot area)
    let primaryChildrenWidth = 0;
    for (const [unionId, childBlockIds] of unionChildBlockIds) {
        // Compute total children width for this union
        let childrenWidth = 0;
        for (const cbId of childBlockIds) {
            const cb = blocks.get(cbId);
            if (cb) childrenWidth += cb.width;
        }
        if (childBlockIds.length > 1) {
            childrenWidth += (childBlockIds.length - 1) * config.horizontalGap;
        }

        if (unionId === primaryUnionId) {
            primaryChildrenWidth = childrenWidth;
            continue;
        }

        const union = model.unions.get(unionId);
        if (!union) continue;
        // Extra partner = the person in this union who is NOT in the primary couple
        const extraPartner = !primaryCoupleIds.has(union.partnerA) ? union.partnerA
            : !primaryCoupleIds.has(union.partnerB!) ? union.partnerB
            : null;
        if (!extraPartner) continue;

        extraPartnerSubtreeWidth.set(extraPartner, childrenWidth);
    }

    // Primary couple persons share a combined slot area that must also fit the
    // primary union's children — otherwise the primary subtree would extend
    // under the extra partners' columns (their stems would pierce its bus).
    const primaryCouple = block.chainInfo.primaryCouple ?? [];
    const primaryPersonsInOrder = personOrder.filter(p => primaryCouple.includes(p));
    const primaryBaseWidth = primaryPersonsInOrder.length * config.cardWidth +
        Math.max(0, primaryPersonsInOrder.length - 1) * config.partnerGap;
    const primaryAreaWidth = Math.max(primaryBaseWidth, primaryChildrenWidth);
    const primarySlotWidth = primaryPersonsInOrder.length > 0
        ? (primaryAreaWidth - Math.max(0, primaryPersonsInOrder.length - 1) * config.partnerGap) / primaryPersonsInOrder.length
        : config.cardWidth;

    // Compute total width with variable slot sizes and store per-person slot widths
    let totalWidth = 0;
    for (let i = 0; i < personOrder.length; i++) {
        if (i > 0) totalWidth += config.partnerGap;
        let slotWidth: number;
        if (primaryCouple.includes(personOrder[i])) {
            slotWidth = Math.max(config.cardWidth, primarySlotWidth);
        } else {
            const subtreeW = extraPartnerSubtreeWidth.get(personOrder[i]) ?? 0;
            slotWidth = Math.max(config.cardWidth, subtreeW);
        }
        block.chainInfo.personSlotWidths.set(personOrder[i], slotWidth);
        totalWidth += slotWidth;
    }

    return totalWidth;
}

/**
 * Compute subtreeWidth for unions that don't have FamilyBlocks.
 * Uses the legacy recursive bottom-up approach for backward compatibility.
 */
function computeLegacySubtreeWidths(
    genModel: GenerationalModel,
    unionWidth: Map<UnionId, number>,
    subtreeWidth: Map<UnionId, number>,
    horizontalGap: number
): void {
    const { model } = genModel;

    // Process all unions that don't already have a subtreeWidth
    const unprocessed = Array.from(model.unions.keys())
        .filter(uid => !subtreeWidth.has(uid));

    const visited = new Set<UnionId>();

    for (const unionId of unprocessed) {
        computeLegacyWidth(unionId, model, unionWidth, subtreeWidth, horizontalGap, visited);
    }
}

/**
 * Recursively compute subtree width for a single union (legacy approach).
 * Does NOT filter by generation - follows the child→union graph directly.
 */
function computeLegacyWidth(
    unionId: UnionId,
    model: LayoutModel,
    unionWidth: Map<UnionId, number>,
    subtreeWidth: Map<UnionId, number>,
    horizontalGap: number,
    visited: Set<UnionId>
): number {
    if (subtreeWidth.has(unionId)) return subtreeWidth.get(unionId)!;
    if (visited.has(unionId)) return unionWidth.get(unionId) ?? 0;
    visited.add(unionId);

    const union = model.unions.get(unionId);
    if (!union) return 0;

    const ownWidth = unionWidth.get(unionId) ?? 0;
    if (union.childIds.length === 0) {
        subtreeWidth.set(unionId, ownWidth);
        return ownWidth;
    }

    let childrenTotalWidth = 0;
    const childUnionsSeen = new Set<UnionId>();

    for (const childId of union.childIds) {
        const childUnionId = model.personToUnion.get(childId);
        if (!childUnionId || childUnionsSeen.has(childUnionId)) continue;
        childUnionsSeen.add(childUnionId);
        childrenTotalWidth += computeLegacyWidth(childUnionId, model, unionWidth, subtreeWidth, horizontalGap, visited);
    }

    if (childUnionsSeen.size > 1) {
        childrenTotalWidth += (childUnionsSeen.size - 1) * horizontalGap;
    }

    const width = Math.max(ownWidth, childrenTotalWidth);
    subtreeWidth.set(unionId, width);
    return width;
}

/**
 * Create an empty BranchModel when no focus person is found.
 */
function emptyBranchModel(genModel: GenerationalModel, config: LayoutConfig): BranchModel {
    const personWidth = new Map<PersonId, number>();
    const unionWidth = new Map<UnionId, number>();
    const subtreeWidth = new Map<UnionId, number>();

    for (const personId of genModel.model.persons.keys()) {
        personWidth.set(personId, config.cardWidth);
    }
    for (const [unionId, union] of genModel.model.unions) {
        const w = union.partnerB
            ? config.cardWidth * 2 + config.partnerGap
            : config.cardWidth;
        unionWidth.set(unionId, w);
        subtreeWidth.set(unionId, w);
    }

    return {
        genModel,
        personWidth,
        unionWidth,
        subtreeWidth,
        blocks: new Map(),
        rootBlockIds: [],
        unionToBlock: new Map(),
        branches: new Map(),
        blockToBranch: new Map(),
        unionToBranch: new Map(),
        topLevelBranchIds: [],
        parentUnionToBranches: new Map()
    };
}

/**
 * Compute envelope widths for all blocks.
 * Envelopes account for the total horizontal space needed by a block
 * INCLUDING all ancestors above it.
 *
 * Processing order: deepest ancestors first (most negative generation),
 * then toward focus. This ensures parent envelopes are known before children.
 */
function computeEnvelopes(
    blocks: Map<FamilyBlockId, FamilyBlock>,
    model: LayoutModel,
    config: LayoutConfig
): void {
    // Find the focus block (side='BOTH' AND generation=0)
    let focusBlock: FamilyBlock | null = null;
    const ancestorBlocks: FamilyBlock[] = [];

    for (const [, block] of blocks) {
        if (block.side === 'BOTH' && block.generation === 0) {
            focusBlock = block;
        } else if (block.generation < 0) {
            ancestorBlocks.push(block);
        }
    }

    // Sort ancestor blocks: most negative generation first (deepest ancestors processed first)
    ancestorBlocks.sort((a, b) => a.generation - b.generation);

    // For ALL non-focus, non-ancestor blocks: envelopeWidth = width
    // This includes descendants of focus (side='BOTH', gen>0) and sibling blocks (side!='BOTH', gen>=0)
    for (const [, block] of blocks) {
        if (block === focusBlock) continue;
        if (block.generation < 0) continue;
        block.envelopeWidth = block.width;
        block.leftExtent = block.width / 2;
        block.rightExtent = block.width / 2;
    }

    // Process ancestor blocks from deepest to shallowest
    for (const block of ancestorBlocks) {
        block.envelopeWidth = computeSubtreeEnvelope(block.id, blocks, model, config);
        block.leftExtent = block.envelopeWidth / 2;
        block.rightExtent = block.envelopeWidth / 2;
    }

    // Compute focus block envelope
    if (focusBlock) {
        let husbandEnvelope = 0;
        let wifeEnvelope = 0;

        // Find the root ancestor blocks for husband and wife sides
        for (const [, block] of blocks) {
            if (block.generation < 0 && block.parentBlockId === null) {
                if (block.side === 'HUSBAND') {
                    husbandEnvelope = Math.max(husbandEnvelope, block.envelopeWidth);
                } else if (block.side === 'WIFE') {
                    wifeEnvelope = Math.max(wifeEnvelope, block.envelopeWidth);
                }
            }
        }

        // Also check via direct parent union lookup
        const focusUnion = model.unions.get(focusBlock.rootUnionId);
        if (focusUnion) {
            const husbandParent = model.childToParentUnion.get(focusUnion.partnerA);
            if (husbandParent) {
                for (const [, b] of blocks) {
                    if (b.rootUnionId === husbandParent) {
                        husbandEnvelope = Math.max(husbandEnvelope, b.envelopeWidth);
                        break;
                    }
                }
            }
            if (focusUnion.partnerB) {
                const wifeParent = model.childToParentUnion.get(focusUnion.partnerB);
                if (wifeParent) {
                    for (const [, b] of blocks) {
                        if (b.rootUnionId === wifeParent) {
                            wifeEnvelope = Math.max(wifeEnvelope, b.envelopeWidth);
                            break;
                        }
                    }
                }
            }
        }

        const ancestorTotal = husbandEnvelope > 0 && wifeEnvelope > 0
            ? husbandEnvelope + wifeEnvelope + config.horizontalGap
            : husbandEnvelope + wifeEnvelope;

        focusBlock.envelopeWidth = Math.max(focusBlock.width, ancestorTotal);
        focusBlock.leftExtent = focusBlock.envelopeWidth / 2;
        focusBlock.rightExtent = focusBlock.envelopeWidth / 2;
    }
}

// ==================== BRANCH COMPUTATION ====================

/**
 * Compute branch structure for sibling family separation.
 *
 * Algorithm:
 * 1. Find focus block (side='BOTH', generation=0)
 * 2. If focus has 2+ childBlockIds, each child defines a top-level branch
 * 3. Recursively: if a block has 2+ childBlockIds, create sub-branches
 * 4. Single-child blocks stay in parent's branch (no sub-branch)
 * 5. Ancestor blocks (gen < 0) have branchId = null
 */
function computeBranches(
    blocks: Map<FamilyBlockId, FamilyBlock>,
    _unionToBlock: Map<UnionId, FamilyBlockId>,
    model: LayoutModel
): {
    branches: Map<BranchId, SiblingFamilyBranch>;
    blockToBranch: Map<FamilyBlockId, BranchId>;
    unionToBranch: Map<UnionId, BranchId>;
    topLevelBranchIds: BranchId[];
    parentUnionToBranches: Map<UnionId, BranchId[]>;
} {
    const branches = new Map<BranchId, SiblingFamilyBranch>();
    const blockToBranch = new Map<FamilyBlockId, BranchId>();
    const unionToBranch = new Map<UnionId, BranchId>();
    const topLevelBranchIds: BranchId[] = [];
    const parentUnionToBranches = new Map<UnionId, BranchId[]>();

    // Find focus block
    let focusBlock: FamilyBlock | null = null;
    for (const [, block] of blocks) {
        if (block.side === 'BOTH' && block.generation === 0) {
            focusBlock = block;
            break;
        }
    }

    if (!focusBlock || focusBlock.childBlockIds.length < 2) {
        // No branches needed: 0 or 1 children = no separation
        return { branches, blockToBranch, unionToBranch, topLevelBranchIds, parentUnionToBranches };
    }

    // Create top-level branches for each child of the focus block
    const focusUnionId = focusBlock.rootUnionId;
    const branchIds: BranchId[] = [];

    for (let i = 0; i < focusBlock.childBlockIds.length; i++) {
        const childBlockId = focusBlock.childBlockIds[i];
        const childBlock = blocks.get(childBlockId);
        if (!childBlock) continue;

        // Find the person who defines this branch
        const childUnion = model.unions.get(childBlock.rootUnionId);
        if (!childUnion) continue;

        // Determine childPersonId: find which of the union's persons is a child of focusUnion
        const focusUnion = model.unions.get(focusUnionId);
        let childPersonId: PersonId | null = null;
        if (focusUnion) {
            for (const cid of focusUnion.childIds) {
                if (cid === childUnion.partnerA || cid === childUnion.partnerB) {
                    childPersonId = cid;
                    break;
                }
            }
        }
        if (!childPersonId) {
            childPersonId = childUnion.partnerA;
        }

        const branchId = toBranchId(`branch_${focusUnionId}_${i}`);

        const branch: SiblingFamilyBranch = {
            id: branchId,
            parentUnionId: focusUnionId,
            rootBlockId: childBlockId,
            childPersonId,
            siblingIndex: i,
            blockIds: new Set(),
            unionIds: new Set(),
            minX: 0,
            maxX: 0,
            envelopeWidth: 0,
            childBranchIds: [],
            parentBranchId: null,
            generation: childBlock.generation
        };

        branches.set(branchId, branch);
        branchIds.push(branchId);

        // Recursively collect all blocks in this branch
        collectBranchBlocks(childBlockId, branchId, branch, blocks, model, branches, blockToBranch, unionToBranch, parentUnionToBranches);
    }

    topLevelBranchIds.push(...branchIds);
    parentUnionToBranches.set(focusUnionId, [...branchIds]);

    return { branches, blockToBranch, unionToBranch, topLevelBranchIds, parentUnionToBranches };
}

/**
 * Recursively collect all blocks belonging to a branch.
 * If a block has 2+ children, creates sub-branches.
 * If a block has 1 child, the child remains in the same branch.
 */
function collectBranchBlocks(
    blockId: FamilyBlockId,
    branchId: BranchId,
    branch: SiblingFamilyBranch,
    blocks: Map<FamilyBlockId, FamilyBlock>,
    model: LayoutModel,
    branches: Map<BranchId, SiblingFamilyBranch>,
    blockToBranch: Map<FamilyBlockId, BranchId>,
    unionToBranch: Map<UnionId, BranchId>,
    parentUnionToBranches: Map<UnionId, BranchId[]>
): void {
    const block = blocks.get(blockId);
    if (!block) return;

    // Skip ancestor blocks
    if (block.generation < 0) return;

    // Assign this block to the branch
    branch.blockIds.add(blockId);
    branch.unionIds.add(block.rootUnionId);
    block.branchId = branchId;
    blockToBranch.set(blockId, branchId);
    unionToBranch.set(block.rootUnionId, branchId);

    // Process children
    if (block.childBlockIds.length === 0) {
        // Leaf block — nothing more to do
        return;
    }

    if (block.childBlockIds.length === 1) {
        // Single child — stays in the same branch (no sub-branch)
        collectBranchBlocks(
            block.childBlockIds[0], branchId, branch,
            blocks, model, branches, blockToBranch, unionToBranch, parentUnionToBranches
        );
        return;
    }

    // 2+ children — create sub-branches
    const parentUnionId = block.rootUnionId;
    const subBranchIds: BranchId[] = [];

    for (let i = 0; i < block.childBlockIds.length; i++) {
        const childBlockId = block.childBlockIds[i];
        const childBlock = blocks.get(childBlockId);
        if (!childBlock) continue;

        // Find the person who defines this sub-branch
        const childUnion = model.unions.get(childBlock.rootUnionId);
        if (!childUnion) continue;

        const parentUnion = model.unions.get(parentUnionId);
        let childPersonId: PersonId | null = null;
        if (parentUnion) {
            for (const cid of parentUnion.childIds) {
                if (cid === childUnion.partnerA || cid === childUnion.partnerB) {
                    childPersonId = cid;
                    break;
                }
            }
        }
        if (!childPersonId) {
            childPersonId = childUnion.partnerA;
        }

        const subBranchId = toBranchId(`branch_${parentUnionId}_${i}`);

        const subBranch: SiblingFamilyBranch = {
            id: subBranchId,
            parentUnionId,
            rootBlockId: childBlockId,
            childPersonId,
            siblingIndex: i,
            blockIds: new Set(),
            unionIds: new Set(),
            minX: 0,
            maxX: 0,
            envelopeWidth: 0,
            childBranchIds: [],
            parentBranchId: branchId,
            generation: childBlock.generation
        };

        branches.set(subBranchId, subBranch);
        subBranchIds.push(subBranchId);

        // Sub-branch blocks are ALSO part of the parent branch
        collectBranchBlocks(
            childBlockId, subBranchId, subBranch,
            blocks, model, branches, blockToBranch, unionToBranch, parentUnionToBranches
        );

        // Add sub-branch blocks to parent branch too
        for (const bid of subBranch.blockIds) {
            branch.blockIds.add(bid);
        }
        for (const uid of subBranch.unionIds) {
            branch.unionIds.add(uid);
        }
    }

    branch.childBranchIds.push(...subBranchIds);
    parentUnionToBranches.set(parentUnionId, [...subBranchIds]);
}

/**
 * Compute the envelope width for a single block.
 * The envelope is the total horizontal space needed for this block
 * plus all ancestors above it (the ancestor chain of its union's partners).
 */
export function computeSubtreeEnvelope(
    blockId: FamilyBlockId,
    blocks: Map<FamilyBlockId, FamilyBlock>,
    model: LayoutModel,
    config: LayoutConfig
): number {
    const block = blocks.get(blockId);
    if (!block) return 0;

    const union = model.unions.get(block.rootUnionId);
    if (!union) return block.width;

    // Find parent blocks for each partner
    let parentAEnvelope = 0;
    let parentBEnvelope = 0;

    const parentAUnionId = model.childToParentUnion.get(union.partnerA);
    if (parentAUnionId) {
        for (const [, b] of blocks) {
            if (b.rootUnionId === parentAUnionId) {
                parentAEnvelope = b.envelopeWidth;
                break;
            }
        }
    }

    if (union.partnerB) {
        const parentBUnionId = model.childToParentUnion.get(union.partnerB);
        if (parentBUnionId) {
            for (const [, b] of blocks) {
                if (b.rootUnionId === parentBUnionId) {
                    parentBEnvelope = b.envelopeWidth;
                    break;
                }
            }
        }
    }

    // Total parent contribution
    let parentContribution = 0;
    if (parentAEnvelope > 0 && parentBEnvelope > 0) {
        parentContribution = parentAEnvelope + parentBEnvelope + config.horizontalGap;
    } else {
        parentContribution = parentAEnvelope + parentBEnvelope;
    }

    return Math.max(block.width, parentContribution);
}

/**
 * Determine the left/right partner assignment for a union.
 * Partners are already ordered in the UnionNode (partnerA = left, partnerB = right).
 */
export function assignPartnerSides(
    unionId: UnionId,
    model: LayoutModel
): { leftPartnerId: PersonId; rightPartnerId: PersonId | null } {
    const union = model.unions.get(unionId);
    if (!union) {
        throw new Error(`Union ${unionId} not found`);
    }
    return {
        leftPartnerId: union.partnerA,
        rightPartnerId: union.partnerB
    };
}

/**
 * Get total width needed for layout.
 */
export function getTotalWidth(measured: FamilyBlockModel): number {
    if (measured.rootBlockIds.length > 0) {
        const rootBlock = measured.blocks.get(measured.rootBlockIds[0]);
        if (rootBlock) return rootBlock.width;
    }

    // Fallback: sum of all root subtree widths
    let maxWidth = 0;
    for (const [unionId, gen] of measured.genModel.unionGen) {
        if (gen === measured.genModel.minGen) {
            const width = measured.subtreeWidth.get(unionId) ?? 0;
            maxWidth = Math.max(maxWidth, width);
        }
    }
    return maxWidth;
}
