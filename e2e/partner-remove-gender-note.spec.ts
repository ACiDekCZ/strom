import { test, expect } from '@playwright/test';
import { openApp, seedTree } from './helpers.js';

/**
 * UX review 1210 (O4): removing a partner says what happens to the couple's
 * children; switching male ↔ female of a person with partners says that the
 * relationships change their names too, before anything is saved.
 */
const FAMILY = {
    erik: { firstName: 'Erik', lastName: 'Lindqvar', gender: 'male', partners: ['rosa'] },
    rosa: { firstName: 'Rosa', lastName: 'Marvell', gender: 'female', partners: ['erik'] },
    tom: { firstName: 'Tomas', lastName: 'Lindqvar', gender: 'male', parents: ['erik', 'rosa'] },
    ida: { firstName: 'Ida', lastName: 'Lindqvar', gender: 'female', parents: ['erik', 'rosa'] },
} as const;

test('removing a partner says the couple\'s children stay with both parents', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 640 });
    await openApp(page);
    await seedTree(page, FAMILY as never, 'Lindqvar');
    await page.evaluate(() => window.Strom.UI.showRelationshipsPanel('erik' as never));
    const panel = page.locator('#relationships-modal');
    await expect(panel).toBeVisible();
    await panel.locator('.rel-remove-btn[data-rel-type="partner"][data-rel-id="rosa"]').click();
    // Said in the dialog (a toast stood under it, or over its buttons).
    const note = panel.locator('#relationships-note');
    await expect(note).toHaveText('The couple\'s children (2) stay with both parents.');
    await expect(note).toBeVisible();
    // Seen above the buttons on a phone too, where the list scrolls under them.
    await expect(note).toBeInViewport({ ratio: 1 });
    // They do: each child keeps both parents.
    const parents = await page.evaluate(() => ['tom', 'ida'].map(id => window.Strom.DataManager.getPerson(id as never)?.parentIds.length));
    expect(parents).toEqual([2, 2]);
    // A new opening of the dialog starts without it.
    await page.evaluate(() => window.Strom.UI.cancelRelationshipsPanel());
    await page.evaluate(() => window.Strom.UI.showRelationshipsPanel('erik' as never));
    await expect(panel.locator('#relationships-note')).toBeHidden();
});

test('male ↔ female of a person with partners says the relationships change their names', async ({ page }) => {
    await openApp(page);
    await seedTree(page, FAMILY as never, 'Lindqvar');
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('erik' as never));
    const modal = page.locator('#person-modal');
    await expect(modal).toBeVisible();
    const note = modal.locator('#gender-change-note');
    await expect(note).toBeHidden();
    await modal.locator('#gender-segment [data-gender="female"]').click();
    await expect(note).toBeVisible();
    await expect(note).toHaveText('Erik Lindqvar has a partner: the relationships change their names with the sex too (husband ↔ wife, father ↔ mother).');
    await modal.locator('#gender-segment [data-gender="male"]').click();
    await expect(note).toBeHidden();
    await page.keyboard.press('Escape');

    // A person without a partner: no note.
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('tom' as never));
    await expect(modal).toBeVisible();
    await modal.locator('#gender-segment [data-gender="female"]').click();
    await expect(note).toBeHidden();
});
