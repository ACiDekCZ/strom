import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, importJsonAsNewTree, mergeCompare, mergeCurrentStep, mergeDecButton, mergeDecide, mergeDetail, mergeGroupsLoose, mergeOpenFromSummary, expectMergeCount, mergeSetMode, mergeToStep4, mergeToStep5, mergeWrite, reloadApp } from './helpers.js';

/**
 * The summary of a merge as sentences (spec 204 §8): each says one thing the
 * write does, opens on its people and leads to the step that changes it; the
 * detailed list stands behind one link and Esc goes back. A merge left open
 * keeps what every step decided, one saved by an older version too (§9), and
 * the guide's states and focus (§10): nobody recognised, one pair, a
 * read-only tree. The families Modřín, Jilm and Lhotecký are invented.
 */

type Fam = { id: string; husb?: string; wife?: string; kids: string[] };
type Indi = { id: string; name: string; sex: 'M' | 'F'; born?: string; place?: string };

function ged(indis: Indi[], fams: Fam[]): string {
    const lines = ['0 HEAD', '1 SOUR FICTIVE', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8'];
    for (const p of indis) {
        lines.push(`0 @${p.id}@ INDI`, `1 NAME ${p.name}`, `1 SEX ${p.sex}`);
        if (p.born || p.place) lines.push('1 BIRT');
        if (p.born) lines.push(`2 DATE ${p.born}`);
        if (p.place) lines.push(`2 PLAC ${p.place}`);
        for (const f of fams) {
            if (f.husb === p.id || f.wife === p.id) lines.push(`1 FAMS @${f.id}@`);
            if (f.kids.includes(p.id)) lines.push(`1 FAMC @${f.id}@`);
        }
    }
    for (const f of fams) {
        lines.push(`0 @${f.id}@ FAM`);
        if (f.husb) lines.push(`1 HUSB @${f.husb}@`);
        if (f.wife) lines.push(`1 WIFE @${f.wife}@`);
        for (const k of f.kids) lines.push(`1 CHIL @${k}@`);
    }
    return [...lines, '0 TRLR'].join('\n') + '\n';
}

/** The parents without dates (asked about), the son recognised, his new sister, and a family with no link to the tree. */
const FAMILY = ged([
    { id: 'I1', name: 'Kvido /Modřín/', sex: 'M', born: '1921', place: 'Křemenná' },
    { id: 'I2', name: 'Florentýna /Modřínová/', sex: 'F' },
    { id: 'I3', name: 'Teofil /Modřín/', sex: 'M' },
    { id: 'I4', name: 'Dobroslava /Modřínová/', sex: 'F', born: '1956', place: 'Mechová' },
    { id: 'J1', name: 'Amos /Jilm/', sex: 'M', born: '1925' },
    { id: 'J2', name: 'Kasián /Jilm/', sex: 'M', born: '1952' },
], [
    { id: 'F1', husb: 'I1', wife: 'I2', kids: ['I3', 'I4'] },
    { id: 'F2', husb: 'J1', kids: ['J2'] },
]);

const STRANGERS = ged([
    { id: 'I1', name: 'Matyáš /Lhotecký/', sex: 'M', born: '1801' },
    { id: 'I2', name: 'Rozálie /Lhotecká/', sex: 'F', born: '1805' },
], [{ id: 'F1', husb: 'I1', wife: 'I2', kids: [] }]);

async function guide(page: Page, file: string): Promise<Locator> {
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');
    await page.locator('#gedcom-input').setInputFiles({ name: 'rodokmen-jilmovi.ged', mimeType: 'text/plain', buffer: Buffer.from(file, 'utf-8') });
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    return wizard;
}

const sentence = (wizard: Locator, key: string): Locator => wizard.locator(`.merge-sum-item[data-sum-key="${key}"]`);
const pairTitle = (wizard: Locator): Locator => wizard.locator('.merge-pair-title');
const state = (wizard: Locator): Locator => wizard.locator('#merge-task .merge-task-state');

/** The plan as the guide holds it: what the write would do, item by item. */
const plan = (page: Page): Promise<string> => page.evaluate(() => JSON.stringify(window.Strom.MergerUI.wizard.currentPlan?.items));

test('the summary: each sentence opens on its people and leads to the step that changes it; the detailed list behind a link, Esc goes back', async ({ page }) => {
    const wizard = await guide(page, FAMILY);
    await mergeCompare(wizard);
    await mergeDecButton(wizard, 'same').click();
    await mergeDecButton(wizard, 'same').click();
    await mergeToStep5(wizard);

    await expect(wizard.locator('#merge-task .merge-step-title')).toBeFocused();
    await expect(state(wizard)).toHaveText('Each sentence opens into a list.');
    await expect(sentence(wizard, 'added')).toContainText('3 people will be added to the tree Modřínovi.');
    await expect(sentence(wizard, 'joined')).toContainText('3 people will be joined with people already there (1 automatically, 2 decided).');
    await expect(sentence(wizard, 'kept')).toContainText('The file rodokmen-jilmovi.ged will not change.');
    const n = await wizard.locator('.merge-sum-item').count();
    expect(n).toBeGreaterThanOrEqual(3);
    expect(n).toBeLessThanOrEqual(5);
    await expect(wizard.locator('.merge-s5-list')).toBeHidden();

    // Opened by the keys, on its people; closed again.
    const line = sentence(wizard, 'added').locator('.merge-sum-line');
    await line.focus();
    await page.keyboard.press('Enter');
    await expect(line).toHaveAttribute('aria-expanded', 'true');
    await expect(line).toBeFocused();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '5');
    await expect(sentence(wizard, 'added').locator('.merge-sum-row')).toHaveCount(3);
    await expect(sentence(wizard, 'added')).toContainText('Dobroslava Modřínová');
    await line.click();
    await expect(sentence(wizard, 'added').locator('.merge-sum-row')).toHaveCount(0);

    // Changed from the sentence: the step opens, the way on leads back and the sentence follows.
    await sentence(wizard, 'joined').locator('.merge-sum-change').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '2');
    await mergeDecide(wizard, 'Teofil', 'new');
    await mergeToStep5(wizard);
    await expect(sentence(wizard, 'added')).toContainText('4 people will be added');
    await expect(sentence(wizard, 'joined')).toContainText('2 people will be joined with people already there (1 automatically, 1 decided).');
    await sentence(wizard, 'added').locator('.merge-sum-change').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '3');
    await mergeToStep5(wizard);

    // The detailed list: what is unticked there changes the sentences; Esc goes back to them, not out.
    await mergeDetail(wizard);
    await expect(state(wizard)).toHaveText('Each group can be opened as a list.');
    await wizard.locator('.merge-s5-row', { hasText: 'Dobroslava' }).locator('input.merge-s5-cb').click();
    await page.keyboard.press('Escape');
    await expect(wizard.locator('.merge-sum')).toBeVisible();
    await expect(page.locator('#merge-close-confirm')).not.toHaveClass(/active/);
    await expect(sentence(wizard, 'added')).toContainText('3 people will be added');
    await expect(sentence(wizard, 'skipped')).toContainText('1 person will not be added.');

    await mergeWrite(wizard, 'tree');
    await expect(wizard.locator('#merge-task .merge-step-title')).toBeFocused();
    await expect(sentence(wizard, 'added')).toContainText('3 people were added to the tree Modřínovi.');
    await expect(wizard.locator('#merge-next')).toHaveText('Done');
});

test('a merge left open keeps what every step decided: closed and gone on with, reloaded, and saved by an older version (K3)', async ({ page }) => {
    const wizard = await guide(page, FAMILY);
    await mergeCompare(wizard);
    await mergeDecButton(wizard, 'same').click();
    await mergeDecButton(wizard, 'new').click();
    await wizard.locator('#merge-next').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '3');
    await mergeGroupsLoose(wizard);
    await mergeToStep5(wizard);
    await mergeOpenFromSummary(wizard, 4);
    await mergeToStep4(wizard);
    await mergeToStep5(wizard);
    await mergeDetail(wizard);
    await wizard.locator('.merge-s5-row', { hasText: 'Kasián' }).locator('input.merge-s5-cb').click();
    await expectMergeCount(wizard, 'skipped', 1);
    const before = await plan(page);

    // Closed by Esc (the list, then the question) and saved: Manage trees goes on where it was.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    const ask = page.locator('#merge-close-confirm');
    await expect(ask).toHaveClass(/active/);
    await expect(ask.locator('.merge-close-message')).toContainText('2 of 2 pairs');
    await ask.getByRole('button', { name: 'Save for later' }).click();
    await expect(wizard).toBeHidden();
    await expect(page.locator('.toast')).toHaveText('Saved for later. It can be continued in Manage trees, by the tree Modřínovi.');

    // Stored a moment after the toast.
    await expect.poll(() => page.evaluate(async () => (await window.Strom.MergerUI.getPendingMergeInfo()).saved.length)).toBe(1);

    // As beta.9 stored it: no count of the groups apart.
    const stripped = await page.evaluate(() => new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('strom-db');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction('merge', 'readwrite');
            const store = tx.objectStore('merge');
            let n = 0;
            const cur = store.openCursor();
            cur.onsuccess = () => {
                const c = cur.result;
                if (!c) return;
                // The merges saved for later are kept as one list.
                if (Array.isArray(c.value)) {
                    for (const v of c.value) if (v?.stats && 'pendingGroups' in v.stats) { delete v.stats.pendingGroups; n++; }
                    c.update(c.value);
                }
                c.continue();
            };
            tx.oncomplete = () => { db.close(); resolve(n); };
            tx.onerror = () => reject(tx.error);
        };
    }));
    expect(stripped).toBeGreaterThan(0);
    await reloadApp(page);
    await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
    await page.locator('#tree-manager-modal .tree-manager-item-pending .pending-merge-resume').click();
    await expect(wizard).toBeVisible();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '5');
    expect(await plan(page)).toBe(before);
    await expect(sentence(wizard, 'skipped')).toContainText('1 person will not be added.');
});

test('two pairs (§10): after an answer the focus is on the next one, after the last on the way on; the task counts what is left', async ({ page }) => {
    const wizard = await guide(page, FAMILY);
    await mergeCompare(wizard);
    await expect(state(wizard)).toHaveText('2 of 3 pairs left to decide. 1 person was recognised automatically.');
    await expect(wizard.locator('#merge-next')).toBeHidden();
    await page.keyboard.press('s');
    await expect(pairTitle(wizard)).toBeFocused();
    await expect(state(wizard)).toContainText('1 of 3 pairs left to decide.');
    // One left: no answer is chosen for it, Enter answers nothing.
    await page.keyboard.press('Enter');
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '2');
    await expect(wizard.locator('#merge-answer .merge-dec').first()).toBeVisible();
    await page.keyboard.press('n');
    await expect(wizard.locator('#merge-next')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '3');
    await expect(wizard.locator('#merge-task .merge-step-title')).toBeFocused();
});

test('nobody of the import is in the tree (§10): no step of pairs on the way, the task says all are added; the summary still leads to the pairs', async ({ page }) => {
    const wizard = await guide(page, STRANGERS);
    await wizard.locator('#merge-next').click();
    await expect(mergeCurrentStep(wizard)).not.toHaveAttribute('data-step', '1');
    await expect(wizard.locator('#merge-step-list .merge-step[data-step="2"]')).toHaveCount(0);
    await mergeToStep5(wizard);
    await expect(sentence(wizard, 'added')).toContainText('2 people will be added to the tree Modřínovi.');
    await expect(sentence(wizard, 'joined')).toHaveCount(0);
    await wizard.locator('.merge-sum-pairs').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '2');
});

test('a tree open read-only (§10): step 1 says why and nothing goes into it', async ({ page }) => {
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');
    await page.evaluate(() => { window.Strom.DataManager.isReadOnly = () => true; });
    await page.evaluate((text) => window.Strom.MergerUI.startMerge(JSON.parse(text), 'jilmovi.json'),
        JSON.stringify({ version: 26, persons: { a: { id: 'a', firstName: 'Amos', lastName: 'Jilm', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] } }, partnerships: {} }));
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    // The only tree cannot take it: a new tree is offered, the tree says why, the primary leads to a choice.
    await expect(wizard.locator('.merge-step1')).toHaveAttribute('data-way', 'new');
    await mergeSetMode(wizard, 'add');
    const tile = wizard.locator('.merge-s1-target', { hasText: 'Modřínovi' });
    await expect(tile).toHaveAttribute('data-block', 'readOnly');
    await expect(tile).toContainText('The tree is open read-only. The import can be a new tree.');
    await page.getByRole('dialog', { name: 'The tree Modřínovi cannot be written to now' }).getByRole('button', { name: 'OK' }).click();
    await expect(wizard.locator('#merge-next')).toHaveText('Choose another tree');
});
