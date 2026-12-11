import { test, expect, Page } from '@playwright/test';
import { openApp, importAsNewTree, card, cardAction, personModal } from './helpers.js';

/**
 * Spec 178 §9 and §10: the person merge keeps the richer person and takes by
 * default the value with a source and the more precise date, Swap works the
 * defaults out again, the form of the name not taken is kept as another
 * form; "Merge with…" fills in the most similar person; the duplicate hint's
 * "don't add" closes the form without a question; saved anyway, the undo
 * pill offers the merge.
 */

const TREE = {
    persons: {
        halvar: { id: 'halvar', firstName: 'Halvar', lastName: 'Quennby', gender: 'male', isPlaceholder: false,
            birthDate: '1851-08-10', sourceIds: ['s1'], partnerships: [], parentIds: [], childIds: ['ottar'] },
        ottar: { id: 'ottar', firstName: 'Ottar', lastName: 'Quennby', gender: 'male', isPlaceholder: false,
            birthDate: '1880', partnerships: [], parentIds: ['halvar'], childIds: [] },
        dup: { id: 'dup', firstName: 'Halvar', lastName: 'Quenby', gender: 'male', isPlaceholder: false,
            birthDate: '1851', partnerships: [], parentIds: [], childIds: [] },
    },
    partnerships: {},
    sources: { s1: { id: 's1', title: 'Register of Velmorov' } },
};

async function seed(page: Page, focus = 'halvar'): Promise<void> {
    await openApp(page);
    await importAsNewTree(page, TREE, 'Quennby');
    await page.evaluate(async (id) => { await window.Strom.TreeRenderer.setFocus(id as never); }, focus);
    await expect(card(page, 'Ottar')).toBeVisible();
}

test('merge from the empty duplicate: the full person kept, sourced and precise values taken, Swap, the name form kept', async ({ page }) => {
    await seed(page);
    // Opened from the duplicate without the other person: the most similar one filled in.
    await page.evaluate(() => window.Strom.UI.showPersonMergeDialog('dup' as never));
    const modal = page.locator('#person-merge-modal');
    await expect(modal).toBeVisible();
    await expect(modal.locator('#person-merge-keep')).toHaveText('Halvar Quennby (*1851)');
    await expect(modal.locator('#person-merge-keep-why')).toHaveText('more data and links · opened from Halvar Quenby');
    await expect(modal.locator('#person-merge-picker .person-picker-input')).toHaveValue(/Halvar Quenby/);
    await expect(modal.locator('#person-merge-nearest')).toHaveText('most similar person – another can be picked');
    await expect(modal.locator('#person-merge-delete-info'))
        .toHaveText('Halvar Quenby will be merged into Halvar Quennby. Links, sources and photos move over.');

    const birth = modal.locator('.person-merge-conflict-row[data-field="birthDate"]');
    await expect(birth.locator('input[value="keep"]')).toBeChecked();
    await expect(birth.locator('.person-merge-conflict-option[data-value="keep"] .person-merge-why')).toHaveText('more precise');
    const surname = modal.locator('.person-merge-conflict-row[data-field="lastName"]');
    await expect(surname.locator('input[value="keep"]')).toBeChecked();
    await expect(surname.locator('.person-merge-why')).toHaveText('has a source');
    await expect(surname.locator('.person-merge-variant')).toHaveText('Halvar Quenby will be kept as another form of the name.');

    // Swap: the duplicate kept, the defaults worked out again (the precise date and the sourced name from the other).
    await modal.locator('#merge-swap').click();
    await expect(modal.locator('#person-merge-keep')).toHaveText('Halvar Quenby (*1851)');
    await expect(modal.locator('#person-merge-keep-why')).toBeHidden();
    await expect(modal.locator('#person-merge-nearest')).toBeVisible();
    await expect(birth.locator('input[value="other"]')).toBeChecked();
    await expect(surname.locator('input[value="other"]')).toBeChecked();
    await expect(surname.locator('.person-merge-conflict-option[data-value="other"] .person-merge-why')).toHaveText('has a source');
    await expect(surname.locator('.person-merge-variant')).toHaveText('Halvar Quenby will be kept as another form of the name.');

    // Back, and merge.
    await modal.locator('#merge-swap').click();
    await expect(modal.locator('#person-merge-keep')).toHaveText('Halvar Quennby (*1851)');
    await modal.locator('#person-merge-btn').click();
    await expect(modal).toBeHidden();
    const kept = await page.evaluate(() => {
        const d = window.Strom.DataManager.getData();
        return { dup: !!d.persons['dup' as never], p: d.persons['halvar' as never] as { lastName: string; birthDate: string; nameVariants?: string[] } };
    });
    expect(kept.dup).toBe(false);
    expect(kept.p.lastName).toBe('Quennby');
    expect(kept.p.birthDate).toBe('1851-08-10');
    expect(kept.p.nameVariants).toEqual(['Halvar Quenby']);

    // One step back undoes the merge with the form of the name.
    await page.evaluate(() => window.Strom.UI.performUndo());
    const back = await page.evaluate(() => {
        const d = window.Strom.DataManager.getData();
        return { dup: !!d.persons['dup' as never], variants: (d.persons['halvar' as never] as { nameVariants?: string[] }).nameVariants ?? [] };
    });
    expect(back).toEqual({ dup: true, variants: [] });
});

test('add child: "don\'t add" closes the form without the unsaved question and shows the existing person', async ({ page }) => {
    await seed(page, 'ottar');
    await cardAction(page, 'Ottar', 'child');
    const rel = page.locator('#relation-modal');
    await expect(rel).toBeVisible();
    await rel.locator('#rel-firstname').fill('Halvar');
    await rel.locator('#rel-lastname').fill('Quennby');
    await rel.locator('#rel-birthdate').fill('1851');
    const panel = page.locator('#duplicate-suggest-relation');
    await expect(panel.locator('.duplicate-suggest-notadd').first()).toHaveText('It’s the same person – don’t add');
    const before = await page.evaluate(() => Object.keys(window.Strom.DataManager.getData().persons).length);
    await panel.locator('.duplicate-suggest-notadd').first().click();
    await expect(rel).toBeHidden();
    await expect(page.locator('.modal-overlay.active')).toHaveCount(0);
    expect(await page.evaluate(() => Object.keys(window.Strom.DataManager.getData().persons).length)).toBe(before);
    await expect(card(page, 'Halvar')).toHaveClass(/focused/);
});

test('new person: "don\'t add" first, closes without a question; saved anyway, the pill offers "Merge with…"', async ({ page }) => {
    await seed(page);
    await page.evaluate(() => window.Strom.UI.showAddPersonModal());
    const modal = personModal(page);
    await modal.locator('#input-firstname').fill('Halvar');
    await modal.locator('#input-lastname').fill('Quenby');
    const panel = page.locator('#duplicate-suggest-person');
    await expect(panel).toBeVisible();
    // The safer choice first.
    await expect(panel.locator('.duplicate-suggest-actions').first().locator('button'))
        .toHaveText(['It’s the same person – don’t add', 'Go to person']);
    await panel.locator('.duplicate-suggest-notadd').first().click();
    await expect(modal).toBeHidden();
    await expect(page.locator('.modal-overlay.active')).toHaveCount(0);

    // Again, and saved past the hint.
    await page.evaluate(() => window.Strom.UI.showAddPersonModal());
    await modal.locator('#input-firstname').fill('Halvar');
    await modal.locator('#input-lastname').fill('Quennby');
    await expect(panel.locator('.duplicate-suggest-name').first()).toBeVisible();
    const first = (await panel.locator('.duplicate-suggest-name').first().textContent())!.trim();
    await page.evaluate(() => window.Strom.UI.savePerson());
    await expect(modal).toBeHidden();
    const pill = page.locator('.undo-toast');
    await expect(pill.locator('.undo-toast-extra')).toHaveText(`Merge with ${first}…`);
    await expect(pill.locator('.undo-toast-btn').first()).toHaveText('Undo');
    await pill.locator('.undo-toast-extra').click();
    const merge = page.locator('#person-merge-modal');
    await expect(merge).toBeVisible();
    await expect(merge.locator('#person-merge-picker .person-picker-input')).toHaveValue(/Halvar/);
    await expect(merge.locator('#person-merge-btn')).toBeEnabled();
    // The new person is the poorer one: the existing one is kept, "opened from" the new one.
    await expect(merge.locator('#person-merge-keep-why')).toContainText('opened from Halvar Quennby');
});
