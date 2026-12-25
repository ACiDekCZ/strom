import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'fs';
import { openApp, createFirstPerson, card } from './helpers.js';

/**
 * Focused coverage for the July-2026 feature batch:
 *   R1 — descendants poster export
 *   R2 — life timeline section in the person modal
 *   R3 — desktop Undo/Redo toolbar buttons after a silent bulk flow
 *   R4 — tree health, now Data quality in the tree overview
 */

/** Load the built-in sample tree (the Berg family) from the empty state. */
async function loadSample(page: Page): Promise<void> {
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(page.locator('#empty-state')).toBeHidden();
    await expect(card(page, 'Johan')).toBeVisible();
}

// ==================== R1: descendants poster ====================

test('R1: the descendants view exports a non-empty poster SVG with a card per visible person', async ({ page }) => {
    await loadSample(page);

    // Focus a person with descendants and switch to the Descendants view.
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const johan = dm.getAllPersons().find((x: { firstName: string }) => x.firstName === 'Johan');
        if (johan) window.Strom.TreeRenderer.setFocus(johan.id);
        window.Strom.UI.setDisplayViewMode('descendants');
    });
    await expect.poll(() => page.locator('.person-card').count()).toBeGreaterThan(1);

    const positionCount = await page.evaluate(
        () => window.Strom.TreeRenderer.getPosterLayout().positions.size);

    // Export the current (descendants) view as an SVG poster and read it back.
    const downloadPromise = page.waitForEvent('download');
    await page.evaluate(() => window.Strom.UI.exportPosterSvg());
    const download = await downloadPromise;
    const svg = readFileSync(await download.path(), 'utf-8');

    // Non-empty, and one card rect (Letopis card fill) per laid-out person.
    expect(svg.length).toBeGreaterThan(200);
    expect(svg).toContain('<svg');
    // (rx 8: the card; the marriage-order pills share the fill at rx 3.5.)
    const cardCount = (svg.match(/rx="8" fill="#fffdf8"/g) || []).length;
    expect(cardCount).toBe(positionCount);
    // Connections are drawn (parent→child stems) — the poster is not just cards.
    expect(svg).toContain('<g class="connections">');
    expect((svg.match(/<line /g) || []).length).toBeGreaterThan(0);

    // Draw parity for the de-emphasis (R1 F5): the poster dims exactly the same
    // context-only people the view dims on screen (opacity 0.5). Johan's
    // descendants have no context-only relatives, so both counts are 0 here —
    // the parity is exercised for real in the family-view test below.
    const onScreenIndirect = await page.locator('.person-card.indirect').count();
    const dimmedGroups = (svg.match(/<g opacity="0.5">/g) || []).length;
    expect(dimmedGroups).toBe(onScreenIndirect);
});

test('R1: the family-view poster dims context-only in-laws, matching the screen', async ({ page }) => {
    await loadSample(page);

    // Rosa's FAMILY view pulls in her husband's first marriage for context —
    // those in-laws render de-emphasized (opacity 0.5) on screen.
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const rosa = dm.getAllPersons().find((x: { id: string }) => x.id === 'demo_rosa');
        if (rosa) window.Strom.TreeRenderer.setFocus(rosa.id);
        window.Strom.UI.setDisplayViewMode('family');
    });
    await expect.poll(() => page.locator('.person-card.indirect').count()).toBeGreaterThan(0);
    const onScreenIndirect = await page.locator('.person-card.indirect').count();

    const downloadPromise = page.waitForEvent('download');
    await page.evaluate(() => window.Strom.UI.exportPosterSvg());
    const download = await downloadPromise;
    const svg = readFileSync(await download.path(), 'utf-8');

    // The poster carries the same de-emphasis: one opacity-0.5 group per
    // context-only person, exactly matching the on-screen dimmed cards.
    const dimmedGroups = (svg.match(/<g opacity="0.5">/g) || []).length;
    expect(dimmedGroups).toBe(onScreenIndirect);
});

// ==================== R2: person life timeline ====================

test('R2: the life timeline renders chronological rows for a rich person', async ({ page }) => {
    await loadSample(page);

    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const johan = dm.getAllPersons().find((x: { firstName: string }) => x.firstName === 'Johan');
        if (johan) window.Strom.UI.showEditPersonModal(johan.id);
    });

    const section = page.locator('#pm-lifeline-section');
    await expect(section).toBeVisible();
    const rows = section.locator('.pm-lifeline-row');
    await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(2);

    // Years are non-decreasing (chronological order).
    const years = await section.locator('.pm-lifeline-year').allInnerTexts();
    const nums = years.map(y => parseInt(y, 10));
    for (let i = 1; i < nums.length; i++) {
        expect(nums[i]).toBeGreaterThanOrEqual(nums[i - 1]);
    }

    // The section collapses on click.
    await page.locator('#pm-lifeline-head').click();
    await expect(section).toHaveClass(/collapsed/);
});

test('R2: the life timeline hides for a sparse person (fewer than two dated points)', async ({ page }) => {
    await openApp(page);
    // A single birth date is one dated point — below the threshold.
    await createFirstPerson(page, 'Solo', 'Novak', { birthDate: '1900' });
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const solo = dm.getAllPersons().find((x: { firstName: string }) => x.firstName === 'Solo');
        if (solo) window.Strom.UI.showEditPersonModal(solo.id);
    });
    await expect(page.locator('#person-modal')).toBeVisible();
    await expect(page.locator('#pm-lifeline-section')).toBeHidden();
});

// ==================== R3: desktop Undo/Redo buttons ====================

// The basic Undo/Redo button flow (disabled states, title, redo) lives in
// undo-toast.spec.ts; this file keeps the silent-flow regression.

test('R3: a silent bulk flow clears the redo stack AND greys the Redo button', async ({ page }) => {
    // Regression: after Undo leaves a redo pending, a SILENT mutation (import /
    // merge / batch / restore) clears the redo stack. The button must follow —
    // even when the flow's render early-returns (empty tree), the redo state is
    // "top" so the button must be disabled, never left stale-enabled.
    await openApp(page);
    const redoBtn = page.locator('#toolbar-redo-btn');

    await createFirstPerson(page, 'Jan', 'Novak');
    // Add a second (disconnected) person, then undo it → redo is pending.
    await page.getByRole('button', { name: 'Add person' }).first().click();
    await page.locator('#input-firstname').fill('Petr');
    await page.locator('#input-lastname').fill('Svoboda');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.locator('#toolbar-undo-btn').click();
    await expect(redoBtn).toBeEnabled();

    // Silent import into the current tree (mirrors processJsonImport's body:
    // loadStromData clears the redo stack, then a render follows).
    const canRedoBefore = await page.evaluate(() => window.Strom.DataManager.canRedo());
    expect(canRedoBefore).toBe(true);
    await page.evaluate(() => {
        window.Strom.DataManager.loadStromData(
            { version: 5, persons: {}, partnerships: {}, relationships: [], sources: {}, places: {} });
        window.Strom.TreeRenderer.render();
    });

    // Stack truth: redo is now empty. UI must agree — button disabled.
    await expect.poll(() => page.evaluate(() => window.Strom.DataManager.canRedo())).toBe(false);
    await expect(redoBtn).toBeDisabled();
});

// ==================== R4: tree health, now Data quality in the tree overview ====================

test('R4: Data quality in the tree overview shows all its blocks', async ({ page }) => {
    await loadSample(page);

    await page.evaluate(() => {
        const id = window.Strom.DataManager.getCurrentTreeId();
        if (id) void window.Strom.UI.showTreeOverview(id, { section: 'quality' });
    });

    const quality = page.locator('#tree-overview-modal .tov-sec[data-section="quality"]');
    await expect(quality).toHaveAttribute('data-ready', 'true');

    // Six blocks: the tree check (091), consistency, completeness, where
    // evidence is missing, structure, quick actions.
    await expect(quality.locator('.tov-block')).toHaveCount(6);
    await expect(quality.locator('.tov-block').first()).toHaveAttribute('data-block', 'check');
    await expect(quality.locator('.tov-block').nth(3)).toHaveAttribute('data-block', 'evidence');
    // Completeness: birth date, death date (among the deceased), birthplace, photo
    // (the share with a source is the header's number, not repeated here).
    await expect(quality.locator('.tov-comp-row')).toHaveCount(4);
    // Structure: the unions, all in one family.
    await expect(quality.locator('[data-block="structure"]')).toContainText('All people are connected into one family.');
    // Quick actions: clean places, split into families (the data issues live in the tree check's report, spec 184).
    await expect(quality.locator('[data-block="actions"] .tov-btn')).toHaveCount(2);

    // The header counts the real persons in the sample.
    const people = await page.locator('#tree-overview-modal .tov-nums').innerText();
    expect(parseInt(people, 10)).toBeGreaterThan(3);
});
