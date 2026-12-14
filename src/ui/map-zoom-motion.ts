/**
 * Smooth zoom of the maps over time (spec 145 T16), shared by the Map tab
 * (src/ui/map-ui.ts) and the map of a house page (src/ui/house-map-ui.ts).
 *
 * - The + / − buttons, a wheel's notch and a double click glide to the next
 *   whole level in ZOOM_MOTION_MS; more clicks meanwhile add up.
 * - A touchpad (scroll or pinch) moves by fractions of a level at once and,
 *   WHEEL_SETTLE_MS after its last event, glides to a whole level.
 * - A two-finger pinch follows the fingers and glides to a whole level once
 *   they are all up.
 * - prefers-reduced-motion: reduce: whole-level jumps as before (a pinch steps
 *   at 1.4× / 0.7× of the spread).
 *
 * While the view moves its tiles are those of the level it started at
 * (`tiles()`): they grow or shrink, nothing new is asked for, and at rest the
 * sharp tiles of the new level come in over them (syncTileLayer keeps the old
 * ones underneath until the new ones are there).
 */

import {
    panCenter, pinchZoomStep, tileRectInView, tilesForViewport, zoomAround, TILE_SIZE, type Point, type TileRef,
} from '../map.js';
import {
    motionTileLevel, pinchView, settleZoom, wheelSteps, wheelZoom, zoomFrame,
    WHEEL_SETTLE_MS, ZOOM_MOTION_MS, type MapView,
} from '../map-zoom.js';

/** What the motion needs of a map. */
export interface ZoomMotionHost {
    /** The view now (null: the map is not drawn). */
    view(): MapView | null;
    /** Take a view (a fraction of a level while it moves). */
    setView(v: MapView): void;
    size(): { width: number; height: number };
    /** Draw the view now; `busy()` false: the motion ended, the view is at rest. */
    draw(): void;
    limits(): { min: number; max: number };
    /** Default: the system's prefers-reduced-motion. */
    reducedMotion?(): boolean;
}

function systemReducedMotion(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export class MapZoomMotion {
    /** The level whose tiles the moving view shows (null: at rest). */
    private level: number | null = null;
    private drawnLevel: number | null = null;
    /** The view this motion set last: another (Fit, following, a house framed) ends the motion. */
    private mine: MapView | null = null;
    private frame = 0;
    private queued = 0;
    private anim: { from: MapView; to: number; anchor: Point; start: number } | null = null;
    private fine: { from: number; anchor: Point; timer: ReturnType<typeof setTimeout> | null } | null = null;
    private pinch: { start: MapView; mid: Point; spread: number; from: number; last: Point } | null = null;
    /** Reduced motion: fractions of the wheel summed, the pinch's spread at its last step. */
    private stepAcc = 0;
    private stepTimer: ReturnType<typeof setTimeout> | null = null;
    private stepSpread = 0;

    constructor(private readonly host: ZoomMotionHost) {}

    private reduced(): boolean {
        return (this.host.reducedMotion ?? systemReducedMotion)();
    }

    /** The view is gliding or following a gesture. */
    busy(): boolean {
        return !!(this.anim || this.fine || this.pinch);
    }

    /** The whole level the motion goes to (null: none). */
    target(): number | null {
        if (this.anim) return this.anim.to;
        const v = this.host.view();
        if (!v || !this.busy()) return null;
        const { min, max } = this.host.limits();
        return settleZoom(v.zoom, this.fine?.from ?? this.pinch?.from ?? v.zoom, min, max);
    }

    /**
     * The tiles to draw now: of which level, and whether new ones may be asked
     * for (not while the view moves within a level of where it started).
     */
    tiles(): { level?: number; fetch: boolean } {
        this.ownView();
        if (!this.busy()) {
            this.level = null;
            this.drawnLevel = null;
            return { fetch: true };
        }
        const v = this.host.view()!;
        this.level = motionTileLevel(v.zoom, this.level);
        const fetch = this.level !== this.drawnLevel;
        this.drawnLevel = this.level;
        return { level: this.level, fetch };
    }

    /** Somebody else moved the map (Fit, following, a house framed): the motion stops where it is. */
    private ownView(): void {
        if (!this.busy() || !this.mine) return;
        const v = this.host.view();
        if (!v || v.center !== this.mine.center || v.zoom !== this.mine.zoom) this.stop();
    }

    /** Stop every motion without drawing (the view stays where it is). */
    stop(): void {
        if (this.frame) cancelAnimationFrame(this.frame);
        if (this.queued) cancelAnimationFrame(this.queued);
        if (this.fine?.timer) clearTimeout(this.fine.timer);
        this.frame = 0;
        this.queued = 0;
        this.anim = null;
        this.fine = null;
        this.pinch = null;
        this.level = null;
        this.drawnLevel = null;
        this.mine = null;
    }

    private set(v: MapView): void {
        this.mine = v;
        this.host.setView(v);
    }

    /** A motion starts from the view now: its tiles stay those of its level. */
    private begin(v: MapView): void {
        if (this.level === null) {
            this.level = Math.round(v.zoom);
            this.drawnLevel = this.level;
        }
        this.mine = v;
    }

    /** One draw per frame for a gesture's events. */
    private queueDraw(): void {
        if (this.queued) return;
        this.queued = requestAnimationFrame(() => {
            this.queued = 0;
            this.host.draw();
        });
    }

    private jump(v: MapView, toZoom: number, anchor: Point): void {
        const { width, height } = this.host.size();
        this.stop();
        this.host.setView(zoomAround(v.center, v.zoom, toZoom, anchor, width, height));
        this.host.draw();
    }

    /** The + / − buttons, a wheel's notch, a double click: `delta` whole levels around `anchor` (a viewport pixel). */
    zoomBy(delta: number, anchor: Point): void {
        this.ownView();
        const v = this.host.view();
        if (!v) return;
        const { min, max } = this.host.limits();
        const base = this.anim ? this.anim.to : Math.round(v.zoom);
        const to = clamp(base + delta, Math.ceil(min), Math.floor(max));
        if (this.reduced()) {
            if (to !== v.zoom) this.jump(v, to, anchor);
            return;
        }
        if (to === v.zoom && !this.busy()) return;
        this.glideTo(to, anchor);
    }

    /** Glide from the view now to the whole level `to`. */
    private glideTo(to: number, anchor: Point): void {
        const v = this.host.view();
        if (!v) return;
        if (this.fine?.timer) clearTimeout(this.fine.timer);
        this.fine = null;
        this.pinch = null;
        if (this.frame) cancelAnimationFrame(this.frame);
        this.frame = 0;
        this.begin(v);
        if (to === v.zoom) {
            this.finish(v);
            return;
        }
        this.anim = { from: v, to, anchor, start: performance.now() };
        const step = (ts: number): void => {
            this.frame = 0;
            this.ownView();
            const a = this.anim;
            if (!a) return;
            const { width, height } = this.host.size();
            const k = Math.max(0, ts - a.start) / ZOOM_MOTION_MS;
            const next = zoomFrame(a.from, a.to, a.anchor, width, height, k);
            if (k >= 1) {
                this.finish(next);
                return;
            }
            this.set(next);
            this.host.draw();
            this.frame = requestAnimationFrame(step);
        };
        this.frame = requestAnimationFrame(step);
    }

    /** The motion is over: the view at rest on a whole level, drawn with its own tiles. */
    private finish(v: MapView): void {
        this.stop();
        this.host.setView({ center: v.center, zoom: Math.round(v.zoom) });
        this.host.draw();
    }

    /** A wheel event over the map at `anchor`. */
    wheel(e: { deltaY: number; deltaMode: number; ctrlKey: boolean }, anchor: Point): void {
        this.ownView();
        const v = this.host.view();
        if (!v) return;
        const w = wheelZoom(e);
        if (w.dz === 0) return;
        if (this.reduced()) {
            const s = wheelSteps(w.kind === 'step' ? 0 : this.stepAcc, w.dz);
            this.stepAcc = s.acc;
            if (this.stepTimer) clearTimeout(this.stepTimer);
            this.stepTimer = setTimeout(() => { this.stepAcc = 0; this.stepTimer = null; }, WHEEL_SETTLE_MS);
            if (s.step !== 0) this.zoomBy(s.step, anchor);
            return;
        }
        if (w.kind === 'step') {
            this.zoomBy(w.dz, anchor);
            return;
        }
        // A touchpad: the map follows at once; at rest it settles on a whole level.
        const { min, max } = this.host.limits();
        const { width, height } = this.host.size();
        if (this.anim) {
            if (this.frame) cancelAnimationFrame(this.frame);
            this.frame = 0;
            this.anim = null;
        }
        this.pinch = null;
        if (!this.fine) this.fine = { from: v.zoom, anchor, timer: null };
        this.begin(v);
        this.fine.anchor = anchor;
        const z = clamp(v.zoom + w.dz, min, max);
        this.set(zoomAround(v.center, v.zoom, z, anchor, width, height));
        this.queueDraw();
        if (this.fine.timer) clearTimeout(this.fine.timer);
        this.fine.timer = setTimeout(() => {
            const f = this.fine;
            const now = this.host.view();
            if (!f || !now) return;
            f.timer = null;
            this.glideTo(settleZoom(now.zoom, f.from, min, max), f.anchor);
        }, WHEEL_SETTLE_MS);
    }

    /** Two fingers down (midpoint, spread in viewport pixels). */
    pinchStart(mid: Point, spread: number): void {
        this.ownView();
        const v = this.host.view();
        if (!v) return;
        if (this.reduced()) {
            this.stepSpread = spread;
            return;
        }
        if (this.frame) cancelAnimationFrame(this.frame);
        this.frame = 0;
        this.anim = null;
        if (this.fine?.timer) clearTimeout(this.fine.timer);
        this.fine = null;
        const from = this.pinch?.from ?? v.zoom;
        this.begin(v);
        this.pinch = { start: v, mid, spread, from, last: mid };
    }

    /** The fingers moved. */
    pinchMove(mid: Point, spread: number): void {
        this.ownView();
        const v = this.host.view();
        if (!v) return;
        const { min, max } = this.host.limits();
        const { width, height } = this.host.size();
        if (this.reduced()) {
            const { step, baseline } = pinchZoomStep(spread, this.stepSpread);
            this.stepSpread = baseline;
            const to = clamp(Math.round(v.zoom) + step, Math.ceil(min), Math.floor(max));
            if (step !== 0 && to !== v.zoom) {
                this.host.setView(zoomAround(v.center, v.zoom, to, mid, width, height));
                this.queueDraw();
            }
            return;
        }
        const p = this.pinch;
        if (!p) return;
        p.last = mid;
        this.set(pinchView(p.start, p.mid, p.spread, mid, spread, width, height, min, max));
        this.queueDraw();
    }

    /** Every finger is up: the pinch settles on a whole level. */
    pinchEnd(): void {
        this.ownView();
        const p = this.pinch;
        const v = this.host.view();
        if (!p || !v) return;
        const { min, max } = this.host.limits();
        this.glideTo(settleZoom(v.zoom, p.from, min, max), p.last);
    }

    /** One finger drags the map (also between a pinch's fingers going up), by viewport pixels. */
    pan(dx: number, dy: number): void {
        this.ownView();
        const v = this.host.view();
        if (!v) return;
        if (this.anim) {
            // The glide goes on from a start moved the same way on the ground.
            const f = Math.pow(2, this.anim.from.zoom - v.zoom);
            this.anim.from = { center: panCenter(this.anim.from.center, this.anim.from.zoom, dx * f, dy * f), zoom: this.anim.from.zoom };
        }
        const next = { center: panCenter(v.center, v.zoom, dx, dy), zoom: v.zoom };
        if (this.busy()) this.set(next);
        else this.host.setView(next);
        this.queueDraw();
    }
}

/** True when a tile has its picture, or will not get one (failed, refused): nothing more to wait for. */
function tileSettled(img: HTMLImageElement): boolean {
    const state = img.dataset.tileState;
    if (state === 'loaded' || state === 'failed' || img.dataset.tileAccess === 'blocked') return true;
    // A tile loaded by map-tiles.ts says so in tileState; another (a WMS layer) by the image itself.
    if (img.dataset.tileUrl) return false;
    return !!img.getAttribute('src') && img.complete;
}

function tileLoaded(img: HTMLImageElement): boolean {
    return !!img.getAttribute('src') && img.complete && img.naturalWidth > 0 && img.dataset.tileState !== 'failed';
}

function placeTile(img: HTMLImageElement, left: number, top: number, size: number): void {
    img.style.left = `${left}px`;
    img.style.top = `${top}px`;
    // A scaled tile overlaps its neighbours by half a pixel: no hairline seams between them.
    const edge = Math.abs(size - TILE_SIZE) < 1e-6 ? '' : `${size + 0.5}px`;
    img.style.width = edge;
    img.style.height = edge;
}

export function tileKey(t: Pick<TileRef, 'z' | 'wx' | 'y'>): string {
    return `${t.z}/${t.wx}/${t.y}`;
}

/**
 * Draw the tiles of a view into `layer`, diffed against `live` (key → <img>,
 * kept by the caller across draws): tiles already there are only moved (and
 * scaled between two levels), new ones made by `create` (unless `fetch` is
 * false), and gone ones released by `release`. The loaded tiles of another
 * level stay under the new level's tiles until those have all come, so a
 * zoom never flashes an empty map.
 */
export function syncTileLayer(
    layer: HTMLElement, live: Map<string, HTMLImageElement>, view: MapView, width: number, height: number,
    opts: { level?: number; fetch: boolean; create: (t: TileRef) => HTMLImageElement; release: (img: HTMLImageElement) => void },
): void {
    const wanted = tilesForViewport(view.center, view.zoom, width, height, opts.level);
    const level = wanted[0]?.z;
    const seen = new Set<string>();
    const prune = (): void => {
        for (const [, img] of live) if (!img.dataset.backdrop && !tileSettled(img)) return;
        for (const [key, img] of live) {
            if (!img.dataset.backdrop) continue;
            opts.release(img);
            img.remove();
            live.delete(key);
        }
    };
    for (const t of wanted) {
        const key = tileKey(t);
        let img = live.get(key);
        if (!img) {
            if (!opts.fetch) continue;
            img = opts.create(t);
            img.addEventListener('load', prune);
            img.addEventListener('error', prune);
            layer.appendChild(img);
            live.set(key, img);
        }
        seen.add(key);
        delete img.dataset.backdrop;
        placeTile(img, t.left, t.top, t.size ?? TILE_SIZE);
    }
    let ready = true;
    for (const key of seen) if (!tileSettled(live.get(key)!)) { ready = false; break; }
    for (const [key, img] of live) {
        if (seen.has(key)) continue;
        const [z, wx, y] = key.split('/').map(Number);
        if (!ready && z !== level && tileLoaded(img)) {
            const r = tileRectInView(z, wx, y, view.center, view.zoom, width, height);
            if (r.left < width && r.top < height && r.left + r.size > 0 && r.top + r.size > 0) {
                // Under the tiles of the view: first in the layer.
                if (!img.dataset.backdrop) {
                    img.dataset.backdrop = '1';
                    layer.prepend(img);
                }
                placeTile(img, r.left, r.top, r.size);
                continue;
            }
        }
        opts.release(img);
        img.remove();
        live.delete(key);
    }
}
