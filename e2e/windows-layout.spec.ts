import { test, expect, Page, BrowserContext } from '@playwright/test';
import { openApp, reloadApp, seedTree, type SeedPerson } from './helpers.js';
import { followManaged, openOverview } from './live-directions-bridge';

/**
 * The remembered windows (spec 162 K1.2–K1.6, P2; Milan's word of 2 Dec 2026):
 * only "Remember this window" in a window's ⧉ keeps it (kind, section, place,
 * size) for its tree; remembered, ⧉ offers "again" and "Forget"; a move after
 * that is not kept. ⧉ (or any way) opens a remembered kind at its place. After
 * the start the tree's remembered windows that do not run come back: with
 * pop-ups allowed by themselves, else the bar opens one per click. The main
 * window's ⧉ menu has the group "Window layout" (Restore windows (N), Forget the
 * layout with Undo). The Research overview opened brings its remembered
 * sections. Another tree has its own.
 */

const FAMILY: Record<string, SeedPerson> = {
    a: { firstName: 'Ferdan', lastName: 'Oskvelt', birthDate: '1850-03-01', partners: ['b'] },
    b: { firstName: 'Lumira', lastName: 'Haskendal', gender: 'female', birthDate: '1855-07-12', partners: ['a'] },
    c: { firstName: 'Petrin', lastName: 'Oskvelt', birthDate: '1880-01-04', parents: ['a', 'b'] },
};

/**
 * window.open answers with windows that are not there (the registry counts them; nothing loads) and keeps
 * what it was asked. `popups: false` acts as a browser without pop-ups allowed: one window per click.
 */
async function stubWindows(page: Page, popups: boolean): Promise<void> {
    await page.addInitScript((popups) => {
        const w = window as unknown as { __opened: string[]; __popups: boolean; __gesture: boolean };
        w.__opened = [];
        w.__popups = popups;
        w.__gesture = false;
        document.addEventListener('pointerdown', () => { w.__gesture = true; }, true);
        document.addEventListener('keydown', () => { w.__gesture = true; }, true);
        window.open = ((url: string, _name: string, features: string) => {
            if (!w.__popups) {
                if (!w.__gesture) return null;
                w.__gesture = false;
            }
            w.__opened.push(`${new URL(url, location.href).search} ${features}`);
            return { closed: false, focus() {}, close() { this.closed = true; }, postMessage() {} };
        }) as unknown as typeof window.open;
    }, popups);
}

const opened = (page: Page) => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);

async function openMain(page: Page, popups = true): Promise<string> {
    await page.clock.setFixedTime(new Date('2026-06-15T10:00:00Z'));
    await stubWindows(page, popups);
    await openApp(page);
    await seedTree(page, FAMILY, 'Oskvelt', 'c');
    return page.evaluate(() => window.Strom.DataManager.getCurrentTreeId() as string);
}

/** The tree's remembered windows written as "Remember this window" writes them. */
async function seedLayout(page: Page, treeId: string, windows: Record<string, unknown>[]): Promise<void> {
    await page.evaluate(({ treeId, windows }) => {
        localStorage.setItem('strom-window-layout', JSON.stringify({ v: 1, trees: { [treeId]: { v: 1, savedAt: 1, windows } } }));
    }, { treeId, windows });
}

const layoutOf = (page: Page, treeId: string) => page.evaluate((treeId) => {
    const all = JSON.parse(localStorage.getItem('strom-window-layout') ?? '{}') as { trees?: Record<string, { windows: { kind: string; section?: string }[] }> };
    return all.trees?.[treeId]?.windows.map(w => (w.section ? `${w.kind}:${w.section}` : w.kind)) ?? [];
}, treeId);

const TABLE = { kind: 'table', bounds: { left: 321, top: 123, width: 797, height: 615 }, inner: { width: 777, height: 555 } };
const MAP = { kind: 'map', bounds: { left: 500, top: 60, width: 900, height: 700 } };
const bar = (page: Page) => page.locator('.toast[data-kind="win-restore"]');

async function openSatellite(context: BrowserContext, treeId: string, kind: string, w: string): Promise<Page> {
    const sat = await context.newPage();
    await sat.setViewportSize({ width: 1000, height: 700 });
    await sat.goto(`/strom.html?okno=${kind}&tree=${encodeURIComponent(treeId)}&w=${w}`);
    await expect(sat.locator('html')).not.toHaveClass(/app-loading/);
    await expect(sat.locator('.sat-header-title')).not.toHaveText('');
    return sat;
}

test.describe('remembered windows', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('⧉ "Remember this window": kept for its tree, then "again" and "Forget"; closing it keeps it; a move after it is not kept', async ({ page, context }) => {
        const treeId = await openMain(page);
        const sat = await openSatellite(context, treeId, 'table', 'wl01aa');
        const btn = sat.locator('.sat-header .sat-another');
        await btn.click();
        await expect(sat.locator('.sat-window-menu [role="menuitem"]')).toHaveText(['Open another window', 'Remember this window']);
        await sat.locator('.sat-window-menu [data-key="remember"]').click();
        await expect(sat.locator('.toast', { hasText: 'Window remembered' })).toBeVisible();
        await expect.poll(() => layoutOf(page, treeId)).toEqual(['table']);
        const kept = await page.evaluate(() => localStorage.getItem('strom-window-layout'));
        await btn.click();
        await expect(sat.locator('.sat-window-menu [role="menuitem"]')).toHaveText(['Open another window', 'Remember this window again', 'Forget this window']);
        await sat.keyboard.press('Escape');

        // The main window's ⧉: the group "Window layout".
        await page.locator('#view-window-btn').click();
        const group = page.locator('#view-window-menu .view-window-layout');
        await expect(group.locator('.view-window-head')).toHaveText('Window layout');
        await expect(group.locator('.view-window-layout-sum')).toHaveText('Table · 1 window');
        // It runs: nothing to restore.
        await expect(group.locator('[data-key="layout:restore"]')).toHaveCount(0);
        await page.keyboard.press('Escape');

        // Moved and closed: nothing written; closed it stays remembered.
        await sat.setViewportSize({ width: 700, height: 500 });
        await sat.close();
        await expect.poll(() => page.evaluate(() => window.Strom.Windows?.size ?? 0)).toBe(0);
        expect(await page.evaluate(() => localStorage.getItem('strom-window-layout'))).toBe(kept);
        await page.locator('#view-window-btn').click();
        await expect(group.locator('[data-key="layout:restore"]')).toHaveText('Restore windows (1)');
    });

    test('"Forget this window": gone from the layout', async ({ page, context }) => {
        const treeId = await openMain(page);
        await seedLayout(page, treeId, [TABLE, MAP]);
        const sat = await openSatellite(context, treeId, 'map', 'wl02aa');
        const btn = sat.locator('.sat-header .sat-another');
        await btn.click();
        await sat.locator('.sat-window-menu [data-key="forget"]').click();
        await expect(sat.locator('.toast', { hasText: 'Window forgotten' })).toBeVisible();
        await expect.poll(() => layoutOf(page, treeId)).toEqual(['table']);
        await btn.click();
        await expect(sat.locator('.sat-window-menu [data-key="remember"]')).toBeVisible();
        await sat.close();
    });

    test('a remembered kind opens at its place, its content\'s size, whichever way it is opened', async ({ page }) => {
        const treeId = await openMain(page);
        await seedLayout(page, treeId, [TABLE]);
        await page.locator('#view-mode-table').click({ modifiers: ['ControlOrMeta'] });
        await expect.poll(() => opened(page)).toHaveLength(1);
        expect((await opened(page))[0]).toMatch(/okno=table.* popup,width=777,height=555,left=321,top=123$/);
        // A second one beside it, not on it.
        await page.locator('#view-mode-table').click({ modifiers: ['ControlOrMeta'] });
        await expect.poll(() => opened(page)).toHaveLength(2);
        expect((await opened(page))[1]).toMatch(/width=777,height=555,left=351,top=153$/);
    });

    test('pop-ups allowed: after the start the remembered windows open by themselves, no bar', async ({ page }) => {
        const treeId = await openMain(page);
        await seedLayout(page, treeId, [TABLE, MAP]);
        await reloadApp(page);
        await expect.poll(() => opened(page), { timeout: 6000 }).toHaveLength(2);
        const all = await opened(page);
        expect(all[0]).toContain('okno=table');
        expect(all[1]).toMatch(/okno=map.* popup,width=900,height=700,left=500,top=60$/);
        await page.waitForTimeout(300);
        await expect(bar(page)).toHaveCount(0);
    });

    test('without pop-ups: the bar lists them and opens one window per click; × hides it', async ({ page }) => {
        const treeId = await openMain(page, false);
        await seedLayout(page, treeId, [TABLE, MAP]);
        await reloadApp(page);
        await expect(bar(page)).toBeVisible({ timeout: 6000 });
        await expect(bar(page)).toContainText('Remembered windows: Table, Map');
        expect(await opened(page)).toHaveLength(0);
        await bar(page).getByRole('button', { name: 'Restore windows (2)' }).click();
        await expect.poll(() => opened(page)).toHaveLength(1);
        await expect(bar(page)).toContainText('Remembered windows: Map');
        await expect(bar(page).locator('.toast-note')).toContainText('The browser opens only one window per click.');
        await bar(page).getByRole('button', { name: 'Restore next window (1 left)' }).click();
        await expect.poll(() => opened(page)).toHaveLength(2);
        await expect(bar(page)).toHaveCount(0);

        // Once per run and tree: closed again it is not offered until the next start; × hides it.
        await reloadApp(page);
        await expect(bar(page)).toBeVisible({ timeout: 6000 });
        // Esc in the bar hides it as × does.
        await bar(page).getByRole('button', { name: 'Hide the restore offer' }).focus();
        await page.keyboard.press('Escape');
        await expect(bar(page)).toHaveCount(0);
        // ⧉'s "Restore windows (2)" in its click.
        await page.locator('#view-window-btn').click();
        await page.locator('#view-window-menu [data-key="layout:restore"]').click();
        await expect.poll(() => opened(page)).toHaveLength(1);
        await expect(bar(page)).toContainText('Remembered windows: Map');
    });

    test('"Forget the layout": its windows gone, Undo brings them back', async ({ page }) => {
        const treeId = await openMain(page);
        await seedLayout(page, treeId, [TABLE, MAP]);
        await page.locator('#view-window-btn').click();
        await expect(page.locator('#view-window-menu .view-window-layout-sum')).toHaveText('Table, Map · 2 windows');
        await page.locator('#view-window-menu [data-key="layout:forget"]').click();
        const toast = page.locator('.toast', { hasText: 'Window layout forgotten' });
        await expect(toast).toBeVisible();
        expect(await layoutOf(page, treeId)).toEqual([]);
        await toast.getByRole('button', { name: 'Undo' }).click();
        expect(await layoutOf(page, treeId)).toEqual(['table', 'map']);
        await page.locator('#view-window-btn').click();
        await expect(page.locator('#view-window-menu .view-window-layout')).toBeVisible();
    });

    test('another tree has its own: switched to it, its windows are offered', async ({ page }) => {
        const first = await openMain(page, false);
        await seedTree(page, { x: { firstName: 'Hedda', lastName: 'Prellwin', gender: 'female' } }, 'Prellwin', 'x');
        const second = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId() as string);
        await seedLayout(page, first, [MAP]);
        await page.waitForTimeout(2500);
        await expect(bar(page)).toHaveCount(0);
        await page.evaluate((id) => window.Strom.DataManager.switchTree(id as never), first);
        await expect(bar(page)).toBeVisible({ timeout: 6000 });
        await expect(bar(page)).toContainText('Remembered windows: Map');
        expect(second).not.toBe(first);
    });
});

test.describe('the Research overview brings its remembered sections', () => {
    test.use({ viewport: { width: 1440, height: 900 }, timezoneId: 'UTC' });

    test('opened: the remembered section opens in the click; the second the bar offers', async ({ page }) => {
        await stubWindows(page, false);
        await followManaged(page, { features: ['directions.edit', 'queue.page', 'diary'] });
        const treeId = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId() as string);
        await seedLayout(page, treeId, [
            { kind: 'overview', section: 'queue', bounds: { left: 900, top: 40, width: 480, height: 800 } },
            { kind: 'overview', section: 'timeline', bounds: { left: 400, top: 40, width: 480, height: 800 } },
        ]);
        await openOverview(page);
        await expect.poll(() => opened(page)).toHaveLength(1);
        expect((await opened(page))[0]).toMatch(/okno=overview.*sec=queue.* popup,width=480,height=800,left=900,top=40$/);
        await expect(bar(page)).toContainText('Remembered windows: Diary');
        await bar(page).getByRole('button', { name: 'Restore next window (1 left)' }).click();
        await expect.poll(() => opened(page)).toHaveLength(2);
        expect((await opened(page))[1]).toContain('sec=timeline');
    });
});
