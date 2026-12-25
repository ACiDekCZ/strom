/** The slideshow's remembered choices (spec 056 K5.3): each tree and kind its own, unknown values fall back. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SLIDESHOW_PREFS_KEY, defaultSlideshowPrefs, readSlideshowPrefs, writeSlideshowPrefs } from '../ui/slideshow-prefs.js';

const store = new Map<string, string>();

beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
    });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the remembered choices of the slideshow', () => {
    it('without a record: by itself, medium, the living in full, with the opening slide', () => {
        expect(readSlideshowPrefs('t1', 'persons')).toEqual(defaultSlideshowPrefs('persons'));
        expect(defaultSlideshowPrefs('persons')).toMatchObject({ advance: 'auto', pace: 'medium', living: 'full', intro: true });
    });

    it('each tree and each kind keeps its own', () => {
        const mine = { ...defaultSlideshowPrefs('persons'), advance: 'click' as const, living: 'omit' as const, intro: false,
            scope: { kind: 'persons' as const, scope: 'list' as const, listId: 'l1' } };
        writeSlideshowPrefs('t1', 'persons', mine);
        expect(readSlideshowPrefs('t1', 'persons')).toEqual(mine);
        expect(readSlideshowPrefs('t2', 'persons')).toEqual(defaultSlideshowPrefs('persons'));
        expect(readSlideshowPrefs('t1', 'photos')).toEqual(defaultSlideshowPrefs('photos'));
    });

    it('the last choice from the menu may be a list of houses or of files (K6.2)', () => {
        for (const kind of ['houses', 'photos'] as const) {
            const mine = { ...defaultSlideshowPrefs('persons'), scope: { kind, scope: 'list' as const, listId: 'l2' } };
            writeSlideshowPrefs('t1', 'persons', mine);
            expect(readSlideshowPrefs('t1', 'persons')).toEqual(mine);
        }
        store.set(SLIDESHOW_PREFS_KEY, JSON.stringify({ t1: { persons: { scope: { kind: 'houses', scope: 'list' } } } }));
        expect(readSlideshowPrefs('t1', 'persons').scope).toBeUndefined();
    });

    it('values it does not know are left out', () => {
        store.set(SLIDESHOW_PREFS_KEY, JSON.stringify({ t1: { persons: { advance: 'x', pace: 9, living: 'none', intro: 'no', details: ['nonsense'], scope: { kind: 'persons', scope: 'rod' } } } }));
        expect(readSlideshowPrefs('t1', 'persons')).toEqual({ ...defaultSlideshowPrefs('persons'), details: [] });
        store.set(SLIDESHOW_PREFS_KEY, '{broken');
        expect(readSlideshowPrefs('t1', 'persons')).toEqual(defaultSlideshowPrefs('persons'));
    });

    it('a page without a tree of its own writes nothing', () => {
        writeSlideshowPrefs(null, 'persons', { ...defaultSlideshowPrefs('persons'), pace: 'fast' });
        expect(readSlideshowPrefs(null, 'persons').pace).toBe('fast');
        expect(store.size).toBe(0);
    });
});
