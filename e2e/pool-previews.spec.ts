import { test, expect, Page } from '@playwright/test';
import { openApp, reloadApp, seedTree, card } from './helpers.js';

/**
 * Previews of pooled portraits (spec 159 U4): a card of the tree shows a
 * large photo from its preview (256 px on its shorter side, made from the
 * image in the pool the first time it is shown and stored next to it as
 * `t:<id>`), upright as the photo shows; zoomed in past the preview's size
 * the card shows the photo whole, zoomed out again the preview. A small
 * photo is its own preview. The image itself stays as it was.
 *
 * Invented people, drawn pictures.
 */

const PEOPLE = {
    wunibald: { firstName: 'Wunibald', lastName: 'Brennesselhof', gender: 'male', birthDate: '1862', partners: ['radegunde'] },
    radegunde: { firstName: 'Radegunde', lastName: 'Brennesselhofová', gender: 'female', birthDate: '1866' },
    hyacinta: { firstName: 'Hyacinta', lastName: 'Brennesselhofová', gender: 'female', birthDate: '1890', parents: ['wunibald', 'radegunde'] },
} as const;

/** A drawn picture as a data URL (JPEG or PNG), different for each seed. */
function drawn(page: Page, seed: number, w: number, h: number, type: 'image/jpeg' | 'image/png'): Promise<string> {
    return page.evaluate(({ seed, w, h, type }) => {
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const x = c.getContext('2d')!;
        let r = seed * 2654435761 >>> 0;
        for (let i = 0; i < 600; i++) {
            r = (r * 1103515245 + 12345) >>> 0;
            x.fillStyle = `hsl(${r % 360} 60% ${30 + (r >>> 9) % 40}%)`;
            x.fillRect((r >>> 3) % w, (r >>> 11) % h, 20 + (r >>> 17) % 120, 20 + (r >>> 21) % 120);
        }
        return c.toDataURL(type, 0.9);
    }, { seed, w, h, type });
}

/** A JPEG data URL with an EXIF orientation written in (APP1 right after SOI). */
function withOrientation(dataUrl: string, orientation: number): string {
    const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
    // TIFF header (big endian), one IFD entry: 0x0112 SHORT 1 = orientation.
    const tiff = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01,
        0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    const body = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff]);
    const len = Buffer.alloc(2);
    len.writeUInt16BE(body.length + 2);
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), len, body]);
    return 'data:image/jpeg;base64,' + Buffer.concat([bytes.subarray(0, 2), app1, bytes.subarray(2)]).toString('base64');
}

/** The tree stored with its photos (the pool holds them), then the photos in memory replaced by their references. */
async function treeWithRefs(page: Page, photos: Record<string, string>): Promise<Record<string, string>> {
    const people = Object.fromEntries(Object.entries(PEOPLE).map(([id, p]) => [id, { ...p, photo: photos[id] }]));
    await seedTree(page, people as never, 'Brennesselhof', 'hyacinta');
    return page.evaluate(async (photos) => {
        const S = window.Strom;
        await S.TreeManager.flush();
        const refs: Record<string, string> = {};
        for (const [id, url] of Object.entries(photos)) {
            const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url)));
            refs[id] = '\u0000sm:p:' + [...d.slice(0, 20)].map(b => b.toString(16).padStart(2, '0')).join('');
        }
        const data = S.DataManager.getData();
        for (const id of Object.keys(photos)) data.persons[id].photo = refs[id];
        S.TreeRenderer.render();
        return refs;
    }, photos);
}

/** The keys of the pool's store. */
function poolKeys(page: Page): Promise<string[]> {
    return page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((ok, fail) => {
            const r = indexedDB.open('strom-db');
            r.onsuccess = () => ok(r.result);
            r.onerror = () => fail(r.error);
        });
        const keys = await new Promise<IDBValidKey[]>((ok, fail) => {
            const r = db.transaction('media').objectStore('media').getAllKeys();
            r.onsuccess = () => ok(r.result);
            r.onerror = () => fail(r.error);
        });
        db.close();
        return keys.map(String);
    });
}

/** The card's avatar picture: its pool key and the decoded picture's size (0 while not in). */
function avatar(page: Page, firstName: string): Promise<{ ref: string; w: number; h: number; src: string }> {
    return card(page, firstName).locator('.card-avatar img').evaluate((img: HTMLImageElement) => ({
        ref: img.getAttribute('data-pool-ref') ?? '',
        src: img.getAttribute('src') ?? '',
        w: img.complete && img.getAttribute('src')?.startsWith('blob:') ? img.naturalWidth : 0,
        h: img.complete && img.getAttribute('src')?.startsWith('blob:') ? img.naturalHeight : 0,
    }));
}

/** The pool's record under `key`: its form (encrypted, plain bytes, the image itself). */
function poolRecordForm(page: Page, key: string): Promise<string> {
    return page.evaluate(async (key) => {
        const db = await new Promise<IDBDatabase>((ok, fail) => {
            const r = indexedDB.open('strom-db');
            r.onsuccess = () => ok(r.result);
            r.onerror = () => fail(r.error);
        });
        const rec = await new Promise<Record<string, unknown> | undefined>((ok, fail) => {
            const r = db.transaction('media').objectStore('media').get(key);
            r.onsuccess = () => ok(r.result as Record<string, unknown> | undefined);
            r.onerror = () => fail(r.error);
        });
        db.close();
        return !rec ? 'none' : rec.encrypted ? 'encrypted' : rec.same ? 'same' : rec.bytes ? 'plain' : 'other';
    }, key);
}

async function zoomTo(page: Page, scale: number): Promise<void> {
    await page.evaluate(async (scale) => {
        const Z = window.Strom.ZoomPan;
        for (let i = 0; i < 20 && Math.abs(Z.getScale() - scale) > 0.05; i++) {
            if (Z.getScale() < scale) Z.zoomIn(); else Z.zoomOut();
            Z.finishAnimation();
        }
        Z.centerOnPerson('hyacinta');
        Z.finishAnimation();
    }, scale);
}

test.describe('Previews of pooled portraits (spec 159 U4)', () => {
    test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 3 });

    test('a large photo shows from its stored preview; zoomed in whole, zoomed out the preview again; a small one as it is', async ({ page }) => {
        await openApp(page);
        const photos = {
            wunibald: await drawn(page, 1, 1600, 2400, 'image/jpeg'),
            radegunde: withOrientation(await drawn(page, 2, 1600, 2400, 'image/jpeg'), 6),
            hyacinta: await drawn(page, 3, 120, 90, 'image/png'),
        };
        const refs = await treeWithRefs(page, photos);
        const id = (who: string) => refs[who].slice(4);
        await zoomTo(page, 1);

        // The large one: its preview, 256 px on the shorter side.
        await expect.poll(async () => (await avatar(page, 'Wunibald')).w).toBe(256);
        expect((await avatar(page, 'Wunibald')).ref).toBe(`${id('wunibald')}@t`);
        expect((await avatar(page, 'Wunibald')).h).toBe(384);
        // Turned by its EXIF orientation (6: a quarter right), as the photo itself shows.
        await expect.poll(async () => (await avatar(page, 'Radegunde')).w).toBe(384);
        expect((await avatar(page, 'Radegunde')).h).toBe(256);
        // The small one: shown as it is.
        await expect.poll(async () => (await avatar(page, 'Hyacinta')).w).toBe(120);
        // The previews are stored next to their images.
        await expect.poll(async () => (await poolKeys(page)).filter(k => k.startsWith('t:')).sort())
            .toEqual(expect.arrayContaining([`t:${id('wunibald')}`, `t:${id('radegunde')}`]));

        // Zoomed in past the preview's size: the photo whole.
        await zoomTo(page, 4);
        await expect(page.locator('#tree-canvas')).toHaveAttribute('data-preview-full', '');
        await expect.poll(async () => (await avatar(page, 'Wunibald')).w).toBe(1600);
        await expect.poll(async () => (await avatar(page, 'Radegunde')).w).toBe(2400);
        expect((await avatar(page, 'Wunibald')).ref).toBe(`${id('wunibald')}@t`);

        // Out again: the preview.
        await zoomTo(page, 1);
        await expect(page.locator('#tree-canvas')).not.toHaveAttribute('data-preview-full', '');
        await expect.poll(async () => (await avatar(page, 'Wunibald')).w).toBe(256);
    });

    test('the tree opened again: the previews are read, the image itself stays next to its preview', async ({ page }) => {
        await openApp(page);
        const photos = {
            wunibald: await drawn(page, 4, 2000, 3000, 'image/jpeg'),
            radegunde: await drawn(page, 5, 140, 100, 'image/png'),
            hyacinta: await drawn(page, 6, 130, 110, 'image/png'),
        };
        const refs = await treeWithRefs(page, photos);
        const id = refs.wunibald.slice(4);
        await expect.poll(async () => (await avatar(page, 'Wunibald')).w).toBe(256);
        await expect.poll(async () => (await poolKeys(page)).includes(`t:${id}`)).toBe(true);

        await page.reload();
        await expect(card(page, 'Wunibald')).toBeVisible();
        await expect.poll(async () => (await avatar(page, 'Wunibald')).w).toBe(256);
        expect((await avatar(page, 'Wunibald')).ref).toBe(`${id}@t`);

        // The image itself stays in the pool next to its preview.
        expect(await poolKeys(page)).toEqual(expect.arrayContaining([id, `t:${id}`]));
    });

    test('an encrypted tree: its previews encrypted next to their images; shown after switching to another tree and back, and after a reload with the password', async ({ page }) => {
        test.setTimeout(90_000);
        await openApp(page);
        const photos = {
            wunibald: await drawn(page, 7, 2000, 3000, 'image/jpeg'),
            radegunde: await drawn(page, 8, 140, 100, 'image/png'),
            hyacinta: await drawn(page, 9, 130, 110, 'image/png'),
        };
        const people = Object.fromEntries(Object.entries(PEOPLE).map(([id, p]) => [id, { ...p, photo: photos[id as keyof typeof photos] }]));
        await seedTree(page, people as never, 'Brennesselhof', 'hyacinta');
        await page.evaluate(() => window.Strom.TreeManager.flush());
        await reloadApp(page);
        const photoOf = () => page.evaluate(() => window.Strom.DataManager.getPerson('wunibald' as never)?.photo ?? '');
        await expect.poll(photoOf).toMatch(/^\u0000sm:p:[0-9a-f]{40}$/);
        await expect.poll(async () => (await avatar(page, 'Wunibald')).w).toBe(256);

        // Encryption on: the image and its preview are stored encrypted.
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        const settings = page.locator('#settings-modal');
        await settings.locator('#encryption-toggle').check();
        const setup = page.locator('#password-setup-modal');
        await setup.locator('#password-setup-input').fill('nessel-hof-1862');
        await setup.locator('#password-setup-confirm').fill('nessel-hof-1862');
        await setup.getByRole('button', { name: 'Save' }).click();
        await expect(settings.locator('#encryption-status')).toHaveText('Encryption enabled');
        await page.keyboard.press('Escape');
        await expect.poll(photoOf, { timeout: 20_000 }).toMatch(/^\u0000sm:e:[0-9a-f]{40}$/);
        const id = (await photoOf()).slice(4);
        expect(await poolRecordForm(page, id)).toBe('encrypted');

        // Another tree, then back: the card drawn again shows the encrypted image's preview, made and stored encrypted.
        const first = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId() as string);
        await seedTree(page, { gundolfa: { firstName: 'Gundolfa', lastName: 'Siegtraud', gender: 'female', birthDate: '1901' } } as never, 'Siegtraud');
        await page.evaluate((id) => window.Strom.UI.switchToTree(id as never), first);
        await expect(card(page, 'Wunibald')).toBeVisible();
        await expect.poll(async () => (await avatar(page, 'Wunibald')).ref).toBe(`${id}@t`);
        await expect.poll(async () => (await avatar(page, 'Wunibald')).w).toBe(256);
        await expect.poll(() => poolRecordForm(page, `t:${id}`)).toBe('encrypted');

        // Opened again: the password, then the preview.
        await page.reload();
        const prompt = page.locator('#password-prompt-modal');
        await prompt.locator('#password-prompt-input').fill('nessel-hof-1862');
        await prompt.locator('#password-prompt-input').press('Enter');
        await expect(card(page, 'Wunibald')).toBeVisible();
        await expect.poll(async () => (await avatar(page, 'Wunibald')).w).toBe(256);
        expect((await avatar(page, 'Wunibald')).ref).toBe(`${id}@t`);
    });
});
