import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, setHousesView } from './helpers.js';

/**
 * "Add to list…" of houses (spec 191 §3, §4): a house's ⋯ in the Houses
 * window, on a gallery tile and on its page opens the lists beside the menu,
 * on a phone in a sheet; the Table's Houses take several rows at once. Each
 * change says so with Undo; a locked tree and view mode offer nothing. The
 * people's table is as it was. Every name is invented.
 */

const person = (id: string, firstName: string, lastName: string, extra: Record<string, unknown> = {}) =>
    ({ id, firstName, lastName, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra });
const at = (town: string, no: string, born: string, died: string) => ({
    birthPlace: town, birthAddress: `čp. ${no}`, birthDate: born, deathPlace: town, deathAddress: `čp. ${no}`, deathDate: died,
});
const PERSONS = {
    a: person('a', 'Radovan', 'Želvíř', at('Horní Lhotka', '12', '1810', '1874')),
    b: person('b', 'Kvido', 'Želvíř', at('Horní Lhotka', '12', '1846', '1901')),
    c: person('c', 'Čeněk', 'Krápala', at('Horní Lhotka', '3', '1820', '1880')),
    d: person('d', 'Vendelín', 'Krápala', at('Horní Lhotka', '3', '1850', '1911')),
    e: person('e', 'Vendelín', 'Šlapetný', at('Bělokamen', '7', '1790', '1851')),
    f: person('f', 'Kryšpín', 'Šlapetný', at('Bělokamen', '7', '1821', '1890')),
};
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const H12 = 'horni lhotka|12', H3 = 'horni lhotka|3', B7 = 'belokamen|7';

/** The tree with two lists of houses: "To visit" (house 12) and an empty "Churches". */
async function open(page: Page): Promise<void> {
    await page.clock.install({ time: new Date('2026-06-15T10:00:00Z') });
    await openApp(page);
    await page.evaluate(async ({ persons, H12, H3, PNG }) => {
        const S = window.Strom;
        const houses = { [H3]: { name: 'U Krápalů' } };
        await S.DataManager.importAsNewTree({ persons, partnerships: {}, houses } as never, 'Želvíř');
        await S.TreeRenderer.setFocus('a' as never);
        for (const id of [H3, H12]) {
            S.DataManager.setHouseUserData(id as never, {
                portrait: PNG, portraitSource: { by: 'user', from: { kind: 'own' }, region: { x: 0, y: 0, w: 1, h: 1 } },
            } as never, 'seed');
        }
        S.DataManager.createItemList({ kind: 'houses', name: 'Churches' });
        S.DataManager.createItemList({ kind: 'houses', name: 'To visit', items: [{ house: H12 as never, name: 'House 12' }] });
        S.UI.dismissUndoToast();
    }, { persons: PERSONS, H12, H3, PNG });
    await setHousesView(page, 'all');
}

/** The houses of each list, by its name. */
const listed = (page: Page): Promise<Record<string, string[]>> => page.evaluate(() =>
    Object.fromEntries(window.Strom.DataManager.getItemLists('houses').map(l => [l.name, (l.houses ?? []).map(h => h.house as string)])));

const lists = (page: Page): Locator => page.locator('body > .tv-menu');
const listRow = (page: Page, name: string): Locator => lists(page).locator('.tv-menu-item', { hasText: name });
const win = (page: Page): Locator => page.locator('#houses-modal');
const more = (page: Page, id: string): Locator => win(page).locator(`.house-row[data-house="${id}"] .house-more-btn`);
const toList = (page: Page): Locator => page.locator('.houses-menu [data-action="toList"]');

test.describe('the Houses window, the gallery and the page of a house', () => {
    test.use({ viewport: { width: 1280, height: 860 } });

    test('the row\'s ⋯: the lists beside the menu, a click adds, a click on ✓ takes away, Undo returns it', async ({ page }) => {
        await open(page);
        await page.evaluate(() => window.Strom.UI.showHousesWindow());
        await more(page, H3).click();
        await expect(page.locator('.houses-menu .context-menu-item').nth(1)).toHaveText('Add to list…›');
        await toList(page).click();
        await expect(toList(page)).toHaveAttribute('aria-expanded', 'true');
        // Beside the menu, neither over it nor out of the window.
        const m = (await page.locator('.houses-menu').boundingBox())!, l = (await lists(page).boundingBox())!;
        expect(l.x >= m.x + m.width || l.x + l.width <= m.x).toBe(true);
        expect(l.x + l.width).toBeLessThanOrEqual(1280);
        await listRow(page, 'Churches').click();
        await expect(page.locator('.houses-menu')).toHaveCount(0);
        await expect(more(page, H3)).toBeFocused();
        expect(await listed(page)).toEqual({ Churches: [H3], 'To visit': [H12] });
        await page.locator('.undo-toast.show button', { hasText: 'Undo' }).click();
        await expect.poll(() => listed(page)).toEqual({ Churches: [], 'To visit': [H12] });
        // The one it is in: ✓, a click takes it out.
        await more(page, H12).click();
        await toList(page).click();
        await expect(listRow(page, 'To visit')).toContainText('✓');
        await listRow(page, 'To visit').click();
        await expect.poll(() => listed(page)).toEqual({ Churches: [], 'To visit': [] });
    });

    test('the keyboard: → opens the lists, ← and Escape return to the row, the menu stays', async ({ page }) => {
        await open(page);
        await page.evaluate(() => window.Strom.UI.showHousesWindow());
        await more(page, H3).click();
        await page.keyboard.press('End');
        for (let i = 0; i < 8 && !(await toList(page).evaluate(el => el === document.activeElement)); i++) await page.keyboard.press('ArrowUp');
        for (const back of ['ArrowLeft', 'Escape']) {
            await page.keyboard.press('ArrowRight');
            await expect(lists(page).locator('.tv-menu-item').first()).toBeFocused();
            await page.keyboard.press(back);
            await expect(lists(page)).toHaveCount(0);
            await expect(toList(page)).toBeFocused();
        }
        await page.keyboard.press('Escape');
        await expect(page.locator('.houses-menu')).toHaveCount(0);
        await expect(win(page)).toBeVisible();
    });

    test('New list… with a name, the house in it', async ({ page }) => {
        await open(page);
        await page.evaluate(() => window.Strom.UI.showHousesWindow());
        await more(page, H3).click();
        await toList(page).click();
        await listRow(page, 'New list…').click();
        await page.locator('.tvm-new-input').fill('Mills');
        await page.keyboard.press('Enter');
        await expect.poll(() => listed(page)).toMatchObject({ Mills: [H3] });
        await expect(page.locator('.houses-menu')).toHaveCount(0);
    });

    test('a gallery tile\'s ⋯: the house\'s page, the lists; the file has none', async ({ page }) => {
        await open(page);
        await page.evaluate(() => window.Strom.UI.openHousesGallery());
        const tile = page.locator(`.pp-gal-item--house[data-house="${H3}"]`);
        await tile.locator('.hg-more').click();
        await toList(page).click();
        await listRow(page, 'Churches').click();
        await expect.poll(() => listed(page)).toEqual({ Churches: [H3], 'To visit': [H12] });
        await expect(tile.locator('.hg-more')).toBeFocused();
        await tile.locator('.hg-more').click();
        await page.locator('.houses-menu [data-action="page"]').click();
        await expect(page.locator('#house-page-modal .hp')).toHaveAttribute('data-house', H3);
    });

    test('the house\'s page: the lists beside its ⋯, which stays through a redraw', async ({ page }) => {
        await open(page);
        await page.evaluate(id => window.Strom.UI.openHouse(id as never), H3);
        const dlg = page.locator('#house-page-modal');
        const row = dlg.locator('[data-hp-menu="toList"]');
        await dlg.locator('.pp-more').click();
        await row.focus();
        await page.keyboard.press('ArrowRight');
        await expect(listRow(page, 'To visit')).toBeFocused();
        await page.evaluate(() => window.Strom.UI.refreshHousePage());
        await expect(listRow(page, 'To visit')).toBeFocused();
        await expect(row).toHaveAttribute('aria-expanded', 'true');
        await page.keyboard.press('Escape');
        await expect(lists(page)).toHaveCount(0);
        await expect(row).toBeFocused();
        await row.click();
        await listRow(page, 'Churches').click();
        await expect(dlg.locator('.pp-menu')).toBeHidden();
        await expect(dlg.locator('.pp-more')).toBeFocused();
        await expect(dlg).toBeVisible();
        expect(await listed(page)).toEqual({ Churches: [H3], 'To visit': [H12] });
        await page.locator('.undo-toast.show button', { hasText: 'Undo' }).click();
        await expect.poll(() => listed(page)).toEqual({ Churches: [], 'To visit': [H12] });
    });

    test('a locked tree and view mode: no such row, no ⋯ on a tile', async ({ page }) => {
        await open(page);
        for (const how of ['listsReadOnly', 'isBrowse'] as const) {
            await page.evaluate((how) => {
                const D = window.Strom.DataManager as unknown as Record<string, () => boolean>;
                delete D.listsReadOnly; delete D.isBrowse;
                D[how] = () => true;
                window.Strom.UI.showHousesWindow();
            }, how);
            await more(page, H3).click();
            await expect(page.locator('.houses-menu [data-action="page"]')).toBeVisible();
            await expect(toList(page)).toHaveCount(0);
            await page.keyboard.press('Escape');
            await page.evaluate(() => window.Strom.UI.openHousesGallery());
            await expect(page.locator(`.pp-gal-item--house[data-house="${H3}"]`)).toBeVisible();
            await expect(page.locator('.hg-more')).toHaveCount(0);
            await page.evaluate(id => { window.Strom.UI.closeHousesGallery(); window.Strom.UI.closeHousesWindow(); window.Strom.UI.openHouse(id as never); }, H3);
            await page.locator('#house-page-modal .pp-more').click();
            await expect(page.locator('#house-page-modal [data-hp-menu="book"]')).toBeVisible();
            await expect(page.locator('#house-page-modal [data-hp-menu="toList"]')).toHaveCount(0);
            await page.evaluate(() => { window.Strom.UI.closeHousePage(); });
        }
    });
});

test.describe('the Table\'s houses', () => {
    test.use({ viewport: { width: 1280, height: 860 } });
    const tv = (page: Page, sel: string): Locator => page.locator(`#table-container ${sel}`);
    const row = (page: Page, id: string): Locator => tv(page, `.tv-body .tv-row[data-key="h:${id}"]`);

    test('several rows: the status line and the right button add them, what was there is said, Undo', async ({ page }) => {
        await open(page);
        await page.locator('#bb-view-table:visible, #view-mode-table:visible').first().click();
        await tv(page, '.tv-rowtype [data-rowtype="houses"]').click();
        const cell = (id: string): Locator => row(page, id).locator('.tv-cell').nth(2);
        await cell(B7).click();
        await cell(H12).click({ modifiers: ['Shift'] });
        await expect(tv(page, '.tv-status-sel-n')).toHaveText('3 selected');
        await expect(tv(page, '[data-sel="fill"]')).toBeHidden();
        await expect(row(page, H3)).toHaveAttribute('aria-selected', 'true');
        await tv(page, '[data-sel="list"]').click();
        await listRow(page, 'To visit').click();
        await expect(page.locator('.undo-toast.show')).toContainText('2 added, 1 already in the list');
        expect((await listed(page))['To visit']).toEqual([H12, B7, H3]);
        await page.locator('.undo-toast.show button', { hasText: 'Undo' }).click();
        await expect.poll(async () => (await listed(page))['To visit']).toEqual([H12]);
        // Still selected: the menu of one of them takes all, of a row outside them only its own.
        await cell(H3).click({ button: 'right' });
        await listRow(page, 'Add to list… (3)').click();
        await listRow(page, 'Churches').click();
        expect((await listed(page)).Churches).toEqual([B7, H3, H12]);
        await tv(page, '[data-sel="clear"]').click();
        await expect(tv(page, '.tv-status-sel')).toBeHidden();
        await cell(B7).click({ button: 'right' });
        await listRow(page, 'Add to list…').click();
        await expect(listRow(page, 'Churches')).toContainText('✓');
    });

    test('the people\'s table as it was: Fill in, no lists of houses', async ({ page }) => {
        await open(page);
        await page.locator('#bb-view-table:visible, #view-mode-table:visible').first().click();
        const cells = tv(page, '.tv-body .tv-row[data-key^="p:"]');
        await cells.nth(0).locator('.tv-cell').nth(2).click();
        await cells.nth(1).locator('.tv-cell').nth(2).click({ modifiers: ['Shift'] });
        await expect(tv(page, '[data-sel="fill"]')).toBeVisible();
        await expect(tv(page, '[data-sel="list"]')).toBeHidden();
    });
});

test.describe('a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const sheet = (page: Page): Locator => page.locator('.bottom-sheet-overlay.active .bottom-sheet');

    test('the house\'s ⋯ opens its lists in a sheet; the Table\'s row has them on a page of its own', async ({ page }) => {
        await open(page);
        await page.evaluate(() => window.Strom.UI.showHousesWindow());
        await more(page, H3).tap();
        await toList(page).tap();
        await expect(sheet(page)).toContainText('To visit');
        await sheet(page).locator('.bottom-sheet-item', { hasText: 'Churches' }).tap();
        await expect.poll(() => listed(page)).toEqual({ Churches: [H3], 'To visit': [H12] });
        await page.evaluate(id => { window.Strom.UI.closeHousesWindow(); window.Strom.UI.openHouse(id as never); }, H12);
        await page.locator('#house-page-modal .pp-more').tap();
        await page.locator('#house-page-modal [data-hp-menu="toList"]').tap();
        await sheet(page).locator('.bottom-sheet-item', { hasText: 'To visit' }).tap();
        await expect.poll(() => listed(page)).toEqual({ Churches: [H3], 'To visit': [] });
        await page.evaluate(() => { window.Strom.UI.closeHousePage(); window.Strom.UI.dismissUndoToast(); });
        await page.locator('#bb-view-table').tap();
        await page.locator('#table-container .tv-rowtype-btn').tap();
        await page.locator('.bottom-sheet, [role="dialog"], [role="menu"]').getByText('Houses', { exact: true }).last().tap();
        await page.locator(`#table-container .tv-row[data-key="h:${B7}"] .tv-cell`).nth(2).tap();
        await sheet(page).locator('.bottom-sheet-item', { hasText: 'Add to list…' }).tap();
        await expect(sheet(page).locator('.sheet-back')).toBeVisible();
        await sheet(page).locator('.bottom-sheet-item', { hasText: 'To visit' }).tap();
        await expect.poll(() => listed(page)).toEqual({ Churches: [H3], 'To visit': [B7] });
    });
});
