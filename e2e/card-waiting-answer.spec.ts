import { test, expect, Page, Browser } from '@playwright/test';
import { openApp, card } from './helpers.js';
import { fakeBridge, openResearch, poll, researchGed, UUID as R_UUID } from './research-bridge.js';

/**
 * The card's ! ("Awaiting action … Click: answer") and the person menu's
 * "Answer · N waiting" do what they say (1109, 1208): one item answered in the
 * app opens its answer; one answered only in the research's terminal is shown
 * first — the panel lit at it, or while following the overview at it with its
 * whole text — and the terminal opens only by its row's button with the
 * terminal mark; two or more open at the person's items, lit (while following
 * narrowed by "Person: … ✕"); an item nothing answers here gets its row lit
 * with the line why — never nothing. By mouse and by touch, without following
 * and while following. Invented data only.
 */

const UUID = '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77';
const BRIDGE = 'http://127.0.0.1:5993/0123456789abcdef0123456789abcdef';
const cors = { 'access-control-allow-origin': '*' };
const LINKS = ['send', 'app', 'open', 'task', 'live', 'story', 'conflict'];

const GED = [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 27 SEP 2026', `1 _STROM_TREE ${UUID}`, '1 _STROM_HEAD 3f2a9c1e5b7d',
    '1 CHAR UTF-8', '1 NOTE Fíškovi',
    '0 @P0001@ INDI', '1 NAME Josef /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 1840', '1 REFN P0001', '1 FAMS @F0001@',
    '0 @P0002@ INDI', '1 NAME Anna /Svobodová/', '1 SEX F', '1 REFN P0002', '1 FAMS @F0001@',
    '0 @P0012@ INDI', '1 NAME Jan /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 1865', '1 REFN P0012', '1 FAMC @F0001@',
    '0 @P0013@ INDI', '1 NAME Eva /Fíšková/', '1 SEX F', '1 BIRT', '2 DATE 1868', '1 REFN P0013', '1 FAMC @F0001@',
    '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0012@', '1 CHIL @P0013@',
    '0 TRLR',
].join('\n');

/**
 * Six of Josef's first (so the panel's five rows are full of them), then one
 * of Eva's and two of Jan's.
 */
const WAITING = [
    ...Array.from({ length: 6 }, (_, i) => ({ id: `T000${i + 1}`, what: `Josefův úkol ${i + 1}`, person: 'P0001' })),
    { id: 'T0007', what: 'Uložte snímek oddací matriky', person: 'P0013', on: 'Oddací list z domácích dokladů' },
    { id: 'T0008', what: 'Potvrďte otce Jana', person: 'P0012' },
    { id: 'T0009', what: 'Opište zápis o křtu Jana', person: 'P0012' },
];

/** 1209: Josef one letter, Jan five items in two places, Eva one (a research with `waiting.groups`). */
const ITEMS_1209 = [
    { id: 'T0001', what: 'Napsat matrice o křest Josefa', kind: 'letter', section: 'letter', group: { key: 'to:MěÚ Vzorov', name: 'MěÚ Vzorov', kind: 'office' }, to: 'MěÚ Vzorov', person: 'P0001', actions: ['answer', 'file', 'note', 'sent', 'chat'], order: 0 },
    ...Array.from({ length: 5 }, (_, i) => ({ id: `T001${i}`, what: `Janův úkol ${i + 1}`, kind: i % 2 ? 'family' : 'letter', section: i % 2 ? 'family' : 'letter',
        group: i % 2 ? { key: 'family', name: 'Rodina', kind: 'family' } : { key: 'to:MěÚ Vzorov', name: 'MěÚ Vzorov', kind: 'office' }, person: 'P0012', actions: ['answer', 'file'], order: 1 + i })),
    { id: 'T0020', what: 'Evin úkol', kind: 'other', section: 'other', person: 'P0013', actions: ['answer'], order: 6 },
];

async function dropFile(page: Page, content: string): Promise<void> {
    const dataTransfer = await page.evaluateHandle((content) => {
        const dt = new DataTransfer();
        dt.items.add(new File([content], 'tree-strom.ged', { type: 'text/plain' }));
        return dt;
    }, content);
    for (const type of ['dragenter', 'dragover', 'drop']) await page.dispatchEvent('#tree-container', type, { dataTransfer });
}

/** Links the research takes are caught, not handed to the system. */
async function catchLinks(page: Page): Promise<void> {
    await page.evaluate(() => {
        const launched: string[] = [];
        (window as unknown as { __launched: string[] }).__launched = launched;
        window.Strom.UI.handOverResearchLink = (url: string) => { launched.push(url); };
    });
}

const launched = (page: Page) => page.evaluate(() => (window as unknown as { __launched: string[] }).__launched);

/** The research tree, not followed; the research last said what waits (and, with `links`, that it takes its links here). */
async function idle(page: Page, links: string[] | null): Promise<void> {
    await page.addInitScript(({ uuid, waiting, links }) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem(`strom-research-waiting:${uuid}`, JSON.stringify({ items: waiting, at: new Date(Date.now() - 3600_000).toISOString() }));
        if (links) localStorage.setItem('strom-research-links', JSON.stringify({ actions: links, at: new Date().toISOString() }));
    }, { uuid: UUID, waiting: WAITING, links });
    await openApp(page);
    await dropFile(page, GED);
    await expect(card(page, 'Eva')).toBeVisible();
    await catchLinks(page);
}

const panel = (page: Page) => page.locator('#live-panel');
const lit = (page: Page) => panel(page).locator('.live-waiting-row.is-person-focus');

/** Jan's two items: first in the panel, lit, in view; nothing launched. */
async function expectJanLit(page: Page): Promise<void> {
    await expect(panel(page)).toBeVisible();
    await expect(lit(page)).toHaveCount(2);
    const rows = panel(page).locator('.live-waiting-row');
    await expect(rows.nth(0)).toHaveAttribute('data-waiting-id', 'T0008');
    await expect(rows.nth(1)).toHaveAttribute('data-waiting-id', 'T0009');
    await expect(lit(page).first()).toBeInViewport();
}

test.describe('the card\'s ! answers (1109)', () => {
    test('mouse, not following: one item answered in the terminal is shown first, its row opens the terminal; two light the person\'s rows', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await idle(page, LINKS);
        await expect(panel(page)).toHaveCount(0);

        // Eva: one task the research answers in its terminal — the panel at it, lit, in view; nothing launched (1208).
        await card(page, 'Eva').locator('.card-signal').click();
        await expect(panel(page)).toBeVisible();
        await expect(lit(page)).toHaveCount(1);
        await expect(lit(page)).toHaveAttribute('data-waiting-id', 'T0007');
        await expect(lit(page)).toContainText('Uložte snímek oddací matriky');
        await expect(lit(page)).toBeInViewport();
        await expect(page.locator('.context-menu')).toHaveCount(0);
        expect(await launched(page)).toEqual([]);

        // The terminal only by the row's own Answer, which carries the terminal mark.
        const answer = lit(page).locator('.live-waiting-answer');
        await expect(answer.locator('.research-open-mark')).toHaveCount(1);
        await answer.click();
        await expect.poll(() => launched(page)).toEqual([expect.stringMatching(/:\/\/task\?tree=.*task=T0007/)]);

        // Jan: two — the panel at them, first and lit, even though Josef's five came before.
        await card(page, 'Jan').locator('.card-signal').click();
        await expectJanLit(page);
        expect(await launched(page)).toHaveLength(1);

        // With the panel open, Eva's ! lights her row again, never the terminal.
        await card(page, 'Eva').locator('.card-signal').click();
        await expect(lit(page)).toHaveCount(1);
        await expect(lit(page)).toHaveAttribute('data-waiting-id', 'T0007');
        expect(await launched(page)).toHaveLength(1);

        // The research menu's "Waiting for you" (everyone): the research's own order again, nothing lit.
        await page.evaluate(() => window.Strom.UI.showResearchWaiting());
        await expect(lit(page)).toHaveCount(0);
        await expect(panel(page).locator('.live-waiting-row').first()).toHaveAttribute('data-waiting-id', 'T0001');
    });

    test('mouse: the person menu\'s "Answer · N waiting" does the same as the !', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await idle(page, LINKS);
        await card(page, 'Jan').locator('.name').click();
        const item = page.locator('.context-menu [data-action="signal-waiting"]');
        await expect(item).toHaveText(/Answer · 2 waiting/);
        await item.click();
        await expectJanLit(page);

        await card(page, 'Eva').locator('.name').click();
        await expect(item).toHaveText(/Answer · 1 waiting/);
        await item.click();
        await expect(lit(page)).toHaveCount(1);
        await expect(lit(page)).toHaveAttribute('data-waiting-id', 'T0007');
        expect(await launched(page)).toEqual([]);
    });

    test('mouse, the research not taking its links here: the item\'s row lit with why it cannot be answered here, never nothing', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await idle(page, null);
        await card(page, 'Eva').locator('.card-signal').click();
        await expect(panel(page)).toBeVisible();
        await expect(lit(page)).toHaveCount(1);
        await expect(lit(page)).toHaveAttribute('data-waiting-id', 'T0007');
        await expect(lit(page).locator('.live-waiting-why')).toHaveText(/Not answerable here/);
        await expect(lit(page)).toBeInViewport();
        expect(await launched(page)).toEqual([]);
    });

    async function touchPage(browser: Browser): Promise<Page> {
        const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: false, locale: 'en-US' });
        return context.newPage();
    }

    async function tapBadge(page: Page, name: string): Promise<void> {
        const b = (await card(page, name).locator('.card-signal').boundingBox())!;
        await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
        const act = page.locator('#status-tip .st-mark-action');
        await expect(act).toHaveCount(1);
        await act.tap();
    }

    test('touch: the bubble\'s button leads to the person\'s items, lit; one nothing answers on a touch screen says why', async ({ browser }) => {
        const page = await touchPage(browser);
        await idle(page, LINKS);
        await tapBadge(page, 'Eva');
        await expect(panel(page)).toBeVisible();
        await expect(lit(page)).toHaveCount(1);
        await expect(lit(page).locator('.live-waiting-why')).toBeVisible();
        await tapBadge(page, 'Jan');
        await expectJanLit(page);
        await page.context().close();
    });

    /** Following the research: its bridge says what waits and takes the links. */
    async function follow(page: Page, size = { width: 1440, height: 900 }, waiting: Record<string, unknown>[] = WAITING, features?: string[]): Promise<void> {
        await page.setViewportSize(size);
        await page.addInitScript((links) => {
            if (sessionStorage.getItem('seeded')) return;
            sessionStorage.setItem('seeded', '1');
            localStorage.setItem('strom-research-links', JSON.stringify({ actions: links, at: new Date().toISOString() }));
        }, LINKS);
        const status = () => ({
            tree: { id: UUID, name: 'Fíškovi' }, head: 'h1', persons: 4,
            working: [{ who: 'agent-matriky', since: new Date().toISOString(), task: 'T0101 Matriky', person: 'P0001' }],
            waiting, queue: [], links: LINKS, ...(features ? { features } : {}),
        });
        await page.route(`${BRIDGE}/**`, async (route) => {
            const path = new URL(route.request().url()).pathname;
            if (path.endsWith('/status')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(status()) });
            if (path.endsWith('/tree.ged')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/plain; charset=utf-8' }, body: GED });
            if (path.endsWith('/events')) {
                return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: `event: hello\ndata: ${JSON.stringify(status())}\n\n` });
            }
            return route.fulfill({ status: 404, headers: cors, body: '' });
        });
        await page.goto(`/strom.html?live=${encodeURIComponent(BRIDGE)}`);
        await expect(panel(page)).toBeAttached();
        await expect(card(page, 'Eva').locator('.card-signal')).toBeVisible();
        await catchLinks(page);
    }

    test('following: one item answered in the terminal opens the overview at it, whole; two narrow it to the person (1208)', async ({ page }) => {
        await follow(page);
        const ov = page.locator('#research-overview');
        await card(page, 'Eva').locator('.card-signal').click();
        await expect(ov).toBeVisible();
        const eva = ov.locator('.research-overview__waiting-item[data-id="T0007"]');
        await expect(eva).toHaveClass(/is-person-focus/);
        await expect(eva).toBeInViewport();
        await expect(eva).toContainText('Uložte snímek oddací matriky');
        await expect(eva.locator('.research-overview__waiting-on')).toHaveText('Oddací list z domácích dokladů');
        expect(await launched(page)).toEqual([]);
        // The terminal only by the item's own button with the terminal mark.
        const toTerminal = eva.locator('button:has(.research-open-mark)');
        await expect(toTerminal.first()).toBeVisible();
        await toTerminal.first().click();
        await expect.poll(() => launched(page)).toEqual([expect.stringMatching(/task=T0007/)]);

        // Jan: two — "Person: Jan Fíšek ✕" over his two items, both lit; nothing launched.
        await card(page, 'Jan').locator('.card-signal').click();
        await expect(ov.locator('.research-overview__scope-chip')).toHaveText('Person: Jan Fíšek✕');
        const rows = ov.locator('.research-overview__waiting-item');
        await expect(rows).toHaveCount(2);
        await expect(ov.locator('.research-overview__waiting-item.is-person-focus')).toHaveCount(2);
        await expect(rows.first()).toBeInViewport();
        expect(await launched(page)).toHaveLength(1);

        // The scope's ✕: everything again.
        await ov.locator('.research-overview__scope-chip').click();
        await expect(rows).toHaveCount(WAITING.length);
    });

    test('everyone a task is about (spec 150 K2.2, K2.3): the ! and Answer · N count persons once; the person page leads to their items', async ({ page }) => {
        await follow(page, undefined, [
            { id: 'T0021', what: 'Potvrďte otce Jana', person: 'P0012', persons: ['P0012'] },
            { id: 'T0022', what: 'Sourozenci Jan a Eva v jednom zápisu', persons: ['P0013', 'P0012'] },
            { id: 'T0023', what: 'Josefův úkol', person: 'P0001' },
        ]);
        // Eva only in persons: her ! all the same.
        await expect(card(page, 'Eva').locator('.card-signal')).toBeVisible();
        await card(page, 'Jan').locator('.name').click();
        await expect(page.locator('.context-menu [data-action="signal-waiting"]')).toHaveText(/Answer · 2 waiting/);
        await page.locator('.context-menu .context-menu-header--page').click();
        const pp = page.locator('#person-page-modal');
        await expect(pp).toBeVisible();
        const row = pp.locator('[data-pp-action="research:waiting"]');
        await expect(row).toHaveText('Awaiting action · 2 ›');
        // The research's part folded at first.
        await pp.locator('#pp-sec-research .pp-fold-h').first().click();
        await row.click();
        await expect(pp).toBeHidden();
        const ov = page.locator('#research-overview');
        await expect(ov).toBeVisible();
        const chip = ov.locator('.research-overview__scope-chip');
        await expect(chip).toHaveText('Person: Jan Fíšek✕');
        await expect(chip).toBeInViewport();
        await expect(ov.locator('.research-overview__waiting-item')).toHaveCount(2);
        await chip.click();
        await expect(ov.locator('.research-overview__waiting-item')).toHaveCount(3);
        expect(await launched(page)).toEqual([]);
    });

    test('following a research with places (1209): more items narrowed, their places unfolded and lit', async ({ page }) => {
        await follow(page, undefined, ITEMS_1209, ['waiting.groups']);
        await card(page, 'Jan').locator('.card-signal').click();
        await expect(page.locator('#research-overview').locator('.research-overview__scope-chip')).toHaveText('Person: Jan Fíšek✕');
        const rows = page.locator('#research-overview').locator('.research-overview__waiting-item.is-person-focus');
        await expect(rows).toHaveCount(5);
        await expect(rows.first()).toBeInViewport();
    });

    test('following on a phone: the panel is a strip, so the overview opens at the person\'s items, narrowed and lit', async ({ page }) => {
        await follow(page, { width: 390, height: 844 });
        await card(page, 'Jan').locator('.card-signal').click();
        const ov = page.locator('#research-overview');
        await expect(ov).toBeVisible();
        await expect(ov.locator('.research-overview__scope-chip')).toHaveText('Person: Jan Fíšek✕');
        const rows = ov.locator('.research-overview__waiting-item.is-person-focus');
        await expect(rows).toHaveCount(2);
        await expect(rows.first()).toBeInViewport();
        expect(await launched(page)).toEqual([]);
    });
});

/**
 * 1209: the ! did nothing with the overview open and the research not followed (the panel lit out of sight), a
 * person's items narrowed stayed in folded places (`waiting.groups`), and a growing branch's buttons did nothing
 * without following. The ! goes to the overview whenever it can draw the research: while following, while it is
 * open, or while the research's bridge answers (it opens). Every kind of item ends in view or in its answer,
 * never in the terminal and never in nothing. Invented data (the Fíškovi of research-bridge.ts: Josef, Anna, Jan).
 */
test.describe('the card\'s ! with the overview (1209)', () => {
    const office = { key: 'to:MěÚ Vzorov', name: 'MěÚ Vzorov', kind: 'office' };
    const family = { key: 'family', name: 'Rodina', kind: 'family' };
    const R_LINKS = ['send', 'open', 'live', 'app', 'setup', 'chat', 'task'];
    const CAPS = { directionsWrite: true, directionsOrder: true, orderMode: 'weight', directionKinds: ['ancestors', 'descendants', 'question'],
        duplicateDirections: false, offLineBranches: true };
    const DIRECTIONS = [
        { id: 'G0001', name: 'Předci Josefa Fíška', state: 'active', direction: 'ancestors', focus: 'P0001', order: 1, tasks: 3, waiting: 0, working: false, since: '2026-11-01T08:00:00Z' },
        { id: 'G0002', name: 'Předci Anny Svobodové', state: 'active', direction: 'ancestors', focus: 'P0002', order: 2, tasks: 1, waiting: 0, working: false, since: '2026-11-02T08:00:00Z' },
    ];
    const OFF_LINE = { mode: 'occasional', own: false, share: 10, suggest: true, tasks: 14, queued: 14, ownTasks: 0,
        branches: [{ id: 'B-P0002', person: 'P0002', via: { person: 'P0001', rel: 'spouse' }, nearest: 'G0001', tasks: 14, persons: 6, samples: [], mode: 'occasional', own: false, grows: true }] };
    /** Josef: one letter; Anna: a growing branch; Jan: five letters and questions to the family in two places. */
    const ITEMS = [
        { id: 'T0001', what: 'Napsat matrice o křest Josefa', kind: 'letter', section: 'letter', group: office, to: 'MěÚ Vzorov', person: 'P0001', actions: ['answer', 'file', 'note', 'sent', 'chat'], order: 0 },
        { id: 'W-B-P0002', kind: 'branch', branch: 'B-P0002', person: 'P0002', research: 'G0001', tasks: 14, persons: 6, what: 'Větev Anna roste', on: 'user', order: 1 },
        ...Array.from({ length: 5 }, (_, i) => ({ id: `T001${i}`, what: `Janův úkol ${i + 1}`, kind: i % 2 ? 'family' : 'letter', section: i % 2 ? 'family' : 'letter',
            group: i % 2 ? family : office, person: 'P0003', actions: ['answer', 'file'], order: 2 + i })),
    ];
    const JAN = ITEMS.filter(w => w.person === 'P0003').map(w => w.id);
    /** Josef born in 1840 (no living person: his page shows the research's part). */
    const josefBorn = () => researchGed().replace("1 NAME Josef /Fíšek/", "1 NAME Josef /Fíšek/\n1 BIRT\n2 DATE 1840");

    /** The research tree, not followed, its bridge answering; what waits known on this device as after a reload. */
    async function viewed(page: Page, waiting: Record<string, unknown>[] = ITEMS, features = ['waiting.groups', 'offLine.branches', 'directions.edit', 'directions.order'], ged = researchGed()): Promise<void> {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.addInitScript(({ uuid, waiting }) => {
            if (sessionStorage.getItem('seeded-1209')) return;
            sessionStorage.setItem('seeded-1209', '1');
            localStorage.setItem(`strom-research-waiting:${uuid}`, JSON.stringify({ items: waiting, groups: true, at: new Date().toISOString() }));
        }, { uuid: R_UUID, waiting });
        await openResearch(page, { ged });
        await fakeBridge(page, { links: R_LINKS, waiting, features, statusExtra: { caps: CAPS, researches: DIRECTIONS, offLine: OFF_LINE, working: [], queue: [] } });
        await poll(page);
        await expect(card(page, 'Jan').locator('.card-signal')).toBeVisible();
    }
    const ov = (page: Page) => page.locator('#research-overview');
    const itemOf = (page: Page, id: string) => ov(page).locator(`.research-overview__waiting-item[data-id="${id}"]`);
    const handed = (page: Page) => page.evaluate(() => (window.Strom.UI as unknown as { __links: string[] }).__links);

    /** Jan's five: "Person: Jan Fíšek ✕", each in view of its unfolded place, lit; nothing launched. */
    async function expectJanNarrowed(page: Page): Promise<void> {
        await expect(ov(page).locator('.research-overview__scope-chip')).toHaveText('Person: Jan Fíšek✕');
        await expect(ov(page).locator('.research-overview__waiting-item')).toHaveCount(JAN.length);
        await expect(ov(page).locator('.research-overview__waiting-item.is-person-focus')).toHaveCount(JAN.length);
        await expect(itemOf(page, JAN[0])).toBeInViewport();
        expect(await handed(page)).toEqual([]);
    }

    for (const open of [false, true]) {
        test(`not following, the overview ${open ? 'open' : 'closed'}: one item at it, more narrowed in unfolded places`, async ({ page }) => {
            await viewed(page);
            const ensure = async () => {
                if (open) await page.evaluate(() => window.Strom.UI.openResearchOverview());
                else await page.evaluate(() => window.Strom.UI.closeResearchOverview());
                await expect(ov(page)).toHaveCount(open ? 1 : 0);
            };
            await ensure();
            await card(page, 'Jan').locator('.card-signal').click();
            await expectJanNarrowed(page);
            // ✕ of the chip: the whole list again, on the research viewed without following (1210 N4).
            await ov(page).locator('.research-overview__scope-chip').click();
            await expect(ov(page).locator('.research-overview__scope-chip')).toHaveCount(0);
            // Anna's growing branch (not Jan's) is back.
            await expect(itemOf(page, 'W-B-P0002')).toBeVisible();
            // Josef's one letter (answered in the terminal): at it, its detail open, in view; the terminal not opened.
            await ensure();
            await card(page, 'Josef').locator('.card-signal').click();
            await expect(itemOf(page, 'T0001')).toHaveClass(/is-person-focus/);
            await expect(itemOf(page, 'T0001')).toBeInViewport();
            await expect(itemOf(page, 'T0001').locator('button:has(.research-open-mark)').first()).toBeVisible();
            expect(await handed(page)).toEqual([]);
        });
    }

    test('not following, the bridge answering: the person page offers "Awaiting action · N ›", which opens the overview narrowed (1211)', async ({ page }) => {
        await viewed(page, ITEMS, undefined, josefBorn());
        await card(page, 'Josef').locator('.name').click();
        await page.locator('.context-menu .context-menu-header--page').click();
        const pp = page.locator('#person-page-modal');
        await expect(pp).toBeVisible();
        const row = pp.locator('[data-pp-action="research:waiting"]');
        await expect(row).toHaveText('Awaiting action · 1 ›');
        await pp.locator('#pp-sec-research .pp-fold-h').first().click();
        await row.click();
        await expect(pp).toBeHidden();
        await expect(ov(page).locator('.research-overview__scope-chip')).toHaveText('Person: Josef Fíšek✕');
        await expect(ov(page).locator('.research-overview__waiting-item')).toHaveCount(1);
        await expect(itemOf(page, 'T0001')).toBeInViewport();
        expect(await handed(page)).toEqual([]);
    });

    test('not following, the bridge never answered here: the person page offers no "Awaiting action · N ›" (1211)', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.addInitScript(({ uuid, waiting }) => {
            localStorage.setItem(`strom-research-waiting:${uuid}`, JSON.stringify({ items: waiting, groups: true, at: new Date().toISOString() }));
        }, { uuid: R_UUID, waiting: ITEMS });
        await page.route(/127\.0\.0\.1/, r => r.abort());
        await openResearch(page, { ged: josefBorn() });
        await card(page, 'Josef').locator('.name').click();
        await page.locator('.context-menu .context-menu-header--page').click();
        const pp = page.locator('#person-page-modal');
        await expect(pp).toBeVisible();
        await expect(pp.locator('#pp-sec-research')).toBeVisible();
        await expect(pp.locator('[data-pp-action="research:waiting"]')).toHaveCount(0);
    });

    test('not following: a growing branch at its buttons, which answer through the bridge', async ({ page }) => {
        await viewed(page);
        const posts: string[] = [];
        await page.route(/\/waiting\/W-B-P0002(\?|$)/, (r) => {
            posts.push(r.request().postData() ?? '');
            return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ answer: 'keep' }) });
        });
        await card(page, 'Anna').locator('.card-signal').click();
        const branch = itemOf(page, 'W-B-P0002');
        await expect(branch).toBeInViewport();
        await expect(branch.locator('[data-do="line"]')).toHaveText('Add to the direction Předci Josefa Fíška');
        await expect(branch.locator('.research-open-mark')).toHaveCount(0);
        await branch.locator('[data-do="keep"]').click();
        await expect.poll(() => posts).toEqual([JSON.stringify({ do: 'keep' })]);
        await expect(branch).toHaveCount(0);
        expect(await handed(page)).toEqual([]);
    });

    /**
     * 1209 N1: Jan's five, and two more naming him only among everyone the task is about (`persons`): one of
     * Anna's with Jan in it, one with no `person` at all.
     */
    const WITH_PERSONS = [
        ...ITEMS,
        { id: 'T0030', what: 'Matka Anna a syn Jan v jednom zápisu', kind: 'family', section: 'family', group: family, person: 'P0002', persons: ['P0002', 'P0003'], actions: ['answer', 'file'], order: 7 },
        { id: 'T0031', what: 'Kmotři při křtu', kind: 'letter', section: 'letter', group: office, persons: ['P0003'], actions: ['answer', 'file'], order: 8 },
    ];
    const JAN_ALL = [...JAN, 'T0030', 'T0031'];
    for (const following of [false, true]) {
        test(`everyone a task is about${following ? ', following' : ', not following'}: the ! narrows to all the person's items and lights every one (1209 N1)`, async ({ page }) => {
            await viewed(page, WITH_PERSONS);
            if (following) {
                await page.evaluate(() => window.Strom.UI.startFollowLive());
                await expect.poll(() => page.evaluate(() => window.Strom.UI.isFollowingActiveResearch())).toBe(true);
            }
            await card(page, 'Jan').locator('.card-signal').click();
            await expect(ov(page).locator('.research-overview__scope-chip')).toHaveText('Person: Jan Fíšek✕');
            await expect(ov(page).locator('.research-overview__waiting-item')).toHaveCount(JAN_ALL.length);
            const litIds = ov(page).locator('.research-overview__waiting-item.is-person-focus');
            await expect(litIds).toHaveCount(JAN_ALL.length);
            expect((await litIds.evaluateAll(rows => rows.map(r => r.getAttribute('data-id')))).sort()).toEqual([...JAN_ALL].sort());
            expect(await handed(page)).toEqual([]);
        });
    }

    test('not following, the overview in a window of its own: the ! narrows it there or opens the item there', async ({ page }) => {
        await viewed(page, WITH_PERSONS);
        await page.locator('#view-window-btn').click();
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
        await expect(popup.locator('#research-overview.research-overview--window')).toBeVisible();
        await card(page, 'Jan').locator('.card-signal').click();
        await expect(popup.locator('.research-overview__scope-chip')).toHaveText('Person: Jan Fíšek✕');
        await expect(popup.locator('.research-overview__waiting-item')).toHaveCount(JAN_ALL.length);
        // Lit there as in the main window (1209 N1), those only among `persons` too.
        await expect(popup.locator('.research-overview__waiting-item.is-person-focus')).toHaveCount(JAN_ALL.length);
        // ✕ of the chip there: the whole list again (1210 N4).
        await popup.locator('.research-overview__scope-chip').click();
        await expect(popup.locator('.research-overview__scope-chip')).toHaveCount(0);
        await expect(popup.locator('.research-overview__waiting-item[data-id="W-B-P0002"]')).toBeVisible();
        await card(page, 'Josef').locator('.card-signal').click();
        const josef = popup.locator('.research-overview__waiting-item[data-id="T0001"]');
        await expect(josef.locator('.research-overview__waiting-detail')).toBeVisible();
        await expect(josef).toBeInViewport();
        await expect(page.locator('#research-overview')).toHaveCount(0);
        expect(await handed(page)).toEqual([]);
        await popup.close();
    });

    /** One item of each kind a card can carry, on Jan; its id as the app makes it. */
    const KINDS: Record<string, unknown>[] = [
        { id: 'N-P0003', kind: 'story', what: 'Nová verze příběhu', on: 'user' },
        { id: 'permission:archiv.example', kind: 'permission', host: 'archiv.example', what: 'Smí výzkum stahovat z archiv.example?', on: 'podmínky' },
        { id: 'W-B-P0003', kind: 'branch', branch: 'B-P0003', research: 'G0001', tasks: 4, persons: 2, what: 'Větev roste', on: 'user' },
        { id: 'H0001', kind: 'hypothesis', proposal: 'a', pick: true, what: 'Kdo je otec?' },
        { id: 'X0001', kind: 'conflict', conflict: { take: true, fact: 'value', values: { user: '1862', research: '1863' } }, what: 'Rok narození' },
        { id: 'T0021', kind: 'takeover', what: 'Převzít úkol', section: 'decide', actions: ['answer'] },
        { id: 'T0022', kind: 'check', what: 'Ověřit, zda badatelna funguje', section: 'decide', url: 'https://archiv.example/b', actions: ['answer'] },
        { id: 'T0023', kind: 'images', what: 'Uložit snímky matriky', section: 'images', inbox: { dir: 'inbox/T1', have: 1, want: 4 }, actions: ['folder', 'chat'] },
        { id: 'T0024', kind: 'letter', what: 'Napsat matrice', section: 'letter', to: 'MěÚ Vzorov', actions: ['answer', 'file', 'note', 'sent', 'chat'] },
        { id: 'T0025', kind: 'family', what: 'Zeptat se rodiny', section: 'family', actions: ['answer', 'file'] },
        { id: 'T0026', kind: 'web', what: 'Dohledat sňatek', section: 'web', url: 'https://archiv.example/z/1', actions: ['answer', 'chat'] },
        { id: 'T0027', kind: 'other', what: 'Něco jiného', section: 'other', actions: ['answer'] },
        { id: 'T0028', what: 'Starší úkol bez druhu' },
    ];
    for (const following of [false, true]) {
        for (const k of KINDS) {
            const kind = String(k.kind ?? 'none');
            test(`a ${kind} item${following ? ' while following' : ''}: the ! ends at it in view or in its answer, never the terminal`, async ({ page }) => {
                await viewed(page, [{ person: 'P0003', order: 0, ...k }], ['waiting.groups', 'waiting.answer']);
                if (following) {
                    await page.evaluate(() => window.Strom.UI.startFollowLive());
                    await expect.poll(() => page.evaluate(() => window.Strom.UI.isFollowingActiveResearch())).toBe(true);
                    await expect(card(page, 'Jan').locator('.card-signal')).toBeVisible();
                }
                await card(page, 'Jan').locator('.card-signal').click();
                const item = itemOf(page, String(k.id));
                await expect(item.or(page.locator('#waiting-dialog')).first()).toBeVisible();
                if (await item.isVisible()) await expect(item).toBeInViewport();
                expect(await handed(page)).toEqual([]);
            });
        }
    }
});

