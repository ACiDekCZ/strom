import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'fs';
import { openApp } from './helpers.js';

/**
 * The export dialog's block "Protecting living people" (spec 151 §2, §11):
 * JSON starts at Full data with the sentence of an output for oneself; HTML,
 * GEDCOM for sharing and CSV take the mode of Settings › Data and privacy and
 * say so; a tree without living people has one sentence instead. Invented data.
 */

async function seedFamily(page: Page, withLiving = true): Promise<void> {
    await page.evaluate(async (living) => {
        const persons: Record<string, unknown> = {
            d1: {
                id: 'd1', firstName: 'Orvald', lastName: 'Quenby', gender: 'male', isPlaceholder: false,
                birthDate: '1850', deathDate: '1920', partnerships: [], parentIds: [], childIds: [],
            },
        };
        if (living) {
            persons.l1 = {
                id: 'l1', firstName: 'Ysolde', lastName: 'Quenby', gender: 'female', isPlaceholder: false,
                birthDate: '1984', partnerships: [], parentIds: [], childIds: [],
            };
        }
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships: {} } as never, 'Quenby');
        await window.Strom.TreeRenderer.setFocus('d1' as never);
    }, withLiving);
}

async function openExport(page: Page, open: 'json' | 'html' | 'gedcom' | 'csv') {
    await page.evaluate(() => window.Strom.UI.showExportDialog());
    await page.evaluate((o) => {
        const ui = window.Strom.UI;
        if (o === 'json') void ui.exportTargetTreeJSON();
        else if (o === 'html') void ui.exportTargetTreeApp();
        else if (o === 'gedcom') void ui.exportTargetTreeGedcom();
        else void ui.exportTargetTreeCsv();
    }, open);
    const pwd = page.locator('#export-password-modal');
    await expect(pwd).toBeVisible();
    return pwd;
}

test('JSON: Full data, no origin, the sentence of an output for oneself; the file is whole and unmarked', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
    await openApp(page);
    await seedFamily(page);
    const pwd = await openExport(page, 'json');
    const block = pwd.locator('#export-privacy-section');
    await expect(block.locator('.pv-t')).toHaveText('Protecting living people');
    await expect(block.locator('input[value="full"]')).toBeChecked();
    await expect(block.locator('.pv-origin')).toHaveCount(0);
    await expect(block.locator('.pv-desc.pv-self')).toHaveText('Contains all details of living people – for an own backup or transfer, not for sharing.');
    const [download] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
    const data = JSON.parse(readFileSync((await download.path())!, 'utf-8'));
    expect(Object.values(data.persons).map((p: { firstName: string }) => p.firstName)).toContain('Ysolde');
    expect(data.privacy).toBeUndefined();
});

for (const format of ['html', 'gedcom', 'csv'] as const) {
    test(`${format.toUpperCase()}: the mode of Settings, said so; a change in Settings is the next preset`, async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
        await openApp(page);
        await seedFamily(page);
        let pwd = await openExport(page, format);
        let block = pwd.locator('#export-privacy-section');
        await expect(block.locator('input[value="initials"]')).toBeChecked();
        await expect(block.locator('.pv-origin')).toHaveText('default from Settings');
        await expect(block.locator('.pv-self')).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.closeExportPasswordDialog());

        // Settings › Data and privacy: Hide names.
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        await page.locator('#settings-modal #output-privacy-setting input[value="anonymous"]').check();
        await page.evaluate(() => window.Strom.UI.closeSettingsDialog());

        pwd = await openExport(page, format);
        block = pwd.locator('#export-privacy-section');
        await expect(block.locator('input[value="anonymous"]')).toBeChecked();
        await expect(block.locator('.pv-origin')).toHaveText('default from Settings');
        // Chosen by hand: no longer the Settings' default.
        await block.locator('input[value="minimal"]').check();
        await expect(block.locator('.pv-origin')).toHaveCount(0);
        await expect(block.locator('.pv-desc')).toContainText('The deceased stay complete');
    });
}

test('GEDCOM for sharing: the protected file carries its mark', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
    await openApp(page);
    await seedFamily(page);
    const pwd = await openExport(page, 'gedcom');
    await pwd.locator('#export-privacy-section input[value="minimal"]').check();
    const [download] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
    const ged = readFileSync((await download.path())!, 'utf-8');
    expect(ged).toContain('1 _STROM_PRIVACY surname\n2 _LIVING 1\n');
    expect(ged).not.toContain('Ysolde');
    expect(ged).toContain('Orvald');
});

test('GEDCOM "Leave out the living" (spec 151 P2): the check under the modes, then a file without the living', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
    await openApp(page);
    await seedFamily(page);
    const pwd = await openExport(page, 'gedcom');
    const count = pwd.locator('#export-privacy-section .pv-count');
    await expect(count).toHaveText('The output includes 1 living person: Initials + birth year');
    await pwd.locator('#export-privacy-section input[value="omit"]').check();
    await expect(count).toHaveText('The output includes 1 living person: Leave out the living');
    const [download] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
    const ged = readFileSync((await download.path())!, 'utf-8');
    expect(ged).toContain('1 _STROM_PRIVACY omit\n2 _LIVING 1\n');
    expect(ged).not.toContain('Ysolde');
    expect(ged).not.toContain('Living person');
    expect(ged.match(/^0 @[^@]+@ INDI$/gm)).toHaveLength(1);
    expect(ged).toContain('Orvald');
});

test('a tree without living people: one sentence instead of the choice, no sentence of an output for oneself', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
    await openApp(page);
    await seedFamily(page, false);
    for (const format of ['json', 'html'] as const) {
        const pwd = await openExport(page, format);
        const block = pwd.locator('#export-privacy-section');
        await expect(block.locator('.pv-none')).toHaveText('There are no living people in this output.');
        await expect(block.locator('input[type="radio"]')).toHaveCount(0);
        await expect(block.locator('.pv-self')).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.closeExportPasswordDialog());
    }
});

test('Book and pages: the count line says the living of the chosen scope, not of the tree (spec 151 P2.5)', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
    await openApp(page);
    await page.evaluate(async () => {
        const base = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
        const persons: Record<string, unknown> = {
            d1: { ...base, id: 'd1', firstName: 'Orvald', lastName: 'Quenby', gender: 'male', birthDate: '1900', deathDate: '1970', partnerships: ['u1'], childIds: ['l1'] },
            d2: { ...base, id: 'd2', firstName: 'Merrin', lastName: 'Quenby', gender: 'female', birthDate: '1905', deathDate: '1980', partnerships: ['u1'], childIds: ['l1'] },
            l1: { ...base, id: 'l1', firstName: 'Ysolde', lastName: 'Quenby', gender: 'female', birthDate: '1944', parentIds: ['d1', 'd2'] },
        };
        const partnerships = { u1: { id: 'u1', person1Id: 'd1', person2Id: 'd2', childIds: ['l1'], status: 'married' } };
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships } as never, 'Quenby');
        await window.Strom.TreeRenderer.setFocus('d1' as never);
    });
    for (const output of ['book', 'pages'] as const) {
        await page.evaluate((o) => window.Strom.UI.showBookDialog(o), output);
        const dialog = page.locator('#book-modal');
        await expect(dialog).toBeVisible();
        const count = dialog.locator('.pv[data-pv-name="book-privacy"] .pv-count');
        await dialog.locator('.book-kind[data-kind="tree"]').click();
        await expect(count).toContainText('1 living person');
        await dialog.locator('.book-kind[data-kind="ancestors"]').click();
        await expect(count).toContainText('0 living people');
        await dialog.locator('.book-kind[data-kind="descendants"]').click();
        await expect(count).toContainText('1 living person');
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
    }
});
