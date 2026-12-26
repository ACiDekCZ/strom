import { test, expect, Page } from '@playwright/test';
import { poll } from './research-bridge.js';
import { setup } from './research-excerpts.js';

/**
 * A source's image left out of the research's file, opened in a window of
 * its own: it comes through the main window's bridge, and when it cannot,
 * the true reason is said. A mocked bridge, invented data.
 */

const viewer = (p: Page) => p.locator('#source-viewer-modal');
const said = (p: Page) => viewer(p).locator('.viewer-image-held-text');

const openSource = (p: Page, ref: string) => p.evaluate((r) => {
    const src = Object.values(window.Strom.DataManager.getData().sources ?? {}).find((s: any) => s.refn === r) as any;
    window.Strom.UI.showSourceViewer(src.id, null);
}, ref);

async function openWindow(page: Page): Promise<Page> {
    const [sat] = await Promise.all([
        page.waitForEvent('popup'),
        page.evaluate(() => { window.Strom.Windows!.openSatellite('family' as never); }),
    ]);
    await sat.setViewportSize({ width: 1200, height: 800 });
    await expect(sat.locator('html')).not.toHaveClass(/app-loading/);
    await expect.poll(() => sat.evaluate(() => Object.keys(window.Strom.DataManager.getData().sources ?? {}).length)).toBeGreaterThan(1);
    return sat;
}

test.describe('an image only in the research, in a window of its own', () => {
    test('never opened in the main window: it is asked for through it and shown', async ({ page }) => {
        const { ex } = await setup(page);
        const sat = await openWindow(page);
        const direct: string[] = [];
        sat.on('request', r => { if (r.url().includes('/excerpt')) direct.push(r.url()); });
        await openSource(sat, 'S0002');
        await expect(viewer(sat).locator('.viewer-excerpt.is-from-research')).toHaveCount(1);
        await expect.poll(() => viewer(sat).locator('.viewer-excerpt.is-from-research img').first()
            .evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
        expect(ex.asks).toEqual(['S0002/C0003']);
        expect(direct).toEqual([]);
        // The main window has it as well, with no other question.
        await openSource(page, 'S0002');
        await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(1);
        expect(ex.asks).toHaveLength(1);
    });

    test('the research not running, then the main window closed: each said as it is, not the size', async ({ page }) => {
        const { b, ex } = await setup(page);
        const sat = await openWindow(page);
        b.down = true;
        await poll(page);
        await openSource(sat, 'S0002');
        await expect(said(sat)).toHaveText('The image is in the research. It loads once the research runs on this computer.');
        // It runs again with the source open: the image comes by itself.
        b.down = false;
        await poll(page);
        await expect(viewer(sat).locator('.viewer-excerpt.is-from-research')).toHaveCount(1);
        expect(ex.asks).toEqual(['S0002/C0003']);
        await page.close();
        await openSource(sat, 'S0001');
        await expect(said(sat)).toHaveText('2 images are in the research. Research actions go through the main window of the app; the main window is not open now.', { timeout: 15_000 });
    });
});
