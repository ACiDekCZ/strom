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
        await expect(row.locator('.kst-qrow-state')).toHaveText('Not run yet');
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
        await expect(win.locator('.stv-foot-what')).toContainText('none before');

        const kept = await stored(page);
        expect(kept).toHaveLength(1);
        expect(kept[0].scope).toEqual({ kind: 'tree' });
        expect(kept[0].errors).toEqual({ errors: 1, warnings: 1, traces: 2 });

        // A plain close: the overview again, its row with the last run.
        await win.locator('.stv-foot-close').click();
        await expect(win).toHaveCount(0);
        await expect(overview).toBeVisible();
        await page.evaluate((id) => { window.Strom.UI.closeTreeOverview(); return window.Strom.UI.showTreeOverview(id, { section: 'quality' }); }, treeId);
        await expect(row.locator('.kst-qrow-state')).toHaveText(/^Last run 28 Nov · \d+ suggested steps?$/);
        await expect(row.locator('[data-tov="health-report"]')).toBeVisible();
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
        await report(page).locator('[data-kst="again"]').click();
        // "Check again…" opens the choice over the report, its scope chosen.
        await expect(page.locator('#tree-health-dlg [data-scope="tree"]')).toHaveAttribute('aria-pressed', 'true');
        await page.locator('#tree-health-dlg [data-kdlg="go"]').click();
        await expect(section(page, 'compare').locator('.tov-sum')).toHaveText('28 Nov');
        await expect(section(page, 'compare')).toContainText('errors 1 → 0');
        await expect(report(page).locator('.stv-foot-what')).toContainText('previous 28 Nov');
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        expect(await stored(page)).toHaveLength(2);
    });

    test('older reports: the list, an older one read with its note, its data issues not kept', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        await expect(report(page).locator('[data-kst="older"]')).toHaveCount(0);
        await page.evaluate(() => window.Strom.DataManager.updatePerson('vaclav' as never, { deathDate: '1900' } as never));
        // A second check later that day: the two rows say their times (091).
        await page.clock.setFixedTime(new Date('2026-11-28T14:05:00'));
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        await report(page).locator('[data-kst="older"]').click();
        const list = page.locator('#tree-health-pop[role="listbox"]');
        await expect(list.locator('[role="option"]')).toHaveCount(2);
        await expect(list.locator('[role="option"]').first()).toHaveAttribute('aria-selected', 'true');
        await expect(list.locator('[role="option"]').first()).toHaveText(/^28 Nov 14:05 · whole tree · built-in · /);
        await expect(list.locator('[role="option"]').nth(1)).toHaveText(/^28 Nov 10:42 · whole tree · built-in · \d+ suggested steps?$/);
        await list.locator('[role="option"]').nth(1).click();
        await expect(list).toHaveCount(0);
        await expect(section(page, 'steps').locator('.kst-older-steps')).toContainText('An older report from 28 Nov');
        await expect(section(page, 'errors')).toContainText('The data issues of an older report are not kept');
        await expect(report(page).locator('#health-errors')).toHaveCount(0);
        // Its steps are read, not run.
        await expect(section(page, 'steps').locator('[data-kst="step"]').first()).toBeDisabled();
        // Escape closes the list first, then the report.
        await report(page).locator('[data-kst="older"]').click();
        await expect(list).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(list).toHaveCount(0);
        await expect(report(page)).toBeVisible();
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
        await expect(section(page, 'steps').locator('.kst-older-steps')).toHaveCount(0);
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

    test('no "validation" word in the report or the file dialog', async ({ page }) => {
        const treeId = await importTree(page, lhotak());
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        await expect(report(page)).not.toContainText(/validat/i);
        await expect(page.locator('#tree-validation-modal')).toHaveCount(0);
        await expect(page.locator('#validation-modal')).toHaveCount(0);
    });
});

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
