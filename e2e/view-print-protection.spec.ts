import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers.js';

/**
 * The print of a view with protected living people (spec 166 C7): Cmd/Ctrl+P
 * opens the poster's dialog (its print protects the living), the browser's
 * own print puts one sentence in place of the view; a tree without living
 * people, or Full details in Settings, prints as before. Invented data.
 */

async function seed(page: Page, withLiving: boolean): Promise<void> {
    await page.evaluate(async (living) => {
        const persons: Record<string, unknown> = {
            d1: {
                id: 'd1', firstName: 'Orvald', lastName: 'Quenby', gender: 'male', isPlaceholder: false,
                birthDate: '1850', deathDate: '1920', partnerships: [], parentIds: [], childIds: living ? ['l1'] : [],
            },
        };
        if (living) {
            persons.l1 = {
                id: 'l1', firstName: 'Ysolde', lastName: 'Quenby', gender: 'female', isPlaceholder: false,
                birthDate: '1984', partnerships: [], parentIds: ['d1'], childIds: [],
            };
        }
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships: {} } as never, 'Quenby');
        await window.Strom.TreeRenderer.setFocus('d1' as never);
    }, withLiving);
}

/** Cmd+P as the page gets it: true when the app took it (the browser's print not started). */
function pressPrint(page: Page): Promise<boolean> {
    return page.evaluate(() => !document.body.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'p', code: 'KeyP', metaKey: true, bubbles: true, cancelable: true,
    })));
}

test('living people protected: Cmd+P opens the poster with the mode of Settings; the browser\'s print is one sentence', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
    await openApp(page);
    await seed(page, true);

    expect(await pressPrint(page)).toBe(true);
    const modal = page.locator('#poster-modal');
    await expect(modal).toHaveClass(/active/);
    await expect(modal.locator('input[name="poster-privacy"][value="initials"]')).toBeChecked();
    await page.evaluate(() => window.Strom.UI.closePosterDialog());

    // The browser's menu Print: the sentence instead of the view, gone after.
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await expect(page.locator('body')).toHaveClass(/print-living-note/);
    await expect(page.locator('#print-living-note')).toHaveText(
        'Living people are protected in prints: this view prints through Export poster › Print / PDF.');
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#print-living-note')).toBeVisible();
    await expect(page.locator('#tree-container')).toBeHidden();
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator('body')).not.toHaveClass(/print-living-note/);
    await expect(page.locator('#print-living-note')).toHaveCount(0);
});

test('nothing to protect: no living people, or Full details in Settings — Cmd+P and the print as before', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
    await openApp(page);
    await seed(page, false);
    expect(await pressPrint(page)).toBe(false);
    await expect(page.locator('#poster-modal')).not.toHaveClass(/active/);
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await expect(page.locator('body')).not.toHaveClass(/print-living-note/);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));

    await seed(page, true);
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    await page.locator('#settings-modal #output-privacy-setting input[value="full"]').check();
    await page.evaluate(() => window.Strom.UI.closeSettingsDialog());
    expect(await pressPrint(page)).toBe(false);
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await expect(page.locator('body')).not.toHaveClass(/print-living-note/);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
});

test('the poster\'s own print is never replaced by the sentence', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
    await openApp(page);
    await seed(page, true);
    await page.evaluate(() => {
        document.body.classList.add('poster-printing');
        window.dispatchEvent(new Event('beforeprint'));
    });
    await expect(page.locator('body')).not.toHaveClass(/print-living-note/);
    await page.evaluate(() => document.body.classList.remove('poster-printing'));
});
