/**
 * Where a person lived in a year: one rule with the research (spec 166 K2.6,
 * N9). The research's rule is strom-research src/core/pastevents.ts
 * (livedSpans, regionSpans and storyHistory's span): each region from the
 * first record at its places (within the years each place belonged to it)
 * − LIVED_MARGIN to the last + LIVED_MARGIN, never after the death, to this
 * year when a person without a death has a record in the last PRESENT_YEARS.
 * The table year → regions below is what the research's livedSpans gives for
 * the same one person. Fixed clock (2026-06-15, midday UTC). Invented data
 * (Habrovec, Kravnice, Rybníkov, Brhlík).
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import {
    parseHistoryPayload, residencePoints, personLived, livedSpan, matchHistoryPlace, computePersonHistory,
    computeTimelineDetailHistory, LIVED_MARGIN, PRESENT_YEARS, type HistoryPayload, type PersonLived,
} from '../history.js';
import { computePersonLifeline } from '../timeline.js';
import { StromData, PersonId, Person, LifeEvent } from '../types.js';

const AT = '2026-06-15T12:00:00Z';

beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(AT));
});
afterAll(() => { vi.useRealTimers(); });

function person(id: string, o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: id, lastName: 'Brhlík', gender: 'male', isPlaceholder: false,
        parentIds: [], childIds: [], partnerships: [], ...o,
    } as Person;
}
function data(persons: Person[]): StromData {
    return { persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'], partnerships: {} as StromData['partnerships'] };
}
const residence = (date: string, place: string, id = `r${date}`): LifeEvent => ({ id, type: 'residence', date, place });

const BO = { id: 'xx-bo', name: { cs: 'Horní kraj', en: 'Upper Land' } };
const SX = { id: 'xx-sx', name: { cs: 'Dolní kraj', en: 'Lower Land' } };
const src = { title: 'Titul', publisher: 'Wikipedie', url: 'https://cs.wikipedia.org/wiki/X', checked: '2026-10-27' };
function regionEv(id: string, from: number, region: typeof BO, to?: number) {
    return { id, from, ...(to ? { to } : {}), kind: 'war', scope: 'region', region, text: { cs: `Událost ${id}`, en: `Event ${id}` }, source: src };
}
function placeEv(id: string, from: number, place: string) {
    return { id, from, kind: 'other', scope: 'place', place: { name: place }, text: { cs: `Místo ${id}`, en: `Place ${id}` }, source: src };
}
function localEv(id: string, from: number) {
    return { id, from, kind: 'epidemic', scope: 'local', local: { source: 'S0004', clip: 'C0012', cite: 'Matrika' }, text: { cs: `Nález ${id}`, en: `Finding ${id}` } };
}
function payload(raw: Record<string, unknown>): HistoryPayload {
    const p = parseHistoryPayload({ state: { on: true, search: 'done', at: AT }, lang: 'cs', events: [], places: {}, hidden: [], ...raw }, AT);
    if (!p) throw new Error('payload');
    return p;
}

/**
 * Habrovec and Kravnice lie in the Upper Land; Rybníkov in the Upper Land to
 * 1899 and in the Lower Land from 1900.
 */
const P = payload({
    events: [
        regionEv('bo-1870', 1870, BO), regionEv('bo-1890', 1890, BO), regionEv('bo-1895', 1895, BO),
        regionEv('sx-1910', 1910, SX), regionEv('sx-1912', 1912, SX, 1916), regionEv('sx-1930', 1930, SX),
        placeEv('ry-1912', 1912, 'Rybníkov'), placeEv('ry-1940', 1940, 'Rybníkov'),
        localEv('kr-1886', 1886), localEv('kr-1893', 1893),
    ],
    places: {
        Habrovec: { events: ['bo-1870', 'bo-1890', 'bo-1895'], regions: [{ id: BO.id }] },
        Kravnice: { events: ['bo-1870', 'bo-1890', 'bo-1895', 'kr-1886', 'kr-1893'], regions: [{ id: BO.id }] },
        Rybníkov: {
            events: ['bo-1870', 'bo-1890', 'bo-1895', 'sx-1910', 'sx-1912', 'sx-1930', 'ry-1912', 'ry-1940'],
            regions: [{ id: BO.id, to: 1899 }, { id: SX.id, from: 1900 }],
        },
    },
});

/** Born 1860 in Habrovec, in Kravnice 1885, in Rybníkov 1920, died there 1950. */
const ADAM = person('adam', {
    birthDate: '1860', birthPlace: 'Habrovec', events: [residence('1885', 'Kravnice'), residence('1920', 'Rybníkov')],
    deathDate: '1950', deathPlace: 'Rybníkov',
});

function lived(p: Person): PersonLived {
    const d = data([p]);
    return personLived(residencePoints(computePersonLifeline(d, p.id), p.birthPlace), P, place => matchHistoryPlace(P, place), {
        death: p.deathDate ? Number(p.deathDate.slice(0, 4)) : null, deceased: !!p.deathDate || p.isDeceased === true,
    });
}
/** The regions a person lived in, year by year: the table to compare with the research. */
function regionsInYear(l: PersonLived, y: number): string[] {
    return [...l.region].filter(([, s]) => y >= s.from && y <= s.to).map(([id]) => id).sort();
}

describe('where a person lived: the research\'s rule (livedSpans)', () => {
    it('the constants are the research\'s', () => {
        expect(LIVED_MARGIN).toBe(5);
        expect(PRESENT_YEARS).toBe(30);
    });

    it('table year → regions: a region from the first record there − 5 to the last + 5, moving within it keeps it', () => {
        const l = lived(ADAM);
        // Upper Land: Habrovec 1860, Kravnice 1885 (Rybníkov's records are after its link ended 1899) → 1855–1890.
        // Lower Land: Rybníkov 1920 and the death 1950 → 1915–1950 (never after the death).
        const table: [number, string[]][] = [
            [1854, []], [1855, [BO.id]], [1870, [BO.id]], [1890, [BO.id]], [1891, []], [1910, []],
            [1914, []], [1915, [SX.id]], [1930, [SX.id]], [1950, [SX.id]], [1951, []],
        ];
        for (const [y, regions] of table) expect([y, regionsInYear(l, y)]).toEqual([y, regions]);
        expect(l.region.get(BO.id)).toEqual({ from: 1855, to: 1890 });
        expect(l.region.get(SX.id)).toEqual({ from: 1915, to: 1950 });
        // Each place apart: Habrovec 1855–1865, Kravnice 1880–1890, Rybníkov 1915–1950.
        expect(l.place.get('Habrovec')).toEqual({ from: 1855, to: 1865 });
        expect(l.place.get('Kravnice')).toEqual({ from: 1880, to: 1890 });
        expect(l.place.get('Rybníkov')).toEqual({ from: 1915, to: 1950 });
    });

    it('a living person: a record of the last PRESENT_YEARS reaches this year, an older one + LIVED_MARGIN', () => {
        expect(lived(person('bara', { birthDate: '2000', birthPlace: 'Habrovec' })).region.get(BO.id)).toEqual({ from: 1995, to: 2026 });
        expect(lived(person('bara', { birthDate: '1995', birthPlace: 'Habrovec' })).region.get(BO.id)).toEqual({ from: 1990, to: 2000 });
        expect(lived(person('cyril', { birthDate: '1950', birthPlace: 'Kravnice' })).region.get(BO.id)).toEqual({ from: 1945, to: 1955 });
        // Marked deceased without a date: never to this year.
        expect(livedSpan([2010], { death: null, deceased: true })).toEqual({ from: 2005, to: 2015 });
        expect(livedSpan([2010], { death: null, deceased: false })).toEqual({ from: 2005, to: 2026 });
        // Never before 1600, never after this year.
        expect(livedSpan([1601])).toEqual({ from: 1600, to: 1606 });
        expect(livedSpan([2024], { death: null, deceased: true })).toEqual({ from: 2019, to: 2026 });
    });

    it('the card takes the events of the years lived there (overlap, the place\'s link years), within the life', () => {
        const h = computePersonHistory(data([ADAM]), 'adam', P, 'cs');
        // bo-1895: after 1890; sx-1910: before 1915; sx-1912–1916 reaches 1915; ry-1912: before Rybníkov's 1915;
        // kr-1893: neither Kravnice (to 1890) nor the Upper Land (to 1890).
        expect(h.items.map(i => i.ev.id)).toEqual(['bo-1870', 'kr-1886', 'bo-1890', 'sx-1912', 'sx-1930', 'ry-1940']);
    });

    it('the card and the Timeline\'s detail show the same events of the person (one rule)', () => {
        const d = data([ADAM]);
        const card = computePersonHistory(d, 'adam', P, 'cs').items.map(i => i.ev.id).sort();
        const det = computeTimelineDetailHistory(d, 'adam', P, 'cs', { local: true });
        expect([...(det.events ?? []).map(e => e.id), ...(det.local ?? []).map(e => e.id)].sort()).toEqual(card);
    });

    it('a payload without the places\' regions (an older research): the years at each place', () => {
        const old = payload({
            events: (P.events as unknown[]),
            places: {
                Habrovec: { events: ['bo-1870', 'bo-1890', 'bo-1895'] },
                Kravnice: { events: ['bo-1870', 'bo-1890', 'bo-1895'] },
            },
        });
        const h = computePersonHistory(data([ADAM]), 'adam', old, 'cs');
        // Habrovec 1860–1865 (from the birth), Kravnice 1880–1890: 1870 is in neither.
        expect(h.items.map(i => i.ev.id)).toEqual(['bo-1890']);
    });
});
