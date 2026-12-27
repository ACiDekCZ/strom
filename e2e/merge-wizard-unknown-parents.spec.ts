import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, createFirstPerson, expectMergeCount, mergeCompare, mergeCurrentStep, mergeDone, mergeToStep5, mergeWrite, openTreeActions, mergeDetail } from './helpers.js';

/**
 * Unknown parents of the tree replaced by the real ones (spec 204 §7): a
 * brother and a sister under "? + ?", the file knows the sister's parents.
 * Nothing is asked, the summary says it, the brother gets the parents too,
 * no "?" is left and the undo gives the tree back; kept as "? + ?" when
 * chosen. Invented people.
 */

type P = { id: string; firstName: string; isPlaceholder: boolean; parentIds: string[] };
type Data = { persons: Record<string, P>; partnerships: Record<string, { childIds: string[] }> };

const kid = (id: string, firstName: string, gender: string, birthDate: string) => ({
    id, firstName, lastName: 'Lhotecký', gender, birthDate, birthPlace: 'Křemenná', isPlaceholder: false, partnerships: [], parentIds: ['q1', 'q2'], childIds: [],
});
const unknown = (id: string, gender: string) => ({ id, firstName: '?', lastName: '', gender, isPlaceholder: true, partnerships: ['uq'], parentIds: [], childIds: ['boh', 'rad'] });
const TREE = {
    persons: {
        q1: unknown('q1', 'male'), q2: unknown('q2', 'female'),
        boh: { ...kid('boh', 'Bohumila', 'female', '1878-05-03'), lastName: 'Lhotecká' }, rad: kid('rad', 'Radim', 'male', '1881-02-11'),
    },
    partnerships: { uq: { id: 'uq', person1Id: 'q1', person2Id: 'q2', childIds: ['boh', 'rad'], status: 'married' } },
};
const FILE = [
    '0 HEAD', '1 SOUR FICTIVE', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
    '0 @I1@ INDI', '1 NAME Bohumila /Lhotecká/', '1 SEX F', '1 BIRT', '2 DATE 3 MAY 1878', '2 PLAC Křemenná', '1 FAMC @F1@',
    '0 @I2@ INDI', '1 NAME Matyáš /Lhotecký/', '1 SEX M', '1 BIRT', '2 DATE 1850', '1 FAMS @F1@',
    '0 @I3@ INDI', '1 NAME Rozálie /Lhotecká/', '1 SEX F', '1 BIRT', '2 DATE 1854', '1 FAMS @F1@',
    '0 @F1@ FAM', '1 HUSB @I2@', '1 WIFE @I3@', '1 CHIL @I1@', '0 TRLR', '',
].join('\n');

const stored = (page: Page): Promise<Data> => page.evaluate(async () => {
    const TM = window.Strom.TreeManager;
    return (await TM.getTreeData(TM.getActiveTreeId()!))!;
}) as unknown as Promise<Data>;

const parentsOf = (d: Data, first: string): string[] =>
    Object.values(d.persons).find(p => p.firstName === first)!.parentIds.map(id => d.persons[id].firstName).sort();

async function compared(page: Page): Promise<Locator> {
    await openApp(page);
    await createFirstPerson(page, 'Seed', 'Person');
    await page.evaluate((data) => {
        window.Strom.DataManager.loadStromData(data as never);
        window.Strom.TreeRenderer.render();
    }, TREE);
    await page.evaluate(() => window.Strom.UI.startGedcomImportPlain());
    await page.locator('#gedcom-input').setInputFiles({ name: 'lhotecti.ged', mimeType: 'text/plain', buffer: Buffer.from(FILE, 'utf-8') });
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await mergeCompare(wizard);
    await expectMergeCount(wizard, 'joined', 1);
    return wizard;
}

test('"? + ?" of a brother and a sister: nothing asked, the summary names it, both get the real parents, and the undo gives the "?" back', async ({ page }) => {
    const wizard = await compared(page);
    const before = await stored(page);
    await mergeToStep5(wizard);
    await expect(wizard.locator('.merge-sum-item[data-sum-key="placeholders"]')).toContainText('Unknown parents “? + ?” will be replaced by real ones: Bohumila Lhotecká.');
    await mergeDetail(wizard);
    const group = wizard.locator('.merge-s5-gh[data-group="unknownParents"]');
    await expect(group.locator('.merge-s5-gsum')).toHaveText('Unknown parents “? + ?” will be replaced by real ones: Bohumila Lhotecká.');
    await mergeWrite(wizard, 'tree');
    await mergeDone(wizard);

    const after = await stored(page);
    expect(Object.values(after.persons).map(p => p.firstName).sort()).toEqual(['Bohumila', 'Matyáš', 'Radim', 'Rozálie']);
    expect(Object.keys(after.partnerships)).toHaveLength(1);
    for (const child of ['Bohumila', 'Radim']) expect(parentsOf(after, child)).toEqual(['Matyáš', 'Rozálie']);

    const sub = await openTreeActions(page);
    await sub.locator('[data-action="mergeHistory"]').click();
    await page.locator('#merge-history-modal .merge-hist-row button[data-act="undo"]').click();
    const undo = page.locator('#merge-undo-modal');
    await expect(undo).toHaveClass(/active/);
    await expect(undo.locator('.merge-undo-keep')).toHaveCount(0);
    await undo.locator('[data-act="undo"]').click();
    await expect(page.locator('#merge-history-modal .merge-state-tag')).toHaveText('undone');
    await expect.poll(async () => { const d = await stored(page); return { persons: d.persons, partnerships: d.partnerships }; })
        .toEqual({ persons: before.persons, partnerships: before.partnerships });
});

test('Keep "? + ?" chosen from the summary: the tree\'s children keep their unknown parents', async ({ page }) => {
    const wizard = await compared(page);
    await mergeToStep5(wizard);
    // The sentence opens on what it means and on the way to keep them.
    const sum = wizard.locator('.merge-sum-item[data-sum-key="placeholders"]');
    await sum.locator('.merge-sum-line').click();
    await sum.getByRole('button', { name: 'Keep “? + ?”' }).click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '4');
    const keep = wizard.getByRole('radio', { name: 'Keep “? + ?”' });
    await expect(keep).toHaveAttribute('aria-checked', 'false');
    await keep.click();
    await expect(keep).toHaveAttribute('aria-checked', 'true');
    await wizard.locator('#merge-next').click();
    await expect(wizard.locator('.merge-sum')).toBeVisible();
    await expect(sum).toHaveCount(0);
    await mergeWrite(wizard, 'tree');
    const after = await stored(page);
    for (const child of ['Bohumila', 'Radim']) expect(parentsOf(after, child)).toEqual(['?', '?']);
});
