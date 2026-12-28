/**
 * The app's own records in a GEDCOM file (spec 168 U3, the interface of
 * docs/ZADANI_VYZKUM_strom-na-zarizeni.md §2–§7, confirmed by Strom
 * Research): the lists of people, the saved views of the Table, a portrait's
 * crop and the "not an error" marks, so a device gets the whole tree.
 *
 *   0 HEAD
 *   1 _STROM_LISTS Y            the file carries the lists (each, deletions too)
 *   2 _DROP added30             a ready-made list deleted (personListsDropped)
 *   1 _STROM_VIEWS Y            …the saved views
 *   1 _STROM_CROPS Y            …each portrait's crop: a portrait without one has none
 *   1 _STROM_NOTERRS Y          …the "not an error" marks (the app's own file only)
 *   0 @L1@ _STROM_LIST
 *   1 _STROM_ID pl-7f3k2q       the list's id
 *   1 _UPD 2026-12-06T09:14:03.120Z
 *   1 _DATA {"id":"pl-7f3k2q",…} the whole PersonList as JSON, people as "@I1@"
 *   2 CONC …
 *   0 @L2@ _STROM_LIST
 *   1 _STROM_ID pl-2m9xwa
 *   1 _UPD 2026-12-05T18:00:00.000Z
 *   1 _DEL Y                    deleted then (no _DATA)
 *   0 @V1@ _STROM_VIEW          a TableView, the same way
 *   0 @N1@ _STROM_NOTERR
 *   1 TYPE possibleDuplicate
 *   1 _PERS @I3@                one line per person (0–20)
 *   1 _SUBJ 1848
 *   1 _AT 2026-11-30T20:11:00.000Z
 *   1 _BY research
 *
 * A crop sits under its portrait's OBJE (`2 _STROM_CROP x,y,w,h` with
 * exactly one source under it: `3 _STROM_SHA`, `3 _STROM_DATA` or
 * `3 _FAM @F1@`, and `3 _TURN`, `3 _ANGLE`, `3 _MIRROR Y`).
 *
 * `_DATA` is written and read as it is: no GEDCOM `@@` escaping (a reader
 * takes the raw lines), cut on whole characters by the writer, joined
 * before JSON.parse by the reader wherever the cut fell. Inside the JSON a
 * person or a couple is the string `"@<xref>@"` of the file; any other
 * string that starts with `@` gets one more `@` in front.
 */

import type { AppRecordsIn, Attachment, DeletedItemMark, HeldPortraitCrop, PersonList, PortraitSource, QualityDismissal, StromData, TableView } from './types.js';
import { asksPortrait, eachFileOnce, filesWithSha, listsWithFilesMoved, ruleWithFiles } from './item-lists.js';
import { isItemList, isPeopleList, listsWithLastNames, withKindRestored, type ItemList } from './list-kinds.js';
import { sanitizePersonList, sanitizePersonListsDropped } from './person-lists-data.js';
import { sanitizeTableView } from './table-views-data.js';
import { isPortraitSourceShape } from './photo.js';
import { cachedDataUrlSha, catalogSha, dataUrlBytes } from './research-media-ref.js';
import { createSha256, normalizeSha256 } from './sha256.js';
import { isPoolRef, POOL_REF, standInOf } from './image-ref.js';

/** Header marks (under HEAD, level 1). */
export const LISTS_MARK = '_STROM_LISTS';
export const VIEWS_MARK = '_STROM_VIEWS';
export const CROPS_MARK = '_STROM_CROPS';
export const NOTERRS_MARK = '_STROM_NOTERRS';
/** The records (level 0). */
export const LIST_RECORD = '_STROM_LIST';
export const VIEW_RECORD = '_STROM_VIEW';
export const NOTERR_RECORD = '_STROM_NOTERR';
/** A portrait's crop (level 2 under the portrait's OBJE). */
export const CROP_TAG = '_STROM_CROP';

/**
 * A person a stored rule names who is not in the tree (the research gave
 * `null`, V3): a name that is no person's id, so the rule stays and is told
 * by the name kept beside it.
 */
export const MISSING_PERSON_ID = 'missing';

/** The most records of each kind a file gives (the research's limits, V8). */
export const MAX_LISTS = 1000;
export const MAX_VIEWS = 200;
export const MAX_NOTERRS = 50000;
/** The most bytes of one `_DATA` once joined (V8: 256 KiB of UTF-8). */
export const MAX_DATA_CHARS = 256 * 1024;
/** The most people of one `_STROM_NOTERR`. */
export const MAX_NOTERR_PERSONS = 20;

// ==================== WRITING ====================

/** How the ids of the tree are written in the file: their xrefs (with the @ signs). */
export interface GedcomRefsOut {
    /** A person's xref (`@I1@`), none when the person is not in the file. */
    person(id: string): string | undefined;
    /** A couple's xref (`@F1@`), none when it is not in the file. */
    family(id: string): string | undefined;
    /** Whether a string is an id of the tree's people or couples (one not in the file goes as null). */
    isTreeId(id: string): boolean;
}

/**
 * A value with the people and couples as the file's xrefs (spec §2): every
 * string equal to an id of the tree's (generated ids are unique random
 * tokens: a string equal to one IS that id), keys left as they are; an id
 * of someone not in the file is null; any other string starting with `@`
 * gets one more `@`.
 */
export function encodeRefs(value: unknown, refs: GedcomRefsOut): unknown {
    if (typeof value === 'string') {
        const x = refs.person(value) ?? refs.family(value);
        if (x) return x;
        if (refs.isTreeId(value)) return null;
        return value.startsWith('@') ? '@' + value : value;
    }
    if (Array.isArray(value)) return value.map(v => encodeRefs(v, refs));
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = encodeRefs(v, refs);
        return out;
    }
    return value;
}

/** One `_STROM_LIST` / `_STROM_VIEW` as written: its id, time and JSON (none for a deletion). */
export interface AppItemOut {
    id: string;
    upd: string;
    /** The `_DATA` text; undefined: `_DEL Y`. */
    data?: string;
}

/** A time for `_UPD`: the item's own, else the epoch (an item saved before it had one). */
function updOf(v: string | undefined): string {
    return v && !Number.isNaN(Date.parse(v)) ? v : new Date(0).toISOString();
}

/** A list of materials with the hashes of its files, and of those its rule names; what a rule gives has each file once. */
function mediaListOut(l: ItemList, files: StromData['media'], shaOf: (a: Attachment) => string | undefined): ItemList {
    const media = filesWithSha(l.media ?? [], files, shaOf);
    const custom = l.custom && { ...l.custom, root: ruleWithFiles(l.custom.root, item => filesWithSha([item], files, shaOf)[0] as typeof item) };
    return { ...l, media: l.custom?.auto ? eachFileOnce(media) : media, ...(custom ? { custom } : {}) };
}

/** The lists of a tree as `_STROM_LIST` records: each list, then each deletion not given back yet. */
export function gedcomListItems(data: StromData, refs: GedcomRefsOut, shaOf: (a: Attachment) => string | undefined = a => workingCopySha(a.dataUrl)): AppItemOut[] {
    const out: AppItemOut[] = [];
    const seen = new Set<string>();
    for (const l of data.personLists ?? []) {
        if (!l?.id || seen.has(l.id)) continue;
        seen.add(l.id);
        // A file goes with its hash: its attachment's id is only this tree's (another device, the same tree after a load).
        const sent = isItemList(l) && l.kind === 'media' ? mediaListOut(l, data.media, shaOf) : l;
        out.push({ id: l.id, upd: updOf(l.updated), data: JSON.stringify(encodeRefs(sent, refs)) });
    }
    for (const d of data.personListsDeleted ?? []) {
        if (seen.has(d.id)) continue;
        seen.add(d.id);
        out.push({ id: d.id, upd: updOf(d.at) });
    }
    return out;
}

/** The saved views of a tree as `_STROM_VIEW` records, the same way. */
export function gedcomViewItems(data: StromData, refs: GedcomRefsOut): AppItemOut[] {
    const out: AppItemOut[] = [];
    const seen = new Set<string>();
    for (const v of data.tableViews ?? []) {
        if (!v?.id || seen.has(v.id)) continue;
        seen.add(v.id);
        out.push({ id: v.id, upd: updOf(v.updated), data: JSON.stringify(encodeRefs(v, refs)) });
    }
    for (const d of data.tableViewsDeleted ?? []) {
        if (seen.has(d.id)) continue;
        seen.add(d.id);
        out.push({ id: d.id, upd: updOf(d.at) });
    }
    return out;
}

/** A fraction of the crop's frame with four decimals ("-0" never). */
function frac(n: number): string {
    const s = n.toFixed(4);
    return s === '-0.0000' ? '0.0000' : s;
}

/**
 * The lines of a portrait's crop under its OBJE at `level` (2), its source
 * written by `source`: the original's hash, the working copy's hash or the
 * couple's xref; none when the crop has no source in the file.
 */
export function gedcomCropLines(level: number, crop: PortraitSource, source: { sha?: string; dataSha?: string; family?: string } | null): string[] {
    if (!source || !isPortraitSourceShape(crop)) return [];
    const src = source.sha ? `_STROM_SHA ${source.sha}` : source.dataSha ? `_STROM_DATA ${source.dataSha}` : source.family ? `_FAM ${source.family}` : '';
    if (!src) return [];
    const r = crop.region;
    const out = [`${level} ${CROP_TAG} ${[r.x, r.y, r.w, r.h].map(frac).join(',')}`, `${level + 1} ${src}`];
    if (crop.quarterTurns) out.push(`${level + 1} _TURN ${crop.quarterTurns}`);
    if (crop.angle) out.push(`${level + 1} _ANGLE ${crop.angle}`);
    if (crop.mirror) out.push(`${level + 1} _MIRROR Y`);
    return out;
}

/** A held crop's stand-in source for the shape checks of a crop (never written). */
const HELD_STAND_IN = 'held';

/**
 * The lines of a crop the tree holds without its original
 * (Person.photoCropHeld), as the file gave it: its source by the hash it
 * came with, or the couple's xref (`family` of the union, none when the
 * union is not in the file: no lines).
 */
export function gedcomHeldCropLines(level: number, held: HeldPortraitCrop, family: (partnershipId: string) => string | undefined): string[] {
    const { sha, dataSha, partnershipId, ...crop } = held;
    const fam = partnershipId ? family(partnershipId) : undefined;
    const source = sha ? { sha } : dataSha ? { dataSha } : fam ? { family: fam } : null;
    return gedcomCropLines(level, { ...crop, attachmentId: HELD_STAND_IN }, source);
}

/**
 * The SHA-256 of a picture's working copy (`_STROM_DATA` of a crop's
 * source, the key the research holds the file by): a pooled image's by the
 * image catalog, a data URL's hashed now (once per page); undefined when
 * not known.
 */
export function workingCopySha(value: string | undefined): string | undefined {
    if (!value) return undefined;
    if (isPoolRef(value)) return catalogSha(value);
    const standIn = standInOf(value);
    if (standIn) return catalogSha(POOL_REF + standIn.id);
    if (!value.startsWith('data:')) return undefined;
    const had = cachedDataUrlSha(value);
    if (had) return had;
    const bytes = dataUrlBytes(value);
    if (!bytes) return undefined;
    const h = createSha256();
    h.update(bytes);
    return h.digestHex();
}

/** One "not an error" mark as a `_STROM_NOTERR`: its people as xrefs; none when it had people and none is in the file. */
export interface NoErrOut {
    kind: string;
    persons: string[];
    subject?: string;
    at: string;
    by?: 'research';
}

export function gedcomNoErrItems(data: StromData, refs: GedcomRefsOut): NoErrOut[] {
    const out: NoErrOut[] = [];
    for (const d of data.qualityDismissed ?? []) {
        if (!d?.kind) continue;
        const persons = d.persons.map(p => refs.person(p)).filter((x): x is string => !!x).slice(0, MAX_NOTERR_PERSONS);
        if (d.persons.length && !persons.length) continue;
        if (!persons.length && !d.subject) continue;
        out.push({ kind: d.kind, persons, ...(d.subject ? { subject: d.subject } : {}), at: d.at, ...(d.by ? { by: d.by } : {}) });
    }
    return out;
}

// ==================== READING ====================

/** A `_STROM_LIST` / `_STROM_VIEW` being read, as written. */
export interface RawAppItem {
    kind: 'list' | 'view';
    id?: string;
    upd?: string;
    del?: boolean;
    /** The `_DATA` text joined (raw: no @@ undone); undefined without one. */
    data?: string;
    /** Too long: left out. */
    tooLong?: boolean;
    /** The level-1 tag the following lines belong to. */
    sub: string | null;
}

/** A `_STROM_NOTERR` being read. */
export interface RawNoErr {
    kind?: string;
    persons: string[];
    subject?: string;
    at?: string;
    by?: string;
    sub: string | null;
}

/** A `_STROM_CROP` read under a portrait's OBJE. */
export interface RawCrop {
    region: string;
    sha?: string;
    dataSha?: string;
    family?: string;
    turn?: string;
    angle?: string;
    mirror?: boolean;
}

/** What a file's header says of the app's records (spec 168 U3). */
export interface RawAppMarks {
    lists?: boolean;
    views?: boolean;
    crops?: boolean;
    notErrs?: boolean;
    /** `2 _DROP` under `_STROM_LISTS`. */
    dropped: string[];
}

/**
 * The value of a physical line exactly as written: what follows the tag and
 * one space (no trimming, no `@@` undone). '' when the line has none.
 */
export function rawLineValue(line: string | undefined): string {
    if (line === undefined) return '';
    const m = /^\s*\d+\s+\S+ (.*)$/s.exec(line.replace(/\r$/, ''));
    return m ? m[1] : '';
}

export function openAppItem(kind: 'list' | 'view'): RawAppItem {
    return { kind, sub: null };
}

/** One line under a `_STROM_LIST` / `_STROM_VIEW` (`raw`: the line's value as written); lines it does not know are skipped (V4). */
export function readAppItemLine(rec: RawAppItem, level: number, tag: string, value: string, raw: string): void {
    if (level === 1) {
        rec.sub = tag;
        switch (tag) {
            case '_STROM_ID': if (value.trim() && rec.id === undefined) rec.id = value.trim(); break;
            case '_UPD': if (value.trim() && rec.upd === undefined) rec.upd = value.trim(); break;
            case '_DEL': rec.del = /^y(es)?$/i.test(value.trim()); break;
            case '_DATA': if (rec.data === undefined) rec.data = raw; else rec.sub = null; break;
            default: rec.sub = null;
        }
        return;
    }
    if (level === 2 && rec.sub === '_DATA' && rec.data !== undefined && !rec.tooLong && (tag === 'CONC' || tag === 'CONT')) {
        rec.data += (tag === 'CONT' ? '\n' : '') + raw;
        if (rec.data.length > MAX_DATA_CHARS) { rec.tooLong = true; rec.data = undefined; }
    }
}

export function openNoErr(): RawNoErr {
    return { persons: [], sub: null };
}

/** One line under a `_STROM_NOTERR`; lines it does not know are skipped. */
export function readNoErrLine(rec: RawNoErr, level: number, tag: string, value: string): void {
    if (level === 1) {
        rec.sub = tag;
        const v = value.trim();
        switch (tag) {
            case 'TYPE': if (v && rec.kind === undefined) rec.kind = v.slice(0, 200); break;
            case '_PERS': if (/^@[^@\s]+@$/.test(v) && rec.persons.length < MAX_NOTERR_PERSONS) rec.persons.push(v); break;
            case '_SUBJ': if (rec.subject === undefined) rec.subject = value.slice(0, 1000); break;
            case '_AT': if (v && rec.at === undefined) rec.at = v; break;
            case '_BY': if (v && rec.by === undefined) rec.by = v; break;
            default: rec.sub = null;
        }
        return;
    }
    if (level === 2 && rec.sub === '_SUBJ' && rec.subject !== undefined && (tag === 'CONC' || tag === 'CONT')) {
        rec.subject = (rec.subject + (tag === 'CONT' ? ' ' : '') + value).slice(0, 1000);
    }
}

/** One line under a `_STROM_CROP` (level 3). */
export function readCropLine(crop: RawCrop, tag: string, value: string): void {
    const v = value.trim();
    switch (tag) {
        case '_STROM_SHA': if (crop.sha === undefined) crop.sha = v; break;
        case '_STROM_DATA': if (crop.dataSha === undefined) crop.dataSha = v; break;
        case '_FAM': if (crop.family === undefined && /^@[^@\s]+@$/.test(v)) crop.family = v; break;
        case '_TURN': crop.turn = v; break;
        case '_ANGLE': crop.angle = v; break;
        case '_MIRROR': crop.mirror = /^y(es)?$/i.test(v); break;
    }
}

/** How the file's xrefs become the tree's ids. */
export interface GedcomRefsIn {
    /** The person a `@xref@` is, none when the file has no such person. */
    person(xref: string): string | undefined;
    /** The couple a `@xref@` is. */
    family(xref: string): string | undefined;
}

const POINTER = /^@[^@\s]+@$/;

/**
 * The value back with the tree's ids (the reverse of encodeRefs): `"@xref@"`
 * the person or couple, null when the file has none; `"@@…"` one `@` less.
 * A null of a list (personIds, removed, done, except…) is left out; a null
 * where one person is named (`personId`) and of `rodIds` is a person not in
 * the tree (MISSING_PERSON_ID): the rule stays and its kept name tells it.
 */
export function decodeRefs(value: unknown, refs: GedcomRefsIn, key = ''): unknown {
    if (typeof value === 'string') {
        if (value.startsWith('@@')) return value.slice(1);
        if (POINTER.test(value)) return refs.person(value) ?? refs.family(value) ?? null;
        return value;
    }
    if (Array.isArray(value)) {
        const items = value.map(v => decodeRefs(v, refs));
        return key === 'rodIds' ? items.map(v => v === null ? MISSING_PERSON_ID : v) : items.filter(v => v !== null);
    }
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) {
            const d = decodeRefs(v, refs, k);
            out[k] = d === null && k === 'personId' ? MISSING_PERSON_ID : d;
        }
        return out;
    }
    return value;
}

/** A valid ISO time, else undefined. */
function timeOf(v: string | undefined): string | undefined {
    return v && !Number.isNaN(Date.parse(v)) ? v : undefined;
}

/** The items read back: those the file holds and those it says were deleted (only well-formed ones, one per id). */
export function appItemsFromRecords<T extends { id: string }>(records: readonly RawAppItem[], refs: GedcomRefsIn,
    sanitize: (raw: unknown) => T | null): { items: T[]; deleted: DeletedItemMark[] } {
    const items: T[] = [];
    const deleted: DeletedItemMark[] = [];
    const seen = new Set<string>();
    for (const r of records) {
        const upd = timeOf(r.upd);
        if (!r.id || !upd || seen.has(r.id)) continue;
        if (r.del) {
            seen.add(r.id);
            deleted.push({ id: r.id, at: upd });
            continue;
        }
        if (r.data === undefined) continue;
        let parsed: unknown;
        try {
            parsed = JSON.parse(r.data);
        } catch {
            continue;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
        const item = sanitize({ ...(decodeRefs(parsed, refs) as Record<string, unknown>), id: r.id, updated: upd });
        if (!item) continue;
        seen.add(r.id);
        items.push(item);
    }
    return { items, deleted };
}

export function listsFromRecords(records: readonly RawAppItem[], refs: GedcomRefsIn): { items: PersonList[]; deleted: DeletedItemMark[] } {
    return appItemsFromRecords(records.filter(r => r.kind === 'list'), refs, sanitizePersonList);
}

export function viewsFromRecords(records: readonly RawAppItem[], refs: GedcomRefsIn): { items: TableView[]; deleted: DeletedItemMark[] } {
    return appItemsFromRecords(records.filter(r => r.kind === 'view'), refs, sanitizeTableView);
}

/** The "not an error" marks read back (people the file does not have left out; a mark left with none, without a subject, dropped). */
export function noErrsFromRecords(records: readonly RawNoErr[], refs: GedcomRefsIn): QualityDismissal[] {
    const out: QualityDismissal[] = [];
    for (const r of records) {
        if (!r.kind) continue;
        const persons = [...new Set(r.persons.map(x => refs.person(x)).filter((p): p is string => !!p))].sort();
        if (r.persons.length && !persons.length) continue;
        if (!persons.length && !r.subject?.trim()) continue;
        out.push({
            kind: r.kind, persons, at: timeOf(r.at) ?? new Date(0).toISOString(),
            ...(r.subject?.trim() ? { subject: r.subject.trim() } : {}),
            ...(r.by === 'research' ? { by: 'research' as const } : {}),
        });
    }
    return out;
}

/** "x,y,w,h" of a `_STROM_CROP`: the frame, else null (never clamped to 0–1: the app checks it whole). */
export function cropRegionOf(raw: string): PortraitSource['region'] | null {
    const parts = raw.trim().split(/\s*,\s*/);
    if (parts.length !== 4) return null;
    const [x, y, w, h] = parts.map(Number);
    return [x, y, w, h].every(Number.isFinite) ? { x, y, w, h } : null;
}

/**
 * A crop read back with its source found (`attachmentId` or
 * `partnershipId`), when it is a valid one; else null (the portrait stays,
 * the crop goes: spec 107).
 */
export function portraitSourceOf(raw: RawCrop, source: { attachmentId: string } | { partnershipId: string } | null): PortraitSource | null {
    const region = cropRegionOf(raw.region);
    if (!region || !source) return null;
    const out: PortraitSource = { region, ...source } as PortraitSource;
    const turn = Number(raw.turn);
    if (turn === 1 || turn === 2 || turn === 3) out.quarterTurns = turn;
    const angle = raw.angle !== undefined ? Number(raw.angle) : NaN;
    if (Number.isFinite(angle) && angle !== 0) out.angle = angle;
    if (raw.mirror) out.mirror = true;
    return isPortraitSourceShape(out) ? out : null;
}

/**
 * A crop whose source the tree does not have as a picture, to hold as the
 * file gave it (spec 168 U3): by the original's hash, else the working
 * copy's, or by the couple (`partnershipId`: the union `_FAM` names, when
 * the tree has it); null when it names none of these or is not a valid crop.
 */
export function heldPortraitCropOf(raw: RawCrop, partnershipId?: string): HeldPortraitCrop | null {
    const sha = raw.family ? null : normalizeSha256(raw.sha);
    const dataSha = raw.family || sha ? null : normalizeSha256(raw.dataSha);
    const source = raw.family ? (partnershipId ? { partnershipId } : null) : sha ? { sha } : dataSha ? { dataSha } : null;
    if (!source) return null;
    const read = portraitSourceOf(raw, { attachmentId: HELD_STAND_IN });
    if (!read) return null;
    const { attachmentId: _standIn, ...crop } = read;
    return { ...crop, ...source } as HeldPortraitCrop;
}

/** The header's marks as the data carry them until the merge (StromData.appRecordsIn); undefined when none. */
export function appRecordsInOf(marks: RawAppMarks | undefined): AppRecordsIn | undefined {
    if (!marks) return undefined;
    const out: AppRecordsIn = {
        ...(marks.lists ? { lists: true as const } : {}),
        ...(marks.views ? { views: true as const } : {}),
        ...(marks.crops ? { crops: true as const } : {}),
        ...(marks.notErrs ? { notErrs: true as const } : {}),
    };
    return Object.keys(out).length ? out : undefined;
}

/** The ready-made lists a header says were deleted. */
export function droppedOf(marks: RawAppMarks | undefined): 'added30'[] | undefined {
    return sanitizePersonListsDropped(marks?.dropped);
}

// ==================== MERGE ====================

function ms(v: string | undefined): number {
    const t = v ? Date.parse(v) : NaN;
    return Number.isNaN(t) ? 0 : t;
}

/**
 * One kind of the app's items merged item by item (O5, §7.2), the research's
 * version (`incoming`, its deletions `incomingDeleted`) over the tree's own:
 * the newer time wins, at the same time the tree's own stays; a deletion is
 * an item too (the newer one wins over a list, a list newer than it comes
 * back). An item the research's version lacks stays: missing is no
 * deletion. The tree's own deletion stays remembered until the research
 * gives it back (a deletion of it at the same time or later). Order: the
 * tree's own items as they were, then the new ones in the file's order.
 */
export function mergeAppItems<T extends { id: string; updated: string }>(
    incoming: readonly T[], incomingDeleted: readonly DeletedItemMark[],
    local: readonly T[], localDeleted: readonly DeletedItemMark[],
): { items: T[]; deleted: DeletedItemMark[] } {
    type Word = { item?: T; del?: DeletedItemMark; at: number };
    /** One side's word on an id: its item or its deletion, the newer of the two (a deletion at the same time wins). */
    const wordOf = (items: readonly T[], dels: readonly DeletedItemMark[]): Map<string, Word> => {
        const out = new Map<string, Word>();
        for (const item of items) if (!out.has(item.id)) out.set(item.id, { item, at: ms(item.updated) });
        for (const del of dels) {
            const had = out.get(del.id);
            if (!had || (had.item ? ms(del.at) >= had.at : ms(del.at) > had.at)) out.set(del.id, { del, at: ms(del.at) });
        }
        return out;
    };
    const mine = wordOf(local, localDeleted);
    const theirs = wordOf(incoming, incomingDeleted);
    const items: T[] = [];
    const deleted: DeletedItemMark[] = [];
    const ids = [...new Set([...local.map(l => l.id), ...localDeleted.map(d => d.id), ...incoming.map(i => i.id), ...incomingDeleted.map(d => d.id)])];
    for (const id of ids) {
        const m = mine.get(id);
        const t = theirs.get(id);
        const win = !m ? t! : !t ? m : t.at > m.at ? t : m;
        if (win.item) items.push(win.item);
        // The tree's own deletion stays until the research gives it back (a deletion as late or later).
        else if (win === m && !(t?.del && t.at >= m.at)) deleted.push(m.del!);
    }
    return { items, deleted };
}

/**
 * Both sides' lists before the merge, where an app that drops what it does not know (3.37.0–3.38.0) took a list's
 * kind and items (spec 191): a list's kind never changes, so the side without it gets it from the other.
 * - At the same time the research's version with the kind holds (this device read the list with such an app).
 * - One newer without the kind keeps its name and highlight; the research's goes 1 ms later, so that the items return there.
 */
function kindsKept(incoming: readonly PersonList[], local: readonly PersonList[]): { incoming: PersonList[]; local: PersonList[] } {
    const mine = new Map(local.map(l => [l.id, l]));
    const theirs = new Map(incoming.map(l => [l.id, l]));
    return {
        incoming: incoming.map(t => {
            const m = mine.get(t.id);
            if (!m || !isPeopleList(t) || isPeopleList(m) || ms(t.updated) <= ms(m.updated)) return t;
            return { ...withKindRestored(t, m), updated: new Date(ms(t.updated) + 1).toISOString() };
        }),
        local: local.map(m => {
            const t = theirs.get(m.id);
            if (!t || !isPeopleList(m) || isPeopleList(t)) return m;
            return ms(m.updated) > ms(t.updated) ? withKindRestored(m, t) : ms(m.updated) === ms(t.updated) ? t : m;
        }),
    };
}

/**
 * The tree's own lists with what the research's version of them, of the same time, says of the houses' pictures
 * (ListHouseItem.pic): that a browser has one which this one may not have, or (an older app) nothing. Such houses come
 * back to a list a browser without them made shorter; the rule decides of them as ever. A portrait taken away gives its
 * list a new time, so nothing comes back after it. The same object when nothing changes.
 */
function withPicturesTold(local: PersonList, incoming: PersonList | undefined): PersonList {
    if (!incoming || local.kind !== 'houses' || incoming.kind !== 'houses' || !local.custom?.auto || !incoming.custom?.auto
        || !asksPortrait(local.custom.root) || ms(local.updated) !== ms(incoming.updated)) return local;
    const mine = new Map((local.houses ?? []).map(h => [h.house, h]));
    const told = new Map((incoming.houses ?? []).filter(h => (h.pic ? !mine.get(h.house)?.pic : h.pic === undefined && !mine.has(h.house))).map(h => [h.house, h]));
    if (!told.size) return local;
    return { ...local, houses: [...(local.houses ?? []).map(h => (told.has(h.house) ? { ...h, pic: true } : h)), ...[...told.values()].filter(h => !mine.has(h.house))] };
}

/** The research's version with the lists merged (§7.2): with its `_STROM_LISTS` mark item by item, without it the tree's own kept. */
export function mergeListsIn(next: StromData, previous: StromData): Pick<StromData, 'personLists' | 'personListsDropped' | 'personListsDeleted'> {
    if (!next.appRecordsIn?.lists) {
        return {
            personLists: next.personLists?.length ? next.personLists : previous.personLists?.length ? structuredClone(previous.personLists) : next.personLists,
            personListsDropped: next.personListsDropped?.length ? next.personListsDropped : previous.personListsDropped?.length ? [...previous.personListsDropped] : next.personListsDropped,
            personListsDeleted: previous.personListsDeleted?.length ? structuredClone(previous.personListsDeleted) : undefined,
        };
    }
    const sides = kindsKept(next.personLists ?? [], previous.personLists ?? []);
    const theirs = new Map(sides.incoming.map(l => [l.id, l]));
    const m = mergeAppItems(sides.incoming, next.personListsDeleted ?? [], sides.local.map(l => withPicturesTold(l, theirs.get(l.id))), previous.personListsDeleted ?? []);
    const dropped = sanitizePersonListsDropped([...(next.personListsDropped ?? []), ...(previous.personListsDropped ?? [])]);
    // A list deleted elsewhere: the rules here keep its last name, as they do when it is deleted here (spec 202).
    const there = new Set(m.items.map(l => l.id));
    const gone = new Map((previous.personLists ?? []).filter(l => l.name && !there.has(l.id)).map(l => [l.id, l.name]));
    const items = listsWithLastNames(m.items, gone);
    return {
        personLists: items.length ? structuredClone(items) : undefined,
        personListsDropped: dropped,
        personListsDeleted: m.deleted.length ? m.deleted.map(d => ({ ...d })) : undefined,
    };
}

/** The research's version with the saved views merged, the same way (`_STROM_VIEWS`). */
export function mergeViewsIn(next: StromData, previous: StromData): Pick<StromData, 'tableViews' | 'tableViewsDeleted'> {
    if (!next.appRecordsIn?.views) {
        return {
            tableViews: next.tableViews?.length ? next.tableViews : previous.tableViews?.length ? structuredClone(previous.tableViews) : next.tableViews,
            tableViewsDeleted: previous.tableViewsDeleted?.length ? structuredClone(previous.tableViewsDeleted) : undefined,
        };
    }
    const m = mergeAppItems(next.tableViews ?? [], next.tableViewsDeleted ?? [], previous.tableViews ?? [], previous.tableViewsDeleted ?? []);
    return {
        tableViews: m.items.length ? structuredClone(m.items) : undefined,
        tableViewsDeleted: m.deleted.length ? m.deleted.map(d => ({ ...d })) : undefined,
    };
}

/**
 * The research's version, its lists and saved views merged in already (carryOverMedia → keepPersonListData,
 * §7.2), changes them here: a version alike in all else (an agent's list or its proposals, spec 190 §4) is
 * still one to load, never only its head taken. The files of a version have new ids each time: the lists' files
 * following them are no change.
 */
export function appItemsChanged(merged: StromData, previous: StromData): boolean {
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
    return !same(merged.personLists, listsFollowingFiles(previous.personLists, previous.media, merged.media)) || !same(merged.tableViews, previous.tableViews);
}

/** The lists of files with each item at its file as it is in `media` (a version read; `before`: the files the tree had). */
export function listsFollowingFiles(lists: PersonList[] | undefined, before: StromData['media'], media: StromData['media']): PersonList[] | undefined {
    return listsWithFilesMoved(lists, before, media, workingCopySha, { whole: true });
}

/** An object with the given fields set, those undefined taken out. */
export function withFields<T extends object>(base: T, fields: Partial<T>): T {
    const out = { ...base };
    for (const [k, v] of Object.entries(fields)) {
        if (v === undefined) delete (out as Record<string, unknown>)[k];
        else (out as Record<string, unknown>)[k] = v;
    }
    return out;
}

/** The most deletions remembered of each kind (the research takes as many items, deletions counted: V8). */
export const MAX_DELETED_MARKS = 1000;

/** A deletion remembered (newest last; an older mark of the same id goes; the oldest go over the limit). */
export function withDeletedMark(marks: readonly DeletedItemMark[] | undefined, id: string, at: string): DeletedItemMark[] {
    const out = (marks ?? []).filter(d => d.id !== id);
    out.push({ id, at });
    return out.length > MAX_DELETED_MARKS ? out.slice(out.length - MAX_DELETED_MARKS) : out;
}

/** Stored deletion marks as the app can use them (one per id, the last wins); undefined when none. */
export function sanitizeDeletedMarks(raw: unknown): DeletedItemMark[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const byId = new Map<string, DeletedItemMark>();
    for (const r of raw) {
        if (!r || typeof r !== 'object') continue;
        const { id, at } = r as Record<string, unknown>;
        if (typeof id !== 'string' || !id || typeof at !== 'string' || Number.isNaN(Date.parse(at))) continue;
        byId.delete(id);
        byId.set(id, { id, at });
    }
    const out = [...byId.values()].slice(-MAX_DELETED_MARKS);
    return out.length ? out : undefined;
}
