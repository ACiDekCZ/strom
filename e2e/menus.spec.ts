import { test, expect, Page } from '@playwright/test';
import { openApp, createFirstPerson, openTreeActions, openStructureDialog, runStructure, type StructureRun } from './helpers.js';

/** The flyout "Tree: {name} ›" of a one-person tree (menu 1020 §3.1), Change structure folded. */
const DESKTOP_TREE_KEYS = ['overview', 'stats', 'health', 'snapshots', 'researchInfo',
    'rename', 'defaultPerson', 'startup', 'lifeline', 'places', 'surnames', 'structure',
    'visibility', 'lock', 'delete', 'manageTrees'];

/**
 * The three toolbar overlays — the mobile "More" bottom sheet, the tree switcher
 * and the desktop ⋯ actions menu — are mutually exclusive. Opening any one
 * closes the others, so a user never sees two stacked (they once saw the old
 * hamburger and the switcher dropdown open together on a phone).
 */
test.describe('menus are mutually exclusive', () => {
    test.describe('on a phone', () => {
        test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

        test('the tree list and the More sheet are one sheet at a time, never the dropdown', async ({ page }) => {
            await openApp(page);
            await createFirstPerson(page, 'Jan', 'Novak');

            const sheet = page.locator('.bottom-sheet-menu');
            const switcher = page.locator('#tree-switcher-dropdown');
            const title = sheet.locator('.bottom-sheet-menu-title');

            // The tree name opens the tree list as a sheet (the phone has no dropdown).
            await page.locator('.tree-switcher-btn').click();
            await expect(title).toHaveText('Trees');
            await expect(switcher).not.toHaveClass(/active/);
            // More replaces it: only one sheet shows.
            await page.evaluate(() => window.Strom.UI.showMoreMenuSheet());
            await expect(sheet).toHaveCount(1);
            await expect(title).toHaveText('More');

            // And the reverse (the sheet is a full-screen overlay, so the list
            // is reopened via its toggle rather than a tap through the backdrop).
            await page.evaluate(() => window.Strom.UI.toggleTreeSwitcher());
            await expect(sheet).toHaveCount(1);
            await expect(title).toHaveText('Trees');
            await expect(switcher).not.toHaveClass(/active/);
        });
    });

    test.describe('on desktop', () => {
        test.use({ viewport: { width: 1280, height: 800 } });

        test('opening the ⋯ actions menu closes the tree switcher', async ({ page }) => {
            await openApp(page);
            await createFirstPerson(page, 'Jan', 'Novak');

            const switcher = page.locator('#tree-switcher-dropdown');
            const actions = page.locator('#actions-menu-dropdown');

            await page.locator('.tree-switcher-btn').click();
            await expect(switcher).toHaveClass(/active/);

            await page.locator('.actions-menu-btn').click();
            await expect(actions).toHaveClass(/active/);
            await expect(switcher).not.toHaveClass(/active/);
        });
    });
});

/**
 * The ⋯ actions menu, ordered by how often each is used (menu 1020 §1):
 * Anniversaries · Sources · Export… · "For the family ›" (book, poster, the
 * fly-through) · the research · "Tree: {name} ›" · Settings — the last row at
 * every width (no toolbar ⚙).
 */
test.describe('actions menu "Tree:" submenu', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    /** The first-level rows as shown (flyout contents left out). */
    const firstLevel = (page: Page) => page.locator('#actions-menu-dropdown').locator(
        ':scope > .tree-switcher-action:visible, :scope > .actions-submenu-wrap:visible > .actions-submenu-row')
        .evaluateAll(els => els.map(el => (el as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));

    test('the first level by frequency: no Undo / Redo, one Export… without a subtitle, How Strom works, Settings last', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.evaluate(() => window.Strom.UI.toggleAdvancedFields(true));

        await page.locator('.actions-menu-btn').click();
        const dropdown = page.locator('#actions-menu-dropdown');
        await expect(dropdown).toHaveClass(/active/);
        // View mode's switch heads the menu (spec 153 §1), then the rows by frequency.
        const [browse, ...rows] = await firstLevel(page);
        expect(browse).toMatch(/^View mode/);
        expect(rows[0]).toMatch(/^Anniversaries/);
        expect(rows[1]).toBe('Sources');
        // The tree's files (spec 102 §1): a tree without a research, with their number.
        expect(rows[2]).toBe('Materials 0');
        expect(rows[3]).toBe('Lists of people…');
        expect(rows[4]).toBe('Export…');
        expect(rows[5]).toBe('For the family ›');
        // "Ancestor research · New" only while it is new (menu 1020 §1.1): seen here, so the tree's list has it.
        expect(rows[6]).toMatch(/^Tree:/);
        expect(rows[7]).toBe('How Strom works');
        expect(rows[8]).toBe('Settings');
        expect(rows).toHaveLength(9);
        // Undo / Redo are in the toolbar, not here; no ⚙ in the toolbar.
        await expect(dropdown.locator('#actions-undo-row, #actions-redo-row')).toHaveCount(0);
        await expect(page.locator('.actions-toolbar-settings')).toHaveCount(0);
        // Exactly one "Export", and no two "Merge into…" with the same text.
        const all = await dropdown.locator('.tree-switcher-action').evaluateAll(els => els.map(el => (el as HTMLElement).textContent!.replace(/\s+/g, ' ').trim()));
        expect(all.filter(t => t.includes('Export'))).toHaveLength(1);
        const merges = all.filter(t => t.startsWith('Merge'));
        expect(new Set(merges).size).toBe(merges.length);
    });

    test('For the family ›: Family book, Family pages, Pages for the whole tree, Poster…, Slideshow (TV); hover opens it, one flyout at a time', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.locator('.actions-menu-btn').click();

        const family = page.locator('#actions-family-submenu');
        const tree = page.locator('#actions-tree-submenu');
        await expect(family).toBeHidden();
        await page.locator('#actions-family-row').hover();
        await expect(family).toBeVisible();
        await expect(family).toHaveAttribute('role', 'menu');
        expect((await family.locator('[role="menuitem"]').allInnerTexts()).map(t => t.trim()))
            .toEqual(['Give a family tree…', 'Family book', 'Family pages', 'Pages for the whole tree', 'Poster…', 'Tree slideshow (TV)…']);
        // Opened by a click, then the other flyout: only one is open.
        await page.locator('#actions-family-row').click();
        await expect(page.locator('#actions-family-wrap')).toHaveClass(/submenu-open/);
        await expect(page.locator('#actions-family-row')).toHaveAttribute('aria-expanded', 'true');
        await page.evaluate(() => window.Strom.UI.toggleActionsSubmenu('tree'));
        await expect(page.locator('#actions-tree-wrap')).toHaveClass(/submenu-open/);
        await expect(page.locator('#actions-family-wrap')).not.toHaveClass(/submenu-open/);
        await expect(page.locator('#actions-family-row')).toHaveAttribute('aria-expanded', 'false');
        await page.locator('#actions-tree-row').hover();
        await expect(tree).toBeVisible();
        await expect(family).toBeHidden();
    });

    test('For the family ›: → opens it with focus on its first item, ← closes it back to the row, ↓ on the row stays in the menu (menu 1020 D3)', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.locator('.actions-menu-btn').click();
        const dropdown = page.locator('#actions-menu-dropdown');
        const wrap = page.locator('#actions-family-wrap');
        const row = page.locator('#actions-family-row');
        await row.focus();
        // → opens the flyout and moves the focus onto its first item.
        await row.press('ArrowRight');
        await expect(wrap).toHaveClass(/submenu-open/);
        await expect(page.locator('#actions-gift-row')).toBeFocused();
        // ↓ / ↑ walk inside the flyout only (Give a family tree… first, spec 093 §1; the family pages right after the book, 026 §9.6).
        await page.keyboard.press('ArrowDown');
        await expect(page.locator('#actions-book-row')).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(page.locator('#actions-pages-row')).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(page.locator('#actions-tree-pages-row')).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(page.locator('#actions-poster-row')).toBeFocused();
        for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp');
        await expect(page.locator('#actions-slideshow-row')).toBeFocused();
        // ← closes the flyout and returns to its row.
        await page.keyboard.press('ArrowLeft');
        await expect(wrap).not.toHaveClass(/submenu-open/);
        await expect(row).toBeFocused();
        // ↓ on the row goes to the next row of the menu, not into the flyout.
        await page.keyboard.press('ArrowDown');
        await expect(page.locator('#actions-gift-row')).not.toBeFocused();
        const next = await page.evaluate(() => document.activeElement?.closest('.actions-submenu') === null
            && document.activeElement?.closest('#actions-menu-dropdown') !== null);
        expect(next).toBe(true);
        // Enter opens it the same way; Escape closes the flyout first, then the menu.
        await row.focus();
        await row.press('Enter');
        await expect(page.locator('#actions-gift-row')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(wrap).not.toHaveClass(/submenu-open/);
        await expect(dropdown).toHaveClass(/active/);
        await expect(row).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dropdown).not.toHaveClass(/active/);
    });

    test('Tree ›: → focuses its first item, ← returns to the row (menu 1020 D3)', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.locator('.actions-menu-btn').click();
        const wrap = page.locator('#actions-tree-wrap');
        const row = page.locator('#actions-tree-row');
        await row.focus();
        await row.press('ArrowRight');
        await expect(wrap).toHaveClass(/submenu-open/);
        await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('#actions-tree-submenu'))).toBe(true);
        await page.keyboard.press('ArrowLeft');
        await expect(wrap).not.toHaveClass(/submenu-open/);
        await expect(row).toBeFocused();
    });

    test('Family book, Poster…, Slideshow and Settings open from their new places', async ({ page }) => {
        await openApp(page);
        // The fly-through needs at least two people.
        await page.getByRole('button', { name: 'Try the small sample' }).click();
        await expect(page.locator('.person-card').first()).toBeVisible();
        const dropdown = page.locator('#actions-menu-dropdown');
        const viaFamily = async (id: string) => {
            await page.locator('.actions-menu-btn').click();
            await page.locator('#actions-family-row').hover();
            await page.locator(id).click();
            await expect(dropdown).not.toHaveClass(/active/);
        };
        await viaFamily('#actions-book-row');
        await expect(page.locator('#book-modal')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#book-modal')).toBeHidden();
        await viaFamily('#actions-poster-row');
        await expect(page.locator('#poster-modal')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.closePosterDialog());
        // Settings: the last row at 1440 and at 1100 alike.
        for (const width of [1440, 1100]) {
            await page.setViewportSize({ width, height: 800 });
            await page.locator('.actions-menu-btn').click();
            const rows = await firstLevel(page);
            expect(rows[rows.length - 1]).toBe('Settings');
            await page.locator('#actions-settings-row').click();
            await expect(page.locator('#settings-modal')).toHaveClass(/active/);
            await page.keyboard.press('Escape');
            await expect(page.locator('#settings-modal')).not.toHaveClass(/active/);
        }
        // About Strom from the Settings footer: Settings close, About opens.
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-settings-row').click();
        await expect(page.locator('#settings-modal')).toHaveClass(/active/);
        const aboutLink = page.locator('#settings-modal #settings-about');
        await expect(aboutLink).toHaveText('About Strom');
        await aboutLink.click();
        await expect(page.locator('#settings-modal')).not.toHaveClass(/active/);
        await expect(page.locator('#about-modal')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.closeAboutDialog());
        // Last: the fly-through asks for full screen.
        await viaFamily('#actions-slideshow-row');
        await page.locator('#slideshow-dialog').getByRole('button', { name: 'Start' }).click();
        await expect(page.locator('body')).toHaveClass(/slideshow-mode/);
        await page.evaluate(() => window.Strom.UI.stopSlideshow());
    });

    test('Import… is in the tree switcher (it makes a new tree), not in Actions', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.locator('.actions-menu-btn').click();
        await expect(page.locator('#actions-menu-dropdown')).not.toContainText('Import');
        await page.keyboard.press('Escape');

        await page.locator('.tree-switcher-btn').click();
        const switcher = page.locator('#tree-switcher-dropdown');
        const actions = await switcher.locator('.tree-switcher-action:visible').allInnerTexts();
        expect(actions.map(t => t.trim())).toEqual(['Import…', 'Manage trees…']);
        await page.locator('#tree-switcher-import').click();
        await expect(switcher).not.toHaveClass(/active/);
        const modal = page.locator('#import-modal');
        await expect(modal).toHaveClass(/active/);
        await expect(modal.locator('.menu-option:visible .option-title')).toContainText(['Import JSON', 'Import GEDCOM']);
    });

    test('a long tree name is cut in its row: the menu stays 300 wide, the chevron stays in view (menu 1020 §5)', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            tm.renameTree(tm.getActiveTreeId()!, 'Stammbaum der Familie Novák aus Kouřim und Umgebung');
        });
        await page.locator('.actions-menu-btn').click();
        const menu = page.locator('#actions-menu-dropdown');
        await expect(menu).toHaveClass(/active/);
        const fit = await menu.evaluate(el => {
            const name = el.querySelector('#actions-tree-name') as HTMLElement;
            const row = el.querySelector('#actions-tree-row')!.getBoundingClientRect();
            const chevron = el.querySelector('#actions-tree-row .actions-tree-chevron')!.getBoundingClientRect();
            return { width: el.getBoundingClientRect().width, cut: name.scrollWidth > name.clientWidth, chevronIn: chevron.right <= row.right && chevron.width > 0 };
        });
        expect(fit.width).toBeLessThanOrEqual(300);
        expect(fit.cut, 'the name ends in an ellipsis').toBe(true);
        expect(fit.chevronIn).toBe(true);
    });

    test('a click on the cut tree name leaves no caret in it: the ellipsis stays while its flyout is open', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            tm.renameTree(tm.getActiveTreeId()!, 'Stammbaum der Familie Novák aus Kouřim und Umgebung');
        });
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-tree-name').click();
        await expect(page.locator('#actions-tree-submenu')).toBeVisible();
        // Chrome drops text-overflow around a collapsed selection placed by the click.
        const inName = await page.evaluate(() => {
            const sel = window.getSelection();
            const row = document.getElementById('actions-tree-row')!;
            return !!sel && sel.rangeCount > 0 && row.contains(sel.anchorNode);
        });
        expect(inName).toBe(false);
        await expect(page.locator('#actions-tree-row')).toHaveCSS('user-select', 'none');
    });

    test('names the active tree and carries the one list of tree actions in order (menu 1020 §3.1)', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');

        await page.locator('.actions-menu-btn').click();
        await expect(page.locator('#actions-menu-dropdown')).toHaveClass(/active/);

        const row = page.locator('#actions-tree-row');
        await expect(row).toBeVisible();
        await expect(page.locator('#actions-tree-name')).not.toHaveText('');

        const submenu = page.locator('#actions-tree-submenu');
        await row.hover();
        await expect(submenu).toBeVisible();

        // The tree's actions show once the menu knows the tree has a person
        // (refreshed after the save, late on a loaded machine): read them then.
        const keys = () => submenu.locator('[role^="menuitem"]:visible').evaluateAll(els => els.map(el => (el as HTMLElement).dataset.action));
        await expect.poll(keys).toEqual(DESKTOP_TREE_KEYS);
        await expect(submenu.locator('.menu-section-header:visible')).toHaveText(['Research', 'Tree settings']);
        const label = (key: string) => submenu.locator(`[data-action="${key}"] .actions-tree-action-label`);
        await expect(label('overview')).toHaveText('Tree overview');
        await expect(label('snapshots')).toHaveText('Backups');
        await expect(label('rename')).toHaveText('Rename…');
        await expect(label('places')).toHaveText('Places…');
        await expect(label('surnames')).toHaveText('Surname spellings…');
        await expect(label('structure')).toHaveText('Change structure…');
        await expect(label('visibility')).toHaveText('Hide tree');
        await expect(label('lock')).toHaveText('Lock tree');
        await expect(label('delete')).toHaveText('Delete tree…');
        await expect(submenu.locator('[data-action="delete"]')).toHaveClass(/danger/);
        await expect(label('manageTrees')).toHaveText('Manage trees…');
        // The audit row keeps its id; no Export, Save to file nor Send changes here (one level up / the manager's ⋯).
        await expect(submenu.locator('#actions-tree-audit-row')).toHaveCount(await submenu.locator('[data-action="audit"]').count());
        await expect(submenu).not.toContainText('Export');
        await expect(submenu).not.toContainText('Save to');
        await expect(submenu).not.toContainText('Send changes');
        await expect(submenu).not.toContainText('Family book');

        // Change structure… is one item leading to its dialog (spec 139 §1): its options are no rows of the menu.
        for (const key of ['makeTree', 'mergeView', 'splitFamilies', 'split', 'mergeInto', 'duplicate']) {
            await expect(submenu.locator(`[data-action="${key}"]`)).toHaveCount(0);
        }
        // 300px wide, 34px rows; the flyout stays inside the window, under the toolbar.
        const box = (await submenu.boundingBox())!;
        expect(Math.round(box.width)).toBe(300);
        expect(box.y).toBeGreaterThanOrEqual(62 - 1);
        expect(box.y + box.height).toBeLessThanOrEqual(800 - 8 + 1);
        const h = await submenu.locator('[data-action="rename"]').evaluate(el => el.getBoundingClientRect().height);
        expect(Math.round(h)).toBe(34);
    });

    test('Change structure…: Enter opens its dialog on the first option and closes the menu; Escape closes it back to the tree', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        const submenu = await openTreeActions(page);
        const item = submenu.locator('[data-action="structure"]');
        await expect(item).toHaveAttribute('role', 'menuitem');
        await item.focus();
        await page.keyboard.press('Enter');

        const dialog = page.locator('#structure-modal');
        await expect(dialog).toBeVisible();
        await expect(dialog.locator('#structure-title')).toHaveText('Change structure: My Family Tree');
        await expect(page.locator('#actions-menu-dropdown')).not.toHaveClass(/active/);
        await expect(dialog.locator('.menu-option[data-action="select"]')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(page.locator('#tree-manager-modal')).not.toHaveClass(/active/);
    });

    test('the flyout as design 3d: headings in sentence case, Default person with its value (First person when none is set), Open at startup a switch', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        const submenu = await openTreeActions(page);
        const headers = submenu.locator('.actions-tree-header');
        await expect(headers).toHaveText(['Research', 'Tree settings']);
        for (const style of await headers.evaluateAll(els => els.map(el => getComputedStyle(el)))) {
            expect([style.textTransform, style.letterSpacing]).toEqual(['none', 'normal']);
        }
        await expect(submenu.locator('[data-action="defaultPerson"] .actions-tree-value')).toHaveText('First person');
        const startup = submenu.locator('[data-action="startup"]');
        const toggle = startup.locator('.actions-tree-switch');
        await expect(toggle).toBeVisible();
        const off = await toggle.evaluate(el => getComputedStyle(el).backgroundColor);
        const was = await startup.getAttribute('aria-checked');
        await startup.click();
        await expect(startup).not.toHaveAttribute('aria-checked', was!);
        await expect.poll(() => toggle.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(off);
        // A person chosen: its name is the value.
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const jan = Object.values(dm.getData().persons)[0] as { id: string };
            dm.setDefaultPerson(jan.id as never);
        });
        await page.evaluate(() => window.Strom.UI.closeActionsMenu());
        await openTreeActions(page);
        await expect(submenu.locator('[data-action="defaultPerson"] .actions-tree-value')).toHaveText('Jan Novak');
    });

    test('every tree action has its place in the flyout (menu 1020 §8 rows 12–29, 32) and runs from there', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.evaluate(() => window.Strom.DataManager.importAsNewTree({ persons: {}, partnerships: {} } as never, 'Jiný strom'));

        /** Click one row of the flyout (structure actions: through Change structure…); `then` checks what it opened. */
        const STRUCTURE: Record<string, StructureRun> = { mergeInto: 'mergeInto', duplicate: 'duplicate' };
        const run = async (key: string, then: () => Promise<void>) => {
            const submenu = await openTreeActions(page);
            if (STRUCTURE[key]) await runStructure(page, STRUCTURE[key], submenu);
            else await submenu.locator(`[data-action="${key}"]`).click();
            await then();
        };
        const modal = (id: string) => async () => {
            await expect(page.locator(`#${id}`)).toHaveClass(/active/);
            await expect(page.locator('#actions-menu-dropdown')).not.toHaveClass(/active/);
            await page.keyboard.press('Escape');
            // Closed (some dialogs are removed, others only lose `active`).
            await expect(page.locator(`#${id}.active`)).toHaveCount(0);
        };
        await run('overview', async () => {
            await expect(page.locator('#tree-overview-modal .modal.tov')).toBeVisible();
            await page.keyboard.press('Escape');
        });
        // No report yet: "Check the tree…" opens the choice on the whole tree (spec 184 §2).
        await run('health', async () => {
            const choice = page.locator('#tree-health-dlg');
            await expect(choice).toBeVisible();
            await expect(choice.locator('[data-scope="tree"]')).toHaveAttribute('aria-pressed', 'true');
            await page.keyboard.press('Escape');
            await expect(choice).toHaveCount(0);
        });
        await run('snapshots', modal('snapshots-modal'));
        await run('rename', modal('rename-tree-modal'));
        await run('defaultPerson', modal('default-person-modal'));
        await run('lifeline', modal('lifeline-defaults-modal'));
        // No place filled in yet: the action says so instead of an empty list.
        await run('places', async () => {
            await expect(page.locator('.toast', { hasText: 'This tree has no places filled in yet.' })).toBeVisible();
        });
        await run('surnames', modal('surnames-modal'));
        await run('mergeInto', modal('merge-modal'));
        // Duplicate is the copy's summary in Change structure… (spec 139 §4): Escape a step back, then to the tree.
        await run('duplicate', async () => {
            const structure = page.locator('#structure-modal');
            await expect(structure).toHaveAttribute('data-step', 'summary');
            await expect(page.locator('#actions-menu-dropdown')).not.toHaveClass(/active/);
            await page.keyboard.press('Escape');
            await expect(structure).toHaveAttribute('data-step', 'options');
            await page.keyboard.press('Escape');
            await expect(structure).toBeHidden();
        });
        // A one-person tree is one connected family: nothing to separate (spec 139 §2.4).
        const structure = await openStructureDialog(page, await openTreeActions(page));
        await expect(structure.locator('.menu-option[data-action="parts"]')).toHaveAttribute('aria-disabled', 'true');
        await page.keyboard.press('Escape');
        await expect(structure).toBeHidden();
        await run('manageTrees', modal('tree-manager-modal'));
        // Open at startup toggles in place, the menu stays open.
        const submenu = await openTreeActions(page);
        const startup = submenu.locator('[data-action="startup"]');
        const was = await startup.getAttribute('aria-checked');
        await startup.click();
        await expect(startup).not.toHaveAttribute('aria-checked', was!);
        await expect(page.locator('#actions-menu-dropdown')).toHaveClass(/active/);
        // Lock and back: locked, the list keeps what reads the tree and Unlock (menu 1020 §10).
        await submenu.locator('[data-action="lock"]').click();
        await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.isLocked)).toBe(true);
        await openTreeActions(page);
        await expect.poll(() => submenu.locator('[role^="menuitem"]:visible').evaluateAll(els => els.map(el => (el as HTMLElement).dataset.action)))
            .toEqual(['overview', 'stats', 'health', ...(await submenu.locator('[data-action="audit"]').count() ? ['audit'] : []), 'lock', 'manageTrees']);
        await expect(submenu.locator('[data-action="lock"]')).toHaveText('Unlock tree');
        await submenu.locator('[data-action="lock"]').click();
        await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.isLocked)).toBeFalsy();
        // Hide and Delete (behind its confirmation).
        await openTreeActions(page);
        await submenu.locator('[data-action="delete"]').click();
        await expect(page.locator('#confirmation-modal')).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#confirmation-modal')).not.toHaveClass(/active/);
        await openTreeActions(page);
        await expect(submenu.locator('[data-action="visibility"]')).toHaveText('Hide tree');
    });

    test('an open menu stays above the family offer and the toasts: every row of the menu and its flyout is its own under the pointer', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await expect(page.locator('.family-offer.show')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.showToast('Sent to the research', 6000));
        const submenu = await openTreeActions(page);
        const rows = page.locator('#actions-menu-dropdown [role="menuitem"]:visible');
        const covered = await rows.evaluateAll(els => els.filter(el => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return !hit || !el.contains(hit);
        }).map(el => (el as HTMLElement).dataset.action ?? el.id));
        expect(covered).toEqual([]);
        // No wait for the offer to go: Delete takes the click at once.
        await submenu.locator('[data-action="delete"]').click({ timeout: 1000 });
        await expect(page.locator('#confirmation-modal')).toHaveClass(/active/);
    });

    test('Link to a file… lives in the Export dialog (menu 1020 §8 row 30)', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-export-row').click();
        await expect(page.locator('#export-modal')).toHaveClass(/active/);
        await expect(page.locator('#export-modal .option-title', { hasText: 'Link to a file…' })).toBeVisible();
    });

    test('the mouse crosses from the row to the flyout without losing it', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.locator('.actions-menu-btn').click();
        const row = page.locator('#actions-tree-row');
        const submenu = page.locator('#actions-tree-submenu');
        await row.hover();
        await expect(submenu).toBeVisible();
        const r = (await row.boundingBox())!;
        const sub = (await submenu.boundingBox())!;
        const y = r.y + r.height / 2;
        // Along the row, through the gap between the menu and the flyout…
        await page.mouse.move(r.x + 4, y);
        await page.mouse.move((r.x + sub.x + sub.width) / 2, y);
        await expect(submenu).toBeVisible();
        // …a corner off the row (a diagonal path) is forgiven a moment…
        await page.mouse.move(sub.x + sub.width + 6, r.y + r.height + 6);
        await page.mouse.move(sub.x + sub.width - 20, r.y + r.height + 10);
        await expect(submenu).toBeVisible();
        // …and it stays while in the flyout.
        await page.waitForTimeout(400);
        await expect(submenu).toBeVisible();
    });

    test('keyboard: → opens the submenu, ← closes it', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');

        await page.locator('.actions-menu-btn').click();
        const wrap = page.locator('#actions-tree-wrap');
        const row = page.locator('#actions-tree-row');
        await row.focus();

        await row.press('ArrowRight');
        await expect(wrap).toHaveClass(/submenu-open/);
        await expect(row).toHaveAttribute('aria-expanded', 'true');

        await row.press('ArrowLeft');
        await expect(wrap).not.toHaveClass(/submenu-open/);
        await expect(row).toHaveAttribute('aria-expanded', 'false');
    });

    test('Escape closes the submenu first, then the whole actions menu', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');

        await page.locator('.actions-menu-btn').click();
        const dropdown = page.locator('#actions-menu-dropdown');
        const wrap = page.locator('#actions-tree-wrap');
        const row = page.locator('#actions-tree-row');
        await row.focus();
        await row.press('ArrowRight');
        await expect(wrap).toHaveClass(/submenu-open/);

        // First Escape closes only the submenu; the menu stays open.
        await page.keyboard.press('Escape');
        await expect(wrap).not.toHaveClass(/submenu-open/);
        await expect(dropdown).toHaveClass(/active/);

        // Second Escape closes the whole actions menu.
        await page.keyboard.press('Escape');
        await expect(dropdown).not.toHaveClass(/active/);
    });

    test('a submenu opened by a click: one Escape closes the whole menu, the pointer still on the row (J6); open again, hover shows it', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');

        await page.locator('.actions-menu-btn').click();
        const row = page.locator('#actions-tree-row');
        const submenu = page.locator('#actions-tree-wrap > .actions-tree-submenu');
        await row.click();
        await expect(page.locator('#actions-tree-wrap')).toHaveClass(/submenu-open/);
        await expect(submenu).toBeVisible();
        // The pointer stays on the row: Escape closes the submenu and the menu.
        await page.keyboard.press('Escape');
        await expect(submenu).toBeHidden();
        await expect(page.locator('#actions-menu-dropdown')).not.toHaveClass(/active/);
        // The menu again, away and back: hover opens the submenu.
        await page.mouse.move(5, 450);
        await page.locator('.actions-menu-btn').click();
        await row.hover();
        await expect(submenu).toBeVisible();
    });
});

/**
 * A tree-manager row ⋯ menu is a floating menu inside the modal: Escape must
 * close it first (leaving the manager open), and only a second Escape closes
 * the manager.
 */
test.describe('tree manager row menu: Escape', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('closes an open row menu first, then the manager', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');

        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
        const manager = page.locator('#tree-manager-modal');
        await expect(manager).toHaveClass(/active/);

        const row = page.locator('.tree-manager-item').first();
        await row.locator('.tree-row-menu-btn').click();
        const menu = row.locator('.tree-row-menu');
        await expect(menu).toHaveClass(/open/);

        // First Escape closes only the row menu; the manager stays open.
        await page.keyboard.press('Escape');
        await expect(menu).not.toHaveClass(/open/);
        await expect(manager).toHaveClass(/active/);

        // Second Escape closes the manager.
        await page.keyboard.press('Escape');
        await expect(manager).not.toHaveClass(/active/);
    });

    test('Sources: hidden in the plain mode, offered with research fields, opens the catalog', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');

        const sourcesRow = page.locator('#actions-sources-row');
        await page.locator('.actions-menu-btn').click();
        await expect(sourcesRow).toBeHidden();
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');

        await page.evaluate(() => window.Strom.UI.toggleAdvancedFields(true));
        await page.locator('.actions-menu-btn').click();
        await expect(sourcesRow).toBeVisible();
        await sourcesRow.click();
        await expect(page.locator('#sources-modal')).toHaveClass(/active/);
        await expect(page.locator('#actions-menu-dropdown')).not.toHaveClass(/active/);
    });

    test('Sources: offered without research fields once the tree has a source', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.evaluate(() => window.Strom.DataManager.addSource({ title: 'Matrika N 1861' }));

        await page.locator('.actions-menu-btn').click();
        await expect(page.locator('#actions-sources-row')).toBeVisible();
    });

    test('the actions menu stays inside the window at every desktop width', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        for (const width of [1025, 1100, 1280, 1440, 1920]) {
            await page.setViewportSize({ width, height: 800 });
            await page.locator('.actions-menu-btn').click();
            const box = (await page.locator('#actions-menu-dropdown').boundingBox())!;
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(width);
            await page.keyboard.press('Escape');
        }
    });

    test('on a short window the flyout stays inside it; every item is reachable', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 560 });
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');

        await page.locator('.actions-menu-btn').click();
        const submenu = page.locator('#actions-tree-submenu');
        for (const open of ['hover', 'keyboard'] as const) {
            if (open === 'hover') {
                await page.locator('#actions-tree-row').hover();
            } else {
                await page.mouse.move(5, 300);
                await page.locator('#actions-tree-row').focus();
                await page.locator('#actions-tree-row').press('ArrowRight');
            }
            await expect(submenu).toBeVisible();
            // The longest list (menu 1020 §3.2) scrolls inside the window.
            const box = (await submenu.boundingBox())!;
            expect(box.y).toBeGreaterThanOrEqual(62 - 1);
            expect(box.y + box.height).toBeLessThanOrEqual(560 - 8 + 1);
            const last = submenu.locator('.tree-switcher-action').last();
            await last.scrollIntoViewIfNeeded();
            const lastBox = (await last.boundingBox())!;
            expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(560);
        }
    });

    test('Tree overview acts on the active tree and closes the whole menu', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');

        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-tree-row').hover();
        await page.locator('#actions-tree-submenu .tree-switcher-action', { hasText: 'Tree overview' }).click();

        // The tree overview opens; the actions menu is dismissed.
        await expect(page.locator('#tree-overview-modal .modal.tov')).toBeVisible();
        await expect(page.locator('#tree-overview-modal .tov-title')).toHaveText(/^Tree overview: /);
        await expect(page.locator('#actions-menu-dropdown')).not.toHaveClass(/active/);
    });
});

test.describe('many trees in a short window (J5 of the language round)', () => {
    const manyTrees = async (page: Page) => {
        await page.setViewportSize({ width: 1440, height: 779 });
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.evaluate(async () => {
            for (let i = 1; i <= 18; i++) {
                await window.Strom.DataManager.importAsNewTree({ persons: {}, partnerships: {} } as never, `Strom ${i}`);
            }
            window.Strom.UI.updateTreeSwitcher();
        });
    };

    test('the tree switcher scrolls: "Manage trees…" at its end is reachable', async ({ page }) => {
        await manyTrees(page);
        await page.locator('.tree-switcher-btn').click();
        const dropdown = page.locator('#tree-switcher-dropdown');
        await expect(dropdown).toHaveClass(/active/);
        const box = await dropdown.boundingBox();
        expect(box!.y + box!.height).toBeLessThanOrEqual(779);
        await dropdown.getByText('Manage trees').click();
        await expect(page.locator('#tree-manager-modal')).toHaveClass(/active/);
        // The switcher closes under the manager (it stayed open behind it).
        await expect(dropdown).not.toHaveClass(/active/);
    });

    test('a lower tree\'s ⋯ menu is not cut at the list\'s end: the window is its room, never over the name', async ({ page }) => {
        await manyTrees(page);
        await page.setViewportSize({ width: 1400, height: 683 });
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
        const modal = page.locator('#tree-manager-modal');
        const row = modal.locator('.tree-manager-item').nth(1);
        const btn = row.locator('.tree-row-menu-btn');
        await btn.click();
        const menu = row.locator('.tree-row-menu.open');
        await expect(menu).toBeVisible();
        const m = (await menu.boundingBox())!;
        const head = (await modal.locator('.modal-header').boundingBox())!;
        // It was cut at the footer: ~160px, two rows.
        expect(m.height).toBeGreaterThanOrEqual(240);
        expect(m.y).toBeGreaterThanOrEqual(head.y + head.height);
        expect(m.y + m.height).toBeLessThanOrEqual(683 - 8 + 0.5);
        // Painted, not masked away: its last visible row is what the point hits.
        const hit = await menu.evaluate(el => {
            const r = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.left + 30, r.bottom - 12));
        });
        expect(hit).toBe(true);
        const name = await row.locator('.tree-manager-item-name').evaluate(el => {
            const r = document.createRange(); r.selectNodeContents(el);
            const t = r.getBoundingClientRect();
            return { right: t.right, bottom: t.bottom };
        });
        expect(m.x >= name.right || m.y >= name.bottom).toBe(true);
    });

    test('with little room on both sides the ⋯ menu takes the whole height', async ({ page }) => {
        await manyTrees(page);
        await page.setViewportSize({ width: 1400, height: 400 });
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
        const modal = page.locator('#tree-manager-modal');
        const row = modal.locator('.tree-manager-item').nth(1);
        await row.locator('.tree-row-menu-btn').click();
        const menu = row.locator('.tree-row-menu.open');
        await expect(menu).toBeVisible();
        const m = (await menu.boundingBox())!;
        const head = (await modal.locator('.modal-header').boundingBox())!;
        // Over its ⋯ rather than a sliver on one side.
        expect(m.height).toBeGreaterThanOrEqual(400 - 8 - (head.y + head.height + 4) - 1);
        expect(m.y).toBeGreaterThanOrEqual(head.y + head.height);
        expect(m.y + m.height).toBeLessThanOrEqual(400 - 8 + 0.5);
    });

    test('the first tree\'s ⋯ menu in the manager: every item below the header and inside the window', async ({ page }) => {
        await manyTrees(page);
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
        const modal = page.locator('#tree-manager-modal');
        await modal.locator('.tree-row-menu-btn').first().click();
        const menu = modal.locator('.tree-row-menu.open');
        await expect(menu).toBeVisible();
        const header = await modal.locator('.modal-header').boundingBox();
        const m = await menu.boundingBox();
        expect(m!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
        expect(m!.y + m!.height).toBeLessThanOrEqual(779);
        // The last item is reachable (scrolled to inside the menu when needed).
        await menu.locator('.tree-row-menu-item').last().scrollIntoViewIfNeeded();
        await expect(menu.locator('.tree-row-menu-item').last()).toBeInViewport();
    });
});

test.describe('tree manager ⋯ menu on desktop: the tree-action groups', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('the open tree: the groups in order, rows not bordered buttons, under ⋯ and never over the name', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());

        const row = page.locator('.tree-manager-item.active');
        const btn = row.locator('.tree-row-menu-btn');
        await btn.click();
        const menu = row.locator('.tree-row-menu.open');
        await expect(menu).toBeVisible();

        // The sheet's groups in its order; Research only with a research action
        // to offer (none for a one-person tree without a link), never empty.
        await expect(menu.locator('.tree-row-menu-group:visible')).toHaveText(['Research', 'Tree settings']);
        const keys = await menu.locator('.tree-row-menu-item:visible').evaluateAll(els => els.map(el => (el as HTMLElement).dataset.action));
        // Change structure… and Export… are buttons in the row, not in its ⋯ (spec 139 §8.2);
        // Statistics under the overview (spec 138 §10.1).
        expect(keys.slice(0, 3)).toEqual(['overview', 'stats', 'health']);
        expect(keys).not.toContain('structure');
        expect(keys).not.toContain('export');
        expect(keys).toContain('places');
        expect(keys).toContain('surnames');
        expect(keys).not.toContain('split');
        expect(keys).not.toContain('manageTrees');
        expect(keys[keys.length - 1]).toBe('delete');
        // Delete tree… apart, behind a line (spec 139 §8.2).
        expect(await menu.locator('.tree-row-menu-item[data-action="delete"]').evaluate(el => el.previousElementSibling?.className)).toBe('tree-row-menu-divider edit-only');
        // Change structure… (the row's button) opens its dialog over the manager.
        const structure = await openStructureDialog(page, row.locator('.tree-manager-item-actions'));
        await expect(structure.locator('.menu-option[data-action="parts"]')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(structure).toBeHidden();
        await expect(page.locator('#tree-manager-modal')).toHaveClass(/active/);
        await btn.click();
        await expect(menu).toBeVisible();

        // Rows, not bordered centered buttons (the row buttons' style leaked in).
        const item = menu.locator('.tree-row-menu-item[data-action="overview"]');
        const style = await item.evaluate(el => {
            const cs = getComputedStyle(el);
            return { border: cs.borderTopWidth, align: cs.textAlign, justify: cs.justifyContent, font: cs.fontSize, h: el.getBoundingClientRect().height };
        });
        expect(style.border).toBe('0px');
        expect(style.align).toBe('left');
        expect(style.justify).not.toBe('center');
        expect(style.font).toBe('14px');
        expect(style.h).toBeGreaterThanOrEqual(32);

        // Under ⋯, right edges aligned, the tree's name stays visible.
        const b = (await btn.boundingBox())!;
        const m = (await menu.boundingBox())!;
        const name = (await row.locator('.tree-manager-item-header').boundingBox())!;
        expect(m.y).toBeGreaterThanOrEqual(b.y + b.height);
        expect(Math.abs((m.x + m.width) - (b.x + b.width))).toBeLessThanOrEqual(1);
        expect(m.y).toBeGreaterThanOrEqual(name.y + name.height);

        // The default person shows its value; the startup row is a checkbox.
        await expect(menu.locator('[data-action="startup"]')).toHaveAttribute('role', 'menuitemcheckbox');
        await expect(menu.locator('[data-action="defaultPerson"]')).toBeVisible();
    });

    test('a tree that is not open: no open-tree rows, a note says where they are', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.evaluate(() => window.Strom.DataManager.importAsNewTree({ persons: {}, partnerships: {} } as never, 'Jiný strom'));
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());

        const row = page.locator('.tree-manager-item:not(.active)').first();
        await row.locator('.tree-row-menu-btn').click();
        const menu = row.locator('.tree-row-menu.open');
        await expect(menu).toBeVisible();
        for (const key of ['audit', 'places', 'surnames', 'saveToFile', 'manageTrees']) {
            await expect(menu.locator(`[data-action="${key}"]`)).toHaveCount(0);
        }
        for (const key of ['overview', 'rename', 'delete']) {
            await expect(menu.locator(`[data-action="${key}"]`)).toHaveCount(1);
        }
        // Change structure… and Export… are the row's buttons (spec 139 §8.1); the dialog says which options need the tree open (§2.4).
        for (const key of ['export', 'structure']) {
            await expect(menu.locator(`[data-action="${key}"]`)).toHaveCount(0);
            await expect(row.locator(`.tree-manager-item-actions > [data-action="${key}"]`)).toBeVisible();
        }
        await expect(menu.locator('.tree-row-menu-note')).toHaveText(
            'Places, surnames and the change log are available once the tree is open.');
    });

    test('a menu taller than its room: a fade and chevron at the bottom, gone at the end', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 560 });
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());

        const row = page.locator('.tree-manager-item.active');
        await row.locator('.tree-row-menu-btn').click();
        const menu = row.locator('.tree-row-menu.open');
        await expect(menu).toHaveClass(/can-scroll/);
        await expect(menu.locator('.tree-row-menu-more')).toBeVisible();
        // The menu stays inside the window.
        const m = (await menu.boundingBox())!;
        expect(m.y + m.height).toBeLessThanOrEqual(560);

        await menu.evaluate(el => { el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')); });
        await expect(menu).not.toHaveClass(/can-scroll/);
        await expect(menu.locator('.tree-row-menu-more')).toBeHidden();
    });
});

/** Menu 1020 §9: the shortcuts shown next to their rows (no new shortcuts). */
test.describe('shortcut chips', () => {
    test('Actions: Ctrl+S / ⌘S on the storage row, in aria-keyshortcuts too', async ({ page }) => {
        await page.setViewportSize({ width: 1100, height: 800 });
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await expect(page.locator('body')).toHaveClass(/storage-unsaved/);
        await page.locator('.actions-menu-btn').click();
        const row = page.locator('#actions-storage-row');
        await expect(row).toBeVisible();
        await expect(row.locator('kbd.menu-kbd')).toHaveText(/^(Ctrl\+S|⌘S)$/);
        await expect(row).toHaveAttribute('aria-keyshortcuts', /^(Control|Meta)\+S$/);
        // No subtitle under the state any more.
        await expect(row.locator('.actions-storage-title')).toHaveText('Only in browser');
        await expect(row.locator('.actions-storage-sub')).toHaveCount(0);
    });

    test('More with a mouse: Ctrl+Z / Ctrl+⇧+Z on the Undo | Redo tiles', async ({ page }) => {
        await page.setViewportSize({ width: 900, height: 800 });
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.locator('#bb-view-more').click();
        await expect(page.locator('#sheet-undo .menu-kbd')).toBeVisible();
        await expect(page.locator('#sheet-undo .menu-kbd')).toHaveText(/^(Ctrl\+Z|⌘Z)$/);
        await expect(page.locator('#sheet-redo .menu-kbd')).toHaveText(/^(Ctrl\+⇧\+Z|⇧⌘Z)$/);
        await expect(page.locator('#sheet-redo')).toHaveAttribute('aria-keyshortcuts', /^(Control|Meta)\+Shift\+Z$/);
    });
});
