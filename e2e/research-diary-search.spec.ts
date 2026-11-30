/**
 * The research diary searched (spec 142 §21): the field under the period row narrows the view to what the words
 * match, marked (mark.tv-hit), with "Found n of m"; nothing in the period shows the frame with Clear search and the
 * whole research's search: with `diary.search` its diary (`GET /diary/search?q=&lang=`, a match opening its day with
 * the same search, a new text asked once after a pause of typing, 400 diary.q said, an archive's empty answer),
 * without it the names of the whole research (`GET /people?q=`, `people.search`). On a phone a magnifier in the
 * period row opens the field. A fake bridge with invented data; a fixed clock and zone (away from midnight).
 */

import { test, expect, Page, Route } from '@playwright/test';
import { BRIDGE, followManaged, openOverview, overview } from './live-directions-bridge';

const BASE_FEATURES = ['directions.edit', 'directions.order', 'queue.page', 'diary'];
const TODAY = '2026-11-21';
const VRANOV = { id: 'G0003', name: 'The Talvanens of Dolní Vranov' };

type Day = Record<string, unknown>;

function session(started: string, o: Record<string, unknown> = {}): Record<string, unknown> {
    return { id: 'N0801', started, ended: started.replace(/T(\d\d)/, (_, h) => `T${String(Number(h) + 1).padStart(2, '0')}`), state: 'closed',
        line: VRANOV, about: [], searches: [], persons: [], facts: [], ...o };
}

function day(d: string, entries: Record<string, unknown>[]): Day {
    return { day: d, sessions: entries.length, tasksDone: 0, tasksParked: 0, persons: 0, facts: 0, summary: [], about: [], entries };
}

const fact = (owner: string, name: string, id: string, f: Record<string, unknown>) => ({ owner, name, fact: { id, status: 'proven', ...f } });

/** Today: Ottilie born in Dolní Vranov and a search in vain for Aarno; 12 Nov: Kvido Zbořil found. */
function searchDiary(): Record<string, Day> {
    return {
        [TODAY]: day(TODAY, [
            session(`${TODAY}T08:00:00Z`, {
                id: 'N0801', result: 'found', task: { id: 'T0801', what: 'Births of Dolní Vranov', outcome: 'done' },
                persons: [{ id: 'P0801', name: 'Ottilie Melichárková', years: '1871–' }],
                facts: [fact('P0801', 'Ottilie Melichárková', 'E0801', { kind: 'BIRT', date: '3 MAY 1871', place: 'Dolní Vranov' })],
            }),
            session(`${TODAY}T10:00:00Z`, {
                id: 'N0802', result: 'not-found', task: { id: 'T0802', what: 'Death of Aarno Talvanen', outcome: 'parked' },
                searches: [{ question: 'When did Aarno Talvanen die?', method: 'page-by-page', result: 'negative', book: { title: 'Deaths 9' } }],
            }),
        ]),
        '2026-11-12': day('2026-11-12', [
            session('2026-11-12T09:00:00Z', {
                id: 'N0803', result: 'found', task: { id: 'T0803', what: 'Marriages of Kostelec', outcome: 'done' },
                persons: [{ id: 'P0802', name: 'Kvido Zbořil', years: '1840–1902' }],
                facts: [fact('P0802', 'Kvido Zbořil', 'E0802', { kind: 'MARR', date: '1866', place: 'Kostelec' })],
            }),
        ]),
    };
}

const JSON_HEADERS = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };

/** `GET /diary`: the days with work of the day (or `days` back). */
async function fakeDiary(page: Page, days: Record<string, Day>): Promise<string[]> {
    const reads: string[] = [];
    await page.route(`${BRIDGE}/diary*`, async (route: Route) => {
        const q = new URL(route.request().url()).searchParams;
        q.delete('app');
        q.delete('lang');
        reads.push(q.toString());
        const to = q.get('to') ?? q.get('day') ?? TODAY;
        const n = Number(q.get('days') ?? 1);
        const from = q.get('from') ?? new Date(Date.parse(`${to}T00:00:00Z`) - (n - 1) * 86_400_000).toISOString().slice(0, 10);
        const inRange = Object.keys(days).filter(k => k >= from && k <= to).sort().reverse().map(k => days[k]);
        return route.fulfill({ status: 200, headers: JSON_HEADERS, body: JSON.stringify({ from, to, days: inRange }) });
    });
    return reads;
}

/** `GET /diary/search` or `GET /people`: each text asked, answered by `answer`. */
async function fakeWhole(page: Page, path: 'diary/search' | 'people', answer: (q: string) => { status: number; body: unknown }): Promise<string[]> {
    const asked: string[] = [];
    await page.route(url => url.pathname.endsWith(`/${path}`) && url.href.startsWith(BRIDGE), async (route: Route) => {
        const q = new URL(route.request().url()).searchParams;
        asked.push(`${q.get('q')}${q.has('lang') ? `|${q.get('lang')}` : ''}`);
        const a = answer(q.get('q') ?? '');
        return route.fulfill({ status: a.status, headers: JSON_HEADERS, body: JSON.stringify(a.body) });
    });
    return asked;
}

const section = (page: Page) => overview(page).locator('#ov-sec-timeline');
const label = (page: Page) => section(page).locator('.dv-day-label');
const field = (page: Page) => section(page).locator('.research-overview__section-search-input');
const status = (page: Page) => section(page).locator('.research-overview__search-status');
const empty = (page: Page) => section(page).locator('.research-overview__search-empty');
const searchAll = (page: Page) => empty(page).locator('.research-overview__search-all');
const whole = (page: Page) => section(page).locator('.dv-whole');
const hits = (page: Page) => section(page).locator('mark.tv-hit');

async function follow(page: Page, features: string[]): Promise<string[]> {
    await followManaged(page, { features, log: { entries: [] } });
    const reads = await fakeDiary(page, searchDiary());
    await openOverview(page);
    await expect(label(page)).toHaveText('Today');
    return reads;
}

test.describe('the research diary: the search', () => {
    test.use({ timezoneId: 'UTC' });
    test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date(`${TODAY}T14:00:00Z`)); });

    test('a match narrows the view and is marked; nothing for the period says so, Clear search back', async ({ page }) => {
        await follow(page, BASE_FEATURES);
        await expect(field(page)).toHaveAttribute('placeholder', 'Search the diary');
        await field(page).fill('vranov');
        await expect(status(page)).toHaveText(/^Found \d+ of \d+$/);
        await expect(hits(page).first()).toHaveText(/Vranov/);
        await expect(section(page)).not.toContainText('Aarno Talvanen');
        // Letters without their marks; two words both kept (each marked).
        await field(page).fill('melicharkova vranov');
        await expect(status(page)).toHaveText(/^Found \d+ of \d+$/);
        await expect(hits(page).filter({ hasText: 'Melichárková' }).first()).toBeVisible();
        await expect(hits(page).filter({ hasText: 'Vranov' }).first()).toBeVisible();
        // Nothing in the period: the frame, no whole search without a feature for it.
        await field(page).fill('Zbořil');
        await expect(empty(page)).toContainText('Nothing for “Zbořil” in 21 Nov.');
        await expect(searchAll(page)).toHaveCount(0);
        await expect(section(page).locator('.dv-nothing')).toHaveCount(0);
        await empty(page).locator('.research-overview__search-cancel').click();
        await expect(field(page)).toHaveValue('');
        await expect(empty(page)).toHaveCount(0);
        await expect(section(page)).toContainText('Aarno Talvanen');
    });

    test('the whole diary searched (D3): one read, a match opens its day with the same search; a new text after a pause', async ({ page }) => {
        const reads = await follow(page, [...BASE_FEATURES, 'diary.search', 'people.search']);
        const asked = await fakeWhole(page, 'diary/search', q => ({ status: 200, body: {
            q, matches: q === 'Zbořil' ? [
                { day: '2026-11-12', entry: 'N0803', at: '2026-11-12T09:30:00Z', kind: 'person', id: 'P0802', text: 'Kvido Zbořil',
                    who: { id: 'P0802', name: 'Kvido Zbořil' } },
            ] : [],
        } }));
        await field(page).fill('Zbořil');
        await expect(empty(page)).toContainText('Nothing for “Zbořil” in 21 Nov.');
        // Asked by its button only (no read while typing in the period).
        expect(asked).toEqual([]);
        await expect(searchAll(page)).toHaveText('Search the whole research');
        await searchAll(page).click();
        await expect(whole(page).locator('.dv-match')).toHaveCount(1);
        expect(asked).toEqual(['Zbořil|en']);
        await expect(searchAll(page)).toHaveCount(0);
        await expect(whole(page).locator('.dv-head')).toHaveText('In the whole research · 1');
        const match = whole(page).locator('.dv-match').first();
        await expect(match.locator('.research-overview__row-time')).toHaveText('person');
        await expect(match.locator('mark.tv-hit')).toHaveText('Zbořil');
        await expect(match.locator('.dv-match-open')).toHaveAttribute('title', /^Open /);
        // Typing on: one read after the pause, of the whole text.
        await expect(field(page)).toBeFocused();
        await field(page).evaluate((i: HTMLInputElement) => i.setSelectionRange(i.value.length, i.value.length));
        await field(page).pressSequentially('ová', { delay: 60 });
        await expect(whole(page).locator('.live-empty')).toHaveText('Nothing for “Zbořilová” in the whole research either.');
        expect(asked).toEqual(['Zbořil|en', 'Zbořilová|en']);
        // Back to the match; its day opens with the same search.
        await field(page).fill('Zbořil');
        await expect(whole(page).locator('.dv-match')).toHaveCount(1);
        expect(asked).toEqual(['Zbořil|en', 'Zbořilová|en', 'Zbořil|en']);
        await whole(page).locator('.dv-match-open').first().click();
        await expect(label(page)).toHaveText('Thu 12 Nov');
        expect(reads.at(-1)).toBe('day=2026-11-12');
        await expect(field(page)).toHaveValue('Zbořil');
        await expect(empty(page)).toHaveCount(0);
        await expect(status(page)).toHaveText(/^Found \d+ of \d+$/);
        await expect(hits(page).first()).toHaveText('Zbořil');
    });

    test('a text the bridge refuses (400 diary.q) is said; an archive answers no matches', async ({ page }) => {
        await follow(page, [...BASE_FEATURES, 'diary.search']);
        let refuse = true;
        const asked = await fakeWhole(page, 'diary/search', q => (refuse ? { status: 400, body: { code: 'diary.q' } } : { status: 200, body: { q, matches: [] } }));
        await field(page).fill('Kostelec');
        await searchAll(page).click();
        await expect(whole(page).locator('.dv-note')).toHaveText('The whole research is searched for a text of 1–200 characters with a letter or a digit.');
        expect(asked).toEqual(['Kostelec|en']);
        refuse = false;
        await field(page).fill('Kostelec 7');
        await expect(whole(page).locator('.live-empty')).toHaveText('Nothing for “Kostelec 7” in the whole research either.');
        expect(asked).toEqual(['Kostelec|en', 'Kostelec 7|en']);
    });

    test('without the diary search: the names of the whole research (at most 8), with what is not searched', async ({ page }) => {
        await follow(page, [...BASE_FEATURES, 'people.search']);
        const asked = await fakeWhole(page, 'people', () => ({ status: 200, body: { people: [
            { id: 'P0802', name: 'Kvido Zbořil', span: '1840–1902' },
            { id: 'P0803', name: 'Žofie Zbořilová', span: '1845–' },
        ] } }));
        await field(page).fill('Zbořil');
        await expect(searchAll(page)).toHaveText('Search names in the whole research');
        await searchAll(page).click();
        await expect(whole(page).locator('.dv-head')).toHaveText('Names in the whole research · 2');
        expect(asked).toEqual(['Zbořil']);
        await expect(whole(page).locator('.dv-find')).toHaveCount(2);
        await expect(whole(page).locator('.dv-find').first()).toContainText('Kvido Zbořil');
        await expect(whole(page).locator('.dv-find').first().locator('.dv-status')).toHaveText('1840–1902');
        await expect(whole(page).locator('mark.tv-hit').first()).toHaveText('Zbořil');
        await expect(whole(page).locator('.dv-note')).toContainText('Only names of people (at most 8)');
    });

    test('a phone: the magnifier in the period row opens the field with Close; a dot while a text searches', async ({ page }) => {
        // Opened wide, then a phone's width (no touch: a touch phone never asks the bridge): the overview's sheet.
        await follow(page, BASE_FEATURES);
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(overview(page)).toHaveClass(/research-overview--sheet/);
        const glass = section(page).locator('.dv-glass');
        await expect(glass).toBeVisible();
        await expect(field(page)).toHaveCount(0);
        await glass.click();
        await expect(field(page)).toBeFocused();
        await expect(section(page).locator('.dv-day.is-search')).toBeVisible();
        await field(page).fill('vranov');
        await expect(status(page)).toHaveText(/^Found \d+ of \d+$/);
        await section(page).locator('.dv-search-close').click();
        await expect(glass).toBeFocused();
        await expect(glass).toHaveClass(/has-new/);
        await expect(hits(page).first()).toHaveText(/Vranov/);
    });
});
