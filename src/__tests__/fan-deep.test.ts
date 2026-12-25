/**
 * The fan without a cap of ten generations (1225): "All" goes to the furthest
 * known ancestor, the rings past the tenth keep the geometry whole, and a loop
 * in the data ends.
 */

import { describe, it, expect } from 'vitest';
import { ancestorRingRadii, buildFanModel, buildFanPosterSvg, buildFanSvg, fanKnownGenerations, fanPosterGeometry, FAN_MAX_GENERATIONS, RING_W } from '../fan-chart.js';
import { estimateFanMeasure as measure, fanBaseSize, fanFormat, fanNameZoomPpu, fanScreenSizes, fitFanSectorLabel } from '../fan-labels.js';
import { fanFillLook, fanLineColor } from '../fan-colors.js';
import type { Person, PersonId, StromData } from '../types.js';

const id = (s: string) => s as PersonId;

/** One line of ancestors `gens` deep: the father's father… (or the mothers), each with both parents known. */
function line(gens: number, mothers = false): StromData {
    const persons: Record<string, Person> = {};
    const add = (key: string, g: number, female: boolean, parents: string[]) => {
        persons[key] = {
            id: id(key), firstName: female ? 'Ottilie' : 'Bohumil', lastName: `Arvenka${g}`, gender: female ? 'female' : 'male',
            isPlaceholder: false, partnerships: [], parentIds: parents.map(id), childIds: [], birthDate: String(2000 - 27 * g),
        } as unknown as Person;
    };
    for (let g = 0; g <= gens; g++) {
        const parents = g < gens ? [`f${g + 1}`, `m${g + 1}`] : [];
        add(`f${g}`, g, false, mothers && g ? [] : parents);
        if (g) add(`m${g}`, g, true, mothers ? parents : []);
    }
    return { persons, partnerships: {} } as unknown as StromData;
}

const opts = { esc: (s: string) => s, editable: true, addParentLabel: '+' };

describe('the fan past ten generations (1225)', () => {
    it('the first ten rings are as they were, each further one is as wide as the tenth', () => {
        let r = ancestorRingRadii(1)[0];
        for (let g = 1; g <= FAN_MAX_GENERATIONS; g++) {
            const [r1, r2] = ancestorRingRadii(g);
            expect(r1).toBe(r);
            expect(r2 - r1).toBe(RING_W[g - 1] ?? 48);
            r = r2;
        }
    });

    for (const gens of [11, 15, 25, 40]) {
        for (const shape of ['half', 'full', 'two'] as const) {
            it(`${gens} generations, ${shape}: whole numbers, no two sectors over each other, every ancestor drawn`, () => {
                for (const mothers of [false, true]) {
                    const data = line(gens, mothers);
                    expect(fanKnownGenerations(data, id('f0'))).toBe(gens);
                    const model = buildFanModel(data, id('f0'), { generations: gens, shape })!;
                    expect(model.maxKnownGen).toBe(gens);
                    expect(model.sectors.filter(s => s.person)).toHaveLength(2 * gens);
                    const rings = new Map<number, Array<[number, number]>>();
                    for (const s of model.sectors) {
                        for (const v of [s.r1, s.r2, s.lo, s.hi, s.ahnentafel]) expect(Number.isFinite(v)).toBe(true);
                        expect(s.hi).toBeGreaterThan(s.lo);
                        expect(Math.floor(Math.log2(s.ahnentafel))).toBe(s.generation);
                        rings.set(s.generation, [...(rings.get(s.generation) ?? []), [s.lo, s.hi]]);
                    }
                    for (const spans of rings.values()) {
                        spans.sort((a, b) => a[0] - b[0]);
                        for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBeGreaterThanOrEqual(spans[i - 1][1] - 1e-9);
                    }
                    for (const colorMode of ['gender', 'line', 'rod'] as const) {
                        for (const style of ['color', 'pastel', 'antique', 'mono'] as const) {
                            for (const theme of ['light', 'dark'] as const) {
                                expect(buildFanSvg(model, { ...opts, colorMode, style, theme, embedStyles: true })).not.toMatch(/NaN|Infinity|undefined/);
                            }
                        }
                    }
                }
            });
        }
    }

    it('the four grandparent lines keep their colour beyond thirty generations', () => {
        for (const mothers of [false, true]) {
            const model = buildFanModel(line(40, mothers), id('f0'), { generations: 40, shape: 'half' })!;
            for (const s of model.sectors.filter(x => x.generation >= 2 && x.person)) {
                const side = s.generation === 2 ? s.ahnentafel - 4 : mothers ? 3 : 0;
                expect(fanFillLook({ kind: 'anc', person: s.person, generation: s.generation, ahnentafel: s.ahnentafel }, 'line', 'light').fill, s.key)
                    .toBe(fanLineColor(side, s.generation, 'light'));
            }
        }
    });

    it('a person who is their own ancestor ends the fan', () => {
        const data = line(3);
        data.persons[id('f3')].parentIds = [id('f0'), id('f1')];
        expect(fanKnownGenerations(data, id('f0'))).toBe(3);
        const model = buildFanModel(data, id('f0'), { generations: FAN_MAX_GENERATIONS, shape: 'half' })!;
        expect(model.sectors.filter(s => s.repeatOf != null)).toHaveLength(2);
        expect(model.sectors.length).toBeLessThan(20);
    });

    it('a stand-in for an unknown parent is no known generation', () => {
        const data = line(5);
        data.persons[id('f5')].isPlaceholder = true;
        data.persons[id('m5')].isPlaceholder = true;
        expect(fanKnownGenerations(data, id('f0'))).toBe(4);
        expect(fanKnownGenerations(data, id('nobody'))).toBe(0);
    });

    it('the zoom limit names the outermost ring of 11–15 generations', () => {
        const sizes = fanScreenSizes(true);
        for (const gens of [11, 13, 15]) {
            const model = buildFanModel(line(gens), id('f0'), { generations: gens, shape: 'half' })!;
            const ppu = fanNameZoomPpu(model.sectors, sizes.min);
            for (const s of model.sectors.filter(x => x.generation === gens && x.person)) {
                const fit = fitFanSectorLabel(s.person!, s, ppu, { base: fanBaseSize(sizes, 'anc', gens), min: sizes.min, yearsDrop: sizes.yearsDrop, measure });
                expect(fit?.label.level ?? 99, `${gens}: ${s.key}`).toBeLessThanOrEqual(6);
            }
        }
    });

    it('the numbers of the drawing are two decimals up to 10 px per unit and finer beyond', () => {
        expect(fanFormat(0.5)(1.23456)).toBe('1.23');
        expect(fanFormat(10)(1.23456)).toBe('1.23');
        expect(fanFormat(168)(1.23456789)).toBe('1.2346');
    });

    it('a poster of 15 generations stays on its page', () => {
        const model = buildFanModel(line(15), id('f0'), { generations: 15, shape: 'full' })!;
        const geo = fanPosterGeometry(model, {});
        const svg = buildFanPosterSvg(model, { ...opts, editable: false }, {});
        expect(svg).not.toMatch(/NaN|Infinity/);
        const [w, h] = /<svg[^>]*width="([\d.]+)"[^>]*height="([\d.]+)"/.exec(svg)!.slice(1).map(Number);
        expect(w).toBeGreaterThan(2 * model.R);
        expect(h).toBeGreaterThan(2 * model.R);
        expect(geo.width).toBeCloseTo(w, 0);
    });
});
