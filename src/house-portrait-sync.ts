/**
 * The portraits of houses chosen by hand, the same on every device of one
 * research (spec 145 T38, B1–B5): the pure decisions. No bridge, no tree.
 *
 * What a device knows beside the tree's data — when a portrait was chosen or
 * removed here, whether the research has heard of it, and the research's
 * `rev` the tree's portrait stands on — is a book of its own (PortraitBook),
 * one for a tree, in this browser's local storage. Never in the tree's data:
 * nothing of it can reach a save, a share or an export, and undo does not
 * take it back. A house is named in it by a hash alone, so the book of an
 * encrypted tree says nothing of where its people lived.
 *
 * One rule (portraitStep): what was chosen here and not sent yet goes out
 * with the time it was chosen; else the research's row holds. A portrait of
 * which nobody knows when it was chosen (an older app) goes out without a
 * time, so it can never replace what another device chose. A house the
 * research's list does not name is left as it is.
 *
 * A research taken back to an older backup, or whose portraits were lost
 * (0101): its row knows nothing of the one this device stands on. That one
 * goes out again first, with its time, so it holds again or is at least among
 * the earlier ones; only then the row is taken.
 */

import { sanitizeHousePortraitSource } from './houses.js';
import { imageMetaOf } from './image-meta.js';
import { HOUSE_IMAGE_FIELDS } from './image-places.js';
import { isPoolRef } from './image-ref.js';
import { createSha256 } from './sha256.js';
import type { HouseId, HousePortraitSource, HouseUserData, TreeId } from './types.js';

// ==================== WHAT THE RESEARCH SAYS ====================

/** A JPEG the research keeps. */
export interface PortraitImage {
    sha: string;
    bytes: number;
    width: number;
    height: number;
}

/** One choice as the research keeps it: a picture, or the word that it was taken off. */
export interface PortraitChoice {
    rev: string;
    /** When it was chosen (ISO); null: not known. */
    at: string | null;
    removed?: true;
    source?: HousePortraitSource;
    portrait?: PortraitImage;
    photo?: PortraitImage;
    top?: PortraitImage & { source: HousePortraitSource };
}

/** A house's row of `GET /houses/portraits`. */
export interface PortraitRow extends PortraitChoice {
    house: string;
    id?: string;
    /** The choices before this one, the newest first. */
    earlier: PortraitChoice[];
}

const SHA = /^[0-9a-f]{64}$/;
const REV = /^[0-9a-f]{16}$/;

const rec = (v: unknown): Record<string, unknown> | null =>
    (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

/**
 * A source as another device said it. One this app does not know (a newer
 * `kind`, `view`, a crop it cannot read) is kept as a picture of one's own
 * for private use: outputs for others then leave it out.
 */
export function receivedSource(value: unknown): HousePortraitSource {
    const s = rec(value) ?? {};
    const known = sanitizeHousePortraitSource(s);
    if (known && known.by === 'user' && (s.view === undefined || known.view)) return known;
    const words = (x: unknown): string | undefined => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 400) : undefined);
    const source = known?.source ?? sanitizeHousePortraitSource({ by: 'user', from: { kind: 'own' }, region: FULL, source: s.source })?.source;
    return {
        by: 'user', from: known?.from ?? { kind: 'own' }, region: known?.region ?? { ...FULL },
        ...(known?.quarterTurns ? { quarterTurns: known.quarterTurns } : {}), ...(known?.angle ? { angle: known.angle } : {}),
        ...(known?.mirror ? { mirror: true as const } : {}),
        ...(words(s.credit) ? { credit: words(s.credit)! } : {}), ...(words(s.license) ? { license: words(s.license)! } : {}),
        ...(source ? { source } : {}), private: true, ...(known?.view ? { view: known.view } : {}), ...(known?.taken ? { taken: known.taken } : {}),
    };
}

/** The whole picture (from its top left). */
const FULL = { x: 0, y: 0, w: 1, h: 1 };

function imageOf(value: unknown): PortraitImage | null {
    const r = rec(value);
    if (!r || typeof r.sha !== 'string' || !SHA.test(r.sha)) return null;
    const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
    return { sha: r.sha, bytes: n(r.bytes), width: n(r.width), height: n(r.height) };
}

function choiceOf(value: unknown): PortraitChoice | null {
    const r = rec(value);
    if (!r || typeof r.rev !== 'string' || !REV.test(r.rev)) return null;
    const t = typeof r.at === 'string' ? Date.parse(r.at) : NaN;
    const at = Number.isFinite(t) ? new Date(t).toISOString() : null;
    if (r.removed === true) return { rev: r.rev, at, removed: true };
    const portrait = imageOf(r.portrait);
    if (!portrait) return null;
    const photo = imageOf(r.photo);
    const top = imageOf(r.top);
    return {
        rev: r.rev, at, source: receivedSource(r.source), portrait, ...(photo ? { photo } : {}),
        ...(top ? { top: { ...top, source: receivedSource(rec(r.top)!.source) } } : {}),
    };
}

/** One row, checked; null: not a row this app reads (the house is then left as it is). */
export function sanitizePortraitRow(value: unknown): PortraitRow | null {
    const r = rec(value);
    const now = choiceOf(r);
    if (!r || !now || typeof r.house !== 'string' || !r.house || r.house.length > 300) return null;
    const earlier = (Array.isArray(r.earlier) ? r.earlier : []).slice(0, 20).map(choiceOf).filter((c): c is PortraitChoice => !!c && !c.removed);
    return { ...now, house: r.house, ...(typeof r.id === 'string' && /^A\d{1,9}$/.test(r.id) ? { id: r.id } : {}), earlier };
}

// ==================== THE TREE'S PORTRAIT ====================

/** What a house's entry says of its portrait: chosen by a person, made by the app, removed by a person, nothing. */
export type PortraitKind = 'user' | 'auto' | 'off' | 'none';

export function portraitKind(user: HouseUserData | undefined): PortraitKind {
    if (user?.portrait) return user.portraitSource?.by === 'auto' ? 'auto' : 'user';
    return user?.portraitOff ? 'off' : 'none';
}

/** The bytes of a base64 data URL, or null. */
export function dataUrlBytes(url: string): Uint8Array | null {
    const at = url.indexOf(';base64,');
    if (!url.startsWith('data:') || at < 0) return null;
    try {
        const text = atob(url.slice(at + 8));
        const out = new Uint8Array(text.length);
        for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
        return out;
    } catch {
        return null;
    }
}

/** The SHA-256 of an image's bytes, without waiting; null: not known (a pooled image not in the catalog). */
export function imageShaNow(value: string): string | null {
    if (isPoolRef(value)) return imageMetaOf(value)?.sha ?? null;
    const bytes = dataUrlBytes(value);
    if (!bytes) return null;
    const h = createSha256();
    h.update(bytes);
    return h.digestHex();
}

/**
 * What a house's portrait is, in a few words to compare: its pictures by
 * their bytes (the same as a data URL and as a reference of the pool) and
 * their sources. Null: a picture's hash is not known now.
 */
export function portraitPrint(user: HouseUserData | undefined): string | null {
    const kind = portraitKind(user);
    if (kind === 'none' || kind === 'off') return kind;
    const shas: string[] = [];
    for (const v of HOUSE_IMAGE_FIELDS.map(key => user![key])) {
        const sha = v ? imageShaNow(v) : '-';
        if (!sha) return null;
        shas.push(sha.slice(0, 16));
    }
    return printOf(shas, user!.portraitSource, user!.topView ? user!.topViewSource : undefined);
}

const printOf = (shas: readonly string[], source: HousePortraitSource | undefined, top: HousePortraitSource | undefined): string =>
    hash(JSON.stringify([shas, source ?? null, top ?? null], stable)).slice(0, 24);

/** portraitPrint of what a row of the research would put into the tree. */
export function rowPrint(row: PortraitChoice): string {
    if (row.removed || !row.portrait) return 'off';
    return printOf([row.portrait, row.photo, row.top].map(i => i?.sha.slice(0, 16) ?? '-'), row.source, row.top?.source);
}

/**
 * The tree's portrait is this choice of the research without its view from
 * above. The app itself takes none off a street snapshot and leaves the rest
 * as it was: the picture was lost when the tree was read (up to 3.43).
 */
const lostTopView = (user: HouseUserData | undefined, c: PortraitChoice): boolean =>
    !!c.top && !c.removed && portraitKind(user) === 'user' && !user!.topView && rowPrint({ ...c, top: undefined }) === portraitPrint(user);

/** JSON.stringify's replacer: an object's keys in one order. */
function stable(_key: string, v: unknown): unknown {
    const r = rec(v);
    return r ? Object.fromEntries(Object.keys(r).sort().map(k => [k, r[k]])) : v;
}

function hash(text: string): string {
    const h = createSha256();
    h.update(new TextEncoder().encode(text));
    return h.digestHex();
}

/** A house's portrait fields, for a patch of its entry. */
export type PortraitFields = Pick<HouseUserData, 'portrait' | 'portraitSource' | 'photo' | 'portraitOff' | 'topView' | 'topViewSource'>;

const FIELDS = ['portrait', 'portraitSource', 'photo', 'portraitOff', 'topView', 'topViewSource', 'privateLeft'] as const;

/** A house's entry with its portrait's fields replaced; all else of the house stays. Undefined: nothing is left. */
export function withPortraitFields(user: HouseUserData | undefined, fields: PortraitFields): HouseUserData | undefined {
    const next: HouseUserData = { ...(user ?? {}) };
    for (const k of FIELDS) delete next[k];
    Object.assign(next, fields);
    return Object.keys(next).length ? next : undefined;
}

// ==================== THE BOOK ====================

/** What this device knows of one house's portrait. */
export interface PortraitNote {
    /** The research's rev the tree's portrait stands on. */
    rev?: string;
    /** portraitPrint of the tree's portrait then (missing: not known yet). */
    print?: string;
    /** When it was chosen or removed (ISO), here or on the device it came from. */
    at?: string;
    /** The research has not heard of it yet. */
    send?: true;
    /** The research refused this very portrait for good: not sent again until it changes. */
    refused?: true;
    /** The research keeps this very portrait among the earlier ones: its row holds, this one is not sent again. */
    given?: true;
    /** It came with another research: never sent to this one on its own. */
    foreign?: true;
}

export interface PortraitBook {
    research: string;
    houses: Record<string, PortraitNote>;
    /** What was known with the researches the tree was with before, by their id: taken up again when it is back with one. */
    past?: Record<string, Record<string, PortraitNote>>;
}

const BOOK = 'strom-house-portraits:';

/** A house's name in the book. */
export function bookKey(id: HouseId): string {
    return hash(`strom-house|${id}`).slice(0, 16);
}

/** Books this browser could not store (its storage is full), by the tree: they hold until the app is closed. */
const unstored = new Map<TreeId, string>();

function notesOf(value: unknown, foreign: boolean): Record<string, PortraitNote> {
    const out: Record<string, PortraitNote> = {};
    for (const [k, v] of Object.entries(rec(value) ?? {})) {
        const n = rec(v);
        if (!n || !/^[0-9a-f]{16}$/.test(k)) continue;
        out[k] = {
            ...(!foreign && typeof n.rev === 'string' ? { rev: n.rev } : {}), ...(typeof n.print === 'string' ? { print: n.print } : {}),
            ...(typeof n.at === 'string' ? { at: n.at } : {}), ...(!foreign && n.send === true ? { send: true as const } : {}),
            ...(!foreign && n.refused === true ? { refused: true as const } : {}), ...(!foreign && n.given === true ? { given: true as const } : {}),
            ...(foreign || n.foreign === true ? { foreign: true as const } : {}),
        };
    }
    return out;
}

/**
 * The tree's book with `research`. A tree that was with another research
 * before gets a new one: what came from there, or was sent there, is marked
 * `foreign`, so one research's portraits never go to another by themselves.
 * Back with a research it was with before, the houses whose portrait is the
 * one known there go on where they were; the rest stays foreign.
 */
export function readPortraitBook(treeId: TreeId, research: string): PortraitBook {
    const id = research.toLowerCase();
    try {
        const r = rec(JSON.parse(unstored.get(treeId) ?? localStorage.getItem(BOOK + treeId) ?? 'null'));
        if (!r || !rec(r.houses) || typeof r.research !== 'string') return { research: id, houses: {} };
        const past: Record<string, Record<string, PortraitNote>> = {};
        for (const [k, v] of Object.entries(rec(r.past) ?? {})) past[k] = notesOf(v, false);
        if (r.research === id) return { research: id, houses: notesOf(r.houses, false), ...(Object.keys(past).length ? { past } : {}) };
        const houses = notesOf(r.houses, true);
        for (const [k, known] of Object.entries(past[id] ?? {})) {
            if (!houses[k] || (known.print !== undefined && houses[k].print === known.print)) houses[k] = known;
        }
        delete past[id];
        past[r.research] = notesOf(r.houses, false);
        return { research: id, houses, past };
    } catch { /* unreadable: a new one */ }
    return { research: id, houses: {} };
}

/** False: this browser did not store it; it holds until the app is closed (portraitBookUnstored). */
export function writePortraitBook(treeId: TreeId, book: PortraitBook): boolean {
    const text = JSON.stringify(book);
    try {
        if (Object.keys(book.houses).length || Object.keys(book.past ?? {}).length) localStorage.setItem(BOOK + treeId, text);
        else localStorage.removeItem(BOOK + treeId);
        unstored.delete(treeId);
        return true;
    } catch {
        unstored.set(treeId, text);
        return false;
    }
}

/** What this device knows of the tree's portraits is not stored: gone when the app is closed. */
export function portraitBookUnstored(treeId: TreeId): boolean {
    return unstored.has(treeId);
}

/** The tree is deleted. */
export function forgetPortraitBook(treeId: TreeId): void {
    unstored.delete(treeId);
    try { localStorage.removeItem(BOOK + treeId); } catch { /* nothing kept */ }
}

type Houses = Readonly<Record<HouseId, HouseUserData>> | undefined;

const samePortrait = (a: HouseUserData | undefined, b: HouseUserData | undefined): boolean => {
    if (a === b) return true;
    if (!FIELDS.some(k => a?.[k] !== b?.[k] && JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k]))) return true;
    const x = portraitPrint(a);
    return x !== null && x === portraitPrint(b);
};

/**
 * Notes in `book` what a person's edit, undo or redo did to the portraits
 * (`before`, `after`: the tree's houses): each one chosen, cut anew or
 * removed is to be sent with the time `now`. The app's own portrait coming or
 * going is no choice. A portrait that only moved to another house's entry
 * (two houses joined, a key renamed: `moved`) takes its note along. True when
 * the book changed.
 */
export function notePortraitEdits(book: PortraitBook, before: Houses, after: Houses, now: string, opts: { moved?: boolean } = {}): boolean {
    const ids = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})] as HouseId[]);
    const changed = [...ids].filter(id => !samePortrait(before?.[id], after?.[id]));
    if (!changed.length) return false;
    const gone = changed.filter(id => portraitKind(after?.[id]) === 'none' && ['user', 'off'].includes(portraitKind(before?.[id])));
    let wrote = false;
    for (const id of changed) {
        const key = bookKey(id);
        const had = book.houses[key];
        const was = portraitKind(before?.[id]);
        const is = portraitKind(after?.[id]);
        const from = is === 'none' ? undefined : gone.find(g => g !== id && samePortrait(before?.[g], after?.[id]));
        if (from && opts.moved) {
            const note = book.houses[bookKey(from)];
            if (note) { book.houses[key] = note; delete book.houses[bookKey(from)]; wrote = true; }
            continue;
        }
        if (opts.moved) continue;
        // Joined into another house, which took the portrait over: not removed.
        if (is === 'none' && gone.includes(id) && changed.some(o => o !== id && portraitKind(after?.[o]) !== 'none' && samePortrait(before?.[id], after?.[o]))) {
            if (had) { delete book.houses[key]; wrote = true; }
            continue;
        }
        if ((was === 'auto' || was === 'none' || was === 'off') && is === 'none') continue;
        if ((was === 'auto' || was === 'none') && is === 'auto') continue;
        wrote = true;
        // Chosen and taken back before the research heard of it: as if it never was.
        if (had?.send && !had.rev && (is === 'none' || is === 'auto')) {
            delete book.houses[key];
            continue;
        }
        const print = portraitPrint(after?.[id]);
        book.houses[key] = { ...(had?.rev ? { rev: had.rev } : {}), ...(print ? { print } : {}), at: now, send: true };
    }
    return wrote;
}

// ==================== ONE HOUSE'S NEXT STEP ====================

export type PortraitStep =
    | { do: 'none' }
    /** To the research: `at` and `base` only for a choice whose time is known. */
    | { do: 'send'; remove: boolean; at?: string; base?: string }
    /** The research's row into the tree. */
    | { do: 'take' }
    /** The tree already has what the row says: only its rev is noted. */
    | { do: 'adopt' }
    /** The note says nothing any more. */
    | { do: 'forget' };

/**
 * What is to be done with one house now. `row`: the research's row (undefined
 * none, null the list could not be read). `same`: the tree's picture is the
 * row's, with the same source (rowPrint). `first`: portraits of an unknown time may go out as the first ones
 * (the computer, B4); elsewhere they only go beside a row that holds.
 */
export function portraitStep(input: {
    note: PortraitNote | undefined;
    user: HouseUserData | undefined;
    row: (PortraitChoice & { earlier?: readonly PortraitChoice[] }) | null | undefined;
    same?: boolean;
    first: boolean;
}): PortraitStep {
    const { note, user, row } = input;
    const kind = portraitKind(user);
    const print = portraitPrint(user);
    const asNoted = !!note && (note.print === undefined || print === null || note.print === print);
    if (note?.send && asNoted && !note.refused) {
        const remove = kind === 'none' || kind === 'off';
        // Nothing the research could know of was there to remove.
        if (kind === 'none' && !note.rev && !row) return { do: 'forget' };
        return { do: 'send', remove, ...(note.at ? { at: note.at } : {}), ...(note.rev ? { base: note.rev } : {}) };
    }
    // Refused for good, or chosen with another research: left as it is until a person chooses anew.
    if (note && asNoted && (note.refused || note.foreign)) return { do: 'none' };
    // A view from above lost here comes back from the research, and never goes there as a choice without it.
    if (row && !(note?.rev === row.rev && asNoted) && [row, ...row.earlier ?? []].some(c => lostTopView(user, c))) return { do: 'take' };
    const chosen = kind === 'user' || kind === 'off';
    if (note?.rev && asNoted) {
        if (row?.rev === note.rev || row === null) return { do: 'none' };
        const again: PortraitStep = { do: 'send', remove: kind === 'off', ...(note.at ? { at: note.at } : {}) };
        // The research has none of this house (its portraits were lost): this one goes there again.
        if (!row) return chosen && (note.at || input.first) ? again : { do: 'none' };
        // It knows this one among the earlier ones, or a picture was taken off since by a newer choice: the row holds.
        const known = !row.earlier || row.earlier.some(c => c.rev === note.rev);
        const removedBefore = kind === 'off' && (!note.at || (row.at ?? '') >= note.at);
        return known || !chosen || removedBefore ? { do: 'take' } : again;
    }
    const mine = chosen && !(note && asNoted && note.given);
    if (row && mine && note?.rev && !note.foreign && !(row.removed ? kind === 'off' : input.same)) {
        // Changed while nothing was noted (an older version of the app, a full storage): newer than the row it stood on,
        // unless it is one the research has among the earlier ones (an older backup of the tree).
        if (row.earlier?.some(c => print !== null && rowPrint(c) === print)) return { do: 'take' };
        if (row.rev === note.rev) return { do: 'send', remove: kind === 'off', base: note.rev };
    }
    if (row) {
        if (row.removed ? kind === 'off' : input.same) return { do: 'adopt' };
        // Chosen here, nobody knows when: kept among the earlier ones, then the row holds.
        return mine ? { do: 'send', remove: kind === 'off' } : { do: 'take' };
    }
    return mine && row !== null && input.first ? { do: 'send', remove: kind === 'off' } : { do: 'none' };
}
