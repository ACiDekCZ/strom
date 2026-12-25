import { test, expect, Page } from '@playwright/test';
import { openApp, cardAction, seedTree, seedSetting } from './helpers.js';

/**
 * Add child's footer (3.38.0 N5, spec 200 §5): Link existing person on a row
 * of its own, under it Cancel, Add and another, Add and continue and Add; Add
 * never stands alone on a row. A phone keeps its stacked footer (spec 178
 * §19), the two "Add and …" side by side. Invented
 * family (Ostrovid, Velhornová).
 */
async function open(page: Page, lang: string, width: number): Promise<void> {
    await page.setViewportSize({ width, height: 900 });
    await seedSetting(page, 'language', lang);
    await openApp(page);
    await seedTree(page, {
        lumir: { firstName: 'Lumír', lastName: 'Ostrovid', gender: 'male', partners: ['radoslava'] },
        radoslava: { firstName: 'Radoslava', lastName: 'Velhornová', gender: 'female', partners: ['lumir'] },
    }, 'Ostrovid', 'lumir');
    await cardAction(page, 'Lumír', 'child');
    await expect(page.locator('#relation-modal')).toBeVisible();
    await expect(page.locator('#rel-submit-more')).toBeVisible();
}

type Box = { top: number; left: number; right: number; bottom: number };
/** Tops within 3 px: the link button and a secondary button differ by a pixel of their borders. */
const boxes = (page: Page) => page.locator('#relation-modal .buttons').evaluate((b) => {
    const r = (sel: string): Box => {
        const x = b.querySelector(sel)!.getBoundingClientRect();
        return { top: Math.round(x.top), left: Math.round(x.left), right: Math.round(x.right), bottom: Math.round(x.bottom) };
    };
    const foot = b.getBoundingClientRect();
    return { link: r('#toggle-link-mode'), more: r('#rel-submit-more'), goOn: r('#rel-submit-continue'), cancel: r('[data-dismiss]'), add: r('#rel-submit-btn'),
        footRight: Math.round(foot.right), scroll: b.scrollWidth - b.clientWidth };
});

for (const width of [1440, 1024]) {
    for (const lang of ['cs', 'en', 'de', 'pl']) {
        test(`Add child's buttons in one row, the link above them (${lang}, ${width})`, async ({ page }) => {
            await open(page, lang, width);
            const b = await boxes(page);
            // Cancel, Add and another, Add and continue, Add on one row, in this order.
            for (const x of [b.cancel, b.more, b.goOn]) expect(Math.abs(x.top - b.add.top)).toBeLessThanOrEqual(3);
            expect(b.cancel.right).toBeLessThanOrEqual(b.more.left);
            expect(b.more.right).toBeLessThanOrEqual(b.goOn.left);
            expect(b.goOn.right).toBeLessThanOrEqual(b.add.left);
            // The link on the row above; nothing over the footer's edge.
            expect(b.link.bottom).toBeLessThanOrEqual(b.add.top);
            expect(b.add.right).toBeLessThanOrEqual(b.footRight);
            expect(b.scroll).toBeLessThanOrEqual(0);
        });
    }
}

test('a phone keeps Add on top, Add and another under it, Link existing and Cancel side by side (de, 390)', async ({ page }) => {
    await open(page, 'de', 390);
    const b = await boxes(page);
    expect(b.add.bottom).toBeLessThanOrEqual(b.more.top);
    expect(Math.abs(b.more.top - b.goOn.top)).toBeLessThanOrEqual(3);
    expect(b.more.right).toBeLessThanOrEqual(b.goOn.left);
    expect(b.more.bottom).toBeLessThanOrEqual(b.link.top);
    expect(Math.abs(b.link.top - b.cancel.top)).toBeLessThanOrEqual(3);
    expect(b.link.right).toBeLessThanOrEqual(b.cancel.left);
    expect(b.scroll).toBeLessThanOrEqual(0);
});
