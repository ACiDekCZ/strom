/**
 * The ancestors' path to one person in Migration over time (spec 054 §1–§3):
 * choosing the person (the entry "Path to a person…" in the column of the
 * map's controls, the chip that replaces the scope), drawing the path in the colours of the grandparent
 * (quarter) or great-grandparent (eighth) lines, the target and its states,
 * and the timebar's range yearFrom → yearTo with one framing of the path.
 *
 * The data comes from src/map-lines.ts (pure model), the colours from
 * src/map-line-colors.ts. Without a chosen person nothing here runs and the
 * map draws Migration over time as before (src/ui/map-ui.ts).
 *
 * The playback (§3): the range plays in 24 s by pathPlaySchedule (playMapPath),
 * the marks above the slider jump to a line's earliest ancestor or the target
 * (renderMapTimeMarks), the line under the slider says what came onto the map
 * (renderMapTimeCaption, also the slider's aria-valuetext), and the map stays
 * where it was framed, except one move to the target at the end when nobody
 * moved it (panMapToPathEnd).
 *
 * The legend and the path's part of a place's bubble live in
 * map-lines-legend-ui.ts (it reads mapPathFocusClass, mapPathDrawnLines;
 * refreshMapPath redraws the marks, the caption and the legend after a change
 * of mode or colours). Left for a later part: the person page's entry
 * (setMapPathTarget).
 */

import { DataManager } from '../data.js';
import { TreeRenderer } from '../renderer.js';
import { strings } from '../strings.js';
import { selectionIds } from './view-selection-ui.js';
import { PersonId, PlaceGeo } from '../types.js';
import { groupTownPoints } from '../places.js';
import { treePlaces, treeStreets } from '../tree-held.js';
import { MQ_MOBILE, MQ_PHONE_LANDSCAPE } from '../breakpoints.js';
import { fitBounds, pointInViewport, project, unproject } from '../map.js';
import { shownName } from '../person-name.js';
import { PathPersonPicker } from '../person-picker.js';
import {
    buildPathModel, branchClass, filterPathModel, hasAncestorOnMap, pathFoldHouses, pathHouseGenerations, pathLastAdded, pathPlaySchedule, pathPoints,
    pathSegments, pointClassOf, PATH_HOUSE_KEY, type LineClass, type PathAncestor, type PathHouse, type PathLocate, type PathModel,
} from '../map-lines.js';
import { ancestorHouses, houseLabel, houseTitle, type AncestorHouse, type TreeHouse } from '../houses.js';
import { HOUSE_TOWN_GAP_PX, mapHouseLocation } from '../map-houses.js';
import { housePointLabel } from '../house-map.js';
import { MAP_HOUSE_BUBBLE, mapHouseReadCount, treeHousesNow } from './map-houses-ui.js';
import { LINE_FOCUS_DIM, lineStyle, lineSwatch, pathFades, pointFill, pointSize, lineColorVar } from '../map-line-colors.js';
import {
    mapRodColorOf, mapRodCss, mapRodLineStyle, mapRodOf, mapRodPointFill, mapRodPointHas, mapRodVar, mapRods, type MapRods,
} from '../map-rod-colors.js';
import type { RodId } from '../lineage.js';
import { SettingsManager, type MapPathUnit } from '../settings.js';
import { uiModule } from './module.js';
import { declutterMapLabels, MAP_DIM, type MapScope } from './map-ui.js';

/** The legend's width (drawn by the legend part): 300, from 1280 px 320 — the framing keeps clear of it. */
export const LEGEND_WIDTH = { base: 300, wide: 320, wideFrom: 1280 } as const;

/**
 * What opens the choice of a person: the entry in the column of the map's
 * controls (a phone: beside Kinds), the chip of the path, the caption's
 * "Choose another person" above the time bar.
 */
export type MapPathAnchor = 'entry' | 'chip' | 'bar';

/** The entry of the path shown now (the column's button, or a phone's beside Kinds), null when none shows. */
function visibleMapPathEntry(): HTMLElement | null {
    const all = document.querySelectorAll<HTMLElement>('#map-container .map-path-entry, #map-container .map-path-entry-btn');
    return Array.from(all).find(el => !el.hidden && el.getClientRects().length > 0) ?? null;
}

/** Map point lookups of the whole tree (every kind), rebuilt when the tree or its places change. */
let locateCache: { rev: number; data: object; places: object | undefined; locate: PathLocate; display: Map<string, string> } | null = null;
/** Whether the tree has an ancestor on the map (the entry shows), for the same tree state as locateCache. */
let availableCache: { locate: PathLocate; on: boolean } | null = null;
/**
 * Path models by person and by places or houses (`p|<id>`, `h|<id>`), for the same tree state as locateCache;
 * the models by houses also for the same houses' locations (houseSig).
 */
let modelCache = new Map<string, PathModel>();
/** The models within the selection's people (the map's scope Selection), for that set of people. */
let selModelCache: { ids: ReadonlySet<PersonId>; models: Map<string, PathModel> } | null = null;
/** What the models by houses were worked out for: the tree, the research's results and list, the bridge. */
let houseSig = '';
/** The house of every person on the path (R5), for the tree's houses now. */
let houseIndexCache: { houses: readonly TreeHouse[]; index: Map<PersonId, AncestorHouse> } | null = null;
/** The path with the houses near their town folded into it (R6), for one model and zoom. */
let foldCache: { model: PathModel; zoom: number; drawn: PathModel } | null = null;
/** The open picker, its host and what opened it. */
let picker: { ui: PathPersonPicker; host: HTMLElement; anchor: MapPathAnchor } | null = null;
let pickerOutsideBound = false;
/** The family lines of a path model and their colours (the legend's "All"). */
let rodsCache = new WeakMap<PathModel, MapRods>();
/** The shown path without its hidden family lines, for the same whole model, hidden set and colours. */
let filterCache: { model: PathModel; hidden: ReadonlySet<string>; mode: string; filtered: PathModel } | null = null;
/** The page's variables of the family lines' colours, added once. */
function ensureRodCss(): void {
    if (document.getElementById('map-rod-colors')) return;
    const style = document.createElement('style');
    style.id = 'map-rod-colors';
    style.textContent = mapRodCss();
    document.head.appendChild(style);
}
/** What the last draw showed: lines kept (at most 400) of all lines at that year. */
let lastDrawn = { shown: 0, total: 0 };
/**
 * The view the path was framed at: while the map stands there (nobody moved
 * or zoomed it), the end of the playback may move it once to the target.
 */
let framed: { target: PersonId; lat: number; lon: number; zoom: number; panned: boolean } | null = null;

/** A stable side of a line's bow from its route (alternating looks random but never jumps between years). */
function bowSide(key: string): 1 | -1 {
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
    return h & 1 ? 1 : -1;
}

/** A quadratic bow between two screen points: control point 12 % of the length off the middle, perpendicular. */
function bow(a: { x: number; y: number }, b: { x: number; y: number }, side: 1 | -1): { d: string; mx: number; my: number; len: number } {
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y;
    const cx = mx - dy * 0.12 * side, cy = my + dx * 0.12 * side;
    const f = (n: number): string => n.toFixed(1);
    return {
        d: `M${f(a.x)} ${f(a.y)} Q${f(cx)} ${f(cy)} ${f(b.x)} ${f(b.y)}`,
        mx: (a.x + 2 * cx + b.x) / 4,
        my: (a.y + 2 * cy + b.y) / 4,
        len: Math.hypot(dx, dy),
    };
}

export const mapPathMethods = uiModule({
    /** The path is shown: the time mode on and a chosen person still in the tree. */
    mapPathOn(): boolean {
        if (!this.mapTimeOn || !this.mapPathTarget) return false;
        const p = DataManager.getPerson(this.mapPathTarget);
        return !!p && !p.isPlaceholder && !this.mapPathOutside();
    },

    /**
     * The path's person is outside the selection with the scope Selection
     * (spec 098 §4): the chip stays, dimmed, the path is not drawn.
     */
    mapPathOutside(): boolean {
        if (!this.mapTimeOn || !this.mapPathTarget || this.mapScope !== 'sel') return false;
        const ids = selectionIds();
        return !!ids && !ids.has(this.mapPathTarget);
    },

    /**
     * The scope the map applies: with the path the whole tree (the chosen
     * scope is kept for later), except the scope Selection, which the path
     * keeps to.
     */
    mapEffectiveScope(): MapScope {
        if (this.mapScope === 'sel') return 'sel';
        return this.mapPathOn() ? 'tree' : this.mapScope;
    },

    /** Place key → the map point it is drawn at (a town gathers its houses), over the whole tree and every kind. */
    mapPathLocate(): { locate: PathLocate; display: Map<string, string> } {
        const data = DataManager.getData();
        const rev = DataManager.getRevision();
        if (locateCache && locateCache.rev === rev && locateCache.data === data && locateCache.places === data.places) {
            return locateCache;
        }
        const spellings = this.mapSpellings(treePlaces(), treeStreets());
        const mapped = spellings.places.filter(p => p.geo).map(p => ({ key: p.key, usage: p.usage, geo: p.geo! }));
        const pointOf = new Map<string, { key: string; geo: PlaceGeo }>();
        const display = new Map<string, string>();
        for (const p of groupTownPoints(mapped, treeStreets())) {
            const info = this.mapMarkerInfo(p);
            display.set(info.key, info.display);
            for (const key of p.type === 'town' ? p.placeKeys : [p.key]) pointOf.set(key, { key: info.key, geo: info.geo });
        }
        const locate: PathLocate = key => pointOf.get(spellings.keyOf.get(key) ?? key) ?? null;
        locateCache = { rev, data, places: data.places, locate, display };
        modelCache = new Map();
        selModelCache = null;
        return locateCache;
    },

    /** The tree has somebody with an ancestor on the map: the path can be offered (cached for the tree's state). */
    mapPathAvailable(): boolean {
        const { locate } = this.mapPathLocate();
        if (availableCache?.locate !== locate) availableCache = { locate, on: hasAncestorOnMap(DataManager.getData(), locate) };
        return availableCache.on;
    },

    /** The path model of a person by places or by the ancestors' houses (cached for the tree's state). */
    mapPathModelOf(id: PersonId, unit: MapPathUnit = 'places'): PathModel {
        const { locate } = this.mapPathLocate();
        const byHouses = unit === 'houses';
        if (byHouses) {
            this.houseStatesSync();
            const b = this.houseResearchBridge();
            const sig = [DataManager.getRevision(), mapHouseReadCount(), b?.base ?? '', b ? this.houseStatesRev() : ''].join('|');
            if (sig !== houseSig) {
                houseSig = sig;
                for (const m of [modelCache, selModelCache?.models]) {
                    if (m) for (const k of [...m.keys()]) if (k.startsWith('h|')) m.delete(k);
                }
            }
        }
        // The scope Selection keeps the path to the selection's people (spec 098 §4).
        const persons = this.mapScope === 'sel' ? selectionIds() : null;
        let cache = modelCache;
        if (persons) {
            if (selModelCache?.ids !== persons) selModelCache = { ids: persons, models: new Map() };
            cache = selModelCache.models;
        }
        const key = `${byHouses ? 'h' : 'p'}|${id}`;
        let model = cache.get(key);
        if (!model) {
            model = buildPathModel(DataManager.getData(), id, {
                locate, ...(persons ? { persons } : {}), ...(byHouses ? { houseOf: this.mapPathHouseOf(locate) } : {}),
            });
            cache.set(key, model);
        }
        return model;
    },

    /** The house of each person on the path by houses (R5): its location as known now (the person's or the research's read). */
    mapPathHouseOf(locate: PathLocate): (personId: PersonId) => PathHouse | null {
        const { houses } = treeHousesNow();
        if (houseIndexCache?.houses !== houses) houseIndexCache = { houses, index: ancestorHouses(houses) };
        const index = houseIndexCache.index;
        const user = DataManager.getData().houses;
        return personId => {
            const ah = index.get(personId);
            if (!ah) return null;
            const h = ah.house;
            const at = mapHouseLocation(h, user, this.mapHouseResearchRead(h));
            const town = locate(h.townKey);
            return {
                houseId: h.id, label: h.text, townPointKey: town?.key ?? null, townGeo: town?.geo ?? null,
                geo: at ? { lat: at.lat, lon: at.lon } : null,
                ...(ah.year !== undefined ? { year: ah.year } : {}),
            };
        };
    },

    /** The path by places or by houses (the chip's Places · Houses, remembered on this device). */
    mapPathUnit(): MapPathUnit {
        return SettingsManager.getMapPathUnit();
    },

    /** Some ancestor of the shown path has a house: the chip offers Places · Houses. */
    mapPathHasHouses(): boolean {
        if (!this.mapPathOn() || treeHousesNow().houses.length === 0) return false;
        return this.mapPathModelOf(this.mapPathTarget!, 'houses').ancestors.some(a => a.houseId);
    },

    /** Distinct ancestors of a person on the map in a house (the picker's "· 19 in houses"), 0 in a tree without houses. */
    mapPathInHouses(id: PersonId): number {
        if (treeHousesNow().houses.length === 0) return 0;
        return new Set(this.mapPathModelOf(id, 'houses').onMap.filter(a => a.houseId).map(a => a.personId)).size;
    },

    /**
     * Places · Houses (spec 145 T19 §3): the path redrawn on the ancestors' houses or their towns; the map stays
     * where it is (no new framing), the pinned line stays. A bar at the path's end stays at the end.
     */
    setMapPathUnit(unit: MapPathUnit): void {
        if (unit === this.mapPathUnit()) return;
        const before = this.mapPathFullModel();
        const atEnd = !!before && before.yearTo !== null && this.mapTimeYear >= before.yearTo;
        SettingsManager.setMapPathUnit(unit);
        this.closeMapPopup();
        const after = this.mapPathFullModel();
        if (atEnd && after?.yearTo !== null && after?.yearTo !== undefined) this.mapTimeYear = after.yearTo;
        this.refreshMapPath();
    },

    /** The houses of the shown path's people (by houses), for the research's locations. */
    mapPathHouses(model: PathModel): TreeHouse[] {
        const ids = new Set<string>();
        for (const a of model.ancestors) if (a.houseId) ids.add(a.houseId);
        if (model.target.houseId) ids.add(model.target.houseId);
        const { byId } = treeHousesNow();
        return [...ids].map(id => byId.get(id)).filter((h): h is TreeHouse => !!h);
    },

    /** The shown path's whole model (every family line, also those hidden), null without one. */
    mapPathFullModel(): PathModel | null {
        return this.mapPathOn() ? this.mapPathModelOf(this.mapPathTarget!, this.mapPathUnit()) : null;
    },

    /**
     * The shown path as drawn, played and asked in a bubble: without the
     * family lines the legend hides (spec 145 T19 §6, filterPathModel; the
     * trunk stays). Null without the path.
     */
    mapPathModel(): PathModel | null {
        const model = this.mapPathFullModel();
        const hidden = this.mapLineHidden;
        if (!model || hidden.size === 0 || !this.mapLineColors) return model;
        const rods = this.mapPathRods();
        const mode = rods ? 'rod' : this.mapLineMode;
        if (filterCache?.model === model && filterCache.hidden === hidden && filterCache.mode === mode) return filterCache.filtered;
        const filtered = filterPathModel(model, a => !hidden.has(this.mapLineKeyOf(a, rods)));
        filterCache = { model, hidden, mode, filtered };
        return filtered;
    },

    /** The legend's key of an ancestor's line (mapLineHidden): its family line (or `none`), else its quarter or eighth. */
    mapLineKeyOf(a: Pick<PathAncestor, 'personId' | 'quarter' | 'eighth'>, rods: MapRods | null): string {
        if (rods) return mapRodOf(rods, a.personId) ?? 'none';
        return this.mapLineMode === 'eighth' ? `e${a.eighth}` : `q${a.quarter}`;
    },

    /**
     * The shown path as drawn at the zoom now: by houses, a house nearer its town's point than HOUSE_TOWN_GAP_PX
     * stands in the town's point (R6), with its records and lines. Null without the path.
     */
    mapPathDrawnModel(): PathModel | null {
        const model = this.mapPathModel();
        if (!model?.houseTowns?.size) return model;
        const zoom = this.mapZoom;
        if (foldCache?.model === model && foldCache.zoom === zoom) return foldCache.drawn;
        const folded = new Set<string>();
        for (const [key, town] of model.houseTowns) {
            const g = model.points.get(key);
            if (!g) continue;
            const a = project(g, zoom), b = project(town.geo, zoom);
            if (Math.hypot(a.x - b.x, a.y - b.y) < HOUSE_TOWN_GAP_PX) folded.add(key);
        }
        const drawn = pathFoldHouses(model, folded);
        foldCache = { model, zoom, drawn };
        return drawn;
    },

    /** A point of the path as said in the caption and the bubble: a town, a house ("Bělokamen čp. 16"). */
    mapPathPointName(key: string): string {
        if (key.startsWith(PATH_HOUSE_KEY)) {
            const h = this.mapTreeHouse(key.slice(PATH_HOUSE_KEY.length));
            return h ? houseTitle(h) : '';
        }
        return this.mapPathLocate().display.get(key) ?? '';
    },

    /** Distinct ancestors of a person on the map (the picker's rows). */
    mapPathCount(id: PersonId): number {
        return this.mapPathModelOf(id).onMapCount;
    },

    /**
     * The timebar's range: with the path yearFrom → yearTo (null without an
     * ancestor on the map; hidden lines do not change it), else the dated places of the scope.
     */
    mapTimeBounds(): { min: number; max: number } | null {
        const model = this.mapPathFullModel();
        if (model) return model.yearFrom !== null && model.yearTo !== null ? { min: model.yearFrom, max: model.yearTo } : null;
        const h = this.mapTimeHarvest();
        return h.minYear !== null && h.maxYear !== null ? { min: h.minYear, max: h.maxYear } : null;
    },

    /** The class the legend highlights (a hovered row, else a pinned line), null for none. */
    mapPathFocusClass(): LineClass | null {
        const i = this.mapLineHover ?? this.mapLineFocus;
        return i === null ? null : branchClass(this.mapLineMode, i);
    },

    /** The path coloured by every family line (the legend's "All", remembered on this device), with the colours on. */
    mapRodsOn(): boolean {
        return this.mapLineColors && SettingsManager.getMapLineRods();
    },

    /** The family lines of the shown path and their colours, null unless the path is coloured by them. */
    mapPathRods(): MapRods | null {
        const model = this.mapPathFullModel();
        if (!model || !this.mapRodsOn()) return null;
        let rods = rodsCache.get(model);
        if (!rods) {
            rods = mapRods(model, DataManager.getLineageIndex());
            rodsCache.set(model, rods);
        }
        ensureRodCss();
        return rods;
    },

    /** The family line the legend highlights (a hovered row, else a pinned one), null for none. */
    mapPathFocusRod(): RodId | null {
        const rods = this.mapPathRods();
        const i = this.mapLineHover ?? this.mapLineFocus;
        return rods && i !== null ? rods.rows[i]?.id ?? null : null;
    },

    /** Lines of the last draw: kept (≤ 400) and all at that year (the legend's "400 of 1,250 lines shown"). */
    mapPathDrawnLines(): { shown: number; total: number } {
        return { ...lastDrawn };
    },

    // ------------------------------------------------------------ choosing

    /** The chosen person's name as shown. */
    mapPathName(): string {
        const p = this.mapPathTarget ? DataManager.getPerson(this.mapPathTarget) : undefined;
        return p ? shownName(p) : '';
    },

    mapPathPickerOpen(): boolean {
        return !!picker;
    },

    /** Open the choice of a person: under the entry or the chip, above the time bar; a sheet on a phone or a touch screen. */
    openMapPathPicker(anchor: MapPathAnchor): void {
        const container = document.getElementById('map-container');
        if (!container) return;
        if (picker) {
            const same = picker.anchor === anchor;
            this.closeMapPathPicker(false);
            if (same) return;
        }
        this.closeMapPopup();
        this.closeMapLinesSheets();
        const host = document.createElement('div');
        host.className = 'map-path-picker';
        host.setAttribute('role', 'dialog');
        host.setAttribute('aria-label', strings.map.pathPickTitle);
        const sheet = window.matchMedia(`${MQ_MOBILE}, (pointer: coarse)`).matches;
        host.classList.toggle('map-path-picker--sheet', sheet);
        host.classList.toggle('map-path-picker--land', sheet && window.matchMedia(MQ_PHONE_LANDSCAPE).matches);
        container.appendChild(host);
        if (sheet) {
            const grip = document.createElement('span');
            grip.className = 'map-path-picker-grip';
            grip.setAttribute('aria-hidden', 'true');
            host.appendChild(grip);
        }
        const inner = document.createElement('div');
        inner.className = 'map-path-picker-inner';
        host.appendChild(inner);
        const ui = new PathPersonPicker({
            mode: 'path',
            container: inner,
            recentId: TreeRenderer.getFocusPersonId(),
            ...(this.mapScope === 'sel' ? { persons: this.mapScopeSelectionPersons() } : {}),
            selectedId: this.mapPathOn() ? this.mapPathTarget : null,
            onMapCount: id => this.mapPathCount(id),
            inHouses: id => this.mapPathInHouses(id),
            onSelect: id => this.setMapPathTarget(id),
            onClose: () => this.closeMapPathPicker(true),
        });
        picker = { ui, host, anchor };
        if (!sheet) this.positionMapPathPicker();
        this.syncMapPathOpeners();
        if (!window.matchMedia('(pointer: coarse)').matches) ui.focusInput();
        if (!pickerOutsideBound) {
            pickerOutsideBound = true;
            document.addEventListener('pointerdown', (e: PointerEvent) => {
                if (!picker) return;
                const t = e.target as Element | null;
                if (t?.closest?.('.map-path-picker, .map-path-entry, .map-path-entry-btn, .map-path-chip-open, .map-time-caption-other')) return;
                this.closeMapPathPicker(false);
            }, true);
        }
    },

    /** The popover beside what opened it: under the entry (right edges together) or the chip, or above the time bar; within the map. */
    positionMapPathPicker(): void {
        const container = document.getElementById('map-container');
        if (!picker || !container) return;
        const host = picker.host;
        const box = container.getBoundingClientRect();
        const margin = 12;
        const width = Math.min(390, box.width - 2 * margin);
        host.style.width = `${width}px`;
        if (picker.anchor === 'chip') {
            const chip = container.querySelector('.map-path-chip') as HTMLElement | null;
            const r = chip?.getBoundingClientRect();
            const left = r ? r.left - box.left : margin;
            const top = r ? r.bottom - box.top + 8 : margin;
            host.style.left = `${Math.max(margin, Math.min(left, box.width - width - margin))}px`;
            host.style.top = `${top}px`;
            host.style.maxHeight = `${Math.max(160, Math.min(420, box.height - top - margin))}px`;
            return;
        }
        if (picker.anchor === 'entry') {
            const controls = container.querySelector('.map-controls') as HTMLElement | null;
            const r = visibleMapPathEntry()?.getBoundingClientRect();
            const cr = controls?.getBoundingClientRect();
            const right = cr ? box.right - cr.right : margin;
            const top = r ? r.bottom - box.top + 8 : margin;
            host.style.right = `${Math.max(margin, Math.min(right, box.width - width - margin))}px`;
            host.style.top = `${top}px`;
            host.style.maxHeight = `${Math.max(160, Math.min(420, box.height - top - margin))}px`;
            return;
        }
        const bar = container.querySelector('#map-timebar') as HTMLElement | null;
        const barRect = bar?.getBoundingClientRect();
        const bottom = barRect ? box.bottom - barRect.top + 8 : 80;
        const right = barRect ? box.right - barRect.right : margin;
        host.style.right = `${Math.max(margin, Math.min(right, box.width - width - margin))}px`;
        host.style.bottom = `${bottom}px`;
        host.style.maxHeight = `${Math.max(160, Math.min(420, box.height - bottom - margin))}px`;
    },

    /** Close the choice; `refocus`: back to what opened it. */
    closeMapPathPicker(refocus: boolean): void {
        if (!picker) return;
        const { ui, host, anchor } = picker;
        picker = null;
        ui.destroy();
        host.remove();
        this.syncMapPathOpeners();
        if (refocus) {
            const el = anchor === 'entry' ? visibleMapPathEntry()
                : document.querySelector<HTMLElement>(`#map-container ${anchor === 'chip' ? '.map-path-chip-open' : '.map-time-caption-other'}`);
            el?.focus();
        }
    },

    /** The openers say whether the choice is open. */
    syncMapPathOpeners(): void {
        const open = picker?.anchor;
        document.querySelectorAll('#map-container .map-path-entry, #map-container .map-path-entry-btn').forEach(el => {
            el.setAttribute('aria-expanded', String(open === 'entry'));
            el.classList.toggle('is-open', open === 'entry');
        });
        document.querySelector('#map-container .map-path-chip-open')?.setAttribute('aria-expanded', String(open === 'chip'));
    },

    /**
     * Show the path to a person: the time mode on, the bar at its end (the
     * whole path in full colours, R3), the map framed once around the path
     * and the target. Null clears the path (clearMapPath).
     */
    setMapPathTarget(id: PersonId | null): void {
        if (id === null) { this.clearMapPath(); return; }
        const person = DataManager.getPerson(id);
        if (!person || person.isPlaceholder) return;
        this.closeMapPathPicker(false);
        this.stopMapTimePlay();
        this.closeMapPopup();
        this.mapPathTarget = id;
        this.mapLineFocus = null;
        this.mapLineHidden = new Set();
        this.mapRodOtherOpen = false;
        this.mapTimeOn = true;
        const model = this.mapPathModelOf(id, this.mapPathUnit());
        const year = model.yearTo ?? model.target.year ?? model.yearFrom;
        if (year !== null && year !== undefined) this.mapTimeYear = year;
        this.refreshMapPath();
        this.fitMapToPath();
        (document.querySelector('#map-container .map-path-chip-open') as HTMLElement | null)?.focus();
    },

    /**
     * Open the map in Migration over time with the path to one person (the
     * person page's "◎ Ancestors' path on the map ›"): the view switches,
     * the path is chosen and framed, and on a phone the toast that follows
     * stands at the top under the chips, left of the controls
     * (--map-path-toast-top, --map-path-toast-right).
     */
    openMapPathFor(id: PersonId): Promise<void> {
        TreeRenderer.presetViewMode('map');
        return TreeRenderer.renderAsync().then(() => {
            this.setMapPathTarget(id);
            // A phone's toast: under the chips, clear of the column of the controls on the right.
            const top = document.querySelector('#map-container .map-topleft') as HTMLElement | null;
            const controls = document.querySelector('#map-container .map-controls') as HTMLElement | null;
            const bottom = top ? top.getBoundingClientRect().bottom : 0;
            const left = controls && controls.offsetWidth > 0 ? controls.getBoundingClientRect().left : window.innerWidth;
            const root = document.documentElement.style;
            root.setProperty('--map-path-toast-top', `${Math.round(Math.max(56, bottom + 10))}px`);
            root.setProperty('--map-path-toast-right', `${Math.round(Math.max(8, window.innerWidth - left + 10))}px`);
        });
    },

    /** × on the chip: the path goes, the scope comes back, the year stays (within the scope's range). */
    clearMapPath(): void {
        this.stopMapTimePlay();
        this.closeMapPathPicker(false);
        this.closeMapPopup();
        this.mapPathTarget = null;
        this.mapLineFocus = null;
        this.mapLineHidden = new Set();
        this.mapRodOtherOpen = false;
        this.refreshMapPath();
        visibleMapPathEntry()?.focus();
    },

    /** Redraw what the path changes: the top left, the timebar, the layer and the status bar. */
    refreshMapPath(): void {
        const container = document.getElementById('map-container');
        this.renderMapTimeControls();
        // The Family houses switch and the kinds follow the path and its unit (free only by houses).
        this.renderMapKinds();
        if (!container) return;
        this.drawMapMarkers(container, this.mapPlaces());
        this.renderMapStatus(this.mapPlaces());
    },

    /** The chip in place of the scope (top left): "◎ Path to: Name ▾ │ ×". */
    renderMapPathChip(): void {
        const container = document.getElementById('map-container');
        const chip = container?.querySelector('.map-path-chip') as HTMLElement | null;
        const outside = this.mapPathOutside();
        const on = this.mapPathOn() || outside;
        // The scope steps aside for the path, except Selection: the path keeps to it (spec 098 §4).
        this.renderMapScope();
        if (!chip) return;
        chip.hidden = !on;
        const row = chip.closest<HTMLElement>('.map-path-row');
        if (row) row.hidden = !on;
        chip.classList.toggle('is-outside', outside);
        // Places · Houses only while some ancestor of the path has a house (spec 145 T19 §3).
        const seg = row?.querySelector<HTMLElement>('.map-path-unit');
        if (seg) {
            const houses = on && !outside && this.mapPathHasHouses();
            seg.hidden = !houses;
            const unit = this.mapPathUnit();
            seg.querySelectorAll<HTMLElement>('[data-unit]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.unit === unit)));
        }
        if (!on) return;
        const name = this.mapPathName();
        const strong = chip.querySelector('.map-path-chip-name') as HTMLElement | null;
        if (strong) { strong.textContent = name; strong.title = outside ? `${name} · ${strings.map.outside}` : name; }
        let tag = chip.querySelector<HTMLElement>('.map-path-chip-out');
        if (outside && !tag) {
            tag = document.createElement('span');
            tag.className = 'map-path-chip-out';
            strong?.after(tag);
        }
        if (tag) { tag.textContent = outside ? ` · ${strings.map.outside}` : ''; tag.hidden = !outside; }
    },

    /**
     * Frame the path once: every place of it and the target, clear of the
     * legend on the right (its width + 40), the timebar below (+ 30) and the
     * chip with the kinds above.
     */
    fitMapToPath(): void {
        const container = document.getElementById('map-container');
        const model = this.mapPathModel();
        if (!container || !model) return;
        const geos: PlaceGeo[] = [];
        const keys = new Set(model.onMap.map(a => a.pointKey!));
        if (model.target.pointKey) keys.add(model.target.pointKey);
        for (const key of keys) {
            const g = model.points.get(key);
            if (g) geos.push(g);
        }
        if (geos.length === 0) return;
        const { width, height } = this.mapViewportSize(container);
        const box = container.getBoundingClientRect();
        const phone = window.matchMedia(MQ_MOBILE).matches;
        const legend = !phone && !this.mapLegendCollapsed && model.onMapCount > 0
            ? (window.innerWidth >= LEGEND_WIDTH.wideFrom ? LEGEND_WIDTH.wide : LEGEND_WIDTH.base) + 40 : 0;
        const bar = container.querySelector('#map-timebar') as HTMLElement | null;
        const barRect = bar && !bar.hidden ? bar.getBoundingClientRect() : null;
        const bottom = barRect && barRect.height > 0 ? Math.max(30, box.bottom - barRect.top + 30) : 40;
        const tl = container.querySelector('.map-topleft') as HTMLElement | null;
        const tlRect = tl?.getBoundingClientRect();
        const top = tlRect && tlRect.height > 0 ? Math.max(30, tlRect.bottom - box.top + 20) : 40;
        const left = 30;
        const right = Math.max(legend, 60);
        const w = Math.max(80, width - left - right);
        const h = Math.max(80, height - top - bottom);
        const fit = fitBounds(geos, w, h, 10);
        const zoom = geos.length === 1 ? Math.min(fit.zoom, 10) : fit.zoom;
        // Centre the fit in the free box, not in the whole map.
        const c = project(fit.center, zoom);
        const dx = left + w / 2 - width / 2, dy = top + h / 2 - height / 2;
        this.mapCenter = unproject({ x: c.x - dx, y: c.y - dy }, zoom);
        this.mapZoom = zoom;
        framed = { target: model.targetId, lat: this.mapCenter.lat, lon: this.mapCenter.lon, zoom, panned: false };
        this.closeMapPopup();
        this.drawMapTiles(container);
        this.drawMapMarkers(container, this.mapPlaces());
    },

    // ------------------------------------------------------------ drawing

    /**
     * The path at the slider's year: the lines (bowed, cased, patterned by
     * line, wider when fresh and for the trunk), the eighths' numbers, the
     * ancestors' points (split when several lines meet) and the target.
     */
    drawMapPathLayer(container: HTMLElement): void {
        const markers = container.querySelector('.map-markers') as HTMLElement | null;
        const lines = container.querySelector('.map-lines') as SVGElement | null;
        // By houses: as drawn at this zoom (a house near its town's point stands in it, R6).
        const model = this.mapPathDrawnModel();
        if (!markers || !model || !this.mapCenter) return;
        // The research's locations of the path's houses, one by one; each arriving one redraws the path (no new framing).
        if (model.houseTowns) this.mapPathHousesRead(this.mapPathHouses(model));
        const { width, height } = this.mapViewportSize(container);
        const center = this.mapCenter, zoom = this.mapZoom;
        const at = (geo: PlaceGeo) => pointInViewport(geo, center, zoom, width, height);
        const visible = (p: { x: number; y: number }, m = 0): boolean => p.x >= -m && p.y >= -m && p.x <= width + m && p.y <= height + m;
        const year = this.mapTimeYear;
        // Full colours at the end at rest; the fade by age and the fresh lines only while playing or before the end (R3).
        const fade = pathFades(this.mapTimePlaying, year, model.yearTo);
        const mode = this.mapLineMode;
        const colors = this.mapLineColors;
        const rods = this.mapPathRods();
        const focus = colors && !rods ? this.mapPathFocusClass() : null;
        const focusRod = rods ? this.mapPathFocusRod() : null;
        // Some family line hidden: the trunk stays, thinner (R8).
        const trunkThin = colors && this.mapLineHidden.size > 0;
        const esc = (t: string): string => this.escapeHtml(t);
        const { display } = this.mapPathLocate();
        // The window's selection highlighted (spec 098 §11d): lines and points of people outside it dimmed.
        const hl = this.mapHighlightIds();

        // Lines.
        const { segs, total } = rods
            ? pathSegments(model, year, mode, geo => visible(at(geo)), undefined, l => mapRodOf(rods, l.parentId))
            : pathSegments(model, year, mode, geo => visible(at(geo)));
        lastDrawn = { shown: segs.length, total };
        const casing: string[] = [], strokes: string[] = [];
        const longest = new Map<number, { mx: number; my: number; len: number; cls: LineClass }>();
        // Drawn oldest priority last so the trunk and fresh lines lie on top.
        for (let i = segs.length - 1; i >= 0; i--) {
            const s = segs[i];
            const a = at(s.from), b = at(s.to);
            const bw = bow(a, b, bowSide(`${s.fromKey}->${s.toKey}`));
            const st = rods ? mapRodLineStyle(s, rods, focusRod, fade, trunkThin) : lineStyle(s.cls, { age: s.age, colors, focus, fade, trunkThin });
            const out = !!hl && !s.childIds.some(id => hl.has(id));
            const op = (st.opacity * (out ? MAP_DIM : 1)).toFixed(3);
            casing.push(`<path d="${bw.d}" fill="none" stroke="${st.casing}" stroke-width="${st.casingWidth}" stroke-linecap="round" opacity="${op}"/>`);
            strokes.push(`<path class="map-path-line" data-cls="${s.cls}" d="${bw.d}" fill="none" stroke="${st.stroke}" stroke-width="${st.width}"`
                + `${st.dash ? ` stroke-dasharray="${st.dash}"` : ''} stroke-linecap="${st.cap}" opacity="${op}"/>`);
            if (mode === 'eighth' && colors && !rods && s.eighth >= 0 && (visible(a) || visible(b))) {
                const best = longest.get(s.eighth);
                if (!best || bw.len > best.len) longest.set(s.eighth, { mx: bw.mx, my: bw.my, len: bw.len, cls: s.cls });
            }
        }
        const numbers = [...longest.entries()].sort((x, y) => x[0] - y[0]).map(([e, m]) => {
            const op = focus && focus !== m.cls ? LINE_FOCUS_DIM.line : 1;
            return `<g class="map-path-eighth" data-eighth="${e + 1}" opacity="${op}">`
                + `<circle cx="${m.mx.toFixed(1)}" cy="${m.my.toFixed(1)}" r="9" fill="var(--surface)" stroke="${lineColorVar(m.cls)}" stroke-width="2.5"/>`
                + `<text x="${m.mx.toFixed(1)}" y="${(m.my + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text)">${e + 1}</text></g>`;
        });
        if (lines) {
            lines.innerHTML = `<g class="map-path-casing">${casing.join('')}</g><g class="map-path-strokes">${strokes.join('')}</g>`
                + (numbers.length ? `<g class="map-path-eighths">${numbers.join('')}</g>` : '');
        }

        // Points: a town's point, or by houses a house's pill (spec 145 T19 §4).
        const html: string[] = [];
        const t = model.target;
        const open = this.mapOpenPointKey();
        const pill = (key: string, xy: { x: number; y: number }, fill: string, style: string, cls: string): string => {
            const h = this.mapTreeHouse(key.slice(PATH_HOUSE_KEY.length));
            const text = h?.text ?? '';
            const gens = pathHouseGenerations(model, key).gens;
            const color = fill.startsWith('conic') ? `--hf:${fill};` : `--hc:${fill};`;
            const label = gens >= 2 ? strings.map.houseGenLabel(text, gens) : text;
            return `<button type="button" class="map-path-house${fill.startsWith('conic') ? ' is-split' : ''}${gens >= 2 ? ' is-gens' : ''}`
                + `${t.pointKey === key ? ' is-target' : ''}${open === key ? ' is-open' : ''}${cls}" data-key="${esc(key)}"`
                + ` aria-label="${esc(h ? houseTitle(h) : text)}" style="left:${Math.round(xy.x)}px; top:${Math.round(xy.y)}px; ${color}${style}">`
                + `${esc(housePointLabel(text))}<span class="map-marker-label">${esc(label)}</span></button>`;
        };
        let targetPill = false;
        for (const p of pathPoints(model, year, mode)) {
            const xy = at(p.geo);
            if (!visible(xy, 200)) continue;
            const fill = rods ? mapRodPointFill(rods, p.ancestors) : pointFill(p.classes, colors);
            const fresh = fade && p.fresh;
            const size = pointSize(!colors ? 1 : rods ? (fill.startsWith('conic') ? 2 : 1) : p.classes.length, fresh);
            const dim = focusRod ? (mapRodPointHas(rods!, p.ancestors, focusRod) ? 1 : LINE_FOCUS_DIM.point)
                : focus && !p.classes.includes(focus) ? LINE_FOCUS_DIM.point : 1;
            const out = !!hl && !p.personIds.some(id => hl.has(id));
            const opacity = dim < 1 || out ? ` opacity:${out ? +(dim * MAP_DIM).toFixed(3) : dim};` : '';
            if (p.key.startsWith(PATH_HOUSE_KEY)) {
                if (t.pointKey === p.key) targetPill = true;
                html.push(pill(p.key, xy, fill, opacity, out ? ' evidence-dim' : ''));
                continue;
            }
            const name = display.get(p.key) ?? '';
            // By houses at a town's point: its houses folded into it ("⌂ 3"), else a house without a location ("čp. 30 +1").
            const folded = new Set<string>(), unlocated: string[] = [];
            for (const a of p.ancestors) {
                if (!a.houseId) continue;
                if (a.houseLocated) folded.add(a.houseId);
                else if (a.houseLabel && !unlocated.includes(a.houseLabel)) unlocated.push(a.houseLabel);
            }
            const tab = folded.size >= 2
                ? `<span class="map-marker-houses"><span aria-hidden="true">⌂</span> ${folded.size}</span>`
                : unlocated.length ? `<span class="map-path-houseno">${esc(unlocated[0])}${unlocated.length > 1 ? ` +${unlocated.length - 1}` : ''}</span>` : '';
            html.push(`<button type="button" class="map-marker map-path-point${fresh ? ' is-fresh' : ''}${out ? ' evidence-dim' : ''}" data-key="${esc(p.key)}" data-classes="${p.classes.join(' ')}"`
                + ` aria-label="${esc(name)}" style="left:${Math.round(xy.x)}px; top:${Math.round(xy.y)}px;${opacity}">`
                + `<span class="map-marker-dot map-path-dot" style="width:${size}px; height:${size}px; background:${fill};"></span>`
                + `${tab}<span class="map-marker-label">${esc(name)}</span></button>`);
        }

        // The target: dashed and faint before the end, solid with a halo at the end; in a house, the house's pill ringed.
        const tGeo = t.pointKey ? model.points.get(t.pointKey) : undefined;
        if (tGeo && t.kind) {
            const xy = at(tGeo);
            const end = model.yearTo === null || year >= model.yearTo;
            const name = this.mapPathName();
            const label = end
                ? `◎ ${strings.map.pathGoalEnd(name, t.year ?? model.yearTo ?? undefined, t.kind)}`
                : `◎ ${strings.map.pathGoal(name)}`;
            const inHouse = t.pointKey!.startsWith(PATH_HOUSE_KEY);
            if (inHouse && !targetPill) html.push(pill(t.pointKey!, xy, 'var(--text)', '', ''));
            html.push(`<div class="map-path-target${end ? ' is-reached' : ''}${inHouse ? ' is-house' : ''}" data-key="${esc(t.pointKey!)}" style="left:${Math.round(xy.x)}px; top:${Math.round(xy.y)}px;">`
                + (inHouse ? '' : `<span class="map-path-target-ring" aria-hidden="true"><span class="map-path-target-dot"></span></span>`)
                + `<span class="map-path-target-label" title="${esc(label)}">${esc(label)}</span></div>`);
        }
        // The Family houses layer by houses (spec 145 T19): the family's houses under the path, the path's own left to it.
        const own = new Set(this.mapPathHouses(model).map(h => h.id));
        const layerOpen = open?.startsWith(MAP_HOUSE_BUBBLE) ? open.slice(MAP_HOUSE_BUBBLE.length) : null;
        markers.innerHTML = this.mapHousePointsHtml(width, height, layerOpen, own) + html.join('');
        declutterMapLabels(markers);
        this.syncMapLinesCut();
    },

    // ------------------------------------------------------------ playback

    /**
     * Play the path: one year per step, each lasting its share of 24 s
     * (pathPlaySchedule: a year in which an ancestor or the target came onto
     * the map weighs 5, an empty one 1). Stops at the target's year.
     */
    playMapPath(): void {
        const model = this.mapPathModel();
        const schedule = model ? pathPlaySchedule(model) : null;
        if (!model || !schedule) { this.stopMapTimePlay(); return; }
        const target = model.targetId;
        const step = (): void => {
            const el = document.getElementById('map-container');
            // Stop when the map is left, the mode is off or the path changed.
            if (!this.mapTimePlaying || !this.mapTimeOn || !el || el.style.display === 'none' || this.mapPathTarget !== target || !this.mapPathOn()) {
                this.stopMapTimePlay();
                return;
            }
            if (this.mapTimeYear >= schedule.to) { this.stopMapTimePlay(); return; }
            this.mapTimeYear = Math.max(schedule.from, this.mapTimeYear + 1);
            this.syncMapTimeControls();
            this.renderMapTimeCaption();
            this.drawMapMarkers(el, []);
            if (this.mapTimeYear >= schedule.to) {
                // The end: the target stands reached; it is brought into view once if nobody moved the map,
                // and the path is drawn again whole, in full colours (R3).
                this.stopMapTimePlay();
                if (!this.panMapToPathEnd()) this.drawMapMarkers(el, []);
                return;
            }
            this.mapTimeTimer = window.setTimeout(step, schedule.msOf(this.mapTimeYear));
        };
        this.mapTimeTimer = window.setTimeout(step, schedule.msOf(Math.max(schedule.from, this.mapTimeYear)));
    },

    /**
     * The playback reached the target: the map does not move on its own,
     * except once when it still stands where the path was framed and the
     * target is out of sight (above the bar, clear of the edges). True when
     * it moved the map (and drew it anew).
     */
    panMapToPathEnd(): boolean {
        const container = document.getElementById('map-container');
        const model = this.mapPathModel();
        if (!container || !model || !framed || framed.panned || !this.mapCenter || framed.target !== model.targetId) return false;
        if (this.mapCenter.lat !== framed.lat || this.mapCenter.lon !== framed.lon || this.mapZoom !== framed.zoom) return false;
        const geo = model.target.pointKey ? model.points.get(model.target.pointKey) : undefined;
        if (!geo) return false;
        const { width, height } = this.mapViewportSize(container);
        const at = pointInViewport(geo, this.mapCenter, this.mapZoom, width, height);
        const box = container.getBoundingClientRect();
        const bar = container.querySelector('#map-timebar') as HTMLElement | null;
        const barRect = bar && !bar.hidden ? bar.getBoundingClientRect() : null;
        const floor = barRect && barRect.height > 0 ? Math.min(height, barRect.top - box.top) : height;
        const m = 24;
        if (at.x >= m && at.x <= width - m && at.y >= m && at.y <= floor - m) return false;
        framed.panned = true;
        // The target in the middle of the room above the bar.
        const c = project(geo, this.mapZoom);
        this.mapCenter = unproject({ x: c.x, y: c.y + (height - floor) / 2 }, this.mapZoom);
        this.closeMapPopup();
        this.drawMapTiles(container);
        this.drawMapMarkers(container, this.mapPlaces());
        return true;
    },

    /**
     * The marks above the slider: each known quarter at the year of its
     * earliest ancestor on the map (its colour), the target at the end. A
     * press (or Enter) pauses and jumps there. Positions follow the track,
     * the thumb's width off (CSS --map-thumb).
     */
    renderMapTimeMarks(): void {
        const box = document.querySelector('#map-container .map-timebar-marks') as HTMLElement | null;
        if (!box) return;
        const model = this.mapPathModel();
        const bounds = model ? this.mapTimeBounds() : null;
        if (!model || !bounds) { box.hidden = true; box.innerHTML = ''; return; }
        const esc = (t: string): string => this.escapeHtml(t);
        const span = Math.max(1, bounds.max - bounds.min);
        const mark = (year: number, color: string, title: string, kind: string): string => {
            const f = Math.min(1, Math.max(0, (year - bounds.min) / span));
            return `<button type="button" class="map-timebar-mark" data-mark="${kind}" data-year="${year}" title="${esc(title)}" aria-label="${esc(title)}"`
                + ` style="left: calc(var(--map-thumb) / 2 + (100% - var(--map-thumb)) * ${+f.toFixed(4)}); background: ${color};"></button>`;
        };
        const html: string[] = [];
        const rods = this.mapPathRods();
        model.quarters.forEach((q, i) => {
            if (!q || q.firstYear === undefined) return;
            // Coloured by every family line: the grandparent's line's colour.
            const rod = rods ? mapRodOf(rods, q.rootId) : null;
            const color = rods ? mapRodVar(rod ? rods.slotOf.get(rod) : null) : lineColorVar(branchClass('quarter', i), this.mapLineColors);
            html.push(mark(q.firstYear, color, strings.map.timeMarkTitle(q.surname, q.firstYear), `q${i}`));
        });
        const name = this.mapPathName();
        const goal = model.target.kind ? strings.map.pathGoalEnd(name, bounds.max, model.target.kind) : `${name} · ${bounds.max}`;
        html.push(mark(bounds.max, 'var(--text)', `◎ ${goal}`, 'target'));
        box.innerHTML = html.join('');
        box.hidden = false;
    },

    /**
     * The line under the slider: with the path, what came onto the map last
     * (its line's swatch, "1823 · Name · parent's place → own place", the
     * target in bold at the end), read out as it changes (aria-live) and as
     * the slider's aria-valuetext. Its dead ends: no ancestor on the map
     * ("Choose another person"), or the target without a place at the end.
     * Before the end at rest (moved by hand, paused) "To the end ›" (R3).
     * Without the path it stays hidden (the status bar keeps its sentence).
     */
    renderMapTimeCaption(): void {
        const cap = document.querySelector('#map-container .map-time-caption') as HTMLElement | null;
        const range = document.querySelector('#map-container .map-time-range') as HTMLInputElement | null;
        if (!cap) return;
        const show = (html: string, key: string, valueText: string | null): void => {
            // Rewritten only when it changes, so a screen reader hears each addition once.
            if (cap.dataset.key !== key) { cap.innerHTML = html; cap.dataset.key = key; }
            cap.hidden = false;
            if (valueText === null) range?.removeAttribute('aria-valuetext');
            else range?.setAttribute('aria-valuetext', valueText);
        };
        const hide = (): void => {
            cap.hidden = true;
            cap.innerHTML = '';
            delete cap.dataset.key;
            range?.removeAttribute('aria-valuetext');
        };
        const model = this.mapPathModel();
        if (!model) { hide(); return; }
        const esc = (t: string): string => this.escapeHtml(t);
        const year = this.mapTimeYear;
        const full = this.mapPathFullModel() ?? model;
        // Stopped before the end: the way back to the whole path (R3).
        const toEnd = !this.mapTimePlaying && model.yearTo !== null && year < model.yearTo;
        const endBtn = toEnd ? ` <button type="button" class="map-time-caption-other" data-act="end">${esc(strings.map.timeToEnd)}</button>` : '';
        if (full.onMapCount === 0) {
            show(`<span class="map-time-caption-text is-strong">${esc(strings.map.pathNoAncestors)}</span>`
                + ` <button type="button" class="map-time-caption-other">${esc(strings.map.pathOtherPerson)}</button>`, 'none', null);
            return;
        }
        if (!model.target.pointKey && model.yearTo !== null && year >= model.yearTo) {
            const text = strings.map.pathTargetNoPlace(this.mapPathName());
            show(`<span class="map-time-caption-text is-strong">${esc(text)}</span>`, `noplace:${text}`, `${year} · ${text}`);
            return;
        }
        const last = pathLastAdded(model, year);
        const item = last ? last.items.find(i => i.isTarget) ?? last.items[0] : undefined;
        if (!last || !item) {
            if (toEnd) show(endBtn.trim(), 'end', null);
            else hide();
            return;
        }
        const { display } = this.mapPathLocate();
        const person = DataManager.getPerson(item.personId);
        const name = item.isTarget ? this.mapPathName() : person ? shownName(person) : '';
        const place = display.get(item.pointKey) ?? '';
        const from = item.fromKey ? display.get(item.fromKey) : undefined;
        const where = from && from !== place ? `${from} → ${place}` : place;
        const text = [String(last.year), name, where].filter(Boolean).join(' · ');
        const rods = this.mapPathRods();
        const swatch = item.isTarget ? 'var(--text)'
            : rods ? mapRodColorOf(rods, item) : lineSwatch(pointClassOf(item, this.mapLineMode), this.mapLineColors);
        show(`<span class="map-time-added${item.isTarget ? ' is-target' : ''}">`
            + `<span class="map-time-added-swatch" aria-hidden="true" style="background: ${swatch};"></span>`
            + `<span class="map-time-added-text" title="${esc(text)}">${esc(text)}</span></span>${endBtn}`,
        `added:${this.mapLineMode}:${this.mapLineColors}:${rods ? 'rods' : ''}:${toEnd ? 'end:' : ''}${text}`,
        last.year === year ? text : `${year} · ${text}`);
    },
});
