import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openApp, createFirstPerson, card, chooseExportPrivacy } from './helpers.js';

/** Group titles and row titles of the export dialog, in DOM order (visible only). */
async function exportMenuStructure(page: Page): Promise<{ group: string; rows: string[] }[]> {
    return page.locator('#export-modal .menu-group').evaluateAll((groups) =>
        groups
            .filter((g) => (g as HTMLElement).offsetParent !== null)
            .map((g) => ({
                group: (g.querySelector('.menu-group-title') as HTMLElement).innerText.trim(),
                rows: Array.from(g.querySelectorAll<HTMLElement>('.menu-option'))
                    .filter((o) => o.offsetParent !== null)
                    .map((o) => (o.querySelector('.option-title') as HTMLElement).innerText.trim()),
            })));
}

test('export menu: groups in order with result-named rows (EN, CS, DE)', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');

    await page.evaluate(() => window.Strom.UI.showExportDialog());
    await expect(page.locator('#export-modal')).toBeVisible();
    const en = await exportMenuStructure(page);
    // "Link to a file…" exists only where the File System Access API
    // does; the rest of the structure is fixed.
    const save = en[1].rows.filter((r) => r !== 'Link to a file…');
    expect(en.map((g) => g.group.toLowerCase())).toEqual([
        'share', 'save and back up', 'print and image', 'for other programs',
    ]);
    expect(en[0].rows).toEqual(['Send to a relative']);
    expect(save).toEqual(['App with data (HTML)', 'Data backup (JSON)']);
    expect(en[2].rows).toEqual(['Poster', 'Family book', 'Linked pages']);
    expect(en[3].rows).toEqual(['GEDCOM', 'Person table (CSV)']);

    // Every row explains format/destination in its description.
    const descs = await page.locator('#export-modal .menu-option:visible .option-desc').allInnerTexts();
    expect(descs.length).toBeGreaterThanOrEqual(7);
    for (const d of descs) expect(d.trim().length).toBeGreaterThan(0);

    // The whole tree / current view / list / a person's family tree switch, singular for one person (the person just made
    // is in the ready-made list Added in the last 30 days, spec 084 §12; a person's family tree: spec 093 §10).
    await expect(page.locator('#export-scope .segment-btn')).toHaveText(['Whole tree', 'Current view only (1 person)', 'List of people', 'Person’s family tree…']);

    // Rows have no fill and no frame.
    const row = page.locator('#export-modal .menu-option').first();
    expect(await row.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px');
    expect(await row.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    await page.evaluate(() => window.Strom.UI.closeExportDialog());

    await page.evaluate(() => window.Strom.UI.setLanguage('cs'));
    await page.evaluate(() => window.Strom.UI.showExportDialog());
    const cs = await exportMenuStructure(page);
    expect(cs.map((g) => g.group.toLowerCase())).toEqual([
        'sdílet', 'uložit a zálohovat', 'tisk a obraz', 'pro jiné programy',
    ]);
    expect(cs[2].rows).toEqual(['Plakát', 'Kniha rodu', 'Propojené stránky']);
    await expect(page.locator('#export-scope .segment-btn')).toHaveText(['Celý strom', 'Jen aktuální pohled (1 osoba)', 'Seznam osob', 'Rodokmen osoby…']);
    await page.evaluate(() => window.Strom.UI.closeExportDialog());

    await page.evaluate(() => window.Strom.UI.setLanguage('de'));
    await page.evaluate(() => window.Strom.UI.showExportDialog());
    const de = await exportMenuStructure(page);
    expect(de.map((g) => g.group.toLowerCase())).toEqual([
        'teilen', 'speichern und sichern', 'druck und bild', 'für andere programme',
    ]);
    expect(de[3].rows).toEqual(['GEDCOM', 'Personentabelle (CSV)']);
});

test('one Export…: whole tree by default, the view disables what cannot do it, remembered; view + JSON = the shown people', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    const shown = await page.evaluate(() => [...window.Strom.TreeRenderer.getVisiblePersonIds()].sort());
    const total = await page.evaluate(() => Object.keys(window.Strom.DataManager.getData().persons).length);
    expect(shown.length).toBeLessThan(total);

    // ⋯ → Export… opens the one export dialog.
    await page.locator('.actions-menu-btn').click();
    await page.locator('#actions-export-row').click();
    const modal = page.locator('#export-modal');
    await expect(modal).toBeVisible();
    const tree = modal.locator('#export-scope [data-scope="tree"]');
    const view = modal.locator('#export-scope [data-scope="view"]');
    await expect(tree).toHaveText('Whole tree');
    await expect(tree).toHaveAttribute('aria-checked', 'true');
    await expect(view).toHaveText(`Current view only (${shown.length} people)`);
    const gedcom = modal.locator('.menu-option', { hasText: 'GEDCOM' });
    await expect(gedcom).toBeEnabled();

    await view.click();
    await expect(view).toHaveAttribute('aria-checked', 'true');
    // Every format takes the view (spec 093 §10); only Save to file stays with the whole tree.
    await expect(gedcom).toBeEnabled();
    await expect(modal.locator('.menu-option', { hasText: 'App with data' })).toBeEnabled();
    await expect(modal.locator('.menu-option', { hasText: 'Family book' })).toBeEnabled();
    await expect(modal.locator('#export-backup-btn')).toBeEnabled();
    await expect(modal.locator('#export-backup-btn .option-desc:visible')).toHaveText('Only the people shown now, as a JSON file');
    await expect(modal.locator('.menu-option', { hasText: 'Poster' })).toBeEnabled();

    // Remembered.
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.Strom.UI.showExportDialog());
    await expect(view).toHaveAttribute('aria-checked', 'true');

    // The JSON backup of the view holds exactly the people shown.
    await modal.locator('#export-backup-btn').click();
    const pwd = page.locator('#export-password-modal');
    await expect(pwd).toBeVisible();
    await chooseExportPrivacy(pwd, 'full');
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        pwd.locator('#export-submit-btn').click(),
    ]);
    const data = JSON.parse(readFileSync(await download.path(), 'utf-8'));
    expect(Object.keys(data.persons).sort()).toEqual(shown);
});

test('export menu for a non-active tree hides whole view-scoped groups', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    const other = await page.evaluate(() => {
        const active = window.Strom.TreeManager.getActiveTreeId();
        const id = window.Strom.TreeManager.createTree('Second');
        window.Strom.TreeManager.setActiveTree(active);
        return id;
    });
    await page.evaluate((id) => window.Strom.UI.showExportDialog(id), other);
    const groups = await exportMenuStructure(page);
    expect(groups.map((g) => g.group.toLowerCase())).toEqual(['save and back up', 'for other programs']);
    // Another tree has no view here: no switch, every format enabled.
    await expect(page.locator('#export-scope')).toBeHidden();
    await expect(page.locator('#export-backup-btn')).toBeEnabled();
});

test.describe('grouped settings', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the first screen shows the tree view\'s head and its lineage marker choice whole; rows carry no frame', async ({ page }) => {
        await openApp(page);
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        const settings = page.locator('#settings-modal');
        await expect(settings).toBeVisible();

        const titles = await settings.locator('.settings-group:not([hidden]) .settings-group-title').allInnerTexts();
        expect(titles.map((t) => t.toLowerCase())).toEqual([
            'tree view', 'fan', 'notifications', 'person card', 'data and privacy', 'language and appearance',
        ]);
        // Experimental features: no feature on trial at the moment, so no group.
        await expect(settings.locator('#settings-experiments')).toBeHidden();
        // No per-option heading repeating the row text any more.
        await expect(settings.locator('.settings-label')).toHaveCount(0);

        // Since the lineage markers' five shapes (spec 112, R1) the Tree view group is taller than
        // the dialog at 900px (it used to show two whole groups): its head and the whole choice of
        // the shapes stand on the first screen, without scrolling.
        const firstScreen = await settings.evaluate((modal) => {
            const box = modal.querySelector('.modal') as HTMLElement;
            const scroller = (box.querySelector(':scope > .modal-content') as HTMLElement | null) ?? box;
            const view = scroller.getBoundingClientRect();
            const inView = (el: Element | null) => {
                if (!el) return false;
                const r = el.getBoundingClientRect();
                return r.top >= view.top - 0.5 && r.bottom <= view.bottom + 0.5 && r.bottom <= window.innerHeight;
            };
            return {
                head: inView(modal.querySelector('#settings-group-tree')),
                markers: inView(modal.querySelector('#branch-marker-setting')),
            };
        });
        expect(firstScreen).toEqual({ head: true, markers: true });

        // No .settings-checkbox anywhere has its own frame.
        const framed = await page.locator('.settings-checkbox').evaluateAll((els) =>
            els.filter((el) => {
                const cs = getComputedStyle(el);
                return ['Top', 'Right', 'Bottom', 'Left'].some((s) =>
                    parseFloat(cs.getPropertyValue(`border-${s.toLowerCase()}-width`)) > 0
                    && cs.getPropertyValue(`border-${s.toLowerCase()}-style`) !== 'none'
                    && !(s === 'Top' && el.matches('.settings-row + .settings-row')));
            }).length);
        expect(framed).toBe(0);

        // Switch sits on the right of the text, never wrapped under it.
        const row = settings.locator('label.settings-row', { has: page.locator('#minimap-toggle') });
        const rowBox = (await row.boundingBox())!;
        const sw = (await settings.locator('#minimap-toggle').boundingBox())!;
        const text = (await row.locator('.settings-text').boundingBox())!;
        expect(sw.x).toBeGreaterThan(text.x + text.width - 1);
        expect(sw.x + sw.width).toBeGreaterThan(rowBox.x + rowBox.width - 20);
    });

    test('death anniversaries is indented under "On this day" and disabled while it is off', async ({ page }) => {
        await openApp(page);
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        const settings = page.locator('#settings-modal');
        const parent = settings.locator('#on-this-day-toggle');
        const child = settings.locator('#death-anniversaries-toggle');

        const parentRow = settings.locator('label.settings-row', { has: page.locator('#on-this-day-toggle') });
        const childRow = settings.locator('label.settings-row', { has: page.locator('#death-anniversaries-toggle') });
        const pText = (await parentRow.locator('.settings-text').boundingBox())!;
        const cText = (await childRow.locator('.settings-text').boundingBox())!;
        expect(cText.x - pText.x).toBeGreaterThanOrEqual(28);

        if (!(await parent.isChecked())) await parent.check();
        await expect(child).toBeEnabled();
        await parent.uncheck();
        await expect(child).toBeDisabled();
        await expect(childRow).toHaveClass(/is-disabled/);
        // Re-opening keeps the dependency in sync with the stored setting.
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        await expect(child).toBeDisabled();
        await parent.check();
        await expect(child).toBeEnabled();
    });
});

test('switching the language with Settings open: what Settings draws from code says it in the new language at once (J4)', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    const status = page.locator('#audit-log-status');
    const before = (await status.textContent())?.trim() ?? '';
    expect(before).toMatch(/history/i);
    await page.evaluate(() => window.Strom.UI.setLanguage('cs' as never));
    await expect(status).toHaveText(/Historie změn/);
    await page.evaluate(() => window.Strom.UI.setLanguage('en' as never));
});

test('Spacing (Person card): absent from the settings by default, stored as dense, checked again after a reload', async ({ page }) => {
    await openApp(page);
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('strom-settings') ?? '{}').treeSpacing);
    expect(await stored()).toBeUndefined();
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    const row = page.locator('#settings-modal #tree-spacing-setting');
    await expect(row.locator('.settings-name')).toHaveText('Spacing');
    await expect(row.locator('.spacing-opt-label')).toHaveText(['Normal', 'Dense']);
    await expect(row.locator('.settings-desc')).toHaveText(
        'Smaller gaps between cards and generations; more people fit on the screen. Applies to the diagram on this device.');
    await expect(row.locator('input[value="normal"]')).toBeChecked();
    await row.locator('input[value="dense"]').check();
    expect(await stored()).toBe('dense');
    await expect(page.locator('#settings-modal')).toBeVisible();
    await page.reload();
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    await expect(row.locator('input[value="dense"]')).toBeChecked();
    await expect(row.locator('input[value="normal"]')).not.toBeChecked();
});

test('Protecting living people in outputs (Data and privacy, spec 151 §10): Initials by default, the five modes in order, remembered after a reload', async ({ page }) => {
    await openApp(page);
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('strom-settings') ?? '{}').outputPrivacy);
    expect(await stored()).toBeUndefined();
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    const row = page.locator('#settings-modal #output-privacy-setting');
    // Right after Web photos in outputs, in Data and privacy.
    await expect(page.locator('#settings-modal #output-web-photos-setting + #output-privacy-setting')).toHaveCount(1);
    await expect(row.locator('.pv-t')).toHaveText('Protecting living people in outputs');
    await expect(row.locator('.pv-h .help-mark')).toHaveAttribute('aria-label', /Protecting living people/);
    await expect(row.locator('.pv-radio')).toHaveText(['Full details', 'Initials + birth year', 'Surname only', 'Hide names', 'Leave out the living']);
    await expect(row.locator('input[value="initials"]')).toBeChecked();
    await expect(row.locator('.settings-desc').first()).toHaveText(/^Prefills export, sharing, the poster, the table and the house page\./);
    await expect(row.locator('.settings-desc').nth(1)).toHaveText(/burial or cremation without a date of death means a deceased person\.$/);
    await row.locator('input[value="minimal"]').check();
    expect(await stored()).toBe('minimal');
    await page.reload();
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    await expect(row.locator('input[value="minimal"]')).toBeChecked();
    await expect(row.locator('input[value="initials"]')).not.toBeChecked();
    // The link of a block's origin opens Settings at this row.
    await page.evaluate(() => window.Strom.UI.closeSettingsDialog());
    await page.evaluate(() => window.Strom.UI.setLanguage('cs' as never));
    await page.evaluate(() => window.Strom.UI.showSettingsDialog('privacy'));
    await expect(row.locator('.pv-t')).toHaveText('Ochrana žijících ve výstupech');
    await expect(row.locator('.pv-radio')).toHaveText(['Plná data', 'Iniciály + rok narození', 'Jen příjmení', 'Skrýt jména', 'Vynechat žijící']);
    await expect(row.locator('.pv-h .help-mark')).toHaveAttribute('aria-label', /Ochrana žijících osob/);
    await expect(row.locator('input[value="minimal"]')).toBeFocused();
    await page.evaluate(() => window.Strom.UI.setLanguage('en' as never));
});

test('House location in outputs (Data and privacy, spec 145 T10): Show by default, Hide remembered after a reload', async ({ page }) => {
    await openApp(page);
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('strom-settings') ?? '{}').outputHouseLocation);
    expect(await stored()).toBeUndefined();
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    const row = page.locator('#settings-modal #output-house-location-setting');
    // Right after the protection of the living, in Data and privacy.
    await expect(page.locator('#settings-modal #output-privacy-setting + #output-house-location-setting')).toHaveCount(1);
    await expect(row.locator('.settings-name')).toHaveText('House location in outputs');
    await expect(row.locator('.settings-radio')).toHaveText(['Show', 'Hide']);
    await expect(row.locator('input[value="show"]')).toBeChecked();
    await expect(row.locator('.settings-desc')).toHaveText(/^The saved house page, the family book, the family pages, the gift and the HTML export/);
    await row.locator('input[value="hide"]').check();
    expect(await stored()).toBe(false);
    await page.reload();
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    await expect(row.locator('input[value="hide"]')).toBeChecked();
    await expect(row.locator('input[value="show"]')).not.toBeChecked();
});

test('Fact reliability in outputs (Data and privacy, spec 167 §4): on by default, off remembered after a reload', async ({ page }) => {
    await openApp(page);
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('strom-settings') ?? '{}').outputReliability);
    expect(await stored()).toBeUndefined();
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    const row = page.locator('#settings-modal #output-reliability-setting');
    // Right after the house location in outputs, the same checkbox row as the card's reliability.
    await expect(page.locator('#settings-modal #output-house-location-setting + #output-reliability-setting')).toHaveCount(1);
    await expect(row.locator('.settings-name')).toHaveText('Fact reliability in outputs');
    await expect(row.locator('.settings-desc')).toHaveText(/^The book, family pages, saved HTML and the Gift show who stands behind each fact\./);
    const toggle = row.locator('#output-reliability-toggle');
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    expect(await stored()).toBe(false);
    await page.reload();
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    await expect(toggle).not.toBeChecked();
    await page.evaluate(() => window.Strom.UI.closeSettingsDialog());
    await page.evaluate(() => window.Strom.UI.setLanguage('cs' as never));
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    await expect(row.locator('.settings-name')).toHaveText('Spolehlivost údajů ve výstupech');
    await page.evaluate(() => window.Strom.UI.setLanguage('en' as never));
});

test('the JSON export keeps "Encrypt with a password" inside the dialog body after a GEDCOM export closed by Escape (151)', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    const pwd = page.locator('#export-password-modal');
    const rowInset = () => page.evaluate(() => {
        const row = document.getElementById('export-encrypt-row')!.getBoundingClientRect();
        const modal = document.querySelector('#export-password-modal .modal')!.getBoundingClientRect();
        return { left: Math.round(row.left - modal.left), right: Math.round(modal.right - row.right) };
    });
    await page.evaluate(() => window.Strom.UI.exportTargetTreeJSON());
    await expect(pwd.locator('#export-encrypt-row')).toBeVisible();
    const first = await rowInset();
    expect(first.left).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(pwd).toBeHidden();
    // GEDCOM takes the encryption block out of the dialog; JSON puts it back.
    await page.evaluate(() => window.Strom.UI.exportTargetTreeGedcom());
    await expect(pwd).toBeVisible();
    await expect(pwd.locator('#export-encrypt-row')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(pwd).toBeHidden();
    await page.evaluate(() => window.Strom.UI.exportTargetTreeJSON());
    await expect(pwd.locator('#export-encrypt-row')).toBeVisible();
    expect(await rowInset()).toEqual(first);
    // Before the images progress, as in the markup.
    expect(await page.evaluate(() => document.getElementById('export-encrypt-block')!.nextElementSibling?.id)).toBe('export-images-progress');
});
