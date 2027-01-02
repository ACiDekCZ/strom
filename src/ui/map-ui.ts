/**
 * Map view (A6): the family's places plotted on a real map.
 *
 * Two things are deliberately separated here:
 *   - COORDINATES are data. They are looked up once, with the user's explicit
 *     consent, and stored in their own tree file — after that the map knows
 *     where everything is even with no internet.
 *   - TILES (the map picture itself) cannot fit in a single HTML file, so they
 *     are loaded from OpenStreetMap while the map is open. Without internet the
 *     view says so instead of pretending.
 *
 * The maths lives in src/map.ts, the network call in src/geocode.ts; this
 * module is the DOM and the flow. See src/ui/module.ts for the composition
 * pattern.
 */

import type { KnownStreets } from '../streets.js';
import { treeSpellings } from '../tree-held.js';
import { canvasBusy } from './canvas-busy.js';
import { stampedGeo } from '../place-find.js';
import { DataManager } from '../data.js';
import { townHouseCount } from './houses-ui.js';
import { houseNamedTitle } from '../houses.js';
import { PATH_HOUSE_KEY, pathHouseGenerations } from '../map-lines.js';
import { MAP_HOUSE_BUBBLE } from './map-houses-ui.js';
import { TreeRenderer } from '../renderer.js';
import { SettingsManager } from '../settings.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { isConfirmedLocation, placeStateBadge, type PlaceIdentity } from '../place-identity.js';
import { checkFindingText, placeFormerLine, placeLocationLabel } from '../places-dialog.js';
import { mapBarState, mapBubbleResearch, mapPlacesToFind, type MapBarAction } from '../place-actions.js';
import type { PlacesResearchAccess } from '../places-bridge.js';
import { researchBridgeActionLabel } from './research-open-mark.js';
import { placeGeoHash } from '../place-records.js';
import { PersonId, PlaceGeo } from '../types.js';
import {
    collectPlaces, placeKey, PlaceUsage, MapKind, MAP_KINDS, isMapKind, groupTownPoints, knownStreets, MapPoint, TownPoint,
    mapPointHasPerson, mapPointPersonIds, mapPointRowCount, soloPersons, type PlaceShare,
} from '../places.js';
import { sharedNames } from '../shared-with-line.js';
import { lifeEventLabel } from '../person-sources.js';
import { getWindowRole } from '../windows/window-role.js';
import { PERSON_CHOSEN_EVENT } from '../windows/window-selection.js';
import { KIND_MARK, houseMatches, kindMarks } from '../map-bubble.js';
import { MQ_MOBILE, MQ_PHONE_BAR } from '../breakpoints.js';
import { collectDatedPlacePoints, DatedPlaceHarvest, datedRowCount } from '../map-time.js';
import { shownYear, yearOf } from '../dates.js';
import { placeMapLabels, type LabelBox } from '../map-labels.js';
import { mapSpellingPlaces } from '../place-groups.js';
import {
    fitBounds, panCenter, pointInViewport, tileUrl,
    MAX_ZOOM, MIN_ZOOM, TILE_ATTRIBUTION, TILE_ATTRIBUTION_URL,
} from '../map.js';
import { MapZoomMotion, syncTileLayer } from './map-zoom-motion.js';
import { GEOCODE_TIMEOUT_MS, geocodePlaces, placesCentroid, type GeocodeFailure } from '../geocode.js';
import { serviceFailText } from './busy.js';
import { uiModule } from './module.js';
import { loadMapTile, mapTilesBlocked, mapTilesFailedIn, onMapTilesChange, releaseMapTile, retryMapTiles, tilesFailedNote } from './map-tiles.js';

import { iconSvg } from '../icons.js';
import { shownName } from '../person-name.js';
import { barHtml } from './prog-bar.js';
import { scopePersonIds as mapScopePersonIds, type ViewScope as MapScope } from '../view-scope.js';
import { getSelection, selectionIds, selectionText } from './view-selection-ui.js';
import { PLACES_OPEN_ACTION, satResearchForward, type PlacesOpenArgs } from '../windows/window-sat-research.js';
import { guardEdit } from './browse-mode-ui.js';
import { onResearchCameUp } from './research-came-up.js';

// Spec 172 §5: switched on from a mark, the open map's bar, notices and bubble take in the research's steps in place.
onResearchCameUp(function () {
    this.refreshMapPlaceStates();
});
/** A place that has coordinates and therefore something to draw. */
export interface MappedPlace {
    key: string;
    usage: PlaceUsage;
    geo: PlaceGeo;
}

export type { ViewScope as MapScope } from '../view-scope.js';

/** Recomputes --map-floor for the current map canvas (see watchMapFloor). */
let mapFloorUpdate: (() => void) | null = null;

/** The map point whose bubble is open (a place key or 'town:…'), null when closed. */
let openPoint: string | null = null;
/**
 * A bubble asked for before the background was allowed ("On the map" of a house or a place, 1127 N2): it
 * would cover the notice card, so it waits and opens once the background is allowed.
 */
let pendingBubble: { kind: 'house' | 'place'; id: string } | null = null;
/** The open town bubble's house search, and the houses (houseKey, NO_HOUSE) shown with all their people. */
let townQuery = '';
let townExpanded = new Set<string>();
/** openPoint of a bubble of the research's work alone (no map point of its own). */
const WORK_BUBBLE = '\u0001work:';
/** The "no house number" group in townExpanded. */
const NO_HOUSE = '\u0000';
/** The people outside the selection in a place's bubble (spec 098 §11d), their group in townExpanded. */
const OUTSIDE = '\u0002outside';
/** Above this many houses a town bubble gets its search and shortens each house's people. */
const TOWN_BIG = 30;
/** A sheet's point clear of the map's top-left corner and of the sheet: half an open pill (scaled 1.2) and a gap. */
const SHEET_POINT_CLEAR = 28;
/** The opacity of what lies outside the window's selection highlighted (spec 098 §11d, as `.evidence-dim`). */
export const MAP_DIM = 0.45;

/** Some of `ids` in `set`. */
function someIn(ids: Iterable<PersonId>, set: ReadonlySet<PersonId>): boolean {
    for (const id of ids) if (set.has(id)) return true;
    return false;
}
/** The phone's menu of kinds is open. */
let kindsMenuOpen = false;
let kindTipTimer: number | null = null;
/** Escape and the click outside the menu of kinds are listened to once, for every map canvas. */
let mapKeysBound = false;
/** The document-wide space bar (play/pause on the map) is bound once. */
let mapTimeKeysBound = false;
/** What the time bar's note shows (renderMapTimeNote), by its element: a new canvas starts anew. */
const timeNoteHtml = new WeakMap<HTMLElement, string>();

/** The one-time offer of Migration over time was spent on this device (spec 054 §4). */
const TIME_TIP_KEY = 'strom.map.timeTipSeen';
function mapTimeTipSeen(): boolean {
    try { return localStorage.getItem(TIME_TIP_KEY) === '1'; } catch { return true; }
}
/** Spent once: written only the first time (a satellite window that turns the mode on stores nothing). */
function markMapTimeTipSeen(): void {
    try { if (localStorage.getItem(TIME_TIP_KEY) !== '1') localStorage.setItem(TIME_TIP_KEY, '1'); } catch { /* no storage: the offer goes with the page */ }
}
/** The map listens once for the tile server's refusal (its note), for every map canvas. */
let mapTilesBound = false;
/** The Map tab's smooth zoom (spec 145 T16): its buttons, wheel, double click and pinch. */
let mapMotion: { ui: object; motion: MapZoomMotion } | null = null;

/** A lookup run stopped by a request without an answer (§10.3), by tree: the bar says why, with Try again. */
const geocodeFailed = new Map<string, GeocodeFailure>();
/** How old the research's places may be when the map opens before it reads them again. */
const LIVE_MAX_AGE_MS = 15000;

/** The first sentence of a text (the bubble's one line of "Why here"). */
function firstSentence(text: string): string {
    const m = /^.*?[.!?](?=\s|$)/s.exec(text.trim());
    return (m ? m[0] : text).trim();
}

/** A drawn map point: a place or a town with its houses. */
interface MapMarkerInfo {
    key: string;
    geo: PlaceGeo;
    display: string;
    /** Houses of a town point, 0 for a place. */
    houses: number;
    /** The "⌂ N" tag: the houses without a point of their own (spec 030 §9); absent: `houses`. */
    tag?: number;
}


/**
 * Nearby points: hide the names that would cover another name or another
 * point's dot (kept by people, most first); a name under a house's mark goes
 * above its dot, or hides without room there. A hidden name stays in the
 * marker's accessible name and shows on hover or focus. Phones show no names.
 */
export function declutterMapLabels(layer: HTMLElement): void {
    if (window.matchMedia(MQ_MOBILE).matches) return;
    const markers = Array.from(layer.querySelectorAll<HTMLElement>('.map-marker'));
    if (markers.length < 2 && !layer.querySelector('.map-house-pt, .map-path-house')) return;
    const box = (el: Element | null): LabelBox => {
        const r = el?.getBoundingClientRect();
        return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : { left: 0, top: 0, right: 0, bottom: 0 };
    };
    const ups: number[] = [];
    const candidates = markers.map((m, i) => {
        const label = box(m.querySelector('.map-marker-label'));
        const own = Array.from(m.querySelectorAll('.map-marker-dot, .map-marker-check, .map-marker-houses')).map(box);
        // Above the dot, its check mark and its houses tag.
        const top = m.getBoundingClientRect().top;
        ups[i] = Math.max(0, ...own.filter(b => b.bottom > b.top).map(b => top - b.top)) + 2;
        const bottom = top - ups[i];
        return {
            label, own,
            weight: Number(m.querySelector('.map-marker-dot')?.textContent) || 0,
            above: { ...label, top: bottom - (label.bottom - label.top), bottom },
        };
    });
    const houses = Array.from(layer.querySelectorAll('.map-house-pt, .map-path-house')).map(box);
    const spots = placeMapLabels(candidates, houses);
    markers.forEach((m, i) => {
        const label = m.querySelector<HTMLElement>('.map-marker-label');
        if (!label) return;
        label.classList.toggle('is-crowded', !spots[i]);
        label.classList.toggle('is-above', spots[i] === 'above');
        if (spots[i] === 'above') label.style.setProperty('--map-label-up', `${Math.round(ups[i])}px`);
    });
}

export const mapMethods = uiModule({
    /**
     * Places the map should show: everything with coordinates, for the chosen
     * scope. 'view' = the people currently on screen (what the user is looking
     * at), 'tree' = everybody.
     */
    mapPlaces(): MappedPlace[] {
        return this.mapPlacesFor(this.mapScopePersons());
    },

    /**
     * The people the map covers (spec 098 §4): undefined = the whole tree,
     * the window's selection for 'sel', the people laid out now for 'view'.
     * The points, the kinds' counts, the bar and its lookup, Migration over
     * time and the ancestors' path all go by it.
     */
    mapScopePersons(): ReadonlySet<PersonId> | undefined {
        return mapScopePersonIds(this.mapEffectiveScope(), () => TreeRenderer.getVisiblePersonIds(), () => selectionIds());
    },

    /** The places with coordinates of these people (undefined: everybody), most used first. */
    mapPlacesFor(filter: ReadonlySet<PersonId> | undefined): MappedPlace[] {
        const data = DataManager.getData();
        const mapped: MappedPlace[] = [];
        // A shared event is one row of a bubble, counted once (spec 085 §2f).
        const places = collectPlaces(data, filter, this.mapKinds(), DataManager.getSharedEventIndex());
        for (const p of this.mapSpellings(places).places) {
            if (p.geo) mapped.push({ key: p.key, usage: p.usage, geo: p.geo });
        }
        return mapped.sort((a, b) => b.usage.count - a.usage.count || a.usage.display.localeCompare(b.usage.display));
    },

    /** Places in scope that have no coordinates yet — the geocoding to-do list. */
    mapMissingPlaces(): { key: string; usage: PlaceUsage }[] {
        const data = DataManager.getData();
        const filter = this.mapScopePersons();
        return this.mapSpellings(collectPlaces(data, filter, this.mapKinds())).places
            .filter(p => !p.geo)
            .map(({ key, usage }) => ({ key, usage }))
            .sort((a, b) => b.usage.count - a.usage.count);
    },

    /**
     * The places in scope with each place's spellings as one (§4, a research
     * record or the other names written down by Unify): one point, one entry
     * of the missing. `keyOf` maps a joined spelling to its point.
     */
    mapSpellings(places: ReadonlyMap<string, PlaceUsage>, streets?: KnownStreets): { places: { key: string; usage: PlaceUsage; geo?: PlaceGeo }[]; keyOf: Map<string, string> } {
        const data = DataManager.getData();
        const entries = [...places].map(([key, usage]) => ({ key, usage, geo: data.places?.[key] }));
        return mapSpellingPlaces(data, entries, streets ?? knownStreets(data));
    },

    /** The map point a place is drawn as: a spelling of a place joined to it (§4), else the place itself. */
    mapPointKeyOf(key: string): string {
        return treeSpellings().get(key) ?? key;
    },

    /**
     * The kinds of places the map shows (chips above it), kept on this device. None at all only beside the
     * Family houses switched on (1215: the map of the houses alone); without them Birth.
     */
    mapKinds(): ReadonlySet<MapKind> {
        const on = SettingsManager.getMapKindsStored();
        if (on.length === 0 && !this.mapHousesSwitch().on) return new Set<MapKind>(['birth']);
        return new Set(on);
    },

    /** What the map frames: its places; with no kind on (only the Family houses, 1215) the houses' points. */
    mapFramePoints(places: readonly MappedPlace[]): { lat: number; lon: number }[] {
        if (places.length > 0 || this.mapKinds().size > 0) return places.map(p => p.geo);
        return this.mapHousePointsShown().map(p => ({ lat: p.lat, lon: p.lon }));
    },

    /** Can the last kind on go off: the Family houses are drawn and stay on the map alone (1215), with the path by houses too. */
    mapKindsMayEmpty(): boolean {
        return this.mapHousesOn();
    },

    /** The map's points: the places, the houses of a town found by the town grouped into one point. */
    mapPoints(places?: MappedPlace[]): MapPoint[] {
        return groupTownPoints(places ?? this.mapPlaces(), knownStreets(DataManager.getData()), this.mapHouseIdsWithPoint());
    },

    /** Draw the whole view. Called by the renderer whenever the map is on. */
    renderMapView(container: HTMLElement): void {
        if (!container.querySelector('.map-canvas')) {
            container.innerHTML = `
                <div class="map-canvas">
                    <div class="map-tiles"></div>
                    <svg class="map-lines" aria-hidden="true"></svg>
                    <div class="map-markers"></div>
                    <div class="map-popup" style="display:none;"></div>
                </div>
                <div class="map-controls">
                    <button type="button" class="map-zoom-in" onclick="window.Strom.UI.zoomMap(1)"
                            aria-label="${strings.map.zoomIn}" title="${strings.map.zoomIn}">+</button>
                    <button type="button" class="map-zoom-out" onclick="window.Strom.UI.zoomMap(-1)"
                            aria-label="${strings.map.zoomOut}" title="${strings.map.zoomOut}">−</button>
                    <button type="button" class="map-fit" onclick="window.Strom.UI.fitMapByUser()"
                            aria-label="${strings.map.fit}" title="${strings.map.fit}">⤢</button>
                    <button type="button" class="map-time-toggle sel-opt" onclick="window.Strom.UI.toggleMapTime()"
                            aria-pressed="false" aria-label="${strings.map.timeMode}" title="${strings.map.timeMode}"><span class="map-time-toggle-icon" aria-hidden="true">${iconSvg('timer')}</span><span class="map-time-toggle-text" aria-hidden="true">${strings.map.timeModeShort}</span></button>
                    <button type="button" class="map-path-entry" aria-haspopup="dialog" aria-expanded="false" title="${strings.map.pathPickTitle}" hidden
                            onclick="window.Strom.UI.openMapPathPicker('entry')"><span class="map-path-entry-mark" aria-hidden="true">◎</span><span class="map-path-entry-text">${strings.map.pathPick}</span></button>
                </div>
                <div class="map-topleft">
                    ${this.scopeSegHtml('map')}
                    <div class="map-path-row" hidden>
                    <div class="map-path-chip" hidden>
                        <button type="button" class="map-path-chip-open" title="${strings.map.pathChange}" aria-haspopup="dialog" aria-expanded="false"
                                onclick="window.Strom.UI.openMapPathPicker('chip')"><span class="map-path-chip-mark" aria-hidden="true">◎</span><span class="map-path-chip-pre">${strings.map.pathChip}</span><strong class="map-path-chip-name"></strong><span class="map-path-chip-caret" aria-hidden="true">▾</span></button>
                        <button type="button" class="map-path-chip-clear" aria-label="${strings.map.pathClear}" title="${strings.map.pathClear}"
                                onclick="window.Strom.UI.clearMapPath()">×</button>
                    </div>
                    <div class="map-path-unit sel-seg" role="group" aria-label="${strings.map.pathUnitAria}" hidden>
                        <button type="button" class="sel-opt" data-sel-form="seg" data-unit="places" aria-pressed="true"
                                onclick="window.Strom.UI.setMapPathUnit('places')">${strings.map.pathUnitPlaces}</button>
                        <button type="button" class="sel-opt" data-sel-form="seg" data-unit="houses" aria-pressed="false"
                                onclick="window.Strom.UI.setMapPathUnit('houses')">${strings.map.pathUnitHouses}</button>
                    </div>
                    </div>
                    ${this.mapKindsHtml()}
                    <button type="button" class="map-path-entry-btn" aria-haspopup="dialog" aria-expanded="false" aria-label="${strings.map.pathPickTitle}" title="${strings.map.pathPickTitle}" hidden
                            onclick="window.Strom.UI.openMapPathPicker('entry')"><span class="map-path-entry-mark" aria-hidden="true">◎</span><span class="map-path-entry-text">${strings.map.pathPickShort}</span></button>
                </div>
                <div class="map-timebar" id="map-timebar" hidden>
                    <p class="map-time-note" aria-live="polite" hidden></p>
                    <button type="button" class="map-time-play" aria-label="${strings.map.timePlay}" title="${strings.map.timePlay}">${iconSvg('play')}</button>
                    <div class="map-time-track">
                        <div class="map-time-slider">
                            <div class="map-timebar-marks" hidden></div>
                            <input type="range" class="map-time-range" aria-label="${strings.map.timeYear}" value="0" min="0" max="0">
                        </div>
                        <div class="map-time-caption" aria-live="polite" hidden></div>
                    </div>
                    <span class="map-time-year">0</span>
                </div>
                <div class="map-status" id="map-status"></div>
                <a class="map-attribution" href="${TILE_ATTRIBUTION_URL}" target="_blank" rel="noopener noreferrer">${TILE_ATTRIBUTION}</a>`;
            this.mapTileEls = new Map();  // fresh canvas: the old <img> refs are detached
            this.bindMapGestures(container);
            this.bindMapClicks(container);
            this.bindMapHousePreview(container);
            this.bindMapTime(container);
            this.bindMapKinds(container);
            this.bindMapScope(container);
            this.watchMapFloor(container);
            container.dataset.mapLang = getCurrentLanguage();
        } else if (container.dataset.mapLang !== getCurrentLanguage()) {
            // The language changed while the map was built (UI.setLanguage): its bar in the new one
            this.retranslateMapChrome(container);
        }
        this.renderMapKinds();
        this.syncMapScopeTree();
        this.renderMapScope();

        // First open: the background tiles come from openstreetmap.org, and the
        // tile requests themselves reveal which area the family lived in. In an
        // app that promises "family data stays local", that is worth one
        // sentence before anything is fetched.
        if (!SettingsManager.isMapTilesAcknowledged()) {
            this.renderMapTilesNotice(container);
            return;
        }
        container.querySelector('.map-tiles-notice')?.remove();

        const places = this.mapPlaces();
        // First open (or a scope with nothing framed yet): frame what we have.
        if (!this.mapCenter && this.mapFramePoints(places).length > 0) this.fitMapToPlaces();
        if (!this.mapCenter) this.mapCenter = { lat: 50, lon: 15 };

        this.renderMapTimeControls();
        this.drawMapTiles(container);
        this.drawMapMarkers(container, places);
        this.renderMapStatus(places);
        this.renderMapTownView();
        this.renderMapTimeTip();
        // Following the research: where it works now and its trail, over the markers.
        this.applyMapFollowMarks();
        // The states the research knows (check marks, to confirm) come with its places.
        void this.refreshPlacesLive(LIVE_MAX_AGE_MS);
    },

    /**
     * The map's own bar, built once with the canvas (zoom, the time mode,
     * the scope, the kinds, the time bar, the path's chip and button), in
     * the language now: a change of the UI language at run time (the rest
     * of the map is drawn anew by every render). Its controls and their
     * bindings stay.
     */
    retranslateMapChrome(container: HTMLElement): void {
        const m = strings.map;
        const label = (sel: string, text: string, title = true): void => {
            container.querySelectorAll<HTMLElement>(sel).forEach(el => {
                el.setAttribute('aria-label', text);
                if (title) el.title = text;
            });
        };
        const text = (sel: string, value: string): void => {
            container.querySelectorAll<HTMLElement>(sel).forEach(el => { el.textContent = value; });
        };
        label('.map-zoom-in', m.zoomIn);
        label('.map-zoom-out', m.zoomOut);
        label('.map-fit', m.fit);
        label('.map-time-toggle', m.timeMode, false);
        text('.map-time-toggle-text', m.timeModeShort);
        this.retranslateScopeSeg('map');
        this.renderMapScope();
        container.querySelectorAll<HTMLElement>('.map-path-chip-open').forEach(el => { el.title = m.pathChange; });
        text('.map-path-chip-pre', m.pathChip);
        label('.map-path-chip-clear', m.pathClear);
        label('.map-path-unit', m.pathUnitAria, false);
        text('.map-path-unit [data-unit="places"]', m.pathUnitPlaces);
        text('.map-path-unit [data-unit="houses"]', m.pathUnitHouses);
        label('.map-kinds, .map-kinds-menu', m.kindsAria, false);
        container.querySelectorAll<HTMLElement>('.map-kind, .map-kinds-row').forEach(el => {
            const kind = el.dataset.kind;
            if (!isMapKind(kind)) return;
            el.querySelectorAll<HTMLElement>('.map-kind-label, .map-kinds-name').forEach(n => { n.textContent = m.kinds[kind]; });
            el.querySelectorAll<HTMLElement>('.map-kinds-hint').forEach(n => { n.textContent = m.kindHint[kind]; });
        });
        text('.map-kinds-last', m.kindsLastOn);
        text('.map-kind-houses .map-kind-label, .map-kinds-houses .map-kinds-name', strings.houses.mapLayer);
        label('.map-time-range', m.timeYear, false);
        container.querySelectorAll<HTMLElement>('.map-path-entry, .map-path-entry-btn').forEach(el => { el.title = m.pathPickTitle; });
        label('.map-path-entry-btn', m.pathPickTitle);
        text('.map-path-entry .map-path-entry-text', m.pathPick);
        text('.map-path-entry-btn .map-path-entry-text', m.pathPickShort);
        this.updateMapTimePlayIcon();
        container.dataset.mapLang = getCurrentLanguage();
    },

    /** The research's places changed: the open map redraws its marks, bar and bubble. */
    refreshMapPlaceStates(): void {
        if (document.querySelector('#map-container .map-canvas')) this.refreshMapContent();
    },

    /** The bar's actions after the map's own lookup. */
    mapBarAction(action: MapBarAction | 'unplaced'): void {
        // The selection's people without a place (spec 098 §5): the Table with them.
        if (action === 'unplaced') { this.openTableForSelection({ filter: 'noPlace' }); return; }
        if (action === 'geocode') { void this.startGeocoding(); return; }
        if (action === 'confirm') { this.openWaitingPlaces(); return; }
        if (action === 'research') {
            const ctx = this.placesResearchContext();
            // A satellite: the main window, whose bridge answers, opens Places with the preview and comes forward
            // (its selection or view is not the main window's: the whole tree).
            const main = ctx.viaMain && ctx.access === 'ok' ? satResearchForward() : null;
            if (main?.mainOpen()) {
                const args: PlacesOpenArgs = { scope: 'tree', unplaced: true, bulk: 'look' };
                main.run(PLACES_OPEN_ACTION, args, true);
                return;
            }
            // Where its steps do not go here (another computer, a phone, an older research): say where they go.
            const note = this.placesResearchNote(ctx.stepAccess);
            if (note) { this.showToast(note, 8000); return; }
        }
        this.showPlacesManager(undefined, undefined, undefined, { unplaced: action === 'research' });
        if (action === 'research' && document.getElementById('places-modal')) this.openPlacesBulk('look');
    },

    /**
     * Toasts and offers sit bottom-centre, where the map keeps its status bar
     * and time bar: publish how far up those reach (--map-floor) so the notes
     * rise above them instead of covering "Look up" and "Places".
     */
    watchMapFloor(container: HTMLElement): void {
        if (typeof ResizeObserver === 'undefined') return;
        const bars = ['.map-status', '.map-timebar']
            .map(sel => container.querySelector(sel))
            .filter((el): el is HTMLElement => el !== null);
        const update = () => {
            let floor = 0;
            for (const el of bars) {
                const r = el.getBoundingClientRect();
                if (r.height > 0) floor = Math.max(floor, window.innerHeight - r.top);
            }
            document.documentElement.style.setProperty('--map-floor', `${Math.round(floor)}px`);
            // The time bar stands above the status bar, whose height grows when
            // its sentence wraps (a phone, the family path note): publish how
            // far up the status bar reaches inside the map.
            const status = bars[0]?.matches('.map-status') ? bars[0] : null;
            const sr = status?.getBoundingClientRect();
            const reach = sr && sr.height > 0 ? container.getBoundingClientRect().bottom - sr.top : 0;
            container.style.setProperty('--map-status-reach', `${Math.round(reach)}px`);
            // The top left ends before the column of controls (its timer carries a word).
            const controls = container.querySelector<HTMLElement>('.map-controls');
            if (controls && controls.offsetWidth > 0) container.style.setProperty('--map-controls-w', `${controls.offsetWidth}px`);
            // The legend of the path's lines reaches down to the time bar.
            this.positionMapLinesLegend();
            this.positionMapTimeTip();
        };
        const ro = new ResizeObserver(update);
        bars.forEach(el => ro.observe(el));
        const controlsEl = container.querySelector('.map-controls');
        if (controlsEl) ro.observe(controlsEl);
        // The canvas can be rebuilt: one window listener, pointing at the latest.
        if (!mapFloorUpdate) {
            window.addEventListener('resize', () => mapFloorUpdate?.());
            // The phone's research strip moves the status bar without resizing it.
            window.addEventListener('strom:live-strip', () => mapFloorUpdate?.());
        }
        mapFloorUpdate = update;
    },

    // ==================== KINDS OF PLACES (chips above the map) ====================

    /**
     * The kinds switch: four chips under the scope (computer, tablet), one
     * button with a menu on a phone and a phone held sideways — CSS shows one
     * of them. Built once with the canvas; renderMapKinds keeps its state.
     */
    mapKindsHtml(): string {
        const m = strings.map;
        const chips = MAP_KINDS.map(k => `
            <button type="button" class="map-kind sel-opt" data-sel-form="chip" data-kind="${k}" aria-pressed="true">
                <span class="map-kind-check" aria-hidden="true">✓</span>
                <span class="map-kind-mark" aria-hidden="true">${KIND_MARK[k]}</span>
                <span class="map-kind-label">${this.escapeHtml(m.kinds[k])}</span>
            </button>`).join('');
        const rows = MAP_KINDS.map(k => `
            <button type="button" class="map-kinds-row" role="checkbox" data-kind="${k}" aria-checked="true">
                <span class="map-kinds-box" aria-hidden="true">✓</span>
                <span class="map-kind-mark" aria-hidden="true">${KIND_MARK[k]}</span>
                <span class="map-kinds-text">
                    <span class="map-kinds-name">${this.escapeHtml(m.kinds[k])}</span>
                    <span class="map-kinds-hint">${this.escapeHtml(m.kindHint[k])}</span>
                </span>
            </button>`).join('');
        // The Family houses layer (spec 030 §9) after a divider; shown when a house has a point (renderMapKinds).
        const H = strings.houses;
        const housesChip = `
            <span class="map-kinds-sep map-kind-houses-sep" aria-hidden="true" hidden></span>
            <button type="button" class="map-kind map-kind-houses sel-opt" data-sel-form="chip" data-layer="houses" aria-pressed="false" hidden>
                <span class="map-kind-check" aria-hidden="true">✓</span>
                <span class="map-kind-label">${this.escapeHtml(H.mapLayer)}</span>
            </button>${this.mapHousesBadgeHtml('map-kind-houses-badge')}`;
        const housesRow = `
            <button type="button" class="map-kinds-row map-kinds-houses" role="switch" data-layer="houses" aria-checked="false" hidden>
                <span class="map-kinds-box" aria-hidden="true">✓</span>
                <span class="map-kinds-text"><span class="map-kinds-name">${this.escapeHtml(H.mapLayer)}</span></span>
            </button>${this.mapHousesBadgeHtml('map-kinds-houses-badge')}`;
        return `
            <div class="map-kinds" role="group" aria-label="${this.escapeHtml(m.kindsAria)}">${chips}${housesChip}</div>
            <div class="map-kinds-wrap">
                <button type="button" class="map-kinds-btn" aria-expanded="false" aria-haspopup="true">
                    <span class="map-kinds-btn-marks" aria-hidden="true"></span>
                    <span class="map-kinds-btn-label"></span>
                    <span class="map-kinds-btn-caret" aria-hidden="true">▾</span>
                </button>
                <div class="map-kinds-menu" role="group" aria-label="${this.escapeHtml(m.kindsAria)}" hidden>
                    ${rows}
                    <p class="map-kinds-last" hidden>${this.escapeHtml(m.kindsLastOn)}</p>
                    ${housesRow}
                </div>
            </div>`;
    },

    /** Push the kinds switched on onto the chips, the phone's button and its menu. */
    renderMapKinds(): void {
        const root = document.querySelector('#map-container .map-topleft');
        if (!root) return;
        const m = strings.map;
        const on = this.mapKinds();
        const all = on.size === MAP_KINDS.length;
        const lastStays = on.size === 1 && !this.mapKindsMayEmpty();
        root.querySelectorAll<HTMLElement>('.map-kind, .map-kinds-row').forEach(el => {
            const kind = el.dataset.kind;
            if (!isMapKind(kind)) return;
            const pressed = on.has(kind);
            const locked = pressed && lastStays;
            const chip = el.classList.contains('map-kind');
            el.setAttribute(chip ? 'aria-pressed' : 'aria-checked', String(pressed));
            if (locked) el.setAttribute('aria-disabled', 'true');
            else el.removeAttribute('aria-disabled');
            // The menu says it in its own line (no hover on touch).
            if (chip) el.title = locked ? `${m.kindHint[kind]}. ${m.kindsLastOn}` : m.kindHint[kind];
        });
        const btn = root.querySelector('.map-kinds-btn') as HTMLElement | null;
        if (btn) {
            btn.classList.toggle('filtered', !all);
            btn.setAttribute('aria-expanded', String(kindsMenuOpen));
            const marks = btn.querySelector('.map-kinds-btn-marks') as HTMLElement;
            marks.textContent = all ? '' : kindMarks(on);
            (btn.querySelector('.map-kinds-btn-label') as HTMLElement).textContent =
                all ? m.kindsAll : m.kindsSome(on.size, MAP_KINDS.length);
        }
        const menu = root.querySelector('.map-kinds-menu') as HTMLElement | null;
        if (menu) {
            menu.hidden = !kindsMenuOpen;
            (menu.querySelector('.map-kinds-last') as HTMLElement).hidden = !lastStays;
        }
        this.renderMapHousesSwitch(root);
    },

    /**
     * The mark "Research off" beside the Family houses layer (spec 172 §4): its points and states come from the
     * research; shown with the layer's chip (or the phone menu's row), never on the map or in a bubble.
     */
    mapHousesBadgeHtml(cls: string): string {
        const slot = this.researchLiveBadgeSlotHtml(DataManager.getCurrentTreeId() ?? '', strings.houses.mapLayerOffWhy, { inline: true });
        return `<span class="map-houses-badge ${cls}" hidden>${slot}</span>`;
    },

    /** The Family houses switch (spec 030 §9): shown with a house point, greyed in Migration over time unless the path goes by houses. */
    renderMapHousesSwitch(root: ParentNode): void {
        const sw = this.mapHousesSwitch();
        const off = !this.mapHousesLayerFree();
        const why = strings.houses.mapMigOff;
        root.querySelectorAll<HTMLElement>('.map-houses-badge').forEach(el => { el.hidden = !sw.shown; });
        root.querySelectorAll<HTMLElement>('.map-kind-houses, .map-kinds-houses, .map-kind-houses-sep').forEach(el => {
            el.hidden = !sw.shown;
            if (el.classList.contains('map-kind-houses-sep')) return;
            el.setAttribute(el.classList.contains('map-kind-houses') ? 'aria-pressed' : 'aria-checked', String(sw.on && !off));
            if (off) { el.setAttribute('aria-disabled', 'true'); el.title = why; }
            else { el.removeAttribute('aria-disabled'); el.removeAttribute('title'); }
        });
    },

    /** Clicks on the chips, the phone's button and its rows. */
    bindMapKinds(container: HTMLElement): void {
        const root = container.querySelector('.map-topleft') as HTMLElement | null;
        root?.addEventListener('click', (e: Event) => {
            const target = e.target as HTMLElement;
            if (target.closest('.map-kinds-btn')) { this.toggleMapKindsMenu(); return; }
            if (target.closest('[data-layer="houses"]')) { this.toggleMapHouses(); return; }
            const kind = (target.closest('.map-kind, .map-kinds-row') as HTMLElement | null)?.dataset.kind;
            if (isMapKind(kind)) this.toggleMapKind(kind);
        });
        if (mapKeysBound) return;
        mapKeysBound = true;
        // Outside the menu (and its button), a press closes it.
        document.addEventListener('pointerdown', (e: PointerEvent) => {
            if (!kindsMenuOpen) return;
            if ((e.target as Element | null)?.closest?.('.map-kinds-wrap')) return;
            this.toggleMapKindsMenu(false);
        }, true);
        // Escape closes the menu of kinds first, then the open bubble.
        document.addEventListener('keydown', (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            const map = document.getElementById('map-container');
            if (!map || map.getClientRects().length === 0) return;
            if (document.querySelector('.modal-overlay.active')) return;
            if (this.mapPathPickerOpen()) {
                e.preventDefault();
                this.closeMapPathPicker(true);
                return;
            }
            if (this.mapLinesUndatedOpen()) {
                e.preventDefault();
                this.closeMapLinesUndated(true);
                return;
            }
            if (this.mapLinesSheetOpen()) {
                e.preventDefault();
                this.closeMapLinesSheet(true);
                return;
            }
            if (kindsMenuOpen) {
                e.preventDefault();
                this.toggleMapKindsMenu(false);
                (map.querySelector('.map-kinds-btn') as HTMLElement | null)?.focus();
                return;
            }
            if (openPoint) {
                e.preventDefault();
                this.closeMapPopup();
                return;
            }
            // Then a pinned line of the ancestors' path lets go.
            if (this.mapLineFocus !== null && this.mapPathOn()) {
                e.preventDefault();
                this.mapLineFocus = null;
                this.refreshMapPath();
            }
        });
    },

    /** Open or close the phone's menu of kinds; open, it never reaches over the bars at the bottom. */
    toggleMapKindsMenu(open: boolean = !kindsMenuOpen): void {
        kindsMenuOpen = open;
        this.renderMapKinds();
        const container = document.getElementById('map-container');
        const menu = container?.querySelector('.map-kinds-menu') as HTMLElement | null;
        if (!container || !menu || !open) return;
        menu.style.maxHeight = '';
        // As far down as the time bar or the status bar, whichever reaches higher.
        let floor = container.getBoundingClientRect().bottom;
        for (const sel of ['.map-status', '.map-timebar']) {
            const r = (container.querySelector(sel) as HTMLElement | null)?.getBoundingClientRect();
            if (r && r.height > 0) floor = Math.min(floor, r.top);
        }
        const room = Math.floor(floor - menu.getBoundingClientRect().top - 8);
        if (room > 0 && menu.scrollHeight > room) menu.style.maxHeight = `${Math.max(room, 96)}px`;
    },

    /** Switch one kind on or off; the last one on stays (its chip says why), unless the Family houses are drawn (1215). */
    toggleMapKind(kind: MapKind): void {
        const on = new Set(this.mapKinds());
        if (on.has(kind)) {
            if (on.size === 1 && !this.mapKindsMayEmpty()) { this.showMapKindTip(kind); return; }
            on.delete(kind);
        } else {
            on.add(kind);
        }
        SettingsManager.setMapKinds([...on]);
        townExpanded = new Set();
        this.refreshMapContent();
    },

    /**
     * A click on the last chip on: its hint and why it stays, under the chip
     * for a moment — a tablet has no hover for the title.
     */
    showMapKindTip(kind: MapKind): void {
        const group = document.querySelector('#map-container .map-kinds') as HTMLElement | null;
        const chip = group?.querySelector(`.map-kind[data-kind="${kind}"]`) as HTMLElement | null;
        if (!group || !chip || chip.getClientRects().length === 0) return;
        group.querySelector('.map-kind-tip')?.remove();
        const tip = document.createElement('div');
        tip.className = 'map-kind-tip';
        tip.setAttribute('role', 'status');
        tip.innerHTML = `<span>${this.escapeHtml(strings.map.kindHint[kind])}</span>`
            + `<span class="map-kind-tip-why">${this.escapeHtml(strings.map.kindsLastOn)}</span>`;
        tip.style.left = `${chip.offsetLeft}px`;
        group.appendChild(tip);
        if (kindTipTimer !== null) clearTimeout(kindTipTimer);
        kindTipTimer = window.setTimeout(() => { tip.remove(); kindTipTimer = null; }, 3500);
    },

    /** Redraw what the kinds decide: the points, the bar, the time range and an open bubble. */
    refreshMapContent(): void {
        const container = document.getElementById('map-container');
        if (!container) return;
        this.renderMapKinds();
        if (!SettingsManager.isMapTilesAcknowledged()) return;
        const places = this.mapPlaces();
        this.renderMapTimeControls();
        this.drawMapMarkers(container, places);
        this.renderMapStatus(places);
        this.renderMapTownView();
        if (!openPoint) return;
        const key = openPoint;
        if (key.startsWith(MAP_HOUSE_BUBBLE)) {
            const id = key.slice(MAP_HOUSE_BUBBLE.length);
            if (this.mapHousePointsShown().some(p => p.id === id)) this.showMapHouse(id, { pan: false });
            else this.closeMapPopup();
            return;
        }
        const still = this.mapPoints(places).some(p => p.key === key)
            // A point only the ancestors' path draws (a house by houses) stays open while the path draws it.
            || (this.mapTimeOn && this.mapPathOn() && !!this.mapPathDrawnModel()?.points.has(key) && !!this.mapPathBubbleParts(key));
        if (still) this.showMapPlace(key, { pan: false });
        else this.closeMapPopup();
    },

    /** The path's point of a map point (`key`) or of the point pressed (`asked`): the same key, or the place the town point gathers. */
    mapPathKeyOf(key: string, asked = key): string {
        const drawn = this.mapPathDrawnModel();
        if (!drawn || drawn.points.has(key)) return key;
        if (drawn.points.has(asked)) return asked;
        const point = this.mapPoints().find(p => p.key === key);
        if (point?.type !== 'town') return key;
        return [...drawn.points.keys()].find(k => !k.startsWith(PATH_HOUSE_KEY) && point.placeKeys.includes(this.mapPointKeyOf(k))) ?? key;
    },

    /** The key of the point whose bubble is open (null none), for a redraw marking it. */
    mapOpenPointKey(): string | null {
        return openPoint;
    },

    /**
     * The bar along the bottom: what is on the map, what is missing, and the
     * one button that offers to look the missing places up.
     */
    renderMapStatus(places: MappedPlace[]): void {
        const box = document.getElementById('map-status');
        if (!box) return;

        // A selection with nobody, or nobody placed (spec 098 §4): a quiet sentence in the map, no bar.
        const empty = this.mapGeocoding ? null : this.mapSelEmptyState(places.length);
        this.renderMapEmpty(empty);
        // Over time has no status bar (spec 145 T19 §8): what it must still say is a line in the time bar.
        if (empty || this.mapTimeOn) {
            box.innerHTML = '';
            box.style.display = 'none';
            this.renderMapTimeNote();
            return;
        }

        if (this.mapGeocoding) {
            const { done, total, place } = this.mapGeocoding;
            // 2h: what runs with "k of n" at the right, the bar, the place asked now with Cancel at the right.
            box.innerHTML = `
                <div class="prog map-geo-prog">
                    <div class="prog-line" role="status"><span class="prog-t map-status-text">${this.escapeHtml(strings.map.geocodingTitle)}</span>
                        <span class="prog-k">${this.escapeHtml(strings.busy.kOfN(done, total))}</span></div>
                    ${barHtml(total ? done / total : 0)}
                    <div class="prog-line"><span class="map-geo-place">${this.escapeHtml(place)}</span>
                        <span class="prog-acts"><button type="button" class="secondary" onclick="window.Strom.UI.cancelGeocoding()">${strings.buttons.cancel}</button></span></div>
                </div>`;
            box.style.display = 'flex';
            return;
        }

        // The last lookup run got no answer (§10.3): why, with Try again (the run goes on from the places left).
        const failedTree = DataManager.getCurrentTreeId();
        const failure = failedTree ? geocodeFailed.get(failedTree) : undefined;
        if (failure) {
            box.innerHTML = `
                <div class="busy-msg is-err map-geo-failed" role="alert"><span class="busy-msg__text">${this.escapeHtml(serviceFailText(failure, GEOCODE_TIMEOUT_MS))}</span>
                    <button type="button" class="link busy-msg__retry" onclick="window.Strom.UI.startGeocoding()">${this.escapeHtml(strings.busy.retry)}</button></div>
                <button type="button" class="secondary" onclick="window.Strom.UI.showPlacesManager()">${strings.map.managePlaces}</button>`;
            box.classList.remove('is-after');
            box.style.display = 'flex';
            return;
        }

        // Tiles need the network. Say so plainly rather than showing a blank
        // canvas and letting the user wonder what broke. Markers and the
        // Places manager work on stored coordinates, so they stay available.
        if (!navigator.onLine) {
            box.innerHTML = `
                <span class="map-status-text">${strings.map.offline}</span>
                <button type="button" class="secondary" onclick="window.Strom.UI.showPlacesManager()">${strings.map.managePlaces}</button>`;
            box.style.display = 'flex';
            return;
        }

        // The selection's people without any place (spec 098 §5): a second line, the whole line one button to the Table.
        const unplacedN = this.mapEffectiveScope() === 'sel' ? this.mapSelUnplacedIds().length : 0;
        const unplacedLine = unplacedN > 0
            ? `<button type="button" class="map-status-unplaced" onclick="window.Strom.UI.mapBarAction('unplaced')">${this.escapeHtml(strings.map.selUnplaced(unplacedN))}</button>` : '';
        // The window's selection highlighted (spec 098 §11d): a phone has no selection's pill nor its name in the scope, so a quiet line says it.
        const ref = this.mapHighlightIds() ? getSelection().ref : null;
        const lines = unplacedLine + (ref
            ? `<span class="map-status-hl">${this.escapeHtml(strings.scope.highlighted(selectionText(ref)))}</span>` : '');

        // In time mode the family path is drawn from the births: without them
        // the bar says why the lines are gone, so it does not look broken.
        const pathOn = this.mapPathOn();
        const pathNote = this.mapTimeOn && !pathOn && !this.mapKinds().has('birth') ? ` ${strings.map.noFamilyPath}` : '';

        // In time mode, own up to places that carry no date and so cannot appear
        // on the timeline — honesty instead of a silently emptier map.
        // With the ancestors' path the ones off the timeline are the legend's (its foot).
        // The path's person outside the selection: why no path is drawn (spec 098 §4).
        if (this.mapPathOutside()) {
            box.innerHTML = `<span class="map-status-text map-status-quiet">${this.escapeHtml(strings.map.pathOutside)}</span>`;
            box.style.display = 'flex';
            return;
        }
        if (this.mapTimeOn && !pathOn) {
            const undated = this.mapTimeHarvest().undatedPlaceCount;
            if (undated > 0) {
                box.innerHTML = `
                    <span class="map-status-text">${strings.map.timeUndated(undated)}${pathNote}</span>
                    <button type="button" class="secondary" onclick="window.Strom.UI.showPlacesManager()">${strings.map.managePlaces}</button>${lines}`;
                box.style.display = 'flex';
                return;
            }
        }

        const missing = this.mapMissingPlaces();
        if (places.length === 0 && missing.length === 0) {
            // Only the Family houses (no kind on, 1215): nothing to say of places; in Migration over time (no houses
            // there) why the path is gone, as without Births.
            if (this.mapKinds().size === 0) {
                const why = this.mapTimeOn ? `<span class="map-status-text">${this.escapeHtml(strings.map.noFamilyPath)}</span>` : '';
                box.innerHTML = why + lines;
                box.style.display = why || lines ? 'flex' : 'none';
                return;
            }
            // With kinds off, the places may all be of those kinds: say that, not "no places".
            const text = this.mapKinds().size < MAP_KINDS.length ? strings.map.noPlacesOfKinds : strings.map.noPlaces;
            box.innerHTML = `<span class="map-status-text">${text}</span>${lines}`;
            box.style.display = 'flex';
            return;
        }

        // The Places button stays even when everything is placed: a pin can be
        // in the wrong country, and that needs a way back. After the map's own
        // lookup the places it did not find go on to the research (§7); what it
        // did not find is kept in the tree (D2), so the bar says it after a reload too.
        const notFoundByMap = DataManager.getData().placesMissed ?? {};
        const research = this.placesResearchContext();
        const input = {
            shown: places.length, missing: missing.length, missingTried: missing.filter(p => !!notFoundByMap[p.key]).length,
            access: research.access, confirm: 0, look: 0,
        };
        // With a research: what it could look up (as Places' preview: no location or not identified,
        // nothing queued twice, spec 058); "N to confirm" counts only after the lookup. Its step only
        // where it goes from here (§9): elsewhere the quiet line says where the research looks places up.
        if (input.missing > 0 && research.access !== 'none') {
            const after = input.missingTried >= input.missing;
            const ids = this.placeIdentitiesNow([...(after ? places.map(p => p.key) : []), ...missing.map(p => p.key)]);
            // Not found by the map (D2: `missed`) is what goes on to the research, as in Places' preview.
            if (research.stepAccess === 'ok') input.look = missing.filter(p => { const st = ids.get(p.key)?.state; return st === 'none' || st === 'missed' || st === 'undet'; }).length;
            if (after) input.confirm = [...ids.values()].filter(id => id.state === 'confirm').length;
        }
        const bar = mapBarState(input);
        const confirm = input.confirm;
        const actions = bar.actions;
        const om = strings.places.onMap;
        const text = bar.after ? om.notFound(places.length, missing.length)
            : missing.length > 0 ? strings.map.missing(places.length, missing.length) : strings.map.allPlaced(places.length);
        const button = (a: MapBarAction): string => {
            const go = `onclick="window.Strom.UI.mapBarAction('${a}')"`;
            switch (a) {
                // The map's own verb and mark (⌖): it finds, the research looks up (§4).
                case 'geocode': return `<button type="button" class="map-status-find" ${go}><span aria-hidden="true">⌖</span> ${this.escapeHtml(strings.map.lookUp(missing.length - input.missingTried))}</button>`;
                // An agent's work asked through the bridge (queued, nothing runs yet): the AI badge alone.
                case 'research': return `<button type="button" class="map-status-research" ${go}>${researchBridgeActionLabel(bar.after ? om.lookResearch(input.look) : om.lookResearchShort, 'places-queue')}</button>`;
                case 'confirm': return `<button type="button" class="secondary map-status-confirm" ${go} title="${this.escapeHtml(om.confirmTitle)}"><span aria-hidden="true">?</span> ${this.escapeHtml(om.confirm(confirm))}</button>`;
                case 'places': return `<button type="button" class="secondary" ${go}>${strings.map.managePlaces}</button>`;
            }
        };
        // One quiet line under the buttons (§6, §9): how the map and the research differ, seen without a hover;
        // where the research's steps do not go from here, where it looks places up.
        // The research here, not running (spec 172 §5): the mark "Research off" in that line, no sentence of its own.
        const offMark = missing.length > 0 && research.stepAccess === 'off'
            ? `<span class="map-status-badge">${this.researchLiveBadgeSlotHtml(DataManager.getCurrentTreeId() ?? '', strings.map.barOffWhy)}</span>` : '';
        const away = missing.length > 0 && research.access !== 'none' ? this.mapBarAwayLine(research.stepAccess, research.mainClosed) : '';
        const sub = away || (!bar.after && actions.includes('research') ? strings.map.barSub : '');
        box.innerHTML = `
            <span class="map-status-text">${this.escapeHtml(text)}${pathNote}</span>
            ${actions.map(button).join('')}${sub ? `<span class="map-status-sub">${this.escapeHtml(sub)}</span>` : ''}${offMark}${this.mapBarLegendHtml(places)}${lines}`;
        box.classList.toggle('is-after', bar.after);
        box.style.display = 'flex';
    },

    /**
     * The time bar's first line (spec 145 T19 §8), in Over time only, the one
     * thing that matters most: the lookup running (Cancel), the path's person
     * outside the selection, the family path gone without Births (Turn on
     * Births), places without a date off the timeline (Places ›). Hidden when
     * none applies; a failed lookup waits for the status bar (Over time off).
     */
    renderMapTimeNote(): void {
        const note = document.querySelector<HTMLElement>('#map-container .map-time-note');
        if (!note) return;
        const m = strings.map;
        const esc = (t: string): string => this.escapeHtml(t);
        const act = (name: string, text: string): string =>
            ` <button type="button" class="map-time-caption-other" data-note="${name}">${esc(text)}</button>`;
        let html = '';
        if (this.mapTimeOn) {
            const pathOn = this.mapPathOn();
            if (this.mapGeocoding) {
                const { done, total, place } = this.mapGeocoding;
                html = esc([m.geocodingTitle, strings.busy.kOfN(done, total), place].filter(Boolean).join(' · ')) + act('cancel', strings.buttons.cancel);
            } else if (this.mapPathOutside()) {
                html = esc(m.pathOutside);
            } else if (!pathOn && !this.mapKinds().has('birth')) {
                html = esc(m.noFamilyPath) + act('births', m.timeBirthsOn);
            } else if (!pathOn) {
                const undated = this.mapTimeHarvest().undatedPlaceCount;
                if (undated > 0) html = esc(m.timeUndated(undated)) + act('places', `${m.managePlaces} ›`);
            }
        }
        // Rewritten only when it changes, so a screen reader hears it once.
        if (timeNoteHtml.get(note) !== html) { note.innerHTML = html; timeNoteHtml.set(note, html); }
        note.hidden = !html;
    },

    /**
     * The bar's line where the research's steps do not go from here: its computer, the main window, a newer research
     * ('' while the research here does not run: the mark "Research off" says it, spec 172 §5).
     */
    mapBarAwayLine(access: PlacesResearchAccess, mainClosed: boolean): string {
        switch (access) {
            case 'elsewhere': return mainClosed ? strings.places.dialog.mainClosed : strings.map.barSubAway;
            case 'phone': return strings.map.barSubAway;
            case 'old': return strings.places.dialog.steps.old;
            default: return '';
        }
    },

    /**
     * How each point of the map is drawn (§6): the "!" of a location to check with its reason, and an
     * outline dot for a location the map picked by itself or of an unknown source (not confirmed).
     */
    mapPointMarks(points: MapPoint[]): Map<string, { check?: string; unconfirmed: boolean }> {
        const keys = points.map(p => this.mapMarkerInfo(p).key);
        const ids = this.placeIdentitiesNow(keys);
        const geos = DataManager.getData().places ?? {};
        const lang = getCurrentLanguage();
        const out = new Map<string, { check?: string; unconfirmed: boolean }>();
        for (const k of keys) {
            const id = ids.get(k);
            out.set(k, {
                ...(id?.state === 'check' ? { check: this.mapCheckReason(id, lang) } : {}),
                unconfirmed: !!id?.located && !isConfirmedLocation(id, geos[k]),
            });
        }
        return out;
    },

    /** The legend of the points, only when the map shows both kinds of dots or a "!" (§6). */
    mapBarLegendHtml(places: MappedPlace[]): string {
        const marks = [...this.mapPointMarks(this.mapPoints(places)).values()];
        const unconfirmed = marks.some(m => m.unconfirmed);
        const check = marks.some(m => m.check !== undefined);
        if (!check && !(unconfirmed && marks.some(m => !m.unconfirmed))) return '';
        const m = strings.map;
        const item = (dot: string, text: string): string =>
            `<span class="map-status-legend-item">${dot}${this.escapeHtml(text)}</span>`;
        return `<span class="map-status-legend" role="note" aria-label="${this.escapeHtml(m.legendLabel)}">`
            + item('<span class="map-marker-dot" aria-hidden="true"></span>', m.legendConfirmed)
            + item('<span class="map-marker-dot is-unconfirmed" aria-hidden="true"></span>', m.legendUnconfirmed)
            + (check ? item('<span class="map-marker-dot" aria-hidden="true"></span><span class="map-marker-check map-status-legend-check" aria-hidden="true">!</span>', m.legendCheck) : '')
            + '</span>';
    },

    drawMapTiles(container: HTMLElement): void {
        const layer = container.querySelector('.map-tiles') as HTMLElement | null;
        if (!layer || !this.mapCenter) return;
        const { width, height } = this.mapViewportSize(container);

        // Diffed, not rebuilt. Each tile <img> is keyed by its stable identity
        // (z/wx/y) and kept across draws: panning only re-positions the existing,
        // already-decoded images and adds/removes the few at the edges. Rebuilding
        // the whole layer instead flashed the background black for a frame while
        // even cached images re-decoded. A zoom on its way shows the tiles of the
        // level it started at, scaled; at rest those stay under the new level's
        // tiles until they come.
        const { level, fetch } = this.mapZoomMotion().tiles();
        syncTileLayer(layer, this.mapTileEls, { center: this.mapCenter, zoom: this.mapZoom }, width, height, {
            level,
            fetch,
            create: t => {
                const img = document.createElement('img');
                img.className = 'map-tile';
                img.alt = '';
                img.draggable = false;
                loadMapTile(img, tileUrl(t));
                return img;
            },
            release: releaseMapTile,
        });
        this.renderMapTilesBlocked(container);
        this.renderMapTilesFailed(container);
        if (!mapTilesBound) {
            mapTilesBound = true;
            onMapTilesChange(() => {
                const open = document.getElementById('map-container');
                if (!open?.querySelector('.map-canvas')) return;
                this.renderMapTilesBlocked(open);
                this.renderMapTilesFailed(open);
            });
        }
    },

    /**
     * Tiles of the view did not come (the network, the server's request limit, no answer in 15 s, §10.3): one
     * sentence in the map's top left corner, under its chips, with Try again; it goes once none is left failed.
     */
    renderMapTilesFailed(container: HTMLElement): void {
        const corner = container.querySelector('.map-topleft');
        const note = container.querySelector('.map-tiles-failed');
        const tiles = container.querySelector('.map-tiles');
        if (!corner || !tiles || !mapTilesFailedIn(tiles)) { note?.remove(); return; }
        if (note) return;
        corner.appendChild(tilesFailedNote(() => retryMapTiles(tiles)));
    },

    /**
     * The tile server refused the background: one plain note on the map
     * instead of a grid of "Access blocked" pictures. The points, the bar and
     * the attribution stay; the note lets clicks through to the map.
     */
    renderMapTilesBlocked(container: HTMLElement): void {
        const note = container.querySelector('.map-tiles-blocked');
        if (!mapTilesBlocked()) { note?.remove(); return; }
        if (note) return;
        const el = document.createElement('div');
        el.className = 'map-tiles-blocked';
        el.setAttribute('role', 'status');
        el.textContent = strings.map.tilesBlocked;
        // Right above the tiles: the points, lines and bubble are drawn over it.
        container.querySelector('.map-tiles')?.after(el);
    },

    drawMapMarkers(container: HTMLElement, places: MappedPlace[]): void {
        const layer = container.querySelector('.map-markers') as HTMLElement | null;
        if (!layer || !this.mapCenter) return;

        // Time mode draws its own markers (cumulative, year-aware) plus the
        // migration lines; the ordinary marker set is ignored while it is on.
        if (this.mapTimeOn) {
            this.drawMapTimeLayer(container);
            this.positionMapFollow(container);
            return;
        }
        const lines = container.querySelector('.map-lines') as SVGElement | null;
        if (lines) lines.innerHTML = '';

        const { width, height } = this.mapViewportSize(container);

        const points = this.mapPoints(places);
        const marks = this.mapPointMarks(points);
        // The window's selection with This view or the Whole tree (spec 098 §11d): points without its people dimmed.
        const hl = this.mapHighlightIds();
        layer.innerHTML = points.map(p => {
            const info = this.mapMarkerInfo(p);
            // The bubble's rows: a person per own facts, a shared event once (spec 085 §2f).
            const persons = mapPointRowCount(p);
            const mark = marks.get(info.key);
            const dim = !!hl && !someIn(mapPointPersonIds(p), hl);
            return this.mapMarkerHtml(info, persons, false, width, height, mark?.check, dim, mark?.unconfirmed);
        }).join('')
            // The Family houses layer (spec 030 §9): the houses with a point of their own, over the towns.
            + this.mapHousePointsHtml(width, height, openPoint?.startsWith(MAP_HOUSE_BUBBLE) ? openPoint.slice(MAP_HOUSE_BUBBLE.length) : null);
        this.markMapWindowSelected(layer, points);
        declutterMapLabels(layer);
        this.positionMapFollow(container);
    },

    /** The places of the person selected in another window (spec 079 §2): their markers bigger, ringed. */
    markMapWindowSelected(layer: HTMLElement, points: MapPoint[]): void {
        const id = TreeRenderer.getWindowSelected();
        const keys = new Set(id ? points.filter(p => mapPointHasPerson(p, id)).map(p => this.mapMarkerInfo(p).key) : []);
        layer.querySelectorAll<HTMLElement>('.map-marker[data-key]').forEach(m => {
            m.classList.toggle('map-marker-window-selected', keys.has(m.dataset.key ?? ''));
        });
    },

    /**
     * A person selected in another window, on the map: their places marked;
     * the map moves (its zoom kept) only when none of them is in view. Null:
     * the marks go.
     */
    revealMapPerson(personId: string | null): void {
        const container = document.getElementById('map-container');
        const layer = container?.querySelector<HTMLElement>('.map-markers');
        if (!container || !layer || !this.mapCenter || this.mapTimeOn) return;
        const points = this.mapPoints();
        this.markMapWindowSelected(layer, points);
        if (!personId) return;
        const own = points.filter(p => mapPointHasPerson(p, personId));
        if (own.length === 0) return;
        const { width, height } = this.mapViewportSize(container);
        const inView = own.some(p => {
            const at = pointInViewport(p.geo, this.mapCenter!, this.mapZoom, width, height);
            return at.x >= 0 && at.x <= width && at.y >= 0 && at.y <= height;
        });
        if (inView) return;
        this.mapCenter = fitBounds(own.map(p => p.geo), width, height).center;
        this.closeMapPopup();
        this.drawMapTiles(container);
        this.drawMapMarkers(container, this.mapPlaces());
    },

    /**
     * What a marker shows of a point: where, its name, its houses. A town that
     * is a place of its own keeps that place's key (the life timeline, links
     * and the Places dialog know it by it); only a group of house places is
     * 'town:…'.
     */
    mapMarkerInfo(p: MapPoint): MapMarkerInfo {
        return p.type === 'town'
            ? { key: p.ownKey ?? p.key, geo: p.geo, display: p.town, houses: p.houseCount, tag: p.housesHere }
            : { key: p.key, geo: p.geo, display: p.usage.display, houses: 0 };
    },

    /** Why a place has the Check mark, in one line. */
    mapCheckReason(id: PlaceIdentity, lang: ReturnType<typeof getCurrentLanguage>): string {
        const first = id.checks?.[0];
        return first ? checkFindingText(first, lang) : id.checkWhy ?? strings.places.state.check;
    },

    /**
     * One marker: the dot with its people, a town's "⌂ N" tag, the name under
     * it; `check`: the Check mark ("!" on the dot's top right) with its reason;
     * `dim`: none of the window's selection here (spec 098 §11d); `unconfirmed`: an outline dot, a location
     * the map picked by itself or of an unknown source (§6).
     */
    mapMarkerHtml(info: MapMarkerInfo, persons: number, fresh: boolean, width: number, height: number, check?: string, dim = false, unconfirmed = false): string {
        const at = pointInViewport(info.geo, this.mapCenter!, this.mapZoom, width, height);
        // Skip what is far off-screen; keeps big trees light while panning.
        if (at.x < -200 || at.y < -200 || at.x > width + 200 || at.y > height + 200) return '';
        return `
            <button type="button" class="map-marker${fresh ? ' map-marker-fresh' : ''}${info.houses > 0 ? ' map-marker-town' : ''}${dim ? ' evidence-dim' : ''}${unconfirmed ? ' is-unconfirmed' : ''}" data-key="${this.escapeHtml(info.key)}"
                    style="left:${Math.round(at.x)}px; top:${Math.round(at.y)}px;">
                <span class="map-marker-dot">${persons}</span>
                ${check !== undefined ? `<span class="map-marker-check" role="img" aria-label="${this.escapeHtml(strings.places.onMap.checkMark(check))}" title="${this.escapeHtml(strings.places.onMap.checkMark(check))}">!</span>` : ''}
                ${(info.tag ?? info.houses) >= 2 ? `<span class="map-marker-houses"><span aria-hidden="true">⌂</span> ${info.tag ?? info.houses}</span>` : ''}
                <span class="map-marker-label">${this.escapeHtml(info.display)}</span>
            </button>`;
    },

    // ==================== MIGRATION OVER TIME (P5) ====================

    /** The dated harvest for the map's current scope (view / whole tree). */
    mapTimeHarvest(): DatedPlaceHarvest {
        const data = DataManager.getData();
        const filter = this.mapScopePersons();
        return collectDatedPlacePoints(data, filter, this.mapKinds(), DataManager.getSharedEventIndex());
    },

    /**
     * The dated points that actually have a pin, grouped per map point (a
     * town's houses in its one point) and joined to its coordinates and name.
     * Places with no coordinates are dropped (nothing to draw) — matching the
     * ordinary marker rule.
     */
    mapTimePlacesData(): (MapMarkerInfo & { points: { year: number; personId: PersonId; shareId?: string }[] })[] {
        const pointOf = new Map<string, MapMarkerInfo>();
        for (const p of this.mapPoints()) {
            const info = this.mapMarkerInfo(p);
            for (const key of p.type === 'town' ? p.placeKeys : [p.key]) pointOf.set(key, info);
        }
        const byKey = new Map<string, MapMarkerInfo & { points: { year: number; personId: PersonId; shareId?: string }[] }>();
        for (const pt of this.mapTimeHarvest().points) {
            const base = pointOf.get(pt.placeKey);
            if (!base) continue;
            let tp = byKey.get(base.key);
            if (!tp) {
                tp = { ...base, points: [] };
                byKey.set(base.key, tp);
            }
            tp.points.push({ year: pt.year, personId: pt.personId, ...(pt.shareId ? { shareId: pt.shareId } : {}) });
        }
        return [...byKey.values()];
    },

    /**
     * Parent→child birthplace segments for a given year: the family's route
     * across the land. Both birthplaces must have coordinates, both a parseable
     * year, and differ. Siblings tracing the same route collapse to one line
     * (keyed placeA→placeB) at the strongest opacity. Opacity fades with the
     * child's age at year Y: 1.0 fresh, down to 0.15 at 60+ years.
     */
    mapMigrationSegments(year: number): { from: PlaceGeo; to: PlaceGeo; opacity: number; dim: boolean }[] {
        // The path runs between birthplaces: no births on the map, no path.
        if (!this.mapKinds().has('birth')) return [];
        const data = DataManager.getData();
        const places = data.places ?? {};
        const filter = this.mapScopePersons();
        const kept = (id: PersonId): boolean => !filter || filter.has(id);
        // The window's selection highlighted (spec 098 §11d): a child's line outside it dimmed.
        const hl = this.mapHighlightIds();

        const byKey = new Map<string, { from: PlaceGeo; to: PlaceGeo; opacity: number; dim: boolean }>();
        for (const child of Object.values(data.persons)) {
            if (!kept(child.id)) continue;
            const cYear = yearOf(child.birthDate);
            const cRaw = child.birthPlace?.trim();
            if (cYear === null || cYear > year || !cRaw) continue;
            const cKey = placeKey(cRaw);
            const cGeo = places[cKey];
            if (!cGeo) continue;

            for (const pid of child.parentIds) {
                if (!kept(pid)) continue;
                const parent = data.persons[pid];
                const pRaw = parent?.birthPlace?.trim();
                if (!parent || !pRaw || yearOf(parent.birthDate) === null) continue;
                const pKey = placeKey(pRaw);
                if (pKey === cKey) continue;
                const pGeo = places[pKey];
                if (!pGeo) continue;

                const age = year - cYear;
                const opacity = Math.max(0.15, 1 - (Math.max(0, age) / 60) * 0.85);
                const segKey = `${pKey}->${cKey}`;
                const dim = !!hl && !hl.has(child.id);
                const existing = byKey.get(segKey);
                if (!existing) byKey.set(segKey, { from: pGeo, to: cGeo, opacity, dim });
                else {
                    existing.opacity = Math.max(existing.opacity, opacity);
                    existing.dim &&= dim;
                }
            }
        }
        return [...byKey.values()];
    },

    /** Draw both the cumulative markers and the migration lines for the year. */
    drawMapTimeLayer(container: HTMLElement): void {
        const markers = container.querySelector('.map-markers') as HTMLElement | null;
        const lines = container.querySelector('.map-lines') as SVGElement | null;
        if (!markers || !this.mapCenter) return;
        // A chosen person: the ancestors' path in the colours of their lines.
        if (this.mapPathOn()) { this.drawMapPathLayer(container); return; }
        const { width, height } = this.mapViewportSize(container);
        const year = this.mapTimeYear;

        const hl = this.mapHighlightIds();
        const data = this.mapTimePlacesData();
        const ids = this.placeIdentitiesNow(data.map(tp => tp.key));
        const geos = DataManager.getData().places ?? {};
        markers.innerHTML = data.map(tp => {
            const upto = tp.points.filter(p => p.year <= year);
            if (upto.length === 0) return '';
            // The bubble's rows so far: a shared event once (spec 085 §2f).
            const persons = datedRowCount(upto);
            // "Fresh" = something happened here within the last ten years (Y−10, Y].
            const fresh = upto.some(p => p.year > year - 10);
            const dim = !!hl && !upto.some(p => hl.has(p.personId));
            const id = ids.get(tp.key);
            return this.mapMarkerHtml(tp, persons, fresh, width, height, undefined, dim, !!id?.located && !isConfirmedLocation(id, geos[tp.key]));
        }).join('');
        declutterMapLabels(markers);

        if (!lines) return;
        const margin = 100;
        const inView = (p: { x: number; y: number }): boolean =>
            p.x >= -margin && p.y >= -margin && p.x <= width + margin && p.y <= height + margin;
        const drawable = this.mapMigrationSegments(year)
            .map(s => ({
                a: pointInViewport(s.from, this.mapCenter!, this.mapZoom, width, height),
                b: pointInViewport(s.to, this.mapCenter!, this.mapZoom, width, height),
                opacity: s.opacity,
                dim: s.dim,
            }))
            // Density guard: keep only lines with an endpoint near the viewport,
            // then a hard cap so a huge tree can never flood the SVG.
            .filter(s => inView(s.a) || inView(s.b))
            .sort((a, b) => b.opacity - a.opacity)
            .slice(0, 400);
        lines.innerHTML = drawable.map(s =>
            `<line x1="${Math.round(s.a.x)}" y1="${Math.round(s.a.y)}" x2="${Math.round(s.b.x)}" y2="${Math.round(s.b.y)}"`
            + ` stroke="var(--primary)" stroke-width="2" stroke-opacity="${s.opacity.toFixed(3)}"${s.dim ? ` opacity="${MAP_DIM}" class="evidence-dim"` : ''} />`).join('');
    },

    /** Sync the toggle button, the timebar visibility and the slider bounds. */
    renderMapTimeControls(): void {
        const harvest = this.mapTimeHarvest();
        // The ancestors' path goes by its own model, not by the kinds (by houses they may all be off).
        const hasData = (harvest.minYear !== null && harvest.maxYear !== null) || this.mapPathOn();
        const toggle = document.querySelector('.map-time-toggle') as HTMLButtonElement | null;
        if (toggle) {
            // Nothing dated → the whole feature has nothing to show.
            if (!hasData && this.mapTimeOn) this.setMapTimeOn(false);
            toggle.disabled = !hasData;
            toggle.setAttribute('aria-pressed', String(this.mapTimeOn));
            toggle.classList.toggle('active', this.mapTimeOn);
            toggle.title = hasData ? strings.map.timeMode : strings.map.timeModeEmpty;
        }

        // The mode on (by its button, the offer, a path): the one-time offer is spent.
        if (this.mapTimeOn) this.dismissMapTimeTip(false);
        const bar = document.getElementById('map-timebar');
        if (bar) bar.hidden = !this.mapTimeOn;
        // Over time has no status bar: the time bar sits at the bottom (spec 145 T19 §8).
        document.getElementById('map-container')?.classList.toggle('is-time', this.mapTimeOn);
        // The path's entry (§1), also outside Over time: not while a path is chosen (its chip stands
        // instead) nor in a tree with nobody's ancestor on the map.
        const noEntry = this.mapPathOn() || this.mapPathOutside() || !hasData || !this.mapPathAvailable();
        document.querySelectorAll<HTMLElement>('#map-container .map-path-entry, #map-container .map-path-entry-btn')
            .forEach(el => { el.hidden = noEntry; });
        this.renderMapTimeNote();
        this.renderMapPathChip();
        this.renderMapLinesLegend();
        if (!this.mapTimeOn || !hasData) return;

        // With the ancestors' path: its range (yearFrom → yearTo); none when no ancestor is on the map.
        const pathOn = this.mapPathOn();
        const bounds = this.mapTimeBounds();
        const range = document.querySelector('.map-time-range') as HTMLInputElement | null;
        const play = document.querySelector('.map-time-play') as HTMLButtonElement | null;
        if (bounds) {
            // Keep the slider inside the (possibly re-scoped) range.
            this.mapTimeYear = Math.min(bounds.max, Math.max(bounds.min, this.mapTimeYear));
        }
        if (range) {
            range.min = String(bounds?.min ?? this.mapTimeYear);
            range.max = String(bounds?.max ?? this.mapTimeYear);
            range.value = String(this.mapTimeYear);
            range.disabled = !bounds;
        }
        if (play) {
            play.disabled = !bounds;
            play.setAttribute('aria-disabled', String(!bounds));
        }
        bar?.classList.toggle('has-path', pathOn);
        this.updateMapTimeLabel();
        this.updateMapTimePlayIcon();
        this.renderMapTimeMarks();
        this.renderMapTimeCaption();
    },

    updateMapTimeLabel(): void {
        const label = document.querySelector('.map-time-year') as HTMLElement | null;
        if (label) label.textContent = String(this.mapTimeYear);
    },

    updateMapTimePlayIcon(): void {
        const play = document.querySelector('.map-time-play') as HTMLButtonElement | null;
        if (!play) return;
        const label = this.mapTimePlaying ? strings.map.timePause : strings.map.timePlay;
        // The word beside the icon on a desktop and a tablet; a phone keeps the icon alone (CSS).
        // Both words stand in one grid cell, the other one hidden, so the button keeps the width
        // of the longer one in every language and the slider does not move when it changes.
        const word = (text: string, on: boolean): string =>
            `<span class="map-time-play-word"${on ? '' : ' data-off'}>${this.escapeHtml(text)}</span>`;
        play.innerHTML = `${iconSvg(this.mapTimePlaying ? 'pause' : 'play')}<span class="map-time-play-text" aria-hidden="true">`
            + `${word(strings.map.timePlay, !this.mapTimePlaying)}${word(strings.map.timePause, this.mapTimePlaying)}</span>`;
        play.setAttribute('aria-label', label);
        play.title = label;
    },

    /** Bind the timebar controls once, when the canvas is first built. */
    bindMapTime(container: HTMLElement): void {
        const range = container.querySelector('.map-time-range') as HTMLInputElement | null;
        let queued = false;
        const redraw = (): void => {
            if (queued) return;
            queued = true;
            requestAnimationFrame(() => {
                queued = false;
                this.drawMapMarkers(container, []);
            });
        };
        range?.addEventListener('input', () => {
            // Moving the slider pauses the playback at the chosen year.
            if (this.mapTimePlaying) this.stopMapTimePlay();
            this.mapTimeYear = Number(range.value);
            this.updateMapTimeLabel();
            this.renderMapTimeCaption();
            redraw();   // rAF-throttled, same as panning
        });
        // The slider's keys: arrows ±1 year, PageUp/PageDown ±10, Home/End the beginning and the end.
        range?.addEventListener('keydown', (e: KeyboardEvent) => {
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            const bounds = this.mapTimeBounds();
            if (!bounds || range.disabled) return;
            const y = this.mapTimeYear;
            const next: Record<string, number> = {
                ArrowRight: y + 1, ArrowUp: y + 1, ArrowLeft: y - 1, ArrowDown: y - 1,
                PageUp: y + 10, PageDown: y - 10, Home: bounds.min, End: bounds.max,
            };
            if (!(e.key in next)) return;
            e.preventDefault();
            this.setMapTimeYear(next[e.key]);
        });
        // A mark above the slider (a line's earliest ancestor, the target): pause and jump there.
        container.querySelector('.map-timebar-marks')?.addEventListener('click', (e: Event) => {
            const mark = (e.target as HTMLElement).closest('.map-timebar-mark') as HTMLElement | null;
            if (mark?.dataset.year) this.setMapTimeYear(Number(mark.dataset.year));
        });
        // The path's dead end: "Choose another person" opens the choice above the bar;
        // "To the end ›" (stopped before the end) takes the bar to the end, the whole path (R3).
        container.querySelector('.map-time-caption')?.addEventListener('click', (e: Event) => {
            const other = (e.target as HTMLElement).closest<HTMLElement>('.map-time-caption-other');
            if (!other) return;
            if (other.dataset.act === 'end') {
                const bounds = this.mapTimeBounds();
                if (bounds) this.setMapTimeYear(bounds.max);
                return;
            }
            this.openMapPathPicker('bar');
        });
        // The time bar's note (§8): its one action.
        container.querySelector('.map-time-note')?.addEventListener('click', (e: Event) => {
            const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-note]');
            switch (btn?.dataset.note) {
                case 'cancel': this.cancelGeocoding(); return;
                case 'births': this.toggleMapKind('birth'); return;
                case 'places': this.showPlacesManager(); return;
            }
        });
        const play = container.querySelector('.map-time-play') as HTMLButtonElement | null;
        play?.addEventListener('click', () => this.toggleMapTimePlay());
        if (mapTimeKeysBound) return;
        mapTimeKeysBound = true;
        // The space bar anywhere on the map (not in a field, not on a button of its own) plays or pauses.
        document.addEventListener('keydown', (e: KeyboardEvent) => {
            if (e.key !== ' ' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
            const map = document.getElementById('map-container');
            if (!map || map.getClientRects().length === 0 || !this.mapTimeOn) return;
            if (document.querySelector('.modal-overlay.active') || this.mapPathPickerOpen()) return;
            const t = e.target as HTMLElement | null;
            const onPage = !t || t === document.body || t === document.documentElement || map.contains(t);
            if (!onPage) return;
            if (t && t !== document.body && t.closest('textarea, select, button, a[href], [contenteditable=""], [contenteditable="true"], [role="button"], [role="checkbox"], input:not([type="range"])')) return;
            e.preventDefault();
            this.toggleMapTimePlay();
        });
    },

    /** Set the year by hand (a key on the slider, a mark): the playback pauses, the map shows that year. */
    setMapTimeYear(year: number): void {
        const bounds = this.mapTimeBounds();
        if (!this.mapTimeOn || !bounds) return;
        if (this.mapTimePlaying) this.stopMapTimePlay();
        this.mapTimeYear = Math.min(bounds.max, Math.max(bounds.min, Math.round(year)));
        this.syncMapTimeControls();
        this.renderMapTimeCaption();
        const container = document.getElementById('map-container');
        if (container) this.drawMapMarkers(container, []);
    },

    /**
     * The one-time offer of Migration over time (spec 054 §4): on the map,
     * while the mode was never on and the tree has two or more dated places
     * with a location; a card left of the timer (a phone: across the width
     * above the status bar), the timer ringed. "Try it" turns the mode on
     * (no person), "Not now" closes it; either way it never comes again.
     */
    renderMapTimeTip(): void {
        const container = document.getElementById('map-container');
        if (!container) return;
        const toggle = container.querySelector<HTMLButtonElement>('.map-time-toggle');
        let tip = container.querySelector<HTMLElement>('.map-time-tip');
        const show = !!toggle && !toggle.disabled && !this.mapTimeOn && !mapTimeTipSeen()
            && SettingsManager.isMapTilesAcknowledged() && this.mapTimePlacesData().length >= 2
            // A town's houses on the map (spec 145 T13): the offer waits, it would cover the houses framed.
            && !this.mapTownViewNow();
        toggle?.classList.toggle('is-tip', show);
        if (!show) { tip?.remove(); return; }
        if (!tip) {
            const m = strings.map;
            const esc = (t: string): string => this.escapeHtml(t);
            tip = document.createElement('section');
            tip.className = 'map-time-tip';
            tip.setAttribute('aria-labelledby', 'map-time-tip-title');
            tip.innerHTML = `<h3 class="map-time-tip-title" id="map-time-tip-title"><span aria-hidden="true">◷</span> ${esc(m.timeTipTitle)}</h3>`
                + `<p class="map-time-tip-text">${esc(m.timeTipText)}</p>`
                + `<div class="map-time-tip-acts"><button type="button" class="map-time-tip-try">${esc(m.timeTipTry)}</button>`
                + `<button type="button" class="map-time-tip-later">${esc(m.timeTipLater)}</button></div>`;
            tip.addEventListener('click', (e: Event) => {
                const t = e.target as HTMLElement;
                if (t.closest('.map-time-tip-try')) {
                    this.dismissMapTimeTip(false);
                    this.toggleMapTime();
                    container.querySelector<HTMLElement>('.map-time-toggle')?.focus();
                } else if (t.closest('.map-time-tip-later')) {
                    this.dismissMapTimeTip(true);
                }
            });
            container.appendChild(tip);
        }
        this.positionMapTimeTip();
    },

    /** Left of the timer, its top a little above the button's; a phone's card is placed by CSS. */
    positionMapTimeTip(): void {
        const container = document.getElementById('map-container');
        const tip = container?.querySelector<HTMLElement>('.map-time-tip');
        const toggle = container?.querySelector<HTMLElement>('.map-time-toggle');
        if (!container || !tip || !toggle) return;
        if (window.matchMedia(MQ_PHONE_BAR).matches) {
            tip.style.removeProperty('right');
            tip.style.removeProperty('top');
            return;
        }
        const box = container.getBoundingClientRect();
        const r = toggle.getBoundingClientRect();
        tip.style.right = `${Math.round(box.right - r.left + 10)}px`;
        tip.style.top = `${Math.round(Math.max(8, r.top - box.top - 14))}px`;
    },

    /** The offer is spent (the mode turned on or "Not now"); `refocus`: to the timer. */
    dismissMapTimeTip(refocus: boolean): void {
        markMapTimeTipSeen();
        const container = document.getElementById('map-container');
        const tip = container?.querySelector('.map-time-tip');
        const toggle = container?.querySelector<HTMLElement>('.map-time-toggle');
        toggle?.classList.remove('is-tip');
        if (!tip) return;
        tip.remove();
        if (refocus) toggle?.focus();
    },

    /** Timer toggle: reveal the timebar starting at the earliest year, or hide it. */
    toggleMapTime(): void {
        const harvest = this.mapTimeHarvest();
        if (harvest.minYear === null) return;   // nothing dated (button is disabled)
        if (!this.mapTimeOn) {
            this.mapTimeYear = harvest.minYear;   // begin at the beginning of the story
        }
        this.setMapTimeOn(!this.mapTimeOn);
        // Back on with a chosen person: its whole path, the bar at its end (spec 145 T19 R3).
        const bounds = this.mapTimeOn && this.mapPathOn() ? this.mapTimeBounds() : null;
        if (bounds) {
            this.mapTimeYear = bounds.max;
            this.refreshMapPath();
        }
    },

    /** Turn the mode on/off, tidying playback and redrawing the map. */
    setMapTimeOn(on: boolean): void {
        this.mapTimeOn = on;
        if (!on) this.stopMapTimePlay();
        if (!on) this.closeMapPathPicker(false);
        this.closeMapPopup();
        const container = document.getElementById('map-container');
        this.renderMapTimeControls();
        this.renderMapKinds();
        if (container) this.drawMapMarkers(container, this.mapPlaces());
        this.renderMapStatus(this.mapPlaces());
    },

    /**
     * Play/pause. Without a chosen person the year steps forward once every
     * ~120ms until the last year; with the ancestors' path the whole range
     * plays in 24 s, a year in which someone came onto the map lasting five
     * times an empty one (pathPlaySchedule), and stops at the target.
     */
    toggleMapTimePlay(): void {
        if (this.mapTimePlaying) { this.stopMapTimePlay(); return; }
        if (!this.mapTimeOn) return;
        const bounds = this.mapTimeBounds();
        if (!bounds) return;
        // Reaching the end and pressing play again replays from the start.
        if (this.mapTimeYear >= bounds.max) {
            this.mapTimeYear = bounds.min;
            this.syncMapTimeControls();
            this.renderMapTimeCaption();
            const el = document.getElementById('map-container');
            if (el) this.drawMapMarkers(el, []);
        }
        this.mapTimePlaying = true;
        this.updateMapTimePlayIcon();
        if (this.mapPathOn()) { this.playMapPath(); return; }
        this.mapTimeTimer = window.setInterval(() => {
            const b = this.mapTimeBounds();
            const el = document.getElementById('map-container');
            // Stop when the map is left, the mode is off, or the data is gone.
            if (!this.mapTimeOn || !el || el.style.display === 'none' || !b) {
                this.stopMapTimePlay();
                return;
            }
            if (this.mapTimeYear >= b.max) { this.stopMapTimePlay(); return; }
            this.mapTimeYear++;
            this.syncMapTimeControls();
            this.renderMapTimeCaption();
            this.drawMapMarkers(el, []);
        }, 120);
    },

    stopMapTimePlay(): void {
        if (this.mapTimeTimer !== null) {
            clearInterval(this.mapTimeTimer);
            clearTimeout(this.mapTimeTimer);
            this.mapTimeTimer = null;
        }
        this.mapTimePlaying = false;
        this.updateMapTimePlayIcon();
        // Stopped before the end, the caption offers "To the end ›" (R3).
        this.renderMapTimeCaption();
    },

    /** Push the current year onto the slider and its label (playback tick). */
    syncMapTimeControls(): void {
        const range = document.querySelector('.map-time-range') as HTMLInputElement | null;
        if (range) range.value = String(this.mapTimeYear);
        this.updateMapTimeLabel();
    },

    /** One-time notice shown instead of the map until the user has read it. */
    renderMapTilesNotice(container: HTMLElement): void {
        let notice = container.querySelector('.map-tiles-notice') as HTMLElement | null;
        if (!notice) {
            notice = document.createElement('div');
            notice.className = 'map-tiles-notice';
            container.appendChild(notice);
        }
        notice.innerHTML = `
            <div class="map-tiles-notice-card">
                <p>${strings.map.tilesNotice}</p>
                <button type="button" onclick="window.Strom.UI.acknowledgeMapTiles()">${strings.map.tilesNoticeOk}</button>
            </div>`;
        const box = document.getElementById('map-status');
        if (box) box.style.display = 'none';
    },

    acknowledgeMapTiles(): void {
        SettingsManager.setMapTilesAcknowledged();
        const pending = pendingBubble;
        pendingBubble = null;
        void TreeRenderer.renderAsync().then(() => {
            // A town's view framed behind the sentence (its bars hidden then): framed again with them shown.
            if (TreeRenderer.getViewMode() === 'map' && this.mapTownViewNow()) this.fitMapToTownHouses();
            if (!pending || TreeRenderer.getViewMode() !== 'map') return;
            if (pending.kind === 'house') this.showMapHouse(pending.id);
            else this.showMapPlace(pending.id);
        });
    },

    mapViewportSize(container: HTMLElement): { width: number; height: number } {
        const rect = container.getBoundingClientRect();
        // Fall back to something sane when measured before layout (jsdom, hidden).
        return { width: Math.round(rect.width) || 800, height: Math.round(rect.height) || 600 };
    },

    /**
     * Who is connected to a point — the bubble shown when a marker is clicked.
     * `key` is a point's key or a place of a town point (the life timeline
     * opens a place, the map may show it within its town). `pan: false` keeps
     * the map where it is (a redraw of the open bubble).
     */
    showMapPlace(key: string, opts: { pan?: boolean } = {}): void {
        // Before the background is allowed the notice card stays in sight: the bubble opens after it (1127 N2).
        if (!SettingsManager.isMapTilesAcknowledged()) { pendingBubble = { kind: 'place', id: key }; return; }
        const popup = document.querySelector('.map-popup') as HTMLElement | null;
        if (!popup) return;
        const points = this.mapPoints();
        const asked = key;
        key = points.some(p => p.key === key) ? key : this.mapPointKeyOf(key);
        const point = points.find(p => p.key === key)
            ?? points.find(p => p.type === 'town' && p.placeKeys.includes(key));
        // The ancestors' path (spec 054): its lines met here and its people by the year shown. The path draws
        // a town with houses at its place's key, the map at its town point's: either finds the path's point.
        const path = this.mapTimeOn && this.mapPathOn() ? this.mapPathBubbleParts(this.mapPathKeyOf(point?.key ?? key, asked)) : null;
        if (!point) {
            if (path) this.showMapPathPlace(popup, key, path, opts);
            return;
        }
        if (point.key !== openPoint) {
            townQuery = '';
            townExpanded = new Set();
            this.resetMapPopupPerson();
        }
        openPoint = point.key;
        popup.classList.remove('map-work-bubble');

        const m = strings.map;
        const on = this.mapKinds();
        const only = on.size < MAP_KINDS.length
            ? ` · ${m.kindsOnly(MAP_KINDS.filter(k => on.has(k)).map(k => m.kinds[k]))}` : '';
        const name = point.type === 'town' ? point.town : point.usage.display;
        const geo = point.geo;
        // The place's identity (spec 034 §7): who placed it, its name today, its former names.
        const lang = getCurrentLanguage();
        const idKey = point.type === 'town' ? point.ownKey : point.key;
        const id = idKey ? this.placeIdentitiesNow([idKey]).get(idKey) : undefined;
        const located = id && id.located ? id : undefined;
        const where = located ? placeLocationLabel(located, geo, lang) : geo.label;
        const label = [where, geo.byTown ? m.byTownShort(geo.byTown) : ''].filter(Boolean).join(' · ');
        const former = located ? placeFormerLine(located, name, lang) : '';
        // Its state and who gave the location, as small badges (§6).
        const origin = located ? placeStateBadge(located, lang, { small: true, origin: true }) : '';
        const town = point.type === 'town' && !path;
        const big = town && point.type === 'town' && point.houseCount > TOWN_BIG;
        const sel = this.mapEffectiveScope() === 'sel';
        // The window's selection highlighted (spec 098 §11d): its people first, the others under "Outside the selection".
        const hl = path ? null : this.mapHighlightIds();
        const summary = point.type === 'town'
            ? m.townSummary(point.houseCount, point.personCount) + only
            : sel ? m.popupSelCount(point.usage.personIds.length) + only
            : hl ? m.popupSelCountOf(point.usage.personIds.filter(id => hl.has(id)).length, point.usage.personIds.length) + only
            : (only ? m.usedBy(point.usage.personIds.length) + only : '');
        // The people here outside the selection, as one quiet line with the way to the whole tree.
        const outside = sel && !path ? this.mapPointOutsideCount(point.key) : 0;
        const outsideLine = outside > 0
            ? `<p class="map-popup-outside">${this.escapeHtml(m.popupOutside(outside))} <button type="button" class="map-link map-popup-whole">${this.escapeHtml(m.popupWhole)}</button></p>` : '';

        popup.innerHTML = `
            <div class="map-popup-grip" aria-hidden="true"></div>
            <div class="map-popup-top">
                <div class="map-popup-head">
                    <strong>${this.escapeHtml(name)}</strong>
                    <button type="button" class="map-popup-close" aria-label="${strings.buttons.close}">×</button>
                </div>
                ${origin ? `<div class="map-popup-origin">${origin}</div>` : ''}
                ${label ? `<div class="map-popup-label">${this.escapeHtml(label)}</div>` : ''}
                ${former ? `<div class="map-popup-former">${this.escapeHtml(former)}</div>` : ''}
                ${summary && !path ? `<div class="map-popup-summary">${this.escapeHtml(summary)}</div>` : ''}
                ${path ? path.tags + path.implex : ''}
                ${big ? `
                <label class="map-popup-search">
                    <span class="map-popup-search-icon" aria-hidden="true">⌕</span>
                    <input type="search" autocomplete="off" spellcheck="false" enterkeyhint="search"
                           placeholder="${this.escapeHtml(m.houseSearch)}" aria-label="${this.escapeHtml(m.houseSearch)}"
                           value="${this.escapeHtml(townQuery)}">
                    <span class="map-popup-search-count" aria-live="polite"></span>
                </label>` : ''}
            </div>
            ${this.mapPopupResearchHtml(point, located)}
            <div class="map-popup-body${town ? ' map-popup-houses' : ''}">
                ${path ? path.rows : point.type === 'town' ? '' : this.mapPopupPlacePeople(point.usage, hl)}
                ${outsideLine}
            </div>
            <div class="map-popup-foot">
                ${(!path || this.mapPathUnit() === 'houses') && townHouseCount(DataManager.getData(), name) > 0
                    ? `<button type="button" class="map-popup-town-houses" data-town="${this.escapeHtml(name)}">${this.escapeHtml(strings.houses.townHouses)}</button>` : ''}
                <button type="button" class="map-popup-fix" data-key="${this.escapeHtml(point.type === 'town' ? point.ownKey ?? point.key : point.key)}">${m.wrongSpot}</button>
            </div>`;
        // Following the research: the runs at work here, right under the place's head.
        this.mapPopupWork(popup, point.key);
        if (town && point.type === 'town') {
            this.renderMapTownList(point);
            const input = popup.querySelector('.map-popup-search input') as HTMLInputElement | null;
            input?.addEventListener('input', () => {
                townQuery = input.value;
                this.renderMapTownList(point);
            });
        }
        this.openMapPopupAt(popup, geo, opts);
    },

    /** Show the filled bubble: in the middle of the map, a phone's sheet along the bottom. */
    openMapPopupAt(popup: HTMLElement, geo: PlaceGeo, opts: { pan?: boolean }): void {
        popup.style.display = 'flex';
        // A phone: a sheet along the bottom, and the point moves up above it; the bar steps aside meanwhile.
        const sheet = window.matchMedia(MQ_MOBILE).matches;
        popup.classList.toggle('map-popup--sheet', sheet);
        document.getElementById('map-container')?.classList.toggle('map-sheet-open', sheet);
        // ↩ / ↪ step aside too (index.html, body.map-sheet-open): a body class, no :has() restyling the page.
        document.body.classList.toggle('map-sheet-open', sheet);
        // One sheet at a time: the legend's sheets give way to the bubble.
        if (sheet) this.closeMapLinesSheets();
        if (sheet && opts.pan !== false) this.panMapAboveSheet(geo);
    },

    /** A point only the ancestors' path draws (none of the scope's points): its name, lines and people. */
    showMapPathPlace(popup: HTMLElement, key: string, path: { tags: string; implex: string; rows: string }, opts: { pan?: boolean }): void {
        const model = this.mapPathDrawnModel();
        const geo = model?.points.get(key);
        if (!geo || !model) return;
        if (key !== openPoint) this.resetMapPopupPerson();
        openPoint = key;
        popup.classList.remove('map-work-bubble');
        const esc = (t: string): string => this.escapeHtml(t);
        // A house of the path by houses (spec 145 T19 §4): its name, "3 generations · 1830–1892 · Prouzal", its page and its town's houses.
        const house = key.startsWith(PATH_HOUSE_KEY) ? this.mapTreeHouse(key.slice(PATH_HOUSE_KEY.length)) : null;
        const name = house ? houseNamedTitle(house) : this.mapPathLocate().display.get(key) ?? geo.label ?? '';
        let summary = '', foot = '';
        if (house) {
            const g = pathHouseGenerations(model, key);
            const years = g.from === undefined ? '' : g.to !== undefined && g.to !== g.from ? `${g.from}–${g.to}` : String(g.from);
            const ids = [...model.onMap.filter(a => a.pointKey === key).map(a => a.personId), ...(model.target.pointKey === key ? [model.targetId] : [])];
            const surnames = [...new Set(ids.map(id => DataManager.getPerson(id)?.lastName?.trim() ?? '').filter(Boolean))].slice(0, 3).join(', ');
            summary = [g.gens > 0 ? strings.map.houseGens(g.gens) : '', years, surnames].filter(Boolean).join(' · ');
            const town = house.ref.town;
            foot = `<div class="map-popup-foot map-popup-hfoot">`
                + `<button type="button" class="map-popup-house-page" data-house="${esc(house.id)}">${esc(strings.houses.page.open)}</button>`
                + (townHouseCount(DataManager.getData(), town) > 0
                    ? `<button type="button" class="map-popup-town-houses" data-town="${esc(town)}">${esc(strings.houses.townHouses)}</button>` : '')
                + `</div>`;
        }
        popup.innerHTML = `
            <div class="map-popup-grip" aria-hidden="true"></div>
            <div class="map-popup-top">
                <div class="map-popup-head">
                    <strong>${esc(name)}</strong>
                    <button type="button" class="map-popup-close" aria-label="${strings.buttons.close}">×</button>
                </div>
                ${summary ? `<div class="map-popup-summary">${esc(summary)}</div>` : ''}
                ${path.tags}${path.implex}
            </div>
            <div class="map-popup-body">${path.rows}</div>${foot}`;
        document.querySelectorAll<HTMLElement>('#map-container .map-path-house').forEach(el => el.classList.toggle('is-open', el.dataset.key === key));
        this.openMapPopupAt(popup, geo, opts);
    },

    /**
     * A bubble of the research's work alone (spec 043 §5.4): a place worked on
     * that is not one of the map's points now. Closes like any bubble.
     */
    showMapWorkBubble(html: string, geo: PlaceGeo | { lat: number; lon: number }, session: number): void {
        const popup = document.querySelector('.map-popup') as HTMLElement | null;
        if (!popup) return;
        openPoint = `${WORK_BUBBLE}${session}`;
        popup.innerHTML = html;
        popup.classList.add('map-work-bubble');
        this.fillMapWorkTimes(popup);
        popup.style.display = 'flex';
        const sheet = window.matchMedia(MQ_MOBILE).matches;
        popup.classList.toggle('map-popup--sheet', sheet);
        document.getElementById('map-container')?.classList.toggle('map-sheet-open', sheet);
        // ↩ / ↪ step aside too (index.html, body.map-sheet-open): a body class, no :has() restyling the page.
        document.body.classList.toggle('map-sheet-open', sheet);
        if (sheet) this.closeMapLinesSheets();
        if (sheet) this.panMapAboveSheet({ lat: geo.lat, lon: geo.lon });
    },

    /**
     * What the research adds to a bubble (§7): the one line of why the
     * research put it here with "Why here ›", the Check block with Keep /
     * Change / Check, Check for a place the map found, Look up for
     * the houses located by the town. The research's steps only with the research here; a phone
     * says where it goes instead.
     */
    mapPopupResearchHtml(point: MapPoint, id: PlaceIdentity | undefined): string {
        const om = strings.places.onMap;
        const d = strings.places.dialog;
        const r = strings.places.research;
        const access = this.placesResearchContext().stepAccess;
        const esc = (t: string): string => this.escapeHtml(t);
        const key = esc(id ? (point.type === 'town' ? point.ownKey ?? point.key : point.key) : point.key);
        const note = (text: string): string => `<p class="map-popup-note">${esc(text)}</p>`;
        // The research here, not running (spec 172 §5): the mark "Research off" once, instead of where the steps go.
        let marked = false;
        const offMark = (): string => {
            if (marked) return '';
            marked = true;
            return `<p class="map-popup-note map-popup-badge">${this.researchLiveBadgeSlotHtml(DataManager.getCurrentTreeId() ?? '', d.researchOffWhy)}</p>`;
        };
        const away = (text: string): string => access === 'off' ? offMark() : note(text);
        // The research's steps through the bridge: the AI badge alone (§4).
        const step = (cls: string, label: string, action: 'places-queue' | 'places-check', data = ''): string =>
            `<button type="button" class="${cls}" data-key="${key}"${data}>${researchBridgeActionLabel(label, action)}</button>`;
        const parts: string[] = [];
        if (id) {
            const geo = DataManager.getData().places?.[point.type === 'town' ? point.ownKey ?? '' : point.key];
            const b = mapBubbleResearch(id, access, getCurrentLanguage(), geo);
            // How sure the location is, for every source (§6): the research's own why, else the sentence of its source.
            if (b.whyHere) {
                const why = b.sure ?? (id.why ? firstSentence(id.why) : '');
                parts.push(`<div class="map-popup-why">${why ? `<p>${esc(why)}</p>` : ''}<button type="button" class="map-popup-whymore" data-key="${key}">${esc(om.whyHere)}</button></div>`);
            }
            if (b.check) {
                const reason = this.mapCheckReason(id, getCurrentLanguage());
                parts.push(`<div class="map-popup-check" role="group" aria-label="${esc(strings.places.state.check)}">
                    <p class="map-popup-check-why"><span class="map-popup-check-mark" aria-hidden="true">!</span> ${esc(reason)}</p>
                    <div class="map-popup-actions">
                        <button type="button" class="map-popup-keep" data-key="${key}">${esc(d.keep)}</button>
                        <button type="button" class="secondary map-popup-change" data-key="${key}">${esc(d.change)}</button>
                        ${b.checkResearch ? step('secondary map-popup-checkres', r.check, 'places-check') : ''}
                    </div>
                    ${b.note ? away(om.phoneCheck) : ''}
                </div>`);
            } else if (b.checkResearch) {
                parts.push(`<div class="map-popup-actions">${step('secondary map-popup-checkres', r.check, 'places-check')}</div>`);
            } else if (b.note) {
                parts.push(away(om.phoneCheck));
            }
        }
        if (point.type === 'town' && access !== 'none') {
            const houses = point.houses.flatMap(h => h.placeKeys.filter(k => k !== point.ownKey));
            if (houses.length) {
                if (access === 'ok') {
                    const all = collectPlaces(DataManager.getData());
                    const names = houses.slice(0, 3).map(k => all.get(k)?.display ?? k).join(', ')
                        + (houses.length > 3 ? ` +${houses.length - 3}` : '');
                    parts.push(`<div class="map-popup-actions">${step('secondary map-popup-look', om.lookHouses(names), 'places-queue', ` data-keys="${esc(JSON.stringify(houses))}"`)}</div>`);
                } else if (access === 'off') {
                    parts.push(offMark());
                } else {
                    // Where the research's steps go instead: the one sentence of §9.
                    const where = this.placesResearchNote(access);
                    if (where) parts.push(note(where));
                }
            }
        }
        return parts.length ? `<div class="map-popup-research">${parts.join('')}</div>` : '';
    },

    /** "Keep" in the bubble: the location stays, the mark goes (undoable); the map keeps its frame. */
    keepPlaceOnMap(key: string): void {
        const geo = DataManager.getData().places?.[key];
        if (!geo) return;
        DataManager.setPlaceGeos(new Map([[key, { ...geo, keptAt: placeGeoHash(geo) }]]), strings.places.dialog.kept);
        this.showToast(strings.places.dialog.kept);
        this.refreshMapContent();
    },

    /** The bubble of a town point ('town:…'): its houses, each with its people. */
    showMapTown(key: string): void {
        this.showMapPlace(key);
    },

    /**
     * The bubble of a house of the Family houses layer (spec 030 §9): its
     * title and name, its years, surnames and people, its research state and
     * action, House page ›, Houses in this town ›, Move the point. In the
     * middle of the map like a place's, a phone's sheet along the bottom.
     */
    showMapHouse(id: string, opts: { pan?: boolean } = {}): void {
        // Before the background is allowed the notice card stays in sight: the house is chosen after it (1127 N2).
        if (!SettingsManager.isMapTilesAcknowledged()) { pendingBubble = { kind: 'house', id }; return; }
        const popup = document.querySelector('.map-popup') as HTMLElement | null;
        const house = this.mapTreeHouse(id);
        const point = this.mapHousePointsShown().find(p => p.id === house?.id);
        if (!popup || !house || !point) return;
        const key = MAP_HOUSE_BUBBLE + house.id;
        if (key !== openPoint) {
            townQuery = '';
            townExpanded = new Set();
            this.resetMapPopupPerson();
        }
        openPoint = key;
        popup.classList.remove('map-work-bubble');
        popup.innerHTML = this.mapHouseBubbleHtml(house, townExpanded.has(key));
        // The open house's pill filled.
        document.querySelectorAll<HTMLElement>('#map-container .map-house-pt').forEach(el => el.classList.toggle('is-open', el.dataset.house === house.id));
        this.openMapPopupAt(popup, { lat: point.lat, lon: point.lon }, opts);
        if (opts.pan !== false && !popup.classList.contains('map-popup--sheet')) this.panMapBesideBubble(popup, house.id);
    },

    /**
     * The bubble in the middle never covers its house's pill (Milan 27 Nov 2026, "On the map" centres the house):
     * the map moves so the pill stands left of the bubble, or above it, or right of it, where there is room.
     */
    panMapBesideBubble(popup: HTMLElement, id: string): void {
        const container = document.getElementById('map-container');
        const pill = Array.from(container?.querySelectorAll<HTMLElement>('.map-house-pt') ?? []).find(el => el.dataset.house === id);
        if (!container || !pill || !this.mapCenter) return;
        const gap = 16;
        const c = container.getBoundingClientRect(), b = popup.getBoundingClientRect(), p = pill.getBoundingClientRect();
        const covered = p.right > b.left - gap && p.left < b.right + gap && p.bottom > b.top - gap && p.top < b.bottom + gap;
        if (!covered) return;
        const px = (p.left + p.right) / 2, py = (p.top + p.bottom) / 2;
        const half = { w: p.width / 2 + gap, h: p.height / 2 + gap };
        let dx = 0, dy = 0;
        if (b.left - c.left >= p.width + 2 * gap) dx = (b.left - half.w) - px;
        else if (b.top - c.top >= p.height + 2 * gap) dy = (b.top - half.h) - py;
        else if (c.right - b.right >= p.width + 2 * gap) dx = (b.right + half.w) - px;
        else return;
        // The map (and the pill with it) moves by (dx, dy).
        this.mapCenter = panCenter(this.mapCenter, this.mapZoom, Math.round(dx), Math.round(dy));
        this.drawMapTiles(container);
        this.drawMapMarkers(container, this.mapPlaces());
    },

    /**
     * The houses of the open town bubble, in natural order, narrowed by its
     * search; above TOWN_BIG houses each house shows its first 3 people and
     * "+ N more" (the "no house number" group its first 6).
     */
    renderMapTownList(point: TownPoint): void {
        const popup = document.querySelector('.map-popup') as HTMLElement | null;
        const body = popup?.querySelector('.map-popup-houses') as HTMLElement | null;
        if (!popup || !body) return;
        const m = strings.map;
        const big = point.houseCount > TOWN_BIG;
        const q = big ? townQuery.trim() : '';
        const houses = q ? point.houses.filter(h => houseMatches(h.house, q)) : point.houses;
        const hl = this.mapHighlightIds();
        const count = popup.querySelector('.map-popup-search-count') as HTMLElement | null;
        if (count) count.textContent = q ? m.houseHits(houses.length) : '';
        // A house of the tree: its research state and House page › (spec 030 §9); one with a point of its own is not "by the town".
        const withPoint = this.mapHouseIdsWithPoint();
        const rows = houses.map(h => {
            const id = `${point.townKey}|${h.key}`;
            const byTown = withPoint?.has(id) ? '' : `<span class="map-popup-house-bytown">${this.escapeHtml(strings.places.onMap.byTown)}</span>`;
            return `
            <div class="map-popup-house">
                <div class="map-popup-house-head"><span class="map-popup-house-no">${this.escapeHtml(h.house)}</span>${byTown}</div>
                <div class="map-popup-house-main">${this.mapTownHouseMeta(id)}
                <div class="map-popup-people">${this.mapPopupPeople([...h.solo], big ? 3 : Infinity, h.key, hl)}${this.mapPopupShares(h.shares)}</div></div>
            </div>`;
        }).join('');
        const none = q && houses.length === 0 ? `<p class="map-popup-none">${this.escapeHtml(m.houseSearchNone)}</p>` : '';
        const noHouse = !q && point.noHouse.size > 0 ? `
            <div class="map-popup-nohouse">
                <div class="map-popup-nohouse-title">${this.escapeHtml(`${m.noHouseNumber} · ${m.usedBy(point.noHouse.size)}`)}</div>
                <div class="map-popup-people">${this.mapPopupPeople([...point.noHouseSolo], big ? 6 : Infinity, NO_HOUSE, hl)}${this.mapPopupShares(point.noHouseShares)}</div>
            </div>` : '';
        const outside = this.mapEffectiveScope() === 'sel' ? this.mapPointOutsideCount(point.key) : 0;
        const outsideLine = outside > 0
            ? `<p class="map-popup-outside">${this.escapeHtml(m.popupOutside(outside))} <button type="button" class="map-link map-popup-whole">${this.escapeHtml(m.popupWhole)}</button></p>` : '';
        body.innerHTML = rows + none + noHouse + outsideLine;
    },

    /**
     * A place's people in its bubble (not a town's): its persons and shared
     * events; with the window's selection highlighted (`hl`, spec 098 §11d)
     * the selection's first, then "Outside the selection" and the others dimmed.
     */
    mapPopupPlacePeople(usage: PlaceUsage, hl: ReadonlySet<PersonId> | null): string {
        const rows = this.mapPopupRows() ? ' is-rows' : '';
        const solo = [...soloPersons(usage)];
        const shares = usage.shares ?? [];
        if (!hl) return `<div class="map-popup-people${rows}">${this.mapPopupPeople(solo, Infinity, '')}${this.mapPopupShares(shares)}</div>`;
        const inSolo = solo.filter(([id]) => hl.has(id));
        const inShares = shares.filter(r => r.personIds.some(id => hl.has(id)));
        const outSolo = solo.filter(([id]) => !hl.has(id));
        const outShares = shares.filter(r => !r.personIds.some(id => hl.has(id)));
        const top = inSolo.length + inShares.length > 0
            ? `<div class="map-popup-people${rows}">${this.mapPopupPeople(inSolo, Infinity, '')}${this.mapPopupShares(inShares)}</div>` : '';
        const rest = outSolo.length + outShares.length > 0
            ? `<div class="map-popup-outside-head">${this.escapeHtml(strings.map.popupOutsideHead)}</div>`
                + `<div class="map-popup-people map-popup-people--outside is-dim${rows}">${this.mapPopupPeople(outSolo, Infinity, OUTSIDE)}${this.mapPopupShares(outShares)}</div>` : '';
        return top + rest;
    },

    /**
     * A bubble's people are rows that unfold their actions ("Person page ›",
     * "◎ Path to this person"), in Over time and outside it (spec 145 T19 §1);
     * a satellite's map outside Over time keeps the buttons that pick a person
     * (its choice shared with the other windows, spec 079 §2).
     */
    mapPopupRows(): boolean {
        return this.mapTimeOn || getWindowRole() !== 'satellite';
    },

    /**
     * People of a bubble as buttons, the marks of their kinds before the name
     * (only the kinds on); past `limit` a "+ N more" that shows the rest of
     * this group (`group` = its key in townExpanded); `hl`: the window's
     * selection highlighted (its people first, the others `.is-dim`).
     */
    mapPopupPeople(entries: readonly (readonly [PersonId, ReadonlySet<MapKind>])[], limit: number, group: string, hl: ReadonlySet<PersonId> | null = null): string {
        const m = strings.map;
        const on = this.mapKinds();
        // A town's house with the window's selection highlighted (spec 098 §11d): its people first, the others dimmed.
        if (hl) entries = [...entries.filter(([id]) => hl.has(id)), ...entries.filter(([id]) => !hl.has(id))];
        const people = entries
            .map(([id, kinds]) => ({ person: DataManager.getPerson(id), kinds }))
            .filter((e): e is { person: NonNullable<typeof e.person>; kinds: ReadonlySet<MapKind> } => !!e.person);
        const shown = townExpanded.has(group) ? people : people.slice(0, limit);
        const rows = this.mapPopupRows();
        const html = shown.map(({ person, kinds }) => {
            const name = shownName(person);
            const marks = kindMarks(kinds, on);
            // A row that unfolds its actions (Person page, Path to this person; spec 145 T19 §1).
            if (rows) return this.mapPopupPathRow(person.id, name, this.mapPopupBirthYear(person.id), '', false, marks, !!hl && !hl.has(person.id));
            const what = MAP_KINDS.filter(k => kinds.has(k) && on.has(k)).map(k => m.kinds[k]).join(', ');
            return `
                <button type="button" class="map-popup-person${hl && !hl.has(person.id) ? ' is-dim' : ''}" data-person-id="${this.escapeHtml(person.id)}"
                        title="${this.escapeHtml(what ? `${name} · ${what}` : name)}">${marks
                    ? `<span class="map-popup-marks" aria-hidden="true">${marks}</span>` : ''}${this.escapeHtml(name)}</button>`;
        }).join('');
        const rest = people.length - shown.length;
        return html + (rest > 0
            ? `<button type="button" class="map-popup-more" data-group="${this.escapeHtml(group)}">${this.escapeHtml(m.morePeople(rest))}</button>`
            : '');
    },

    /**
     * The shared events of a bubble (spec 085 §2f), each one row however many
     * persons it has: "1921 Census · Prokop, Terezie, Bohumil, Anežka", the
     * given names leading to those persons (the whole name where two share a
     * given name), in the order of its "Shared with"; by year.
     */
    mapPopupShares(rows: readonly PlaceShare[]): string {
        if (rows.length === 0) return '';
        const esc = (t: string): string => this.escapeHtml(t);
        const data = DataManager.getData();
        const on = this.mapKinds();
        const year = (r: PlaceShare): number => yearOf(r.event.date) ?? Number.MAX_SAFE_INTEGER;
        return [...rows].sort((a, b) => year(a) - year(b)).map(r => {
            const names = sharedNames(data, r.personIds);
            if (names.length === 0) return '';
            const y = shownYear(r.event.date);
            const what = lifeEventLabel(r.event);
            const last = names.length - 1;
            const who = names.map((n, i) => `<span class="map-popup-share-item"><button type="button" class="map-popup-share-name" data-person-id="${esc(n.personId)}" title="${esc(n.full)}">${esc(n.text)}</button>${i < last ? ',' : ''}</span>`).join(' ');
            const marks = kindMarks(new Set([r.kind]), on);
            return `<div class="map-popup-share" data-share="${esc(r.shareId)}">`
                + (marks ? `<span class="map-popup-marks" aria-hidden="true">${marks}</span>` : '')
                + `<span class="map-popup-share-year">${esc(y)}</span>`
                + `<span class="map-popup-share-text"><span class="map-popup-share-what">${esc(what)} ·</span> ${who}</span></div>`;
        }).join('');
    },

    /**
     * Move the map so the point of an opened sheet stands at about 18 % of its height, above the sheet. Never under
     * the map's top-left corner (scope, kinds, a town's strip, two rows on a phone): the point stands below it, and
     * above the sheet's top where the room between them allows. A town's view keeps its houses in that room too
     * when they fit, moved no more than needed (a point already there stays): its other pills stay in sight and
     * clickable, neither under the strip nor under the sheet (drobnosti 20 Dec 2026).
     */
    panMapAboveSheet(geo: PlaceGeo): void {
        const container = document.getElementById('map-container');
        if (!container || !this.mapCenter) return;
        const { width, height } = this.mapViewportSize(container);
        const at = pointInViewport(geo, this.mapCenter, this.mapZoom, width, height);
        const room = this.mapSheetRoom(container, height);
        const box = container.getBoundingClientRect();
        const town = Array.from(container.querySelectorAll<HTMLElement>('.map-house-pt.is-town, .map-house-pt.is-open'))
            .map(el => el.getBoundingClientRect()).filter(r => r.height > 0).map(r => (r.top + r.bottom) / 2 - box.top);
        const ys = [at.y, ...town];
        const lo = Math.min(...ys), hi = Math.max(...ys);
        let dy: number;
        if (lo >= room.top && hi <= room.bottom) return;
        if (hi - lo <= room.bottom - room.top) dy = lo < room.top ? room.top - lo : room.bottom - hi;
        else if (at.y >= room.top && at.y <= room.bottom) return;
        else dy = room.y - at.y;
        this.mapCenter = panCenter(this.mapCenter, this.mapZoom, 0, Math.round(dy));
        this.drawMapTiles(container);
        this.drawMapMarkers(container, this.mapPlaces());
    },

    /**
     * The room of a sheet's point (px from the map's top, see panMapAboveSheet): `top`–`bottom` below the corner and
     * above the sheet, `y` where a point outside it moves to.
     */
    mapSheetRoom(container: HTMLElement, height: number): { top: number; bottom: number; y: number } {
        const box = container.getBoundingClientRect();
        const rectOf = (el: Element | null): DOMRect | null => {
            const r = el instanceof HTMLElement && !el.hidden ? el.getBoundingClientRect() : null;
            return r && r.width > 0 && r.height > 0 ? r : null;
        };
        const corner = rectOf(container.querySelector('.map-topleft'));
        const top = corner ? corner.bottom - box.top + SHEET_POINT_CLEAR : SHEET_POINT_CLEAR;
        const sheet = rectOf(document.querySelector('.map-popup.map-popup--sheet'));
        const bottom = sheet ? sheet.top - box.top - SHEET_POINT_CLEAR : height - SHEET_POINT_CLEAR;
        let y = Math.max(height * 0.18, top);
        // A tall sheet: the middle of the room; no room at all: just below the corner.
        if (y > bottom) y = Math.max(top, (top + bottom) / 2);
        return { top, bottom, y };
    },

    /**
     * Open the map on one place (T17, a place in the life timeline): centred
     * at town level, its panel of people open. A place the current scope does
     * not cover switches the map to the whole tree.
     */
    showPlaceOnMap(key: string): void {
        key = this.mapPointKeyOf(key);
        const geo = DataManager.getData().places?.[key];
        if (!geo) return;
        if (!this.mapPlaces().some(p => p.key === key)) this.rememberMapScope('tree');
        // Hidden by the kinds switched off: the place's own kinds come on too.
        if (!this.mapPlaces().some(p => p.key === key)) {
            const usage = collectPlaces(DataManager.getData()).get(key);
            const on = new Set(this.mapKinds());
            for (const kinds of usage?.kinds.values() ?? []) kinds.forEach(k => on.add(k));
            SettingsManager.setMapKinds([...on]);
        }
        this.mapCenter = { lat: geo.lat, lon: geo.lon };
        this.mapZoom = 11;
        this.closeMapPopup();
        TreeRenderer.presetViewMode('map');
        void TreeRenderer.renderAsync().then(() => this.showMapPlace(key));
    },

    /** Delegated clicks for map content that is re-rendered as HTML strings.
     *  Place keys are user data — they must never be spliced into inline JS. */
    bindMapClicks(container: HTMLElement): void {
        const markers = container.querySelector('.map-markers') as HTMLElement | null;
        markers?.addEventListener('click', (e: Event) => {
            const house = (e.target as HTMLElement).closest<HTMLElement>('.map-house-pt');
            if (house?.dataset.house) { this.showMapHouse(house.dataset.house); return; }
            const btn = (e.target as HTMLElement).closest('.map-marker, .map-path-house') as HTMLElement | null;
            if (btn?.dataset.key !== undefined) this.showMapPlace(btn.dataset.key);
        });
        const popup = container.querySelector('.map-popup') as HTMLElement | null;
        popup?.addEventListener('click', (e: Event) => {
            const target = e.target as HTMLElement;
            if (target.closest('.map-popup-close')) { this.closeMapPopup(); return; }
            // A house bubble (spec 030 §9): "+ N more" of its people; a house's own buttons there and in a town's rows.
            if (openPoint?.startsWith(MAP_HOUSE_BUBBLE) && target.closest('.map-popup-hmore')) {
                townExpanded.add(openPoint);
                this.showMapHouse(openPoint.slice(MAP_HOUSE_BUBBLE.length), { pan: false });
                return;
            }
            if (this.mapHouseBubbleClick(target)) return;
            // "Whole tree" under the selection's people (spec 098 §4): the same place, everybody.
            if (target.closest('.map-popup-whole') && openPoint) {
                const key = openPoint;
                void this.setMapScope('tree', { keepView: true }).then(() => this.showMapPlace(key, { pan: false }));
                return;
            }
            // A name of a shared event's row goes to that person (spec 085 §2f).
            const shareName = target.closest<HTMLElement>('.map-popup-share-name');
            if (shareName?.dataset.personId) { this.focusFromMap(shareName.dataset.personId); return; }
            const person = target.closest('.map-popup-person') as HTMLElement | null;
            if (person?.hasAttribute('aria-expanded')) { this.toggleMapPopupPerson(person); return; }
            if (person?.dataset.personId) { this.focusFromMap(person.dataset.personId); return; }
            const pact = target.closest<HTMLElement>('.map-popup-act');
            if (pact?.dataset.personId) {
                const id = pact.dataset.personId as PersonId;
                if (pact.dataset.pact === 'path') this.setMapPathTarget(id);
                // "Show in tree ›" (spec 145 T19): the family view on the person, as a name outside the rows.
                else if (pact.dataset.pact === 'tree') this.focusFromMap(id);
                else { this.closeMapPopup(); this.showPersonPage(id); }
                return;
            }
            // The person a run works on: the family view, as following goes there (spec 043 §1.2).
            const worked = target.closest('.map-work-person') as HTMLElement | null;
            if (worked?.dataset.personId) {
                this.closeMapPopup();
                if (this.liveFollowView()) this.followToPerson(worked.dataset.personId as PersonId);
                else this.focusFromMap(worked.dataset.personId);
                return;
            }
            const more = target.closest('.map-popup-more') as HTMLElement | null;
            if (more && openPoint) {
                townExpanded.add(more.dataset.group ?? '');
                const point = this.mapPoints().find(p => p.key === openPoint);
                if (point?.type === 'town') this.renderMapTownList(point);
                else this.showMapPlace(openPoint, { pan: false });
                return;
            }
            const fix = target.closest('.map-popup-fix') as HTMLElement | null;
            if (fix) { this.showPlacesManager(fix.dataset.key); return; }
            // "Houses in this town ›" (spec 030 §1): the Houses window on the town.
            const townHouses = target.closest<HTMLElement>('.map-popup-town-houses');
            if (townHouses?.dataset.town) { this.showTownHouses(townHouses.dataset.town); return; }
            const act = target.closest<HTMLElement>('.map-popup-keep, .map-popup-change, .map-popup-checkres, .map-popup-whymore, .map-popup-look');
            const key = act?.dataset.key;
            if (!act || key === undefined) return;
            if (act.classList.contains('map-popup-keep')) this.keepPlaceOnMap(key);
            else if (act.classList.contains('map-popup-change')) this.showPlacesManager(key);
            else if (act.classList.contains('map-popup-whymore')) this.showPlacesManager(key, undefined, undefined, { focus: 'why' });
            else if (act.classList.contains('map-popup-checkres')) void this.queuePlacesFrom(act, [key], true);
            else {
                let keys: string[] = [];
                try { keys = JSON.parse(act.dataset.keys ?? '[]') as string[]; } catch { /* none */ }
                void this.queuePlacesFrom(act, keys, false);
            }
        });
        // A click on the map itself (not a drag) closes the bubble.
        let downAt: { x: number; y: number } | null = null;
        container.addEventListener('pointerdown', (e: PointerEvent) => { downAt = { x: e.clientX, y: e.clientY }; }, true);
        container.addEventListener('click', (e: MouseEvent) => {
            if (!openPoint) return;
            // A button the bubble re-rendered under the click ("+ N more") is
            // no longer in the page: that click was inside the bubble.
            if (!(e.target as Node).isConnected) return;
            if ((e.target as HTMLElement).closest('.map-marker, .map-house-pt, .map-path-house, .map-marker-work, .map-follow-notices, .follow-legend-host, .map-popup, .map-path-picker, .map-scope-pick, .map-empty, .map-lines-legend, .map-lines-chipset, .map-lines-chip, .map-lines-und, .map-time-tip, .map-controls, .map-topleft, .map-status, .map-timebar, .map-tiles-notice, .map-attribution')) return;
            if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) return;
            this.closeMapPopup();
        });
    },

    closeMapPopup(): void {
        openPoint = null;
        pendingBubble = null;
        document.querySelectorAll('#map-container .map-house-pt.is-open, #map-container .map-path-house.is-open').forEach(el => el.classList.remove('is-open'));
        document.getElementById('map-container')?.classList.remove('map-sheet-open');
        document.body.classList.remove('map-sheet-open');
        const popup = document.querySelector('.map-popup') as HTMLElement | null;
        if (popup) {
            popup.style.display = 'none';
            popup.classList.remove('map-work-bubble');
        }
    },

    /**
     * Clicking a person on the map takes the view to them in the family view.
     * A satellite's map selects them instead (spec 079 §2): their places
     * marked, the choice shared; the view switcher leads to the family.
     */
    focusFromMap(personId: string): void {
        this.closeMapPopup();
        if (getWindowRole() === 'satellite') {
            TreeRenderer.setWindowSelected(personId as PersonId);
            window.dispatchEvent(new CustomEvent(PERSON_CHOSEN_EVENT, { detail: { personId } }));
            return;
        }
        TreeRenderer.presetViewMode('family');
        TreeRenderer.setFocus(personId as PersonId);
    },

    /** B165, §8: the Fit button: every place framed under the canvas overlay ("Calculating the map…", past 120 ms). */
    fitMapByUser(): void {
        void canvasBusy(() => this.fitMapToPlaces(true), { label: strings.busy.mapCalc });
    },

    /** Frame every place; `byUser`: the Fit button (following there then stops panning the map). */
    fitMapToPlaces(byUser = false): void {
        const container = document.getElementById('map-container');
        if (!container) return;
        if (byUser) this.noteMapMovedByUser();
        // With the ancestors' path the Fit button frames the path.
        if (this.mapPathOn()) { this.fitMapToPath(); return; }
        const places = this.mapPlaces();
        const frame = this.mapFramePoints(places);
        if (frame.length === 0) return;
        const { width, height } = this.mapViewportSize(container);
        const fit = fitBounds(frame, width, height);
        this.mapCenter = fit.center;
        this.mapZoom = fit.zoom;
        this.drawMapTiles(container);
        this.drawMapMarkers(container, places);
    },

    /** The + / − buttons: a whole level, gliding (spec 145 T16; reduced motion: a jump). */
    zoomMap(delta: number): void {
        const container = document.getElementById('map-container');
        if (!container || !this.mapCenter) return;
        this.noteMapMovedByUser();
        const { width, height } = this.mapViewportSize(container);
        this.closeMapPopup();
        this.mapZoomMotion().zoomBy(delta, { x: width / 2, y: height / 2 });
    },

    /** The Map tab's smooth zoom, made once (it outlives a rebuilt canvas: it finds the map by id). */
    mapZoomMotion(): MapZoomMotion {
        if (mapMotion?.ui === this) return mapMotion.motion;
        mapMotion?.motion.stop();
        const container = (): HTMLElement | null => {
            const c = document.getElementById('map-container');
            return c?.querySelector('.map-canvas') ? c : null;
        };
        const motion = new MapZoomMotion({
            view: () => (this.mapCenter && container() ? { center: this.mapCenter, zoom: this.mapZoom } : null),
            setView: v => {
                this.mapCenter = v.center;
                this.mapZoom = v.zoom;
            },
            size: () => {
                const c = container();
                return c ? this.mapViewportSize(c) : { width: 800, height: 600 };
            },
            draw: () => {
                const c = container();
                if (!c) return;
                this.drawMapTiles(c);
                this.drawMapMarkers(c, this.mapPlaces());
            },
            limits: () => ({ min: MIN_ZOOM, max: MAX_ZOOM }),
        });
        mapMotion = { ui: this, motion };
        return motion;
    },

    /**
     * Drag to pan, pinch (or wheel, or a double click) to zoom — what everyone
     * expects from a map. The zoom glides and follows a touchpad or the fingers
     * smoothly (MapZoomMotion, spec 145 T16).
     */
    bindMapGestures(container: HTMLElement): void {
        // Active pointers by id. One = drag/pan; two = pinch zoom. Tracking them
        // ourselves (rather than a single-pointer flag) lets a second finger land
        // mid-drag without the map lurching.
        const pointers = new Map<number, { x: number; y: number }>();
        const motion = (): MapZoomMotion => this.mapZoomMotion();
        let dragging = false;
        let lastX = 0;
        let lastY = 0;
        let pinching = false;
        // Where a drag started: past a few px it moves the map by hand (following there pauses its panning).
        let dragFrom: { x: number; y: number } | null = null;
        // Not on the map's own things (markers, bubbles, bars): those take their own clicks and wheels.
        const OWN = '.map-marker, .map-house-pt, .map-path-house, .map-marker-work, .map-follow-notices, .follow-legend-host, .map-popup, .map-path-picker, .map-scope-pick, .map-empty, .map-lines-legend, .map-lines-chipset, .map-lines-chip, .map-lines-und, .map-time-tip, .map-controls, .map-topleft, .map-status, .map-timebar, .map-tiles-notice';

        const spread = (): number => {
            const [a, b] = [...pointers.values()];
            return Math.hypot(a.x - b.x, a.y - b.y);
        };
        const mid = (): { x: number; y: number } => {
            const [a, b] = [...pointers.values()];
            const rect = container.getBoundingClientRect();
            return { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top };
        };

        container.addEventListener('pointerdown', (e: PointerEvent) => {
            if ((e.target as HTMLElement).closest(OWN)) return;
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (pointers.size === 1) dragFrom = { x: e.clientX, y: e.clientY };
            try { container.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
            if (pointers.size === 1) {
                dragging = true;
                lastX = e.clientX;
                lastY = e.clientY;
                container.classList.add('map-dragging');
            } else if (pointers.size === 2) {
                // Second finger down: stop panning and start a pinch. Panning is
                // paused so the frame the finger lands does not also pan-jump.
                dragging = false;
                pinching = true;
                motion().pinchStart(mid(), spread());
                container.classList.remove('map-dragging');
                this.closeMapPopup();
            }
        });
        container.addEventListener('pointermove', (e: PointerEvent) => {
            if (!pointers.has(e.pointerId)) return;
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

            if (pinching && pointers.size >= 2 && this.mapCenter) {
                this.noteMapMovedByUser();
                motion().pinchMove(mid(), spread());
                return;
            }

            if (dragging && this.mapCenter) {
                if (dragFrom && Math.hypot(e.clientX - dragFrom.x, e.clientY - dragFrom.y) > 4) {
                    dragFrom = null;
                    this.noteMapMovedByUser();
                }
                motion().pan(e.clientX - lastX, e.clientY - lastY);
                lastX = e.clientX;
                lastY = e.clientY;
            }
        });
        const endPointer = (e: PointerEvent): void => {
            if (!pointers.has(e.pointerId)) return;
            pointers.delete(e.pointerId);
            try { container.releasePointerCapture(e.pointerId); } catch { /* already released */ }
            if (pointers.size < 2) pinching = false;
            if (pointers.size === 1) {
                // Back to one finger: resume panning from where it rests, so
                // lifting one pinch finger does not snap the map.
                const [p] = [...pointers.values()];
                dragging = true;
                lastX = p.x;
                lastY = p.y;
                container.classList.add('map-dragging');
            } else if (pointers.size === 0) {
                dragging = false;
                container.classList.remove('map-dragging');
                // All fingers up: a pinch settles on a whole level.
                motion().pinchEnd();
            }
        };
        container.addEventListener('pointerup', endPointer);
        container.addEventListener('pointercancel', endPointer);

        container.addEventListener('wheel', (e: WheelEvent) => {
            if (!this.mapCenter) return;
            // The choice of a person scrolls its own list.
            if ((e.target as HTMLElement).closest('.map-path-picker, .map-scope-pick, .map-lines-legend, .map-lines-und, .map-time-tip')) return;
            e.preventDefault();
            this.noteMapMovedByUser();
            this.closeMapPopup();
            const rect = container.getBoundingClientRect();
            motion().wheel(e, { x: e.clientX - rect.left, y: e.clientY - rect.top });
        }, { passive: false });

        // A double click (a double tap) on the map: one level in around it; with Shift, out.
        container.addEventListener('dblclick', (e: MouseEvent) => {
            if (!this.mapCenter || (e.target as HTMLElement).closest(OWN)) return;
            e.preventDefault();
            this.noteMapMovedByUser();
            this.closeMapPopup();
            const rect = container.getBoundingClientRect();
            motion().zoomBy(e.shiftKey ? -1 : 1, { x: e.clientX - rect.left, y: e.clientY - rect.top });
        });
    },

    // ==================== GEOCODING (opt-in, place names only) ====================

    /**
     * Ask before the first lookup ever. This is the only feature that sends
     * anything out of the app, so the question is explicit about what leaves
     * (place names), where it goes, and that it happens once.
     */
    async confirmGeocoding(count: number): Promise<boolean> {
        if (SettingsManager.isGeocodingAllowed()) return true;
        // What the map does not find goes on to the research, if the tree has one, else to a person (§6).
        const ok = await this.showConfirm(
            strings.map.consentBody(count, this.placesResearchContext().access !== 'none'),
            strings.map.consentTitle,
            { ok: strings.map.consentConfirm },
        );
        if (ok) SettingsManager.setGeocodingAllowed(true);
        return ok;
    },

    async startGeocoding(): Promise<void> {
        // View mode (spec 153 §6): no looking up of locations.
        if (!guardEdit('edit')) return;
        // Not the places the map did not find (D2): those are a person's or the research's step now.
        const missing = mapPlacesToFind(this.mapMissingPlaces(), DataManager.getData().placesMissed);
        if (missing.length === 0 || this.mapGeocoding) return;
        if (!await this.confirmGeocoding(missing.length)) return;
        if (this.mapGeocoding) return;   // second click raced the consent dialog

        // The run takes ~1.1 s per place — minutes on a big tree. The answers
        // belong to the tree that asked, not to whatever is open when they land.
        const treeId = DataManager.getCurrentTreeId();

        const controller = new AbortController();
        this.mapGeocodeAbort = controller;
        if (treeId) geocodeFailed.delete(treeId);
        let failure: GeocodeFailure | null = null;
        this.mapGeocoding = { done: 0, total: missing.length, place: missing[0].usage.display };
        this.renderMapStatus(this.mapPlaces());

        // Ask for the spelling the family uses most — that is the one most
        // likely to be a real place name rather than a typo. The registry key
        // is carried alongside, so the answer lands on the right entry however
        // the name is spelled.
        const names = missing.map(m => m.usage.display);
        const keyOfName = new Map(missing.map(m => [m.usage.display, m.key]));
        const data = DataManager.getData();

        const results = await geocodePlaces(names, {
            signal: controller.signal,
            // A place with a house the geocoder does not know is looked up by its town (§4).
            townFallback: { centroid: placesCentroid(data.places), known: knownStreets(data) },
            // Of several towns of a place's name, the one nearest the tree's other places (A6.5.1).
            treePlaces: data.places,
            onFailure: kind => { failure = kind; },
            onProgress: (done, total) => {
                this.mapGeocoding = { done, total, place: names[Math.min(done, total - 1)] };
                this.renderMapStatus(this.mapPlaces());
            },
        });

        this.mapGeocoding = null;
        this.mapGeocodeAbort = null;

        if (DataManager.getCurrentTreeId() !== treeId) return;   // tree switched mid-run

        const found = new Map<string, PlaceGeo>();
        for (const [name, geo] of results) {
            const key = keyOfName.get(name);
            // Taken by the app from the geocoder (spec 034), dated.
            if (key && geo) found.set(key, stampedGeo(geo, 'map'));
        }
        if (found.size > 0) DataManager.setPlaceGeos(found);
        // What the map did not find is kept in the tree (D2, no undo): "Not found by the map" after a reload too.
        // A place found later leaves the record by itself (setPlaceGeos).
        const tried = new Map<string, string[]>();
        for (const [name, geo] of results) {
            const key = keyOfName.get(name);
            if (key && !geo) tried.set(key, [name]);
        }
        if (tried.size > 0) DataManager.markPlacesMissed(tried.keys(), new Date().toISOString().slice(0, 10), tried);

        if (failure) {
            // The places from the failure on are neither found nor "not found": the bar says why, with Try again.
            if (treeId) geocodeFailed.set(treeId, failure);
            this.mapCenter = null;
            TreeRenderer.render();
            return;
        }

        const notFound = results.size - found.size;
        const byTown = [...found.values()].filter(g => g.byTown).length;
        // Of several towns of a name the map took one by itself, or it did not find a place (§6): both are a person's
        // to decide, "Review ›" opens Places on them. Else Places as it is.
        const multi = [...found.values()].filter(g => (g.townChoices ?? 0) > 1).length;
        const decide = notFound > 0 || multi > 0;
        this.showToast(strings.map.geocodeDone(found.size, byTown, notFound, multi), decide ? 10000 : 6000, {
            action: decide
                ? { label: strings.map.geocodeCheck, run: () => this.showPlacesManager(undefined, undefined, undefined, { filter: 'decide' }) }
                : { label: strings.map.managePlaces, run: () => this.showPlacesManager() },
        });

        this.mapCenter = null;  // reframe now that there is more to show
        TreeRenderer.render();
    },

    cancelGeocoding(): void {
        this.mapGeocodeAbort?.abort();
        this.mapGeocodeAbort = null;
        this.mapGeocoding = null;
        TreeRenderer.render();
    },
});

