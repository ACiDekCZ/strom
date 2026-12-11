import { test, expect } from '@playwright/test';
import { openApp, createFirstPerson, cardAction, personModal, card } from './helpers.js';

/**
 * Other forms of the name (K3; with their kinds since spec 178 K11, §18).
 * Before ~1900 spelling was not fixed: the same family is Fischek in one
 * register and Fíšek in the next, the village knew the man by his nickname
 * and by the name of the farm. What the register wrote is a fact about the
 * source, not a typo — and if search cannot see it, the ancestor seems to be
 * missing and is entered twice. Invented family only.
 */
test('"+ another form of the name": a nickname, a name after the farm and a spelling, saved with their kinds, and search finds each', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Josef', 'Fíšek', { birthDate: '1783' });

    await cardAction(page, 'Josef', 'edit');
    const modal = personModal(page);
    // No research switch needed: the link stands in the name's group, no block until a form is added.
    const more = modal.locator('#name-forms-more');
    await expect(more).toBeVisible();
    await expect(more).toHaveText('+ another form of the name');
    await expect(modal.locator('#name-forms')).toBeHidden();

    const rows = modal.locator('#name-forms-rows .name-form-row');
    const add = async (kind: string, value: string): Promise<void> => {
        await more.click();
        const row = rows.last();
        // A new row starts as a nickname, its field focused.
        await expect(row.locator('.name-form-kind')).toHaveValue('nickname');
        await expect(row.locator('.name-form-value')).toBeFocused();
        await row.locator('.name-form-kind').selectOption(kind);
        await row.locator('.name-form-value').fill(value);
    };
    await add('nickname', 'Pepík');
    await add('houseName', 'u Velhorna');
    await add('other', 'Fischek');
    await expect(modal.locator('#name-forms')).toBeVisible();
    await expect(modal.locator('#name-forms-title')).toHaveText('Other forms of the name');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1).locator('.name-form-value')).toHaveAttribute('aria-label', 'House name');
    await expect(rows.first().locator('.name-form-kind option')).toHaveText(['Nickname', 'House name', 'Latin form', 'Other spelling']);
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal).toBeHidden();

    expect(await page.evaluate(() => {
        const p = window.Strom.DataManager.getAllPersons()[0];
        return { forms: p.nameVariants, kinds: p.nameFormKinds };
    })).toEqual({ forms: ['Pepík', 'u Velhorna', 'Fischek'], kinds: { 'pepík': 'nickname', 'u velhorna': 'houseName' } });

    // The whole point: every form finds him, in the toolbar search too.
    for (const term of ['Fíšek', 'Pepík', 'Fischek', 'Velhorna']) {
        const hits = await page.evaluate((q) => window.Strom.DataManager.searchPersons(q).length, term);
        expect(hits, `searching "${term}"`).toBe(1);
    }
    const search = page.locator('#toolbar-search-picker .person-picker-input');
    await search.fill('pepik');
    const item = page.locator('#toolbar-search-picker .person-picker-item');
    await expect(item).toHaveCount(1);
    await expect(item).toContainText('Josef Fíšek');

    // Reopened: the forms with their kinds, as saved.
    await search.fill('');
    await cardAction(page, 'Josef', 'edit');
    await expect(rows).toHaveCount(3);
    for (const [i, kind, value] of [[0, 'nickname', 'Pepík'], [1, 'houseName', 'u Velhorna'], [2, 'other', 'Fischek']] as const) {
        await expect(rows.nth(i).locator('.name-form-kind')).toHaveValue(kind);
        await expect(rows.nth(i).locator('.name-form-value')).toHaveValue(value);
    }
});

test('a form alone reopens visible; removing every form removes them, an empty row is no form', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Josef', 'Fíšek');
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        dm.updatePerson(dm.getAllPersons()[0].id, { nameVariants: ['Fischek'] });
    });
    await cardAction(page, 'Josef', 'edit');
    const modal = personModal(page);
    const rows = modal.locator('#name-forms-rows .name-form-row');
    // A form from before (data version 29): another spelling.
    await expect(modal.locator('#name-forms')).toBeVisible();
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator('.name-form-kind')).toHaveValue('other');
    await expect(rows.first().locator('.name-form-value')).toHaveValue('Fischek');
    await rows.first().getByRole('button', { name: 'Remove this form of the name' }).click();
    await expect(rows).toHaveCount(0);
    await expect(modal.locator('#name-forms')).toBeHidden();
    // An added row left empty saves nothing.
    await modal.locator('#name-forms-more').click();
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal).toBeHidden();

    expect(await page.evaluate(() => {
        const p = window.Strom.DataManager.getAllPersons()[0];
        return [p.nameVariants, p.nameFormKinds];
    })).toEqual([undefined, undefined]);
    await expect(card(page, 'Josef')).toBeVisible();
});
