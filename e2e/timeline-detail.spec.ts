import { test, expect, type Page } from '@playwright/test';
import { openApp, card } from './helpers.js';

/**
 * The person's detail on the Timeline (spec 128 §1–§3, §6): a click on a life
 * line, a name or a dot opens the detail (the row opens, the panel on the
 * right) and never changes the focus; another row switches it, ↑ / ↓ step,
 * Escape and × close it. The chips on the bar: "Focused: … ×" (the × hides it,
 * the focus stays) and "Family: … ×".
 */

async function openTimeline(page: Page): Promise<void> {
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    // A phone has the view in the More sheet: switched directly.
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
    await expect(page.locator('#timeline-container .timeline-bar').first()).toBeVisible();
}

const focusId = (page: Page) => page.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId());
const detailId = (page: Page) => page.evaluate(() => window.Strom.TreeRenderer.getTimelineDetail()?.personId ?? null);
/** A row (not the pinned copy of the focused person) by a name it shows. */
const row = (page: Page, name: string) => page.locator('#timeline-container .timeline-bar:not(.is-pinned)', { hasText: name }).first();

test('a click on a line, a name or a dot opens the detail without a new focus; another row switches it, ↑ / ↓ step, Escape and × close it', async ({ page }) => {
    await openTimeline(page);
    const before = await focusId(page);
    const panel = page.locator('#tree-container > aside.tld');
    await expect(panel).toHaveCount(0);

    // The line.
    const hanna = row(page, 'Hanna');
    const hannaId = await hanna.getAttribute('data-person-id');
    await hanna.locator('.tl-bar-rect').click();
    await expect(panel).toBeVisible();
    expect(await detailId(page)).toBe(hannaId);
    expect(await focusId(page)).toBe(before);
    await expect(panel.locator('.tld-name')).toContainText('Hanna');
    await expect(page.locator(`#timeline-container .timeline-bar.is-open[data-person-id="${hannaId}"]`)).toHaveCount(1);
    // The axis narrows by the panel; the panel stands right of it.
    const [box, side] = await Promise.all([
        page.locator('#timeline-container').boundingBox(), panel.boundingBox(),
    ]);
    expect(Math.round(box!.x + box!.width)).toBeLessThanOrEqual(Math.round(side!.x) + 1);

    // Another row's name switches the detail.
    const johan = row(page, 'Johan');
    const johanId = await johan.getAttribute('data-person-id');
    await johan.locator('.tl-name').click();
    await expect.poll(() => detailId(page)).toBe(johanId);
    await expect(panel.locator('.tld-name')).toContainText('Johan');
    expect(await focusId(page)).toBe(before);

    // ↑ / ↓: the previous / next row's detail.
    const order = await page.evaluate(() => window.Strom.TreeRenderer.getTimelineModel()!.rows.map(r => r.personId));
    const i = order.indexOf(johanId!);
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => detailId(page)).toBe(order[i + 1]);
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => detailId(page)).toBe(johanId);

    // Escape closes it; the focus never moved.
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    expect(await detailId(page)).toBeNull();
    expect(await focusId(page)).toBe(before);

    // A dot opens the detail on its point in the chronology.
    const dot = row(page, 'Johan').locator('.tl-dot[data-ev]').first();
    await dot.click({ force: true });
    await expect(panel).toBeVisible();
    await expect(panel.locator('.tld-ev.is-on')).toHaveCount(1);
    // × closes it.
    await panel.locator('.tld-x').click();
    await expect(panel).toHaveCount(0);
    expect(await focusId(page)).toBe(before);
});

test('Focus from the actions shows the chip; its × hides the chip and the pinned row, the focus stays; Family on the axis and its ×', async ({ page }) => {
    await openTimeline(page);
    const chips = page.locator('#timeline-toolbar .tl-chips');
    const focusChip = chips.locator('.tl-chip[data-chip="focus"]');
    await expect(focusChip).toHaveCount(1);

    const hanna = row(page, 'Hanna');
    const hannaId = await hanna.getAttribute('data-person-id');
    await hanna.locator('.tl-bar-rect').click();
    const panel = page.locator('#tree-container > aside.tld');
    await panel.locator('.tld-more').click();
    const menu = page.locator('.context-menu.tld-menu');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="focus"]').click();
    await expect.poll(() => focusId(page)).toBe(hannaId);
    await expect(focusChip.locator('.tl-chip-name')).toContainText('Hanna');
    // The detail stays open on the same person.
    expect(await detailId(page)).toBe(hannaId);

    // The chip's ×: the chip goes, the focus stays.
    await focusChip.locator('.tl-chip-x').click();
    await expect(focusChip).toHaveCount(0);
    expect(await focusId(page)).toBe(hannaId);
    await expect(page.locator('#timeline-container .timeline-bar.is-pinned')).toHaveCount(0);

    // Family on the axis: the rows of the person's family, a chip with its ×.
    const all = await page.locator('#timeline-container .timeline-bar:not(.is-pinned)').count();
    await panel.locator('.tld-more').click();
    await menu.locator('[data-action="family"]').click();
    const famChip = chips.locator('.tl-chip[data-chip="family"]');
    await expect(famChip).toContainText('Hanna');
    await expect.poll(() => page.locator('#timeline-container .timeline-bar:not(.is-pinned)').count()).toBeLessThan(all);
    await famChip.locator('.tl-chip-x').click();
    await expect(famChip).toHaveCount(0);
    await expect.poll(() => page.locator('#timeline-container .timeline-bar:not(.is-pinned)').count()).toBe(all);
});

test('the person page from the detail and back: the axis as it stood, the detail open again', async ({ page }) => {
    await openTimeline(page);
    const hanna = row(page, 'Hanna');
    const hannaId = await hanna.getAttribute('data-person-id');
    await hanna.locator('.tl-bar-rect').click();
    const panel = page.locator('#tree-container > aside.tld');
    await panel.locator('[data-tld-act="page"]').click();
    const pp = page.locator('.person-page');
    await expect(pp).toBeVisible();
    await page.locator('.pp-close').click();
    await expect(pp).toHaveCount(0);
    await expect(panel).toBeVisible();
    expect(await detailId(page)).toBe(hannaId);
    await expect(page.locator(`#timeline-container .timeline-bar.is-open[data-person-id="${hannaId}"]`)).toHaveCount(1);
});

test('a phone: the detail opens as a sheet and closes', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await openTimeline(page);
    const hanna = row(page, 'Hanna');
    await hanna.locator('.tl-name').click();
    const sheet = page.locator('.bottom-sheet.tld-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.tld-name')).toContainText('Hanna');
    await expect(page.locator('#tree-container > aside.tld')).toHaveCount(0);
    await sheet.locator('.tld-x').click();
    await expect(sheet).toHaveCount(0);
    expect(await detailId(page)).toBeNull();
    await context.close();
});
