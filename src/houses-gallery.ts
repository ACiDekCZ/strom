/**
 * The house gallery (spec 145 T29): the houses' portraits by town, as the app's page and the outputs' page show
 * them. Pure functions, no DOM.
 */

import type { HouseId, HousePortraitSource, HouseUserData, PersonId, StromData } from './types.js';
import { collectHouses, houseLabel, houseTitle, type TreeHouse } from './houses.js';
import { outputHouses } from './house-events.js';
import { protectedHouseIds } from './privacy.js';
import { houseTownGroups, type HouseDoneOf, type HousesSort } from './houses-view.js';
import { houseFilePortrait, houseWalkHouses } from './house-page.js';
import type { HouseResearch } from './house-bridge.js';
import { placeKey } from './places.js';
import type { Language } from './strings.js';
import type { ProtectedPersonPageTree } from './person-page.js';
import { protectedHouseOutputs } from './person-page.js';
import { withPoolRefsReplaced } from './image-expand.js';
import { housePrivacyContext } from './house-privacy.js';
import { galleryExtrasEmpty, houseGalleryOutputExtras, type GalleryExtras } from './houses-gallery-extras.js';

/** A house of the gallery: its number, its name after the farm, its picture. */
export interface GalleryItem {
    id: HouseId;
    /** The house's number as the Houses list writes it ("čp.\u00a047", houseLabel). */
    label: string;
    /** "Lomnava čp.\u00a047" (houseTitle): the tile's and the enlargement's name. */
    title: string;
    /** The name after the farm, when it has one. */
    name?: string;
    /** The portrait (the app: the tree's, a pool reference too; an output: a data URL). */
    src: string;
    /** A view from above or a street snapshot, not a photo. */
    view?: 'map' | 'street';
    /** A picture for private use only (spec 145 T15). */
    privateUse?: true;
    /** Where the shown picture comes from (the enlargement's line of its source). */
    source?: HousePortraitSource;
    /**
     * An output's additions to the enlargement (spec 145 T32): the street view, the house's other pictures and its
     * pictures' links, by the output's rules; none: nothing added (the app reads them when the picture is large).
     */
    extras?: GalleryExtras;
}

export interface GalleryTown {
    townKey: string;
    town: string;
    /** Every house of the town in the tree (the heading's count; an output: its tiles). */
    all: number;
    items: GalleryItem[];
    /** The town's houses without a portrait (every one, not only a filter's). */
    missing: number;
    /** The houses "Go through the town's houses" visits (houseWalkHouses); 0 without `researchOf`. */
    walkN: number;
}

export interface GalleryModel {
    towns: GalleryTown[];
    /** Towns of the tree with no house picture at all (the whole gallery's last line); 0 for one town. */
    restTowns: number;
    /** The tiles. */
    count: number;
}

export interface GalleryModelOptions {
    /** One town only (its placeKey or its name). */
    town?: string | null;
    /** The Houses window's sort (none: by number). */
    sort?: HousesSort;
    doneOf?: HouseDoneOf;
    lang?: string;
    /** The research's results, for the walk's houses with a point; none: `walkN` 0. */
    researchOf?: (house: TreeHouse) => HouseResearch | null | undefined;
    /** A house as the app shows it, with the research's picture until it has a portrait (spec 145 T38); none: as the tree says. */
    shownOf?: (house: TreeHouse) => HouseUserData | undefined;
}

function itemOf(h: TreeHouse, user: HouseUserData | undefined, src: string, source: HousePortraitSource | undefined): GalleryItem {
    const name = (user?.name ?? h.name ?? '').trim();
    return {
        id: h.id, label: houseLabel(h.text), title: houseTitle(h), src,
        ...(name ? { name } : {}), ...(source?.view ? { view: source.view } : {}), ...(source?.private ? { privateUse: true as const } : {}),
        ...(source ? { source } : {}),
    };
}

/**
 * The app's gallery (§1, §4): the towns in the Houses list's order (most houses first, then by name), in each the
 * houses with a portrait (O1: a view from above too) in the list's order, those below the threshold after; a town
 * without one left out (counted in `restTowns` of the whole gallery). One pass over `houses`.
 */
export function galleryModel(data: StromData, houses: readonly TreeHouse[], opts: GalleryModelOptions = {}): GalleryModel {
    const town = opts.town ? placeKey(opts.town) : '';
    const sort: HousesSort = opts.sort === 'researched' && !opts.doneOf ? 'number' : opts.sort ?? 'number';
    const groups = houseTownGroups(houses, { query: '', onlyHistory: false, ...(town ? { town } : {}) }, sort, undefined, opts.lang, opts.doneOf).groups;
    const walk = new Map<string, number>();
    if (opts.researchOf) {
        const list = town ? houses.filter(h => h.townKey === town) : houses;
        for (const h of houseWalkHouses(list, data, opts.researchOf)) walk.set(h.townKey, (walk.get(h.townKey) ?? 0) + 1);
    }
    const towns: GalleryTown[] = [];
    let rest = 0;
    let count = 0;
    for (const g of groups) {
        const items: GalleryItem[] = [];
        for (const h of [...g.houses, ...g.more]) {
            const user = opts.shownOf ? opts.shownOf(h) : data.houses?.[h.id];
            if (!user?.portrait) continue;
            items.push(itemOf(h, user, user.portrait, user.portraitSource));
        }
        if (!items.length) { rest++; continue; }
        count += items.length;
        towns.push({ townKey: g.townKey, town: g.town, all: g.total, items, missing: g.total - items.length, walkN: walk.get(g.townKey) ?? 0 });
    }
    return { towns, restTowns: town ? 0 : rest, count };
}

/** A house's item for the viewer outside the gallery (the map's house bubble, 1219): null without a portrait. */
export function galleryItemOf(user: HouseUserData | undefined, house: TreeHouse): GalleryItem | null {
    return user?.portrait ? itemOf(house, user, user.portrait, user.portraitSource) : null;
}

/** The side of the research's preview the app's enlargement shows of a picture (the bridge's largest, 512 px). */
export const GALLERY_RESEARCH_PREVIEW_PX = 512;

/**
 * The picture of a house's enlargement (O2): in the app its own photo (at most 1600 px, whole), else the research's
 * picture it was cut from (`research`: its 512 px preview from the bridge, when the research runs) while the portrait
 * is smaller than that preview (`portraitSide`, its side in pixels when known: a portrait of 256 px from before;
 * one cut up to 1200 px, spec 145 T30, shows itself), else the portrait; in a file the portrait only. `capTwice`:
 * the portrait, shown at most twice its size.
 */
export function galleryZoomSource(user: HouseUserData | undefined, mode: 'app' | 'file', portraitSide: number | null = null): { src: string; research?: { sha: string }; capTwice: boolean } | null {
    if (!user?.portrait) return null;
    if (mode === 'app' && user.photo) return { src: user.photo, capTwice: false };
    const from = user.portraitSource?.from;
    const sharp = portraitSide !== null && portraitSide >= GALLERY_RESEARCH_PREVIEW_PX;
    if (mode === 'app' && from?.kind === 'research' && !sharp) return { src: user.portrait, research: { sha: from.sha.toLowerCase() }, capTwice: true };
    return { src: user.portrait, capTwice: true };
}

/** What an output's gallery is made from: a set's protected tree, its house pages and its choices (§7). */
export interface GalleryOutputInput {
    protectedTree: ProtectedPersonPageTree;
    /** The house pages of the output (absent or empty: none, no gallery). */
    houseSlug?: ReadonlyMap<HouseId, string>;
    /** Pictures for private use left out (an output for others). */
    privatePictures?: boolean;
    options: { now: Date; lang: string; photos: string };
    /** The research's results of the houses read before the output (spec 145 T6): the enlargements' additions (T32). */
    houseResearch?: ReadonlyMap<HouseId, HouseResearch>;
    /** "Web photos in outputs" (spec 145 T8): false links the house's pictures only. */
    webPhotos?: boolean;
    /** The research's stored pictures of the houses put in (sha → data URL). */
    houseStoredPictures?: ReadonlyMap<string, string>;
    /** "House location and map" (spec 145 T10): false, no street view. */
    houseLocations?: boolean;
}

/**
 * An output's gallery (§7, §8): only the houses with a page in the output, each with the very picture its page shows
 * (houseFilePortrait); none without the group of photos. A town counts its tiles; nothing about the houses without
 * a picture.
 */
export function galleryOutputModel(set: GalleryOutputInput): GalleryModel {
    const empty: GalleryModel = { towns: [], restTowns: 0, count: 0 };
    if (!set.houseSlug?.size || set.options.photos === 'none') return empty;
    const tree = set.protectedTree.tree;
    const houses = protectedHouseOutputs(set.protectedTree, set.options.now).houses.map(h => h.house).filter(h => set.houseSlug!.has(h.id));
    const groups = houseTownGroups(houses, { query: '', onlyHistory: false }, 'number', undefined, set.options.lang).groups;
    const opts = set.privatePictures === false ? { privatePictures: false } : {};
    // Who is living judged on the whole tree, also when the set leaves them out (as its house pages).
    const prot = set.protectedTree;
    const whole = (prot.omit?.whole ?? prot.lineages).data;
    const ctx = housePrivacyContext(whole, set.options.now);
    // The houses' people as the whole tree knows them (the protected tree may leave the living's facts out).
    let wholeHouses: Map<HouseId, TreeHouse> | null = null;
    const people = (id: HouseId): readonly PersonId[] => {
        if (whole === tree) return [];
        wholeHouses ??= new Map(collectHouses(whole).map(h => [h.id, h]));
        return wholeHouses.get(id)?.personIds ?? [];
    };
    const stored = set.houseStoredPictures;
    const towns: GalleryTown[] = [];
    let count = 0;
    for (const g of groups) {
        const items: GalleryItem[] = [];
        for (const h of [...g.houses, ...g.more]) {
            const user = tree.houses?.[h.id];
            const shown = houseFilePortrait(user, opts);
            if (!shown) continue;
            const extras = houseGalleryOutputExtras(tree, h, set.houseResearch?.get(h.id) ?? null, {
                lang: set.options.lang as Language, now: set.options.now, ctx, people: people(h.id),
                ...(set.houseLocations === false ? { location: false } : {}),
                ...(set.webPhotos === false ? { webPhotos: false } : {}),
                ...(set.privatePictures === false ? { privatePictures: false } : {}),
                ...(stored?.size && set.webPhotos !== false ? { stored: (sha: string) => stored.get(sha.toLowerCase()) ?? null } : {}),
            });
            items.push({ ...itemOf(h, user, shown.src, shown.source), ...(galleryExtrasEmpty(extras) ? {} : { extras }) });
        }
        if (!items.length) continue;
        count += items.length;
        towns.push({ townKey: g.townKey, town: g.town, all: items.length, items, missing: 0, walkN: 0 });
    }
    return { towns, restTowns: 0, count };
}

/**
 * How many houses the saved file holds (drobnosti 19 Dec 2026, N1 of the 1219-davka-340b1 check): galleryFileModel's
 * count before the pictures are loaded whole — a picture of the image pool counts as there (its file takes it whole).
 * The dialog of Save HTML says this number, not the window's.
 */
export function galleryFileCount(data: StromData, model: GalleryModel, opts: { privatePictures: boolean; now: Date }): number {
    const houses = data.houses ? withPoolRefsReplaced(data.houses, () => 'data:,') : data.houses;
    return galleryFileModel({ ...data, houses }, model, opts).count;
}

/** What the saved gallery is made with (§5; spec 145 T32: the enlargements' additions with `researchOf`). */
export interface GalleryFileOptions {
    privatePictures: boolean;
    now: Date;
    /** The research's result of a house (read before the save); none: the enlargements add nothing. */
    researchOf?: (house: TreeHouse) => HouseResearch | null;
    lang?: Language;
    /** "House location and map" of outputs: false, no street view. */
    location?: boolean;
    /** "Web photos in outputs": false links the house's pictures only. */
    webPhotos?: boolean;
    /** The research's stored pictures put in (sha → data URL). */
    stored?: (sha: string) => string | null;
}

/**
 * The gallery the Houses window saves (§5): of the app's `model` only the houses the outputs show (outputHouses: a
 * house of only the living or of people of the last ~100 years is not in it, its address and picture are about
 * them; N1 of the 1219 check), a protected house without its name after the farm (protectedHouseIds), each with
 * the picture a saved file shows (houseFilePortrait: one for private use only with `privatePictures`, else its view
 * from above, else the house is left out). `data`: the tree with its images whole.
 */
export function galleryFileModel(data: StromData, model: GalleryModel, opts: GalleryFileOptions): GalleryModel {
    const out = outputHouses(data, collectHouses(data), opts.now);
    const shown = new Set<string>(out.map(h => h.house.id));
    const byId = new Map(out.map(h => [h.house.id, h.house] as const));
    const ctx = opts.researchOf ? housePrivacyContext(data, opts.now) : null;
    const nameless = protectedHouseIds(data, opts.now.getFullYear());
    const towns: GalleryTown[] = [];
    let count = 0;
    for (const t of model.towns) {
        const items: GalleryItem[] = [];
        for (const it of t.items) {
            if (!shown.has(it.id)) continue;
            const pic = houseFilePortrait(data.houses?.[it.id], opts.privatePictures ? {} : { privatePictures: false });
            if (!pic) continue;
            const { view: _v, privateUse: _p, source: _s, extras: _x, name, ...rest } = it;
            const house = byId.get(it.id);
            const extras = ctx && house ? houseGalleryOutputExtras(data, house, opts.researchOf!(house), {
                lang: opts.lang ?? 'en', now: opts.now, ctx,
                ...(opts.location === false ? { location: false } : {}),
                ...(opts.webPhotos === false ? { webPhotos: false } : {}),
                ...(opts.privatePictures ? {} : { privatePictures: false }),
                ...(opts.stored ? { stored: opts.stored } : {}),
            }) : null;
            items.push({
                ...(extras && !galleryExtrasEmpty(extras) ? { extras } : {}),
                ...rest, src: pic.src,
                ...(name && !nameless.has(it.id) ? { name } : {}),
                ...(pic.source?.view ? { view: pic.source.view } : {}),
                ...(pic.source?.private ? { privateUse: true as const } : {}),
                ...(pic.source ? { source: pic.source } : {}),
            });
        }
        if (!items.length) continue;
        count += items.length;
        towns.push({ ...t, all: items.length, items, missing: 0, walkN: 0 });
    }
    return { towns, restTowns: 0, count };
}
