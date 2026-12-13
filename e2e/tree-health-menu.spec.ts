import { test, expect, type Page, type Locator } from '@playwright/test';
import { openApp, card } from './helpers.js';

/**
 * The ways into the tree check (spec 184 §2, §11): the menu's "Tree check" opens the report D2 picks (a
 * finished AI check with unread findings first, else the newest of the whole tree, else the newest of any
 * scope), "Check the tree…" while there is none; the dot of unread AI findings on Actions, on "Tree: …",
 * on the row itself and on the phone's More, gone once that report was opened; the Tree overview's row of
 * the check (the scope of its last report, "Reports ›").
 */

type P = Record<string, unknown>;

/** The Lhoták family (invented, as e2e/tree-health.spec.ts): an error, a warning and two leads. */
function lhotak(): { persons: Record<string, P>; partnerships: Record<string, P> } {
    const person = (id: string, firstName: string, lastName: string, gender: 'male' | 'female', extra: P = {}): P => ({
        id, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra,
    });
    return {
        persons: {
            vaclav: person('vaclav', 'Václav', 'Lhoták', 'male', { birthDate: '1850', deathDate: '1840', birthPlace: 'Čapkov' }),
            marie: person('marie', 'Marie', 'Lhotáková', 'female', {
                birthDate: '1825', deathDate: '1881', birthPlace: 'Capkov', events: [{ id: 'e_marie', type: 'residence', date: '1890' }],
            }),
            jan1: person('jan1', 'Jan', 'Lhoták', 'male', { birthDate: '1852', birthPlace: 'Čapkov' }),
            jan2: person('jan2', 'Jan', 'Lhoták', 'male', { birthDate: '1852' }),
        },
        partnerships: {},
    };
}

async function importTree(page: Page, name = 'Lhoták'): Promise<string> {
    return page.evaluate(async ({ data, name }) => {
        const S = window.Strom;
        const id = await S.DataManager.importAsNewTree(data as never, name);
        S.UI.updateTreeSwitcher?.();
        await S.TreeRenderer.renderAsync();
        return id as string;
    }, { data: lhotak(), name });
}

const report = (page: Page): Locator => page.locator('#tree-health-modal');
const stored = (page: Page) => page.evaluate(() => (window.Strom.DataManager.getData().healthReports ?? []) as Array<{ id: string; scope: { kind: string }; readAt?: string }>);

/** Check one person (a report of that scope kept with the tree), then back to the tree. */
async function checkPerson(page: Page, treeId: string, id: string): Promise<void> {
    await page.evaluate(({ treeId, id }) => window.Strom.UI.openTreeHealthReport({ treeId: treeId as never, scope: { kind: 'person', id } }), { treeId, id });
    await expect(report(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(report(page)).toHaveCount(0);
}

/** A finished AI run of the report with findings nobody has read yet (as the research would leave it). */
async function aiDone(page: Page, treeId: string, reportId: string, news: number): Promise<void> {
    await page.evaluate(({ treeId, reportId, news }) => {
        window.Strom.DataManager.updateHealthReport(treeId as never, reportId, { aiRun: 'run-1', aiState: 'done', aiNew: news, aiOpen: news, readAt: undefined });
    }, { treeId, reportId, news });
}

async function openTreeRows(page: Page): Promise<Locator> {
    await page.locator('.actions-menu-btn').click();
    await page.locator('#actions-tree-row').hover();
    const submenu = page.locator('#actions-tree-submenu');
    await expect(submenu).toBeVisible();
    return submenu;
}

test.describe('tree check: the ways in', () => {
    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-11-28T10:42:00'));
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
    });

    test('only a person checked: the menu opens that report, the overview says its scope, no new check', async ({ page }) => {
        const treeId = await importTree(page);
        await checkPerson(page, treeId, 'vaclav');
        expect(await stored(page)).toHaveLength(1);

        const submenu = await openTreeRows(page);
        const row = submenu.locator('[data-action="health"]');
        await expect(row).toHaveText('Tree check');
        await row.click();
        await expect(report(page).locator('.kst-rep[aria-current="true"] .kst-rep-scope')).toHaveText('Person Václav Lhoták');
        await page.keyboard.press('Escape');
        expect(await stored(page)).toHaveLength(1);

        // Tree overview › Data quality: the last report's day, its scope and steps; Reports › and a new check.
        await page.evaluate((id) => window.Strom.UI.showTreeOverview(id as never, { section: 'quality' }), treeId);
        const check = page.locator('#tree-overview-modal .tov-block[data-block="check"]');
        await expect(check.locator('.kst-qrow-state')).toHaveText(/^Last 28 Nov · person Václav Lhoták · \d+ recommended steps?$/);
        await expect(check.locator('[data-tov="health-report"]')).toHaveText('Reports ›');
        await expect(check.locator('[data-tov="health"]')).toHaveAccessibleName('Check the tree…');
        await check.locator('[data-tov="health-report"]').click();
        await expect(report(page).locator('.kst-rep[aria-current="true"] .kst-rep-scope')).toHaveText('Person Václav Lhoták');
        expect(await stored(page)).toHaveLength(1);
    });

    test('a finished AI check with new findings: the dot on Actions, Tree: …, the row and the overview until it is opened', async ({ page }) => {
        const treeId = await importTree(page);
        await checkPerson(page, treeId, 'vaclav');
        const [kept] = await stored(page);
        await aiDone(page, treeId, kept.id, 3);

        await expect(page.locator('.actions-menu-btn > .kst-dot.on-btn')).toBeVisible();
        const submenu = await openTreeRows(page);
        await expect(page.locator('#actions-tree-row > .kst-dot')).toBeVisible();
        const row = submenu.locator('[data-action="health"]');
        await expect(row.locator('.kst-dot')).toBeVisible();
        await expect(row.locator('.actions-tree-value')).toHaveText('1');
        await expect(row).toHaveAttribute('title', 'Finished AI checks with new findings: 1');
        await page.keyboard.press('Escape');

        await page.evaluate((id) => window.Strom.UI.showTreeOverview(id as never, { section: 'quality' }), treeId);
        const check = page.locator('#tree-overview-modal .tov-block[data-block="check"]');
        await expect(check.locator('.kst-qrow-ai')).toHaveText('AI check done · 3 new findings');
        await expect(check.locator('.kst-qrow-ai .kst-dot')).toBeVisible();
        await page.keyboard.press('Escape');

        // Opened from the menu: read, every dot gone.
        await (await openTreeRows(page)).locator('[data-action="health"]').click();
        await expect(report(page)).toBeVisible();
        await expect.poll(async () => (await stored(page))[0].readAt).toBeTruthy();
        await page.keyboard.press('Escape');
        await expect(page.locator('.actions-menu-btn > .kst-dot')).toHaveCount(0);
        const again = await openTreeRows(page);
        await expect(page.locator('#actions-tree-row > .kst-dot')).toHaveCount(0);
        await expect(again.locator('[data-action="health"] .kst-dot')).toHaveCount(0);
        await expect(again.locator('[data-action="health"] .actions-tree-value')).toHaveCount(0);
    });

    test('an AI check running: "running" in the row, no dot', async ({ page }) => {
        const treeId = await importTree(page);
        await checkPerson(page, treeId, 'vaclav');
        const [kept] = await stored(page);
        await page.evaluate(({ treeId, id }) => window.Strom.DataManager.updateHealthReport(treeId as never, id, { aiRun: 'run-1', aiState: 'running' }), { treeId, id: kept.id });
        const submenu = await openTreeRows(page);
        const row = submenu.locator('[data-action="health"]');
        await expect(row.locator('.actions-tree-value')).toHaveText('running');
        await expect(row.locator('.kst-dot')).toHaveCount(0);
        await expect(page.locator('.actions-menu-btn > .kst-dot')).toHaveCount(0);
    });

    test('view mode: Tree check only with a kept report, opened to read', async ({ page }) => {
        const treeId = await importTree(page);
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-browse-row').click();
        await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
        await page.locator('.actions-menu-btn').click();
        await expect(page.locator('#actions-view-overview-row')).toBeVisible();
        await expect(page.locator('#actions-view-health-row')).toBeHidden();
        await page.keyboard.press('Escape');
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-browse-row').click();
        await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);

        await checkPerson(page, treeId, 'vaclav');
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-browse-row').click();
        await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
        await page.locator('.actions-menu-btn').click();
        const row = page.locator('#actions-view-health-row');
        await expect(row).toHaveText('Tree check');
        await row.click();
        await expect(report(page).locator('.kst-rep[aria-current="true"] .kst-rep-scope')).toHaveText('Person Václav Lhoták');
        expect(await stored(page)).toHaveLength(1);
    });
});

test.describe('tree check: a person', () => {
    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-11-28T10:42:00'));
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
    });

    const personPage = async (page: Page, id: string): Promise<Locator> => {
        await page.evaluate((id) => window.Strom.UI.showPersonPage(id as never), id);
        const modal = page.locator('#person-page-modal');
        await expect(modal).toBeVisible();
        return modal;
    };

    test('the page and the card open the kept report without a new check, the dot until it is read, view mode only Report ›', async ({ page }) => {
        const treeId = await importTree(page);
        await checkPerson(page, treeId, 'vaclav');
        const [kept] = await stored(page);
        await aiDone(page, treeId, kept.id, 3);

        // No research: the row is there for the kept report, no new check (spec 184 §4).
        let modal = await personPage(page, 'vaclav');
        let row = modal.locator('.pp-health');
        await expect(row.locator('.kst-dot')).toBeVisible();
        await expect(row.locator('.pp-health-t')).toHaveText('Person check');
        await expect(row.locator('.pp-health-last')).toHaveText('· done · 3 new findings');
        await expect(row.locator('[data-pp-action="health:open"]')).toHaveText('Report ›');
        await expect(row.locator('[data-pp-action="health:check"]')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(modal).toHaveCount(0);
        // A person without a report and nothing to check with: no row.
        modal = await personPage(page, 'marie');
        await expect(modal.locator('.pp-health')).toHaveCount(0);
        await page.keyboard.press('Escape');

        // The card's menu: the report with its dot; opened, read.
        await card(page, 'Václav').locator('.name').click();
        const item = page.locator('.context-menu [data-action="health-person-report"]');
        await expect(item.locator('.menu-act-text')).toHaveText('Person check report ›');
        await expect(item.locator('.kst-dot')).toBeVisible();
        await expect(page.locator('.context-menu [data-action="health-person"]')).toHaveCount(0);
        await item.click();
        await expect(report(page).locator('.kst-rep[aria-current="true"] .kst-rep-scope')).toHaveText('Person Václav Lhoták');
        await expect.poll(async () => (await stored(page))[0].readAt).toBeTruthy();
        expect(await stored(page)).toHaveLength(1);
        await page.keyboard.press('Escape');
        await expect(report(page)).toHaveCount(0);

        modal = await personPage(page, 'vaclav');
        row = modal.locator('.pp-health');
        // Read: the section folded again (it opened for the dot only).
        await expect(row).toBeHidden();
        await modal.locator('[data-pp-toggle="research"]').click();
        await expect(row.locator('.kst-dot')).toHaveCount(0);
        await expect(row.locator('.pp-health-last')).toHaveText(/^· 28 Nov · \d+ suggested steps?$/);
        await row.locator('[data-pp-action="health:open"]').click();
        await expect(modal).toHaveCount(0);
        await expect(report(page).locator('.kst-rep[aria-current="true"] .kst-rep-scope')).toHaveText('Person Václav Lhoták');
        expect(await stored(page)).toHaveLength(1);
        await page.keyboard.press('Escape');

        // View mode: still only Report ›.
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-browse-row').click();
        await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
        modal = await personPage(page, 'vaclav');
        row = modal.locator('.pp-health');
        await modal.locator('[data-pp-toggle="research"]').click();
        await expect(row.locator('[data-pp-action="health:open"]')).toBeVisible();
        await expect(row.locator('[data-pp-action="health:open"]')).toHaveText('Report ›');
        await expect(row.locator('[data-pp-action="health:check"]')).toHaveCount(0);
    });

    test('an AI check of the person waiting or running: its state, only Report ›', async ({ page }) => {
        const treeId = await importTree(page);
        await checkPerson(page, treeId, 'vaclav');
        const [kept] = await stored(page);
        await page.evaluate(({ treeId, id }) => window.Strom.DataManager.updateHealthReport(treeId as never, id, { aiRun: 'run-1', aiState: 'queued' }), { treeId, id: kept.id });
        let modal = await personPage(page, 'vaclav');
        await expect(modal.locator('.pp-health-last')).toHaveText('· AI waiting');
        await expect(modal.locator('.pp-health .pp-act')).toHaveText(['Report ›']);
        await page.keyboard.press('Escape');
        await page.evaluate(({ treeId, id }) => window.Strom.DataManager.updateHealthReport(treeId as never, id, { aiState: 'running' }), { treeId, id: kept.id });
        modal = await personPage(page, 'vaclav');
        await expect(modal.locator('.pp-health-last')).toHaveText('· AI running');
        await expect(modal.locator('.pp-health .pp-act')).toHaveText(['Report ›']);
    });
});

test('phone: the tree check in Tree actions with its dot and count, the dot on More', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-11-28T10:42:00'));
    await openApp(page);
    const treeId = await importTree(page);
    await checkPerson(page, treeId, 'vaclav');
    const [kept] = await stored(page);
    await aiDone(page, treeId, kept.id, 2);

    await expect(page.locator('#bb-view-more .bottom-bar-icon-wrap > .kst-dot.on-btn')).toBeVisible();
    await page.locator('#bb-view-more').click();
    const more = page.locator('.bottom-sheet-tree-row');
    await expect(more.locator('.kst-dot')).toBeVisible();
    await more.click();
    const sheet = page.locator('.bottom-sheet-tree-actions');
    const row = sheet.locator('.tree-actions-row[data-action="health"]');
    await expect(row.locator('.bottom-sheet-label')).toHaveText('Tree check');
    await expect(row.locator('.kst-dot')).toBeVisible();
    await expect(row.locator('.tree-actions-value')).toHaveText('1');
    expect(Math.round((await row.boundingBox())!.height)).toBeGreaterThanOrEqual(48);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await row.click();
    await expect(report(page)).toBeVisible();
    await expect.poll(async () => (await stored(page))[0].readAt).toBeTruthy();
    await expect(page.locator('#bb-view-more .kst-dot')).toHaveCount(0);
    await context.close();
});
