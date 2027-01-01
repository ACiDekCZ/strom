/**
 * Layout Validation
 *
 * Checks layout invariants:
 * 1. No card overlap
 * 2. No line crossings, collinear runs or T-touches between the lines of
 *    different families (line-geometry.ts, the check step 7 omits by)
 * 3. All positions within bounds
 * 4. All connections and omitted lines reference existing persons
 */

import { PersonId, Position, LayoutConfig } from '../../types.js';
import { personCardHeight } from '../../layout-config.js';
import { LayoutResult, ValidationResult } from './types.js';
import { layoutSegments, findLineViolations } from './line-geometry.js';

/**
 * Validate the final layout result.
 */
export function validateLayout(
    result: LayoutResult,
    config: LayoutConfig
): ValidationResult {
    const errors: string[] = [];

    // 1. Check for card overlaps
    const overlapErrors = checkCardOverlaps(result.positions, config);
    errors.push(...overlapErrors);

    // 2. Check that all connections reference existing persons
    const refErrors = checkConnectionReferences(result);
    errors.push(...refErrors);

    // 3. Check for negative positions
    const boundsErrors = checkBounds(result.positions);
    errors.push(...boundsErrors);

    // 4. Check for line crossings, collinear runs and T-touches
    const crossingErrors = checkLineCrossings(result);
    errors.push(...crossingErrors);

    return {
        passed: errors.length === 0,
        errors
    };
}

/**
 * Check for overlapping cards.
 */
function checkCardOverlaps(
    positions: Map<PersonId, Position>,
    config: LayoutConfig
): string[] {
    const errors: string[] = [];
    const posArray = Array.from(positions.entries());

    const minGap = config.horizontalGap / 2;

    // From the left, each card only with those that start within its width
    const byX = posArray.map((_, i) => i).sort((a, b) => posArray[a][1].x - posArray[b][1].x);
    const pairs: Array<[number, number]> = [];
    byX.forEach((i, at) => {
        const [id1, pos1] = posArray[i];
        for (let k = at + 1; k < byX.length; k++) {
            const j = byX[k], [id2, pos2] = posArray[j];
            if (pos1.x + (config.cardWidth + minGap) <= pos2.x) break;
            if (rectanglesOverlap(pos1, pos2, config.cardWidth,
                personCardHeight(config, id1), personCardHeight(config, id2), minGap)) {
                pairs.push(i < j ? [i, j] : [j, i]);
            }
        }
    });
    pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [i, j] of pairs) errors.push(`Card overlap: ${posArray[i][0]} and ${posArray[j][0]}`);

    return errors;
}

/**
 * Check if two cards overlap (with gap). Cards share the width; each has
 * its own height.
 */
function rectanglesOverlap(
    pos1: Position,
    pos2: Position,
    width: number,
    height1: number,
    height2: number,
    gap: number
): boolean {
    const w = width + gap;

    // Check if rectangles don't overlap
    if (pos1.x + w <= pos2.x) return false;  // pos1 is left of pos2
    if (pos2.x + w <= pos1.x) return false;  // pos2 is left of pos1
    if (pos1.y + height1 + gap <= pos2.y) return false;  // pos1 is above pos2
    if (pos2.y + height2 + gap <= pos1.y) return false;  // pos2 is above pos1

    return true;  // Rectangles overlap
}

/**
 * Check that all connection references are valid.
 */
function checkConnectionReferences(result: LayoutResult): string[] {
    const errors: string[] = [];
    const { positions, connections, spouseLines } = result;

    for (const conn of connections) {
        for (const drop of conn.drops) {
            if (!positions.has(drop.personId)) {
                errors.push(`Connection drop references missing person: ${drop.personId}`);
            }
        }
    }

    for (const line of spouseLines) {
        if (!positions.has(line.person1Id)) {
            errors.push(`Spouse line references missing person: ${line.person1Id}`);
        }
        if (!positions.has(line.person2Id)) {
            errors.push(`Spouse line references missing person: ${line.person2Id}`);
        }
    }

    // An omitted line links its child and its shown parents: all have cards
    for (const edge of result.omittedEdges ?? []) {
        if (!positions.has(edge.childId)) {
            errors.push(`Omitted line references missing child: ${edge.childId}`);
        }
        if (edge.parentIds.length === 0) {
            errors.push(`Omitted line to ${edge.childId} has no shown parent`);
        }
        for (const parentId of edge.parentIds) {
            if (!positions.has(parentId)) {
                errors.push(`Omitted line references missing parent: ${parentId}`);
            }
        }
    }

    return errors;
}

/**
 * Check that all positions are within valid bounds.
 */
function checkBounds(
    positions: Map<PersonId, Position>
): string[] {
    const errors: string[] = [];

    for (const [personId, pos] of positions) {
        if (pos.x < 0) {
            errors.push(`Negative X position for ${personId}: ${pos.x}`);
        }
        if (pos.y < 0) {
            errors.push(`Negative Y position for ${personId}: ${pos.y}`);
        }
        if (!isFinite(pos.x) || !isFinite(pos.y)) {
            errors.push(`Invalid position for ${personId}: (${pos.x}, ${pos.y})`);
        }
    }

    return errors;
}

/**
 * Line crossings, collinear runs (e.g. two buses merged at one Y) and
 * T-touches between the lines of different families.
 */
function checkLineCrossings(result: LayoutResult): string[] {
    return findLineViolations(layoutSegments(result)).map(v =>
        v.type === 'collinear' && v.a.kind === 'bus' && v.b.kind === 'bus'
            ? `Bus line overlap at Y=${v.a.y1.toFixed(0)}: ${v.a.owner} and ${v.b.owner}`
            : `Line ${v.type}: ${v.detail}`);
}

/**
 * Check centering constraint: parents should be centered over children.
 */
export function checkCenteringConstraint(
    result: LayoutResult,
    parentId: PersonId,
    childIds: PersonId[],
    tolerance: number = 1
): string | null {
    const parentPos = result.positions.get(parentId);
    if (!parentPos) return null;

    if (childIds.length === 0) return null;

    const childPositions = childIds
        .map(id => result.positions.get(id))
        .filter((p): p is Position => p !== undefined);

    if (childPositions.length === 0) return null;

    const minChildX = Math.min(...childPositions.map(p => p.x));
    const maxChildX = Math.max(...childPositions.map(p => p.x));
    const childrenCenter = (minChildX + maxChildX) / 2;

    // Parent's center X (assuming card starts at parentPos.x)
    // This is a simplified check - full check would use card width
    const parentCenterX = parentPos.x;

    const violation = Math.abs(parentCenterX - childrenCenter);

    if (violation > tolerance) {
        return `Centering violation for ${parentId}: ${violation.toFixed(1)}px off center`;
    }

    return null;
}
