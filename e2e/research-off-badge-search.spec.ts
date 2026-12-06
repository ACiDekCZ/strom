import { test, expect, Page, Route } from '@playwright/test';
import { fakeBridge, links, openResearch, poll, BRIDGE, UUID, type FakeBridge } from './research-bridge.js';

/**
 * The search of the tree with the research off (spec 172 §8): a research that searches (`find`) but does not run
 * here says so under the panel's chips, "Searching the tree only." with the mark "Research off · Switch on", and
 * as one line at the end of the toolbar's results (only from a word of three characters). A click switches the
 * research on in place (the quiet link `live?tree=…&do=start`, no mark); once it answers, the query typed is asked
 * of it and "In the research · n" comes, the query kept, the panel still open. A research known not to search
 * (no `find`) has no line. A fake bridge with invented records: the Quellmayer family.
 */

const LIVE = ['live.idle', 'live.stop', 'live.start'];
const LINKS = ['send', 'open', 'live', 'app', 'setup'];
const QUERY = 'Quellmayer';

const REPLY = {
    total: 3,
    hits: [
        { id: 'T0901', type: 'task', label: 'Quellmayer v Bělokamenu', snippet: 'křestní záznam Quellmayera', field: 'what' },
        { id: 'T0902', type: 'task', label: 'Quellmayerovi a mlýn', snippet: 'pozemková kniha Quellmayer', field: 'what' },
        { id: 'T0903', type: 'task', label: 'Odkud přišli Quellmayerovi', snippet: 'sčítání lidu Quellmayer', field: 'question' },
    ],
    groups: [{ type: 'task', total: 3 }],
    files: null,
};

/** `GET /find` of the bridge, the asks counted (registered after the bridge: it wins). */
async function routeFind(page: Page): Promise<{ asks: URL[] }> {
    const state = { asks: [] as URL[] };
    await page.route(url => url.href.startsWith(`${BRIDGE}/find`), async (route: Route) => {
        state.asks.push(new URL(route.request().url()));
        await route.fulfill({
            status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json', 'cache-control': 'no-store' },
            body: JSON.stringify(REPLY),
        }).catch(() => { /* the app gave up on it */ });
    });
    return state;
}

/** The research opened, its bridge answering once (its features known), then off. */
async function setup(page: Page, features: string[]): Promise<{ bridge: FakeBridge; find: { asks: URL[] } }> {
    await page.setViewportSize({ width: 1440, height: 900 });
    const bridge = await fakeBridge(page, { features: [...features, ...LIVE], links: LINKS, live: { idleMinutes: 0, writes: [] } });
    const find = await routeFind(page);
    await openResearch(page);
    await poll(page);
    bridge.down = true;
    await poll(page);
    return { bridge, find };
}

const input = (page: Page) => page.locator('#toolbar-search-picker .person-picker-input');
const picker = (page: Page) => page.locator('#toolbar-search-picker');
const panel = (page: Page) => page.locator('#ft-results-modal');

test.describe('Research off: the search of the tree (spec 172 §8)', () => {
    test('panel: "Searching the tree only." with the mark; switched on, "In the research · 3" comes, the query kept', async ({ page }) => {
        const { bridge, find } = await setup(page, ['find']);
        await page.evaluate((q) => window.Strom.UI.showFtResults(q), QUERY);
        const note = panel(page).locator('.person-picker-resnote');
        await expect(note).toBeVisible();
        await expect(note.locator(':scope > span').first()).toHaveText('Searching the tree only.');
        const mark = note.locator('.research-live--badge.is-inline').getByRole('button');
        await expect(mark).toHaveText('Research off·Switch on');
        await expect(mark).toHaveAttribute('title', 'Searching the tree only; the research is off.');
        // No terminal, no AI agent: no mark of a research action on it.
        await expect(note.locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        await expect(panel(page).locator('.person-picker-group[data-group="inres"]')).toHaveCount(0);
        expect(find.asks).toHaveLength(0);

        await mark.click();
        expect(await links(page)).toEqual([`strom-research://live?tree=${UUID}&do=start`]);
        bridge.down = false;
        await poll(page);
        // Switched on: the query asked of the research, its group in the panel still open, the query as typed.
        await expect(panel(page).locator('.person-picker-group[data-group="inres"]')).toHaveText('In the research · 3', { timeout: 15_000 });
        expect(find.asks.length).toBeGreaterThan(0);
        expect(find.asks[0].searchParams.get('q')).toBe(QUERY);
        await expect(panel(page).locator('.ft-results-query')).toHaveValue(QUERY);
        await expect(note.locator('.research-live--badge')).toHaveCount(0);
        await expect(page.locator('#busy-announce')).toHaveText('Research on.');
    });

    test('toolbar list: one line at the end of the results from three characters; switched on, the group comes', async ({ page }) => {
        const { bridge } = await setup(page, ['find']);
        await input(page).click();
        await input(page).fill('Qu');
        await expect(picker(page).locator('.person-picker-dropdown')).toBeVisible();
        await expect(picker(page).locator('.person-picker-resoff')).toHaveCount(0);
        await input(page).fill(QUERY);
        const line = picker(page).locator('.person-picker-list > .person-picker-resoff');
        await expect(line).toHaveCount(1);
        await expect(line).toContainText('Searching the tree only.');
        // At the end of the results, nothing after it.
        await expect(picker(page).locator('.person-picker-list > :last-child')).toHaveClass(/person-picker-resoff/);
        const mark = line.locator('.research-live--badge').getByRole('button');
        await expect(mark).toHaveText('Research off·Switch on');
        await mark.click();
        expect(await links(page)).toEqual([`strom-research://live?tree=${UUID}&do=start`]);
        // The list stays open, the field keeps its focus and the query.
        await expect(input(page)).toBeFocused();
        await expect(input(page)).toHaveValue(QUERY);
        bridge.down = false;
        await poll(page);
        await expect(picker(page).locator('.person-picker-group[data-group="inres"]')).toHaveText('In the research · 3', { timeout: 15_000 });
        await expect(picker(page).locator('.person-picker-resoff')).toHaveCount(0);
    });

    test('a research known not to search (no find): no line, in the panel or the list', async ({ page }) => {
        await setup(page, []);
        await page.evaluate((q) => window.Strom.UI.showFtResults(q), QUERY);
        await expect(panel(page).locator('.person-picker-empty')).toBeVisible();
        await expect(panel(page).locator('.person-picker-resnote')).toBeHidden();
        await expect(panel(page).locator('.research-live--badge')).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.closeFtResults());
        await input(page).click();
        await input(page).fill(QUERY);
        await expect(picker(page).locator('.person-picker-empty')).toBeVisible();
        await expect(picker(page).locator('.person-picker-resoff')).toHaveCount(0);
    });
});
