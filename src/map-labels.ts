/**
 * Which place names the map can show without one covering another.
 *
 * Nearby points (a village and its neighbour) put their names over each
 * other's dots. The names are kept by weight (most people first, then the
 * order given); a name that would cover a kept name or another point's dot
 * or check mark is left out — the point keeps its dot, its name is one hover
 * or tap away. A house's mark (the Family houses layer) lies over the names:
 * a name one would cover goes above its dot, and is left out when it has no
 * room there either.
 */

export interface LabelBox {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export interface MapLabelCandidate {
    /** The name's box; an empty box (a hidden name) is never kept. */
    label: LabelBox;
    /** The point's own dot, check mark and houses tag: they never hide its name. */
    own: readonly LabelBox[];
    /** People at the point: the heavier point keeps its name first. */
    weight: number;
    /** The name's box above the dot: where it goes when a house's mark covers it below; absent: nowhere. */
    above?: LabelBox;
}

/** Where a name is drawn: under its dot (the usual place), above it, or not at all. */
export type MapLabelSpot = 'below' | 'above' | null;

const overlaps = (a: LabelBox, b: LabelBox, gap: number): boolean =>
    a.left < b.right + gap && b.left < a.right + gap && a.top < b.bottom + gap && b.top < a.bottom + gap;

const isEmpty = (b: LabelBox): boolean => b.right - b.left <= 0 || b.bottom - b.top <= 0;

/**
 * For each candidate: where its name is drawn. `marks` are the houses' marks
 * over the map; `gap` keeps a little air between a name and what it would touch.
 */
export function placeMapLabels(candidates: readonly MapLabelCandidate[], marks: readonly LabelBox[] = [], gap = 1): MapLabelSpot[] {
    const spots = new Array<MapLabelSpot>(candidates.length).fill(null);
    const order = candidates.map((_, i) => i)
        .sort((a, b) => candidates[b].weight - candidates[a].weight || a - b);
    const kept: LabelBox[] = [];
    const marked = (b: LabelBox): boolean => marks.some(m => !isEmpty(m) && overlaps(b, m, 0));
    for (const i of order) {
        const c = candidates[i];
        if (isEmpty(c.label)) continue;
        const free = (box: LabelBox): boolean => !kept.some(k => overlaps(box, k, gap))
            && !candidates.some((o, j) => j !== i && o.own.some(b => !isEmpty(b) && overlaps(box, b, 0)));
        // Only a house's mark sends a name above: between places it is left out, as ever.
        if (!free(c.label)) continue;
        const spot = !marked(c.label) ? 'below' : c.above && free(c.above) && !marked(c.above) ? 'above' : null;
        if (!spot) continue;
        spots[i] = spot;
        kept.push(spot === 'above' ? c.above! : c.label);
    }
    return spots;
}
