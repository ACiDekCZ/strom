import { test, expect, Page, Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openApp, seedTree } from './helpers.js';
import { buildPageSet } from '../src/family-pages';
import { buildPageSetHtml } from '../src/family-pages-html';
import { buildLineages, rods } from '../src/lineage';
import { HOUSE_ID, HOUSE_NOW, OLD_HOUSE_ID, houseTree } from '../src/__tests__/helpers/house-book-fixture';

/**
 * The house gallery (spec 145 T29): opened from the Houses window ("Gallery", a town's "Gallery"), the tiles by town
 * in the list's order, a picture large in the viewer (‹ ›, its credit, "House page ›" and back at its tile), from a
 * house page ("House gallery ›" under its portrait, its tile selected; "All towns"), an empty gallery, a locked tree
 * (no walk, no "Open the Houses list"), Save HTML (one file; a picture for private use only left out by default),
 * and the page at 1440, 1024, 390 and a phone held sideways in German with a long name, light and dark. In the family
 * pages (§8): the window's gallery page opens the app's viewer; the saved file's page from the index of houses and a
 * house page, its enlargements with ← →, a swipe and "House page ›", at 1440, 1024 and 390, light, dark and print.
 *
 * Invented towns and people: Lomnava čp. 3, 12, 47 (47 without a picture), Velké Smrkovišťany u Lomnavy čp. 214
 * "Hospodářský dvůr Pod Lipovou strání" (a picture for private use only), Kozlotín čp. 5 without any picture.
 */

const LOMNAVA = 'lomnava';
const SMRK_NAME = 'Velké Smrkovišťany u Lomnavy';
const SMRK = 'velke smrkovistany u lomnavy';
const FARM = 'Hospodářský dvůr Pod Lipovou strání';
const CREDIT = 'Spolek přátel Lomnavy';
const SOURCE = 'https://example.org/obrazky/lomnava-12.jpg';

const win = (page: Page): Locator => page.locator('#houses-modal');
const gallery = (page: Page): Locator => page.locator('#houses-gallery-modal');
const tiles = (page: Page): Locator => gallery(page).locator('.pp-gal-item');
const viewer = (page: Page): Locator => page.locator('#attachment-overlay');

async function seedVillage(page: Page, opts: { portraits?: boolean; lang?: string; farmHistory?: boolean } = {}): Promise<void> {
    // `farmHistory`: a son born at the farm 35 years after his mother, so the farm has a history an output shows.
    const son = opts.farmHistory ? {
        matej: { firstName: 'Matěj', lastName: 'Kozlotínský', birthDate: '1890', birthPlace: SMRK_NAME, birthAddress: 'čp. 214',
            deathDate: '1915', deathPlace: 'Lomnava', parents: ['bohumil', 'ludmila'] },
    } : {};
    await seedTree(page, {
        bohumil: { firstName: 'Bohumil', lastName: 'Kozlotínský', birthDate: '1850', birthPlace: 'Lomnava', birthAddress: 'čp. 3',
            deathDate: '1910', deathPlace: 'Lomnava', deathAddress: 'čp. 12', partners: ['ludmila'] },
        ludmila: { firstName: 'Eva', lastName: 'Lomnavská', gender: 'female', birthDate: '1855', birthPlace: SMRK_NAME,
            birthAddress: 'čp. 214', deathDate: '1920', deathPlace: 'Lomnava', deathAddress: 'čp. 47', partners: ['bohumil'] },
        vojtech: { firstName: 'Vojtěch', lastName: 'Kozlotínský', birthDate: '1880', birthPlace: 'Lomnava', birthAddress: 'čp. 12',
            deathDate: '1950', deathPlace: 'Kozlotín', deathAddress: 'čp. 5', parents: ['bohumil', 'ludmila'] },
        ...son,
    }, 'Kozlotínský', 'vojtech');
    await page.evaluate(async ({ portraits, lomnava, smrk, farm, credit, source }) => {
        const S = window.Strom;
        const pic = (color: string): string => {
            const c = document.createElement('canvas');
            c.width = 320; c.height = 240;
            const g = c.getContext('2d')!;
            g.fillStyle = color; g.fillRect(0, 0, 320, 240);
            g.fillStyle = '#5b4630'; g.fillRect(90, 110, 140, 110);
            return c.toDataURL('image/jpeg', 0.8);
        };
        if (portraits) {
            S.DataManager.setHouseUserData(`${lomnava}|12` as never, {
                portrait: pic('#d9c4a0'),
                portraitSource: { by: 'user', from: { kind: 'web', url: source }, region: { x: 0, y: 0, w: 1, h: 1 },
                    credit, license: 'CC BY-SA 4.0', source },
            } as never, 'seed');
            S.DataManager.setHouseUserData(`${lomnava}|3` as never, {
                portrait: pic('#a8c0d0'),
                portraitSource: { by: 'user', from: { kind: 'own' }, region: { x: 0, y: 0, w: 1, h: 1 } },
            } as never, 'seed');
            S.DataManager.setHouseUserData(`${smrk}|214` as never, {
                name: farm,
                portrait: pic('#c0d0a0'),
                portraitSource: { by: 'user', from: { kind: 'web', url: 'https://example.org/dvur.jpg' }, region: { x: 0, y: 0, w: 1, h: 1 },
                    private: true },
            } as never, 'seed');
        }
        await S.TreeManager.flush();
        S.UI.dismissUndoToast();
        document.querySelectorAll('.toast, .family-offer').forEach(t => t.remove());
    }, { portraits: opts.portraits !== false, lomnava: LOMNAVA, smrk: SMRK, farm: FARM, credit: CREDIT, source: SOURCE });
    if (opts.lang) await page.evaluate((l) => window.Strom.UI.setLanguage(l as never), opts.lang);
}

const overflow = (page: Page): Promise<number> =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** The gallery's tiles loaded (they load lazily) before a snapshot. */
const tilesLoaded = (page: Page): Promise<unknown> => page.waitForFunction(() =>
    [...document.querySelectorAll<HTMLImageElement>('#houses-gallery-modal .pp-gal-img')].every(i => i.complete && i.naturalWidth > 0));

/** The viewer's picture drawn and fitted. */
const viewerImageShown = (page: Page): Promise<unknown> => page.waitForFunction(() => {
    const i = document.getElementById('attachment-overlay-img') as HTMLImageElement | null;
    return !!i && i.complete && i.naturalWidth > 0 && i.style.visibility !== 'hidden' && i.style.transform.includes('scale');
});

const snap = async (page: Page, name: string): Promise<void> => {
    if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/${name}.png` });
};

test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
    await openApp(page);
});

test('the Houses window opens the gallery: towns in order, a picture large, its house page and back at its tile', async ({ page }) => {
    await seedVillage(page, { lang: 'en' });
    await page.evaluate(() => window.Strom.UI.showHousesWindow());
    const open = win(page).locator('#houses-head-gallery');
    await expect(open).toBeVisible();
    await expect(open).toHaveText('Gallery');
    // A town with a picture has its own "Gallery"; Kozlotín has none.
    await expect(win(page).locator(`.house-town[data-town="${LOMNAVA}"] .house-town-gal`)).toBeVisible();
    await expect(win(page).locator('.house-town[data-town="kozlotin"] .house-town-gal')).toHaveCount(0);
    await open.click();
    await expect(gallery(page)).toBeVisible();
    await expect(win(page)).toBeHidden();
    await expect(gallery(page).locator('.hg-hero h1')).toHaveText('Kozlotínský');
    await expect(gallery(page).locator('.hg-hero .pp-lede, .hg-hero .hg-lede')).toContainText('3 houses with a picture in 2 towns');
    // The towns and their tiles (Lomnava čp. 3, 12; then the farm), the house without a picture and the walk's line.
    await expect(gallery(page).locator('.hg-town h2')).toContainText(['Lomnava', SMRK_NAME]);
    await expect(tiles(page)).toHaveCount(3);
    await expect(tiles(page).nth(2)).toContainText(FARM);
    await expect(gallery(page).locator(`.hg-town[data-town="${LOMNAVA}"] .hg-missing`)).toContainText('1 house without a picture');
    await expect(gallery(page).locator('.hg-rest')).toContainText('1');

    // The second tile large: its credit with the source, ‹ › through the tiles.
    const second = tiles(page).nth(1);
    const title = (await second.locator('.pp-gal-cap b').textContent())!;
    await second.locator('.pp-gal-thumb').click();
    await expect(viewer(page)).toBeVisible();
    await expect(viewer(page).locator('.mv-title')).toHaveText(`Lomnava ${title}`);
    await expect(viewer(page)).toContainText('2 / 3');
    await page.keyboard.press('ArrowRight');
    await expect(viewer(page)).toContainText('3 / 3');
    await expect(viewer(page).locator('.hg-by-name')).toHaveText(`“${FARM}”`);
    await page.keyboard.press('ArrowLeft');
    await expect(viewer(page)).toContainText('2 / 3');
    if (title.includes('12')) await expect(viewer(page).locator('.hg-by a')).toHaveAttribute('href', SOURCE);

    // House page › opens the house over the gallery; back comes to the gallery at its tile.
    await viewer(page).locator('[data-action="house-page"]').click();
    await expect(viewer(page)).toBeHidden();
    const hp = page.locator('#house-page-modal');
    await expect(hp).toBeVisible();
    await expect(hp.locator('.pp-back-name')).toHaveText('House gallery');
    await hp.locator('.pp-back').click();
    await expect(hp).toHaveCount(0);
    await expect(gallery(page)).toBeVisible();
    await expect(tiles(page).nth(1)).toHaveClass(/is-selected/);
    await expect(tiles(page).nth(1).locator('.pp-gal-thumb')).toBeFocused();

    // Escape closes the gallery: the Houses window is back.
    await page.keyboard.press('Escape');
    await expect(gallery(page)).toHaveCount(0);
    await expect(win(page)).toBeVisible();
});

test('a tile’s name opens its house page; back at the same scroll with the name focused; Enter on the name; the picture still enlarges; also in view mode (1221)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 600 });
    await seedVillage(page, { lang: 'en' });
    await page.evaluate(async () => {
        await window.Strom.UI.setBrowse(true);
        document.querySelectorAll('.toast').forEach(t => t.remove());
    });
    expect(await page.evaluate(() => window.Strom.DataManager.isBrowse())).toBe(true);
    await page.evaluate(() => window.Strom.UI.openHousesGallery());
    await expect(gallery(page)).toBeVisible();
    await expect(tiles(page)).toHaveCount(3);
    const body = gallery(page).locator('.pp-body');
    const farm = tiles(page).nth(2);
    const name = farm.locator('.pp-gal-cap .hg-page');
    await expect(name).toContainText(FARM);
    await expect(name).toHaveAttribute('aria-label', new RegExp(`^House page: .*${FARM}`));
    // Scrolled to the farm's tile: its name opens its page over the gallery.
    await body.evaluate((b) => { b.scrollTop = b.scrollHeight; });
    const top = await body.evaluate((b) => b.scrollTop);
    expect(top).toBeGreaterThan(0);
    await name.click();
    const hp = page.locator('#house-page-modal');
    await expect(hp).toBeVisible();
    await expect(gallery(page)).toBeHidden();
    await expect(hp.locator('#hp-title')).toContainText('214');
    await expect(hp.locator('.pp-back-name')).toHaveText('House gallery');
    await expect(page).not.toHaveURL(/#$/);
    // "‹ House gallery": the same place, the tile selected, the focus on its name.
    await hp.locator('.pp-back').click();
    await expect(hp).toHaveCount(0);
    await expect(gallery(page)).toBeVisible();
    await expect.poll(() => body.evaluate((b) => b.scrollTop)).toBe(top);
    await expect(farm).toHaveClass(/is-selected/);
    await expect(name).toBeFocused();
    // The keyboard: the first tile's name takes the focus, Enter opens its page.
    const first = tiles(page).nth(0).locator('.hg-page');
    const firstNo = (await tiles(page).nth(0).locator('.pp-gal-cap b').textContent())!;
    await first.focus();
    await page.keyboard.press('Enter');
    await expect(hp).toBeVisible();
    await expect(hp.locator('#hp-title')).toContainText(firstNo);
    await hp.locator('.pp-back').click();
    await expect(first).toBeFocused();
    // The picture above the name still enlarges.
    await tiles(page).nth(1).locator('.pp-gal-thumb').click();
    await expect(viewer(page)).toBeVisible();
    await expect(viewer(page)).toContainText('2 / 3');
});

test('a house page links to its town’s gallery with its tile selected; "All towns" shows the whole tree', async ({ page }) => {
    await seedVillage(page, { lang: 'en' });
    await page.evaluate((k) => window.Strom.UI.openHousePage(k as never), `${LOMNAVA}|12`);
    const hp = page.locator('#house-page-modal');
    const link = hp.locator('.hp-gal-link');
    await expect(link).toHaveText('House gallery ›');
    await link.click();
    await expect(gallery(page)).toBeVisible();
    await expect(hp).toBeHidden();
    await expect(gallery(page).locator('.pp-back-name')).toHaveText('Lomnava čp. 12');
    await expect(gallery(page).locator('.hg-town')).toHaveCount(1);
    await expect(gallery(page).locator('.hg-hero h1')).toHaveText('Lomnava');
    await expect(gallery(page).locator(`.pp-gal-item[data-house="${LOMNAVA}|12"]`)).toHaveClass(/is-selected/);
    await gallery(page).locator('.hg-all').click();
    await expect(gallery(page).locator('.hg-town')).toHaveCount(2);
    await gallery(page).locator('.hg-back').click();
    await expect(gallery(page)).toHaveCount(0);
    await expect(hp).toBeVisible();
});

test('at 390 the ⋯ of a town stands in the middle of its button, the link to the gallery at the left under the portrait', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedVillage(page, { lang: 'de' });
    /** How far the text's middle and start stand from its box's. */
    const offset = (l: Locator) => l.evaluate((el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        const t = r.getBoundingClientRect(), b = el.getBoundingClientRect();
        return { middle: Math.abs((t.left + t.right) / 2 - (b.left + b.right) / 2), left: t.left };
    });
    await page.evaluate(() => window.Strom.UI.showHousesWindow());
    for (const more of await win(page).locator('.house-town-more:visible').all()) expect((await offset(more)).middle).toBeLessThan(1);
    await page.evaluate((k) => window.Strom.UI.openHousePage(k as never), `${LOMNAVA}|12`);
    const col = page.locator('#house-page-modal .pp-portrait-col');
    const start = await col.locator('.pp-portrait').evaluate(el => el.getBoundingClientRect().left);
    expect(Math.abs((await offset(col.locator('.hp-gal-link'))).left - start)).toBeLessThan(1.5);
});

test('an empty gallery says so and offers the Houses list; a locked tree offers neither the list nor the walk', async ({ page }) => {
    await seedVillage(page, { portraits: false, lang: 'en' });
    await page.evaluate(() => window.Strom.UI.showHousesWindow());
    await expect(win(page).locator('#houses-head-gallery')).toBeHidden();
    await page.evaluate(() => window.Strom.UI.openHousesGallery({ parent: 'houses-modal' }));
    await expect(gallery(page).locator('.hg-empty')).toContainText('No house has a picture yet.');
    await gallery(page).locator('.hg-open-list').click();
    await expect(gallery(page)).toHaveCount(0);
    await expect(win(page)).toBeVisible();
    await page.evaluate(() => window.Strom.UI.closeHousesWindow());

    await page.evaluate(() => window.Strom.UI.toggleTreeLock(window.Strom.TreeManager.getActiveTreeId()!));
    await page.evaluate(() => window.Strom.UI.openHousesGallery());
    await expect(gallery(page).locator('.hg-empty')).toBeVisible();
    await expect(gallery(page).locator('.hg-open-list')).toHaveCount(0);
    await expect(gallery(page).locator('.hg-walk')).toHaveCount(0);
});

test('Save HTML: one file with the tiles and their enlargements, only the houses the outputs show; a picture for private use only left out by default', async ({ page }) => {
    await seedVillage(page, { lang: 'en', farmHistory: true });
    await page.evaluate(() => window.Strom.UI.openHousesGallery());
    await gallery(page).locator('.pp-save').click();
    const dialog = page.locator('#houses-gallery-save-modal');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('One file: the gallery and its enlargements.');
    // The count is the file's (one house), not the window's (drobnosti 19 Dec 2026).
    await expect(dialog.locator('.hg-save-count')).toHaveText(/ · 1 house$/);
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.locator('.hg-save-go').click()]);
    expect(download.suggestedFilename()).toMatch(/^house-gallery-.*\.html$/);
    const html = await readFile((await download.path())!, 'utf8');
    expect(html).toContain('House gallery');
    expect(html).toContain('Lomnava čp.\u00a012');
    expect(html).not.toContain(FARM);
    expect(html).not.toContain('data-hp-act');
    expect(html).not.toContain('pp-lb-page');
    // čp. 3 has one record only (below the threshold): the outputs show no page of it, nor does the file (N1 of the 1219 check).
    expect(html).not.toContain('Lomnava čp.\u00a03');
    expect((html.match(/class="pp-lb hg-lb"/g) ?? []).length).toBe(1);
    await expect(dialog).toHaveCount(0);

    // With "Also private pictures" the farm comes in.
    await gallery(page).locator('.pp-save').click();
    await expect(dialog.locator('.hg-save-count')).toHaveText(/ · 1 house$/);
    await dialog.locator('[data-osw="gallery-private"]').click();
    // The switch changes what the file holds, and the count with it.
    const said = Number((await dialog.locator('.hg-save-count').textContent())!.match(/ · (\d+) houses?$/)![1]);
    const [again] = await Promise.all([page.waitForEvent('download'), dialog.locator('.hg-save-go').click()]);
    const withPrivate = await readFile((await again.path())!, 'utf8');
    expect(withPrivate).toContain(FARM);
    expect(said).toBe((withPrivate.match(/class="pp-lb hg-lb"/g) ?? []).length);
    expect(said).toBeGreaterThan(1);
});

for (const [w, h] of [[1440, 900], [1024, 768], [390, 844], [844, 390]] as const) {
    test(`the page in German at ${w}×${h}, light and dark: nothing overflows`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: h });
        await seedVillage(page, { lang: 'de' });
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.waitForFunction((t) => document.documentElement.dataset.theme === t, scheme);
            await page.evaluate(() => window.Strom.UI.showHousesWindow());
            await expect(win(page)).toBeVisible();
            expect(await overflow(page)).toBe(0);
            await snap(page, `houses-${w}-${scheme}`);
            if (w > 640) await win(page).locator('#houses-head-gallery').click();
            else await page.evaluate(() => window.Strom.UI.openHousesGallery({ parent: 'houses-modal' }));
            await expect(gallery(page)).toBeVisible();
            await expect(tiles(page)).toHaveCount(3);
            expect(await overflow(page)).toBe(0);
            const body = gallery(page).locator('.pp-body');
            expect(await body.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
            await tilesLoaded(page);
            await snap(page, `galerie-${w}-${scheme}`);
            await tiles(page).nth(2).locator('.pp-gal-thumb').click();
            await expect(viewer(page)).toBeVisible();
            await viewerImageShown(page);
            expect(await overflow(page)).toBe(0);
            await snap(page, `zvetseni-${w}-${scheme}`);
            await page.keyboard.press('Escape');
            await expect(viewer(page)).toBeHidden();
            await page.keyboard.press('Escape');
            await expect(gallery(page)).toHaveCount(0);
            await page.keyboard.press('Escape');
        }
    });
}

// ── The family pages (§8) ──

test('the family pages\' window: the gallery page from the index of houses, a tile in the app\'s viewer, "House page ›" in the window', async ({ page }) => {
    await seedVillage(page, { lang: 'en' });
    await page.evaluate(() => window.Strom.UI.openFamilyPagesForFocus());
    const fp = page.locator('#person-page-modal');
    await expect(fp).toHaveClass(/pp-is-set/);
    await fp.locator('.sp-fbar-nav [data-sp-open]').first().click();
    await fp.locator('[data-sp-open="page:rejstrik-domy"]:visible').first().click();
    const line = fp.locator('.pp-body .hg-ixline');
    // The line's count: the houses of the focus's pages with a picture (the farm's picture is for private use only).
    await expect(line).toContainText(/House gallery › \d+ houses? with a picture/);
    await line.locator('[data-sp-open="page:galerie-domu"]').click();
    await expect(fp.locator('#pp-title')).toHaveText('House gallery');
    const page1 = fp.locator('.pp-body .sp-page--housesGallery');
    await expect(page1.locator('.pp-gal-item').first()).toBeVisible();
    // The window draws no enlargement of the file: a tile opens the app's viewer.
    await expect(page1.locator('.pp-lb')).toHaveCount(0);
    const n = await page1.locator('.pp-gal-item').count();
    await page1.locator('.pp-gal-thumb').first().click();
    await expect(viewer(page)).toBeVisible();
    await expect(viewer(page)).toContainText(`1 / ${n}`);
    if (n > 1) {
        await page.keyboard.press('ArrowRight');
        await expect(viewer(page)).toContainText(`2 / ${n}`);
    }
    const title = (await viewer(page).locator('.mv-title').textContent())!;
    await viewer(page).locator('[data-action="house-page"]').click();
    await expect(viewer(page)).toBeHidden();
    await expect(fp.locator('.pp-body article.hp h1.pp-name')).toHaveText(title);
    // The house page leads back to the gallery.
    await fp.locator('.pp-body .hp-gal-link').click();
    await expect(fp.locator('#pp-title')).toHaveText('House gallery');
});

/** A family pages' file of the Prouzal line with two house portraits (real pictures, drawn in the page). */
async function galleryFile(page: Page, lang: 'en' | 'de'): Promise<string> {
    const [a, b] = await page.evaluate(() => ['#d9c4a0', '#a8c0d0'].map((color) => {
        const c = document.createElement('canvas');
        c.width = 320; c.height = 240;
        const g = c.getContext('2d')!;
        g.fillStyle = color; g.fillRect(0, 0, 320, 240);
        g.fillStyle = '#5b4630'; g.fillRect(90, 110, 140, 110);
        return c.toDataURL('image/jpeg', 0.8);
    }));
    const data = houseTree();
    data.houses = {
        ...data.houses,
        [HOUSE_ID]: { ...data.houses![HOUSE_ID], portrait: a,
            portraitSource: { by: 'user', from: { kind: 'web', url: SOURCE }, region: { x: 0, y: 0, w: 1, h: 1 }, credit: CREDIT, source: SOURCE } },
        [OLD_HOUSE_ID]: { ...data.houses![OLD_HOUSE_ID], portrait: b, portraitSource: { by: 'user', from: { kind: 'own' }, region: { x: 0, y: 0, w: 1, h: 1 } } },
    } as never;
    const rod = rods(buildLineages(data)).find(r => r.surname === 'Prouzal')!;
    const set = buildPageSet(data, { kind: 'rods', rods: [rod.id] }, { lang, now: HOUSE_NOW });
    const file = join(mkdtempSync(join(tmpdir(), 'strom-house-gallery-')), `pages-${lang}.html`);
    writeFileSync(file, buildPageSetHtml(set), 'utf-8');
    return pathToFileURL(file).href;
}

test('the family pages\' file: the gallery from the index of houses and a house page, its enlargements with ← →, a swipe and "House page ›"', async ({ page }) => {
    const url = await galleryFile(page, 'en');
    await page.goto(`${url}#rejstrik-domy`);
    const line = page.locator('section#rejstrik-domy .hg-ixline');
    await expect(line).toHaveText('House gallery › 2 houses with a picture');
    await line.locator('a').click();
    const gal = page.locator('section#galerie-domu');
    await expect(gal).toBeVisible();
    await expect(gal.locator('.sp-crumbs, nav').first()).toContainText('House gallery');
    await expect(gal.locator('.pp-gal-item')).toHaveCount(2);
    // A tile large: 1 / 2, → to the second, ← back, a swipe to the left forward again.
    await gal.locator('.pp-gal-thumb').first().click();
    const lb = page.locator('.pp-lb.sp-lb-on');
    await expect(lb).toBeVisible();
    await expect(lb.locator('.pp-lb-count')).toHaveText('1 / 2');
    await page.keyboard.press('ArrowRight');
    await expect(lb.locator('.pp-lb-count')).toHaveText('2 / 2');
    await page.keyboard.press('ArrowLeft');
    await expect(lb.locator('.pp-lb-count')).toHaveText('1 / 2');
    await lb.evaluate((box) => {
        const touch = (x: number): Touch => new Touch({ identifier: 1, target: box, clientX: x, clientY: 300 });
        box.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [touch(300)], changedTouches: [touch(300)] }));
        box.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [touch(180)] }));
    });
    await expect(lb.locator('.pp-lb-count')).toHaveText('2 / 2');
    // "House page ›" leads to the house's page; its "House gallery ›" back to the gallery.
    const house = (await lb.getAttribute('aria-label'))!;
    await lb.locator('.hg-lb-page').click();
    await expect(page.locator('.pp-lb.sp-lb-on')).toHaveCount(0);
    const hp = page.locator('section.sp-page--house:visible');
    await expect(hp.locator('h1.pp-name')).toContainText(house.replace(/^.* (čp\.)/, '$1'));
    await hp.locator('.hp-gal-link').click();
    await expect(gal).toBeVisible();
    // Escape closes an enlargement.
    await gal.locator('.pp-gal-thumb').nth(1).click();
    await expect(page.locator('.pp-lb.sp-lb-on')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.pp-lb.sp-lb-on')).toHaveCount(0);
    await expect(gal).toBeVisible();
    // A tile's name leads to its house's page (1221).
    const capLink = gal.locator('.pp-gal-cap a.pp-link').first();
    const no = (await capLink.textContent())!;
    await capLink.click();
    await expect(page.locator('section.sp-page--house:visible h1.pp-name')).toContainText(no);
});

test('the family pages\' file: an enlargement closed, a link clicked the very moment it is gone leads where it says; closed twice at once, the gallery stays', async ({ page }) => {
    const url = await galleryFile(page, 'en');
    await page.goto(`${url}#galerie-domu`);
    const gal = page.locator('section#galerie-domu');
    const lb = page.locator('.pp-lb.sp-lb-on');
    await gal.locator('.pp-gal-thumb').first().click();
    await expect(lb).toBeVisible();
    // Two Escapes in one go: one Back only.
    await page.evaluate(() => { for (let i = 0; i < 2; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await expect(lb).toHaveCount(0);
    await expect(gal).toBeVisible();
    await gal.locator('.pp-gal-thumb').first().click();
    await expect(lb).toBeVisible();
    // The enlargement covers the page: the earliest click that reaches a link is the one as it goes.
    await page.evaluate(() => {
        const box = document.querySelector('.pp-lb.sp-lb-on')!;
        const a = document.createElement('a');
        a.href = '#rejstrik-domy';
        document.querySelector('section#galerie-domu')!.appendChild(a);
        new MutationObserver((_, o) => {
            if (box.classList.contains('sp-lb-on')) return;
            o.disconnect();
            a.click();
        }).observe(box, { attributes: true });
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('section#rejstrik-domy .hg-ixline')).toBeVisible();
    await expect(lb).toHaveCount(0);
    expect(new URL(page.url()).hash).toBe('#rejstrik-domy');
});

for (const [w, h] of [[1440, 900], [1024, 768], [390, 844]] as const) {
    test(`the family pages' gallery in German at ${w}×${h}, light, dark and print: nothing overflows`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: h });
        const url = await galleryFile(page, 'de');
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme, media: 'screen' });
            await page.goto(`${url}#galerie-domu`);
            const gal = page.locator('section#galerie-domu');
            await expect(gal.locator('.pp-gal-item')).toHaveCount(2);
            expect(await overflow(page)).toBe(0);
            await snap(page, `strany-galerie-${w}-${scheme}`);
            await gal.locator('.pp-gal-thumb').first().click();
            await expect(page.locator('.pp-lb.sp-lb-on')).toBeVisible();
            expect(await overflow(page)).toBe(0);
            await snap(page, `strany-zvetseni-${w}-${scheme}`);
            await page.keyboard.press('Escape');
            // Closed first: closing is the browser's Back, and an address changed before it lands is taken back by it.
            await expect(page.locator('.pp-lb.sp-lb-on')).toHaveCount(0);
            await page.goto(`${url}#rejstrik-domy`);
            await expect(page.locator('section#rejstrik-domy .hg-ixline')).toBeVisible();
            expect(await overflow(page)).toBe(0);
            await snap(page, `strany-rejstrik-${w}-${scheme}`);
        }
        if (w === 1440 && process.env.SNIMKY_DIR) {
            await page.emulateMedia({ colorScheme: 'light', media: 'print' });
            await page.goto(`${url}#galerie-domu`);
            await expect(page.locator('section#galerie-domu .pp-gal-item')).toHaveCount(2);
            await page.pdf({ path: `${process.env.SNIMKY_DIR}/strany-galerie-tisk.pdf` }).catch(() => snap(page, 'strany-galerie-tisk'));
            await snap(page, 'strany-galerie-tisk');
        }
    });
}
