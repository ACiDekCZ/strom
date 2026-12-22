import { test, expect, Page, Locator } from '@playwright/test';
import { openApp, seedTree, seedSetting } from './helpers.js';

/**
 * "Paste snapshot…" where the links to the street view are, outside the house's page (1222): in the house's bubble on
 * the map and in its enlargement (from the bubble, from the house gallery), while the house has no portrait or the
 * view from above alone. The button and ⌘V / Ctrl+V open the same crop editor, over the enlargement too; the source
 * goes by the link opened last; the bubble and the enlargement show the new portrait, and Undo takes it back. A field,
 * a dialog over the map and a tree that cannot change take nothing. German, a long town name, light and dark.
 *
 * An invented village: Oberhinterwaldsteinbach an der Kleinen Mühlenache, Nr. 1 with the view from above, Nr. 2 with
 * no portrait, both placed.
 */

const TOWN = 'Oberhinterwaldsteinbach an der Kleinen Mühlenache';
const NAME = 'Beim Großen Zwirnelgut am Quellteich';
const KEY = TOWN.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const PASTE = 'Bild einfügen…';

const popup = (page: Page): Locator => page.locator('.map-popup');
const viewer = (page: Page): Locator => page.locator('#attachment-overlay');
const editor = (page: Page): Locator => page.locator('.pe-overlay');
const bubblePaste = (page: Page): Locator => popup(page).locator('.map-popup-else [data-street-paste]');
const viewerPaste = (page: Page): Locator => viewer(page).locator('.hg-x [data-street-paste]');
const portraitOf = (page: Page, nr: string) => page.evaluate(id => {
    const u = window.Strom.DataManager.getData().houses?.[id as never] as { portrait?: string; portraitSource?: { view?: string; credit?: string } } | undefined;
    return { portrait: u?.portrait ?? null, view: u?.portraitSource?.view ?? null, credit: u?.portraitSource?.credit ?? null };
}, `${KEY}|${nr}`);

async function seedVillage(page: Page): Promise<void> {
    await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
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
    await page.evaluate(async ({ key, name }) => {
        const S = window.Strom;
        S.DataManager.setPlaceGeos(new Map([[key, { lat: 49.5, lon: 15.2 }]]));
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const g = c.getContext('2d')!;
        g.fillStyle = '#9db38c'; g.fillRect(0, 0, 256, 256);
        g.fillStyle = '#a4553b'; g.fillRect(90, 90, 80, 70);
        S.DataManager.setHouseUserData(`${key}|1` as never, {
            name, location: { lat: 49.5031, lng: 15.2043, how: 'manual' }, portrait: c.toDataURL('image/jpeg', 0.8),
            portraitSource: { by: 'user', from: { kind: 'own' }, region: { x: 0, y: 0, w: 1, h: 1 }, view: 'map', credit: 'ČÚZK' },
        } as never, 'seed');
        S.DataManager.setHouseUserData(`${key}|2` as never, { location: { lat: 49.5031, lng: 15.1957, how: 'manual' } } as never, 'seed');
        await S.TreeManager.flush();
        S.UI.setLanguage('de' as never);
        S.UI.dismissUndoToast();
        document.querySelectorAll('.toast, .family-offer').forEach(t => t.remove());
    }, { key: KEY, name: NAME });
    await expect(page.locator('.undo-toast')).toHaveCount(0);
}

/** A house's bubble on the map: from its page's ⋯ "Auf der Karte". */
async function openBubble(page: Page, nr: string): Promise<void> {
    await page.evaluate((id) => window.Strom.UI.openHouse(id as never), `${KEY}|${nr}`);
    const win = page.locator('#house-page-modal');
    await win.locator('.pp-more').click();
    await win.locator('.pp-menu [data-hp-menu="map"]').click();
    await expect(win).toHaveCount(0);
    await expect(popup(page).locator('.map-popup-head strong')).toContainText(`${TOWN} Nr. ${nr}`);
}

/** A paste of a picture (a 640 × 400 PNG) on `selector`, as ⌘V of a screen capture gives it; was it taken? */
const pasteImage = (page: Page, selector = 'body'): Promise<boolean> => page.evaluate(async (sel) => {
    const c = document.createElement('canvas');
    c.width = 640; c.height = 400;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#6b8f71'; ctx.fillRect(0, 0, 640, 400);
    ctx.fillStyle = '#d8c3a5'; ctx.fillRect(180, 120, 280, 200);
    const blob = await new Promise<Blob>(r => c.toBlob(b => r(b!), 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'image.png', { type: 'image/png' }));
    return !document.querySelector(sel)!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
}, selector);

/** A link of the street view clicked, no window opened. */
const openLink = (link: Locator): Promise<void> => link.evaluate((a: HTMLAnchorElement) => {
    a.addEventListener('click', e => e.preventDefault(), { once: true });
    a.click();
});

const noSideScroll = async (page: Page, box: Locator): Promise<void> => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    expect(await box.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
};

const drawn = (page: Page, selector: string): Promise<unknown> => page.waitForFunction((sel) => {
    const i = document.querySelector<HTMLImageElement>(sel);
    return !!i && i.complete && i.naturalWidth > 0;
}, selector);

const snap = async (page: Page, name: string): Promise<void> => {
    if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/${name}.png` });
};

for (const width of [1440, 1024, 390]) {
    test.describe(`Paste snapshot… outside the house's page at ${width}`, () => {
        test.use({ viewport: { width, height: width === 390 ? 844 : 900 } });

        test('the bubble: the button by the links, ⌘V → the editor with the source of the link opened → the portrait in the bubble; Undo', async ({ page }) => {
            await seedVillage(page);
            await openBubble(page, '2');
            await expect(bubblePaste(page)).toHaveText(PASTE);
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                await noSideScroll(page, popup(page));
                await snap(page, `vlozit-bublina-${width}-${scheme}`);
            }
            await page.emulateMedia({ colorScheme: 'light' });
            await openLink(popup(page).locator('a[data-else="mapy"]'));
            expect(await pasteImage(page)).toBe(true);
            await expect(editor(page).locator('.pe-src-seg [aria-pressed="true"]')).toHaveText('Mapy.com');
            await editor(page).locator('.pe-primary').click();
            await expect(editor(page)).toHaveCount(0);
            expect(await portraitOf(page, '2')).toMatchObject({ view: 'street', credit: 'Mapy.com' });
            // The bubble drawn again: the portrait there, the button no longer wanted.
            await expect(popup(page).locator('.map-popup-portrait')).toBeVisible();
            await expect(bubblePaste(page)).toHaveCount(0);
            await drawn(page, '.map-popup-portrait img');
            await snap(page, `vlozit-bublina-po-${width}`);
            expect(await pasteImage(page)).toBe(false);
            // Undo: without the portrait, the button back.
            await page.locator('.undo-toast button').first().click();
            await expect(popup(page).locator('.map-popup-portrait')).toHaveCount(0);
            await expect(bubblePaste(page)).toBeVisible();
            expect((await portraitOf(page, '2')).portrait).toBeNull();
        });

        test('the enlargement from the bubble: ⌘V → the editor over it → the new portrait there and in the bubble; Undo', async ({ page }) => {
            await seedVillage(page);
            await openBubble(page, '1');
            await popup(page).locator('.map-popup-portrait').click();
            await expect(viewerPaste(page)).toHaveText(PASTE);
            await drawn(page, '#attachment-overlay-img');
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                await noSideScroll(page, viewer(page).locator('.mv-body'));
                await snap(page, `vlozit-zvetseni-${width}-${scheme}`);
            }
            await page.emulateMedia({ colorScheme: 'light' });
            const before = await viewer(page).locator('#attachment-overlay-img').getAttribute('src');
            expect(await pasteImage(page, '#attachment-overlay')).toBe(true);
            const ed = editor(page);
            await expect(ed.locator('.pe-src-seg [aria-pressed="true"]')).toHaveText('Google');
            // Over the enlargement: the editor's button takes its own click.
            expect(await ed.locator('.pe-primary').evaluate(b => {
                const r = b.getBoundingClientRect();
                return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
            })).toBe(true);
            await snap(page, `vlozit-zvetseni-orez-${width}`);
            // Escape is the editor's; the enlargement stays.
            await page.keyboard.press('Escape');
            await expect(ed).toHaveCount(0);
            await expect(viewer(page)).toBeVisible();
            await openLink(viewer(page).locator('a[data-pano="mapy"]'));
            expect(await pasteImage(page, '#attachment-overlay')).toBe(true);
            await expect(ed.locator('.pe-src-seg [aria-pressed="true"]')).toHaveText('Mapy.com');
            await ed.locator('.pe-primary').click();
            await expect(ed).toHaveCount(0);
            await expect(viewer(page)).toBeVisible();
            await expect(viewer(page).locator('#attachment-overlay-img')).not.toHaveAttribute('src', before!);
            await expect(viewerPaste(page)).toHaveCount(0);
            await expect(viewer(page).locator('.hg-by').last()).toContainText('Mapy.com');
            await drawn(page, '#attachment-overlay-img');
            await snap(page, `vlozit-zvetseni-po-${width}`);
            const pasted = await viewer(page).locator('#attachment-overlay-img').getAttribute('src');
            await page.locator('.undo-toast button').first().click();
            await expect(viewer(page).locator('.hg-by').last()).toHaveText('Ansicht von oben');
            await expect(viewer(page).locator('#attachment-overlay-img')).not.toHaveAttribute('src', pasted!);
            await expect(viewerPaste(page)).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(viewer(page)).toBeHidden();
            await expect(bubblePaste(page)).toBeVisible();
            expect((await portraitOf(page, '1')).view).toBe('map');
        });
    });
}

test.describe('Paste snapshot… outside the house\'s page', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the button: the picture on the clipboard, or the file picker without one', async ({ page }) => {
        await seedVillage(page);
        await openBubble(page, '2');
        await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { read: async () => [] } }); });
        for (const open of [bubblePaste, viewerPaste]) {
            if (open === viewerPaste) {
                await openBubble(page, '1');
                await popup(page).locator('.map-popup-portrait').click();
            }
            const chooser = page.waitForEvent('filechooser');
            await open(page).click();
            await (await chooser).setFiles({ name: 'haus.png', mimeType: 'image/png',
                buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') });
            await expect(editor(page)).toHaveCount(1);
            await page.keyboard.press('Escape');
            await expect(editor(page)).toHaveCount(0);
        }
    });

    test('the house gallery\'s enlargement: pasted, the picture and the tile are the new ones', async ({ page }) => {
        await seedVillage(page);
        await page.evaluate(() => window.Strom.UI.openHousesGallery());
        const tile = page.locator(`#houses-gallery-modal .pp-gal-item[data-house="${KEY}|1"] img`);
        const before = await tile.getAttribute('src');
        await tile.click();
        await expect(viewerPaste(page)).toBeVisible();
        expect(await pasteImage(page, '#attachment-overlay')).toBe(true);
        await editor(page).locator('.pe-primary').click();
        await expect(editor(page)).toHaveCount(0);
        await expect(viewer(page)).toBeVisible();
        await expect(viewerPaste(page)).toHaveCount(0);
        await expect(viewer(page).locator('.hg-by').last()).toContainText('Google Street View');
        await page.keyboard.press('Escape');
        await expect(tile).not.toHaveAttribute('src', before!);
    });

    test('⌘V is never taken from a field, a dialog over the map or another window', async ({ page }) => {
        await seedVillage(page);
        await openBubble(page, '2');
        await expect(bubblePaste(page)).toBeVisible();
        await page.evaluate(() => {
            const i = document.createElement('input');
            i.id = 'probe-field';
            document.body.appendChild(i);
            const d = document.createElement('div');
            d.setAttribute('role', 'dialog');
            d.id = 'probe-panel';
            document.body.appendChild(d);
        });
        expect(await pasteImage(page, '#probe-field')).toBe(false);
        expect(await pasteImage(page, '#probe-panel')).toBe(false);
        await page.evaluate(() => window.Strom.UI.showHousesWindow());
        await expect(page.locator('#houses-modal')).toBeVisible();
        expect(await pasteImage(page)).toBe(false);
        await expect(editor(page)).toHaveCount(0);
    });

    test('a tree that only follows (read-only): the links alone, no button, ⌘V nothing', async ({ page }) => {
        await seedVillage(page);
        await page.evaluate(() => { const dm = window.Strom.DataManager; dm.setLiveTree(dm.getCurrentTreeId()); });
        await openBubble(page, '1');
        await expect(popup(page).locator('a[data-else="mapy"]')).toBeVisible();
        await expect(bubblePaste(page)).toHaveCount(0);
        expect(await pasteImage(page)).toBe(false);
        await popup(page).locator('.map-popup-portrait').click();
        await expect(viewer(page).locator('.hg-x-street a')).toHaveCount(2);
        await expect(viewerPaste(page)).toHaveCount(0);
        expect(await pasteImage(page, '#attachment-overlay')).toBe(false);
        await expect(editor(page)).toHaveCount(0);
    });

    test('view mode: the links alone, no button, ⌘V nothing', async ({ page }) => {
        await seedVillage(page);
        await page.evaluate(() => { return window.Strom.UI.setBrowse(true); });
        await openBubble(page, '1');
        await expect(bubblePaste(page)).toHaveCount(0);
        await popup(page).locator('.map-popup-portrait').click();
        await expect(viewer(page).locator('.hg-x-street a')).toHaveCount(2);
        await expect(viewerPaste(page)).toHaveCount(0);
        expect(await pasteImage(page, '#attachment-overlay')).toBe(false);
    });
});
