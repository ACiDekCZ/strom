/**
 * The person in focus is on the screen after every way to them, also when
 * another drawing takes the place of the one the way started: a large tree is
 * laid out in parts, and the bridge, the pictures or a setting may draw again
 * meanwhile. The replaced drawing drew nothing, the view was centred on no
 * card and stayed on an empty place.
 */
import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers.js';
import { CHILDREN_OF_THOUSANDS, largeTree } from './large-tree.js';

/** The last of the first generation: far to the right, off the screen in a view at 0,0. */
const FAR = 'p2500';

/** The next drawing is replaced by a plain one right after it started; counted in window.replaced. */
const replaceNextDrawing = (page: Page): Promise<void> => page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any, T = w.Strom.TreeRenderer, own = T.renderInternal;
    T.renderInternal = (...a: unknown[]) => {
        T.renderInternal = own;
        const drawn = own.apply(T, a);
        w.replaced = (w.replaced ?? 0) + 1;
        T.render();
        return drawn;
    };
});
const wasReplaced = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { replaced?: number }).replaced ?? 0);

/** How far the focused card's middle is from the middle of the tree's pane (null: not on the page). */
const offCentre = (page: Page) => page.evaluate(() => {
    const id = window.Strom.TreeRenderer.getFocusPersonId();
    const card = document.querySelector(`#tree-canvas > .person-card[data-id="${id}"]`)?.getBoundingClientRect();
    const box = document.getElementById('tree-container')!.getBoundingClientRect();
    return card ? Math.round(Math.hypot(card.x + card.width / 2 - box.x - box.width / 2, card.y + card.height / 2 - box.y - box.height / 2)) : null;
});
const centred = async (page: Page, id: string): Promise<void> => {
    await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId())).toBe(id);
    await expect.poll(() => offCentre(page)).not.toBeNull();
    await expect.poll(() => offCentre(page)).toBeLessThan(4);
    expect(await wasReplaced(page)).toBe(1);
};
const focusFar = (page: Page): Promise<void> => page.evaluate(id => window.Strom.TreeRenderer.setFocus(id as never), FAR);

for (const width of [390, 1300]) {
    test.describe(`at ${width} px`, () => {
        test.use({ viewport: { width, height: 844 } });
        test.beforeEach(async ({ page }) => {
            await openApp(page);
            await largeTree(page, false, CHILDREN_OF_THOUSANDS);
        });

        test('a reload of the page', async ({ page }) => {
            await focusFar(page);
            await page.addInitScript(() => {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const w = window as any;
                let strom: unknown;
                Object.defineProperty(w, 'Strom', { configurable: true, get: () => strom, set: v => {
                    strom = v;
                    const T = v.TreeRenderer, own = T.renderInternal;
                    T.renderInternal = (...a: unknown[]) => {
                        T.renderInternal = own;
                        const drawn = own.apply(T, a);
                        w.replaced = 1;
                        T.render();
                        return drawn;
                    };
                } });
            });
            await page.reload();
            await centred(page, FAR);
        });

        test('a person chosen', async ({ page }) => {
            await replaceNextDrawing(page);
            await focusFar(page);
            await centred(page, FAR);
        });

        test('two people chosen one after the other: the last one has the view', async ({ page }) => {
            await replaceNextDrawing(page);
            await page.evaluate(id => {
                const { TreeRenderer, ZoomPan } = window.Strom;
                void TreeRenderer.setFocus('p2' as never).then(() => ZoomPan.centerOnPerson('p2' as never));
                void TreeRenderer.setFocus(id as never).then(() => ZoomPan.centerOnPerson(id as never));
            }, FAR);
            await centred(page, FAR);
        });

        test('back from the Timeline to the Family', async ({ page }) => {
            await focusFar(page);
            await page.evaluate(() => window.Strom.TreeRenderer.setViewMode('timeline'));
            await replaceNextDrawing(page);
            await page.evaluate(() => window.Strom.TreeRenderer.setViewMode('family'));
            await centred(page, FAR);
        });

        test('another tree opened', async ({ page }) => {
            await focusFar(page);
            const first = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId()!);
            await largeTree(page, false, CHILDREN_OF_THOUSANDS);
            await replaceNextDrawing(page);
            await page.evaluate(id => window.Strom.UI.switchToTree(id as never), first);
            await expect.poll(() => wasReplaced(page)).toBe(1);
            const id = await page.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId()!);
            await centred(page, id);
        });

        test('a new version of the tree loaded while it is open', async ({ page }) => {
            await focusFar(page);
            await centredNow(page);
            await replaceNextDrawing(page);
            // The first grandchild has more children now: the person's card stands elsewhere in the new layout.
            const moved = await page.evaluate(async id => {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const { DataManager, TreeRenderer } = window.Strom as any;
                const before = { ...TreeRenderer.getPositions().get(id) };
                const data = DataManager.getData(), previous = structuredClone(data);
                const shown = [...TreeRenderer.getPositions().keys()] as string[];
                const leaf = shown.filter(q => data.persons[q].partnerships.length && !data.persons[q].childIds.length)
                    .sort((a, b) => TreeRenderer.getPositions().get(a).x - TreeRenderer.getPositions().get(b).x)[0];
                const union = data.partnerships[data.persons[leaf].partnerships[0]];
                for (let i = 0; i < 9; i++) {
                    const kid = `k${i}`;
                    data.persons[kid] = { id: kid, firstName: `Zkusmo${i}`, lastName: 'Zvonek', gender: 'male', isPlaceholder: false, parentIds: [union.person1Id, union.person2Id], childIds: [], partnerships: [] };
                    union.childIds.push(kid);
                }
                for (const q of [union.person1Id, union.person2Id]) data.persons[q].childIds = [...union.childIds];
                await TreeRenderer.renderLive(previous);
                await TreeRenderer.renderAsync();
                return TreeRenderer.getPositions().get(id).x - before.x;
            }, FAR);
            expect(Math.abs(moved)).toBeGreaterThan(300);
            await centred(page, FAR);
        });
    });
}

async function centredNow(page: Page): Promise<void> {
    await expect.poll(() => offCentre(page)).toBeLessThan(4);
}
