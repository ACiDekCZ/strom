import { test, expect, type Page } from '@playwright/test';
import { openApp, card } from './helpers.js';

/**
 * The Timeline's zoom and pan (spec 128 §7, §10, §11): − ＋ and Whole axis on
 * the bar, Ctrl + wheel around the pointer (the plain wheel scrolls the rows),
 * a drag on the empty plot moves the years, a double click on a line zooms to
 * that life (also the detail's action), the keys + − 0 ← →, the zoom kept
 * across a switch of the view, the phone's floating column.
 */

async function openTimeline(page: Page): Promise<void> {
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
    await expect(page.locator('#timeline-container .timeline-bar').first()).toBeVisible();
}

const view = (page: Page) => page.evaluate(() => window.Strom.TreeRenderer.getTimelineView());
const axis = (page: Page) => page.evaluate(() => window.Strom.TreeRenderer.getTimelineAxis()!);
const span = (v: { from: number; to: number } | null) => (v ? v.to - v.from : Infinity);
const row = (page: Page, name: string) => page.locator('#timeline-container .timeline-bar:not(.is-pinned)', { hasText: name }).first();
/** The middle of the plot's empty area under the ruler (no line there: past every line's end or before its start). */
async function plotPoint(page: Page, fx: number): Promise<{ x: number; y: number }> {
    return page.evaluate((f) => {
        const p = window.Strom.TreeRenderer.getTimelinePlot()!;
        return { x: p.left + p.width * f, y: p.rowsTop - 14 };
    }, fx);
}

test('− ＋ and Whole axis on the bar: the years shown, the span said, the whole axis back', async ({ page }) => {
    await openTimeline(page);
    const bar = page.locator('#timeline-toolbar .tl-zoom');
    await expect(bar).toBeVisible();
    await expect(bar.locator('.tl-zoom-whole')).toBeHidden();
    await expect(bar.locator('.tl-zoom-out')).toBeDisabled();
    expect(await view(page)).toBeNull();

    await bar.locator('.tl-zoom-in').click();
    const v1 = await view(page);
    const a = await axis(page);
    expect(v1).not.toBeNull();
    expect(span(v1)).toBeLessThan(a.to - a.from);
    await expect(bar.locator('.tl-zoom-span')).toHaveText(`${Math.round(v1!.from)}–${Math.round(v1!.to)}`);
    await expect(bar.locator('.tl-zoom-whole')).toBeVisible();
    await expect(page.locator('#timeline-toolbar .tl-live')).toContainText(`${Math.round(v1!.from)}`);
    // The plot is clipped while zoomed; the chevrons mark a line going on past the years shown.
    await expect(page.locator('#timeline-container svg.timeline-svg clipPath#tl-clip')).toHaveCount(1);

    await bar.locator('.tl-zoom-in').click();
    expect(span(await view(page))).toBeLessThan(span(v1));
    await bar.locator('.tl-zoom-out').click();
    await expect.poll(async () => Math.round(span(await view(page)))).toBe(Math.round(span(v1)));

    await bar.locator('.tl-zoom-whole').click();
    expect(await view(page)).toBeNull();
    await expect(bar.locator('.tl-zoom-whole')).toBeHidden();
    await expect(bar.locator('.tl-zoom-span')).toBeHidden();
});

test('Ctrl + wheel zooms around the pointer; the plain wheel keeps the years and says the modifier', async ({ page }) => {
    await openTimeline(page);
    const a = await axis(page);
    const pt = await plotPoint(page, 0.25);
    const yearAt = a.from + 0.25 * (a.to - a.from);
    await page.mouse.move(pt.x, pt.y);
    await page.mouse.wheel(0, 120);
    await expect(page.locator('#tree-container > .tl-zoom-hint')).toBeVisible();
    expect(await view(page)).toBeNull();

    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -200);
    await page.keyboard.up('Control');
    await expect.poll(() => view(page)).not.toBeNull();
    const v = (await view(page))!;
    // The year under the pointer stays under it.
    expect(Math.abs(v.from + 0.25 * (v.to - v.from) - yearAt)).toBeLessThan(1);
    // The gesture settles: the labels are drawn again (the whole redraw after 120 ms).
    await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.isTimelineGesture())).toBe(false);
});

test('a drag on the empty plot moves the years; the click that ends it opens nothing', async ({ page }) => {
    await openTimeline(page);
    await page.locator('#timeline-toolbar .tl-zoom-in').click();
    await page.locator('#timeline-toolbar .tl-zoom-in').click();
    // Into the middle of the axis, so a drag either way has room.
    const a = await axis(page);
    const mid = (a.from + a.to) / 2;
    const s = span(await view(page));
    await page.evaluate(([f, t]) => window.Strom.TreeRenderer.setTimelineView({ from: f, to: t }), [mid - s / 2, mid + s / 2]);
    const v0 = (await view(page))!;
    const p = await plotPoint(page, 0.5);
    const plotW = await page.evaluate(() => window.Strom.TreeRenderer.getTimelinePlot()!.width);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 40, p.y, { steps: 4 });
    await page.mouse.move(p.x + 100, p.y, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await view(page))!.from).toBeLessThan(v0.from);
    const v1 = (await view(page))!;
    // 100 px to the right: the earlier years come in, the span stays.
    expect(Math.abs((v0.from - v1.from) - 100 * (v0.to - v0.from) / plotW)).toBeLessThan(0.6);
    expect(Math.abs(span(v1) - span(v0))).toBeLessThan(0.01);
    expect(await page.evaluate(() => window.Strom.TreeRenderer.getTimelineDetail())).toBeNull();
});

test('a double click on a line zooms to the life; the detail has the same action', async ({ page }) => {
    await openTimeline(page);
    const hanna = row(page, 'Hanna');
    const id = await hanna.getAttribute('data-person-id');
    const life = await page.evaluate((pid) => {
        const r = window.Strom.TreeRenderer.getTimelineModel()!.rows.find(x => x.personId === pid)!;
        return { from: r.startYear, to: r.endYear };
    }, id);
    await hanna.locator('.tl-bar-rect').dblclick();
    await expect.poll(() => view(page)).not.toBeNull();
    let v = (await view(page))!;
    expect(v.from).toBeLessThanOrEqual(life.from);
    expect(v.to).toBeGreaterThanOrEqual(life.to);
    expect(span(v)).toBeLessThan(Math.max(10, (life.to - life.from) * 1.2) + 0.01);

    // Whole axis, then the detail's "Zoom to the life".
    await page.locator('#timeline-toolbar .tl-zoom-whole').click();
    expect(await view(page)).toBeNull();
    await hanna.locator('.tl-bar-rect').click();
    const panel = page.locator('#tree-container > aside.tld');
    await expect(panel).toBeVisible();
    const lifeBtn = panel.locator('[data-tld-act="life"]');
    if (await lifeBtn.isVisible()) {
        await lifeBtn.click();
    } else {
        await panel.locator('.tld-more').click();
        await page.locator('.tld-menu [data-action="life"]').click();
    }
    await expect.poll(() => view(page)).not.toBeNull();
    v = (await view(page))!;
    expect(v.from).toBeLessThanOrEqual(life.from);
    expect(v.to).toBeGreaterThanOrEqual(life.to);
    // The open row's chart follows the years shown.
    await expect(page.locator(`#timeline-container .timeline-bar.is-open[data-person-id="${id}"]`)).toHaveCount(1);
});

test('the keys + − 0 ← → zoom and move the years', async ({ page }) => {
    await openTimeline(page);
    await page.locator('#timeline-container').click({ position: { x: 5, y: 200 } });
    await page.keyboard.press('+');
    const v1 = (await view(page))!;
    expect(v1).not.toBeNull();
    await page.keyboard.press('+');
    const v2 = (await view(page))!;
    expect(span(v2)).toBeLessThan(span(v1));
    await page.keyboard.press('-');
    expect(Math.round(span(await view(page)))).toBe(Math.round(span(v1)));
    const before = (await view(page))!;
    const a = await axis(page);
    // ← moves to the earlier years (unless already at the axis' start), → back.
    if (before.from > a.from + 1) {
        await page.keyboard.press('ArrowLeft');
        expect((await view(page))!.from).toBeLessThan(before.from);
        await page.keyboard.press('ArrowRight');
    } else {
        await page.keyboard.press('ArrowRight');
        expect((await view(page))!.from).toBeGreaterThan(before.from);
    }
    await page.keyboard.press('0');
    expect(await view(page)).toBeNull();
    await expect(page.locator('#timeline-toolbar .tl-live')).not.toBeEmpty();
});

test('the zoom stays across a switch of the view', async ({ page }) => {
    await openTimeline(page);
    await page.locator('#timeline-toolbar .tl-zoom-in').click();
    const v = await view(page);
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('family'));
    await expect(card(page, 'Johan')).toBeVisible();
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
    await expect(page.locator('#timeline-container .timeline-bar').first()).toBeVisible();
    expect(await view(page)).toEqual(v);
    await expect(page.locator('#timeline-toolbar .tl-zoom-whole')).toBeVisible();
});

test.describe('phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('the floating column ＋ − with Whole axis once zoomed; the bar has no group', async ({ page }) => {
        await openTimeline(page);
        const fz = page.locator('#tree-container > .tl-fzoom');
        await expect(fz).toBeVisible();
        await expect(page.locator('#timeline-toolbar .tl-zoom')).toBeHidden();
        await expect(fz.locator('.tl-zoom-whole')).toBeHidden();
        await fz.locator('.tl-zoom-in').tap();
        await expect.poll(() => view(page)).not.toBeNull();
        await expect(fz.locator('.tl-zoom-whole')).toBeVisible();
        const box = await fz.boundingBox();
        expect(box!.x + box!.width).toBeLessThanOrEqual(390 - 8);
        await fz.locator('.tl-zoom-whole').tap();
        expect(await view(page)).toBeNull();
    });
});
