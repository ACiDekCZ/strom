import { test, expect, Page } from '@playwright/test';

/**
 * A task handed over to another person or computer (spec 201) in Awaiting action: under Awaiting a reply with a kind
 * of its own, to whom, since when and how many results came back, without any action; an answer sent to a task handed
 * over meanwhile says so with the name, not the research's English. The name is the user's text, never HTML.
 * The shapes are those of Strom Research (core/waiting.ts, core/live.ts). Invented data only.
 */

// A fixed start of "now", not at midnight UTC (ZAKLAD §10).
const NOW = new Date('2026-12-26T10:30:00Z');
test.use({ timezoneId: 'UTC' });

/** A long name with markup in it, the text the user typed at `strom task hand`. */
const TO = 'Hostivít Pivoňka-Ukázkový <b>ml.</b> z Dolního Pivoňkova';
const UUID = '7c2e3f40-5b6c-4d7e-8f90-a1b2c3d4e5f6';
const BRIDGE = 'http://127.0.0.1:5996/0123456789abcdef0123456789abcdef';
const cors = { 'access-control-allow-origin': '*' };
const LINKS = ['send', 'app', 'open', 'chat', 'task', 'live'];
const GED = [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 2 DEC 2026', `1 _STROM_TREE ${UUID}`, '1 CHAR UTF-8', '1 NOTE Pivoňkovi',
    '0 @P0001@ INDI', '1 NAME Hostivít /Pivoňka/', '1 SEX M', '1 BIRT', '2 DATE 1871', '1 REFN P0001',
    '0 TRLR',
].join('\n');

interface Bridge { waiting: Record<string, unknown>[]; writes: { task: string; body: Record<string, unknown> }[]; asks: number }

function handed(id: string, what: string, results: number): Record<string, unknown> {
    return {
        id, what, on: `handed to ${TO} 2026-12-24`, at: '2026-12-24T09:00:00Z', kind: 'handed', section: 'other', person: 'P0001',
        group: { key: 'handed', name: 'Předáno', kind: 'other' }, phase: 'sent', sentAt: '2026-12-24T09:00:00Z', sentDay: '2026-12-24', priority: 2,
        handed: { to: TO, since: '2026-12-24', results }, actions: [],
    };
}

function items(): Record<string, unknown>[] {
    return [
        { id: 'T0041', what: 'Ověřit záznam o křtu Hostivíta Pivoňky na webu obce Dolní Pivoňkov', kind: 'web', at: '2026-12-24T09:00:00Z', person: 'P0001',
            url: 'https://pivonkov.example/kronika', actions: ['answer'] },
        handed('T0042', 'Projít matriku oddaných Dolní Pivoňkov 1890 až 1895 a dohledat sňatek rodičů', 2),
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
            // Handed over meanwhile in the command line: nothing written, whom it is with in `params`.
            bridge.waiting = bridge.waiting.map(w => w.id === write[1] ? handed(write[1], String(w.what), 0) : w);
            const said = `${write[1]} is handed to ${TO} (2026-12-24)`;
            return route.fulfill(json(409, { error: said, code: 'task.handed', text: said, params: { task: write[1], to: TO, since: '2026-12-24' } }));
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

const DAY = { 'en-US': '12/24', 'cs-CZ': '24. 12.', 'de-DE': '24.12.' } as const;
const SAID = {
    'en-US': `handed over to ${TO} · 12/24 · 2 results back`,
    'cs-CZ': `předáno: ${TO} · 24. 12. · 2 výsledky zpět`,
    'de-DE': `übergeben an ${TO}`,
} as const;
const KIND = { 'en-US': 'Handed over', 'cs-CZ': 'Předáno', 'de-DE': 'Übergeben' } as const;
const plain = (t: string | null) => (t ?? '').replace(/\u00a0/g, ' ');

for (const locale of ['en-US', 'cs-CZ', 'de-DE'] as const) {
    test.describe(locale, () => {
        test.use({ locale });
        test('its item: the kind, to whom and since when, no action; nothing spills sideways', async ({ page }) => {
            await follow(page, 1440);
            await openOverview(page);
            const item = await openItem(page, 'T0042');
            await expect(item.locator('.live-kind, .research-overview__waiting-kind').filter({ hasText: KIND[locale] }).first()).toBeVisible();
            const line = item.locator('.research-overview__waiting-sent');
            expect(plain(await line.first().textContent())).toContain(SAID[locale]);
            expect(plain(await line.first().textContent())).toContain(DAY[locale]);
            expect(await item.locator('b').count()).toBe(0);
            await expect(item).not.toContainText('handed to');
            // Its group: the app's word, whatever the research's language, no "Other" beside it.
            const group = page.locator('#research-overview .research-overview__waiting-group').filter({ hasText: KIND[locale] });
            await expect(group).toHaveCount(1);
            await expect(group).not.toContainText(/Other|Jiné|Sonstige/);
            await expect(item.locator('[data-action], .waiting-actions, .waiting-answer')).toHaveCount(0);
            const snaps = process.env.HANDED_SNAPS;
            for (const width of [1440, 1024, 390]) {
                await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
                for (const theme of ['light', 'dark']) {
                    await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
                    await expect(line.first()).toBeVisible();
                    expect(await page.locator('#research-overview .research-overview__body').evaluate(b => b.scrollWidth - b.clientWidth), `${width} ${theme}`).toBeLessThanOrEqual(0);
                    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${width} ${theme}`).toBeLessThanOrEqual(0);
                    await expect.poll(() => item.evaluate(o => {
                        const box = o.getBoundingClientRect();
                        const l = o.querySelector('.research-overview__waiting-sent')?.getBoundingClientRect();
                        return l && l.width > 0 ? l.right - box.right : 'not drawn';
                    }), `${width} ${theme}`).toBeLessThanOrEqual(1);
                    if (snaps) {
                        await item.evaluate(o => o.scrollIntoView({ block: 'center' }));
                        await page.screenshot({ path: `${snaps}/predano-${locale.slice(0, 2)}-${width}-${theme}.png` });
                    }
                }
            }
        });
    });
}

test('an answer to a task handed over meanwhile: why, with the name, in the form; the text stays', async ({ page }) => {
    const bridge = await follow(page, 1440);
    await openOverview(page);
    const web = await openItem(page, 'T0041');
    await web.locator('.waiting-actions [data-action="answer"]').click();
    await web.locator('.waiting-answer textarea').fill('Záznam na webu je, křest 3. 4. 1871.');
    await web.locator('.waiting-answer__send').click();
    const said = page.getByText(`The task is handed over to ${TO} (since 12/24); nothing was written.`);
    await expect(said.first()).toBeVisible();
    await expect(page.getByText('is handed to')).toHaveCount(0);
    if (process.env.HANDED_SNAPS) await page.screenshot({ path: `${process.env.HANDED_SNAPS}/odmitnuto-en-1440-light.png` });
    expect(bridge.writes.map(w => [w.task, w.body.do])).toEqual([['T0041', 'answer']]);
});

/** The research says its list anew (its events come again by themselves). */
async function readAgain(page: Page, bridge: Bridge): Promise<void> {
    const asks = bridge.asks;
    await expect.poll(() => bridge.asks).toBeGreaterThan(asks + 1);
}

const TEXT = 'Záznam na webu je, křest 3. 4. 1871.';
const WHY = `The task is handed over to ${TO} (since 12/24); nothing was written. It can be taken back on the computer with the research, in the command line.`;
const LETTER = {
    id: 'T0043', what: 'Dotaz rodině na křestní list Hostivíta Pivoňky', kind: 'letter', at: '2026-12-24T09:00:00Z', person: 'P0001', section: 'letters', phase: 'todo',
    group: { key: 'letters', name: 'Dopisy', kind: 'letter' }, actions: ['answer'],
};

for (const when of ['refused', 'read before it is sent'] as const) {
    for (const id of ['T0041', 'T0043']) {
        test(`the overview, ${id} ${when}: why and the text stay over the next lists until closed; taken back, the draft is there`, async ({ page }) => {
            const bridge = await follow(page, 1440);
            bridge.waiting = [...items(), { ...LETTER }];
            await readAgain(page, bridge);
            const before = bridge.waiting;
            await openOverview(page);
            const item = await openItem(page, id);
            if (id === 'T0041') await item.locator('.waiting-actions [data-action="answer"]').click();
            await item.locator('.waiting-answer textarea').fill(TEXT);
            if (when === 'refused') await item.locator('.waiting-answer__send').click();
            else bridge.waiting = bridge.waiting.map(w => w.id === id ? handed(id, String(w.what), 0) : w);
            await expect(item.locator('.waiting-answer__error')).toHaveText(WHY);
            await readAgain(page, bridge);
            await page.evaluate(() => window.Strom.UI.renderResearchOverview());
            await expect(item).toHaveCount(1);
            await expect(item.locator('.waiting-answer__error')).toBeVisible();
            await expect(item.locator('.waiting-answer__error')).toHaveText(WHY);
            await expect(item.locator('.waiting-answer textarea')).toHaveValue(TEXT);
            // Nothing else to do with it there.
            await expect(item.locator('.waiting-actions')).toHaveCount(0);
            const snaps = process.env.HANDED_SNAPS;
            if (snaps && when === 'refused') {
                await item.evaluate(o => o.scrollIntoView({ block: 'center' }));
                await page.screenshot({ path: `${snaps}/odmitnuto-zustava-${id}-1440.png` });
            }
            // Closed by hand: among those handed over, no form.
            await item.locator('.waiting-answer__cancel').click();
            const there = await openItem(page, id);
            await expect(there.locator('.research-overview__waiting-sent')).toContainText('handed over to');
            await expect(there.locator('.waiting-answer')).toHaveCount(0);
            // Taken back in the research: the draft in the form, no reason any more.
            bridge.waiting = before;
            const back = page.locator(`#research-overview .research-overview__waiting-item[data-id="${id}"]:not(:has(.research-overview__waiting-sent))`);
            await readAgain(page, bridge);
            const again = await openItem(page, id);
            await expect(back).toHaveCount(1);
            if (id === 'T0041') await again.locator('.waiting-actions [data-action="answer"]').click();
            await expect(again.locator('.waiting-answer textarea')).toHaveValue(TEXT);
            await expect(again.locator('.waiting-answer__error')).toBeHidden();
        });
    }

    test(`the panel's dialog, ${when}: why and the text stay; taken back while open, why goes`, async ({ page }) => {
        const bridge = await follow(page, 1440);
        const before = bridge.waiting;
        await page.locator('#live-panel [data-action="answer"]').first().click();
        const form = page.locator('.waiting-answer[data-task="T0041"]');
        await form.locator('textarea').fill(TEXT);
        if (when === 'refused') await form.locator('.waiting-answer__send').click();
        else bridge.waiting = bridge.waiting.map(w => w.id === 'T0041' ? handed('T0041', String(w.what), 0) : w);
        await expect(form.locator('.waiting-answer__error')).toHaveText(WHY);
        await readAgain(page, bridge);
        await expect(form.locator('.waiting-answer__error')).toHaveText(WHY);
        await expect(form.locator('textarea')).toHaveValue(TEXT);
        bridge.waiting = before;
        await expect(form.locator('.waiting-answer__error')).toBeHidden();
        await expect(form.locator('textarea')).toHaveValue(TEXT);
    });
}

for (const [width, locale] of [[1024, 'de-DE'], [390, 'de-DE']] as const) {
    test.describe(`${width}`, () => {
        test.use({ locale });
        test(`${width}: an answer refused there says why and keeps the text over the next lists; nothing spills sideways`, async ({ page }) => {
            const bridge = await follow(page, width);
            if (width === 390) await page.locator('#live-panel .live-panel-toggle').click();
            else await openOverview(page);
            const item = await openItem(page, 'T0041');
            await item.locator('.waiting-actions [data-action="answer"]').click();
            const form = page.locator('.waiting-answer[data-task="T0041"]');
            await form.locator('textarea').fill(TEXT);
            await page.locator('.waiting-answer__send, .waiting-answer-sheet__send').first().click();
            const said = form.locator('.waiting-answer__error');
            await expect(said).toContainText(TO);
            await readAgain(page, bridge);
            await expect(said).toContainText(TO);
            await expect(form.locator('textarea')).toHaveValue(TEXT);
            for (const theme of ['light', 'dark']) {
                await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
                expect(await form.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
                expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
                if (process.env.HANDED_SNAPS) await page.screenshot({ path: `${process.env.HANDED_SNAPS}/odmitnuto-de-${width}-${theme}.png` });
            }
        });
    });
}
