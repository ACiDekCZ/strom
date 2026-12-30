/**
 * An HTML file opened from disk has no bar over the tree or under it (K082):
 * by default it opens in View mode; with "Open in view mode" off it is saved
 * in the browser and opens ready to edit; Edit and that opening say in one
 * short message where the changes stay; the way to stromapp.info is in the
 * View mode's bubble and in About. What is stored in the browser is never
 * replaced silently. Invented names only.
 */
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'fs';
import { pathToFileURL } from 'url';
import { openApp, createFirstPerson, addRelation, card, waitForPersist, chooseExportPrivacy, seedBrowseStartSeen } from './helpers.js';

const LOCAL_ONLY = 'Changes stay in this browser only.';

/** Export › HTML of the open tree through its dialog; `on`: the switch "Open in view mode". */
async function exportHtml(page: Page, testInfo: TestInfo, on: boolean, password?: string): Promise<string> {
    await page.evaluate(() => window.Strom.UI.showExportDialog());
    await page.evaluate(() => window.Strom.UI.exportTargetTreeApp());
    return saveFromDialog(page, testInfo, on, password);
}

async function saveFromDialog(page: Page, testInfo: TestInfo, on: boolean, password?: string): Promise<string> {
    const dialog = page.locator('#export-password-modal');
    await expect(dialog).toBeVisible();
    await chooseExportPrivacy(dialog, 'full');
    const sw = dialog.locator('#export-view-mode .osw');
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    if (!on) await sw.click();
    if (password) {
        await dialog.locator('#export-encrypt-toggle').check();
        await dialog.locator('#export-password-input').fill(password);
        await dialog.locator('#export-password-confirm').fill(password);
    }
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.locator('#export-submit-btn').click()]);
    const out = testInfo.outputPath(`file-${on ? 'view' : 'edit'}.html`);
    await download.saveAs(out);
    return pathToFileURL(out).href;
}

async function expectNoBars(page: Page): Promise<void> {
    await expect(page.locator('#view-mode-banner')).toBeHidden();
    await expect(page.locator('.embedded-mode-banner')).toHaveCount(0);
    await expect(page.getByText('Standalone file', { exact: true }).filter({ visible: true })).toHaveCount(0);
}

async function expectAboutLink(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showAboutDialog());
    await expect(page.locator('#about-file-go-online')).toBeVisible();
    await expect(page.locator('#about-file-go-online')).toHaveAttribute('href', /stromapp\.info\/run\/\?import=from-file/);
    await page.evaluate(() => window.Strom.UI.closeAboutDialog());
}

const treesWithPeople = (page: Page) =>
    page.evaluate(() => window.Strom.TreeManager.getTrees().filter(t => (t.personCount ?? 0) > 0).map(t => t.name));

async function seedCouple(page: Page): Promise<void> {
    await seedBrowseStartSeen(page);
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novak', 'female');
}

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test.describe(`${size.width}`, () => {
        test('the switch on: View mode without bars; Edit brings none and says where the changes stay', async ({ page }, testInfo) => {
            await seedCouple(page);
            const url = await exportHtml(page, testInfo, true);
            await page.setViewportSize(size);
            await page.goto(url);
            await expect(card(page, 'Jan')).toBeVisible();
            await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
            await expectNoBars(page);
            expect(await treesWithPeople(page)).toEqual([]);
            await expectAboutLink(page);

            await page.locator('#vw-state-btn').click();
            if (size.width <= 640) {
                await expect(page.locator('.bottom-sheet-menu')).toContainText('stromapp.info');
                await page.locator('#sheet-browse-edit').click();
            } else {
                await expect(page.locator('.vw-why').getByRole('button', { name: 'Go to stromapp.info' })).toBeVisible();
                await expect(page.locator('#view-mode-go-online')).toHaveAttribute('href', /import=from-file/);
                await page.keyboard.press('Escape');
                await page.locator('#vw-edit-btn').click();
            }
            await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
            await expect(page.locator('.toast', { hasText: 'this browser' }).first()).toBeVisible();
            await expectNoBars(page);
            await expectAboutLink(page);
            expect(await treesWithPeople(page)).toHaveLength(1);
        });

        test('the switch off: ready to edit at once, saved here, without bars, one message; again: the stored tree is offered', async ({ page }, testInfo) => {
            await seedCouple(page);
            const url = await exportHtml(page, testInfo, false);
            await page.setViewportSize(size);
            await page.goto(url);
            await expect(card(page, 'Jan')).toBeVisible();
            await expect(page.getByText(LOCAL_ONLY).filter({ visible: true })).toHaveCount(1);
            await expect(page.locator('body')).not.toHaveClass(/\b(browse|view)-mode\b/);
            await expect(page.locator('#share-welcome-modal')).toBeHidden();
            await expect(page.locator('#existing-export-modal')).toBeHidden();
            await expectNoBars(page);
            expect(await page.evaluate(() => window.Strom.DataManager.isReadOnly())).toBe(false);
            expect(await treesWithPeople(page)).toHaveLength(1);
            await expectAboutLink(page);
            await waitForPersist(page, 'Marie');

            await page.goto(url);
            await expect(page.locator('#existing-export-modal')).toBeVisible();
            expect(await treesWithPeople(page)).toHaveLength(1);
        });
    });
}

for (const on of [true, false]) {
    test(`changes stored in the browser are not lost by opening the file again nor by Edit (switch ${on ? 'on' : 'off'})`, async ({ page }, testInfo) => {
        await seedCouple(page);
        const url = await exportHtml(page, testInfo, on);
        await page.goto(url);
        if (on) await page.locator('#vw-edit-btn').click();
        await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
        await expect(card(page, 'Jan')).toBeVisible();
        await waitForPersist(page, 'Marie');
        await page.waitForTimeout(50);
        // Newer than the file: a child added here.
        await addRelation(page, 'Jan', 'child', 'Pozdni', 'Novak', 'male');
        await waitForPersist(page, 'Pozdni');
        const stored = () => page.evaluate(async () => {
            const out: string[][] = [];
            for (const t of window.Strom.TreeManager.getTrees()) {
                out.push(Object.values((await window.Strom.TreeManager.getTreeData(t.id))?.persons ?? {}).map(p => p.firstName).sort());
            }
            return out;
        });
        const kept = [['Jan', 'Marie', 'Pozdni']];

        await page.goto(url);
        const existing = page.locator('#existing-export-modal');
        await expect(existing).toBeVisible();
        await expect(existing.locator('#existing-export-changed')).toContainText('The copy was edited');
        expect(await stored()).toEqual(kept);
        // The file's own state, then Edit: asked again, nothing written.
        await existing.getByRole('button', { name: 'View the tree from the file' }).click();
        await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
        await expect(card(page, 'Pozdni')).toHaveCount(0);
        await page.locator('#vw-edit-btn').click();
        await expect(existing).toBeVisible();
        expect(await stored()).toEqual(kept);
        await existing.getByRole('button', { name: 'Continue in the saved copy' }).click();
        await expect(card(page, 'Pozdni')).toBeVisible();
        expect(await stored()).toEqual(kept);
        await expectNoBars(page);
    });
}

test('an encrypted file with the switch off: its password first, then ready to edit', async ({ page }, testInfo) => {
    await seedCouple(page);
    const url = await exportHtml(page, testInfo, false, 'correct-horse');
    await page.goto(url);
    const prompt = page.locator('#password-prompt-modal');
    await expect(prompt).toBeVisible();
    expect(await treesWithPeople(page)).toEqual([]);
    await prompt.locator('#password-prompt-input').fill('correct-horse');
    await prompt.locator('#password-prompt-input').press('Enter');
    await expect(prompt).toBeHidden();
    await expect(card(page, 'Jan')).toBeVisible();
    await expect(page.getByText(LOCAL_ONLY).filter({ visible: true })).toHaveCount(1);
    await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    await expectNoBars(page);
    expect(await treesWithPeople(page)).toHaveLength(1);
});

test('"Export all" with the switch off: every tree saved here, the one the file shows stays open', async ({ page }, testInfo) => {
    await seedCouple(page);
    await waitForPersist(page, 'Marie');
    const first = await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()!.id);
    const other = { version: 1, persons: { k: { id: 'k', firstName: 'Karel', lastName: 'Dvorak', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] } }, partnerships: {} };
    await page.evaluate(async (data) => { await window.Strom.DataManager.importAsNewTree(data as never, 'Second'); }, other);
    await waitForPersist(page, 'Karel');
    // The first tree open: it is not the last one of the file.
    await page.evaluate(async (id) => { await window.Strom.DataManager.switchTree(id); }, first);
    await expect(card(page, 'Jan')).toBeVisible();
    await page.evaluate(() => window.Strom.UI.showExportAllDialog());
    await page.locator('#export-all-modal .menu-option', { hasText: 'Export as app' }).click();
    const url = await saveFromDialog(page, testInfo, false);
    await page.goto(url);
    await expect(card(page, 'Jan')).toBeVisible();
    await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    await expectNoBars(page);
    expect(await treesWithPeople(page)).toHaveLength(2);
});

test('a quick save, a share and a cut without the choice open in View mode; a cut with the switch off to edit', async ({ page }, testInfo) => {
    await seedCouple(page);
    // A quick save's dialog has no switch: as with it on.
    const quick = await page.evaluate(() => {
        const ui = window.Strom.UI;
        ui.showExportPasswordDialog(async () => { /* not saved */ }, false, { format: 'html', quick: { hint: 'Quick' } } as never);
        const shown = !document.getElementById('export-view-mode')?.hidden;
        const read = ui.readExportViewMode();
        ui.closeExportPasswordDialog();
        return { shown, read };
    });
    expect(quick).toEqual({ shown: false, read: true });
    for (const [viewMode, browse] of [[undefined, true], [false, false]] as const) {
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.evaluate(async (vm) => {
                await window.Strom.AppExporter.exportFocusAsApp(window.Strom.DataManager.getData(), 'cut.html', null, 'full', false,
                    { treeName: 'Cut', ...(vm === undefined ? {} : { viewMode: vm }) });
            }, viewMode),
        ]);
        const out = testInfo.outputPath(`cut-${browse}.html`);
        await download.saveAs(out);
        const view = await page.context().newPage();
        await view.goto(pathToFileURL(out).href);
        await expect(card(view, 'Jan')).toBeVisible();
        if (browse) await expect(view.locator('body')).toHaveClass(/\bbrowse-mode\b/);
        else await expect(view.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
        await expectNoBars(view);
        await view.close();
    }
});

test('local encryption locked: a file with the switch off asks for the password; cancelled, it stays in View mode and nothing is written; unlocked, ready to edit', async ({ page }, testInfo) => {
    await seedCouple(page);
    const first = await exportHtml(page, testInfo, false);
    await page.goto(first);
    await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    await expect(card(page, 'Jan')).toBeVisible();
    await waitForPersist(page, 'Marie');
    // The browser's data of the file's origin encrypted.
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    await page.locator('#settings-modal #encryption-toggle').evaluate((el: HTMLInputElement) => el.click());
    const setup = page.locator('#password-setup-modal');
    await setup.locator('#password-setup-input').fill('local-secret');
    await setup.locator('#password-setup-confirm').fill('local-secret');
    await setup.getByRole('button', { name: 'Save' }).click();
    await expect(setup).toBeHidden();
    await expect(page.locator('#encryption-status')).toHaveText('Encryption enabled');

    // Another file (its own export id) in a tab whose session is locked.
    const { readFileSync } = await import('fs');
    const html = readFileSync(new URL(first), 'utf8').replace(/"exportId":"[^"]+"/, '"exportId":"exp_other_file"');
    const second = testInfo.outputPath('second.html');
    writeFileSync(second, html);
    await page.evaluate(() => sessionStorage.clear());
    await page.goto(pathToFileURL(second).href);
    const prompt = page.locator('#password-prompt-modal');
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: 'Cancel' }).click();
    await expect(prompt).toBeHidden();
    await expect(card(page, 'Jan')).toBeVisible();
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    expect(await treesWithPeople(page)).toHaveLength(1);
    await expectNoBars(page);

    // The right password: saved here as a second tree, ready to edit.
    await page.goto(pathToFileURL(second).href);
    await prompt.locator('#password-prompt-input').fill('local-secret');
    await prompt.locator('#password-prompt-input').press('Enter');
    await expect(prompt).toBeHidden();
    await expect(card(page, 'Jan')).toBeVisible();
    await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    await expect(page.getByText(LOCAL_ONLY).filter({ visible: true })).toHaveCount(1);
    expect(await treesWithPeople(page)).toHaveLength(2);
});
