/**
 * The Slideshow of files (spec 056 §7, §11; spec 191 §1, §2): from the
 * Materials window (the files shown, the files selected, a phone's header)
 * and from a list of files; its dialog; files that are no picture, are gone
 * or do not load; a picture only the research has, with its bridge and
 * without it. What it started from stays as it was. Invented data only.
 */

import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree } from './helpers.js';
import {
    BRIDGE, fakeBridge, fakeMaterial, materialFile, MATERIAL_FEATURES, openResearch, poll, researchGed, UUID, FakeBridge, FakeMaterial, FakeMaterialFile,
} from './research-bridge.js';

const NOW = new Date('2026-11-16T10:30:00Z');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

const win = (page: Page) => page.locator('#materials-modal');
const tile = (page: Page, text: string) => win(page).locator('.mw-canvas .mw-tile').filter({ hasText: text });
const bar = (page: Page) => win(page).locator('.mw-selbar');
const show = (page: Page) => win(page).locator('.mw-tools [data-mw="show"]');
const headShow = (page: Page) => win(page).locator('.mw-head-show');
const dlg = (page: Page) => page.locator('#slideshow-dialog');
const lists = (page: Page) => page.locator('#person-lists-modal');
const summary = (page: Page) => dlg(page).locator('.ssd-summary');
const title = (page: Page) => page.locator('.sst-slide:not(.is-out) .sst-photo-title');
const picture = (page: Page) => page.locator('.sst-slide:not(.is-out) .sst-picture img');
const over = (page: Page) => expect(page.locator('body')).not.toHaveClass(/slideshow-mode/);

interface F { n: string; date?: string; pdf?: boolean; broken?: boolean; who?: string[] }
const FILES: F[] = [
    { n: 'Harvest', date: '1931', who: ['q'] }, { n: 'Wedding', date: '1912', who: ['c', 'y'] }, { n: 'Mill deed', pdf: true }, { n: 'At the pond', date: '1925', who: ['c'] },
];

/** A tree with files, all of them in the list "Evening" in the order of `order` (indexes of `files`). */
async function tree(page: Page, files: F[] = FILES, order = files.map((_, i) => i), sort = 'manual'): Promise<void> {
    await page.clock.setFixedTime(NOW);
    await openApp(page);
    await seedTree(page, {
        c: { firstName: 'Corvin', lastName: 'Varnholm', partners: ['y'], birthDate: '1862', deathDate: '1931' },
        y: { firstName: 'Yselda', lastName: 'Fennick', gender: 'female', partners: ['c'], birthDate: '1868', deathDate: '1940' },
        q: { firstName: 'Quillon', lastName: 'Varnholm', parents: ['c', 'y'], birthDate: '1990' },
    }, 'Varnholm', 'c');
    await page.evaluate(({ files, order, sort }) => {
        const dm = window.Strom.DataManager;
        const ids = files.map((f, i) => {
            const c = document.createElement('canvas');
            [c.width, c.height] = [600, 400];
            const x = c.getContext('2d')!;
            x.fillStyle = `hsl(${i * 70} 40% 50%)`;
            x.fillRect(0, 0, 600, 400);
            const a = dm.addAttachment((f.who?.[0] ?? 'c') as never, {
                name: `${f.n}.${f.pdf ? 'pdf' : 'jpg'}`, mimeType: f.pdf ? 'application/pdf' : 'image/jpeg', sizeBytes: 1000 + i, addedAt: `2026-10-0${i + 1}T10:00:00.000Z`,
                dataUrl: f.pdf ? 'data:application/pdf;base64,JVBERi0=' : f.broken ? 'data:image/jpeg;base64,/9j/AAAA' : c.toDataURL('image/jpeg'),
            } as never)!;
            dm.setMediaDetails(a.id, { title: f.n, ...(f.date ? { date: f.date } : {}) });
            return a.id;
        });
        (dm as unknown as { createItemList(o: unknown): unknown }).createItemList({ kind: 'media', name: 'Evening', items: order.map(i => ({ att: ids[i], name: files[i]!.n })) });
        const list = (dm as unknown as { getItemLists(k: string): { id: string }[] }).getItemLists('media')[0]!;
        (dm as unknown as { sortItemList(id: string, sort: string): void }).sortItemList(list.id, sort);
    }, { files, order, sort });
}

const listId = (page: Page): Promise<string> => page.evaluate(() =>
    (window.Strom.DataManager as unknown as { getItemLists(k: string): { id: string }[] }).getItemLists('media')[0]!.id);
const listsNow = (page: Page): Promise<string> => page.evaluate(() =>
    JSON.stringify((window.Strom.DataManager as unknown as { getItemLists(k: string): unknown }).getItemLists('media')));

async function openWindow(page: Page, opts: object = {}): Promise<void> {
    await page.evaluate(o => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials(o), opts);
    await expect(win(page)).toBeVisible();
}
const openLists = async (page: Page): Promise<void> => {
    await page.evaluate(id => window.Strom.UI.showPersonLists({ listId: id }), await listId(page));
    await expect(lists(page).locator('.pl-show')).toBeVisible();
};

/** Starts the show, moved by a click, without the opening slide. */
async function start(page: Page): Promise<void> {
    await expect(dlg(page)).toBeVisible();
    await dlg(page).locator('.ssd-seg').getByText('On click', { exact: true }).click();
    const more = dlg(page).locator('.ssd-more');
    if (await more.getAttribute('aria-expanded') === 'false') await more.click();
    const intro = dlg(page).locator('.ssd-intro input');
    if (await intro.isChecked()) await dlg(page).locator('.ssd-intro').click();
    await dlg(page).getByRole('button', { name: 'Start', exact: true }).click();
    await expect(page.locator('body')).toHaveClass(/slideshow-mode/);
}
/** The titles of the photos shown to the end, cards with a year left out. */
async function walk(page: Page): Promise<string[]> {
    const seen: string[] = [];
    for (let i = 0; i < 20 && !await page.locator('.sst-again').isVisible(); i++) {
        await expect(page.locator('.sst-slide:not(.is-out)')).toHaveCount(1);
        if (await title(page).count()) {
            await expect(picture(page)).toBeVisible();
            seen.push((await title(page).textContent())!);
        }
        const before = await page.locator('.sst-slide:not(.is-out)').elementHandle();
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => before!.evaluate(e => !e.isConnected || e.classList.contains('is-out'))).toBe(true);
    }
    return seen;
}

test.describe('from the Materials window', () => {
    test.use({ viewport: DESKTOP });

    test('the files shown, in the order of the window; the filter and the place in it stay, the focus comes back', async ({ page }) => {
        await tree(page);
        await openWindow(page);
        const order = (await win(page).locator('.mw-canvas .mw-tile-title').allTextContents()).filter(n => n !== 'Mill deed');
        await expect(show(page)).toHaveText('Slideshow');
        await show(page).click();
        await expect(summary(page)).toContainText('3 photos');
        await expect(summary(page)).toContainText('1 skipped');
        await expect(dlg(page)).toContainText('Files shown');
        await page.keyboard.press('Escape');
        await expect(dlg(page)).toHaveCount(0);
        await expect(show(page)).toBeFocused();
        await show(page).click();
        await start(page);
        expect(await walk(page)).toEqual(order);
        await page.keyboard.press('Escape');
        await over(page);
        await expect(win(page)).toBeVisible();
        await expect(show(page)).toBeFocused();
    });

    test('it stays in the first row of the toolbar: filters without room are in Filters, and back with room', async ({ page }) => {
        await page.setViewportSize({ width: 1100, height: 900 });
        await tree(page);
        await openWindow(page);
        const person = win(page).locator('.mw-chips [data-mw="noperson"]');
        const top = async (sel: string) => Math.round((await win(page).locator(sel).first().boundingBox())!.y);
        await expect(person).toBeHidden();
        await expect.poll(async () => await top('.mw-show') - await top('.mw-chips .mw-chip:visible')).toBe(0);
        await win(page).locator('.mw-filters-btn').click();
        await expect(page.locator('.mw-pop').getByText('No person')).toBeVisible();
        await page.keyboard.press('Escape');
        await page.setViewportSize(DESKTOP);
        await expect(person).toBeVisible();
        await expect(win(page).locator('.mw-filters-btn')).toBeHidden();
    });

    test('a list of files chosen in the window goes in its own order under its name', async ({ page }) => {
        await tree(page, FILES, [3, 2, 0, 1]);
        await openWindow(page, { list: await listId(page) });
        const before = await listsNow(page);
        await show(page).click();
        await expect(dlg(page)).toContainText('Evening');
        await start(page);
        expect(await walk(page)).toEqual(['At the pond', 'Harvest', 'Wedding']);
        await page.keyboard.press('Escape');
        await over(page);
        await expect(win(page).locator('.mw-tools [data-mw="list"]')).toContainText('Evening');
        expect(await listsNow(page)).toBe(before);
    });

    test('the files selected: only they go, and they stay selected', async ({ page }) => {
        await tree(page);
        await openWindow(page);
        await win(page).locator('[data-mw="select"]').click();
        await expect(show(page)).toBeHidden();
        const button = bar(page).locator('[data-mw="sel-show"]');
        await expect(button).toHaveAttribute('aria-disabled', 'true');
        await tile(page, 'Mill deed').click();
        await expect(button).toHaveAttribute('aria-disabled', 'true');
        await expect(button).toHaveAttribute('title', 'No image among the files shown');
        await tile(page, 'Wedding').click();
        await tile(page, 'At the pond').click();
        await expect(button).not.toHaveAttribute('aria-disabled', 'true');
        await button.click();
        await expect(summary(page)).toContainText('2 photos');
        await expect(dlg(page)).toContainText('Files selected');
        await start(page);
        expect((await walk(page)).sort()).toEqual(['At the pond', 'Wedding']);
        await page.keyboard.press('Escape');
        await over(page);
        await expect(win(page).locator('.mw-tile.is-selected')).toHaveCount(3);
        await expect(button).toBeFocused();
    });

    test('nothing shown is a picture: the button says why and opens nothing', async ({ page }) => {
        await tree(page, [{ n: 'Mill deed', pdf: true }]);
        await openWindow(page);
        await expect(show(page)).toHaveAttribute('aria-disabled', 'true');
        await expect(show(page)).toHaveAttribute('title', 'No image among the files shown');
        await show(page).click({ force: true });
        await expect(dlg(page)).toHaveCount(0);
    });

    test('a file that does not load is passed over and counted at the end', async ({ page }) => {
        await tree(page, [FILES[0]!, { n: 'Torn', broken: true }, FILES[2]!, FILES[1]!]);
        await openLists(page);
        await lists(page).locator('.pl-show').click();
        await expect(summary(page)).toContainText('1 skipped');
        await start(page);
        expect(await walk(page)).toEqual(['Harvest', 'Wedding']);
        await expect(page.locator('#slideshow-overlay')).toContainText('1 photo did not load');
    });
});

test.describe('from a list of files', () => {
    test.use({ viewport: DESKTOP });

    test('its button and its menu; the living have their choice; the list does not change', async ({ page }) => {
        await tree(page, FILES, [1, 0, 2, 3]);
        const before = await listsNow(page);
        await openLists(page);
        const button = lists(page).locator('.pl-show');
        await expect(button).toHaveText('Slideshow');
        await button.click();
        await expect(dlg(page).locator('.ssd-list option:checked')).toHaveText(/^Evening/);
        await expect(summary(page)).toContainText('3 photos');
        await dlg(page).locator('.ssd-more').click();
        await expect(dlg(page)).toContainText('Living people');
        await start(page);
        expect(await walk(page)).toEqual(['Wedding', 'Harvest', 'At the pond']);
        await page.keyboard.press('Escape');
        await over(page);
        await expect(button).toBeFocused();
        await lists(page).locator('.pl-acts [data-act="menu-detail"]').click();
        await page.locator('.pl-menu [data-run="play"]').click();
        await expect(dlg(page)).toBeVisible();
        expect(await listsNow(page)).toBe(before);
    });

    test('a list by date goes by date, with a card before each year', async ({ page }) => {
        await tree(page, FILES, [0, 1, 2, 3], 'date');
        await openLists(page);
        await lists(page).locator('.pl-show').click();
        await start(page);
        expect(await walk(page)).toEqual(['Wedding', 'At the pond', 'Harvest']);
    });

    test('a list without a picture: dimmed with the reason, in the menu too', async ({ page }) => {
        await tree(page, FILES, [2]);
        await openLists(page);
        const button = lists(page).locator('.pl-show');
        await expect(button).toHaveAttribute('aria-disabled', 'true');
        await expect(button).toHaveAccessibleDescription('The list has no image');
        await button.click({ force: true });
        await expect(dlg(page)).toHaveCount(0);
        await lists(page).locator('.pl-acts [data-act="menu-detail"]').click();
        await expect(page.locator('.pl-menu [data-run="play"]')).toHaveAttribute('aria-disabled', 'true');
    });
});

test.describe('on a phone', () => {
    test.use({ viewport: PHONE });

    test('the icon in the header and in the selection bar', async ({ page }) => {
        await tree(page);
        await openWindow(page);
        await expect(show(page)).toBeHidden();
        await expect(headShow(page)).toHaveAccessibleName('Slideshow');
        const box = (await headShow(page).boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        await headShow(page).click();
        await expect(summary(page)).toContainText('3 photos');
        await page.keyboard.press('Escape');
        await expect(headShow(page)).toBeFocused();
        await win(page).locator('[data-mw="select"]').first().click();
        await expect(headShow(page)).toBeHidden();
        await tile(page, 'Wedding').click();
        const button = bar(page).locator('[data-mw="sel-show"]');
        await expect(button).toHaveAccessibleName('Slideshow');
        const b = (await button.boundingBox())!;
        expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44);
        await expect(bar(page).locator('[data-mw="sel-review"]')).toHaveCount(0);
        await button.click();
        await expect(summary(page)).toContainText('1 photo');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
});

// ==================== WITH A RESEARCH ====================

const ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true, media: { max: 500 * 1024 * 1024, region: true, tasks: 'open' } };

async function research(page: Page, files: FakeMaterialFile[]): Promise<{ bridge: FakeBridge; material: FakeMaterial }> {
    const material = fakeMaterial({ files, batches: [], people: { P0001: 'Josef Fíšek', P0002: 'Anna Svobodová', P0003: 'Jan Fíšek' } });
    const bridge = await fakeBridge(page, { accepts: ACCEPTS, features: MATERIAL_FEATURES, material, treeGed: researchGed() });
    await openResearch(page, { media: true });
    await page.evaluate(({ uuid, base, accepts }) => localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts })), { uuid: UUID, base: BRIDGE, accepts: ACCEPTS });
    await poll(page);
    return { bridge, material };
}

test.describe('files only the research has', () => {
    test.use({ viewport: DESKTOP });
    const files = () => [
        materialFile(1, { title: 'The old mill', persons: ['P0001'] }), materialFile(2, { title: 'The bridge', persons: ['P0002'] }),
        materialFile(3, { title: 'Gone away', here: false }), materialFile(4, { title: 'A deed', name: 'deed.pdf', mime: 'application/pdf' }),
    ];

    test('with its bridge they are read from it, one gone there is counted; without it the kept previews go', async ({ page }) => {
        const asked: string[] = [];
        page.on('request', q => { if (/[?&]file=1/.test(q.url())) asked.push(q.url()); });
        const { bridge } = await research(page, files());
        await openWindow(page);
        await expect(tile(page, 'The old mill').locator('img')).toBeVisible();
        await expect(tile(page, 'The bridge').locator('img')).toBeVisible();
        await show(page).click();
        await expect(summary(page)).toContainText('2 photos');
        await expect(summary(page)).toContainText('2 skipped');
        await start(page);
        expect((await walk(page)).sort()).toEqual(['The bridge', 'The old mill']);
        await page.keyboard.press('Escape');
        await over(page);
        expect(asked.length).toBe(2);

        // The research stops: the previews this browser kept are enough.
        bridge.down = true;
        await poll(page);
        await show(page).click();
        await expect(summary(page)).toContainText('2 photos');
        await start(page);
        expect((await walk(page)).sort()).toEqual(['The bridge', 'The old mill']);
    });

    test('a file the bridge stops giving during the show is passed over and counted at the end', async ({ page }) => {
        const { material } = await research(page, files().slice(0, 2));
        // Its preview neither: nothing of it is kept here.
        await page.route(url => url.href.includes(material.files[1]!.sha), route => route.fulfill({ status: 410, body: '{}', headers: { 'access-control-allow-origin': '*' } }));
        await openWindow(page);
        await expect(tile(page, 'The bridge')).toBeVisible();
        await show(page).click();
        await start(page);
        expect(await walk(page)).toEqual(['The old mill']);
        await expect(page.locator('#slideshow-overlay')).toContainText('1 photo did not load');
    });
});
