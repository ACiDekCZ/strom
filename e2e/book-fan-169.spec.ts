/**
 * The family book's ancestor fan page (spec 169 U2 §3, §6): the fan turned on
 * through the book's memory (not the dialog), the book opened in its window.
 * Print: the fan's page alone is A4 landscape (842 × 595 pt), every other page
 * A4 portrait, the fan with its heading on that one page. The window at 1440,
 * 1024 and 390: the fan's frame does not overflow, ⛶ brings the whole fan back
 * after zooming. With SNIMKY_DIR set the PDFs are kept there (5 generations in
 * colour, 6 generations, black-and-white, antique). Invented names only
 * (e2e/rods-fixture.ts).
 */

import { test, expect, Page, BrowserContext } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from './helpers.js';
import { rodsTree } from './rods-fixture.js';

type Style = 'color' | 'antique' | 'mono';

/** The tree with the fan on in its book memory (centre b16, the Brandvold line's youngest), the look as asked. */
async function setup(page: Page, o: { generations?: number; style?: Style } = {}): Promise<void> {
    await openApp(page);
    await page.evaluate(async ({ data, generations, style }) => {
        const S = window.Strom;
        const id = await S.DataManager.importAsNewTree(data, 'Brandvold');
        S.UI.updateTreeSwitcher?.();
        S.TreeRenderer.setFocus(data.defaultPersonId);
        await S.TreeRenderer.renderAsync();
        S.TreeRenderer.setFanLookDefault({ style });
        localStorage.setItem(`strom.book.${id}`, JSON.stringify({
            preset: 'family', detail: 'normal', notes: false, research: false, reliability: false, privacy: 'full', lang: 'en',
            parts: { fan: true }, fanGenerations: generations, fanCenter: data.defaultPersonId,
        }));
    }, { data: rodsTree(), generations: o.generations ?? 5, style: o.style ?? 'color' });
}

async function openBook(page: Page, context: BrowserContext): Promise<Page> {
    const [book] = await Promise.all([
        context.waitForEvent('page'),
        page.evaluate(() => window.Strom.UI.openFamilyBookFor({ kind: 'tree' })),
    ]);
    await book.waitForLoadState('domcontentloaded');
    await book.locator('.book-toolbar').waitFor();
    await book.locator('#book-fan svg.fan-svg').waitFor();
    return book;
}

/** Every page's MediaBox [w, h] in points, rounded. */
function mediaBoxes(pdf: Buffer): [number, number][] {
    const text = pdf.toString('latin1');
    return [...text.matchAll(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g)]
        .map(m => [Math.round(Number(m[3]) - Number(m[1])), Math.round(Number(m[4]) - Number(m[2]))]);
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= 2;

async function printed(book: Page, name: string): Promise<[number, number][]> {
    // page.pdf() fires no beforeprint: the window's print listeners are called as a print would.
    await book.evaluate(() => dispatchEvent(new Event('beforeprint')));
    await book.emulateMedia({ media: 'print' });
    const pdf = await book.pdf({ preferCSSPageSize: true, printBackground: true });
    await book.emulateMedia({ media: 'screen' });
    await book.evaluate(() => dispatchEvent(new Event('afterprint')));
    const dir = process.env.SNIMKY_DIR;
    if (dir) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `kniha-vejir-${name}.pdf`), pdf);
    }
    return mediaBoxes(pdf);
}

test.describe('family book: the ancestor fan page', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    for (const run of [
        { name: '5-generaci-barva', generations: 5, style: 'color' as Style },
        { name: '6-generaci', generations: 6, style: 'color' as Style },
        { name: 'cernobily', generations: 5, style: 'mono' as Style },
        { name: 'starozitny', generations: 5, style: 'antique' as Style },
    ]) {
        test(`print: the fan's page alone A4 landscape, with its heading (${run.name})`, async ({ page, context }) => {
            await setup(page, run);
            const book = await openBook(page, context);
            await expect(book.locator('#book-fan h2')).toHaveText(/^Ancestor fan – /);
            await expect(book.locator('.book-toc a[href="#book-fan"], .book-side a[href="#book-fan"]').first()).toBeAttached();
            const max = await book.locator('#book-fan [data-fan-ahnentafel]').evaluateAll(els =>
                Math.max(...els.map(e => Number(e.getAttribute('data-fan-ahnentafel')))));
            expect(max).toBeLessThanOrEqual(Math.pow(2, run.generations + 1) - 1);
            const screenBox = await book.locator('#book-fan svg.fan-svg').getAttribute('viewBox');
            const boxes = await printed(book, run.name);
            // After print the screen's view again.
            await expect(book.locator('#book-fan svg.fan-svg')).toHaveAttribute('viewBox', screenBox!);
            const landscape = boxes.filter(([w, h]) => near(w, 842) && near(h, 595));
            const portrait = boxes.filter(([w, h]) => near(w, 595) && near(h, 842));
            // One landscape page: the heading did not stay behind on a page of its own.
            expect(landscape).toHaveLength(1);
            expect(portrait.length).toBe(boxes.length - 1);
            expect(boxes.length).toBeGreaterThan(2);
        });
    }

    for (const width of [1440, 1024, 390]) {
        test(`the window at ${width}: the frame does not overflow, ⛶ brings the whole fan back`, async ({ page, context }) => {
            await setup(page);
            const book = await openBook(page, context);
            await book.setViewportSize({ width, height: 900 });
            const fig = book.locator('#book-fan .book-fan-fig');
            await fig.scrollIntoViewIfNeeded();
            const over = await book.evaluate(() => {
                const f = document.querySelector<HTMLElement>('#book-fan .book-fan-fig')!;
                const s = document.querySelector<HTMLElement>('#book-fan')!;
                return { fig: f.scrollWidth - f.clientWidth, sheet: s.scrollWidth - s.clientWidth, page: document.documentElement.scrollWidth - window.innerWidth };
            });
            expect(over.fig).toBeLessThanOrEqual(0);
            expect(over.sheet).toBeLessThanOrEqual(0);
            expect(over.page).toBeLessThanOrEqual(0);
            // The frame inside the window's width.
            const box = (await fig.boundingBox())!;
            expect(box.x).toBeGreaterThanOrEqual(-0.5);
            expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);

            const svg = fig.locator('svg.fan-svg');
            const whole = await svg.getAttribute('viewBox');
            await fig.locator('[data-fan-zoom-act="in"]').click();
            await fig.locator('[data-fan-zoom-act="in"]').click();
            await expect.poll(() => svg.getAttribute('viewBox')).not.toBe(whole);
            await fig.locator('[data-fan-zoom-act="fit"]').click();
            await expect.poll(() => svg.getAttribute('viewBox')).toBe(whole);
        });
    }
});
