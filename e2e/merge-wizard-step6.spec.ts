import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, importJsonAsNewTree, mergeCompare, mergeCurrentStep, mergeDone, mergeWrite } from './helpers.js';

/**
 * Step 6 of the import guide, What happened (spec 134 §9, K7.1, K7.3,
 * K8.5): after the write the guide stays open with when it was written,
 * the totals and the actions; Save as a list of people keeps the people the
 * merge added; Done closes it with the toast "{n} added to the tree {t} ·
 * Undo · What happened" and no What next card; Show in the tree closes it
 * and highlights the people added; the toast's Undo takes the write back.
 * On a phone Done stays on the screen. The tree Modřínovi
 * (e2e/fixtures/modrinovi.json) and the file rodokmen-jilmovi.ged
 * (Kvido as in the tree, Amos, Elvíra and Kasián Jilm new) are invented.
 */

const PHONE = { width: 390, height: 844 };
const WRITTEN = new Date(2026, 10, 22, 15, 41);

/** Modřínovi open, rodokmen-jilmovi.ged compared in the guide; the clock fixed at the write's minute. */
async function openGuide(page: Page): Promise<Locator> {
    await page.clock.setFixedTime(WRITTEN);
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');
    // The import's tree check found nothing: its toast closed (on the fixed clock its 3 s never pass,
    // so the merge's toast would wait behind it).
    const clean = page.locator('.toast', { hasText: 'The tree check found nothing to review in the import.' });
    await clean.locator('.toast-close').click();
    await expect(clean).toHaveCount(0);
    await page.locator('#gedcom-input').setInputFiles('e2e/fixtures/rodokmen-jilmovi.ged');
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await mergeCompare(wizard);
    return wizard;
}

/** The open tree's people (first names), placeholders aside. */
const openPeople = (page: Page): Promise<string[]> => page.evaluate(() =>
    Object.values(window.Strom.DataManager.getData().persons).filter((p: any) => !p.isPlaceholder).map((p: any) => p.firstName).sort());

const act = (wizard: Locator, name: string): Locator => wizard.locator(`.merge-s6-act[data-act="${name}"]`);
const toast = (page: Page): Locator => page.locator('.toast.show', { hasText: 'added to the tree Modřínovi' });

test('written into Modřínovi: step 6 says when, the totals and the backup, offers its actions with the list read only; the steps before are closed', async ({ page }) => {
    const wizard = await openGuide(page);
    await mergeWrite(wizard, 'tree');
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '6');
    await expect(wizard.locator('#merge-task .merge-step-title')).toHaveText('Merged into the tree Modřínovi');
    await expect(wizard.locator('.merge-foot-note, #merge-foot-note, .merge-actions').first()).toContainText(/3:41\sPM/);
    // What was written in sentences, nothing to change any more; each opens on its people.
    const added = wizard.locator('.merge-sum-item[data-sum-key="added"]');
    await expect(added).toHaveText(/3 people/);
    await expect(wizard.locator('.merge-sum-change')).toHaveCount(0);
    await added.locator('.merge-sum-line').click();
    await expect(added.locator('.merge-sum-row')).toHaveText([/Amos Jilm/, /Elvíra Jilmová/, /Kasián Jilm/]);
    await expect(wizard.locator('.merge-s6-totals')).toHaveText(
        'The totals match: 4 people in the import = 1 joined + 3 new + 0 not added. No broken links. The backup “Before merge” is in Backups.');
    await expect(wizard.locator('.merge-s6-act')).toHaveText(['Show in the tree', 'Undo the merge…', 'Save as a list of people', 'Check the tree', 'Merge history…']);
    await wizard.locator('.merge-s6 .merge-sum-detail').click();
    // Step 5's list read only: no ticks, its search still finds.
    const list = wizard.locator('.merge-s6-list');
    await expect(list.locator('input.merge-s5-cb')).toHaveCount(0);
    await list.locator('.merge-s5-search').fill('kasian');
    await expect(list.locator('.merge-s5-row[data-key^="p:"]')).toHaveText([/Kasián Jilm/]);
    // Esc goes back to the sentences, not out of the guide.
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await expect(wizard.locator('.merge-sum')).toBeVisible();
    // Written: no step before opens any more.
    await expect(wizard.locator('#merge-progress button.merge-step')).toHaveCount(0);
    await expect(wizard.locator('#merge-next')).toHaveText('Done');

    // Check the tree opens the tree's check above the guide, which stays.
    await act(wizard, 'check').click();
    const check = page.locator('#tree-health-modal');
    await expect(check).toBeVisible();
    await check.locator('.stv-close').click();
    await expect(check).toBeHidden();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '6');
});

test('Save as a list of people: a list of the three people the merge added, the button then done', async ({ page }) => {
    const wizard = await openGuide(page);
    await mergeWrite(wizard, 'tree');
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '6');
    await act(wizard, 'list').click();
    await expect(act(wizard, 'list')).toBeDisabled();
    const lists = await page.evaluate(() => window.Strom.DataManager.getPersonLists().map((l: any) => ({
        name: l.name as string,
        people: ((l.personIds ?? []) as string[]).map(id => window.Strom.DataManager.getData().persons[id]?.firstName).sort(),
    })));
    const saved = lists.filter(l => l.name.startsWith('From rodokmen-jilmovi'));
    expect(saved).toHaveLength(1);
    expect(saved[0].people).toEqual(['Amos', 'Elvíra', 'Kasián']);
});

test('Done: the guide closes with the toast and no What next card; the toast\'s Undo takes the write back whole', async ({ page }) => {
    const wizard = await openGuide(page);
    const before = await openPeople(page);
    await mergeWrite(wizard, 'tree');
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '6');
    expect(await openPeople(page)).toEqual(['Amos', 'Elvíra', 'Florentýna', 'Kasián', 'Kvido', 'Teofil']);
    await mergeDone(wizard);

    const t = toast(page);
    await expect(t).toContainText('3 people added to the tree Modřínovi');
    await expect(t.locator('.toast-action')).toHaveText(['Undo', 'What happened']);
    // A merge into a tree that was there: no What next card after it.
    await expect(page.locator('#import-next-card')).toHaveCount(0);

    await t.locator('.toast-action', { hasText: 'Undo' }).click();
    await expect.poll(() => openPeople(page)).toEqual(before);
    expect(await page.evaluate(() => (window.Strom.DataManager.getData().merges ?? []).length)).toBe(0);
});

test('the toast\'s What happened opens step 6 again; Show in the tree closes the guide and highlights the people added', async ({ page }) => {
    const wizard = await openGuide(page);
    await mergeWrite(wizard, 'tree');
    await mergeDone(wizard);
    await toast(page).locator('.toast-action', { hasText: 'What happened' }).click();
    await expect(wizard).toBeVisible();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '6');
    await expect(wizard.locator('#merge-task .merge-step-title')).toHaveText('Merged into the tree Modřínovi');

    await act(wizard, 'show').click();
    await expect(wizard).toBeHidden();
    await expect(page.locator('#evidence-pill .evidence-pill-label')).toContainText('3 people added to the tree Modřínovi');
    const added = await page.evaluate(() => {
        const ms = window.Strom.DataManager.getData().merges ?? [];
        return ms[ms.length - 1]?.added ?? [];
    });
    expect(added).toHaveLength(3);
    // The first person added is centred at once (as Next ›), without a click: their card in the view.
    await expect(page.locator('#evidence-pill .evidence-pill-label')).toContainText('1 / 3');
    await expect(page.locator(`.person-card[data-id="${added[0]}"]`)).toBeInViewport();
    const hit = page.locator('.person-card.evidence-hit');
    await expect(hit.first()).toBeVisible();
    const ids = await hit.evaluateAll(els => els.map(e => (e as HTMLElement).dataset.id));
    expect(ids.every(id => added.includes(id)), JSON.stringify(ids)).toBe(true);
    // Next › steps on to the second.
    await page.locator('#evidence-pill .evidence-pill-next').click();
    await expect(page.locator('#evidence-pill .evidence-pill-label')).toContainText('2 / 3');
    await expect(page.locator(`.person-card[data-id="${added[1]}"]`)).toBeInViewport();
});

test('a new tree: step 6 without Undo the merge…; Show in the tree opens the new tree', async ({ page }) => {
    const wizard = await openGuide(page);
    const before: string[] = await page.evaluate(() => window.Strom.TreeManager.getTrees().map((t: { id: string }) => t.id));
    await mergeWrite(wizard, 'new');
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '6');
    await expect(wizard.locator('#merge-task .merge-step-title')).toHaveText('The new tree Modřínovi + rodokmen-jilmovi was made');
    await expect(wizard.locator('.merge-s6-act')).toHaveText(['Show in the tree', 'Save as a list of people', 'Check the tree', 'Merge history…']);
    await act(wizard, 'show').click();
    await expect(wizard).toBeHidden();
    const id = await page.evaluate((before) =>
        window.Strom.TreeManager.getTrees().find((t: { id: string }) => !before.includes(t.id))?.id, before);
    await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getActiveTreeId())).toBe(id);
});

test.describe('a phone held upright', () => {
    test.use({ viewport: PHONE });

    test('step 6: Done stays on the screen, Show and Undo one under the other over the whole width', async ({ page }) => {
        const wizard = await openGuide(page);
        await mergeWrite(wizard, 'tree');
        await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '6');
        await expect(wizard.locator('#merge-next')).toHaveText('Done');
        await expect(wizard.locator('#merge-next')).toBeInViewport();
        const boxes = await wizard.locator('.merge-s6-acts > .merge-s6-act').evaluateAll(bs => bs.map(b => {
            const r = b.getBoundingClientRect();
            return { x: Math.round(r.left), y: Math.round(r.top) };
        }));
        expect(new Set(boxes.map(b => b.y)).size, JSON.stringify(boxes)).toBe(2);
        expect(new Set(boxes.map(b => b.x)).size, JSON.stringify(boxes)).toBe(1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await mergeDone(wizard);
    });
});
