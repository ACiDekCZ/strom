/**
 * The street and house-number rules ported from Strom Research (src/streets.ts).
 * The research's shared cases (test/fixtures/streets/cases.json, a copy) are
 * the contract: every case of every section, each input also decomposed (NFD),
 * gives what the research's code gives.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { bareNumber, foldText, houseWith, isState, numberedTown, numbersOnly, splitStreet, stateFirst, streetOfHouse } from '../streets.js';
import { bareOffers } from '../places.js';
import type { StromData } from '../types.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const CASES = join(root, 'test', 'fixtures', 'streets', 'cases.json');
const TERMS = join(root, 'src', 'terms', 'streets.json');

interface Cases {
    split: { place: string; known?: Record<string, string[]>; expect: unknown }[];
    bare: { place: string; expect: unknown }[];
    numbered: { name: string; expect: boolean }[];
    houseWith: { street: string; had?: string; expect: string | null }[];
    fold: { text: string; expect: string }[];
    state: { name: string; expect: boolean }[];
}

const cases = JSON.parse(readFileSync(CASES, 'utf8')) as Cases;
const known = (streets: Record<string, string[]>) => (town: string) => (streets[town] ? new Set(streets[town]) : undefined);

describe('the research\'s shared street cases', () => {
    it('has every section', () => {
        expect(cases.split.length).toBeGreaterThan(30);
        expect(cases.bare.length).toBeGreaterThan(5);
        expect(cases.numbered.length).toBeGreaterThan(0);
        expect(cases.houseWith.length).toBeGreaterThan(0);
        expect(cases.fold.length).toBeGreaterThan(0);
        expect(cases.state.length).toBeGreaterThan(0);
    });

    it('split: splitStreet gives each case, NFD the same', () => {
        for (const x of cases.split) {
            const k = x.known ? known(x.known) : undefined;
            expect(splitStreet(x.place, k) ?? null, x.place).toEqual(x.expect);
            expect(splitStreet(x.place.normalize('NFD'), k) ?? null, `${x.place} (NFD)`).toEqual(x.expect);
        }
    });

    it('bare: bareNumber gives each case, NFD the same; never a split by the rules', () => {
        for (const x of cases.bare) {
            expect(bareNumber(x.place) ?? null, x.place).toEqual(x.expect);
            expect(bareNumber(x.place.normalize('NFD')) ?? null, `${x.place} (NFD)`).toEqual(x.expect);
            if (x.expect) expect(splitStreet(x.place), x.place).toBeUndefined();
        }
    });

    it('numbered: numberedTown, NFD the same', () => {
        for (const x of cases.numbered) {
            expect(numberedTown(x.name), x.name).toBe(x.expect);
            expect(numberedTown(x.name.normalize('NFD')), `${x.name} (NFD)`).toBe(x.expect);
        }
    });

    it('houseWith: each case', () => {
        for (const x of cases.houseWith) {
            expect(houseWith(x.street, x.had) ?? null, `${x.street} + ${x.had}`).toBe(x.expect);
        }
    });

    it('fold: foldText, NFD the same', () => {
        for (const x of cases.fold) {
            expect(foldText(x.text), x.text).toBe(x.expect);
            expect(foldText(x.text.normalize('NFD')), `${x.text} (NFD)`).toBe(x.expect);
        }
    });

    it('state: isState gives each case, NFD the same; a Cyrillic state among them (1219)', () => {
        for (const x of cases.state) {
            expect(isState(x.name), x.name).toBe(x.expect);
            expect(isState(x.name.normalize('NFD')), `${x.name} (NFD)`).toBe(x.expect);
        }
        expect(cases.state.some(x => x.expect && /\p{Script=Cyrillic}/u.test(x.name))).toBe(true);
    });

    it('a state alone is never left as the place; a marker of a house number excepted (1219)', () => {
        const k = known({ polsko: ['tykocin'], praha: ['lhotakova'] });
        for (const p of ['Polsko, Tykocin', 'Polsko, Tykocin 5', 'Polsko, 12', 'Россия, Лхота 5']) {
            expect(splitStreet(p, k), p).toBeUndefined();
            expect(splitStreet(p.normalize('NFD'), k), `${p} (NFD)`).toBeUndefined();
        }
        expect(splitStreet('Praha, Lhotákova 23', k)).toEqual({ town: 'Praha', house: 'Lhotákova 23', by: 'known' });
        expect(splitStreet('Polsko, čp. 12')).toEqual({ town: 'Polsko', house: '12', by: 'word' });
        expect(splitStreet('Polsko č. p. 12')).toEqual({ town: 'Polsko', house: '12', by: 'word' });
        expect(splitStreet('Itálie, Barolo, Via Roma 3')).toEqual({ town: 'Itálie, Barolo', house: 'Via Roma 3', by: 'word' });
        expect(stateFirst('Polsko, Tykocin')).toBe(true);
        expect(stateFirst('Polsko')).toBe(false);
        expect(stateFirst('Lhota, Polsko')).toBe(false);
        expect(stateFirst('ČESKO, Lhota'.normalize('NFD'))).toBe(true);
    });

    it('a number alone after a state is never offered as a house (bareOffers, 1219)', () => {
        const fact = (id: string, place: string) => ({ id, firstName: 'A', lastName: 'B', gender: 'male', isPlaceholder: false,
            parentIds: [], childIds: [], partnerships: [], birthPlace: place });
        const data = { persons: { a: fact('a', 'Polsko'), b: fact('b', 'Polsko 12'), c: fact('c', 'Lhota'), d: fact('d', 'Lhota 16') },
            partnerships: {} } as unknown as StromData;
        const offer = bareOffers(data, () => undefined);
        expect(offer({ display: 'Polsko 12' }, 'polsko 12')).toBe(false);
        expect(offer({ display: 'Lhota 16' }, 'lhota 16')).toBe(true);
    });

    it('a Polish house marker is a marker: "nr domu 12" is house 12, never "nr domu nr domu 12" (1103)', () => {
        for (const place of ['Wierzbno Dolne, nr domu 12', 'Wierzbno Dolne nr domu 12', 'Wierzbno Dolne, numer domu 12', 'Wierzbno Dolne, dom nr 12', 'Wierzbno Dolne, nr. domu 12']) {
            expect(splitStreet(place), place).toMatchObject({ town: 'Wierzbno Dolne', house: '12' });
        }
    });

    it('streetOfHouse and numbersOnly read a house', () => {
        expect(streetOfHouse('Dlouhá 88'.normalize('NFD'))).toBe('dlouha');
        expect(streetOfHouse('č. p. 13')).toBe('');
        expect(numbersOnly('13/2')).toBe(true);
        expect(numbersOnly('Dlouhá 12')).toBe(false);
    });
});

// Development only: the copies must stay byte-identical to the research's
// files. CI has no research checkout next to the app, so it skips.
const research = join(root, '..', 'strom-research');
describe.skipIf(!existsSync(join(research, 'assets', 'terms', 'streets.json')))('copies of the research\'s street files', () => {
    it('streets.json and cases.json are byte-identical to ../strom-research', () => {
        expect(readFileSync(TERMS).equals(readFileSync(join(research, 'assets', 'terms', 'streets.json'))),
            'src/terms/streets.json differs from strom-research/assets/terms/streets.json').toBe(true);
        expect(readFileSync(CASES).equals(readFileSync(join(research, 'test', 'fixtures', 'streets', 'cases.json'))),
            'test/fixtures/streets/cases.json differs from strom-research/test/fixtures/streets/cases.json').toBe(true);
    });
});
