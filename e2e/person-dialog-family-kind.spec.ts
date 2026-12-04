/**
 * The person dialog (spec 166 C27): a locked person reads the kind of a link
 * to a parent or a child as text where an open one has the select. Invented
 * names only (e2e/rods-fixture.ts).
 */

import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers';
import { rodsTree } from './rods-fixture';

async function setup(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await page.evaluate(async (data) => {
        const S = window.Strom;
        await S.DataManager.importAsNewTree(data, 'Brandvold');
        S.UI.updateTreeSwitcher?.();
        S.TreeRenderer.setFocus(data.defaultPersonId);
        await S.TreeRenderer.renderAsync();
    }, rodsTree());
}

test.describe('person dialog: family and the kind of a parent link (spec 166)', () => {
    test('a locked person reads the kind of the link as text, an open one has the select (C27)', async ({ page }) => {
        await setup(page);
        await page.evaluate(() => window.Strom.DataManager.setParentRelType('b16' as never, 'b14' as never, 'adoptive' as never));
        const panel = page.locator('#relationships-modal');
        await page.evaluate(() => window.Strom.UI.showRelationshipsPanel('b16' as never));
        await expect(panel.locator('.parent-rel-type-select')).toHaveCount(2);
        await expect(panel.locator('.parent-rel-type-text')).toHaveCount(0);
        await panel.getByRole('button', { name: 'Cancel' }).click();
        await expect(panel).toBeHidden();

        await page.evaluate(() => window.Strom.DataManager.updatePerson('b16' as never, { isLocked: true } as never));
        await page.evaluate(() => window.Strom.UI.showRelationshipsPanel('b16' as never));
        await expect(panel.locator('.rel-item').first()).toBeVisible();
        await expect(panel.locator('.parent-rel-type-select')).toHaveCount(0);
        // Only the adoptive father says so; a biological link needs no word.
        await expect(panel.locator('.parent-rel-type-text')).toHaveText(['Adoptive']);
    });
});
