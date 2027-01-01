/**
 * Houses of the tree (spec 030 K1.1–K1.2, K3.2): worked out from the facts,
 * never stored. A house is a town and a house number (`HouseId`,
 * `<placeKey of the town>|<houseKey of the house>`), the same key the research
 * computes. A fact is at a house when its house field holds a house with a
 * number (the town is then the fact's place), or when its place holds one by
 * the research's rules (townOfPlace: "Bělokamen čp. 16", "Bělokamen,
 * Kopřivná 12"; a number alone after the town only where the Places dialog
 * offers it, never a part of a town like "Praha 5"). A street with its number
 * is a house; a text without a number ("mlýn", "Kopřivná") is none.
 *
 * What a person said about a house (StromData.houses, data version 27) joins
 * houses under another number (`merged`), tells them apart (`split`) and names
 * them; the research's results stay in the research (src/house-bridge.ts).
 */

import type { HouseId, HousePortraitSource, HouseRowLink, HouseUserData, PersonId, StromData } from './types.js';
import { yearOf } from './dates.js';
import { runToEnd } from './steps.js';
import { isPoolRef } from './image-ref.js';
import { imageMetaOf, isOwnImage } from './image-meta.js';
import { isPendingImageUrl } from './research-image-refs.js';
import { isPortraitRegionShape, PORTRAIT_MAX_ANGLE } from './photo.js';
import {
    bareOffers, bareOffersSteps, coupleEventKind, compareHouses, housesComparer, factHouse, forEachPlaceFact, houseHasNumber, houseKey, knownStreets, knownStreetsSteps, placeKey, sameHouseNumber,
    townOfPlace, type PlaceFact,
} from './places.js';
import type { KnownStreets } from './streets.js';

/** A house as the tree writes it: the town (the place's text) and the house's key (houseKey). */
export interface HouseRef {
    town: string;
    house: string;
}

/** What a fact at a house is. */
export type HouseFactKind = 'birth' | 'death' | 'marriage' | 'residence' | 'census' | 'event';

/** One person's fact at a house (a couple's fact is one for each partner). */
export interface HouseFact {
    personId: PersonId;
    year?: number;
    kind: HouseFactKind;
    /** The fact's field (PlaceFact.ref): `birth:<person>`, `event:<event id>`, `wedding:<union>`… */
    factRef: string;
}

/** One number of a house over time: the tree's own, a house joined by hand, or the research's. */
export interface HouseNumber {
    /** The number as written ("16", "čp. 9", "Kopřivná 12"). */
    house: string;
    from?: number;
    to?: number;
    source: 'tree' | 'merge' | 'research';
}

/** Someone who came into the house by marriage (K1.2): see `marriedInOf`. */
export interface HouseMarriedIn {
    personId: PersonId;
    year?: number;
    sex: 'm' | 'f';
}

/** A house of the tree, worked out from its facts (collectHouses). */
export interface TreeHouse {
    id: HouseId;
    ref: HouseRef;
    /** placeKey of the town (the part of `id` before `|`). */
    townKey: string;
    /** The house as the tree writes it most ("čp. 16"). */
    text: string;
    /** A person's name of the house (HouseUserData.name), when given. */
    name?: string;
    /** Its numbers over time, oldest first: the tree's own and those of houses joined by hand. */
    numbers: HouseNumber[];
    /** Every fact at the house (houses joined by hand included), by year (without a year last). */
    facts: HouseFact[];
    /** The surnames of the house in the order they came (consecutive repeats once): "Prouzal → Kvitelka → Prouzal". */
    surnames: string[];
    /** The first and the last year of its facts (none without a dated fact). */
    period?: { from: number; to: number };
    /** The generations of the people of the house (parent → child within it; partners are one generation). */
    generations: number;
    /** How many people have a fact there. */
    persons: number;
    /** Those people, by their first year there. */
    personIds: PersonId[];
    /** Who came into the house by marriage, by year. */
    marriedIn: HouseMarriedIn[];
    /** The longest time one family (people of the house linked as parent, child or partner) has facts there, in years. */
    familyYears?: number;
    /** A house with history: at least 2 generations or 30 years (isOverThreshold). */
    overThreshold: boolean;
}

/** The fewest generations that make a house one with history. */
export const HOUSE_THRESHOLD_GENERATIONS = 2;
/** The fewest years that make a house one with history. */
export const HOUSE_THRESHOLD_YEARS = 30;

/** The id of a house: the town's placeKey and the house's houseKey ("Bělokamen", "čp. 16" → "belokamen|16"). */
export function houseIdOf(town: string, house: string): HouseId {
    return `${placeKey(town)}|${houseKey(house)}`;
}

/** The town part of a house's id. */
export function houseTownKey(id: HouseId): string {
    const i = id.indexOf('|');
    return i < 0 ? id : id.slice(0, i);
}

/** What a reading of the tree's places needs to tell a house: its known streets and where a number alone is a house. */
export interface HouseContext {
    known: KnownStreets;
    offer: (u: { display: string }, key: string) => boolean;
}

export function houseContext(data: StromData): HouseContext {
    const known = knownStreets(data);
    return { known, offer: bareOffers(data, known) };
}

/** houseContext in steps (src/steps.ts). */
export function* houseContextSteps(data: StromData): Generator<void, HouseContext, void> {
    const known = yield* knownStreetsSteps(data);
    return { known, offer: yield* bareOffersSteps(data, known) };
}

/**
 * The house of a fact (its place and its house field), or null when it is at
 * no house with a number. The town is the fact's place, or the place's town
 * when the place itself holds the house; the house is the house field, or the
 * place's house (with the field's street or number, as the map joins them).
 */
export function houseOfFact(fact: { place?: string; house?: string }, ctx: HouseContext): HouseRef | null {
    const place = fact.place?.trim();
    if (!place) return null;
    const had = fact.house?.trim() || undefined;
    const parsed = townOfPlace(place, ctx.known);
    if (parsed && (!parsed.bare || ctx.offer({ display: place }, placeKey(place)))) {
        const text = had ? factHouse(parsed.house, had) ?? parsed.house : parsed.house;
        return houseHasNumber(text) && placeKey(parsed.town) ? { town: parsed.town, house: text } : null;
    }
    return had && houseHasNumber(had) ? { town: place, house: had } : null;
}

/**
 * The house number of a fact that has one but no place, so no house is made of it (spec 145 T9, the check
 * houseNumberNoTown): the house field as written ("čp. 27"), or null (a place given, no number, no field).
 */
export function houseNumberWithoutTown(fact: { place?: string; house?: string }): string | null {
    if (fact.place?.trim()) return null;
    const had = fact.house?.trim();
    return had && houseHasNumber(had) ? had : null;
}

function factKind(fact: PlaceFact): HouseFactKind {
    if (fact.ref.startsWith('birth:')) return 'birth';
    if (fact.ref.startsWith('death:')) return 'death';
    if (fact.ref.startsWith('wedding:')) return 'marriage';
    if (fact.event) {
        const t = fact.event.type;
        if (t === 'residence') return 'residence';
        if (t === 'census') return 'census';
        if (t === 'birth' || t === 'baptism') return 'birth';
        if (t === 'death' || t === 'burial' || t === 'cremation') return 'death';
        return 'event';
    }
    if (fact.coupleEvent) {
        const t = fact.coupleEvent.type;
        if (t === 'residence') return 'residence';
        if (t === 'census') return 'census';
        return coupleEventKind(t) === 'wedding' ? 'marriage' : 'event';
    }
    return 'event';
}

/** Whether a tree has at least one house with a number (the Houses window is offered only then, K1.1). */
export function hasNumberedHouse(data: StromData): boolean {
    const ctx = houseContext(data);
    let found = false;
    forEachPlaceFact(data, fact => {
        if (found || !fact.persons.some(id => data.persons[id] && !data.persons[id].isPlaceholder)) return;
        if (houseOfFact(fact, ctx)) found = true;
    });
    return found;
}

/** A house with history: at least 2 generations or 30 years of facts (spec 030, decision of 26 Nov). */
export function isOverThreshold(house: Pick<TreeHouse, 'generations' | 'period'>): boolean {
    return house.generations >= HOUSE_THRESHOLD_GENERATIONS
        || (!!house.period && house.period.to - house.period.from >= HOUSE_THRESHOLD_YEARS);
}

interface Acc {
    towns: Map<string, number>;
    texts: Map<string, number>;
    facts: HouseFact[];
}

const KIND_ORDER: Readonly<Record<HouseFactKind, number>> = { birth: 0, marriage: 1, residence: 2, census: 3, event: 4, death: 5 };

function compareFacts(a: HouseFact, b: HouseFact): number {
    const ya = a.year ?? Number.POSITIVE_INFINITY;
    const yb = b.year ?? Number.POSITIVE_INFINITY;
    return ya - yb || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
        || (a.factRef < b.factRef ? -1 : a.factRef > b.factRef ? 1 : 0)
        || (a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0);
}

const most = (m: ReadonlyMap<string, number>): string =>
    [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];

/** The facts of every house of the tree by its id, before houses joined by hand. */
function gatherHouses(data: StromData): Map<HouseId, Acc> {
    return runToEnd(gatherHousesSteps(data));
}

function* gatherHousesSteps(data: StromData): Generator<void, Map<HouseId, Acc>, void> {
    const ctx = yield* houseContextSteps(data);
    yield;
    const out = new Map<HouseId, Acc>();
    // The same place and house field are many times in a tree and are always the same house: each is read once.
    const read = new Map<string, Map<string, { ref: HouseRef; id: HouseId } | null>>();
    const houseAt = (place: string, house: string): { ref: HouseRef; id: HouseId } | null => {
        let at = read.get(place);
        if (!at) read.set(place, at = new Map());
        let hit = at.get(house);
        if (hit === undefined) {
            const ref = houseOfFact({ place, house }, ctx);
            at.set(house, hit = ref && { ref, id: houseIdOf(ref.town, ref.house) });
        }
        return hit;
    };
    const all: PlaceFact[] = [];
    forEachPlaceFact(data, fact => { all.push(fact); });
    let done = 0;
    for (const fact of all) {
        if (++done % 50 === 0) yield;
        const at = houseAt(fact.place ?? '', fact.house ?? '');
        if (!at) continue;
        const { ref, id } = at;
        const persons = fact.persons.filter(p => data.persons[p] && !data.persons[p].isPlaceholder);
        if (persons.length === 0) continue;
        const acc = out.get(id) ?? { towns: new Map<string, number>(), texts: new Map<string, number>(), facts: [] };
        acc.towns.set(ref.town, (acc.towns.get(ref.town) ?? 0) + 1);
        acc.texts.set(ref.house, (acc.texts.get(ref.house) ?? 0) + 1);
        const year = yearOf(fact.date) ?? undefined;
        const kind = factKind(fact);
        for (const personId of persons) acc.facts.push({ personId, ...(year !== undefined ? { year } : {}), kind, factRef: fact.ref });
        out.set(id, acc);
    }
    return out;
}

/** The ids of every house of the tree (before houses joined by hand). */
export function houseIdsOf(data: StromData): Set<HouseId> {
    return new Set(gatherHouses(data).keys());
}

/**
 * Which house each house is joined into by the person's word (HouseUserData.merged),
 * never across a `split` of either side. A house joined into one that is itself
 * joined further goes to the last; a circle stays where it was first met.
 */
function joinedInto(user: Readonly<Record<HouseId, HouseUserData>> | undefined, present: ReadonlySet<HouseId>): Map<HouseId, HouseId> {
    const parent = new Map<HouseId, HouseId>();
    if (!user) return parent;
    const root = (id: HouseId): HouseId => {
        const seen = new Set<HouseId>();
        let at = id;
        while (parent.has(at) && !seen.has(at)) {
            seen.add(at);
            at = parent.get(at)!;
        }
        return at;
    };
    const apart = (a: HouseId, b: HouseId): boolean => !!user[a]?.split?.includes(b) || !!user[b]?.split?.includes(a);
    for (const id of Object.keys(user).sort()) {
        if (!present.has(id)) continue;
        for (const other of user[id]!.merged ?? []) {
            if (other === id || !present.has(other) || apart(id, other)) continue;
            const r = root(id);
            if (root(other) === r) continue;
            // `other` (with whatever was joined into it) goes into this house's own house.
            const ro = root(other);
            if (ro !== r) parent.set(ro, r);
        }
    }
    const out = new Map<HouseId, HouseId>();
    for (const id of present) {
        const r = root(id);
        if (r !== id) out.set(id, r);
    }
    return out;
}

/** The house each house of the tree is shown under (collectHouses' id): its own, or the one it was joined into by hand. */
export function houseGroups(data: StromData): Map<HouseId, HouseId> {
    const present = houseIdsOf(data);
    const into = joinedInto(data.houses, present);
    return new Map([...present].map(id => [id, into.get(id) ?? id]));
}

/** Whether everything the houses are read from (the facts' places and house fields, their people, the towns placed) is the same in both: most edits. */
function housesReadSame(a: StromData, b: StromData): boolean {
    const read = (data: StromData): (string | undefined)[] => {
        const out: (string | undefined)[] = [];
        forEachPlaceFact(data, f => {
            out.push(f.ref, f.place, f.house);
            for (const id of f.persons) out.push(id, data.persons[id] ? (data.persons[id].isPlaceholder ? '?' : '') : undefined);
        });
        return out;
    };
    const x = read(a), y = read(b);
    return x.length === y.length && x.every((v, i) => v === y[i])
        && (a.places === b.places || JSON.stringify(a.places ?? null) === JSON.stringify(b.places ?? null));
}

/**
 * Where the houses of `keys` are after an edit that corrected a place or a number: one the tree has no more, whose
 * every fact is now at one and the same other house, is that house. A fact gone, or at no house or at several: nothing is guessed.
 */
export function houseMovesOf(before: StromData, after: StromData, keys: ReadonlySet<HouseId>): Map<HouseId, HouseId> {
    const out = new Map<HouseId, HouseId>();
    if (housesReadSame(before, after)) return out;
    const now = gatherHouses(after);
    const gone = [...keys].filter(k => !now.has(k));
    if (!gone.length) return out;
    const was = gatherHouses(before);
    const at = new Map<string, HouseId>();
    for (const [id, acc] of now) for (const f of acc.facts) at.set(f.factRef, id);
    for (const key of gone) {
        const to = new Set((was.get(key)?.facts ?? []).map(f => at.get(f.factRef)));
        const [only] = to;
        if (to.size === 1 && only) out.set(key, only);
    }
    return out;
}

/**
 * The generations of a set of people: a person is one generation below a
 * parent among them, partners among them are one generation (the deeper of
 * the two). The count is the deepest level (1 for people without a parent or a
 * partner among them).
 */
export function generationsOf(data: StromData, people: ReadonlySet<PersonId>): number {
    if (people.size === 0) return 0;
    const level = new Map<PersonId, number>();
    for (const id of people) level.set(id, 1);
    const partnersOf = (id: PersonId): PersonId[] => (data.persons[id]?.partnerships ?? [])
        .map(u => data.partnerships[u])
        .filter(Boolean)
        .map(u => (u!.person1Id === id ? u!.person2Id : u!.person1Id))
        .filter(p => people.has(p));
    // Levels only grow, by at most the number of people (a cycle in bad data stops there).
    for (let round = 0; round <= people.size + 1; round++) {
        let changed = false;
        for (const id of people) {
            let l = level.get(id)!;
            for (const parent of data.persons[id]?.parentIds ?? []) {
                if (people.has(parent)) l = Math.max(l, level.get(parent)! + 1);
            }
            for (const p of partnersOf(id)) l = Math.max(l, level.get(p)!);
            if (l > level.get(id)! && l <= people.size) {
                level.set(id, l);
                changed = true;
            }
        }
        if (!changed) break;
    }
    return Math.max(...level.values());
}

/** The longest time one family has facts at the house: people linked as parent, child or partner among them. */
function familyYearsOf(data: StromData, years: ReadonlyMap<PersonId, number[]>): number | undefined {
    const parent = new Map<PersonId, PersonId>();
    const find = (id: PersonId): PersonId => {
        let at = id;
        while (parent.get(at) !== undefined && parent.get(at) !== at) at = parent.get(at)!;
        return at;
    };
    const join = (a: PersonId, b: PersonId): void => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) parent.set(rb, ra);
    };
    for (const id of years.keys()) {
        parent.set(id, parent.get(id) ?? id);
        const person = data.persons[id];
        for (const p of person?.parentIds ?? []) if (years.has(p)) { parent.set(p, parent.get(p) ?? p); join(id, p); }
        for (const u of person?.partnerships ?? []) {
            const union = data.partnerships[u];
            const other = union && (union.person1Id === id ? union.person2Id : union.person1Id);
            if (other && years.has(other)) { parent.set(other, parent.get(other) ?? other); join(id, other); }
        }
    }
    const span = new Map<PersonId, { from: number; to: number; people: number }>();
    for (const [id, ys] of years) {
        const r = find(id);
        const s = span.get(r) ?? { from: Number.POSITIVE_INFINITY, to: Number.NEGATIVE_INFINITY, people: 0 };
        for (const y of ys) {
            s.from = Math.min(s.from, y);
            s.to = Math.max(s.to, y);
        }
        s.people++;
        span.set(r, s);
    }
    let best: number | undefined;
    for (const s of span.values()) {
        if (s.people < 2 || !Number.isFinite(s.from)) continue;
        const n = s.to - s.from;
        if (n > 0 && (best === undefined || n > best)) best = n;
    }
    return best;
}

/**
 * Who came into the house by marriage (K1.2, "přiženil se" / "přivdala se"):
 * a man or a woman with a fact at the house who was not born there (no birth
 * fact of theirs at it) and whose partner is of the house — born there, or
 * there before them (the partner's first year at the house earlier than
 * theirs). The year is that marriage's (the earliest such one), else their
 * first year at the house. People of unknown sex are not marked (the mark
 * says "he married in" or "she married in").
 */
function marriedInOf(data: StromData, facts: readonly HouseFact[]): HouseMarriedIn[] {
    const born = new Set<PersonId>();
    const first = new Map<PersonId, number>();
    const people = new Set<PersonId>();
    for (const f of facts) {
        people.add(f.personId);
        if (f.kind === 'birth') born.add(f.personId);
        if (f.year !== undefined && (first.get(f.personId) ?? Number.POSITIVE_INFINITY) > f.year) first.set(f.personId, f.year);
    }
    const out: HouseMarriedIn[] = [];
    for (const id of people) {
        const person = data.persons[id];
        if (!person || born.has(id) || (person.gender !== 'male' && person.gender !== 'female')) continue;
        let year: number | undefined;
        let found = false;
        for (const u of person.partnerships ?? []) {
            const union = data.partnerships[u];
            if (!union) continue;
            const other = union.person1Id === id ? union.person2Id : union.person1Id;
            if (!people.has(other)) continue;
            const mine = first.get(id);
            const theirs = first.get(other);
            const ofHouse = born.has(other) || (mine !== undefined && theirs !== undefined && theirs < mine);
            if (!ofHouse) continue;
            found = true;
            const y = yearOf(union.startDate) ?? undefined;
            if (y !== undefined && (year === undefined || y < year)) year = y;
        }
        if (!found) continue;
        year ??= first.get(id);
        out.push({ personId: id, ...(year !== undefined ? { year } : {}), sex: person.gender === 'male' ? 'm' : 'f' });
    }
    return out.sort((a, b) => (a.year ?? Number.POSITIVE_INFINITY) - (b.year ?? Number.POSITIVE_INFINITY)
        || (a.personId < b.personId ? -1 : 1));
}

/**
 * The surnames of a house in the order they came: the men's (the name the
 * house went by), each person at their first year there, consecutive repeats
 * once; the women's when no man is there. Undated people come last.
 */
export function surnamesOf(data: StromData, order: readonly PersonId[]): string[] {
    const name = (id: PersonId): string => (data.persons[id]?.lastName ?? '').trim();
    const men = order.filter(id => data.persons[id]?.gender === 'male' && name(id));
    const list = (men.length ? men : order.filter(id => name(id))).map(name);
    return list.filter((n, i) => i === 0 || n !== list[i - 1]);
}

/**
 * Every house of the tree with a number, from its facts (K1.1–K1.2): what the
 * Houses window, the house page and the book list. Houses a person joined
 * (StromData.houses[id].merged) are one, under the house that names them;
 * `split` keeps two apart. Ordered by the town's key, then by house
 * (compareHouses).
 */
export function collectHouses(data: StromData): TreeHouse[] {
    return runToEnd(collectHousesSteps(data));
}

/** collectHouses in steps (src/steps.ts), the same houses. */
export function* collectHousesSteps(data: StromData): Generator<void, TreeHouse[], void> {
    const gathered = yield* gatherHousesSteps(data);
    let done = 0;
    const user = data.houses;
    const into = joinedInto(user, new Set(gathered.keys()));
    const groups = new Map<HouseId, HouseId[]>();
    for (const id of gathered.keys()) {
        const root = into.get(id) ?? id;
        const list = groups.get(root) ?? [];
        list.push(id);
        groups.set(root, list);
    }
    const out: TreeHouse[] = [];
    for (const [id, members] of groups) {
        if (++done % 10 === 0) yield;
        const own = gathered.get(id)!;
        const facts: HouseFact[] = [];
        const numbers: HouseNumber[] = [];
        for (const m of members) {
            const acc = gathered.get(m)!;
            facts.push(...acc.facts);
            const years = acc.facts.map(f => f.year).filter((y): y is number => y !== undefined);
            numbers.push({
                house: most(acc.texts),
                ...(years.length ? { from: Math.min(...years), to: Math.max(...years) } : {}),
                source: m === id ? 'tree' : 'merge',
            });
        }
        facts.sort(compareFacts);
        numbers.sort((a, b) => (a.from ?? Number.POSITIVE_INFINITY) - (b.from ?? Number.POSITIVE_INFINITY)
            || compareHouses(a.house, b.house));
        const years = new Map<PersonId, number[]>();
        for (const f of facts) {
            const ys = years.get(f.personId) ?? [];
            if (f.year !== undefined) ys.push(f.year);
            years.set(f.personId, ys);
        }
        const firstYear = (pid: PersonId): number => Math.min(...(years.get(pid) ?? []), Number.POSITIVE_INFINITY);
        const personIds = [...years.keys()].sort((a, b) => firstYear(a) - firstYear(b));
        const dated = facts.filter(f => f.year !== undefined).map(f => f.year!);
        const period = dated.length ? { from: Math.min(...dated), to: Math.max(...dated) } : undefined;
        const generations = generationsOf(data, new Set(personIds));
        const familyYears = familyYearsOf(data, years);
        const name = user?.[id]?.name?.trim();
        const town = most(own.towns);
        const text = most(own.texts);
        out.push({
            id,
            ref: { town, house: houseKey(text) },
            townKey: houseTownKey(id),
            text,
            ...(name ? { name } : {}),
            numbers,
            facts,
            surnames: surnamesOf(data, personIds),
            ...(period ? { period } : {}),
            generations,
            persons: personIds.length,
            personIds,
            marriedIn: marriedInOf(data, facts),
            ...(familyYears !== undefined ? { familyYears } : {}),
            overThreshold: isOverThreshold({ generations, period }),
        });
    }
    const byNumber = housesComparer();
    return out.sort((a, b) => (a.townKey < b.townKey ? -1 : a.townKey > b.townKey ? 1 : 0) || byNumber(a.text, b.text));
}

/** The facts that say a person lived in a house (spec 030 §15: the lists' rule, the statistics): not another event (an occupation…). */
export const LIVED_FACT_KINDS: ReadonlySet<HouseFactKind> = new Set<HouseFactKind>(['birth', 'marriage', 'census', 'residence', 'death']);

/** The people with a birth, marriage, census, residence or death at the house, in the years when given (then a fact without a year does not count). */
export function livedAtHouse(house: Pick<TreeHouse, 'facts'>, years?: { from?: number; to?: number }): Set<PersonId> {
    const dated = !!years && (years.from !== undefined || years.to !== undefined);
    const out = new Set<PersonId>();
    for (const f of house.facts) {
        if (!LIVED_FACT_KINDS.has(f.kind)) continue;
        if (dated && (f.year === undefined || (years!.from !== undefined && f.year < years!.from) || (years!.to !== undefined && f.year > years!.to))) continue;
        out.add(f.personId);
    }
    return out;
}

/** An ancestor's house on the map's path (spec 145 T19 R5): the house, the fact that put the person there and its year. */
export interface AncestorHouse {
    house: TreeHouse;
    kind: HouseFactKind;
    year?: number;
}

/** How a fact names a person's house on the path: 0 birth, 1 a dated residence, census or death, 2 a marriage; −1 not at all. */
function ancestorFactRank(f: HouseFact): number {
    if (f.kind === 'birth') return 0;
    if ((f.kind === 'residence' || f.kind === 'census' || f.kind === 'death') && f.year !== undefined) return 1;
    return f.kind === 'marriage' ? 2 : -1;
}

/**
 * The house of every person on the path (R5): the house of the birth, else
 * of the first dated residence, census or death, else of a marriage (the
 * earliest); moves within a life are not followed. Houses joined by hand
 * are one already (collectHouses).
 */
export function ancestorHouses(houses: readonly TreeHouse[]): Map<PersonId, AncestorHouse> {
    const best = new Map<PersonId, AncestorHouse & { rank: number }>();
    for (const house of houses) {
        for (const f of house.facts) {
            const rank = ancestorFactRank(f);
            if (rank < 0) continue;
            const cur = best.get(f.personId);
            const year = f.year ?? Number.POSITIVE_INFINITY;
            if (cur && (cur.rank < rank || (cur.rank === rank && (cur.year ?? Number.POSITIVE_INFINITY) <= year))) continue;
            best.set(f.personId, { house, kind: f.kind, ...(f.year !== undefined ? { year: f.year } : {}), rank });
        }
    }
    const out = new Map<PersonId, AncestorHouse>();
    for (const [id, { rank: _rank, ...h }] of best) out.set(id, h);
    return out;
}

/** The house of one person on the path (R5, as ancestorHouses), null: none. */
export function ancestorHouse(houses: readonly TreeHouse[], personId: PersonId): AncestorHouse | null {
    const own = houses.filter(h => h.personIds.includes(personId));
    return ancestorHouses(own).get(personId) ?? null;
}

/**
 * The house as the tree writes it, its number kept on one line with the word
 * before it: "čp.\u00a016", "Kopřivná\u00a012"; a marker of abbreviations
 * stays whole with the word before it too: "Haus\u00a0Nr.\u00a016",
 * "House\u00a0No.\u00a012", "č.\u00a0p.\u00a04a" (a text without a number,
 * or a number alone, unchanged). For what is shown, never for what is written
 * to the data or compared.
 */
export function houseLabel(text: string): string {
    const m = /^(\D*\S)\s+(?=\d)/u.exec(text);
    if (!m) return text;
    const head = m[1].replace(/(\S+)((?:\s+\S*\.)+)$/u, (_all, word: string, marks: string) => word + marks.replace(/\s+/gu, '\u00a0'));
    return `${head}\u00a0${text.slice(m[0].length)}`;
}

/** "Bělokamen čp.\u00a016": the town and the house as the tree writes it, the number kept to its marker (houseLabel). */
export function houseTitle(h: Pick<TreeHouse, 'ref' | 'text'>): string {
    return `${h.ref.town} ${houseLabel(h.text)}`;
}

/** The house of `id` among `houses` (collectHouses): its own, or the one a number of that id was joined into. */
export function houseOfId(houses: readonly TreeHouse[], id: HouseId): TreeHouse | undefined {
    return houses.find(h => h.id === id) ?? houses.find(h => h.numbers.some(n => `${h.townKey}|${houseKey(n.house)}` === id));
}

/** "Bělokamen čp. 16 · U Prouzalů": the house and its name after the farm, when it has one (a book's title). */
export function houseNamedTitle(h: Pick<TreeHouse, 'ref' | 'text' | 'name'>): string {
    return h.name ? `${houseTitle(h)} · ${h.name}` : houseTitle(h);
}

/**
 * The house a selection names by its town and house (a book of a house, spec
 * 030 §8), or null: the house of that key, else the house a number of that
 * town was joined into.
 */
export function findHouse(data: StromData, place: string, house: string, houses: readonly TreeHouse[] = collectHouses(data)): TreeHouse | null {
    const id = houseIdOf(place, house);
    const exact = houses.find(h => h.id === id);
    if (exact) return exact;
    const town = placeKey(place);
    const key = houseKey(house);
    return houses.find(h => h.townKey === town && h.numbers.some(n => houseKey(n.house) === key)) ?? null;
}

/**
 * The facts of a house as its rows (year, event, person): one row per person
 * and fact, by year (undated last). `limit` keeps the first ones.
 */
export function houseFacts(house: Pick<TreeHouse, 'facts'>, limit?: number): HouseFact[] {
    const seen = new Set<string>();
    const out: HouseFact[] = [];
    for (const f of house.facts) {
        const key = `${f.personId}\u0000${f.factRef}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(f);
        if (limit !== undefined && out.length >= limit) break;
    }
    return out;
}

/**
 * The parts of the line of interesting facts of a house (K3.2, "One family
 * for {n} years · {k} house numbers · oldest record {y}"), in that order,
 * each only when it says something: one family over a year at least, two
 * numbers or more, an oldest dated record. The UI writes the words.
 */
export type HouseInterestingItem =
    | { kind: 'family'; years: number }
    | { kind: 'numbers'; count: number }
    | { kind: 'oldest'; year: number };

export function houseInteresting(house: Pick<TreeHouse, 'familyYears' | 'numbers' | 'period'>): HouseInterestingItem[] {
    const out: HouseInterestingItem[] = [];
    if (house.familyYears !== undefined && house.familyYears > 0) out.push({ kind: 'family', years: house.familyYears });
    const numbers = new Set(house.numbers.map(n => houseKey(n.house))).size;
    if (numbers >= 2) out.push({ kind: 'numbers', count: numbers });
    if (house.period) out.push({ kind: 'oldest', year: house.period.from });
    return out;
}

/** A number of a house as the research sends it (HouseResearch.numbers, src/house-bridge.ts). */
export interface ResearchHouseNumber {
    number: string;
    from?: string;
    to?: string;
    proposed?: boolean;
}

/**
 * A house's numbers with the research's (K1.1a): a number the research found
 * and that is not a proposal still waiting for a person's word joins the
 * list as `research`, unless the tree has it already or a person told that
 * house apart (`split`). Oldest first.
 */
export function withResearchNumbers(house: Pick<TreeHouse, 'id' | 'numbers'>, research: readonly ResearchHouseNumber[],
    user?: HouseUserData): HouseNumber[] {
    const town = houseTownKey(house.id);
    const have = new Set(house.numbers.map(n => houseKey(n.house)));
    const out = [...house.numbers];
    for (const n of research) {
        const text = n.number.trim();
        if (!text || n.proposed) continue;
        const key = houseKey(text);
        if (have.has(key) || user?.split?.includes(`${town}|${key}`)) continue;
        // The tree's number written without its street ("2" of "Jalovcová 2"): the same number, not another.
        if (house.numbers.some(m => sameHouseNumber(m.house, text))) continue;
        have.add(key);
        const from = yearOf(n.from) ?? undefined;
        const to = yearOf(n.to) ?? undefined;
        out.push({ house: text, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}), source: 'research' });
    }
    return out.sort((a, b) => (a.from ?? Number.POSITIVE_INFINITY) - (b.from ?? Number.POSITIVE_INFINITY)
        || compareHouses(a.house, b.house));
}

// ==================== STORED (StromData.houses) ====================

const HOUSE_ID_RE = /^[^|]{1,200}\|[^|]{1,200}$/;
const REVEAL_ID_RE = /^[A-Za-z0-9_.-]{1,40}$/;

export function isHouseId(v: unknown): v is HouseId {
    return typeof v === 'string' && HOUSE_ID_RE.test(v) && v === v.trim();
}

/** The id of a research row of a house (a holder, a resident), as the research gives it. */
const HOUSE_ROW_ID_RE = /^[A-Za-z0-9_.:-]{1,40}$/;
const HOUSE_ROW_RELATIONS = ['sibling', 'parent', 'child', 'partner', 'none'] as const;

/** One house's data as stored, checked: only valid fields, none = null. */
export function sanitizeHouseUserData(id: HouseId, value: unknown): HouseUserData | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const v = value as Record<string, unknown>;
    const out: HouseUserData = {};
    if (typeof v.name === 'string' && v.name.trim()) out.name = v.name.trim().slice(0, 200);
    const ids = (list: unknown): HouseId[] => Array.isArray(list)
        ? [...new Set(list.filter((x): x is HouseId => isHouseId(x) && x !== id))].slice(0, 200) : [];
    const merged = ids(v.merged);
    if (merged.length) out.merged = merged;
    const split = ids(v.split);
    if (split.length) out.split = split;
    const loc = v.location as Record<string, unknown> | undefined;
    if (loc && typeof loc === 'object' && typeof loc.lat === 'number' && typeof loc.lng === 'number'
        && Number.isFinite(loc.lat) && Number.isFinite(loc.lng) && Math.abs(loc.lat) <= 90 && Math.abs(loc.lng) <= 180
        && (loc.how === 'manual' || loc.how === 'confirmed')) {
        out.location = { lat: loc.lat, lng: loc.lng, how: loc.how };
    }
    if (Array.isArray(v.revealInOutputs)) {
        const reveal = [...new Set(v.revealInOutputs.filter((x): x is string => typeof x === 'string' && REVEAL_ID_RE.test(x)))].slice(0, 1000);
        if (reveal.length) out.revealInOutputs = reveal;
    }
    if (v.hideLocation === true) out.hideLocation = true;
    // The house's portrait (spec 145 T14, data version 31).
    if (isHouseImage(v.portrait)) out.portrait = v.portrait;
    const source = sanitizeHousePortraitSource(v.portraitSource);
    if (source) out.portraitSource = source;
    if (isHouseImage(v.photo)) out.photo = v.photo;
    if (v.portraitOff === true) out.portraitOff = true;
    // The view from above kept beside a street snapshot (spec 145 T28 §1): both or neither, the source a map view.
    const topSource = sanitizeHousePortraitSource(v.topViewSource);
    if (isHouseImage(v.topView) && topSource?.view === 'map') {
        out.topView = v.topView;
        out.topViewSource = topSource;
    }
    // A private street snapshot left out of an output for others (T28 §7): its link stays in the recipient's app.
    const left = v.privateLeft;
    if (left && typeof left === 'object' && !Array.isArray(left)) {
        const url = houseHttpUrl((left as Record<string, unknown>).source);
        out.privateLeft = url ? { source: url } : {};
    }
    // Research rows taken into the tree (spec 145 T34 §3): by the row's id, a person id and the relation chosen.
    if (v.links && typeof v.links === 'object' && !Array.isArray(v.links)) {
        const links: Record<string, HouseRowLink> = {};
        for (const [row, link] of Object.entries(v.links as Record<string, unknown>).slice(0, 2000)) {
            if (!HOUSE_ROW_ID_RE.test(row) || !link || typeof link !== 'object') continue;
            const l = link as Record<string, unknown>;
            if (typeof l.person !== 'string' || !l.person || l.person.length > 100) continue;
            const relation = HOUSE_ROW_RELATIONS.find(r => r === l.relation);
            links[row] = { person: l.person as PersonId, ...(relation ? { relation } : {}) };
        }
        if (Object.keys(links).length) out.links = links;
    }
    return Object.keys(out).length ? out : null;
}

/** Whether a house of the tree has a portrait, or a view from above beside it, for private use (spec 145 T15): outputs for others then offer "Also private pictures". */
export function treeHasPrivatePictures(data: StromData): boolean {
    return Object.values(data.houses ?? {}).some(h => (!!h.portrait && !!h.portraitSource?.private) || (!!h.topView && !!h.topViewSource?.private));
}

/** A picture a house may keep (its portrait, its own photo): a base64 JPEG, PNG or WebP. */
const HOUSE_IMAGE_DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/i;
const HOUSE_IMAGE_HEAD = /^data:image\/(jpeg|png|webp);base64,/i;

/**
 * A house's portrait or own photo as stored: a base64 JPEG, PNG or WebP data URL, or the reference of an image of
 * this browser's own pool (of such a type when the catalog knows it), as a person's portrait
 * (validation.ts isSafePhotoDataUrl); never a research's stand-in of an image on its way.
 */
export function isHouseImage(v: unknown): v is string {
    if (typeof v !== 'string' || !v) return false;
    if (isPoolRef(v)) {
        if (!isOwnImage(v)) return false;
        const meta = imageMetaOf(v);
        return !meta || HOUSE_IMAGE_HEAD.test(meta.head);
    }
    return !isPendingImageUrl(v) && HOUSE_IMAGE_DATA_URL.test(v);
}

const RESEARCH_FILE_RE = /^I\d{1,9}$/;
const SHA_RE = /^[0-9a-f]{64}$/;

/** An absolute http(s) address (as validation.ts safeHttpUrl), at most 2000 characters; else undefined. */
function houseHttpUrl(v: unknown): string | undefined {
    if (typeof v !== 'string' || v.length > 2000 || !/^https?:\/\//i.test(v.trim())) return undefined;
    try {
        const u = new URL(v.trim());
        return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Where a house's portrait was cut from, checked (spec 145 T14 §5): who chose it, a valid origin (a research's
 * file by its input and hash, a web address, or one's own photo) and a valid crop (as a person's portrait source:
 * the region's centre on the picture, quarter turns 1–3, an angle within ±45°, mirror only as true); the author and
 * the licence at most 400 characters, the original page an http(s) address. Anything else: null.
 */
export function sanitizeHousePortraitSource(value: unknown): HousePortraitSource | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const s = value as Record<string, unknown>;
    if (s.by !== 'auto' && s.by !== 'user') return null;
    const f = s.from && typeof s.from === 'object' && !Array.isArray(s.from) ? s.from as Record<string, unknown> : null;
    let from: HousePortraitSource['from'] | null = null;
    if (f?.kind === 'research' && typeof f.file === 'string' && RESEARCH_FILE_RE.test(f.file)
        && typeof f.sha === 'string' && SHA_RE.test(f.sha)) from = { kind: 'research', file: f.file, sha: f.sha };
    else if (f?.kind === 'web' && houseHttpUrl(f.url)) from = { kind: 'web', url: houseHttpUrl(f.url)! };
    else if (f?.kind === 'own') from = { kind: 'own' };
    if (!from || !isPortraitRegionShape(s.region)) return null;
    const r = s.region as HousePortraitSource['region'];
    const out: HousePortraitSource = { by: s.by, from, region: { x: r.x, y: r.y, w: r.w, h: r.h } };
    if (s.quarterTurns !== undefined) {
        if (s.quarterTurns !== 1 && s.quarterTurns !== 2 && s.quarterTurns !== 3) return null;
        out.quarterTurns = s.quarterTurns;
    }
    if (s.angle !== undefined) {
        if (!(typeof s.angle === 'number' && Number.isFinite(s.angle) && Math.abs(s.angle) <= PORTRAIT_MAX_ANGLE)) return null;
        if (s.angle !== 0) out.angle = s.angle;
    }
    if (s.mirror !== undefined) {
        if (s.mirror !== true) return null;
        out.mirror = true;
    }
    const words = (x: unknown): string | undefined => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 400) : undefined);
    const credit = words(s.credit);
    const license = words(s.license);
    const source = houseHttpUrl(s.source);
    if (credit) out.credit = credit;
    if (license) out.license = license;
    if (source) out.source = source;
    if (s.private === true) out.private = true;
    if (s.view === 'map' || s.view === 'street') out.view = s.view;
    if (typeof s.taken === 'string' && HOUSE_TAKEN_RE.test(s.taken)) out.taken = s.taken;
    return out;
}

/** The date a street snapshot shows (spec 145 T28 §3): a year, or a year and a month ("2023", "2023-06"). */
const HOUSE_TAKEN_RE = /^\d{4}(-(0[1-9]|1[0-2]))?$/;

/** The fields of a house's portrait, moved and kept together (spec 145 T14 §5; the view from above, T28 §1). */
export const HOUSE_PORTRAIT_FIELDS = ['portrait', 'portraitSource', 'photo', 'topView', 'topViewSource'] as const;

/** Whether a house's entry has a portrait (its picture, not only its source or the word it was removed). */
export function hasHousePortrait(entry: Pick<HouseUserData, 'portrait'> | null | undefined): boolean {
    return !!entry?.portrait;
}

/** StromData.houses as stored, checked (data version 27): valid houses with something said; none = undefined. */
export function sanitizeHouses(value: unknown): Record<HouseId, HouseUserData> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const out: Record<HouseId, HouseUserData> = {};
    for (const [id, entry] of Object.entries(value as Record<string, unknown>)) {
        if (!isHouseId(id)) continue;
        const clean = sanitizeHouseUserData(id, entry);
        if (clean) out[id] = clean;
    }
    return Object.keys(out).length ? out : undefined;
}

/**
 * What was said about houses is the tree's own, not the research's: a
 * version the research sends keeps the previous state's. A GEDCOM file
 * carries (`_HOUSE`, src/ged-houses.ts; spec 170 U3) only what a person
 * said: of a house the file names, its name and location come from the file
 * (the person's newer word, from wherever it was said), the houses joined,
 * told apart and the events revealed add to the previous ones, a location
 * hidden stays hidden; a house told apart on either side is never joined.
 * Nothing the file leaves out is taken away (a name left out under a privacy
 * mode, an older app's or research's file without the new lines). Returns
 * `next` itself when nothing is carried.
 */
export function keepHouses(next: StromData, previous: StromData, persons?: () => ReadonlyMap<string, string>): StromData {
    if (!previous.houses || !Object.keys(previous.houses).length) return next;
    const out = structuredClone(previous.houses) as Record<HouseId, HouseUserData>;
    // Rows taken into the tree (spec 145 T34 §3) follow their person to its id in `next` (`persons`: previous id →
    // next id); a person the version no longer has drops its link.
    let map: ReadonlyMap<string, string> | null = null;
    for (const [id, entry] of Object.entries(out)) {
        if (!entry.links) continue;
        map ??= persons?.() ?? new Map();
        for (const [row, link] of Object.entries(entry.links)) {
            const to = map.get(link.person) ?? (next.persons?.[link.person] ? link.person : undefined);
            if (to) link.person = to as PersonId; else delete entry.links[row];
        }
        if (!Object.keys(entry.links).length) delete entry.links;
        if (!Object.keys(entry).length) delete out[id];
    }
    const union = <T>(a: readonly T[] | undefined, b: readonly T[] | undefined): T[] => [...new Set([...(a ?? []), ...(b ?? [])])];
    for (const [id, theirs] of Object.entries(next.houses ?? {})) {
        const entry: HouseUserData = out[id] ?? {};
        if (theirs.name) entry.name = theirs.name;
        if (theirs.merged?.length) entry.merged = union(entry.merged, theirs.merged);
        if (theirs.split?.length) entry.split = union(entry.split, theirs.split);
        if (theirs.location) entry.location = { ...theirs.location };
        if (theirs.hideLocation) entry.hideLocation = true;
        if (theirs.revealInOutputs?.length) entry.revealInOutputs = union(entry.revealInOutputs, theirs.revealInOutputs);
        if (theirs.links) entry.links = { ...theirs.links, ...entry.links };
        if (Object.keys(entry).length) out[id] = entry;
    }
    // Told apart wins over joined, whichever side said which.
    const apart = (a: string, b: string): boolean => !!(out[a]?.split?.includes(b) || out[b]?.split?.includes(a));
    for (const [id, entry] of Object.entries(out)) {
        if (!entry.merged) continue;
        const merged = entry.merged.filter(m => !apart(id, m));
        if (merged.length) entry.merged = merged; else delete entry.merged;
        if (!Object.keys(entry).length) delete out[id];
    }
    return { ...next, houses: out };
}

/** What was said about the houses of a part of the tree (its facts' houses); none = undefined. */
export function housesFor(part: StromData, houses: Readonly<Record<HouseId, HouseUserData>> | undefined): Record<HouseId, HouseUserData> | undefined {
    if (!houses) return undefined;
    const ids = houseIdsOf(part);
    const out: Record<HouseId, HouseUserData> = {};
    for (const [id, entry] of Object.entries(houses)) if (ids.has(id)) out[id] = structuredClone(entry);
    // A row taken into the tree as a person left behind has no link here.
    dropHouseLinks(out, person => !part.persons[person]);
    return Object.keys(out).length ? out : undefined;
}

/** The houses' links of rows (HouseUserData.links) to people `gone` says of; an entry with nothing left goes too. Mutates. */
export function dropHouseLinks(houses: Record<HouseId, HouseUserData>, gone: (person: PersonId) => boolean): void {
    for (const [id, entry] of Object.entries(houses)) {
        if (!entry.links) continue;
        for (const [row, link] of Object.entries(entry.links)) if (gone(link.person)) delete entry.links[row];
        if (Object.keys(entry.links).length) continue;
        delete entry.links;
        if (!Object.keys(entry).length) delete houses[id];
    }
}

/** A row of the research's houses as the moving of old keys reads it (`GET /houses`: id, key, other keys). */
export interface HouseKeyRow {
    id?: string;
    key: HouseId;
    keys?: readonly HouseId[];
}

/**
 * The row that names a key among its other keys (`keys`): the only one, or of several the only one with a record (A…);
 * several without one say nothing.
 */
export function rowOfOldKey(rows: readonly HouseKeyRow[]): (key: HouseId) => HouseKeyRow | undefined {
    const byOld = new Map<HouseId, HouseKeyRow[]>();
    for (const row of rows) {
        for (const k of new Set(row.keys ?? [])) {
            if (k === row.key) continue;
            const list = byOld.get(k) ?? [];
            list.push(row);
            byOld.set(k, list);
        }
    }
    return key => {
        const named = byOld.get(key);
        if (!named || named.length === 1) return named?.[0];
        const withRecord = named.filter(r => !!r.id);
        return withRecord.length === 1 ? withRecord[0] : undefined;
    };
}

/**
 * What was said about houses under a key an older research gave (research 1219: the first part of the place,
 * "italie|1", where the house is "italie barolo|1"), moved to the house's key: an entry of `data.houses` whose id is
 * no house of the tree and that a row of `GET /houses` names among its other keys (`keys`, feature `house.keys`)
 * goes into the entry under that row's key. One row names it, or of several the only one with a record (A…);
 * several without one leave it as it is. Nothing of the house's own entry is overwritten (as a tree merged in,
 * mergeIncomingHouses: its name, location and portrait stay, the old one's fill what it has not; houses joined and
 * told apart, events revealed, a location hidden add up), the old entry is gone after, and other entries' joined and
 * told apart name the house's key instead. The changes (`undefined` = entry gone), null when nothing moves.
 * Without the research's rows nothing is guessed.
 */
export function houseKeyMoves(data: StromData, rows: readonly HouseKeyRow[]): Record<HouseId, HouseUserData | undefined> | null {
    const houses = data.houses;
    if (!houses || !rows.length) return null;
    const rowOf = rowOfOldKey(rows);
    const present = houseIdsOf(data);
    const work = structuredClone(houses) as Record<HouseId, HouseUserData>;
    let moved = false;
    for (const from of Object.keys(houses)) {
        const to = rowOf(from)?.key;
        if (present.has(from) || !work[from]) continue;
        if (!to || to === from) continue;
        const old: HouseUserData = { ...work[from]! };
        const ids = (xs: HouseId[] | undefined): HouseId[] => [...new Set((xs ?? []).map(x => (x === from ? to : x)))].filter(x => x !== to);
        old.merged = ids(old.merged);
        old.split = ids(old.split);
        const next = mergeIncomingHouses(work[to] ? { [to]: work[to]! } : undefined, { [to]: old })?.[to];
        // A portrait removed by hand stays removed where the house has none (the research's picture never makes it again).
        if (next && old.portraitOff && !next.portrait) next.portraitOff = true;
        if (next) work[to] = next;
        delete work[from];
        // Other entries joined with it or told apart from it: by the house's key now.
        for (const [id, entry] of Object.entries(work)) {
            for (const f of ['merged', 'split'] as const) {
                if (!entry[f]?.includes(from)) continue;
                const list = [...new Set(entry[f]!.map(x => (x === from ? to : x)))].filter(x => x !== id);
                if (list.length) entry[f] = list; else delete entry[f];
            }
        }
        moved = true;
    }
    if (!moved) return null;
    const changes: Record<HouseId, HouseUserData | undefined> = {};
    for (const id of new Set([...Object.keys(houses), ...Object.keys(work)])) {
        if (JSON.stringify(houses[id] ?? null) !== JSON.stringify(work[id] ?? null)) changes[id] = work[id];
    }
    return Object.keys(changes).length ? changes : null;
}

/**
 * What was said about houses when another tree is merged in: a house only
 * the incoming tree speaks of is taken whole; for a house both speak of, ours
 * keeps its name, location and portrait (theirs fills what ours has not, a
 * portrait not where ours was removed), the houses joined and told apart are the
 * union of both, except an incoming join that ours told apart (or an incoming
 * word that tells apart what ours joined), which is left out.
 */
export function mergeIncomingHouses(ours: Readonly<Record<HouseId, HouseUserData>> | undefined,
    incoming: Readonly<Record<HouseId, HouseUserData>> | undefined): Record<HouseId, HouseUserData> | undefined {
    const clean = sanitizeHouses(incoming);
    if (!clean) return ours ? structuredClone(ours) as Record<HouseId, HouseUserData> : undefined;
    const out: Record<HouseId, HouseUserData> = ours ? structuredClone(ours) as Record<HouseId, HouseUserData> : {};
    const joined = (a: HouseId, b: HouseId): boolean => !!(ours?.[a]?.merged?.includes(b) || ours?.[b]?.merged?.includes(a));
    const apart = (a: HouseId, b: HouseId): boolean => !!(ours?.[a]?.split?.includes(b) || ours?.[b]?.split?.includes(a));
    for (const [id, theirs] of Object.entries(clean)) {
        const merged = (theirs.merged ?? []).filter(x => !apart(id, x));
        const split = (theirs.split ?? []).filter(x => !joined(id, x));
        const mine = out[id];
        if (!mine) {
            const next: HouseUserData = { ...theirs };
            if (merged.length) next.merged = merged; else delete next.merged;
            if (split.length) next.split = split; else delete next.split;
            if (Object.keys(next).length) out[id] = next;
            continue;
        }
        const union = (a: readonly HouseId[] | undefined, b: readonly HouseId[]): HouseId[] => [...new Set([...(a ?? []), ...b])];
        const m = union(mine.merged, merged);
        const s = union(mine.split, split);
        const r = [...new Set([...(mine.revealInOutputs ?? []), ...(theirs.revealInOutputs ?? [])])];
        if (m.length) mine.merged = m;
        if (s.length) mine.split = s;
        if (r.length) mine.revealInOutputs = r;
        if (!mine.name && theirs.name) mine.name = theirs.name;
        if (!mine.location && theirs.location) mine.location = theirs.location;
        // A location hidden by hand on either side stays hidden (spec 145 T3).
        if (theirs.hideLocation) mine.hideLocation = true;
        // The house's portrait (spec 145 T14 §5): ours stays; one only the incoming tree has comes with its source
        // and photo, unless ours was removed by hand (portraitOff).
        if (!mine.portrait && !mine.portraitOff && theirs.portrait) {
            for (const k of HOUSE_PORTRAIT_FIELDS) delete mine[k];
            mine.portrait = theirs.portrait;
            if (theirs.portraitSource) mine.portraitSource = structuredClone(theirs.portraitSource);
            if (theirs.photo) mine.photo = theirs.photo;
            if (theirs.topView && theirs.topViewSource) {
                mine.topView = theirs.topView;
                mine.topViewSource = structuredClone(theirs.topViewSource);
            }
        }
    }
    return Object.keys(out).length ? out : undefined;
}
