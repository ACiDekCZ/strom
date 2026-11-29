import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree, SeedPerson } from './helpers.js';

/**
 * The fan's zoom limit follows its depth (1129): ten generations on a phone
 * zoom in until the outermost ring shows names (the fixed limit 8 left it
 * bare strips); six generations keep the limit 8.
 */

/** Fictional surnames, one per family line. */
const SURNAMES = ['Arvenko', 'Belmudr', 'Corvanek', 'Dresslin', 'Elvatch', 'Fornmeyr', 'Gallowik', 'Hestrand'];

/** A complete pedigree of `gens` rings (Ahnentafel 1 … 2^(gens+1) − 1). */
function pedigree(gens: number): Record<string, SeedPerson> {
    const people: Record<string, SeedPerson> = {};
    const last = 2 ** (gens + 1);
    for (let n = 1; n < last; n++) {
        const g = Math.floor(Math.log2(n));
        const born = 1990 - 26 * g;
        people[`a${n}`] = {
            firstName: n === 1 ? 'Centrus' : n % 2 === 0 ? 'Bohumil' : 'Ottilie', lastName: SURNAMES[n % SURNAMES.length],
            gender: n === 1 || n % 2 === 0 ? 'male' : 'female', birthDate: String(born),
            ...(n < last / 2 ? { parents: [`a${2 * n}`, `a${2 * n + 1}`] } : {}),
            ...(n > 1 && n % 2 === 0 ? { partners: [`a${n + 1}`] } : {}),
        };
    }
    return people;
}

async function openFan(page: Page, gens: number): Promise<void> {
    await openApp(page);
    await seedTree(page, pedigree(gens), 'Fan depth', 'a1');
    await page.evaluate((g) => {
        const R = window.Strom.TreeRenderer;
        R.setFanGenerations(g);
        R.setFanShape('half');
        window.Strom.UI.setDisplayViewMode('fan');
    }, gens);
    await expect(page.locator('#fan-chart .fan-svg')).toBeVisible();
    await expect(page.locator('.fan-focus')).toContainText('Centrus');
}

const viewWidth = (page: Page) => page.locator('#fan-chart svg.fan-svg').evaluate(s => Number(s.getAttribute('viewBox')!.split(/\s+/)[2]));

/** The wheel at (x, y) until the view stops growing: the limit. Returns the zoom against the whole fan. */
async function zoomToLimit(page: Page, x: number, y: number): Promise<number> {
    const fit = await viewWidth(page);
    await page.mouse.move(x, y);
    let last = fit, still = 0;
    // The viewBox is written in the next frame: a step counts as still only after a wait.
    for (let i = 0; i < 120 && still < 4; i++) {
        await page.mouse.wheel(0, -400);
        await page.waitForTimeout(40);
        const w = await viewWidth(page);
        still = Math.abs(w - last) < 1e-3 ? still + 1 : 0;
        last = w;
    }
    return fit / last;
}

/** The outermost ring's sectors on screen, and those of them with a label. */
function outerRing(page: Page, gens: number): Promise<{ shown: number; named: number }> {
    return page.evaluate((g) => {
        const chart = document.querySelector('#fan-chart')!.getBoundingClientRect();
        let shown = 0, named = 0;
        for (const el of document.querySelectorAll<SVGGElement>('#fan-chart .fan-sector[data-fan-kind="anc"]')) {
            const k = Number((el.getAttribute('data-fan-key') ?? '').slice(1));
            if (!(k >= 2 ** g && k < 2 ** (g + 1))) continue;
            const r = el.getBoundingClientRect();
            const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
            if (cx < chart.left || cx > chart.right || cy < chart.top || cy > chart.bottom) continue;
            shown++;
            if ((el.querySelector('text')?.textContent ?? '').trim().length >= 3) named++;
        }
        return { shown, named };
    }, gens);
}

test.describe('fan zoom limit by depth (phone)', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('ten generations: the zoom goes past 8 and the outermost ring shows names', async ({ page }) => {
        await openFan(page, 10);
        const svg = (await page.locator('#fan-chart svg.fan-svg').boundingBox())!;
        // The outer ring's top, a little inside the fan's arc.
        const z = await zoomToLimit(page, svg.x + svg.width / 2, svg.y + svg.height * 0.08);
        expect(z).toBeGreaterThan(12);
        await expect.poll(async () => {
            const o = await outerRing(page, 10);
            return o.shown > 0 && o.named === o.shown;
        }, { timeout: 5000 }).toBe(true);
    });

    test('six generations keep the limit 8', async ({ page }) => {
        await openFan(page, 6);
        const svg = (await page.locator('#fan-chart svg.fan-svg').boundingBox())!;
        const z = await zoomToLimit(page, svg.x + svg.width / 2, svg.y + svg.height * 0.3);
        expect(z).toBeGreaterThan(7.9);
        expect(z).toBeLessThan(8.1);
    });
});
