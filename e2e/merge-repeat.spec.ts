import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, importAsNewTree, importJsonAsNewTree, mergeCompare, mergeCreateNewTree, mergeDecide, mergeDone, mergeJoinPending, mergeOpenRules, mergeSetScope, mergeToStep4, mergeToStep5, mergeTreeInto, mergeWrite } from './helpers.js';

/**
 * The same file merged again (spec 134 §13 13c, K1.5, K0.7): the second
 * merge of rodokmen-jilmovi.ged into Modřínovi says in step 1 when the file
 * was merged, how many of its people are new and how many are joined with
 * that merge; the second write brings in only the one left out the first
 * time and duplicates nobody. The tree Modřínovi (e2e/fixtures/modrinovi.json)
 * and the file (Kvido as in the tree, Amos, Elvíra and Kasián Jilm) are invented.
 */

const FIRST = new Date(2026, 10, 22, 15, 41);

/** The open tree's people (first and last names), placeholders aside. */
const openPeople = (page: Page): Promise<string[]> => page.evaluate(() =>
    Object.values(window.Strom.DataManager.getData().persons).filter((p: any) => !p.isPlaceholder)
        .map((p: any) => `${p.firstName} ${p.lastName}`).sort());

async function pickFile(page: Page): Promise<Locator> {
    await page.locator('#gedcom-input').setInputFiles('e2e/fixtures/rodokmen-jilmovi.ged');
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    return wizard;
}

test('the same file merged again: step 1 says it was merged, 1 new and 3 joined; the write adds Kasián once and nobody twice', async ({ page }) => {
    await page.clock.setFixedTime(FIRST);
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');

    // The first merge: Kasián left out.
    let wizard = await pickFile(page);
    await expect(wizard.locator('.merge-s1-note')).toHaveCount(0);
    await mergeCompare(wizard);
    await mergeDecide(wizard, 'Kasián', 'skip');
    await mergeWrite(wizard, 'tree');
    await mergeDone(wizard);
    const once = await openPeople(page);
    expect(once).toContain('Amos Jilm');
    expect(once).not.toContain('Kasián Jilm');

    // The same file again, an hour later.
    await page.clock.setFixedTime(new Date(2026, 10, 22, 16, 41));
    wizard = await pickFile(page);
    await expect(wizard.locator('.merge-s1-note')).toHaveText(
        'This file was already merged (today 3:41 PM). Only 1 person is new; 3 are joined with that earlier merge and will not be duplicated.');
    await mergeCompare(wizard);
    await mergeWrite(wizard, 'tree');
    await mergeDone(wizard);
    const twice = await openPeople(page);
    expect(twice).toEqual([...once, 'Kasián Jilm'].sort());
    expect(await page.evaluate(() => window.Strom.DataManager.getData().merges?.length)).toBe(2);
});

test('the file once more with nobody new: the sentence says 0 new, the comparison finds a copy and nothing is written', async ({ page }) => {
    await page.clock.setFixedTime(FIRST);
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');
    let wizard = await pickFile(page);
    await mergeCompare(wizard);
    await mergeWrite(wizard, 'tree');
    await mergeDone(wizard);
    const once = await openPeople(page);

    wizard = await pickFile(page);
    await expect(wizard.locator('.merge-s1-note')).toContainText('Only 0 people are new; 4 are joined');
    await mergeCompare(wizard);
    await expect(wizard.locator('.merge-s2-show-copy')).toBeVisible();
    await expect(wizard).toContainText('All 4 people are already in the tree Modřínovi.');
    expect(await openPeople(page)).toEqual(once);
});

/** Vavřinec and Apolena in the tree, married 1878; the file says 1880 and another place of his birth. */
const COUPLE_TREE = {
    persons: {
        m: { id: 'm', firstName: 'Vavřinec', lastName: 'Klenovec', gender: 'male', isPlaceholder: false, birthDate: '1850-02-03', birthPlace: 'Hrbolce', deathDate: '1920', partnerships: ['u'], parentIds: [], childIds: [] },
        w: { id: 'w', firstName: 'Apolena', lastName: 'Hrbolcová', gender: 'female', isPlaceholder: false, birthDate: '1855-03-05', deathDate: '1930', partnerships: ['u'], parentIds: [], childIds: [] },
    },
    partnerships: { u: { id: 'u', person1Id: 'm', person2Id: 'w', childIds: [], status: 'married', startDate: '1878' } },
};
const COUPLE_GED = [
    '0 HEAD', '1 SOUR TEST', '1 CHAR UTF-8',
    '0 @I1@ INDI', '1 NAME Vavřinec /Klenovec/', '1 SEX M', '1 BIRT', '2 DATE 3 FEB 1850', '2 PLAC Křemenná', '1 DEAT', '2 DATE 1920', '1 FAMS @F1@',
    '0 @I2@ INDI', '1 NAME Apolena /Hrbolcová/', '1 SEX F', '1 BIRT', '2 DATE 5 MAR 1855', '1 DEAT', '2 DATE 1930', '1 FAMS @F1@',
    '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@', '1 MARR', '2 DATE 1880', '0 TRLR',
].join('\n');

test('Keep both at a couple and a birth: the same file the second time is a copy, no other record of the birth is written (1227)', async ({ page }) => {
    await page.clock.setFixedTime(FIRST);
    await openApp(page);
    await importAsNewTree(page, COUPLE_TREE, 'Klenovcovi');
    const file = { name: 'klenovcovi-dopis.ged', mimeType: 'text/plain', buffer: Buffer.from(COUPLE_GED) };
    const both = async (): Promise<Locator> => {
        await page.locator('#gedcom-input').setInputFiles(file);
        const wizard = page.locator('#merge-modal');
        await expect(wizard).toBeVisible();
        await mergeSetScope(page, 'c');
        await mergeCompare(wizard);
        await mergeJoinPending(wizard);
        await mergeToStep4(wizard);
        await mergeOpenRules(wizard);
        await wizard.locator('.merge-s4-tile[data-rule="both"]').click();
        await expect(wizard.locator('.merge-s4-tile[data-rule="both"]')).toHaveAttribute('aria-checked', 'true');
        return wizard;
    };
    const content = (): Promise<{ births: number; note: string }> => page.evaluate(() => {
        const d = window.Strom.DataManager.getData();
        const m = Object.values(d.persons).find((p: any) => p.firstName === 'Vavřinec') as any;
        return { births: (m.events ?? []).length, note: (Object.values(d.partnerships)[0] as any).note ?? '' };
    });

    let wizard = await both();
    await mergeToStep5(wizard);
    await expect(wizard.locator('.merge-sum-line', { hasText: 'Details of 1 couple already there will be filled in' })).toBeVisible();
    await mergeWrite(wizard, 'tree');
    await mergeDone(wizard);
    const once = await content();
    expect(once.births).toBe(1);
    expect(once.note).toContain('1880');

    wizard = await both();
    await expect(wizard.locator('#merge-next')).toHaveText('Close');
    await expect(wizard).toContainText('nothing');
    await wizard.locator('#merge-next').click();
    await expect(wizard).toBeHidden();
    expect(await content()).toEqual(once);
});

test('the same tree merged again: step 1 names the tree and its merge, 0 new and 4 joined (134 N1, part C 6)', async ({ page }) => {
    await page.clock.setFixedTime(FIRST);
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');
    await mergeCreateNewTree(page, await pickFile(page), 'Jilmovi');
    const ids = await page.evaluate(() => Object.fromEntries(window.Strom.TreeManager.getTrees().map((t: { id: string; name: string }) => [t.name, t.id])));

    let wizard = await mergeTreeInto(page, ids['Jilmovi'], ids['Modřínovi']);
    await expect(wizard.locator('.merge-s1-note')).toHaveCount(0);
    await mergeCompare(wizard);
    await mergeWrite(wizard, 'tree');
    await mergeDone(wizard);

    await page.clock.setFixedTime(new Date(2026, 10, 22, 16, 41));
    wizard = await mergeTreeInto(page, ids['Jilmovi'], ids['Modřínovi']);
    await expect(wizard.locator('.merge-s1-note')).toHaveText(
        'The tree Jilmovi was already merged into this one (today 3:41 PM). Only 0 people are new; 4 are joined with that earlier merge and will not be duplicated.');
});
