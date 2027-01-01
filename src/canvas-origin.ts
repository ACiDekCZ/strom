/**
 * Where the tree's canvas counts from, across. A browser holds a place on the
 * page only up to 33 554 432 px (2^31 / 64); a card further out stands at that
 * mark, far from where it belongs, and the screen is empty. So nothing on the
 * canvas stands at its place in the tree but at its distance from an origin
 * near the view; the canvas's transform adds the origin back. The layout, the
 * view (ZoomPan) and every output keep the places of the tree.
 *
 * The origin moves only when the view goes far from it: on an ordinary tree
 * it is 0 and the page is as without it.
 */

/** The origin stands on multiples of this, and moves once the view is further from it. */
export const ORIGIN_STEP = 1_000_000;

let origin = 0;
let moved: (() => void) | null = null;

export function canvasOrigin(): number {
    return origin;
}

/** A place in the tree as its place on the canvas. */
export function canvasX(x: number): number {
    return x - origin;
}

/** Who puts everything on the canvas to its new place when the origin moves (the renderer). */
export function onCanvasOriginMoved(cb: () => void): void {
    moved = cb;
}

/** The view looks at this place of the tree: the origin comes along when it is far. */
export function followCanvasOrigin(x: number): void {
    if (!Number.isFinite(x) || Math.abs(x - origin) <= ORIGIN_STEP) return;
    origin = Math.round(x / ORIGIN_STEP) * ORIGIN_STEP;
    moved?.();
}
