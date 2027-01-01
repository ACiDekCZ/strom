import { test, expect, Page } from '@playwright/test';
import { openApp, createFirstPerson } from './helpers.js';

/** A catalog of this many sources: only the rows near the view are on the page (src/ui/long-list.ts). */
const MANY = 1200;

async function openMany(page: Page): Promise<void> {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await page.evaluate(n => {
        const D = window.Strom.DataManager, data = structuredClone(D.getData());
        data.sources = {};
        for (let i = 0; i < n; i++) {
            const id = `s_${i}`;
            data.sources[id] = { id, title: `Register ${String(i).padStart(4, '0')}` } as never;
        }
        D.loadStromData(data);
        window.Strom.UI.showSourcesDialog();
    }, MANY);
    await expect(page.locator('#sources-modal')).toBeVisible();
}

const rows = (page: Page): Promise<number> => page.locator('#sources-list .source-row-open').count();

test('a list of very many sources keeps only the rows near the view on the page', async ({ page }) => {
    await openMany(page);
    await expect(page.locator('#sources-list')).toContainText('Register 0000');
    await expect.poll(() => rows(page)).toBeLessThan(400);

    // The end is where it would be with every row drawn, and its rows are there and open.
    await page.evaluate(() => document.querySelector('#sources-list')!.lastElementChild!.scrollIntoView({ block: 'end' }));
    const last = page.locator('#sources-list .source-row-open', { hasText: `Register ${MANY - 1}` });
    await expect(last).toBeInViewport();
    await expect.poll(() => rows(page)).toBeLessThan(400);
    await last.click();
    await expect(page.locator('.modal.active, .modal-overlay.active').last()).toContainText(`Register ${MANY - 1}`);
});

test('the rows of a long list leave the page with its window and come back with it', async ({ page }) => {
    await openMany(page);
    await expect.poll(() => rows(page)).toBeGreaterThan(40);
    await page.evaluate(() => window.Strom.UI.closeSourcesDialog());
    await expect(page.locator('#sources-modal')).toBeHidden();
    expect(await page.locator('#sources-list *').count()).toBe(0);
    await page.evaluate(() => window.Strom.UI.showSourcesDialog());
    await expect(page.locator('#sources-list')).toContainText('Register 0000');
});

test('the order of a long list is the order of its titles, and a search draws what it finds', async ({ page }) => {
    await openMany(page);
    const titles = await page.locator('#sources-list .source-row-open').allTextContents();
    const numbers = titles.map(t => Number(/Register (\d+)/.exec(t)![1]));
    expect(numbers.slice(0, 50)).toEqual(Array.from({ length: 50 }, (_, i) => i));
    await page.locator('#sources-modal input[type="search"], #sources-modal input[type="text"]').first().fill('Register 1199');
    await expect.poll(() => rows(page)).toBe(1);
});
