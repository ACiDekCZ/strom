/**
 * Frames on a photo (spec 188 §0, §1.7, §6, §12): the pure math of src/photo-regions.ts and the
 * research's frames read from `GET /material`.
 */

import { describe, it, expect } from 'vitest';
import {
    applyRegionEdit, canPortraitFrom, clampRegion, materialRegions, placeLabels, PORTRAIT_MIN_HEAD_PX, regionAt, regionEditBetween,
    regionNumbers, regionOrder, regionPortraitCrop, regionsFromResearch, regionsToResearch, rotateRegions, sameRegionPortrait,
    sanitizePhotoRegions, shortName, type RegionRefs, type RegionRefsBack,
} from '../photo-regions.js';
import { fitView, type ZoomBox } from '../image-zoom.js';
import { parseMaterialFile, type MaterialRegion } from '../materials.js';
import { portraitRect } from '../photo.js';
import type { Attachment, PersonId, PhotoRegion } from '../types.js';

const pid = (s: string) => s as PersonId;

function region(id: string, x: number, y: number, w: number, h: number, over: Partial<PhotoRegion> = {}): PhotoRegion {
    return { id, x, y, w, h, kind: 'person', by: 'user', state: 'confirmed', ...over };
}

// "Rodina před domem čp. 16, Bělokamen, 1931": 13 people in two rows (2 not named) before one house, 3000 × 2000 px.
const NAMES: Record<string, { firstName: string; lastName: string }> = {
    p1: { firstName: 'Jan', lastName: 'Prouzal' },
    p2: { firstName: 'Bohumila', lastName: 'Kvitelková-Prouzalová' },
    p3: { firstName: 'Bohumil', lastName: 'Prouzal' },
    p5: { firstName: 'Marie', lastName: 'Kvitelková' },
    p6: { firstName: 'Václav', lastName: 'Prouzal' },
    p7: { firstName: 'Jan', lastName: 'Kvitelka' },
    p8: { firstName: 'Marie', lastName: 'Prouzalová' },
    p9: { firstName: 'Bohumil', lastName: 'Kvitelka' },
    p11: { firstName: 'Václav', lastName: 'Kvitelka' },
    p12: { firstName: 'Bohumila', lastName: 'Prouzalová' },
    p13: { firstName: 'Jan', lastName: 'Prouzal' },
};
const BACK = ['p1', 'p2', 'p3', 'u4', 'p5', 'p6', 'p7'];
const FRONT = ['p8', 'p9', 'u10', 'p11', 'p12', 'p13'];
const FAMILY: PhotoRegion[] = [
    region('rhouse', 0.02, 0.02, 0.96, 0.9, { kind: 'house', houseId: 'h16' }),
    ...FRONT.map((p, i) => region(`r${p}`, 0.12 + i * 0.12, 0.46 + (i % 2) * 0.01, 0.06, 0.1, p.startsWith('p') ? { personId: pid(p) } : {})),
    ...BACK.map((p, i) => region(`r${p}`, 0.12 + i * 0.11, 0.25 + (i % 3) * 0.005, 0.06, 0.1, p.startsWith('p') ? { personId: pid(p) } : {})),
];
const NW = 3000, NH = 2000;

const nameOf = (r: PhotoRegion) => {
    if (r.kind === 'house') return { full: 'Bělokamen čp. 16', short: 'čp. 16' };
    const p = r.personId ? NAMES[r.personId] : undefined;
    if (!p) return { full: '?', short: '?' };
    return { full: `${p.firstName} ${p.lastName}`, short: shortName(p) };
};
const measure = (text: string) => text.length * 7 + 16;

function labels(vw: number, vh: number, zoom = 1) {
    const box: ZoomBox = { nw: NW, nh: NH, vw, vh };
    const fit = fitView(box);
    const scale = fit.scale * zoom;
    // Zoomed about the centre of the back row.
    const cx = 0.45 * NW, cy = 0.3 * NH;
    const view = zoom === 1 ? fit : { scale, x: vw / 2 - cx * scale, y: vh / 2 - cy * scale };
    return placeLabels({ regions: FAMILY, view, box, measure, name: nameOf });
}

describe('regionAt (§1.3)', () => {
    it('a person before a house: the person', () => {
        expect(regionAt(FAMILY, 0.15, 0.3)?.id).toBe('rp1');
    });
    it('the house where no person stands', () => {
        expect(regionAt(FAMILY, 0.05, 0.85)?.id).toBe('rhouse');
    });
    it('two nested frames: the smaller', () => {
        const list = [region('rbig', 0.1, 0.1, 0.5, 0.5), region('rsmall', 0.2, 0.2, 0.1, 0.1)];
        expect(regionAt(list, 0.25, 0.25)?.id).toBe('rsmall');
        expect(regionAt(list, 0.5, 0.5)?.id).toBe('rbig');
        expect(regionAt(list, 0.9, 0.9)).toBeNull();
    });
});

describe('regionOrder (§1.4)', () => {
    it('two rows from the top, each from the left, the house last', () => {
        const order = regionOrder(FAMILY).map(r => r.id);
        expect(order).toEqual([...BACK.map(p => `r${p}`), ...FRONT.map(p => `r${p}`), 'rhouse']);
    });
    it('the numbers follow the order (confirmed frames only)', () => {
        const list = [...FAMILY, region('rprop', 0.9, 0.9, 0.05, 0.05, { by: 'agent', state: 'proposal' })];
        const n = regionNumbers(list);
        expect(n.get('rp1')).toBe(1);
        expect(n.get('rp8')).toBe(8);
        expect(n.get('rhouse')).toBe(14);
        expect(n.has('rprop')).toBe(false);
    });
});

describe('placeLabels (§1.4)', () => {
    it('desktop at 100 %: names, some of them shortened', () => {
        const out = labels(1100, 800);
        expect(out.level).toBe('names');
        expect(out.labels.length).toBe(14);
        expect(out.labels.some(l => l.short)).toBe(true);
        expect(out.labels.some(l => !l.short)).toBe(true);
        const p2 = out.labels.find(l => l.id === 'rp2')!;
        expect(p2.short).toBe(true);
        expect(p2.text).toBe('Bohumila K.');
    });
    it('at 200 % more labels are whole', () => {
        const whole = (o: ReturnType<typeof labels>) => o.labels.filter(l => !l.short).length;
        const at100 = labels(1100, 800);
        const at200 = labels(1100, 800, 2);
        expect(at200.level).toBe('names');
        expect(whole(at200)).toBeGreaterThan(whole(at100));
    });
    it('a phone at 390: numbers for the whole photo', () => {
        const out = labels(390, 600);
        expect(out.level).toBe('num');
        expect(out.labels.every(l => typeof l.num === 'number' && l.text === String(l.num))).toBe(true);
        expect(out.labels.find(l => l.id === 'rp1')?.num).toBe(1);
    });
    it('a label at the edge is moved inside the stage, 6 px from it', () => {
        const box: ZoomBox = { nw: 1000, nh: 1000, vw: 400, vh: 400 };
        const view = { scale: 0.4, x: 0, y: 0 };
        const out = placeLabels({
            regions: [region('redge', 0, 0.3, 0.05, 0.1, { personId: pid('p2') }), region('rright', 0.95, 0.3, 0.05, 0.1, { personId: pid('p5') })],
            view, box, measure, name: nameOf,
        });
        const left = out.labels.find(l => l.id === 'redge')!;
        const right = out.labels.find(l => l.id === 'rright')!;
        expect(left.x).toBe(6);
        expect(right.x + measure(right.text)).toBeCloseTo(400 - 6);
    });
    it('under the frame; above it at the bottom of the photo; a tall house inside at its top', () => {
        const box: ZoomBox = { nw: 1000, nh: 1000, vw: 500, vh: 500 };
        const view = { scale: 0.5, x: 0, y: 0 };
        const out = placeLabels({
            regions: [
                region('rtop', 0.1, 0.1, 0.1, 0.1, { personId: pid('p1') }),
                region('rlow', 0.6, 0.88, 0.1, 0.1, { personId: pid('p3') }),
                region('rh', 0.3, 0.05, 0.3, 0.6, { kind: 'house', houseId: 'h16' }),
            ],
            view, box, measure, name: nameOf,
        });
        expect(out.labels.find(l => l.id === 'rtop')!.y).toBe(100 + 4);
        expect(out.labels.find(l => l.id === 'rlow')!.y).toBe(440 - 4 - 20);
        expect(out.labels.find(l => l.id === 'rh')!.y).toBe(25 + 4);
    });
    it('a label under the viewer’s zoom bar goes below it (a house’s inside its frame), else beside it (S1, 844 × 390)', () => {
        const box: ZoomBox = { nw: 1000, nh: 1000, vw: 500, vh: 500 };
        const view = { scale: 0.5, x: 0, y: 0 };
        const bar = { left: 300, top: 12, right: 490, bottom: 64 };
        const out = placeLabels({
            regions: [region('rh', 0.5, 0.02, 0.48, 0.6, { kind: 'house', houseId: 'h16' }), region('rtop', 0.1, 0.1, 0.1, 0.1, { personId: pid('p1') })],
            view, box, measure, name: nameOf, avoid: [bar],
        });
        const house = out.labels.find(l => l.id === 'rh')!;
        expect(house.y).toBe(64 + 4);
        expect(house.y).toBeLessThan(0.62 * 500);
        // A label clear of the bar stays where it was.
        expect(out.labels.find(l => l.id === 'rtop')!.y).toBe(100 + 4);
        // No room under the bar: beside it.
        const low = placeLabels({
            regions: [region('rh', 0.5, 0.02, 0.48, 0.6, { kind: 'house', houseId: 'h16' })],
            view, box, measure, name: nameOf, avoid: [{ left: 300, top: 0, right: 490, bottom: 490 }],
        }).labels[0];
        expect(low.x + measure(low.text)).toBeLessThanOrEqual(300 - 4);
    });
    it('a proposal without a suggestion has no label; with one it has', () => {
        const box: ZoomBox = { nw: 1000, nh: 1000, vw: 1000, vh: 1000 };
        const out = placeLabels({
            regions: [
                region('rp', 0.1, 0.1, 0.1, 0.1, { by: 'agent', state: 'proposal' }),
                region('rs', 0.6, 0.1, 0.1, 0.1, { by: 'agent', state: 'proposal', suggestPersonId: pid('p1') }),
            ],
            view: { scale: 1, x: 0, y: 0 }, box, measure,
            name: r => (r.suggestPersonId ? { full: 'Možná: Jan Prouzal?', short: 'Možná: Jan P.?' } : { full: '', short: '' }),
        });
        expect(out.labels.map(l => l.id)).toEqual(['rs']);
    });
    it('frames off the screen get no label', () => {
        const box: ZoomBox = { nw: 1000, nh: 1000, vw: 200, vh: 200 };
        const out = placeLabels({
            regions: [region('rin', 0.05, 0.05, 0.05, 0.05, { personId: pid('p1') }), region('rout', 0.8, 0.8, 0.05, 0.05, { personId: pid('p3') })],
            view: { scale: 1, x: 0, y: 0 }, box, measure, name: nameOf,
        });
        expect(out.labels.map(l => l.id)).toEqual(['rin']);
    });
});

describe('shortName', () => {
    it('the given name and the first letter of the first part of the surname', () => {
        expect(shortName({ firstName: 'Bohumila', lastName: 'Kvitelková-Prouzalová' })).toBe('Bohumila K.');
        expect(shortName({ firstName: 'Jan', lastName: 'Prouzal' })).toBe('Jan P.');
        expect(shortName({ firstName: 'Jan Bohumil', lastName: 'Prouzal' })).toBe('Jan P.');
        expect(shortName({ firstName: 'Jan', lastName: 'Chalupa' })).toBe('Jan Ch.');
        expect(shortName({ firstName: 'Marie', lastName: '' })).toBe('Marie');
        expect(shortName({ firstName: '', lastName: 'Prouzal' })).toBe('Prouzal');
    });
});

describe('regionPortraitCrop and canPortraitFrom (§6)', () => {
    const head = region('rh', 0.4, 0.3, 0.06, 0.1, { personId: pid('p1'), part: 'head' });
    it('a square of 1.6 × the frame, its centre moved down by 0.15 of its height', () => {
        const crop = regionPortraitCrop(head, NW, NH);
        const r = portraitRect(crop, NW, NH);
        const side = 1.6 * Math.max(0.06 * NW, 0.1 * NH);
        expect(r.side).toBeCloseTo(side, 1);
        expect(crop.region.w * NW).toBeCloseTo(crop.region.h * NH, 1);
        expect(r.cx).toBeCloseTo((0.4 + 0.03) * NW, 1);
        expect(r.cy).toBeCloseTo((0.3 + 0.05) * NH + 0.15 * 0.1 * NH, 1);
    });
    it('at the photo\'s edge the centre stays on the photo', () => {
        const crop = regionPortraitCrop(region('re', 0.97, 0.95, 0.03, 0.05, { personId: pid('p1') }), NW, NH);
        const r = portraitRect(crop, NW, NH);
        expect(r.cx).toBeGreaterThanOrEqual(0);
        expect(r.cx).toBeLessThanOrEqual(NW);
        expect(r.cy).toBeLessThanOrEqual(NH);
    });
    it('only a confirmed, sure person\'s head of at least 80 px', () => {
        expect(canPortraitFrom(head, NW, NH)).toBe(true);
        expect(canPortraitFrom({ ...head, state: 'proposal', by: 'agent', personId: undefined }, NW, NH)).toBe(false);
        expect(canPortraitFrom({ ...head, confidence: 'low' }, NW, NH)).toBe(false);
        expect(canPortraitFrom({ ...head, kind: 'house', personId: undefined, houseId: 'h16' }, NW, NH)).toBe(false);
        expect(canPortraitFrom({ ...head, personId: undefined }, NW, NH)).toBe(false);
        expect(canPortraitFrom({ ...head, part: 'figure' }, NW, NH)).toBe(false);
        expect(canPortraitFrom({ ...head, h: (PORTRAIT_MIN_HEAD_PX - 1) / NH }, NW, NH)).toBe(false);
        expect(canPortraitFrom({ ...head, h: PORTRAIT_MIN_HEAD_PX / NH }, NW, NH)).toBe(true);
    });
    it('a portrait already cut from the frame is told', () => {
        const crop = regionPortraitCrop(head, NW, NH);
        expect(sameRegionPortrait(crop, head, NW, NH)).toBe(true);
        expect(sameRegionPortrait({ ...crop, quarterTurns: 1 }, head, NW, NH)).toBe(false);
        expect(sameRegionPortrait(regionPortraitCrop({ ...head, x: 0.6 }, NW, NH), head, NW, NH)).toBe(false);
        expect(sameRegionPortrait(undefined, head, NW, NH)).toBe(false);
    });
});

describe('rotateRegions (§12)', () => {
    const r = region('ra', 0.1, 0.2, 0.3, 0.4);
    it('a quarter turn clockwise', () => {
        expect(rotateRegions([r], 1)[0]).toMatchObject({ x: 0.4, y: 0.1, w: 0.4, h: 0.3, stale: true });
    });
    it('a half turn', () => {
        expect(rotateRegions([r], 2)[0]).toMatchObject({ x: 0.6, y: 0.4, w: 0.3, h: 0.4, stale: true });
    });
    it('three quarter turns (one back)', () => {
        expect(rotateRegions([r], 3)[0]).toMatchObject({ x: 0.2, y: 0.6, w: 0.4, h: 0.3, stale: true });
        expect(rotateRegions([r], -1)[0]).toMatchObject({ x: 0.2, y: 0.6, w: 0.4, h: 0.3 });
    });
    it('four turns are none; turns add up', () => {
        expect(rotateRegions([r], 4)[0]).toEqual(r);
        const twice = rotateRegions(rotateRegions([r], 1), 1)[0];
        expect(twice).toMatchObject({ x: 0.6, y: 0.4, w: 0.3, h: 0.4 });
        const back = rotateRegions(rotateRegions([r], 1), 3)[0];
        expect(back).toMatchObject({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
    });
});

describe('clampRegion', () => {
    it('keeps a frame inside the image and its other fields', () => {
        expect(clampRegion(region('rx', 0.9, -0.1, 0.3, 0.2))).toMatchObject({ id: 'rx', x: 0.7, y: 0, w: 0.3, h: 0.2 });
        expect(clampRegion({ x: 0.5, y: 0.5, w: 0, h: 2 }, 0.002)).toEqual({ x: 0.5, y: 0, w: 0.002, h: 1 });
    });
});

describe('sanitizePhotoRegions', () => {
    it('keeps valid frames, the fields of their kind and state, each id once', () => {
        const out = sanitizePhotoRegions([
            { id: 'r1', x: 0.1, y: 0.1, w: 0.1, h: 0.1, kind: 'person', by: 'user', state: 'confirmed', personId: 'p1', houseId: 'h', confidence: 'low', part: 'head' },
            { id: 'r1', x: 0.1, y: 0.1, w: 0.1, h: 0.1, kind: 'person', by: 'user', state: 'confirmed' },
            { id: 'r2', x: 0.1, y: 0.1, w: 0.1, h: 0.1, kind: 'house', by: 'agent', state: 'proposal', personId: 'p1', suggestHouseId: 'h16', part: 'head', confidence: 'low' },
            { id: 'r3', x: 0.1, y: 0.1, w: 0.1, h: 0.1, kind: 'person', by: 'user', state: 'proposal' },
            { id: 'bad', x: 0.1, y: 0.1, w: 0.1, h: 0.1, kind: 'person', by: 'user', state: 'confirmed' },
            { id: 'r4', x: 0.1, y: 0.1, w: 0, h: 0.1, kind: 'person', by: 'user', state: 'confirmed' },
            { id: 'r5', x: 0.95, y: 0.1, w: 0.1, h: 0.1, kind: 'person', by: 'user', state: 'confirmed', stale: true },
            'r6',
        ]);
        expect(out).toEqual([
            { id: 'r1', x: 0.1, y: 0.1, w: 0.1, h: 0.1, kind: 'person', by: 'user', state: 'confirmed', personId: 'p1', part: 'head' },
            { id: 'r2', x: 0.1, y: 0.1, w: 0.1, h: 0.1, kind: 'house', by: 'agent', state: 'proposal', confidence: 'low', suggestHouseId: 'h16' },
            { id: 'r5', x: 0.9, y: 0.1, w: 0.1, h: 0.1, kind: 'person', by: 'user', state: 'confirmed', stale: true },
        ]);
        expect(sanitizePhotoRegions('x')).toEqual([]);
    });
    it('at most 200 frames', () => {
        const many = Array.from({ length: 250 }, (_, i) => ({ id: `r${i}`, x: 0, y: 0, w: 0.1, h: 0.1, kind: 'person', by: 'user', state: 'confirmed' }));
        expect(sanitizePhotoRegions(many)).toHaveLength(200);
    });
});

// ==================== THE RESEARCH'S FRAMES ====================

const SHA = 'a'.repeat(64);
const refs: RegionRefs = {
    person: ref => ({ P0001: pid('p1'), P0002: pid('p2') } as Record<string, PersonId>)[ref] ?? null,
    house: ref => (ref === 'A0016' ? 'h16' : null),
};
const back: RegionRefsBack = {
    person: id => ({ p1: 'P0001', p2: 'P0002' } as Record<string, string>)[id] ?? null,
    house: id => (id === 'h16' ? 'A0016' : null),
};

const researchRegions: MaterialRegion[] = [
    { id: 'r1', x: 0.1, y: 0.1, w: 0.1, h: 0.15, kind: 'person', by: 'user', state: 'confirmed', personId: 'P0001' },
    { id: 'r2', x: 0.4, y: 0.1, w: 0.1, h: 0.15, kind: 'person', by: 'user', state: 'confirmed', personId: 'P0099' },
    { id: 'r3', x: 0.0, y: 0.0, w: 1, h: 0.9, kind: 'house', by: 'user', state: 'confirmed', houseId: 'A0016' },
    { id: 'ra1', x: 0.6, y: 0.1, w: 0.1, h: 0.15, kind: 'person', by: 'agent', state: 'proposal', confidence: 'high', suggestPersonId: 'P0002' },
    { id: 'ra2', x: 0.7, y: 0.1, w: 0.1, h: 0.15, kind: 'person', by: 'agent', state: 'proposal', confidence: 'low', suggestPersonId: 'P0077' },
];

describe('the research\'s frames in GET /material', () => {
    it('are read with their version and the last task of finding', () => {
        const file = parseMaterialFile({
            id: 'I0007', sha: SHA, name: 'rodina.jpg', mime: 'image/jpeg', persons: ['P0001'],
            regions: [...researchRegions, { id: 'rbad', x: 0, y: 0, w: 0.1, h: 0.1, kind: 'person', by: 'user', state: 'confirmed', personId: 'X1' }],
            regionsVersion: '0123456789ab',
            regionsFind: { task: 'T0042', state: 'queued', ahead: 3, at: '2026-12-16T10:00:00Z' },
        })!;
        expect(file.regions).toHaveLength(6);
        expect(file.regions![5]).not.toHaveProperty('personId');
        expect(file.regionsVersion).toBe('0123456789ab');
        expect(file.regionsFind).toEqual({ task: 'T0042', state: 'queued', ahead: 3, at: '2026-12-16T10:00:00Z' });
    });
    it('a file without frames has none of the fields', () => {
        const file = parseMaterialFile({ id: 'I0007', sha: SHA, name: 'a.jpg', persons: [], regions: [], regionsVersion: 'zz', regionsFind: { task: 'X', state: 'queued', at: 'now' } })!;
        expect(file).not.toHaveProperty('regions');
        expect(file).not.toHaveProperty('regionsVersion');
        expect(file).not.toHaveProperty('regionsFind');
    });
});

describe('regionsFromResearch / regionsToResearch', () => {
    it('people and houses by the tree\'s ids; the unknown keep the research\'s id', () => {
        const out = regionsFromResearch(researchRegions, refs);
        expect(out[0].personId).toBe('p1');
        expect(out[1]).not.toHaveProperty('personId');
        expect(out[1].ref).toBe('P0099');
        expect(out[2].houseId).toBe('h16');
        expect(out[3].suggestPersonId).toBe('p2');
        expect(out[4]).not.toHaveProperty('suggestPersonId');
    });
    it('there and back is the same list', () => {
        const there = regionsFromResearch(researchRegions, refs);
        expect(regionsToResearch(there, back, researchRegions)).toEqual(researchRegions);
    });
    it('a proposal confirmed with a person goes back by P…; a person the research does not know: null', () => {
        const there = regionsFromResearch(researchRegions, refs);
        const confirmed = there.map(r => (r.id === 'ra1' ? { id: r.id, x: r.x, y: r.y, w: r.w, h: r.h, kind: r.kind, by: r.by, state: 'confirmed' as const, personId: pid('p2') } : r));
        const sent = regionsToResearch(confirmed, back, researchRegions)!;
        expect(sent.find(r => r.id === 'ra1')).toEqual({ id: 'ra1', x: 0.6, y: 0.1, w: 0.1, h: 0.15, kind: 'person', by: 'agent', state: 'confirmed', personId: 'P0002' });
        const unknown = [...there, region('rnew', 0.2, 0.5, 0.1, 0.1, { personId: pid('p-not-sent') })];
        expect(regionsToResearch(unknown, back, researchRegions)).toBeNull();
    });
});

describe('materialRegions', () => {
    const att = (regions?: PhotoRegion[]) => ({ id: 'a1', name: 'a.jpg', mimeType: 'image/jpeg', dataUrl: '', sizeBytes: 1, places: [], ...(regions ? { regions } : {}) }) as Attachment;
    const file = (regions?: MaterialRegion[]) => ({ id: 'I0007', sha: SHA, name: 'a.jpg', persons: [], ...(regions ? { regions } : {}) });
    const treeOwn = [region('rt1', 0.1, 0.1, 0.1, 0.1, { personId: pid('p1') })];

    it('a file of the tree alone: the tree\'s frames', () => {
        expect(materialRegions({ attachment: att(treeOwn) }, { research: true, refs })).toEqual(treeOwn);
        expect(materialRegions({ attachment: att() }, { research: true, refs })).toEqual([]);
    });
    it('a file the research has: the research\'s frames, not the tree\'s', () => {
        const out = materialRegions({ attachment: att(treeOwn), file: file(researchRegions) }, { research: true, refs });
        expect(out.map(r => r.id)).toEqual(['r1', 'r2', 'r3', 'ra1', 'ra2']);
    });
    it('a research without material.regions: the tree\'s', () => {
        expect(materialRegions({ attachment: att(treeOwn), file: file(researchRegions) }, { research: false, refs })).toEqual(treeOwn);
    });
    it('the research has none, the tree has some: the tree\'s are taken over, with the research\'s proposals', () => {
        expect(materialRegions({ attachment: att(treeOwn), file: file() }, { research: true, refs })).toEqual(treeOwn);
        const proposals = researchRegions.filter(r => r.state === 'proposal');
        expect(materialRegions({ attachment: att(treeOwn), file: file(proposals) }, { research: true, refs }).map(r => r.id)).toEqual(['rt1', 'ra1', 'ra2']);
    });
    it('a proposal over a confirmed frame of the same person is not shown', () => {
        const list: MaterialRegion[] = [
            { id: 'r1', x: 0.1, y: 0.1, w: 0.1, h: 0.15, kind: 'person', by: 'user', state: 'confirmed', personId: 'P0002' },
            { id: 'ra1', x: 0.11, y: 0.11, w: 0.1, h: 0.15, kind: 'person', by: 'agent', state: 'proposal', suggestPersonId: 'P0002' },
            { id: 'ra2', x: 0.5, y: 0.11, w: 0.1, h: 0.15, kind: 'person', by: 'agent', state: 'proposal', suggestPersonId: 'P0002' },
        ];
        expect(materialRegions({ file: file(list) }, { research: true, refs }).map(r => r.id)).toEqual(['r1', 'ra2']);
    });
});

describe('one edit applied again (409 material.regions-changed)', () => {
    const before = [region('r1', 0.1, 0.1, 0.1, 0.1), region('r2', 0.3, 0.1, 0.1, 0.1)];
    it('an added frame is added to the changed list', () => {
        const edit = regionEditBetween(before, [...before, region('r3', 0.5, 0.5, 0.1, 0.1)]);
        expect(edit).toEqual({ put: [region('r3', 0.5, 0.5, 0.1, 0.1)], remove: [] });
        const theirs = [...before, region('ra', 0.7, 0.1, 0.1, 0.1, { by: 'agent', state: 'proposal' })];
        expect(applyRegionEdit(theirs, edit).map(r => r.id)).toEqual(['r1', 'r2', 'ra', 'r3']);
    });
    it('a changed frame replaces its own in place; a removed one goes', () => {
        const changed = [region('r1', 0.1, 0.1, 0.1, 0.1, { personId: pid('p1') })];
        const edit = regionEditBetween(before, changed);
        expect(edit.put.map(r => r.id)).toEqual(['r1']);
        expect(edit.remove).toEqual(['r2']);
        const theirs = [region('ra', 0.7, 0.1, 0.1, 0.1, { by: 'agent', state: 'proposal' }), ...before];
        expect(applyRegionEdit(theirs, edit)).toEqual([theirs[0], changed[0]]);
    });
    it('"Done" of stale frames clears it on all, also on frames added meanwhile', () => {
        const stale = before.map(r => ({ ...r, stale: true as const }));
        const edit = regionEditBetween(stale, before);
        expect(edit).toEqual({ put: [], remove: [], clearStale: true });
        const theirs = [...stale, region('r9', 0.8, 0.8, 0.1, 0.1, { stale: true })];
        expect(applyRegionEdit(theirs, edit).some(r => r.stale)).toBe(false);
    });
});
