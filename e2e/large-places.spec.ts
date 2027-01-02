/**
 * Places of a large tree: the dialog opens first and its places are read in parts inside it; closed meanwhile,
 * nothing opens afterwards; after a rename the list on screen stays until the new one is ready.
 */
import { test, expect, type Page } from '@playwright/test';
import { openApp } from './helpers.js';
import { CHILDREN_OF_THOUSANDS, largeTree } from './large-tree.js';

const open = (page: Page) => page.evaluate(() => {
    window.Strom.UI.showPlacesManager(undefined, undefined, 'tree');
    return { window: !!document.querySelector('#places-modal .modal-header'), rows: document.querySelectorAll('#places-modal .place-row').length };
});

test.beforeEach(async ({ page }) => {
    await openApp(page);
    await largeTree(page, false, CHILDREN_OF_THOUSANDS);
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const ids = Object.keys(dm.getData().persons).slice(0, 2);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const [i, id] of ids.entries()) dm.updatePerson(id as any, { birthPlace: ['Horní Zkouška', 'Dolní Zkouška'][i] } as any);
    });
});

test('opens first, its places come after; opened again they are there at once', async ({ page }) => {
    expect(await open(page)).toEqual({ window: true, rows: 0 });
    await expect(page.locator('#places-modal .place-row').first()).toBeVisible();
    await expect(page.locator('#places-modal')).toHaveCount(1);
    await expect(page.locator('#places-modal .busy-prog')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('#places-modal')).toHaveCount(0);
    expect((await open(page)).rows).toBeGreaterThan(0);
});

test('closed while the tree is read: nothing opens afterwards', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    expect(await open(page)).toEqual({ window: true, rows: 0 });
    await page.keyboard.press('Escape');
    await page.evaluate(() => new Promise(r => setTimeout(r, 1500)));
    await expect(page.locator('#places-modal')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('renamed: the list stays until the new one is ready', async ({ page }) => {
    await open(page);
    const row = page.locator('#places-modal .place-row').filter({ hasText: 'Horní Zkouška' });
    await expect(row.first()).toBeVisible();
    const key = (await row.first().getAttribute('data-key'))!;
    const kept = await page.evaluate(key => {
        window.Strom.UI.renamePlaceFromManager(key, 'Nová Zkouška');
        return document.querySelectorAll('#places-modal .place-row').length;
    }, key);
    expect(kept).toBeGreaterThan(0);
    await expect(page.locator('#places-modal .place-row').filter({ hasText: 'Nová Zkouška' }).first()).toBeVisible();
    await expect(row).toHaveCount(0);
});

test('a tree without a place: said so, no empty dialog stays', async ({ page }) => {
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const id of Object.keys(dm.getData().persons).slice(0, 2)) dm.updatePerson(id as any, { birthPlace: '' } as any);
    });
    expect(await open(page)).toEqual({ window: true, rows: 0 });
    await expect(page.getByText('This tree has no places filled in yet.')).toBeVisible();
    await expect(page.locator('#places-modal')).toHaveCount(0);
});
