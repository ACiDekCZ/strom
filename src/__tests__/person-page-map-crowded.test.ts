/**
 * A crowded map of places (1102, mapa-obci-shluky 1211): places in one cell of a grid are one mark; a
 * cluster's pill shows its count in digits, the names by importance are in its tooltip and accessible
 * name; a single place keeps its number. No mark covers another and no label covers a mark or a label,
 * at any box width of the mode. Fictional data: the family pages' sample tree with Josef Fíšek moving
 * through made-up hamlets.
 */

import { describe, it, expect } from 'vitest';
import {
    collectRodPlacePoints, planPlacesMap, placesMapHtml, rodPlacePointSize, gridClusters, settleIntoCells,
    clusterHalfWidth, clusterHalfHeight, mapLabelWidthPx, pointSizePx, pointRect, labelRect, pillHalfWidth,
    PX_TO_UNIT, BOX_KMAX, CELL_PX, type MapPlan, type Rect, type CellMark,
} from '../person-page-map.js';
import { getStringsForLang } from '../strings.js';
import { PERSON_PAGE_MAP_CSS } from '../person-page-viz-css.js';
import type { PersonId, PlaceGeo } from '../types.js';
import { crowdedMapFixture, CROWDED_HAMLETS, FAR_VILLAGE } from './helpers/crowded-map-fixture.js';

function crowded() {
    const { data } = crowdedMapFixture();
    const points = collectRodPlacePoints(data, Object.keys(data.persons) as PersonId[]);
    const geo: Record<string, PlaceGeo> = {};
    for (const p of points) { const g = data.places?.[p.placeKey]; if (g) geo[p.placeKey] = g; }
    const count = (key: string) => points.find(p => p.placeKey === key)?.personIds.length ?? 1;
    const size = (key: string) => rodPlacePointSize(count(key));
    return { points, geo, size, weight: count };
}

/** Overlap with less than `gap` between (view units). */
const hit = (a: Rect, b: Rect, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** Per box (k: its width over the narrowest box's) the marks and the labels as the plan places them (view units). */
export function planBoxes(plan: MapPlan, mode: 'd' | 'p', k: number, size: (key: string) => number) {
    const u = PX_TO_UNIT[mode] / k;
    const marks: { name: string; r: Rect }[] = [];
    const labels: { name: string; r: Rect }[] = [];
    for (const c of plan.clusters?.[mode] ?? []) {
        const input = { x: c.x, y: c.y, w: c.lab ? mapLabelWidthPx(c.lab) : 0, hw: clusterHalfWidth(c), hh: clusterHalfHeight(c) };
        marks.push({ name: c.text, r: pointRect(input, u) });
        if (c.lab && c.side !== 'hide') labels.push({ name: c.lab.name, r: labelRect(input, c.side, u) });
    }
    for (const p of plan.places) {
        if (p.x === undefined || p.cl?.[mode] !== undefined) continue;
        const at = p.at?.[mode] ?? { x: p.x, y: p.y! };
        const h = p.rel ? 11 : pointSizePx(p.num, size(p.placeKey)) / 2;
        const lab = p.lab?.[mode];
        const input = { ...at, w: lab ? mapLabelWidthPx(lab) : 0, hw: h, hh: h };
        marks.push({ name: String(p.num), r: pointRect(input, u) });
        const side = p.side?.[mode] ?? 'hide';
        if (lab && side !== 'hide') labels.push({ name: lab.name, r: labelRect(input, side, u) });
    }
    return { marks, labels };
}

describe('a crowded map of places (1102, 1211)', () => {
    it('a cluster\'s pill shows the count in digits; the names by importance in its tooltip, the numbers in its name; a single place keeps its number', () => {
        const { points, geo, size, weight } = crowded();
        const plan = planPlacesMap(points, geo, { kidPlaces: false, lang: 'cs', pointPx: size, weight });
        expect(plan.state).toBe('map');
        for (const mode of ['d', 'p'] as const) {
            const big = plan.clusters![mode].filter(c => c.members.some(m => CROWDED_HAMLETS.includes(m.name)));
            // The hamlets are in more than one cell, but far fewer marks than places.
            expect(big.length).toBeGreaterThanOrEqual(1);
            expect(big.length).toBeLessThan(15);
            expect(big.reduce((t, c) => t + c.members.length, 0)).toBe(46);
            for (const c of big) expect(c.text).toMatch(/^\d+$/);
        }
        const html = placesMapHtml(points, geo, { lang: 'cs', mode: 'file', kidPlaces: false, group: { title: '', size, row: () => '', weight } });
        const pills = [...html.matchAll(/<button type="button" class="pp-map-pt pp-map-cl(?! pp-map-cl--(?:rel|pt))[^"]*"[^>]*>[^<]*<\/button>/g)].map(m => m[0]);
        expect(pills.length).toBeGreaterThanOrEqual(2);
        for (const b of pills) {
            const text = b.match(/>([^<]*)<\/button>/)![1];
            expect(text).toMatch(/^\d+$/);
            const title = b.match(/title="([^"]*)"/)![1];
            expect(title).toMatch(new RegExp(`^${text} míst[ao]?: `));
            expect(b).toMatch(/aria-label="[^"]*\(Místa \d+(–\d+)?(, \d+(–\d+)?)*\)"/);
            expect(b).toMatch(/data-pp-pick-h="[^"]+"/);
            expect(b).toMatch(/data-pp-pick-ev="\d+ míst[ao]? · \d{4}(–\d{4})? · \d+ (osob|osoby|osoba)"/);
        }
        // The far village alone: its number on its point, its full name in the tooltip.
        expect(html).toMatch(new RegExp(`class="pp-map-pt sp-map-sz" style="[^"]*" data-pp-map-place="[^"]*" data-pp-lp="\\d+" title="${FAR_VILLAGE}" aria-label="56 ${FAR_VILLAGE}"><span class="sp-map-n">56</span></button>`));
        // Every label is drawn, the ones the plan leaves out too, by importance.
        expect((html.match(/class="pp-map-lb/g) ?? []).length).toBeGreaterThanOrEqual(pills.length);
        expect(html).toContain('<div class="pp-map-key">');
        expect(html).toContain('class="pp-map-pick"');
    });

    it('no mark covers another, no label covers a mark or a label, for any box width of the mode', () => {
        const { points, geo, size, weight } = crowded();
        const plan = planPlacesMap(points, geo, { kidPlaces: false, lang: 'de', pointPx: size, weight });
        for (const mode of ['d', 'p'] as const) {
            for (const k of [1, 1.2, 1.4, BOX_KMAX[mode]]) {
                const { marks, labels } = planBoxes(plan, mode, k, size);
                const tag = `${mode} k=${k.toFixed(2)}`;
                for (let i = 0; i < marks.length; i++) {
                    for (let j = i + 1; j < marks.length; j++) expect(hit(marks[i].r, marks[j].r), `${tag} mark ${marks[i].name} × ${marks[j].name}`).toBe(false);
                }
                for (let i = 0; i < labels.length; i++) {
                    for (const m of marks) expect(hit(labels[i].r, m.r), `${tag} label ${labels[i].name} × ${m.name}`).toBe(false);
                    for (let j = i + 1; j < labels.length; j++) expect(hit(labels[i].r, labels[j].r), `${tag} ${labels[i].name} × ${labels[j].name}`).toBe(false);
                }
            }
            // The hamlets' cluster has a name on desktop; the phone names at least the most important cluster it can.
            if (mode === 'd') expect(plan.clusters!.d.some(c => c.side !== 'hide' && c.members.some(m => CROWDED_HAMLETS.includes(m.name)))).toBe(true);
            else expect(plan.clusters!.p.some(c => c.side !== 'hide')).toBe(true);
        }
    });

    it('gridClusters: places in one cell are one group, neighbouring cells never join', () => {
        const p = (x: number, y: number) => ({ x, y });
        const a = p(1, 1), b = p(47, 47), c = p(49, 1), d = p(200, 200);
        const g = gridClusters([a, b, c, d], 48);
        expect(g.map(x => x.members)).toEqual([[a, b], [c], [d]]);
        expect(g.map(x => [x.cx, x.cy])).toEqual([[0, 0], [1, 0], [4, 4]]);
    });

    it('settleIntoCells: touching marks move inside their cells, apart at the narrowest box and wider', () => {
        const cell = CELL_PX.d * PX_TO_UNIT.d, u = PX_TO_UNIT.d;
        // Two pills either side of a cell border, almost on it: they would touch.
        const pill = pillHalfWidth('12');
        const m: CellMark[] = [
            { x: cell - 1, y: 10, hw: pill, hh: 12.5, cx: 0, cy: 0 },
            { x: cell + 1, y: 10, hw: pill, hh: 12.5, cx: 1, cy: 0 },
            { x: 5 * cell, y: 5 * cell, hw: 11, hh: 11, cx: 5, cy: 5 },
        ];
        const far = { ...m[2] };
        settleIntoCells(m, cell, u);
        expect(m[0].x).toBeLessThan(cell);
        expect(m[1].x).toBeGreaterThan(cell);
        expect(m[2]).toEqual(far);
        for (const k of [1, BOX_KMAX.d]) {
            const r = (x: CellMark) => pointRect({ x: x.x, y: x.y, w: 0, hw: x.hw, hh: x.hh }, u / k);
            expect(hit(r(m[0]), r(m[1])), `k=${k}`).toBe(false);
        }
    });

    it('the count and the names in four languages; the pill centres its digits and never clips them', () => {
        const want = {
            cs: ['5 míst: Lhota, Ves a dalších 2', 'a okolí'], en: ['5 places: Lhota, Ves and 2 more', 'area'],
            de: ['5 Orte: Lhota, Ves und 2 weitere', 'und Umgebung'], pl: ['5 miejsc: Lhota, Ves i 2 innych', 'i okolice'],
        };
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const M = getStringsForLang(lang).personPage.map;
            expect([M.clusterTitle(M.clusterCount(5), ['Lhota', 'Ves'], 2), M.areaMore], lang).toEqual(want[lang]);
            expect(M.keyItem('<b>Lhota</b>', 3, '1–3')).toBe('<b>Lhota</b> (3): 1–3');
        }
        const rule = PERSON_PAGE_MAP_CSS.match(/\n\.pp-map-cl \{[^}]*\}/)![0];
        // A selected pill keeps the box's hiding (a phone's pill never shows on a computer when selected).
        expect(PERSON_PAGE_MAP_CSS.match(/\n\.pp-map-cl\.is-sel \{[^}]*\}/)![0]).not.toContain('display');
        for (const decl of ['display: inline-flex', 'align-items: center', 'justify-content: center', 'box-sizing: border-box', 'height: 22px', 'min-width: 36px', 'box-shadow: 0 0 0 1.5px var(--primary)']) {
            expect(rule).toContain(decl);
        }
        expect(PERSON_PAGE_MAP_CSS).toContain('.pp-map-pt--n3 { width: 28px;');
        expect(PERSON_PAGE_MAP_CSS).toContain('.pp-map-lb.is-off { display: none; }');
        expect(PERSON_PAGE_MAP_CSS).toContain('.lb-p-b { transform: translate(calc(-1 * var(--hw)), calc(var(--hh) + 2px)); }');
        expect(pointSizePx(7)).toBe(22);
        expect(pointSizePx(121)).toBe(28);
        expect(pointSizePx(121, 40)).toBe(40);
    });
});
