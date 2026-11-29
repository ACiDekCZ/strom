import { test, expect } from '@playwright/test';
import { card } from './helpers.js';
import { fakeBridge, openResearch, poll } from './research-bridge.js';

/**
 * View mode (spec 153 K1.3) on a tree tied to its research: the research's
 * actions go at once when it turns on — the toolbar's Send button too, not
 * only after a reload — and nothing goes to the research meanwhile. The
 * messages before the switch (an edit's Undo, the notice's Edit) go at once,
 * so the switch's own message shows at once (prod 3.33.0 findings N1, N7).
 */

test('a linked tree: view mode hides Send at once and sends nothing; the old Undo toast goes', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page, { edit: true });
    const bridge = await fakeBridge(page);
    await poll(page);
    await expect(page.locator('#research-sync-send')).toBeVisible();
    await page.evaluate(() => window.Strom.UI.showUndoToast('Birth place changed'));
    await expect(page.locator('.undo-toast')).toHaveCount(1);

    await page.evaluate(() => window.Strom.UI.toggleBrowse());
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    await expect(page.locator('#research-sync-send')).toHaveCount(0);
    await expect(page.locator('#research-sync-pill')).toBeHidden();
    await expect(page.locator('.undo-toast')).toHaveCount(0);
    await expect(page.locator('.toast:not(.toast-held)').filter({ hasText: 'View mode on' })).toBeVisible();

    // Neither a send by hand that got past the UI nor a poll of the bridge sends.
    await page.evaluate(() => window.Strom.UI.researchSendNow());
    await poll(page);
    expect(bridge.posts).toHaveLength(0);
    await expect(page.locator('#research-sync-send')).toHaveCount(0);

    // Edit again: the button comes back at once.
    await page.evaluate(() => window.Strom.UI.toggleBrowse());
    await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    await expect(page.locator('#research-sync-send')).toBeVisible();
});

test('Edit in the notice: the notice goes at once and "Editing on." shows at once', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    await page.evaluate(() => window.Strom.UI.toggleBrowse());
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    await card(page, 'Jan').focus();
    await page.keyboard.press('Delete');
    const notice = page.locator('.toast:not(.toast-held)').filter({ hasText: 'does not change in view mode' });
    await expect(notice).toBeVisible();
    // Edit (the notice's action) and, the moment it is done, what is on the screen: without the fix
    // "Editing on." waited for the notice's 3 s and the notice stayed.
    const after = await page.evaluate(async () => {
        await window.Strom.UI.leaveBrowse();
        const texts = [...document.querySelectorAll('body > .toast')].map(t => t.textContent ?? '');
        return { notice: texts.some(t => t.includes('does not change in view mode')), editing: texts.some(t => t.includes('Editing on.')) };
    });
    expect(after).toEqual({ notice: false, editing: true });
    await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    await expect(page.locator('.toast:not(.toast-held)').filter({ hasText: 'Editing on.' })).toBeVisible();
});
