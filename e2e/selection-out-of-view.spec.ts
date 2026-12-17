/**
 * A selection partly out of view (spec 189 K1.13 §1.1-§1.3): the pill
 * counts who of the window's selection the view draws ("3 of 11 in the tree")
 * and offers the others ("8 not shown ›"); the link lays the tree out from
 * everyone of it with the people who connect them (faint, named so) as one
 * step of the history ("↩ Back" brings the pill back), the Descendants switch
 * to the Family view first; a phone shows the short "+8 ›".
 * Invented names only (src/__tests__/helpers/selection-reach-tree.ts).
 */

import { test, expect, Page, Locator } from '@playwright/test';
import { openApp } from './helpers.js';
import { SOLDIERS, SOLDIERS_CONNECTORS, selectionReachTree } from '../src/__tests__/helpers/selection-reach-tree';

const LIST = 'Soldiers of the First World War';

async function setup(page: Page): Promise<void> {
    await openApp(page);
    await page.evaluate(async (data) => {
        const S = window.Strom;
        await S.DataManager.importAsNewTree(data, 'Tylšar');
        S.UI.updateTreeSwitcher?.();
        S.TreeRenderer.setFocus('tobias' as never);
        S.TreeRenderer.setFocusDepth(4, 2);
        await S.TreeRenderer.renderAsync();
    }, selectionReachTree());
    await page.evaluate(([n, p]) => {
        window.Strom.DataManager.createPersonList({ name: n, dynamic: false, personIds: p as never[], sort: 'manual' });
    }, [LIST, SOLDIERS] as const);
}

const pill = (page: Page): Locator => page.locator('#evidence-pill');
const count = (page: Page): Locator => pill(page).locator('.evidence-pill-pick-n');
const out = (page: Page): Locator => pill(page).locator('.evidence-pill-out');
const hide = (page: Page): Locator => pill(page).locator('.evidence-pill-hide');
const cards = (page: Page, cls: string): Locator => page.locator(`#tree-canvas .person-card${cls}`);

async function chooseList(page: Page): Promise<void> {
    await page.locator('#view-rod-picker .sp-rodpick-btn').click();
    const pop = page.locator('#view-rod-picker .sp-rodpick-pop');
    await expect(pop).toBeVisible();
    await pop.locator('li.sp-selpick-row[data-sec="lists"]', { hasText: LIST }).locator('button').click();
    await expect(pill(page).locator('.evidence-pill-label--pick')).toContainText(LIST);
}

/** Everyone of the selection laid out, with the six people who connect them faint. */
async function expectAllLaidOut(page: Page): Promise<void> {
    await expect(hide(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(count(page)).toHaveText('\u00a0· 11 people');
    await expect(out(page)).toHaveCount(0);
    await expect(pill(page)).not.toHaveClass(/evidence-pill--out/);
    await expect(cards(page, '.evidence-hit')).toHaveCount(11);
    await expect(cards(page, '.evidence-faint')).toHaveCount(SOLDIERS_CONNECTORS.length);
    // Shown in place for the layout alone: no child "shown here" kept in the view
    await expect(cards(page, '.shown-here')).toHaveCount(0);
    // A connecting person says so
    await expect(page.locator('#tree-canvas .person-card[data-id="ludmila"]')).toHaveAttribute('aria-label', /connecting person/);
}

test.describe('a selection partly out of view on a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('"3 of 11 in the tree · 8 not shown ›" lays out everyone as one step; ↩ Back brings the pill back', async ({ page }) => {
        await setup(page);
        await chooseList(page);
        await expect(pill(page)).toHaveAttribute('aria-label', 'Window selection');
        await expect(count(page)).toHaveText('\u00a0· 3 of 11 in the tree');
        await expect(out(page).locator('.evidence-pill-out-t')).toHaveText('8 not shown ›');
        await expect(out(page).locator('.evidence-pill-out-s')).toBeHidden();
        await expect(out(page)).toHaveAttribute('title', 'Lay out the tree from everyone in the selection, with the people who connect them');
        await expect(pill(page)).toHaveClass(/evidence-pill--out/);
        await expect(pill(page).locator('.evidence-pill-label--pick')).toHaveAttribute('title', `List: ${LIST} · 3 of 11 in the tree`);
        await expect(hide(page)).toHaveAttribute('aria-pressed', 'false');

        await out(page).click();
        await expectAllLaidOut(page);

        await page.locator('#focus-back-btn').click();
        await expect(hide(page)).toHaveAttribute('aria-pressed', 'false');
        await expect(count(page)).toHaveText('\u00a0· 3 of 11 in the tree');
        await expect(out(page).locator('.evidence-pill-out-t')).toHaveText('8 not shown ›');
        await expect(cards(page, '.evidence-faint')).toHaveCount(0);
    });

    test('in Descendants the link switches to the Family view; ↩ Back returns to Descendants', async ({ page }) => {
        await setup(page);
        await chooseList(page);
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('descendants' as never));
        await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.getViewMode())).toBe('descendants');
        await expect(out(page)).toBeVisible();
        await out(page).click();
        await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.getViewMode())).toBe('family');
        await expectAllLaidOut(page);

        await page.locator('#focus-back-btn').click();
        await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.getViewMode())).toBe('descendants');
        await expect(hide(page)).toHaveAttribute('aria-pressed', 'false');
    });
});

test.describe('a selection partly out of view on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('the short "+8 ›" with the whole in its name', async ({ page }) => {
        await setup(page);
        await page.locator('#bb-view-more').click();
        await page.locator('#sheet-rod').click();
        const sheet = page.locator('.rod-pick-sheet');
        await expect(sheet).toBeVisible();
        await sheet.locator('li.sp-selpick-row[data-sec="lists"]', { hasText: LIST }).locator('button').click();
        await expect(pill(page)).toBeVisible();
        await expect(out(page).locator('.evidence-pill-out-s')).toBeVisible();
        await expect(out(page).locator('.evidence-pill-out-s')).toHaveText('+8 ›');
        await expect(out(page).locator('.evidence-pill-out-t')).toBeHidden();
        await expect(out(page)).toHaveAttribute('aria-label', '8 not shown – Lay out the tree from everyone in the selection, with the people who connect them');
        await page.evaluate(() => document.querySelectorAll('.undo-toast').forEach(t => t.remove()));
        expect((await out(page).boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
        const p = (await pill(page).boundingBox())!;
        const o = (await out(page).boundingBox())!;
        expect(o.x + o.width).toBeLessThanOrEqual(p.x + p.width + 0.5);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await out(page).tap();
        await expect(hide(page)).toHaveAttribute('aria-pressed', 'true');
        await expect(cards(page, '.evidence-hit')).toHaveCount(11);
    });
});
