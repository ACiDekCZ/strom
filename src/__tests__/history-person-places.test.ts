/**
 * The history of a person goes by the person's own places and years (Milan
 * 4 Dec 2026): the last place holds LIVED_MARGIN years after its last record;
 * a person with no place takes the parents' places, else one sentence; the
 * detail on the Timeline takes only the events that concern the person, the
 * axis's kind filter but not its region filter. Pure, invented data (Lhota,
 * Wartheburg).
 */

import { describe, it, expect } from 'vitest';
import {
    parseHistoryPayload, residencePoints, placesInYear, computePersonHistory, computeTimelineHistory, computeTimelineDetailHistory,
    LIVED_MARGIN, type HistoryPayload,
} from '../history.js';
import { computePersonLifeline, computeTimelineDetail } from '../timeline.js';
import { StromData, PersonId, Person, LifeEvent } from '../types.js';

const AT = '2026-12-04T08:00:00Z';
const NOW = new Date(2026, 5, 15);

function person(id: string, o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: id, lastName: 'Lhoták', gender: 'male', isPlaceholder: false,
        parentIds: [], childIds: [], partnerships: [], ...o,
    } as Person;
}
function data(persons: Person[]): StromData {
    return { persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'], partnerships: {} as StromData['partnerships'] };
}
function link(parents: Person[], child: Person): void {
    child.parentIds = parents.map(p => p.id);
    for (const p of parents) p.childIds = [...p.childIds, child.id];
}
const residence = (date: string, place: string, id = `r${date}`): LifeEvent => ({ id, type: 'residence', date, place });

const CZ = { id: 'cz-bohemia', name: { cs: 'Čechy', en: 'Bohemia' } };
const PL = { id: 'pl-poland', name: { cs: 'Polsko', en: 'Poland' } };
function ev(id: string, from: number, region: typeof CZ, kind = 'war', to?: number) {
    return {
        id, from, ...(to ? { to } : {}), kind, scope: 'region', region,
        text: { cs: `Událost ${id}`, en: `Event ${id}` },
        source: { title: 'Titul', publisher: 'Wikipedie', url: 'https://cs.wikipedia.org/wiki/X', checked: '2026-10-27' },
    };
}
function payload(raw: Record<string, unknown>): HistoryPayload {
    const p = parseHistoryPayload({ state: { on: true, search: 'done', at: AT }, lang: 'cs', events: [], places: {}, hidden: [], ...raw }, AT);
    if (!p) throw new Error('payload');
    return p;
}

/** Lhota (Bohemia) and Wartheburg (Poland from 1945): events in both through the century. */
const P = payload({
    events: [
        ev('cz-1', 1938, CZ), ev('cz-2', 1948, CZ, 'state'), ev('cz-3', 1968, CZ), ev('cz-4', 1989, CZ, 'state'), ev('cz-5', 2004, CZ),
        ev('pl-1', 1945, PL, 'state'), ev('pl-2', 1946, PL), ev('pl-3', 1956, PL), ev('pl-4', 1981, PL), ev('pl-5', 2004, PL),
    ],
    places: {
        Lhota: { events: ['cz-1', 'cz-2', 'cz-3', 'cz-4', 'cz-5'] },
        Wartheburg: { events: ['pl-1', 'pl-2', 'pl-3', 'pl-4', 'pl-5'] },
    },
});
const ids = (items: readonly { ev?: { id: string }; id?: string }[]) => items.map(i => i.ev?.id ?? i.id);

describe('the last place of a life (LIVED_MARGIN, as the research)', () => {
    it('holds LIVED_MARGIN years after the last record there, then no place', () => {
        const d = data([person('a', { birthDate: '1931', birthPlace: 'Wartheburg', events: [residence('1946', 'Wartheburg')], deathDate: '2025' })]);
        const pts = residencePoints(computePersonLifeline(d, 'a'), 'Wartheburg');
        expect(LIVED_MARGIN).toBe(5);
        expect(placesInYear(pts, 1946 + LIVED_MARGIN)).toEqual(['Wartheburg']);
        expect(placesInYear(pts, 1946 + LIVED_MARGIN + 1)).toEqual([]);
        expect(placesInYear(pts, 2020)).toEqual([]);
    });

    it('a period counts from its last year; a place of death is the last record', () => {
        const d = data([person('a', { birthDate: '1880', birthPlace: 'Ves', events: [residence('1901/1910', 'Lhota')], deathDate: '1950', deathPlace: 'Lhota' })]);
        const pts = residencePoints(computePersonLifeline(d, 'a'), 'Ves');
        expect(placesInYear(pts, 1915)).toEqual(['Lhota']);
        expect(placesInYear(pts, 1949)).toEqual(['Lhota']);
    });

    it('a person who moved away has the region of the old place no longer than LIVED_MARGIN years', () => {
        // Born in Wartheburg, the last record there 1946, the death known without a place.
        const a = person('a', { birthDate: '1931', birthPlace: 'Wartheburg', events: [residence('1946', 'Wartheburg')], deathDate: '2025' });
        const h = computePersonHistory(data([a]), 'a', P, 'cs');
        expect(ids(h.items)).toEqual(['pl-1', 'pl-2']);
        // With the move recorded (Lhota from 1948 to the death there): Poland ends, Bohemia follows.
        const b = person('b', { birthDate: '1931', birthPlace: 'Wartheburg', events: [residence('1946', 'Wartheburg'), residence('1948', 'Lhota')], deathDate: '2025', deathPlace: 'Lhota' });
        expect(ids(computePersonHistory(data([b]), 'b', P, 'cs').items)).toEqual(['pl-1', 'pl-2', 'cz-2', 'cz-3', 'cz-4', 'cz-5']);
    });
});

describe('a person with no place: the parents\' places', () => {
    function family(parentPlaces: boolean) {
        const f = person('f', { birthDate: '1935', ...(parentPlaces ? { birthPlace: 'Lhota', deathDate: '2010', deathPlace: 'Lhota' } : {}) });
        const m = person('m', { birthDate: '1938', gender: 'female' });
        const g = person('g', { birthDate: '1900', birthPlace: 'Wartheburg', deathDate: '1990', deathPlace: 'Wartheburg' });
        const c = person('c', { birthDate: '1960', deathDate: '2000' });
        link([g], f);
        link([f, m], c);
        return data([g, f, m, c]);
    }

    it('takes the parents\' places in the years of the person\'s life, marked so', () => {
        const h = computePersonHistory(family(true), 'c', P, 'cs');
        expect(h.byParents).toBe(true);
        expect(ids(h.items)).toEqual(['cz-3', 'cz-4']);
        expect(h.items.every(i => i.byParents)).toBe(true);
        expect(h.state.kind).toBe('events');
    });

    it('neither the person nor the parents have a place: no place (never the grandparents\')', () => {
        const h = computePersonHistory(family(false), 'c', P, 'cs');
        expect(h.state).toEqual({ kind: 'noPlace' });
        expect(h.items).toEqual([]);
    });

    it('a protected living person gets no parents\' places (parents: false)', () => {
        expect(computePersonHistory(family(true), 'c', P, 'cs', { parents: false }).state).toEqual({ kind: 'noPlace' });
    });

    it('the parents\' places can come from other data (the person page\'s whole tree)', () => {
        const page = family(false);
        const h = computePersonHistory(page, 'c', P, 'cs', { parentsData: family(true) });
        expect(ids(h.items)).toEqual(['cz-3', 'cz-4']);
    });

    it('the Timeline\'s history row does not take them (only the detail asks)', () => {
        const d = family(true);
        const row = computeTimelineHistory(d, ['c'], P, 'cs');
        expect(row.events).toEqual([]);
        expect(row.noPlace.has('c')).toBe(true);
        const det = computeTimelineHistory(d, ['c'], P, 'cs', { parents: true });
        expect(det.byParents.has('c')).toBe(true);
        expect(ids(det.events)).toEqual(['cz-3', 'cz-4']);
    });
});

describe('the person\'s detail on the Timeline (computeTimelineDetailHistory)', () => {
    // Two people in the view: one only in Lhota, one only in Wartheburg.
    const cz = person('cz', { birthDate: '1930', birthPlace: 'Lhota', deathDate: '2010', deathPlace: 'Lhota' });
    const pl = person('pl', { birthDate: '1930', birthPlace: 'Wartheburg', deathDate: '2010', deathPlace: 'Wartheburg' });
    const lone = person('lone', { birthDate: '1970' });
    const d = data([cz, pl, lone]);

    it('the row of the whole axis has both countries; the detail of a person only the person\'s', () => {
        const row = computeTimelineHistory(d, ['cz', 'pl'], P, 'cs');
        expect(ids(row.events)).toEqual(expect.arrayContaining(['cz-1', 'pl-1', 'pl-4']));
        const h = computeTimelineDetailHistory(d, 'cz', P, 'cs');
        expect(ids(h.events ?? [])).toEqual(['cz-1', 'cz-2', 'cz-3', 'cz-4', 'cz-5']);
        expect(h.by).toBeUndefined();
    });

    it('keeps the axis\'s kind filter; a region filter is never applied', () => {
        const h = computeTimelineDetailHistory(d, 'cz', P, 'cs', { axisKinds: ['state'] });
        expect(ids(h.events ?? [])).toEqual(['cz-2', 'cz-4']);
    });

    it('says how many of the card\'s events the axis\'s kind filter leaves out (spec 166 C24)', () => {
        const card = computePersonHistory(d, 'cz', P, 'cs').items.length;
        const narrowed = computeTimelineDetailHistory(d, 'cz', P, 'cs', { axisKinds: ['state'] });
        expect(narrowed.axisHidden).toBe(3);
        expect((narrowed.events ?? []).length + narrowed.axisHidden!).toBe(card);
        expect(computeTimelineDetailHistory(d, 'cz', P, 'cs').axisHidden).toBeUndefined();
        // A filter of no kind: nothing on the detail, all of it hidden by the filter.
        const none = computeTimelineDetailHistory(d, 'cz', P, 'cs', { axisKinds: [] });
        expect(none.events).toEqual([]);
        expect(none.axisHidden).toBe(card);
        const det = computeTimelineDetail(d, 'cz', { now: NOW, history: narrowed })!;
        expect(det.historyAxisHidden).toBe(3);
        expect(computeTimelineDetail(d, 'cz', { now: NOW, history: computeTimelineDetailHistory(d, 'cz', P, 'cs') })!.historyAxisHidden).toBeUndefined();
    });

    it('a person with no place and no parents: one state, no events', () => {
        expect(computeTimelineDetailHistory(d, 'lone', P, 'cs')).toEqual({ by: 'noPlace' });
    });

    it('the detail says what the history goes by', () => {
        const det = computeTimelineDetail(d, 'lone', { now: NOW, history: { by: 'noPlace' } })!;
        expect(det.history).toEqual([]);
        expect(det.historyBy).toBe('noPlace');
        const own = computeTimelineDetail(d, 'cz', { now: NOW, history: computeTimelineDetailHistory(d, 'cz', P, 'cs') })!;
        expect(own.historyBy).toBeUndefined();
        expect(own.history.map(h => h.event!.id)).toEqual(['cz-1', 'cz-2', 'cz-3', 'cz-4', 'cz-5']);
    });
});
