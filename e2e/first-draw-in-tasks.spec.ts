/**
 * The first drawing of a large tree is cut into tasks (renderer.ts
 * FIRST_DRAW_IN_TASKS), so the page answers in between: the reopened page
 * shows the very same view as one drawn in one go, each card once, the
 * labels of the generations in place, also when another drawing starts
 * while the first one waits.
 */

import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers.js';

/** Five generations of invented people, more than the threshold, and all of them reachable from the first. */
async function largeTree(page: Page): Promise<void> {
    await page.evaluate(async () => {
        const persons: Record<string, unknown> = {}, partnerships: Record<string, unknown> = {};
        let n = 0;
        const person = (gender: string, parentIds: string[]): string => {
            const id = `p${n++}`;
            persons[id] = { id, firstName: `Zkusmo${n}`, lastName: 'Zvonek', gender, isPlaceholder: false, parentIds, childIds: [], partnerships: [] };
            return id;
        };
        const family = (id: string, depth: number): void => {
            const q = person('female', []), u = `u${id}`;
            const kids = depth === 0 ? [] : [0, 1, 2, 3].map(() => person('male', [id, q]));
            partnerships[u] = { id: u, person1Id: id, person2Id: q, childIds: kids, status: 'married' };
            for (const p of [id, q]) Object.assign(persons[p] as object, { partnerships: [u], childIds: kids });
            for (const k of kids) family(k, depth - 1);
        };
        family(person('male', []), 4);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (window as any).Strom.DataManager.importAsNewTree({ persons, partnerships, defaultPersonId: 'p0' }, 'Zvonek');
    });
}

const view = (page: Page) => page.evaluate(() => ({
    cards: [...document.querySelectorAll<HTMLElement>('#tree-canvas > .person-card')].map(c => `${c.dataset.id} ${c.style.left} ${c.style.top} ${c.className}`),
    lines: document.getElementById('tree-lines')!.innerHTML,
    labels: [...document.querySelectorAll<HTMLElement>('#gen-labels .gen-label')].map(l => l.style.display === 'none' ? 'hidden' : `${l.textContent} ${l.style.top} ${l.style.transform}`),
}));

test('a large tree reopened: drawn in tasks, the same view as in one go', async ({ page }) => {
    await openApp(page);
    await largeTree(page);
    await page.reload();
    await expect(page.locator('#tree-canvas > .person-card').first()).toBeVisible();
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const first = await view(page);
    expect(first.cards.length).toBeGreaterThan(300);
    expect(new Set(first.cards.map(c => c.split(' ')[0])).size).toBe(first.cards.length);
    expect(first.labels.length).toBeGreaterThan(2);

    // Drawn again in one go, at the same place
    await page.evaluate(async () => { await window.Strom.TreeRenderer.renderAsync(); });
    expect(await view(page)).toEqual(first);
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
    const ids = await page.locator('#tree-canvas > .person-card').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.id));
    expect(ids.length).toBeGreaterThan(300);
    expect(new Set(ids).size).toBe(ids.length);
});
