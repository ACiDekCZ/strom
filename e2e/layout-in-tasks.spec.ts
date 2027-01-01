/**
 * The layout of a tree above LARGE_TREE_CARDS (src/layout/pipeline/pack-large.ts)
 * runs in tasks (renderer.ts layoutAhead): the drawn tree stays until the next
 * one is there, the page says that it loads and answers, and another person
 * chosen meanwhile wins, the unfinished layout thrown away.
 */

import { test, expect } from '@playwright/test';
import { openApp } from './helpers.js';
import { allDrawn, CHILDREN_OF_THOUSANDS, drawAtOnce, largeTree } from './large-tree.js';

const places = (): string[] => [...window.Strom.TreeRenderer.getPositions()].map(([id, p]) => `${id} ${p.x} ${p.y}`);

test('another person chosen while a large tree is laid out', async ({ page }) => {
    test.slow();
    await openApp(page);
    await largeTree(page, false, CHILDREN_OF_THOUSANDS);
    await page.evaluate(() => window.Strom.TreeRenderer.setFocusDepth(1, 9));
    await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.getPositions().size)).toBeGreaterThan(3000);
    await allDrawn(page);
    // A slower computer: the layout takes long enough to be met halfway
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const seen = await page.evaluate(async () => {
        const renderer = window.Strom.TreeRenderer, cards = () => document.querySelectorAll('#tree-canvas > .person-card').length;
        const was = [...renderer.getPositions().keys()], drawn = cards();
        const frames: { cards: number; toast: string }[] = [];
        let on = true;
        const look = (): void => { if (!on) return; frames.push({ cards: cards(), toast: document.querySelector('.toast--work, .toast--progress')?.textContent ?? '' }); requestAnimationFrame(look); };
        requestAnimationFrame(look);
        // The first one's wife: as large a tree as his
        const first = renderer.setFocus('p1' as never);
        for (let i = 0; i < 300 && !frames.at(-1)?.toast; i++) await new Promise(r => requestAnimationFrame(r));
        const halfway = { toast: frames.at(-1)?.toast, cards: cards(), same: [...renderer.getPositions().keys()].length === was.length };
        const second = renderer.setFocus('p2' as never);
        await Promise.all([first, second]);
        on = false;
        return { was: was.length, drawn, halfway, frames };
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    expect(seen.was).toBeGreaterThan(3000);
    // Said what it does, the tree drawn before still there
    expect(seen.halfway.toast).toBe('Loading…');
    expect(seen.drawn).toBeGreaterThan(0);
    expect(seen.halfway.cards).toBe(seen.drawn);
    expect(seen.halfway.same).toBe(true);
    // Never an empty canvas
    expect(Math.min(...seen.frames.map(f => f.cards))).toBeGreaterThan(0);

    expect(await page.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId())).toBe('p2');
    const inTasks = await page.evaluate(places);
    await drawAtOnce(page);
    expect(await page.evaluate(places)).toEqual(inTasks);
});
