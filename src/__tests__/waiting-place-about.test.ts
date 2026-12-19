import { describe, it, expect } from 'vitest';
import { sanitizeWaiting, waitingPlaceFields } from '../research-link.js';
import { getStringsForLang } from '../strings.js';

/** A place question's people and years (1219): untrusted fields kept only when valid; the line's words in every language. */
const base = { kind: 'place', id: 'L0012', place: 'L0012', question: 'propose', forms: ['Lhotínek'],
    candidates: [{ id: 'c1', name: 'Lhotínek', lat: 49.6, lon: 15.4 }] };

describe('place question: whom and when (1219)', () => {
    it('a count or REFNs; one year or first and last', () => {
        expect(waitingPlaceFields({ ...base, persons: 4, years: [1890, 1935] })).toMatchObject({ persons: 4, years: [1890, 1935] });
        expect(waitingPlaceFields({ ...base, persons: ['P0001', 'P0002', 'P0001'], years: 1935 })).toMatchObject({ persons: 2, years: [1935, 1935] });
        expect(waitingPlaceFields({ ...base, persons: [1935] , years: [1935] })).toMatchObject({ years: [1935, 1935] });
    });
    it('anything wrong is left out; an older research sends neither', () => {
        for (const bad of [{ persons: 0 }, { persons: -2 }, { persons: '4' }, { years: [1935, 1890] }, { years: ['1890'] }, { years: [1890, 1900, 1910] }, { years: 1.5 }, {}]) {
            const f = waitingPlaceFields({ ...base, ...bad })!;
            expect(f.persons, JSON.stringify(bad)).toBeUndefined();
            expect(f.years, JSON.stringify(bad)).toBeUndefined();
        }
    });
    it('the item as the bridge sends it (waiting.place.persons): on empty, person its REFN, years a pair', () => {
        const [one, many] = sanitizeWaiting([
            { ...base, what: 'Lhotínek?', on: '', at: '2026-12-19T10:00:00Z', persons: 1, person: 'P0007', years: [1935, 1935] },
            { ...base, id: 'L0013', place: 'L0013', what: 'Lhotka?', on: '', at: '2026-12-19T10:00:00Z', persons: 3, years: [1890, 1935] },
        ], true);
        expect(one).toMatchObject({ kind: 'place', place: 'L0012', persons: 1, person: 'P0007', years: [1935, 1935] });
        expect(many).toMatchObject({ kind: 'place', place: 'L0013', persons: 3, years: [1890, 1935] });
        expect(many!.person).toBeUndefined();
    });
    it('the line in cs/en/de/pl, one person in the singular', () => {
        const said = (['cs', 'en', 'de', 'pl'] as const).map(l => { const L = getStringsForLang(l).live; return [L.placeAboutOne, L.placeAboutMany(1), L.placeAboutMany(4)]; });
        expect(said).toEqual([
            ['Týká se osoby', 'Týká se 1 osoby', 'Týká se 4 osob'],
            ['About the person', 'About 1 person', 'About 4 people'],
            ['Betrifft die Person', 'Betrifft 1 Person', 'Betrifft 4 Personen'],
            ['Dotyczy osoby', 'Dotyczy 1 osoby', 'Dotyczy 4 osób'],
        ]);
    });
});
