/**
 * Layout Pipeline Types
 * Complete type definitions for the 8-step layout pipeline.
 */

import { PersonId, PartnershipId, StromData, LayoutConfig, Position, Gender } from '../../types.js';
import type { ViewLink } from '../../view-links.js';

// ==================== DISPLAY POLICY ====================

/** Controls how multiple partnerships are displayed in the layout */
export interface DisplayPolicy {
    mode: 'standard' | 'expanded';
    /** Person IDs whose all partnerships should be shown inline as a PartnerChain */
    expandedPersonIds?: Set<PersonId>;
    /**
     * Deep-ancestor person IDs whose extra partnerships are shown inline as
     * APPENDAGE cards: the partner and partnership are added to the
     * selection, but the extra union's children are NOT pulled in.
     */
    appendagePersonIds?: Set<PersonId>;
    /**
     * Chain persons whose chain takes only some of their unions of the
     * selection (the "▸ ∞" of a person shown with one partner,
     * PipelineInput.showPartnerUnions): besides the union drawn before, only
     * the listed partnerships join the chain; the others stay undrawn, as
     * the standard mode leaves them.
     */
    chainPartnershipsOf?: Map<PersonId, Set<PartnershipId>>;
    /** Auto-expand all partnerships for direct-line persons at every generation (default: true) */
    autoExpand?: boolean;
    /**
     * Restrict auto-expansion to the focus person's BLOOD LINE (focus +
     * descendants). Partners of descendants keep their card, but their OTHER
     * unions and those unions' children (step-relatives) are not pulled in.
     * Used by the descendants view in its default "lineage only" mode.
     */
    expandLineageOnly?: boolean;
    /**
     * How the partners of a partner chain stand around the shared person
     * (T13). 'chronological' (default): when no partner of the person has
     * parents in view, in the order of the marriages left to right
     * (compareMarriages), the older half of the unions left of the person,
     * the newer right, the primary union next to the person. 'compact': all
     * extra partners on the outer side of the primary couple (a man's left
     * of him, nearest first; a woman's right of her), the layout before T13.
     */
    partnerOrder?: PartnerOrder;
    /**
     * Chain persons whose chain keeps the compact order whatever
     * partnerOrder says: chains made only by things shown in place (the
     * children tab, the "▸ ∞" pill), set by runLayoutPipeline.
     */
    compactChainPersonIds?: Set<PersonId>;
}

/** Order of the partners in a partner chain (DisplayPolicy.partnerOrder). */
export type PartnerOrder = 'chronological' | 'compact';

export const DEFAULT_DISPLAY_POLICY: DisplayPolicy = { mode: 'standard' };

/** Chain of unions sharing one person, laid out horizontally */
export interface PartnerChain {
    /** The person shared across all unions in the chain */
    sharedPersonId: PersonId;
    /** Union IDs in the chain: the primary union first, then the others in the order of the marriages */
    unionIds: UnionId[];
    /**
     * All unions of the chain in the order of the marriages (the primary one
     * at its place), when the chronological partner order may apply
     * (DisplayPolicy.partnerOrder); absent for 'compact' and for a chain
     * merged from the chains of several persons.
     */
    chronologicalUnionIds?: UnionId[];
    /** Step 4 placed the partners in the chronological order, other than the compact one */
    chronologicalOrderUsed?: boolean;
    /** Total width of the chain couple row */
    width: number;
    /** X position of the shared person's card center */
    sharedPersonCenterX: number;
}

// ==================== BRANDED TYPES ====================

/** Branded type for Union IDs - atomic layout unit */
export type UnionId = string & { readonly __brand: 'UnionId' };

/** Helper to create a UnionId from string */
export function toUnionId(id: string): UnionId {
    return id as UnionId;
}

// ==================== STEP 1: SELECT SUBGRAPH ====================

/**
 * Input for selectSubgraph step.
 */
export interface SelectSubgraphInput {
    data: StromData;
    focusPersonId: PersonId;
    ancestorDepth: number;           // How many generations up (1 = parents, 2 = grandparents)
    descendantDepth: number;         // How many generations down
    includeSpouseAncestors: boolean; // Include ancestors of focus person's spouse
    includeParentSiblings: boolean;  // Include aunts/uncles (siblings of parents)
    includeParentSiblingDescendants: boolean; // Include cousins
}

/**
 * Output from selectSubgraph step.
 */
export interface GraphSelection {
    persons: Set<PersonId>;
    partnerships: Set<PartnershipId>;
    // For debug/diagnostics:
    focusPersonId: PersonId;
    maxAncestorGen: number;
    maxDescendantGen: number;
    /** Persons in the deepest shown descendant generation (and their partners):
     *  display expansion must not pull in their children (T19). */
    depthLimitPersons?: Set<PersonId>;
    /** Persons of the line reached at the ancestor depth whose parents lie beyond it (extendAncestorDepth). */
    ancestorLimitPersons?: Set<PersonId>;
}

// ==================== STEP 2: BUILD MODEL ====================

/**
 * Input for buildLayoutModel step.
 */
export interface BuildModelInput {
    data: StromData;
    selection: GraphSelection;
    focusPersonId: PersonId;
    displayPolicy?: DisplayPolicy;
}

/**
 * PersonNode - single person in the layout model.
 */
export interface PersonNode {
    id: PersonId;
    firstName: string;
    lastName: string;
    gender: Gender;
    birthDate?: string;
}

/**
 * UnionNode - atomic layout unit representing a couple (or single parent).
 * Partners NEVER split - this is the fundamental unit for layout.
 */
export interface UnionNode {
    id: UnionId;
    partnerA: PersonId;              // Always left (male or alphabetically first)
    partnerB: PersonId | null;       // Right partner (may be null for single parent)
    partnershipId: PartnershipId | null;
    childIds: PersonId[];            // Children of this union, sorted by birthDate then id
    /**
     * Visual partner order swap (pedigree collapse): set when partnerA's
     * parents are placed RIGHT of partnerB's parents — rendering each partner
     * on the side of their own parents avoids inherent line crossings.
     * Only affects card X extraction, not the logical A/B roles.
     */
    swapped?: boolean;
}

/**
 * ParentChildEdge - edge from parent union to child person.
 */
export interface ParentChildEdge {
    parentUnionId: UnionId;
    childPersonId: PersonId;
}

/**
 * LayoutModel - the graph representation built from StromData.
 * This is the core data structure used by subsequent pipeline steps.
 */
export interface LayoutModel {
    persons: Map<PersonId, PersonNode>;
    unions: Map<UnionId, UnionNode>;
    edges: ParentChildEdge[];
    // Helper maps:
    personToUnion: Map<PersonId, UnionId>;       // Which union contains a person
    childToParentUnion: Map<PersonId, UnionId>;  // Parent union of a child
    // Partner chains (expanded display mode):
    partnerChains: Map<PersonId, PartnerChain>;
    /** "?" stand-ins laid out as a slot of a partner chain but not emitted:
     *  their children's line starts at the known parent's card (T11). */
    hiddenPersonIds?: Set<PersonId>;
    /**
     * Ancestors' siblings shown in place that belong on the inner side of
     * the pedigree (set by Phase B of step 6; see InnerSiblingRun).
     */
    innerSiblingRuns?: InnerSiblingRun[];
}

/**
 * Siblings of an ancestor (gen <= -2, shown in place with a parent's
 * children tab) that would stand on the inner side of the pedigree: the
 * person is a man on the female side of their child (the child is the wife
 * of their couple) or a woman on the male side. With the partner's parents
 * out of view the row reads person, partner, siblings (mirrored for a
 * woman) and the parents' line runs over the partner's card
 * (`besidePartner`); with the partner's parents in view the siblings keep
 * the place beside the person, between the couple and the rest of the
 * pedigree, and the line to the couple's child grows long — folding the
 * partner's ancestors (PipelineInput.foldAncestorsOf) frees the place.
 */
export interface InnerSiblingRun {
    /** The ancestor whose siblings are shown. */
    personId: PersonId;
    /** Their partner in the direct-line couple. */
    partnerId: PersonId;
    /** true: laid out beyond the partner; false: the partner's parents are in view. */
    besidePartner: boolean;
}

// ==================== STEP 3: ASSIGN GENERATIONS ====================

/**
 * Input for assignGenerations step.
 */
export interface AssignGenInput {
    model: LayoutModel;
    focusPersonId: PersonId;
}

/**
 * GenerationBandInfo - persons and unions at a specific generation.
 */
export interface GenerationBandInfo {
    persons: PersonId[];
    unions: UnionId[];
}

/**
 * GenerationalModel - model with generation assignments.
 */
export interface GenerationalModel {
    model: LayoutModel;
    personGen: Map<PersonId, number>;
    unionGen: Map<UnionId, number>;
    genBands: Map<number, GenerationBandInfo>;
    minGen: number;  // Oldest ancestors (negative)
    maxGen: number;  // Youngest descendants (positive)
    /** A couple of two generations got its lost children back (4-measure buildSkippedChildren): people stand further down than the row under their parents. */
    rowsLowered?: boolean;
}

// ==================== STEP 4: MEASURE SUBTREES ====================

/**
 * Input for measureSubtrees step.
 */
export interface MeasureInput {
    genModel: GenerationalModel;
    config: LayoutConfig;
    focusPersonId?: PersonId;
    /** See PipelineInput.expandChildrenOf. */
    expandChildrenOf?: readonly PersonId[];
    /**
     * Persons whose parents are shown in place (PipelineInput.extraDepthFor):
     * a listed person whose parents are selected but got no block (the
     * person's own branch was built as a family's descendants) gets the
     * ancestors built from their own union.
     */
    parentsInPlaceFor?: readonly PersonId[];
}

/**
 * MeasuredModel - model with width measurements.
 */
export interface MeasuredModel {
    genModel: GenerationalModel;
    personWidth: Map<PersonId, number>;    // Always cardWidth
    unionWidth: Map<UnionId, number>;      // cardWidth*2 + partnerGap (or cardWidth for single)
    subtreeWidth: Map<UnionId, number>;    // Width of entire subtree under union
}

// ==================== FAMILY BLOCK TYPES ====================

/** Branded type for Branch IDs */
export type BranchId = string & { readonly __brand: 'BranchId' };

/** Helper to create a BranchId from string */
export function toBranchId(id: string): BranchId {
    return id as BranchId;
}

/** Branded type for FamilyBlock IDs */
export type FamilyBlockId = string & { readonly __brand: 'FamilyBlockId' };

/** Helper to create a FamilyBlockId from string */
export function toFamilyBlockId(id: string): FamilyBlockId {
    return id as FamilyBlockId;
}

/** Which side of the focus this block belongs to */
export type BlockSide = 'HUSBAND' | 'WIFE' | 'BOTH';

/**
 * FamilyBlock - atomic layout unit representing a union and its subtree.
 * Blocks form a tree structure rooted at the focus union.
 * All positions within a block are rigid - the block moves as a whole.
 */
export interface FamilyBlock {
    id: FamilyBlockId;
    rootUnionId: UnionId;
    childBlockIds: FamilyBlockId[];
    parentBlockId: FamilyBlockId | null;
    side: BlockSide;
    generation: number;
    branchId: BranchId | null;  // null for focus block and ancestor blocks

    // Measurements (computed bottom-up)
    width: number;            // max(coupleWidth, childrenWidth)
    coupleWidth: number;      // cardWidth*2+partnerGap or cardWidth for single
    childrenWidth: number;    // sum(child.width) + gaps

    // Envelope measurements (computed bottom-up after width measurement)
    envelopeWidth: number;    // Total width needed for block + all ancestors above it
    leftExtent: number;       // Distance from xCenter to left edge of envelope
    rightExtent: number;      // Distance from xCenter to right edge of envelope

    // Positions (set during placement, modified during constraints)
    xLeft: number;
    xRight: number;
    xCenter: number;

    // Anchors (for routing)
    husbandAnchorX: number;   // Center X of partnerA card
    wifeAnchorX: number;      // Center X of partnerB card (or =husband if single)
    childrenCenterX: number;  // Center of children span
    coupleCenterX: number;    // Midpoint of couple (stem point)

    // Partner chain info (expanded display mode)
    chainInfo?: {
        chainPersonId: PersonId;         // Shared person in the chain
        unionIds: UnionId[];             // Ordered union IDs in this chain
        personOrder: PersonId[];         // All unique persons left-to-right
        personPositions: Map<PersonId, number>;  // CARD X center for each person in chain
        // Slot midpoints — anchor for each union's children (a card may
        // gravitate toward the spouse within its slot, so card centers and
        // children anchors differ)
        personSlotCenters: Map<PersonId, number>;
        unionChildBlockIds: Map<UnionId, FamilyBlockId[]>;
        // Persons whose chain union has child blocks — their card must stay
        // within its own slot (stem above children) during gravitation
        personsWithChildren: Set<PersonId>;  // Child blocks per chain union
        personSlotWidths: Map<PersonId, number>;  // Slot width per person (>= cardWidth)
        // Primary union partners: they share ONE combined slot area (cards stay
        // adjacent at its center) sized for the primary union's children, so
        // extra partners are pushed outside the primary subtree span
        primaryCouple?: PersonId[];
    };
}

/**
 * FamilyBlockModel - extends MeasuredModel with FamilyBlock structure.
 * Provides both block-based layout data and legacy width maps for backward compatibility.
 */
export interface FamilyBlockModel extends MeasuredModel {
    blocks: Map<FamilyBlockId, FamilyBlock>;
    rootBlockIds: FamilyBlockId[];
    unionToBlock: Map<UnionId, FamilyBlockId>;
}

// ==================== SIBLING FAMILY BRANCH ====================

/**
 * SiblingFamilyBranch - represents one child's family subtree as an exclusive X corridor.
 * Each branch owns a contiguous X interval that must not be violated by other branches.
 */
export interface SiblingFamilyBranch {
    id: BranchId;
    parentUnionId: UnionId;        // Parent union whose children define branches
    rootBlockId: FamilyBlockId;    // Block of the child that roots this branch
    childPersonId: PersonId;       // Person defining this branch
    siblingIndex: number;          // Order by birthDate then ID (0-based)
    blockIds: Set<FamilyBlockId>;  // All blocks in this branch (recursively)
    unionIds: Set<UnionId>;        // All unions in this branch
    minX: number;                  // Left boundary of corridor
    maxX: number;                  // Right boundary of corridor
    envelopeWidth: number;         // Total width needed by this branch
    childBranchIds: BranchId[];    // Sub-branches (recursive)
    parentBranchId: BranchId | null; // null for top-level
    generation: number;            // Generation of root block
}

/**
 * BranchModel - extends FamilyBlockModel with branch separation data.
 * Provides corridor information for sibling family separation.
 */
export interface BranchModel extends FamilyBlockModel {
    branches: Map<BranchId, SiblingFamilyBranch>;
    blockToBranch: Map<FamilyBlockId, BranchId>;
    unionToBranch: Map<UnionId, BranchId>;
    topLevelBranchIds: BranchId[];
    parentUnionToBranches: Map<UnionId, BranchId[]>;
    /** The persons of MeasureInput.parentsInPlaceFor whose parents' block was built from their own union; absent when none. */
    parentsBuiltInPlace?: PersonId[];
    /** Persons in a block whose parents' union is laid out but has no block (their branch was built as descendants); absent when none. */
    parentsWithoutBlock?: PersonId[];
}

// ==================== STEP 5: PLACE X ====================

/**
 * Input for placeX step.
 */
export interface PlaceXInput {
    measured: MeasuredModel;
    config: LayoutConfig;
}

/**
 * PlacedModel - model with X positions assigned.
 */
export interface PlacedModel {
    measured: MeasuredModel;
    personX: Map<PersonId, number>;     // X position (left edge) of person card
    unionX: Map<UnionId, number>;       // Center X of union
}

// ==================== STEP 6: APPLY CONSTRAINTS ====================

/**
 * Input for applyConstraints step.
 */
export interface ConstraintsInput {
    placed: PlacedModel;
    config: LayoutConfig;
    maxIterations: number;   // Default 20
    tolerance: number;       // Default 0.5px
    stopAfterPhase?: 'A' | 'B';
    focusPersonId?: PersonId;
    /** See PipelineInput.expandChildrenOf. */
    expandChildrenOf?: readonly PersonId[];
}

/**
 * ConstrainedModel - model after constraint solving.
 */
export interface ConstrainedModel {
    placed: PlacedModel;     // With updated X positions
    iterations: number;
    finalMaxViolation: number;
}

// ==================== STEP 7: ROUTE EDGES ====================

/**
 * Input for routeEdges step.
 */
export interface RouteEdgesInput {
    constrained: ConstrainedModel;
    config: LayoutConfig;
    /** The focus person: their line (ancestors, descendants) keeps its lines when another can be omitted. */
    focusPersonId?: PersonId;
}

/**
 * ChildDrop - vertical line from bus to a child.
 */
export interface ChildDrop {
    personId: PersonId;
    x: number;
    topY: number;       // = busY
    bottomY: number;    // Top of child card
    /** View layer (see LayoutViewLayer): the drop exists only in the view, or is inside a shown family. */
    view?: ViewLineFlag;
}

/**
 * Connection - polyline connecting a union to its children.
 * Uses bus routing: stem → connector → horizontal branch → vertical drops.
 *
 * The bus (branch) covers ONLY the range of children drops.
 * If stemX is outside bus range, a horizontal connector joins them.
 * Connectors may be on different Y lanes to avoid overlapping.
 */
export interface Connection {
    unionId: UnionId;
    stemX: number;           // X center of union (where stem comes down)
    stemTopY: number;        // Partner line of the couple, or stemPersonId's card bottom
    /**
     * Set when the stem starts at the bottom of this person's card: a single
     * parent, a marriage chain's extra partner, a parent beside a hidden "?"
     * stand-in. Unset: the stem starts on the couple's partner line.
     */
    stemPersonId?: PersonId;
    stemBottomY: number;     // = connectorY (where stem meets connector)
    branchY: number;         // Horizontal line Y (bus over children)
    branchLeftX: number;     // Left extent of branch (min of drops)
    branchRightX: number;    // Right extent of branch (max of drops)
    // Horizontal connector from stem to bus (if stemX outside bus range)
    connectorFromX: number;  // = stemX
    connectorToX: number;    // = nearest bus edge, or stemX if within range
    connectorY: number;      // Y of connector (may differ from branchY for lane allocation)
    drops: ChildDrop[];      // Vertical drops to children
    /**
     * View layer: `virtual` = every drop is a link's line (the whole line
     * exists only in the view); `ghost` = the line of a shown family's own
     * parents (its drops are `ghost`, a drop to a link's anchor `virtual`).
     */
    view?: ViewLineFlag;
}

/**
 * SpouseLine - horizontal line connecting partners in a union.
 */
export interface SpouseLine {
    unionId: UnionId;
    person1Id: PersonId;
    person2Id: PersonId;
    partnershipId: PartnershipId | null;
    y: number;               // Center Y of cards
    xMin: number;            // Right edge of left card
    xMax: number;            // Left edge of right card
    /** View layer: `virtual` = the two are a couple only in the view; `ghost` = a couple of a shown family. */
    view?: ViewLineFlag;
}

/**
 * OmittedEdge - a parent-child line step 7 did not draw: it could not be
 * routed without crossing, running along or touching lines of other families
 * (omitUnroutableDrops). The child's card links to its parents instead, and
 * the parents' cards to the child.
 */
export interface OmittedEdge {
    unionId: UnionId;
    childId: PersonId;
    /** The shown parents (one or two; never a hidden "?" stand-in). */
    parentIds: PersonId[];
    /** The parent whose card the line would have left (Connection.stemPersonId). */
    stemPersonId?: PersonId;
    /** View layer (as ChildDrop.view): the omitted line exists only in the view, or is inside a shown family. */
    view?: ViewLineFlag;
}

/**
 * RoutedModel - model with connection routing complete.
 */
export interface RoutedModel {
    constrained: ConstrainedModel;
    connections: Connection[];
    spouseLines: SpouseLine[];
    /** Lines not drawn (see OmittedEdge); absent when every line was drawn. */
    omittedEdges?: OmittedEdge[];
    /**
     * Dense spacing only (LayoutConfig.dense): px added to the gap below a
     * generation whose buses need more lanes than one above and one below
     * the gap's middle (bands.ts); absent when no gap grew.
     */
    gapExtra?: ReadonlyMap<number, number>;
}

// ==================== STEP 8: EMIT RESULT ====================

/**
 * Input for emitLayoutResult step.
 */
export interface EmitInput {
    routed: RoutedModel;
    config: LayoutConfig;
}

/**
 * LayoutDiagnostics - debug info from layout computation.
 */
export interface LayoutDiagnostics {
    totalPersons: number;
    totalUnions: number;
    generationRange: [number, number];
    iterations: number;
    branchCount?: number;
    validationPassed: boolean;
    errors: string[];
    // Debug phase info
    phasesRun?: ('A' | 'B' | 'C')[];  // Which phases were executed
    routedEdges?: boolean;            // Whether edge routing was performed
}

/**
 * LayoutResult - final output of the layout pipeline.
 */
export interface LayoutResult {
    positions: Map<PersonId, Position>;
    connections: Connection[];
    spouseLines: SpouseLine[];
    diagnostics: LayoutDiagnostics;
    partnerChains?: Map<PersonId, PartnerChain>;
    /**
     * Generation bands top to bottom (set by runLayoutPipeline). Every card
     * of a generation has its top at the band's top; the band is as tall as
     * its tallest card (LayoutConfig.personHeights), verticalGap between bands
     * (plus gapExtra below a generation in the dense spacing).
     */
    bands?: GenerationBand[];
    /** See RoutedModel.gapExtra (generation → px added to the gap below it); absent when no gap grew. */
    gapExtra?: ReadonlyMap<number, number>;
    /** The view links laid out (PipelineInput.viewLinks); absent when none was applied. */
    viewLayer?: LayoutViewLayer;
    /** Parent-child lines not drawn (see OmittedEdge); absent when every line was drawn. */
    omittedEdges?: OmittedEdge[];
    /** See InnerSiblingRun; absent when no ancestor's siblings belong on the inner side. */
    innerSiblingRuns?: InnerSiblingRun[];
    /**
     * Drawn persons of the line whose parents are out of view only because
     * of the ancestor depth (their "▸ parents" shows them in place,
     * PipelineInput.extraDepthFor); absent when there is none.
     */
    ancestorDepthEdge?: PersonId[];
    /**
     * The persons of PipelineInput.extraDepthFor whose parents the view
     * shows one generation above the depth, or built above their card
     * (parentsNotBuilt; the others' parents are in view without it, or the
     * person is not); absent when there is none.
     */
    extraDepthDrawn?: PersonId[];
    /**
     * Drawn persons whose parents are selected (within the depth) but not
     * drawn: the person stands in a branch the layout built as a family's
     * descendants (a pedigree collapse: the second line of shared ancestors,
     * the partners married into it), so their own ancestors got no place.
     * Their "▸ parents" shows them in place (PipelineInput.extraDepthFor)
     * as for an ancestor at the edge of the depth; absent when there is none.
     */
    parentsNotBuilt?: PersonId[];
}

/**
 * A line's part in the view layer: `virtual` exists only because of a link
 * "linked in the view only", `ghost` belongs to a family it shows.
 */
export type ViewLineFlag = 'ghost' | 'virtual';

/** What the view layer added to a layout (src/layout/pipeline/view-layer.ts). */
export interface LayoutViewLayer {
    /** The links laid out, in order. */
    links: ViewLink[];
    /** The laid out people of the shown families. */
    ghostIds: Set<PersonId>;
    /** Every person of a shown family (laid out or not) → the link that shows it. */
    ghostOf: Map<PersonId, ViewLink>;
    /** The data the layout saw (the tree's data with the links applied; never stored). */
    data: StromData;
}

/**
 * One generation's horizontal band. `generation` counts from the focus
 * person's generation (0); ancestors are negative.
 */
export interface GenerationBand {
    generation: number;
    top: number;
    height: number;
}

// ==================== PIPELINE ORCHESTRATION ====================

/**
 * Full pipeline input combining all configuration.
 */
export interface PipelineInput {
    data: StromData;
    focusPersonId: PersonId;
    config: LayoutConfig;
    // Selection policy:
    ancestorDepth: number;
    descendantDepth: number;
    includeSpouseAncestors: boolean;
    includeParentSiblings: boolean;
    includeParentSiblingDescendants: boolean;
    // Constraint solver:
    maxIterations?: number;
    tolerance?: number;
    // Display policy:
    displayPolicy?: DisplayPolicy;
    /**
     * Links "linked in the view only" to lay out as if real (the drawn ones:
     * activeViewLinks). Only the Family and Descendants views pass them; the
     * outputs (poster, book, print) never do.
     */
    viewLinks?: readonly ViewLink[];
    /** false: lay out without the view links even when given (the outputs' switch). Default true. */
    includeView?: boolean;
    /**
     * Persons whose children the view shows in place (the card's "children"
     * tab): every union of a person in the selection adds its partner and its
     * children (without the children's own partners or descendants).
     */
    expandChildrenOf?: readonly PersonId[];
    /**
     * Persons whose ancestors are not drawn for now, to make room for
     * children shown in place (planShownChildrenFolding): their parents and
     * everyone the view reaches only through them. Applied only together
     * with expandChildrenOf (foldAncestorsInSelection).
     */
    foldAncestorsOf?: readonly PersonId[];
    /**
     * Persons of the line whose parents the view shows in place although they
     * lie beyond the ancestor depth (the "▸ parents" of an ancestor at the
     * edge of the depth): one generation more for that branch alone, the
     * parents only — never their other children (the person's siblings) nor
     * anything hanging on those, which come with expandChildrenOf the parents
     * (extendAncestorDepth). A listed person whose parents are selected but
     * not drawn (LayoutResult.parentsNotBuilt: a pedigree collapse) gets
     * the parents' block built above their own card instead, with the
     * selected ancestors above it (MeasureInput.parentsInPlaceFor). Other
     * listed persons are skipped.
     */
    extraDepthFor?: readonly PersonId[];
    /**
     * Persons whose other partners the view shows in place (the "▸ ∞" pill):
     * each partner of a union without children who is not in the selection
     * joins it with the partnership, as another marriage in the person's
     * partner chain, on the side away from the partner drawn already
     * (showPartnersInSelection). Listed persons not in the selection are
     * skipped.
     */
    showPartnersOf?: readonly PersonId[];
    /**
     * The marriages a "▸ ∞" shows in place on a child shown in place in the
     * standard display (round 5 §36), listed instead of the person in
     * showPartnersOf: for each union, of a person in the selection, whose
     * other partner is not in it, the partner joins with the partnership and,
     * for a union with children, its children (as the person's children tab
     * brings that union, expandChildrenInSelection), before the children
     * shown come with their one partner, so a child shown in place stands
     * with the partner of a marriage with children in view rather than the
     * partner of the first marriage (the partners are exchanged). A person
     * who then stands in more than one union is a partner chain.
     */
    showPartnerUnions?: readonly PartnershipId[];
    /**
     * "Hide others" of the window's selection (spec 098 §8): only these
     * persons are laid out, the focus always with them. The filter applies
     * to the persons the view would draw without it (its focus, depths and
     * in-place expansions), never more: those of the set are collected for
     * the layout and laid out anew (lines only between persons both drawn).
     * Persons the focus's own layout does not reach stand in the rows of
     * their generations beside it, in the order the whole view gives them
     * (src/layout/pipeline/person-filter.ts).
     */
    personFilter?: ReadonlySet<PersonId>;
    /**
     * With personFilter (spec 189 K1.13 §1.2): the paths that join the
     * selection to the focus (src/selection-reach.ts). The whole view the
     * filter applies to draws more: `expandChildrenOf` and `extraDepthFor`
     * join the input's own (the same channel as the cards' tabs, so the
     * persons on the paths stand in the order of a view that draws them),
     * and `loose` (persons no path reaches) stand in the row whose persons
     * were born nearest their year (no year: the focus's row), right of
     * everyone, each laid out in a group of its own. Without personFilter
     * it does nothing.
     */
    filterReach?: FilterReach;
    /**
     * View mode (spec 153 §2, A2): no "?" card is drawn, a childless "?"
     * marriage and a "?" with data of its own left out too
     * (src/layout/pipeline/placeholders.ts).
     */
    browse?: boolean;
}

/** The paths of a selection laid out with "Hide others" (PipelineInput.filterReach). */
export interface FilterReach {
    expandChildrenOf: readonly PersonId[];
    extraDepthFor: readonly PersonId[];
    loose: readonly PersonId[];
}

// ==================== ANCESTOR CLUSTER ====================

/**
 * AncestorCluster - represents a rigid block of ancestors that must move together.
 *
 * For any union U in a negative generation (ancestors), the AncestorCluster(U)
 * is the set of all unions and persons in the ancestor branch above U.
 *
 * Key invariant: relative X positions within a cluster MUST NOT change.
 * The cluster can only be shifted as a whole by a single deltaX.
 */
export interface AncestorCluster {
    /** Union from which the cluster originates (closest to focus) */
    rootUnionId: UnionId;
    /** All unions in this cluster (parents, grandparents, etc.) */
    unionIds: Set<UnionId>;
    /** All persons in this cluster */
    personIds: Set<PersonId>;
}

// ==================== VALIDATION ====================

/**
 * ValidationResult for checking layout invariants.
 */
export interface ValidationResult {
    passed: boolean;
    errors: string[];
}

// ==================== LEGACY COMPATIBILITY ====================

/**
 * SelectionPolicy - legacy interface for backwards compatibility.
 * Maps to SelectSubgraphInput fields.
 */
export interface SelectionPolicy {
    ancestorDepth: number;
    descendantDepth: number;
    includeAuntsUncles: boolean;
    includeCousins: boolean;
}

/**
 * LayoutEngine - legacy interface for backwards compatibility.
 */
export interface LayoutEngine {
    layout(request: LayoutRequest): LayoutResult;
}

/**
 * LayoutRequest - legacy interface for backwards compatibility.
 */
export interface LayoutRequest {
    data: StromData;
    focusPersonId: PersonId;
    policy: SelectionPolicy;
    config: LayoutConfig;
    displayPolicy?: DisplayPolicy;
    /** See PipelineInput.viewLinks. */
    viewLinks?: readonly ViewLink[];
    /** See PipelineInput.includeView. */
    includeView?: boolean;
    /** See PipelineInput.expandChildrenOf. */
    expandChildrenOf?: readonly PersonId[];
    /** See PipelineInput.foldAncestorsOf. */
    foldAncestorsOf?: readonly PersonId[];
    /** See PipelineInput.extraDepthFor. */
    extraDepthFor?: readonly PersonId[];
    /** See PipelineInput.showPartnersOf. */
    showPartnersOf?: readonly PersonId[];
    /** See PipelineInput.showPartnerUnions. */
    showPartnerUnions?: readonly PartnershipId[];
    /** See PipelineInput.personFilter. */
    personFilter?: ReadonlySet<PersonId>;
    /** See PipelineInput.filterReach. */
    filterReach?: FilterReach;
    /** See PipelineInput.browse. */
    browse?: boolean;
}
