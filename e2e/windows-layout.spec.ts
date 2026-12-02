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

/** The tree's remembered windows that are back in the main window. */
const inMainOf = (page: Page, treeId: string) => page.evaluate((treeId) => {
    const all = JSON.parse(localStorage.getItem('strom-window-layout') ?? '{}') as { trees?: Record<string, { windows: { kind: string; inMain?: boolean }[] }> };
    return all.trees?.[treeId]?.windows.filter(w => w.inMain).map(w => w.kind) ?? [];
}, treeId);

/**
 * Two screens side by side (the Window Management API as Chromium has it): the primary 1440 × 900 at 0, 0 and
 * "Second" 1920 × 1080 right of it. `perm`: the permission's state (kept in localStorage: a reload keeps the
 * answer); the browser's question answers `answer`. `offPrimary`: this window stands on the second screen.
 */
async function stubScreens(page: Page, o: { perm: 'prompt' | 'denied'; answer?: 'granted' | 'denied'; offPrimary?: boolean }): Promise<void> {
    await page.addInitScript((o) => {
        const KEY = 'e2e-wm-perm';
        const state = () => localStorage.getItem(KEY) ?? o.perm;
        const w = window as unknown as { __asked: number; getScreenDetails: () => Promise<unknown> };
        w.__asked = 0;
        Object.defineProperty(Screen.prototype, 'isExtended', { get: () => true, configurable: true });
        if (o.offPrimary) {
            for (const [k, v] of [['availLeft', 1440], ['availTop', 0], ['left', 1440], ['top', 0]] as const) {
                Object.defineProperty(Screen.prototype, k, { get: () => v, configurable: true });
            }
            Object.defineProperty(window, 'screenX', { get: () => 2000, configurable: true });
        }
        w.getScreenDetails = async () => {
            w.__asked++;
            if (state() === 'prompt') localStorage.setItem(KEY, o.answer ?? 'granted');
            if (state() !== 'granted') throw new DOMException('Permission denied', 'NotAllowedError');
            return {
                screens: [
                    { label: 'Built-in', left: 0, top: 0, width: 1440, height: 900, availLeft: 0, availTop: 0, availWidth: 1440, availHeight: 900 },
                    { label: 'Second', left: 1440, top: 0, width: 1920, height: 1080, availLeft: 1440, availTop: 0, availWidth: 1920, availHeight: 1080 },
                ],
                addEventListener() {},
            };
        };
        const query = navigator.permissions.query.bind(navigator.permissions);
        navigator.permissions.query = (async (d: { name: string }) => (d.name === 'window-management'
            ? { state: state(), addEventListener() {} }
            : query(d as PermissionDescriptor))) as typeof navigator.permissions.query;
    }, o);
}
const asked = (page: Page) => page.evaluate(() => (window as unknown as { __asked: number }).__asked);

/** A Table remembered on the second screen. */
const TABLE_SECOND = {
    kind: 'table', bounds: { left: 1700, top: 100, width: 800, height: 600 }, inner: { width: 780, height: 540 },
    screen: { label: 'Second', left: 1440, top: 0, width: 1920, height: 1080 },
};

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
        // The start's restore passed (it would open the Table closed below again).
        await page.waitForTimeout(2500);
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

        // Moved and closed: its place not written; closed while the main window runs, it is back in the main window
        // (Milan, 2 Dec 2026): still remembered, not offered.
        await sat.setViewportSize({ width: 700, height: 500 });
        await sat.close();
        await expect.poll(() => page.evaluate(() => window.Strom.Windows?.size ?? 0)).toBe(0);
        await expect.poll(() => inMainOf(page, treeId)).toEqual(['table']);
        const now = JSON.parse((await page.evaluate(() => localStorage.getItem('strom-window-layout')))!) as { trees: Record<string, { windows: { inMain?: boolean }[] }> };
        const before = JSON.parse(kept!) as typeof now;
        expect(now.trees[treeId].windows.map(({ inMain: _i, ...w }) => w)).toEqual(before.trees[treeId].windows);
        await page.locator('#view-window-btn').click();
        await expect(group.locator('.view-window-layout-sum')).toHaveText('Table · 1 window');
        await expect(group.locator('[data-key="layout:restore"]')).toHaveCount(0);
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

test.describe('a remembered window on the second screen (K1.3, Milan\'s word of 2 Dec 2026)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('⧉, the permission not asked: the sentence, Continue asks, the window opens on its screen', async ({ page }) => {
        await stubScreens(page, { perm: 'prompt' });
        const treeId = await openMain(page);
        await page.waitForTimeout(2500);
        await seedLayout(page, treeId, [TABLE_SECOND]);
        await page.locator('#view-mode-table').click({ modifiers: ['ControlOrMeta'] });
        const ask = page.locator('.toast[data-kind="win-screen-ask"]');
        await expect(ask).toContainText('The browser will now ask for window management permission.');
        expect(await opened(page)).toHaveLength(0);
        expect(await asked(page)).toBe(0);
        await ask.getByRole('button', { name: 'Continue' }).click();
        await expect.poll(() => opened(page)).toHaveLength(1);
        expect(await asked(page)).toBe(1);
        expect((await opened(page))[0]).toMatch(/okno=table.* popup,width=780,height=540,left=1700,top=100$/);
        // Granted now: the next one opens there without a word.
        await page.locator('#view-mode-table').click({ modifiers: ['ControlOrMeta'] });
        await expect.poll(() => opened(page)).toHaveLength(2);
        expect((await opened(page))[1]).toMatch(/left=1730,top=130$/);
        await expect(ask).toHaveCount(0);
    });

    test('⧉, not asked: Cancel opens it on this screen, nothing asked', async ({ page }) => {
        await stubScreens(page, { perm: 'prompt' });
        const treeId = await openMain(page);
        await page.waitForTimeout(2500);
        await seedLayout(page, treeId, [TABLE_SECOND]);
        await page.locator('#view-mode-table').click({ modifiers: ['ControlOrMeta'] });
        await page.locator('.toast[data-kind="win-screen-ask"]').getByRole('button', { name: 'Cancel' }).click();
        await expect.poll(() => opened(page)).toHaveLength(1);
        expect((await opened(page))[0]).toMatch(/width=780,height=540,left=640,top=100$/);
        expect(await asked(page)).toBe(0);
    });

    test('the permission denied: the restore and ⧉ open it on this screen and say where it is allowed', async ({ page }) => {
        await stubScreens(page, { perm: 'denied' });
        const treeId = await openMain(page);
        await seedLayout(page, treeId, [TABLE_SECOND]);
        await reloadApp(page);
        await expect.poll(() => opened(page), { timeout: 6000 }).toHaveLength(1);
        expect((await opened(page))[0]).toMatch(/width=780,height=540,left=640,top=100$/);
        await expect(page.locator('.toast[data-kind="win-screen"]')).toContainText(
            'Without window management permission, 1 window from the second screen opened on this one. Window management can be allowed via the icon next to the address › Site settings.');
        await page.locator('#view-mode-table').click({ modifiers: ['ControlOrMeta'] });
        await expect.poll(() => opened(page)).toHaveLength(2);
        await expect(page.locator('.toast[data-kind="win-screen"]')).toContainText(
            'Without window management permission, the window opened on this screen. It can be allowed via the icon next to the address › Site settings.');
        expect(await asked(page)).toBe(0);
    });

    test('"Remember this window" on the second screen, not asked: the sentence, Continue, the screen kept', async ({ page, context }) => {
        const treeId = await openMain(page);
        const sat = await context.newPage();
        await stubScreens(sat, { perm: 'prompt', offPrimary: true });
        await sat.setViewportSize({ width: 1000, height: 700 });
        await sat.goto(`/strom.html?okno=table&tree=${encodeURIComponent(treeId)}&w=wl05aa`);
        await expect(sat.locator('.sat-header-title')).not.toHaveText('');
        await sat.locator('.sat-header .sat-another').click();
        await sat.locator('.sat-window-menu [data-key="remember"]').click();
        const ask = sat.locator('.toast[data-kind="win-screen-ask"]');
        await expect(ask).toContainText('The browser will now ask for window management permission.');
        expect(await layoutOf(page, treeId)).toEqual([]);
        await ask.getByRole('button', { name: 'Continue' }).click();
        await expect(sat.locator('.toast', { hasText: 'Window remembered' })).toBeVisible();
        const screenOf = () => page.evaluate((treeId) => {
            const all = JSON.parse(localStorage.getItem('strom-window-layout') ?? '{}') as { trees?: Record<string, { windows: { screen?: { label: string } }[] }> };
            return all.trees?.[treeId]?.windows[0]?.screen?.label ?? null;
        }, treeId);
        await expect.poll(screenOf).toBe('Second');
        await sat.close();
    });
});

test.describe('back in the main window: a remembered window closed while the main window runs (Milan, 2 Dec 2026)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('closed: not restored after a reload; ⧉ opens it at its place, and then it is restored again', async ({ page, context }) => {
        const treeId = await openMain(page);
        await page.waitForTimeout(2500);
        await seedLayout(page, treeId, [TABLE]);
        const sat = await openSatellite(context, treeId, 'table', 'wl06aa');
        await expect.poll(() => page.evaluate(() => window.Strom.Windows?.size ?? 0)).toBe(1);
        await sat.close();
        await expect.poll(() => inMainOf(page, treeId)).toEqual(['table']);
        await reloadApp(page);
        await page.waitForTimeout(3000);
        expect(await opened(page)).toHaveLength(0);
        await expect(bar(page)).toHaveCount(0);
        // ⧉ › Window layout: remembered, nothing to restore.
        await page.locator('#view-window-btn').click();
        await expect(page.locator('#view-window-menu .view-window-layout-sum')).toHaveText('Table · 1 window');
        await expect(page.locator('#view-window-menu [data-key="layout:restore"]')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await page.locator('#view-mode-table').click({ modifiers: ['ControlOrMeta'] });
        await expect.poll(() => opened(page)).toHaveLength(1);
        expect((await opened(page))[0]).toMatch(/width=777,height=555,left=321,top=123$/);
        await expect.poll(() => inMainOf(page, treeId)).toEqual([]);
        await reloadApp(page);
        await expect.poll(() => opened(page), { timeout: 6000 }).toHaveLength(1);
        expect((await opened(page))[0]).toContain('okno=table');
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
