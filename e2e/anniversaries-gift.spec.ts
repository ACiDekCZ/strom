import { test, expect, Page, Browser } from '@playwright/test';
import { writeFileSync } from 'fs';
import { pathToFileURL } from 'url';
import { openApp, seedTree, seedResearchPromoSeen, seedSetting, seedWhatsNewSeen } from './helpers.js';

/**
 * Anniversaries in a gift's app (1224): the "on this day" card once a day, only after the recipient's start is closed;
 * the count and the dot of the ⋯ menu; the yearly death anniversaries as the author had them, until the reader chooses.
 */

const NOW = new Date('2026-12-10T10:00:00Z');
const PEOPLE = {
    jan: { firstName: 'Jan', lastName: 'Novak', gender: 'male' as const, partners: ['eva'], birthDate: '1850-12-10', deathDate: '1913-12-12' },
    eva: { firstName: 'Eva', lastName: 'Novakova', gender: 'female' as const, partners: ['jan'] },
    petr: { firstName: 'Petr', lastName: 'Novak', gender: 'male' as const, parents: ['jan', 'eva'] },
};

async function gift(page: Page, path: string, deaths: boolean): Promise<void> {
    await openApp(page);
    await seedTree(page, PEOPLE, 'Novak family');
    const html = await page.evaluate(async (on) => {
        window.Strom.SettingsManager.setDeathAnniversaries(on);
        const blob = await window.Strom.AppExporter.buildFocusAppBlob(window.Strom.DataManager.getData(), {
            treeName: 'Novak family', senderName: 'Jana Example', senderMessage: 'For the family album.',
        });
        return blob.text();
    }, deaths);
    writeFileSync(path, html);
}

async function openGift(browser: Browser, path: string, size = { width: 1280, height: 800 }): Promise<Page> {
    const ctx = await browser.newContext({ viewport: size });
    const page = await ctx.newPage();
    await page.clock.setFixedTime(NOW);
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await seedSetting(page, 'fileCopyReminders', false);
    await page.goto(pathToFileURL(path).href);
    await expect(page.locator('.person-card').first()).toBeVisible();
    return page;
}

test('"on this day" waits for the recipient\'s start to close, then shows once a day', async ({ page, browser }, testInfo) => {
    const path = testInfo.outputPath('gift.html');
    await gift(page, path, false);
    const g = await openGift(browser, path);
    const start = g.locator('#share-welcome-modal');
    const otd = g.locator('#otd-card');
    await expect(start).toHaveClass(/\bactive\b/);
    // Longer than the card's own wait: still not active under the start.
    await g.waitForTimeout(1600);
    await expect(otd).not.toHaveClass(/\bactive\b/);
    await start.locator('#share-welcome-close').click();
    await expect(otd).toBeVisible();
    await expect(otd.locator('#otd-text')).toContainText('Jan');
    await otd.locator('.otd-close').click();

    // The same day again: no start, no card.
    await g.reload();
    await expect(g.locator('.person-card').first()).toBeVisible();
    await expect(g.locator('body')).toHaveClass(/\bbrowse-file\b/);
    await g.waitForTimeout(1600);
    await expect(otd).toBeHidden();
    await g.context().close();
});

test('⋯ › Anniversaries has its count and dot; deaths as the author had them until the reader chooses', async ({ page, browser }, testInfo) => {
    const path = testInfo.outputPath('gift-deaths.html');
    await gift(page, path, true);
    const g = await openGift(browser, path);
    await g.locator('#share-welcome-close').click();
    await expect(g.locator('#actions-menu-dot')).toBeVisible();
    await g.locator('.actions-menu-btn').click();
    // Jan's death two days ahead, no round year (113): only with the yearly deaths on.
    await expect(g.locator('#actions-ann-row')).toContainText('1');
    await g.locator('#actions-ann-row').click();
    const modal = g.locator('#anniversaries-modal');
    await expect(modal.locator('.anniversary-row')).toHaveCount(1);
    await expect(modal.locator('.anniversary-row')).toContainText('Jan');
    await modal.locator('[data-dismiss]').click();
    await expect(g.locator('#actions-menu-dot')).toBeHidden();

    // Settings show the author's choice; switched off here, it stays off at the next opening.
    await g.evaluate(() => window.Strom.UI.showSettingsDialog());
    const toggle = g.locator('#death-anniversaries-toggle');
    await expect(toggle).toBeChecked();
    await toggle.evaluate((el: HTMLInputElement) => el.click());
    expect(await g.evaluate(() => window.Strom.UI.anniversaryBadgeCount())).toBe(0);
    await g.reload();
    await expect(g.locator('.person-card').first()).toBeVisible();
    await expect.poll(() => g.evaluate(() => window.Strom.DataManager.showsDeathAnniversaries())).toBe(false);
    await g.context().close();
});
