import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, mergeCompare, mergePair } from './helpers.js';
import { brslenoviTree, brslenoviFile } from './merge-pair-fixture.js';

/**
 * Step 2 of the import guide on a wider window (spec 134, dotaz 10, frames
 * 4f–4k; spec 204 §1): the way in one thin row, the guide's window larger,
 * the answers above the footer always in view, the records by three; the
 * window as high as its pair (spec 204 §5, §10). The fixture's family
 * Brslen and its places are invented (e2e/merge-pair-fixture.ts).
 */

const FILE = 'rodokmen-brslenovi.ged';

async function openStep2(page: Page, width: number, height: number): Promise<Locator> {
    await page.setViewportSize({ width, height });
    await openApp(page);
    await page.evaluate(async ({ tree, file, name }) => {
        const S = window.Strom;
        await S.DataManager.importAsNewTree(tree, name);
        S.MergerUI.startMerge(file, 'rodokmen-brslenovi.ged');
    }, { tree: brslenoviTree(), file: brslenoviFile(), name: 'Brslenovi' });
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await mergeCompare(wizard);
    await mergePair(wizard, /Hostivít/);
    return wizard;
}

test.describe('step 2 on a wider window', () => {
    test('1440×900: the pair without a scroll, its answers in view, the records by three', async ({ page }) => {
        const wizard = await openStep2(page, 1440, 900);
        // The way in one thin row, the task under it in two lines.
        expect((await wizard.locator('.merge-topbar').boundingBox())!.height).toBeLessThanOrEqual(44);
        expect((await wizard.locator('#merge-task').boundingBox())!.height).toBeLessThanOrEqual(56);
        for (const b of await wizard.locator('#merge-answer .merge-dec').all()) await expect(b).toBeInViewport({ ratio: 1 });
        await expect(wizard.locator('.merge-pair-move')).toHaveCount(2);

        // The table: the import's column named by the file, relatives on lines, three records and "2 more ▸".
        const pair = wizard.locator('.merge-pair-scroll .pair');
        await expect(pair.locator('.hd.c2')).toHaveText(`file ${FILE}`);
        await expect(pair.locator('.ln', { hasText: 'Kunigunda Brslenová (1873–1947)' })).toHaveCount(1);
        const more = pair.locator('.merge-records-more');
        await expect(more).toHaveText('2 more ▸');
        const [sh, ch] = await wizard.locator('#merge-step-body').evaluate(el => [el.scrollHeight, el.clientHeight]);
        expect(sh).toBeLessThanOrEqual(ch + 1);

        // "2 more ▸" shows all five records; Collapse folds them again.
        await more.click();
        await expect(pair.locator('.merge-records-more')).toHaveText('Collapse');
        await expect(pair.locator('.ln', { hasText: 'Pozemková kniha Dřínov' })).toHaveCount(1);
        await pair.locator('.merge-records-more').click();
        await expect(pair.locator('.merge-records-more')).toHaveText('2 more ▸');
    });

    test('1024×768: the way in one row, the answers in view, no overflow', async ({ page }) => {
        const wizard = await openStep2(page, 1024, 768);
        expect((await wizard.locator('.merge-topbar').boundingBox())!.height).toBeLessThanOrEqual(44);
        const over = await wizard.locator('.merge-topbar').evaluate(el => el.scrollWidth - el.clientWidth);
        expect(over).toBeLessThanOrEqual(1);
        for (const b of await wizard.locator('#merge-answer .merge-dec').all()) await expect(b).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
});
