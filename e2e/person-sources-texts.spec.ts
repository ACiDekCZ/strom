import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers.js';

/**
 * The person editor's "Sources and attachments" says where the citations of
 * single facts are (the list there is the person's other sources), and the
 * summary of "Photo and notes" counts the portrait the dialog holds.
 */

async function tree(page: Page, persons: Record<string, Record<string, unknown>>): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await page.evaluate(async (persons) => {
        window.Strom.SettingsManager.setAdvancedFields(true);
        const full: Record<string, unknown> = {};
        for (const [id, p] of Object.entries(persons)) {
            full[id] = { id, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...p };
        }
        await window.Strom.DataManager.importAsNewTree({
            persons: full, partnerships: {},
            sources: { s1: { id: 's1', title: 'Ministerialbok Voss 1840–1870' }, s2: { id: 's2', title: 'Folketelling 1865' } },
        } as never, 'Prameny');
    }, persons);
}

test('the person\'s own sources: other than those of single facts; empty, it says where those are', async ({ page }) => {
    await tree(page, {
        j: { firstName: 'Jens', lastName: 'Lindqvist', birthDate: '1851', birthSourceIds: ['s1'],
            events: [{ id: 'e1', type: 'census', date: '1865', sourceIds: ['s2'] }] },
        k: { firstName: 'Karl', lastName: 'Lindqvist', birthDate: '1853' },
    });
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('j' as never));
    const section = page.locator('#person-sources-section');
    await expect(section).toBeVisible();
    await expect(section.locator('label')).toHaveText('Other sources for the person (beyond single facts)');
    await expect(section.locator('.sources-empty')).toHaveText('The sources of the birth, death and events are with those entries above (2).');
    await page.keyboard.press('Escape');
    await expect(page.locator('#person-modal')).toBeHidden();

    // Nothing cited anywhere: no sources yet.
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('k' as never));
    await expect(section.locator('.sources-empty')).toHaveText('No sources yet');
});

test('the summary of photo and notes counts the portrait the dialog holds', async ({ page }) => {
    await tree(page, { j: { firstName: 'Jens', lastName: 'Lindqvist', birthDate: '1851' } });
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('j' as never));
    const summary = page.locator('#pm-sum-photonotes');
    await expect(summary).toHaveText('— empty');
    await page.locator('#person-modal #input-photo').setInputFiles('e2e/fixtures/avatar.png');
    await page.locator('.pe-overlay').getByRole('button', { name: 'Done' }).click();
    await expect(page.locator('#person-modal #photo-preview img')).toHaveCount(1);
    await expect(summary).toHaveText('— photo');
    await page.locator('#person-modal #photo-remove-btn').click();
    await expect(summary).toHaveText('— empty');
});
