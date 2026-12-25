import { test, expect, Page } from '@playwright/test';
import { openApp, cardAction, personModal, seedTree } from './helpers.js';

/**
 * A new person all at once (spec 200): the photo before the name, "Save and
 * continue" (the window goes on as the edit window, one undo step, Undo gives
 * the form back filled in), the same for a new relative, whose window opens
 * over the one it was added from. Invented family.
 */
const relation = (page: Page) => page.locator('#relation-modal');
const panel = (page: Page) => page.locator('#relationships-modal');
const goOn = (page: Page) => page.locator('#btn-save-continue');

async function start(page: Page): Promise<void> {
    await openApp(page);
    await seedTree(page, {
        lumir: { firstName: 'Lumír', lastName: 'Ostrovid', gender: 'male', birthDate: '1870' },
    }, 'Ostrovid', 'lumir');
}

async function addPerson(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showAddPersonModal());
    await expect(personModal(page)).toBeVisible();
}

async function png(page: Page): Promise<Buffer> {
    const b64 = await page.evaluate(() => {
        const c = document.createElement('canvas');
        c.width = 400; c.height = 300;
        const x = c.getContext('2d')!;
        x.fillStyle = '#2980b9'; x.fillRect(0, 0, 400, 300);
        x.fillStyle = '#c0392b'; x.fillRect(120, 60, 120, 150);
        return c.toDataURL('image/png').split(',')[1];
    });
    return Buffer.from(b64, 'base64');
}

async function choosePhoto(page: Page, circle: string): Promise<void> {
    const buffer = await png(page);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator(circle).click()]);
    await chooser.setFiles({ name: 'portrait.png', mimeType: 'image/png', buffer });
    await page.locator('.pe-overlay').getByRole('button', { name: 'Done' }).click();
    await expect(page.locator('.pe-overlay')).toHaveCount(0);
}

const tree = (page: Page) => page.evaluate(() => {
    const d = window.Strom.DataManager.getData();
    return Object.values(d.persons).map(p => ({
        id: p.id as string, name: `${p.firstName} ${p.lastName}`.trim(), photo: !!p.photo, notes: p.notes ?? '', birth: p.birthDate ?? '',
        unions: p.partnerships.length, parents: p.parentIds.length, attachments: window.Strom.DataManager.personMedia(p.id).length,
    }));
});
const names = async (page: Page) => (await tree(page)).map(p => p.name).sort();
const undo = (page: Page) => page.evaluate(() => window.Strom.UI.performUndo());

test('K1.1 the photo is chosen, changed and removed before a name; Cancel leaves nothing', async ({ page }) => {
    await start(page);
    await addPerson(page);
    const circle = page.locator('#pm-avatar');
    await expect(circle).toHaveAttribute('aria-label', 'Add a photo');
    await expect(circle.locator('.pm-avatar-camera')).toBeVisible();
    expect(await circle.evaluate(e => getComputedStyle(e).borderRadius)).toBe('50%');
    await choosePhoto(page, '#pm-avatar');
    await expect(circle.locator('img')).toBeVisible();
    await expect(circle).toHaveAttribute('aria-label', 'Change photo');
    // Changed, then removed.
    await choosePhoto(page, '#pm-avatar');
    await expect(circle.locator('img')).toBeVisible();
    await page.locator('#expand-details').click();
    await page.locator('#photo-remove-btn').click();
    await expect(circle.locator('img')).toHaveCount(0);
    await expect(circle.locator('.pm-avatar-camera')).toBeVisible();
    await choosePhoto(page, '#pm-avatar');
    await personModal(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('#confirmation-modal')).toContainText('photo');
    await page.locator('#confirmation-modal').getByRole('button', { name: /Discard|Yes/ }).click();
    await expect(personModal(page)).toBeHidden();
    expect(await names(page)).toEqual(['Lumír Ostrovid']);
});

test('a picture dropped on the circle opens the portrait editor; the header says so meanwhile', async ({ page }) => {
    await start(page);
    await addPerson(page);
    const b64 = (await png(page)).toString('base64');
    const dt = await page.evaluateHandle((b) => {
        const bytes = Uint8Array.from(atob(b), c => c.charCodeAt(0));
        const d = new DataTransfer();
        d.items.add(new File([bytes], 'x.png', { type: 'image/png' }));
        return d;
    }, b64);
    const circle = page.locator('#pm-avatar');
    await circle.dispatchEvent('dragenter', { dataTransfer: dt });
    await expect(circle).toHaveClass(/is-drop/);
    await expect(page.locator('#modal-title')).toHaveText('Drop for a portrait');
    await circle.dispatchEvent('dragleave', { dataTransfer: dt });
    await expect(circle).not.toHaveClass(/is-drop/);
    await expect(page.locator('#modal-title')).toBeHidden();
    await circle.dispatchEvent('drop', { dataTransfer: dt });
    await page.locator('.pe-overlay').getByRole('button', { name: 'Done' }).click();
    await expect(circle.locator('img')).toBeVisible();
});

test('K2.1, K2.4 Save and continue: the same window edits the saved person; Undo gives the whole form back, saved again it is one person', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await start(page);
    await addPerson(page);
    await choosePhoto(page, '#pm-avatar');
    await page.locator('#input-firstname').fill('Radoslava');
    await page.locator('#input-lastname').fill('Velhornová');
    await page.locator('#input-birthdate').fill('1875');
    await goOn(page).click();
    await expect(personModal(page)).toBeVisible();
    await expect(page.locator('#pm-saved-note')).toBeVisible();
    await expect(page.locator('#pm-saved-status')).toContainText('Radoslava Velhornová');
    // The check of the last keystroke does not find the person just saved as a double of itself.
    await page.waitForTimeout(600);
    await expect(page.locator('#duplicate-suggest-person')).toBeHidden();
    await expect(goOn(page)).toBeHidden();
    await expect(page.locator('#input-firstname')).toHaveValue('Radoslava');
    await expect(page.locator('#pm-avatar img')).toBeVisible();
    await expect(page.locator('#pm-relations-section')).toBeVisible();
    // The content did not move, the focus is on something the saved person can have.
    expect(await page.locator('#person-modal .modal-content').evaluate(e => e.scrollTop)).toBe(0);
    expect(await page.evaluate(() => document.activeElement?.closest('#person-modal') !== null)).toBe(true);
    expect((await tree(page)).find(p => p.name === 'Radoslava Velhornová')).toMatchObject({ photo: true, birth: '1875', attachments: 1 });

    // Something more typed, then the step taken back in the header: nothing typed is lost.
    await page.locator('#input-notes').fill('from the chronicle');
    await page.locator('#pm-undo-link').click();
    await expect(goOn(page)).toBeVisible();
    await expect(page.locator('#pm-saved-note')).toBeHidden();
    expect(await names(page)).toEqual(['Lumír Ostrovid']);
    await expect(page.locator('#input-firstname')).toHaveValue('Radoslava');
    await expect(page.locator('#input-lastname')).toHaveValue('Velhornová');
    await expect(page.locator('#input-birthdate')).toHaveValue('1875');
    await expect(page.locator('#input-notes')).toHaveValue('from the chronicle');
    await expect(page.locator('#pm-avatar img')).toBeVisible();

    await page.locator('#btn-save').click();
    await expect(personModal(page)).toBeHidden();
    expect((await tree(page)).filter(p => p.name === 'Radoslava Velhornová')).toMatchObject([{ photo: true, notes: 'from the chronicle', attachments: 1 }]);
    await undo(page);
    expect(await names(page)).toEqual(['Lumír Ostrovid']);
});

test('K2.1 what is typed after it is a step of its own; the close shows the person, Undo in the header is gone after another step', async ({ page }) => {
    await start(page);
    await addPerson(page);
    await page.locator('#input-firstname').fill('Bořivoj');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(page.locator('#pm-undo-link')).toBeVisible();
    await page.locator('#input-notes').fill('a miller');
    await page.locator('#btn-save').click();
    await expect(personModal(page)).toBeHidden();
    await expect(page.locator('.person-card').filter({ hasText: 'Bořivoj' })).toBeVisible();
    await undo(page);
    expect((await tree(page)).find(p => p.name === 'Bořivoj')).toMatchObject({ notes: '' });
    await undo(page);
    expect(await names(page)).toEqual(['Lumír Ostrovid']);
});

test('K2.4 an undo from outside, a tree switched under the window: the window stays usable', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await start(page);
    await addPerson(page);
    await page.locator('#input-firstname').fill('Bořivoj');
    await goOn(page).click();
    await expect(page.locator('#pm-saved-note')).toBeVisible();
    await undo(page);
    await expect(goOn(page)).toBeVisible();
    await expect(page.locator('#input-firstname')).toHaveValue('Bořivoj');
    await goOn(page).click();
    await expect(page.locator('#pm-saved-note')).toBeVisible();
    await seedTree(page, { jiny: { firstName: 'Svatobor', lastName: 'Jinošický', gender: 'male' } }, 'Jinošický', 'jiny');
    await page.evaluate(() => window.Strom.UI.personModalTreeChanged());
    if (await personModal(page).isVisible()) await expect(page.locator('#input-firstname')).toHaveValue('Bořivoj');
    expect(await names(page)).toEqual(['Svatobor Jinošický']);
    expect(errors).toEqual([]);
});

test('K2.2 no name: refused as with Save; a likely duplicate is offered', async ({ page }) => {
    await start(page);
    await addPerson(page);
    await page.locator('#input-birthdate').fill('1870');
    await goOn(page).click();
    await expect(page.locator('#pm-saved-note')).toBeHidden();
    expect(await names(page)).toEqual(['Lumír Ostrovid']);
    const ok = page.locator('.modal-overlay.active').getByRole('button', { name: 'OK' });
    if (await ok.count()) await ok.click();
    await page.locator('#input-firstname').fill('Lumír');
    await page.locator('#input-lastname').fill('Ostrovid');
    await expect(page.locator('#duplicate-suggest-person')).toBeVisible();
});

test('K2.3 the quick way is the same: name, year, Enter on Save; Enter in a field goes on to the next', async ({ page }) => {
    await start(page);
    await addPerson(page);
    await expect(page.locator('#input-firstname')).toBeFocused();
    await page.keyboard.type('Bořivoj');
    await page.keyboard.press('Enter');
    await expect(page.locator('#input-lastname')).toBeFocused();
    await page.locator('#input-birthdate').fill('1890');
    await page.locator('#btn-save').focus();
    await page.keyboard.press('Enter');
    await expect(personModal(page)).toBeHidden();
    expect((await tree(page)).find(p => p.name === 'Bořivoj')).toMatchObject({ birth: '1890' });
});

test('a saved person\'s window is as before; a deletion called off keeps editing the same person', async ({ page }) => {
    await start(page);
    await cardAction(page, 'Lumír', 'edit');
    await expect(goOn(page)).toBeHidden();
    await expect(page.locator('#pm-saved-note')).toBeHidden();
    await expect(personModal(page)).toContainText('No attachments yet');
    await page.getByRole('button', { name: 'Delete person…' }).click();
    await page.locator('#confirmation-modal').getByRole('button', { name: /Cancel/ }).click();
    await expect(page.locator('#confirmation-modal')).toBeHidden();
    await expect(personModal(page)).toBeVisible();
    await page.locator('#input-notes').fill('still himself');
    await page.locator('#btn-save').click();
    await expect(personModal(page)).toBeHidden();
    expect(await tree(page)).toMatchObject([{ name: 'Lumír Ostrovid', notes: 'still himself' }]);
});

test('K3.1 Add and continue: partner with a photo and the wedding in one undo step, then the partner\'s window', async ({ page }) => {
    await start(page);
    await cardAction(page, 'Lumír', 'partner');
    await choosePhoto(page, '#rel-avatar');
    await expect(page.locator('#rel-avatar img')).toBeVisible();
    await page.locator('#rel-firstname').fill('Radoslava');
    await page.locator('#rel-marriage-date').fill('1895');
    await page.locator('#rel-submit-continue').click();
    await expect(relation(page)).toBeHidden();
    await expect(personModal(page)).toBeVisible();
    await expect(page.locator('#pm-name')).toContainText('Radoslava');
    await expect(page.locator('#pm-saved-note')).toBeVisible();
    expect((await tree(page)).find(p => p.name.startsWith('Radoslava'))).toMatchObject({ photo: true, unions: 1, attachments: 1 });
    expect(await page.evaluate(() => Object.values(window.Strom.DataManager.getData().partnerships).map(u => u.startDate))).toEqual(['1895']);
    // Taken back: one step, and the short window comes back as it was filled in.
    await page.locator('#pm-undo-link').click();
    await expect(relation(page)).toBeVisible();
    await expect(personModal(page)).toBeHidden();
    await expect(page.locator('#rel-firstname')).toHaveValue('Radoslava');
    await expect(page.locator('#rel-marriage-date')).toHaveValue('1895');
    await expect(page.locator('#rel-avatar img')).toBeVisible();
    expect(await tree(page)).toMatchObject([{ name: 'Lumír Ostrovid', unions: 0 }]);
    // Linking an existing person has neither the photo nor the button.
    await page.locator('#rel-submit-btn').click();
    await expect(relation(page)).toBeHidden();
    expect((await tree(page)).filter(p => p.photo)).toHaveLength(1);
});

/** Lumír's window with a note typed → his relationships → Add child, filled in. */
async function childFromPanel(page: Page): Promise<void> {
    await start(page);
    await cardAction(page, 'Lumír', 'edit');
    await page.locator('#input-notes').fill('typed and not saved');
    await page.locator('#link-relationships').click();
    await expect(panel(page)).toBeVisible();
    await page.locator('#relationships-content .rel-add-btn[data-rel-type="child"]').click();
    await page.locator('#rel-firstname').fill('Bořivoj');
    await page.locator('#rel-submit-continue').click();
    await expect(page.locator('#pm-name')).toContainText('Bořivoj');
    await expect(panel(page)).toBeHidden();
}

test('§5 the window it was added from comes back: the panel, then the person with what was typed', async ({ page }) => {
    await childFromPanel(page);
    await page.locator('#input-notes').fill('the child');
    await page.locator('#btn-save').click();
    await expect(personModal(page)).toBeHidden();
    await expect(panel(page)).toBeVisible();
    await expect(page.locator('#relationships-content')).toContainText('Bořivoj');
    await page.keyboard.press('Escape');
    await expect(personModal(page)).toBeVisible();
    await expect(page.locator('#pm-name')).toContainText('Lumír');
    await expect(page.locator('#input-notes')).toHaveValue('typed and not saved');
    await expect(page.locator('#pm-saved-note')).toBeHidden();
    await page.locator('#btn-save').click();
    await expect(personModal(page)).toBeHidden();
    const t = await tree(page);
    expect(t.find(p => p.name.startsWith('Lumír'))).toMatchObject({ notes: 'typed and not saved' });
    expect(t.find(p => p.name.startsWith('Bořivoj'))).toMatchObject({ notes: 'the child', parents: 2 });
});

test('§5 Undo in the child\'s window goes back to the short form over the panel; Cancel all the way loses nothing typed before', async ({ page }) => {
    await childFromPanel(page);
    await page.locator('#pm-undo-link').click();
    await expect(relation(page)).toBeVisible();
    await expect(page.locator('#rel-firstname')).toHaveValue('Bořivoj');
    expect(await names(page)).toEqual(['Lumír Ostrovid']);
    await page.locator('#rel-submit-btn').click();
    await expect(relation(page)).toBeHidden();
    await expect(panel(page)).toBeVisible();
    await expect(page.locator('#relationships-content')).toContainText('Bořivoj');
    await panel(page).getByRole('button', { name: /Save|Done/ }).first().click();
    await expect(personModal(page)).toBeVisible();
    await expect(page.locator('#input-notes')).toHaveValue('typed and not saved');
    expect(await names(page)).toEqual(['?', 'Bořivoj Ostrovid', 'Lumír Ostrovid']);
});

test('§5 Escape in the child\'s window goes back one window, not out of all', async ({ page }) => {
    await childFromPanel(page);
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeVisible();
    await expect(personModal(page)).toBeHidden();
    expect(await names(page)).toEqual(['?', 'Bořivoj Ostrovid', 'Lumír Ostrovid']);
});

test('the child form keeps Ctrl/⌘+Enter for Add and another', async ({ page }) => {
    await start(page);
    await cardAction(page, 'Lumír', 'child');
    await page.locator('#rel-firstname').fill('Bořivoj');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(relation(page)).toBeVisible();
    await expect(page.locator('#rel-firstname')).toHaveValue('');
    await expect(personModal(page)).toBeHidden();
    expect(await names(page)).toEqual(['?', 'Bořivoj Ostrovid', 'Lumír Ostrovid']);
});

for (const width of [1440, 820, 390]) {
    test(`the new buttons fit in every language (${width})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await start(page);
        for (const lang of ['cs', 'en', 'de', 'pl']) {
            await page.evaluate(l => window.Strom.UI.setLanguage(l as 'cs'), lang);
            await addPerson(page);
            const over = (sel: string) => page.locator(sel).evaluate(b => ({
                box: b.scrollWidth - b.clientWidth,
                btns: [...b.querySelectorAll<HTMLElement>('button')].filter(x => x.offsetParent && !x.classList.contains('pm-avatar') && x.scrollWidth > x.clientWidth + 1).map(x => x.id),
            }));
            expect(await over('#person-modal .pm-footer'), lang).toEqual({ box: 0, btns: [] });
            expect(await over('#person-modal .pm-header'), lang).toEqual({ box: 0, btns: [] });
            await page.evaluate(() => window.Strom.UI.forceCloseModal());
            await cardAction(page, 'Lumír', 'child');
            await expect(relation(page)).toBeVisible();
            expect(await over('#relation-modal .buttons'), lang).toEqual({ box: 0, btns: [] });
            await page.evaluate(() => window.Strom.UI.closeRelationModal());
        }
    });
}
