import { test, expect, Page } from '@playwright/test';
import { ago, CAPS, followManaged, launchedLinks, ManagedBridge, MANAGED_DIRECTIONS, openOverview, overview } from './live-directions-bridge.js';

/**
 * Awaiting action beside the research's directions (spec 050): the heading
 * counts the work of the directions and says apart how much is outside them;
 * each row says where its task stands; what is outside them is folded at its
 * group's end, opens by the keyboard and keeps its focus over the next
 * status; a time order has no fold; "Show the branch" lights the branch in
 * Directions; a phone reads only; the small panel says the count; a research
 * with one direction looks as before. Invented data (the Fíškovi of Smrkov).
 */

const archive = { key: 'repo:R0001', name: 'Archiv Smrkov', kind: 'archive' };
const web = { key: 'host:rodokmen.example', name: 'rodokmen.example', kind: 'web' };
const BRANCHES = [
    { id: 'B-P0012', person: 'P0012', via: { person: 'P0002', rel: 'sibling' }, nearest: 'G0001', tasks: 4, persons: 2, samples: [], mode: 'occasional', own: false },
    { id: 'B-P0002', person: 'P0002', via: { person: 'P0012', rel: 'sibling' }, nearest: 'G0004', tasks: 1, persons: 1, samples: [], mode: 'never', own: true },
];
const OFF_LINE = { mode: 'occasional', own: false, share: 10, suggest: true, tasks: 5, queued: 4, ownTasks: 0, branches: BRANCHES };
const FEATURES = ['directions.edit', 'directions.order', 'offLine.branches', 'waiting.groups', 'waiting.offLine'];

const off = { offLine: 'occasional', branch: 'B-P0012', why: { kind: 'off', mode: 'occasional', branch: 'B-P0012' } };
const line = { research: 'G0001', why: { kind: 'line', research: 'G0001' } };
/** The archive: 2 of the directions and 3 outside; the web page: 1 outside, its branch not researched. */
const waiting = (): Record<string, unknown>[] => [
    { id: 'T0501', what: 'Uložit snímky Smrkov 1871', group: archive, ...line },
    { id: 'T0502', what: 'Uložit snímky Smrkov 1850', group: archive, research: 'G0002', helps: 'question', why: { kind: 'helps', research: 'G0002', by: 'question' } },
    { id: 'T0503', what: 'Uložit snímky Lhota 1868', group: archive, ...off },
    { id: 'T0504', what: 'Uložit snímky Lhota 1869', group: archive, ...off },
    { id: 'T0505', what: 'Uložit snímky Lhota 1870', group: archive, ...off },
    { id: 'T0506', what: 'Dohledat sňatek', group: web, offLine: 'never', branch: 'B-P0002' },
].map((w, i) => ({ kind: 'images', section: 'images', actions: ['answer'], at: ago(60 + i), on: 'user', order: i, ...w }));

const follow = (page: Page, opts: Parameters<typeof followManaged>[1] = {}): Promise<ManagedBridge> =>
    followManaged(page, { caps: { ...CAPS, offLineBranches: true }, features: FEATURES, offLine: OFF_LINE, waiting: waiting(), ...opts });

const sec = (page: Page) => overview(page).locator('#ov-sec-waiting');
const place = (page: Page, key: string) => sec(page).locator(`.research-overview__waiting-group[data-group="${key}"]`);
const item = (page: Page, id: string) => sec(page).locator(`.research-overview__waiting-item[data-id="${id}"]`);
const fold = (page: Page, key: string) => sec(page).locator(`.research-overview__offline-fold[data-focus-key="waiting-offline:todo:${key}"]`);

/** The phase To do and every place unfolded. */
async function unfold(page: Page): Promise<void> {
    for (const what of ['.research-overview__phase-head', 'button.research-overview__waiting-group']) {
        const closed = sec(page).locator(`${what}[aria-expanded="false"]`);
        for (let n = await closed.count(); n > 0; n = await closed.count()) {
            await closed.first().click();
            await expect(closed).toHaveCount(n - 1);
        }
    }
}

test.describe('awaiting action beside the directions', () => {
    test('counted apart, folded at the group\'s end, each row says where it stands', async ({ page }) => {
        await follow(page);
        await openOverview(page);
        await unfold(page);
        await expect(overview(page).locator('[aria-controls="ov-sec-waiting"] .live-section__title')).toHaveText('Awaiting action · 2');
        await expect(overview(page).locator('[aria-controls="ov-sec-waiting"] .live-section__off')).toHaveText('+ 4 outside the directions');
        await expect(sec(page).locator('.research-overview__phase-off')).toHaveText('+ 4 outside the directions');
        // The place with nothing else stands last.
        expect(await sec(page).locator('button.research-overview__waiting-group').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.group))).toEqual([archive.key, web.key]);
        await expect(item(page, 'T0501').locator('.research-overview__waiting-line')).toHaveAttribute('title', /Předci: Jan Fíšek/);
        const row = fold(page, archive.key);
        await expect(row).toHaveText('▸Outside the directions (3)');
        await expect(row).toHaveAttribute('aria-expanded', 'false');
        await expect(item(page, 'T0503')).toHaveCount(0);

        await row.focus();
        await page.keyboard.press('Enter');
        await expect(fold(page, archive.key)).toHaveAttribute('aria-expanded', 'true');
        await expect(fold(page, archive.key)).toBeFocused();
        await expect(item(page, 'T0503').locator('.research-overview__waiting-line')).toHaveText(/^outside the directions · now and then/i);
        await expect(place(page, web.key)).toBeVisible();
        await fold(page, web.key).click();
        await expect(item(page, 'T0506').locator('.research-overview__waiting-line')).toHaveText(/not researched/);
    });

    test('its focus stays over the next status, with the last item gone it goes to the place', async ({ page }) => {
        const b = await follow(page);
        await openOverview(page);
        await unfold(page);
        await fold(page, archive.key).focus();
        b.waiting = waiting().filter(w => w.id !== 'T0505');
        await expect(fold(page, archive.key)).toHaveText('▸Outside the directions (2)', { timeout: 15000 });
        await expect(fold(page, archive.key)).toBeFocused();
        b.waiting = waiting().filter(w => !['T0503', 'T0504', 'T0505'].includes(w.id as string));
        await expect(fold(page, archive.key)).toHaveCount(0, { timeout: 15000 });
        await expect(place(page, archive.key)).toBeFocused();
    });

    test('a link to an item opens the fold; a time order has none', async ({ page }) => {
        await follow(page);
        await openOverview(page);
        await page.evaluate(() => (window.Strom.UI as unknown as { showOverviewWaitingItem(id: string): void }).showOverviewWaitingItem('T0504'));
        await expect(item(page, 'T0504')).toBeVisible();
        await sec(page).locator('.research-overview__order-btn').click();
        await page.getByRole('menuitemradio', { name: 'Newest first' }).click();
        await expect(sec(page).locator('.research-overview__offline-fold')).toHaveCount(0);
        await unfold(page);
        await expect(item(page, 'T0503').locator('.research-overview__waiting-line')).toBeVisible();
    });

    test('Show the branch: Directions open with the branch lit, also one not researched', async ({ page }) => {
        await follow(page);
        await openOverview(page);
        for (const [id, branch] of [['T0503', 'B-P0012'], ['T0506', 'B-P0002']]) {
            await page.evaluate((w) => (window.Strom.UI as unknown as { showOverviewWaitingItem(id: string): void }).showOverviewWaitingItem(w), id);
            const show = item(page, id).locator('.research-overview__show-branch');
            await expect(show).toHaveText('Show the branch ›');
            await show.click();
            const row = overview(page).locator(`.research-offline__branch[data-branch="${branch}"]`);
            await expect(row).toHaveClass(/is-lit/);
            await expect(row).toBeInViewport();
        }
        expect(await launchedLinks(page)).toEqual([]);
    });

    test('the small panel: the directions\' work only, how much is outside them opens the overview', async ({ page }) => {
        await follow(page);
        const panel = page.locator('#live-panel');
        await expect(panel.locator('.live-waiting-line')).toHaveCount(2);
        await expect(panel).not.toContainText('Lhota 1868');
        await panel.locator('.live-waiting-offmore').click();
        await expect(sec(page)).toBeVisible();
    });

    test('a phone: rows of 44 px, no way to the branch', async ({ page }) => {
        await follow(page, { size: { width: 390, height: 844 } });
        await page.evaluate(() => (window.Strom.UI as unknown as { openResearchOverview(o: object): void }).openResearchOverview({ showWaiting: true }));
        await unfold(page);
        const row = fold(page, archive.key);
        expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await row.click();
        await item(page, 'T0503').locator('.research-overview__waiting-row').click();
        await expect(item(page, 'T0503').locator('.research-overview__waiting-line.is-full')).toBeVisible();
        await expect(overview(page).locator('.research-overview__show-branch')).toHaveCount(0);
        expect(await sec(page).evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    });

    test('one direction: the same as from a research that does not say it', async ({ page, browser, baseURL }) => {
        const drawn = async (p: Page, items: Record<string, unknown>[], features: string[]): Promise<string> => {
            await follow(p, { researches: MANAGED_DIRECTIONS.slice(0, 1), waiting: items, features });
            await openOverview(p);
            await unfold(p);
            await expect(sec(p).locator('.research-overview__waiting-item')).toHaveCount(6);
            return sec(p).evaluate(e => e.innerHTML);
        };
        const items = waiting();
        const older = items.map(({ offLine: _o, helps: _h, why: _w, branch: _b, ...w }) => w);
        const now = await drawn(page, items, FEATURES);
        const other = await browser.newContext({ baseURL });
        const before = await drawn(await other.newPage(), older, FEATURES.filter(f => f !== 'waiting.offLine'));
        await other.close();
        expect(now).toBe(before);
    });
});
