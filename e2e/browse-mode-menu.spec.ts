import { test, expect, Page, Browser, Locator } from '@playwright/test';
import { writeFileSync } from 'fs';
import { pathToFileURL } from 'url';
import { openApp, seedTree, seedResearchPromoSeen, seedWhatsNewSeen, seedSetting } from './helpers.js';

/**
 * View mode's menu (1220): what only reads the tree stays within reach — Anniversaries, Lists of people,
 * Sources, the Tree overview, the Statistics, Houses…, the Map, the Fan and the Timeline — in a gift's app at
 * 1440 (⋯) and 390 (More), and in the own app's View mode on a computer (Tree › is hidden there, so the
 * Statistics and Houses… are rows beside the overview). Editing, research and Give a family tree… stay out of
 * a gift. Invented people; their house a numbered one, long ago.
 */

const PEOPLE = {
    jan: { firstName: 'Jan', lastName: 'Novak', gender: 'male' as const, partners: ['eva'], birthDate: '1850-03-01', deathDate: '1910', birthPlace: 'Belokamen', birthAddress: 'čp. 16' },
    eva: { firstName: 'Eva', lastName: 'Novakova', gender: 'female' as const, partners: ['jan'], birthDate: '1855', deathDate: '1920' },
    petr: { firstName: 'Petr', lastName: 'Novak', gender: 'male' as const, parents: ['jan', 'eva'], birthDate: '1880-05-02', deathDate: '1950', birthPlace: 'Belokamen', birthAddress: 'čp. 16' },
};

/** The seeded tree with a source, its gift's app written to a file. */
async function giftFile(page: Page, path: string): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await seedTree(page, PEOPLE, 'Novak family');
    await page.evaluate(() => { window.Strom.DataManager.addSource({ title: 'Parish register Example' } as never); });
    const html = await page.evaluate(async () => (await window.Strom.AppExporter.buildFocusAppBlob(window.Strom.DataManager.getData(), { treeName: 'Novak family' })).text());
    expect(html).toContain('"viewMode":true');
    writeFileSync(path, html);
}

async function openGift(browser: Browser, path: string, size: { width: number; height: number }): Promise<Page> {
    const ctx = await browser.newContext({ viewport: size });
    const gift = await ctx.newPage();
    await seedResearchPromoSeen(gift);
    await seedWhatsNewSeen(gift);
    await seedSetting(gift, 'fileCopyReminders', false);
    await seedSetting(gift, 'onThisDay', false);
    await gift.goto(pathToFileURL(path).href);
    await expect(gift.locator('.person-card').first()).toBeVisible();
    const welcome = gift.locator('#share-welcome-modal');
    if (await welcome.evaluate(el => el.classList.contains('active'))) await welcome.locator('.share-welcome-buttons > button').nth(1).click();
    await expect(gift.locator('body')).toHaveClass(/\bbrowse-file\b/);
    return gift;
}

/** A row of ⋯ opens its window (then closed by Escape). */
async function fromActions(page: Page, rowId: string, windowSel: string): Promise<void> {
    await page.locator('.actions-menu-btn').click();
    await expect(page.locator('#actions-menu-dropdown')).toHaveClass(/active/);
    await page.locator(`#${rowId}`).click();
    await expect(page.locator(windowSel)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator(windowSel)).toBeHidden();
}

/** A row of More opens its window (then closed by Escape). */
async function fromMore(page: Page, row: Locator, windowSel: string): Promise<void> {
    await page.locator('#bb-view-more').click();
    await expect(page.locator('.bottom-sheet-more')).toBeVisible();
    await row.click();
    await expect(page.locator(windowSel)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator(windowSel)).toBeHidden();
}

const WINDOWS: [string, string, string][] = [
    // [⋯ row, More row, window]
    ['actions-ann-row', 'sheet-ann', '#anniversaries-modal'],
    ['actions-lists-row', 'sheet-lists', '#person-lists-modal'],
    ['actions-sources-row', 'sheet-sources', '#sources-modal'],
    ['actions-view-overview-row', 'sheet-overview', '#tree-overview-modal'],
    ['actions-view-stats-row', 'sheet-stats', '#tree-stats-modal'],
    ['actions-view-houses-row', 'sheet-houses', '#houses-modal'],
];

test('1220: a gift at 1440 — ⋯ reaches every window that reads the tree, the toolbar the Map, Fan and Timeline; no Give, Tree › or research', async ({ page, browser }, testInfo) => {
    test.setTimeout(90_000);
    const path = testInfo.outputPath('gift-menu.html');
    await giftFile(page, path);
    const gift = await openGift(browser, path, { width: 1440, height: 900 });

    await gift.locator('.actions-menu-btn').click();
    const dropdown = gift.locator('#actions-menu-dropdown');
    await expect(dropdown).toHaveClass(/active/);
    // Beside the overview, in this order: the overview, the Statistics, Houses….
    const order = await dropdown.evaluate(el => [...el.querySelectorAll<HTMLElement>('#actions-view-overview-row, #actions-view-stats-row, #actions-view-houses-row')]
        .filter(r => r.getClientRects().length > 0).map(r => r.id));
    expect(order).toEqual(['actions-view-overview-row', 'actions-view-stats-row', 'actions-view-houses-row']);
    for (const hidden of ['#actions-tree-wrap', '#research-menu-row']) await expect(gift.locator(hidden)).toBeHidden();
    // For the family ›: the outputs, no gift of the gift.
    await gift.locator('#actions-family-row').click();
    await expect(gift.locator('#actions-book-row')).toBeVisible();
    await expect(gift.locator('#actions-gift-row')).toBeHidden();
    await gift.keyboard.press('Escape');
    await gift.keyboard.press('Escape');

    for (const [row, , win] of WINDOWS) await fromActions(gift, row, win);
    // The houses window reads the gift's house.
    await gift.locator('.actions-menu-btn').click();
    await gift.locator('#actions-view-houses-row').click();
    await expect(gift.locator('#houses-modal')).toContainText('Belokamen');
    await gift.keyboard.press('Escape');

    for (const mode of ['map', 'fan', 'timeline']) {
        await gift.locator(`#view-mode-${mode}`).click();
        await expect(gift.locator('body')).toHaveAttribute('data-view-mode', mode);
    }
    await gift.context().close();
});

test('1220: a gift at 390 — More reaches the same windows beside the overview and the Map, Fan and Timeline tiles', async ({ page, browser }, testInfo) => {
    test.setTimeout(90_000);
    const path = testInfo.outputPath('gift-menu-phone.html');
    await giftFile(page, path);
    const gift = await openGift(browser, path, { width: 390, height: 844 });

    await gift.locator('#bb-view-more').click();
    const more = gift.locator('.bottom-sheet-more');
    await expect(more).toBeVisible();
    // Sources after the lists; the Statistics and Houses… right after the overview.
    const ids = await more.evaluate(el => [...el.querySelectorAll<HTMLElement>('[id^="sheet-"]')].map(r => r.id));
    const at = (id: string): number => ids.indexOf(id);
    expect(at('sheet-sources')).toBe(at('sheet-lists') + 1);
    expect(at('sheet-stats')).toBe(at('sheet-overview') + 1);
    expect(at('sheet-houses')).toBe(at('sheet-stats') + 1);
    await expect(more.locator('#sheet-undo, #sheet-gift, .bottom-sheet-tree-btn, .bottom-sheet-tree-row')).toHaveCount(0);
    await gift.keyboard.press('Escape');
    await expect(more).toBeHidden();

    for (const [, row, win] of WINDOWS) await fromMore(gift, gift.locator(`.bottom-sheet-more #${row}`), win);
    for (const [label, mode] of [['Map', 'map'], ['Fan', 'fan'], ['Timeline', 'timeline']]) {
        await gift.locator('#bb-view-more').click();
        await gift.locator('.bottom-sheet-more .bottom-sheet-pair button').filter({ hasText: new RegExp(`^${label}$`) }).click();
        await expect(gift.locator('body')).toHaveAttribute('data-view-mode', mode);
    }
    await gift.context().close();
});

test('1220: the own app\'s View mode at 1440 — the Statistics and Houses… beside the overview; back in editing they are in Tree › only', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await seedTree(page, PEOPLE, 'Novak family');
    await page.locator('.actions-menu-btn').click();
    await expect(page.locator('#actions-view-stats-row')).toBeHidden();
    await expect(page.locator('#actions-view-houses-row')).toBeHidden();
    await page.locator('#actions-browse-row').click();
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    await fromActions(page, 'actions-view-stats-row', '#tree-stats-modal');
    await fromActions(page, 'actions-view-houses-row', '#houses-modal');
});

test('1221 §3: the own app\'s View mode — "Introduction" under the switch opens the start (never by itself); in editing no row', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await seedTree(page, PEOPLE, 'Novak family');
    await page.locator('.actions-menu-btn').click();
    await expect(page.locator('#actions-intro-row')).toBeHidden();
    await page.locator('#actions-browse-row').click();
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    // View mode alone does not show the start.
    await expect(page.locator('#share-welcome-modal')).not.toHaveClass(/\bactive\b/);
    await page.locator('.actions-menu-btn').click();
    const row = page.locator('#actions-intro-row');
    await expect(row).toHaveText('Introduction');
    // Right under the View mode switch (its divider between).
    const order = await page.locator('#actions-menu-dropdown').evaluate(el => [...el.children]
        .filter(c => (c as HTMLElement).getClientRects().length > 0).map(c => c.id || c.className));
    expect(order.indexOf('actions-intro-row')).toBe(order.indexOf('actions-browse-row') + 2);
    await row.click();
    const modal = page.locator('#share-welcome-modal');
    await expect(modal).toHaveClass(/\bactive\b/);
    await expect(page.locator('#share-welcome-close')).toHaveText('Close');
    await expect(page.locator('#share-welcome-title')).toHaveText('Novak family');
    await expect(page.locator('#share-welcome-edit')).toBeHidden();
    await page.locator('#share-welcome-close').click();
    await expect(modal).not.toHaveClass(/\bactive\b/);
    await expect(page.locator('.actions-menu-btn')).toBeFocused();
    // Back in editing: no row.
    await page.locator('.actions-menu-btn').click();
    await page.locator('#actions-browse-row').click();
    await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    await page.locator('.actions-menu-btn').click();
    await expect(page.locator('#actions-menu-dropdown')).toHaveClass(/active/);
    await expect(page.locator('#actions-intro-row')).toBeHidden();
    await expect(page.locator('#actions-intro-divider')).toBeHidden();
});
