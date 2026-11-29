import { test, expect, type Page, type Locator } from '@playwright/test';
import { BRIDGE, fakeBridge, openResearch, poll } from './research-bridge.js';

/**
 * The tree check of an editable tree tied to its research (`?send=` → Keep,
 * spec 091 §9): its research runs while its bridge answers, as the Research
 * menu says — not only while a research is followed (prod 3.33.0 finding N2:
 * "the research is not running now" with the bridge up). A research without
 * AI checks (1.37) says so; one with them offers them.
 */

const dlg = (page: Page): Locator => page.locator('#tree-health-dlg');
const report = (page: Page): Locator => page.locator('#tree-health-modal');

/** `GET /health/builtin` of the bridge (no rows: only that it answers). */
async function routeBuiltin(page: Page): Promise<string[]> {
    const asked: string[] = [];
    await page.route(`${BRIDGE}/health/builtin*`, (route) => {
        asked.push(new URL(route.request().url()).searchParams.get('scope') ?? '');
        return route.fulfill({
            status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
            body: JSON.stringify({ builtin: { at: '2026-11-28T09:40:00Z', head: 'h1', check: { ok: true, errors: 0, warnings: 0, unproven: 0 }, lines: [], steps: [] } }),
        });
    });
    return asked;
}

test.describe('tree check of an editable tree with its research', () => {
    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-11-28T10:42:00'));
    });

    test('a research without AI checks: the update, not "not running"; its own checks asked', async ({ page }) => {
        await openResearch(page, { edit: true });
        await fakeBridge(page, { features: ['health'] });
        const asked = await routeBuiltin(page);
        await poll(page);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        const ai = dlg(page).locator('[data-kdlg-sec="ai"]');
        await expect(ai).toContainText('cannot run AI checks yet');
        await expect(dlg(page)).not.toContainText('not running');
        await dlg(page).locator('[data-kdlg="go"]').click();
        await expect(report(page)).toBeVisible();
        expect(asked).toEqual(['tree']);
        await expect(report(page)).not.toContainText('not running');
    });

    test('a research with AI checks: they are offered', async ({ page }) => {
        await openResearch(page, { edit: true });
        await fakeBridge(page, { features: ['health', 'health.ai', 'audit.decide'] });
        await routeBuiltin(page);
        await poll(page);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        const ai = dlg(page).locator('[data-kdlg-sec="ai"]');
        await expect(ai.locator('.kst-ck').first()).toBeVisible();
        await expect(ai).not.toContainText('cannot run AI checks yet');
        await expect(dlg(page)).not.toContainText('not running');
    });
});
