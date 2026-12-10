import { test, expect, Page } from '@playwright/test';
import { openApp, createFirstPerson, card, cardAction, seedTree } from './helpers.js';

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

test('Enter goes through date and place and adds from the last field; phone keyboard hints on names and places', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await cardAction(page, 'Jan', 'child');
    const modal = page.locator('#relation-modal');
    await expect(modal).toBeVisible();

    for (const id of ['#rel-firstname', '#rel-lastname', '#rel-birthplace', '#rel-deathplace']) {
        await expect(modal.locator(id)).toHaveAttribute('autocapitalize', 'words');
    }
    await expect(modal.locator('#rel-firstname')).toHaveAttribute('enterkeyhint', 'next');

    await modal.locator('#rel-firstname').fill('Petr');
    await page.keyboard.press('Enter');
    await expect(modal.locator('#rel-lastname')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(modal.locator('#rel-gender')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(modal.locator('#rel-birthdate')).toBeFocused();
    await page.keyboard.type('1910');
    await page.keyboard.press('Enter');
    await expect(modal.locator('#rel-birthplace')).toBeFocused();
    // "More information" collapsed: the birth place is the last field and says so.
    await expect(modal.locator('#rel-birthplace')).toHaveAttribute('enterkeyhint', 'done');

    // Expanded, the death date and place follow; the death place adds.
    await modal.locator('#rel-expand-btn').click();
    await modal.locator('#rel-birthplace').focus();
    await expect(modal.locator('#rel-birthplace')).toHaveAttribute('enterkeyhint', 'next');
    await page.keyboard.type('Lhota');
    await page.keyboard.press('Enter');
    await expect(modal.locator('#rel-deathdate')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(modal.locator('#rel-deathplace')).toBeFocused();
    await expect(modal.locator('#rel-deathplace')).toHaveAttribute('enterkeyhint', 'done');
    await page.keyboard.press('Enter');
    await expect(modal).toBeHidden();
    const petr = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons)
        .find((p: { firstName: string }) => p.firstName === 'Petr') as { birthDate?: string; birthPlace?: string } | undefined);
    expect(petr?.birthDate).toBe('1910');
    expect(petr?.birthPlace).toBe('Lhota');

    // The person dialog's names and places, the family wizard's names.
    for (const id of ['#input-firstname', '#input-lastname', '#input-birthplace', '#input-deathplace']) {
        await expect(page.locator(id)).toHaveAttribute('autocapitalize', 'words');
    }
    await cardAction(page, 'Jan', 'add-family');
    const wizard = page.locator('#family-wizard-modal');
    await expect(wizard).toBeVisible();
    const father = wizard.locator('.wiz-row[data-kind="father"]');
    await expect(father.locator('.wiz-first')).toHaveAttribute('autocapitalize', 'words');
    await expect(father.locator('.wiz-last')).toHaveAttribute('autocapitalize', 'words');
    await father.locator('.wiz-first').fill('Karel');
    await page.keyboard.press('Enter');
    await expect(father.locator('.wiz-last')).toBeFocused();
    await expect(father.locator('.wiz-last')).toHaveAttribute('enterkeyhint', 'next');
});

test('Link existing person searches for the typed name; a child of the couple typed again is said', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await seedTree(page, {
        erik: { firstName: 'Erik', lastName: 'Berg', gender: 'male', partners: ['sofia'] },
        sofia: { firstName: 'Sofia', lastName: 'Lund', gender: 'female', partners: ['erik'] },
        clara: { firstName: 'Clara', lastName: 'Berg', gender: 'female', birthDate: '1911', parents: ['erik', 'sofia'] },
        oskar: { firstName: 'Oskar', lastName: 'Berg', gender: 'male', birthDate: '1913' },
    }, 'Berg');
    await cardAction(page, 'Erik', 'child');
    const modal = page.locator('#relation-modal');
    await expect(modal).toBeVisible();

    // Clara is a child of Erik and Sofia (the other parent chosen): said, not offered.
    await modal.locator('#rel-firstname').fill('Clara');
    await modal.locator('#rel-lastname').fill('Berg');
    const panel = page.locator('#duplicate-suggest-relation');
    await expect(panel).toContainText('Clara Berg (*1911) is already a child of this couple.');
    await expect(panel.getByRole('button', { name: 'Use existing' })).toHaveCount(0);

    // Link existing person: the typed name is in the search, focused, its matches listed.
    await modal.locator('#rel-firstname').fill('Oskar');
    await modal.locator('#toggle-link-mode').click();
    const search = modal.locator('#existing-person-picker .person-picker-input');
    await expect(search).toHaveValue('Oskar Berg');
    await expect(search).toBeFocused();
    await expect(page.locator('.person-picker-dropdown.active')).toContainText('Oskar');
});
