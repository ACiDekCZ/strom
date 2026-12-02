import { test, expect, Page } from '@playwright/test';
import { startBridge, setHidden, NEW, type Bridge } from './live-park-bridge';

/**
 * The research's stream rests only while every window of the app is hidden
 * (K063 with spec 161 and the overview's window): the main window hidden, a
 * section's window (or the whole overview's) seen, drawn from the main
 * window's state, keeps the stream open; both hidden 5 minutes, it closes;
 * the satellite seen again opens it, and what changed meanwhile is in that
 * window within 2 s. A real local server counts the open streams; the
 * clock is Playwright's (both windows'). Invented data only.
 */

const ov = (p: Page) => p.locator('#research-overview');
const queueRow = (p: Page, id: string) => ov(p).locator(`#ov-sec-queue .live-queue-row[data-task="${id}"]`);

/** Time passes a minute at a time: every window's timers run (the satellites' word that they are seen, the main window's status). */
async function pass(page: Page, minutes: number): Promise<void> {
    for (let i = 0; i < minutes; i++) {
        await page.clock.fastForward('01:00');
        await page.waitForTimeout(100);
    }
}

/** The Queue alone in a window of its own (⧉ in its heading in the docked overview). */
async function sectionWindow(page: Page): Promise<Page> {
    await page.locator('#live-panel .live-panel-expand').click();
    await expect(ov(page)).toBeVisible();
    const [popup] = await Promise.all([
        page.context().waitForEvent('page'),
        ov(page).getByRole('button', { name: 'Queue: Open in a window' }).click(),
    ]);
    await popup.waitForLoadState('domcontentloaded');
    await expect(popup.locator('#research-overview.research-overview--section')).toBeVisible();
    return popup;
}

/** The whole overview in its window (the ⧉ menu of the views). */
async function overviewWindow(page: Page): Promise<Page> {
    await page.locator('#view-window-btn').click();
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
    await popup.waitForLoadState('domcontentloaded');
    await expect(popup.locator('#research-overview.research-overview--window')).toBeVisible();
    return popup;
}

async function unfoldQueue(p: Page): Promise<void> {
    const head = ov(p).locator('.live-section__head[aria-controls="ov-sec-queue"]');
    if (await head.count() && await head.getAttribute('aria-expanded') === 'false') await head.click();
}

let bridge: Bridge;

test.beforeEach(async ({ page }) => {
    bridge = await startBridge();
    await page.clock.install({ time: new Date('2026-12-02T10:30:00Z') });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => localStorage.setItem('strom-live-motion', '0'));
    await page.goto(`/strom.html?live=${encodeURIComponent(bridge.url)}`);
    await expect(page.locator('#live-panel')).toBeVisible();
    await expect.poll(() => bridge.open).toBe(1);
});

test.afterEach(async () => {
    await bridge.close();
});

for (const [name, open] of [['a section\'s window', sectionWindow], ['the overview\'s window', overviewWindow]] as const) {
    test(`the main window hidden, ${name} seen: the stream stays; both hidden 5 minutes: it rests; the window seen again: the news there within 2 s`, async ({ page }) => {
        const popup = await open(page);
        await unfoldQueue(popup);
        await expect(queueRow(popup, 'T0101')).toBeVisible();
        expect(bridge.open).toBe(1);

        // The main window hidden 10 minutes, the satellite seen all along.
        await setHidden(page, true);
        await pass(page, 10);
        expect(bridge.open).toBe(1);

        // The satellite hidden too: 5 minutes later the stream rests, and stays so.
        await setHidden(popup, true);
        await pass(page, 4);
        expect(bridge.open).toBe(1);
        await pass(page, 2);
        await expect.poll(() => bridge.open).toBe(0);
        const asked = bridge.asks;
        await pass(page, 10);
        expect(bridge.open).toBe(0);
        expect(bridge.asks).toBe(asked);

        // Meanwhile the research moved on; the satellite seen again: the stream opens, its news in the window within 2 s.
        bridge.head = NEW;
        bridge.queue = [{ id: 'T0101', text: 'Matriky Smrkov', state: 'next' }, { id: 'T0102', text: 'Urbář Lhoty', state: 'next' }];
        await setHidden(popup, false);
        await expect(queueRow(popup, 'T0102')).toBeVisible({ timeout: 2000 });
        expect(bridge.open).toBe(1);
    });
}

test('a satellite closed counts no more: 5 minutes after it went (seen until then), the stream rests', async ({ page }) => {
    const popup = await sectionWindow(page);
    await setHidden(page, true);
    await pass(page, 6);
    expect(bridge.open).toBe(1);
    await popup.close();
    await pass(page, 4);
    expect(bridge.open).toBe(1);
    await pass(page, 2);
    await expect.poll(() => bridge.open).toBe(0);
});
