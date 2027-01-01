/**
 * The cards of a drawn view by place: everyone whose card meets a rectangle,
 * without going over the whole tree. The rows of the generations, each sorted
 * from left to right; the numbers stand in typed arrays, the people in the
 * order of the layout.
 */

import type { PersonId, Position } from './types.js';

interface Row {
    /** The cards' numbers and left edges, from left to right. */
    order: Int32Array;
    left: Float64Array;
    /** Of all cards of the row. */
    top: number;
    bottom: number;
}

export class CardIndex {
    private readonly ids: readonly PersonId[];
    private readonly top: Float64Array;
    private readonly height: Float64Array;
    private readonly rows: readonly Row[];

    constructor(positions: ReadonlyMap<PersonId, Position>, private readonly width: number, heightOf: (id: PersonId) => number) {
        this.ids = [...positions.keys()];
        this.top = new Float64Array(this.ids.length);
        this.height = new Float64Array(this.ids.length);
        const byTop = new Map<number, number[]>();
        const x = new Float64Array(this.ids.length);
        let i = 0;
        for (const [id, pos] of positions) {
            x[i] = pos.x;
            this.top[i] = pos.y;
            this.height[i] = heightOf(id);
            const row = byTop.get(pos.y);
            if (row) row.push(i); else byTop.set(pos.y, [i]);
            i++;
        }
        this.rows = [...byTop].map(([top, cards]) => {
            const order = Int32Array.from(cards).sort((a, b) => x[a] - x[b] || a - b);
            let tallest = 0;
            for (const c of cards) tallest = Math.max(tallest, this.height[c]);
            return { order, left: Float64Array.from(order, c => x[c]), top, bottom: top + tallest };
        }).sort((a, b) => a.top - b.top);
    }

    /** The rectangle around every card; null with no card. */
    bounds(): { left: number; top: number; right: number; bottom: number } | null {
        if (this.rows.length === 0) return null;
        let left = Infinity, right = -Infinity, bottom = -Infinity;
        for (const row of this.rows) {
            left = Math.min(left, row.left[0]);
            right = Math.max(right, row.left[row.left.length - 1] + this.width);
            bottom = Math.max(bottom, row.bottom);
        }
        return { left, top: this.rows[0].top, right, bottom };
    }

    /** The left edge of the first card of the rows that start at most `within` under the topmost one. */
    topRowLeft(within: number): number {
        return Math.min(...this.rows.filter(row => row.top <= this.rows[0].top + within).map(row => row.left[0]));
    }

    /** Everyone whose card shares more than an edge with the rectangle: row by row, from left to right. */
    within(left: number, right: number, top: number, bottom: number): PersonId[] {
        const found: PersonId[] = [];
        for (const row of this.rows) {
            if (row.top >= bottom) break;
            if (row.bottom <= top) continue;
            // The first card that reaches over the left edge
            let from = 0, to = row.left.length;
            while (from < to) {
                const mid = (from + to) >> 1;
                if (row.left[mid] + this.width > left) to = mid; else from = mid + 1;
            }
            for (; from < row.left.length && row.left[from] < right; from++) {
                const card = row.order[from];
                if (this.top[card] + this.height[card] > top) found.push(this.ids[card]);
            }
        }
        return found;
    }
}
