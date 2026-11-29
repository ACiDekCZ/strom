import { test, expect } from '@playwright/test';
import { openApp, card, settleLayout } from './helpers.js';

/**
 * Overview minimap: appears when the tree overflows the viewport, navigates the
 * canvas on click, and can be turned off in settings.
 */
test.describe('Minimap', () => {
    test('shows when zoomed in, navigates on click, hides via settings', async ({ page }) => {
        await openApp(page);
        await page.getByRole('button', { name: 'Try the small sample' }).click();
        await expect(card(page, 'Johan')).toBeVisible();

        const panel = page.locator('#minimap-panel');

        // Zoom in until the tree overflows the viewport -> minimap appears.
        for (let i = 0; i < 4; i++) await page.evaluate(() => window.Strom.ZoomPan.zoomIn());
        await expect(panel).toBeVisible();

        // Clicking in the minimap re-centers the canvas (transform changes).
        const before = await page.locator('#tree-canvas').evaluate((el) => el.style.transform);
        const box = await page.locator('#minimap-canvas').boundingBox();
        if (!box) throw new Error('minimap canvas has no box');
        await page.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.85);
        await expect.poll(async () =>
            page.locator('#tree-canvas').evaluate((el) => el.style.transform)
        ).not.toBe(before);

        // Turning the setting off hides the minimap.
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        await page.locator('#minimap-toggle').uncheck();
        await expect(panel).toBeHidden();
    });

    // Quick presses of + (or −) add up: a press while the previous zoom still
    // glides builds on where that zoom is heading, not on the scale reached so far.
    test('quick zoom presses add up while the zoom still glides', async ({ page }) => {
        await openApp(page);
        await page.getByRole('button', { name: 'Try the small sample' }).click();
        await expect(card(page, 'Johan')).toBeVisible();
        const scale = () => page.evaluate(() => window.Strom.ZoomPan.getTransform().scale);
        const s0 = await scale();
        await page.evaluate(() => { for (let i = 0; i < 3; i++) window.Strom.ZoomPan.zoomIn(); });
        await expect.poll(scale).toBeCloseTo(s0 * 1.3 ** 3, 5);
        await page.evaluate(() => { for (let i = 0; i < 2; i++) window.Strom.ZoomPan.zoomOut(); });
        await expect.poll(scale).toBeCloseTo(s0 * 1.3, 5);
    });

    // Dragging the frame stops the same way on all four sides: the view's centre
    // at the tree's edge (the frame overhangs it by half of itself at most),
    // however far past the minimap the pointer goes.
    test('dragging the frame stops at the tree on all four sides', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 850 });
        await openApp(page);
        await page.getByRole('button', { name: 'Try the small sample' }).click();
        await expect(card(page, 'Johan')).toBeVisible();
        const scale = () => page.evaluate(() => window.Strom.ZoomPan.getTransform().scale);
        const s0 = await scale();
        for (let i = 0; i < 4; i++) await page.evaluate(() => window.Strom.ZoomPan.zoomIn());
        await expect(page.locator('#minimap-panel')).toBeVisible();
        // The zoom glide must be over: while it runs, each frame re-centres the
        // view on the point it started from and overrides the drag.
        await expect.poll(scale).toBeCloseTo(s0 * 1.3 ** 4, 5);
        // The control block settles after the panel appears: measure once it stands still.
        const where = async () => JSON.stringify(await page.locator('#minimap-canvas').boundingBox());
        let last = '';
        await expect.poll(async () => { const now = await where(); const still = now === last; last = now; return still; }).toBe(true);
        const mm = (await page.locator('#minimap-canvas').boundingBox())!;
        const cx = mm.x + mm.width / 2, cy = mm.y + mm.height / 2;
        const view = () => page.evaluate(() => {
            const zp = window.Strom.ZoomPan;
            const { scale, tx, ty } = zp.getTransform();
            const { width, height } = zp.getViewportSize();
            const box = (window.Strom.UI as unknown as { minimapBox: { minX: number; minY: number; maxX: number; maxY: number } }).minimapBox;
            return { x: (width / 2 - tx) / scale, y: (height / 2 - ty) / scale, box };
        });
        const sides = [
            { name: 'left', to: [mm.x - 400, cy], axis: 'x', edge: 'minX' },
            { name: 'right', to: [mm.x + mm.width + 400, cy], axis: 'x', edge: 'maxX' },
            { name: 'top', to: [cx, mm.y - 400], axis: 'y', edge: 'minY' },
            { name: 'bottom', to: [cx, mm.y + mm.height + 400], axis: 'y', edge: 'maxY' },
        ] as const;
        for (const side of sides) {
            await page.mouse.move(cx, cy);
            await page.mouse.down();
            // A first step along the drag: the view now follows the pointer.
            await page.mouse.move(side.axis === 'x' ? cx + Math.sign(side.to[0] - cx) : cx, side.axis === 'y' ? cy + Math.sign(side.to[1] - cy) : cy);
            const start = await view();
            await page.mouse.move(side.to[0], side.to[1], { steps: 8 });
            const end = await view();
            await page.mouse.up();
            expect(Math.abs(end[side.axis] - end.box[side.edge]), side.name).toBeLessThan(1);
            // Straight out: the other axis stays where it was.
            const other = side.axis === 'x' ? 'y' : 'x';
            expect(Math.abs(end[other] - start[other]), side.name).toBeLessThan(1);
        }
    });

    /**
     * Regression guard: the minimap must stay docked in its bottom-right control
     * block wherever it is shown, and disappear together with that block when a
     * narrow regime dissolves it (CSS `display: contents` in the phone chrome,
     * ≤640px). It
     * previously escaped to the top-left of the page — landing on top of the
     * focus chip and the generation arrows — in a window where the panel's
     * hide rule and the block's dissolve rule used different breakpoints.
     */
    test('stays docked in the control block and is never orphaned at the top-left', async ({ page }) => {
        await page.setViewportSize({ width: 1200, height: 850 });
        await openApp(page);
        await page.getByRole('button', { name: 'Try the small sample' }).click();
        await expect(card(page, 'Johan')).toBeVisible();
        for (let i = 0; i < 6; i++) await page.evaluate(() => window.Strom.ZoomPan.zoomIn());
        // The zoom has landed (the canvas drops its moving hint at the end).
        await expect(page.locator('#tree-canvas')).not.toHaveClass(/is-moving/);

        for (const w of [1200, 900, 700, 641, 640, 620, 601, 600, 560, 520, 500, 499, 420]) {
            await page.setViewportSize({ width: w, height: 850 });
            await settleLayout(page, '#minimap-panel', '.control-block');
            const s = await page.evaluate(() => {
                const box = (el: Element | null) => {
                    if (!el) return null;
                    const r = el.getBoundingClientRect();
                    return { x: r.x, y: r.y, right: r.right, w: r.width, h: r.height };
                };
                const panel = document.getElementById('minimap-panel');
                const cb = document.querySelector('.control-block');
                const chip = document.querySelector('.focus-controls');
                const visible = !!panel && getComputedStyle(panel).display !== 'none'
                    && panel.getBoundingClientRect().width > 0;
                const cbDissolved = !!cb && getComputedStyle(cb).display === 'contents';
                const pr = box(panel), cbr = box(cb);
                const chipShown = !!chip && getComputedStyle(chip).display !== 'none';
                const chipr = chipShown ? box(chip) : null;
                let insideBlock = true, overlapsChip = false;
                if (visible && pr) {
                    if (cbr && !cbDissolved) {
                        insideBlock = pr.x >= cbr.x - 2 && pr.right <= cbr.right + 2 && pr.y >= cbr.y - 2;
                    }
                    if (chipr) {
                        overlapsChip = !(pr.right < chipr.x || pr.x > chipr.right
                            || pr.y + pr.h < chipr.y || pr.y > chipr.y + chipr.h);
                    }
                }
                return { visible, cbDissolved, insideBlock, overlapsChip };
            });
            const at = `@${w}px`;
            if (s.cbDissolved) {
                // No docked home here — the minimap must be hidden, not floating.
                expect(s.visible, `${at}: minimap is hidden when the control block dissolves`).toBe(false);
            } else if (s.visible) {
                expect(s.insideBlock, `${at}: minimap sits inside its control block`).toBe(true);
                expect(s.overlapsChip, `${at}: minimap never covers the focus chip`).toBe(false);
            }
        }
    });

    // The whole canvas shows inside the panel's 1px edge: the panel used to be
    // 180x120 including its edge, so the 180x120 canvas lost 2px on the right
    // and at the bottom. A phone has no minimap at all (nothing cut there).
    for (const width of [1440, 1024, 390]) {
        test(`the canvas is not cut by its panel @${width}px`, async ({ page }) => {
            await page.setViewportSize({ width, height: 850 });
            await openApp(page);
            await page.getByRole('button', { name: 'Try the small sample' }).click();
            await expect(card(page, 'Johan')).toBeVisible();
            for (let i = 0; i < 4; i++) await page.evaluate(() => window.Strom.ZoomPan.zoomIn());
            const panel = page.locator('#minimap-panel');
            if (width <= 640) {
                await page.waitForTimeout(300);
                await expect(panel).toBeHidden();
                return;
            }
            await expect(panel).toBeVisible();
            await settleLayout(page, '#minimap-panel', '.control-block');
            const m = await page.evaluate(() => {
                const p = document.getElementById('minimap-panel')!;
                const c = document.getElementById('minimap-canvas') as HTMLCanvasElement;
                const pr = p.getBoundingClientRect(), cr = c.getBoundingClientRect();
                // The panel's visible inside (overflow: hidden clips at the padding box).
                const inside = { left: pr.left + p.clientLeft, top: pr.top + p.clientTop,
                    right: pr.left + p.clientLeft + p.clientWidth, bottom: pr.top + p.clientTop + p.clientHeight };
                return { inside, canvas: { left: cr.left, top: cr.top, right: cr.right, bottom: cr.bottom, w: cr.width, h: cr.height },
                    bitmap: { w: c.width, h: c.height } };
            });
            // Drawn 1:1: the canvas box is its bitmap's size.
            expect(m.canvas.w).toBe(m.bitmap.w);
            expect(m.canvas.h).toBe(m.bitmap.h);
            expect(m.canvas.left).toBeGreaterThanOrEqual(m.inside.left - 0.01);
            expect(m.canvas.top).toBeGreaterThanOrEqual(m.inside.top - 0.01);
            expect(m.canvas.right, 'right edge of the canvas in view').toBeLessThanOrEqual(m.inside.right + 0.01);
            expect(m.canvas.bottom, 'bottom edge of the canvas in view').toBeLessThanOrEqual(m.inside.bottom + 0.01);
        });
    }
});

// A phone (also held sideways) never shows the minimap: Settings leave its switch out,
// and the row after it opens the group without a line above it (mobile review 5a, point 4).
test.describe('Minimap switch on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('left out of Settings on a phone and a phone held sideways, offered on a tablet', async ({ page }) => {
        await openApp(page);
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        const row = page.locator('#minimap-setting-row');
        const next = page.locator('#minimap-setting-row + .settings-row');
        const topLine = () => next.evaluate((el) => getComputedStyle(el).borderTopStyle);
        await expect(page.locator('#settings-modal')).toHaveClass(/active/);
        await expect(row).toBeHidden();
        await expect(next).toBeVisible();
        // View mode's row heads the group (spec 153 §8): the line under it, none above it.
        await expect(page.locator('#view-mode-tree-row')).toBeVisible();
        expect(await page.locator('#view-mode-tree-row').evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('none');
        expect(await topLine()).toBe('solid');
        // Without it the row after the minimap's opens the group without a line above it.
        await page.evaluate(() => { document.getElementById('view-mode-tree-row')!.hidden = true; });
        expect(await topLine()).toBe('none');
        await page.setViewportSize({ width: 844, height: 390 });
        await expect(row).toBeHidden();
        await page.setViewportSize({ width: 1024, height: 768 });
        await expect(row).toBeVisible();
        expect(await topLine()).toBe('solid');
    });
});
