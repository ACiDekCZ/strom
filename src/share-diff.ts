/**
 * Change packets: a small JSON diff of a tree against a shared baseline, so a
 * collaborator can send back only what changed (kilobytes) instead of the whole
 * file. Pure — no DOM, no storage. The recipient reconstructs the full "incoming"
 * tree (baseline + packet) and feeds it to the unchanged merge engine.
 *
 * added/changed carry WHOLE objects; removed carries only ids. Photos and
 * attachments ride along inside the objects, which is fine because typically
 * only a few people change. Each changed object also travels in its BASELINE
 * form (`changedBase`), so the recipient can tell what the sender actually
 * edited from what merely was never shared: the baseline is a privacy- and
 * content-filtered copy (no citations, maybe no photos), and a whole-object
 * replace would wipe exactly those fields — plus every local edit made since.
 * The Accept path therefore applies per field, three-way (baseline × packet ×
 * current); see applyPacketOntoData.
 *
 * Tree-level registries travel too (v2): a relative who geocodes a place or
 * groups two surname spellings has curated real data that must not be lost on
 * the send-back path. Places are a plain key→value map (diffed by key, mirroring
 * how persons are added/changed/removed); surname groups are unioned on apply
 * via addSurnameGroup, which keeps transitivity. Focus fields and the data
 * version are deliberately NOT carried — the recipient's merge starts fresh and
 * re-stamps the version, exactly as executeMerge/migrateData do. If you add a
 * new StromData registry, decide here whether it belongs in the packet.
 *
 * The houses (what was said about them), the lineages' corrections and the
 * lists of people travel too (spec 166 C3), as optional fields without a new
 * format version: an older recipient ignores fields it does not know, a
 * packet carrying nothing else it reads as empty. Houses and lists apply per
 * field like persons (three-way), the lineages' corrections as set additions
 * and removals.
 */

import { mediaCounter, moveLegacyAttachments, pruneMedia } from './media.js';
import { StromData, Person, Partnership, Source, Attachment, PlaceGeo, PersonId, PartnershipId, HouseId, HouseUserData, LineageOverrides, PersonList } from './types.js';
import { STROM_DATA_VERSION } from './version.js';
import { addSurnameGroup } from './surnames.js';
import { PRIVACY_ORDER, livingPersonIds, protectedHouseIds, type PrivacyMode } from './privacy.js';
import { peopleListsOf } from './list-kinds.js';
import { collectHouses, houseNamedTitle, houseOfId, houseTitle, type TreeHouse } from './houses.js';
import { protectForOutput } from './output-privacy.js';
import { withPinnedRulesKept } from './lists-out.js';
import { keepNamedTexts, keepUntouchedTexts, restorePlaces, restoreSharedTexts, restoreTexts, sharedAs, type Protections } from './living-texts.js';
import { placeSpots, shownHouse } from './living-places.js';
import { SharedBack, type Sent, type SharedAs, type Untaken } from './shared-place-keys.js';
import { shownName, shownNameOrEmpty } from './person-name.js';
import { sameImageSync, sameWithImages } from './image-equal.js';
import { PERSON_FIELDS, changedSinceShare, fieldText, resolveShareField, treeBacks } from './merge/plan-rules.js';
import { mergeNoteText } from './merge/notes.js';
import { isShrunkCopy } from './photo.js';
import { withOutputImages } from './output-research-images.js';
import type { HeldBackEntry } from './types.js';
import { getCurrentLanguage, strings } from './strings.js';

export interface EntityChanges<T> {
    added: T[];
    changed: T[];
    removedIds: string[];
    /**
     * The baseline version of every object in `changed` (same ids). Optional:
     * packets from older apps lack it, and the recipient then falls back to its
     * own stored baseline or a conservative, never-deleting apply.
     */
    changedBase?: T[];
}

/** Keyed map changes (places): whole entries to set, plus keys to remove. */
export interface KeyedChanges<T> {
    changed: Record<string, T>;
    removedKeys: string[];
}

export interface ChangePacket {
    kind: 'strom-changes';
    /** 1 = original (persons/partnerships/sources only); 2 = adds places + surnameVariants; 3 = adds media (data v24). */
    formatVersion: 1 | 2 | 3;
    baseExportId: string;
    senderName?: string;
    senderMessage?: string;
    treeName?: string;
    persons: EntityChanges<Person>;
    partnerships: EntityChanges<Partnership>;
    sources: EntityChanges<Source>;
    /** The tree's files (data v24, StromData.media); an older packet carries them on its persons (`attachments`). */
    media?: EntityChanges<Attachment>;
    /** Place coordinates the sender added/changed/removed since the baseline. */
    places?: KeyedChanges<PlaceGeo>;
    /** Surname-equivalence groups the sender added since the baseline (unioned on apply). */
    surnameVariants?: string[][];
    /** What was said about houses (StromData.houses), each entry with its house's id as `id`. */
    houses?: EntityChanges<HouseEntry>;
    /** The lineages' corrections the sender added or took back (StromData.lineageOverrides). */
    lineageOverrides?: LineageChanges;
    /** The lists of people (StromData.personLists). */
    personLists?: EntityChanges<PersonList>;
    /**
     * Living people of the share the sender changed but the packet does not
     * carry, the share having protected them (1210 C8), and its protected
     * houses likewise (spec 179 K5.2): only which details (PREVIEW_FIELD_KEYS,
     * HOUSE_FIELD_KEYS, 'fieldOther'), never their values. The recipient's
     * preview lists them as not taken over. An older app ignores it (a house's
     * id names none of its people, so an app of 3.38 betas drops its row).
     */
    heldBack?: HeldBackChange[];
    /**
     * The owner's change file's number among those sent to one share (spec
     * 179 K3.1; 1, 2, …): it brings the share from the state after file
     * `seq - 1` (0: the share itself) to the next. The relative keeps the
     * number with the baseline it saves after Accept; a file already taken
     * is not applied again. An older app ignores it and applies the file
     * against its baseline as before.
     */
    seq?: number;
    /** A reply's change file (spec 179 K3.1): the owner's change file its baseline is the state after; absent: the share itself. */
    baseSeq?: number;
    /** ISO time the share the file follows was made (an owner's change file): "belongs to another share" names it. */
    baseSharedAt?: string;
}

/** A protected living person or house changed at the sender: which of their details did not go (1210 C8, spec 179 K5.2). */
export interface HeldBackChange {
    /** A person's id, or a house's (`kind: 'house'`). */
    id: string;
    /** Missing: a person (packets of 3.38 betas). */
    kind?: 'person' | 'house';
    /** A house's town and number as the protected data has them (never its name after the farm). */
    name?: string;
    /** Keys into strings.labels, plus 'fieldOther'. */
    fields: string[];
}

/** A house's entry as the packet carries it: its id beside what was said about it. */
export type HouseEntry = HouseUserData & { id: string };

/** Additions and removals of a lineage correction's people, by kind. */
export type LineageChanges = Partial<Record<LineageKind, { added: string[]; removed: string[] }>> & {
    /** Names given to lineages by hand: set (person → name) and taken back (spec 207). */
    names?: { set: Record<string, string>; removed: string[] };
};

type LineageKind = 'founders' | 'notCarriers';
const LINEAGE_KINDS: readonly LineageKind[] = ['founders', 'notCarriers'];

/** How many corrections a packet's lineage part changes. */
const lineageChangeCount = (c: LineageChanges | undefined): number => !c ? 0
    : LINEAGE_KINDS.reduce((n, k) => n + (c[k]?.added.length ?? 0) + (c[k]?.removed.length ?? 0), 0)
        + Object.keys(c.names?.set ?? {}).length + (c.names?.removed.length ?? 0);

export interface ChangePacketMeta {
    baseExportId: string;
    senderName?: string;
    senderMessage?: string;
    treeName?: string;
    seq?: number;
    baseSeq?: number;
    baseSharedAt?: string;
}

/**
 * Deterministic JSON with recursively sorted keys — for deep-equality checks.
 * A key holding `undefined` is left out, as JSON leaves it: a baseline read
 * back from its JSON equals the tree it was written from (spec 179 K3.1).
 */
function stableStringify(value: unknown): string {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).filter(k => obj[k] !== undefined).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

/**
 * Keys a record holds for this tree alone, never a change to share: the time
 * of a person's last change (spec 136 D4) is written by every edit here and
 * there, each tree its own; a source's marks of images held in the research
 * (B094) mean nothing in a tree without it.
 */
const LOCAL_KEYS = new Set(['changedAt', 'imageHeld', 'heldClips']);

/** A record without its LOCAL_KEYS (the same object when it has none). */
function withoutLocalKeys<T>(obj: T): T {
    if (!obj || typeof obj !== 'object' || !Object.keys(obj).some(k => LOCAL_KEYS.has(k))) return obj;
    const out = { ...obj } as Record<string, unknown>;
    for (const k of LOCAL_KEYS) delete out[k];
    return out as T;
}

function diffCollection<T extends { id: string }>(
    base: Record<string, T>, current: Record<string, T>
): EntityChanges<T> {
    const added: T[] = [], changed: T[] = [], changedBase: T[] = [], removedIds: string[] = [];
    for (const id of Object.keys(current)) {
        if (!(id in base)) added.push(current[id]);
        else if (stableStringify(withoutLocalKeys(current[id])) !== stableStringify(withoutLocalKeys(base[id]))) {
            changed.push(current[id]);
            changedBase.push(base[id]);
        }
    }
    for (const id of Object.keys(base)) {
        if (!(id in current)) removedIds.push(id);
    }
    return { added, changed, removedIds, ...(changed.length > 0 ? { changedBase } : {}) };
}

/** Diff a plain key→value map (places): whole entries to set, plus keys removed. */
function diffKeyed<T>(base: Record<string, T>, current: Record<string, T>): KeyedChanges<T> {
    const changed: Record<string, T> = {};
    const removedKeys: string[] = [];
    for (const key of Object.keys(current)) {
        if (!(key in base) || stableStringify(current[key]) !== stableStringify(base[key])) {
            changed[key] = current[key];
        }
    }
    for (const key of Object.keys(base)) {
        if (!(key in current)) removedKeys.push(key);
    }
    return { changed, removedKeys };
}

/** The houses' entries keyed by their house, each with its id. */
function houseEntries(houses: StromData['houses']): Record<string, HouseEntry> {
    const out: Record<string, HouseEntry> = {};
    for (const [id, entry] of Object.entries(houses ?? {})) out[id] = { ...entry, id };
    return out;
}

/** The lists of people keyed by their id. */
function listsById(lists: PersonList[] | undefined): Record<string, PersonList> {
    const out: Record<string, PersonList> = {};
    for (const list of lists ?? []) out[list.id] = list;
    return out;
}

/** The lineages' corrections the sender added or took back. */
function diffLineage(base: LineageOverrides | undefined, current: LineageOverrides | undefined): LineageChanges {
    const out: LineageChanges = {};
    for (const kind of LINEAGE_KINDS) {
        const b = new Set(base?.[kind] ?? []);
        const c = new Set(current?.[kind] ?? []);
        const added = [...c].filter(id => !b.has(id));
        const removed = [...b].filter(id => !c.has(id));
        if (added.length || removed.length) out[kind] = { added, removed };
    }
    const was = base?.names ?? {};
    const now = current?.names ?? {};
    const set = Object.fromEntries(Object.entries(now).filter(([id, name]) => was[id] !== name));
    const gone = Object.keys(was).filter(id => !(id in now));
    if (Object.keys(set).length || gone.length) out.names = { set, removed: gone };
    return out;
}

/** A lineage's corrections with the packet's applied (set operations: a correction made here as well stays once). */
function applyLineage(current: LineageOverrides | undefined, changes: LineageChanges): LineageOverrides | undefined {
    const out: LineageOverrides = {};
    for (const kind of LINEAGE_KINDS) {
        const ids = new Set(current?.[kind] ?? []);
        for (const id of changes[kind]?.removed ?? []) ids.delete(id);
        for (const id of changes[kind]?.added ?? []) ids.add(id);
        if (ids.size) out[kind] = [...ids];
    }
    const names = { ...current?.names };
    for (const id of changes.names?.removed ?? []) delete names[id];
    Object.assign(names, changes.names?.set ?? {});
    if (Object.keys(names).length) out.names = names;
    return Object.keys(out).length ? out : undefined;
}

const emptyChanges = (c: EntityChanges<unknown> | undefined): boolean =>
    !c || (c.added.length === 0 && c.changed.length === 0 && c.removedIds.length === 0);

/** The houses back as StromData keeps them (without the entries' ids); undefined when none. */
function housesOf(entries: Record<string, HouseEntry>): StromData['houses'] {
    const out: Record<string, HouseUserData> = {};
    for (const [key, { id: _id, ...entry }] of Object.entries(entries)) if (Object.keys(entry).length) out[key] = entry;
    return Object.keys(out).length ? out as Record<HouseId, HouseUserData> : undefined;
}

/** The lists in the current order, the new ones after them in the packet's order; undefined when none. */
function listsOf(order: PersonList[] | undefined, byId: Record<string, PersonList>, added: PersonList[]): PersonList[] | undefined {
    const out: PersonList[] = [];
    const seen = new Set<string>();
    for (const list of [...(order ?? []), ...added]) {
        const now = byId[list.id];
        if (!now || seen.has(list.id)) continue;
        out.push(now);
        seen.add(list.id);
    }
    for (const [id, list] of Object.entries(byId)) if (!seen.has(id)) out.push(list);
    return out.length ? out : undefined;
}

/** Order-independent signature of a surname group (for comparing groups). */
function surnameGroupSig(group: string[]): string {
    return [...group].map(n => n.trim().toLowerCase()).sort().join('|');
}

/** Groups in `current` that the baseline did not have (an extended group counts). */
function diffSurnameVariants(base: string[][], current: string[][]): string[][] {
    const baseSigs = new Set(base.map(surnameGroupSig));
    return current.filter(g => g.length >= 2 && !baseSigs.has(surnameGroupSig(g)));
}

/** Build a change packet describing how `current` differs from `base`. */
export function buildChangePacket(base: StromData, current: StromData, meta: ChangePacketMeta): ChangePacket {
    const places = diffKeyed(base.places ?? {}, current.places ?? {});
    const surnameVariants = diffSurnameVariants(base.surnameVariants ?? [], current.surnameVariants ?? []);
    // Only stamp v2 (and carry the registries) when there is something to carry,
    // so a plain person-only packet stays v1 and still applies in older apps.
    const hasRegistryChanges =
        Object.keys(places.changed).length > 0 || places.removedKeys.length > 0 || surnameVariants.length > 0;
    const media = diffCollection(base.media ?? {}, current.media ?? {});
    const hasMedia = media.added.length > 0 || media.changed.length > 0 || media.removedIds.length > 0;
    const houses = diffCollection(houseEntries(base.houses), houseEntries(current.houses));
    const lineage = diffLineage(base.lineageOverrides, current.lineageOverrides);
    const personLists = diffCollection(
        // Lists of houses and files do not go to others (spec 191 P3).
        listsById(peopleListsOf(base.personLists)), listsById(peopleListsOf(current.personLists)));
    return {
        kind: 'strom-changes',
        formatVersion: hasMedia ? 3 : hasRegistryChanges ? 2 : 1,
        baseExportId: meta.baseExportId,
        ...(meta.senderName ? { senderName: meta.senderName } : {}),
        ...(meta.senderMessage ? { senderMessage: meta.senderMessage } : {}),
        ...(meta.treeName ? { treeName: meta.treeName } : {}),
        ...(meta.seq ? { seq: meta.seq } : {}),
        ...(meta.baseSeq ? { baseSeq: meta.baseSeq } : {}),
        ...(meta.baseSharedAt ? { baseSharedAt: meta.baseSharedAt } : {}),
        persons: diffCollection(base.persons as Record<string, Person>, current.persons as Record<string, Person>),
        partnerships: diffCollection(base.partnerships as Record<string, Partnership>, current.partnerships as Record<string, Partnership>),
        sources: diffCollection(withOutputImages(base).sources ?? {}, withOutputImages(current).sources ?? {}),
        ...(hasMedia ? { media } : {}),
        ...(hasRegistryChanges ? { places, surnameVariants } : {}),
        ...(emptyChanges(houses) ? {} : { houses }),
        ...(Object.keys(lineage).length ? { lineageOverrides: lineage } : {}),
        ...(emptyChanges(personLists) ? {} : { personLists }),
    };
}

/**
 * The change packet as it leaves the tree (spec 151 §3, B5; spec 166 C3): both
 * sides of the diff through the protection of the first file of Share (the
 * 'sharePacket' row of OUTPUT_STEPS) under the original share's mode, so a
 * living person changed here goes in the shape the share gave them, the
 * details of the living added here stay home, the research's texts name them
 * no more than the file did and its workshop stays home; the deceased go
 * whole, sources included. Under full data too: a house's location hidden by
 * hand and the research's workshop never go to someone else.
 */
export function buildProtectedChangePacket(
    base: StromData, current: StromData, mode: PrivacyMode, meta: ChangePacketMeta,
    currentYear: number = new Date().getFullYear(),
    opts: { addedWhole?: boolean } = {},
): ChangePacket {
    // People a relative added since the share go back whole (spec 179 K1.2): the share never protected them.
    // The owner's change file (addedWhole: false) protects them like the share did (S11).
    const keepFull = opts.addedWhole === false ? new Set<PersonId>() : addedPersonIds(base, current);
    const protect = (data: StromData, opts: { keepFull?: ReadonlySet<PersonId> } = {}): StromData =>
        protectForOutput(data, mode, 'sharePacket', { year: currentYear, ...opts });
    const pb = protect(base), pc = protect(current, keepFull.size ? { keepFull } : {});
    // A text the sender did not touch is no change, whoever it now names (B078).
    if (mode !== 'full') keepUntouchedTexts(base, current, pb, pc);
    const packet = buildChangePacket(pb, pc, meta);
    const heldBack = mode === 'full' ? heldBackHouses(base, current, pb, pc) : [
        ...heldBackChanges(base, current, pb, pc, currentYear),
        ...heldBackHouses(base, current, pb, pc),
    ];
    if (heldBack.length) packet.heldBack = heldBack;
    return packet;
}

/**
 * The protected houses a whole file sent back loses (spec 179 K5.2): what
 * the packet's `heldBack` would name of them, the share's baseline `base`
 * against `current` through the share's protection `mode`. The file carries
 * them as its envelope's `heldBack` (which details only, never their values),
 * so the owner's merge lists them under Not taken over.
 */
export function heldBackHousesOfReply(base: StromData, current: StromData, mode: PrivacyMode, currentYear: number = new Date().getFullYear()): HeldBackChange[] {
    const protect = (data: StromData): StromData => protectForOutput(data, mode, 'sharePacket', { year: currentYear });
    return heldBackHouses(base, current, protect(base), protect(current));
}

/**
 * The people of `current` the share `base` never had (spec 179 K1.2): added
 * by its recipient, they go whole in what goes back (ProtectOptions.keepFull).
 */
export function addedPersonIds(base: Pick<StromData, 'persons'>, current: Pick<StromData, 'persons'>): Set<PersonId> {
    const out = new Set<PersonId>();
    for (const id of Object.keys(current.persons) as PersonId[]) if (!base.persons[id]) out.add(id);
    return out;
}

/** What is said about a house, by detail: its name, its location, the rest (joins, the hand's marks). */
const HOUSE_FIELD_KEYS: Readonly<Record<string, string>> = { name: 'houseName', location: 'location' };

/** Which details of a house differ (keys of strings.labels, 'fieldOther' for the rest). */
export function changedHouseKeys(before: HouseUserData | undefined, after: HouseUserData | undefined): string[] {
    const b = (before ?? {}) as Record<string, unknown>, a = (after ?? {}) as Record<string, unknown>;
    const out = new Set<string>();
    for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
        if (key === 'id' || same(b[key], a[key])) continue;
        out.add(HOUSE_FIELD_KEYS[key] ?? 'fieldOther');
    }
    return ['houseName', 'location', 'fieldOther'].filter(k => out.has(k));
}

/** A house's town and number as `data` has it ("Bělokamen čp. 16"), its name after the farm when `named`; null when it has no facts there. */
function houseShownName(houses: readonly TreeHouse[], id: string, named: boolean): string | null {
    const h = houseOfId(houses, id);
    return h ? (named ? houseNamedTitle(h) : houseTitle(h)) : null;
}

/**
 * The houses of the share changed here whose changes the protected packet
 * loses (spec 179 K5.2): a name the protection takes, a location hidden by
 * hand. Which details only; the house's town and number from the protected
 * data, never its name.
 */
function heldBackHouses(base: StromData, current: StromData, pb: StromData, pc: StromData): HeldBackChange[] {
    const out: HeldBackChange[] = [];
    let houses: TreeHouse[] | null = null;
    let own: TreeHouse[] | null = null;
    // The copy may name the house (so its id) otherwise: a living person's name in its address (B078).
    const idIn = (copy: StromData, id: HouseId): HouseId => {
        const h = houseOfId(own ??= collectHouses(current), id);
        return h ? shownHouse(copy, h).id : id;
    };
    for (const id of new Set([...Object.keys(base.houses ?? {}), ...Object.keys(current.houses ?? {})])) {
        const raw = changedHouseKeys(base.houses?.[id], current.houses?.[id]);
        if (!raw.length) continue;
        const carried = new Set(changedHouseKeys(pb.houses?.[idIn(pb, id)], pc.houses?.[idIn(pc, id)]));
        const fields = raw.filter(f => !carried.has(f));
        if (!fields.length) continue;
        const name = houseShownName(houses ??= collectHouses(pc), idIn(pc, id), false);
        out.push({ id, kind: 'house', ...(name ? { name } : {}), fields });
    }
    return out;
}

/**
 * The details of the tree's houses a reply may not write (spec 179 K5.2):
 * those the share did not carry for a house the tree protects — a name the
 * protection took (the baseline has none, the tree has one), a location
 * hidden by hand — when the reply's differ from the share's. `reply`: the
 * reply's houses (a whole file's, or a packet's entries).
 */
export function heldHouseFields(
    tree: StromData, base: Pick<StromData, 'houses'> | null | undefined, reply: StromData['houses'] | Record<string, HouseUserData>,
    currentYear: number = new Date().getFullYear(),
): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    const ids = Object.keys(reply ?? {}).filter(id => tree.houses?.[id]);
    if (!ids.length) return out;
    let protectedIds: Set<string> | null = null;
    for (const id of ids) {
        const mine = tree.houses![id], theirs = (reply as Record<string, HouseUserData>)[id], was = base?.houses?.[id];
        const fields = new Set<string>();
        if (mine.name && !was?.name && !same(theirs.name, was?.name)
            && (protectedIds ??= protectedHouseIds(tree, currentYear)).has(id)) fields.add('houseName');
        if (mine.location && mine.hideLocation && !was?.location && !same(theirs.location, was?.location)) fields.add('location');
        if (fields.size) out.set(id, fields);
    }
    return out;
}

/**
 * What a whole returned file changed of the tree's places and houses since
 * the share and a merge does not take, as the tree has its own word there
 * (mergeIncomingHouses, the union of places): told, never written. A place or
 * a house the file does not name at all is not a change.
 */
export function keptPlacesAndHouses(tree: StromData, base: StromData, reply: StromData): Extract<HeldBackEntry, { own?: true }>[] {
    const out: Extract<HeldBackEntry, { own?: true }>[] = [];
    for (const [id, theirs] of Object.entries(reply.places ?? {})) {
        const mine = tree.places?.[id];
        if (mine && !same(theirs, mine) && !same(theirs, base.places?.[id])) out.push({ kind: 'place', id, fields: ['location'], own: true });
    }
    for (const [id, theirs] of Object.entries(reply.houses ?? {}) as [HouseId, HouseUserData][]) {
        const mine = tree.houses?.[id], was = base.houses?.[id];
        if (!mine) continue;
        const fields = (['name', 'location', 'portrait'] as const)
            .filter(k => mine[k] && !same(theirs[k], mine[k]) && !same(theirs[k], was?.[k]));
        if (fields.length) out.push({ kind: 'house', id, fields: fields.map(k => HOUSE_FIELD_KEYS[k] ?? 'fieldOther'), own: true });
    }
    return out;
}

/** The reply's houses without the details the tree does not take (heldHouseFields): a new object, `houses` untouched. */
function withoutHeldHouseFields<T extends HouseUserData>(houses: Record<string, T>, held: ReadonlyMap<string, ReadonlySet<string>>, base: Record<string, HouseUserData> | undefined): Record<string, T> {
    if (!held.size) return houses;
    const out: Record<string, T> = { ...houses };
    for (const [id, fields] of held) {
        const entry = out[id];
        if (!entry) continue;
        const copy = { ...entry } as Record<string, unknown>;
        for (const [prop, key] of Object.entries(HOUSE_FIELD_KEYS)) {
            if (!fields.has(key)) continue;
            const was = (base?.[id] as Record<string, unknown> | undefined)?.[prop];
            if (was === undefined) delete copy[prop]; else copy[prop] = was;
        }
        out[id] = copy as T;
    }
    return out;
}

/**
 * The tree's houses whose details from a packet the tree does not take (spec
 * 179 K5.2): those the sender listed as held back, and those of a protected
 * house the share did not carry (heldHouseFields against the baseline, or the
 * packet's own baseline versions).
 */
function packetHeldHouses(current: StromData, packet: ChangePacket, base?: StromData | null): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    for (const h of packetHeldBack(packet)) {
        // A house the tree says nothing of yet too: its name stays out all the same, and that is told.
        if (h.kind !== 'house') continue;
        const fields = h.fields.filter(f => f === 'houseName' || f === 'location');
        if (fields.length) out.set(h.id, new Set(fields));
    }
    const c = packet.houses;
    if (!c || !current.houses) return out;
    const theirs: Record<string, HouseUserData> = {};
    for (const e of [...c.added, ...c.changed]) theirs[e.id] = e;
    const was = base?.houses ? base : { houses: housesOf(Object.fromEntries((c.changedBase ?? []).map(e => [e.id, e] as const))) };
    for (const [id, fields] of heldHouseFields(current, was, theirs)) {
        const set = out.get(id) ?? new Set<string>();
        for (const f of fields) set.add(f);
        out.set(id, set);
    }
    return out;
}

/** A packet's house changes with the held details as the baseline had them (no change for the three-way apply). */
function heldOutOfHouseChanges(c: EntityChanges<HouseEntry>, held: ReadonlyMap<string, ReadonlySet<string>>, base: Record<string, HouseEntry> | undefined): EntityChanges<HouseEntry> {
    const was: Record<string, HouseEntry> = { ...Object.fromEntries((c.changedBase ?? []).map(e => [e.id, e] as const)), ...(base ?? {}) };
    const fix = (list: HouseEntry[]): HouseEntry[] => Object.values(withoutHeldHouseFields(Object.fromEntries(list.map(e => [e.id, e] as const)), held, was));
    return { ...c, added: fix(c.added), changed: fix(c.changed) };
}

/**
 * A packet's changed houses whose location the sender hid by hand and so did
 * not send (the protection leaves it out, HouseUserData.hideLocation): the
 * location as the baseline had it, so the three-way apply sees no change to
 * it. Hiding a location keeps it out of outputs; it never removes the
 * receiver's. Only `hideLocation` itself is taken.
 */
function withHiddenLocationsKept(c: EntityChanges<HouseEntry>, base: Record<string, HouseEntry> | undefined): EntityChanges<HouseEntry> {
    const packetBase = new Map((c.changedBase ?? []).map(e => [e.id, e] as const));
    let touched = false;
    const changed = c.changed.map(e => {
        if (e.hideLocation !== true || e.location) return e;
        const was = (base?.[e.id] ?? packetBase.get(e.id))?.location;
        if (!was) return e;
        touched = true;
        return { ...e, location: structuredClone(was) };
    });
    return touched ? { ...c, changed } : c;
}

/** A merge's incoming houses without the details the tree does not take (PlanSource.heldBack's houses, spec 179 K5.2). */
export function incomingHousesWithoutHeld(houses: StromData['houses'], held: readonly HeldBackChange[]): StromData['houses'] {
    const map = new Map<string, Set<string>>();
    for (const h of held) if (h.kind === 'house') map.set(h.id, new Set(h.fields));
    if (!houses || !map.size) return houses;
    const out: Record<string, HouseUserData> = {};
    for (const [id, entry] of Object.entries(withoutHeldHouseFields(houses as Record<string, HouseUserData>, map, undefined))) {
        if (Object.keys(entry).length) out[id] = entry;
    }
    return Object.keys(out).length ? out as Record<HouseId, HouseUserData> : undefined;
}

/**
 * The details of a person besides their links (parents, children, partners):
 * which of them differ (PREVIEW_FIELD_KEYS, 'fieldOther' for the rest).
 */
export function changedDetailKeys(before: Person, after: Person): string[] {
    const own = (p: Person): Person => ({ ...p, parentIds: [], childIds: [], partnerships: [] });
    return diffPersonFields(own(before), own(after));
}

/**
 * The living people of the share (in `base`) changed here whose changes the
 * protected packet loses (1210 C8): the details that differ between the
 * baseline and now but not between their protected forms.
 */
function heldBackChanges(base: StromData, current: StromData, pb: StromData, pc: StromData, currentYear: number): HeldBackChange[] {
    const living = livingPersonIds(current, currentYear);
    const out: HeldBackChange[] = [];
    for (const id of living) {
        const before = base.persons[id], now = current.persons[id];
        if (!before || !now) continue;
        const raw = changedDetailKeys(before, now);
        if (!raw.length) continue;
        const pBefore = pb.persons[id], pNow = pc.persons[id];
        const carried = new Set(pBefore && pNow ? changedDetailKeys(pBefore, pNow) : []);
        const fields = raw.filter(f => !carried.has(f));
        if (fields.length) out.push({ id, fields });
    }
    return out;
}

/** A packet's held back changes as read from a file: well formed entries only. */
export function packetHeldBack(packet: ChangePacket): HeldBackChange[] {
    if (!Array.isArray(packet.heldBack)) return [];
    return packet.heldBack.filter((h): h is HeldBackChange => !!h && typeof h.id === 'string'
        && Array.isArray(h.fields) && h.fields.every(f => typeof f === 'string')
        && (h.kind === undefined || h.kind === 'person' || h.kind === 'house')
        && (h.name === undefined || typeof h.name === 'string'));
}

function applyChanges<T extends { id: string }>(
    base: Record<string, T>, changes: EntityChanges<T>
): Record<string, T> {
    const out: Record<string, T> = { ...base };
    for (const id of changes.removedIds) delete out[id];
    for (const obj of changes.added) out[obj.id] = obj;
    for (const obj of changes.changed) out[obj.id] = obj;
    return out;
}

/** Reconstruct the full "incoming" tree by applying a packet onto its baseline; `untaken`: what it cannot tell the place of. */
export function applyChangePacket(base: StromData, incoming: ChangePacket, untaken?: Untaken[]): StromData {
    const packet = withOwnPlaces(base, incoming, sharedProtections(base), null, untaken);
    const out: StromData = {
        version: STROM_DATA_VERSION,
        persons: applyChanges(base.persons as Record<string, Person>, packet.persons) as Record<PersonId, Person>,
        partnerships: applyChanges(base.partnerships as Record<string, Partnership>, packet.partnerships) as Record<PartnershipId, Partnership>,
        sources: applyChanges(base.sources ?? {}, packet.sources),
    };
    const media = packet.media ? applyChanges(base.media ?? {}, packet.media) : base.media;
    if (media && Object.keys(media).length) out.media = media;

    // Places (keyed): start from the baseline, set/remove what the packet carries.
    if (packet.places || base.places) {
        const places: Record<string, PlaceGeo> = { ...(base.places ?? {}) };
        for (const [key, geo] of Object.entries(packet.places?.changed ?? {})) places[key] = geo;
        for (const key of packet.places?.removedKeys ?? []) delete places[key];
        if (Object.keys(places).length > 0) out.places = places;
    }

    // Surname groups: union the baseline's groups with the packet's, letting
    // addSurnameGroup merge overlapping ones so transitivity holds.
    if (base.surnameVariants?.length || packet.surnameVariants?.length) {
        const acc: StromData = {
            persons: {}, partnerships: {},
            surnameVariants: base.surnameVariants ? structuredClone(base.surnameVariants) : [],
        };
        for (const group of packet.surnameVariants ?? []) {
            acc.surnameVariants = addSurnameGroup(acc, group);
        }
        if (acc.surnameVariants && acc.surnameVariants.length > 0) out.surnameVariants = acc.surnameVariants;
    }

    // Houses, the lineages' corrections, the lists of people (spec 166 C3): the baseline's with the packet's.
    const houses = packet.houses ? housesOf(applyChanges(houseEntries(base.houses), packet.houses)) : base.houses;
    if (houses && Object.keys(houses).length) out.houses = houses;
    const lineage = packet.lineageOverrides ? applyLineage(base.lineageOverrides, packet.lineageOverrides) : base.lineageOverrides;
    if (lineage && Object.keys(lineage).length) out.lineageOverrides = lineage;
    const lists = packet.personLists
        ? listsOf(base.personLists, applyChanges(listsById(base.personLists), packet.personLists), packet.personLists.added)
        : base.personLists;
    if (lists?.length) out.personLists = lists;

    // A packet of an older app carries its files on its persons (data v23).
    moveLegacyAttachments(out);
    pruneMedia(out);
    return out;
}

/** Type guard: does this parsed JSON look like a change packet? */
export function isChangePacket(json: unknown): json is ChangePacket {
    if (!json || typeof json !== 'object') return false;
    const p = json as Partial<ChangePacket>;
    // Accept both v1 (person-only) and v2 (with places/surnameVariants) packets.
    return p.kind === 'strom-changes'
        && (p.formatVersion === 1 || p.formatVersion === 2 || p.formatVersion === 3)
        && typeof p.baseExportId === 'string';
}

/** True when a packet carries no actual changes (all collections empty). */
export function isEmptyPacket(packet: ChangePacket): boolean {
    const empty = (c: EntityChanges<unknown>) => c.added.length === 0 && c.changed.length === 0 && c.removedIds.length === 0;
    const placesEmpty = !packet.places
        || (Object.keys(packet.places.changed).length === 0 && packet.places.removedKeys.length === 0);
    const surnamesEmpty = !packet.surnameVariants || packet.surnameVariants.length === 0;
    const lineageEmpty = lineageChangeCount(packet.lineageOverrides) === 0;
    return empty(packet.persons) && empty(packet.partnerships) && empty(packet.sources)
        && (!packet.media || empty(packet.media))
        && placesEmpty && surnamesEmpty
        && emptyChanges(packet.houses) && lineageEmpty && emptyChanges(packet.personLists)
        && !packet.heldBack?.length;
}

// ==================== RECIPIENT-SIDE SUMMARY & DIRECT APPLY ====================
//
// The preview and the "Accept" path work against the recipient's CURRENT tree,
// not the baseline: what the recipient actually gains depends on what they
// already have. A packet re-opened after it was accepted therefore summarises
// as empty (hasEffect === false) — honest idempotence.

/** One modified person, with the human field labels that changed. */
export interface ModifiedPersonSummary {
    id: string;
    name: string;
    /** Keys into strings.labels, plus the sentinel 'fieldOther'. */
    changedFieldKeys: string[];
}

/** A protected person or house of the tree the sender changed (`kind` missing: a person). */
export type HeldBackSummary = ModifiedPersonSummary & { kind?: 'person' | 'house' };

/** What a change packet would actually do to a given tree (for the preview). */
export interface PacketSummary {
    newPersons: { id: string; name: string }[];
    modifiedPersons: ModifiedPersonSummary[];
    removedPersonCount: number;
    newPartnershipCount: number;
    modifiedPartnershipCount: number;
    removedPartnershipCount: number;
    sourceChangeCount: number;
    /** Persons (new or updated) that gain a photo or an attachment. */
    mediaCount: number;
    placeCount: number;
    surnameGroupCount: number;
    /** Houses whose entry the packet adds, changes or removes (spec 166 C3). */
    houseCount: number;
    /** Lineages' corrections the packet adds or takes back. */
    lineageCount: number;
    /** Lists of people the packet adds, changes or removes. */
    listCount: number;
    /** The tree's people and houses the sender changed but the share protected: not taken over (1210 C8, spec 179 K5.2; no effect). */
    heldBack: HeldBackSummary[];
    /**
     * The details the sender changed that the tree has another value of with
     * a source or a confirmation (spec 179 §5): Accept keeps the tree's,
     * Review in detail lets them be chosen.
     */
    toDecide: { name: string; field: string; tree: string; theirs: string }[];
    hasEffect: boolean;
}

/** Person scalar fields shown by name in the preview (mapped to strings.labels). */
const PREVIEW_FIELD_KEYS: (keyof Person)[] = [
    'firstName', 'lastName', 'gender', 'birthDate', 'birthPlace',
    'deathDate', 'deathPlace', 'notes', 'photo', 'refn', 'question',
];

function personLabel(p: Person): string {
    const name = shownNameOrEmpty(p);
    const year = p.birthDate?.split('-')[0] || '';
    return year ? `${name} (*${year})` : name;
}

/** True when `after` carries a photo or attachment that `before` did not. */
function gainedMedia(before: Person | undefined, after: Person, filesBefore: (id: PersonId) => number, filesAfter: (id: PersonId) => number): boolean {
    if (after.photo && !sameImageSync(after.photo, before?.photo)) return true;
    return filesAfter(after.id) > (before ? filesBefore(before.id) : 0);
}

/** A kept text in a row of the preview: its start (whole characters), on one line. */
function rowText(text: string): string {
    const chars = Array.from(text.replace(/[\s\u0000]+/g, ' ').trim());
    return chars.length > 120 ? `${chars.slice(0, 119).join('').trimEnd()}…` : chars.join('');
}

/** Which named fields (plus a generic 'fieldOther') differ between two persons. */
function diffPersonFields(before: Person, after: Person): string[] {
    const keys: string[] = [];
    for (const f of PREVIEW_FIELD_KEYS) {
        if (!same(before[f], after[f])) keys.push(f);
    }
    // Anything else (relations, events, attachments, sources, name variants…)
    // rolls up into one honest "other details" marker.
    const strip = (p: Person) => {
        const c = withoutLocalKeys({ ...p }) as Record<string, unknown>;
        for (const f of PREVIEW_FIELD_KEYS) delete c[f as string];
        return c;
    };
    if (!same(strip(before), strip(after))) keys.push('fieldOther');
    return keys;
}

/**
 * Summarise a packet's effect on `current` (drives the preview + idempotence).
 * Computed from the real Accept result, so the preview says exactly what
 * Accept would do — including fields the packet cannot touch (never shared)
 * staying as they are. `base` is the recipient's stored baseline, if any;
 * `sent` the share as it was, only to know whose a shortened place is (applyPacketOntoData).
 */
export function summarizeChangePacket(current: StromData, incoming: ChangePacket, base?: StromData | null, sent: StromData | null = base ?? null): PacketSummary {
    const kept: KeptByTree[] = [], protections = sharedProtections(current);
    const packet = withOwnPlaces(current, incoming, protections, sent, kept);
    const after = applyOwnPacket(current, packet, protections, base, kept);
    const curPersons = current.persons as Record<string, Person>;
    const newPersons: { id: string; name: string }[] = [];
    const modifiedPersons: ModifiedPersonSummary[] = [];
    let mediaCount = 0;
    const filesBefore = mediaCounter(current), filesAfter = mediaCounter(after);
    for (const p of Object.values(after.persons as Record<string, Person>)) {
        const before = curPersons[p.id];
        if (!before) {
            newPersons.push({ id: p.id, name: personLabel(p) });
            if (gainedMedia(undefined, p, filesBefore, filesAfter)) mediaCount++;
        } else if (!same(before, p)) {
            modifiedPersons.push({ id: p.id, name: personLabel(p), changedFieldKeys: diffPersonFields(before, p) });
            if (gainedMedia(before, p, filesBefore, filesAfter)) mediaCount++;
        }
    }
    const removedPersonCount = Object.keys(curPersons).filter(id => !(id in after.persons)).length;

    const curPart = current.partnerships as Record<string, Partnership>;
    const afterPart = after.partnerships as Record<string, Partnership>;
    let newPartnershipCount = 0, modifiedPartnershipCount = 0;
    for (const x of Object.values(afterPart)) {
        const before = curPart[x.id];
        if (!before) newPartnershipCount++;
        else if (!same(before, x)) modifiedPartnershipCount++;
    }
    const removedPartnershipCount = Object.keys(curPart).filter(id => !(id in afterPart)).length;

    const curSrc = current.sources ?? {};
    const afterSrc = after.sources ?? {};
    let sourceChangeCount = 0;
    for (const x of Object.values(afterSrc)) {
        const before = curSrc[x.id];
        if (!before || !same(before, x)) sourceChangeCount++;
    }
    sourceChangeCount += Object.keys(curSrc).filter(id => !(id in afterSrc)).length;

    let placeCount = 0;
    const curPlaces = current.places ?? {};
    if (packet.places) {
        for (const [k, v] of Object.entries(packet.places.changed)) {
            if (stableStringify(curPlaces[k]) !== stableStringify(v)) placeCount++;
        }
        placeCount += packet.places.removedKeys.filter(k => k in curPlaces).length;
    }

    const surnameGroupCount = diffSurnameVariants(current.surnameVariants ?? [], packet.surnameVariants ?? []).length;

    // Houses, the lineages' corrections and the lists as Accept leaves them against what is here now.
    const changedCount = <T>(before: Record<string, T>, now: Record<string, T>): number => {
        let n = 0;
        for (const [id, x] of Object.entries(now)) if (!before[id] || !same(before[id], x)) n++;
        return n + Object.keys(before).filter(id => !(id in now)).length;
    };
    const houseCount = changedCount(houseEntries(current.houses), houseEntries(after.houses));
    const lineageCount = lineageChangeCount(diffLineage(current.lineageOverrides, after.lineageOverrides));
    const listCount = changedCount(listsById(current.personLists), listsById(after.personLists));

    const hasEffect = newPersons.length > 0 || modifiedPersons.length > 0 || removedPersonCount > 0
        || newPartnershipCount > 0 || modifiedPartnershipCount > 0 || removedPartnershipCount > 0
        || sourceChangeCount > 0 || placeCount > 0 || surnameGroupCount > 0
        || houseCount > 0 || lineageCount > 0 || listCount > 0;

    const heldBack: HeldBackSummary[] = packetHeldBack(packet).flatMap(h => {
        if (h.kind === 'house') return [];
        const p = curPersons[h.id];
        return p ? [{ id: h.id, name: personLabel(p), changedFieldKeys: h.fields }] : [];
    });
    // The protected houses (spec 179 K5.2): the sender's list and what the tree holds back itself.
    const named = new Map(packetHeldBack(packet).filter(h => h.kind === 'house' && h.name).map(h => [h.id, h.name!] as const));
    let houses: TreeHouse[] | null = null;
    for (const [id, fields] of packetHeldHouses(current, packet, base)) {
        const name = houseShownName(houses ??= collectHouses(current), id, true) ?? named.get(id) ?? id.replace('|', ' ');
        heldBack.push({ id, kind: 'house', name, changedFieldKeys: ['houseName', 'location', 'fieldOther'].filter(f => fields.has(f)) });
    }

    const toDecide = kept.flatMap(k => {
        const p = k.id ? curPersons[k.id] : undefined;
        const name = k.name ?? (p ? personLabel(p) : '');
        return name ? [{ name, field: k.field, tree: rowText(k.tree), theirs: rowText(k.theirs) }] : [];
    });

    return {
        newPersons, modifiedPersons, removedPersonCount,
        newPartnershipCount, modifiedPartnershipCount, removedPartnershipCount,
        sourceChangeCount, mediaCount, placeCount, surnameGroupCount, houseCount, lineageCount, listCount, heldBack, toDecide, hasEffect,
    };
}

/**
 * Apply a packet straight onto an existing tree (the "Accept" path), preserving
 * every field the packet does not touch (version, focus, etc.). Unlike
 * applyChangePacket — which reconstructs an incoming tree from the baseline for
 * the merge engine — this mutates the recipient's own tree in place.
 *
 * Three-way, per field: only what differs between the packet object and its
 * baseline version is applied onto the CURRENT object. A field the baseline
 * never carried (filtered out for privacy or content) is therefore never
 * cleared, and a local edit to a field the sender did not touch survives.
 * Id lists (relations, citations, name variants) apply as set operations —
 * what the sender added or removed relative to the baseline — and lists of
 * records with ids (events, attachments, witnesses) per record. Relationship
 * symmetry is re-established afterwards.
 *
 * The baseline version comes from `base` (the recipient's stored baseline)
 * or from the packet's own `changedBase`. Without either, the apply is
 * conservative: fields the packet holds overwrite, nothing is ever deleted
 * and id lists only grow.
 *
 * `sent`: the share as it was sent (the stored baseline), read only to tell
 * whose place the share's shortened words are (withOwnPlaces); it changes
 * nothing of the above.
 */
export function applyPacketOntoData(current: StromData, incoming: ChangePacket, base?: StromData | null, kept?: KeptByTree[], sent: StromData | null = base ?? null): StromData {
    const protections = sharedProtections(current);
    return applyOwnPacket(current, withOwnPlaces(current, incoming, protections, sent, kept), protections, base, kept);
}

/** applyPacketOntoData of a packet already under the tree's own places (withOwnPlaces); `protections` of `current`. */
function applyOwnPacket(current: StromData, packet: ChangePacket, protections: Protections, base?: StromData | null, kept?: KeptByTree[]): StromData {
    const out: StromData = structuredClone(current);
    out.persons = applyThreeWay(
        out.persons as Record<string, Person>, packet.persons,
        (base?.persons ?? undefined) as Record<string, Person> | undefined,
    ) as Record<PersonId, Person>;
    // A detail the tree has a source or a confirmation for stays as the tree has it (spec 179 §5).
    keepBackedDetails(current, out, packet, kept);
    out.partnerships = applyThreeWay(
        out.partnerships as Record<string, Partnership>, packet.partnerships,
        (base?.partnerships ?? undefined) as Record<string, Partnership> | undefined,
    ) as Record<PartnershipId, Partnership>;
    const sources = applyThreeWay(out.sources ?? {}, packet.sources, base?.sources ?? undefined);
    if (Object.keys(sources).length > 0 || out.sources) out.sources = sources;
    if (packet.media) {
        const media = applyThreeWay(out.media ?? {}, packet.media, base?.media ?? undefined);
        // A share's smaller copy of the tree's own file never replaces it (spec 179 §4).
        for (const m of [...packet.media.added, ...packet.media.changed]) {
            const own = current.media?.[m.id];
            if (!own || !media[m.id] || !isShrunkCopy(m, own)) continue;
            const next: Attachment = { ...media[m.id], ...fileOf(own) };
            delete next.shrunkFrom;
            media[m.id] = next;
        }
        out.media = Object.keys(media).length > 0 ? media : undefined;
        if (!out.media) delete out.media;
    }

    if (packet.places) {
        const places: Record<string, PlaceGeo> = { ...(out.places ?? {}) };
        for (const [key, geo] of Object.entries(packet.places.changed)) places[key] = geo;
        for (const key of packet.places.removedKeys) delete places[key];
        out.places = Object.keys(places).length > 0 ? places : undefined;
    }

    if (packet.surnameVariants?.length) {
        const acc: StromData = {
            persons: {}, partnerships: {},
            surnameVariants: out.surnameVariants ? structuredClone(out.surnameVariants) : [],
        };
        for (const group of packet.surnameVariants) acc.surnameVariants = addSurnameGroup(acc, group);
        if (acc.surnameVariants && acc.surnameVariants.length > 0) out.surnameVariants = acc.surnameVariants;
    }

    // Houses and lists per field (a location kept home stays here); the lineages' corrections as set operations.
    if (packet.houses) {
        // A protected house's details the share did not carry stay as the tree has them (spec 179 K5.2).
        const held = packetHeldHouses(current, packet, base);
        const baseHouses = base?.houses ? houseEntries(base.houses) : undefined;
        const kept = withHiddenLocationsKept(packet.houses, baseHouses);
        const changes = held.size ? heldOutOfHouseChanges(kept, held, baseHouses) : kept;
        const houses = housesOf(applyThreeWay(houseEntries(out.houses), changes, baseHouses));
        if (houses) out.houses = houses; else delete out.houses;
    }
    if (packet.lineageOverrides) {
        const lineage = applyLineage(out.lineageOverrides, packet.lineageOverrides);
        if (lineage) out.lineageOverrides = lineage; else delete out.lineageOverrides;
    }
    if (packet.personLists) {
        const byId = applyThreeWay(listsById(out.personLists), packet.personLists, base?.personLists ? listsById(base.personLists) : undefined);
        // A list that went out without its rule keeps the rule it has here (spec 202 K3.3).
        const lists = listsOf(out.personLists, withPinnedRulesKept(out.personLists, byId), packet.personLists.added);
        if (lists) out.personLists = lists; else delete out.personLists;
    }

    // The share shortened the names of the living in the tree's texts: the tree's own words stay (B078).
    for (const k of keepNamedTexts(current, out, {
        persons: byIds(packet.persons.changedBase), partnerships: byIds(packet.partnerships.changedBase),
        sources: byIds(packet.sources.changedBase), media: byIds(packet.media?.changedBase),
    }, protections)) kept?.push(k);

    reconcileRelations(out);
    // A packet of an older app carries its files on its persons (data v23).
    moveLegacyAttachments(out);
    pruneMedia(out);
    return out;
}

/**
 * A packet under the tree's own places (shared-place-keys.ts): a share that shortened a living person's name in a
 * place's text (B078) sends the locations, the houses, the frames of the files and the rules of the lists back keyed
 * by the shortened one. What may be of several places is left out and told in `untaken`. `sent`: the share as it was,
 * whose places the tree may have changed since; without it only the tree as it is now tells. The packet itself when it speaks of no place.
 */
function withOwnPlaces(tree: StromData, packet: ChangePacket, protections: Protections, sent?: StromData | null, untaken?: (Untaken | KeptByTree)[]): ChangePacket {
    const { places, houses, media, personLists } = packet;
    const files = media && [...media.added, ...media.changed].some(m => m.regions?.some(r => r.houseId || r.suggestHouseId));
    const lists = personLists && [...personLists.added, ...personLists.changed].some(l => l.rule || l.custom || l.customUnknown);
    const located = places && (Object.keys(places.changed).length || places.removedKeys.length);
    const heldHouse = packetHeldBack(packet).some(h => h.kind === 'house');
    if (!located && !houses && !files && !lists && !heldHouse) return packet;

    const own = placeSpots(tree);
    const asShared = (data: StromData, spots: SharedAs['own'], ways: Protections): SharedAs => {
        const out = { own: spots, shown: [] as SharedAs['own'][], copies: [] as StromData[] };
        for (const way of ways) {
            if (way.before) continue;
            const copy = way();
            out.copies.push(copy);
            out.shown.push(placeSpots(copy));
            // A whole name goes in every way of protection: nothing changed by the first, nothing by the others.
            if (out.copies.length === 1 && !placesWrittenOtherwise(data, spots, copy, out.shown[0]!)) break;
        }
        return out;
    };
    const shared = [asShared(tree, own, protections)];
    let before: Sent | null = null;
    if (sent) {
        const was = placeSpots(sent), as = asShared(sent, was, sharedProtections(sent));
        shared.push({ ...as, copies: [...as.copies, sent] });
        before = { spots: was, shown: as.shown, names: namesSent(tree, sent) };
    }
    const back = new SharedBack(tree, shared, before);
    const next: ChangePacket = { ...packet };
    if (places) {
        const changed: Record<string, PlaceGeo> = {}, removedKeys: string[] = [];
        for (const [key, geo] of Object.entries(places.changed)) {
            const to = back.location(key, geo);
            if (to?.geo) changed[to.key] = to.geo;
        }
        for (const key of places.removedKeys) {
            const to = back.location(key, undefined);
            if (to) removedKeys.push(to.key);
        }
        next.places = { changed, removedKeys };
    }
    if (houses) {
        const was = new Map((houses.changedBase ?? []).map(h => [h.id, h]));
        const entries = (list: readonly HouseEntry[]): HouseEntry[] => list.flatMap(h => {
            const to = back.house(h.id, h, was.get(h.id));
            return to ? [{ ...to.entry, id: to.id }] : [];
        });
        next.houses = {
            ...houses, added: entries(houses.added), changed: entries(houses.changed),
            removedIds: houses.removedIds.flatMap(id => back.house(id, {}, was.get(id))?.id ?? []),
            // As it was shared: the change of one not taken is told by the lines above.
            ...(houses.changedBase ? { changedBase: houses.changedBase.flatMap(h => {
                const id = back.houseId(h.id);
                return id ? entries([h]) : [];
            }) } : {}),
        };
    }
    if (media && files) next.media = { ...media, added: media.added.map(m => back.file(m)), changed: media.changed.map(m => back.file(m)),
        ...(media.changedBase ? { changedBase: media.changedBase.map(m => back.file(m)) } : {}) };
    if (personLists && lists) next.personLists = { ...personLists, added: personLists.added.map(l => back.list(l)), changed: personLists.changed.map(l => back.list(l)),
        ...(personLists.changedBase ? { changedBase: personLists.changedBase.map(l => back.list(l)) } : {}) };
    if (heldHouse) next.heldBack = packetHeldBack(packet).map(h => h.kind === 'house' ? { ...h, id: back.houseId(h.id) ?? h.id } : h);
    untaken?.push(...back.untaken);
    return next;
}

/** How a share wrote the people the tree names otherwise now, and those it left out. */
function namesSent(tree: StromData, sent: StromData): string[] {
    const out = new Set([strings.giftTree.trace.omitted]);
    for (const p of Object.values(sent.persons)) {
        const now = tree.persons[p.id];
        if (!now || shownName(now) !== shownName(p)) out.add(shownName(p));
    }
    return [...out];
}

/** Whether a protected copy wrote a place, a house or a word about a house otherwise than the tree has it. */
function placesWrittenOtherwise(data: StromData, own: SharedAs['own'], copy: StromData, shown: SharedAs['own']): boolean {
    const byRef = new Map(own.map(s => [s.ref, s]));
    if (shown.some(s => { const o = byRef.get(s.ref); return o && (o.key !== s.key || o.house !== s.house); })) return true;
    return Object.entries(copy.houses ?? {}).some(([id, h]) => {
        const mine = data.houses?.[id as HouseId];
        return !mine || (!!h.name && h.name !== mine.name)
            || (['portraitSource', 'topViewSource'] as const).some(f => h[f]?.credit !== undefined && h[f]!.credit !== mine[f]?.credit);
    });
}

const byIds = <T extends { id: string }>(list: readonly T[] | undefined): Record<string, T> =>
    Object.fromEntries((list ?? []).map(x => [x.id, x] as const));

/**
 * A tree as a share may have protected it, each worked out when asked for:
 * in `mode`, or in every protection when it is not known. `whole`: the tree
 * a share of a part was cut from. Each also as the versions before 3.42 wrote
 * the texts: a share sent then comes back with those.
 */
export function sharedProtections(data: StromData, mode: PrivacyMode | null = null, whole?: StromData): Protections {
    const modes = mode ? [mode] : PRIVACY_ORDER.filter(m => m !== 'full');
    return [false, true].flatMap(before => modes.flatMap(m => {
        if (m === 'full') return [];
        let made: StromData | null = null;
        return [Object.assign(() => made ??= protectForOutput(data, m, 'sharePacket', { ...(whole ? { whole } : {}), ...(before ? { textsBefore: true } : {}) }), { before })];
    }));
}

/**
 * A reply to a share (a whole file, a packet put together) in the words of
 * the tree `tree`: the texts the relative did not touch and everything by a
 * place are the tree's own again, never offered as a change. `base`: the
 * share's baseline (null: none), its texts going back with the reply's. A
 * baseline may be the tree itself (an owner's change file) or the protected
 * copy as it was sent (the share), so the way back is by the tree as it is
 * now, the baseline says what was sent. Mutates `incoming` and `base`.
 */
export function restoreReply(incoming: StromData, base: StromData | null, tree: StromData, privacy: PrivacyMode | null): SharedBack | null {
    if (privacy === 'full') return null;
    if (!base) return restoreSharedTexts(incoming, tree, sharedProtections(tree, privacy));
    // A share of a part protected the living of the whole tree.
    const part = Object.keys(tree.persons).some(id => !base.persons[id as PersonId]);
    const ofBase = [...sharedProtections(base, privacy), ...(part ? sharedProtections(base, privacy, tree) : [])];
    const ofTree = sharedProtections(tree, privacy);
    restoreTexts(incoming, base, ofBase);
    // What was sent, before its texts go back.
    const spots = placeSpots(base), sent = sharedAs(base, ofBase);
    const was: SharedAs = { own: sent.own, shown: [...sent.shown, spots], copies: [...sent.copies, structuredClone(base)] };
    const names = namesSent(tree, base);
    restoreTexts(incoming, tree, ofTree, base);
    return restorePlaces(incoming, tree, [sharedAs(tree, ofTree), was], { spots, shown: sent.shown, names });
}

/** The file's own content of a record (its picture), as a share's smaller copy must not replace it. */
function fileOf(a: Attachment): Partial<Attachment> {
    const out: Partial<Attachment> = { dataUrl: a.dataUrl, sizeBytes: a.sizeBytes, mimeType: a.mimeType };
    if (a.original) out.original = a.original;
    if (a.originalOnly) out.originalOnly = a.originalOnly;
    return out;
}

/** A detail of a packet kept as the tree has it: the tree's person (or `name`: a source's, a file's), the field, both values. */
export interface KeptByTree { id?: PersonId; name?: string; field: string; tree: string; theirs: string }

/** The details of a person a packet's change of may be kept as the tree has it (those step 4 asks about). */
const BACKED_FIELDS: ReadonlyArray<keyof Person & string> = [
    'firstName', 'lastName', 'marriedSurname', 'gender', 'birthDate', 'birthPlace', 'deathDate', 'deathPlace',
];

/**
 * "Does not make the tree's detail worse" on Accept (spec 179 §5): a detail
 * the sender changed to another value than the tree's, where the tree has a
 * source or a confirmation for its own, is put back as the tree has it, and
 * listed in `kept` (the preview's "To decide", Accept's toast).
 */
function keepBackedDetails(current: StromData, out: StromData, packet: ChangePacket, kept?: KeptByTree[]): void {
    for (const obj of [...packet.persons.added, ...packet.persons.changed]) {
        const cur = current.persons[obj.id as PersonId];
        const res = out.persons[obj.id as PersonId] as unknown as Record<string, unknown> | undefined;
        if (!cur || !res) continue;
        for (const field of BACKED_FIELDS) {
            const was = cur[field];
            if (typeof was !== 'string' || !was || same(res[field], was) || !treeBacks(cur, field)) continue;
            const theirs = res[field];
            res[field] = was;
            kept?.push({ id: cur.id, field, tree: was, theirs: typeof theirs === 'string' ? theirs : '' });
        }
    }
}

/** A share's date as the counts say it ("3. 12.", "Dec 3"; with the year when not this one), '' when not known. */
export function shareDateText(ms: number | null | undefined, now: Date = new Date()): string {
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
    const d = new Date(ms);
    const lang = getCurrentLanguage();
    return d.toLocaleDateString(lang, {
        day: 'numeric', month: lang === 'en' ? 'short' : 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' as const } : {}),
    });
}

/** The words of a reply's kinds of detail, in their order ("date, note, photo"). */
export function shareKindsText(kinds: ReadonlySet<ShareFieldKind>): string {
    const words = strings.share.replyKind as Record<ShareFieldKind, string>;
    return SHARE_FIELD_KINDS.filter(k => kinds.has(k)).map(k => words[k]).join(', ');
}

/** A kind of detail a reply to a share changes (the counts' words, spec 179 §5). */
export type ShareFieldKind = 'date' | 'note' | 'photo' | 'place' | 'name' | 'other';

const SHARE_FIELD_KIND: Readonly<Record<string, ShareFieldKind>> = {
    birthDate: 'date', deathDate: 'date',
    birthPlace: 'place', deathPlace: 'place', birthAddress: 'place', deathAddress: 'place',
    notes: 'note', photo: 'photo',
    firstName: 'name', lastName: 'name', marriedSurname: 'name', titleBefore: 'name', titleAfter: 'name',
};

/** The kinds in the order the counts name them. */
export const SHARE_FIELD_KINDS: readonly ShareFieldKind[] = ['date', 'place', 'name', 'note', 'photo', 'other'];

/** What a reply to a share brings against the share (spec 179 §5): step 1's and the reply window's counts. */
export interface ShareReplySummary {
    /** People neither the share nor the tree has. */
    newPersons: number;
    /** People of the tree with a detail the sender changed to another value than the tree's. */
    changedPersons: number;
    /** Those details. */
    changedFields: number;
    fieldKinds: Set<ShareFieldKind>;
    /** Of those, the ones that wait to be decided (the tree has a reason for its value, a name, a sex). */
    toDecide: number;
    /** Protected people of the tree the sender changed: not taken over. */
    heldBack: number;
    /** Protected houses of the tree the sender changed: not taken over. */
    heldHouses: number;
}

/**
 * What a reply to a share brings against the share (`base`), counted by the
 * people's ids (the reply keeps the share's ids), before any matching: new
 * people, the details the sender changed that differ from the tree's, what
 * waits to be decided (resolveShareField), and what the tree does not take
 * over (`protection`: the share's protected people, the held back entries).
 */
export function shareReplySummary(tree: StromData, incoming: StromData, base: StromData,
    protection: { protectedIds?: Iterable<PersonId>; heldBack?: readonly HeldBackEntry[] } = {}): ShareReplySummary {
    const out: ShareReplySummary = { newPersons: 0, changedPersons: 0, changedFields: 0, fieldKinds: new Set(), toDecide: 0, heldBack: 0, heldHouses: 0 };
    const protectedIds = new Set<string>(protection.protectedIds ?? []);
    for (const p of Object.values(incoming.persons)) {
        if (!p || p.isPlaceholder) continue;
        const own = tree.persons[p.id];
        if (!own) {
            if (!base.persons[p.id]) out.newPersons++;
            continue;
        }
        if (protectedIds.has(p.id)) continue;
        const was = base.persons[p.id];
        let changed = 0;
        for (const [field] of PERSON_FIELDS) {
            const after = fieldText(p, field);
            if (!after || !changedSinceShare(p, was, field)) continue;
            const before = fieldText(own, field);
            if (field === 'notes') {
                if (mergeNoteText(own.notes, p.notes) === own.notes) continue;
            } else if (field === 'photo') {
                if (own.photo && sameImageSync(own.photo, p.photo)) continue;
            } else if (after === before) continue;
            changed++;
            out.fieldKinds.add(SHARE_FIELD_KIND[field] ?? 'other');
            if (before && field !== 'notes' && resolveShareField(own, field, before, after) === 'walk') out.toDecide++;
        }
        if (changed) {
            out.changedPersons++;
            out.changedFields += changed;
        }
    }
    for (const h of protection.heldBack ?? []) {
        if (h.kind === 'house') { if (!h.own) out.heldHouses++; }
        else if (h.kind !== 'place') out.heldBack++;
    }
    return out;
}

// ---- three-way helpers ----

/** Fields holding lists of ids / plain strings: applied as set add/remove. */
const ID_LIST_FIELDS = new Set(['parentIds', 'childIds', 'partnerships', 'sourceIds', 'divorceSourceIds', 'nameVariants']);
/** Fields holding lists of records with their own id: applied per record. */
const RECORD_LIST_FIELDS = new Set(['events', 'attachments', 'participants']);
/** Plain maps (parentRelTypes; a house's `links`, which a share carries without the living it protects): applied per key. */
const MAP_FIELDS = new Set(['parentRelTypes', 'nameFormKinds', 'links']);

type Obj = Record<string, unknown>;

/**
 * Deep equality whatever the keys' order, an image the same picture in
 * either form: the recipient's tree holds its saved images as pooled
 * references, a packet and a baseline as data URLs — one picture, no change.
 */
function same(a: unknown, b: unknown): boolean {
    return sameWithImages(a, b, true);
}

function applyThreeWay<T extends { id: string }>(
    current: Record<string, T>,
    changes: EntityChanges<T>,
    base: Record<string, T> | undefined,
): Record<string, T> {
    const out: Record<string, T> = { ...current };
    for (const id of changes.removedIds) delete out[id];

    const packetBase = new Map<string, T>((changes.changedBase ?? []).map(o => [o.id, o] as const));
    const baseOf = (id: string): T | undefined => base?.[id] ?? packetBase.get(id);

    for (const obj of changes.added) {
        const cur = out[obj.id];
        // A new object; already here, the packet was applied before or the object is this tree's own come back
        // (a relative's addition in the owner's change file, through the share's protection: initials, a year):
        // it brings only what the tree lacks, never a coarser shape of what it has (spec 179).
        out[obj.id] = cur ? mergeObject(cur, obj, undefined, true) : structuredClone(obj);
    }
    for (const obj of changes.changed) {
        const cur = out[obj.id];
        // Deleted locally since sharing: the sender's edit brings it back whole.
        out[obj.id] = cur ? mergeObject(cur, obj, baseOf(obj.id)) : structuredClone(obj);
    }
    return out;
}

/**
 * Apply the sender's edits (theirs vs base) onto a clone of `cur`. `fill`
 * (no base): only the details `cur` lacks are taken, its own stay.
 */
function mergeObject<T>(cur: T, theirs: T, base: T | undefined, fill = false): T {
    const result = structuredClone(cur) as unknown as Obj;
    const t = theirs as unknown as Obj;
    const b = base as unknown as Obj | undefined;
    const keys = new Set([...Object.keys(t), ...Object.keys(b ?? {})]);
    keys.delete('id');
    // The sender's time of a last change is theirs: this tree writes its own when the changes are taken.
    for (const k of LOCAL_KEYS) keys.delete(k);
    for (const key of keys) {
        const tv = t[key];
        if (b) {
            const bv = b[key];
            if (same(tv, bv)) continue;                  // the sender did not touch it
            if (ID_LIST_FIELDS.has(key)) result[key] = applyIdList(result[key], tv, bv);
            else if (RECORD_LIST_FIELDS.has(key)) result[key] = applyRecordList(result[key], tv, bv);
            else if (MAP_FIELDS.has(key)) result[key] = applyMap(result[key], tv, bv);
            else if (tv === undefined) delete result[key];
            else result[key] = structuredClone(tv);
        } else {
            // No baseline: never delete, lists only grow.
            if (tv === undefined || same(tv, result[key])) continue;
            if (ID_LIST_FIELDS.has(key)) result[key] = applyIdList(result[key], tv, []);
            else if (RECORD_LIST_FIELDS.has(key)) result[key] = applyRecordList(result[key], tv, []);
            else if (MAP_FIELDS.has(key)) result[key] = fill ? { ...(tv as Obj), ...((result[key] ?? {}) as Obj) } : applyMap(result[key], tv, {});
            else if (!fill || result[key] === undefined || result[key] === '') result[key] = structuredClone(tv);
        }
    }
    for (const key of Object.keys(result)) {
        if (result[key] === undefined) delete result[key];
    }
    return result as unknown as T;
}

/** (current − removed) ∪ added, where added/removed are theirs relative to base. */
function applyIdList(cur: unknown, theirs: unknown, base: unknown): unknown[] | undefined {
    const c = Array.isArray(cur) ? cur : [];
    const t = Array.isArray(theirs) ? theirs : [];
    const b = Array.isArray(base) ? base : [];
    const key = (v: unknown): string => stableStringify(v);
    const tKeys = new Set(t.map(key));
    const bKeys = new Set(b.map(key));
    const removed = new Set(b.filter(v => !tKeys.has(key(v))).map(key));
    const out = c.filter(v => !removed.has(key(v)));
    const have = new Set(out.map(key));
    for (const v of t) {
        if (!bKeys.has(key(v)) && !have.has(key(v))) { out.push(v); have.add(key(v)); }
    }
    return out.length > 0 || Array.isArray(cur) ? out : undefined;
}

/** Per record id: added records appended, removed ones dropped, edited ones replaced. */
function applyRecordList(cur: unknown, theirs: unknown, base: unknown): unknown[] | undefined {
    type Rec = { id?: string };
    const c = (Array.isArray(cur) ? cur : []) as Rec[];
    const t = (Array.isArray(theirs) ? theirs : []) as Rec[];
    const b = (Array.isArray(base) ? base : []) as Rec[];
    const tById = new Map(t.map(r => [r.id, r] as const));
    const bById = new Map(b.map(r => [r.id, r] as const));
    const out: Rec[] = [];
    for (const r of c) {
        const inBase = bById.get(r.id);
        const inTheirs = tById.get(r.id);
        if (inBase && !inTheirs) continue;                              // the sender removed it
        if (inBase && inTheirs && !same(inBase, inTheirs)) {
            out.push(structuredClone(inTheirs));                       // the sender edited it
            continue;
        }
        out.push(r);
    }
    const have = new Set(out.map(r => r.id));
    for (const r of t) {
        if (!bById.has(r.id) && !have.has(r.id)) { out.push(structuredClone(r)); have.add(r.id); }
    }
    return out.length > 0 || Array.isArray(cur) ? out : undefined;
}

/** Per key of a plain map (parentRelTypes). */
function applyMap(cur: unknown, theirs: unknown, base: unknown): Obj | undefined {
    const out: Obj = { ...((cur ?? {}) as Obj) };
    const t = (theirs ?? {}) as Obj;
    const b = (base ?? {}) as Obj;
    for (const key of new Set([...Object.keys(t), ...Object.keys(b)])) {
        if (same(t[key], b[key])) continue;
        if (t[key] === undefined) delete out[key];
        else out[key] = t[key];
    }
    return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Make every relation mutual again after a per-field apply: dangling ids go,
 * a parent↔child link present on one side is written on the other (a child
 * keeps at most two parents), and each partnership is listed by exactly its
 * two partners.
 */
function reconcileRelations(data: StromData): void {
    const persons = data.persons as Record<string, Person>;
    const partnerships = data.partnerships as Record<string, Partnership>;

    for (const [uid, u] of Object.entries(partnerships)) {
        if (!persons[u.person1Id] || !persons[u.person2Id]) delete partnerships[uid];
    }
    for (const p of Object.values(persons)) {
        p.parentIds = [...new Set(p.parentIds.filter(id => id !== p.id && persons[id]))];
        p.childIds = [...new Set(p.childIds.filter(id => id !== p.id && persons[id]))];
        p.partnerships = [...new Set(p.partnerships.filter(uid => {
            const u = partnerships[uid];
            return !!u && (u.person1Id === p.id || u.person2Id === p.id);
        }))];
    }
    // Child side is the source of truth; a link written only on the parent side
    // is completed when the child still has room for a parent, else dropped.
    for (const parent of Object.values(persons)) {
        for (const cid of [...parent.childIds]) {
            const child = persons[cid];
            if (child.parentIds.includes(parent.id)) continue;
            if (child.parentIds.length < 2) child.parentIds.push(parent.id);
            else parent.childIds = parent.childIds.filter(id => id !== cid);
        }
    }
    for (const child of Object.values(persons)) {
        for (const pid of child.parentIds) {
            const parent = persons[pid];
            if (!parent.childIds.includes(child.id)) parent.childIds.push(child.id);
        }
        if (child.parentRelTypes) {
            for (const key of Object.keys(child.parentRelTypes) as PersonId[]) {
                if (!child.parentIds.includes(key)) delete child.parentRelTypes[key];
            }
            if (Object.keys(child.parentRelTypes).length === 0) delete child.parentRelTypes;
        }
    }
    for (const u of Object.values(partnerships)) {
        for (const pid of [u.person1Id, u.person2Id]) {
            if (!persons[pid].partnerships.includes(u.id)) persons[pid].partnerships.push(u.id);
        }
        // A child the couple lists belongs to both partners (room permitting);
        // a child that no longer names either partner leaves the union.
        u.childIds = [...new Set(u.childIds.filter(cid => {
            const child = persons[cid];
            if (!child) return false;
            for (const pid of [u.person1Id, u.person2Id]) {
                if (!child.parentIds.includes(pid) && child.parentIds.length < 2) {
                    child.parentIds.push(pid);
                    if (!persons[pid].childIds.includes(cid)) persons[pid].childIds.push(cid);
                }
            }
            return child.parentIds.includes(u.person1Id) || child.parentIds.includes(u.person2Id);
        }))];
        for (const part of [...(u.participants ?? []), ...(u.events ?? []).flatMap(e => e.participants ?? [])]) {
            if (part.personId && !persons[part.personId]) delete part.personId;
        }
    }
    for (const p of Object.values(persons)) {
        for (const ev of p.events ?? []) {
            for (const part of ev.participants ?? []) {
                if (part.personId && !persons[part.personId]) delete part.personId;
            }
        }
    }
}
