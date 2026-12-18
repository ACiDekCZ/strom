import { test, expect, Page, Locator } from '@playwright/test';

/**
 * Leaving the window's selection ends its look and its layout (spec 189
 * K1.13): a list shown with "Hide others", then following the agent switched
 * on (◎), another list, or the selection's ×: no card stays dimmed or faint,
 * no "connecting person" tag, the tree laid out without the filter. A
 * selection chosen while following stays over the agent's jumps (spec 098 §7,
 * windows-agent-follow.spec.ts). A fake bridge, invented names only.
 */

const UUID = '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77';
const BRIDGE = 'http://127.0.0.1:5996/0123456789abcdef0123456789abcdef';
const cors = { 'access-control-allow-origin': '*' };
const LINKS = ['open', 'chat', 'task', 'live'];
const COUSIN = 'Cousin Petr';
const CHILDREN = 'Josef\'s children';

const GED = [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 30 SEP 2026', `1 _STROM_TREE ${UUID}`, '1 CHAR UTF-8', '1 NOTE Fíškovi',
    '0 @P0001@ INDI', '1 NAME Josef /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 1840', '1 REFN P0001', '1 FAMS @F0001@', '1 FAMC @F0000@',
    '0 @P0002@ INDI', '1 NAME Anna /Svobodová/', '1 SEX F', '1 REFN P0002', '1 FAMS @F0001@',
    '0 @P0003@ INDI', '1 NAME Václav /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 1810', '1 REFN P0003', '1 FAMS @F0000@',
    '0 @P0004@ INDI', '1 NAME Karel /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 1838', '1 REFN P0004', '1 FAMC @F0000@', '1 FAMS @F0004@',
    '0 @P0020@ INDI', '1 NAME Ota /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 1862', '1 REFN P0020', '1 FAMC @F0004@', '1 FAMS @F0020@',
    '0 @P0021@ INDI', '1 NAME Petr /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 1890', '1 REFN P0021', '1 FAMC @F0020@',
    '0 @P0012@ INDI', '1 NAME Jan /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 1865', '1 REFN P0012', '1 FAMC @F0001@',
    '0 @P0013@ INDI', '1 NAME Eva /Fíšková/', '1 SEX F', '1 BIRT', '2 DATE 1868', '1 REFN P0013', '1 FAMC @F0001@',
    '0 @F0000@ FAM', '1 HUSB @P0003@', '1 CHIL @P0004@', '1 CHIL @P0001@',
    '0 @F0004@ FAM', '1 HUSB @P0004@', '1 CHIL @P0020@',
    '0 @F0020@ FAM', '1 HUSB @P0020@', '1 CHIL @P0021@',
    '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0012@', '1 CHIL @P0013@',
    '0 TRLR',
].join('\n');

/** The research live on the fake bridge, the agent working on Václav (Jan's grandfather); following off. */
async function live(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(([links]) => {
        (globalThis as { __LIVE_FOLLOW_MS?: unknown }).__LIVE_FOLLOW_MS = { gap: 300, idle: 60_000, retry: 150 };
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('strom-research-links', JSON.stringify({ actions: links, at: new Date().toISOString() }));
        // The notice of changes kept only in the browser would cover the selection's pill
        localStorage.setItem('strom-settings', JSON.stringify({ fileCopyReminders: false, onThisDay: false }));
    }, [LINKS] as const);
    const status = () => ({
        tree: { id: UUID, name: 'Fíškovi' }, head: 'h1', persons: 8,
        working: [{ who: 'agent-matriky', since: new Date(Date.now() - 60_000).toISOString(), task: 'T0101 Matriky', person: 'P0003' }],
        waiting: [], queue: [], links: LINKS,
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
    await expect(page.locator('#live-panel')).toBeVisible();
    // Jan focused with his parents only (his grandfather's line to his cousin's son Petr out of view); two lists
    await page.evaluate(async ([cousin, children]) => {
        const S = window.Strom;
        const id = (r: string) => Object.values(S.DataManager.getData().persons).find(p => p.refn === r)!.id;
        S.DataManager.createPersonList({ name: cousin, dynamic: false, personIds: [id('P0021')], sort: 'manual' });
        S.DataManager.createPersonList({ name: children, dynamic: false, personIds: [id('P0012'), id('P0013')], sort: 'manual' });
        await S.TreeRenderer.setFocus(id('P0012'));
        S.TreeRenderer.setFocusDepth(1, 0);
        await S.TreeRenderer.renderAsync();
    }, [COUSIN, CHILDREN] as const);
    // The pointer off the cards (a card's tooltip under it holds the jumps back)
    await page.mouse.move(700, 880);
}

const pill = (page: Page): Locator => page.locator('#evidence-pill');
const cards = (page: Page, cls: string, text?: string): Locator => page.locator(`#tree-canvas > .person-card${cls}`, text ? { hasText: text } : {});
const focusRefn = (page: Page) => page.evaluate(() => window.Strom.DataManager.getPerson(window.Strom.TreeRenderer.getFocusPersonId()!)?.refn ?? null);

async function chooseList(page: Page, name: string): Promise<void> {
    await page.locator('#view-rod-picker .sp-rodpick-btn').click();
    await page.locator('#view-rod-picker .sp-rodpick-pop li.sp-selpick-row[data-sec="lists"]', { hasText: name }).locator('button').click();
    await expect(pill(page).locator('.evidence-pill-label--pick')).toContainText(name);
}

/** A list with "Hide others" on: its people framed, the tree laid out from them (and the focus) alone. */
async function hideOthers(page: Page, name: string, n: number): Promise<void> {
    await chooseList(page, name);
    await pill(page).locator('.evidence-pill-hide').click();
    await expect(pill(page).locator('.evidence-pill-hide')).toHaveAttribute('aria-pressed', 'true');
    await expect(cards(page, '.evidence-hit')).toHaveCount(n);
    await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.getPersonFilter()?.size ?? 0)).toBeGreaterThan(0);
}

/** Nothing of a selection left on the tree: no pill, no dimmed, faint or connecting card, no filter. */
async function expectNoSelectionLook(page: Page): Promise<void> {
    await expect(pill(page)).toHaveCount(0);
    for (const cls of ['.evidence-hit', '.evidence-faint', '.evidence-dim', '.sel-connecting', '.sel-outside']) await expect(cards(page, cls)).toHaveCount(0);
    await expect(page.locator('#tree-canvas .card-tag--connecting, #tree-canvas .card-tag--outside')).toHaveCount(0);
    expect(await page.evaluate(() => window.Strom.TreeRenderer.getPersonFilter())).toBeNull();
}

test.describe('leaving a list\'s selection with Hide others', () => {
    test('following the agent switched on: the selection ends, no card stays grey, after the jump and paused too', async ({ page }) => {
        await live(page);
        await hideOthers(page, COUSIN, 1);

        // ◎: the agent works on Václav, Petr's great-grandfather (Petr out of view from him, so a selection kept would
        // lay the tree out from Petr with Karel and Ota faint as the people who connect him)
        await page.locator('#live-follow').click();
        await expect.poll(() => focusRefn(page)).toBe('P0003');
        await expectNoSelectionLook(page);
        // The family drawn again round the agent's person, at full strength (Josef: neither of the selection nor connecting)
        const josefId = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons).find(p => p.refn === 'P0001')!.id);
        const josef = page.locator(`#tree-canvas > .person-card[data-id="${josefId}"]`);
        await expect(josef).toBeVisible();
        expect(await josef.evaluate(el => getComputedStyle(el).opacity)).toBe('1');
        expect(await page.evaluate(() => window.Strom.SettingsManager.getSelectionForTree(window.Strom.DataManager.getCurrentTreeId())?.ref ?? null)).toBeNull();

        // The user takes over: "Following paused · Back to the agent", still nothing grey
        await page.evaluate(() => window.Strom.UI.pauseLiveFollow());
        await expect(page.locator('#live-follow-pill')).toBeVisible();
        await expectNoSelectionLook(page);
    });

    test('another list: nobody of the first one stays framed or faint; the selection\'s ×: nothing left', async ({ page }) => {
        await live(page);
        await hideOthers(page, CHILDREN, 2);
        const childIds = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons).filter(p => p.refn === 'P0012' || p.refn === 'P0013').map(p => p.id));

        await chooseList(page, COUSIN);
        await expect(cards(page, '.evidence-hit')).toHaveCount(1);
        await expect(cards(page, '.evidence-hit', 'Petr Fíšek')).toHaveCount(1);
        for (const id of childIds) await expect(page.locator(`#tree-canvas > .person-card.evidence-hit[data-id="${id}"]`)).toHaveCount(0);

        await pill(page).locator('.evidence-pill-close').click();
        await expectNoSelectionLook(page);
    });
});
