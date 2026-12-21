/**
 * The Houses window's view remembered per tree on this device (spec 145 T31 §1.4): `strom.housesView.{treeId}`,
 * "Ancestors' houses" by default, a line no longer offered (or a tree without the research) back to the ancestors.
 */
import { describe, expect, it } from 'vitest';
import {
    HOUSES_VIEW_DEFAULT, encodeHousesView, housesViewMemoryKey, loadHousesView, parseHousesView, saveHousesView, type HousesViewStorage,
} from '../houses-view-memory.js';

function fakeStorage(init: Record<string, string> = {}): HousesViewStorage & { map: Map<string, string> } {
    const map = new Map(Object.entries(init));
    return { map, getItem: k => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); } };
}

describe('the remembered view of the Houses window', () => {
    it('is kept per tree under its own key, as ancestors / all / line:<id>', () => {
        expect(housesViewMemoryKey('t1')).toBe('strom.housesView.t1');
        const st = fakeStorage();
        saveHousesView(st, 't1', { kind: 'all' });
        saveHousesView(st, 't2', { kind: 'line', lineId: 'G3' });
        expect(st.map.get('strom.housesView.t1')).toBe('all');
        expect(st.map.get('strom.housesView.t2')).toBe('line:G3');
        expect(loadHousesView(st, 't1')).toEqual({ kind: 'all' });
        expect(loadHousesView(st, 't2', ['G1', 'G3'])).toEqual({ kind: 'line', lineId: 'G3' });
    });

    it('a new tree, no storage, no tree and a value not understood start on "Ancestors\' houses"', () => {
        const st = fakeStorage({ 'strom.housesView.bad': 'everything', 'strom.housesView.empty': 'line:' });
        expect(HOUSES_VIEW_DEFAULT).toEqual({ kind: 'ancestors' });
        expect(loadHousesView(st, 'new')).toEqual({ kind: 'ancestors' });
        expect(loadHousesView(null, 't1')).toEqual({ kind: 'ancestors' });
        expect(loadHousesView(st, null)).toEqual({ kind: 'ancestors' });
        expect(loadHousesView(st, 'bad')).toEqual({ kind: 'ancestors' });
        expect(loadHousesView(st, 'empty')).toEqual({ kind: 'ancestors' });
    });

    it('a remembered line no longer offered (ended, gone, a tree without the research) starts on "Ancestors\' houses"', () => {
        const st = fakeStorage({ 'strom.housesView.t1': 'line:G2' });
        expect(loadHousesView(st, 't1', ['G1'])).toEqual({ kind: 'ancestors' });
        expect(loadHousesView(st, 't1', [])).toEqual({ kind: 'ancestors' });
        expect(loadHousesView(st, 't1')).toEqual({ kind: 'ancestors' });
    });

    it('the home person\'s view is kept and offered only while another person is chosen (1221)', () => {
        const st = fakeStorage();
        saveHousesView(st, 't1', { kind: 'home' });
        expect(st.map.get('strom.housesView.t1')).toBe('home');
        expect(loadHousesView(st, 't1', [], true)).toEqual({ kind: 'home' });
        expect(loadHousesView(st, 't1', [], false)).toEqual({ kind: 'ancestors' });
        expect(loadHousesView(st, 't1')).toEqual({ kind: 'ancestors' });
        // Kept for the next opening on another person.
        expect(st.map.get('strom.housesView.t1')).toBe('home');
    });

    it('a storage that throws keeps nothing and breaks nothing', () => {
        const broken: HousesViewStorage = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
        expect(() => saveHousesView(broken, 't1', { kind: 'all' })).not.toThrow();
        expect(loadHousesView(broken, 't1')).toEqual({ kind: 'ancestors' });
    });

    it('encodes and parses each other', () => {
        for (const v of [{ kind: 'ancestors' }, { kind: 'home' }, { kind: 'all' }, { kind: 'line', lineId: 'G12' }] as const) {
            expect(parseHousesView(encodeHousesView(v))).toEqual(v);
        }
        expect(parseHousesView(null)).toBeNull();
        expect(parseHousesView('Ancestors')).toBeNull();
    });
});
