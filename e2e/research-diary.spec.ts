/**
 * The research diary in the overview (spec 142, K2.1–K2.3, K3.3, §17, §18):
 * one section Diary where Progress was, its views (What happened, Sessions,
 * Changes) over the day row, today's sessions with the day's counts and sentences, ‹ ›
 * over the days with work (a day without work and its "Last day with work"),
 * several directions grouped and filtered, a day of 40 sessions, a bridge
 * that fails, and a research without `diary` (Changes alone, no views). A fake bridge with
 * invented data; the day is the research's (`to` of the answer), not the
 * clock's.
 */

import { test, expect, Page, Route } from '@playwright/test';
import { BRIDGE, followManaged, launchedLinks, openOverview, overview } from './live-directions-bridge';

const FEATURES = ['directions.edit', 'directions.order', 'queue.page', 'diary'];
const TODAY = '2026-11-21';

type Day = Record<string, unknown>;

function session(started: string, o: Record<string, unknown> = {}): Record<string, unknown> {
    return { id: 'N0201', started, ended: started.replace(/T(\d\d)/, (_, h) => `T${String(Number(h) + 1).padStart(2, '0')}`), state: 'closed',
        line: null, about: [], searches: [], persons: [], facts: [], ...o };
}

/** Today: three sessions of one direction (the first finished one found something). */
function today(): Day {
    const line = { id: 'G0001', name: 'Fíškovi ze Smrkova' };
    return {
        day: TODAY, sessions: 3, tasksDone: 1, tasksParked: 0, persons: 2, facts: 1,
        summary: ['Křest Jana Fíška se našel v matrice Smrkova.', 'Dvě nové osoby, jedna zatím není ve stromu.'],
        about: [{ id: 'P0012', name: 'Jan Fíšek' }],
        entries: [
            session(`${TODAY}T13:05:00Z`, { id: 'N0203', state: 'open', ended: undefined, line, task: { id: 'T0103', what: 'Pozemková kniha Smrkova', outcome: 'open' } }),
            session(`${TODAY}T10:00:00Z`, { id: 'N0202', line, task: { id: 'T0102', what: 'Úmrtí Anny Svobodové', outcome: 'parked' }, result: 'not-found' }),
            session(`${TODAY}T08:00:00Z`, {
                id: 'N0201', line, result: 'found',
                task: { id: 'T0101', what: 'Křest Jana Fíška [P0012]', outcome: 'done' },
                summary: 'Křest Jana Fíška (P0012) nalezen, T0101 hotov.',
                searches: [
                    { question: 'Kdy byl pokřtěn Jan?', method: 'page-by-page', result: 'found', book: { title: 'Matrika N 1860–1870' }, archive: { name: 'SOA Smrkov' }, pages: '12-30', years: '1864-1866' },
                ],
                persons: [{ id: 'P0050', name: 'Marie Fíšková', years: '1871–' }, { id: 'P0777', name: 'Bohumil Kvapil', years: '1838–' }],
                facts: [{ owner: 'P0012', name: 'Jan Fíšek', fact: { id: 'F0001', kind: 'BAPM', status: 'proven', date: '4 MAR 1865', place: 'Smrkov' } }],
                next: 'Zkusit oddací matriku 1863.',
            }),
        ],
    };
}

/** A day of two directions and a session without one. */
function lines(day: string): Day {
    const a = { id: 'G0001', name: 'Fíškovi ze Smrkova' };
    const b = { id: 'G0002', name: 'Svobodovi z Lhoty' };
    return {
        day, sessions: 4, tasksDone: 0, tasksParked: 0, persons: 0, facts: 0, summary: [], about: [],
        entries: [
            session(`${day}T15:00:00Z`, { line: b, task: { id: 'T0204', what: 'Sčítání 1880 Lhota' } }),
            session(`${day}T12:00:00Z`, { line: a, task: { id: 'T0203', what: 'Matrika Smrkov 1880' } }),
            session(`${day}T10:00:00Z`, { line: b, task: { id: 'T0202', what: 'Urbář Lhoty' } }),
            session(`${day}T08:00:00Z`, { line: null, summary: 'Úklid poznámek.' }),
        ],
    };
}

function many(day: string, n: number): Day {
    const entries = Array.from({ length: n }, (_, i) =>
        session(`${day}T${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}:00Z`, { task: { id: `T${String(300 + i).padStart(4, '0')}`, what: `Úkol ${i + 1}` } }));
    return { day, sessions: n, tasksDone: 0, tasksParked: 0, persons: 0, facts: 0, summary: [], about: [], entries };
}

interface Diary { reads: string[]; fail: boolean }

/**
 * `GET /diary` as the research answers it: `days` maps a day with work to its day; a day asked without work
 * says the newest day with work before it; a range (`days`) gives those of its days with work (of `line`).
 */
async function fakeDiary(page: Page, days: Record<string, Day>): Promise<Diary> {
    const d: Diary = { reads: [], fail: false };
    await page.route(`${BRIDGE}/diary*`, async (route: Route) => {
        const q = new URL(route.request().url()).searchParams;
        q.delete('app');
        d.reads.push(q.toString());
        const json = (body: unknown, status = 200) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
        if (d.fail) return json({ ok: false, code: 'diary.failed' }, 500);
        const to = q.get('day') ?? TODAY;
        const n = Number(q.get('days') ?? 1);
        const from = new Date(Date.parse(`${to}T00:00:00Z`) - (n - 1) * 86_400_000).toISOString().slice(0, 10);
        const line = q.get('line');
        const inRange = Object.keys(days).filter(k => k >= from && k <= to).sort().reverse()
            .map(k => (line ? { ...days[k], entries: (days[k].entries as { line: { id: string } | null }[]).filter(e => e.line?.id === line) } : days[k]))
            .filter(x => (x.entries as unknown[]).length > 0);
        const last = Object.keys(days).filter(k => k < from).sort().reverse()[0];
        return json({ from, to, days: inRange, ...(inRange.length === 0 && last ? { last } : {}) });
    });
    return d;
}

const section = (page: Page) => overview(page).locator('#ov-sec-timeline');
const head = (page: Page) => overview(page).locator('.live-section__head[aria-controls="ov-sec-timeline"]');
const dayLabel = (page: Page) => section(page).locator('.dv-day-label');
const sessions = (page: Page) => section(page).locator('.dv-sess-head');
const views = (page: Page) => section(page).locator('.dv-views [role="radio"]');

async function follow(page: Page, days: Record<string, Day>, features = FEATURES): Promise<Diary> {
    await followManaged(page, { features });
    const d = await fakeDiary(page, days);
    await openOverview(page);
    return d;
}

test.describe('the research diary', () => {
    test('today in the Diary, where Progress was: the views, the counts, the sentences, the sessions; people as links; the task with the terminal mark; no ids', async ({ page }) => {
        const d = await follow(page, { [TODAY]: today(), '2026-11-18': lines('2026-11-18') });
        await expect(dayLabel(page)).toHaveText('Today');
        expect(d.reads[0]).toBe('lang=en');
        // One section Diary where Progress was (spec 142 §17): before the Queue, no section of its own; the views over the day.
        const order = await overview(page).locator('.research-overview__body > [id^="ov-sec-"]').evaluateAll(n => n.map(x => x.id));
        expect(order).not.toContain('ov-sec-diary');
        expect(order.indexOf('ov-sec-queue')).toBe(order.indexOf('ov-sec-timeline') + 1);
        await expect(head(page).locator('.live-section__title')).toHaveText('Diary');
        await expect(views(page)).toHaveText(['What happened', 'Sessions', 'Changes']);
        await expect(views(page).nth(0)).toHaveAttribute('aria-checked', 'true');
        await expect(section(page).locator('.dv-counts')).toHaveText('3 sessions · 1 task done · 2 new people · 1 new detail');
        await expect(section(page).locator('.dv-summary p')).toHaveCount(2);
        // Today has no next day; Today is not offered on today.
        await expect(section(page).locator('[data-diary-focus="next"]')).toHaveAttribute('aria-disabled', 'true');
        await expect(section(page).locator('.dv-day-today')).toHaveCount(0);
        // 1–3 sessions: the open one and the first finished one that found something are unfolded.
        await expect(sessions(page)).toHaveCount(3);
        await expect(sessions(page).nth(0)).toHaveAttribute('aria-expanded', 'true');
        await expect(sessions(page).nth(1)).toHaveAttribute('aria-expanded', 'false');
        await expect(sessions(page).nth(2)).toHaveAttribute('aria-expanded', 'true');
        await expect(sessions(page).nth(0)).toContainText('from');
        await expect(sessions(page).nth(0)).toContainText('in progress');
        await expect(sessions(page).nth(2)).toContainText('found · done');
        const found = section(page).locator('.dv-sess').last();
        await expect(found.locator('.dv-where')).toHaveText('Matrika N 1860–1870 · SOA Smrkov · images 12–30 · 1864–1866 · page by page');
        await expect(found.locator('.live-person-link[data-person]')).toHaveCount(2);
        await expect(found.locator('.live-person-unknown')).toContainText('Bohumil Kvapil · not in the tree yet');
        await expect(found.locator('.dv-next')).toHaveText('Next step: Zkusit oddací matriku 1863.');
        // No record ids anywhere in the section's text.
        expect(await section(page).innerText()).not.toMatch(/\b[PTNGQFS]\d{3,}\b/);
        // The task: the research's terminal, no AI badge.
        const task = found.locator('.dv-task');
        await expect(task.locator('.research-open-mark')).toHaveCount(1);
        await expect(task.locator('.research-ai-badge')).toHaveCount(0);
        await task.click();
        await expect.poll(async () => (await launchedLinks(page)).join(' ')).toContain('T0101');
        // A person: the card in the tree.
        await found.locator('.live-person-link', { hasText: 'Marie Fíšková' }).click();
        await expect(page.locator('.person-card[data-id]', { hasText: 'Marie' }).first()).toBeInViewport();
        // Folded: the heading says the day.
        await head(page).click();
        await expect(head(page)).toContainText('Today · 3 sessions · 2 new people');
    });

    test('‹ over the days with work keeps the focus; a day without work offers the last one; Today goes back', async ({ page }) => {
        const d = await follow(page, { [TODAY]: today(), '2026-11-18': lines('2026-11-18'), '2026-11-02': many('2026-11-02', 2) });
        await expect(dayLabel(page)).toHaveText('Today');
        const prev = section(page).locator('[data-diary-focus="prev"]');
        await prev.focus();
        await page.keyboard.press('Enter');
        await expect(dayLabel(page)).toHaveText('Wed 18 Nov');
        await expect(prev).toBeFocused();
        expect(d.reads).toContain('day=2026-11-20&days=31&lang=en');
        await page.keyboard.press('Enter');
        await expect(dayLabel(page)).toHaveText('Mon 2 Nov');
        await expect(section(page).locator('.dv-day-today')).toBeVisible();
        // › comes back over the known days without asking again.
        const asked = d.reads.length;
        await section(page).locator('[data-diary-focus="next"]').click();
        await expect(dayLabel(page)).toHaveText('Wed 18 Nov');
        await section(page).locator('.dv-day-today').click();
        await expect(dayLabel(page)).toHaveText('Today');
        expect(d.reads.length).toBe(asked);
    });

    test('a day without work: the sentence, Last day with work, and "no work" in the folded heading', async ({ page }) => {
        await follow(page, { '2026-11-15': lines('2026-11-15') });
        await expect(section(page).locator('.dv-state')).toContainText('No research work on this day.');
        const last = section(page).locator('.dv-last');
        await expect(last).toHaveText('Last day with work: Sun 15 Nov ›');
        await last.click();
        await expect(dayLabel(page)).toHaveText('Sun 15 Nov');
        await section(page).locator('.dv-day-today').click();
        await head(page).click();
        await expect(head(page)).toContainText('Today · no work');
    });

    test('several directions: grouped under their names, "No direction" last; a chip narrows and ‹ steps over its days', async ({ page }) => {
        const d = await follow(page, { [TODAY]: lines(TODAY), '2026-11-10': lines('2026-11-10'), '2026-11-12': many('2026-11-12', 2) });
        const heads = section(page).locator('.dv-line-head .dv-line-name');
        await expect(heads).toHaveText(['Svobodovi z Lhoty', 'Fíškovi ze Smrkova', 'No direction']);
        const chips = section(page).locator('.dv-line-filters [role="radio"]');
        await expect(chips).toHaveText(['All 4', 'Svobodovi z Lhoty 2', 'Fíškovi ze Smrkova 1', 'No direction 1']);
        await chips.nth(1).click();
        await expect(chips.nth(1)).toHaveAttribute('aria-checked', 'true');
        await expect(sessions(page)).toHaveCount(2);
        await expect(section(page).locator('.dv-line-head')).toHaveCount(0);
        // The day's counts stay the whole day's.
        await expect(section(page).locator('.dv-counts')).toHaveText('4 sessions');
        await section(page).locator('[data-diary-focus="prev"]').click();
        // 12 Nov had no session of the direction: skipped.
        await expect(dayLabel(page)).toHaveText('Tue 10 Nov');
        expect(d.reads).toContain('day=2026-11-20&days=31&line=G0002&lang=en');
        await expect(sessions(page)).toHaveCount(2);
    });

    test('40 sessions: the first 10, then all of them', async ({ page }) => {
        await follow(page, { [TODAY]: many(TODAY, 40) });
        await expect(sessions(page)).toHaveCount(10);
        // ≥ 4 sessions: none unfolded but the open ones.
        await expect(section(page).locator('.dv-sess-head[aria-expanded="true"]')).toHaveCount(0);
        const more = section(page).locator('.dv-more');
        await expect(more.locator('.dv-more-shown')).toHaveText('10 of 40 shown');
        await more.locator('button').click();
        await expect(sessions(page)).toHaveCount(40);
        await expect(section(page).locator('.dv-more')).toHaveCount(0);
    });

    test('the bridge fails: said with Try again, which reads the day again', async ({ page }) => {
        await followManaged(page, { features: FEATURES });
        const d = await fakeDiary(page, { [TODAY]: today() });
        d.fail = true;
        await openOverview(page);
        await expect(section(page).locator('.dv-state')).toContainText('The diary did not load.');
        d.fail = false;
        await section(page).locator('[data-diary-focus="retry"]').click();
        await expect(section(page).locator('.dv-counts')).toBeVisible();
        await expect(sessions(page)).toHaveCount(3);
    });

    test('a research without diary: Diary with its changes alone, no views, no day row, no read', async ({ page }) => {
        const d = await follow(page, { [TODAY]: today() }, ['directions.edit', 'directions.order', 'queue.page']);
        await expect(section(page)).toBeAttached();
        await expect(head(page).locator('.live-section__title')).toHaveText('Diary');
        await expect(section(page).locator('.live-empty')).toHaveText('No changes yet.');
        await expect(section(page).locator('.dv-views')).toHaveCount(0);
        await expect(section(page).locator('.dv-day')).toHaveCount(0);
        await expect(overview(page).locator('#ov-sec-diary')).toHaveCount(0);
        expect(d.reads).toEqual([]);
    });

    test('the views: ← → Home End switch and move the focus, the day stays; switching reads nothing; Sessions without the sentences; Changes', async ({ page }) => {
        const d = await follow(page, { [TODAY]: today(), '2026-11-18': lines('2026-11-18') });
        await expect(section(page).locator('.dv-summary p')).toHaveCount(2);
        const asked = d.reads.length;
        // One tab stop: the view shown.
        await expect(views(page).nth(0)).toHaveAttribute('tabindex', '0');
        await expect(views(page).nth(1)).toHaveAttribute('tabindex', '-1');
        await views(page).nth(0).focus();
        await page.keyboard.press('ArrowRight');
        await expect(views(page).nth(1)).toHaveAttribute('aria-checked', 'true');
        await expect(views(page).nth(1)).toBeFocused();
        await expect(views(page).nth(1)).toHaveAttribute('tabindex', '0');
        // Sessions: the day's counts and sessions, without its summary sentences.
        await expect(dayLabel(page)).toHaveText('Today');
        await expect(section(page).locator('.dv-counts')).toHaveText('3 sessions · 1 task done · 2 new people · 1 new detail');
        await expect(sessions(page)).toHaveCount(3);
        await expect(section(page).locator('.dv-summary')).toHaveCount(0);
        expect(d.reads.length).toBe(asked);
        // Another day keeps the view.
        await section(page).locator('[data-diary-focus="prev"]').click();
        await expect(dayLabel(page)).toHaveText('Wed 18 Nov');
        await expect(views(page).nth(1)).toHaveAttribute('aria-checked', 'true');
        await expect(sessions(page)).toHaveCount(4);
        const asked2 = d.reads.length;
        await views(page).nth(1).focus();
        await page.keyboard.press('End');
        await expect(views(page).nth(2)).toHaveAttribute('aria-checked', 'true');
        await expect(views(page).nth(2)).toBeFocused();
        // Changes: the changes of the day shown (none here), the day row stays, no sessions.
        await expect(section(page).locator('.live-empty')).toHaveText('No changes yet.');
        await expect(sessions(page)).toHaveCount(0);
        await expect(dayLabel(page)).toHaveText('Wed 18 Nov');
        await page.keyboard.press('ArrowRight');
        await expect(views(page).nth(0)).toHaveAttribute('aria-checked', 'true');
        await expect(views(page).nth(0)).toBeFocused();
        await page.keyboard.press('ArrowLeft');
        await expect(views(page).nth(2)).toBeFocused();
        await page.keyboard.press('Home');
        await expect(views(page).nth(0)).toBeFocused();
        await expect(views(page).nth(0)).toHaveAttribute('aria-checked', 'true');
        await expect(sessions(page)).toHaveCount(4);
        // A click switches too.
        await views(page).nth(1).click();
        await expect(views(page).nth(1)).toHaveAttribute('aria-checked', 'true');
        expect(d.reads.length).toBe(asked2);
    });
});

test.describe('the research diary in the overview\'s own window', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('⧉ takes the day, the direction and the sessions unfolded here; nothing asked of the bridge from the window', async ({ page }) => {
        const d = await follow(page, { '2026-11-18': lines('2026-11-18') });
        // An older day with work, one direction picked, one of its sessions unfolded.
        await section(page).locator('.dv-last').click();
        await expect(dayLabel(page)).toHaveText('Wed 18 Nov');
        const chips = section(page).locator('.dv-line-filters [role="radio"]');
        await chips.nth(1).click();
        await expect(chips.nth(1)).toHaveAttribute('aria-checked', 'true');
        await expect(sessions(page)).toHaveCount(2);
        await sessions(page).nth(1).click();
        await expect(sessions(page).nth(1)).toHaveAttribute('aria-expanded', 'true');
        // The view Sessions goes along too.
        await views(page).nth(1).click();
        await expect(views(page).nth(1)).toHaveAttribute('aria-checked', 'true');
        const asked = d.reads.length;
        const [popup] = await Promise.all([page.waitForEvent('popup'), overview(page).locator('.research-overview__window').click()]);
        const fromWindow: string[] = [];
        popup.on('request', (req) => { if (req.url().startsWith(BRIDGE.slice(0, 22))) fromWindow.push(req.url()); });
        await popup.waitForLoadState('domcontentloaded');
        await expect(popup.locator('#research-overview.research-overview--window')).toBeVisible();
        const win = popup.locator('#research-overview #ov-sec-timeline');
        await expect(win.locator('.dv-day-label')).toHaveText('Wed 18 Nov');
        await expect(win.locator('.dv-views [role="radio"]').nth(1)).toHaveAttribute('aria-checked', 'true');
        const winChips = win.locator('.dv-line-filters [role="radio"]');
        await expect(winChips.nth(1)).toHaveAttribute('aria-checked', 'true');
        await expect(win.locator('.dv-sess-head')).toHaveCount(2);
        await expect(win.locator('.dv-sess-head').nth(0)).toHaveAttribute('aria-expanded', 'false');
        await expect(win.locator('.dv-sess-head').nth(1)).toHaveAttribute('aria-expanded', 'true');
        await expect(win.locator('.dv-day-today')).toBeVisible();
        // The day came along with the window: not read again (and the window never asks the bridge).
        expect(d.reads.length).toBe(asked);
        expect(fromWindow).toEqual([]);
    });
});
