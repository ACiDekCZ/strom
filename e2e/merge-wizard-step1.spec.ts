import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, importJsonAsNewTree, mergeCompare, mergeCurrentStep, mergePair, mergePickTarget, openStructureDialog, mergeSetMode, runStructure, expectMergeCount, mergeGoToStep, mergeCounts } from './helpers.js';

/**
 * Step 1 of the import guide, What to do (spec 134 §3, §13): the target
 * tiles (a blocked tree shown with its reason, the keyboard), New tree from a
 * GEDCOM file, an encrypted locked target, Swap of two trees, Save as JSON,
 * an empty file, the line of what the tree does not take over, and the scope
 * said on one person, its other values behind More options (spec 204 §4).
 * The families Modřín (the tree) and Jilm (the file) are invented.
 */

const PASSWORD = 'heslo-modrin-1921';

type P = { id: string; firstName: string; lastName: string; gender: 'male' | 'female'; birthDate?: string; birthPlace?: string; partnerships?: string[] };

function treeData(persons: P[]) {
    return {
        persons: Object.fromEntries(persons.map(p => [p.id, { isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...p }])),
        partnerships: {},
    };
}

/** Two people of the tree Jilmovi: Kvido Modřín (also in Modřínovi) and Amos Jilm. */
const JILMOVI = treeData([
    { id: 'j_kvido', firstName: 'Kvido', lastName: 'Modřín', gender: 'male', birthDate: '1921', birthPlace: 'Křemenná' },
    { id: 'j_amos', firstName: 'Amos', lastName: 'Jilm', gender: 'male', birthDate: '1925', birthPlace: 'Mechová' },
]);

/** Create trees without switching to them; `locked` ones are locked in Manage trees. */
async function seedTrees(page: Page, trees: Array<{ name: string; data: ReturnType<typeof treeData>; locked?: boolean }>): Promise<void> {
    await page.evaluate((trees) => {
        const TM = window.Strom.TreeManager;
        for (const t of trees) {
            const id = TM.createTree(t.name);
            TM.saveTreeData(id, t.data);
            if (t.locked) TM.toggleTreeLock(id);
        }
    }, trees);
}

/** A GEDCOM file built in the test, read through Import → GEDCOM. */
function gedFile(name: string, records: string[][]): { name: string; mimeType: string; buffer: Buffer } {
    const text = ['0 HEAD', '1 SOUR FICTIVE', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8', ...records.flat(), '0 TRLR', ''].join('\n');
    return { name, mimeType: 'text/plain', buffer: Buffer.from(text, 'utf-8') };
}

/**
 * Kvido Modřín (as in the tree, plus a death date the tree lacks) with his
 * son Hostivít, who is not in the tree; two kinds of lines the tree does not take over (FOOX, QUUX).
 */
const KVIDO_FILE = gedFile('kvido-modrin.ged', [
    ['0 @I1@ INDI', '1 NAME Kvido /Modřín/', '1 SEX M', '1 BIRT', '2 DATE 1921', '2 PLAC Křemenná', '1 DEAT', '2 DATE 1990',
        '1 FOOX Pila v Mechové', '1 QUUX kovář v Křemenné', '1 FAMS @F1@'],
    ['0 @I2@ INDI', '1 NAME Hostivít /Modřín/', '1 SEX M', '1 BIRT', '2 DATE 1955', '2 PLAC Křemenná', '1 FOOX Pila', '1 FAMC @F1@'],
    ['0 @F1@ FAM', '1 HUSB @I1@', '1 CHIL @I2@'],
]);

/** The app with the tree Modřínovi open (3 people). */
async function openModrinovi(page: Page): Promise<void> {
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');
}

/** A GEDCOM file read: the guide stands on step 1. */
async function readGed(page: Page, file: string | ReturnType<typeof gedFile>): Promise<Locator> {
    await page.locator('#gedcom-input').setInputFiles(file);
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '1');
    return wizard;
}

/** The people (no "?" stand-ins) of the tree named `name`, sorted. */
async function peopleOf(page: Page, name: string): Promise<string[]> {
    return page.evaluate(async (name) => {
        const TM = window.Strom.TreeManager;
        const id = TM.getTrees().find((t: { name: string }) => t.name === name)?.id;
        const d = id ? await TM.getTreeData(id) : null;
        return d ? Object.values(d.persons).filter((p: any) => !p.isPlaceholder).map((p: any) => p.firstName).sort() : [];
    }, name);
}

const treeNames = (page: Page): Promise<string[]> =>
    page.evaluate(() => window.Strom.TreeManager.getTrees().map((t: { name: string }) => t.name).sort());

const target = (wizard: Locator, name: string): Locator =>
    wizard.locator('.merge-s1-target').filter({ has: wizard.page().locator('.merge-s1-tname', { hasText: new RegExp(`^${name}$`) }) });

test('target tiles: the open tree chosen, the others behind Another tree…, a locked tree said why and not choosable, arrow keys and Enter choose', async ({ page }) => {
    await openModrinovi(page);
    await seedTrees(page, [{ name: 'Jilmovi', data: JILMOVI }, { name: 'Archiv Křemenná', data: JILMOVI, locked: true }]);
    const wizard = await readGed(page, 'e2e/fixtures/rodokmen-jilmovi.ged');

    // Add to a tree is preset (the open tree can take it), the open tree first and chosen.
    await expect(wizard.locator('.merge-step1')).toHaveAttribute('data-way', 'add');
    await expect(wizard.locator('.merge-s1-route .is-to')).toHaveText('Modřínovi3 people · people are added here');
    await expect(wizard.locator('.merge-s1-route .is-from')).toHaveText('rodokmen-jilmovi.ged4 people · the file is not changed');
    // A file has no other direction.
    await expect(wizard.locator('.merge-s1-swap')).toHaveCount(0);
    const tiles = wizard.locator('.merge-s1-target');
    await expect(tiles).toHaveCount(0);
    await wizard.locator('.merge-s1-other').click();
    await expect(tiles).toHaveCount(3);
    await expect(tiles.first().locator('.merge-s1-tname')).toHaveText('Modřínovi');
    await expect(target(wizard, 'Modřínovi').locator('input')).toBeChecked();
    await expect(target(wizard, 'Modřínovi').locator('.merge-s1-tline')).toContainText('3 people · open');
    await expect(wizard.locator('#merge-next')).toHaveText('Compare 4 people with the tree Modřínovi');
    // One row: the radio, the name, then the tree's line beside it.
    const open = target(wizard, 'Modřínovi');
    const [radio, tname, tline] = await Promise.all([open.locator('input'), open.locator('.merge-s1-tname'), open.locator('.merge-s1-tline')]
        .map(async l => (await l.boundingBox())!));
    expect(tname.x).toBeGreaterThan(radio.x + radio.width);
    expect(tline.x).toBeGreaterThan(tname.x + tname.width);
    expect(Math.abs((radio.y + radio.height / 2) - (tname.y + tname.height / 2))).toBeLessThan(4);

    // The locked tree stays in the list, said why, and cannot be chosen.
    const locked = target(wizard, 'Archiv Křemenná');
    await expect(locked).toHaveAttribute('aria-disabled', 'true');
    await expect(locked).toHaveAttribute('data-block', 'locked');
    await expect(locked.locator('.merge-s1-tline')).toContainText('The tree Archiv Křemenná is locked: it cannot be written to.');
    await expect(locked.locator('input')).toBeDisabled();
    await locked.click({ force: true });
    await expect(target(wizard, 'Modřínovi').locator('input')).toBeChecked();
    await expect(wizard.locator('#merge-route')).toHaveText('rodokmen-jilmovi.ged → Modřínovi');

    // Arrow keys move the choice and the focus stays on the chosen tree.
    await target(wizard, 'Modřínovi').locator('input').focus();
    await page.keyboard.press('ArrowDown');
    await expect(target(wizard, 'Jilmovi').locator('input')).toBeChecked();
    await expect(wizard.locator('#merge-route')).toHaveText('rodokmen-jilmovi.ged → Jilmovi');
    await expect(wizard.locator('#merge-next')).toHaveText('Compare 4 people with the tree Jilmovi');
    // The step drawn again with the new target: the focus is still on its radio.
    await expect(target(wizard, 'Jilmovi').locator('input')).toBeFocused();
    // The locked tree is passed over: on to the first one again.
    await page.keyboard.press('ArrowDown');
    await expect(target(wizard, 'Modřínovi').locator('input')).toBeChecked();
    await expect(locked.locator('input')).not.toBeChecked();

    // The way by keyboard: Enter on New tree, Space back on Add to a tree; the focus stays on the ways.
    const step = wizard.locator('.merge-step1');
    await wizard.locator('.merge-s1-more').focus();
    await page.keyboard.press('Enter');
    await expect(wizard.locator('.merge-s1-more')).toBeFocused();
    await wizard.locator('.merge-s1-ways [data-mode="new"]').focus();
    await page.keyboard.press('Enter');
    await expect(step).toHaveAttribute('data-way', 'new');
    await expect(wizard.locator('.merge-s1-ways [data-mode]').first()).toBeFocused();
    await expect(tiles).toHaveCount(0);
    await expect(wizard.locator('.merge-s1-desc')).toContainText('A new tree “rodokmen-jilmovi” with 4 people is created.');
    await wizard.locator('.merge-s1-ways [data-mode="add"]').focus();
    await page.keyboard.press('Space');
    await expect(step).toHaveAttribute('data-way', 'add');
    await expect(tiles).toHaveCount(3);
    await expect(target(wizard, 'Modřínovi').locator('input')).toBeChecked();
});

test('New tree from a GEDCOM file: step 1 straight to What will happen (Who is who and Rules "new tree"), the tree named after the file', async ({ page }) => {
    await openModrinovi(page);
    const before = await treeNames(page);
    const wizard = await readGed(page, 'e2e/fixtures/rodokmen-jilmovi.ged');

    await mergeSetMode(wizard, 'new');
    await expect(wizard.locator('#merge-route')).toHaveText('rodokmen-jilmovi.ged');
    await expect(wizard.locator('.merge-s1-scope')).toHaveCount(0);
    // Two steps: a new tree has nobody to pair.
    await expect(wizard.locator('.merge-progress-short')).toHaveText('Step 1 of 2 · From where to where');
    await wizard.locator('#merge-next').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '5');
    await wizard.locator('.merge-progress-short').click();
    await expect(wizard.locator('#merge-step-list .merge-step')).toHaveText(['From where to where', 'Summary']);
    await expect(wizard.locator('#merge-step-list button.merge-step')).toHaveCount(1);
    // Esc closes the list, not the guide.
    await page.keyboard.press('Escape');
    await expect(wizard.locator('#merge-step-list')).toBeHidden();
    await expect(wizard).toBeVisible();
    await wizard.locator('#merge-next').click();
    await expect(wizard).toBeHidden();

    expect(await treeNames(page)).toEqual([...before, 'rodokmen-jilmovi'].sort());
    await expect.poll(() => page.evaluate(() => {
        const TM = window.Strom.TreeManager;
        return TM.getTrees().find((t: { id: string }) => t.id === TM.getActiveTreeId())?.name;
    })).toBe('rodokmen-jilmovi');
    expect(await peopleOf(page, 'rodokmen-jilmovi')).toEqual(['Amos', 'Elvíra', 'Kasián', 'Kvido']);
    expect(await peopleOf(page, 'Modřínovi')).toEqual(['Florentýna', 'Kvido', 'Teofil']);
});

test('an encrypted locked target: the row says so, Compare waits, Unlock asks the password and the tree can be compared', async ({ page }) => {
    await openModrinovi(page);
    await seedTrees(page, [{ name: 'Jilmovi', data: JILMOVI }]);
    // Local encryption on, then the app reloaded and its unlock prompt cancelled: the trees are locked.
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    const settings = page.locator('#settings-modal');
    await settings.locator('#encryption-toggle').check();
    const setup = page.locator('#password-setup-modal');
    await setup.locator('#password-setup-input').fill(PASSWORD);
    await setup.locator('#password-setup-confirm').fill(PASSWORD);
    await setup.getByRole('button', { name: 'Save' }).click();
    await expect(settings.locator('#encryption-status')).toHaveText('Encryption enabled');
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => new Promise<boolean>((resolve) => {
        const req = indexedDB.open('strom-db');
        req.onsuccess = () => {
            const all = req.result.transaction('trees', 'readonly').objectStore('trees').getAll();
            all.onsuccess = () => {
                const text = JSON.stringify(all.result);
                resolve(text.includes('"encrypted":true') && !text.includes('Amos') && !text.includes('Teofil'));
            };
        };
    }))).toBe(true);
    await page.reload();
    const prompt = page.locator('#password-prompt-modal');
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: 'Cancel' }).click();
    await expect(prompt).toBeHidden();

    const wizard = await readGed(page, 'e2e/fixtures/rodokmen-jilmovi.ged');
    await mergeSetMode(wizard, 'add');
    const name = await wizard.locator('.merge-s1-route .is-to b').textContent();
    const row = wizard.locator('#merge-s1-enc');
    await expect(row).toContainText(`The tree ${name} is encrypted and locked.`);
    await expect(wizard.locator('#merge-next')).toHaveText(`Unlock the tree ${name}…`);
    await expect(wizard.locator('#merge-next-why')).toHaveText(`The tree ${name} is encrypted and locked.`);

    await row.getByRole('button', { name: 'Unlock' }).click();
    await expect(prompt).toBeVisible();
    await prompt.locator('#password-prompt-input').fill(PASSWORD);
    await prompt.locator('#password-prompt-input').press('Enter');
    await expect(prompt).toBeHidden();
    await expect(row).toHaveCount(0);
    await expect(wizard.locator('#merge-next')).toBeEnabled();
    await mergeCompare(wizard);
    const c = await mergeCounts(wizard);
    expect(c.joined + c.added + c.skipped + c.pending).toBe(4);
});

/** Tree manager → the source row's ⋯ → Change structure → Merge into: the guide on step 1, the target chosen there. */
async function mergeTrees(page: Page, sourceName: string, targetName: string): Promise<Locator> {
    await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
    const manager = page.locator('#tree-manager-modal');
    const row = manager.locator('.tree-manager-item:not(.pending-merge)', {
        has: page.locator('.tree-manager-item-name', { hasText: new RegExp(`^${sourceName}$`) }),
    });
    await runStructure(page, 'mergeInto', row.locator('.tree-manager-item-actions'));
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '1');
    await mergeSetMode(wizard, 'add');
    await mergePickTarget(wizard, await page.evaluate((n) => window.Strom.TreeManager.getTrees().find((t: { name: string }) => t.name === n)!.id, targetName));
    return wizard;
}

test('a file with a nameless "?" ancestor: the people tile and the sentence above it give the same number', async ({ page }) => {
    await openModrinovi(page);
    const wizard = await readGed(page, gedFile('jilmovi-otaznik.ged', [
        ['0 @I1@ INDI', '1 NAME Amos /Jilm/', '1 SEX M', '1 BIRT', '2 DATE 1925', '1 FAMC @F1@'],
        ['0 @I2@ INDI', '1 NAME Ludiše /Jilmová/', '1 SEX F', '1 BIRT', '2 DATE 1928', '1 FAMC @F1@'],
        ['0 @I3@ INDI', '1 NAME //', '1 SEX M', '1 FAMS @F1@'],
        ['0 @F1@ FAM', '1 HUSB @I3@', '1 CHIL @I1@', '1 CHIL @I2@'],
    ]));
    await expect(wizard.locator('#gedcom-stat-persons')).toHaveText('2');
    await expect(wizard.locator('#merge-next')).toHaveText('Compare 2 people with the tree Modřínovi');
});

test('Swap direction of two trees: the source and the target change places, what was decided stays with its own direction', async ({ page }) => {
    await openModrinovi(page);
    await seedTrees(page, [{ name: 'Jilmovi', data: JILMOVI }]);
    const wizard = await mergeTrees(page, 'Jilmovi', 'Modřínovi');

    const from = wizard.locator('.merge-s1-route .is-from');
    const to = wizard.locator('.merge-s1-route .is-to');
    await expect(from).toContainText('Jilmovi');
    await expect(from).toContainText('2 people');
    await expect(to).toContainText('Modřínovi');
    await expect(to).toContainText('3 people');
    await expect(wizard.locator('#merge-next')).toHaveText('Compare 2 people with the tree Modřínovi');

    // Compared first: Kvido joined, Amos new = the 2 people of Jilmovi.
    await mergeCompare(wizard);
    await expectMergeCount(wizard, 'joined', 1);
    await expectMergeCount(wizard, 'added', 1);
    // Decided here: Kvido is not the same person.
    const decided = () => page.evaluate(() => [...window.Strom.MergerUI.wizard.host.state()!.decisions.entries()]
        .map(([id, d]: [string, { type: string }]) => `${id}:${d.type}`));
    await page.evaluate(() => window.Strom.MergerUI.wizard.host.state()!.decisions.set('j_kvido', { type: 'reject' }));

    // Back on step 1, Swap: Modřínovi → Jilmovi, compared again.
    await mergeGoToStep(wizard, 1);
    await wizard.locator('.merge-s1-swap').click();
    await expect(from).toContainText('Modřínovi');
    await expect(from).toContainText('3 people');
    await expect(to).toContainText('Jilmovi');
    await expect(to).toContainText('2 people');
    await expect(wizard.locator('#merge-route')).toHaveText('Modřínovi → Jilmovi');
    await expect(wizard.locator('.merge-s1-swap')).toBeFocused();
    await expect(wizard.locator('.merge-s1-targets, .merge-s1-other')).toHaveCount(0);
    // Nothing decided the other way round is read here.
    expect(await decided()).toEqual([]);
    await expect(wizard.locator('#merge-next')).toHaveText('Compare 3 people with the tree Jilmovi');
    await mergeCompare(wizard);
    await expectMergeCount(wizard, 'joined', 1);
    await expectMergeCount(wizard, 'added', 2);
    await mergePair(wizard, 'Teofil');
    // Back to the first direction: the decision made there is there again.
    await mergeGoToStep(wizard, 1);
    await wizard.locator('.merge-s1-swap').click();
    await expect(wizard.locator('#merge-route')).toHaveText('Jilmovi → Modřínovi');
    await mergeCompare(wizard);
    expect(await decided()).toEqual(['j_kvido:reject']);
    await expectMergeCount(wizard, 'joined', 0);
    // Nothing written by comparing.
    expect(await peopleOf(page, 'Jilmovi')).toEqual(['Amos', 'Kvido']);
    expect(await peopleOf(page, 'Modřínovi')).toEqual(['Florentýna', 'Kvido', 'Teofil']);
});

test('Save as JSON downloads the converted file and writes nothing to the trees', async ({ page }) => {
    await openModrinovi(page);
    const before = await treeNames(page);
    const wizard = await readGed(page, 'e2e/fixtures/rodokmen-jilmovi.ged');

    await mergeSetMode(wizard, 'json');
    await expect(wizard.locator('.merge-s1-desc')).toHaveText('Downloads the converted data as a .json file. Nothing is written to any tree.');
    await expect(wizard.locator('.merge-s1-target')).toHaveCount(0);
    await expect(wizard.locator('#merge-next')).toHaveText('Download JSON');
    const downloading = page.waitForEvent('download');
    await wizard.locator('#merge-next').click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/\.json$/);
    const data = JSON.parse(await (await import('node:fs/promises')).readFile(await download.path(), 'utf-8'));
    const names = Object.values(data.persons as Record<string, { firstName: string; isPlaceholder?: boolean }>)
        .filter(p => !p.isPlaceholder).map(p => p.firstName).sort();
    expect(names).toEqual(['Amos', 'Elvíra', 'Kasián', 'Kvido']);
    await expect(wizard).toBeHidden();

    expect(await treeNames(page)).toEqual(before);
    expect(await peopleOf(page, 'Modřínovi')).toEqual(['Florentýna', 'Kvido', 'Teofil']);
    expect(await page.evaluate(() => window.Strom.MergerUI.hasPendingMerges())).toBe(false);
});

test('a file with nobody in it: the step says so and offers only Close', async ({ page }) => {
    await openModrinovi(page);
    const before = await treeNames(page);
    const wizard = await readGed(page, gedFile('prazdny.ged', []));

    await expect(wizard.locator('.merge-s1-empty')).toHaveText('The file contains no people. Nothing is written.');
    await expect(wizard.locator('.merge-s1-ways, .merge-s1-route')).toHaveCount(0);
    await expect(wizard.locator('.merge-s1-target')).toHaveCount(0);
    await expect(wizard.locator('#merge-next')).toHaveText('Close');
    await expect(wizard.locator('#merge-next')).toBeEnabled();
    await expect(wizard.locator('#merge-cancel')).toBeHidden();
    await expect(wizard.locator('#merge-back')).toBeHidden();
    await expect(wizard.locator('#merge-save-later')).toBeHidden();
    await wizard.locator('#merge-next').click();
    await expect(wizard).toBeHidden();
    expect(await treeNames(page)).toEqual(before);
    expect(await page.evaluate(() => window.Strom.MergerUI.hasPendingMerges())).toBe(false);
});

test('"The tree will not take over": the line, Show all lists every kind, Save list… downloads a .txt', async ({ page }) => {
    await openModrinovi(page);
    const wizard = await readGed(page, KVIDO_FILE);

    const line = wizard.locator('.merge-not-taken-line');
    await expect(line).toContainText('The tree will not take over: FOOX (2×, e.g. “Kvido Modřín: Pila v Mechové”)');
    await expect(line).toContainText('QUUX (1×');

    await wizard.locator('[data-s1="not-taken-all"]').click();
    const dialog = page.locator('#merge-not-taken-modal');
    await expect(dialog).toBeVisible();
    const items = dialog.locator('#merge-not-taken-list li');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText('FOOX');
    await expect(items.nth(0)).toContainText('2×');
    await expect(items.nth(0)).toContainText('Kvido Modřín: Pila v Mechové');
    await expect(items.nth(1)).toContainText('QUUX');
    await expect(items.nth(1)).toContainText('kovář v Křemenné');

    const downloading = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Save list…' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('kvido-modrin-not-taken.txt');
    const text = await (await import('node:fs/promises')).readFile(await download.path(), 'utf-8');
    expect(text.split('\n')[0]).toBe('Not taken over: kvido-modrin.ged');
    // Hostivít of the file may be living: the saved list holds the kinds and their numbers, no value (the window shows it).
    expect(text).toContain('FOOX (2×)');
    expect(text).toContain('QUUX (1×)');
    expect(text).not.toMatch(/Kvido Modřín|Pila|kovář/);

    // Escape closes only the list; the guide stays on step 1, the focus back on Show all.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(wizard).toBeVisible();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '1');
    await expect(wizard.locator('[data-s1="not-taken-all"]')).toBeFocused();
});

test('what happens to people already there: the recommended choice in a sentence, the others behind More options said on a person of the tree; the chosen one stays', async ({ page }) => {
    await openModrinovi(page);
    const wizard = await readGed(page, KVIDO_FILE);

    const scope = (s: string) => wizard.locator(`.merge-s1-scope[data-scope="${s}"]`);
    const more = wizard.locator('.merge-s1-more');
    await expect(wizard.locator('.merge-s1-scope')).toHaveCount(0);
    await expect(wizard.locator('#merge-s1-said')).toHaveText('People missing from the tree Modřínovi are added and linked to their relatives. Details of people already there are not overwritten unless that is chosen explicitly.');
    await expect(wizard.locator('.merge-s1-example')).toHaveText('E.g. Kvido Modřín stays as is; Hostivít Modřín is added.');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.click();
    await expect(more).toHaveText('Fewer options');
    await expect(wizard.locator('.merge-s1-scope')).toHaveCount(4);
    await expect(scope('a').locator('input')).toBeChecked();
    await expect(scope('a').locator('.merge-s1-scope-title')).toHaveText('Only missing people (recommended)');
    await expect(scope('a').locator('.merge-s1-scope-desc')).toHaveClass(/is-example/);
    await expect(scope('b').locator('.merge-s1-scope-desc')).toContainText('Kvido Modřín gets Died 1990');
    await expect(scope('d').locator('.merge-s1-scope-desc')).toHaveText('Kvido Modřín is enriched as set in What applies; Hostivít Modřín is not added.');
    // The radio beside the option's words, not above them.
    const radio = (await scope('a').locator('input').boundingBox())!;
    const words = (await scope('a').locator('.merge-s1-scope-text').boundingBox())!;
    expect(words.x).toBeGreaterThan(radio.x + radio.width);

    await scope('b').click();
    await expect(scope('b').locator('input')).toBeChecked();
    await mergeCompare(wizard);
    await mergeGoToStep(wizard, 1);
    await expect(scope('b').locator('input')).toBeChecked();
});

test.describe('on a phone (390 px)', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('the options wait behind More options; everything fits the screen', async ({ page }) => {
        await openModrinovi(page);
        const wizard = await readGed(page, KVIDO_FILE);

        const scope = (s: string) => wizard.locator(`.merge-s1-scope[data-scope="${s}"]`);
        const more = wizard.locator('.merge-s1-more');
        await expect(wizard.locator('.merge-s1-scope')).toHaveCount(0);
        await expect(more).toHaveAttribute('aria-expanded', 'false');
        await more.click();
        await expect(more).toHaveAttribute('aria-expanded', 'true');

        const all = [...['a', 'b', 'c', 'd'].map(scope), wizard.locator('.merge-s1-sumline'), wizard.locator('.merge-s1-route'), more,
            ...await wizard.locator('.merge-s1-ways [data-mode]').all(), wizard.locator('#merge-next')];
        for (const el of all) {
            await el.scrollIntoViewIfNeeded();
            await expect(el).toBeInViewport();
            // Whole across the screen (no sideways overflow); top and bottom are the scroll's.
            const box = (await el.boundingBox())!;
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(390);
        }
        // A scope behind More options chosen stays shown.
        await scope('d').click();
        await expect(scope('d').locator('input')).toBeChecked();
        await expect(scope('d')).toBeVisible();
        await expect(scope('c')).toBeVisible();
    });
});

/** The option of Change structure… opened from the row of `name` in Manage trees. */
async function structureOf(page: Page, name: string, option: string): Promise<Locator> {
    await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
    const row = page.locator('#tree-manager-modal .tree-manager-item:not(.pending-merge)', {
        has: page.locator('.tree-manager-item-name', { hasText: new RegExp(`^${name}$`) }),
    });
    // A phone has it in the row's ⋯ menu.
    const actions = row.locator('.tree-manager-item-actions');
    if (!await actions.locator('.tree-row-action[data-action="structure"]').isVisible()) await actions.locator('.tree-row-menu-btn').click();
    const dialog = await openStructureDialog(page, actions);
    await dialog.locator(`.menu-option[data-action="${option}"]`).click();
    return dialog;
}

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test(`from Manage trees (${size.width}): before comparing it is seen which tree changes and which stays, one press turns it round (K1.4)`, async ({ page }) => {
        await openModrinovi(page);
        await seedTrees(page, [{ name: 'Jilmovi', data: JILMOVI }]);
        await page.setViewportSize(size);
        const dialog = await structureOf(page, 'Modřínovi', 'from');
        const said = dialog.locator('.structure-direction');
        await expect(dialog.locator('.is-from')).toHaveText('Jilmovi2 people · stays unchanged');
        await expect(dialog.locator('.is-to')).toHaveText('Modřínovi3 people · people are added here');
        await expect(said).toHaveText('People from the tree Jilmovi will be added to the tree Modřínovi. The tree Jilmovi stays unchanged.');
        const go = dialog.locator('[data-action="continue"]');
        await expect(go).toHaveText('Compare 2 people');

        // One press: the other way round, said by the picture, the sentence and the button.
        await dialog.locator('.merge-s1-swap').click();
        await expect(dialog.locator('.is-from')).toHaveText('Modřínovi3 people · stays unchanged');
        await expect(dialog.locator('.is-to')).toHaveText('Jilmovi2 people · people are added here');
        await expect(said).toHaveText('People from the tree Modřínovi will be added to the tree Jilmovi. The tree Modřínovi stays unchanged.');
        await expect(go).toHaveText('Compare 3 people');
        await expect(dialog.locator('.merge-s1-swap')).toBeFocused();
        await dialog.locator('.merge-s1-swap').click();
        await expect(go).toHaveText('Compare 2 people');
        expect(await dialog.locator('.modal-content').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

        // Compared at once, in the direction shown; step 1 is there to go back to, with the same route.
        await go.click();
        const wizard = page.locator('#merge-modal');
        await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '2');
        await expect(wizard.locator('#merge-route')).toHaveText('Jilmovi → Modřínovi');
        await mergeGoToStep(wizard, 1);
        await expect(wizard.locator('.merge-s1-route .is-from')).toHaveText('Jilmovi2 people · stays unchanged');
        await expect(wizard.locator('.merge-s1-route .is-to')).toHaveText('Modřínovi3 people · people are added here');
        expect(await peopleOf(page, 'Modřínovi')).toEqual(['Florentýna', 'Kvido', 'Teofil']);
        expect(await peopleOf(page, 'Jilmovi')).toEqual(['Amos', 'Kvido']);
    });
}

test('a locked tree is no target: Swap direction stays off and says why', async ({ page }) => {
    await openModrinovi(page);
    await seedTrees(page, [{ name: 'Archiv Křemenná', data: JILMOVI, locked: true }]);
    const dialog = await structureOf(page, 'Modřínovi', 'from');
    const swap = dialog.locator('.merge-s1-swap');
    await expect(swap).toHaveAttribute('aria-disabled', 'true');
    await expect(swap).toHaveAttribute('title', /The tree Archiv Křemenná is locked/);
    await swap.click({ force: true });
    await expect(dialog.locator('.is-to b')).toHaveText('Modřínovi');
});
