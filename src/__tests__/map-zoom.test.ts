/**
 * Smooth zoom of the maps (spec 145 T16, 1214): the pure maths of src/map-zoom.ts
 * (tiles between two levels, the glide's frames, wheel and touchpad, pinch,
 * where a gesture settles) and MapZoomMotion over a fake map with a fake clock
 * (buttons glide to a whole level, a touchpad follows by fractions and settles,
 * a pinch follows the fingers and settles, reduced motion jumps as before,
 * another move of the map stops the motion).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { project, tileRectInView, tilesForViewport, unproject, TILE_SIZE, type Point } from '../map.js';
import {
    motionTileLevel, pinchView, settleZoom, wheelSteps, wheelZoom, zoomEase, zoomFrame,
    PINCH_WHEEL_PX_PER_LEVEL, WHEEL_PX_PER_LEVEL, WHEEL_SETTLE_MS, ZOOM_MOTION_MS, type MapView,
} from '../map-zoom.js';
import { MapZoomMotion } from '../ui/map-zoom-motion.js';

const PRAGUE = { lat: 50.0755, lon: 14.4378 };
const W = 800, H = 600;

/** The ground under a viewport pixel of a view. */
function groundAt(v: MapView, at: Point) {
    const c = project(v.center, v.zoom);
    return unproject({ x: c.x - W / 2 + at.x, y: c.y - H / 2 + at.y }, v.zoom);
}

describe('tiles between two levels', () => {
    it('at a whole zoom draws the tiles as before (256 px, the level of the zoom)', () => {
        const tiles = tilesForViewport(PRAGUE, 10, W, H);
        expect(tiles.every(t => t.z === 10 && t.size === TILE_SIZE)).toBe(true);
    });

    it('between two levels shows the tiles of the nearest level, scaled, covering the whole view', () => {
        const tiles = tilesForViewport(PRAGUE, 10.4, W, H);
        expect(tiles.every(t => t.z === 10)).toBe(true);
        const size = TILE_SIZE * Math.pow(2, 0.4);
        expect(tiles[0].size).toBeCloseTo(size, 6);
        expect(Math.min(...tiles.map(t => t.left))).toBeLessThanOrEqual(0);
        expect(Math.min(...tiles.map(t => t.top))).toBeLessThanOrEqual(0);
        expect(Math.max(...tiles.map(t => t.left + size))).toBeGreaterThanOrEqual(W);
        expect(Math.max(...tiles.map(t => t.top + size))).toBeGreaterThanOrEqual(H);
    });

    it('with a level held, the old tiles shrink when zooming out (nothing of another level)', () => {
        const tiles = tilesForViewport(PRAGUE, 9.5, W, H, 10);
        expect(tiles.every(t => t.z === 10)).toBe(true);
        expect(tiles[0].size).toBeCloseTo(TILE_SIZE / Math.SQRT2, 6);
    });

    it('a place stays on its spot of the scaled tiles', () => {
        // The centre of the view lies where the tile under it says, at any zoom between levels.
        for (const zoom of [10, 10.3, 10.75]) {
            const tiles = tilesForViewport(PRAGUE, zoom, W, H, 10);
            const p = project(PRAGUE, 10);
            const wx = Math.floor(p.x / TILE_SIZE), wy = Math.floor(p.y / TILE_SIZE);
            const t = tiles.find(x => x.wx === wx && x.y === wy)!;
            const s = t.size! / TILE_SIZE;
            expect(t.left + (p.x - wx * TILE_SIZE) * s).toBeCloseTo(W / 2, 6);
            expect(t.top + (p.y - wy * TILE_SIZE) * s).toBeCloseTo(H / 2, 6);
        }
    });

    it('places a tile of another level (kept under the new ones) where tilesForViewport would', () => {
        const t = tilesForViewport(PRAGUE, 11.2, W, H, 11)[3];
        const r = tileRectInView(t.z, t.wx, t.y, PRAGUE, 11.2, W, H);
        expect(r.left).toBeCloseTo(t.left, 6);
        expect(r.top).toBeCloseTo(t.top, 6);
        expect(r.size).toBeCloseTo(t.size!, 6);
    });

    it('holds the start level within one level of it, then takes the nearest', () => {
        expect(motionTileLevel(10.6, 10)).toBe(10);
        expect(motionTileLevel(9.2, 10)).toBe(10);
        expect(motionTileLevel(11.4, 10)).toBe(11);
        expect(motionTileLevel(8.6, 10)).toBe(9);
        expect(motionTileLevel(7.6, null)).toBe(8);
    });
});

describe('the glide', () => {
    it('eases out and ends exactly at the whole level', () => {
        expect(zoomEase(0)).toBe(0);
        expect(zoomEase(1)).toBe(1);
        expect(zoomEase(0.5)).toBeGreaterThan(0.5);
        const from = { center: PRAGUE, zoom: 10 };
        expect(zoomFrame(from, 11, { x: 400, y: 300 }, W, H, 1).zoom).toBe(11);
        expect(zoomFrame(from, 11, { x: 400, y: 300 }, W, H, 2).zoom).toBe(11);
        const mid = zoomFrame(from, 11, { x: 400, y: 300 }, W, H, 0.5).zoom;
        expect(mid).toBeGreaterThan(10.5);
        expect(mid).toBeLessThan(11);
    });

    it('keeps the spot under the anchor (the mouse) in place in every frame', () => {
        const from = { center: PRAGUE, zoom: 10 };
        const anchor = { x: 120, y: 470 };
        const g0 = groundAt(from, anchor);
        for (const k of [0.1, 0.4, 0.8, 1]) {
            const g = groundAt(zoomFrame(from, 12, anchor, W, H, k), anchor);
            expect(g.lat).toBeCloseTo(g0.lat, 9);
            expect(g.lon).toBeCloseTo(g0.lon, 9);
        }
    });
});

describe('wheel and touchpad', () => {
    it('a mouse wheel notch is one whole level (gliding)', () => {
        expect(wheelZoom({ deltaY: -100, deltaMode: 0, ctrlKey: false })).toEqual({ kind: 'step', dz: 1 });
        expect(wheelZoom({ deltaY: 120, deltaMode: 0, ctrlKey: false })).toEqual({ kind: 'step', dz: -1 });
        expect(wheelZoom({ deltaY: 3, deltaMode: 1, ctrlKey: false })).toEqual({ kind: 'step', dz: -1 });
        expect(wheelZoom({ deltaY: -4.000244140625, deltaMode: 0, ctrlKey: false })).toEqual({ kind: 'step', dz: 1 });
    });

    it('a touchpad scroll is a fraction of a level', () => {
        const w = wheelZoom({ deltaY: 10, deltaMode: 0, ctrlKey: false });
        expect(w.kind).toBe('fine');
        expect(w.dz).toBeCloseTo(-10 / WHEEL_PX_PER_LEVEL, 9);
    });

    it('a touchpad pinch (ctrlKey) follows the browser\'s own scale', () => {
        const w = wheelZoom({ deltaY: -5, deltaMode: 0, ctrlKey: true });
        expect(w.kind).toBe('fine');
        expect(w.dz).toBeCloseTo(5 / PINCH_WHEEL_PX_PER_LEVEL, 9);
        // exp(-deltaY/100) of scale = log2 of it in levels.
        expect(w.dz).toBeCloseTo(Math.log2(Math.exp(5 / 100)), 9);
        // A big jump of a pinch is still at most one level per event.
        expect(wheelZoom({ deltaY: -500, deltaMode: 0, ctrlKey: true }).dz).toBe(1);
    });

    it('reduced motion sums fractions into whole steps', () => {
        let acc = 0, steps = 0;
        for (let i = 0; i < 10; i++) {
            const s = wheelSteps(acc, 0.15);
            acc = s.acc;
            steps += s.step;
        }
        expect(steps).toBe(1);
        expect(acc).toBeCloseTo(0.5, 9);
        expect(wheelSteps(0, -1)).toEqual({ step: -1, acc: 0 });
    });
});

describe('where a gesture settles', () => {
    it('on the next level the way it went past 0.3 of a level, else back', () => {
        expect(settleZoom(10.2, 10, 2, 18)).toBe(10);
        expect(settleZoom(10.35, 10, 2, 18)).toBe(11);
        expect(settleZoom(10.9, 10, 2, 18)).toBe(11);
        expect(settleZoom(11.2, 10, 2, 18)).toBe(11);
        expect(settleZoom(9.8, 10, 2, 18)).toBe(10);
        expect(settleZoom(9.6, 10, 2, 18)).toBe(9);
        expect(settleZoom(8.75, 10, 2, 18)).toBe(9);
        expect(settleZoom(8.6, 10, 2, 18)).toBe(8);
        expect(settleZoom(12, 12, 2, 18)).toBe(12);
        expect(settleZoom(18, 17, 2, 18)).toBe(18);
        expect(settleZoom(2.1, 3, 2, 18)).toBe(2);
    });
});

describe('pinch', () => {
    it('twice the spread is one level more; the spot under the fingers stays under them', () => {
        const start = { center: PRAGUE, zoom: 10 };
        const mid = { x: 300, y: 200 };
        const v = pinchView(start, mid, 100, mid, 200, W, H, 2, 18);
        expect(v.zoom).toBeCloseTo(11, 9);
        const g0 = groundAt(start, mid), g = groundAt(v, mid);
        expect(g.lat).toBeCloseTo(g0.lat, 9);
        expect(g.lon).toBeCloseTo(g0.lon, 9);
    });

    it('a midpoint that moves pans the map with it', () => {
        const start = { center: PRAGUE, zoom: 10 };
        const v = pinchView(start, { x: 300, y: 200 }, 100, { x: 360, y: 260 }, 140, W, H, 2, 18);
        const g0 = groundAt(start, { x: 300, y: 200 }), g = groundAt(v, { x: 360, y: 260 });
        expect(g.lat).toBeCloseTo(g0.lat, 9);
        expect(g.lon).toBeCloseTo(g0.lon, 9);
        expect(v.zoom).toBeCloseTo(10 + Math.log2(1.4), 9);
    });

    it('stays within the limits', () => {
        const start = { center: PRAGUE, zoom: 17 };
        expect(pinchView(start, { x: 1, y: 1 }, 10, { x: 1, y: 1 }, 1000, W, H, 2, 18).zoom).toBe(18);
    });
});

// ---- MapZoomMotion over a fake map, on a fake clock ----

let now = 0;
let nextFrame = 1;
const frames = new Map<number, (ts: number) => void>();

function tick(ms: number): void {
    for (let t = 0; t < ms; t += 16) {
        now += 16;
        vi.advanceTimersByTime(16);
        const due = [...frames.values()];
        frames.clear();
        for (const cb of due) cb(now);
    }
}

function fakeMap(opts: { reduced?: boolean; zoom?: number } = {}) {
    const map = {
        view: { center: { ...PRAGUE }, zoom: opts.zoom ?? 10 } as MapView,
        draws: [] as Array<{ zoom: number; level?: number; fetch: boolean; busy: boolean }>,
        motion: null as unknown as MapZoomMotion,
    };
    map.motion = new MapZoomMotion({
        view: () => map.view,
        setView: v => { map.view = v; },
        size: () => ({ width: W, height: H }),
        draw: () => {
            const t = map.motion.tiles();
            map.draws.push({ zoom: map.view.zoom, level: t.level, fetch: t.fetch, busy: map.motion.busy() });
        },
        limits: () => ({ min: 2, max: 18 }),
        reducedMotion: () => !!opts.reduced,
    });
    return map;
}

describe('MapZoomMotion', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        now = 0;
        frames.clear();
        vi.stubGlobal('requestAnimationFrame', (cb: (ts: number) => void) => { const id = nextFrame++; frames.set(id, cb); return id; });
        vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
        vi.spyOn(performance, 'now').mockImplementation(() => now);
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('+ glides in ~250 ms: the old tiles scaled meanwhile (nothing new asked for), then the new level at rest', () => {
        const m = fakeMap();
        m.motion.zoomBy(1, { x: W / 2, y: H / 2 });
        expect(m.view.zoom).toBe(10);      // nothing jumps at once
        tick(96);
        const mid = m.draws.filter(d => d.busy);
        expect(mid.length).toBeGreaterThan(2);
        expect(mid.every(d => d.zoom > 10 && d.zoom < 11 && d.level === 10 && !d.fetch)).toBe(true);
        tick(ZOOM_MOTION_MS);
        expect(m.view.zoom).toBe(11);
        expect(Number.isInteger(m.view.zoom)).toBe(true);
        const last = m.draws[m.draws.length - 1];
        expect(last).toEqual({ zoom: 11, level: undefined, fetch: true, busy: false });
        expect(m.motion.busy()).toBe(false);
    });

    it('the centre stays put for the buttons (anchor in the middle)', () => {
        const m = fakeMap();
        m.motion.zoomBy(-1, { x: W / 2, y: H / 2 });
        tick(ZOOM_MOTION_MS + 32);
        expect(m.view.zoom).toBe(9);
        expect(m.view.center.lat).toBeCloseTo(PRAGUE.lat, 9);
        expect(m.view.center.lon).toBeCloseTo(PRAGUE.lon, 9);
    });

    it('clicks during a glide add up', () => {
        const m = fakeMap();
        m.motion.zoomBy(1, { x: W / 2, y: H / 2 });
        tick(64);
        m.motion.zoomBy(1, { x: W / 2, y: H / 2 });
        expect(m.motion.target()).toBe(12);
        tick(ZOOM_MOTION_MS + 32);
        expect(m.view.zoom).toBe(12);
    });

    it('reduced motion: + jumps at once, one draw, no glide', () => {
        const m = fakeMap({ reduced: true });
        m.motion.zoomBy(1, { x: W / 2, y: H / 2 });
        expect(m.view.zoom).toBe(11);
        expect(m.draws).toEqual([{ zoom: 11, level: undefined, fetch: true, busy: false }]);
        expect(m.motion.busy()).toBe(false);
    });

    it('stops at the limits', () => {
        const m = fakeMap({ zoom: 18 });
        m.motion.zoomBy(1, { x: W / 2, y: H / 2 });
        tick(ZOOM_MOTION_MS + 32);
        expect(m.view.zoom).toBe(18);
        expect(m.draws).toEqual([]);
    });

    it('a touchpad follows by fractions at once and settles on a whole level after it rests', () => {
        const m = fakeMap();
        for (let i = 0; i < 8; i++) {
            m.motion.wheel({ deltaY: -10, deltaMode: 0, ctrlKey: false }, { x: 200, y: 150 });
            tick(16);
        }
        expect(m.view.zoom).toBeCloseTo(10 + 80 / WHEEL_PX_PER_LEVEL, 6);  // 10.4
        expect(m.draws.length).toBeGreaterThan(0);
        expect(m.draws.every(d => d.level === 10 && !d.fetch)).toBe(true);
        tick(WHEEL_SETTLE_MS + ZOOM_MOTION_MS + 64);
        expect(m.view.zoom).toBe(11);
        expect(m.motion.busy()).toBe(false);
    });

    it('a small touchpad move goes back to the level it started at', () => {
        const m = fakeMap();
        m.motion.wheel({ deltaY: 20, deltaMode: 0, ctrlKey: false }, { x: 200, y: 150 });
        tick(16);
        expect(m.view.zoom).toBeCloseTo(9.9, 6);
        tick(WHEEL_SETTLE_MS + ZOOM_MOTION_MS + 64);
        expect(m.view.zoom).toBe(10);
    });

    it('reduced motion: a touchpad jumps a whole level only once its fractions make one', () => {
        const m = fakeMap({ reduced: true });
        for (let i = 0; i < 4; i++) m.motion.wheel({ deltaY: -40, deltaMode: 0, ctrlKey: false }, { x: 200, y: 150 });
        expect(m.view.zoom).toBe(10);
        m.motion.wheel({ deltaY: -40, deltaMode: 0, ctrlKey: false }, { x: 200, y: 150 });
        expect(m.view.zoom).toBe(11);
        expect(m.draws.every(d => Number.isInteger(d.zoom))).toBe(true);
    });

    it('a pinch follows the fingers smoothly and settles on a whole level once they are up', () => {
        const m = fakeMap();
        const mid = { x: 400, y: 300 };
        m.motion.pinchStart(mid, 100);
        m.motion.pinchMove(mid, 130);
        tick(16);
        expect(m.view.zoom).toBeCloseTo(10 + Math.log2(1.3), 9);
        m.motion.pinchMove(mid, 160);
        tick(16);
        expect(m.view.zoom).toBeCloseTo(10 + Math.log2(1.6), 9);   // 10.68: no whole step yet
        m.motion.pinchEnd();
        tick(ZOOM_MOTION_MS + 32);
        expect(m.view.zoom).toBe(11);
        expect(m.motion.busy()).toBe(false);
    });

    it('reduced motion: a pinch steps a whole level at 1.4× of the spread, as before', () => {
        const m = fakeMap({ reduced: true });
        const mid = { x: 400, y: 300 };
        m.motion.pinchStart(mid, 100);
        m.motion.pinchMove(mid, 130);
        tick(16);
        expect(m.view.zoom).toBe(10);
        m.motion.pinchMove(mid, 145);
        tick(16);
        expect(m.view.zoom).toBe(11);
        m.motion.pinchEnd();
        expect(m.view.zoom).toBe(11);
    });

    it('another move of the map (Fit, following) stops the glide where that one put it', () => {
        const m = fakeMap();
        m.motion.zoomBy(1, { x: W / 2, y: H / 2 });
        tick(64);
        m.view = { center: { lat: 49, lon: 16 }, zoom: 8 };
        tick(ZOOM_MOTION_MS);
        expect(m.view).toEqual({ center: { lat: 49, lon: 16 }, zoom: 8 });
        expect(m.motion.busy()).toBe(false);
    });

    it('a drag during a glide moves the map and the glide still ends on the whole level', () => {
        const m = fakeMap();
        m.motion.zoomBy(1, { x: W / 2, y: H / 2 });
        tick(64);
        m.motion.pan(50, 0);
        tick(ZOOM_MOTION_MS);
        expect(m.view.zoom).toBe(11);
        expect(m.view.center.lon).toBeLessThan(PRAGUE.lon);   // dragged right: the map shows more of the west
    });
});
