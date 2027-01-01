/**
 * Intervals on the X axis by place: every interval that touches a given one,
 * without going over all of them. A wide row of a large tree holds thousands
 * of lines and only a few of them meet; testing every pair of them took
 * minutes. An implicit search tree over the intervals sorted by their left
 * end, each node with the farthest right end below it.
 */
export class IntervalIndex {
    /** The intervals' numbers, by their left end. */
    private readonly order: Int32Array;
    private readonly left: Float64Array;
    private readonly right: Float64Array;
    /** The farthest right end in the node's part of the tree. */
    private readonly reach: Float64Array;

    constructor(intervals: ReadonlyArray<readonly [number, number]>) {
        this.order = Int32Array.from(intervals.keys()).sort((a, b) => intervals[a][0] - intervals[b][0] || a - b);
        this.left = Float64Array.from(this.order, i => intervals[i][0]);
        this.right = Float64Array.from(this.order, i => intervals[i][1]);
        this.reach = new Float64Array(intervals.length);
        this.build(0, intervals.length);
    }

    private build(from: number, to: number): number {
        if (from >= to) return -Infinity;
        const mid = (from + to) >> 1;
        return this.reach[mid] = Math.max(this.right[mid], this.build(from, mid), this.build(mid + 1, to));
    }

    /** The numbers of the intervals that share a point with [left, right], in rising order. */
    touching(left: number, right: number): number[] {
        const found: number[] = [];
        this.collect(left, right, 0, this.order.length, found);
        return found.sort((a, b) => a - b);
    }

    private collect(left: number, right: number, from: number, to: number, found: number[]): void {
        while (from < to) {
            const mid = (from + to) >> 1;
            if (this.reach[mid] < left) return;
            this.collect(left, right, from, mid, found);
            if (this.left[mid] > right) return;
            if (this.right[mid] >= left) found.push(this.order[mid]);
            from = mid + 1;
        }
    }
}
