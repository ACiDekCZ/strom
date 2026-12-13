import { test, expect, Page } from '@playwright/test';
import { UUID, directionRow, directionWrites, followManaged, launchedLinks, openOverview, overview } from './live-directions-bridge.js';

/**
 * Suggested directions (spec 183 §1–§3) through the research's bridge: the
 * folded row "Suggested directions (N)" last in the Directions section (none
 * without `directions.suggest`), unfolded with the research's suggestions
 * (name, person, why, estimate, the ancestors without parents in a title),
 * Create (the direction last and lit, the toast to work on it), ✕ with Undo,
 * a direction already there (Show it), one no longer suggested, and Edit and
 * create… (the form filled in, "From the suggestion: …"). No mark anywhere.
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
        await expect(first.locator('.research-suggest__why')).toContainText('4 ancestors without parents, generations 3–4');
        await expect(first.locator('.research-suggest__estimate')).toHaveText('about 6 tasks');
        await expect(first).toHaveAttribute('aria-label', 'Suggested direction of ancestors, Ancestors: Marie Fíšková, 4 ancestors without parents, generations 3–4');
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
});
