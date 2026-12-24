import { test, expect, Page, Route } from '@playwright/test';
import { BRIDGE, HEAD, editJan, fakeBridge, openResearch, poll, researchGed, type FakeBridge } from './research-bridge.js';

/**
 * "Missing from the file sent: N of M people" in Awaiting action (1224,
 * `waiting.missing`): one question for all of them with who they are, "Keep
 * all" and "Go through one by one", never "remove all"; Undo in the toast
 * brings it back, too late says so; decided elsewhere (404) goes; a refusal
 * and a lost connection stand under the buttons; a send that left it says one
 * decision waits; without the feature nothing. German at 1440/1024/390, light
 * and dark, long names: nothing spills. A fake bridge, a fixed clock, invented
 * people.
 */

test.use({ timezoneId: 'Europe/Prague' });

const NOW = new Date('2026-12-24T10:30:00Z');
const ID = 'W-N-I0123';
const FEATURES = ['waiting.groups', 'waiting.missing', 'sync.removed', 'sync.notWritten.codes'];
const LINKS = ['send', 'open', 'live', 'app', 'setup', 'chat', 'task', 'conflict'];
const ACCEPTS = { mode: 'research', sync: { auto: 'write' }, sources: true, verified: true, media: null };
const LONG = 'Kunigunde Pomněnková-Kapradinová';

interface Item { id: string; name: string; backed?: true }
const people = (n: number, long = false): Item[] => ([
    { id: 'P0101', name: long ? LONG : 'Vratislav Pomněnkový', backed: true },
    { id: 'P0102', name: 'Ludmila Kapradinová' }, { id: 'P0103', name: 'Anežka Bezinková' },
    ...Array.from({ length: Math.max(0, n - 3) }, (_, i) => ({ id: `P02${String(i).padStart(3, '0')}`, name: `Zikmund ${i + 1}` })),
] as Item[]).slice(0, n);
const ofAll = (count: number): number => (count > 435 ? 4321 : 435);
const waitingItem = (count: number, list: Item[], id = ID) => ({ id, order: 0, kind: 'missing', section: 'decide', phase: 'todo', actions: ['answer'], at: '2026-12-24T09:10:00.000Z', on: '',
    input: id.slice(4), day: '2026-12-24', count, of: ofAll(count), samples: list.slice(0, 3).map(({ id: p, name }) => ({ id: p, name })),
    group: { key: 'app', name: 'Strom', kind: 'other' }, what: `V souboru chybí ${count} z 435 osob` });
const personQuestion = (p: Item, n: number) => ({ id: `X0${200 + n}`, order: n, kind: 'conflict', section: 'decide', phase: 'todo', at: '2026-12-24T09:10:00.000Z',
    group: { key: 'app', name: 'Strom', kind: 'other' }, what: p.name, person: p.id, take: true, fact: 'PERSON', gone: 'person', name: p.name, sides: { user: '', research: p.name } });

interface Bridge { count: number; gets: number; posts: Record<string, unknown>[]; list: Item[]; reply: { status: number; body: unknown } | 'lost' | null }

async function setup(page: Page, o: { n?: number; count?: number; long?: boolean; width?: number; lang?: string; features?: string[]; waiting?: boolean } = {}): Promise<{ fb: FakeBridge; mis: Bridge }> {
    const width = o.width ?? 1440;
    await page.clock.setFixedTime(NOW);
    await page.setViewportSize({ width, height: width > 640 ? 900 : 844 });
    await openResearch(page);
    const list = people(o.n ?? 3, o.long);
    const mis: Bridge = { count: o.count ?? list.length, gets: 0, posts: [], list, reply: null };
    const fb = await fakeBridge(page, { accepts: ACCEPTS, links: LINKS, features: o.features ?? FEATURES, treeGed: researchGed(), waiting: o.waiting === false ? [] : [waitingItem(mis.count, list)] });
    await page.route(/\/waiting\/W-N[^?]*(\?|$)/, async (route: Route) => {
        const json = (status: number, body: unknown) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const req = route.request();
        if (req.method() !== 'GET' && req.method() !== 'POST') return route.fallback();
        expect(req.url().startsWith(BRIDGE)).toBe(true);
        if (req.method() === 'GET') { mis.gets++; return json(200, { input: 'I0123', day: '2026-12-24', count: mis.count, of: ofAll(mis.count), items: mis.list, ...(mis.count > mis.list.length ? { more: mis.count - mis.list.length } : {}) }); }
        const body = JSON.parse(req.postData() ?? '{}') as { do: string };
        mis.posts.push(body);
        if (mis.reply) { const r = mis.reply; mis.reply = null; return r === 'lost' ? route.abort() : json(r.status, r.body); }
        const at = { head: fb.head, parent: fb.head };
        if (body.do === 'undo') { fb.waiting = [waitingItem(mis.count, mis.list)]; return json(200, { ok: true, ...at }); }
        fb.waiting = body.do === 'each' ? mis.list.map(personQuestion) : [];
        return json(200, body.do === 'each' ? { ok: true, asked: mis.count, ...at } : { ok: true, kept: mis.count, undo: 'I0124', ...at });
    });
    await poll(page);
    if (o.lang) await page.evaluate((l) => window.Strom.UI.setLanguage(l as never), o.lang);
    if (o.waiting === false) return { fb, mis };
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(page.locator('#research-overview')).toBeVisible();
    return { fb, mis };
}

const item = (page: Page) => page.locator(`#research-overview #ov-sec-waiting .research-overview__waiting-item[data-id^="W-N-"]`);
async function open(page: Page) {
    await item(page).locator('.research-overview__waiting-row').click();
    await expect(item(page)).toHaveClass(/is-open/);
    await expect(item(page).locator('.research-overview__deleted-list li').first()).toBeVisible();
    return item(page);
}
/**
 * The overview drawn for the last time before measuring (it draws again from timers a moment after a poll, as in
 * overview-waiting-books.spec.ts): the timers due run at once, then nothing may draw it again for 300 ms.
 */
async function overviewStill(page: Page): Promise<void> {
    await page.clock.fastForward(2000);
    const draws = () => page.evaluate(() => {
        const w = window as unknown as { __ovDraws?: number };
        if (w.__ovDraws === undefined) {
            w.__ovDraws = 0;
            new MutationObserver(ms => { if (ms.some(m => (m.target as HTMLElement).id === 'research-overview')) w.__ovDraws!++; })
                .observe(document.body, { childList: true, subtree: true });
        }
        return w.__ovDraws;
    });
    let seen = await draws();
    let since = Date.now();
    await expect.poll(async () => {
        const now = await draws();
        if (now !== seen) { seen = now; since = Date.now(); }
        return Date.now() - since;
    }, { intervals: [100], timeout: 10_000 }).toBeGreaterThanOrEqual(300);
}

const toast = (page: Page) => page.locator('.toast[data-kind="missing-ask"]');

test('one question with who is missing and what each decision does; no mark, nothing removes all; Keep all, Undo brings it back', async ({ page }) => {
    const { fb, mis } = await setup(page, { count: 153 });
    await expect(item(page).locator('.research-overview__waiting-row')).toContainText('Missing from the file sent: 153 of 435 people');
    await expect(item(page).locator('.research-overview__waiting-row')).toContainText('Vratislav Pomněnkový, Ludmila Kapradinová, Anežka Bezinková…');
    expect(mis.gets).toBe(0);
    const it = await open(page);
    expect(mis.gets).toBe(1);
    await expect(it.locator('.research-overview__deleted-list li')).toHaveText([/Vratislav Pomněnkový.*a record gives them/, /Ludmila Kapradinová/, /Anežka Bezinková/]);
    await expect(it.locator('.research-overview__missing-unseen')).toHaveText('150 more people are not listed here; the decision covers them too.');
    await expect(it.locator('.research-overview__import-actions button')).toHaveText(['Keep all', 'Go through one by one']);
    await expect(it.locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
    await it.locator('[data-action="missing-keep"]').click();
    await expect(item(page)).toHaveCount(0);
    await expect(toast(page)).toContainText('Kept in the research: 153. The question does not come again.');
    expect(fb.head).toBe(HEAD);
    await toast(page).getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => mis.posts).toEqual([{ do: 'keep' }, { do: 'undo' }]);
    await poll(page);
    await expect(item(page)).toHaveCount(1);
});

test('Go through one by one: a question for each; Undo after one of them is decided says it is too late', async ({ page }) => {
    const { mis } = await setup(page);
    const it = await open(page);
    await it.locator('[data-action="missing-each"]').click();
    await expect(toast(page)).toContainText('Questions to decide one by one: 3.');
    await poll(page);
    await expect(item(page)).toHaveCount(0);
    await expect(page.locator('#ov-sec-waiting .research-overview__waiting-item[data-id^="X0"]')).toHaveCount(3);
    mis.reply = { status: 409, body: { error: 'missing.decided', code: 'missing.decided' } };
    await toast(page).getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('.toast').filter({ hasText: 'Some of the questions are decided already, so this cannot be undone.' })).toHaveCount(1);
    expect(mis.posts).toEqual([{ do: 'each' }, { do: 'undo' }]);
});

test('a refusal and a lost connection stand under the buttons, the item stays; tried again it is written', async ({ page }) => {
    const { mis } = await setup(page);
    const it = await open(page);
    mis.reply = { status: 507, body: { error: 'disk.full', code: 'disk.full', text: 'The disk is full.' } };
    await it.locator('[data-action="missing-keep"]').click();
    await expect(it.locator('[role="alert"], [role="status"]').filter({ hasText: /\S/ })).toHaveCount(1);
    await expect(it.locator('[data-action="missing-keep"]')).not.toHaveAttribute('aria-disabled', 'true');
    mis.reply = 'lost';
    await it.locator('[data-action="missing-keep"]').click();
    await expect.poll(() => mis.posts.length).toBe(2);
    await expect(it.getByRole('button', { name: 'Try again' })).toBeVisible();
    await it.getByRole('button', { name: 'Try again' }).click();
    await expect(item(page)).toHaveCount(0);
    expect(mis.posts).toHaveLength(3);
});

test('decided elsewhere: the item goes and says so; the next file sent asks anew', async ({ page }) => {
    const { fb, mis } = await setup(page);
    const it = await open(page);
    mis.reply = { status: 404, body: { error: 'waiting.none', code: 'waiting.none' } };
    fb.waiting = [];
    await it.locator('[data-action="missing-keep"]').click();
    await expect(item(page)).toHaveCount(0);
    await expect(toast(page)).toContainText('It was decided elsewhere or no longer waits.');
    fb.waiting = [waitingItem(40, mis.list, 'W-N-I0130')];
    await poll(page);
    await expect(item(page).locator('.research-overview__waiting-row')).toContainText('40 of 435');
});

test('a long list: 50 rows first, Show all gives the rest', async ({ page }) => {
    await setup(page, { n: 73 });
    const it = await open(page);
    await expect(it.locator('.research-overview__deleted-list li')).toHaveCount(50);
    await it.getByRole('button', { name: 'Show all 73' }).click();
    await expect(it.locator('.research-overview__deleted-list li')).toHaveCount(73);
    await expect(it.locator('.research-overview__missing-unseen')).toHaveCount(0);
});

for (const on of [true, false]) {
    test(on ? 'a send that left the question: written without it, one decision waits' : 'the same answer of an older research: nothing said of it', async ({ page }) => {
        const { fb } = await setup(page, { waiting: false, features: on ? FEATURES : FEATURES.filter(f => f !== 'waiting.missing') });
        fb.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 3, applied: 3, input: 'I0123', conflicts: [], missing: { id: ID, count: 153, of: 435 } } };
        fb.onWrite = () => ({ head: 'd1d1d1d1d1d1', ged: researchGed('d1d1d1d1d1d1') });
        await editJan(page, 'Kolín');
        // The undo pill stands 3 s by Date.now, which the fixed clock holds still: closed, so that the send's message has its turn.
        await expect(page.locator('.undo-toast')).toHaveCount(1);
        await page.evaluate(() => window.Strom.UI.dismissUndoToast());
        const sending = page.evaluate(() => window.Strom.UI.researchSendNow());
        sending.catch(() => undefined);
        const go = page.locator('#confirmation-modal .modal-actions button.primary, #confirmation-modal button.primary').first();
        await Promise.race([sending, go.click().catch(() => undefined)]);
        await expect.poll(() => fb.posts.length).toBe(1);
        const said = page.locator('.toast, .research-sync-note').filter({ hasText: 'Waiting for a decision: 1' });
        if (on) {
            await expect(said.first()).toBeVisible();
            expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.sent?.conflicts ?? 0)).toBe(0);
        } else {
            await expect(page.locator('.toast').filter({ hasText: /Written/ }).first()).toBeVisible();
            await expect(said).toHaveCount(0);
        }
    });
}

test('without waiting.missing: no item, nothing asked', async ({ page }) => {
    const { mis } = await setup(page, { features: ['waiting.groups'] });
    await expect(item(page)).toHaveCount(0);
    expect(mis.gets).toBe(0);
});

for (const width of [1440, 1024, 390]) {
    test(`German at ${width}, light and dark, long names: nothing spills`, async ({ page }) => {
        await setup(page, { width, long: true, lang: 'de', n: 6, count: 1234 });
        const it = await open(page);
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            await overviewStill(page);
            await it.scrollIntoViewIfNeeded();
            expect(await it.evaluate((o) => [o, ...o.querySelectorAll<HTMLElement>('*')]
                .filter(n => n.scrollWidth > n.clientWidth + 1 && n.clientWidth > 0 && !['hidden', 'clip'].includes(getComputedStyle(n).overflowX))
                .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`))).toEqual([]);
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
            if (width === 390) {
                expect(await it.locator('.research-overview__import-actions button').evaluateAll(els => els.map(e => e.getBoundingClientRect().height).filter(h => h < 44))).toEqual([]);
            }
            if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/chybi-v-souboru-de-${width}-${scheme}.png` });
        }
    });
}
