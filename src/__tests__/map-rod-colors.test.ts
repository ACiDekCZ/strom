/**
 * The ancestors' path on the map coloured by every family line (spec 166 C34):
 * the fan's slots for the path's lines, the legend's rows, routes kept apart
 * by line, the lines' and points' colours, the variables of both themes.
 */
import { describe, it, expect } from 'vitest';
import { buildPathModel, pathSegments, pathPoints } from '../map-lines.js';
import {
    MAP_ROD_NONE, mapRodCss, mapRodHex, mapRodLineStyle, mapRodOf, mapRodPointFill, mapRodPointHas, mapRodVar, mapRods,
} from '../map-rod-colors.js';
import { buildLineages, rodOf } from '../lineage.js';
import { fanRodSlotColor, fanRodSlots } from '../fan-colors.js';
import { placeKey } from '../places.js';
import type { Person, PersonId, PlaceGeo, StromData } from '../types.js';

type G = 'male' | 'female';

function born(id: string, gender: G, lastName: string, parents: string[], year: number, place = `Misto ${id}`): Person {
    return {
        id: id as PersonId, firstName: id, lastName, gender, isPlaceholder: false,
        parentIds: parents as PersonId[], childIds: [], partnerships: [], birthDate: String(year), birthPlace: place,
    };
}

/**
 * Target t Vrbovec ← f Vrbovec, m Lískovcová; grandparents ff Vrbovec, fm
 * Kapradinová, mf Lískovec, mm Blatouchová; great-grandparents fff Vrbovec
 * and ffm Přesličková (both born in Mechovice), fmf Kapradina, mff Lískovec.
 */
function family(): StromData {
    const persons = [
        born('t', 'male', 'Vrbovec', ['f', 'm'], 1958),
        born('f', 'male', 'Vrbovec', ['ff', 'fm'], 1925),
        born('m', 'female', 'Lískovcová', ['mf', 'mm'], 1930),
        born('ff', 'male', 'Vrbovec', ['fff', 'ffm'], 1890),
        born('fm', 'female', 'Kapradinová', ['fmf'], 1895),
        born('mf', 'male', 'Lískovec', ['mff'], 1898),
        born('mm', 'female', 'Blatouchová', [], 1900),
        born('fff', 'male', 'Vrbovec', [], 1860, 'Mechovice'),
        born('ffm', 'female', 'Přesličková', [], 1862, 'Mechovice'),
        born('fmf', 'male', 'Kapradina', [], 1866),
        born('mff', 'male', 'Lískovec', [], 1870),
    ];
    for (const p of persons) for (const pid of p.parentIds) persons.find(x => x.id === pid)!.childIds.push(p.id);
    const places: Record<string, PlaceGeo> = {};
    persons.forEach((p, i) => { places[placeKey(p.birthPlace!)] ??= { lat: 49 + (i % 5) * 0.2, lon: 14 + i * 0.15 }; });
    return { persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'], partnerships: {}, places };
}

const id = (s: string) => s as PersonId;

describe('the family lines of a path', () => {
    const data = family();
    const index = buildLineages(data);
    const model = buildPathModel(data, id('t'));
    const rods = mapRods(model, index);

    it('gives the chosen person\'s own line the centre\'s slot and every line of the path a slot', () => {
        const own = rodOf(index, id('t'))!;
        expect(own).toBeTruthy();
        expect(rods.slotOf.get(own)).toBe('PS0');
        const row = rods.rows.find(r => r.id === own)!;
        expect(row.focus).toBe(true);
        // ff and fff: the trunk's father is not counted.
        expect(row.count).toBe(2);
        // Five lines: Vrbovec, Lískovec, Kapradina (two each), Přesličková and Blatouchová (one each).
        expect(rods.rows.map(r => r.count)).toEqual([2, 2, 2, 1, 1]);
        expect(new Set(rods.rows.map(r => r.slot)).size).toBe(5);
        // The father's side greens and blues (P), the mother's pinks (M).
        expect(rods.slotOf.get(rodOf(index, id('fmf'))!)?.[0]).toBe('P');
        expect(rods.slotOf.get(rodOf(index, id('mff'))!)?.[0]).toBe('M');
    });

    it('orders the rows by the ancestors on the map, the largest line first', () => {
        const counts = rods.rows.map(r => r.count);
        expect([...counts].sort((a, b) => b - a)).toEqual(counts);
        expect(rods.rows[0].focus).toBe(true);
        expect(rods.rows.every(r => r.label.length > 0)).toBe(true);
    });

    it('keeps the routes of two lines apart where the quarters merge them', () => {
        // fff and ffm were born in one place: one route to ff in quarter colours, two by family line.
        const toFf = (segs: ReturnType<typeof pathSegments>['segs']) => segs.filter(s => s.parentIds.includes(id('fff')) || s.parentIds.includes(id('ffm')));
        const plain = toFf(pathSegments(model, 1958, 'quarter').segs);
        expect(plain).toHaveLength(1);
        const grouped = toFf(pathSegments(model, 1958, 'quarter', undefined, undefined, l => mapRodOf(rods, l.parentId)).segs);
        expect(grouped).toHaveLength(2);
        const fffLine = grouped.find(s => s.parentIds.includes(id('fff')))!;
        expect(fffLine.group).toBe(rodOf(index, id('fff')));
    });

    it('draws a line in its family line\'s colour, solid; the trunk stays the trunk; a highlighted line fades the others', () => {
        const segs = pathSegments(model, 1958, 'quarter', undefined, undefined, l => mapRodOf(rods, l.parentId)).segs;
        const fffLine = segs.find(s => s.parentIds.includes(id('fff')))!;
        const st = mapRodLineStyle(fffLine, rods, null);
        expect(st.stroke).toBe('var(--map-rod-PS0)');
        expect(st.dash).toBeNull();
        const trunk = segs.find(s => s.cls === 'trunk')!;
        expect(mapRodLineStyle(trunk, rods, null).stroke).toBe('var(--text)');
        // At the end at rest (spec 145 T19 R3): full opacity.
        expect(mapRodLineStyle({ ...fffLine, age: 40 }, rods, null, false).opacity).toBe(1);
        expect(mapRodLineStyle({ ...fffLine, age: 40 }, rods, null).opacity).toBeLessThan(1);
        const other = segs.find(s => s.cls !== 'trunk' && s.group !== fffLine.group)!;
        const focus = fffLine.group as NonNullable<typeof rods.rows[0]['id']>;
        expect(mapRodLineStyle(other, rods, focus).opacity).toBeLessThan(mapRodLineStyle(other, rods, null).opacity);
        expect(mapRodLineStyle(fffLine, rods, focus).opacity).toBe(mapRodLineStyle(fffLine, rods, null).opacity);
    });

    it('fills a point with its lines\' colours, split where two lines meet', () => {
        const points = pathPoints(model, 1958, 'quarter');
        const mechovice = points.find(p => p.personIds.includes(id('fff')))!;
        const fill = mapRodPointFill(rods, mechovice.ancestors);
        expect(fill).toMatch(/^conic-gradient\(/);
        expect(fill).toContain('var(--map-rod-PS0)');
        expect(mapRodPointHas(rods, mechovice.ancestors, rodOf(index, id('fff'))!)).toBe(true);
        const father = points.find(p => p.personIds.includes(id('f')))!;
        expect(mapRodPointFill(rods, father.ancestors)).toBe('var(--text)');
    });
});

describe('the colours of the family lines on the map', () => {
    it('take the fan slot\'s hue: darker than the fan\'s sector in the light theme, lighter in the dark one', () => {
        const lum = (hex: string) => {
            const n = parseInt(hex.slice(1), 16);
            return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
        };
        for (const slot of ['PS0', 'PS1', 'MS0', 'DS0', 'PT0'] as const) {
            expect(lum(mapRodHex(slot, 'light'))).toBeLessThan(lum(fanRodSlotColor(slot, 'light')));
            expect(lum(mapRodHex(slot, 'dark'))).toBeGreaterThan(lum(fanRodSlotColor(slot, 'dark')));
        }
    });

    it('are page variables of every slot in both themes, the grey for a line without a family line', () => {
        const css = mapRodCss();
        for (const slot of fanRodSlots()) {
            expect(css).toContain(`--map-rod-${slot}:${mapRodHex(slot, 'light')};`);
            expect(css).toContain(`--map-rod-${slot}:${mapRodHex(slot, 'dark')};`);
        }
        expect(css).toContain(`--map-rod-none:${MAP_ROD_NONE.light};`);
        expect(css).toMatch(/\[data-theme="dark"\]\{/);
        expect(mapRodVar(null)).toBe('var(--map-rod-none)');
        expect(mapRodVar('MS2')).toBe('var(--map-rod-MS2)');
    });
});
