import { test, expect, Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { readFileSync } from 'fs';
import {
    openApp, createFirstPerson, card, cardAction, addRelation, fillPerson,
    exportTreeJson, importJsonAsNewTree, openTreeActions, runStructure, mergeCreateNewTree, chooseExportPrivacy, focusViaSearch } from './helpers.js';

/** Build a small couple-with-child tree: Jan + Marie, child Petr. */
async function buildFamily(page: Page): Promise<void> {
    await createFirstPerson(page, 'Jan', 'Novak');
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novak', 'female');
    await addRelation(page, 'Jan', 'child', 'Petr', 'Novak');
}

function personCount(page: Page): Promise<number> {
    return page.evaluate(() => Object.keys(window.Strom.DataManager.getData().persons).length);
}

test('JSON round-trip: export a 3-person tree, re-import it as a new tree', { tag: '@smoke' }, async ({ page }) => {
    await openApp(page);
    await buildFamily(page);

    const jsonPath = await exportTreeJson(page);
    const data = JSON.parse(readFileSync(jsonPath, 'utf-8'));
    expect(Object.keys(data.persons)).toHaveLength(3);
    expect(Object.keys(data.partnerships)).toHaveLength(1);

    await importJsonAsNewTree(page, jsonPath, 'Roundtrip');
    // The imported tree is now active; all three persons and the child link survive.
    await expect(page.locator('.tree-switcher-btn .tree-name')).toHaveText('Roundtrip');
    await expect(card(page, 'Jan')).toBeVisible();
    await expect(card(page, 'Marie')).toBeVisible();
    await expect(card(page, 'Petr')).toBeVisible();
    expect(await personCount(page)).toBe(3);
});

test('JSON import carries rich fields: photo, note and a life event survive the real file path', { tag: '@smoke' }, async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Seed', 'Person');

    // Import through the actual <input type=file> the user drives, as a new tree.
    await importJsonAsNewTree(page, 'e2e/fixtures/rich-person.json', 'Rich');
    await expect(page.locator('.tree-switcher-btn .tree-name')).toHaveText('Rich');
    await expect(card(page, 'Bohumil')).toBeVisible();

    // The rich content that a hand-built importer used to drop is all present.
    const rich = await page.evaluate(() => {
        const p = window.Strom.DataManager.getAllPersons()
            .find((x: { firstName: string }) => x.firstName === 'Bohumil') as {
                notes?: string; photo?: string;
                events?: { type: string; participants?: { name?: string }[] }[];
            } | undefined;
        return {
            hasNote: !!p?.notes && p.notes.length > 0,
            hasPhoto: !!p?.photo && p.photo.startsWith('data:image'),
            eventType: p?.events?.[0]?.type,
            godparent: p?.events?.[0]?.participants?.[0]?.name,
        };
    });
    expect(rich.hasNote).toBe(true);
    expect(rich.hasPhoto).toBe(true);
    expect(rich.eventType).toBe('baptism');
    expect(rich.godparent).toBe('Josef Kmotr');
});

test('importing as a new tree leaves the existing tree untouched', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Solo', 'Original'); // unique name (fixtures use "Jan")
    const originalTree = (await page.locator('.tree-switcher-btn .tree-name').textContent())?.trim() || '';

    await importJsonAsNewTree(page, 'e2e/fixtures/family-basic.json', 'Imported');
    await expect(page.locator('.tree-switcher-btn .tree-name')).toHaveText('Imported');
    await expect(card(page, 'Jan')).toBeVisible();   // Jan Fixture
    await expect(card(page, 'Petr')).toBeVisible();  // Petr Fixture

    // The original tree is still there with its person intact.
    await page.locator('.tree-switcher-btn').click();
    await page.locator('.tree-switcher-item', { hasText: originalTree }).first().click();
    await expect(page.locator('.tree-switcher-btn .tree-name')).toHaveText(originalTree);
    await expect(card(page, 'Solo')).toBeVisible();
    await expect.poll(() => personCount(page)).toBe(1);
});

test('GEDCOM export and re-import through the UI preserves names and relations', async ({ page }) => {
    await openApp(page);
    await buildFamily(page);

    // Export as GEDCOM (passwordless dialog).
    await page.evaluate(() => window.Strom.UI.showExportDialog());
    await page.evaluate(() => window.Strom.UI.exportTargetTreeGedcom());
    const pwd = page.locator('#export-password-modal');
    await expect(pwd).toBeVisible();
    // Keep full names (persons without a birth date default to "living").
    await chooseExportPrivacy(pwd, 'full');
    const [gedDownload] = await Promise.all([
        page.waitForEvent('download'),
        pwd.locator('#export-submit-btn').click(),
    ]);
    const gedPath = await gedDownload.path();
    const ged = readFileSync(gedPath, 'utf-8');
    expect(ged).toContain('0 @I1@ INDI');
    expect(ged).toContain('Jan /Novak/');

    // Import it back as a new tree.
    await page.locator('#gedcom-input').setInputFiles(gedPath);
    const result = page.locator('#merge-modal');
    await expect(result).toBeVisible();
    await expect(page.locator('#gedcom-stat-persons')).toHaveText('3');
    await mergeCreateNewTree(page, result, 'From GEDCOM');

    await expect(card(page, 'Jan')).toBeVisible();
    await expect(card(page, 'Marie')).toBeVisible();
    await expect(card(page, 'Petr')).toBeVisible();
});

test('focus export writes only the focused branch, not other families', async ({ page }) => {
    await openApp(page);
    await buildFamily(page); // connected family: Jan + Marie + Petr

    // A second, unrelated family in the same tree (disconnected component).
    await page.evaluate(() => window.Strom.UI.showAddPersonModal());
    await fillPerson(page, 'Standalone', 'Other');
    // A person on their own shows once added (spec 178 §12): the view focuses on them; back to Jan.
    await focusViaSearch(page, 'Jan');
    expect(await personCount(page)).toBe(4);

    // Focus the first family; the unrelated person is not in the visible set.
    await cardAction(page, 'Jan', 'focus');
    await page.evaluate(() => window.Strom.UI.exportFocusedJSON());
    const pwd = page.locator('#export-password-modal');
    await expect(pwd).toBeVisible();
    await chooseExportPrivacy(pwd, 'full');
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        pwd.locator('#export-submit-btn').click(),
    ]);
    const data = JSON.parse(readFileSync(await download.path(), 'utf-8'));
    const names = Object.values(data.persons).map((p: { firstName: string }) => p.firstName);
    expect(names).toContain('Jan');
    expect(names).not.toContain('Standalone');
    expect(Object.keys(data.persons).length).toBeLessThan(4);
});

test('invalid JSON import shows a readable error and keeps existing data', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');

    await page.locator('#file-input').setInputFiles('e2e/fixtures/broken.json');
    // A file handed in without its row: the sentence in a toast with "Choose another file" (9a), no alert.
    const toast = page.locator('.toast:not(.toast--progress)');
    await expect(toast).toContainText('The file cannot be read: it is neither GEDCOM nor a Strom backup.');
    await expect(toast.getByRole('button', { name: 'Choose another file' })).toBeVisible();
    await expect(page.locator('#file-check-modal')).toBeHidden();
    // The app did not crash and the original person is still present.
    await expect(card(page, 'Jan')).toBeVisible();
    expect(await personCount(page)).toBe(1);
});

test('garbage GEDCOM import does not crash the app', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');

    await page.locator('#gedcom-input').setInputFiles('e2e/fixtures/broken.ged');
    // Not a GEDCOM at all: said by a toast (no element carried it), never an
    // empty tree made of it; the app stays alive and the tree is untouched.
    await expect(page.locator('.toast:not(.toast--progress)')).toContainText('The file cannot be read');
    await expect(page.locator('#merge-modal')).toBeHidden();
    await expect(card(page, 'Jan')).toBeVisible();
    expect(await personCount(page)).toBe(1);
});

test('demo tree can be exported and re-imported with the same person count', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(page.locator('#empty-state')).toBeHidden();
    const demoCount = await personCount(page);
    expect(demoCount).toBeGreaterThan(3);

    const jsonPath = await exportTreeJson(page);
    const data = JSON.parse(readFileSync(jsonPath, 'utf-8'));
    expect(Object.keys(data.persons)).toHaveLength(demoCount);

    await importJsonAsNewTree(page, jsonPath, 'Demo Copy');
    expect(await personCount(page)).toBe(demoCount);
});

test('encrypted JSON import: wrong password shows an error, retry with the right one imports', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Tajny', 'Novak');

    // Export the tree as an encrypted JSON.
    await page.evaluate(() => window.Strom.UI.showExportDialog());
    await page.evaluate(() => window.Strom.UI.exportTargetTreeJSON());
    const pwd = page.locator('#export-password-modal');
    await expect(pwd).toBeVisible();
    await pwd.locator('#export-encrypt-toggle').check();
    await pwd.locator('#export-password-input').fill('correct-horse');
    await pwd.locator('#export-password-confirm').fill('correct-horse');
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        pwd.locator('#export-submit-btn').click(),
    ]);
    const filePath = await download.path();

    // Importing it prompts for the password.
    await page.locator('#file-input').setInputFiles(filePath);
    const prompt = page.locator('#password-prompt-modal');
    await expect(prompt).toBeVisible();

    // Wrong password: an error appears and the prompt stays alive for a retry.
    await prompt.locator('#password-prompt-input').fill('nope');
    await prompt.locator('button[type="submit"]').click();
    await expect(prompt.locator('#password-prompt-error')).toBeVisible();

    // Right password on the SAME prompt completes the import.
    await prompt.locator('#password-prompt-input').fill('correct-horse');
    await prompt.locator('button[type="submit"]').click();
    const dialog = page.locator('#import-tree-modal');
    await expect(dialog).toBeVisible();
    await dialog.locator('#import-tree-name').fill('Decrypted');
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(page.locator('.tree-switcher-btn .tree-name')).toHaveText('Decrypted');
    await expect(card(page, 'Tajny')).toBeVisible();
});

test('CSV export downloads a localized person table', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1950' });

    await page.evaluate(() => window.Strom.UI.showExportDialog());
    await page.evaluate(() => window.Strom.UI.exportTargetTreeCsv());
    const pwd = page.locator('#export-password-modal');
    await expect(pwd).toBeVisible();
    await chooseExportPrivacy(pwd, 'full');
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        pwd.locator('#export-submit-btn').click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
    const path = await download.path();
    const text = readFileSync(path!, 'utf-8');
    expect(text).toContain('First name;Last name');
    expect(text).toContain('Jan;Novak');
});

test('GEDCOM import: rich summary + bulk media attach by file name', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Seed', 'Person');
    await page.locator('#gedcom-input').setInputFiles('e2e/fixtures/media-refs.ged');

    const dialog = page.locator('#merge-modal');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#gedcom-stat-persons')).toHaveText('2');
    // External media offer is visible and names the count.
    const mediaRow = dialog.locator('#gedcom-media-row');
    await expect(mediaRow).toBeVisible();
    await expect(mediaRow).toContainText('2');

    // Attach the folder contents — one file matches by basename.
    await page.locator('#gedcom-media-input').setInputFiles('e2e/fixtures/avatar.png');
    await expect(page.locator('.toast')).toContainText('1');
    // One ref remains (missing-photo.jpg), the row stays with count 1.
    await expect(mediaRow).toContainText('1');
    // Photos tile appears.
    await expect(dialog.locator('#gedcom-stat-photos')).toHaveText('1');

    // Import as new tree: the photo really lands on Jan.
    await mergeCreateNewTree(page, dialog);
    const hasPhoto = await page.evaluate(() => {
        const jan = window.Strom.DataManager.getAllPersons().find((p: { firstName: string }) => p.firstName === 'Jan');
        // An image stored with the tree is held as its pool reference (spec 135).
        return !!jan?.photo && (jan.photo.startsWith('data:image') || jan.photo.startsWith('\u0000sm:'));
    });
    expect(hasPhoto).toBe(true);
});

test('GEDCOM import: pictures at citations come from a picked folder to their sources, two that fit are not guessed (spec 214)', async ({ page }, testInfo) => {
    await openApp(page);
    await createFirstPerson(page, 'Seed', 'Person');
    await page.locator('#gedcom-input').setInputFiles('test/fixtures/gedcom/paf-citation-media.ged');
    const dialog = page.locator('#merge-modal');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#gedcom-stat-detail')).toContainText('Transcripts at citations: 1. They are not shown in Strom; the export “Back to PAF” returns them.');
    const text = dialog.locator('#gedcom-media-text');
    await expect(text).toHaveText(/^The file references 4 external media files: 1 on people, 3 at source citations \(/);

    // foto/zk_n.jpg and its copy elsewhere (the folder decides), zk_z.jpg twice (nothing decides), no zk_s.jpg.
    const root = testInfo.outputPath('disk');
    for (const f of ['foto/portret.jpg', 'foto/zk_n.jpg', 'kopie/zk_n.jpg', 'a/zk_z.jpg', 'b/zk_z.jpg']) {
        fs.mkdirSync(path.join(root, path.dirname(f)), { recursive: true });
        fs.copyFileSync('e2e/fixtures/avatar.png', path.join(root, f));
    }
    await expect(dialog.locator('#gedcom-media-folder-btn')).toBeVisible();
    await page.locator('#gedcom-media-folder').setInputFiles(root);
    await expect(page.locator('.toast').last()).toContainText('Attached 2 of 4 referenced files: 1 portrait, 0 attachments, 1 source image.');
    await expect(text).toHaveText(/^The file references 2 external media files: 0 on people, 2 at source citations \(.*Not attached, because several files fit: zk_z\.jpg \(1\)\.$/s);

    // The one file chosen by hand settles it.
    await page.locator('#gedcom-media-input').setInputFiles(path.join(root, 'a/zk_z.jpg'));
    await expect(text).toHaveText(/^The file references 1 external media file: 0 on people, 1 at source citations \([^:]*$/);

    await mergeCreateNewTree(page, dialog);
    const sources = await page.evaluate(() => {
        const data = window.Strom.DataManager.getData();
        const media = Object.values((data as unknown as { media?: Record<string, { places?: { sourceId?: string }[] }> }).media ?? {});
        return Object.values(data.sources ?? {}).map(s => [s.note ?? '', media.filter(m => m.places?.some(p => p.sourceId === s.id)).length]);
    });
    expect(sources.sort()).toEqual([['', 0], ['DA, sig. 1, sn. 052', 1], ['DA, sig. 2, sn. 14', 1]]);
});

test('GEDCOM import: photos referenced by URL download directly (MyHeritage)', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Seed', 'Person');
    // Serve the CDN URL from the test fixture.
    await page.route('https://cdn.mh-test.example/**', route =>
        route.fulfill({ path: 'e2e/fixtures/avatar.png', contentType: 'image/png' }));

    await page.locator('#gedcom-input').setInputFiles('e2e/fixtures/mh-style.ged');
    const dialog = page.locator('#merge-modal');
    await expect(dialog).toBeVisible();

    const downloadBtn = dialog.locator('#gedcom-media-download');
    await expect(downloadBtn).toBeVisible();
    await downloadBtn.click();
    await expect(page.locator('.toast')).toContainText('1');
    await expect(dialog.locator('#gedcom-stat-photos')).toHaveText('1');
    // All refs resolved — the media row disappears.
    await expect(dialog.locator('#gedcom-media-row')).toBeHidden();
});

test('GEDCOM import: photos by URL that cannot be downloaded say so, with their count (T54)', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Seed', 'Person');
    // The CDN link has expired.
    await page.route('https://cdn.mh-test.example/**', route => route.fulfill({ status: 403, body: '' }));

    await page.locator('#gedcom-input').setInputFiles('e2e/fixtures/mh-style.ged');
    const dialog = page.locator('#merge-modal');
    await expect(dialog).toBeVisible();
    // An earlier change's "Undo" pill on the screen (the seed person's): it must not ride in this message.
    await page.evaluate(() => (window as unknown as { Strom: { UI: { showUndoToast(d: string): void } } }).Strom.UI.showUndoToast('Seed Person added'));
    await dialog.locator('#gedcom-media-download').click();
    await expect(page.locator('.toast').last()).toHaveText(/The photos could not be downloaded \(1\)\./);
    await expect(page.locator('.toast').last()).not.toContainText('None of the selected files');
    // No "Undo" of the earlier change rides in the message (read at once: the pill would lend it as the message shows).
    expect(await page.locator('.toast').last().textContent()).not.toContain('Undo');
    await expect(page.locator('.undo-toast')).toHaveCount(0);
    // The link stays offered, with its own label again (T54, tester round 2: "Downloading photos… 1/1" stood).
    const btn = dialog.locator('#gedcom-media-download');
    await expect(btn).toBeVisible();
    await expect(btn).toHaveText('Download photos from the internet');
    await expect(btn).toBeEnabled();
});

test('plain GEDCOM import clears stale manager intent: the guide offers the open tree', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Emil', 'Fisek');
    await page.route('https://cdn.mh-test.example/**', route =>
        route.fulfill({ path: 'e2e/fixtures/avatar.png', contentType: 'image/png' }));

    // Leave a STALE manager flag from an earlier (abandoned) manager import.
    await page.evaluate(() => { (window.Strom.UI as unknown as { importFromTreeManager: boolean }).importFromTreeManager = true; });

    // Plain path: the main "Import GEDCOM" entry clears that stale intent.
    await page.evaluate(() => window.Strom.UI.startGedcomImportPlain());
    await page.locator('#gedcom-input').setInputFiles('e2e/fixtures/mh-style.ged');
    const dialog = page.locator('#merge-modal');
    await expect(dialog).toBeVisible();
    await dialog.locator('#gedcom-media-download').click();
    await expect(page.locator('.toast')).toContainText('1');

    // The guide made it a new tree, not into the open tree (that intent was cleared).
    await expect(dialog.locator('.merge-step1')).toHaveAttribute('data-way', 'add');
    await mergeCreateNewTree(page, dialog);
});

test('make a tree from the current view creates a separate tree of the shown people', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    const treesBefore = await page.evaluate(() => window.Strom.TreeManager.getTrees().length);
    const shown = await page.evaluate(() => window.Strom.TreeRenderer.getVisiblePersonIds().size);

    const original = await page.evaluate(() => window.Strom.TreeManager.getTreeMetadata(window.Strom.TreeManager.getActiveTreeId()!)!.name);

    // ⋯ → Tree: → Change structure… → From a selection → Current view → Continue → summary → Create tree.
    await runStructure(page, 'makeTree', await openTreeActions(page));
    const dialog = page.locator('#structure-modal');
    await expect(dialog.locator('#structure-who-tab-view')).toHaveAttribute('aria-selected', 'true');
    await expect(dialog.locator('.structure-who-chosen')).toHaveText(`Selected: cut · ${shown} people`);
    await dialog.locator('[data-action="continue"]').click();
    await expect(dialog).toHaveAttribute('data-step', 'summary');
    await expect(dialog.locator('.structure-stat b').first()).toHaveText(/^\d+$/);
    // The name: the tree's and what was chosen.
    await expect(dialog.locator('#structure-name')).toHaveValue(`${original} — cut`);
    await dialog.getByRole('button', { name: 'Create tree' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.toast', { hasText: `Tree “${original} — cut” created` })).toBeVisible();

    // A new tree exists and it is now active; it has at most the shown people.
    const treesAfter = await page.evaluate(() => window.Strom.TreeManager.getTrees().length);
    expect(treesAfter).toBe(treesBefore + 1);
    const count = await page.evaluate(() =>
        Object.keys(window.Strom.DataManager.getData().persons).length);
    expect(count).toBeGreaterThan(1);
    expect(count).toBeLessThanOrEqual(shown + 2);   // + possible glue partners
});

test('after an import with data issues the tree check opens on them (M6)', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Seed', 'Person');
    const bad = {
        version: 11,
        persons: { p1: { id: 'p1', firstName: 'Jan', lastName: 'Novak', gender: 'male',
            isPlaceholder: false, parentIds: [], childIds: [], partnerships: [],
            birthDate: '1950', deathDate: '1940' } },
        partnerships: {},
    };
    await page.evaluate((data) => {
        const dt = new DataTransfer();
        const file = new File([JSON.stringify(data)], 'bad.json', { type: 'application/json' });
        dt.items.add(file);
        const input = document.getElementById('file-input') as HTMLInputElement;
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    }, bad);
    const importDialog = page.locator('#import-tree-modal');
    await expect(importDialog).toBeVisible();
    await importDialog.getByRole('button', { name: 'Import' }).click();

    // The tree check's report opens on its data issues, no question first (091 D1).
    await expect(page.locator('#tree-health-modal')).toBeVisible();
    await expect(page.locator('#confirmation-modal')).not.toHaveClass(/active/);
    await expect(page.locator('#tree-health-modal')).toContainText(/Death date is before birth|before birth/i);
});
