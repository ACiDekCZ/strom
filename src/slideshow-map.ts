/**
 * The flight over the map in a show of houses (spec 056 §6): where the camera
 * stands at a house, how it goes from one to the next and how long that takes.
 * Pure arithmetic; src/ui/slideshow-map.ts draws it.
 *
 * A camera is the middle of the screen in the world's pixels at zoom 0 (the
 * world is TILE_SIZE wide) and the zoom. `x` may lie past the world's edge:
 * a flight over the 180th meridian takes the shorter way.
 */

import { fitBounds, project, TILE_SIZE, unproject } from './map.js';
import type { PlaceGeo } from './types.js';
import { SLIDESHOW_TEMPO } from './slideshow-tempo.js';

export interface MapCamera { x: number; y: number; zoom: number }
export interface ScreenSize { w: number; h: number }

/** Where a house is known to stand; not exact = only its town is. */
export interface HouseSpot { lat: number; lng: number; exact: boolean; town: string }

/** The zoom of a house whose place is known, and of a town where it is not: no point may tell more than is known. */
export const HOUSE_ZOOM = 17;
const TOWN_ZOOM = 14;
/** A phone's narrow band shows a town from further away. */
const TOWN_ZOOM_NARROW = 13;
const NARROW_PX = 900;
/** The map of the opening slide comes no closer than this, however near the houses are. */
const INTRO_ZOOM_MAX = 15;

/** The point's place on the screen, in fractions: beside the text, clear of the picture. */
export const HOUSE_ANCHOR = { x: 0.52, y: 0.46 };
/** The town's place on the outlines (its name stands beside it). */
export const TOWN_ANCHOR = { x: 0.56, y: 0.62 };

/** The curve of the flight: how much it rather rises than runs (van Wijk and Nuij, 2003). */
const RHO = 1.42;
/** The time of a flight comes from its length on a Full HD screen, so the estimate and the show agree on every one. */
const REFERENCE_W = 1920;
const MS_PER_LENGTH = 350;
const FLIGHT_MIN_MS = 1200;
/** The lowest screen the show counts with, in widths (a phone held sideways). */
const SCREEN_RATIO = 0.45;

const world = (geo: PlaceGeo): { x: number; y: number } => project(geo, 0);
const geoOf = (spot: { lat: number; lng: number }): PlaceGeo => ({ lat: spot.lat, lon: spot.lng });

export const cameraCenter = (c: MapCamera): PlaceGeo => unproject({ x: c.x, y: c.y }, 0);

/** The camera that has `geo` at `anchor` of the screen. */
export function cameraAt(geo: PlaceGeo, zoom: number, size: ScreenSize, anchor: { x: number; y: number }): MapCamera {
    const p = world(geo), scale = 2 ** zoom;
    return { x: p.x + (0.5 - anchor.x) * size.w / scale, y: p.y + (0.5 - anchor.y) * size.h / scale, zoom };
}

/** The camera at a house on the map's background. */
export function houseCamera(spot: HouseSpot, size: ScreenSize): MapCamera {
    return cameraAt(geoOf(spot), spot.exact ? HOUSE_ZOOM : size.w < NARROW_PX ? TOWN_ZOOM_NARROW : TOWN_ZOOM, size, HOUSE_ANCHOR);
}

/** The camera at a house on the outlines: its region, where a border or a coast says which part of the world it is. */
export function regionCamera(spot: HouseSpot, size: ScreenSize): MapCamera {
    return cameraAt(geoOf(spot), regionZoom(size), size, TOWN_ANCHOR);
}

function regionZoom(size: ScreenSize): number {
    return 8 + Math.log2(Math.max(size.w, 600) / REFERENCE_W);
}

/** The small map of a birthplace is drawn for this size and scaled as a whole; its shape is the design's, 1.7 : 1. */
export const BIRTH_MAP_SIZE: ScreenSize = { w: 312, h: 184 };
/** The point's place in it: the town's name has room beside it. */
export const BIRTH_ANCHOR = { x: 0.4, y: 0.58 };
/** Near enough to tell the region, far enough for a border or a coast to come into it. */
const BIRTH_ZOOM = 5.6;

/** The camera of the small map at a birthplace. */
export function birthCamera(place: PlaceGeo): MapCamera {
    return cameraAt(place, BIRTH_ZOOM, BIRTH_MAP_SIZE, BIRTH_ANCHOR);
}

/** The camera with all the houses on the screen (the opening slide). `outlines` = no closer than a region. */
export function introCamera(spots: readonly HouseSpot[], size: ScreenSize, outlines = false): MapCamera | null {
    if (!spots.length) return null;
    const { center, zoom } = fitBounds(spots.map(geoOf), size.w, size.h, Math.min(size.w, size.h) * 0.15);
    const near = spots.every(s => s.lat === spots[0].lat && s.lng === spots[0].lng);
    return { ...world(center), zoom: Math.min(near ? INTRO_ZOOM_MAX : zoom, outlines ? regionZoom(size) : INTRO_ZOOM_MAX) };
}

/** Where on the screen a place lies; of the world's copies the one nearest to the middle. */
export function onScreen(geo: PlaceGeo, camera: MapCamera, size: ScreenSize): { x: number; y: number } {
    const p = world(geo), scale = 2 ** camera.zoom;
    const x = p.x + Math.round((camera.x - p.x) / TILE_SIZE) * TILE_SIZE;
    return { x: size.w / 2 + (x - camera.x) * scale, y: size.h / 2 + (p.y - camera.y) * scale };
}

/** What was drawn for the camera `drawn`, seen by `now`: a shift and a scale from the top left corner. */
export function drawnSeenBy(drawn: MapCamera, now: MapCamera, size: ScreenSize): { x: number; y: number; scale: number } {
    const scale = 2 ** (now.zoom - drawn.zoom), px = 2 ** now.zoom;
    const x = drawn.x + Math.round((now.x - drawn.x) / TILE_SIZE) * TILE_SIZE;
    return { x: size.w / 2 * (1 - scale) + (x - now.x) * px, y: size.h / 2 * (1 - scale) + (drawn.y - now.y) * px, scale };
}

export interface MapFlight {
    /** The camera at `t` (0 to 1). */
    at(t: number): MapCamera;
    /** The camera at the highest point. */
    top: MapCamera;
    /** The length of the way as it is seen (screens passed and doublings of the zoom together). */
    length: number;
}

/** The way from one camera to another: it rises, runs and comes down, one movement. */
export function mapFlight(a: MapCamera, b: MapCamera, screenW: number): MapFlight {
    const wide = (zoom: number): number => screenW / 2 ** zoom;
    const [w0, w1] = [wide(a.zoom), wide(b.zoom)];
    const dx = b.x - a.x - Math.round((b.x - a.x) / TILE_SIZE) * TILE_SIZE, dy = b.y - a.y;
    const run = Math.hypot(dx, dy);
    const zoomOf = (w: number): number => Math.log2(screenW / w);
    if (run < w0 * 1e-6) {
        const length = Math.abs(Math.log(w1 / w0)) / RHO;
        return { length, top: a.zoom < b.zoom ? a : b, at: t => ({ x: a.x + dx * t, y: a.y + dy * t, zoom: a.zoom + (b.zoom - a.zoom) * t }) };
    }
    const r2 = RHO * RHO, r4 = r2 * r2;
    const r0 = -Math.asinh((w1 * w1 - w0 * w0 + r4 * run * run) / (2 * w0 * r2 * run));
    const r1 = -Math.asinh((w1 * w1 - w0 * w0 - r4 * run * run) / (2 * w1 * r2 * run));
    const length = (r1 - r0) / RHO;
    const at = (t: number): MapCamera => {
        if (t <= 0) return a;
        if (t >= 1) return { x: a.x + dx, y: b.y, zoom: b.zoom };
        const s = r0 + RHO * length * t;
        const part = w0 / r2 * (Math.cosh(r0) * Math.tanh(s) - Math.sinh(r0)) / run;
        return { x: a.x + dx * part, y: a.y + dy * part, zoom: zoomOf(w0 * Math.cosh(r0) / Math.cosh(s)) };
    };
    // The widest view is where the curve turns; without a turn it is one of the ends.
    const turn = r0 < 0 && r1 > 0 ? -r0 / (r1 - r0) : a.zoom < b.zoom ? 0 : 1;
    return { at, top: wideView(a, b, at(turn), screenW), length };
}

/** The view over the middle of the way that holds everything seen at its height: the ground under the whole flight. */
function wideView(a: MapCamera, b: MapCamera, top: MapCamera, screenW: number): MapCamera {
    const k = 2 ** top.zoom, screenH = screenW * SCREEN_RATIO;
    const more = Math.max(1 + Math.abs(b.x - a.x) * k / screenW, 1 + Math.abs(b.y - a.y) * k / screenH);
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, zoom: top.zoom - Math.log2(more) };
}

/** Slow at both ends. */
export const easeFlight = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));

/**
 * How long the map flies between two houses (ms): within a town one short
 * shift, between towns by the length of the way, at most flightMaxMs. 0 = it
 * stands: a house without a place, or the same place again.
 */
export function flightMsBetween(a: HouseSpot | null | undefined, b: HouseSpot | null | undefined): number {
    if (!a || !b || (a.lat === b.lat && a.lng === b.lng && a.exact === b.exact)) return 0;
    if (a.town === b.town) return SLIDESHOW_TEMPO.flightMs;
    const size = { w: REFERENCE_W, h: REFERENCE_W * 9 / 16 };
    const { length } = mapFlight(houseCamera(a, size), houseCamera(b, size), size.w);
    return Math.round(Math.max(FLIGHT_MIN_MS, Math.min(SLIDESHOW_TEMPO.flightMaxMs, length * MS_PER_LENGTH)));
}
