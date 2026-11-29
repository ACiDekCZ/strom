import { test, expect, type Page } from '@playwright/test';
import { fakeBridge, openResearch, openResearchMenu, poll, researchGed } from './research-bridge.js';

/**
 * A research that does not keep an order of marriages set by hand (1.37: no
 * `person.marriageOrder` in its features): the order stays in the app, it is
 * no change to send ("Send" lit for good, a send taking 0 changes: the
 * cross-version N2 of 3.33.0), and the research menu says it stays in the app
 * only, as of titles (prod 3.33.0 N3). Invented names.
 */

/** The research's tree with Josef married twice (Anna, then Marie). */
function twiceMarried(): string {
    return researchGed(undefined, [
        '0 @P0004@ INDI', '1 NAME Marie /Testáková/', '1 SEX F', '1 REFN P0004', '2 TYPE strom-research', '1 FAMS @F0002@',
        '0 @F0002@ FAM', '1 HUSB @P0001@', '1 WIFE @P0004@', '1 MARR', '2 DATE 1931',
    ]).replace('1 FAMS @F0001@', '1 FAMS @F0001@\n1 FAMS @F0002@');
}

/** Josef's marriages in the reverse order, set by hand. */
async function reverseJosef(page: Page): Promise<void> {
    const done = await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const josef = Object.values(dm.getData().persons).find((p: any) => p.firstName === 'Josef') as any;
        return dm.setMarriageOrder(josef.id, [...josef.partnerships].reverse());
    });
    expect(done).toBe(true);
}

test.describe('a research without an order of marriages set by hand', () => {
    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-11-29T10:42:00'));
    });

    test('the order is nothing to send, and it is said to stay in the app only', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openResearch(page, { ged: twiceMarried() });
        const bridge = await fakeBridge(page, { strom: '1.37.0', features: ['family.alone', 'person.titles', 'person.marriedSurname'] });
        await poll(page);
        await reverseJosef(page);
        await poll(page);
        // In step: no Send in the toolbar, nothing posted.
        await expect(page.locator('#research-sync-send')).toHaveCount(0);
        expect(bridge.posts).toHaveLength(0);
        await openResearchMenu(page);
        const older = page.locator('#research-older-block');
        await expect(older.locator('.research-sync-sub')).toHaveText("it doesn't keep the order of marriages set by hand: it stays in the app only");
        await expect(older.locator('.research-sync-status')).toHaveAttribute('title', "The research has an older version (1.37.0) that doesn't keep the order of marriages set by hand. Until the research is updated, it stays in the app only.");
        // The order stays here.
        const manual = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons).some((p: any) => p.marriageOrderManual === true));
        expect(manual).toBe(true);
    });

    test('a research that keeps the order: it is a change to send, nothing said', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openResearch(page, { ged: twiceMarried() });
        await fakeBridge(page, { strom: '1.38.0', features: ['family.alone', 'person.titles', 'person.marriedSurname', 'person.marriageOrder', 'house'] });
        await poll(page);
        await reverseJosef(page);
        await poll(page);
        await expect(page.locator('#research-sync-send')).toBeVisible();
        await openResearchMenu(page);
        await expect(page.locator('#research-older-block')).toHaveCount(0);
    });
});
