import { test, expect, Page, TestInfo } from '@playwright/test';
import { pathToFileURL } from 'url';
import { openApp, createFirstPerson, card, addRelation, chooseExportPrivacy, seedBrowseStartSeen } from './helpers.js';

/**
 * Start the standalone-HTML app export from the export dialog. Optionally set an
 * encryption password. Returns after the export-password dialog is ready to
 * confirm.
 */
async function openAppExportDialog(page: Page, password?: string): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showExportDialog());
    await page.evaluate(() => window.Strom.UI.exportTargetTreeApp());
    const pwd = page.locator('#export-password-modal');
    await expect(pwd).toBeVisible();
    await chooseExportPrivacy(pwd, 'full');
    if (password) {
        await pwd.locator('#export-encrypt-toggle').check();
        await pwd.locator('#export-password-input').fill(password);
        await pwd.locator('#export-password-confirm').fill(password);
    }
}

/** No bar of a file over the tree or under it (K082). */
async function expectNoBars(page: Page): Promise<void> {
    await expect(page.locator('#view-mode-banner')).toBeHidden();
    await expect(page.locator('.embedded-mode-banner')).toHaveCount(0);
}

/** Save the just-triggered download as an .html file and open it via file://. */
async function saveAndOpen(page: Page, testInfo: TestInfo, downloadPromise: Promise<import('@playwright/test').Download>): Promise<void> {
    const download = await downloadPromise;
    const out = testInfo.outputPath('exported.html');
    await download.saveAs(out);
    await page.goto(pathToFileURL(out).href);
}

test('exported standalone HTML opens in read-only view mode', async ({ page }, testInfo) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novak', 'female');

    await openAppExportDialog(page);
    await saveAndOpen(page, testInfo, (async () => {
        const [d] = await Promise.all([
            page.waitForEvent('download'),
            page.locator('#export-password-modal').locator('#export-submit-btn').click(),
        ]);
        return d;
    })());

    await expect(page.locator('body')).toHaveClass(/browse-mode/);
    await expectNoBars(page);
    await expect(card(page, 'Jan')).toBeVisible();
    await expect(card(page, 'Marie')).toBeVisible();

    // Editing affordances are hidden in view mode (CSS driven by body.browse-mode).
    await expect(page.locator('#add-person-btn')).toBeHidden();
    await expect(page.locator('.add-person-round')).toBeHidden();
});

test('every stromapp.info link of the exported file carries the exported tree, not the file\'s own default tree', async ({ page }, testInfo) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await page.evaluate(() => {
        const tm = window.Strom.TreeManager;
        tm.renameTree(tm.getActiveTreeId()!, 'Sledovany');
    });

    await openAppExportDialog(page);
    await saveAndOpen(page, testInfo, (async () => {
        const [d] = await Promise.all([
            page.waitForEvent('download'),
            page.locator('#export-password-modal').locator('#export-submit-btn').click(),
        ]);
        return d;
    })());
    await expect(page.locator('body')).toHaveClass(/browse-mode/);

    // The state bubble's link, the info dialog's and the one in About alike.
    for (const id of ['view-mode-go-online', 'embedded-info-go-online', 'about-file-go-online']) {
        await expect(page.locator(`#${id}`)).toHaveAttribute('href', 'https://stromapp.info/run/?import=from-file&name=Sledovany');
    }
    // A file is for other people: no link of it leads to the test build, whichever build made it (1222).
    const beta = await page.locator('a[href]').evaluateAll(as => as.map(a => a.getAttribute('href')!).filter(h => /beta\.stromapp|\/blob\/beta\//.test(h)));
    expect(beta).toEqual([]);
});

test('encrypted exported HTML requires the correct password to reveal the tree', async ({ page }, testInfo) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novak', 'female');

    await openAppExportDialog(page, 'correct-horse');
    await saveAndOpen(page, testInfo, (async () => {
        const [d] = await Promise.all([
            page.waitForEvent('download'),
            page.locator('#export-password-modal').locator('#export-submit-btn').click(),
        ]);
        return d;
    })());

    // The opened file withholds view mode behind a password prompt.
    const prompt = page.locator('#password-prompt-modal');
    await expect(prompt).toBeVisible();
    await expect(page.locator('body')).not.toHaveClass(/browse-mode/);

    // Wrong password: error shown, prompt stays, still locked.
    await prompt.locator('#password-prompt-input').fill('nope');
    await prompt.locator('#password-prompt-input').press('Enter');
    await expect(prompt.locator('#password-prompt-error')).toBeVisible();
    await expect(prompt).toBeVisible();

    // Correct password: prompt closes, tree revealed in view mode.
    await prompt.locator('#password-prompt-input').fill('correct-horse');
    await prompt.locator('#password-prompt-input').press('Enter');
    await expect(prompt).toBeHidden();
    await expect(page.locator('body')).toHaveClass(/browse-mode/);
    await expect(card(page, 'Jan')).toBeVisible();
    await expect(card(page, 'Marie')).toBeVisible();
});

/**
 * Menu 1020 §10: an exported page (view mode) has an Actions menu (P) and a
 * More sheet (T) with what works there, as a gift's (K082) — Anniversaries,
 * Family book, Poster, the fly-through, Tree overview, Statistics, Settings
 * (language, theme) and About; nothing that edits. Before, Actions opened empty.
 */
test.describe('view mode: Actions and More carry what an exported page can do', () => {
    async function exportedTree(page: Page, testInfo: TestInfo): Promise<void> {
        await seedBrowseStartSeen(page);
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await addRelation(page, 'Jan', 'partner', 'Marie', 'Novak', 'female');
        await openAppExportDialog(page);
        await saveAndOpen(page, testInfo, (async () => {
            const [d] = await Promise.all([
                page.waitForEvent('download'),
                page.locator('#export-password-modal').locator('#export-submit-btn').click(),
            ]);
            return d;
        })());
        await expect(page.locator('body')).toHaveClass(/browse-mode/);
        await expect(card(page, 'Jan')).toBeVisible();
    }

    test('a computer: the Actions rows, each one opens', async ({ page }, testInfo) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await exportedTree(page, testInfo);
        const dropdown = page.locator('#actions-menu-dropdown');
        const open = async () => {
            await page.locator('.actions-menu-btn').click();
            await expect(dropdown).toHaveClass(/active/);
        };
        await open();
        // The same "For the family ›" as in editing; About is reached through Settings (menu 1020 D1, D18).
        const rows = (await dropdown.locator(':scope > .tree-switcher-action:visible, :scope > .actions-submenu-wrap:visible > .actions-submenu-row')
            .allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim());
        expect(rows.map(r => r.replace(/\s*\d+$/, ''))).toEqual(['Introduction', 'View mode The tree read-only: no editing, checks or research actions.',
            'Anniversaries', 'Lists of people…', 'Export…', 'For the family ›', 'Tree overview', 'Statistics', 'How Strom works', 'Settings']);
        await expect(page.locator('#actions-view-about-row')).toHaveCount(0);
        // Lists of people read only (spec 084 §2): the badge, no way to change a list.
        await page.locator('#actions-lists-row').click();
        const lists = page.locator('#person-lists-modal');
        await expect(lists.locator('.pl-ro')).toHaveText('Read only');
        await expect(lists.locator('.pl-new, .pl-dots, .pl-more, .pl-pencil')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(lists).toHaveCount(0);

        const viaFamily = async (row: string) => {
            await open();
            await page.locator('#actions-family-row').click();
            await page.locator(row).click();
        };
        await viaFamily('#actions-book-row');
        await expect(page.locator('#book-modal')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.closeBookDialog());
        await viaFamily('#actions-poster-row');
        await expect(page.locator('#poster-modal')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.closePosterDialog());
        await open();
        await page.locator('#actions-settings-row').click();
        await expect(page.locator('#settings-modal')).toHaveClass(/active/);
        // About is reachable from the Settings footer in the view mode too.
        await page.locator('#settings-about').click();
        await expect(page.locator('#settings-modal')).not.toHaveClass(/active/);
        await expect(page.locator('#about-modal')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.closeAboutDialog());
        await viaFamily('#actions-slideshow-row');
        await page.locator('#slideshow-dialog').getByRole('button', { name: 'Start' }).click();
        await expect(page.locator('body')).toHaveClass(/slideshow-mode/);
        await page.evaluate(() => window.Strom.UI.stopSlideshow());
    });

    test('a phone: More has no Undo / Redo, For the family ›, Tree overview, View, Settings | How Strom works | About', async ({ page }, testInfo) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await exportedTree(page, testInfo);
        await expectNoBars(page);
        await page.locator('#bb-view-more').click();
        const sheet = page.locator('.bottom-sheet-menu');
        await expect(sheet).toBeVisible();
        await expect(page.locator('#sheet-undo')).toHaveCount(0);
        const rows = (await sheet.locator('.bottom-sheet-items > .bottom-sheet-item').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim());
        // "For the family ›" as in editing (menu 1020 D18); Full screen where the browser offers it (spec 082 K1.3).
        // The window's selection (spec 098 §10, §12: it works in an exported page too).
        expect(rows.map(r => r.replace(/\s*\d+$/, ''))).toEqual(['View mode The tree read-only: no editing, checks or research actions.', 'Introduction',
            'Anniversaries', 'Lists of people', 'For the family ›', 'Tree overview', 'Statistics', 'Selection No selection ›', 'Full screen']);
        await expect(sheet.locator('.bottom-sheet-pair').last().locator('.bottom-sheet-item')).toHaveText(['Settings', 'How Strom works', 'About Strom']);
        await page.locator('#sheet-family').click();
        await page.locator('#sheet-book').click();
        await expect(page.locator('#book-modal')).toBeVisible();
    });

    test('Actions never opens empty: with no row to show it stays closed', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.addStyleTag({ content: '#actions-menu-dropdown [role="menuitem"] { display: none !important; }' });
        await page.evaluate(() => window.Strom.UI.toggleActionsMenu());
        await expect(page.locator('#actions-menu-dropdown')).not.toHaveClass(/active/);
    });
});

test('lists of people in the exported HTML: shown, opened in the Table and as its scope, never changed (spec 084 §16)', async ({ page }, testInfo) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novak', 'female');
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const ids = Object.values(dm.getData().persons).map(p => p.id);
        const work = dm.createPersonList({ name: 'Letters to write', dynamic: false, personIds: ids })!;
        dm.setPersonListChecklist(work.id, true);
        dm.togglePersonListDone(work.id, ids[0], true);
    });

    await openAppExportDialog(page);
    await saveAndOpen(page, testInfo, (async () => {
        const [d] = await Promise.all([
            page.waitForEvent('download'),
            page.locator('#export-password-modal').locator('#export-submit-btn').click(),
        ]);
        return d;
    })());
    await expect(page.locator('body')).toHaveClass(/browse-mode/);

    await page.evaluate(() => window.Strom.UI.showPersonLists());
    const d = page.locator('#person-lists-modal');
    await expect(d.locator('.pl-ro')).toHaveText('Read only');
    await d.locator('.pl-row', { hasText: 'Letters to write' }).click();
    await expect(d.locator('.pl-person .pl-pname')).toHaveCount(2);
    await expect(d.locator('.pl-person.is-done')).toHaveCount(1);
    // No way to change a list: no New list, ⋯, ×, boxes, handles or Add person.
    await expect(d.locator('.pl-new, .pl-dots, .pl-more, .pl-pencil, .pl-x, .pl-check, .pl-handle, [data-act="add-person"]')).toHaveCount(0);
    await d.locator('[data-act="open-table"]').first().click();
    await expect(d).toHaveCount(0);
    // The list as the window's selection with the scope Selection (spec 098 §11c).
    await expect(page.locator('#table-container .tv-scope-btn')).toHaveAttribute('aria-label', 'Scope: List: Letters to write');
    await expect(page.locator('#table-container .tv-status-count')).toHaveText('2 of 2 people');
});

test('the file shows names as its author\'s app did; a later choice of the reader wins (spec 166 C23)', async ({ page }, testInfo) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Pelynek');
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Rozmarynova', 'female');
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const by = (n: string) => dm.getAllPersons().find(p => p.firstName === n)!.id;
        dm.updatePerson(by('Jan'), { titleBefore: 'Ing.' });
        dm.updatePerson(by('Marie'), { marriedSurname: 'Jitrocelova' });
    });
    // The author: the married surname alone, no titles.
    await page.evaluate(async () => {
        await window.Strom.UI.setSurnameDisplay('married');
        await window.Strom.UI.toggleShowTitles(false);
    });
    await expect(card(page, 'Marie')).not.toContainText('Rozmarynova');

    await openAppExportDialog(page);
    await saveAndOpen(page, testInfo, (async () => {
        const [d] = await Promise.all([
            page.waitForEvent('download'),
            page.locator('#export-password-modal').locator('#export-submit-btn').click(),
        ]);
        return d;
    })());
    await expect(page.locator('body')).toHaveClass(/browse-mode/);

    // The reader's Settings are the defaults (both surnames, titles on); the file's tree shows the author's.
    await expect(card(page, 'Marie')).toContainText('Jitrocelova');
    await expect(card(page, 'Marie')).not.toContainText('Rozmarynova');
    await expect(card(page, 'Jan')).not.toContainText('Ing.');

    // A later choice in the reader's Settings applies.
    await page.evaluate(() => window.Strom.UI.setSurnameDisplay('birth'));
    await expect(card(page, 'Marie')).toContainText('Rozmarynova');
    await expect(card(page, 'Jan')).not.toContainText('Ing.');
    await page.evaluate(() => window.Strom.UI.toggleShowTitles(true));
    await expect(card(page, 'Jan')).toContainText('Ing.');
});
