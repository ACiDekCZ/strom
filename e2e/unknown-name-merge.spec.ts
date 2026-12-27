import { test, expect } from '@playwright/test';
import { openApp, createFirstPerson, mergeCompare, mergePair, mergeRow, expectMergeCount, mergeDecButton, mergeOpenList } from './helpers.js';

/**
 * A person of unknown given name in a merge (spec 010, K1.2): MyHeritage
 * writes a wife known only by her surname as "1 NAME /Nováková/". Merging
 * such a file into a tree that already holds her pairs her through her matched
 * husband — as a match for review, never confirmed by itself — and nobody is
 * added twice once it is confirmed: the file then holds only the tree's
 * people and the guide writes nothing (13b).
 */

type P = {
    id: string; firstName: string; lastName: string; gender: 'male' | 'female'; birthDate?: string;
    partnerships?: string[]; parentIds?: string[]; childIds?: string[];
};

/** The tree e2e/fixtures/mh-unknown-name.ged gave on an earlier import. */
function earlierImport() {
    const persons: P[] = [
        { id: 'jan', firstName: 'Jan', lastName: 'Novák', gender: 'male', birthDate: '1901-03-03', partnerships: ['u1'], childIds: ['karel'] },
        { id: 'wife', firstName: '?', lastName: 'Nováková', gender: 'female', partnerships: ['u1'], childIds: ['karel'] },
        { id: 'karel', firstName: 'Karel', lastName: 'Novák', gender: 'male', birthDate: '1933-05-15', parentIds: ['jan', 'wife'] },
    ];
    return {
        persons: Object.fromEntries(persons.map(p => [p.id, { isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...p }])),
        partnerships: {
            u1: { id: 'u1', person1Id: 'jan', person2Id: 'wife', status: 'married', startDate: '1928', childIds: ['karel'] },
        },
    };
}

test('a wife of unknown given name pairs through her matched husband, for review', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Seed', 'Person');
    await page.evaluate((data) => {
        window.Strom.DataManager.loadStromData(data as never);
        window.Strom.TreeRenderer.render();
    }, earlierImport());

    await page.evaluate(() => window.Strom.UI.startGedcomImportPlain());
    await page.locator('#gedcom-input').setInputFiles('e2e/fixtures/mh-unknown-name.ged');
    const result = page.locator('#merge-modal');
    await expect(result).toBeVisible();

    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await mergeCompare(wizard);
    await expectMergeCount(wizard, 'joined', 2);
    // The offered wife is left to decide: nobody is added, and the write waits for her.
    await expectMergeCount(wizard, 'pending', 1);
    await expectMergeCount(wizard, 'added', 0);
    await expect(wizard.locator('#merge-next')).toBeDisabled();
    await expect(wizard.locator('#merge-task .merge-task-state')).toHaveText(/^1 of \d+ pairs? left to decide\./);

    // Her pair is only offered (score below 80), "? Nováková" with no given name.
    await mergeOpenList(wizard);
    await expect(mergeRow(wizard, 'Nováková')).toHaveCount(1);
    await expect(mergeRow(wizard, 'Nováková', 'maybe')).toHaveAttribute('data-fate', 'pending');
    await mergePair(wizard, 'Nováková', 'maybe');
    await expect(wizard.locator('#merge-pair .merge-why')).toContainText('the given name is not known, the partner is the same person');
    await expect(wizard.locator('#merge-pair .pair')).toContainText('no name');

    await mergeDecButton(wizard, 'same').click();
    await expectMergeCount(wizard, 'joined', 3);
    await expectMergeCount(wizard, 'pending', 0);
    await expectMergeCount(wizard, 'added', 0);

    // Her join decided the last pair: she stays on the screen, said as decided.
    await expect(wizard.locator('#merge-pair .merge-decided')).toContainText('Decided: Yes, the same person');
    await mergeOpenList(wizard);
    await expect(mergeRow(wizard, 'Nováková')).toHaveAttribute('data-fate', 'joined');

    // Everyone joined, nothing new in scope a): a sentence over the list says so, the primary only closes.
    const treesBefore = await page.evaluate(() => window.Strom.TreeManager.getTrees().length);
    await expect(wizard.locator('.merge-s2-copy-note')).toHaveText(/^All 3 people are already in the tree .+ and bring nothing new\.$/);
    await expect(wizard.locator('#merge-next')).toHaveText('Close');
    await wizard.locator('#merge-next').click();
    await expect(wizard).toBeHidden();
    expect(await page.evaluate(() => window.Strom.TreeManager.getTrees().length)).toBe(treesBefore);
    const persons = await page.evaluate(async () => {
        const TM = window.Strom.TreeManager;
        return Object.values((await TM.getTreeData(TM.getActiveTreeId()!))!.persons);
    }) as P[];
    expect(persons.map(p => p.id).sort()).toEqual(['jan', 'karel', 'wife']);
});
