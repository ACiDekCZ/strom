import { test, expect, Page, Route } from '@playwright/test';
import { fakeBridge, openResearch, poll, BRIDGE, UUID } from './research-bridge.js';

/**
 * The research in the search of the tree (spec 165 §7): with a bridge that says `find`, the group "In the
 * research" comes under the tree's groups (Tasks, Inputs and transcripts, the line of its files), a record opens
 * in the research's terminal (`open&show=`), its files are searched there (`open&grep=`); without `find` nothing
 * is asked and nothing said. The first query after the bridge came up may take long (the research builds its
 * index) and still comes; a later one late is said under the chips, never holding the tree's groups up.
 * Invented records of the Fíšek family (researchGed).
 */

const REPLY = {
    total: 9,
    hits: [
        { id: 'T0815', type: 'task', label: 'Fíšek v Čapkově', snippet: 'oddací záznam Josefa Fíška', field: 'what' },
        { id: 'T0816', type: 'task', label: 'Matrika Čapkov', snippet: 'Fíšek čeká na sken matriky', field: 'question', waiting: true },
        { id: 'I0031', type: 'input', label: 'Přepis: oddací matrika', snippet: '… Josef Fíšek, chalupník …', field: 'transcript' },
        // The tree has its people itself: never from the research.
        { id: 'P0003', type: 'person', label: 'Jan Fíšek', snippet: 'Jan Fíšek', field: 'name' },
    ],
    groups: [{ type: 'person', total: 1 }, { type: 'input', total: 1 }, { type: 'task', total: 7 }],
    files: { count: 2, lines: 4 },
};

const input = (page: Page) => page.locator('#toolbar-search-picker .person-picker-input');
const picker = (page: Page) => page.locator('#toolbar-search-picker');
const note = (page: Page) => picker(page).locator('.person-picker-resnote');
const inres = (page: Page) => picker(page).locator('.person-picker-group[data-group="inres"]');

/** `GET /find` of the bridge: each answer after its delay (ms), the asks counted. */
async function routeFind(page: Page, delays: number[] = []): Promise<{ asks: URL[] }> {
    const state = { asks: [] as URL[] };
    await page.route(url => url.href.startsWith(`${BRIDGE}/find`), async (route: Route) => {
        const url = new URL(route.request().url());
        state.asks.push(url);
        const delay = delays.shift() ?? 0;
        if (delay) await new Promise(r => setTimeout(r, delay));
        await route.fulfill({
            status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json', 'cache-control': 'no-store' },
            body: JSON.stringify(REPLY),
        }).catch(() => { /* the app gave up on it */ });
    });
    return state;
}

/** The research opened with its bridge saying `features`; `GET /find` answered after `delays` (registered after the bridge: it wins). */
async function openWithBridge(page: Page, features: string[], delays: number[] = []): Promise<{ asks: URL[] }> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await fakeBridge(page, { features, links: ['send', 'open', 'live', 'app', 'setup'] });
    const find = await routeFind(page, delays);
    await openResearch(page);
    await poll(page);
    return find;
}

const links = (page: Page) => page.evaluate(() => (window.Strom.UI as unknown as { __links: string[] }).__links);

test.describe('the research in the search of the tree (spec 165 §7)', () => {
    test('without find nothing is asked and nothing said', async ({ page }) => {
        const find = await openWithBridge(page, []);
        await input(page).click();
        await input(page).fill('Fíšek');
        await expect(picker(page).locator('.person-picker-item[data-id]').first()).toBeVisible();
        await page.waitForTimeout(800);
        await expect(inres(page)).toHaveCount(0);
        await expect(note(page)).toBeHidden();
        expect(find.asks).toHaveLength(0);
    });

    test('with find: "In the research" under the tree\'s groups, a record and the files open in the research\'s terminal', async ({ page }) => {
        const find = await openWithBridge(page, ['find']);
        await input(page).click();
        await input(page).fill('Fíšek');
        await expect(inres(page)).toHaveText('In the research · 3');
        expect(find.asks).toHaveLength(1);
        const asked = find.asks[0];
        expect(asked.searchParams.get('q')).toBe('Fíšek');
        expect(asked.searchParams.get('type')!.split(',')).not.toContain('history');
        // The people first, the research last; its subgroups; the tree's own person never from the research.
        const heads = picker(page).locator('.person-picker-group:not(.person-picker-group--sub)');
        await expect(heads.first()).toHaveText(/^People · \d+$/);
        await expect(heads.last()).toHaveText('In the research · 3');
        await expect(picker(page).locator('.person-picker-group--sub')).toHaveText(['Tasks · 2', 'Inputs and transcripts · 1']);
        await expect(picker(page).locator('[data-res^="person|"]')).toHaveCount(0);
        await expect(picker(page).locator('.person-picker-types [data-type="inres"]')).toHaveText('In the research 3');
        // A task in the queue (no mark), a waiting task without a button, an input in the terminal (its mark).
        const task = picker(page).locator('[data-res^="task|T0815"]');
        await expect(task.locator('.person-picker-resact')).toHaveText('In the queue ›');
        await expect(task.locator('.research-open-mark')).toHaveCount(0);
        await expect(picker(page).locator('[data-res^="task|T0816"] .person-picker-resact')).toHaveCount(0);
        const inputRow = picker(page).locator('[data-res^="input|I0031"]');
        await expect(inputRow.locator('.person-picker-resact')).toHaveText(/^Open in the research\b/);
        await expect(inputRow.locator('.person-picker-resact .research-open-mark')).toHaveCount(1);
        await expect(picker(page).locator('.person-picker-files')).toHaveText(/^In the research files: 4 lines › strom grep\b/);
        await expect(picker(page).locator('.person-picker-files .research-open-mark')).toHaveCount(1);

        await inputRow.locator('.person-picker-resact').click();
        await expect.poll(() => links(page)).toContain(`strom-research://open?tree=${UUID}&show=I0031`);

        await input(page).click();
        await input(page).fill('Fíšek');
        await picker(page).locator('.person-picker-files').click();
        await expect.poll(() => links(page)).toContain(`strom-research://open?tree=${UUID}&grep=${encodeURIComponent('Fíšek')}`);

        // The panel of all results: every row the research sent, its counts as the research has them.
        await page.evaluate(() => window.Strom.UI.showFtResults('Fíšek'));
        const panel = page.locator('#ft-results-modal');
        await expect(panel.locator('.person-picker-group[data-group="inres"]')).toHaveText('In the research · 8');
        await expect(panel.locator('.person-picker-group--sub')).toHaveText(['Tasks · 7', 'Inputs and transcripts · 1']);
        await expect(panel.locator('.person-picker-resnote')).toBeHidden();

        // A task's "In the queue ›" opens the research's overview, its Queue searched for the task (no terminal).
        const before = (await links(page)).length;
        await panel.locator('[data-res^="task|T0815"] .person-picker-resact').click();
        await expect(panel).toHaveCount(0);
        await expect(page.locator('#research-overview')).toBeVisible();
        expect((await links(page)).length).toBe(before);
    });

    test('the first answer after 6 s comes; a later one 5 s late is said under the chips, the tree\'s groups at once', async ({ page }) => {
        test.setTimeout(90_000);
        const find = await openWithBridge(page, ['find'], [6000, 5000, 0]);
        await input(page).click();
        await input(page).fill('Fíšek');
        // The tree's people at once, the research searched meanwhile.
        await expect(picker(page).locator('.person-picker-item[data-id]').first()).toContainText('Fíšek', { timeout: 2000 });
        await expect(note(page)).toHaveText('Searching the research…');
        await expect(inres(page)).toHaveText('In the research · 3', { timeout: 12_000 });
        await expect(note(page)).toBeHidden();

        await input(page).fill('Josef');
        await expect(picker(page).locator('.person-picker-item[data-id]').first()).toContainText('Josef', { timeout: 2000 });
        await expect(note(page)).toHaveText('Searching the research…');
        await expect(note(page)).toContainText('The research did not answer.', { timeout: 8000 });
        await expect(inres(page)).toHaveCount(0);
        await expect(picker(page).locator('.person-picker-item[data-id]').first()).toContainText('Josef');

        // "Try again" asks the same query at once.
        await note(page).locator('.person-picker-retry').click();
        await expect(inres(page)).toHaveText('In the research · 3');
        await expect(note(page)).toBeHidden();
        expect(find.asks.map(u => u.searchParams.get('q'))).toEqual(['Fíšek', 'Josef', 'Josef']);
    });
});

test.describe('the list of the search keeps its size while it searches (1214)', () => {
    /** The sizes the toolbar's list took (a ResizeObserver on it), counted from now. */
    async function watchSize(page: Page): Promise<void> {
        await page.evaluate(() => {
            const w = window as unknown as { __sizes: string[] };
            w.__sizes = [];
            const el = document.querySelector('#toolbar-search-picker .person-picker-dropdown')!;
            let last = '';
            new ResizeObserver(() => {
                const r = el.getBoundingClientRect();
                const size = `${Math.round(r.width)}x${Math.round(r.height)}`;
                if (size !== last && r.height > 0) w.__sizes.push(size);
                last = size;
            }).observe(el);
        });
    }
    const sizes = (page: Page) => page.evaluate(() => (window as unknown as { __sizes: string[] }).__sizes.length);

    for (const width of [1440, 1024, 390]) {
        test(`at most one change of the list's size for a character typed, the research answering late (${width})`, async ({ page }) => {
            await openWithBridge(page, ['find'], [400, 400, 400, 400, 400, 400]);
            if (width !== 1440) await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
            const open = page.locator('#search-open-btn');
            if (await open.isVisible()) await open.click();
            await input(page).click();
            await input(page).fill('Fíš');
            await expect(inres(page)).toHaveText('In the research · 3');
            await watchSize(page);
            // Each character after the research answered the one before: the tree's groups, "searching the
            // research", its answer; the list changes its size once, when all of it is there.
            const perChar: number[] = [];
            for (const ch of ['e', 'k', ' ', 'J']) {
                const before = await sizes(page);
                await input(page).press(ch === ' ' ? 'Space' : ch);
                await expect(note(page)).toBeHidden({ timeout: 5000 });
                await expect.poll(() => page.evaluate(() => {
                    const n = document.querySelector('#toolbar-search-picker .person-picker-resnote');
                    return !!n && (n as HTMLElement).hidden;
                })).toBe(true);
                await page.waitForTimeout(900);
                perChar.push((await sizes(page)) - before);
            }
            expect(perChar.every(n => n <= 1), `size changes per character: ${perChar.join(', ')}`).toBe(true);
        });
    }
});
