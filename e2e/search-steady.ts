import { test, expect, Page, Route } from '@playwright/test';
import { BRIDGE, fakeBridge, openResearch, poll, researchGed } from './research-bridge.js';

/**
 * The search at the top of the tree never changes under the hand: the people come at once, everything else (the
 * other types, the research) after a pause in typing and only under them; a press takes the row that was under the
 * pointer when it was made, also when the page was computing then; Enter takes from what is written. On a slowed
 * processor (Chromium), with the index of the other types and the research's answer late. Invented people.
 */

const REPLY = {
    total: 2,
    hits: [
        { id: 'T0815', type: 'task', label: 'Hrotek v Brodci', snippet: 'oddací záznam', field: 'what' },
        { id: 'I0031', type: 'input', label: 'Přepis: matrika Brodec', snippet: '… Hrotek, mlynář …', field: 'transcript' },
    ],
    groups: [{ type: 'input', total: 1 }, { type: 'task', total: 1 }],
};

const GIVEN = ['Vavřinec', 'Ludmila', 'Bohumil', 'Jáchym', 'Dorota', 'Kryštof', 'Apolena', 'Matouš'];

/** People with notes, so that the index of the other types takes several parts. */
function people(count: number): string[] {
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
        const last = i % 40 === 0 ? 'Hrotek' : i % 40 === 1 ? 'Mlynárek' : `Kvělínský${i % 97}`;
        out.push(`0 @P${1000 + i}@ INDI`, `1 NAME ${GIVEN[i % GIVEN.length]} /${last}/`, '1 SEX M', '1 BIRT', `2 DATE ${1700 + (i % 200)}`,
            `2 PLAC Brodec ${i % 50}`, ...(i % 20 === 3 ? ['1 NOTE Hrotek byl kmotrem, Mlynárek svědkem.'] : []));
    }
    return out;
}

const picker = (page: Page) => page.locator('#toolbar-search-picker');
const input = (page: Page) => picker(page).locator('.person-picker-input');
const rows = (page: Page) => picker(page).locator('.person-picker-item[data-id]');
const notes = (page: Page) => picker(page).locator('.person-picker-group[data-group="note"]');
const inres = (page: Page) => picker(page).locator('.person-picker-group[data-group="inres"]');

interface Opened { asks: string[] }

async function open(page: Page, width: number, opts: { researchMs?: number; idleMs?: number; slow?: number } = {}): Promise<Opened> {
    const state: Opened = { asks: [] };
    await page.setViewportSize({ width: 1440, height: 900 });
    if (opts.idleMs) {
        await page.addInitScript(ms => {
            (window as unknown as { requestIdleCallback: unknown }).requestIdleCallback = (cb: () => void) => setTimeout(cb, ms);
        }, opts.idleMs);
    }
    await fakeBridge(page, { features: ['find'], links: ['send', 'open', 'live', 'app', 'setup'] });
    await page.route(url => url.href.startsWith(`${BRIDGE}/find`), async (route: Route) => {
        state.asks.push(new URL(route.request().url()).searchParams.get('q') ?? '');
        if (opts.researchMs) await new Promise(r => setTimeout(r, opts.researchMs));
        await route.fulfill({
            status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json', 'cache-control': 'no-store' },
            body: JSON.stringify(REPLY),
        }).catch(() => { /* the app gave up on it */ });
    });
    await openResearch(page, { ged: researchGed(undefined, people(1200)) });
    await poll(page);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    // Who a row opens.
    await page.evaluate(() => {
        const w = window as unknown as { __picked: string[] };
        w.__picked = [];
        const r = window.Strom.TreeRenderer as unknown as { setFocus: (id: string) => Promise<void> };
        const was = r.setFocus.bind(r);
        r.setFocus = (id: string) => { w.__picked.push(id); return was(id); };
    });
    if (opts.slow && page.context().browser()?.browserType().name() === 'chromium') {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: opts.slow });
    }
    const button = page.locator('#search-open-btn');
    if (await button.isVisible()) await button.click();
    await input(page).click();
    return state;
}

/** The row the arrows chose. */
const chosenRow = (page: Page) => picker(page).locator('.person-picker-item.selected').getAttribute('data-id');
const picked = (page: Page) => page.evaluate(() => (window as unknown as { __picked: string[] }).__picked);

interface Spot { id: string; x: number; y: number; w: number; h: number; same: boolean }

/** Every person row of the list: where it is; `same`: the element marked before is the same one. */
const spots = (page: Page, mark = false): Promise<Spot[]> => page.evaluate(mark =>
    [...document.querySelectorAll<HTMLElement>('#toolbar-search-picker .person-picker-item[data-id]')].map(el => {
        const e = el as HTMLElement & { __marked?: boolean };
        if (mark) e.__marked = true;
        const r = el.getBoundingClientRect();
        return { id: el.dataset.id!, x: r.x, y: r.y, w: r.width, h: r.height, same: !!e.__marked };
    }), mark);

/** Keep the page computing, then put another query into the field, all in one task: what a slow computer does. */
async function computeThenSearch(page: Page, query: string, ms: number): Promise<void> {
    await page.evaluate(({ query, ms }) => {
        setTimeout(() => {
            const until = performance.now() + ms;
            while (performance.now() < until) { /* computing */ }
            const el = document.querySelector<HTMLInputElement>('#toolbar-search-picker .person-picker-input')!;
            el.value = query;
            el.dispatchEvent(new InputEvent('input', { bubbles: true }));
        }, 60);
    }, { query, ms });
    await new Promise(r => setTimeout(r, 200));
}

async function middle(page: Page, at: number): Promise<{ id: string; x: number; y: number }> {
    const s = (await spots(page))[at];
    return { id: s.id, x: s.x + s.w / 3, y: s.y + s.h / 2 };
}

export function steadySearchTests(widths: readonly number[]): void {
    for (const width of widths) {
        test.describe(`the search of the tree holds still (${width})`, () => {
            test('while typing only the people are searched; the rest comes by itself after a pause', async ({ page }) => {
                const s = await open(page, width, { researchMs: 100 });
                for (const ch of 'Hrote') {
                    await input(page).press(ch);
                    await page.waitForTimeout(60);
                    await expect(picker(page).locator('.person-picker-group:not([data-group="person"])')).toHaveCount(0);
                }
                expect(s.asks).toEqual([]);
                await expect(rows(page).first()).toContainText('Hrotek');
                // The types are there at once, their numbers when they are known.
                const chip = picker(page).locator('.person-picker-types [data-type="note"]');
                await expect(chip).toHaveText('Notes');
                await expect(notes(page)).toBeVisible();
                await expect(inres(page)).toBeVisible();
                await expect(chip).toHaveText(/^Notes \d+$/);
                expect(s.asks).toEqual(['Hrote']);
            });

            test('what comes later moves no person, no choice and no focus', async ({ page }) => {
                await open(page, width, { researchMs: 900, idleMs: 120, slow: 4 });
                await input(page).pressSequentially('hrotek', { delay: 30 });
                await expect(rows(page).first()).toContainText('Hrotek');
                await expect(picker(page).locator('.person-picker-group[data-group="person"]')).toHaveText('People · 30');
                await input(page).press('ArrowDown');
                await input(page).press('ArrowDown');
                const before = await spots(page, true);
                const chosen = await chosenRow(page);
                expect(before.length).toBeGreaterThan(3);
                await expect(notes(page)).toBeVisible({ timeout: 15_000 });
                const between = await spots(page);
                await expect(inres(page)).toBeVisible({ timeout: 15_000 });
                await page.waitForTimeout(200);
                const after = await spots(page);
                expect(between).toEqual(before.map(b => ({ ...b, same: true })));
                expect(after).toEqual(before.map(b => ({ ...b, same: true })));
                expect(chosen).toBe(before[1].id);
                expect(await chosenRow(page)).toBe(chosen);
                await expect(input(page)).toBeFocused();
                await input(page).press('Enter');
                await expect.poll(() => picked(page)).toEqual([before[1].id]);
            });

            test('a press made while the page computes takes the row that was there, never one of the new list', async ({ page }) => {
                await open(page, width, { researchMs: 600, slow: 4 });
                await input(page).fill('hrotek');
                await expect(inres(page)).toBeVisible({ timeout: 15_000 });
                const old = await middle(page, 1);
                await page.mouse.move(old.x, old.y);
                await computeThenSearch(page, 'mlynarek', 700);
                await page.mouse.down();
                // The list is the new one by now (or waits for the press to end).
                await page.mouse.up();
                await page.waitForTimeout(300);
                const got = await picked(page);
                // The row pressed, or nothing where its time cannot be told.
                expect([[old.id], []]).toContainEqual(got);
                test.info().annotations.push({ type: 'opened', description: got.length ? 'the row pressed' : 'nothing' });
            });

            test('under a press nothing is drawn; its row opens when it is let go', async ({ page }) => {
                await open(page, width, { researchMs: 500, slow: 4 });
                await input(page).fill('hrotek');
                await expect(notes(page)).toBeVisible({ timeout: 15_000 });
                const row = await middle(page, 2);
                await page.mouse.move(row.x, row.y);
                await page.waitForTimeout(60);
                await page.mouse.down();
                // Another list and the research's answer come meanwhile.
                await page.evaluate(() => {
                    const el = document.querySelector<HTMLInputElement>('#toolbar-search-picker .person-picker-input')!;
                    el.value = 'mlynarek';
                    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
                });
                await page.waitForTimeout(900);
                expect((await middle(page, 2)).id).toBe(row.id);
                await page.mouse.up();
                await expect.poll(() => picked(page)).toEqual([row.id]);
            });

            test('Enter right after typing takes from what is written', async ({ page }) => {
                await open(page, width, { slow: 4 });
                await input(page).fill('mlynarek');
                await expect(rows(page).first()).toContainText('Mlynárek');
                // The last character and Enter with nothing between them.
                await page.evaluate(() => {
                    const el = document.querySelector<HTMLInputElement>('#toolbar-search-picker .person-picker-input')!;
                    el.value = 'hrotek';
                    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
                    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
                });
                await expect.poll(async () => (await picked(page)).length).toBe(1);
                const name = await page.evaluate(id => window.Strom.DataManager.getPerson(id as never)?.lastName, (await picked(page))[0]);
                expect(name).toBe('Hrotek');
            });
        });
    }
}
