/**
 * The research diary's period and filters (spec 142 §19, §20): the period's menu (Day, Since last followed, Week,
 * Month, From–to…), a week and a month read at once (`days=7`, `days=30`), ‹ › by the period's length and Today,
 * From–to in its small dialog (40 days: one read with `diary.range`, else two of at most 31 days; over 92 days the
 * sentence and "Show …" instead of a read), since last followed (this device's note), Sessions and Changes by day;
 * the filters (direction, kinds several at once, archive or place, a person from the name's menu as a pill with ×,
 * Clear filters, "Nothing for the filters") whose numbers are what is drawn (K5.7); the period and the filters
 * going to the overview's own window. A fake bridge with invented data; a fixed clock and zone (away from midnight).
 */

import { test, expect, Page, Route } from '@playwright/test';
import { BRIDGE, followManaged, openOverview, overview } from './live-directions-bridge';

const FEATURES = ['directions.edit', 'directions.order', 'queue.page', 'diary'];
const TODAY = '2026-11-21';

type Day = Record<string, unknown>;

const TALVANENS = { id: 'G0003', name: 'The Talvanens of Dolní Vranov' };
const OTTILIE = { id: 'G0004', name: 'Ancestors of Ottilie Melichárková' };

function session(started: string, o: Record<string, unknown> = {}): Record<string, unknown> {
    return { id: 'N0701', started, ended: started.replace(/T(\d\d)/, (_, h) => `T${String(Number(h) + 1).padStart(2, '0')}`), state: 'closed',
        line: null, about: [], searches: [], persons: [], facts: [], ...o };
}

function day(d: string, entries: Record<string, unknown>[]): Day {
    return { day: d, sessions: entries.length, tasksDone: 0, tasksParked: 0, persons: 0, facts: 0, summary: [], about: [], entries };
}

const fact = (owner: string, name: string, id: string, f: Record<string, unknown>) => ({ owner, name, fact: { id, status: 'proven', ...f } });

/** Days with work in the last weeks: today, two days ago, last week and five weeks ago (sessions by start). */
function periodDiary(): Record<string, Day> {
    return {
        [TODAY]: day(TODAY, [
            session(`${TODAY}T08:00:00Z`, {
                id: 'N0701', line: TALVANENS, result: 'found', task: { id: 'T0701', what: 'Baptisms of Smrkov', outcome: 'done' },
                searches: [{ question: 'When was Jan baptised?', method: 'index', result: 'found', book: { title: 'Smrkov 4' }, archive: { name: 'Land archive' } }],
                facts: [
                    fact('P0012', 'Jan Fíšek', 'E0701', { kind: 'BAPM', date: '4 MAR 1865', place: 'Smrkov' }),
                    fact('P0050', 'Marie Fíšková', 'E0702', { kind: 'BIRT', date: '1871', place: 'Smrkov' }),
                ],
            }),
            session(`${TODAY}T10:00:00Z`, {
                id: 'N0702', line: OTTILIE, result: 'not-found', task: { id: 'T0702', what: 'Death of Aarno Talvanen', outcome: 'parked' },
                searches: [{ question: 'When did Aarno die?', method: 'page-by-page', result: 'negative', book: { title: 'Dolní Vranov 7' }, archive: { name: 'Parish office of Dolní Vranov' } }],
            }),
        ]),
        '2026-11-19': day('2026-11-19', [
            session('2026-11-19T09:00:00Z', {
                id: 'N0703', line: OTTILIE, result: 'found', task: { id: 'T0703', what: 'Census 1890, house 7', outcome: 'waiting' },
                facts: [fact('P0050', 'Marie Fíšková', 'E0703', { kind: 'RESI', date: '1890', place: 'Dolní Vranov 7' })],
            }),
        ]),
        '2026-11-12': day('2026-11-12', [
            session('2026-11-12T09:00:00Z', {
                id: 'N0704', line: TALVANENS, result: 'found', task: { id: 'T0704', what: 'Births of Dolní Vranov', outcome: 'done' },
                persons: [{ id: 'P0301', name: 'Kaarlo Talvanen', years: '1862–' }],
                facts: [fact('P0301', 'Kaarlo Talvanen', 'E0704', { kind: 'BIRT', date: '2 FEB 1862', place: 'Dolní Vranov' })],
            }),
        ]),
        '2026-10-15': day('2026-10-15', [
            session('2026-10-15T09:00:00Z', { id: 'N0705', line: TALVANENS, task: { id: 'T0705', what: 'Marriages of 1859', outcome: 'open' } }),
        ]),
    };
}

/** The research's history of those days (all of it, fewer than 500). */
const PERIOD_LOG = { entries: [
    { head: 'h4', at: `${TODAY}T08:30:00Z`, what: ['P0012 BAPM'], task: 'T0701', research: 'G0003', text: ['Baptism of Jan Fíšek'], kinds: ['person'] },
    { head: 'h3', at: '2026-11-19T09:30:00Z', what: ['P0050 RESI'], task: 'T0703', research: 'G0004', text: ['Residence of Marie Fíšková'], kinds: ['person'] },
    { head: 'h2', at: '2026-11-12T09:30:00Z', what: ['+S0071 Births of Dolní Vranov'], task: 'T0704', research: 'G0003', text: ['New source: Births of Dolní Vranov'], kinds: ['source'] },
    { head: 'h1', at: '2026-10-15T09:30:00Z', what: ['note'], task: 'T0705', research: 'G0003', text: ['Note on the marriages'], kinds: ['other'] },
] };

interface Diary { reads: string[] }

/** `GET /diary`: a day back with `days`, or a period `from`–`to` (diary.range); the days with work of it (of `line`). */
async function fakeDiary(page: Page, days: Record<string, Day>): Promise<Diary> {
    const d: Diary = { reads: [] };
    await page.route(`${BRIDGE}/diary*`, async (route: Route) => {
        const q = new URL(route.request().url()).searchParams;
        q.delete('app');
        q.delete('lang');
        d.reads.push(q.toString());
        const to = q.get('to') ?? q.get('day') ?? TODAY;
        const n = Number(q.get('days') ?? 1);
        const from = q.get('from') ?? new Date(Date.parse(`${to}T00:00:00Z`) - (n - 1) * 86_400_000).toISOString().slice(0, 10);
        const line = q.get('line');
        const inRange = Object.keys(days).filter(k => k >= from && k <= to).sort().reverse()
            .map(k => (line ? { ...days[k], entries: (days[k].entries as { line: { id: string } | null }[]).filter(e => e.line?.id === line) } : days[k]))
            .filter(x => (x.entries as unknown[]).length > 0);
        const last = Object.keys(days).filter(k => k < from).sort().reverse()[0];
        const body = { from, to, days: inRange, ...(inRange.length === 0 && last ? { last } : {}) };
        return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    });
    return d;
}

const section = (page: Page) => overview(page).locator('#ov-sec-timeline');
const label = (page: Page) => section(page).locator('.dv-day-label');
const periodButton = (page: Page) => section(page).locator('.dv-period');
const views = (page: Page) => section(page).locator('.dv-views [role="radio"]');
const menu = (page: Page) => page.locator('.dv-menu[role="menu"]');
const menuItem = (page: Page, value: string) => menu(page).locator(`.live-sec-menu__item[data-value="${value}"]`);
const kinds = (page: Page) => section(page).locator('.dv-kinds .research-overview__filter[data-kind]');
const kind = (page: Page, k: string) => section(page).locator(`.dv-kinds .research-overview__filter[data-kind="${k}"]`);
const found = (page: Page) => section(page).locator('.dv-found');
const dayHeads = (page: Page) => section(page).locator('.dv-dayhead');

async function follow(page: Page, features = FEATURES, days = periodDiary()): Promise<Diary> {
    await followManaged(page, { features, log: PERIOD_LOG });
    const d = await fakeDiary(page, days);
    await openOverview(page);
    await expect(label(page)).toHaveText('Today');
    return d;
}

async function pickPeriod(page: Page, value: string): Promise<void> {
    await periodButton(page).click();
    await expect(menu(page)).toBeVisible();
    await menuItem(page, value).click();
    await expect(menu(page)).toHaveCount(0);
}

async function pickRange(page: Page, from: string, to: string): Promise<void> {
    await pickPeriod(page, 'range');
    const pop = page.locator('.dv-range-pop');
    await expect(pop).toBeVisible();
    await pop.locator('input[type="date"]').nth(0).fill(from);
    await pop.locator('input[type="date"]').nth(1).fill(to);
    await pop.locator('.sent-day-pop__save').click();
    await expect(pop).toHaveCount(0);
}

/** The number on a chip ("People 3" → 3). */
async function chipN(page: Page, k: string): Promise<number> {
    return Number(/(\d+)$/.exec((await kind(page, k).innerText()).trim())?.[1] ?? NaN);
}

test.describe('the research diary: the period', () => {
    test.use({ timezoneId: 'UTC' });
    test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date(`${TODAY}T14:00:00Z`)); });

    test('the period menu; a week read at once, ‹ › by 7 days, Today back; Sessions and Changes by day; a month', async ({ page }) => {
        const d = await follow(page);
        await expect(periodButton(page)).toHaveText('Day ▾');
        await expect(periodButton(page)).toHaveAttribute('aria-expanded', 'false');
        await periodButton(page).click();
        await expect(periodButton(page)).toHaveAttribute('aria-expanded', 'true');
        // Never followed on this device: no Since last followed.
        await expect(menu(page).locator('.live-sec-menu__item')).toHaveCount(4);
        await expect(menu(page).locator('.live-sec-menu__item').nth(0)).toHaveAttribute('aria-checked', 'true');
        await expect(menu(page).locator('.live-sec-menu__item').nth(0)).toBeFocused();
        await expect(menuItem(page, 'week')).toContainText('15–21 Nov');
        await expect(menuItem(page, 'month')).toContainText('23 Oct – 21 Nov');
        // ↑ ↓ move, Esc closes with the focus back.
        await page.keyboard.press('ArrowDown');
        await expect(menuItem(page, 'week')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(menu(page)).toHaveCount(0);
        await expect(periodButton(page)).toBeFocused();
        // Enter picks.
        await page.keyboard.press('Enter');
        await expect(menu(page)).toBeVisible();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await expect(menu(page)).toHaveCount(0);
        await expect(label(page)).toHaveText('15–21 Nov');
        await expect(periodButton(page)).toHaveText('Week ▾');
        expect(d.reads.at(-1)).toBe(`day=${TODAY}&days=7`);
        // Sessions over a week: by day, newest first.
        await views(page).nth(2).click();
        await expect(dayHeads(page)).toHaveCount(2);
        await expect(dayHeads(page).nth(0)).toContainText('Today');
        await expect(dayHeads(page).nth(1)).toContainText('19 Nov');
        await expect(section(page).locator('.dv-sess-head')).toHaveCount(3);
        // Changes over a week: by day too.
        await views(page).nth(3).click();
        await expect(dayHeads(page)).toHaveCount(2);
        await expect(dayHeads(page)).toHaveText(['Today · 1 change', 'Thu 19 Nov · 1 change']);
        await expect(section(page).locator('.research-overview__group-head')).toHaveCount(2);
        // The changes of the direction's tasks count at the direction.
        await expect(section(page).locator('.dv-line-filters [role="radio"]')).toHaveText(['All 2', 'Ancestors of Ottilie Melichárková 1', 'The Talvanens of Dolní Vranov 1']);
        // ‹ goes 7 days back (the week before, read), Today back (nothing read again).
        await views(page).nth(2).click();
        const step = section(page).locator('.dv-day-step');
        await expect(step.nth(1)).toHaveAttribute('aria-disabled', 'true');
        await expect(section(page).locator('.dv-day-today')).toHaveCount(0);
        await step.nth(0).click();
        await expect(label(page)).toHaveText('8–14 Nov');
        expect(d.reads.at(-1)).toBe('day=2026-11-14&days=7');
        await expect(dayHeads(page)).toHaveCount(1);
        await expect(section(page).locator('.dv-sess-head')).toHaveCount(1);
        await expect(step.nth(1)).not.toHaveAttribute('aria-disabled', 'true');
        const asked = d.reads.length;
        await section(page).locator('.dv-day-today').click();
        await expect(label(page)).toHaveText('15–21 Nov');
        expect(d.reads.length).toBe(asked);
        // A month: 30 days in one read.
        await pickPeriod(page, 'month');
        await expect(label(page)).toHaveText('23 Oct – 21 Nov');
        expect(d.reads.at(-1)).toBe(`day=${TODAY}&days=30`);
        await expect(dayHeads(page)).toHaveCount(3);
        // Back to a day.
        await pickPeriod(page, 'day');
        await expect(label(page)).toHaveText('Today');
        await expect(periodButton(page)).toHaveText('Day ▾');
    });

    test('From–to of 40 days: two reads of at most 31 days; with diary.range one read; over 92 days the sentence and Show the last 92 days', async ({ page }) => {
        const d = await follow(page);
        await pickRange(page, '2026-10-13', TODAY);
        await expect(label(page)).toHaveText('13 Oct – 21 Nov');
        await expect(periodButton(page)).toHaveText('From–to ▾');
        await expect(periodButton(page)).toBeFocused();
        // The research's state draws the overview anew at any moment: the button keeps the focus.
        await page.evaluate(() => window.Strom.UI.renderResearchOverview());
        await expect(periodButton(page)).toBeFocused();
        // The second part is read after the first one's answer.
        await expect.poll(() => d.reads.slice(-2)).toEqual([`day=${TODAY}&days=31`, 'day=2026-10-21&days=9']);
        await views(page).nth(2).click();
        await expect(dayHeads(page)).toHaveCount(4);
        // ‹ by its length (40 days).
        await section(page).locator('.dv-day-step').nth(0).click();
        await expect(label(page)).toHaveText(/^3 Sept? – 12 Oct$/);
        // The dialog says a wrong order and stays.
        await pickPeriod(page, 'range');
        const pop = page.locator('.dv-range-pop');
        await pop.locator('input[type="date"]').nth(0).fill('2026-11-20');
        await pop.locator('input[type="date"]').nth(1).fill('2026-11-10');
        await pop.locator('.sent-day-pop__save').click();
        await expect(pop.locator('.sent-day-pop__error')).toHaveText('From must be before To.');
        await page.keyboard.press('Escape');
        await expect(pop).toHaveCount(0);
        // 100 days: nothing read, the sentence, Show the last 92 days, Older in the research.
        const asked = d.reads.length;
        await pickRange(page, '2026-08-14', TODAY);
        await expect(section(page).locator('.dv-state .live-empty')).toHaveText('The diary shows at most 92 days at once; 14 Aug – 21 Nov has 100 days.');
        await expect(section(page).locator('.dv-state .research-overview__older')).toHaveCount(1);
        expect(d.reads.length).toBe(asked);
        await section(page).locator('.dv-period-last').click();
        await expect(label(page)).toHaveText('22 Aug – 21 Nov');
        await expect(section(page).locator('.dv-state .live-empty')).toHaveCount(0);
        expect(d.reads.length).toBeGreaterThan(asked);
    });

    test('From–to with diary.range: one read from–to', async ({ page }) => {
        const d = await follow(page, [...FEATURES, 'diary.range']);
        await pickRange(page, '2026-10-13', TODAY);
        await expect(label(page)).toHaveText('13 Oct – 21 Nov');
        expect(d.reads.at(-1)).toBe(`from=2026-10-13&to=${TODAY}`);
        await views(page).nth(2).click();
        await expect(dayHeads(page)).toHaveCount(4);
    });

    test('Since last followed (this device): its time in the menu, the sessions after it, no ‹ ›', async ({ page }) => {
        await follow(page);
        // Closing the overview notes the tree followed now; made two days ago at 9:30 (the note this device keeps).
        await overview(page).locator('.research-overview__close').click();
        await expect(overview(page)).toHaveCount(0);
        await page.evaluate(() => {
            const key = 'strom-live-last-followed';
            const raw = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, string>;
            const trees = Object.keys(raw);
            if (trees.length !== 1) throw new Error('one tree noted');
            localStorage.setItem(key, JSON.stringify({ [trees[0]]: '2026-11-19T09:30:00Z' }));
        });
        await openOverview(page);
        await periodButton(page).click();
        await expect(menuItem(page, 'since')).toContainText('Since last followed');
        await expect(menuItem(page, 'since')).toContainText('19 Nov');
        await menuItem(page, 'since').click();
        await expect(label(page)).toContainText('since');
        await expect(section(page).locator('.dv-day-step')).toHaveCount(0);
        await views(page).nth(2).click();
        // The session of 19 Nov began before 9:30: not since then.
        await expect(section(page).locator('.dv-sess-head')).toHaveCount(2);
    });
});

test.describe('the research diary: the filters', () => {
    test.use({ timezoneId: 'UTC' });
    test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date(`${TODAY}T14:00:00Z`)); });

    // A direction with a long name (N1 of the check of 1130): its chip shortens with "…" within the section, the whole
    // name in the tooltip, the count always in sight; at 1024 (the overview's narrow column) and at 1440.
    for (const width of [1024, 1440]) {
        test(`a direction with a long name: its chip within the section, the name shortened, the count in sight (${width})`, async ({ page }) => {
            const long = 'Hrabánkovi-Wiesenthalovi z Dolního Vranova a okolních obcí Moravskoslezského kraje';
            const days = JSON.parse(JSON.stringify(periodDiary()).replaceAll(TALVANENS.name, long)) as Record<string, Day>;
            await followManaged(page, { features: FEATURES, log: PERIOD_LOG, size: { width, height: 800 } });
            await fakeDiary(page, days);
            await openOverview(page);
            const chip = section(page).locator('.dv-line-filters [data-filter="diary:G0003"]');
            await expect(chip).toHaveText(new RegExp(`^${long} \\d+$`));
            // The chip within the section (before the fix: 501 px, past the section's right edge).
            const outer = await chip.evaluate(c => ({ chip: c.getBoundingClientRect().toJSON(), sec: c.closest('#ov-sec-timeline')!.getBoundingClientRect().toJSON() }));
            expect(outer.chip.right).toBeLessThanOrEqual(outer.sec.right + 0.5);
            await expect(chip).toHaveAttribute('title', long);
            const box = await chip.evaluate(c => {
                const r = (e: Element) => e.getBoundingClientRect();
                const sec = r(c.closest('#ov-sec-timeline')!);
                const name = c.querySelector('.dv-chip-name') as HTMLElement;
                const n = r(c.querySelector('.dv-chip-n')!);
                return { chip: r(c), sec, n, shortened: name.scrollWidth > name.clientWidth };
            });
            expect(box.chip.left).toBeGreaterThanOrEqual(box.sec.left - 0.5);
            expect(box.chip.right).toBeLessThanOrEqual(box.sec.right + 0.5);
            // The count lies inside the chip and the window.
            expect(box.n.width).toBeGreaterThan(0);
            expect(box.n.right).toBeLessThanOrEqual(box.chip.right + 0.5);
            expect(box.n.right).toBeLessThanOrEqual(width);
            expect(box.shortened).toBe(true);
        });
    }

    test('kinds several at once, archive or place, the direction; the chips count what is drawn; Clear filters; Nothing for the filters', async ({ page }) => {
        await follow(page);
        await pickPeriod(page, 'week');
        await expect(label(page)).toHaveText('15–21 Nov');
        await expect(kinds(page)).toHaveText([/^People \d+$/, /^Sources \d+$/, /^Stories \d+$/, /^In vain \d+$/, /^Waiting \d+$/]);
        // No filter: no Clear filters.
        await expect(section(page).locator('.dv-kinds-bar .dv-clear')).toHaveCount(0);
        // People: the people's rows alone, as many as the chip says (K5.7).
        const people = await chipN(page, 'persons');
        await kind(page, 'persons').click();
        await expect(kind(page, 'persons')).toHaveAttribute('aria-pressed', 'true');
        await expect(kind(page, 'persons')).toBeFocused();
        const rows = found(page).locator(':scope > .research-overview__rows > li');
        await expect(rows).toHaveCount(people);
        await expect(found(page).locator('.dv-head')).toHaveCount(1);
        // In vain as well (several at once): both parts, each its chip's number.
        const vain = await chipN(page, 'vain');
        await kind(page, 'vain').click();
        await expect(kind(page, 'persons')).toHaveAttribute('aria-pressed', 'true');
        await expect(kind(page, 'vain')).toHaveAttribute('aria-pressed', 'true');
        await expect(rows).toHaveCount(people + vain);
        await expect(section(page).locator('.dv-kinds-bar .dv-clear')).toHaveText('Clear filters');
        // Archive or place: a menu of Archives, Books, Places with numbers; one picked.
        const place = section(page).locator('.dv-place');
        await expect(place).toHaveText('Archive or place ▾');
        await place.click();
        await expect(menu(page).locator('.live-sec-menu__sub')).toHaveText(['Archives', 'Books', 'Places']);
        await expect(menu(page).locator('.live-sec-menu__item').nth(0)).toHaveAttribute('aria-checked', 'true');
        await menu(page).locator('.live-sec-menu__item', { hasText: 'Parish office of Dolní Vranov' }).click();
        await expect(place).toHaveText('Parish office of Dolní Vranov ▾');
        await expect(place).toHaveAttribute('aria-pressed', 'true');
        await expect(place).toBeFocused();
        // At that archive nobody was found: the vain search alone, the chips counting at the place.
        expect(await chipN(page, 'persons')).toBe(0);
        await expect(kind(page, 'persons')).toHaveClass(/research-overview__filter--empty/);
        await expect(rows).toHaveCount(await chipN(page, 'vain'));
        await expect(found(page).locator('.dv-head')).toHaveText(/^Searched in vain · 1$/);
        // In vain off again: People at that archive is nothing; the sentence and Clear filters.
        await kind(page, 'vain').click();
        await expect(section(page).locator('.dv-filters-none .live-empty')).toContainText('Nothing for the filters:');
        await expect(section(page).locator('.dv-filters-none .live-empty')).toContainText('Parish office of Dolní Vranov');
        await expect(found(page)).toHaveCount(0);
        await section(page).locator('.dv-filters-none .dv-clear').click();
        await expect(kind(page, 'persons')).toHaveAttribute('aria-pressed', 'false');
        await expect(place).toHaveText('Archive or place ▾');
        await expect(kind(page, 'persons')).toBeFocused();
        // The filters hold in Sessions too: a direction and a kind, the sessions that left it.
        await views(page).nth(2).click();
        const lines = section(page).locator('.dv-line-filters [role="radio"]');
        await expect(lines).toHaveCount(3);
        await lines.filter({ hasText: 'Ancestors of Ottilie' }).click();
        await expect(section(page).locator('.dv-sess-head')).toHaveCount(2);
        await kind(page, 'vain').click();
        await expect(section(page).locator('.dv-sess-head')).toHaveCount(1);
        await section(page).locator('.dv-kinds-bar .dv-clear').click();
        await expect(lines.nth(0)).toHaveAttribute('aria-checked', 'true');
        await expect(section(page).locator('.dv-sess-head')).toHaveCount(3);
    });

    test('a name\'s menu (right click, Shift+F10): Only this person as a pill with ×, its rows alone; × clears it', async ({ page }) => {
        await follow(page);
        const jan = found(page).locator('.live-person-link', { hasText: 'Jan Fíšek' }).first();
        await jan.click({ button: 'right' });
        await expect(menu(page)).toBeVisible();
        await expect(menu(page).locator('.live-sec-menu__item')).toHaveText(['Show in the tree', 'Only this person']);
        await page.keyboard.press('Escape');
        await expect(menu(page)).toHaveCount(0);
        await expect(jan).toBeFocused();
        await page.keyboard.press('Shift+F10');
        await expect(menu(page)).toBeVisible();
        await menu(page).locator('.live-sec-menu__item', { hasText: 'Only this person' }).click();
        const pill = section(page).locator('.dv-filter-x');
        await expect(pill).toHaveText('Jan Fíšek ×');
        await expect(pill).toHaveAttribute('aria-pressed', 'true');
        await expect(pill).toBeFocused();
        await expect(found(page).locator('.live-person-link')).toHaveText(['Jan Fíšek']);
        await expect(section(page).locator('.dv-kinds-bar .dv-clear')).toHaveCount(1);
        await pill.click();
        await expect(pill).toHaveCount(0);
        await expect(found(page).locator('.live-person-link', { hasText: 'Marie Fíšková' })).toHaveCount(1);
    });

    test('Archive or place over more than 12: a search in the menu keeps the matching ones and their heading; ↓ Enter picks', async ({ page }) => {
        const searches = Array.from({ length: 14 }, (_, i) => ({ question: `Who lived in house ${i + 1}?`, method: 'index', result: 'negative', archive: { name: `Archive of Vranov ${i + 1}` } }));
        const places = Array.from({ length: 2 }, (_, i) => fact('P0050', 'Marie Fíšková', `E07${10 + i}`, { kind: 'RESI', date: String(1880 + i), place: `Dolní Vranov ${i + 1}` }));
        await follow(page, FEATURES, { [TODAY]: day(TODAY, [session(`${TODAY}T08:00:00Z`, { id: 'N0711', line: TALVANENS, result: 'found', searches, facts: places })]) });
        const place = section(page).locator('.dv-place');
        await place.click();
        const field = menu(page).locator('.live-sec-menu__search');
        await expect(field).toBeFocused();
        await expect(field).toHaveAttribute('placeholder', 'Find in the list');
        await expect(menu(page).locator('.live-sec-menu__sub')).toHaveText(['Archives', 'Places']);
        await expect(menu(page).locator('.live-sec-menu__item:visible')).toHaveCount(17);
        await field.fill('vranov 12');
        // All stays; the places' heading goes with its places.
        await expect(menu(page).locator('.live-sec-menu__item:visible .live-sec-menu__label')).toHaveText(['All', 'Archive of Vranov 12 1']);
        // The number is not searched.
        await field.fill('vranov 1 1');
        await expect(menu(page).locator('.live-sec-menu__item:visible')).toHaveCount(1);
        await field.fill('vranov 12');
        await expect(menu(page).locator('.live-sec-menu__sub:visible')).toHaveText(['Archives']);
        await field.fill('dolní');
        await expect(menu(page).locator('.live-sec-menu__sub:visible')).toHaveText(['Places']);
        await page.keyboard.press('ArrowDown');
        await expect(menu(page).locator('.live-sec-menu__item').nth(0)).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await expect(menu(page)).toHaveCount(0);
        await expect(place).toHaveText('Dolní Vranov 1 ▾');
        await expect(place).toBeFocused();
        await expect(found(page).locator('.dv-facts > li')).toHaveCount(1);
    });

    test('⧉ takes the period and the filters to the own window; nothing asked of the bridge from the window', async ({ page }) => {
        const d = await follow(page);
        await pickPeriod(page, 'week');
        await expect(label(page)).toHaveText('15–21 Nov');
        await kind(page, 'vain').click();
        await expect(kind(page, 'vain')).toHaveAttribute('aria-pressed', 'true');
        const asked = d.reads.length;
        const [popup] = await Promise.all([page.waitForEvent('popup'), overview(page).locator('.research-overview__head .research-overview__window').click()]);
        const fromWindow: string[] = [];
        popup.on('request', (req) => { if (req.url().startsWith(BRIDGE.slice(0, 22))) fromWindow.push(req.url()); });
        await popup.waitForLoadState('domcontentloaded');
        const win = popup.locator('#research-overview #ov-sec-timeline');
        await expect(win.locator('.dv-day-label')).toHaveText('15–21 Nov');
        await expect(win.locator('.dv-period')).toHaveText('Week ▾');
        await expect(win.locator('.dv-kinds .research-overview__filter[data-kind="vain"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(win.locator('.dv-found .dv-head')).toHaveText([/^Searched in vain · \d+$/]);
        expect(d.reads.length).toBe(asked);
        expect(fromWindow).toEqual([]);
    });
});
