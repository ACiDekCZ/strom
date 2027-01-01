/**
 * Advanced search filtering — a pure, read-only function shared by the search
 * UI. Criteria combine with AND; text matching is diacritics/case-insensitive
 * (reusing normalizeName from the merge engine). No mutations, no DOM.
 */

import { StromData, PersonId, Person, Gender, LifeEventType } from './types.js';
import { yearOf } from './dates.js';
import { isLivingPerson, inferBirthUpperBounds } from './privacy.js';
import { normalizeName } from './merge/matching.js';
import { nameMatchesQuery, surnameMatchesQuery } from './name-search.js';
import { coupleEventLabel } from './events.js';
import { withSurnameRules } from './surnames.js';
import { strings } from './strings.js';

export interface SearchCriteria {
    /** Free text matched against the full name. */
    query?: string;
    /** Substring of the last name. */
    lastName?: string;
    /** Substring of any place (birth / death / residence event). */
    place?: string;
    /** Birth-year range (inclusive); undefined = unbounded. */
    birthFrom?: number;
    birthTo?: number;
    gender?: Gender;
    /** 'living' / 'deceased' filter (privacy heuristic); undefined = any. */
    living?: 'living' | 'deceased';
}

/** All places attached to a person: birth, death and residence events. */
function personPlaces(person: Person): string[] {
    const places: string[] = [];
    if (person.birthPlace) places.push(person.birthPlace);
    if (person.deathPlace) places.push(person.deathPlace);
    for (const ev of person.events ?? []) {
        if (ev.type === 'residence' && ev.place) places.push(ev.place);
    }
    return places;
}

/** Where a search found a person outside the name: a cause or a house on one of their events. */
export interface DetailMatch {
    /** The event, as its type ('birth' / 'death' for the person's own fields). */
    type: LifeEventType;
    date?: string;
    place?: string;
    /** The matching value as written ("cholera", "čp. 13"). */
    value: string;
    /** A couple's event: its name in place of `type` ("Banns"). */
    label?: string;
}

/**
 * The first cause or house of a person's events that contains `query`
 * (normalized, see normalizeName) — "cholera" finds everyone who died of it.
 * With `data`, the person's couples' events count too: their name, place,
 * house and note ("ohlášky", "čp. 13" find both partners). Then the
 * occupation, a custom event's name, what another program wrote on an
 * event's line, the open question, the reference number and the given names
 * after marriage (spec 165 §2, spec 166 C22) — "mlynar" finds the miller.
 * Null when nothing matches or the query is shorter than three letters.
 */
export function detailMatch(person: Person, query: string, data?: StromData | null): DetailMatch | null {
    if (query.length < 3) return null;
    const hit = (v?: string): boolean => !!v && normalizeName(v).includes(query);
    if (hit(person.deathCause)) return { type: 'death', date: person.deathDate, place: person.deathPlace, value: person.deathCause! };
    for (const ev of person.events ?? []) {
        if (hit(ev.cause)) return { type: ev.type, date: ev.date, place: ev.place, value: ev.cause! };
    }
    if (hit(person.deathAddress)) return { type: 'death', date: person.deathDate, place: person.deathPlace, value: person.deathAddress! };
    if (hit(person.birthAddress)) return { type: 'birth', date: person.birthDate, place: person.birthPlace, value: person.birthAddress! };
    for (const ev of person.events ?? []) {
        if (hit(ev.address)) return { type: ev.type, date: ev.date, place: ev.place, value: ev.address! };
    }
    for (const unionId of data ? person.partnerships : []) {
        for (const ev of data!.partnerships[unionId]?.events ?? []) {
            const label = coupleEventLabel(ev);
            const value = [label, ev.place, ev.address, ev.cause, ev.note].find(hit);
            if (value) return { type: 'custom', label, date: ev.date, place: ev.place, value: value.trim() };
        }
    }
    for (const ev of person.events ?? []) {
        if (ev.type === 'occupation' && hit(ev.note)) return { type: 'occupation', date: ev.date, place: ev.place, value: lineWith(ev.note!, query) };
        if (ev.type === 'custom' && hit(ev.customLabel)) {
            const label = ev.customLabel!.trim();
            return { type: 'custom', label, date: ev.date, place: ev.place, value: label };
        }
        if (hit(ev.gedcomValue)) {
            const m: DetailMatch = { type: ev.type, date: ev.date, place: ev.place, value: lineWith(ev.gedcomValue!, query) };
            if (ev.type === 'custom' && ev.customLabel?.trim()) m.label = ev.customLabel.trim();
            return m;
        }
    }
    if (hit(person.question)) return { type: 'custom', label: strings.labels.question, value: lineWith(person.question!, query) };
    if (hit(person.refn)) return { type: 'custom', label: strings.labels.refn, value: person.refn!.trim() };
    if (hit(person.marriedFirstName)) {
        return { type: 'custom', label: strings.mergeWizard.fieldNames.marriedFirstName, value: person.marriedFirstName!.trim() };
    }
    return null;
}

/**
 * Every text detailMatch looks into (not folded; the same fields, whatever
 * their order): a person is found by a detail exactly when one of them holds
 * the query. A new field of detailMatch is added here too
 * (src/__tests__/person-search-index.test.ts).
 */
export function detailTexts(person: Person, data?: StromData | null): string[] {
    const out: (string | undefined)[] = [person.deathCause, person.deathAddress, person.birthAddress];
    for (const ev of person.events ?? []) {
        out.push(ev.cause, ev.address, ev.gedcomValue);
        if (ev.type === 'occupation') out.push(ev.note);
        if (ev.type === 'custom') out.push(ev.customLabel);
    }
    for (const unionId of data ? person.partnerships : []) {
        for (const ev of data!.partnerships[unionId]?.events ?? []) {
            out.push(coupleEventLabel(ev), ev.place, ev.address, ev.cause, ev.note);
        }
    }
    out.push(person.question, person.refn, person.marriedFirstName);
    return out.filter((t): t is string => !!t);
}

/** The line of a text that holds the query (the found-by row shows one line), else the first. */
function lineWith(text: string, query: string): string {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    return lines.find(l => normalizeName(l).includes(query)) ?? lines[0] ?? text.trim();
}

/** True when at least one criterion is set (i.e. the search is "active"). */
export function hasSearchCriteria(c: SearchCriteria): boolean {
    return !!(c.query?.trim() || c.lastName?.trim() || c.place?.trim()
        || c.birthFrom !== undefined || c.birthTo !== undefined || c.gender || c.living);
}

/**
 * Return the ids of non-placeholder persons matching all given criteria.
 * With no criteria set, returns every non-placeholder person. `finds`: whether
 * the free text (folded) finds a person, answered from what was read before
 * (src/person-search-index.ts) instead of folding every name again.
 */
export function filterPersons(data: StromData, criteria: SearchCriteria, currentYear: number = new Date().getFullYear(),
    finds?: (person: Person, query: string) => boolean): PersonId[] {
    return withSurnameRules(data, () => filterPersonsPass(data, criteria, currentYear,
        finds ?? ((person, q) => nameMatchesQuery(person, q, data) || !!detailMatch(person, q, data))));
}

function filterPersonsPass(data: StromData, criteria: SearchCriteria, currentYear: number, finds: (person: Person, query: string) => boolean): PersonId[] {
    // Smart liveness shared with the privacy filter (indirect evidence).
    const bounds = criteria.living ? inferBirthUpperBounds(data) : undefined;
    const q = criteria.query ? normalizeName(criteria.query) : '';
    const last = criteria.lastName ? normalizeName(criteria.lastName) : '';
    // Names match under every form: other surname forms and name variants.
    const place = criteria.place ? normalizeName(criteria.place) : '';
    const wantYear = criteria.birthFrom !== undefined || criteria.birthTo !== undefined;

    const result: PersonId[] = [];
    for (const person of Object.values(data.persons)) {
        if (person.isPlaceholder) continue;

        if (q && !finds(person, q)) continue;
        if (last && !surnameMatchesQuery(person, last, data)) continue;
        if (place && !personPlaces(person).some(pl => normalizeName(pl).includes(place))) continue;
        if (criteria.gender && person.gender !== criteria.gender) continue;

        if (wantYear) {
            const year = yearOf(person.birthDate);
            if (year === null) continue;
            if (criteria.birthFrom !== undefined && year < criteria.birthFrom) continue;
            if (criteria.birthTo !== undefined && year > criteria.birthTo) continue;
        }

        if (criteria.living === 'living' && !isLivingPerson(person, currentYear, bounds)) continue;
        if (criteria.living === 'deceased' && isLivingPerson(person, currentYear, bounds)) continue;

        result.push(person.id);
    }
    return result;
}
