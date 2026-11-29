import { readFileSync } from 'node:fs';
import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree, SeedPerson } from './helpers.js';

/**
 * The fan poster saved as an SVG file names every ancestor's sector (1129):
 * a file is read by zooming in, so the outer rings of a ten-ring half fan,
 * too narrow for the print minimum, still carry the name, smaller. Measured
 * in the browser with the poster's own fonts: every sector of a person has
 * text, and every row of it lies inside its own sector (so over no other).
 */

/** Fictional names; one double surname, long given names. */
const SURNAMES = ['Bramwick', 'Zwirnhaber', 'Oberwaldenburger-Kreuzfeldt', 'Tarnhollow', 'Vesselkamp', 'Drunovec'];
const GIVEN_M = ['Brenhold', 'Bohumil Karel', 'Leontyn'];
const GIVEN_F = ['Velmira', 'Anastázie Velrona', 'Seravine'];

/**
 * Ten rings of ancestors: complete up to ring 5, beyond it the lines of every
 * fourth person of ring 5 (the sectors of a ring are as narrow however many
 * of them are known).
 */
function ancestors(): Record<string, SeedPerson> {
    const people: Record<string, SeedPerson> = {};
    const kept = (n: number) => {
        const g = Math.floor(Math.log2(n));
        return g <= 5 || (n >> (g - 5)) % 4 === 0;
    };
    for (let n = 1; n < 2 ** 11; n++) {
        if (!kept(n)) continue;
        const g = Math.floor(Math.log2(n));
        const male = n === 1 || n % 2 === 0;
        const born = 2000 - 27 * g;
        const parents = g < 10 && kept(2 * n) ? [`a${2 * n}`, `a${2 * n + 1}`] : [];
        people[`a${n}`] = {
            firstName: n === 1 ? 'Centrus' : (male ? GIVEN_M : GIVEN_F)[n % 3], lastName: SURNAMES[n % SURNAMES.length],
            gender: male ? 'male' : 'female', birthDate: String(born), deathDate: String(born + 61),
            ...(parents.length ? { parents } : {}),
            ...(n > 1 && n % 2 === 0 ? { partners: [`a${n + 1}`] } : {}),
        };
    }
    return people;
}

async function downloadSvg(page: Page): Promise<string> {
    await page.evaluate(() => window.Strom.UI.showPosterDialog());
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#poster-modal .menu-option', { hasText: 'SVG' }).click(),
    ]);
    return readFileSync(await download.path(), 'utf-8');
}

interface Audit { sectors: number; named: number; unnamed: string[]; outside: string[]; rings: Record<number, [number, number]> }

/** Every ancestor sector of the file: does it carry text, does each row lie inside it? */
function audit(page: Page): Promise<Audit> {
    return page.evaluate(async () => {
        await document.fonts.ready;
        const out: Audit = { sectors: 0, named: 0, unnamed: [], outside: [], rings: {} };
        for (const g of document.querySelectorAll<SVGGElement>('.fan-sector[data-fan-person][data-fan-kind="anc"]')) {
            const a = Number(g.dataset.fanAhnentafel);
            const ring = Math.floor(Math.log2(a));
            out.rings[ring] ??= [0, 0];
            out.rings[ring][0]++;
            out.sectors++;
            const path = g.querySelector<SVGPathElement>('path.fan-fill')!;
            const texts = [...g.querySelectorAll<SVGTextElement>('text')].filter(t => t.textContent!.trim());
            if (!texts.length) { out.unnamed.push(`a${a}`); continue; }
            out.named++;
            out.rings[ring][1]++;
            const inside = (x: number, y: number) => path.isPointInFill(new DOMPoint(x, y));
            for (const t of texts) {
                const n = t.getNumberOfChars();
                if (t.querySelector('textPath')) {
                    // Along the arc: every glyph's middle and the baseline at its two ends.
                    for (let i = 0; i < n; i++) {
                        const e = t.getExtentOfChar(i), s = t.getStartPositionOfChar(i), f = t.getEndPositionOfChar(i);
                        for (const [x, y] of [[e.x + e.width / 2, e.y + e.height / 2], [s.x, s.y], [f.x, f.y]]) {
                            if (!inside(x, y)) { out.outside.push(`a${a} "${t.textContent}" glyph ${i}`); break; }
                        }
                    }
                } else {
                    // Along the radius: the corners of the row's box, turned as the row is.
                    const b = t.getBBox();
                    const m = t.transform.baseVal.consolidate()?.matrix ?? new DOMMatrix();
                    for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) {
                        const p = new DOMPoint(x, y).matrixTransform(m);
                        if (!inside(p.x, p.y)) { out.outside.push(`a${a} "${t.textContent}" ${b.width.toFixed(2)}×${b.height.toFixed(2)}`); break; }
                    }
                }
            }
        }
        return out;
    });
}

test('the fan poster as an SVG file: every ancestor of ten rings named, each name inside its sector (1129)', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    const people = ancestors();
    await seedTree(page, people, 'Fan file names', 'a1');
    await page.evaluate(() => {
        window.Strom.UI.setDisplayViewMode('fan');
        window.Strom.TreeRenderer.setFanShape('half');
        window.Strom.TreeRenderer.setFanGenerations(10);
    });
    await expect(page.locator('#fan-chart .fan-svg')).toBeVisible();
    await expect(page.locator('#fan-chart .fan-sector[data-fan-ahnentafel="1024"]')).toHaveCount(1);
    const svg = await downloadSvg(page);
    expect(svg).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');

    // The file on its own, as a viewer opens it (its fonts embedded).
    await page.goto('about:blank');
    await page.setContent(`<!doctype html><html><body style="margin:0">${svg}</body></html>`);
    const r = await audit(page);
    expect(r.sectors).toBe(Object.keys(people).length - 1);
    expect(r.unnamed).toEqual([]);
    expect(r.outside).toEqual([]);
    for (let ring = 1; ring <= 10; ring++) expect(r.rings[ring]?.[1], `ring ${ring}`).toBe(r.rings[ring]?.[0]);
    expect(r.rings[10][0]).toBe(256);
});
