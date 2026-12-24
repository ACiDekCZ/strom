import { test, expect, Page } from '@playwright/test';
import { openApp, createFirstPerson } from './helpers.js';

/**
 * A phone held sideways (ZADANI_DEV_mobil_ovladani 4a, ≤1024 × ≤500
 * landscape): the side bar on the left, one 44px header with the tree's name,
 * the person and the magnifier, the steppers as a popover, only ⛶.
 */
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

async function sample(page: Page): Promise<void> {
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(page.locator('#toolbar-focus-name')).not.toHaveText('');
}

test('the side bar: 76px on the left, the tabs top to bottom with the FAB in the middle, the Table among them', async ({ page }) => {
    await sample(page);
    const bar = (await page.locator('#bottom-bar').boundingBox())!;
    expect(bar.x).toBe(0);
    expect(Math.round(bar.width)).toBe(76);
    expect(Math.round(bar.height)).toBe(390);
    // The phone's Research tab (device mode only) stays hidden here.
    const ys = await page.locator('#bottom-bar > button:visible').evaluateAll(els => els.map(el => ({
        id: el.id, y: Math.round(el.getBoundingClientRect().y), h: el.getBoundingClientRect().height,
    })));
    expect(ys.map(b => b.id)).toEqual(['bb-view-family', 'bb-view-descendants', 'bottom-bar-fab', 'bb-view-table', 'bb-view-more']);
    for (let i = 1; i < ys.length; i++) expect(ys[i].y).toBeGreaterThan(ys[i - 1].y);
    for (const b of ys) expect(Math.round(b.h)).toBeGreaterThanOrEqual(44);
    await expect(page.locator('#bb-view-table .bottom-bar-label')).toHaveText('Table');
    // The active tab: a line on its left (the selection indicator's inset line, 2px).
    const active = await page.locator('#bb-view-family').evaluate(el => getComputedStyle(el).boxShadow);
    expect(active).toMatch(/ 2px 0px 0px 0px inset$/);
});

test('one 44px header: icon · tree name | person · ↑n · ↓n · magnifier; the tree takes the rest', async ({ page }) => {
    await sample(page);
    const head = (await page.locator('.toolbar').boundingBox())!;
    expect(Math.round(head.height)).toBe(44);
    expect(Math.round(head.x)).toBe(76);
    const tree = (await page.locator('#tree-container').boundingBox())!;
    expect(Math.round(tree.y)).toBe(44);
    expect(Math.round(tree.x)).toBe(76);
    expect(Math.round(tree.height)).toBe(390 - 44);
    // No floating person panel: the person sits in the header.
    await expect(page.locator('#focus-controls')).toBeHidden();
    const order = await page.evaluate(() => ['.toolbar-tree-icon', '.tree-switcher-btn', '#toolbar-focus-name',
        '.toolbar-focus .focus-chip[data-for="toolbar-depth-up"]', '.toolbar-focus .focus-chip[data-for="toolbar-depth-down"]', '#search-open-btn']
        .map(sel => Math.round(document.querySelector(sel)!.getBoundingClientRect().x)));
    for (let i = 1; i < order.length; i++) expect(order[i], `order ${i}`).toBeGreaterThan(order[i - 1]);
    // Nothing of the header runs past the window.
    const right = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.toolbar > *')]
        .filter(el => getComputedStyle(el).display !== 'none').map(el => el.getBoundingClientRect().right)));
    expect(right).toBeLessThanOrEqual(844);
});

test('the chips open the steppers as a popover under them; the depth changes there', async ({ page }) => {
    await sample(page);
    const chip = page.locator('.toolbar-focus .focus-chip[data-for="toolbar-depth-down"]');
    await expect(chip.locator('.focus-chip-value')).toHaveText(await page.locator('#toolbar-depth-down').inputValue());
    await chip.tap();
    const pop = page.locator('.toolbar-focus .focus-depth');
    await expect(pop).toBeVisible();
    const p = (await pop.boundingBox())!;
    expect(p.y).toBeGreaterThanOrEqual(44);
    expect(p.x + p.width).toBeLessThanOrEqual(844);
    const value = Number(await page.locator('#toolbar-depth-down').inputValue());
    await pop.locator('.depth-stepper').nth(1).locator('[data-step="-1"]').tap();
    await expect(chip.locator('.focus-chip-value')).toHaveText(String(value - 1));
    await page.locator('#tree-container').dispatchEvent('pointerdown');
    await expect(pop).toBeHidden();
});

test('search opens over the whole header; only ⛶ bottom right; sheets stay inside the short window', async ({ page }) => {
    await sample(page);
    await page.locator('#search-open-btn').tap();
    await expect(page.locator('#toolbar-search-picker .person-picker-input')).toBeFocused();
    await expect(page.locator('.toolbar-focus')).toBeHidden();
    await expect(page.locator('.tree-switcher')).toBeHidden();
    await page.locator('#search-cancel-btn').tap();
    await expect(page.locator('.toolbar-focus')).toBeVisible();

    const zoom = page.locator('.zoom-controls button:visible');
    await expect(zoom).toHaveCount(1);
    const z = (await zoom.boundingBox())!;
    expect(Math.round(844 - (z.x + z.width))).toBe(12);
    expect(Math.round(390 - (z.y + z.height))).toBe(12);
    await expect(page.locator('#minimap-panel')).toBeHidden();

    await page.locator('#bb-view-more').tap();
    const sheet = page.locator('.bottom-sheet-menu');
    await expect(sheet).toBeVisible();
    const s = (await sheet.boundingBox())!;
    expect(s.width).toBeLessThanOrEqual(560);
    expect(s.height).toBeLessThanOrEqual(390 - 16 + 1);
});

test('a tree moving to another browser: its bar starts under the header and beside the side bar', async ({ page }) => {
    await sample(page);
    await page.evaluate(() => {
        document.body.insertAdjacentHTML('beforeend', '<div id="research-transfer-banner" class="embedded-mode-banner research-transfer-banner visible">Moving</div>');
    });
    const b = (await page.locator('#research-transfer-banner').boundingBox())!;
    expect(Math.round(b.y)).toBe(44);
    expect(Math.round(b.x)).toBe(76);
});

test('the tree manager sideways looks like the phone one: the open tree labelled, Export all and New tree side by side, no Close; the list keeps the room', async ({ page }) => {
    await sample(page);
    await page.evaluate(async () => {
        for (const name of ['Jiný strom', 'Třetí strom']) {
            await window.Strom.DataManager.importAsNewTree({ persons: {}, partnerships: {} } as never, name);
        }
        window.Strom.UI.showTreeManagerDialog();
    });
    const modal = page.locator('#tree-manager-modal .modal');
    await expect(modal).toBeVisible();
    const active = page.locator('.tree-manager-item.active');
    // The open tree is labelled by its chip at the name (spec 139 §7.2); it has no Open.
    await expect(active.locator('.active-badge')).toBeVisible();
    await expect(active.locator('.tree-open-btn')).toHaveCount(0);
    await expect(page.locator('.tree-manager-footer [data-dismiss]')).toBeHidden();
    const btns = await page.locator('.tree-manager-footer > button:visible').evaluateAll(els => els.map(el => el.getBoundingClientRect().y));
    expect(btns.length).toBe(2);
    expect(Math.abs(btns[0] - btns[1])).toBeLessThanOrEqual(1);
    const m = (await modal.boundingBox())!;
    expect(m.width).toBeLessThanOrEqual(560);
    expect(m.height).toBeLessThanOrEqual(390 - 16 + 1);
    // Two whole trees in sight.
    const list = (await page.locator('#tree-manager-list').boundingBox())!;
    const second = (await page.locator('.tree-manager-item').nth(1).boundingBox())!;
    const foot = (await page.locator('.tree-manager-footer').boundingBox())!;
    expect(second.y + second.height).toBeLessThanOrEqual(foot.y);
    expect(list.y).toBeGreaterThan(m.y);
});

test('back stands beside the side bar, not under it', async ({ page }) => {
    await sample(page);
    await page.evaluate(() => {
        const S = window.Strom;
        const ids = Object.keys(S.DataManager.getData().persons);
        S.TreeRenderer.setFocus(ids[5] as never);
    });
    const back = page.locator('#focus-back-btn');
    await expect(back).toBeVisible();
    const b = (await back.boundingBox())!;
    const bar = (await page.locator('#bottom-bar').boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(bar.x + bar.width);
    expect(b.y + b.height).toBeLessThanOrEqual(390);
});

test('the legend stands beside the side bar at the bottom, back above it, never under the bar or over the button (T29, T44)', async ({ page }) => {
    await sample(page);
    await page.evaluate(() => window.Strom.UI.toggleBranchLegend(true));
    const legend = page.locator('#tree-legend');
    await expect(legend).toBeVisible();
    const bar = (await page.locator('#bottom-bar').boundingBox())!;
    let l = (await legend.boundingBox())!;
    expect(l.x).toBeGreaterThanOrEqual(bar.x + bar.width);
    expect(l.y + l.height).toBeLessThanOrEqual(390);
    await page.evaluate(() => {
        const S = window.Strom;
        const ids = Object.keys(S.DataManager.getData().persons);
        S.TreeRenderer.setFocus(ids[5] as never);
    });
    const back = page.locator('#focus-back-btn');
    await expect(back).toBeVisible();
    const before = l;
    // The legend stays at the bottom edge; the button stands above it (spec 082 K1.2).
    await expect.poll(async () => {
        const bb = (await back.boundingBox())!;
        return bb.y + bb.height <= (await legend.boundingBox())!.y;
    }).toBe(true);
    const b = (await back.boundingBox())!;
    l = (await legend.boundingBox())!;
    expect(l.x).toBeGreaterThanOrEqual(bar.x + bar.width);
    expect(Math.round(l.y)).toBe(Math.round(before.y));
    expect(b.x).toBeGreaterThanOrEqual(bar.x + bar.width);
    // Under the header (44px), not behind it.
    expect(b.y).toBeGreaterThanOrEqual(44);
});

for (const size of [{ width: 640, height: 360 }, { width: 844, height: 390 }]) {
    test(`${size.width} × ${size.height}: the undo toast and a message beside the side bar, More taps at once`, async ({ page }) => {
        await page.setViewportSize(size);
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        const undo = page.locator('.undo-toast.show');
        await expect(undo).toBeVisible();
        const bar = (await page.locator('#bottom-bar').boundingBox())!;
        await expect.poll(() => undo.evaluate(e => e.getBoundingClientRect().x)).toBeGreaterThanOrEqual(bar.x + bar.width);
        await page.evaluate(() => window.Strom.UI.showToast('Sent to the research with a longer message', 6000));
        const toast = page.locator('.toast.show');
        // One toast at a time (round 6 §43): the message in the pill's place, carrying its "Undo"
        await expect(toast).toBeVisible();
        await expect(undo).toBeHidden();
        await expect(toast.locator('.undo-toast-btn')).toBeVisible();
        for (const el of [toast]) {
            // Measured once it has slid in.
            await expect.poll(() => el.evaluate(e => e.getBoundingClientRect().x)).toBeGreaterThanOrEqual(bar.x + bar.width);
            const r = (await el.boundingBox())!;
            expect(r.x + r.width).toBeLessThanOrEqual(size.width);
        }
        // No wait for the toast to go: the tab is free.
        await page.locator('#bb-view-more').tap({ timeout: 1000 });
        await expect(page.locator('.bottom-sheet-menu')).toBeVisible();
    });
}

for (const size of [{ width: 640, height: 360 }, { width: 568, height: 320 }]) {
    test(`${size.width} × ${size.height} (≤640 wide): no person row under the header; the tree and the descendants badge beside the side bar`, async ({ page }) => {
        await page.setViewportSize(size);
        await sample(page);
        const head = (await page.locator('.toolbar').boundingBox())!;
        const bar = (await page.locator('#bottom-bar').boundingBox())!;
        // The person is in the header, once: the phone's person row does not show under it (it stood cut under the side bar).
        await expect(page.locator('#toolbar-focus-name')).toBeVisible();
        await expect(page.locator('#focus-controls')).toBeHidden();
        const tree = (await page.locator('#tree-container').boundingBox())!;
        expect(Math.round(tree.y)).toBe(Math.round(head.y + head.height));
        expect(Math.round(tree.x)).toBe(Math.round(bar.x + bar.width));
        // The steppers open as the popover, the tree stays where it is.
        await page.locator('.toolbar-focus .focus-chip[data-for="toolbar-depth-down"]').click();
        await expect(page.locator('.toolbar .toolbar-focus .focus-depth')).toBeVisible();
        expect(Math.round((await page.locator('#tree-container').boundingBox())!.y)).toBe(Math.round(head.y + head.height));
        await page.keyboard.press('Escape');
        // The descendants view: its badge beside the side bar, not under it.
        await page.locator('#bb-view-descendants').click();
        const badge = page.locator('.descendants-badge');
        await expect(badge).toBeVisible();
        const b = (await badge.boundingBox())!;
        expect(b.x).toBeGreaterThanOrEqual(bar.x + bar.width);
        expect(b.x + b.width).toBeLessThanOrEqual(size.width);
        expect(b.y).toBeGreaterThanOrEqual(head.y + head.height);
    });
}

// Spec 139 §10.1: sideways the facts stay left, Open and ⋯ right in the row of the name, 44 px.
test('the tree manager sideways: Open and ⋯ on the right of the name, 44 px', async ({ page }) => {
    await sample(page);
    await page.evaluate(async () => {
        await window.Strom.DataManager.importAsNewTree({ persons: {}, partnerships: {} } as never, 'Jesenští');
        window.Strom.UI.showTreeManagerDialog();
    });
    const other = page.locator('.tree-manager-item:not(.active)').first();
    await expect(other).toBeVisible();
    const name = (await other.locator('.tree-manager-item-name').boundingBox())!;
    const info = (await other.locator('.tree-manager-item-info').boundingBox())!;
    const open = (await other.locator('.tree-open-btn').boundingBox())!;
    const more = (await other.locator('.tree-row-menu-btn').boundingBox())!;
    expect(open.x).toBeGreaterThanOrEqual(info.x + info.width - 1);
    expect(open.y).toBeLessThan(info.y + info.height);
    expect(open.y + open.height).toBeGreaterThan(name.y);
    expect(Math.abs(open.y - more.y)).toBeLessThanOrEqual(1);
    expect(open.height).toBeGreaterThanOrEqual(44);
    expect(more.height).toBeGreaterThanOrEqual(44);
    await expect(other.locator('[data-row-action="structure"]')).toBeHidden();
});
