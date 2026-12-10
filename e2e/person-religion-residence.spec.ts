import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers.js';

/**
 * The person editor's quick ways to a denomination and a residence: the
 * denomination offers the values the tree already uses (most used first)
 * and common ones; "+ address, since when" under the residence field opens
 * the residence event, where the house and the date are.
 */

async function tree(page: Page, persons: Record<string, Record<string, unknown>>): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await page.evaluate(async (persons) => {
        const full: Record<string, unknown> = {};
        for (const [id, p] of Object.entries(persons)) {
            full[id] = { id, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...p };
        }
        await window.Strom.DataManager.importAsNewTree({ persons: full, partnerships: {} } as never, 'Vyznání');
    }, persons);
}

test('the denomination offers the tree\'s values first, then common ones; a click fills the field', async ({ page }) => {
    await tree(page, {
        a: { firstName: 'Ansgar', lastName: 'Lindqvist', events: [{ id: 'e1', type: 'religion', note: 'Mennonite' }] },
        b: { firstName: 'Bror', lastName: 'Lindqvist', events: [{ id: 'e2', type: 'religion', note: 'Moravian Church' }] },
        c: { firstName: 'Cilla', lastName: 'Lindqvist', gender: 'female', events: [{ id: 'e3', type: 'religion', note: 'Moravian Church' }] },
        j: { firstName: 'Jens', lastName: 'Lindqvist' },
    });
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('j' as never));
    await page.evaluate(() => window.Strom.UI.showAddEventModal());
    const offer = page.locator('#event-value-offer');
    // A baptism: nothing to offer.
    await expect(offer).toBeHidden();

    await page.locator('#input-event-type').selectOption('religion');
    await expect(offer).toBeVisible();
    const chips = offer.locator('button');
    await expect(chips.nth(0)).toHaveText('Moravian Church');
    await expect(chips.nth(1)).toHaveText('Mennonite');
    await expect(chips.nth(2)).toHaveText('Roman Catholic');

    // Typing narrows the offer.
    const field = page.locator('#input-event-note');
    await field.fill('luth');
    await expect(chips).toHaveText(['Lutheran']);
    await chips.first().click();
    await expect(field).toHaveValue('Lutheran');
    await expect(offer).toBeHidden();
    await page.locator('#event-editor-modal').getByRole('button', { name: 'Save' }).click();
    const events = await page.evaluate(() => window.Strom.DataManager.getPerson('j' as never)?.events);
    expect(events?.[0]).toMatchObject({ type: 'religion', note: 'Lutheran' });
});

test('"+ address, since when" opens the residence event; with none, a new one with the typed place; not for a new person', async ({ page }) => {
    await tree(page, {
        j: { firstName: 'Jens', lastName: 'Lindqvist', events: [{ id: 'r1', type: 'residence', place: 'Voss', date: '1890', address: 'No. 12' }] },
        k: { firstName: 'Karl', lastName: 'Lindqvist' },
    });
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('j' as never));
    const more = page.locator('#residence-more');
    await expect(more).toHaveText('+ address, since when');
    await more.click();
    const editor = page.locator('#event-editor-modal');
    await expect(editor).toBeVisible();
    await expect(editor.locator('#input-event-type')).toHaveValue('residence');
    await expect(editor.locator('#input-event-address')).toHaveValue('No. 12');
    await expect(editor.locator('#input-event-date')).toBeFocused();
    await editor.locator('#input-event-date').fill('1895');
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor).toBeHidden();
    expect(await page.evaluate(() => window.Strom.DataManager.getPerson('j' as never)?.events?.[0].date)).toBe('1895');
    await page.keyboard.press('Escape');

    // No residence yet: a new residence event with the place typed in the field.
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('k' as never));
    await page.locator('#input-residence').fill('Bergen');
    await more.click();
    await expect(editor).toBeVisible();
    await expect(editor.locator('#input-event-type')).toHaveValue('residence');
    await expect(editor.locator('#input-event-place')).toHaveValue('Bergen');
    await expect(editor.locator('#input-event-address')).toBeVisible();
    await editor.getByRole('button', { name: 'Cancel' }).click();
    await expect(editor).toBeHidden();
    await page.locator('#person-modal').getByRole('button', { name: 'Cancel' }).click();
    const discard = page.getByRole('button', { name: /Discard/ });
    if (await discard.isVisible().catch(() => false)) await discard.click();
    await expect(page.locator('#person-modal')).toBeHidden();

    // A person not saved yet has no events to open: no link.
    await page.evaluate(() => window.Strom.UI.showAddPersonModal());
    await page.locator('#expand-details').click();
    await expect(page.locator('#input-residence')).toBeVisible();
    await expect(more).toBeHidden();
});
