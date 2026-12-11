import { test, expect, Page } from '@playwright/test';
import { openApp, createFirstPerson, card, cardAction, addRelation, fillPerson, pickGender, focusViaSearch } from './helpers.js';

function realPersonCount(page: Page): Promise<number> {
    return page.evaluate(() =>
        Object.values(window.Strom.DataManager.getData().persons)
            .filter((p: { isPlaceholder?: boolean }) => !p.isPlaceholder).length
    );
}

async function janId(page: Page): Promise<string> {
    const id = await card(page, 'Jan').getAttribute('data-id');
    if (!id) throw new Error('Jan has no data-id');
    return id;
}

test('adding a sibling via the context menu renders the new card', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');

    await cardAction(page, 'Jan', 'sibling');
    const modal = page.locator('#relation-modal');
    await expect(modal).toBeVisible();
    await modal.locator('#rel-firstname').fill('Anna');
    await modal.locator('#rel-lastname').fill('Novak');
    await pickGender(modal, 'female');
    await modal.locator('#rel-submit-btn').click();
    await expect(modal).toBeHidden();

    await expect(card(page, 'Anna')).toBeVisible();
});

test('linking an existing person as a partner creates no duplicate', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    // A second, unrelated person to link later.
    await page.evaluate(() => window.Strom.UI.showAddPersonModal());
    await fillPerson(page, 'Marie', 'Svoboda', { gender: 'female' });
    // A person on their own shows once added (spec 178 §12): the view focuses on them; back to Jan.
    await focusViaSearch(page, 'Jan');
    expect(await realPersonCount(page)).toBe(2);

    // Add partner to Jan, but link the EXISTING Marie instead of creating a new one.
    await cardAction(page, 'Jan', 'partner');
    const modal = page.locator('#relation-modal');
    await expect(modal).toBeVisible();
    await modal.locator('#toggle-link-mode').click();
    await modal.locator('#existing-person-picker .person-picker-input').fill('Marie');
    await modal.locator('#existing-person-picker .person-picker-item', { hasText: 'Marie' }).first().click();
    await modal.locator('#rel-submit-btn').click();
    await expect(modal).toBeHidden();

    // No new person was created; Jan and Marie are now a couple.
    expect(await realPersonCount(page)).toBe(2);
    await cardAction(page, 'Jan', 'focus');
    await expect(card(page, 'Marie')).toBeVisible();
});

test('partnership status and note can be changed and a partnership removed', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novak', 'female');

    // Open the relationships panel for Jan and mark the union divorced with a note.
    const id = await janId(page);
    await page.evaluate((pid) => window.Strom.UI.showRelationshipsPanel(pid), id);
    const panel = page.locator('#relationships-modal');
    await expect(panel).toBeVisible();
    await panel.locator('.rel-status-select').first().selectOption('divorced');
    await panel.locator('.partnership-note').first().fill('Divorced in 1960');
    await page.evaluate(() => window.Strom.UI.saveRelationships());
    await expect(panel).toBeHidden();

    // Reopen: the changes persisted.
    await page.evaluate((pid) => window.Strom.UI.showRelationshipsPanel(pid), id);
    await expect(panel).toBeVisible();
    await expect(panel.locator('.rel-status-select').first()).toHaveValue('divorced');
    await expect(panel.locator('.partnership-note').first()).toHaveValue('Divorced in 1960');

    // Remove the partnership.
    await panel.locator('.rel-remove-btn[data-rel-type="partner"]').first().click();
    await page.evaluate(() => window.Strom.UI.saveRelationships());
    await expect(panel).toBeHidden();

    const partnerships = await page.evaluate(() => Object.keys(window.Strom.DataManager.getData().partnerships).length);
    expect(partnerships).toBe(0);
});

test('removing a partnership with a couple photo asks first and says the photo goes, one without a photo goes at once', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novak', 'female');
    const id = await janId(page);
    const unionCount = (): Promise<number> => page.evaluate(() => Object.keys(window.Strom.DataManager.getData().partnerships).length);
    // The couple's photo (spec 107): a tiny JPEG is enough for the question.
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const union = Object.values(dm.getData().partnerships)[0] as { id: string };
        dm.updatePartnership(union.id as never, { photo: 'data:image/jpeg;base64,/9j/2Q==', photoOriginalName: 'svatba.jpg' });
    });

    await page.evaluate((pid) => window.Strom.UI.showRelationshipsPanel(pid), id);
    const panel = page.locator('#relationships-modal');
    await expect(panel).toBeVisible();
    const confirm = page.locator('#confirmation-modal');
    await panel.locator('.rel-remove-btn[data-rel-type="partner"]').first().click();
    await expect(confirm).toBeVisible();
    await expect(confirm.locator('#confirm-title')).toHaveText('Remove the partnership of Jan Novak and Marie Novak?');
    await expect(confirm.locator('.confirm-note')).toHaveText('The couple’s photo goes with it. Portraits made from it stay.');
    // The note has no label of its own.
    await expect(confirm.locator('.confirm-note .research-sync-tag')).toHaveCount(0);
    await confirm.locator('#confirm-cancel-btn').click();
    await expect(confirm).toBeHidden();
    expect(await unionCount()).toBe(1);

    await panel.locator('.rel-remove-btn[data-rel-type="partner"]').first().click();
    await expect(confirm).toBeVisible();
    await confirm.locator('#confirm-ok-btn').click();
    await expect.poll(unionCount).toBe(0);
    // Then today's question about the partner left without anyone: kept.
    await expect(confirm.locator('#confirm-title')).toHaveText('Delete Marie Novak?');
    await confirm.locator('#confirm-cancel-btn').click();
    await page.evaluate(() => window.Strom.UI.saveRelationships());
    await expect(panel).toBeHidden();

    // Without a photo: removed at once, as before (only the question about the partner left alone follows).
    await addRelation(page, 'Jan', 'partner', 'Eva', 'Novak', 'female');
    await page.evaluate((pid) => window.Strom.UI.showRelationshipsPanel(pid), id);
    await expect(panel).toBeVisible();
    await panel.locator('.rel-remove-btn[data-rel-type="partner"]').first().click();
    await expect.poll(unionCount).toBe(0);
    await expect(confirm.locator('#confirm-title')).toHaveText('Delete Eva Novak?');
    await confirm.locator('#confirm-cancel-btn').click();
});

test('a partnership date typed in cs keeps the locale form after the panel refreshes and saves as ISO', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novak', 'female');
    await page.evaluate(() => window.Strom.UI.setLanguage('cs'));

    const id = await janId(page);
    await page.evaluate((pid) => window.Strom.UI.showRelationshipsPanel(pid), id);
    const panel = page.locator('#relationships-modal');
    await expect(panel).toBeVisible();
    await panel.locator('.partnership-start-date').first().fill('15.5.1880');
    await panel.locator('.partnership-start-date').first().dispatchEvent('change');
    await panel.locator('.rel-status-select').first().selectOption('divorced');
    await panel.locator('.partnership-end-date').first().fill('3.2.1901');
    await panel.locator('.partnership-end-date').first().dispatchEvent('change');

    // A structural change rebuilds the panel and puts the pending values back.
    await page.evaluate(() => window.Strom.UI.refreshRelationshipsPanel());
    await expect(panel.locator('.partnership-start-date').first()).toHaveValue('15.5.1880');
    await expect(panel.locator('.partnership-end-date').first()).toHaveValue('3.2.1901');

    await page.evaluate(() => window.Strom.UI.saveRelationships());
    await expect(panel).toBeHidden();
    const p = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().partnerships)[0]);
    expect(p.startDate).toBe('1880-05-15');
    expect(p.endDate).toBe('1901-02-03');
});
