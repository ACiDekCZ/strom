import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, mergeSetMode } from './helpers.js';

/**
 * A protected file read in (spec 151 §13, B6): GEDCOM (`_STROM_PRIVACY` in
 * HEAD) and JSON (`privacy`) say one quiet line of their mode and the living
 * they leave out; the import guide starts at New tree, named a protected copy,
 * and Add to a tree says that the living come as protected; the research's
 * own protected file goes to the guide, never to its research tree, and a
 * JSON's research tie is dropped. Invented data.
 */

const RESEARCH_ID = '5d0c8e2a-4f1b-4c3d-9a7e-2b6f0e1d3c48';

async function seedTree(page: Page): Promise<void> {
    await page.evaluate(async () => {
        const persons = {
            d1: { id: 'd1', firstName: 'Orvald', lastName: 'Quenby', gender: 'male', isPlaceholder: false,
                birthDate: '1850', deathDate: '1920', partnerships: [], parentIds: [], childIds: [] },
        };
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships: {} } as never, 'Quenby');
        await window.Strom.TreeRenderer.setFocus('d1' as never);
    });
}

/** A protected GEDCOM: Orvald (deceased) and his two living children, shortened. `research`: written by the research. */
function protectedGedcom(mode: string, research = false): string {
    return [
        '0 HEAD',
        ...(research
            ? ['1 SOUR STROM_RESEARCH', `1 _STROM_TREE ${RESEARCH_ID}`, '1 _STROM_HEAD 7a1c3e5b9d2f', '1 NOTE Quenby of Thornwick']
            : ['1 SOUR STROM', '2 VERS 3.33.0']),
        '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
        `1 _STROM_PRIVACY ${mode}`, '2 _LIVING 2',
        '0 @I1@ INDI', '1 NAME Orvald /Quenby/', '1 SEX M', '1 BIRT', '2 DATE 1850', '1 DEAT', '2 DATE 1920', '1 FAMS @F1@',
        '0 @I2@ INDI', '1 NAME Y. /Q./', '1 SEX F', '1 BIRT', '2 DATE 1984', '1 FAMC @F1@',
        '0 @I3@ INDI', '1 NAME T. /Q./', '1 SEX M', '1 BIRT', '2 DATE 1988', '1 FAMC @F1@',
        '0 @F1@ FAM', '1 HUSB @I1@', '1 CHIL @I2@', '1 CHIL @I3@',
        '0 TRLR', '',
    ].join('\n');
}

/** New tree of the guide: step 1 on to the plan (it names the protected copy), then its write. */
async function writeNewTree(wizard: Locator): Promise<void> {
    await wizard.locator('#merge-next').click();
    await expect(wizard.getByText(/A new tree “[^”]+ \(protected copy\)”/)).toBeVisible();
    await wizard.locator('#merge-next').click();
    await expect(wizard).toBeHidden();
}

const linkedTrees = (page: Page): Promise<number> => page.evaluate(() =>
    window.Strom.TreeManager.getTrees().filter((t: { id: string }) => !!window.Strom.TreeManager.getTreeMetadata(t.id as never)?.research).length);

test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
});

test('a protected GEDCOM: the line in step 1, New tree first as a protected copy, Add says the living come protected', async ({ page }) => {
    await openApp(page);
    await seedTree(page);
    await page.locator('#gedcom-input').setInputFiles({ name: 'quenby.ged', mimeType: 'text/plain', buffer: Buffer.from(protectedGedcom('initials')) });
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await expect(wizard.locator('#gedcom-protected')).toHaveText('The file is protected (Initials + birth year): the details of 2 living people are missing from it.');
    await expect(wizard.locator('#gedcom-protected b')).toHaveText('Initials + birth year');
    // New tree first (an open tree would otherwise make Add the start), named a protected copy of the file.
    await expect(wizard.locator('.merge-s1-modes [data-mode="new"]')).toHaveAttribute('aria-checked', 'true');
    await expect(wizard.locator('.merge-s1-desc')).toContainText('“quenby (protected copy)”');
    await expect(wizard.locator('#merge-s1-protected-merge')).toHaveCount(0);
    await mergeSetMode(wizard, 'add');
    await expect(wizard.locator('#merge-s1-protected-merge')).toHaveText('The living are added as protected (without details).');
    await mergeSetMode(wizard, 'new');
    await writeNewTree(wizard);
    await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getTrees().map((t: { name: string }) => t.name).sort()))
        .toEqual(['Quenby', 'quenby (protected copy)']);
    expect(await linkedTrees(page)).toBe(0);
});

test('the research\'s own protected file (dropped): the import guide, never its research tree', async ({ page }) => {
    await openApp(page);
    await seedTree(page);
    await page.evaluate((text) => {
        const dt = new DataTransfer();
        dt.items.add(new File([text], 'quenby-research.ged', { type: 'text/plain' }));
        const fire = (type: string) => document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
        fire('dragenter');
        fire('dragover');
        fire('drop');
    }, protectedGedcom('hidden', true));
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await expect(wizard.locator('#gedcom-protected')).toHaveText('The file is protected (Hide names): the details of 2 living people are missing from it.');
    await expect(wizard.locator('.merge-s1-modes [data-mode="new"]')).toHaveAttribute('aria-checked', 'true');
    // Nothing of the research: no tree of it made or updated, no line of following it.
    await expect(wizard.locator('[id^="merge-s1-res-"]')).toHaveCount(0);
    expect(await page.evaluate((id) => window.Strom.TreeManager.findTreeByResearchId(id), RESEARCH_ID)).toBeFalsy();
    expect(await page.evaluate(() => window.Strom.TreeManager.getTrees().map((t: { name: string }) => t.name))).toEqual(['Quenby']);
    await writeNewTree(wizard);
    await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getTrees().length)).toBe(2);
    expect(await linkedTrees(page)).toBe(0);
});

test('a protected JSON: the line in Import as new tree, the name a protected copy, the research tie dropped', async ({ page }) => {
    await openApp(page);
    await seedTree(page);
    const file = {
        version: 11,
        persons: {
            p1: { id: 'p1', firstName: 'Orvald', lastName: 'Quenby', gender: 'male', isPlaceholder: false, birthDate: '1850', deathDate: '1920',
                partnerships: [], parentIds: [], childIds: ['p2'] },
            p2: { id: 'p2', firstName: 'Living person', lastName: 'Quenby', gender: 'female', isPlaceholder: false,
                partnerships: [], parentIds: ['p1'], childIds: [] },
        },
        partnerships: {},
        privacy: { mode: 'surname', living: 1 },
        research: { id: RESEARCH_ID, head: '7a1c3e5b9d2f' },
    };
    await page.locator('#file-input').setInputFiles({ name: 'quenby.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
    const dialog = page.locator('#import-tree-modal');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#import-tree-protected')).toHaveText('The file is protected (Surname only): the details of 1 living person are missing from it.');
    await expect(dialog.locator('#import-tree-name')).toHaveValue('quenby (protected copy)');
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getTrees().map((t: { name: string }) => t.name).sort()))
        .toEqual(['Quenby', 'quenby (protected copy)']);
    expect(await linkedTrees(page)).toBe(0);

    // The same file again, unprotected: no line, today's name (the dialog keeps nothing of the protected one).
    const { privacy: _p, research: _r, ...plain } = file;
    await page.locator('#file-input').setInputFiles({ name: 'quenby-plain.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(plain)) });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#import-tree-protected')).toHaveCount(0);
    await expect(dialog.locator('#import-tree-name')).not.toHaveValue(/protected copy/);
});

test('a protected JSON into the open tree (the import guide): the line, New tree first', async ({ page }) => {
    await openApp(page);
    await seedTree(page);
    const file = {
        version: 11,
        persons: {
            p2: { id: 'p2', firstName: 'Y.', lastName: 'Q.', gender: 'female', isPlaceholder: false, birthDate: '1984',
                partnerships: [], parentIds: [], childIds: [] },
        },
        partnerships: {},
        privacy: { mode: 'initials', living: 1 },
    };
    await page.evaluate((text) => window.Strom.UI.importJsonString(text, undefined,
        { treeId: window.Strom.DataManager.getCurrentTreeId(), fileName: 'quenby.json' } as never), JSON.stringify(file));
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await expect(wizard.locator('#merge-s1-protected')).toHaveText('The file is protected (Initials + birth year): the details of 1 living person are missing from it.');
    await expect(wizard.locator('.merge-s1-modes [data-mode="new"]')).toHaveAttribute('aria-checked', 'true');
    await mergeSetMode(wizard, 'add');
    await expect(wizard.locator('#merge-s1-protected-merge')).toHaveText('The living are added as protected (without details).');
});

for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    test(`on a phone (${size.width}×${size.height}) the line stands under the closed summary of step 1`, async ({ page }) => {
        await page.setViewportSize(size);
        await openApp(page);
        await seedTree(page);
        await page.locator('#gedcom-input').setInputFiles({ name: 'quenby.ged', mimeType: 'text/plain', buffer: Buffer.from(protectedGedcom('initials')) });
        const wizard = page.locator('#merge-modal');
        await expect(wizard.locator('.merge-s1-sumline')).toBeVisible();
        const line = wizard.locator('.merge-s1-protected-sum');
        await expect(line).toBeVisible();
        await expect(line).toHaveText('The file is protected (Initials + birth year): the details of 2 living people are missing from it.');
        // Opened, the summary shows its own line (once).
        await wizard.locator('.merge-s1-sumline').click();
        await expect(line).toBeHidden();
        await expect(wizard.locator('#gedcom-protected')).toBeVisible();
        // A computer: the summary is a column of its own, its line only.
        await page.setViewportSize({ width: 1440, height: 900 });
        await expect(line).toBeHidden();
        await expect(wizard.locator('#gedcom-protected')).toBeVisible();
    });
}
