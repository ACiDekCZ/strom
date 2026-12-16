/**
 * The viewer's frames layer (spec 188 §1, src/ui/photo-regions-layer.ts):
 * without frames the viewer is as before (an empty layer, "Names" hidden, N
 * does nothing); with frames N switches Names and the device remembers it;
 * the hover shows the frame under the pointer (the smaller of two) with its
 * label; a tap waits for a second one before it acts; a numbered photo tells
 * the panel. Invented data.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installMiniDom, type MiniElement } from './helpers/mini-dom.js';
import type { PhotoRegion, PersonId } from '../types.js';

const {
    setViewerRegions, regionsView, regionsKey, regionsPointerMove, regionsPointerLeave, regionsTap, viewerHasRegions,
    viewerRegionHot, setViewerRegionHot, toggleViewerNames, resetViewerRegionsForTests,
} = await import('../ui/photo-regions-layer.js');

let dom: ReturnType<typeof installMiniDom>;
let layer: MiniElement;
let names: MiniElement;
let store: Map<string, string>;

const key = (k: string) => ({ key: k, altKey: false, ctrlKey: false, metaKey: false }) as KeyboardEvent;

const PERSON: PhotoRegion = { id: 'r1', x: 0.1, y: 0.1, w: 0.1, h: 0.15, kind: 'person', personId: 'p1' as PersonId, by: 'user', state: 'confirmed' };
const HOUSE: PhotoRegion = { id: 'r2', x: 0, y: 0, w: 0.8, h: 0.6, kind: 'house', houseId: 'h1', by: 'user', state: 'confirmed' };
const UNKNOWN: PhotoRegion = { id: 'r3', x: 0.5, y: 0.1, w: 0.1, h: 0.15, kind: 'person', by: 'user', state: 'confirmed' };

function regions(list: PhotoRegion[] = [PERSON, HOUSE, UNKNOWN], hot = vi.fn(), pick = vi.fn(), numbered = vi.fn()) {
    return {
        regions: list,
        name: (r: PhotoRegion) => r.kind === 'house'
            ? { full: 'Bělokamen čp. 16', short: 'Bělokamen čp. 16', serif: false }
            : r.personId ? { full: 'Bohumila Kvitelková-Prouzalová', short: 'Bohumila K.', serif: true } : { full: 'Unknown person', short: '?', serif: false },
        onPick: pick, hot, editable: true, numbered,
    };
}

beforeEach(() => {
    dom = installMiniDom();
    store = new Map();
    (globalThis as Record<string, unknown>).localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
    };
    const stage = dom.document.createElement('div');
    stage.id = 'image-viewer-stage';
    layer = dom.document.createElement('div');
    layer.id = 'image-viewer-regions';
    stage.appendChild(layer);
    names = dom.document.createElement('button');
    names.id = 'image-viewer-names';
    names.hidden = true;
    dom.document.body.append(stage, names);
    resetViewerRegionsForTests();
    // A 1000 × 800 picture shown at half size from (100, 50).
    regionsView({ scale: 0.5, x: 100, y: 50 }, { nw: 1000, nh: 800, vw: 1200, vh: 900 });
});

afterEach(() => {
    vi.useRealTimers();
    setViewerRegions(null);
    dom.uninstall();
    delete (globalThis as Record<string, unknown>).localStorage;
});

describe('a photo without frames: the viewer as before', () => {
    it('draws nothing, keeps Names hidden and N does nothing', () => {
        setViewerRegions(null);
        expect(layer.childNodes.length).toBe(0);
        expect(names.hidden).toBe(true);
        expect(regionsKey(key('n'))).toBe(false);
        expect(viewerHasRegions()).toBe(false);
        expect(regionsTap(150, 100, false)).toBeNull();
        expect(regionsPointerMove(150, 100)).toBe(false);
        expect(store.size).toBe(0);
    });

    it('an empty list is the same as none', () => {
        setViewerRegions(regions([]));
        expect(names.hidden).toBe(true);
        expect(regionsKey(key('N'))).toBe(false);
    });
});

describe('a photo with frames', () => {
    it('is calm: no frame and no label until the pointer comes; Names shown, not pressed', () => {
        setViewerRegions(regions());
        expect(names.hidden).toBe(false);
        expect(names.getAttribute('aria-pressed')).toBe('false');
        expect(layer.querySelectorAll('.pr-frame').length).toBe(0);
        expect(layer.querySelectorAll('.pr-label').length).toBe(0);
        // The dots are there for a mouse but hidden until it moves.
        expect(layer.classList.contains('is-dots')).toBe(false);
    });

    it('N switches Names and the device remembers it', () => {
        setViewerRegions(regions());
        expect(regionsKey(key('n'))).toBe(true);
        expect(names.getAttribute('aria-pressed')).toBe('true');
        expect(store.get('strom.viewer.names')).toBe('1');
        expect(layer.querySelectorAll('.pr-frame').length).toBe(3);
        expect(layer.querySelectorAll('.pr-label').length).toBe(3);
        // Another photo later: Names still on.
        setViewerRegions(null);
        resetViewerRegionsForTests();
        setViewerRegions(regions());
        expect(names.getAttribute('aria-pressed')).toBe('true');
        expect(regionsKey(key('N'))).toBe(true);
        expect(store.get('strom.viewer.names')).toBe('0');
        expect(layer.querySelectorAll('.pr-frame').length).toBe(0);
    });

    it('N with a modifier is not Names', () => {
        setViewerRegions(regions());
        expect(regionsKey({ ...key('n'), ctrlKey: true } as KeyboardEvent)).toBe(false);
    });

    it('hover: the smaller frame where two overlap (the person before the house), with its label and the dots', () => {
        const hot = vi.fn();
        setViewerRegions(regions(undefined, hot));
        // r1 spans x 150–200, y 90–150 on the stage; the house covers it.
        expect(regionsPointerMove(170, 110)).toBe(true);
        expect(viewerRegionHot()).toBe('r1');
        expect(hot).toHaveBeenLastCalledWith('r1');
        expect(layer.classList.contains('is-dots')).toBe(true);
        const frames = layer.querySelectorAll('.pr-frame');
        expect(frames.length).toBe(1);
        expect(frames[0].classList.contains('is-hot')).toBe(true);
        expect(layer.querySelector('.pr-label')?.textContent).toBe('Bohumila Kvitelková-Prouzalová');
        // Over the house only.
        regionsPointerMove(400, 250);
        expect(viewerRegionHot()).toBe('r2');
        // Off the picture, then out of the stage: nothing hot, the dots gone at once.
        regionsPointerMove(1150, 850);
        expect(viewerRegionHot()).toBeNull();
        regionsPointerLeave();
        expect(layer.classList.contains('is-dots')).toBe(false);
        expect(layer.classList.contains('is-leaving')).toBe(true);
    });

    it('the dots: one per confirmed frame, a house square, an unknown person a ring; gone 1.5 s after the last move', () => {
        vi.useFakeTimers();
        setViewerRegions(regions());
        regionsPointerMove(170, 110);
        const dots = layer.querySelectorAll('.pr-dot');
        expect(dots.length).toBe(3);
        expect(dots.filter(d => d.classList.contains('is-house')).length).toBe(1);
        expect(dots.filter(d => d.classList.contains('is-unknown')).length).toBe(1);
        vi.advanceTimersByTime(1400);
        expect(layer.classList.contains('is-dots')).toBe(true);
        vi.advanceTimersByTime(200);
        expect(layer.classList.contains('is-dots')).toBe(false);
    });

    it('a name in the panel makes its frame hot; leaving it calms the photo', () => {
        setViewerRegions(regions());
        setViewerRegionHot('r3');
        expect(layer.querySelectorAll('.pr-frame.is-hot').length).toBe(1);
        expect(layer.querySelector('.pr-label .pr-q')).toBeNull();
        setViewerRegionHot(null);
        expect(layer.querySelectorAll('.pr-frame').length).toBe(0);
    });

    it('a click on a frame picks it; on the image beside the frames nothing', () => {
        const pick = vi.fn();
        setViewerRegions(regions(undefined, vi.fn(), pick));
        expect(regionsTap(1150, 850, false)).toBeNull();
        const act = regionsTap(170, 110, false);
        expect(act).toBeTypeOf('function');
        (globalThis as Record<string, unknown>).DOMRect = class { constructor(public left: number, public top: number, public width: number, public height: number) {} };
        act!();
        expect(pick).toHaveBeenCalledTimes(1);
        expect(pick.mock.calls[0][0].id).toBe('r1');
        delete (globalThis as Record<string, unknown>).DOMRect;
    });

    it('touch: a tap pins the label, a tap on the pinned label picks, a tap elsewhere unpins', () => {
        const pick = vi.fn();
        setViewerRegions(regions(undefined, vi.fn(), pick));
        regionsTap(170, 110, true)!();
        expect(viewerRegionHot()).toBe('r1');
        expect(layer.querySelector('.pr-label.is-pinned')).not.toBeNull();
        // The label sits under the frame (from y 150 + 4).
        const label = layer.querySelector('.pr-label')!;
        const lx = parseFloat(label.style.left), ly = parseFloat(label.style.top);
        (globalThis as Record<string, unknown>).DOMRect = class { constructor(public left: number, public top: number, public width: number, public height: number) {} };
        regionsTap(lx + 2, ly + 5, true)!();
        expect(pick).toHaveBeenCalledTimes(1);
        delete (globalThis as Record<string, unknown>).DOMRect;
        expect(regionsTap(1150, 850, true)).toBeNull();
        expect(viewerRegionHot()).toBeNull();
    });

    it('a photo too small for the labels goes to the numbers and tells the panel', () => {
        const numbered = vi.fn();
        const row: PhotoRegion[] = Array.from({ length: 6 }, (_, i) => ({ ...PERSON, id: `r${i}`, x: 0.05 + i * 0.03, w: 0.025 }));
        setViewerRegions(regions(row, vi.fn(), vi.fn(), numbered));
        toggleViewerNames();
        expect(numbered).toHaveBeenLastCalledWith(true);
        expect(layer.querySelectorAll('.pr-label.is-num').length).toBe(6);
        toggleViewerNames();
        expect(numbered).toHaveBeenLastCalledWith(false);
    });

    it('opened from a person’s page: its frame shown at once, kept while the mouse moves over it, gone with the first move off it (§8)', () => {
        setViewerRegions({ ...regions(), highlight: 'r1' });
        expect(viewerRegionHot()).toBe('r1');
        expect(layer.querySelector('.pr-frame.is-hot')?.dataset.region).toBe('r1');
        regionsPointerMove(170, 120);
        expect(viewerRegionHot()).toBe('r1');
        regionsPointerMove(1150, 850);
        expect(viewerRegionHot()).toBe(null);
        // Another photo's highlight, the mouse straight onto another frame: that one hot instead.
        setViewerRegions(null);
        setViewerRegions({ ...regions(), highlight: 'r1' });
        regionsPointerMove(400, 250);
        expect(viewerRegionHot()).toBe('r2');
        regionsPointerMove(1150, 850);
        expect(viewerRegionHot()).toBe(null);
    });

    it('a page’s highlight goes with a tap elsewhere on a touch screen (§8)', () => {
        setViewerRegions({ ...regions(), highlight: 'r1' });
        expect(regionsTap(1150, 850, true)).toBe(null);
        expect(viewerRegionHot()).toBe(null);
    });
});
