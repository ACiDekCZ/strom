/**
 * What a person said about houses in a GEDCOM file (spec 030 U4b, the
 * research's answer 8): a `0 @Hn@ _HOUSE` record for each house the tree's
 * owner named or joined (StromData.houses), read by Strom Research's sync as
 * the person's word and, once its gate opens, written back by it.
 *
 *   0 @H1@ _HOUSE
 *   1 PLAC Bělokamen            the town as the facts write it
 *   1 _NUM čp. 16               the number as written; one line per number
 *   2 DATE FROM 1860 TO 1915    the years of the tree's facts at that number
 *   1 NAME U Prouzalů           the name after the farm
 *   1 _SAME @H2@                a house joined to this one (HouseUserData.merged)
 *   1 _NOTSAME belokamen|61     a house this one is NOT (HouseUserData.split), by its key: one line each
 *   1 _LOC                      where the house stands, placed or confirmed by a person (HouseUserData.location)
 *   2 LATI N49.5
 *   2 LONG E15.2
 *   2 _HOW manual               manual | confirmed
 *   1 _HIDE_LOC Y               the location left out of outputs by hand (HouseUserData.hideLocation)
 *   1 _REVEAL E3                an event of the house revealed for outputs (HouseUserData.revealInOutputs): one line each
 *   1 _STROM_KEY belokamen|16   the house's id (HouseId)
 *
 * Only houses with a person's word go out (the research works the houses
 * out of the facts' places itself): one with anything said about it (spec
 * 170 U3: told apart, a location, the location hidden, events revealed
 * count too), and each house joined to it, so `_SAME` points at a record; a
 * house told apart needs no record (`_NOTSAME` names its key). A record read
 * back gives everything said: the name, the houses joined (`_SAME` and the
 * other numbers of the record, each of which is the house under another
 * number), the houses told apart, the location and the events revealed. The
 * shape of the new lines is the one Strom Research confirmed
 * (docs/ZADANI_VYZKUM_dum-house.md); a file without them reads as before.
 */

import type { HouseId, HouseUserData, StromData } from './types.js';
import { collectHouses, houseIdOf, houseTownKey, isHouseId, sanitizeHouses } from './houses.js';

/** One number of a house in its record, with the years of the facts at it. */
export interface GedcomHouseNumber {
    house: string;
    from?: number;
    to?: number;
}

/** One `_HOUSE` record as the exporter writes it. */
export interface GedcomHouseRecord {
    key: HouseId;
    /** The town as the tree writes it (none when no fact of the tree is in it). */
    town?: string;
    numbers: GedcomHouseNumber[];
    name?: string;
    /** Keys of the records joined to this one (each is a record of the same list). */
    same: HouseId[];
    /** Keys of the houses this one is not (`_NOTSAME`; they need no record). */
    notSame: HouseId[];
    location?: NonNullable<HouseUserData['location']>;
    hideLocation?: true;
    /** The research's ids of the events revealed for outputs (`_REVEAL`). */
    reveal: string[];
}

/** Anything said about a house that makes it a record of its own. */
function saysSomething(entry: HouseUserData): boolean {
    return !!(entry.name?.trim() || entry.merged?.length || entry.split?.length || entry.location
        || entry.hideLocation || entry.revealInOutputs?.length);
}

/**
 * The `_HOUSE` records of a tree: each house with anything said about it,
 * then the houses joined to it (each once), in the order of StromData.houses.
 * Works on the data as it goes out (a privacy mode has already taken the
 * name of a protected house: applyLivingPrivacy).
 */
export function gedcomHouseRecords(data: StromData): GedcomHouseRecord[] {
    const user = data.houses;
    if (!user) return [];
    const wanted: HouseId[] = [];
    const seen = new Set<HouseId>();
    const want = (id: HouseId): void => {
        if (seen.has(id) || !isHouseId(id)) return;
        seen.add(id);
        wanted.push(id);
    };
    for (const [id, entry] of Object.entries(user)) {
        if (!saysSomething(entry)) continue;
        want(id);
        for (const m of entry.merged ?? []) want(m);
    }
    if (!wanted.length) return [];
    // Each house by its own number (no join): its text, town and years.
    const own = new Map(collectHouses({ ...data, houses: undefined }).map(h => [h.id, h]));
    const townOf = new Map<string, string>();
    for (const h of own.values()) if (!townOf.has(h.townKey)) townOf.set(h.townKey, h.ref.town);
    return wanted.map(id => {
        const h = own.get(id);
        const entry = user[id];
        const town = h?.ref.town ?? townOf.get(houseTownKey(id));
        const n = h?.numbers[0];
        const name = entry?.name?.trim();
        return {
            key: id,
            ...(town ? { town } : {}),
            numbers: h ? [{ house: h.text, ...(n?.from !== undefined ? { from: n.from } : {}), ...(n?.to !== undefined ? { to: n.to } : {}) }] : [],
            ...(name ? { name } : {}),
            same: (entry?.merged ?? []).filter(m => seen.has(m) && m !== id),
            notSame: (entry?.split ?? []).filter(m => isHouseId(m) && m !== id),
            ...(entry?.location ? { location: { ...entry.location } } : {}),
            ...(entry?.hideLocation ? { hideLocation: true as const } : {}),
            reveal: [...(entry?.revealInOutputs ?? [])],
        };
    });
}

/** A coordinate's magnitude as written: every digit the tree has (a point placed by hand comes back the same). */
function coordText(magnitude: number): string {
    const plain = String(magnitude);
    return /e/i.test(plain) ? magnitude.toFixed(12).replace(/\.?0+$/, '') || '0' : plain;
}

/** `LATI` of a house's `_LOC`: N/S and the degrees. */
export function gedcomHouseLat(lat: number): string {
    return (lat >= 0 ? 'N' : 'S') + coordText(Math.abs(lat));
}

/** `LONG` of a house's `_LOC`: E/W and the degrees. */
export function gedcomHouseLong(lng: number): string {
    return (lng >= 0 ? 'E' : 'W') + coordText(Math.abs(lng));
}

/** The DATE under a `_NUM`: "FROM 1860 TO 1915", "FROM 1860", "TO 1915"; none without years. */
export function gedcomHouseSpan(n: Pick<GedcomHouseNumber, 'from' | 'to'>): string | null {
    const parts = [n.from !== undefined ? `FROM ${n.from}` : '', n.to !== undefined ? `TO ${n.to}` : ''].filter(Boolean);
    return parts.length ? parts.join(' ') : null;
}

// ==================== READING ====================

/** A `_HOUSE` record being read, as written. */
export interface RawHouseRecord {
    xref: string;
    town?: string;
    numbers: GedcomHouseNumber[];
    name?: string;
    same: string[];
    key?: string;
    notSame: string[];
    location?: { lat?: number; lng?: number; how?: string };
    hideLocation?: boolean;
    reveal: string[];
    /** The level-1 tag the following level-2 lines belong to. */
    sub: string | null;
}

const MAX_NUMBERS = 50;
const MAX_SAME = 200;
const MAX_TEXT = 1000;
const MAX_REVEAL = 1000;

export function openHouseRecord(xref: string): RawHouseRecord {
    return { xref, numbers: [], same: [], notSame: [], reveal: [], sub: null };
}

/** "N49.5", "S12.25", "-12.25": the degrees (S and W below zero); anything else none. */
function coordOf(raw: string): number | undefined {
    const m = /^([NSEW])?\s*(-?\d+(?:\.\d+)?)$/i.exec(raw.trim());
    if (!m) return undefined;
    const value = parseFloat(m[2]);
    if (!Number.isFinite(value)) return undefined;
    const hemi = m[1]?.toUpperCase();
    return hemi === 'S' || hemi === 'W' ? -value : value;
}

/** "FROM 1860 TO 1915" (or one of the two), a single year: the years; anything else none. */
function spanOf(value: string): { from?: number; to?: number } {
    const v = value.trim();
    const single = /^(?:ABT\s+|EST\s+|CAL\s+)?(\d{3,4})$/i.exec(v);
    if (single) return { from: Number(single[1]), to: Number(single[1]) };
    const m = /^(?:FROM\s+(?:\S+\s+)*?(\d{3,4}))?\s*(?:TO\s+(?:\S+\s+)*?(\d{3,4}))?$/i.exec(v);
    if (!m || (!m[1] && !m[2])) return {};
    return { ...(m[1] ? { from: Number(m[1]) } : {}), ...(m[2] ? { to: Number(m[2]) } : {}) };
}

/** A CONC / CONT line appended to a value (a value of one line: CONT reads as a space). */
function more(text: string | undefined, tag: string, value: string): string | undefined {
    if (text === undefined) return undefined;
    const next = text + (tag === 'CONT' ? ' ' : '') + value;
    return next.length > MAX_TEXT ? next.slice(0, MAX_TEXT) : next;
}

/** Reads one line under a `_HOUSE` record; lines it does not know are skipped. */
export function readHouseRecordLine(rec: RawHouseRecord, level: number, tag: string, value: string): void {
    if (level === 1) {
        rec.sub = tag;
        switch (tag) {
            case 'PLAC': if (value && rec.town === undefined) rec.town = value.slice(0, MAX_TEXT); break;
            case 'NAME': if (value && rec.name === undefined) rec.name = value.slice(0, MAX_TEXT); break;
            case '_NUM': if (value && rec.numbers.length < MAX_NUMBERS) rec.numbers.push({ house: value.slice(0, MAX_TEXT) }); else rec.sub = null; break;
            case '_SAME': if (/^@[^@\s]+@$/.test(value.trim()) && rec.same.length < MAX_SAME) rec.same.push(value.trim()); break;
            case '_STROM_KEY': if (value && rec.key === undefined) rec.key = value.slice(0, MAX_TEXT); break;
            case '_NOTSAME': if (value.trim() && rec.notSame.length < MAX_SAME) rec.notSame.push(value.slice(0, MAX_TEXT)); else rec.sub = null; break;
            case '_LOC': if (rec.location === undefined) rec.location = {}; else rec.sub = null; break;
            case '_HIDE_LOC': if (/^Y(?:ES)?$/i.test(value.trim())) rec.hideLocation = true; break;
            case '_REVEAL': if (value.trim() && rec.reveal.length < MAX_REVEAL) rec.reveal.push(value.trim().slice(0, MAX_TEXT)); break;
        }
        return;
    }
    if (level !== 2) return;
    const isMore = tag === 'CONC' || tag === 'CONT';
    const last = rec.numbers[rec.numbers.length - 1];
    if (rec.sub === '_NUM' && last) {
        if (tag === 'DATE') Object.assign(last, spanOf(value));
        else if (isMore) last.house = more(last.house, tag, value) ?? last.house;
    } else if (rec.sub === '_STROM_KEY' && isMore) {
        rec.key = more(rec.key, tag, value);
    } else if (rec.sub === 'PLAC' && isMore) {
        rec.town = more(rec.town, tag, value);
    } else if (rec.sub === 'NAME' && isMore) {
        rec.name = more(rec.name, tag, value);
    } else if (rec.sub === '_NOTSAME' && isMore && rec.notSame.length) {
        const i = rec.notSame.length - 1;
        rec.notSame[i] = more(rec.notSame[i], tag, value) ?? rec.notSame[i];
    } else if (rec.sub === '_LOC' && rec.location) {
        if (tag === 'LATI') rec.location.lat ??= coordOf(value);
        else if (tag === 'LONG') rec.location.lng ??= coordOf(value);
        else if (tag === '_HOW') rec.location.how ??= value.trim().toLowerCase();
    }
}

/** The number a record's house has today: one still in use (no end) begun last, else the one ended last, else the last listed. */
function currentNumber(numbers: readonly GedcomHouseNumber[]): GedcomHouseNumber | undefined {
    let best: GedcomHouseNumber | undefined;
    const rank = (n: GedcomHouseNumber): number => n.to === undefined
        ? (n.from === undefined ? -1 : 100000 + n.from)
        : n.to;
    for (const n of numbers) if (!best || rank(n) >= rank(best)) best = n;
    return best;
}

/** The house a record is: its `_STROM_KEY`, else its town with its number of today. */
function recordKey(rec: RawHouseRecord): HouseId | null {
    const key = rec.key?.trim();
    if (key && isHouseId(key)) return key;
    const now = currentNumber(rec.numbers);
    if (!rec.town?.trim() || !now) return null;
    const id = houseIdOf(rec.town, now.house);
    return isHouseId(id) && !id.startsWith('|') && !id.endsWith('|') ? id : null;
}

/**
 * What the records say about houses (StromData.houses): each record's name,
 * as houses joined to it its other numbers and the records it names
 * `_SAME`, the houses it is not (`_NOTSAME`), its location (`_LOC`, a
 * person's point: `_HOW` missing reads as placed by hand), the location
 * hidden and the events revealed. A house told apart is never joined, from
 * either side. A record without a key (no `_STROM_KEY`, no town with a
 * number) says nothing; none at all = undefined.
 */
export function housesFromRecords(records: readonly RawHouseRecord[]): Record<HouseId, HouseUserData> | undefined {
    if (!records.length) return undefined;
    const keys = new Map<string, HouseId>();
    for (const rec of records) {
        const key = recordKey(rec);
        if (key && !keys.has(rec.xref)) keys.set(rec.xref, key);
    }
    const out: Record<string, HouseUserData> = {};
    for (const rec of records) {
        const key = keys.get(rec.xref);
        if (!key) continue;
        const entry = out[key] ??= {};
        const name = rec.name?.trim();
        if (name && !entry.name) entry.name = name;
        const joined: HouseId[] = [];
        if (rec.town?.trim()) {
            for (const n of rec.numbers) {
                const id = houseIdOf(rec.town, n.house);
                if (isHouseId(id) && !id.endsWith('|')) joined.push(id);
            }
        }
        for (const ptr of rec.same) {
            const id = keys.get(ptr);
            if (id) joined.push(id);
        }
        const merged = [...new Set([...(entry.merged ?? []), ...joined])].filter(id => id !== key);
        if (merged.length) entry.merged = merged;
        const apart = rec.notSame.map(k => k.trim()).filter(k => isHouseId(k) && k !== key);
        if (apart.length) entry.split = [...new Set([...(entry.split ?? []), ...apart])];
        const loc = rec.location;
        if (!entry.location && loc && loc.lat !== undefined && loc.lng !== undefined) {
            entry.location = { lat: loc.lat, lng: loc.lng, how: loc.how === 'confirmed' ? 'confirmed' : 'manual' };
        }
        if (rec.hideLocation) entry.hideLocation = true;
        if (rec.reveal.length) entry.revealInOutputs = [...new Set([...(entry.revealInOutputs ?? []), ...rec.reveal])];
    }
    // Told apart wins over joined, whichever record says which.
    const apart = (a: string, b: string): boolean => !!(out[a]?.split?.includes(b) || out[b]?.split?.includes(a));
    for (const [id, entry] of Object.entries(out)) {
        if (!entry.merged) continue;
        const merged = entry.merged.filter(m => !apart(id, m));
        if (merged.length) entry.merged = merged; else delete entry.merged;
    }
    return sanitizeHouses(out);
}
