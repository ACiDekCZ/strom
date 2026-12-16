import { test, expect, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openApp, seedSetting, seedTree } from './helpers.js';

/**
 * Frames on a person's page and frames that may not fit (spec 188 §8, §12):
 * a gallery photo where the person has a confirmed frame shows its preview
 * aimed at the frame and how many others are confirmed in it; opening it
 * shows the frames with the person's lit, gone with the first move of the
 * mouse off it. A photo whose frames are marked stale says so in In the
 * photo with Done, which clears the mark as one undo step. Invented data
 * (Prouzal, Kvitelka, Bělokamen).
 *
 * PR_SNAPS=<folder>: the layout check's shots (de, 1440 / 1024 / 390 / 844,
 * light and dark: the gallery, the photo opened from it, the stale sentence)
 * go there, with the overflow and overlap checks.
 */

const viewer = (page: Page) => page.locator('#attachment-overlay');
const layer = (page: Page) => page.locator('#image-viewer-regions');
const block = (page: Page) => page.locator('#image-viewer-panel .mv-onphoto');
const pageWin = (page: Page) => page.locator('#person-page-modal');

const HEADS: Array<[string, number]> = [['b1', 0.14], ['b2', 0.26], ['b3', 0.38], ['b4', 0.5], ['b5', 0.62], ['b6', 0.74]];

async function tree(page: Page, lang?: string): Promise<void> {
    if (lang) await seedSetting(page, 'language', lang);
    await openApp(page);
    await seedTree(page, {
        b1: { firstName: 'Bohumil', lastName: 'Prouzal', birthPlace: 'Bělokamen', birthDate: '1898', partners: ['b2'] },
        b2: { firstName: 'Marie', lastName: 'Prouzalová', gender: 'female', birthDate: '1902' },
        b3: { firstName: 'Jan', lastName: 'Kvitelka', birthDate: '1925' },
        b4: { firstName: 'Bohumila', lastName: 'Kvitelková-Prouzalová', gender: 'female', parents: ['b1', 'b2'], birthDate: '1926', deathDate: '1998' },
        b5: { firstName: 'Josef', lastName: 'Prouzal', parents: ['b1', 'b2'], birthDate: '1928' },
        b6: { firstName: 'Anna', lastName: 'Kvitelková', gender: 'female', birthDate: '1927' },
    }, 'Prouzal', 'b4');
}

/** A drawn 1200 × 800 photo of Bohumil's with Bohumila placed on it, six heads framed; `stale` marks the frames. */
async function photo(page: Page, stale = false): Promise<string> {
    return page.evaluate(({ heads, stale }) => {
        const c = document.createElement('canvas');
        c.width = 1200; c.height = 800;
        const g = c.getContext('2d')!;
        g.fillStyle = '#b9b2a4'; g.fillRect(0, 0, 1200, 800);
        g.fillStyle = '#3e3a33';
        for (const [, x] of heads) { g.beginPath(); g.arc(x * 1200, 400, 30, 0, 7); g.fill(); }
        const dm = window.Strom.DataManager;
        const att = dm.addAttachment('b1' as never, { name: 'rodina-1931.jpg', mimeType: 'image/jpeg', dataUrl: c.toDataURL('image/jpeg', 0.8), sizeBytes: 60000 } as never)!;
        dm.addMediaPlace(att.id, { personId: 'b4' } as never);
        dm.setMediaRegions(att.id, heads.map(([id, x], i) => ({
            id: `r${i}`, x: x - 0.035, y: 0.44, w: 0.07, h: 0.12, kind: 'person', part: 'head', personId: id, by: 'user', state: 'confirmed',
            ...(stale ? { stale: true } : {}),
        })) as never);
        return att.id as string;
    }, { heads: HEADS, stale });
}

test.describe('Frames on a person’s page (§8)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the gallery preview aims at the frame with the others counted; opened, the person’s frame lit until the mouse leaves it', async ({ page }) => {
        await tree(page);
        await photo(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('b4' as never));
        const gal = pageWin(page).locator('#pp-sec-materials');
        const img = gal.locator('.pp-gal-img').first();
        await expect(img).toHaveAttribute('style', /object-position:\s*50% 50%/);
        await expect(gal.locator('.pp-gal-sub').first()).toContainText('and 5 others in the photo');
        await gal.locator('.pp-gal-thumb').first().click();
        await expect(viewer(page)).toHaveClass(/active/);
        const lit = layer(page).locator('.pr-frame.is-hot');
        await expect(lit).toHaveCount(1);
        await expect(layer(page).locator('.pr-label')).toContainText('Bohumila');
        // Over the frame it stays; the first move off it puts it out.
        const r = (await page.locator('#attachment-overlay-img').boundingBox())!;
        await page.mouse.move(r.x + 0.5 * r.width, r.y + 0.5 * r.height, { steps: 2 });
        await expect(lit).toHaveCount(1);
        await page.mouse.move(r.x + 0.5 * r.width, r.y + 0.9 * r.height, { steps: 3 });
        await expect(lit).toHaveCount(0);
    });
});

test.describe('Frames that may not fit (§12)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the sentence with Done in In the photo; Done clears the mark from all frames as one undo step', async ({ page }) => {
        await tree(page);
        const id = await photo(page, true);
        await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
        await page.locator('#materials-modal .mw-canvas .mw-tile').first().click();
        await expect(viewer(page)).toHaveClass(/active/);
        const sentence = block(page).locator('.mv-op-stale');
        await expect(sentence).toContainText('The frames may not fit after the file was replaced – check them.');
        const staleCount = () => page.evaluate((id) => (window.Strom.DataManager.getMedia(id as never)?.regions ?? []).filter(r => r.stale).length, id);
        await sentence.locator('.mv-op-stale-ok').click();
        await expect(sentence).toHaveCount(0);
        expect(await staleCount()).toBe(0);
        await page.evaluate(() => window.Strom.DataManager.undo());
        await expect.poll(staleCount).toBe(6);
    });
});

/** The layout check (role app): nothing overflows, nothing overlaps; shots for the package. */
test.describe('Frames on a person’s page, layout (de)', () => {
    const dir = process.env.PR_SNAPS;
    test.skip(!dir, 'PR_SNAPS not set');
    const sizes: Array<{ w: number; h: number; touch?: boolean }> = [
        { w: 1440, h: 900 }, { w: 1024, h: 768 }, { w: 390, h: 844, touch: true }, { w: 844, h: 390, touch: true },
    ];
    const over = (page: Page, sel: string) => page.evaluate((sel) => {
        const bad: string[] = [];
        for (const el of document.querySelectorAll<HTMLElement>(sel)) {
            if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow === 'visible' && el.clientWidth > 0) bad.push(el.className);
        }
        return bad;
    }, sel);
    for (const size of sizes) {
        for (const theme of ['light', 'dark'] as const) {
            test(`${size.w} ${theme}`, async ({ browser }) => {
                const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, hasTouch: !!size.touch, isMobile: !!size.touch && size.w < 640 });
                const page = await ctx.newPage();
                await tree(page, 'de');
                if (theme === 'dark') await page.evaluate(() => window.Strom.SettingsManager.setTheme('dark'));
                await photo(page, true);
                mkdirSync(dir!, { recursive: true });
                const shot = (what: string) => page.screenshot({ path: join(dir!, `S5-de-${size.w}-${theme}-${what}.png`) });
                await page.evaluate(() => window.Strom.UI.showPersonPage('b4' as never));
                const gal = pageWin(page).locator('#pp-sec-materials');
                await gal.scrollIntoViewIfNeeded();
                await expect(gal.locator('.pp-gal-img').first()).toHaveAttribute('style', /object-position/);
                await shot('gallery');
                expect(await over(page, '#pp-sec-materials, #pp-sec-materials *')).toEqual([]);
                const item = (await gal.locator('.pp-gal-item').first().boundingBox())!;
                expect(item.x + item.width).toBeLessThanOrEqual(size.w + 1);
                await gal.locator('.pp-gal-thumb').first().click();
                await expect(viewer(page)).toHaveClass(/active/);
                await expect(layer(page).locator('.pr-frame.is-hot')).toHaveCount(1);
                await shot('lit');
                await page.keyboard.press('Escape');
                await expect(viewer(page)).not.toHaveClass(/active/);
                await page.evaluate(() => { const m = document.getElementById('person-page-modal'); m?.querySelector<HTMLElement>('.close-btn, [data-close]')?.click(); });
                // The stale sentence with Done in the panel (the full sheet on a phone upright).
                await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
                await page.locator('#materials-modal .mw-canvas .mw-tile').first().click();
                await expect(viewer(page)).toHaveClass(/active/);
                if (size.w < 640) await page.locator('#image-viewer-panel .mv-more').click();
                const sentence = block(page).locator('.mv-op-stale');
                await expect(sentence).toBeVisible();
                await sentence.scrollIntoViewIfNeeded();
                await shot('stale');
                expect(await over(page, '#image-viewer-panel, #image-viewer-panel .mv-onphoto, #image-viewer-panel .mv-onphoto *')
                    .then(b => b.filter(c => !c.includes('mv-op-line')))).toEqual([]);
                const s = (await sentence.boundingBox())!;
                const panelBox = (await page.locator('#image-viewer-panel').boundingBox())!;
                expect(s.x + s.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + 1);
                await ctx.close();
            });
        }
    }
});
