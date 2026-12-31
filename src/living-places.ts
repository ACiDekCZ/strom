/**
 * The keys of a tree's places and houses after their texts changed (the
 * names of the living shortened in a protected copy, living-texts.ts; the way
 * back of a returned share is shared-place-keys.ts). A place's text is its key too (placeKey): the
 * locations, the research's places, other names, the houses and the frames
 * and rules naming one go with the text, so the map and the tables of the copy
 * hold and no key keeps the words the text lost.
 */

import type { HouseId, HouseUserData, PlaceGeo, StromData } from './types.js';
import { forEachPlaceFact, placeKey } from './places.js';
import { houseContext, houseIdOf, houseOfFact, isHouseId, mergeIncomingHouses, type HouseContext, type TreeHouse } from './houses.js';

/** A fact's place and house; `ref`: the fact, the same in every copy of a tree. */
export interface Spot { ref: string; place: string; key: string; house: HouseId | null }

/** The place and the house of each fact. */
export type PlaceSpots = readonly Spot[];

const houseAt = (place: string, house: string | undefined, ctx: HouseContext): HouseId | null => {
    const ref = houseOfFact({ place, house }, ctx);
    return ref && houseIdOf(ref.town, ref.house);
};

export function placeSpots(data: StromData): PlaceSpots {
    const ctx = houseContext(data);
    const read = new Map<string, HouseId | null>();
    const out: Spot[] = [];
    forEachPlaceFact(data, f => {
        const place = f.place ?? '';
        const at = `${place}\u0000${f.house ?? ''}`;
        let house = read.get(at);
        if (house === undefined) read.set(at, house = houseAt(place, f.house, ctx));
        out.push({ ref: f.ref, place, key: placeKey(place), house });
    });
    return out;
}

/** Where the keys and the texts of the places went; a key that stays used under its own name is not among them. */
export interface PlaceMoves {
    /** The new keys of a place's key; none: the place is gone. */
    place: (key: string) => readonly string[];
    house: (id: HouseId) => readonly HouseId[];
    text: (text: string) => string;
}

function add<K, V>(map: Map<K, Set<V>>, key: K, value: V | null): void {
    const set = map.get(key) ?? map.set(key, new Set()).get(key)!;
    if (value !== null) set.add(value);
}

/**
 * How a key says a text (`scrub`): a name joined by a hyphen
 * ("jitka-kvrdlisova") is in small letters one word of a key, so it is read
 * with a space too.
 */
export function keyScrub(scrub: (text: string) => string): (key: string) => string {
    return key => {
        const now = scrub(key);
        if (now !== key || !/[-‐]/.test(key)) return now;
        const spaced = key.replace(/[-‐]/g, ' '), said = scrub(spaced);
        return said === spaced ? key : said;
    };
}

/**
 * The moves between two readings of the same facts, a tree's and its
 * protected copy's (`scrub`): what no fact has is told by its own words, a
 * key that names someone is gone unless one of `texts` (places of facts the
 * copy no longer has) says where it went.
 */
export function placeMoves(before: PlaceSpots, after: PlaceSpots, scrub: (text: string) => string, texts: Iterable<{ place: string; house?: string }>, ctx: HouseContext): PlaceMoves {
    const byKey = keyScrub(scrub);
    const places = new Map<string, Set<string>>(), houses = new Map<HouseId, Set<HouseId>>(), names = new Map<string, string>();
    const now = new Map(after.map(s => [s.ref, s]));
    for (const b of before) {
        const a = now.get(b.ref);
        if (!a) continue;
        if (b.key) add(places, b.key, a.key || null);
        if (b.house) add(houses, b.house, a.house);
        if (b.place !== a.place) names.set(b.place, a.place);
    }
    for (const t of texts) {
        const key = placeKey(t.place), now = scrub(t.place), house = t.house && scrub(t.house);
        if (now === t.place && house === t.house) continue;
        if (key && !places.has(key)) add(places, key, placeKey(now) || null);
        const id = houseAt(t.place, t.house, ctx);
        if (id && !houses.has(id)) add(houses, id, houseAt(now, house, ctx));
    }
    return {
        place: key => {
            const to = places.get(key);
            return to ? [...to] : byKey(key) === key ? [key] : [];
        },
        house: id => {
            const to = houses.get(id);
            return to ? [...to] : byKey(id) === id ? [id] : [];
        },
        text: text => names.get(text) ?? byKey(text),
    };
}

/** The places' record (a location, a reference…) under the new keys; two that differ under one key: `join`, else neither. */
function moveKeys<T>(record: Record<string, T> | undefined, to: (key: string) => readonly string[], join?: (a: T, b: T) => T,
    same: (a: T, b: T) => boolean = (a, b) => a === b): Record<string, T> | undefined {
    if (!record) return undefined;
    const out: Record<string, T> = {};
    const clash = new Set<string>();
    const moved: [string, T][] = [];
    // What stays where it was comes first and wins.
    for (const [key, value] of Object.entries(record)) for (const k of to(key)) if (k === key) out[k] = value; else moved.push([k, value]);
    const own = new Set(Object.keys(out));
    for (const [k, value] of moved) {
        if (!(k in out)) { if (!clash.has(k)) out[k] = structuredClone(value); continue; }
        if (join) out[k] = join(out[k]!, value);
        else if (!own.has(k) && !same(out[k]!, value)) { delete out[k]; clash.add(k); }
    }
    return Object.keys(out).length ? out : undefined;
}

type PlaceParts = Pick<StromData, 'places' | 'placeRefs' | 'placeAliases' | 'placesMissed' | 'placeRecords' | 'houses' | 'media'
    | 'personLists' | 'tableViews' | 'qualityDismissed' | 'healthReports'>;

/** Fields of a place's record and of a rule that are no words. */
export const NOT_WORDS = new Set(['id', 'at', 'url', 'parent', 'kind', 'lang', 'origin', 'keptAt', 'updated']);

/** Everything of `data` keyed or named by a place or a house, moved. Mutates `data`. */
export function movePlaces(data: PlaceParts, moves: PlaceMoves): void {
    const put = <K extends keyof PlaceParts>(key: K, value: PlaceParts[K]): void => { if (value) data[key] = value; else delete data[key]; };
    /** The words of a value of any shape; a key of a place or a house in it is the moved one. */
    const said = <T>(value: T, field = ''): T => {
        if (typeof value === 'string') {
            if (!value || NOT_WORDS.has(field)) return value;
            if (field === 'placeKey') return (moves.place(value)[0] ?? placeKey(moves.text(value))) as T;
            if (isHouseId(value)) return (moves.house(value)[0] ?? moves.text(value)) as T;
            const to = moves.place(value);
            return (to.length && !to.includes(value) ? to[0]! : moves.text(value)) as T;
        }
        if (Array.isArray(value)) return value.map(v => said(v, field)) as T;
        if (!value || typeof value !== 'object') return value;
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, said(v, k)])) as T;
    };
    // The same point found under two texts is one, whoever put it there.
    const point = (a: PlaceGeo, b: PlaceGeo): boolean => a.lat === b.lat && a.lon === b.lon;
    const places = data.places && Object.fromEntries(Object.entries(data.places).map(([k, v]) => [k, said(v)]));
    put('places', moveKeys(places, moves.place, undefined, point));
    put('placeRefs', moveKeys(data.placeRefs, moves.place));
    const names = (a: string[], b: string[]): string[] => [...new Set([...a, ...b])];
    const aliases = data.placeAliases && Object.fromEntries(Object.entries(data.placeAliases).map(([k, v]) => [k, names(v.map(moves.text), [])]));
    put('placeAliases', moveKeys(aliases, moves.place, names));
    const missed = data.placesMissed && Object.fromEntries(Object.entries(data.placesMissed).map(([k, v]) => [k, said(v)]));
    put('placesMissed', moveKeys(missed, moves.place, a => a));
    if (data.placeRecords) data.placeRecords = Object.fromEntries(Object.entries(data.placeRecords).map(([k, v]) => [k, said(v)]));
    if (data.houses) {
        const other = (id: HouseId, list: HouseId[] | undefined): HouseId[] => [...new Set((list ?? []).flatMap(moves.house))].filter(x => x !== id);
        let out: Record<HouseId, HouseUserData> | undefined;
        const entries = Object.entries(data.houses).flatMap(([from, entry]) => moves.house(from).map(id => ({ from, id, entry })));
        // A house that stays is first: what is said about it wins.
        entries.sort((a, b) => Number(a.from !== a.id) - Number(b.from !== b.id));
        for (const { id, entry } of entries) {
            const next: HouseUserData = { ...entry };
            if (next.name) next.name = moves.text(next.name);
            // The author of a picture without a licence; with one the author has to be named as they are.
            for (const f of ['portraitSource', 'topViewSource'] as const) {
                const source = next[f];
                if (source?.credit && !source.license) next[f] = { ...source, credit: moves.text(source.credit) };
            }
            for (const f of ['merged', 'split'] as const) {
                const list = other(id, next[f]);
                if (list.length) next[f] = list; else delete next[f];
            }
            if (!out?.[id]) { (out ??= {})[id] = next; continue; }
            out = mergeIncomingHouses(out, { [id]: next }) ?? out;
        }
        put('houses', out);
    }
    for (const m of Object.values(data.media ?? {})) {
        for (const r of (m.regions ?? []) as { houseId?: string; suggestHouseId?: string }[]) {
            for (const f of ['houseId', 'suggestHouseId'] as const) {
                const id = r[f];
                if (!id || !isHouseId(id)) continue;
                const to = moves.house(id)[0];
                if (to) r[f] = to; else delete r[f];
            }
        }
    }
    for (const list of data.personLists ?? []) {
        for (const f of ['rule', 'custom', 'customUnknown'] as const) if (list[f]) (list as unknown as Record<string, unknown>)[f] = said(list[f]);
    }
    if (data.tableViews) data.tableViews = said(data.tableViews);
    if (data.qualityDismissed) data.qualityDismissed = said(data.qualityDismissed);
    if (data.healthReports) data.healthReports = said(data.healthReports);
}

// ─── The protected copy for those who hold the tree's own places ─────────────

const shownText = new WeakMap<object, (text: string) => string>();

/** Remember how a protected copy writes the places (protectForOutput). */
export function setShownPlaces(copy: StromData, text: (text: string) => string): void { shownText.set(copy, text); }

/** The same of a copy made further of `from`. */
export function keepShownPlaces(from: StromData, copy: StromData): void {
    const text = shownText.get(from);
    if (text) shownText.set(copy, text);
}

/** A place's or an address' text of the tree as its protected copy `copy` writes it. */
export function shownPlace(copy: StromData, text: string): string {
    return shownText.get(copy)?.(text) ?? text;
}

/** A house of the tree as its protected copy names it, under the copy's own id; the same object when nothing changes. */
export function shownHouse(copy: StromData, house: TreeHouse): TreeHouse {
    const say = shownText.get(copy);
    if (!say) return house;
    const ref = { town: say(house.ref.town), house: say(house.ref.house) };
    const text = say(house.text), name = house.name && say(house.name);
    const numbers = house.numbers.map(n => { const h = say(n.house); return h === n.house ? n : { ...n, house: h }; });
    const same = ref.town === house.ref.town && ref.house === house.ref.house && text === house.text;
    if (same && name === house.name && numbers.every((n, i) => n === house.numbers[i])) return house;
    return {
        ...house, ref, text, numbers, ...(name ? { name } : {}),
        ...(same ? {} : { id: houseIdOf(ref.town, text), townKey: placeKey(ref.town) }),
    };
}
