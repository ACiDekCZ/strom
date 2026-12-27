import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, importJsonAsNewTree, mergeCompare, mergeCurrentStep, mergeDone, mergeGoToStep, reloadApp } from './helpers.js';

/**
 * The import guide has one way (spec 204 §1–§3): from the entry to the write
 * only the primary button and the answers to what waits are pressed, no tab
 * and no list of steps; every step says what it asks and how much is left.
 * A merge saved before the way (3.42.0-beta.9, no `path` in its state) opens
 * and can be finished from every step. The families Modřín (the tree) and
 * Jilm (the file) are invented.
 */

/**
 * Kvido is the tree's; Florentýna without a date is only offered; Amos and
 * Kasián are new beside Kvido; Radhost has no link to the tree (a group).
 */
const FILE = ['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
    '0 @I1@ INDI', '1 NAME Kvido /Modřín/', '1 SEX M', '1 BIRT', '2 DATE 1921', '2 PLAC Křemenná', '1 FAMS @F1@', '1 FAMC @F2@',
    '0 @I2@ INDI', '1 NAME Florentýna /Modřínová/', '1 SEX F', '1 FAMS @F1@',
    '0 @I3@ INDI', '1 NAME Amos /Modřín/', '1 SEX M', '1 BIRT', '2 DATE 1890', '1 FAMS @F2@',
    '0 @I4@ INDI', '1 NAME Kasián /Modřín/', '1 SEX M', '1 BIRT', '2 DATE 1925', '1 FAMC @F2@',
    '0 @I5@ INDI', '1 NAME Radhost /Jilm/', '1 SEX M', '1 BIRT', '2 DATE 1860',
    '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@', '0 @F2@ FAM', '1 HUSB @I3@', '1 CHIL @I1@', '1 CHIL @I4@', '0 TRLR'].join('\n');

async function openGuide(page: Page): Promise<Locator> {
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');
    await page.locator('#gedcom-input').setInputFiles({ name: 'rodokmen-jilmovi.ged', mimeType: 'text/plain', buffer: Buffer.from(FILE, 'utf-8') });
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    return wizard;
}

/** The people of the tree Modřínovi, by first name (a missing second parent, "?", aside). */
const people = (page: Page): Promise<string[]> => page.evaluate(async () => {
    const TM = window.Strom.TreeManager;
    const t = TM.getTrees().find((x: { name: string }) => x.name === 'Modřínovi')!;
    return Object.values((await TM.getTreeData(t.id)).persons).map(p => (p as { firstName: string }).firstName).filter(n => n !== '?').sort();
});

/** The screen as it stands: a change of it means the last press was taken. */
const screen = (wizard: Locator): Promise<string> => wizard.evaluate(el => [
    (el.querySelector('#merge-progress') as HTMLElement).dataset.step,
    el.querySelector('#merge-task')?.textContent, el.querySelector('#merge-next')?.textContent,
    (el.querySelector('#merge-answer') as HTMLElement).hidden, el.querySelector('#merge-pair .merge-pair-title')?.textContent,
    el.querySelector('#merge-s3-tab-groups')?.getAttribute('aria-selected'),
    el.querySelectorAll('#merge-s3-groups .merge-s3-gresult').length,
].join('|'));

/**
 * To the write by the primary button and the answers alone. Returns the steps
 * gone through; in each the task and its state are said.
 */
async function walk(wizard: Locator): Promise<number[]> {
    const seen: number[] = [];
    for (let i = 0; i < 25; i++) {
        await expect(wizard.locator('#merge-next .busy-spin')).toHaveCount(0);
        const step = Number(await mergeCurrentStep(wizard).getAttribute('data-step'));
        if (seen.at(-1) !== step) {
            seen.push(step);
            await expect(wizard.locator('#merge-task .merge-step-title')).toHaveText(/\S/);
            await expect(wizard.locator('#merge-task .merge-task-state')).toHaveText(/\S/);
        }
        if (step === 6) return seen;
        const was = await screen(wizard);
        const answer = wizard.locator('#merge-answer .merge-dec[data-dec="same"]');
        const group = wizard.locator('#merge-s3-groups:visible [data-decide="skip"]:visible').first();
        const primary = wizard.locator('#merge-next');
        if (await answer.isVisible()) await answer.click();
        else if (/^Next to decide/.test(await primary.innerText()) && await group.isVisible()) await group.click();
        else await primary.click();
        await expect.poll(() => screen(wizard), { message: `nothing followed in step ${step}` }).not.toBe(was);
    }
    throw new Error(`The write was not reached: ${seen.join(' → ')}`);
}

/** Florentýna joined, Radhost left out: the same whichever way the guide was opened. */
const WRITTEN = ['Amos', 'Florentýna', 'Kasián', 'Kvido', 'Teofil'];

test('from the entry to the write by the primary button and the answers alone', async ({ page }) => {
    const wizard = await openGuide(page);
    expect(await walk(wizard)).toEqual([1, 2, 3, 5, 6]);
    expect(await people(page)).toEqual(WRITTEN);
    await mergeDone(wizard);
});

test('what waits is said with how much of it is left, the primary leads to the first undecided', async ({ page }) => {
    const wizard = await openGuide(page);
    await mergeCompare(wizard);
    const state = wizard.locator('#merge-task .merge-task-state');
    await expect(state).toHaveText('1 of 2 pairs left to decide. 1 person was recognised automatically.');
    await expect(wizard.locator('#merge-answer .merge-dec')).toHaveText([/^Yes/, /^No/]);
    // Another pair looked at: the primary button is back and leads to the one that waits.
    await wizard.locator('.merge-tab[data-group="same"]').click();
    await wizard.locator('#merge-match-list .merge-item').filter({ hasText: 'Kvido' }).click();
    await expect(wizard.locator('#merge-next')).toHaveText('Next to decide (1)');
    await wizard.locator('#merge-next').click();
    await expect(wizard.locator('#merge-pair .pair')).toContainText('Florentýna');
    await expect(wizard.locator('#merge-answer')).toBeVisible();
    await wizard.locator('#merge-answer .merge-dec[data-dec="same"]').click();
    await expect(state).toHaveText(/^All decided\./);
    await wizard.locator('#merge-next').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '3');
    await expect(state).toHaveText('1 group with no link to the tree left to decide.');
});

/** The merge left open as 3.42.0-beta.9 saved it standing on `step`: no `path`, the groups not asked about before step 3. */
async function asBeta9(page: Page, step: number): Promise<void> {
    await page.evaluate((at) => new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('strom-db');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const db = open.result;
            const store = db.transaction('merge', 'readwrite').objectStore('merge');
            const get = store.get('current');
            get.onsuccess = () => {
                const rec = get.result;
                const w = rec.state.wizard;
                delete w.path;
                delete w.choices.pickPeople;
                if (at < 3) delete w.choices.groups;
                w.step = at;
                w.reached = Math.max(at, 2);
                const put = store.put(rec, store.keyPath ? undefined : 'current');
                put.onsuccess = () => { db.close(); resolve(); };
                put.onerror = () => reject(put.error);
            };
        };
    }), step);
}

/** The step of the merge left open as the browser stores it, with how many pairs are decided. */
const savedState = (page: Page): Promise<string> => page.evaluate(() => new Promise<string>(resolve => {
    const open = indexedDB.open('strom-db');
    open.onsuccess = () => {
        const db = open.result;
        const get = db.transaction('merge').objectStore('merge').get('current');
        get.onsuccess = () => {
            const w = get.result?.state?.wizard;
            resolve(`${w?.step} ${Object.values(w?.choices?.groups ?? {}).length}`);
            db.close();
        };
    };
}));

for (const step of [1, 2, 3, 4, 5]) {
    test(`a merge saved by 3.42.0-beta.9 on step ${step} opens there and is finished by the primary button`, async ({ page }) => {
        const wizard = await openGuide(page);
        await mergeCompare(wizard);
        if (step >= 3) {
            await wizard.locator('#merge-answer .merge-dec[data-dec="same"]').click();
            await wizard.locator('#merge-next').click();
            await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '3');
        }
        if (step >= 4) {
            await wizard.locator('#merge-next').click();
            await wizard.locator('#merge-s3-groups [data-decide="skip"]').first().click();
            await wizard.locator('#merge-next').click();
            await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '5');
        }
        if (step === 1) await mergeGoToStep(wizard, 1);
        const here = step === 4 ? 5 : step;
        await expect.poll(() => savedState(page), { timeout: 10_000 }).toBe(`${here} ${step >= 4 ? 1 : 0}`);
        await reloadApp(page);
        await asBeta9(page, step);
        await reloadApp(page);
        const pending = page.locator('#pending-merge-modal');
        await expect(pending).toHaveClass(/active/);
        await pending.locator('.btn-resume').click();
        await expect(wizard).toBeVisible();
        await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', String(step));
        const seen = await walk(wizard);
        expect(seen[0]).toBe(step);
        expect(seen.at(-1)).toBe(6);
        expect(await people(page)).toEqual(WRITTEN);
    });
}
