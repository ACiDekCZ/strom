/**
 * The research diary in the overview (spec 142, K2.1–K2.3, K3.3, §17, §18):
 * one section Diary where Progress was, its views (What happened, By person, Sessions,
 * Changes) over the day row; What happened (found people, families and
 * details with where, sources and stories from the day's changes, searched in
 * vain, waiting, next per direction, the counts; a day that found nothing; a
 * big day ten rows at a time with "N more ▸" and "fewer ▴"); today's sessions
 * with the day's counts (no summary sentences in any view), ‹ ›
 * over the days with work (a day without work and its "Last day with work"),
 * several directions grouped and filtered, a day of 40 sessions, a bridge
 * that fails, a research without `diary` (Changes alone, no views), and what Strom Research 1.39 adds (where, partners,
 * awaits, the sessions' sources and stories, a day older than /log reaches read of the period); By person (each item
 * once at the people it is about, a family one row, the order, No person, a big day) and a session's searches shown
 * in place. A fake bridge with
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
        // A period (diary.range): from–to; else back from the day.
        const to = q.get('to') ?? q.get('day') ?? TODAY;
        const n = Number(q.get('days') ?? 1);
        const from = q.get('from') ?? new Date(Date.parse(`${to}T00:00:00Z`) - (n - 1) * 86_400_000).toISOString().slice(0, 10);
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
    test('today in the Diary, where Progress was: the views, What happened, the counts, the sessions; no summary sentences; people as links; the task with the terminal mark; no ids', async ({ page }) => {
        const d = await follow(page, { [TODAY]: today(), '2026-11-18': lines('2026-11-18') });
        await expect(dayLabel(page)).toHaveText('Today');
        expect(d.reads[0]).toBe('lang=en');
        // One section Diary where Progress was (spec 142 §17): before the Queue, no section of its own; the views over the day.
        const order = await overview(page).locator('.research-overview__body > [id^="ov-sec-"]').evaluateAll(n => n.map(x => x.id));
        expect(order).not.toContain('ov-sec-diary');
        expect(order.indexOf('ov-sec-queue')).toBe(order.indexOf('ov-sec-timeline') + 1);
        await expect(head(page).locator('.live-section__title')).toHaveText('Diary');
        await expect(views(page)).toHaveText(['What happened', 'By person', 'Sessions', 'Changes']);
        await expect(views(page).nth(0)).toHaveAttribute('aria-checked', 'true');
        // What happened (spec 142 §2–§6): what was found, the counts at the end; no summary sentences in any view (K5.4).
        await expect(section(page).locator('.dv-found .dv-head')).toHaveText(['Found · 2 new people · 1 detail']);
        await expect(section(page).locator('.dv-found .dv-sub')).toHaveText(['New people', 'Added to known people']);
        await expect(section(page).locator('.dv-find')).toHaveText([
            'Marie Fíšková 1871– · no details', 'Bohumil Kvapil · not in the tree yet 1838– · no details', 'Jan Fíšekbaptism4 Mar 1865 Smrkov · proven',
        ]);
        await expect(section(page).locator('.dv-counts')).toHaveText('3 sessions · 1 task done');
        await expect(section(page).locator('.dv-summary')).toHaveCount(0);
        await expect(sessions(page)).toHaveCount(0);
        expect(await section(page).innerText()).not.toMatch(/\b[PTNGQFS]\d{3,}\b/);
        // The Sessions view: the day's counts and its sessions.
        await views(page).nth(2).click();
        await expect(section(page).locator('.dv-counts')).toHaveText('3 sessions · 1 task done · 2 new people · 1 new detail');
        await expect(section(page).locator('.dv-summary')).toHaveCount(0);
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
        await views(page).nth(2).click();
        const heads = section(page).locator('.dv-line-head .dv-line-name');
        await expect(heads).toHaveText(['Svobodovi z Lhoty', 'Fíškovi ze Smrkova', 'No direction']);
        const chips = section(page).locator('.dv-line-filters [role="radio"]');
        await expect(chips).toHaveText(['All 4', 'Svobodovi z Lhoty 2', 'Fíškovi ze Smrkova 1', 'No direction 1']);
        await chips.nth(1).click();
        await expect(chips.nth(1)).toHaveAttribute('aria-checked', 'true');
        await expect(sessions(page)).toHaveCount(2);
        await expect(section(page).locator('.dv-line-head')).toHaveCount(0);
        // The counts are the direction's sessions (spec 142 §9).
        await expect(section(page).locator('.dv-counts')).toHaveText('2 sessions');
        await section(page).locator('[data-diary-focus="prev"]').click();
        // 12 Nov had no session of the direction: skipped.
        await expect(dayLabel(page)).toHaveText('Tue 10 Nov');
        expect(d.reads).toContain('day=2026-11-20&days=31&line=G0002&lang=en');
        await expect(sessions(page)).toHaveCount(2);
    });

    test('40 sessions: the first 10, then all of them', async ({ page }) => {
        await follow(page, { [TODAY]: many(TODAY, 40) });
        await views(page).nth(2).click();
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
        await expect(section(page).locator('.dv-found .dv-head')).toHaveText(['Found · 2 new people · 1 detail']);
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
        await expect(section(page).locator('.dv-found')).toBeVisible();
        const asked = d.reads.length;
        // One tab stop: the view shown.
        await expect(views(page).nth(0)).toHaveAttribute('tabindex', '0');
        await expect(views(page).nth(1)).toHaveAttribute('tabindex', '-1');
        await views(page).nth(0).focus();
        await page.keyboard.press('ArrowRight');
        await expect(views(page).nth(1)).toHaveAttribute('aria-checked', 'true');
        await expect(views(page).nth(1)).toBeFocused();
        await expect(section(page).locator('.dv-persons')).toBeVisible();
        await page.keyboard.press('ArrowRight');
        await expect(views(page).nth(2)).toHaveAttribute('aria-checked', 'true');
        await expect(views(page).nth(2)).toBeFocused();
        await expect(views(page).nth(2)).toHaveAttribute('tabindex', '0');
        // Sessions: the day's counts and sessions, without its summary sentences.
        await expect(dayLabel(page)).toHaveText('Today');
        await expect(section(page).locator('.dv-counts')).toHaveText('3 sessions · 1 task done · 2 new people · 1 new detail');
        await expect(sessions(page)).toHaveCount(3);
        await expect(section(page).locator('.dv-summary')).toHaveCount(0);
        expect(d.reads.length).toBe(asked);
        // Another day keeps the view.
        await section(page).locator('[data-diary-focus="prev"]').click();
        await expect(dayLabel(page)).toHaveText('Wed 18 Nov');
        await expect(views(page).nth(2)).toHaveAttribute('aria-checked', 'true');
        await expect(sessions(page)).toHaveCount(4);
        const asked2 = d.reads.length;
        await views(page).nth(2).focus();
        await page.keyboard.press('End');
        await expect(views(page).nth(3)).toHaveAttribute('aria-checked', 'true');
        await expect(views(page).nth(3)).toBeFocused();
        // Changes: the changes of the day shown (none here), the day row stays, no sessions.
        await expect(section(page).locator('.live-empty')).toHaveText('No changes yet.');
        await expect(sessions(page)).toHaveCount(0);
        await expect(dayLabel(page)).toHaveText('Wed 18 Nov');
        await page.keyboard.press('ArrowRight');
        await expect(views(page).nth(0)).toHaveAttribute('aria-checked', 'true');
        await expect(views(page).nth(0)).toBeFocused();
        await page.keyboard.press('ArrowLeft');
        await expect(views(page).nth(3)).toBeFocused();
        await page.keyboard.press('Home');
        await expect(views(page).nth(0)).toBeFocused();
        await expect(views(page).nth(0)).toHaveAttribute('aria-checked', 'true');
        // What happened on a day that found nothing: said so, no sessions.
        await expect(section(page).locator('.dv-nothing')).toHaveText('Nothing new was found.');
        await expect(sessions(page)).toHaveCount(0);
        // A click switches too.
        await views(page).nth(2).click();
        await expect(views(page).nth(2)).toHaveAttribute('aria-checked', 'true');
        expect(d.reads.length).toBe(asked2);
    });
});

const TALVANENS = { id: 'G0003', name: 'The Talvanens of Dolní Vranov' };
const OTTILIE = { id: 'G0004', name: 'Ancestors of Ottilie Melichárková' };

/** A day of two directions (its sessions by start, as the research gives them) that found people and details, searched in vain, waits and has next steps. */
function foundDay(): Day {
    const fact = (owner: string, name: string, id: string, f: Record<string, unknown>) => ({ owner, name, fact: { id, ...f } });
    return {
        day: TODAY, sessions: 5, tasksDone: 1, tasksParked: 1, persons: 2, facts: 6, summary: ['Two new people in Dolní Vranov.'], about: [],
        entries: [
            session(`${TODAY}T08:00:00Z`, {
                id: 'N0401', line: TALVANENS, result: 'found', task: { id: 'T0401', what: 'Baptisms of the Talvanens', outcome: 'done' },
                next: 'Done, nothing left here.',
                persons: [{ id: 'P0301', name: 'Kaarlo Talvanen', years: '1862–' }, { id: 'P0302', name: 'Eetu Talvanen', years: '1855–' }],
                facts: [
                    fact('P0301', 'Kaarlo Talvanen', 'E0401', { kind: 'BIRT', status: 'proven', date: '2 FEB 1862', place: 'Dolní Vranov', source: 'Baptism of Kaarlo Talvanen, 1862' }),
                    fact('P0301', 'Kaarlo Talvanen', 'E0402', { kind: 'BAPM', status: 'proven', date: '3 FEB 1862', place: 'Dolní Vranov', source: 'Baptism of Kaarlo Talvanen, 1862' }),
                    fact('P0302', 'Eetu Talvanen', 'E0403', { kind: 'BAPM', status: 'proven', date: '9 MAY 1855', source: 'Baptism of Eetu Talvanen, 1855' }),
                    fact('P0302', 'Eetu Talvanen', 'E0404', { kind: 'RESI', status: 'probable', date: '1890', place: 'Dolní Vranov 7', source: 'Census 1890, house 7' }),
                    fact('F0301', 'Tomas Melichárek & Žofie Zbořilová', 'E0405', { kind: 'MARR', status: 'proven', date: '1859', place: 'Dolní Vranov', source: 'Marriage Melichárek – Zbořilová, 1859' }),
                    fact('P0888', 'Kvido Zbořil', 'E0406', { kind: 'BURI', status: 'probable', date: '1901', place: 'Dolní Vranov' }),
                ],
            }),
            session(`${TODAY}T10:00:00Z`, {
                id: 'N0402', line: OTTILIE, result: 'not-found', task: { id: 'T0402', what: 'Death of Aarno Talvanen', outcome: 'parked' },
                searches: [
                    { question: 'When did Aarno die?', method: 'page-by-page', result: 'negative', book: { title: 'Dolní Vranov 7' }, archive: { name: 'Land archive' }, pages: '12-20', years: '1919-1921' },
                    { question: 'When did Aarno die?', method: 'page-by-page', result: 'negative', book: { title: 'Dolní Vranov 7' }, archive: { name: 'Land archive' }, pages: '40-44', years: '1922' },
                    { question: 'Where was Ottilie married?', method: 'index', result: 'inconclusive', book: { title: 'Dolní Vranov 9' }, archive: { name: 'Land archive' } },
                ],
            }),
            session(`${TODAY}T11:00:00Z`, { id: 'N0403', line: OTTILIE, result: 'waiting-images', task: { id: 'T0403', what: 'Census 1890, house 7' } }),
            session(`${TODAY}T12:00:00Z`, { id: 'N0404', line: OTTILIE, task: { id: 'T0404', what: 'Births 1840–1860', outcome: 'waiting' }, next: 'Ask for the images of house 9.' }),
            session(`${TODAY}T13:00:00Z`, { id: 'N0405', line: TALVANENS, task: { id: 'T0405', what: 'Marriages of Dolní Vranov', outcome: 'open' }, next: 'Search the marriages of 1859.' }),
        ],
    };
}

/** The research's history of that day: a source and a story (the research's own words, with its prefix). */
const FOUND_LOG = { entries: [
    { head: 'h2', at: `${TODAY}T12:10:00Z`, what: ['P0301 _STORY navrh'], task: 'T0404', text: ['Story: The Talvanens of Dolní Vranov'], kinds: ['story'] },
    { head: 'h1', at: `${TODAY}T09:30:00Z`, what: ['+S0031 Census 1890'], task: 'T0401', text: ['Nový pramen: Census 1890, house 7'], kinds: ['source'] },
] };

/** A big day (§12): 131 sessions, 42 new people, 100 details (the first person 8 of them, 10 known people one each). */
function bigDay(): Day {
    const firsts = ['Kaarlo', 'Aarno', 'Eetu', 'Ottilie', 'Žofie', 'Kvido', 'Tomas'];
    const facts: Record<string, unknown>[] = [];
    const persons: Record<string, unknown>[] = [];
    for (let i = 0; i < 42; i++) {
        const id = `P${1000 + i}`;
        const name = `${firsts[i % firsts.length]} Talvanen`;
        persons.push({ id, name, years: `${1800 + i}–` });
        for (let k = 0; k < (i === 0 ? 8 : 2); k++) {
            facts.push({ owner: id, name, fact: { id: `E${String(facts.length + 1).padStart(4, '0')}`, kind: 'RESI', status: 'probable', date: String(1850 + k), place: `Dolní Vranov ${k + 1}` } });
        }
    }
    for (let i = 0; i < 10; i++) {
        facts.push({ owner: `P${2000 + i}`, name: `Kvido Zbořil ${i + 1}`, fact: { id: `E${String(facts.length + 1).padStart(4, '0')}`, kind: 'BURI', date: String(1900 + i) } });
    }
    const entries = Array.from({ length: 131 }, (_, i) => session(
        `${TODAY}T${String(Math.floor(i / 6)).padStart(2, '0')}:${String((i % 6) * 10).padStart(2, '0')}:00Z`,
        { id: `N${String(500 + i).padStart(4, '0')}`, task: { id: `T${String(500 + i).padStart(4, '0')}`, what: `Page ${i + 1} of Dolní Vranov 3`, outcome: 'done' },
            ...(i === 0 ? { result: 'found', persons, facts } : {}) }));
    return { day: TODAY, sessions: 131, tasksDone: 131, tasksParked: 0, persons: 42, facts: 100, summary: [], about: [], entries };
}

test.describe('the research diary: What happened', () => {
    // The time of a source on the right is the device's; a fixed clock and zone (away from midnight).
    test.use({ timezoneId: 'UTC' });
    test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date(`${TODAY}T14:00:00Z`)); });

    const found = (page: Page) => section(page).locator('.dv-found');

    test('a day that found something: people and families with where, sources and stories, in vain, waiting, next per direction, the counts; headings count the rows', async ({ page }) => {
        await followManaged(page, { features: FEATURES, log: FOUND_LOG });
        await fakeDiary(page, { [TODAY]: foundDay() });
        await openOverview(page);
        await expect(views(page).nth(0)).toHaveAttribute('aria-checked', 'true');
        // The order of the parts (§2), each heading counting what is drawn under it (K5.7).
        await expect(found(page).locator('.dv-head')).toHaveText([
            'Found · 2 new people · 6 details', 'Sources · 1', 'Stories · 1', 'Searched in vain · 2', 'Waiting · 2',
        ]);
        await expect(found(page).locator('.dv-sub')).toHaveText(['New people', 'Added to known people', 'Next']);
        const lists = found(page).locator(':scope > .research-overview__rows');
        await expect(lists).toHaveCount(6);
        await expect(lists.nth(0).locator(':scope > li')).toHaveCount(2);
        await expect(lists.nth(1).locator(':scope > li')).toHaveCount(2);
        await expect(found(page).locator('.dv-facts > li')).toHaveCount(6);
        for (const [i, n] of [[2, 1], [3, 1], [4, 2], [5, 2]]) await expect(lists.nth(i).locator(':scope > li')).toHaveCount(n);
        // New people: where they were found once at the person when all its details share it, else at each detail (§7).
        const kaarlo = lists.nth(0).locator(':scope > li').nth(0);
        await expect(kaarlo.locator('.dv-who')).toHaveText('Kaarlo Talvanen · not in the tree yet 1862–');
        await expect(kaarlo.locator(':scope > .dv-at')).toHaveText('Baptism of Kaarlo Talvanen, 1862');
        await expect(kaarlo.locator('.dv-facts .dv-at')).toHaveCount(0);
        await expect(kaarlo.locator('.dv-fact-kind')).toHaveText(['birth', 'baptism']);
        const eetu = lists.nth(0).locator(':scope > li').nth(1);
        await expect(eetu.locator(':scope > .dv-at')).toHaveCount(0);
        await expect(eetu.locator('.dv-facts .dv-at')).toHaveText(['Baptism of Eetu Talvanen, 1855', 'Census 1890, house 7']);
        // Known: a family as "A & B", a person the tree does not have as not in the tree yet.
        const known = lists.nth(1).locator(':scope > li');
        await expect(known.nth(0).locator('.dv-family')).toHaveText('Tomas Melichárek & Žofie Zbořilová');
        await expect(known.nth(0)).toContainText('marriage1859 Dolní Vranov · proven');
        await expect(known.nth(1).locator('.live-person-unknown')).toContainText('Kvido Zbořil · not in the tree yet');
        // Sources and stories from the day's changes, without the research's prefix, the time on the right.
        await expect(lists.nth(2).locator('.research-overview__row-text')).toHaveText('Census 1890, house 7');
        await expect(lists.nth(2).locator('.dv-at')).toHaveText(/^9:30/);
        await expect(lists.nth(3).locator('.research-overview__row-text')).toContainText('The Talvanens of Dolní Vranov');
        // Searched in vain: the same question in the same book once (2×, its pages together), an unclear one said so.
        const vain = lists.nth(4).locator(':scope > li');
        await expect(vain.nth(0).locator('.dv-q')).toHaveText('When did Aarno die? 2×');
        await expect(vain.nth(0).locator('.dv-where')).toContainText('Dolní Vranov 7');
        await expect(vain.nth(0).locator('.dv-where')).toContainText('12–20');
        await expect(vain.nth(0).locator('.dv-where')).toContainText('40–44');
        await expect(vain.nth(1).locator('.dv-q')).toHaveText('Where was Ottilie married? · no clear result');
        // Waiting: each with its task in the research's terminal (the terminal mark, no AI badge).
        const wait = lists.nth(5).locator(':scope > li');
        await expect(wait.locator('.dv-q')).toHaveText(['Census 1890, house 7 – waiting for images', 'Births 1840–1860 – waiting']);
        await expect(wait.locator('.dv-task .research-open-mark')).toHaveCount(2);
        await expect(wait.locator('.dv-task .research-ai-badge')).toHaveCount(0);
        await wait.nth(0).locator('.dv-task').click();
        await expect.poll(async () => (await launchedLinks(page)).join(' ')).toContain('T0403');
        // Next: each direction's step under its name (two directions, All); a finished task's step is not one.
        const next = found(page).locator('.dv-nexts > li');
        await expect(next).toHaveCount(2);
        await expect(next.locator('b')).toHaveCount(2);
        await expect(next.filter({ hasText: 'The Talvanens' }).locator('b')).toHaveText('The Talvanens of Dolní Vranov:');
        await expect(next.filter({ hasText: 'The Talvanens' })).toContainText('Search the marriages of 1859.');
        await expect(next.filter({ hasText: 'Ottilie' })).toContainText('Ask for the images of house 9.');
        await expect(found(page)).not.toContainText('Done, nothing left here.');
        // The counts at the end, no summary sentences, no ids.
        await expect(section(page).locator('.dv-counts--end')).toHaveText('5 sessions · 1 task done · 1 set aside');
        await expect(section(page).locator('.dv-summary')).toHaveCount(0);
        await expect(section(page)).not.toContainText('Two new people');
        expect(await section(page).innerText()).not.toMatch(/\b[PTNGQFSE]\d{3,}\b/);
        // One direction picked: its parts alone, Next without the name.
        await section(page).locator('.dv-line-filters [role="radio"]', { hasText: 'Ancestors of Ottilie' }).click();
        await expect(found(page).locator('.dv-head')).toHaveText(['Searched in vain · 2', 'Waiting · 2']);
        await expect(found(page).locator('.dv-nexts > li')).toHaveText(['Ask for the images of house 9.']);
    });

    test('a day that found nothing: said so, and Sessions › switches the view with the focus on the switch', async ({ page }) => {
        await follow(page, { [TODAY]: lines(TODAY) });
        await expect(section(page).locator('.dv-nothing')).toHaveText('Nothing new was found.');
        await expect(found(page)).toHaveCount(0);
        await expect(section(page).locator('.dv-counts--end')).toHaveText('4 sessions');
        await section(page).locator('.dv-to-sessions').click();
        await expect(views(page).nth(2)).toHaveAttribute('aria-checked', 'true');
        await expect(views(page).nth(2)).toBeFocused();
        await expect(sessions(page)).toHaveCount(4);
    });

    test('a big day (131 sessions, 42 people, 100 details): ten at a time, "N more ▸" and "fewer ▴" with the focus; kept over a switch of the view', async ({ page }) => {
        const d = await follow(page, { [TODAY]: bigDay() });
        await expect(found(page).locator('.dv-head')).toHaveText(['Found · 42 new people · 100 details']);
        const people = found(page).locator(':scope > .research-overview__rows').first().locator(':scope > li');
        const more = found(page).locator(':scope > .research-overview__group-more').first();
        await expect(people).toHaveCount(10);
        await expect(more).toHaveText('32 more ▸');
        await expect(more).toHaveAttribute('aria-expanded', 'false');
        // A person's details: 5 of 8 and "3 more ▸".
        const first = people.nth(0);
        await expect(first.locator('.dv-facts > li')).toHaveCount(5);
        await first.locator('.research-overview__group-more').click();
        await expect(first.locator('.dv-facts > li')).toHaveCount(8);
        await expect(first.locator('.dv-facts > li').nth(5)).toBeFocused();
        await expect(first.locator('.research-overview__group-more')).toHaveText('fewer ▴');
        // The rest of the people: shown in place, the focus on the first one shown anew; nothing read.
        const asked = d.reads.length;
        await more.click();
        await expect(people).toHaveCount(42);
        await expect(people.nth(10)).toBeFocused();
        await expect(more).toHaveText('fewer ▴');
        await expect(more).toHaveAttribute('aria-expanded', 'true');
        // Another view and back: still shown whole.
        await views(page).nth(2).click();
        await expect(sessions(page)).toHaveCount(10);
        await views(page).nth(0).click();
        await expect(people).toHaveCount(42);
        // Fewer: ten again, the focus on "N more ▸".
        await more.click();
        await expect(people).toHaveCount(10);
        await expect(more).toBeFocused();
        await expect(more).toHaveText('32 more ▸');
        expect(d.reads.length).toBe(asked);
        await expect(section(page).locator('.dv-counts--end')).toHaveText('131 sessions · 131 tasks done');
    });
});

test.describe('the research diary in the overview\'s own window', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('⧉ takes the day, the direction and the sessions unfolded here; nothing asked of the bridge from the window', async ({ page }) => {
        const d = await follow(page, { '2026-11-18': lines('2026-11-18') });
        // An older day with work, one direction picked, one of its sessions unfolded.
        await section(page).locator('.dv-last').click();
        await expect(dayLabel(page)).toHaveText('Wed 18 Nov');
        // The view Sessions goes along too.
        await views(page).nth(2).click();
        await expect(views(page).nth(2)).toHaveAttribute('aria-checked', 'true');
        const chips = section(page).locator('.dv-line-filters [role="radio"]');
        await chips.nth(1).click();
        await expect(chips.nth(1)).toHaveAttribute('aria-checked', 'true');
        await expect(sessions(page)).toHaveCount(2);
        await sessions(page).nth(1).click();
        await expect(sessions(page).nth(1)).toHaveAttribute('aria-expanded', 'true');
        const asked = d.reads.length;
        const [popup] = await Promise.all([page.waitForEvent('popup'), overview(page).locator('.research-overview__head .research-overview__window').click()]);
        const fromWindow: string[] = [];
        popup.on('request', (req) => { if (req.url().startsWith(BRIDGE.slice(0, 22))) fromWindow.push(req.url()); });
        await popup.waitForLoadState('domcontentloaded');
        await expect(popup.locator('#research-overview.research-overview--window')).toBeVisible();
        const win = popup.locator('#research-overview #ov-sec-timeline');
        await expect(win.locator('.dv-day-label')).toHaveText('Wed 18 Nov');
        await expect(win.locator('.dv-views [role="radio"]').nth(2)).toHaveAttribute('aria-checked', 'true');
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

    test('a day asked while the main window connects to the research again: it comes by itself, never "did not load"', async ({ page }) => {
        await follow(page, { '2026-11-18': lines('2026-11-18') });
        const [popup] = await Promise.all([page.waitForEvent('popup'), overview(page).locator('.research-overview__head .research-overview__window').click()]);
        await popup.waitForLoadState('domcontentloaded');
        const win = popup.locator('#research-overview #ov-sec-timeline');
        await expect(win.locator('.dv-day-label')).toHaveText('Today');
        // The main window's session is not there for a moment, as it is while being restored: the window's read falls in it.
        await page.evaluate(() => {
            const dm = window.Strom.DataManager as unknown as { getCurrentTreeId(): string | null };
            const ui = window.Strom.UI as unknown as { runOverviewWindowAction(a: { action: string }): unknown };
            const [treeId, run] = [dm.getCurrentTreeId, ui.runOverviewWindowAction];
            const w = window as unknown as { awayReads: number; backAgain: boolean };
            w.awayReads = 0;
            ui.runOverviewWindowAction = function (this: unknown, a) {
                if (a.action !== 'diary-read' || w.backAgain) return run.call(this as never, a);
                w.awayReads++;
                dm.getCurrentTreeId = () => null;
                try { return run.call(this as never, a); } finally { dm.getCurrentTreeId = treeId; }
            };
        });
        await win.locator('.dv-last').click();
        await expect.poll(() => page.evaluate(() => (window as unknown as { awayReads: number }).awayReads)).toBeGreaterThan(1);
        await expect(win).not.toContainText('The diary did not load.');
        await page.evaluate(() => { (window as unknown as { backAgain: boolean }).backAgain = true; });
        await expect(win.locator('.dv-day-label')).toHaveText('Wed 18 Nov');
        await win.locator('.dv-views [role="radio"]').nth(2).click();
        await expect(win.locator('.dv-sess-head').first()).toBeVisible();
    });
});

/** A day as Strom Research 1.39 says it: where a detail was found, a family's partners, what a task waits for, the sources and stories of the sessions. */
function newFieldsDay(): Day {
    return {
        day: TODAY, sessions: 3, tasksDone: 1, tasksParked: 0, persons: 1, facts: 2, sources: 1, stories: 1, summary: [], about: [],
        entries: [
            session(`${TODAY}T08:00:00Z`, {
                id: 'N0601', line: TALVANENS, result: 'found', task: { id: 'T0601', what: 'Marriage of Josef Fíšek', outcome: 'done' },
                persons: [{ id: 'P0601', name: 'Kaarlo Talvanen', years: '1862–' }],
                facts: [
                    { owner: 'P0601', name: 'Kaarlo Talvanen', fact: { id: 'E0601', kind: 'BIRT', status: 'proven', date: '2 FEB 1862', source: 'Baptism of Kaarlo Talvanen, 1862' },
                        where: { source: 'S0602', book: 'Dolní Vranov 3', bookId: 'B0003', archive: 'Land archive', archiveId: 'R0001', image: '24' } },
                    { owner: 'F0001', name: 'Josef Fíšek & Anna Svobodová', fact: { id: 'E0602', kind: 'MARR', status: 'proven', date: '1864', place: 'Smrkov' },
                        partners: [{ id: 'P0001', name: 'Josef Fíšek' }, { id: 'P0002', name: 'Anna Svobodová' }] },
                ],
                sources: [{ id: 'S0601', title: 'Marriage Fíšek – Svobodová, 1864' }],
                stories: [{ id: 'F0001', title: 'The wedding in Smrkov', status: 'draft', about: [{ id: 'P0001', name: 'Josef Fíšek' }, { id: 'P0002', name: 'Anna Svobodová' }] }],
            }),
            session(`${TODAY}T10:00:00Z`, {
                id: 'N0602', line: TALVANENS, sources: [], stories: [],
                task: { id: 'T0602', what: 'Births of Dolní Vranov 9', outcome: 'waiting', awaits: { kind: 'images', book: 'Dolní Vranov 9', bookId: 'B0009', pages: '40–45' } },
            }),
            session(`${TODAY}T11:00:00Z`, {
                id: 'N0603', line: TALVANENS, sources: [], stories: [],
                task: { id: 'T0603', what: 'Deaths of Dolní Vranov', outcome: 'waiting', awaits: { kind: 'letter', to: 'Land archive' } },
            }),
        ],
    };
}

/** The changes of that day as the research's history says them: another source, which the sessions do not name (not drawn). */
const NEW_FIELDS_LOG = { entries: [
    { head: 'h1', at: `${TODAY}T09:30:00Z`, what: ['+S0031 Census 1890'], task: 'T0601', text: ['New source: Census 1890, house 7'], kinds: ['source'] },
] };

/** 500 commits back to 19 November (all /log gives: today in it whole) and three of 18 November only a period's /log has. */
function longHistory(): { entries: Record<string, unknown>[] } {
    const todays = Array.from({ length: 500 }, (_, i) => ({
        head: `t${i}`, at: new Date(Date.parse(`${TODAY}T13:00:00Z`) - i * 300_000).toISOString(), what: [`note ${i}`], task: '', text: [`Note ${i}`], kinds: ['other'],
    }));
    const older = [
        { head: 'o3', at: '2026-11-18T15:00:00Z', what: ['+S0041'], task: 'T0204', text: ['New source: Census 1880 Lhota'], kinds: ['source'] },
        { head: 'o2', at: '2026-11-18T12:00:00Z', what: ['+S0042'], task: 'T0203', text: ['New source: Register Smrkov 1880'], kinds: ['source'] },
        { head: 'o1', at: '2026-11-18T10:00:00Z', what: ['+S0043'], task: 'T0202', text: ['New source: Land register of Lhota'], kinds: ['source'] },
    ];
    return { entries: [...todays, ...older] };
}

test.describe('the research diary: Strom Research 1.39', () => {
    test.use({ timezoneId: 'UTC' });
    test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date(`${TODAY}T14:00:00Z`)); });

    const found = (page: Page) => section(page).locator('.dv-found');

    test('where from where, a family\'s partners as links, what waiting waits for, the sources and stories of the sessions', async ({ page }) => {
        await followManaged(page, { features: [...FEATURES, 'diary.range', 'log.since'], log: NEW_FIELDS_LOG });
        await fakeDiary(page, { [TODAY]: newFieldsDay() });
        await openOverview(page);
        await expect(found(page).locator('.dv-head')).toHaveText([/^Found · 1 new person/, 'Sources · 1', 'Stories · 1', 'Waiting · 2']);
        const lists = found(page).locator(':scope > .research-overview__rows');
        // Where: the book, the archive and the image the research says (not the record's title).
        const kaarlo = lists.nth(0).locator(':scope > li').nth(0);
        await expect(kaarlo.locator(':scope > .dv-at')).toHaveText('Dolní Vranov 3 · Land archive · image 24');
        // The family: its partners as links into the tree.
        const family = lists.nth(1).locator(':scope > li').nth(0).locator('.dv-family');
        await expect(family).toHaveText('Josef Fíšek & Anna Svobodová');
        await expect(family.locator('.live-person-link')).toHaveText(['Josef Fíšek', 'Anna Svobodová']);
        // Sources and stories as the sessions say them; the history's other source is not drawn (each once).
        await expect(lists.nth(2).locator('.research-overview__row-text')).toHaveText(['Marriage Fíšek – Svobodová, 1864']);
        await expect(lists.nth(2).locator('.dv-at')).toHaveText(/^9:00/);
        await expect(lists.nth(3).locator('.research-overview__row-text')).toHaveText(['The wedding in Smrkov']);
        // Waiting: what for, with the book, the images and whom it was written to.
        const wait = lists.nth(4).locator(':scope > li');
        await expect(wait.locator('.dv-q')).toHaveText(['Births of Dolní Vranov 9 – waiting for images', 'Deaths of Dolní Vranov – waiting for a reply to a letter']);
        await expect(wait.nth(0).locator('.dv-where')).toHaveText('Dolní Vranov 9 · images 40–45');
        await expect(wait.nth(1).locator('.dv-where')).toHaveText('to: Land archive');
        expect(await section(page).innerText()).not.toMatch(/\b[PTNGQFSERB]\d{3,}\b/);
    });

    test('a day older than /log reaches: its changes read of the period, page by page', async ({ page }) => {
        const b = await followManaged(page, { features: [...FEATURES, 'log.since'], log: longHistory(), logPage: 2 });
        await fakeDiary(page, { [TODAY]: today(), '2026-11-18': lines('2026-11-18') });
        await openOverview(page);
        await section(page).locator('[data-diary-focus="prev"]').click();
        await expect(dayLabel(page)).toHaveText('Wed 18 Nov');
        await views(page).nth(3).click();
        // The day's three changes (each once, folded under their tasks), counted by the filter chips.
        await expect(section(page)).toContainText('All 3');
        await expect(section(page)).toContainText('Sources 3');
        await expect(section(page)).toContainText('12:00 PM – 12:00 PM · 1');
        // Two pages: the second until the oldest of the first (its edge commit once).
        const periods = b.logReads.filter(q => q.includes('since='));
        expect(periods).toHaveLength(2);
        expect(new URLSearchParams(periods[0]).get('since')).toBe('2026-11-18T00:00:00.000Z');
        expect(new URLSearchParams(periods[0]).get('until')).toBe('2026-11-18T23:59:59.999Z');
        expect(new URLSearchParams(periods[1]).get('until')).toBe('2026-11-18T12:00:00Z');
    });

    test('without log.since: the day shows what /log gave (nothing older), no period asked', async ({ page }) => {
        const b = await followManaged(page, { features: FEATURES, log: longHistory() });
        await fakeDiary(page, { [TODAY]: today(), '2026-11-18': lines('2026-11-18') });
        await openOverview(page);
        await section(page).locator('[data-diary-focus="prev"]').click();
        await expect(dayLabel(page)).toHaveText('Wed 18 Nov');
        await views(page).nth(3).click();
        await expect(section(page).locator('.live-empty')).toHaveText('No changes yet.');
        expect(b.logReads.filter(q => q.includes('since='))).toEqual([]);
    });
});

/**
 * A day for By person: a new person (Kaarlo) with a detail and a waiting task, a detail of a person of the tree (Jan),
 * a family (Josef & Anna, its partners) and the story about them, a search in vain twice and a waiting task about Marie;
 * a source, a search in vain and a waiting task about nobody.
 */
function personsDay(): Day {
    const marie = { id: 'P0050', name: 'Marie Fíšková' };
    const kaarlo = { id: 'P0701', name: 'Kaarlo Talvanen', years: '1862–' };
    return {
        day: TODAY, sessions: 4, tasksDone: 1, tasksParked: 0, persons: 1, facts: 3, sources: 1, stories: 1,
        summary: ['Kaarlo Talvanen found in Dolní Vranov.'], about: [],
        entries: [
            session(`${TODAY}T08:00:00Z`, {
                id: 'N0701', line: TALVANENS, result: 'found', task: { id: 'T0701', what: 'Baptisms of Dolní Vranov', outcome: 'done' },
                persons: [kaarlo],
                facts: [
                    { owner: 'P0701', name: 'Kaarlo Talvanen', fact: { id: 'E0701', kind: 'BIRT', status: 'proven', date: '2 FEB 1862' },
                        where: { book: 'Dolní Vranov 3', archive: 'Land archive', image: '24' } },
                    { owner: 'P0012', name: 'Jan Fíšek', fact: { id: 'E0702', kind: 'OCCU', status: 'probable', value: 'miller' } },
                    { owner: 'F0001', name: 'Josef Fíšek & Anna Svobodová', fact: { id: 'E0703', kind: 'MARR', status: 'proven', date: '1864', place: 'Smrkov' },
                        partners: [{ id: 'P0001', name: 'Josef Fíšek' }, { id: 'P0002', name: 'Anna Svobodová' }] },
                ],
                sources: [{ id: 'S0701', title: 'Marriage Fíšek – Svobodová, 1864' }],
                stories: [{ id: 'F0001', title: 'The wedding in Smrkov', status: 'draft', about: [{ id: 'P0001', name: 'Josef Fíšek' }, { id: 'P0002', name: 'Anna Svobodová' }] }],
            }),
            session(`${TODAY}T10:00:00Z`, {
                id: 'N0702', line: OTTILIE, result: 'not-found', about: [marie], task: { id: 'T0702', what: 'Baptism of Marie', outcome: 'open' },
                searches: [
                    { question: 'When was Marie baptised?', method: 'page-by-page', result: 'negative', book: { title: 'Smrkov 4' }, pages: '1-10' },
                    { question: 'When was Marie baptised?', method: 'page-by-page', result: 'negative', book: { title: 'Smrkov 4' }, pages: '20-30' },
                ],
            }),
            session(`${TODAY}T11:00:00Z`, {
                id: 'N0703', line: OTTILIE, about: [marie, kaarlo],
                task: { id: 'T0703', what: 'Census of Smrkov', outcome: 'waiting', awaits: { kind: 'images', book: 'Smrkov census 1890' } },
            }),
            session(`${TODAY}T12:00:00Z`, {
                id: 'N0704', line: null, result: 'not-found', task: { id: 'T0704', what: 'Houses of Smrkov', outcome: 'waiting' },
                searches: [{ question: 'Where is house 9?', method: 'index', result: 'negative', book: { title: 'Smrkov land book' } }],
            }),
        ],
    };
}

/** A day of one session that searched 53 times (the answer holds 50 of them). */
function searchesDay(): Day {
    const searches = Array.from({ length: 53 }, (_, i) => ({ question: `Page ${i + 1} of Smrkov 4?`, method: 'page-by-page', result: 'negative', book: { title: 'Smrkov 4' } }));
    return {
        day: TODAY, sessions: 1, tasksDone: 0, tasksParked: 0, persons: 0, facts: 0, summary: ['Nothing in Smrkov 4.'], about: [],
        entries: [session(`${TODAY}T08:00:00Z`, { id: 'N0801', result: 'not-found', task: { id: 'T0801', what: 'Smrkov 4', outcome: 'open' }, searches })],
    };
}

test.describe('the research diary: By person and Sessions', () => {
    test.use({ timezoneId: 'UTC' });
    test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date(`${TODAY}T14:00:00Z`)); });

    const persons = (page: Page) => section(page).locator('.dv-persons');

    test('By person: each person once with its items, a family one row, the order, No person, the counts; a direction picked', async ({ page }) => {
        await followManaged(page, { features: FEATURES });
        await fakeDiary(page, { [TODAY]: personsDay() });
        await openOverview(page);
        await views(page).nth(1).click();
        await expect(views(page).nth(1)).toHaveAttribute('aria-checked', 'true');
        await expect(persons(page).locator('.dv-head')).toHaveText(['People · 6', 'No person · 3']);
        const rows = persons(page).locator(':scope > .research-overview__rows').nth(0).locator(':scope > li');
        // Most details first, then most items, then by name; the family by its first partner (Josef after Jan).
        await expect(rows.locator('.dv-who')).toHaveText([
            'Kaarlo Talvanen · not in the tree yet 1862– · new person', 'Jan Fíšek', 'Josef Fíšek & Anna Svobodová',
            'Marie Fíšková', 'Anna Svobodová', 'Josef Fíšek',
        ]);
        await expect(rows.nth(2).locator('.dv-family .live-person-link')).toHaveText(['Josef Fíšek', 'Anna Svobodová']);
        await expect(rows.nth(1).locator('.live-person-link')).toHaveText('Jan Fíšek');
        // Each row's items, its kind first; where at the detail when the row has other items.
        await expect(rows.nth(0).locator('.dv-fact-kind')).toHaveText(['birth', 'waiting']);
        await expect(rows.nth(0).locator('.dv-facts .dv-at')).toHaveText('Dolní Vranov 3 · Land archive · image 24');
        await expect(rows.nth(2).locator('.dv-fact-kind')).toHaveText(['marriage']);
        await expect(rows.nth(3).locator('.dv-fact-kind')).toHaveText(['in vain', 'waiting']);
        await expect(rows.nth(3).locator('.dv-q')).toHaveText(['When was Marie baptised? 2×', 'Census of Smrkov – waiting for images']);
        await expect(rows.nth(3).locator('.dv-task .research-open-mark')).toHaveCount(1);
        await expect(rows.nth(3).locator('.research-ai-badge')).toHaveCount(0);
        await expect(rows.nth(4).locator('.dv-facts > li')).toHaveText(['storyThe wedding in Smrkov']);
        // Each detail once (the family's marriage not at both partners).
        await expect(persons(page).locator('.dv-fact-kind').filter({ hasText: /^(birth|occupation|marriage)$/ })).toHaveCount(3);
        // No person: what is about nobody.
        const none = persons(page).locator('.dv-no-person');
        await expect(none.locator('.dv-fact-kind')).toHaveText(['source', 'in vain', 'waiting']);
        await expect(none).toContainText('Marriage Fíšek – Svobodová, 1864');
        await expect(section(page).locator('.dv-counts--end')).toHaveText('4 sessions · 1 task done');
        await expect(section(page).locator('.dv-nothing')).toHaveCount(0);
        await expect(section(page)).not.toContainText('Kaarlo Talvanen found');
        expect(await section(page).innerText()).not.toMatch(/\b[PTNGQFSERB]\d{3,}\b/);
        // Show changed in the tree: the tree's people the view shows.
        await section(page).locator('.research-overview__show-changed').click();
        await expect(page.locator('#evidence-pill')).toContainText('By person');
        // A direction picked: its rows alone, nothing new said on top, no No person.
        await section(page).locator('.dv-line-filters [role="radio"]', { hasText: 'Ancestors of Ottilie' }).click();
        await expect(section(page).locator('.dv-nothing')).toHaveText('Nothing new was found.');
        await expect(persons(page).locator('.dv-head')).toHaveText(['People · 2']);
        await expect(persons(page).locator('.dv-who')).toHaveText(['Marie Fíšková', 'Kaarlo Talvanen · not in the tree yet 1862–']);
        await expect(section(page).locator('.dv-counts--end')).toHaveText('2 sessions');
        // The direction stays over a switch of the view: Sessions of that direction, counted.
        await views(page).nth(2).click();
        await expect(sessions(page)).toHaveCount(2);
        await expect(section(page).locator('.dv-counts')).toHaveText('2 sessions');
    });

    test('By person on a big day: ten people and five items of a person, then "N more ▸"', async ({ page }) => {
        await follow(page, { [TODAY]: bigDay() });
        await views(page).nth(1).click();
        await expect(persons(page).locator('.dv-head')).toHaveText(['People · 52']);
        const list = persons(page).locator(':scope > .research-overview__rows');
        await expect(list.locator(':scope > li')).toHaveCount(10);
        const first = list.locator(':scope > li').nth(0);
        await expect(first.locator('.dv-facts > li')).toHaveCount(5);
        await expect(first.locator('.research-overview__group-more')).toHaveText('3 more ▸');
        await first.locator('.research-overview__group-more').click();
        await expect(list.locator(':scope > li').nth(0).locator('.dv-facts > li')).toHaveCount(8);
        await expect(list.locator(':scope > li').nth(0).locator('.dv-facts > li').nth(5)).toBeFocused();
        const more = persons(page).locator(':scope > .research-overview__group-more');
        await expect(more).toHaveText('42 more ▸');
        await more.click();
        await expect(list.locator(':scope > li')).toHaveCount(52);
        await expect(list.locator(':scope > li').nth(10)).toBeFocused();
        await expect(more).toHaveText('fewer ▴');
    });

    test('Sessions: no summary sentences; a session\'s searches beyond five shown in place, those beyond the answer said', async ({ page }) => {
        await follow(page, { [TODAY]: searchesDay() });
        await views(page).nth(2).click();
        await expect(sessions(page)).toHaveCount(1);
        await sessions(page).nth(0).click();
        await expect(section(page)).not.toContainText('Nothing in Smrkov 4.');
        const box = section(page).locator('.dv-sess');
        const rows = box.locator('.research-overview__rows > li');
        await expect(rows).toHaveCount(5);
        const more = box.locator('button.research-overview__group-more');
        await expect(more).toHaveText('and 45 more searches ▸');
        await expect(more).toHaveAttribute('aria-expanded', 'false');
        await expect(box.locator('.dv-more-said')).toHaveCount(0);
        await more.click();
        await expect(rows).toHaveCount(50);
        await expect(rows.nth(5)).toBeFocused();
        await expect(more).toHaveText('fewer ▴');
        await expect(more).toHaveAttribute('aria-expanded', 'true');
        await expect(box.locator('.dv-more-said')).toHaveText('and 3 more searches');
        await more.click();
        await expect(rows).toHaveCount(5);
        await expect(more).toBeFocused();
    });
});

/**
 * A day of houses (spec 145 T11): a session about a house that wrote two items to it and searched in vain, a
 * session that found a person and wrote an item to another house.
 */
function housesDay(): Day {
    const lipova = { id: 'A0007', name: 'Dolní Vranov Lipová 7' };
    const where = { source: 'S0042', book: 'Land register 1', bookId: 'B0003', archive: 'District archive', archiveId: 'R0001' };
    return {
        day: TODAY, sessions: 2, tasksDone: 0, tasksParked: 0, persons: 1, facts: 1, houses: 2, summary: [], about: [],
        entries: [
            session(`${TODAY}T12:00:00Z`, {
                id: 'N0702', persons: [{ id: 'P0701', name: 'Anselm Brambůrek' }],
                facts: [{ owner: 'P0701', name: 'Anselm Brambůrek', fact: { id: 'F0701', kind: 'BIRT', date: '1831', place: 'Dolní Vranov' } }],
                houseFacts: [{ house: 'A0012', name: 'Dolní Vranov čp. 12', kind: 'resident', text: 'Brambůrek family 1900' }],
            }),
            session(`${TODAY}T08:00:00Z`, {
                id: 'N0701', task: { id: 'T0701', what: 'House history of Lipová 7' }, houses: [lipova],
                houseFacts: [
                    { house: 'A0007', name: lipova.name, kind: 'holder', text: 'Anselm Brambůrek 1856–1871', where },
                    { house: 'A0007', name: lipova.name, kind: 'number', text: 'čp. 31 until 1880', where },
                ],
                searches: [{ question: 'Holders after 1871?', result: 'negative', book: { title: 'Land register 2' } }],
            }),
        ],
    };
}

test.describe('the research diary: houses (spec 145 T11)', () => {
    const found = (page: Page) => section(page).locator('.dv-found');
    const kinds = (page: Page) => section(page).locator('.dv-kinds .research-overview__filter[data-kind]');

    test('with diary.houses: Houses in What happened, the kind Houses, By person a group of houses, Sessions its houses; a house as a link', async ({ page }) => {
        await follow(page, { [TODAY]: housesDay() }, [...FEATURES, 'diary.houses']);
        await expect(kinds(page)).toHaveText(['People 1', 'Houses 2', 'Sources 0', 'Stories 0', 'In vain 1', 'Waiting 0']);
        await expect(found(page).locator('.dv-head')).toHaveText(['Found · 1 new person · 1 detail', 'Houses · 2', 'Searched in vain · 1']);
        const houses = found(page).locator(':scope > .research-overview__rows').nth(1).locator(':scope > li');
        await expect(houses.locator('.dv-who')).toHaveText(['Dolní Vranov Lipová 7', 'Dolní Vranov čp. 12']);
        await expect(houses.nth(0).locator('.dv-fact-kind')).toHaveText(['holder', 'house number']);
        // Where its items were found once at the house (they share it).
        await expect(houses.nth(0).locator(':scope > .dv-at')).toHaveText('Land register 1 · District archive');
        await expect(houses.nth(0).locator('.dv-house')).toHaveAttribute('title', 'Open the house: Dolní Vranov Lipová 7');
        // The kind Houses alone: the houses and nothing else.
        await kinds(page).filter({ hasText: 'Houses' }).click();
        await expect(found(page).locator('.dv-head')).toHaveText(['Houses · 2']);
        await section(page).locator('.dv-clear').first().click();
        // A house the tree's houses list does not have: said so, nothing opened.
        await houses.nth(1).locator('.dv-house').click();
        await expect(page.locator('.toast, [role="status"]').filter({ hasText: 'is not in the houses list of the tree' }).first()).toBeVisible();
        // By person: the houses after the people, with what their sessions searched in vain; nothing of them under No person.
        await views(page).nth(1).click();
        const persons = section(page).locator('.dv-persons');
        await expect(persons.locator('.dv-head')).toHaveText(['People · 1', 'Houses · 2']);
        await expect(persons.locator(':scope > .research-overview__rows').nth(1).locator(':scope > li').nth(0).locator('.dv-fact-kind'))
            .toHaveText(['holder', 'house number', 'in vain']);
        // Sessions: the houses each session was about or wrote to.
        await views(page).nth(2).click();
        await sessions(page).filter({ hasText: 'House history of Lipová 7' }).click();
        await expect(section(page).locator('.dv-sess-houses .dv-who')).toContainText(['Dolní Vranov Lipová 7']);
        // The house over the whole row (no narrow time column squeezing it on a phone).
        expect(await section(page).locator('.dv-sess-houses > li').first().evaluate(n => getComputedStyle(n).gridTemplateColumns.split(' ').length)).toBe(1);
        expect(await section(page).innerText()).not.toMatch(/\bA\d{4}\b/);
    });

    test('Changes with diary.houses: a house\'s story counted under Stories and Houses, Houses shows it (1209)', async ({ page }) => {
        const log = { entries: [
            { head: 'h2', at: `${TODAY}T12:10:00Z`, what: ['A0007 _STORY navrh'], task: 'T0701', text: ['Story: A0007'], kinds: ['story'] },
            { head: 'h1', at: `${TODAY}T09:30:00Z`, what: ['+S0031 Census 1890'], task: 'T0701', text: ['New source: Census 1890'], kinds: ['source'] },
        ] };
        await followManaged(page, { features: [...FEATURES, 'diary.houses'], log });
        await fakeDiary(page, { [TODAY]: housesDay() });
        await openOverview(page);
        await views(page).nth(3).click();
        await expect(kinds(page)).toHaveText(['People 0', 'Houses 1', 'Sources 1', 'Stories 1', 'In vain 0', 'Waiting 0']);
        await kinds(page).filter({ hasText: 'Houses' }).click();
        await expect(section(page)).toContainText('Story: A0007');
        await expect(section(page)).not.toContainText('Census 1890');
    });

    test('without diary.houses: no kind Houses, no house rows, the house items not drawn', async ({ page }) => {
        await follow(page, { [TODAY]: housesDay() });
        await expect(kinds(page)).toHaveText([/^People \d+$/, /^Sources \d+$/, /^Stories \d+$/, /^In vain \d+$/, /^Waiting \d+$/]);
        await expect(found(page).locator('.dv-head')).toHaveText(['Found · 1 new person · 1 detail', 'Searched in vain · 1']);
        await expect(section(page)).not.toContainText('Lipová 7');
    });
});
