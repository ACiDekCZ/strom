import { test, expect, Page, Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'url';
import { openApp, seedTree, createFirstPerson, card, addRelation, fillPerson, waitForPersist, focusViaSearch, openTreeActions, runStructure, type StructureRun, chooseExportPrivacy, seedBrowseStartSeen } from './helpers.js';

/**
 * Tree manager flows beyond create / rename / delete: duplicating a tree (an
 * independent copy), the tree's start person, a tree from the current view,
 * the "Tree:" submenu acting on the active tree, switching trees inside an
 * "Export all" HTML file, validation links into another tree, and the backups
 * dialog's download / keep-on-turning-off paths.
 */

const manager = (page: Page): Locator => page.locator('#tree-manager-modal');

/** A tree-manager row by its exact tree name. */
function row(page: Page, treeName: string): Locator {
    const exact = new RegExp(`^${treeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
    return manager(page).locator('.tree-manager-item')
        .filter({ has: page.locator('.tree-manager-item-name', { hasText: exact }) });
}

/** Open the manager (if needed) and click an item of a row's ⋯ menu. */
async function rowAction(page: Page, treeName: string, item: string): Promise<void> {
    if (!await manager(page).isVisible()) await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
    const r = row(page, treeName);
    // Structure actions run through Change structure…, a button in the row (spec 139 §8.1).
    if (STRUCTURE_ITEMS[item]) {
        await runStructure(page, STRUCTURE_ITEMS[item], r.locator('.tree-manager-item-actions'));
        return;
    }
    await r.locator('.tree-row-menu-btn').click();
    const menu = r.locator('.tree-row-menu.open');
    await menu.locator('.tree-row-menu-item', { hasText: item }).first().click();
}

/** The items of the old Change structure ⌄ group, now options of its dialog. */
const STRUCTURE_ITEMS: Record<string, StructureRun> = { Duplicate: 'duplicate', 'Merge into another tree': 'mergeInto' };

/** ⋯ → Tree: → item (a structure action: through Change structure…). */
/** The value "Default person and view" shows in a row's ⋯ (the row itself no longer names it, spec 139 §7.2). */
async function defaultPersonValue(page: Page, treeName: string): Promise<string> {
    const r = row(page, treeName);
    await r.locator('.tree-row-menu-btn').click();
    const value = r.locator('.tree-row-menu.open .tree-row-menu-item[data-action="defaultPerson"] .tree-row-menu-value');
    await expect(value).toBeVisible();
    const text = (await value.textContent()) ?? '';
    await r.locator('.tree-row-menu-btn').click();
    await expect(r.locator('.tree-row-menu.open')).toHaveCount(0);
    return text;
}

async function treeSubmenu(page: Page, item: string): Promise<void> {
    const sub = await openTreeActions(page);
    if (STRUCTURE_ITEMS[item]) {
        await runStructure(page, STRUCTURE_ITEMS[item], sub);
        return;
    }
    await sub.locator('.tree-switcher-action', { hasText: item }).first().click();
}

/** In the open tree overview: expand Data quality and press one of its buttons. */
async function qualityAction(page: Page, name: string): Promise<void> {
    const quality = page.locator('#tree-overview-modal .tov-sec[data-section="quality"]');
    await expect(quality).toBeVisible();
    const head = quality.locator('.tov-sec-head');
    if (await head.getAttribute('aria-expanded') !== 'true') await head.click();
    await quality.locator('.tov-sec-body').getByRole('button', { name, exact: true }).click();
}

function activeTreeName(page: Page): Promise<string> {
    return page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata().name);
}

/** Stored trees by name → sorted first names (read back from storage). */
function storedTrees(page: Page): Promise<Record<string, string[]>> {
    return page.evaluate(async () => {
        const out: Record<string, string[]> = {};
        for (const t of window.Strom.TreeManager.getTrees()) {
            const data = await window.Strom.TreeManager.getTreeData(t.id);
            out[t.name] = (Object.values(data?.persons ?? {}) as Array<{ firstName: string; isPlaceholder?: boolean }>)
                .filter(p => !p.isPlaceholder).map(p => p.firstName).sort();
        }
        return out;
    });
}

/** Create a second, empty tree via the new-tree dialog (switches to it, closes the manager). */
async function createTree(page: Page, name: string): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showNewTreeDialog());
    const dialog = page.locator('#new-tree-modal');
    await dialog.locator('#new-tree-name').fill(name);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await page.evaluate(() => window.Strom.UI.closeTreeManagerDialog());
    await expect(page.locator('.tree-switcher-btn .tree-name')).toHaveText(name);
}

/** Jan + Marie with their son Petr. */
async function family(page: Page): Promise<void> {
    await createFirstPerson(page, 'Jan', 'Novak');
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novak', 'female');
    await addRelation(page, 'Jan', 'child', 'Petr', 'Novak');
    await waitForPersist(page, 'Petr');
}

// ---------------------------------------------------------------- duplicate

test('Duplicate in a tree row makes an independent copy: editing it leaves the original alone', { tag: '@smoke' }, async ({ page }) => {
    await openApp(page);
    await family(page);
    const original = await activeTreeName(page);

    // Change structure… › Copy of the whole tree: its summary with the name (spec 139 §4).
    await rowAction(page, original, 'Duplicate');
    const dialog = page.locator('#structure-modal');
    await expect(dialog).toHaveAttribute('data-step', 'summary');
    await expect(manager(page)).toBeHidden();
    await expect(dialog.locator('.structure-lead')).toHaveText(`The copy gets the whole tree ${original}:`);
    await expect(dialog.locator('.structure-stat b')).toHaveText(['3', '1', '0', '0']);
    await expect(dialog.locator('.structure-stat span')).toHaveText(['people', 'couple', 'sources', 'images']);
    await expect(dialog.locator('#structure-name')).toHaveValue(`${original} (copy)`);
    await dialog.locator('#structure-name').fill('Novak copy');
    await dialog.getByRole('button', { name: 'Create copy' }).click();
    await expect(dialog).toBeHidden();

    // Back in the manager with both trees; the original is still the active one.
    await expect(manager(page)).toBeVisible();
    await expect(row(page, 'Novak copy')).toHaveCount(1);
    await expect(row(page, original)).toHaveClass(/active/);
    expect(await storedTrees(page)).toEqual({ [original]: ['Jan', 'Marie', 'Petr'], 'Novak copy': ['Jan', 'Marie', 'Petr'] });

    // Open the copy and edit it: a new child, and Jan renamed.
    await row(page, 'Novak copy').locator('.tree-open-btn').click();
    await expect(page.locator('.tree-switcher-btn .tree-name')).toHaveText('Novak copy');
    await addRelation(page, 'Jan', 'child', 'Anna', 'Novak', 'female');
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const jan = dm.getAllPersons().find((p: { firstName: string }) => p.firstName === 'Jan');
        dm.updatePerson(jan.id, { firstName: 'Johann' });
    });
    await waitForPersist(page, 'Johann');

    // After a reload, only the copy carries the edits.
    await page.reload();
    await expect(page.locator('.toolbar')).toBeVisible();
    expect(await storedTrees(page)).toEqual({
        [original]: ['Jan', 'Marie', 'Petr'],
        'Novak copy': ['Anna', 'Johann', 'Marie', 'Petr'],
    });
});

test('copy summary: Back and an empty name create nothing; Escape goes a step back, then to the manager', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    const original = await activeTreeName(page);
    const treeCount = () => page.evaluate(() => window.Strom.TreeManager.getTrees().length);
    const dialog = page.locator('#structure-modal');

    await rowAction(page, original, 'Duplicate');
    await expect(dialog).toHaveAttribute('data-step', 'summary');
    await dialog.locator('#structure-footer').getByRole('button', { name: 'Back' }).click();
    // Back on the options of Change structure…; its Escape returns to the manager.
    await expect(dialog).toHaveAttribute('data-step', 'options');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(manager(page)).toBeVisible();
    expect(await treeCount()).toBe(1);

    // An empty name is refused: the step stays, the field keeps the focus.
    await rowAction(page, original, 'Duplicate');
    await dialog.locator('#structure-name').fill('   ');
    await dialog.getByRole('button', { name: 'Create copy' }).click();
    await expect(dialog).toHaveAttribute('data-step', 'summary');
    await expect(dialog.locator('#structure-name')).toBeFocused();
    expect(await treeCount()).toBe(1);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveAttribute('data-step', 'options');
    await page.keyboard.press('Escape');
    await expect(manager(page)).toBeVisible();
    expect(await treeCount()).toBe(1);

    // Duplicate as a call (the old naming dialog is gone): the dialog opens on the copy's summary over its options.
    await page.evaluate((name) => {
        const tree = window.Strom.TreeManager.getTrees().find((t: { name: string }) => t.name === name)!;
        window.Strom.UI.duplicateTree(tree.id, 'tree-manager-modal');
    }, original);
    await expect(dialog).toHaveAttribute('data-step', 'summary');
    await expect(manager(page)).toBeHidden();
    await expect(page.locator('#duplicate-tree-modal')).toHaveCount(0);
    await expect(dialog.locator('#structure-name')).toHaveValue(`${original} (copy)`);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveAttribute('data-step', 'options');
    await page.keyboard.press('Escape');
    await expect(manager(page)).toBeVisible();
    expect(await treeCount()).toBe(1);
});

test('a second Duplicate offers a free name "(copy 2)"; a name another tree has is said under the field (134 S-N4)', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await waitForPersist(page, 'Jan');
    const original = await activeTreeName(page);
    const dialog = page.locator('#structure-modal');
    const name = dialog.locator('#structure-name');
    const taken = dialog.locator('#structure-name-taken');

    await rowAction(page, original, 'Duplicate');
    await expect(name).toHaveValue(`${original} (copy)`);
    await expect(taken).toBeHidden();
    await dialog.getByRole('button', { name: 'Create copy' }).click();
    await expect(row(page, `${original} (copy)`)).toHaveCount(1);

    await rowAction(page, original, 'Duplicate');
    await expect(name).toHaveValue(`${original} (copy 2)`);
    await expect(taken).toBeHidden();
    // Typed by hand: the name of the first copy is told inline, not refused.
    await name.fill(`${original} (copy)`);
    await expect(taken).toHaveText('A tree with this name already exists.');
    await expect(name).toHaveAttribute('aria-describedby', 'structure-name-taken');
    await name.fill(`${original} (copy 2)`);
    await expect(taken).toBeHidden();
    await name.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(row(page, `${original} (copy 2)`)).toHaveCount(1);
});

test('a copy whose images the original shares: both sizes say "images shared", a tree of its own images not (134 S-P1)', async ({ page }) => {
    await openApp(page);
    // A noisy drawn picture over 1 MB, so the size is shown.
    const photo = await page.evaluate(() => {
        const c = document.createElement('canvas');
        c.width = 800; c.height = 600;
        const x = c.getContext('2d')!;
        const img = x.createImageData(c.width, c.height);
        for (let i = 0; i < img.data.length; i += 65536) crypto.getRandomValues(img.data.subarray(i, i + 65536));
        for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
        x.putImageData(img, 0, 0);
        return c.toDataURL('image/png');
    });
    expect(photo.length).toBeGreaterThan(1_100_000);
    await seedTree(page, { jan: { firstName: 'Jan', lastName: 'Novak', photo } }, 'Novak', 'jan');
    await createTree(page, 'Dvorak');
    await createFirstPerson(page, 'Karel', 'Dvorak');
    await waitForPersist(page, 'Karel');
    await page.evaluate(async () => {
        const T = window.Strom.TreeManager;
        await T.flush();
        const novak = T.getTrees().find((t: { name: string }) => t.name === 'Novak')!;
        await T.duplicateTree(novak.id, 'Novak (copy)');
        await T.flush();
    });
    await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
    const size = (name: string) => row(page, name).locator('.tree-manager-item-size');
    await expect(size('Novak')).toContainText('MB · images shared');
    await expect(size('Novak (copy)')).toContainText('MB · images shared');
    await expect(size('Novak')).toHaveAttribute('title', /shared with another tree/);
    await expect(row(page, 'Dvorak')).not.toContainText('images shared');
});

// ---------------------------------------------------------------- Tree: submenu

test('⋯ → Tree: Duplicate / Rename / Tree overview / Merge into / Hide act on the active tree', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await waitForPersist(page, 'Jan');
    await createTree(page, 'Second');
    await createFirstPerson(page, 'Karel', 'Dvorak');
    await waitForPersist(page, 'Karel');

    // Duplicate: prefilled with the ACTIVE tree's name; Enter confirms.
    await treeSubmenu(page, 'Duplicate');
    const dup = page.locator('#structure-modal');
    await expect(dup).toHaveAttribute('data-step', 'summary');
    await expect(dup.locator('#structure-name')).toHaveValue('Second (copy)');
    await expect(dup.getByRole('button', { name: 'Create copy' })).toBeEnabled();
    await dup.locator('#structure-name').press('Enter');
    await expect(dup).toBeHidden();
    await expect(row(page, 'Second (copy)')).toHaveCount(1);
    expect((await storedTrees(page))['Second (copy)']).toEqual(['Karel']);
    await page.evaluate(() => window.Strom.UI.closeTreeManagerDialog());

    // Rename the active tree; the switcher follows.
    await treeSubmenu(page, 'Rename');
    const rename = page.locator('#rename-tree-modal');
    await expect(rename.locator('#rename-tree-name')).toHaveValue('Second');
    await rename.locator('#rename-tree-name').fill('Dvorak');
    await rename.locator('#rename-tree-name').press('Enter');
    await expect(rename).toBeHidden();
    await expect(page.locator('.tree-switcher-btn .tree-name')).toHaveText('Dvorak');

    // The tree overview opens for the active tree.
    await treeSubmenu(page, 'Tree overview');
    const overview = page.locator('#tree-overview-modal .modal.tov');
    await expect(overview).toBeVisible();
    await expect(overview.locator('.tov-title')).toHaveText('Tree overview: Dvorak');
    await page.evaluate(() => window.Strom.UI.closeTreeOverview());

    // Merge into another tree: the import guide with the active tree as the import, the others as targets.
    await treeSubmenu(page, 'Merge into another tree');
    const mergeDialog = page.locator('#merge-modal');
    await expect(mergeDialog).toBeVisible();
    await expect(mergeDialog.locator('.merge-s1-route .is-from b')).toHaveText('Dvorak');
    await expect(mergeDialog.locator('.merge-s1-route .is-to b')).toHaveText('My Family Tree');
    await page.keyboard.press('Escape');
    await expect(mergeDialog).toBeHidden();

    // Hide the active tree: the app switches to a visible one, the switcher no longer lists it.
    await treeSubmenu(page, 'Hide');
    await expect(page.locator('.tree-switcher-btn .tree-name')).not.toHaveText('Dvorak');
    const hidden = await page.evaluate(() => window.Strom.TreeManager.getTrees()
        .filter((t: { isHidden?: boolean }) => t.isHidden).map((t: { name: string }) => t.name));
    expect(hidden).toEqual(['Dvorak']);
    await page.locator('.tree-switcher-btn').click();
    await expect(page.locator('#tree-switcher-dropdown .tree-switcher-item', { hasText: 'Dvorak' })).toHaveCount(0);
});

// ---------------------------------------------------------------- default person

/** Wait until the stored trees no longer contain `needle` (counterpart of waitForPersist). */
async function waitForPersistGone(page: Page, needle: string): Promise<void> {
    await page.waitForFunction((n) => new Promise<boolean>((resolve) => {
        const req = indexedDB.open('strom-db');
        req.onsuccess = () => {
            const all = req.result.transaction('trees', 'readonly').objectStore('trees').getAll();
            all.onsuccess = () => resolve(!JSON.stringify(all.result).includes(n));
            all.onerror = () => resolve(false);
        };
        req.onerror = () => resolve(false);
    }), needle);
}

test('"First person" of a tree with a research says who chooses it; without one nothing (1224)', async ({ page }) => {
    await openApp(page);
    await family(page);
    const tree = await activeTreeName(page);
    const hint = page.locator('#default-person-first-hint');
    await rowAction(page, tree, 'Default person and view');
    await expect(page.locator('#default-person-modal')).toBeVisible();
    await expect(hint).toBeHidden();
    await page.evaluate(() => {
        const S = window.Strom;
        S.UI.closeDefaultPersonDialog();
        const meta = S.TreeManager.getTreeMetadata(S.DataManager.getCurrentTreeId()!)!;
        meta.research = { id: 'fam-1224', name: 'Novak' } as never;
        void S.UI.showDefaultPersonDialog(meta.id);
    });
    await expect(hint).toHaveText('In a tree with a research, the research chooses it by its directions. Specific person keeps one that does not change.');
});

test('a specific default person is the focus at the next start; "First person" goes back to the first', async ({ page }) => {
    await openApp(page);
    await family(page);
    const tree = await activeTreeName(page);
    const dialog = page.locator('#default-person-modal');

    // Default: "First person" (named) is selected, the picker hidden.
    await rowAction(page, tree, 'Default person and view');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#default-person-first')).toBeChecked();
    await expect(dialog.locator('#default-person-first-label')).toHaveText('First person (Jan Novak)');
    await expect(dialog.locator('#default-person-picker-container')).toBeHidden();

    // A specific person, picked in the picker.
    await dialog.locator('#default-person-specific').check();
    await expect(dialog.locator('#default-person-picker-container')).toBeVisible();
    await dialog.locator('#default-person-picker .person-picker-input').fill('Marie');
    await dialog.locator('#default-person-picker .person-picker-item', { hasText: 'Marie' }).first().click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    // Back in the manager; the row names the start person.
    await expect(manager(page)).toBeVisible();
    expect(await defaultPersonValue(page, tree)).toContain('Marie Novak');
    await page.evaluate(() => window.Strom.UI.closeTreeManagerDialog());

    // Focus someone else, start again (a reload would keep Petr, 1101): Marie is the focus.
    await focusViaSearch(page, 'Petr');
    await waitForPersist(page, '"defaultPersonId"');
    await page.goto(page.url());
    await expect(card(page, 'Marie')).toHaveClass(/focused/);

    // The dialog reopens with Marie preselected; back to "First person".
    await rowAction(page, tree, 'Default person and view');
    await expect(dialog.locator('#default-person-specific')).toBeChecked();
    await expect(dialog.locator('#default-person-picker-container')).toBeVisible();
    await dialog.locator('#default-person-first').check();
    await expect(dialog.locator('#default-person-picker-container')).toBeHidden();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(await defaultPersonValue(page, tree)).not.toContain('Marie');
    await page.evaluate(() => window.Strom.UI.closeTreeManagerDialog());
    await waitForPersistGone(page, '"defaultPersonId"');
    await page.goto(page.url());
    await expect(card(page, 'Jan')).toHaveClass(/focused/);
});

test('"Last focused" as the default person restores the last focused person at the next start', async ({ page }) => {
    await openApp(page);
    await family(page);
    const tree = await activeTreeName(page);
    const dialog = page.locator('#default-person-modal');

    await rowAction(page, tree, 'Default person and view');
    await dialog.locator('#default-person-last').check();
    await expect(dialog.locator('#default-person-picker-container')).toBeHidden();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(await defaultPersonValue(page, tree)).toContain('Last focused');
    await page.evaluate(() => window.Strom.UI.closeTreeManagerDialog());

    await focusViaSearch(page, 'Petr');
    const petrId = await page.evaluate(() => window.Strom.DataManager.getAllPersons()
        .find((p: { firstName: string }) => p.firstName === 'Petr').id);
    await waitForPersist(page, '"defaultPersonId":"__last_focused__"');
    await waitForPersist(page, `"lastFocusPersonId":"${petrId}"`);
    // A new start, not a reload (a reload keeps the person anyway, 1101).
    await page.goto(page.url());
    await expect(card(page, 'Petr')).toHaveClass(/focused/);

    // The dialog remembers the choice.
    await rowAction(page, tree, 'Default person and view');
    await expect(dialog.locator('#default-person-last')).toBeChecked();
});

test('a default person set for another tree is the focus when switching to it', async ({ page }) => {
    await openApp(page);
    await family(page);
    const first = await activeTreeName(page);
    await createTree(page, 'Second');

    // Set the first (non-active) tree's start person from its row.
    await rowAction(page, first, 'Default person and view');
    const dialog = page.locator('#default-person-modal');
    await expect(dialog.locator('#default-person-first-label')).toHaveText('First person (Jan Novak)');
    await dialog.locator('#default-person-specific').check();
    await dialog.locator('#default-person-picker .person-picker-input').fill('Petr');
    await dialog.locator('#default-person-picker .person-picker-item', { hasText: 'Petr' }).first().click();
    await expect(dialog.locator('#default-person-specific')).toBeChecked();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    // The active tree is untouched.
    expect(await page.evaluate(() => window.Strom.DataManager.getData().defaultPersonId)).toBeUndefined();

    await row(page, first).locator('.tree-open-btn').click();
    await expect(page.locator('.tree-switcher-btn .tree-name')).toHaveText(first);
    await expect(card(page, 'Petr')).toHaveClass(/focused/);
});

// ---------------------------------------------------------------- tree from the view

test('New tree → "From current view" makes a tree of exactly the persons on screen', async ({ page }) => {
    await openApp(page);
    await family(page);
    // A stray person not connected to the family stays out of the view.
    await page.evaluate(() => window.Strom.UI.showAddPersonModal());
    await fillPerson(page, 'Karel', 'Dvorak');
    await focusViaSearch(page, 'Jan');
    await expect(card(page, 'Karel')).toHaveCount(0);
    const original = await activeTreeName(page);

    await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
    await manager(page).locator('.tree-manager-footer .tree-manager-new-btn').click();
    const menu = page.locator('#new-tree-menu-modal');
    await expect(menu).toBeVisible();
    await menu.locator('.menu-option', { hasText: 'From current view' }).click();
    await expect(menu).toBeHidden();
    const importDialog = page.locator('#import-tree-modal');
    await expect(importDialog).toBeVisible();
    await importDialog.locator('#import-tree-name').fill('Jan family');
    await importDialog.getByRole('button', { name: 'Import' }).click();
    await expect(importDialog).toBeHidden();

    await expect(page.locator('.tree-switcher-btn .tree-name')).toHaveText('Jan family');
    await expect(card(page, 'Jan')).toBeVisible();
    const trees = await storedTrees(page);
    expect(trees['Jan family']).toEqual(['Jan', 'Marie', 'Petr']);
    expect(trees[original]).toEqual(['Jan', 'Karel', 'Marie', 'Petr']);
});

test('"From current view" on an empty tree warns and creates nothing', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
    await manager(page).locator('.tree-manager-footer .tree-manager-new-btn').click();
    await page.locator('#new-tree-menu-modal .menu-option', { hasText: 'From current view' }).click();
    await expect(page.locator('#confirmation-modal')).toBeVisible();
    await expect(page.locator('#confirm-message')).toHaveText('No focused data to create tree from');
    await expect(page.locator('#import-tree-modal')).toBeHidden();
    expect(await page.evaluate(() => window.Strom.TreeManager.getTrees().length)).toBe(1);
});

// ---------------------------------------------------------------- embedded trees

test('an "Export all" HTML file switches between its trees in the tree switcher', async ({ page }, testInfo) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await waitForPersist(page, 'Jan');
    const first = await activeTreeName(page);
    await createTree(page, 'Second');
    await createFirstPerson(page, 'Karel', 'Dvorak');
    await waitForPersist(page, 'Karel');
    expect(await storedTrees(page)).toEqual({ [first]: ['Jan'], Second: ['Karel'] });

    await page.evaluate(() => window.Strom.UI.showExportAllDialog());
    await page.locator('#export-all-modal .menu-option', { hasText: 'Export as app' }).click();
    const pwd = page.locator('#export-password-modal');
    await chooseExportPrivacy(pwd, 'full');
    const [download] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
    const file = testInfo.outputPath('all-trees.html');
    await download.saveAs(file);

    await seedBrowseStartSeen(page);
    await page.goto(pathToFileURL(file).href);
    await expect(page.locator('body')).toHaveClass(/browse-mode/);
    // The file opens on the tree that was active at export.
    await expect(page.locator('#current-tree-name')).toHaveText('Second');
    await expect(card(page, 'Karel')).toBeVisible();

    await page.locator('.tree-switcher-btn').click();
    const items = page.locator('#tree-switcher-dropdown .tree-switcher-item');
    await expect(items).toHaveCount(2);
    await expect(items.filter({ hasText: 'Second' })).toHaveClass(/active/);
    await items.filter({ hasText: first }).click();

    await expect(page.locator('#tree-switcher-dropdown')).not.toHaveClass(/active/);
    await expect(page.locator('#current-tree-name')).toHaveText(first);
    await expect(card(page, 'Jan')).toBeVisible();
    await expect(card(page, 'Karel')).toHaveCount(0);
    // Still a read-only view: nothing was written into this browser's storage.
    await expect(page.locator('body')).toHaveClass(/browse-mode/);
    await page.locator('.tree-switcher-btn').click();
    await expect(items.filter({ hasText: first })).toHaveClass(/active/);
});

// ---------------------------------------------------------------- validation

test('validation of another tree: a person link switches to that tree and focuses the person', async ({ page }) => {
    await openApp(page);
    await family(page);
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const petr = dm.getAllPersons().find((p: { firstName: string }) => p.firstName === 'Petr');
        dm.updatePerson(petr.id, { birthDate: '1950', deathDate: '1940' });
    });
    await waitForPersist(page, '1940');
    const first = await activeTreeName(page);
    await createTree(page, 'Second');

    // Row ⋯ → Tree overview of the first tree → Data quality → Validation details.
    await rowAction(page, first, 'Tree overview');
    await qualityAction(page, 'Show in the report ›');
    const validation = page.locator('#tree-health-modal');
    await expect(validation).toBeVisible();
    const issue = validation.locator('.vq-group', { hasText: 'Death date is before birth' }).locator('.validation-issue');
    await issue.locator('.validation-person-link', { hasText: 'Petr' }).click();

    await expect(validation).toBeHidden();
    await expect(page.locator('#tree-overview-modal')).toHaveCount(0);
    await expect(page.locator('.tree-switcher-btn .tree-name')).toHaveText(first);
    await expect(card(page, 'Petr')).toHaveClass(/focused/);
});

test('"Fix all" in the validation dialog repairs every fixable issue of the active tree', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novak', 'female');
    // One place written two ways on two people.
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const [a, b] = dm.getAllPersons();
        dm.updatePerson(a.id, { birthPlace: 'Děčín' });
        dm.updatePerson(b.id, { birthPlace: 'Decin', deathPlace: 'Děčín' });
    });
    await waitForPersist(page, 'Decin');
    const treeId = await page.evaluate(() => window.Strom.TreeManager.getActiveTreeId());
    await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id, section: 'errors' }), treeId);
    const modal = page.locator('#tree-health-modal');
    const fixAll = modal.locator('.validation-fix-all-btn');
    await expect(fixAll).toBeVisible();
    await fixAll.click();

    // The repair is announced and the list re-validates (nothing fixable left).
    await expect(page.locator('#confirmation-modal')).toBeVisible();
    await page.locator('#confirm-ok-btn').click();
    await expect(modal.locator('.validation-fix-all-btn')).toHaveCount(0);
    await expect(modal.locator('.vq-group[data-type="placeSpelling"]')).toHaveCount(0);
    const places = await page.evaluate(() => window.Strom.DataManager.getAllPersons()
        .flatMap((p: { birthPlace?: string; deathPlace?: string }) => [p.birthPlace, p.deathPlace]).filter(Boolean));
    expect(new Set(places).size).toBe(1);
});

// Regression: Fix in the validation dialog of a NON-active tree repaired the
// ACTIVE tree's data and left the checked tree as it was. A Fix there now
// switches to the checked tree first.
test('Fix in the validation dialog of a non-active tree switches to it and repairs it', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novak', 'female');
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const [a, b] = dm.getAllPersons();
        dm.updatePerson(a.id, { birthPlace: 'Děčín' });
        dm.updatePerson(b.id, { birthPlace: 'Decin', deathPlace: 'Děčín' });
    });
    await waitForPersist(page, 'Decin');
    const first = await activeTreeName(page);
    await createTree(page, 'Second');

    await rowAction(page, first, 'Tree overview');
    await qualityAction(page, 'Show in the report ›');
    const modal = page.locator('#tree-health-modal');
    const group = modal.locator('.vq-group[data-type="placeSpelling"]');
    await group.locator('.vq-group-head').click();
    await group.locator('.validation-issue .validation-fix-btn').click();

    await expect(modal.locator('.vq-group[data-type="placeSpelling"]')).toHaveCount(0);
    expect(await activeTreeName(page)).toBe(first);
    await expect.poll(() => page.evaluate(async () => {
        const tm = window.Strom.TreeManager;
        const t = tm.getTrees().find((x: { name: string }) => x.name !== 'Second');
        const data = await tm.getTreeData(t.id);
        const places = (Object.values(data.persons) as Array<{ birthPlace?: string; deathPlace?: string }>)
            .flatMap(p => [p.birthPlace, p.deathPlace]).filter(Boolean);
        return new Set(places).size;
    })).toBe(1);
});

// ---------------------------------------------------------------- backups

test('a backup downloads as JSON named after the tree the dialog shows', async ({ page }, testInfo) => {
    await openApp(page);
    await family(page);
    const first = await activeTreeName(page);
    await page.evaluate(async () => { await window.Strom.DataManager.snapshotNow('manual'); });
    await createTree(page, 'Second');

    // Backups of the NON-active first tree, from its row.
    await rowAction(page, first, 'Backups');
    const modal = page.locator('#snapshots-modal');
    await expect(modal).toBeVisible();
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        modal.locator('.snapshot-row').first().getByRole('button', { name: 'Download' }).click(),
    ]);
    // "My Family Tree" → my-family-tree-backup-YYYY-MM-DD.json (not the active "Second").
    const slug = first.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    expect(download.suggestedFilename()).toMatch(new RegExp(`^${slug}-backup-\\d{4}-\\d{2}-\\d{2}\\.json$`));
    const file = testInfo.outputPath('backup.json');
    await download.saveAs(file);
    const data = JSON.parse(await readFile(file, 'utf8'));
    const names = (Object.values(data.persons) as Array<{ firstName: string }>).map(p => p.firstName).sort();
    expect(names).toEqual(['Jan', 'Marie', 'Petr']);
    // Downloading switched nothing.
    await expect(page.locator('.tree-switcher-btn .tree-name')).toHaveText('Second');
});

test('turning automatic backups off with "Keep backups" keeps the existing backups', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await page.evaluate(async () => { await window.Strom.DataManager.snapshotNow('manual'); });
    await page.evaluate(() => window.Strom.UI.showSnapshotsDialog());
    const modal = page.locator('#snapshots-modal');
    const toggle = modal.locator('#snapshots-auto-toggle');
    await expect(toggle).toBeChecked();
    const before = await modal.locator('.snapshot-row').count();
    expect(before).toBeGreaterThan(0);

    await toggle.uncheck();
    await page.locator('#confirmation-modal').getByRole('button', { name: 'Keep backups' }).click();
    await expect(toggle).not.toBeChecked();
    await expect(modal.locator('.snapshot-row')).toHaveCount(before);
    const id = await page.evaluate(() => window.Strom.TreeManager.getActiveTreeId());
    expect(await page.evaluate((i) => window.Strom.TreeManager.isAutoBackupEnabled(i), id)).toBe(false);

    // Turning it back on needs no question.
    await toggle.check();
    await expect(page.locator('#confirmation-modal')).toBeHidden();
    expect(await page.evaluate((i) => window.Strom.TreeManager.isAutoBackupEnabled(i), id)).toBe(true);
});

test.describe('the row of Manage trees (spec 139 §7, §8)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    async function twoTrees(page: Page): Promise<void> {
        await openApp(page);
        await createFirstPerson(page, 'Vojtěch', 'Jesenský');
        // A tree that is not open, about 240 kB: its size shows all the same.
        await page.evaluate(async () => {
            const dm = window.Strom.DataManager;
            const first = window.Strom.TreeManager.getActiveTreeId()!;
            await dm.importAsNewTree({
                persons: { k1: { id: 'k1', firstName: 'Bořivoj', lastName: 'Kalinovský', gender: 'male', notes: 'x'.repeat(240 * 1024), partnerships: [], parentIds: [], childIds: [] } },
                partnerships: {},
            } as never, 'Rodina Kalinovských');
            await dm.switchTree(first);
        });
        await expect(card(page, 'Vojtěch')).toBeVisible();
    }

    test('every tree shows its facts from the index alone: size, couples, no research; no tree data read', async ({ page }) => {
        await twoTrees(page);
        // Drawing the list reads no tree's data (§7.1).
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager as unknown as { getTreeData: (...a: unknown[]) => unknown; __reads?: number };
            const orig = tm.getTreeData.bind(tm);
            tm.__reads = 0;
            tm.getTreeData = (...a: unknown[]) => { tm.__reads!++; return orig(...a); };
        });
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
        const r = row(page, 'Rodina Kalinovských');
        await expect(r).toBeVisible();
        const bytes = await page.evaluate(() => window.Strom.TreeManager.getTrees().find(t => t.name === 'Rodina Kalinovských')!.sizeBytes);
        expect(bytes).toBeGreaterThan(240 * 1024);
        expect(bytes).toBeLessThan(1024 * 1024);
        await expect(r.locator('.tree-manager-item-size')).toHaveText(`${Math.round(bytes / 1024)} kB`);
        await expect(r.locator('.tree-manager-item-stats-row')).toContainText('1 person · 0 couples · ');
        await expect(r.locator('.tree-manager-item-origin')).toHaveAttribute('data-origin', 'none');
        await expect(r.locator('.tree-manager-item-origin-text')).toHaveText('no research');
        // The open tree: the chip at its name, its size too.
        const open = manager(page).locator('.tree-manager-item.active');
        await expect(open.locator('.tree-manager-item-header .active-badge')).toBeVisible();
        await expect(open.locator('.tree-manager-item-size')).toHaveText(/^\d+ kB$/);
        expect(await page.evaluate(() => (window.Strom.TreeManager as unknown as { __reads: number }).__reads)).toBe(0);
        // The dialog is 880 px wide on a computer.
        expect(Math.round((await manager(page).locator('.modal').boundingBox())!.width)).toBe(880);
    });

    test('one primary button at most: Open is quiet at rest, primary in the row under the pointer; Delete apart, last, asks first', async ({ page }) => {
        await twoTrees(page);
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
        const primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim());
        const filled = (): Promise<number> => manager(page).locator('.tree-manager-item button').evaluateAll((els, p) => {
            const probe = document.createElement('div');
            probe.style.color = p;
            document.body.appendChild(probe);
            const want = getComputedStyle(probe).color;
            probe.remove();
            return els.filter(el => getComputedStyle(el).backgroundColor === want).length;
        }, primary);
        // At rest (the pointer away from every row): nothing filled.
        await page.mouse.move(2, 2);
        await expect.poll(filled).toBe(0);
        const r = row(page, 'Rodina Kalinovských');
        await expect(r.locator('.tree-manager-item-actions > button:visible')).toHaveText(['Open', 'Change structure…', 'Export…']);
        await r.locator('.tree-manager-item-info').hover();
        await expect.poll(filled).toBe(1);
        await expect(r.locator('.tree-open-btn')).toHaveCSS('background-color', await r.locator('.tree-open-btn').evaluate((_, p) => {
            const probe = document.createElement('div'); probe.style.color = p; document.body.appendChild(probe);
            const c = getComputedStyle(probe).color; probe.remove(); return c;
        }, primary));

        // ⋯: no Export or structure (they are the row's buttons), Delete last behind a line.
        await r.locator('.tree-row-menu-btn').click();
        const menu = r.locator('.tree-row-menu.open');
        await expect(menu.locator('.tree-row-menu-item[data-action="delete"]')).toBeVisible();
        const keys = await menu.locator('.tree-row-menu-item').evaluateAll(els => els.map(el => (el as HTMLElement).dataset.action));
        expect(keys).not.toContain('export');
        expect(keys).not.toContain('structure');
        expect(keys[keys.length - 1]).toBe('delete');
        const del = menu.locator('.tree-row-menu-item[data-action="delete"]');
        expect(await del.evaluate(el => el.previousElementSibling?.classList.contains('tree-row-menu-divider'))).toBe(true);
        await del.click();
        await expect(page.locator('#confirmation-modal')).toHaveClass(/active/);
        await expect(page.locator('#confirmation-modal')).toHaveClass(/dialog-danger/);
    });
});
