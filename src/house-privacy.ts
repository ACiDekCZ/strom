/**
 * A house in outputs (spec 030 §10, K1.4, K1.4a): the book, the saved HTML
 * and the family pages show a house as history, never as today's address.
 * The rules are those of src/privacy.ts (who is living, who is of the last
 * ~100 years, RECENT_YEARS) applied to one house:
 *
 * - today's owners and residents never (nothing asks for them; a holder or a
 *   resident the tree does not know, of the last ~100 years, is left out);
 * - the living without their names (the output's privacy names them);
 * - people of the last ~100 years by name and role only, without years, and
 *   their facts at the house left out;
 * - "lived in the house", not "owned it", unless a source shows the holding;
 * - the research's events of the last ~100 years and its sensitive events
 *   (confiscation, expulsion, collectivisation, auctions, allotments) left
 *   out, a sensitive one until a person reveals it (HouseUserData.revealInOutputs);
 * - the house's location (spec 145 T10: not personal data, whoever lived there)
 *   unless hidden by hand (HouseUserData.hideLocation: the hand wins, always) or
 *   left out by the output's own choice ("House location and map", from
 *   Settings › Data and privacy), with how sure its number's match with today's
 *   place is.
 *
 * In the app everything shows (the living by today's rules); this is for
 * outputs only. `now` comes from the caller (fixed in tests).
 */

import type { HouseId, HouseUserData, Person, PersonId, StromData } from './types.js';
import type { HouseEvent, HouseHolder, HouseResearch, HouseResident, HouseStoryText } from './house-bridge.js';
import type { HouseFact, TreeHouse } from './houses.js';
import { inferBirthUpperBounds, isLivingPerson, isRecentPerson, recentFrom } from './privacy.js';
import { personResearchRef } from './verify.js';
import { yearOf } from './dates.js';
import { shortNameFinder, wholeNameFinder } from './gift-research-trace.js';
import { otherNameFinder } from './living-names.js';
import { storyPlainText } from './story-text.js';

/** What one output knows of the tree's people, built once for all its houses. */
export interface HousePrivacyContext {
    currentYear: number;
    /** The first year of the last ~100 years. */
    from: number;
    living: (id: PersonId) => boolean;
    recent: (id: PersonId) => boolean;
    /** The tree's person of a research's person ref (P…), or null. */
    personOfRef: (ref: string | undefined) => PersonId | null;
    /**
     * The tree's person a row of a house was taken into the tree as (HouseUserData.links), in the data the context is
     * built from: found also when the output's own data lost the link or the person with its protection.
     */
    linkedRow: (houseId: string, rowId: string) => PersonId | null;
    /** Whether a text names a living person of the tree by their whole name (or a namesake of one). */
    namesLiving: (text: string) => boolean;
}

/** The person a row of a house is linked to in `data`; the houses joined with it by hand (`merged`, either side) are it too. */
function linkedRowPerson(data: StromData, houseId: string, rowId: string): PersonId | null {
    const user = data.houses ?? {};
    const own = user[houseId as HouseId]?.links?.[rowId];
    if (own && data.persons[own.person]) return own.person;
    const apart = (a: string, b: string): boolean => !!user[a as HouseId]?.split?.includes(b as HouseId) || !!user[b as HouseId]?.split?.includes(a as HouseId);
    const seen = new Set<string>([houseId]);
    for (const id of seen) {
        const link = user[id as HouseId]?.links?.[rowId];
        if (link && data.persons[link.person]) return link.person;
        for (const [other, entry] of Object.entries(user)) {
            if (!seen.has(other) && (entry.merged?.includes(id as HouseId) || user[id as HouseId]?.merged?.includes(other as HouseId)) && !apart(id, other)) seen.add(other);
        }
    }
    return null;
}

export function housePrivacyContext(data: StromData, now: Date): HousePrivacyContext {
    const currentYear = now.getFullYear();
    const bounds = inferBirthUpperBounds(data);
    const living = new Map<PersonId, boolean>();
    const recent = new Map<PersonId, boolean>();
    let refs: Map<string, PersonId> | null = null;
    const person = (id: PersonId): Person | undefined => data.persons[id];
    let finder: ((text: string) => boolean) | null = null;
    const ctx: HousePrivacyContext = {
        currentYear,
        from: recentFrom(currentYear),
        living: id => {
            let v = living.get(id);
            if (v === undefined) {
                const p = person(id);
                v = !!p && !p.isPlaceholder && isLivingPerson(p, currentYear, bounds);
                living.set(id, v);
            }
            return v;
        },
        recent: id => {
            let v = recent.get(id);
            if (v === undefined) {
                const p = person(id);
                v = !!p && isRecentPerson(data, p, currentYear, bounds);
                recent.set(id, v);
            }
            return v;
        },
        personOfRef: ref => {
            if (!ref) return null;
            if (!refs) {
                refs = new Map();
                for (const p of Object.values(data.persons)) {
                    const r = personResearchRef(p);
                    if (r && !refs.has(r)) refs.set(r, p.id);
                }
            }
            return refs.get(ref) ?? null;
        },
        linkedRow: (houseId, rowId) => linkedRowPerson(data, houseId, rowId),
        namesLiving: text => {
            if (!finder) {
                const people = Object.values(data.persons).filter(p => !p.isPlaceholder);
                const living = people.filter(p => ctx.living(p.id));
                const whole = wholeNameFinder(living);
                const others = people.filter(p => !ctx.living(p.id));
                const short = shortNameFinder(living, others);
                const other = otherNameFinder(living, others, data);
                finder = t => whole(t) || short(t) || other(t);
            }
            // As it reads: a name with an emphasis inside (`**Eva** *Berg*`) is one name.
            return finder(storyPlainText(text));
        },
    };
    return ctx;
}

/**
 * The tree's person a holder's or a resident's row of a house is: the research's person (P…), else the person the
 * row was taken into the tree as ("Add to the tree…", HouseUserData.links, spec 145 T34 §3) while the tree has them.
 * An output's `data` may have lost the link with its protection: then the link of the context's own data (`linkedRow`),
 * the person not in `data` when the output leaves them out.
 */
export function houseRowPerson(data: StromData, houseId: string, ctx: Pick<HousePrivacyContext, 'personOfRef'> & Partial<Pick<HousePrivacyContext, 'linkedRow'>>,
    item: Pick<HouseHolder | HouseResident, 'id' | 'person'>): PersonId | null {
    const own = ctx.personOfRef(item.person);
    if (own) return own;
    const link = data.houses?.[houseId as HouseId]?.links?.[item.id];
    return link && data.persons[link.person] ? link.person : ctx.linkedRow?.(houseId, item.id) ?? null;
}

/** One of the house's people as an output shows them. */
/**
 * A house's holders or residents in time: by the year "from", on a tie by "to", else as the research wrote them (stable);
 * those without a year "from" after the rest (a row with only "to" by its "to" among them). The research keeps them in the
 * order it found them (1900, 1910, 1921, 1830…); the app's page and every output show them in time.
 */
export function houseHoldersChronological<T extends { from?: string; to?: string }>(list: readonly T[]): T[] {
    const inf = Number.POSITIVE_INFINITY;
    return list.map((item, i) => ({ item, i, from: yearOf(item.from) ?? inf, to: yearOf(item.to) ?? inf }))
        .sort((a, b) => (a.from - b.from) || (a.to - b.to) || (a.i - b.i))
        .map(x => x.item);
}

export interface HouseOutputPerson {
    personId: PersonId;
    /** Living: named as the output's privacy names the living. */
    living: boolean;
    /** Of the last ~100 years: name and role only, no years, no facts. */
    recent: boolean;
}

/** A holder or resident of the research as an output shows them. */
export interface HouseOutputHolder<T extends HouseHolder | HouseResident> {
    item: T;
    /** The tree's person, when the research names one. */
    personId: PersonId | null;
    living: boolean;
    /** Name and role only: no years. */
    noYears: boolean;
    /** "Owned the house" only with a source showing it; otherwise "lived in the house". */
    owned: boolean;
}

export interface HouseOutput {
    /** The tree's people of the house, by their first year there. */
    persons: HouseOutputPerson[];
    /** The tree's facts at the house an output may show (not those of people of the last ~100 years). */
    facts: HouseFact[];
    /** The research's events an output may show. */
    timeline: HouseEvent[];
    holders: HouseOutputHolder<HouseHolder>[];
    residents: HouseOutputHolder<HouseResident>[];
    /** The location an output may show, or null. */
    location: { lat: number; lng: number } | null;
    /**
     * How sure the location's match with the house's number is (spec 145 T3): confirmed by a person (placed or
     * confirmed in the app, or confirmed in the research), otherwise assumed. Null without a location shown.
     */
    locationSure: 'confirmed' | 'assumed' | null;
    /** The research's sensitive events still hidden (not revealed), by id. */
    sensitiveHidden: string[];
    /**
     * What outputs leave out: the research's events (sensitive and of the last ~100 years), the tree's facts, the
     * location; `locationBy` why the location is left out: hidden by hand (wins whatever the output chose), else the
     * output's choice (`location: false`).
     */
    hidden: { events: number; facts: number; location: boolean; locationBy: HouseLocationHiddenBy | null };
    /**
     * "Leave out the living" (`omitLiving`): living people of the tree lived at the house and are left out of
     * `persons` (the house still counts as one of people of the last ~100 years). Absent otherwise.
     */
    livingLeft?: true;
}

/**
 * The people of the tree whose names an output's mode of the protection of the living decides on (`named`: the
 * living and those of the last ~100 years, the tree's and the research's), and of them the living (`living`): the
 * count the dialog says ("N living people left out" / "The output includes N living people", 1201 N1), as the
 * page leaves out under "Leave out the living" only the living.
 */
export function houseOutputPeople(out: HouseOutput): { named: Set<PersonId>; living: Set<PersonId> } {
    const named = new Set<PersonId>();
    const living = new Set<PersonId>();
    for (const p of out.persons) {
        if (p.living || p.recent) named.add(p.personId);
        if (p.living) living.add(p.personId);
    }
    for (const h of [...out.holders, ...out.residents]) {
        if (!h.personId) continue;
        if (h.living || h.noYears) named.add(h.personId);
        if (h.living) living.add(h.personId);
    }
    return { named, living };
}

/** Why an output leaves out a house's location (spec 145 T10): by hand at the house, or the output's choice. */
export type HouseLocationHiddenBy = 'manual' | 'output';

/** What one output chose for its houses (spec 145 T10). */
export interface HouseOutputChoice {
    /** "House location and map": shown (default) or left out for every house of the output. */
    location?: boolean;
    /**
     * "Leave out the living" (spec 151 P2, story 4): the living are not among the house's people, holders and
     * residents at all (not named, not counted).
     */
    omitLiving?: boolean;
}

const yearsOf = (...dates: (string | undefined)[]): number[] =>
    dates.map(d => yearOf(d)).filter((y): y is number => y !== null);

/**
 * The house as an output may show it. `research` is the research's whole
 * result of the house (null: none read); `ctx` built once per output
 * (housePrivacyContext) or here from `data` and `now`; `choice` the output's
 * own (the location shown unless it says no).
 */
export function houseOutputFilter(house: TreeHouse, research: HouseResearch | null, data: StromData, now: Date,
    ctx: HousePrivacyContext = housePrivacyContext(data, now), choice: HouseOutputChoice = {}): HouseOutput {
    const user: HouseUserData | undefined = data.houses?.[house.id];
    const revealed = new Set(user?.revealInOutputs ?? []);
    const from = ctx.from;

    const all: HouseOutputPerson[] = house.personIds
        .filter(id => data.persons[id] && !data.persons[id].isPlaceholder)
        .map(id => ({ personId: id, living: ctx.living(id), recent: ctx.recent(id) }));
    const persons = choice.omitLiving ? all.filter(p => !p.living) : all;
    const shielded = new Set(all.filter(p => p.recent || p.living).map(p => p.personId));
    const facts = house.facts.filter(f => !shielded.has(f.personId) && !(f.year !== undefined && f.year >= from));
    const hiddenFacts = house.facts.length - facts.length;

    const sensitive = new Set(research?.sensitive ?? []);
    const timeline: HouseEvent[] = [];
    let hiddenEvents = 0;
    for (const e of research?.timeline ?? []) {
        const y = yearOf(e.date);
        const show = sensitive.has(e.id) ? revealed.has(e.id) : !(y !== null && y >= from);
        if (show) timeline.push(e); else hiddenEvents++;
    }
    const sensitiveHidden = [...sensitive].filter(id => !revealed.has(id));

    const holderOf = <T extends HouseHolder | HouseResident>(item: T): HouseOutputHolder<T> | null => {
        const personId = houseRowPerson(data, house.id, ctx, item);
        const inRecent = yearsOf(item.from, item.to).some(y => y >= from);
        if (personId) {
            const living = ctx.living(personId);
            const recent = living || ctx.recent(personId) || inRecent;
            return { item, personId, living, noYears: recent, owned: 'how' in item && item.sources.length > 0 };
        }
        // Someone the tree does not know, of the last ~100 years: possibly today's owner or resident — never.
        if (inRecent) return null;
        return { item, personId: null, living: false, noYears: false, owned: 'how' in item && item.sources.length > 0 };
    };
    const left = (h: HouseOutputHolder<HouseHolder | HouseResident> | null): boolean => !!h && !(choice.omitLiving && h.living);
    const holders = houseHoldersChronological(research?.holders ?? []).map(holderOf).filter((h): h is HouseOutputHolder<HouseHolder> => left(h));
    const residents = houseHoldersChronological(research?.residents ?? []).map(holderOf).filter((h): h is HouseOutputHolder<HouseResident> => left(h));

    const loc = user?.location
        ? { lat: user.location.lat, lng: user.location.lng }
        : research?.location ? { lat: research.location.lat, lng: research.location.lon } : null;
    // Not personal data (spec 145 T10): out only by hand (wins, always) or by the output's choice.
    const locationBy: HouseLocationHiddenBy | null = !loc ? null : user?.hideLocation ? 'manual' : choice.location === false ? 'output' : null;
    const location = loc && !locationBy ? loc : null;
    const locationSure = !location ? null
        : user?.location || research?.location?.confirmed ? 'confirmed' : 'assumed';

    return {
        persons, facts, timeline, holders, residents, location, locationSure, sensitiveHidden,
        hidden: { events: hiddenEvents, facts: hiddenFacts, location: !!loc && !location, locationBy },
        ...(persons.length < all.length ? { livingLeft: true as const } : {}),
    };
}

/**
 * The house's story an output shows (spec 145 T4, T8): the approved text, or the draft when the story is only a
 * draft yet — printed as the story, untagged (a draft is the researcher's word that it is not to be rewritten, not
 * a mark for readers); a newer version waiting beside an approved one never (the approved text goes). Neither the
 * people of the last ~100 years nor the facts the output leaves out keep it out: the story is not personal data
 * (Milan 28. 11.). Only a bulk output (the book, the family pages) may leave out a story in which a living person
 * appears, by its option (houseStoriesLiving off): `leaveOutLiving` is that output's judge of the living. A person of
 * the research the tree does not know counts as not living. Its text is never rewritten.
 */
export function houseStoryForOutput(research: HouseResearch | null, leaveOutLiving?: HousePrivacyContext | null): HouseStoryText | null {
    const story = research?.story;
    if (!story || story.status === null) return null;
    if (leaveOutLiving && houseStoryNamesLiving(research, leaveOutLiving)) return null;
    return {
        ...(story.title ? { title: story.title } : {}), text: story.text, facts: story.facts, sources: story.sources,
        ...(story.at ? { at: story.at } : {}), people: story.people,
    };
}

/**
 * Whether a living person of the tree appears in the house's story (the bulk outputs' option, spec 145 T8): among the
 * people the research says it names, or by their name in its title or text: whole (a namesake too: rather left out), with a
 * middle name the tree lacks, or by the initial and the surname unless a deceased is so named as well (1222).
 */
export function houseStoryNamesLiving(research: HouseResearch | null | undefined, ctx: HousePrivacyContext): boolean {
    const story = research?.story;
    if (!story || story.status === null) return false;
    return story.people.some(p => {
        const id = ctx.personOfRef(p.id);
        return !!id && ctx.living(id);
    }) || ctx.namesLiving(`${story.title ?? ''}\n${story.text}`);
}
