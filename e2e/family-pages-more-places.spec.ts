/**
 * "+ N more" at the places of the family pages (1228) opens on the spot and
 * "Less" shuts it: the places in a line's header, where the line lived, the
 * line's timeline and the main places of the introduction, on the crowded
 * fixture of 230 places. In the app's window, in a gift's app and in the saved
 * file, with and without JavaScript; on paper the lists stay short, opened or
 * not. Nothing overflows and nothing overlaps at 390, 1024 and 1440 px.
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
import { openApp, seedBrowseStartSeen, seedResearchPromoSeen, seedSetting, seedWhatsNewSeen } from './helpers.js';

const fx = denseLineFixture();
const dir = mkdtempSync(join(tmpdir(), 'strom-more-places-'));
function save(lang: 'cs' | 'de'): { url: string; hub: string; rod: string; tl: string } {
    const set = buildPageSet(fx.data, { kind: 'tree' }, { lang, privacy: 'full', now: TP_NOW, timelines: true, history: { payload: fx.history } });
    const file = join(dir, `${lang}.html`);
    writeFileSync(file, buildPageSetHtml(set), 'utf-8');
    const tl = set.rodTimelineSlug.get(set.protectedTree.lineages.rodByPerson.get(fx.founder)!)!;
    return { url: pathToFileURL(file).href, hub: set.pages[0].slug, rod: set.bySlug.get(tl)!.crumbs[1].slug!, tl };
}
const cs = save('cs'), de = save('de');
const SIZES = [[1440, 900], [1024, 800], [390, 844], [844, 390]] as const;
test.use({ locale: 'cs-CZ', viewport: { width: 1440, height: 900 } });
const SNAPS = process.env.FP_SNAPS;
const snap = async (l: Locator, name: string): Promise<void> => { if (SNAPS) await l.screenshot({ path: join(SNAPS, `${name}.png`) }); };

/** The four lists: the page, the box they are in, one place of the list, how many show while shut. */
const LISTS = {
    main: { page: 'hub', box: '.sp-mainpl', item: '.sp-pls-i', shut: 3 },
    facts: { page: 'rod', box: '.sp-facts', item: '.sp-pls-i', shut: 3 },
    spans: { page: 'rod', box: '.sp-chart:has(.sp-bar-row--place)', item: '.sp-bar-row--place', shut: 6 },
    timeline: { page: 'tl', box: '.sp-tl-over', item: '.sp-tl-lab--pl', shut: 6 },
} as const;
type Name = keyof typeof LISTS;
const NAMES = Object.keys(LISTS) as Name[];

/** What shows of a list, and what of it overlaps or leaves the window. */
function measure(box: Element, item: string) {
    const vis = (e: Element): boolean => e.getClientRects().length > 0;
    const items = [...box.querySelectorAll<HTMLElement>(item)].filter(vis);
    const fold = box.querySelector<HTMLElement>('.sp-morepl > summary')!;
    // Lines of a wrapped name are boxes of their own.
    const boxes = [...items.map(e => ({ t: e.textContent!, r: [...e.getClientRects()] })), { t: 'fold', r: [...fold.getClientRects()] },
        ...[...box.querySelectorAll('.sp-pls-end, .sp-ticks, .sp-tl-note')].filter(vis).map(e => ({ t: e.className, r: [...e.getClientRects()] }))];
    const overlaps: string[] = [];
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => {
        if (a.r.some(p => b.r.some(q => p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1))) overlaps.push(`${a.t} × ${b.t}`);
    }));
    const last = items[items.length - 1].getBoundingClientRect(), f = fold.getBoundingClientRect();
    const rows = box.querySelectorAll('.sp-tl-plot .sp-tl-r--pl');
    // The dot before the map stays on the fold's line: the fold is one line high.
    const foldLines = fold.parentElement!.getBoundingClientRect().height / f.height;
    return {
        shown: items.length, foldLines, label: fold.innerText.trim(), overlaps: overlaps.slice(0, 5),
        // The fold stands at the end of the list.
        foldLast: f.top >= last.bottom - 2 || (f.left >= last.right - 1 && f.bottom > last.top),
        out: boxes.filter(b => b.r.some(r => r.right > window.innerWidth + 0.5 || r.left < -0.5)).map(b => b.t),
        sideways: document.documentElement.scrollWidth > window.innerWidth,
        // The timeline: each label beside its bar.
        apart: rows.length ? items.filter((e, i) => Math.abs(e.getBoundingClientRect().top - [...rows].filter(vis)[i].getBoundingClientRect().top) > 1).length : 0,
        bars: [...box.querySelectorAll<HTMLElement>('.sp-bar-row--place .sp-bar, .sp-tl-r--pl .sp-tl-bar')].filter(vis).filter(e => {
            const r = e.getBoundingClientRect(), p = e.parentElement!.getBoundingClientRect();
            return r.left < p.left - 1 || r.right > p.right + 4;
        }).length,
    };
}
const list = (page: Locator, name: Name): Locator => page.locator(LISTS[name].box).first();
const seen = (l: Locator, name: Name): Promise<ReturnType<typeof measure>> => l.evaluate(measure, LISTS[name].item);

function check(m: ReturnType<typeof measure>, name: Name, tag: string, open: boolean): void {
    if (open) expect(m.shown, tag).toBeGreaterThan(100); else expect(m.shown, tag).toBe(LISTS[name].shut);
    expect(m.overlaps, tag).toEqual([]);
    expect(m.out, tag).toEqual([]);
    expect(m.sideways, tag).toBe(false);
    expect(m.foldLast, tag).toBe(true);
    expect(m.foldLines, tag).toBeLessThan(1.5);
    expect(m.apart, tag).toBe(0);
    expect(m.bars, tag).toBe(0);
}

/** Shut, opened and shut again at every size. */
async function openAndShut(page: Page, l: Locator, name: Name, more: RegExp, less: string, sizes: ReadonlyArray<readonly [number, number]> = SIZES): Promise<void> {
    const fold = l.locator('.sp-morepl > summary');
    for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        const tag = `${name} ${width}`;
        const shut = await seen(l, name);
        check(shut, name, tag, false);
        expect(shut.label, tag).toMatch(more);
        await fold.click();
        const open = await seen(l, name);
        check(open, name, `${tag} open`, true);
        expect(open.label, tag).toBe(less);
        expect(open.shown, tag).toBe(LISTS[name].shut + Number(/\d+/.exec(shut.label)![0]));
        await fold.click();
        check(await seen(l, name), name, `${tag} shut again`, false);
    }
}

test.describe('"+ N more" places: the saved file', () => {
    for (const name of NAMES) {
        test(`${name}: opens and shuts, German, every width`, async ({ page }) => {
            await page.goto(`${de.url}#${de[LISTS[name].page]}`);
            const l = list(page.locator(`#${de[LISTS[name].page]}`), name);
            await openAndShut(page, l, name, /^\+ \d+ weitere$/, 'Weniger');
            await l.locator('.sp-morepl > summary').click();
            for (const w of [1440, 1024, 390]) { await page.setViewportSize({ width: w, height: 900 }); await snap(l, `${name}-soubor-${w}`); }
        });

        test(`${name}: without JavaScript; on paper short though opened`, async ({ browser }) => {
            const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1024, height: 900 } });
            const page = await ctx.newPage();
            await page.goto(`${cs.url}#${cs[LISTS[name].page]}`);
            const l = list(page.locator(`#${cs[LISTS[name].page]}`), name);
            await openAndShut(page, l, name, /^\+ \d+ dalších$/, 'Méně', [[1024, 900], [390, 844]]);
            await l.locator('.sp-morepl > summary').click();
            await page.setViewportSize({ width: 718, height: 1000 });
            await page.emulateMedia({ media: 'print' });
            const paper = await seen(l, name);
            check(paper, name, 'print', false);
            expect(paper.label).toMatch(/^\+ \d+ dalších$/);
            await snap(l, `${name}-tisk`);
            await ctx.close();
        });
    }

    test('an opened place of the header is a link to the map', async ({ page }) => {
        await page.goto(`${cs.url}#${cs.rod}`);
        const facts = list(page.locator(`#${cs.rod}`), 'facts');
        await facts.locator('.sp-morepl > summary').click();
        const link = facts.locator('.sp-rest a.sp-place').nth(40);
        await expect(link).toBeVisible();
        await link.click();
        await expect(page.locator('.sp-page--map')).toBeVisible();
    });

    test('the timeline: a century chosen zooms the opened rows too', async ({ page }) => {
        await page.goto(`${cs.url}#${cs.tl}`);
        const over = list(page.locator(`#${cs.tl}`), 'timeline');
        await over.locator('.sp-morepl > summary').click();
        const bars = over.locator('.sp-rest .sp-tl-bar');
        const before = await bars.evaluateAll(els => els.filter(e => e.getClientRects().length).length);
        await page.locator(`#${cs.tl} [data-tl-c="19"]`).click();
        const after = await bars.evaluateAll(els => els.filter(e => e.getClientRects().length).length);
        expect(after).toBeGreaterThan(0);
        expect(after).toBeLessThan(before);
    });
});

/** The four lists of the pages opened in the window (`page` shows the tree). */
async function windowLists(page: Page, tag: string): Promise<void> {
    await page.evaluate(founder => window.Strom.UI.openTreePagesForPerson(founder), fx.founder);
    const win = page.locator('#person-page-modal .pp-body');
    for (const name of ['facts', 'spans'] as const) {
        const l = list(win, name);
        await expect(l).toBeVisible();
        await openAndShut(page, l, name, /^\+ \d+ dalších$/, 'Méně');
        await l.locator('.sp-morepl > summary').click();
        for (const w of [1440, 390]) { await page.setViewportSize({ width: w, height: 900 }); await snap(l, `${name}-${tag}-${w}`); }
    }
    await win.locator('.sp-tl-go button').click();
    await openAndShut(page, list(win, 'timeline'), 'timeline', /^\+ \d+ dalších$/, 'Méně');
    await page.evaluate(() => window.Strom.UI.openTreePages());
    await expect(list(win, 'main')).toBeVisible();
    await openAndShut(page, list(win, 'main'), 'main', /^\+ \d+ dalších$/, 'Méně');
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await list(win, 'main').locator('.sp-morepl > summary').click();
    await snap(list(win, 'main'), `main-${tag}-tmavy`);
}

test('the app\'s window', async ({ page }) => {
    await openApp(page);
    await page.evaluate(async ({ data, founder }) => {
        await window.Strom.DataManager.importAsNewTree(data, 'Lhoteckých');
        window.Strom.TreeRenderer.setFocus(founder);
        await window.Strom.TreeRenderer.renderAsync();
    }, { data: fx.data, founder: fx.founder });
    await windowLists(page, 'okno');
});

test('a gift\'s app', async ({ page, browser }) => {
    await openApp(page);
    const html = await page.evaluate(async data => (await window.Strom.AppExporter.buildFocusAppBlob(data, { treeName: 'Lhoteckých' })).text(), fx.data);
    const path = join(dir, 'gift.html');
    writeFileSync(path, html);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'cs-CZ' });
    const gift = await ctx.newPage();
    await seedResearchPromoSeen(gift);
    await seedWhatsNewSeen(gift);
    await seedSetting(gift, 'onThisDay', false);
    await seedBrowseStartSeen(gift);
    await gift.goto(pathToFileURL(path).href);
    await expect(gift.locator('.person-card').first()).toBeVisible();
    await windowLists(gift, 'darek');
    await ctx.close();
});
