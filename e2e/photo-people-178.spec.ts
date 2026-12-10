import { test, expect, type Page } from '@playwright/test';
import { openApp, seedTree, personModal } from './helpers.js';

/**
 * Spec 178 §14: "Who is in the photo?" in an added picture's row → Link to…
 * with the person's family on top; a group photo's portrait crop starts 2×;
 * on a phone the header circle of a person without a portrait is "Add a photo".
 */

async function seed(page: Page): Promise<void> {
    await openApp(page);
    // Attachments are a research field — off by default (see advanced-fields.spec).
    await page.evaluate(() => window.Strom.UI.toggleAdvancedFields(true));
    await seedTree(page, {
        erik: { firstName: 'Erik', lastName: 'Berg', partners: ['rosa'] },
        rosa: { firstName: 'Rosa', lastName: 'Rossi', gender: 'female', partners: ['erik'] },
        david: { firstName: 'David', lastName: 'Berg', parents: ['erik', 'rosa'] },
        adam: { firstName: 'Adam', lastName: 'Ostrovid' },
    }, 'Berg');
}

/** A picture large enough to zoom into. */
async function picture(page: Page): Promise<Buffer> {
    const b64 = await page.evaluate(() => {
        const c = document.createElement('canvas');
        c.width = 1200;
        c.height = 800;
        const x = c.getContext('2d')!;
        x.fillStyle = '#2980b9';
        x.fillRect(0, 0, 600, 800);
        x.fillStyle = '#f1c40f';
        x.fillRect(600, 0, 600, 800);
        return c.toDataURL('image/png').split(',')[1];
    });
    return Buffer.from(b64, 'base64');
}

const edit = (page: Page, id: string) => page.evaluate((id) => window.Strom.UI.showEditPersonModal(id as never), id);

test.describe('Who is in the photo (desktop)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the opened row asks; + more people… opens Link to… with the family on top, the search drops the groups', async ({ page }) => {
        await seed(page);
        await edit(page, 'erik');
        const modal = personModal(page);
        await modal.locator('#input-attachment').setInputFiles({ name: 'svatba-1886.png', mimeType: 'image/png', buffer: await picture(page) });
        const who = modal.locator('.attachment-row.is-open .attachment-details-who');
        await expect(who).toHaveText('Who is in the photo? Erik Berg · + more people…');
        await who.getByRole('button', { name: '+ more people…' }).click();

        const dialog = page.locator('.mdlg-overlay .mdlg');
        await expect(dialog.locator('.mdlg-sub')).toHaveText('Who is in the photo?');
        const list = dialog.locator('.ppm-list');
        const sections = list.locator('.ppm-section');
        await expect(sections).toHaveText(['Family: Erik Berg', 'Whole tree']);
        // The family first (Erik already there, ticked and fixed), then the rest of the tree.
        const names = await list.locator('.ppm-section, .ppm-row').evaluateAll(els => els.map(e => e.classList.contains('ppm-section') ? `# ${e.textContent}` : e.querySelector('.ppm-name')!.textContent!.replace(/\s+/g, ' ').trim()));
        expect(names).toEqual(['# Family: Erik Berg', 'Erik Berg', 'Rosa Rossi', 'David Berg', '# Whole tree', 'Adam Ostrovid']);
        await expect(list.locator('.ppm-row[data-id="erik"] .ppm-check')).toBeDisabled();
        await dialog.locator('.ppm-search').fill('Ros');
        await expect(sections).toHaveCount(0);
        await dialog.locator('.ppm-search').fill('');
        await expect(sections).toHaveCount(2);

        await list.locator('.ppm-row[data-id="rosa"]').click();
        await dialog.getByRole('button', { name: 'Link (1 person)' }).click();
        await expect(dialog).toHaveCount(0);
        // The row stays open and names both now.
        await expect(who).toHaveText('Who is in the photo? Erik Berg, Rosa Rossi · + more people…');

        // Rosa's own portrait from the shared photo: the crop starts 2×.
        await modal.locator('.attachment-details-skip').click();
        const attId = await page.evaluate(() => window.Strom.DataManager.personMedia('rosa' as never)[0].id);
        await page.evaluate(() => window.Strom.UI.forceCloseModal());
        // Not awaited: the call ends with the editor.
        await page.evaluate((id) => { void window.Strom.UI.useAttachmentAsPortrait('rosa' as never, id); }, attId);
        const editor = page.locator('.pe-overlay');
        await expect(editor).toBeVisible();
        await expect(editor.locator('.pe-pct')).toHaveText('200 %');
    });
});

test.describe('Add a photo on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('the header circle of a person without a portrait is "Add a photo" with a camera badge; with a portrait it is a picture', async ({ page }) => {
        await seed(page);
        await edit(page, 'adam');
        const avatar = personModal(page).locator('#pm-avatar');
        await expect(avatar).toBeEnabled();
        await expect(avatar).toHaveAttribute('aria-label', 'Add a photo');
        const badge = avatar.locator('.pm-avatar-camera');
        await expect(badge).toBeVisible();
        const box = await badge.boundingBox();
        expect(Math.round(box!.width)).toBe(26);
        const chooser = page.waitForEvent('filechooser');
        await avatar.click();
        await (await chooser).setFiles({ name: 'adam.png', mimeType: 'image/png', buffer: await picture(page) });
        await page.locator('.pe-overlay').getByRole('button', { name: 'Done' }).click();
        await expect(avatar.locator('img')).toHaveCount(1);
        await expect(badge).toHaveCount(0);
        await expect(avatar).not.toHaveAttribute('aria-label', 'Add a photo');
    });
});
