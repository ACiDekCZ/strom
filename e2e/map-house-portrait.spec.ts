import { test, expect, Page, Locator } from '@playwright/test';
import { openApp, seedTree, seedSetting, setHousesView } from './helpers.js';

/**
 * A house's portrait in its bubble on the map (1219): a strip under the heading; a click opens it large in the
 * gallery's viewer (that house alone, its source, "House page ›"); a house without a portrait has none. German, a
 * long town name and a long house name, light and dark, at 1440, 1024 and 390: nothing overflows the bubble or the page.
 *
 * An invented village: Oberhinterwaldsteinbach an der Kleinen Mühlenache, Nr. 1 with a portrait, Nr. 2 without, both placed.
 */

const TOWN = 'Oberhinterwaldsteinbach an der Kleinen Mühlenache';
const NAME = 'Beim Großen Zwirnelgut am Quellteich';
const CREDIT = 'Heimatverein Oberhinterwaldsteinbach';
const SOURCE = 'https://example.org/bilder/haus-1.jpg';
const keyOf = (name: string): string =>
    name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[.,;]/g, ' ').replace(/\s+/g, ' ').trim();
const KEY = keyOf(TOWN);

const popup = (page: Page): Locator => page.locator('.map-popup');
const viewer = (page: Page): Locator => page.locator('#attachment-overlay');
const pill = (page: Page, nr: string): Locator => page.locator(`#map-container .map-house-pt[data-house="${KEY}|${nr}"]`);

async function seedVillage(page: Page): Promise<void> {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.route('**://tile.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: png }));
    await page.route('**://nominatim.openstreetmap.org/**', route => route.abort());
    await seedSetting(page, 'mapTiles', true);
    await openApp(page);
    await seedTree(page, {
        wilhelm: { firstName: 'Wilhelm', lastName: 'Becker', birthDate: '1858', birthPlace: TOWN, birthAddress: 'Nr. 1',
            deathDate: '1920', deathPlace: TOWN, deathAddress: 'Nr. 2', partners: ['anna'] },
        anna: { firstName: 'Anna', lastName: 'Lorenz', gender: 'female', birthDate: '1862', birthPlace: TOWN, birthAddress: 'Nr. 2',
            deathDate: '1930', deathPlace: TOWN, deathAddress: 'Nr. 2', partners: ['wilhelm'] },
        thomas: { firstName: 'Thomas', lastName: 'Becker', birthDate: '1885', birthPlace: TOWN, birthAddress: 'Nr. 1',
            deathDate: '1950', deathPlace: TOWN, deathAddress: 'Nr. 1', parents: ['wilhelm', 'anna'] },
    }, 'Becker', 'thomas');
    await page.evaluate(async ({ key, credit, source, name }) => {
        const S = window.Strom;
        S.DataManager.setPlaceGeos(new Map([[key, { lat: 49.5, lon: 15.2 }]]));
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const g = c.getContext('2d')!;
        g.fillStyle = '#d9c4a0'; g.fillRect(0, 0, 256, 256);
        g.fillStyle = '#8a6d3b'; g.fillRect(64, 120, 128, 100);
        S.DataManager.setHouseUserData(`${key}|1` as never, {
            name,
            location: { lat: 49.5031, lng: 15.2043, how: 'manual' },
            portrait: c.toDataURL('image/jpeg', 0.8),
            portraitSource: { by: 'user', from: { kind: 'web', url: source }, region: { x: 0, y: 0, w: 1, h: 1 },
                credit, license: 'CC BY-SA 4.0', source },
        } as never, 'seed');
        S.DataManager.setHouseUserData(`${key}|2` as never, { location: { lat: 49.5031, lng: 15.1957, how: 'manual' } }, 'seed');
        await S.TreeManager.flush();
        S.UI.dismissUndoToast();
        document.querySelectorAll('.toast, .family-offer').forEach(t => t.remove());
    }, { key: KEY, credit: CREDIT, source: SOURCE, name: NAME });
    await page.evaluate(() => {
        window.Strom.UI.setLanguage('de' as never);
        // The seed's own "Undo" pill: on a phone it lies over the bubble's sheet for its 10 s.
        window.Strom.UI.dismissUndoToast();
    });
    await expect(page.locator('.undo-toast')).toHaveCount(0);
}

/** A house's bubble on the map: from its page's ⋯ "Auf der Karte" (the house selected beside its open bubble). */
async function openBubble(page: Page, nr: string): Promise<void> {
    await page.evaluate((id) => window.Strom.UI.openHouse(id as never), `${KEY}|${nr}`);
    const win = page.locator('#house-page-modal');
    await win.locator('.pp-more').click();
    await win.locator('.pp-menu [data-hp-menu="map"]').click();
    await expect(win).toHaveCount(0);
    await expect(pill(page, nr)).toHaveClass(/is-open/);
    await expect(popup(page).locator('.map-popup-head strong')).toContainText(`${TOWN} Nr. ${nr}`);
}

/** The viewer's picture drawn and fitted. */
const viewerImageShown = (page: Page): Promise<unknown> => page.waitForFunction(() => {
    const i = document.getElementById('attachment-overlay-img') as HTMLImageElement | null;
    return !!i && i.complete && i.naturalWidth > 0 && i.style.visibility !== 'hidden' && i.style.transform.includes('scale');
});

const snap = async (page: Page, name: string): Promise<void> => {
    if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/${name}.png` });
};

for (const width of [1440, 1024, 390]) {
    test.describe(`the house's portrait in its bubble on the map at ${width}`, () => {
        test.use({ viewport: { width, height: width === 390 ? 844 : 900 } });

        test('a strip under the heading; a click: the gallery\'s viewer with that house alone; House page › there; none without a portrait', async ({ page }) => {
            await seedVillage(page);
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                await openBubble(page, '1');
                const strip = popup(page).locator('.map-popup-portrait');
                await expect(strip).toBeVisible();
                await expect(strip).toHaveAttribute('aria-label', `Vergrößern: ${TOWN} Nr.\u00a01`);
                // Under the heading, nothing overflowing the bubble or the page.
                const box = (await strip.boundingBox())!;
                const head = (await popup(page).locator('.map-popup-head').boundingBox())!;
                expect(box.y).toBeGreaterThanOrEqual(head.y + head.height - 0.5);
                expect(box.height).toBeGreaterThan(40);
                expect(await popup(page).evaluate(el => [...el.querySelectorAll<HTMLElement>('*')]
                    .filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible').length)).toBe(0);
                expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
                await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.map-popup-portrait img')]
                    .every(i => i.complete && i.naturalWidth > 0));
                // The whole house (1222): the square picture drawn square, nothing of it cut, all of it in the bubble's view.
                const drawn = await strip.locator('img').evaluate((i: HTMLImageElement) => {
                    const r = i.getBoundingClientRect(), p = i.closest('.map-popup')!.getBoundingClientRect();
                    return { w: r.width, h: r.height, fit: getComputedStyle(i).objectFit, inside: r.top >= p.top && r.bottom <= p.bottom };
                });
                expect(drawn.fit).toBe('contain');
                expect(Math.abs(drawn.w - drawn.h)).toBeLessThanOrEqual(1);
                expect(drawn.h).toBeGreaterThanOrEqual(120);
                expect(drawn.inside).toBe(true);
                await snap(page, `bublina-portret-${width}-${scheme}`);

                await strip.click();
                await expect(viewer(page)).toBeVisible();
                await expect(viewer(page).locator('.mv-title')).toHaveText(`${TOWN} Nr. 1`);
                await viewerImageShown(page);
                await expect(viewer(page).locator('.hg-by-name')).toHaveText(`„${NAME}“`);
                await expect(viewer(page).locator('.hg-by a')).toHaveAttribute('href', SOURCE);
                // That house alone: no ‹ ›.
                await expect(viewer(page)).toHaveClass(/is-single/);
                await expect(viewer(page).locator('.image-viewer-pos')).toBeHidden();
                expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
                await snap(page, `bublina-portret-prohlizec-${width}-${scheme}`);
                await page.keyboard.press('Escape');
                await expect(viewer(page)).toBeHidden();
                // The bubble stays, the focus back on its strip.
                await expect(strip).toBeFocused();

                // A house without a portrait: no strip.
                await popup(page).locator('.map-popup-close').click();
                await openBubble(page, '2');
                await expect(popup(page).locator('.map-popup-portrait')).toHaveCount(0);
                await popup(page).locator('.map-popup-close').click();
            }

            // House page › in the viewer: the house page.
            await openBubble(page, '1');
            await popup(page).locator('.map-popup-portrait').click();
            await viewer(page).locator('[data-action="house-page"]').click();
            await expect(viewer(page)).toBeHidden();
            await expect(page.locator('#house-page-modal #hp-title')).toContainText(`${TOWN} Nr. 1`);
        });
    });
}

test.describe('the house\'s portrait in its bubble on a phone held sideways', () => {
    test.use({ viewport: { width: 844, height: 390 } });

    test('the whole house, small, inside the bubble (1222)', async ({ page }) => {
        await seedVillage(page);
        await openBubble(page, '1');
        const img = popup(page).locator('.map-popup-portrait img');
        await expect(img).toBeVisible();
        await expect.poll(() => img.evaluate((i: HTMLImageElement) => {
            const r = i.getBoundingClientRect(), p = i.closest('.map-popup')!.getBoundingClientRect();
            return r.height > 60 && Math.abs(r.width - r.height) <= 1 && r.top >= p.top && r.bottom <= Math.min(p.bottom, innerHeight);
        })).toBe(true);
        await snap(page, 'bublina-portret-844x390-light');
    });
});

/**
 * A phone (drobnosti 20 Dec 2026): ↩ floated over the sheet's foot ("Street View ↗" beside it) of a house with a
 * portrait. While a map's sheet is open ↩ / ↪ step aside like the status bar; they come back once it closes.
 */
test.describe('the house\'s sheet on a phone and the back button', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('nothing of the sheet under ↩; ↩ back once the sheet closes', async ({ page }) => {
        await seedVillage(page);
        await setHousesView(page, 'all');
        await page.evaluate(() => window.Strom.UI.showHousesWindow());
        await page.locator(`#houses-modal .house-town[data-town="${KEY}"] .house-town-map`).click();
        await expect(page.locator('#map-container .map-town-view')).toBeVisible();
        const back = page.locator('#focus-back-btn');
        await expect(back).toBeVisible();
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            await pill(page, '1').click();
            await expect(popup(page)).toHaveClass(/map-popup--sheet/);
            await expect(popup(page).locator('.map-popup-portrait')).toBeVisible();
            await expect(back).toBeHidden();
            // Every link and button of the sheet takes its own click (nothing floats over it).
            const covered = await popup(page).evaluate(el => [...el.querySelectorAll<HTMLElement>('a, button')].filter(b => {
                const r = b.getBoundingClientRect();
                if (r.width === 0 || r.bottom > window.innerHeight) return false;
                const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                return !top || !(b === top || b.contains(top));
            }).map(b => b.textContent?.trim()));
            expect(covered).toEqual([]);
            await expect(popup(page).getByRole('link', { name: /Street View/ })).toBeVisible();
            if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/526-390-${scheme}.png` });
            await popup(page).locator('.map-popup-close').click();
            await expect(back).toBeVisible();
        }
    });
});

/** Do two boxes overlap? */
const overlap = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean =>
    a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

/** The village's houses on the map from the Houses window's "Auf der Karte" (the town's view). */
async function townOnMap(page: Page): Promise<void> {
    await setHousesView(page, 'all');
    await page.evaluate(() => window.Strom.UI.showHousesWindow());
    await page.locator(`#houses-modal .house-town[data-town="${KEY}"] .house-town-map`).click();
    await expect(page.locator('#map-container .map-town-view')).toBeVisible();
    await expect(pill(page, '1')).toBeVisible();
}

/**
 * A mouse's hover over a house's pill (drobnosti 505): the house's portrait small beside the pill, never over the
 * map's panels or the open bubble; a house without a portrait none; gone when the mouse leaves. German, light and dark.
 */
for (const width of [1440, 1024]) {
    test.describe(`the house's portrait on a hover over its pill at ${width}`, () => {
        test.use({ viewport: { width, height: 900 } });

        test('a picture beside the pill, clear of the panels and the bubble; none without a portrait', async ({ page }) => {
            await seedVillage(page);
            const preview = page.locator('#map-container .map-house-preview');
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                // The town's frame anew (an opened bubble moves the map).
                await townOnMap(page);
                await pill(page, '1').hover();
                await expect(preview).toBeVisible();
                await page.waitForFunction(() => {
                    const i = document.querySelector<HTMLImageElement>('#map-container .map-house-preview img');
                    return !!i && i.complete && i.naturalWidth > 0;
                });
                const pv = (await preview.boundingBox())!, pt = (await pill(page, '1').boundingBox())!;
                expect(overlap(pv, pt)).toBe(false);
                const map = (await page.locator('#map-container').boundingBox())!;
                expect(pv.x >= map.x && pv.y >= map.y && pv.x + pv.width <= map.x + map.width && pv.y + pv.height <= map.y + map.height).toBe(true);
                for (const panel of await page.locator('#map-container :is(.map-topleft, .map-controls, .map-status, .map-timebar)').all()) {
                    if (await panel.isVisible()) expect(overlap(pv, (await panel.boundingBox())!)).toBe(false);
                }
                expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
                if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/505-${width}-${scheme}.png` });
                // Off the pill: gone. A house without a portrait: none.
                await page.mouse.move(map.x + map.width / 2, map.y + map.height - 120);
                await expect(preview).toHaveCount(0);
                await pill(page, '2').hover();
                await page.waitForTimeout(100);
                await expect(preview).toHaveCount(0);

                // The bubble of Nr. 2 open: Nr. 1's picture never over it (beside it, or none).
                await pill(page, '2').click();
                await expect(popup(page)).toBeVisible();
                // (The bubble in the middle may cover Nr. 1 at 1024: then no hover there.)
                const reachable = await pill(page, '1').evaluate(el => {
                    const r = el.getBoundingClientRect();
                    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                    return !!top && (el === top || el.contains(top));
                });
                if (reachable) {
                    await pill(page, '1').hover();
                    if (await preview.count()) expect(overlap((await preview.boundingBox())!, (await popup(page).boundingBox())!)).toBe(false);
                }
                await popup(page).locator('.map-popup-close').click();
                // A press (the click that opens the bubble) takes the picture away; the bubble has the portrait's strip.
                await pill(page, '1').hover();
                await expect(preview).toBeVisible();
                await pill(page, '1').click();
                await expect(preview).toHaveCount(0);
                await expect(popup(page).locator('.map-popup-portrait')).toBeVisible();
                await popup(page).locator('.map-popup-close').click();
            }
        });
    });
}

test.describe('the house\'s portrait on a phone: a tap alone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('a tap on the pill: no hover picture, the sheet with the portrait\'s strip', async ({ page }) => {
        await seedVillage(page);
        await setHousesView(page, 'all');
        await page.evaluate(() => window.Strom.UI.showHousesWindow());
        await page.locator(`#houses-modal .house-town[data-town="${KEY}"] .house-town-map`).tap();
        await expect(pill(page, '1')).toBeVisible();
        await pill(page, '1').tap();
        await expect(popup(page)).toHaveClass(/map-popup--sheet/);
        await expect(popup(page).locator('.map-popup-portrait')).toBeVisible();
        await expect(page.locator('#map-container .map-house-preview')).toHaveCount(0);
        if (process.env.SNIMKY_DIR) {
            await page.screenshot({ path: `${process.env.SNIMKY_DIR}/505-390-light.png` });
            await page.emulateMedia({ colorScheme: 'dark' });
            await page.screenshot({ path: `${process.env.SNIMKY_DIR}/505-390-dark.png` });
        }
    });
});
