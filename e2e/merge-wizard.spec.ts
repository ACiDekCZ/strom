import { readFileSync } from 'node:fs';
import { test, expect, type Download, type Locator, type Page } from '@playwright/test';
import { openApp, importJsonAsNewTree, mergeCompare, mergeCurrentStep, mergeDecide, mergePair, mergeRow, mergeSetMode, mergeToStep5, mergeWriteAndSwitch, mergeGroupsLoose, expectMergeCount, mergeGoToStep, mergeCounts, mergeOpenList, mergeDetail } from './helpers.js';

/**
 * The import guide's frame (spec 134 §1): a GEDCOM file merged into the open
 * tree opens the guide on its way; the counts come from the plan and add up to the
 * file's people; Esc with decisions asks Discard / Save for later / Continue.
 * The families Modřín (the tree) and Jilm (the file) are invented.
 */
test('a GEDCOM file opens the guide; Esc after the comparison asks with three buttons', async ({ page }) => {
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');

    await page.locator('#gedcom-input').setInputFiles('e2e/fixtures/rodokmen-jilmovi.ged');
    const result = page.locator('#merge-modal');
    await expect(result).toBeVisible();

    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await expect(wizard.locator('#merge-route')).toContainText('Modřínovi');

    // Three steps are promised, the first one current; none leads anywhere yet.
    await expect(wizard.locator('.merge-progress-short')).toHaveText('Step 1 of 3 · From where to where');
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '1');
    await expect(wizard.locator('#merge-progress button.merge-step')).toHaveCount(0);
    await expect(wizard.locator('#merge-task .merge-step-title')).toBeFocused();

    // Before the comparison: Cancel, no Back, the primary compares.
    await expect(wizard.locator('#merge-cancel')).toBeVisible();
    await expect(wizard.locator('#merge-back')).toBeHidden();
    await expect(wizard.locator('#merge-next')).toContainText('Modřínovi');
    await wizard.locator('#merge-next').click();

    // Step 2: step 1 is done (a button of the list), the four counts add up to the file's 4 people.
    await expect(wizard.locator('#merge-progress')).toHaveAttribute('data-step', '2');
    await expect(wizard.locator('#merge-step-list button.merge-step[data-step="1"]')).toBeAttached();
    const c = await mergeCounts(wizard);
    expect(c.joined + c.added + c.skipped + c.pending).toBe(4);
    await mergePair(wizard, 'Kvido');
    await expect(wizard.locator('#merge-back')).toBeVisible();
    await expect(wizard.locator('#merge-save-later')).toBeVisible();

    // A decision, then Esc: the 1b question with its three buttons.
    await mergeDecide(wizard, 'Kasián', 'skip');
    // Opened from the overview: the first Esc goes back there, the next one asks.
    await page.keyboard.press('Escape');
    await expect(wizard.locator('#merge-match-list')).toBeVisible();
    await page.keyboard.press('Escape');
    const ask = page.locator('#merge-close-confirm');
    await expect(ask).toBeVisible();
    await expect(ask.locator('button')).toHaveCount(3);
    await expect(ask.locator('.merge-close-message')).toHaveText('Nothing was written. This can be saved and finished later. 1 group with no link to the tree is still to be decided.');
});

/** The tree Modřínovi, the file of the Jilms merged into it: the guide on step 1. */
async function openGuide(page: Page): Promise<Locator> {
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');
    await page.locator('#gedcom-input').setInputFiles('e2e/fixtures/rodokmen-jilmovi.ged');
    const result = page.locator('#merge-modal');
    await expect(result).toBeVisible();
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    return wizard;
}

/** The people (no "?" stand-ins) of the tree named `name`. */
async function peopleOf(page: Page, name: string): Promise<string[]> {
    return page.evaluate(async (name) => {
        const TM = window.Strom.TreeManager;
        const id = TM.getTrees().find((t: { name: string }) => t.name === name)?.id;
        const d = id ? await TM.getTreeData(id) : null;
        return d ? Object.values(d.persons).filter((p: any) => !p.isPlaceholder).map((p: any) => p.firstName).sort() : [];
    }, name);
}

/** Kasián's row of the overview, a new person of the file. */
async function kasian(wizard: Locator): Promise<Locator> {
    await mergeOpenList(wizard);
    return mergeRow(wizard, 'Kasián', 'new');
}

// (A pair left to decide holding the write: unknown-name-merge.spec.ts and import-extra.spec.ts.)
test('Back keeps the decisions; step 5 writes a new tree named after both and the tree stays as it was', async ({ page }) => {
    const wizard = await openGuide(page);
    await mergeCompare(wizard);

    // Kvido is joined at once; Kasián is not to be added.
    await expectMergeCount(wizard, 'joined', 1);
    await expectMergeCount(wizard, 'added', 3);
    await mergeDecide(wizard, 'Kasián', 'skip', 'new');
    await expectMergeCount(wizard, 'added', 2);
    await expectMergeCount(wizard, 'skipped', 1);
    // On to Whom to add (a group with no way to the tree waits there), then to the summary.
    await expect(wizard.locator('#merge-next')).toHaveText('Continue: Whom to add');
    await wizard.locator('#merge-next').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '3');
    await expect(wizard.locator('#merge-step-body .merge-s3-count')).toHaveText('2 of 2 new selected');
    await mergeGroupsLoose(wizard);
    await expect(wizard.locator('#merge-next')).toHaveText('Continue to the summary');
    await wizard.locator('#merge-next').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '5');
    await expect(wizard.locator('#merge-task .merge-step-title')).toHaveText('What happens once written');
    await mergeDetail(wizard);
    // Into the tree itself by default; into a new tree says the tree stays as it is (K6.3).
    await expect(wizard.locator('.merge-s5-into [data-into="tree"]')).toHaveAttribute('aria-checked', 'true');
    await expect(wizard.locator('#merge-next')).toHaveText('Add 2 people and join 1');
    await wizard.locator('.merge-s5-into [data-into="new"]').click();
    await expect(wizard.locator('#merge-step-body')).toContainText('Modřínovi stays unchanged');
    await expect(wizard.locator('#merge-step-body')).toContainText('“Modřínovi + rodokmen-jilmovi”');
    await expect(wizard.locator('#merge-next')).toHaveText('Create a tree with 5 people');

    // Back to step 3 and step 2: the decision is still there.
    await wizard.locator('#merge-back').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '3');
    await wizard.locator('#merge-back').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '2');
    await expect(await kasian(wizard)).toHaveAttribute('data-fate', 'skipped');
    // Step 1 again (a done step is a button), and on without a new comparison.
    await mergeGoToStep(wizard, 1);
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '1');
    await expect(wizard.locator('#merge-next')).toHaveText('Continue: Same people');
    await wizard.locator('#merge-next').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '2');
    await expect(await kasian(wizard)).toHaveAttribute('data-fate', 'skipped');
    await expectMergeCount(wizard, 'skipped', 1);

    // The write: no question about the name, a new tree "{tree} + {file}".
    const merged = await mergeWriteAndSwitch(page, wizard);
    expect(merged.name).toBe('Modřínovi + rodokmen-jilmovi');
    expect(await peopleOf(page, merged.name)).toEqual(['Amos', 'Elvíra', 'Florentýna', 'Kvido', 'Teofil']);
    expect(await peopleOf(page, 'Modřínovi')).toEqual(['Florentýna', 'Kvido', 'Teofil']);
    expect(await page.evaluate(() => window.Strom.MergerUI.hasPendingMerges())).toBe(false);
});

test('Save for later keeps the decision and the step; the merge goes on from Manage trees', async ({ page }) => {
    const wizard = await openGuide(page);
    await mergeCompare(wizard);
    await mergeDecide(wizard, 'Kasián', 'skip', 'new');
    await expectMergeCount(wizard, 'skipped', 1);

    await wizard.locator('#merge-save-later').click();
    await expect(wizard).toBeHidden();
    // The toast says where it waits (13j).
    await expect(page.locator('.toast')).toHaveText('Saved for later. It can be continued in Manage trees, by the tree Modřínovi.');
    await expect.poll(() => page.evaluate(async () =>
        (await window.Strom.MergerUI.getPendingMergeInfo()).saved.length)).toBe(1);
    await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
    // Under the row of the tree it merges into (spec 139 §9.1).
    const pending = page.locator('#tree-manager-modal .tree-manager-item:has(.tree-manager-item-name:text-is("Modřínovi")) .tree-manager-item-pending');
    await expect(pending).toHaveCount(1);
    expect(await peopleOf(page, 'Modřínovi')).toEqual(['Florentýna', 'Kvido', 'Teofil']);

    await pending.locator('.pending-merge-resume').click();
    await expect(wizard).toBeVisible();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '2');
    await expect(await kasian(wizard)).toHaveAttribute('data-fate', 'skipped');
    await expectMergeCount(wizard, 'skipped', 1);
});

/**
 * Everything stored about the trees: the tree index (metadata), every tree's
 * data as stored (its merge records with it), the backups and the files.
 */
async function storedImprint(page: Page): Promise<string> {
    return page.evaluate(async () => {
        const TM = window.Strom.TreeManager;
        await TM.flush();
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const r = indexedDB.open('strom-db');
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
        });
        const dump = (store: string): Promise<Array<[IDBValidKey, unknown]>> => new Promise((resolve, reject) => {
            const os = db.transaction(store, 'readonly').objectStore(store);
            const keys = os.getAllKeys();
            const values = os.getAll();
            values.onsuccess = () => resolve((keys.result as IDBValidKey[]).map((k, i) => [k, values.result[i]]));
            values.onerror = () => reject(values.error);
        });
        const stored = { trees: await dump('trees'), snapshots: await dump('snapshots'), media: await dump('media') };
        db.close();
        const data = await Promise.all(TM.getTrees().map((t: { id: string }) => TM.getTreeData(t.id)));
        const merges = data.map((d: { merges?: unknown[] } | null) => d?.merges?.length ?? 0);
        return JSON.stringify({ index: TM.getTrees(), stored, data, merges });
    });
}

test('Only compare: the same steps, step 6 skipped, step 5 saves the list and nothing is written (K10.1)', async ({ page }) => {
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');
    const before = await storedImprint(page);
    expect(before).toContain('Florentýna');

    await page.locator('#gedcom-input').setInputFiles('e2e/fixtures/rodokmen-jilmovi.ged');
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await mergeSetMode(wizard, 'compare');
    await expect(wizard.locator('#merge-title')).toHaveText('Comparison (nothing is written)');
    await mergeCompare(wizard);
    // No write, no result: the summary is the last step of the way.
    const steps = wizard.locator('#merge-step-list .merge-step');
    await expect(steps.last()).toHaveAttribute('data-step', '5');
    await mergeToStep5(wizard);
    await expect(steps.last()).toHaveAttribute('data-step', '5');
    await expect(wizard.locator('#merge-foot-note')).toContainText('Nothing has been written yet.');
    await expect(wizard.locator('#merge-next')).toHaveText('Save the list…');
    const downloads: Download[] = [];
    page.on('download', d => downloads.push(d));
    await wizard.locator('#merge-next').click();
    await expect(wizard).toBeHidden();
    await expect.poll(() => downloads.map(d => d.suggestedFilename()).sort()).toEqual(['rodokmen-jilmovi-plan.json', 'rodokmen-jilmovi-plan.txt']);

    // The list as a write saves it (exportPlan): the route, the groups, the plan as JSON.
    const read = async (name: string): Promise<string> =>
        readFileSync((await downloads.find(d => d.suggestedFilename() === name)!.path())!, 'utf8');
    const txt = await read('rodokmen-jilmovi-plan.txt');
    expect(txt.split('\n')[0]).toBe('What will happen: rodokmen-jilmovi.ged → Modřínovi');
    expect(txt).toMatch(/^New \(3\)$/m);
    expect(txt).toMatch(/^Joined \(1\)$/m);
    expect(txt).toContain('+ K. J.');
    expect(txt).toContain('= K. M. · joined with K. M.');
    expect(txt).toContain('Joined 1 · New 3 · Not added 0 · To decide 0 · = 4 people in the import');
    expect(JSON.parse(await read('rodokmen-jilmovi-plan.json'))).toMatchObject({ mode: 'compare' });

    // The trees, their data, records and backups exactly as before the guide.
    expect(await storedImprint(page)).toBe(before);
    expect(await peopleOf(page, 'Modřínovi')).toEqual(['Florentýna', 'Kvido', 'Teofil']);
});

test('step 2 by keys: ↑ ↓ choose the pair, the letters decide, a letter typed into the search is the search\'s', async ({ page }) => {
    const wizard = await openGuide(page);
    await mergeCompare(wizard);
    // Nothing only offered: the overview first; Kvido's pair asked about again has its grid and keys.
    await mergePair(wizard, 'Kvido');
    await wizard.locator('.merge-change').click();
    await expect(wizard.locator('#merge-pair .pair')).toContainText('Kvido');
    await expect(wizard.locator('#merge-answer .merge-dec .kbd')).toHaveText(['S', 'N']);
    await expect(wizard.locator('#merge-pair .merge-other-ways .kbd')).toHaveText(['A', 'X']);
    await page.keyboard.press('Escape');
    await expect(wizard.locator('#merge-answer')).toBeHidden();

    // The overview: ↓ from Kvido to the new people, Enter opens one, X leaves it out.
    await mergeOpenList(wizard);
    const all = wizard.locator('#merge-match-list .merge-item');
    await expect(all).toHaveCount(4);
    const rows = wizard.locator('#merge-match-list .merge-item[data-part="new"]');
    await expect(rows).toHaveCount(3);
    await mergeRow(wizard, 'Kvido').focus();
    await page.keyboard.press('ArrowDown');
    await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(rows.nth(1)).toBeFocused();
    const name = (await rows.nth(1).locator('.merge-item-name .merge-pn').textContent())!;
    await page.keyboard.press('Enter');
    await expect(wizard.locator('#merge-pair .merge-pair-title')).toContainText(name);
    await page.keyboard.press('x');
    await expect(wizard.locator('#merge-pair .merge-decided')).toContainText('not added');
    await expectMergeCount(wizard, 'skipped', 1);
    // Change makes it a new person again.
    await wizard.locator('.merge-change').focus();
    await page.keyboard.press('Enter');
    await mergeOpenList(wizard);
    await expect(mergeRow(wizard, name)).toHaveAttribute('data-fate', 'added');
    await expectMergeCount(wizard, 'skipped', 0);

    // In the search a letter is typed, nothing is decided.
    const search = wizard.locator('.merge-s2-q');
    await search.fill('');
    await search.pressSequentially('kas');
    await expect(search).toHaveValue('kas');
    await expect(all).toHaveCount(1);
    await page.keyboard.press('x');
    await expect(search).toHaveValue('kasx');
    await expectMergeCount(wizard, 'skipped', 0);
});
