/**
 * The history of a living person reaches this year (Milan 4 Dec 2026, as the
 * research's PRESENT_YEARS): a person without a death whose last record is one
 * of the last 30 years lives there still; an older last record holds
 * LIVED_MARGIN years. Fixed clock (2026-06-15). Invented data (Lhota).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    parseHistoryPayload, residencePoints, placesInYear, computePersonHistory, lifeEndYear, hasNoDeath,
    PRESENT_YEARS, LIVED_MARGIN, type HistoryPayload,
} from '../history.js';
import { computePersonLifeline } from '../timeline.js';
import { StromData, PersonId, Person, LifeEvent } from '../types.js';

const AT = '2026-12-04T08:00:00Z';
const CZ = { id: 'cz-bohemia', name: { cs: 'Čechy', en: 'Bohemia' } };
function ev(id: string, from: number) {
    return {
        id, from, kind: 'war', scope: 'region', region: CZ, text: { cs: `Událost ${id}`, en: `Event ${id}` },
        source: { title: 'Titul', publisher: 'Wikipedie', url: 'https://cs.wikipedia.org/wiki/X', checked: '2026-10-27' },
    };
}
const P = parseHistoryPayload({
    state: { on: true, search: 'done', at: AT }, lang: 'cs', hidden: [],
    events: [ev('e1960', 1960), ev('e1990', 1990), ev('e2004', 2004), ev('e2020', 2020)],
    places: { Lhota: { events: ['e1960', 'e1990', 'e2004', 'e2020'] } },
}, AT) as HistoryPayload;

function person(o: Partial<Person>): Person {
    return { id: 'a' as PersonId, firstName: 'Jan', lastName: 'Lhoták', gender: 'male', isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...o } as Person;
}
const data = (p: Person): StromData => ({ persons: { [p.id]: p } as StromData['persons'], partnerships: {} as StromData['partnerships'] });
const residence = (date: string): LifeEvent => ({ id: `r${date}`, type: 'residence', date, place: 'Lhota' });
const shown = (p: Person) => computePersonHistory(data(p), 'a', P, 'cs').items.map(i => i.ev.id);

describe('a living person\'s history reaches this year', () => {
    beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-06-15T10:00:00Z')); });
    afterEach(() => { vi.useRealTimers(); });

    it('lifeEndYear: death; recent last record → this year; older → last + LIVED_MARGIN; deceased without date → last', () => {
        expect(PRESENT_YEARS).toBe(30);
        expect(lifeEndYear(1950, 1940, false, 2026)).toBe(1950);
        expect(lifeEndYear(null, 1996, false, 2026)).toBe(2026);
        expect(lifeEndYear(null, 1995, false, 2026)).toBe(1995 + LIVED_MARGIN);
        expect(lifeEndYear(null, 2024, false, 2026)).toBe(2026);
        expect(lifeEndYear(null, 1960, true, 2026)).toBe(1960);
        expect(lifeEndYear(null, null, false, 2026)).toBeNull();
        expect(lifeEndYear(null, 2023, false)).toBe(2026);
    });

    it('hasNoDeath: no date and not marked deceased', () => {
        expect(hasNoDeath({})).toBe(true);
        expect(hasNoDeath({ deathDate: '1990' })).toBe(false);
        expect(hasNoDeath({ isDeceased: true })).toBe(false);
    });

    it('born 2000 in Lhota, nothing since: the events up to this year', () => {
        expect(shown(person({ birthDate: '2000', birthPlace: 'Lhota' }))).toEqual(['e2004', 'e2020']);
    });

    it('born 1985, nothing since (more than PRESENT_YEARS ago): to 1990 only; a marriage 2010 there: up to this year', () => {
        expect(shown(person({ birthDate: '1985', birthPlace: 'Lhota' }))).toEqual(['e1990']);
        expect(shown(person({ birthDate: '1985', birthPlace: 'Lhota', events: [residence('2010')] }))).toEqual(['e1990', 'e2004', 'e2020']);
    });

    it('a last record 1950: the life ends 1955 (no event after it)', () => {
        expect(shown(person({ birthDate: '1950', birthPlace: 'Lhota' }))).toEqual([]);
        expect(shown(person({ birthDate: '1930', birthPlace: 'Lhota', events: [residence('1958')] }))).toEqual(['e1960']);
    });

    it('a dead person keeps the old bounds (death, the place LIVED_MARGIN after the last record)', () => {
        expect(shown(person({ birthDate: '2000', birthPlace: 'Lhota', deathDate: '2022' }))).toEqual(['e2004']);
        expect(shown(person({ birthDate: '2000', birthPlace: 'Lhota', isDeceased: true }))).toEqual([]);
    });

    it('placesInYear: a living person keeps a recent last place to this year', () => {
        const pts = residencePoints(computePersonLifeline(data(person({ birthDate: '2000', birthPlace: 'Lhota' })), 'a'), 'Lhota');
        expect(placesInYear(pts, 2020)).toEqual([]);
        expect(placesInYear(pts, 2020, { death: null, deceased: false, now: 2026 })).toEqual(['Lhota']);
        expect(placesInYear(pts, 2027, { death: null, deceased: false, now: 2026 })).toEqual([]);
        // Marked deceased without a date: LIVED_MARGIN after the last record only.
        expect(placesInYear(pts, 2020, { death: null, deceased: true, now: 2026 })).toEqual([]);
    });
});
