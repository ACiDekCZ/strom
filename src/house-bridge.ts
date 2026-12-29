/**
 * The research bridge's routes of house histories (spec 030, part 1): the
 * state (`/status.houses`, features `house*`), the list of houses the
 * research knows (`GET <token>/houses`, read again only on a new `rev`), one
 * house's whole result (`GET <token>/houses/<key|id>`), material and a memory
 * to a house (`POST /houses/material`) and a person's word on a renumbering, a
 * point or "not the same house" (`POST /houses/confirm`). The results live
 * here, in memory, never in the tree's data: what a person said is
 * StromData.houses (src/houses.ts). Simple requests (text/plain JSON, no
 * cookies) like the other writes; replies typed; never throws.
 */

import type { HouseId } from './types.js';
import { BRIDGE_WRITE_MAX_MS, bridgeWrite } from './bridge-write.js';
import {
    cleanText, houseDeviceAllows, researchHypothesisRef, researchPersonRef, houseScopedLinkIs, houseSearchLink, HOUSE_REQUEST_WITH_MAX, isResearchHead, sanitizeHouseEstimate, sanitizeLiveHouses, withAppVersion,
    HOUSE_REGIONS_MAX, houseRegionKey, sanitizeHouseRegions, type HouseFeature, type LiveHouseEstimate, type LiveHouseRegions, type LiveHouses,
} from './research-link.js';
import { writeHeldOfRefusal, type ResearchWriteHeld } from './research-write-held.js';
import type { ResearchHouseNumber } from './houses.js';
import { sanitizeSourceRoute, type SourceRouteInfo } from './source-route.js';

/** The kinds of a region's sources (spec 210), in the order the app shows them. */
export const HOUSE_SOURCE_KINDS = ['address', 'topography', 'cadastre', 'land-registers', 'field-names', 'aerial', 'pictures', 'numbering'] as const;
export type HouseSourceKind = typeof HOUSE_SOURCE_KINDS[number];
/** Who goes through a source: the research's agent, or a person by hand. */
export type HouseSourceWho = 'research' | 'person';
/** A source's language as the research says it (`en`, `pt-BR`), else undefined. */
export const houseSourceLang = (v: unknown): string | undefined =>
    (typeof v === 'string' && /^[a-z]{2,3}(-[A-Za-z]{2})?$/.test(v) ? v : undefined);

/** How long a read may take. */
export const HOUSE_READ_TIMEOUT_MS = 15_000;
/** How long a write may take: the research commits it, after what it works on (src/bridge-write.ts). */
export const HOUSE_WRITE_TIMEOUT_MS = BRIDGE_WRITE_MAX_MS;
/** The most a reply may weigh (a house with a long history stays far below). */
const HOUSE_MAX_BYTES = 4 * 1024 * 1024;
/** The most items of one list kept from a reply. */
const MAX_ITEMS = 2000;

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

// ==================== STATE ====================

/**
 * Whether the research can do this part of house histories (`/status.features`) and it is drawn here: on a device
 * only what the gateway carries (spec 157, `houseDeviceAllows`).
 */
export function houseFeature(features: readonly string[] | null | undefined, name: HouseFeature): boolean {
    return !!features?.includes(name) && houseDeviceAllows(name);
}

/**
 * spec 145 T31 §3.5: the research looked the house's location up and did not find it (`summary.locate`), only when
 * it says `house.locate.notFound`.
 */
export function houseLocateNotFound(row: { summary?: { locate?: 'notFound' } } | null | undefined,
    features: readonly string[] | null | undefined): boolean {
    return row?.summary?.locate === 'notFound' && houseFeature(features, 'house.locate.notFound');
}

/**
 * Is the research's point of a house exact enough (the research's own rule, `summary.locationOk`): a person's or
 * confirmed, or of high or medium certainty; the municipality's point and a guess are not.
 */
export function houseLocationOk(loc: Pick<HouseLocation, 'certainty' | 'confirmed' | 'origin'>): boolean {
    return loc.origin === 'user' || !!loc.confirmed || loc.certainty === 'high' || loc.certainty === 'medium';
}

/** What is known of where a house stands: exactly, only roughly (the municipality's point, a guess), not at all. */
export type HousePointState = 'exact' | 'rough' | 'none';

/**
 * Where a house stands, the one rule of the list's tag, the counts of houses to locate and "Set the location by
 * hand…" (1224): a person's point is exact; one the research looked for and did not find is not, whatever point it
 * has; then the row's `locationOk` (feature `house.locationOk`), the research's point as far as it was read, and an
 * older research's `located` alone, exact as before.
 */
export function housePointState(
    row: { summary?: Pick<HouseSummary, 'located' | 'locationOk' | 'locate'> } | null | undefined,
    features: readonly string[] | null | undefined,
    own: boolean,
    location: HouseLocation | null | undefined,
): HousePointState {
    if (own) return 'exact';
    const s = row?.summary;
    const some: HousePointState = s?.located || location ? 'rough' : 'none';
    if (houseLocateNotFound(row, features)) return some;
    if (s?.locationOk !== undefined && houseFeature(features, 'house.locationOk')) return s.locationOk ? 'exact' : some;
    if (location) return houseLocationOk(location) ? 'exact' : 'rough';
    return s?.located ? 'exact' : 'none';
}

/** spec 145 T31 §3.1: a queued house's place in the queue (`queuePos`), only when the research says `house.queuePos`. */
export function houseQueuePos(row: { state?: string; queuePos?: number } | null | undefined,
    features: readonly string[] | null | undefined): number | null {
    return row?.state === 'queued' && row.queuePos && houseFeature(features, 'house.queuePos') ? row.queuePos : null;
}

/** `/status.houses` of a status: null without the feature `house` or without a valid state. */
export function houseStatus(status: { features?: readonly string[] | null; houses?: LiveHouses | null } | null | undefined): LiveHouses | null {
    return houseFeature(status?.features, 'house') ? status?.houses ?? null : null;
}

// ==================== TYPES ====================

/** How sure the research is (K6.5); a number may be `probable`. */
export type HouseCertainty = 'high' | 'medium' | 'guess' | 'probable';
/** Who wrote an item: the research's agent, or one's own research taken over (§2.8). */
export type HouseOrigin = 'research' | 'import';
/** A house's state: `none` = only material, not researched yet (§4.2). */
export type HouseState = 'none' | 'queued' | 'running' | 'done' | 'waiting' | 'held';
/** What the house's task does: take one's own research over, the house, its town's frame. */
export type HouseWork = 'takeover' | 'house' | 'town';

/** A source of an item: a source of the research (S…), a page of it, or a web address. */
export type HouseSource = { source: string; page?: string } | { url: string };

export interface HousePlace {
    key: string;
    id?: string;
    name: string;
}

/** A question of the house waiting for a person (`question.id`: the task T… that waits; answered the usual way). */
export interface HouseQuestion {
    id: string;
    text: string;
}

/** The counts of a house's result in the list. */
export interface HouseSummary {
    events: number;
    holders: number;
    residents: number;
    unknown: number;
    materials: number;
    passed: number;
    /** spec 145 T9 (`house.located`): the research placed the house on the map; missing = not known (older research). */
    located?: boolean;
    /**
     * 1224 (`house.locationOk`, read through `housePointState`): the point is exact enough; false with `located` =
     * only the municipality's or a guess. Missing = not known (older research).
     */
    locationOk?: boolean;
    /** spec 145 T9 (`house.lookKnown`): the house's look is known; missing = not known (older research). */
    look?: boolean;
    /**
     * A17 (`house.lookImage`): the house itself (not its town) has a picture of its look with a licence and a web
     * address, one its page shows; missing = not known (older research).
     */
    lookImage?: boolean;
    /**
     * spec 145 T14 (`house.picture`): the house's picture the research took over and keeps as its own file (the first
     * stored one), the source of an automatic portrait; missing = none (or an older research). Read it through
     * `housePicture` (the feature checked).
     */
    picture?: HousePicture;
    /** spec 145 T15 (`house.findPicture`): the last look-up of the house's portrait (read through `housePictureSearch`). */
    pictureSearch?: HousePictureSearch;
    /**
     * spec 145 T31 §3.5 (`house.locate.notFound`, read through `houseLocateNotFound`): the research looked the house's
     * location up and did not find it; a person's task (`locateTask`, T…) waits in Awaiting action with the agent's
     * steps (`locateSteps`, plain text in the research's language).
     */
    locate?: 'notFound';
    locateTask?: string;
    locateSteps?: string;
    /** spec 145 T34 (`house.family`): how many open hypotheses of the family of those off the tree the house has. */
    family?: number;
}

/**
 * A house's picture stored in the research (spec 145 T14): its file (I…), the file's SHA-256, when it was taken over;
 * spec 145 T15 (`house.pictureKind`): `kind: 'map'` a view from the map (an orthophoto cut, not a photo), `private`
 * its licence is not known (private use only: out of the app only as a link).
 */
export interface HousePicture {
    file: string;
    sha: string;
    at?: string;
    kind?: 'map';
    private?: true;
}

/** The last look-up of a house's portrait (spec 145 T15 §1, `summary.pictureSearch`): when, whether it found one, its word. */
export interface HousePictureSearch {
    at?: string;
    found: boolean;
    text?: string;
}

/** One row of `GET /houses` (a house with a record, a task or material). */
export interface HouseListRow {
    /** The research's record (A…); none yet for a house known by a task or a material only. */
    id?: string;
    key: HouseId;
    /**
     * Its other keys (feature `house.keys`, research 1219): the key an older research gave it (the first part of the
     * place, "italie|1"), another form of its town one place record names; `/houses/<key>` takes each of them.
     */
    keys?: HouseId[];
    place: HousePlace;
    house: string;
    name?: string;
    /** The house's numbers over time the research found (a renumbering told apart by a person left out). */
    numbers?: HouseRowNumber[];
    state: HouseState;
    at?: string;
    task?: string;
    work?: HouseWork;
    /**
     * The task is the house's look or location, not its history (spec 145 T1: `work: "house", look: true`; spec 208:
     * `lookTask: true`, feature `house.lookTask`, as the row's `look` is the look's state).
     */
    look?: true;
    /**
     * spec 208 (`house.researched`): the house's history was researched, whatever its last task was of; missing says
     * something only with the feature (read through `houseHistoryDone`).
     */
    researched?: true;
    question?: HouseQuestion;
    persons: number;
    years?: { from: number; to: number };
    summary: HouseSummary;
    /** spec 145 T12 (`house.storyState`): the house's story in the list (`story` of the row); missing = not known. */
    storyState?: HouseRowWork<HouseRowStory>;
    /** spec 145 T12 (`house.storyState`): the house's look in the list (`look` of the row, not the task's `look: true`). */
    lookState?: HouseRowWork<HouseRowLook>;
    /** spec 145 T31 §3.1 (`house.queuePos`): a queued row's place in the queue (1 = next), at the time of the answer. */
    queuePos?: number;
}

export type HouseRowStory = 'final' | 'draft';
export type HouseRowLook = 'known' | 'unknown';
/** The state of a live task of a row's story or look (done or dropped: no task). */
export type HouseRowTaskState = 'queued' | 'running' | 'waiting' | 'held';

/** A row's short state of the house's story or look: what is written (null: nothing) and its live task. */
export interface HouseRowWork<S extends string> {
    status: S | null;
    task?: HouseRowTaskState;
    /** The live task of the house's look is taking over its picture (spec 145 T14 §9, `look.picture` of the row). */
    picture?: true;
    /** The live task is looking up the house's portrait (spec 145 T15 §1, `look.find` of the row). */
    find?: true;
}

/** A number of a row of `GET /houses`: `{number, from?, to?, certainty}` (listRow of the research). */
export interface HouseRowNumber extends ResearchHouseNumber {
    certainty?: HouseCertainty;
}

export interface HouseNumberItem extends ResearchHouseNumber {
    id: string;
    certainty?: HouseCertainty;
    sources: HouseSource[];
    /** A renumbering the agent proposes: a person confirms it (`/houses/confirm` `renumber`). */
    proposed?: boolean;
    text?: string;
    /** The day a person confirmed it. */
    confirmed?: string;
}

export interface HouseLocation {
    lat: number;
    lon: number;
    how?: string;
    certainty?: HouseCertainty;
    /** The day a person confirmed the point, null: not confirmed. */
    confirmed: string | null;
    sources: HouseSource[];
    /** 'user': a person put it (in the app or the research). */
    origin?: HouseOrigin | 'user';
}

export type HouseEventKind = 'built' | 'rebuilt' | 'fire' | 'flood' | 'transfer' | 'renumber' | 'demolished' | 'auction' | 'other';

export interface HouseEvent {
    id: string;
    kind: HouseEventKind;
    date?: string;
    text: string;
    certainty?: HouseCertainty;
    sources: HouseSource[];
    origin?: HouseOrigin;
    /** The material it came from (M…/I…). */
    material?: string;
    at?: string;
}

export type HouseHolderHow = 'purchase' | 'inheritance' | 'marriage' | 'auction' | 'allotment' | 'other';

/** How one off the tree may be related to the person of the tree a hypothesis of a house names (spec 145 T34). */
export type HouseFamilyRelation = 'sibling' | 'parent' | 'child' | 'partner' | 'relative';
/** What a hypothesis of a house rests on: the same surname in its time, or a record that names the tie. */
export type HouseFamilyBasis = 'surname' | 'record';
/** How sure the research is of a hypothesis of a house (the houses' own words: high, medium, guess). */
export type HouseFamilyCertainty = 'high' | 'medium' | 'guess';
/** The hypothesis' state (only a person decides one of a house). */
export type HouseFamilyStatus = 'open' | 'decided' | 'abandoned';
/** Its check (a task of the person `to`): `waiting` the task waits for a person's answer (its question in Awaiting action). */
export type HouseFamilyCheckStatus = 'none' | 'queued' | 'running' | 'waiting' | 'done';
/** What its check found: the tie more likely (`up`), less (`down`), or against it (`refuted`: the research proposes to abandon it). */
export type HouseFamilyOutcome = 'up' | 'down' | 'refuted';

/** The check of a hypothesis of a house: its state, its task (T…), when it was done, what it found. */
export interface HouseFamilyCheck {
    status: HouseFamilyCheckStatus;
    task?: string;
    at?: string;
    outcome?: HouseFamilyOutcome;
}

/**
 * spec 145 T34 (`house.family`): a holder or a resident off the tree may be family of a person of the tree — the
 * research's hypothesis (H…) of a tie to `to` (P…). `text` is in the research's language, only the "why" beside the
 * sentence the app makes of `relation`, `to` and `certainty`. Refuted: still open, `proposal: 'abandon'`.
 */
export interface HouseFamily {
    hypothesis: string;
    to: string;
    relation: HouseFamilyRelation;
    basis?: HouseFamilyBasis;
    certainty?: HouseFamilyCertainty;
    text?: string;
    sources: HouseSource[];
    status: HouseFamilyStatus;
    proposal?: 'abandon';
    check: HouseFamilyCheck;
}

/** Why the research takes a row for a person (spec 145 T36): the whole name, the spouse, a fact in this house, one in its town, the years. */
export const HOUSE_SAME_WHY = ['name', 'spouse', 'house', 'town', 'years'] as const;
export type HouseSameWhy = typeof HOUSE_SAME_WHY[number];

/** Who linked a row to its person (spec 145 T36): the research by itself (a sure match) or a person; none: the agent. */
export interface HouseRowLink {
    by: 'research' | 'user';
    at?: string;
    why: HouseSameWhy[];
}

/** A person of the tree a row off the tree may be (spec 145 T36), the likeliest first; only a suggestion. */
export interface HouseRowCandidate {
    person: string;
    why: HouseSameWhy[];
}

/** The most candidates of a row (the research sends 5). */
const MAX_CANDIDATES = 5;

export interface HouseHolder {
    id: string;
    name: string;
    /** The person of the tree (the research's id, P…/I…), when it is one. */
    person?: string;
    from?: string;
    to?: string;
    how?: HouseHolderHow;
    certainty?: HouseCertainty;
    sources: HouseSource[];
    origin?: HouseOrigin;
    /** spec 145 T34: the hypothesis of the family of one off the tree (only without `person`). */
    family?: HouseFamily;
    /** spec 145 T36: who linked the row to `person`, and why. */
    link?: HouseRowLink;
    /** spec 145 T36: the people of the tree the row may be (only without `person`). */
    candidates?: HouseRowCandidate[];
}

export type HouseResidentRole = 'farmer' | 'retired' | 'lodger' | 'servant' | 'tenant' | 'other';

export interface HouseResident {
    id: string;
    name: string;
    person?: string;
    role?: HouseResidentRole;
    from?: string;
    to?: string;
    sources: HouseSource[];
    origin?: HouseOrigin;
    /** spec 145 T34: the hypothesis of the family of one off the tree (only without `person`). */
    family?: HouseFamily;
    /** spec 145 T36: who linked the row to `person`, and why. */
    link?: HouseRowLink;
    /** spec 145 T36: the people of the tree the row may be (only without `person`). */
    candidates?: HouseRowCandidate[];
}

export interface HouseMap {
    id: string;
    kind: string;
    url?: string;
    /** Only a link to open by hand (a site that does not allow reading by an agent). */
    manual?: boolean;
    sheet?: string;
    /** A layer of `/status.houses.layers` (part 2). */
    layer?: string;
    origin?: HouseOrigin;
}

/** A source gone through: found something (`found`), found nothing, or not said (a research taken over). */
export interface HousePassed {
    id: string;
    what: string;
    source?: string;
    url?: string;
    found?: boolean;
    at?: string;
    origin?: HouseOrigin;
    /** One line of what of the list of sources was gone through (spec 145 T5). */
    checklist?: true;
    /** spec 208 K1: how much of the source was read is said in `what` itself, "not found in the part read" too. */
    range?: true;
}

/** A link to go through by hand (`o…`): not gone through yet. */
export interface HouseManual {
    id: string;
    what: string;
    url: string;
    why?: string;
}

export interface HouseUnknown {
    id: string;
    text: string;
    /** The question (Q…/T…) asked of a person, null: none asked. */
    question: string | null;
    /** What of the house's look is not known (spec 145 T1). */
    about?: 'look';
    /** spec 208 K2: a contradiction – the line of what was gone through (`p…`) that says "not found" of what is found elsewhere. */
    against?: string;
    /** The source that contradicts it (`S…`); the one read again is the source of the line `against`. */
    source?: string;
    reread?: HouseReread;
    /** The person settled the contradiction, on that day: nothing is offered of it. */
    settled?: { at?: string };
}

/** The state of a contradiction's reading that is alive. */
export type HouseRereadState = 'queued' | 'running' | 'waiting' | 'held';

/** One reading of a contradiction's source again: the years, whether it found it, and what it says. */
export interface HouseRereadRead {
    at?: string;
    from: number;
    to: number;
    found: boolean;
    text: string;
    source?: string;
    page?: string;
}

/** The reading of a contradiction's source again (spec 208 K2.4, `house.reread`). */
export interface HouseReread {
    /** It may be read again (nothing of it alive, not settled, no archive). */
    offer?: true;
    /** The years it is about, for the dialog. */
    years?: { from: number; to: number };
    state?: HouseRereadState;
    /** The readings done, the oldest first. */
    reads: HouseRereadRead[];
}

export interface HouseArchiveOnly {
    id: string;
    archive: string;
    fond?: string;
    signature?: string;
    what: string;
}

/** Material of a house: a file (I…/M…), one's own research taken over, a memory (text only through material, §4.4). */
export interface HouseMaterial {
    id: string;
    kind: string;
    title?: string;
    text?: string;
    witness?: string;
    file?: string;
    at?: string;
    /** spec 145 T15 (V6): the file's SHA-256 and type, when the material is a file (its thumbnail in the house's materials). */
    sha?: string;
    mime?: string;
}

export interface HouseLook {
    text: string;
    certainty?: HouseCertainty;
    origin?: HouseOrigin;
    images: HouseLookImage[];
}

/**
 * A picture of a house's look (spec 145 T14): its web address, or a file the research keeps. Taken over (stored):
 * `{file, sha, mime, house: true, url, credit?, license?, at, taken: true}`; an overview of the town `house: false`;
 * without `house` an address not taken over.
 */
export interface HouseLookImage {
    url?: string;
    license?: string;
    credit?: string;
    /** The research's file (I…). */
    file?: string;
    /** The file's SHA-256 (64 hex digits), with `file`. */
    sha?: string;
    mime?: string;
    /** The house itself (true) or an overview (false); missing: not known. */
    house?: boolean;
    /** When the picture was taken over. */
    at?: string;
    /** The research took the picture over and keeps it as its file. */
    taken?: true;
    /** spec 145 T15: a view from the map (not a photo). */
    kind?: 'map';
    /** spec 145 T15: its licence is not known, kept for private use only. */
    private?: true;
}

/** What the check of a house's look found next (spec 145 T1): `none` no more automatically. */
export type HouseLookNext = 'material' | 'picture' | 'source' | 'none';

/** The check of a house's look at the end of its research (spec 145 T1). */
export interface HouseLookCheck {
    next: HouseLookNext;
    text: string;
    /** The task of the house's look it made (T…). */
    task?: string;
    at?: string;
    origin?: HouseOrigin;
}

/** A picture of the town under a free licence (its frame, spec 145 T1). */
export interface HouseTownPicture {
    id: string;
    url: string;
    license: string;
    credit?: string;
    /** What it shows. */
    shows: string;
    origin?: HouseOrigin;
}

/** A field name of the town (a mill, a farm, a solitude) with its point (its frame, spec 145 T1). */
export interface HouseFieldName {
    id: string;
    name: string;
    kind?: string;
    lat?: number;
    lon?: number;
    /** The number of the house it lies at. */
    house?: string;
    url?: string;
    source?: string;
    origin?: HouseOrigin;
}

/** The frame of the house's town (its record in the research), when there is one. */
export interface HouseTown {
    /** The town's record in the research (A…); a frame still asked for may come without one. */
    id?: string;
    /** The research's place of the town. */
    place?: { id: string; name?: string };
    text: string;
    passed: HousePassed[];
    manual: HouseManual[];
    archiveOnly: HouseArchiveOnly[];
    maps: HouseMap[];
    unknown: HouseUnknown[];
    /** Its pictures under a free licence (spec 145 T1), when there are any. */
    pictures?: HouseTownPicture[];
    /** Its field names (spec 145 T1), when there are any. */
    fieldNames?: HouseFieldName[];
    /** When the town's frame task was done (a date; true from an older bridge that only said so). */
    done?: string | true;
    task?: string;
    state?: HouseState;
}

/** One of the tree's people a house's story names (the research's id; `died`: the tree has their death). */
export interface HouseStoryPerson {
    id: string;
    died: boolean;
}

/** One version of a house's story (spec 145 T4): its text (paragraphs kept), the facts and sources it rests on, its people. */
export interface HouseStoryText {
    title?: string;
    text: string;
    facts: string[];
    sources: HouseSource[];
    at?: string;
    people: HouseStoryPerson[];
}

/** The task of a house's story: the live one, else the latest (its state as the research says it). */
export interface HouseStoryTask {
    id: string;
    state: string;
}

/**
 * A house's story (`story` of `GET /houses/<ref>`, feature `house.story`): a draft or an approved text (with a new
 * version waiting beside an approved one in `draft`), or none yet while its task is in the queue (`status: null`).
 */
export type HouseStory =
    | (HouseStoryText & { status: 'draft' | 'final'; draft?: HouseStoryText; task?: HouseStoryTask })
    | { status: null; task: HouseStoryTask };

/** Whether a house's research may go further one way: `more` one holder further, `none` nothing further that way. */
export type HouseWindowEdge = 'more' | 'none';
/** The way a house's research is extended: earlier, later, or both (narrowed by the research to the one still open). */
export type HouseExtendDir = 'past' | 'future' | 'both';
/** The state of the live task extending a house's research (`waiting`: it waits for a person's answer). */
export type HouseExtendState = 'queued' | 'running' | 'waiting';

/**
 * spec 145 T35 (`house.window`): the years a house's research went through ("researched 1840–1955"), whether it may
 * go further each way, and its live task extending it. Only a house whose history was researched has one.
 */
export interface HouseWindow {
    from: number;
    to: number;
    past: HouseWindowEdge;
    future: HouseWindowEdge;
    extending?: { dir: HouseExtendDir; status: HouseExtendState; task: string };
}

/** One house's whole result (`GET /houses/<key|id>`, §2.4 with §4.2/§4.4). No `recent`: the app works it out. */
export interface HouseResearch {
    /** The research's record (A…); none yet for a house known by a task or a material only. */
    id?: string;
    key: HouseId;
    /** Its other keys (`keys` of the row, feature `house.keys`). */
    keys?: HouseId[];
    /**
     * The houses of another place its record holds by its key of an older research (research 1219: kept, split
     * only on a person's word).
     */
    joined?: HouseId[];
    place: HousePlace;
    house: string;
    name?: string;
    nameBy?: string;
    state: HouseState;
    at?: string;
    task?: string;
    work?: HouseWork;
    /** The task is the house's look or location (`look: true` or `lookTask: true` beside `work`, spec 145 T1, 208). */
    lookTask?: true;
    /** The house's history was researched, whatever its last task was of (spec 208, `house.researched`). */
    researched?: true;
    question?: HouseQuestion;
    /** The tree's people of the house (the research's ids). */
    persons: string[];
    years?: { from: number; to: number };
    numbers: HouseNumberItem[];
    location?: HouseLocation;
    timeline: HouseEvent[];
    holders: HouseHolder[];
    residents: HouseResident[];
    look?: HouseLook;
    lookCheck?: HouseLookCheck;
    maps: HouseMap[];
    passed: HousePassed[];
    manual: HouseManual[];
    unknown: HouseUnknown[];
    archiveOnly: HouseArchiveOnly[];
    materials: HouseMaterial[];
    /** Items of the timeline (ids) sensitive for outputs (K1.4a). */
    sensitive: string[];
    town?: HouseTown;
    /** Houses joined as the same one. */
    same: { id: string; key: HouseId }[];
    /** The house's story (spec 145 T4; only with `house.story`). */
    story?: HouseStory;
    /** The house's picture stored in the research (`summary.picture` of the detail, spec 145 T14; read through `housePicture`). */
    picture?: HousePicture;
    /** spec 145 T15: the last look-up of the house's portrait (`summary.pictureSearch` of the detail). */
    pictureSearch?: HousePictureSearch;
    /** spec 145 T35 (`house.window`): what its research went through in time; read through `houseWindow`. */
    window?: HouseWindow;
    /** spec 145 T34 (`house.family`): its open hypotheses of the family (`summary.family` of the detail). */
    family?: number;
    /** spec 210 (`house.request.scope`): what of its sources it may be researched for. */
    scope?: HouseScopeInfo;
    rev?: string;
}

/** How a source stands with a house: gone through, read in part, not opened, not reached, or how much was read is not known. */
export const HOUSE_SCOPE_STATES = ['new', 'partial', 'failed', 'left', 'passed', 'unknown'] as const;
export type HouseScopeState = typeof HOUSE_SCOPE_STATES[number];

/** What applies to it now (`route`, `sign`, `why`, `archive`) comes only from a research with `archives.sign.scope`. */
export interface HouseScopeSource extends SourceRouteInfo {
    /** Its id with the house (not the id in the region's list). */
    id: string;
    kind?: HouseSourceKind;
    text: string;
    lang?: string;
    years?: string;
    who: HouseSourceWho;
    state: HouseScopeState;
    /** "Only sources not gone through" takes it. */
    unpassed?: true;
    at?: string;
}

/** The sources of a house's region as they stand with the house, and what a session of them takes (spec 210 §9). */
export interface HouseScopeInfo {
    region?: { key: string; name: string };
    /** Not researched yet; something is left; everything is gone through. */
    default: 'all' | 'unpassed' | 'none';
    counts: { new: number; partial: number; failed: number; left: number; passed: number; unknown: number; person: number };
    sources: HouseScopeSource[];
    estimate: { base: HouseScopeCost; perSource: HouseScopeCost; measured: boolean };
    /** The house is being researched. */
    running?: true;
}
export interface HouseScopeCost { minutes: number; usd?: number }

/** At most this many sources of one house. */
export const HOUSE_SCOPE_MAX = 200;

// ==================== SANITIZING ====================

const ID_RE = /^[A-Za-z0-9_.:-]{1,40}$/;
const KEY_MAX = 400;
const STATES: readonly HouseState[] = ['none', 'queued', 'running', 'done', 'waiting', 'held'];
const WORKS: readonly HouseWork[] = ['takeover', 'house', 'town'];
const CERTAINTIES: readonly HouseCertainty[] = ['high', 'medium', 'guess', 'probable'];
const EVENT_KINDS: readonly HouseEventKind[] = ['built', 'rebuilt', 'fire', 'flood', 'transfer', 'renumber', 'demolished', 'auction', 'other'];
const HOLDER_HOWS: readonly HouseHolderHow[] = ['purchase', 'inheritance', 'marriage', 'auction', 'allotment', 'other'];
const ROLES: readonly HouseResidentRole[] = ['farmer', 'retired', 'lodger', 'servant', 'tenant', 'other'];
const LOOK_NEXT: readonly HouseLookNext[] = ['material', 'picture', 'source', 'none'];
const FAMILY_RELATIONS: readonly HouseFamilyRelation[] = ['sibling', 'parent', 'child', 'partner', 'relative'];
const FAMILY_CERTAINTIES: readonly HouseFamilyCertainty[] = ['high', 'medium', 'guess'];
const FAMILY_STATUSES: readonly HouseFamilyStatus[] = ['open', 'decided', 'abandoned'];
const FAMILY_CHECKS: readonly HouseFamilyCheckStatus[] = ['none', 'queued', 'running', 'waiting', 'done'];
const FAMILY_OUTCOMES: readonly HouseFamilyOutcome[] = ['up', 'down', 'refuted'];
const EXTEND_DIRS: readonly HouseExtendDir[] = ['past', 'future', 'both'];
const EXTEND_STATES: readonly HouseExtendState[] = ['queued', 'running', 'waiting'];
const WINDOW_EDGES: readonly HouseWindowEdge[] = ['more', 'none'];

const idOf = (v: unknown): string | undefined => (typeof v === 'string' && ID_RE.test(v) ? v : undefined);
export const text = (v: unknown, max = 2000): string | undefined => {
    const t = cleanText(v, max);
    return t ? t : undefined;
};
export const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | undefined => (list.includes(v as T) ? v as T : undefined);
const keyOf = (v: unknown): HouseId | undefined =>
    typeof v === 'string' && v.includes('|') && v.length <= KEY_MAX && v === v.trim() ? v : undefined;
/** A list of keys (`keys`, `joined`): valid, without repeats or the house's own key; none = undefined. */
const keysOf = (v: unknown, own: HouseId): HouseId[] | undefined => {
    if (!Array.isArray(v)) return undefined;
    const out = [...new Set(v.slice(0, 200).map(keyOf).filter((k): k is HouseId => !!k && k !== own))];
    return out.length ? out : undefined;
};
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000_000 ? v : 0);
export const isoDay = (v: unknown): string | undefined => (typeof v === 'string' && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(v) ? v : undefined);
const date = (v: unknown): string | undefined => text(v, 40);
const httpUrl = (v: unknown): string | undefined => {
    if (typeof v !== 'string' || v.length > 2000) return undefined;
    try {
        const u = new URL(v);
        return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined;
    } catch {
        return undefined;
    }
};
const origin = (v: unknown): HouseOrigin | undefined => oneOf(v, ['research', 'import'] as const);

export function list<T>(v: unknown, item: (r: Record<string, unknown>) => T | null): T[] {
    if (!Array.isArray(v)) return [];
    const out: T[] = [];
    for (const x of v.slice(0, MAX_ITEMS)) {
        const r = asRecord(x);
        const it = r ? item(r) : null;
        if (it) out.push(it);
    }
    return out;
}

function sources(v: unknown): HouseSource[] {
    if (!Array.isArray(v)) return [];
    const out: HouseSource[] = [];
    for (const x of v.slice(0, 200)) {
        if (typeof x === 'string') {
            const id = idOf(x);
            if (id) out.push({ source: id });
            continue;
        }
        const r = asRecord(x);
        if (!r) continue;
        const url = httpUrl(r.url);
        const source = idOf(r.source);
        if (source) out.push({ source, ...(text(r.page, 200) ? { page: text(r.page, 200)! } : {}) });
        else if (url) out.push({ url });
    }
    return out;
}

export const opt = <K extends string, V>(k: K, v: V | undefined): { [P in K]?: V } =>
    (v === undefined ? {} : { [k]: v } as { [P in K]?: V });
const nonEmpty = <T>(xs: T[]): T[] | undefined => (xs.length ? xs : undefined);

function place(v: unknown): HousePlace | null {
    const r = asRecord(v);
    const key = typeof r?.key === 'string' && r.key.length <= KEY_MAX ? r.key : undefined;
    const name = text(r?.name, 400);
    if (!r || key === undefined || !name) return null;
    return { key, ...opt('id', idOf(r.id)), name };
}

function years(v: unknown): { from: number; to: number } | undefined {
    const r = asRecord(v);
    const ok = (y: unknown): y is number => typeof y === 'number' && Number.isInteger(y) && y > 0 && y < 3000;
    return r && ok(r.from) && ok(r.to) && r.from <= r.to ? { from: r.from, to: r.to } : undefined;
}

function question(v: unknown): HouseQuestion | undefined {
    const r = asRecord(v);
    const id = idOf(r?.id);
    const t = text(r?.text, 1000);
    return id && t ? { id, text: t } : undefined;
}

function passed(r: Record<string, unknown>): HousePassed | null {
    const id = idOf(r.id);
    const what = text(r.what, 1000);
    if (!id || !what) return null;
    return {
        id, what, ...opt('source', idOf(r.source)), ...opt('url', httpUrl(r.url)),
        ...opt('found', typeof r.found === 'boolean' ? r.found : undefined), ...opt('at', isoDay(r.at)), ...opt('origin', origin(r.origin)),
        ...opt('checklist', r.checklist === true ? true as const : undefined),
        ...opt('range', asRecord(r.range) ? true as const : undefined),
    };
}

function manual(r: Record<string, unknown>): HouseManual | null {
    const id = idOf(r.id);
    const what = text(r.what, 1000);
    const url = httpUrl(r.url);
    return id && what && url ? { id, what, url, ...opt('why', text(r.why, 1000)) } : null;
}

const REREAD_STATES = ['queued', 'running', 'waiting', 'held'] as const;

function rereadRead(r: Record<string, unknown>): HouseRereadRead | null {
    const y = years(r);
    const said = text(r.text, 2000);
    if (!y || !said || typeof r.found !== 'boolean') return null;
    return { ...opt('at', isoDay(r.at)), from: y.from, to: y.to, found: r.found, text: said, ...opt('source', idOf(r.source)), ...opt('page', text(r.page, 200)) };
}

function rereadOf(v: unknown): HouseReread | undefined {
    const r = asRecord(v);
    if (!r) return undefined;
    return {
        ...opt('offer', r.offer === true ? true as const : undefined), ...opt('years', years(r.years)),
        ...opt('state', oneOf(r.state, REREAD_STATES)), reads: list(r.reads, rereadRead),
    };
}

function unknownItem(r: Record<string, unknown>): HouseUnknown | null {
    const id = idOf(r.id);
    const t = text(r.text, 1000);
    if (!id || !t) return null;
    const against = idOf(r.against);
    const settled = against ? asRecord(r.settled) : null;
    return {
        id, text: t, question: idOf(r.question) ?? null, ...opt('about', r.about === 'look' ? 'look' as const : undefined),
        ...(against ? { against, ...opt('source', idOf(r.source)), ...opt('reread', rereadOf(r.reread)) } : {}),
        ...(settled ? { settled: { ...opt('at', isoDay(settled.at)) } } : {}),
    };
}

function archiveOnly(r: Record<string, unknown>): HouseArchiveOnly | null {
    const id = idOf(r.id);
    const archive = text(r.archive, 400);
    const what = text(r.what, 1000);
    if (!id || !archive || !what) return null;
    return { id, archive, ...opt('fond', text(r.fond, 400)), ...opt('signature', text(r.signature, 200)), what };
}

function mapItem(r: Record<string, unknown>): HouseMap | null {
    const id = idOf(r.id);
    const kind = text(r.kind, 40);
    const url = httpUrl(r.url);
    const layer = idOf(r.layer);
    if (!id || !kind || (!url && !layer)) return null;
    return {
        id, kind, ...opt('url', url), ...opt('manual', r.manual === true ? true : undefined), ...opt('sheet', text(r.sheet, 200)),
        ...opt('layer', layer), ...opt('origin', origin(r.origin)),
    };
}

function material(r: Record<string, unknown>): HouseMaterial | null {
    const id = idOf(r.id);
    const kind = text(r.kind, 40);
    if (!id || !kind) return null;
    return {
        id, kind, ...opt('title', text(r.title, 400)), ...opt('text', text(r.text, 20_000)), ...opt('witness', text(r.witness, 400)),
        ...opt('file', text(r.file, 400)), ...opt('at', isoDay(r.at)),
        ...opt('sha', r.file && typeof r.sha === 'string' && SHA_RE.test(r.sha) ? r.sha : undefined),
        ...opt('mime', r.file && typeof r.mime === 'string' && ANY_MIME_RE.test(r.mime) ? r.mime : undefined),
    };
}

function numberItem(r: Record<string, unknown>): HouseNumberItem | null {
    const id = idOf(r.id);
    const number = text(r.number, 100);
    if (!id || !number) return null;
    const proposal = asRecord(r.proposal);
    const proposed = r.proposed === true || !!proposal;
    return {
        id, number, ...opt('from', date(r.from)), ...opt('to', date(r.to)), ...opt('certainty', oneOf(r.certainty, CERTAINTIES)),
        sources: sources(r.sources ?? proposal?.sources),
        ...opt('proposed', proposed ? true : undefined), ...opt('text', text(r.text ?? proposal?.text, 1000)),
        ...opt('confirmed', isoDay(r.confirmed)),
    };
}

function location(v: unknown): HouseLocation | undefined {
    const r = asRecord(v);
    if (!r || typeof r.lat !== 'number' || typeof r.lon !== 'number' || !Number.isFinite(r.lat) || !Number.isFinite(r.lon)
        || Math.abs(r.lat) > 90 || Math.abs(r.lon) > 180) return undefined;
    return {
        lat: r.lat, lon: r.lon, ...opt('how', text(r.how, 40)), ...opt('certainty', oneOf(r.certainty, CERTAINTIES)),
        confirmed: isoDay(r.confirmed) ?? null, sources: sources(r.sources),
        ...opt('origin', r.origin === 'user' ? 'user' as const : origin(r.origin)),
    };
}

function look(v: unknown): HouseLook | undefined {
    const r = asRecord(v);
    const t = text(r?.text, 4000);
    if (!r || !t) return undefined;
    return {
        text: t, ...opt('certainty', oneOf(r.certainty, CERTAINTIES)), ...opt('origin', origin(r.origin)),
        images: list(r.images, lookImage),
    };
}

const SHA_RE = /^[0-9a-f]{64}$/;
const FILE_RE = /^I\d{1,9}$/;
const MIME_RE = /^image\/[a-z0-9.+-]{1,40}$/;
const ANY_MIME_RE = /^[a-z]{1,20}\/[a-z0-9.+-]{1,60}$/;

/** A picture of a house's look, checked (spec 145 T14); null: neither a web address nor a file. */
export function lookImage(i: Record<string, unknown>): HouseLookImage | null {
    const url = httpUrl(i.url);
    const file = text(i.file, 400);
    if (!url && !file) return null;
    const sha = typeof i.sha === 'string' && SHA_RE.test(i.sha) ? i.sha : undefined;
    const mime = typeof i.mime === 'string' && MIME_RE.test(i.mime) ? i.mime : undefined;
    return {
        ...opt('url', url), ...opt('license', text(i.license, 200)), ...opt('credit', text(i.credit, 400)), ...opt('file', file),
        ...opt('sha', file ? sha : undefined), ...opt('mime', file ? mime : undefined),
        ...opt('house', typeof i.house === 'boolean' ? i.house : undefined), ...opt('at', date(i.at)),
        ...opt('taken', i.taken === true && file && sha ? true as const : undefined),
        ...opt('kind', i.kind === 'map' ? 'map' as const : undefined), ...opt('private', i.private === true ? true as const : undefined),
    };
}

/** `summary.picture` checked (spec 145 T14): a file (I…) with its SHA-256; anything else none. */
function summaryPicture(v: unknown): HousePicture | undefined {
    const r = asRecord(v);
    if (!r || typeof r.file !== 'string' || !FILE_RE.test(r.file) || typeof r.sha !== 'string' || !SHA_RE.test(r.sha)) return undefined;
    return {
        file: r.file, sha: r.sha, ...opt('at', date(r.at)),
        ...opt('kind', r.kind === 'map' ? 'map' as const : undefined), ...opt('private', r.private === true ? true as const : undefined),
    };
}

/** `summary.pictureSearch` checked (spec 145 T15): `found` a boolean, else none. */
function pictureSearch(v: unknown): HousePictureSearch | undefined {
    const r = asRecord(v);
    if (!r || typeof r.found !== 'boolean') return undefined;
    return { found: r.found, ...opt('at', date(r.at)), ...opt('text', text(r.text, 1000)) };
}

function lookCheck(v: unknown): HouseLookCheck | undefined {
    const r = asRecord(v);
    const next = oneOf(r?.next, LOOK_NEXT);
    const t = text(r?.text, 1000);
    if (!r || !next || !t) return undefined;
    return { next, text: t, ...opt('task', idOf(r.task)), ...opt('at', date(r.at)), ...opt('origin', origin(r.origin)) };
}

/** A picture of the town: only with its web address and its licence (none: not shown). */
function picture(r: Record<string, unknown>): HouseTownPicture | null {
    const id = idOf(r.id);
    const url = httpUrl(r.url);
    const license = text(r.license, 200);
    const shows = text(r.shows, 1000);
    if (!id || !url || !license || !shows) return null;
    return { id, url, license, ...opt('credit', text(r.credit, 400)), shows, ...opt('origin', origin(r.origin)) };
}

function fieldName(r: Record<string, unknown>): HouseFieldName | null {
    const id = idOf(r.id);
    const name = text(r.name, 200);
    if (!id || !name) return null;
    const coord = (v: unknown, max: number): number | undefined =>
        typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max ? v : undefined;
    const lat = coord(r.lat, 90);
    const lon = coord(r.lon, 180);
    const point = lat !== undefined && lon !== undefined;
    return {
        id, name, ...opt('kind', text(r.kind, 100)), ...opt('lat', point ? lat : undefined), ...opt('lon', point ? lon : undefined),
        ...opt('house', text(r.house, 100)), ...opt('url', httpUrl(r.url)), ...opt('source', idOf(r.source)), ...opt('origin', origin(r.origin)),
    };
}

function town(v: unknown): HouseTown | undefined {
    const r = asRecord(v);
    if (!r) return undefined;
    const id = idOf(r.id);
    const pr = asRecord(r.place);
    const placeId = idOf(pr ? pr.id : r.place);
    const townPlace = placeId ? { id: placeId, ...opt('name', text(pr?.name, 200)) } : undefined;
    const task = idOf(r.task);
    // A record (A…), its place or its task: something to show; anything else is not a town's frame.
    if (!id && !townPlace && !task) return undefined;
    const done = isoDay(r.done) ?? (r.done === true ? true : undefined);
    return {
        ...opt('id', id), ...opt('place', townPlace), text: text(r.text, 4000) ?? '',
        passed: list(r.passed, passed), manual: list(r.manual, manual), archiveOnly: list(r.archiveOnly, archiveOnly),
        maps: list(r.maps, mapItem), unknown: list(r.unknown, unknownItem),
        ...opt('pictures', nonEmpty(list(r.pictures, picture))), ...opt('fieldNames', nonEmpty(list(r.fieldNames, fieldName))),
        ...opt('done', done), ...opt('task', task), ...opt('state', oneOf(r.state, STATES)),
    };
}

/**
 * A holder's or a resident's hypothesis of the family (spec 145 T34), checked: without its hypothesis (H…), its person
 * (P…), a known relation or state none; an unknown basis, certainty, proposal or outcome left out, an unknown state
 * of the check `none`.
 */
export function sanitizeHouseFamily(v: unknown): HouseFamily | undefined {
    const r = asRecord(v);
    const hypothesis = researchHypothesisRef(r?.hypothesis);
    const to = researchPersonRef(r?.to);
    const relation = oneOf(r?.relation, FAMILY_RELATIONS);
    const status = oneOf(r?.status, FAMILY_STATUSES);
    if (!r || !hypothesis || !to || !relation || !status) return undefined;
    const c = asRecord(r.check);
    const checkStatus = oneOf(c?.status, FAMILY_CHECKS) ?? 'none';
    return {
        hypothesis, to, relation, ...opt('basis', oneOf(r.basis, ['surname', 'record'] as const)),
        ...opt('certainty', oneOf(r.certainty, FAMILY_CERTAINTIES)), ...opt('text', text(r.text, 2000)), sources: sources(r.sources),
        status, ...opt('proposal', r.proposal === 'abandon' ? 'abandon' as const : undefined),
        check: {
            status: checkStatus, ...opt('task', idOf(c?.task)), ...opt('at', date(c?.at)),
            ...opt('outcome', oneOf(c?.outcome, FAMILY_OUTCOMES)),
        },
    };
}

/** The known reasons of a match, each once, in the app's order (an unknown one left out). */
function sameWhy(v: unknown): HouseSameWhy[] {
    return Array.isArray(v) ? HOUSE_SAME_WHY.filter(w => v.includes(w)) : [];
}

/** The parts of a holder's or a resident's row that hang on its person (spec 145 T34, T36), checked. */
function rowPersonParts(h: Record<string, unknown>): Pick<HouseHolder, 'person' | 'family' | 'link' | 'candidates'> {
    const person = idOf(h.person);
    if (person) {
        const l = asRecord(h.link);
        const by = oneOf(l?.by, ['research', 'user'] as const);
        return { person, ...(l && by ? { link: { by, ...opt('at', isoDay(l.at)), why: sameWhy(l.why) } } : {}) };
    }
    const candidates: HouseRowCandidate[] = [];
    for (const x of Array.isArray(h.candidates) ? h.candidates : []) {
        const r = asRecord(x);
        const p = researchPersonRef(r?.person);
        if (!r || !p || candidates.some(k => k.person === p)) continue;
        candidates.push({ person: p, why: sameWhy(r.why) });
        if (candidates.length === MAX_CANDIDATES) break;
    }
    return { ...opt('family', sanitizeHouseFamily(h.family)), ...(candidates.length ? { candidates } : {}) };
}

/**
 * A house's window in time (spec 145 T35), checked: years from–to (from ≤ to) and each edge `more` or `none` (an
 * unknown edge `none`: nothing offered that way); the extending task only with a known way, state and task.
 */
export function sanitizeHouseWindow(v: unknown): HouseWindow | undefined {
    const r = asRecord(v);
    const span = years(r);
    if (!r || !span) return undefined;
    const e = asRecord(r.extending);
    const dir = oneOf(e?.dir, EXTEND_DIRS);
    const status = oneOf(e?.status, EXTEND_STATES);
    const task = idOf(e?.task);
    return {
        ...span, past: oneOf(r.past, WINDOW_EDGES) ?? 'none', future: oneOf(r.future, WINDOW_EDGES) ?? 'none',
        ...opt('extending', dir && status && task ? { dir, status, task } : undefined),
    };
}

/** A count of `summary.family`: a whole number, else none (an older research). */
const familyCount = (v: unknown): number | undefined =>
    (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000_000 ? v : undefined);

/** A number of a list row: an object as the research sends it (a bare text, as an older bridge did, is its number). */
function rowNumber(v: unknown): HouseRowNumber | null {
    if (typeof v === 'string') {
        const number = text(v, 100);
        return number ? { number } : null;
    }
    const r = asRecord(v);
    const number = text(r?.number, 100);
    if (!r || !number) return null;
    return { number, ...opt('from', date(r.from)), ...opt('to', date(r.to)), ...opt('certainty', oneOf(r.certainty, CERTAINTIES)) };
}

const ROW_TASK_STATES: readonly HouseRowTaskState[] = ['queued', 'running', 'waiting', 'held'];

/** A row's `story` / `look` (spec 145 T12), checked: an unknown status is nothing, an unknown task state no task. */
function rowWork<S extends string>(v: unknown, statuses: readonly S[]): HouseRowWork<S> | undefined {
    const r = asRecord(v);
    if (!r) return undefined;
    const status = oneOf(r.status, statuses) ?? null;
    const task = oneOf(asRecord(r.task)?.state, ROW_TASK_STATES);
    if (!status && !task) return undefined;
    return {
        status, ...opt('task', task), ...opt('picture', task && r.picture === true ? true as const : undefined),
        ...opt('find', task && r.find === true ? true as const : undefined),
    };
}

/** A row of `GET /houses`, checked; null: not a house the app can show. */
export function sanitizeHouseRow(value: unknown): HouseListRow | null {
    const r = asRecord(value);
    const id = idOf(r?.id);
    const key = keyOf(r?.key);
    const p = place(r?.place);
    const house = text(r?.house, 200);
    const state = oneOf(r?.state, STATES);
    if (!r || !key || !p || !house || !state) return null;
    const s = asRecord(r.summary) ?? {};
    const numbers = Array.isArray(r.numbers) ? r.numbers.slice(0, MAX_ITEMS).map(rowNumber).filter((n): n is HouseRowNumber => !!n) : undefined;
    return {
        ...opt('id', id), key, ...opt('keys', keysOf(r.keys, key)), place: p, house, ...opt('name', text(r.name, 200)),
        ...opt('numbers', numbers?.length ? numbers : undefined), state,
        ...opt('at', isoDay(r.at)), ...opt('task', idOf(r.task)), ...opt('work', oneOf(r.work, WORKS)),
        ...opt('look', r.work === 'house' && (r.look === true || r.lookTask === true) ? true as const : undefined),
        ...opt('researched', r.researched === true ? true as const : undefined), ...opt('question', question(r.question)),
        persons: count(r.persons), ...opt('years', years(r.years)),
        summary: {
            events: count(s.events), holders: count(s.holders), residents: count(s.residents),
            unknown: count(s.unknown), materials: count(s.materials), passed: count(s.passed),
            ...opt('located', typeof s.located === 'boolean' ? s.located : undefined),
            ...opt('locationOk', typeof s.locationOk === 'boolean' ? s.locationOk : undefined),
            ...opt('look', typeof s.look === 'boolean' ? s.look : undefined),
            ...opt('lookImage', typeof s.lookImage === 'boolean' ? s.lookImage : undefined),
            ...opt('picture', summaryPicture(s.picture)),
            ...opt('pictureSearch', pictureSearch(s.pictureSearch)),
            ...(s.locate === 'notFound' ? {
                locate: 'notFound' as const, ...opt('locateTask', idOf(s.locateTask)), ...opt('locateSteps', text(s.locateSteps, 1000)),
            } : {}),
            ...opt('family', familyCount(s.family)),
        },
        ...opt('storyState', rowWork(r.story, ['final', 'draft'] as const)),
        ...opt('lookState', rowWork(r.look, ['known', 'unknown'] as const)),
        ...opt('queuePos', state === 'queued' && Number.isSafeInteger(r.queuePos) && (r.queuePos as number) >= 1 ? r.queuePos as number : undefined),
    };
}

/** A story's text: its line breaks and paragraphs kept, control characters out, at most `max` characters. */
function storyText(v: unknown, max = 40_000): string | undefined {
    if (typeof v !== 'string') return undefined;
    // eslint-disable-next-line no-control-regex
    const t = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ')
        .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!t) return undefined;
    if (t.length <= max) return t;
    const cut = /[\uD800-\uDBFF]/.test(t[max - 2] ?? '') ? max - 2 : max - 1;
    return t.slice(0, cut) + '…';
}

function storyVersion(v: unknown): HouseStoryText | undefined {
    const r = asRecord(v);
    const t = storyText(r?.text);
    if (!r || !t) return undefined;
    const facts = Array.isArray(r.facts) ? [...new Set(r.facts.slice(0, 500).map(idOf).filter((x): x is string => !!x))] : [];
    const people = list(r.people, x => {
        const id = idOf(x.id);
        return id ? { id, died: x.died === true } : null;
    });
    return { ...opt('title', text(r.title, 300)), text: t, facts, sources: sources(r.sources), ...opt('at', isoDay(typeof r.at === 'string' ? r.at.slice(0, 10) : r.at)), people };
}

function storyTask(v: unknown): HouseStoryTask | undefined {
    const r = asRecord(v);
    const id = idOf(r?.id);
    const state = typeof r?.state === 'string' && /^[a-z-]{1,20}$/.test(r.state) ? r.state : undefined;
    return id && state ? { id, state } : undefined;
}

/** The house's story as the research sends it; unknown fields left out, nothing for what cannot be read. */
export function sanitizeHouseStory(v: unknown): HouseStory | undefined {
    const r = asRecord(v);
    if (!r) return undefined;
    const task = storyTask(r.task);
    if (r.status === null || r.status === undefined) return task ? { status: null, task } : undefined;
    const status = oneOf(r.status, ['draft', 'final'] as const);
    const own = storyVersion(r);
    if (!status || !own) return task ? { status: null, task } : undefined;
    // A new version waits only beside an approved text.
    const draft = status === 'final' ? storyVersion(r.draft) : undefined;
    return { status, ...own, ...opt('draft', draft), ...opt('task', task) };
}

/** One house's whole result, checked (the detail itself or `{house: …}` of a write's reply); null: none. */
const scopeCost = (v: unknown): HouseScopeCost | null => {
    const r = asRecord(v);
    const n = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 100_000 ? x : undefined);
    const minutes = n(r?.minutes);
    return minutes === undefined ? null : { minutes, ...opt('usd', n(r?.usd)) };
};

/** The scope of a house, checked: a bad source is dropped, not the rest; undefined: none (the dialog stays as before). */
export function sanitizeHouseScope(value: unknown): HouseScopeInfo | undefined {
    const r = asRecord(value);
    const first = oneOf(r?.default, ['all', 'unpassed', 'none'] as const);
    const counts = asRecord(r?.counts);
    const estimate = asRecord(r?.estimate);
    const base = scopeCost(estimate?.base);
    const perSource = scopeCost(estimate?.perSource);
    if (!r || !first || !counts || !base || !perSource || !Array.isArray(r.sources)) return undefined;
    const n = (k: string): number => { const v = counts[k]; return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100_000 ? v : 0; };
    const region = asRecord(r.region);
    const key = houseRegionKey(region?.key);
    const name = text(region?.name, 80);
    const seen = new Set<string>();
    const sources = r.sources.slice(0, HOUSE_SCOPE_MAX).map((v): HouseScopeSource | null => {
        const s = asRecord(v);
        const id = typeof s?.id === 'string' && /^[^\s\u0000-\u001f]{1,400}$/u.test(s.id) ? s.id : null;
        // The research's limit counts characters, a cut here UTF-16 units: a text within it is never cut.
        const words = text(s?.text, 2000);
        const state = oneOf(s?.state, HOUSE_SCOPE_STATES);
        if (!s || !id || !words || !state || seen.has(id)) return null;
        seen.add(id);
        return {
            id, ...opt('kind', oneOf(s.kind, HOUSE_SOURCE_KINDS)), text: words, ...opt('lang', houseSourceLang(s.lang)), ...opt('years', text(s.years, 200)),
            who: s.who === 'person' ? 'person' : 'research', state, ...sanitizeSourceRoute(s),
            ...(s.unpassed === true && s.who !== 'person' ? { unpassed: true as const } : {}), ...opt('at', isoDay(s.at)),
        };
    }).filter((s): s is HouseScopeSource => !!s);
    return {
        ...(key && name ? { region: { key, name } } : {}), default: first,
        counts: { new: n('new'), partial: n('partial'), failed: n('failed'), left: n('left'), passed: n('passed'), unknown: n('unknown'), person: n('person') },
        sources, estimate: { base, perSource, measured: estimate?.measured === true },
        ...(r.running === true ? { running: true as const } : {}),
    };
}

export function sanitizeHouseResearch(value: unknown): HouseResearch | null {
    const outer = asRecord(value);
    const r = outer && asRecord(outer.house) && !keyOf(outer.key) ? asRecord(outer.house)! : outer;
    const id = idOf(r?.id);
    const key = keyOf(r?.key);
    const p = place(r?.place);
    const house = text(r?.house, 200);
    const state = oneOf(r?.state, STATES);
    if (!r || !key || !p || !house || !state) return null;
    const timeline = list(r.timeline, e => {
        const eid = idOf(e.id);
        const t = text(e.text, 4000);
        if (!eid || !t) return null;
        return {
            id: eid, kind: oneOf(e.kind, EVENT_KINDS) ?? 'other', ...opt('date', date(e.date)), text: t,
            ...opt('certainty', oneOf(e.certainty, CERTAINTIES)), sources: sources(e.sources), ...opt('origin', origin(e.origin)),
            ...opt('material', idOf(e.material)), ...opt('at', isoDay(e.at)),
        } satisfies HouseEvent;
    });
    const holders = list(r.holders, h => {
        const hid = idOf(h.id);
        const name = text(h.name, 400);
        if (!hid || !name) return null;
        return {
            id: hid, name, ...rowPersonParts(h), ...opt('from', date(h.from)), ...opt('to', date(h.to)),
            ...opt('how', oneOf(h.how, HOLDER_HOWS)), ...opt('certainty', oneOf(h.certainty, CERTAINTIES)),
            sources: sources(h.sources), ...opt('origin', origin(h.origin)),
        } satisfies HouseHolder;
    });
    const residents = list(r.residents, h => {
        const hid = idOf(h.id);
        const name = text(h.name, 400);
        if (!hid || !name) return null;
        return {
            id: hid, name, ...rowPersonParts(h), ...opt('role', oneOf(h.role, ROLES)),
            ...opt('from', date(h.from)), ...opt('to', date(h.to)), sources: sources(h.sources), ...opt('origin', origin(h.origin)),
        } satisfies HouseResident;
    });
    const persons = Array.isArray(r.persons) ? r.persons.map(idOf).filter((x): x is string => !!x) : [];
    const timelineIds = new Set(timeline.map(e => e.id));
    const sensitive = Array.isArray(r.sensitive)
        ? [...new Set(r.sensitive.map(idOf).filter((x): x is string => !!x && timelineIds.has(x)))] : [];
    return {
        ...opt('id', id), key, ...opt('keys', keysOf(r.keys, key)), ...opt('joined', keysOf(r.joined, key)),
        place: p, house, ...opt('name', text(r.name, 200)), ...opt('nameBy', text(r.nameBy, 40)), state,
        ...opt('at', isoDay(r.at)), ...opt('task', idOf(r.task)), ...opt('work', oneOf(r.work, WORKS)),
        ...opt('lookTask', r.work === 'house' && (r.look === true || r.lookTask === true) ? true as const : undefined),
        ...opt('researched', r.researched === true ? true as const : undefined), ...opt('question', question(r.question)),
        persons, ...opt('years', years(r.years)),
        numbers: list(r.numbers, numberItem), ...opt('location', location(r.location)),
        timeline, holders, residents, ...opt('look', look(r.look)), ...opt('lookCheck', lookCheck(r.lookCheck)),
        maps: list(r.maps, mapItem), passed: list(r.passed, passed), manual: list(r.manual, manual),
        unknown: list(r.unknown, unknownItem), archiveOnly: list(r.archiveOnly, archiveOnly), materials: list(r.materials, material),
        sensitive, ...opt('town', town(r.town)),
        same: list(r.same, x => {
            const sid = idOf(x.id);
            const skey = keyOf(x.key);
            return sid && skey ? { id: sid, key: skey } : null;
        }),
        ...opt('story', sanitizeHouseStory(r.story)),
        ...opt('picture', summaryPicture(asRecord(r.summary)?.picture)),
        ...opt('pictureSearch', pictureSearch(asRecord(r.summary)?.pictureSearch)),
        ...opt('window', sanitizeHouseWindow(r.window)),
        ...opt('family', familyCount(asRecord(r.summary)?.family)),
        ...opt('scope', sanitizeHouseScope(r.scope)),
        ...opt('rev', typeof outer?.rev === 'string' && outer.rev.length <= 80 ? outer.rev : typeof r.rev === 'string' && r.rev.length <= 80 ? r.rev : undefined),
    };
}

// ==================== CACHE ====================

/**
 * The results read in this session, by the house's key; a key that changed
 * (the town's or the house's text written another way) while its id stayed is
 * the same house: its result moves to the new key. A house is found by its
 * other keys too (`keys`, feature `house.keys`: the key an older research gave
 * it); a house's own key wins over another's other key.
 */
export class HouseResearchCache {
    private byKey = new Map<HouseId, HouseResearch>();
    private keyOfId = new Map<string, HouseId>();
    private keyOfAlias = new Map<HouseId, HouseId>();
    list: { rev: string; houses: HouseListRow[] } | null = null;
    /** The towns of the towns' frame tasks met (task T… → the town's name; spec 030 §14: the queue names them). */
    readonly townTasks = new Map<string, string>();

    get(keyOrId: string): HouseResearch | undefined {
        return this.byKey.get(keyOrId) ?? this.byKey.get(this.keyOfId.get(keyOrId) ?? '')
            ?? this.byKey.get(this.keyOfAlias.get(keyOrId) ?? '');
    }

    put(house: HouseResearch): void {
        const was = house.id ? this.keyOfId.get(house.id) : undefined;
        if (was !== undefined && was !== house.key) this.byKey.delete(was);
        const other = this.byKey.get(house.key);
        if (other?.id && other.id !== house.id) this.keyOfId.delete(other.id);
        this.byKey.set(house.key, house);
        if (house.id) this.keyOfId.set(house.id, house.key);
        for (const k of house.keys ?? []) this.keyOfAlias.set(k, house.key);
        if (house.town?.task) this.townTasks.set(house.town.task, house.town.place?.name || house.place.name);
    }

    /** A new list: the rows' keys carry the results read under an old key of the same id. */
    putList(rev: string, houses: HouseListRow[]): void {
        this.list = { rev, houses };
        for (const row of houses) for (const k of row.keys ?? []) this.keyOfAlias.set(k, row.key);
        for (const row of houses) {
            const was = row.id ? this.keyOfId.get(row.id) : undefined;
            if (was === undefined || was === row.key) continue;
            const h = this.byKey.get(was);
            if (h) this.put({ ...h, key: row.key });
        }
    }

    clear(): void {
        this.byKey.clear();
        this.keyOfId.clear();
        this.keyOfAlias.clear();
        this.townTasks.clear();
        this.list = null;
    }
}

/**
 * The rows of `GET /houses` by their key, and by their other keys (`keys`, feature `house.keys`) where no row has
 * that key of its own: a house of the tree under the key an older research gave finds its row.
 */
export function houseRowIndex(rows: readonly HouseListRow[]): Map<string, HouseListRow> {
    const out = new Map<string, HouseListRow>(rows.map(r => [r.key, r]));
    for (const r of rows) for (const k of r.keys ?? []) if (!out.has(k)) out.set(k, r);
    return out;
}

const caches = new Map<string, HouseResearchCache>();

/** The cache of one bridge (`base`: its address with its token). */
export function houseCache(base: string): HouseResearchCache {
    let c = caches.get(base);
    if (!c) {
        c = new HouseResearchCache();
        caches.set(base, c);
    }
    return c;
}

/** Forget every result (a research unlinked, tests). */
export function clearHouseCaches(): void {
    caches.clear();
}

// ==================== READ ====================

export const TIMED_OUT = '\u0000timeout';
const TOO_BIG = '\u0000too-big';

export async function request(url: string, init: RequestInit, timeoutMs: number): Promise<{ status: number; text: string } | null> {
    if (typeof fetch !== 'function') return null;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let late = false;
    const timer = ctl ? setTimeout(() => { late = true; ctl.abort(); }, timeoutMs) : null;
    try {
        const res = await fetch(withAppVersion(url), { mode: 'cors', credentials: 'omit', cache: 'no-store', ...init, signal: ctl?.signal });
        const len = Number(res.headers?.get?.('Content-Length') ?? '');
        if (Number.isFinite(len) && len > HOUSE_MAX_BYTES) {
            try { await res.body?.cancel(); } catch { /* nothing to cancel */ }
            return { status: res.status, text: TOO_BIG };
        }
        const body = await res.text();
        return { status: res.status, text: body.length > HOUSE_MAX_BYTES ? TOO_BIG : body };
    } catch {
        return late ? { status: 0, text: TIMED_OUT } : null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/** A write (`text`: its JSON): as patient as the research is busy, the same one asked again is the one on its way. */
export function postWrite(url: string, text: string): Promise<{ status: number; text: string } | null> {
    return bridgeWrite(url, text, () => request(url, {
        method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: text,
    }, HOUSE_WRITE_TIMEOUT_MS));
}

export function jsonOf(t: string): unknown {
    try { return JSON.parse(t); } catch { return null; }
}

/**
 * Why a read failed: `network` the bridge not reached, `timeout` no answer in time, `too-big` over the limit,
 * `unknown-house` 404 (a house where nobody of the tree lived, §2.6), `invalid` not a reply the app reads,
 * `refused` any other status.
 */
export type HouseReadError = 'network' | 'timeout' | 'too-big' | 'unknown-house' | 'invalid' | 'refused';

export type HousesReadResult =
    | { ok: true; rev: string; houses: HouseListRow[]; cached: boolean }
    | { ok: false; code: HouseReadError; status: number };

export function readFailure(res: { status: number; text: string } | null): { ok: false; code: HouseReadError; status: number } | null {
    if (!res) return { ok: false, code: 'network', status: 0 };
    if (res.text === TIMED_OUT) return { ok: false, code: 'timeout', status: 0 };
    if (res.text === TOO_BIG) return { ok: false, code: 'too-big', status: res.status };
    if (res.status === 404) return { ok: false, code: 'unknown-house', status: 404 };
    if (res.status < 200 || res.status >= 300) return { ok: false, code: 'refused', status: res.status };
    return null;
}

/**
 * The houses the research knows (`GET <token>/houses`). `rev`: `/status.houses.rev` now — the list read for it
 * already is given again without asking (`cached: true`).
 */
export async function fetchHouses(base: string, opts: { rev?: string; timeoutMs?: number } = {}): Promise<HousesReadResult> {
    const cache = houseCache(base);
    if (opts.rev && cache.list?.rev === opts.rev) return { ok: true, rev: cache.list.rev, houses: cache.list.houses, cached: true };
    const res = await request(`${base}/houses`, { method: 'GET' }, opts.timeoutMs ?? HOUSE_READ_TIMEOUT_MS);
    const failed = readFailure(res);
    if (failed) return failed;
    const r = asRecord(jsonOf(res!.text));
    if (!r || typeof r.rev !== 'string' || r.rev.length > 80 || !Array.isArray(r.houses)) return { ok: false, code: 'invalid', status: res!.status };
    const houses = r.houses.slice(0, MAX_ITEMS).map(sanitizeHouseRow).filter((h): h is HouseListRow => !!h);
    cache.putList(r.rev, houses);
    return { ok: true, rev: r.rev, houses, cached: false };
}

export type HouseReadResult =
    | { ok: true; house: HouseResearch }
    | { ok: false; code: HouseReadError; status: number };

/** One house's whole result (`GET <token>/houses/<key|id>`), kept in the cache under its key. */
export async function fetchHouse(base: string, keyOrId: string, opts: { timeoutMs?: number } = {}): Promise<HouseReadResult> {
    const res = await request(`${base}/houses/${encodeURIComponent(keyOrId)}`, { method: 'GET' }, opts.timeoutMs ?? HOUSE_READ_TIMEOUT_MS);
    const failed = readFailure(res);
    if (failed) return failed;
    const house = sanitizeHouseResearch(jsonOf(res!.text));
    if (!house) return { ok: false, code: 'invalid', status: res!.status };
    houseCache(base).put(house);
    return { ok: true, house };
}

// ==================== WRITE ====================

/**
 * Why a write did not go: `invalid` 400 house.body; `town` 400 with reasonCode house.town (the town has no place
 * in the research); `town-same` 400 with reasonCode house.town.same (a place of the town's name is in the research
 * more than once: which one the facts mean is decided in the research, spec 145 T31 §3.4); `unknown-house` 404 house.unknown; `archive` 409 house.archive; `held` sealed elsewhere / not
 * downloaded / disk full (each with its feature); `locked` 423; `busy` 503 research.busy; `full` 507;
 * `network` no answer; `timeout` no answer in time (the write may have gone through); `unknown` anything else.
 * Taking over a house's picture (spec 145 T14 §9), 400 with reasonCode: `picture-none` house.picture.none (no address
 * of a picture to take over), `picture-has` house.picture.has (a picture is stored already).
 * spec 145 T34, T35: `family-done` 409 house.family.done (the hypothesis decided or abandoned), `family-recent` 409
 * house.family.recent (a row of the last 100 years), `person-unknown` 404 house.person.unknown (the person is not in
 * the research yet: the tree sent first, then again), 400 with reasonCode `unresearched` house.unresearched (the
 * house's history not researched yet), `window-none` house.window.none (nothing further that way), `row-unknown`
 * house.row.unknown, `row-linked` house.row.linked (the row has its person already; T36: another one, its link undone
 * first), `row-unlinked` house.row.unlinked (T36: the row has no person to unlink), `reread-none` house.reread.none
 * (spec 208: no such contradiction any more); `reread-settled` 409 house.reread.settled (settled meanwhile);
 * `region-unknown` 400 region.unknown (spec 209: no house of the tree lies in the region any more; nothing written);
 * `newer` 423 tree.newer… (the research last written by a newer Strom Research: writable after an update).
 */
export type HouseWriteError = 'invalid' | 'town' | 'town-same' | 'none' | 'picture-none' | 'picture-has' | 'unknown-house' | 'archive' | 'held' | 'locked' | 'busy' | 'full' | 'network' | 'timeout' | 'unknown'
    | 'reread-none' | 'reread-settled' | 'region-unknown' | 'newer'
    | 'family-done' | 'family-recent' | 'person-unknown' | 'unresearched' | 'window-none' | 'row-unknown' | 'row-linked' | 'row-unlinked';

/** A refusal's 400 reasonCode in the app's words (anything else: `invalid`). */
const REASON_400: Readonly<Record<string, HouseWriteError>> = {
    'house.town': 'town', 'house.town.same': 'town-same', 'house.story.none': 'none', 'house.picture.none': 'picture-none',
    'house.picture.has': 'picture-has', 'house.unresearched': 'unresearched', 'house.window.none': 'window-none',
    'house.row.unknown': 'row-unknown', 'house.row.linked': 'row-linked', 'house.row.unlinked': 'row-unlinked', 'house.reread.none': 'reread-none',
    'region.unknown': 'region-unknown',
};

export type HouseWriteResult =
    | { ok: true; house: HouseResearch | null; materials: string[]; head: string; parent: string }
    | { ok: false; code: HouseWriteError; status: number; reason: string; bridgeCode: string; held?: ResearchWriteHeld };

/** The reply to `POST /houses/material` or `/houses/confirm`, typed. */
export function houseWriteReply(status: number, body: unknown, features: readonly string[] | null | undefined): HouseWriteResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) {
        const house = sanitizeHouseResearch(r.house ? { house: r.house } : null);
        const materials = Array.isArray(r.materials)
            ? r.materials.map(m => idOf(asRecord(m)?.id) ?? idOf(m)).filter((x): x is string => !!x) : [];
        return { ok: true, house, materials, head: isResearchHead(r.head) ?? '', parent: isResearchHead(r.parent) ?? '' };
    }
    const reason = cleanText(typeof r.text === 'string' && r.text ? r.text : r.error, 400);
    const code = typeof r.code === 'string' && /^[a-z0-9.-]{1,40}$/.test(r.code) ? r.code : '';
    const out = (c: HouseWriteError, extra: { held?: ResearchWriteHeld } = {}): HouseWriteResult =>
        ({ ok: false, code: c, status, reason, bridgeCode: code, ...extra });
    const held = writeHeldOfRefusal(code, r.error, features, r.params);
    if (held) return out('held', { held });
    if (status === 400) return out(typeof r.reasonCode === 'string' && Object.prototype.hasOwnProperty.call(REASON_400, r.reasonCode) ? REASON_400[r.reasonCode]! : 'invalid');
    if (status === 404) return out(code === 'house.person.unknown' ? 'person-unknown' : 'unknown-house');
    if (status === 409 && code === 'house.family.done') return out('family-done');
    if (status === 409 && code === 'house.family.recent') return out('family-recent');
    if (status === 409 && code === 'house.reread.settled') return out('reread-settled');
    if (status === 409 && (code === 'house.archive' || !code)) return out('archive');
    if (status === 423 && typeof r.reasonCode === 'string' && /^tree\.newer(\.|$)/.test(r.reasonCode)) return out('newer');
    if (status === 423 || code === 'locked') return out('locked');
    if (status === 503 || code === 'research.busy' || code === 'busy') return out('busy');
    if (status === 507 || code === 'disk.full') return out('full');
    return out('unknown');
}

async function postHouse(base: string, path: string, body: unknown, features: readonly string[] | null | undefined): Promise<HouseWriteResult> {
    const res = await postWrite(`${base}${path}`, JSON.stringify(body));
    if (!res) return { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
    if (res.text === TIMED_OUT) return { ok: false, code: 'timeout', status: 0, reason: '', bridgeCode: '' };
    const reply = houseWriteReply(res.status, jsonOf(res.text), features);
    if (reply.ok && reply.house) houseCache(base).put(reply.house);
    return reply;
}

/** A memory of a house: its text, who told it (kept only with the witness's consent, §4.4). */
export interface HouseMemory {
    text: string;
    witness?: string;
    witnessConsent: boolean;
}

/** The body of `POST /houses/material`: a memory, a name after the farm, files already sent (I…). */
export interface HouseMaterialBody {
    house: HouseId;
    memory?: HouseMemory;
    name?: string;
    files?: string[];
}

/** The body as sent, checked: null when it says nothing (no memory, name or file). */
export function houseMaterialBody(body: HouseMaterialBody): HouseMaterialBody | null {
    const house = keyOf(body.house);
    if (!house) return null;
    const memoryText = body.memory ? text(body.memory.text, 20_000) : undefined;
    const witness = body.memory?.witnessConsent ? text(body.memory.witness, 400) : undefined;
    const name = text(body.name, 200);
    const files = (body.files ?? []).map(idOf).filter((x): x is string => !!x);
    if (!memoryText && !name && !files.length) return null;
    return {
        house,
        ...(memoryText ? { memory: { text: memoryText, ...(witness ? { witness } : {}), witnessConsent: !!body.memory?.witnessConsent } } : {}),
        ...(name ? { name } : {}),
        ...(files.length ? { files } : {}),
    };
}

/** Material or a memory to a house (feature `house.material`): the research keeps it for the house's task. */
export async function sendHouseMaterial(base: string, body: HouseMaterialBody, features: readonly string[] | null | undefined): Promise<HouseWriteResult> {
    const clean = houseMaterialBody(body);
    if (!clean) return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    return postHouse(base, '/houses/material', clean, features);
}

/** The body of `POST /houses/confirm`: a renumbering (`id` of the number), a point (`lat`, `lon`), not the same house. */
export type HouseConfirmBody =
    | { house: HouseId; what: 'renumber'; id: string }
    | { house: HouseId; what: 'location'; lat?: number; lon?: number }
    | { house: HouseId; what: 'notSame'; id?: string };

/** A person's word on a house (feature `house.confirm`); the reply is the whole house, kept in the cache. */
export async function confirmHouse(base: string, body: HouseConfirmBody, features: readonly string[] | null | undefined): Promise<HouseWriteResult> {
    return postHouse(base, '/houses/confirm', body, features);
}

/**
 * What a batch of files to a house adds to `POST /batch/<id>/done`: `{house}` when the research takes material
 * to a house (`house.material`), else nothing (the files go as a plain batch).
 */
export function batchDoneHouse(house: string | undefined, features: readonly string[] | null | undefined): { house?: HouseId } {
    const key = keyOf(house);
    return key && houseFeature(features, 'house.material') ? { house: key } : {};
}

// ==================== THE SETTING AND A REQUEST (part 2, §4.5) ====================

/** Why `POST /houses {on}` did not go: as `HouseWriteError` (400 house.body `invalid`, 500 house.failed `unknown`). */
export type HousesAutoResult =
    | { ok: true; houses: LiveHouses | null; head: string; parent: string }
    | { ok: false; code: HouseWriteError; status: number; reason: string; bridgeCode: string; held?: ResearchWriteHeld };

/** The reply to `POST /houses {on}`, typed: the state the research keeps now (as `/status.houses`) and its commit. */
export function housesAutoReply(status: number, body: unknown, features: readonly string[] | null | undefined): HousesAutoResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) {
        return { ok: true, houses: sanitizeLiveHouses(r.houses), head: isResearchHead(r.head) ?? '', parent: isResearchHead(r.parent) ?? '' };
    }
    const refused = houseWriteReply(status, body, features);
    return refused.ok ? { ok: false, code: 'unknown', status, reason: '', bridgeCode: '' } : refused;
}

/**
 * House histories on or off for this tree (`POST <token>/houses {"on": bool}`, feature `house.auto`), written at
 * once, no terminal, both ways (§4.5, like census records): switching off sets the waiting house tasks aside.
 */
export async function setHousesAuto(base: string, on: boolean, features: readonly string[] | null | undefined): Promise<HousesAutoResult> {
    const res = await postWrite(`${base}/houses`, JSON.stringify({ on }));
    if (!res) return { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
    if (res.text === TIMED_OUT) return { ok: false, code: 'timeout', status: 0, reason: '', bridgeCode: '' };
    return housesAutoReply(res.status, jsonOf(res.text), features);
}

/** What `POST /houses/regions` gave: `gone` = the keys refused as no longer in the tree (`region-unknown`). */
export type HouseRegionsResult =
    | { ok: true; queued: string[]; alive: string[]; regions: LiveHouseRegions | null; head: string; parent: string }
    | { ok: false; code: HouseWriteError; status: number; reason: string; bridgeCode: string; gone: string[]; held?: ResearchWriteHeld };

const regionKeys = (v: unknown): string[] => (Array.isArray(v)
    ? [...new Set(v.slice(0, HOUSE_REGIONS_MAX).map(houseRegionKey).filter((k): k is string => !!k))] : []);

/** The reply to `POST /houses/regions`, typed: the tasks made, the regions with a live task, the state kept now. */
export function houseRegionsReply(status: number, body: unknown, features: readonly string[] | null | undefined): HouseRegionsResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) {
        return {
            ok: true, queued: regionKeys(r.queued), alive: regionKeys(r.alive), regions: sanitizeHouseRegions(r.regions),
            head: isResearchHead(r.head) ?? '', parent: isResearchHead(r.parent) ?? '',
        };
    }
    const refused = houseWriteReply(status, body, features);
    if (refused.ok) return { ok: false, code: 'unknown', status, reason: '', bridgeCode: '', gone: [] };
    return { ...refused, gone: refused.code === 'region-unknown' ? regionKeys(r.regions) : [] };
}

/**
 * The sources of regions looked for (`POST <token>/houses/regions {regions}`, feature `house.regions`, spec 209 K5.2):
 * one task per region on top of the research's queue; no agent starts. Never throws.
 */
export async function requestHouseRegions(base: string, keys: readonly string[], features: readonly string[] | null | undefined): Promise<HouseRegionsResult> {
    const fail = (code: HouseWriteError): HouseRegionsResult => ({ ok: false, code, status: 0, reason: '', bridgeCode: '', gone: [] });
    const regions = regionKeys(keys);
    if (!regions.length || !houseFeature(features, 'house.regions')) return fail('invalid');
    const res = await postWrite(`${base}/houses/regions`, JSON.stringify({ regions }));
    if (!res) return fail('network');
    if (res.text === TIMED_OUT) return fail('timeout');
    return houseRegionsReply(res.status, jsonOf(res.text), features);
}

/**
 * What a request of a house gave: `queued` (the setting on: the house's task is on top of the queue, with the
 * task of its town's frame when the town has none yet), or `link` (the setting off, 403 house.link: the research's
 * terminal says the estimate and asks — no task is made until its yes), or a refusal as any house write.
 */
export type HouseRequestResult =
    /** `kept`: the house is being researched and its task stayed as it was (spec 210). */
    | { ok: true; state: 'queued'; house: HouseListRow | null; task: string; town?: string; kept?: true; head: string; parent: string }
    /**
     * The scope refused (spec 210 §9): `gone` chosen sources no longer on the house's list, `empty` none chosen,
     * `nothing` nothing is left, `person` gone through by hand only, `long` too many of them for the terminal's link.
     */
    | { ok: false; code: 'scope'; scope: 'gone' | 'empty' | 'nothing' | 'person' | 'long'; sources: string[]; status: number; reason: string; bridgeCode: string; held?: undefined }
    | { ok: false; code: 'link'; status: number; reason: string; bridgeCode: string; link: string; estimate: LiveHouseEstimate | null }
    | { ok: false; code: HouseWriteError; status: number; reason: string; bridgeCode: string; held?: ResearchWriteHeld };

/** Who a request's link is for: the tree and the research's scheme. */
export interface HouseLinkCheck {
    tree: string;
    scheme?: string;
}

/** The houses a request takes besides the house: keys, without the house itself or a repeat, at most two. */
export function houseRequestWith(house: string, more: readonly string[]): HouseId[] {
    const out: HouseId[] = [];
    for (const k of more) {
        const key = keyOf(k);
        if (key && key !== house && !out.includes(key)) out.push(key);
        if (out.length === HOUSE_REQUEST_WITH_MAX) break;
    }
    return out;
}

/** The reply to `POST /houses/request`, typed; `link` is the research's own only when it is the one the app would build. */
export function houseRequestReply(status: number, body: unknown, features: readonly string[] | null | undefined,
    sent: { house: HouseId; with: HouseId[]; town?: 'add'; scoped?: boolean }, check: HouseLinkCheck): HouseRequestResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) {
        const task = idOf(r.task) ?? '';
        return {
            ok: true, state: 'queued', house: sanitizeHouseRow(r.house), task, ...opt('town', idOf(r.town)), ...(r.kept === true ? { kept: true as const } : {}),
            head: isResearchHead(r.head) ?? '', parent: isResearchHead(r.parent) ?? '',
        };
    }
    const code = typeof r.code === 'string' && /^[a-z0-9.-]{1,40}$/.test(r.code) ? r.code : '';
    if (status === 403 && code === 'house.link') {
        const own = houseSearchLink(check.tree, sent.house, sent.with, check.scheme, sent.town);
        const said = typeof r.link === 'string' ? r.link : '';
        // With a scope the research's own link carries it (spec 210): taken only when all the rest is the app's.
        const link = own && (said === own || (sent.scoped && houseScopedLinkIs(said, own))) ? said : own ?? '';
        const reason = cleanText(typeof r.text === 'string' && r.text ? r.text : r.error, 400);
        return { ok: false, code: 'link', status, reason, bridgeCode: code, link, estimate: sanitizeHouseEstimate(r.estimate) };
    }
    const scope = SCOPE_REFUSED[status === 400 && typeof r.reasonCode === 'string' && r.reasonCode ? r.reasonCode : code];
    if (scope && (status === 400 || status === 409)) {
        const sources = Array.isArray(r.sources) ? r.sources.filter((s): s is string => typeof s === 'string').slice(0, HOUSE_SCOPE_MAX) : [];
        return { ok: false, code: 'scope', scope, sources, status, reason: '', bridgeCode: code };
    }
    const refused = houseWriteReply(status, body, features);
    return refused.ok ? { ok: false, code: 'unknown', status, reason: '', bridgeCode: code } : refused;
}

const SCOPE_REFUSED: Readonly<Record<string, 'gone' | 'empty' | 'nothing' | 'person' | 'long' | undefined>> = {
    'scope.gone': 'gone', 'scope.empty': 'empty', 'scope.nothing': 'nothing', 'scope.person': 'person', 'scope.long': 'long',
};

/** Which of a house's sources a request is for: what is left, everything again, or the chosen ones. */
export type HouseRequestScope = { kind: 'unpassed' } | { kind: 'all' } | { kind: 'selected'; sources: string[] };

/** What a request of one house asks besides its houses (spec 145 T31 §3.2, §3.4). */
export interface HouseRequestOptions {
    /** `false`: the task in the queue's usual order; sent only with `house.request.top` (without it: on top, as before). */
    top?: boolean;
    /** `add`: the town, not yet a place of the research, added first; sent only with `house.request.town`. */
    town?: 'add';
    /**
     * Which sources, and whether the people are searched for too (spec 210 §9); sent only with `house.request.scope`.
     * With that feature one of them always goes: without both the research goes through everything, as for an older app.
     */
    scope?: HouseRequestScope;
    what?: 'house' | 'people';
}

/** The body of `POST /houses/request` for one house: `top` and `town` only when the research says it takes them. */
export function houseRequestBody(key: HouseId, withKeys: readonly HouseId[], features: readonly string[] | null | undefined,
    opts: HouseRequestOptions = {}): { house: HouseId; with?: HouseId[] } & HouseRequestOptions {
    const scoped = houseFeature(features, 'house.request.scope');
    return {
        house: key, ...(withKeys.length ? { with: [...withKeys] } : {}),
        ...(typeof opts.top === 'boolean' && houseFeature(features, 'house.request.top') ? { top: opts.top } : {}),
        ...(opts.town === 'add' && houseFeature(features, 'house.request.town') ? { town: 'add' as const } : {}),
        ...(scoped && opts.scope ? { scope: opts.scope } : {}), ...(scoped && opts.what ? { what: opts.what } : {}),
    };
}

/**
 * Ask the research for a house's history (`POST <token>/houses/request {house, with?, top?, town?}`, feature
 * `house.request`): `with` at most two more houses of the family in the same town (another town's house is refused
 * by the research); `opts` as `houseRequestBody` (each only with its feature). With the setting off the answer is
 * the terminal's link (`code: 'link'`); never throws.
 */
export async function requestHouse(base: string, house: string, more: readonly string[], features: readonly string[] | null | undefined,
    check: HouseLinkCheck, opts: HouseRequestOptions = {}): Promise<HouseRequestResult> {
    const key = keyOf(house);
    if (!key) return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    const withKeys = houseRequestWith(key, more);
    const body = houseRequestBody(key, withKeys, features, opts);
    const res = await postWrite(`${base}/houses/request`, JSON.stringify(body));
    if (!res) return { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
    if (res.text === TIMED_OUT) return { ok: false, code: 'timeout', status: 0, reason: '', bridgeCode: '' };
    const reply = houseRequestReply(res.status, jsonOf(res.text), features, { house: key, with: withKeys, ...(body.town ? { town: body.town } : {}), scoped: !!(body.scope || body.what) }, check);
    // The town's frame asked for with it: the queue names its task by the town.
    if (reply.ok && reply.town && reply.house) houseCache(base).townTasks.set(reply.town, reply.house.place.name);
    return reply;
}

/**
 * "Move to the top" (§2, the setting on): the bridge has no route of its own for it — a request of a house whose
 * task waits moves that task on top of the queue (§2.6), so it is a request of the house alone.
 */
export function moveHouseToTop(base: string, house: string, features: readonly string[] | null | undefined,
    check: HouseLinkCheck): Promise<HouseRequestResult> {
    return requestHouse(base, house, [], features, check);
}

/**
 * What asking for a house's story gave: its task on top of the queue (`made: false` — the task was there already and
 * moved on top), the house as `GET /houses/<ref>` says it now; or a refusal as any house write (`none`: nothing of the
 * house is written in the research yet, its story is written from its research).
 */
export type HouseStoryWriteResult =
    | { ok: true; house: HouseResearch | null; task: string; made: boolean; head: string; parent: string }
    | Extract<HouseWriteResult, { ok: false }>;

/** The reply to `POST /houses/story`, typed. */
export function houseStoryReply(status: number, body: unknown, features: readonly string[] | null | undefined): HouseStoryWriteResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) {
        return {
            ok: true, house: sanitizeHouseResearch(r.house ? { house: r.house } : null), task: idOf(r.task) ?? '',
            made: r.made === true, head: isResearchHead(r.head) ?? '', parent: isResearchHead(r.parent) ?? '',
        };
    }
    const refused = houseWriteReply(status, body, features);
    return refused.ok ? { ok: false, code: 'unknown', status, reason: '', bridgeCode: '' } : refused;
}

/**
 * Ask the research's agent for a house's story (`POST <token>/houses/story {house}`, feature `house.story`): its task
 * goes on top of the queue, through the bridge, without the research's terminal. `house` is the house's key or its
 * record (A…); never throws.
 */
export async function requestHouseStory(base: string, house: string, features: readonly string[] | null | undefined): Promise<HouseStoryWriteResult> {
    const ref = keyOf(house) ?? (/^A\d{1,9}$/.test(house) ? house : undefined);
    if (!ref || !houseFeature(features, 'house.story')) return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    const res = await postWrite(`${base}/houses/story`, JSON.stringify({ house: ref }));
    if (!res) return { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
    if (res.text === TIMED_OUT) return { ok: false, code: 'timeout', status: 0, reason: '', bridgeCode: '' };
    const reply = houseStoryReply(res.status, jsonOf(res.text), features);
    if (reply.ok && reply.house) houseCache(base).put(reply.house);
    return reply;
}

// ==================== THE HOUSE'S PICTURE (spec 145 T14) ====================

/** The house's picture stored in the research, only from a research that speaks of it (`house.picture`); else none. */
export function housePicture(features: readonly string[] | null | undefined,
    of: { picture?: HousePicture } | HouseListRow | null | undefined): HousePicture | undefined {
    if (!of || !houseFeature(features, 'house.picture')) return undefined;
    return 'summary' in of && of.summary ? of.summary.picture : (of as { picture?: HousePicture }).picture;
}

/**
 * The little house of a row in the Houses list (§7): with `house.picture` only for a house without a portrait in the
 * tree whose picture the research keeps (the portrait removed, the tree read-only, the automatic one not made yet);
 * an older research as before, by `summary.lookImage`.
 */
export function houseLookLamp(features: readonly string[] | null | undefined, row: HouseListRow | null | undefined,
    houseUser: { portrait?: string } | null | undefined): boolean {
    if (!row) return false;
    if (houseFeature(features, 'house.picture')) return !houseUser?.portrait && !!row.summary.picture;
    return houseFeature(features, 'house.lookImage') && row.summary.lookImage === true;
}

/**
 * What asking to take over a house's picture gave (`POST /houses/picture`, §9): its task on top of the queue
 * (`made: false` — it was there already), the house as `GET /houses/<ref>` says it now; or a refusal as any house
 * write (`picture-none`, `picture-has`).
 */
export type HousePictureWriteResult = HouseStoryWriteResult;

/** The reply to `POST /houses/picture`, typed (as `/houses/story`). */
export function housePictureReply(status: number, body: unknown, features: readonly string[] | null | undefined): HousePictureWriteResult {
    return houseStoryReply(status, body, features);
}

/**
 * Ask the research to take over a house's picture known only by its address (`POST <token>/houses/picture {house}`,
 * feature `house.takePicture`): its task goes on top of the queue, through the bridge, without the research's
 * terminal. `house` is the house's key or its record (A…); never throws.
 */
export async function requestHousePicture(base: string, house: string, features: readonly string[] | null | undefined): Promise<HousePictureWriteResult> {
    const ref = keyOf(house) ?? (/^A\d{1,9}$/.test(house) ? house : undefined);
    if (!ref || !houseFeature(features, 'house.takePicture')) return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    const res = await postWrite(`${base}/houses/picture`, JSON.stringify({ house: ref }));
    if (!res) return { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
    if (res.text === TIMED_OUT) return { ok: false, code: 'timeout', status: 0, reason: '', bridgeCode: '' };
    const reply = housePictureReply(res.status, jsonOf(res.text), features);
    if (reply.ok && reply.house) houseCache(base).put(reply.house);
    return reply;
}

// ==================== LOOKING UP A HOUSE'S PORTRAIT (spec 145 T15) ====================

/** The most houses in one look-up or one person's task (V2): more go in parts. */
export const HOUSE_FIND_MAX = 100;

/** A house's point the tree knows (sent with a look-up or a person's task, V13): the research uses it, keeps nothing. */
export interface HousePoint {
    lat: number;
    lon: number;
}

/** The last look-up of a house's portrait, only from a research that looks up portraits (`house.findPicture`). */
export function housePictureSearch(features: readonly string[] | null | undefined,
    of: { pictureSearch?: HousePictureSearch } | HouseListRow | null | undefined): HousePictureSearch | undefined {
    if (!of || !houseFeature(features, 'house.findPicture')) return undefined;
    return 'summary' in of && of.summary ? of.summary.pictureSearch : (of as { pictureSearch?: HousePictureSearch }).pictureSearch;
}

/** One task a look-up or a person's task made (`made: false` — it was there already and moved on top). */
export interface HouseTaskMade {
    house: string;
    task: string;
    made: boolean;
}

/** A house the research left out of a look-up for a town (`house.picture.has`, an unknown house…), not an error of the whole. */
export interface HouseTaskSkipped {
    house: string;
    reasonCode: string;
}

export type HouseTasksWriteResult =
    | { ok: true; tasks: HouseTaskMade[]; skipped: HouseTaskSkipped[]; head: string; parent: string }
    | Extract<HouseWriteResult, { ok: false }>;

const houseRef = (h: string): string | undefined => keyOf(h) ?? (/^A\d{1,9}$/.test(h) ? h : undefined);

/** The reply to a look-up of portraits or a person's task (`{tasks, skipped, head, parent}`; one house: `{house, task, made}`). */
export function houseTasksReply(status: number, body: unknown, features: readonly string[] | null | undefined,
    sent: readonly string[]): HouseTasksWriteResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) {
        const one = (x: unknown, fallback?: string): HouseTaskMade | null => {
            const t = asRecord(x);
            const task = idOf(t?.task);
            const house = typeof t?.house === 'string' ? houseRef(t.house) : fallback;
            return t && task && house ? { house, task, made: t.made === true } : null;
        };
        const tasks = Array.isArray(r.tasks) ? r.tasks.slice(0, MAX_ITEMS).map(x => one(x)).filter((x): x is HouseTaskMade => !!x)
            : [one(r, sent.length === 1 ? sent[0] : undefined)].filter((x): x is HouseTaskMade => !!x);
        const skipped = Array.isArray(r.skipped) ? r.skipped.slice(0, MAX_ITEMS).map(x => {
            const k = asRecord(x);
            const house = typeof k?.house === 'string' ? houseRef(k.house) : undefined;
            const reasonCode = typeof k?.reasonCode === 'string' && /^[a-z0-9.-]{1,60}$/.test(k.reasonCode) ? k.reasonCode : '';
            return house ? { house, reasonCode } : null;
        }).filter((x): x is HouseTaskSkipped => !!x) : [];
        return { ok: true, tasks, skipped, head: isResearchHead(r.head) ?? '', parent: isResearchHead(r.parent) ?? '' };
    }
    const refused = houseWriteReply(status, body, features);
    return refused.ok ? { ok: false, code: 'unknown', status, reason: '', bridgeCode: '' } : refused;
}

/** The points of the houses sent, only valid ones of the houses in the request. */
function pointsOf(houses: readonly string[], points: Readonly<Record<string, HousePoint>> | undefined): Record<string, HousePoint> | undefined {
    if (!points) return undefined;
    const out: Record<string, HousePoint> = {};
    for (const h of houses) {
        const p = points[h];
        if (p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180) out[h] = { lat: p.lat, lon: p.lon };
    }
    return Object.keys(out).length ? out : undefined;
}

/** Sends one part (≤ HOUSE_FIND_MAX houses) to `path`; one house goes as `{house}`, more as `{houses}`. */
async function postHouseTasks(base: string, path: string, houses: readonly string[], extra: Record<string, unknown>,
    points: Readonly<Record<string, HousePoint>> | undefined, features: readonly string[] | null | undefined): Promise<HouseTasksWriteResult> {
    const pts = pointsOf(houses, points);
    const body = { ...(houses.length === 1 && path === '/houses/picture' ? { house: houses[0] } : { houses }), ...extra, ...(pts ? { points: pts } : {}) };
    const res = await postWrite(`${base}${path}`, JSON.stringify(body));
    if (!res) return { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
    if (res.text === TIMED_OUT) return { ok: false, code: 'timeout', status: 0, reason: '', bridgeCode: '' };
    return houseTasksReply(res.status, jsonOf(res.text), features, houses);
}

/** Sends the houses in parts of at most HOUSE_FIND_MAX; the first refusal ends it (the parts before it stay made). */
async function postHouseTasksInParts(base: string, path: string, houses: readonly string[], extra: Record<string, unknown>,
    points: Readonly<Record<string, HousePoint>> | undefined, features: readonly string[] | null | undefined): Promise<HouseTasksWriteResult> {
    const refs = [...new Set(houses.map(houseRef).filter((h): h is string => !!h))];
    if (!refs.length) return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    const all: Extract<HouseTasksWriteResult, { ok: true }> = { ok: true, tasks: [], skipped: [], head: '', parent: '' };
    for (let i = 0; i < refs.length; i += HOUSE_FIND_MAX) {
        const part = await postHouseTasks(base, path, refs.slice(i, i + HOUSE_FIND_MAX), extra, points, features);
        if (!part.ok) return all.tasks.length ? all : part;
        all.tasks.push(...part.tasks);
        all.skipped.push(...part.skipped);
        all.head = part.head || all.head;
        if (!all.parent) all.parent = part.parent;
    }
    return all;
}

/**
 * Ask the research to look up the portrait of a house or of a town's houses (`POST <token>/houses/picture {house|houses,
 * find: true, points?}`, feature `house.findPicture`): one task a house, on top of the queue in the order given,
 * through the bridge without the research's terminal (the agent's work: the AI badge). Never throws.
 */
export async function requestHousePictureFind(base: string, houses: readonly string[], features: readonly string[] | null | undefined,
    points?: Readonly<Record<string, HousePoint>>): Promise<HouseTasksWriteResult> {
    if (!houseFeature(features, 'house.findPicture')) return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    return postHouseTasksInParts(base, '/houses/picture', houses, { find: true }, points, features);
}

/**
 * Ask the research for a person's task of a panorama snapshot of houses (`POST <token>/houses/manual {houses, what:
 * "panorama", points?}`, feature `house.manualTask`): one waiting task a house, for a person alone (no agent takes
 * it, nothing is downloaded from a panorama). `done: true` closes the house's open task (its snapshot is in the tree
 * now). Never throws.
 */
export async function requestHouseManual(base: string, houses: readonly string[], features: readonly string[] | null | undefined,
    opts: { points?: Readonly<Record<string, HousePoint>>; done?: boolean } = {}): Promise<HouseTasksWriteResult> {
    if (!houseFeature(features, 'house.manualTask')) return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    return postHouseTasksInParts(base, '/houses/manual', houses, { what: 'panorama', ...(opts.done ? { done: true } : {}) },
        opts.done ? undefined : opts.points, features);
}

// ==================== A HOUSE'S FAMILY AND ITS WINDOW IN TIME (spec 145 T34, T35) ====================

/**
 * Whether the research would make a task of the house's history when asked for several houses (spec 208 K7.1, its
 * planRequest): the history neither researched nor in the queue. A row's state is that of any task of the house, its
 * look's, location's and take-over's too, one hiding another. One done says nothing of the history unless something of
 * it is written (a history done always has its line of what was gone through, `passed`) or the detail read says so
 * (`researched`). One alive may be the history's or another's: null, only the research's preview tells. A house nobody of
 * the research's tree lived in, or of a town that is no place there, is left out by the research. No row: a house of the
 * tree's facts alone, not researched. A research that says which histories are researched (`house.researched`) is taken
 * at its word instead of the counts.
 */
export function houseHistoryMissing(row: HouseListRow | null, researched = false, features?: readonly string[] | null): boolean | null {
    if (!row) return true;
    if (!row.persons || !row.place.id || researched) return false;
    if (houseFeature(features, 'house.researched')) return row.researched ? false : row.state === 'none' || row.state === 'done' ? true : null;
    if (row.state === 'none') return true;
    if (row.work === 'takeover') return row.state === 'done' ? false : null;
    const s = row.summary;
    if (s.events || s.holders || s.residents || s.passed) return false;
    return row.state === 'done' ? true : null;
}

/**
 * Whether a house is done: its history researched and no task of it alive (spec 208). A house whose last task was only
 * its look or location is done when the research says its history is (`house.researched`), a search for its location
 * after it queued or under way too; an older research does not say it: the task's state counts, as before.
 */
export function houseHistoryDone(row: Pick<HouseListRow, 'state' | 'look' | 'researched'> | null | undefined,
    features: readonly string[] | null | undefined): boolean {
    if (!row) return false;
    return row.look && houseFeature(features, 'house.researched') ? !!row.researched : row.state === 'done';
}

/** A result's history is done, as outputs ask (a gift, a book): the last task of the look or location alone does not say it. */
export function houseResultDone(r: Pick<HouseResearch, 'state' | 'lookTask' | 'researched'>): boolean {
    return r.lookTask ? !!r.researched : r.state === 'done';
}

/** A house's window in time (spec 145 T35), only from a research that says it (`house.window`). */
export function houseWindow(features: readonly string[] | null | undefined,
    of: { window?: HouseWindow } | null | undefined): HouseWindow | undefined {
    return of && houseFeature(features, 'house.window') ? of.window : undefined;
}

/** A holder's or a resident's hypothesis of the family (spec 145 T34), only from a research that says it (`house.family`). */
export function houseFamily(features: readonly string[] | null | undefined,
    item: { family?: HouseFamily; person?: string } | null | undefined): HouseFamily | undefined {
    return item && !item.person && houseFeature(features, 'house.family') ? item.family : undefined;
}

/**
 * A house's open hypotheses of the family as the research counts them (`summary.family` of a row, of a detail), only
 * with `house.family`; undefined: not said.
 */
export function houseFamilyCount(features: readonly string[] | null | undefined,
    of: HouseListRow | HouseResearch | null | undefined): number | undefined {
    if (!of || !houseFeature(features, 'house.family')) return undefined;
    return 'summary' in of ? of.summary.family : of.family;
}

/** A house's task written through the bridge whose reply is `{house: <detail>, task, made, head, parent}` (as a story's). */
async function postHouseTask(base: string, path: string, body: Record<string, unknown>,
    features: readonly string[] | null | undefined): Promise<HouseStoryWriteResult> {
    const res = await postWrite(`${base}${path}`, JSON.stringify(body));
    if (!res) return { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
    if (res.text === TIMED_OUT) return { ok: false, code: 'timeout', status: 0, reason: '', bridgeCode: '' };
    const reply = houseStoryReply(res.status, jsonOf(res.text), features);
    if (reply.ok && reply.house) houseCache(base).put(reply.house);
    return reply;
}

/**
 * Ask the research's agent to check a hypothesis of a house's family (`POST <token>/houses/family {house, hypothesis,
 * check: true}`, feature `house.familyCheck`): one task of the person `to` for the house's open hypotheses, in the
 * queue through the bridge (`made: false`: it lives already, the hypothesis added to it). Refusals: `family-done`,
 * `family-recent`, `unknown-house` and those of any house write. Never throws.
 */
export async function requestHouseFamilyCheck(base: string, house: string, hypothesis: string,
    features: readonly string[] | null | undefined): Promise<HouseStoryWriteResult> {
    const ref = houseRef(house);
    const h = researchHypothesisRef(hypothesis);
    if (!ref || !h || !houseFeature(features, 'house.familyCheck')) return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    return postHouseTask(base, '/houses/family', { house: ref, hypothesis: h, check: true }, features);
}

/** A hypothesis the search of a house's family made: its house, its id (H…), the holder's or resident's row (h…/r…). */
export interface HouseFamilyFound {
    house: string;
    hypothesis: string;
    item: string;
}

/**
 * What the search of a house's family gave: the hypotheses made (none: nothing new), the checks' tasks
 * (`made: false` one living already), the houses left out (`house.family.none`, `house.family.unresearched`,
 * `house.unknown`), the estimate of the checks.
 */
export type HouseFamilyFindResult =
    | { ok: true; hypotheses: HouseFamilyFound[]; tasks: HouseTaskMade[]; skipped: HouseTaskSkipped[]; estimate: HouseManyEstimate;
        /** Rows the search linked to people of the tree by itself (spec 145 T36; 0 an older research). */
        links: number;
        head: string; parent: string }
    | Extract<HouseWriteResult, { ok: false }>;

function familyFound(v: unknown): HouseFamilyFound[] {
    return (Array.isArray(v) ? v.slice(0, MAX_ITEMS) : []).map(x => {
        const f = asRecord(x);
        const house = typeof f?.house === 'string' ? houseRef(f.house) : undefined;
        const hypothesis = researchHypothesisRef(f?.hypothesis);
        const item = idOf(f?.item);
        return house && hypothesis && item ? { house, hypothesis, item } : null;
    }).filter((x): x is HouseFamilyFound => !!x);
}

/** The rows a search linked to people of the tree (spec 145 T36): a write's `[{house, item, person}]`, a preview's count. */
function linksOf(v: unknown): number {
    if (typeof v === 'number') return Number.isInteger(v) && v >= 0 ? v : 0;
    return Array.isArray(v) ? v.filter(x => { const r = asRecord(x); return !!idOf(r?.item) && !!idOf(r?.person); }).length : 0;
}

function skippedOf(v: unknown): HouseTaskSkipped[] {
    return (Array.isArray(v) ? v.slice(0, MAX_ITEMS) : []).map(x => {
        const k = asRecord(x);
        const house = typeof k?.house === 'string' ? houseRef(k.house) : undefined;
        const reasonCode = typeof k?.reasonCode === 'string' && /^[a-z0-9.-]{1,60}$/.test(k.reasonCode) ? k.reasonCode : '';
        return house ? { house, reasonCode } : null;
    }).filter((x): x is HouseTaskSkipped => !!x);
}

function manyEstimate(v: unknown): HouseManyEstimate {
    const e = asRecord(v);
    const minutes = typeof e?.minutes === 'number' && Number.isFinite(e.minutes) && e.minutes >= 0 ? e.minutes : 0;
    const measured = e?.measured === true;
    const usd = measured && typeof e?.usd === 'number' && Number.isFinite(e.usd) && e.usd >= 0 ? e.usd : undefined;
    return { minutes, measured, ...(usd !== undefined ? { usd } : {}) };
}

/** The reply to the search of one house's family (`{hypotheses, tasks, skipped, estimate, head, parent}`), typed. */
export function houseFamilyFindReply(status: number, body: unknown, features: readonly string[] | null | undefined): HouseFamilyFindResult {
    const r = asRecord(body) ?? {};
    if (status < 200 || status >= 300) {
        const refused = houseWriteReply(status, body, features);
        return refused.ok ? { ok: false, code: 'unknown', status, reason: '', bridgeCode: '' } : refused;
    }
    const tasks = (Array.isArray(r.tasks) ? r.tasks.slice(0, MAX_ITEMS) : []).map(x => {
        const t = asRecord(x);
        const task = idOf(t?.task);
        const house = typeof t?.house === 'string' ? houseRef(t.house) : undefined;
        return task && house ? { house, task, made: t!.made === true } : null;
    }).filter((x): x is HouseTaskMade => !!x);
    return {
        ok: true, hypotheses: familyFound(r.hypotheses), links: linksOf(r.links), tasks, skipped: skippedOf(r.skipped), estimate: manyEstimate(r.estimate),
        head: isResearchHead(r.head) ?? '', parent: isResearchHead(r.parent) ?? '',
    };
}

/**
 * Search the family of one house's people off the tree (`POST <token>/houses/family {house, find: true, check?}`,
 * feature `house.familyFind`): the research's own search by surname and time (no agent), at once; by default with a
 * check of the hypotheses found (one task, the agent's), `check: false` the hypotheses alone. A town's or the view's
 * houses: `requestHousesMany(…, 'family', …)`. Never throws.
 */
export async function requestHouseFamilyFind(base: string, house: string, features: readonly string[] | null | undefined,
    opts: { check?: boolean } = {}): Promise<HouseFamilyFindResult> {
    const ref = houseRef(house);
    if (!ref || !houseFeature(features, 'house.familyFind')) return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    const res = await postWrite(`${base}/houses/family`, JSON.stringify({ house: ref, find: true, ...(opts.check === false ? { check: false } : {}) }));
    if (!res) return { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
    if (res.text === TIMED_OUT) return { ok: false, code: 'timeout', status: 0, reason: '', bridgeCode: '' };
    return houseFamilyFindReply(res.status, jsonOf(res.text), features);
}

/** What extending a house's research gave: as a story's task, with the way the research took (`both` narrowed). */
export type HouseExtendWriteResult =
    | (Extract<HouseStoryWriteResult, { ok: true }> & { dir?: HouseExtendDir })
    | Extract<HouseWriteResult, { ok: false }>;

/**
 * Ask the research's agent to take a house's research one holder further (`POST <token>/houses/extend {house, dir}`,
 * feature `house.extend`): earlier, later or both, its task on top of the queue through the bridge (`made: false`: the
 * house's history task lives already). Refusals: `unresearched`, `window-none`, `town`, `unknown-house` and those of
 * any house write. Never throws.
 */
export async function requestHouseExtend(base: string, house: string, dir: HouseExtendDir,
    features: readonly string[] | null | undefined): Promise<HouseExtendWriteResult> {
    const ref = houseRef(house);
    if (!ref || !EXTEND_DIRS.includes(dir) || !houseFeature(features, 'house.extend')) {
        return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    }
    const res = await postWrite(`${base}/houses/extend`, JSON.stringify({ house: ref, dir }));
    if (!res) return { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
    if (res.text === TIMED_OUT) return { ok: false, code: 'timeout', status: 0, reason: '', bridgeCode: '' };
    const body = jsonOf(res.text);
    const reply = houseStoryReply(res.status, body, features);
    if (!reply.ok) return reply;
    if (reply.house) houseCache(base).put(reply.house);
    const took = oneOf(asRecord(body)?.dir, EXTEND_DIRS) ?? reply.house?.window?.extending?.dir;
    return { ...reply, ...opt('dir', took) };
}

/** What reading a contradiction again would take (`preview`), and whether its reading lives already. */
export type HouseRereadPreview =
    | { ok: true; alive: boolean; estimate: HouseManyEstimate }
    | Extract<HouseWriteResult, { ok: false }>;

const REREAD_NOT_SENT: Extract<HouseWriteResult, { ok: false }> = { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };

/** The body's start of `POST /houses/reread`: the house and its contradiction (`u…`); null: none to send. */
function rereadRef(house: string, unknown: string, features: readonly string[] | null | undefined): { house: string; unknown: string } | null {
    const ref = houseRef(house);
    return ref && /^u\d{1,6}$/.test(unknown) && houseFeature(features, 'house.reread') ? { house: ref, unknown } : null;
}

/** The years a reading goes through: whole years, the first not after the last (as the research takes them). */
export function rereadYearsOk(from: number, to: number): boolean {
    return Number.isInteger(from) && Number.isInteger(to) && from >= 1 && from <= to && to <= 9999;
}

/** The estimate of a contradiction's reading (`POST /houses/reread {house, unknown, preview: true}`): writes nothing. Never throws. */
export async function previewHouseReread(base: string, house: string, unknown: string,
    features: readonly string[] | null | undefined): Promise<HouseRereadPreview> {
    const ref = rereadRef(house, unknown, features);
    if (!ref) return REREAD_NOT_SENT;
    const res = await postWrite(`${base}/houses/reread`, JSON.stringify({ ...ref, preview: true }));
    if (!res) return { ...REREAD_NOT_SENT, code: 'network' };
    if (res.text === TIMED_OUT) return { ...REREAD_NOT_SENT, code: 'timeout' };
    const body = jsonOf(res.text);
    const reply = houseWriteReply(res.status, body, features);
    if (!reply.ok) return reply;
    const r = asRecord(body);
    return { ok: true, alive: r?.alive === true, estimate: manyEstimate(r?.estimate) };
}

/**
 * The person has a contradiction read again (`POST /houses/reread {house, unknown, from, to}`, spec 208 K2.4): one task
 * on top of the queue, the source gone through with nothing found and those years alone. `made: false`: its reading
 * lives already. The reply's house is kept in the cache. Never throws.
 */
export async function requestHouseReread(base: string, house: string, unknown: string, range: { from: number; to: number },
    features: readonly string[] | null | undefined): Promise<HouseWriteResult & { made?: boolean }> {
    const ref = rereadRef(house, unknown, features);
    if (!ref || !rereadYearsOk(range.from, range.to)) return REREAD_NOT_SENT;
    return postReread(base, { ...ref, from: range.from, to: range.to }, features);
}

/** A contradiction settled by the person, or that taken back (`POST /houses/reread {house, unknown, settled}`, K2.5). */
export async function settleHouseContradiction(base: string, house: string, unknown: string, settled: boolean,
    features: readonly string[] | null | undefined): Promise<HouseWriteResult> {
    const ref = rereadRef(house, unknown, features);
    return ref ? postReread(base, { ...ref, settled }, features) : REREAD_NOT_SENT;
}

async function postReread(base: string, sent: object, features: readonly string[] | null | undefined): Promise<HouseWriteResult & { made?: boolean }> {
    const res = await postWrite(`${base}/houses/reread`, JSON.stringify(sent));
    if (!res) return { ...REREAD_NOT_SENT, code: 'network' };
    if (res.text === TIMED_OUT) return { ...REREAD_NOT_SENT, code: 'timeout' };
    const body = jsonOf(res.text);
    const reply = houseWriteReply(res.status, body, features);
    if (!reply.ok) return reply;
    if (reply.house) houseCache(base).put(reply.house);
    return { ...reply, made: asRecord(body)?.made === true };
}

/** How a row linked to a person of the tree is related to the hypothesis' person (`none`: only lived in the house). */
export type HouseResidentRelation = HouseFamilyRelation | 'none';

/**
 * A holder's or a resident's row linked to a person of the tree (`POST <token>/houses/resident {house, row, person,
 * relation?}`, feature `house.residentLink`; spec 145 T34 V12): the research writes the person at the row and decides
 * its open hypothesis as the person's word. Only once the tree is sent (the person has its P…): `person-unknown`
 * (404 house.person.unknown) — send the tree, then again; `row-unknown`, `row-linked`, `unknown-house` and those of
 * any house write. The reply's house is kept in the cache. Never throws.
 */
export async function linkHouseResident(base: string, house: string, row: string, person: string,
    relation: HouseResidentRelation | undefined, features: readonly string[] | null | undefined): Promise<HouseWriteResult> {
    const ref = houseRef(house);
    const item = idOf(row);
    const p = researchPersonRef(person);
    const rel = relation === undefined ? undefined : oneOf(relation, [...FAMILY_RELATIONS, 'none'] as const);
    if (!ref || !item || !p || (relation !== undefined && !rel) || !houseFeature(features, 'house.residentLink')) {
        return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    }
    return postHouse(base, '/houses/resident', { house: ref, row: item, person: p, ...opt('relation', rel) }, features);
}

/**
 * A holder's or a resident's row said to be a person of the tree (`POST <token>/houses/resident {house, row, person,
 * same: true}`, feature `house.residentSame`, spec 145 T36): the row's name is that person, its hypothesis of the
 * family closed; nothing is written to the person. A row the research linked itself may be changed so. Refusals:
 * `person-unknown` (the tree sent first), `row-linked` (another person already), `row-unknown` and those of any house
 * write. The reply's house is kept in the cache. Never throws.
 */
export async function linkHouseSame(base: string, house: string, row: string, person: string,
    features: readonly string[] | null | undefined): Promise<HouseWriteResult> {
    const ref = houseRef(house);
    const item = idOf(row);
    const p = researchPersonRef(person);
    if (!ref || !item || !p || !houseFeature(features, 'house.residentSame')) {
        return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    }
    return postHouse(base, '/houses/resident', { house: ref, row: item, person: p, same: true }, features);
}

/**
 * A row's link to its person undone (`POST <token>/houses/resident {house, row, unlink: true}`, feature
 * `house.residentSame`, spec 145 T36), whoever made it: the research does not link the row by itself again.
 * `row-unlinked`: it has no person. Never throws.
 */
export async function unlinkHouseRow(base: string, house: string, row: string,
    features: readonly string[] | null | undefined): Promise<HouseWriteResult> {
    const ref = houseRef(house);
    const item = idOf(row);
    if (!ref || !item || !houseFeature(features, 'house.residentSame')) return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    return postHouse(base, '/houses/resident', { house: ref, row: item, unlink: true }, features);
}

// ==================== A TOWN'S HOUSES AT ONCE (spec 145 T18) ====================

/**
 * What is asked for a town's houses at once (the Houses window's town ⋯): their location looked up
 * (`POST /houses/locate`, `house.locate`), their histories (`POST /houses/request {houses, top?}`,
 * `house.requestMany`), their stories (`POST /houses/story {houses}`, `house.storyMany`); spec 145 T34, T35: the
 * family of their people off the tree found (`POST /houses/family {houses, find: true, check?}`, `house.familyFind`),
 * their research one holder further (`POST /houses/extend {houses, dir, top?}`, `house.extend`).
 */
export type HouseManyKind = 'locate' | 'request' | 'story' | 'family' | 'extend';

const HOUSE_MANY: Readonly<Record<HouseManyKind, { path: string; feature: HouseFeature }>> = {
    locate: { path: '/houses/locate', feature: 'house.locate' },
    request: { path: '/houses/request', feature: 'house.requestMany' },
    story: { path: '/houses/story', feature: 'house.storyMany' },
    family: { path: '/houses/family', feature: 'house.familyFind' },
    extend: { path: '/houses/extend', feature: 'house.extend' },
};

/** Whether the research takes a town's houses at once for this (its feature, on a device what the gateway carries). */
export function houseManyFeature(features: readonly string[] | null | undefined, kind: HouseManyKind): boolean {
    return houseFeature(features, HOUSE_MANY[kind].feature);
}

/** The research's estimate of the new tasks: minutes, and the price only once it measured it. */
export interface HouseManyEstimate {
    minutes: number;
    usd?: number;
    measured: boolean;
}

/**
 * A preview or a write for a town's houses: `houses` the houses that get work, `alive` those whose task lives
 * already (moved on, `made: false`), `skipped` those that need nothing (by `reasonCode`, never an error), `tasks` the
 * new sessions of the agent, `made` the tasks made now (a write), `estimate` for the new tasks.
 */
export type HouseManyResult =
    | { ok: true; preview: boolean; houses: string[]; alive: string[]; skipped: HouseTaskSkipped[]; tasks: number; made: number;
        estimate: HouseManyEstimate; head: string; parent: string;
        /** `family` (spec 145 T34): the hypotheses made (a preview: would be made) and, written, each of them. */
        hypotheses?: number; found?: HouseFamilyFound[];
        /** `family` (spec 145 T36): the rows linked to people of the tree (a preview: would be linked). */
        links?: number }
    | Extract<HouseWriteResult, { ok: false }>;

const houseRefs = (v: unknown): string[] => (Array.isArray(v) ? v.slice(0, MAX_ITEMS) : [])
    .map(h => (typeof h === 'string' ? houseRef(h) : undefined)).filter((h): h is string => !!h);

/**
 * The reply to a town's houses at once: the preview's `{preview, houses, alive, skipped, tasks, estimate}`, or the
 * write's `{locate | tasks, towns?, skipped, estimate}` (each task with its houses or its house and `made`).
 */
export function houseManyReply(kind: HouseManyKind, status: number, body: unknown,
    features: readonly string[] | null | undefined): HouseManyResult {
    const r = asRecord(body) ?? {};
    if (status < 200 || status >= 300) {
        const refused = houseWriteReply(status, body, features);
        return refused.ok ? { ok: false, code: 'unknown', status, reason: '', bridgeCode: '' } : refused;
    }
    const skipped = skippedOf(r.skipped);
    const estimate = manyEstimate(r.estimate);
    const head = isResearchHead(r.head) ?? '', parent = isResearchHead(r.parent) ?? '';
    const n = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);
    if (r.preview === true) {
        return {
            ok: true, preview: true, houses: houseRefs(r.houses), alive: houseRefs(r.alive), skipped, tasks: n(r.tasks), made: 0, estimate, head, parent,
            ...(kind === 'family' ? { hypotheses: n(r.hypotheses), links: linksOf(r.links) } : {}),
        };
    }
    // A write: each task with the houses it took (`locate`, `tasks` of the history) or its house (`tasks` of the story).
    const list = (kind === 'locate' ? r.locate : r.tasks);
    const houses: string[] = [], alive: string[] = [];
    let made = 0;
    for (const x of Array.isArray(list) ? list.slice(0, MAX_ITEMS) : []) {
        const t = asRecord(x);
        if (!t || !idOf(t.task)) continue;
        const of = Array.isArray(t.houses) ? houseRefs(t.houses) : houseRefs([t.house]);
        if (t.made === true) { made++; houses.push(...of); } else alive.push(...of);
    }
    const found = kind === 'family' ? familyFound(r.hypotheses) : undefined;
    return { ok: true, preview: false, houses, alive, skipped, tasks: made, made, estimate, head, parent, ...(found ? { hypotheses: found.length, found, links: linksOf(r.links) } : {}) };
}

/** The most houses in one request for a town's houses at once (more: `400 house.many`): more go in parts. */
export const HOUSE_MANY_MAX = 100;

/**
 * Ask for a town's houses at once (spec 145 T18): `preview` tells what would happen (nothing written), a write the
 * same body without it; `top` (the histories and the extensions) puts their tasks on top of the queue. `family`:
 * `check: false` the hypotheses alone, without their checks; `extend`: its way `dir` (required). The houses go in parts
 * of at most HOUSE_MANY_MAX, summed; the first refusal ends it (the parts before it stay made). Never throws.
 */
export async function requestHousesMany(base: string, kind: HouseManyKind, houses: readonly string[],
    features: readonly string[] | null | undefined,
    opts: { preview?: boolean; top?: boolean; check?: boolean; dir?: HouseExtendDir } = {}): Promise<HouseManyResult> {
    const invalid: HouseManyResult = { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    if (!houseManyFeature(features, kind)) return invalid;
    if (kind === 'extend' && !(opts.dir && EXTEND_DIRS.includes(opts.dir))) return invalid;
    const refs = [...new Set(houses.map(houseRef).filter((h): h is string => !!h))];
    if (!refs.length) return invalid;
    const all: Extract<HouseManyResult, { ok: true }> = {
        ok: true, preview: !!opts.preview, houses: [], alive: [], skipped: [], tasks: 0, made: 0,
        estimate: { minutes: 0, measured: true, usd: 0 }, head: '', parent: '',
        ...(kind === 'family' ? { hypotheses: 0, links: 0, ...(opts.preview ? {} : { found: [] }) } : {}),
    };
    for (let i = 0; i < refs.length; i += HOUSE_MANY_MAX) {
        const body = {
            houses: refs.slice(i, i + HOUSE_MANY_MAX),
            ...(kind === 'family' ? { find: true, ...(opts.check === false ? { check: false } : {}) } : {}),
            ...(kind === 'extend' ? { dir: opts.dir } : {}),
            ...((kind === 'request' || kind === 'extend') && opts.top !== undefined ? { top: opts.top } : {}),
            ...(opts.preview ? { preview: true } : {}),
        };
        const res = await postWrite(`${base}${HOUSE_MANY[kind].path}`, JSON.stringify(body));
        const part: HouseManyResult = !res ? { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' }
            : res.text === TIMED_OUT ? { ok: false, code: 'timeout', status: 0, reason: '', bridgeCode: '' }
            : houseManyReply(kind, res.status, jsonOf(res.text), features);
        if (!part.ok) return i > 0 && !opts.preview ? all : part;
        all.houses.push(...part.houses);
        all.alive.push(...part.alive);
        all.skipped.push(...part.skipped);
        all.tasks += part.tasks;
        all.made += part.made;
        if (all.hypotheses !== undefined) all.hypotheses += part.hypotheses ?? 0;
        if (all.links !== undefined) all.links += part.links ?? 0;
        if (all.found && part.found) all.found.push(...part.found);
        all.estimate.minutes += part.estimate.minutes;
        all.estimate.measured &&= part.estimate.measured;
        all.estimate.usd = all.estimate.usd !== undefined && part.estimate.usd !== undefined ? all.estimate.usd + part.estimate.usd : undefined;
        all.head = part.head || all.head;
        if (!all.parent) all.parent = part.parent;
    }
    if (all.estimate.usd === undefined || !all.estimate.measured) delete all.estimate.usd;
    return all;
}

export type PrivatePicturesWriteResult =
    | { ok: true; private: boolean; head: string; parent: string }
    | Extract<HouseWriteResult, { ok: false }>;

/** The reply to `POST /settings/pictures`, typed. */
export function privatePicturesReply(status: number, body: unknown, features: readonly string[] | null | undefined, sent: boolean): PrivatePicturesWriteResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) {
        return { ok: true, private: typeof r.private === 'boolean' ? r.private : sent, head: isResearchHead(r.head) ?? '', parent: isResearchHead(r.parent) ?? '' };
    }
    const refused = houseWriteReply(status, body, features);
    return refused.ok ? { ok: false, code: 'unknown', status, reason: '', bridgeCode: '' } : refused;
}

/**
 * The research's setting "for private use: also pictures without a free licence" (`POST <token>/settings/pictures
 * {private}`, feature `settings.privatePictures`, spec 145 T15 §3). Never throws.
 */
export async function setPrivatePictures(base: string, on: boolean, features: readonly string[] | null | undefined): Promise<PrivatePicturesWriteResult> {
    if (!houseFeature(features, 'settings.privatePictures')) return { ok: false, code: 'invalid', status: 0, reason: '', bridgeCode: '' };
    const res = await postWrite(`${base}/settings/pictures`, JSON.stringify({ private: on }));
    if (!res) return { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
    if (res.text === TIMED_OUT) return { ok: false, code: 'timeout', status: 0, reason: '', bridgeCode: '' };
    return privatePicturesReply(res.status, jsonOf(res.text), features, on);
}
