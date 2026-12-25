/**
 * The map under a show of houses (spec 056 §6): it stands at the house of the
 * current stop and flies to the next one. The arithmetic is src/slideshow-map.ts.
 *
 * Two scenes lie over each other, each with a camera of its own. The outlines
 * the app carries show the region and the town's name; they work without a
 * network. The background of the Map tab (map-tiles.ts: its server, its
 * loading) shows the house's surroundings over them once it has come, and only
 * where it was agreed to there. Nothing is asked here and nothing is reported:
 * without the background the outlines stay.
 *
 * A scene is made of sheets: what was drawn for one camera, moved and scaled
 * as a whole during a flight. So a flight asks only for the background of its
 * end and of its highest point, never for all the levels between.
 */

import { outlinePaths, outlineResolution, viewBounds, type OutlineView } from '../map-outlines.js';
import { TILE_ATTRIBUTION, tilesForViewport, tileUrl } from '../map.js';
import { SettingsManager } from '../settings.js';
import {
    cameraCenter, drawnSeenBy, easeFlight, flightMsBetween, houseCamera, introCamera, mapFlight, onScreen, regionCamera,
    type HouseSpot, type MapCamera, type MapFlight, type ScreenSize,
} from '../slideshow-map.js';
import { SLIDESHOW_TEMPO } from '../slideshow-tempo.js';
import { loadMapTile, mapTilesBlocked, releaseMapTile } from './map-tiles.js';

/** The background is shown when this much of the screen has come. */
const ENOUGH = 0.7;
/** A sheet this many levels away from the camera is a patch or a blur: it gives way to the others. */
const FAR_LEVELS = 2.5;
/** A sheet of outlines is drawn this many screens beyond each edge. */
const OUTLINE_MARGIN = 0.6;

interface Sheet { el: HTMLElement; camera: MapCamera; tiles: HTMLImageElement[] }
interface Dot { el: HTMLElement; lat: number; lng: number }

const svgPath = (cls: string, d: string): string => (d ? `<path class="${cls}" d="${d}"/>` : '');

class Scene {
    readonly el = document.createElement('div');
    private readonly ground = document.createElement('div');
    private sheets: Sheet[] = [];
    private dots: Dot[] = [];
    camera: MapCamera | null = null;
    private flight: MapFlight | null = null;

    constructor(readonly outlines: boolean, private readonly changed: () => void) {
        this.el.className = `sst-map-scene ${outlines ? 'is-outlines' : 'is-tiles'}`;
        this.ground.className = 'sst-map-ground';
        this.el.append(this.ground);
        if (outlines) return;
        const credit = document.createElement('div');
        credit.className = 'sst-map-credit';
        credit.textContent = TILE_ATTRIBUTION;
        this.el.append(credit);
    }

    /** Stand at `camera`, or start to fly there (`moving`); the dots of the way's start stay until it ends. */
    go(camera: MapCamera, dots: readonly HouseSpot[], named: boolean, size: ScreenSize, moving: boolean): void {
        this.flight = moving && this.camera ? mapFlight(this.camera, camera, size.w) : null;
        const leaving = this.flight ? this.sheets.slice(-1) : [];
        for (const sheet of this.sheets) if (!leaving.includes(sheet)) this.drop(sheet);
        this.sheets = leaving;
        const top = this.flight?.top;
        // Between two views far apart the background of the highest point lies under both.
        if (top && this.camera && top.zoom < Math.min(camera.zoom, this.camera.zoom) - 1) this.sheets.unshift(this.draw(top, size, true));
        this.sheets.push(this.draw(camera, size, false));
        if (!this.flight) this.dropDots();
        for (const d of this.dots) d.el.classList.add('is-old');
        for (const spot of dots) this.dots.push(this.dot(spot, named));
        this.place(this.flight ? this.camera! : camera, size);
        this.camera = camera;
    }

    /** The flight at `t`; at its end only what stands there is left. */
    step(t: number, size: ScreenSize): void {
        if (!this.flight || !this.camera) return;
        if (t < 1) { this.place(this.flight.at(easeFlight(t)), size); return; }
        this.flight = null;
        this.place(this.camera, size);
        for (const sheet of this.sheets.splice(0, this.sheets.length - 1)) this.drop(sheet);
        const old = this.dots.filter(d => d.el.classList.contains('is-old'));
        this.dots = this.dots.filter(d => !old.includes(d));
        for (const d of old) {
            d.el.classList.add('is-out');
            setTimeout(() => d.el.remove(), SLIDESHOW_TEMPO.fadeOutMs);
        }
    }

    /** Has the background of the place it stands at (or flies to) come? */
    get ready(): boolean {
        const tiles = this.sheets[this.sheets.length - 1]?.tiles ?? [];
        return tiles.length > 0 && tiles.filter(t => t.dataset.tileState === 'loaded').length >= tiles.length * ENOUGH;
    }

    clear(): void {
        for (const sheet of this.sheets) this.drop(sheet);
        this.sheets = [];
        this.dropDots();
        this.camera = this.flight = null;
    }

    private place(now: MapCamera, size: ScreenSize): void {
        for (const s of this.sheets) {
            const { x, y, scale } = drawnSeenBy(s.camera, now, size);
            s.el.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
            if (s.el.dataset.top !== undefined) continue;
            const far = Math.abs(now.zoom - s.camera.zoom);
            s.el.style.opacity = String(Math.max(0, Math.min(1, FAR_LEVELS - far)));
        }
        for (const d of this.dots) {
            const p = onScreen({ lat: d.lat, lon: d.lng }, now, size);
            d.el.style.transform = `translate(${p.x}px, ${p.y}px)`;
        }
    }

    private draw(camera: MapCamera, size: ScreenSize, top: boolean): Sheet {
        const el = document.createElement('div');
        el.className = 'sst-map-sheet';
        if (top) el.dataset.top = '';
        const sheet: Sheet = { el, camera, tiles: [] };
        if (this.outlines) el.innerHTML = outlineSvg(camera, size);
        else {
            for (const t of tilesForViewport(cameraCenter(camera), camera.zoom, size.w, size.h)) {
                const img = document.createElement('img');
                img.className = 'map-tile';
                img.alt = '';
                img.decoding = 'async';
                Object.assign(img.style, { left: `${t.left}px`, top: `${t.top}px`, width: `${t.size ?? 256}px`, height: `${t.size ?? 256}px` });
                img.addEventListener('load', () => this.changed());
                sheet.tiles.push(img);
                el.append(img);
                loadMapTile(img, tileUrl(t));
            }
        }
        this.ground.append(el);
        if (top) this.ground.prepend(el);
        return sheet;
    }

    private dot(spot: HouseSpot, named: boolean): Dot {
        const el = document.createElement('div');
        el.className = 'sst-map-dot';
        el.append(document.createElement('i'));
        if (named) {
            const name = document.createElement('span');
            name.textContent = spot.town;
            el.append(name);
        }
        this.el.append(el);
        return { el, lat: spot.lat, lng: spot.lng };
    }

    private drop(sheet: Sheet): void {
        for (const img of sheet.tiles) {
            releaseMapTile(img);
            img.removeAttribute('src');
        }
        sheet.el.remove();
    }

    private dropDots(): void {
        for (const d of this.dots) d.el.remove();
        this.dots = [];
    }
}

function outlineSvg(camera: MapCamera, size: ScreenSize): string {
    const k = 2 ** camera.zoom, margin = Math.max(size.w, size.h) * OUTLINE_MARGIN;
    const view: OutlineView = { x0: camera.x - size.w / 2 / k, y0: camera.y - size.h / 2 / k, k, width: size.w, height: size.h, margin };
    const res = outlineResolution(viewBounds(view));
    const paths = outlinePaths(view, res, { land: true });
    // The world drawn by its land lies on water; nearer by there are the lines only.
    return `<svg class="${paths.land ? 'has-land' : ''}" width="${size.w}" height="${size.h}" viewBox="0 0 ${size.w} ${size.h}" aria-hidden="true">`
        + (paths.land ? `<rect class="sst-map-water" x="${-margin}" y="${-margin}" width="${size.w + 2 * margin}" height="${size.h + 2 * margin}"/>` : '')
        + `${svgPath('sst-map-land', paths.land)}${svgPath('sst-map-coast', paths.coast)}${svgPath('sst-map-border', paths.borders)}</svg>`;
}

/** What the map stands at: a house, or all the houses of the show (the opening slide). */
type Stand = { house: HouseSpot } | { houses: readonly HouseSpot[] };

export class SlideshowMap {
    private readonly el = document.createElement('div');
    private readonly outlines = new Scene(true, () => { /* drawn at once */ });
    private readonly tiles = new Scene(false, () => this.judge());
    private stand: Stand | null = null;
    private frame = 0;
    /** The map changes nothing after this (performance.now): the quiet end of a stop. */
    private quietAt = Infinity;

    /** `host` = the show's layer; the map lies under everything in it. */
    constructor(host: HTMLElement) {
        this.el.className = 'sst-map';
        this.el.setAttribute('aria-hidden', 'true');
        const shade = document.createElement('div');
        shade.className = 'sst-map-shade';
        this.el.append(this.outlines.el, this.tiles.el, shade);
        host.prepend(this.el);
    }

    /** Is the map flying? Its text waits for the end. */
    get flying(): boolean { return this.frame !== 0; }

    /** All the houses behind the show's name. */
    showAll(spots: readonly HouseSpot[]): void {
        this.stand = spots.length ? { houses: spots } : null;
        this.settle();
    }

    /**
     * Go to a house; returns how long the flight takes (ms), 0 = none: it
     * stands there already, was asked to jump (`atOnce`), or the house has no
     * place and the map stays where it is.
     */
    flyTo(spot: HouseSpot | null, atOnce: boolean): number {
        if (!spot) {
            if (this.frame) this.settle();
            return 0;
        }
        const from = this.stand;
        const ms = !from ? 0 : 'house' in from ? flightMsBetween(from.house, spot) : SLIDESHOW_TEMPO.flightMaxMs;
        this.stand = { house: spot };
        if (atOnce || !ms) {
            if (ms || !from || this.frame) this.settle();
            return 0;
        }
        this.arrange(true);
        const start = performance.now();
        const step = (now: number): void => {
            const t = Math.min(1, Math.max(0, (now - start) / ms));
            const size = this.size();
            for (const scene of [this.outlines, this.tiles]) scene.step(t, size);
            this.frame = t < 1 ? requestAnimationFrame(step) : 0;
            if (t < 1) return;
            this.el.classList.remove('is-flying');
            this.judge();
        };
        this.el.classList.add('is-flying');
        this.frame = requestAnimationFrame(step);
        return ms;
    }

    /** From `at` on (performance.now) a background that comes late does not show any more. */
    quietFrom(at: number): void {
        this.quietAt = at;
    }

    /** The screen has another size: the same place, drawn anew. */
    resize(): void {
        if (this.stand) this.settle();
    }

    remove(): void {
        cancelAnimationFrame(this.frame);
        this.frame = 0;
        this.outlines.clear();
        this.tiles.clear();
        this.el.remove();
    }

    private size(): ScreenSize {
        return { w: this.el.clientWidth || 1, h: this.el.clientHeight || 1 };
    }

    /** Stand at the place at once, whatever was flying. */
    private settle(): void {
        cancelAnimationFrame(this.frame);
        this.frame = 0;
        this.el.classList.remove('is-flying');
        this.arrange(false);
    }

    private arrange(moving: boolean): void {
        this.quietAt = Infinity;
        const size = this.size(), stand = this.stand;
        const allowed = SettingsManager.isMapTilesAcknowledged() && !mapTilesBlocked();
        const go = (scene: Scene): void => {
            if (!stand || (!scene.outlines && !allowed)) { scene.clear(); return; }
            if ('house' in stand) {
                const { house } = stand;
                if (scene.outlines) scene.go(regionCamera(house, size), [house], true, size, moving);
                // Without an exact place no point: it would say where the house stands.
                else scene.go(houseCamera(house, size), house.exact ? [house] : [], false, size, moving);
            } else scene.go(introCamera(stand.houses, size, scene.outlines)!, stand.houses.filter(h => h.exact), false, size, moving);
        };
        go(this.outlines);
        go(this.tiles);
        if (!moving) this.judge();
    }

    /** The background is seen where enough of it is there; in a flight it stays as it began. */
    private judge(): void {
        const el = this.tiles.el, ready = !!this.tiles.camera && this.tiles.ready;
        if (this.flying || (performance.now() > this.quietAt && ready)) return;
        el.classList.toggle('is-in', ready);
    }
}
