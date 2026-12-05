/**
 * Timeline chart SVG builder: the on-screen 'screen' output (CSS classes +
 * foreignObject labels) and the self-contained 'poster' output (embedded light
 * colours, plain-text labels, shared footer, full time range and every row).
 */

import { describe, it, expect } from 'vitest';
import { computeTimelineModel } from '../timeline.js';
import { buildTimelineSvg, buildTimelinePosterSvg, timelinePosterGeometry, timelinePinnedIds, timelineRowAria } from '../timeline-chart.js';
import { StromData, PersonId, PartnershipId, Person, Partnership, Gender, LifeEvent } from '../types.js';

interface POpts {
    birthDate?: string; deathDate?: string; events?: LifeEvent[]; partnerships?: string[]; isPlaceholder?: boolean;
}
function person(id: string, first: string, gender: Gender, o: POpts = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: 'X', gender, isPlaceholder: o.isPlaceholder ?? false,
        parentIds: [], childIds: [], partnerships: (o.partnerships ?? []) as PartnershipId[],
        ...(o.birthDate ? { birthDate: o.birthDate } : {}),
        ...(o.deathDate ? { deathDate: o.deathDate } : {}),
        ...(o.events ? { events: o.events } : {}),
    };
}
function data(persons: Person[], partnerships: Partnership[] = []): StromData {
    return {
        persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'],
        partnerships: Object.fromEntries(partnerships.map(u => [u.id, u])) as StromData['partnerships'],
    };
}
const ids = (d: StromData) => Object.keys(d.persons);
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const TODAY = 2026;

const fam = () => data([
    person('a', 'Old', 'male', { birthDate: '1883', deathDate: '1947' }),
    person('b', 'Young', 'female', { birthDate: '1902', deathDate: '1975' }),
    person('c', 'Alive', 'male', { birthDate: '1990' }),
]);

describe('buildTimelineSvg (screen mode)', () => {
    it('renders a life-bar per row with the person id and CSS classes', () => {
        const d = fam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const svg = buildTimelineSvg(model, { esc, width: 800, rowH: 30, labelW: 160, mode: 'screen' });
        expect(svg.startsWith('<svg class="timeline-svg"')).toBe(true);
        expect(svg).toContain('data-person-id="a"');
        expect(svg).toContain('data-person-id="b"');
        expect(svg).toContain('data-person-id="c"');
        // Bar rectangles carry the on-screen class; the name uses foreignObject.
        expect(svg).toContain('class="tl-bar-rect"');
        expect(svg).toContain('<foreignObject');
        expect(svg).toContain('class="tl-name"');
        // Screen mode relies on the page stylesheet — no embedded <style>.
        expect(svg).not.toContain('<style>');
    });

    it('no focus stroke on screen (spec 128 §6: the chip and the pinned row instead); dims non-matching search rows', () => {
        const d = fam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const svg = buildTimelineSvg(model, {
            esc, width: 800, rowH: 30, labelW: 160, mode: 'screen',
            focusId: 'b' as PersonId, highlightIds: new Set(['c']),
        });
        expect(svg).toContain('class="timeline-bar search-dim" data-person-id="b"');
        expect(svg).not.toContain('focused');
        expect(svg).toContain('class="timeline-bar search-hit" data-person-id="c"');
    });

    it('draws the open row taller with its chart, the pinned copy on top, the rows below shifted (spec 128 §1, §6)', () => {
        const d = fam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const base = { esc, width: 800, rowH: 30, labelW: 160, mode: 'screen' as const };
        const plain = buildTimelineSvg(model, base);
        const svg = buildTimelineSvg(model, {
            ...base, openRow: { personId: 'a', height: 130, chartHtml: '<div class="pp-chart">C</div>', meta: '64 years · 3 events' },
            pinnedIds: ['b'],
        });
        expect(svg).toContain('class="timeline-bar is-open" data-person-id="a"');
        expect(svg).toContain('class="tl-chart-fo"');
        expect(svg).toContain('<span class="tl-open-meta">64 years · 3 events</span>');
        expect(svg).toContain('class="timeline-bar is-pinned" data-person-id="b"');
        // The pinned copy and the row itself: b twice; the svg 30 (pin) + 100 (open) px taller.
        expect(svg.match(/data-person-id="b"/g)).toHaveLength(2);
        const h = (s: string): number => Number(/height="(\d+)"/.exec(s)![1]);
        expect(h(svg) - h(plain)).toBe(130);
        // The line's own target and the dots' chronology keys.
        expect(svg).toContain('class="tl-bar-hit"');
        // The poster keeps neither.
        const poster = buildTimelineSvg(model, { ...base, mode: 'poster', openRow: { personId: 'a', height: 130, chartHtml: 'C', meta: 'm' }, pinnedIds: ['b'] });
        expect(poster).not.toContain('is-open');
        expect(poster).not.toContain('is-pinned');
        expect(poster).not.toContain('tl-bar-hit');
    });

    it('fills life-bars from the supplied gender tokens (theme-following on screen)', () => {
        const d = fam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const svg = buildTimelineSvg(model, {
            esc, width: 800, rowH: 30, labelW: 160, mode: 'screen',
            maleColor: 'var(--male)', femaleColor: 'var(--female)',
        });
        expect(svg).toContain('fill="var(--male)"');
        expect(svg).toContain('fill="var(--female)"');
        // The fade gradients reuse the same tokens…
        expect(svg).toContain('stop-color="var(--male)"');
        // …and the retired pastel hexes are gone entirely.
        expect(svg).not.toContain('#8fb8de');
        expect(svg).not.toContain('#e8a0bf');
    });
});

describe('buildTimelinePosterSvg', () => {
    it('wraps a self-contained poster with a white background and no CSS vars', () => {
        const d = fam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const svg = buildTimelinePosterSvg(model, { esc }, {});
        expect(svg.startsWith('<svg')).toBe(true);
        expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
        expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
        expect(svg).toContain('font-family=');
        expect(svg).toContain('fill="#ffffff"');            // white canvas
        expect(svg).toMatch(/<svg class="timeline-svg"[^>]*width="/); // nested viewport
        expect(svg).not.toContain('var(--');                // fully self-contained
    });

    it('embeds explicit light-theme colours and draws names as plain text', () => {
        const d = fam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const svg = buildTimelinePosterSvg(model, { esc }, {});
        expect(svg).toContain('<style>');
        expect(svg).toContain('.tl-grid{stroke:#e2e2e2');
        expect(svg).toContain('.tl-name-txt{fill:#222');
        // Poster labels are <text>, never <foreignObject> (canvas-safe PNG).
        expect(svg).not.toContain('<foreignObject');
        expect(svg).toContain('class="tl-name-txt"');
    });

    it('rasterises life-bars with the resolved gender hexes (no var, no old pastels)', () => {
        const d = fam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const svg = buildTimelinePosterSvg(model, {
            esc, maleColor: '#5b7f9e', femaleColor: '#a1706e',
        }, {});
        expect(svg).toContain('fill="#5b7f9e"');
        expect(svg).toContain('stop-color="#a1706e"');
        expect(svg).not.toContain('var(--');
        expect(svg).not.toContain('#8fb8de');
        expect(svg).not.toContain('#e8a0bf');
    });

    it('draws every row and the full time range (not the screen viewport)', () => {
        const d = fam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const svg = buildTimelinePosterSvg(model, { esc }, {});
        // All three people appear.
        for (const id of ['a', 'b', 'c']) expect(svg).toContain(`data-person-id="${id}"`);
        // Axis ticks span the whole decade-rounded range (1880 … 2030).
        expect(svg).toContain('>1880<');
        expect(svg).toContain('>2020<');
    });

    it('draws the shared footer (tree name · view label · date)', () => {
        const d = fam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const svg = buildTimelinePosterSvg(model, { esc }, {
            treeName: 'My Family', viewLabel: "Timeline — Old X's view", dateLabel: '1. 1. 2026',
        });
        expect(svg).toContain('My Family');
        expect(svg).toContain("Timeline — Old X's view");
        expect(svg).toContain('1. 1. 2026');
    });

    it('gives the nested timeline exactly one width/height (valid XML for <img>)', () => {
        // Regression: the poster embeds buildTimelineSvg (which already emits
        // width/height) as a nested <svg>. Re-adding width/height duplicated the
        // attributes → fatal XML error → the SVG never decoded as an <img>, so
        // every tiled print sheet and the PNG rasterised blank.
        const d = fam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const svg = buildTimelinePosterSvg(model, { esc }, { treeName: 'F' });
        const nested = svg.match(/<svg class="timeline-svg"[^>]*>/);
        expect(nested).not.toBeNull();
        const tag = nested![0];
        expect((tag.match(/\bwidth=/g) ?? []).length).toBe(1);
        expect((tag.match(/\bheight=/g) ?? []).length).toBe(1);
        // And the nested viewport equals the geometry's inner size (1:1 mapping).
        const g = timelinePosterGeometry(model, { treeName: 'T' });
        expect(tag).toContain(`width="${g.innerW}"`);
        expect(tag).toContain(`height="${g.innerH}"`);
        expect(tag).toContain(`x="`);
        expect(tag).toContain(`y="`);
    });

    it('applies the caller-escaped, privacy-style names it is given', () => {
        // The poster names come straight from the model rows — feeding a
        // reduced-name person yields a reduced name, and no full name leaks.
        const d = data([person('p', 'A.', 'female', { birthDate: '1990' })]);
        const model = computeTimelineModel(d, ids(d), TODAY);
        const svg = buildTimelinePosterSvg(model, { esc }, {});
        expect(svg).toContain('A.');
    });
});

describe('timelinePosterGeometry (tile skipping)', () => {
    it('reports a wide-and-short poster larger than the bare timeline', () => {
        const d = fam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const noFooter = timelinePosterGeometry(model, {});
        const withFooter = timelinePosterGeometry(model, { treeName: 'T' });
        expect(withFooter.height).toBeGreaterThan(noFooter.height);
        expect(withFooter.width).toBe(noFooter.width);
        expect(withFooter.width).toBeGreaterThan(withFooter.innerH); // wide and short
    });

    it('keeps the dense row band and the footer, skips far padding corners', () => {
        const d = fam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const g = timelinePosterGeometry(model, { treeName: 'T' });
        // A tile over the middle of the row band has content.
        expect(g.hasContent(g.width / 2 - 20, g.height / 2 - 20, 40, 40)).toBe(true);
        // The footer strip at the bottom-left is content.
        expect(g.hasContent(20, g.height - 10, 30, 8)).toBe(true);
        // The extreme top-right padding corner (outside the band) is empty.
        expect(g.hasContent(g.width - 10, 2, 8, 8)).toBe(false);
    });
});

describe('the zoomed axis (spec 128 §7)', () => {
    const zoomFam = () => data([
        person('a', 'Old', 'male', {
            birthDate: '1850', deathDate: '1930',
            events: [
                { id: 'e1', type: 'residence', date: '1890' },
                { id: 'e2', type: 'occupation', date: '1891' },
                { id: 'e3', type: 'military', date: '1892' },
                { id: 'e4', type: 'census', date: '1900' },
            ] as LifeEvent[],
        }),
        person('b', 'Young', 'female', { birthDate: '1895', deathDate: '1975' }),
    ]);
    const base = { esc, width: 1000, rowH: 30, labelW: 160, mode: 'screen' as const, measureEvent: (t: string) => t.length * 6 };

    it('the whole axis has no clip; a view clips the plot, cuts the lines it leaves and labels the years it shows', () => {
        const d = zoomFam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const whole = buildTimelineSvg(model, base);
        expect(whole).not.toContain('clipPath');
        expect(whole).not.toContain('tl-cut');
        const svg = buildTimelineSvg(model, { ...base, view: { minYear: 1880, maxYear: 1910 } });
        expect(svg).toContain('<clipPath id="tl-clip"');
        expect(svg).toContain('clip-path="url(#tl-clip)"');
        // Old's line runs on both sides of 1880–1910: a chevron each side; Young's starts inside (one, right).
        const rowA = svg.slice(svg.indexOf('data-person-id="a"'), svg.indexOf('data-person-id="b"'));
        expect((rowA.match(/class="tl-cut"/g) ?? []).length).toBe(2);
        // ~28 px per year: the labels every 2 or 5 years, years outside the view not labelled.
        const ticks = [...svg.matchAll(/class="tl-tick">(\d+)</g)].map(m => Number(m[1]));
        expect(ticks.length).toBeGreaterThan(3);
        expect(Math.min(...ticks)).toBeGreaterThanOrEqual(1880);
        expect(Math.max(...ticks)).toBeLessThanOrEqual(1910);
        expect(ticks.some(y => y % 10 !== 0)).toBe(true);
    });

    it('event labels: none at the dots level, none overlapping each other or a dot at full', () => {
        const d = zoomFam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const dots = buildTimelineSvg(model, { ...base, view: { minYear: 1880, maxYear: 1910 }, detail: 'dots' });
        expect(dots).not.toContain('tl-dot-lbl');
        const full = buildTimelineSvg(model, { ...base, view: { minYear: 1885, maxYear: 1905 } });
        const labels = [...full.matchAll(/<text class="tl-dot-lbl" x="([\d.]+)" y="[\d.]+" aria-hidden="true">([^<]+)</g)]
            .map(m => ({ x1: Number(m[1]), x2: Number(m[1]) + m[2].length * 6 }))
            .sort((p, q) => p.x1 - q.x1);
        expect(labels.length).toBeGreaterThan(0);
        for (let i = 1; i < labels.length; i++) expect(labels[i].x1).toBeGreaterThanOrEqual(labels[i - 1].x2);
        const plotX1 = 1000 - 16;
        for (const l of labels) { expect(l.x1).toBeGreaterThanOrEqual(160); expect(l.x2).toBeLessThanOrEqual(plotX1); }
    });

    it('the whole axis at its own scale: the same drawing as without a view', () => {
        const d = zoomFam();
        const model = computeTimelineModel(d, ids(d), TODAY);
        expect(buildTimelineSvg(model, { ...base, view: null })).toBe(buildTimelineSvg(model, base));
    });
});

import { buildTimelineOverlaySvg } from '../timeline-chart.js';

describe('the line of time (spec 128 §8)', () => {
    const row = (startYear: number, endYear: number, o: { living?: boolean; endKnown?: boolean; approx?: boolean } = {}) => ({
        personId: `p${startYear}`, name: 'X', gender: 'male' as Gender, startYear, endYear,
        isLiving: o.living ?? false, endKnown: o.endKnown ?? true, events: [], ...(o.approx ? { birthApprox: true as const } : {}),
    });
    const base = {
        esc, width: 1000, height: 400, labelW: 160, rowH: 30, rowsTop: 40, view: { minYear: 1800, maxYear: 2000 },
        about: (n: number) => `about ${n}`, unpinLabel: (y: number) => `Clear ${y}`, showYearLabel: (y: number) => `Show ${y}`,
    };
    const rows = [
        { row: row(1820, 1850), top: 0 },                       // dead before 1866
        { row: row(1840, 1900), top: 30 },                      // 26 in 1866
        { row: row(1845, 1910, { approx: true }), top: 60 },    // about 21
        { row: row(1870, 1950), top: 90 },                      // not born yet
        { row: row(1830, 1880, { endKnown: false }), top: 120 }, // unknown end: nothing after it
    ];

    it('nothing without a pointer or a pin', () => {
        expect(buildTimelineOverlaySvg({ ...base, rows, cursor: null, pins: [] })).toEqual({ over: '', under: '' });
    });

    it('the pointer: a dashed line with its year, the ages at it (†, about, nothing before the birth)', () => {
        const { over, under } = buildTimelineOverlaySvg({ ...base, rows, cursor: 1866, pins: [] });
        expect(under).toBe('');
        expect(over).toContain('class="tl-cursor"');
        expect(over).toMatch(/class="tl-cursor-tag">.*>1866</);
        const ages = [...over.matchAll(/<text class="(tl-age[^"]*)" x="[\d.]+" y="([\d.]+)">([^<]+)</g)].map(m => [m[1], Number(m[2]), m[3]]);
        expect(ages).toEqual([
            ['tl-age tl-age--dead', 59, '†'],
            ['tl-age', 89, '26'],
            ['tl-age', 119, 'about 21'],
            ['tl-age', 179, '36'],
        ]);
    });

    it('two pinned years: two lines with the year and ×, the band between them under the rows; a third year off the view at the edge', () => {
        const { over, under } = buildTimelineOverlaySvg({ ...base, rows, cursor: null, pins: [1866, 1880] });
        expect((over.match(/class="tl-pin"/g) ?? []).length).toBe(2);
        expect(over).toContain('<g class="tl-pin-tag" data-pin="1866"><title>Clear 1866</title>');
        expect(over).toContain('class="tl-pin-x"');
        expect(under).toContain('class="tl-span"');
        // Both lines carry their ages.
        expect(over).toContain('>26<');
        expect(over).toContain('>40<');
        const zoomed = buildTimelineOverlaySvg({ ...base, view: { minYear: 1870, maxYear: 1900 }, rows, cursor: null, pins: [1866, 1880] });
        expect(zoomed.over).toContain('<g class="tl-pin-off" data-pin-off="1866"><title>Show 1866</title>');
        expect(zoomed.over).toContain('‹ 1866');
        expect((zoomed.over.match(/class="tl-pin"/g) ?? []).length).toBe(1);
    });
});

describe('a slice of the years (spec 128 §9)', () => {
    it('the drag on the ruler: the band over the axis\' height under the rows, its years on the ruler', () => {
        const base = {
            esc, width: 1000, height: 400, labelW: 160, rowH: 30, rowsTop: 40, view: { minYear: 1800, maxYear: 2000 },
            about: (n: number) => `about ${n}`, unpinLabel: (y: number) => `Clear ${y}`, showYearLabel: (y: number) => `Show ${y}`,
            rows: [], cursor: null, pins: [],
        };
        // Dragged from right to left: the same band.
        const { over, under } = buildTimelineOverlaySvg({ ...base, drag: { from: 1900, to: 1850 } });
        const band = under.match(/<rect class="tl-drag" x="([\d.]+)" y="0" width="([\d.]+)" height="400"\/>/);
        expect(band).not.toBeNull();
        // The plot: 160 … 984 (16 px right padding), 200 years.
        expect(Number(band![1])).toBeCloseTo(160 + 0.25 * 824, 0);
        expect(Number(band![2])).toBeCloseTo(0.25 * 824, 0);
        expect(over).toMatch(/<g class="tl-drag-tag"><rect [^>]*y="2"[^>]*\/><text [^>]*>1850–1900<\/text><\/g>/);
        expect(buildTimelineOverlaySvg({ ...base, drag: null })).toEqual({ over: '', under: '' });
    });

    it('the poster of the slice: the axis of its years, every row, the lines clipped with a chevron where they go on', () => {
        const d = fam();
        const whole = computeTimelineModel(d, ids(d), TODAY);
        const model = computeTimelineModel(d, ids(d), TODAY, { axis: { minYear: 1900, maxYear: 1950 } });
        expect(model.axis).toEqual({ minYear: 1900, maxYear: 1950 });
        expect(model.rows.map(r => r.personId)).toEqual(whole.rows.map(r => r.personId));
        const svg = buildTimelinePosterSvg(model, { esc, slice: true }, {});
        const ticks = [...svg.matchAll(/class="tl-tick">(\d+)</g)].map(m => Number(m[1]));
        expect(ticks.length).toBeGreaterThan(0);
        expect(Math.min(...ticks)).toBeGreaterThanOrEqual(1900);
        expect(Math.max(...ticks)).toBeLessThanOrEqual(1950);
        // The rows all there, the lines clipped at the plot.
        expect((svg.match(/class="timeline-bar/g) ?? []).length).toBe(3);
        expect(svg).toContain('<clipPath id="tl-clip">');
        expect(svg).toContain('clip-path="url(#tl-clip)"');
        // Old (1883–1947) goes on to the left, Young (1902–1975) to the right: a chevron each; Alive (1990) not in the years.
        expect((svg.match(/class="tl-cut"/g) ?? []).length).toBe(2);
        expect(svg).toContain('.tl-cut{fill:none');
        // The poster is as wide as the slice's years ask (600 px of plot at least), not the whole axis.
        expect(timelinePosterGeometry(model, {}).width).toBeLessThan(timelinePosterGeometry(whole, {}).width);
        // Without the slice: no clip, no chevron.
        const full = buildTimelinePosterSvg(whole, { esc }, {});
        expect(full).not.toContain('tl-clip');
        expect(full).not.toContain('class="tl-cut"');
    });
});

describe('two pinned years close together (spec 128 §8)', () => {
    it('their tags stand side by side, not over each other; the lines stay at their years', () => {
        const base = {
            esc, width: 390, height: 400, labelW: 96, rowH: 28, rowsTop: 40, view: { minYear: 1780, maxYear: 2030 },
            about: (n: number) => `about ${n}`, unpinLabel: (y: number) => `Clear ${y}`, showYearLabel: (y: number) => `Show ${y}`,
            rows: [], cursor: null,
        };
        const { over } = buildTimelineOverlaySvg({ ...base, pins: [1880, 1920] });
        const tags = [...over.matchAll(/<g class="tl-pin-tag" data-pin="\d+"><title>[^<]*<\/title><rect x="([\d.]+)"/g)].map(m => Number(m[1]));
        expect(tags.length).toBe(2);
        expect(tags[1] - tags[0]).toBeGreaterThanOrEqual(50);
        const lines = [...over.matchAll(/<line class="tl-pin" x1="([\d.]+)"/g)].map(m => Number(m[1]));
        const xOf = (y: number) => 96 + ((y - 1780) / 250) * (390 - 96 - 16);
        expect(lines[0]).toBeCloseTo(xOf(1880), 0);
        expect(lines[1]).toBeCloseTo(xOf(1920), 0);
    });
});

describe('the hover card, the keyboard and the pinned layer (spec 128 §5, §6, §10)', () => {
    const withEvents = () => data([
        person('a', 'Old', 'male', { birthDate: '1883', deathDate: '1947', events: [{ id: 'e1', type: 'census', date: '1900' }, { id: 'e2', type: 'residence', date: '1921' }] }),
        person('b', 'Young', 'female', { birthDate: '1902', deathDate: '1975' }),
        person('c', 'Alive', 'male', { birthDate: '1990' }),
    ]);
    const base = { esc, width: 800, rowH: 30, labelW: 160 };
    const rowTag = (svg: string, id: string): string => {
        const m = new RegExp(`<g class="timeline-bar[^"]*" data-person-id="${id}"[^>]*>`).exec(svg);
        return m ? m[0] : '';
    };

    it('no system <title> on screen (the hover card says it); the poster keeps its dots\' titles', () => {
        const d = withEvents();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const screen = buildTimelineSvg(model, { ...base, mode: 'screen' });
        expect(screen).toContain('class="tl-dot"');
        expect(screen).not.toMatch(/<title>/);
        // The name has no title attribute either.
        expect(screen).not.toMatch(/class="tl-name"[^>]*title=/);
        // A dot carries the point it opens in the chronology.
        expect(screen).toMatch(/class="tl-dot" data-ev="1900" data-ev-type="census"/);
        const poster = buildTimelineSvg(model, { ...base, mode: 'poster' });
        expect(poster).toMatch(/<circle [^>]*class="tl-dot"><title>[^<]*\(1900\)<\/title><\/circle>/);
        expect(poster).not.toContain('data-ev=');
    });

    it('every row a button with its label; one tab stop (the first, or kbdId); the open row expanded with aria-controls', () => {
        const d = withEvents();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const svg = buildTimelineSvg(model, { ...base, mode: 'screen' });
        const first = model.rows[0];
        for (const r of model.rows) {
            const tag = rowTag(svg, r.personId);
            expect(tag).toContain('role="button"');
            expect(tag).toContain(`aria-label="${esc(timelineRowAria(r))}"`);
            expect(tag).toContain('aria-expanded="false"');
            expect(tag).toContain(`tabindex="${r === first ? '0' : '-1'}"`);
        }
        expect(svg.match(/<g class="timeline-bar[^>]*tabindex="0"/g)).toHaveLength(1);
        const moved = buildTimelineSvg(model, {
            ...base, mode: 'screen', kbdId: 'b', detailPanelId: 'tl-detail',
            openRow: { personId: 'b', height: 130, chartHtml: 'C', meta: 'm' },
        });
        expect(rowTag(moved, 'b')).toContain('tabindex="0"');
        expect(rowTag(moved, 'b')).toContain('aria-expanded="true" aria-controls="tl-detail"');
        for (const r of model.rows.filter(rr => rr.personId !== 'b')) expect(rowTag(moved, r.personId)).toContain('tabindex="-1"');
        // The label says the name, the life, the age and the events.
        const a = model.rows.find(r => r.personId === 'a')!;
        expect(timelineRowAria(a)).toMatch(/^Old X, 1883–1947, .*64.*, .*2/);
    });

    it('a focus ring per row on screen; none in the poster, none and no stop on the pinned copy', () => {
        const d = withEvents();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const screen = buildTimelineSvg(model, { ...base, mode: 'screen', pinnedIds: ['b'] });
        expect(screen.match(/class="tl-kbd-ring"/g)).toHaveLength(model.rows.length);
        const pinned = /<g class="timeline-bar[^"]*is-pinned[^"]*"[^>]*>/.exec(screen)![0];
        expect(pinned).not.toContain('role=');
        expect(pinned).not.toContain('tabindex');
        const poster = buildTimelineSvg(model, { ...base, mode: 'poster' });
        expect(poster).not.toContain('tl-kbd-ring');
        expect(poster).not.toContain('role="button"');
        expect(poster).not.toContain('tabindex');
    });

    it('the sticky layer: the ruler and the pinned copy, hidden and unheard until scrolled; none without the option or in the poster', () => {
        const d = withEvents();
        const model = computeTimelineModel(d, ids(d), TODAY);
        const svg = buildTimelineSvg(model, { ...base, mode: 'screen', pinnedIds: ['c'], sticky: true });
        const layer = /<g class="tl-sticky" visibility="hidden" aria-hidden="true">([\s\S]*?)<rect class="tl-sticky-line"/.exec(svg);
        expect(layer).not.toBeNull();
        expect(layer![1]).toContain('class="tl-tick"');
        expect(layer![1]).toContain('data-person-id="c"');
        expect(layer![1]).not.toContain('tabindex');
        // c three times: the row, the pinned copy on top, the copy in the layer.
        expect(svg.match(/data-person-id="c"/g)).toHaveLength(3);
        expect(buildTimelineSvg(model, { ...base, mode: 'screen', pinnedIds: ['c'] })).not.toContain('tl-sticky');
        expect(buildTimelineSvg(model, { ...base, mode: 'poster', pinnedIds: ['c'], sticky: true })).not.toContain('tl-sticky');
    });

    it('the focused person pinned on top, not when it is the first row, the open row or not on the axis', () => {
        const rows = [{ personId: 'a' }, { personId: 'b' }, { personId: 'c' }];
        expect(timelinePinnedIds(rows, 'b')).toEqual(['b']);
        expect(timelinePinnedIds(rows, 'c', 'a')).toEqual(['c']);
        expect(timelinePinnedIds(rows, 'a')).toEqual([]);
        expect(timelinePinnedIds(rows, 'b', 'b')).toEqual([]);
        expect(timelinePinnedIds(rows, 'z')).toEqual([]);
        expect(timelinePinnedIds(rows, null)).toEqual([]);
        expect(timelinePinnedIds([], 'a')).toEqual([]);
    });
});

describe('a person\'s family on the axis: the shared time (spec 164 §4, O3)', () => {
    // X 1850–1910; a parent 1820–1881 (met), a grandparent 1760–1820 (never met), a living grandchild, a sister without a birth year.
    const famX = () => data([
        person('x', 'Mia', 'female', { birthDate: '1850', deathDate: '1910' }),
        person('p', 'Jan', 'male', { birthDate: '1820', deathDate: '1881' }),
        person('g', 'Old', 'male', { birthDate: '1760', deathDate: '1820' }),
        person('k', 'L.', 'male', { birthDate: '1990' }),
        person('s', 'Rosa', 'female', { deathDate: '1899' }),
        person('o', 'Other', 'male', { birthDate: '1700' }),
    ]);
    const shared = {
        xId: 'x',
        byId: new Map([
            ['p', { rel: 'father', text: '† when she was 31' }],
            ['g', { rel: 'great-grandfather', text: 'never met' }],
            ['k', { rel: 'great-great-grandson', text: '' }],
            ['s', { rel: 'sister', text: '' }],
        ]),
    };
    const famIds = new Set(['x', 'p', 'g', 'k', 's']);
    const rowOf = (svg: string, id: string): string => {
        const start = svg.indexOf(`<g class="timeline-bar`, svg.indexOf(`data-person-id="${id}"`) - 200);
        return svg.slice(start, svg.indexOf('</g>', svg.indexOf(`data-person-id="${id}"`)) + 4);
    };

    it('the family\'s people without a birth year at the end with no line; the others still left out', () => {
        const d = famX();
        const model = computeTimelineModel(d, ['x', 'p', 'g', 'k', 's', 'o', 'nb'], TODAY, { noBirthIds: famIds });
        expect(model.rows.map(r => r.personId)).toEqual(['o', 'g', 'p', 'x', 'k', 's']);
        const last = model.rows[model.rows.length - 1];
        expect(last.noBirth).toBe(true);
        expect(last.deathYear).toBe(1899);
        expect(model.omittedCount).toBe(0);
        // The axis from the dated rows only.
        expect(model.axis).toEqual({ minYear: 1700, maxYear: TODAY + (10 - TODAY % 10) % 10 });
        const svg = buildTimelineSvg(model, { esc, width: 1000, rowH: 30, labelW: 160, mode: 'screen', shared });
        const row = rowOf(svg, 's');
        expect(row).toContain('<text class="tl-nobirth" x="168.0"');
        expect(row).toContain('sister · birth year unknown · † 1899');
        expect(row).not.toContain('tl-bar-rect');
        expect(row).not.toContain('tl-bar-hit');
        expect(row).toContain('<span class="tl-yr">–1899</span>');
        expect(timelineRowAria(last)).toBe('Rosa X, birth year unknown, † 1899, 0 events');
        // Without the family: left out as before.
        const plain = computeTimelineModel(d, ['x', 's'], TODAY);
        expect(plain.rows.map(r => r.personId)).toEqual(['x']);
        expect(plain.omittedCount).toBe(1);
    });

    it('a relative\'s line pale but for the years shared, the note beside it; X\'s row as it is; X\'s birth and death across the plot', () => {
        const d = famX();
        const model = computeTimelineModel(d, [...famIds], TODAY, { noBirthIds: famIds });
        const svg = buildTimelineSvg(model, { esc, width: 1000, rowH: 30, labelW: 160, mode: 'screen', shared });
        const jan = rowOf(svg, 'p');
        expect(jan).toContain('class="tl-bar-rect is-apart"');
        expect(jan).toMatch(/<rect x="[\d.]+" y="[\d.]+" width="[\d.]+" height="14" rx="3" fill="#5b7f9e" class="tl-both"\/>/);
        expect(jan).toContain('<text class="tl-with" x="');
        expect(jan).toContain('<tspan class="tl-with-r">father</tspan> · † when she was 31</text>');
        // Never met: pale, no full-colour part.
        const old = rowOf(svg, 'g');
        expect(old).toContain('is-apart');
        expect(old).not.toContain('tl-both');
        expect(old).toContain('never met');
        // A protected living person: no note (spec 151).
        expect(rowOf(svg, 'k')).not.toContain('tl-with');
        // X's row: no pale line, no note.
        const x = rowOf(svg, 'x');
        expect(x).not.toContain('is-apart');
        expect(x).not.toContain('tl-with');
        // The lines of X's birth and death under the rows, their tags on the ruler.
        expect(svg.match(/<line class="tl-ref"/g)).toHaveLength(2);
        expect(svg.indexOf('class="tl-refs"')).toBeLessThan(svg.indexOf('class="timeline-bar'));
        expect(svg).toContain('text-anchor="start">* 1850</text>');
        expect(svg).toContain('text-anchor="end">† 1910</text>');
        // The years shared start at X's birth line.
        const refX = Number(/<line class="tl-ref" x1="([\d.]+)"/.exec(svg)![1]);
        const bothX = Number(/<rect x="([\d.]+)"[^>]*class="tl-both"/.exec(jan)![1]);
        expect(bothX).toBeCloseTo(refX, 1);
    });

    it('the note left of the line when it does not fit after it; none when it fits neither side', () => {
        const d = data([
            person('x', 'Mia', 'female', { birthDate: '1850', deathDate: '1910' }),
            person('y', 'Late', 'male', { birthDate: '1900', deathDate: '2000' }),
        ]);
        const model = computeTimelineModel(d, ['x', 'y'], TODAY);
        const sh = { xId: 'x', byId: new Map([['y', { rel: 'grandson', text: '* when she was 50' }]]) };
        const svg = buildTimelineSvg(model, { esc, width: 800, rowH: 30, labelW: 160, mode: 'screen', shared: sh });
        expect(rowOf(svg, 'y')).toContain('text-anchor="end">');
        const narrow = buildTimelineSvg(model, { esc, width: 330, rowH: 30, labelW: 160, mode: 'screen', shared: sh });
        expect(rowOf(narrow, 'y')).not.toContain('tl-with');
    });

    it('a phone: the note under the name, none on the plot', () => {
        const d = famX();
        const model = computeTimelineModel(d, [...famIds], TODAY, { noBirthIds: famIds });
        const svg = buildTimelineSvg(model, { esc, width: 390, rowH: 28, labelW: 96, mode: 'screen', shared, narrow: true });
        const jan = rowOf(svg, 'p');
        expect(jan).toContain('class="tl-name has-sub"');
        expect(jan).toContain('<span class="tl-with-sub">father · † when she was 31</span>');
        expect(jan).not.toContain('<text class="tl-with"');
        expect(rowOf(svg, 'k')).not.toContain('tl-with-sub');
    });

    it('a living person: only the birth across the plot; the ruler\'s years near a tag give way', () => {
        const d = data([
            person('x', 'Mia', 'female', { birthDate: '1955' }),
            person('y', 'Ada', 'female', { birthDate: '1930', deathDate: '2001' }),
        ]);
        const model = computeTimelineModel(d, ['x', 'y'], TODAY);
        const svg = buildTimelineSvg(model, { esc, width: 1000, rowH: 30, labelW: 160, mode: 'screen', shared: { xId: 'x', byId: new Map([['y', { rel: 'mother', text: '† when she was 46' }]]) } });
        expect(svg.match(/<line class="tl-ref"/g)).toHaveLength(1);
        expect(svg).toContain('>* 1955</text>');
        expect(svg).not.toContain('>† ');
        expect(svg).toMatch(/class="tl-tick" opacity="0">1960</);
        expect(svg).toMatch(/class="tl-tick">1930</);
    });

    it('the person of the family pinned first, then the focused one; once when they are the same', () => {
        const rows = [{ personId: 'a' }, { personId: 'b' }, { personId: 'c' }];
        expect(timelinePinnedIds(rows, 'c', null, 'b')).toEqual(['b', 'c']);
        expect(timelinePinnedIds(rows, 'b', null, 'b')).toEqual(['b']);
        expect(timelinePinnedIds(rows, null, null, 'c')).toEqual(['c']);
        expect(timelinePinnedIds(rows, 'c', 'b', 'b')).toEqual(['c']);
    });
});

describe('the poster\'s name column (DEV osa-jmena §7)', () => {
    it('long names whole, the years a column on the right, the tiles as wide as the picture', () => {
        const d = data([
            { ...person('m', 'Maximiliána', 'female', { birthDate: '1705', deathDate: '1760' }), lastName: 'Novotná-Habsburská' },
            { ...person('b', 'Bedřiška', 'female', { birthDate: '1703', deathDate: '1771' }), lastName: 'Kedlubnová-Bramborníková' },
        ]);
        const model = computeTimelineModel(d, ids(d), TODAY);
        const svg = buildTimelinePosterSvg(model, { esc }, {});
        expect(svg).toContain('Bedřiška Kedlubnová-Bramborníková');
        expect(svg).not.toContain('…');
        expect(svg).toMatch(/text-anchor="end" class="tl-yr-txt">1703–1771</);
        const g = timelinePosterGeometry(model, {});
        expect(svg).toMatch(new RegExp(`<svg class="timeline-svg" x="\\d+" y="\\d+" width="${g.innerW}"`));
    });
});
