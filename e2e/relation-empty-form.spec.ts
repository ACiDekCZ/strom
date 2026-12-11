import { test, expect, Page } from '@playwright/test';
import { openApp, cardAction, seedTree, seedSetting } from './helpers.js';

/**
 * Add parent / partner / child / sibling with nothing typed (Milan 11. 12.,
 * T3): Add, Add and another and ⌘/Ctrl+Enter add no one — the surname and
 * the place the dialog filled in and a guessed sex are no input. A short note
 * by the buttons says so, no question; it goes once something is typed.
 * Invented family (Ostrovid, Velhorn).
 */

async function seed(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedSetting(page, 'language', 'cs');
    await openApp(page);
    await seedTree(page, {
        lumir: { firstName: 'Lumír', lastName: 'Ostrovid', gender: 'male', partners: ['radoslava'] },
        radoslava: { firstName: 'Radoslava', lastName: 'Velhornová', gender: 'female', partners: ['lumir'] },
        zbyhnev: { firstName: 'Zbyhněv', lastName: 'Ostrovid', gender: 'male', parents: ['lumir', 'radoslava'],
            birthPlace: 'Velhorov' },
    }, 'Ostrovid', 'lumir');
}

const count = (page: Page) => page.evaluate(() => Object.keys(window.Strom.DataManager.getData().persons).length);
const NOTE = 'Není co přidat – vyplnit aspoň jméno';

for (const [action, anchor] of [['parent', 'Lumír'], ['partner', 'Lumír'], ['child', 'Lumír'], ['sibling', 'Zbyhněv']] as const) {
    test(`${action}: an empty form adds no one, the note by the buttons says why`, async ({ page }) => {
        await seed(page);
        const before = await count(page);
        await cardAction(page, anchor, action);
        const rel = page.locator('#relation-modal');
        await expect(rel).toBeVisible();
        const note = rel.locator('#relation-note');
        await expect(note).toBeHidden();
        if (action === 'child') {
            // The surname (and the place of the siblings) the dialog filled in do not count.
            await expect(rel.locator('#rel-lastname')).toHaveValue('Ostrovid');
            await expect(rel.locator('#rel-birthplace')).toHaveValue('Velhorov');
        }

        await rel.locator('#rel-submit-btn').click();
        await expect(note).toBeVisible();
        await expect(note).toHaveText(NOTE);
        await expect(rel).toBeVisible();
        await expect(rel.locator('#rel-firstname')).toBeFocused();
        // No question was asked.
        await expect(page.locator('#confirmation-modal')).toBeHidden();
        expect(await count(page)).toBe(before);

        if (action === 'child' || action === 'sibling') {
            const more = rel.locator('#rel-submit-more');
            await expect(more).toBeVisible();
            await rel.locator('#rel-firstname').fill('x');
            await rel.locator('#rel-firstname').fill('');
            await expect(note).toBeHidden();
            await more.click();
            await expect(note).toHaveText(NOTE);
            await rel.locator('#rel-firstname').fill('x');
            await rel.locator('#rel-firstname').fill('');
            await expect(note).toBeHidden();
            await page.keyboard.press('ControlOrMeta+Enter');
            await expect(note).toHaveText(NOTE);
            await expect(rel.locator('#rel-added-list')).toBeHidden();
            expect(await count(page)).toBe(before);
        }

        // A name typed: the note goes, Add adds the one person.
        await rel.locator('#rel-firstname').fill('Dobroslav');
        await expect(note).toBeHidden();
        await rel.locator('#rel-submit-btn').click();
        await expect(rel).toBeHidden();
        // (A new parent may bring the other parent as "?" with it.)
        expect(await count(page)).toBeGreaterThan(before);
        expect(await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons)
            .filter(p => p.firstName === 'Dobroslav').length)).toBe(1);
    });
}

test('Add and another: after one child, an empty form adds no second one', async ({ page }) => {
    await seed(page);
    const before = await count(page);
    await cardAction(page, 'Lumír', 'child');
    const rel = page.locator('#relation-modal');
    await rel.locator('#rel-firstname').fill('Hostivít');
    await rel.locator('#rel-submit-more').click();
    await expect(rel.locator('#rel-added-list')).toHaveText('Přidáno: Hostivít');
    // What stayed from the child just added (the surname, the other parent) is no input either.
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(rel.locator('#relation-note')).toHaveText(NOTE);
    await expect(rel.locator('#rel-added-list')).toHaveText('Přidáno: Hostivít');
    expect(await count(page)).toBe(before + 1);
});
