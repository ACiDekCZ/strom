/**
 * The family pages' saved file (spec 026 §0.2, §0.5, §8): built from the
 * fictional sample tree and opened as a file — the introduction without a
 * hash, a link shows its page alone, the browser's Back goes page by page,
 * an anchor inside a person page lands, without the script the contents of
 * the file and every page under the other, no sideways scrolling at 390 px,
 * the system's dark scheme and print of the shown page only; a family's page
 * (spec 026 §2): the person page's card, the other marriage and back, a
 * child's card to the child's family, no page and no names for a couple of
 * two protected living, the partners' cards under each other on a phone and
 * beside each other on a phone held sideways, the dark scheme; families as a
 * section only: no family page, the blocks on the person's page.
 * Invented names only.
 */

import { test, expect, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildPageSet, PageSet } from '../src/family-pages';
import { buildPageSetFilesAsync, buildPageSetHtml } from '../src/family-pages-html';
import { buildZip } from '../src/zip';
import { buildLineages, rods } from '../src/lineage';
import { familyPagesFixture, FP_NOW } from '../src/__tests__/helpers/family-pages-fixture';
import { crowdedMapFixture } from '../src/__tests__/helpers/crowded-map-fixture';

const dir = mkdtempSync(join(tmpdir(), 'strom-family-pages-'));

function saveSet(name: string, set: PageSet): string {
    const file = join(dir, name);
    writeFileSync(file, buildPageSetHtml(set), 'utf-8');
    return pathToFileURL(file).href;
}

const { data, ids, unions } = familyPagesFixture();
const rodIds = rods(buildLineages(data)).filter(r => !r.small).map(r => r.id);
const set = buildPageSet(data, { kind: 'rods', rods: rodIds }, { lang: 'cs', now: FP_NOW });
const url = saveSet('Rody.html', set);
/** The same lineages without the places' positions: no map, the places lead to the index of places. */
const urlNoGeo = saveSet('Rody-bez-poloh.html', buildPageSet({ ...data, places: {} }, { kind: 'rods', rods: rodIds }, { lang: 'cs', now: FP_NOW }));
const josef = set.personSlug.get(ids.josef)!;
const rodFisek = set.rodSlug.get(rodIds[0])!;
const f9 = set.familySlug.get(unions.f9)!;
const f10 = set.familySlug.get(unions.f10)!;
/** Jan (1847) and Rosálie: the family of Josef and Anna's eldest son. */
const janRosalie = set.familySlug.get(Object.values(data.partnerships).find(u => u.person1Id === 'jan1847')!.id)!;

/** Slugs of the sections on the screen. */
async function shown(page: Page): Promise<string[]> {
    return page.locator('section.sp-page').evaluateAll(els => els.filter(e => getComputedStyle(e).display !== 'none').map(e => e.id));
}

test.describe('family pages file', () => {
    test('the introduction without a hash; a link shows its page alone; Back goes page by page; the title follows', async ({ page }) => {
        await page.goto(url);
        await expect.poll(() => shown(page)).toEqual(['uvod']);
        await expect(page).toHaveTitle('Rody Fíšek, Řepík a Kvapil');
        await expect(page.locator('nav.sp-toc-file')).toBeHidden();
        await page.locator(`#uvod a.sp-card[href="#${rodFisek}"]`).click();
        await expect.poll(() => shown(page)).toEqual([rodFisek]);
        await expect(page).toHaveTitle('Rod Fíšek');
        // The children of a union start folded with the script.
        expect(await page.locator(`#${rodFisek} details.sp-kids[open]`).count()).toBe(0);
        // Deep in the lineage, a person's link: the page from its top.
        const link = page.locator(`#${rodFisek} .sp-row-main a.pp-link[href="#${josef}"]`).first();
        await link.scrollIntoViewIfNeeded();
        await link.click();
        await expect.poll(() => shown(page)).toEqual([josef]);
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
        await page.goBack();
        await expect.poll(() => shown(page)).toEqual([rodFisek]);
        await page.goBack();
        await expect.poll(() => shown(page)).toEqual(['uvod']);
        expect(new URL(page.url()).hash).toBe('');
    });

    test('an anchor inside a person page opens the page and lands on it; an unknown hash is the introduction', async ({ page }) => {
        await page.goto(`${url}#${josef}--pp-sec-family`);
        await expect.poll(() => shown(page)).toEqual([josef]);
        await expect(page.locator(`[id="${josef}--pp-sec-family"]`)).toBeInViewport();
        await page.goto(`${url}#nothing-here`);
        await expect.poll(() => shown(page)).toEqual(['uvod']);
    });

    test('a person page\'s chronology says the relation before the name, muted; the husband and a son of one name by their birth years (spec 164 §12)', async ({ page }) => {
        const anna = set.personSlug.get(ids.anna)!;
        await page.goto(`${url}#${anna}`);
        await expect.poll(() => shown(page)).toEqual([anna]);
        const rows = page.locator(`[id="${anna}"] .pp-row .pp-t`);
        await expect(rows.filter({ hasText: 'Sňatek — manžel Josef Fíšek (* 1820)' })).toHaveCount(1);
        await expect(rows.filter({ hasText: 'Narodil se syn Josef Fíšek (* 1862)' })).toHaveCount(1);
        await expect(rows.filter({ hasText: 'Zemřel syn Josef Fíšek (* 1862, 1 rok)' })).toHaveCount(1);
        const died = rows.filter({ hasText: 'Zemřela dcera Rosálie Fíšková (2 roky)' });
        await expect(died.locator('.ev-rel')).toHaveText(['dcera', '(2 roky)']);
        // On an own row the relation is muted beside the name (the children's rows are muted whole).
        const married = rows.filter({ hasText: 'Sňatek — manžel' });
        const [rel, name] = await Promise.all([
            married.locator('.ev-rel').first().evaluate(el => getComputedStyle(el).color),
            married.locator('.pp-link').first().evaluate(el => getComputedStyle(el).color),
        ]);
        expect(rel).not.toBe(name);
    });

    test('without the script: the contents of the file first, every page under the other, the folds open', async ({ browser }) => {
        const ctx = await browser.newContext({ javaScriptEnabled: false });
        const page = await ctx.newPage();
        await page.goto(url);
        await expect(page.locator('nav.sp-toc-file')).toBeVisible();
        await expect(page.locator(`nav.sp-toc-file a[href="#${josef}"]`)).toBeVisible();
        const all = await page.locator('section.sp-page').count();
        expect((await shown(page)).length).toBe(all);
        expect(await page.locator(`#${rodFisek} details.sp-kids:not([open])`).count()).toBe(0);
        await ctx.close();
    });

    test('a phone at 390 px: no sideways scrolling on the hub, a lineage and a person; the breadcrumb is "‹ the page above"', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        for (const slug of ['', rodFisek, josef]) {
            await page.goto(slug ? `${url}#${slug}` : url);
            await expect.poll(() => shown(page)).toEqual([slug || 'uvod']);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        }
        const crumbs = page.locator(`#${josef} nav.sp-crumbs`);
        await expect(crumbs.locator('.sp-crumb-back')).toBeVisible();
        await expect(crumbs.locator('[aria-current]')).toBeHidden();
    });

    test('wider than a phone the breadcrumb is the whole path without "‹ the page above", which would repeat its first item (1101)', async ({ page }) => {
        for (const [w, h] of [[1440, 900], [1024, 768], [844, 390]] as const) {
            await page.setViewportSize({ width: w, height: h });
            await page.goto(`${url}#${f9}`);
            await expect.poll(() => shown(page)).toEqual([f9]);
            const crumbs = page.locator(`#${f9} nav.sp-crumbs`);
            await expect(crumbs.locator('.sp-crumb-back'), `${w}×${h}`).toBeHidden();
            await expect(crumbs.locator('a.sp-crumb').first(), `${w}×${h}`).toBeVisible();
            await expect(crumbs.locator('[aria-current]'), `${w}×${h}`).toBeVisible();
            // What is shown names each page once: "Rod Fíšek › Josef a Anna".
            const seen = await crumbs.evaluate(nav => [...nav.children].filter(e => getComputedStyle(e).display !== 'none').map(e => e.textContent!.trim()));
            expect(seen.filter(t => t !== '›'), `${w}×${h}`).toEqual([...new Set(seen.filter(t => t !== '›'))]);
            expect(seen.some(t => t.startsWith('‹')), `${w}×${h}`).toBe(false);
        }
    });

    test('the system\'s dark scheme darkens the paper; print shows the current page only, without breadcrumbs, with the file\'s footer', async ({ page }) => {
        await page.emulateMedia({ colorScheme: 'dark' });
        await page.goto(`${url}#${rodFisek}`);
        await expect.poll(() => shown(page)).toEqual([rodFisek]);
        expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(44, 42, 36)');
        await page.emulateMedia({ media: 'print', colorScheme: 'dark' });
        expect(await shown(page)).toEqual([rodFisek]);
        expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(255, 255, 255)');
        await expect(page.locator(`#${rodFisek} nav.sp-crumbs`)).toBeHidden();
        await expect(page.locator('.sp-print-foot')).toBeVisible();
        await expect(page.locator('.sp-print-foot')).toHaveText('Rody-Fisek-Repik-Kvapil.html · vytištěna jen tato stránka');
    });
});

/** The partners' cards of a family's page: their boxes. */
async function partnerBoxes(page: Page, slug: string): Promise<{ x: number; y: number; w: number; h: number }[]> {
    return page.locator(`#${slug} .sp-partner`).evaluateAll(els => els.map(e => {
        const r = e.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
    }));
}

test.describe('family pages file: a family\'s page', () => {
    test('the person page\'s card opens the family; the other marriage and back; a child\'s card leads to the child\'s family', async ({ page }) => {
        await page.goto(`${url}#${josef}`);
        await expect.poll(() => shown(page)).toEqual([josef]);
        await page.locator(`#${josef} a.sp-famcard[href="#${f9}"]`).click();
        await expect.poll(() => shown(page)).toEqual([f9]);
        await expect(page).toHaveTitle('Josef Fíšek a Anna Kvapilová');
        await expect(page.locator(`#${f9} .sp-h1`)).toHaveText('Josef Fíšek ⚭ Anna Kvapilová');
        await expect(page.locator(`#${f9} .sp-partner`)).toHaveCount(2);
        await expect(page.locator(`#${f9} .sp-kidcard`)).toHaveCount(7);
        // Josef's second marriage and back.
        await page.locator(`#${f9} .sp-other a.pp-link[href="#${f10}"]`).click();
        await expect.poll(() => shown(page)).toEqual([f10]);
        await expect(page.locator(`#${f10} .sp-h1`)).toHaveText('Josef Fíšek ⚭ Terezie Lhotáková');
        await page.locator(`#${f10} .sp-other a.pp-link[href="#${f9}"]`).click();
        await expect.poll(() => shown(page)).toEqual([f9]);
        // The eldest son's card: his own family.
        const note = page.locator(`#${f9} .sp-kid-note a.pp-link[href="#${janRosalie}"]`);
        await expect(note).toHaveText('→ rodina Jan a Rosálie');
        await note.click();
        await expect.poll(() => shown(page)).toEqual([janRosalie]);
        await expect(page.locator(`#${janRosalie} .sp-h1`)).toHaveText('Jan Fíšek ⚭ Rosálie Hrabánková');
        await page.goBack();
        await expect.poll(() => shown(page)).toEqual([f9]);
    });

    test('a couple of two protected living: no page, no link to one and no names in the file', async ({ page }) => {
        expect(set.familySlug.has(unions.f24)).toBe(false);
        await page.goto(url);
        await expect.poll(() => shown(page)).toEqual(['uvod']);
        const text = await page.evaluate(() => document.body.textContent ?? '');
        expect(text).not.toMatch(/\bEva\b/);
        expect(text).not.toContain('Petr Řepík');
        // Jaroslav and Jana's page: Eva only under the protected name, without a link.
        const jj = set.familySlug.get(unions.jaroslavJana)!;
        await page.goto(`${url}#${jj}`);
        await expect.poll(() => shown(page)).toEqual([jj]);
        const kids = page.locator(`#${jj} .sp-kidcard`);
        await expect(kids).toHaveCount(2);
        await expect(kids.first().locator('a')).toHaveCount(0);
        expect(await page.locator('section.sp-page[id^="rodina-"]').evaluateAll(els => els.filter(e => /Petr|\bEva\b/.test(e.textContent ?? '')).length)).toBe(0);
    });

    test('a phone at 390 px: the partners\' cards under each other, no sideways scrolling', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        for (const slug of [f9, f10]) {
            await page.goto(`${url}#${slug}`);
            await expect.poll(() => shown(page)).toEqual([slug]);
            const [a, b] = await partnerBoxes(page, slug);
            expect(b.y).toBeGreaterThanOrEqual(a.y + a.h);
            expect(Math.abs(a.x - b.x)).toBeLessThan(1);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        }
    });

    test('a phone held sideways (844×390): the partners\' cards beside each other, no sideways scrolling', async ({ page }) => {
        await page.setViewportSize({ width: 844, height: 390 });
        await page.goto(`${url}#${f9}`);
        await expect.poll(() => shown(page)).toEqual([f9]);
        const [a, b] = await partnerBoxes(page, f9);
        expect(Math.abs(a.y - b.y)).toBeLessThan(1);
        expect(b.x).toBeGreaterThanOrEqual(a.x + a.w);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(844);
    });

    test('a union\'s children on a lineage page are a line "Name, Name", not cards: in the window, dark and print (1102)', async ({ page }) => {
        await page.goto(`${url}#${rodFisek}`);
        await expect.poll(() => shown(page)).toEqual([rodFisek]);
        const fold = page.locator(`#${rodFisek} details.sp-kids`).filter({ has: page.locator('.sp-kid ~ .sp-kid') }).first();
        await fold.evaluate(d => { (d as HTMLDetailsElement).open = true; });
        const look = () => fold.locator('.sp-kid-list').evaluate(list => {
            const kids = [...list.querySelectorAll<HTMLElement>('.sp-kid')];
            return {
                displays: [...new Set(kids.map(k => getComputedStyle(k).display))],
                borders: [...new Set(kids.map(k => getComputedStyle(k).borderTopWidth))],
                text: list.textContent ?? '',
            };
        });
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            const l = await look();
            expect(l.displays).toEqual(['inline']);
            expect(l.borders).toEqual(['0px']);
            expect(l.text).toMatch(/\S, \S/);
            expect(l.text).not.toMatch(/\s,/);
        }
        await page.emulateMedia({ media: 'print' });
        const p = await look();
        expect(p.displays).toEqual(['inline']);
        expect(p.borders).toEqual(['0px']);
    });

    test('the system\'s dark scheme: the paper and the tinted child who died young darken', async ({ page }) => {
        const tint = () => page.locator(`#${f9} .sp-kidcard--young`).first().evaluate(e => getComputedStyle(e).backgroundColor);
        await page.goto(`${url}#${f9}`);
        await expect.poll(() => shown(page)).toEqual([f9]);
        const light = await tint();
        await page.emulateMedia({ colorScheme: 'dark' });
        expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(44, 42, 36)');
        const dark = await tint();
        expect(dark).not.toBe(light);
        const lum = (c: string) => c.match(/\d+/g)!.slice(0, 3).map(Number).reduce((x, y) => x + y, 0);
        expect(lum(dark)).toBeLessThan(lum(light));
    });

    test('families as a section only: no family page, no link to one; the person\'s page carries the blocks', async ({ page }) => {
        const sectionSet = buildPageSet(data, { kind: 'rods', rods: rodIds }, { lang: 'cs', now: FP_NOW, families: 'section' });
        const sectionUrl = saveSet('Rody-oddil.html', sectionSet);
        const slug = sectionSet.personSlug.get(ids.josef)!;
        await page.goto(`${sectionUrl}#${slug}`);
        await expect.poll(() => shown(page)).toEqual([slug]);
        await expect(page.locator('section.sp-page--family')).toHaveCount(0);
        await expect(page.locator('section.sp-page[id^="rodina-"]')).toHaveCount(0);
        await expect(page.locator('a[href^="#rodina-"]')).toHaveCount(0);
        await expect(page.locator(`#${slug} .sp-famcard`)).toHaveCount(0);
        // The parents and both marriages as blocks of Josef's page.
        await expect(page.locator(`#${slug} .sp-oddil`)).toHaveCount(3);
        await expect(page.locator(`#${slug} .sp-oddil-t`, { hasText: '⚭ 1876 Terezie Lhotáková' })).toBeVisible();
    });
});

/** Rows of the search's results (names). */
async function results(page: Page): Promise<string[]> {
    return page.locator('#sp-results .sp-res-n').allTextContents();
}

test.describe('family pages file: the bar and the search (§3.1, §3.4)', () => {
    test('opened with an address of a page or an anchor in it, the place lands below the sticky bar, not under it (1101)', async ({ page }) => {
        /** How far the element's top stands below the bar's bottom (negative: under the bar). */
        const below = (sel: string) => page.evaluate((sel) => {
            const bar = document.querySelector('.sp-fbar')!.getBoundingClientRect();
            return Math.round(document.querySelector(sel)!.getBoundingClientRect().top - bar.bottom);
        }, sel);
        for (const [w, h] of [[1440, 900], [390, 844], [844, 390]]) {
            await page.setViewportSize({ width: w, height: h });
            for (const slug of [josef, rodFisek, f10, 'rejstrik-osoby']) {
                await page.goto('about:blank');
                await page.goto(`${url}#${slug}`);
                await expect.poll(() => shown(page)).toEqual([slug]);
                expect(await below(`[id="${slug}"] nav.sp-crumbs`), `${w}×${h} ${slug}`).toBeGreaterThanOrEqual(0);
                expect(await page.evaluate(() => window.scrollY), `${w}×${h} ${slug} at the top`).toBe(0);
            }
            if (w <= 844) {
                // The Menu panel pushes the page down, it does not slide over it.
                await page.goto('about:blank');
                await page.goto(`${url}#${rodFisek}`);
                await expect.poll(() => shown(page)).toEqual([rodFisek]);
                await page.locator('.sp-fbar-menu').click();
                await expect(page.locator('.sp-menu')).toBeVisible();
                expect(await below(`[id="${rodFisek}"] nav.sp-crumbs`), `${w}×${h} menu`).toBeGreaterThanOrEqual(0);
            }
            await page.goto('about:blank');
            await page.goto(`${url}#${josef}--pp-sec-family`);
            await expect.poll(() => shown(page)).toEqual([josef]);
            expect(await below(`[id="${josef}--pp-sec-family"]`), `${w}×${h} anchor`).toBeGreaterThanOrEqual(0);
        }
    });

    test('a prefix without diacritics, the form Fischek first, a birth surname; the living "eva" finds nothing; Escape brings the page back, the address unchanged', async ({ page }) => {
        await page.goto(`${url}#${rodFisek}`);
        await expect.poll(() => shown(page)).toEqual([rodFisek]);
        await page.evaluate(() => window.scrollTo(0, 400));
        const q = page.locator('.sp-fbar .sp-q');
        await expect(q).toBeVisible();
        await expect(page.locator('.sp-fbar-lupa')).toBeHidden();
        await expect(page.locator('.sp-fbar-nav a', { hasText: 'Rejstřík' })).toBeVisible();
        await expect(page.locator('.sp-fbar-nav a', { hasText: 'Mapa obcí' })).toBeVisible();
        await q.fill('fis');
        await expect(page.locator('#sp-results')).toBeVisible();
        await expect.poll(() => shown(page)).toEqual([]);
        expect(await results(page)).toContain('Jan Fíšek');
        expect((await results(page)).length).toBe(10);
        await expect(page.locator('#sp-results .sp-res-more')).toContainText('v rejstříku →');
        await q.fill('josef fisek');
        await expect.poll(() => results(page)).toContain('Josef Fíšek');
        await q.fill('fischek');
        await expect.poll(async () => (await results(page))[0]).toBe('Martin Fischek');
        await q.fill('vrbatkova');
        await expect.poll(() => results(page)).toContain('Terezie Lhotáková');
        await q.fill('eva');
        await expect(page.locator('#sp-results .sp-res-none-t')).toHaveText('Pro „eva“ se nic nenašlo.');
        await expect(page.locator('#sp-results .sp-res-hint')).toContainText('Jména žijících osob jsou chráněná.');
        await expect(page.locator('#sp-results a', { hasText: 'Rejstřík osob →' })).toHaveAttribute('href', '#rejstrik-osoby');
        expect(new URL(page.url()).hash).toBe(`#${rodFisek}`);
        await q.press('Escape');
        await expect(page.locator('#sp-results')).toBeHidden();
        await expect.poll(() => shown(page)).toEqual([rodFisek]);
        await expect(q).toHaveValue('');
        expect(await page.evaluate(() => window.scrollY)).toBe(400);
        expect(new URL(page.url()).hash).toBe(`#${rodFisek}`);
        // A result leads to the person's page and closes the search.
        await q.fill('martin fis');
        await page.locator('#sp-results a.sp-res-n', { hasText: 'Martin Fischek' }).click();
        await expect.poll(() => shown(page)).toEqual([set.personSlug.get('martin' as never)!]);
        await expect(page.locator('#sp-results')).toBeHidden();
        await expect(q).toHaveValue('');
    });

    test('a phone at 390 px: the name, the magnifier and Menu; the magnifier turns the bar into the field, Cancel back; Menu\'s panel leads to an index', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(url);
        const bar = page.locator('.sp-fbar');
        await expect(bar.locator('.sp-fbar-home')).toBeVisible();
        await expect(bar.locator('.sp-q')).toBeHidden();
        await expect(bar.locator('.sp-fbar-nav')).toBeHidden();
        const lupa = bar.locator('.sp-fbar-lupa');
        const box = (await lupa.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        await lupa.click();
        await expect(bar.locator('.sp-q')).toBeVisible();
        await expect(bar.locator('.sp-q')).toBeFocused();
        await expect(bar.locator('.sp-fbar-home')).toBeHidden();
        expect(await bar.locator('.sp-q').evaluate(e => getComputedStyle(e).fontSize)).toBe('16px');
        await bar.locator('.sp-q').fill('kvapil');
        await expect.poll(() => results(page)).toContain('Anna Kvapilová');
        await bar.locator('.sp-fbar-cancel').click();
        await expect(bar.locator('.sp-q')).toBeHidden();
        await expect(bar.locator('.sp-fbar-home')).toBeVisible();
        await expect.poll(() => shown(page)).toEqual(['uvod']);
        // Menu: the panel under the bar, rows of 48 px, the map last.
        const menuBtn = bar.locator('.sp-fbar-menu');
        await menuBtn.click();
        await expect(menuBtn).toHaveAttribute('aria-expanded', 'true');
        const items = bar.locator('.sp-menu .sp-menu-a');
        await expect(items).toHaveText(['Úvod', 'Osoby', 'Rodiny', 'Příjmení', 'Obce', 'Mapa obcí']);
        expect((await items.first().boundingBox())!.height).toBeGreaterThanOrEqual(48);
        await expect(items.first()).toHaveAttribute('aria-current', 'page');
        await items.filter({ hasText: 'Obce' }).click();
        await expect.poll(() => shown(page)).toEqual(['rejstrik-obce']);
        await expect(bar.locator('.sp-menu')).toBeHidden();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });

    test('a phone held sideways (844×390): the magnifier and Menu as on a phone', async ({ page }) => {
        await page.setViewportSize({ width: 844, height: 390 });
        await page.goto(url);
        await expect(page.locator('.sp-fbar-lupa')).toBeVisible();
        await expect(page.locator('.sp-fbar-menu')).toBeVisible();
        await expect(page.locator('.sp-fbar .sp-q')).toBeHidden();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });

    test('without the script no bar; in print neither the bar nor the results', async ({ browser, page }) => {
        const ctx = await browser.newContext({ javaScriptEnabled: false });
        const noJs = await ctx.newPage();
        await noJs.goto(url);
        await expect(noJs.locator('.sp-fbar')).toBeHidden();
        await ctx.close();
        await page.goto(url);
        await page.locator('.sp-fbar .sp-q').fill('fis');
        await page.emulateMedia({ media: 'print' });
        await expect(page.locator('.sp-fbar')).toBeHidden();
        await expect(page.locator('#sp-results')).toBeHidden();
    });
});

test.describe('family pages file: the indexes (§3.5)', () => {
    test('the tabs; the alphabet filters the people, the address unchanged; places unfold their people; the lineage header\'s place opens its row', async ({ page }) => {
        await page.goto(`${url}#rejstrik-osoby`);
        await expect.poll(() => shown(page)).toEqual(['rejstrik-osoby']);
        await expect(page.locator('.sp-fbar-nav a', { hasText: 'Rejstřík' })).toHaveAttribute('aria-current', 'page');
        const sec = page.locator('#rejstrik-osoby');
        await expect(sec.locator('.sp-tab')).toHaveText(['Osoby', 'Rodiny', 'Příjmení', 'Obce']);
        const groups = sec.locator('.sp-ix-group');
        const all = await groups.count();
        expect(all).toBeGreaterThan(3);
        await sec.locator('.sp-letter', { hasText: /^K$/ }).click();
        await expect(sec.locator('.sp-ix-group:visible')).toHaveCount(1);
        await expect(sec.locator('.sp-ix-group:visible .sp-ix-letter')).toHaveText('K');
        await expect(sec.locator('.sp-letter', { hasText: /^K$/ })).toHaveAttribute('aria-current', 'true');
        expect(new URL(page.url()).hash).toBe('#rejstrik-osoby');
        await sec.locator('.sp-letter', { hasText: 'Vše' }).click();
        await expect(sec.locator('.sp-ix-group:visible')).toHaveCount(all);
        // The protected by the protected name, without a link.
        await expect(sec.locator('.sp-ix-row a', { hasText: 'Eva' })).toHaveCount(0);
        // Families: only those with a page.
        await sec.locator('.sp-tab', { hasText: 'Rodiny' }).click();
        await expect.poll(() => shown(page)).toEqual(['rejstrik-rodiny']);
        await expect(page.locator(`#rejstrik-rodiny a[href="#${f9}"]`)).toHaveCount(1);
        // Places: folded; a row unfolds its people.
        await page.locator('#rejstrik-rodiny .sp-tab', { hasText: 'Obce' }).click();
        const capkov = page.locator('#rejstrik-obce--o-1');
        await expect(capkov.locator('.sp-ix-sum')).toContainText(/Čapkov · ~?\d{4}–\d{4} · \d+ osob/);
        await expect(capkov).not.toHaveAttribute('open', '');
        await capkov.locator('.sp-ix-sum').click();
        await expect(capkov.locator('.sp-ix-sub a', { hasText: 'Josef Fíšek' }).first()).toBeVisible();
        await capkov.locator('.sp-ix-sum').click();
        // From the lineage's header, without positions (no map): the places index with the place's row unfolded.
        await page.goto(`${urlNoGeo}#${rodFisek}`);
        await page.locator(`#${rodFisek} a.sp-place`, { hasText: 'Kvasín' }).click();
        await expect.poll(() => shown(page)).toEqual(['rejstrik-obce']);
        const row = page.locator(`#${new URL(page.url()).hash.slice(1)}`);
        await expect(row).toHaveAttribute('open', '');
        await expect(row.locator('.sp-ix-n')).toHaveText('Kvasín');
    });

    test('390 px and the dark scheme: the bar and the index on dark surfaces, no sideways scrolling', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.emulateMedia({ colorScheme: 'dark' });
        await page.goto(`${url}#rejstrik-osoby`);
        await expect.poll(() => shown(page)).toEqual(['rejstrik-osoby']);
        const lum = (rgb: string): number => { const [r, g, b] = rgb.match(/\d+/g)!.map(Number); return (r + g + b) / 3; };
        expect(lum(await page.locator('.sp-fbar').evaluate(e => getComputedStyle(e).backgroundColor))).toBeLessThan(80);
        expect(lum(await page.locator('.sp-ix-letter').first().evaluate(e => getComputedStyle(e).color))).toBeGreaterThan(150);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        // The tabs scroll within their row on a narrow screen.
        const tabs = page.locator('#rejstrik-osoby .sp-tabs');
        expect(await tabs.evaluate(e => e.getBoundingClientRect().right <= window.innerWidth + 1)).toBe(true);
    });
});

test.describe('family pages file: the light boxes (§3.6)', () => {
    const lb = (page: Page, slug: string) => page.locator(`[id="${slug}--obr-1"]`);

    test('opening pushes --obr-, the browser\'s Back closes it and the page stays; ×, Escape and a click beside the image close it', async ({ page }) => {
        await page.goto(`${url}#${f9}`);
        await expect.poll(() => shown(page)).toEqual([f9]);
        const clip = page.locator(`#${f9} a.sp-clip`);
        await clip.scrollIntoViewIfNeeded();
        const y = await page.evaluate(() => window.scrollY);
        const before = await page.evaluate(() => history.length);
        await clip.click();
        expect(new URL(page.url()).hash).toBe(`#${f9}--obr-1`);
        await expect(lb(page, f9)).toBeVisible();
        await expect(lb(page, f9).locator('.sp-lb-hint')).toHaveText('Zavře se ×, klávesou Esc, klepnutím mimo obrázek nebo tlačítkem Zpět.');
        expect(await page.evaluate(() => history.length)).toBe(before + 1);
        // The browser's Back: closed, the same page where it was.
        await page.goBack();
        await expect(lb(page, f9)).toBeHidden();
        expect(new URL(page.url()).hash).toBe(`#${f9}`);
        await expect.poll(() => shown(page)).toEqual([f9]);
        await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - y)).toBeLessThan(2);
        // ×: back where it was opened.
        await clip.click();
        await expect(lb(page, f9)).toBeVisible();
        await lb(page, f9).locator('.pp-lb-close').click();
        await expect(lb(page, f9)).toBeHidden();
        await expect.poll(() => new URL(page.url()).hash).toBe(`#${f9}`);
        // Escape.
        await clip.click();
        await expect(lb(page, f9)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(lb(page, f9)).toBeHidden();
        await expect.poll(() => new URL(page.url()).hash).toBe(`#${f9}`);
        // A click beside the image (the hint's row).
        await clip.click();
        await lb(page, f9).locator('.sp-lb-hint').click();
        await expect(lb(page, f9)).toBeHidden();
        await expect.poll(() => new URL(page.url()).hash).toBe(`#${f9}`);
        expect(await page.evaluate(() => history.length)).toBe(before + 1);
        await expect.poll(() => shown(page)).toEqual([f9]);
    });

    test('a link with --obr-N opens its page and the image; × replaces the address with the page', async ({ page }) => {
        await page.goto(`${url}#${f9}--obr-1`);
        await expect.poll(() => shown(page)).toEqual([f9]);
        await expect(lb(page, f9)).toBeVisible();
        const before = await page.evaluate(() => history.length);
        await lb(page, f9).locator('.pp-lb-close').click();
        await expect(lb(page, f9)).toBeHidden();
        expect(new URL(page.url()).hash).toBe(`#${f9}`);
        expect(await page.evaluate(() => history.length)).toBe(before);
        await expect.poll(() => shown(page)).toEqual([f9]);
        // A person page's image (the portrait, prefixed by the page's slug).
        await page.goto(`${url}#${josef}`);
        await page.locator(`#${josef} a.pp-portrait`).click();
        expect(new URL(page.url()).hash).toBe(`#${josef}--obr-p`);
        await expect(page.locator(`[id="${josef}--obr-p"]`)).toBeVisible();
        await page.goBack();
        await expect(page.locator(`[id="${josef}--obr-p"]`)).toBeHidden();
        await expect.poll(() => shown(page)).toEqual([josef]);
    });
});

test.describe('family pages file: the map of places (§3.7)', () => {
    test('the bar leads to the map; its points; a point selects its row with the people; a lineage header\'s place selects it', async ({ page }) => {
        await page.goto(url);
        await page.locator('.sp-fbar-nav a[data-sp-nav="map"]').click();
        await expect.poll(() => shown(page)).toEqual([set.mapSlug]);
        await expect(page.locator('.sp-fbar-nav a[data-sp-nav="map"]')).toHaveAttribute('aria-current', 'page');
        const map = page.locator(`#${set.mapSlug}`);
        const points = map.locator('.pp-map-pt');
        expect(await points.count()).toBeGreaterThanOrEqual(3);
        await expect(points.first()).toBeVisible();
        // No row of a protected living person.
        await expect(map.locator('.sp-map-who', { hasText: /\bEva\b|Petr/ })).toHaveCount(0);
        const row = map.locator('li.pp-map-row[data-pp-map-place="capkov"]');
        await expect(row.locator('.sp-map-people')).toBeHidden();
        await map.locator('.pp-map-pt[data-pp-map-place="capkov"]').click();
        await expect(row).toHaveClass(/is-sel/);
        await expect(row.locator('.sp-map-people')).toBeVisible();
        await expect(row.locator('.sp-map-who a', { hasText: 'Josef Fíšek' }).first()).toBeVisible();
        // A person of the row opens the person's page.
        await row.locator(`.sp-map-who a[href="#${josef}"]`).click();
        await expect.poll(() => shown(page)).toEqual([josef]);
        // From the lineage's header: the map with the place selected.
        await page.goto(`${url}#${rodFisek}`);
        await page.locator(`#${rodFisek} a.sp-place`, { hasText: 'Kvasín' }).click();
        await expect.poll(() => shown(page)).toEqual([set.mapSlug]);
        await expect(map.locator('li.pp-map-row[data-pp-map-place="kvasin"]')).toHaveClass(/is-sel/);
        await expect(map.locator('li.pp-map-row.is-sel')).toHaveCount(1);
    });

    test('a phone at 390 px: the map and its list without sideways scrolling', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`${url}#${set.mapSlug}`);
        await expect.poll(() => shown(page)).toEqual([set.mapSlug]);
        await expect(page.locator(`#${set.mapSlug} .pp-map-pt`).first()).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });

    test('legible in light and dark: the numbers on the points and pills contrast with their fill, the labels sit on a plate that hides the lines (1101)', async ({ page }) => {
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.goto(`${url}#${set.mapSlug}`);
            await expect.poll(() => shown(page)).toEqual([set.mapSlug]);
            const map = page.locator(`#${set.mapSlug} .pp-map`);
            await expect(map.locator('.pp-map-lb').first()).toBeVisible();
            const seen = await map.evaluate((m) => {
                const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
                const lum = (c: string) => {
                    const [r, g, b] = rgb(c).slice(0, 3).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
                    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
                };
                const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
                const pts = [...m.querySelectorAll<HTMLElement>('.pp-map-pt:not(.pp-map-pt--rel):not(.pp-map-cl--rel)')].filter(e => e.getClientRects().length);
                const labels = [...m.querySelectorAll<HTMLElement>('.pp-map-lb')].filter(e => e.getClientRects().length);
                return {
                    points: pts.length,
                    contrast: Math.min(...pts.map(e => ratio(getComputedStyle(e).color, getComputedStyle(e).backgroundColor))),
                    alpha: Math.min(...labels.map(e => { const c = rgb(getComputedStyle(e).backgroundColor); return c.length > 3 ? c[3] : 1; })),
                };
            });
            expect(seen.points, scheme).toBeGreaterThan(0);
            expect(seen.contrast, scheme).toBeGreaterThanOrEqual(4.5);
            expect(seen.alpha, scheme).toBeGreaterThanOrEqual(0.9);
        }
    });

    test('a crowded map: a cluster\'s pill shows the count in digits, its text whole and centred; no mark or label overlaps another or leaves the map at any width, in print or without JavaScript (1102, 1211)', async ({ page, browser }) => {
        const { data: crowdedData } = crowdedMapFixture();
        const crowdedRods = rods(buildLineages(crowdedData)).filter(r => !r.small).map(r => r.id);
        const crowdedSet = buildPageSet(crowdedData, { kind: 'rods', rods: crowdedRods }, { lang: 'de', now: FP_NOW });
        const crowdedUrl = saveSet('Rody-mapa.html', crowdedSet);
        const measure = (m: Element) => {
            const vis = (e: Element) => e.getClientRects().length > 0;
            const box = (e: Element) => e.getBoundingClientRect();
            const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
            const mb = box(m);
            const pills = [...m.querySelectorAll<HTMLElement>('.pp-map-cl')].filter(vis);
            const pts = [...m.querySelectorAll<HTMLElement>('.pp-map-pt:not(.pp-map-cl)')].filter(vis);
            const labels = [...m.querySelectorAll<HTMLElement>('.pp-map-lb')].filter(vis);
            const marks = [...pills, ...pts, ...labels];
            const overlaps: string[] = [];
            marks.forEach((a, i) => marks.slice(i + 1).forEach(b => { if (hit(box(a), box(b))) overlaps.push(`${a.textContent} × ${b.textContent}`); }));
            const outside = labels.filter(l => { const r = box(l); return r.left < mb.left - 0.5 || r.right > mb.right + 0.5 || r.top < mb.top - 0.5 || r.bottom > mb.bottom + 0.5; }).map(l => l.textContent);
            return {
                pills: pills.map(e => {
                    const range = document.createRange();
                    range.selectNodeContents(e.firstChild!);
                    const t = range.getBoundingClientRect(), r = box(e);
                    return {
                        text: e.textContent ?? '', title: e.title, clipped: e.scrollHeight > e.clientHeight || e.scrollWidth > e.clientWidth,
                        inside: t.left >= r.left - 0.5 && t.right <= r.right + 0.5, off: Math.abs((t.top + t.bottom) / 2 - (r.top + r.bottom) / 2),
                    };
                }),
                labels: labels.length, overlaps, outside,
                key: [...m.parentElement!.querySelectorAll('.pp-map-key')].some(vis),
                pick: [...m.parentElement!.querySelectorAll('.pp-map-pick')].some(vis),
                sideways: document.documentElement.scrollWidth > window.innerWidth,
            };
        };
        const check = (seen: Awaited<ReturnType<typeof measure>>, tag: string) => {
            expect(seen.pills.length, tag).toBeGreaterThanOrEqual(2);
            for (const p of seen.pills) {
                expect(p.text, tag).toMatch(/^\d+$/);
                expect(p.title, tag).toMatch(new RegExp(`^${p.text} Orte: `));
                expect(p.clipped, `${tag} ${p.text}`).toBe(false);
                expect(p.inside, `${tag} ${p.text}`).toBe(true);
                expect(p.off, `${tag} ${p.text}`).toBeLessThanOrEqual(1.5);
            }
            expect(seen.labels, tag).toBeGreaterThan(0);
            expect(seen.overlaps, tag).toEqual([]);
            expect(seen.outside, tag).toEqual([]);
            expect(seen.sideways, tag).toBe(false);
        };
        for (const [width, height] of [[1440, 900], [1024, 800], [800, 900], [641, 900], [390, 844], [844, 390]] as const) {
            await page.setViewportSize({ width, height });
            await page.goto(`${crowdedUrl}#${crowdedSet.mapSlug}`);
            await expect.poll(() => shown(page)).toEqual([crowdedSet.mapSlug]);
            const map = page.locator(`#${crowdedSet.mapSlug} .pp-map`);
            await expect(map.locator('.pp-map-cl:visible').first()).toBeVisible();
            const seen = await map.evaluate(measure);
            check(seen, `${width}×${height}`);
            expect(seen.key, `${width}`).toBe(false);
        }
        // Print, A4 upright and wide: the plan's labels, the key under the map, no panel.
        for (const width of [718, 1047]) {
            await page.setViewportSize({ width, height: 1000 });
            await page.goto(`${crowdedUrl}#${crowdedSet.mapSlug}`);
            await expect.poll(() => shown(page)).toEqual([crowdedSet.mapSlug]);
            const pick = page.locator(`#${crowdedSet.mapSlug} .pp-map-cl:visible`).first();
            await pick.evaluate(e => e.scrollIntoView({ block: 'center' }));
            await pick.click();
            await page.emulateMedia({ media: 'print' });
            await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
            const seen = await page.locator(`#${crowdedSet.mapSlug} .pp-map`).evaluate(measure);
            check(seen, `print ${width}`);
            expect(seen.key, `print ${width}`).toBe(true);
            expect(seen.pick, `print ${width}`).toBe(false);
            await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
            await page.emulateMedia({ media: 'screen' });
        }
        // Without JavaScript: the plan's labels, the key visible.
        const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });
        const nojs = await ctx.newPage();
        await nojs.goto(`${crowdedUrl}#${crowdedSet.mapSlug}`);
        const seen = await nojs.locator(`#${crowdedSet.mapSlug} .pp-map`).evaluate(measure);
        check(seen, 'no-js');
        expect(seen.key, 'no-js').toBe(true);
        await ctx.close();
    });

    test('a crowded map: a cluster clicked shows its places under the map; a place there selects its row; again on the mark clears (1211)', async ({ page }) => {
        const { data: crowdedData } = crowdedMapFixture();
        const crowdedRods = rods(buildLineages(crowdedData)).filter(r => !r.small).map(r => r.id);
        const crowdedSet = buildPageSet(crowdedData, { kind: 'rods', rods: crowdedRods }, { lang: 'cs', now: FP_NOW });
        const crowdedUrl = saveSet('Rody-mapa-vyber.html', crowdedSet);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(`${crowdedUrl}#${crowdedSet.mapSlug}`);
        await expect.poll(() => shown(page)).toEqual([crowdedSet.mapSlug]);
        const sec = page.locator(`#${crowdedSet.mapSlug}`);
        const pill = sec.locator('.pp-map-cl:visible').first();
        const n = Number(await pill.textContent());
        const panel = sec.locator('.pp-map-pick');
        await expect(panel).toBeHidden();
        await pill.evaluate(e => e.scrollIntoView({ block: 'center' }));
        await pill.click();
        await expect(panel).toBeVisible();
        await expect(panel.locator('.pp-map-pick-it')).toHaveCount(n);
        await expect(panel.locator('.pp-map-pick-h')).toContainText(`${n} míst`);
        await expect(sec.locator('.pp-map-row.is-sel')).toHaveCount(n);
        await panel.locator('.pp-map-pick-it').nth(1).click();
        await expect(sec.locator('.pp-map-row.is-sel')).toHaveCount(1);
        await expect(panel.locator('.pp-map-pick-show')).toBeVisible();
        await expect(panel.locator('.pp-map-pick-it')).toHaveCount(0);
        await panel.locator('.pp-map-pick-x').click();
        await expect(panel).toBeHidden();
        await expect(sec.locator('.pp-map-row.is-sel')).toHaveCount(0);
        // The chosen mark again: the choice cleared (the pill in the middle, clear of the page's bar).
        await pill.evaluate(e => e.scrollIntoView({ block: 'center' }));
        await pill.click();
        await expect(sec.locator('.pp-map-row.is-sel')).toHaveCount(n);
        await pill.click();
        await expect(sec.locator('.pp-map-row.is-sel')).toHaveCount(0);
        await expect(panel).toBeHidden();
    });
});

test.describe('family pages file: the set of files (§6.4)', () => {
    test('unpacked into a folder and opened over file://: the introduction, a person\'s page, an anchor, the search, the map, an image', async ({ page }) => {
        const zipDir = mkdtempSync(join(tmpdir(), 'strom-family-pages-zip-'));
        const zipFile = join(zipDir, 'Rody.zip');
        writeFileSync(zipFile, buildZip(await buildPageSetFilesAsync(set), FP_NOW));
        const out = join(zipDir, 'Rody');
        execFileSync('unzip', ['-q', zipFile, '-d', out]);
        expect(existsSync(join(out, 'index.html'))).toBe(true);
        const errors: string[] = [];
        page.on('pageerror', e => errors.push(e.message));
        const home = pathToFileURL(join(out, 'index.html')).href;
        await page.goto(home);
        await expect(page.locator('section.sp-page')).toHaveCount(1);
        await expect(page.locator('section.sp-page')).toBeVisible();
        await expect(page).toHaveTitle('Rody Fíšek, Řepík a Kvapil');
        // A lineage, then a person in it: their own files.
        await page.locator(`a.sp-card[href="rody/${rodFisek}.html"]`).click();
        await expect(page).toHaveURL(new RegExp(`/rody/${rodFisek}\\.html$`));
        await expect(page.locator(`section#${rodFisek}`)).toBeVisible();
        const link = page.locator(`.sp-row-main a.pp-link[href="../osoby/${josef}.html"]`).first();
        await link.scrollIntoViewIfNeeded();
        await link.click();
        await expect(page).toHaveURL(new RegExp(`/osoby/${josef}\\.html$`));
        await expect(page.locator(`section#${josef}`)).toBeVisible();
        await expect(page.locator(`#${josef} h1`)).toContainText('Josef');
        // The portrait: an image file from obrazky/.
        const photo = page.locator(`#${josef} a.pp-portrait .pp-photo`);
        expect(await photo.evaluate(e => getComputedStyle(e).backgroundImage)).toMatch(/obrazky\/img-\d+\.jpg/);
        expect(await photo.evaluate(e => e.getBoundingClientRect().width)).toBeGreaterThan(20);
        // An anchor inside the page.
        await page.goto(`${pathToFileURL(join(out, 'osoby', `${josef}.html`)).href}#${josef}--pp-sec-family`);
        await expect(page.locator(`[id="${josef}--pp-sec-family"]`)).toBeInViewport();
        // The search reads the index from hledani.js (no fetch over file://); a result opens the person's file.
        await page.goto(home);
        await page.locator('.sp-q').fill('fisek jose');
        const res = page.locator('#sp-results');
        await expect(res).toBeVisible();
        await expect(res.locator('.sp-res-n').first()).toHaveText(/Josef Fíšek/);
        await expect(res.locator('.sp-res-row a', { hasText: 'Josef Fíšek' }).first()).toHaveAttribute('href', /\.html$/);
        await res.locator(`a[href="osoby/${josef}.html"]`).click();
        await expect(page).toHaveURL(new RegExp(`/osoby/${josef}\\.html$`));
        // From a page in a folder the search leads one folder up and back.
        await page.locator('.sp-q').fill('fisek jose');
        await expect(page.locator(`#sp-results a[href="../osoby/${josef}.html"]`).first()).toBeVisible();
        // A place of the lineage's header: the map's file with the place selected.
        await page.goto(pathToFileURL(join(out, 'rody', `${rodFisek}.html`)).href);
        await page.locator(`#${rodFisek} a.sp-place`, { hasText: 'Kvasín' }).click();
        await expect(page).toHaveURL(new RegExp(`/rejstrik/${set.mapSlug}\\.html#${set.mapSlug}--m-kvasin$`));
        await expect(page.locator('li.pp-map-row[data-pp-map-place="kvasin"]')).toHaveClass(/is-sel/);
        expect(errors).toEqual([]);
    });
});
