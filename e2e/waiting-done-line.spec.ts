import { test, expect, Page } from '@playwright/test';

/**
 * What a hand did at an item of Awaiting action, kept after its toast: an answer taken leaves a quiet row in place
 * of the item's row ("Answered 14:02 · the task is back in the queue", role status, its number), Sent leaves the
 * line in the item's detail; both stay over the bridge's next statuses until the overview closes. The task's number
 * stands quietly in the detail. The toasts stay as before. Invented data only.
 */

// A fixed start of "now", not at midnight UTC: the times of what was done are read exactly (ZAKLAD §10).
const NOW = new Date('2027-03-20T10:30:00Z');
test.use({ timezoneId: 'UTC' });

const UUID = '7c2e3f40-5b6c-4d7e-8f90-a1b2c3d4e5f6';
const BRIDGE = 'http://127.0.0.1:5997/0123456789abcdef0123456789abcdef';
const cors = { 'access-control-allow-origin': '*' };
const LINKS = ['send', 'app', 'open', 'chat', 'task', 'live'];
const GED = [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 2 NOV 2026', `1 _STROM_TREE ${UUID}`, '1 CHAR UTF-8', '1 NOTE Pivoňkovi',
    '0 @P0001@ INDI', '1 NAME Hostivít /Pivoňka/', '1 SEX M', '1 BIRT', '2 DATE 1871', '1 REFN P0001',
    '0 TRLR',
].join('\n');

interface Bridge { waiting: Record<string, unknown>[]; writes: { task: string; body: Record<string, unknown> }[]; asks: number }

/** A web page's check answered in the app, a letter marked sent (a long German-length text for the widths). */
function items(): Record<string, unknown>[] {
    const at = new Date(NOW.getTime() - 2 * 86_400_000).toISOString();
    return [
        { id: 'T0041', what: 'Ověřit záznam o křtu Hostivíta Pivoňky na webu obce Dolní Pivoňkov a jeho kronice', kind: 'web', at, person: 'P0001',
            url: 'https://pivonkov.example/kronika', actions: ['answer'] },
        { id: 'T0042', what: 'Napsat farnímu úřadu Dolní Pivoňkov o výpis ze zápisu sňatku 1895', kind: 'letter', at, to: 'Farní úřad Dolní Pivoňkov',
            actions: ['sent'] },
        { id: 'T0043', what: 'Zeptat se rodiny na fotografii statku', kind: 'family', at, actions: ['chat'] },
    ];
}

async function follow(page: Page, width: number): Promise<Bridge> {
    await page.setViewportSize({ width, height: 900 });
    // From NOW on, the time flowing (a frozen Date.now would keep the save of Sent waiting).
    await page.clock.install({ time: NOW });
    await page.clock.resume();
    await page.addInitScript(() => { (globalThis as { __LIVE_RECONNECT_MS?: number }).__LIVE_RECONNECT_MS = 250; });
    await page.addInitScript((links) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('strom-research-links', JSON.stringify({ actions: links, at: new Date().toISOString() }));
    }, LINKS);
    const bridge: Bridge = { waiting: items(), writes: [], asks: 0 };
    const status = () => ({
        tree: { id: UUID, name: 'Pivoňkovi' }, head: 'h1', persons: 1, working: [], waiting: bridge.waiting, links: LINKS,
        queue: [], features: ['waiting.groups', 'waiting.answer', 'waiting.sent'], accepts: { media: { taskImages: true } },
    });
    const json = (s: number, body: unknown) => ({ status: s, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await page.route(`${BRIDGE}/**`, async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        if (req.method() === 'OPTIONS') {
            return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST, PUT', 'access-control-allow-headers': '*' } });
        }
        if (path.endsWith('/status')) {
            bridge.asks++;
            return route.fulfill(json(200, status()));
        }
        if (path.endsWith('/tree.ged')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/plain; charset=utf-8' }, body: GED });
        if (path.endsWith('/events')) {
            return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: `event: hello\ndata: ${JSON.stringify(status())}\n\n` });
        }
        const write = /\/waiting\/(T\d+)$/.exec(path);
        if (write && req.method() === 'POST') {
            const body = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
            bridge.writes.push({ task: write[1], body });
            const i = bridge.waiting.findIndex(w => w.id === write[1]);
            if (i < 0) return route.fulfill(json(404, { error: 'not waiting', code: 'waiting.none' }));
            if (body.do === 'sent') {
                bridge.waiting[i] = { ...bridge.waiting[i], phase: 'sent', sentAt: NOW.toISOString() };
                return route.fulfill(json(200, { sent: [write[1]], task: write[1], phase: 'sent', head: '' }));
            }
            bridge.waiting.splice(i, 1);
            return route.fulfill(json(200, { task: write[1], head: '' }));
        }
        return route.fulfill({ status: 404, headers: cors, body: '' });
    });
    await page.goto(`/strom.html?live=${encodeURIComponent(BRIDGE)}`);
    return bridge;
}

async function openOverview(page: Page) {
    await page.locator('#live-panel .live-panel-expand').click();
    const ov = page.locator('#research-overview');
    await expect(ov).toBeVisible();
    return ov;
}

const itemOf = (page: Page, id: string) => page.locator(`#research-overview .research-overview__waiting-item[data-id="${id}"]`);

async function openItem(page: Page, id: string) {
    const item = itemOf(page, id);
    // Its phase and its place unfolded (Awaiting a reply and the places start folded).
    const folded = page.locator('#research-overview').locator('.research-overview__phase-head[aria-expanded="false"], .research-overview__waiting-group[aria-expanded="false"]');
    for (let i = 0; i < 6 && !await item.isVisible() && await folded.count() > 0; i++) await folded.first().click();
    const detail = item.locator('.research-overview__waiting-detail');
    if (!await detail.isVisible()) await item.locator('.research-overview__waiting-row').click();
    await expect(detail).toBeVisible();
    return item;
}

/** The answer of the web page's check and the letter marked sent, through the bridge. */
async function answerAndSend(page: Page, bridge: Bridge): Promise<void> {
    const web = await openItem(page, 'T0041');
    await web.locator('.waiting-actions [data-action="answer"]').click();
    await web.locator('.waiting-answer textarea').fill('Záznam na webu je, křest 3. 4. 1871.');
    await web.locator('.waiting-answer__send').click();
    await expect(page.locator('.toast[data-kind="waiting-answered"]')).toBeVisible();
    await expect(itemOf(page, 'T0041')).toHaveCount(0);
    const letter = await openItem(page, 'T0042');
    await letter.locator('[data-action="sent"]').click();
    await expect(page.locator('.toast[data-kind="waiting-sent"]')).toBeVisible();
    expect(bridge.writes.map(w => [w.task, w.body.do])).toEqual([['T0041', 'answer'], ['T0042', 'sent']]);
    // The letter now under Awaiting a reply (folded): its detail opened there.
    await openItem(page, 'T0042');
}

const TIME = String.raw`10[:.]30(?:\s?AM)?`;

test.describe('what a hand did at an item stays after its toast', () => {
    test('answered: a quiet row in place of the item; Sent: the line in its detail; the number in the detail; until the overview closes', async ({ page }) => {
        const bridge = await follow(page, 1440);
        await openOverview(page);

        // The task's number, quiet at the end of the detail's meta line.
        const web = await openItem(page, 'T0041');
        const no = web.locator('.research-overview__waiting-meta .research-overview__waiting-task-no');
        await expect(no).toHaveText('T0041');
        await expect(no).toHaveAttribute('title', 'Task number');
        // Nothing done yet: no rows of what was done.
        await expect(page.locator('#research-overview .research-overview__done-rows')).toHaveCount(0);

        await answerAndSend(page, bridge);

        // The answered item: its row on top of the section, what it was, its number, what became of it.
        const rows = page.locator('#research-overview .research-overview__done-rows');
        await expect(rows).toHaveAttribute('aria-label', 'Just done');
        const row = rows.locator('.research-overview__done-row[data-id="T0041"]');
        await expect(row.locator('.research-overview__done-what')).toHaveText(/^Ověřit záznam o křtu Hostivíta Pivoňky/);
        await expect(row.locator('.research-overview__waiting-task-no')).toHaveText('T0041');
        const line = row.locator('.research-overview__waiting-done');
        await expect(line).toHaveAttribute('role', 'status');
        await expect(line).toHaveText(new RegExp(`^Answered ${TIME} · the task is back in the queue$`));

        // The letter waits for its reply: the line in its detail.
        const sentLine = itemOf(page, 'T0042').locator('.research-overview__waiting-detail .research-overview__waiting-done');
        await expect(sentLine).toHaveText(new RegExp(`^Marked as sent ${TIME} · awaiting a reply$`));
        await expect(sentLine).toHaveAttribute('role', 'status');
        // A row of what was done never stands for an item still in the list.
        await expect(rows.locator('.research-overview__done-row')).toHaveCount(1);

        // The bridge's next statuses (and the toasts gone) leave both lines.
        const asked = bridge.asks;
        await expect.poll(() => bridge.asks, { timeout: 10_000 }).toBeGreaterThanOrEqual(asked + 2);
        await page.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
        await expect(line).toBeVisible();
        await expect(sentLine).toBeVisible();

        // The overview closed and opened again: nothing kept.
        await page.locator('#research-overview .research-overview__close').click();
        await expect(page.locator('#research-overview')).toBeHidden();
        await openOverview(page);
        await expect(page.locator('#research-overview .research-overview__done-rows')).toHaveCount(0);
        await openItem(page, 'T0042');
        await expect(itemOf(page, 'T0042').locator('.research-overview__waiting-done')).toHaveCount(0);
    });
});

test.describe('German, three widths, light and dark', () => {
    test.use({ locale: 'de-DE' });
    test('the rows of what was done and the number fit; nothing spills sideways', async ({ page }) => {
        const bridge = await follow(page, 1440);
        await openOverview(page);
        await answerAndSend(page, bridge);
        const line = page.locator('#research-overview .research-overview__done-row .research-overview__waiting-done');
        await expect(line).toHaveText(new RegExp(`^Beantwortet ${TIME} · die Aufgabe ist wieder in der Warteschlange$`));
        await expect(itemOf(page, 'T0042').locator('.research-overview__waiting-done'))
            .toHaveText(new RegExp(`^Als gesendet vermerkt ${TIME} · wartet auf Antwort$`));
        const snaps = process.env.WAITING_DONE_SNAPS;
        for (const width of [1440, 1024, 390]) {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            for (const theme of ['light', 'dark']) {
                await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
                const ov = page.locator('#research-overview');
                await expect(ov).toBeVisible();
                await expect(line).toBeVisible();
                const body = ov.locator('.research-overview__body');
                const spill = await body.evaluate(b => b.scrollWidth - b.clientWidth);
                expect(spill, `${width} ${theme}`).toBeLessThanOrEqual(0);
                expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${width} ${theme}`).toBeLessThanOrEqual(0);
                // The number stays inside the detail, the row's text is cut rather than widening it. Both boxes read
                // in one go: the overview redraws after the bridge's statuses (the flaky :170 read them apart).
                for (const sel of ['.research-overview__done-row', `.research-overview__waiting-item[data-id="T0042"] .research-overview__waiting-meta`]) {
                    await expect.poll(() => ov.evaluate((o, s) => {
                        const box = o.querySelector(s)?.getBoundingClientRect();
                        const no = o.querySelector(`${s} .research-overview__waiting-task-no`)?.getBoundingClientRect();
                        return box && no && no.width > 0 ? no.right - box.right : 'not drawn';
                    }, sel), `${sel} ${width} ${theme}`).toBeLessThanOrEqual(1);
                }
                if (snaps) {
                    await ov.locator('#ov-sec-waiting').scrollIntoViewIfNeeded();
                    await page.screenshot({ path: `${snaps}/waiting-done-de-${width}-${theme}.png` });
                }
            }
        }
    });
});
