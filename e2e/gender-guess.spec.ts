import { test, expect, Page } from '@playwright/test';
import { openApp, createFirstPerson, cardAction, personModal, card, pickGender, seedSetting } from './helpers.js';

/**
 * Spec 178 §2 (K1.3, K12.1): the sex of a person entered by hand is a
 * Male | Female | Unknown segment everywhere, preset from the given name
 * where the name says one, never over a choice of the user's own or the sex
 * the relation gives. Invented data only.
 */

async function openAddChild(page: Page, from: string) {
    await cardAction(page, from, 'child');
    const rel = page.locator('#relation-modal');
    await expect(rel).toBeVisible();
    return rel;
}

const active = (scope: ReturnType<Page['locator']>, id: string) => scope.locator(`#${id} .segment-btn.active`);

test('Add child: the sex follows the given name until the user picks one; the note says where it came from', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await createFirstPerson(page, 'Tomas', 'Ostrovid');
    const rel = await openAddChild(page, 'Tomas');

    // The segment replaces the select: Unknown to start, no note.
    await expect(rel.locator('#rel-gender-segment .segment-btn')).toHaveText(['Male', 'Female', 'Unknown']);
    await expect(active(rel, 'rel-gender-segment')).toHaveAttribute('data-gender', 'unknown');
    await expect(rel.locator('#rel-gender-note')).toBeHidden();

    await rel.locator('#rel-firstname').fill('Anezka');
    await expect(active(rel, 'rel-gender-segment')).toHaveAttribute('data-gender', 'female');
    await expect(rel.locator('#rel-gender')).toHaveValue('female');
    await expect(rel.locator('#rel-gender-note')).toHaveText('guessed from the given name');

    // A name of either sex: Unknown, and the note says it cannot tell.
    await rel.locator('#rel-firstname').fill('Alex');
    await expect(active(rel, 'rel-gender-segment')).toHaveAttribute('data-gender', 'unknown');
    await expect(rel.locator('#rel-gender-note')).toHaveText("can't tell from the given name");

    // The user's own choice: the note goes and a new name changes nothing.
    await pickGender(rel, 'male');
    await expect(rel.locator('#rel-gender-note')).toBeHidden();
    await rel.locator('#rel-firstname').fill('Marie');
    await rel.locator('#rel-lastname').click();
    await expect(active(rel, 'rel-gender-segment')).toHaveAttribute('data-gender', 'male');
    await expect(rel.locator('#rel-gender-note')).toBeHidden();
    await page.keyboard.press('Escape');
});

test('Add child saved right after the name is typed: the guessed sex is saved', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await createFirstPerson(page, 'Tomas', 'Ostrovid');
    const rel = await openAddChild(page, 'Tomas');
    await rel.locator('#rel-firstname').fill('Josef');
    await page.keyboard.press('Enter');   // to the surname at once, no wait for the end of typing
    await rel.locator('#rel-submit-btn').click();
    await expect(rel).toBeHidden();
    await expect(card(page, 'Josef')).toBeVisible();
    const gender = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons)
        .find((p: { firstName: string }) => p.firstName === 'Josef')?.gender);
    expect(gender).toBe('male');
});

test('Add father: the sex the relation gives is never guessed over', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await createFirstPerson(page, 'Tomas', 'Ostrovid');
    await cardAction(page, 'Tomas', 'parent');
    const rel = page.locator('#relation-modal');
    await expect(rel).toBeVisible();
    await expect(active(rel, 'rel-gender-segment')).toHaveAttribute('data-gender', 'male');
    await rel.locator('#rel-firstname').fill('Marie');
    await rel.locator('#rel-lastname').click();
    await expect(active(rel, 'rel-gender-segment')).toHaveAttribute('data-gender', 'male');
    await expect(rel.locator('#rel-gender-note')).toBeHidden();
    await page.keyboard.press('Escape');
});

test('Editor of a new person: the first person of a tree says what the sex is for; the name guesses; a saved person is never guessed', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    const addFirst = page.locator('#empty-state .empty-state-actions button').first();
    if (await addFirst.isVisible().catch(() => false)) await addFirst.click();
    else await page.getByRole('button', { name: 'Add person' }).first().click();
    const modal = personModal(page);
    await expect(modal).toBeVisible();
    const hint = modal.locator('#pm-first-gender-hint');
    await expect(hint).toHaveText('The sex helps suggest a partner and a married surname.');
    await expect(hint).toBeVisible();

    await modal.locator('#input-firstname').fill('Kim');
    await expect(modal.locator('#gender-guess-note')).toHaveText("can't tell from the given name");
    await expect(hint).toBeVisible();
    await modal.locator('#input-firstname').fill('Josef');
    await expect(active(modal, 'gender-segment')).toHaveAttribute('data-gender', 'male');
    await expect(modal.locator('#gender-guess-note')).toHaveText('guessed from the given name');
    await expect(hint).toBeHidden();
    await modal.locator('#input-lastname').fill('Ostrovid');
    await modal.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(modal).toBeHidden();

    // A saved person: renaming guesses nothing.
    await card(page, 'Josef').click();
    await page.locator('.context-menu [data-action="edit"], .bottom-sheet-person [data-action="edit"]').filter({ visible: true }).click();
    await expect(modal).toBeVisible();
    await expect(hint).toBeHidden();
    await modal.locator('#input-firstname').fill('Marie');
    await modal.locator('#input-lastname').click();
    await expect(active(modal, 'gender-segment')).toHaveAttribute('data-gender', 'male');
    await expect(modal.locator('#gender-guess-note')).toBeHidden();
});

test('Czech: the note and the segment in Czech', async ({ page }) => {
    await seedSetting(page, 'language', 'cs');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    const addFirst = page.locator('#empty-state .empty-state-actions button').first();
    await addFirst.click();
    const modal = personModal(page);
    await expect(modal).toBeVisible();
    await expect(modal.locator('#pm-first-gender-hint')).toHaveText('Pohlaví pomůže doplnit partnera a příjmení po sňatku.');
    await modal.locator('#input-firstname').fill('Anežka');
    await expect(modal.locator('#gender-guess-note')).toHaveText('odhadnuto podle jména');
    await expect(active(modal, 'gender-segment')).toHaveAttribute('data-gender', 'female');
});
