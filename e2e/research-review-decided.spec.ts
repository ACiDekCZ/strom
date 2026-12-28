import { test, expect, Page } from '@playwright/test';
import {
    bumpReview, fakeBridge, fakeReview, openResearch, poll, researchGed, REVIEW_AGENT_FEATURES, REVIEW_DECIDED_FEATURES, reviewDecidedOf, reviewItemOf, type FakeReview,
} from './research-bridge.js';

/**
 * All the agent decided (B097, `task.review.decided`): the real count, the rows by twenty to the oldest, the search in
 * all of them, the narrowing by what the agent did, the same in the overview's own window; an older research as before.
 * Invented data (the Pálenští, T1xxx).
 */

const LONG = 'Dohledat oddací záznam Bartoloměje Pálenského a Kateřiny Kozlovské v matrice Frenštát pod Radhoštěm-Trojanovice 1784–1820';
const DIDS = ['kept', 'reworded', 'dropped', 'merged'] as const;
const decided = (n: number) => Array.from({ length: n }, (_, i) => {
    const did = DIDS[i % 4]!;
    return reviewDecidedOf(`T${1000 + n - i}`, i === n - 1 ? 'Nejstarší křest Vojtěcha' : i === 0 ? LONG : `Projít matriku Lomnice ${i}`, did, 'Záznam je už doložený.', {
        at: new Date(Date.UTC(2026, 11, 23) - i * 3_600_000).toISOString(),
        ...(did === 'reworded' ? { was: `Matrika Lomnice ${i}` } : {}), ...(did === 'merged' ? { into: 'T0412' } : {}),
        ...(i < 3 || i === n - 1 ? { undo: `rv-mq3k2a-${String(i).padStart(4, '0')}` } : {}),
    });
});

const ov = (page: Page) => page.locator('#research-overview');
const band = (page: Page) => ov(page).locator('button.research-overview__waiting-group[data-group="reviewDecided"]');
const drows = (page: Page) => ov(page).locator('li.rvw-ditem');
const drow = (page: Page, task: string) => ov(page).locator(`li.rvw-ditem[data-id="${task}"]`);
const more = (page: Page) => ov(page).locator('.rvw-moreline button');
const chip = (page: Page, did: string) => ov(page).locator(`.rvw-dids [data-did="${did}"]`);
const field = (page: Page) => ov(page).locator('#ov-sec-waiting input[type="search"], #ov-sec-waiting .research-overview__section-search input').first();

async function setup(page: Page, review: FakeReview, features: readonly string[] = REVIEW_DECIDED_FEATURES): Promise<void> {
    await openResearch(page);
    await fakeBridge(page, { features: [...features, 'waiting.groups'], waiting: [], review, treeGed: researchGed() });
    await poll(page);
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(ov(page)).toBeVisible();
}
const many = (n = 130): FakeReview => fakeReview([], { decides: 'agent', decided: decided(n), paged: { asked: [] } });

test.describe('all the agent decided', () => {
    test.use({ locale: 'en-US', viewport: { width: 1440, height: 900 } });

    test('the real count; twenty at a time to the oldest, whose Undo works; redraws read nothing', async ({ page }) => {
        const review = many();
        await setup(page, review);
        await expect(band(page)).toHaveAttribute('aria-label', 'Decided by the agent · 130');
        await poll(page);
        expect(review.paged!.asked).toEqual([]);
        await band(page).click();
        await expect(drows(page)).toHaveCount(20);
        await poll(page);
        await poll(page);
        expect(review.paged!.asked).toEqual(['count=20']);
        for (const n of [40, 60, 80, 100, 120]) {
            await expect(more(page)).toHaveText('20 more ›');
            await more(page).click();
            await expect(drows(page)).toHaveCount(n);
        }
        await expect(more(page)).toHaveText('10 more ›');
        await more(page).click();
        await expect(drows(page)).toHaveCount(130);
        await expect(more(page)).toHaveCount(0);
        await drow(page, 'T1001').locator('button.rvw-undo').click();
        await expect(drow(page, 'T1001')).toHaveCount(0);
        expect(review.undos).toEqual([{ undo: 'rv-mq3k2a-0129' }]);
        await expect(band(page)).toHaveAttribute('aria-label', 'Decided by the agent · 129');
    });

    test('the search stands from ten decisions and finds the oldest; nothing found is said', async ({ page }) => {
        const review = many();
        await setup(page, review);
        await field(page).fill('nejstarší');
        await expect(drows(page)).toHaveCount(1);
        await expect(drow(page, 'T1001')).toBeVisible();
        await expect(ov(page).locator('.research-overview__search-status')).toHaveText('Found 1 of 130');
        await expect(ov(page).locator('.research-overview__search-empty')).toHaveCount(0);
        await field(page).fill('T1001');
        await expect(drow(page, 'T1001')).toBeVisible();
        await field(page).fill('zcela jiné');
        await expect(ov(page).locator('.research-overview__search-empty')).toBeVisible();
        await expect(band(page)).toHaveCount(0);
    });

    test('narrowed by what the agent did, several at once, with the search too', async ({ page }) => {
        await setup(page, many());
        await band(page).click();
        await expect(chip(page, 'all')).toHaveText('All 130');
        await expect(chip(page, 'dropped')).toHaveText('Dropped 32');
        await expect(chip(page, 'restored')).toHaveCount(0);
        await chip(page, 'dropped').click();
        await expect(chip(page, 'dropped')).toHaveAttribute('aria-pressed', 'true');
        await expect(ov(page).locator('li.rvw-ditem .rok-tag').filter({ hasNotText: 'dropped' })).toHaveCount(0);
        await more(page).click();
        await expect(drows(page)).toHaveCount(32);
        await chip(page, 'merged').click();
        await expect(ov(page).locator('li.rvw-ditem .rok-tag').filter({ hasText: 'merged' }).first()).toBeVisible();
        await chip(page, 'dropped').click();
        await field(page).fill('nejstarší');
        // The oldest was reworded, not merged: the chips say where it is.
        await expect(drows(page)).toHaveCount(0);
        await expect(chip(page, 'reworded')).toHaveText('Reworded 1');
        await chip(page, 'all').click();
        await expect(drow(page, 'T1001')).toBeVisible();
    });

    test('a new decision comes to the open list; a busy research is said with "Try again"', async ({ page }) => {
        const review = many();
        await setup(page, review);
        await band(page).click();
        await expect(drows(page)).toHaveCount(20);
        review.decided = [reviewDecidedOf('T2000', 'Nový úkol', 'kept', 'Platí dál.', { at: '2026-12-24T10:00:00Z' }), ...review.decided!];
        bumpReview(review);
        await poll(page);
        await expect(drows(page).first()).toHaveAttribute('data-id', 'T2000');
        await expect(chip(page, 'all')).toHaveText('All 131');
        review.paged!.busy = true;
        await more(page).click();
        await expect(ov(page).locator('.rvw-moreline')).toContainText('The research is busy', { timeout: 15_000 });
        await expect(drows(page)).toHaveCount(20);
        review.paged!.busy = false;
        await more(page).click();
        await expect(drows(page)).toHaveCount(40);
    });

    test('an older research: its latest hundred, no field, no chips, no request', async ({ page }) => {
        const review = fakeReview([], { decides: 'agent', decided: decided(130) });
        const failed: string[] = [];
        page.on('request', r => { if (r.url().includes('review/decided')) failed.push(r.url()); });
        await setup(page, review, REVIEW_AGENT_FEATURES);
        await expect(band(page)).toHaveAttribute('aria-label', 'Decided by the agent · 100');
        await band(page).click();
        await expect(drows(page)).toHaveCount(20);
        await more(page).click();
        await expect(drows(page)).toHaveCount(40);
        await expect(chip(page, 'all')).toHaveCount(0);
        await expect(field(page)).toHaveCount(0);
        expect(failed).toEqual([]);
    });

    test('an older research: a search that finds only what the agent decided counts it, no "nothing found"', async ({ page }) => {
        const waiting = Array.from({ length: 12 }, (_, i) => reviewItemOf(`T${2000 + i}`, `Projít sčítání Kozlovice ${1800 + i}`, { human: true }));
        await setup(page, fakeReview(waiting, { decides: 'agent', decided: decided(30) }), REVIEW_AGENT_FEATURES);
        await field(page).fill('nejstarší');
        await expect(drows(page)).toHaveCount(1);
        await expect(ov(page).locator('.research-overview__search-status')).toHaveText('Found 1 of 42');
        await expect(ov(page).locator('.research-overview__search-empty')).toHaveCount(0);
    });

    test('the overview in its own window: pages, search and narrowing through the main one', async ({ page }) => {
        const review = many();
        await setup(page, review);
        const [popup] = await Promise.all([page.waitForEvent('popup'), ov(page).locator('.research-overview__head .research-overview__window').click()]);
        const direct: string[] = [];
        popup.on('request', r => { if (r.url().includes('review/decided')) direct.push(r.url()); });
        await expect(band(popup)).toHaveAttribute('aria-label', 'Decided by the agent · 130');
        if (await band(popup).getAttribute('aria-expanded') === 'false') await band(popup).click();
        await expect(drows(popup)).toHaveCount(20);
        await more(popup).click();
        await expect(drows(popup)).toHaveCount(40);
        await chip(popup, 'kept').click();
        await expect(chip(popup, 'kept')).toHaveAttribute('aria-pressed', 'true');
        await expect(ov(popup).locator('li.rvw-ditem .rok-tag').filter({ hasNotText: 'kept' })).toHaveCount(0);
        await chip(popup, 'all').click();
        await field(popup).fill('nejstarší');
        await expect(drow(popup, 'T1001')).toBeVisible();
        await expect(drows(popup)).toHaveCount(1);
        await drow(popup, 'T1001').locator('button.rvw-undo').click();
        await expect(drow(popup, 'T1001')).toHaveCount(0);
        expect(direct).toEqual([]);
        expect(review.undos).toHaveLength(1);
    });
});

for (const locale of ['en-US', 'cs-CZ', 'de-DE', 'pl-PL']) {
    test.describe(`the look ${locale}`, () => {
        test.use({ locale });
        test('nothing overflows at 1440, 1024 and 390, light and dark', async ({ page }) => {
            await setup(page, many());
            await band(page).click();
            await expect(drows(page)).toHaveCount(20);
            for (const theme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: theme });
                for (const width of [1440, 1024, 390]) {
                    await page.setViewportSize({ width, height: 900 });
                    await expect(chip(page, 'all')).toBeVisible();
                    const wide = await ov(page).evaluate(host => [...host.querySelectorAll<HTMLElement>('.rvw-dids, .rvw-dids *, .rvw-ditem, .rvw-list, .rvw-moreline')]
                        .filter(e => e.getBoundingClientRect().right > host.getBoundingClientRect().right + 1 || (e.clientWidth > 0 && getComputedStyle(e).display !== 'inline' && e.scrollWidth > e.clientWidth + 1))
                        .map(e => e.className));
                    expect(wide).toEqual([]);
                    const shots = process.env.STROM_SHOTS;
                    if (shots && locale === 'de-DE') {
                        await band(page).evaluate(e => e.scrollIntoView({ block: 'start' }));
                        await page.screenshot({ path: `${shots}/b097-de-${width}-${theme}.png` });
                    }
                }
            }
        });
    });
}
