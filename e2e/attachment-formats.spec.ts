import { test, expect } from '@playwright/test';
import { openApp, createFirstPerson, cardAction, personModal } from './helpers.js';

/**
 * WebP, GIF and BMP are added as attachments like JPG and PNG: offered by the
 * file picker, kept as a JPEG the app shows (white under a transparent
 * picture). A TIFF, which the browser does not show, is refused as before.
 */

/** A 2×2 BMP of 24 bits, all red. */
function bmp(): Buffer {
    const b = Buffer.alloc(70);
    b.write('BM'); b.writeUInt32LE(70, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
    b.writeInt32LE(2, 18); b.writeInt32LE(2, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(16, 34);
    for (const at of [54, 57, 62, 65]) b[at + 2] = 255;
    return b;
}
/** A transparent 1×1 GIF. */
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

test('attachments: WebP, GIF and BMP are kept and shown; a TIFF is refused as before', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => window.Strom.UI.toggleAdvancedFields(true));
    await createFirstPerson(page, 'Jan', 'Novak');
    await cardAction(page, 'Jan', 'edit');
    const modal = personModal(page);
    const input = modal.locator('#input-attachment');
    await expect(input).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp,image/gif,image/bmp,application/pdf');
    const webp = Buffer.from(await page.evaluate(() => {
        const c = document.createElement('canvas');
        c.width = c.height = 4;
        const x = c.getContext('2d')!;
        x.fillStyle = '#f00';
        x.fillRect(0, 0, 4, 4);
        return c.toDataURL('image/webp').split(',')[1];
    }), 'base64');
    expect(webp.subarray(8, 12).toString()).toBe('WEBP');
    await input.setInputFiles([
        { name: 'scan.webp', mimeType: 'image/webp', buffer: webp },
        { name: 'scan.gif', mimeType: 'image/gif', buffer: GIF },
        { name: 'scan.bmp', mimeType: 'image/bmp', buffer: bmp() },
    ]);
    await expect(modal.locator('#attachments-list .attachment-row')).toHaveCount(3);
    // As the list shows them: the picture itself, by its first pixel.
    const shown = () => modal.locator('#attachments-list .attachment-row').evaluateAll(rows => rows.map(row => {
        const img = row.querySelector('img');
        const name = /scan\.\w+/.exec(row.textContent ?? '')?.[0] ?? '';
        if (!img?.complete || !img.naturalWidth) return `${name} -`;
        const c = document.createElement('canvas');
        c.width = c.height = 1;
        const x = c.getContext('2d')!;
        x.drawImage(img, 0, 0, 1, 1);
        const [r, g, b] = x.getImageData(0, 0, 1, 1).data;
        return `${name} ${r > 240 && g > 240 && b > 240 ? 'white' : r > 200 && g < 60 && b < 60 ? 'red' : `${r},${g},${b}`}`;
    }).sort());
    await expect.poll(shown).toEqual(['scan.bmp red', 'scan.gif white', 'scan.webp red']);
    expect(await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        return dm.personMedia(dm.getAllPersons()[0].id).map(a => a.mimeType);
    })).toEqual(['image/jpeg', 'image/jpeg', 'image/jpeg']);

    await input.setInputFiles({ name: 'scan.tiff', mimeType: 'image/tiff', buffer: Buffer.from('II*\0') });
    await expect(page.getByText('Unsupported file type. Use JPG, PNG, WebP, GIF, BMP or PDF.')).toBeVisible();
    await expect(modal.locator('#attachments-list .attachment-row')).toHaveCount(3);
});
