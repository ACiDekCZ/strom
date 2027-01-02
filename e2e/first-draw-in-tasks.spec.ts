/**
 * The first drawing of a large tree is cut into tasks (renderer.ts
 * FIRST_DRAW_IN_TASKS), so the page answers in between: the reopened page
 * shows the very same view as one drawn in one go, each card once, the
 * labels of the generations in place, also when another drawing starts
 * while the first one waits.
 */

import { test, expect } from '@playwright/test';
import { openApp } from './helpers.js';
import { allDrawn, drawAtOnce, largeTree, treeView } from './large-tree.js';

test('a large tree reopened: drawn in tasks, the same view as in one go', async ({ page }) => {
    await openApp(page);
    await largeTree(page);
    await page.reload();
    await expect(page.locator('#tree-canvas > .person-card').first()).toBeVisible();
    await allDrawn(page);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const first = await treeView(page);
    expect(first.cards.length).toBeGreaterThan(300);
    expect(new Set(first.cards.map(c => c.split(' ')[0])).size).toBe(first.cards.length);
    expect(first.labels.length).toBeGreaterThan(2);

    // Drawn again in one go, at the same place
    await drawAtOnce(page);
    expect(await treeView(page)).toEqual(first);
});

test('another drawing while the first one waits: every card once', async ({ page }) => {
    await openApp(page);
    await largeTree(page);
    await page.addInitScript(() => {
        // Drawings asked for from the very start, every few milliseconds
        const t = setInterval(() => {
            const r = window.Strom?.TreeRenderer;
            if (r) try { r.render(); } catch { /* not started yet */ }
        }, 5);
        setTimeout(() => clearInterval(t), 1500);
    });
    await page.reload();
    await page.waitForTimeout(2000);
    await allDrawn(page);
    const ids = await page.locator('#tree-canvas > .person-card').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.id));
    expect(ids.length).toBeGreaterThan(300);
    expect(new Set(ids).size).toBe(ids.length);
});

test('a large tree reopened: the cards do not wait for the lineage index, it is ready soon after; a highlighting list has its marks at once', async ({ page }) => {
    await openApp(page);
    await largeTree(page);
    // What the index was when the first cards came
    await page.addInitScript(() => {
        const w = window as unknown as { __indexAtCards?: boolean };
        new MutationObserver((_, o) => {
            if (!document.querySelector('#tree-canvas > .person-card')) return;
            o.disconnect();
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            w.__indexAtCards = !!(window as any).Strom.DataManager.lineageIndexCache;
        }).observe(document, { childList: true, subtree: true });
    });
    const atCards = () => page.evaluate(() => (window as unknown as { __indexAtCards?: boolean }).__indexAtCards);
    await page.reload();
    await expect(page.locator('#tree-canvas > .person-card').first()).toBeVisible();
    expect(await atCards()).toBe(false);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await expect.poll(() => page.evaluate(() => !!(window as any).Strom.DataManager.lineageIndexCache)).toBe(true);

    await page.evaluate(async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { DataManager, TreeManager } = window.Strom as any;
        const list = DataManager.createPersonList({ name: 'Zvonkaři', dynamic: false, personIds: ['p0'] });
        DataManager.setPersonListAlert(list.id, { on: true, symbol: { t: 'emoji', v: '🎖️' }, preset: 'soldier', where: { card: true, table: false }, gift: false });
        await TreeManager.flush();
    });
    await page.reload();
    await expect(page.locator('#tree-canvas > .person-card[data-id="p0"] .ua-pill')).toHaveCount(1);
    expect(await atCards()).toBe(true);
});
