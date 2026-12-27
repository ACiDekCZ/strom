import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, mergeCompare, mergeCurrentStep, mergeDecButton, mergeOpenList, mergeRow, mergeSetScope, mergeToStep5, mergeWrite, expectMergeCount, reloadApp, mergeDetail } from './helpers.js';
import type { StromData } from '../src/types';

/**
 * The same name and dates with another sex (spec 204 §5, K2.2): the pair is
 * offered, never joined by itself; Yes asks which sex applies and that
 * answer is written in every scope and taken back with the merge. A merge
 * saved by 3.42.0-beta.9 knows no such pair: it opens on step 2 and is
 * finished from there (K3). The family Modřín and the place Křemenná are
 * invented.
 */

type P = StromData['persons'][string];
type Sex = 'male' | 'female';

const one = (id: string, firstName: string, gender: Sex, extra: Partial<P>): P =>
    ({ id, firstName, lastName: firstName === 'Kvido' ? 'Modřín' : 'Modřínová', gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra }) as unknown as P;

/** Kvido 1921 in both; Valentina of the same dates, a man in the tree by a slip. */
const data = (p: string, valentina: Sex): StromData => ({
    version: 26,
    persons: {
        [`${p}_kvido`]: one(`${p}_kvido`, 'Kvido', 'male', { birthDate: '1921', birthPlace: 'Křemenná' } as Partial<P>),
        [`${p}_val`]: one(`${p}_val`, 'Valentina', valentina, { birthDate: '1888-05-03', deathDate: '1951', birthPlace: 'Křemenná' } as Partial<P>),
    },
    partnerships: {},
}) as unknown as StromData;

async function openGuide(page: Page): Promise<Locator> {
    await openApp(page);
    await page.evaluate(async ({ tree, file }) => {
        await window.Strom.DataManager.importAsNewTree(tree, 'Modřínovi');
        window.Strom.MergerUI.startMerge(file, 'modrinovi-2.json');
    }, { tree: data('m', 'male'), file: data('i', 'female') });
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    return wizard;
}

/** The people of the tree Modřínovi as "name sex". */
const people = (page: Page): Promise<string[]> => page.evaluate(async () => {
    const TM = window.Strom.TreeManager;
    const t = TM.getTrees().find((x: { name: string }) => x.name === 'Modřínovi')!;
    return Object.values((await TM.getTreeData(t.id)).persons).map(p => `${(p as P).firstName} ${(p as P).gender}`).sort();
});

const answers = (wizard: Locator): Locator => wizard.locator('#merge-answer .merge-dec');

for (const scope of ['a', 'b', 'c', 'd'] as const) {
    test(`scope ${scope}: the pair of another sex asks which applies, the import's is written and taken back`, async ({ page }) => {
        const wizard = await openGuide(page);
        await mergeSetScope(page, scope);
        await mergeCompare(wizard);
        await expectMergeCount(wizard, 'joined', 1);
        await expectMergeCount(wizard, 'pending', 1);
        await expect(wizard.locator('#merge-pair .merge-sex-differs')).toContainText('The sex differs: male in the tree Modřínovi, female in the file');

        // Yes decides nothing yet: the second question, Esc takes it back.
        await page.keyboard.press('s');
        await expect(answers(wizard)).toHaveText([/^male.*tree Modřínovi/, /^female/]);
        await expect(wizard.locator('#merge-pair .merge-sex-wait')).toBeVisible();
        await expectMergeCount(wizard, 'pending', 1);
        await page.keyboard.press('Escape');
        await expect(answers(wizard)).toHaveText([/^Yes/, /^No/]);
        await page.keyboard.press('s');
        await page.keyboard.press('2');
        await expect(wizard.locator('#merge-pair .merge-decided')).toContainText('sex female');
        await expectMergeCount(wizard, 'pending', 0);
        await expectMergeCount(wizard, 'joined', 2);

        // The summary counts the person as changed, then the write and the undo.
        await mergeToStep5(wizard);
        await expect(wizard.locator('.merge-sum-item[data-sum-key="changes"]')).toContainText('1 person');
        await mergeDetail(wizard);
        await expect(wizard.locator('#merge-step-body')).toContainText('2 people, 1 detail changes');
        await mergeWrite(wizard, 'tree');
        await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '6');
        expect(await people(page)).toEqual(['Kvido male', 'Valentina female']);
        await wizard.locator('.merge-s6-act', { hasText: 'Undo the merge…' }).click();
        await page.locator('#merge-undo-modal [data-act="undo"]').click();
        await expect.poll(() => people(page)).toEqual(['Kvido male', 'Valentina male']);
    });
}

test('the tree\'s sex kept, then changed to the import\'s; No adds the person as new', async ({ page }) => {
    const wizard = await openGuide(page);
    await mergeCompare(wizard);
    const decided = wizard.locator('#merge-pair .merge-decided');
    await mergeDecButton(wizard, 'same').click();
    await answers(wizard).filter({ hasText: /^male/ }).click();
    await expect(decided).toContainText('sex male (tree Modřínovi)');
    await wizard.locator('.merge-change').click();
    await mergeDecButton(wizard, 'same').click();
    await answers(wizard).filter({ hasText: /^female/ }).click();
    await expect(decided).toContainText('sex female');
    await wizard.locator('.merge-change').click();
    await mergeDecButton(wizard, 'new').click();
    await expectMergeCount(wizard, 'added', 1);
    await mergeWrite(wizard, 'tree');
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '6');
    expect(await people(page)).toEqual(['Kvido male', 'Valentina female', 'Valentina male']);
});

test('a merge saved by 3.42.0-beta.9 on step 2, with no pair of another sex, opens there and is finished', async ({ page }) => {
    const wizard = await openGuide(page);
    await mergeCompare(wizard);
    const pending = (): Promise<boolean> => page.evaluate(async () => (await window.Strom.MergerUI.getPendingMergeInfo()).current !== null);
    await wizard.locator('.merge-pair-foot .merge-show-all').click();
    await mergeRow(wizard, 'Kvido').click();
    await wizard.locator('.merge-change').click();
    await mergeDecButton(wizard, 'same').click();
    await expect.poll(pending, { timeout: 10_000 }).toBe(true);
    await reloadApp(page);
    // As beta.9 left it: Valentina without a pair, no `path` of the guide.
    await page.evaluate(() => new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('strom-db');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const db = open.result;
            const store = db.transaction('merge', 'readwrite').objectStore('merge');
            const get = store.get('current');
            get.onerror = () => reject(get.error);
            get.onsuccess = () => {
                const rec = get.result;
                rec.state.matches = rec.state.matches.filter((m: { incomingId: string }) => m.incomingId !== 'i_val');
                rec.state.unmatchedIncoming = ['i_val'];
                rec.state.unmatchedExisting = ['m_val'];
                delete rec.state.wizard.path;
                const put = store.put(rec, store.keyPath ? undefined : 'current');
                put.onerror = () => reject(put.error);
                put.onsuccess = () => { db.close(); resolve(); };
            };
        };
    }));
    await reloadApp(page);
    await expect(page.locator('#pending-merge-modal')).toHaveClass(/active/);
    await page.locator('#pending-merge-modal .btn-resume').click();
    await expect(wizard).toBeVisible();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '2');
    await mergeOpenList(wizard);
    await expect(mergeRow(wizard, 'Kvido')).toHaveAttribute('data-fate', 'joined');
    await expect(mergeRow(wizard, 'Valentina')).toBeVisible();
    // Whatever stands there can be answered and the merge written.
    const waits = (await mergeRow(wizard, 'Valentina').getAttribute('data-fate')) === 'pending';
    if (waits) {
        await wizard.locator('.merge-back-pairs').click();
        await mergeDecButton(wizard, 'new').click();
    }
    await mergeWrite(wizard, 'tree');
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '6');
    expect(await people(page)).toEqual(['Kvido male', 'Valentina female', 'Valentina male']);
});
