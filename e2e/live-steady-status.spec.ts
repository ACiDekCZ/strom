import { test, expect, type Page } from '@playwright/test';
import { startBridge, type Bridge } from './live-park-bridge.js';

/**
 * The research tells a change only once its writes stop coming (it makes the
 * tree for the app first). The overview on screen shows a series of writes as
 * it goes: its lists follow the research's status within a few seconds, the
 * tree waits for the event, and a status with nothing new draws nothing.
 * Invented data only.
 */

let b: Bridge;
test.beforeEach(async () => { b = await startBridge(); });
test.afterEach(async () => { await b.close(); });

const queue = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `T02${String(i).padStart(2, '0')}`, text: `Matriky Smrkov ${i + 1}`, state: 'next' }));

/** Time goes on past the next regular look; its answer is read. */
async function nextLook(page: Page): Promise<void> {
    const before = b.statusAsks;
    await page.clock.runFor(5100);
    await expect.poll(() => b.statusAsks).toBeGreaterThan(before);
}

test('a series of writes is shown as it goes, not only after the last one; the same version draws nothing', async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/strom.html?live=${encodeURIComponent(b.url)}`);
    await page.locator('#live-panel .live-panel-expand').click();
    const ov = page.locator('#research-overview');
    await expect(ov).toContainText('Matriky Smrkov');
    const trees = b.gedAsks;

    // Two writes of a series: no event comes meanwhile, each is in the overview after the next look.
    for (const n of [2, 3]) {
        b.head = `5e71e5${n}`;
        b.queue = queue(n);
        await nextLook(page);
        await expect(ov).toContainText(`Matriky Smrkov ${n}`);
    }
    // The tree waits for the research's own event.
    expect(b.gedAsks).toBe(trees);

    // Nothing new: the status is looked at, nothing is drawn again.
    await page.evaluate(() => {
        const w = window as unknown as { drawn: number };
        w.drawn = 0;
        new MutationObserver((list) => { w.drawn += list.length; }).observe(document.getElementById('research-overview')!, { childList: true, subtree: true });
    });
    await nextLook(page);
    await nextLook(page);
    expect(await page.evaluate(() => (window as unknown as { drawn: number }).drawn)).toBe(0);

    // The overview closed: no more looks.
    await page.keyboard.press('Escape');
    await expect(ov).toHaveCount(0);
    await page.clock.runFor(1000);
    const closed = b.statusAsks;
    await page.clock.runFor(6000);
    expect(b.statusAsks).toBe(closed);
});
