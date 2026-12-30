import { test, expect, type Page, type Locator } from '@playwright/test';
import { openApp, createFirstPerson } from './helpers.js';

/**
 * The tree check (spec 091, the built-in part): one report window in place
 * of the tree validation dialog and the data check after an import. It opens
 * from Data quality (its row and the former validation entries), from the
 * Table, after a JSON import (no window when nothing turned up, a toast with
 * "Report ›"), keeps the report with the tree and compares with the last one.
 */

type P = Record<string, unknown>;

/**
 * The Lhoták family (invented): Václav died before he was born (an error),
 * Marie has a residence after her death (a warning), two Jan Lhoták born the
 * same year (a lead) and Čapkov written two ways (a lead).
 */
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

async function importTree(page: Page, data: { persons: Record<string, P>; partnerships: Record<string, P> }, name = 'Lhoták'): Promise<string> {
    return page.evaluate(async ({ data, name }) => {
        const S = window.Strom;
        const id = await S.DataManager.importAsNewTree(data as never, name);
        S.UI.updateTreeSwitcher?.();
        await S.TreeRenderer.renderAsync();
        return id as string;
    }, { data, name });
}

async function openOverview(page: Page, treeId: string, opts?: Record<string, unknown>): Promise<Locator> {
    await page.evaluate(({ treeId, opts }) => window.Strom.UI.showTreeOverview(treeId, opts), { treeId, opts });
    const dialog = page.locator('#tree-overview-modal');
    await expect(dialog).toBeVisible();
    return dialog;
}

const report = (page: Page): Locator => page.locator('#tree-health-modal');
const section = (page: Page, id: string): Locator => report(page).locator(`[data-kst-sec="${id}"]`);
const stored = (page: Page) => page.evaluate(() => (window.Strom.DataManager.getData().healthReports ?? []) as Array<Record<string, unknown>>);
/** Greyed buttons of the report without a visible sentence next to them (spec 184 §6: never one). */
const lonelyGreyed = (page: Page): Promise<number> => report(page).evaluate(el => [...el.querySelectorAll('button[disabled]:not([aria-busy]), [aria-disabled="true"]')]
    .filter(b => { const hint = b.closest('.tov-disabled-wrap')?.querySelector<HTMLElement>('.tov-disabled-hint'); return !hint || hint.offsetParent === null; }).length);

test.describe('tree check: the report', () => {
    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-11-28T10:42:00'));
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
    });

    test('Data quality: the row, the check, the report kept with the tree, back to the overview', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        const overview = await openOverview(page, treeId, { section: 'quality' });
        const row = overview.locator('.tov-block[data-block="check"]');
        await expect(row.locator('.kst-qrow-state')).toHaveText('No report yet');
        // Spec 184 §1: one form of the counts, the leads never added (head, row, card, Summary, section, Data issues).
        const COUNTS = '1 error, 1 to check · 2 leads';
        const quality = overview.locator('.tov-sec[data-section="quality"]');
        await expect(quality.locator('.tov-sec-head .tov-sum')).toHaveText(new RegExp(`^${COUNTS}( · |$)`));
        await expect(quality.locator('[data-block="errors"] .tov-block-title')).toHaveText('Data issues');
        await expect(quality.locator('[data-block="errors"] .tov-summary')).toHaveText(COUNTS);
        await expect(overview.locator('.tov-card--error')).toContainText(`${COUNTS} (e.g. Death date is before birth date)`);
        await expect(quality.locator('.tov-findings, .tov-more, .tov-leads')).toHaveCount(0);
        await expect(quality.locator('[data-block="actions"] [data-tov="validation"]')).toHaveCount(0);
        await expect(row.locator('[data-tov="health-report"]')).toHaveCount(0);

        await row.locator('[data-tov="health"]').click();
        // The choice first (§2): the whole tree, the built-in checks, no AI without a research.
        const choice = page.locator('#tree-health-dlg');
        await expect(choice).toBeVisible();
        await expect(choice.locator('[data-scope="tree"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(choice.locator('[data-scope="line"]')).toHaveCount(0);
        await expect(choice.locator('[data-kdlg-sec="ai"]')).toContainText('AI checks work with a tree linked to Strom Research.');
        await choice.locator('[data-kdlg="go"]').click();
        await expect(choice).toHaveCount(0);
        const win = report(page);
        await expect(win).toBeVisible();
        await expect(win.locator('.stv-title')).toHaveText('Tree check');
        await expect(win.locator('.kst-sub')).toContainText('Lhoták · whole tree');
        await expect(win.locator('.kst-sub')).toContainText(' · built-in');
        // The sections' list with their counts; the Data issues hold the former dialog.
        await expect(win.locator('.stv-topic')).toHaveCount(7);
        // The number of the section: errors and what to check (the leads are not errors).
        await expect(win.locator('.stv-topic[data-kst-topic="errors"] .stv-topic-n')).toHaveText('2');
        await expect(win.locator('.kst-nums .kst-counts')).toHaveText(COUNTS);
        await expect(section(page, 'errors').locator('.tov-sum')).toHaveText(COUNTS);
        await expect(win.locator('#health-errors .vq-summary-text')).toHaveText(COUNTS);
        await expect(win.locator('#health-errors .kst-filter [data-filter="all"]')).toHaveText('All');
        // Steps: the errors first (no backup step: a new tree), then the people without a source.
        const steps = section(page, 'steps').locator('.kst-step');
        await expect(steps.first()).toHaveAttribute('data-step', 'errors');
        await expect(steps.first().locator('.kst-step-t')).toHaveText('1 error in the data');
        await expect(section(page, 'steps').locator('.kst-step[data-step="noSource"] .kst-step-t')).toHaveText('4 people without a source');
        // Built-in checks: one row per source.
        await expect(section(page, 'builtins').locator('.kst-src > div')).toHaveCount(6);
        await expect(section(page, 'compare')).toContainText('This is the first check.');
        // Spec 184 §3: one sentence in the footer; the list of reports holds the one report, selected.
        await expect(win.locator('.stv-foot-what')).toHaveText('Reports are kept in the tree’s data (backup and JSON); the last two of each scope.');
        await expect(win.locator('.kst-rep')).toHaveCount(1);
        await expect(win.locator('.kst-rep').first()).toHaveAttribute('aria-current', 'true');
        await expect(win.locator('.kst-rep .kst-rep-t')).toHaveText('Whole tree');
        await expect(win.locator('.kst-rep .kst-rep-m')).toHaveText('28 Nov 10:42 · built-in');
        // Spec 184 §6: the Summary starts with the first step and its action.
        await expect(section(page, 'summary').locator('.kst-first')).toHaveText(/^First: 1 error in the data\s*Show errors$/);
        await section(page, 'summary').locator('.kst-first [data-kst="step"]').click();
        await expect(section(page, 'errors').locator('.tov-sec-body')).toBeVisible();

        const kept = await stored(page);
        expect(kept).toHaveLength(1);
        expect(kept[0].scope).toEqual({ kind: 'tree' });
        expect(kept[0].errors).toEqual({ errors: 1, warnings: 1, traces: 2 });

        // A plain close: the overview again, its row with the last run.
        await win.locator('.stv-foot-close').click();
        await expect(win).toHaveCount(0);
        await expect(overview).toBeVisible();
        await page.evaluate((id) => { window.Strom.UI.closeTreeOverview(); return window.Strom.UI.showTreeOverview(id, { section: 'quality' }); }, treeId);
        await expect(row.locator('.kst-qrow-state')).toHaveText(/^Last 28 Nov · whole tree · \d+ recommended steps?$/);
        await expect(row.locator('[data-tov="health-report"]')).toBeVisible();
    });

    test('the choice\'s "?" without a research: Built-in checks → A5.1.3, AI checks → A5.1.6, last on their row, also at 390', async ({ page }) => {
        await importTree(page, lhotak());
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        const choice = page.locator('#tree-health-dlg');
        for (const [sec, rule, title] of [['builtins', 'A5.1.3', 'Built-in checks'], ['ai', 'A5.1.6', 'AI checks in the choice']] as const) {
            const head = choice.locator(`[data-kdlg-sec="${sec}"] > .kst-sec-h`);
            const mark = head.locator('> .help-mark');
            await expect(mark).toHaveCount(1);
            await expect(mark).toHaveAttribute('title', `How it works: ${title} (${rule})`);
            expect(await head.evaluate(el => el.lastElementChild?.classList.contains('help-mark'))).toBe(true);
            await mark.click();
            await expect(page.locator(`.help-rule[data-rule="${rule}"]`)).toHaveClass(/is-target/);
            await page.keyboard.press('Escape');
            await expect(page.locator('.help-overlay')).toHaveCount(0);
            await expect(choice).toBeVisible();
            await expect(mark).toBeFocused();
        }
        // A phone's width: both marks shown, inside the window, at the right of their heading.
        await page.setViewportSize({ width: 390, height: 800 });
        for (const sec of ['builtins', 'ai']) {
            const mark = choice.locator(`[data-kdlg-sec="${sec}"] > .kst-sec-h > .help-mark`);
            await expect(mark).toBeVisible();
            const [m, c] = await Promise.all([mark.boundingBox(), choice.locator('.modal-content').boundingBox()]);
            expect(m!.x + m!.width).toBeLessThanOrEqual(c!.x + c!.width);
        }
        expect(await choice.locator('.modal-content').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    });

    test('a second check compares with the first; only the last two are kept', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        await expect(report(page)).toBeVisible();
        // Fix the error, check again from the header.
        await page.evaluate(() => {
            const S = window.Strom;
            S.DataManager.updatePerson('vaclav' as never, { deathDate: '1900' } as never);
        });
        await report(page).locator('.kst-head-acts [data-kst="again"]').click();
        // "Check again…" opens the choice over the report, its scope chosen.
        await expect(page.locator('#tree-health-dlg [data-scope="tree"]')).toHaveAttribute('aria-pressed', 'true');
        await page.locator('#tree-health-dlg [data-kdlg="go"]').click();
        await expect(section(page, 'compare').locator('.tov-sum')).toHaveText('28 Nov');
        await expect(section(page, 'compare')).toContainText('errors 1 → 0');
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        expect(await stored(page)).toHaveLength(2);
    });

    test('the list of reports: an older one read with its row, Open the current one, its data issues not kept', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        await expect(report(page).locator('[data-kst="older"]')).toHaveCount(0);
        await page.evaluate(() => window.Strom.DataManager.updatePerson('vaclav' as never, { deathDate: '1900' } as never));
        // A second check later that day: the rows say their times, newest first, the older one tagged.
        await page.clock.setFixedTime(new Date('2026-11-28T14:05:00'));
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        const rows = report(page).locator('.kst-rep');
        await expect(rows).toHaveCount(2);
        await expect(rows.first()).toHaveAttribute('aria-current', 'true');
        await expect(rows.first().locator('.kst-rep-m')).toHaveText('28 Nov 14:05 · built-in');
        await expect(rows.first().locator('.kst-tag')).toHaveCount(0);
        await expect(rows.nth(1).locator('.kst-rep-t')).toHaveText('Whole treeolder');
        await expect(rows.nth(1).locator('.kst-rep-s')).toHaveText(/^\d+ suggested steps?$/);
        await rows.nth(1).click();
        // An older report (§6): one row with two actions above the sections, its steps without buttons.
        const ro = report(page).locator('.kst-ro-older');
        await expect(ro).toContainText('Older report from 28 Nov, read only. The steps and their actions are in the current report.');
        await expect(ro.locator('[data-kst="current"]')).toHaveText('Open the current one');
        await expect(ro.locator('[data-kst="again"]')).toHaveText('Check again…');
        await expect(section(page, 'steps').locator('.kst-step')).not.toHaveCount(0);
        await expect(section(page, 'steps').locator('[data-kst="step"]')).toHaveCount(0);
        await expect(section(page, 'summary').locator('.kst-first [data-kst="step"]')).toHaveCount(0);
        await expect(section(page, 'errors')).toContainText('The data issues of an older report are not kept');
        await expect(report(page).locator('#health-errors')).toHaveCount(0);
        await expect(report(page).locator('.kst-rep').nth(1)).toHaveAttribute('aria-current', 'true');
        // "Open the current one": the newest report of the scope.
        await ro.locator('[data-kst="current"]').click();
        await expect(report(page).locator('.kst-ro-older')).toHaveCount(0);
        await expect(report(page).locator('.kst-rep').first()).toHaveAttribute('aria-current', 'true');
    });

    test('no greyed button without its sentence; Places says it changes the data, Show errors says nothing', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        // An editable tree (spec 184 §7): what a step's button makes elsewhere, said under it; showing makes nothing.
        const places = section(page, 'steps').locator('.kst-step[data-step="places"]');
        await expect(places.locator('[data-kst="step"]')).toBeEnabled();
        await expect(places.locator('.kst-effect')).toHaveText('Changes the tree’s data; can be undone.');
        await expect(section(page, 'steps').locator('.kst-step[data-step="parts"] .kst-effect')).toHaveText('Changes the tree’s data; can be undone.');
        await expect(section(page, 'steps').locator('.kst-step[data-step="errors"] .kst-effect')).toHaveCount(0);
        await expect(section(page, 'steps').locator('.kst-step[data-step="noSource"] .kst-effect')).toHaveCount(0);
        expect(await lonelyGreyed(page)).toBe(0);
    });

    test('browse mode: a kept report opens read only, no new check; its greyed steps say why', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        const kept = await stored(page);
        await page.keyboard.press('Escape');
        await expect(report(page)).toHaveCount(0);
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-browse-row').click();
        await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
        // A new check does not run (spec 153 §4).
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        await expect(report(page)).toHaveCount(0);
        // The kept report (spec 184 §11): read only, no Check… nor Check again…, the reason above the sections.
        await page.evaluate(({ id, rep }) => window.Strom.UI.openTreeHealthReport({ treeId: id, reportId: rep }), { id: treeId, rep: kept[0].id as string });
        await expect(report(page)).toBeVisible();
        await expect(report(page).locator('.kst-main > .kst-ro')).toHaveText('The tree is read-only: the report can be read, not decided on or started.');
        await expect(report(page).locator('[data-kst="again"], [data-kst="check"]')).toHaveCount(0);
        const places = section(page, 'steps').locator('.kst-step[data-step="places"]');
        await expect(places.locator('[data-kst="step"]')).toBeDisabled();
        await expect(places.locator('.tov-disabled-hint')).toBeVisible();
        await expect(places.locator('.tov-disabled-hint')).toHaveText('The tree is read-only: the report can be read, not decided on or started.');
        await expect(places.locator('.kst-effect')).toHaveCount(0);
        expect(await lonelyGreyed(page)).toBe(0);
        expect(await stored(page)).toEqual(kept);
    });

    test('a person\'s report: only the person\'s steps, the whole tree\'s counted with its link; the tree\'s report does not age it', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id, scope: { kind: 'person', id: 'vaclav' } }), treeId);
        const win = report(page);
        await expect(win.locator('.kst-rep .kst-rep-t')).toHaveText('Person Václav Lhoták');
        // §6: no unconnected parts nor anything else of the whole tree; one line counts them, the tree's report a click away.
        await expect(section(page, 'steps').locator('.kst-step[data-step="parts"]')).toHaveCount(0);
        await expect(win).not.toContainText('Unconnected parts');
        await expect(section(page, 'steps').locator('.kst-tree-line .kst-line-t')).toHaveText(/^Whole-tree steps: [1-9]\d*$/);
        await expect(win.locator('.stv-topic[data-kst-topic="holds"] .stv-topic-n')).toHaveText('–');
        await expect(section(page, 'holds').locator('.kst-block')).toHaveCount(0);
        await expect(section(page, 'holds').locator('[data-kst="tree-report"]')).toHaveText('Whole-tree report ›');
        // No report of the whole tree yet: the link opens the choice with the whole tree.
        await section(page, 'steps').locator('[data-kst="tree-report"]').click();
        const choice = page.locator('#tree-health-dlg');
        await expect(choice.locator('[data-scope="tree"]')).toHaveAttribute('aria-pressed', 'true');
        await page.clock.setFixedTime(new Date('2026-11-28T11:20:00'));
        await choice.locator('[data-kdlg="go"]').click();
        await expect(section(page, 'steps').locator('.kst-step[data-step="parts"]')).toHaveCount(1);
        // The list: the tree's report first; the person's report has no newer one of its own scope, so it is not older.
        const rows = win.locator('.kst-rep');
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(0).locator('.kst-rep-scope')).toHaveText('Whole tree');
        await expect(rows.nth(1).locator('.kst-rep-scope')).toHaveText('Person Václav Lhoták');
        await expect(win.locator('.kst-rep .kst-tag')).toHaveCount(0);
        await rows.nth(1).click();
        await expect(win.locator('.kst-ro-older')).toHaveCount(0);
        await expect(win.locator('.kst-rep').nth(1)).toHaveAttribute('aria-current', 'true');
        // Its link now opens the tree's report itself.
        await section(page, 'steps').locator('[data-kst="tree-report"]').click();
        await expect(win.locator('.kst-rep').nth(0)).toHaveAttribute('aria-current', 'true');
    });

    test('a person\'s report counts the person\'s data issues alike in the Summary, the section head and its body (spec 184 K0.2)', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id, scope: { kind: 'person', id: 'marie' } }), treeId);
        const summary = (await section(page, 'summary').locator('.kst-counts').first().textContent())?.trim();
        expect(summary).toBeTruthy();
        // Not the whole tree's numbers (1 error, 1 to check · 2 leads): Marie's own.
        expect(summary).not.toBe('1 error, 1 to check · 2 leads');
        await expect(section(page, 'errors').locator('.vq-summary-text')).toHaveText(summary!);
        await expect(section(page, 'errors').locator('.vq-filter, .vq-group').filter({ hasText: 'Death date is before birth date' })).toHaveCount(0);
    });

    test('a person deleted: "(no longer in the tree)" in the list, the report opens, the person\'s steps say why instead of a button', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id, scope: { kind: 'person', id: 'vaclav' } }), treeId);
        const rep = (await stored(page))[0].id as string;
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.Strom.DataManager.deletePerson('vaclav' as never));
        await page.evaluate(({ id, rep }) => window.Strom.UI.openTreeHealthReport({ treeId: id, reportId: rep }), { id: treeId, rep });
        const win = report(page);
        await expect(win).toBeVisible();
        await expect(win.locator('.kst-rep .kst-rep-scope')).toHaveText('Person (no longer in the tree)');
        const noSource = section(page, 'steps').locator('.kst-step[data-step="noSource"]');
        await expect(noSource.locator('[data-kst="step"]')).toHaveCount(0);
        await expect(noSource.locator('.tov-disabled-hint')).toHaveText('The person is no longer in the tree.');
        expect(await lonelyGreyed(page)).toBe(0);
    });

    test('Save HTML: one file named by the tree and the day, no buttons in it', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            report(page).locator('[data-kst="save"]').click(),
        ]);
        expect(download.suggestedFilename()).toBe('Tree check – Lhoták – 2026-11-28.html');
        const html = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
        expect(html).toMatch(/^<!doctype html>/);
        expect(html).toContain('<h1>Tree check</h1>');
        expect(html).toContain('1 error in the data');
        expect(html).not.toContain('<button');
        // Data issues by its own template (091): severities, groups, a finding a line, names as text.
        expect(html).toMatch(/<h3 class="kf-sev-h">.*Errors <span class="kf-n">1<\/span><\/h3>/);
        expect(html).toContain('<h4 class="kf-group-h">Death date is before birth date <span class="kf-n">1</span></h4>');
        expect(html).toContain('<span class="kf-name">Václav Lhoták</span> <span class="kf-years">(* 1850, † 1840)</span>');
        expect(html).toContain('Leads that may help the research. Not reported:');
        expect(html).not.toMatch(/href="#"|data-person-id|data-tree-id|<script/);
        await expect(page.locator('.toast', { hasText: 'The report is saved as an HTML file.' })).toBeVisible();
    });

    test('Print and Save HTML: one protected document, the living as Settings name them, the line of mode and count (spec 151 O2, N12)', async ({ page }) => {
        // A print records what it would print instead of a print dialog: the app's window, or the frame's document.
        type Rec = { __printed?: string[] };
        await page.evaluate(() => {
            (window as unknown as Rec).__printed = [];
            window.print = () => { (window as unknown as Rec).__printed!.push('app'); };
        });
        await page.addInitScript(() => {
            if (window === window.top) return;
            window.print = () => { (window.top as unknown as Rec).__printed?.push(document.body.innerHTML); };
        });
        const data = lhotak();
        // Two living people of the same name and year: a lead that names them (invented).
        for (const id of ['zb1', 'zb2']) {
            data.persons[id] = { id, firstName: 'Zbyslava', lastName: 'Kořínková', gender: 'female', birthDate: '1950', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] };
        }
        const treeId = await importTree(page, data);
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        const win = report(page);
        // The window's line says what Print and Save HTML do with them (default Initials).
        await expect(win.locator('.kst-pv')).toHaveText('Print and Save HTML: The output includes 2 living people: Initials + birth year · default from Settings');

        await win.locator('[data-kst="print"]').click();
        const frame = page.locator('iframe#tree-health-print');
        await expect(frame).toHaveCount(1);
        const printed = await frame.evaluate((f: HTMLIFrameElement) => f.srcdoc);
        // The frame's document is printed, never the app's own window.
        await expect.poll(() => page.evaluate(() => (window as unknown as Rec).__printed!.length)).toBe(1);
        const sheet = await page.evaluate(() => (window as unknown as Rec).__printed![0]);
        expect(sheet).not.toBe('app');
        expect(sheet).toContain('Z. K.');
        expect(sheet).not.toContain('Kořínková');

        const [download] = await Promise.all([
            page.waitForEvent('download'),
            win.locator('[data-kst="save"]').click(),
        ]);
        const saved = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
        expect(printed).toBe(saved);
        expect(saved).not.toContain('Kořínková');
        expect(saved).toContain('<span class="kf-name">Z. K.</span>');
        expect(saved).toContain('The output includes <b>2 living people</b>: Initials + birth year');
        expect(saved).toContain('Václav Lhoták');

        // A stricter mode of Settings: the next print and file follow it.
        await page.evaluate(() => window.Strom.SettingsManager.setOutputPrivacy('anonymous'));
        await page.evaluate((id) => { window.Strom.UI.closeTreeHealthReport(); return window.Strom.UI.openTreeHealthReport({ treeId: id }); }, treeId);
        await expect(win.locator('.kst-pv')).toContainText('2 living people: Hide names');
        await win.locator('[data-kst="print"]').click();
        await expect.poll(() => frame.evaluate((f: HTMLIFrameElement) => f.srcdoc)).toContain('<span class="kf-name">Living person</span>');
    });

    test('phone: the header actions under "…", the choice as a sheet', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        await expect(report(page).locator('.kst-head-acts')).toBeHidden();
        await report(page).locator('[data-kst="more"]').click();
        const sheet = page.locator('.bottom-sheet-overlay.active, .bottom-sheet').last();
        await expect(sheet).toContainText('Save HTML');
        await sheet.getByText('Check again…').click();
        const choice = page.locator('#tree-health-dlg .modal');
        await expect(choice).toBeVisible();
        const box = await choice.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(389);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    });

    test('§10 Show in the report: the whole tree\'s report recalculated in place, never a new one; Escape closes', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        const overview = await openOverview(page, treeId, { section: 'quality' });
        const show = overview.locator('[data-block="errors"] [data-tov="validation"]');
        await expect(show).toHaveAccessibleName('Show in the report ›');
        // No report of the whole tree yet: the first click makes one.
        await show.click();
        await expect(report(page)).toBeVisible();
        await expect(report(page).locator('.stv-topic[data-kst-topic="errors"]')).toHaveAttribute('aria-current', 'true');
        await expect(section(page, 'errors').locator('.tov-sec-head')).toHaveAttribute('aria-expanded', 'true');
        const first = await stored(page);
        expect(first).toHaveLength(1);
        expect(first[0].rebuiltAt).toBeUndefined();
        await page.keyboard.press('Escape');
        await expect(report(page)).toHaveCount(0);
        await expect(overview).toBeVisible();

        // A fix, a second click later: the same report, its date kept, the built-in checks counted anew.
        await page.evaluate(() => window.Strom.DataManager.updatePerson('vaclav' as never, { deathDate: '1900' } as never));
        await page.clock.setFixedTime(new Date('2026-11-28T11:05:00'));
        await page.evaluate((id) => { window.Strom.UI.closeTreeOverview(); return window.Strom.UI.showTreeOverview(id, { section: 'quality' }); }, treeId);
        await show.click();
        await expect(report(page)).toBeVisible();
        await expect(report(page).locator('.kst-sub')).toContainText('built-in checks recalculated 11:05');
        await expect(report(page).locator('.kst-nums .kst-counts')).toHaveText('1 to check · 2 leads');
        const second = await stored(page);
        expect(second).toHaveLength(1);
        expect(second[0].id).toBe(first[0].id);
        expect(second[0].at).toBe(first[0].at);
        expect(second[0].rebuiltAt).toBe(new Date('2026-11-28T11:05:00').toISOString());
        expect(second[0].errors).toEqual({ errors: 0, warnings: 1, traces: 2 });
        await page.keyboard.press('Escape');

        // "2 leads ›": the Data issues on the leads, still the one report.
        await overview.locator('[data-tov="validation-leads"]').click();
        await expect(report(page).locator('#health-errors .vq-section[data-section="trace"]')).toBeVisible();
        await expect(report(page).locator('#health-errors .vq-section[data-section="problem"]')).toHaveCount(0);
        expect((await stored(page)).map(r => r.id)).toEqual([first[0].id]);
    });

    test('§10 a person checked, then Show in the report twice: the person\'s report stays the current one', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id, scope: { kind: 'person', id: 'vaclav' } }), treeId);
        await expect(report(page)).toBeVisible();
        const person = (await stored(page))[0];
        expect(person.scope).toEqual({ kind: 'person', id: 'vaclav' });
        await page.keyboard.press('Escape');

        const overview = await openOverview(page, treeId, { section: 'quality' });
        const show = overview.locator('[data-block="errors"] [data-tov="validation"]');
        for (const _ of [1, 2]) {
            await show.click();
            await expect(report(page)).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(report(page)).toHaveCount(0);
        }
        const kept = await stored(page);
        expect(kept).toHaveLength(2);
        expect(kept.filter(r => (r.scope as { kind: string }).kind === 'tree')).toHaveLength(1);
        expect(kept.find(r => r.id === person.id)).toEqual(person);
        // Opened again, it is no older report (no "older" note): the person has no newer one.
        await page.evaluate(({ id, rep }) => window.Strom.UI.openTreeHealthReport({ treeId: id, reportId: rep }), { id: treeId, rep: person.id as string });
        await expect(report(page).locator('.kst-ro-older')).toHaveCount(0);
        await expect(report(page).locator('#health-errors')).toHaveCount(1);
    });

    test('a collapsed section stays collapsed at the next open', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        const head = section(page, 'builtins').locator('.tov-sec-head');
        await head.click();
        await expect(head).toHaveAttribute('aria-expanded', 'false');
        await expect(section(page, 'builtins').locator('.tov-sec-body')).toBeHidden();
        await page.keyboard.press('Escape');
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        await expect(section(page, 'builtins').locator('.tov-sec-head')).toHaveAttribute('aria-expanded', 'false');
        // A section asked for opens anyway.
        await page.keyboard.press('Escape');
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id, section: 'builtins' }), treeId);
        await expect(section(page, 'builtins').locator('.tov-sec-head')).toHaveAttribute('aria-expanded', 'true');
    });

    test('← Back to Tree check (1215): a person\'s link leaves the pill, the person page keeps it, back at the same section and scroll; × another dialog another tree take it away', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 560 });
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        const win = report(page);
        await expect(win).toBeVisible();
        const reportId = (await stored(page))[0].id;
        // Down to the Data issues, scrolled a little further than its head.
        await win.locator('.stv-topic[data-kst-topic="errors"]').click();
        await expect(section(page, 'errors').locator('.tov-sec-body')).toBeVisible();
        // The report's scrolling part (the sections' column).
        const scroll = (by?: number): Promise<number> => win.evaluate((w, by) => {
            let el = w.querySelector('[data-kst-sec]')?.parentElement ?? null;
            while (el && !['auto', 'scroll'].includes(getComputedStyle(el).overflowY)) el = el.parentElement;
            if (!el) return -1;
            if (by) el.scrollTop = Math.min(el.scrollHeight - el.clientHeight, el.scrollTop + by);
            return Math.round(el.scrollTop);
        }, by);
        // The section brought to the top first (in a frame), then 40 px further.
        await expect.poll(() => scroll()).toBeGreaterThan(100);
        const top = await scroll(40);

        await win.locator('#health-errors .validation-person-link').first().click();
        await expect(win).toHaveCount(0);
        const pill = page.locator('#health-back-pill');
        await expect(pill).toBeVisible();
        await expect(pill.locator('.kst-back-go')).toHaveText('← Back to Tree check');
        await expect(pill.locator('.evidence-pill-close')).toHaveAttribute('aria-label', 'Hide the way back');
        const first = await page.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId());
        expect(first).toBeTruthy();
        // On along the way: another person in focus, the person page opened and closed: the pill stays.
        await page.evaluate(() => window.Strom.TreeRenderer.setFocus('jan2' as never));
        await page.evaluate(() => window.Strom.UI.showPersonPage('jan2' as never));
        await expect(page.locator('#person-page-modal')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#person-page-modal')).toBeHidden();
        await expect(pill).toBeVisible();

        // Back: the same report (no new one), the Data issues marked, the scroll as it was; the pill gone.
        await pill.locator('.kst-back-go').click();
        await expect(win).toBeVisible();
        await expect(pill).toHaveCount(0);
        expect((await stored(page)).map(r => r.id)).toEqual([reportId]);
        await expect(win.locator('.stv-topic[data-kst-topic="errors"]')).toHaveAttribute('aria-current', 'true');
        await expect.poll(() => scroll()).toBe(top);

        // × takes it away.
        await win.locator('#health-errors .validation-person-link').first().click();
        await expect(pill).toBeVisible();
        await pill.locator('.evidence-pill-close').click();
        await expect(pill).toHaveCount(0);
        // Another dialog (Settings) takes it away.
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        await win.locator('#health-errors .validation-person-link').first().click();
        await expect(pill).toBeVisible();
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        await expect(pill).toHaveCount(0);
        await page.keyboard.press('Escape');
        // Another tree takes it away.
        const other = await importTree(page, withLongName(), 'Zvonečková');
        await page.evaluate((id) => window.Strom.UI.switchToTree(id as never), treeId);
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        await win.locator('#health-errors .validation-person-link').first().click();
        await expect(pill).toBeVisible();
        await page.evaluate((id) => window.Strom.UI.switchToTree(id as never), other);
        await expect(pill).toHaveCount(0);
    });

    test('no "validation" word in the report or the file dialog', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        await expect(report(page)).not.toContainText(/validat/i);
        await expect(page.locator('#tree-validation-modal')).toHaveCount(0);
        await expect(page.locator('#validation-modal')).toHaveCount(0);
    });
});

/** An invented person with a long name (≈ 30 characters) for the list's rows. */
function withLongName(): ReturnType<typeof lhotak> {
    const data = lhotak();
    data.persons.bohuslava = {
        id: 'bohuslava', firstName: 'Bohuslava', lastName: 'Lhotáková-Zvonečková', gender: 'female', birthDate: '1858',
        isPlaceholder: false, partnerships: [], parentIds: [], childIds: [],
    };
    return data;
}

/** Elements of the report's window wider than their box (none may scroll sideways). */
const sideways = (page: Page): Promise<string[]> => report(page).evaluate(el => [el, ...el.querySelectorAll<HTMLElement>(
    '.modal.kst, .stv-head, .stv-body, .stv-topics, .kst-reps-list, .kst-main, .stv-foot')]
    .filter(x => x.offsetParent !== null || x === el)
    .filter(x => x.scrollWidth > x.clientWidth + 1).map(x => `${x.className || x.id} ${x.scrollWidth}>${x.clientWidth}`));

test.describe('tree check: the phone (390 × 844, touch)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-11-28T10:42:00'));
        await openApp(page);
    });

    test('← Back to Tree check (1215) on the phone: the pill above the bottom bar, clear of the zoom button, back to the report', async ({ page }) => {
        const treeId = await importTree(page, withLongName());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        const win = report(page);
        await section(page, 'errors').scrollIntoViewIfNeeded();
        await win.locator('#health-errors .validation-person-link').first().click();
        await expect(win).toHaveCount(0);
        const pill = page.locator('#health-back-pill');
        await expect(pill).toBeVisible();
        const p = (await pill.boundingBox())!;
        const bar = (await page.locator('#bottom-bar').boundingBox())!;
        expect(p.y + p.height).toBeLessThanOrEqual(bar.y);
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x + p.width).toBeLessThanOrEqual(390);
        const go = (await pill.locator('.kst-back-go').boundingBox())!;
        expect(go.height).toBeGreaterThanOrEqual(44);
        expect(await pill.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await pill.locator('.kst-back-go').tap();
        await expect(win).toBeVisible();
        await expect(win.locator('.modal.kst')).toHaveAttribute('data-view', 'report');
        await expect(pill).toHaveCount(0);
    });

    test('two steps: the report first, ‹ to the list of reports, a row back to its report; nothing sideways', async ({ page }) => {
        const treeId = await importTree(page, withLongName());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id, scope: { kind: 'person', id: 'bohuslava' } }), treeId);
        await page.keyboard.press('Escape');
        await page.clock.setFixedTime(new Date('2026-11-28T11:00:00'));
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        const win = report(page);
        const modal = win.locator('.modal.kst');
        // The report (step 2): ‹ back, the scope as the title, the sections; the list hidden.
        await expect(modal).toHaveAttribute('data-view', 'report');
        const back = win.locator('[data-kst="back"]');
        await expect(back).toBeVisible();
        await expect(back).toHaveAttribute('aria-label', 'Back to Reports');
        await expect(win.locator('.kst-title-scope')).toHaveText('Whole tree');
        await expect(win.locator('.stv-title')).toBeHidden();
        await expect(win.locator('.kst-rep').first()).toBeHidden();
        await expect(section(page, 'summary')).toBeVisible();
        await expect(win.locator('.kst-foot-again')).toBeVisible();
        expect(await sideways(page)).toEqual([]);
        // ⋯: Save HTML and Check again…, no older reports there any more.
        await win.locator('[data-kst="more"]').click();
        const sheet = page.locator('.bottom-sheet-overlay.active, .bottom-sheet').last();
        await expect(sheet).toContainText('Save HTML');
        await expect(sheet).not.toContainText(/older/i);
        await page.keyboard.press('Escape');
        await expect(win).toBeVisible();

        // ‹: the list (step 1), the title "Tree check", the tree under it, Check… in the footer.
        await back.click();
        await expect(modal).toHaveAttribute('data-view', 'list');
        await expect(win.locator('.stv-title')).toHaveText('Tree check');
        await expect(win.locator('.kst-main')).toBeHidden();
        const rows = win.locator('.kst-rep');
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(1).locator('.kst-rep-scope')).toHaveText('Person Bohuslava Lhotáková-Zvonečková');
        await expect(win.locator('.kst-foot-check')).toBeVisible();
        const box = await rows.nth(1).boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(await sideways(page)).toEqual([]);
        // A row: its report, ‹ again.
        await rows.nth(1).click();
        await expect(modal).toHaveAttribute('data-view', 'report');
        await expect(win.locator('.kst-title-scope')).toHaveText('Person Bohuslava Lhotáková-Zvonečková');
        // A kept report opened from the list has its own scope: its person, not the tree's focus.
        await expect(section(page, 'steps').locator('.kst-step[data-step="ancestors"] .kst-step-t')).toContainText('Bohuslava Lhotáková-Zvonečková');
        expect(await sideways(page)).toEqual([]);
        // Opened on the list on purpose (the menu's entry): step 1 at once.
        await page.keyboard.press('Escape');
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id, reportId: (window.Strom.DataManager.getData().healthReports ?? [])[0].id, phoneView: 'list' }), treeId);
        await expect(report(page).locator('.modal.kst')).toHaveAttribute('data-view', 'list');
    });
});

for (const vp of [{ width: 844, height: 390 }, { width: 1024, height: 768 }]) {
    test.describe(`tree check: ${vp.width} × ${vp.height}, cs and de, light and dark`, () => {
        test.use({ viewport: vp });

        test('the list and the report side by side, nothing sideways', async ({ page }) => {
            await page.clock.setFixedTime(new Date('2026-11-28T10:42:00'));
            await openApp(page);
            const treeId = await importTree(page, withLongName());
            await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id, scope: { kind: 'person', id: 'bohuslava' } }), treeId);
            await page.keyboard.press('Escape');
            for (const lang of ['cs', 'de'] as const) {
                for (const theme of ['light', 'dark'] as const) {
                    await page.evaluate(({ lang, theme }) => {
                        window.Strom.UI.setLanguage(lang as never);
                        window.Strom.SettingsManager.setTheme(theme);
                    }, { lang, theme });
                    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
                    await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
                    const win = report(page);
                    await expect(win.locator('.kst-rep')).not.toHaveCount(0);
                    // Both at once: the list beside the report (sideways phone 250 px, tablet 264 px).
                    await expect(win.locator('.kst-rep').first()).toBeVisible();
                    await expect(section(page, 'summary')).toBeVisible();
                    await expect(win.locator('[data-kst="back"]')).toBeHidden();
                    expect(await sideways(page), `${lang} ${theme}`).toEqual([]);
                    await page.keyboard.press('Escape');
                    await expect(win).toHaveCount(0);
                }
            }
        });
    });
}

test.describe('tree check: after an import', () => {
    test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        await createFirstPerson(page, 'Seed', 'Person');
    });

    async function importJson(page: Page, data: unknown, name: string): Promise<void> {
        await page.evaluate(({ data, name }) => {
            const dt = new DataTransfer();
            dt.items.add(new File([JSON.stringify(data)], name, { type: 'application/json' }));
            const input = document.getElementById('file-input') as HTMLInputElement;
            input.files = dt.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
        }, { data, name });
        const importDialog = page.locator('#import-tree-modal');
        await expect(importDialog).toBeVisible();
        await importDialog.getByRole('button', { name: 'Import' }).click();
    }

    test('findings: the import\'s report opens on the Data issues', async ({ page }) => {
        await importJson(page, {
            version: 11,
            persons: { p1: { id: 'p1', firstName: 'Jan', lastName: 'Novak', gender: 'male', isPlaceholder: false,
                parentIds: [], childIds: [], partnerships: [], birthDate: '1950', deathDate: '1940' } },
            partnerships: {},
        }, 'bad.json');
        await expect(report(page)).toBeVisible();
        await expect(report(page).locator('.kst-sub')).toContainText('What the import added');
        await expect(report(page).locator('#health-errors')).toContainText(/before birth/i);
        await expect(page.locator('#confirmation-modal')).not.toHaveClass(/active/);
        await expect(section(page, 'findings')).not.toContainText(/AI check did not run/);
    });

    test('only leads (a wife of the same surname without a father, spec 196 K4.1): no window, the toast says how many', async ({ page }) => {
        const person = (id: string, firstName: string, gender: string) => ({ id, firstName, lastName: 'Novak', gender, isPlaceholder: false,
            parentIds: [], childIds: [], partnerships: ['u1'], birthDate: '1950' });
        await importJson(page, {
            version: 11,
            persons: { p1: person('p1', 'Jan', 'male'), p2: person('p2', 'Anna', 'female') },
            partnerships: { u1: { id: 'u1', person1Id: 'p1', person2Id: 'p2', childIds: [], status: 'married' } },
        }, 'leads.json');
        const toast = page.locator('.toast', { hasText: 'The tree check found nothing to review in the import, only 1 lead.' });
        await expect(toast).toBeVisible();
        await expect(report(page)).toHaveCount(0);
        await toast.getByRole('button', { name: 'Report ›' }).click();
        await expect(report(page).locator('#health-errors')).toContainText('no father in the tree');
    });

    test('nothing found: no window, a toast with Report ›', async ({ page }) => {
        await importJson(page, {
            version: 11,
            persons: { p1: { id: 'p1', firstName: 'Jan', lastName: 'Novak', gender: 'male', isPlaceholder: false,
                parentIds: [], childIds: [], partnerships: [], birthDate: '1950' } },
            partnerships: {},
        }, 'clean.json');
        const toast = page.locator('.toast', { hasText: 'The tree check found nothing to review in the import.' });
        await expect(toast).toBeVisible();
        await expect(report(page)).toHaveCount(0);
        await toast.getByRole('button', { name: 'Report ›' }).click();
        await expect(report(page)).toBeVisible();
        await expect(section(page, 'summary')).toContainText(/./);
    });
});
