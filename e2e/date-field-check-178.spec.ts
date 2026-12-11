import { test, expect, Page } from '@playwright/test';
import { openApp, cardAction, seedTree, seedSetting, personModal } from './helpers.js';

/**
 * Spec 178 §11 (K6): a date that cannot be read is said under its field
 * after a pause in typing or when the field is left, with no window; Save
 * puts the focus on the first such field. "1926?" is about 1926 and says so.
 * Invented family only (Ostrovid).
 */

async function seed(page: Page, lang: 'cs' | 'en'): Promise<void> {
    // A fixed day, away from midnight UTC: the test writes and reads dates.
    await page.clock.setFixedTime(new Date('2026-06-15T10:00:00Z'));
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedSetting(page, 'language', lang);
    await openApp(page);
    await seedTree(page, {
        karel: { firstName: 'Karel', lastName: 'Ostrovid', gender: 'male', birthDate: '1878' },
    }, 'Ostrovid', 'karel');
}

const birthOf = (page: Page) => page.evaluate(() => window.Strom.DataManager.getPerson('karel' as never)?.birthDate ?? null);

test('person editor: 31. 2. is said under the field, Save focuses it without a window', async ({ page }) => {
    await seed(page, 'en');
    await cardAction(page, 'Karel', 'edit');
    const modal = personModal(page);
    const birth = modal.locator('#input-birthdate');
    const note = modal.locator('.date-error');
    await birth.fill('31. 2. 1880');
    // After the pause in typing, the field still focused: no alert role yet.
    await expect(note).toHaveText('31 February does not exist (at most 29 days).');
    await expect(note).not.toHaveAttribute('role', 'alert');
    await expect(birth).toHaveAttribute('aria-invalid', 'true');
    await expect(birth).toHaveAttribute('aria-describedby', await note.getAttribute('id') ?? 'x');
    // The sentence takes the place of the format hint.
    await expect(modal.locator('#birthdate-hint')).toBeHidden();
    // Leaving the field makes it an alert.
    await modal.locator('#input-birthplace').focus();
    await expect(note).toHaveAttribute('role', 'alert');

    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('#confirmation-modal')).toBeHidden();
    await expect(modal).toBeVisible();
    await expect(birth).toBeFocused();
    await expect(note).toBeVisible();
    expect(await birthOf(page)).toBe('1878');

    // A date again: the sentence goes at once, the hint is back, Save saves.
    await birth.fill('29. 2. 1880');
    await expect(note).toHaveCount(0);
    await expect(birth).not.toHaveAttribute('aria-invalid', 'true');
    await expect(modal.locator('#birthdate-hint')).toBeVisible();
    await expect(birth).toHaveAttribute('aria-describedby', 'birthdate-hint');
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal).toBeHidden();
    expect(await birthOf(page)).toBe('1880-02-29');
});

test('person editor in Czech: month 13, unreadable text; "1926?" is saved as about 1926', async ({ page }) => {
    await seed(page, 'cs');
    await cardAction(page, 'Karel', 'edit');
    const modal = personModal(page);
    const birth = modal.locator('#input-birthdate');
    await birth.fill('15. 13. 1880');
    await expect(modal.locator('.date-error')).toHaveText('Měsíc 13 neexistuje.');
    await birth.fill('v zimě');
    await birth.blur();
    await expect(modal.locator('.date-error')).toHaveText('Zápis nejde přečíst; jde např. 15. 5. 1880, kolem 1880, před 1900.');

    await birth.fill('1926?');
    await expect(modal.locator('.date-error')).toHaveCount(0);
    await expect(modal.locator('.date-about')).toHaveText('uloží se jako kolem 1926');
    await expect(birth).not.toHaveClass(/invalid/);
    await modal.getByRole('button', { name: 'Uložit' }).click();
    await expect(modal).toBeHidden();
    expect(await birthOf(page)).toBe('~1926');

    // Opened again: the field shows the saved date, no sentence from before.
    await cardAction(page, 'Karel', 'edit');
    await expect(birth).toHaveValue('~1926');
    await expect(modal.locator('.date-about, .date-error')).toHaveCount(0);
});

test('family wizard: a child born 31. 4. is said in its row, Add family focuses it without a window', async ({ page }) => {
    await seed(page, 'cs');
    await cardAction(page, 'Karel', 'add-family');
    const wizard = page.locator('#family-wizard-modal');
    await expect(wizard).toBeVisible();
    const child = wizard.locator('.wiz-row[data-kind="child"]').first();
    await child.locator('.wiz-first').fill('Lumír');
    const birth = child.locator('.wiz-birth');
    await birth.fill('31. 4. 1905');
    await expect(child.locator('.date-error')).toHaveText('31. 4. neexistuje (duben má nejvýš 30 dní).');
    await wizard.getByRole('button', { name: 'Přidat rodinu' }).click();
    await expect(page.locator('#confirmation-modal')).toBeHidden();
    await expect(wizard).toBeVisible();
    await expect(birth).toBeFocused();
    const names = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons).map(p => p.firstName));
    expect(names).not.toContain('Lumír');
});

test('event editor and source editor: no window on Save, the field focused; a new open starts clean', async ({ page }) => {
    await seed(page, 'en');
    await cardAction(page, 'Karel', 'edit');
    const modal = personModal(page);
    await modal.locator('#btn-add-event').click();
    const editor = page.locator('#event-editor-modal');
    await expect(editor).toBeVisible();
    await editor.locator('#input-event-type').selectOption('occupation');
    const date = editor.locator('#input-event-date');
    await date.fill('1900-13');
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('#confirmation-modal')).toBeHidden();
    await expect(date).toBeFocused();
    await expect(editor.locator('.date-error')).toHaveText('Month 13 does not exist.');
    // Cancel asks about the typed changes as before: discard them.
    await editor.getByRole('button', { name: 'Cancel' }).click();
    await page.locator('#confirm-discard-btn').click();
    await expect(editor).toBeHidden();
    // Opened again: an empty field, no sentence left from before.
    await modal.locator('#btn-add-event').click();
    await expect(editor).toBeVisible();
    await expect(date).toHaveValue('');
    await expect(editor.locator('.date-error')).toHaveCount(0);
    await expect(date).not.toHaveClass(/invalid/);
    await editor.getByRole('button', { name: 'Cancel' }).click();
    await modal.getByRole('button', { name: 'Cancel' }).click();

    await page.evaluate(() => window.Strom.UI.showAddSourceModal());
    const source = page.locator('#source-editor-modal');
    await expect(source).toBeVisible();
    await source.locator('#input-source-title').fill('Matrika Ostrovidov');
    const recorded = source.locator('#input-source-recorddate');
    const more = source.locator('#source-more');
    await more.locator('summary').click();
    await recorded.fill('31 Apr 1880');
    // Its part of the dialog closed again: Save opens it to show the field.
    await more.locator('summary').click();
    await expect(recorded).toBeHidden();
    await source.getByRole('button', { name: 'Save' }).click();
    await expect(more).toHaveJSProperty('open', true);
    await expect(page.locator('#confirmation-modal')).toBeHidden();
    await expect(recorded).toBeFocused();
    await expect(source.locator('.date-error')).toHaveText('31 April does not exist (at most 30 days).');
    // The record date's own hint steps aside while the sentence stands.
    await expect(source.locator('#source-recorddate-hint')).toBeHidden();
    const count = await page.evaluate(() => Object.keys(window.Strom.DataManager.getData().sources ?? {}).length);
    expect(count).toBe(0);
});

test('relationships: a wedding or divorce date that cannot be read keeps the dialog open, the field focused, nothing dropped (ověření 178 P2 N1)', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-06-15T10:00:00Z'));
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedSetting(page, 'language', 'en');
    await openApp(page);
    await seedTree(page, {
        karel: { firstName: 'Karel', lastName: 'Ostrovid', gender: 'male', birthDate: '1850', partners: ['berta'] },
        berta: { firstName: 'Berta', lastName: 'Ostrovidová', gender: 'female', birthDate: '1855' },
    }, 'Ostrovid', 'karel');
    const union = () => page.evaluate(() => {
        const u = Object.values(window.Strom.DataManager.getData().partnerships)[0] as { startDate?: string; endDate?: string };
        return { start: u.startDate ?? null, end: u.endDate ?? null };
    });
    await page.evaluate(() => window.Strom.UI.showRelationshipsPanel('karel' as never));
    const panel = page.locator('#relationships-modal');
    await expect(panel).toHaveClass(/active/);
    const wedding = panel.locator('.partnership-start-date').first();
    await wedding.fill('31. 4. 1878');
    await wedding.press('Tab');
    await expect(panel.locator('.date-error').first()).toHaveText('31 April does not exist (at most 30 days).');
    await panel.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('#confirmation-modal')).toBeHidden();
    await expect(panel).toHaveClass(/active/);
    await expect(wedding).toBeFocused();
    await expect(wedding).toHaveValue('31. 4. 1878');
    expect(await union()).toEqual({ start: null, end: null });

    // A date again: Save saves and closes.
    await wedding.fill('30. 4. 1878');
    await panel.getByRole('button', { name: 'Save' }).click();
    await expect(panel).not.toHaveClass(/active/);
    expect((await union()).start).toBe('1878-04-30');
});

test('shared event: a date that cannot be read is said under the field, Save keeps the editor and every copy (ověření 178 P2 N2)', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-06-15T10:00:00Z'));
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedSetting(page, 'language', 'en');
    await openApp(page);
    await seedTree(page, {
        karel: { firstName: 'Karel', lastName: 'Ostrovid', gender: 'male', birthDate: '1850', partners: ['berta'],
            events: [{ id: 'ev_c', type: 'census', date: '1880-12-31' }] },
        berta: { firstName: 'Berta', lastName: 'Ostrovidová', gender: 'female', birthDate: '1855' },
    }, 'Ostrovid', 'karel');
    await page.evaluate(() => {
        const ok = window.Strom.DataManager.saveSharedEvent('karel' as never, 'ev_c', { common: {}, own: new Map() as never, add: ['berta'] as never });
        if (!ok) throw new Error('not shared');
    });
    const dates = () => page.evaluate(() => ['karel', 'berta'].map(id =>
        ((window.Strom.DataManager.getPerson(id as never) as unknown as { events?: { type: string; date?: string }[] }).events ?? [])
            .find(e => e.type === 'census')?.date ?? null));
    expect(await dates()).toEqual(['1880-12-31', '1880-12-31']);
    await page.evaluate(() => window.Strom.UI.openEventEditorFor('karel' as never, 'ev_c'));
    const editor = page.locator('#event-editor-modal');
    await expect(editor).toHaveClass(/active/);
    await expect(editor.locator('.sw-row')).not.toHaveCount(0);
    const date = editor.locator('#input-event-date');
    await date.fill('31. 4. 1880');
    await date.press('Tab');
    await expect(editor.locator('.date-error')).toHaveText('31 April does not exist (at most 30 days).');
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('#confirmation-modal')).toBeHidden();
    await expect(editor).toHaveClass(/active/);
    await expect(date).toBeFocused();
    await expect(date).toHaveValue('31. 4. 1880');
    expect(await dates()).toEqual(['1880-12-31', '1880-12-31']);
});
