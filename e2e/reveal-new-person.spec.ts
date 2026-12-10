import { test, expect, Page, Locator } from '@playwright/test';
import { openApp, createFirstPerson, addRelation, card, cardAction, personModal } from './helpers.js';

/**
 * Spec 178 §12: the result of an addition is seen — the new card shows (the
 * ancestor depth one more for a grandparent beyond it, the view moved to a
 * card out of it) and lights up; "Show" on the undo pill does it again.
 * Enter on a card edits the person, Space opens its menu; the pencil on the
 * search's rows edits; "+ Family" on the card of someone on their own.
 */

/** The card whole inside the tree's container. */
async function wholeInView(page: Page, el: Locator): Promise<boolean> {
    return el.evaluate((node) => {
        const box = document.getElementById('tree-container')!.getBoundingClientRect();
        const r = node.getBoundingClientRect();
        return r.width > 0 && r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom;
    });
}

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page);
    await createFirstPerson(page, 'Vratimil', 'Ostrovid');
});

test('a grandparent added at ancestor depth 1: the depth one more, the new card drawn and lit', async ({ page }) => {
    await addRelation(page, 'Vratimil', 'parent', 'Drahobor', 'Ostrovid');
    await cardAction(page, 'Vratimil', 'focus');
    await page.evaluate(() => window.Strom.TreeRenderer.setFocusDepth(1, window.Strom.TreeRenderer.getFocusDepthDown()));
    await expect(card(page, 'Drahobor')).toBeVisible();

    await addRelation(page, 'Drahobor', 'parent', 'Zbyhněv', 'Ostrovid');
    const grand = card(page, 'Zbyhněv');
    await expect(grand).toBeVisible();
    await expect(grand).toHaveClass(/highlighted/);
    expect(await page.evaluate(() => window.Strom.TreeRenderer.getFocusDepthUp())).toBe(2);
    expect(await wholeInView(page, grand)).toBe(true);
    // The light goes after about two seconds.
    await expect(grand).not.toHaveClass(/highlighted/, { timeout: 5000 });
});

test('a child drawn out of the view: the view moves to it; "Show" on the pill does it again', async ({ page }) => {
    await addRelation(page, 'Vratimil', 'child', 'Ctiradka', 'Ostrovidová', 'female');
    const child = card(page, 'Ctiradka');
    await expect(child).toBeVisible();
    expect(await wholeInView(page, child)).toBe(true);

    // The view far away: "Show" (before "Undo") brings the card back and lights it.
    const pill = page.locator('.undo-toast', { hasText: 'Ctiradka' });
    const show = pill.locator('.undo-toast-show');
    await expect(show).toHaveText('Show');
    expect(await show.evaluate((el) => el.nextElementSibling?.classList.contains('undo-toast-btn'))).toBe(true);
    await page.evaluate(() => window.Strom.ZoomPan.shiftWorld(3000, 0));
    expect(await wholeInView(page, child)).toBe(false);
    await show.click();
    expect(await wholeInView(page, child)).toBe(true);
    await expect(child).toHaveClass(/highlighted/);
    // The pill stays: Undo still at hand.
    await expect(pill.locator('.undo-toast-btn')).toBeVisible();
});

test('Enter on a card edits the person, Space opens the menu', async ({ page }) => {
    // (The tooltip's footer naming both keys: e2e/card-signals.spec.ts.)
    const c = card(page, 'Vratimil');
    await c.focus();
    await page.keyboard.press('Enter');
    const modal = personModal(page);
    await expect(modal).toBeVisible();
    await expect(modal.locator('#input-firstname')).toHaveValue('Vratimil');
    await expect(page.locator('.context-menu')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();

    await c.focus();
    await page.keyboard.press('Space');
    await expect(page.locator('.context-menu [data-action="focus"]')).toBeFocused();
    await page.keyboard.press('Escape');
    await c.focus();
    await page.keyboard.press('Shift+F10');
    await expect(page.locator('.context-menu')).toBeVisible();
});

test('the pencil on a row of the search opens the editor; Shift+Enter does the same', async ({ page }) => {
    await addRelation(page, 'Vratimil', 'parent', 'Drahobor', 'Ostrovid');
    const input = page.locator('#toolbar-search-picker .person-picker-input');
    await input.fill('Drahobor');
    const pencil = page.locator('#toolbar-search-picker .person-picker-pencil');
    await expect(pencil).toHaveCount(1);
    await expect(pencil).toBeVisible();
    await expect(pencil).toHaveAttribute('aria-label', 'Edit Drahobor Ostrovid');
    await expect(pencil).toHaveAttribute('title', 'Edit (Shift+Enter)');
    // No second "Edit ›" on the row.
    await expect(page.locator('#toolbar-search-picker .person-picker-item .person-picker-edit')).toHaveCount(1);
    await pencil.click();
    const modal = personModal(page);
    await expect(modal).toBeVisible();
    await expect(modal.locator('#input-firstname')).toHaveValue('Drahobor');
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();

    await input.fill('Vratimil');
    await expect(page.locator('#toolbar-search-picker .person-picker-pencil')).toHaveCount(1);
    await input.press('Shift+Enter');
    await expect(modal).toBeVisible();
    await expect(modal.locator('#input-firstname')).toHaveValue('Vratimil');
});

test('"+ Family" on the card of someone on their own opens the wizard and goes once a parent is added', async ({ page }) => {
    const tab = card(page, 'Vratimil').locator('.add-family-tab');
    await expect(tab).toBeVisible();
    await expect(tab).toHaveText('+ Family');
    // The card keeps its size: the tab stands on its edge.
    const cardBox = (await card(page, 'Vratimil').boundingBox())!;
    const tabBox = (await tab.boundingBox())!;
    expect(tabBox.y + tabBox.height).toBeGreaterThan(cardBox.y + cardBox.height);
    await tab.click();
    await expect(page.locator('#family-wizard-modal')).toHaveClass(/active/);
    await expect(page.locator('.context-menu')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('#family-wizard-modal')).not.toHaveClass(/active/);

    await addRelation(page, 'Vratimil', 'parent', 'Drahobor', 'Ostrovid');
    await expect(card(page, 'Vratimil').locator('.add-family-tab')).toHaveCount(0);
    await expect(card(page, 'Drahobor').locator('.add-family-tab')).toHaveCount(0);
});
