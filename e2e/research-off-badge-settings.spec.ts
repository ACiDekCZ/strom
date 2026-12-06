import { test, expect, Page } from '@playwright/test';
import {
    fakeBridge, fakeFixes, fakeHistoryR1, historyGed, links, openResearch, openResearchMenu, poll, HISTORY_R1_FEATURES, UUID, type FakeBridge,
} from './research-bridge.js';

/**
 * The mark "Research off · Switch on" in the Table, Research for this tree and Tree fixes (spec 172 §9): the Table's
 * status line carries the mark before the muted "as of …" while a research column shows; Research for this tree has
 * the mark after its title and no row sentence about the research not running, the send line says only what waits;
 * Tree fixes opens while the research is off from its last list, without "Open in the research", and takes its
 * actions back when switched on from the mark. A fake bridge with invented data.
 */

const LIVE = ['live.idle', 'live.stop', 'live.start'];
const LINKS = ['send', 'open', 'live', 'app', 'setup', 'fixes'];

const FIXES: Record<string, unknown>[] = [
    { id: 'places-normalize', title: { en: 'Place names in one form' }, summary: { en: 'Writes each place the same way.' },
        unit: 'place', count: 23, state: 'pending', undoable: false, paid: false },
    { id: 'participant-names', title: { en: 'Names of godparents' }, summary: { en: 'Splits names of godparents.' },
        unit: 'participant', count: 0, state: 'fixed', undoable: true, at: '2026-10-28T15:40:02.000Z', paid: false },
];

const mark = (page: Page, scope: string) => page.locator(`${scope} .research-live--badge`);

async function down(b: FakeBridge, page: Page): Promise<void> {
    b.down = true;
    await poll(page);
}

test.describe('Research off: the Table, Research for this tree, Tree fixes', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('Table: the mark before "as of …" in the status line; switched on, the running research', async ({ page }) => {
        const b = await fakeBridge(page, { features: LIVE, links: LINKS, live: { idleMinutes: 0, writes: [] } });
        await openResearch(page);
        await poll(page);
        await down(b, page);
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            tm.patchResearchLink(tm.getActiveTreeId()!, { syncedAt: '2026-11-10T09:00:00Z' });
        });
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('table'));
        await expect(page.locator('#table-container .tv-grid[role="treegrid"]')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.openTableView('r:research'));
        const res = page.locator('#table-container .tv-status-res');
        await expect(res).toBeVisible();
        await expect(res).toHaveClass(/has-badge/);
        const btn = res.locator('.research-live--badge button.rs-mark');
        await expect(btn).toHaveText('Research off·Switch on');
        await expect(btn).toHaveAttribute('title', 'The research columns show values from the last time the research ran.');
        // The time stays, muted, after the mark: no "Research: as of" beside it.
        await expect(res.locator('.tv-status-res-when')).toHaveText(/^as of \d/);
        await expect(res.locator('.tv-status-res-when')).toHaveAttribute('title', /^Research: as of \d/);
        await expect(res).not.toContainText('Research: as of');
        await btn.click();
        expect(await links(page)).toEqual([`strom-research://live?tree=${UUID}&do=start`]);
        b.down = false;
        await poll(page);
        await expect(res).toHaveText('● Agent and tasks from the running research', { timeout: 15_000 });
        await expect(res.locator('.research-live--badge')).toHaveCount(0);
    });

    test('Table at 390: the mark and the time fit the status line, the legend stays on the screen', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const b = await fakeBridge(page, { features: LIVE, links: LINKS, live: { idleMinutes: 0, writes: [] } });
        await openResearch(page);
        await poll(page);
        await down(b, page);
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            tm.patchResearchLink(tm.getActiveTreeId()!, { syncedAt: '2026-11-10T09:00:00Z' });
        });
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('table'));
        await expect(page.locator('#table-container .tv-grid[role="treegrid"]')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.openTableView('r:research'));
        const btn = page.locator('#table-container .tv-status-res .research-live--badge button.rs-mark');
        await expect(btn).toBeVisible();
        const box = await btn.boundingBox();
        expect(box!.x + box!.width).toBeLessThanOrEqual(390);
        const legend = await page.locator('#table-container .tv-legend-btn').boundingBox();
        expect(legend!.x + legend!.width).toBeLessThanOrEqual(390);
        expect(await page.locator('#table-container .tv-status').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    });

    test('Research for this tree: the mark after the title, no row sentence, the send line says only what waits; switched on in place', async ({ page }) => {
        const history = fakeHistoryR1({ stories: true });
        const ged = historyGed();
        const b = await fakeBridge(page, { features: [...HISTORY_R1_FEATURES, ...LIVE], history, treeGed: ged, links: LINKS, live: { idleMinutes: 0, writes: [] } });
        await openResearch(page, { ged });
        await poll(page);
        await down(b, page);
        await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
        const modal = page.locator('#research-tree-settings-modal');
        await expect(modal).toBeVisible();
        const badge = modal.locator('.research-title-row > h2 + .research-live--badge');
        await expect(badge.getByRole('button')).toHaveText('Research off·Switch on');
        await expect(badge.getByRole('button')).toHaveAttribute('title', 'Changes to the settings and live values work once the research runs.');
        // The rows rest (disabled as before) without a sentence of their own.
        await expect(page.locator('#research-stories-history')).toBeDisabled();
        await expect(modal).not.toContainText("isn't running");
        await expect(modal).not.toContainText('This can be changed once it runs');
        const status = modal.locator('#research-send-status');
        if (await status.isVisible()) await expect(status).not.toContainText("isn't running");
        // Switched on from the mark: the rows come back without opening the dialog again.
        await badge.getByRole('button').click();
        expect(await links(page)).toEqual([`strom-research://live?tree=${UUID}&do=start`]);
        b.down = false;
        await poll(page);
        await expect(badge).toHaveClass(/is-reserved/, { timeout: 15_000 });
        await expect(page.locator('#research-stories-history')).toBeEnabled();
        await expect(modal).toBeVisible();
    });

    test('Tree fixes: opens while off from its last list, the mark after the title, no "Open in the research"; switched on, the actions come back', async ({ page }) => {
        const b = await fakeBridge(page, { features: ['fixes.list', ...LIVE], links: LINKS, fixes: fakeFixes({ fixes: FIXES }), live: { idleMinutes: 0, writes: [] } });
        await openResearch(page);
        await poll(page);
        await expect.poll(() => b.fixes!.asks).toBeGreaterThan(0);
        await down(b, page);
        await openResearchMenu(page, { expandMore: true });
        const item = page.locator('#research-item-fixes');
        // The menu's item keeps its count, without a mark.
        await expect(item.locator('.research-count-badge')).toHaveText('1');
        await expect(item.locator('.research-live--badge')).toHaveCount(0);
        await item.click();
        const modal = page.locator('#research-fixes-modal');
        await expect(modal).toBeVisible();
        const badge = mark(page, '#research-fixes-modal .modal-header');
        await expect(page.locator('#research-fixes-title + .research-live--badge')).toHaveCount(1);
        await expect(badge.getByRole('button')).toHaveText('Research off·Switch on');
        await expect(badge.getByRole('button')).toHaveAttribute('title', 'Fixes can be run once the research runs.');
        await expect(modal.locator('.research-fix')).toHaveCount(2);
        await expect(modal.locator('.research-fix-action')).toHaveCount(0);
        await badge.getByRole('button').click();
        b.down = false;
        await poll(page);
        await expect(badge).toHaveClass(/is-reserved/, { timeout: 15_000 });
        await expect(modal.locator('.research-fix[data-fix="places-normalize"] .research-fix-action')).toHaveCount(1);
        await expect(modal).toBeVisible();
    });
});
