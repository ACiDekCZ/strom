/**
 * A list of people highlights its people (spec 189 U3): the switch
 * Highlight in the list's detail (symbol, list note, where), Highlight… in
 * the person menu (a new list with the person and their note), the card's
 * mark with its bubble and the panel (tabs, ‹ › through the list's people,
 * the person's note edited in place), the Table's symbols after the name,
 * view mode's "Recommended" with its panel, the phone's sheet, and the
 * lists through a GEDCOM file and back unchanged. Invented names only; the
 * clock is fixed.
 */

import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree, card, importGedcomAsNewTree, chooseExportPrivacy } from './helpers';

const NOW = new Date('2026-11-16T10:30:00Z');

async function family(page: Page, highlight = true): Promise<void> {
    await page.clock.setFixedTime(NOW);
    await openApp(page);
    await seedTree(page, {
        q: { firstName: 'Quillon', lastName: 'Varnholm', parents: ['t', 'i'], birthDate: '1950' },
        t: { firstName: 'Tamsel', lastName: 'Varnholm', parents: ['c', 'y'], partners: ['i'], birthDate: '1921' },
        i: { firstName: 'Ilvara', lastName: 'Brannoc', gender: 'female', partners: ['t'], birthDate: '1925' },
        c: { firstName: 'Corvin', lastName: 'Varnholm', partners: ['y'], birthDate: '1890' },
        y: { firstName: 'Yselda', lastName: 'Fennick', gender: 'female', partners: ['c'], birthDate: '1894' },
        w: { firstName: 'Wendrel', lastName: 'Varnholm', parents: ['t', 'i'], birthDate: '1953' },
    }, 'Varnholm', 'q');
    await page.evaluate((on) => {
        const D = window.Strom.DataManager;
        const l = D.createPersonList({ name: 'Soldiers 1914–1918', dynamic: false, personIds: ['t', 'c', 'y'] as never[], sort: 'manual' });
        if (!on || !l) return;
        D.setPersonListAlert(l.id, { on: true, symbol: { t: 'emoji', v: '🎖️' }, note: 'Served in the war', where: { card: true, table: true }, gift: true });
        D.setPersonListNote(l.id, 'c' as never, 'Wounded at the front');
    }, highlight);
}

const listByName = (page: Page, name: string) => page.evaluate((n) => {
    const l = window.Strom.DataManager.getPersonLists().find(x => x.name === n);
    if (!l) return null;
    const p = window.Strom.DataManager.getData().persons;
    const who = (id: string) => `${p[id as never]?.firstName ?? '?'}`;
    return {
        alert: l.alert ?? null,
        people: window.Strom.DataManager.getPersonListIds(l.id).map(who),
        notes: (l.personNotes ?? []).map(x => [who(x.person), x.note]),
    };
}, name);

const panel = (page: Page) => page.locator('#status-tip.ua-panel');

test.describe('Highlight: a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the list\'s detail: the switch Highlight with its symbol, note and where; the card gets the mark', async ({ page }) => {
        await family(page, false);
        await expect(card(page, 'Tamsel').locator('.ua-pill')).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.showPersonLists());
        const d = page.locator('#person-lists-modal');
        await d.locator('.pl-row', { hasText: 'Soldiers 1914–1918' }).click();
        const sw = d.locator('[data-key="ua-toggle"]');
        await expect(sw).toHaveAttribute('aria-checked', 'false');
        // Off: the switch, its title and what it would do, no Edit › (spec 189 K1.13 §2.5).
        await expect(d.locator('[data-key="ua-edit"]')).toHaveCount(0);
        await expect(d.locator('.pl-detail')).not.toHaveClass(/has-ua/);
        await sw.click();
        await expect(sw).toHaveAttribute('aria-checked', 'true');
        await expect(d.locator('#ua-sum')).toContainText('Card in the tree');
        // Switched on, the grid is in sight at once; the whole detail scrolls while it is open.
        await expect(d.locator('#ua-grid')).toBeVisible();
        await expect(d.locator('[data-key="ua-edit"]')).toHaveText('Collapse');
        await expect(d.locator('[data-key="ua-edit"]')).toHaveAttribute('aria-expanded', 'true');
        await expect(d.locator('.pl-detail')).toHaveClass(/has-ua/);
        // The symbol menu: a ready-made symbol.
        await d.locator('[data-key="ua-sym"]').click();
        await d.locator('.ua-symmenu [data-preset="soldier"]').click();
        await d.locator('[data-key="ua-where-table"]').check();
        await d.locator('#ua-note').fill('Served in the war');
        await d.locator('#ua-note').blur();
        await expect.poll(async () => (await listByName(page, 'Soldiers 1914–1918'))?.alert).toMatchObject({
            on: true, preset: 'soldier', note: 'Served in the war', where: { card: true, table: true }, gift: false,
        });
        // Collapse folds the grid to its row: the symbol with what it shows where; Edit › opens it again.
        await d.locator('[data-key="ua-edit"]').click();
        await expect(d.locator('#ua-grid')).toHaveCount(0);
        await expect(d.locator('.pl-detail')).not.toHaveClass(/has-ua/);
        await expect(d.locator('#ua-sum')).toContainText('Soldier · Card in the tree, Table');
        await expect(d.locator('[data-key="ua-edit"]')).toHaveText('Edit ›');
        await expect(d.locator('[data-key="ua-edit"]')).toHaveAttribute('aria-expanded', 'false');
        await expect(d.locator('[data-key="ua-edit"]')).toBeFocused();
        await d.locator('[data-key="ua-edit"]').click();
        await expect(d.locator('#ua-note')).toHaveValue('Served in the war');
        await expect(d.locator('.pl-detail')).toHaveClass(/has-ua/);
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await expect(d).toBeHidden();
        for (const n of ['Tamsel', 'Corvin', 'Yselda']) await expect(card(page, n).locator('.ua-pill')).toHaveCount(1);
        await expect(card(page, 'Quillon').locator('.ua-pill')).toHaveCount(0);
        await expect(card(page, 'Tamsel')).toHaveAttribute('aria-label', /highlights: Soldiers 1914–1918/);
    });

    test('a list that highlights opens folded to its row; Edit › unfolds the grid until another list is chosen (spec 189 K1.13 §2.5)', async ({ page }) => {
        await family(page);
        await page.evaluate(() => window.Strom.DataManager.createPersonList({ name: 'Letters to write', dynamic: false, personIds: ['q'] as never[] }));
        await page.evaluate(() => window.Strom.UI.showPersonLists());
        const d = page.locator('#person-lists-modal');
        const soldiers = d.locator('.pl-row', { hasText: 'Soldiers 1914–1918' });
        await soldiers.click();
        const edit = d.locator('[data-key="ua-edit"]');
        await expect(d.locator('[data-key="ua-toggle"]')).toHaveAttribute('aria-checked', 'true');
        await expect(d.locator('#ua-sum')).toContainText('Card in the tree, Table · for recipients');
        await expect(d.locator('#ua-grid')).toHaveCount(0);
        await expect(d.locator('.pl-detail')).not.toHaveClass(/has-ua/);
        await expect(edit).toHaveAttribute('aria-controls', 'ua-grid');
        // Only the people scroll: the head of the people stays where it is.
        expect(await d.locator('.pl-detail').evaluate(el => getComputedStyle(el).overflowY)).toBe('hidden');
        await edit.click();
        await expect(d.locator('#ua-grid')).toBeVisible();
        await expect(d.locator('.pl-detail')).toHaveClass(/has-ua/);
        await expect(d.locator('.pl-people-head')).toHaveCSS('position', 'sticky');
        // Another list and back: folded again.
        await d.locator('.pl-row', { hasText: 'Letters to write' }).click();
        await soldiers.click();
        await expect(d.locator('#ua-grid')).toHaveCount(0);
        await expect(edit).toHaveText('Edit ›');
    });

    test('Highlight… in the person menu: a new list with the person and the note; again, the note saved', async ({ page }) => {
        await family(page);
        await card(page, 'Wendrel').click();
        await page.locator('.context-menu [data-action="list-alert"]').click();
        const dlg = page.locator('#person-list-alert');
        await expect(dlg).toBeVisible();
        await expect(dlg.locator('#ua-dlg-title')).toHaveText('Highlight a person');
        // The lists with highlights, then "+ New highlight…".
        await expect(dlg.locator('.ua-pick[data-act="pick"]')).toHaveCount(1);
        await dlg.locator('.ua-pick[data-act="new"]').click();
        await dlg.locator('[data-act="preset"][data-preset="story"]').click();
        await expect(dlg.locator('#ua-dlg-name')).toHaveValue('Interesting story');
        await dlg.locator('#ua-dlg-note').fill('Emigrated by ship');
        await dlg.locator('[data-act="ok"]').click();
        await expect(dlg).toBeHidden();
        await expect(page.locator('.undo-toast', { hasText: 'Wendrel Varnholm: highlighted in Interesting story' })).toBeVisible();
        expect(await listByName(page, 'Interesting story')).toMatchObject({
            alert: { on: true, preset: 'story', where: { card: true, table: false }, gift: false },
            people: ['Wendrel'], notes: [['Wendrel', 'Emigrated by ship']],
        });
        await expect(card(page, 'Wendrel').locator('.ua-pill')).toHaveCount(1);

        // Again: the list is "already in the list", the note is there and Save keeps the new one.
        await card(page, 'Wendrel').click();
        await page.locator('.context-menu [data-action="list-alert"]').click();
        await expect(dlg.locator('.ua-pick[aria-selected="true"]')).toContainText('already in the list');
        await expect(dlg.locator('#ua-dlg-note')).toHaveValue('Emigrated by ship');
        await dlg.locator('#ua-dlg-note').fill('Emigrated by ship in 1971');
        await dlg.locator('[data-act="ok"]').click();
        await expect(dlg).toBeHidden();
        expect((await listByName(page, 'Interesting story'))?.notes).toEqual([['Wendrel', 'Emigrated by ship in 1971']]);
    });

    test('the mark: the bubble on hover, the panel on click with ‹ › through the list and the note edited in place', async ({ page }) => {
        await family(page);
        const pill = card(page, 'Corvin').locator('.ua-pill');
        await pill.hover();
        const tip = pill.locator('.mark-tip.mt-ua');
        await expect(tip).toBeVisible();
        await expect(tip).toContainText('Soldiers 1914–1918');
        await expect(tip).toContainText('Wounded at the front');

        await pill.click();
        const p = panel(page);
        await expect(p).toBeVisible();
        await expect(p.locator('.ua-p-title')).toHaveText(/Soldiers 1914–1918/);
        await expect(p.locator('.ua-p-lnote')).toHaveText('Served in the war');
        await expect(p.locator('.ua-p-name')).toHaveText('Corvin Varnholm');
        await expect(p.locator('.ua-p-pos')).toHaveText('2 of 3');
        await expect(p.locator('.ua-p-pnote')).toHaveText('Wounded at the front');

        await p.locator('[data-ua="next"]').click();
        await expect(panel(page).locator('.ua-p-name')).toHaveText('Yselda Fennick');
        await expect(panel(page).locator('.ua-p-pos')).toHaveText('3 of 3');
        await expect(panel(page).locator('[data-ua="next"]')).toHaveAttribute('aria-disabled', 'true');
        await expect(panel(page).locator('.ua-p-pnote.is-empty')).toHaveText('No note on this person.');

        // The note in place: Enter saves.
        await panel(page).locator('[data-ua="note"]').click();
        await panel(page).locator('#ua-p-ta').fill('Nurse');
        await panel(page).locator('#ua-p-ta').press('Enter');
        await expect(panel(page).locator('.ua-p-pnote')).toHaveText('Nurse');
        expect((await listByName(page, 'Soldiers 1914–1918'))?.notes).toEqual([['Corvin', 'Wounded at the front'], ['Yselda', 'Nurse']]);

        await page.keyboard.press('Escape');
        await expect(panel(page)).toHaveCount(0);
    });

    test('the Table: the symbols after the name open the panel; the column Highlights', async ({ page }) => {
        await family(page);
        await page.locator('#view-mode-table').click();
        await expect(page.locator('#table-container .tv-status-count')).toHaveText('6 of 6 people');
        const syms = page.locator('#table-container .tv-row[data-key="p:c"] .ua-cellsyms');
        await expect(syms).toHaveCount(1);
        await expect(page.locator('#table-container .tv-row[data-key="p:q"] .ua-cellsyms')).toHaveCount(0);
        await syms.click();
        await expect(panel(page).locator('.ua-p-name')).toHaveText('Corvin Varnholm');
        await page.keyboard.press('Escape');
    });

    test('view mode: Recommended with the count, its panel shows a person in the tree with the highlight', async ({ page }) => {
        await family(page);
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-browse-row').click();
        await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
        const btn = page.locator('#ua-rec-btn');
        await expect(btn).toBeVisible();
        await expect(btn.locator('.ua-rec-n')).toHaveText('3');
        await expect(btn).toHaveAttribute('aria-label', 'Recommended to look at, 3 people');
        await btn.click();
        const rec = page.locator('#ua-rec');
        await expect(rec).toBeVisible();
        await expect(rec.locator('.ua-rec-lead')).toHaveText("3 people in 1 list, in the giver's order.");
        await expect(rec.locator('.ua-rec-p .ua-rec-pn')).toHaveText(['Tamsel Varnholm', 'Corvin Varnholm', 'Yselda Fennick']);
        await rec.locator('.ua-rec-p', { hasText: 'Corvin' }).click();
        await expect(panel(page).locator('.ua-p-name')).toHaveText('Corvin Varnholm');
        // View mode: only Open person.
        await expect(panel(page).locator('.ua-p-acts [data-ua]')).toHaveText(['Open person']);
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await expect(rec).toHaveCount(0);
    });

    test('through a GEDCOM file and back: the highlight and the people\'s notes unchanged', async ({ page }) => {
        await family(page);
        const before = await listByName(page, 'Soldiers 1914–1918');
        await page.evaluate(() => window.Strom.UI.showExportDialog());
        await page.evaluate(() => window.Strom.UI.exportTargetTreeGedcom());
        const pwd = page.locator('#export-password-modal');
        await expect(pwd).toBeVisible();
        await chooseExportPrivacy(pwd, 'full');
        const [download] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
        const file = (await download.path())!;
        await importGedcomAsNewTree(page, file, { name: 'Varnholm again' });
        await expect.poll(() => page.evaluate(() => window.Strom.DataManager.getPersonLists().length)).toBeGreaterThan(0);
        expect(await listByName(page, 'Soldiers 1914–1918')).toEqual(before);
    });
});

test.describe('Highlight: a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('the mark opens the panel as a sheet; ‹ › at 44 px', async ({ page }) => {
        await family(page);
        await page.evaluate(() => window.Strom.TreeRenderer.setFocus('t' as never));
        const pill = card(page, 'Tamsel').locator('.ua-pill');
        await pill.tap();
        const sheet = page.locator('.ua-panel.ua-sheet');
        await expect(sheet).toBeVisible();
        await expect(sheet.locator('.ua-p-name')).toHaveText('Tamsel Varnholm');
        const h = await sheet.locator('[data-ua="next"]').evaluate(el => el.getBoundingClientRect().height);
        expect(h).toBeGreaterThanOrEqual(44);
        expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    });
});
