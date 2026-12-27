import { readFileSync } from 'node:fs';
import { test, expect, Page } from '@playwright/test';
import { fakeBridge, openResearch, poll, FakeBridge } from './research-bridge.js';

/**
 * "Research for this tree › Archives" (spec 206 §1, §2, §8), reading only: the group from `/status.archives` (the light
 * status's part), the window with the list and one archive's detail from `GET /archives`, read when it opens and again
 * when the research says it changed; the last known state while the research does not run; an older research without
 * `archives.app` as before. A fake bridge, the samples of `src/__tests__/fixtures/research-archives.json`.
 */

const FEATURES = ['status.parts', 'archives.app'];
const samples = (): { status: Record<string, unknown>; list: Record<string, unknown> & { items: Record<string, unknown>[] } } =>
    JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/research-archives.json', import.meta.url), 'utf8'));

async function setup(page: Page, opts: { features?: string[] } = {}): Promise<FakeBridge> {
    const { status, list } = samples();
    const b = await fakeBridge(page, {
        features: opts.features ?? FEATURES,
        links: ['send', 'open', 'live', 'app', 'setup', 'book'],
        archives: { status, list, reads: 0 },
    });
    await openResearch(page);
    await poll(page);
    return b;
}

async function openSettings(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
    await expect(page.locator('#research-tree-settings-modal')).toBeVisible();
}

const group = (page: Page) => page.locator('#research-archives-group');
const win = (page: Page) => page.locator('#research-archives-modal');
const rows = (page: Page) => win(page).locator('.archives-row');

async function openWindow(page: Page): Promise<void> {
    await openSettings(page);
    await group(page).locator('summary').click();
    await page.locator('#research-archives-open').click();
    await expect(win(page)).toBeVisible();
}

test.describe('Research for this tree › Archives', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('an older research: no group, nothing read', async ({ page }) => {
        const b = await setup(page, { features: ['status.parts'] });
        await openSettings(page);
        await expect(page.locator('#research-readtask-host')).toBeAttached();
        await expect(group(page)).toHaveCount(0);
        expect(b.archives!.reads).toBe(0);
    });

    test('the group from the light status; the list read only when the window opens; a detail and back', async ({ page }) => {
        const b = await setup(page);
        await openSettings(page);
        await expect(group(page).locator('.research-group-value-full')).toHaveText('5 used by this research · without a decision: the default way (usual)');
        expect(b.archives!.reads).toBe(0);
        await group(page).locator('summary').click();
        await page.locator('#research-archives-open').click();
        await expect(rows(page)).toHaveCount(8);
        expect(b.archives!.reads).toBe(1);
        await expect(win(page).locator('.archives-group-title')).toHaveText(['Used by this research · 5', 'Other archives · 3']);
        await expect(win(page).locator('[data-common="auto"]')).toHaveAttribute('aria-checked', 'true');

        await page.locator('#archives-search').fill('trebon');
        await expect(rows(page)).toHaveCount(1);
        await page.locator('#archives-search').fill('');
        await win(page).locator('[data-archive="horni-lhotka"]').click();
        await expect(page.locator('#research-archives-title')).toHaveText('Ukázkový archiv Horní Lhotka');
        await expect(win(page).locator('input[value="manual"]')).toBeChecked();
        await expect(win(page).locator('input[value="manual"]')).toBeDisabled();
        // Escape: the list again, on the same row; then out, the settings stay.
        await page.keyboard.press('Escape');
        await expect(win(page).locator('[data-archive="horni-lhotka"]')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(win(page)).toHaveCount(0);
        await expect(page.locator('#research-archives-open')).toBeFocused();
        expect(b.archives!.reads).toBe(1);
    });

    test('a slow answer holds neither the window nor the status; what changed is read again', async ({ page }) => {
        const b = await setup(page);
        let release = (): void => undefined;
        b.archives!.gate = new Promise<void>(r => { release = r; });
        await openWindow(page);
        await expect(win(page).locator('.archives-state')).toHaveText('Loading…');
        const asks = b.statusAsks!.length;
        await poll(page);
        expect(b.statusAsks!.length).toBeGreaterThan(asks);
        release();
        await expect(rows(page)).toHaveCount(8);
        expect(b.archives!.reads).toBe(1);

        await page.locator('#archives-search').fill('lhotka');
        const { list } = samples();
        list.items.find(i => i.key === 'lhotka')!.route = 'browser';
        b.archives!.list = { ...list, rev: 'b2' };
        b.archives!.status = { ...b.archives!.status, rev: 'b2' };
        await poll(page);
        await expect(win(page).locator('[data-archive="lhotka"] .archives-row-route')).toHaveText('Images through the browser');
        await expect(page.locator('#archives-search')).toBeFocused();
        await expect(page.locator('#archives-search')).toHaveValue('lhotka');
        expect(b.archives!.reads).toBe(2);
    });

    test('a busy research: said so, tried again; broken data show nothing as allowed', async ({ page }) => {
        const b = await setup(page);
        b.archives!.reply = { status: 503, body: { code: 'research.busy' } };
        await openWindow(page);
        await expect(win(page).locator('.archives-state')).toContainText('busy right now');
        b.archives!.reply = { status: 200, body: { items: [null, 5, { key: 'x', name: 'X', hosts: 'x', route: 'turbo', allowed: ['turbo'], reason: 'free' }] } };
        await page.locator('#archives-retry').click();
        await expect(rows(page)).toHaveCount(1);
        await rows(page).click();
        await expect(win(page).locator('.archives-now')).toHaveText('A way unknown to this version of the app');
        await expect(win(page).locator('input')).toHaveCount(0);
    });

    test('the research does not run: the last known state, the choices at rest', async ({ page }) => {
        const b = await setup(page);
        await openWindow(page);
        await expect(rows(page)).toHaveCount(8);
        b.down = true;
        await poll(page);
        await expect(win(page).locator('.archives-state')).toContainText('The research is not running. Last known state from');
        await expect(win(page).locator('[data-common="ask"]')).toBeDisabled();
        await win(page).locator('[data-archive="lhotka"]').click();
        await expect(win(page)).toContainText('The research is not running; changes are possible once it runs.');
        await expect(win(page).locator('.archives-tile').first()).toHaveCSS('opacity', '0.55');
        await page.locator('#archives-back').click();
        await win(page).locator('[data-archive="dfg-viewer"]').click();
        await expect(win(page)).not.toContainText('changes are possible');
    });
});

for (const [w, h] of [[1440, 900], [1024, 768], [390, 844], [844, 390]] as const) {
    test(`nothing overflows in German at ${w} × ${h}`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: h });
        const b = await setup(page);
        const { list } = samples();
        list.items.find(i => i.key === 'lhotka')!.name = 'Ukázkový archiv Lhotka a Horní Dolní Zálhotí nad Vodou';
        list.items.find(i => i.key === 'lhotka')!.browser = 'not-connected';
        b.archives!.list = list;
        await page.evaluate(() => window.Strom.UI.setLanguage('de'));
        await openWindow(page);
        const fits = (): Promise<string[]> => win(page).evaluate(el => [...el.querySelectorAll<HTMLElement>('.modal, .modal *')]
            .filter(e => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).display !== 'inline')
            .map(e => `${e.className} ${e.scrollWidth}>${e.clientWidth}`));
        await expect(rows(page)).toHaveCount(8);
        expect(await fits()).toEqual([]);
        for (const key of ['lhotka', 'dfg-viewer', 'ahmp', 'familysearch']) {
            await win(page).locator(`[data-archive="${key}"]`).click();
            await expect(page.locator('#archives-back')).toBeVisible();
            expect(await fits(), key).toEqual([]);
            await page.locator('#archives-back').click();
        }
    });
}
