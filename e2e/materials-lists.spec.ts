import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree } from './helpers.js';

/**
 * Lists of files in the Materials window (spec 191 §1, §2, §11): "Add to
 * list…" in the selection bar, a file's ⋯, the viewer and on a phone, each
 * with Undo; the filter List ▾ with the list's own order, dragging and
 * Alt+arrows, the sort put back after it; a tree only to read and view mode
 * offer nothing that changes a list. Invented data.
 */

const PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const win = (page: Page) => page.locator('#materials-modal');
const tiles = (page: Page) => win(page).locator('.mw-canvas .mw-tile');
const tile = (page: Page, text: string) => tiles(page).filter({ hasText: text });
const names = (page: Page) => win(page).locator('.mw-canvas .mw-tile-title').allTextContents();
const bar = (page: Page) => win(page).locator('.mw-selbar');
const menu = (page: Page) => page.locator('.tv-menu');
const listChip = (page: Page) => win(page).locator('.mw-tools [data-mw="list"]');

type Lists = { id: string; name: string; media: { name?: string; att?: string }[] }[];
const lists = (page: Page): Promise<Record<string, string[]>> => page.evaluate(() => {
    const all = (window.Strom.DataManager as unknown as { getItemLists(k: string): Lists }).getItemLists('media');
    return Object.fromEntries(all.map(l => [l.name, l.media.map(i => i.name ?? '')]));
});

/** Two people with five files; `list`: "Svatby" of three of them, in its own order. */
async function tree(page: Page, list = true): Promise<void> {
    await openApp(page);
    await seedTree(page, {
        p1: { firstName: 'Florimund', lastName: 'Pfefferkorn', partners: ['p2'] },
        p2: { firstName: 'Quirinella', lastName: 'Pfefferkornová', gender: 'female' },
    }, 'Pfefferkorn', 'p1');
    await page.evaluate(({ px, list }) => {
        const dm = window.Strom.DataManager;
        const ids: Record<string, string> = {};
        for (const [i, name] of ['ein', 'zwei', 'drei', 'vier', 'fuenf'].entries()) {
            const a = dm.addAttachment('p1' as never, { name: `${name}.png`, mimeType: 'image/png', dataUrl: px, sizeBytes: 70, addedAt: `2026-10-0${i + 1}T10:00:00.000Z` } as never)!;
            dm.setMediaDetails(a.id, { title: `Foto ${name}` });
            ids[name] = a.id;
        }
        if (list) {
            (dm as unknown as { createItemList(o: unknown): unknown }).createItemList({
                kind: 'media', name: 'Svatby', items: ['drei', 'ein', 'fuenf'].map(n => ({ att: ids[n], name: `Foto ${n}` })),
            });
        }
    }, { px: PX, list });
}

async function openWindow(page: Page, opts: object = {}): Promise<void> {
    await page.evaluate((o) => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials(o), opts);
    await expect(win(page)).toBeVisible();
}
const listId = (page: Page): Promise<string> => page.evaluate(() =>
    (window.Strom.DataManager as unknown as { getItemLists(k: string): Lists }).getItemLists('media')[0]!.id);
const undo = (page: Page) => page.evaluate(() => { window.Strom.DataManager.undo(); });

test.describe('Lists of files in Materials', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the selection bar: Add to list… after Link to…; a list takes the files it has not got, the selection stays, Undo takes them out', async ({ page }) => {
        await tree(page);
        await openWindow(page);
        await tile(page, 'Foto ein').focus();
        await page.keyboard.press('ControlOrMeta+a');
        const ids = await bar(page).locator('.mw-selacts > [data-mw]').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.mw));
        expect(ids.slice(0, 3)).toEqual(['sel-review', 'sel-attach', 'sel-list']);
        const add = bar(page).locator('[data-mw="sel-list"]');
        await expect(add).toHaveText('Add to list…');
        await add.click();
        await expect(menu(page)).toBeVisible();
        await menu(page).getByRole('menuitem', { name: /Svatby/ }).or(menu(page).getByRole('menuitemcheckbox', { name: /Svatby/ })).first().click();
        await expect.poll(async () => (await lists(page)).Svatby).toHaveLength(5);
        await expect(bar(page).locator('.mw-selcount')).toHaveText('5 files selected');
        await expect(win(page).locator('.mw-tile.is-selected')).toHaveCount(5);
        await undo(page);
        await expect.poll(async () => (await lists(page)).Svatby).toEqual(['Foto drei', 'Foto ein', 'Foto fuenf']);
    });

    test('the first list from the selection: New list… with a name; List ▾ appears only then', async ({ page }) => {
        await tree(page, false);
        await openWindow(page);
        await expect(tiles(page)).toHaveCount(5);
        await expect(listChip(page)).toHaveCount(0);
        await tile(page, 'Foto zwei').focus();
        await page.keyboard.press('ControlOrMeta+a');
        await bar(page).locator('[data-mw="sel-list"]').click();
        await menu(page).getByText('New list…').click();
        await page.locator('.tv-menu input').fill('Ausstellung');
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await lists(page)).Ausstellung).toHaveLength(5);
        await expect(listChip(page)).toHaveText(/List/);
        await undo(page);
        await expect.poll(() => lists(page)).toEqual({});
        await expect(listChip(page)).toHaveCount(0);
    });

    test('List ▾: the files flat in the list’s order, the grouping waits, Clear puts the sort back', async ({ page }) => {
        await page.addInitScript(() => { if (!localStorage.getItem('strom.materials.view')) localStorage.setItem('strom.materials.view', JSON.stringify({ sort: { col: 'title', dir: 1 } })); });
        await tree(page);
        await openWindow(page);
        const before = await names(page);
        await listChip(page).click();
        const pop = page.locator('.mw-pop-list');
        await expect(pop.locator('.mw-check-row')).toHaveText([/All files/, /Svatby\s*3/]);
        await pop.locator('.mw-check-row', { hasText: 'Svatby' }).click();
        await expect(tiles(page)).toHaveCount(3);
        expect(await names(page)).toEqual(['Foto drei', 'Foto ein', 'Foto fuenf']);
        await expect(win(page).locator('.mw-summary')).toHaveText('3 materials in the list Svatby · 0 without a person');
        await expect(win(page).locator('.mw-canvas .mw-group')).toHaveCount(0);
        const group = win(page).locator('.mw-seg-group button');
        for (const b of await group.all()) {
            await expect(b).toHaveAttribute('aria-disabled', 'true');
            await expect(b).toHaveAttribute('aria-pressed', 'false');
            await expect(b).toHaveAttribute('title', 'The list has its own order');
        }
        // The review filters still narrow it.
        await win(page).locator('.mw-tools [data-mw="notitle"]').click();
        await expect(tiles(page)).toHaveCount(0);
        await win(page).locator('.mw-tools [data-mw="notitle"]').click();
        await win(page).locator('[data-mw="clear-list"]').click();
        await expect(tiles(page)).toHaveCount(5);
        expect(await names(page)).toEqual(before);
        await expect(group.first()).not.toHaveAttribute('aria-disabled', 'true');
        // Not remembered.
        expect(await page.evaluate(() => localStorage.getItem('strom.materials.view') ?? '')).not.toContain('"list":"');
    });

    test('Alt+arrows and dragging change the list’s order, said to a screen reader; Undo puts it back; a drag does not open the file', async ({ page }) => {
        await tree(page);
        await openWindow(page, { list: await listId(page) });
        await expect(tiles(page)).toHaveCount(3);
        await tile(page, 'Foto drei').focus();
        await page.keyboard.press('Alt+ArrowRight');
        await expect.poll(() => names(page)).toEqual(['Foto ein', 'Foto drei', 'Foto fuenf']);
        await expect(win(page).locator('.mw-live')).toHaveText('Moved: Foto drei is at position 2 of 3.');
        await expect(tile(page, 'Foto drei')).toBeFocused();
        await undo(page);
        await expect.poll(() => names(page)).toEqual(['Foto drei', 'Foto ein', 'Foto fuenf']);
        const from = (await tile(page, 'Foto fuenf').boundingBox())!;
        const to = (await tile(page, 'Foto drei').boundingBox())!;
        await page.mouse.move(from.x + 40, from.y + 40);
        await page.mouse.down();
        await page.mouse.move(to.x + 30, to.y + 40, { steps: 6 });
        await expect(win(page).locator('.mw-drop-line')).toBeVisible();
        await page.mouse.move(to.x + 10, to.y + 40);
        await page.mouse.up();
        await expect.poll(() => names(page)).toEqual(['Foto fuenf', 'Foto drei', 'Foto ein']);
        expect((await lists(page)).Svatby).toEqual(['Foto fuenf', 'Foto drei', 'Foto ein']);
        await expect(page.locator('#attachment-overlay')).toBeHidden();
        await expect(page.locator('.mw-ghost, .mw-drop-line')).toHaveCount(0);
        await undo(page);
        await expect.poll(() => names(page)).toEqual(['Foto drei', 'Foto ein', 'Foto fuenf']);
        // Escape ends a drag without a change; the window stays.
        await page.mouse.move(from.x + 40, from.y + 40);
        await page.mouse.down();
        await page.mouse.move(to.x + 10, to.y + 40, { steps: 6 });
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(win(page)).toBeVisible();
        expect(await names(page)).toEqual(['Foto drei', 'Foto ein', 'Foto fuenf']);
        // A click still opens the file.
        await tile(page, 'Foto ein').click();
        await expect(page.locator('#attachment-overlay')).toBeVisible();
    });

    test('Manage lists… opens the window Lists; a list deleted there ends the filter', async ({ page }) => {
        await tree(page);
        const id = await listId(page);
        await openWindow(page, { list: id });
        await win(page).locator('.mw-tools [data-mw="list"]').click();
        await page.locator('.mw-pop-list').getByRole('button', { name: 'Manage lists…' }).click();
        await expect(page.locator('.pl-overlay')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('.pl-overlay')).toHaveCount(0);
        await expect(win(page)).toBeVisible();
        await page.evaluate((id) => { (window.Strom.DataManager as unknown as { deleteItemList(id: string): unknown }).deleteItemList(id); }, id);
        await expect(tiles(page)).toHaveCount(5);
        await expect(listChip(page)).toHaveCount(0);
    });

    test('Open in Materials of the window Lists: the files of the list in its order, also from over the Materials window', async ({ page }) => {
        await tree(page);
        const id = await listId(page);
        const open = (o: object) => page.evaluate((o) => (window.Strom.UI as unknown as { showPersonLists(o: unknown): void }).showPersonLists(o), o);
        await open({ kind: 'media', listId: id });
        await page.locator('.pl-overlay').getByRole('button', { name: 'Open in Materials' }).click();
        await expect(page.locator('.pl-overlay')).toHaveCount(0);
        expect(await names(page)).toEqual(['Foto drei', 'Foto ein', 'Foto fuenf']);
        await win(page).locator('[data-mw="clear-list"]').click();
        await expect(tiles(page)).toHaveCount(5);
        await open({ kind: 'media', listId: id });
        await page.locator('.pl-overlay').getByRole('button', { name: 'Open in Materials' }).click();
        await expect(win(page)).toHaveCount(1);
        await expect(tiles(page)).toHaveCount(3);
        await page.keyboard.press('Escape');
        await expect(win(page)).toHaveCount(0);
    });

    test('a file’s ⋯ on the person card: Add to list… by the button', async ({ page }) => {
        await tree(page);
        await page.evaluate(() => {
            const ui = window.Strom.UI as unknown as { materialsWindowContext(): { caps: unknown }; showMaterialItemMenu(i: unknown, a: HTMLElement, c: unknown): void };
            const dm = window.Strom.DataManager;
            const a = (dm.personMedia('p1' as never) as { id: string; name: string }[]).find(x => x.name === 'zwei.png')!;
            const anchor = document.createElement('button');
            anchor.id = 'probe-anchor';
            anchor.style.cssText = 'position:fixed;left:300px;top:200px;z-index:1';
            document.body.append(anchor);
            ui.showMaterialItemMenu({ key: `a:${a.id}`, origin: 'tree', title: 'Foto zwei', attachment: a, persons: [], viaBatch: [] }, anchor, ui.materialsWindowContext().caps);
        });
        await page.locator('.materials-item-menu [data-action="toList"]').click();
        await menu(page).getByText('Svatby').click();
        await expect.poll(async () => (await lists(page)).Svatby).toContain('Foto zwei');
        await undo(page);
        await expect.poll(async () => (await lists(page)).Svatby).not.toContain('Foto zwei');
    });

    test('the viewer: Add to list… beside Link to…, put in and Undo', async ({ page }) => {
        await tree(page);
        await openWindow(page);
        await tile(page, 'Foto zwei').click();
        const act = page.locator('.mv-act[data-action="toList"]');
        await expect(act).toHaveText('Add to list…');
        await act.click();
        await menu(page).getByText('Svatby').click();
        await expect.poll(async () => (await lists(page)).Svatby).toContain('Foto zwei');
        await undo(page);
        await expect.poll(async () => (await lists(page)).Svatby).not.toContain('Foto zwei');
    });

    test('a tree only to read and view mode: the filter reads, nothing changes a list', async ({ page }) => {
        await tree(page);
        await page.evaluate(() => { (window.Strom.DataManager as unknown as { listsReadOnly(): boolean }).listsReadOnly = () => true; });
        await openWindow(page, { list: await listId(page) });
        await expect(tiles(page)).toHaveCount(3);
        await tile(page, 'Foto drei').focus();
        await page.keyboard.press('Alt+ArrowRight');
        await page.keyboard.press('ControlOrMeta+a');
        await expect(win(page)).toHaveClass(/is-selecting/);
        await expect(win(page).locator('[data-mw="sel-list"]')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await tile(page, 'Foto drei').click();
        await expect(page.locator('.mv-act').first()).toBeVisible();
        await expect(page.locator('.mv-act[data-action="toList"]')).toHaveCount(0);
        expect((await lists(page)).Svatby).toEqual(['Foto drei', 'Foto ein', 'Foto fuenf']);
    });
});

test.describe('Lists of files on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('the filter in the sheet Filters; Add to list… as a list from below, with Undo', async ({ page }) => {
        await tree(page);
        await openWindow(page);
        await win(page).locator('.mw-filters-btn').click();
        await page.locator('.mw-pop-sheet .mw-check-row', { hasText: 'Svatby' }).click();
        await expect(page.locator('.mw-pop-sheet [data-pop="group-added"]')).toHaveAttribute('aria-disabled', 'true');
        await page.keyboard.press('Escape');
        await expect(tiles(page)).toHaveCount(3);
        await win(page).locator('[data-mw="clear-list"]').click();
        await expect(tiles(page)).toHaveCount(5);
        await tiles(page).first().evaluate(async (el) => {
            const r = el.getBoundingClientRect();
            const at = { pointerId: 5, pointerType: 'touch', clientX: r.left + 20, clientY: r.top + 20, bubbles: true, isPrimary: true };
            el.dispatchEvent(new PointerEvent('pointerdown', at));
            await new Promise(res => setTimeout(res, 800));
            el.dispatchEvent(new PointerEvent('pointerup', at));
        });
        await expect(win(page)).toHaveClass(/is-selecting/);
        await tiles(page).nth(1).click();
        await tiles(page).nth(2).click();
        await bar(page).locator('[data-mw="sel-list"]').click();
        const sheet = page.locator('.bottom-sheet-menu');
        await expect(sheet).toBeVisible();
        const row = sheet.locator('.bottom-sheet-item', { hasText: 'Svatby' });
        expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        const was = (await lists(page)).Svatby;
        await row.click();
        await expect.poll(async () => (await lists(page)).Svatby!.length).toBeGreaterThan(was!.length);
        await undo(page);
        await expect.poll(async () => (await lists(page)).Svatby).toEqual(was);
    });
});
