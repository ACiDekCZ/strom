/**
 * The places of the parents, their siblings and all descendants in a large
 * tree (step 6, phase A).
 *
 * The passes of an ordinary tree keep the families of two branches apart as
 * boxes: a narrow branch gets the width of its widest generation all the way
 * up, and every pass compares all branches with each other. With thousands of
 * families the tree grew to tens of millions of pixels, the children far from
 * their parents, and took minutes. Here each family's subtree carries its
 * outline, the left and right edge in every generation, and is set against
 * the outline of its older siblings as near as it goes; the parents stand
 * over the middle of their children. Every subtree is placed once.
 *
 * The order of siblings, partners and generations is the ordinary one.
 */

import { LayoutConfig, PersonId } from '../../types.js';
import { FamilyBlock, FamilyBlockId, LayoutModel } from './types.js';
import { findChainExtraPartner, getBlockCardExtent } from './6-constraints.js';

/**
 * Above this many cards a tree is laid out as a large one. An ordinary family
 * tree, also one of 2 700 cards, stays as it has always been.
 */
export const LARGE_TREE_CARDS = 3000;

/** The first generation placed here: the focus's parents and their siblings. The ancestors above them are phase B's. */
const TOP = -1;

/** The edges of a subtree in every generation it has a card in, by generation (from TOP). */
interface Outline { left: number[]; right: number[] }

export function packSubtrees(
    blocks: Map<FamilyBlockId, FamilyBlock>,
    model: LayoutModel,
    personGen: ReadonlyMap<PersonId, number>,
    config: LayoutConfig
): void {
    /** How far a placed subtree moved that its descendants do not know of yet. */
    const pending = new Map<FamilyBlock, number>();
    const placed = new Set<FamilyBlock>();
    const shift = (block: FamilyBlock, by: number): void => {
        moveBlock(block, by);
        pending.set(block, (pending.get(block) ?? 0) + by);
    };
    const childrenOf = (block: FamilyBlock): FamilyBlock[] =>
        block.childBlockIds.flatMap(id => {
            const child = blocks.get(id);
            return child && child.parentBlockId === block.id && child.generation > block.generation ? [child] : [];
        });
    // The rows a family's cards stand in: its own, and another one for a
    // partner from a different generation (a marriage across generations)
    const rowsOf = (block: FamilyBlock): number[] => {
        const union = model.unions.get(block.rootUnionId);
        const ids = block.chainInfo?.personOrder ?? [union?.partnerA, union?.partnerB];
        const rows = new Set([block.generation]);
        for (const id of ids) rows.add((id && personGen.get(id)) ?? block.generation);
        return [...rows].map(gen => Math.max(0, gen - TOP));
    };

    const pack = (block: FamilyBlock): Outline => {
        placed.add(block);
        const children = inChainOrder(block, childrenOf(block).filter(child => !placed.has(child)), model);
        const outline: Outline = { left: [], right: [] };
        let first = Infinity, last = -Infinity;
        for (const child of children) {
            const below = pack(child);
            // A child more than one generation below its parents keeps its
            // column free up to them
            const card = getBlockCardExtent(child, model, config);
            for (let gen = child.generation - 1; gen > block.generation; gen--) widen(below, gen - TOP, card);
            const by = append(outline, below, config.horizontalGap);
            shift(child, by);
            first = Math.min(first, card.left + by);
            last = Math.max(last, card.right + by);
        }
        const rows = rowsOf(block);
        if (children.length > 0) {
            standOver(block, (first + last) / 2, model, config);
            moveBlock(block, clearOf(outline, rows, getBlockCardExtent(block, model, config), config.horizontalGap));
        }
        const card = getBlockCardExtent(block, model, config);
        for (const row of rows) widen(outline, row, card);
        return outline;
    };

    // The families whose parents are not placed here, from the left
    const roots = [...blocks.values()].filter(block => {
        if (block.generation < TOP) return false;
        const parent = block.parentBlockId === null ? undefined : blocks.get(block.parentBlockId);
        return !parent || parent.generation < TOP || parent.generation >= block.generation;
    }).sort((a, b) => a.xCenter - b.xCenter);
    const all: Outline = { left: [], right: [] };
    for (const root of roots) shift(root, append(all, pack(root), config.horizontalGap));

    // Each family learns once how far all its ancestors moved
    const settle = (block: FamilyBlock, by: number): void => {
        for (const child of childrenOf(block)) {
            if (by !== 0) moveBlock(child, by);
            settle(child, by + (pending.get(child) ?? 0));
        }
    };
    for (const root of roots) settle(root, pending.get(root) ?? 0);
}

function widen(outline: Outline, row: number, { left, right }: { left: number; right: number }): void {
    outline.left[row] = Math.min(outline.left[row] ?? Infinity, left);
    outline.right[row] = Math.max(outline.right[row] ?? -Infinity, right);
}

/** The outermost edge; rows without a card are holes. */
function edge(edges: number[], outer: (a: number, b: number) => number): number {
    return edges.reduce((a, b) => outer(a, b));
}

/** Sets `next` right of `outline`, a gap apart where they are nearest, and joins the two; returns how far `next` moved. */
function append(outline: Outline, next: Outline, gap: number): number {
    let by = -Infinity;
    next.left.forEach((left, row) => {
        if (outline.right[row] !== undefined) by = Math.max(by, outline.right[row] + gap - left);
    });
    // No row in common (only among the roots): beside everything so far
    if (by === -Infinity) by = outline.right.length > 0 ? edge(outline.right, Math.max) + gap - edge(next.left, Math.min) : 0;
    next.left.forEach((left, row) => widen(outline, row, { left: left + by, right: next.right[row] + by }));
    return by;
}

/**
 * How far the parents step aside from the middle of their children for a
 * descendant standing in their own row (a marriage across generations):
 * to the nearer side of it; 0 when the row is free.
 */
function clearOf(outline: Outline, rows: readonly number[], card: { left: number; right: number }, gap: number): number {
    let toLeft = 0, toRight = 0;
    for (const row of rows) {
        const left = outline.left[row], right = outline.right[row];
        if (left === undefined || card.right + gap <= left || card.left >= right + gap) continue;
        toLeft = Math.min(toLeft, left - gap - card.right);
        toRight = Math.max(toRight, right + gap - card.left);
    }
    return -toLeft < toRight ? toLeft : toRight;
}

function moveBlock(block: FamilyBlock, by: number): void {
    block.xLeft += by;
    block.xRight += by;
    block.xCenter += by;
    block.coupleCenterX += by;
    block.husbandAnchorX += by;
    block.wifeAnchorX += by;
    block.childrenCenterX += by;
    if (!block.chainInfo) return;
    for (const places of [block.chainInfo.personPositions, block.chainInfo.personSlotCenters]) {
        for (const [id, x] of places) places.set(id, x + by);
    }
}

/** The children in the order of the partners they are with (a partner chain), otherwise as they are. */
function inChainOrder(block: FamilyBlock, children: FamilyBlock[], model: LayoutModel): FamilyBlock[] {
    const chain = block.chainInfo;
    if (!chain || children.length < 2) return children;
    const primary = model.personToUnion.get(chain.chainPersonId);
    const place = new Map<FamilyBlockId, number>();
    for (const [unionId, ids] of chain.unionChildBlockIds) {
        const union = model.unions.get(unionId);
        if (!union) continue;
        const partner = unionId === primary ? null : findChainExtraPartner(union, chain, model) ?? union.partnerA;
        const at = partner === null
            ? mean([union.partnerA, union.partnerB].flatMap(id => id === null ? [] : [chain.personOrder.indexOf(id)]))
            : chain.personOrder.indexOf(partner);
        for (const id of ids) place.set(id, at);
    }
    return children.map((child, i) => ({ child, i, at: place.get(child.id) ?? 0 }))
        .sort((a, b) => a.at - b.at || a.i - b.i).map(c => c.child);
}

/** The couple, or the whole row of a partner chain, over `middle`. */
function standOver(block: FamilyBlock, middle: number, model: LayoutModel, config: LayoutConfig): void {
    const chain = block.chainInfo;
    if (!chain || chain.personPositions.size === 0) {
        moveBlock(block, middle - block.xCenter);
        return;
    }
    // The partners side by side: a slot as wide as each partner's children would part them
    const step = config.cardWidth + config.partnerGap;
    const from = middle - (chain.personOrder.length - 1) * step / 2;
    const primaryId = model.personToUnion.get(chain.chainPersonId);
    const primary = primaryId ? model.unions.get(primaryId) : undefined;
    const xOf = (i: number): number => from + i * step;
    const couple = primary ? [primary.partnerA, primary.partnerB].flatMap(id => id === null ? [] : [chain.personOrder.indexOf(id)]).filter(i => i >= 0) : [];
    const center = couple.length > 0 ? xOf(mean(couple)) : from;
    moveBlock(block, center - block.xCenter);
    chain.personOrder.forEach((id, i) => {
        chain.personPositions.set(id, xOf(i));
        chain.personSlotCenters.set(id, xOf(i));
    });
    block.childrenCenterX = middle;
}

const mean = (list: number[]): number => list.reduce((sum, x) => sum + x, 0) / Math.max(1, list.length);
