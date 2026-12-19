/**
 * The research's other keys of a house (research 1219, feature `house.keys`): `keys` of a row of `GET /houses`,
 * `keys` and `joined` of a house's detail, a house found by them in the cache and the rows' index, and what was said
 * under a key an older research gave moved to the house's key (houseKeyMoves) without overwriting anything.
 * Fictional villages (Bělokamen, Hvozdnice).
 */
import { describe, expect, it } from 'vitest';
import { HouseResearchCache, houseRowIndex, sanitizeHouseResearch, sanitizeHouseRow } from '../house-bridge.js';
import { houseIdOf, houseKeyMoves, type HouseKeyRow } from '../houses.js';
import type { HouseUserData, Person, PersonId, StromData } from '../types.js';

const ROW = {
    id: 'A0003', key: 'hvozdnice okres horni|5', place: { key: 'hvozdnice okres horni', id: 'L0002', name: 'Hvozdnice, okres Horní' },
    house: '5', persons: 1, state: 'done', summary: { events: 1, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 },
};
const DETAIL = { ...ROW, persons: ['P0001'], numbers: [], timeline: [], holders: [], residents: [], maps: [], passed: [], manual: [], unknown: [], archiveOnly: [], materials: [], sensitive: [], same: [] };

describe('keys and joined from the bridge', () => {
    it('a row keeps its other keys: valid, no repeats, never its own key', () => {
        const row = sanitizeHouseRow({ ...ROW, keys: ['hvozdnice|5', 'hvozdnice|5', ROW.key, 'no key', 7] })!;
        expect(row.keys).toEqual(['hvozdnice|5']);
        expect(sanitizeHouseRow(ROW)).not.toHaveProperty('keys');
        expect(sanitizeHouseRow({ ...ROW, keys: [] })).not.toHaveProperty('keys');
    });

    it('a detail keeps its keys and the houses its record holds by an old key', () => {
        const h = sanitizeHouseResearch({ ...DETAIL, keys: ['hvozdnice|5'], joined: ['hvozdnice lhotka|5', 'bad'] })!;
        expect(h.keys).toEqual(['hvozdnice|5']);
        expect(h.joined).toEqual(['hvozdnice lhotka|5']);
        expect(sanitizeHouseResearch(DETAIL)).not.toHaveProperty('joined');
    });

    it('the cache finds a house by its other key, its own key winning', () => {
        const cache = new HouseResearchCache();
        cache.put(sanitizeHouseResearch({ ...DETAIL, keys: ['hvozdnice|5', 'belokamen|16'] })!);
        expect(cache.get('hvozdnice|5')?.key).toBe(ROW.key);
        cache.put(sanitizeHouseResearch({ ...DETAIL, id: 'A0001', key: 'belokamen|16', place: { key: 'belokamen', name: 'Bělokamen' }, house: '16' })!);
        expect(cache.get('belokamen|16')?.key).toBe('belokamen|16');
        const list = new HouseResearchCache();
        list.putList('r1', [sanitizeHouseRow({ ...ROW, keys: ['hvozdnice|5'] })!]);
        list.put(sanitizeHouseResearch(DETAIL)!);
        expect(list.get('hvozdnice|5')?.key).toBe(ROW.key);
    });

    it('the rows\' index: by the key, by another key where no row has it as its own', () => {
        const a = sanitizeHouseRow({ ...ROW, keys: ['hvozdnice|5', 'belokamen|16'] })!;
        const b = sanitizeHouseRow({ ...ROW, id: 'A0001', key: 'belokamen|16', place: { key: 'belokamen', name: 'Bělokamen' }, house: '16' })!;
        const index = houseRowIndex([a, b]);
        expect(index.get('hvozdnice|5')).toBe(a);
        expect(index.get('belokamen|16')).toBe(b);
        expect(index.get(ROW.key)).toBe(a);
    });
});

const person = (id: string, place: string, house: string): Person => ({
    id: id as PersonId, firstName: 'Radegunda', lastName: 'Kvitelková', gender: 'female', isPlaceholder: false,
    parentIds: [], childIds: [], partnerships: [], birthPlace: place, birthAddress: house,
} as Person);

const OLD = 'hvozdnice|5';
const NEW = houseIdOf('Hvozdnice, okres Horní', '5');
const tree = (houses: Record<string, HouseUserData>, place = 'Hvozdnice, okres Horní'): StromData => ({
    persons: { p1: person('p1', place, '5'), p2: person('p2', 'Bělokamen', '16') },
    partnerships: {}, houses,
} as unknown as StromData);
const row = (key: string, keys: string[], id?: string): HouseKeyRow => ({ key, keys, ...(id ? { id } : {}) });

describe('what was said under an old key moves to the house (houseKeyMoves)', () => {
    it('the key the app computes is the whole place', () => {
        expect(NEW).toBe('hvozdnice okres horni|5');
    });

    it('one row names the old key: the entry moves, the old one is gone', () => {
        const old: HouseUserData = { name: 'U Kvitelků', location: { lat: 49.5, lng: 15.2, how: 'manual' }, revealInOutputs: ['e1'] };
        const changes = houseKeyMoves(tree({ [OLD]: old }), [row(NEW, [OLD], 'A0003')]);
        expect(changes).toEqual({ [OLD]: undefined, [NEW]: old });
    });

    it('several rows with the only one of a record (A…): that one', () => {
        const changes = houseKeyMoves(tree({ [OLD]: { name: 'U Kvitelků' } }), [row('hvozdnice lhotka|5', [OLD]), row(NEW, [OLD], 'A0003')]);
        expect(changes?.[NEW]).toEqual({ name: 'U Kvitelků' });
        expect(changes && OLD in changes && changes[OLD] === undefined).toBe(true);
    });

    it('several candidates without one clear: nothing changes', () => {
        const houses = { [OLD]: { name: 'U Kvitelků' } };
        expect(houseKeyMoves(tree(houses), [row('hvozdnice lhotka|5', [OLD], 'A0004'), row(NEW, [OLD], 'A0003')])).toBeNull();
        expect(houseKeyMoves(tree(houses), [row('hvozdnice lhotka|5', [OLD]), row(NEW, [OLD])])).toBeNull();
    });

    it('nothing of the house\'s own entry is overwritten; the old one fills what it has not', () => {
        const changes = houseKeyMoves(tree({
            [OLD]: { name: 'U Kvitelků', location: { lat: 49.5, lng: 15.2, how: 'manual' }, merged: ['hvozdnice|9'], hideLocation: true },
            [NEW]: { name: 'Na Výsluní', split: ['hvozdnice|7'] },
        }), [row(NEW, [OLD], 'A0003')])!;
        expect(changes[NEW]).toEqual({
            name: 'Na Výsluní', split: ['hvozdnice|7'], merged: ['hvozdnice|9'],
            location: { lat: 49.5, lng: 15.2, how: 'manual' }, hideLocation: true,
        });
        expect(changes[OLD]).toBeUndefined();
    });

    it('a portrait: the house\'s own stays, the old one comes where it has none, a removal by hand is kept', () => {
        const pic = (p: string): HouseUserData => ({ portrait: `data:image/jpeg;base64,${p}` });
        // the house's own unchanged: only the old entry goes
        expect(houseKeyMoves(tree({ [OLD]: pic('b2xk'), [NEW]: pic('bmV3') }), [row(NEW, [OLD])])).toEqual({ [OLD]: undefined });
        expect(houseKeyMoves(tree({ [OLD]: pic('b2xk'), [NEW]: { name: 'Na Výsluní' } }), [row(NEW, [OLD])])![NEW])
            .toEqual({ name: 'Na Výsluní', ...pic('b2xk') });
        expect(houseKeyMoves(tree({ [OLD]: { name: 'U Kvitelků', portraitOff: true } }), [row(NEW, [OLD])])![NEW])
            .toEqual({ name: 'U Kvitelků', portraitOff: true });
    });

    it('other entries joined with it or told apart from it name the house\'s key', () => {
        const changes = houseKeyMoves(tree({
            [OLD]: { name: 'U Kvitelků' },
            'belokamen|16': { merged: [OLD], split: ['hvozdnice|7'] },
            'hvozdnice|7': { split: [OLD, NEW] },
        }), [row(NEW, [OLD])])!;
        expect(changes['belokamen|16']).toEqual({ merged: [NEW], split: ['hvozdnice|7'] });
        expect(changes['hvozdnice|7']).toEqual({ split: [NEW] });
    });

    it('an old key that is a house of the tree, no row naming it, or no rows (no bridge): nothing', () => {
        const houses = { [OLD]: { name: 'U Kvitelků' } };
        expect(houseKeyMoves(tree(houses, 'Hvozdnice'), [row(NEW, [OLD])])).toBeNull();
        expect(houseKeyMoves(tree(houses), [row(NEW, ['hvozdnice|6'])])).toBeNull();
        expect(houseKeyMoves(tree(houses), [])).toBeNull();
        expect(houseKeyMoves(tree({}), [row(NEW, [OLD])])).toBeNull();
    });
});
