import { test, expect, Page } from '@playwright/test';
import { stubTiles, seedPathTree, choosePerson } from './map-path-fixture.js';

/**
 * Spec 145 T19 §3, §4: the ancestors' path by houses. Places · Houses beside
 * the path's chip only while an ancestor has a house; Houses draws a located
 * house as a pill with its number (two layers behind from two generations,
 * the target's house ringed), a house without a location as its number in a
 * dashed tab beside its town's point; the house's bubble and the legend's
 * foot. The tree is invented (map-path-fixture): Orrin and his father Corwen
 * were born in Eta čp. 16 (placed by hand), Maelis in Theta čp. 30 (no
 * location), Tamsin in Zeta without a house.
 */

const HOUSES = {
    orrin: { firstName: 'Orrin', lastName: 'Quillfen', gender: 'male', birthDate: '1920', birthPlace: 'Eta', birthAddress: 'čp. 16', parents: ['corwen', 'ysolde'], partners: ['maelis'] },
    corwen: { firstName: 'Corwen', lastName: 'Quillfen', gender: 'male', birthDate: '1890', birthPlace: 'Eta', birthAddress: 'čp. 16', parents: ['ansel'], partners: ['ysolde'] },
    maelis: { firstName: 'Maelis', lastName: 'Ostrowbek', gender: 'female', birthDate: '1922', birthPlace: 'Theta', birthAddress: 'čp. 30' },
};

async function seedHousesPath(page: Page): Promise<void> {
    await stubTiles(page);
    await seedPathTree(page, HOUSES);
    await page.evaluate(async () => {
        // Far enough from Eta's point to stand apart at the path's framing.
        window.Strom.DataManager.setHouseUserData('eta|16' as never, { location: { lat: 49.9, lng: 15.9, how: 'manual' } }, 'seed');
        await window.Strom.TreeManager.flush();
        window.Strom.TreeRenderer.render();
    });
    await choosePerson(page, 'Tamsin', /Tamsin/);
}

const unit = (page: Page) => page.locator('.map-path-unit');

test('Places · Houses: Houses draws the house as a pill, the house without a location beside its town; the choice is remembered', async ({ page }) => {
    await seedHousesPath(page);
    const seg = unit(page);
    await expect(seg).toBeVisible();
    await expect(seg).toHaveAttribute('aria-label', 'Path by');
    await expect(seg.getByRole('button', { name: 'Places' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.map-markers .map-path-house')).toHaveCount(0);

    await expect(page.locator('.map-lines-legend button.map-lines-row').first().locator('.map-lines-sub')).not.toContainText('main house');
    const framed = await page.evaluate(() => [window.Strom.UI.mapCenter, window.Strom.UI.mapZoom]);
    await seg.getByRole('button', { name: 'Houses' }).click();
    await expect(seg.getByRole('button', { name: 'Houses' })).toHaveAttribute('aria-pressed', 'true');
    // The map stays where it was.
    expect(await page.evaluate(() => [window.Strom.UI.mapCenter, window.Strom.UI.mapZoom])).toEqual(framed);

    // Eta čp. 16 of two generations (Corwen, Orrin): a pill with layers behind.
    const pill = page.locator('.map-markers .map-path-house');
    await expect(pill).toHaveCount(1);
    await expect(pill).toHaveAttribute('aria-label', 'Eta čp. 16');
    await expect(pill).toHaveClass(/is-gens/);
    await expect(pill.locator('.map-marker-label')).toHaveText('čp. 16 · 2 generations');
    // Theta čp. 30 has no location: its number in a dashed tab at Theta's point.
    const theta = page.locator('.map-path-point[aria-label="Theta"]');
    await expect(theta.locator('.map-path-houseno')).toHaveText('čp. 30');
    await expect(theta.locator('.map-marker-label')).toHaveText('Theta');

    // The legend's foot: who is in a house, which houses have a location, the key of the points.
    const legend = page.locator('.map-lines-legend');
    await expect(legend.locator('.map-lines-houses')).toHaveText(
        '3 ancestors in houses, 3 in the town only. The location is known for 1 of 2 houses.');
    await expect(legend.locator('.map-lines-key li')).toHaveText([/house with a location$/, /house without a location, town point$/, /town only$/]);
    // A line's row names its main house, unbroken (spec 145 T19 §7); Places leaves it out.
    const sub0 = legend.locator('button.map-lines-row').first().locator('.map-lines-sub');
    await expect(sub0).toHaveText(/ · main house čp.\u00a016\u00a0Eta$/);

    // Remembered on this device.
    expect(await page.evaluate(() => localStorage.getItem('strom.map.pathUnit'))).toBe('houses');
    await page.reload();
    await expect.poll(() => page.evaluate(() => window.Strom.UI.mapPathUnit())).toBe('houses');
    await page.evaluate(() => localStorage.removeItem('strom.map.pathUnit'));
});

test('the house bubble: its name, generations, years and surname, each person\'s relation; its page and the town\'s houses', async ({ page }) => {
    await seedHousesPath(page);
    await unit(page).getByRole('button', { name: 'Houses' }).click();
    const pill = page.locator('.map-markers .map-path-house');
    await pill.click();
    await expect(pill).toHaveClass(/is-open/);
    const popup = page.locator('.map-popup');
    await expect(popup.locator('.map-popup-head strong')).toHaveText('Eta čp. 16');
    await expect(popup.locator('.map-popup-summary')).toHaveText('2 generations · 1890–1920 · Quillfen');
    const rows = popup.locator('.map-popup-person--row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('.map-popup-person-sub')).toHaveText("father's father");
    await expect(rows.nth(1).locator('.map-popup-person-sub')).toHaveText('father');
    // A row unfolds the person's page and the path to them.
    await rows.nth(1).click();
    await expect(popup.locator('.map-popup-person-acts .map-popup-act')).toHaveText(['Person page ›', 'Show in tree ›', '◎ Path to this person']);
    await expect(popup.locator('.map-popup-hfoot .map-popup-house-page')).toHaveText('House page ›');
    await expect(popup.locator('.map-popup-hfoot .map-popup-town-houses')).toBeVisible();

    // Theta's bubble says the house without a location and leads to its page.
    await page.locator('.map-popup-close').click();
    await page.locator('.map-path-point[aria-label="Theta"]').click();
    const maelis = popup.locator('.map-popup-person--row', { hasText: 'Maelis' });
    await expect(maelis.locator('.map-popup-person-sub')).toHaveText('čp. 30 – house location unknown');
    await maelis.click();
    // Maelis has no ancestor on the map: no path to her.
    await expect(popup.locator('.map-popup-person-acts .map-popup-act')).toHaveText(['Person page ›', 'Show in tree ›', 'House page ›']);
    await page.evaluate(() => localStorage.removeItem('strom.map.pathUnit'));
});

test('zoomed out a house near its town folds into the town point; Places brings the towns back', async ({ page }) => {
    await seedHousesPath(page);
    await unit(page).getByRole('button', { name: 'Houses' }).click();
    await expect(page.locator('.map-markers .map-path-house')).toHaveCount(1);
    // Far out the house stands on Eta's point: no pill, Eta's point carries its people.
    await page.evaluate(() => { window.Strom.UI.mapZoom = 3; window.Strom.UI.refreshMapPath(); });
    await expect(page.locator('.map-markers .map-path-house')).toHaveCount(0);
    await expect(page.locator('.map-path-point[aria-label="Eta"]')).toHaveCount(1);
    await unit(page).getByRole('button', { name: 'Places' }).click();
    await expect(page.locator('.map-path-houseno')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('strom.map.pathUnit'))).toBe('places');
});

test('the path by houses frees the Family houses: on beside the path (its own houses once), every kind may go off; by places and without the path greyed', async ({ page }) => {
    // Pellwick čp. 40 in Eta, located, is nobody's on the path: the layer's own pill.
    await stubTiles(page);
    await seedPathTree(page, {
        ...HOUSES,
        bram: { firstName: 'Bram', lastName: 'Pellwick', gender: 'male', birthDate: '1960', birthPlace: 'Eta', birthAddress: 'čp. 40' },
    });
    await page.evaluate(async () => {
        window.Strom.DataManager.setHouseUserData('eta|16' as never, { location: { lat: 49.9, lng: 15.9, how: 'manual' } }, 'seed');
        window.Strom.DataManager.setHouseUserData('eta|40' as never, { location: { lat: 49.2, lng: 15.4, how: 'manual' } }, 'seed');
        await window.Strom.TreeManager.flush();
        window.Strom.TreeRenderer.render();
    });
    const houses = page.locator('#map-container .map-kind-houses');
    const layerPill = (key: string) => page.locator(`#map-container .map-house-pt[data-house="${key}"]`);
    const kind = (k: string) => page.locator(`#map-container .map-kind[data-kind="${k}"]`);
    // Migration without a path: greyed, as before.
    await expect(houses).toHaveAttribute('aria-disabled', 'true');
    await expect(houses).toHaveAttribute('title', 'Houses are not shown in migration.');

    await choosePerson(page, 'Tamsin', /Tamsin/);
    // By places: greyed still.
    await expect(houses).toHaveAttribute('aria-disabled', 'true');
    await expect(layerPill('eta|40')).toHaveCount(0);

    // By houses: free and on (this device's setting); the path's house a path pill only, the other house the layer's.
    await unit(page).getByRole('button', { name: 'Houses' }).click();
    await expect(houses).not.toHaveAttribute('aria-disabled', 'true');
    await expect(houses).toHaveAttribute('aria-pressed', 'true');
    await expect(layerPill('eta|40')).toHaveCount(1);
    await expect(layerPill('eta|16')).toHaveCount(0);
    await expect(page.locator('.map-markers .map-path-house')).toHaveCount(1);
    // Zoomed out the layer's house stays a pill: the path draws no town point for it to fold into.
    const view = await page.evaluate(() => [window.Strom.UI.mapCenter, window.Strom.UI.mapZoom]);
    await page.evaluate(() => { window.Strom.UI.mapZoom = 3; window.Strom.UI.refreshMapPath(); });
    await expect(layerPill('eta|40')).toHaveCount(1);
    await page.evaluate(([c, z]) => { window.Strom.UI.mapCenter = c as never; window.Strom.UI.mapZoom = z as number; window.Strom.UI.refreshMapPath(); }, view);

    // Every kind goes off: the path and the houses stay, the time bar too.
    for (const k of ['birth', 'death', 'wedding', 'event']) {
        if (await kind(k).getAttribute('aria-pressed') === 'true') await kind(k).click();
    }
    for (const k of ['birth', 'death', 'wedding', 'event']) await expect(kind(k)).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.map-kind-tip')).toHaveCount(0);
    await expect(page.locator('#map-timebar')).toBeVisible();
    await expect(page.locator('.map-path-chip')).toBeVisible();
    await expect(page.locator('.map-markers .map-path-house')).toHaveCount(1);
    await expect(layerPill('eta|40')).toHaveCount(1);
    // The layer's pill opens its house's bubble.
    await layerPill('eta|40').click();
    await expect(page.locator('.map-popup .map-popup-head strong')).toHaveText('Eta čp. 40');
    await page.locator('.map-popup-close').click();

    // Switched off and on again beside the path; off brings Births back.
    await houses.click();
    await expect(houses).toHaveAttribute('aria-pressed', 'false');
    await expect(layerPill('eta|40')).toHaveCount(0);
    await expect(kind('birth')).toHaveAttribute('aria-pressed', 'true');
    await houses.click();
    await expect(layerPill('eta|40')).toHaveCount(1);

    // Back to places: greyed, the layer's pill gone; closing the path keeps the layer as it was set.
    await unit(page).getByRole('button', { name: 'Places' }).click();
    await expect(houses).toHaveAttribute('aria-disabled', 'true');
    await expect(layerPill('eta|40')).toHaveCount(0);
    await page.locator('.map-path-chip-clear').click();
    await expect(houses).toHaveAttribute('aria-disabled', 'true');
    expect(await page.evaluate(() => localStorage.getItem('strom.map.houses'))).toBe('1');
    await page.evaluate(() => localStorage.removeItem('strom.map.pathUnit'));
});

test('a tree without houses has no Places · Houses, the picker no "in houses"', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page);
    await choosePerson(page, 'Tamsin', /Tamsin/);
    await expect(page.locator('.map-path-chip')).toBeVisible();
    await expect(unit(page)).toBeHidden();
    await expect(page.locator('.map-markers .map-path-house')).toHaveCount(0);
});

test('the picker counts the ancestors in houses', async ({ page }) => {
    await seedHousesPath(page);
    await page.locator('.map-path-chip-open').click();
    const picker = page.locator('.map-path-picker');
    await picker.locator('.path-picker-input').fill('Tamsin');
    await expect(picker.locator('.path-picker-row', { hasText: 'Tamsin' }).locator('.path-picker-sub')).toHaveText('* 1950 · 6 ancestors on the map · 3 in houses');
});

for (const [width, height] of [[1440, 900], [1024, 768], [390, 844], [844, 390]] as const) {
    test.describe(`German at ${width} × ${height}`, () => {
        test.use(width <= 844 && (width === 390 || height === 390)
            ? { viewport: { width, height }, hasTouch: true, isMobile: true }
            : { viewport: { width, height } });

        for (const scheme of ['light', 'dark'] as const) {
            test(`${scheme}: the chip with Orte · Häuser, the pills and the house bubble fit and overlap nothing`, async ({ page }) => {
                await page.emulateMedia({ colorScheme: scheme });
                await stubTiles(page);
                await seedPathTree(page, {
                    ...HOUSES,
                    tamsin: { firstName: 'Tamsin Wilhelmina', lastName: 'Quillfen-Ostrowbek', gender: 'female', birthDate: '1950', birthPlace: 'Zeta', parents: ['orrin', 'maelis'] },
                });
                await page.evaluate(async () => {
                    window.Strom.DataManager.setHouseUserData('eta|16' as never, { location: { lat: 49.9, lng: 15.9, how: 'manual' } }, 'seed');
                    await window.Strom.TreeManager.flush();
                    window.Strom.TreeRenderer.render();
                    window.Strom.UI.setLanguage('de' as never);
                });
                await choosePerson(page, 'Tamsin', /Tamsin/);
                const seg = unit(page);
                await seg.getByRole('button', { name: 'Häuser' }).click();
                await expect(seg.getByRole('button', { name: 'Häuser' })).toHaveAttribute('aria-pressed', 'true');
                const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
                    a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
                const sb = (await seg.boundingBox())!;
                expect(sb.x).toBeGreaterThanOrEqual(0);
                expect(sb.x + sb.width).toBeLessThanOrEqual(width);
                expect(sb.height).toBe(width === 390 ? 44 : height === 390 ? 40 : 36);
                for (const sel of ['.map-path-chip', '.map-zoom-in', '.map-time-toggle', '.map-kinds-btn:visible, .map-kinds:visible', '.map-scope-btn:visible, .map-scope:visible']) {
                    const other = page.locator(sel).first();
                    if (await other.isVisible()) expect(overlap(sb, (await other.boundingBox())!), sel).toBe(false);
                }
                // On a phone the chip a row above, the segment after the kinds.
                if (width === 390) {
                    const cb = (await page.locator('.map-path-chip').boundingBox())!;
                    expect(sb.y).toBeGreaterThan(cb.y + cb.height - 1);
                    const kb = (await page.locator('.map-kinds-btn').boundingBox())!;
                    expect(sb.x).toBeGreaterThan(kb.x);
                }
                expect(await seg.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
                expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
                await page.screenshot({ path: `test-results/1216b-houses-de-${width}-${scheme}.png` });

                // The house bubble fits.
                await page.evaluate(() => window.Strom.UI.showMapPlace('house:eta|16'));
                const popup = page.locator('.map-popup');
                await expect(popup.locator('.map-popup-summary')).toHaveText('2 Generationen · 1890–1920 · Quillfen');
                expect(await popup.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
                const pb = (await popup.boundingBox())!;
                expect(pb.x + pb.width).toBeLessThanOrEqual(width);
                await page.screenshot({ path: `test-results/1216b-house-bubble-de-${width}-${scheme}.png` });
            });
        }
    });
}
