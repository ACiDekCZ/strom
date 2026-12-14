import { test, expect, Page, Locator } from '@playwright/test';
import { openApp, seedTree, seedSetting } from './helpers.js';

/**
 * The look of a town's houses on the map and of a house's portrait (spec 145 T13, T14), German, light and dark:
 * 1. a phone held sideways (844 × 390): the strip over the map shows the town's name (cut with "…", whole in its
 *    title) and does not overflow; the town's placed houses stand clear of the map's panels (the corner, the status
 *    bar, the zoom buttons), the offer of Migration over time waits while the town's view is on;
 * 2. the house page with a portrait at 1440 (and 1024): the house's name breaks between words, never inside one;
 * 3. the portrait's zoom at 390: author · licence on up to two lines and the Source link whole under them.
 *
 * An invented village with a long one-word name: Oberhinterwaldsteinbach an der Kleinen Mühlenache, Nr. 1 and Nr. 2
 * placed by hand, Nr. 3, 4 and 5 without a point; Lindenau Nr. 5 with a point of its town (so the tree has two dated places).
 */

const TOWN = 'Oberhinterwaldsteinbach an der Kleinen Mühlenache';
const CREDIT = 'Heimatverein Oberhinterwaldsteinbach an der Kleinen Mühlenache';
const SOURCE = 'https://example.org/bilder/haus-1.jpg';

/** The key of a town's name (as places.ts placeKey). */
const keyOf = (name: string): string =>
    name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[.,;]/g, ' ').replace(/\s+/g, ' ').trim();
const KEY = keyOf(TOWN);

const strip = (page: Page): Locator => page.locator('#map-container .map-town-view');
const win = (page: Page): Locator => page.locator('#houses-modal');

/** Today's tiles answered here: nothing reaches a map server (`ack`: the first map's sentence already agreed to). */
async function stubTiles(page: Page, ack = true): Promise<void> {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.route('**://tile.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: png }));
    await page.route('**://nominatim.openstreetmap.org/**', route => route.abort());
    if (ack) await seedSetting(page, 'mapTiles', true);
}

/**
 * All five houses of the town placed north of its point (none merged into it) and apart north to south, the frame's
 * height is what counts (Nr. 1 and 2 moved there too).
 */
const SPREAD: [string, number, number][] = [
    ['1', 49.586, 15.14], ['2', 49.581, 15.17], ['3', 49.576, 15.20], ['4', 49.571, 15.23], ['5', 49.566, 15.26]];

async function seedVillage(page: Page, unplaced = false, spread = false): Promise<void> {
    await seedTree(page, {
        // A place without a point: the map's places bar at its foot ("N Orte auf der Karte, 1 ohne Position").
        ...(unplaced ? { klara: { firstName: 'Klara', lastName: 'Becker', gender: 'female', birthDate: '1931', birthPlace: 'Kleinzell',
            parents: ['wilhelm', 'anna'] } } : {}),
        wilhelm: { firstName: 'Wilhelm', lastName: 'Becker', birthDate: '1898', birthPlace: TOWN, birthAddress: 'Nr. 1',
            deathDate: '1960', deathPlace: TOWN, deathAddress: 'Nr. 2', partners: ['anna'] },
        anna: { firstName: 'Anna', lastName: 'Lorenz', gender: 'female', birthDate: '1902', birthPlace: 'Lindenau',
            birthAddress: 'Nr. 5', deathDate: '1970', deathPlace: TOWN, deathAddress: 'Nr. 2', partners: ['wilhelm'] },
        thomas: { firstName: 'Thomas', lastName: 'Becker', birthDate: '1925', birthPlace: TOWN, birthAddress: 'Nr. 1',
            deathDate: '1990', deathPlace: TOWN, deathAddress: 'Nr. 3', parents: ['wilhelm', 'anna'] },
        maria: { firstName: 'Maria', lastName: 'Becker', gender: 'female', birthDate: '1928', birthPlace: TOWN, birthAddress: 'Nr. 4',
            deathDate: '1995', deathPlace: TOWN, deathAddress: 'Nr. 5', parents: ['wilhelm', 'anna'] },
    }, 'Becker', 'thomas');
    await page.evaluate(async ({ key, credit, source, spread }) => {
        const S = window.Strom;
        // Spread: Lindenau's point set by hand, the town's by the map out of three towns of its name (the places bar's
        // legend under its buttons, with its "!" line: the short room between the corner and the bar).
        S.DataManager.setPlaceGeos(new Map([[key, { lat: 49.5, lon: 15.2, ...(spread.length ? { townChoices: 3 } : {}) }],
            ['lindenau', { lat: 49.62, lon: 15.45, ...(spread.length ? { origin: 'hand' as const } : {}) }]]));
        S.DataManager.setHouseUserData(`${key}|2` as never, { location: { lat: 49.4986, lng: 15.1968, how: 'manual' } }, 'seed');
        // A portrait of the house drawn here (a web picture with its author, licence and page).
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const g = c.getContext('2d')!;
        g.fillStyle = '#d9c4a0'; g.fillRect(0, 0, 256, 256);
        g.fillStyle = '#8a6d3b'; g.fillRect(64, 120, 128, 100);
        S.DataManager.setHouseUserData(`${key}|1` as never, {
            location: { lat: 49.5031, lng: 15.2043, how: 'manual' },
            portrait: c.toDataURL('image/jpeg', 0.8),
            portraitSource: { by: 'user', from: { kind: 'web', url: source }, region: { x: 0, y: 0, w: 1, h: 1 },
                credit, license: 'CC BY-SA 4.0', source },
        } as never, 'seed');
        for (const [nr, lat, lng] of spread) S.DataManager.setHouseUserData(`${key}|${nr}` as never, { location: { lat, lng, how: 'manual' } }, 'seed');
        S.SettingsManager.setMapHouses(false);
        await S.TreeManager.flush();
        S.UI.dismissUndoToast();
        document.querySelectorAll('.toast, .family-offer').forEach(t => t.remove());
    }, { key: KEY, credit: CREDIT, source: SOURCE, spread: spread ? SPREAD : [] });
    await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
}

type Box = { x: number; y: number; width: number; height: number };
const apart = (a: Box, b: Box): boolean =>
    a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5;

const overflow = (page: Page): Promise<number> =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** The words of an element broken over two lines (a word's range with more than one line box). */
const brokenWords = (el: Locator): Promise<string[]> => el.evaluate(h => {
    const out: string[] = [];
    const walker = document.createTreeWalker(h, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.textContent ?? '';
        for (const m of text.matchAll(/\S+/g)) {
            const r = document.createRange();
            r.setStart(n, m.index!);
            r.setEnd(n, m.index! + m[0].length);
            const tops = new Set([...r.getClientRects()].filter(b => b.width > 0).map(b => Math.round(b.top)));
            if (tops.size > 1) out.push(m[0]);
        }
    }
    return out;
});

const snap = async (page: Page, name: string): Promise<void> => {
    if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/${name}.png` });
};

test.describe('a town on the map, a phone held sideways (844 × 390)', () => {
    test.use({ viewport: { width: 844, height: 390 } });

    for (const unplaced of [false, true]) test(`the strip shows the town cut with its whole name in the title; the houses clear of the panels, no offer over them${unplaced ? ' (a place without a point: the places bar)' : ''}`, async ({ page }) => {
        await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
        // With the places bar the map's first sentence comes first (the frame is taken behind it, its bar hidden).
        await stubTiles(page, !unplaced);
        // The offer of Migration over time not yet spent: it would come on the map.
        await openApp(page, { mapTimeTip: true });
        await seedVillage(page, unplaced);
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.evaluate(() => window.Strom.UI.showHousesWindow());
            const onMap = win(page).locator(`.house-town[data-town="${KEY}"] .house-town-map`);
            await expect(onMap).toHaveText('Auf der Karte');
            await onMap.click();
            const agree = page.locator('#map-container .map-tiles-notice button');
            if (unplaced && scheme === 'light') await agree.click();
            await expect(strip(page)).toBeVisible();
            const name = strip(page).locator('.map-town-view-name');
            await expect(name).toHaveAttribute('title', `Häuser von ${TOWN}`);
            await expect(strip(page).locator('.map-town-view-list')).toHaveText('3 Häuser ohne Lage ›');
            // The name readable (a good part of it, beside the scope it had none), the strip without overflow.
            expect((await name.boundingBox())!.width).toBeGreaterThan(160);
            expect(await strip(page).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
            expect(await overflow(page)).toBe(0);
            await expect(strip(page).locator('.map-town-view-list')).toBeVisible();
            await expect(strip(page).locator('.map-town-view-x')).toBeVisible();
            // No offer over the town's houses.
            await expect(page.locator('#map-container .map-time-tip')).toHaveCount(0);
            // Both placed houses of the town in the free room: not under the corner, the status bar or the zoom buttons.
            const pills = page.locator('#map-container .map-house-pt.is-town');
            await expect(pills).toHaveCount(2);
            const map = (await page.locator('#map-container').boundingBox())!;
            const panels: Box[] = [];
            for (const sel of ['.map-topleft > *', '.map-status', '.map-controls']) {
                for (const el of await page.locator(`#map-container ${sel}`).all()) {
                    if (await el.isVisible()) panels.push((await el.boundingBox())!);
                }
            }
            for (const pill of await pills.all()) {
                const b = (await pill.boundingBox())!;
                expect(b.x >= map.x && b.y >= map.y && b.x + b.width <= map.x + map.width && b.y + b.height <= map.y + map.height).toBe(true);
                for (const p of panels) expect(apart(b, p)).toBe(true);
            }
            if (unplaced) await expect(page.locator('#map-container .map-status-find')).toBeVisible();
            await snap(page, `po-de-${scheme}-844x390-mapa-obce${unplaced ? '-bez-polohy' : ''}`);
            await strip(page).locator('.map-town-view-x').click();
            await expect(strip(page)).toHaveCount(0);
        }
    });

});

test.describe('a town on the map, a phone held sideways (844 × 390), touch', () => {
    test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });

    // The room between the corner and the places bar is lower than twice the frame's usual room: the frame keeps a
    // smaller one there, it does not take the whole map's height (the north house lay on the places bar, 1213).
    test('five houses far apart north to south stay between the corner and the places bar', async ({ page }) => {
        await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
        await stubTiles(page);
        await openApp(page, { mapTimeTip: true });
        await seedVillage(page, true, true);
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.evaluate(() => window.Strom.UI.showHousesWindow());
            await win(page).locator(`.house-town[data-town="${KEY}"] .house-town-map`).click();
            await expect(strip(page)).toBeVisible();
            const pills = page.locator('#map-container .map-house-pt.is-town');
            await expect(pills).toHaveCount(5);
            await expect(page.locator('#map-container .map-status')).toBeVisible();
            const corner = (await page.locator('#map-container .map-topleft').boundingBox())!;
            const bar = (await page.locator('#map-container .map-status').boundingBox())!;
            // The case of 1213: less than 96 px between the corner and the bar.
            expect(bar.y - (corner.y + corner.height)).toBeLessThan(96 + 16);
            const panels: Box[] = [];
            for (const sel of ['.map-topleft > *', '.map-status', '.map-controls']) {
                for (const el of await page.locator(`#map-container ${sel}`).all()) {
                    if (await el.isVisible()) panels.push((await el.boundingBox())!);
                }
            }
            for (const pill of await pills.all()) {
                const b = (await pill.boundingBox())!;
                expect(b.y).toBeGreaterThanOrEqual(corner.y + corner.height);
                expect(b.y + b.height).toBeLessThanOrEqual(bar.y);
                for (const p of panels) expect(apart(b, p)).toBe(true);
            }
            expect(await overflow(page)).toBe(0);
            await snap(page, `po-de-${scheme}-844x390-mapa-obce-rozlozene`);
            await strip(page).locator('.map-town-view-x').click();
            await expect(strip(page)).toHaveCount(0);
        }
    });
});

test.describe('the house page with a portrait: the name breaks between words', () => {
    for (const width of [1440, 1024, 390]) {
        test(`at ${width}`, async ({ page }) => {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
            await openApp(page);
            await seedVillage(page);
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                await page.evaluate(k => window.Strom.UI.openHousePage(k), `${KEY}|1`);
                const hero = page.locator('#house-page-modal #hp-sec-facts');
                await expect(hero.locator('.pp-portrait-col [data-pp-zoom]')).toBeVisible();
                const h1 = hero.locator('h1.pp-name');
                await expect(h1).toContainText('Oberhinterwaldsteinbach');
                // A phone's column is narrower than the one word at the heading's size: there the page only must not overflow.
                if (width > 640) expect(await brokenWords(h1)).toEqual([]);
                expect(await hero.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
                expect(await overflow(page)).toBe(0);
                // The heading beside the portrait, never over it.
                const pic = (await hero.locator('.pp-portrait-col').boundingBox())!;
                expect(apart(pic, (await h1.boundingBox())!)).toBe(true);
                await snap(page, `po-de-${scheme}-${width}-stranka-domu`);
                await page.keyboard.press('Escape');
                await expect(page.locator('#house-page-modal')).toBeHidden();
            }
        });
    }
});

test.describe('the portrait\'s zoom: the source with its link always in sight', () => {
    for (const width of [390, 1440]) {
        test(`at ${width}`, async ({ page }) => {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
            await openApp(page);
            await seedVillage(page);
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                await page.evaluate(k => window.Strom.UI.openHousePage(k), `${KEY}|1`);
                await page.locator('#house-page-modal #hp-sec-facts [data-pp-zoom]').click();
                const credit = page.locator('#attachment-overlay #image-viewer-note.iv-credit');
                await expect(credit).toBeVisible();
                await expect(credit).toHaveText(`${CREDIT} · CC BY-SA 4.0 · Quelle: example.org ↗`);
                const text = credit.locator('.iv-credit-text');
                await expect(text).toHaveAttribute('title', `${CREDIT} · CC BY-SA 4.0`);
                const link = credit.locator('a');
                await expect(link).toHaveText('Quelle: example.org ↗');
                // The link whole inside the line, the line inside the screen, nothing cut off sideways.
                const c = (await credit.boundingBox())!;
                const l = (await link.boundingBox())!;
                expect(l.x >= c.x - 0.5 && l.x + l.width <= c.x + c.width + 0.5 && l.y >= c.y - 0.5 && l.y + l.height <= c.y + c.height + 0.5).toBe(true);
                expect(c.x >= 0 && c.x + c.width <= width).toBe(true);
                expect(await link.evaluate(a => a.scrollWidth - a.clientWidth)).toBeLessThanOrEqual(0);
                // A phone: the licence in sight too (the text on up to two lines, the link under it).
                if (width === 390) {
                    const t = (await text.boundingBox())!;
                    expect(t.y + t.height).toBeLessThanOrEqual(l.y + 0.5);
                    const shown = await text.evaluate(el => el.scrollHeight <= el.clientHeight + 1);
                    expect(shown).toBe(true);
                }
                // Clear of the zoom bar's buttons.
                for (const b of await page.locator('#attachment-overlay .image-viewer-tools button').all()) {
                    if (await b.isVisible()) expect(apart(c, (await b.boundingBox())!)).toBe(true);
                }
                await snap(page, `po-de-${scheme}-${width}-zvetseni`);
                await page.keyboard.press('Escape');
                await expect(credit).toBeHidden();
                await page.keyboard.press('Escape');
                await expect(page.locator('#house-page-modal')).toBeHidden();
            }
        });
    }
});
