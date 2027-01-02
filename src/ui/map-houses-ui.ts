/**
 * The "Family houses" layer of the Map tab (spec 030 §9): the switch after the
 * kinds, the houses with a point of their own as small pills with their
 * number, the house bubble (its state and action, its people, House page ›,
 * Houses in this town ›, Move the point) and "On the map" of the house page.
 *
 * A house's point is the person's (placed or confirmed) at once; the
 * research's comes with the house's result, read over the bridge in the
 * background (two at a time, again only when the house's row changes) —
 * nothing waits for it. The map (src/ui/map-ui.ts) draws the points with its
 * markers and keeps the open bubble; the rules are src/map-houses.ts.
 */

import { DataManager } from '../data.js';
import { SettingsManager } from '../settings.js';
import { strings } from '../strings.js';
import { TreeRenderer } from '../renderer.js';
import { houseTitle, type TreeHouse } from '../houses.js';
import { treeHousesOf } from '../tree-held.js';
import { houseGroupIds } from '../houses-view.js';
import { fetchHouse, houseCache, type HouseListRow, type HouseReadResult, type HouseResearch } from '../house-bridge.js';
import { pointInViewport, project, unproject } from '../map.js';
import { HOUSE_MAP_MAX_ZOOM, houseElsewhereHtml } from '../house-map.js';
import {
    housesApartFromTowns, housesWithPoint, mapHouseLocation, mapHousePoints, mapHouseSummary, mapHousesSwitch, townHousesOnMap, townHousesView,
    townsWithHousePoint, TOWN_HOUSE_ZOOM, type MapHousePoint,
} from '../map-houses.js';
import { houseStateHtml } from './house-state-ui.js';
import { requestHouseMapMove } from './house-map-ui.js';
import { getCurrentLanguage } from '../strings.js';
import type { PersonId, StromData } from '../types.js';
import { uiModule } from './module.js';
import { imgSrcAttr } from '../image-src.js';
import { giftFileHouseResearch } from '../gift-file-research.js';

/** The open bubble's key of a house (map-ui's openPoint): never a place's key. */
export const MAP_HOUSE_BUBBLE = '\u0003house:';
/** The zoom "On the map" of the house page opens at. */
export const MAP_HOUSE_ZOOM = 16;
/** People shown in a house bubble before "+ N more". */
const BUBBLE_PEOPLE = 5;
/** The research's results read for the map at the same time. */
const READ_AT_ONCE = 2;

function esc(text: string): string {
    return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** The tree's houses, worked out once per data revision; `byId` also by the numbers joined into them. */
let housesNow: { data: StromData; rev: number; houses: readonly TreeHouse[]; byId: Map<string, TreeHouse> } | null = null;
export function treeHousesNow(): { houses: readonly TreeHouse[]; byId: Map<string, TreeHouse> } {
    const data = DataManager.getData();
    const rev = DataManager.getRevision();
    if (housesNow?.data !== data || housesNow.rev !== rev) {
        const houses = treeHousesOf(data);
        const byId = new Map<string, TreeHouse>();
        for (const h of houses) for (const id of houseGroupIds(h)) if (!byId.has(id)) byId.set(id, h);
        for (const h of houses) byId.set(h.id, h);
        housesNow = { data, rev, houses, byId };
    }
    return housesNow;
}

/** The houses' results asked for over a bridge: `<base>\0<key>` → the row's state and time it was asked at. */
const asked = new Map<string, string>();
const queue: { base: string; key: string }[] = [];
let reading = 0;
/** The results being read now: `<base>\0<key>`. */
const inFlight = new Set<string>();
/** Bumped by every result that came: the points worked out from the results are worked out again. */
let readCount = 0;

/** How many of the research's results came so far (the path by houses works its points out again when it grows). */
export function mapHouseReadCount(): number {
    return readCount;
}
/** Bumped whenever what is known of the results changes: one came, one failed, a failed one may be asked for again. */
let readRound = 0;
export function mapHouseReadRound(): number {
    return readRound;
}
/** The results that did not come because the bridge did not answer or refused: asked for again once it answers (retryMapHouses). */
const unanswered = new Set<string>();
let redrawQueued = false;

/** A row of the research as its result is asked for: another state, day or point asks again. */
const readMark = (row: HouseListRow): string => [row.state, row.at ?? '', row.summary.located ?? '', row.summary.locationOk ?? ''].join('|');

/** A result asked for ended, one way or the other. */
function readEnded(id: string, r: HouseReadResult): void {
    inFlight.delete(id);
    if (r.ok) readCount++;
    else if (r.code === 'network' || r.code === 'timeout' || r.code === 'refused') unanswered.add(id);
    readRound++;
}

/** The points of the houses now (every house with a point), kept until the tree, the list or a result changes. */
let pointsNow: { sig: string; points: MapHousePoint[] } | null = null;

/**
 * The view of a town's houses (spec 145 T13): its houses highlighted, the strip over the map with the houses
 * without a location; `forced`: the layer is on for this view only (the device's choice was off and stays so).
 * It ends with the strip's ×, the layer's switch, Migration over time or another view than the map.
 */
let townView: { treeId: string; townKey: string; town: string; forced: boolean; frame: TownFrame | null } | null = null;
/**
 * The view the town's view framed by itself last: a result that comes later frames again only while the map
 * still shows it (moved or zoomed by hand since: not).
 */
interface TownFrame { lat: number; lon: number; zoom: number }
/** The research's results of a town's houses waited for before its view is framed (the rest come later). */
const TOWN_READ_WAIT_MS = 3000;
/** A town's view whose houses' locations have not come yet: the town's point at this zoom until they do. */
const TOWN_WAIT_ZOOM = 14;
/** The frame's room around the houses inside the map's free room (mapTownFreeBox: clear of its panels). */
const TOWN_FIT_PADDING = 48;
/**
 * The least room around the houses in a short free room (a phone held sideways with the places bar): a house's
 * pill is 24 px high round its point and townHousesView keeps the points half the room from the edge.
 */
const TOWN_FIT_PADDING_MIN = 28;
/** A free room lower or narrower than this takes the whole map's height or width back (fitBounds spans at least 50 px, a pill 24). */
const TOWN_FIT_MIN_ROOM = 80;
/** The gap kept between the free room and a panel over the map. */
const TOWN_PANEL_GAP = 8;
/** A house's picture on a mouse's hover over its pill (bindMapHousePreview), px. */
const HOUSE_PREVIEW_W = 168;
const HOUSE_PREVIEW_H = 104;

/** The frame's room around the houses in a free room of w × h: TOWN_FIT_PADDING, in a short or narrow room a third of it. */
function townFitPadding(w: number, h: number): number {
    const room = Math.min(w, h);
    return room >= TOWN_FIT_PADDING * 2 ? TOWN_FIT_PADDING : Math.max(TOWN_FIT_PADDING_MIN, Math.floor(room / 3));
}

export const mapHousesMethods = uiModule({
    /** The research's result of a house for its point: the one read, else asked for in the background. */
    mapHouseResearch(house: TreeHouse): HouseResearch | null {
        const b = this.houseResearchBridge();
        // A gift's app file (1220): the result it carries (its location as the package showed it).
        if (!b) return giftFileHouseResearch(house.id);
        const row = this.houseResearchRow(house);
        if (!row) return null;
        const got = houseCache(b.base).get(row.key) ?? null;
        // A house the research has a record of: its result once, again when its row changes.
        const mark = readMark(row);
        const id = `${b.base}\u0000${row.key}`;
        if (row.id && asked.get(id) !== mark) {
            asked.set(id, mark);
            queue.push({ base: b.base, key: row.key });
            this.readMapHouses();
        }
        return got;
    },

    /** Read the asked results, two at a time; the map redraws once they came. */
    readMapHouses(): void {
        while (reading < READ_AT_ONCE && queue.length) {
            const next = queue.shift()!;
            reading++;
            const id = `${next.base}\u0000${next.key}`;
            inFlight.add(id);
            void fetchHouse(next.base, next.key).then(r => {
                reading--;
                readEnded(id, r);
                this.readMapHouses();
                if (!reading) this.housePointsRead();
                // The path by houses also counts the results still coming (the legend's "loading · k of n").
                if ((r.ok && r.house.location) || this.mapPathOn()) this.refreshMapHouses();
            });
        }
    },

    /** The research's result of a house already read (none asked for): the path's points by houses. */
    mapHouseResearchRead(house: TreeHouse): HouseResearch | null {
        const b = this.houseResearchBridge();
        const row = b ? this.houseResearchRow(house) : null;
        return b && row ? houseCache(b.base).get(row.key) ?? null : null;
    },

    /** The research's point of a house as far as it was read: null none, undefined not known yet. */
    mapHousePointRead(house: TreeHouse): { lat: number; lon: number } | null | undefined {
        const b = this.houseResearchBridge();
        const row = b ? this.houseResearchRow(house) : null;
        if (!b || !row || row.summary.located === false) return null;
        const at = mapHouseLocation(house, undefined, houseCache(b.base).get(row.key));
        if (at) return { lat: at.lat, lon: at.lon };
        if (!row.id) return null;
        const id = `${b.base}\u0000${row.key}`;
        const read = asked.get(id) === readMark(row) && !inFlight.has(id) && !unanswered.has(id) && !queue.some(q => q.base === b.base && q.key === row.key);
        return read ? null : undefined;
    },

    /** The bridge answers: the results it did not give are asked for again when next needed; whether there were any. */
    retryMapHouses(): boolean {
        if (!unanswered.size) return false;
        for (const id of unanswered) asked.delete(id);
        unanswered.clear();
        readRound++;
        return true;
    },

    /**
     * The locations of the path's houses from the research (spec 145 T19 §4): the houses without the person's own
     * point that the research has a record of are asked for (the map's queue, two at a time); `pending` of `total`
     * are still on their way. Without the bridge none.
     */
    mapPathHousesRead(houses: readonly TreeHouse[]): { pending: number; total: number } {
        const b = this.houseResearchBridge();
        if (!b) return { pending: 0, total: 0 };
        const user = DataManager.getData().houses;
        let pending = 0, total = 0;
        for (const h of houses) {
            if (mapHouseLocation(h, user, null)) continue;
            const row = this.houseResearchRow(h);
            if (!row?.id || row.summary.located === false) continue;
            total++;
            this.mapHouseResearch(h);
            const id = `${b.base}\u0000${row.key}`;
            if (inFlight.has(id) || queue.some(q => q.base === b.base && q.key === row.key)) pending++;
        }
        return { pending, total };
    },

    /** Every house of the tree with a point (no scope). */
    mapHousePointsAll(): MapHousePoint[] {
        this.houseStatesSync();
        const { houses } = treeHousesNow();
        const b = this.houseResearchBridge();
        const sig = [DataManager.getRevision(), houses.length, b?.base ?? '', this.houseStatesRev(), readCount].join('|');
        if (pointsNow?.sig === sig && housesNow?.houses === houses) return pointsNow.points;
        const user = DataManager.getData().houses;
        const points = mapHousePoints(houses, user, h => this.mapHouseResearch(h));
        pointsNow = { sig, points };
        return points;
    },

    /** The layer's switch: shown when a house has a point, on unless switched off on this device (or on for a town's view). */
    mapHousesSwitch(): { shown: boolean; on: boolean } {
        const sw = mapHousesSwitch(this.mapHousePointsAll().length > 0, SettingsManager.getMapHouses());
        return this.mapTownViewNow()?.forced && sw.shown ? { shown: true, on: true } : sw;
    },

    /**
     * May the layer be drawn now: outside Migration over time, and in it with the ancestors' path by houses
     * (its houses beside the family's; spec 145 T19, Milan 16 Dec 2026). The path by places and the migration
     * without a path keep it greyed.
     */
    mapHousesLayerFree(): boolean {
        return !this.mapTimeOn || (this.mapPathOn() && this.mapPathUnit() === 'houses');
    },

    /** Is the layer drawn now (on, and free: mapHousesLayerFree)? */
    mapHousesOn(): boolean {
        return this.mapHousesLayerFree() && this.mapHousesSwitch().on;
    },

    /** The houses drawn now: with someone of the map's scope among their people, apart from their town's point. */
    mapHousePointsShown(): MapHousePoint[] {
        if (!this.mapHousesOn()) return [];
        const scope = this.mapScopePersons();
        const { byId } = treeHousesNow();
        const all = scope ? this.mapHousePointsAll().filter(p => byId.get(p.id)?.personIds.some(id => scope.has(id))) : this.mapHousePointsAll();
        // Only the houses (no kind on, 1215), or beside the path by houses (its own points, no town's): no town's point to stay in.
        if (this.mapKinds().size === 0 || this.mapTimeOn) return all;
        // A house over its town's point stays in that point until the map is zoomed in.
        const towns = new Map(Object.entries(DataManager.getData().places ?? {}));
        return housesApartFromTowns(all, towns, this.mapZoom);
    },

    /** The ids of the houses drawn as points of their own (a town point's tag leaves them out); undefined: the layer is off. */
    mapHouseIdsWithPoint(): ReadonlySet<string> | undefined {
        return this.mapHousesOn() ? housesWithPoint(this.mapHousePointsShown()) : undefined;
    },

    /** The houses' pills over the map; `open`: the house whose bubble is open (filled). */
    mapHousePointsHtml(width: number, height: number, open: string | null, skip?: ReadonlySet<string>): string {
        if (!this.mapCenter) return '';
        const { byId } = treeHousesNow();
        const P = strings.houses.page.map;
        const view = this.mapTownViewNow();
        return this.mapHousePointsShown().map(p => {
            // The path by houses draws its own houses (skip): one pill per house.
            if (skip?.has(p.id)) return '';
            const at = pointInViewport({ lat: p.lat, lon: p.lon }, this.mapCenter!, this.mapZoom, width, height);
            if (at.x < -60 || at.y < -60 || at.x > width + 60 || at.y > height + 60) return '';
            const h = byId.get(p.id);
            const title = h ? houseTitle(h) : p.label;
            // Researched: the ✓ of the Houses window's row, without its day (that is in the bubble; Milan 27 Nov 2026).
            const done = !!h && this.houseDone(h);
            const label = done ? `${P.point(p.label)} · ${title} · ${strings.houses.researchedMark}` : `${P.point(p.label)} · ${title}`;
            // A town's view (T13): its houses stand out, the other towns' stay quieter.
            const town = view ? (p.townKey === view.townKey ? ' is-town' : ' is-other-town') : '';
            return `<button type="button" class="map-house-pt${open === p.id ? ' is-open' : ''}${done ? ' is-done' : ''}${town}" data-house="${esc(p.id)}"`
                + ` style="left:${Math.round(at.x)}px; top:${Math.round(at.y)}px;" aria-label="${esc(label)}"`
                + ` title="${esc(title)}">${done ? '<span class="map-house-ok" aria-hidden="true">✓</span>' : ''}${esc(p.label)}</button>`;
        }).join('');
    },

    /**
     * A house's portrait on a mouse's hover over its pill (drobnosti 505): a small picture above the pill, below it
     * without room there, gone when the mouse leaves, presses or turns the wheel. Only where it covers none of the
     * map's panels nor the open bubble (else none); never on touch (a phone: the bubble's strip on a click alone).
     * The picture is the one the bubble shows (in the data already, no loading).
     */
    bindMapHousePreview(container: HTMLElement): void {
        const markers = container.querySelector<HTMLElement>('.map-markers');
        if (!markers) return;
        const hide = (): void => { container.querySelector('.map-house-preview')?.remove(); };
        markers.addEventListener('pointerover', (e: PointerEvent) => {
            if (e.pointerType !== 'mouse' || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
            const pill = (e.target as HTMLElement).closest<HTMLElement>('.map-house-pt');
            if (pill) this.showMapHousePreview(container, pill);
        });
        markers.addEventListener('pointerout', (e: PointerEvent) => {
            const pill = (e.target as HTMLElement).closest('.map-house-pt');
            if (pill && !(e.relatedTarget instanceof Node && pill.contains(e.relatedTarget))) hide();
        });
        container.addEventListener('pointerdown', hide, true);
        container.addEventListener('wheel', hide, { capture: true, passive: true });
        // Pills drawn anew under a still mouse (a zoom by keys, the research's news): the old pill's picture goes.
        container.addEventListener('pointermove', (e: PointerEvent) => {
            if (!(e.target as HTMLElement).closest('.map-house-pt') && container.querySelector('.map-house-preview')) hide();
        });
    },

    /** The hover's picture of a pill's house (bindMapHousePreview); none for the open house or one without a portrait. */
    showMapHousePreview(container: HTMLElement, pill: HTMLElement): void {
        container.querySelector('.map-house-preview')?.remove();
        const canvas = container.querySelector<HTMLElement>('.map-canvas');
        const house = pill.dataset.house ? this.mapTreeHouse(pill.dataset.house) : null;
        const portrait = house ? this.housesShownOf()(house)?.portrait : undefined;
        if (!canvas || !portrait || pill.classList.contains('is-open')) return;
        const box = canvas.getBoundingClientRect(), p = pill.getBoundingClientRect();
        const W = HOUSE_PREVIEW_W, H = HOUSE_PREVIEW_H, gap = TOWN_PANEL_GAP;
        const left = Math.max(gap, Math.min(p.left + p.width / 2 - W / 2 - box.left, box.width - W - gap));
        // What the picture must not cover: the panels over the map and the open bubble (those shown).
        const panels = Array.from(container.querySelectorAll<HTMLElement>(
            '.map-topleft, .map-controls, .map-status, .map-timebar, .map-popup, .map-lines-legend, .map-lines-chipset, .map-time-tip, .map-attribution'))
            .filter(el => !el.hidden && getComputedStyle(el).visibility !== 'hidden')
            .map(el => el.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
        const free = (top: number): boolean => top >= 0 && top + H <= box.height && panels.every(r =>
            r.right <= box.left + left || r.left >= box.left + left + W || r.bottom <= box.top + top || r.top >= box.top + top + H);
        const top = [p.top - box.top - gap - H, p.bottom - box.top + gap].find(free);
        if (top === undefined) return;
        const el = document.createElement('div');
        el.className = 'map-house-preview';
        el.setAttribute('aria-hidden', 'true');
        el.style.left = `${Math.round(left)}px`;
        el.style.top = `${Math.round(top)}px`;
        el.innerHTML = `<img ${imgSrcAttr(portrait)} alt="" decoding="async">`;
        canvas.appendChild(el);
    },

    /** The house bubble's content (map-ui's .map-popup); `all`: every person, not the first ones. */
    mapHouseBubbleHtml(house: TreeHouse, all: boolean): string {
        const H = strings.houses;
        const data = DataManager.getData();
        const name = data.houses?.[house.id]?.name ?? house.name ?? '';
        const summary = mapHouseSummary(house, H.persons);
        const b = this.houseResearchBridge();
        const state = b ? houseStateHtml(this.houseStateRow(house), { lang: getCurrentLanguage(), answer: true, unknown: this.houseResearchUnknown(house) }) + this.houseActionHtml(house) : '';
        const people = house.personIds
            .map(id => DataManager.getPerson(id))
            .filter((p): p is NonNullable<typeof p> => !!p);
        const shown = all ? people : people.slice(0, BUBBLE_PEOPLE);
        const chips = this.mapPopupPeople(shown.map(p => [p.id as PersonId, new Set()] as const), Infinity, '')
            + (people.length > shown.length
                ? `<button type="button" class="map-popup-more map-popup-hmore">${esc(strings.map.morePeople(people.length - shown.length))}</button>` : '');
        const canMove = !DataManager.housesReadOnly();
        // The house's own point elsewhere (OpenStreetMap, Mapy.com, Google Maps, Street View; Milan 27 Nov 2026).
        const own = mapHouseLocation(house, data.houses, this.mapHouseResearch(house));
        const elsewhere = own ? houseElsewhereHtml({ lat: own.lat, lng: own.lon }, getCurrentLanguage()) : '';
        // A snapshot of the street view beside its links while the house wants a portrait (1222).
        const paste = this.houseStreetPasteOffered(house)
            ? `<button type="button" class="map-popup-street-paste" data-street-paste="${esc(house.id)}">${esc(H.portrait.streetPaste)}</button>` : '';
        // The house's portrait (1219): a strip under the heading; a click opens it large in the gallery's viewer.
        const portrait = this.housesShownOf()(house)?.portrait;
        const picture = portrait
            ? `<button type="button" class="map-popup-portrait" data-house="${esc(house.id)}" aria-label="${esc(H.gallery.zoom(houseTitle(house)))}">`
                + `<img ${imgSrcAttr(portrait)} alt="" decoding="async"></button>` : '';
        return `
            <div class="map-popup-grip" aria-hidden="true"></div>
            <div class="map-popup-top">
                <div class="map-popup-head">
                    <strong>${esc(houseTitle(house))}${name ? ` <span class="map-popup-hname">${esc(name)}</span>` : ''}</strong>
                    <button type="button" class="map-popup-close" aria-label="${esc(strings.buttons.close)}">×</button>
                </div>
                ${picture}
                ${summary ? `<div class="map-popup-summary">${esc(summary)}</div>` : ''}
                ${state ? `<div class="map-popup-hstate">${state}</div>` : ''}
            </div>
            <div class="map-popup-body"><div class="map-popup-people">${chips}</div></div>
            ${elsewhere ? `<div class="map-popup-else">${elsewhere}${paste}</div>` : ''}
            <div class="map-popup-foot map-popup-hfoot">
                <button type="button" class="map-popup-house-page" data-house="${esc(house.id)}">${esc(H.page.open)}</button>
                <button type="button" class="map-popup-town-houses" data-town="${esc(house.ref.town)}">${esc(H.townHouses)}</button>
                ${canMove ? `<button type="button" class="map-popup-house-move" data-house="${esc(house.id)}">${esc(H.page.map.move)}</button>` : ''}
            </div>`;
    },

    /** The tree's house of an id (or of a number joined into it). */
    mapTreeHouse(id: string): TreeHouse | null {
        return treeHousesNow().byId.get(id) ?? null;
    },

    /** A house's line in a town bubble's row: its research state and House page › ('' for no house of the tree). */
    mapTownHouseMeta(id: string): string {
        const house = this.mapTreeHouse(id);
        if (!house) return '';
        const b = this.houseResearchBridge();
        const state = b ? houseStateHtml(this.houseShownRow(house), { lang: getCurrentLanguage() }) : '';
        return `<div class="map-popup-house-meta">${state}`
            + `<button type="button" class="map-popup-house-page" data-house="${esc(house.id)}">${esc(strings.houses.page.open)}</button></div>`;
    },

    /**
     * A click in the house bubble that is the house's own: its portrait (large in the gallery's viewer), House page ›, Move
     * the point (the house page with the point being moved), Paste snapshot…, a street view opened (the source of a
     * snapshot pasted afterwards; the link goes on), the research's
     * action and Answer. False: not one of them (the map's own handling).
     */
    mapHouseBubbleClick(target: HTMLElement): boolean {
        const paste = target.closest<HTMLElement>('.map-popup-street-paste');
        if (paste?.dataset.streetPaste) { void this.pasteHouseStreet(paste.dataset.streetPaste); return true; }
        const link = target.closest<HTMLAnchorElement>('.map-popup-else a[data-else]');
        if (link) {
            const id = link.closest('.map-popup')?.querySelector<HTMLElement>('.map-popup-house-page')?.dataset.house;
            if (id && link.dataset.else !== 'osm') this.housePanoramaOpened(id, link.dataset.else ?? '', link.href, link.textContent?.replace(/\s*\u2197$/, '') ?? '');
            return true;
        }
        const portrait = target.closest<HTMLElement>('.map-popup-portrait');
        if (portrait?.dataset.house) {
            const house = this.mapTreeHouse(portrait.dataset.house);
            if (house) this.zoomHousePortraitAlone(house);
            return true;
        }
        const pageBtn = target.closest<HTMLElement>('.map-popup-house-page');
        if (pageBtn?.dataset.house) {
            this.closeMapPopup();
            this.openHouse(pageBtn.dataset.house);
            return true;
        }
        const move = target.closest<HTMLElement>('.map-popup-house-move');
        if (move?.dataset.house) {
            this.closeMapPopup();
            requestHouseMapMove(move.dataset.house);
            this.openHouse(move.dataset.house);
            return true;
        }
        if (this.houseActionClick(target)) return true;
        const answer = target.closest<HTMLElement>('.house-answer');
        if (answer?.dataset.question) {
            this.answerHouseQuestion(answer.dataset.question, () => this.closeMapPopup());
            return true;
        }
        return false;
    },

    /** Switch the layer on or off (this device); the points and the towns' tags follow. */
    toggleMapHouses(): void {
        if (!this.mapHousesLayerFree()) return;
        const on = this.mapHousesSwitch().on;
        // The switch ends a town's view (its layer as the device has it from now).
        townView = null;
        SettingsManager.setMapHouses(!on);
        // Only the houses were on (1215): Birth comes on again with them gone.
        if (on && SettingsManager.getMapKindsStored().length === 0) SettingsManager.setMapKinds(['birth']);
        this.closeMapPopup();
        this.refreshMapContent();
    },

    /** A result or the list came: the open map draws its houses again (once per frame). */
    refreshMapHouses(): void {
        if (redrawQueued) return;
        redrawQueued = true;
        requestAnimationFrame(() => {
            redrawQueued = false;
            const map = document.getElementById('map-container');
            if (map?.querySelector('.map-canvas') && map.getClientRects().length > 0) this.refreshMapContent();
        });
    },

    /** Can "On the map" of the house page show the house: it has a point, or its town is on the map. */
    houseOnMapPossible(house: TreeHouse, research: HouseResearch | null): boolean {
        return !!mapHouseLocation(house, DataManager.getData().houses, research) || !!DataManager.getData().places?.[house.townKey];
    },

    /**
     * "On the map" of the house page: the Map tab with the layer on, the house
     * in the middle and its bubble open; a house without a point shows its town.
     */
    showHouseOnMap(house: TreeHouse, research: HouseResearch | null): void {
        const at = mapHouseLocation(house, DataManager.getData().houses, research);
        // To the map: the page and every dialog under it close (as the Houses window's way to the tree).
        this.closeHousePage({ restore: false });
        this.closeHousesWindow(false);
        // Zoomed in until the house stands apart from its town's point; one on the town's point shows the town.
        const town = DataManager.getData().places?.[house.townKey];
        const apart = (z: number): boolean => !town || !at
            || housesApartFromTowns([{ townKey: house.townKey, lat: at.lat, lon: at.lon }], new Map([[house.townKey, town]]), z).length > 0;
        let zoom = Math.min(MAP_HOUSE_ZOOM, HOUSE_MAP_MAX_ZOOM);
        while (zoom < HOUSE_MAP_MAX_ZOOM && !apart(zoom)) zoom++;
        if (!at || !apart(zoom)) { this.showPlaceOnMap(house.townKey); return; }
        SettingsManager.setMapHouses(true);
        // A house of people outside the map's scope: the whole tree.
        const scope = this.mapScopePersons();
        if (scope && !house.personIds.some(id => scope.has(id))) this.rememberMapScope('tree');
        if (this.mapTimeOn) this.setMapTimeOn(false);
        this.mapCenter = { lat: at.lat, lon: at.lon };
        this.mapZoom = zoom;
        this.closeMapPopup();
        TreeRenderer.presetViewMode('map');
        void TreeRenderer.renderAsync().then(() => this.showMapHouse(house.id));
    },

    // ==================== THE HOUSES OF A TOWN ON THE MAP (spec 145 T13) ====================

    /** The town's view now: of the tree shown and outside Migration over time; null: none (one left behind ends). */
    mapTownViewNow(): { townKey: string; town: string; forced: boolean } | null {
        if (townView && (townView.treeId !== (DataManager.getCurrentTreeId() ?? '') || this.mapTimeOn)) townView = null;
        return townView;
    },

    /** The towns of the Houses window with "On the map": a house with a point, or one the research's list says it placed. */
    townsWithHousePointNow(): ReadonlySet<string> {
        this.houseStatesSync();
        const b = this.houseResearchBridge();
        const cache = b ? houseCache(b.base) : null;
        const research = (h: TreeHouse): HouseResearch | null => {
            const row = cache ? this.houseResearchRow(h) : null;
            return row && cache ? cache.get(row.key) ?? null : null;
        };
        return townsWithHousePoint(treeHousesNow().houses, DataManager.getData().houses, research,
            h => this.houseResearchRow(h)?.summary.located === true);
    },

    /**
     * The research's results of a town's houses it placed and that were not read yet: read (two at a time) before the
     * view is framed, at most TOWN_READ_WAIT_MS; what comes later shows as it comes, and frames the town's view
     * again while nobody moved the map. `rest`: the reading still going on after the wait (null: all came).
     */
    async readTownHouseResults(houses: readonly TreeHouse[], townKey: string): Promise<{ rest: Promise<void> | null }> {
        const b = this.houseResearchBridge();
        if (!b) return { rest: null };
        const user = DataManager.getData().houses;
        const cache = houseCache(b.base);
        const todo = houses
            .map(h => ({ h, row: this.houseResearchRow(h) }))
            .filter(x => !!x.row?.id && x.row.summary.located !== false && !cache.get(x.row.key) && !mapHouseLocation(x.h, user, null))
            .map(x => x.row!);
        if (!todo.length) return { rest: null };
        for (const row of todo) {
            asked.set(`${b.base}\u0000${row.key}`, readMark(row));
            inFlight.add(`${b.base}\u0000${row.key}`);
        }
        const work = (async () => {
            const next = async (): Promise<void> => {
                const row = todo.shift();
                if (!row) return;
                const r = await fetchHouse(b.base, row.key);
                readEnded(`${b.base}\u0000${row.key}`, r);
                if (r.ok && r.house.location) {
                    this.refreshMapHouses();
                    this.refitMapTownView(townKey);
                }
                return next();
            };
            await Promise.all(Array.from({ length: READ_AT_ONCE }, next));
        })();
        let done = false;
        void work.then(() => { done = true; this.housePointsRead(); });
        await Promise.race([work, new Promise<void>(resolve => setTimeout(resolve, TOWN_READ_WAIT_MS))]);
        return { rest: done ? null : work };
    },

    /** Is the town's view of `townKey` on the map shown now and still where it framed itself (nobody moved the map)? */
    mapTownViewUntouched(townKey: string): boolean {
        const view = this.mapTownViewNow();
        const f = townView?.frame;
        return !!view && view.townKey === townKey && !!f && TreeRenderer.getViewMode() === 'map'
            && !!this.mapCenter && this.mapCenter.lat === f.lat && this.mapCenter.lon === f.lon && this.mapZoom === f.zoom;
    },

    /** A house of the town's view located later: the view framed on its houses again, unless the map was moved since. */
    refitMapTownView(townKey: string): void {
        if (this.mapTownViewUntouched(townKey)) this.fitMapToTownHouses();
    },

    /**
     * "On the map" of a town in the Houses window (T13): the Map tab framed on the town's houses with a point,
     * those highlighted (the other towns' houses stay), the layer on for this view only, the other layers as
     * they were; the strip over the map says how many have no location. No house with a point: the town's point.
     */
    async showTownHousesOnMap(townKey: string): Promise<void> {
        const own = treeHousesNow().houses.filter(h => h.townKey === townKey);
        if (!own.length) return;
        let { rest } = await this.readTownHouseResults(own, townKey);
        const townPoints = (): MapHousePoint[] =>
            townHousesOnMap(treeHousesNow().houses, townKey, DataManager.getData().houses, h => this.mapHouseResearch(h)).points;
        let points = townPoints();
        const at = DataManager.getData().places?.[townKey];
        // Still reading and no town's point to wait on: the whole reading first.
        if (!points.length && rest && !at) {
            await rest;
            rest = null;
            points = townPoints();
        }
        // To the map: the Houses window closes (as its way to the tree).
        this.closeHousesWindow(false);
        // No house with a point and none coming: the town's point.
        if (!points.length && !rest) { this.showPlaceOnMap(townKey); return; }
        if (this.mapTimeOn) this.setMapTimeOn(false);
        // Houses of people outside the map's scope: the whole tree (as "On the map" of the house page).
        const scope = this.mapScopePersons();
        if (scope && !own.some(h => h.personIds.some(id => scope.has(id)))) this.rememberMapScope('tree');
        townView = {
            treeId: DataManager.getCurrentTreeId() ?? '', townKey, town: own[0].ref.town,
            forced: SettingsManager.getMapHouses() === false, frame: null,
        };
        if (!points.length && at) {
            // The locations come later (a slow bridge): the town's view on the town's point now, framed on the houses
            // as they come (readTownHouseResults); none in the end and the map untouched: the town's point as before.
            this.mapCenter = { lat: at.lat, lon: at.lon };
            this.mapZoom = TOWN_WAIT_ZOOM;
            townView.frame = { lat: at.lat, lon: at.lon, zoom: TOWN_WAIT_ZOOM };
            this.closeMapPopup();
            TreeRenderer.presetViewMode('map');
            await TreeRenderer.renderAsync();
            this.renderMapTownView();
            void rest?.then((): void => {
                if (!this.mapTownViewUntouched(townKey) || townPoints().length) return;
                this.endMapTownView(false);
                this.showPlaceOnMap(townKey);
            });
            return;
        }
        // A first frame (the map's own first frame of every place does not come); the real one once the map has its size.
        this.mapCenter = { lat: points[0].lat, lon: points[0].lon };
        this.mapZoom = TOWN_HOUSE_ZOOM;
        this.closeMapPopup();
        TreeRenderer.presetViewMode('map');
        await TreeRenderer.renderAsync();
        this.fitMapToTownHouses();
    },

    /** Frame the town's houses with a point (townHousesView) in the map as it is now. */
    fitMapToTownHouses(): void {
        const view = this.mapTownViewNow();
        const container = document.getElementById('map-container');
        if (!view || !container) return;
        const { points } = townHousesOnMap(treeHousesNow().houses, view.townKey, DataManager.getData().houses, h => this.mapHouseResearch(h));
        if (!points.length) return;
        const { width, height } = this.mapViewportSize(container);
        // The strip first: the frame keeps clear of the corner with it.
        this.renderMapTownView();
        const free = this.mapTownFreeBox(container, width, height);
        const fit = townHousesView(points, DataManager.getData().places?.[view.townKey], free.width, free.height, free.padding);
        // Centred in the free room, not in the whole map.
        const c = project(fit.center, fit.zoom);
        const dx = free.left + free.width / 2 - width / 2, dy = free.top + free.height / 2 - height / 2;
        this.mapCenter = unproject({ x: c.x - dx, y: c.y - dy }, fit.zoom);
        this.mapZoom = fit.zoom;
        if (townView) townView.frame = { lat: this.mapCenter.lat, lon: this.mapCenter.lon, zoom: this.mapZoom };
        if (!SettingsManager.isMapTilesAcknowledged() || !container.querySelector('.map-canvas')) return;
        this.drawMapTiles(container);
        this.drawMapMarkers(container, this.mapPlaces());
        this.renderMapTownView();
    },

    /**
     * The map's room free of its panels (a town's view frames its houses there): under the top left corner
     * (scope, kinds, the strip), above the status and time bars, left of the zoom buttons. A short room (a phone
     * held sideways with the places bar) keeps a smaller frame's `padding` (down to TOWN_FIT_PADDING_MIN), so the
     * houses stay clear of the panels; only a room too small even for that takes the whole map's height or width back.
     */
    mapTownFreeBox(container: HTMLElement, width: number, height: number): { left: number; top: number; width: number; height: number; padding: number } {
        const box = container.getBoundingClientRect();
        const rectOf = (sel: string): DOMRect | null => {
            const el = container.querySelector<HTMLElement>(sel);
            const r = el && !el.hidden ? el.getBoundingClientRect() : null;
            return r && r.height > 0 && r.width > 0 ? r : null;
        };
        const corner = rectOf('.map-topleft');
        let top = corner ? Math.max(0, corner.bottom - box.top + TOWN_PANEL_GAP) : 0;
        let bottom = height;
        for (const sel of ['.map-status', '.map-timebar']) {
            const r = rectOf(sel);
            if (r) bottom = Math.min(bottom, r.top - box.top - TOWN_PANEL_GAP);
        }
        const controls = rectOf('.map-controls');
        let right = controls ? Math.min(width, controls.left - box.left - TOWN_PANEL_GAP) : width;
        const left = 0;
        if (bottom - top < TOWN_FIT_MIN_ROOM) { top = 0; bottom = height; }
        if (right - left < TOWN_FIT_MIN_ROOM) right = width;
        const w = Math.max(1, right - left), h = Math.max(1, bottom - top);
        return { left, top, width: w, height: h, padding: townFitPadding(w, h) };
    },

    /** End the town's view (the strip's ×, another view than the map); `redraw`: the open map draws without it. */
    endMapTownView(redraw = true): void {
        if (!townView) return;
        townView = null;
        const map = document.getElementById('map-container');
        map?.querySelector('.map-town-view')?.remove();
        if (redraw && map?.querySelector('.map-canvas') && map.getClientRects().length > 0) this.refreshMapContent();
    },

    /**
     * The strip over the map in a town's view (T13): "Houses of <town>", "N houses without a location ›" (or
     * "Houses of the town ›" when every one has a point) back to the Houses window on the town, and × to end the view.
     */
    renderMapTownView(): void {
        const corner = document.querySelector<HTMLElement>('#map-container .map-topleft');
        if (!corner) return;
        const view = this.mapTownViewNow();
        let box = corner.querySelector<HTMLElement>('.map-town-view');
        if (!view) { box?.remove(); return; }
        const H = strings.houses;
        const { without } = townHousesOnMap(treeHousesNow().houses, view.townKey, DataManager.getData().houses, h => this.mapHouseResearch(h));
        if (!box) {
            box = document.createElement('div');
            box.className = 'map-town-view';
            box.setAttribute('role', 'group');
            box.addEventListener('click', e => {
                const t = e.target as HTMLElement;
                const now = this.mapTownViewNow();
                if (!now) return;
                if (t.closest('.map-town-view-x')) { this.endMapTownView(); return; }
                if (t.closest('.map-town-view-list')) this.showTownHouses(now.town);
            });
            corner.appendChild(box);
        }
        box.setAttribute('aria-label', H.townMapTitle(view.town));
        box.innerHTML = `<span class="map-town-view-mark" aria-hidden="true">⌂</span>`
            + `<span class="map-town-view-name" title="${esc(H.townMapTitle(view.town))}">${esc(H.townMapTitle(view.town))}</span>`
            + `<button type="button" class="map-link map-town-view-list" title="${esc(H.townMapList)}">${esc(without > 0 ? H.townMapWithout(without) : H.townHouses)}</button>`
            + `<button type="button" class="map-town-view-x" aria-label="${esc(H.townMapClose)}" title="${esc(H.townMapClose)}">×</button>`;
    },
});

