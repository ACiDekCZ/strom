/**
 * Changes per person (A2): what the user changed since the research's last
 * version, person by person — the base is a copy of the tree as the research
 * last gave it (or as it last took it), kept in this browser without images.
 * Pure: no DOM, no storage.
 */

import { StromData, Person, Partnership, PartnershipId, Source, EventParticipant, PersonId, LifeEvent, Attachment, PlaceGeo } from './types.js';
import { isPrimaryName, personSourceIds } from './model-values.js';
import { isPurePlaceholder } from './single-parent.js';
import { isLegacyCensus } from './events.js';
import { mediaCounter, mediaPersonIds, mediaSourceId, mediaSourceIds, personMediaIndex, placePersonId, placeSourceId, samePlace } from './media.js';
import { collectPlaces } from './places.js';
import { factValueSignature, handedConfirmations } from './verify.js';
import type { FactHolder } from './import-origin.js';
import { getStringsForLang, SUPPORTED_LANGUAGES } from './strings.js';
import { composePage, sourcePlaceDiffers, sourcePlaceKey } from './source-location.js';
import { gedcomTagEventType } from './ged-parser.js';
import { imageLengthMark } from './image-meta.js';
import { runToEnd } from './steps.js';

export type ChangeKind =
    | 'added' | 'deleted' | 'name' | 'gender' | 'birth' | 'death' | 'marriage' | 'event'
    | 'godparent' | 'witness' | 'citation' | 'source' | 'photo' | 'photoRemoved' | 'attachment' | 'attachmentRemoved' | 'attachmentEdited'
    /** A file's title, kind or date (spec 102 §10); a file put at one of the person's facts or events; a file taken off a source. */
    | 'attachmentTitle' | 'attachmentAt' | 'attachmentFrom'
    | 'note' | 'parents' | 'other';

/** The order kinds are told in (the most telling first; the portrait right after the name, spec 102 §10). */
const KIND_ORDER: ChangeKind[] = ['added', 'deleted', 'name', 'photo', 'photoRemoved', 'gender', 'birth', 'death', 'marriage', 'event', 'godparent', 'witness',
    'citation', 'source', 'attachment', 'attachmentRemoved', 'attachmentTitle', 'attachmentAt', 'attachmentFrom', 'attachmentEdited', 'note', 'parents', 'other'];

/** The kinds that are the tree's own files (a portrait, attachments): a write with `media.app` names them itself. */
const PERSON_MEDIA_KINDS: ReadonlySet<ChangeKind> = new Set<ChangeKind>(['photo', 'photoRemoved', 'attachment', 'attachmentRemoved', 'attachmentEdited',
    'attachmentTitle', 'attachmentAt', 'attachmentFrom']);

export interface PersonChange {
    personId: PersonId;
    name: string;
    kinds: ChangeKind[];
    /** Removed in the app: no longer in the tree (no link to it). */
    deleted?: boolean;
    /** A removed person's number in the research (its REFN in the base), to pair what the research did not write. */
    refn?: string;
    /** `attachmentAt`: the fact or event a file was put at (the first one). */
    mediaAt?: { fact?: 'birth' | 'death'; eventId?: string };
    /** `attachmentFrom`: the title of the source a file was taken off (the first one). */
    mediaFrom?: string;
}

const NAME_FIELDS: (keyof Person)[] = ['firstName', 'lastName', 'titleBefore', 'titleAfter', 'marriedSurname', 'marriedFirstName', 'primaryName', 'nameVariants'];
const BIRTH_FIELDS: (keyof Person)[] = ['birthDate', 'birthPlace', 'birthAddress', 'birthAge'];
const DEATH_FIELDS: (keyof Person)[] = ['deathDate', 'deathPlace', 'deathCause', 'deathAge', 'deathAddress', 'isDeceased'];
const CITATION_FIELDS: (keyof Person)[] = ['sourceIds', 'birthSourceIds', 'deathSourceIds'];
/** Not the user's: the research's own knowledge and statuses, and what the app keeps for itself. */
const IGNORED_FIELDS = new Set<string>(['research', 'birthStatus', 'deathStatus', 'nameStatus', 'marriedNameStatus', 'photoOriginalName', 'photoDate', 'photoOriginal', 'photoCropHeld', 'partnerships', 'childIds', 'isLocked',
    'dismissedMarriedSuggestion', 'importId', 'importedValues', 'importedParents', 'researchOrigins', 'originalIds', 'gedcomExtra', 'alsoChildOf',
    'confirmed', 'researchVerify',
    // When the person came into the tree and was last changed in this app (specs 084 §8, 136 D4): local
    // bookkeeping, never in the GEDCOM; a person joined in a merge may get the file's day, which is no change of theirs.
    'addedAt', 'changedAt']);
const MARRIAGE_FIELDS: (keyof Partnership)[] = ['status', 'startDate', 'startPlace', 'endDate', 'endPlace', 'address', 'ages', 'note'];

/** JSON with sorted keys and images reduced to their length (two copies of one tree compare equal). */
export function stable(value: unknown): string {
    return JSON.stringify(value, (_k, v) => {
        if (typeof v === 'string') return imageLengthMark(v, 256) ?? v;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            return Object.keys(v).sort().reduce<Record<string, unknown>>((o, k) => { o[k] = (v as Record<string, unknown>)[k]; return o; }, {});
        }
        return v;
    }) ?? '';
}

/** What JSON makes of a value of its own: no function, no number that is not finite. */
const jsonValue = (v: unknown): unknown =>
    typeof v === 'number' ? (Number.isFinite(v) ? v : null) : typeof v === 'function' || typeof v === 'symbol' ? undefined : v;

/**
 * `stable(a) === stable(b)` without writing either (1224): a tree of thousands compares every person and couple at
 * each opening of "What will be sent", nearly all of them the same. An array's undefined is null, an object's is
 * no key, two images are the same by their length, all as `stable` has it.
 */
export function sameStable(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    const x = jsonValue(a), y = jsonValue(b);
    if (x === y) return true;
    if (typeof x === 'string' && typeof y === 'string') return (imageLengthMark(x, 256) ?? x) === (imageLengthMark(y, 256) ?? y);
    if (!x || !y || typeof x !== 'object' || typeof y !== 'object') return false;
    if (Array.isArray(x) || Array.isArray(y)) {
        if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
        for (let i = 0; i < x.length; i++) if (!sameStable(jsonValue(x[i]) ?? null, jsonValue(y[i]) ?? null)) return false;
        return true;
    }
    const p = x as Record<string, unknown>, q = y as Record<string, unknown>;
    let keys = 0;
    for (const k of Object.keys(p)) {
        const v = jsonValue(p[k]);
        if (v === undefined) continue;
        keys++;
        // Own keys only: a name like "constructor" is no key of the other.
        if (!Object.prototype.hasOwnProperty.call(q, k) || !sameStable(v, q[k])) return false;
    }
    for (const k of Object.keys(q)) if (jsonValue(q[k]) !== undefined) keys--;
    return keys === 0;
}

const differs = (a: unknown, b: unknown): boolean => !sameStable(a, b);

/**
 * A fact confirmed or a confirmation taken back between the two (what goes
 * to the research as `_STROM_CONFIRMED`): a confirmation ended by a change
 * of the fact's value is that change, told as it.
 */
function confirmationsDiffer(before: FactHolder, after: FactHolder): boolean {
    const a = handedConfirmations(before);
    const b = handedConfirmations(after);
    return [...new Set([...Object.keys(a), ...Object.keys(b)])]
        .some(fact => a[fact] !== b[fact] && !(b[fact] === undefined && factValueSignature(before, fact) !== factValueSignature(after, fact)));
}
const fullName = (p: Person): string => `${p.firstName} ${p.lastName}`.trim() || '?';
/** The name with its titles ("Ing. Josef Novák st."): a title the load takes away is a value it overwrites (B18-1). */
const titledName = (p: Person): string => [p.titleBefore, p.firstName, p.lastName, p.titleAfter].map(v => v?.trim() ?? '').filter(Boolean).join(' ');

/**
 * The base kept for a tree: the data as the research last had them, images
 * replaced by their length (a photo or scan changed still compares unequal)
 * — small enough to keep beside the tree.
 */
export function baseCopy(data: StromData): StromData {
    return runToEnd(baseCopySteps(data));
}

/** baseCopy in steps (src/steps.ts): one per hundred records, the same copy. Only of data nobody edits meanwhile. */
export function* baseCopySteps(data: StromData): Generator<void, StromData, void> {
    // A copy kept before places and surname variants were kept stays without them (not known in it), also
    // when it is kept again (retagged, taken back): an empty list there would read as all of them changed.
    const older = (data as BaseCopy).olderCopy === true;
    const kept = older
        ? { persons: data.persons, partnerships: data.partnerships, sources: data.sources ?? {}, ...(data.media ? { media: data.media } : {}), olderCopy: true }
        : { persons: data.persons, partnerships: data.partnerships, sources: data.sources ?? {},
            ...(data.media ? { media: data.media } : {}),
            places: data.places ?? {}, surnameVariants: data.surnameVariants ?? [],
            // The rejected spelling suggestions: what the research holds of them (its "not sent yet").
            surnameRejections: data.surnameRejections ?? [],
            // The lineage corrections it holds: a copy without the field was kept before they were (not known in it).
            lineageOverrides: data.lineageOverrides ?? {},
            // What it holds of the houses, lists and views: one taken off here is named by it.
            ...(data.houses ? { houses: data.houses } : {}), ...(data.personLists ? { personLists: data.personLists } : {}),
            ...(data.tableViews ? { tableViews: data.tableViews } : {}) };
    const copied = (v: unknown): unknown => JSON.parse(JSON.stringify(v,
        (_k, x) => typeof x === 'string' ? imageLengthMark(x, 256) ?? x : x));
    const out: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(kept)) {
        if (value === null || typeof value !== 'object' || Array.isArray(value)) {
            if (value !== undefined) out[name] = copied(value);
            continue;
        }
        const records: Record<string, unknown> = {};
        const ids = Object.keys(value);
        for (let i = 0; i < ids.length; i += 100) {
            const some: Record<string, unknown> = {};
            for (const id of ids.slice(i, i + 100)) some[id] = (value as Record<string, unknown>)[id];
            Object.assign(records, copied(some));
            yield;
        }
        out[name] = records;
    }
    return out as unknown as StromData;
}

/**
 * A kept copy. `olderCopy`: kept before 3.14 (no places, no surname
 * variants in it) — set when such a copy is read, so it is never taken for
 * a tree without places.
 */
export type BaseCopy = StromData & { olderCopy?: true };

/** Mark a copy read from storage that was kept before places and surname variants were (see BaseCopy). */
export function markOlderCopy(copy: StromData): StromData {
    if (!('places' in copy) && !('surnameVariants' in copy)) (copy as BaseCopy).olderCopy = true;
    return copy;
}

/** Participants added or changed at an event: godparents apart from everyone else. */
function participantKinds(before: EventParticipant[] | undefined, after: EventParticipant[] | undefined): ChangeKind[] {
    if (!differs(before ?? [], after ?? [])) return [];
    const all = [...(before ?? []), ...(after ?? [])];
    const changed = all.filter(p => {
        const other = (before ?? []).find(b => b.id === p.id);
        const now = (after ?? []).find(a => a.id === p.id);
        return !other || !now || differs(other, now);
    });
    const out = new Set<ChangeKind>();
    for (const p of changed) out.add(p.role === 'godparent' ? 'godparent' : 'witness');
    return [...out];
}

/** A person's files in two versions (data v24: StromData.media, by person); a source's title by its id. */
interface PersonFiles { before: readonly Attachment[]; after: readonly Attachment[]; sourceTitle?: (id: string) => string }

/** Where a person's file went or which source it left (the row's `mediaAt` / `mediaFrom`). */
type PersonFileDetail = Pick<PersonChange, 'mediaAt' | 'mediaFrom'>;

function personKinds(before: Person, after: Person, files: PersonFiles, detail: PersonFileDetail = {}): Set<ChangeKind> {
    const kinds = new Set<ChangeKind>();
    if (NAME_FIELDS.some(f => differs(before[f], after[f]))) kinds.add('name');
    if (before.gender !== after.gender) kinds.add('gender');
    if (BIRTH_FIELDS.some(f => differs(before[f], after[f]))) kinds.add('birth');
    if (DEATH_FIELDS.some(f => differs(before[f], after[f]))) kinds.add('death');
    if (CITATION_FIELDS.some(f => differs(before[f] ?? [], after[f] ?? []))) kinds.add('citation');
    if (differs(before.notes ?? '', after.notes ?? '')) kinds.add('note');
    // The portrait: a new or other one (or another crop of its original), or taken off.
    if (differs(before.photo, after.photo) || differs(before.photoSource, after.photoSource)) kinds.add(after.photo ? 'photo' : 'photoRemoved');
    // Events: the event itself, its people, its citations.
    const evBefore = new Map((before.events ?? []).map(e => [e.id, e]));
    const evAfter = new Map((after.events ?? []).map(e => [e.id, e]));
    for (const id of new Set([...evBefore.keys(), ...evAfter.keys()])) {
        const a = evBefore.get(id);
        const b = evAfter.get(id);
        if (!a || !b) { kinds.add(b?.type === 'birth' || a?.type === 'birth' ? 'birth' : 'event'); if (b?.participants?.length) participantKinds([], b.participants).forEach(k => kinds.add(k)); continue; }
        // gedcomEmails: what the loaded file wrote as EMAIL, kept for "Back to {prog}" only.
        const { participants: pa, sourceIds: sa, status: _st1, gedcomEmails: _em1, gedcomValue: _gv1, gedcomAddress: _ga1, gedcomType: _gt1, ...restA } = a;
        const { participants: pb, sourceIds: sb, status: _st2, gedcomEmails: _em2, gedcomValue: _gv2, gedcomAddress: _ga2, gedcomType: _gt2, ...restB } = b;
        if (differs(restA, restB)) kinds.add('event');
        participantKinds(pa, pb).forEach(k => kinds.add(k));
        if (differs(sa ?? [], sb ?? [])) kinds.add('citation');
    }
    // Attachments: added, removed (by id); a changed note or crop is "other". One that belongs to a
    // source (here or in the research's version) is the source's change, told there (diffOther).
    const ofSource = new Set([...files.before, ...files.after].filter(a => mediaSourceId(a)).map(a => a.id));
    const ownBefore = files.before.filter(a => !ofSource.has(a.id));
    const ownAfter = files.after.filter(a => !ofSource.has(a.id));
    const attBefore = new Set(ownBefore.map(a => a.id));
    const attAfter = new Set(ownAfter.map(a => a.id));
    if ([...attAfter].some(id => !attBefore.has(id))) kinds.add('attachment');
    if ([...attBefore].some(id => !attAfter.has(id))) kinds.add('attachmentRemoved');
    // A file in both versions (spec 102 §10): its title, kind or date; a new place at one of the person's facts
    // or events; a source it was taken off. A file of a source keeps its title change at the source (diffOther).
    const wasHere = new Map(files.before.map(a => [a.id, a]));
    for (const b of files.after) {
        const a = wasHere.get(b.id);
        if (!a) continue;
        if (!ofSource.has(b.id) && ((a.title ?? '') !== (b.title ?? '') || (a.kind ?? '') !== (b.kind ?? '') || (a.date ?? '') !== (b.date ?? ''))) kinds.add('attachmentTitle');
        for (const pl of b.places) {
            if (placePersonId(pl) !== after.id || !('personId' in pl) || (!pl.fact && !pl.eventId) || a.places.some(x => samePlace(x, pl))) continue;
            kinds.add('attachmentAt');
            detail.mediaAt ??= pl.fact ? { fact: pl.fact } : { eventId: pl.eventId };
        }
        for (const pl of a.places) {
            const sid = placeSourceId(pl);
            if (!sid || b.places.some(x => samePlace(x, pl))) continue;
            kinds.add('attachmentFrom');
            detail.mediaFrom ??= files.sourceTitle?.(sid) ?? sid;
        }
    }
    // A changed source this person cites is the source's change (diffOther), not the person's: told once.
    // Anything else of the person (gender, the number, the question, the story, parents…).
    const known = new Set<string>([...NAME_FIELDS, ...BIRTH_FIELDS, ...DEATH_FIELDS, ...CITATION_FIELDS, 'gender', 'notes', 'events', 'attachments', 'photo', 'photoSource', 'id']);
    const rest = (p: Person): Record<string, unknown> => {
        const o: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(p)) if (!known.has(k) && !IGNORED_FIELDS.has(k)) o[k] = v;
        return o;
    };
    if (differs(rest(before), rest(after))) kinds.add('other');
    // A fact confirmed, or a confirmation taken back, goes to the research (`_STROM_CONFIRMED`).
    if (confirmationsDiffer(before, after)) kinds.add('other');
    // What else of a file (its note, a crop): not its title, kind, date or places, told above, nor its frames
    // (spec 188: never in the GEDCOM, so nothing to send).
    const plain = (a: Attachment): Record<string, unknown> => ({ ...a, dataUrl: undefined, title: undefined, kind: undefined, date: undefined,
        titleBy: undefined, kindBy: undefined, dateBy: undefined, places: undefined, regions: undefined });
    if (differs(ownBefore.map(plain), ownAfter.map(plain))
        && !kinds.has('attachment') && !kinds.has('attachmentRemoved')) kinds.add('other');
    return kinds;
}

/** What changed for each person since `base` (an empty list: nothing). Sorted by name. */
export function diffByPerson(base: StromData, current: StromData): PersonChange[] {
    const out = new Map<string, { name: string; kinds: Set<ChangeKind>; deleted?: boolean; refn?: string }>();
    const touch = (id: string, name: string): Set<ChangeKind> => {
        let e = out.get(id);
        if (!e) { e = { name, kinds: new Set() }; out.set(id, e); }
        return e.kinds;
    };
    const bp = base.persons as Record<string, Person>;
    const cp = current.persons as Record<string, Person>;
    const filesBefore = personMediaIndex(base);
    const filesAfter = personMediaIndex(current);
    const sourceTitle = (sid: string): string => current.sources?.[sid]?.title?.trim() || base.sources?.[sid]?.title?.trim() || sid;
    const filesOf = (id: string): PersonFiles => ({
        before: filesBefore.get(id as PersonId) ?? [], after: filesAfter.get(id as PersonId) ?? [], sourceTitle,
    });
    const details = new Map<string, PersonFileDetail>();

    for (const p of Object.values(cp)) {
        const before = bp[p.id];
        if (!before) {
            if (!p.isPlaceholder) touch(p.id, fullName(p)).add('added');
            continue;
        }
        // A "?" given a name is someone new for the research (it never had the "?"), and its children
        // have a parent they did not have there.
        if (before.isPlaceholder && !p.isPlaceholder) {
            touch(p.id, fullName(p)).add('added');
            for (const cid of p.childIds) if (cp[cid] && !cp[cid].isPlaceholder) touch(cid, fullName(cp[cid])).add('parents');
            continue;
        }
        // Most people did not change: one comparison of the whole record, not one per field.
        const files = filesOf(p.id);
        if (sameStable(before, p) && sameStable(files.before, files.after)) continue;
        const detail: PersonFileDetail = {};
        const kinds = personKinds(before, p, files, detail);
        if (kinds.size) kinds.forEach(k => touch(p.id, fullName(p)).add(k));
        if (detail.mediaAt || detail.mediaFrom) details.set(p.id, detail);
    }
    for (const p of Object.values(bp)) {
        if (cp[p.id] || p.isPlaceholder) continue;
        touch(p.id, fullName(p)).add('deleted');
        const e = out.get(p.id)!;
        e.deleted = true;
        if (p.refn?.trim()) e.refn = p.refn.trim();
    }

    // Couples: the wedding and divorce, the witnesses, the couple's events and citations — told at both partners.
    const bu = base.partnerships as Record<string, Partnership>;
    const cu = current.partnerships as Record<string, Partnership>;
    const countBase = mediaCounter(base), countCurrent = mediaCounter(current);
    const standInFiles = (d: StromData): (id: PersonId) => number => d === current ? countCurrent : countBase;
    for (const id of new Set([...Object.keys(bu), ...Object.keys(cu)])) {
        const a = bu[id];
        const b = cu[id];
        if (a && b && sameStable(a, b)) continue;
        const kinds = new Set<ChangeKind>();
        if (!a || !b) {
            // A family of one parent and a "?" stand-in with children is no marriage (the GEDCOM
            // family has one parent): its parent gains a child, told as a couple's new child is (not at all).
            const u = (b ?? a)!;
            const d = b ? current : base;
            const oneParent = u.childIds.length > 0 && (isPurePlaceholder(d, u.person1Id, standInFiles(d)) || isPurePlaceholder(d, u.person2Id, standInFiles(d)));
            if (!oneParent) kinds.add('marriage');
        } else {
            if (MARRIAGE_FIELDS.some(f => differs(a[f], b[f]))) kinds.add('marriage');
            participantKinds(a.participants, b.participants).forEach(k => kinds.add(k));
            if (differs(a.events ?? [], b.events ?? [])) kinds.add('event');
            if (differs(a.sourceIds ?? [], b.sourceIds ?? []) || differs(a.divorceSourceIds ?? [], b.divorceSourceIds ?? [])) kinds.add('citation');
            if (differs(a.story, b.story)) kinds.add('other');
            if (confirmationsDiffer(a, b)) kinds.add('other');
        }
        if (!kinds.size) continue;
        const u = (b ?? a)!;
        for (const pid of [u.person1Id, u.person2Id]) {
            const person = cp[pid] ?? bp[pid];
            if (!person || person.isPlaceholder) continue;
            if (out.get(pid)?.deleted) continue;
            kinds.forEach(k => touch(pid, fullName(person)).add(k));
        }
    }

    return [...out.entries()]
        .map(([personId, e]) => ({
            personId: personId as PersonId,
            name: e.name,
            kinds: KIND_ORDER.filter(k => e.kinds.has(k)),
            ...(e.deleted ? { deleted: true } : {}),
            ...(e.deleted && e.refn ? { refn: e.refn } : {}),
            ...(details.get(personId)?.mediaAt ? { mediaAt: details.get(personId)!.mediaAt } : {}),
            ...(details.get(personId)?.mediaFrom ? { mediaFrom: details.get(personId)!.mediaFrom } : {}),
        }))
        .sort((x, y) => x.name.localeCompare(y.name));
}

// ==================== CHANGES BEYOND PEOPLE ====================

/** `doc`: the source's evidence files (its `attachment` told so to a research with `material.links`, spec 102 §10). */
export type SourceChangeKind = 'added' | 'deleted' | 'title' | 'transcript' | 'page' | 'note' | 'excerptAdded' | 'excerptRemoved' | 'attachment' | 'doc' | 'other';
export type CoupleChangeKind = 'childOrder' | 'mainMarriage' | 'marriageEvidence' | 'singleParent'
    | 'photo' | 'photoRemoved' | 'attachment' | 'attachmentRemoved' | 'attachmentEdited';

const SOURCE_KIND_ORDER: SourceChangeKind[] = ['added', 'deleted', 'title', 'transcript', 'page', 'note', 'excerptAdded', 'excerptRemoved', 'attachment', 'doc', 'other'];
const COUPLE_KIND_ORDER: CoupleChangeKind[] = ['childOrder', 'mainMarriage', 'marriageEvidence', 'singleParent',
    'photo', 'photoRemoved', 'attachment', 'attachmentRemoved', 'attachmentEdited'];
/** A couple's kinds that are its own files (its photo): a write with `media.app` names them itself. */
const COUPLE_MEDIA_KINDS: ReadonlySet<string> = new Set(['photo', 'photoRemoved', 'attachment', 'attachmentRemoved', 'attachmentEdited']);

/** A source (or an attachment of one) changed since the research's version. */
export interface SourceChange {
    sourceId: string;
    /** The source's title (a deleted one: as the research's version has it; a lone attachment: its file name). */
    title: string;
    kinds: SourceChangeKind[];
    /** Who cites it now: how many people, else a couple (for the row's context line). */
    citedBy: { persons: number; couple?: [PersonId, PersonId] };
    /** Gone from the tree (no link to it). */
    deleted?: boolean;
    /** An attachment whose source is in neither version: the row stands for the attachment alone (no link). */
    attachmentOnly?: boolean;
    /** A deleted one's research id (its REFN in the research's version, S0042): retracted there when deleted in edit mode (spec 117 §4). */
    refn?: string;
}

/** A couple's change that the people's rows do not tell. */
export interface CoupleChange {
    partnershipId: string;
    p1: PersonId;
    p2: PersonId;
    kinds: CoupleChangeKind[];
    /** Gone from the tree (no link to it). */
    deleted?: boolean;
}

/** One place whose coordinates changed (lat/lon undefined: none now). */
export interface PlaceChange { key: string; name: string; lat?: number; lon?: number }

/** One surname variant added (or removed) since the research's version. */
export interface VariantChange { surname: string; variant: string; removed?: boolean }

/** What changed beyond the people, against the same copy as diffByPerson. */
export interface OtherChanges {
    sources: SourceChange[];
    couples: CoupleChange[];
    /** undefined: the copy has no places (kept before they were). */
    places?: { count: number; items: PlaceChange[] };
    /** undefined: the copy has no surname variants (kept before they were). */
    surnameVariants?: { count: number; items: VariantChange[] };
    /** People whose lineage correction changed (data v14); undefined: none. */
    lineage?: { count: number; items: LineageMarkChange[] };
}

/** A person's lineage correction now (null: none any more). */
export interface LineageMarkChange {
    personId: PersonId;
    name: string;
    now: 'founder' | 'notCarrier' | null;
    /** The lineage's name given by hand is what changed: the name now, null = the automatic one again (spec 207). */
    lineName?: string | null;
}

/** Each person's correction in a tree (founders wins, as in lineage.ts). */
function lineageMarks(d: StromData): Map<string, 'founder' | 'notCarrier'> {
    const out = new Map<string, 'founder' | 'notCarrier'>();
    for (const id of d.lineageOverrides?.notCarriers ?? []) out.set(id, 'notCarrier');
    for (const id of d.lineageOverrides?.founders ?? []) out.set(id, 'founder');
    return out;
}

/** Every source a person cites (the person, the birth, the death, the events). */
function personCites(p: Person): string[] {
    return [...(p.sourceIds ?? []), ...(p.birthSourceIds ?? []), ...(p.deathSourceIds ?? []), ...(p.events ?? []).flatMap(e => e.sourceIds ?? [])];
}

/** Every source a couple cites (the couple, the divorce, its events). */
function coupleCites(u: Partnership): string[] {
    return [...(u.sourceIds ?? []), ...(u.divorceSourceIds ?? []), ...(u.events ?? []).flatMap(e => e.sourceIds ?? [])];
}

/**
 * Surname variants added and removed: each group now matched to the group
 * of the copy it shares most names with. The surname a variant belongs to is
 * a name of the group the copy already had (a new group: a surname someone in
 * the tree has, else its first).
 */
function variantChanges(before: string[][], after: string[][], known: ReadonlySet<string> = new Set()): VariantChange[] {
    const out: VariantChange[] = [];
    const clean = (g: unknown): string[] => Array.isArray(g) ? g.filter((n): n is string => typeof n === 'string' && !!n.trim()) : [];
    const was = before.map(clean);
    const now = after.map(clean);
    const covered = new Map<number, Set<string>>();
    for (const g of now) {
        let best = -1;
        let bestShared = 0;
        was.forEach((b, i) => {
            const shared = g.filter(n => b.includes(n)).length;
            if (shared > bestShared) { best = i; bestShared = shared; }
        });
        if (best < 0) {
            const surname = g.find(n => known.has(n)) ?? g[0];
            for (const v of g) if (v !== surname) out.push({ surname, variant: v });
            continue;
        }
        const b = was[best];
        const set = covered.get(best) ?? new Set<string>();
        g.forEach(n => set.add(n));
        covered.set(best, set);
        const surname = g.find(n => b.includes(n)) ?? g[0];
        for (const v of g) if (!b.includes(v)) out.push({ surname, variant: v });
    }
    was.forEach((b, i) => {
        const set = covered.get(i);
        const surname = set ? b.find(n => set.has(n)) ?? b[0] : b[0];
        for (const v of b) if (v !== surname && !set?.has(v)) out.push({ surname, variant: v, removed: true });
    });
    return out;
}

/**
 * What changed beyond the people since `base` (the copy of the research's
 * version): sources (with the attachments that belong to one), couples
 * (their children's order, the main marriage, the wedding's evidence, a
 * family of one parent), places' coordinates and surname variants. null: no
 * base. A source's change is told here only — the people citing it keep
 * just their own citations (diffByPerson). Pure.
 */
export function diffOther(base: StromData | null, current: StromData): OtherChanges | null {
    if (!base) return null;
    const bp = base.persons as Record<string, Person>;
    const cp = current.persons as Record<string, Person>;
    const bs = (base.sources ?? {}) as Record<string, Source>;
    const cs = (current.sources ?? {}) as Record<string, Source>;
    const bu = base.partnerships as Record<string, Partnership>;
    const cu = current.partnerships as Record<string, Partnership>;

    // Attachments that belong to a source, of the people in both versions (a new or deleted person's
    // attachments are that person's), by source: added, removed or changed.
    const attChanged = new Map<string, Attachment>();
    const bm = base.media ?? {};
    const cm = current.media ?? {};
    const inBoth = (pid: PersonId): boolean => !!bp[pid] && !!cp[pid];
    for (const attId of new Set([...Object.keys(bm), ...Object.keys(cm)])) {
        const x = bm[attId];
        const y = cm[attId];
        // A file's frames (spec 188) are never in the GEDCOM: no change of its source's.
        if (x && y && !differs({ ...x, regions: undefined }, { ...y, regions: undefined })) continue;
        for (const att of [x, y]) {
            if (!att) continue;
            const people = mediaPersonIds(att);
            if (people.length > 0 && !people.some(inBoth)) continue;
            for (const sid of mediaSourceIds(att)) if (!attChanged.has(sid)) attChanged.set(sid, att);
        }
    }

    const sources: SourceChange[] = [];
    const citedBy = (sid: string): SourceChange['citedBy'] => {
        const persons = Object.values(cp).filter(p => !p.isPlaceholder && personCites(p).includes(sid)).length;
        if (persons > 0) return { persons };
        const u = Object.values(cu).find(x => coupleCites(x).includes(sid));
        return u ? { persons: 0, couple: [u.person1Id, u.person2Id] } : { persons: 0 };
    };
    for (const sid of new Set([...Object.keys(bs), ...Object.keys(cs)])) {
        const a = bs[sid];
        const b = cs[sid];
        const kinds = new Set<SourceChangeKind>();
        if (!b) {
            const refn = typeof a.refn === 'string' && /^S\d{1,9}$/.test(a.refn.trim()) ? a.refn.trim() : '';
            sources.push({ sourceId: sid, title: a.title?.trim() || sid, kinds: ['deleted'], citedBy: { persons: 0 }, deleted: true, ...(refn ? { refn } : {}) });
            continue;
        }
        if (!a) {
            kinds.add('added');
            if (b.transcript?.trim()) kinds.add('transcript');
            if (b.excerpts?.length) kinds.add('excerptAdded');
        } else if (differs(a, b)) {
            if (differs(a.title ?? '', b.title ?? '')) kinds.add('title');
            if (differs(a.transcript ?? '', b.transcript ?? '')) kinds.add('transcript');
            // Where the entry stands (spec 075: the call number, folio and image beside the rest of the location).
            if (sourcePlaceDiffers(a, b)) kinds.add('page');
            if (differs(a.note ?? '', b.note ?? '')) kinds.add('note');
            const ea = new Map((a.excerpts ?? []).map(e => [e.id, e]));
            const eb = new Map((b.excerpts ?? []).map(e => [e.id, e]));
            if ([...eb.keys()].some(id => !ea.has(id))) kinds.add('excerptAdded');
            if ([...ea.keys()].some(id => !eb.has(id))) kinds.add('excerptRemoved');
            // Anything else of the entry (the archive, the date, a re-cropped excerpt, the reading…).
            // Not the user's: the record it was in a loaded file, its author and tags as written there, whom it came from.
            const { title: _t1, transcript: _r1, reference: _p1, callNumber: _c1, folio: _f1, image: _i1, imageDerived: _d1, excerpts: ex1, originalIds: _o1, gedcomAuthor: _a1, gedcomText: _x1, gedcomExtra: _g1, handedFrom: _h1, note: _n1, ...restA } = a;
            const { title: _t2, transcript: _r2, reference: _p2, callNumber: _c2, folio: _f2, image: _i2, imageDerived: _d2, excerpts: ex2, originalIds: _o2, gedcomAuthor: _a2, gedcomText: _x2, gedcomExtra: _g2, handedFrom: _h2, note: _n2, ...restB } = b;
            const sameExcerpts = (ex1 ?? []).filter(e => eb.has(e.id)).every(e => !differs(e, eb.get(e.id)));
            if (differs(restA, restB) || !sameExcerpts) kinds.add('other');
        }
        if (attChanged.has(sid)) kinds.add('attachment');
        if (!kinds.size) continue;
        sources.push({ sourceId: sid, title: b.title?.trim() || sid, kinds: SOURCE_KIND_ORDER.filter(k => kinds.has(k)), citedBy: citedBy(sid) });
    }
    // An attachment naming a source that is in neither version: a row of its own, named by its file.
    for (const [sid, att] of attChanged) {
        if (bs[sid] || cs[sid]) continue;
        sources.push({ sourceId: sid, title: att.name || sid, kinds: ['attachment'], citedBy: { persons: 0 }, attachmentOnly: true });
    }
    sources.sort((x, y) => x.title.localeCompare(y.title));

    // Couples: what the people's rows do not tell.
    const couples: CoupleChange[] = [];
    const countBase = mediaCounter(base), countCurrent = mediaCounter(current);
    const standInFiles = (d: StromData): (id: PersonId) => number => d === current ? countCurrent : countBase;
    for (const id of new Set([...Object.keys(bu), ...Object.keys(cu)])) {
        const a = bu[id];
        const b = cu[id];
        const kinds = new Set<CoupleChangeKind>();
        if (!a || !b) {
            // A family of one parent and a "?" stand-in (diffByPerson tells it at nobody).
            const u = (b ?? a)!;
            const d = b ? current : base;
            if (u.childIds.length > 0 && (isPurePlaceholder(d, u.person1Id, standInFiles(d)) || isPurePlaceholder(d, u.person2Id, standInFiles(d)))) kinds.add('singleParent');
        } else if (differs(a, b)) {
            const sameSet = a.childIds.length === b.childIds.length && a.childIds.every(c => b.childIds.includes(c));
            if (sameSet && a.childIds.some((c, i) => b.childIds[i] !== c)) kinds.add('childOrder');
            // The main relationship is the app's setting, never a change to send (K077): no 'mainMarriage' any more
            // (the kind stays for rows of sends recorded before).
            if ((a.startStatus ?? '') !== (b.startStatus ?? '') || (a.endStatus ?? '') !== (b.endStatus ?? '')) kinds.add('marriageEvidence');
            // The couple's photo (spec 107): a new or other one, or taken off.
            if (differs(a.photo, b.photo)) kinds.add(b.photo ? 'photo' : 'photoRemoved');
        }
        // A new couple with its photo.
        if (!a && b?.photo) kinds.add('photo');
        if (!kinds.size) continue;
        const u = (b ?? a)!;
        couples.push({ partnershipId: id, p1: u.person1Id, p2: u.person2Id, kinds: COUPLE_KIND_ORDER.filter(k => kinds.has(k)), ...(b ? {} : { deleted: true }) });
    }
    const coupleKey = (c: CoupleChange): string => [c.p1, c.p2].map(pid => cp[pid] ?? bp[pid]).filter(p => p && !p.isPlaceholder).map(p => fullName(p!)).join(' ');
    couples.sort((x, y) => coupleKey(x).localeCompare(coupleKey(y)));

    // Places: coordinates only (a renamed place moves its key, the names are the people's change).
    let places: OtherChanges['places'];
    if (base.places !== undefined) {
        const pa = (base.places ?? {}) as Record<string, PlaceGeo>;
        const pb = (current.places ?? {}) as Record<string, PlaceGeo>;
        const names = collectPlaces(current);
        const items: PlaceChange[] = [];
        for (const key of new Set([...Object.keys(pa), ...Object.keys(pb)])) {
            const x = pa[key];
            const y = pb[key];
            if (x && y && x.lat === y.lat && x.lon === y.lon) continue;
            items.push({ key, name: names.get(key)?.display ?? (y ?? x)?.label?.split(',')[0]?.trim() ?? key, ...(y ? { lat: y.lat, lon: y.lon } : {}) });
        }
        items.sort((x, y) => x.name.localeCompare(y.name));
        places = { count: items.length, items };
    }

    let surnameVariants: OtherChanges['surnameVariants'];
    if (base.surnameVariants !== undefined) {
        const known = new Set(Object.values(cp).flatMap(p => [p.lastName, p.marriedSurname ?? ''].map(n => n.trim()).filter(Boolean)));
        const items = variantChanges(base.surnameVariants ?? [], current.surnameVariants ?? [], known);
        surnameVariants = { count: items.length, items };
    }

    // Lineage corrections: the people whose mark differs (a copy kept before
    // they existed has none, the same as a tree without any).
    const la = lineageMarks(base);
    const lb = lineageMarks(current);
    const lineageItems: LineageMarkChange[] = [];
    for (const id of new Set([...la.keys(), ...lb.keys()])) {
        if (la.get(id) === lb.get(id)) continue;
        const p = cp[id] ?? bp[id];
        if (!p) continue;
        lineageItems.push({ personId: id as PersonId, name: fullName(p), now: lb.get(id) ?? null });
    }
    const na = base.lineageOverrides?.names ?? {};
    const nb = current.lineageOverrides?.names ?? {};
    for (const id of new Set([...Object.keys(na), ...Object.keys(nb)])) {
        const p = cp[id] ?? bp[id];
        if (!p || na[id] === nb[id]) continue;
        lineageItems.push({ personId: id as PersonId, name: fullName(p), now: lb.get(id) ?? null, lineName: nb[id] ?? null });
    }
    lineageItems.sort((x, y) => x.name.localeCompare(y.name));
    const lineage = lineageItems.length ? { count: lineageItems.length, items: lineageItems } : undefined;

    return { sources, couples, ...(places ? { places } : {}), ...(surnameVariants ? { surnameVariants } : {}), ...(lineage ? { lineage } : {}) };
}

/**
 * The numbers of "What will be sent" (134 V-N5): its sections' heads and the
 * lead after a merge count the same rows. `added`: the people new for the
 * research (a "?" stand-in is none, it has no row); `changed`: the other
 * people's rows (a new partner, child or parent, a detail, a deletion);
 * `couples`: the couples' own rows (a new couple is told at its partners).
 */
export interface SendCounts { persons: number; added: number; changed: number; sources: number; couples: number }

export function sendCounts(list: readonly PersonChange[], other: OtherChanges | null): SendCounts {
    const added = list.filter(ch => ch.kinds.includes('added')).length;
    return { persons: list.length, added, changed: list.length - added, sources: other?.sources.length ?? 0, couples: other?.couples.length ?? 0 };
}

/** Rows beyond the people (the places and the surname variants are one row each). */
export function otherRowCount(o: OtherChanges | null): number {
    if (!o) return 0;
    return o.sources.length + o.couples.length + (o.places?.count ? 1 : 0) + (o.surnameVariants?.count ? 1 : 0) + (o.lineage?.count ? 1 : 0);
}

/**
 * "What will be sent" cannot tell its list exactly: there is no base to compare with (`persons` null — the copy
 * not read yet, a restore before loading, a send taken back with no copy before it), the caller knows the base
 * moved (`opts.inexact`), or nothing it could name although the tree is not where the research's version is
 * ("0 people" with Send would say nothing changed). An empty list of people with other rows is exact, and so is
 * an empty list of a tree in step with the research (`opts.inStep`: nothing to send, previewNothing).
 */
export function previewInexact(persons: readonly PersonChange[] | null, other: OtherChanges | null, opts: { inStep?: boolean; inexact?: boolean } = {}): boolean {
    if (persons === null || opts.inexact) return true;
    return !opts.inStep && persons.length === 0 && otherRowCount(other) === 0;
}

/**
 * "What will be sent" has nothing to send: the tree is where the research's version is (`inStep`: just
 * loaded from it, or the last send written and nothing edited since) and nothing is listed — no Send there.
 */
export function previewNothing(persons: readonly PersonChange[] | null, other: OtherChanges | null, inStep: boolean, opts: { inexact?: boolean } = {}): boolean {
    return inStep && !opts.inexact && persons !== null && persons.length === 0 && otherRowCount(other) === 0;
}

// ==================== WHAT THE RESEARCH DOES NOT READ ====================

/**
 * Kinds of change the research does not read from the app's file at all
 * (Strom Research 1.18, its answer 3c): the order of children and of
 * marriages, the main marriage (no GEDCOM for it), the evidence status of a
 * wedding (`_STROM_STATUS`), a source's images and attachments (OBJE,
 * `_STROM_CLIP`), removed coordinates of a place and the groups of surname
 * variants. Such a change stays in the app only. Empty: the research reads
 * everything (no "app only" anywhere).
 */
export const RESEARCH_UNREAD_KINDS: ReadonlySet<string> = new Set([
    'source.excerptAdded', 'source.excerptRemoved', 'source.attachment',
    'couple.childOrder', 'couple.mainMarriage', 'couple.marriageEvidence',
    // A couple's photo: kept only by a research with `media.app` (spec 108).
    'couple.photo', 'couple.photoRemoved',
    'places.removed', 'variants', 'lineage', 'lineNames',
]);

/**
 * The kinds a research with `media.app` reads besides (spec 108 K2.6): the
 * tree's own files — a source's attachments, a couple's photo — are written
 * changes there, never "app only".
 */
export const MEDIA_APP_READ_KINDS: readonly string[] = ['source.attachment', 'couple.photo', 'couple.photoRemoved'];

/** Every one of a row's kinds is one the research does not read (a row with none is read). */
function allUnread(keys: readonly string[], unread: ReadonlySet<string>): boolean {
    return keys.length > 0 && keys.every(k => unread.has(k));
}

export function sourceAppOnly(kinds: readonly SourceChangeKind[], unread: ReadonlySet<string> = RESEARCH_UNREAD_KINDS): boolean {
    return allUnread(kinds.map(k => `source.${k}`), unread);
}

export function coupleAppOnly(kinds: readonly CoupleChangeKind[], unread: ReadonlySet<string> = RESEARCH_UNREAD_KINDS): boolean {
    return allUnread(kinds.map(k => `couple.${k}`), unread);
}

/** The places' row: only removed coordinates (new and changed ones are read). */
export function placesAppOnly(items: readonly PlaceChange[], unread: ReadonlySet<string> = RESEARCH_UNREAD_KINDS): boolean {
    return allUnread(items.map(p => (p.lat === undefined || p.lon === undefined ? 'places.removed' : 'places.coords')), unread);
}

export function variantsAppOnly(unread: ReadonlySet<string> = RESEARCH_UNREAD_KINDS): boolean {
    return unread.has('variants');
}

/** A lineage correction's row: read by a research that says `lineage.read`, a name given by hand by one that says `lineage.names`. */
export function lineageAppOnly(unread: ReadonlySet<string> = RESEARCH_UNREAD_KINDS, name = false): boolean {
    return unread.has(name ? 'lineNames' : 'lineage');
}

// ==================== WHAT A RESEARCH WRITES OF THE TREE'S FILES ====================

/**
 * What the research writes of the tree's files (spec 102 §10): `photos` —
 * the portraits and the couples' photos (`media.app`); `links` — the files'
 * titles and links (`material.links`).
 */
export interface MediaWrites { photos: boolean; links: boolean }

/**
 * The rows as a research of `w` writes them (spec 102 §10, R10 b): without
 * `photos` a portrait or a couple's photo is not promised (no "app only"
 * step); without `links` a file's title or new place is told as "other" and
 * a file taken off a source only at the source. `doc`: a source's files
 * named its evidence (`material.links`; not for rows kept for a write's
 * answer, which names them `attachment`). `older`: something was not told as
 * it is (one sentence under the list).
 */
export function gateMediaChanges(list: readonly PersonChange[], other: OtherChanges | null, w: MediaWrites, opts: { doc?: boolean } = {}):
    { list: PersonChange[]; other: OtherChanges | null; older: boolean } {
    let older = false;
    const persons: PersonChange[] = [];
    for (const ch of list) {
        const kinds = new Set<ChangeKind>();
        for (const k of ch.kinds) {
            if (!w.photos && (k === 'photo' || k === 'photoRemoved')) { older = true; continue; }
            if (!w.links && (k === 'attachmentTitle' || k === 'attachmentAt')) { older = true; kinds.add('other'); continue; }
            if (!w.links && k === 'attachmentFrom') { older = true; continue; }
            kinds.add(k);
        }
        if (!kinds.size && !ch.deleted) continue;
        const { mediaAt, mediaFrom, ...rest } = ch;
        persons.push({ ...rest, kinds: KIND_ORDER.filter(k => kinds.has(k)),
            ...(kinds.has('attachmentAt') && mediaAt ? { mediaAt } : {}), ...(kinds.has('attachmentFrom') && mediaFrom ? { mediaFrom } : {}) });
    }
    if (!other) return { list: persons, other, older };
    const sources = other.sources.map(sc => !(opts.doc && w.links) || !sc.kinds.includes('attachment') ? sc
        : { ...sc, kinds: SOURCE_KIND_ORDER.filter(k => k !== 'attachment' && (k === 'doc' || sc.kinds.includes(k))) });
    const couples: CoupleChange[] = [];
    for (const cc of other.couples) {
        if (w.photos || !cc.kinds.some(k => k === 'photo' || k === 'photoRemoved')) { couples.push(cc); continue; }
        older = true;
        const kinds = cc.kinds.filter(k => k !== 'photo' && k !== 'photoRemoved');
        if (kinds.length) couples.push({ ...cc, kinds });
    }
    return { list: persons, other: { ...other, sources, couples }, older };
}

/** A person's kinds that are the tree's own files at the person: written only by a research with `media.app` (spec 108). */
const PERSON_FILE_KINDS: ReadonlySet<ChangeKind> = new Set<ChangeKind>(['attachment', 'attachmentRemoved', 'attachmentEdited']);

/**
 * Every one of a person's kinds is a file at the person a research of `w`
 * does not write (without `photos`, i.e. `media.app`): the row is "app only".
 */
export function personAppOnly(kinds: readonly ChangeKind[], w: MediaWrites | null): boolean {
    return !!w && !w.photos && kinds.length > 0 && kinds.every(k => PERSON_FILE_KINDS.has(k));
}

/**
 * The people of a send as a research of `w` writes them: without `photos`
 * (`media.app`, e.g. research 1.34) the files at a person are not written
 * there, so they leave the person's row (a row left without a kind goes) and
 * become an "app only" row of that person (verification of 3.30.0 with
 * research 1.34, N1). With `media.app` (or not known) nothing changes.
 */
export function splitPersonAppOnly(list: readonly PersonChange[], w: MediaWrites | null): { list: PersonChange[]; appOnly: SentOtherRow[] } {
    if (!w || w.photos) return { list: [...list], appOnly: [] };
    const out: PersonChange[] = [];
    const appOnly: SentOtherRow[] = [];
    for (const ch of list) {
        const files = ch.deleted ? [] : ch.kinds.filter(k => PERSON_FILE_KINDS.has(k));
        if (!files.length) { out.push(ch); continue; }
        appOnly.push({ type: 'person', id: ch.personId, title: ch.name, kinds: [...files], appOnly: true });
        const kinds = ch.kinds.filter(k => !PERSON_FILE_KINDS.has(k));
        if (kinds.length) out.push({ ...ch, kinds });
    }
    return { list: out, appOnly };
}

/** A written send's rows beyond the people with a source's files named its evidence (`material.links`). */
export function docSentRows(rows: readonly SentOtherRow[], links: boolean): SentOtherRow[] {
    if (!links) return [...rows];
    return rows.map(r => r.type !== 'source' || !r.kinds.includes('attachment') ? r
        : { ...r, kinds: SOURCE_KIND_ORDER.filter(k => k !== 'attachment' && (k === 'doc' || r.kinds.includes(k))) });
}

// ==================== WHAT A SEND CARRIED BEYOND THE PEOPLE ====================

/**
 * One row beyond the people as a send carried it, kept for "What was
 * written": a source, a couple, the places' or the surname variants' summary
 * (their count). `appOnly`: the research does not read it.
 */
export interface SentOtherRow {
    /** `person`: a person's files a research without `media.app` does not write (always `appOnly`, splitPersonAppOnly). */
    type: 'source' | 'couple' | 'places' | 'variants' | 'lineage' | 'person';
    /** The source's id, the partnership's id, the person's id; '' for a summary. */
    id: string;
    /** The source's title as sent, the person's name ('' for the others: told from the tree). */
    title: string;
    kinds: string[];
    p1?: PersonId;
    p2?: PersonId;
    count?: number;
    /** The one surname of the variants' row, when there is one. */
    surname?: string;
    deleted?: true;
    appOnly?: true;
    /** A deleted source's research id (S0042), when it had one (spec 117 §4). */
    refn?: string;
    /** That source retracted in the research by the write (its `retracted`). */
    retracted?: true;
}

/** The rows beyond the people a send carries, in the panel's order. */
export function sentOtherRows(other: OtherChanges | null, unread: ReadonlySet<string> = RESEARCH_UNREAD_KINDS): SentOtherRow[] {
    if (!other) return [];
    const out: SentOtherRow[] = [];
    for (const s of other.sources) {
        out.push({ type: 'source', id: s.sourceId, title: s.title, kinds: [...s.kinds],
            ...(s.deleted || s.attachmentOnly ? { deleted: true as const } : {}), ...(sourceAppOnly(s.kinds, unread) ? { appOnly: true as const } : {}),
            ...(s.deleted && s.refn ? { refn: s.refn } : {}) });
    }
    for (const c of other.couples) {
        out.push({ type: 'couple', id: c.partnershipId, title: '', kinds: [...c.kinds], p1: c.p1, p2: c.p2,
            ...(c.deleted ? { deleted: true as const } : {}), ...(coupleAppOnly(c.kinds, unread) ? { appOnly: true as const } : {}) });
    }
    if (other.places?.count) {
        out.push({ type: 'places', id: '', title: '', kinds: [], count: other.places.count, ...(placesAppOnly(other.places.items, unread) ? { appOnly: true as const } : {}) });
    }
    if (other.surnameVariants?.count) {
        const v = other.surnameVariants;
        const surnames = new Set(v.items.map(i => i.surname));
        out.push({ type: 'variants', id: '', title: '', kinds: [], count: v.count, ...(surnames.size === 1 ? { surname: [...surnames][0] } : {}),
            ...(variantsAppOnly(unread) ? { appOnly: true as const } : {}) });
    }
    if (other.lineage?.count) {
        out.push({ type: 'lineage', id: '', title: '', kinds: [], count: other.lineage.count,
            ...(other.lineage.items.every(i => lineageAppOnly(unread, i.lineName !== undefined)) ? { appOnly: true as const } : {}) });
    }
    return out;
}

/** A kept row, checked (untrusted: from storage). */
export function sanitizeSentOtherRow(v: unknown): SentOtherRow | null {
    const r = v as Record<string, unknown> | null;
    if (!r || typeof r !== 'object') return null;
    const type = r.type === 'source' || r.type === 'couple' || r.type === 'places' || r.type === 'variants' || r.type === 'lineage' || r.type === 'person' ? r.type : null;
    if (!type) return null;
    const str = (x: unknown, max: number): string => (typeof x === 'string' ? x.slice(0, max) : '');
    const count = typeof r.count === 'number' && r.count > 0 ? Math.floor(r.count) : undefined;
    let kinds = Array.isArray(r.kinds) ? r.kinds.filter((k): k is string => typeof k === 'string').slice(0, 12) : [];
    // A person's row names only its files (told by their labels).
    if (type === 'person') {
        kinds = kinds.filter(k => PERSON_FILE_KINDS.has(k as ChangeKind));
        // Without a person or a file it names nothing.
        if (typeof r.id !== 'string' || !r.id || !kinds.length) return null;
    }
    return {
        type, id: str(r.id, 80), title: str(r.title, 300),
        kinds,
        ...(typeof r.p1 === 'string' ? { p1: r.p1 as PersonId } : {}),
        ...(typeof r.p2 === 'string' ? { p2: r.p2 as PersonId } : {}),
        ...(count ? { count } : {}),
        ...(typeof r.surname === 'string' && r.surname ? { surname: r.surname.slice(0, 120) } : {}),
        ...(r.deleted === true ? { deleted: true as const } : {}),
        ...(r.appOnly === true ? { appOnly: true as const } : {}),
        ...(type === 'source' && typeof r.refn === 'string' && /^S\d{1,9}$/.test(r.refn) ? { refn: r.refn } : {}),
        ...(type === 'source' && r.retracted === true ? { retracted: true as const } : {}),
    };
}

/**
 * The written rows with the deleted sources the write retracted marked
 * (`retracted` of its answer, S42 = S0042; spec 117 §4).
 */
export function withRetractedRows(rows: readonly SentOtherRow[], retracted: readonly string[]): SentOtherRow[] {
    const num = (id: string) => String(Number(id.slice(1)));
    const gone = new Set(retracted.filter(id => /^S\d{1,9}$/.test(id)).map(num));
    if (!gone.size) return [...rows];
    return rows.map(r => (r.type === 'source' && r.deleted && r.refn && gone.has(num(r.refn)) ? { ...r, retracted: true as const } : r));
}

// ==================== WHAT A WRITE WROTE OF THE TREE'S OWN FILES ====================

/** One change of the tree's own files a write wrote, as its answer names it (research-link SyncMediaWritten). */
export interface WrittenMediaItem {
    kind: string;
    person: string;
    family: string;
    source: string;
    record: string;
}

/** The kind a row tells a written file change by (a portrait and a couple's photo alike). */
function writtenMediaKind(kind: string): ChangeKind | null {
    switch (kind) {
        case 'media.photo': case 'media.couplePhoto': return 'photo';
        case 'media.photo.removed': case 'media.couplePhoto.removed': return 'photoRemoved';
        case 'media.attachment': return 'attachment';
        case 'media.attachment.removed': return 'attachmentRemoved';
        case 'media.edit': return 'attachmentTitle';
        case 'media.link': case 'media.unlink': return 'attachmentEdited';
        default: return null;
    }
}

/**
 * "What was written" of a write to a research with `media.app` (spec 108
 * K2.6): the tree's own files are told as the research's answer names them
 * (`media`), never as the app's comparison guessed them — a portrait or a
 * couple's photo "photo" (taken off: "photoRemoved"), an attachment as
 * before, a source's attachment at its source, none of them "app only". The
 * rows of the comparison lose their file kinds (a row left with none goes),
 * the answer's put to the person (by its number there), the couple (by its
 * family there; a couple the tree does not know by it yet: the comparison's
 * row of the same photo) or the source. `count`: how many the answer said it
 * wrote; those beyond the list, and those it names nothing here for, are
 * `more`. `unread`: the kinds the research does not read (a row of only such
 * is "app only").
 */
export function withWrittenMedia(list: readonly PersonChange[], other: readonly SentOtherRow[], media: readonly WrittenMediaItem[],
    count: number, data: StromData, unread: ReadonlySet<string> = RESEARCH_UNREAD_KINDS): { list: PersonChange[]; other: SentOtherRow[]; more: number } {
    const persons = new Map<string, PersonChange & { kinds: ChangeKind[] }>();
    for (const ch of list) {
        const kinds = ch.kinds.filter(k => !PERSON_MEDIA_KINDS.has(k));
        if (kinds.length || ch.deleted) persons.set(ch.personId, { ...ch, kinds });
    }
    // The comparison's couples' photos: a couple the answer names by a family the tree does not know yet.
    const guessed: SentOtherRow[] = [];
    const rows: SentOtherRow[] = [];
    for (const r of other) {
        if (r.type === 'source') {
            const kinds = r.kinds.filter(k => k !== 'attachment');
            if (kinds.length) rows.push({ ...r, kinds });
        } else if (r.type === 'couple') {
            if (r.kinds.some(k => COUPLE_MEDIA_KINDS.has(k))) guessed.push(r);
            const kinds = r.kinds.filter(k => !COUPLE_MEDIA_KINDS.has(k));
            if (kinds.length) rows.push({ ...r, kinds });
        } else {
            rows.push({ ...r });
        }
    }
    const byRefn = new Map<string, Person>();
    for (const p of Object.values(data.persons ?? {})) if (p?.refn?.trim()) byRefn.set(p.refn.trim(), p);
    const couples = new Map<string, Partnership>();
    for (const u of Object.values(data.partnerships ?? {})) if (u?.researchId) couples.set(u.researchId, u);
    const sources = new Map<string, Source>();
    for (const s of Object.values(data.sources ?? {})) if (s?.refn?.trim()) sources.set(s.refn.trim(), s);
    const rowOf = (type: 'source' | 'couple', id: string, make: () => SentOtherRow): SentOtherRow => {
        let row = rows.find(r => r.type === type && r.id === id);
        if (!row) { row = make(); rows.push(row); }
        return row;
    };
    let unnamed = 0;
    for (const m of media) {
        const kind = writtenMediaKind(m.kind);
        if (!kind) { unnamed++; continue; }
        if (m.person) {
            const p = byRefn.get(m.person);
            if (!p) { unnamed++; continue; }
            const row = persons.get(p.id) ?? { personId: p.id, name: fullName(p), kinds: [] };
            if (!row.kinds.includes(kind)) row.kinds.push(kind);
            persons.set(p.id, row);
        } else if (m.family) {
            const u = couples.get(m.family);
            let row: SentOtherRow | undefined;
            if (u) {
                row = rowOf('couple', u.id, () => ({ type: 'couple', id: u.id, title: '', kinds: [], p1: u.person1Id, p2: u.person2Id }));
            } else {
                // Not known here by its family yet (a couple new in this write): the comparison's row of the same photo.
                const g = guessed.find(r => r.kinds.includes(kind));
                if (g) {
                    guessed.splice(guessed.indexOf(g), 1);
                    row = rowOf('couple', g.id, () => ({ ...g, kinds: [] }));
                }
            }
            if (!row) { unnamed++; continue; }
            if (!row.kinds.includes(kind)) row.kinds.push(kind);
        } else {
            const s = sources.get(m.source);
            if (!s) { unnamed++; continue; }
            const row = rowOf('source', s.id, () => ({ type: 'source', id: s.id, title: s.title?.trim() || m.source, kinds: [] }));
            if (!row.kinds.includes('attachment')) row.kinds.push('attachment');
        }
    }
    const typeOrder = ['source', 'couple', 'places', 'variants', 'lineage'];
    const out = rows.map(r => {
        const kinds = r.type === 'source' ? SOURCE_KIND_ORDER.filter(k => r.kinds.includes(k))
            : r.type === 'couple' ? COUPLE_KIND_ORDER.filter(k => r.kinds.includes(k)) : r.kinds;
        const appOnly = r.type === 'source' ? sourceAppOnly(kinds as SourceChangeKind[], unread)
            : r.type === 'couple' ? coupleAppOnly(kinds as CoupleChangeKind[], unread) : !!r.appOnly;
        const { appOnly: _was, ...rest } = r;
        return { ...rest, kinds, ...(appOnly ? { appOnly: true as const } : {}) };
    }).sort((a, b) => typeOrder.indexOf(a.type) - typeOrder.indexOf(b.type)
        || (a.type === 'source' && b.type === 'source' ? a.title.localeCompare(b.title) : 0));
    return {
        list: [...persons.values()].map(ch => ({ ...ch, kinds: KIND_ORDER.filter(k => ch.kinds.includes(k)) }))
            .sort((x, y) => x.name.localeCompare(y.name)),
        other: out,
        more: Math.max(0, count - media.length) + unnamed,
    };
}

// ==================== WHAT THE RESEARCH DID NOT WRITE ====================

/** One change the research named as not written, as kept (research-device `ResearchNotWritten.items`). */
export interface NotWrittenItem {
    person: string;
    fact: string;
    why: string;
    /** The research's kind of change ("child.relation", "person.gone" …), when it said one: words a `why: report`. */
    kind?: string;
    name?: string;
    family?: string;
    /** The research's source ("S0012") or the sent file's xref of one it does not have ("@S12@"). */
    source?: string;
    /** That source in the app, when the send's file told it (its xref). */
    sourceId?: string;
    /** A place by its name as the file has it (`place.coords`). */
    place?: string;
    /** `why: removed`: the research's send that removed the person ("I0042"). */
    removedBy?: string;
    /** Its stable code (`sync.notWritten.codes`): the reason is worded by it (research-changes-ui `nwReason`). */
    code?: string;
    /** What it is about by the code (the research's ids, a fact's tag). */
    params?: Record<string, string>;
    /** The sources its fact cited that went unwritten with it (a new citation): the research's "S0012" or the file's "@S12@". */
    cites?: string[];
    /** Those sources in the app, in the order of `cites`, when the send's file told them ('' = by the research's number). */
    citeIds?: string[];
    /** A change the research wanted to write and could not (`skipped[]` of the answer), listed with the rest. */
    skipped?: true;
    /** `event.shared-number`: the facts of one number in the research, when the send does not tell which it changed. */
    either?: { ref: string; fact: string; name?: string }[];
}

/** A not-written item put to what it is about here. */
export type PairedNotWritten =
    /** `deleted`: a person this send removed here (by its number in the research), named as it was. */
    | { type: 'person'; item: NotWrittenItem; personId: PersonId | null; deleted?: { name: string } }
    | { type: 'source'; item: NotWrittenItem; sourceId: string; title: string }
    | { type: 'places'; item: NotWrittenItem; place: string }
    /**
     * An item with a code: one row "person · fact · source" with its reason, each part when known
     * (`personId` — or a person removed here, `deleted` —, else `couple` by the research's family,
     * `sourceId` with its title); never counted as not named.
     */
    | { type: 'coded'; item: NotWrittenItem; personId: PersonId | null; deleted?: { name: string };
        couple: PartnershipId | null; sourceId: string | null; title: string;
        /** More sources it cited (`cites`) the tree has, after the first (`sourceId`); absent = none. */
        alsoCited?: { id: string; title: string }[] };

/**
 * Put what the research did not write to its rows: a person (as before, also
 * one the tree no longer has: its name), a source (by the app's id from the
 * send, else the research's number), a place. What names none of them, or a
 * source the tree does not have, is counted as not named (`unnamed`): the
 * app does not know the research's families (a couple's item without a person).
 * A person the tree no longer has is paired with the send's removal of it
 * (`sent`, by its number in the research): the window had that person.
 * A removal without a number (a person added here, sent, numbered there,
 * the number never taken here) is paired with a person the research says
 * the file lacks (`gone`): by its name, else the only one with the only
 * such removal. Removals without a number left unpaired while such a person
 * is too (`unsure`) are not known to be written.
 */
export function pairNotWritten(items: readonly NotWrittenItem[], data: StromData, sent: readonly PersonChange[] = []): { rows: PairedNotWritten[]; unnamed: number; unsure: PersonId[] } {
    const rows: PairedNotWritten[] = [];
    let unnamed = 0;
    const byNumber = (ref: string): PersonChange | undefined => sent.find(ch => ch.deleted && ch.refn === ref);
    const inTree = (ref: string): boolean => Object.values(data.persons ?? {}).some(p => p?.refn?.trim() === ref);
    // The research's "the file lacks the person" about one neither the tree nor a numbered removal has.
    const goneItems = items.filter(n => n.person && (n.code === 'gone' || (!n.code && !n.fact)) && !inTree(n.person) && !byNumber(n.person));
    const pool = sent.filter(ch => ch.deleted && !ch.refn?.trim());
    const unnumbered = new Map<NotWrittenItem, PersonChange>();
    const norm = (name: string): string => name.normalize('NFC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
    for (const n of goneItems) {
        const name = n.name ? norm(n.name) : '';
        const same = name ? pool.filter(ch => norm(ch.name) === name) : [];
        if (same.length !== 1) continue;
        unnumbered.set(n, same[0]);
        pool.splice(pool.indexOf(same[0]), 1);
    }
    const left = goneItems.filter(n => !unnumbered.has(n));
    if (left.length === 1 && pool.length === 1) unnumbered.set(left[0], pool.splice(0, 1)[0]);
    const unsure = goneItems.some(n => !unnumbered.has(n)) ? pool.map(ch => ch.personId) : [];
    const sources = (data.sources ?? {}) as Record<string, Source>;
    let byRefn: Map<string, string> | null = null;
    const sourceByRef = (ref: string): string | null => {
        if (!byRefn) {
            byRefn = new Map();
            for (const s of Object.values(sources)) if (s?.refn?.trim()) byRefn.set(s.refn.trim(), s.id);
        }
        return byRefn.get(ref) ?? null;
    };
    for (const item of items) {
        if (item.code) {
            const hit = item.person ? Object.values(data.persons ?? {}).find(p => p?.refn?.trim() === item.person) : undefined;
            const removed = item.person && !hit ? byNumber(item.person) ?? unnumbered.get(item) : undefined;
            const ps = !item.person && item.family
                ? Object.values(data.partnerships ?? {}).find(f => f?.researchId === item.family) : undefined;
            const sid = item.source ? (item.sourceId && sources[item.sourceId] ? item.sourceId : sourceByRef(item.source)) : null;
            // The sources a new citation cited (`cites`), each the tree has, once: the first where the item names none.
            const cited: { id: string; title: string }[] = [];
            (item.cites ?? []).forEach((ref, i) => {
                const own = item.citeIds?.[i];
                const id = own && sources[own] ? own : sourceByRef(ref);
                if (id && sources[id] && id !== sid && !cited.some(c => c.id === id)) cited.push({ id, title: sources[id].title?.trim() || ref });
            });
            const first = sid && sources[sid] ? { id: sid, title: sources[sid].title?.trim() || item.source! } : cited.shift() ?? null;
            rows.push({ type: 'coded', item, personId: removed ? removed.personId : hit ? hit.id : null,
                ...(removed ? { deleted: { name: removed.name } } : {}),
                couple: ps ? ps.id : null,
                sourceId: first ? first.id : null, title: first ? first.title : '',
                ...(cited.length ? { alsoCited: cited } : {}) });
            continue;
        }
        if (item.person) {
            const hit = Object.values(data.persons ?? {}).find(p => p?.refn?.trim() === item.person);
            const removed = hit ? undefined : byNumber(item.person) ?? unnumbered.get(item);
            rows.push(removed
                ? { type: 'person', item, personId: removed.personId, deleted: { name: removed.name } }
                : { type: 'person', item, personId: hit ? hit.id : null });
            continue;
        }
        if (item.source) {
            const id = item.sourceId && sources[item.sourceId] ? item.sourceId : sourceByRef(item.source);
            if (id && sources[id]) {
                rows.push({ type: 'source', item, sourceId: id, title: sources[id].title?.trim() || item.source });
                continue;
            }
        } else if (item.place) {
            rows.push({ type: 'places', item, place: item.place });
            continue;
        } else if (item.name) {
            // A person the research named by name only (`child.gone`): a row as before.
            rows.push({ type: 'person', item, personId: null });
            continue;
        }
        unnamed++;
    }
    return { rows, unnamed, unsure };
}

/** The kind of a person's change a fact's tag is told as in the list of changes ('' = any of them). */
function factKind(item: NotWrittenItem): ChangeKind | '' {
    if (/^cite\.|\.(un)?cite$/.test(item.code ?? '') || /\.(un)?cite$/.test(item.kind ?? '')) return 'citation';
    switch (item.fact.toUpperCase()) {
        case 'BIRT': return 'birth';
        case 'DEAT': return 'death';
        case 'NAME': return 'name';
        case 'SEX': return 'gender';
        case 'NOTE': return 'note';
        case 'FAMC': return 'parents';
        case 'MARR': case 'DIV': return 'marriage';
        default: return gedcomTagEventType(item.fact) ? 'event' : '';
    }
}

/**
 * What the last written send did not write and the tree still holds: the kept
 * copy is that send's state, so the changes since (`list`, `other`) say
 * nothing of it, while the next send carries it again. A change made since to
 * the same thing (the person's same kind, the couple — its wedding is told at
 * both partners —, the source, the list) has its own row there — what stands now is known by it alone. A file's
 * unreadable name or note was written as it came: nothing of it is left.
 * `persons`: people `list` does not have; `rest`: what is about no person here.
 */
export function stillNotWritten(items: readonly NotWrittenItem[], unexplained: number, data: StromData,
    list: readonly PersonChange[], other: OtherChanges | null, toldKeys: readonly string[] = []): { rows: PairedNotWritten[]; unnamed: number; persons: number; rest: number } {
    const left = items.filter(n => !(n.code === 'media.unreadable' && n.params?.part === 'text'));
    const paired = pairNotWritten(left, data, list);
    const changed = new Map(list.map(ch => [ch.personId as string, ch]));
    const couples = new Set((other?.couples ?? []).map(ch => ch.partnershipId as string));
    const sources = new Set((other?.sources ?? []).map(ch => ch.sourceId as string));
    const places = new Set((other?.places?.items ?? []).map(p => p.name));
    const told = (ch: PersonChange, kind: ChangeKind | ''): boolean => !kind || ch.kinds.includes('deleted') || ch.kinds.includes('added') || ch.kinds.includes(kind)
        || (kind === 'citation' && ch.kinds.includes('source'));
    // A couple's change is a row of each partner (a "?" has none).
    const toldAtPartners = (u: Partnership, kind: ChangeKind | ''): boolean => {
        const partners = [u.person1Id, u.person2Id].filter(id => data.persons[id] && !data.persons[id].isPlaceholder);
        return !!kind && partners.length > 0 && partners.every(id => { const ch = changed.get(id); return !!ch && told(ch, kind); });
    };
    const unions = Object.values(data.partnerships ?? {}) as Partnership[];
    const toldOfFamily = (family: string, item: NotWrittenItem): boolean => {
        const own = unions.find(u => u.researchId === family);
        const kind = factKind(item);
        // A family of the research the tree has no number of: a wedding changed since at a couple without one.
        return own ? toldAtPartners(own, kind) : kind === 'marriage' && unions.some(u => !u.researchId && toldAtPartners(u, kind));
    };
    const rows = paired.rows.filter(row => {
        if (row.type === 'places') return !places.has(row.place);
        if (row.type === 'source') return !sources.has(row.sourceId);
        const ch = row.personId ? changed.get(row.personId) : undefined;
        if (ch) {
            return !told(ch, factKind(row.item));
        }
        if (row.type === 'person' || row.personId) return true;
        if (row.item.family) return !(row.couple && couples.has(row.couple)) && !toldOfFamily(row.item.family, row.item);
        // Which of two facts it was is not known: the one changed since tells it.
        if (row.item.either?.some(f => {
            const of = { ...row.item, fact: f.fact };
            if (f.ref.startsWith('F')) return toldOfFamily(f.ref, of);
            const ch = list.find(c => data.persons[c.personId]?.refn?.trim() === f.ref);
            return !!ch && told(ch, factKind(of));
        })) return false;
        const record = row.item.code?.startsWith('app.') ? row.item.params?.id : undefined;
        if (record) return !toldKeys.some(k => k.endsWith(`|${record}`));
        return !(row.sourceId && !row.item.person && sources.has(row.sourceId));
    });
    const people = new Set<string>();
    let rest = paired.unnamed + unexplained;
    for (const row of rows) {
        const id = row.type === 'person' || row.type === 'coded' ? row.personId ?? row.item.person : '';
        if (!id) rest++;
        else if (!changed.has(id)) people.add(id);
    }
    return { rows, unnamed: paired.unnamed + unexplained, persons: people.size, rest };
}

// ==================== VALUES THE RESEARCH'S VERSION WOULD OVERWRITE ====================

/** Which value a row is about (the UI names it). */
export type ValueField =
    | 'name' | 'marriedSurname' | 'primaryName' | 'gender' | 'birthDate' | 'birthPlace' | 'deathDate' | 'deathPlace' | 'deathCause' | 'notes'
    | 'person' | 'parents' | 'event' | 'eventDate' | 'eventPlace' | 'eventValue' | 'citation' | 'marriageDate' | 'marriagePlace';

/** One value here that loading the research's version replaces or removes. */
export interface ValueChange {
    /** The person (a couple: the first partner), for the name column and selecting. */
    personId: PersonId;
    /** The person's name ("Jan Fíšek"; a couple "Jan Fíšek & Anna Fíšková"). */
    name: string;
    field: ValueField;
    /** The event's type for event rows; the fact a citation belongs to ('birth', 'death', 'person' or an event type). */
    of?: string;
    /** As it is here, and as the research's version has it ('' = none). Dates as stored (flex dates). */
    here: string;
    there: string;
    /** The field holds a date (the UI formats it). */
    date?: boolean;
    /** An open conflict of the research is about this fact. */
    conflict?: boolean;
}

export interface ValueDiff {
    /** Values here that change or go, in person order. */
    rows: ValueChange[];
    /** People the research's version adds. */
    addedPersons: number;
    /** Facts it adds where there are none here (on people here and on the added ones). */
    addedFacts: number;
    /**
     * Of those, the values it puts into a field of a person here that is
     * empty here (a deleted date coming back), one each as a row would say
     * it (`here` empty) — counted in addedFacts, never listed as rows. A
     * married surname is the exception: it changes the name on the card, so
     * it comes as a row with `here` empty, not here.
     */
    filled: ValueChange[];
    /**
     * Sources whose place the research's version only adds a number to (an
     * image or a folio it lacked here, the location otherwise the same): said
     * as one sentence each, never as citation rows (placeNumberAdded).
     */
    numbersAdded: { image: number; folio: number };
}

const str = (v: unknown): string => typeof v === 'string' ? v.trim() : '';
/** Which surname a person goes by as a row value: 'birth' / 'married', '' for no choice (or no married surname). */
const primaryOf = (p: Person): string => str(p.marriedSurname) && isPrimaryName(p.primaryName) ? p.primaryName : '';

/** The open conflicts of a person in the research's version, by fact tag. */
function openConflictFacts(p: Person | undefined): Set<string> {
    return new Set((p?.research?.conflicts ?? []).filter(c => c.status === 'open').map(c => c.fact.toUpperCase()));
}

const EVENT_TAG: Record<string, string> = {
    baptism: 'BAPM', burial: 'BURI', occupation: 'OCCU', residence: 'RESI', emigration: 'EMIG', immigration: 'IMMI',
    education: 'EDUC', religion: 'RELI', confirmation: 'CONF', firstCommunion: 'FCOM', cremation: 'CREM', title: 'TITL',
};

/** A source as a citation row names it: its title (or its id when unnamed), and its page when the title does not say it. */
function sourceLabel(id: string, sources: Record<string, Source>): string {
    const src = sources[id];
    const title = src?.title?.trim() || id;
    const page = src ? sourcePlaceKey(src) : '';
    return page && !title.includes(page) ? `${title} · ${page}` : title;
}

/** The labels of sources, sorted. */
export function sourceTitles(ids: readonly string[], sources: Record<string, Source>): string {
    return ids.map(id => sourceLabel(id, sources)).sort((a, b) => a.localeCompare(b)).join(', ');
}

/**
 * What a citation cites: the entry and its page (title, archive, page). A
 * page cited with its own date is a source of its own, read anew (another id)
 * at every reading of the file, and a tree stored before that cites the
 * record itself: still the same entry and page, not a change. Its QUAY is the
 * citation's (spec 077), never part of what it cites: a source a tree of 3.26
 * made for another QUAY and joined back into its entry since is the same.
 */
function citedKey(id: string, sources: Record<string, Source>): string {
    const src = sources[id];
    return src ? [src.title, src.repository, sourcePlaceKey(src)].map(v => (v ?? '').trim()).join('\u0000') : `\u0001${id}`;
}

/**
 * What the place of `b` only adds to that of `a`: an image or a folio `a` has
 * not (each other field the same: the call number, the folio or image both
 * have), the location otherwise the same — its rest as written, or the page
 * composed without what was added. Null when `b` changes anything else of the
 * place, or adds nothing.
 */
export function placeNumberAdded(a: Source, b: Source): { image: boolean; folio: boolean } | null {
    const t = (v: string | undefined): string => (v ?? '').trim();
    if (t(a.callNumber) !== t(b.callNumber)) return null;
    const added = { image: false, folio: false };
    for (const k of ['image', 'folio'] as const) {
        if (t(a[k]) === t(b[k])) continue;
        if (t(a[k]) || !t(b[k])) return null;
        added[k] = true;
    }
    if (!added.image && !added.folio) return null;
    if (t(a.reference) === t(b.reference)) return added;
    const key = sourcePlaceKey(a);
    const without = (folio: boolean): string => (composePage({ ...b, ...(added.image ? { image: undefined } : {}),
        ...(folio && added.folio ? { folio: undefined } : {}) }) ?? '').trim();
    return without(false) === key || without(true) === key ? added : null;
}

/**
 * The same source record names another page there (the page of a record's first citation is kept on the
 * record itself, so the research changing it keeps the id). A number only added to the place is no other
 * page (placeNumberAdded: a sentence of the dialog, not a row at every citation).
 */
function pageMoved(id: string, as: Record<string, Source>, bs: Record<string, Source>): boolean {
    const x = as[id];
    const y = bs[id];
    return !!x && !!y && sourcePlaceDiffers(x, y) && !placeNumberAdded(x, y);
}

/**
 * Of citations `a` (sources `as`), those `b` (sources `bs`) does not cite: neither the same entry and page,
 * nor the same id (unless that record names another page there: `moved`; the page's change is a row, never an
 * added citation).
 */
export function citedOnlyIn(a: readonly string[], as: Record<string, Source>, b: readonly string[], bs: Record<string, Source>,
    moved = true): string[] {
    const ids = new Set(b);
    const keys = new Set(b.map(id => citedKey(id, bs)));
    return a.filter(id => !(ids.has(id) && !(moved && pageMoved(id, as, bs))) && !keys.has(citedKey(id, as)));
}

/**
 * A person's note without the line an import before 3.26.0-beta.3 made of an
 * age at the birth of the research's file ("Birth: Age: 32 years", in the
 * language of that import): that age is Person.birthAge now, read from the
 * same file. Only a line whose age says the same numbers as `birthAge`
 * goes; any other text stays.
 */
export function withoutMadeUpBirthAge(notes: string, birthAge: string): string {
    const digits = (v: string): string => (v.match(/\d+/g) ?? []).join(' ');
    const want = digits(birthAge);
    if (!notes || !birthAge.trim()) return notes;
    const madeUp = (line: string): boolean => SUPPORTED_LANGUAGES.some(({ code }) => {
        const g = getStringsForLang(code).gedcomNotes;
        const [head, tail] = g.birthNote(g.age('\u0000')).split('\u0000');
        const t = line.trim();
        if (!t.startsWith(head) || !t.endsWith(tail)) return false;
        const age = t.slice(head.length, t.length - tail.length).trim();
        return want ? digits(age) === want : age === birthAge.trim();
    });
    const lines = notes.split('\n');
    const kept = lines.filter(l => !madeUp(l));
    return kept.length === lines.length ? notes : kept.join('\n').trim();
}

/** What a fact of a new person adds: its filled fields and events. */
function factsOf(p: Person): number {
    const fields: (keyof Person)[] = ['birthDate', 'birthPlace', 'deathDate', 'deathPlace', 'deathCause'];
    return fields.filter(f => str(p[f])).length + (p.events?.length ?? 0);
}

/**
 * A person's events here paired with theirs in the research's version: by id first — but an event read
 * from a GEDCOM gets a new id at every reading (the file has none of its own), so then by what it says
 * (type, label, date, place, value, house), by type, label and date, and by type alone where one each is
 * left. Unpaired: gone here, added there.
 */
export function pairEvents(here: readonly LifeEvent[], there: readonly LifeEvent[]): Map<LifeEvent, LifeEvent> {
    const out = new Map<LifeEvent, LifeEvent>();
    const left = new Set(there);
    const take = (key: (e: LifeEvent) => string): void => {
        // All paired already (an event nobody changed pairs by its id): no key of the rest is made (a tree of thousands).
        if (!left.size || out.size === here.length) return;
        const byKey = new Map<string, LifeEvent[]>();
        for (const t of left) {
            const k = key(t);
            byKey.set(k, [...(byKey.get(k) ?? []), t]);
        }
        for (const h of here) {
            if (out.has(h)) continue;
            const t = byKey.get(key(h))?.find(x => left.has(x));
            if (!t) continue;
            out.set(h, t);
            left.delete(t);
        }
    };
    // A custom event named only "Census" is the census the tree stores it as (data v20): the same kind.
    const kind = (e: LifeEvent): string[] => isLegacyCensus(e) ? ['census', ''] : [e.type, str(e.customLabel)];
    take(e => `id\u0000${e.id}`);
    take(e => [...kind(e), e.date, e.place, e.note, e.address].map(str).join('\u0000'));
    take(e => [...kind(e), e.date].map(str).join('\u0000'));
    if (!left.size || out.size === here.length) return out;
    // One of a type left on each side: the same event, its values changed.
    const restHere = here.filter(h => !out.has(h));
    for (const h of restHere) {
        const same = (e: LifeEvent): boolean => kind(e).join('\u0000') === kind(h).join('\u0000');
        const theirs = [...left].filter(same);
        if (theirs.length === 1 && restHere.filter(same).length === 1) {
            out.set(h, theirs[0]);
            left.delete(theirs[0]);
        }
    }
    return out;
}

/**
 * Values the research's version (`there`) would put over the tree here:
 * every value here that changes or goes, one row each (a value only there
 * is counted as added, not listed). Matched by id — `there` stabilized to
 * this tree's ids. `parents`: also a row where a parent here is no longer
 * one there though the person stays (a parent gone there has a row of
 * their own); only the dialog asks for it, what loads quietly does not
 * depend on it. Pure.
 */
export function diffValues(here: StromData, there: StromData, opts: { parents?: boolean } = {}): ValueDiff {
    const rows: ValueChange[] = [];
    const filled: ValueChange[] = [];
    let addedFacts = 0;
    const hp = here.persons as Record<string, Person>;
    const tp = there.persons as Record<string, Person>;
    const hs = (here.sources ?? {}) as Record<string, Source>;
    const ts = (there.sources ?? {}) as Record<string, Source>;
    const people = Object.values(hp).filter(p => !p.isPlaceholder).sort((a, b) => fullName(a).localeCompare(fullName(b)));
    const named = (p: Person | undefined): boolean => !!p && !p.isPlaceholder;
    const namesOf = (ids: readonly PersonId[], persons: Record<string, Person>): string =>
        ids.map(id => persons[id]).filter(named).map(fullName).join(', ');
    const field = (p: Person, f: ValueField, a: string, b: string, extra: Partial<ValueChange> = {}): void => {
        if (a === b) return;
        const row: ValueChange = { personId: p.id, name: fullName(p), field: f, here: a, there: b, ...extra };
        // A married surname coming into an empty field changes the name the
        // card shows (emptied in the app, the research still has it): said
        // as a row ("– → Nováková"), not counted among the added facts. The
        // surname the person goes by likewise ("– → birth").
        if (!a && f !== 'marriedSurname' && f !== 'primaryName') {
            addedFacts++;
            filled.push(row);
            return;
        }
        rows.push(row);
    };
    for (const h of people) {
        const t = tp[h.id];
        if (!t) {
            rows.push({ personId: h.id, name: fullName(h), field: 'person', here: fullName(h), there: '' });
            continue;
        }
        // A person the same apart from a page of a record cited (kept on the record): its citation row still.
        if (sameStable(h, t) && ![...personSourceIds(h), ...(h.events ?? []).flatMap(e => e.sourceIds ?? [])]
            .some(id => pageMoved(id, hs, ts))) continue;
        const open = openConflictFacts(t);
        if (opts.parents && h.parentIds.some(id => named(hp[id]) && named(tp[id]) && !t.parentIds.includes(id))) {
            rows.push({ personId: h.id, name: fullName(h), field: 'parents', here: namesOf(h.parentIds, hp), there: namesOf(t.parentIds, tp) });
        }
        field(h, 'name', fullName(h) === '?' ? '' : titledName(h), fullName(t) === '?' ? '' : titledName(t),
            open.has('NAME') || open.has('NPFX') || open.has('NSFX') ? { conflict: true } : {});
        field(h, 'marriedSurname', str(h.marriedSurname), str(t.marriedSurname), open.has('NAME') ? { conflict: true } : {});
        // Which surname the person goes by ('birth' / 'married', '' = no choice; only with a married surname).
        field(h, 'primaryName', primaryOf(h), primaryOf(t), open.has('NAME') ? { conflict: true } : {});
        if (h.gender !== t.gender && h.gender && t.gender) rows.push({ personId: h.id, name: fullName(h), field: 'gender', here: h.gender, there: t.gender, ...(open.has('SEX') ? { conflict: true } : {}) });
        const birth = open.has('BIRT') ? { conflict: true } : {};
        const death = open.has('DEAT') ? { conflict: true } : {};
        field(h, 'birthDate', str(h.birthDate), str(t.birthDate), { date: true, ...birth });
        field(h, 'birthPlace', str(h.birthPlace), str(t.birthPlace), birth);
        field(h, 'deathDate', str(h.deathDate), str(t.deathDate), { date: true, ...death });
        field(h, 'deathPlace', str(h.deathPlace), str(t.deathPlace), death);
        field(h, 'deathCause', str(h.deathCause), str(t.deathCause), death);
        // (A note line an earlier import made of the age at the birth the research has as such is no change.)
        if (h.birthAge || withoutMadeUpBirthAge(str(h.notes), str(t.birthAge)) !== str(t.notes)) field(h, 'notes', str(h.notes), str(t.notes));
        // Events paired (by id, else by what they say): their date, place, value; one here only goes.
        const paired = pairEvents(h.events ?? [], t.events ?? []);
        for (const e of h.events ?? []) {
            const o = paired.get(e);
            const ev = { of: e.type, ...(open.has(EVENT_TAG[e.type] ?? '') ? { conflict: true } : {}) };
            if (!o) {
                rows.push({ personId: h.id, name: fullName(h), field: 'event', here: str(e.note) || str(e.date) || str(e.place) || e.type, there: '', ...ev,
                    ...(!str(e.note) && str(e.date) ? { date: true } : {}) });
                continue;
            }
            field(h, 'eventDate', str(e.date), str(o.date), { date: true, ...ev });
            field(h, 'eventPlace', str(e.place), str(o.place), ev);
            field(h, 'eventValue', str(e.note), str(o.note), ev);
            // Its citations: a source cited here and not there goes.
            const gone = citedOnlyIn(e.sourceIds ?? [], hs, o.sourceIds ?? [], ts);
            if (gone.length) rows.push({ personId: h.id, name: fullName(h), field: 'citation', of: e.type, here: sourceTitles(gone, hs), there: sourceTitles(o.sourceIds ?? [], ts) });
        }
        const pairedThere = new Set(paired.values());
        addedFacts += (t.events ?? []).filter(e => !pairedThere.has(e)).length;
        // Citations of the person, the birth, the death: what is cited here and not there.
        for (const [key, of] of [['sourceIds', 'person'], ['birthSourceIds', 'birth'], ['deathSourceIds', 'death']] as const) {
            const a = h[key] ?? [];
            const b = t[key] ?? [];
            const gone = citedOnlyIn(a, hs, b, ts);
            if (gone.length) rows.push({ personId: h.id, name: fullName(h), field: 'citation', of, here: sourceTitles(gone, hs), there: sourceTitles(b, ts) });
            addedFacts += citedOnlyIn(b, ts, a, hs, false).length;
        }
    }
    // Couples: the wedding's date and place.
    const hu = here.partnerships as Record<string, Partnership>;
    const tu = there.partnerships as Record<string, Partnership>;
    for (const u of Object.values(hu)) {
        const o = tu[u.id];
        const a = hp[u.person1Id];
        const b = hp[u.person2Id];
        if (!o || !a) continue;
        const who = { ...a, firstName: [fullName(a), b && !b.isPlaceholder ? fullName(b) : ''].filter(Boolean).join(' & '), lastName: '' } as Person;
        field(who, 'marriageDate', str(u.startDate), str(o.startDate), { date: true });
        field(who, 'marriagePlace', str(u.startPlace), str(o.startPlace));
    }
    const added = Object.values(tp).filter(p => !p.isPlaceholder && !hp[p.id]);
    addedFacts += added.reduce((n, p) => n + factsOf(p), 0);
    // Sources the research's version only adds an image or a folio to: counted, one sentence each.
    const numbersAdded = { image: 0, folio: 0 };
    for (const [id, a] of Object.entries(hs)) {
        const b = ts[id];
        const more = b && sourcePlaceDiffers(a, b) ? placeNumberAdded(a, b) : null;
        if (more?.image) numbersAdded.image++;
        if (more?.folio) numbersAdded.folio++;
    }
    return { rows, addedPersons: added.length, addedFacts, filled, numbersAdded };
}

/** A source's own text the research's version would put another one over (or take away). */
export type SourceValueField = 'title' | 'repository' | 'place' | 'url' | 'recordDate' | 'transcript' | 'note' | 'source';

/** One such text; `field` 'source': the whole source, cited by nobody here, is not in the research's version. */
export interface SourceValueChange {
    sourceId: string;
    /** The source's title here. */
    title: string;
    field: SourceValueField;
    here: string;
    there: string;
}

const SOURCE_VALUE_FIELDS = ['title', 'repository', 'url', 'recordDate', 'transcript', 'note'] as const;

/**
 * The sources' own texts here that loading the research's version (`there`,
 * stabilized to this tree's ids) replaces or removes — a note edited here is
 * the source's change, never one of the citations (those are diffValues'
 * rows, with the place of an entry cited). For the dialog only: what loads
 * quietly does not depend on it. A source without the research's number is read under another id when
 * its text changed: then the one entry there citing the same. Pure.
 */
export function diffSourceValues(here: StromData, there: StromData): SourceValueChange[] {
    const hs = (here.sources ?? {}) as Record<string, Source>;
    const ts = (there.sources ?? {}) as Record<string, Source>;
    const rows: SourceValueChange[] = [];
    /** The entries only there, by what a citation of them cites; null: more than one says the same. */
    const onlyThere = new Map<string, Source | null>();
    for (const [id, t] of Object.entries(ts)) {
        if (!t || hs[id]) continue;
        const key = citedKey(id, ts);
        onlyThere.set(key, onlyThere.has(key) ? null : t);
    }
    const cited = new Set<string>();
    for (const p of Object.values(here.persons)) for (const id of personCites(p)) cited.add(id);
    for (const u of Object.values(here.partnerships)) for (const id of coupleCites(u)) cited.add(id);
    const sources = Object.values(hs).filter(Boolean).sort((a, b) => str(a.title).localeCompare(str(b.title)));
    for (const h of sources) {
        const title = str(h.title) || str(h.refn) || h.id;
        const key = citedKey(h.id, hs);
        const t = ts[h.id] ?? onlyThere.get(key);
        if (!t) {
            // One cited has its row at each citation; two entries the same there: nothing said to go.
            if (!cited.has(h.id) && !onlyThere.has(key)) rows.push({ sourceId: h.id, title, field: 'source', here: title, there: '' });
            continue;
        }
        for (const field of SOURCE_VALUE_FIELDS) {
            const [a, b] = [str(h[field]), str(t[field])];
            if (a && a !== b) rows.push({ sourceId: h.id, title, field, here: a, there: b });
        }
        const place = sourcePlaceKey(h).trim();
        if (place && !cited.has(h.id) && sourcePlaceDiffers(h, t) && !placeNumberAdded(h, t)) {
            rows.push({ sourceId: h.id, title, field: 'place', here: place, there: sourcePlaceKey(t).trim() });
        }
    }
    return rows;
}
