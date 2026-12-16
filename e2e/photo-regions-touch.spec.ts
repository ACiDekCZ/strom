import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree } from './helpers.js';

/**
 * Frames on a touch screen (spec 188 §7): a phone upright (390), a phone
 * held sideways (844) and a touch tablet (1024). No dots, no hover; a tap
 * into a frame pins its label, a tap on the label opens the frame's menu (a
 * bottom sheet with 48 px rows on the phone upright, the small menu beside
 * the frame with 44 px rows sideways and on the tablet); Names on the phone
 * goes to numbers, the full sheet the numbered legend; a finger draws a
 * frame in marking and the picker opens as a sheet. The picker above the
 * keyboard: photo-regions-assign.spec.ts ("a phone"). Invented data
 * (Prouzal, Kvitelka, Bělokamen).
 */

const viewer = (page: Page) => page.locator('#attachment-overlay');
const layer = (page: Page) => page.locator('#image-viewer-regions');
const panel = (page: Page) => page.locator('#image-viewer-panel');
const block = (page: Page) => panel(page).locator('.mv-onphoto');
const names = (page: Page) => page.locator('#image-viewer-names');
const menu = (page: Page) => page.locator('#pr-region-menu');
const sheet = (page: Page) => page.locator('.bottom-sheet-overlay.pr-menu-sheet .bottom-sheet-menu');

const HEADS: Array<[string, number]> = [['b1', 0.14], ['b2', 0.26], ['b3', 0.38], ['b4', 0.5], ['b5', 0.62], ['b6', 0.74]];

async function tree(page: Page): Promise<void> {
    await openApp(page);
    await seedTree(page, {
        b1: { firstName: 'Bohumil', lastName: 'Prouzal', birthPlace: 'Bělokamen', birthDate: '1898', partners: ['b2'] },
        b2: { firstName: 'Marie', lastName: 'Prouzalová', gender: 'female', birthDate: '1902' },
        b3: { firstName: 'Jan', lastName: 'Kvitelka', birthDate: '1925' },
        b4: { firstName: 'Bohumila', lastName: 'Kvitelková-Prouzalová', gender: 'female', parents: ['b1', 'b2'], birthDate: '1926' },
        b5: { firstName: 'Josef', lastName: 'Prouzal', parents: ['b1', 'b2'], birthDate: '1928' },
        b6: { firstName: 'Anna', lastName: 'Kvitelková', gender: 'female', birthDate: '1927' },
    }, 'Prouzal', 'b4');
}

/** A drawn 1200 × 800 photo with six heads in a row and their frames; `frames: false` none; `unknown` one more frame of nobody. */
async function photo(page: Page, frames = true, unknown = false): Promise<string> {
    return page.evaluate(({ heads, frames, unknown }) => {
        const c = document.createElement('canvas');
        c.width = 1200; c.height = 800;
        const g = c.getContext('2d')!;
        g.fillStyle = '#b9b2a4'; g.fillRect(0, 0, 1200, 800);
        g.fillStyle = '#3e3a33';
        for (const [, x] of heads) { g.beginPath(); g.arc(x * 1200, 400, 30, 0, 7); g.fill(); }
        const dm = window.Strom.DataManager;
        const att = dm.addAttachment('b1' as never, { name: 'rodina-1931.jpg', mimeType: 'image/jpeg', dataUrl: c.toDataURL('image/jpeg', 0.8), sizeBytes: 60000 } as never)!;
        if (frames) {
            dm.setMediaRegions(att.id, [...heads.map(([id, x], i) => ({
                id: `r${i}`, x: x - 0.035, y: 0.44, w: 0.07, h: 0.12, kind: 'person', part: 'head', personId: id, by: 'user', state: 'confirmed',
            })), ...(unknown ? [{ id: 'ru', x: 0.86 - 0.035, y: 0.44, w: 0.07, h: 0.12, kind: 'person', part: 'head', by: 'user', state: 'confirmed' }] : [])] as never);
        }
        return att.id as string;
    }, { heads: HEADS, frames, unknown });
}

async function view(page: Page): Promise<void> {
    await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
    await page.locator('#materials-modal .mw-canvas .mw-tile').first().tap();
    await expect(viewer(page)).toHaveClass(/active/);
    await expect(page.locator('#attachment-overlay-img')).toBeVisible();
}

async function at(page: Page, fx: number, fy: number): Promise<{ x: number; y: number }> {
    const r = await page.locator('#attachment-overlay-img').boundingBox();
    return { x: r!.x + fx * r!.width, y: r!.y + fy * r!.height };
}

/** A tap into Bohumila's frame pins her label; a tap on the label opens the frame's menu. */
async function menuByLabel(page: Page): Promise<void> {
    const head = await at(page, 0.5, 0.5);
    await page.touchscreen.tap(head.x, head.y);
    const pinned = layer(page).locator('.pr-label.is-pinned');
    await expect(pinned).toContainText('Bohumila');
    // No dots on a touch screen.
    await expect(layer(page).locator('.pr-dot')).toHaveCount(0);
    const label = (await pinned.boundingBox())!;
    await page.touchscreen.tap(label.x + 6, label.y + label.height / 2);
}

/** A frame drawn with a finger (CDP touches). */
async function fingerDraw(page: Page, a: { x: number; y: number }, b: { x: number; y: number }): Promise<void> {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y, id: 1 }] });
    for (let i = 1; i <= 8; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + (b.x - a.x) * i / 8, y: a.y + (b.y - a.y) * i / 8, id: 1 }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
}

test.describe('Frames on a touch screen, a phone upright', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('a tap pins, the label opens the menu as a sheet; Names numbers, the full sheet the numbered legend', async ({ page }) => {
        await tree(page);
        await photo(page, true, true);
        await view(page);
        await menuByLabel(page);
        await expect(sheet(page)).toBeVisible();
        await expect(menu(page)).toHaveCount(0);
        for (const h of await sheet(page).locator('.bottom-sheet-item').evaluateAll(els => els.map(e => e.getBoundingClientRect().height))) {
            expect(h).toBeGreaterThanOrEqual(48);
        }
        await page.locator('.bottom-sheet-overlay.pr-menu-sheet').click({ position: { x: 20, y: 20 } });
        await expect(sheet(page)).toHaveCount(0);
        await names(page).tap();
        await expect(layer(page).locator('.pr-label.is-num').first()).toBeVisible();
        // The full sheet: the block with its names numbered as the labels.
        await panel(page).locator('.mv-more').tap();
        await expect(panel(page)).toHaveClass(/is-expanded/);
        await expect(block(page)).toHaveClass(/is-num/);
        const legend = block(page).locator('.mv-op-names').first().locator('.mv-op-name');
        await expect(legend.first().locator('.n')).toBeVisible();
        const nums = await legend.locator('.n').allInnerTexts();
        expect(nums.slice(0, 6)).toEqual(['1', '2', '3', '4', '5', '6']);
        // The unknown person has its frame's number too, in place of the count.
        const unk = block(page).locator('.mv-op-unk-one');
        await expect(unk).toHaveCount(1);
        await expect(unk.locator('.n')).toHaveText('7');
        await expect(unk).toContainText('Unknown person');
        await expect(block(page).locator('.mv-op-unk-sum')).toBeHidden();
        const all = await block(page).locator('.mv-op-name .n').allInnerTexts();
        const labels = await layer(page).locator('.pr-label.is-num').allInnerTexts();
        expect(labels.length).toBeGreaterThan(0);
        for (const l of labels) expect(all).toContain(l.trim());
    });

    test('a finger draws a frame in marking; the picker comes as a sheet across the width', async ({ page }) => {
        await tree(page);
        await photo(page, false);
        await view(page);
        await panel(page).locator('.mv-more').tap();
        await panel(page).locator('[data-action="markRegions"]').tap();
        await expect(page.locator('.iv-mark')).toBeVisible();
        await expect(page.locator('.image-viewer-tools')).toBeHidden();
        await fingerDraw(page, await at(page, 0.3, 0.3), await at(page, 0.6, 0.7));
        const picker = page.locator('.pr-pick-overlay .mdlg--pick');
        await expect(picker).toBeVisible();
        const box = (await picker.boundingBox())!;
        expect(box.width).toBeCloseTo(390, 0);
        expect(box.y + box.height).toBeCloseTo(844, 0);
    });
});

test.describe('Frames on a touch screen, a phone held sideways', () => {
    test.use({ viewport: { width: 844, height: 390 }, hasTouch: true });

    test('the label opens the small menu beside the frame (44 px rows), no sheet; the panel at the right', async ({ page }) => {
        await tree(page);
        await photo(page);
        await view(page);
        const p = (await panel(page).boundingBox())!;
        expect(p.x + p.width).toBeCloseTo(844, 0);
        expect(p.width).toBeCloseTo(300, 0);
        await menuByLabel(page);
        await expect(menu(page)).toBeVisible();
        await expect(sheet(page)).toHaveCount(0);
        for (const h of await menu(page).locator('[role="menuitem"]').evaluateAll(els => els.map(e => e.getBoundingClientRect().height))) {
            expect(h).toBeGreaterThanOrEqual(44);
        }
        // Beside the frame, on the stage, never over the panel.
        const m = (await menu(page).boundingBox())!;
        expect(m.x + m.width).toBeLessThanOrEqual(p.x + 1);
        expect(m.y).toBeGreaterThanOrEqual(0);
        expect(m.y + m.height).toBeLessThanOrEqual(390 + 1);
    });
});

test.describe('Frames on a touch screen, a tablet', () => {
    test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true });

    test('as a computer with the panel at 300 px, the touch rules: a tap pins, the label opens the menu beside the frame; Names keeps names', async ({ page }) => {
        await tree(page);
        await photo(page);
        await view(page);
        expect((await panel(page).boundingBox())!.width).toBeCloseTo(300, 0);
        await menuByLabel(page);
        await expect(menu(page)).toBeVisible();
        await expect(menu(page).locator('[role="menuitem"]').first()).toHaveText('Go to the person');
        await expect(sheet(page)).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(menu(page)).toHaveCount(0);
        await names(page).tap();
        await expect(layer(page).locator('.pr-label').first()).toBeVisible();
        await expect(layer(page).locator('.pr-label.is-num')).toHaveCount(0);
    });
});
