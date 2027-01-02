import { test, expect, Page } from '@playwright/test';

/**
 * The Research overview drawn anew as the research goes on (each event of
 * its stream, each status asked) stays where it was scrolled: the docked
 * overview's body, the own window's body and its columns. Only the user
 * scrolls it back up. Invented data (the Hrotkovi of Olšinky); the bridge
 * is answered by page.route.
 */

const UUID = '5b1d3e2f-6a7c-4d8e-9f0a-1b2c3d4e5f60';
const BRIDGE = 'http://127.0.0.1:5998/f0e1d2c3b4a5968778695a4b3c2d1e0f';
const cors = { 'access-control-allow-origin': '*' };
const LINKS = ['send', 'excerpt', 'app', 'open', 'chat', 'task', 'review', 'research', 'live'];

const GED = [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 2 NOV 2026', `1 _STROM_TREE ${UUID}`, '1 CHAR UTF-8', '1 NOTE Hrotkovi',
    '0 @P0001@ INDI', '1 NAME Kvirín /Hrotek/', '1 SEX M', '1 BIRT', '2 DATE 1871', '1 REFN P0001',
    '0 @P0002@ INDI', '1 NAME Eufrozína /Šeříková/', '1 SEX F', '1 BIRT', '2 DATE 1875', '1 REFN P0002',
    '0 TRLR',
].join('\n');

const AT = new Date(Date.now() - 3 * 86_400_000).toISOString();
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
/** The research's directions: their rows stand above the queue. */
const RESEARCHES = [
    { id: 'G0001', name: 'Předci: Kvirín', state: 'active', direction: 'ancestors', focus: 'P0001', tasks: 2, waiting: 1, working: true, since: ago(600) },
    { id: 'G0002', name: 'Potomci: Eufrozína', state: 'active', direction: 'descendants', focus: 'P0002', tasks: 1, waiting: 0, working: false, since: ago(30) },
];
const SINCE = new Date(Date.now() - 12 * 60_000).toISOString();

interface Bridge { asks: number }

/** The main window follows the research; every ask of its status brings a little more (a new task up next). */
async function follow(page: Page, size = { width: 1440, height: 900 }): Promise<Bridge> {
    await page.setViewportSize(size);
    await page.context().addInitScript((links) => {
        (globalThis as { __LIVE_RECONNECT_MS?: number }).__LIVE_RECONNECT_MS = 400;
        localStorage.setItem('strom-research-links', JSON.stringify({ actions: links, at: new Date().toISOString() }));
        localStorage.setItem('strom-live-section-prefs', JSON.stringify({ v: 2, s: { working: 'expanded', waiting: 'expanded', queue: 'expanded' } }));
    }, LINKS);
    const bridge: Bridge = { asks: 0 };
    const status = () => {
        bridge.asks++;
        const queue = Array.from({ length: 30 + bridge.asks }, (_, i) => ({ id: `T${String(701 + i).padStart(4, '0')}`, text: `Matriky Olšinky ${i + 1}`, state: 'next' }));
        const waiting = Array.from({ length: 14 }, (_, i) => ({ id: `T${String(11 + i).padStart(4, '0')}`, what: `Dohledat sňatek Hrotků ${i + 1}`, at: AT, order: i }));
        return {
            tree: { id: UUID, name: 'Hrotkovi' }, head: 'h1', persons: 2, links: LINKS, queue, researches: RESEARCHES,
            working: [{ who: 'agent-matriky', since: SINCE, task: `Sčítání 1910 (${bridge.asks})`, person: 'P0002' }],
            waiting,
        };
    };
    const json = (s: number, body: unknown) => ({ status: s, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await page.context().route(`${BRIDGE}/**`, async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        if (req.method() === 'OPTIONS') {
            return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST, PUT', 'access-control-allow-headers': '*' } });
        }
        if (path.endsWith('/status')) return route.fulfill(json(200, status()));
        if (path.endsWith('/tree.ged')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/plain; charset=utf-8' }, body: GED });
        if (path.endsWith('/events')) {
            // Closed at once: asked again shortly, each time with a little more (a redraw of the overview).
            return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: `event: hello\ndata: ${JSON.stringify(status())}\n\n` });
        }
        return route.fulfill({ status: 404, headers: cors, body: '' });
    });
    await page.goto(`/strom.html?live=${encodeURIComponent(BRIDGE)}`);
    await expect(page.locator('#live-panel .live-panel-expand')).toBeVisible();
    return bridge;
}

const ov = (p: Page) => p.locator('#research-overview');

/** Where each scroller of the overview stands (the body, its columns, the page itself). */
function scrolls(p: Page): Promise<{ body: number; cols: number[]; page: number }> {
    return ov(p).evaluate((root) => {
        const body = root.querySelector<HTMLElement>('.research-overview__body')!;
        return { body: body.scrollTop, cols: [...body.querySelectorAll<HTMLElement>(':scope > .research-overview__col')].map(c => c.scrollTop),
            page: document.scrollingElement?.scrollTop ?? 0 };
    });
}

type Scrolls = Awaited<ReturnType<typeof scrolls>>;

/**
 * Where a scroller came to rest after the wheel (its smooth scroll done): two reads 150 ms apart agree.
 * Read through the overview's root, which stays: the body and its columns are drawn anew with each event.
 */
async function rest(p: Page, pick: (s: Scrolls) => number, min: number): Promise<number> {
    let last = -1;
    await expect.poll(async () => {
        const now = pick(await scrolls(p));
        const still = now === last && now > min;
        last = now;
        return still;
    }, { intervals: [150], timeout: 10_000 }).toBe(true);
    return last;
}

test.describe('the overview keeps its scroll when drawn anew (1211)', () => {
    test('docked beside the tree: the body stays scrolled over the research\'s next events', async ({ page }) => {
        const bridge = await follow(page);
        await page.locator('#live-panel .live-panel-expand').click();
        await expect(ov(page)).toBeVisible();
        const body = ov(page).locator('.research-overview__body');
        await expect.poll(() => body.evaluate(b => b.scrollHeight - b.clientHeight)).toBeGreaterThan(400);
        await body.hover();
        await page.mouse.wheel(0, 300);
        const at = await rest(page, s => s.body, 200);
        // Three more asks of the research (each one drawn anew).
        const asked = bridge.asks;
        await expect.poll(() => bridge.asks, { timeout: 10_000 }).toBeGreaterThan(asked + 3);
        await expect(ov(page).locator('.live-section__title', { hasText: 'Queue' })).toBeVisible();
        expect((await scrolls(page)).body).toBe(at);
    });

    test('a line\'s control keeps the focus over each redraw without scrolling the overview back to it', async ({ page }) => {
        const bridge = await follow(page);
        await page.locator('#live-panel .live-panel-expand').click();
        await expect(ov(page)).toBeVisible();
        const body = ov(page).locator('.research-overview__body');
        await expect.poll(() => body.evaluate(b => b.scrollHeight - b.clientHeight)).toBeGreaterThan(400);
        // The keyboard on a direction's head (it stays focused over the redraws), then the wheel.
        const head = ov(page).locator('.research-direction[data-direction="G0001"] .research-direction__head');
        await head.focus();
        await body.hover();
        await page.mouse.wheel(0, 400);
        const at = await rest(page, s => s.body, 200);
        // The wheel took the overview past the head: it stays out of sight above, focused.
        const headAbove = () => ov(page).evaluate((root) => {
            const h = root.querySelector('.research-direction[data-direction="G0001"] .research-direction__head')!;
            return h.getBoundingClientRect().bottom <= root.querySelector('.research-overview__body')!.getBoundingClientRect().top;
        });
        expect(await headAbove()).toBe(true);
        const asked = bridge.asks;
        await expect.poll(() => bridge.asks, { timeout: 10_000 }).toBeGreaterThan(asked + 3);
        await page.waitForTimeout(300);
        expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.closest('.research-direction')?.getAttribute('data-direction'))).toBe('G0001');
        expect((await scrolls(page)).body).toBe(at);
        expect(await headAbove()).toBe(true);
    });

    test('the own window: one column and three, each stays scrolled over the research\'s next events', async ({ page }) => {
        const bridge = await follow(page);
        await page.locator('#view-window-btn').click();
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
        await popup.waitForLoadState('domcontentloaded');
        await expect(popup.locator('#research-overview.research-overview--window')).toBeVisible();

        // One column (under 1100 px): the body scrolls.
        await popup.setViewportSize({ width: 1024, height: 600 });
        await expect(ov(popup)).not.toHaveClass(/\bis-cols\b/, { timeout: 15_000 });
        await expect(ov(popup).locator('.live-section__title', { hasText: 'Queue' })).toBeVisible({ timeout: 15_000 });
        const body = ov(popup).locator('.research-overview__body');
        await expect.poll(() => body.evaluate(b => b.scrollHeight - b.clientHeight), { timeout: 15_000 }).toBeGreaterThan(400);
        await body.hover();
        await popup.mouse.wheel(0, 300);
        const at = await rest(popup, s => s.body, 200);
        let asked = bridge.asks;
        await expect.poll(() => bridge.asks, { timeout: 10_000 }).toBeGreaterThan(asked + 3);
        await popup.waitForTimeout(500);
        expect((await scrolls(popup)).body).toBe(at);

        // Three columns: the Queue's column scrolls by itself.
        await popup.setViewportSize({ width: 1700, height: 600 });
        const cols = ov(popup).locator('.research-overview__body > .research-overview__col');
        await expect(cols).toHaveCount(3);
        const queueCol = cols.nth(2);
        await queueCol.hover();
        await popup.mouse.wheel(0, 300);
        const colAt = await rest(popup, s => s.cols[2] ?? 0, 100);
        asked = bridge.asks;
        await expect.poll(() => bridge.asks, { timeout: 10_000 }).toBeGreaterThan(asked + 3);
        await popup.waitForTimeout(500);
        expect((await scrolls(popup)).cols[2]).toBe(colAt);
    });
});

test('the buttons of the overview\'s head keep the focus over the research\'s next events', async ({ page }) => {
    const bridge = await follow(page);
    await page.locator('#live-panel .live-panel-expand').click();
    const close = ov(page).locator('.research-overview__close');
    // Opened: the keyboard goes on from the overview.
    for (const button of [close, ov(page).locator('.research-overview__more'), ov(page).locator('.research-overview__window:not(.live-section__window)')]) {
        await button.focus();
        const at = bridge.asks, was = await button.elementHandle();
        await expect.poll(() => bridge.asks).toBeGreaterThan(at + 1);
        await expect.poll(() => was!.evaluate(e => e.isConnected)).toBe(false);
        await expect(button).toBeFocused();
    }
});
