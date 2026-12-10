import { test, expect } from '@playwright/test';
import { openApp, seedTree } from './helpers.js';

/**
 * UX review 1210 (O5): the merge dialog's button that opens the two persons'
 * trees side by side says so ("Compare relatives", not "Preview" of a result
 * it does not show), and the conflicting dates read as dates, not as stored
 * ("1851-08-10").
 */
const PEOPLE = {
    halvar: { firstName: 'Halvar', lastName: 'Quennby', gender: 'male', birthDate: '1851-08-10', deathDate: '~1920' },
    halv2: { firstName: 'Halvar', lastName: 'Quennby', gender: 'male', birthDate: '1851', deathDate: '<1925' },
} as const;

test('merge people: the dates of a conflict read as dates, the trees open under "Compare relatives"', async ({ page }) => {
    await openApp(page);
    await seedTree(page, PEOPLE as never, 'Quennby');
    await page.evaluate(() => window.Strom.UI.showPersonMergeDialog('halvar' as never, 'halv2' as never));
    const modal = page.locator('#person-merge-modal');
    await expect(modal).toBeVisible();
    const birth = modal.locator('.person-merge-conflict-row[data-field="birthDate"] .person-merge-conflict-value');
    await expect(birth).toHaveText(['10 Aug 1851', '1851']);
    const death = modal.locator('.person-merge-conflict-row[data-field="deathDate"] .person-merge-conflict-value');
    await expect(death).toHaveText(['about 1920', 'before 1925']);

    const compare = modal.locator('#person-merge-compare-btn');
    await expect(compare).toHaveText('Compare relatives');
    await compare.click();
    await expect(page.locator('.tree-compare-overlay')).toBeVisible();
});
