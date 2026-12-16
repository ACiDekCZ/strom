import { test, expect } from '@playwright/test';
import { openApp, createFirstPerson, waitForPersist, cardAction } from './helpers.js';

/**
 * Keyboard and screen-reader paths after a form error (audit of 16. 12. 2026,
 * points 7 and 8): the field to fix takes the focus after an alert, the
 * dialogs and the gender group have names, and a password error is tied to its
 * field (aria-invalid, aria-describedby), said once and cleared once fixed.
 */

test('after "enter a name" the first name takes the focus; a surname alone then saves', async ({ page }) => {
    await openApp(page);
    await page.locator('#empty-state .empty-state-actions button').first().click();
    const modal = page.locator('#person-modal');
    await expect(modal).toBeVisible();
    await modal.locator('#btn-save').click();

    const alert = page.getByRole('dialog', { name: 'Warning' });
    await expect(alert).toBeVisible();
    // The message is the alert's description (not only text somewhere inside it).
    await expect(alert).toHaveAccessibleDescription('Please enter first name or last name');
    await alert.getByRole('button', { name: 'OK' }).click();
    await expect(alert).toBeHidden();

    // Not back on Save (Enter there raised the same alert again): the first name.
    await expect(modal.locator('#input-firstname')).toBeFocused();

    // The name can be typed at once; a surname alone is enough.
    await page.keyboard.press('Tab');
    await expect(modal.locator('#input-lastname')).toBeFocused();
    await page.keyboard.type('Vasteld');
    await modal.locator('#btn-save').click();
    await expect(modal).toBeHidden();
    await waitForPersist(page, 'Vasteld');
});

test('after "select a person" in Link existing the person search takes the focus', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Quorin', 'Vasteld');
    await waitForPersist(page, 'Quorin');
    await cardAction(page, 'Quorin', 'child');
    const modal = page.locator('#relation-modal');
    await expect(modal).toBeVisible();
    await modal.locator('#toggle-link-mode').click();
    await modal.locator('#rel-submit-btn').click();

    const alert = page.getByRole('dialog', { name: 'Warning' });
    await expect(alert).toBeVisible();
    await alert.getByRole('button', { name: 'OK' }).click();
    await expect(alert).toBeHidden();
    await expect(modal.locator('#existing-person-picker .person-picker-input')).toBeFocused();
});

test('the person dialog names its gender group and its title', async ({ page }) => {
    await openApp(page);
    await page.locator('#empty-state .empty-state-actions button').first().click();
    const modal = page.locator('#person-modal');
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('group', { name: 'Gender' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: /\S/ }).filter({ has: page.locator('#btn-save') })).toBeVisible();
});

test('a password error is tied to its field, focused, said once and cleared once fixed', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Quorin', 'Vasteld');
    await waitForPersist(page, 'Quorin');
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    await page.locator('#encryption-toggle').check();

    const setup = page.getByRole('dialog', { name: 'Set password' });
    await expect(setup).toBeVisible();
    const input = setup.locator('#password-setup-input');
    const confirm = setup.locator('#password-setup-confirm');
    const error = setup.locator('#password-setup-error');

    // Too short, submitted with Enter in the confirmation: the first field is at fault.
    await input.fill('a');
    await input.press('Enter');
    await expect(confirm).toBeFocused();
    await confirm.fill('a');
    await confirm.press('Enter');
    await expect(error).toHaveText('Password must be at least 6 characters');
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(input).toHaveAccessibleDescription('Password must be at least 6 characters');
    await expect(confirm).not.toHaveAttribute('aria-invalid', 'true');
    // Said by the focus moving to the described field, not a second time as an alert.
    await expect(error).not.toHaveAttribute('role', 'alert');

    // Still too short: still marked; long enough: the mark goes.
    await input.press('End');
    await page.keyboard.type('bc');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await page.keyboard.type('defgh');
    await expect(input).not.toHaveAttribute('aria-invalid', 'true');
    await expect(input).not.toHaveAttribute('aria-describedby', /password-setup-error/);

    // A mismatch with the focus already in the confirmation: that field is marked, the line is the alert.
    await confirm.focus();
    await confirm.fill('abcdefgh-other');
    await confirm.press('Enter');
    await expect(error).toHaveText('Passwords do not match');
    await expect(confirm).toBeFocused();
    await expect(confirm).toHaveAttribute('aria-invalid', 'true');
    await expect(confirm).toHaveAccessibleDescription('Passwords do not match');
    await expect(error).toHaveAttribute('role', 'alert');
    await expect(input).not.toHaveAttribute('aria-invalid', 'true');

    // Matching again: the mark goes.
    await confirm.fill('abcdefgh');
    await expect(confirm).not.toHaveAttribute('aria-invalid', 'true');

    // Refused once more, then Cancel: the reopened dialog keeps nothing of it.
    await confirm.fill('abcdefgh-again');
    await confirm.press('Enter');
    await expect(confirm).toHaveAttribute('aria-invalid', 'true');

    // Cancel and reopen: no mark and no alert left from before.
    await setup.getByRole('button', { name: 'Cancel' }).click();
    await expect(setup).toBeHidden();
    await page.locator('#encryption-toggle').check();
    await expect(setup).toBeVisible();
    await expect(input).not.toHaveAttribute('aria-invalid', 'true');
    await expect(confirm).not.toHaveAttribute('aria-invalid', 'true');
    await expect(error).not.toHaveAttribute('role', 'alert');
});

test('the export password marks its field; switching encryption off clears the mark', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => { window.Strom.UI.showExportDialog(); void window.Strom.UI.exportTargetTreeApp(); });
    const d = page.locator('#export-password-modal');
    await expect(d).toHaveClass(/active/);
    await d.locator('#export-encrypt-row').click();
    const input = d.locator('#export-password-input');
    await expect(input).toBeFocused();
    await input.fill('abc');
    await d.locator('#export-password-confirm').fill('abc');
    await d.locator('#export-submit-btn').click();
    await expect(d.locator('#export-password-error')).toHaveText('Password must be at least 6 characters');
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(input).toHaveAccessibleDescription('Password must be at least 6 characters');

    // Encryption off and on again: no mark left.
    await d.locator('#export-encrypt-row').click();
    await expect(input).toBeHidden();
    await d.locator('#export-encrypt-row').click();
    await expect(input).toBeVisible();
    await expect(input).not.toHaveAttribute('aria-invalid', 'true');
});
