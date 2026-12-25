/**
 * Where each place of the tree stands (spec 034 §1): not on the map, queued
 * in the research, being looked up, waiting for an answer, not identified,
 * flagged by the app's own check, confirmed, placed (and by whom) or located
 * by its town. One function derives it from what the app knows — the tree's
 * locations, the research's place records from its GEDCOM, the live bridge
 * reply and the free check — so the Places dialog, the map, the person card
 * and the waiting list all say the same.
 *
 * Also here: the key places are grouped by (K4.4), the summary counts, the
 * state filter, the "By state" order, the counts and the preview of the bulk
 * look-up / check, and the small HTML badges of a state and an origin.
 */

import type { PlaceGeo, PlaceRecord, PlaceRecordName, StromData } from './types.js';
import type { CheckFinding } from './place-check.js';
import type { LiveWaiting } from './research-link.js';
import { originOfBy, type BridgePlace, type BridgePlaces, type BridgePlaceState } from './places-bridge.js';
import { placeGeoHash, sameCoords } from './place-records.js';
import { recordNameTag, variantGroupKey } from './place-groups.js';
import { placeKey, sortPlacesByName, townOfPlace, TOWN_POINT_PREFIX, type PlaceUsage } from './places.js';
import type { KnownStreets } from './streets.js';
import { formatFlexDate } from './dates.js';
import { getStringsForLang, type Language } from './strings.js';

export type PlaceState =
    | 'none'       // no location, nobody looks for it
    | 'missed'     // no location, the map's search did not find it (StromData.placesMissed)
    | 'queued'     // in the research's queue
    | 'running'    // the research works on it
    | 'confirm'    // the research has candidates, a question waits
    | 'undet'      // not identified (why + what would decide)
    | 'placed'     // identified, see origin
    | 'verified'   // confirmed by the research (date)
    | 'check'      // the app's check found something (§5); the location stays
    | 'town';      // located by its town (031)

/**
 * Who gave a location: the research (identified), a person in the research
 * (decided), a person here (hand: under the map's cross; pick: a result of the
 * map's search), the map by itself, another tree (other) — or nobody knows
 * (unknown: a location an older build wrote without its source).
 */
export type PlaceOrigin = 'research' | 'decided' | 'hand' | 'pick' | 'map' | 'other' | 'unknown';

export const PLACE_STATES: readonly PlaceState[] = ['none', 'missed', 'queued', 'running', 'confirm', 'undet', 'placed', 'verified', 'check', 'town'];

/** A person decided the location (by hand, a picked result, or in the research): the research never moves it, it only asks. */
export function isPersonOrigin(origin: PlaceOrigin | PlaceGeo['origin'] | undefined): boolean {
    return origin === 'hand' || origin === 'pick' || origin === 'decided';
}

/** The origin of a location of the tree: an older build's one without a source is "unknown", never "map" (D3). */
export function geoOrigin(geo: PlaceGeo): PlaceOrigin {
    return geo.origin ?? 'unknown';
}

export interface PlaceIdentity {
    state: PlaceState;
    /** placed / verified / check / town: who gave the location. */
    origin?: PlaceOrigin;
    /** ISO date of the identification or of the confirmation (verified). */
    at?: string;
    /** The place has a location on the map (placed, verified, check, town — and a queued check). */
    located: boolean;
    /** The research's record ("L…"). */
    record?: string;
    /** Today's name of the record, with its district and country when known. */
    today?: { name: string; district?: string; country?: string };
    /** The record's old names: other names that ended (research 1.25 `kind: alt` with a "to" year; every other name of an older research). */
    former?: PlaceRecordName[];
    /** The record's other names still in use (`kind: alt` without a "to" year, e.g. another language): never "formerly". */
    others?: PlaceRecordName[];
    /** The record's other spellings of the facts (`kind: form`): never "formerly". */
    spellings?: PlaceRecordName[];
    /** The research's sentence why it is there (or why it stays undetermined). */
    why?: string;
    /** undet: what would decide. */
    decide?: string;
    source?: { title: string; url?: string };
    /** confirm: how many candidates the question has (when the waiting list says). */
    candidates?: number;
    /** confirm: the waiting question's id. */
    waitingId?: string;
    /** check: the app's findings (§5), worst first. */
    checks?: CheckFinding[];
    /** "Keep": valid while the location stays (hash of the location). */
    keptAt?: string;
    /** town: the town's name the location comes from. */
    town?: string;
    /** A check the research could not decide: why. */
    checkWhy?: string;
}

export interface PlaceIdentityContext {
    data: StromData;
    /** `GET /places`, when the bridge answered. */
    live?: BridgePlaces | null;
    /** The app's check (checkPlacesCached). */
    checks?: ReadonlyMap<string, readonly CheckFinding[]>;
    /** The waiting list (for the number of candidates). */
    waiting?: readonly LiveWaiting[];
}

/** The research's record of a place (live first, then the tree's records) and its live state. */
function recordOf(key: string, ctx: PlaceIdentityContext): { id?: string; rec?: PlaceRecord | BridgePlace; state?: BridgePlaceState } {
    const form = ctx.live?.formsByKey[key];
    const id = form?.place ?? ctx.data.placeRefs?.[key];
    const rec = id ? ctx.live?.places[id] ?? ctx.data.placeRecords?.[id] : undefined;
    const liveRec = id ? ctx.live?.places[id] : undefined;
    return { id: rec ? id : undefined, rec, state: liveRec?.state ?? (rec ? undefined : form?.state) };
}

/** The state a record has without the bridge: from the tree's records. */
function storedState(rec: PlaceRecord): BridgePlaceState | undefined {
    if (rec.unlocated !== undefined) return 'unlocated';
    if (rec.coords && rec.by) return 'identified';
    return undefined;
}

/** How a place of the tree stands now. `key`: placeKey of the place. */
export function placeIdentity(key: string, ctx: PlaceIdentityContext): PlaceIdentity {
    const geo: PlaceGeo | undefined = ctx.data.places?.[key];
    const { id, rec, state: liveState } = recordOf(key, ctx);
    const state = liveState ?? (rec ? storedState(rec) : undefined);
    const out: PlaceIdentity = { state: 'none', located: !!geo };
    if (geo?.keptAt) out.keptAt = geo.keptAt;
    if (id && rec) {
        out.record = id;
        const live = rec as Partial<BridgePlace>;
        const today = rec.names[0]!;
        out.today = { name: today.name, ...(live.district ? { district: live.district } : {}), ...(live.country ? { country: live.country } : {}) };
        if (!out.today.district) {
            const d = rec.jurisdictions?.find(j => j.kind === 'district' && !j.to);
            if (d) out.today.district = d.name;
        }
        // Each other name by its kind, as the list of places tags it (recordNameTag): only an old name is "formerly";
        // never a spelling of the facts ("formerly Lhota Dolní") nor a name still in use ("formerly Wien").
        const other = rec.names.slice(1);
        const former = other.filter(n => recordNameTag(n) === 'old');
        const others = other.filter(n => recordNameTag(n) === 'alt');
        const spellings = other.filter(n => recordNameTag(n) === 'var');
        if (former.length) out.former = former;
        if (others.length) out.others = others;
        if (spellings.length) out.spellings = spellings;
        if (rec.why) out.why = rec.why;
        if (rec.source) out.source = rec.source;
        if (live.checkWhy) out.checkWhy = live.checkWhy;
    }

    if (state === 'running' || state === 'queued') {
        out.state = state;
        return out;
    }
    if (state === 'proposed' || state === 'conflict') {
        out.state = 'confirm';
        const w = ctx.waiting?.find(x => x.kind === 'place' && (x.place === id || x.id === id || (x.forms ?? []).some(f => placeKey(f) === key)));
        const waitingId = w?.id ?? (rec as Partial<BridgePlace> | undefined)?.waiting;
        if (waitingId) out.waitingId = waitingId;
        if (w?.candidates?.length) out.candidates = w.candidates.length;
        return out;
    }
    // A place placed or picked by a person stays where it was put, whatever the research could not decide.
    if (state === 'unlocated' && !(geo && isPersonOrigin(geo.origin))) {
        out.state = 'undet';
        if (rec?.unlocated) out.why = rec.unlocated;
        if (rec?.needs) out.decide = rec.needs;
        return out;
    }

    const findings = geo ? ctx.checks?.get(key) : undefined;
    if (geo && findings?.length) {
        out.state = 'check';
        out.checks = [...findings];
        out.origin = geoOrigin(geo);
        if (geo.at) out.at = geo.at;
        return out;
    }

    if (state === 'identified' && rec?.coords) {
        const local = geo?.origin && sameCoords(rec.coords, geo);
        const coordsDiffer = geo && !sameCoords(rec.coords, geo);
        if (rec.verified && !coordsDiffer) {
            out.state = 'verified';
            out.at = rec.verified;
            out.origin = local ? geo!.origin : originOfBy(rec.by) ?? 'research';
            out.located = true;
            return out;
        }
        out.state = 'placed';
        out.located = true;
        if (local || coordsDiffer) {
            // The app's own location: it wins (its origin, or "unknown" when an older build wrote none).
            out.origin = geoOrigin(geo!);
            if (geo!.at) out.at = geo!.at;
        } else {
            out.origin = originOfBy(rec.by) ?? 'research';
            if (rec.at) out.at = rec.at;
        }
        return out;
    }

    if (geo) {
        if (geo.byTown) {
            out.state = 'town';
            out.town = geo.byTown;
            out.origin = geoOrigin(geo);
            return out;
        }
        out.state = 'placed';
        out.origin = geoOrigin(geo);
        if (geo.at) out.at = geo.at;
        return out;
    }
    const missed = ctx.data.placesMissed?.[key];
    if (missed && !rec) {
        out.state = 'missed';
        out.at = missed.at;
    }
    return out;
}

/** The identities of many places at once. */
export function placeIdentities(keys: Iterable<string>, ctx: PlaceIdentityContext): Map<string, PlaceIdentity> {
    const out = new Map<string, PlaceIdentity>();
    for (const k of keys) out.set(k, placeIdentity(k, ctx));
    return out;
}

// ==================== GROUPING (K4.4) ====================

export interface IdentityKeyContext {
    data: StromData;
    live?: BridgePlaces | null;
    /** Renames from the history of places (placeKey → placeKey of today's name), step C. */
    aliases?: ReadonlyMap<string, string>;
    known?: KnownStreets;
}

/**
 * What a place is grouped by: its research record ("L…"), else today's name
 * when a rename unites it with another, else its town (`town:<key>`, 031 town
 * and houses), else its own key.
 */
export function identityKey(key: string, ctx: IdentityKeyContext): string {
    const group = variantGroupKey(key, ctx);
    if (group) return group;
    const town = townOfPlace(key, ctx.known);
    if (town) {
        const t = placeKey(town.town);
        // A house of a town that is one with other spellings belongs to that place (§4).
        if (t) return variantGroupKey(t, ctx) ?? TOWN_POINT_PREFIX + t;
    }
    return key;
}

/** The name a group is shown under: the record's today's name, else the most used way of writing among its places. */
export function identityHead(groupKey: string, members: readonly { key: string; usage: PlaceUsage }[], ctx: IdentityKeyContext): string {
    const rec = ctx.live?.places[groupKey] ?? ctx.data.placeRecords?.[groupKey];
    if (rec) return rec.names[0]!.name;
    let best: { display: string; count: number } | null = null;
    for (const m of members) if (!best || m.usage.count > best.count) best = { display: m.usage.display, count: m.usage.count };
    return best?.display ?? groupKey;
}

// ==================== SUMMARY, FILTER, ORDER ====================

/**
 * Whose turn a place is (§2): a person decides (check, confirm, not
 * identified, not found by the map), the research works (queued, being looked
 * up), nobody looked yet (none), or it is done (on the map).
 */
export type PlaceTurn = 'decide' | 'research' | 'none' | 'done';
/** The groups of the list, top to bottom (§2): to decide, not looked up, at the research, done. */
export const PLACE_TURNS: readonly PlaceTurn[] = ['decide', 'none', 'research', 'done'];
/** The chips of the summary, left to right (§2, §10): To decide · At the research · Not looked up · Done. */
const PLACE_CHIPS: readonly PlaceTurn[] = ['decide', 'research', 'none', 'done'];

export function placeTurn(state: PlaceState): PlaceTurn {
    switch (state) {
        case 'check': case 'confirm': case 'undet': case 'missed': return 'decide';
        case 'queued': case 'running': return 'research';
        case 'none': return 'none';
        case 'placed': case 'verified': case 'town': return 'done';
    }
}

/** The chips of the summary line: To decide · At the research · Not looked up · Done. */
export type PlaceStateFilter = 'all' | PlaceTurn;
export const PLACE_STATE_FILTERS: readonly PlaceStateFilter[] = ['all', 'decide', 'research', 'none', 'done'];

export function isPlaceStateFilter(v: unknown): v is PlaceStateFilter {
    return PLACE_STATE_FILTERS.includes(v as PlaceStateFilter);
}

/** Does a place pass a chip? */
export function placeStateMatches(id: PlaceIdentity, filter: PlaceStateFilter): boolean {
    return filter === 'all' || placeTurn(id.state) === filter;
}

export interface PlaceStateSummary {
    total: number;
    decide: number;
    research: number;
    none: number;
    done: number;
    /** Places with a location (on the map, a "check" place too). */
    map: number;
}

/** The counts of the summary line (houses and variants count as their own places). */
export function placeStateSummary(ids: Iterable<PlaceIdentity>): PlaceStateSummary {
    const s: PlaceStateSummary = { total: 0, decide: 0, research: 0, none: 0, done: 0, map: 0 };
    for (const id of ids) {
        s.total++;
        s[placeTurn(id.state)]++;
        if (id.located) s.map++;
    }
    return s;
}

/**
 * The chips to show: To decide · At the research · Not looked up · Done (the
 * design's order; the list's groups put "Not looked up" before the research)
 * — each only with a count, "At the research" only with the tree's research.
 * "Done" stays even at 0 (nothing on the map yet).
 */
export function placeSummaryChips(s: PlaceStateSummary, hasResearch: boolean): PlaceTurn[] {
    const out: PlaceTurn[] = [];
    for (const f of PLACE_CHIPS) {
        if (f === 'research' && !hasResearch) continue;
        if (s[f] > 0 || f === 'done') out.push(f);
    }
    return out;
}

/**
 * A group passes a filter when its head or any child passes; `children` says
 * which children to show (all when the head passes, else only those that pass).
 */
export function filterPlaceGroup<T>(head: T, children: readonly T[], passes: (x: T) => boolean): { pass: boolean; children: T[] } {
    if (passes(head)) return { pass: true, children: [...children] };
    const kids = children.filter(passes);
    return { pass: kids.length > 0, children: kids };
}

/** "By state", group by group (placeTurn): check → confirm → not identified / not found → not looked up → being looked up → queued → on the map. */
export const PLACE_STATE_ORDER: Readonly<Record<PlaceState, number>> = {
    check: 0, confirm: 1, undet: 2, missed: 2, none: 3, running: 4, queued: 5, placed: 6, verified: 6, town: 6,
};

export function placeStateRank(id: PlaceIdentity): number {
    return PLACE_STATE_ORDER[id.state];
}

/** Rows by state, inside a state by name (the dialog's collator). */
export function sortPlacesByState<T extends { key: string; usage: PlaceUsage }>(
    rows: readonly T[], lang: string, rank: (row: T) => number): T[] {
    return sortPlacesByName(rows, lang).sort((a, b) => rank(a) - rank(b));
}

// ==================== BULK: LOOK UP ALL / CHECK ALL ====================

/** Whether "Look up all" / "Check all" sends the place (what its preview counts). */
export function bulkTakes(id: PlaceIdentity, kind: 'look' | 'check'): boolean {
    if (kind === 'look') return id.state === 'none' || id.state === 'missed' || id.state === 'undet';
    return id.located && (id.state === 'placed' || id.state === 'verified' || id.state === 'check' || id.state === 'town');
}

/**
 * The places "Look up all" / "Check all" is about: its preview counts them and its button sends the ones taken.
 * The places of one record of the research (a town and its houses) are one place there, queued once: one of them
 * stands for all, the one the app's check found something about first.
 */
export function bulkPlaces(places: Iterable<readonly [string, PlaceIdentity]>, kind: 'look' | 'check'): [string, PlaceIdentity][] {
    const out: [string, PlaceIdentity][] = [];
    const ofRecord = new Map<string, number>();
    for (const [key, id] of places) {
        if (!id.record || !bulkTakes(id, kind)) { out.push([key, id]); continue; }
        const at = ofRecord.get(id.record);
        if (at === undefined) ofRecord.set(id.record, out.push([key, id]) - 1);
        else if (id.state === 'check' && out[at][1].state !== 'check') out[at] = [key, id];
    }
    return out;
}

/** "N places not on the map" / "M locations": the research's own counts of the whole tree, else the app's. */
export function bulkCounts(ids: Iterable<PlaceIdentity>, live?: BridgePlaces | null): { offMap: number; placed: number } {
    if (live?.counts) return { offMap: live.counts.offMap, placed: live.counts.placed };
    let offMap = 0;
    let placed = 0;
    for (const id of ids) {
        if (bulkTakes(id, 'look')) offMap++;
        else if (bulkTakes(id, 'check')) placed++;
    }
    return { offMap, placed };
}

export interface BulkLookPreview {
    /** Without a location: they go to the queue. */
    queue: number;
    /** Not identified: looked up again. */
    again: number;
    /** Waiting for an answer: skipped (answered in the waiting list). */
    skipConfirm: number;
    /** Already queued or being looked up: skipped. */
    skipResearch: number;
    /** What goes to the queue in all. */
    total: number;
}

/** What "Look up all not on the map" would do with these places. */
export function bulkLookPreview(ids: Iterable<PlaceIdentity>): BulkLookPreview {
    const p: BulkLookPreview = { queue: 0, again: 0, skipConfirm: 0, skipResearch: 0, total: 0 };
    for (const id of ids) {
        if (id.state === 'none' || id.state === 'missed') p.queue++;
        else if (id.state === 'undet') p.again++;
        else if (id.state === 'confirm') p.skipConfirm++;
        else if (id.state === 'queued' || id.state === 'running') p.skipResearch++;
    }
    p.total = p.queue + p.again;
    return p;
}

export interface BulkCheckPreview {
    /** Located places that go to the queue for a check. */
    total: number;
    /** Of them flagged by the app's check: they go first. */
    first: number;
    /** Of them placed or picked by a person: the research checks them but does not move them. */
    hand: number;
    /** Already queued or being looked up: skipped. */
    skipResearch: number;
    /** Waiting for an answer: skipped. */
    skipConfirm: number;
}

/** What "Check all locations" would do with these places. */
export function bulkCheckPreview(ids: Iterable<PlaceIdentity>): BulkCheckPreview {
    const p: BulkCheckPreview = { total: 0, first: 0, hand: 0, skipResearch: 0, skipConfirm: 0 };
    for (const id of ids) {
        if (id.state === 'queued' || id.state === 'running') { p.skipResearch++; continue; }
        if (id.state === 'confirm') { p.skipConfirm++; continue; }
        if (!id.located || id.state === 'undet' || id.state === 'none' || id.state === 'missed') continue;
        p.total++;
        if (id.state === 'check') p.first++;
        if (isPersonOrigin(id.origin)) p.hand++;
    }
    return p;
}

// ==================== BADGES ====================

const esc = (s: string): string =>
    s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** The glyph of each state (aria-hidden; the text says it). */
export const PLACE_STATE_GLYPHS: Readonly<Record<PlaceState, string>> = {
    none: '○', missed: '⊘', queued: '◌', running: '◐', confirm: '?', undet: '⊘', check: '!', verified: '✓', placed: '●', town: '●',
};

/**
 * The extra class of a glyph's span: fonts draw the queue's ◌ as a plain circle
 * (an empty radio button), so CSS draws it as a small dashed ring instead.
 */
export function placeGlyphClass(glyph: string): string {
    return glyph === PLACE_STATE_GLYPHS.queued ? 'place-glyph-queued' : '';
}

/** ⌖ the map, ✛ a person, ◆ the research, ⇄ elsewhere; an unknown source has none. */
export const PLACE_ORIGIN_GLYPHS: Readonly<Record<PlaceOrigin, string>> = {
    research: '◆', decided: '◆', hand: '✛', pick: '⌖', map: '⌖', other: '⇄', unknown: '',
};

/** An ISO date as the app writes dates ('3. 11. 2026', '3 Nov 2026', '3.11.2026'); '' when it is none. */
export function formatPlaceDate(iso: string | undefined, lang: Language): string {
    const day = iso?.slice(0, 10);
    return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? formatFlexDate(day, lang) : '';
}

/** The text of a state's badge. */
export function placeStateText(id: PlaceIdentity, lang: Language, short = false): string {
    const s = getStringsForLang(lang).places;
    if (short && id.state in s.stateShort) return s.stateShort[id.state as keyof typeof s.stateShort];
    switch (id.state) {
        case 'none': return s.state.none;
        case 'missed': return s.state.missed;
        case 'queued': return s.state.queued;
        case 'running': return s.state.running;
        case 'confirm': return id.candidates ? s.state.confirmN(id.candidates) : s.state.confirm;
        case 'undet': return s.state.undet;
        case 'check': return s.state.check;
        case 'verified': return s.state.verified(formatPlaceDate(id.at, lang));
        case 'town': return s.state.town(id.town ?? '');
        case 'placed': return s.state.placed;
    }
}

/** The text of an origin's badge. */
export function placeOriginText(origin: PlaceOrigin, lang: Language, at?: string): string {
    const o = getStringsForLang(lang).places.origin;
    switch (origin) {
        case 'research': return o.research(formatPlaceDate(at, lang));
        case 'decided': return o.decided(formatPlaceDate(at, lang));
        case 'hand': return o.hand;
        case 'pick': return o.pick;
        case 'map': return o.map;
        case 'other': return o.other;
        case 'unknown': return o.unknown;
    }
}

/**
 * Is the location confirmed — by a person or the research (a full point on
 * the map) — or did the map pick it by itself / nobody knows who (an outline
 * point)? "Keep" of the app's check confirms it while the location stays.
 */
export function isConfirmedLocation(id: PlaceIdentity, geo?: PlaceGeo): boolean {
    if (id.origin !== 'map' && id.origin !== 'unknown') return true;
    if (!id.keptAt) return false;
    return !geo || id.keptAt === placeGeoHash(geo);
}

/**
 * The quiet sentence under a location (§1): how sure it is. The research's
 * own why is shown by the caller ("Why here"); null for it and for a place
 * without a location.
 */
export function placeSureText(id: PlaceIdentity, lang: Language, geo?: PlaceGeo): string | null {
    if (!id.located || !id.origin) return null;
    const t = getStringsForLang(lang).places.sure;
    const d = formatPlaceDate(id.at, lang);
    if ((id.origin === 'map' || id.origin === 'unknown') && isConfirmedLocation(id, geo)) return t.kept;
    switch (id.origin) {
        case 'map': return t.map;
        case 'unknown': return t.unknown;
        case 'pick': return t.pick(d);
        case 'hand': return t.hand(d);
        case 'decided': return t.decided;
        case 'research': case 'other': return null;
    }
}

export interface PlaceBadgeOptions {
    /** The small badge (11.5 px, short text) of the person card and the map. */
    small?: boolean;
    /** Add the origin badge after the state of a located place (placed, verified, check, town). */
    origin?: boolean;
    /** Another class on the state badge (the Places dialog's hooks). */
    className?: string;
}

/** The origin badge: `<span class="place-origin" data-origin=…>` (an unknown source without a glyph). */
export function placeOriginBadge(origin: PlaceOrigin, lang: Language, at?: string, opts: { small?: boolean } = {}): string {
    const cls = opts.small ? 'place-origin is-small' : 'place-origin';
    const glyph = PLACE_ORIGIN_GLYPHS[origin];
    return `<span class="${cls}" data-origin="${origin}">${glyph ? `<span aria-hidden="true">${glyph}</span> ` : ''}${esc(placeOriginText(origin, lang, at))}</span>`;
}

/**
 * The state badge as HTML (texts escaped): `<span class="place-state"
 * data-state=…><span aria-hidden="true">glyph</span> text</span>`; with
 * `origin` the source's badge follows for every located place (§2: state
 * left, source right).
 */
export function placeStateBadge(id: PlaceIdentity, lang: Language, opts: PlaceBadgeOptions = {}): string {
    const cls = ['place-state', opts.small ? 'is-small' : '', opts.className ?? ''].filter(Boolean).join(' ');
    const title = id.state === 'running' ? ` title="${esc(getStringsForLang(lang).places.state.runningTitle)}"` : '';
    const badge = `<span class="${cls}" data-state="${id.state}"${title}><span${placeGlyphClass(PLACE_STATE_GLYPHS[id.state]) ? ` class="${placeGlyphClass(PLACE_STATE_GLYPHS[id.state])}"` : ''} aria-hidden="true">${PLACE_STATE_GLYPHS[id.state]}</span> ${esc(placeStateText(id, lang, opts.small))}</span>`;
    const withOrigin = opts.origin && id.origin && (id.state === 'placed' || id.state === 'verified' || id.state === 'check' || id.state === 'town');
    // A confirmed place says the date in its own badge; its origin badge without it.
    return withOrigin ? `${badge} ${placeOriginBadge(id.origin!, lang, id.state === 'verified' ? undefined : id.at, opts)}` : badge;
}
