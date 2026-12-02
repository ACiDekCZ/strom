/**
 * An overview section in a window of its own (spec 161): the section in the
 * window's address (only an overview key, only for the overview's window),
 * where such a window opens (480 × 800 beside this window; where it last
 * closed when that lies wholly on this screen), its title, the action of its
 * row in the overview's window, and the sections the main window's snapshot
 * says are away.
 */

import { describe, it, expect } from 'vitest';
import type { TreeId } from '../../types.js';
import { OVERVIEW_SECTION_KEYS, overviewSectionKey, parseSatelliteParams, satelliteUrl } from '../window-role.js';
import {
    SECTION_BOUNDS_KEY, SECTION_WINDOW_SIZE, boundsOnScreen, placeSectionWindow, rememberSectionBounds, rememberedSectionBounds,
} from '../section-window-place.js';
import { placeNextTo, type ScreenGeometry } from '../window-registry.js';
import { windowTitle } from '../window-title.js';
import { OVERVIEW_ACTION_IDS, emptyOverviewExtras, readOverviewAction, type OverviewResearchState } from '../overview-window.js';
import { sectionWindowsOf } from '../../ui/overview-window-view.js';

const TREE = 'tree-1' as TreeId;

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
}

const SCREEN: ScreenGeometry = {
    screenX: 100, screenY: 50, outerWidth: 1200, outerHeight: 900, availLeft: 0, availTop: 0, availWidth: 2560, availHeight: 1400,
};

describe('the section in the window\'s address', () => {
    it('round-trips each overview key for the overview\'s window', () => {
        for (const key of OVERVIEW_SECTION_KEYS) {
            const url = satelliteUrl('overview', TREE, 'w1234567', key);
            expect(url).toContain(`sec=${key}`);
            expect(parseSatelliteParams(url)).toMatchObject({ kind: 'overview', treeId: TREE, windowId: 'w1234567', section: key });
        }
    });

    it('none: the whole overview, as before (spec 079)', () => {
        const url = satelliteUrl('overview', TREE, 'w1234567');
        expect(url).not.toContain('sec=');
        expect(parseSatelliteParams(url)?.section).toBeUndefined();
    });

    it('a key the overview has not, or one on a view\'s window: not taken', () => {
        expect(parseSatelliteParams('?okno=overview&w=abcd1234&sec=changes')?.section).toBeUndefined();
        expect(parseSatelliteParams('?okno=overview&w=abcd1234&sec=<x>')?.section).toBeUndefined();
        expect(parseSatelliteParams('?okno=table&w=abcd1234&sec=queue')?.section).toBeUndefined();
        expect(satelliteUrl('table', TREE, 'w1234567', 'queue')).not.toContain('sec=');
        expect(overviewSectionKey('timeline')).toBe('timeline');
        expect(overviewSectionKey('working')).toBeNull();
        expect(overviewSectionKey(3)).toBeNull();
    });
});

describe('where a section\'s window opens (P2)', () => {
    it('nothing remembered: 480 × 800 beside this window, each further one shifted', () => {
        const s = memoryStorage();
        const { width, height } = SECTION_WINDOW_SIZE;
        expect({ width, height }).toEqual({ width: 480, height: 800 });
        expect(placeSectionWindow('timeline', SCREEN, 0, s)).toEqual(placeNextTo(480, 800, SCREEN, 0));
        expect(placeSectionWindow('timeline', SCREEN, 0, s)).toEqual({ left: 1300, top: 50, width: 480, height: 800 });
        expect(placeSectionWindow('timeline', SCREEN, 2, s)).toEqual({ left: 1364, top: 114, width: 480, height: 800 });
    });

    it('where the same section\'s window last closed, when that lies wholly on this screen', () => {
        const s = memoryStorage();
        rememberSectionBounds('queue', { left: 1800, top: 120, width: 520, height: 900 }, s);
        expect(rememberedSectionBounds('queue', s)).toEqual({ left: 1800, top: 120, width: 520, height: 900 });
        expect(placeSectionWindow('queue', SCREEN, 1, s)).toEqual({ left: 1800, top: 120, width: 520, height: 900 });
        // Another section has its own place (none yet).
        expect(placeSectionWindow('knows', SCREEN, 0, s)).toEqual(placeNextTo(480, 800, SCREEN, 0));
    });

    it('a place off this screen (another monitor gone): beside this window instead', () => {
        const s = memoryStorage();
        rememberSectionBounds('timeline', { left: 2400, top: 100, width: 480, height: 800 }, s);
        expect(boundsOnScreen({ left: 2400, top: 100, width: 480, height: 800 }, SCREEN)).toBe(false);
        expect(placeSectionWindow('timeline', SCREEN, 0, s)).toEqual(placeNextTo(480, 800, SCREEN, 0));
    });

    it('bounds not readable, too small or a broken record: nothing kept, nothing thrown', () => {
        const s = memoryStorage();
        rememberSectionBounds('timeline', { left: 0, top: 0, width: 50, height: 50 }, s);
        rememberSectionBounds('timeline', 'x', s);
        expect(s.data.has(SECTION_BOUNDS_KEY)).toBe(false);
        s.data.set(SECTION_BOUNDS_KEY, '{not json');
        expect(rememberedSectionBounds('timeline', s)).toBeNull();
        s.data.set(SECTION_BOUNDS_KEY, JSON.stringify({ timeline: { left: 10, top: 10, width: 480, height: 800 }, bogus: { left: 1 } }));
        expect(rememberedSectionBounds('timeline', s)).toEqual({ left: 10, top: 10, width: 480, height: 800 });
        expect(placeSectionWindow('timeline', null, 0, s)).toEqual({ left: 0, top: 0, width: 480, height: 800 });
    });
});

describe('the section window\'s title (K1.2)', () => {
    it('"{section} · Research overview · {tree} – Strom"; without a tree "{section} · Research overview – Strom"', () => {
        expect(windowTitle({ role: 'satellite', kind: 'overview', treeName: 'Vrtišek', beta: false, section: 'Diary' }))
            .toBe('Diary · Research overview · Vrtišek – Strom');
        expect(windowTitle({ role: 'satellite', kind: 'overview', treeName: '', beta: true, section: 'Queue' }))
            .toBe('Queue · Research overview – Strom Beta');
        // The whole overview's window: as before.
        expect(windowTitle({ role: 'satellite', kind: 'overview', treeName: 'Vrtišek', beta: false, section: null }))
            .toBe('Research overview – Vrtišek – Strom');
    });
});

describe('the row of a section away, in the overview\'s window (§3)', () => {
    it('section-focus: an overview key only', () => {
        expect(OVERVIEW_ACTION_IDS).toContain('section-focus');
        expect(readOverviewAction('section-focus', { section: 'queue' })).toEqual({ action: 'section-focus', args: { section: 'queue' } });
        expect(readOverviewAction('section-focus', { section: 'changes' })).toBeNull();
        expect(readOverviewAction('section-focus', {})).toBeNull();
    });

    it('the sections away as the snapshot says them: overview keys, once each; anything else none', () => {
        const state = (sectionWindows: unknown): OverviewResearchState => ({
            v: 1, at: 0, treeId: TREE, treeName: '', researchId: null, researchName: '', source: null, bridgeUp: false,
            session: null, viewing: null, extras: { ...emptyOverviewExtras(), sectionWindows: sectionWindows as never },
        }) as unknown as OverviewResearchState;
        expect(sectionWindowsOf(state(['timeline', 'queue', 'timeline', 'bogus', 7]))).toEqual(['timeline', 'queue']);
        expect(sectionWindowsOf(state(undefined))).toEqual([]);
        expect(sectionWindowsOf(state('timeline'))).toEqual([]);
        expect(sectionWindowsOf(null)).toEqual([]);
    });
});
