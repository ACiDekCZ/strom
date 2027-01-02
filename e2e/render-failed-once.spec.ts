import { test, expect } from '@playwright/test';
import { openApp, seedTree, card } from './helpers.js';

/** Invented people. */
test('a drawing that fails while a live load waits: told to who asked, no unhandled error beside it', async ({ page }) => {
    await openApp(page);
    await seedTree(page, { a: { firstName: 'Orvin', lastName: 'Kvelden' } }, 'Kvelden', 'a');
    await expect(card(page, 'Orvin')).toBeVisible();
    const told = await page.evaluate(async () => {
        const unhandled: string[] = [];
        window.addEventListener('unhandledrejection', e => { unhandled.push(String(e.reason)); e.preventDefault(); });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const R = window.Strom.TreeRenderer as any;
        R.drawOnce = async () => { throw new Error('drawing failed'); };
        R.liveWaiting = true;
        const caught = await R.renderToEnd(() => R.renderAfterLive()).then(() => 'nothing', (e: Error) => e.message);
        delete R.drawOnce;
        R.liveWaiting = false;
        await new Promise(r => setTimeout(r, 300));
        return { caught, unhandled };
    });
    expect(told).toEqual({ caught: 'drawing failed', unhandled: [] });
});
