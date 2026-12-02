import { test, expect, Page } from '@playwright/test';
import { startBridge, setHidden, NEW, type Bridge } from './live-park-bridge';

/**
 * A hidden tab lets the research's bridge rest (K063 point 6): hidden for
 * 5 minutes, the app closes its event stream to the bridge and asks nothing;
 * seen again, the stream opens at once and its hello brings what changed
 * meanwhile (a new commit, an agent at work) within 2 s. Hidden shorter, the
 * stream stays. A real local server counts the open streams; the app's
 * clock is Playwright's. Invented data only.
 */

const card = (page: Page, name: string) => page.locator('#tree-canvas .person-card', { hasText: name });

let bridge: Bridge;

test.beforeEach(async ({ page }) => {
    bridge = await startBridge();
    await page.clock.install({ time: new Date('2026-12-02T10:30:00Z') });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => localStorage.setItem('strom-live-motion', '0'));
    await page.goto(`/strom.html?live=${encodeURIComponent(bridge.url)}`);
    await expect(page.locator('#live-panel')).toBeVisible();
    await expect(card(page, 'Ctibor')).toBeVisible();
    await expect.poll(() => bridge.open).toBe(1);
});

test.afterEach(async () => {
    await bridge.close();
});

test.describe('a hidden tab lets the bridge rest (K063)', () => {
    test('hidden 5 minutes: no stream, nothing asked; seen again: a new commit and an agent at work within 2 s', async ({ page }) => {
        await setHidden(page, true);
        await page.clock.fastForward('05:01');
        await expect.poll(() => bridge.open).toBe(0);
        // Still hidden a long while: nothing opens again, nothing is asked.
        const asked = bridge.asks;
        await page.clock.fastForward('20:00');
        await page.waitForTimeout(500);
        expect(bridge.open).toBe(0);
        expect(bridge.asks).toBe(asked);
        // Following goes on (the panel stays, nothing said about a lost bridge).
        await expect(page.locator('#live-panel')).toBeVisible();

        // Meanwhile the research moved on: a new commit, an agent at work.
        bridge.head = NEW;
        bridge.task = 'T0207 Křestní matrika';
        await setHidden(page, false);
        await expect(card(page, 'Zbyslava')).toBeVisible({ timeout: 2000 });
        await expect(page.locator('#live-panel')).toContainText('T0207', { timeout: 2000 });
        expect(bridge.open).toBe(1);
    });

    test('hidden under 5 minutes: the stream stays, and seen again the count starts anew', async ({ page }) => {
        await setHidden(page, true);
        await page.clock.fastForward('04:50');
        await page.waitForTimeout(300);
        expect(bridge.open).toBe(1);
        await setHidden(page, false);
        // Hidden again later: the 5 minutes count from then, not from the first hiding.
        await page.clock.fastForward('01:00');
        await setHidden(page, true);
        await page.clock.fastForward('04:30');
        await page.waitForTimeout(300);
        expect(bridge.open).toBe(1);
        await page.clock.fastForward('00:40');
        await expect.poll(() => bridge.open).toBe(0);
    });
});
