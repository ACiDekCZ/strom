import { test, expect, Page } from '@playwright/test';

/**
 * A task asking to take back facts or records (feature `task.takeBack`, research 1.43 `strom task wait
 * --take-back`): its answer offers "Yes, take back" / "No, keep" with what it would take back above the field,
 * which stays for an answer in other words; Yes and No send the research's own words (`wait.yes` / `wait.no`) as
 * they are, the same way as a written answer (`POST /waiting/<T…> {do: "answer"}`). A task without the question,
 * or an older research, as before. Computer and phone. Invented data (the Fíšek family).
 */

const UUID = '6b1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f';
const BRIDGE = 'http://127.0.0.1:5996/fedcba9876543210fedcba9876543210';
const cors = { 'access-control-allow-origin': '*' };
const LINKS = ['send', 'excerpt', 'app', 'open', 'chat', 'task', 'review', 'research', 'live'];
const GED = [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 2 NOV 2026', `1 _STROM_TREE ${UUID}`, '1 CHAR UTF-8', '1 NOTE Fíškovi',
    '0 @P0001@ INDI', '1 NAME Josef /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 1898', '1 REFN P0001',
    '0 TRLR',
].join('\n');

interface Bridge {
    waiting: Record<string, unknown>[];
    features: string[];
    writes: { path: string; body: Record<string, unknown> }[];
}

const AT = new Date(Date.now() - 2 * 86_400_000).toISOString();
const ASKING = {
    id: 'T0410', what: 'Take back the birth of Josef Fíšek in Ostrovid?', on: 'The parish register says 1899 in Lhotka.', at: AT,
    kind: 'other', order: 0, actions: ['answer'], wait: { takeBack: ['E0003', 'E0002'], yes: 'ano', no: 'ne' },
};
// A task answered here today (a website's), without the question.
const PLAIN = {
    id: 'T0411', what: 'Check the record on the parish website', on: 'user', at: AT, kind: 'web', section: 'web', order: 1,
    group: { key: 'host:obec.example', name: 'obec.example', kind: 'web' }, url: 'https://obec.example/kronika', actions: ['answer'],
};

async function follow(page: Page, size: { width: number; height: number }, features = ['waiting.groups', 'waiting.answer', 'task.takeBack']): Promise<Bridge> {
    await page.setViewportSize(size);
    await page.addInitScript((links) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('strom-research-links', JSON.stringify({ actions: links, at: new Date().toISOString() }));
    }, LINKS);
    const bridge: Bridge = { waiting: [{ ...ASKING }, { ...PLAIN }], features, writes: [] };
    const status = () => ({
        tree: { id: UUID, name: 'Fíškovi' }, head: 'h1', persons: 1, working: [], waiting: bridge.waiting, links: LINKS, queue: [], features: bridge.features,
    });
    const json = (s: number, body: unknown) => ({ status: s, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await page.route(`${BRIDGE}/**`, async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        if (req.method() === 'OPTIONS') {
            return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST, PUT', 'access-control-allow-headers': '*' } });
        }
        if (path.endsWith('/status')) return route.fulfill(json(200, status()));
        if (path.endsWith('/tree.ged')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/plain; charset=utf-8' }, body: GED });
        if (path.endsWith('/events')) {
            return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: `event: hello\ndata: ${JSON.stringify(status())}\n\n` });
        }
        const write = /\/waiting\/(T\d+)$/.exec(path);
        if (write && req.method() === 'POST') {
            bridge.writes.push({ path: write[1], body: JSON.parse(req.postData() || '{}') as Record<string, unknown> });
            const i = bridge.waiting.findIndex(w => w.id === write[1]);
            if (i < 0) return route.fulfill(json(404, { error: 'not waiting', code: 'waiting.none' }));
            bridge.waiting.splice(i, 1);
            return route.fulfill(json(200, { task: write[1], head: '' }));
        }
        return route.fulfill({ status: 404, headers: cors, body: '' });
    });
    await page.goto(`/strom.html?live=${encodeURIComponent(BRIDGE)}`);
    return bridge;
}

async function openOverview(page: Page, phone = false) {
    await page.locator(phone ? '#live-panel .live-panel-toggle' : '#live-panel .live-panel-expand').click();
    const ov = page.locator('#research-overview');
    await expect(ov).toBeVisible();
    return ov;
}

/** An item's detail open (its group unfolded first). */
async function openItem(page: Page, id: string) {
    const item = page.locator(`#research-overview .research-overview__waiting-item[data-id="${id}"]`);
    if (!(await item.isVisible())) {
        for (const g of await page.locator('#research-overview .research-overview__waiting-group[aria-expanded="false"]').all()) await g.click();
    }
    await item.locator('.research-overview__waiting-row').click();
    await expect(item.locator('.research-overview__waiting-detail')).toBeVisible();
    return item;
}

test.describe('a task asking to take back (task.takeBack) on a computer', () => {
    test('Answer offers Yes / No with what goes, the field stays; Yes sends the research\'s word for yes', async ({ page }) => {
        const bridge = await follow(page, { width: 1440, height: 900 });
        await openOverview(page);
        const item = await openItem(page, 'T0410');
        // Another item's answer is rolled out in its detail at once (spec 185 §1, D5).
        const form = item.locator('.waiting-answer');
        await expect(form.locator('.waiting-answer__take-back-what')).toHaveText('The task asks to take back: E0003, E0002');
        const yes = form.locator('[data-take-back="yes"]');
        const no = form.locator('[data-take-back="no"]');
        await expect(yes).toHaveText('Yes, take back');
        await expect(no).toHaveText('No, keep');
        await expect(yes).toHaveAttribute('aria-describedby', /take-back/);
        // The answer in other words stays beside them.
        await expect(form.locator('textarea')).toBeVisible();
        await expect(form.locator('.waiting-answer__send')).toBeVisible();
        await yes.click();
        await expect(page.locator('#research-overview .research-overview__waiting-item[data-id="T0410"]')).toHaveCount(0);
        expect(bridge.writes).toEqual([{ path: 'T0410', body: { do: 'answer', text: 'ano', expect: AT } }]);
    });

    test('No sends the research\'s word for no; a written answer still goes as written', async ({ page }) => {
        const bridge = await follow(page, { width: 1440, height: 900 });
        await openOverview(page);
        const item = await openItem(page, 'T0410');
        await item.locator('.waiting-answer [data-take-back="no"]').click();
        await expect(page.locator('#research-overview .research-overview__waiting-item[data-id="T0410"]')).toHaveCount(0);
        expect(bridge.writes.map(w => [w.path, w.body.text])).toEqual([['T0410', 'ne']]);

        // A task without the question: no Yes / No, the answer as before.
        const plain = await openItem(page, 'T0411');
        await plain.locator('.waiting-actions [data-action="answer"]').click();
        const form = plain.locator('.waiting-answer');
        await expect(form.locator('textarea')).toBeVisible();
        await expect(form.locator('.waiting-answer__take-back')).toHaveCount(0);
        await form.locator('textarea').fill('In Lhotka, by the register of 1899.');
        await expect(form.locator('[data-take-back]')).toHaveCount(0);
        await form.locator('.waiting-answer__send').click();
        await expect(page.locator('#research-overview .research-overview__waiting-item[data-id="T0411"]')).toHaveCount(0);
        expect(bridge.writes.map(w => [w.path, w.body.text])).toEqual([['T0410', 'ne'], ['T0411', 'In Lhotka, by the register of 1899.']]);
    });

    test('an older research (the wait without task.takeBack): the answer as for any other item, no Yes / No', async ({ page }) => {
        await follow(page, { width: 1440, height: 900 }, ['waiting.groups', 'waiting.answer']);
        await openOverview(page);
        const item = await openItem(page, 'T0410');
        // Another item's answer is rolled out in its detail (spec 185 §1, D5), without the take-back question.
        await expect(item.locator('.waiting-answer textarea')).toBeVisible();
        await expect(item.locator('.waiting-answer__take-back')).toHaveCount(0);
        await expect(page.locator('[data-take-back]')).toHaveCount(0);
    });
});

test.describe('a task asking to take back on a phone', () => {
    test.use({ locale: 'cs-CZ' });
    test('the answer\'s sheet: Yes / No first, side by side, the field below; No sends the word for no', async ({ page }) => {
        const bridge = await follow(page, { width: 390, height: 844 });
        const ov = await openOverview(page, true);
        await expect(ov).toHaveClass(/research-overview--sheet/);
        const item = await openItem(page, 'T0410');
        await item.locator('.waiting-actions [data-action="answer"]').click();
        const sheet = page.locator('#waiting-answer-sheet');
        await expect(sheet).toBeVisible();
        await expect(sheet.locator('.waiting-answer__take-back-what')).toHaveText('Úkol chce vrátit zpět: E0003, E0002');
        const yes = sheet.locator('[data-take-back="yes"]');
        const no = sheet.locator('[data-take-back="no"]');
        await expect(yes).toHaveText('Ano, vrátit zpět');
        await expect(no).toHaveText('Ne, nechat');
        const [y, n] = [(await yes.boundingBox())!, (await no.boundingBox())!];
        expect(Math.abs(y.y - n.y)).toBeLessThan(2);
        expect(y.height).toBeGreaterThanOrEqual(44);
        await expect(sheet.locator('label')).toBeVisible();
        const sizes = await sheet.evaluate(el => ({ scroll: el.scrollWidth, client: el.clientWidth }));
        expect(sizes.scroll).toBeLessThanOrEqual(sizes.client);
        await no.click();
        await expect(sheet).toHaveCount(0);
        expect(bridge.writes.map(w => [w.path, w.body.text])).toEqual([['T0410', 'ne']]);
    });
});
