import { test, expect, Page, Route } from '@playwright/test';
import {
    fakeBridge, fakeHistory171, historyGed, openResearch, poll, links, BRIDGE, UUID, HISTORY_MANAGER2_FEATURES, FakeBridge, FakeHistory,
} from './research-bridge.js';

/**
 * The mark "Research off · Switch on" in History (spec 172 §6, 171 U4, M1): History of places says at its heading
 * that the research is off, the state line only "Status as of …" (no sentence "not running", no note line), the
 * tasks "last known"; a click switches the research on in place and the window takes in the live tasks, Plan and
 * "Searching ▾" without being opened again. The person card: the mark only when the device's copy is older than the
 * research's last change (or missing) — with a fresh copy none. A fake bridge with invented data.
 */

const LINKS = ['send', 'open', 'live', 'app', 'setup', 'experiment'];
const FEATURES = [...HISTORY_MANAGER2_FEATURES, 'live.idle', 'live.stop', 'live.start'];

async function setup(page: Page, opts: { width?: number } = {}): Promise<{ bridge: FakeBridge; history: FakeHistory }> {
    if (opts.width) await page.setViewportSize({ width: opts.width, height: 844 });
    const history = fakeHistory171();
    const ged = historyGed();
    const bridge = await fakeBridge(page, { features: FEATURES, history, treeGed: ged, links: LINKS, live: { idleMinutes: 0, writes: [] } });
    await openResearch(page, { ged });
    await poll(page);
    await expect.poll(() => history.reads).toBeGreaterThan(0);
    return { bridge, history };
}

const modal = (page: Page) => page.locator('#history-modal');
const heading = (page: Page) => modal(page).locator('.hm-heading');
const badge = (page: Page) => heading(page).locator('> .research-live--badge');
const stateText = (page: Page) => modal(page).locator('#history-manage-state .hm-state-text');
const cardBadges = (page: Page) => page.locator('#pm-lifeline-body .research-live--badge:not([hidden])');

async function openManager(page: Page): Promise<void> {
    await page.evaluate(() => (window.Strom.UI as unknown as { openHistoryManage(o: object): void }).openHistoryManage({}));
    await expect(modal(page)).toBeVisible();
    await expect(stateText(page).first()).not.toHaveText(/Loading/);
}

async function openCard(page: Page, first = 'Jan'): Promise<void> {
    const id = await page.evaluate((first) =>
        (Object.values(window.Strom.DataManager.getData().persons) as { id: string; firstName: string }[]).find(p => p.firstName === first)!.id, first);
    await page.evaluate((id) => window.Strom.UI.showEditPersonModal(id), id);
    await expect(page.locator('#pm-lifeline-section')).toBeVisible();
}

test.describe('Research off: History', () => {
    test('History of places: the mark in the heading, "Status as of …"; switched on, the tasks, Plan and Searching come without opening again', { tag: '@smoke' }, async ({ page }) => {
        const { bridge } = await setup(page);
        bridge.down = true;
        await poll(page);
        await openManager(page);
        // The mark at the end of the heading, after the tree's name.
        const mark = badge(page).getByRole('button');
        await expect(mark).toHaveText('Research off·Switch on');
        await expect(mark).toHaveAttribute('title', 'News in the history, tasks and search settings show once the research runs.');
        expect(await heading(page).evaluate(h => [...h.children].map(c => c.tagName.toLowerCase() + (c.className ? `.${c.className.split(' ')[0]}` : ''))))
            .toEqual(['h2', 'span.hm-tree', 'span.research-live']);
        await expect(badge(page).locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        // The state: only the copy's time; no sentence about the research not running, no note line.
        await expect(stateText(page)).toHaveText(/^Status as of [^.]+\.$/);
        await expect(modal(page).locator('#history-manage-state .hm-state-note')).toHaveCount(0);
        await expect(modal(page)).not.toContainText('not running');
        // 171 U4: the tasks as last known, no Plan.
        await expect(modal(page).locator('.hm-queue-summary')).toHaveText(/^Last known:/);
        await expect(modal(page).locator('.hm-task-last').first()).toBeVisible();
        await expect(modal(page).locator('.hm-r-plan')).toHaveCount(0);

        await mark.click();
        expect(await links(page)).toEqual([`strom-research://live?tree=${UUID}&do=start`]);
        await expect(badge(page).locator('.rs-mark--pend')).toHaveText('Switching on…');
        bridge.down = false;
        await poll(page);
        // Switched on: the mark's place stays, the window is still open and takes in the live state.
        await expect(badge(page)).toHaveClass(/is-reserved/, { timeout: 15_000 });
        await expect(modal(page)).toBeVisible();
        await expect(stateText(page).first()).not.toHaveText(/^Status as of/);
        await expect(modal(page).locator('.hm-queue-summary')).not.toHaveText(/^Last known/);
        await expect(modal(page).locator('.hm-task-last')).toHaveCount(0);
        await expect(modal(page).locator('.hm-r-plan').first()).toBeVisible();
        await expect(modal(page).locator('#hm-set .hm-set-toggle')).toBeVisible();
        // Opened again with the research on: no mark at all.
        await page.evaluate(() => (window.Strom.UI as unknown as { closeHistoryManage(): void }).closeHistoryManage());
        await openManager(page);
        await expect(badge(page)).toBeHidden();
    });

    test('a phone-sized window (390): the mark on its own line under the heading, whole', async ({ page }) => {
        const { bridge } = await setup(page, { width: 390 });
        bridge.down = true;
        await poll(page);
        await openManager(page);
        const mark = badge(page).getByRole('button');
        await expect(mark).toBeVisible();
        const h2 = await heading(page).locator('h2').boundingBox();
        const box = await mark.boundingBox();
        expect(box!.y).toBeGreaterThan(h2!.y + h2!.height - 2);
        expect(await mark.evaluate(b => b.scrollWidth <= b.clientWidth + 1)).toBe(true);
    });

    test('the look in German at 1440, 1024, 844 x 390 and 390, light and dark: the heading and the mark whole, nothing over another', async ({ page }) => {
        const { bridge } = await setup(page);
        bridge.down = true;
        await poll(page);
        const shots = process.env.STROM_SHOTS_DIR;
        for (const theme of ['light', 'dark']) {
            await page.evaluate((theme) => {
                window.Strom.UI.setLanguage('de' as never);
                window.Strom.SettingsManager.setTheme(theme as never);
            }, theme);
            for (const [w, h] of [[1440, 900], [1024, 768], [844, 390], [390, 844]]) {
                await page.setViewportSize({ width: w, height: h });
                await openManager(page);
                const mark = badge(page).getByRole('button');
                await expect(mark).toBeVisible();
                const fits = await heading(page).evaluate(hd => {
                    const kids = [...hd.children].filter(c => (c as HTMLElement).offsetParent) as HTMLElement[];
                    const boxes = kids.map(k => k.getBoundingClientRect());
                    const over = boxes.some((a, i) => boxes.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
                    // The tree's name ends in an ellipsis by design; the mark's button reaches 6 px past its slot (its hover pad).
                    const wide = [hd, hd.querySelector('h2')!, ...hd.querySelectorAll('.rs-mark')].filter(e => e.scrollWidth > e.clientWidth + 1)
                        .map(e => `${e.tagName}.${e.className} ${e.scrollWidth}/${e.clientWidth}`);
                    const win = hd.closest('.modal-content, .modal')!.getBoundingClientRect();
                    const mk = hd.querySelector('.rs-mark')!.getBoundingClientRect();
                    if (mk.right > win.right || mk.left < win.left) wide.push('mark outside the window');
                    return { over, wide };
                });
                expect(fits, `${theme} ${w}x${h}`).toEqual({ over: false, wide: [] });
                if (shots) await modal(page).screenshot({ path: `${shots}/hm-off-de-${theme}-${w}x${h}.png` });
                await page.evaluate(() => (window.Strom.UI as unknown as { closeHistoryManage(): void }).closeHistoryManage());
            }
        }
    });

    test('the person card: no mark with a fresh copy; the copy older than the research\'s last change — the row and its mark', async ({ page }) => {
        const { bridge, history } = await setup(page);
        bridge.down = true;
        await poll(page);
        await openCard(page);
        await expect(page.locator('#pm-lifeline-body .k-history, #pm-lifeline-body .k-historyGroup').first()).toBeVisible();
        await expect(cardBadges(page)).toHaveCount(0);
        await expect(page.locator('#pm-lifeline-body')).not.toContainText('once it runs');
        await page.evaluate(() => window.Strom.UI.forceCloseModal());

        // The research changed its history, the read did not come back, then it was switched off: the copy is older.
        bridge.down = false;
        let refused = 0;
        await page.route(u => `${u.origin}${u.pathname}` === `${BRIDGE}/history`, (route: Route) => {
            refused++;
            return route.fulfill({ status: 500, body: '' });
        });
        const reads = history.reads;
        history.rev = 'h99';
        history.payload.state.rev = history.rev;
        await poll(page);
        await expect.poll(() => refused).toBeGreaterThan(0);
        bridge.down = true;
        await poll(page);
        expect(history.reads).toBe(reads);
        await openCard(page);
        const row = page.locator('#pm-lifeline-body .k-historyState', { hasText: 'The research completes the history of the person\'s places once it runs.' });
        await expect(row).toBeVisible();
        const mark = row.locator('.research-live--badge.is-inline').getByRole('button');
        await expect(mark).toHaveText('Research off·Switch on');
        await expect(mark).toHaveAttribute('title', 'The research completes the history of places once it runs.');
        // The events of the copy stay.
        await expect(page.locator('#pm-lifeline-body .k-history, #pm-lifeline-body .k-historyGroup').first()).toBeVisible();
    });
});
