import { test, expect, Page } from '@playwright/test';
import { openApp, cardAction, pickGender, seedTree, seedSetting } from './helpers.js';

/**
 * Spec 178 §1 (K1.1, K1.2): Add parent / partner / child / sibling fills in
 * the surname and the birth place the family gives, says under the field
 * where each came from, and never fills in over the user's own. Invented
 * families only.
 */

async function seedOstrovid(page: Page, language?: string): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    if (language) await seedSetting(page, 'language', language);
    await openApp(page);
    await seedTree(page, {
        anezka: { firstName: 'Anežka', lastName: 'Ostrovidová', gender: 'female', partners: ['tomas', 'halvard'] },
        tomas: { firstName: 'Tomáš', lastName: 'Ostrovid', gender: 'male', partners: ['anezka'] },
        halvard: { firstName: 'Halvard', lastName: 'Berg', gender: 'male', partners: ['anezka'] },
        josef: {
            firstName: 'Josef', lastName: 'Ostrovid', gender: 'male', parents: ['tomas', 'anezka'],
            birthDate: '1880', birthPlace: 'Hostivínov nad Ostrovem',
        },
    }, 'Ostrovid', 'anezka');
}

async function openAdd(page: Page, from: string, action: string) {
    await cardAction(page, from, action);
    const rel = page.locator('#relation-modal');
    await expect(rel).toBeVisible();
    return rel;
}

test('Add child: surname and birth place from the family, the note says from where, another other parent recomputes', async ({ page }) => {
    await seedOstrovid(page);
    const rel = await openAdd(page, 'Anežka', 'child');
    const last = rel.locator('#rel-lastname');
    const lastFrom = rel.locator('#rel-lastname-from');
    const place = rel.locator('#rel-birthplace');
    const placeFrom = rel.locator('#rel-birthplace-from');

    // The father chosen: Tomáš, whose son Josef was born in Vrbnice.
    await rel.locator('#rel-other-parent-select').selectOption('tomas');
    await expect(last).toHaveValue('Ostrovid');
    await expect(lastFrom).toHaveText(/from the father/);
    await expect(place).toHaveValue('Hostivínov nad Ostrovem');
    await expect(placeFrom).toHaveText(/from the sibling \(Josef\)/);

    // A daughter: the feminine form, and the note says so.
    await rel.locator('#rel-firstname').fill('Marie');
    await expect(last).toHaveValue('Ostrovidová');
    await expect(lastFrom).toHaveText(/from the father, feminine form/);
    await pickGender(rel, 'male');
    await expect(last).toHaveValue('Ostrovid');

    // Another father: his surname, no sibling of that couple, no place.
    await rel.locator('#rel-other-parent-select').selectOption('halvard');
    await expect(last).toHaveValue('Berg');
    await expect(place).toHaveValue('');
    await expect(placeFrom).toBeHidden();

    // A new unknown other parent: the mother's surname, the son's form.
    await rel.locator('#rel-other-parent-select').selectOption('__new_placeholder__');
    await expect(last).toHaveValue('Ostrovid');
    await expect(lastFrom).toHaveText(/from the mother/);
    await expect(place).toHaveValue('Hostivínov nad Ostrovem');

    // Only the dialog's own suggestions and a typed name: Escape asks; without the name it just closes.
    await rel.locator('#rel-firstname').fill('');
    await page.keyboard.press('Escape');
    await expect(rel).toBeHidden();
    await expect(page.locator('#confirmation-modal')).toBeHidden();
});

test('× empties a suggestion for good, a surname typed over stays the user\'s own', async ({ page }) => {
    await seedOstrovid(page);
    const rel = await openAdd(page, 'Anežka', 'child');
    await rel.locator('#rel-other-parent-select').selectOption('tomas');
    const last = rel.locator('#rel-lastname');
    const place = rel.locator('#rel-birthplace');

    // × beside the place: empty, the note goes, the field gets the focus.
    await rel.locator('#rel-birthplace-from .rel-from-clear').click();
    await expect(place).toHaveValue('');
    await expect(place).toBeFocused();
    await expect(rel.locator('#rel-birthplace-from')).toBeHidden();

    // Typed over: the note goes; another sex or other parent changes nothing.
    await last.fill('Ostrovid-Berg');
    await expect(rel.locator('#rel-lastname-from')).toBeHidden();
    await pickGender(rel, 'female');
    await rel.locator('#rel-other-parent-select').selectOption('__new_placeholder__');
    await expect(last).toHaveValue('Ostrovid-Berg');
    await expect(place).toHaveValue('');

    // What the user typed counts: Escape asks.
    await page.keyboard.press('Escape');
    await expect(page.locator('#confirmation-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(rel).toBeVisible();

    // Saved as shown.
    await rel.locator('#rel-firstname').fill('Marie');
    await rel.locator('#rel-submit-btn').click();
    await expect(rel).toBeHidden();
    const marie = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons)
        .find((p: { firstName: string }) => p.firstName === 'Marie') as { lastName: string; birthPlace?: string });
    expect(marie.lastName).toBe('Ostrovid-Berg');
    expect(marie.birthPlace ?? '').toBe('');
});

test('Add father: the child\'s surname; Add mother and partner: empty, asking for the surname at birth', async ({ page }) => {
    await seedOstrovid(page);
    let rel = await openAdd(page, 'Halvard', 'parent');
    const last = rel.locator('#rel-lastname');
    await pickGender(rel, 'male');
    await expect(last).toHaveValue('Berg');
    await expect(rel.locator('#rel-lastname-from')).toHaveText(/from the child/);
    await pickGender(rel, 'female');
    await expect(last).toHaveValue('');
    await expect(last).toHaveAttribute('placeholder', 'Surname at birth');
    await expect(rel.locator('#rel-lastname-from')).toBeHidden();
    await expect(rel.locator('#rel-birthplace')).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(rel).toBeHidden();

    rel = await openAdd(page, 'Josef', 'partner');
    await expect(rel.locator('#rel-lastname')).toHaveValue('');
    await expect(rel.locator('#rel-lastname')).toHaveAttribute('placeholder', 'Surname at birth');
    // Link existing person is a text link in the footer.
    await expect(rel.locator('#toggle-link-mode')).toHaveClass(/link-button/);
    await page.keyboard.press('Escape');
});

test('Add sibling: the anchor\'s surname, in Czech with the Czech notes', async ({ page }) => {
    await seedOstrovid(page, 'cs');
    const rel = await openAdd(page, 'Josef', 'sibling');
    await rel.locator('#rel-firstname').fill('Marie');
    await expect(rel.locator('#rel-lastname')).toHaveValue('Ostrovidová');
    await expect(rel.locator('#rel-lastname-from')).toHaveText(/podle sourozence, ženský tvar/);
    await expect(rel.locator('#rel-birthplace')).toHaveValue('Hostivínov nad Ostrovem');
    await expect(rel.locator('#rel-birthplace-from')).toHaveText(/podle sourozence \(Josef\)/);
    await expect(rel.locator('#toggle-link-mode')).toContainText('Propojit existující osobu');
});

test('a surname typed right after the given name replaces the suggestion, even when the guessed sex refills it on the way', async ({ page }) => {
    await seedOstrovid(page);
    const rel = await openAdd(page, 'Anežka', 'child');
    await rel.locator('#rel-other-parent-select').selectOption('tomas');
    await expect(rel.locator('#rel-lastname')).toHaveValue('Ostrovid');
    // The given name's change (a daughter: Ostrovidová) lands while the surname is being filled in.
    await rel.locator('#rel-firstname').fill('Marie');
    await rel.locator('#rel-lastname').fill('Vrbová');
    await expect(rel.locator('#rel-lastname')).toHaveValue('Vrbová');
    await rel.locator('#rel-submit-btn').click();
    await expect(rel).toBeHidden();
    const lastName = await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons)
        .find((p: { firstName: string }) => p.firstName === 'Marie') as { lastName: string }).lastName);
    expect(lastName).toBe('Vrbová');
});
