import { test, expect } from '@playwright/test';
import { openApp, seedTree } from './helpers.js';

/** The menu of a table's head cell gives the focus back to its column, drawn anew meanwhile or not. Invented people. */
test('Escape from the head menu: the focus on the column\'s cell of now, after the head was drawn anew', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await seedTree(page, { a: { firstName: 'Orvin', lastName: 'Kvelden' }, b: { firstName: 'Belko', lastName: 'Kvelden', parents: ['a'] } }, 'Kvelden', 'a');
    await page.locator('#view-mode-table').click();
    const cell = page.locator('#table-container .tv-headrow .tv-headcell[data-col="bDate"]');
    await cell.click({ button: 'right' });
    const menu = page.locator('[role="menu"]:has(.tv-menu-item)');
    await expect(menu).toBeVisible();
    // The head row rebuilt (an answer of the research, a change elsewhere).
    await cell.evaluate(c => c.replaceWith(c.cloneNode(true)));
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(cell).toBeFocused();
});
