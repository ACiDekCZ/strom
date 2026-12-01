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
/**
 * A point of the plot's empty area under the ruler at `fx` of its width (no line there: past every line's end or
 * before its start). The ruler itself is no such place: a drag there marks a slice (spec 128 §9).
 */
async function plotPoint(page: Page, fx: number): Promise<{ x: number; y: number }> {
    return page.evaluate((f) => {
        const p = window.Strom.TreeRenderer.getTimelinePlot()!;
        const x = p.left + p.width * f;
        for (let y = p.rowsTop + 4; y < window.innerHeight - 4; y += 3) {
            const t = document.elementFromPoint(x, y);
            if (t?.closest('.tl-body') && !t.closest('.tl-bar-hit, .tl-bar-rect, .tl-dot, .tl-arrow, .tl-loc, .tl-name, .tl-chart, .tl-shared-mark')) return { x, y };
        }
        throw new Error('no empty place on the plot');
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

/** The client x of a year on the drawn plot. */
async function xOfYear(page: Page, year: number): Promise<{ x: number; ruler: number; rowsTop: number }> {
    return page.evaluate((y) => {
        const p = window.Strom.TreeRenderer.getTimelinePlot()!;
        return { x: p.left + ((y - p.from) / (p.to - p.from)) * p.width, ruler: p.svgTop + 20, rowsTop: p.rowsTop };
    }, year);
}
const pins = (page: Page) => page.evaluate(() => window.Strom.TreeRenderer.getTimelinePins());

test('the line of time: the pointer year in the note, a click on the ruler pins a year, a third replaces the older, × clears it', async ({ page }) => {
    await openTimeline(page);
    const note = page.locator('#timeline-toolbar .tl-toolbar-note');
    const base = await note.textContent();
    const a = await xOfYear(page, 1900);
    // The pointer over the rows: a dashed line, the ages, "In 1900, N of M people alive".
    await page.mouse.move(a.x, a.rowsTop + 120);
    await expect(page.locator('#timeline-container .tl-overlay .tl-cursor')).toHaveCount(1);
    await expect(note).toHaveText(/^In 1900, \d+ of \d+ people alive$/);
    expect(await page.locator('#timeline-container .tl-overlay .tl-age').count()).toBeGreaterThan(0);
    await page.mouse.move(2, a.rowsTop + 120);
    await expect(note).toHaveText(base!);

    await page.mouse.click(a.x, a.ruler);
    expect(await pins(page)).toEqual([1900]);
    await expect(page.locator('#timeline-container .tl-pin-tag[data-pin="1900"]')).toHaveCount(1);
    await page.mouse.move(2, a.rowsTop + 120);
    await expect(note).toHaveText(/^1900 · \d+ of \d+ people alive$/);
    await expect(page.locator('#timeline-toolbar .tl-live')).toContainText('Year 1900');

    const b = await xOfYear(page, 1930);
    await page.mouse.click(b.x, b.ruler);
    await page.mouse.move(2, a.rowsTop + 120);
    expect(await pins(page)).toEqual([1900, 1930]);
    await expect(note).toHaveText('1900 → 1930 · 30 years');
    await expect(page.locator('#timeline-container .tl-underlay .tl-span')).toHaveCount(1);
    // A third year replaces the older.
    const c = await xOfYear(page, 1950);
    await page.mouse.click(c.x, c.ruler);
    expect(await pins(page)).toEqual([1930, 1950]);
    // × clears its year.
    await page.locator('#timeline-container .tl-pin-tag[data-pin="1930"] .tl-pin-hit').click();
    expect(await pins(page)).toEqual([1950]);
    // Nothing of the line of time opened the detail.
    expect(await page.evaluate(() => window.Strom.TreeRenderer.getTimelineDetail())).toBeNull();
});

test('a click on a dot opens the detail and pins its year; a pinned year off the years shown sits at the edge and brings itself in', async ({ page }) => {
    await openTimeline(page);
    const dot = page.locator('#timeline-container .timeline-bar:not(.is-pinned) .tl-dot[data-ev]').first();
    const year = Number(await dot.getAttribute('data-ev'));
    await dot.click();
    await expect(page.locator('#tree-container > aside.tld')).toBeVisible();
    expect(await pins(page)).toEqual([year]);
    // Zoomed away from the year: "‹ 1866" or "1866 ›" at the ruler's edge.
    const a = await axis(page);
    const away = year - a.from > a.to - year ? { from: a.from, to: a.from + 20 } : { from: a.to - 20, to: a.to };
    await page.evaluate((v) => window.Strom.TreeRenderer.setTimelineView(v), away);
    const off = page.locator(`#timeline-container .tl-pin-off[data-pin-off="${year}"]`);
    await expect(off).toHaveCount(1);
    await off.click();
    const v = (await view(page))!;
    expect(v.from).toBeLessThanOrEqual(year);
    expect(v.to).toBeGreaterThanOrEqual(year);
    await expect(page.locator(`#timeline-container .tl-pin-tag[data-pin="${year}"]`)).toHaveCount(1);
});

test('a drag on the ruler marks a slice and shows its years; Escape drops it; a short move pins a year', async ({ page }) => {
    await openTimeline(page);
    const a = await xOfYear(page, 1880);
    const b = await xOfYear(page, 1920);
    // Escape during the drag: nothing changes, the release pins nothing.
    await page.mouse.move(a.x, a.ruler);
    await page.mouse.down();
    await page.mouse.move(a.x + 20, a.ruler, { steps: 3 });
    await page.mouse.move(b.x, a.ruler, { steps: 5 });
    await expect(page.locator('#timeline-container .tl-underlay .tl-drag')).toHaveCount(1);
    await expect(page.locator('#timeline-container .tl-overlay .tl-drag-tag')).toHaveText('1880–1920');
    await page.keyboard.press('Escape');
    await expect(page.locator('#timeline-container .tl-drag')).toHaveCount(0);
    await page.mouse.up();
    expect(await view(page)).toBeNull();
    expect(await pins(page)).toEqual([]);
    expect(await page.evaluate(() => window.Strom.TreeRenderer.getTimelineDetail())).toBeNull();

    // A move under 6 px is a click: the year pinned.
    await page.mouse.move(a.x, a.ruler);
    await page.mouse.down();
    await page.mouse.move(a.x + 3, a.ruler);
    await page.mouse.up();
    const pinned = await pins(page);
    expect(pinned.length).toBe(1);
    expect(Math.abs(pinned[0] - 1880)).toBeLessThanOrEqual(1);
    expect(await view(page)).toBeNull();
    await page.evaluate(() => window.Strom.TreeRenderer.clearTimelinePins());

    // Released: the slice's years shown (whole years), said in the live region; the release pins nothing.
    await page.mouse.move(a.x, a.ruler);
    await page.mouse.down();
    await page.mouse.move(b.x, a.ruler, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => view(page)).toEqual({ from: 1880, to: 1920 });
    await expect(page.locator('#timeline-container .tl-drag')).toHaveCount(0);
    await expect(page.locator('#timeline-toolbar .tl-zoom-span')).toHaveText('1880–1920');
    await expect(page.locator('#timeline-toolbar .tl-live')).toContainText('1880');
    expect(await pins(page)).toEqual([]);

    // A slice under 10 years is widened to 10 around its middle; a drag on the plot still moves the years.
    const c = await xOfYear(page, 1900);
    const d = await xOfYear(page, 1904);
    await page.mouse.move(c.x, c.ruler);
    await page.mouse.down();
    await page.mouse.move(d.x, c.ruler, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => span(await view(page))).toBe(10);
    const v = (await view(page))!;
    expect(v.from).toBeLessThanOrEqual(1900);
    expect(v.to).toBeGreaterThanOrEqual(1904);
});

test('the poster offers Only the slice while the axis is zoomed: the whole axis by default, not kept', async ({ page }) => {
    await openTimeline(page);
    await page.evaluate(() => window.Strom.UI.showPosterDialog());
    const range = page.locator('#poster-range');
    await expect(range).toBeHidden();
    await page.evaluate(() => window.Strom.UI.closePosterDialog());

    await page.evaluate(() => window.Strom.TreeRenderer.setTimelineView({ from: 1900, to: 1950 }));
    await page.evaluate(() => window.Strom.UI.showPosterDialog());
    await expect(range).toBeVisible();
    await expect(range.locator('#poster-range-label')).toHaveText('Span of the axis');
    await expect(range.locator('input[value="all"]')).toBeChecked();
    await expect(range).toContainText('Only the slice 1900–1950');
    await expect(range.locator('#poster-range-desc')).toHaveText('The whole axis of all years; the zoom on the screen stays.');
    await range.locator('label', { hasText: 'Only the slice' }).click();
    await expect(range.locator('input[value="slice"]')).toBeChecked();
    await expect(range.locator('#poster-range-desc')).toHaveText('Only the years 1900–1950, all rows of the scope.');
    // No overflow in the dialog.
    expect(await page.evaluate(() => { const m = document.querySelector('#poster-modal .modal-content') ?? document.querySelector('#poster-modal'); return m!.scrollWidth <= m!.clientWidth + 1; })).toBe(true);

    const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#poster-modal .menu-option', { hasText: 'SVG' }).click(),
    ]);
    const { readFileSync } = await import('fs');
    const svg = readFileSync(await download.path(), 'utf-8');
    const ticks = [...svg.matchAll(/class="tl-tick">(\d+)</g)].map(m => Number(m[1]));
    expect(Math.min(...ticks)).toBeGreaterThanOrEqual(1900);
    expect(Math.max(...ticks)).toBeLessThanOrEqual(1950);
    expect(svg).toContain('clip-path="url(#tl-clip)"');

    // Opened again: the whole axis (the choice is not kept); the screen's zoom stayed.
    await page.evaluate(() => window.Strom.UI.showPosterDialog());
    await expect(range.locator('input[value="all"]')).toBeChecked();
    expect(await view(page)).toEqual({ from: 1900, to: 1950 });
});
