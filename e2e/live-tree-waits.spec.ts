import { test, expect, Page } from '@playwright/test';

/**
 * Following waits for the research's tree as every load does (K071): the limit counts only silence. A research
 * still putting its tree together says so (`ged.state`, a bridge with `ged.building`): a ?live= link shows it in a
 * toast of its own, and "Follow live" asked here keeps its state past 120 s with no time limit of its own. An older
 * bridge silent on both asks: the silence is said, with Try again, never as the browser's question on the local
 * network. Invented data only.
 */

const UUID = '3c8f1a52-7d4e-4b19-9a2c-5e6f7a8b9c0d';
const BRIDGE = 'http://127.0.0.1:5994/0a1b2c3d4e5f60718293a4b5c6d7e8f9';
const cors = { 'access-control-allow-origin': '*' };
const HEAD = 'a1b2c3d4e5f6';

const GED = [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 1 NOV 2026', `1 _STROM_TREE ${UUID}`, '1 CHAR UTF-8', '1 NOTE Kapradincovi',
    '0 @P0001@ INDI', '1 NAME Radovan /Kapradinec/', '1 SEX M', '1 BIRT', '2 DATE 1851', '1 REFN P0001', '1 FAMS @F0001@',
    '0 @P0002@ INDI', '1 NAME Zdenka /Bezinková/', '1 SEX F', '1 BIRT', '2 DATE 1855', '1 REFN P0002', '1 FAMS @F0001@',
    '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@',
    '0 TRLR',
].join('\n');

interface Fake {
    features: string[];
    /** `ged.state` says the tree is being put together. */
    building: boolean;
    /** The tree waits for this (never: a bridge that says nothing). */
    hold: Promise<void> | null;
    treeGets: number;
    stateGets: number;
}

async function fakeBridge(page: Page, features: string[]): Promise<Fake> {
    const fb: Fake = { features, building: false, hold: null, treeGets: 0, stateGets: 0 };
    const status = () => ({
        tree: { id: UUID, name: 'Kapradincovi' }, head: HEAD, persons: 2, features: fb.features,
        working: [{ who: 'agent-matriky', since: new Date(Date.now() - 60_000).toISOString(), task: 'T0101 Matriky', person: 'P0001' }],
        waiting: [], queue: [],
    });
    const json = (body: unknown) => ({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await page.route(`${BRIDGE}/**`, async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('/status')) return route.fulfill(json(status()));
        if (path.endsWith('/ged.state')) {
            fb.stateGets++;
            if (!fb.features.includes('ged.building')) return route.fulfill({ status: 404, headers: cors, body: '' });
            return route.fulfill(json(fb.building ? { building: true, phase: 'making', ms: 61_000 } : { building: false }));
        }
        if (path.endsWith('/tree.ged')) {
            fb.treeGets++;
            if (fb.hold) await fb.hold;
            // The page may have stopped waiting meanwhile.
            await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/plain; charset=utf-8' }, body: GED }).catch(() => undefined);
            return;
        }
        if (path.endsWith('/events')) {
            return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: `event: hello\ndata: ${JSON.stringify(status())}\n\n` });
        }
        return route.fulfill({ status: 404, headers: cors, body: '' });
    });
    return fb;
}

async function openLive(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => { (globalThis as { __LIVE_RECONNECT_MS?: number }).__LIVE_RECONNECT_MS = 250; });
    await page.goto(`/strom.html?live=${encodeURIComponent(BRIDGE)}`);
}

const connectFailed = (page: Page) => page.locator('#research-connect-failed');

test.describe('Following waits for a tree the research still puts together (K071, 1211)', () => {
    test.afterEach(async ({ page }) => {
        await page.unrouteAll({ behavior: 'ignoreErrors' });
    });

    test('?live=: a toast says the research still puts the tree together until its file comes, then following', async ({ page }) => {
        const fb = await fakeBridge(page, ['ged.building']);
        let release = (): void => undefined;
        fb.hold = new Promise<void>(r => { release = r; });
        fb.building = true;
        await openLive(page);
        const toast = page.locator('.toast[data-kind="research-follow-building"]');
        // The bridge is asked every 5 s while the file does not come.
        await expect(toast).toContainText('The research is still putting the tree together', { timeout: 15_000 });
        await expect(toast.locator('.toast-title')).toHaveText('Loading the tree from the research…');
        expect(fb.treeGets).toBe(1);
        fb.building = false;
        release();
        await expect(page.locator('#live-panel')).toBeVisible();
        await expect(toast).toHaveCount(0);
        await expect(connectFailed(page)).toHaveCount(0);
    });

    test('?live= with an older bridge silent on both asks: the silence said with Try again, not the browser\'s permission', async ({ page }) => {
        await page.clock.install();
        const fb = await fakeBridge(page, []);
        fb.hold = new Promise<void>(() => { /* never */ });
        await openLive(page);
        await expect.poll(() => fb.treeGets).toBe(1);
        await page.clock.runFor(121_000);
        await expect.poll(() => fb.treeGets).toBe(2);
        await page.clock.runFor(121_000);
        const toast = page.locator('.toast[data-kind="research-follow-silent"]');
        await expect(toast).toContainText('The research gave no word for 120 s, not even when asked a second time. The tree stays unchanged.');
        await expect(toast.getByRole('button', { name: 'Try again' })).toBeVisible();
        // Try again under the sentence, the × at the end of the sentence's row (beside it on a phone the sentence went a word a line).
        const at = await toast.evaluate((t) => {
            const r = (sel: string) => t.querySelector(sel)!.getBoundingClientRect();
            return { body: r('.toast-body'), acts: r('.toast-actions'), close: r('.toast-close') };
        });
        expect(at.acts.top).toBeGreaterThanOrEqual(at.body.bottom);
        expect(at.close.top).toBeLessThan(at.body.bottom);
        expect(at.close.left).toBeGreaterThanOrEqual(at.body.right);
        await expect(connectFailed(page)).toHaveCount(0);
        // No ged.building: the state is never asked.
        expect(fb.stateGets).toBe(0);
    });

    test('"Follow live" asked here while the research puts the tree together past 120 s: its state stays, no time limit of its own', async ({ page }) => {
        await page.clock.install();
        const fb = await fakeBridge(page, ['ged.building']);
        await openLive(page);
        await expect(page.locator('#live-panel')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.stopLiveFollow(true));
        let release = (): void => undefined;
        fb.hold = new Promise<void>(r => { release = r; });
        fb.building = true;
        const gets = fb.treeGets;
        const outcome = page.evaluate(() => (window.Strom.UI as unknown as { startFollowLive(o: string): Promise<string> }).startFollowLive('menu'));
        await expect.poll(() => fb.treeGets).toBe(gets + 1);
        const state = page.locator('.toast').filter({ hasText: 'The research is still putting the tree together' });
        // 130 s in steps of the bridge's 5 s word: each word starts the silence again.
        for (let s = 0; s < 130; s += 5) {
            const asked = fb.stateGets;
            await page.clock.runFor(5_000);
            await expect.poll(() => fb.stateGets).toBeGreaterThan(asked);
        }
        await expect(state).toBeVisible();
        await expect(page.locator('.toast').filter({ hasText: 'did not answer within' })).toHaveCount(0);
        fb.building = false;
        release();
        expect(await outcome).toBe('on');
        expect(fb.treeGets).toBe(gets + 1);
        await expect(connectFailed(page)).toHaveCount(0);
    });
});
