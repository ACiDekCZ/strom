import { test, expect, Page } from '@playwright/test';
import { seedSetting } from './helpers.js';
import {
    fakeBridge, fakeHousePictureFile, fakeHousePictureRoutes, fakeMaterial, openResearch, poll, researchGed, BRIDGE, UUID,
    type FakeBridge, type FakeHousePictures, type FakeHousePicturesHouse,
} from './research-bridge.js';

/**
 * A house without a portrait shows the picture its research keeps at once (spec 145 T38): in the Houses list, on its
 * page, in the gallery, on the map and enlarged, also in a tree followed live, where no automatic portrait is made.
 * Only shown: nothing of it in the tree, in the stored images or sent. A portrait removed by hand and an older
 * research stay as before; the automatic portrait takes the picture's place without a blink.
 * A fake bridge with invented data: the Fíšek family of Bělokamen čp. 16.
 */

const KEY = 'belokamen|16';
const SHA = 'c3'.repeat(32);
const LINKS = ['send', 'open', 'live', 'app', 'setup'];
const MEDIA_ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
/** Without `house.picture`: no automatic portrait (the header's offer stays). */
const BASE_FEATURES = ['house', 'house.material', 'house.look', 'material.list', 'material.thumb', 'material.assign'];
const SOURCE_URL = 'https://commons.wikimedia.org/wiki/File:Fiskovi_cp16.jpg';

const storedImage = (): Record<string, unknown> => ({
    url: SOURCE_URL, license: 'CC BY-SA 4.0', credit: 'Archiv Brodek', file: 'I0007', sha: SHA, mime: 'image/jpeg', house: true,
    at: '2027-03-02T10:00:00Z', taken: true,
});

function house(images: Record<string, unknown>[]): FakeHousePicturesHouse {
    return {
        row: {
            id: 'A0001', key: KEY, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: '16', persons: 2,
            years: { from: 1820, to: 1880 }, state: 'done', at: '2027-03-01T09:00:00Z',
            summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 },
        },
        images,
    };
}

interface Setup {
    bridge: FakeBridge;
    houses: FakeHousePictures;
}

async function setup(page: Page, opts: { images?: Record<string, unknown>[]; features?: string[]; picture?: boolean; ged?: string } = {}): Promise<Setup> {
    // Not at midnight UTC: the toasts' dates stay on their day.
    await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
    const h = house(opts.images ?? [storedImage()]);
    const file = fakeHousePictureFile(h);
    const material = fakeMaterial({ files: file ? [file] : [], batches: [], people: {} });
    const bridge = await fakeBridge(page, {
        accepts: MEDIA_ACCEPTS, features: opts.features ?? BASE_FEATURES, links: LINKS, material, treeGed: opts.ged ?? researchGed(),
        statusExtra: { houses: { on: false, rev: 'r1', counts: { done: 1, running: 0, queued: 0, waiting: 0, held: 0 } } },
    });
    const houses = await fakeHousePictureRoutes(page, { houses: [h], picture: opts.picture ?? true });
    await openResearch(page, { media: true, ...(opts.ged ? { ged: opts.ged } : {}) });
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts: MEDIA_ACCEPTS });
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            if (p.firstName === 'Josef') {
                dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820',
                    deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1880' } as never);
            }
            if (p.firstName === 'Jan') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1850' } as never);
        }
    });
    await poll(page);
    return { bridge, houses };
}

const FEATURES = [...BASE_FEATURES, 'house.picture'];
const win = (page: Page) => page.locator('#house-page-modal');
const portrait = (page: Page) => win(page).locator('#hp-sec-facts [data-pp-zoom] img');
const row = (page: Page) => page.locator(`#houses-modal [data-house="${KEY}"]`).first();
const call = (page: Page, fn: string, ...args: unknown[]) => page.evaluate(([fn, args]) => {
    (window.Strom.UI as unknown as Record<string, (...a: unknown[]) => unknown>)[fn as string](...args as unknown[]);
}, [fn, args] as const);
const follow = (page: Page) => page.evaluate(() => { const dm = window.Strom.DataManager; dm.setLiveTree(dm.getCurrentTreeId()); });
const user = (page: Page) => page.evaluate(k => (window.Strom.DataManager.getData().houses as Record<string, { portrait?: string }> | undefined)?.[k] ?? null, KEY);
/** The picture is drawn: not the empty stand-in of one on its way. */
const drawn = (img: ReturnType<typeof portrait>) => expect.poll(() => img.evaluate((i: HTMLImageElement) => i.src.startsWith('blob:') && i.naturalWidth > 1)).toBe(true);
/** Every request that is not a read. */
const watchSends = (page: Page): string[] => {
    const sent: string[] = [];
    page.on('request', r => { if (r.url().startsWith(BRIDGE) && r.method() === 'POST') sent.push(new URL(r.url()).pathname); });
    return sent;
};

for (const [name, size] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
    test.describe(`at ${name}`, () => {
        test.use({ viewport: size });

        test('a tree followed live: the list, the page, enlarged with its source, the gallery and the map; nothing stored or sent', async ({ page }) => {
            const tile = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
            await page.route('**://tile.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: tile }));
            await seedSetting(page, 'mapTiles', true);
            await setup(page, { features: FEATURES });
            await page.evaluate(k => window.Strom.DataManager.setHouseUserData(k as never, { location: { lat: 49.5, lng: 15.2, how: 'manual' } } as never, 'seed'), KEY);
            await follow(page);
            await page.evaluate(() => window.Strom.UI.dismissUndoToast());
            const before = await user(page);
            const sent = watchSends(page);
            await page.evaluate(() => { void (window.Strom.UI as unknown as { loadHouseStates(rev?: string): Promise<void> }).loadHouseStates('r2'); });
            await call(page, 'showHousesWindow', {});
            await drawn(row(page).locator('img').first());
            await page.screenshot({ path: test.info().outputPath(`list-${name}.png`) });
            await call(page, 'closeHousesWindow');

            await call(page, 'openHousePage', KEY);
            await drawn(portrait(page));
            await expect(win(page).locator('#hp-sec-facts')).toContainText('Archiv Brodek');
            await page.screenshot({ path: test.info().outputPath(`page-${name}.png`) });
            await win(page).locator('#hp-sec-facts [data-pp-zoom]').click();
            const ov = page.locator('#attachment-overlay');
            await expect(ov.locator('#image-viewer-note.iv-credit')).toHaveText('Archiv Brodek · CC BY-SA 4.0 · Source: commons.wikimedia.org ↗');
            await expect.poll(() => ov.locator('img').first().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(1);
            await page.keyboard.press('Escape');
            await expect(ov).toBeHidden();
            await win(page).locator('.pp-more').click();
            await win(page).locator('.pp-menu [data-hp-menu="map"]').click();
            await drawn(page.locator('.map-popup img').first());
            await page.keyboard.press('Escape');

            await call(page, 'openHousesGallery', {});
            const thumb = page.locator('#houses-gallery-modal .pp-gal-thumb');
            await expect(thumb).toHaveCount(1);
            await drawn(thumb.locator('img'));
            await thumb.click();
            await expect(ov).toContainText('Archiv Brodek');
            await expect.poll(() => ov.locator('img').first().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(1);

            expect(await user(page)).toEqual(before);
            expect(sent.filter(p => !p.endsWith('/sync/check'))).toEqual([]);
            expect(await page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData()))).not.toContain(SHA);
        });

        for (const [kind, image] of [['public', storedImage()], ['private', { ...storedImage(), license: undefined, private: true }]] as const) {
            test(`not printed, ${kind}: the little house in the gallery's print, nothing of it from the list, the page and the map`, async ({ page }) => {
                await page.addInitScript(() => { window.print = () => { (window as unknown as { prints: number }).prints = ((window as unknown as { prints?: number }).prints ?? 0) + 1; }; });
                const tile = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
                await page.route('**://tile.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: tile }));
                await seedSetting(page, 'mapTiles', true);
                await setup(page, { features: FEATURES, images: [image] });
                await page.evaluate(k => window.Strom.DataManager.setHouseUserData(k as never, { location: { lat: 49.5, lng: 15.2, how: 'manual' } } as never, 'seed'), KEY);
                await follow(page);
                await page.evaluate(() => window.Strom.UI.dismissUndoToast());
                await page.evaluate(() => { void (window.Strom.UI as unknown as { loadHouseStates(rev?: string): Promise<void> }).loadHouseStates('r2'); });

                // The Houses list and the house's page have no print of their own: the browser's leaves their windows out.
                await call(page, 'showHousesWindow', {});
                await drawn(row(page).locator('img').first());
                await page.emulateMedia({ media: 'print' });
                await expect(row(page).locator('img').first()).toBeHidden();
                await page.emulateMedia({ media: 'screen' });
                await call(page, 'closeHousesWindow');
                await call(page, 'openHousePage', KEY);
                await drawn(portrait(page));
                await page.emulateMedia({ media: 'print' });
                await expect(portrait(page)).toBeHidden();
                await page.emulateMedia({ media: 'screen' });

                // The map's bubble.
                await win(page).locator('.pp-more').click();
                await win(page).locator('.pp-menu [data-hp-menu="map"]').click();
                const bubble = page.locator('.map-popup .map-popup-portrait img');
                await drawn(bubble);
                await page.emulateMedia({ media: 'print' });
                await expect(bubble).toBeHidden();
                await page.emulateMedia({ media: 'screen' });
                await expect(bubble).toBeVisible();
                await page.keyboard.press('Escape');

                // The gallery: on the screen as it was, printed without the picture.
                await call(page, 'openHousesGallery', {});
                const g = page.locator('#houses-gallery-modal');
                const img = g.locator('.pp-gal-thumb img');
                await drawn(img);
                await expect(g.locator('.hg-print-house')).toBeHidden();
                await expect(g.locator('.hg-lede')).toBeVisible();
                await call(page, 'printHousesGallery');
                await expect.poll(() => page.evaluate(() => (window as unknown as { prints?: number }).prints ?? 0)).toBe(1);
                await page.emulateMedia({ media: 'print' });
                await expect(g.locator('.pp-gal-cap')).toBeVisible();
                await expect(img).toBeHidden();
                await expect(g.locator('.hg-print-house')).toBeVisible();
                await expect(g.locator('.hg-lede > *')).toBeHidden();
                await expect(g.locator('.hg-missing')).toContainText('1 house without a picture');
                await page.screenshot({ path: test.info().outputPath(`print-${kind}-${name}.png`) });
                await page.emulateMedia({ media: 'screen' });
                await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
                await expect(img).toBeVisible();
            });

            test(`Save HTML of a gallery with the research's picture alone, ${kind}: no empty file, the reason said`, async ({ page }) => {
                await setup(page, { features: FEATURES, images: [image] });
                await follow(page);
                await page.evaluate(() => { void (window.Strom.UI as unknown as { loadHouseStates(rev?: string): Promise<void> }).loadHouseStates('r2'); });
                await call(page, 'openHousesGallery', {});
                await drawn(page.locator('#houses-gallery-modal .pp-gal-thumb img'));
                // Save HTML: no file without a picture, the reason said.
                await call(page, 'showHousesGallerySaveDialog');
                const dialog = page.locator('#houses-gallery-save-modal');
                await expect(dialog.locator('.hg-save-count')).toHaveText(/ · 0 houses$/);
                await expect(dialog.locator('.hg-save-go')).toBeDisabled();
                await expect(dialog.locator('#hg-save-why')).toContainText('no picture that goes into the file');
                await page.screenshot({ path: test.info().outputPath(`save-${kind}-${name}.png`) });
            });
        }

        test('a portrait of the tree is printed as before', async ({ page }) => {
            await page.addInitScript(() => { window.print = () => undefined; });
            await setup(page, { features: FEATURES });
            await page.evaluate(k => {
                const c = document.createElement('canvas');
                c.width = c.height = 64;
                c.getContext('2d')!.fillRect(0, 0, 64, 64);
                window.Strom.DataManager.setHouseUserData(k as never, { portrait: c.toDataURL('image/jpeg') } as never, 'seed');
            }, KEY);
            await follow(page);
            await call(page, 'openHousesGallery', {});
            const g = page.locator('#houses-gallery-modal');
            await expect(g.locator('.pp-gal-thumb img')).toBeVisible();
            await call(page, 'printHousesGallery');
            await expect(page.locator('body')).toHaveClass(/printing-person-page/);
            await page.emulateMedia({ media: 'print' });
            await expect(g.locator('.pp-gal-thumb img')).toBeVisible();
            await expect(g.locator('.hg-print-house')).toHaveCount(0);
        });

        test('a research without house.picture: the little house as before', async ({ page }) => {
            await setup(page, { features: BASE_FEATURES });
            await follow(page);
            await call(page, 'openHousePage', KEY);
            await expect(win(page).locator('#hp-sec-facts')).toBeVisible();
            await expect(portrait(page)).toHaveCount(0);
        });

        test('removed by hand: nothing in its place', async ({ page }) => {
            await setup(page, { features: FEATURES });
            await page.evaluate(k => window.Strom.DataManager.setHouseUserData(k as never, { portraitOff: true } as never, 'seed'), KEY);
            await follow(page);
            await page.evaluate(() => { void (window.Strom.UI as unknown as { loadHouseStates(rev?: string): Promise<void> }).loadHouseStates('r2'); });
            await call(page, 'openHousePage', KEY);
            await expect(win(page).locator('#hp-sec-facts')).toBeVisible();
            await expect(win(page).locator('#hp-sec-look .hp-fig--stored img')).toHaveCount(1);
            await expect(portrait(page)).toHaveCount(0);
        });

        test('the automatic portrait takes its place without a blink', async ({ page }) => {
            let release = () => {};
            const held = new Promise<void>(r => { release = r; });
            await page.route(u => u.href.startsWith(`${BRIDGE}/media/${SHA}`) && !u.searchParams.has('thumb'), async route => { await held; await route.fallback(); });
            await setup(page, { features: FEATURES });
            await page.route(u => u.href.startsWith(`${BRIDGE}/media/${SHA}`) && !u.searchParams.has('thumb'), async route => { await held; await route.fallback(); });
            await call(page, 'openHousePage', KEY);
            await drawn(portrait(page));
            expect(await user(page)).toBeNull();
            await page.evaluate(() => {
                const w = window as unknown as { blinks: string[] };
                w.blinks = [];
                const look = () => {
                    const i = document.querySelector<HTMLImageElement>('#hp-sec-facts [data-pp-zoom] img');
                    if (!i || !/^(blob:|data:image\/jpeg)/.test(i.src)) w.blinks.push(i?.src.slice(0, 40) ?? 'none');
                    requestAnimationFrame(look);
                };
                look();
            });
            release();
            await expect.poll(async () => !!(await user(page))?.portrait).toBe(true);
            await page.waitForTimeout(500);
            expect(await portrait(page).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(1);
            expect(await page.evaluate(() => (window as unknown as { blinks: string[] }).blinks)).toEqual([]);
        });
    });
}
