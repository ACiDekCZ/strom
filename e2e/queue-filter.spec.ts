/**
 * The Queue's filter by tags (spec 180 K2.1–K2.3) with a research that takes several values at once
 * (`queue.kinds`, `queue.ownNext`): "Filter ▾" with two kinds sends `kind=a,b`, its chips counted by the list's
 * `counts`; the lines' chips are toggles (`research=G1,G2`); the state one at a time (Parked = `state=parked`,
 * Up next = `own=next`); a row's tags (its kind, "up next", its line) add themselves to the filter; nothing
 * matching says so with Clear filter; the overview closed ends the filter. A phone of 390: the filter's sheet
 * with the lines. A fake bridge with invented data (rod Fíškovi).
 */

import { test, expect, Page } from '@playwright/test';
import { CAPS, ManagedBridge, followManaged, openOverview, overview } from './live-directions-bridge';

const MANY = ['directions.edit', 'directions.order', 'queue.page', 'queue.search', 'queue.kind', 'queue.next', 'queue.kinds', 'queue.ownNext'];

/**
 * 60 tasks up next (T0501–T0560): two put up next by hand and a third story of the Fíšeks first, every fifth one
 * a verification at the parish of Zálesná (G0002 every tenth, else G0001), the rest registers of Smrkov; one
 * verification set aside.
 */
function queue(): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (let i = 1; i <= 60; i++) {
        const id = `T${String(500 + i).padStart(4, '0')}`;
        if (i <= 3) out.push({ id, text: `Vyprávění o Fíškových ${i}`, state: 'next', research: 'G0001', taskKind: 'story', ...(i <= 2 ? { own: 'next' } : {}) });
        else if (i % 5 === 0) {
            out.push({ id, text: `Ověřit křest Hrabaňáka, fara Zálesná ${i}`, state: 'next', research: i % 10 === 0 ? 'G0002' : 'G0001', taskKind: 'verify' });
        } else out.push({ id, text: `Matriky Smrkov ${i}`, state: 'next', research: 'G0001', taskKind: 'records' });
    }
    out.push({ id: 'T0600', text: 'Ověřit sňatek Hrabaňáka, fara Zálesná', state: 'parked', research: 'G0001', taskKind: 'verify' });
    return out;
}

const follow = (page: Page, size?: { width: number; height: number }): Promise<ManagedBridge> =>
    followManaged(page, { features: MANY, queue: queue(), paged: true, ...(size ? { size } : {}) });

const head = (page: Page) => overview(page).locator('.live-section__head[aria-controls="ov-sec-queue"]');
const filterBtn = (page: Page) => overview(page).locator('.queue-filter-row .queue-filter-btn');
const pop = (page: Page) => page.locator('#queue-filter-pop');
const popChip = (page: Page, group: string, sel: string) => pop(page).locator(`[data-group="${group}"] ${sel}`);
const tag = (page: Page, sel: string) => overview(page).locator(`.queue-filter-row .queue-filter-tag${sel}`);
const lineChip = (page: Page, id: string) => overview(page).locator(`.research-overview__queue-filters [data-direction="${id}"]`);
const rows = (page: Page) => overview(page).locator('#ov-sec-queue .live-queue > .live-queue-row[data-task]');
const lastRead = (b: ManagedBridge) => b.queueReads.at(-1);

async function unfold(page: Page): Promise<void> {
    await expect(head(page)).toBeVisible();
    if (await head(page).getAttribute('aria-expanded') === 'false') await head(page).click();
    await expect(head(page)).toHaveAttribute('aria-expanded', 'true');
}

async function noSideways(page: Page): Promise<void> {
    expect(await overview(page).evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}

test.describe('the Queue\'s filter by tags (queue.kinds)', () => {
    test('1440: two kinds at once, the counts of the list, lines as toggles, the state, nothing matching', async ({ page }) => {
        const b = await follow(page, { width: 1440, height: 900 });
        await openOverview(page);
        await unfold(page);
        await filterBtn(page).click();
        // Several kinds at once: no "one at a time", the chips toggles.
        await expect(popChip(page, 'kinds', '.queue-filter-pop__one')).toHaveCount(0);
        await expect(popChip(page, 'kinds', '.research-overview__filter')).toHaveText(['Verification 12', 'Registers 45', 'Stories 3']);
        await expect(popChip(page, 'state', '.research-overview__filter')).toHaveText(['Up next 2', 'Parked 1']);
        await popChip(page, 'kinds', '[data-task-kind="verify"]').click();
        await popChip(page, 'kinds', '[data-task-kind="story"]').click();
        await expect.poll(() => lastRead(b)).toBe('count=50&kind=verify%2Cstory');
        await expect(popChip(page, 'kinds', '[data-task-kind="story"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(popChip(page, 'kinds', '[data-task-kind="verify"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(rows(page)).toHaveCount(16);
        // The kinds' counts of the list (each under the other tags, never under the kinds picked).
        await expect(popChip(page, 'kinds', '.research-overview__filter')).toHaveText(['Verification 13', 'Registers 45', 'Stories 3']);
        await page.keyboard.press('Escape');
        await expect(filterBtn(page)).toHaveText(/Filter · 2/);
        await expect(overview(page).locator('.queue-filter-row .queue-filter-tag')).toHaveText(['Verification×', 'Stories×']);
        await noSideways(page);

        // Two lines at once: toggles, "or"; their counts under the kinds picked.
        await expect(lineChip(page, 'G0001')).toHaveAttribute('aria-pressed', 'false');
        await expect(lineChip(page, 'G0002')).toHaveText(/ 6$/);
        await lineChip(page, 'G0002').click();
        await expect.poll(() => lastRead(b)).toBe('count=50&research=G0002&kind=verify%2Cstory');
        await lineChip(page, 'G0001').click();
        await expect.poll(() => lastRead(b)).toBe('count=50&research=G0001%2CG0002&kind=verify%2Cstory');
        await expect(lineChip(page, 'G0001')).toHaveAttribute('aria-pressed', 'true');
        await expect(lineChip(page, 'G0002')).toHaveAttribute('aria-pressed', 'true');
        await expect(lineChip(page, 'all')).toHaveAttribute('aria-pressed', 'false');
        await lineChip(page, 'all').click();
        await expect(lineChip(page, 'all')).toHaveAttribute('aria-pressed', 'true');
        await expect(lineChip(page, 'G0001')).toHaveAttribute('aria-pressed', 'false');
        // Every line again: the list of the kinds alone, read before (kept, not read anew).
        await expect(rows(page)).toHaveCount(16);
        expect(b.queueReads).toContain('count=50&kind=verify%2Cstory');

        // The state, one at a time: Parked, then nothing of Stories parked.
        await filterBtn(page).click();
        await popChip(page, 'state', '[data-queue-state="parked"]').click();
        await expect.poll(() => lastRead(b)).toBe('count=50&state=parked&kind=verify%2Cstory');
        await expect(rows(page)).toHaveCount(1);
        await expect(popChip(page, 'state', '[data-queue-state="parked"]')).toHaveAttribute('aria-checked', 'true');
        await popChip(page, 'kinds', '[data-task-kind="verify"]').click();
        await expect.poll(() => lastRead(b)).toBe('count=50&state=parked&kind=story');
        await page.keyboard.press('Escape');
        const empty = overview(page).locator('#ov-sec-queue li.live-queue-state');
        await expect(empty).toContainText('No task matches the filter.');
        await empty.locator('[data-do="filter-clear"]').click();
        await expect(overview(page).locator('.queue-filter-row .queue-filter-tag')).toHaveCount(0);
        await expect(filterBtn(page)).toHaveText(/^Filter▾$/);
        await expect(rows(page).first()).toBeVisible();
    });

    test('a row\'s tags filter: its kind, "up next", its line; the overview closed ends the filter', async ({ page }) => {
        const b = await follow(page);
        await openOverview(page);
        await unfold(page);
        const kindTag = rows(page).filter({ hasText: 'Matriky Smrkov 4' }).locator('button.live-queue-kind');
        await expect(kindTag).toHaveText('Registers');
        await expect(kindTag).toHaveAttribute('title', 'Filter: Registers');
        await kindTag.click();
        await expect.poll(() => lastRead(b)).toBe('count=50&kind=records');
        await expect(tag(page, '[data-task-kind="records"]')).toBeVisible();
        // Its × beside "Filter ▾": the whole queue again (the status's window, nothing read), the focus on the button.
        await tag(page, '[data-task-kind="records"]').click();
        await expect(overview(page).locator('.queue-filter-row .queue-filter-tag')).toHaveCount(0);
        await expect(filterBtn(page)).toBeFocused();
        // "Up next" from a row: the tasks put up next by hand only (own=next).
        const next = rows(page).first().locator('button.research-queue__tag-next');
        await expect(next).toHaveAttribute('title', 'Filter: Up next');
        await next.click();
        await expect.poll(() => lastRead(b)).toBe('count=50&own=next');
        await expect(rows(page)).toHaveCount(2);
        await expect(tag(page, '[data-queue-state="next-own"]')).toHaveText('Up next×');
        // Its line: the line's chip picked.
        await rows(page).first().locator('button.research-overview__dir').click();
        await expect.poll(() => lastRead(b)).toBe('count=50&research=G0001&own=next');
        await expect(lineChip(page, 'G0001')).toHaveAttribute('aria-pressed', 'true');

        // The overview closed and opened again: no filter.
        await page.evaluate(() => window.Strom.UI.closeResearchOverview());
        await openOverview(page);
        await unfold(page);
        await expect(overview(page).locator('.queue-filter-row .queue-filter-tag')).toHaveCount(0);
        await expect(filterBtn(page)).toHaveText(/^Filter▾$/);
    });

    test('a phone of 390: the filter\'s sheet with the lines as toggles, Show n tasks, Clear filter; nothing sideways', async ({ page }) => {
        const b = await follow(page, { width: 390, height: 844 });
        await page.locator('#live-panel .live-panel-toggle').click();
        await expect(overview(page)).toHaveClass(/research-overview--sheet/);
        await unfold(page);
        await expect(overview(page).locator('.research-overview__queue-filters')).toBeHidden();
        await filterBtn(page).click();
        await expect(pop(page)).toHaveClass(/queue-filter-pop--sheet/);
        await expect(pop(page).locator('.queue-filter-pop__head')).toContainText('Filter');
        await popChip(page, 'lines', '[data-direction="G0002"]').click();
        await expect.poll(() => lastRead(b)).toBe('count=50&research=G0002');
        await popChip(page, 'kinds', '[data-task-kind="verify"]').click();
        await expect.poll(() => lastRead(b)).toBe('count=50&research=G0002&kind=verify');
        await expect(popChip(page, 'lines', '[data-direction="G0002"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(pop(page).locator('[data-do="filter-show"]')).toHaveText('Show 6 tasks');
        expect(await pop(page).evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
        await pop(page).locator('[data-do="filter-done"]').click();
        await expect(pop(page)).toHaveCount(0);
        // On a phone the line picked stands beside the button too.
        await expect(filterBtn(page)).toHaveText(/Filter · 2/);
        await expect(rows(page)).toHaveCount(6);
        await noSideways(page);
        await filterBtn(page).click();
        await pop(page).locator('.queue-filter-pop__foot [data-do="filter-clear"]').click();
        // The whole queue again (the status's window, nothing read): every line, no kind.
        await expect(popChip(page, 'kinds', '[data-task-kind="verify"]')).toHaveAttribute('aria-pressed', 'false');
        await expect(popChip(page, 'lines', '[data-direction="all"]')).toHaveAttribute('aria-pressed', 'true');
        await pop(page).locator('[data-do="filter-done"]').click();
        await expect(overview(page).locator('.queue-filter-row .queue-filter-tag')).toHaveCount(0);
    });

    test('a phone of 390 narrowed to a branch: its chip stays, the lines are in the filter\'s sheet, a line picked replaces it', async ({ page }) => {
        const branches = [{ id: 'B-P0031', person: 'P0031', via: { person: 'P0012', rel: 'sibling' }, nearest: 'G0001', tasks: 12, persons: 4,
            samples: [], mode: 'occasional', own: false }];
        // Every fifth task of the branch.
        const q = queue().map((t, i) => (i % 5 === 1 ? { ...t, branch: 'B-P0031' } : t));
        const b = await followManaged(page, { features: [...MANY, 'offLine.branches'], caps: { ...CAPS, offLineBranches: true }, queue: q, paged: true, size: { width: 390, height: 844 },
            offLine: { mode: 'occasional', own: false, share: 10, suggest: true, tasks: 12, queued: 12, ownTasks: 0, branches } });
        await page.locator('#live-panel .live-panel-toggle').click();
        await expect(overview(page)).toHaveClass(/research-overview--sheet/);
        await page.evaluate(() => (window.Strom.UI as unknown as { showBranchTasks: (id: string) => void }).showBranchTasks('B-P0031'));
        await expect(overview(page).locator('.research-offline__chip')).toBeVisible();
        await expect(rows(page)).toHaveCount(12);
        await expect(filterBtn(page)).toBeVisible();
        await filterBtn(page).click();
        await expect(pop(page)).toHaveClass(/queue-filter-pop--sheet/);
        // The lines in the sheet beside the branch's narrowing, none of them picked.
        await expect(popChip(page, 'lines', '[data-direction="G0002"]')).toBeVisible();
        await expect(pop(page).locator('[data-group="lines"] [aria-pressed="true"], [data-group="lines"] [aria-checked="true"]')).toHaveCount(0);
        await popChip(page, 'lines', '[data-direction="G0002"]').click();
        await expect.poll(() => lastRead(b)).toBe('count=50&research=G0002');
        await pop(page).locator('[data-do="filter-done"]').click();
        await expect(overview(page).locator('.research-offline__chip')).toHaveCount(0);
        await noSideways(page);
    });
});

test.describe('German: the tags picked stay readable (N3 of 3.38.0)', () => {
    test.use({ locale: 'de-DE' });
    for (const size of [{ width: 390, height: 844, name: 'a phone of 390' }, { width: 1024, height: 768, name: 'a tablet' }]) {
        test(`${size.name}: two kinds picked, each tag's word whole beside its ×, nothing sideways`, async ({ page }) => {
            await follow(page, size);
            if (size.width <= 640) {
                await page.locator('#live-panel .live-panel-toggle').click();
                await expect(overview(page)).toHaveClass(/research-overview--sheet/);
            } else await openOverview(page);
            await unfold(page);
            await filterBtn(page).click();
            await popChip(page, 'kinds', '[data-task-kind="verify"]').click();
            await popChip(page, 'kinds', '[data-task-kind="story"]').click();
            const done = pop(page).locator('[data-do="filter-done"]');
            if (await done.count()) await done.click();
            else await page.keyboard.press('Escape');
            await expect(pop(page)).toHaveCount(0);
            const tags = overview(page).locator('.queue-filter-row .queue-filter-tag');
            await expect(tags).toHaveCount(2);
            for (const t of await tags.all()) {
                const label = t.locator('.queue-filter-tag__label');
                const fit = await label.evaluate(n => ({ w: n.clientWidth, sw: n.scrollWidth }));
                expect(fit.w).toBeGreaterThan(0);
                expect(fit.sw).toBeLessThanOrEqual(fit.w + 1);
                const box = (await t.boundingBox())!;
                expect(box.x + box.width).toBeLessThanOrEqual(size.width);
            }
            await noSideways(page);
        });
    }
});
