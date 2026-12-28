import { test, expect, Page, Route } from '@playwright/test';
import { BRIDGE, HEAD, fakeBridge, moveHead, openResearch, poll, researchGed, type FakeBridge } from './research-bridge.js';

/**
 * "Deleted in the app, still in the research: N" in Awaiting action (1222,
 * `waiting.deleted`): one item with its list, nothing picked beforehand; what
 * is not picked stays for good, said before the choice; "Retract selected"
 * sends the picked keys and loads the research's version, "Keep all" sends no
 * key, Undo in the toast brings the item back; decided elsewhere (404) says
 * so; changes nothing tells any more are counted under the list (`more`);
 * without the feature nothing. German at 1440/1024/390, light and dark,
 * long names: nothing spills. A fake bridge, a fixed clock, invented people.
 */

test.use({ timezoneId: 'Europe/Prague' });

const NOW = new Date('2026-12-22T10:30:00Z');
const FEATURES = ['waiting.groups', 'waiting.deleted'];
const LINKS = ['send', 'open', 'live', 'app', 'setup', 'chat', 'task'];
const ACCEPTS = { mode: 'research', sync: { auto: 'write' }, sources: true, verified: true, media: null };
const LONG = 'Kunigunde Pomněnková-Kapradinová';
const key = (n: number): string => `d${n.toString(16).padStart(10, '0')}`;

interface Item { key: string; what: string; person?: string; name: string; text: string; sentAt: string; backed?: true }
const items = (n: number, long = false): Item[] => ([
    { key: key(1), what: 'fact', person: 'P0101', name: long ? LONG : 'Vratislav Pomněnkový', text: long ? 'Beruf: Webermeister in Oberhinterwald, erwähnt 1865–1871' : 'occupation: weaver', sentAt: '2026-12-01T10:00:00.000Z', backed: true },
    { key: key(2), what: 'person', person: 'P0102', name: 'Ludmila Kapradinová', text: 'Ludmila Kapradinová', sentAt: '2026-12-02T10:00:00.000Z' },
    { key: key(3), what: 'something-new', name: 'Anežka Bezinková', text: 'godmother', sentAt: '' },
    ...Array.from({ length: Math.max(0, n - 3) }, (_, i) => ({ key: key(i + 10), what: 'note', name: `Zikmund ${i + 1}`, text: 'note', sentAt: '2026-12-03T10:00:00.000Z' })),
] as Item[]).slice(0, n);
const waitingItem = (count: number) => ({ id: 'W-D', order: 0, kind: 'deleted', section: 'decide', phase: 'todo', actions: ['answer'], at: '2026-12-01T10:00:00.000Z', count,
    group: { key: 'app', name: 'Strom', kind: 'other' }, what: 'Smazáno v aplikaci, ve výzkumu zůstává' });

interface Bridge { more?: number; gets: number; posts: Record<string, unknown>[]; list: Item[]; reply: { status: number; body: unknown } | null }

async function setup(page: Page, o: { n?: number; more?: number; long?: boolean; width?: number; lang?: string; features?: string[]; list?: Item[] } = {}): Promise<{ fb: FakeBridge; del: Bridge }> {
    const width = o.width ?? 1440;
    await page.clock.setFixedTime(NOW);
    await page.setViewportSize({ width, height: width > 640 ? 900 : 844 });
    await openResearch(page);
    const del: Bridge = { more: o.more, gets: 0, posts: [], list: o.list ?? items(o.n ?? 3, o.long), reply: null };
    const fb = await fakeBridge(page, { accepts: ACCEPTS, links: LINKS, features: o.features ?? FEATURES, treeGed: researchGed(), waiting: [waitingItem(del.list.length)] });
    await page.route(`${BRIDGE}/waiting/W-D**`, async (route: Route) => {
        const json = (status: number, body: unknown) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const req = route.request();
        if (req.method() === 'GET') { del.gets++; return json(200, { count: del.list.length, items: del.list, ...(del.more === undefined ? {} : { more: del.more }) }); }
        if (req.method() !== 'POST') return route.fallback();
        const body = JSON.parse(req.postData() ?? '{}') as { do: string; items?: string[] };
        del.posts.push(body);
        if (del.reply) { const r = del.reply; del.reply = null; return json(r.status, r.body); }
        const parent = fb.head;
        if (body.do === 'undo') {
            fb.waiting = [waitingItem(del.list.length)];
            return json(200, { answer: 'undo', restored: 0, head: parent, parent });
        }
        fb.waiting = [];
        if (body.do === 'keep') return json(200, { answer: 'keep', taken: 0, kept: del.list.length, head: parent, parent });
        const head = moveHead(fb);
        return json(200, { answer: 'take', taken: body.items!.length, kept: del.list.length - body.items!.length, head, parent });
    });
    await poll(page);
    if (o.lang) await page.evaluate((l) => window.Strom.UI.setLanguage(l as never), o.lang);
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(page.locator('#research-overview')).toBeVisible();
    return { fb, del };
}

const item = (page: Page) => page.locator('#research-overview #ov-sec-waiting .research-overview__waiting-item[data-id="W-D"]');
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

const toast = (page: Page) => page.locator('.toast[data-kind="deleted-ask"]');

test('the list with nothing picked and what happens with the rest; the picked goes, the rest stays; no mark', async ({ page }) => {
    const { fb, del } = await setup(page);
    await expect(item(page).locator('.research-overview__waiting-row')).toContainText('Deleted in the app, still in the research: 3');
    expect(del.gets).toBe(0);
    const it = await open(page);
    expect(del.gets).toBe(1);
    await expect(it.locator('.research-overview__deleted-list li')).toHaveText([/Vratislav Pomněnkový.*fact.*occupation: weaver.*a record gives it/, /Ludmila Kapradinová.*person/, /Anežka Bezinková.*other.*godmother/]);
    await expect(it.locator('.research-overview__deleted-list input:checked')).toHaveCount(0);
    await expect(it.locator('.research-overview__deleted-rest')).toHaveText('What is not selected stays in the research, and the research does not ask about it again.');
    await expect(it.locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
    const take = it.locator('[data-action="deleted-take"]');
    await expect(take).toHaveAttribute('aria-disabled', 'true');
    await it.locator('.research-overview__deleted-list input').first().check();
    await expect(take).toHaveText('Retract selected (1)');
    await take.click();
    await expect(item(page)).toHaveCount(0);
    expect(del.posts).toEqual([{ do: 'take', items: [key(1)] }]);
    await expect(toast(page)).toContainText('Retracted in the research: 1. Kept there: 2.');
    await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head)).toBe(fb.head);
    expect(fb.head).not.toBe(HEAD);
});

test('Keep all sends no key; Undo brings the item back', async ({ page }) => {
    const { fb, del } = await setup(page);
    const it = await open(page);
    await it.locator('[data-action="deleted-keep"]').click();
    await expect(item(page)).toHaveCount(0);
    await expect(toast(page)).toContainText('Kept in the research: 3');
    expect(fb.head).toBe(HEAD);
    await toast(page).getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => del.posts).toEqual([{ do: 'keep' }, { do: 'undo' }]);
    await poll(page);
    await expect(item(page)).toHaveCount(1);
});

/** What was added and taken back in the app before the research wrote it (B095): each kind, as the research's bridge says it. */
const LEFT_BEHIND: Item[] = [
    { key: key(1), what: 'fact', person: 'P0101', name: 'Vratislav Pomněnkový', text: 'povolání: pekař, 1850', sentAt: '2026-12-01T10:00:00.000Z' },
    { key: key(2), what: 'name', person: 'P0101', name: 'Vratislav Pomněnkový', text: 'další jméno: Wratislaw Pomnienkowy', sentAt: '2026-12-01T10:00:00.000Z' },
    { key: key(3), what: 'note', person: 'P0101', name: 'Vratislav Pomněnkový', text: 'poznámka: „Vyučil se ve Lhotě.“', sentAt: '2026-12-01T10:00:00.000Z' },
    { key: key(4), what: 'person', person: 'P0102', name: 'Ludmila Kapradinová', text: 'celá osoba, *1801', sentAt: '2026-12-01T10:00:00.000Z' },
    { key: key(5), what: 'child', name: 'Vratislav Pomněnkový', text: 'dítě rodičů: Zikmund Kapradina & Anežka Bezinková', sentAt: '2026-12-01T10:00:00.000Z' },
];

test('added and taken back before the research wrote it: a fact, another name, a note, a person, a child of parents each said, picked and decided together', async ({ page }) => {
    const { del } = await setup(page, { list: LEFT_BEHIND, lang: 'cs' });
    await expect(item(page).locator('.research-overview__waiting-row')).toContainText('Smazáno v aplikaci, ve výzkumu zůstává: 5');
    const it = await open(page);
    await expect(it.locator('.research-overview__deleted-list li')).toHaveText([
        /Vratislav Pomněnkový.*údaj.*povolání: pekař, 1850/, /Vratislav Pomněnkový.*jméno.*další jméno: Wratislaw Pomnienkowy/,
        /Vratislav Pomněnkový.*poznámka.*Vyučil se ve Lhotě/, /Ludmila Kapradinová.*osoba.*celá osoba, \*1801/,
        /Vratislav Pomněnkový.*dítě v rodině.*dítě rodičů: Zikmund Kapradina & Anežka Bezinková/,
    ]);
    // Nothing goes by itself: none is picked, both ways stand there.
    await expect(it.locator('.research-overview__deleted-list input:checked')).toHaveCount(0);
    await expect(it.locator('[data-action="deleted-keep"]')).toHaveText('Ponechat vše');
    for (const box of await it.locator('.research-overview__deleted-list input').all()) await box.check();
    await it.locator('[data-action="deleted-take"]').click();
    await expect(item(page)).toHaveCount(0);
    expect(del.posts).toEqual([{ do: 'take', items: LEFT_BEHIND.map(i => i.key) }]);
});

test('none of the picked waits any more: said, the list read again, the item stays; Keep all decided elsewhere: the item goes', async ({ page }) => {
    const { del } = await setup(page);
    const it = await open(page);
    await it.locator('.research-overview__deleted-list input').first().check();
    del.list = del.list.slice(1);
    del.reply = { status: 404, body: { error: 'waiting.none', code: 'waiting.none' } };
    await it.locator('[data-action="deleted-take"]').click();
    await expect(it).toContainText('None of the selected items waits any more. The list was read again.');
    await expect(it.locator('.research-overview__deleted-list li')).toHaveCount(2);
    await expect(it.locator('.research-overview__deleted-list input:checked')).toHaveCount(0);
    del.reply = { status: 404, body: { error: 'waiting.none', code: 'waiting.none' } };
    await it.locator('[data-action="deleted-keep"]').click();
    await expect(item(page)).toHaveCount(0);
    await expect(toast(page)).toContainText('It was decided elsewhere or no longer waits.');
});

test('a long list: 50 rows first, Select all shows and picks every one', async ({ page }) => {
    const { del } = await setup(page, { n: 73 });
    const it = await open(page);
    await expect(it.locator('.research-overview__deleted-list li')).toHaveCount(50);
    await it.locator('.research-overview__deleted-all input').check();
    await expect(it.locator('.research-overview__deleted-list li')).toHaveCount(73);
    await expect(it.locator('[data-action="deleted-take"]')).toHaveText('Retract selected (73)');
    await it.locator('[data-action="deleted-take"]').click();
    await expect.poll(() => (del.posts[0]?.items as string[] | undefined)?.length).toBe(73);
});

test('60 listed and 12 changes nothing tells any more: Show all gives every row, the count stands under the list', async ({ page }) => {
    await setup(page, { n: 60, more: 12 });
    const it = await open(page);
    const untold = it.locator('.research-overview__deleted-untold');
    await expect(it.locator('.research-overview__deleted-list li')).toHaveCount(50);
    await expect(untold).toHaveText('12 more changes of the same sends were not written, maybe deletions too – what they were is no longer known.');
    await it.getByRole('button', { name: 'Show all 60' }).click();
    await expect(it.locator('.research-overview__deleted-list li')).toHaveCount(60);
    await expect(untold).toHaveCount(1);
});

for (const more of [undefined, 0]) {
    test(`nothing untold (more: ${more}): no sentence under the list`, async ({ page }) => {
        await setup(page, { more });
        const it = await open(page);
        await expect(it.locator('.research-overview__deleted-untold')).toHaveCount(0);
    });
}

test('without waiting.deleted: no item, nothing asked', async ({ page }) => {
    const { del } = await setup(page, { features: ['waiting.groups'] });
    await expect(item(page)).toHaveCount(0);
    expect(del.gets).toBe(0);
});

for (const width of [1440, 1024, 390]) {
    test(`German at ${width}, light and dark, long names: nothing spills`, async ({ page }) => {
        await setup(page, { width, long: true, lang: 'de', n: 6, more: 1234 });
        const it = await open(page);
        await expect(it.locator('.research-overview__deleted-untold')).toBeVisible();
        await it.locator('.research-overview__deleted-list input').first().check();
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            await overviewStill(page);
            await it.scrollIntoViewIfNeeded();
            expect(await it.evaluate((o) => [o, ...o.querySelectorAll<HTMLElement>('*')]
                .filter(n => n.scrollWidth > n.clientWidth + 1 && n.clientWidth > 0 && !['hidden', 'clip'].includes(getComputedStyle(n).overflowX))
                .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`))).toEqual([]);
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
            if (width === 390) {
                expect(await it.locator('.research-overview__import-actions button, .research-overview__deleted-item')
                    .evaluateAll(els => els.map(e => e.getBoundingClientRect().height).filter(h => h < 44))).toEqual([]);
            }
            if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/smazano-de-${width}-${scheme}.png` });
        }
    });
}
