import { test, expect, Page, Locator } from '@playwright/test';
import { readFileSync } from 'fs';
import { openApp, card, cardAction, chooseExportPrivacy } from './helpers.js';

/**
 * The extended cut (spec 163 K1.1–K1.3, K2.1): families outside the tree a
 * hypothesis of the research would join to a person of the cut. On the
 * sample tree (Daniel Berg) with two such families (the Lunde family named
 * by Johan's hypothesis, Sigrun Hauge naming Erik): the gift guide's step 2
 * offers the choice with "+ 4 people outside the tree", the preview draws
 * them dashed, a family can be left out; the export dialog's person scope
 * offers the same choice and its GEDCOM carries the research's trace.
 */

const TODAY = new Date('2026-12-10T10:00:00');

async function sampleWithIslands(page: Page): Promise<void> {
    await page.clock.setFixedTime(TODAY);
    await openApp(page);
    await page.evaluate(async () => {
        await window.Strom.UI.loadDemoTree();
        type P = Record<string, unknown> & { id: string; partnerships: string[]; parentIds: string[]; childIds: string[] };
        const data = structuredClone(window.Strom.DataManager.getData()) as unknown as { persons: Record<string, P>; partnerships: Record<string, unknown> };
        const island = (size: number, hypos: unknown[] = []) => ({ island: { size, hypos } });
        const person = (id: string, firstName: string, lastName: string, gender: string, birthDate: string, deathDate: string, refn: string, research: unknown): void => {
            data.persons[id] = { id, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], birthDate, deathDate, refn, research };
        };
        person('isl_torvald', 'Torvald', 'Lunde', 'male', '1790', '1850', 'P0101', island(3));
        person('isl_gudrun', 'Gudrun', 'Lunde', 'female', '1795', '1860', 'P0102', island(3));
        person('isl_halvar', 'Halvar', 'Lunde', 'male', '1822', '1880', 'P0103', island(3));
        data.partnerships['isl_u'] = { id: 'isl_u', person1Id: 'isl_torvald', person2Id: 'isl_gudrun', status: 'married', childIds: ['isl_halvar'] };
        data.persons['isl_torvald'].partnerships.push('isl_u');
        data.persons['isl_gudrun'].partnerships.push('isl_u');
        data.persons['isl_torvald'].childIds.push('isl_halvar');
        data.persons['isl_gudrun'].childIds.push('isl_halvar');
        data.persons['isl_halvar'].parentIds.push('isl_torvald', 'isl_gudrun');
        person('isl_sigrun', 'Sigrun', 'Hauge', 'female', '1855', '1920', 'P0104', island(1, [{ id: 'H0002', join: 'P0002' }]));
        const johan = data.persons['demo_johan'];
        johan.refn = 'P0001';
        johan.research = {
            edge: { missing: 'father', books: [], covered: [], noRecords: [], tasks: [], tried: [], conflicts: [],
                hypos: [{ id: 'H0001', tests: [], join: 'P0101', joins: [{ person: 'P0101', variants: ['B'] }] }] },
            hypotheses: [{ id: 'H0001', title: 'Johan is a son of Torvald Lunde', status: 'open', variants: [] }],
        };
        data.persons['demo_erik'].refn = 'P0002';
        window.Strom.DataManager.replaceWithSourceData(window.Strom.DataManager.getCurrentTreeId(), data as never);
        await window.Strom.TreeRenderer.setFocus('demo_daniel' as never);
    });
    await expect(card(page, 'Daniel')).toBeVisible();
}

async function stepTwo(page: Page): Promise<Locator> {
    await sampleWithIslands(page);
    await cardAction(page, 'Daniel', 'gift-tree');
    const dialog = page.locator('#gift-modal');
    await expect(dialog).toHaveClass(/active/);
    await dialog.locator('#gift-next').click();
    return dialog;
}

const cards = (dialog: Locator): Locator => dialog.locator('.gift-prev-host .gift-mc');

test('gift guide: the choice adds the families outside the tree, drawn dashed; a family can be left out', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const dialog = await stepTwo(page);
    await expect(cards(dialog)).toHaveCount(28);
    const choice = dialog.locator('label.gift-ext');
    await expect(choice).toContainText('Extended – also people outside the tree for further research');
    await expect(choice.locator('.gift-ext-c')).toHaveText('+ 4 people outside the tree');
    await expect(choice.locator('input')).not.toBeChecked();
    await expect(dialog.locator('.gift-isl')).toHaveCount(0);

    await choice.locator('input').check();
    await expect(cards(dialog)).toHaveCount(32);
    await expect(dialog.locator('.gift-mc.is-off-tree')).toHaveCount(4);
    await expect(dialog.locator('.gift-mc.is-off-tree[title^="Torvald Lunde"]')).toHaveAttribute('title', /outside the tree – possible join to Johan Berg$/);
    const rows = dialog.locator('.gift-isl .gift-br-r');
    await expect(rows).toHaveCount(2);
    const lunde = rows.filter({ hasText: 'Torvald Lunde' });
    await expect(lunde.locator('.gift-br-s')).toHaveText('outside the tree – possible join to Johan Berg');
    await expect(lunde.locator('.gift-br-c')).toHaveText('3');

    // The Lunde family out: three cards fewer, the row stays (unticked).
    await lunde.locator('input').uncheck();
    await expect(cards(dialog)).toHaveCount(29);
    await expect(lunde).toHaveClass(/is-off/);

    // Sigrun out from the preview's menu ("Whole" brings her card into view).
    await dialog.locator('.gift-prev-zb.is-w').click();
    await dialog.locator('.gift-mc.is-off-tree[title^="Sigrun Hauge"]').click();
    const menu = page.locator('.gift-cm');
    await expect(menu.locator('[role="menuitem"]').first()).toHaveText('Remove the family outside the tree (1 person)');
    await menu.locator('[role="menuitem"]').first().click();
    await expect(cards(dialog)).toHaveCount(28);
    await expect(dialog.locator('.gift-mc.is-off-tree')).toHaveCount(0);

    // Off again: no list, the tree as it was.
    await choice.locator('input').uncheck();
    await expect(dialog.locator('.gift-isl')).toHaveCount(0);
    await expect(cards(dialog)).toHaveCount(28);
});

test('a phone: the choice under the depth, the families on the branches screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const dialog = await stepTwo(page);
    const choice = dialog.locator('label.gift-ext');
    await choice.locator('input').check();
    await expect(choice.locator('input')).toBeChecked();
    await dialog.locator('[data-gk="branches-open"]').click();
    await expect(dialog.locator('.gift-isl .gift-br-r')).toHaveCount(2);
    const overflow = await dialog.evaluate((el) => [...el.querySelectorAll<HTMLElement>('.gift-isl, .gift-isl *')].filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'hidden').length);
    expect(overflow).toBe(0);
    // The footer's Back closes the branches screen, as ‹ does: still step 2 (1221).
    await dialog.locator('#gift-prev').click();
    await expect(dialog.locator('.gift-cut-sub')).toHaveCount(0);
    await expect(dialog.locator('[data-gk="branches-open"]')).toBeVisible();
    await expect(dialog.locator('#gift-sub')).toContainText('step 2 of 6');
});

test('export: the person scope offers the choice; the GEDCOM carries the families and the research trace', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await sampleWithIslands(page);
    await page.evaluate(() => window.Strom.UI.showExportDialog());
    const m = page.locator('#export-modal');
    await m.locator('#export-scope-person').click();
    const ext = m.locator('#export-person-ext');
    await expect(ext).toBeVisible();
    await expect(m.locator('#export-person-ext-n')).toHaveText('+ 4 people outside the tree');
    const count = async (): Promise<number> => Number(/([\d,]+)/.exec(await m.locator('#export-person-count').innerText())?.[1]);
    const before = await count();
    await m.locator('#export-person-extended').check();
    await expect.poll(count).toBe(before + 4);

    await m.locator('#export-gedcom-btn').click();
    const pwd = page.locator('#export-password-modal');
    await expect(pwd).toBeVisible();
    await chooseExportPrivacy(pwd, 'full');
    const [download] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
    const text = readFileSync((await download.path())!, 'utf8');
    expect(text).toContain('Torvald');
    expect(text).toContain('Sigrun');
    expect(text).toMatch(/1 _STROM_EDGE father\r?\n2 _HYPO H0001\r?\n3 _JOIN P0101\r?\n4 _VAR B/);
    expect(text).toContain('1 NOTE Research hypothesis H0001 (open) – Johan is a son of Torvald Lunde');
});

test('a tree without research: the choice is hidden in the export dialog and in the gift guide (K1.1)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.setFixedTime(TODAY);
    await openApp(page);
    await page.evaluate(async () => {
        await window.Strom.UI.loadDemoTree();
        await window.Strom.TreeRenderer.setFocus('demo_daniel' as never);
    });
    await expect(card(page, 'Daniel')).toBeVisible();

    await page.evaluate(() => window.Strom.UI.showExportDialog());
    const m = page.locator('#export-modal');
    await m.locator('#export-scope-person').click();
    await expect(m.locator('#export-person-count')).toBeVisible();
    await expect(m.locator('#export-person-ext')).toBeHidden();
    await page.evaluate(() => window.Strom.UI.closeExportDialog());

    await cardAction(page, 'Daniel', 'gift-tree');
    const dialog = page.locator('#gift-modal');
    await expect(dialog).toHaveClass(/active/);
    await dialog.locator('#gift-next').click();
    await expect(cards(dialog).first()).toBeVisible();
    await expect(dialog.locator('label.gift-ext')).toBeHidden();
});
