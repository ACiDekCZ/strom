import { test, expect, Page } from '@playwright/test';
import { openApp, card, createFirstPerson, closeHandedOver } from './helpers.js';

/**
 * A link from Strom Research (?live= / ?send= / ?adopt=) that cannot reach
 * its bridge: "Couldn't connect to the research" with the reason the browser
 * gives (local network access denied, waiting for the user's answer, the
 * research not answering, no answer at all, Safari), the way to allow it,
 * and Try again. The tree stays as it was, no new tree is made. Invented data.
 */

const BRIDGE = 'http://127.0.0.1:5991/0123456789abcdef0123456789abcdef';

/** The browser's local network permission, as `state` ('none': the API is missing). */
async function lnaPermission(page: Page, state: 'denied' | 'prompt' | 'granted' | 'none'): Promise<void> {
    await page.addInitScript((st) => {
        const perms = navigator.permissions;
        const status: { state: string; onchange: (() => void) | null } = { state: st, onchange: null };
        (window as unknown as { __lna: typeof status }).__lna = status;
        const orig = perms?.query?.bind(perms);
        Object.defineProperty(navigator, 'permissions', {
            configurable: true,
            value: {
                query: (d: { name: string }) => {
                    // Every name the app may ask it under (local-network.ts).
                    if (['local-network-access', 'loopback-network', 'local-network'].includes(d.name)) {
                        return st === 'none' ? Promise.reject(new TypeError('unknown permission')) : Promise.resolve(status);
                    }
                    return orig ? orig(d as PermissionDescriptor) : Promise.reject(new TypeError('no'));
                },
            },
        });
    }, state);
}

async function setup(page: Page, state: 'denied' | 'prompt' | 'granted' | 'none'): Promise<void> {
    await page.setViewportSize({ width: 1280, height: 900 });
    await lnaPermission(page, state);
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    // The bridge is not there.
    await page.route(`${BRIDGE}/**`, route => route.abort('connectionrefused'));
}

const dialog = (page: Page) => page.locator('#research-connect-failed');
const trees = (page: Page) => page.evaluate(() => window.Strom.TreeManager.getTrees().length);

test.describe('couldn\'t connect to the research', () => {
    test('local network access denied: said so, the way to allow it open; Close leaves the tree as it was', async ({ page }) => {
        await setup(page, 'denied');
        const before = await trees(page);
        await page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ live: b })), BRIDGE);
        const d = dialog(page);
        await expect(d.locator('h2')).toHaveText("Couldn't connect to the research");
        await expect(d.locator('.connect-reason')).toHaveText('Chromium blocks the connection');
        await expect(d.locator('.connect-how')).toHaveAttribute('open', '');
        await expect(d.locator('.connect-how li')).toHaveCount(3);
        await expect(d.locator('.connect-nothing')).toHaveText(/the tree .* stays as it was/);
        await expect(d.locator('.close-btn')).toHaveCount(0);
        await d.getByRole('button', { name: 'Close' }).click();
        await expect(d).toHaveCount(0);
        await expect(card(page, 'Jan')).toBeVisible();
        expect(await trees(page)).toBe(before);
    });

    test('the research not running, the browser not asked yet: said so, not that the browser waits for permission', async ({ page }) => {
        await setup(page, 'prompt');
        await page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ adopt: b })), BRIDGE);
        const d = dialog(page);
        await expect(d.locator('.connect-reason')).toHaveText("The research isn't responding");
        await expect(d.locator('.connect-text')).toHaveText('The research may have quit in the meantime. Start it again and retry.');
        await expect(d.getByRole('button', { name: 'Try again' })).toBeVisible();
    });

    test('waiting for the user\'s answer: once allowed, it tries again by itself', async ({ page }) => {
        await setup(page, 'prompt');
        // The browser asks (something answers there) and its question is closed without an answer.
        await page.unroute(`${BRIDGE}/**`);
        await page.route(`${BRIDGE}/**`, async route => { await new Promise(r => setTimeout(r, 3000)); await route.abort('failed'); });
        await page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ adopt: b })), BRIDGE);
        const d = dialog(page);
        await expect(d.locator('.connect-reason')).toHaveText('The browser is waiting for permission');
        // The browser's question in its own words (Chrome 155), not "local network".
        await expect(d.locator('.connect-text')).toHaveText(
            'Next to the address bar, the browser asks about “Access other apps and services on this device”. Choose Allow and Strom connects by itself.');
        await expect(d.locator('.connect-how')).toHaveCount(0);
        let asked = 0;
        await page.unroute(`${BRIDGE}/**`);
        await page.route(`${BRIDGE}/**`, route => { asked++; return route.abort('connectionrefused'); });
        await page.evaluate(() => {
            const st = (window as unknown as { __lna: { state: string; onchange: (() => void) | null } }).__lna;
            st.state = 'granted';
            st.onchange?.();
        });
        // Tried again: asked the bridge, which is still not there → the dialog again (now "not responding").
        await expect.poll(() => asked).toBeGreaterThan(0);
        await expect(d.locator('.connect-reason')).toHaveText("The research isn't responding");
    });

    test('waiting for the browser\'s answer: the toast names its question and its button as the dialog does', async ({ page }) => {
        await setup(page, 'prompt');
        // The browser holds the request while it asks: no answer yet.
        await page.unroute(`${BRIDGE}/**`);
        await page.route(`${BRIDGE}/**`, () => { /* never answered */ });
        void page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ live: b })), BRIDGE);
        // ("Undo" of the change before it may ride along, with "Show" when it added a person,
        // spec 178 §12: one toast at a time)
        await expect(page.locator('.toast[data-kind="research-connect"]')).toHaveText(
            /^Connecting to Strom Research… If the browser asks about “Access other apps and services on this device”, choose Allow\.((Show)?Undo)?$/);
    });

    test('the browser never shows its question (most8 on Windows): "Connecting…" ends in the dialog with the way to allow it, not for ever', async ({ page }) => {
        await page.clock.install();
        await setup(page, 'prompt');
        await page.unroute(`${BRIDGE}/**`);
        await page.route(`${BRIDGE}/**`, () => { /* held: the browser's question never comes */ });
        void page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ live: b })), BRIDGE);
        await expect(page.locator('.toast[data-kind="research-connect"]')).toBeVisible();
        await page.clock.fastForward(61_000);
        const d = dialog(page);
        await expect(d).toBeVisible();
        await expect(d.locator('.research-connect-failed')).toHaveAttribute('data-reason', 'prompt');
        await expect(d.locator('.connect-reason')).toHaveText('The browser is waiting for permission');
        await expect(page.locator('.toast[data-kind="research-connect"]')).toHaveCount(0);
    });

    test('a busy bridge on first connect (?live=, research 1.42 still working out its state): "busy", asked again after Retry-After, connected once its state is made (3.37.1)', async ({ page }) => {
        await setup(page, 'granted');
        const TREE = '7a1f3c2e-5b4d-4e6f-8a9b-0c1d2e3f4a5b';
        const ged = ['0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 8 DEC 2026', `1 _STROM_TREE ${TREE}`, '1 CHAR UTF-8', '1 NOTE Lhoťákovi',
            '0 @P0001@ INDI', '1 NAME Vojtěch /Lhoťák/', '1 SEX M', '1 REFN P0001', '0 TRLR'].join('\n');
        const cors = { 'access-control-allow-origin': '*' };
        let busy = true;
        let statusAsks = 0;
        await page.unroute(`${BRIDGE}/**`);
        await page.route(`${BRIDGE}/**`, async (route) => {
            const path = new URL(route.request().url()).pathname;
            if (path.endsWith('/status')) {
                statusAsks++;
                if (busy) {
                    return route.fulfill({ status: 503, headers: { ...cors, 'content-type': 'application/json', 'Retry-After': '1' },
                        body: JSON.stringify({ error: "the research's state is being worked out: ask again in a while", code: 'research.busy', retry: 1 }) });
                }
                return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' },
                    body: JSON.stringify({ tree: { id: TREE, name: 'Lhoťákovi' }, head: 'h1', persons: 1, working: [], waiting: [], links: ['open'] }) });
            }
            if (path.endsWith('/tree.ged')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/plain; charset=utf-8' }, body: ged });
            if (path.endsWith('/events')) return new Promise(() => {});
            return route.fulfill({ status: 404, headers: cors, body: '' });
        });
        void page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ live: b })), BRIDGE);
        // Said where the start of following says its steps (the progress line), never the browser's question.
        await expect.poll(() => page.evaluate(() => document.body.innerText.includes('The research is busy')), { timeout: 10_000 }).toBe(true);
        expect(await page.evaluate(() => document.body.innerText.includes('waiting for permission'))).toBe(false);
        expect(statusAsks).toBeGreaterThanOrEqual(2);
        busy = false;
        await expect(card(page, 'Vojtěch')).toBeVisible({ timeout: 15_000 });
        await expect(dialog(page)).toHaveCount(0);
    });

    test('a bridge still busy when the time to connect is up: the dialog says busy, not the browser nor "not running" (3.37.1)', async ({ page }) => {
        await page.clock.install();
        await setup(page, 'prompt');
        await page.unroute(`${BRIDGE}/**`);
        await page.route(`${BRIDGE}/**`, route => route.fulfill({ status: 503,
            headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json', 'Retry-After': '5' },
            body: JSON.stringify({ error: 'busy', code: 'research.busy', retry: 5 }) }));
        void page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ send: b })), BRIDGE);
        await expect(page.locator('.toast[data-kind="research-connect"]')).toContainText('The research is busy');
        await page.clock.fastForward(61_000);
        const d = dialog(page);
        await expect(d).toBeVisible();
        await expect(d.locator('.research-connect-failed')).toHaveAttribute('data-reason', 'busy');
        await expect(d.locator('.connect-reason')).toHaveText('The research is busy');
        await expect(d).not.toContainText('strom app --live');
    });

    test('allowed and still unreachable: the research is not responding, Try again asks again', async ({ page }) => {
        await setup(page, 'granted');
        await page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ send: b })), BRIDGE);
        const d = dialog(page);
        await expect(d.locator('.connect-reason')).toHaveText("The research isn't responding");
        await expect(d.locator('.connect-text')).toContainText('Start it again');
        await expect(d.locator('.connect-how')).toHaveCount(0);
        await d.getByRole('button', { name: 'Try again' }).click();
        await expect(d.locator('.connect-reason')).toHaveText("The research isn't responding");
        await page.keyboard.press('Escape');
        await expect(d).toHaveCount(0);
    });

    test('m4 of the Windows round: a hand-over survives a reload while blocked, and goes on by itself once allowed — never the old research quietly', async ({ page }) => {
        await setup(page, 'denied');
        await page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ adopt: b })), BRIDGE);
        const d = dialog(page);
        await expect(d.locator('.connect-reason')).toHaveText('Chromium blocks the connection');
        // N11: the tree handed over is not the one open here: no tree named.
        await expect(d.locator('.connect-nothing')).toHaveText('Nothing has changed.');
        // The browser's advice: reload after allowing. The hand-over is asked again, not lost.
        await page.reload();
        await expect(d.locator('.connect-reason')).toHaveText('Chromium blocks the connection');
        // Allowed in the site settings: it connects by itself, no reload, no click.
        await page.unroute(`${BRIDGE}/**`);
        await page.route(`${BRIDGE}/**`, (route) => route.request().method() === 'OPTIONS'
            ? route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } })
            : new URL(route.request().url()).pathname.endsWith('/adopt')
                ? route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ token: 'Q'.repeat(43), name: 'Novákovi' }) })
                : route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '' }));
        await page.evaluate(() => {
            const st = (window as unknown as { __lna: { state: string; onchange: (() => void) | null } }).__lna;
            st.state = 'granted';
            st.onchange?.();
        });
        await expect(d).toHaveCount(0);
        // This browser has no tree for that token: where to open it (the hand-over went on, it was not dropped).
        await expect(page.locator('#research-elsewhere-modal')).toBeVisible();
        // Over: nothing is kept for a later reload.
        expect(await page.evaluate(() => sessionStorage.getItem('strom-pending-adopt'))).toBeNull();
        await page.reload();
        await expect(page.locator('#research-elsewhere-modal')).toHaveCount(0);
        await expect(d).toHaveCount(0);
    });

    test('a hand-over closed as it is ("Close") is not asked again at the next reload', async ({ page }) => {
        await setup(page, 'denied');
        await page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ adopt: b })), BRIDGE);
        const d = dialog(page);
        await expect(d).toBeVisible();
        await d.getByRole('button', { name: 'Close' }).click();
        await expect(d).toHaveCount(0);
        await page.reload();
        await expect(card(page, 'Jan')).toBeVisible();
        await expect(d).toHaveCount(0);
    });

    test('no permission API (Firefox): the general text, the way folded', async ({ page }) => {
        await setup(page, 'none');
        await page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ live: b })), BRIDGE);
        const d = dialog(page);
        await expect(d.locator('.connect-text')).toContainText('the browser is blocking it');
        await expect(d.locator('.connect-text')).toContainText('access to other apps and services on this device');
        await expect(d.locator('.connect-text')).not.toContainText('local network');
        await expect(d.locator('.connect-how')).not.toHaveAttribute('open', '');
    });

    test('Safari: its own text and Copy link instead of Try again', async ({ page, context }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'userAgent', {
                configurable: true,
                get: () => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
            });
        });
        await setup(page, 'none');
        await page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ live: b })), BRIDGE);
        const d = dialog(page);
        await expect(d.locator('.connect-reason')).toHaveText("Safari won't connect to the research");
        await expect(d.getByRole('button', { name: 'Try again' })).toHaveCount(0);
        await d.getByRole('button', { name: 'Copy link' }).click();
        await expect(page.locator('.toast')).toContainText('Link copied');
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        expect(new URL(copied).searchParams.get('live')).toBe(BRIDGE);
    });
    test('B1/B2 of the Windows round: blocked only at the hand-over itself (Edge asks then): said with the setting, and once allowed the hand-over is offered again', async ({ page }) => {
        await setup(page, 'granted');
        const token = 'B'.repeat(43);
        await page.evaluate((t) => {
            window.Strom.TreeManager.setResearchAdoptToken(window.Strom.DataManager.getCurrentTreeId()!, { token: t, at: new Date().toISOString() });
        }, token);
        const cors = { 'access-control-allow-origin': '*' };
        const RESEARCH = '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77';
        let blocked = true;
        const posted: string[] = [];
        await page.unroute(`${BRIDGE}/**`);
        await page.route(`${BRIDGE}/**`, async (route) => {
            const req = route.request();
            const path = new URL(req.url()).pathname;
            if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': '*' } });
            if (path.endsWith('/adopt') && req.method() === 'GET') {
                return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ token, name: 'Novákovi' }) });
            }
            if (path.endsWith('/adopt') && req.method() === 'POST') {
                if (blocked) {
                    // The browser asks now, and "Block" is chosen: the request never goes.
                    await page.evaluate(() => { (window as unknown as { __lna: { state: string } }).__lna.state = 'denied'; });
                    return route.abort('accessdenied');
                }
                posted.push(req.postData() ?? '');
                return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ tree: RESEARCH, head: 'abc1234' }) });
            }
            // The research's version of what it took: loaded at the first try (no waits for a later one).
            if (path.endsWith('/tree.ged')) {
                return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/plain; charset=utf-8' }, body: [
                    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 5 OCT 2026', `1 _STROM_TREE ${RESEARCH}`, '1 CHAR UTF-8', '1 NOTE Novákovi',
                    '0 @P0001@ INDI', '1 NAME Jan /Novak/', '1 SEX M', '1 REFN P0001', '0 TRLR'].join('\n') });
            }
            return route.fulfill({ status: 404, headers: cors, body: '' });
        });
        await page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ adopt: b })), BRIDGE);
        await page.locator('#research-adopt-confirm').click();
        const d = dialog(page);
        await expect(d.locator('.connect-reason')).toHaveText('Chromium blocks the connection');
        await expect(d.locator('.connect-how')).toHaveAttribute('open', '');
        await expect(page.getByText('The tree could not be handed over.')).toHaveCount(0);
        // Kept for a reload meanwhile.
        expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('strom-pending-adopt') ?? 'null')?.raw)).toBe(BRIDGE);
        // Allowed in the site settings: the hand-over is offered again by itself, and goes over.
        blocked = false;
        await page.evaluate(() => {
            const st = (window as unknown as { __lna: { state: string; onchange: (() => void) | null } }).__lna;
            st.state = 'granted';
            st.onchange?.();
        });
        await expect(d).toHaveCount(0);
        await page.locator('#research-adopt-confirm').click();
        await closeHandedOver(page);
        expect(posted).toHaveLength(1);
        expect(await page.evaluate(() => sessionStorage.getItem('strom-pending-adopt'))).toBeNull();
    });
});

test.describe('a ?live= link on a phone', () => {
    // An iPhone: every browser there is WebKit, and the research runs on a computer.
    test.use({
        viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    });

    test('the dialog says where the research is followed, not which browser of the phone to use', async ({ page }) => {
        await lnaPermission(page, 'none');
        await openApp(page);
        await page.route(`${BRIDGE}/**`, route => route.abort('connectionrefused'));
        await page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ live: b })), BRIDGE);
        const d = dialog(page);
        // The heading says the same as the sentence: no "Safari won't connect" on a phone.
        await expect(d.locator('.connect-reason')).toHaveText('The research runs on a computer');
        await expect(d.locator('.connect-text')).toHaveText('The research is followed on the computer where it runs, in Chrome or Edge.');
        await expect(d).not.toContainText('Firefox');
        await expect(d).not.toContainText('Safari');
        await expect(d.locator('.connect-how')).toHaveCount(0);
    });
});

test.describe('a ?live= link on an Android phone', () => {
    test.use({
        viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true,
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36',
    });

    test('waiting for permission: the heading says where the research runs, not that the browser waits', async ({ page }) => {
        await lnaPermission(page, 'prompt');
        await openApp(page);
        await page.route(`${BRIDGE}/**`, route => route.abort('connectionrefused'));
        await page.evaluate((b) => window.Strom.UI.openExternalRequest(new URLSearchParams({ live: b })), BRIDGE);
        const d = dialog(page);
        await expect(d.locator('.connect-reason')).toHaveText('The research runs on a computer');
        await expect(d.locator('.connect-text')).toHaveText('The research is followed on the computer where it runs, in Chrome or Edge.');
        await expect(d.locator('.connect-how')).toHaveCount(0);
    });
});
