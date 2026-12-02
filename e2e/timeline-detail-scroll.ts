import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, card } from './helpers.js';

/**
 * The Timeline's detail scrolls itself (Milan 2 Dec 2026): the wheel over the
 * larger detail and over the panel beside the axis moves their content, never
 * the hidden tree's zoom; Ctrl + wheel over the axis still zooms the axis. In
 * the larger detail one vertical scrollbar, its own (the axis under it keeps
 * its scroll for the way back). "Zoom to the life" in the larger detail goes
 * back to the axis, zoomed to the life, the panel open, the row in view.
 * Shared by timeline-detail-scroll.spec.ts (Chromium) and
 * timeline-detail-scroll-webkit.spec.ts (WebKit).
 */

async function openTimeline(page: Page): Promise<void> {
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
    await expect(page.locator('#timeline-container .timeline-bar').first()).toBeVisible();
}

const detailId = (page: Page) => page.evaluate(() => window.Strom.TreeRenderer.getTimelineDetail()?.personId ?? null);
const row = (page: Page, name: string) => page.locator('#timeline-container .timeline-bar:not(.is-pinned)', { hasText: name }).first();
const panelOf = (page: Page) => page.locator('#tree-container > aside.tld');
const bigOf = (page: Page) => page.locator('#tree-container > section.tld-big');
const viewOf = (page: Page) => page.evaluate(() => window.Strom.TreeRenderer.getTimelineView());
const treeScale = (page: Page) => page.evaluate(() => window.Strom.ZoomPan.getTransform());
/** Elements in the view that scroll vertically and show it (the detail's or another's). */
const vScrollers = (page: Page) => page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('#tree-container, #tree-container *')) {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (!/(auto|scroll)/.test(cs.overflowY)) continue;
        if (el.scrollHeight <= el.clientHeight + 1) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        out.push(el.id ? `#${el.id}` : `.${[...el.classList].join('.')}`);
    }
    return out;
});

/** One of the detail's actions: its button, or from ⋯ when the row had no room for it. */
async function detailAct(page: Page, root: Locator, action: string): Promise<void> {
    const btn = root.locator(`.tld-acts [data-tld-act="${action}"]`);
    if (await btn.isVisible()) { await btn.click(); return; }
    await root.locator('.tld-acts .tld-more').click();
    await page.locator(`.tld-menu [data-action="${action}"]`).click();
}

/** The tests at 1440 and 1024 wide, in the browser of the calling spec. */
export function detailScrollTests(): void {
    for (const width of [1440, 1024]) {
        test.describe(`the detail scrolls itself (${width})`, () => {
            test.use({ viewport: { width, height: 620 } });

            test('the wheel over the larger detail and the panel moves them, not the tree; Ctrl + wheel over the axis zooms it; one scrollbar in the larger detail', async ({ page }) => {
                await openTimeline(page);
                const tree = await treeScale(page);
                await row(page, 'Hanna').locator('.tl-bar-rect').click();
                const panel = panelOf(page);
                await expect(panel).toBeVisible();
                // Every section open: content enough to scroll.
                await panel.evaluate(el => el.querySelectorAll('.tld-sec:not(.is-open) .tld-sec-btn').forEach(b => (b as HTMLElement).click()));
                const pBody = panel.locator('.tld-body');
                expect(await pBody.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
                const pb = (await pBody.boundingBox())!;
                await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
                await page.mouse.wheel(0, 200);
                await expect.poll(() => pBody.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
                expect(await treeScale(page)).toEqual(tree);

                await detailAct(page, panel, 'big');
                const big = bigOf(page);
                await expect(big).toBeVisible();
                await big.evaluate(el => el.querySelectorAll('.tld-sec:not(.is-open) .tld-sec-btn').forEach(b => (b as HTMLElement).click()));
                const bBody = big.locator('.tld-big-body');
                expect(await bBody.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
                // One vertical scrollbar: the larger detail's.
                expect(await vScrollers(page)).toEqual(['.tld-big-body' + (width <= 1180 ? '.tld-big-body--one' : '')]);
                const bb = (await bBody.boundingBox())!;
                await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
                await page.mouse.wheel(0, 200);
                await expect.poll(() => bBody.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
                expect(await treeScale(page)).toEqual(tree);

                // Back: the axis's own scrollbar again; Ctrl + wheel over the axis zooms its years.
                await big.locator('.tld-back').click();
                await expect(big).toHaveCount(0);
                const plot = (await page.locator('#timeline-container .tl-body').boundingBox())!;
                await page.mouse.move(plot.x + plot.width * 0.4, plot.y + 120);
                expect(await viewOf(page)).toBeNull();
                await page.keyboard.down('Control');
                await page.mouse.wheel(0, -200);
                await page.keyboard.up('Control');
                await expect.poll(() => viewOf(page)).not.toBeNull();
                expect(await treeScale(page)).toEqual(tree);
            });

            test('"Zoom to the life" in the larger detail: back to the axis zoomed to the life, the panel open, the row in view', async ({ page }) => {
                await openTimeline(page);
                const hanna = row(page, 'Hanna');
                const id = await hanna.getAttribute('data-person-id');
                await hanna.locator('.tl-bar-rect').click();
                await expect(panelOf(page)).toBeVisible();
                await detailAct(page, panelOf(page), 'big');
                const big = bigOf(page);
                await expect(big).toBeVisible();
                await detailAct(page, big, 'life');
                await expect(big).toHaveCount(0);
                await expect(panelOf(page)).toBeVisible();
                expect(await detailId(page)).toBe(id);
                const want = await page.evaluate((pid) => {
                    const r = window.Strom.TreeRenderer.getTimelineModel()!.rows.find(x => x.personId === pid)!;
                    return { start: r.startYear, end: r.endYear };
                }, id);
                const v = (await viewOf(page))!;
                expect(v).not.toBeNull();
                expect(v.from).toBeLessThanOrEqual(want.start);
                expect(v.to).toBeGreaterThanOrEqual(want.end);
                expect(v.to - v.from).toBeLessThan((want.end - want.start) * 1.5);
                // The row in view under the bar (a smooth scroll brings it): the first line of its name block
                // (an open row's block holds its facts too, taller than the room at 620 px).
                await expect.poll(async () => {
                    const [nb, cb] = await Promise.all([
                        page.locator(`#timeline-container .timeline-bar:not(.is-pinned)[data-person-id="${id}"] .tl-name`).boundingBox(),
                        page.locator('#timeline-container').boundingBox(),
                    ]);
                    return nb!.y >= cb!.y && nb!.y + 24 <= cb!.y + cb!.height;
                }).toBe(true);
            });
        });
    }
}
