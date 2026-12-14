/**
 * Smooth zoom of the maps (spec 145 T16), the pure part: no DOM, no timers.
 *
 * The map's tiles exist only at whole zoom levels. Between two levels a view
 * shows the tiles of one level scaled (map.ts tilesForViewport with `level`),
 * so a zoom can glide: the old tiles grow or shrink for ~250 ms, then the
 * sharp tiles of the new level come. Every gesture comes to rest on a whole
 * level, so the tiles at rest are always sharp.
 *
 * src/ui/map-zoom-motion.ts runs these over time for the Map tab and the map
 * of a house page.
 */

import type { PlaceGeo } from './types.js';
import { project, unproject, zoomAround, type Point } from './map.js';

/** A map's view: where its centre is and how close it is (a fraction between two levels while it moves). */
export interface MapView { center: PlaceGeo; zoom: number }

/** One step of the + / − buttons, a wheel's notch or a double click glides this long. */
export const ZOOM_MOTION_MS = 250;
/** A touchpad's zoom rests this long after its last event before it settles on a whole level. */
export const WHEEL_SETTLE_MS = 180;
/** A wheel event this big (CSS px) is a mouse wheel's notch, not a touchpad. */
export const WHEEL_NOTCH_PX = 50;
/** Touchpad scrolling: this many CSS px of scroll make one level. */
export const WHEEL_PX_PER_LEVEL = 200;
/**
 * Touchpad pinch (a wheel event with ctrlKey, the way browsers report it):
 * the browser's own scale is exp(−deltaY / 100), so 100·ln 2 px make one level
 * and the map follows the fingers exactly.
 */
export const PINCH_WHEEL_PX_PER_LEVEL = 100 * Math.LN2;
/** A gesture that moved this much of a level toward the next one settles there; less goes back. */
export const SETTLE_TOWARD = 0.3;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Ease-out cubic: fast at first, gentle at the end. */
export function zoomEase(k: number): number {
    const t = clamp(k, 0, 1);
    return 1 - Math.pow(1 - t, 3);
}

/**
 * One frame of a zoom gliding from `from` to `toZoom` (k from 0 to 1): the zoom
 * moves evenly in levels (eased), and the spot under `anchor` stays put.
 */
export function zoomFrame(from: MapView, toZoom: number, anchor: Point, width: number, height: number, k: number): MapView {
    const z = k >= 1 ? toZoom : from.zoom + (toZoom - from.zoom) * zoomEase(k);
    return zoomAround(from.center, from.zoom, z, anchor, width, height);
}

/**
 * What one wheel event does: `step` – a mouse wheel's notch, one whole level
 * (glides); `fine` – a touchpad (scroll or pinch), a fraction of a level that
 * the map follows at once. `dz` > 0 zooms in.
 */
export function wheelZoom(e: { deltaY: number; deltaMode: number; ctrlKey: boolean }): { kind: 'step' | 'fine'; dz: number } {
    if (e.deltaY === 0) return { kind: 'fine', dz: 0 };
    // Lines (Firefox's mouse wheel) or pages: one notch per event.
    if (e.deltaMode !== 0) return { kind: 'step', dz: e.deltaY < 0 ? 1 : -1 };
    if (e.ctrlKey) return { kind: 'fine', dz: clamp(-e.deltaY / PINCH_WHEEL_PX_PER_LEVEL, -1, 1) };
    const px = Math.abs(e.deltaY);
    // A notch: a big delta, or the multiple of 4.000244140625 a mouse wheel gives on a Mac.
    if (px >= WHEEL_NOTCH_PX || px % 4.000244140625 === 0) return { kind: 'step', dz: e.deltaY < 0 ? 1 : -1 };
    return { kind: 'fine', dz: clamp(-e.deltaY / WHEEL_PX_PER_LEVEL, -1, 1) };
}

/**
 * Fractions of a level summed into whole steps (reduced motion: the map jumps
 * by whole levels only). Returns the steps to take now and what is left over.
 */
export function wheelSteps(acc: number, dz: number): { step: number; acc: number } {
    const sum = acc + dz;
    const step = Math.trunc(sum);
    return { step, acc: sum - step };
}

/**
 * The whole level a gesture that went from `from` to `zoom` comes to rest on:
 * the next level the way it went once it moved SETTLE_TOWARD of a level past
 * a whole one, else back.
 */
export function settleZoom(zoom: number, from: number, min: number, max: number): number {
    const d = zoom - from;
    let z: number;
    if (Math.abs(d) < 1e-9) z = Math.round(zoom);
    else if (d > 0) z = Math.floor(zoom + 1 - SETTLE_TOWARD + 1e-9);
    else z = Math.ceil(zoom - 1 + SETTLE_TOWARD - 1e-9);
    return clamp(z, Math.ceil(min), Math.floor(max));
}

/**
 * A two-finger pinch: the zoom grows with the fingers' spread (twice the
 * spread, one level more), and the spot under the fingers' first midpoint
 * stays under their midpoint now (two fingers also pan).
 */
export function pinchView(
    start: MapView, startMid: Point, startSpread: number, mid: Point, spread: number,
    width: number, height: number, min: number, max: number,
): MapView {
    const ratio = startSpread > 0 && spread > 0 ? spread / startSpread : 1;
    const z = clamp(start.zoom + Math.log2(ratio), min, max);
    const c0 = project(start.center, start.zoom);
    const ground = unproject({ x: c0.x - width / 2 + startMid.x, y: c0.y - height / 2 + startMid.y }, start.zoom);
    const g = project(ground, z);
    return { center: unproject({ x: g.x - mid.x + width / 2, y: g.y - mid.y + height / 2 }, z), zoom: z };
}

/**
 * The level whose tiles a moving view shows: the one it started at while the
 * view is within a level of it (the old tiles grow or shrink, nothing new is
 * asked for), else the nearest (a long pinch: that level's tiles come).
 */
export function motionTileLevel(zoom: number, held: number | null): number {
    if (held === null || Math.abs(zoom - held) >= 1) return Math.round(zoom);
    return held;
}
