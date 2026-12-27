/**
 * The Surname spellings dialog says that a masculine and a feminine form join
 * by themselves and only different spellings are linked by hand (spec 207);
 * a tree whose names have no such forms is told nothing about them.
 * Invented names only.
 */

import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers';

async function open(page: Page, names: [string, 'male' | 'female'][]): Promise<void> {
    await openApp(page);
    await page.evaluate(async (names) => {
        const S = window.Strom;
        const persons = Object.fromEntries(names.map(([lastName, gender], i) => [`p${i}`, {
            id: `p${i}`, firstName: `Osoba ${i}`, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [],
        }]));
        await S.DataManager.importAsNewTree({ version: 34, persons, partnerships: {} } as never, 'Test');
        S.UI.showSurnamesDialog();
    }, names);
}

const chip = (page: Page, name: string) => page.locator(`#surnames-picker .surname-chip[data-surname="${name}"]`);

test('two forms of one name picked: they are joined already; two spellings are not', async ({ page }) => {
    await open(page, [['Bobrník', 'male'], ['Bobrníková', 'female'], ['Bobrnik', 'male'], ['Žížalka', 'male']]);
    await expect(page.locator('.surnames-hint', { hasText: 'join by themselves' })).toBeVisible();
    const joined = page.locator('#surnames-joined');
    await expect(joined).toBeHidden();
    await chip(page, 'Bobrník').click();
    await expect(joined).toBeHidden();
    await chip(page, 'Bobrníková').click();
    await expect(joined).toHaveText('Bobrník, Bobrníková are joined already: they are the masculine and the feminine form of one name.');
    await chip(page, 'Bobrníková').click();
    await chip(page, 'Žížalka').click();
    await expect(joined).toBeHidden();
});

test('names without such forms: nothing about them', async ({ page }) => {
    await open(page, [['Brandvold', 'male'], ['Brandwold', 'female']]);
    await expect(chip(page, 'Brandvold')).toBeVisible();
    await expect(page.locator('.surnames-hint', { hasText: 'join by themselves' })).toHaveCount(0);
    await chip(page, 'Brandvold').click();
    await chip(page, 'Brandwold').click();
    await expect(page.locator('#surnames-joined')).toBeHidden();
});
