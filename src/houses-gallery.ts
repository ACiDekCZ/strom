/**
 * The house gallery (spec 145 T29): the houses' portraits by town, as the app's page and the outputs' page show
 * them. Pure functions, no DOM.
 */

import type { HouseId, HousePortraitSource, HouseUserData, StromData } from './types.js';
import { houseLabel, houseTitle, type TreeHouse } from './houses.js';
import { houseTownGroups, type HouseDoneOf, type HousesSort } from './houses-view.js';
import { houseFilePortrait, houseWalkHouses } from './house-page.js';
import type { HouseResearch } from './house-bridge.js';
import { placeKey } from './places.js';
import type { ProtectedPersonPageTree } from './person-page.js';
import { protectedHouseOutputs } from './person-page.js';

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
            const user = data.houses?.[h.id];
            if (!user?.portrait) continue;
            items.push(itemOf(h, user, user.portrait, user.portraitSource));
        }
        if (!items.length) { rest++; continue; }
        count += items.length;
        towns.push({ townKey: g.townKey, town: g.town, all: g.total, items, missing: g.total - items.length, walkN: walk.get(g.townKey) ?? 0 });
    }
    return { towns, restTowns: town ? 0 : rest, count };
}

/**
 * The picture of a house's enlargement (O2): in the app its own photo (at most 1600 px, whole), else the research's
 * picture it was cut from (`research`: its 512 px preview from the bridge, when the research runs), else the
 * portrait; in a file the portrait only. `capTwice`: the 256 px portrait, shown at most twice its size.
 */
export function galleryZoomSource(user: HouseUserData | undefined, mode: 'app' | 'file'): { src: string; research?: { sha: string }; capTwice: boolean } | null {
    if (!user?.portrait) return null;
    if (mode === 'app' && user.photo) return { src: user.photo, capTwice: false };
    const from = user.portraitSource?.from;
    if (mode === 'app' && from?.kind === 'research') return { src: user.portrait, research: { sha: from.sha.toLowerCase() }, capTwice: true };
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
    const towns: GalleryTown[] = [];
    let count = 0;
    for (const g of groups) {
        const items: GalleryItem[] = [];
        for (const h of [...g.houses, ...g.more]) {
            const user = tree.houses?.[h.id];
            const shown = houseFilePortrait(user, opts);
            if (!shown) continue;
            items.push(itemOf(h, user, shown.src, shown.source));
        }
        if (!items.length) continue;
        count += items.length;
        towns.push({ townKey: g.townKey, town: g.town, all: items.length, items, missing: 0, walkN: 0 });
    }
    return { towns, restTowns: 0, count };
}
