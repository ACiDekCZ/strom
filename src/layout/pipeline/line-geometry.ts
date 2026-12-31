/**
 * Line geometry of a layout: the segments of the parent-child lines and the
 * partner lines, and the pairwise tests that find lines which read wrong.
 *
 * Violation classes (between segments of DIFFERENT unions; the segments of
 * one union and its partner line may meet freely):
 *  - crossing:  two segments intersect in their interiors
 *  - collinear: two horizontal (or vertical) runs overlap on the same line —
 *               they visually merge into one line
 *  - t-touch:   a segment's ENDPOINT lands on a foreign segment — it reads as
 *               a junction that connects the wrong families
 *
 * Used at runtime by step 7 (a child's line that cannot be drawn cleanly is
 * omitted, see omitUnroutableDrops), by the built-in validation, and by the
 * test geometry audit (which adds the line-through-card check).
 *
 * The pairs are found by place (SegmentGrid), so a layout costs about
 * O(S · k) (k = segments sharing a cell or a row), not O(S²).
 */

import { PersonId } from '../../types.js';
import { Connection, SpouseLine } from './types.js';

/** Same-line tolerance (bus lanes are >= 8px apart). */
export const LINE_EPS = 1.5;

export type LineSegmentKind = 'stem' | 'connector' | 'connector-drop' | 'bus' | 'drop' | 'spouse';

export interface LineSegment {
    x1: number; y1: number; x2: number; y2: number;
    /** The union the segment belongs to (its line or its partner line). */
    owner: string;
    label: string;
    kind: LineSegmentKind;
    /** A drop's child. */
    childId?: PersonId;
}

export type LineViolationType = 'crossing' | 'collinear' | 't-touch';

export interface LineViolation {
    type: LineViolationType;
    a: LineSegment;
    b: LineSegment;
    detail: string;
}

/** The segments of one parent-child line (stem, connector, bus, drops). */
export function connectionSegments(conn: Connection): LineSegment[] {
    const owner = String(conn.unionId);
    const segs: LineSegment[] = [];

    if (Math.abs(conn.stemBottomY - conn.stemTopY) > LINE_EPS) {
        segs.push({
            x1: conn.stemX, y1: conn.stemTopY, x2: conn.stemX, y2: conn.stemBottomY,
            owner, label: `stem-${owner}`, kind: 'stem'
        });
    }
    if (Math.abs(conn.connectorFromX - conn.connectorToX) > LINE_EPS) {
        segs.push({
            x1: conn.connectorFromX, y1: conn.connectorY, x2: conn.connectorToX, y2: conn.connectorY,
            owner, label: `connector-${owner}`, kind: 'connector'
        });
    }
    if (Math.abs(conn.connectorY - conn.branchY) > LINE_EPS) {
        segs.push({
            x1: conn.connectorToX, y1: conn.connectorY, x2: conn.connectorToX, y2: conn.branchY,
            owner, label: `connector-drop-${owner}`, kind: 'connector-drop'
        });
    }
    if (Math.abs(conn.branchRightX - conn.branchLeftX) > LINE_EPS) {
        segs.push({
            x1: conn.branchLeftX, y1: conn.branchY, x2: conn.branchRightX, y2: conn.branchY,
            owner, label: `bus-${owner}`, kind: 'bus'
        });
    }
    for (const drop of conn.drops) {
        segs.push({
            x1: drop.x, y1: drop.topY ?? conn.branchY, x2: drop.x, y2: drop.bottomY,
            owner, label: `drop-${owner}-${drop.personId}`, kind: 'drop', childId: drop.personId
        });
    }
    return segs;
}

/** A partner line as a segment (null when its cards touch). */
export function spouseLineSegment(line: SpouseLine): LineSegment | null {
    if (Math.abs(line.xMax - line.xMin) <= LINE_EPS) return null;
    return {
        x1: line.xMin, y1: line.y, x2: line.xMax, y2: line.y,
        owner: String(line.unionId),
        label: `spouse-${line.person1Id}-${line.person2Id}`,
        kind: 'spouse'
    };
}

/** Every line segment of a layout: the parent-child lines, then the partner lines. */
export function layoutSegments(layout: { connections: readonly Connection[]; spouseLines: readonly SpouseLine[] }): LineSegment[] {
    const segments: LineSegment[] = [];
    for (const conn of layout.connections) segments.push(...connectionSegments(conn));
    for (const line of layout.spouseLines) {
        const seg = spouseLineSegment(line);
        if (seg) segments.push(seg);
    }
    return segments;
}

const isHorizontal = (s: LineSegment): boolean => Math.abs(s.y1 - s.y2) <= LINE_EPS;
const isVertical = (s: LineSegment): boolean => Math.abs(s.x1 - s.x2) <= LINE_EPS;

/**
 * The violation between two segments, or null. Segments of one union (its
 * line and its partner line) never violate each other.
 */
export function segmentPairViolation(a: LineSegment, b: LineSegment): { type: LineViolationType; detail: string } | null {
    if (a.owner === b.owner) return null;
    const aH = isHorizontal(a), bH = isHorizontal(b);

    if (aH && bH) {
        // Collinear horizontal overlap
        if (Math.abs(a.y1 - b.y1) > LINE_EPS) return null;
        const left = Math.max(Math.min(a.x1, a.x2), Math.min(b.x1, b.x2));
        const right = Math.min(Math.max(a.x1, a.x2), Math.max(b.x1, b.x2));
        if (right - left <= LINE_EPS) return null;
        return {
            type: 'collinear',
            detail: `${a.label} and ${b.label} merge at Y=${a.y1.toFixed(0)} over X=[${left.toFixed(0)},${right.toFixed(0)}]`
        };
    }
    if (!aH && !bH && isVertical(a) && isVertical(b)) {
        // Collinear vertical overlap
        if (Math.abs(a.x1 - b.x1) > LINE_EPS) return null;
        const top = Math.max(Math.min(a.y1, a.y2), Math.min(b.y1, b.y2));
        const bottom = Math.min(Math.max(a.y1, a.y2), Math.max(b.y1, b.y2));
        if (bottom - top <= LINE_EPS) return null;
        return {
            type: 'collinear',
            detail: `${a.label} and ${b.label} merge at X=${a.x1.toFixed(0)} over Y=[${top.toFixed(0)},${bottom.toFixed(0)}]`
        };
    }

    // One horizontal, one vertical
    const h = aH ? a : b;
    const v = aH ? b : a;
    const hL = Math.min(h.x1, h.x2), hR = Math.max(h.x1, h.x2);
    const vT = Math.min(v.y1, v.y2), vB = Math.max(v.y1, v.y2);

    const xInside = v.x1 > hL + LINE_EPS && v.x1 < hR - LINE_EPS;
    const yInside = h.y1 > vT + LINE_EPS && h.y1 < vB - LINE_EPS;
    const xTouch = v.x1 >= hL - LINE_EPS && v.x1 <= hR + LINE_EPS;
    const yTouch = h.y1 >= vT - LINE_EPS && h.y1 <= vB + LINE_EPS;

    if (xInside && yInside) {
        return { type: 'crossing', detail: `${v.label} crosses ${h.label} at (${v.x1.toFixed(0)}, ${h.y1.toFixed(0)})` };
    }
    if (xInside && yTouch) {
        // The vertical's endpoint lands ON the foreign horizontal run
        return { type: 't-touch', detail: `${v.label} endpoint touches foreign ${h.label} at (${v.x1.toFixed(0)}, ${h.y1.toFixed(0)})` };
    }
    if (yInside && xTouch) {
        // The horizontal's endpoint lands ON the foreign vertical run
        return { type: 't-touch', detail: `${h.label} endpoint touches foreign ${v.label} at (${v.x1.toFixed(0)}, ${h.y1.toFixed(0)})` };
    }
    return null;
}

/** Whether two segments violate each other: segmentPairViolation without its text. */
export function segmentsViolate(a: LineSegment, b: LineSegment): boolean {
    if (a.owner === b.owner) return false;
    const aH = isHorizontal(a), bH = isHorizontal(b);
    if (aH && bH) {
        return Math.abs(a.y1 - b.y1) <= LINE_EPS
            && Math.min(Math.max(a.x1, a.x2), Math.max(b.x1, b.x2)) - Math.max(Math.min(a.x1, a.x2), Math.min(b.x1, b.x2)) > LINE_EPS;
    }
    if (!aH && !bH && isVertical(a) && isVertical(b)) {
        return Math.abs(a.x1 - b.x1) <= LINE_EPS
            && Math.min(Math.max(a.y1, a.y2), Math.max(b.y1, b.y2)) - Math.max(Math.min(a.y1, a.y2), Math.min(b.y1, b.y2)) > LINE_EPS;
    }
    const h = aH ? a : b, v = aH ? b : a;
    const hL = Math.min(h.x1, h.x2), hR = Math.max(h.x1, h.x2);
    const vT = Math.min(v.y1, v.y2), vB = Math.max(v.y1, v.y2);
    const xInside = v.x1 > hL + LINE_EPS && v.x1 < hR - LINE_EPS;
    const yInside = h.y1 > vT + LINE_EPS && h.y1 < vB - LINE_EPS;
    return (xInside && h.y1 >= vT - LINE_EPS && h.y1 <= vB + LINE_EPS)
        || (yInside && v.x1 >= hL - LINE_EPS && v.x1 <= hR + LINE_EPS);
}

/** Grid cell size (px): a band's buses and drops share a row or two of cells. */
const CELL = 128;
/** A horizontal run over more cells than this is kept by its row only. */
const LONG_CELLS = 8;
/** Height of a row of long runs (px): one bus lane. */
const ROW = 8;

const cellOf = (v: number): number => Math.floor(v / CELL);

/** What the grid needs to know of a segment. */
export type SegmentBox = Pick<LineSegment, 'x1' | 'y1' | 'x2' | 'y2'>;

interface GridEntry { seg: LineSegment; stamp: number }

/**
 * Segments by place, to find the few that may meet a given one. Short ones
 * are in a uniform grid over their boxes; a long horizontal run (a bus across
 * a wide tree spans hundreds of cells) is only in the row of its Y.
 */
export class SegmentGrid<T extends GridEntry> {
    /** By the cell's row, then its column. */
    private readonly cells = new Map<number, Map<number, T[]>>();
    private readonly rows = new Map<number, T[]>();
    private round = 0;

    add(entry: T): void {
        this.eachHome(entry.seg, (lists, key) => {
            const list = lists.get(key);
            if (list) list.push(entry); else lists.set(key, [entry]);
        });
    }

    remove(entry: T): void {
        this.eachHome(entry.seg, (lists, key) => {
            const list = lists.get(key)!;
            list[list.indexOf(entry)] = list[list.length - 1];
            list.pop();
        });
    }

    /** Visits once every segment whose box may meet the given one's (within LINE_EPS). */
    near(seg: SegmentBox, visit: (entry: T) => void): void {
        const round = ++this.round;
        const see = (list: T[] | undefined): void => {
            if (!list) return;
            for (const entry of list) {
                if (entry.stamp === round) continue;
                entry.stamp = round;
                visit(entry);
            }
        };
        const minX = cellOf(Math.min(seg.x1, seg.x2) - LINE_EPS), maxX = cellOf(Math.max(seg.x1, seg.x2) + LINE_EPS);
        const top = Math.min(seg.y1, seg.y2) - LINE_EPS, bottom = Math.max(seg.y1, seg.y2) + LINE_EPS;
        for (let cy = cellOf(top); cy <= cellOf(bottom); cy++) {
            const row = this.cells.get(cy);
            if (!row) continue;
            if (maxX - minX < row.size) for (let cx = minX; cx <= maxX; cx++) see(row.get(cx));
            // A run longer than the row is full: its cells in use, not the empty ones
            else for (const [cx, list] of row) if (cx >= minX && cx <= maxX) see(list);
        }
        if (this.rows.size === 0) return;
        for (let row = Math.floor(top / ROW); row <= Math.floor(bottom / ROW); row++) see(this.rows.get(row));
    }

    private eachHome(seg: LineSegment, visit: (lists: Map<number, T[]>, key: number) => void): void {
        const minX = cellOf(Math.min(seg.x1, seg.x2) - LINE_EPS), maxX = cellOf(Math.max(seg.x1, seg.x2) + LINE_EPS);
        const minY = cellOf(Math.min(seg.y1, seg.y2) - LINE_EPS), maxY = cellOf(Math.max(seg.y1, seg.y2) + LINE_EPS);
        if (maxX - minX > LONG_CELLS && isHorizontal(seg)) {
            const from = Math.floor((Math.min(seg.y1, seg.y2) - LINE_EPS) / ROW), to = Math.floor((Math.max(seg.y1, seg.y2) + LINE_EPS) / ROW);
            for (let row = from; row <= to; row++) visit(this.rows, row);
            return;
        }
        for (let cy = minY; cy <= maxY; cy++) {
            let row = this.cells.get(cy);
            if (!row) this.cells.set(cy, row = new Map());
            for (let cx = minX; cx <= maxX; cx++) visit(row, cx);
        }
    }
}

/**
 * The segments of a layout by place: the segments that may touch a given
 * one, without testing every pair.
 */
export class SegmentIndex {
    readonly segments: readonly LineSegment[];
    private readonly grid = new SegmentGrid<GridEntry & { i: number }>();
    private readonly pairs: Array<[number, number]> = [];

    constructor(segments: readonly LineSegment[]) {
        this.segments = segments;
        segments.forEach((seg, j) => {
            this.grid.near(seg, other => { if (segmentsViolate(other.seg, seg)) this.pairs.push([other.i, j]); });
            this.grid.add({ seg, i: j, stamp: 0 });
        });
        this.pairs.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    }

    /** Every violation between two indexed segments, in segment order. */
    violations(): LineViolation[] {
        return this.pairs.map(([i, j]) => {
            const a = this.segments[i], b = this.segments[j];
            return { ...segmentPairViolation(a, b)!, a, b };
        });
    }

    /** How many indexed segments (not of `skipOwner`) the given segment violates. */
    countViolationsWith(seg: LineSegment, skipOwner: string): number {
        let n = 0;
        this.grid.near(seg, other => { if (other.seg.owner !== skipOwner && segmentsViolate(other.seg, seg)) n++; });
        return n;
    }
}

/** Every crossing, collinear run and T-touch between lines of different unions. */
export function findLineViolations(segments: readonly LineSegment[]): LineViolation[] {
    return new SegmentIndex(segments).violations();
}
