import { test, expect, Page } from '@playwright/test';
import { HEAD, fakeBridge, openResearch, openResearchMenu, poll, block, researchGed, FakeBridge } from './research-bridge.js';

/**
 * A file taken off that the research took nothing of, no reason said
 * (0 changes): never "the research has the same tree". It took nothing new,
 * the tree stays unsent, also after a reload, and Send sends again (1223).
 * A tree unchanged since is the same tree as before, and so is one where the same
 * file is there as another record. Its version is the way out. Invented data.
 */

const PICTURE = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/wAARCAHgAoADASIAAhEBAxEB/9k=';
const NOTHING = 'The research took nothing new from this send.';
const SAME = 'Nothing to send. The research has the same tree.';
const reply = (changes: number) => ({ status: 200, body: { ok: true, inbox: false, changes, applied: changes, head: HEAD } });

async function linked(page: Page, couple = false): Promise<FakeBridge> {
    const obje = ['1 OBJE', '2 FORM jpeg', '2 TITL jan.jpg', `2 FILE ${PICTURE}`, '2 _PRIM N'];
    const ged = couple ? researchGed().replace('0 @F0001@ FAM', ['0 @F0001@ FAM', '1 REFN F0001', '2 TYPE strom-research', ...obje].join('\n'))
        : researchGed(HEAD, obje.slice(0, 4));
    await openResearch(page, { ged });
    const bridge = await fakeBridge(page, { features: ['media.app', 'sync.deleted', 'ged.imagesByHash'], syncReply: reply(1),
        accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } });
    bridge.treeGed = ged;
    // The one write a research newly keeping the files gets is behind.
    await poll(page);
    await send(page, bridge, 1);
    return bridge;
}

async function send(page: Page, bridge: FakeBridge, posts: number): Promise<void> {
    await page.evaluate(() => { document.querySelectorAll('.toast').forEach(t => t.remove()); });
    await page.evaluate(() => window.Strom.UI.researchSendTree(window.Strom.TreeManager.getActiveTreeId() as never));
    await expect.poll(() => bridge.posts.length).toBe(posts);
}

const takeOff = (page: Page) => page.evaluate(() => {
    const D = window.Strom.DataManager;
    D.removeMedia((Object.values(D.getData().media ?? {})[0] as { id: string }).id as never);
});

/** The person's file once more, as a new one (its picture as it is). */
const addAgain = (page: Page, off: boolean) => page.evaluate(gone => {
    const D = window.Strom.DataManager;
    const { id, places, ...rest } = Object.values(D.getData().media ?? {})[0] as { id: string; places: { personId: string }[] };
    if (gone) D.removeMedia(id as never);
    D.addAttachment(places[0].personId as never, rest as never);
}, off);

test.use({ viewport: { width: 1440, height: 900 } });

test('a file taken off, 0 changes: nothing new, unsent also after a reload, sent again', async ({ page }) => {
    const bridge = await linked(page);
    await takeOff(page);
    bridge.syncReply = reply(0);
    await send(page, bridge, 2);
    await expect(page.locator('.toast', { hasText: NOTHING })).toHaveCount(1);
    await expect(page.locator('.toast', { hasText: SAME })).toHaveCount(0);
    await openResearchMenu(page);
    await expect(block(page)).toHaveAttribute('data-state', 'notTaken');

    await page.reload();
    await poll(page);
    await openResearchMenu(page);
    await expect(block(page)).toHaveAttribute('data-state', 'notTaken');
    await send(page, bridge, 3);
    await expect(page.locator('.toast', { hasText: NOTHING })).toHaveCount(1);
    await expect(page.locator('.toast', { hasText: SAME })).toHaveCount(0);

    // Its answer names a change: taken.
    bridge.syncReply = { status: 200, body: { ...reply(1).body, media: [{ kind: 'media.attachment.removed', person: 'P0001' }] } };
    await send(page, bridge, 4);
    await openResearchMenu(page);
    await expect(block(page)).not.toHaveAttribute('data-state', 'notTaken');
});

test('nothing changed since the last send: the same tree', async ({ page }) => {
    const bridge = await linked(page);
    bridge.syncReply = reply(0);
    await page.evaluate(() => { document.querySelectorAll('.toast').forEach(t => t.remove()); });
    await page.evaluate(() => window.Strom.UI.researchSendTree(window.Strom.TreeManager.getActiveTreeId() as never));
    await expect(page.locator('.toast', { hasText: SAME })).toHaveCount(1);
    await expect(page.locator('.toast', { hasText: NOTHING })).toHaveCount(0);
});

for (const [name, off] of [['taken off and added again', true], ['added a second time', false]] as const) {
    test(`the same file ${name}: the research has the same tree, also after a reload`, async ({ page }) => {
        const bridge = await linked(page);
        await addAgain(page, off);
        bridge.syncReply = reply(0);
        await send(page, bridge, 2);
        await expect(page.locator('.toast', { hasText: SAME })).toHaveCount(1);
        await expect(page.locator('.toast', { hasText: NOTHING })).toHaveCount(0);
        await openResearchMenu(page);
        await expect(block(page)).not.toHaveAttribute('data-state', 'notTaken');
        await page.reload();
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).not.toHaveAttribute('data-state', 'notTaken');
    });
}

for (const whose of ['a person', 'a couple']) test(`not taken of ${whose}: the way out is the version of the research`, async ({ page }) => {
    const bridge = await linked(page, whose === 'a couple');
    expect(await page.evaluate(() => Object.keys(window.Strom.DataManager.getData().media ?? {}).length)).toBe(1);
    await takeOff(page);
    bridge.syncReply = reply(0);
    await send(page, bridge, 2);
    await openResearchMenu(page);
    await expect(block(page)).toHaveAttribute('data-state', 'notTaken');
    const asked = bridge.treeGets ?? 0;
    await block(page).getByRole('menuitem', { name: "Load the research's version" }).click();
    await expect.poll(() => bridge.treeGets ?? 0).toBeGreaterThan(asked);
    // The very version the tree builds on, still with the file taken off: asked and loaded, never only "in step".
    await expect(page.locator('.research-load-returning')).toHaveText(/Deleted here, kept by the research: loading brings it back\./);
    // Without the images it stays away: nothing promised (1224).
    await page.locator('#research-load-images').uncheck();
    await expect(page.locator('.research-load-returning')).toHaveCount(0);
    await page.locator('#research-load-images').check();
    await expect(page.locator('.research-load-returning')).toBeVisible();
    await page.locator('#research-load-ok').click();
    await expect.poll(() => page.evaluate(() => Object.keys(window.Strom.DataManager.getData().media ?? {}).length)).toBe(1);
    await openResearchMenu(page);
    await expect(block(page)).not.toHaveAttribute('data-state', 'notTaken');
});
