/**
 * Tree overview (spec 005): header numbers, "Where to focus", Ancestors with
 * the four grandparent lines, Life and health, Family through time, Data
 * quality, Highlights, the person choice and its memory, the remembered
 * expansion, the highlight with "Back to overview", a tree that is not open,
 * the entry points (tree actions, the tree manager and back), Czech and
 * German texts, the phone sheet, an empty tree and the opening time of a
 * 5 000-person tree. Invented names only. The statistics on the sample tree
 * are in stats.spec.ts.
 */

import { test, expect, Page, Locator } from '@playwright/test';
import { openApp } from './helpers';
import { syntheticTree } from '../src/__tests__/helpers/synthetic-tree';
import { calibrationWorkload, machineFactor, normalizedMs } from '../src/__tests__/helpers/perf-budget';

type P = Record<string, unknown>;

/**
 *        Fff
 *         |
 *   Ff ⚭ Fm        Mf
 *      |            |
 *      F     ⚭      M
 *            |
 *            R  (+ sister S)
 *
 * Fm died before she was born and before her son (two validation errors).
 * Every direct ancestor's birth is recorded, only Erik's (F) is cited.
 */
function family(): { persons: Record<string, P>; partnerships: Record<string, P>; defaultPersonId: string } {
    const persons: Record<string, P> = {};
    const add = (id: string, firstName: string, gender: 'male' | 'female', extra: P = {}): void => {
        persons[id] = {
            id, firstName, lastName: 'Lindqvist', gender, isPlaceholder: false,
            partnerships: [], parentIds: [], childIds: [], ...extra,
        };
    };
    add('fff', 'Gustav', 'male', { birthDate: '1850' });
    add('ff', 'Oskar', 'male', { birthDate: '1880' });
    add('fm', 'Elin', 'female', { birthDate: '1885', deathDate: '1870' });
    add('mf', 'Nils', 'male', { birthDate: '1890' });
    add('f', 'Erik', 'male', { birthDate: '1920', birthSourceIds: ['s1'] });
    add('m', 'Karin', 'female', { birthDate: '1925' });
    add('r', 'Anders', 'male', { birthDate: '1955' });
    add('s', 'Greta', 'female', { birthDate: '1958' });
    const partnerships: Record<string, P> = {};
    const union = (uid: string, a: string, b: string | null, children: string[]): void => {
        if (b) {
            partnerships[uid] = { id: uid, person1Id: a, person2Id: b, childIds: children, status: 'married' };
            (persons[a].partnerships as string[]).push(uid);
            (persons[b].partnerships as string[]).push(uid);
        }
        for (const c of children) {
            for (const p of [a, b].filter((x): x is string => !!x)) {
                (persons[c].parentIds as string[]).push(p);
                (persons[p].childIds as string[]).push(c);
            }
        }
    };
    union('u1', 'fff', null, ['ff']);
    union('u2', 'ff', 'fm', ['f']);
    union('u3', 'mf', null, ['m']);
    union('u4', 'f', 'm', ['r', 's']);
    return { persons, partnerships, defaultPersonId: 'r' };
}

/** Import a tree (it becomes the open one) with a person in focus; returns its id. */
async function importTree(page: Page, data: { persons: Record<string, P>; partnerships: Record<string, P>; defaultPersonId?: string }, name: string, focus?: string): Promise<string> {
    return page.evaluate(async ({ data, name, focus }) => {
        const S = window.Strom;
        const id = await S.DataManager.importAsNewTree({ ...data, sources: { s1: { id: 's1', title: 'Parish register' } } }, name);
        S.UI.updateTreeSwitcher?.();
        if (focus) S.TreeRenderer.setFocus(focus);
        await S.TreeRenderer.renderAsync();
        return id as string;
    }, { data, name, focus });
}

async function openOverview(page: Page, treeId: string, opts?: Record<string, unknown>): Promise<Locator> {
    await page.evaluate(({ treeId, opts }) => window.Strom.UI.showTreeOverview(treeId, opts), { treeId, opts });
    const dialog = page.locator('#tree-overview-modal .modal.tov');
    await expect(dialog).toBeVisible();
    return dialog;
}

/**
 * K1.5 calibration (see the test): rounds of the script workload, and the best
 * time of the whole calibration (script + DOM) on the reference machine at rest
 * (Apple M-series laptop, Chromium of Playwright); about a third of the opening.
 */
const K15_CALIBRATION_ROUNDS = 16;
const K15_CALIBRATION_REFERENCE_MS = 155;

const section = (dialog: Locator, id: string): Locator => dialog.locator(`.tov-sec[data-section="${id}"]`);

async function setup(page: Page, width = 1440, height = 900): Promise<string> {
    await page.setViewportSize({ width, height });
    await openApp(page);
    return importTree(page, family(), 'Lindqvist', 'r');
}

test.describe('tree overview', () => {
    test('header numbers, focus cards and the ancestors table @smoke', async ({ page }) => {
        const treeId = await setup(page);
        const dialog = await openOverview(page, treeId);
        await expect(dialog.locator('.tov-title')).toHaveText('Tree overview: Lindqvist');
        // 8 people, births 1850–1958, one of them (Erik) with a source.
        await expect(dialog.locator('.tov-nums')).toContainText('8 people');
        await expect(dialog.locator('.tov-nums')).toContainText('1850–1958');
        await expect(dialog.locator('.tov-nums')).toContainText('13% with a source');
        await expect(dialog.locator('.tov-root-btn')).toHaveText(/Anders Lindqvist/);

        // Where to focus: the error first, then the nearest short generation, then births without a source.
        const focus = section(dialog, 'focus');
        await expect(focus.locator('.tov-sec-head')).toHaveAttribute('aria-expanded', 'true');
        const cards = focus.locator('.tov-card');
        await expect(cards).toHaveCount(3);
        await expect(cards.nth(0)).toHaveClass(/tov-card--error/);
        await expect(cards.nth(0)).toContainText('2 errors in the data (e.g. death date is before birth date).');
        await expect(cards.nth(1)).toContainText('Great-grandparents: 1 of 8 known.');
        await expect(cards.nth(2)).toContainText('5 direct ancestors have no documented birth.');
        await expect(focus.locator('.tov-sum')).toHaveText('3 steps');

        // Ancestors: three generations, the counts and the lines.
        const anc = section(dialog, 'ancestors');
        await expect(anc.locator('.tov-sum')).toHaveText('6 ancestors · furthest generation 3');
        const rows = anc.locator('.tov-anc-row:not(.tov-anc-legend)');
        await expect(rows).toHaveCount(3);
        await expect(rows.nth(0)).toContainText('parents');
        await expect(rows.nth(0).locator('.tov-anc-ratio')).toHaveText('2 / 2');
        await expect(rows.nth(0).locator('.tov-anc-pct')).toHaveText('100%');
        await expect(rows.nth(0).locator('.tov-anc-doc')).toContainText('1');
        await expect(rows.nth(1).locator('.tov-anc-ratio')).toHaveText('3 / 4');
        await expect(rows.nth(2).locator('.tov-anc-pct')).toHaveText('13%');
        await expect(anc.locator('.tov-line[data-slot="FF"]')).toContainText('3 generations');
        await expect(anc.locator('.tov-line[data-slot="FF"]')).toContainText('Gustav Lindqvist, b. 1850');
        await expect(anc.locator('.tov-line[data-slot="FF"]')).toContainText('via Oskar Lindqvist (* 1880)');
        await expect(anc.locator('.tov-line[data-slot="MM"]')).toContainText('unknown');
        await expect(anc.getByRole('button', { name: 'Line ends (3)' })).toBeVisible();
    });

    test('Fix opens the Data issues of the tree check and Escape comes back to the overview', async ({ page }) => {
        const treeId = await setup(page);
        const dialog = await openOverview(page, treeId);
        await section(dialog, 'focus').getByRole('button', { name: 'Fix' }).click();
        await expect(page.locator('#tree-health-modal')).toBeVisible();
        // The overview stays under the report (as under the statistics), the report on its Data issues.
        await expect(page.locator('#tree-health-modal [data-kst-sec="errors"] .tov-sec-head')).toHaveAttribute('aria-expanded', 'true');
        await page.keyboard.press('Escape');
        await expect(page.locator('#tree-health-modal')).toBeHidden();
        await expect(dialog).toBeVisible();
    });

    test('line ends highlight with Next person and Back to overview at the same place', async ({ page }) => {
        const treeId = await setup(page, 1440, 600);
        const dialog = await openOverview(page, treeId);
        const scroller = dialog.locator('.tov-scroll');
        await scroller.evaluate(el => { el.scrollTop = 120; });
        const before = await scroller.evaluate(el => el.scrollTop);
        await section(dialog, 'ancestors').getByRole('button', { name: 'Line ends (3)' }).click();
        await expect(page.locator('#tree-overview-modal')).toHaveCount(0);
        const pill = page.locator('#evidence-pill');
        await expect(pill).toContainText('Line ends: 3 people');
        await expect(pill.locator('.evidence-pill-cite')).toHaveCount(0);
        await expect(page.locator('.person-card.evidence-hit')).toHaveCount(3);
        await pill.getByRole('button', { name: 'Next person ›' }).click();
        await expect(pill).toContainText('1 / 3');
        await pill.getByRole('button', { name: 'Back to overview' }).click();
        await expect(pill).toHaveCount(0);
        const again = page.locator('#tree-overview-modal .modal.tov');
        await expect(again).toBeVisible();
        await expect.poll(async () => Math.abs(await again.locator('.tov-scroll').evaluate(el => el.scrollTop) - before)).toBeLessThanOrEqual(1);
    });

    test('the gap card highlights where the missing ancestors would attach, births offer Cite', async ({ page }) => {
        const treeId = await setup(page);
        let dialog = await openOverview(page, treeId);
        await section(dialog, 'focus').locator('.tov-card[data-card="ancestorGap"]').getByRole('button', { name: 'Show in tree' }).click();
        const pill = page.locator('#evidence-pill');
        await expect(pill).toContainText('Great-grandparents: 7 missing');
        // Oskar (one parent), Elin and Nils (none).
        await expect(page.locator('.person-card.evidence-hit')).toHaveCount(3);
        await pill.locator('.evidence-pill-close').click();
        dialog = await openOverview(page, treeId);
        await section(dialog, 'focus').locator('.tov-card[data-card="birthNoSource"]').getByRole('button', { name: 'Show in tree' }).click();
        await expect(pill).toContainText('Births without a source: 5 people');
        await pill.getByRole('button', { name: 'Next person ›' }).click();
        await expect(pill.getByRole('button', { name: 'Cite' })).toBeVisible();
    });

    test('the chosen person is remembered per tree and offered in the popover', async ({ page }) => {
        const treeId = await setup(page);
        let dialog = await openOverview(page, treeId);
        await dialog.locator('.tov-root-btn').click();
        const pop = page.locator('.tov-pop');
        await expect(pop).toBeVisible();
        await expect(pop.locator('.tov-pop-row').first()).toContainText('Anders Lindqvist');
        await expect(pop.locator('.tov-pop-row').first()).toContainText('b. 1955'.replace('b. ', '* ') + ' · person in focus');
        await pop.locator('.tov-pop-search').fill('Erik');
        await pop.locator('.tov-pop-row', { hasText: 'Erik Lindqvist' }).click();
        await expect(pop).toHaveCount(0);
        await expect(dialog.locator('.tov-root-btn')).toHaveText(/Erik Lindqvist/);
        await expect(section(dialog, 'ancestors').locator('.tov-sum')).toHaveText('3 ancestors · furthest generation 2');
        // Escape closes the popover first, then the overview.
        await dialog.locator('.tov-root-btn').click();
        await expect(pop).toBeVisible();
        await expect(pop.locator('.tov-pop-row').nth(1)).toContainText('recently chosen');
        await page.keyboard.press('Escape');
        await expect(pop).toHaveCount(0);
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#tree-overview-modal')).toHaveCount(0);

        dialog = await openOverview(page, treeId);
        await expect(dialog.locator('.tov-root-btn')).toHaveText(/Erik Lindqvist/);
        expect(await page.evaluate((id) => localStorage.getItem(`overview.root.${id}`), treeId)).toBe('f');
    });

    test('expanded sections are remembered on the device', async ({ page }) => {
        const treeId = await setup(page);
        let dialog = await openOverview(page, treeId);
        const head = section(dialog, 'ancestors').locator('.tov-sec-head');
        await head.click();
        await expect(head).toHaveAttribute('aria-expanded', 'false');
        await expect(section(dialog, 'ancestors').locator('.tov-sec-body')).toBeHidden();
        // The summary stays.
        await expect(section(dialog, 'ancestors').locator('.tov-sum')).toHaveText('6 ancestors · furthest generation 3');
        await dialog.locator('.tov-foot').getByRole('button', { name: 'Close' }).click();
        dialog = await openOverview(page, treeId);
        await expect(section(dialog, 'ancestors').locator('.tov-sec-head')).toHaveAttribute('aria-expanded', 'false');
        await expect(section(dialog, 'focus').locator('.tov-sec-head')).toHaveAttribute('aria-expanded', 'true');
        await section(dialog, 'ancestors').locator('.tov-sec-head').click();
        await expect(section(dialog, 'ancestors').locator('.tov-anc-row').first()).toBeVisible();
        expect(JSON.parse(await page.evaluate(() => localStorage.getItem('overview.open') ?? '[]')).sort()).toEqual(['ancestors', 'focus']);
    });

    test('Data quality: consistency, completeness, missing evidence, structure and quick actions', async ({ page }) => {
        const treeId = await setup(page);
        const dialog = await openOverview(page, treeId, { section: 'quality', scroll: true });
        const quality = section(dialog, 'quality');
        await expect(quality).toHaveAttribute('data-ready', 'true');
        // Whole tree: no mark in the head; only the ancestor rows of Missing evidence carry one.
        await expect(quality.locator('.tov-sec-head .tov-mark')).toHaveCount(0);
        await expect(quality.locator('.tov-mark')).toHaveCount(2);
        await expect(quality.locator('.tov-sum .tov-sum-err')).toHaveText('2 errors');
        // Consistency: the validation dialog's summary sentence, the most serious findings first,
        // names lead to the person.
        await expect(quality.locator('.tov-summary')).toHaveText(/^2 errors[,.]/);
        await expect(quality.locator('.tov-finding').first()).toHaveClass(/tov-finding--error/);
        // In the validation dialog's group order: "Child born after mother's death" (Erik, Elin) first.
        await expect(quality.locator('.tov-finding').first().locator('.tov-link').first()).toHaveText('Erik Lindqvist');
        // Completeness: every birth date, no birthplace (low); the share with a source is the
        // header's number ("13% with a source") and is not repeated here.
        await expect(quality.locator('.tov-comp-row[data-field="birthDate"] .tov-comp-pct')).toHaveText('100%');
        await expect(quality.locator('.tov-comp-row[data-field="birthPlace"] .tov-comp-fill')).toHaveClass(/is-low/);
        await expect(quality.locator('.tov-comp-row')).toHaveCount(4);
        await expect(quality.locator('.tov-comp-row[data-field="source"]')).toHaveCount(0);
        await expect(quality.locator('[data-block="certainty"]')).toHaveCount(0); // not a research tree
        // Counted among the deceased only, and the label says so (a tooltip is not seen on touch).
        await expect(quality.locator('.tov-comp-row[data-field="deathDate"] .tov-comp-label')).toHaveText('Date of death (deceased)');
        // Where evidence is missing: people without a source in the whole tree (with the
        // header's "13% with a source" all 8 people), births and line ends among the chosen
        // person's 6 direct ancestors, those two rows marked ◉.
        const evidence = quality.locator('[data-block="evidence"]');
        await expect(evidence.locator('.tov-ev-row[data-evidence="noSource"] .tov-ev-count')).toHaveText('7 of 8');
        await expect(evidence.locator('.tov-ev-row[data-evidence="noSource"] .tov-mark')).toHaveCount(0);
        await expect(evidence.locator('.tov-ev-row[data-evidence="birthNoSource"] .tov-ev-count')).toHaveText('5 of 6 ancestors');
        await expect(evidence.locator('.tov-ev-row[data-evidence="lineEnds"] .tov-ev-count')).toHaveText('3 of 6 ancestors');
        await expect(evidence.locator('.tov-ev-row[data-evidence="birthNoSource"] .tov-mark')).toHaveAttribute('aria-label', 'Calculated from the selected person');
        await expect(evidence.locator('.tov-ev-row[data-evidence="lineEnds"] .tov-mark')).toHaveCount(1);
        // Another person: the ancestor rows follow, the whole-tree row stays.
        await dialog.locator('.tov-root-btn').click();
        await page.locator('.tov-pop .tov-pop-search').fill('Erik');
        await page.locator('.tov-pop-row', { hasText: 'Erik' }).click();
        await expect(evidence.locator('.tov-ev-row[data-evidence="birthNoSource"] .tov-ev-count')).toHaveText('3 of 3 ancestors');
        await expect(evidence.locator('.tov-ev-row[data-evidence="lineEnds"] .tov-ev-count')).toHaveText('2 of 3 ancestors');
        await expect(evidence.locator('.tov-ev-row[data-evidence="noSource"] .tov-ev-count')).toHaveText('7 of 8');
        // Births without a source of Erik's ancestors: the highlight with Cite.
        await evidence.locator('[data-kind="birthNoSource"]').click();
        await expect(page.locator('#evidence-pill')).toContainText('Births without a source: 3 people');
        await page.locator('#evidence-pill').getByRole('button', { name: 'Back to overview' }).click();
        await expect(section(page.locator('#tree-overview-modal'), 'quality')).toHaveAttribute('data-ready', 'true');
        // Structure: one family; the quick actions (nothing to clean up: disabled).
        await expect(quality.locator('[data-block="structure"] .tov-struct-line')).toHaveText('4 unions. All people are connected into one family.');
        // Their names (Validation details carries its working words, hidden, from the start: §1.2).
        await expect.poll(() => quality.locator('[data-block="actions"] .tov-btn').evaluateAll(bs =>
            bs.map(b => ((b.querySelector('.b-idle') ?? b).textContent ?? '').trim())))
            .toEqual(['Data issues ›', 'Clean up orphaned places (0)', 'Split into families']);
        await expect(quality.getByRole('button', { name: 'Clean up orphaned places (0)' })).toBeDisabled();
        // People without a source: the highlight with Cite.
        await evidence.locator('[data-kind="noSource"]').click();
        const pill = page.locator('#evidence-pill');
        await expect(pill).toContainText('People without a source: 7 people');
        await pill.getByRole('button', { name: 'Next person ›' }).click();
        await expect(pill.getByRole('button', { name: 'Cite' })).toBeVisible();
        await pill.getByRole('button', { name: 'Back to overview' }).click();
        await expect(section(page.locator('#tree-overview-modal'), 'quality').locator('.tov-sec-head')).toHaveAttribute('aria-expanded', 'true');
    });

    test('Data quality: unconnected parts, Separate returns to the overview', async ({ page }) => {
        const data = family();
        data.persons.x = { id: 'x', firstName: 'Ida', lastName: 'Berg', gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] };
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        const treeId = await importTree(page, data, 'Lindqvist', 'r');
        const dialog = await openOverview(page, treeId, { section: 'quality' });
        const quality = section(dialog, 'quality');
        await expect(quality.locator('.tov-sum')).toContainText('2 unconnected parts');
        const structure = quality.locator('[data-block="structure"]');
        await expect(structure.locator('.tov-struct-line')).toHaveText('4 unions · 2 unconnected parts:');
        await expect(structure.locator('.tov-parts li')).toHaveCount(2);
        await structure.getByRole('button', { name: 'Separate unconnected parts' }).click();
        await expect(page.locator('#split-modal')).toBeVisible();
        await expect(dialog).toBeHidden();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeVisible();
    });

    test('Life, Family through time and Highlights on a small tree: not enough data, the rest shown', async ({ page }) => {
        const treeId = await setup(page);
        const dialog = await openOverview(page, treeId);
        // Computed on idle callbacks while closed.
        for (const id of ['rods', 'life', 'time', 'quality', 'highlights']) {
            await expect(section(dialog, id)).toHaveAttribute('data-ready', 'true');
        }
        await expect(section(dialog, 'life').locator('.tov-sum')).toHaveText('');
        await expect(section(dialog, 'time').locator('.tov-sum')).toHaveText('5 men, 3 women');
        await section(dialog, 'life').locator('.tov-sec-head').click();
        await expect(section(dialog, 'life').locator('.tov-muted')).toHaveText(/^Not enough data yet: age at death is known for \d+ (person|people)\.$/);
        await expect(section(dialog, 'life').locator('.tov-tile')).toHaveCount(0);

        const time = section(dialog, 'time');
        await time.locator('.tov-sec-head').click();
        await expect(time.locator('.tov-mark')).toHaveCount(1);
        await expect(time.locator('.tov-split[data-split="sex"] .tov-split-counts')).toHaveText('5 men · 3 women');
        await expect(time.locator('[data-chart="children"] .tov-muted')).toHaveText(/^Not enough data yet: the number of children is known for \d+ couples?\.$/);
        await expect(time.locator('[data-chart="months"] .tov-muted')).toHaveText('Not enough data yet: the birth month is known for 0 people.');

        const hl = section(dialog, 'highlights');
        await hl.locator('.tov-sec-head').click();
        await expect(hl.locator('.tov-tile[data-tile="children"] .tov-tile-value')).toHaveText('2 children');
        // Five children in four unions (single parents included).
        await expect(hl.locator('.tov-tile[data-tile="average"] .tov-tile-value')).toHaveText('1.3');
        await expect(hl.locator('[data-block="anniversaries"] .tov-muted')).toHaveText('No anniversaries in the next 30 days.');
        await expect(hl.locator('.tov-sum')).toHaveText('');
    });

    test('Family through time follows the chosen person; without one it asks for a person', async ({ page }) => {
        const treeId = await setup(page);
        await page.evaluate((id) => localStorage.setItem(`overview.root.${id}`, 'gone'), treeId);
        await page.evaluate(() => { (window.Strom.TreeRenderer as unknown as { focusPersonId: null }).focusPersonId = null; });
        const dialog = await openOverview(page, treeId, { section: 'time' });
        const time = section(dialog, 'time');
        await expect(time.locator('.tov-need')).toContainText('Generations are calculated from a selected person.');
        await time.getByRole('button', { name: 'Choose person' }).click();
        await page.locator('.tov-pop .tov-pop-search').fill('Erik');
        await page.locator('.tov-pop-row', { hasText: 'Erik' }).click();
        await expect(time.locator('.tov-need')).toHaveCount(0);
        await expect(time.locator('[data-chart="children"]')).toContainText('Not enough data yet');
    });

    test('entry points: the tree actions, the tree manager and back to it', async ({ page }) => {
        const treeId = await setup(page);
        // ⋯ → Tree: the Overview group is the overview, its Data quality shortcut and (when offered) the change history.
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-tree-row').hover();
        const rows = page.locator('#actions-tree-submenu .tree-switcher-action[data-action^="overview"]');
        await expect(rows).toHaveText(['Tree overview', 'Data quality']);
        // Data quality reads like its neighbour, not muted as if it were off (T43).
        const [overviewColor, qualityColor] = await rows.evaluateAll(els => els.map(el => getComputedStyle(el).color));
        expect(qualityColor).toBe(overviewColor);
        await page.keyboard.press('Escape');

        // The tree manager's ⋯ → Tree overview: the manager steps aside and comes back on Escape.
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
        const manager = page.locator('#tree-manager-modal');
        const row = page.locator('.tree-manager-item.active');
        await row.locator('.tree-row-menu-btn').click();
        await row.locator('.tree-row-menu.open .tree-row-menu-item[data-action="overview"]').click();
        const dialog = page.locator('#tree-overview-modal .modal.tov');
        await expect(dialog).toBeVisible();
        await expect(manager).toBeHidden();
        await page.keyboard.press('Escape');
        await expect(page.locator('#tree-overview-modal')).toHaveCount(0);
        await expect(manager).toBeVisible();

        // Again with Close; a person link goes to the tree and not back to the manager.
        await row.locator('.tree-row-menu-btn').click();
        await row.locator('.tree-row-menu.open .tree-row-menu-item[data-action="overview"]').click();
        await dialog.locator('.tov-foot').getByRole('button', { name: 'Close' }).click();
        await expect(manager).toBeVisible();
        await row.locator('.tree-row-menu-btn').click();
        await row.locator('.tree-row-menu.open .tree-row-menu-item[data-action="overview"]').click();
        await section(dialog, 'ancestors').locator('.tov-line[data-slot="FF"] .tov-link').first().click();
        await expect(page.locator('#tree-overview-modal')).toHaveCount(0);
        await expect(manager).toBeHidden();
        expect(treeId).toBeTruthy();
    });

    test('Czech and German texts', async ({ page }) => {
        const treeId = await setup(page);
        await page.evaluate(() => window.Strom.UI.setLanguage('cs' as never));
        let dialog = await openOverview(page, treeId);
        await expect(dialog.locator('.tov-title')).toHaveText('Přehled stromu: Lindqvist');
        await expect(dialog.locator('.tov-sec-title')).toHaveText(['Na co se zaměřit', 'Předci', 'Rody', 'Život a zdraví', 'Rodina v čase', 'Kvalita dat', 'Zajímavosti']);
        await expect(section(dialog, 'quality').locator('.tov-sum .tov-sum-err')).toHaveText('2 chyby');
        await section(dialog, 'quality').locator('.tov-sec-head').click();
        await expect(section(dialog, 'quality').locator('[data-block="structure"] .tov-struct-line')).toHaveText('4 svazky. Všechny osoby jsou propojeny do jedné rodiny.');
        // Percentages in the language's format (percentNumber, its cases in tree-overview.test.ts): no ",0".
        await expect(dialog.locator('.tov-nums')).toContainText('13\u00a0% s pramenem');
        await expect(dialog).not.toContainText(',0\u00a0%');
        await page.keyboard.press('Escape');
        await expect(page.locator('#toolbar-focus-count:visible, #focus-person-count:visible').first()).toHaveAttribute('title', 'Zobrazit přehled stromu');

        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        dialog = await openOverview(page, treeId);
        await expect(dialog.locator('.tov-title')).toHaveText('Stammbaum-Überblick: Lindqvist');
        await expect(section(dialog, 'quality').locator('.tov-sum .tov-sum-err')).toHaveText('2 Fehler');
        await expect(section(dialog, 'quality').locator('[data-block="structure"] .tov-struct-line')).toHaveText('4 Verbindungen. Alle Personen sind zu einer Familie verbunden.');
        await expect(section(dialog, 'time').locator('.tov-split[data-split="sex"] .tov-split-label')).toHaveText('Männer / Frauen');
    });

    test('a tree that is not open is read only', async ({ page }) => {
        const treeId = await setup(page);
        // Another tree becomes the open one.
        await importTree(page, { persons: { x: { id: 'x', firstName: 'Ida', lastName: 'Berg', gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] } }, partnerships: {} }, 'Berg', 'x');
        const dialog = await openOverview(page, treeId);
        await expect(dialog.locator('.tov-inactive')).toContainText('This tree is not open – read only.');
        // The person that tree starts with.
        await expect(dialog.locator('.tov-root-btn')).toHaveText(/Anders Lindqvist/);
        // The error card offers the validation details instead of Fix: reading them changes nothing.
        const card = section(dialog, 'focus').locator('.tov-card[data-card="validation"]');
        await expect(card.getByRole('button', { name: 'Fix' })).toHaveCount(0);
        const details = card.getByRole('button', { name: 'Data issues ›' });
        await expect(details).not.toHaveAttribute('aria-disabled', 'true');
        await details.click();
        await expect(page.locator('#tree-health-modal')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeVisible();
        await expect(section(dialog, 'focus').getByRole('button', { name: 'Open tree and show' })).toHaveCount(2);
        // An action that changes data: aria-disabled keeps it focusable and clickable, the click explains instead of acting.
        await section(dialog, 'quality').locator('.tov-sec-head').click();
        const split = section(dialog, 'quality').getByRole('button', { name: 'Split into families' });
        await expect(split).toHaveAttribute('aria-disabled', 'true');
        await expect(split).toHaveAttribute('title', 'This tree is not open. Only an open tree can be changed.');
        await split.click({ force: true });
        await expect(split.locator('xpath=following-sibling::span[contains(@class, "tov-disabled-hint")]')).toBeVisible();
        expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeId())).not.toBe(treeId);
        await section(dialog, 'quality').locator('.tov-sec-head').click();
        await expect(section(dialog, 'ancestors')).toContainText('Line ends: 3 people');
        // Open tree and show: the tree opens, the highlight starts.
        await section(dialog, 'ancestors').getByRole('button', { name: 'Open tree and show' }).click();
        await expect(page.locator('#evidence-pill')).toContainText('Line ends: 3 people');
        expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeId())).toBe(treeId);
    });

    test('Open tree in the banner switches and keeps the overview', async ({ page }) => {
        const treeId = await setup(page);
        await importTree(page, { persons: { x: { id: 'x', firstName: 'Ida', lastName: 'Berg', gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] } }, partnerships: {} }, 'Berg', 'x');
        const dialog = await openOverview(page, treeId);
        await dialog.getByRole('button', { name: 'Open tree', exact: true }).click();
        const again = page.locator('#tree-overview-modal .modal.tov');
        await expect(again.locator('.tov-inactive')).toHaveCount(0);
        await expect(section(again, 'focus').getByRole('button', { name: 'Fix' })).not.toHaveAttribute('aria-disabled', 'true');
        expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeId())).toBe(treeId);
    });

    test('a new small tree: good shape, no parents, choose another person', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        const treeId = await importTree(page, { persons: {
            a: { id: 'a', firstName: 'Ida', lastName: 'Berg', gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] },
        }, partnerships: {} }, 'Berg', 'a');
        const dialog = await openOverview(page, treeId);
        await expect(section(dialog, 'focus').locator('.tov-good')).toHaveText('The tree is in good shape.');
        await expect(section(dialog, 'focus').locator('.tov-sum')).toHaveText('in good shape');
        await expect(section(dialog, 'ancestors')).toContainText('Ida Berg has no parents in the tree.');
        await expect(section(dialog, 'ancestors').locator('.tov-sum')).toHaveText('parents not in the tree');
        await section(dialog, 'ancestors').getByRole('button', { name: 'Choose another person' }).click();
        await expect(page.locator('.tov-pop')).toBeVisible();
    });

    test('without a chosen person the ancestors ask for one', async ({ page }) => {
        const treeId = await setup(page);
        await page.evaluate((id) => localStorage.setItem(`overview.root.${id}`, 'gone'), treeId);
        // A view without a person in focus (the renderer keeps it private).
        await page.evaluate(() => { (window.Strom.TreeRenderer as unknown as { focusPersonId: null }).focusPersonId = null; });
        const dialog = await openOverview(page, treeId);
        await expect(dialog.locator('.tov-root-btn')).toHaveText(/not selected/);
        await expect(section(dialog, 'ancestors')).toContainText('Ancestors are calculated from a selected person.');
        // Only the card that does not need a person.
        await expect(section(dialog, 'focus').locator('.tov-card')).toHaveCount(1);
        await section(dialog, 'ancestors').getByRole('button', { name: 'Choose person' }).click();
        await page.locator('.tov-pop .tov-pop-search').fill('Anders');
        await page.locator('.tov-pop-row', { hasText: 'Anders' }).click();
        await expect(section(dialog, 'focus').locator('.tov-card')).toHaveCount(3);
    });

    test('a tree without people shows one sentence', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        const treeId = await importTree(page, { persons: {}, partnerships: {} }, 'Prázdný');
        const dialog = await openOverview(page, treeId);
        await expect(dialog.locator('.tov-empty')).toHaveText('This tree has no people yet.');
        await expect(dialog.locator('.tov-nums')).toHaveCount(0);
        await expect(dialog.locator('.tov-sec')).toHaveCount(0);
    });

    test('phone: a full-screen sheet without horizontal scroll', async ({ page }) => {
        const treeId = await setup(page, 390, 844);
        const dialog = await openOverview(page, treeId);
        const box = await dialog.boundingBox();
        expect(box!.width).toBe(390);
        expect(box!.height).toBe(844);
        await expect(dialog.locator('.tov-foot')).toBeHidden();
        const scroller = dialog.locator('.tov-scroll');
        expect(await scroller.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        // The card button sits under the text, full width, 44px.
        const button = section(dialog, 'focus').locator('.tov-card').nth(1).locator('.tov-btn');
        const b = await button.boundingBox();
        expect(b!.height).toBeGreaterThanOrEqual(44);
        expect(b!.width).toBeGreaterThan(300);
        // Title and person choice stay; the numbers scroll away.
        await scroller.evaluate(el => { el.scrollTop = 400; });
        const title = await dialog.locator('.tov-titlebar').boundingBox();
        const root = await dialog.locator('.tov-root').boundingBox();
        expect(Math.round(title!.y)).toBe(0);
        expect(Math.round(root!.y)).toBe(52);
        expect((await dialog.locator('.tov-nums').boundingBox())!.y).toBeLessThan(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });

    test('phone landscape: one header row', async ({ page }) => {
        const treeId = await setup(page, 844, 390);
        const dialog = await openOverview(page, treeId);
        const title = await dialog.locator('.tov-title').boundingBox();
        const nums = await dialog.locator('.tov-nums').boundingBox();
        const root = await dialog.locator('.tov-root-btn').boundingBox();
        expect(Math.abs(title!.y + title!.height / 2 - (nums!.y + nums!.height / 2))).toBeLessThan(6);
        expect(Math.abs(root!.y + root!.height / 2 - (nums!.y + nums!.height / 2))).toBeLessThan(6);
        await expect(dialog.locator('.tov-gen-short')).toBeVisible();
        expect(await dialog.locator('.tov-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    });

    test('K1.5: a 5 000-person tree opens within 1 s (best of three)', async ({ page }) => {
        // The 1 s holds on an idle machine; parallel workers, CI shards or
        // another checkout's suite on the same computer made the opening
        // several times slower with no change in the code. Each opening is
        // scaled by the page's speed at that moment, measured with a fixed
        // calibration (script and DOM work) run in the page right before it
        // (src/__tests__/helpers/perf-budget.ts): idle it counts as it is,
        // loaded it is divided by the slowdown (at most 5×). A slower
        // overview does not slow the calibration, so it still fails.
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        const { data, rootId } = syntheticTree({ persons: 5000, seed: 7 });
        const treeId = await page.evaluate(async ({ data, rootId }) => {
            const S = window.Strom;
            const id = await S.DataManager.importAsNewTree(data, 'Syntetický');
            S.TreeRenderer.setFocus(rootId);
            await S.TreeRenderer.renderAsync();
            return id as string;
        }, { data, rootId });
        const calibrate = async (): Promise<number> => {
            const script = await page.evaluate(([fn, rounds]) => {
                // One function for all runs, so the JIT optimizes it as it
                // does the app's code (a new one each time stayed cold).
                const w = window as unknown as { __calibration?: (r: number) => number };
                w.__calibration ??= new Function(`return (${fn})`)() as (r: number) => number;
                const t = performance.now();
                w.__calibration(rounds);
                return performance.now() - t;
            }, [calibrationWorkload.toString(), K15_CALIBRATION_ROUNDS] as const);
            const dom = await page.evaluate(() => {
                // A fixed block of cards built, laid out and removed.
                const t = performance.now();
                const box = document.createElement('div');
                box.style.cssText = 'position:absolute;left:0;top:0;width:1200px;visibility:hidden';
                for (let i = 0; i < 2000; i++) {
                    const el = document.createElement('div');
                    el.className = 'tov-card';
                    el.style.cssText = 'display:inline-block;width:110px;padding:4px;margin:2px;border:1px solid';
                    el.textContent = `Calibration ${i} · ${1700 + (i % 300)}`;
                    box.appendChild(el);
                }
                document.body.appendChild(box);
                let h = 0;
                for (let i = 0; i < 2000; i += 100) h += (box.children[i] as HTMLElement).offsetTop;
                box.remove();
                return h >= 0 ? performance.now() - t : 0;
            });
            return script + dom;
        };
        await calibrate(); // warm-up (JIT)
        const runs: { ms: number; cal: number; normalized: number }[] = [];
        for (let i = 0; i < 3; i++) {
            const cal = await calibrate();
            const ms = await page.evaluate(async (treeId) => {
                // A fresh revision: nothing cached from the run before.
                window.dispatchEvent(new CustomEvent('strom:data-changed'));
                const t0 = performance.now();
                await window.Strom.UI.showTreeOverview(treeId);
                await new Promise<void>((resolve) => {
                    // The eager sections: the others follow on idle callbacks.
                    const ready = (id: string): boolean =>
                        document.querySelector(`#tree-overview-modal .tov-sec[data-section="${id}"]`)?.getAttribute('data-ready') === 'true';
                    const done = (): boolean => ready('focus') && ready('ancestors');
                    const tick = (): void => { if (done()) resolve(); else requestAnimationFrame(tick); };
                    tick();
                });
                const ms = performance.now() - t0;
                window.Strom.UI.closeTreeOverview();
                return ms;
            }, treeId);
            runs.push({ ms, cal, normalized: normalizedMs(ms, cal, K15_CALIBRATION_REFERENCE_MS) });
        }
        const best = runs.reduce((a, b) => (b.normalized < a.normalized ? b : a));
        console.log(`[tree-overview K1.5] 5000 persons: open ${runs.map(r => `${r.ms.toFixed(0)} (cal ${r.cal.toFixed(0)})`).join(' / ')} ms, best ${
            best.normalized.toFixed(0)} ms normalized (machine ×${machineFactor(best.cal, K15_CALIBRATION_REFERENCE_MS).toFixed(2)})`);
        expect(best.normalized).toBeLessThan(1000);
    });
});

/**
 * Ask the family (rememberers), years relative to the current year:
 *
 *   Dag ⚭ Fia             Eir (living)
 *       |                  |
 *   Bo + brother Cid  ⚭  Ada
 *            |
 *          Rune (+ great-uncle Ulf, born 125 years ago, outside the window)
 *
 * Ada died (no date), Bo has a full death date and place, Cid and Dag only a
 * death year, Fia has everything recorded.
 */
function memories(): { persons: Record<string, P>; partnerships: Record<string, P>; defaultPersonId: string } {
    const y = new Date().getFullYear();
    const persons: Record<string, P> = {};
    const add = (id: string, firstName: string, gender: 'male' | 'female', extra: P = {}): void => {
        persons[id] = {
            id, firstName, lastName: 'Holm', gender, isPlaceholder: false,
            partnerships: [], parentIds: [], childIds: [], ...extra,
        };
    };
    add('dag', 'Dag', 'male', { birthDate: String(y - 100), deathDate: String(y - 30), deathPlace: 'Lund' });
    add('fia', 'Fia', 'female', {
        birthDate: String(y - 98), birthPlace: 'Ystad', deathDate: `${y - 25}-05-02`, deathPlace: 'Lund', deathCause: 'stroke',
    });
    add('ulf', 'Ulf', 'male', { birthDate: String(y - 125) });
    add('bo', 'Bo', 'male', { birthDate: String(y - 70), deathDate: `${y - 10}-03-14`, deathPlace: 'Malmö' });
    add('cid', 'Cid', 'male', { birthDate: String(y - 72), deathDate: String(y - 5) });
    add('eir', 'Eir', 'male', { birthDate: String(y - 95) });
    add('ada', 'Ada', 'female', { birthDate: String(y - 68), isDeceased: true });
    add('rune', 'Rune', 'male', { birthDate: String(y - 40) });
    const partnerships: Record<string, P> = {};
    const union = (uid: string, a: string, b: string | null, children: string[]): void => {
        if (b) {
            partnerships[uid] = { id: uid, person1Id: a, person2Id: b, childIds: children, status: 'married' };
            (persons[a].partnerships as string[]).push(uid);
            (persons[b].partnerships as string[]).push(uid);
        }
        for (const c of children) {
            for (const p of [a, b].filter((x): x is string => !!x)) {
                (persons[c].parentIds as string[]).push(p);
                (persons[p].childIds as string[]).push(c);
            }
        }
    };
    union('u1', 'dag', 'fia', ['bo', 'cid', 'ulf']);
    union('u2', 'eir', null, ['ada']);
    union('u3', 'bo', 'ada', ['rune']);
    return { persons, partnerships, defaultPersonId: 'rune' };
}

async function setupMemories(page: Page, width = 1440, height = 900): Promise<string> {
    await page.setViewportSize({ width, height });
    await openApp(page);
    return importTree(page, memories(), 'Holm', 'rune');
}

test.describe('tree overview: ask the family, certainty, the Data quality shortcut', () => {
    test('the card shows Ask the family; a question is added, edited and saved to the person', async ({ page }) => {
        const treeId = await setupMemories(page);
        const dialog = await openOverview(page, treeId);
        // Ada (no date, no place), Dag and Cid (a death year only): date or place of death missing.
        const card = section(dialog, 'focus').locator('.tov-card[data-card="rememberers"]');
        await expect(card).toContainText('3 people who died in the last 100 years: date or place of death missing.');

        const anc = section(dialog, 'ancestors');
        const rem = anc.locator('.tov-rem');
        // Collapsed by default.
        await expect(rem.locator('.tov-rem-head')).toHaveAttribute('aria-expanded', 'false');
        await expect(rem.locator('.tov-rem-body')).toBeHidden();
        await card.getByRole('button', { name: 'Show' }).click();
        await expect(rem.locator('.tov-rem-head')).toHaveAttribute('aria-expanded', 'true');
        await expect(rem).toBeInViewport();

        // Bo is listed too (cause and birthplace missing); Fia has no gaps, Eir is living, Ulf is outside the window.
        await expect(rem.locator('.tov-rem-title')).toHaveText('Ask the family (4)');
        await expect(rem.locator('.tov-rem-aside')).toHaveText('what only the family knows');
        await expect(rem.locator('.tov-rem-intro')).toContainText('People who died in the last 100 years.');
        const rows = rem.locator('.tov-rem-row');
        await expect(rows.locator('.tov-rem-who .tov-link')).toHaveText(['Ada Holm', 'Bo Holm', 'Cid Holm', 'Dag Holm']);
        const y = new Date().getFullYear();
        await expect(rows.nth(0).locator('.tov-rem-meta')).toHaveText(`b. ${y - 68} · death unknown · mother`);
        await expect(rows.nth(0).locator('.tov-chip')).toHaveText(['date of death', 'place of death', 'cause', 'place of birth']);
        await expect(rows.nth(1).locator('.tov-chip')).toHaveText(['cause', 'place of birth']);
        await expect(rows.nth(2).locator('.tov-rem-meta')).toHaveText(`${y - 72}–${y - 5} · father\u2019s brother`);
        await expect(rows.nth(3).locator('.tov-rem-meta')).toHaveText(`${y - 100}–${y - 30} · father\u2019s father`);
        await expect(rows.nth(3).locator('.tov-chip')).toHaveText(['date of death', 'cause', 'place of birth']);

        // Add a question: the field opens in the row, Save writes Person.question.
        const bo = rows.nth(1);
        await bo.getByRole('button', { name: 'Add a question' }).click();
        const field = bo.getByLabel('Question for relatives');
        await expect(field).toBeFocused();
        expect((await field.boundingBox())!.height).toBeGreaterThanOrEqual(64);
        await field.fill('Where was he born?');
        await bo.getByRole('button', { name: 'Save question' }).click();
        await expect(bo.locator('.tov-rem-editor')).toHaveCount(0);
        await expect(bo.locator('.tov-rem-q')).toHaveText('Question: Where was he born?');
        await expect(bo.getByRole('button', { name: 'Edit question' })).toBeFocused();
        expect(await page.evaluate(() => window.Strom.DataManager.getPerson('bo' as never)?.question)).toBe('Where was he born?');
        // The edit is one undo step.
        expect(await page.evaluate(() => window.Strom.DataManager.lastUndoDescription())).toBeTruthy();

        // Edit question: the field holds the question; Cancel (and Escape) keep it.
        await bo.getByRole('button', { name: 'Edit question' }).click();
        await expect(bo.getByLabel('Question for relatives')).toHaveValue('Where was he born?');
        await bo.getByLabel('Question for relatives').fill('Something else');
        await bo.getByRole('button', { name: 'Cancel' }).click();
        await expect(bo.locator('.tov-rem-q')).toHaveText('Question: Where was he born?');
        await bo.getByRole('button', { name: 'Edit question' }).click();
        await page.keyboard.press('Escape');
        await expect(bo.locator('.tov-rem-editor')).toHaveCount(0);
        await expect(page.locator('#tree-overview-modal')).toHaveCount(1);
        expect(await page.evaluate(() => window.Strom.DataManager.getPerson('bo' as never)?.question)).toBe('Where was he born?');

        // A data change redraws the overview: the expansion stays open, the keyboard focus returns to the same control.
        const edit = bo.getByRole('button', { name: 'Edit question' });
        await edit.focus();
        const key = await edit.getAttribute('data-key');
        expect(key).toBeTruthy();
        await page.evaluate(() => window.Strom.DataManager.updatePerson('ada' as never, { firstName: 'Alma' }));
        await expect(rows.locator('.tov-rem-who .tov-link').first()).toHaveText('Alma Holm');
        await expect(rem.locator('.tov-rem-head')).toHaveAttribute('aria-expanded', 'true');
        await expect(rem.locator('.tov-rem-body')).toBeVisible();
        await expect.poll(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.key)).toBe(key);

        // The expansion is remembered.
        await page.keyboard.press('Escape');
        const again = await openOverview(page, treeId);
        await expect(section(again, 'ancestors').locator('.tov-rem-head')).toHaveAttribute('aria-expanded', 'true');
    });

    test('Ask the family: empty without gaps, the question disabled outside the open tree', async ({ page }) => {
        // The Lindqvist tree: nobody died in the last 100 years (the parents are living).
        const treeId = await setup(page);
        let dialog = await openOverview(page, treeId);
        await expect(section(dialog, 'focus').locator('.tov-card[data-card="rememberers"]')).toHaveCount(0);
        const rem = section(dialog, 'ancestors').locator('.tov-rem');
        await expect(rem.locator('.tov-rem-title')).toHaveText('Ask the family');
        await rem.locator('.tov-rem-head').click();
        await expect(rem.locator('.tov-rem-empty')).toHaveText('Nobody who died in the last 100 years has gaps in their details.');
        await page.keyboard.press('Escape');

        // Another tree is the open one: Add a question explains instead of acting.
        const holm = await importTree(page, memories(), 'Holm', 'rune');
        await importTree(page, { persons: { x: { id: 'x', firstName: 'Ida', lastName: 'Berg', gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] } }, partnerships: {} }, 'Berg', 'x');
        dialog = await openOverview(page, holm);
        const button = section(dialog, 'ancestors').locator('.tov-rem-row').first().getByRole('button', { name: 'Add a question' });
        await expect(button).toHaveAttribute('aria-disabled', 'true');
        await button.click({ force: true });
        await expect(section(dialog, 'ancestors').locator('.tov-rem-editor')).toHaveCount(0);
        await expect(section(dialog, 'ancestors').locator('.tov-rem-row').first().locator('.tov-disabled-hint')).toBeVisible();
    });

    test('an open overview follows a data change and keeps its place', async ({ page }) => {
        const treeId = await setup(page, 1440, 700);
        const dialog = await openOverview(page, treeId, { section: 'quality' });
        await expect(dialog.locator('.tov-nums')).toContainText('8 people');
        await expect(section(dialog, 'quality')).toHaveAttribute('data-ready', 'true');
        const birthPlace = section(dialog, 'quality').locator('.tov-comp-row[data-field="birthPlace"] .tov-comp-pct');
        await expect(birthPlace).toHaveText('0%');
        const scroller = dialog.locator('.tov-scroll');
        await scroller.evaluate(el => { el.scrollTop = 300; });
        // The keyboard focus sits on a control of the section; the redraw puts it back on the same one.
        const split = section(dialog, 'quality').getByRole('button', { name: 'Split into families' });
        await split.evaluate(el => (el as HTMLElement).focus({ preventScroll: true }));
        const key = await split.getAttribute('data-key');
        expect(key).toBeTruthy();
        await scroller.evaluate(el => { el.scrollTop = 300; });
        const top = await scroller.evaluate(el => el.scrollTop);
        expect(top).toBeGreaterThan(0);
        // Two edits close together: one refresh.
        await page.evaluate(() => {
            const D = window.Strom.DataManager;
            D.updatePerson('m' as never, { birthPlace: 'Ystad' });
            D.createPerson({ firstName: 'Lena', lastName: 'Lindqvist', gender: 'female' } as never);
            D.updatePerson('r' as never, { firstName: 'Anton' });
        });
        await expect(dialog.locator('.tov-nums')).toContainText('9 people');
        await expect(dialog.locator('.tov-root-btn')).toHaveText(/Anton Lindqvist/);
        await expect(birthPlace).toHaveText('11%');
        await expect(section(dialog, 'quality').locator('.tov-sec-head')).toHaveAttribute('aria-expanded', 'true');
        expect(await scroller.evaluate(el => el.scrollTop)).toBe(top);
        expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.key)).toBe(key);
        // Undo comes back the same way.
        await page.evaluate(() => { const D = window.Strom.DataManager; D.undo(); D.undo(); D.undo(); });
        await expect(dialog.locator('.tov-nums')).toContainText('8 people');
        await expect(birthPlace).toHaveText('0%');
        await expect(dialog.locator('.tov-root-btn')).toHaveText(/Anders Lindqvist/);
    });

    test('Certainty of research facts: bars in a research tree, none in a plain one', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        const data = family();
        Object.assign(data.persons.f, { birthStatus: 'proven', deathStatus: 'possible' });
        Object.assign(data.persons.m, { birthStatus: 'probable' });
        Object.assign(data.persons.ff, { birthStatus: 'lead' });
        Object.assign(data.partnerships.u4, { startStatus: 'proven' });
        const treeId = await importTree(page, data, 'Lindqvist', 'r');
        await page.evaluate((id) => {
            window.Strom.TreeManager.setResearchLink(id as never, {
                id: '0c0c0c0c-1111-4222-8333-444455556666', fingerprint: 'x', syncedAt: new Date().toISOString(),
            });
        }, treeId);
        const dialog = await openOverview(page, treeId, { section: 'quality', scroll: true });
        const block = section(dialog, 'quality').locator('[data-block="certainty"]');
        await expect(block.locator('.tov-block-title')).toHaveText('Certainty of research facts');
        // After Data completeness.
        expect(await section(dialog, 'quality').locator('[data-block]').evaluateAll(els => els.map(el => (el as HTMLElement).dataset.block)))
            .toEqual(['check', 'consistency', 'completeness', 'certainty', 'evidence', 'structure', 'actions']);
        await expect(block.locator('.tov-cert-leg')).toHaveText(['Proven', 'Probable', 'Possible', 'Lead']);
        await expect(block.locator('.tov-cert-label')).toHaveText(['Birth', 'Death', 'Marriage']);
        const birth = block.locator('.tov-cert-row[data-fact="birth"]');
        await expect(birth.locator('.tov-cert-seg')).toHaveCount(3);
        await expect(birth.locator('.tov-cert-counts')).toHaveText('Proven 1 · Probable 1 · Lead 1');
        const bar = await birth.locator('.tov-cert-bar').boundingBox();
        expect(Math.round(bar!.height)).toBe(12);
        // The light shades by the table, a 1px gap in the background colour between the segments.
        const segs = await birth.locator('.tov-cert-seg').evaluateAll(els => els.map(el => {
            const cs = getComputedStyle(el);
            return { bg: cs.backgroundColor, border: cs.borderLeftWidth, borderStyle: cs.borderLeftStyle };
        }));
        expect(segs[0]).toEqual({ bg: 'rgb(53, 87, 127)', border: '0px', borderStyle: 'none' });
        expect(segs[1]).toEqual({ bg: 'rgb(111, 147, 189)', border: '1px', borderStyle: 'solid' });
        expect(segs[2].border).toBe('1px');
        await expect(block.locator('.tov-cert-row[data-fact="death"] .tov-cert-counts')).toHaveText('Possible 1');
        await expect(block.locator('.tov-cert-row[data-fact="marriage"] .tov-cert-counts')).toHaveText('Proven 1');
        // The four shades differ (tokens), the lead one is hatched.
        const colors = await block.locator('.tov-cert-key').evaluateAll(els => els.map(el => getComputedStyle(el).backgroundImage + getComputedStyle(el).backgroundColor));
        expect(new Set(colors).size).toBe(4);
        expect(colors[3]).toContain('repeating-linear-gradient');
        expect(await dialog.locator('.tov-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    });

    test('K3.2: documented births follow the research status, a research tree says so under the table', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        const data = family();
        // Erik's birth is cited (the imported file) but only a lead; Oskar's is proven without a citation.
        Object.assign(data.persons.f, { birthStatus: 'lead' });
        Object.assign(data.persons.ff, { birthStatus: 'proven' });
        const treeId = await importTree(page, data, 'Lindqvist', 'r');
        let dialog = await openOverview(page, treeId);
        let rows = section(dialog, 'ancestors').locator('.tov-anc-row:not(.tov-anc-legend) .tov-anc-doc');
        await expect(rows.nth(0)).toHaveText(/\b0$/);
        await expect(rows.nth(1)).toHaveText(/\b1$/);
        // Not linked to a research: no note.
        await expect(section(dialog, 'ancestors').locator('.tov-anc-note')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await page.evaluate((id) => {
            window.Strom.TreeManager.setResearchLink(id as never, {
                id: '0c0c0c0c-1111-4222-8333-444455556666', fingerprint: 'x', syncedAt: new Date().toISOString(),
            });
        }, treeId);
        dialog = await openOverview(page, treeId);
        rows = section(dialog, 'ancestors').locator('.tov-anc-row:not(.tov-anc-legend) .tov-anc-doc');
        await expect(rows.nth(0)).toHaveText(/\b0$/);
        await expect(section(dialog, 'ancestors').locator('.tov-anc-note'))
            .toHaveText('Documented here means proven in the research; the imported family tree is a lead.');
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.Strom.UI.setLanguage('cs' as never));
        dialog = await openOverview(page, treeId);
        await expect(section(dialog, 'ancestors').locator('.tov-anc-note'))
            .toHaveText('Doloženo zde znamená ověřeno ve výzkumu; vstupní rodokmen je vodítko.');
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        dialog = await openOverview(page, treeId);
        await expect(section(dialog, 'ancestors').locator('.tov-anc-note'))
            .toHaveText('Belegt heißt hier: in der Forschung bewiesen; der eingelesene Stammbaum ist ein Hinweis.');
    });

    test('K3.2: in a research tree a cited lead birth counts as not documented; its pill offers Sources, an ungraded one Cite', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        const data = family();
        // Erik's birth is cited (the imported file) but only a lead; the other ancestors have no grade.
        Object.assign(data.persons.f, { birthStatus: 'lead' });
        const treeId = await importTree(page, data, 'Lindqvist', 'r');
        await page.evaluate((id) => {
            window.Strom.TreeManager.setResearchLink(id as never, {
                id: '0c0c0c0c-1111-4222-8333-444455556666', fingerprint: 'x', syncedAt: new Date().toISOString(),
            });
        }, treeId);
        let dialog = await openOverview(page, treeId);
        // Gustav, Oskar, Elin, Nils, Karin without a source and Erik's lead: six, the card agrees with the table.
        await expect(section(dialog, 'focus').locator('.tov-card[data-card="birthNoSource"]'))
            .toContainText('6 direct ancestors have no documented birth.');
        await expect(section(dialog, 'quality').locator('.tov-ev-row[data-evidence="birthNoSource"] .tov-ev-label'))
            .toContainText('Births not proven in the research');
        await section(dialog, 'focus').locator('.tov-card[data-card="birthNoSource"]').getByRole('button', { name: 'Show in tree' }).click();
        const pill = page.locator('#evidence-pill');
        await expect(pill).toContainText('Births not proven: 6 people');
        await pill.getByRole('button', { name: 'Next person ›' }).click();
        // Erik first (parents' generation, by name): graded by the research, so Sources, not Cite.
        await expect(pill.locator('.evidence-pill-cite')).toHaveCount(0);
        await pill.getByRole('button', { name: 'Sources' }).click();
        await expect(page.locator('#person-sources-modal')).toBeVisible();
        await expect(page.locator('#person-sources-modal')).toContainText('Parish register');
        await page.keyboard.press('Escape');
        await expect(page.locator('#person-sources-modal')).toHaveCount(0);
        // Karin has no grade: the citation rule and Cite.
        await pill.getByRole('button', { name: 'Next person ›' }).click();
        await expect(pill.getByRole('button', { name: 'Cite' })).toBeVisible();
        await expect(pill.locator('.evidence-pill-sources')).toHaveCount(0);
        await pill.locator('.evidence-pill-close').click();
        // Czech and German labels.
        await page.evaluate(() => window.Strom.UI.setLanguage('cs' as never));
        dialog = await openOverview(page, treeId);
        await expect(section(dialog, 'quality').locator('.tov-ev-row[data-evidence="birthNoSource"] .tov-ev-label'))
            .toContainText('Narození neověřená výzkumem');
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        dialog = await openOverview(page, treeId);
        await expect(section(dialog, 'quality').locator('.tov-ev-row[data-evidence="birthNoSource"] .tov-ev-label'))
            .toContainText('Geburten in der Forschung nicht bewiesen');
    });

    test('Data quality in the menu: the tree actions and the manager (a tree that is not open)', async ({ page }) => {
        const treeId = await setup(page);
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-tree-row').hover();
        await page.locator('#actions-tree-submenu .tree-switcher-action', { hasText: 'Data quality' }).click();
        let dialog = page.locator('#tree-overview-modal .modal.tov');
        await expect(section(dialog, 'quality').locator('.tov-sec-head')).toHaveAttribute('aria-expanded', 'true');
        await expect(section(dialog, 'quality').locator('.tov-sec-head')).toBeInViewport();
        await page.keyboard.press('Escape');

        // In the manager, for a tree that is not open: drawn like its neighbours, opens Data quality read only.
        await importTree(page, { persons: { x: { id: 'x', firstName: 'Ida', lastName: 'Berg', gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] } }, partnerships: {} }, 'Berg', 'x');
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
        const row = page.locator('.tree-manager-item', { hasText: 'Lindqvist' });
        await row.locator('.tree-row-menu-btn').click();
        const item = row.locator('.tree-row-menu.open .tree-row-menu-item[data-action="overview-quality"]');
        await expect(item).toHaveText('Data quality');
        const [overviewX, qualityX] = await Promise.all([
            row.locator('.tree-row-menu.open .tree-row-menu-item[data-action="overview"] .tree-row-menu-label').evaluate(el => el.getBoundingClientRect().x),
            item.locator('.tree-row-menu-label').evaluate(el => el.getBoundingClientRect().x),
        ]);
        expect(qualityX).toBe(overviewX);
        // The same colour as Tree overview above it (T43).
        const overviewColor = await row.locator('.tree-row-menu.open .tree-row-menu-item[data-action="overview"]').evaluate(el => getComputedStyle(el).color);
        expect(await item.evaluate(el => getComputedStyle(el).color)).toBe(overviewColor);
        await item.click();
        dialog = page.locator('#tree-overview-modal .modal.tov');
        await expect(dialog.locator('.tov-inactive')).toBeVisible();
        await expect(section(dialog, 'quality').locator('.tov-sec-head')).toHaveAttribute('aria-expanded', 'true');
        expect(treeId).toBeTruthy();
    });

    test('phone: Data quality in the tree-actions sheet, Ask the family without horizontal scroll', async ({ browser }) => {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
        const page = await context.newPage();
        await openApp(page);
        const treeId = await importTree(page, memories(), 'Holm', 'rune');
        await page.evaluate(() => window.Strom.UI.showTreeActionsSheet());
        const sheet = page.locator('.bottom-sheet-tree-actions');
        const item = sheet.locator('.tree-actions-row[data-action="overview-quality"]');
        await expect(item).toHaveText('Data quality');
        // The same colour as Tree overview above it, not muted as if it were off (T43).
        const overviewColor = await sheet.locator('.tree-actions-row[data-action="overview"]').evaluate(el => getComputedStyle(el).color);
        expect(await item.evaluate(el => getComputedStyle(el).color)).toBe(overviewColor);
        expect(Math.round((await item.boundingBox())!.height)).toBeGreaterThanOrEqual(48);
        await item.click();
        const dialog = page.locator('#tree-overview-modal .modal.tov');
        await expect(section(dialog, 'quality').locator('.tov-sec-head')).toHaveAttribute('aria-expanded', 'true');

        // Ask the family on the phone: the button under the text, full width, 44px.
        await section(dialog, 'focus').locator('.tov-card[data-card="rememberers"] .tov-btn').click();
        const row = section(dialog, 'ancestors').locator('.tov-rem-row').first();
        const button = row.locator('.tov-rem-btn');
        const b = await button.boundingBox();
        const text = await row.locator('.tov-rem-main').boundingBox();
        expect(b!.height).toBeGreaterThanOrEqual(44);
        expect(b!.width).toBeGreaterThan(300);
        expect(b!.y).toBeGreaterThanOrEqual(text!.y + text!.height - 1);
        await button.click();
        await expect(row.getByLabel('Question for relatives')).toBeVisible();
        expect(await dialog.locator('.tov-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        expect(treeId).toBeTruthy();
        await context.close();
    });

    test('births by month: the full month and count in the label, a tap on touch shows it under the chart', async ({ browser }) => {
        // Six full birth dates: three in January, two in March, one in December.
        const months = ['1900-01-03', '1902-01-15', '1904-01-28', '1906-03-02', '1908-03-09', '1910-12-24'];
        const persons: Record<string, P> = {};
        months.forEach((birthDate, i) => {
            persons[`p${i}`] = { id: `p${i}`, firstName: `N${i}`, lastName: 'Ek', gender: i % 2 ? 'female' : 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], birthDate };
        });
        const check = async (touch: boolean): Promise<void> => {
            const context = await browser.newContext(touch
                ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
                : { viewport: { width: 1440, height: 900 } });
            const page = await context.newPage();
            await openApp(page);
            const treeId = await importTree(page, { persons, partnerships: {} }, 'Ek', 'p0');
            const dialog = await openOverview(page, treeId, { section: 'time' });
            const chart = section(dialog, 'time').locator('[data-chart="months"]');
            const cols = chart.locator('.tov-month');
            await expect(cols).toHaveCount(12);
            await expect(cols.nth(0)).toHaveAttribute('aria-label', 'January: 3 births');
            await expect(cols.nth(0)).toHaveAttribute('role', 'img');
            await expect(cols.nth(1)).toHaveAttribute('aria-label', 'February: 0 births');
            await expect(cols.nth(11)).toHaveAttribute('aria-label', 'December: 1 birth');
            const detail = chart.locator('.tov-month-detail');
            await expect(detail).toBeHidden();
            if (touch) {
                await cols.nth(2).tap();
                await expect(detail).toBeVisible();
                await expect(detail).toHaveText('March: 2 births');
                await expect(cols.nth(2)).toHaveClass(/is-picked/);
                await cols.nth(0).tap();
                await expect(detail).toHaveText('January: 3 births');
                // The same column again hides it.
                await cols.nth(0).tap();
                await expect(detail).toBeHidden();
            } else {
                // The mouse has the tooltip: a click writes nothing under the chart.
                await cols.nth(2).click();
                await expect(detail).toBeHidden();
            }
            await context.close();
        };
        await check(false);
        await check(true);
    });

    test('Ask the family in Czech and German', async ({ page }) => {
        const treeId = await setupMemories(page);
        await page.evaluate(() => window.Strom.UI.setLanguage('cs' as never));
        let dialog = await openOverview(page, treeId);
        await expect(section(dialog, 'focus').locator('.tov-card[data-card="rememberers"]'))
            .toContainText('3 zemřelí z posledních 100 let: chybí datum nebo místo úmrtí.');
        await section(dialog, 'focus').locator('.tov-card[data-card="rememberers"]').getByRole('button', { name: 'Ukázat' }).click();
        let rem = section(dialog, 'ancestors').locator('.tov-rem');
        await expect(rem.locator('.tov-rem-title')).toHaveText('Pamětníci (4)');
        await expect(rem.locator('.tov-rem-aside')).toHaveText('co ví už jen rodina');
        await expect(rem.locator('.tov-rem-row').nth(2).locator('.tov-rem-meta')).toContainText('bratr otce');
        await expect(rem.locator('.tov-rem-row').nth(0).locator('.tov-rem-miss')).toContainText('chybí:');
        await expect(rem.locator('.tov-rem-row').nth(0).getByRole('button', { name: 'Přidat otázku' })).toBeVisible();
        await page.keyboard.press('Escape');

        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        dialog = await openOverview(page, treeId);
        await expect(section(dialog, 'focus').locator('.tov-card[data-card="rememberers"]'))
            .toContainText('3 in den letzten 100 Jahren Verstorbene: Sterbedatum oder -ort fehlt.');
        rem = section(dialog, 'ancestors').locator('.tov-rem');
        await expect(rem.locator('.tov-rem-title')).toHaveText('Zeitzeugen (4)');
        await expect(rem.locator('.tov-rem-row').nth(3).locator('.tov-rem-meta')).toContainText('Vater des Vaters');
        await expect(rem.locator('.tov-rem-row').nth(0).getByRole('button', { name: 'Frage hinzufügen' })).toBeVisible();
    });
});

test.describe('tree overview: the jump to a section, the findings', () => {
    /** The bottom edge of what stays on top while the overview scrolls (desktop: the header; phone: the person choice). */
    async function headerBottom(dialog: Locator): Promise<number> {
        return dialog.locator('.tov-scroll').evaluate((scroller) => {
            let bottom = scroller.getBoundingClientRect().top;
            for (const bar of scroller.querySelectorAll<HTMLElement>('.tov-head, .tov-titlebar, .tov-root')) {
                if (getComputedStyle(bar).position !== 'sticky') continue;
                const r = bar.getBoundingClientRect();
                if (r.height > 0) bottom = Math.max(bottom, r.bottom);
            }
            return bottom;
        });
    }

    async function expectJumpBelowHeader(page: Page, treeId: string): Promise<void> {
        const dialog = await openOverview(page, treeId, { section: 'quality', scroll: true });
        const quality = section(dialog, 'quality');
        await expect(quality).toHaveAttribute('data-ready', 'true');
        expect(await dialog.locator('.tov-scroll').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
        // The section's heading is whole under the header, not hidden behind it.
        const head = (await quality.locator('.tov-sec-head').boundingBox())!;
        const bottom = await headerBottom(dialog);
        expect(head.y).toBeGreaterThanOrEqual(bottom - 1);
        expect(head.y).toBeLessThanOrEqual(bottom + 2);
    }

    test('opened at Data quality: the heading is right under the header (desktop)', async ({ page }) => {
        const treeId = await setup(page, 1440, 700);
        await expectJumpBelowHeader(page, treeId);
    });

    test('opened at Data quality: the heading is right under the sticky bars (phone)', async ({ browser }) => {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
        const page = await context.newPage();
        await openApp(page);
        const treeId = await importTree(page, family(), 'Lindqvist', 'r');
        await expectJumpBelowHeader(page, treeId);
        await context.close();
    });

    test('the leads are one line under the problems; it opens the Data issues on the Leads; the comma stays next to the name', async ({ page }) => {
        const data = family();
        const baptism = (id: string, date: string): P => ({
            id, type: 'baptism', date, participants: [{ id: `pt_${id}`, role: 'godparent', name: 'Ivar Dahl' }],
        });
        // Father and son (not only siblings, which is not reported).
        data.persons.r.events = [baptism('e_r', '1955')];
        data.persons.f.events = [baptism('e_f', '1920')];
        // A place written two ways: a lead as well.
        data.persons.r.birthPlace = 'Växjö';
        data.persons.f.birthPlace = 'Växjö';
        data.persons.s.birthPlace = 'vaxjo';
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        const treeId = await importTree(page, data, 'Lindqvist', 'r');
        const dialog = await openOverview(page, treeId, { section: 'quality', scroll: true });
        const quality = section(dialog, 'quality');
        await expect(quality).toHaveAttribute('data-ready', 'true');
        // The top findings are Problems only: the godparent and the place are not among them...
        await expect(quality.locator('.tov-finding', { hasText: 'A godparent who keeps turning up' })).toHaveCount(0);
        await expect(quality.locator('.tov-finding', { hasText: 'One place written several ways' })).toHaveCount(0);
        await expect(quality.locator('.tov-finding.tov-finding--info')).toHaveCount(0);
        // ...but counted in the sentence and on the one Leads line.
        await expect(quality.locator('.tov-summary')).toHaveText('2 errors, 2 leads.');
        const leads = quality.locator('.tov-leads');
        await expect(leads).toHaveText('2 leads ›');

        // "Oskar Lindqvist, Elin Lindqvist": the comma right after the first name's text.
        const pair = quality.locator('.tov-finding-who').filter({ has: page.locator('.tov-link ~ .tov-link') }).first();
        const gap = await pair.evaluate((who) => {
            const link = who.querySelector('.tov-link')!;
            const name = document.createRange();
            name.selectNodeContents(link.firstChild!);
            const comma = document.createRange();
            comma.setStart(link.nextSibling!, 0);
            comma.setEnd(link.nextSibling!, 1);
            return comma.getBoundingClientRect().left - name.getBoundingClientRect().right;
        });
        expect(Math.abs(gap)).toBeLessThan(1.5);

        // The line opens the Data issues filtered to the Leads (091): the other sections not drawn.
        await leads.locator('.tov-link').click();
        const validation = page.locator('#tree-health-modal');
        await expect(validation).toBeVisible();
        await expect(validation.locator('.kst-filter [data-filter="trace"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(validation.locator('.vq-section[data-section="trace"] > .vq-section-head')).toHaveAttribute('aria-expanded', 'true');
        await expect(validation.locator('.vq-section[data-section="trace"] .vq-group')).toHaveCount(2);
        await expect(validation.locator('.vq-section[data-section="error"], .vq-section[data-section="warning"]')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(validation).toBeHidden();

        await page.keyboard.press('Escape');
        await page.evaluate(() => window.Strom.UI.setLanguage('cs' as never));
        const cs = section(await openOverview(page, treeId, { section: 'quality', scroll: true }), 'quality');
        await expect(cs.locator('.tov-leads')).toHaveText('2 stopy ›');
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        const de = section(await openOverview(page, treeId, { section: 'quality', scroll: true }), 'quality');
        await expect(de.locator('.tov-leads')).toHaveText('2 Hinweise ›');
    });
});

test.describe('Research › to the Research overview (spec 057 §7.5)', () => {
    /** The open tree tied to an invented research (not followed, no bridge known). */
    async function researchTree(page: Page, width: number, height: number, data = family()): Promise<string> {
        await page.setViewportSize({ width, height });
        await openApp(page);
        const treeId = await importTree(page, data, 'Lindqvist', data.defaultPersonId);
        await page.evaluate((id) => {
            window.Strom.TreeManager.setResearchLink(id as never, {
                id: '6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', fingerprint: 'x', syncedAt: new Date().toISOString(),
            });
        }, treeId);
        return treeId;
    }

    /** "Research ›" at the right of the head of Where to focus; a click closes the dialog and opens the Research overview. */
    async function followLink(page: Page, dialog: Locator, minHeight: number): Promise<void> {
        const head = section(dialog, 'focus').locator('.tov-sec-h');
        const link = head.locator('.tov-research-link');
        await expect(link).toHaveText('Research ›');
        await expect(link.locator('.research-open-mark, .ai-badge')).toHaveCount(0);
        const h = (await head.boundingBox())!;
        const b = (await link.boundingBox())!;
        expect(b.x + b.width).toBeGreaterThan(h.x + h.width - 40);
        expect(b.height).toBeGreaterThanOrEqual(minHeight);
        // The head still opens and closes the section.
        await expect(head.locator('.tov-sec-head')).toHaveAttribute('aria-expanded', 'true');
        expect(await dialog.locator('.tov-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await link.click();
        await expect(page.locator('#tree-overview-modal')).toHaveCount(0);
        await expect(page.locator('#research-overview')).toBeVisible();
        expect(await page.evaluate(() => window.Strom.UI.isFollowingActiveResearch())).toBe(false);
    }

    test('a research tree at 1440: the link in the head of Where to focus opens the Research overview', async ({ page }) => {
        const treeId = await researchTree(page, 1440, 900);
        await followLink(page, await openOverview(page, treeId), 30);
    });

    test('phone 390: the link is 44 px to a finger and opens the Research overview', async ({ browser }) => {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
        const page = await context.newPage();
        const treeId = await researchTree(page, 390, 844);
        await followLink(page, await openOverview(page, treeId), 44);
        await context.close();
    });

    test('no research: no link; another tree\'s overview: no link; an empty research tree: the link in the dialog\'s head', async ({ page }) => {
        const plain = await setup(page);
        let dialog = await openOverview(page, plain);
        await expect(dialog.locator('.tov-research-link')).toHaveCount(0);
        await page.keyboard.press('Escape');
        const research = await importTree(page, { persons: {}, partnerships: {} }, 'Prázdný výzkum');
        await page.evaluate((id) => {
            window.Strom.TreeManager.setResearchLink(id as never, {
                id: '7b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e', fingerprint: 'x', syncedAt: new Date().toISOString(),
            });
        }, research);
        // Another tree (not the open one) has no research overview here.
        dialog = await openOverview(page, plain);
        await expect(dialog.locator('.tov-research-link')).toHaveCount(0);
        await page.keyboard.press('Escape');
        dialog = await openOverview(page, research);
        await expect(dialog.locator('.tov-sec')).toHaveCount(0);
        const link = dialog.locator('.tov-titlebar .tov-research-link');
        await expect(link).toHaveText('Research ›');
        await link.click();
        await expect(page.locator('#research-overview')).toBeVisible();
    });
});

test.describe('the tree check of a large tree (C102, waiting buttons §8)', () => {
    test('Data issues says "Checking…" at the button before the check, its width kept, then opens the report', async ({ page }) => {
        test.setTimeout(90_000);
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        const { data, rootId } = syntheticTree({ persons: 5200, seed: 11 });
        const treeId = await page.evaluate(async ({ data, rootId }) => {
            const S = window.Strom;
            const id = await S.DataManager.importAsNewTree(data, 'Synthetic');
            S.TreeRenderer.setFocus(rootId);
            await S.TreeRenderer.renderAsync();
            return id as string;
        }, { data, rootId });
        const dialog = await openOverview(page, treeId);
        const quality = dialog.locator('.tov-sec[data-section="quality"]');
        const head = quality.locator('.tov-sec-head');
        if (await head.getAttribute('aria-expanded') !== 'true') await head.click();
        const button = quality.locator('.tov-sec-body').getByRole('button', { name: 'Data issues ›', exact: true });
        await expect(button).toBeVisible();
        // What the button says before the dialog opens (the check blocks the page: watched, not polled).
        await button.evaluate((b) => {
            const w = window as unknown as { __said: string[] };
            w.__said = [];
            new MutationObserver(() => {
                if (b.getAttribute('aria-busy') === 'true' && !document.getElementById('tree-health-modal')) {
                    w.__said.push(`${b.querySelector('.b-busy')?.textContent ?? ''}|${Math.round(b.getBoundingClientRect().width)}`);
                }
            }).observe(b, { attributes: true, childList: true, subtree: true, characterData: true });
        });
        const rest = Math.round((await button.boundingBox())!.width);
        await button.click();
        await expect(page.locator('#tree-health-modal')).toBeVisible();
        const said = await page.evaluate(() => (window as unknown as { __said: string[] }).__said);
        // The button's own short words (drawn with it: the count would widen it by half in German, §1.2).
        expect(said.some(t => t.startsWith('Checking…|'))).toBe(true);
        for (const t of said) expect(Math.abs(Number(t.split('|')[1]) - rest)).toBeLessThanOrEqual(1);
        // Back in the overview, the button is itself again.
        await page.keyboard.press('Escape');
        await expect(dialog).toBeVisible();
        await expect(button).not.toHaveAttribute('aria-busy', 'true');
        await expect(button).not.toHaveAttribute('aria-disabled', 'true');
    });
});
