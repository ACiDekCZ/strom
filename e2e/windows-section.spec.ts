/**
 * An overview section in a window of its own (spec 161 K1.1–K1.8, P2): ⧉ in
 * a section's heading opens that section alone in a window (`okno=overview&sec=`),
 * drawn from the main window's snapshot as the overview's window is; the Diary
 * takes the day and the view along; the Queue reads its pages through the main
 * window. The overview shows a row "is in a separate window" in the section's
 * place, which brings the window to the front; the section's window is never
 * opened twice. Closed, the section comes back in its place with its state. The
 * main window reloaded: the row again, the window live; closed: the window frozen
 * with "Open Strom". The browser blocking the window: its toast, the section
 * stays. The window asks no bridge and writes nothing of the tree. A fake
 * bridge with invented data.
 */

import { test, expect, Page, Route } from '@playwright/test';
import { BRIDGE, ManagedBridge, followManaged, openOverview, overview } from './live-directions-bridge';

const TODAY = '2026-11-21';
const FEATURES = ['directions.edit', 'directions.order', 'queue.page', 'queue.search', 'diary'];

/** 120 tasks up next, read by pages (the status sends its window of 14). */
function queue(): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (let i = 1; i <= 120; i++) out.push({ id: `T${String(700 + i).padStart(4, '0')}`, text: `Matriky Smrkov ${i}`, state: 'next', research: 'G0001' });
    return out;
}

function session(id: string, started: string, what: string): Record<string, unknown> {
    return { id, started, ended: started.replace('T08', 'T09'), state: 'closed', line: { id: 'G0001', name: 'Fíškovi ze Smrkova' },
        about: [], searches: [], persons: [], facts: [], task: { id: 'T0101', what, outcome: 'done' } };
}

const DAYS: Record<string, Record<string, unknown>> = {
    [TODAY]: { day: TODAY, sessions: 1, tasksDone: 1, tasksParked: 0, persons: 0, facts: 0, summary: [], about: [],
        entries: [session('N0201', `${TODAY}T08:00:00Z`, 'Křest Jana Fíška')] },
    '2026-11-18': { day: '2026-11-18', sessions: 1, tasksDone: 1, tasksParked: 0, persons: 0, facts: 0, summary: [], about: [],
        entries: [session('N0202', '2026-11-18T08:00:00Z', 'Urbář Lhoty')] },
};

/** The research's diary on the main window's routes; each read's query kept. */
async function fakeDiary(page: Page): Promise<string[]> {
    const reads: string[] = [];
    await page.route(`${BRIDGE}/diary*`, async (route: Route) => {
        const q = new URL(route.request().url()).searchParams;
        q.delete('app');
        reads.push(q.toString());
        const to = q.get('to') ?? q.get('day') ?? TODAY;
        const n = Number(q.get('days') ?? 1);
        const from = q.get('from') ?? new Date(Date.parse(`${to}T00:00:00Z`) - (n - 1) * 86_400_000).toISOString().slice(0, 10);
        const inRange = Object.keys(DAYS).filter(k => k >= from && k <= to).sort().reverse().map(k => DAYS[k]);
        const last = Object.keys(DAYS).filter(k => k < from).sort().reverse()[0];
        return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
            body: JSON.stringify({ from, to, days: inRange, ...(inRange.length === 0 && last ? { last } : {}) }) });
    });
    return reads;
}

async function follow(page: Page): Promise<ManagedBridge> {
    const b = await followManaged(page, { features: FEATURES, queue: queue(), paged: true });
    await fakeDiary(page);
    await openOverview(page);
    return b;
}

const winBtn = (p: Page, label: string) => overview(p).getByRole('button', { name: `${label}: Open in a window` });
const away = (p: Page, sec: string) => overview(p).locator(`.live-section__head--away[data-sec="${sec}"]`);
const size = (p: Page) => p.evaluate(() => window.Strom.Windows?.size ?? 0);

/** A section's window opened by a click; every request it makes to the bridge is kept. */
async function sectionWindow(page: Page, sec: string, click: () => Promise<void>): Promise<{ popup: Page; asked: string[] }> {
    const [popup] = await Promise.all([page.context().waitForEvent('page'), click()]);
    const asked: string[] = [];
    popup.on('request', (req) => { if (req.url().startsWith(BRIDGE.slice(0, 22))) asked.push(req.url()); });
    await popup.waitForLoadState('domcontentloaded');
    expect(popup.url()).toContain('okno=overview');
    expect(popup.url()).toContain(`sec=${sec}`);
    await expect(popup.locator('#research-overview.research-overview--section')).toBeVisible();
    return { popup, asked };
}

/** The main window's focusWindow calls (what the row away and a second ⧉ reach). */
async function spyFocus(page: Page): Promise<() => Promise<number>> {
    await page.evaluate(() => {
        const reg = window.Strom.Windows as unknown as { focusWindow(id: string): Promise<boolean> };
        const w = window as unknown as { __focus: number };
        w.__focus = 0;
        const focus = reg.focusWindow.bind(reg);
        reg.focusWindow = (id: string) => { w.__focus++; return focus(id); };
    });
    return () => page.evaluate(() => (window as unknown as { __focus: number }).__focus);
}

test.describe('an overview section in a window of its own', () => {
    test.use({ viewport: { width: 1440, height: 900 }, timezoneId: 'UTC' });

    test('the Diary: ⧉ in its heading opens it alone with its day and view; the row in its place brings it forward; closed, the Diary back as it was', async ({ page }) => {
        // The Diary's day is the research's; the clock fixed for its labels (only here: a frozen clock stops a window's hello again).
        await page.clock.setFixedTime(new Date(`${TODAY}T14:00:00Z`));
        await follow(page);
        const diary = overview(page).locator('#ov-sec-timeline');
        await expect(diary.locator('.dv-day-label')).toHaveText('Today');
        // The day before and the view Sessions, here.
        await diary.locator('[data-diary-focus="prev"]').click();
        await expect(diary.locator('.dv-day-label')).toHaveText('Wed 18 Nov');
        await diary.locator('.dv-views [role="radio"]').nth(2).click();
        await expect(winBtn(page, 'Diary')).toHaveAttribute('title', 'Open in a window');

        const { popup, asked } = await sectionWindow(page, 'timeline', () => winBtn(page, 'Diary').click());
        const focusCalls = await spyFocus(page);
        // The window: the Diary alone, its heading says the section, the tree and the overview.
        const ov = popup.locator('#research-overview');
        await expect(ov.locator('[id^="ov-sec-"]')).toHaveCount(1);
        await expect(ov.locator('#ov-sec-timeline .dv-day-label')).toHaveText('Wed 18 Nov');
        await expect(ov.locator('#ov-sec-timeline .dv-views [role="radio"]').nth(2)).toHaveAttribute('aria-checked', 'true');
        await expect(ov.locator('.research-overview__head h1')).toHaveText('Diary');
        await expect(ov.locator('.research-overview__head .research-overview__name')).toContainText('· Research overview');
        await expect(popup).toHaveTitle(/^Diary · Research overview · .+ – Strom/);
        await expect(ov.locator('.live-section__window')).toHaveCount(0);

        // The overview here: a row in the Diary's place; the other sections stay.
        await expect(diary).toHaveCount(0);
        await expect(away(page, 'timeline')).toContainText('Diary');
        await expect(away(page, 'timeline')).toHaveAttribute('aria-label', 'Diary is in a separate window · click brings it to the front');
        await expect(overview(page).locator('.live-section__head[aria-controls="ov-sec-queue"]')).toBeVisible();
        // A click on the row: the window to the front, no second one.
        await away(page, 'timeline').click();
        await expect.poll(focusCalls).toBe(1);
        expect(await size(page)).toBe(1);
        expect(asked).toEqual([]);

        // Closed: the Diary back in its place, marked, with its day and view.
        await popup.close();
        await expect.poll(() => size(page)).toBe(0);
        await expect(away(page, 'timeline')).toHaveCount(0);
        await expect(diary).toBeVisible();
        await expect(overview(page).locator('.live-section__head[aria-controls="ov-sec-timeline"]')).toHaveClass(/is-moved/);
        await expect(diary.locator('.dv-day-label')).toHaveText('Wed 18 Nov');
        await expect(diary.locator('.dv-views [role="radio"]').nth(2)).toHaveAttribute('aria-checked', 'true');
    });

    test('the Queue of 120: its pages read through the main window; the main window reloaded: the row again, the window live; closed: the window frozen, Open Strom: live again', async ({ page }) => {
        const b = await follow(page);
        const { popup, asked } = await sectionWindow(page, 'queue', () => winBtn(page, 'Queue').click());
        const ov = popup.locator('#research-overview');
        const rows = ov.locator('#ov-sec-queue .live-queue > .live-queue-row[data-task]');
        // The status's window of the queue (14 up next), the section unfolded in its own window.
        await expect(rows).toHaveCount(14);
        await ov.locator('.research-overview__queue-search-input').fill('Smrkov');
        await expect(ov.locator('.research-overview__queue-result')).toHaveText('120 tasks found');
        await expect(rows).toHaveCount(50);
        await ov.locator('.live-queue-load').click();
        await expect(rows).toHaveCount(100);
        expect(b.queueReads).toEqual(['count=50&q=Smrkov', 'from=50&count=50&q=Smrkov']);
        await expect(away(page, 'queue')).toBeVisible();

        // F5 in the main window: the window says hello again, the row comes back, the window stays live.
        await page.reload();
        // The overview opens again by itself (it was open); else ⤢ opens it.
        const expand = page.locator('#live-panel .live-panel-expand');
        await expect.poll(async () => await overview(page).isVisible() || await expand.isVisible(), { timeout: 10_000 }).toBe(true);
        await expect.poll(() => size(page), { timeout: 10_000 }).toBe(1);
        if (!await overview(page).isVisible()) await openOverview(page);
        await expect(away(page, 'queue')).toBeVisible();
        await expect(overview(page).locator('#ov-sec-queue')).toHaveCount(0);
        await expect(ov.locator('.research-overview__strip')).toHaveCount(0);
        await expect(rows.first()).toBeVisible();

        // The main window closed: the strip, the last state frozen; Open Strom: a main window again, live.
        await page.close();
        const strip = ov.locator('.research-overview__strip');
        await expect(strip).toBeVisible({ timeout: 6000 });
        await expect(strip.locator('.sat-strip-text')).toHaveText(/^The main window is closed · as of .+, read-only$/);
        await expect(rows.first()).toBeVisible();
        // The heading as the overview draws the section, with its count (ZADANI_DEV §2).
        await expect(ov.locator('.research-overview__head h1')).toHaveText('Queue · 120');
        const [main] = await Promise.all([popup.context().waitForEvent('page'), strip.getByRole('button', { name: 'Open Strom' }).click()]);
        await main.waitForLoadState('domcontentloaded');
        await expect(ov.locator('.research-overview__strip')).toHaveCount(0, { timeout: 10_000 });
        await expect(ov.locator('[data-greyed]')).toHaveCount(0);
        expect(asked).toEqual([]);
        await popup.close();
        await main.close();
    });

    test('the overview\'s own window: ⧉ of a section opens its window from there, the row in its place brings it forward; ⧉ twice: one window', async ({ page }) => {
        await follow(page);
        await page.locator('#view-window-btn').click();
        const [whole] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
        await whole.waitForLoadState('domcontentloaded');
        const wov = whole.locator('#research-overview.research-overview--window');
        await expect(wov).toBeVisible();
        const btn = wov.getByRole('button', { name: 'Queue: Open in a window' });
        const { popup } = await sectionWindow(whole, 'queue', () => btn.click());
        await expect(popup.locator('#research-overview #ov-sec-queue')).toBeVisible();
        await expect.poll(() => size(page)).toBe(2);
        // In the overview's window: the row in the Queue's place.
        const row = wov.locator('.live-section__head--away[data-sec="queue"]');
        await expect(row).toBeVisible();
        await expect(wov.locator('#ov-sec-queue')).toHaveCount(0);
        const focusCalls = await spyFocus(page);
        await row.click();
        await expect.poll(focusCalls).toBe(1);
        // The section's window opened a second time (a stale click): it closes, the first one stays.
        await page.evaluate(() => (window.Strom.Windows as unknown as { openSatellite(k: string, i?: unknown, s?: string): string | null })
            .openSatellite('overview', undefined, 'queue'));
        await expect.poll(() => size(page), { timeout: 10_000 }).toBe(2);
        await popup.close();
        await expect(wov.locator('.live-section__head[aria-controls="ov-sec-queue"]')).toBeVisible();
        await expect(row).toHaveCount(0);
        await whole.close();
    });

    test('the browser blocks the window: its toast with Try again; the section stays in the overview', async ({ page }) => {
        await follow(page);
        await page.evaluate(() => { (window as unknown as { __open: typeof window.open }).__open = window.open; window.open = (() => null) as typeof window.open; });
        await winBtn(page, 'Queue').click();
        const toast = page.locator('.toast[data-kind="window-blocked"]');
        await expect(toast).toContainText('The browser blocked the new window.');
        await expect(overview(page).locator('.live-section__head[aria-controls="ov-sec-queue"]')).toBeVisible();
        await expect(away(page, 'queue')).toHaveCount(0);
        expect(await size(page)).toBe(0);
        // Allowed now: Try again opens it.
        await page.evaluate(() => { window.open = (window as unknown as { __open: typeof window.open }).__open; });
        const { popup } = await sectionWindow(page, 'queue', () => toast.getByRole('button').first().click());
        await expect(away(page, 'queue')).toBeVisible();
        await popup.close();
    });
});
