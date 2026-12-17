import { test, expect, Page } from '@playwright/test';
import { openApp, asWindowlessTab, card } from './helpers.js';
import { HEAD, acceptLoad, editJan, fakeBridge, openResearch, poll, researchGed, FakeBridge } from './research-bridge.js';

/**
 * More than one window on one research (PLAN_vic-prohlizecu.md): two windows
 * of the app in one browser share the stored trees, and the research reads a
 * send as edits against the head it names. Data older than that head would
 * take back what the research changed since. So the head travels with the
 * data — stored with them in one transaction, back with them on undo — and a
 * window whose copy another window has overwritten sends nothing.
 */

const QUIET = 120_000;
const DESKTOP = { width: 1440, height: 900 };
const WRITE = { status: 200, body: { ok: true, inbox: false, changes: 6, applied: 6, input: 'I0042' } };

function writesAtOnce(bridge: FakeBridge): void {
    let n = 0;
    bridge.syncReply = WRITE;
    bridge.onWrite = () => {
        n++;
        const head = `ab${n}0cd${n}0ef${n}0`;
        return { head, ged: researchGed(head, ['1 BIRT', '2 PLAC Praha']) };
    };
}

const accepts = { mode: 'research', sync: { auto: 'write' }, sources: true, verified: true, media: null };
const head = (page: Page) => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head ?? '');
const storedBase = (page: Page) => page.evaluate(() => new Promise<{ head: string } | null>((resolve) => {
    const req = indexedDB.open('strom-db');
    req.onsuccess = () => {
        const id = window.Strom.TreeManager.getActiveTreeId()!;
        // Beside the tree in 'trees', under its own key (strom-db stays at version 5).
        const get = req.result.transaction('trees', 'readonly').objectStore('trees').get(`researchBase:${id}`);
        get.onsuccess = () => { resolve(get.result ?? null); req.result.close(); };
    };
}));

/** A research tree that sends by itself, its bridge running and writing at once. */
async function autoTree(page: Page): Promise<FakeBridge> {
    await page.clock.install();
    await openResearch(page, { auto: true });
    const bridge = await fakeBridge(page, { accepts });
    await page.evaluate(() => localStorage.setItem('strom-research-auto-intro-seen', '1'));
    await poll(page);
    writesAtOnce(bridge);
    return bridge;
}

/** The written send's version, loaded as the user asks for it (nothing loads by itself). */
async function loadWritten(page: Page): Promise<void> {
    await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.sent?.replyHead)).toBe('ab10cd10ef10');
    await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
    await acceptLoad(page);
}

/**
 * A second window of the app in the same browser, on the same tree and bridge. One research is behind both
 * windows: its bridge lists the same sends to each, so a window that reloads finds there the send the other
 * window made (a send the research does not list goes once more, 1216).
 */
async function secondWindow(first: Page, research: FakeBridge): Promise<{ page: Page; bridge: FakeBridge }> {
    const page = await first.context().newPage();
    await asWindowlessTab(page);
    await page.setViewportSize(DESKTOP);
    const bridge = await fakeBridge(page, { accepts });
    bridge.sends = research.sends;
    await openApp(page);
    await expect(card(page, 'Jan')).toBeVisible();
    return { page, bridge };
}

test.describe('more than one window on one research', () => {
    test.use({ viewport: DESKTOP });

    test('undoing a load of the research\'s version takes the head back with the data', async ({ page }) => {
        const bridge = await autoTree(page);
        await editJan(page);
        await page.clock.fastForward(QUIET + 1000);
        await loadWritten(page);
        await expect.poll(() => head(page)).toBe('ab10cd10ef10');
        await expect.poll(async () => (await storedBase(page))?.head).toBe('ab10cd10ef10');

        // Undo the load: the data before it, and the head they build on.
        await page.evaluate(() => window.Strom.DataManager.undo());
        expect(await head(page)).toBe(HEAD);
        await expect.poll(async () => (await storedBase(page))?.head).toBe(HEAD);

        // The next send names that head, never the newer one with the older data.
        await editJan(page, 'Brno');
        await page.clock.fastForward(QUIET + 1000);
        await expect.poll(() => bridge.posts.length).toBe(2);
        expect(bridge.posts[1]).toContain(`1 _STROM_HEAD ${HEAD}`);
    });

    test('a window whose copy another window overwrote sends nothing, until it reloads', async ({ page }) => {
        const bridge = await autoTree(page);
        const second = await secondWindow(page, bridge);
        // The other window saves the tree: this window's copy is stale.
        await editJan(second.page, 'Kolín');
        await expect(page.locator('#other-tab-notice')).toBeVisible();

        await editJan(page, 'Brno');
        await page.clock.fastForward(QUIET * 2);
        expect(bridge.posts).toHaveLength(0);
        // By hand: said why, with a reload.
        await page.evaluate(() => window.Strom.UI.researchSendNow());
        await expect(page.locator('.toast')).toContainText('saved in another window');
        expect(bridge.posts).toHaveLength(0);

        // Reloaded: current again, it sends (the other window's data).
        await page.reload();
        await expect(card(page, 'Jan')).toBeVisible();
        await poll(page);
        await editJan(page, 'Tábor');
        await page.clock.fastForward(QUIET + 1000);
        await expect.poll(() => bridge.posts.length).toBe(1);
        await second.page.close();
    });

    test('a window left behind by another window\'s write sends nothing, also when the research has the newer version', async ({ page }) => {
        const bridge = await autoTree(page);
        const second = await secondWindow(page, bridge);
        // The first window writes, and loads the research's new version (asked).
        await editJan(page);
        await page.clock.fastForward(QUIET + 1000);
        await loadWritten(page);
        await expect.poll(() => head(page)).toBe('ab10cd10ef10');
        await expect(second.page.locator('#other-tab-notice')).toBeVisible();

        // The second window edits its stale copy; its bridge names the newer version.
        second.bridge.head = 'ab10cd10ef10';
        second.bridge.syncReply = WRITE;
        await second.page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const josef = Object.values(dm.getData().persons).find((p: any) => p.firstName === 'Josef') as any;
            dm.updatePerson(josef.id, { birthPlace: 'Kolín' });
        });
        // Not sent and newer: the send that would come first is not made.
        await poll(second.page);
        await second.page.waitForTimeout(500);
        expect(second.bridge.posts).toHaveLength(0);
        // The pill offers the reload, not a send.
        const pill = second.page.locator('#research-sync-pill');
        await expect(pill).toContainText('Saved in another window');
        await expect(pill.locator('[data-action="reload"]')).toBeVisible();
        await expect(pill.locator('[data-action="sendThenLoad"]')).toHaveCount(0);
        // Nor by hand: said why, with a reload.
        await second.page.evaluate(() => window.Strom.UI.researchSendNow());
        await expect(second.page.locator('.toast')).toContainText('saved in another window');
        expect(second.bridge.posts).toHaveLength(0);
        await second.page.close();
    });

    test('a window with an older copy does not save over the newer data; a third window opens them with their head', async ({ page }) => {
        const bridge = await autoTree(page);
        const second = await secondWindow(page, bridge);
        // The first window writes, and loads the research's new version (asked; head ab10…).
        await editJan(page);
        await page.clock.fastForward(QUIET + 1000);
        await loadWritten(page);
        await expect.poll(() => head(page)).toBe('ab10cd10ef10');
        await expect(second.page.locator('#other-tab-notice')).toBeVisible();
        // The second window still holds the older data and head; its edit is not written over the newer tree.
        expect(await head(second.page)).toBe(HEAD);
        await second.page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const josef = Object.values(dm.getData().persons).find((p: any) => p.firstName === 'Josef') as any;
            dm.updatePerson(josef.id, { birthPlace: 'Kolín' });
        });
        await expect(second.page.locator('#other-tab-notice')).toContainText('Not saved');
        await expect.poll(async () => (await storedBase(page))?.head).toBe('ab10cd10ef10');
        // The first window writes the index again (with its head).
        await page.evaluate(() => window.Strom.TreeManager.setActiveTree(window.Strom.TreeManager.getActiveTreeId()!));

        // A third window opens the tree: the first window's data, with the head they build on.
        const third = await page.context().newPage();
        await asWindowlessTab(third);
        await fakeBridge(third, { accepts });
        await openApp(third);
        await expect(card(third, 'Josef')).toBeVisible();
        const josefPlace = await third.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons)
            .find((p: any) => p.firstName === 'Josef') as any).birthPlace);
        expect(josefPlace).toBeUndefined();
        await expect.poll(() => head(third)).toBe('ab10cd10ef10');
        await second.page.close();
        await third.close();
    });
});
