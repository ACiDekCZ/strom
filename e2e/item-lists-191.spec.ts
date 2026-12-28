/**
 * The dialog Lists with houses and files (spec 191 §5, §6): the switch of
 * kinds, a new list by its kind, the detail of houses and of files, every
 * action with its Undo (rename, duplicate, delete, sort, a move by the
 * keyboard and by the handle, a note, remove, the highlight of houses), a
 * read-only tree and a phone. Whoever has lists of people only sees no
 * switch. Invented names and villages; the clock is fixed.
 */

import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree, SeedPerson } from './helpers';

const NOW = new Date('2026-12-24T10:30:00Z');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
/** A picture of its own for each attachment (the same bytes are one file of the tree). */
const pic = (id: string): string => `data:image/png;base64,${Buffer.concat([Buffer.from(PNG.split(',')[1], 'base64'), Buffer.from(id)]).toString('base64')}`;
const att = (id: string, title: string, date?: string): object => ({ id, name: `${id}.png`, title, mimeType: 'image/png', dataUrl: pic(id), sizeBytes: 70, ...(date ? { docDate: date } : {}) });

const PEOPLE: Record<string, SeedPerson> = {
    q: { firstName: 'Quillon', lastName: 'Varnholm', birthPlace: 'Hollowmere', birthAddress: 'čp. 16', birthDate: '1850', attachments: [att('att-a', 'Wedding group'), att('att-b', 'Letter home'), att('att-c', 'Mill deed')] } as SeedPerson,
    t: { firstName: 'Tamsel', lastName: 'Varnholm', birthPlace: 'Hollowmere', birthAddress: 'čp. 7', birthDate: '1821' },
    c: { firstName: 'Corvin', lastName: 'Fennick', birthPlace: 'Dunsely', birthAddress: 'čp. 3', birthDate: '1830' },
};

async function seed(page: Page, items = true): Promise<void> {
    await page.clock.setFixedTime(NOW);
    await openApp(page);
    await seedTree(page, PEOPLE, 'Varnholm', 'q');
    await page.evaluate(items => {
        const dm = window.Strom.DataManager;
        dm.createPersonList({ name: 'Letters to write', dynamic: false, personIds: ['t', 'c'] as never[] });
        if (!items) return;
        dm.createItemList({ kind: 'houses', name: 'To visit', items: [
            { house: 'hollowmere|16', name: 'Hollowmere čp. 16' }, { house: 'dunsely|3', name: 'Dunsely čp. 3' }, { house: 'hollowmere|99', name: 'Hollowmere čp. 99' }] as never[] });
        dm.createItemList({ kind: 'media', name: 'For the book', items: [{ att: 'att-a', name: 'Wedding group' }, { att: 'att-b', name: 'Letter home' }, { att: 'att-c', name: 'Mill deed' }] as never[] });
    }, items);
}

const dialog = (page: Page) => page.locator('#person-lists-modal');
const names = (page: Page) => dialog(page).locator('.pl-row .pl-row-name');
const rows = (page: Page) => dialog(page).locator('.pl-person .pl-pname');
const undo = (page: Page) => page.evaluate(() => { window.Strom.DataManager.undo(); });
const choose = (page: Page, name: string) => dialog(page).locator('.pl-row', { hasText: name }).click();
const open = async (page: Page, name?: string): Promise<void> => {
    await page.evaluate(() => window.Strom.UI.showPersonLists());
    await expect(dialog(page)).toBeVisible();
    if (name) await choose(page, name);
};

test.describe('Lists of houses and files: a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('lists of people only: the title is Lists and nothing else is new', async ({ page }) => {
        await seed(page, false);
        await open(page);
        await expect(dialog(page).locator('.pl-title')).toHaveText('Lists');
        await expect(dialog(page).locator('.pl-kinds')).toHaveCount(0);
    });

    test('the kinds: the overview by kind, and a list asked for from elsewhere', async ({ page }) => {
        await seed(page);
        await open(page);
        const kinds = dialog(page).locator('.pl-kinds button');
        await expect(kinds).toHaveText(['All', 'People', 'Houses', 'Materials']);
        await expect(names(page)).toHaveText(['Added in the last 30 days', 'For the book', 'Letters to write', 'To visit']);
        await kinds.nth(2).click();
        await expect(names(page)).toHaveText(['To visit']);
        await expect(dialog(page).locator('.pl-row-meta')).toHaveText('Houses · 3 · 1 missing');
        await expect(dialog(page).locator('.pl-name')).toHaveText('To visit');
        await kinds.nth(3).click();
        await expect(names(page)).toHaveText(['For the book']);
        await kinds.nth(1).click();
        await expect(names(page)).toHaveText(['Added in the last 30 days', 'Letters to write']);
        await page.evaluate(() => window.Strom.UI.showPersonLists({ listId: window.Strom.DataManager.getItemLists('media')[0].id }));
        await expect(kinds.first()).toHaveAttribute('aria-pressed', 'true');
        await expect(dialog(page).locator('.pl-name')).toHaveText('For the book');
    });

    test('a new list: the row Kind, houses and materials with their tiles', async ({ page }) => {
        await seed(page);
        await open(page);
        await dialog(page).locator('.pl-kinds button').nth(2).click();
        await dialog(page).locator('.pl-new').click();
        const d = page.locator('#person-list-new');
        await expect(d.locator('#pln-title')).toHaveText('New list of houses');
        // Houses have their own tiles, Empty chosen (spec 202).
        await expect(d.locator('.pln-opt[data-opt="empty"]')).toHaveClass(/is-on/);
        await expect(d.locator('.pln-opt[data-opt="iPic"]')).toBeVisible();
        await d.locator('[data-kind="people"]').click();
        await expect(d.locator('#pln-title')).toHaveText('New list of people');
        await expect(d.locator('.pln-opt').first()).toBeVisible();
        await page.keyboard.press('ArrowLeft');
        await expect(d.locator('[data-kind="media"]')).toBeFocused();
        await expect(d.locator('#pln-title')).toHaveText('New list of materials');
        // So have materials, without the houses with a picture.
        await expect(d.locator('.pln-opt[data-opt="empty"]')).toHaveClass(/is-on/);
        await expect(d.locator('.pln-opt[data-opt="iList"]')).toBeVisible();
        await expect(d.locator('.pln-opt[data-opt="iPic"]')).toHaveCount(0);
        await expect(d.locator('[data-act="create"]')).toBeDisabled();
        await d.locator('#pln-name').fill('Letters');
        await page.keyboard.press('Enter');
        await expect(d).toHaveCount(0);
        await expect(dialog(page).locator('.pl-name')).toHaveText('Letters');
        await expect(dialog(page).locator('.pl-people--empty')).toBeVisible();
        await undo(page);
        await expect(names(page)).toHaveText(['Added in the last 30 days', 'For the book', 'Letters to write', 'To visit']);
    });

    test('houses: rename, duplicate, delete, each one step back; open a house', async ({ page }) => {
        await seed(page);
        await open(page, 'To visit');
        const d = dialog(page);
        await expect(rows(page)).toHaveText(['čp. 16', 'čp. 3', 'čp. 99']);
        await expect(d.locator('.pl-item.is-gone .pl-meta')).toContainText('No longer in the tree');
        await d.locator('.pl-pencil').click();
        await d.locator('.pl-name-input').fill('Summer trip');
        await page.keyboard.press('Enter');
        await expect(d.locator('.pl-name')).toHaveText('Summer trip');
        await undo(page);
        await expect(d.locator('.pl-name')).toHaveText('To visit');

        await d.locator('[data-act="menu-detail"]').click();
        await expect(d.locator('.pl-menu .pl-menu-label')).toHaveText(['Slideshow', 'Rename', 'Duplicate', 'Delete']);
        await d.locator('.pl-menu [data-act="menu-run"]').filter({ hasText: 'Duplicate' }).click();
        await expect(names(page)).toHaveCount(5);
        await undo(page);
        await expect(names(page)).toHaveCount(4);

        await choose(page, 'To visit');
        await d.locator('[data-act="menu-detail"]').click();
        await d.locator('.pl-menu [data-act="menu-run"]').filter({ hasText: 'Delete' }).click();
        await expect(names(page)).toHaveCount(3);
        await undo(page);
        await expect(names(page)).toHaveCount(4);

        await choose(page, 'To visit');
        await d.locator('.pl-item').first().locator('.pl-pname').click();
        await expect(page.locator('#house-page-modal, #houses-modal, .house-page').first()).toBeVisible();
    });

    test('files: sort, moves by the keyboard and the handle, a note, remove; each one step back', async ({ page }) => {
        await seed(page);
        await open(page, 'For the book');
        const d = dialog(page);
        const start = ['Wedding group', 'Letter home', 'Mill deed'];
        await expect(rows(page)).toHaveText(start);
        await expect(d.locator('.pl-thumb img')).toHaveCount(3);
        await expect(d.locator('[data-act="in-materials"]')).toHaveText('Open in Materials');
        // A list with nothing in it has nothing to open: the button is there, dimmed, and does nothing.
        await page.evaluate(() => window.Strom.UI.showPersonLists({ listId: window.Strom.DataManager.createItemList({ kind: 'media', name: 'Nothing yet' }).list!.id }));
        await expect(d.locator('[data-act="in-materials"]')).toHaveCSS('opacity', '0.5');
        await d.locator('[data-act="in-materials"]').click({ force: true });
        await expect(d.locator('.pl-name')).toHaveText('Nothing yet');
        await undo(page);
        await choose(page, 'For the book');

        await d.locator('[data-act="sort"]').click();
        await d.locator('[data-sort="name"]').click();
        await expect(rows(page)).toHaveText(['Letter home', 'Mill deed', 'Wedding group']);
        // A move in another order makes it the manual one.
        await d.locator('.pl-item').first().focus();
        await page.keyboard.press('Alt+ArrowDown');
        await expect(rows(page)).toHaveText(['Mill deed', 'Letter home', 'Wedding group']);
        await expect(d.locator('[data-act="sort"]')).toContainText('Manual');
        await expect(d.locator('.pl-live')).toHaveText(/Letter home/);
        await undo(page);
        await expect(rows(page)).toHaveText(['Letter home', 'Mill deed', 'Wedding group']);
        await undo(page);
        await expect(rows(page)).toHaveText(start);

        // Both measured in one step: the list drawn again between the two would move the drag off its place.
        const { from, to } = await d.evaluate((el) => {
            const at = (n: Element): { x: number; y: number } => { const b = n.getBoundingClientRect(); return { x: b.x, y: b.y }; };
            return { from: at(el.querySelectorAll('.pl-handle')[2]), to: at(el.querySelector('.pl-item')!) };
        });
        await page.mouse.move(from.x + 8, from.y + 12);
        await page.mouse.down();
        await page.mouse.move(from.x + 8, to.y + 20, { steps: 6 });
        await page.mouse.move(from.x + 8, to.y + 3, { steps: 3 });
        await page.mouse.up();
        await expect(rows(page)).toHaveText(['Mill deed', 'Wedding group', 'Letter home']);
        await undo(page);
        await expect(rows(page)).toHaveText(start);

        await d.locator('.pl-item').nth(1).hover();
        await d.locator('.pl-item').nth(1).locator('.pl-person-dots').click();
        await expect(d.locator('.pl-menu .pl-menu-label')).toHaveText(['Move up', 'Move down', 'Open file', 'Note on the material', 'Remove from the list']);
        await d.locator('.pl-menu [data-run="note"]').click();
        await page.keyboard.type('For page 12');
        await page.keyboard.press('Enter');
        await expect(d.locator('.pl-item').nth(1)).toContainText('For page 12');
        await undo(page);
        await expect(d.locator('.pl-item').nth(1)).not.toContainText('For page 12');

        // The clock stands: the last message would stay over the next one.
        await page.evaluate(() => { window.Strom.UI.dismissUndoToast(); });
        await d.locator('.pl-item').first().hover();
        await d.locator('.pl-item').first().locator('.pl-x').click();
        await expect(rows(page)).toHaveText(['Letter home', 'Mill deed']);
        await expect(page.locator('body > .undo-toast.show')).toContainText('Wedding group removed from the list.');
        await undo(page);
        await expect(rows(page)).toHaveText(start);
    });

    test('the highlight of houses: on, the house symbol first, the note; each one step back', async ({ page }) => {
        await seed(page);
        await open(page, 'To visit');
        const d = dialog(page);
        const alert = () => page.evaluate(() => (window.Strom.DataManager.getItemLists('houses')[0] as { alert?: { on: boolean; preset?: string; note?: string } }).alert ?? null);
        await d.locator('.ua-sec [role="switch"]').first().click();
        await expect.poll(async () => (await alert())?.on).toBe(true);
        const sym = d.locator('.ua-sec [data-act="ua-symbol"], .ua-sec [aria-haspopup="menu"]').first();
        if (!await sym.isVisible()) await d.locator('.ua-sec [aria-expanded="false"]').first().click();
        await sym.click();
        const first = d.locator('.pl-menu [data-preset]').first();
        await expect(first).toHaveAttribute('data-preset', 'house');
        await first.click();
        await expect.poll(async () => (await alert())?.preset).toBe('house');
        await d.locator('#ua-note').fill('Ask at the mill');
        await d.locator('#ua-note').blur();
        await expect.poll(async () => (await alert())?.note).toBe('Ask at the mill');
        await expect(d.locator('.ua-sec')).not.toContainText(/person card/i);
        // For recipients (spec 203): off until ticked, one step back of its own.
        const gift = async () => ((await alert()) as { gift?: boolean } | null)?.gift ?? false;
        expect(await gift()).toBe(false);
        await d.locator('.ua-sec [data-act="ua-gift"]').first().click();
        await expect.poll(gift).toBe(true);
        await undo(page);
        await expect.poll(gift).toBe(false);
        await undo(page);
        await expect.poll(async () => (await alert())?.note).toBeUndefined();
        await undo(page);
        await expect.poll(async () => (await alert())?.preset).not.toBe('house');
        await undo(page);
        await expect.poll(async () => (await alert())?.on ?? false).toBe(false);
    });

    test('from the panel of a highlighted house: its list opens over the Houses window, whatever kind was chosen', async ({ page }) => {
        await seed(page);
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            dm.setItemListAlert(dm.getItemLists('houses')[0].id, { on: true, symbol: { t: 'emoji', v: '🏠' }, where: { card: true, table: true } } as never);
        });
        await open(page);
        await dialog(page).locator('.pl-kinds button').nth(3).click();
        await dialog(page).locator('.pl-close').click();
        await expect(dialog(page)).toBeHidden();
        await page.evaluate(() => { window.Strom.UI.dismissUndoToast(); window.Strom.UI.showHousesWindow(); });
        await page.getByText('More houses (1)').click();
        await page.locator('.ua-cellsyms[data-house-alert="hollowmere|16"]:visible').first().click();
        await page.locator('#status-tip.ua-panel').getByRole('button', { name: 'Open list' }).click();
        await expect(dialog(page).locator('.pl-name')).toContainText('To visit');
        await expect(rows(page)).toHaveCount(3);
        // On top of the Houses window: a click on another kind reaches it.
        await dialog(page).locator('.pl-kinds button').nth(3).click();
        await expect(names(page)).toHaveText(['For the book']);
    });

    test('a read-only tree: nothing changes a list, a house still opens', async ({ page }) => {
        await seed(page);
        await page.evaluate(() => { (window.Strom.DataManager as unknown as { viewMode: boolean }).viewMode = true; });
        await open(page, 'To visit');
        const d = dialog(page);
        await expect(rows(page)).toHaveCount(3);
        await expect(d.locator('.pl-new, .pl-handle, .pl-x, .pl-gone-x, .pl-pencil, .pl-dots, .pl-more, .ua-pnote-add')).toHaveCount(0);
        await d.locator('.pl-item').first().focus();
        await page.keyboard.press('Alt+ArrowDown');
        await expect(rows(page)).toHaveText(['čp. 16', 'čp. 3', 'čp. 99']);
    });
});

test.describe('Lists of houses and files: a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('the overview, a list, its sheets; nothing wider than the screen', async ({ page }) => {
        await seed(page);
        await page.evaluate(() => { const dm = window.Strom.DataManager; dm.setItemListNote(dm.getItemLists('media')[0].id, ['att:att-b'], 'For page 12'); });
        await open(page, 'For the book');
        const d = dialog(page);
        await expect(rows(page)).toHaveCount(3);
        expect(await d.locator('.pl-modal').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
        await d.locator('.pl-person-dots').nth(1).tap();
        const sheet = page.locator('.bottom-sheet').last();
        await expect(sheet).toContainText('Letter home');
        await expect(sheet).toContainText('For page 12');
        await sheet.locator('#pl-sheet-up').tap();
        await expect(rows(page)).toHaveText(['Letter home', 'Wedding group', 'Mill deed']);
        await d.locator('.pl-person-dots').nth(2).tap();
        await page.locator('#pl-sheet-remove').tap();
        await expect(rows(page)).toHaveText(['Letter home', 'Wedding group']);
        await undo(page);
        await expect(rows(page)).toHaveText(['Letter home', 'Wedding group', 'Mill deed']);
    });

    test('a list of houses says the town of each, a long one cut within its row', async ({ page }) => {
        await seed(page);
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            dm.updatePerson('t' as never, { birthPlace: 'Oberaltenberghausen an der Schwarzen Elster', birthAddress: 'čp. 3' } as never);
            const l = dm.getItemLists('houses')[0];
            dm.addToItemList(l.id, [{ house: 'oberaltenberghausen an der schwarzen elster|3', name: 'čp. 3' }] as never);
            dm.setHouseUserData('hollowmere|16' as never, { name: 'Haus der alten Schmiedefamilie Varnholm' } as never, 'seed');
        });
        for (const lang of ['en', 'de']) for (const [w, hgt] of [[390, 844], [320, 640]]) {
            await page.setViewportSize({ width: w, height: hgt });
            await page.evaluate(l => { window.Strom.UI.setLanguage(l as never); }, lang);
            await open(page, 'To visit');
            const d = dialog(page);
            const towns = d.locator('.pl-item:not(.is-gone) .pl-meta');
            await expect(towns.first()).toHaveText('Hollowmere');
            await expect(towns.first()).toBeVisible();
            await expect(d.locator('.pl-item')).toHaveCount(4);
            await expect(towns.last()).toHaveText('Oberaltenberghausen an der Schwarzen Elster');
            await expect(towns.last()).toBeVisible();
            if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/4-houses-${lang}-${w}.png` });
            // Found and measured in one step: rows drawn again between the two would measure 0.
            const { bad, cut, apart, count } = await page.evaluate(() => {
                const list = [...document.querySelectorAll('#person-lists-modal .pl-item')];
                const at = (e: Element, sel: string): DOMRect => e.querySelector(sel)!.getBoundingClientRect();
                return {
                    count: list.length,
                    bad: list.flatMap(e => {
                        const r = e.getBoundingClientRect(), name = at(e, '.pl-pname'), town = at(e, '.pl-meta');
                        return e.scrollWidth > e.clientWidth || town.left < name.right || town.right > r.right || town.width < 30 || name.width < 30 ? [`${name.width} ${town.width} ${r.width}`] : [];
                    }),
                    // A house gone from the tree: its number and its town whole.
                    cut: list.filter(e => e.classList.contains('is-gone')).flatMap(e => [...e.querySelectorAll('.pl-pname, .pl-meta')])
                        .filter(e => e.scrollWidth > e.clientWidth).map(e => e.textContent),
                    apart: list.filter(e => { const n = at(e, '.pl-pname'), b = at(e, '.pl-person-dots'); return b.left < n.right || b.top > n.bottom; }).length,
                };
            });
            expect(count).toBe(4);
            expect(bad).toEqual([]);
            expect(cut).toEqual([]);
            expect(apart).toBe(0);
            expect(await d.locator('.pl-modal').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
            await page.evaluate(() => (window.Strom.UI as unknown as { closePersonLists?(): void }).closePersonLists?.());
        }
    });
});
