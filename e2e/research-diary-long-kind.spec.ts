/**
 * The research diary's details with a long kind (spec 142 K6.8 "nothing overflows"): a detail of a kind the research
 * describes itself (an event without a kind, its ~90 characters long description) must not squeeze its date, place
 * and how sure into a column of one letter (the text running down letter by letter). In What happened, By person and Sessions,
 * in the docked panel (1440), the overlay (1024), the sheet of a phone (390) and the own window (wide, with "where"
 * on the right, and narrow): the cell of the date is at least as wide as its longest word and at most three lines
 * high; the kind wraps by words, never by letters. A fake bridge with invented data; a fixed clock and zone.
 */

import { test, expect, Page, Route, Locator } from '@playwright/test';
import { BRIDGE, followManaged, openOverview, overview } from './live-directions-bridge';

const FEATURES = ['directions.edit', 'directions.order', 'queue.page', 'diary'];
const TODAY = '2026-11-21';
const LONG = 'Sold the mill by the weir to his son-in-law Kaarlo, keeping the back room for himself and his wife';
const LONG2 = 'Lifelong right to the back room of the mill (firewood, a cow\'s keep, 15 florins every Easter)';

const LINE = { id: 'G0003', name: 'The Talvanens of Dolní Vranov' };

/** One session that found two details of long kinds at one person (each with its own where) and one at another. */
const DAY = {
    day: TODAY, sessions: 1, tasksDone: 1, tasksParked: 0, persons: 0, facts: 3, summary: [], about: [], entries: [{
        id: 'N0951', started: `${TODAY}T08:00:00Z`, ended: `${TODAY}T09:00:00Z`, state: 'closed', line: LINE, about: [], searches: [], persons: [],
        result: 'found', task: { id: 'T0951', what: 'Land register of Dolní Vranov', outcome: 'done' },
        facts: [
            { owner: 'P0951', name: 'Aarno Talvanen', fact: { id: 'E0951', kind: 'EVEN', label: LONG, status: 'proven', date: '14 MAY 1841', place: 'Dolní Vranov' },
                where: { book: 'Land register Dolní Vranov 4', archive: 'Land archive', image: '112' } },
            { owner: 'P0951', name: 'Aarno Talvanen', fact: { id: 'E0952', kind: 'EVEN', label: LONG2, status: 'probable', date: '1841', place: 'Dolní Vranov' },
                where: { book: 'Land register Dolní Vranov 5', archive: 'Land archive', image: '7' } },
            { owner: 'P0952', name: 'Kaarlo Talvanen', fact: { id: 'E0953', kind: 'EVEN', label: LONG, status: 'proven', date: '14 MAY 1841', place: 'Dolní Vranov' },
                where: { book: 'Land register Dolní Vranov 4', archive: 'Land archive', image: '112' } },
        ],
    }],
};

async function fakeDiary(page: Page): Promise<void> {
    await page.route(`${BRIDGE}/diary*`, (route: Route) => route.fulfill({
        status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: JSON.stringify({ from: TODAY, to: TODAY, days: [DAY] }),
    }));
}

/** The overview (in the own window's columns the views stand outside the section's body). */
const root = (p: Page) => p.locator('#research-overview');

/**
 * Each detail with a long kind: the width of its date cell and of its longest word, its height in lines, and the
 * same for the kind (a word never broken).
 */
async function cells(sec: Locator, sessions: boolean): Promise<{ text: string; w: number; word: number; lines: number; kindW: number; kindWord: number }[]> {
    const [row, kindOf] = sessions ? ['.dv-sess .research-overview__row', '.research-overview__row-time'] : ['.dv-facts > li', '.dv-fact-kind'];
    return sec.locator(row).evaluateAll((lis, kindOf) => lis.filter(li => (li.querySelector(kindOf)?.textContent ?? '').length > 40).map((li) => {
        const longestWord = (cell: Element): number => {
            const probe = document.createElement('span');
            probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap';
            cell.appendChild(probe);
            let max = 0;
            for (const w of (cell.textContent ?? '').split(/\s+/).filter(Boolean)) {
                probe.textContent = w;
                max = Math.max(max, probe.getBoundingClientRect().width);
            }
            probe.remove();
            return max;
        };
        const kind = li.querySelector(kindOf) as HTMLElement;
        const said = kind.nextElementSibling as HTMLElement;
        // The lines its text takes from the date on (the cell itself stretches to the row, as high as the kind beside
        // it; a session's row names the person first).
        const range = document.createRange();
        range.selectNodeContents(said);
        const date = [...said.childNodes].find(n => n.nodeType === Node.TEXT_NODE && /\d/.test(n.textContent ?? ''));
        if (date) range.setStartBefore(date);
        const lines = new Set([...range.getClientRects()].filter(r => r.width > 0).map(r => Math.round(r.bottom))).size;
        return {
            text: said.textContent ?? '', w: said.getBoundingClientRect().width, word: longestWord(said),
            lines, kindW: kind.getBoundingClientRect().width, kindWord: longestWord(kind),
        };
    }), kindOf);
}

async function checkView(sec: Locator, view: string, label: string): Promise<void> {
    await sec.locator('.dv-views [role="radio"]', { hasText: view }).click();
    await expect(sec.locator('.dv-views [role="radio"]', { hasText: view })).toHaveAttribute('aria-checked', 'true');
    const sessions = view === 'Sessions';
    await expect(sec.locator(sessions ? '.dv-sess .research-overview__row-time' : '.dv-fact-kind', { hasText: LONG2 })).toBeVisible();
    const found = await cells(sec, sessions);
    expect(found.length, `${label} ${view}`).toBeGreaterThanOrEqual(3);
    for (const c of found) {
        expect(c.w, `${label} ${view}: the date cell "${c.text}" as wide as its longest word`).toBeGreaterThanOrEqual(c.word - 0.5);
        expect(c.lines, `${label} ${view}: the date cell "${c.text}" at most 3 lines`).toBeLessThanOrEqual(3);
        expect(c.kindW, `${label} ${view}: the kind wraps by words`).toBeGreaterThanOrEqual(c.kindWord - 0.5);
    }
    const over = await sec.locator('.research-overview__body').evaluateAll(bs => Math.max(...bs.map(b => b.scrollWidth - b.clientWidth)));
    expect(over, `${label} ${view}: nothing wider than the body`).toBeLessThanOrEqual(0);
}

async function checkBoth(sec: Locator, label: string): Promise<void> {
    await checkView(sec, 'What happened', label);
    await checkView(sec, 'By person', label);
    await checkView(sec, 'Sessions', label);
}

test.describe('the research diary: a detail with a long kind', () => {
    test.use({ timezoneId: 'UTC' });
    test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date(`${TODAY}T14:00:00Z`)); });

    async function follow(page: Page, width: number, height: number): Promise<Locator> {
        await page.setViewportSize({ width, height });
        await followManaged(page, { features: FEATURES });
        await fakeDiary(page);
        await openOverview(page);
        const sec = root(page);
        await expect(sec.locator('.dv-day-label')).toHaveText('Today');
        return sec;
    }

    test('the docked panel at 1440 and the overlay at 1024: the date beside a long kind stays readable', async ({ page }) => {
        const sec = await follow(page, 1440, 900);
        await expect(overview(page)).toHaveClass(/research-overview--docked/);
        await checkBoth(sec, 'docked 1440');
        await page.setViewportSize({ width: 1024, height: 768 });
        await checkBoth(sec, '1024');
    });

    test('a phone 390 (without touch: a touch phone never asks the bridge): the date beside a long kind stays readable', async ({ page }) => {
        const sec = await follow(page, 1440, 900);
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(overview(page)).toHaveClass(/research-overview--sheet/);
        await checkBoth(sec, 'phone 390');
    });

    test('the own window, wide (where on the right) and narrow: the date beside a long kind stays readable', async ({ page }) => {
        await follow(page, 1440, 900);
        const [popup] = await Promise.all([page.waitForEvent('popup'), overview(page).locator('.research-overview__head .research-overview__window').click()]);
        await popup.waitForLoadState('domcontentloaded');
        await expect(popup.locator('#research-overview.research-overview--window')).toBeVisible();
        const sec = root(popup);
        for (const width of [1200, 700, 420]) {
            await popup.setViewportSize({ width, height: 800 });
            await checkBoth(sec, `window ${width}`);
        }
    });
});
