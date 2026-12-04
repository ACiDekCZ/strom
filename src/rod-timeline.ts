/**
 * The timeline of a family line (1102 §5): what the page "Timeline of the
 * line" shows, as data. The line's events come from its people — births of
 * the members, the members' marriages (a married-in wife's marriage belongs to
 * her husband's line; a daughter's marriage to both lines, as "born into the
 * X line" in the husband's and "→ X line" in hers), deaths of the members
 * and of those who married in, moves (a change of the town between dated
 * records with a place) and emigration (an emigration record, whose place is
 * the place left, with an immigration record that follows it as the
 * destination; an immigration record, whose place is the place reached; or a
 * move between two located places in different countries). The history
 * layer adds, within the line's period, the events of the places the line's
 * people lived at in the years they lived there (the rule of a person's
 * history, livedSpan in history.ts): of such a place or of its whole region;
 * an event of the kind "other" only with a place.
 *
 * A protected person (living, privacy other than full) has no event and does
 * not count: the generation bars end at the last unprotected record. Pure.
 */

import { Partnership, PartnershipId, Person, PersonId, StromData } from './types.js';
import { ageReached, shownYear, widenYearSpan, joinYearSpans, yearOf, yearFraction, type AgeReached, type YearSpan } from './dates.js';
import { placeKey, townOfPlace } from './places.js';
import { Rod, RodId, RodPlaceSpan, placeSpans, rodGenerations } from './lineage.js';
import { NOT_RESIDENCE_EVENT_TYPES } from './events.js';
import { HISTORY_KINDS, HistoryKind, HistoryPayload, HistoryScope, PersonHistoryEnv, computeTimelineHistory, pickHistoryText } from './history.js';
import { ProtectedPersonPageTree, protectedHouseOutputs } from './person-page.js';
import type { HouseLifeEvent } from './house-events.js';
import { countryIdAt } from './map-context.js';
import { Language } from './strings.js';

export type RodTimelineKind = 'birth' | 'marriage' | 'death' | 'move' | 'emigration' | 'house' | 'history';
/** The chips of the page (§5.2): moves and emigration share one; the houses' events (spec 030 §13) have theirs. */
export type RodTimelineChip = 'birth' | 'marriage' | 'death' | 'move' | 'houses' | 'hist';
export const ROD_TIMELINE_CHIPS: readonly RodTimelineChip[] = ['birth', 'marriage', 'death', 'move', 'houses', 'hist'];

/**
 * The symbol of a chip's kind, the same the rows draw before a marriage's partner and a move's place (and the person
 * page's chart uses for its marks). History has no character of its own: its chip draws the symbol of the kind
 * "other" (each kind of history event has its symbol, `historyKindSvg`).
 */
export const ROD_TIMELINE_SYMBOLS: Readonly<Record<RodTimelineChip, string>> = {
    birth: '*', marriage: '⚭', death: '†', move: '→', houses: '⌂', hist: '',
};

export function rodTimelineChip(kind: RodTimelineKind): RodTimelineChip {
    return kind === 'history' ? 'hist' : kind === 'emigration' ? 'move' : kind === 'house' ? 'houses' : kind;
}

export interface RodTimelineHistory {
    id: string;
    from: number;
    to?: number;
    kind: HistoryKind;
    text: string;
    textLang: string;
    /** Where it comes from: the whole region, the place's history or a finding of the research's records. */
    scope: HistoryScope;
    /** The line's spelling of the place the event belongs to; none for an event of the whole region. */
    place?: string;
    /** An event of the whole region: the region's name, only when the line's history has two regions or more. */
    region?: string;
}

export interface RodTimelineEvent {
    kind: RodTimelineKind;
    year: number;
    /** The year as its record shows it when that says more than the bare year ("~1798", ">1880", spec 166 C19). */
    yearLabel?: string;
    /** The year with its fraction, for the order. */
    sort: number;
    /** The person the row is about (none for history). */
    personId?: PersonId;
    /** A marriage: the partner and the union. */
    partnerId?: PersonId;
    partnershipId?: PartnershipId;
    /** Birth, death, marriage: where; a move or emigration: where to (none: an emigration record without a known destination). */
    place?: string;
    /** A move or emigration: where from (none when not known). */
    from?: string;
    /** A marriage: the partner's birth line ('birth') or the line the member married into ('to'). */
    rod?: { id: RodId; rel: 'birth' | 'to' };
    /** A death: the age as precisely as the dates allow ("about 63"; none when they say nothing, spec 166 X2). */
    age?: AgeReached;
    history?: RodTimelineHistory;
    /** A house's event (spec 030 §13): a marriage into a house, a leaving, the last of a house. */
    house?: HouseLifeEvent;
}

export interface RodTimelineGeneration extends YearSpan {
    /** 1 = the founder's. */
    gen: number;
    from: number;
    to: number;
    /** Unprotected real members of the generation. */
    count: number;
}

export interface RodTimelineCentury {
    /** 18 = 1700–1799. */
    c: number;
    count: number;
}

export interface RodTimeline {
    rodId: RodId;
    /** First and last year of the line's records the page shows, each as shown ("~1798", spec 166 C19; null without any). */
    period: YearSpan | null;
    generations: RodTimelineGeneration[];
    /** The places' rows (max 6) and how many more there are. */
    places: RodPlaceSpan[];
    morePlaces: number;
    /** By year. */
    events: RodTimelineEvent[];
    /** Centuries with events, earliest first. */
    centuries: RodTimelineCentury[];
    /** The history layer is part of the page (the group is on and the research gave a payload). */
    history: boolean;
}

export interface RodTimelineInput {
    prot: ProtectedPersonPageTree;
    rodId: RodId;
    lang: Language;
    now: Date;
    /** The research's history (none: no layer). */
    history?: { payload: HistoryPayload; env?: PersonHistoryEnv } | null;
    /** The group "History" of the set (§5.5); off: no bands, no rows, no chip. */
    historyOn?: boolean;
    /** The houses' events (spec 030 §13); false: a set without houses (spec 145 T6). Default true. */
    houses?: boolean;
}

/** Rows of places on the overview (§5.2). */
export const ROD_TIMELINE_PLACES = 6;

/**
 * Events of a person's own that say nothing of where the person lived: the
 * shared set (rites, the body and the estate, a will, a part at another's
 * rite), a death record (the line shows deaths as their own events) and the
 * emigration records, which `points` takes apart as the place left and reached.
 */
const NOT_RESIDENCE: ReadonlySet<string> = new Set<string>([...NOT_RESIDENCE_EVENT_TYPES, 'death', 'emigration', 'immigration']);

function isWedding(u: Partnership): boolean {
    return u.status === 'married' || u.status === 'divorced';
}

/** Who carries a line in a union (as the lineages do): the man; a woman's partner of unrecorded sex. */
function carrierOf(tree: StromData, u: Partnership): PersonId | null {
    const a = tree.persons[u.person1Id];
    const b = u.person2Id ? tree.persons[u.person2Id] : undefined;
    if (!a || !b) return a?.gender === 'male' ? a.id : b?.gender === 'male' ? b.id : null;
    if (a.gender === 'male' && b.gender !== 'male') return a.id;
    if (b.gender === 'male' && a.gender !== 'male') return b.id;
    if (a.gender === 'female' && b.gender === 'unknown') return b.id;
    if (b.gender === 'female' && a.gender === 'unknown') return a.id;
    return null;
}

/** The town of a place, as a key: "Lopuchov 12" and "Lopuchov" are one town. */
function townKey(place: string): string {
    return placeKey(townOfPlace(place)?.town ?? place) || placeKey(place);
}

/** A place a person was at; `emig`: an emigration record ('out', the place left) or an immigration record ('in', the place reached). */
interface Point { sort: number; year: number; place: string; emig?: 'out' | 'in' }

/** An immigration record at most this many years after an emigration record is its destination. */
const EMIG_ARRIVAL_YEARS = 5;

/** The timeline of one line; null for a line the tree does not have. */
export function buildRodTimeline(input: RodTimelineInput): RodTimeline | null {
    const { prot, rodId, lang } = input;
    const index = prot.lineages;
    const rod: Rod | undefined = index.rods.get(rodId);
    if (!rod) return null;
    const tree = prot.tree;
    const geo = index.data.places ?? {};
    const shielded = (id: PersonId): boolean => prot.privacy !== 'full' && prot.living.has(id);
    const real = (id: PersonId | undefined | null): Person | undefined => {
        if (!id) return undefined;
        const p = tree.persons[id];
        return p && !p.isPlaceholder && !shielded(id) ? p : undefined;
    };
    const members = rod.memberIds.filter(id => !!real(id));
    const memberSet = new Set(rod.memberIds);
    const spouses = [...new Set(rod.spouses.map(s => s.personId))].filter(id => !!real(id));
    const events: RodTimelineEvent[] = [];
    const sortOf = (date: string | undefined, year: number): number => year + yearFraction(date);
    // A row's year as its record shows it, when that says more than the bare year (spec 166 C19).
    const labelOf = (date: string | undefined, year: number): { yearLabel?: string } => {
        const shown = widenYearSpan(null, date)?.fromLabel ?? '';
        return shown && shown !== String(year) ? { yearLabel: shown } : {};
    };
    // The period's ends, as the rows show them.
    let span: YearSpan | null = null;
    const spanOf = (date: string | undefined): void => { span = widenYearSpan(span, date); };

    // Countries of located places, once per place.
    const countries = new Map<string, number>();
    const countryOf = (place: string): number => {
        const key = placeKey(place);
        let c = countries.get(key);
        if (c === undefined) {
            const g = geo[key];
            c = g && Number.isFinite(g.lat) && Number.isFinite(g.lon) ? countryIdAt(g.lon, g.lat) : -1;
            countries.set(key, c);
        }
        return c;
    };
    const abroad = (a: string, b: string): boolean => {
        const x = countryOf(a), y = countryOf(b);
        return x >= 0 && y >= 0 && x !== y;
    };

    // Where a person lived: the birth, the own events with a place, the births of the children.
    const points = (p: Person): Point[] => {
        const out: Point[] = [];
        const add = (date: string | undefined, place: string | undefined, emig?: Point['emig']): void => {
            const y = yearOf(date);
            const at = place?.trim();
            if (y === null || !at) return;
            out.push({ sort: sortOf(date, y), year: y, place: at, ...(emig ? { emig } : {}) });
        };
        add(p.birthDate, p.birthPlace);
        for (const ev of p.events ?? []) {
            if (ev.type === 'emigration') add(ev.date, ev.place, 'out');
            else if (ev.type === 'immigration') add(ev.date, ev.place, 'in');
            else if (!NOT_RESIDENCE.has(ev.type)) add(ev.date, ev.place);
        }
        for (const uid of p.partnerships) {
            const u = tree.partnerships[uid];
            for (const kid of u?.childIds ?? []) {
                const c = real(kid);
                if (c) add(c.birthDate, c.birthPlace);
            }
        }
        out.sort((a, b) => a.sort - b.sort);
        // No birth point: the first baptism stands in for it, up to the first real point, with the birthplace
        // when it is known (only the birth date is missing), else with the baptism's place (as on the person's
        // chart, residencePoints).
        const born = p.birthPlace?.trim();
        if (!born || yearOf(p.birthDate) === null) {
            const before = out.length;
            const first = out[0];
            for (const ev of p.events ?? []) if (ev.type === 'baptism') add(ev.date, born || ev.place);
            const baptisms = out.splice(before).sort((a, b) => a.sort - b.sort);
            if (baptisms[0] && (!first || baptisms[0].sort < first.sort)) out.unshift(baptisms[0]);
        }
        return out;
    };

    const seenMove = new Set<string>();
    const seenEmig = new Set<string>();
    /**
     * A person's moves and emigration. A married-in spouse (`fromYear` the
     * wedding): moves from the wedding on (moving in is the marriage itself),
     * an emigration record whenever it is (with the spouse's line of birth).
     */
    const moves = (id: PersonId, p: Person, fromYear: number | null, birthRod?: RodTimelineEvent['rod']): void => {
        let prev: Point | null = null;
        let last: Point | null = null;
        const pts = points(p);
        // Immigration records already shown as the destination of an emigration record.
        const arrivals = new Set<Point>();
        for (const [i, pt] of pts.entries()) {
            const before = fromYear !== null && pt.year < fromYear;
            if (pt.emig) {
                const key = `${id}|${pt.year}|${pt.emig}|${townKey(pt.place)}`;
                if (!arrivals.has(pt) && !seenEmig.has(key)) {
                    seenEmig.add(key);
                    const tag = before && birthRod ? { rod: birthRod } : {};
                    if (pt.emig === 'out') {
                        // The record's place is where the person left from; the destination is an
                        // immigration record that follows (before another emigration record).
                        let to: Point | undefined;
                        for (const q of pts.slice(i + 1)) {
                            if (q.emig === 'out' || q.year - pt.year > EMIG_ARRIVAL_YEARS) break;
                            if (q.emig === 'in') { to = q; break; }
                        }
                        if (to) arrivals.add(to);
                        const dest = to && townKey(to.place) !== townKey(pt.place) ? { place: to.place } : {};
                        events.push({ kind: 'emigration', year: pt.year, sort: pt.sort, personId: id, from: pt.place, ...dest, ...tag });
                    } else {
                        // An immigration record's place is where the person arrived.
                        const was = before ? last : prev;
                        const from = was && townKey(was.place) !== townKey(pt.place) ? { from: was.place } : {};
                        events.push({ kind: 'emigration', year: pt.year, sort: pt.sort, personId: id, place: pt.place, ...from, ...tag });
                    }
                }
            } else if (!before && prev && townKey(prev.place) !== townKey(pt.place)) {
                // One row for a couple moving together (the member's, who comes first).
                const key = `${pt.year}|${townKey(prev.place)}|${townKey(pt.place)}`;
                if (!seenMove.has(key)) {
                    seenMove.add(key);
                    events.push({ kind: abroad(prev.place, pt.place) ? 'emigration' : 'move', year: pt.year, sort: pt.sort, personId: id, from: prev.place, place: pt.place });
                }
            }
            last = pt;
            if (!before) prev = pt;
        }
    };

    const death = (id: PersonId, p: Person): void => {
        const y = yearOf(p.deathDate);
        if (y === null) return;
        // The age as precisely as the dates allow: "about 63" of a birth about 1798, none of "~1829" and ">1880".
        const age = yearOf(p.birthDate) !== null ? ageReached(p.birthDate, p.deathDate) : null;
        events.push({ kind: 'death', year: y, ...labelOf(p.deathDate, y), sort: sortOf(p.deathDate, y) + 0.001, personId: id,
            ...(p.deathPlace?.trim() ? { place: p.deathPlace.trim() } : {}), ...(age ? { age } : {}) });
        spanOf(p.deathDate);
    };

    const seenUnion = new Set<PartnershipId>();
    for (const id of members) {
        const p = real(id)!;
        const b = yearOf(p.birthDate);
        if (b !== null) {
            events.push({ kind: 'birth', year: b, ...labelOf(p.birthDate, b), sort: sortOf(p.birthDate, b) - 0.001, personId: id, ...(p.birthPlace?.trim() ? { place: p.birthPlace.trim() } : {}) });
            spanOf(p.birthDate);
        }
        death(id, p);
        for (const uid of p.partnerships) {
            const u = tree.partnerships[uid];
            if (!u || seenUnion.has(uid) || !isWedding(u)) continue;
            const y = yearOf(u.startDate);
            const partnerId = u.person1Id === id ? u.person2Id : u.person1Id;
            if (y === null || !partnerId || !real(partnerId)) continue;
            seenUnion.add(uid);
            const carrier = carrierOf(tree, u);
            const partnerRod = index.rodByPerson.get(partnerId) ?? null;
            let rel: RodTimelineEvent['rod'];
            const other = partnerRod ? index.rods.get(partnerRod) : undefined;
            if (other && partnerRod && partnerRod !== rodId && !memberSet.has(partnerId) && !other.small) {
                // The partner carries: the member married into the partner's line; else the partner came from
                // another line (not one the partner founds: a wife "from nowhere" has no line of birth to name).
                if (carrier === partnerId) rel = { id: partnerRod, rel: 'to' };
                else if (other.founderId !== partnerId) rel = { id: partnerRod, rel: 'birth' };
            }
            spanOf(u.startDate);
            events.push({
                kind: 'marriage', year: y, ...labelOf(u.startDate, y), sort: sortOf(u.startDate, y), personId: id, partnerId, partnershipId: uid,
                ...(u.startPlace?.trim() ? { place: u.startPlace.trim() } : {}), ...(rel ? { rod: rel } : {}),
            });
        }
        moves(id, p, null);
    }
    for (const id of spouses) {
        const p = real(id)!;
        death(id, p);
        // A married-in spouse's moves from the wedding on (moving in is the marriage itself).
        let wed: number | null = null;
        for (const uid of p.partnerships) {
            const u = tree.partnerships[uid];
            if (!u) continue;
            const other = u.person1Id === id ? u.person2Id : u.person1Id;
            if (!other || !memberSet.has(other)) continue;
            const y = yearOf(u.startDate);
            if (y !== null) wed = wed === null ? y : Math.min(wed, y);
        }
        const own = index.rodByPerson.get(id);
        const born = own ? index.rods.get(own) : undefined;
        const birthRod = born && own && own !== rodId && !born.small && born.founderId !== id ? { id: own, rel: 'birth' as const } : undefined;
        moves(id, p, wed ?? Infinity, birthRod);
    }

    // The period: the records shown (the history layer is cut to it).
    let from = Infinity, to = -Infinity;
    for (const e of events) { from = Math.min(from, e.year); to = Math.max(to, e.year); }
    // Each end with the label of its record (a move's year is a bare one; spec 166 C19).
    const dated = span as YearSpan | null;
    const period: YearSpan | null = from > to ? null : {
        from, to,
        fromLabel: dated && dated.from === from ? dated.fromLabel : String(from),
        toLabel: dated && dated.to === to ? dated.toLabel : String(to),
    };

    // The generations (§5.2): a bar per generation of unprotected members; a living one (full data) up to now.
    const nowYear = input.now.getFullYear();
    const generations: RodTimelineGeneration[] = [];
    rodGenerations(index, rodId).forEach((ids, i) => {
        let gen: YearSpan | null = null, count = 0;
        for (const id of ids) {
            const p = real(id);
            if (!p) continue;
            count++;
            // Each end as its record shows it ("~1798", ">1880"); a living one (full data) up to now.
            const born = widenYearSpan(null, p.birthDate);
            const died = widenYearSpan(null, p.deathDate);
            const end: YearSpan | null = died ?? (prot.living.has(id) ? { from: nowYear, to: nowYear, fromLabel: String(nowYear), toLabel: String(nowYear) } : born);
            const one = born && end ? { from: born.from, to: Math.max(born.to, end.to), fromLabel: born.fromLabel, toLabel: end.to >= born.to ? end.toLabel : born.toLabel }
                : born ?? end;
            if (one) gen = gen ? joinYearSpans([gen, one]) : one;
        }
        if (count && gen) generations.push({ gen: i + 1, ...gen, count });
    });

    const allPlaces = placeSpans(tree, [...rod.memberIds, ...rod.spouses.map(s => s.personId)], rod.familyIds, memberSet, id => shielded(id));

    // The history layer (§5.1, §5.5): the events of the places the line's people lived at in the years they
    // lived there (spec 166 N8: the rule of a person's history, livedSpan, not every place of the line over its
    // whole period), each once; hidden as each person's history hides it. A protected person counts for none.
    const hist = input.history && input.historyOn !== false ? input.history : null;
    if (hist && period) {
        const p = hist.payload;
        const byId = new Map(p.events.map(e => [e.id, e]));
        const people = [...new Set<PersonId>([...rod.memberIds, ...rod.spouses.map(s => s.personId)])].filter(id => !!real(id));
        const lived = computeTimelineHistory(tree, people, p, lang, {
            ...(hist.env?.queue ? { queue: hist.env.queue } : {}), ...(hist.env?.kinds ? { kinds: hist.env.kinds } : {}), now: nowYear,
        });
        const done = new Set<string>();
        // The regions of the region events kept: named on their rows only when there are two or more.
        const regionNames = new Map<string, string>();
        const regionOf = new Map<RodTimelineHistory, string>();
        const add = (id: string, place?: string): void => {
            const ev = byId.get(id);
            if (!ev || done.has(id)) return;
            if (ev.from < period.from || ev.from > period.to) return;
            // "Other" says something only of a place of the line, not of the whole region.
            if (ev.kind === 'other' && ev.scope === 'region') return;
            const t = pickHistoryText(ev.text, lang, p.lang);
            if (!t) return;
            done.add(id);
            const history: RodTimelineHistory = {
                id: ev.id, from: ev.from, ...(ev.to !== undefined && ev.to > ev.from ? { to: ev.to } : {}), kind: ev.kind,
                text: t.text, textLang: t.lang, scope: ev.scope, ...(ev.scope !== 'region' && place ? { place } : {}),
            };
            if (ev.scope === 'region' && ev.region) {
                regionOf.set(history, ev.region.id);
                if (!regionNames.has(ev.region.id)) regionNames.set(ev.region.id, pickHistoryText(ev.region.name, lang, p.lang)?.text ?? ev.region.id);
            }
            events.push({ kind: 'history', year: ev.from, sort: ev.from, history });
        };
        for (const e of lived.events) add(e.id);
        for (const id of people) for (const e of lived.local.get(id) ?? []) add(e.id, e.place);
        if (regionNames.size >= 2) for (const [h, id] of regionOf) h.region = regionNames.get(id);
    }

    // The houses' events of the line's people (spec 030 §13), as the set's outputs show the houses.
    const ofLine = new Set<PersonId>([...members, ...spouses]);
    for (const h of input.houses === false ? [] : protectedHouseOutputs(prot, input.now).events) {
        if (ofLine.has(h.personId)) events.push({ kind: 'house', year: h.year, sort: h.year + 0.5, personId: h.personId, house: h });
    }

    events.sort((a, b) => a.sort - b.sort || (a.kind === 'history' ? -1 : 0) - (b.kind === 'history' ? -1 : 0));
    const perCentury = new Map<number, number>();
    for (const e of events) {
        const c = Math.floor(e.year / 100) + 1;
        perCentury.set(c, (perCentury.get(c) ?? 0) + 1);
    }
    const centuries = [...perCentury.entries()].sort((a, b) => a[0] - b[0]).map(([c, count]) => ({ c, count }));
    return {
        rodId, period, generations,
        places: allPlaces.slice(0, ROD_TIMELINE_PLACES), morePlaces: Math.max(0, allPlaces.length - ROD_TIMELINE_PLACES),
        events, centuries, history: !!hist,
    };
}

/** The kinds of history on the timeline, in the order of the kinds (the page's second row of chips, 121 §9). */
export function rodTimelineHistKinds(tl: RodTimeline): HistoryKind[] {
    const on = new Set<HistoryKind>();
    for (const e of tl.events) if (e.history) on.add(e.history.kind);
    return HISTORY_KINDS.filter(k => on.has(k));
}

/** The century opened at first (§5.2): the one with the most events, the earlier on a tie; null without events. */
export function rodTimelineMainCentury(tl: RodTimeline): number | null {
    let best: RodTimelineCentury | null = null;
    for (const c of tl.centuries) if (!best || c.count > best.count) best = c;
    return best ? best.c : null;
}

/**
 * The overview's axis (§5.2): the whole period (generation bars included)
 * rounded out to ten years, and its labels every 100, 50 or 25 years by the
 * span (over 200, over 80, else).
 */
export function rodTimelineAxis(lo: number, hi: number): { a: number; b: number } {
    let a = Math.floor(lo / 10) * 10;
    let b = Math.ceil((hi + 1) / 10) * 10;
    if (b - a < 30) { const m = (a + b) / 2; a = Math.floor((m - 15) / 10) * 10; b = a + 30; }
    return { a, b };
}

export function rodTimelineTicks(a: number, b: number): number[] {
    const span = b - a;
    const step = span > 200 ? 100 : span > 80 ? 50 : 25;
    const out: number[] = [];
    for (let y = Math.ceil(a / step) * step; y <= b; y += step) out.push(y);
    return out;
}
