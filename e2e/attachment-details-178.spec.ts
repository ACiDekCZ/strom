import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { openApp, createFirstPerson, cardAction, personModal } from './helpers.js';

/**
 * Spec 178 §13: an added file's row opens for its title, kind (from the file)
 * and note — Skip / Done, Enter = Done, Esc = Skip, several files in turn; a
 * portrait chosen in the person dialog is saved at once (one undo step, kept
 * by Cancel, taken back by Undo).
 */

async function openPerson(page: Page): Promise<void> {
    await openApp(page);
    // Attachments are a research field — off by default (see advanced-fields.spec).
    await page.evaluate(() => window.Strom.UI.toggleAdvancedFields(true));
    await createFirstPerson(page, 'Erik', 'Ostrovid');
    await cardAction(page, 'Erik', 'edit');
}

const stored = (page: Page) => page.evaluate(() => {
    const p = window.Strom.DataManager.getAllPersons()[0];
    const files = window.Strom.DataManager.personMedia(p.id);
    return { photo: !!p.photo, files: files.map(a => ({ name: a.name, title: a.title ?? '', kind: a.kind ?? '', note: a.note ?? '' })), source: p.photoSource?.attachmentId ?? null };
});

test('an added picture opens its row: title focused, Photo from the file, Enter saves as one undo step', async ({ page }) => {
    await openPerson(page);
    const modal = personModal(page);
    await modal.locator('#input-attachment').setInputFiles('e2e/fixtures/avatar.png');
    const row = modal.locator('.attachment-row.is-open');
    await expect(row).toHaveCount(1);
    const details = row.locator('.attachment-details');
    await expect(details.locator('.mat-edit-title')).toBeFocused();
    await expect(details.locator('.mat-edit-kind-opt[data-kind="photo"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(details.locator('.mat-edit-kind-note')).toHaveText('from the file');
    // The date waits behind "+ date".
    await expect(details.locator('.mat-edit-date')).toBeHidden();
    await expect(details.getByRole('button', { name: '+ date' })).toBeVisible();

    await details.locator('.mat-edit-title').fill('Wedding before the church');
    await details.locator('.mat-edit-title').press('Enter');
    await expect(modal.locator('.attachment-row.is-open')).toHaveCount(0);
    expect((await stored(page)).files).toEqual([{ name: 'avatar.png', title: 'Wedding before the church', kind: 'photo', note: '' }]);
    // One step: the pill names it, Undo takes the details back and leaves the file.
    await expect(page.locator('.undo-toast.show')).toContainText('details of the attachment Wedding before the church');
    await page.evaluate(() => window.Strom.UI.performUndo());
    expect((await stored(page)).files).toEqual([{ name: 'avatar.png', title: '', kind: '', note: '' }]);
});

test('two files at once open one after another; Esc skips, a PDF is a Document', async ({ page }) => {
    await openPerson(page);
    const modal = personModal(page);
    const pdf = { name: 'sample.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') };
    const png = { name: 'avatar.png', mimeType: 'image/png', buffer: readFileSync('e2e/fixtures/avatar.png') };
    await modal.locator('#input-attachment').setInputFiles([png, pdf]);
    await expect(modal.locator('#attachments-list .attachment-row')).toHaveCount(2);
    const open = modal.locator('.attachment-row.is-open');
    await expect(open).toHaveCount(1);
    await expect(open).toContainText('avatar.png');
    await open.locator('.mat-edit-title').press('Escape');
    // The person dialog stays; the second file's row opens.
    await expect(modal).toBeVisible();
    await expect(open).toContainText('sample.pdf');
    await expect(open.locator('.mat-edit-kind-opt[data-kind="document"]')).toHaveAttribute('aria-pressed', 'true');
    await open.locator('.mat-edit-note').fill('Baptism record');
    await open.getByRole('button', { name: 'Done' }).click();
    await expect(open).toHaveCount(0);
    expect((await stored(page)).files).toEqual([
        { name: 'avatar.png', title: '', kind: '', note: '' },
        { name: 'sample.pdf', title: '', kind: 'document', note: 'Baptism record' },
    ]);
});

test('a portrait chosen in the dialog is saved at once: Cancel keeps it, Undo takes it back', async ({ page }) => {
    await openPerson(page);
    const modal = personModal(page);
    await modal.locator('#input-photo').setInputFiles('e2e/fixtures/avatar.png');
    await page.locator('.pe-overlay').getByRole('button', { name: 'Done' }).click();
    await expect(page.locator('.pe-overlay')).toHaveCount(0);
    // Written before any Save: the attachment, the portrait and its crop in one step.
    const now = await stored(page);
    expect(now.photo).toBe(true);
    expect(now.files.map(f => f.name)).toEqual(['avatar.png']);
    expect(now.source).not.toBeNull();
    await expect(page.locator('.undo-toast.show')).toContainText('portrait of Erik Ostrovid');
    await expect(modal.locator('.photo-saved')).toContainText('Portrait saved');
    await expect(modal.locator('.photo-saved-hint')).toHaveText('as the attachment avatar.png; the crop can be changed');

    // Closing the dialog asks nothing and keeps the portrait.
    await page.evaluate(() => window.Strom.UI.closeModal());
    await expect(modal).toBeHidden();
    await expect(page.locator('#confirmation-modal.active')).toHaveCount(0);
    expect((await stored(page)).photo).toBe(true);

    // Undo: the portrait and its attachment go as one.
    const undone = await page.evaluate(() => window.Strom.DataManager.undo()?.description);
    expect(undone).toBe('portrait of Erik Ostrovid');
    const after = await stored(page);
    expect(after.photo).toBe(false);
    expect(after.files).toEqual([]);
});

test('Undo while the dialog is open takes the saved portrait out of its preview', async ({ page }) => {
    await openPerson(page);
    const modal = personModal(page);
    await modal.locator('#input-photo').setInputFiles('e2e/fixtures/avatar.png');
    await page.locator('.pe-overlay').getByRole('button', { name: 'Done' }).click();
    await expect(modal.locator('#photo-preview img')).toHaveCount(1);
    await page.evaluate(() => window.Strom.UI.performUndo());
    await expect(modal.locator('#photo-preview img')).toHaveCount(0);
    await expect(modal.locator('.photo-saved')).toHaveCount(0);
    // Save afterwards writes no portrait back.
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal).toBeHidden();
    expect((await stored(page)).photo).toBe(false);
});
