/**
 * Lists of houses and files recommended in a gift (spec 203, K3.1–K3.4): the
 * recipient's start and the panel "Recommended to look at" play each list at
 * once and get the focus back after it, houses open in the Houses window with
 * the list's houses only, files in Materials; "Start here.html" leads to a
 * list's slideshow by "#play=<list>". A browser that refuses the full screen
 * changes nothing. Invented names only; the clock is fixed.
 */

import { test, expect, Browser, Page } from '@playwright/test';
import { writeFileSync } from 'fs';
import { pathToFileURL } from 'url';
import { openApp, seedTree, seedResearchPromoSeen, seedWhatsNewSeen, seedSetting, seedBrowseStartSeen } from './helpers';

const NOW = new Date('2026-11-16T10:30:00Z');
const PEOPLE = 'The millers of Olmbrook parish';
const HOUSES = 'Where the family used to live';
const FILES = 'Pictures from the old album';

type Kind = 'people' | 'houses' | 'files';

/** The gift's app with lists of these kinds, in this order; the ids of the lists by their names. */
async function giftApp(page: Page, path: string, kinds: Kind[]): Promise<Record<string, string>> {
    await page.clock.setFixedTime(NOW);
    await openApp(page);
    await seedTree(page, {
        q: { firstName: 'Quillon', lastName: 'Varnholm', parents: ['c', 'y'], birthDate: '1950' },
        c: { firstName: 'Corvin', lastName: 'Varnholm', partners: ['y'], birthDate: '1890', deathDate: '1950', birthPlace: 'Olmbrook', birthAddress: 'No. 5', deathPlace: 'Olmbrook', deathAddress: 'No. 7' },
        y: { firstName: 'Yselda', lastName: 'Fennick', gender: 'female', partners: ['c'], birthDate: '1894', deathDate: '1960', birthPlace: 'Brannock', birthAddress: 'No. 12' },
    }, 'Varnholm', 'q');
    const made = await page.evaluate(async ({ kinds, names }) => {
        const dm = window.Strom.DataManager as unknown as Record<string, (...a: unknown[]) => unknown> & typeof window.Strom.DataManager;
        const alert = { on: true, symbol: { t: 'emoji', v: '⭐' }, note: 'For the long evenings', where: { card: true, table: true }, gift: true };
        const c = document.createElement('canvas');
        [c.width, c.height] = [300, 200];
        c.getContext('2d')!.fillRect(0, 0, 300, 200);
        const pic = dm.addAttachment('c' as never, { name: 'pond.jpg', mimeType: 'image/jpeg', sizeBytes: 900, addedAt: '2026-10-01T10:00:00.000Z', dataUrl: c.toDataURL('image/jpeg') } as never)!;
        dm.setMediaDetails(pic.id, { title: 'At the pond', date: '1925' });
        const { data } = dm as unknown as { data: { personLists?: unknown[] } };
        const base = { dynamic: false, personIds: [], sort: 'manual', updated: '2026-11-01T10:00:00.000Z', alert };
        const all: Record<string, object> = {
            people: { ...base, id: 'l-people', name: names.people, personIds: ['c', 'y'] },
            houses: { ...base, id: 'l-houses', name: names.houses, kind: 'houses', houses: [{ house: 'olmbrook|5', name: 'Olmbrook No. 5' }, { house: 'brannock|12', name: 'Brannock No. 12' }] },
            files: { ...base, id: 'l-files', name: names.files, kind: 'media', media: [{ att: pic.id, name: 'pond' }] },
        };
        data.personLists = kinds.map(k => all[k]);
        const blob = await window.Strom.AppExporter.buildFocusAppBlob(structuredClone(window.Strom.DataManager.getData()), {
            treeName: 'Varnholm family', senderName: 'Tamsel', giftAlerts: { relations: [{ person: 'c' as never, text: 'father (Quillon)' }] },
        });
        return blob.text();
    }, { kinds, names: { people: PEOPLE, houses: HOUSES, files: FILES } });
    expect(made.includes('l-') && made.includes('STROM_EMBEDDED_DATA')).toBe(true);
    writeFileSync(path, made);
    return { [PEOPLE]: 'l-people', [HOUSES]: 'l-houses', [FILES]: 'l-files' };
}

async function openGift(browser: Browser, path: string, o: { size?: { width: number; height: number }; start?: boolean; hash?: string } = {}): Promise<{ app: Page; errors: string[] }> {
    const ctx = await browser.newContext({ viewport: o.size ?? { width: 1440, height: 900 } });
    // The full screen is refused everywhere: the slideshow runs without it.
    await ctx.addInitScript(() => {
        Element.prototype.requestFullscreen = () => Promise.reject(new TypeError('Permissions check failed'));
    });
    const app = await ctx.newPage();
    const errors: string[] = [];
    app.on('pageerror', e => errors.push(String(e)));
    await seedResearchPromoSeen(app);
    await seedWhatsNewSeen(app);
    await seedSetting(app, 'fileCopyReminders', false);
    await seedSetting(app, 'onThisDay', false);
    if (!o.start) await seedBrowseStartSeen(app);
    await app.goto(pathToFileURL(path).href + (o.hash ?? ''));
    await expect(app.locator('.person-card').first()).toBeAttached();
    return { app, errors };
}

const showing = (app: Page) => app.locator('body.slideshow-mode');
const start = (app: Page) => app.locator('#share-welcome-modal');
const panel = (app: Page) => app.locator('#ua-rec');
const play = (id: string) => `[data-rec="play"][data-list="${id}"]`;

test('the start: each list plays at once; after it the start is there with the focus on its button', async ({ page, browser }, info) => {
    const file = info.outputPath('gift.html');
    await giftApp(page, file, ['houses', 'people', 'files']);
    const { app, errors } = await openGift(browser, file, { start: true });
    await expect(start(app)).toHaveClass(/active/);
    await expect(start(app).locator('.ua-rec-ov-name:visible')).toHaveText([HOUSES, PEOPLE, FILES]);
    await expect(start(app).locator('.sw-rec .sw-lead')).toHaveText('2 people, 2 houses, 1 material in 3 lists, in the giver\'s order.');
    await expect(start(app).locator('.sw-rec [data-rec="tour"]')).toHaveText('Tour of 2 people ▶');
    for (const [id, kind] of [['l-houses', 'houses'], ['l-people', ''], ['l-files', 'photos']]) {
        const btn = start(app).locator(`.sw-rec ${play(id)}`);
        await btn.click();
        await expect(showing(app)).toHaveCount(1);
        await expect(app.locator('body.slideshow-houses')).toHaveCount(kind === 'houses' ? 1 : 0);
        await expect(app.locator('body.slideshow-photos')).toHaveCount(kind === 'photos' ? 1 : 0);
        await app.keyboard.press('Escape');
        await expect(showing(app)).toHaveCount(0);
        await expect(start(app)).toHaveClass(/active/);
        await expect(btn).toBeFocused();
    }
    expect(errors).toEqual([]);
    await app.context().close();
});

test('the panel: plays and comes back; houses open with the list only and back to all; files in Materials', async ({ page, browser }, info) => {
    const file = info.outputPath('gift.html');
    await giftApp(page, file, ['houses', 'files']);
    const { app, errors } = await openGift(browser, file);
    const btn = app.locator('#ua-rec-btn');
    await expect(btn).toHaveAttribute('aria-label', 'Recommended to look at, 2 houses, 1 material');
    await btn.click();
    await expect(panel(app).locator('[data-rec="tour"]')).toHaveCount(0);
    const show = panel(app).locator(`.ua-rec-ov ${play('l-files')}`);
    await show.click();
    await expect(showing(app)).toHaveCount(1);
    // A press in the show does not close the panel under it.
    await app.mouse.click(700, 400);
    await app.keyboard.press('Escape');
    await expect(showing(app)).toHaveCount(0);
    await expect(show).toBeFocused();

    await panel(app).locator('.ua-rec-ov [data-rec="open"][data-list="l-houses"]').click();
    const win = app.locator('#houses-modal');
    await expect(win).toHaveClass(/active/);
    await expect(win.locator('#houses-count')).toContainText('2 houses');
    await expect(win.locator('#houses-count')).toContainText('of 3');
    await expect(win.locator('#houses-view')).toHaveValue('list');
    await expect(win.getByText(`Houses in the list “${HOUSES}”`).last()).toBeVisible();
    await win.locator('.houses-scope-back').click();
    await expect(win.locator('#houses-count')).toHaveText(/^3 houses/);
    await expect(win.locator('#houses-view option[value="list"]')).toHaveCount(0);
    // The filter is of that opening only.
    await app.keyboard.press('Escape');
    await expect(win).toHaveCount(0);
    await app.evaluate(() => window.Strom.UI.showHousesWindow());
    await expect(win.locator('#houses-view')).not.toHaveValue('list');
    await app.keyboard.press('Escape');

    await btn.click();
    await panel(app).locator('.ua-rec-ov [data-rec="open"][data-list="l-files"]').click();
    await expect(app.locator('.mw-tile-title')).toHaveText(['At the pond']);
    // The files are in this file: nothing about folders, the browser and backups; the picture opens, nothing to edit.
    await expect(app.locator('#materials-modal :is(.mw-where, .mw-head-more)')).toHaveCount(0);
    await app.locator('.mw-tile').first().click();
    await expect(app.getByText('Where used')).toBeVisible();
    await expect(app.getByText(/only in this browser/)).toHaveCount(0);
    expect(errors).toEqual([]);
    await app.context().close();
});

test('a phone: More offers the lists, a list plays from the panel and comes back; only a list of people keeps its tour', async ({ page, browser }, info) => {
    const file = info.outputPath('gift.html');
    await giftApp(page, file, ['people']);
    const { app, errors } = await openGift(browser, file, { size: { width: 390, height: 844 } });
    await app.locator('#bb-view-more').click();
    await app.locator('.bottom-sheet').getByText('Recommended to look at (2)').click();
    await expect(panel(app).locator('[data-rec="tour"]')).toHaveText('Tour of 2 people ▶');
    // The whole name is there, on more lines beside the two buttons.
    for (const name of await panel(app).locator('.ua-rec-ov-name, .ua-rec-lname-t').all()) {
        await expect(name).toHaveText(PEOPLE);
        expect(await name.evaluate(e => getComputedStyle(e).textOverflow !== 'ellipsis' && e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    }
    const btn = panel(app).locator(play('l-people'));
    await expect(btn).toHaveCount(1);
    await btn.click();
    await expect(showing(app)).toHaveCount(1);
    await app.keyboard.press('Escape');
    await expect(btn).toBeFocused();
    expect(await panel(app).evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    expect(errors).toEqual([]);
    await app.context().close();
});

test('"#play=<list>" of "Start here.html": the slideshow once, without the start; the address is left', async ({ page, browser }, info) => {
    const file = info.outputPath('gift.html');
    await giftApp(page, file, ['houses', 'files']);
    const { app, errors } = await openGift(browser, file, { start: true, hash: '#play=l-houses' });
    await expect(app.locator('body.slideshow-houses')).toHaveCount(1);
    await expect.poll(() => app.evaluate(() => location.hash)).toBe('');
    await expect(start(app)).not.toHaveClass(/active/);
    await app.keyboard.press('Escape');
    await expect(showing(app)).toHaveCount(0);
    await expect(app.locator('#ua-rec-btn')).toBeFocused();
    // Loaded again: an ordinary opening, the start not remembered as seen.
    await app.reload();
    await expect(start(app)).toHaveClass(/active/);
    await expect(showing(app)).toHaveCount(0);
    expect(errors).toEqual([]);
    await app.context().close();
});

test('"#play=" of an unknown or an empty list: an ordinary opening, no message', async ({ page, browser }, info) => {
    const file = info.outputPath('gift.html');
    await giftApp(page, file, ['houses']);
    for (const hash of ['#play=l-nothing', '#play=%E0%A4%A']) {
        const { app, errors } = await openGift(browser, file, { start: true, hash });
        await expect(start(app)).toHaveClass(/active/);
        await expect(showing(app)).toHaveCount(0);
        expect(errors).toEqual([]);
        await app.context().close();
    }
});

test('Back during a slideshow from the start ends only the slideshow', async ({ page, browser }, info) => {
    const file = info.outputPath('gift.html');
    await giftApp(page, file, ['houses']);
    const { app } = await openGift(browser, file, { size: { width: 390, height: 844 }, start: true });
    await start(app).locator(`.sw-rec ${play('l-houses')}`).click();
    await expect(showing(app)).toHaveCount(1);
    await app.evaluate(() => history.back());
    await expect(showing(app)).toHaveCount(0);
    await expect(start(app)).toHaveClass(/active/);
    await app.evaluate(() => history.back());
    await expect(start(app)).not.toHaveClass(/active/);
    await app.context().close();
});
