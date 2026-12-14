/**
 * Slippy-map maths (A6). Pure functions only — no DOM, no network.
 *
 * The app has no runtime dependencies and ships as one HTML file, so a map
 * library is not an option: this module is the whole engine. It converts
 * lat/lon to Web Mercator pixels, works out which tiles a viewport needs, and
 * frames a set of points. src/ui/map-ui.ts turns that into <img> tiles.
 *
 * Tiles are the only part that needs the internet — everything a tree knows
 * about its places (the coordinates) lives in its own file.
 */

import { PlaceGeo } from './types.js';

/** Standard raster tile edge, in CSS pixels. */
export const TILE_SIZE = 256;
export const MIN_ZOOM = 2;
export const MAX_ZOOM = 18;

/** Web Mercator cannot represent the poles; this is the usual cutoff. */
const MAX_LAT = 85.05112878;

export interface Point { x: number; y: number }

/** One tile to draw, with where it goes relative to the viewport's top-left. */
export interface TileRef {
    x: number;
    y: number;
    z: number;
    /**
     * Unwrapped world column. `x` is wrapped into [0, 2^z) for the tile URL, so
     * two copies of the same tile either side of the date line share `x`; `wx`
     * keeps them apart. It is also a stable identity for a tile across pans
     * (only its `left`/`top` change), which is what tile diffing keys on.
     */
    wx: number;
    /** CSS offset inside the map container. */
    left: number;
    top: number;
    /**
     * Edge in CSS pixels: TILE_SIZE at a whole zoom; a view between two levels
     * shows the tiles of `z` scaled by 2^(zoom − z) (a smooth zoom on its way).
     * tilesForViewport always sets it; absent: TILE_SIZE.
     */
    size?: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** lat/lon → absolute world pixel at `zoom` (origin = top-left of the world). */
export function project(geo: PlaceGeo, zoom: number): Point {
    const scale = TILE_SIZE * Math.pow(2, zoom);
    const lat = clamp(geo.lat, -MAX_LAT, MAX_LAT);
    const sin = Math.sin((lat * Math.PI) / 180);
    return {
        x: ((geo.lon + 180) / 360) * scale,
        y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
    };
}

/** World pixel → lat/lon. Inverse of project(). */
export function unproject(p: Point, zoom: number): PlaceGeo {
    const scale = TILE_SIZE * Math.pow(2, zoom);
    const n = Math.PI - 2 * Math.PI * (p.y / scale);
    return {
        lat: (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))),
        lon: (p.x / scale) * 360 - 180,
    };
}

/**
 * Every tile needed to cover a `width`×`height` viewport centred on `center`.
 * Tiles outside the world are dropped; the x axis wraps so panning across the
 * date line keeps drawing.
 *
 * `zoom` may lie between two levels (a smooth zoom on its way): the tiles are
 * those of `level` (default: the nearest whole level), each scaled to `size`.
 */
export function tilesForViewport(center: PlaceGeo, zoom: number, width: number, height: number, level?: number): TileRef[] {
    const zoomNow = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    const z = Math.round(clamp(level ?? zoomNow, MIN_ZOOM, MAX_ZOOM));
    const scale = Math.pow(2, zoomNow - z);
    const size = TILE_SIZE * scale;
    const c = project(center, z);
    // World pixel (at level z) at the viewport's top-left corner; the viewport spans width/scale of them.
    const originX = c.x - width / 2 / scale;
    const originY = c.y - height / 2 / scale;
    const count = Math.pow(2, z);

    const tiles: TileRef[] = [];
    const firstX = Math.floor(originX / TILE_SIZE);
    const lastX = Math.floor((originX + width / scale) / TILE_SIZE);
    const firstY = Math.floor(originY / TILE_SIZE);
    const lastY = Math.floor((originY + height / scale) / TILE_SIZE);

    for (let ty = firstY; ty <= lastY; ty++) {
        if (ty < 0 || ty >= count) continue;  // above the north pole / below the south
        for (let tx = firstX; tx <= lastX; tx++) {
            tiles.push({
                x: ((tx % count) + count) % count,  // wrap around the date line
                y: ty,
                z,
                wx: tx,
                left: (tx * TILE_SIZE - originX) * scale,
                top: (ty * TILE_SIZE - originY) * scale,
                size,
            });
        }
    }
    return tiles;
}

/**
 * Where one tile (level `z`, unwrapped column `wx`, row `y`) stands in a view
 * of any zoom: a tile of the level before a zoom, kept under the new level's
 * tiles until they come.
 */
export function tileRectInView(z: number, wx: number, y: number, center: PlaceGeo, zoom: number, width: number, height: number): { left: number; top: number; size: number } {
    const scale = Math.pow(2, zoom - z);
    const c = project(center, z);
    return {
        left: (wx * TILE_SIZE - c.x) * scale + width / 2,
        top: (y * TILE_SIZE - c.y) * scale + height / 2,
        size: TILE_SIZE * scale,
    };
}

/** Where a place sits inside the viewport, in CSS pixels from its top-left. */
export function pointInViewport(geo: PlaceGeo, center: PlaceGeo, zoom: number, width: number, height: number): Point {
    const p = project(geo, zoom);
    const c = project(center, zoom);
    return { x: p.x - c.x + width / 2, y: p.y - c.y + height / 2 };
}

/** Move the centre by a screen-pixel drag (dragging right moves the map right). */
export function panCenter(center: PlaceGeo, zoom: number, dx: number, dy: number): PlaceGeo {
    const c = project(center, zoom);
    return unproject({ x: c.x - dx, y: c.y - dy }, zoom);
}

/**
 * Zoom while keeping `anchor` (a viewport pixel, e.g. the mouse) over the same
 * spot on the ground — the behaviour every map has.
 */
export function zoomAround(center: PlaceGeo, zoom: number, nextZoom: number, anchor: Point, width: number, height: number): { center: PlaceGeo; zoom: number } {
    const z2 = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
    if (z2 === zoom) return { center, zoom };
    const ground = unproject(
        { x: project(center, zoom).x - width / 2 + anchor.x, y: project(center, zoom).y - height / 2 + anchor.y },
        zoom,
    );
    // Keep `ground` under the same anchor pixel at the new zoom.
    const g2 = project(ground, z2);
    const c2 = { x: g2.x - anchor.x + width / 2, y: g2.y - anchor.y + height / 2 };
    return { center: unproject(c2, z2), zoom: z2 };
}

/** Wrap any longitude into the standard [-180, 180) range. */
export function normalizeLon(lon: number): number {
    return ((lon + 180) % 360 + 360) % 360 - 180;
}

/**
 * Put a set of longitudes into one contiguous frame so a cluster that straddles
 * the ±180° meridian (Alaska at -179°, Siberia at +179°) is measured across its
 * true 2° width, not the 358° the raw numbers suggest. The empty ocean is the
 * LARGEST gap around the circle; everything on the far side of it from the
 * cluster is lifted by 360° so the whole cluster reads as an ascending run.
 * With no antimeridian crossing the largest gap is the ordinary wrap-around and
 * nothing shifts — identical to plain longitudes.
 */
export function unwrapLongitudes(raw: number[]): number[] {
    const norm = raw.map(normalizeLon);
    if (norm.length < 2) return norm;
    const sorted = [...norm].sort((a, b) => a - b);
    // Start with the wrap-around gap (last point up to the first, +360).
    let maxGap = sorted[0] + 360 - sorted[sorted.length - 1];
    let reference = sorted[0];   // first point after that gap
    for (let i = 1; i < sorted.length; i++) {
        const gap = sorted[i] - sorted[i - 1];
        if (gap > maxGap) { maxGap = gap; reference = sorted[i]; }
    }
    // Points west of the cluster's start sit across the meridian — lift them.
    return norm.map(lon => (lon < reference ? lon + 360 : lon));
}

/**
 * Frame all `points` in a `width`×`height` viewport. A single point gets a
 * sensible town-level zoom rather than the maximum, so it keeps some context.
 * Longitudes are unwrapped first so a set spanning the ±180° meridian frames
 * tightly instead of zooming out to the whole world.
 */
export function fitBounds(points: PlaceGeo[], width: number, height: number, padding = 60): { center: PlaceGeo; zoom: number } {
    if (points.length === 0) return { center: { lat: 50, lon: 15 }, zoom: MIN_ZOOM };
    if (points.length === 1) return { center: points[0], zoom: 11 };

    const lats = points.map(p => clamp(p.lat, -MAX_LAT, MAX_LAT));
    const lons = unwrapLongitudes(points.map(p => p.lon));
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const center: PlaceGeo = {
        // Latitude is a Mercator (non-linear) midpoint; longitude is linear, so
        // the plain average of the unwrapped span is right — rewrapped to a real
        // coordinate afterwards.
        lat: unproject({ x: 0, y: (project({ lat: Math.min(...lats), lon: 0 }, 0).y + project({ lat: Math.max(...lats), lon: 0 }, 0).y) / 2 }, 0).lat,
        lon: normalizeLon((minLon + maxLon) / 2),
    };

    // Largest zoom where the whole span still fits inside the padded viewport.
    const usableW = Math.max(50, width - padding * 2);
    const usableH = Math.max(50, height - padding * 2);
    let best = MIN_ZOOM;
    for (let z = MIN_ZOOM; z <= MAX_ZOOM; z++) {
        const xs = lons.map(lon => project({ lat: 0, lon }, z).x);
        const ys = lats.map(lat => project({ lat, lon: 0 }, z).y);
        if (Math.max(...xs) - Math.min(...xs) > usableW) break;
        if (Math.max(...ys) - Math.min(...ys) > usableH) break;
        best = z;
    }
    return { center, zoom: best };
}

/**
 * OpenStreetMap raster tile. Tiles are fetched by the browser as plain images
 * when the map is open — that is the only thing the map needs online, and it
 * carries no data about the tree beyond which area is being looked at.
 */
export function tileUrl(tile: TileRef): string {
    return `https://tile.openstreetmap.org/${tile.z}/${tile.x}/${tile.y}.png`;
}

/**
 * How a tile is asked for.
 * - 'plain': an ordinary <img>. The browser sends the page as Referer, which
 *   the OSM tile policy requires of web pages.
 * - 'tagged': fetch() with an X-Requested-With app id. Used where no Referer
 *   can be sent (the app opened as a file: file:// pages send none, and
 *   privacy add-ons strip it): the OSM servers accept such requests (they
 *   answer the CORS preflight for exactly this header) and the policy names
 *   the X-Requested-With app id as identification.
 */
export type TileAccess = 'plain' | 'tagged';

/** The app id sent as X-Requested-With in 'tagged' tile requests. */
export const TILE_REQUESTED_WITH = 'info.stromapp.strom';

/** Pages served over http(s) send a Referer; anything else (file:, blob:) does not. */
export function initialTileAccess(protocol: string): TileAccess {
    return protocol === 'http:' || protocol === 'https:' ? 'plain' : 'tagged';
}

/**
 * Whether a tile response is a refusal. The OSM servers answer a blocked
 * request with HTTP 200 and the "Access blocked" picture, marked only by
 * `Cache-Control: no-cache` (a real tile always carries a max-age) — so an
 * <img> cannot tell, and an error status alone would miss it.
 */
export function isBlockedTileResponse(status: number, cacheControl: string | null): boolean {
    if (status < 200 || status >= 300) return true;
    return /\bno-(cache|store)\b/i.test(cacheControl ?? '');
}

/** Required by the OSM tile policy and shown in the map corner. */
export const TILE_ATTRIBUTION = '© OpenStreetMap contributors';
export const TILE_ATTRIBUTION_URL = 'https://www.openstreetmap.org/copyright';

/**
 * Pinch thresholds. The map zoom is INTEGER tile zoom, not a continuous scale,
 * so a pinch cannot smoothly grow the picture — it must decide when the fingers
 * have moved far enough apart (or together) to warrant the next whole step.
 * Spreading to 1.4× steps in; pinching to 0.7× steps out. The gap between the
 * two (rather than a single 1.0 boundary) stops a jittering pinch from flipping
 * the zoom back and forth around one point.
 */
export const PINCH_ZOOM_IN_RATIO = 1.4;
export const PINCH_ZOOM_OUT_RATIO = 0.7;

/**
 * Given the current finger spread and the spread measured at the last zoom step,
 * decide whether a stepped (integer-zoom) map should take a step now.
 *
 * Returns the step (−1, 0 or +1) and the baseline the NEXT step is measured
 * against: after a step the baseline resets to the current spread, so each
 * further 1.4×/0.7× triggers the following step; with no step the baseline is
 * carried through unchanged.
 */
export function pinchZoomStep(
    currentSpread: number,
    baselineSpread: number,
): { step: -1 | 0 | 1; baseline: number } {
    if (baselineSpread <= 0 || currentSpread <= 0) {
        return { step: 0, baseline: currentSpread };
    }
    const ratio = currentSpread / baselineSpread;
    if (ratio >= PINCH_ZOOM_IN_RATIO) return { step: 1, baseline: currentSpread };
    if (ratio <= PINCH_ZOOM_OUT_RATIO) return { step: -1, baseline: currentSpread };
    return { step: 0, baseline: baselineSpread };
}
