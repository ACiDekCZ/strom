import { test, expect, Page, Route } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fakeBridge, openResearch, poll, BRIDGE } from './research-bridge.js';

/**
 * What a house's enlargement adds (spec 145 T32): in the app's viewer the street view's row (Mapy.com and Google at
 * a point in Czechia), the pictures linked only (↗) and "More pictures (N)", which goes through the house's pictures
 * from its page and back; the saved gallery the same as lightboxes; a house where a living person of the tree lived
 * gets nothing added in the file (house-privacy.ts). A fake bridge with invented data: the Fíšek family of
 * Bělokamen čp. 16.
 */

const KEY = 'belokamen|16';
const FEATURES = ['house', 'house.material', 'house.request', 'house.confirm', 'house.import', 'house.look'];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function row(): Record<string, unknown> {
    return {
        id: 'A0001', key: KEY, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: '16',
        persons: 2, years: { from: 1820, to: 1880 }, state: 'done', at: '2027-03-01T09:00:00Z',
        summary: { events: 1, holders: 1, residents: 0, unknown: 0, materials: 0, passed: 0 },
    };
}

function result(): Record<string, unknown> {
    return {
        ...row(), numbers: [],
        timeline: [{ id: 'e1', kind: 'built', date: '1830', text: 'Stavení postaveno po rozdělení gruntu', sources: [] }],
        holders: [{ id: 'h1', name: 'Josef Fíšek', person: 'P0001', from: '1845', to: '1880', sources: [] }],
        residents: [], unknown: [], passed: [], maps: [], manual: [], archiveOnly: [], sensitive: [], same: [], materials: [],
        look: {
            text: 'Zděné přízemní stavení.',
            images: [
                { url: 'https://pictures.example.org/dum16-1910.png', house: true, license: 'CC BY 4.0', credit: 'Archiv Brodek' },
                { url: 'https://pictures.example.org/dum16-1950.png', house: true, license: 'CC0', credit: 'Kronika obce' },
                // A page about the house, not a picture: only a link.
                { url: 'https://archiv.example.org/fotosbirka/belokamen-16', house: true, license: 'CC BY 4.0', credit: 'Fotosbírka' },
                // The town's overview is not the house.
                { url: 'https://pictures.example.org/naves.png', house: false, license: 'CC0' },
            ],
        },
    };
}

async function setup(page: Page, opts: { living?: boolean } = {}): Promise<void> {
    await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
    await page.route(/^https:\/\/pictures\.example\.org\//, route => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
    await fakeBridge(page, {
        features: FEATURES, links: ['send', 'open', 'live', 'app', 'setup'],
        statusExtra: { houses: { on: false, rev: 'r1', counts: { done: 1, running: 0, queued: 0, waiting: 0, held: 0 } } },
    });
    await page.route(u => `${u.origin}${u.pathname}` === `${BRIDGE}/houses`, (route: Route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rev: 'r1', houses: [row()] }) }));
    await page.route(u => `${u.origin}${u.pathname}`.startsWith(`${BRIDGE}/houses/`), (route: Route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result()) }));
    await openResearch(page);
    await page.evaluate(async ({ living, key }) => {
        const S = window.Strom;
        const dm = S.DataManager;
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            if (p.firstName === 'Josef') {
                dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820',
                    deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1880' } as never);
            }
            if (p.firstName === 'Jan') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1850', deathDate: '1910' } as never);
            // A person of today at the house (marked living): the house's output shows nothing of it added.
            if (living && p.firstName === 'Anna') {
                dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1950', isDeceased: false } as never);
            }
        }
        const c = document.createElement('canvas');
        c.width = 320; c.height = 240;
        const g = c.getContext('2d')!;
        g.fillStyle = '#d9c4a0'; g.fillRect(0, 0, 320, 240);
        dm.setHouseUserData(key as never, {
            portrait: c.toDataURL('image/jpeg', 0.8),
            portraitSource: { by: 'user', from: { kind: 'own' }, region: { x: 0, y: 0, w: 1, h: 1 } },
            location: { lat: 49.6118, lng: 15.2251, how: 'manual' },
        } as never, 'seed');
        await S.TreeManager.flush();
        S.UI.dismissUndoToast();
        document.querySelectorAll('.toast, .family-offer').forEach(t => t.remove());
    }, { living: !!opts.living, key: KEY });
    await poll(page);
}

const viewer = (page: Page) => page.locator('#attachment-overlay');
const gallery = (page: Page) => page.locator('#houses-gallery-modal');

test('the app\'s viewer: the street view\'s row, the links, "More pictures (2)" through the house\'s pictures and back', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => window.Strom.UI.openHousesGallery());
    await gallery(page).locator('.pp-gal-item .pp-gal-thumb').first().click();
    await expect(viewer(page).locator('.mv-title')).toHaveText('Bělokamen čp. 16');
    const street = viewer(page).locator('.hg-x .hps-links');
    await expect(street).toContainText('Street view');
    await expect(street.locator('a')).toHaveText(['Mapy.com ↗', 'Google ↗']);
    for (const a of await street.locator('a').all()) await expect(a).toHaveAttribute('target', '_blank');
    // The research's result comes through the bridge: the house's pictures and its page as a link.
    const more = viewer(page).locator('[data-action="house-more"]');
    await expect(more).toHaveText('More pictures (2)');
    const links = viewer(page).locator('.hg-x-links');
    await expect(links).toContainText('Pictures on the web:');
    await expect(links).toContainText('Fotosbírka · CC BY 4.0 · archiv.example.org ↗');
    await expect(links.locator('a')).toHaveText(['archiv.example.org ↗']);
    await expect(links.locator('a')).toHaveAttribute('href', 'https://archiv.example.org/fotosbirka/belokamen-16');
    await expect(viewer(page)).not.toContainText('naves');

    await more.click();
    await expect(viewer(page)).toContainText('picture 1 of 2');
    await expect(viewer(page).locator('.hg-x-cap')).toContainText('Archiv Brodek · CC BY 4.0');
    await expect(page.locator('#attachment-overlay-img')).toHaveAttribute('src', 'https://pictures.example.org/dum16-1910.png');
    await page.keyboard.press('ArrowRight');
    await expect(viewer(page)).toContainText('picture 2 of 2');
    await expect(viewer(page).locator('.hg-x-cap')).toContainText('Kronika obce');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    // Back at the house: its own picture and its row again; House page › from any of them.
    await expect(viewer(page).locator('[data-action="house-more"]')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await viewer(page).locator('[data-action="house-page"]').click();
    await expect(viewer(page)).toBeHidden();
    await expect(page.locator('#house-page-modal')).toBeVisible();
});

test('the saved gallery: the street view\'s row, the links and the house\'s pictures as its lightboxes', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => window.Strom.UI.openHousesGallery());
    await gallery(page).locator('.pp-save').click();
    const dialog = page.locator('#houses-gallery-save-modal');
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.locator('.hg-save-go').click()]);
    const html = await readFile((await download.path())!, 'utf8');
    expect(html).toContain('data-pano="mapy"');
    expect(html).toContain('data-pano="streetview"');
    expect(html).toContain('More pictures (2)');
    expect(html).toContain('href="#hg--obr-1-1"');
    expect(html).toContain('id="hg--obr-1-2"');
    expect(html).toContain('https://archiv.example.org/fotosbirka/belokamen-16');
    expect(html).not.toContain('naves.png');
});

test('a house where a living person of the tree was born: the saved gallery adds nothing to it (house-privacy.ts)', async ({ page }) => {
    await setup(page, { living: true });
    await page.evaluate(() => window.Strom.UI.openHousesGallery());
    // The app shows it all to the tree's keeper.
    await gallery(page).locator('.pp-gal-item .pp-gal-thumb').first().click();
    await expect(viewer(page).locator('[data-action="house-more"]')).toHaveText('More pictures (2)');
    await page.keyboard.press('Escape');
    await expect(viewer(page)).toBeHidden();
    await gallery(page).locator('.pp-save').click();
    const dialog = page.locator('#houses-gallery-save-modal');
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.locator('.hg-save-go').click()]);
    const html = await readFile((await download.path())!, 'utf8');
    expect(html).toContain('Bělokamen čp.\u00a016');
    expect(html).not.toContain('data-pano=');
    expect(html).not.toContain('More pictures');
    expect(html).not.toContain('pictures.example.org');
    expect(html).not.toContain('archiv.example.org');
    expect(html).not.toMatch(/--obr-\d+-\d+/);
});
