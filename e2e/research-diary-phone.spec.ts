/**
 * The research diary narrow (spec 142 §23, §14): on a phone (390, held sideways) and in an own window under 440 px
 * the period row with the magnifier, under it one row scrolled sideways (the views, a divider, the directions, a
 * divider, the kinds), under it Clear filters; nothing else wider than the sheet; the menus a sheet; the view and the
 * direction picked brought in sight, the row kept where it was scrolled over a redraw. A phone's width without touch
 * (a touch phone never asks the bridge). A fake bridge with invented data; a fixed clock and zone.
 */

import { test, expect, Page, Route, Locator } from '@playwright/test';
import { BRIDGE, followManaged, openOverview, overview } from './live-directions-bridge';

const FEATURES = ['directions.edit', 'directions.order', 'queue.page', 'diary'];
const TODAY = '2026-11-21';

const TALVANENS = { id: 'G0003', name: 'The Talvanens of Dolní Vranov' };
const OTTILIE = { id: 'G0004', name: 'Ancestors of Ottilie Melichárková' };

function session(id: string, at: string, line: unknown, o: Record<string, unknown>): Record<string, unknown> {
    return { id, started: `${TODAY}T${at}:00Z`, ended: `${TODAY}T${at}:30Z`, state: 'closed', line, about: [], searches: [], persons: [], facts: [], ...o };
}

const DAY = {
    day: TODAY, sessions: 3, tasksDone: 0, tasksParked: 0, persons: 0, facts: 0, summary: [], about: [], entries: [
        session('N0901', '08:00', TALVANENS, { result: 'found', task: { id: 'T0901', what: 'Births of Dolní Vranov', outcome: 'done' },
            persons: [{ id: 'P0301', name: 'Kaarlo Talvanen', years: '1862–' }] }),
        session('N0902', '10:00', OTTILIE, { result: 'not-found', task: { id: 'T0902', what: 'Death of Aarno Talvanen', outcome: 'parked' },
            searches: [{ question: 'When did Aarno die?', method: 'page-by-page', result: 'negative', book: { title: 'Dolní Vranov 7' } }] }),
        session('N0903', '12:00', null, { result: 'found', task: { id: 'T0903', what: 'Census of Dolní Vranov 1890', outcome: 'done' },
            persons: [{ id: 'P0302', name: 'Eetu Talvanen', years: '1890–' }] }),
    ],
};

async function fakeDiary(page: Page): Promise<void> {
    await page.route(`${BRIDGE}/diary*`, (route: Route) => {
        const q = new URL(route.request().url()).searchParams;
        const line = q.get('line');
        const day = line ? { ...DAY, entries: DAY.entries.filter(e => (e.line as { id: string } | null)?.id === line) } : DAY;
        return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
            body: JSON.stringify({ from: TODAY, to: TODAY, days: day.entries.length > 0 ? [day] : [] }) });
    });
}

const sectionIn = (root: Page) => root.locator('#research-overview #ov-sec-timeline');
const scrollRow = (sec: Locator) => sec.locator('.dv-scroll');

async function follow(page: Page): Promise<void> {
    await followManaged(page, { features: FEATURES });
    await fakeDiary(page);
    await openOverview(page);
    await expect(sectionIn(page).locator('.dv-day-label')).toHaveText('Today');
}

/** Whether `el` lies wholly inside the row scrolled sideways (as seen). */
async function inSight(row: Locator, el: Locator): Promise<boolean> {
    const r = await row.boundingBox();
    const b = await el.boundingBox();
    return !!r && !!b && b.x >= r.x - 1 && b.x + b.width <= r.x + r.width + 1;
}

test.describe('the research diary narrow', () => {
    test.use({ timezoneId: 'UTC' });
    test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date(`${TODAY}T14:00:00Z`)); });

    test('a phone 390: the period row with the magnifier, one row scrolled sideways, nothing wider than the sheet; menus a sheet', async ({ page }) => {
        await follow(page);
        // Picked wide: Sessions and the second direction; on a phone both in sight at once.
        const sec = sectionIn(page);
        await sec.locator('.dv-views [role="radio"]', { hasText: 'Sessions' }).click();
        await sec.locator('.dv-line-filters [data-filter="diary:G0004"]').click();
        await expect(sec.locator('.dv-line-filters [data-filter="diary:G0004"]')).toHaveAttribute('aria-checked', 'true');
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(overview(page)).toHaveClass(/research-overview--sheet/);
        await expect(sec).toHaveClass(/dv-narrow/);
        // The order: the period row (with the magnifier), the row scrolled sideways, then the rest.
        const order = await sec.evaluate(s => [...s.children].slice(0, 2).map(c => c.className));
        expect(order[0]).toMatch(/\bdv-day\b/);
        expect(order[1]).toBe('dv-scroll');
        await expect(sec.locator('.dv-day > .dv-glass')).toBeVisible();
        const row = scrollRow(sec);
        expect(await row.evaluate(r => [...r.children].map(c => c.classList[0]))).toEqual([
            'dv-views', 'dv-scroll-sep', 'research-overview__filters', 'dv-scroll-sep', 'research-overview__filters',
        ]);
        await expect(row.locator('> .dv-line-filters')).toHaveCount(1);
        await expect(row.locator('> .dv-kinds')).toHaveCount(1);
        const picked = row.locator('.dv-line-filters [data-filter="diary:G0004"]');
        await expect.poll(() => inSight(row, picked)).toBe(true);
        // Only the row scrolls sideways: the sheet's body is no wider than itself.
        expect(await row.evaluate(r => r.scrollWidth > r.clientWidth)).toBe(true);
        const body = overview(page).locator('.research-overview__body');
        expect(await body.evaluate(b => b.scrollWidth - b.clientWidth)).toBeLessThanOrEqual(0);
        // Sizes: the magnifier 44, the views 44, the pills 36.
        expect((await sec.locator('.dv-glass').boundingBox())?.height).toBe(44);
        expect((await row.locator('.dv-views [role="radio"]').first().boundingBox())?.height).toBeGreaterThanOrEqual(44);
        expect((await row.locator('.dv-kinds .research-overview__filter').first().boundingBox())?.height).toBe(36);
        // Scrolled to its end (and back to the last kind if wider fonts push it out of sight), a kind picked: drawn
        // anew where it was; Clear filters under the row. The kind is in sight before the click: one out of sight
        // would be scrolled in by the click, and the row then (rightly) stays where that scroll left it.
        const kind = row.locator('.dv-kinds [data-kind]').last();
        const left = await row.evaluate(r => new Promise<number>(done => {
            r.addEventListener('scroll', () => requestAnimationFrame(() => done(r.scrollLeft)), { once: true });
            r.scrollLeft = r.scrollWidth;
            const kinds = r.querySelectorAll<HTMLElement>('.dv-kinds [data-kind]');
            kinds[kinds.length - 1].scrollIntoView({ inline: 'nearest', block: 'nearest' });
        }));
        expect(left).toBeGreaterThan(0);
        expect(await inSight(row, kind)).toBe(true);
        await kind.click();
        await expect(row.locator('.dv-kinds [data-kind]').last()).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(() => scrollRow(sec).evaluate(r => r.scrollLeft)).toBe(left);
        await expect(sec.locator('> .dv-kinds-bar .dv-clear')).toBeVisible();
        // The period menu is a sheet.
        await sec.locator('.dv-period').click();
        await expect(page.locator('.dv-menu.live-sec-sheet[role="menu"]')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('.dv-menu')).toHaveCount(0);
    });

    test('a phone held sideways: the same row; nothing wider than the sheet', async ({ page }) => {
        await follow(page);
        await page.setViewportSize({ width: 844, height: 390 });
        const sec = sectionIn(page);
        await expect(sec).toHaveClass(/dv-narrow/);
        await expect(scrollRow(sec).locator('> .dv-views')).toHaveCount(1);
        await expect(sec.locator('.dv-glass')).toBeVisible();
        const body = overview(page).locator('.research-overview__body');
        expect(await body.evaluate(b => b.scrollWidth - b.clientWidth)).toBeLessThanOrEqual(0);
    });

    test('the own window under 440 px narrow (the magnifier, the menu a sheet); wider again the views over the period row', async ({ page }) => {
        await follow(page);
        const [popup] = await Promise.all([page.waitForEvent('popup'), overview(page).locator('.research-overview__head .research-overview__window').click()]);
        await popup.waitForLoadState('domcontentloaded');
        await popup.setViewportSize({ width: 420, height: 800 });
        const sec = sectionIn(popup);
        await expect(sec).toHaveClass(/dv-narrow/);
        await expect(scrollRow(sec).locator('> .dv-views')).toHaveCount(1);
        await expect(sec.locator('.dv-day > .dv-glass')).toBeVisible();
        await expect(sec.locator('.dv-search')).toHaveCount(0);
        const body = popup.locator('#research-overview .research-overview__body');
        expect(await body.evaluate(b => b.scrollWidth - b.clientWidth)).toBeLessThanOrEqual(0);
        // "Where" under the text in a column under 480 px.
        const at = sec.locator('.dv-find.has-at').first();
        if (await at.count()) expect(await at.evaluate(r => getComputedStyle(r).gridTemplateColumns.split(' ').length)).toBe(1);
        await sec.locator('.dv-period').click();
        await expect(popup.locator('.dv-menu.live-sec-sheet[role="menu"]')).toBeVisible();
        await popup.keyboard.press('Escape');
        await popup.setViewportSize({ width: 700, height: 800 });
        await expect(sec).not.toHaveClass(/dv-narrow/);
        await expect(sec.locator('> .dv-views')).toHaveCount(1);
        await expect(sec.locator('.dv-scroll')).toHaveCount(0);
        await expect(sec.locator('.dv-search')).toHaveCount(1);
    });
});
