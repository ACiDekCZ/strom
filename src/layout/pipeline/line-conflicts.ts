/**
 * The violations between the lines of a layout, kept up to date while lines
 * change (step 7, omitUnroutableDrops).
 *
 * A layout of thousands of cards may leave out hundreds of drops, one at a
 * time. Finding every violation anew after each of them costs the whole
 * layout per drop; here a changed line only takes its own segments out of the
 * grid and puts the new ones in, and only the lines near them are looked at
 * again. The counts are exactly those of a new SegmentIndex over the same lines.
 */

import { PersonId } from '../../types.js';
import { LINE_EPS, LineSegment, SegmentGrid, connectionSegments, segmentsViolate, spouseLineSegment } from './line-geometry.js';
import { Connection, SpouseLine } from './types.js';

interface LiveSegment {
    seg: LineSegment;
    /** Null for a partner line. */
    line: LiveLine | null;
    /** The segments this one violates. */
    hits: Set<LiveSegment>;
    stamp: number;
}

/** One parent-child line with its live segments. */
export interface LiveLine {
    conn: Connection;
    owner: string;
    segments: LiveSegment[];
    /** The number of violations the line is in. */
    count: number;
    /** Something near the line changed since its drops were scored (the reader clears it). */
    changed: boolean;
}

const GEOMETRY = ['x1', 'y1', 'x2', 'y2'] as const;
const sameSegment = (a: LineSegment, b: LineSegment): boolean =>
    a.kind === b.kind && a.childId === b.childId && GEOMETRY.every(k => a[k] === b[k]);

export class LineConflicts {
    /** Every line, by its union. */
    readonly lines = new Map<string, LiveLine>();
    /** The lines in a violation. */
    readonly violating = new Set<LiveLine>();
    /** The number of violations between all lines. */
    total = 0;
    private readonly grid = new SegmentGrid<LiveSegment>();

    constructor(connections: readonly Connection[], spouseLines: readonly SpouseLine[]) {
        for (const line of spouseLines) {
            const seg = spouseLineSegment(line);
            if (seg) this.insert({ seg, line: null, hits: new Set(), stamp: 0 });
        }
        for (const conn of connections) {
            const line: LiveLine = { conn, owner: String(conn.unionId), segments: [], count: 0, changed: true };
            this.lines.set(line.owner, line);
            for (const seg of connectionSegments(conn)) this.addTo(line, seg);
        }
    }

    /** The line's connection changed in place: its segments are taken anew. */
    update(line: LiveLine): void {
        const next = connectionSegments(line.conn);
        const kept: LiveSegment[] = [], gone: LiveSegment[] = [];
        for (const live of line.segments) {
            const at = next.findIndex(seg => sameSegment(seg, live.seg));
            if (at < 0) { gone.push(live); continue; }
            next.splice(at, 1);
            kept.push(live);
        }
        line.segments = kept;
        line.changed = true;
        for (const live of gone) this.remove(live);
        for (const seg of next) this.addTo(line, seg);
        this.touch([...gone.map(l => l.seg), ...next]);
    }

    /** The line is not drawn any more. */
    drop(line: LiveLine): void {
        this.lines.delete(line.owner);
        this.violating.delete(line);
        for (const live of line.segments) this.remove(live);
        this.touch(line.segments.map(l => l.seg));
    }

    /**
     * How many violations of the line go away with one child's drop: those of
     * the drop, and the difference of the bus and the connector as they are
     * without it (`rest`, null when it was the last drop).
     */
    cleared(line: LiveLine, childId: PersonId, rest: Connection | null): number {
        if (!rest) return line.count;
        let n = 0;
        const { conn } = line;
        const reshaped = rest.branchLeftX !== conn.branchLeftX || rest.branchRightX !== conn.branchRightX
            || rest.connectorFromX !== conn.connectorFromX || rest.connectorToX !== conn.connectorToX;
        for (const { seg, hits } of line.segments) {
            if (seg.kind === 'drop' ? seg.childId === childId : reshaped && seg.kind !== 'stem') n += hits.size;
        }
        if (reshaped) {
            const run = connectionSegments({ ...rest, drops: [] }).filter(seg => seg.kind !== 'stem');
            const met = this.metByShorter(line, rest);
            for (const seg of run) {
                if (!met) n -= this.near(seg, line.owner).length;
                else for (const other of met) if (segmentsViolate(other.seg, seg)) n--;
            }
        }
        return n;
    }

    /**
     * Every segment the line's connector and bus may violate without one of
     * its drops: with both on one lane they only get shorter, so it is one
     * they violate now, or one at the ends where they meet (a touch there
     * counts by which of the two it falls on). Null when the lane differs or
     * the run grows: the grid is asked instead. A bus across a wide tree
     * shares its row of cells with thousands of segments.
     */
    private metByShorter(line: LiveLine, rest: Connection): Set<LiveSegment> | null {
        const c = line.conn;
        const left = Math.min(c.connectorFromX, c.connectorToX, c.branchLeftX), right = Math.max(c.connectorFromX, c.connectorToX, c.branchRightX);
        if (c.connectorY !== c.branchY || rest.connectorY !== rest.branchY || rest.branchY !== c.branchY
            || Math.min(rest.connectorFromX, rest.connectorToX, rest.branchLeftX) < left
            || Math.max(rest.connectorFromX, rest.connectorToX, rest.branchRightX) > right
            // The connector reaches the bus: no gap between them
            || c.connectorToX < c.branchLeftX - LINE_EPS || c.connectorToX > c.branchRightX + LINE_EPS) return null;
        const met = new Set<LiveSegment>();
        for (const { seg, hits } of line.segments) {
            if (seg.kind === 'connector' || seg.kind === 'bus') for (const other of hits) met.add(other);
        }
        for (const x of new Set([c.connectorFromX, c.connectorToX, c.branchLeftX, c.branchRightX])) {
            const end = { x1: x - 2 * LINE_EPS, y1: c.branchY, x2: x + 2 * LINE_EPS, y2: c.branchY };
            this.grid.near(end, other => { if (other.seg.owner !== line.owner) met.add(other); });
        }
        return met;
    }

    private addTo(line: LiveLine, seg: LineSegment): void {
        const live: LiveSegment = { seg, line, hits: new Set(), stamp: 0 };
        line.segments.push(live);
        this.insert(live);
    }

    private insert(live: LiveSegment): void {
        for (const other of this.near(live.seg, live.seg.owner)) {
            live.hits.add(other);
            other.hits.add(live);
            this.total++;
            for (const line of [live.line, other.line]) if (line) { line.count++; line.changed = true; this.violating.add(line); }
        }
        this.grid.add(live);
    }

    private remove(live: LiveSegment): void {
        for (const other of live.hits) {
            other.hits.delete(live);
            this.total--;
            for (const line of [live.line, other.line]) if (line) { line.changed = true; if (--line.count === 0) this.violating.delete(line); }
        }
        live.hits.clear();
        this.grid.remove(live);
    }

    /** The segments of other unions the given one violates. */
    private near(seg: LineSegment, owner: string): LiveSegment[] {
        const found: LiveSegment[] = [];
        this.grid.near(seg, other => { if (other.seg.owner !== owner && segmentsViolate(other.seg, seg)) found.push(other); });
        return found;
    }

    /**
     * Marks the lines whose segments, now or without one of their drops, may
     * meet a changed segment: without a drop a line stays within the box of
     * its stem and its drops.
     */
    private touch(segments: readonly LineSegment[]): void {
        for (const line of this.violating) {
            if (line.changed) continue;
            const c = line.conn;
            const left = Math.min(c.stemX, c.branchLeftX, c.connectorFromX, c.connectorToX) - 2 * LINE_EPS;
            const right = Math.max(c.stemX, c.branchRightX, c.connectorFromX, c.connectorToX) + 2 * LINE_EPS;
            const top = Math.min(c.connectorY, c.branchY) - 2 * LINE_EPS, bottom = Math.max(c.connectorY, c.branchY) + 2 * LINE_EPS;
            line.changed = segments.some(s => Math.max(s.x1, s.x2) >= left && Math.min(s.x1, s.x2) <= right
                && Math.max(s.y1, s.y2) >= top && Math.min(s.y1, s.y2) <= bottom);
        }
    }
}
