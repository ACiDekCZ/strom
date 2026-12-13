import { test, expect, Page, Locator } from '@playwright/test';
import { openApp, seedTree, seedSetting } from './helpers.js';

/**
 * The houses of a town on the map (spec 145 T13): "On the map" at a town's
 * heading in the Houses window only when a house of the town has a point; a
 * click opens the Map tab framed on the town's houses, those highlighted, the
 * other towns' houses still there, the Family houses layer on for this view
 * only (the device's choice stays off); the strip over the map counts the
 * houses without a location and leads back to the town in the Houses window;
 * × or another view ends it. A phone of 390 px has no sideways scroll.
 *
 * Invented villages: Bělokamen with čp. 4 and čp. 16 placed by hand and čp. 31
 * without a point; Hvozdnice with čp. 3 without one; Lhotka čp. 8 placed, ~3 km off.
 */

const win = (page: Page): Locator => page.locator('#houses-modal');
const town = (page: Page, key: string): Locator => win(page).locator(`.house-town[data-town="${key}"]`);
const onMap = (page: Page, key: string): Locator => town(page, key).locator('.house-town-map');
const strip = (page: Page): Locator => page.locator('#map-container .map-town-view');
const pill = (page: Page, id: string): Locator => page.locator(`#map-container .map-house-pt[data-house="${id}"]`);
const chip = (page: Page): Locator => page.locator('#map-container .map-kind-houses');

/** The key of a town's name (as places.ts placeKey). */
const keyOf = (name: string): string =>
    name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[.,;]/g, ' ').replace(/\s+/g, ' ').trim();

/** Today's tiles answered here: nothing reaches a map server. */
async function stubTiles(page: Page): Promise<void> {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.route('**://tile.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: png }));
    await page.route('**://nominatim.openstreetmap.org/**', route => route.abort());
    await seedSetting(page, 'mapTiles', true);
}

/** The villages; `name`: Bělokamen's name (a long one for the UI check); the device's Family houses switched off. */
async function seedTownHouses(page: Page, name = 'Bělokamen'): Promise<void> {
    await seedTree(page, {
        kvido: { firstName: 'Kvido', lastName: 'Prouzal', birthDate: '1820', birthPlace: name, birthAddress: 'čp. 16',
            deathDate: '1880', deathPlace: name, deathAddress: 'čp. 16', partners: ['vlasta'] },
        vlasta: { firstName: 'Vlasta', lastName: 'Kvitelková', gender: 'female', birthDate: '1825', birthPlace: name,
            birthAddress: 'čp. 4', deathPlace: name, deathAddress: 'čp. 4', deathDate: '1890', partners: ['kvido'] },
        bohumil: { firstName: 'Bohumil', lastName: 'Prouzal', birthDate: '1850', birthPlace: name, birthAddress: 'čp. 16',
            deathPlace: name, deathAddress: 'čp. 31', deathDate: '1911', parents: ['kvido', 'vlasta'], partners: ['ludmila'] },
        ludmila: { firstName: 'Ludmila', lastName: 'Trnovcová', gender: 'female', birthDate: '1855', birthPlace: 'Hvozdnice',
            birthAddress: 'čp. 3', deathPlace: name, deathAddress: 'čp. 31', deathDate: '1920', partners: ['bohumil'] },
        jaroslav: { firstName: 'Jaroslav', lastName: 'Prouzal', birthDate: '1880', birthPlace: 'Lhotka', birthAddress: 'čp. 8',
            deathPlace: 'Lhotka', deathAddress: 'čp. 8', deathDate: '1950', parents: ['bohumil', 'ludmila'] },
    }, 'Prouzal', 'bohumil');
    await page.evaluate(async (key) => {
        const S = window.Strom;
        S.DataManager.setPlaceGeos(new Map([[key, { lat: 49.5, lon: 15.2 }], ['hvozdnice', { lat: 49.7, lon: 15.6 }]]));
        S.DataManager.setHouseUserData(`${key}|16` as never, { location: { lat: 49.503, lng: 15.204, how: 'manual' } }, 'seed');
        S.DataManager.setHouseUserData(`${key}|4` as never, { location: { lat: 49.4985, lng: 15.1965, how: 'manual' } }, 'seed');
        S.DataManager.setHouseUserData('lhotka|8' as never, { location: { lat: 49.515, lng: 15.235, how: 'manual' } }, 'seed');
        S.SettingsManager.setMapHouses(false);
        await S.TreeManager.flush();
        S.UI.dismissUndoToast();
        document.querySelectorAll('.toast, .family-offer').forEach(t => t.remove());
    }, keyOf(name));
}

/** Is the element inside the map's frame? */
async function insideMap(page: Page, el: Locator): Promise<boolean> {
    const map = (await page.locator('#map-container').boundingBox())!;
    const b = (await el.boundingBox())!;
    return b.x >= map.x && b.y >= map.y && b.x + b.width <= map.x + map.width && b.y + b.height <= map.y + map.height;
}

test.describe('the houses of a town on the map', () => {
    test.use({ viewport: { width: 1280, height: 860 } });

    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
        await stubTiles(page);
        await openApp(page);
    });

    test('On the map frames the town, its houses highlighted, the strip back to the list; × ends it, the device’s choice kept', async ({ page }) => {
        await seedTownHouses(page);
        await page.evaluate(() => window.Strom.UI.showHousesWindow());
        await expect(win(page)).toBeVisible();
        // A town without a house with a point has no action.
        await expect(onMap(page, 'belokamen')).toHaveText('On the map');
        await expect(onMap(page, 'belokamen')).toHaveAttribute('aria-label', 'Houses of Bělokamen on the map');
        await expect(onMap(page, 'lhotka')).toBeVisible();
        await expect(town(page, 'hvozdnice')).toBeVisible();
        await expect(onMap(page, 'hvozdnice')).toHaveCount(0);

        await onMap(page, 'belokamen').click();
        await expect(win(page)).toHaveCount(0);
        await expect(strip(page)).toBeVisible();
        await expect(strip(page).locator('.map-town-view-name')).toHaveText('Houses of Bělokamen');
        await expect(strip(page).locator('.map-town-view-list')).toHaveText('1 house without a location ›');
        // The layer on for this view only: the switch pressed, the device's choice still off.
        await expect(chip(page)).toHaveAttribute('aria-pressed', 'true');
        expect(await page.evaluate(() => localStorage.getItem('strom.map.houses'))).toBe('0');
        // Both houses of the town in the frame, highlighted, apart from each other.
        for (const id of ['belokamen|16', 'belokamen|4']) {
            await expect(pill(page, id)).toHaveClass(/is-town/);
            expect(await insideMap(page, pill(page, id))).toBe(true);
        }
        const zoom = await page.evaluate(() => (window.Strom.UI as unknown as { mapZoom: number }).mapZoom);
        expect(zoom).toBeGreaterThanOrEqual(14);
        // The other town's house stays on the map, quieter (out a few steps it is in the frame).
        for (let i = 0; i < 3; i++) await page.locator('#map-container .map-zoom-out').click();
        await expect(pill(page, 'lhotka|8')).toHaveClass(/is-other-town/);
        await expect(pill(page, 'belokamen|16')).toHaveClass(/is-town/);

        // Back to the town in the Houses window; the view stays under it.
        await strip(page).locator('.map-town-view-list').click();
        await expect(win(page)).toBeVisible();
        await expect(town(page, 'belokamen')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(win(page)).toHaveCount(0);
        await expect(strip(page)).toBeVisible();

        // ×: the view ends, the layer as the device has it (off).
        await strip(page).locator('.map-town-view-x').click();
        await expect(strip(page)).toHaveCount(0);
        await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator('#map-container .map-house-pt')).toHaveCount(0);
        expect(await page.evaluate(() => localStorage.getItem('strom.map.houses'))).toBe('0');
    });

    test('another view ends the town’s view; the switch ends it too and keeps its new choice', async ({ page }) => {
        await seedTownHouses(page);
        await page.evaluate(() => window.Strom.UI.showHousesWindow());
        await onMap(page, 'belokamen').click();
        await expect(strip(page)).toBeVisible();
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('family' as never));
        await expect(page.locator('.person-card').first()).toBeVisible();
        await expect(page.locator('#map-container .map-town-view')).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('map' as never));
        await expect(page.locator('#map-container .map-canvas')).toBeVisible();
        await expect(strip(page)).toHaveCount(0);
        await expect(page.locator('#map-container .map-house-pt.is-town')).toHaveCount(0);

        await page.evaluate(() => window.Strom.UI.showHousesWindow());
        await onMap(page, 'belokamen').click();
        await expect(strip(page)).toBeVisible();
        // The switch pressed in the view: off now and kept so, the view over.
        await chip(page).click();
        await expect(strip(page)).toHaveCount(0);
        await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
        expect(await page.evaluate(() => localStorage.getItem('strom.map.houses'))).toBe('0');
    });
});

test.describe('the houses of a town on the map at 390 px', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('no sideways scroll in the list or on the map with the strip', async ({ page }) => {
        await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
        await stubTiles(page);
        await openApp(page);
        await seedTownHouses(page, 'Bělokamen nad Tichou Hvozdnicí');
        const key = keyOf('Bělokamen nad Tichou Hvozdnicí');
        await page.evaluate(() => window.Strom.UI.showHousesWindow());
        await expect(onMap(page, key)).toBeVisible();
        const over = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(await over()).toBe(0);
        const head = town(page, key).locator('.house-town-hrow');
        expect(await head.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
        await onMap(page, key).click();
        await expect(strip(page)).toBeVisible();
        expect(await over()).toBe(0);
        expect(await insideMap(page, strip(page))).toBe(true);
        expect(await strip(page).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    });
});

/**
 * The UI check (spec 145 T13): German at 1440, 1024 and 390, light and dark, a town of ~30 characters:
 * the heading's "Auf der Karte" and the strip over the map without overflow or overlap. With SNIMKY_DIR set
 * the screenshots are kept there.
 */
test.describe('the town on the map in German (UI check)', () => {
    const NAME = 'Bělokamen nad Tichou Hvozdnicí';
    for (const width of [1440, 1024, 390]) {
        test(`at ${width}`, async ({ page }) => {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
            await stubTiles(page);
            await openApp(page);
            await seedTownHouses(page, NAME);
            await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
            const key = keyOf(NAME);
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                await page.evaluate(() => window.Strom.UI.showHousesWindow());
                await expect(onMap(page, key)).toHaveText('Auf der Karte');
                const head = town(page, key).locator('.house-town-hrow');
                expect(await head.evaluate(el => Math.max(el.scrollWidth - el.clientWidth,
                    document.documentElement.scrollWidth - document.documentElement.clientWidth))).toBeLessThanOrEqual(0);
                const t = (await town(page, key).locator('.house-town-h').boundingBox())!;
                const m = (await onMap(page, key).boundingBox())!;
                expect(t.x + t.width).toBeLessThanOrEqual(m.x + 0.5);
                if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/E-domy-de-${width}-${scheme}.png` });

                await onMap(page, key).click();
                await expect(strip(page).locator('.map-town-view-list')).toHaveText('1 Haus ohne Lage ›');
                await expect(strip(page).locator('.map-town-view-name')).toHaveText(`Häuser von ${NAME}`);
                expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
                expect(await insideMap(page, strip(page))).toBe(true);
                // The strip's parts side by side or wrapped, never over each other.
                const parts = await strip(page).locator(':scope > *').evaluateAll(els => els.map(e => e.getBoundingClientRect().toJSON()));
                for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
                    const a = parts[i], b = parts[j];
                    const apart = a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5;
                    expect(apart).toBe(true);
                }
                // The strip clear of the map's zoom and of the corner's other parts.
                const s = (await strip(page).boundingBox())!;
                for (const other of await page.locator('#map-container .map-topleft > :not(.map-town-view), #map-container .map-zoom-in').all()) {
                    if (!(await other.isVisible())) continue;
                    const o = (await other.boundingBox())!;
                    const apart = s.x + s.width <= o.x + 0.5 || o.x + o.width <= s.x + 0.5 || s.y + s.height <= o.y + 0.5 || o.y + o.height <= s.y + 0.5;
                    expect(apart).toBe(true);
                }
                if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/E-mapa-de-${width}-${scheme}.png` });
                await strip(page).locator('.map-town-view-x').click();
                await expect(strip(page)).toHaveCount(0);
            }
        });
    }
});
