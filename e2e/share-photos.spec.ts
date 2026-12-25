import { test, expect, Page, TestInfo } from '@playwright/test';
import { statSync } from 'fs';
import { openApp, createFirstPerson, waitForPersist, choosePrivacyIn } from './helpers.js';

/**
 * Spec 179 K4.1, a smaller file to send: the share dialog's row "Photos"
 * (Smaller · Full size · No photos, remembered), the size line under it
 * (no photos: smaller), the warning over 25 MB with its ways out, and the
 * file itself: smaller photos make a smaller file. Dialog at 390.
 */

test.describe.configure({ timeout: 120_000 });

/** A 3000×2000 photo of noise (hard to pack: a few MB) as Arnošt's portrait's original. */
async function addBigPhoto(page: Page): Promise<number> {
    return page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const p = Object.values(dm.getData().persons)[0] as { id: string };
        const c = document.createElement('canvas');
        c.width = 3000; c.height = 2000;
        const x = c.getContext('2d')!;
        const img = x.createImageData(3000, 2000);
        let s = 12345;
        for (let i = 0; i < img.data.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; img.data[i] = i % 4 === 3 ? 255 : s & 0xff; }
        x.putImageData(img, 0, 0);
        const original = c.toDataURL('image/jpeg', 0.92);
        const q = document.createElement('canvas');
        q.width = 256; q.height = 256;
        q.getContext('2d')!.drawImage(c, 0, 0, 2000, 2000, 0, 0, 256, 256);
        const portrait = q.toDataURL('image/jpeg', 0.8);
        const att = dm.addAttachment(p.id as never, { name: 'mlyn-1911.jpg', mimeType: 'image/jpeg', dataUrl: original, sizeBytes: Math.round(original.length * 0.75) })!;
        dm.updatePerson(p.id as never, { photo: portrait, photoSource: { attachmentId: att.id, region: { x: 0, y: 0, w: 2 / 3, h: 1 } } } as never);
        return original.length;
    });
}

async function openShareDialog(page: Page) {
    await page.evaluate(() => window.Strom.UI.showShareDialog());
    const share = page.locator('#share-modal');
    await expect(share).toBeVisible();
    return share;
}

/** The size line's total ("about 19.8 MB") in MB. */
async function totalMb(share: ReturnType<Page['locator']>): Promise<number> {
    const line = share.locator('#share-photos-section [data-sh-size]');
    await expect(line).toBeVisible();
    await expect(line).not.toHaveText(/calculat|count/i);
    const total = await line.locator('b').textContent();
    const m = /([\d.]+) (MB|kB)/.exec(total ?? '');
    expect(m, `size in "${total}"`).not.toBeNull();
    return m![2] === 'MB' ? Number(m![1]) : Number(m![1]) / 1024;
}

async function download(page: Page, share: ReturnType<Page['locator']>, testInfo: TestInfo, name: string): Promise<number> {
    await choosePrivacyIn(share, '#share-privacy-section', 'full');
    const [file] = await Promise.all([
        page.waitForEvent('download'),
        share.getByRole('button', { name: 'Create file to send' }).click(),
    ]);
    const path = testInfo.outputPath(name);
    await file.saveAs(path);
    await expect(share).toBeHidden();
    return statSync(path).size;
}

test('179 K4.1: photos smaller by default, the size line and the 25 MB warning, the smaller file (390)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page);
    await createFirstPerson(page, 'Arnošt', 'Mlynář');
    await waitForPersist(page, 'Arnošt');
    const photoChars = await addBigPhoto(page);
    expect(photoChars).toBeGreaterThan(2.5 * 1024 * 1024);

    const share = await openShareDialog(page);
    const row = share.locator('#share-photos-section');
    const seg = row.getByRole('radiogroup', { name: 'Photos' });
    await expect(seg).toBeVisible();
    await expect(seg.getByRole('button', { name: 'Smaller' })).toHaveAttribute('aria-pressed', 'true');
    await expect(seg.getByRole('button', { name: 'Full size' })).toHaveAttribute('aria-pressed', 'false');
    await expect(row.locator('[data-sh-size]')).toHaveAttribute('aria-live', 'polite');

    // At 390 the row is full width, three equal parts.
    const cells = await seg.locator('button').evaluateAll(bs => bs.map(b => b.getBoundingClientRect().width));
    const segBox = (await seg.boundingBox())!;
    const dialogBox = (await share.locator('.modal').boundingBox())!;
    expect(segBox.width).toBeGreaterThan(dialogBox.width * 0.7);
    expect(Math.max(...cells) - Math.min(...cells)).toBeLessThan(2);
    expect(await share.locator('.modal').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

    // Smaller: its size and count. The app itself is close to 20 MB, not far
    // under the real 25 MB mark, and grows with every release (its help above all), so the warning
    // size is put 1 MB over the smaller file here: Smaller stays under it,
    // Full size goes over it.
    const small = await totalMb(share);
    await expect(row.locator('[data-sh-size]')).toContainText('1 photo');
    await page.evaluate(mb => { (globalThis as { __STROM_SHARE_WARN_BYTES?: number }).__STROM_SHARE_WARN_BYTES = Math.round(mb * 1024 * 1024); }, small + 1);

    // Full size: more, over the warning size: the warning with its ways out.
    await seg.getByRole('button', { name: 'Full size' }).click();
    await expect(seg.getByRole('button', { name: 'Full size' })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => totalMb(share)).toBeGreaterThan(small + 2);
    const warn = row.locator('[data-sh-warn]');
    await expect(warn).toBeVisible();
    await expect(warn).toContainText('e-mail may not carry it');
    await expect(warn.getByRole('button', { name: 'Make photos smaller' })).toBeVisible();
    await expect(warn.getByRole('button', { name: 'No photos' })).toBeVisible();

    // Make photos smaller (through the warning): Smaller again, under the warning size, no warning.
    await warn.getByRole('button', { name: 'Make photos smaller' }).click();
    await expect(seg.getByRole('button', { name: 'Smaller' })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => totalMb(share)).toBeLessThan(small + 0.5);
    await expect(warn).toBeHidden();
    await seg.getByRole('button', { name: 'Full size' }).click();
    await expect(warn).toBeVisible();

    // No photos (through the warning): less than smaller, the warning gone.
    await warn.getByRole('button', { name: 'No photos' }).click();
    await expect(seg.getByRole('button', { name: 'No photos' })).toHaveAttribute('aria-pressed', 'true');
    // The line says whole MB from 10 MB on: a photo of a few hundred kB may not show there, the count behind it is asked.
    await expect.poll(() => totalMb(share)).toBeLessThanOrEqual(small);
    await expect(row.locator('[data-sh-size]')).not.toContainText('1 photo');
    const counted = await page.evaluate(async () => {
        const of = async (photos: 'small' | 'none') => (await window.Strom.UI.estimateShareSize('whole', photos)).total;
        return { small: await of('small'), none: await of('none') };
    });
    expect(counted.small - counted.none).toBeGreaterThan(20 * 1024);
    await expect(warn).toBeHidden();

    // The choice is remembered; the smaller file is smaller than the full one by most of the photo.
    await share.locator('.close-btn').click();
    let again = await openShareDialog(page);
    await expect(again.getByRole('radiogroup', { name: 'Photos' }).getByRole('button', { name: 'No photos' })).toHaveAttribute('aria-pressed', 'true');
    await again.getByRole('radiogroup', { name: 'Photos' }).getByRole('button', { name: 'Smaller' }).click();
    const smallFile = await download(page, again, testInfo, 'small.html');
    again = await openShareDialog(page);
    await again.getByRole('radiogroup', { name: 'Photos' }).getByRole('button', { name: 'Full size' }).click();
    const fullFile = await download(page, again, testInfo, 'full.html');
    expect(fullFile - smallFile).toBeGreaterThan(photoChars * 0.6);
    // The owner's tree keeps the whole photo.
    const kept = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().media ?? {}).map(m => (m as { dataUrl: string; shrunkFrom?: unknown }).shrunkFrom ?? null));
    expect(kept).toEqual([null]);
});
