/**
 * The map of a house (spec 030 §4, K7.2): the section "Map" of the house page.
 *
 * Pure: `houseMapHtml` returns the section's body for the window (`app`:
 * the frame src/ui/house-map-ui.ts draws the tiles into) and for the saved
 * file (`file`: no map server at all, only the location in words and links
 * to open by hand). The layers are today's map (the app's own tiles) and
 * the research's layers (`/status.houses.layers`, §4.5) the house refers to
 * (`maps[].layer`) or whose frame holds its point; no other map server is
 * named in the app. A layer the research draws in one system only (`crs`)
 * goes into its own picture of the place when the app can convert into that
 * system (S-JTSK, src/sjtsk.ts: the aerial photos of the 1950s, north turned
 * a little), else it is left out.
 */

import type { HouseUserData } from './types.js';
import { houseLocationOk, type HouseResearch } from './house-bridge.js';
import type { LiveHouseLayer } from './research-link.js';
import type { TreeHouse } from './houses.js';
import { getStringsForLang, type Language } from './strings.js';
import { safeHttpUrl } from './validation.js';
import { MAX_ZOOM, TILE_ATTRIBUTION, TILE_ATTRIBUTION_URL, TILE_SIZE, type TileRef } from './map.js';
import { sjtskBox } from './sjtsk.js';
import type { HouseMapShot, HouseMapShots } from './house-map-shot.js';

/** The zoom a house is shown at (a street: the house and its neighbours). */
export const HOUSE_MAP_ZOOM = 17;
/** The zoom of a town when the house has no point of its own. */
export const HOUSE_MAP_TOWN_ZOOM = 14;
export const HOUSE_MAP_MIN_ZOOM = 12;
/** The closest zoom: the map's tiles end there (map.ts MAX_ZOOM). */
export const HOUSE_MAP_MAX_ZOOM = MAX_ZOOM;

export type HouseMapViewKind = 'today' | 'tiles' | 'image';

/** One choice of the layer switch: today's map, a research's layer as tiles, or as a picture of the place. */
export interface HouseMapView {
    /** 'today' or the layer's id. */
    id: string;
    kind: HouseMapViewKind;
    label: string;
    layer?: LiveHouseLayer;
}

export interface HouseMapPoint { lat: number; lng: number }

/** What the map section gets (src/house-page.ts `mapHtml`). */
export interface HouseMapInput {
    mode: 'app' | 'file';
    lang: Language;
    house: TreeHouse;
    research: HouseResearch | null;
    /** The point the page may show: the app's always (a person's first), the file's only under K3.3; null none. */
    location: HouseMapPoint | null;
    layers: readonly LiveHouseLayer[];
    /** The town's point in the tree (shown when the house has none); the app only. */
    town?: HouseMapPoint | null;
    /** A person's word on the point (HouseUserData.location.how). */
    how?: NonNullable<HouseUserData['location']>['how'];
    /** The tree can be changed: Confirm location, Move the point. */
    canEdit?: boolean;
    /** The tree has a research that knows houses (the sentence of a map without its layers). */
    hasResearch?: boolean;
    /**
     * The file (spec 145 T3): the cuts of the map made for the output (today's map, the research's historical
     * layers), as pictures in the file; none: the location in words only.
     */
    shots?: HouseMapShots | null;
    /** The file: how sure the location's match with the number is (houseOutputFilter `locationSure`). */
    sure?: 'confirmed' | 'assumed' | null;
    /**
     * The app (spec 145 T3, T10): what outputs do with the house's location: shown (as each output chooses), or
     * hidden by hand; `canEdit` the button that changes it. Null: no line.
     */
    outputs?: { hidden: boolean; canEdit: boolean } | null;
}

/**
 * The systems a layer drawn in one system only can be shown in, as its own
 * picture of the place (the app converts the point into them): S-JTSK
 * (src/sjtsk.ts), the Czech aerial photos of the 1950s.
 */
export const HOUSE_MAP_IMAGE_CRS: readonly string[] = ['EPSG:5514'];

/** Metres per CSS pixel of a picture of the place at a zoom (1 m at the house's zoom: about 400 × 280 m). */
export function houseImageScale(zoom: number): number {
    return Math.pow(2, HOUSE_MAP_ZOOM - zoom);
}

/**
 * The picture of the place of a layer in S-JTSK (EPSG:5514): a GetMap of
 * `widthM` × `heightM` metres with the point in the middle, `pxW` × `pxH`
 * pixels. Null for a system the app cannot convert into.
 */
export function houseImageUrl(layer: LiveHouseLayer, point: HouseMapPoint, widthM: number, heightM: number, pxW: number, pxH: number): string | null {
    if (layer.crs !== 'EPSG:5514') return null;
    return wmsGetMapUrl(layer, 'EPSG:5514', sjtskBox(point.lat, point.lng, widthM, heightM), pxW, pxH);
}

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** "čp. 16" → "16", "Kopřivná 12" stays: the point's label. */
export function housePointLabel(text: string): string {
    return text.replace(/^\s*(?:č\.\s*p\.|čp\.|cp\.|č\.\s*ev\.|ev\.\s*č\.)\s*/i, '').trim() || text;
}

/** Is the point inside a layer's frame ([west, south, east, north])? */
export function inLayerBox(layer: Pick<LiveHouseLayer, 'bbox'>, p: HouseMapPoint): boolean {
    const [w, s, e, n] = layer.bbox;
    return p.lat >= s && p.lat <= n && p.lng >= w && p.lng <= e;
}

/**
 * The layer switch (§4): today's map first, then the research's layers the
 * house refers to or whose frame holds its point; one in a system the app
 * cannot draw in (`crs` outside HOUSE_MAP_IMAGE_CRS) is left out. Tiles
 * before pictures of the place, the relief of the terrain last.
 */
export function houseMapViews(layers: readonly LiveHouseLayer[], research: HouseResearch | null, point: HouseMapPoint | null,
    lang: Language, imageCrs: readonly string[] = HOUSE_MAP_IMAGE_CRS): HouseMapView[] {
    const M = getStringsForLang(lang).houses.page.map;
    const named = new Set((research?.maps ?? []).map(m => m.layer).filter((id): id is string => !!id));
    const seen = new Set<string>();
    const tiles: HouseMapView[] = [];
    const images: HouseMapView[] = [];
    const relief: HouseMapView[] = [];
    for (const l of layers) {
        if (seen.has(l.id) || !safeHttpUrl(l.url)) continue;
        if (!named.has(l.id) && !(point && inLayerBox(l, point))) continue;
        seen.add(l.id);
        const kind: HouseMapViewKind = l.crs ? 'image' : 'tiles';
        if (kind === 'image' && !imageCrs.includes(l.crs!)) continue;
        const label = l.kind === 'ortho' ? M.ortho : l.kind === 'ortho-1950' ? M.aerial
            : l.kind === 'relief' ? M.relief : l.label;
        (l.kind === 'relief' ? relief : kind === 'tiles' ? tiles : images).push({ id: l.id, kind, label, layer: l });
    }
    return [{ id: 'today', kind: 'today', label: M.today }, ...tiles, ...images, ...relief];
}

/** "?" or "&" to add a query to a service's address. */
function querySep(url: string): string {
    if (!url.includes('?')) return '?';
    return url.endsWith('?') || url.endsWith('&') ? '' : '&';
}

/**
 * A WMS GetMap request of a layer: `bbox` = [minx, miny, maxx, maxy] in
 * `crs`'s units, easting before northing (EPSG:3857, EPSG:5514). Version
 * 1.3.0 names the system `CRS`, 1.1.1 `SRS`.
 */
export function wmsGetMapUrl(layer: Pick<LiveHouseLayer, 'url' | 'layers' | 'format'>, crs: string,
    bbox: readonly [number, number, number, number], width: number, height: number, version: '1.3.0' | '1.1.1' = '1.3.0'): string {
    const r = (n: number): string => (Math.round(n * 100) / 100).toString();
    return `${layer.url}${querySep(layer.url)}SERVICE=WMS&VERSION=${version}&REQUEST=GetMap`
        + `&LAYERS=${encodeURIComponent(layer.layers)}&STYLES=&FORMAT=${encodeURIComponent(layer.format ?? 'image/jpeg')}`
        + `&${version === '1.3.0' ? 'CRS' : 'SRS'}=${crs}&BBOX=${bbox.map(r).join(',')}`
        + `&WIDTH=${Math.round(width)}&HEIGHT=${Math.round(height)}`;
}

const MERC_HALF = Math.PI * 6378137;

/** A Web Mercator tile's frame in metres (EPSG:3857): [minx, miny, maxx, maxy]. */
export function tileBox3857(tile: Pick<TileRef, 'x' | 'y' | 'z'>): [number, number, number, number] {
    const size = (2 * MERC_HALF) / Math.pow(2, tile.z);
    const minx = -MERC_HALF + tile.x * size;
    const maxy = MERC_HALF - tile.y * size;
    return [minx, maxy - size, minx + size, maxy];
}

/** The tile of a research's layer (a WMS service that draws in Web Mercator). */
export function wmsTileUrl(layer: Pick<LiveHouseLayer, 'url' | 'layers' | 'format'>, tile: Pick<TileRef, 'x' | 'y' | 'z'>): string {
    return wmsGetMapUrl(layer, 'EPSG:3857', tileBox3857(tile), TILE_SIZE, TILE_SIZE);
}

/** What the map says under itself: its attribution with the licence, whole as the terms want it. */
export function houseMapAttribution(view: HouseMapView): { text: string; url?: string } {
    if (!view.layer) return { text: TILE_ATTRIBUTION, url: TILE_ATTRIBUTION_URL };
    const { attribution, license } = view.layer;
    return { text: attribution.includes(license) ? attribution : `${attribution} · ${license}` };
}

/** The attribution's HTML (inside `.hmap-attr`). */
export function houseMapAttributionHtml(view: HouseMapView): string {
    const a = houseMapAttribution(view);
    return a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${esc(a.text)}</a>` : esc(a.text);
}

/** The line under the map: where the point comes from and how sure it is. */
export function housePositionText(input: Pick<HouseMapInput, 'lang' | 'location' | 'how' | 'research'>): string {
    const M = getStringsForLang(input.lang).houses.page.map;
    if (!input.location) return M.noPos;
    if (input.how === 'manual') return M.posManual;
    const loc = input.research?.location;
    if (input.how === 'confirmed' || loc?.confirmed) return M.posConfirmed;
    if (!loc) return M.posManual;
    if (loc.certainty === 'high') return loc.how === 'today-number' ? M.posHigh : M.posSure;
    if (houseLocationOk(loc)) return M.posMedium;
    return M.posUnsure;
}

/** Is the point the research's, not confirmed and not of high certainty ("Confirm location" is offered)? */
export function houseLocationUnsure(input: Pick<HouseMapInput, 'location' | 'how' | 'research'>): boolean {
    const loc = input.research?.location;
    return !!input.location && !input.how && !!loc && !loc.confirmed && loc.certainty !== 'high';
}

/** The maps to open by hand (`maps[].manual`): "Cadastral map, list 3 ↗". */
function manualMapsHtml(research: HouseResearch | null, lang: Language): string {
    const M = getStringsForLang(lang).houses.page.map;
    const kinds = M.kinds as Readonly<Record<string, string>>;
    const links = (research?.maps ?? []).flatMap(m => {
        const url = m.manual && m.url ? safeHttpUrl(m.url) : null;
        if (!url) return [];
        let host = '';
        try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* safeHttpUrl checked it */ }
        const label = [kinds[m.kind] ?? host, m.sheet].filter(Boolean).join(', ');
        return [`<a class="hmap-man-a" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`];
    });
    return links.length ? `<span class="hmap-man"><span class="hmap-mu">${esc(M.manual)}</span>${links.join('')}</span>` : '';
}

/** A map elsewhere a house's own point opens in (Milan 27 Nov 2026): only a link, nothing is sent until it is followed. */
export interface HouseElsewhereLink { id: 'osm' | 'mapy' | 'google' | 'streetview'; label: string; url: string }

/**
 * OpenStreetMap, Mapy.com, Google Maps and Street View at a house's own point, in their documented URL forms
 * without a key (Google Maps URLs `api=1`; Mapy.com `/fnc/v1/showmap`, center lon,lat), coordinates to 5 places.
 */
export function houseElsewhereLinks(p: HouseMapPoint, lang?: Language): HouseElsewhereLink[] {
    const M = getStringsForLang(lang ?? 'en').houses.page.map;
    const lat = p.lat.toFixed(5), lon = p.lng.toFixed(5);
    return [
        { id: 'osm', label: 'OpenStreetMap', url: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}` },
        { id: 'mapy', label: 'Mapy.com', url: `https://mapy.com/fnc/v1/showmap?mapset=basic&center=${lon},${lat}&zoom=18&marker=true` },
        { id: 'google', label: M.googleMaps, url: `https://www.google.com/maps/search/?api=1&query=${lat},${lon}` },
        { id: 'streetview', label: M.streetView, url: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lon}` },
    ];
}

/** Czechia's outline, rough (lon, lat; about 10 km): enough to tell Dresden or Vienna from a Czech town. */
const CZ_OUTLINE: readonly (readonly [number, number])[] = [
    [12.09, 50.32], [12.5, 50.4], [12.95, 50.42], [13.3, 50.58], [13.55, 50.71], [13.9, 50.79], [14.3, 50.88],
    [14.3, 51.06], [14.55, 51.0], [14.62, 50.93], [14.82, 50.87], [15.0, 51.03], [15.3, 50.95], [15.4, 50.8], [15.8, 50.75],
    [16.2, 50.67], [16.45, 50.66], [16.35, 50.38], [16.55, 50.15], [16.85, 50.2], [17.0, 50.43], [17.4, 50.27],
    [17.72, 50.33], [17.75, 50.1], [18.05, 50.05], [18.4, 49.95], [18.86, 49.52], [18.55, 49.42], [18.1, 49.08],
    [17.65, 48.85], [17.2, 48.85], [16.95, 48.6], [16.55, 48.78], [16.1, 48.75], [15.0, 49.0], [14.95, 48.75],
    [14.7, 48.55], [14.05, 48.6], [13.8, 48.77], [13.4, 48.97], [12.95, 49.35], [12.55, 49.65], [12.4, 49.8],
    [12.45, 49.98], [12.09, 50.2],
];

/** Slovakia's outline, rough (lon, lat; about 10 km). */
const SK_OUTLINE: readonly (readonly [number, number])[] = [
    [16.84, 48.38], [16.95, 48.62], [17.2, 48.87], [17.65, 48.85], [18.1, 49.08], [18.55, 49.42], [18.86, 49.52],
    [19.2, 49.42], [19.47, 49.61], [19.8, 49.2], [20.3, 49.4], [20.9, 49.35], [21.4, 49.43], [22.0, 49.2],
    [22.57, 49.08], [22.15, 48.4], [21.7, 48.38], [21.0, 48.52], [20.5, 48.53], [19.9, 48.15], [19.5, 48.1],
    [18.85, 47.82], [18.2, 47.74], [17.7, 47.74], [17.15, 48.0], [17.05, 48.1], [16.95, 48.2],
];

function inOutline(lng: number, lat: number, outline: readonly (readonly [number, number])[]): boolean {
    let inside = false;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
        const [xi, yi] = outline[i], [xj, yj] = outline[j];
        if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

/**
 * Whether a point lies in Czechia or Slovakia (spec 145 T28 §2, O1): within the countries' boxes (Czechia lat
 * 48.55–51.06, lon 12.09–18.86; Slovakia lat 47.73–49.61, lon 16.83–22.57) and their rough outlines, enough to
 * tell whether Mapy.com's street view is worth offering (the boxes alone take in Dresden).
 */
export function houseInCzSk(p: HouseMapPoint): boolean {
    const { lat, lng } = p;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    const cz = lat >= 48.55 && lat <= 51.06 && lng >= 12.09 && lng <= 18.86 && inOutline(lng, lat, CZ_OUTLINE);
    return cz || (lat >= 47.73 && lat <= 49.61 && lng >= 16.83 && lng <= 22.57 && inOutline(lng, lat, SK_OUTLINE));
}

/** "Open elsewhere: OpenStreetMap ↗ · Mapy.com ↗ · Google Maps ↗ · Street View ↗ · today's view" ('' without a point). */
export function houseElsewhereHtml(p: HouseMapPoint | null | undefined, lang?: Language): string {
    if (!p) return '';
    const M = getStringsForLang(lang ?? 'en').houses.page.map;
    const links = houseElsewhereLinks(p, lang).map(l =>
        `<a class="hmap-else-a" data-else="${l.id}" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)} ↗</a>`);
    return `<span class="hmap-else"><span class="hmap-mu">${esc(M.elsewhere)}</span>${links.join('<span class="hmap-else-sep" aria-hidden="true">·</span>')}`
        + `<span class="hmap-else-note" title="${esc(M.todayViewTip)}">${esc(M.todayView)}</span></span>`;
}

/** "49.6118° N, 15.2251° E". */
function coordsText(p: HouseMapPoint): string {
    const f = (n: number): string => (Math.round(Math.abs(n) * 1e4) / 1e4).toFixed(4);
    return `${f(p.lat)}° ${p.lat >= 0 ? 'N' : 'S'}, ${f(p.lng)}° ${p.lng >= 0 ? 'E' : 'W'}`;
}

/** One cut of the map in a file or a book: the picture, its name and its attribution with the licence (spec 145 T3). */
export function houseMapShotHtml(shot: HouseMapShot, alt: string): string {
    const attr = shot.attributionUrl
        ? `<a href="${esc(shot.attributionUrl)}" target="_blank" rel="noopener noreferrer">${esc(shot.attribution)}</a>` : esc(shot.attribution);
    return `<figure class="hmap-shot" data-shot="${esc(shot.view)}">`
        + `<img class="hmap-shot-img" src="${esc(shot.src)}" alt="${esc(alt)}" width="${shot.width}" height="${shot.height}">`
        + `<figcaption><span class="hmap-shot-l">${esc(shot.label)}</span><span class="hmap-shot-attr">${attr}</span></figcaption></figure>`;
}

/** The most pictures a file's layer switch picks between (its CSS has a rule for each, house-page-css.ts). */
export const HOUSE_SHOT_SWITCH_MAX = 8;

/**
 * The pictures of a file's map section ('' none): today's map first, the historical layers after it. With more than
 * one, a switch of the layers as in the app (spec 145 T10) — radios and CSS, no script: the picture of the chosen
 * layer shows; a browser without `:has` and the print show them all side by side.
 */
function shotsHtml(input: HouseMapInput): string {
    const shots = [input.shots?.today, ...(input.shots?.layers ?? [])].filter((x): x is HouseMapShot => !!x).slice(0, HOUSE_SHOT_SWITCH_MAX);
    if (!shots.length) return '';
    const M = getStringsForLang(input.lang).houses.page.map;
    const alt = (s: HouseMapShot): string => s.view === 'today' ? M.shotAlt(input.house.text) : M.layerShotAlt(s.label, input.house.text);
    if (shots.length === 1) return `<div class="hmap-shots">${houseMapShotHtml(shots[0]!, alt(shots[0]!))}</div>`;
    const name = `hmap-sw-${input.house.id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const bar = `<div class="hmap-layers hmap-sw-bar" role="radiogroup" aria-label="${esc(M.layers)}">`
        + shots.map((s, i) => `<label class="hmap-layer hmap-sw-opt"><input class="hmap-sw-in" type="radio" name="${esc(name)}" data-i="${i}"`
            + `${i === 0 ? ' checked' : ''}><span>${esc(s.label)}</span></label>`).join('') + '</div>';
    return `<div class="hmap-shots hmap-sw">${bar}`
        + shots.map((s, i) => houseMapShotHtml(s, alt(s)).replace('<figure class="hmap-shot"', `<figure class="hmap-shot" data-i="${i}"`)).join('')
        + '</div>';
}

/** "Today's location · number match confirmed / assumed" (spec 145 T3). */
export function houseSureText(lang: Language, sure: 'confirmed' | 'assumed'): string {
    const M = getStringsForLang(lang).houses.page.map;
    return sure === 'confirmed' ? M.sureConfirmed : M.sureAssumed;
}

/** "49.6118° N, 15.2251° E". */
export function houseCoordsText(p: HouseMapPoint): string {
    return coordsText(p);
}

/**
 * The section's body: '' = no section. The app's frame (`.hmap`, drawn by
 * src/ui/house-map-ui.ts) carries the point, the town's point and the
 * layers as data; the file only the location in words with its links.
 */
export function houseMapHtml(input: HouseMapInput): string {
    const M = getStringsForLang(input.lang).houses.page.map;
    const manual = manualMapsHtml(input.research, input.lang);
    if (input.mode === 'file') {
        // No map server in the file: the location in words, links to open by hand (K3.3: only with the location).
        // The cuts of the map made for the file (spec 145 T3) are pictures in it, never live tiles.
        const p = input.location;
        if (!p) return '';
        const pos = input.sure ? houseSureText(input.lang, input.sure) : housePositionText(input);
        return `${shotsHtml(input)}<div class="hmap-u hmap-u--file"><span class="hmap-pos"><span>${esc(pos)}</span>`
            + `<span class="hmap-coords">${esc(coordsText(p))}</span></span>`
            + `${houseElsewhereHtml(p, input.lang)}${manual}</div>`;
    }
    const point = input.location ?? input.town ?? null;
    if (!point) return '';
    const views = houseMapViews(input.layers, input.research, input.location, input.lang);
    const label = housePointLabel(input.house.text);
    const switcher = views.length > 1
        ? `<div class="sel-seg hmap-layers" role="radiogroup" aria-label="${esc(M.layers)}">`
            + views.map((v, i) => `<button type="button" class="sel-opt hmap-layer" data-sel-form="seg" role="radio" aria-checked="${i === 0}"`
                + ` data-hmap-view="${esc(v.id)}">${esc(v.label)}</button>`).join('') + '</div>'
        : input.hasResearch ? `<p class="hmap-note">${esc(M.onlyToday)}</p>` : '';
    const acts = input.canEdit ? [
        houseLocationUnsure(input) ? `<button type="button" class="hmap-act" data-hmap-act="confirm">${esc(M.confirmPos)}</button>` : '',
        `<button type="button" class="hmap-act" data-hmap-act="move">${esc(M.move)}</button>`,
    ].join('') : '';
    const data = {
        point, own: !!input.location, label,
        views: views.map(v => ({ id: v.id, kind: v.kind, label: v.label, ...(v.layer ? { layer: v.layer } : {}) })),
    };
    return `<div class="hmap-wrap" data-hmap="${esc(JSON.stringify(data))}">`
        + (switcher ? `<div class="hmap-top">${switcher}</div>` : '')
        + `<div class="hmap${input.location ? '' : ' hmap--town'}">`
        + '<div class="hmap-tiles" aria-hidden="true"></div>'
        + `<span class="hpt${input.location ? ' main' : ' town'}" role="img" aria-label="${esc(M.point(input.house.text))}" style="left:50%;top:50%">${esc(input.location ? label : '')}</span>`
        + `<span class="hmap-zoom"><button type="button" class="hmap-zin" aria-label="${esc(getStringsForLang(input.lang).map.zoomIn)}">+</button>`
        + `<button type="button" class="hmap-zout" aria-label="${esc(getStringsForLang(input.lang).map.zoomOut)}">−</button></span>`
        + `<span class="hmap-attr">${houseMapAttributionHtml(views[0])}</span>`
        + '</div>'
        + `<div class="hmap-u"><span class="hmap-pos"><span class="hmap-pos-t">${esc(housePositionText(input))}</span>`
        + (acts ? `<span class="hmap-acts">${acts}</span>` : '') + '</span>'
        + houseElsewhereHtml(input.location, input.lang) + manual + '</div>' + outputsHtml(input) + '</div>';
}

/** The app's line of what outputs do with the location, with Hide / Show location in outputs (spec 145 T3). */
function outputsHtml(input: HouseMapInput): string {
    const o = input.outputs;
    if (!o || !input.location) return '';
    const M = getStringsForLang(input.lang).houses.page.map;
    const btn = o.canEdit
        ? `<button type="button" class="hmap-act hmap-out-act" data-hp-act="hide-location" data-hide="${o.hidden ? 'show' : 'hide'}">${esc(o.hidden ? M.showOut : M.hideOut)}</button>`
        : '';
    return `<p class="hmap-out${o.hidden ? ' hmap-out--hidden' : ''}"><span class="hmap-out-t">${esc(o.hidden ? M.outHidden : M.outShown)}</span>${btn}</p>`;
}
