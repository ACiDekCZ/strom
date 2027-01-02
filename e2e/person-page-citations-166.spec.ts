import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'fs';
import { openApp, card } from './helpers.js';

/**
 * The person page's sources (spec 166 B-N5): a fact's main citation ★ and the
 * reliability as the person's sources show them; "Mark as main" in the
 * window marks a citation (its toast, one undo step, the ★ moves); view mode
 * keeps ★ and the reliability without the button; the saved file shows them
 * without any button. Invented family (Hvozdomil Ostruznik of Ostruzna).
 */

async function seed(page: Page): Promise<void> {
    const P = (id: string, firstName: string, lastName: string, gender: string, extra: Record<string, unknown> = {}) =>
        ({ id, firstName, lastName, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra });
    const persons = {
        h: P('h', 'Hvozdomil', 'Ostruznik', 'male', {
            birthDate: '1850', deathDate: '1920', partnerships: ['u1'], birthSourceIds: ['reg', 'idx'], deathSourceIds: ['reg'],
            citationMain: { birthSourceIds: 'reg' },
        }),
        j: P('j', 'Jerabinka', 'Ostruznikova', 'female', { birthDate: '1855', deathDate: '1930', partnerships: ['u1'] }),
    };
    const partnerships = { u1: { id: 'u1', person1Id: 'h', person2Id: 'j', childIds: [], status: 'married', startDate: '1878' } };
    const sources = {
        reg: { id: 'reg', title: 'Parish register Ostruzna', quality: 3 },
        idx: { id: 'idx', title: 'Index of births', quality: 2 },
    };
    await page.evaluate(async ({ persons, partnerships, sources }) => {
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships, sources } as never, 'Ostruznik');
        await window.Strom.TreeRenderer.setFocus('h' as never);
    }, { persons, partnerships, sources });
    await expect(card(page, 'Hvozdomil')).toBeVisible();
}

const win = (page: Page) => page.locator('#person-page-modal');
const pill = (page: Page) => page.locator('body > .undo-toast.show');

async function openSources(page: Page): Promise<void> {
    await card(page, 'Hvozdomil').click();
    await page.locator('.context-menu .context-menu-header--page').click();
    const w = win(page);
    await expect(w).toBeVisible();
    await w.locator('[data-pp-toggle="sources"]').click();
}

test.describe('person page: main citation and reliability (spec 166 B-N5)', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('★ and the reliability; Mark as main moves the ★, its toast, Undo', async ({ page }) => {
        await openApp(page);
        await seed(page);
        await openSources(page);
        const w = win(page);
        const reg = w.locator('#pp-src-reg');
        const idx = w.locator('#pp-src-idx');
        await expect(reg.locator('.pp-src-sup .pp-src-main')).toHaveAttribute('aria-label', 'main citation');
        await expect(reg.locator('.pp-src-q')).toHaveText('Original');
        await expect(idx.locator('.pp-src-q')).toHaveText('Copy / index');
        await expect(idx.locator('.pp-src-main')).toHaveCount(0);

        await w.locator('[data-pp-toggle="s:idx"]').click();
        const mark = idx.locator('[data-pp-action="cite-main"]');
        await expect(mark).toHaveCount(1);
        await expect(mark).toHaveText('☆︎ Mark as main');
        await mark.click();
        await expect(pill(page).locator('.undo-toast-msg')).toHaveText('Main citation for the birth: Index of births');
        // The page drawn again: the ★ at the index, the register without it; the focus on the index's card.
        await expect(idx.locator('.pp-src-sup .pp-src-main')).toHaveCount(1);
        await expect(reg.locator('.pp-src-main')).toHaveCount(0);
        await expect(w.locator('[data-pp-toggle="s:idx"]')).toBeFocused();
        await expect(w.locator('#pp-src-reg-body [data-pp-action="cite-main"]')).toHaveCount(1);
        expect(await page.evaluate(() => window.Strom.DataManager.getPerson('h' as never)?.citationMain)).toEqual({ birthSourceIds: 'idx' });

        await pill(page).locator('.undo-toast-btn').click();
        await expect(reg.locator('.pp-src-sup .pp-src-main')).toHaveCount(1);
        await expect(idx.locator('.pp-src-main')).toHaveCount(0);
        expect(await page.evaluate(() => window.Strom.DataManager.canUndo())).toBe(false);
    });

    test('the page drawn late and once more: the focus stays on the card marked', async ({ page }) => {
        await openApp(page);
        await seed(page);
        await openSources(page);
        const w = win(page), toggle = w.locator('[data-pp-toggle="s:idx"]');
        await toggle.click();
        // A large tree: the page is drawn well after the change is stored.
        await page.evaluate(() => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const ui = window.Strom.UI as any, own = ui.renderPersonPage;
            ui.renderPersonPage = function () { ui.renderPersonPage = own; setTimeout(() => own.call(ui), 300); };
        });
        await w.locator('#pp-src-idx [data-pp-action="cite-main"]').click();
        await expect(w.locator('#pp-src-idx .pp-src-sup .pp-src-main')).toHaveCount(1);
        await expect(toggle).toBeFocused();
        await page.evaluate(() => (window.Strom.UI as unknown as { renderPersonPage(): void }).renderPersonPage());
        await expect(toggle).toBeFocused();
    });

    test('view mode: ★ and the reliability stay, no Mark as main; the saved file has no button', async ({ page }) => {
        await openApp(page);
        await seed(page);
        await openSources(page);
        const w = win(page);
        await w.locator('[data-pp-toggle="s:idx"]').click();
        await expect(w.locator('[data-pp-action="cite-main"]')).toHaveCount(1);
        // View mode turned on with the page open: drawn again without the button.
        await page.evaluate(async () => { await window.Strom.UI.setBrowse(true); });
        await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
        await expect(w.locator('#pp-src-reg .pp-src-main')).toHaveCount(1);
        await expect(w.locator('#pp-src-idx .pp-src-q')).toHaveText('Copy / index');
        await expect(w.locator('[data-pp-action="cite-main"]')).toHaveCount(0);
        await expect(w.locator('#pp-src-idx-body [data-pp-action="source"]')).toBeVisible();

        await page.evaluate(async () => { await window.Strom.UI.setBrowse(false); });
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        expect(html).toContain('<span class="pp-src-main" role="img" aria-label="main citation">★︎</span>');
        expect(html).toContain('<span class="pp-src-q">Copy / index</span>');
        expect(html).not.toContain('data-pp-action="cite-main"');
    });
});
