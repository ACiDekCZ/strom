/**
 * What a share that comes back says of the tree's places and houses under
 * the words the share wrote for them (B078: a living person's name shortened
 * in a place's text, so in its key too, living-places.ts).
 *
 * - What says the same as the share did is the tree's own again, never a
 *   change: the relative did not touch it.
 * - What the relative changed goes to the tree's own key when only one place
 *   (house) of the tree was written so.
 * - A key several places of the tree were written with ("u J. K., Quenby" of
 *   two people) is never guessed: the tree keeps its own of each, and the
 *   change is told (`Untaken`).
 * - The tree may have changed since the share (a death, a new name, a place
 *   rewritten or deleted), so a key of several may read as one of one place
 *   today. The share as it was sent (`Sent`) says which facts had the key:
 *   when they are at different places now, or one cannot be found, the key is
 *   of nobody.
 */

import type { Attachment, HouseId, HouseUserData, PersonList, PhotoRegion, PlaceGeo, StromData } from './types.js';
import { collectHouses, houseNamedTitle, houseOfId, isHouseId, type TreeHouse } from './houses.js';
import { placeKey } from './places.js';
import { NOT_WORDS, placeSpots, type PlaceSpots } from './living-places.js';

/** A change of the relative the tree does not take, as nobody can tell which place it is of. */
export interface Untaken {
    kind: 'place' | 'house' | 'list' | 'media';
    /** The tree's own key, id or record. */
    id: string;
    name: string;
    field: 'location' | 'houseName' | 'moreInfo';
    tree: string;
    theirs: string;
}

/** A tree's facts, and the same facts as each way of a share wrote them; `copies`: the whole of those copies, to know what is as it was shared. */
export interface SharedAs { own: PlaceSpots; shown: readonly PlaceSpots[]; copies: readonly StromData[] }

/** The share as it was sent: its facts' places, in each way its copies wrote them; `names`: how it wrote those the tree names otherwise. */
export interface Sent { spots: PlaceSpots; shown: readonly PlaceSpots[]; names: readonly string[] }

const same = (a: unknown, b: unknown): boolean => a === b || stable(a) === stable(b);
function stable(v: unknown): string {
    if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? '';
    if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
}

/** Which of the tree's own keys each key of the copies stands for; only the keys the copies wrote otherwise. */
export class SharedKeys {
    private readonly places = new Map<string, Set<string>>();
    private readonly houses = new Map<HouseId, Set<HouseId>>();
    private readonly texts = new Map<string, string>();
    /** The shortened keys the share as it was sent does not say one place of. */
    private readonly unsure = new Set<string>();

    /** `own`: the facts as the tree has them; `shown`: the same facts as a copy wrote them. */
    add(own: PlaceSpots, shown: PlaceSpots): void {
        const mine = new Map(own.map(s => [s.ref, s]));
        const note = <K>(map: Map<K, Set<K>>, from: K, to: K): void => { (map.get(from) ?? map.set(from, new Set()).get(from)!).add(to); };
        for (const s of shown) {
            const o = mine.get(s.ref);
            if (!o) continue;
            if (s.key && o.key) note(this.places, s.key, o.key);
            if (s.house && o.house) note(this.houses, s.house, o.house);
            if (s.place !== o.place && !this.texts.has(s.place)) this.texts.set(s.place, o.place);
        }
    }

    /**
     * The shortened keys by the share as it was sent: each fact that had one
     * then is at some place of the tree now (`own`). One whose fact is gone,
     * or that no fact had then, is not known to be of one place; nor is one
     * no share of the tree as it is now would write so. Only
     * shortened keys: a place shared as it is and corrected since is no guess.
     */
    sentAs(own: PlaceSpots, sent: Sent): void {
        const now = new Map(own.map(s => [s.ref, s])), before = new Map(sent.spots.map(s => [s.ref, s]));
        const names = sent.names.map(n => placeKey(n)).filter(n => n.length > 2);
        const named = (key: string): boolean => {
            const words = ` ${key.replace('|', ' ')} `;
            return names.some(n => words.includes(` ${n} `));
        };
        const read = <K extends string>(map: Map<K, Set<K>>, of: (s: PlaceSpots[number]) => K | null): void => {
            const short = new Set([...map].filter(([k, to]) => [...to].some(x => x !== k)).map(([k]) => k));
            const said = new Set<K>();
            for (const shown of [sent.spots, ...sent.shown]) {
                for (const s of shown) {
                    const key = of(s), was = before.get(s.ref);
                    if (!key || !(short.has(key) || (was && of(was) !== key) || named(key))) continue;
                    said.add(key);
                    const at = now.get(s.ref), to = at && of(at);
                    if (to) (map.get(key) ?? map.set(key, new Set()).get(key)!).add(to);
                    // Nothing tells that the fact's place of now is the one that was shared: it may have been rewritten.
                    if (!to || (!short.has(key) && to !== key && to !== (was && of(was)))) this.unsure.add(key);
                }
            }
            for (const key of short) if (!said.has(key)) this.unsure.add(key);
        };
        read(this.places, s => s.key || null);
        read(this.houses, s => s.house);
    }

    /** Whether the share as it was sent leaves open whose the key was. */
    isUnsure(key: string): boolean { return this.unsure.has(key); }

    /**
     * The keys of the tree: one it speaks of (a fact or not) stands for
     * itself too; one it does not is only the share's word (a baseline kept
     * as it was sent names its places so).
     */
    known(places: ReadonlySet<string>, houses: ReadonlySet<string>): void {
        const settle = <K extends string>(map: Map<K, Set<K>>, own: ReadonlySet<string>): void => {
            for (const [k, to] of map) if (own.has(k)) to.add(k); else if (to.size > 1) to.delete(k);
        };
        settle(this.places, places);
        settle(this.houses, houses);
    }

    /** The tree's own places a key was written for; null: the key is no other than itself. */
    place(key: string): readonly string[] | null { return this.unsure.has(key) ? [...this.places.get(key) ?? []] : others(this.places.get(key), key); }
    house(id: string): readonly HouseId[] | null { return this.unsure.has(id) ? [...this.houses.get(id as HouseId) ?? []] : others(this.houses.get(id as HouseId), id as HouseId); }
    /** The tree's own places written with a key of several. */
    mixed(): Set<string> { return new Set([...this.places.values()].filter(to => to.size > 1).flatMap(to => [...to])); }
    /** A place's text as the tree has it. */
    text(text: string): string { return this.texts.get(text) ?? text; }
}

const others = <K>(to: ReadonlySet<K> | undefined, key: K): readonly K[] | null => !to || (to.size === 1 && to.has(key)) ? null : [...to];

const point = (g: PlaceGeo | undefined): string => g ? `${g.lat}, ${g.lon}` : '';
const spot = (l: HouseUserData['location']): string => l ? `${l.lat}, ${l.lng}` : '';
/** A value that is no text to show (a rule, a crop, joined houses). */
const SOMETHING = '…';

type PlaceParts = Partial<Pick<StromData, 'places' | 'placeRefs' | 'placeAliases' | 'placesMissed' | 'placeRecords' | 'houses' | 'media'
    | 'personLists' | 'tableViews' | 'qualityDismissed' | 'healthReports'>>;

/** The way back of one share: `tree` whose own words hold, `shared` the trees a share of it may show, each with its copies, `sent` the share as it was. */
export class SharedBack {
    readonly untaken: Untaken[] = [];
    readonly keys: SharedKeys;
    private readonly copies: readonly StromData[];
    /** The keys of each fact as a copy wrote it (`ref`, key). */
    private readonly shown = new Set<string>();
    private readonly own: PlaceParts;
    private readonly ownPlaces: ReadonlySet<string>;
    private readonly ownHouses: ReadonlySet<string>;
    private houseList: TreeHouse[] | null = null;
    private placeNames: Map<string, string> | null = null;

    constructor(private readonly tree: StromData, shared: readonly SharedAs[], private readonly sent: Sent | null = null) {
        this.own = tree;
        this.copies = shared.flatMap(s => s.copies);
        this.keys = new SharedKeys();
        for (const s of shared) for (const shown of s.shown) {
            this.keys.add(s.own, shown);
            for (const x of shown) for (const k of [x.key, x.house]) if (k) this.shown.add(`${x.ref}\u0000${k}`);
        }
        const spots = placeSpots(tree);
        if (sent) this.keys.sentAs(spots, sent);
        this.ownPlaces = new Set([...spots.map(s => s.key), ...Object.keys(tree.places ?? {})]);
        this.ownHouses = new Set([...spots.flatMap(s => s.house ?? []), ...Object.keys(tree.houses ?? {})]);
        this.keys.known(this.ownPlaces, this.ownHouses);
    }

    /** The one place of the tree a shortened key is of; null: none or several; undefined: the key is no shortened one. */
    private onePlace(key: string): string | null | undefined {
        const to = this.keys.place(key);
        return to ? (to.length === 1 && !this.keys.isUnsure(key) && this.ownPlaces.has(to[0]!) ? to[0]! : null) : undefined;
    }

    private oneHouse(id: string): HouseId | null | undefined {
        const to = this.keys.house(id);
        return to ? (to.length === 1 && !this.keys.isUnsure(id) && this.ownHouses.has(to[0]!) ? to[0]! : null) : undefined;
    }

    /** A house's id as the tree has it; null when it may be of several. */
    houseId(id: string): string | null {
        const to = this.oneHouse(id);
        return to === undefined ? id : to;
    }

    /** A value with the tree's own keys and words in it; null when one of its keys may be of several places. */
    private mapped<T>(value: T): { value: T } | null {
        let guess = false;
        const go = (v: unknown, field: string): unknown => {
            if (typeof v === 'string') {
                if (!v || NOT_WORDS.has(field)) return v;
                const to = isHouseId(v) ? this.oneHouse(v) : this.onePlace(v);
                if (to === null) guess = true;
                if (to) return to;
                // A text of a place: its key tells whether it is of one.
                const text = this.keys.text(v);
                if (text !== v && this.onePlace(placeKey(v)) === null) guess = true;
                return text;
            }
            if (Array.isArray(v)) return v.map(x => go(x, field));
            if (!v || typeof v !== 'object') return v;
            return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, go(x, k)]));
        };
        const out = go(value, '') as T;
        return guess ? null : { value: out };
    }

    private tell(kind: Untaken['kind'], id: string, name: string, field: Untaken['field'], tree: string, theirs: string): void {
        if (!this.untaken.some(u => u.kind === kind && u.id === id && u.field === field)) this.untaken.push({ kind, id, name, field, tree, theirs });
    }

    private placeName(key: string): string {
        this.placeNames ??= new Map(placeSpots(this.tree).map(s => [s.key, s.place]));
        return this.placeNames.get(key) ?? this.sent?.spots.find(s => s.key === key)?.place ?? key;
    }

    private houseName(id: string): string {
        const h = houseOfId(this.houseList ??= collectHouses(this.tree), id);
        return h ? houseNamedTitle(h) : id.replace('|', ' ');
    }

    /** A changed (`geo`) or removed location: under the tree's own key; null when it is not taken. */
    location(key: string, geo: PlaceGeo | undefined): { key: string; geo?: PlaceGeo } | null {
        const to = this.onePlace(key);
        if (to === undefined || to) return { key: to ?? key, ...(geo ? { geo: this.words(geo) } : {}) };
        const mineNow = this.keys.place(key)!.filter(own => this.ownPlaces.has(own));
        // Nothing of the tree is there any more: told under the share's own words.
        for (const own of mineNow.length ? mineNow : [key]) {
            const mine = this.own.places?.[own];
            if (point(mine) !== point(geo)) this.tell('place', own, this.placeName(own), 'location', point(mine), point(geo));
        }
        return null;
    }

    private words(geo: PlaceGeo): PlaceGeo {
        const out = { ...geo };
        for (const f of ['label', 'byTown'] as const) if (out[f]) out[f] = this.keys.text(out[f]!);
        return out;
    }

    /** What a returned share says of a house, in the tree's own words, under its own id `id`. */
    private houseEntry<T extends HouseUserData>(sharedId: string, id: HouseId, theirs: T): T {
        const out: T = { ...theirs };
        const mine = this.own.houses?.[id];
        const shown = this.copies.map(c => c.houses?.[sharedId as HouseId]).filter((h): h is HouseUserData => !!h);
        if (out.name !== undefined && shown.some(s => s.name === out.name)) { if (mine?.name) out.name = mine.name; }
        else if (out.name) out.name = this.keys.text(out.name);
        for (const f of ['portraitSource', 'topViewSource'] as const) {
            const credit = out[f]?.credit;
            if (credit && mine?.[f]?.credit && shown.some(s => s[f]?.credit === credit)) out[f] = { ...out[f]!, credit: mine[f]!.credit! };
        }
        for (const f of ['merged', 'split'] as const) {
            const list = out[f];
            const put = (v: HouseId[] | undefined): void => { if (v?.length) out[f] = v; else delete out[f]; };
            if (shown.some(s => s[f] && same(s[f], list))) { put(mine?.[f]); continue; }
            if (!list) continue;
            const to = this.mapped(list);
            if (to) { put([...new Set(to.value)].filter(x => x !== id)); continue; }
            put(mine?.[f]);
            this.tell('house', id, this.houseName(id), 'moreInfo', SOMETHING, SOMETHING);
        }
        return out;
    }

    /** A house's entry of a returned share (`was`: as it was shared) under the tree's own id; null when it is not taken. */
    house<T extends HouseUserData>(id: string, theirs: T, was?: HouseUserData): { id: HouseId; entry: T } | null {
        const to = this.oneHouse(id);
        if (to !== null) return { id: to ?? id as HouseId, entry: this.houseEntry(id, to ?? id as HouseId, theirs) };
        const rest = (h: HouseUserData | undefined): object => { const { name: _n, location: _l, ...more } = { ...h, id: undefined } as HouseUserData; return more; };
        const mineNow = this.keys.house(id)!.filter(own => this.ownHouses.has(own));
        for (const own of mineNow.length ? mineNow : [id as HouseId]) {
            const mine = this.own.houses?.[own], name = this.houseName(own);
            if (theirs.name !== was?.name && theirs.name !== mine?.name) this.tell('house', own, name, 'houseName', mine?.name ?? '', theirs.name ?? '');
            if (!same(theirs.location, was?.location) && !same(theirs.location, mine?.location)) this.tell('house', own, name, 'location', spot(mine?.location), spot(theirs.location));
            if (!same(rest(theirs), rest(was))) this.tell('house', own, name, 'moreInfo', SOMETHING, SOMETHING);
        }
        return null;
    }

    /** The frames of a returned file: each one's house as the tree has it. The same object when nothing changes. */
    file<T extends Attachment>(theirs: T): T {
        if (!theirs.regions?.some(r => r.houseId || r.suggestHouseId)) return theirs;
        const mine = this.own.media?.[theirs.id];
        const frame = (list: readonly PhotoRegion[] | undefined, id: string): PhotoRegion | undefined => list?.find(r => r.id === id);
        let touched = false;
        const regions = theirs.regions.map(r => {
            let out = r;
            for (const f of ['houseId', 'suggestHouseId'] as const) {
                const id = r[f];
                if (!id || !isHouseId(id)) continue;
                const own = frame(mine?.regions, r.id)?.[f];
                let to: string | undefined | null = this.oneHouse(id);
                if (to === undefined) continue;
                if (own && this.copies.some(c => frame(c.media?.[theirs.id]?.regions, r.id)?.[f] === id)) to = own;
                else if (to === null) {
                    to = own;
                    this.tell('media', theirs.id, theirs.title || theirs.name, 'moreInfo', SOMETHING, SOMETHING);
                }
                out = { ...out };
                if (to) out[f] = to; else delete out[f];
                touched = true;
            }
            return out;
        });
        return touched ? { ...theirs, regions } : theirs;
    }

    /** A returned list of people: its rule as the tree has it. The same object when nothing changes. */
    list(theirs: PersonList): PersonList {
        const out = { ...theirs } as unknown as Record<string, unknown>;
        const mine = this.own.personLists?.find(l => l.id === theirs.id) as unknown as Record<string, unknown> | undefined;
        const shown = this.copies.flatMap(c => c.personLists?.filter(l => l.id === theirs.id) ?? []) as unknown as Record<string, unknown>[];
        let touched = false;
        for (const f of ['rule', 'custom', 'customUnknown'] as const) {
            if (!out[f]) continue;
            let to: unknown;
            if (mine?.[f] && shown.some(s => same(s[f], out[f]))) to = mine[f];
            else {
                const now = this.mapped(out[f]);
                to = now ? now.value : mine?.[f] ?? out[f];
                if (!now) this.tell('list', theirs.id, theirs.name, 'moreInfo', SOMETHING, SOMETHING);
            }
            if (same(to, out[f])) continue;
            out[f] = to;
            touched = true;
        }
        return touched ? out as unknown as PersonList : theirs;
    }

    /**
     * Everything of `data` (a whole file sent back, its facts' texts the
     * tree's own again) keyed or named by a place or a house. `used`: the
     * places and houses the relative's own new facts name. Mutates `data`.
     */
    whole(data: StromData): void {
        const facts = placeSpots(data);
        const used = new Set<string>(facts.flatMap(s => [s.key, s.house].filter((k): k is string => !!k && !this.shown.has(`${s.ref}\u0000${k}`))));
        const named = new Set(facts.map(s => s.key));
        const mixed = this.keys.mixed();
        const put = <K extends keyof PlaceParts>(key: K, value: PlaceParts[K]): void => { if (value && Object.keys(value).length) data[key] = value as StromData[K]; else delete data[key]; };
        type Keyed = 'places' | 'placeRefs' | 'placeAliases' | 'placesMissed';
        const keyed = <V>(name: Keyed, words: (v: V, copies: V[], mine: V | undefined) => V, told?: (key: string, v: V) => void): void => {
            const theirs = data[name] as Record<string, V> | undefined;
            const own = this.own[name] as Record<string, V> | undefined;
            if (!theirs && !own) return;
            const out: Record<string, V> = {};
            const later: [string, V][] = [];
            for (const [key, v] of Object.entries(theirs ?? {})) {
                const shown = this.copies.flatMap(c => { const x = (c[name] as Record<string, V> | undefined)?.[key]; return x === undefined ? [] : [x]; });
                const to = this.keys.place(key);
                if (!to) { out[key] = shown.some(s => same(s, v)) && own?.[key] !== undefined ? own[key]! : words(v, shown, own?.[key]); continue; }
                const untouched = shown.some(s => same(s, v));
                const one = this.onePlace(key);
                // The relative's own new facts at the place as the share wrote it.
                if (used.has(key) && !to.includes(key)) out[key] = v;
                if (one && !untouched) later.push([one, words(v, shown, own?.[one])]);
                else for (const k of to) if (own?.[k] !== undefined) later.push([k, own[k]!]);
                if (!one && !untouched) told?.(key, v);
            }
            for (const [k, v] of later) if (out[k] === undefined) out[k] = v;
            // Two that differ had neither in the share: the tree's own of each.
            for (const k of mixed) if (named.has(k) && out[k] === undefined && own?.[k] !== undefined) out[k] = own[k]!;
            put(name, out as never);
        };
        keyed<PlaceGeo>('places', v => this.words(v), (key, v) => { this.location(key, v); });
        keyed<string>('placeRefs', v => v);
        // A name the share shortened is the tree's own already; what the relative added comes.
        keyed<string[]>('placeAliases', (v, shown, mine) => [...new Set([...(mine ?? []), ...v.filter(n => !shown.some(s => s.includes(n)) || mine?.includes(n))])]);
        keyed<unknown>('placesMissed', v => v);
        if (data.placeRecords) {
            data.placeRecords = Object.fromEntries(Object.entries(data.placeRecords).map(([id, v]) =>
                [id, this.own.placeRecords?.[id] && this.copies.some(c => same(c.placeRecords?.[id], v)) ? this.own.placeRecords[id]! : v]));
        }
        if (data.houses) {
            const out: Record<HouseId, HouseUserData> = {};
            for (const [id, entry] of Object.entries(data.houses)) {
                const to = this.keys.house(id);
                if (to && used.has(id) && !to.includes(id as HouseId)) out[id as HouseId] = entry;
                const shown = this.copies.flatMap(c => c.houses?.[id as HouseId] ?? []);
                if (this.oneHouse(id) === null && shown.some(s => same(s, entry))) {
                    for (const k of to!) if (this.own.houses?.[k]) out[k] = this.own.houses[k]!;
                    continue;
                }
                const back = this.house(id, entry, shown[0]);
                if (back) out[back.id] = back.entry;
                else for (const k of to!) if (this.own.houses?.[k]) out[k] = this.own.houses[k]!;
            }
            put('houses', out);
        }
        for (const [id, m] of Object.entries(data.media ?? {})) data.media![id] = this.file(m);
        if (data.personLists) data.personLists = data.personLists.map(l => this.list(l));
        for (const f of ['tableViews', 'qualityDismissed', 'healthReports'] as const) {
            if (!data[f]) continue;
            const mine = this.own[f];
            if (mine && this.copies.some(c => same(c[f], data[f]))) put(f, mine as never);
            else put(f, (this.mapped(data[f])?.value ?? data[f]) as never);
        }
    }
}
