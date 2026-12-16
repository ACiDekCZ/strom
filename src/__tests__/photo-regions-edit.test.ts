/**
 * Marking frames on a photo (spec 188 §2.2–§2.4, src/ui/photo-regions-edit.ts):
 * on and off (Esc drops the selection, then ends marking), a drag draws a
 * frame (an unknown person; a person given beforehand gets it without asking),
 * a small one is none, nothing outside the photo, a drag inside the selected
 * frame moves it, Space hands the drag to the viewer, the keys (Tab, arrows
 * ×1 / ×10, Alt+arrows, Delete, Enter), an agent's proposal is not selected.
 * The viewer itself is stubbed: a 1000 × 800 picture at half size from (100, 50).
 * Invented data.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installMiniDom, type MiniElement } from './helpers/mini-dom.js';
import { regionOrder } from '../photo-regions.js';
import type { PhotoRegion, PersonId } from '../types.js';

const viewer = vi.hoisted(() => ({
    marking: null as unknown,
    view: { scale: 0.5, x: 100, y: 50 },
    box: { nw: 1000, nh: 800, vw: 1200, vh: 900 },
    hints: [] as string[],
}));

vi.mock('../ui/image-viewer.js', () => ({
    viewerView: () => ({ view: { ...viewer.view }, box: { ...viewer.box } }),
    setViewerMarking: (m: unknown) => { viewer.marking = m; },
    showViewerHint: (t: string) => { viewer.hints.push(t); },
    redrawViewerList: () => { /* no list in a test */ },
}));

const edit = await import('../ui/photo-regions-edit.js');
const { resetViewerRegionsForTests, regionsView } = await import('../ui/photo-regions-layer.js');
const { strings } = await import('../strings.js');
const { startMarking, endRegionMarking, regionMarkingOn, regionMarkingSelected, regionMarkingRegions, regionMarkingHandlers: h, resetRegionMarkingForTests } = edit;

type Host = Parameters<typeof startMarking>[0];

let dom: ReturnType<typeof installMiniDom>;
let overlay: MiniElement;
let layer: MiniElement;
let bar: MiniElement;
let stored: PhotoRegion[];
type Fn = ReturnType<typeof vi.fn>;
let host: Omit<Host, 'save' | 'drawn' | 'menu' | 'enter' | 'ended'> & { save: Fn; drawn: Fn; menu: Fn; enter: Fn; ended: Fn };

const PERSON: PhotoRegion = { id: 'r1', x: 0.1, y: 0.1, w: 0.1, h: 0.15, kind: 'person', personId: 'p1' as PersonId, by: 'user', state: 'confirmed' };
const HOUSE: PhotoRegion = { id: 'r2', x: 0.5, y: 0.1, w: 0.3, h: 0.3, kind: 'house', houseId: 'h1', by: 'user', state: 'confirmed' };
const PROPOSAL: PhotoRegion = { id: 'r3', x: 0.1, y: 0.6, w: 0.1, h: 0.15, kind: 'person', by: 'agent', state: 'proposal' };

/** A stage point of the picture (fractions). */
const pt = (fx: number, fy: number) => ({ x: 100 + fx * 500, y: 50 + fy * 400 });
const pe = (type = 'mouse') => ({ pointerType: type }) as PointerEvent;
const key = (k: string, mods: { shiftKey?: boolean; altKey?: boolean } = {}) =>
    ({ key: k, shiftKey: !!mods.shiftKey, altKey: !!mods.altKey, ctrlKey: false, metaKey: false, target: overlay }) as unknown as KeyboardEvent;

function drag(from: { x: number; y: number }, to: { x: number; y: number }, type = 'mouse'): boolean {
    const took = h.down(pe(type), from);
    if (!took) return false;
    h.move(pe(type), { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
    h.move(pe(type), to);
    h.up(pe(type), to, false);
    return true;
}

const click = (p: { x: number; y: number }) => { h.down(pe(), p); h.up(pe(), p, false); };

beforeEach(() => {
    dom = installMiniDom();
    const store = new Map<string, string>();
    const g = globalThis as Record<string, unknown>;
    g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
    g.DOMRect = class { constructor(public left = 0, public top = 0, public width = 0, public height = 0) {} };
    (dom.document as unknown as { addEventListener(): void }).addEventListener ??= () => undefined;
    (dom.document as unknown as { removeEventListener(): void }).removeEventListener ??= () => undefined;
    overlay = dom.document.createElement('div');
    overlay.id = 'attachment-overlay';
    const stage = dom.document.createElement('div');
    stage.id = 'image-viewer-stage';
    layer = dom.document.createElement('div');
    layer.id = 'image-viewer-regions';
    stage.appendChild(layer);
    const names = dom.document.createElement('button');
    names.id = 'image-viewer-names';
    bar = dom.document.createElement('div');
    bar.id = 'image-viewer-mark';
    bar.hidden = true;
    overlay.append(stage, names, bar);
    dom.document.body.append(overlay);
    resetViewerRegionsForTests();
    regionsView(viewer.view, viewer.box);
    resetRegionMarkingForTests();
    viewer.marking = null;
    viewer.hints = [];
    stored = [PERSON, HOUSE, PROPOSAL];
    host = {
        stored: () => stored,
        name: (r: PhotoRegion) => ({ full: r.kind === 'house' ? 'Bělokamen čp. 16' : r.personId ? 'Bohumil Prouzal' : 'Unknown person', short: '', serif: false }),
        save: vi.fn((_b: PhotoRegion[], after: PhotoRegion[]) => { stored = after; }),
        drawn: vi.fn(), menu: vi.fn(), enter: vi.fn(), hot: vi.fn(), ended: vi.fn(),
    };
});

afterEach(() => {
    vi.useRealTimers();
    resetRegionMarkingForTests();
    dom.uninstall();
    const g = globalThis as Record<string, unknown>;
    delete g.localStorage;
    delete g.DOMRect;
});

describe('on and off', () => {
    it('starts over a shown image: the viewer hands over its pointer and keys, the bar and the hint show', () => {
        expect(startMarking(host as unknown as Host)).toBe(true);
        expect(regionMarkingOn()).toBe(true);
        expect(viewer.marking).toBe(h);
        expect(overlay.classList.contains('is-marking')).toBe(true);
        expect(bar.hidden).toBe(false);
        expect(bar.textContent).toContain(strings.materials.regions.mode);
        expect(bar.textContent).toContain(strings.materials.regions.modeDraw);
        expect(viewer.hints).toEqual([strings.materials.regions.panHint]);
        // The hint only the first time on this device.
        endRegionMarking();
        startMarking(host as unknown as Host);
        expect(viewer.hints.length).toBe(1);
    });

    it('does not start without an image', () => {
        const box = viewer.box;
        viewer.box = { nw: 0, nh: 0, vw: 1200, vh: 900 };
        expect(startMarking(host as unknown as Host)).toBe(false);
        expect(regionMarkingOn()).toBe(false);
        viewer.box = box;
    });

    it('Esc drops the selection first, then ends marking (the viewer stays)', () => {
        startMarking(host as unknown as Host);
        h.key(key('Tab'));
        expect(regionMarkingSelected()).toBe('r1');
        expect(bar.textContent).toContain('Bohumil Prouzal');
        expect(h.key(key('Escape'))).toBe(true);
        expect(regionMarkingSelected()).toBeNull();
        expect(regionMarkingOn()).toBe(true);
        expect(h.key(key('Escape'))).toBe(true);
        expect(regionMarkingOn()).toBe(false);
        expect(viewer.marking).toBeNull();
        expect(host.ended).toHaveBeenCalledWith(false);
        expect(overlay.classList.contains('is-marking')).toBe(false);
        expect(bar.hidden).toBe(true);
    });

    it('the viewer ending it (closed, another item) is told as such', () => {
        startMarking(host as unknown as Host);
        h.end();
        expect(regionMarkingOn()).toBe(false);
        expect(host.ended).toHaveBeenCalledWith(true);
    });

    it('draws nothing while off: the viewer keeps its pointer', () => {
        expect(h.down(pe(), pt(0.4, 0.4))).toBe(false);
        expect(h.key(key('Delete'))).toBe(false);
    });
});

describe('drawing', () => {
    it('a drag draws an unknown person’s frame, selected; §3 is asked who it is', () => {
        startMarking(host as unknown as Host);
        expect(drag(pt(0.3, 0.5), pt(0.4, 0.7))).toBe(true);
        expect(host.save).toHaveBeenCalledTimes(1);
        const [before, after, what, r] = host.save.mock.calls[0];
        expect(before).toHaveLength(3);
        expect(after).toHaveLength(4);
        expect(what).toBe('draw');
        expect(r).toMatchObject({ kind: 'person', by: 'user', state: 'confirmed' });
        expect(r.personId).toBeUndefined();
        expect(r.x).toBeCloseTo(0.3, 6);
        expect(r.y).toBeCloseTo(0.5, 6);
        expect(r.w).toBeCloseTo(0.1, 6);
        expect(r.h).toBeCloseTo(0.2, 6);
        expect(regionMarkingSelected()).toBe(r.id);
        expect(host.drawn).toHaveBeenCalledTimes(1);
        expect(layer.querySelectorAll('.pr-handle').length).toBe(8);
    });

    it('a person given beforehand gets the first frame at once (no question), the next one is unknown', () => {
        startMarking(host as unknown as Host, { personId: 'p7' as PersonId });
        drag(pt(0.3, 0.5), pt(0.4, 0.7));
        expect(host.save.mock.calls[0][3].personId).toBe('p7');
        expect(host.drawn).not.toHaveBeenCalled();
        drag(pt(0.6, 0.5), pt(0.7, 0.7));
        expect(host.save.mock.calls[1][3].personId).toBeUndefined();
        expect(host.drawn).toHaveBeenCalledTimes(1);
    });

    it('a frame smaller than 20 px on the screen is none', () => {
        startMarking(host as unknown as Host);
        // 0.03 × 500 = 15 px wide.
        drag(pt(0.3, 0.8), pt(0.33, 0.9));
        expect(host.save).not.toHaveBeenCalled();
        expect(regionMarkingRegions()).toHaveLength(3);
    });

    it('nothing outside the photo: a drag past its edge stops at it', () => {
        startMarking(host as unknown as Host);
        drag(pt(0.9, 0.85), pt(1.4, 1.3));
        const r = host.save.mock.calls[0][3] as PhotoRegion;
        expect(r.x + r.w).toBeCloseTo(1, 6);
        expect(r.y + r.h).toBeCloseTo(1, 6);
    });

    it('a second finger lets go of the drawing (the two pinch): nothing is drawn', () => {
        startMarking(host as unknown as Host);
        h.down(pe('touch'), pt(0.3, 0.5));
        h.move(pe('touch'), pt(0.4, 0.7));
        h.up(pe('touch'), pt(0.4, 0.7), true);
        expect(host.save).not.toHaveBeenCalled();
        expect(layer.querySelectorAll('.pr-frame.is-draw').length).toBe(0);
    });

    it('Space hands the drag to the viewer (it moves the photo) until it is let go', () => {
        startMarking(host as unknown as Host);
        expect(h.key(key(' '))).toBe(true);
        expect(overlay.classList.contains('is-space')).toBe(true);
        expect(h.down(pe(), pt(0.3, 0.5))).toBe(false);
    });
});

describe('a frame selected', () => {
    it('a click selects a frame and offers its menu; a click on nothing drops it; a proposal is selected too (§4)', () => {
        startMarking(host as unknown as Host);
        click(pt(0.15, 0.15));
        expect(regionMarkingSelected()).toBe('r1');
        expect(host.menu).toHaveBeenCalledTimes(1);
        click(pt(0.95, 0.95));
        expect(regionMarkingSelected()).toBeNull();
        click(pt(0.15, 0.65));
        expect(regionMarkingSelected()).toBe('r3');
        expect(host.menu).toHaveBeenCalledTimes(2);
    });

    it('a proposal moved is taken as the person\'s own frame, nobody in it (§4)', () => {
        startMarking(host as unknown as Host);
        click(pt(0.15, 0.65));
        drag(pt(0.15, 0.65), pt(0.25, 0.7));
        const [, after, what, r] = host.save.mock.calls[0] as [PhotoRegion[], PhotoRegion[], string, PhotoRegion];
        expect(what).toBe('move');
        expect(r).toMatchObject({ id: 'r3', state: 'confirmed', by: 'user', kind: 'person' });
        expect(r.personId).toBeUndefined();
        expect(after.find(x => x.id === 'r3')).toMatchObject({ state: 'confirmed', by: 'user' });
    });

    it('a drag inside it moves it; a drag on its corner resizes it; each is one write', () => {
        startMarking(host as unknown as Host);
        click(pt(0.15, 0.15));
        drag(pt(0.15, 0.15), pt(0.25, 0.2));
        expect(host.save).toHaveBeenCalledTimes(1);
        const moved = host.save.mock.calls[0][3] as PhotoRegion;
        expect(host.save.mock.calls[0][2]).toBe('move');
        expect(moved.x).toBeCloseTo(0.2, 6);
        expect(moved.y).toBeCloseTo(0.15, 6);
        expect(moved.w).toBeCloseTo(0.1, 6);
        // The bottom-right corner (0.3, 0.3) out by 50 px.
        drag(pt(0.3, 0.3), pt(0.4, 0.3));
        const resized = host.save.mock.calls[1][3] as PhotoRegion;
        expect(resized.x).toBeCloseTo(0.2, 6);
        expect(resized.w).toBeCloseTo(0.2, 6);
        expect(resized.h).toBeCloseTo(0.15, 6);
    });

    it('a resize stops at the smallest size (20 px on the screen)', () => {
        startMarking(host as unknown as Host);
        click(pt(0.15, 0.15));
        drag(pt(0.2, 0.25), pt(0.0, 0.0));
        const r = host.save.mock.calls[0][3] as PhotoRegion;
        expect(r.w * 500).toBeCloseTo(20, 4);
        expect(r.h * 400).toBeCloseTo(20, 4);
    });

    it('Tab and Shift+Tab go through the frames in reading order (the proposals too, §4)', () => {
        startMarking(host as unknown as Host);
        h.key(key('Tab'));
        const order = regionOrder([PERSON, HOUSE, PROPOSAL]).map(r => r.id);
        expect(order).toHaveLength(3);
        expect(regionMarkingSelected()).toBe(order[0]);
        h.key(key('Tab'));
        expect(regionMarkingSelected()).toBe(order[1]);
        h.key(key('Tab'));
        expect(regionMarkingSelected()).toBe(order[2]);
        h.key(key('Tab'));
        expect(regionMarkingSelected()).toBe(order[0]);
        h.key(key('Tab', { shiftKey: true }));
        expect(regionMarkingSelected()).toBe(order[2]);
    });

    it('arrows move it by a screen pixel (Shift ×10), Alt+arrows resize it; written once they stop', () => {
        vi.useFakeTimers();
        startMarking(host as unknown as Host);
        // No frame selected: the arrows are the viewer's (it moves the photo).
        expect(h.key(key('ArrowRight'))).toBe(false);
        h.key(key('Tab'));
        expect(h.key(key('ArrowRight'))).toBe(true);
        h.key(key('ArrowDown', { shiftKey: true }));
        h.key(key('ArrowRight', { altKey: true }));
        let r = regionMarkingRegions().find(x => x.id === 'r1')!;
        expect(r.x).toBeCloseTo(0.1 + 1 / 500, 6);
        expect(r.y).toBeCloseTo(0.1 + 10 / 400, 6);
        expect(r.w).toBeCloseTo(0.1 + 1 / 500, 6);
        expect(host.save).not.toHaveBeenCalled();
        vi.advanceTimersByTime(600);
        expect(host.save).toHaveBeenCalledTimes(1);
        const [before, , what] = host.save.mock.calls[0];
        expect(what).toBe('move');
        expect((before as PhotoRegion[]).find(x => x.id === 'r1')!.x).toBe(0.1);
        // Dropping the selection writes what the keys did at once.
        h.key(key('ArrowLeft'));
        h.key(key('Escape'));
        expect(host.save).toHaveBeenCalledTimes(2);
        r = stored.find(x => x.id === 'r1')!;
        expect(r.x).toBeCloseTo(0.1, 6);
    });

    it('Delete deletes it (one write, its undo is the host’s); Enter asks who it is', () => {
        startMarking(host as unknown as Host);
        h.key(key('Tab'));
        h.key(key('Enter'));
        expect(host.enter).toHaveBeenCalledTimes(1);
        expect(h.key(key('Delete'))).toBe(true);
        expect(host.save).toHaveBeenCalledTimes(1);
        expect(host.save.mock.calls[0][2]).toBe('delete');
        expect(host.save.mock.calls[0][1].map((r: PhotoRegion) => r.id)).toEqual(['r2', 'r3']);
        expect(regionMarkingSelected()).toBeNull();
        // Undo outside (the tree's undo): marking shows the frames as stored again.
        stored = [PERSON, HOUSE, PROPOSAL];
        edit.refreshRegionMarking();
        expect(regionMarkingRegions()).toHaveLength(3);
    });

    it('keys of a control (the bar’s Done) are its own, but Esc', () => {
        startMarking(host as unknown as Host);
        h.key(key('Tab'));
        const done = bar.querySelector('button')!;
        const onDone = { ...key('Delete'), target: done } as unknown as KeyboardEvent;
        expect(h.key(onDone)).toBe(false);
        expect(host.save).not.toHaveBeenCalled();
    });
});

describe('"Mark in the photo" offered (spec 188 §2.1, §12)', () => {
    const offer = (item: Record<string, unknown>, caps: Record<string, unknown> | null) =>
        edit.photoRegionsEditMethods.regionMarkOffer.call({} as never, {
            key: 'm:I0001', origin: 'archive', title: 'Rodina 1931', name: 'rodina-1931.jpg', titled: true, persons: [], viaBatch: [],
            mime: 'image/jpeg', file: { id: 'I0001', name: 'rodina-1931.jpg' }, ...item,
        } as never, caps ? { caps } as never : null);

    it('a research’s photo with material.regions: offered (written through the research)', () => {
        expect(offer({}, { list: true, regions: true, bridgeUp: true })).toEqual({ write: true });
        // The research off: still offered (greyed by the panel with the sentence why).
        expect(offer({}, { list: true, regions: true, bridgeUp: false })).toEqual({ write: true });
    });

    it('an older research (no material.regions): greyed with its sentence', () => {
        expect(offer({}, { list: true })).toEqual({ older: true });
    });

    it('not a picture, a family tree file: not offered', () => {
        expect(offer({ mime: 'application/pdf', file: { id: 'I0001', name: 'list.pdf' } }, { list: true, regions: true })).toBeNull();
        expect(offer({ tree: true }, { list: true, regions: true })).toBeNull();
    });
});
