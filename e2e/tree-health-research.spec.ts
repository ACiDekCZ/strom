import { test, expect, type Page, type Locator } from '@playwright/test';
import { card } from './helpers.js';
import { BRIDGE, followManaged, launchedLinks, openOverview, overview, directionRow } from './live-directions-bridge.js';

/**
 * The tree check of a tree with a research (spec 091 §1, §2, §5, §9): the
 * choice before a report (scope, the built-in checks, why there are no AI
 * checks), the research's built-in rows and steps while the bridge sends
 * `health` (`GET /health/builtin`), only one quiet sentence without it, the
 * entries from a person's menu and a line's ⋯.
 */

const dlg = (page: Page): Locator => page.locator('#tree-health-dlg');
const report = (page: Page): Locator => page.locator('#tree-health-modal');
const section = (page: Page, id: string): Locator => report(page).locator(`[data-kst-sec="${id}"]`);

const BUILTIN = {
    builtin: {
        at: '2026-11-28T09:40:00Z', head: 'h1',
        check: { ok: true, errors: 0, warnings: 2, unproven: 0 },
        growth: { persons: 4, facts: 12, sources: 3 },
        lines: [
            { id: 'G0001', name: 'Předci: Jan Fíšek', state: 'active', tasks: 2, waiting: 1, stuck: true },
            { id: 'G0002', name: 'Potomci: Josef Fíšek', state: 'active', tasks: 0, waiting: 0, stuck: false },
        ],
        queue: { open: 1, parked: 0, empty: false },
        sentOld: [], decide: { conflicts: 2 }, fixes: [], verify: { waiting: 3 },
        tasksAudit: 0,
        steps: [
            { kind: 'line-stuck', subject: 'Předci: Jan Fíšek', action: 'work?research=G0001' },
            { kind: 'decide', count: 2, action: 'waiting' },
        ],
    },
};

/** `GET /health/builtin` of the bridge; the scopes asked. */
async function routeBuiltin(page: Page, body: unknown = BUILTIN): Promise<string[]> {
    const asked: string[] = [];
    await page.route(`${BRIDGE}/health/builtin*`, (route) => {
        asked.push(new URL(route.request().url()).searchParams.get('scope') ?? '');
        return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    });
    return asked;
}

test.describe('tree check with a research', () => {
    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-11-28T10:42:00'));
    });

    test('with health: the research rows in the choice and the report, its steps, a step opens its place', async ({ page }) => {
        await followManaged(page, { features: ['health'] });
        const asked = await routeBuiltin(page);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await expect(dlg(page)).toBeVisible();
        await expect(dlg(page).locator('.kst-dlg-sub')).toContainText('research linked');
        await expect(dlg(page).locator('[data-scope="line"]')).toBeVisible();
        await expect(dlg(page).locator('.kst-builtins')).toContainText('Certainty of research facts');
        await expect(dlg(page).locator('.kst-builtins')).toContainText('Directions and queue');
        // No AI checks yet: the research without `health.ai` says so, the update with the terminal mark.
        await expect(dlg(page).locator('[data-kdlg-sec="ai"]')).toContainText('cannot run AI checks yet');
        await expect(dlg(page).locator('[data-kdlg="update"] .research-open-mark')).toHaveCount(1);
        await expect(dlg(page)).not.toContainText(/validat/i);

        await dlg(page).locator('[data-kdlg="go"]').click();
        await expect(dlg(page)).toHaveCount(0);
        await expect(report(page)).toBeVisible();
        expect(asked).toEqual(['tree']);
        const builtins = section(page, 'builtins');
        await expect(builtins.locator('[data-src="r-confirm"] .kst-src-v')).toHaveText('3 facts to confirm');
        await expect(builtins.locator('[data-src="r-lines"] .kst-src-v')).toHaveText('2 directions, 1 stuck · queue 1 open, 0 parked');
        await expect(builtins.locator('[data-src="r-decide"] .kst-src-v')).toHaveText('2 waiting');
        await expect(builtins.locator('.kst-src-why')).toHaveCount(0);
        const steps = section(page, 'steps');
        await expect(steps.locator('.kst-step[data-step="line-stuck"]')).toBeVisible();
        await expect(steps.locator('.kst-step[data-step="decide"]')).toBeVisible();
        // The line's work: its agent in the research's terminal (AI badge + the terminal mark), as the line's own "Work on it".
        const work = steps.locator('.kst-step[data-step="line-stuck"] [data-kst="step"]');
        await expect(work.locator('.research-ai-badge')).toHaveCount(1);
        await work.click();
        await expect.poll(() => launchedLinks(page)).toEqual([expect.stringMatching(/^strom-research:\/\/chat\?.*research=G0001/)]);
    });

    test('without health: no research rows, one sentence why, the bridge not asked', async ({ page }) => {
        await followManaged(page);
        const asked = await routeBuiltin(page);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await expect(dlg(page).locator('.kst-builtins')).not.toContainText('Certainty of research facts');
        await expect(dlg(page).locator('[data-kdlg-sec="builtins"]')).toContainText('come with a newer Strom Research');
        await dlg(page).locator('[data-kdlg="go"]').click();
        await expect(report(page)).toBeVisible();
        await expect(section(page, 'builtins').locator('[data-src^="r-"]')).toHaveCount(0);
        await expect(section(page, 'builtins').locator('.kst-src-why')).toHaveText('The research’s own checks come with a newer Strom Research.');
        expect(asked).toEqual([]);
    });

    test('the entries: a person\'s menu and a line\'s ⋯ open the choice with their scope', async ({ page }) => {
        await followManaged(page, { features: ['health'] });
        const asked = await routeBuiltin(page);
        // A person's menu: "Check this person…", no mark.
        await card(page, 'Jan').locator('.name').click();
        const item = page.locator('.context-menu [data-action="health-person"]');
        await expect(item).toHaveText(/Check this person…/);
        await expect(item.locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        await item.click();
        await expect(dlg(page).locator('[data-scope="person"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(dlg(page).locator('[data-scope="person"]')).toContainText('Jan');
        await dlg(page).locator('[data-kdlg="go"]').click();
        await expect(report(page).locator('.kst-sub')).toContainText('Jan');
        await expect.poll(() => asked).toEqual(['person:P0012']);
        await page.keyboard.press('Escape');
        await expect(report(page)).toHaveCount(0);

        // The person's page (spec 184 §4): "Person check · {day} · {steps}", its report and a new check, the app's window only.
        const kept = await page.evaluate(() => (window.Strom.DataManager.getData().healthReports ?? []).length);
        const openPage = () => page.evaluate(() => {
            const S = window.Strom;
            const p = Object.values(S.DataManager.getData().persons).find(x => (x as { refn?: string }).refn === 'P0012') as { id: string };
            S.UI.showPersonPage(p.id as never);
        });
        await openPage();
        await page.locator('#person-page-modal [data-pp-toggle="research"]').click();
        const row = page.locator('#person-page-modal .pp-health');
        await expect(row.locator('.pp-health-t')).toHaveText('Person check');
        await expect(row.locator('.pp-health-last')).toHaveText(/^· 28 Nov · \d+ suggested steps?$/);
        await expect(row.locator('[data-pp-action="health:check"]')).toHaveText('Check again…');
        await expect(row.locator('.kst-dot')).toHaveCount(0);
        // Report › opens the kept report, no new check.
        await row.locator('[data-pp-action="health:open"]').click();
        await expect(page.locator('#person-page-modal')).toHaveCount(0);
        await expect(report(page).locator('.kst-rep[aria-current="true"] .kst-rep-scope')).toContainText('Jan');
        expect(await page.evaluate(() => (window.Strom.DataManager.getData().healthReports ?? []).length)).toBe(kept);
        expect(asked).toEqual(['person:P0012']);
        await page.keyboard.press('Escape');
        await expect(report(page)).toHaveCount(0);
        // The card's menu now opens that report too.
        await card(page, 'Jan').locator('.name').click();
        await expect(page.locator('.context-menu [data-action="health-person"]')).toHaveCount(0);
        await page.locator('.context-menu [data-action="health-person-report"]').click();
        await expect(report(page).locator('.kst-rep[aria-current="true"] .kst-rep-scope')).toContainText('Jan');
        expect(await page.evaluate(() => (window.Strom.DataManager.getData().healthReports ?? []).length)).toBe(kept);
        await page.keyboard.press('Escape');
        await expect(report(page)).toHaveCount(0);

        // A line's ⋯: "Check the direction…".
        await openOverview(page);
        await directionRow(page, 'G0001').locator('.research-direction__more').click();
        await page.locator('#live-direction-menu [data-do="health"]').click();
        await expect(overview(page)).toBeVisible();
        await expect(dlg(page).locator('[data-scope="line"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(dlg(page).locator('[data-scope="line"]')).toContainText('Předci: Jan Fíšek');
        await dlg(page).locator('[data-kdlg="go"]').click();
        await expect(report(page).locator('.kst-sub')).toContainText('direction Předci: Jan Fíšek');
        await expect.poll(() => asked.at(-1)).toBe('line:G0001');
    });

    test('a line\'s ⋯ opens its kept report without a new check, the dot on the ⋯ until it is read, AI running in its row (spec 184 §5)', async ({ page }) => {
        await followManaged(page, { features: ['health'] });
        const asked = await routeBuiltin(page);
        const scope = { kind: 'line', id: 'G0001', name: 'Předci: Jan Fíšek' };
        await page.evaluate((scope) => window.Strom.UI.openTreeHealthReport({ scope: scope as never }), scope);
        await expect(report(page)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(report(page)).toHaveCount(0);
        const kept = () => page.evaluate(() => (window.Strom.DataManager.getData().healthReports ?? []) as Array<{ id: string; readAt?: string }>);
        const [line] = await kept();
        await page.evaluate((id) => {
            const S = window.Strom;
            S.DataManager.updateHealthReport(S.DataManager.getCurrentTreeId() as never, id, { aiRun: 'C0001', aiState: 'done', aiNew: 2, aiOpen: 2, readAt: undefined });
        }, line.id);

        await openOverview(page);
        const more = directionRow(page, 'G0001').locator('.research-direction__more');
        await expect(more.locator('.kst-dot.on-btn')).toBeVisible();
        await expect(directionRow(page, 'G0002').locator('.research-direction__more .kst-dot')).toHaveCount(0);
        await more.click();
        const item = page.locator('#live-direction-menu [data-do="health-report"]');
        await expect(item).toHaveText('Direction check report ›');
        await expect(item.locator('.kst-dot')).toBeVisible();
        await expect(page.locator('#live-direction-menu [data-do="health"]')).toHaveText('Check the direction…');
        await item.click();
        await expect(report(page).locator('.kst-rep[aria-current="true"] .kst-rep-scope')).toContainText('Předci: Jan Fíšek');
        await expect.poll(async () => (await kept())[0].readAt).toBeTruthy();
        expect(await kept()).toHaveLength(1);
        expect(asked).toEqual(['line:G0001']);
        await page.keyboard.press('Escape');
        await expect(report(page)).toHaveCount(0);
        await expect(more.locator('.kst-dot')).toHaveCount(0);

        // An AI check of the line running: "AI running", faint, in its row.
        await page.evaluate((id) => {
            const S = window.Strom;
            S.DataManager.updateHealthReport(S.DataManager.getCurrentTreeId() as never, id, { aiRun: 'C0002', aiState: 'running' });
        }, line.id);
        await page.keyboard.press('Escape');
        await openOverview(page);
        await expect(directionRow(page, 'G0001').locator('.research-direction__health')).toHaveText('AI running');
        await expect(directionRow(page, 'G0002').locator('.research-direction__health')).toHaveCount(0);
    });
});
