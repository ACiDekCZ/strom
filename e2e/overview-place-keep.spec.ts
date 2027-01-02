import { test, expect, type Page, type Route } from '@playwright/test';
import { BRIDGE, followManaged, openOverview, overview, ago, type ManagedBridge } from './live-directions-bridge';
import { fakeBridge, openResearch, poll, researchGed } from './research-bridge.js';

/**
 * What is read in the Research overview stays where it is while the research works (1225): the overview is drawn
 * anew with every status, and a row that came or went above, counts that changed or a page of the queue read
 * later moved it, or threw it back to the start. The row in sight is watched on every frame over ten and more
 * redraws: docked, the panel beside the tree, the own window in one, two and three columns, a section's window,
 * the phone's Research screen (device-phone-screen.spec.ts) and the lists scrolled inside a section. At the very
 * top it stays at the top; a scroll under way is neither stopped nor taken back. A fake bridge, invented data.
 */

const FEATURES = ['directions.edit', 'directions.order', 'queue.page', 'queue.search'];
const ROUNDS = 12;

const task = (i: number): Record<string, unknown> => ({ id: `T${String(700 + i).padStart(4, '0')}`, text: `Matriky Smrkov ${i}`, state: 'next', research: 'G0001' });
const wait = (i: number, order: number): Record<string, unknown> => ({ id: `T${String(100 + i).padStart(4, '0')}`, what: `Dohledat sňatek Fíškových ${i}`, at: ago(3 * 1440), order });

async function follow(page: Page, size?: { width: number; height: number }, more: string[] = []): Promise<ManagedBridge> {
    await page.context().addInitScript(() => {
        localStorage.setItem('strom-live-section-prefs', JSON.stringify({ v: 2, s: { working: 'expanded', waiting: 'expanded', queue: 'expanded' } }));
    });
    return followManaged(page, {
        features: [...FEATURES, ...more], paged: true, fastReconnect: true, size,
        queue: Array.from({ length: 90 }, (_, i) => task(i + 1)),
        waiting: Array.from({ length: 24 }, (_, i) => wait(i + 1, i + 10)),
    });
}

/**
 * One more status of the research: a row comes first, or goes, or the counts change; the queue loses its first
 * task and its page comes late.
 */
async function change(b: ManagedBridge, i: number): Promise<void> {
    if (i % 3 === 0) b.waiting.unshift(wait(60 + i, 0), wait(80 + i, 1));
    else if (i % 3 === 1) b.waiting.shift();
    b.working = [{ who: 'agent-matriky', since: ago(16), task: `křest Marie Fíškové, Smrkov 1871 (${i})`, person: 'P0012', research: 'G0001', session: 'N0132' },
        ...(i % 2 ? [{ who: 'agent-kroniky', since: ago(5), task: 'Kronika Smrkova', person: 'P0011', research: 'G0002', session: 'N0133' }] : [])];
    if (i % 2 === 0) {
        b.queue.shift();
        b.paged!.rev++;
        let go = (): void => undefined;
        b.queueHold = new Promise<void>(res => { go = res; });
        setTimeout(() => { b.queueHold = null; go(); }, 250);
    }
}

/** The Queue's next page read (its first shows the status's 14). */
async function moreOfQueue(p: Page): Promise<void> {
    await p.locator(`${OV} #ov-sec-queue`).getByRole('button', { name: 'Load more' }).click();
    await expect(p.locator(`${OV} ${QUEUE_ROW}`).nth(20)).toBeAttached();
}

/** Scroll `scroller` by the wheel to its row `nth`, then watch the first row in sight there on every frame. */
async function watchRow(p: Page, root: string, scroller: string, row: string, nth: number): Promise<{ key: string }> {
    const box = p.locator(`${root} ${scroller}`).first();
    await expect.poll(() => box.evaluate(b => b.scrollHeight - b.clientHeight)).toBeGreaterThan(200);
    await box.hover();
    for (let i = 0; i < 40; i++) {
        const left = await p.evaluate(([r, s, sel, n]) => {
            const b = document.querySelector<HTMLElement>(`${r} ${s}`)!;
            const el = [...b.querySelectorAll<HTMLElement>(sel)].filter(e => e.getBoundingClientRect().height > 0)[Number(n)];
            return Math.min(el.getBoundingClientRect().top - b.getBoundingClientRect().top - 70, b.scrollHeight - b.clientHeight - 60 - b.scrollTop);
        }, [root, scroller, row, String(nth)] as const);
        if (Math.abs(left) <= 5) break;
        await p.mouse.wheel(0, Math.max(-400, Math.min(400, left)));
        await p.waitForTimeout(60);
    }
    await p.waitForTimeout(300);
    const key = await p.evaluate(([r, s, sel]) => {
        const b = document.querySelector<HTMLElement>(`${r} ${s}`)!;
        const top = b.getBoundingClientRect().top;
        // Under what sticks to the top edge.
        const el = [...b.querySelectorAll<HTMLElement>(sel)].find(e => e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().top > top + 60)!;
        const text = (e: HTMLElement): string => /(Matriky Smrkov|Fíškových) \d+|Up next/.exec(e.textContent ?? '')?.[0] ?? '';
        const key = text(el);
        const w = window as unknown as { __w: { from: number; max: number; gone: number; frames: number } };
        const mine = w.__w = { from: el.getBoundingClientRect().top, max: 0, gone: 0, frames: 0 };
        const look = (): void => {
            if (w.__w !== mine) return;
            const now = [...document.querySelectorAll<HTMLElement>(`${r} ${sel}`)].find(e => text(e) === key && e.getBoundingClientRect().height > 0);
            w.__w.frames++;
            if (!now) w.__w.gone++;
            else w.__w.max = Math.max(w.__w.max, Math.abs(now.getBoundingClientRect().top - w.__w.from));
            requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
        return key;
    }, [root, scroller, row] as const);
    expect(key).not.toBe('');
    return { key };
}

const watched = (p: Page) => p.evaluate(() => (window as unknown as { __w: { max: number; gone: number; frames: number } }).__w);
const isWatched = (p: Page) => p.evaluate(() => '__w' in window);

/** The watch looked at the page as it is now: two more of its frames (a busy computer draws few of them in a round). */
async function looked(p: Page): Promise<void> {
    const { frames } = await watched(p);
    await expect.poll(async () => (await watched(p)).frames, { message: 'frames of the watch' }).toBeGreaterThanOrEqual(frames + 2);
}

/** Ten and more statuses, each drawn (the agent's line says its number) and seen by the watch, where a test set one. */
async function rounds(b: ManagedBridge, p: Page, sees: (i: number) => Promise<void>): Promise<void> {
    const watch = await isWatched(p);
    for (let i = 0; i < ROUNDS; i++) {
        await change(b, i);
        await sees(i);
        if (watch) await looked(p);
    }
    await p.waitForTimeout(500);
}

const working = (p: Page, root: string) => (i: number): Promise<void> =>
    expect(p.locator(root)).toContainText(`Smrkov 1871 (${i})`, { timeout: 10_000 });

async function stood(p: Page): Promise<void> {
    const w = await watched(p);
    expect(w.frames).toBeGreaterThan(10);
    expect(w.gone, 'frames without the row').toBe(0);
    expect(w.max, 'the row moved by (px)').toBeLessThanOrEqual(1);
}

async function ownWindow(page: Page, width: number): Promise<Page> {
    await page.locator('#view-window-btn').click();
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
    await popup.waitForLoadState('domcontentloaded');
    await popup.setViewportSize({ width, height: 600 });
    await expect(popup.locator('#research-overview.research-overview--window')).toBeVisible();
    return popup;
}

const WAIT_ROW = '.research-overview__waiting-item';
const QUEUE_ROW = '.live-queue-row';
const OV = '#research-overview';

test.describe('what is read in the overview stays in its place while the research works', () => {
    test.setTimeout(60_000);

    test('docked: a row of Awaiting action', async ({ page }) => {
        const b = await follow(page);
        await openOverview(page);
        await watchRow(page, OV, '.research-overview__body', WAIT_ROW, 10);
        await rounds(b, page, working(page, OV));
        await stood(page);
    });

    test('docked: a row of the Queue, its page read later', async ({ page }) => {
        const b = await follow(page);
        await openOverview(page);
        await moreOfQueue(page);
        await watchRow(page, OV, '.research-overview__body', QUEUE_ROW, 25);
        await rounds(b, page, working(page, OV));
        await stood(page);
    });

    test('the sheet on a phone-wide window', async ({ page }) => {
        const b = await follow(page, { width: 390, height: 844 });
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await watchRow(page, OV, '.research-overview__body', WAIT_ROW, 10);
        await rounds(b, page, working(page, OV));
        await stood(page);
    });

    // Its lists show the first few only: the heading of Up next is what stays.
    test('the panel beside the tree', async ({ page }) => {
        const b = await follow(page, { width: 1440, height: 500 });
        await expect(page.locator('#live-panel')).toContainText('Fíškových 1');
        await watchRow(page, '#live-panel', '.live-panel-body', '.live-section__head[aria-controls*="queue"]', 0);
        await rounds(b, page, working(page, '#live-panel'));
        await stood(page);
    });

    for (const [n, width] of [[1, 1024], [2, 1440], [3, 1700]] as const) {
        test(`the own window, ${n} column${n > 1 ? 's' : ''}`, async ({ page }) => {
            const b = await follow(page);
            const popup = await ownWindow(page, width);
            const cols = popup.locator(`${OV} .research-overview__col`);
            await expect(cols).toHaveCount(n === 1 ? 0 : n);
            const has = (row: string): Promise<number> => cols.evaluateAll((cs, r) => cs.findIndex(c => c.querySelector(r)), row);
            const col = async (row: string): Promise<string> => (n === 1 ? '.research-overview__body' : `.research-overview__col[data-col="${await has(row)}"]`);
            await moreOfQueue(popup);
            await watchRow(popup, OV, await col(WAIT_ROW), WAIT_ROW, 10);
            await rounds(b, popup, working(popup, OV));
            await stood(popup);
            if (n === 1) return;
            // The Queue's column by itself.
            await watchRow(popup, OV, await col(QUEUE_ROW), QUEUE_ROW, 25);
            await rounds(b, popup, working(popup, OV));
            await stood(popup);
        });
    }

    for (const [sec, label, row] of [['waiting', 'Awaiting action', WAIT_ROW], ['queue', 'Queue', QUEUE_ROW]] as const) {
        test(`a section's window: ${label}`, async ({ page }) => {
            const b = await follow(page);
            await openOverview(page);
            const [popup] = await Promise.all([page.waitForEvent('popup'), overview(page).getByRole('button', { name: `${label}: Open in a window` }).click()]);
            await popup.waitForLoadState('domcontentloaded');
            await popup.setViewportSize({ width: 700, height: 500 });
            await expect(popup.locator('#research-overview.research-overview--section')).toBeVisible();
            expect(popup.url()).toContain(`sec=${sec}`);
            if (sec === 'queue') await moreOfQueue(popup);
            await expect(popup.locator(`${OV} ${row}`).nth(12)).toBeAttached();
            await watchRow(popup, OV, '.research-overview__body', row, 10);
            // The main window draws the agent's line; its window follows.
            await rounds(b, popup, working(page, OV));
            await stood(popup);
        });
    }

    test.describe('the Diary', () => {
        test.use({ timezoneId: 'UTC' });

        test('its sessions, a new one coming first', async ({ page }) => {
            await page.clock.setFixedTime(new Date('2026-11-21T14:00:00Z'));
            const DAY = '2026-11-21';
            const session = (i: number): Record<string, unknown> => ({ id: `N${1000 + i}`, started: `${DAY}T0${Math.floor(i / 60)}:${String(i % 60).padStart(2, '0')}:00Z`,
                ended: `${DAY}T0${Math.floor(i / 60)}:${String(i % 60).padStart(2, '0')}:30Z`, state: 'closed', line: { id: 'G0001', name: 'Fíškovi ze Smrkova' },
                about: [], searches: [], persons: [], facts: [], task: { id: `T0${200 + i}`, what: `Matriky Smrkov ${i}`, outcome: 'done' } });
            const b = await follow(page, undefined, ['diary']);
            let n = 40;
            let reads = 0;
            await page.route(`${BRIDGE}/diary*`, (route: Route) => {
                reads++;
                const entries = Array.from({ length: n }, (_, i) => session(i + 1)).reverse();
                return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
                    body: JSON.stringify({ from: DAY, to: DAY, days: [{ day: DAY, sessions: n, tasksDone: n, tasksParked: 0, persons: 0, facts: 0, summary: [], about: [], entries }] }) });
            });
            await openOverview(page);
            const diary = overview(page).locator('#ov-sec-timeline');
            await diary.locator('.dv-views [role="radio"]').nth(2).click();
            await expect(diary).toContainText('Matriky Smrkov 40');
            await diary.getByRole('button', { name: /^Show 30 more/ }).click();
            await watchRow(page, OV, '.research-overview__body', '#ov-sec-timeline .dv-sess-head', 14);
            for (let i = 0; i < 4; i++) {
                n += 2;
                const was = reads;
                b.working = i % 2 ? b.working.slice(0, 1) : [...b.working, { who: 'agent-kroniky', since: ago(5), task: 'Kronika Smrkova', research: 'G0002', session: 'N0133' }];
                await expect.poll(() => reads, { timeout: 10_000 }).toBeGreaterThan(was);
                await expect(diary).toContainText(`Matriky Smrkov ${n}`);
            }
            await stood(page);
        });
    });

    test('at the very top it stays at the top: what is new is seen', async ({ page }) => {
        const b = await follow(page);
        await openOverview(page);
        await rounds(b, page, working(page, OV));
        expect(await overview(page).locator('.research-overview__body').evaluate(e => e.scrollTop)).toBe(0);
    });

    test('a scroll under way is not taken back, and the text selected stays selected', async ({ page }) => {
        const b = await follow(page);
        await openOverview(page);
        await moreOfQueue(page);
        const body = overview(page).locator('.research-overview__body');
        await body.hover();
        // The wheel turns while the research goes on: never a step back.
        await page.evaluate(() => {
            const w = window as unknown as { __back: number; __at: number };
            w.__back = 0;
            w.__at = 0;
            const look = (): void => {
                const at = document.querySelector('#research-overview .research-overview__body')!.scrollTop;
                if (at < w.__at - 1) w.__back++;
                w.__at = at;
                requestAnimationFrame(look);
            };
            requestAnimationFrame(look);
        });
        for (let i = 0; i < 30; i++) {
            b.working = [{ ...b.working[0], task: `křest Marie Fíškové, Smrkov 1871 (${i})` }];
            await page.mouse.wheel(0, 40);
            await page.waitForTimeout(50);
        }
        await page.waitForTimeout(400);
        const end = await page.evaluate(() => ({ ...(window as unknown as { __back: number; __at: number }) }));
        expect(end.__back).toBe(0);
        expect(end.__at).toBeGreaterThan(1100);
        await expect(overview(page)).toContainText('Smrkov 1871 (29)');

        const picked = await page.evaluate(() => {
            const root = document.querySelector('#research-overview .research-overview__body')!;
            const top = root.getBoundingClientRect().top;
            const row = [...root.querySelectorAll<HTMLElement>('.research-overview__waiting-item, .live-queue-row')].find(e => e.getBoundingClientRect().top > top + 80)!;
            const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
            let n = walk.nextNode();
            while (n && !/Smrkov|Fíškových/.test(n.nodeValue ?? '')) n = walk.nextNode();
            document.getSelection()!.setBaseAndExtent(n!, 2, n!, 9);
            return document.getSelection()!.toString();
        });
        expect(picked).toHaveLength(7);
        for (const i of [30, 33, 34]) {
            await change(b, i);
            await working(page, OV)(i);
        }
        expect(await page.evaluate(() => document.getSelection()!.toString())).toBe(picked);
    });

    test('a list scrolled inside a section: its row stays', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 600 });
        await openResearch(page);
        const items = Array.from({ length: 40 }, (_, i) => ({ key: `d${(i + 1).toString(16).padStart(10, '0')}`, what: 'note', name: `Zikmund ${i + 1}`, text: 'Fíškových ' + (i + 1), sentAt: '2026-12-03T10:00:00.000Z' }));
        const deleted = { id: 'W-D', order: 5, kind: 'deleted', section: 'decide', phase: 'todo', actions: ['answer'], at: '2026-12-01T10:00:00.000Z', count: items.length,
            group: { key: 'app', name: 'Strom', kind: 'other' }, what: 'Smazáno v aplikaci, ve výzkumu zůstává' };
        const fb = await fakeBridge(page, {
            accepts: { mode: 'research', sync: { auto: 'write' }, sources: true, verified: true, media: null },
            links: ['send', 'open', 'live', 'app', 'setup', 'chat', 'task'], features: ['waiting.groups', 'waiting.deleted'], treeGed: researchGed(), waiting: [deleted],
        });
        await page.route('**/waiting/W-D**', route => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ count: items.length, items }) }));
        await poll(page);
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        const item = overview(page).locator('.research-overview__waiting-item[data-id="W-D"]');
        await item.locator('.research-overview__waiting-row').click();
        const list = '.research-overview__deleted-list';
        await expect(item.locator(`${list} li`)).toHaveCount(40);
        await item.locator(list).evaluate((l) => {
            const body = l.closest('.research-overview__body')!;
            body.scrollTop += l.getBoundingClientRect().top - body.getBoundingClientRect().top - 40;
        });
        await watchRow(page, OV, list, 'li', 20);
        const at = await item.locator(list).evaluate(l => l.scrollTop);
        expect(at).toBeGreaterThan(300);
        for (let i = 0; i < 10; i++) {
            fb.waiting = [deleted, ...Array.from({ length: (i % 4) + 1 }, (_, k) => ({ id: `T09${i}${k}`, order: 1, kind: 'task', section: 'decide', phase: 'todo', at: ago(60), what: `Kronika ${i}/${k}` }))];
            await poll(page);
            await expect(overview(page)).toContainText(`Kronika ${i}/0`);
            await looked(page);
        }
        expect(Math.abs(await item.locator(list).evaluate(l => l.scrollTop) - at)).toBeLessThanOrEqual(1);
        await stood(page);
    });
});
