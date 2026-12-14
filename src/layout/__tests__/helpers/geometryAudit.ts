/**
 * Strict geometry audit for layout results.
 *
 * Goes beyond assertNoEdgeCrossings: catches every geometric artifact that
 * breaks the "natural reading" of a family tree, not just strict interior
 * crossings.
 *
 * Violation classes:
 *  - crossing:        two segments of different unions intersect (interior)
 *  - collinear:       two horizontal (or vertical) runs of different unions
 *                     overlap on the same line — they visually merge
 *  - t-touch:         a segment ENDPOINT lands on a FOREIGN segment — reads
 *                     as a junction that connects the wrong families
 *  - line-through-card: a segment passes through a person card's interior
 *  - close-runs:      two horizontal runs (bus, connector) of different
 *                     unions overlap in X closer than minEdgeClearance one
 *                     above the other — they read as one doubled line (1214)
 *
 * The line tests are the layout's own (src/layout/pipeline/line-geometry.ts,
 * which step 7 and the built-in validation use); the audit adds the cards.
 */

import { PersonId, LayoutConfig } from '../../../types.js';
import { personCardHeight } from '../../../layout-config.js';
import { LayoutResult } from '../../pipeline/types.js';
import { layoutSegments, findLineViolations, LINE_EPS } from '../../pipeline/line-geometry.js';

const CARD_INSET = 2;     // cards are shrunk by this before the interior test

export interface GeometryViolation {
    type: 'crossing' | 'collinear' | 't-touch' | 'line-through-card' | 'close-runs';
    detail: string;
}

/**
 * Audit all segments and cards of a layout result. No line contact is
 * tolerated: a knot no placement avoids (two cross-married families, an
 * in-law column inside a sibling bus) is resolved by step 7 leaving the line
 * out (LayoutResult.omittedEdges, shown as card links), never by the audit.
 */
export function auditGeometry(
    result: LayoutResult,
    config: LayoutConfig
): GeometryViolation[] {
    const violations: GeometryViolation[] = [];

    const segments = layoutSegments(result);

    // --- Line checks (shared with the layout) ---
    for (const v of findLineViolations(segments)) {
        violations.push({ type: v.type, detail: v.detail });
    }

    // --- Line-through-card checks ---
    const cards: Array<{ personId: PersonId; left: number; top: number; right: number; bottom: number }> = [];
    for (const [personId, pos] of result.positions) {
        cards.push({
            personId,
            left: pos.x + CARD_INSET,
            top: pos.y + CARD_INSET,
            right: pos.x + config.cardWidth - CARD_INSET,
            bottom: pos.y + personCardHeight(config, personId) - CARD_INSET
        });
    }

    for (const seg of segments) {
        // Spouse lines are exempt: the renderer deliberately interrupts them
        // around intermediate cards (segments with a 4px gap), so a straight
        // SpouseLine crossing a card never renders through it.
        if (seg.kind === 'spouse') continue;
        const sL = Math.min(seg.x1, seg.x2), sR = Math.max(seg.x1, seg.x2);
        const sT = Math.min(seg.y1, seg.y2), sB = Math.max(seg.y1, seg.y2);
        for (const card of cards) {
            if (sR < card.left || sL > card.right || sB < card.top || sT > card.bottom) continue;
            violations.push({
                type: 'line-through-card',
                detail: `${seg.label} passes through card of ${card.personId} ` +
                    `[${(card.left - CARD_INSET).toFixed(0)},${(card.top - CARD_INSET).toFixed(0)}]`
            });
        }
    }

    // --- Runs of different families one above the other ---
    const runs = segments.filter(seg => (seg.kind === 'bus' || seg.kind === 'connector') && Math.abs(seg.y1 - seg.y2) <= LINE_EPS);
    for (let i = 0; i < runs.length; i++) {
        for (let j = i + 1; j < runs.length; j++) {
            const a = runs[i], b = runs[j];
            if (a.owner === b.owner) continue;
            const dy = Math.abs(a.y1 - b.y1);
            if (dy <= LINE_EPS || dy >= config.minEdgeClearance - 0.5) continue;
            const left = Math.max(Math.min(a.x1, a.x2), Math.min(b.x1, b.x2));
            const right = Math.min(Math.max(a.x1, a.x2), Math.max(b.x1, b.x2));
            if (right - left <= LINE_EPS) continue;
            violations.push({
                type: 'close-runs',
                detail: `${a.label} and ${b.label} run ${dy.toFixed(1)} px apart over ` +
                    `[${left.toFixed(0)},${right.toFixed(0)}]`
            });
        }
    }

    return violations;
}
