import { test, expect, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openApp, seedSetting, seedTree } from './helpers.js';

/**
 * Frames of people and houses while viewing a photo (spec 188 §1, §7, §12):
 * a tree's file with frames (`Attachment.regions`, no research). Calm: no
 * frame on the photo; the mouse moving: dots; over a head: its outline and
 * label, its name in the panel marked; Names (and N): all labels, shortened
 * or numbered; a name in the panel marks its frame; a double click on a
 * frame zooms and opens no menu, a single click opens it; a phone: a tap
 * pins the label, Names goes to numbers, the collapsed sheet one line; the
 * dark theme leaves the frames as they are. A photo without frames: the
 * viewer as before. Invented data (Prouzal, Kvitelka, Bělokamen).
 *
 * PR_SNAPS=<folder>: the layout check's shots (de, 1440 / 1024 / 390 / 844,
 * light and dark) go there, with the overflow and overlap checks.
 */

const DESKTOP = { width: 1440, height: 900 };

const viewer = (page: Page) => page.locator('#attachment-overlay');
const layer = (page: Page) => page.locator('#image-viewer-regions');
const panel = (page: Page) => page.locator('#image-viewer-panel');
const block = (page: Page) => panel(page).locator('.mv-onphoto');
const names = (page: Page) => page.locator('#image-viewer-names');

/** Heads in a row before the house (fractions of the picture), left to right. */
const HEADS: Array<[string, number]> = [['b1', 0.14], ['b2', 0.26], ['b3', 0.38], ['b4', 0.5], ['b5', 0.62], ['b6', 0.74]];

async function tree(page: Page, opts: { lang?: string; theme?: 'dark' } = {}): Promise<void> {
    if (opts.lang) await seedSetting(page, 'language', opts.lang);
    await openApp(page);
    await seedTree(page, {
        b1: { firstName: 'Bohumil', lastName: 'Prouzal', birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1898', partners: ['b2'] },
        b2: { firstName: 'Marie', lastName: 'Prouzalová', gender: 'female', birthDate: '1902' },
        b3: { firstName: 'Jan', lastName: 'Kvitelka', birthDate: '1925' },
        b4: { firstName: 'Bohumila', lastName: 'Kvitelková-Prouzalová', gender: 'female', parents: ['b1', 'b2'], birthDate: '1926' },
        b5: { firstName: 'Josef', lastName: 'Prouzal', parents: ['b1', 'b2'], birthDate: '1928' },
        b6: { firstName: 'Anna', lastName: 'Kvitelková', gender: 'female', birthDate: '1927' },
        b7: { firstName: 'Václav', lastName: 'Prouzal', parents: ['b1', 'b2'], birthDate: '1930' },
    }, 'Prouzal', 'b4');
    if (opts.theme) await page.evaluate((t) => window.Strom.SettingsManager.setTheme(t), opts.theme);
}

/** A drawn 1200 × 800 photo: a house, seven heads in a row; `frames`: the tree's frames on it. */
async function photo(page: Page, frames = true): Promise<string> {
    return page.evaluate(({ heads, frames }) => {
        const c = document.createElement('canvas');
        c.width = 1200; c.height = 800;
        const g = c.getContext('2d')!;
        g.fillStyle = '#b9b2a4'; g.fillRect(0, 0, 1200, 800);
        g.fillStyle = '#d8d1c1'; g.fillRect(90, 120, 1020, 420);
        g.fillStyle = '#5d564a'; g.beginPath(); g.moveTo(60, 125); g.lineTo(600, 30); g.lineTo(1140, 125); g.fill();
        g.fillStyle = '#3e3a33';
        for (const [, x] of heads) { g.beginPath(); g.arc(x * 1200, 0.5 * 800, 30, 0, 7); g.fill(); g.fillRect(x * 1200 - 40, 0.55 * 800, 80, 200); }
        g.beginPath(); g.arc(0.86 * 1200, 0.5 * 800, 30, 0, 7); g.fill();
        const dm = window.Strom.DataManager;
        const att = dm.addAttachment('b1' as never, { name: 'rodina-1931.jpg', mimeType: 'image/jpeg', dataUrl: c.toDataURL('image/jpeg', 0.8), sizeBytes: 60000 } as never)!;
        dm.addMediaPlace(att.id, { personId: 'b7' } as never);
        if (frames) {
            const regions = heads.map(([id, x], i) => ({
                id: `r${i}`, x: x - 0.035, y: 0.44, w: 0.07, h: 0.12, kind: 'person', part: 'head', personId: id, by: 'user', state: 'confirmed',
            }));
            regions.push({ id: 'r9', x: 0.825, y: 0.44, w: 0.07, h: 0.12, kind: 'person', part: 'head', by: 'user', state: 'confirmed' } as never);
            regions.push({ id: 'rh', x: 0.06, y: 0.03, w: 0.89, h: 0.66, kind: 'house', by: 'user', state: 'confirmed' } as never);
            dm.setMediaRegions(att.id, regions as never);
        }
        return att.id as string;
    }, { heads: HEADS, frames });
}

async function view(page: Page): Promise<void> {
    await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
    await page.locator('#materials-modal .mw-canvas .mw-tile').first().click();
    await expect(viewer(page)).toHaveClass(/active/);
    await expect(page.locator('#attachment-overlay-img')).toBeVisible();
}

/** The middle of a frame (fractions of the picture) on the page. */
async function at(page: Page, fx: number, fy: number): Promise<{ x: number; y: number }> {
    const r = await page.locator('#attachment-overlay-img').boundingBox();
    return { x: r!.x + fx * r!.width, y: r!.y + fy * r!.height };
}

test.describe('Frames while viewing, a computer', () => {
    test.use({ viewport: DESKTOP });

    test('calm, the mouse moving, over a head, Names and N, a name in the panel', async ({ page }) => {
        await tree(page);
        await photo(page);
        await view(page);
        // Calm: nothing on the photo, Names in the zoom bar, "In the photo" in the panel.
        await expect(layer(page).locator('.pr-frame')).toHaveCount(0);
        await expect(names(page)).toBeVisible();
        await expect(names(page)).toHaveAttribute('aria-pressed', 'false');
        await expect(block(page).locator('.mv-uses-title')).toHaveText('In the photo');
        await expect(block(page).locator('.mv-uses-count')).toHaveText('6 people · 1 unknown · 1 house');
        // In the reading order; the numbers (hidden until the labels are numbers) before each name.
        expect(await block(page).locator('.mv-op-names').first().locator('.mv-op-name').allInnerTexts()).toEqual([
            'Bohumil Prouzal', 'Marie Prouzalová', 'Jan Kvitelka', 'Bohumila Kvitelková-Prouzalová', 'Josef Prouzal', 'Anna Kvitelková',
        ]);
        await expect(block(page).locator('.mv-op-noframe')).toContainText('No frame: Václav Prouzal');

        // The mouse moves over the photo: the dots; over Bohumila's head: her frame, label and name.
        const head = await at(page, 0.5, 0.5);
        await page.mouse.move(head.x - 200, head.y - 200);
        await page.mouse.move(head.x, head.y, { steps: 4 });
        await expect(layer(page)).toHaveClass(/is-dots/);
        await expect(layer(page).locator('.pr-dot')).toHaveCount(8);
        await expect(layer(page).locator('.pr-frame.is-hot')).toHaveCount(1);
        await expect(layer(page).locator('.pr-label')).toHaveText('Bohumila Kvitelková-Prouzalová');
        await expect(block(page).locator('.mv-op-names .mv-op-name.is-hot')).toHaveText(/Bohumila Kvitelková-Prouzalová$/);
        // The label under the frame, not over the face.
        const frame = await layer(page).locator('.pr-frame.is-hot').boundingBox();
        const label = await layer(page).locator('.pr-label').boundingBox();
        expect(label!.y).toBeGreaterThanOrEqual(frame!.y + frame!.height);
        // The dots go 1.5 s after the last move.
        await expect(layer(page)).not.toHaveClass(/is-dots/, { timeout: 4000 });
        // Over the house beside the people: the house (the smaller frame wins under a head).
        const wall = await at(page, 0.3, 0.25);
        await page.mouse.move(wall.x, wall.y);
        await expect(layer(page).locator('.pr-label')).toContainText('Unknown house');

        // Names: all labels, the long one shortened where it would touch; N switches back and the device remembers.
        await names(page).click();
        await expect(names(page)).toHaveAttribute('aria-pressed', 'true');
        await expect(layer(page).locator('.pr-frame')).toHaveCount(8);
        expect(await layer(page).locator('.pr-label').count()).toBeGreaterThanOrEqual(7);
        expect(await page.evaluate(() => localStorage.getItem('strom.viewer.names'))).toBe('1');
        await page.keyboard.press('n');
        await expect(names(page)).toHaveAttribute('aria-pressed', 'false');
        expect(await page.evaluate(() => localStorage.getItem('strom.viewer.names'))).toBe('0');

        // A name in the panel marks its frame on the photo.
        await page.mouse.move(5, 5);
        await block(page).locator('.mv-op-name', { hasText: 'Jan Kvitelka' }).hover();
        await expect(layer(page).locator('.pr-frame.is-hot')).toHaveCount(1);
        await expect(layer(page).locator('.pr-label')).toHaveText('Jan Kvitelka');
    });

    test('a double click on a frame zooms and opens no menu; a single click opens it, Go to the person', async ({ page }) => {
        await tree(page);
        await photo(page);
        await view(page);
        const level = page.locator('#image-viewer-level');
        const fitted = await level.textContent();
        const head = await at(page, 0.38, 0.5);
        await page.mouse.dblclick(head.x, head.y);
        await expect(level).not.toHaveText(fitted!);
        await page.waitForTimeout(450);
        await expect(page.locator('#pr-region-menu')).toHaveCount(0);
        // Back to the fit, then one click on Jan's frame: his menu.
        await level.click();
        await expect(level).toHaveText(fitted!);
        const again = await at(page, 0.38, 0.5);
        await page.mouse.click(again.x, again.y);
        const menu = page.locator('#pr-region-menu');
        await expect(menu).toBeVisible();
        // The confirmed frame's menu (§6): where frames may change, also Change… and Delete.
        await expect(menu.locator('[role="menuitem"]')).toHaveText(['Go to the person', 'Change person or house…', 'Delete frame']);
        // Esc closes the menu only, the viewer stays.
        await page.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);
        await expect(viewer(page)).toHaveClass(/active/);
        await page.mouse.click(again.x, again.y);
        await menu.locator('[data-action="goPerson"]').click();
        await expect(viewer(page)).not.toHaveClass(/active/);
        await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId())).toBe('b3');
    });

    test('a photo without frames: no Names, N does nothing, no "In the photo"', async ({ page }) => {
        await tree(page);
        await photo(page, false);
        await view(page);
        await expect(names(page)).toBeHidden();
        await page.keyboard.press('n');
        await expect(layer(page).locator('*')).toHaveCount(0);
        await expect(block(page)).toHaveCount(0);
        const mid = await at(page, 0.5, 0.5);
        await page.mouse.move(mid.x, mid.y, { steps: 3 });
        await expect(layer(page).locator('*')).toHaveCount(0);
    });

    test('dark: the panel in the dark tokens, the frames and labels unchanged', async ({ page }) => {
        await tree(page, { theme: 'dark' });
        await photo(page);
        await view(page);
        await names(page).click();
        const bg = await layer(page).locator('.pr-label').first().evaluate(el => getComputedStyle(el).backgroundColor);
        expect(bg).toBe('rgba(20, 20, 20, 0.88)');
        const border = await layer(page).locator('.pr-frame').first().evaluate(el => getComputedStyle(el).borderTopColor);
        expect(border).toBe('rgba(255, 255, 255, 0.92)');
        await names(page).click();
    });
});

test.describe('Frames while viewing, a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('a tap pins the label, a tap on it opens the sheet; Names goes to numbers; the collapsed line', async ({ page }) => {
        await tree(page);
        await photo(page);
        await view(page);
        // The collapsed sheet: one line of given names.
        const line = block(page).locator('.mv-op-line');
        await expect(line).toBeVisible();
        await expect(line).toContainText('In the photo:');
        expect(await line.locator('.mv-op-name').allInnerTexts()).toEqual(['Bohumil', 'Marie', 'Jan', 'Bohumila']);
        await expect(block(page).locator('.mv-op-names').first()).toBeHidden();
        // A tap on a name in the line marks its frame (the sheet stays collapsed).
        await line.locator('.mv-op-name', { hasText: 'Jan' }).tap();
        await expect(layer(page).locator('.pr-frame.is-hot')).toHaveCount(1);
        await expect(panel(page)).not.toHaveClass(/is-expanded/);
        // A tap into Bohumila's frame: her label pinned after the double-tap wait; a tap on it: the menu as a sheet.
        const head = await at(page, 0.5, 0.5);
        await page.touchscreen.tap(head.x, head.y);
        await expect(layer(page).locator('.pr-label.is-pinned')).toContainText('Bohumila');
        const label = await layer(page).locator('.pr-label.is-pinned').boundingBox();
        await page.touchscreen.tap(label!.x + 6, label!.y + label!.height / 2);
        const sheet = page.locator('.bottom-sheet-overlay.pr-menu-sheet .bottom-sheet-menu');
        await expect(sheet).toBeVisible();
        await expect(sheet.locator('.bottom-sheet-item')).toHaveText(['Go to the person', 'Change person or house…', 'Delete frame']);
        await page.locator('.bottom-sheet-overlay.pr-menu-sheet').click({ position: { x: 20, y: 20 } });
        await expect(sheet).toHaveCount(0);
        await expect(viewer(page)).toHaveClass(/active/);
        // Names on a small photo: numbers, the panel's names numbered.
        await names(page).tap();
        await expect(layer(page).locator('.pr-label.is-num').first()).toBeVisible();
        await expect(block(page)).toHaveClass(/is-num/);
    });
});

/** The layout check (role app): nothing overflows, no two labels overlap; shots for the package. */
test.describe('Frames while viewing, a phone held sideways', () => {
    test.use({ viewport: { width: 844, height: 390 }, hasTouch: true });

    test('Names: the house’s label at the top keeps out from under the zoom bar', async ({ page }) => {
        await tree(page, { lang: 'de' });
        await photo(page);
        await view(page);
        await names(page).click();
        await expect(layer(page).locator('.pr-label').first()).toBeVisible();
        const under = await page.evaluate(() => {
            const tools = document.querySelector('#attachment-overlay .image-viewer-tools')!.getBoundingClientRect();
            return [...document.querySelectorAll<HTMLElement>('#image-viewer-regions .pr-label')]
                .filter(el => { const l = el.getBoundingClientRect(); return l.left < tools.right && tools.left < l.right && l.top < tools.bottom && tools.top < l.bottom; })
                .map(el => el.textContent);
        });
        expect(under).toEqual([]);
    });
});

test.describe('Frames while viewing, layout (de)', () => {
    const dir = process.env.PR_SNAPS;
    test.skip(!dir, 'PR_SNAPS not set');
    const sizes: Array<{ w: number; h: number; name: string; touch?: boolean }> = [
        { w: 1440, h: 900, name: '1440' }, { w: 1024, h: 768, name: '1024' },
        { w: 390, h: 844, name: '390', touch: true }, { w: 844, h: 390, name: '844', touch: true },
    ];
    for (const size of sizes) {
        for (const theme of ['light', 'dark'] as const) {
            test(`${size.name} ${theme}`, async ({ browser }) => {
                const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, hasTouch: !!size.touch, isMobile: !!size.touch && size.w < 640 });
                const page = await ctx.newPage();
                await tree(page, { lang: 'de', theme: theme === 'dark' ? 'dark' : undefined });
                await photo(page);
                await view(page);
                mkdirSync(dir!, { recursive: true });
                const shot = (what: string) => page.screenshot({ path: join(dir!, `S1-de-${size.name}-${theme}-${what}.png`) });
                // Bohumila hot (her name in the panel / a tap), then all names.
                if (size.touch) {
                    const head = await at(page, 0.5, 0.5);
                    await page.touchscreen.tap(head.x, head.y);
                    await expect(layer(page).locator('.pr-label.is-pinned')).toBeVisible();
                } else {
                    const head = await at(page, 0.5, 0.5);
                    await page.mouse.move(head.x, head.y, { steps: 3 });
                    await expect(layer(page).locator('.pr-label')).toHaveCount(1);
                }
                await shot('hot');
                await page.evaluate(() => (window.Strom.UI as unknown as { closeRegionMenu(): void }).closeRegionMenu());
                await names(page).click();
                await expect(layer(page).locator('.pr-label').first()).toBeVisible();
                await shot('names');
                const check = await page.evaluate(() => {
                    const over: string[] = [];
                    for (const el of document.querySelectorAll<HTMLElement>('#image-viewer-panel .mv-onphoto, #image-viewer-panel .mv-onphoto *, .image-viewer-tools')) {
                        if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'hidden' && !el.classList.contains('mv-op-line')) over.push(el.className);
                    }
                    const panel = document.getElementById('image-viewer-panel')!;
                    if (panel.scrollWidth > panel.clientWidth + 1) over.push('panel');
                    const labels = [...document.querySelectorAll<HTMLElement>('#image-viewer-regions .pr-label')].map(l => l.getBoundingClientRect());
                    let overlaps = 0;
                    for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
                        const a = labels[i], b = labels[j];
                        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) overlaps++;
                    }
                    const stage = document.getElementById('image-viewer-stage')!.getBoundingClientRect();
                    const outside = labels.filter(l => l.left < stage.left - 0.5 || l.right > stage.right + 0.5).length;
                    // The position (n / m · date) beside the zoom bar with Names.
                    const pos = document.getElementById('image-viewer-pos')!.getBoundingClientRect();
                    const tools = document.querySelector('.image-viewer-tools')!.getBoundingClientRect();
                    if (pos.width && pos.right > tools.left && pos.top < tools.bottom && tools.top < pos.bottom) over.push('pos under the zoom bar');
                    // No label under the zoom bar (S5: the house's label at the top on a phone held sideways).
                    for (const l of labels) if (l.left < tools.right && tools.left < l.right && l.top < tools.bottom && tools.top < l.bottom) over.push('label under the zoom bar');
                    return { over, overlaps, outside };
                });
                expect(check.over).toEqual([]);
                expect(check.overlaps).toBe(0);
                expect(check.outside).toBe(0);
                if (size.touch && size.w < 640) {
                    // The full sheet: the block with its numbered names.
                    await page.locator('#image-viewer-panel .mv-more').tap().catch(() => undefined);
                    await shot('sheet');
                }
                await ctx.close();
            });
        }
    }
});
