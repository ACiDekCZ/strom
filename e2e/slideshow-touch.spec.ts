import { test, expect, Page } from '@playwright/test';
import { openApp, card } from './helpers.js';

/**
 * The slideshow without a hover (spec 056 part 2, §3): the first touch only
 * brings the controls, its buttons are 44 px targets clear of the text, the
 * keyboard hint is left out, a sideways drag moves the show, and on click a
 * tap goes on (in the left third back).
 */

type Box = { x: number; y: number; width: number; height: number };
const apart = (a: Box, b: Box) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
const name = (page: Page) => page.locator('.sst-slide:not(.is-out) .sst-person-name');

async function start(page: Page, advance: 'auto' | 'click' = 'auto'): Promise<void> {
    await page.clock.install();
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await page.evaluate((advance) => {
        const ui = window.Strom.UI;
        const ids = ui.buildSlideshowStops();
        return ui.startSlideshow({
            source: { kind: 'persons', scope: 'visible' }, items: ids.map(id => ({ id })),
            prefs: { advance, pace: 'medium', living: 'full', details: ['yearsPlaces'], intro: false },
        } as never);
    }, advance);
    await expect(page.locator('body')).toHaveClass(/slideshow-mode/);
    await expect(name(page)).toBeVisible();
}

const tapAt = (page: Page, part: number) => page.touchscreen.tap(page.viewportSize()!.width * part, page.viewportSize()!.height * 0.3);

async function checkControls(page: Page): Promise<void> {
    const chrome = page.locator('.sst-chrome');
    await expect(chrome).toBeHidden();
    const first = await name(page).textContent();
    await tapAt(page, 0.8);
    await expect(chrome).toBeVisible();
    // By itself a tap neither moves the show nor pauses it.
    await expect(name(page)).toHaveText(first!);
    await expect(page.locator('body')).not.toHaveClass(/slideshow-paused/);
    await expect(page.locator('.sst-hint')).toBeHidden();
    const text = (await page.locator('.sst-slide:not(.is-out) .sst-text').boundingBox())!;
    const vw = page.viewportSize()!.width;
    const buttons = await chrome.locator('button').all();
    expect(buttons).toHaveLength(4);
    for (const b of buttons) {
        const r = (await b.boundingBox())!;
        expect(r.width).toBeGreaterThanOrEqual(44);
        expect(r.height).toBeGreaterThanOrEqual(44);
        expect(r.x + r.width).toBeLessThanOrEqual(vw);
        expect(apart(r, text)).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

/** A finger drawn over the show from one part of the width to another. */
const drag = (page: Page, from: number, to: number) => page.evaluate(({ from, to }) => {
    const layer = document.getElementById('slideshow-overlay')!;
    const send = (type: string, part: number): void => {
        layer.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 7, bubbles: true, clientX: innerWidth * part, clientY: innerHeight * 0.4 }));
    };
    send('pointerdown', from);
    send('pointermove', (from + to) / 2);
    send('pointerup', to);
}, { from, to });

test.describe('slideshow on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('a touch brings the controls; its buttons move, pause and exit', async ({ page }) => {
        await start(page);
        await checkControls(page);
        const first = await name(page).textContent();
        await page.getByRole('button', { name: 'Next' }).tap();
        await expect(name(page)).not.toHaveText(first!);
        await page.getByRole('button', { name: 'Previous' }).tap();
        await expect(name(page)).toHaveText(first!);
        await page.locator('#slideshow-pause').tap();
        await expect(page.locator('body')).toHaveClass(/slideshow-paused/);
        await page.getByRole('button', { name: 'Exit slideshow' }).tap();
        await expect(page.locator('body')).not.toHaveClass(/slideshow-mode/);
    });

    test('a drag to the left goes on, to the right back, a short one nowhere', async ({ page }) => {
        await start(page);
        const first = await name(page).textContent();
        await drag(page, 0.8, 0.3);
        await expect(name(page)).not.toHaveText(first!);
        await drag(page, 0.3, 0.8);
        await expect(name(page)).toHaveText(first!);
        await drag(page, 0.5, 0.45);
        await expect(name(page)).toHaveText(first!);
    });

    test('on click a tap goes on and in the left third back', async ({ page }) => {
        await start(page, 'click');
        const first = await name(page).textContent();
        await tapAt(page, 0.7);
        await expect(name(page)).not.toHaveText(first!);
        await tapAt(page, 0.15);
        await expect(name(page)).toHaveText(first!);
    });
});

test.describe('slideshow on a phone held sideways', () => {
    test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

    test('the controls stay clear of the text', async ({ page }) => {
        await start(page);
        await checkControls(page);
    });
});

test.describe('slideshow on a touch tablet', () => {
    test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });

    test('the controls are 44 px targets clear of the text', async ({ page }) => {
        await start(page);
        await checkControls(page);
    });
});
