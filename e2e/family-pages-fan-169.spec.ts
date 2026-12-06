/**
 * The fan over "Ancestors of" on the family pages (spec 169 §5): in German,
 * at 1440 and 390, light and dark, in the set's file and in the app's window,
 * the fan between the header and the table spills nowhere (its section, the
 * page), a centre of about thirty characters included; its zoom works in the
 * file (the inline script) and in the window (FanZoom); under a coarse
 * pointer ⛶ is a 44px target; print keeps the note on the ten rings (V7);
 * the file at 390 names the outer rings, readable at the zoom's end (V8).
 * Shots into SNIMKY_DIR when it is set. Every
 * name is made up (src/__tests__/helpers/ancestors-fan-fixture.ts).
 */

import { test, expect, Page, Locator } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildPageSet } from '../src/family-pages';
import { buildPageSetHtml } from '../src/family-pages-html';
import { deepAncestorsTree } from '../src/__tests__/helpers/ancestors-fan-fixture';
import { openApp, seedSetting } from './helpers.js';

const NOW = new Date('2026-12-06T12:00:00Z');
const SHOTS = process.env.SNIMKY_DIR;
const tree = deepAncestorsTree(8, 4, { longNames: true });
const dir = mkdtempSync(join(tmpdir(), 'strom-anc-fan-'));
const file = join(dir, 'Vorfahren.html');
writeFileSync(file, buildPageSetHtml(buildPageSet(tree.data, { kind: 'ancestors', person: tree.root, generations: 8 }, { lang: 'de', now: NOW, privacy: 'full' })), 'utf-8');
const fileUrl = pathToFileURL(file).href;
// Twelve generations under "All", eight of them full: the note on the ten rings, outer rings too thin for 9 px (169 V7, V8).
const deepTree = deepAncestorsTree(12, 8);
const deepFile = join(dir, 'Vorfahren-tief.html');
writeFileSync(deepFile, buildPageSetHtml(buildPageSet(deepTree.data, { kind: 'ancestors', person: deepTree.root, generations: 'all' }, { lang: 'de', now: NOW, privacy: 'full' })), 'utf-8');
const deepUrl = pathToFileURL(deepFile).href;

/** What spills: the fan's section past its own box, the page past the viewport. */
async function spills(page: Page, scope: Locator): Promise<string[]> {
    const fan = scope.locator('.sp-anc-fan');
    await expect(fan).toBeVisible();
    const out: string[] = [];
    const sec = await fan.evaluate(e => ({ sw: e.scrollWidth, cw: e.clientWidth }));
    if (sec.sw > sec.cw) out.push(`section ${sec.sw} > ${sec.cw}`);
    const doc = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    if (doc.sw > doc.iw) out.push(`page ${doc.sw} > ${doc.iw}`);
    // Nothing of the fan's parts past the viewport's sides.
    out.push(...await fan.evaluate(e => {
        const w = window.innerWidth;
        return [...e.querySelectorAll<HTMLElement>('.pp-anc-fan, .pp-anc-zoom, .pp-anc-legend, .pp-anc-legend > *, .pp-anc-tap, .pp-anc-hint')]
            .filter(el => el.getClientRects().length)
            .map(el => ({ c: el.className, r: el.getBoundingClientRect() }))
            .filter(({ r }) => r.left < -0.5 || r.right > w + 0.5)
            .map(({ c, r }) => `${c} ${Math.round(r.left)}–${Math.round(r.right)}`);
    }));
    return out;
}

/** The fan's place on the page: under the header, over the table. */
async function between(scope: Locator): Promise<void> {
    const head = (await scope.locator('.sp-head').first().boundingBox())!;
    const fan = (await scope.locator('.sp-anc-fan').boundingBox())!;
    const table = (await scope.locator('.sp-anc').first().boundingBox())!;
    expect(fan.y).toBeGreaterThanOrEqual(head.y + head.height - 1);
    expect(table.y).toBeGreaterThanOrEqual(fan.y + fan.height - 1);
}

const viewBox = (scope: Locator): Promise<string | null> => scope.locator('.sp-anc-fan svg.fan-svg').getAttribute('viewBox');

for (const width of [1440, 390] as const) {
    for (const scheme of ['light', 'dark'] as const) {
        test.describe(`the fan over "Ancestors of", de ${width} ${scheme}`, () => {
            test.use({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme: scheme });

            test('the set\'s file: in its place, nothing spills, the zoom works', async ({ page }) => {
                await page.goto(fileUrl);
                const intro = page.locator('section.sp-page:visible');
                await expect(intro.locator('.sp-head .sp-h1')).toContainText('Quellmayer-Talvanenová');
                await between(intro);
                expect(await spills(page, intro)).toEqual([]);
                await expect(intro.locator('.sp-anc-fan [role="group"]')).toHaveAttribute('aria-label', 'Fächer der Vorfahren');
                const before = await viewBox(intro);
                await intro.locator('.sp-anc-fan [data-fan-zoom-act="in"]').click();
                await expect.poll(() => viewBox(intro)).not.toBe(before);
                await intro.locator('.sp-anc-fan [data-fan-zoom-act="fit"]').click();
                await expect.poll(() => viewBox(intro)).toBe(before);
                expect(await spills(page, intro)).toEqual([]);
                if (SHOTS) await intro.locator('.sp-anc-fan').screenshot({ path: `${SHOTS}/B-fan-file-de-${width}-${scheme}.png` });
            });

            test('the app\'s window: in its place, nothing spills, the zoom works', async ({ page }) => {
                await seedSetting(page, 'language', 'de');
                await seedSetting(page, 'theme', scheme);
                await openApp(page);
                await page.evaluate(async ({ data, root }) => {
                    const S = window.Strom;
                    await S.DataManager.importAsNewTree(data as never, 'Quellmayer');
                    S.UI.updateTreeSwitcher?.();
                    S.TreeRenderer.setFocus(root as never);
                    await S.TreeRenderer.renderAsync();
                    S.SettingsManager.setOutputPrivacy('full');
                }, { data: tree.data, root: tree.root });
                await page.evaluate(() => window.Strom.UI.showBookDialog('pages'));
                const dialog = page.locator('#book-modal');
                await expect(dialog).toHaveClass(/active/);
                await dialog.locator('.book-kind[data-kind="ancestors"]').click();
                if (width === 390) await dialog.locator('.book-kind[data-kind="ancestors"] .book-kind-sum').click();
                await dialog.locator('[data-anc-gen="8"]').click();
                if (width === 390) {
                    await page.keyboard.press('Escape');
                    await expect(dialog.locator('.book-sub-title')).toHaveText('');
                }
                await dialog.locator('.fp-open').click();
                const win = page.locator('#person-page-modal');
                await expect(win).toHaveClass(/pp-is-set/);
                const body = win.locator('.pp-body');
                await expect(body.locator('.sp-anc-fan')).toBeVisible();
                await expect(body.locator('.sp-head .sp-h1').first()).toContainText('Quellmayer-Talvanenová');
                await between(body);
                expect(await spills(page, body)).toEqual([]);
                const before = await viewBox(body);
                await body.locator('.sp-anc-fan [data-fan-zoom-act="in"]').click();
                await expect.poll(() => viewBox(body)).not.toBe(before);
                await body.locator('.sp-anc-fan [data-fan-zoom-act="fit"]').click();
                await expect.poll(() => viewBox(body)).toBe(before);
                if (SHOTS) await page.screenshot({ path: `${SHOTS}/B-fan-window-de-${width}-${scheme}.png` });
            });
        });
    }
}

test('a coarse pointer: ⛶ a 44px target, the tap hint shown, nothing spills', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.goto(fileUrl);
    const intro = page.locator('section.sp-page:visible');
    const fit = intro.locator('.sp-anc-fan [data-fan-zoom-act="fit"]');
    await expect(fit).toBeVisible();
    const box = (await fit.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await expect(intro.locator('.sp-anc-fan .pp-anc-tap')).toBeVisible();
    expect(await spills(page, intro)).toEqual([]);
    await ctx.close();
});

test('print keeps the note on the ten rings; the touch line and the zoom go (169 V7)', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.goto(deepUrl);
    const intro = page.locator('section.sp-page:visible');
    const note = intro.locator('.sp-anc-fan .sp-anc-fan-note');
    const tap = intro.locator('.sp-anc-fan .pp-anc-tap:not(.sp-anc-fan-note)');
    await expect(note).toBeVisible();
    await expect(tap).toBeVisible();
    await page.emulateMedia({ media: 'print' });
    await expect(note).toBeVisible();
    await expect(note).toHaveText('Der Fächer zeigt höchstens 10 Generationen, weitere stehen in der Tabelle darunter.');
    await expect(tap).toBeHidden();
    await expect(intro.locator('.sp-anc-fan .pp-anc-zoom')).toBeHidden();
    await ctx.close();
});

test('the saved file at 390: the outer rings carry names, read at the zoom\'s end at the phone\'s minimum (169 V8)', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await page.goto(deepUrl);
    const intro = page.locator('section.sp-page:visible');
    const svg = intro.locator('.sp-anc-fan svg.fan-svg');
    // Each ancestor of the full eighth ring is named in the file (nothing fits there at 9 px of the drawing).
    const ring8 = (): Promise<{ sectors: number; named: number; minPx: number }> => svg.evaluate(el => {
        const gs = [...el.querySelectorAll<SVGGElement>('g[data-fan-ahnentafel]')].filter(g => { const a = Number(g.dataset.fanAhnentafel); return a >= 256 && a < 512; });
        let minPx = Infinity;
        let named = 0;
        for (const g of gs) {
            const names = [...g.querySelectorAll<SVGTextElement>('text.fan-name')];
            if (names.length) named++;
            for (const t of names) {
                const m = t.getScreenCTM()!;
                minPx = Math.min(minPx, Number(t.getAttribute('font-size')) * Math.hypot(m.a, m.b));
            }
        }
        return { sectors: gs.length, named, minPx };
    });
    const whole = await ring8();
    expect(whole.sectors).toBe(256);
    expect(whole.named).toBe(256);
    // Zoomed to the end (＋ until the view stops changing): the smallest of those names at least the phone's 10 px.
    const zin = intro.locator('.sp-anc-fan [data-fan-zoom-act="in"]');
    const settled = async (): Promise<string> => {
        let last: string | null = null;
        await expect.poll(async () => { const v = await viewBox(intro); const same = v === last; last = v; return same; }, { intervals: [150] }).toBe(true);
        return last ?? '';
    };
    let before = await settled();
    for (let i = 0; i < 16; i++) {
        await zin.click();
        const now = await settled();
        if (now === before) break;
        before = now;
    }
    expect((await ring8()).minPx).toBeGreaterThanOrEqual(10);
    expect(await spills(page, intro)).toEqual([]);
    await ctx.close();
});
