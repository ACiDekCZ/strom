import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers.js';

/**
 * Spec 178 §17: the person editor's "Religion" field writes one religion
 * event (the first one; more are said under the field), the event type list
 * finds the religion event by words of its own ("faith", "náboženství"), and
 * a card says an estimated year in words ("kolem 1957").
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

const eventsOf = (page: Page, id: string) =>
    page.evaluate(i => window.Strom.DataManager.getPerson(i as never)?.events ?? [], id);

test('the Religion field creates the religion event, shows it again and changes only the first of several', async ({ page }) => {
    await tree(page, {
        j: { firstName: 'Jorund', lastName: 'Brekkestad' },
        k: { firstName: 'Kolbein', lastName: 'Brekkestad', events: [
            { id: 'r2', type: 'religion', note: 'Lutheran', date: '1890' },
            { id: 'r1', type: 'religion', note: 'Mennonite', date: '1870' },
            { id: 'r3', type: 'religion', note: 'Quaker', date: '1900' },
        ] },
    });
    const modal = page.locator('#person-modal');
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('j' as never));
    const field = page.locator('#input-religion');
    await expect(field).toBeVisible();
    await expect(field).toHaveValue('');
    await expect(page.locator('#religion-more')).toBeHidden();
    await field.fill('Moravian Church');
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal).toBeHidden();
    expect(await eventsOf(page, 'j')).toEqual([expect.objectContaining({ type: 'religion', note: 'Moravian Church' })]);

    // Opened again: the field shows the event.
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('j' as never));
    await expect(field).toHaveValue('Moravian Church');
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();

    // Three events: the first in time in the field, the others said under it.
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('k' as never));
    await expect(field).toHaveValue('Mennonite');
    await expect(page.locator('#religion-more')).toHaveText('and 2 more in the events');
    await field.fill('Baptist');
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal).toBeHidden();
    const notes = Object.fromEntries((await eventsOf(page, 'k')).map(e => [e.id, e.note]));
    expect(notes).toEqual({ r1: 'Baptist', r2: 'Lutheran', r3: 'Quaker' });
});

test('the event type list finds the religion event by "faith" and "náboženství", the word muted beside it', async ({ page }) => {
    await tree(page, { j: { firstName: 'Jorund', lastName: 'Brekkestad' } });
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('j' as never));
    await page.evaluate(() => window.Strom.UI.showAddEventModal());
    const editor = page.locator('#event-editor-modal');
    const select = editor.locator('#input-event-type');
    await select.click();
    const menu = page.locator('.event-type-menu');
    await expect(menu).toBeVisible();
    const search = menu.getByRole('combobox');
    await expect(search).toBeFocused();
    await search.fill('faith');
    const row = menu.getByRole('option').first();
    await expect(row.locator('.ets-label')).toHaveText('Religion');
    await expect(row.locator('.ets-kw')).toHaveText('faith');
    await search.press('Enter');
    await expect(menu).toBeHidden();
    await expect(select).toHaveValue('religion');
    await expect(select).toBeFocused();
    // The religion's value offer came with the change, as with the native list.
    await expect(page.locator('#event-value-offer')).toBeVisible();

    // A letter typed on the list opens the search with it; another language's word finds it too.
    await select.press('n');
    await expect(menu).toBeVisible();
    await expect(search).toHaveValue('n');
    await search.fill('náboženství');
    await expect(menu.getByRole('option')).toHaveCount(1);
    await expect(menu.locator('.ets-kw')).toHaveText('náboženství');
    // Escape closes only the list; the editor stays.
    await search.press('Escape');
    await expect(menu).toBeHidden();
    await expect(editor).toBeVisible();
    await expect(select).toHaveValue('religion');
    // Nothing found: said in the list.
    await select.click();
    await search.fill('xyzzy');
    await expect(menu.locator('.ets-none')).toHaveText('No event type matches');
    await page.mouse.click(5, 5);
    await expect(menu).toBeHidden();
});

test('a card says an estimated year in words: "kolem 1957", the short words in data-years-short', async ({ page }) => {
    await tree(page, {
        v: { firstName: 'Radomil', lastName: 'Ostružník', birthDate: '~1957', parentIds: ['w'] },
        w: { firstName: 'Ingebrigt', lastName: 'Ostružník', birthDate: '~1855', deathDate: '<1919', childIds: ['v'] },
    });
    await page.evaluate(() => window.Strom.UI.setLanguage('cs'));
    const meta = (name: string) => page.locator('#tree-canvas .person-card', { hasText: name }).locator('.birth-date');
    await expect(meta('Radomil')).toContainText('* kolem 1957');
    await expect(meta('Ingebrigt')).toHaveAttribute('data-years', 'kolem 1855 – před 1919');
    await expect(meta('Ingebrigt')).toHaveAttribute('data-years-short', 'kol. 1855 – př. 1919');
    // The card's width is the card type's, whatever the years say.
    const widths = await page.locator('#tree-canvas .person-card').evaluateAll(cs => cs.map(c => (c as HTMLElement).offsetWidth));
    expect(new Set(widths).size).toBe(1);
    await page.evaluate(() => window.Strom.UI.setLanguage('en'));
    await expect(meta('Radomil')).toContainText('* c. 1957');
});
