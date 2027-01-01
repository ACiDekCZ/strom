/**
 * A large tree shows its cards and lines after every kind of move, also far
 * beyond the largest place a browser can lay out (2^31/64 px, src/canvas-origin.ts).
 */
import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers.js';
import { allDrawn, largeTree } from './large-tree.js';

/** The layout moved far to the right, past 33 554 432 px, as a tree of hundreds of thousands of cards may be. */
const farLayout = (page: Page, by = 36_000_000): Promise<void> => page.evaluate(by => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const R = window.Strom.TreeRenderer as any, own = R.viewLayoutSteps;
    R.viewLayoutSteps = function* (...a: unknown[]) {
        const r = yield* own.apply(R, a);
        for (const p of r.positions.values()) p.x += by;
        for (const c of r.connections) {
            for (const k of ['stemX', 'branchLeftX', 'branchRightX', 'connectorFromX', 'connectorToX']) c[k] += by;
            for (const d of c.drops) d.x += by;
        }
        for (const s of r.spouseLines) { s.xMin += by; s.xMax += by; }
        return r;
    };
}, by);

/** The cards the screen shows and how many of its points lie on a line or a card. */
const inView = (page: Page) => page.evaluate(() => {
    const box = document.getElementById('tree-container')!.getBoundingClientRect();
    const seen = [...document.querySelectorAll<HTMLElement>('#tree-canvas > .person-card')].filter(c => {
        const r = c.getBoundingClientRect();
        return r.width > 0 && r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom;
    });
    const lines = [...document.querySelectorAll<SVGGraphicsElement>('#tree-lines path, #tree-lines line')].filter(l => {
        const r = l.getBoundingClientRect();
        return r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom;
    });
    return { cards: seen.length, lines: lines.length, inDom: document.querySelectorAll('#tree-canvas > .person-card').length };
});
const showsTheTree = async (page: Page): Promise<void> => {
    await expect.poll(async () => { const v = await inView(page); return v.cards > 0 && v.lines > 0; }).toBe(true);
};
const center = (page: Page) => page.evaluate(() => {
    const r = document.getElementById('tree-container')!.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
const drag = async (page: Page, dx: number, dy = 0): Promise<void> => {
    const c = await center(page);
    await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.move(c.x + dx, c.y + dy, { steps: 8 }); await page.mouse.up();
};

/** Every generation of the large tree drawn, the view on its focus. */
const wholeLargeTree = async (page: Page): Promise<void> => {
    await largeTree(page);
    await page.evaluate(async () => {
        const { TreeRenderer, ZoomPan } = window.Strom;
        TreeRenderer.setFocusDepth(1, 9);
        await TreeRenderer.renderAsync();
        ZoomPan.centerOnPerson(TreeRenderer.getFocusPersonId()!);
    });
    await allDrawn(page);
};

test.beforeEach(async ({ page }) => { await openApp(page); });

for (const far of [false, true]) {
    test.describe(far ? 'coordinates past the largest a browser lays out' : 'a large tree', () => {
        test.beforeEach(async ({ page }) => { if (far) await farLayout(page); await wholeLargeTree(page); });

        test('the focus is on the screen, with its lines', async ({ page }) => {
            await showsTheTree(page);
            const id = await page.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId());
            await expect(page.locator(`#tree-canvas > .person-card[data-id="${id}"]`)).toBeInViewport();
        });

        test('a pan, a zoom, the whole tree and the centre show cards and lines', async ({ page }) => {
            await drag(page, -700); await showsTheTree(page);
            await drag(page, 500, -300); await showsTheTree(page);
            const c = await center(page);
            await page.mouse.move(c.x, c.y);
            for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 120);
            await showsTheTree(page);
            await page.evaluate(() => window.Strom.ZoomPan.centerOnPerson(window.Strom.TreeRenderer.getFocusPersonId()!));
            await showsTheTree(page);
        });

        test('a click in the minimap shows the cards of that place', async ({ page }) => {
            const map = page.locator('#minimap-canvas');
            // Under the tree's strip: the view goes to its last generation, the widest one.
            const { width, height } = (await map.boundingBox())!;
            await map.click({ position: { x: width / 4, y: height - 4 } });
            await showsTheTree(page);
        });

        test('a jump to a person out of the view: their card is there', async ({ page }) => {
            const id = await page.evaluate(() => Object.keys(window.Strom.DataManager.getData().persons).at(-1)!);
            await page.evaluate(id => window.Strom.ZoomPan.flyToPerson(id as never, 1, 300), id);
            await expect(page.locator(`#tree-canvas > .person-card[data-id="${id}"]`)).toBeInViewport();
        });
    });
}
