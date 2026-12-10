import { test, expect, Page } from '@playwright/test';
import { openApp, createFirstPerson, card, cardAction } from './helpers.js';

/**
 * The Add parent / partner / child / sibling dialog (1210): what was typed is
 * not thrown away by ×, Cancel or Escape without the Unsaved changes question.
 */

function realPersonCount(page: Page): Promise<number> {
    return page.evaluate(() =>
        Object.values(window.Strom.DataManager.getData().persons)
            .filter((p: { isPlaceholder?: boolean }) => !p.isPlaceholder).length
    );
}

test('×, Cancel and Escape ask before discarding a typed relative; an empty form just closes', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    const modal = page.locator('#relation-modal');
    const confirm = page.locator('#confirmation-modal');

    // Nothing typed: × closes at once.
    await cardAction(page, 'Jan', 'child');
    await expect(modal).toBeVisible();
    await modal.locator('.close-btn').click();
    await expect(modal).toBeHidden();
    await expect(confirm).toBeHidden();

    // A name and a year typed: × asks; Stay keeps the form as it was.
    await cardAction(page, 'Jan', 'child');
    await modal.locator('#rel-firstname').fill('Petr');
    await modal.locator('#rel-birthdate').fill('1910');
    await modal.locator('.close-btn').click();
    await expect(confirm).toBeVisible();
    await expect(confirm.locator('#confirm-title')).toHaveText('Unsaved changes');
    await expect(confirm.locator('#confirm-buttons button')).toHaveText(['Stay', 'Discard changes', 'Add']);
    await confirm.getByRole('button', { name: 'Stay' }).click();
    await expect(confirm).toBeHidden();
    await expect(modal).toBeVisible();
    await expect(modal.locator('#rel-firstname')).toHaveValue('Petr');

    // Escape asks too; Escape on the question = stay.
    await modal.locator('#rel-birthdate').focus();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(modal).toBeVisible();
    await expect(modal.locator('#rel-birthdate')).toHaveValue('1910');

    // Cancel asks; Discard changes closes without a new person.
    await modal.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Discard changes' }).click();
    await expect(confirm).toBeHidden();
    await expect(modal).toBeHidden();
    expect(await realPersonCount(page)).toBe(1);

    // Add on the question adds the relative as typed.
    await cardAction(page, 'Jan', 'child');
    await expect(modal.locator('#rel-firstname')).toHaveValue('');
    await modal.locator('#rel-firstname').fill('Pavel');
    await page.keyboard.press('Escape');
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Add' }).click();
    await expect(modal).toBeHidden();
    await expect(card(page, 'Pavel')).toBeVisible();
    expect(await realPersonCount(page)).toBe(2);
});

test('birth and death place of a new relative offer the places of the tree', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthPlace: 'Vymyslice' });
    await cardAction(page, 'Jan', 'child');
    const modal = page.locator('#relation-modal');
    await expect(modal).toBeVisible();
    for (const id of ['#rel-birthplace', '#rel-deathplace']) {
        // The input's own list: the tree's places (the same datalist as the person dialog's).
        await expect.poll(() => modal.locator(id).evaluate((el: HTMLInputElement) =>
            [...(el.list?.options ?? [])].map(o => o.value))).toContain('Vymyslice');
    }
});
