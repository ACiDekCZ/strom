/**
 * The pages of people in a large tree: the living are protected in the whole tree first, in parts, with the window
 * open and answering. What it shows then is what a small tree's page shows; a window closed meanwhile ends the work.
 */
import { test, expect, type Page } from '@playwright/test';
import { openApp } from './helpers.js';
import { CHILDREN_OF_THOUSANDS, largeTree } from './large-tree.js';

/** Open the page of the first person: is the window open, is its page drawn already? */
const open = (page: Page) => page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    window.Strom.UI.showPersonPage('p0' as any);
    return { window: !!document.querySelector('.pp-body'), page: !!document.querySelector('.pp-layout') };
});

test.beforeEach(async ({ page }) => {
    await openApp(page);
    await largeTree(page, false, CHILDREN_OF_THOUSANDS);
});

test('the window opens first, its page comes after; the next one is there at once', async ({ page }) => {
    expect(await open(page)).toEqual({ window: true, page: false });
    await expect(page.locator('.pp-layout')).toBeVisible();
    await expect(page.locator('.pp-body')).not.toHaveAttribute('aria-busy', 'true');
    await expect(page.locator('.pp-body .busy-prog')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.pp-layout')).toBeHidden();
    expect(await open(page)).toEqual({ window: true, page: true });
});

test('closed while the tree is read: nothing opens afterwards', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    expect(await open(page)).toEqual({ window: true, page: false });
    await page.keyboard.press('Escape');
    await expect(page.locator('.pp-body')).toBeHidden();
    await page.evaluate(() => new Promise(r => setTimeout(r, 1500)));
    await expect(page.locator('.pp-layout')).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('the detail to read is there at once with the name, its header follows', async ({ page }) => {
    const shown = await page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        window.Strom.UI.showPersonReadDetail('p0' as any, null);
        const head = document.querySelector('.vw-detail .vw-pp');
        return { waits: head?.getAttribute('aria-busy'), name: head?.querySelector('.pp-name')?.textContent?.trim() };
    });
    expect(shown.waits).toBe('true');
    expect(shown.name).toBeTruthy();
    await expect(page.locator('.vw-detail .vw-pp:not([aria-busy])')).toBeVisible();
    await expect(page.locator('.vw-detail')).toHaveCount(1);
    await expect(page.locator('.vw-detail .pp-name')).toHaveText(new RegExp(shown.name!));
    await page.keyboard.press('Escape');
    await expect(page.locator('.vw-detail')).toHaveCount(0);
});

test('the export dialog under protection: the estimate is of the protected tree, never the old number', async ({ page }) => {
    await page.evaluate(() => void window.Strom.UI.showExportPasswordDialog(() => undefined, false, { format: 'json', content: true }));
    await expect(page.locator('#export-password-modal')).toHaveClass(/active/);
    const size = page.locator('#export-content-size');
    await expect(size).not.toHaveText('');
    // The protection chosen: no number of the unprotected tree stays, the protected one comes.
    const now = await page.evaluate(() => {
        document.querySelector<HTMLInputElement>('input[name="export-privacy"][value="omit"]')!.click();
        return document.getElementById('export-content-size')!.textContent;
    });
    expect(now).toBe('');
    await expect(size).not.toHaveText('');
});
