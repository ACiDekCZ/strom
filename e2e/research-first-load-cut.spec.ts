import { test, expect, type Page } from '@playwright/test';
import { card, openApp } from './helpers.js';
import { BRIDGE, UUID, fakeBridge, openResearch, researchGed } from './research-bridge.js';
import { firstLoadState, leaveListOnly, noteFirstList } from './cut-first-load.js';

/**
 * The page ended in the first load of a research's tree on the computer, between the list and the tree (package
 * 0102): the app opens the tree, finds nothing of it and loads it again from the running research by itself, in its
 * place; without the research running the bar says the tree is missing, as before. Invented data (research-bridge.ts).
 */

const treesOf = (page: Page) => page.evaluate((id) => window.Strom.TreeManager.getTrees().filter(t => t.research?.id === id).length, UUID);

/** The research opened once with its bridge known, and the disk as a page that ended in that load leaves it. */
async function cutLoad(page: Page): Promise<{ origin: string }> {
    await noteFirstList(page);
    await fakeBridge(page);
    await openResearch(page);
    await page.evaluate(() => window.Strom.TreeManager.flush());
    const origin = new URL(page.url()).origin;
    await page.close();
    return { origin };
}

// A failure says by what the app decided: whether the tree counts as never loaded, its bridge, what was said.
test.afterEach(async ({ context }, info) => {
    if (info.status === info.expectedStatus) return;
    for (const p of context.pages()) console.log('first load:', await firstLoadState(p, UUID).catch(err => String(err)));
});

test('the research is running: the tree comes back by itself, in its place', async ({ page, context }) => {
    const { origin } = await cutLoad(page);
    await leaveListOnly(context, origin, UUID, BRIDGE);
    const back = await context.newPage();
    const b = await fakeBridge(back, { treeGed: researchGed() });
    await openApp(back);
    await expect(card(back, 'Jan')).toBeVisible({ timeout: 15000 });
    expect(await treesOf(back)).toBe(1);
    await expect(back.locator('#locked-data-notice')).toHaveCount(0);
    expect(b.sends, 'nothing sent').toHaveLength(0);
    expect(b.inbox, 'nothing sent').toHaveLength(0);
});

test('the research is not running: said missing as before, with Try again that brings it', async ({ page, context }) => {
    const { origin } = await cutLoad(page);
    await leaveListOnly(context, origin, UUID, BRIDGE);
    const back = await context.newPage();
    const b = await fakeBridge(back, { down: true });
    await openApp(back);
    await expect(back.locator('#locked-data-notice')).toContainText('The saved tree is missing', { timeout: 15000 });
    b.down = false;
    await back.locator('.toast[data-kind="tree-load"], .toast', { hasText: 'Try again' }).getByRole('button', { name: 'Try again' }).first().click();
    await expect(card(back, 'Jan')).toBeVisible({ timeout: 15000 });
    await expect(back.locator('#locked-data-notice')).toHaveCount(0);
    expect(await treesOf(back)).toBe(1);
});
