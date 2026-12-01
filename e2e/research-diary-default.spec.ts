/**
 * The research diary's default view (spec 142 §22): "Set as default" in the period menu (and the section's menu ⋯)
 * when the view shown differs from the default kept, the toast with Undo, the Diary opened anew with the default's
 * view, period and filters (a direction gone from the research left out quietly), "Reset to default" back to What
 * happened · Day · no filters. A fake bridge with invented data; a fixed clock and zone (away from midnight).
 */

import { test, expect, Page, Route } from '@playwright/test';
import { BRIDGE, followManaged, openOverview, overview } from './live-directions-bridge';

const FEATURES = ['directions.edit', 'directions.order', 'queue.page', 'diary'];
const TODAY = '2026-11-21';

type Day = Record<string, unknown>;

/** G0004 is one of the research's directions (`MANAGED_DIRECTIONS`); G0003 is not (gone from the research). */
const TALVANENS = { id: 'G0003', name: 'The Talvanens of Dolní Vranov' };
const OTTILIE = { id: 'G0004', name: 'Ancestors of Ottilie Melichárková' };

function session(started: string, o: Record<string, unknown> = {}): Record<string, unknown> {
    return { id: 'N0801', started, ended: started.replace(/T(\d\d)/, (_, h) => `T${String(Number(h) + 1).padStart(2, '0')}`), state: 'closed',
        line: null, about: [], searches: [], persons: [], facts: [], ...o };
}

function day(d: string, entries: Record<string, unknown>[]): Day {
    return { day: d, sessions: entries.length, tasksDone: 0, tasksParked: 0, persons: 0, facts: 0, summary: [], about: [], entries };
}

const DAYS: Record<string, Day> = {
    [TODAY]: day(TODAY, [
        session(`${TODAY}T08:00:00Z`, {
            id: 'N0801', line: TALVANENS, result: 'found', task: { id: 'T0801', what: 'Births of Dolní Vranov', outcome: 'done' },
            persons: [{ id: 'P0301', name: 'Kaarlo Talvanen', years: '1862–' }],
        }),
        session(`${TODAY}T10:00:00Z`, {
            id: 'N0802', line: OTTILIE, result: 'not-found', task: { id: 'T0802', what: 'Death of Aarno Talvanen', outcome: 'parked' },
            searches: [{ question: 'When did Aarno die?', method: 'page-by-page', result: 'negative', book: { title: 'Dolní Vranov 7' } }],
        }),
    ]),
    '2026-11-19': day('2026-11-19', [
        session('2026-11-19T09:00:00Z', { id: 'N0803', line: OTTILIE, result: 'found', task: { id: 'T0803', what: 'Census 1890', outcome: 'done' },
            persons: [{ id: 'P0302', name: 'Eetu Talvanen', years: '1890–' }] }),
    ]),
};

async function fakeDiary(page: Page): Promise<string[]> {
    const reads: string[] = [];
    await page.route(`${BRIDGE}/diary*`, async (route: Route) => {
        const q = new URL(route.request().url()).searchParams;
        q.delete('app');
        q.delete('lang');
        reads.push(q.toString());
        const to = q.get('to') ?? q.get('day') ?? TODAY;
        const n = Number(q.get('days') ?? 1);
        const from = q.get('from') ?? new Date(Date.parse(`${to}T00:00:00Z`) - (n - 1) * 86_400_000).toISOString().slice(0, 10);
        const line = q.get('line');
        const days = Object.keys(DAYS).filter(k => k >= from && k <= to).sort().reverse()
            .map(k => (line ? { ...DAYS[k], entries: (DAYS[k].entries as { line: { id: string } | null }[]).filter(e => e.line?.id === line) } : DAYS[k]))
            .filter(x => (x.entries as unknown[]).length > 0);
        return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ from, to, days }) });
    });
    return reads;
}

const section = (page: Page) => overview(page).locator('#ov-sec-timeline');
const label = (page: Page) => section(page).locator('.dv-day-label');
const periodButton = (page: Page) => section(page).locator('.dv-period');
const view = (page: Page, name: string) => section(page).locator('.dv-views [role="radio"]', { hasText: name });
const menu = (page: Page) => page.locator('.dv-menu[role="menu"]');
const menuItem = (page: Page, value: string) => menu(page).locator(`.live-sec-menu__item[data-value="${value}"]`);
const kind = (page: Page, k: string) => section(page).locator(`.dv-kinds .research-overview__filter[data-kind="${k}"]`);
const line = (page: Page, id: string) => section(page).locator(`.dv-line-filters [data-filter="diary:${id}"]`);
const toast = (page: Page) => page.locator('.toast[data-kind="diary-default"]');

async function follow(page: Page): Promise<string[]> {
    await followManaged(page, { features: FEATURES });
    const reads = await fakeDiary(page);
    await openOverview(page);
    await expect(label(page)).toHaveText('Today');
    return reads;
}

async function reopen(page: Page): Promise<void> {
    await overview(page).locator('.research-overview__close').click();
    await expect(overview(page)).toHaveCount(0);
    await openOverview(page);
}

async function pickPeriod(page: Page, value: string): Promise<void> {
    await periodButton(page).click();
    await expect(menu(page)).toBeVisible();
    await menuItem(page, value).click();
    await expect(menu(page)).toHaveCount(0);
}

const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('strom-live-section-prefs') ?? 'null') as { d?: unknown } | null);

test.describe('the research diary: the default view', () => {
    test.use({ timezoneId: 'UTC' });
    test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date(`${TODAY}T14:00:00Z`)); });

    test('Set as default from the period menu, the toast; opened anew with it; Reset to default', async ({ page }) => {
        const reads = await follow(page);
        // The view shown is the app's default: said, nothing to set or restore.
        await periodButton(page).click();
        await expect(menu(page).locator('.live-sec-menu__extra-head')).toHaveText('The view shown is the default: What happened · Day');
        await expect(menuItem(page, 'set-default')).toHaveCount(0);
        await expect(menuItem(page, 'restore-default')).toHaveCount(0);
        await page.keyboard.press('Escape');
        // A week, Sessions, In vain.
        await pickPeriod(page, 'week');
        await expect(label(page)).toHaveText('15–21 Nov');
        await view(page, 'Sessions').click();
        await kind(page, 'vain').click();
        await expect(kind(page, 'vain')).toHaveAttribute('aria-pressed', 'true');
        await periodButton(page).click();
        await expect(menu(page).locator('.live-sec-menu__extra-head')).toHaveText('Default: What happened · Day');
        await expect(menuItem(page, 'restore-default')).toHaveCount(0);
        await menuItem(page, 'set-default').click();
        await expect(toast(page)).toContainText('Diary default view saved');
        await expect(toast(page).getByRole('button', { name: 'Undo' })).toBeVisible();
        await expect(periodButton(page)).toBeFocused();
        expect((await stored(page))?.d).toEqual({ view: 'sessions', period: 'week', kinds: ['vain'] });
        await periodButton(page).click();
        await expect(menu(page).locator('.live-sec-menu__extra-head')).toHaveText('The view shown is the default: Sessions · Week · In vain');
        await expect(menuItem(page, 'set-default')).toHaveCount(0);
        await expect(menuItem(page, 'restore-default')).toHaveText('Reset to default');
        await page.keyboard.press('Escape');
        // Browsing does not change the default.
        await view(page, 'What happened').click();
        // Opened anew: the default's view, period and kind; the week read.
        const before = reads.length;
        await reopen(page);
        await expect(label(page)).toHaveText('15–21 Nov');
        await expect(view(page, 'Sessions')).toHaveAttribute('aria-checked', 'true');
        await expect(kind(page, 'vain')).toHaveAttribute('aria-pressed', 'true');
        expect(reads.slice(before)).toContain(`day=${TODAY}&days=7`);
        // Reset to default: the app's default shown and kept.
        await periodButton(page).click();
        await menuItem(page, 'restore-default').click();
        await expect(label(page)).toHaveText('Today');
        await expect(view(page, 'What happened')).toHaveAttribute('aria-checked', 'true');
        await expect(kind(page, 'vain')).toHaveAttribute('aria-pressed', 'false');
        expect((await stored(page))?.d).toBeUndefined();
        await reopen(page);
        await expect(label(page)).toHaveText('Today');
        await expect(view(page, 'What happened')).toHaveAttribute('aria-checked', 'true');
    });

    test('Undo in the toast keeps the default before; the section menu ⋯ has the same head and items', async ({ page }) => {
        await follow(page);
        await view(page, 'Changes').click();
        const head = overview(page).locator('.live-section__head[aria-controls="ov-sec-timeline"]');
        await head.click({ button: 'right' });
        const secMenu = page.locator('.live-sec-menu[role="menu"]:not(.dv-menu)');
        await expect(secMenu.locator('.live-sec-menu__extra-head')).toHaveText('Default: What happened · Day');
        await expect(secMenu.locator('.live-sec-menu__extra')).toHaveText(['Set as default']);
        await secMenu.locator('.live-sec-menu__extra[data-extra="set-default"]').click();
        await expect(secMenu).toHaveCount(0);
        await expect(toast(page)).toContainText('Diary default view saved');
        expect((await stored(page))?.d).toEqual({ view: 'changes', period: 'day' });
        await toast(page).getByRole('button', { name: 'Undo' }).click();
        expect((await stored(page))?.d).toBeUndefined();
        await reopen(page);
        await expect(view(page, 'What happened')).toHaveAttribute('aria-checked', 'true');
    });

    test('the direction kept with the default for this tree; one gone from the research is left out quietly', async ({ page }) => {
        await follow(page);
        // G0004 is the research's direction (named as the research names it now): kept.
        await line(page, 'G0004').click();
        await expect(line(page, 'G0004')).toHaveAttribute('aria-checked', 'true');
        await periodButton(page).click();
        await menuItem(page, 'set-default').click();
        await expect(toast(page)).toBeVisible();
        await reopen(page);
        await expect(line(page, 'G0004')).toHaveAttribute('aria-checked', 'true');
        // G0003 is not among the research's directions: opened anew, all directions, no note.
        await line(page, 'G0003').click();
        await kind(page, 'persons').click();
        await periodButton(page).click();
        await expect(menu(page).locator('.live-sec-menu__extra-head')).toHaveText('Default: What happened · Day · Předci: Anna Svobodová');
        await menuItem(page, 'set-default').click();
        await reopen(page);
        await expect(label(page)).toHaveText('Today');
        await expect(line(page, 'all')).toHaveAttribute('aria-checked', 'true');
        await expect(kind(page, 'persons')).toHaveAttribute('aria-pressed', 'true');
        await expect(section(page).locator('.dv-note')).toHaveCount(0);
    });
});
