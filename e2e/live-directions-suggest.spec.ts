import { test, expect, Page } from '@playwright/test';
import { CAPS, GED, UUID, ago, directionRow, directionWrites, followManaged, launchedLinks, openOverview, overview } from './live-directions-bridge.js';

/**
 * Suggested directions (spec 183 §1–§3) through the research's bridge: the
 * folded row "Suggested directions (N)" last in the Directions section (none
 * without `directions.suggest`), unfolded with the research's suggestions
 * (name, person, why, estimate, the ancestors without parents in a title),
 * Create (the direction last and lit, the toast to work on it), ✕ with Undo,
 * a direction already there (Show it), one no longer suggested, and Edit and
 * create… (the form filled in, "From the suggestion: …"). No mark anywhere.
 * Then (§4–§6): the closed ones under the list with Back to the suggestions,
 * one come back by itself with what grew, a grown branch's suggestion and its
 * item in Awaiting action as one proposal, and Create all… (a preview, one
 * already running skipped, one by one, a partial refusal kept in the window,
 * the toast without Undo). Invented data only (the Fíškovi of Smrkov).
 */

const FEATURES = ['directions.suggest'];
const SUGGEST = {
    at: '2026-12-13T10:00:00Z', head: 'h1', rev: 'r1', closed: 0, againDays: 30,
    items: [
        { id: 'S-A-P0050', type: 'ends', person: 'P0050', direction: 'ancestors',
            why: { ends: 4, gens: [3, 4] }, people: ['P0001', 'P0002', 'P0099'], estimate: { tasks: 6 } },
        { id: 'S-A-P0001', type: 'ends', person: 'P0001', direction: 'ancestors', name: 'Předci: Josef Fíšek',
            why: { ends: 1, gens: [2, 2] }, people: ['P0001'], estimate: { tasks: 1 } },
    ],
};

const section = (page: Page) => overview(page).locator('.research-directions--managed');
const toggle = (page: Page) => overview(page).locator('[data-suggest="toggle"]');
const suggestion = (page: Page, id: string) => overview(page).locator(`.research-suggest[data-suggestion="${id}"]`);
const writesOf = async (b: Awaited<ReturnType<typeof followManaged>>) => directionWrites(b).map(w => [w.path, w.body]);

async function unfold(page: Page): Promise<void> {
    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
}

test.describe('suggested directions', () => {
    test('without directions.suggest: no row, whatever the status carries', async ({ page }) => {
        await followManaged(page, { suggest: SUGGEST });
        await openOverview(page);
        await expect(directionRow(page, 'G0001')).toBeVisible();
        await expect(toggle(page)).toHaveCount(0);
        await expect(overview(page).locator('.research-suggest')).toHaveCount(0);
    });

    test('folded last in the section; unfolded: the sentence and each suggestion with its person, why and estimate, no mark', async ({ page }) => {
        await followManaged(page, { features: FEATURES, suggest: SUGGEST });
        await openOverview(page);
        await expect(toggle(page)).toHaveText(/Suggested directions \(2\)/);
        await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
        // Last in the section, after the ended ones.
        const last = section(page).locator('.research-directions__list > *').last();
        await expect(last).toHaveAttribute('data-suggest', 'toggle');
        await expect(overview(page).locator('.research-suggest')).toHaveCount(0);
        await unfold(page);
        await expect(toggle(page)).toBeFocused();
        await expect(overview(page).locator('.research-suggest__intro')).toHaveText(/The research suggests them from the tree's data/);
        await expect(overview(page).locator('.research-suggest__list [role="listitem"]')).toHaveCount(2);
        const first = suggestion(page, 'S-A-P0050');
        // Without the research's name: as the form names it.
        await expect(first.locator('.research-direction__name')).toHaveText('Ancestors: Marie Fíšková');
        await expect(first.locator('.research-direction__icon')).toHaveText('↑');
        await expect(first.locator('.live-person-link')).toHaveText('Marie Fíšková');
        await expect(first.locator('.research-offline__years')).toHaveText('* 1871');
        await expect(first.locator('.research-suggest__why')).toHaveAttribute('title', 'Without parents: Josef Fíšek, Anna Svobodová and 2 more');
        // The range keeps its word joiners around the dash (it never breaks).
        await expect(first.locator('.research-suggest__why')).toContainText('4 ancestors without parents, generations 3\u2060–\u20604');
        await expect(first.locator('.research-suggest__estimate')).toHaveText('about 6 tasks');
        await expect(first).toHaveAttribute('aria-label', 'Suggested direction of ancestors, Ancestors: Marie Fíšková, 4 ancestors without parents, generations\u00a03\u2060–\u20604');
        await expect(first.locator('.research-suggest__close')).toHaveAttribute('aria-label', 'Close the suggestion Ancestors: Marie Fíšková');
        const second = suggestion(page, 'S-A-P0001');
        await expect(second.locator('.research-direction__name')).toHaveText('Předci: Josef Fíšek');
        await expect(second.locator('.research-suggest__why')).toContainText('1 ancestor without parents, generation 2');
        await expect(second.locator('.research-suggest__estimate')).toHaveText('about 1 task');
        // No mark: the actions stay in the app or go through the bridge.
        await expect(overview(page).locator('.research-suggest__list .research-open-mark, .research-suggest__list .research-ai-badge')).toHaveCount(0);
        await expect(first.locator('.research-suggest__create')).toHaveText('Create');
        await expect(first.locator('.research-suggest__edit')).toHaveText('Edit and create…');
        // The person's link shows them in the tree; folding again hides the list.
        await toggle(page).click();
        await expect(overview(page).locator('.research-suggest')).toHaveCount(0);
    });

    test('Create: the direction with the suggestion, last and lit, the toast to work on it; the suggestion gone', async ({ page }) => {
        const b = await followManaged(page, { features: FEATURES, suggest: SUGGEST });
        await openOverview(page);
        await unfold(page);
        await suggestion(page, 'S-A-P0050').locator('.research-suggest__create').click();
        await expect.poll(() => writesOf(b)).toEqual([['directions', {
            person: 'P0050', direction: 'ancestors', name: 'Ancestors: Marie Fíšková', suggestion: 'S-A-P0050',
        }]]);
        const row = directionRow(page, 'G0014');
        await expect(row).toBeVisible();
        await expect(row).toHaveClass(/is-new/);
        await expect(suggestion(page, 'S-A-P0050')).toHaveCount(0);
        await expect(toggle(page)).toHaveText(/Suggested directions \(1\)/);
        const toast = page.locator('.toast[data-kind="direction"]');
        await expect(toast).toContainText('Direction created · at the end of the order');
        await expect(toast.locator('.toast-action .research-ai-badge')).toHaveCount(1);
        await expect(toast.locator('.toast-action .research-open-mark')).toHaveCount(1);
        await toast.locator('.toast-action').click();
        expect(await launchedLinks(page)).toEqual([`strom-research://chat?tree=${UUID}&research=G0014`]);
    });

    test('✕ closes it at once, Undo offers it again', async ({ page }) => {
        const b = await followManaged(page, { features: FEATURES, suggest: SUGGEST });
        await openOverview(page);
        await unfold(page);
        await suggestion(page, 'S-A-P0050').locator('.research-suggest__close').click();
        await expect(suggestion(page, 'S-A-P0050')).toHaveCount(0);
        await expect(toggle(page)).toHaveText(/Suggested directions \(1\)/);
        // The focus goes on to the next suggestion's Create.
        await expect(suggestion(page, 'S-A-P0001').locator('.research-suggest__create')).toBeFocused();
        await expect.poll(() => writesOf(b)).toEqual([['directions/suggest/S-A-P0050', { do: 'close' }]]);
        const toast = page.locator('.toast[data-kind="direction"]');
        await expect(toast).toContainText('Suggestion closed. It comes back only when the branch changes.');
        await toast.locator('.toast-action', { hasText: 'Undo' }).click();
        await expect.poll(() => writesOf(b)).toEqual([
            ['directions/suggest/S-A-P0050', { do: 'close' }], ['directions/suggest/S-A-P0050', { do: 'reopen' }],
        ]);
        await expect(toast).toContainText('The suggestion is back among the suggestions');
        await expect(suggestion(page, 'S-A-P0050')).toBeVisible();
        await expect(toggle(page)).toHaveText(/Suggested directions \(2\)/);
    });

    test('a direction already there: its name with Show it; one no longer suggested: said in its place', async ({ page }) => {
        const b = await followManaged(page, { features: FEATURES, suggest: SUGGEST });
        await openOverview(page);
        await unfold(page);
        b.replies.push({ status: 409, body: { error: 'directions.exists', existing: { id: 'G0004', name: 'Předci: Anna Svobodová', state: 'paused' } } });
        const first = suggestion(page, 'S-A-P0050');
        await first.locator('.research-suggest__create').click();
        const problem = first.locator('.research-direction__problem');
        await expect(problem).toContainText('The direction Předci: Anna Svobodová is paused.');
        await problem.locator('[data-do="show"]').click();
        await expect(directionRow(page, 'G0004')).toHaveClass(/is-open/);

        b.replies.push({ status: 404, body: { error: 'not suggested', code: 'suggest.none' } });
        await suggestion(page, 'S-A-P0001').locator('.research-suggest__close').click();
        await expect(overview(page).locator('.research-suggest__gone')).toHaveText('The suggestion no longer applies: the tree has changed meanwhile.');
        await expect(suggestion(page, 'S-A-P0001')).toHaveCount(0);
        await expect(page.locator('.toast[data-kind="direction"]')).toHaveCount(0);
    });

    test('busy: "Creating…" in the row, tried once more after 3 s, then said there with Try again', async ({ page }) => {
        await page.clock.install();
        const b = await followManaged(page, { features: FEATURES, suggest: SUGGEST });
        await openOverview(page);
        await unfold(page);
        const busy = { status: 503, body: { error: 'research.busy' }, headers: { 'Retry-After': '3' } };
        b.replies.push(busy, busy);
        const first = suggestion(page, 'S-A-P0050');
        await first.locator('.research-suggest__create').click();
        await expect(first.locator('.research-suggest__acts')).toContainText('Creating…');
        await expect(first.locator('.research-suggest__edit')).toHaveClass(/is-held/);
        await expect(first.locator('.research-suggest__close')).toHaveClass(/is-held/);
        await expect.poll(() => directionWrites(b).length).toBe(1);
        await page.clock.runFor(3000);
        await expect.poll(() => directionWrites(b).length).toBe(2);
        const problem = first.locator('.research-direction__problem');
        await expect(problem).toContainText('Not saved, the research is busy.');
        await expect(problem).toHaveClass(/is-warn/);
        await problem.locator('[data-do="retry"]').click();
        await expect(directionRow(page, 'G0014')).toBeVisible();
        await expect(suggestion(page, 'S-A-P0050')).toHaveCount(0);
    });

    test('Edit and create…: the form with its person, kind and name, "From the suggestion"; sent with the suggestion', async ({ page }) => {
        const b = await followManaged(page, { features: FEATURES, suggest: SUGGEST });
        await openOverview(page);
        await unfold(page);
        await suggestion(page, 'S-A-P0001').locator('.research-suggest__edit').click();
        const f = page.locator('#direction-form-modal');
        await expect(f).toBeVisible();
        await expect(f.locator('#direction-form-name')).toHaveValue('Předci: Josef Fíšek');
        await expect(f.locator('.direction-form__from')).toHaveText('From the suggestion: 1 ancestor without parents, generation 2');
        await f.locator('#direction-form-submit').click();
        await expect.poll(() => writesOf(b)).toEqual([['directions', {
            person: 'P0001', direction: 'ancestors', name: 'Předci: Josef Fíšek', suggestion: 'S-A-P0001',
        }]]);
        await expect(f).toHaveCount(0);
        await expect(suggestion(page, 'S-A-P0001')).toHaveCount(0);
        await expect(page.locator('.toast[data-kind="direction"]')).toContainText('Direction created');
    });

    test('Closed (1) under the list: unfolded on demand, the closed one with its date, the sentence of coming back; Back to the suggestions', async ({ page }) => {
        const b = await followManaged(page, {
            features: FEATURES, suggest: { ...SUGGEST, closed: 1 },
            suggestClosed: [{ id: 'S-A-P0002', type: 'ends', person: 'P0002', direction: 'ancestors', why: { ends: 2, gens: [3, 3] },
                closedAt: '2026-11-02T10:00:00Z' }],
        });
        await openOverview(page);
        await unfold(page);
        const closed = overview(page).locator('[data-suggest="closed"]');
        await expect(closed).toHaveText(/Closed \(1\)/);
        await expect(closed).toHaveAttribute('aria-expanded', 'false');
        await expect(overview(page).locator('.research-suggest__closed-list')).toHaveCount(0);
        await closed.click();
        await expect(closed).toHaveAttribute('aria-expanded', 'true');
        await expect(closed).toBeFocused();
        const row = overview(page).locator('.research-suggest__closed-row[data-suggestion="S-A-P0002"]');
        await expect(row.locator('.research-direction__name')).toHaveText('Ancestors: Anna Svobodová');
        await expect(row.locator('.research-suggest__closed-at')).toHaveText(/^closed /);
        await expect(overview(page).locator('.research-suggest__closed-note'))
            .toContainText('A closed suggestion comes back by itself after 30 days at the earliest');
        const back = row.locator('[data-do="suggest-reopen"]');
        await expect(back).toHaveText('Back to the suggestions');
        await expect(back).toHaveAttribute('aria-label', 'Back to the suggestions: Ancestors: Anna Svobodová');
        await back.click();
        await expect.poll(() => writesOf(b)).toEqual([['directions/suggest/S-A-P0002', { do: 'reopen' }]]);
        await expect(suggestion(page, 'S-A-P0002')).toBeVisible();
        await expect(toggle(page)).toHaveText(/Suggested directions \(3\)/);
        await expect(page.locator('.toast[data-kind="direction"]')).toContainText('The suggestion is back among the suggestions');
        // None closed any more: the control is gone.
        await expect(closed).toHaveCount(0);
        await expect(suggestion(page, 'S-A-P0002').locator('.research-suggest__create')).toBeFocused();
    });

    test('one come back by itself says what grew since it was closed', async ({ page }) => {
        const items = [{ ...SUGGEST.items[0], back: { at: '2026-12-12T10:00:00Z', by: 'ends', was: 2, now: 5 } }, SUGGEST.items[1]];
        await followManaged(page, { features: FEATURES, suggest: { ...SUGGEST, items } });
        await openOverview(page);
        await unfold(page);
        await expect(suggestion(page, 'S-A-P0050').locator('.research-suggest__why')).toContainText('since closed: +3 ancestors without parents');
    });

    test('Create all…: what will be made first, one already running struck through and skipped; one by one; the toast without Undo', async ({ page }) => {
        // Jan Fíšek's ancestors run already (G0001): that suggestion is skipped.
        const items = [...SUGGEST.items, { id: 'S-A-P0012', type: 'ends', person: 'P0012', direction: 'ancestors', why: { ends: 2, gens: [4, 4] } }];
        const b = await followManaged(page, { features: FEATURES, suggest: { ...SUGGEST, items } });
        await openOverview(page);
        await unfold(page);
        const all = overview(page).locator('[data-suggest="all"]');
        await expect(all).toHaveText('Create all…');
        await expect(all.locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        await all.click();
        const d = page.locator('#suggest-bulk-modal');
        await expect(d.locator('h2')).toHaveText('Create directions from the suggestions');
        await expect(d.locator('.suggest-bulk__will')).toHaveText('2 directions will be created at the end of the order:');
        await expect(d.locator('.suggest-bulk__item')).toHaveCount(3);
        const skip = d.locator('.suggest-bulk__item[data-suggestion="S-A-P0012"]');
        await expect(skip).toHaveClass(/is-skip/);
        await expect(skip.locator('.suggest-bulk__why')).toHaveText('skipped – the direction Předci: Jan Fíšek is already running');
        await expect(d.locator('.direction-form__free')).toBeVisible();
        const go = d.locator('.suggest-bulk__go');
        await expect(go).toHaveText('Create 2 directions');
        await expect(go).toBeFocused();
        expect(directionWrites(b)).toEqual([]);
        await go.click();
        await expect.poll(() => writesOf(b)).toEqual([
            ['directions', { person: 'P0050', direction: 'ancestors', name: 'Ancestors: Marie Fíšková', suggestion: 'S-A-P0050' }],
            ['directions', { person: 'P0001', direction: 'ancestors', name: 'Předci: Josef Fíšek', suggestion: 'S-A-P0001' }],
        ]);
        await expect(d).toHaveCount(0);
        await expect(directionRow(page, 'G0014')).toHaveClass(/is-new/);
        await expect(directionRow(page, 'G0015')).toHaveClass(/is-new/);
        const toast = page.locator('.toast[data-kind="direction"]');
        await expect(toast).toContainText('2 directions created · at the end of the order · 1 skipped');
        await expect(toast.locator('.toast-action')).toHaveCount(0);
        await expect(toggle(page)).toHaveText(/Suggested directions \(1\)/);
        // One left: no Create all….
        await expect(all).toHaveCount(0);
    });

    test('Create all…: one refused stays in the window with why, Try again sends only it; Escape and Cancel send nothing', async ({ page }) => {
        const b = await followManaged(page, { features: FEATURES, suggest: SUGGEST });
        await openOverview(page);
        await unfold(page);
        const all = overview(page).locator('[data-suggest="all"]');
        const d = page.locator('#suggest-bulk-modal');
        await all.click();
        await page.keyboard.press('Escape');
        await expect(d).toHaveCount(0);
        await expect(all).toBeFocused();
        await all.click();
        await d.locator('.suggest-bulk__cancel').click();
        await expect(d).toHaveCount(0);
        expect(directionWrites(b)).toEqual([]);

        await all.click();
        // The research does not know the first one's person; the second goes on.
        b.replies.push({ status: 404, body: { error: 'directions.person' } });
        await d.locator('.suggest-bulk__go').click();
        await expect.poll(() => directionWrites(b).length).toBe(2);
        await expect(d.locator('.suggest-bulk__will')).toHaveText('1 direction created. These were not:');
        await expect(d.locator('.suggest-bulk__item')).toHaveCount(1);
        const left = d.locator('.suggest-bulk__item[data-suggestion="S-A-P0050"]');
        await expect(left.locator('.suggest-bulk__why')).toHaveClass(/is-refused/);
        await expect(left.locator('.suggest-bulk__why')).toContainText('The direction was not created');
        await expect(d.locator('.suggest-bulk__cancel')).toHaveText('Close');
        await expect(d.locator('.suggest-bulk__go')).toHaveText('Try again');
        // The one made is in the list already, the suggestion gone.
        await expect(directionRow(page, 'G0014')).toBeVisible();
        await expect(suggestion(page, 'S-A-P0001')).toHaveCount(0);
        await d.locator('.suggest-bulk__go').click();
        await expect.poll(() => writesOf(b)).toEqual([
            ['directions', { person: 'P0050', direction: 'ancestors', name: 'Ancestors: Marie Fíšková', suggestion: 'S-A-P0050' }],
            ['directions', { person: 'P0001', direction: 'ancestors', name: 'Předci: Josef Fíšek', suggestion: 'S-A-P0001' }],
            ['directions', { person: 'P0050', direction: 'ancestors', name: 'Ancestors: Marie Fíšková', suggestion: 'S-A-P0050' }],
        ]);
        await expect(d).toHaveCount(0);
        await expect(page.locator('.toast[data-kind="direction"]')).toContainText('2 directions created · at the end of the order');
        await expect(overview(page).locator('.research-suggest')).toHaveCount(0);
    });
});

/**
 * A grown branch is one proposal in two places (spec 183 §5): its suggestion
 * among the suggested directions and its item in Awaiting action. Taken in
 * one, it leaves the other at once.
 */
test.describe('a grown branch: the suggestion and Awaiting action', () => {
    const GED_BRANCH = GED.replace('0 @F0001@ FAM', [
        '0 @P0031@ INDI', '1 NAME Alois /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 1868', '1 REFN P0031', '0 @F0001@ FAM',
    ].join('\n'));
    const BRANCH = { id: 'B-P0031', person: 'P0031', via: { person: 'P0012', rel: 'sibling' }, nearest: 'G0001', tasks: 14, persons: 6,
        samples: [{ id: 'T0412', text: 'Sňatek Aloise Fíška, Vídeň 1894' }], mode: 'occasional', own: false, grows: true };
    const OFF_LINE = { mode: 'occasional', own: false, share: 10, suggest: true, tasks: 24, queued: 21, ownTasks: 0, branches: [BRANCH] };
    const GROWING = {
        id: 'W-B-P0031', kind: 'branch', branch: 'B-P0031', person: 'P0031', research: 'G0001', tasks: 14, persons: 6,
        at: ago(30), what: 'Větev Alois Fíšek roste', on: 'user',
    };
    const BRANCH_SUGGEST = {
        ...SUGGEST,
        items: [{ id: 'S-B-P0031', type: 'branch', person: 'P0031', direction: 'descendants', branch: 'B-P0031', waiting: 'W-B-P0031',
            why: { tasks: 14, persons: 6, nearest: 'G0001' } }, SUGGEST.items[0]],
    };
    const follow = (page: Page) => followManaged(page, {
        caps: { ...CAPS, offLineBranches: true }, features: [...FEATURES, 'offLine.branches'], offLine: OFF_LINE, ged: GED_BRANCH,
        waiting: [GROWING], suggest: BRANCH_SUGGEST,
    });
    const waitingItem = (page: Page) => overview(page).locator('.research-overview__waiting-item[data-id="W-B-P0031"]');

    test('Create on the suggestion: the direction from the branch, its item in Awaiting action gone at once', async ({ page }) => {
        const b = await follow(page);
        await openOverview(page);
        await expect(waitingItem(page)).toBeVisible();
        await unfold(page);
        await expect(suggestion(page, 'S-B-P0031').locator('.research-suggest__why')).toContainText('branch outside the directions: 14 tasks, +6 people');
        await suggestion(page, 'S-B-P0031').locator('.research-suggest__create').click();
        await expect.poll(() => writesOf(b)).toEqual([['directions', {
            person: 'P0031', direction: 'descendants', name: 'Descendants: Alois Fíšek', suggestion: 'S-B-P0031', branch: 'B-P0031',
        }]]);
        await expect(suggestion(page, 'S-B-P0031')).toHaveCount(0);
        await expect(waitingItem(page)).toHaveCount(0);
        await expect(page.locator('.toast[data-kind="direction"]')).toContainText('Direction created');
        // The next status says the same: it does not come back.
        await expect.poll(() => b.statusAsks).toBeGreaterThan(1);
        await expect(waitingItem(page)).toHaveCount(0);
    });

    test('✕ on the suggestion is "keep" in Awaiting action; the answer there takes the suggestion away', async ({ page }) => {
        const b = await follow(page);
        await openOverview(page);
        await unfold(page);
        await suggestion(page, 'S-B-P0031').locator('.research-suggest__close').click();
        await expect.poll(() => writesOf(b)).toEqual([['directions/suggest/S-B-P0031', { do: 'close' }]]);
        await expect(waitingItem(page)).toHaveCount(0);
        // Undo: both back.
        await page.locator('.toast[data-kind="direction"] .toast-action', { hasText: 'Undo' }).click();
        await expect(suggestion(page, 'S-B-P0031')).toBeVisible();
        await expect.poll(() => writesOf(b)).toEqual([
            ['directions/suggest/S-B-P0031', { do: 'close' }], ['directions/suggest/S-B-P0031', { do: 'reopen' }],
        ]);
    });

    test('Leave as it is in Awaiting action: the suggestion leaves at once', async ({ page }) => {
        const b = await follow(page);
        await openOverview(page);
        await unfold(page);
        await expect(toggle(page)).toHaveText(/Suggested directions \(2\)/);
        await waitingItem(page).locator('.research-overview__waiting-row').click();
        await waitingItem(page).locator('[data-do="keep"]').click();
        await expect.poll(() => writesOf(b)).toEqual([['waiting/W-B-P0031', { do: 'keep' }]]);
        await expect(waitingItem(page)).toHaveCount(0);
        await expect(suggestion(page, 'S-B-P0031')).toHaveCount(0);
        await expect(toggle(page)).toHaveText(/Suggested directions \(1\)/);
    });
});
