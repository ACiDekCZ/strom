/**
 * The family pages crowded (1228): the map of 230 places and the timeline of
 * 300 years with 150 events of history, measured. In the app's window and in
 * the saved file (with and without JavaScript, on paper): the points are
 * round, no number leaves its mark, a lone point has its number only where a
 * click cannot lead to its row; the years and the symbols of history never
 * overlap, whatever the width, the century or the kinds shown.
 * FP_SNAPS=<folder> writes the pictures.
 */

import { test, expect, Locator, Page } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildPageSet } from '../src/family-pages';
import { buildPageSetHtml } from '../src/family-pages-html';
import { denseLineFixture } from '../src/__tests__/helpers/dense-line-fixture';
import { TP_NOW } from '../src/__tests__/helpers/tree-pages-fixture';
import { openApp } from './helpers.js';

const fx = denseLineFixture();
const dir = mkdtempSync(join(tmpdir(), 'strom-dense-'));
function save(lang: 'cs' | 'de'): { url: string; map: string; tl: string } {
    const set = buildPageSet(fx.data, { kind: 'tree' }, { lang, privacy: 'full', now: TP_NOW, timelines: true, history: { payload: fx.history } });
    const file = join(dir, `${lang}.html`);
    writeFileSync(file, buildPageSetHtml(set), 'utf-8');
    return { url: pathToFileURL(file).href, map: set.mapSlug, tl: set.rodTimelineSlug.get(set.protectedTree.lineages.rodByPerson.get(fx.founder)!)! };
}
const cs = save('cs'), de = save('de');
const SIZES = [[1440, 900], [1024, 800], [390, 844], [844, 390]] as const;
test.use({ locale: 'cs-CZ', viewport: { width: 1440, height: 900 } });
const SNAPS = process.env.FP_SNAPS;
const snap = async (l: Locator, name: string): Promise<void> => { if (SNAPS) await l.screenshot({ path: join(SNAPS, `${name}.png`) }); };

/** The map's marks: not round, a number out of its mark, numbers on lone points, the sizes of the points. */
function measureMap(m: Element) {
    const vis = (e: Element) => e.getClientRects().length > 0;
    const all = [...m.querySelectorAll<HTMLElement>('.pp-map-pt')].filter(vis);
    const pts = all.filter(e => !e.classList.contains('pp-map-cl')), pills = all.filter(e => e.classList.contains('pp-map-cl'));
    const out: string[] = [];
    let numbers = 0;
    for (const e of all) {
        const range = document.createRange();
        range.selectNodeContents(e);
        const t = range.getBoundingClientRect(), r = e.getBoundingClientRect();
        if (!t.width) continue;
        if (pts.includes(e)) numbers++;
        if (t.left < r.left - 0.5 || t.right > r.right + 0.5 || Math.abs((t.top + t.bottom) / 2 - (r.top + r.bottom) / 2) > 1.5) out.push(`${e.textContent} ${r.width}×${r.height}`);
    }
    return {
        pts: pts.length, pills: pills.length, numbers, out,
        notRound: pts.filter(e => { const r = e.getBoundingClientRect(); return Math.abs(r.width - r.height) > 0.5 || parseFloat(getComputedStyle(e).borderTopLeftRadius) < 50; }).map(e => e.outerHTML.slice(0, 120)),
        sizes: [...new Set(pts.map(e => Math.round(e.getBoundingClientRect().width)))].sort((a, b) => a - b),
        order: [...document.querySelectorAll('.sp-map-onum')].some(vis),
        sideways: document.documentElement.scrollWidth > window.innerWidth,
    };
}

/** The overview: the years and the symbols on the screen, which of them overlap. */
function measureTimeline(tl: Element) {
    const seen = [...tl.querySelectorAll<HTMLElement>('.sp-tl-ticks > span, .sp-tl-bandsym, .sp-tl-locsym')].filter(e => e.getClientRects().length);
    const box = seen.map(e => e.getBoundingClientRect());
    const overlaps: string[] = [];
    box.forEach((a, i) => box.slice(i + 1).forEach((b, k) => {
        if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) overlaps.push(`${seen[i].title || seen[i].textContent} × ${seen[i + 1 + k].title || seen[i + 1 + k].textContent}`);
    }));
    const marks = seen.filter(e => e.classList.contains('sp-tl-symn'));
    return {
        overlaps: overlaps.slice(0, 5), ticks: seen.filter(e => e.parentElement!.classList.contains('sp-tl-ticks')).length, marks: marks.length,
        // Every event is told by a symbol or counted in a mark.
        events: seen.filter(e => e.hasAttribute('data-pt')).length + marks.reduce((t, e) => t + Number(e.textContent), 0),
        clipped: marks.filter(e => e.scrollWidth > e.clientWidth).map(e => e.textContent),
        sideways: document.documentElement.scrollWidth > window.innerWidth,
    };
}

function checkMap(seen: ReturnType<typeof measureMap>, tag: string, numbers: boolean): void {
    expect(seen.pts, tag).toBeGreaterThan(5);
    expect(seen.pills, tag).toBeGreaterThan(5);
    expect(seen.out, tag).toEqual([]);
    expect(seen.notRound, tag).toEqual([]);
    expect(seen.numbers, tag).toBe(numbers ? seen.pts : 0);
    expect(seen.order, tag).toBe(numbers);
    expect(seen.sideways, tag).toBe(false);
}

function checkTimeline(seen: ReturnType<typeof measureTimeline>, tag: string): void {
    expect(seen.overlaps, tag).toEqual([]);
    expect(seen.clipped, tag).toEqual([]);
    expect(seen.ticks, tag).toBeGreaterThanOrEqual(2);
    expect(seen.marks, tag).toBeGreaterThan(0);
    expect(seen.sideways, tag).toBe(false);
}

async function openWindow(page: Page, to: 'map' | 'timeline'): Promise<Locator> {
    await openApp(page);
    await page.evaluate(async ({ data, payload, to, founder }) => {
        const S = window.Strom;
        await S.DataManager.importAsNewTree(data, 'Lhoteckých');
        S.TreeRenderer.setFocus(founder);
        await S.TreeRenderer.renderAsync();
        // The history as the research's bridge gives it.
        (S.UI as unknown as { personPageHistory: unknown }).personPageHistory = () => ({ payload, env: {} });
        if (to === 'map') S.UI.openTreePages(); else S.UI.openTreePagesForPerson(founder);
    }, { data: fx.data, payload: fx.history, to, founder: fx.founder });
    const win = page.locator('#person-page-modal');
    if (to === 'timeline') await win.locator('.pp-body .sp-tl-go button').click();
    else await win.locator(`.pp-body [data-sp-open$="${cs.map}"]`).first().click();
    return win;
}

test.describe('the crowded map of places (1228)', () => {
    test('the app\'s window: round points without a number, the pills\' counts whole, chosen too', async ({ page }) => {
        const win = await openWindow(page, 'map');
        const map = win.locator('.sp-page--map .pp-map');
        await expect(map).toBeVisible();
        for (const [width, height] of SIZES) {
            await page.setViewportSize({ width, height });
            const seen = await map.evaluate(measureMap);
            checkMap(seen, `${width}`, false);
            // The size says the people: more than one size (a phone joins the big ones into pills).
            if (width >= 1024) expect(seen.sizes.length, `${width}`).toBeGreaterThan(1);
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        for (const mark of ['.pp-map-pt:not(.pp-map-cl):visible', '.pp-map-cl:visible']) {
            await map.locator(mark).first().dispatchEvent('click');
            await expect(map.locator('.is-sel:visible').first()).toBeVisible();
            checkMap(await map.evaluate(measureMap), `chosen ${mark}`, false);
        }
        await expect(win.locator('.pp-map + .sp-map-marks')).toHaveText('Velikost bodu = počet osob, číslo v oválku = počet obcí blízko sebe. Číslo v bodu = pořadí obce v seznamu.', { useInnerText: false });
        await expect(win.locator('.sp-map-onum')).toBeHidden();
        for (const w of [1440, 390]) { await page.setViewportSize({ width: w, height: 900 }); await snap(win.locator('.pp-body'), `mapa-okno-${w}`); }
    });

    test('the saved file: as the window on the screen; on paper and without JavaScript the order in the list', async ({ page, browser }) => {
        await page.goto(`${de.url}#${de.map}`);
        const map = page.locator(`#${de.map} .pp-map`);
        await expect(map).toBeVisible();
        for (const [width, height] of SIZES) {
            await page.setViewportSize({ width, height });
            checkMap(await map.evaluate(measureMap), `${width}`, false);
        }
        await page.setViewportSize({ width: 718, height: 1000 });
        await page.emulateMedia({ media: 'print' });
        checkMap(await map.evaluate(measureMap), 'print', true);
        await expect(page.locator(`#${de.map} .pp-map + .sp-map-marks`)).toContainText('Zahl im Punkt = Position des Ortes in der Liste.');
        const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });
        const nojs = await ctx.newPage();
        await nojs.goto(`${cs.url}#${cs.map}`);
        checkMap(await nojs.locator(`#${cs.map} .pp-map`).evaluate(measureMap), 'no-js', true);
        await ctx.close();
        if (SNAPS) {
            await page.goto(`${cs.url}#${cs.map}`);
            await page.screenshot({ path: join(SNAPS, 'mapa-tisk.png') });
        }
    });
});

test.describe('the crowded timeline (1228)', () => {
    test('the app\'s window: the years and the symbols never overlap, every event is there or counted', async ({ page }) => {
        const win = await openWindow(page, 'timeline');
        const tl = win.locator('.sp-page--rodTimeline .sp-tl');
        await expect(tl).toBeVisible();
        const all = (await tl.evaluate(measureTimeline)).events;
        expect(all).toBeGreaterThan(100);
        for (const [width, height] of SIZES) {
            await page.setViewportSize({ width, height });
            await expect.poll(async () => (await tl.evaluate(measureTimeline)).overlaps, { message: `${width}` }).toEqual([]);
            const seen = await tl.evaluate(measureTimeline);
            checkTimeline(seen, `${width}`);
            expect(seen.events, `${width}`).toBe(all);
            // A century, then one kind of history: joined anew for what is shown.
            await tl.locator('[data-tl-c="19"]').click();
            const cent = await tl.evaluate(measureTimeline);
            checkTimeline(cent, `${width} century`);
            expect(cent.events, `${width}`).toBeLessThan(all);
            await tl.locator('[data-tl-hk="war"]').click();
            const war = await tl.evaluate(measureTimeline);
            expect(war.overlaps, `${width} war`).toEqual([]);
            expect(war.events, `${width} war`).toBeLessThan(cent.events);
            await tl.locator('[data-tl-hk=""]').click();
            await tl.locator('[data-tl-c=""]').click();
            expect((await tl.evaluate(measureTimeline)).events, `${width} back`).toBe(all);
        }
        await tl.locator('[data-tl-k="hist"]').click();
        await expect(tl.locator('.sp-tl-lab--hist')).toBeHidden();
        await expect(tl.locator('.sp-tl-symn:visible')).toHaveCount(0);
        await tl.locator('[data-tl-k="hist"]').click();
        await expect(tl.locator('.sp-tl-symn:visible').first()).toHaveAttribute('title', /^Událost v zemi \d+ \(\d{4}(–\d{4})?\)\nUdálost/);
        for (const w of [1440, 390]) { await page.setViewportSize({ width: w, height: 900 }); await page.waitForTimeout(100); await snap(tl.locator('.sp-tl-over'), `osa-okno-${w}`); }
        if (SNAPS) {
            await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
            await page.setViewportSize({ width: 1440, height: 900 });
            await page.waitForTimeout(100);
            await snap(tl.locator('.sp-tl-over'), 'osa-okno-1440-tmavy');
        }
    });

    test('the saved file: opened at another page first, on paper as it was written, without JavaScript too', async ({ page, browser }) => {
        // The timeline hidden while the script starts: it has no width yet.
        await page.goto(de.url);
        await page.goto(`${de.url}#${de.tl}`);
        const tl = page.locator(`#${de.tl} .sp-tl`);
        await expect(tl).toBeVisible();
        for (const [width, height] of SIZES) {
            await page.setViewportSize({ width, height });
            await expect.poll(async () => (await tl.evaluate(measureTimeline)).overlaps, { message: `${width}` }).toEqual([]);
            checkTimeline(await tl.evaluate(measureTimeline), `${width}`);
        }
        const all = (await tl.evaluate(measureTimeline)).events;
        await tl.locator('[data-tl-hk="war"]').click();
        await page.setViewportSize({ width: 718, height: 1000 });
        await page.emulateMedia({ media: 'print' });
        await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
        const paper = await tl.evaluate(measureTimeline);
        checkTimeline(paper, 'print');
        expect(paper.events).toBe(all);
        await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
        for (const width of [1440, 390]) {
            const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width, height: 900 } });
            const nojs = await ctx.newPage();
            await nojs.goto(`${cs.url}#${cs.tl}`);
            const seen = await nojs.locator(`#${cs.tl} .sp-tl`).evaluate(measureTimeline);
            checkTimeline(seen, `no-js ${width}`);
            expect(seen.events).toBe(all);
            await ctx.close();
        }
        if (SNAPS) {
            await page.goto(`${cs.url}#${cs.tl}`);
            await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
            await snap(page.locator(`#${cs.tl} .sp-tl-over`), 'osa-tisk');
        }
    });
});
