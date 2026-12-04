/**
 * The person dialog (spec 166 C27, C30): ⋯ offers "Family" as the card's menu
 * and the person page do (the person's family, circle 1, selected in the view
 * under the dialog); a locked person reads the kind of a link to a parent or
 * a child as text where an open one has the select. Invented names only
 * (e2e/rods-fixture.ts).
 */

import { test, expect, Page, Locator } from '@playwright/test';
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

async function openCard(page: Page, id: string): Promise<Locator> {
    await page.evaluate((pid) => window.Strom.UI.showEditPersonModal(pid as never), id);
    await expect(page.locator('#person-modal')).toHaveClass(/active/);
    return page.locator('#person-modal');
}

const selectionRef = (page: Page) => page.evaluate(() => {
    const S = window.Strom;
    return (S.SettingsManager.getSelectionForTree(S.DataManager.getCurrentTreeId()) as { ref: Record<string, unknown> } | null)?.ref ?? null;
});

test.describe('person dialog: family and the kind of a parent link (spec 166)', () => {
    test('⋯ Family selects the person\'s family in the view, as the card\'s menu does (C30)', async ({ page }) => {
        await setup(page);
        const modal = await openCard(page, 'b16');
        await modal.locator('#pm-rod .pm-rod-more-btn').click();
        const menu = modal.locator('#pm-rod .pm-rod-menu');
        const fam = menu.locator('[data-rod-act="person-family"]');
        await expect(fam).toBeVisible();
        await expect(fam).toHaveAccessibleName('Family');
        // Mikael, his parents and his brother.
        await expect(fam.locator('.pm-rod-item-n')).toHaveText('4');
        await expect(menu.getByRole('menuitem').nth(1)).toHaveAttribute('data-rod-act', 'person-family');
        await fam.click();
        await expect(page.locator('#person-modal')).not.toHaveClass(/active/);
        await expect.poll(() => selectionRef(page)).toMatchObject({ kind: 'family', personId: 'b16' });
        await expect(page.locator('.person-card[data-id="b15"]')).toHaveClass(/evidence-hit/);
    });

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
