/**
 * The fan's zoom limit follows its depth (1129): with 8–10 generations the
 * fixed limit 8 left the outer rings bare strips on a phone; the limit now
 * reaches the scale where the outermost ring holds a name, at the phone's
 * larger minimum too. Up to 6 generations it stays 8, the double tap stays 2.5.
 */

import { describe, it, expect } from 'vitest';
import {
    fanNameZoomPpu, fanScreenSizes, fanBaseSize, fitFanSectorLabel, estimateFanMeasure as measure, FAN_ZOOM_FIXED_GENERATIONS,
} from '../fan-labels.js';
import {
    fanZoomMax, fanBasePpu, fanFitView, fanZoomAt, fanViewBox, clampFanView, fanZoomInlineScript, FAN_ZOOM_MAX, FAN_DOUBLE_TAP_ZOOM, FAN_ZOOM_STEP,
} from '../fan-zoom.js';
import { buildFanModel, FanModel, FAN_MAX_GENERATIONS } from '../fan-chart.js';
import { Person, PersonId, StromData } from '../types.js';

/** A complete pedigree (fictional names, one double surname). */
function pedigree(gens: number): StromData {
    const persons: Record<string, Person> = {};
    const names = ['Laroulek', 'Zwirnhaber', 'Oberwaldenburger-Kreuzfeldt', 'Ostružník', 'Kvítek'];
    for (let n = 1; n < 2 ** (gens + 1); n++) {
        const born = 2000 - 27 * Math.floor(Math.log2(n));
        persons[`a${n}`] = {
            id: `a${n}` as PersonId, gender: n === 1 || n % 2 === 0 ? 'male' : 'female',
            firstName: n % 2 === 0 ? 'Bohumil Karel' : 'Anna', lastName: names[n % names.length],
            parentIds: n < 2 ** gens ? [`a${2 * n}`, `a${2 * n + 1}`] as PersonId[] : [],
            partnerships: [], childIds: [],
            birthDate: `${born}-11-22`, deathDate: `${born + 60}-01-25`,
        } as unknown as Person;
    }
    return { persons, partnerships: {} } as unknown as StromData;
}

const PHONE = { W: 390, H: 600 };
const phone = fanScreenSizes(true);

/** The outermost ring's sectors without a name (cut, initials or nothing) at scale `ppu`. */
function bareOuter(model: FanModel, ppu: number): number {
    let bare = 0;
    for (const s of model.sectors.filter(x => x.generation === model.generations && x.person)) {
        const fit = fitFanSectorLabel(s.person!, s, ppu, { base: fanBaseSize(phone, 'anc', s.generation), min: phone.min, yearsDrop: phone.yearsDrop, measure });
        if (!fit || fit.label.level > 6) bare++;
    }
    return bare;
}

describe('fan zoom limit by depth (1129)', () => {
    it('up to 6 generations the limit stays 8 on a phone and on a desktop', () => {
        for (let g = 3; g <= FAN_ZOOM_FIXED_GENERATIONS; g++) {
            for (const shape of ['half', 'full', 'two'] as const) {
                const model = buildFanModel(pedigree(g), 'a1' as PersonId, { generations: g, shape })!;
                for (const min of [phone.min, fanScreenSizes(false).min]) {
                    const ppu = fanNameZoomPpu(model.sectors, min);
                    expect(ppu, `${g} ${shape}`).toBe(0);
                    expect(fanZoomMax(ppu, model.bounds, PHONE.W, PHONE.H)).toBe(FAN_ZOOM_MAX);
                }
            }
        }
    });

    for (const shape of ['half', 'full'] as const) {
        it(`${shape} fan of 8–10 generations on a phone: the limit names every sector of the outermost ring (8 left it bare at 9–10)`, () => {
            for (const g of [8, 9, FAN_MAX_GENERATIONS]) {
                const model = buildFanModel(pedigree(g), 'a1' as PersonId, { generations: g, shape })!;
                const b = model.bounds;
                const ppu0 = fanBasePpu(b, PHONE.W, PHONE.H);
                const namePpu = fanNameZoomPpu(model.sectors, phone.min);
                const zMax = fanZoomMax(namePpu, b, PHONE.W, PHONE.H);
                // Where 8 was short (10 generations in both shapes, 9 in a half fan) the outermost ring had no names at it.
                if (g === 10 || (g === 9 && shape === 'half')) {
                    expect(zMax, `${g} ${shape}`).toBeGreaterThan(FAN_ZOOM_MAX);
                    expect(bareOuter(model, ppu0 * FAN_ZOOM_MAX), `${g} ${shape} at 8`).toBeGreaterThan(0);
                }
                // At the new limit every sector of the outermost ring holds a name.
                expect(bareOuter(model, ppu0 * zMax), `${g} ${shape} at ${zMax.toFixed(1)}`).toBe(0);
            }
        });
    }

    it('the phone limit is further than the desktop one (larger minimum)', () => {
        const model = buildFanModel(pedigree(10), 'a1' as PersonId, { generations: 10, shape: 'half' })!;
        expect(fanNameZoomPpu(model.sectors, phone.min)).toBeGreaterThan(fanNameZoomPpu(model.sectors, fanScreenSizes(false).min));
    });

    it('＋ and the pinch reach the new limit and stop there; the double tap stays 2.5', () => {
        const model = buildFanModel(pedigree(10), 'a1' as PersonId, { generations: 10, shape: 'full' })!;
        const b = model.bounds, { W, H } = PHONE;
        const zMax = fanZoomMax(fanNameZoomPpu(model.sectors, phone.min), b, W, H);
        let v = fanFitView(b);
        for (let i = 0; i < 40; i++) v = fanZoomAt(v, FAN_ZOOM_STEP, W / 2, H / 2, b, W, H, 0.5, zMax);
        expect(v.z).toBeCloseTo(zMax, 9);
        expect(fanViewBox(v, b, W, H, 0.5, zMax).ppu).toBeCloseTo(fanBasePpu(b, W, H) * zMax, 9);
        expect(clampFanView({ z: 1e6, cx: 0, cy: 0 }, b, W, H, 0, zMax).z).toBeCloseTo(zMax, 9);
        // Without the depth's limit the old one holds.
        expect(clampFanView({ z: 1e6, cx: 0, cy: 0 }, b, W, H).z).toBe(FAN_ZOOM_MAX);
        expect(FAN_DOUBLE_TAP_ZOOM).toBe(2.5);
    });

    it('a saved page reads the limit from data-fan-zoom-ppu', () => {
        const src = fanZoomInlineScript();
        expect(src).toContain("getAttribute('data-fan-zoom-ppu')");
        expect(src).not.toMatch(/M\.min\(8,/);
    });
});
