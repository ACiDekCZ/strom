import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree, card } from './helpers.js';

/**
 * View mode (spec 153, "Prohlížení"): the app as a viewer — nothing in it
 * changes the tree. One class on the root (body.browse-mode), one guard of
 * the actions, the data layer refusing any edit that got past the UI.
 */

const PEOPLE = {
    jan: { firstName: 'Jan', lastName: 'Novak', gender: 'male' as const, partners: ['eva'], birthDate: '1950-03-01' },
    eva: { firstName: 'Eva', lastName: 'Novakova', gender: 'female' as const, partners: ['jan'] },
    petr: { firstName: 'Petr', lastName: 'Novak', gender: 'male' as const, parents: ['jan', 'eva'] },
};

/** The tree's data as stored, to prove nothing changed. */
async function storedTree(page: Page): Promise<string> {
    return page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData().persons));
}

async function browseOnFromMenu(page: Page): Promise<void> {
    await page.locator('.actions-menu-btn').click();
    const row = page.locator('#actions-browse-row');
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('aria-checked', 'false');
    await row.click();
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
}

test('own app: on from ⋯, the toolbar says so, Edit leaves in one click, the tree remembers it', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await seedTree(page, PEOPLE);
    const before = await storedTree(page);

    await browseOnFromMenu(page);
    await expect(page.locator('.toast').filter({ hasText: 'View mode on' })).toBeVisible();
    // The toolbar: the state and Edit; no undo, no add, no research menu.
    await expect(page.locator('#vw-mode-group')).toBeVisible();
    await expect(page.locator('#vw-state-btn')).toHaveAttribute('aria-label', 'View mode: the tree read-only');
    await expect(page.locator('#vw-edit-btn')).toHaveText('Edit');
    await expect(page.locator('#toolbar-undo-group')).toBeHidden();
    await expect(page.locator('.toolbar-buttons')).toBeHidden();
    await expect(page.locator('#research-menu-wrap')).toBeHidden();

    // The state's bubble names it and offers Edit (no saving here: own app).
    await page.locator('#vw-state-btn').click();
    const bubble = page.locator('#sample-why');
    await expect(bubble).toContainText('View mode');
    await expect(bubble.locator('.vw-why-edit')).toHaveText('Edit');
    await expect(bubble.locator('.vw-why-row:not(.vw-why-intro)')).toHaveCount(0);
    // Under Edit the start again (1221 §3).
    await expect(bubble.locator('.vw-why-intro')).toHaveText('Introduction');
    await page.keyboard.press('Escape');

    // Undo, redo and delete keys change nothing; the notice offers Edit.
    await card(page, 'Petr').focus();
    for (const key of ['Control+z', 'Control+Shift+z', 'Control+y', 'Delete']) await page.keyboard.press(key);
    expect(await storedTree(page)).toBe(before);

    // The data layer refuses an edit that got past the UI.
    const refused = await page.evaluate(() => {
        try {
            window.Strom.DataManager.updatePerson('petr' as never, { firstName: 'X' } as never);
            return false;
        } catch {
            return true;
        }
    });
    expect(refused).toBe(true);
    expect(await storedTree(page)).toBe(before);

    // Kept for the tree: a reload opens it in view mode.
    await page.reload();
    await expect(page.locator('html')).not.toHaveClass(/app-loading/);
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);

    // Edit: one click, no dialog; the toolbar is the editing one again.
    await page.locator('#vw-edit-btn').click();
    await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    await expect(page.locator('.modal.active, .modal-overlay.active')).toHaveCount(0);
    await expect(page.locator('#vw-mode-group')).toBeHidden();
    await expect(page.locator('.toast').filter({ hasText: 'Editing on.' })).toBeVisible();
    expect(await page.evaluate(() => window.Strom.DataManager.isReadOnly())).toBe(false);
});

test('Settings › Tree display: the row for the open tree turns it on and off', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await openApp(page);
    await seedTree(page, PEOPLE, 'Novak family');
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    const row = page.locator('#view-mode-tree-row');
    await expect(row).toBeVisible();
    await expect(row).toContainText('View mode for this tree');
    await expect(row).toContainText('Applies to the tree “Novak family”.');
    const toggle = page.locator('#view-mode-tree-toggle');
    await expect(toggle).not.toBeChecked();
    await row.locator('.settings-name').click();
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    await expect(toggle).toBeChecked();
    await row.locator('.settings-name').click();
    await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
});
